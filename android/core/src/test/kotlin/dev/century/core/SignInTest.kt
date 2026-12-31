package dev.century.core

import java.nio.file.Files
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.joinAll
import kotlinx.coroutines.runBlocking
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

    @Test fun aPostAloneAllowsNothing() = runBlocking {
        fun need(kind: String, computer: String = "") = Need("n", Spec(kind = kind, title = "t"), "a", "A", 1, "s", "c", "m", computer)
        for (kind in listOf("permission", "choice", "text", "setup", "run")) {
            assertFalse(kind, need(kind).takes("allow")); assertFalse(kind, need(kind).takes("1")); assertFalse(kind, need(kind).takes(null))
            assertTrue(kind, need(kind).takes("deny")); assertTrue(kind, need(kind, "mac").takes("allow"))
        }
        assertTrue(need("question").takes(null)); assertFalse(need("question").takes("allow"))
        val d = desk(Shelves(dir).of("a"))
        val refused = runCatching { d.answer(need("permission"), "Allow", mapOf("choice" to JsonPrimitive("allow"))) }.exceptionOrNull()
        assertTrue(refused is OrderError); assertTrue(d.state.value.kept.outbox.isEmpty())
        d.answer(need("permission"), "Deny", mapOf("choice" to JsonPrimitive("deny")))
        assertEquals(1, d.state.value.kept.outbox.size)
        d.close()
    }
}
