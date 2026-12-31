package dev.century.core

import java.io.IOException
import java.net.URLEncoder
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.Call
import okhttp3.Callback
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response

/** `status` 0: the relay was not reached. The message is a sentence a person can read. */
class RelayError(val status: Int, message: String) : IOException(message) {
    val wrongPassword get() = status == 401 || status == 403
}

/** Who this phone is. `id` is a UUID made once. */
data class Me(val id: String, val name: String)

/**
 * The relay's address as the owner types or pastes it. HTTPS only. `plain`: a build for development also
 * takes a relay on this machine itself, or on the computer an emulator runs on.
 */
fun relayAddress(typed: String, plain: Boolean = false): HttpUrl? {
    val text = typed.trim().let { if ("://" in it) it else "https://$it" }
    val url = text.toHttpUrlOrNull() ?: return null
    if (url.username.isNotEmpty() || url.password.isNotEmpty()) return null
    val own = url.host in setOf("localhost", "127.0.0.1", "10.0.2.2")
    if (!url.isHttps && !(plain && own)) return null
    return url.newBuilder().encodedPath("/").query(null).fragment(null).build()
}

internal val http: OkHttpClient = OkHttpClient.Builder()
    .connectTimeout(10, TimeUnit.SECONDS).readTimeout(40, TimeUnit.SECONDS).writeTimeout(60, TimeUnit.SECONDS)
    // The password goes to the address the owner typed and nowhere else.
    .followRedirects(false).followSslRedirects(false).build()

/** One relay with its password, over HTTP. Never prints the password. */
class Relay(val url: HttpUrl, internal val secret: String, val me: Me) {
    override fun toString() = "Relay(${url.host})"

    suspend fun health(): Health = json.decodeFromString(text(request("health", signed = false)))
    suspend fun spaces(): List<SpaceRow> = json.decodeFromString<SpaceList>(text(request("v1/spaces"))).spaces
    suspend fun space(id: String): SpaceDetail = json.decodeFromString(text(request("v1/spaces/$id")))

    /** Where each conversation is, for what is unread. Without a heartbeat: a phone is no computer of the Space. */
    suspend fun sync(spaces: List<String>): Sync {
        val answers = spaces.chunked(SYNC_MAX).map { ids ->
            val rows = buildJsonArray { ids.forEach { add(obj("id" to JsonPrimitive(it), "presence" to JsonPrimitive(""), "heartbeat" to JsonNull)) } }
            val body = obj("deviceId" to JsonPrimitive(me.id), "deviceName" to JsonPrimitive(me.name), "platform" to JsonPrimitive("android"), "spaces" to rows)
            json.decodeFromString<Sync>(text(request("v1/spaces/sync", "POST", body(body))))
        }
        return Sync(answers.fold(emptyMap()) { all, one -> all + one.spaces })
    }

    suspend fun posts(space: String, channel: String, after: Long? = null, before: Long? = null, limit: Int = 50): Page {
        val query = listOfNotNull(after?.let { "after=$it" }, before?.let { "before=$it" }, "limit=$limit").joinToString("&")
        return json.decodeFromString(text(request("v1/spaces/$space/channels/$channel/posts?$query")))
    }

    /** Safe to send again after a lost answer: the relay keeps one post per id. */
    suspend fun post(space: String, channel: String, post: NewPost): Message =
        json.decodeFromString<Sent>(text(request("v1/spaces/$space/channels/$channel/posts", "POST", json.encodeToString(NewPost.serializer(), post).toRequestBody(JSON)))).message

    suspend fun upload(space: String, channel: String, name: String, mime: String, bytes: ByteArray): Attachment {
        val type = runCatching { mime.toMediaType() }.getOrDefault("application/octet-stream".toMediaType())
        val request = request("v1/spaces/$space/channels/$channel/files", "POST", bytes.toRequestBody(type))
            .newBuilder().header("x-file-name", URLEncoder.encode(name, "UTF-8").replace("+", "%20")).build()
        return json.decodeFromString(text(request))
    }

    suspend fun file(space: String, channel: String, id: String): ByteArray = bytes(request("v1/spaces/$space/channels/$channel/files/$id"))

    /** Everything else of a Space: cards, issues, files. `path` starts after the Space's ID. */
    suspend fun send(space: String, path: String, method: String, body: JsonObject? = null): JsonElement =
        json.parseToJsonElement(text(request("v1/spaces/$space/$path", method, body?.let(::body))))

    internal fun request(path: String, method: String = "GET", body: RequestBody? = null, signed: Boolean = true): Request {
        val target = url.resolve("/$path") ?: throw RelayError(0, "Invalid address.")
        return Request.Builder().url(target).method(method, body ?: if (method == "GET") null else EMPTY)
            .apply { if (signed) header("authorization", "Bearer $secret") }.build()
    }

    private fun body(value: JsonElement) = value.toString().toRequestBody(JSON)
    private suspend fun text(request: Request): String = bytes(request).toString(Charsets.UTF_8)

    private suspend fun bytes(request: Request): ByteArray = suspendCancellableCoroutine { go ->
        val call = http.newCall(request)
        go.invokeOnCancellation { call.cancel() }
        call.enqueue(object : Callback {
            override fun onFailure(call: Call, e: IOException) = go.resumeWithException(RelayError(0, "Can't reach the relay."))
            override fun onResponse(call: Call, response: Response) {
                val read = runCatching { response.use { it.body.bytes() } }
                val bytes = read.getOrElse { return go.resumeWithException(RelayError(0, "Can't reach the relay.")) }
                if (response.isSuccessful) go.resume(bytes) else go.resumeWithException(RelayError(response.code, said(bytes, response.code)))
            }
        })
    }

    private fun said(bytes: ByteArray, code: Int): String = runCatching {
        json.parseToJsonElement(bytes.toString(Charsets.UTF_8)).jsonObject["error"]?.jsonPrimitive?.contentOrNull
    }.getOrNull()?.takeIf { it.isNotBlank() } ?: "The relay answered with an error ($code)."

    private companion object {
        val JSON = "application/json".toMediaType()
        val EMPTY = ByteArray(0).toRequestBody(null)
        const val SYNC_MAX = 32
    }
}
