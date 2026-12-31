package dev.century.core

import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener

enum class LinkState { Off, Connecting, On, /** The relay has no live link yet. */ Old, /** The password was not taken. */ Refused }

/** A conversation has a new post or an edit. */
data class Changed(val roomId: String, val seq: Long, val rev: Long)

/** The order was not done. The text comes from the other computer or says why it could not be asked. */
class OrderError(message: String) : Exception(message)

/**
 * The live link of one relay (relay/src/link.ts): which computers are on, what changed, and orders
 * to a computer. Nothing waits here: an order to a computer that is off fails at once.
 */
class Link(private val relay: Relay, private val scope: CoroutineScope) {
    private val _state = MutableStateFlow(LinkState.Off)
    private val _devices = MutableStateFlow<List<LinkDevice>>(emptyList())
    private val _changes = MutableSharedFlow<Changed>(extraBufferCapacity = 256, onBufferOverflow = BufferOverflow.DROP_OLDEST)
    val state: StateFlow<LinkState> = _state.asStateFlow()
    /** Computers that take orders now. */
    val computers: StateFlow<List<LinkDevice>> = _devices.asStateFlow()
    val changes: SharedFlow<Changed> = _changes.asSharedFlow()

    private class Asked(val to: String, val answer: CompletableDeferred<JsonElement> = CompletableDeferred())
    private val asked = ConcurrentHashMap<String, Asked>()
    @Volatile private var socket: WebSocket? = null
    private var job: Job? = null
    private val hurry = kotlinx.coroutines.channels.Channel<Unit>(kotlinx.coroutines.channels.Channel.CONFLATED)

    @Synchronized fun start() {
        if (job?.isActive == true) return
        job = scope.launch {
            var tries = 0
            while (true) {
                _state.value = LinkState.Connecting
                val since = System.nanoTime()
                val end = run()
                _devices.value = emptyList()
                fail("The connection to the relay was lost.")
                _state.value = end
                val late = end == LinkState.Old || end == LinkState.Refused
                if (System.nanoTime() - since > TimeUnit.SECONDS.toNanos(60)) tries = 0
                val wait = if (late) LATER else BACKOFF[minOf(tries++, BACKOFF.lastIndex)]
                // retry() ends the wait: the app came back to the front, or the network did.
                withTimeoutOrNull(wait) { hurry.receive() }?.let { tries = 0 }
            }
        }
    }

    @Synchronized fun stop() {
        job?.cancel(); job = null
        socket?.cancel(); socket = null
        _devices.value = emptyList()
        _state.value = LinkState.Off
        fail("The connection to the relay was closed.")
    }

    fun retry() { hurry.trySend(Unit) }

    /** One connection, until it ends. */
    private suspend fun run(): LinkState {
        val ended = CompletableDeferred<LinkState>()
        val url = relay.url.newBuilder().encodedPath("/v1/link").addQueryParameter("device", relay.me.id).addQueryParameter("name", relay.me.name)
            .addQueryParameter("platform", "android").addQueryParameter("watch", "1").build()
        val mine = client.newWebSocket(relay.request("").newBuilder().url(url).build(), object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) { _state.value = LinkState.On }
            override fun onMessage(webSocket: WebSocket, text: String) { runCatching { take(text) } }
            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) { webSocket.close(1000, null); ended.complete(LinkState.Connecting) }
            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) { ended.complete(LinkState.Connecting) }
            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                ended.complete(when (response?.code) { 404, 405 -> LinkState.Old; 401, 403 -> LinkState.Refused; else -> LinkState.Connecting })
            }
        })
        socket = mine
        try { return ended.await() } finally { mine.cancel(); if (socket === mine) socket = null }
    }

    private fun take(text: String) {
        val f = json.parseToJsonElement(text).jsonObject
        fun str(key: String) = (f[key] as? JsonPrimitive)?.contentOrNull
        when (str("t")) {
            "devices" -> {
                val on = f["devices"]?.let { json.decodeFromJsonElement<List<LinkDevice>>(it) }.orEmpty().filter { it.serves && it.deviceId != relay.me.id }
                _devices.value = on
                // An order whose computer left will never be answered.
                asked.filterValues { a -> on.none { it.deviceId == a.to } }.keys.forEach { gone(it) }
            }
            "changed" -> _changes.tryEmit(Changed(str("roomId") ?: return, f["seq"]?.jsonPrimitive?.longOrNull ?: 0, f["rev"]?.jsonPrimitive?.longOrNull ?: 0))
            "gone" -> gone(str("id") ?: return)
            "result" -> {
                // Only the computer that was asked may answer.
                val id = str("id") ?: return
                val a = asked[id]?.takeIf { it.to == str("from") } ?: return
                asked.remove(id)
                if (str("ok") == "true") a.answer.complete(f["result"] ?: JsonNull) else a.answer.completeExceptionally(OrderError(str("error") ?: "It did not work."))
            }
        }
    }

    private fun gone(id: String) { asked.remove(id)?.answer?.completeExceptionally(OrderError("That computer is not connected.")) }
    private fun fail(why: String) = asked.keys.toList().forEach { asked.remove(it)?.answer?.completeExceptionally(OrderError(why)) }

    /** Asks one computer to do something. Throws [OrderError] with a sentence when it was not done. */
    suspend fun call(to: String, op: String, params: JsonObject = JsonObject(emptyMap()), wait: Long = 60_000): JsonElement {
        val open = socket.takeIf { _state.value == LinkState.On } ?: throw OrderError("Not connected to the relay.")
        val id = UUID.randomUUID().toString()
        val frame = obj("t" to JsonPrimitive("call"), "id" to JsonPrimitive(id), "to" to JsonPrimitive(to), "op" to JsonPrimitive(op), "params" to params).toString()
        val a = Asked(to)
        asked[id] = a
        try {
            if (!open.send(frame)) throw OrderError("Not connected to the relay.")
            // The connection may have ended between the check and this order.
            if (socket !== open) throw OrderError("The connection to the relay was lost.")
            return withTimeout(wait) { a.answer.await() }
        } catch (_: TimeoutCancellationException) {
            throw OrderError("That computer did not answer in time. It may still have done it.")
        } finally { asked.remove(id) }
    }

    suspend fun board(computer: String): Computer = json.decodeFromJsonElement(call(computer, "board", wait = 15_000))
    /** Waits on the other side until the screen differs from `at`, 12 seconds at most. */
    suspend fun look(computer: String, target: JsonObject, at: String): Screen =
        json.decodeFromJsonElement(call(computer, "agent.look", JsonObject(target + ("at" to JsonPrimitive(at))), wait = 25_000))

    private companion object {
        val client = http.newBuilder().pingInterval(30, TimeUnit.SECONDS).readTimeout(0, TimeUnit.SECONDS).build()
        val BACKOFF = longArrayOf(1_000, 3_000, 8_000, 20_000, 45_000)
        const val LATER = 10 * 60_000L
    }
}
