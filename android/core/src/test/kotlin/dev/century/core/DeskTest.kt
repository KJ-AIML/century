package dev.century.core

import java.util.UUID
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Test

/** The whole desk against the real relay code (tools/relay-test.mjs). */
class DeskTest {
    private class Memory(var text: String? = null) : Shelf { override fun read() = text; override fun write(text: String) { this.text = text } }
    private val url = System.getenv("CENTURY_RELAY_URL").orEmpty()
    private val secret = System.getenv("CENTURY_RELAY_SECRET").orEmpty()
    private suspend fun Desk.until(what: String, test: (DeskState) -> Boolean) = try { withTimeout(15_000) { state.first(test) } } catch (e: Exception) { throw AssertionError("$what: ${state.value.copy(kept = Kept())}", e) }

    @Test fun twoPhonesFollowOneConversation() = runBlocking {
        assumeTrue("no relay given", url.isNotEmpty())
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        fun desk(name: String, shelf: Shelf, at: String = url) = Desk(Relay(relayAddress(at, true)!!, secret, Me(UUID.nameUUIDFromBytes(name.toByteArray()).toString(), name)), shelf, scope)
        val shelf = Memory()
        val one = desk("One", shelf); val two = desk("Two", Memory())
        try {
            one.start(); two.start()
            val s = one.until("loaded") { it.loaded && it.kept.threads.isNotEmpty() && it.link == LinkState.On }
            two.until("loaded") { it.loaded && it.kept.threads.isNotEmpty() && it.link == LinkState.On }
            val space = s.kept.spaces.first().id
            val chat = s.kept.details[space]!!.shown.first { it.kind == "chat" }.id
            assertEquals("the past is not unread", 0, s.unread(chat).posts)

            one.say(space, chat, "@You หนึ่ง").join()
            assertTrue(one.state.value.kept.outbox.isEmpty())
            assertEquals("@You หนึ่ง", one.state.value.kept.threads[chat]!!.shown.last().body)
            val got = two.until("announced") { d -> d.kept.threads[chat]!!.shown.any { it.body == "@You หนึ่ง" } }
            // An edit is seen after the next look.
            val id = got.kept.threads[chat]!!.messages.last().id
            one.relay.send(space, "channels/$chat/messages/$id", "PATCH", obj("body" to JsonPrimitive("แก้แล้ว"), "deviceId" to JsonPrimitive(one.relay.me.id)))
            two.pull(space, chat)
            assertEquals("แก้แล้ว", two.state.value.kept.threads[chat]!!.shown.last().body)

            // More posts than a page: read back to the first.
            repeat(60) { one.relay.post(space, chat, NewPost(UUID.randomUUID().toString(), "p$it", "note", one.relay.me.id, "One")) }
            two.pull(space, chat)
            assertEquals("p59", two.state.value.kept.threads[chat]!!.shown.last().body)
            val late = desk("Late", Memory()); late.refresh()
            assertTrue(late.state.value.kept.threads[chat]!!.older)
            while (late.state.value.kept.threads[chat]!!.older) late.older(space, chat)
            assertEquals(two.state.value.kept.threads[chat]!!.messages.map { it.seq }, late.state.value.kept.threads[chat]!!.messages.map { it.seq })

            // A card is made and seen.
            one.change(space, "board", "POST", "title" to JsonPrimitive("การ์ด"), "channelId" to JsonPrimitive(s.kept.details[space]!!.channels.first { it.kind == "board" }.id))
            assertEquals("การ์ด", one.state.value.kept.details[space]!!.boardCards.single().title)

            // A refused post says why and stays.
            two.say(space, chat, "x", recipient = UUID.randomUUID().toString()).join()
            assertTrue(two.state.value.kept.outbox.single().error.isNotEmpty())

            // Closed and opened again without a connection: all is there, and a new post waits.
            one.stop()
            val away = desk("One", shelf, "http://127.0.0.1:9")
            assertTrue(away.state.value.kept.threads[chat]!!.shown.isNotEmpty())
            away.say(space, chat, "ทีหลัง").join()
            assertEquals("", away.state.value.kept.outbox.single().error)
            assertTrue(away.state.value.offline)
            away.stop()
            val back = desk("One", shelf); back.start()
            back.until("sent later") { d -> d.kept.outbox.isEmpty() && d.kept.threads[chat]!!.shown.count { it.body == "ทีหลัง" } == 1 }
            back.stop()

            val wrong = Desk(Relay(one.relay.url, "wrong", one.relay.me), Memory(), scope); wrong.refresh()
            assertTrue(wrong.state.value.refused)
        } finally { two.stop(); scope.cancel() }
    }
}
