plugins { id("com.android.application"); id("org.jetbrains.kotlin.android") }

android {
    namespace = "com.radx.busdevice"
    compileSdk = 35
    defaultConfig {
        applicationId = "com.radx.busdevice"
        minSdk = 26
        targetSdk = 35
        versionCode = (System.getenv("VERSION_CODE") ?: "1").toInt()
        versionName = "2.0"
        buildConfigField("String", "START_URL", "\"https://radx-bus.vercel.app/bus-device\"")
    }
    // Every update must carry the same signature. The key lives only in the repository's secrets, see README.md.
    val keyFile = System.getenv("BUS_KEYSTORE_FILE")
    if (!keyFile.isNullOrBlank()) signingConfigs.create("release") {
        storeFile = file(keyFile)
        storePassword = System.getenv("BUS_KEYSTORE_PASSWORD")
        keyAlias = System.getenv("BUS_KEY_ALIAS")
        keyPassword = System.getenv("BUS_KEYSTORE_PASSWORD")
    }
    buildTypes { release { isMinifyEnabled = false; signingConfig = signingConfigs.findByName("release") } }
    buildFeatures { buildConfig = true }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    kotlinOptions { jvmTarget = "17" }
}
