package com.bear27570.scoutingpro.nearby

import android.content.Context
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailability
import kotlinx.coroutines.CoroutineScope

object GmsNearbyProvider {
    fun isGmsAvailable(context: Context): Boolean {
        return try {
            val status = GoogleApiAvailability.getInstance()
                .isGooglePlayServicesAvailable(context.applicationContext)
            status == ConnectionResult.SUCCESS
        } catch (_: Exception) {
            false
        }
    }

    fun createEngine(context: Context, scope: CoroutineScope): NearFieldEngine? {
        return if (isGmsAvailable(context)) {
            GoogleNearbyEngine(context, scope)
        } else {
            null
        }
    }
}
