package dev.century.core

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import okhttp3.HttpUrl

/** What the QR code of Settings > Relays > Add phone holds (src-tauri/src/store/relay_profiles/phone.rs). */
class PhoneCode(val address: HttpUrl, val name: String, val password: String) {
    override fun toString() = "PhoneCode($address)"
}

private const val MARK = "century-relay:"

/** Null: not a code of Century, or one this app can't use safely. */
fun phoneCode(text: String, plain: Boolean = false): PhoneCode? {
    if (!text.startsWith(MARK)) return null
    val o = runCatching { json.parseToJsonElement(text.removePrefix(MARK)) as? JsonObject }.getOrNull() ?: return null
    fun str(key: String) = (o[key] as? JsonPrimitive)?.contentOrNull.orEmpty()
    val password = str("password")
    if (str("v") != "1" || password.length !in 1..1200 || password.any { it !in '!'..'~' }) return null
    return PhoneCode(relayAddress(str("url"), plain) ?: return null, str("name").filterNot(Char::isISOControl).trim().take(80), password)
}
