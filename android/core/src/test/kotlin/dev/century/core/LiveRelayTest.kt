package dev.century.core

import java.util.UUID
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.JsonPrimitive
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Test

/** Against the real relay code (tools/relay-test.mjs starts one and sets the two variables). */
class LiveRelayTest {
    private val url = System.getenv("CENTURY_RELAY_URL").orEmpty()
    private val secret = System.getenv("CENTURY_RELAY_SECRET").orEmpty()

    @Test fun aPhoneReadsWritesAndGivesOrders() = runBlocking {
        assumeTrue("no relay given", url.isNotEmpty())
        val me = Me(UUID.randomUUID().toString(), "Pixel ทดสอบ")
        val relay = Relay(relayAddress(url, true)!!, secret, me)
        assertEquals(1, relay.health().link); assertEquals(1, relay.health().posts)
        val wrong = runCatching { Relay(relay.url, "wrong", me).spaces() }.exceptionOrNull() as RelayError
        assertTrue(wrong.wrongPassword)
        assertEquals(0, (runCatching { Relay(relayAddress("http://127.0.0.1:9", true)!!, "x", me).spaces() }.exceptionOrNull() as RelayError).status)

        val space = relay.spaces().first()
        val chat = relay.space(space.id).shown.first { it.kind == "chat" }
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        val link = Link(relay, scope).also { it.start() }
        try {
            withTimeout(10_000) { link.state.first { it == LinkState.On } }
            assertTrue(runCatching { link.call("nobody", "board") }.exceptionOrNull()!!.message!!.contains("not connected"))

            // A post is announced, comes back in a page, and is one post when sent twice.
            relay.sync(listOf(space.id))
            val heard = async { withTimeout(10_000) { link.changes.first { it.roomId == chat.roomId } } }
            kotlinx.coroutines.yield()
            val file = relay.upload(space.id, chat.id, "ภาพ + 1.txt", "text/plain", "สวัสดี".toByteArray())
            assertEquals("ภาพ + 1.txt", file.name)
            val post = NewPost(UUID.randomUUID().toString(), "สวัสดีจากมือถือ", "note", me.id, me.name, attachments = listOf(file))
            val sent = relay.post(space.id, chat.id, post)
            assertEquals(sent.seq, relay.post(space.id, chat.id, post).seq)
            assertEquals("You · Pixel ทดสอบ", sent.author)
            heard.await()
            val page = relay.posts(space.id, chat.id, limit = 1)
            assertEquals(post.id, page.messages.single().id)
            assertEquals("สวัสดี", relay.file(space.id, chat.id, page.messages.single().attachments.single().id).toString(Charsets.UTF_8))
            assertEquals(page.seq, relay.sync(listOf(space.id)).spaces[space.id]!!.rooms[chat.roomId]!![0])

            // A computer answers an order; then it leaves in the middle of one.
            val mac = computer(relay)
            withTimeout(10_000) { link.computers.first { it.size == 1 } }
            assertEquals("Mac", link.board("mac").computer)
            val said = runCatching { link.call("mac", "agent.stop", obj("sessionId" to JsonPrimitive("x"))) }.exceptionOrNull()
            assertEquals("No such agent.", (said as OrderError).message)
            val stuck = async { runCatching { link.call("mac", "never") }.exceptionOrNull() }
            kotlinx.coroutines.delay(300)
            mac.close(1000, null)
            assertTrue(withTimeout(10_000) { stuck.await() } is OrderError)

            val refused = Link(Relay(relay.url, "wrong", me), scope).also { it.start() }
            withTimeout(10_000) { refused.state.first { it == LinkState.Refused } }
            refused.stop()
        } finally { link.stop(); scope.cancel() }
    }

    private fun computer(relay: Relay): WebSocket = http.newWebSocket(
        Request.Builder().url(relay.url.newBuilder().encodedPath("/v1/link").query("device=mac&name=Mac&platform=macos&serves=1").build()).header("authorization", "Bearer $secret").build(),
        object : WebSocketListener() {
            override fun onMessage(webSocket: WebSocket, text: String) {
                val id = Regex("\"id\":\"([^\"]+)\"").find(text)?.groupValues?.get(1) ?: return
                val from = Regex("\"from\":\"([^\"]+)\"").find(text)?.groupValues?.get(1) ?: return
                when {
                    "\"op\":\"board\"" in text -> webSocket.send("""{"t":"result","id":"$id","to":"$from","ok":true,"result":{"computer":"Mac","agents":[{"id":"a","name":"Molt","new":1}],"night":null}}""")
                    "agent.stop" in text -> webSocket.send("""{"t":"result","id":"$id","to":"$from","ok":false,"error":"No such agent."}""")
                }
            }
        })
}
