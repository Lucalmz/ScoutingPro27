package com.bear27570.scoutingpro.nearby.ble

import android.annotation.SuppressLint
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattDescriptor
import android.bluetooth.BluetoothGattServer
import android.bluetooth.BluetoothGattServerCallback
import android.bluetooth.BluetoothGattService
import android.bluetooth.BluetoothManager
import android.bluetooth.le.AdvertiseCallback
import android.bluetooth.le.AdvertiseData
import android.bluetooth.le.AdvertiseSettings
import android.bluetooth.le.BluetoothLeAdvertiser
import android.content.Context
import android.os.Build
import android.os.ParcelUuid
import com.bear27570.scoutingpro.keepalive.ReadinessChecker
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/**
 * Unbonded BLE GATT Inbox Server (works identically in `full` and `foss` flavors).
 * 为什么仅使用 PERMISSION_READ / PERMISSION_WRITE（禁用 *_ENCRYPTED / *_MITM）：
 * 规避 Android 系统配对 PIN 弹窗，机密性与完整性统一由应用层 ECDH P-256 + HKDF-SHA256 + AES-256-GCM 保障。
 * 为什么 onPacketComplete 同步返回 `1 to 0`：
 * WebView 侧 ECDSA 验签与入库是异步跨桥事件，此处回执仅代表 GATT 层已收包并通过 AES-GCM 解密校验。
 */
open class BleGattInboxServer(
    private val context: Context,
    private val onPacketReceived: (endpointId: String, packet: CompletedBleInboxPacket) -> Unit = { _, _ -> },
    private val onStatusEvent: (event: JsonObject) -> Unit = {}
) {
    private var gattServer: BluetoothGattServer? = null
    private var advertiser: BluetoothLeAdvertiser? = null
    private var advertiseCallback: AdvertiseCallback? = null
    private var statusChar: BluetoothGattCharacteristic? = null
    private var sessionManager: BleGattInboxSessionManager? = null
    private var running = false

    private val deviceMtus = ConcurrentHashMap<String, Int>()
    private val subscribedDevices = ConcurrentHashMap<String, BluetoothDevice>()
    private val preparedWrites = ConcurrentHashMap<String, PreparedWriteAccumulator>()
    private val lastStatusBytes = java.util.concurrent.atomic.AtomicReference(
        """{"sid":0,"state":"ready","nextSeq":0}""".toByteArray(Charsets.UTF_8)
    )

    open fun isRunning(): Boolean = running

    @SuppressLint("MissingPermission")
    open fun start(roomHashHex: String, name: String, eventId: String = ""): Boolean {
        if (!ReadinessChecker.hasBluetoothPermissions(context)) {
            onStatusEvent(buildJsonObject {
                put("state", "error")
                put("code", "ble_inbox_missing_permissions")
                put("msg", "Bluetooth permissions missing for BLE GATT Inbox")
            })
            return false
        }
        val bm = context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager ?: return false
        val adapter = bm.adapter ?: return false
        if (!adapter.isEnabled) {
            onStatusEvent(buildJsonObject {
                put("state", "error")
                put("code", "ble_inbox_bt_disabled")
                put("msg", "Bluetooth is disabled")
            })
            return false
        }

        stop()
        val roomPrefix = roomHashHex.trim().lowercase().take(16)
        val mgr = BleGattInboxSessionManager(
            roomHashPrefix = roomPrefix,
            name = name.ifBlank { "SP27 Android Ferry" },
            eventId = eventId,
            role = "android_ferry",
            onPacketComplete = { pkt ->
                onPacketReceived("ble_inbox_${pkt.sid}", pkt)
                1 to 0
            }
        )
        sessionManager = mgr

        val serverCallback = object : BluetoothGattServerCallback() {
            override fun onConnectionStateChange(device: BluetoothDevice, status: Int, newState: Int) {
                if (newState == BluetoothGatt.STATE_DISCONNECTED) {
                    subscribedDevices.remove(device.address)
                    deviceMtus.remove(device.address)
                    preparedWrites.remove(device.address)?.clear()
                }
            }

            override fun onMtuChanged(device: BluetoothDevice, mtu: Int) {
                deviceMtus[device.address] = mtu.coerceIn(23, 517)
            }

            override fun onCharacteristicReadRequest(
                device: BluetoothDevice,
                requestId: Int,
                offset: Int,
                characteristic: BluetoothGattCharacteristic
            ) {
                val data = when (characteristic.uuid) {
                    INFO_UUID -> mgr.getInfoJson().toByteArray(Charsets.UTF_8)
                    STATUS_UUID -> lastStatusBytes.get()
                    else -> {
                        gattServer?.sendResponse(device, requestId, BluetoothGatt.GATT_FAILURE, offset, null)
                        return
                    }
                }
                val slice = if (offset >= data.size) ByteArray(0) else data.copyOfRange(offset, data.size)
                gattServer?.sendResponse(device, requestId, BluetoothGatt.GATT_SUCCESS, offset, slice)
            }

            override fun onDescriptorWriteRequest(
                device: BluetoothDevice,
                requestId: Int,
                descriptor: BluetoothGattDescriptor,
                preparedWrite: Boolean,
                responseNeeded: Boolean,
                offset: Int,
                value: ByteArray?
            ) {
                if (descriptor.uuid == CCCD_UUID) {
                    val enabled = value != null && value.size >= 2 && (value[0].toInt() and 0x01) != 0
                    if (enabled) subscribedDevices[device.address] = device
                    else subscribedDevices.remove(device.address)
                }
                if (responseNeeded) {
                    gattServer?.sendResponse(device, requestId, BluetoothGatt.GATT_SUCCESS, offset, value)
                }
            }

            override fun onCharacteristicWriteRequest(
                device: BluetoothDevice,
                requestId: Int,
                characteristic: BluetoothGattCharacteristic,
                preparedWrite: Boolean,
                responseNeeded: Boolean,
                offset: Int,
                value: ByteArray?
            ) {
                val payload = value ?: ByteArray(0)
                if (preparedWrite) {
                    // 约 325B 的握手 JSON 在 MTU=185/247 下会触发 GATT Long Write（preparedWrite=true）；
                    // 按 BLE Core Spec 暂存分段并原样回显 value，等待 onExecuteWrite 提交。
                    val acc = preparedWrites.computeIfAbsent(device.address) { PreparedWriteAccumulator() }
                    val accepted = acc.append(characteristic.uuid.toString().lowercase(), offset, payload)
                    if (responseNeeded) {
                        gattServer?.sendResponse(
                            device,
                            requestId,
                            if (accepted) BluetoothGatt.GATT_SUCCESS else BluetoothGatt.GATT_FAILURE,
                            offset,
                            if (accepted) payload else null
                        )
                    }
                    if (!accepted) {
                        preparedWrites.remove(device.address)
                    }
                    return
                }
                if (responseNeeded) {
                    gattServer?.sendResponse(device, requestId, BluetoothGatt.GATT_SUCCESS, offset, null)
                }
                if (payload.isEmpty()) return
                dispatchCharacteristicWrite(device, characteristic.uuid, payload, mgr)
            }

            override fun onExecuteWrite(device: BluetoothDevice, requestId: Int, execute: Boolean) {
                gattServer?.sendResponse(device, requestId, BluetoothGatt.GATT_SUCCESS, 0, null)
                val acc = preparedWrites.remove(device.address) ?: return
                if (!execute) {
                    acc.clear()
                    return
                }
                val (uuidStr, assembled) = acc.drain() ?: return
                if (assembled.isEmpty()) return
                val uuid = runCatching { UUID.fromString(uuidStr) }.getOrNull() ?: return
                dispatchCharacteristicWrite(device, uuid, assembled, mgr)
            }
        }

        val server = try {
            bm.openGattServer(context, serverCallback)
        } catch (_: Exception) {
            return false
        } ?: return false
        gattServer = server

        val service = BluetoothGattService(SERVICE_UUID, BluetoothGattService.SERVICE_TYPE_PRIMARY)
        val infoChar = BluetoothGattCharacteristic(
            INFO_UUID,
            BluetoothGattCharacteristic.PROPERTY_READ,
            BluetoothGattCharacteristic.PERMISSION_READ
        )
        val handshakeChar = BluetoothGattCharacteristic(
            HANDSHAKE_UUID,
            BluetoothGattCharacteristic.PROPERTY_WRITE,
            BluetoothGattCharacteristic.PERMISSION_WRITE
        )
        val txChunkChar = BluetoothGattCharacteristic(
            TX_CHUNK_UUID,
            BluetoothGattCharacteristic.PROPERTY_WRITE or BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE,
            BluetoothGattCharacteristic.PERMISSION_WRITE
        )
        val stChar = BluetoothGattCharacteristic(
            STATUS_UUID,
            BluetoothGattCharacteristic.PROPERTY_READ or BluetoothGattCharacteristic.PROPERTY_NOTIFY,
            BluetoothGattCharacteristic.PERMISSION_READ
        ).apply {
            addDescriptor(
                BluetoothGattDescriptor(
                    CCCD_UUID,
                    BluetoothGattDescriptor.PERMISSION_READ or BluetoothGattDescriptor.PERMISSION_WRITE
                )
            )
        }
        statusChar = stChar
        service.addCharacteristic(infoChar)
        service.addCharacteristic(handshakeChar)
        service.addCharacteristic(txChunkChar)
        service.addCharacteristic(stChar)
        server.addService(service)

        val adv = adapter.bluetoothLeAdvertiser
        if (adv == null) {
            onStatusEvent(buildJsonObject {
                put("state", "error")
                put("code", "ble_inbox_adv_unsupported")
                put("msg", "Device Bluetooth chipset does not support BLE peripheral advertising")
            })
            stop()
            return false
        }
        advertiser = adv
        val settings = AdvertiseSettings.Builder()
            .setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_LOW_POWER)
            .setConnectable(true)
            .setTimeout(0)
            .build()
        val data = AdvertiseData.Builder()
            .addServiceUuid(ParcelUuid(SERVICE_UUID))
            .setIncludeDeviceName(false)
            .build()
        val scanResp = AdvertiseData.Builder()
            .setIncludeDeviceName(true)
            .build()
        val cb = object : AdvertiseCallback() {
            override fun onStartSuccess(settingsInEffect: AdvertiseSettings?) {
                onStatusEvent(buildJsonObject {
                    put("state", "advertising")
                    put("room", roomPrefix)
                })
            }

            override fun onStartFailure(errorCode: Int) {
                running = false
                onStatusEvent(buildJsonObject {
                    put("state", "error")
                    put("code", "ble_inbox_adv_failed")
                    put("msg", "BLE GATT Inbox advertising failed ($errorCode)")
                })
            }
        }
        advertiseCallback = cb
        try {
            adv.startAdvertising(settings, data, scanResp, cb)
        } catch (e: Exception) {
            onStatusEvent(buildJsonObject {
                put("state", "error")
                put("code", "ble_inbox_adv_failed")
                put("msg", e.message ?: "BLE GATT Inbox advertising failed")
            })
            stop()
            return false
        }

        running = true
        return true
    }

    private fun dispatchCharacteristicWrite(
        device: BluetoothDevice,
        uuid: UUID,
        payload: ByteArray,
        mgr: BleGattInboxSessionManager
    ) {
        when (uuid) {
            HANDSHAKE_UUID -> {
                val mtu = deviceMtus[device.address] ?: 247
                val st = mgr.handleHandshake(payload, mtu)
                notifyStatus(device, st)
            }
            TX_CHUNK_UUID -> {
                val st = mgr.handleChunk(payload)
                if (st != null) notifyStatus(device, st)
            }
        }
    }

    @SuppressLint("MissingPermission")
    private fun notifyStatus(device: BluetoothDevice, statusJson: JsonObject) {
        val bytes = statusJson.toString().toByteArray(Charsets.UTF_8)
        lastStatusBytes.set(bytes)
        onStatusEvent(statusJson)
        val srv = gattServer ?: return
        val ch = statusChar ?: return
        val target = subscribedDevices[device.address] ?: device
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                srv.notifyCharacteristicChanged(target, ch, false, bytes)
            } else {
                @Suppress("DEPRECATION")
                ch.value = bytes
                @Suppress("DEPRECATION")
                srv.notifyCharacteristicChanged(target, ch, false)
            }
        } catch (_: Exception) {
        }
    }

    @SuppressLint("MissingPermission")
    open fun stop() {
        running = false
        try {
            advertiseCallback?.let { advertiser?.stopAdvertising(it) }
        } catch (_: Exception) {
        }
        try {
            gattServer?.close()
        } catch (_: Exception) {
        }
        advertiseCallback = null
        advertiser = null
        gattServer = null
        statusChar = null
        sessionManager = null
        subscribedDevices.clear()
        deviceMtus.clear()
        preparedWrites.values.forEach { it.clear() }
        preparedWrites.clear()
    }

    companion object {
        val SERVICE_UUID: UUID = UUID.fromString(BleGattInboxConstants.SERVICE_UUID)
        val INFO_UUID: UUID = UUID.fromString(BleGattInboxConstants.INFO_CHAR_UUID)
        val HANDSHAKE_UUID: UUID = UUID.fromString(BleGattInboxConstants.HANDSHAKE_CHAR_UUID)
        val TX_CHUNK_UUID: UUID = UUID.fromString(BleGattInboxConstants.TX_CHUNK_CHAR_UUID)
        val STATUS_UUID: UUID = UUID.fromString(BleGattInboxConstants.STATUS_CHAR_UUID)
        val CCCD_UUID: UUID = UUID.fromString(BleGattInboxConstants.CCCD_UUID)
    }
}
