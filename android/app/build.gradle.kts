plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.serialization)
    alias(libs.plugins.ksp)
    // AGP 9.x includes built-in Kotlin support; do not apply org.jetbrains.kotlin.android.
}

val sp27VersionName = providers.gradleProperty("sp27VersionName").orElse("1.4.1").get()
val sp27BaseVersionCode: Int = providers.gradleProperty("sp27BaseVersionCode").orNull?.toIntOrNull()
    ?: run {
        val parts = sp27VersionName.substringBefore('-').split('.')
        val maj = parts.getOrNull(0)?.toIntOrNull() ?: 1
        val min = parts.getOrNull(1)?.toIntOrNull() ?: 0
        val pat = parts.getOrNull(2)?.toIntOrNull() ?: 0
        maj * 1_000_000 + min * 1_000 + pat * 10
    }
val allowDebugSignRelease = providers.gradleProperty("sp27AllowDebugSignRelease")
    .map { it.equals("true", ignoreCase = true) }
    .orElse(false)
    .get()
val releaseKeystorePath = providers.gradleProperty("SP27_KEYSTORE_PATH")
    .orElse(providers.environmentVariable("SP27_KEYSTORE_PATH"))
    .orNull
    ?.takeIf { it.isNotBlank() }

android {
    namespace = "com.bear27570.scoutingpro"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.bear27570.scoutingpro"
        minSdk = 26
        targetSdk = 36
        // Deterministic versionCode: major*1_000_000 + minor*1_000 + patch*10 + flavorOffset (foss=0, full=1)
        versionName = sp27VersionName
        versionCode = sp27BaseVersionCode + 1
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    signingConfigs {
        if (releaseKeystorePath != null) {
            create("release") {
                storeFile = file(releaseKeystorePath)
                storePassword = providers.gradleProperty("SP27_KEYSTORE_PASSWORD")
                    .orElse(providers.environmentVariable("SP27_KEYSTORE_PASSWORD"))
                    .orNull
                keyAlias = providers.gradleProperty("SP27_KEY_ALIAS")
                    .orElse(providers.environmentVariable("SP27_KEY_ALIAS"))
                    .orNull
                keyPassword = providers.gradleProperty("SP27_KEY_PASSWORD")
                    .orElse(providers.environmentVariable("SP27_KEY_PASSWORD"))
                    .orNull
            }
        }
    }

    flavorDimensions += "gms"
    productFlavors {
        create("full") {
            dimension = "gms"
            versionCode = sp27BaseVersionCode + 1
            buildConfigField("boolean", "HAS_GMS_NEARBY", "true")
            buildConfigField("String", "DIST_FLAVOR", "\"full\"")
        }
        create("foss") {
            dimension = "gms"
            versionCode = sp27BaseVersionCode
            buildConfigField("boolean", "HAS_GMS_NEARBY", "false")
            buildConfigField("String", "DIST_FLAVOR", "\"foss\"")
        }
    }

    buildFeatures {
        buildConfig = true
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            // Why: Never silently debug-sign CI release artifacts; local smoke tests must opt in explicitly.
            signingConfig = when {
                releaseKeystorePath != null -> signingConfigs.getByName("release")
                allowDebugSignRelease -> signingConfigs.getByName("debug")
                else -> null
            }
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_21
        targetCompatibility = JavaVersion.VERSION_21
    }

    testOptions {
        unitTests.isIncludeAndroidResources = true
        unitTests.all {
            it.useJUnitPlatform()
            // Isolate each test class in its own worker JVM so Robolectric's global Conscrypt
            // security provider cannot pollute pure-JVM JCE tests (e.g. AospCryptoAndBeaconTest).
            it.forkEvery = 1L
        }
    }

    packaging {
        resources {
            excludes += setOf(
                "META-INF/LICENSE.md",
                "META-INF/LICENSE-notice.md",
                "META-INF/AL2.0",
                "META-INF/LGPL2.1"
            )
        }
    }
}

ksp {
    arg("room.generateKotlin", "true")
}

val frontendDistDir = layout.projectDirectory.dir("../../frontend/dist-android")
val webAssetsTargetDir = layout.projectDirectory.dir("src/main/assets/web")

val syncWebAssets by tasks.registering(Sync::class) {
    group = "build"
    description = "Copies frontend/dist-android into app/src/main/assets/web"
    doFirst {
        val indexFile = frontendDistDir.file("index.html").asFile
        if (!indexFile.exists()) {
            throw GradleException(
                "Missing ${indexFile.absolutePath}. Run 'npm run build:android' in frontend/ first."
            )
        }
    }
    from(frontendDistDir)
    into(webAssetsTargetDir)
}

tasks.matching {
    (it.name.startsWith("merge") && it.name.endsWith("Assets")) ||
        it.name.startsWith("lint") ||
        it.name.startsWith("package")
}.configureEach {
    mustRunAfter(syncWebAssets)
}

dependencies {
    implementation(libs.androidx.webkit)
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.activity.ktx)
    implementation(libs.androidx.lifecycle.service)
    implementation(libs.androidx.lifecycle.runtime.ktx)
    implementation(libs.androidx.room.runtime)
    implementation(libs.androidx.room.ktx)
    ksp(libs.androidx.room.compiler)
    implementation(platform(libs.okhttp.bom))
    implementation(libs.okhttp)
    implementation(libs.kotlinx.serialization.json)
    implementation(libs.kotlinx.coroutines.android)
    implementation(libs.usb.serial.android)

    // Strictly isolated: ZERO GMS bytecode enters the foss APK
    "fullImplementation"(libs.play.services.nearby)
    "fullImplementation"(libs.play.services.base)
    "fullImplementation"(libs.kotlinx.coroutines.play.services)
    // Why: play-services-base/basement pull transitive androidx.fragment:1.1.0, which triggers
    // InvalidFragmentVersionForActivityResult in lintVitalFullRelease; override it cleanly >= 1.3.0.
    "fullImplementation"(libs.androidx.fragment)

    testImplementation(platform(libs.junit.bom))
    testImplementation(libs.junit.jupiter)
    // Required so Robolectric (@RunWith(RobolectricTestRunner::class)) runs on JUnit Platform
    testImplementation(libs.junit.vintage.engine)
    testImplementation(libs.junit4)
    testRuntimeOnly(libs.junit.platform.launcher)
    testImplementation(libs.robolectric)
    testImplementation(libs.mockk)
    testImplementation(libs.kotlinx.coroutines.test)
    testImplementation(platform(libs.okhttp.bom))
    testImplementation(libs.okhttp.mockwebserver)

    androidTestImplementation(libs.androidx.test.ext.junit)
    androidTestImplementation(libs.androidx.test.runner)
    androidTestImplementation(libs.androidx.test.espresso.core)
    androidTestImplementation(libs.mockk.android)
}
