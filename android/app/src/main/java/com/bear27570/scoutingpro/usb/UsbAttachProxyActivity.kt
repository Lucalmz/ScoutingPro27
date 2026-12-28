package com.bear27570.scoutingpro.usb

import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbManager
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.core.content.IntentCompat
import com.bear27570.scoutingpro.ScoutingProApp

/**
 * Transparent trampoline for USB_DEVICE_ATTACHED broadcasts so plugging in an OTG charger
 * never destroys/recreates MainActivity or drops active scouting forms.
 */
class UsbAttachProxyActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (intent?.action == UsbManager.ACTION_USB_DEVICE_ATTACHED) {
            val device = IntentCompat.getParcelableExtra(
                intent,
                UsbManager.EXTRA_DEVICE,
                UsbDevice::class.java
            )
            (application as? ScoutingProApp)?.usbInstrumentManager?.onDeviceAttached(device)
        }
        finish()
    }
}
