plugins {
    alias(libs.plugins.kotlin.jvm)
    alias(libs.plugins.kotlin.serialization)
}

java {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
}
kotlin { compilerOptions { jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17 } }

dependencies {
    api(libs.okhttp)
    api(libs.serialization.json)
    api(libs.coroutines)
    testImplementation(libs.junit)
}

// `CENTURY_RELAY_URL` and `CENTURY_RELAY_SECRET` point LiveRelayTest at a relay (tools/relay-test.mjs starts one).
tasks.test { useJUnit(); testLogging { events("failed", "skipped"); exceptionFormat = org.gradle.api.tasks.testing.logging.TestExceptionFormat.FULL } }
