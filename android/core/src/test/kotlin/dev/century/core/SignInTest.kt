package dev.century.core

import java.nio.file.Files
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.joinAll
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.*
import org.junit.Test

/** What belongs to one sign-in stays there. No relay is needed. */
class SignInTest {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val dir = Files.createTempDirectory("century-shelf").toFile()
    private fun desk(shelf: Shelf) = Desk(Relay(relayAddress("http://127.0.0.1:9", true)!!, "x", Me("p", "Phone")), shelf, scope)
    @org.junit.After fun end() { scope.cancel(); dir.deleteRecursively() }

    @Test fun nothingOfOneRelayReachesTheNext() = runBlocking {
        val shelves = Shelves(dir)
        val a = desk(shelves.of("a"))
        a.say("s", "c", "only for A").join()
        a.front(true).join(); a.front(false).join()
        assertTrue(shelves.of("a").read()!!.contains("only for A"))
        // The same sign-in opened again still has it; another one never sees it, even before A is cleaned up.
        assertEquals(1, desk(shelves.of("a")).state.value.kept.outbox.size)
        assertTrue(desk(shelves.of("b")).state.value.kept.outbox.isEmpty())
        a.front(true).join(); a.close()
        shelves.keepOnly("b")
        assertNull(shelves.of("a").read())
        // Late work of A does nothing.
        a.say("s", "c", "late").join(); a.front(true).join(); a.start(); delay(2_500)
        assertEquals(LinkState.Off, a.link.state.value)
        assertEquals(emptyList<String>(), dir.list()!!.toList())
    }

    @Test fun theLastOfAQuickRowCounts() = runBlocking {
        val d = desk(Shelves(dir).of("a"))
        repeat(200) { n -> (0..n % 4).map { d.front(it % 2 == 0) }.plus(d.front(true)).joinAll(); assertNotEquals("round $n", LinkState.Off, d.link.state.value) }
        d.front(true); d.front(false).join()
        assertEquals(LinkState.Off, d.link.state.value)
        d.close()
    }

    /** Another post that names the same request is not the answer. */
    @Test fun anAnswerIsKnownByItsOwnPost() = runBlocking {
        val d = desk(Shelves(dir).of("a"))
        val need = Need("need-1", Spec(kind = "question", title = "t", questions = listOf(Question("Q?"))), "a", "A", 1, "s", "c", "m", "")
        d.say("s", "c", "about need-1")
        val sent = d.answer(need, "yes", mapOf("answers" to JsonObject(mapOf("Q?" to JsonPrimitive("yes")))))!!
        sent.job.join()
        assertEquals("yes", d.state.value.kept.waiting(sent.post)!!.post.body.lines().first())
        d.drop(sent.post)
        assertNull(d.state.value.kept.waiting(sent.post)); assertEquals(1, d.state.value.kept.outbox.size)
        d.close()
    }

    @Test fun aPostAloneAllowsNothing() = runBlocking {
        fun need(kind: String, computer: String = "", vararg asks: String) = Need("n", Spec(kind = kind, title = "t", questions = asks.map { Question(it) }), "a", "A", 1, "s", "c", "m", computer)
        val d = desk(Shelves(dir).of("a"))
        fun word(v: String) = JsonPrimitive(v)
        fun to(q: String) = JsonObject(mapOf(q to word("yes")))
        val bad = listOf("permission", "choice", "text", "setup", "run", "question").flatMap { k -> listOf(need(k), need(k, "", "Q?")).flatMap { n -> listOf(
            mapOf("choice" to word("allow")), mapOf("choice" to word("1")), mapOf("text" to word("rm x")), emptyMap(), mapOf("choice" to word("deny"), "text" to word("y")),
            mapOf("answers" to to("Q?"), "text" to word("y")), mapOf("answers" to to("Q?"), "choice" to word("allow")), mapOf("answers" to to("Other?")), mapOf("answers" to word("y")), mapOf("selected" to to("Q?")),
        ).map { n to it } } }
        for ((n, a) in bad) {
            assertFalse("${n.spec} $a", n.takes(a))
            assertTrue(runCatching { d.answer(n, "x", a) }.exceptionOrNull() is OrderError)
        }
        assertTrue(d.state.value.kept.outbox.isEmpty())
        assertTrue(need("permission", "mac").takes("allow")); assertFalse(need("permission", "", "Q?").takes(mapOf("answers" to to("Q?"))))
        d.answer(need("question", "", "Q?"), "yes", mapOf("answers" to to("Q?"), "other" to to("Q?")))
        assertEquals(1, d.state.value.kept.outbox.size)
        d.answer(need("permission"), "Deny", mapOf("choice" to JsonPrimitive("deny")))
        assertEquals(2, d.state.value.kept.outbox.size)
        d.close()
    }
}
