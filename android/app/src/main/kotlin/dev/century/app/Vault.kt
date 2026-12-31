package dev.century.app

import android.content.Context
import android.os.Build
import android.provider.Settings
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import dev.century.core.Me
import dev.century.core.Told
import dev.century.core.Relay
import dev.century.core.relayAddress
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.security.KeyStore
import java.util.UUID
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** The app's settings. The relay password is kept encrypted with a key that never leaves Android's keystore. */
class Vault(private val context: Context) {
    private val prefs = context.getSharedPreferences("century", Context.MODE_PRIVATE)

    var theme: String get() = prefs.getString("theme", "auto")!!; set(v) = prefs.edit().putString("theme", v).apply()
    var language: String get() = prefs.getString("language", "auto")!!; set(v) = prefs.edit().putString("language", v).apply()
    /** The app asks for a fingerprint or the phone's PIN. */
    var lock: Boolean get() = prefs.getBoolean("lock", false); set(v) = prefs.edit().putBoolean("lock", v).apply()
    /** Show what happened after a long time away. */
    var catchup: Boolean get() = prefs.getBoolean("catchup", true); set(v) = prefs.edit().putBoolean("catchup", v).apply()
    /** When the app was last on the screen, and which agents were on then. */
    var leftAt: Long get() = prefs.getLong("leftAt", 0); set(v) = prefs.edit().putLong("leftAt", v).apply()
    var leftOn: List<String> get() = prefs.getStringSet("leftOn", null).orEmpty().toList(); set(v) = prefs.edit().putStringSet("leftOn", v.toSet()).apply()
    var shareTo: String get() = prefs.getString("shareTo", "")!!; set(v) = prefs.edit().putString("shareTo", v).apply()
    var asked: Boolean get() = prefs.getBoolean("asked", false); set(v) = prefs.edit().putBoolean("asked", v).apply()
    var planAt: Long get() = prefs.getLong("planAt", 0); set(v) = prefs.edit().putLong("planAt", v).apply()
    var plan: PlanLeft? by kept("plan")
    var told: Told? by kept("told")
    private var ruled: Rules? by kept("rules")
    var rules: Rules get() = ruled ?: Rules(); set(v) { ruled = v }
    /** Outside the app only who is said, never what. */
    val hush get() = rules.hide || lock || signInId.isEmpty()

    /** A value kept as JSON, read once. */
    private inline fun <reified T : Any> kept(key: String) = object : kotlin.properties.ReadWriteProperty<Any?, T?> {
        @Volatile private var have: T? = null; @Volatile private var read = false
        override fun getValue(thisRef: Any?, property: kotlin.reflect.KProperty<*>): T? { if (!read) { have = prefs.getString(key, null)?.let { runCatching { Json.decodeFromString<T>(it) }.getOrNull() }; read = true }; return have }
        override fun setValue(thisRef: Any?, property: kotlin.reflect.KProperty<*>, value: T?) { have = value; read = true; prefs.edit().putString(key, value?.let { Json.encodeToString(it) }).apply() }
    }

    val deviceId: String get() = prefs.getString("device", null) ?: UUID.randomUUID().toString().also { prefs.edit().putString("device", it).apply() }
    val url: String get() = prefs.getString("url", "")!!
    val name: String get() = prefs.getString("name", null) ?: Settings.Global.getString(context.contentResolver, Settings.Global.DEVICE_NAME)?.takeIf { it.isNotBlank() } ?: Build.MODEL

    /** Another one at each sign-in: what the phone keeps belongs to it. */
    val signInId: String get() = prefs.getString("signIn", "")!!

    /** The relay the owner signed in to. Null: not yet, or the key is gone (then the password is asked again). */
    fun relay(): Relay? {
        val address = relayAddress(url.ifEmpty { return null }, BuildConfig.DEBUG) ?: return null
        if (signInId.isEmpty()) return null
        val sealed = prefs.getString("password", null) ?: return null
        val password = runCatching { open(sealed) }.getOrNull() ?: return null
        return Relay(address, password, Me(deviceId, name))
    }

    fun signIn(url: String, password: String, name: String) =
        prefs.edit().putString("url", url).putString("password", seal(password)).putString("name", name).putString("signIn", UUID.randomUUID().toString()).apply()

    /** The sign-in and its lock go together. */
    fun forget() { prefs.edit().remove("password").remove("signIn").remove("lock").commit() }
    /** What is left of it, when nothing works for it any more. */
    fun signOut() {
        told = null; plan = null
        prefs.edit().remove("leftAt").remove("leftOn").remove("shareTo").remove("planAt").commit()
        runCatching { store().deleteEntry(ALIAS) }
    }

    private fun store() = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    private fun key(): SecretKey = store().getKey(ALIAS, null) as? SecretKey ?: KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").run {
        init(KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setKeySize(256).build())
        generateKey()
    }

    private fun seal(text: String): String {
        val cipher = Cipher.getInstance(MODE).apply { init(Cipher.ENCRYPT_MODE, key()) }
        return Base64.encodeToString(cipher.iv + cipher.doFinal(text.toByteArray()), Base64.NO_WRAP)
    }
    private fun open(sealed: String): String {
        val bytes = Base64.decode(sealed, Base64.NO_WRAP)
        val cipher = Cipher.getInstance(MODE).apply { init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, bytes, 0, IV)) }
        return String(cipher.doFinal(bytes, IV, bytes.size - IV))
    }
    private companion object { const val ALIAS = "century-relay"; const val MODE = "AES/GCM/NoPadding"; const val IV = 12 }
}
