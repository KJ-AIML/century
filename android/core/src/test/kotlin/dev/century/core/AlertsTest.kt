package dev.century.core

import org.junit.Assert.*
import org.junit.Test

class AlertsTest {
    private val space = SpaceRow("s", name = "TVL")
    private fun state(posts: List<Message> = emptyList(), cards: List<Card> = emptyList(), read: Long = 0, boards: Map<String, Computer> = emptyMap()) = DeskState(
        Kept(listOf(space), mapOf("s" to SpaceDetail(space, listOf(Channel("c", "general")), boardCards = cards)), mapOf("c" to Thread(posts, posts.lastOrNull()?.seq ?: 0)), mapOf("c" to read)), boards = boards)
    private fun post(n: Long, body: String, author: String = "Molt", session: String? = "a") = Message("m$n", n, author, session, body = body, createdAt = n)
    private val ask = "Same card?\ncentury-request: {\"v\":1,\"id\":\"q1\",\"kind\":\"question\",\"title\":\"@You same card?\"}"
    private val all = { _: Alert -> true }

    @Test fun `the first look tells nothing, later things are told once`() {
        val one = step(state(listOf(post(1, ask))).alerts(), null, false, emptySet(), all)
        assertTrue(one.post.isEmpty())
        val more = state(listOf(post(1, ask), post(2, "@You done")))
        val two = step(more.alerts(), one.told, false, emptySet(), all)
        assertEquals(listOf("room:c"), two.post.map { it.tag })
        assertTrue(step(more.alerts(), two.told, false, emptySet(), all).post.isEmpty())
        // Another post in the same channel sounds again, in the same place.
        assertEquals(listOf("post:m2", "post:m3"), step(state(listOf(post(2, "@You done"), post(3, "@you and this"))).alerts(), two.told, false, emptySet(), all).post.single().marks)
    }
    @Test fun `only posts that name the owner and are not read count`() {
        assertTrue(state(listOf(post(1, "hello"), post(2, "@Younger"), post(3, "@You", "You · Mac", null))).alerts().isEmpty())
        assertTrue(state(listOf(post(1, "@You look")), read = 1).alerts().isEmpty())
        // A request is one alert, not also a post that names the owner.
        assertEquals(listOf(AlertKind.Ask), state(listOf(post(1, ask))).alerts().map { it.kind })
    }
    @Test fun `an open app is not notified, and what it showed is not told later`() {
        val s = state(listOf(post(1, ask)))
        val seen = step(s.alerts(), Told(), true, emptySet(), all)
        assertTrue(seen.post.isEmpty()); assertTrue(step(s.alerts(), seen.told, false, emptySet(), all).post.isEmpty())
    }
    @Test fun `an answered request goes away, one of a computer that is off stays`() {
        val told = Told(listOf("ask:q1"), mapOf("ask:q1" to "mac"))
        assertTrue(step(emptyList(), told, false, emptySet(), all).cancel.isEmpty())
        val done = step(emptyList(), told, false, setOf("mac"), all)
        assertEquals(setOf("ask:q1"), done.cancel); assertTrue(done.told.shown.isEmpty()); assertEquals(listOf("ask:q1"), done.told.marks)
    }
    @Test fun `a card that comes back to be checked is told again`() {
        val s = state(cards = listOf(Card("k", stage = "review")))
        val one = step(s.alerts(), Told(), false, emptySet(), all); assertEquals(1, one.post.size)
        val two = step(state(cards = listOf(Card("k", stage = "in_progress"))).alerts(), one.told, false, emptySet(), all)
        assertEquals(setOf("card:k"), two.cancel); assertEquals(1, step(s.alerts(), two.told, false, emptySet(), all).post.size)
    }
    @Test fun `what is turned off is not told when it is turned on again`() {
        val s = state(cards = listOf(Card("k", stage = "review")))
        val off = step(s.alerts(), Told(), false, emptySet()) { false }
        assertTrue(off.post.isEmpty()); assertTrue(step(s.alerts(), off.told, false, emptySet(), all).post.isEmpty())
    }
    @Test fun `quiet hours go past midnight`() {
        assertTrue(quiet(1400, 1380, 420)); assertTrue(quiet(0, 1380, 420)); assertFalse(quiet(420, 1380, 420)); assertTrue(quiet(600, 540, 660)); assertFalse(quiet(660, 540, 660))
    }
}
