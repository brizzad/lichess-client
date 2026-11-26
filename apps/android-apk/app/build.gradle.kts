plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.lichessreview.app"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.lichessreview.app"
        minSdk = 26
        targetSdk = 35
        versionCode = 12
        versionName = "0.1.11"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            // Signed with debug keystore by default for easy sideloading; replace with your release keystore for Play Store
            signingConfig = signingConfigs.getByName("debug")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.webkit:webkit:1.12.1")
}
