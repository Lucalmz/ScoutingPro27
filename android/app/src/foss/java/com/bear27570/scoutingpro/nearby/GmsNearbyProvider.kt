package com.bear27570.scoutingpro.nearby

import android.content.Context
import kotlinx.coroutines.CoroutineScope

/**
 * Compile-time stub for the `foss` flavor: strictly ZERO Google Play Services imports or bytecode.
 */
object GmsNearbyProvider {
    fun isGmsAvailable(@Suppress("UNUSED_PARAMETER") context: Context): Boolean = false

    fun createEngine(
        @Suppress("UNUSED_PARAMETER") context: Context,
        @Suppress("UNUSED_PARAMETER") scope: CoroutineScope
    ): NearFieldEngine? = null
}
