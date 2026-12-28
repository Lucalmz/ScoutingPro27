package com.bear27570.scoutingpro.webview

import com.bear27570.scoutingpro.storage.AndroidHostPhotoStore
import java.io.ByteArrayInputStream
import java.io.File
import java.util.Base64
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class AssetLoaderFactoryTest {
    @Test
    fun rejectsDirectoryTraversalEncodedSlashesBackslashesAndNullBytes() {
        assertTrue(AssetLoaderFactory.isSafeAssetPath("/index.html"))
        assertTrue(AssetLoaderFactory.isSafeAssetPath("/assets/app-1234.js"))
        assertTrue(AssetLoaderFactory.isSafeAssetPath("/models/robot.3mf"))

        assertFalse(AssetLoaderFactory.isSafeAssetPath("/../secret"))
        assertFalse(AssetLoaderFactory.isSafeAssetPath("/assets/../../etc/passwd"))
        assertFalse(AssetLoaderFactory.isSafeAssetPath("/assets/%2e%2e/secret"))
        assertFalse(AssetLoaderFactory.isSafeAssetPath("/assets/%2Fsecret"))
        assertFalse(AssetLoaderFactory.isSafeAssetPath("/assets\\win.js"))
        assertFalse(AssetLoaderFactory.isSafeAssetPath("/index.html\u0000.png"))
        assertFalse(AssetLoaderFactory.isSafeAssetPath("/assets/%00index.js"))
    }

    @Test
    fun mapsStrictMimeTypesForEsmWasmManifestAnd3dCadAssets() {
        assertEquals("text/html", AssetLoaderFactory.resolveStrictMime("/index.html"))
        assertEquals("application/javascript", AssetLoaderFactory.resolveStrictMime("/assets/a.js"))
        assertEquals("application/javascript", AssetLoaderFactory.resolveStrictMime("/assets/b.mjs"))
        assertEquals("application/wasm", AssetLoaderFactory.resolveStrictMime("/draco/decoder.wasm"))
        assertEquals("application/manifest+json", AssetLoaderFactory.resolveStrictMime("/manifest.webmanifest"))
        assertEquals("model/gltf-binary", AssetLoaderFactory.resolveStrictMime("/robot.glb"))
        assertEquals("model/gltf+json", AssetLoaderFactory.resolveStrictMime("/robot.gltf"))
        assertEquals("model/3mf", AssetLoaderFactory.resolveStrictMime("/robot.3mf"))
        assertEquals("model/stl", AssetLoaderFactory.resolveStrictMime("/robot.stl"))
        assertEquals("font/woff2", AssetLoaderFactory.resolveStrictMime("/fonts/a.woff2"))
        assertEquals("application/octet-stream", AssetLoaderFactory.resolveStrictMime("/unknown.bin"))
    }

    @Test
    fun returns403OnTraversalAndServesDefaultIndexHtmlForRoot() {
        val relay = LanRelayClient()
        val forbidden = AssetLoaderFactory.handleAssetOrPhotoRequest(
            "/../etc/passwd",
            relay
        ) { ByteArrayInputStream(ByteArray(0)) }
        assertNotNull(forbidden)
        assertEquals(403, forbidden!!.statusCode)

        val ok = AssetLoaderFactory.handleAssetOrPhotoRequest("/") { rel ->
            assertEquals("index.html", rel)
            ByteArrayInputStream("<html></html>".toByteArray())
        }.let { it }
        assertNotNull(ok)
        assertEquals("text/html", ok!!.mimeType)

        val missing = AssetLoaderFactory.handleAssetOrPhotoRequest("/nope.js", relay) {
            throw java.io.IOException("not found")
        }
        assertNull(missing)
    }

    @Test
    fun streamsLocalAndroidHostPitPhotoWhenUnpaired() {
        val tempDir = File(System.getProperty("java.io.tmpdir"), "sp27_asset_photo_${System.nanoTime()}").apply { mkdirs() }
        try {
            val photoStore = AndroidHostPhotoStore(tempDir)
            val payload = byteArrayOf(1, 2, 3, 4, 5)
            photoStore.saveDataUrl(
                "evt-123",
                "bot_pic",
                "data:image/webp;base64,${Base64.getEncoder().encodeToString(payload)}"
            )

            val res = AssetLoaderFactory.handleAssetOrPhotoRequest(
                "/api/events/evt-123/pit/photos/bot_pic",
                LanRelayClient(),
                photoStore
            ) { throw java.io.IOException("should not read asset") }

            assertNotNull(res)
            assertEquals(200, res!!.statusCode)
            assertEquals("image/webp", res.mimeType)
            assertEquals(5, res.data.readBytes().size)

            val miss = AssetLoaderFactory.handleAssetOrPhotoRequest(
                "/api/events/evt-123/pit/photos/missing",
                LanRelayClient(),
                photoStore
            ) { throw java.io.IOException("should not read asset") }
            assertNull(miss)
        } finally {
            tempDir.deleteRecursively()
        }
    }

    private fun AssetLoaderFactory.handleAssetOrPhotoRequest(
        path: String,
        openAsset: (String) -> java.io.InputStream
    ) = handleAssetOrPhotoRequest(path, LanRelayClient(), openAsset)
}
