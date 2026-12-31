package dev.century.core

import kotlinx.serialization.Serializable

enum class AlertKind { /** An agent waits for an answer. */ Ask, /** A post names the owner. */ Named, /** A card is ready to check. */ Check }

/**
 * One thing worth a notification now. `tag` is its place on the phone: the same place is written over.
 * `marks` are the events in it: a mark that was not told yet makes it sound again.
 */
data class Alert(val tag: String, val kind: AlertKind, val spaceId: String, val marks: List<String>, val at: Long, val need: Need? = null, val message: Message? = null, val channelId: String = "", val card: Card? = null)

/** What the phone has told already. `shown`: notifications that stand, with the computer that knows about them. */
@Serializable data class Told(val marks: List<String> = emptyList(), val shown: Map<String, String> = emptyMap())
data class Step(val post: List<Alert>, val cancel: Set<String>, val told: Told)

private val YOU = Regex("@you\\b", RegexOption.IGNORE_CASE)
const val ASK = "ask:"

fun DeskState.alerts(): List<Alert> {
    val asks = needs.map { Alert(ASK + it.id, AlertKind.Ask, it.spaceId, listOf(ASK + it.id), it.at, need = it, channelId = it.channelId) }
    val named = kept.details.values.flatMap { d -> d.channels.filter { it.kind == "chat" && !it.archived }.mapNotNull { ch ->
        val from = kept.read[ch.id] ?: return@mapNotNull null
        // A request has its own notification.
        val posts = kept.threads[ch.id]?.shown.orEmpty().filter { it.seq > from && !it.author.startsWith("You") && YOU.containsMatchIn(it.body) && marker(it.body) == null }
        posts.lastOrNull()?.let { m -> Alert("room:" + ch.id, AlertKind.Named, d.space.id, posts.map { "post:" + it.id }, m.createdAt, message = m, channelId = ch.id) }
    } }
    val checks = kept.details.values.flatMap { d -> d.boardCards.filter { it.stage == "review" }.map { Alert("card:" + it.id, AlertKind.Check, d.space.id, listOf("card:" + it.id), it.updatedAt, card = it) } }
    return asks + named + checks
}

/**
 * What to notify and what to take away. Nothing is told twice, nothing at the first look after signing in,
 * and nothing while the owner looks at the app. `boards`: computers that answer now.
 */
fun step(all: List<Alert>, told: Told?, front: Boolean, boards: Set<String>, wants: (Alert) -> Boolean): Step {
    val known = told?.marks.orEmpty().toSet()
    val post = if (told == null || front) emptyList() else all.filter { a -> wants(a) && a.marks.any { it !in known } }
    val stand = all.filter(wants).map { it.tag }.toSet()
    // A request of a computer that is not connected may still be open: its notification stays.
    val cancel = told?.shown.orEmpty().filter { (tag, computer) -> tag !in stand && (computer.isEmpty() || computer in boards) }.keys
    val now = all.flatMap { it.marks }
    // A request's ID is never used again. A card can come back to be checked, so its mark goes when it leaves.
    val old = told?.marks.orEmpty().filter { it.startsWith(ASK) && it !in now }.takeLast(300)
    return Step(post, cancel, Told(old + now, told?.shown.orEmpty() - cancel + post.associate { it.tag to it.need?.computer.orEmpty() }))
}

/** A question short enough to answer where it stands. */
val Need.quick: Question? get() = spec.questions.singleOrNull()?.takeIf { spec.kind == "question" && !it.multiSelect && it.options.size in 1..3 && it.options.all { o -> o.label.length <= 24 } }

/** Whether a minute of the day is inside quiet hours, which can go past midnight. */
fun quiet(minute: Int, from: Int, until: Int) = if (from <= until) minute in from until until else minute >= from || minute < until
