package dev.century.core

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull

/**
 * Who a post is a turn for (src-tauri/src/store/turns.rs). The device a post is written on decides once and
 * writes it as the post's last line; without that line every computer wakes every agent of the channel.
 */
private const val ROUTE = "century-route:"
private const val TURN = "century-turn:"

/** Who answers a post that names no one, as set for the channel. */
@Serializable data class Turns(val mode: String = "routed", val pipeline: List<String> = emptyList())
data class Route(val to: List<String>, val by: String)
/** A later choice about the post [id]: who should take it, or who owns its thread now. */
data class Choice(val id: String, val to: List<String>, val everyone: Boolean, val owner: String)

private fun lastLine(body: String, tag: String): JsonObject? {
    val line = body.trimEnd().substringAfterLast('\n').trim()
    if (!line.startsWith(tag)) return null
    return (runCatching { json.parseToJsonElement(line.removePrefix(tag).trim()) }.getOrNull() as? JsonObject)?.takeIf { it.str("v") == "1" }
}
private fun JsonObject.str(key: String) = (this[key] as? JsonPrimitive)?.contentOrNull.orEmpty()
private fun JsonObject.ids(key: String) = (this[key] as? JsonArray).orEmpty().mapNotNull { (it as? JsonPrimitive)?.takeIf { p -> p.isString }?.content }

fun routeOf(body: String): Route? = lastLine(body, ROUTE)?.takeIf { it["to"] is JsonArray }?.let { Route(it.ids("to"), it.str("by")) }
fun choiceOf(body: String): Choice? = lastLine(body, TURN)?.takeIf { ID.matches(it.str("id")) }
    ?.let { Choice(it.str("id"), it.ids("to"), (it["everyone"] as? JsonPrimitive)?.booleanOrNull == true, it.str("owner")) }

/** An agent a post can go to. */
data class Hearer(val id: String, val name: String, val onCall: Boolean = true, val inChannel: Boolean = true)

/** Who hears a post, known before it is sent. [by] is why, in the words the computers use. */
sealed interface Reach {
    data object Everyone : Reach
    data class Only(val ids: List<String>, val by: String) : Reach
    /** `ask`: the owner can still pick someone under the post. `mentions`: the channel only answers to names. */
    data class Nobody(val by: String) : Reach
}

/** The agents a text names, as the computers read it (collaboration.rs `mentioned`): not in code, longest name first. */
private fun named(text: String, agents: List<Hearer>): Pair<List<String>, Boolean> {
    val plain = text.split("```").withIndex().joinToString(" ") { (i, block) -> if (i % 2 == 1) "" else block.split('`').withIndex().joinToString("") { (j, span) -> if (j % 2 == 0) span else " " } }
    fun word(c: Char) = c == '_' || c in '0'..'9' || c in 'a'..'z' || c in 'A'..'Z'
    val names = (agents.map { it.name }.filter { it.isNotEmpty() } + listOf("Everyone", "everyone")).distinct().sortedByDescending { it.toByteArray().size }
    val ids = LinkedHashSet<String>(); var everyone = false
    for (at in plain.indices) {
        if (plain[at] != '@' || at > 0 && (word(plain[at - 1]) || plain[at - 1] == '@')) continue
        val name = names.firstOrNull { plain.startsWith(it, at + 1) && plain.getOrNull(at + 1 + it.length)?.let(::word) != true } ?: continue
        val people = agents.filter { it.name == name }
        if (people.isEmpty()) everyone = true else ids += people.map { it.id }
    }
    return ids.toList() to everyone
}

/** Who a new post of the owner reaches. [quoted] is the post it answers to. */
fun reach(text: String, agents: List<Hearer>, turns: Turns?, quoted: Message? = null): Reach {
    val (ids, everyone) = named(text, agents)
    if (everyone) return Reach.Everyone
    if (ids.isNotEmpty()) return Reach.Only(ids, "mention")
    // Answering an agent's post is talking to that agent.
    quoted?.sessionId?.let { return Reach.Only(listOf(it), "mention") }
    val here = agents.filter { it.inChannel }
    return when (turns?.mode ?: "routed") {
        "mentions" -> Reach.Nobody("mentions")
        "open" -> Reach.Everyone
        "pipeline" -> turns?.pipeline?.firstOrNull { id -> here.any { it.id == id } }?.let { Reach.Only(listOf(it), "pipeline") } ?: Reach.Everyone
        else -> (here.singleOrNull() ?: here.singleOrNull { it.onCall })?.let { Reach.Only(listOf(it.id), "single") } ?: Reach.Nobody("ask")
    }
}

/** The post with its line. One that names agents, or everyone, needs none: every computer reads the names. */
fun routed(text: String, reach: Reach, agents: List<Hearer>, quoted: Message? = null): String {
    val said = quoted?.let { "> ${excerpt(it)}\n\n" }.orEmpty() + text.trimEnd()
    val (to, by) = when (reach) {
        Reach.Everyone -> if (quoted != null) agents.filter { it.inChannel }.map { it.id } to "mention" else return said
        is Reach.Only -> if (reach.by == "mention" && quoted == null) return said else reach.ids to reach.by
        is Reach.Nobody -> emptyList<String>() to reach.by
    }
    val line = mapOf("v" to JsonPrimitive(1), "to" to JsonArray(to.map(::JsonPrimitive)), "by" to JsonPrimitive(by)) + if (by == "pipeline") mapOf("hop" to JsonPrimitive(0)) else emptyMap()
    return "$said\n$ROUTE ${JsonObject(line)}"
}

/** Who said it and its first line, without anything that would name or format. */
private fun excerpt(m: Message): String {
    val line = shownBody(m.body).lineSequence().map { it.replace(Regex("[*`#>@]+"), "").trim() }.firstOrNull { it.isNotEmpty() }.orEmpty()
    return m.author.substringBefore(" · ") + ": " + if (line.length > 160) line.take(159) + "…" else line
}

/** "Who should take this?", answered: [to], or everyone when it is empty. */
fun choiceBody(post: String, to: List<Hearer>): String {
    val line = mapOf("v" to JsonPrimitive(1), "id" to JsonPrimitive(post), "to" to JsonArray(to.map { JsonPrimitive(it.id) }), "everyone" to JsonPrimitive(to.isEmpty()))
    return "Asked ${if (to.isEmpty()) "everyone" else to.joinToString { it.name }} to take this.\n$TURN ${JsonObject(line)}"
}
