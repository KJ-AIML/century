package dev.century.core

import org.junit.Assert.*
import org.junit.Test

class TurnsTest {
    private val molt = Hearer("a1", "Molt"); private val kite = Hearer("a2", "Kite"); private val away = Hearer("a3", "Kite Two", onCall = false)
    private val all = listOf(molt, kite, away)
    private fun post(text: String, session: String? = null, kind: String = "note") = Message("m1", 1, "x", session, body = text, kind = kind)
    private fun sent(text: String, agents: List<Hearer> = all, turns: Turns? = null, quoted: Message? = null) = routed(text, reach(text, agents, turns, quoted), quoted)

    @Test fun aPostThatNamesNoOneWakesNoOne() {
        val body = sent("check the build")
        assertEquals(Route(emptyList(), "ask"), routeOf(body)); assertEquals("check the build", shownBody(body))
        assertEquals(Reach.Nobody("mentions"), reach("hi", all, Turns("mentions")))
        // The channel can still be set to wake everyone: then there is no line, as on the computer.
        assertEquals("hi", sent("hi", turns = Turns("open")))
    }

    @Test fun oneAgentTakesIt() {
        assertEquals(Route(listOf("a1"), "single"), routeOf(sent("hi", listOf(molt))))
        val unknown = listOf(molt.copy(inChannel = null)); assertEquals("not guessed", Reach.Nobody("ask"), reach("hi", unknown, null)); assertEquals(Reach.Only(listOf("a1"), "mention"), reach("@Molt hi", unknown, null))
        assertEquals("a channel without agents", Reach.Nobody("ask"), reach("hi", listOf(molt.copy(inChannel = false)), null))
        assertEquals("the only one on call", Reach.Only(listOf("a1"), "single"), reach("hi", listOf(molt, away), null))
        assertEquals("one in this channel, more in the Space", Reach.Only(listOf("a2"), "single"), reach("hi", listOf(molt.copy(inChannel = false), kite), null))
        assertEquals(Reach.Nobody("ask"), reach("hi", emptyList(), null))
    }

    @Test fun namesAreReadAsOnTheComputer() {
        fun who(t: String) = (reach(t, all, null) as? Reach.Only)?.ids
        assertEquals(listOf("a1"), who("@Molt look")); assertEquals(listOf("a2", "a1"), who("(@Kite) and @Molt, look")); assertEquals("longest name first", listOf("a3"), who("@Kite Two look"))
        assertEquals("Thai right after a name", listOf("a1"), who("@Moltช่วยดู"))
        for (no in listOf("Molt", "@Molty", "a@Molt", "@@Molt", "`@Molt`", "```\n@Molt\n```", "@molt")) assertNull(no, who(no))
        assertEquals(Reach.Everyone, reach("@everyone and @Molt", all, null))
        assertEquals("a computer that has no Molt must not wake everyone", Route(listOf("a1"), "mention"), routeOf(sent("@Molt look"))); assertEquals("@everyone hi", sent("@everyone hi"))
    }

    @Test fun aReplyReachesWhomItIsFor() {
        val done = post("**Done**, ask @Molt\nmore", "a2").copy(author = "Kite · Codex")
        val back = sent("why?", quoted = done)
        assertEquals("the agent it answers", Route(listOf("a2"), "mention"), routeOf(back)); assertEquals("> Kite: Done, ask Molt\n\nwhy?", shownBody(back))
        assertEquals("the one it names", Route(listOf("a1"), "mention"), routeOf(sent("@Molt why?", quoted = done)))
        assertEquals("> Kite: Done, ask Molt\n\n@everyone why?", sent("@everyone why?", quoted = done))
        assertEquals("my own post", Reach.Nobody("ask"), reach("and this", all, null, post("x")))
    }

    @Test fun whoIsNotHereIsSaid() {
        val some = listOf(molt, kite.copy(inChannel = false))
        assertEquals(Reach.Nobody("ask", listOf("Kite")), reach("@Kite look", some, null)); assertEquals(Reach.Only(listOf("a1"), "mention", listOf("Kite")), reach("@Kite @Molt", some, null))
        assertEquals("one Kite is here, another is not", Reach.Only(listOf("a2"), "mention"), reach("@Kite look", listOf(kite, Hearer("a9", "Kite", inChannel = false)), null))
        assertEquals("its agent left", Reach.Nobody("ask", listOf("x")), reach("why?", some, null, post("done", "a2")))
    }

    /** What a computer refuses would stop its channel: no quotes, and an answer names who asked. */
    @Test fun nothingAComputerRefuses() {
        val desk = Desk(Relay(relayAddress("http://127.0.0.1:9", true)!!, "x", Me("p", "Phone")), object : Shelf { override fun read(): String? = null; override fun write(text: String) {} }, kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.Dispatchers.IO))
        val asked = post("sure?", "a2", "question"); fun write(text: String, q: Message) { desk.write("s", "c", text, all, q) }
        write("and this", post("x")); write("why?", post("done", "a2")); write("century-turn: {\"v\":1,\"id\":\"p1\"}", post("x"))
        write("yes", asked); write("@Molt the second", asked); write("@everyone yes", asked); write("yes", asked.copy(recipientId = "a1"))
        val posts = desk.state.value.kept.outbox.map { it.post }
        assertTrue(posts.all { it.quoteOf == null }); assertTrue("never a choice by accident", posts.all { choiceOf(it.body) == null })
        val answer = posts[3]; assertEquals("m1", answer.replyTo); assertEquals("reply", answer.kind); assertEquals("a2", answer.recipientId); assertEquals("yes", answer.body)
        assertTrue(posts.filter { it !== answer }.all { it.replyTo == null && it.recipientId == null && it.kind == "question" })
        assertEquals("the one named and the one who asked", listOf("a1", "a2"), routeOf(posts[4].body)!!.to); assertNull(routeOf(posts[5].body)); assertEquals(listOf("a2"), routeOf(posts[6].body)!!.to)
        kotlinx.coroutines.runBlocking { desk.close() }
    }

    @Test fun aPipelineStartsAtItsFirstAgentHere() {
        val body = sent("go", turns = Turns("pipeline", listOf("gone", "a2", "a1")))
        assertEquals(Route(listOf("a2"), "pipeline"), routeOf(body)); assertTrue(body.endsWith(""","hop":0}"""))
    }

    @Test fun aChoiceIsAboutAnotherPostAndNotShownAsOne() {
        val one = choiceBody("p1", listOf(kite)); val every = choiceBody("p1", emptyList())
        assertEquals(Choice("p1", listOf("a2"), false, ""), choiceOf(one)); assertEquals(Choice("p1", emptyList(), true, ""), choiceOf(every)); assertEquals("Asked Kite to take this.", shownBody(one))
        val thread = Thread(listOf(post("hi"), post(one).copy(id = "m2"), post(one, "a1").copy(id = "m3")))
        assertEquals("an agent can't choose", listOf("m1", "m3"), thread.shown.map { it.id }); assertEquals(1, thread.choices.size)
        for (bad in listOf("century-turn: {\"v\":1}", "century-turn: {\"v\":2,\"id\":\"p1\"}", "$one\nmore", "century-turn: [1]")) assertNull(bad, choiceOf(bad))
        for (bad in listOf("century-route: {\"v\":1,\"to\":\"a1\"}", "century-route: {\"v\":2,\"to\":[]}", "x century-route: {\"v\":1,\"to\":[]}")) { assertNull(bad, routeOf(bad)); assertEquals(bad, shownBody(bad)) }
    }

    @Test fun aPhoneCodeIsReadAndChecked() {
        fun code(url: String = "https://relay.example.dev", password: String = "s3cret", v: Int = 1) = """century-relay:{"v":$v,"url":"$url","name":"Home","password":"$password"}"""
        val c = phoneCode(code())!!
        assertEquals("https://relay.example.dev/", c.address.toString()); assertEquals("Home", c.name); assertEquals("s3cret", c.password); assertFalse("$c".contains("s3cret"))
        for (bad in listOf("", "https://relay.example.dev", code(url = "http://relay.example.dev"), code(url = "https://a:b@relay.example.dev"), code(password = ""), code(password = "a b"), code(password = "a\\nb"), code(password = "p".repeat(1201)), code(v = 2), "century-relay:{", "century-relay:[1]")) assertNull(bad, phoneCode(bad))
    }
}
