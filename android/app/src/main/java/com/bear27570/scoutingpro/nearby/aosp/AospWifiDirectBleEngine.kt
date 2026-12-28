package com.bear27570.scoutingpro.nearby.aosp

import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothManager
import android.bluetooth.le.AdvertiseCallback
import android.bluetooth.le.AdvertiseData
import android.bluetooth.le.AdvertiseSettings
import android.bluetooth.le.BluetoothLeAdvertiser
import android.bluetooth.le.BluetoothLeScanner
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.Context
import android.net.wifi.p2p.WifiP2pConfig
import android.net.wifi.p2p.WifiP2pManager
import android.os.ParcelUuid
import com.bear27570.scoutingpro.keepalive.ReadinessChecker
import com.bear27570.scoutingpro.nearby.NearFieldCallback
import com.bear27570.scoutingpro.nearby.NearFieldConfig
import com.bear27570.scoutingpro.nearby.NearFieldConnectionPolicy
import com.bear27570.scoutingpro.nearby.NearFieldEngine
import com.bear27570.scoutingpro.nearby.NearFieldFrameCodec
import java.io.DataInputStream
import java.io.DataOutputStream
import java.io.File
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.security.KeyFactory
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.MessageDigest
import java.security.SecureRandom
import java.security.spec.ECGenParameterSpec
import java.security.spec.X509EncodedKeySpec
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

data class BleBeaconPayload(
    val roomHashPrefix: ByteArray,
    val shortDeviceId: Int,
    val flags: Byte,
    val tcpPort: Int
) {
    override fun equals(other: Any?): Boolean {
        if (this === other) return true
        if (other !is BleBeaconPayload) return false
        return roomHashPrefix.contentEquals(other.roomHashPrefix) &&
            shortDeviceId == other.shortDeviceId &&
            flags == other.flags &&
            tcpPort == other.tcpPort
    }

    override fun hashCode(): Int {
        var r = roomHashPrefix.contentHashCode()
        r = 31 * r + shortDeviceId
        r = 31 * r + flags
        r = 31 * r + tcpPort
        return r
    }
}

/**
 * Compact 18-byte BLE beacon (<= 24B legacy advertising limit):
 * [2B magic "SP"][1B ver=1][8B roomHashPrefix][4B shortDeviceId][1B flags][2B tcpPort]
 */
object AospBleBeaconCodec {
    const val MAGIC_0: Byte = 'S'.code.toByte()
    const val MAGIC_1: Byte = 'P'.code.toByte()
    const val VERSION: Byte = 1
    const val MAX_BEACON_BYTES = 24
    const val ENCODED_SIZE = 18

    fun encode(beacon: BleBeaconPayload): ByteArray {
        require(beacon.roomHashPrefix.size == NearFieldFrameCodec.ROOM_HASH_PREFIX_LEN) {
            "roomHashPrefix must be ${NearFieldFrameCodec.ROOM_HASH_PREFIX_LEN} bytes"
        }
        val buf = ByteBuffer.allocate(ENCODED_SIZE).order(ByteOrder.BIG_ENDIAN)
        buf.put(MAGIC_0)
        buf.put(MAGIC_1)
        buf.put(VERSION)
        buf.put(beacon.roomHashPrefix)
        buf.putInt(beacon.shortDeviceId)
        buf.put(beacon.flags)
        buf.putShort((beacon.tcpPort and 0xFFFF).toShort())
        return buf.array()
    }

    fun decode(bytes: ByteArray): BleBeaconPayload? {
        if (bytes.size != ENCODED_SIZE) return null
        if (bytes[0] != MAGIC_0 || bytes[1] != MAGIC_1 || bytes[2] != VERSION) return null
        val roomPrefix = bytes.copyOfRange(3, 11)
        val buf = ByteBuffer.wrap(bytes, 11, 7).order(ByteOrder.BIG_ENDIAN)
        val shortDevId = buf.int
        val flags = buf.get()
        val port = buf.short.toInt() and 0xFFFF
        return BleBeaconPayload(roomPrefix, shortDevId, flags, port)
    }
}

/**
 * ECDH P-256 + HKDF-SHA256 + AES-256-GCM session crypto for pure AOSP Wi-Fi Direct sockets.
 */
class AospCryptoSession private constructor(
    private val aesKey: SecretKeySpec,
    val authDigits: String
) {
    private val rng = SecureRandom()

    fun encrypt(plaintext: ByteArray): ByteArray {
        val iv = ByteArray(GCM_IV_LEN)
        rng.nextBytes(iv)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, aesKey, GCMParameterSpec(GCM_TAG_BITS, iv))
        val ciphertext = cipher.doFinal(plaintext)
        return ByteBuffer.allocate(iv.size + ciphertext.size)
            .put(iv)
            .put(ciphertext)
            .array()
    }

    fun decrypt(ivAndCiphertext: ByteArray): ByteArray {
        require(ivAndCiphertext.size > GCM_IV_LEN + 16) { "Ciphertext too short" }
        val iv = ivAndCiphertext.copyOfRange(0, GCM_IV_LEN)
        val ciphertext = ivAndCiphertext.copyOfRange(GCM_IV_LEN, ivAndCiphertext.size)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, aesKey, GCMParameterSpec(GCM_TAG_BITS, iv))
        return cipher.doFinal(ciphertext)
    }

    companion object {
        private const val GCM_IV_LEN = 12
        private const val GCM_TAG_BITS = 128
        private val HKDF_INFO = "sp27-aosp-nearby-v1".toByteArray(Charsets.UTF_8)

        fun generateKeyPair(): KeyPair {
            val kpg = KeyPairGenerator.getInstance("EC")
            kpg.initialize(ECGenParameterSpec("secp256r1"))
            return kpg.generateKeyPair()
        }

        fun derive(localKeyPair: KeyPair, remotePublicKeyBytes: ByteArray): AospCryptoSession {
            val kf = KeyFactory.getInstance("EC")
            val remotePub = kf.generatePublic(X509EncodedKeySpec(remotePublicKeyBytes))
            val ka = KeyAgreement.getInstance("ECDH")
            ka.init(localKeyPair.private)
            ka.doPhase(remotePub, true)
            val sharedSecret = ka.generateSecret()

            // HKDF-SHA256 (extract with zero salt + expand to 32B AES-256 key)
            val prk = hmacSha256(ByteArray(32), sharedSecret)
            val okm = hmacSha256(prk, HKDF_INFO + byteArrayOf(0x01))
            val aesKey = SecretKeySpec(okm.copyOfRange(0, 32), "AES")

            // Order-independent 4-digit SAS derived from both public keys
            val localPubBytes = localKeyPair.public.encoded
            val ordered = if (compareUnsigned(localPubBytes, remotePublicKeyBytes) <= 0) {
                localPubBytes + remotePublicKeyBytes
            } else {
                remotePublicKeyBytes + localPubBytes
            }
            val digest = MessageDigest.getInstance("SHA-256").digest(ordered)
            val rawNum = ByteBuffer.wrap(digest, 0, 4).order(ByteOrder.BIG_ENDIAN).int and 0x7FFFFFFF
            val digits = String.format("%04d", rawNum % 10_000)

            return AospCryptoSession(aesKey, digits)
        }

        private fun hmacSha256(key: ByteArray, data: ByteArray): ByteArray {
            val mac = Mac.getInstance("HmacSHA256")
            mac.init(SecretKeySpec(key, "HmacSHA256"))
            return mac.doFinal(data)
        }

        private fun compareUnsigned(a: ByteArray, b: ByteArray): Int {
            val min = minOf(a.size, b.size)
            for (i in 0 until min) {
                val av = a[i].toInt() and 0xFF
                val bv = b[i].toInt() and 0xFF
                if (av != bv) return av - bv
            }
            return a.size - b.size
        }
    }
}

/**
 * Pure AOSP BLE discovery + Wi-Fi Direct TCP socket engine with ECDH-P256 AES-256-GCM encryption.
 * Compiled into both full and foss flavors so non-GMS phones can ferry data across brands.
 */
class AospWifiDirectBleEngine(
    private val context: Context,
    private val scope: CoroutineScope
) : NearFieldEngine {
    override val engineId: String = ENGINE_ID

    private var activeConfig: NearFieldConfig? = null
    private var activeCallback: NearFieldCallback? = null
    private var activeRoomPrefix: ByteArray? = null

    private var bleAdvertiser: BluetoothLeAdvertiser? = null
    private var bleScanner: BluetoothLeScanner? = null
    private var advertiseCallback: AdvertiseCallback? = null
    private var scanCallback: ScanCallback? = null

    private var wifiP2pManager: WifiP2pManager? = null
    private var wifiP2pChannel: WifiP2pManager.Channel? = null
    private var serverSocket: ServerSocket? = null
    private var serverJob: Job? = null

    private data class PeerSession(
        val endpointId: String,
        val socket: Socket,
        val output: DataOutputStream,
        val crypto: AospCryptoSession,
        val accepted: Boolean
    )

    private val peers = ConcurrentHashMap<String, PeerSession>()
    private val discoveredEndpoints = ConcurrentHashMap<String, String>()

    override fun start(
        config: NearFieldConfig,
        policy: NearFieldConnectionPolicy,
        callback: NearFieldCallback
    ) {
        stop()
        activeConfig = config
        activeCallback = callback
        val prefix = NearFieldFrameCodec.roomHashPrefixFromHex(config.roomHashHex)
        activeRoomPrefix = prefix

        val port = startTcpServer()
        startBleDiscoveryAndAdvertise(prefix, config.deviceId, port)
        startWifiP2pDiscovery()
    }

    override fun stop() {
        stopBle()
        stopWifiP2p()
        stopTcpServer()
        peers.values.forEach {
            try {
                it.socket.close()
            } catch (_: Exception) {
            }
        }
        peers.clear()
        discoveredEndpoints.clear()
        activeConfig = null
        activeCallback = null
        activeRoomPrefix = null
    }

    override fun updateConnectionPolicy(policy: NearFieldConnectionPolicy) {
        // AOSP mode avoids tearing down existing Wi-Fi Direct sessions automatically;
        // policy is tracked by NearFieldRouter for mode arbitration.
    }

    override fun acceptPeer(endpointId: String) {
        val current = peers[endpointId] ?: return
        val updated = current.copy(accepted = true)
        peers[endpointId] = updated
        activeCallback?.onConnected(endpointId, endpointId, current.crypto.authDigits, engineId)
    }

    override fun rejectPeer(endpointId: String) {
        val removed = peers.remove(endpointId)
        try {
            removed?.socket?.close()
        } catch (_: Exception) {
        }
        activeCallback?.onPeerLost(endpointId)
    }

    override fun sendBytes(endpointId: String?, frameBytes: ByteArray): Boolean {
        val targets = if (endpointId != null) {
            listOfNotNull(peers[endpointId])
        } else {
            peers.values.filter { it.accepted }
        }
        if (targets.isEmpty()) return false
        var sentAny = false
        for (peer in targets) {
            try {
                val enc = peer.crypto.encrypt(frameBytes)
                synchronized(peer.output) {
                    peer.output.writeByte(WIRE_TYPE_BYTES.toInt())
                    peer.output.writeInt(enc.size)
                    peer.output.write(enc)
                    peer.output.flush()
                }
                sentAny = true
            } catch (e: Exception) {
                activeCallback?.onError("aosp_send_failed", e.message ?: "Socket send failed")
            }
        }
        return sentAny
    }

    override fun sendFile(endpointId: String?, filePath: String, metaJson: String): Boolean {
        val file = File(filePath)
        if (!file.exists() || !file.isFile) return false
        val targets = if (endpointId != null) {
            listOfNotNull(peers[endpointId])
        } else {
            peers.values.filter { it.accepted }
        }
        if (targets.isEmpty()) return false

        val metaBytes = metaJson.toByteArray(Charsets.UTF_8)
        val fileBytes = file.readBytes()
        val combined = ByteBuffer.allocate(4 + metaBytes.size + fileBytes.size)
            .order(ByteOrder.BIG_ENDIAN)
            .putInt(metaBytes.size)
            .put(metaBytes)
            .put(fileBytes)
            .array()

        var sentAny = false
        for (peer in targets) {
            try {
                val enc = peer.crypto.encrypt(combined)
                synchronized(peer.output) {
                    peer.output.writeByte(WIRE_TYPE_FILE.toInt())
                    peer.output.writeInt(enc.size)
                    peer.output.write(enc)
                    peer.output.flush()
                }
                activeCallback?.onTransferProgress(
                    peer.endpointId,
                    file.name,
                    fileBytes.size.toLong(),
                    fileBytes.size.toLong(),
                    "success"
                )
                sentAny = true
            } catch (e: Exception) {
                activeCallback?.onError("aosp_file_send_failed", e.message ?: "File send failed")
            }
        }
        return sentAny
    }

    private fun startTcpServer(): Int {
        return try {
            val ss = ServerSocket(0)
            serverSocket = ss
            serverJob = scope.launch(Dispatchers.IO) {
                while (!ss.isClosed) {
                    try {
                        val socket = ss.accept()
                        launch(Dispatchers.IO) { handleSocket(socket) }
                    } catch (_: Exception) {
                        break
                    }
                }
            }
            ss.localPort
        } catch (e: Exception) {
            activeCallback?.onError("aosp_server_failed", e.message ?: "Unable to start TCP server")
            0
        }
    }

    private fun stopTcpServer() {
        serverJob?.cancel()
        serverJob = null
        try {
            serverSocket?.close()
        } catch (_: Exception) {
        }
        serverSocket = null
    }

    private fun handleSocket(socket: Socket) {
        val endpointId = "aosp_${socket.inetAddress?.hostAddress}_${socket.port}"
        try {
            val input = DataInputStream(socket.getInputStream())
            val output = DataOutputStream(socket.getOutputStream())
            val keyPair = AospCryptoSession.generateKeyPair()
            val localPub = keyPair.public.encoded
            output.writeInt(localPub.size)
            output.write(localPub)
            output.flush()

            val remoteLen = input.readInt()
            if (remoteLen !in 32..2048) {
                socket.close()
                return
            }
            val remotePub = ByteArray(remoteLen)
            input.readFully(remotePub)
            val crypto = AospCryptoSession.derive(keyPair, remotePub)

            peers[endpointId] = PeerSession(endpointId, socket, output, crypto, accepted = false)
            activeCallback?.onPeerFound(endpointId, endpointId, crypto.authDigits, engineId)

            while (!socket.isClosed) {
                val wireType = input.readByte()
                val frameLen = input.readInt()
                if (frameLen !in 1..MAX_WIRE_FRAME_BYTES) break
                val enc = ByteArray(frameLen)
                input.readFully(enc)
                val plain = crypto.decrypt(enc)
                when (wireType) {
                    WIRE_TYPE_BYTES -> activeCallback?.onRawBytesReceived(endpointId, plain)
                    WIRE_TYPE_FILE -> {
                        if (plain.size >= 4) {
                            val metaLen = ByteBuffer.wrap(plain, 0, 4).order(ByteOrder.BIG_ENDIAN).int
                            if (metaLen in 0..(plain.size - 4)) {
                                val metaJson = String(plain, 4, metaLen, Charsets.UTF_8)
                                val fileBytes = plain.copyOfRange(4 + metaLen, plain.size)
                                val outDir = File(context.cacheDir, "nearby_incoming").apply { mkdirs() }
                                val outFile = File(outDir, "nf_${System.currentTimeMillis()}_${UUID.randomUUID().toString().take(6)}.bin")
                                outFile.writeBytes(fileBytes)
                                activeCallback?.onFileReceived(endpointId, outFile.absolutePath, metaJson)
                            }
                        }
                    }
                }
            }
        } catch (_: Exception) {
        } finally {
            peers.remove(endpointId)
            try {
                socket.close()
            } catch (_: Exception) {
            }
            activeCallback?.onPeerLost(endpointId)
        }
    }

    @SuppressLint("MissingPermission")
    private fun startBleDiscoveryAndAdvertise(roomPrefix: ByteArray, deviceId: String, tcpPort: Int) {
        if (!ReadinessChecker.hasBluetoothPermissions(context)) return
        val btManager = context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager ?: return
        val adapter: BluetoothAdapter = btManager.adapter ?: return
        if (!adapter.isEnabled) return

        val beacon = AospBleBeaconCodec.encode(
            BleBeaconPayload(
                roomHashPrefix = roomPrefix,
                shortDeviceId = deviceId.hashCode(),
                flags = 0x01,
                tcpPort = tcpPort
            )
        )
        val serviceUuid = ParcelUuid(SERVICE_UUID)

        try {
            bleAdvertiser = adapter.bluetoothLeAdvertiser
            val settings = AdvertiseSettings.Builder()
                .setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_LOW_POWER)
                .setConnectable(false)
                .setTimeout(0)
                .build()
            val data = AdvertiseData.Builder()
                .addServiceData(serviceUuid, beacon)
                .setIncludeDeviceName(false)
                .build()
            advertiseCallback = object : AdvertiseCallback() {
                override fun onStartFailure(errorCode: Int) {
                    activeCallback?.onError("ble_adv_failed", "BLE advertise failed ($errorCode)")
                }
            }
            bleAdvertiser?.startAdvertising(settings, data, advertiseCallback)
        } catch (_: Exception) {
        }

        try {
            bleScanner = adapter.bluetoothLeScanner
            val scanSettings = ScanSettings.Builder()
                .setScanMode(ScanSettings.SCAN_MODE_LOW_POWER)
                .build()
            scanCallback = object : ScanCallback() {
                override fun onScanResult(callbackType: Int, result: ScanResult) {
                    val raw = result.scanRecord?.getServiceData(serviceUuid) ?: return
                    val parsed = AospBleBeaconCodec.decode(raw) ?: return
                    val expected = activeRoomPrefix ?: return
                    if (!parsed.roomHashPrefix.contentEquals(expected)) return

                    val addr = result.device?.address ?: return
                    val epId = "ble_${addr.replace(":", "")}"
                    if (discoveredEndpoints.putIfAbsent(epId, addr) == null) {
                        activeCallback?.onPeerFound(epId, "SP27-${parsed.shortDeviceId.toUInt().toString(16)}", null, engineId)
                    }
                }
            }
            bleScanner?.startScan(null, scanSettings, scanCallback)
        } catch (_: Exception) {
        }
    }

    @SuppressLint("MissingPermission")
    private fun stopBle() {
        try {
            advertiseCallback?.let { bleAdvertiser?.stopAdvertising(it) }
        } catch (_: Exception) {
        }
        try {
            scanCallback?.let { bleScanner?.stopScan(it) }
        } catch (_: Exception) {
        }
        advertiseCallback = null
        scanCallback = null
        bleAdvertiser = null
        bleScanner = null
    }

    @SuppressLint("MissingPermission")
    private fun startWifiP2pDiscovery() {
        if (!ReadinessChecker.hasNearbyWifiPermissions(context)) return
        try {
            val manager = context.getSystemService(Context.WIFI_P2P_SERVICE) as? WifiP2pManager ?: return
            wifiP2pManager = manager
            val channel = manager.initialize(context, context.mainLooper, null) ?: return
            wifiP2pChannel = channel
            manager.discoverPeers(channel, object : WifiP2pManager.ActionListener {
                override fun onSuccess() = Unit
                override fun onFailure(reason: Int) {
                    activeCallback?.onError("wifi_direct_discovery_failed", "Wi-Fi Direct discoverPeers failed ($reason)")
                }
            })
        } catch (_: Exception) {
        }
    }

    @SuppressLint("MissingPermission")
    private fun stopWifiP2p() {
        val manager = wifiP2pManager
        val channel = wifiP2pChannel
        if (manager != null && channel != null) {
            try {
                manager.stopPeerDiscovery(channel, null)
            } catch (_: Exception) {
            }
        }
        wifiP2pChannel = null
        wifiP2pManager = null
    }

    @Suppress("unused")
    fun connectToGroupOwner(hostIp: String, port: Int) {
        scope.launch(Dispatchers.IO) {
            try {
                val socket = Socket()
                socket.connect(InetSocketAddress(hostIp, port), 5_000)
                handleSocket(socket)
            } catch (e: Exception) {
                activeCallback?.onError("aosp_connect_failed", e.message ?: "TCP connect failed")
            }
        }
    }

    companion object {
        const val ENGINE_ID = "aosp_wifi_direct_ble"
        val SERVICE_UUID: UUID = UUID.fromString("00002727-0000-1000-8000-00805f9b34fb")
        private const val WIRE_TYPE_BYTES: Byte = 1
        private const val WIRE_TYPE_FILE: Byte = 2
        private const val MAX_WIRE_FRAME_BYTES = 16 * 1024 * 1024

        @Suppress("unused")
        fun buildWifiP2pConfig(deviceAddress: String): WifiP2pConfig {
            return WifiP2pConfig().apply {
                this.deviceAddress = deviceAddress
            }
        }
    }
}
