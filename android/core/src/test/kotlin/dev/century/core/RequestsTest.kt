package dev.century.core

import org.junit.Assert.*
import org.junit.Test

class RequestsTest {
    @Test fun aCutListIsNotWhole() {
        assertTrue(Changes(ok = true).whole); assertFalse(Changes().whole)
        assertFalse(Changes(ok = true, untracked = ChangedFiles(truncated = true)).whole); assertFalse(Changes(ok = true, committed = ChangedFiles(truncated = true)).whole)
    }

    private val ask = """century-request: {"v":1,"id":"r1","kind":"question","title":"Which?","ask":true,"questions":[{"question":"Which?","header":"Pick","options":[{"label":"A","description":""},{"label":"B"}],"recommended":"A"}],"later":{"x":1}}"""
    private fun post(seq: Long, body: String, session: String? = "a1") = Message("m$seq", seq, if (session == null) "You · Pixel" else "Molt", session, body = body, createdAt = seq)
    private fun status(id: String) = """Answered${'\n'}century-request-status: {"v":1,"id":"$id","status":"answered","label":"A","by":"You","device":"Mac"}"""

    @Test fun aRequestIsReadFromTheLastLineOnly() {
        val r = marker("Molt needs your answer\n$ask") as Marker.Request
        assertEquals("A", r.spec.questions[0].recommended)
        for (bad in listOf("", ask + "\nmore", ask.replace("\"v\":1", "\"v\":2"), ask.replace("\"r1\"", "\"../r\""), ask.replace("question\",\"title", "shell\",\"title"),
            "century-request: [1]", "century-request: {", """century-request: {"v":1,"id":"r","kind":"run","title":"x","run":{"cwd":"/"}}""")) assertNull(bad, marker(bad))
    }

    @Test fun onlyAPersonAnswersAndOnlyTheAgentCloses() {
        val asked = post(1, "x\n$ask")
        assertEquals(listOf("r1"), openRequests("s", "c", listOf(asked)).map { it.id })
        val answer = answerBody("r1", "  A \n b", emptyMap(), "Pixel")
        assertTrue(answer.startsWith("A b\ncentury-answer: "))
        assertEquals(0, openRequests("s", "c", listOf(post(2, answer, null), asked)).size)
        assertEquals("an agent's answer does not count", 1, openRequests("s", "c", listOf(asked, post(2, answer))).size)
        assertEquals(0, openRequests("s", "c", listOf(asked, post(2, status("r1")))).size)
        assertEquals("another agent can't close it", 1, openRequests("s", "c", listOf(asked, post(2, status("r1"), "a2"))).size)
        assertEquals("a person's post is no request", 0, openRequests("s", "c", listOf(post(1, "x\n$ask", null))).size)
    }

    @Test fun aConnectedComputerKnowsBest() {
        val posts = openRequests("s", "c", listOf(post(1, "x\n$ask"), post(2, "y\n" + ask.replace("r1", "r2"), "a2")))
        val run = Prompt("r9", sessionId = "a1", status = "pending", createdAt = 5, spec = Spec("run", "Build", run = Run("make", "/p")))
        val board = Computer(spaces = listOf(Place(spaceId = "s", workspaceId = "w")), agents = listOf(Agent("a1", "w", "Molt")), prompts = listOf(run))
        val all = needs(posts, mapOf("mac" to board))
        // a1's question was answered in its terminal; a2's computer is off.
        assertEquals(listOf("r2", "r9"), all.map { it.id })
        assertTrue(all[1].canRun); assertEquals("s", all[1].spaceId); assertEquals("Molt", all[1].agent)
        assertFalse(all[0].canRun)
    }

    @Test fun theLineForProgramsIsNotShown() {
        assertEquals("x", shownBody("x\n$ask"))
        assertEquals("Answer:\n- A", shownBody("Answer:\n- A\n```century-answers\n{\"a\":1}\n```"))
        assertEquals("plain\ntext", shownBody("plain\ntext\n"))
    }

    @Test fun anAddressIsSafe() {
        assertEquals("https://relay.example.dev/", relayAddress(" relay.example.dev/v1/x?y=1 ").toString())
        assertEquals("http://127.0.0.1:8787/", relayAddress("http://127.0.0.1:8787", plain = true).toString())
        for (bad in listOf("", "http://relay.example.dev", "ftp://x", "http://127.0.0.1:8787", "http://10.0.2.2:8787", "http://localhost", "https://user:pw@relay.example.dev", "https://")) assertNull(bad, relayAddress(bad))
        assertFalse(Relay(relayAddress("relay.example.dev")!!, "hidden-word", Me("i", "n")).toString().contains("hidden-word"))
    }
}
