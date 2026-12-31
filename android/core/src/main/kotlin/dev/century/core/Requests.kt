package dev.century.core

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.decodeFromJsonElement

/**
 * What agents ask, as it travels in a conversation (src-tauri/src/prompts.rs): the last line of a post
 * holds a request, a person's answer or its outcome. Posts are untrusted, so each field is checked.
 */
sealed interface Marker {
    val id: String
    data class Request(override val id: String, val spec: Spec) : Marker
    data class Answer(override val id: String) : Marker
    data class Status(override val id: String, val status: String, val label: String, val by: String, val device: String) : Marker
}

private const val REQUEST = "century-request:"
private const val ANSWER = "century-answer:"
private const val STATUS = "century-request-status:"
internal val ID = Regex("[A-Za-z0-9-]{1,64}")
private val KINDS = setOf("permission", "question", "choice", "text", "setup", "run")

fun marker(body: String): Marker? {
    val line = body.trimEnd().substringAfterLast('\n').trim()
    val tag = listOf(REQUEST, ANSWER, STATUS).firstOrNull(line::startsWith) ?: return null
    val o = runCatching { json.parseToJsonElement(line.removePrefix(tag).trim()) as? JsonObject }.getOrNull() ?: return null
    fun str(key: String) = (o[key] as? JsonPrimitive)?.contentOrNull.orEmpty()
    val id = str("id")
    if (str("v") != "1" || !ID.matches(id)) return null
    return when (tag) {
        ANSWER -> Marker.Answer(id)
        STATUS -> Marker.Status(id, str("status"), str("label"), str("by"), str("device"))
        else -> {
            val spec = runCatching { json.decodeFromJsonElement<Spec>(o) }.getOrNull() ?: return null
            if (spec.kind !in KINDS || spec.title.isBlank() || spec.kind == "run" && spec.run?.command.isNullOrBlank()) null else Marker.Request(id, spec)
        }
    }
}

/** The post as a person reads it: without the line for programs, and without an answers block. */
fun shownBody(body: String): String {
    val text = if (marker(body) != null || routeOf(body) != null || choiceOf(body) != null) body.trimEnd().substringBeforeLast('\n', "") else body
    return text.replace(ANSWERS, "").trimEnd()
}
private val ANSWERS = Regex("\\n?```century-answers\\n[\\s\\S]*?\\n```")

/** The answer to a request as a post. A command never runs from a post: only its "no" travels this way. */
fun answerBody(id: String, label: String, answer: Map<String, JsonElement>, device: String): String {
    val line = label.split(Regex("\\s+")).filter(String::isNotEmpty).joinToString(" ").take(120)
    val tagged = JsonObject(answer + mapOf("v" to JsonPrimitive(1), "id" to JsonPrimitive(id), "device" to JsonPrimitive(device.take(80))))
    return "$line\n$ANSWER $tagged"
}

/** Something that waits for the owner. */
data class Need(
    val id: String, val spec: Spec, val agentId: String, val agent: String, val at: Long, val spaceId: String = "", val channelId: String = "", val messageId: String = "",
    /** The computer it can be answered on directly. Empty: only by a post in the channel. */
    val computer: String = "", val terminal: Terminal? = null,
) {
    /** A command runs on its own computer only, and that computer has to be on. */
    val canRun get() = spec.kind == "run" && computer.isNotEmpty()
    /**
     * Whether this answer may be given. What a post says can differ from what the computer asks, so without
     * that computer the whole answer has one of two shapes: "no" and nothing else, or answers to the
     * questions that were shown. Free text could be typed into a terminal, so it never travels in a post.
     */
    fun takes(answer: Map<String, JsonElement>): Boolean {
        if (computer.isNotEmpty()) return true
        if (answer.keys == setOf("choice")) return (answer["choice"] as? JsonPrimitive)?.contentOrNull in NO
        val asked = spec.questions.map { it.question }.toSet()
        return spec.kind == "question" && asked.isNotEmpty() && "answers" in answer && answer.keys.all { it in PARTS } && answer.values.all { it is JsonObject && it.keys.all(asked::contains) }
    }
    fun takes(choice: String) = takes(mapOf("choice" to JsonPrimitive(choice)))
}
private val PARTS = setOf("answers", "selected", "other")
/** The choices that allow nothing. */
val NO = setOf("deny", "reject", "decline")

/** Requests in one conversation that have no answer yet, oldest first. */
fun openRequests(spaceId: String, channelId: String, posts: List<Message>): List<Need> {
    val open = LinkedHashMap<String, Need>()
    val closed = HashSet<String>()
    for (m in posts.sortedBy { it.seq }) when (val k = marker(m.body)) {
        // An agent asks and its computer closes it; a person answers. The other way round is not believed.
        is Marker.Request -> if (m.sessionId != null && k.id !in closed && k.id !in open) open[k.id] = Need(k.id, k.spec, m.sessionId, m.author, m.createdAt, spaceId, channelId, m.id)
        is Marker.Answer -> if (m.sessionId == null) { open -= k.id; closed += k.id }
        is Marker.Status -> if (m.sessionId != null && (open[k.id] == null || open[k.id]?.agentId == m.sessionId)) { open -= k.id; closed += k.id }
        null -> {}
    }
    return open.values.toList()
}

/**
 * All that waits: a connected computer knows its own agents' requests best (also those answered in a
 * terminal), and the conversations add the ones of computers that are off.
 */
fun needs(posts: List<Need>, boards: Map<String, Computer>): List<Need> {
    val known = boards.values.flatMap { b -> b.agents.map { it.id } }.toHashSet()
    val said = posts.associateBy { it.id }
    val live = boards.flatMap { (computer, b) ->
        val agents = b.agents.associateBy { it.id }
        val places = b.spaces.associate { it.workspaceId to it.spaceId }
        b.prompts.filter { it.status.isEmpty() || it.status == "pending" }.map { p ->
            val agent = agents[p.sessionId]
            val post = said[p.id]
            Need(p.id, p.spec, p.sessionId, agent?.name ?: post?.agent.orEmpty(), p.createdAt, post?.spaceId ?: places[agent?.workspaceId].orEmpty(), post?.channelId.orEmpty(), p.messageId, computer, p.terminal)
        }
    }
    return (live + posts.filter { it.agentId !in known }).distinctBy { it.id }.sortedBy { it.at }
}
