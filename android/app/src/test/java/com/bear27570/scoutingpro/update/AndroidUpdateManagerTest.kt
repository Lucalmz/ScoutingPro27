package com.bear27570.scoutingpro.update

import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.content.pm.Signature
import android.net.Uri
import android.os.Build
import io.mockk.every
import io.mockk.mockk
import java.security.MessageDigest
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment

@RunWith(RobolectricTestRunner::class)
class AndroidUpdateManagerTest {
    private lateinit var server: MockWebServer

    @Before
    fun setUp() {
        server = MockWebServer()
        server.start()
    }

    @After
    fun tearDown() {
        server.shutdown()
    }

    private fun sha256Hex(bytes: ByteArray): String {
        return MessageDigest.getInstance("SHA-256").digest(bytes)
            .joinToString("") { String.format("%02x", it.toInt() and 0xFF) }
    }

    private fun makeReleaseJson(apkUrl: String, sumsUrl: String, tag: String = "v1.4.0"): String {
        return """
            {
              "tag_name": "$tag",
              "name": "ScoutingPro27 $tag",
              "body": "Release notes",
              "published_at": "2026-12-20T00:00:00Z",
              "html_url": "https://github.com/Lucalmz/ScoutingPro27/releases/tag/$tag",
              "assets": [
                {
                  "name": "ScoutingPro27-android-foss-1.4.0.apk",
                  "browser_download_url": "$apkUrl",
                  "size": 128
                },
                {
                  "name": "ScoutingPro27-android-full-1.4.0.apk",
                  "browser_download_url": "https://github.com/Lucalmz/ScoutingPro27/releases/download/$tag/ScoutingPro27-android-full-1.4.0.apk",
                  "size": 256
                },
                {
                  "name": "SHA256SUMS.txt",
                  "browser_download_url": "$sumsUrl",
                  "size": 200
                }
              ]
            }
        """.trimIndent()
    }

    @Test
    fun enforcesGithubHttpsAllowlistAndParsesSha256Sums() {
        assertTrue(
            AndroidUpdateManager.isAllowedDownloadOrReleaseUrl(
                "https://github.com/Lucalmz/ScoutingPro27/releases/download/v1.4.0/app.apk"
            )
        )
        assertTrue(
            AndroidUpdateManager.isAllowedDownloadOrReleaseUrl(
                "https://objects.githubusercontent.com/some/path.apk"
            )
        )
        assertFalse(AndroidUpdateManager.isAllowedDownloadOrReleaseUrl("http://github.com/Lucalmz/ScoutingPro27/releases"))
        assertFalse(AndroidUpdateManager.isAllowedDownloadOrReleaseUrl("https://evil.example/app.apk"))
        assertFalse(AndroidUpdateManager.isAllowedDownloadOrReleaseUrl("https://github.com/other/repo/releases"))

        val sum = "a".repeat(64)
        val parsed = AndroidUpdateManager.parseSha256Sums(
            "$sum  ScoutingPro27-android-foss-1.4.0.apk\n",
            "ScoutingPro27-android-foss-1.4.0.apk"
        )
        assertEquals(sum, parsed)
        assertNull(AndroidUpdateManager.parseSha256Sums("bad line", "ScoutingPro27-android-foss-1.4.0.apk"))
    }

    @Test
    fun rejectsSha256MismatchAndSignerMismatchFailClosed() {
        val ctx = RuntimeEnvironment.getApplication()
        val fakeApk = "FAKE_APK_BYTES".toByteArray()
        val goodHash = sha256Hex(fakeApk)
        val wrongHash = "0".repeat(64)
        val apkUrl = server.url("/apk").toString()
        val sumsUrl = server.url("/SHA256SUMS.txt").toString()

        // 1) SHA-256 mismatch -> fail closed
        server.enqueue(MockResponse().setBody(makeReleaseJson(apkUrl, sumsUrl)))
        server.enqueue(MockResponse().setBody("$wrongHash  ScoutingPro27-android-foss-1.4.0.apk\n"))
        server.enqueue(MockResponse().setBody(String(fakeApk)))

        var launched = false
        val badHashMgr = AndroidUpdateManager(
            context = ctx,
            httpClient = OkHttpClient(),
            currentVersion = "1.3.4",
            flavor = "foss",
            apiUrl = server.url("/latest").toString(),
            signerReader = object : ApkSignerReader {
                override fun readArchiveSigners(pm: PackageManager, apkPath: String) = setOf("CERT1")
                override fun readInstalledSigners(pm: PackageManager, packageName: String) = setOf("CERT1")
            },
            canInstallChecker = { true },
            allowLoopbackForTest = true,
            apkUriProvider = { file -> Uri.parse("content://com.bear27570.scoutingpro.fileprovider/updates/${file.name}") },
            installerLauncher = { launched = true }
        )
        val res1 = badHashMgr.downloadAndInstall(forceCheck = true)
        assertFalse(res1.ok)
        assertEquals("SHA256_MISMATCH", res1.errorCode)
        assertFalse(launched)

        // 2) SHA-256 valid, signer mismatch -> fail closed
        server.enqueue(MockResponse().setBody(makeReleaseJson(apkUrl, sumsUrl)))
        server.enqueue(MockResponse().setBody("$goodHash  ScoutingPro27-android-foss-1.4.0.apk\n"))
        server.enqueue(MockResponse().setBody(String(fakeApk)))

        val badSignerMgr = AndroidUpdateManager(
            context = ctx,
            httpClient = OkHttpClient(),
            currentVersion = "1.3.4",
            flavor = "foss",
            apiUrl = server.url("/latest").toString(),
            signerReader = object : ApkSignerReader {
                override fun readArchiveSigners(pm: PackageManager, apkPath: String) = setOf("CERT_EVIL")
                override fun readInstalledSigners(pm: PackageManager, packageName: String) = setOf("CERT_REAL")
            },
            canInstallChecker = { true },
            allowLoopbackForTest = true,
            apkUriProvider = { file -> Uri.parse("content://com.bear27570.scoutingpro.fileprovider/updates/${file.name}") },
            installerLauncher = { launched = true }
        )
        val res2 = badSignerMgr.downloadAndInstall(forceCheck = true)
        assertFalse(res2.ok)
        assertEquals("SIGNER_MISMATCH", res2.errorCode)
        assertFalse(launched)

        // 3) SHA-256 valid + signer matches -> launches installer
        server.enqueue(MockResponse().setBody(makeReleaseJson(apkUrl, sumsUrl)))
        server.enqueue(MockResponse().setBody("$goodHash  ScoutingPro27-android-foss-1.4.0.apk\n"))
        server.enqueue(MockResponse().setBody(String(fakeApk)))

        val okMgr = AndroidUpdateManager(
            context = ctx,
            httpClient = OkHttpClient(),
            currentVersion = "1.3.4",
            flavor = "foss",
            apiUrl = server.url("/latest").toString(),
            signerReader = object : ApkSignerReader {
                override fun readArchiveSigners(pm: PackageManager, apkPath: String) = setOf("CERT_REAL")
                override fun readInstalledSigners(pm: PackageManager, packageName: String) = setOf("CERT_REAL")
            },
            canInstallChecker = { true },
            allowLoopbackForTest = true,
            apkUriProvider = { file -> Uri.parse("content://com.bear27570.scoutingpro.fileprovider/updates/${file.name}") },
            installerLauncher = { launched = true }
        )
        val res3 = okMgr.downloadAndInstall(forceCheck = true)
        assertTrue("Expected ok=true, got $res3", res3.ok)
        assertTrue(res3.launchedInstaller)
        assertTrue(launched)
    }

    @Test
    fun reportsInstallPermissionNeededBeforeDownloading() {
        val ctx = RuntimeEnvironment.getApplication()
        val mgr = AndroidUpdateManager(
            context = ctx,
            httpClient = OkHttpClient(),
            currentVersion = "1.3.4",
            flavor = "foss",
            apiUrl = server.url("/latest").toString(),
            canInstallChecker = { false }
        )
        val res = mgr.downloadAndInstall()
        assertFalse(res.ok)
        assertTrue(res.needsInstallPermission)
        assertEquals("INSTALL_PERMISSION_REQUIRED", res.errorCode)
        assertEquals(0, server.requestCount)
    }

    @Test
    @Suppress("DEPRECATION")
    fun fallsBackToLegacyGetSignaturesWhenApi28To32ReturnsNullSigningInfo() {
        val pm = mockk<PackageManager>()
        val fakeSig = Signature(byteArrayOf(0x01, 0x02, 0x03, 0x04))
        val expectedDigest = sha256Hex(fakeSig.toByteArray())

        val infoWithNullSigning = PackageInfo().apply {
            signingInfo = null
        }
        val legacyInfo = PackageInfo().apply {
            signatures = arrayOf(fakeSig)
        }

        every {
            pm.getPackageArchiveInfo("/tmp/test.apk", PackageManager.GET_SIGNING_CERTIFICATES)
        } returns infoWithNullSigning
        every {
            pm.getPackageArchiveInfo("/tmp/test.apk", PackageManager.GET_SIGNATURES)
        } returns legacyInfo

        val digests = AndroidUpdateManager.readApkSignerSha256Set(pm, "/tmp/test.apk", Build.VERSION_CODES.S)
        assertEquals(setOf(expectedDigest), digests)
    }
}
