package com.bear27570.scoutingpro.usb

import android.hardware.usb.UsbManager
import com.hoho.android.usbserial.driver.UsbSerialDriver
import com.hoho.android.usbserial.driver.UsbSerialPort
import com.hoho.android.usbserial.util.SerialInputOutputManager
import kotlinx.serialization.Serializable

@Serializable
data class UsbDeviceDescriptor(
    val deviceId: String,
    val deviceName: String,
    val vendorId: Int,
    val productId: Int,
    val manufacturerName: String = "",
    val productName: String = "",
    val driverName: String = "",
    val hasPermission: Boolean = false
)

@Serializable
data class InstrumentSample(
    val tsMs: Long,
    val voltageV: Double,
    val currentA: Double = 0.0,
    val irMOhm: Double? = null,
    val mah: Double? = null,
    val tempC: Double? = null,
    val phase: String = "IDLE",
    val note: String = ""
)

interface BatteryInstrumentTransport {
    val id: String
    val isOpen: Boolean
    fun open(baudRate: Int, onData: (ByteArray) -> Unit, onError: (Exception) -> Unit)
    fun write(bytes: ByteArray)
    fun close()
}

/**
 * Hardware transport backed by `com.github.mik3y:usb-serial-for-android:3.12.0`.
 */
class UsbSerialTransport(
    private val usbManager: UsbManager,
    private val driver: UsbSerialDriver
) : BatteryInstrumentTransport {
    override val id: String = "usb:${driver.device.deviceName}"

    private var port: UsbSerialPort? = null
    private var ioManager: SerialInputOutputManager? = null

    @Volatile
    override var isOpen: Boolean = false
        private set

    override fun open(baudRate: Int, onData: (ByteArray) -> Unit, onError: (Exception) -> Unit) {
        val connection = usbManager.openDevice(driver.device)
            ?: throw IllegalStateException("USB permission denied or device unavailable")
        val targetPort = driver.ports.firstOrNull()
            ?: throw IllegalStateException("No serial ports exposed by ${driver.device.deviceName}")
        try {
            targetPort.open(connection)
            targetPort.setParameters(
                baudRate,
                8,
                UsbSerialPort.STOPBITS_1,
                UsbSerialPort.PARITY_NONE
            )
            // Some CH34x/CP210x adapters withhold frames unless DTR/RTS are asserted.
            runCatching { targetPort.dtr = true }
            runCatching { targetPort.rts = true }

            val manager = SerialInputOutputManager(
                targetPort,
                object : SerialInputOutputManager.Listener {
                    override fun onNewData(data: ByteArray) {
                        onData(data)
                    }

                    override fun onRunError(e: Exception) {
                        isOpen = false
                        onError(e)
                    }
                }
            ).apply {
                readTimeout = 200
                // v3.10+ buffered queue prevents frame drops on 115200+ continuous loggers.
                setReadQueue(16)
                start()
            }

            port = targetPort
            ioManager = manager
            isOpen = true
        } catch (e: Exception) {
            runCatching { targetPort.close() }
            runCatching { connection.close() }
            throw e
        }
    }

    override fun write(bytes: ByteArray) {
        val p = port ?: throw IllegalStateException("Serial port is not open")
        p.write(bytes, 1000)
    }

    override fun close() {
        isOpen = false
        runCatching { ioManager?.stop() }
        ioManager = null
        runCatching { port?.close() }
        port = null
    }
}
