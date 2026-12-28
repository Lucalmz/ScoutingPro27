package com.bear27570.scoutingpro.update

import android.content.Context
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import com.bear27570.scoutingpro.BuildConfig
import java.io.File
import java.io.FileOutputStream
import java.net.URI
import java.security.MessageDigest
import java.util.Locale
import java.util.concurrent.TimeUnit
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import okhttp3.OkHttpClient
import okhttp3.Request

@Serializable
data class AndroidUpdateCheckResult(
    val status: String,
    val currentVersion: String,
    val latestVersion: String? = null,
    val hasUpdate: Boolean = false,
    val os: String = "android",
    val releaseName: String? = null,
    val releaseNotes: String? = null,
    val publishedAt: String? = null,
    val releaseUrl: String = AndroidUpdateManager.DEFAULT_RELEASES_PAGE_URL,
    val assetName: String? = null,
    val assetDownloadUrl: String? = null,
    val assetSizeBytes: Long? = null,
    val sha256SumsUrl: String? = null,
    val checkedAt: Long,
    val cached: Boolean = false,
    val error: String? = null
)

@Serializable
data class AndroidUpdateInstallResult(
    val ok: Boolean,
    val launchedInstaller: Boolean = false,
    val needsInstallPermission: Boolean = false,
    val errorCode: String? = null,
    val message: String? = null,
    val apkPath: String? = null,
    val sha256: String? = null
)

interface ApkSignerReader {
    fun readArchiveSigners(pm: PackageManager, apkPath: String): Set<String>
    fun readInstalledSigners(pm: PackageManager, packageName: String): Set<String>
}

class DefaultApkSignerReader(
    private val sdkInt: Int = Build.VERSION.SDK_INT
) : ApkSignerReader {
    override fun readArchiveSigners(pm: PackageManager, apkPath: String): Set<String> {
        return AndroidUpdateManager.readApkSignerSha256Set(pm, apkPath, sdkInt)
    }

    override fun readInstalledSigners(pm: PackageManager, packageName: String): Set<String> {
        return AndroidUpdateManager.readInstalledSignerSha256Set(pm, packageName, sdkInt)
    }
}

class AndroidUpdateManager(
    private val context: Context,
    private val httpClient: OkHttpClient = defaultHttpClient(),
    private val currentVersion: String = BuildConfig.VERSION_NAME,
    private val flavor: String = BuildConfig.DIST_FLAVOR,
    private val apiUrl: String = DEFAULT_LATEST_RELEASE_API_URL,
    private val releasesPageUrl: String = DEFAULT_RELEASES_PAGE_URL,
    private val clockMs: () -> Long = { System.currentTimeMillis() },
    private val signerReader: ApkSignerReader = DefaultApkSignerReader(),
    private val canInstallChecker: () -> Boolean = { context.packageManager.canRequestPackageInstalls() },
    private val allowLoopbackForTest: Boolean = false,
    private val apkUriProvider: (File) -> Uri = { file ->
        FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
    },
    private val installerLauncher: (Intent) -> Unit = { intent -> context.startActivity(intent) }
) {
    private val json = Json { ignoreUnknownKeys = true }
    private var sink: ((String, JsonElement) -> Unit)? = null

    @Volatile
    private var cachedResult: AndroidUpdateCheckResult? = null

    @Volatile
    private var cachedAtMs: Long = 0L

    fun setEventSink(eventSink: (String, JsonElement) -> Unit) {
        sink = eventSink
    }

    private fun emit(event: String, payload: JsonElement) {
        sink?.invoke(event, payload)
    }

    fun getInstallPermissionStatus(): JsonElement {
        val allowed = runCatching { canInstallChecker() }.getOrDefault(false)
        return buildJsonObject { put("allowed", allowed) }
    }

    fun openInstallPermissionSettings(): Boolean {
        return runCatching {
            val intent = Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:${context.packageName}")
            ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            installerLauncher(intent)
            true
        }.getOrDefault(false)
    }

    fun openReleasesPage(rawUrl: String? = null): Boolean {
        val target = rawUrl?.takeIf { isAllowedDownloadOrReleaseUrl(it, allowLoopbackForTest) }
            ?: cachedResult?.releaseUrl?.takeIf { isAllowedDownloadOrReleaseUrl(it, allowLoopbackForTest) }
            ?: releasesPageUrl
        return runCatching {
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(target))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            installerLauncher(intent)
            true
        }.getOrDefault(false)
    }

    fun check(force: Boolean = false): AndroidUpdateCheckResult {
        val now = clockMs()
        val cached = cachedResult
        if (!force && cached != null && now - cachedAtMs in 0 until CACHE_TTL_MS) {
            return cached.copy(cached = true)
        }

        val req = Request.Builder()
            .url(apiUrl)
            .header("Accept", "application/vnd.github+json")
            .header("User-Agent", "ScoutingPro27-Android/$currentVersion")
            .get()
            .build()

        val result = try {
            httpClient.newCall(req).execute().use { resp ->
                val code = resp.code
                val body = resp.body.string()
                when {
                    code == 404 -> AndroidUpdateCheckResult(
                        status = "no_releases",
                        currentVersion = currentVersion,
                        os = "android-$flavor",
                        releaseUrl = releasesPageUrl,
                        checkedAt = now
                    )
                    code == 403 || code == 429 -> AndroidUpdateCheckResult(
                        status = "rate_limited",
                        currentVersion = currentVersion,
                        os = "android-$flavor",
                        releaseUrl = releasesPageUrl,
                        checkedAt = now,
                        error = "GitHub API rate limit ($code)"
                    )
                    code !in 200..299 -> AndroidUpdateCheckResult(
                        status = "error",
                        currentVersion = currentVersion,
                        os = "android-$flavor",
                        releaseUrl = releasesPageUrl,
                        checkedAt = now,
                        error = "HTTP $code"
                    )
                    else -> parseLatestRelease(body, now)
                }
            }
        } catch (e: Exception) {
            AndroidUpdateCheckResult(
                status = "offline",
                currentVersion = currentVersion,
                os = "android-$flavor",
                releaseUrl = releasesPageUrl,
                checkedAt = now,
                error = e.message ?: "Network unreachable"
            )
        }

        if (result.status != "offline") {
            cachedResult = result
            cachedAtMs = now
        }
        return result
    }

    internal fun parseLatestRelease(rawBody: String, nowMs: Long): AndroidUpdateCheckResult {
        val root = try {
            json.decodeFromString(JsonObject.serializer(), rawBody)
        } catch (e: Exception) {
            return AndroidUpdateCheckResult(
                status = "error",
                currentVersion = currentVersion,
                os = "android-$flavor",
                releaseUrl = releasesPageUrl,
                checkedAt = nowMs,
                error = e.message ?: "Malformed release JSON"
            )
        }

        val tagName = root["tag_name"]?.jsonPrimitive?.contentOrNull.orEmpty()
        val latestVersion = normalizeVersion(tagName)
        if (latestVersion == null) {
            return AndroidUpdateCheckResult(
                status = "error",
                currentVersion = currentVersion,
                os = "android-$flavor",
                releaseUrl = releasesPageUrl,
                checkedAt = nowMs,
                error = "Missing or invalid tag_name"
            )
        }

        val rawReleaseUrl = root["html_url"]?.jsonPrimitive?.contentOrNull.orEmpty()
        val safeReleaseUrl = if (isAllowedDownloadOrReleaseUrl(rawReleaseUrl, allowLoopbackForTest)) {
            rawReleaseUrl
        } else {
            releasesPageUrl
        }
        val notes = root["body"]?.jsonPrimitive?.contentOrNull
            ?.take(MAX_RELEASE_NOTES_CHARS)
        val releaseName = root["name"]?.jsonPrimitive?.contentOrNull
        val publishedAt = root["published_at"]?.jsonPrimitive?.contentOrNull
        val assets = root["assets"] as? JsonArray ?: JsonArray(emptyList())

        val selectedApk = selectFlavorAsset(assets, flavor, allowLoopbackForTest)
        val sumsAsset = selectSha256SumsAsset(assets, allowLoopbackForTest)
        val hasUpdate = compareSemVer(latestVersion, currentVersion) > 0 && selectedApk != null

        return AndroidUpdateCheckResult(
            status = if (hasUpdate) "update_available" else "up_to_date",
            currentVersion = currentVersion,
            latestVersion = latestVersion,
            hasUpdate = hasUpdate,
            os = "android-$flavor",
            releaseName = releaseName,
            releaseNotes = notes,
            publishedAt = publishedAt,
            releaseUrl = safeReleaseUrl,
            assetName = selectedApk?.name,
            assetDownloadUrl = selectedApk?.downloadUrl,
            assetSizeBytes = selectedApk?.sizeBytes,
            sha256SumsUrl = sumsAsset?.downloadUrl,
            checkedAt = nowMs
        )
    }

    fun downloadAndInstall(forceCheck: Boolean = false): AndroidUpdateInstallResult {
        if (!runCatching { canInstallChecker() }.getOrDefault(false)) {
            return AndroidUpdateInstallResult(
                ok = false,
                needsInstallPermission = true,
                errorCode = "INSTALL_PERMISSION_REQUIRED",
                message = "Allow installing unknown apps to update ScoutingPro 27"
            )
        }

        val info = if (forceCheck || cachedResult == null) check(force = true) else cachedResult!!
        val apkName = info.assetName
        val apkUrl = info.assetDownloadUrl
        val sumsUrl = info.sha256SumsUrl

        if (!info.hasUpdate || apkName.isNullOrBlank() || apkUrl.isNullOrBlank()) {
            return AndroidUpdateInstallResult(
                ok = false,
                errorCode = "NO_UPDATE_ASSET",
                message = "No matching $flavor APK update available"
            )
        }
        if (!isAllowedDownloadOrReleaseUrl(apkUrl, allowLoopbackForTest)) {
            return AndroidUpdateInstallResult(
                ok = false,
                errorCode = "DISALLOWED_URL",
                message = "Refusing untrusted APK download URL"
            )
        }
        if (sumsUrl.isNullOrBlank() || !isAllowedDownloadOrReleaseUrl(sumsUrl, allowLoopbackForTest)) {
            // Why: Fail-closed if SHA256SUMS.txt is absent; never install unverified binaries.
            return AndroidUpdateInstallResult(
                ok = false,
                errorCode = "SHA256_MISSING",
                message = "Release is missing SHA256SUMS.txt"
            )
        }

        val expectedSha256 = try {
            val sumsReq = Request.Builder()
                .url(sumsUrl)
                .header("User-Agent", "ScoutingPro27-Android/$currentVersion")
                .get()
                .build()
            httpClient.newCall(sumsReq).execute().use { resp ->
                if (!resp.isSuccessful) {
                    return AndroidUpdateInstallResult(
                        ok = false,
                        errorCode = "SHA256_FETCH_FAILED",
                        message = "Failed to fetch SHA256SUMS.txt (HTTP ${resp.code})"
                    )
                }
                parseSha256Sums(resp.body.string(), apkName)
            }
        } catch (e: Exception) {
            return AndroidUpdateInstallResult(
                ok = false,
                errorCode = "SHA256_FETCH_FAILED",
                message = e.message ?: "Unable to fetch SHA256SUMS.txt"
            )
        }

        if (expectedSha256 == null) {
            return AndroidUpdateInstallResult(
                ok = false,
                errorCode = "SHA256_MISSING",
                message = "SHA256SUMS.txt does not contain checksum for $apkName"
            )
        }

        val updatesDir = File(context.cacheDir, "updates").apply { mkdirs() }
        val safeName = apkName.replace(Regex("[^a-zA-Z0-9._-]"), "_")
        val partFile = File(updatesDir, "$safeName.part")
        val finalFile = File(updatesDir, safeName)
        runCatching { partFile.delete() }
        runCatching { finalFile.delete() }

        val actualSha256 = try {
            val apkReq = Request.Builder()
                .url(apkUrl)
                .header("User-Agent", "ScoutingPro27-Android/$currentVersion")
                .get()
                .build()
            httpClient.newCall(apkReq).execute().use { resp ->
                if (!resp.isSuccessful) {
                    return AndroidUpdateInstallResult(
                        ok = false,
                        errorCode = "DOWNLOAD_FAILED",
                        message = "APK download failed (HTTP ${resp.code})"
                    )
                }
                val contentLen = resp.body.contentLength().takeIf { it > 0L } ?: info.assetSizeBytes ?: -1L
                val digest = MessageDigest.getInstance("SHA-256")
                var downloaded = 0L
                var lastPct = -1
                resp.body.byteStream().use { input ->
                    FileOutputStream(partFile).use { out ->
                        val buf = ByteArray(16 * 1024)
                        while (true) {
                            val read = input.read(buf)
                            if (read <= 0) break
                            downloaded += read
                            if (downloaded > MAX_APK_BYTES) {
                                throw IllegalStateException("APK exceeds ${MAX_APK_BYTES / (1024 * 1024)} MiB safety limit")
                            }
                            digest.update(buf, 0, read)
                            out.write(buf, 0, read)
                            if (contentLen > 0L) {
                                val pct = ((downloaded * 100L) / contentLen).toInt().coerceIn(0, 100)
                                if (pct != lastPct && (pct == 100 || pct - lastPct >= 2)) {
                                    lastPct = pct
                                    emit(
                                        "update.downloadProgress",
                                        buildJsonObject {
                                            put("phase", "downloading")
                                            put("bytesDownloaded", downloaded)
                                            put("totalBytes", contentLen)
                                            put("percent", pct)
                                        }
                                    )
                                }
                            }
                        }
                        out.flush()
                    }
                }
                digest.digest().toHexLower()
            }
        } catch (e: Exception) {
            runCatching { partFile.delete() }
            return AndroidUpdateInstallResult(
                ok = false,
                errorCode = "DOWNLOAD_FAILED",
                message = e.message ?: "APK download failed"
            )
        }

        if (!actualSha256.equals(expectedSha256, ignoreCase = true)) {
            runCatching { partFile.delete() }
            return AndroidUpdateInstallResult(
                ok = false,
                errorCode = "SHA256_MISMATCH",
                message = "Downloaded APK checksum mismatch"
            )
        }

        emit(
            "update.downloadProgress",
            buildJsonObject {
                put("phase", "verifying")
                put("percent", 100)
            }
        )

        val pm = context.packageManager
        val archiveSigners = runCatching { signerReader.readArchiveSigners(pm, partFile.absolutePath) }
            .getOrDefault(emptySet())
        val installedSigners = runCatching { signerReader.readInstalledSigners(pm, context.packageName) }
            .getOrDefault(emptySet())

        // Why: Fail-closed when signer sets cannot be read or share no certificate digest.
        if (archiveSigners.isEmpty() || installedSigners.isEmpty() || archiveSigners.intersect(installedSigners).isEmpty()) {
            runCatching { partFile.delete() }
            return AndroidUpdateInstallResult(
                ok = false,
                errorCode = "SIGNER_MISMATCH",
                message = "APK signing certificate does not match the installed app"
            )
        }

        if (!partFile.renameTo(finalFile)) {
            partFile.copyTo(finalFile, overwrite = true)
            runCatching { partFile.delete() }
        }

        return try {
            val uri = apkUriProvider(finalFile)
            val installIntent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            installerLauncher(installIntent)
            AndroidUpdateInstallResult(
                ok = true,
                launchedInstaller = true,
                apkPath = finalFile.absolutePath,
                sha256 = actualSha256
            )
        } catch (e: Exception) {
            AndroidUpdateInstallResult(
                ok = false,
                errorCode = "INSTALL_LAUNCH_FAILED",
                message = e.message ?: "Unable to launch package installer"
            )
        }
    }

    data class SelectedAsset(val name: String, val downloadUrl: String, val sizeBytes: Long?)

    companion object {
        const val DEFAULT_REPO = "Lucalmz/ScoutingPro27"
        const val DEFAULT_LATEST_RELEASE_API_URL =
            "https://api.github.com/repos/$DEFAULT_REPO/releases/latest"
        const val DEFAULT_RELEASES_PAGE_URL =
            "https://github.com/$DEFAULT_REPO/releases/latest"
        const val CACHE_TTL_MS = 10L * 60L * 1000L
        const val MAX_RELEASE_NOTES_CHARS = 8_192
        const val MAX_APK_BYTES = 200L * 1024L * 1024L
        private val ALLOWED_RELEASE_PATH_PREFIX = "/${DEFAULT_REPO.lowercase(Locale.ROOT)}/releases"
        private val SEMVER_RE = Regex("^v?(\\d+)(?:\\.(\\d+))?(?:\\.(\\d+))?")
        private val SHA256_LINE_RE = Regex("^([0-9a-fA-F]{64})\\s+\\*?(.+)$")

        fun defaultHttpClient(): OkHttpClient = OkHttpClient.Builder()
            .connectTimeout(10, TimeUnit.SECONDS)
            .readTimeout(30, TimeUnit.SECONDS)
            .followRedirects(true)
            .followSslRedirects(true)
            .build()

        fun normalizeVersion(raw: String?): String? {
            val trimmed = raw?.trim().orEmpty()
            val match = SEMVER_RE.find(trimmed) ?: return null
            val maj = match.groupValues[1].toIntOrNull() ?: return null
            val min = match.groupValues[2].toIntOrNull() ?: 0
            val pat = match.groupValues[3].toIntOrNull() ?: 0
            return "$maj.$min.$pat"
        }

        fun compareSemVer(a: String, b: String): Int {
            val pa = normalizeVersion(a)?.split('.')?.map { it.toInt() } ?: return 0
            val pb = normalizeVersion(b)?.split('.')?.map { it.toInt() } ?: return 0
            for (i in 0..2) {
                if (pa[i] != pb[i]) return pa[i].compareTo(pb[i])
            }
            return 0
        }

        fun isAllowedDownloadOrReleaseUrl(rawUrl: String?, allowLoopbackForTest: Boolean = false): Boolean {
            if (rawUrl.isNullOrBlank()) return false
            val uri = try {
                URI(rawUrl.trim())
            } catch (_: Exception) {
                return false
            }
            if (uri.userInfo != null) return false
            val host = uri.host?.lowercase(Locale.ROOT) ?: return false
            val scheme = uri.scheme?.lowercase(Locale.ROOT) ?: return false
            if (allowLoopbackForTest && (host == "127.0.0.1" || host == "localhost") && scheme == "http") {
                return true
            }
            if (scheme != "https") return false
            if (host == "objects.githubusercontent.com" || host == "release-assets.githubusercontent.com") {
                return true
            }
            if (host == "github.com") {
                val path = uri.path?.lowercase(Locale.ROOT).orEmpty()
                return path == ALLOWED_RELEASE_PATH_PREFIX || path.startsWith("$ALLOWED_RELEASE_PATH_PREFIX/")
            }
            return false
        }

        fun selectFlavorAsset(
            assets: JsonArray,
            flavor: String,
            allowLoopbackForTest: Boolean = false
        ): SelectedAsset? {
            val wantFoss = flavor.equals("foss", ignoreCase = true)
            for (elem in assets) {
                val obj = runCatching { elem.jsonObject }.getOrNull() ?: continue
                val name = obj["name"]?.jsonPrimitive?.contentOrNull ?: continue
                val lower = name.lowercase(Locale.ROOT)
                if (!lower.endsWith(".apk")) continue
                val isFoss = lower.contains("foss")
                val isFull = lower.contains("full")
                val matches = if (wantFoss) isFoss else (isFull || !isFoss)
                if (!matches) continue
                val url = obj["browser_download_url"]?.jsonPrimitive?.contentOrNull ?: continue
                if (!isAllowedDownloadOrReleaseUrl(url, allowLoopbackForTest)) continue
                val size = obj["size"]?.jsonPrimitive?.longOrNull
                return SelectedAsset(name, url, size)
            }
            return null
        }

        fun selectSha256SumsAsset(
            assets: JsonArray,
            allowLoopbackForTest: Boolean = false
        ): SelectedAsset? {
            for (elem in assets) {
                val obj = runCatching { elem.jsonObject }.getOrNull() ?: continue
                val name = obj["name"]?.jsonPrimitive?.contentOrNull ?: continue
                val lower = name.lowercase(Locale.ROOT)
                if (lower != "sha256sums.txt" && lower != "sha256sums") continue
                val url = obj["browser_download_url"]?.jsonPrimitive?.contentOrNull ?: continue
                if (!isAllowedDownloadOrReleaseUrl(url, allowLoopbackForTest)) continue
                val size = obj["size"]?.jsonPrimitive?.longOrNull
                return SelectedAsset(name, url, size)
            }
            return null
        }

        fun parseSha256Sums(sumsText: String, targetAssetName: String): String? {
            val wantName = targetAssetName.trim()
            for (line in sumsText.lineSequence()) {
                val m = SHA256_LINE_RE.matchEntire(line.trim()) ?: continue
                val hash = m.groupValues[1].lowercase(Locale.ROOT)
                val filePart = m.groupValues[2].trim().substringAfterLast('/').substringAfterLast('\\')
                if (filePart == wantName) {
                    return hash
                }
            }
            return null
        }

        /**
         * Reads SHA-256 certificate digests from an uninstalled APK archive across API 26–36.
         * Why: API 28–32 has a known framework quirk where getPackageArchiveInfo(..., GET_SIGNING_CERTIFICATES)
         * can return null signingInfo; we fall back to GET_SIGNATURES while remaining fail-closed.
         */
        @Suppress("DEPRECATION")
        fun readApkSignerSha256Set(
            pm: PackageManager,
            apkPath: String,
            sdkInt: Int = Build.VERSION.SDK_INT
        ): Set<String> {
            val pkgInfo = getArchiveInfoCompat(pm, apkPath, sdkInt) ?: return emptySet()
            return extractSignerDigests(pkgInfo, sdkInt) {
                pm.getPackageArchiveInfo(apkPath, PackageManager.GET_SIGNATURES)
            }
        }

        @Suppress("DEPRECATION")
        fun readInstalledSignerSha256Set(
            pm: PackageManager,
            packageName: String,
            sdkInt: Int = Build.VERSION.SDK_INT
        ): Set<String> {
            val pkgInfo = if (sdkInt >= Build.VERSION_CODES.TIRAMISU && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.getPackageInfo(
                    packageName,
                    PackageManager.PackageInfoFlags.of(PackageManager.GET_SIGNING_CERTIFICATES.toLong())
                )
            } else if (sdkInt >= Build.VERSION_CODES.P && Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                pm.getPackageInfo(packageName, PackageManager.GET_SIGNING_CERTIFICATES)
            } else {
                pm.getPackageInfo(packageName, PackageManager.GET_SIGNATURES)
            }
            return extractSignerDigests(pkgInfo, sdkInt) {
                pm.getPackageInfo(packageName, PackageManager.GET_SIGNATURES)
            }
        }

        @Suppress("DEPRECATION")
        private fun getArchiveInfoCompat(
            pm: PackageManager,
            apkPath: String,
            sdkInt: Int
        ): PackageInfo? {
            return if (sdkInt >= Build.VERSION_CODES.TIRAMISU && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.getPackageArchiveInfo(
                    apkPath,
                    PackageManager.PackageInfoFlags.of(PackageManager.GET_SIGNING_CERTIFICATES.toLong())
                )
            } else if (sdkInt >= Build.VERSION_CODES.P && Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                pm.getPackageArchiveInfo(apkPath, PackageManager.GET_SIGNING_CERTIFICATES)
            } else {
                pm.getPackageArchiveInfo(apkPath, PackageManager.GET_SIGNATURES)
            }
        }

        @Suppress("DEPRECATION")
        private fun extractSignerDigests(
            pkgInfo: PackageInfo,
            sdkInt: Int,
            legacyFallback: () -> PackageInfo?
        ): Set<String> {
            val sigs = if (sdkInt >= Build.VERSION_CODES.P && Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                pkgInfo.signingInfo?.let { info ->
                    if (info.hasMultipleSigners()) info.apkContentsSigners else info.signingCertificateHistory
                } ?: legacyFallback()?.signatures
            } else {
                pkgInfo.signatures
            } ?: return emptySet()

            val digest = MessageDigest.getInstance("SHA-256")
            return sigs.mapNotNull { sig ->
                val raw = sig?.toByteArray() ?: return@mapNotNull null
                digest.reset()
                digest.digest(raw).toHexLower()
            }.toSet()
        }

        private fun ByteArray.toHexLower(): String {
            val sb = StringBuilder(size * 2)
            for (b in this) {
                sb.append(String.format("%02x", b.toInt() and 0xFF))
            }
            return sb.toString()
        }
    }
}
