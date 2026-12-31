package dev.century.core

import java.io.File
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.conflate
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.sync.withPermit
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.decodeFromJsonElement

/** Where the phone keeps what it has read, so it opens at once and works without a connection. */
interface Shelf { fun read(): String?; fun write(text: String) }

/** One file per sign-in, so nothing read or written for one relay is ever shown in or sent to another. */
class Shelves(private val dir: File) {
    fun of(signIn: String): Shelf = object : Shelf {
        override fun read() = runCatching { file(signIn).readText() }.getOrNull()
        /** Whole or not at all: a phone can stop at any moment. */
        @Synchronized override fun write(text: String) { runCatching { val next = File(dir, "$PRE$signIn.new"); next.writeText(text); next.renameTo(file(signIn)) } }
    }
    /** Removes what other sign-ins left behind. */
    fun keepOnly(signIn: String?) { dir.listFiles { f -> f.name.startsWith(PRE) && (signIn == null || f.name != "$PRE$signIn.json") }?.forEach { it.delete() } }
    private fun file(signIn: String) = File(dir, "$PRE$signIn.json")
    private companion object { const val PRE = "desk" }
}

@Serializable data class Edit(val messageId: String, val body: String? = null, val editedAt: Long? = null, val deletedAt: Long? = null, val pinnedAt: Long? = null, val pinExcerpt: String = "", val rev: Long = 0)
@Serializable data class Edits(val rev: Long = 0, val meta: List<Edit> = emptyList())
@Serializable data class Member(val id: String = "", val name: String = "", val provider: String = "", val status: String = "", val inChannel: Boolean = false)
/** A computer with its agents, as the relay knows it (relay/src/members.ts). */
@Serializable data class MemberDevice(val deviceId: String = "", val deviceName: String = "", val platform: String = "", val online: Boolean = false, val lastSeen: Long = 0, val agents: List<Member> = emptyList())
@Serializable data class Members(val devices: List<MemberDevice> = emptyList())

/** One conversation as far as the phone has read it. */
@Serializable data class Thread(val messages: List<Message> = emptyList(), val seq: Long = 0, val older: Boolean = false, val edits: Map<String, Edit> = emptyMap(), val editRev: Long = 0) {
    private val kept: List<Message> by lazy { messages.mapNotNull { m -> val e = edits[m.id]; if (e?.deletedAt != null) null else e?.body?.let { m.copy(body = it) } ?: m } }
    /** With edits put in; deleted posts and [choices] left out. */
    val shown: List<Message> by lazy { kept.filter { it.sessionId != null || choiceOf(it.body) == null } }
    /** The posts that only say who should take another post: a person's, never an agent's. */
    val choices: List<Choice> by lazy { kept.filter { it.sessionId == null }.mapNotNull { choiceOf(it.body) } }
}

/** A post that is on its way. `error` empty: it goes by itself when the relay is reached. */
@Serializable data class Pending(val spaceId: String, val channelId: String, val post: NewPost, val at: Long, val error: String = "")

@Serializable data class Kept(
    val spaces: List<SpaceRow> = emptyList(), val details: Map<String, SpaceDetail> = emptyMap(), val threads: Map<String, Thread> = emptyMap(),
    /** The last post seen, by channel. */
    val read: Map<String, Long> = emptyMap(), val outbox: List<Pending> = emptyList(), val heardAt: Long = 0,
) {
    /** The post when it has not reached the relay. */
    fun waiting(post: String): Pending? = outbox.firstOrNull { it.post.id == post }
}

data class DeskState(
    val kept: Kept = Kept(), val states: Map<String, SpaceState> = emptyMap(), val link: LinkState = LinkState.Off, val computers: List<LinkDevice> = emptyList(),
    val boards: Map<String, Computer> = emptyMap(), val offline: Boolean = false, val refused: Boolean = false, val loaded: Boolean = false,
) {
    val needs: List<Need> by lazy {
        needs(kept.details.values.flatMap { d -> d.channels.filter { it.kind == "chat" && !it.archived }.flatMap { c -> openRequests(d.space.id, c.id, kept.threads[c.id]?.shown.orEmpty()) } }, boards)
    }
    /** Posts since the last look, and whether one of them names the owner. */
    fun unread(channel: String): Unread {
        val from = kept.read[channel] ?: return Unread(0, 0)
        val fresh = kept.threads[channel]?.shown.orEmpty().filter { it.seq > from && !it.author.startsWith("You") }
        return Unread(fresh.size, fresh.count { YOU.containsMatchIn(it.body) })
    }
    fun computerOf(agent: String): String? = boards.entries.firstOrNull { (_, b) -> b.agents.any { it.id == agent } }?.key
    private companion object { val YOU = Regex("@you\\b", RegexOption.IGNORE_CASE) }
}
/** How closely the relay is followed. Quiet: for notifications, with the app off the screen; it spares the battery. */
enum class Pace(internal val board: Long, internal val sync: Long) { Off(0, 0), Quiet(120_000, 120_000), Front(6_000, 15_000) }
/** A post that was written: `job` ends after the first try to send it, which may have failed ([Kept.waiting]). */
class Posted(val post: String, val job: Job)
data class Unread(val posts: Int, val named: Int)

/** Everything the phone shows of one relay, kept up to date while it is started. */
class Desk(val relay: Relay, private val shelf: Shelf, parent: CoroutineScope, private val now: () -> Long = System::currentTimeMillis) {
    /** All work of this desk, so [close] can end it. */
    private val life = SupervisorJob(parent.coroutineContext[Job])
    private val scope = CoroutineScope(parent.coroutineContext + life)
    val link = Link(relay, scope)
    private val _state = MutableStateFlow(DeskState(kept = shelf.read()?.let { runCatching { json.decodeFromString<Kept>(it) }.getOrNull() } ?: Kept()))
    val state: StateFlow<DeskState> = _state.asStateFlow()

    private val locks = ConcurrentHashMap<String, Mutex>()
    private val few = Semaphore(4)
    private val sending = Mutex()
    private val refreshing = Mutex()
    private var jobs: List<Job> = emptyList()

    @Volatile private var pace = Pace.Off
    private var running = Pace.Off
    private val turn = Mutex()
    /** The app came to the screen or left it. In a quick row of these the last one counts. */
    fun pace(p: Pace): Job { pace = p; return scope.launch { turn.withLock { if (pace == Pace.Off) stop() else start(pace) } } }
    fun front(on: Boolean): Job = pace(if (on) Pace.Front else Pace.Off)

    /** Ends everything of this sign-in and waits for it. After this nothing is sent or kept. */
    suspend fun close() { pace = Pace.Off; life.cancelAndJoin(); link.stop() }

    @Synchronized fun start(p: Pace = Pace.Front) {
        if (!life.isActive || running == p && jobs.any { it.isActive }) return
        // Another pace: the link stays as it is.
        if (jobs.isNotEmpty()) { jobs.forEach { it.cancel() }; keep() }
        running = p
        link.start()
        jobs = listOf(
            scope.launch { link.state.collect { s -> _state.update { it.copy(link = s) }; if (s == LinkState.On) { launch { refresh() } } } },
            scope.launch { link.changes.collect { c -> launch { heard(c) } } },
            scope.launch { link.computers.collectLatest { list ->
                _state.update { s -> s.copy(computers = list, boards = s.boards.filterKeys { id -> list.any { it.deviceId == id } }) }
                while (isActive) { coroutineScope { list.forEach { launch { board(it.deviceId) } } }; delay(p.board) }
            } },
            // Cards, issues and channels are not announced, and an older relay announces nothing.
            scope.launch { while (isActive) { refresh(); delay(p.sync) } },
            // A post is mostly a sign of more: a card moved, a request closed.
            // The first one counts at once; in a busy channel the rest are taken together, and never put off for good.
            scope.launch { if (p == Pace.Quiet) link.changes.conflate().collect { delay(1_000); refresh(); coroutineScope { link.computers.value.forEach { launch { board(it.deviceId) } } }; delay(5_000) } },
            scope.launch { var last = _state.value.kept; while (isActive) { delay(2_000); val k = _state.value.kept; if (k !== last) { last = k; keep() } } },
        )
    }

    @Synchronized fun stop() { jobs.forEach { it.cancel() }; jobs = emptyList(); link.stop(); keep() }
    /** The app is in front again, or the network came back. */
    fun hurry() { link.retry(); scope.launch { refresh() } }
    private fun keep() = shelf.write(json.encodeToString(Kept.serializer(), _state.value.kept))
    private inline fun kept(change: (Kept) -> Kept) = _state.update { it.copy(kept = change(it.kept)) }

    /** Runs a request and notes whether the relay was reached. Null when it was not or it refused. */
    private suspend fun <T> tried(work: suspend () -> T): T? = try {
        work().also { _state.update { it.copy(offline = false, refused = false, kept = it.kept.copy(heardAt = now())) } }
    } catch (e: CancellationException) { throw e } catch (e: RelayError) {
        _state.update { it.copy(offline = e.status == 0, refused = e.wrongPassword) }; null
    } catch (_: IllegalArgumentException) { null }

    /** Reads what changed since the last time: Spaces, then the conversations with new posts. */
    suspend fun refresh() {
        if (!refreshing.tryLock()) return
        try {
            val rows = tried { relay.spaces() } ?: return
            val states = tried { relay.sync(rows.map { it.id }) }?.spaces.orEmpty()
            val before = _state.value
            val fresh = coroutineScope {
                rows.filter { r -> val s = states[r.id]; before.kept.details[r.id] == null || s == null || s.rev != before.states[r.id]?.rev || s.presence != before.states[r.id]?.presence }
                    .map { r -> async { few.withPermit { tried { relay.space(r.id) } } } }.awaitAll().filterNotNull().associateBy { it.space.id }
            }
            _state.update { s ->
                // A Space whose details did not arrive is asked for again next time.
                val good = states.filterKeys { it in fresh || (s.kept.details[it] != null && states[it]?.rev == before.states[it]?.rev && states[it]?.presence == before.states[it]?.presence) }
                val details = rows.mapNotNull { r -> (fresh[r.id] ?: s.kept.details[r.id])?.let { r.id to it } }.toMap()
                val channels = details.values.flatMap { d -> d.channels.map { it.id } }.toSet()
                s.copy(states = good, loaded = true, kept = s.kept.copy(spaces = rows, details = details, threads = s.kept.threads.filterKeys { it in channels }, read = s.kept.read.filterKeys { it in channels }))
            }
            coroutineScope {
                for (d in _state.value.kept.details.values) for (c in d.channels) {
                    if (c.kind != "chat" || c.archived) continue
                    val seq = states[d.space.id]?.rooms?.get(c.roomId)?.firstOrNull()
                    val have = _state.value.kept.threads[c.id]
                    val edited = states[d.space.id]?.metaRev != before.states[d.space.id]?.metaRev
                    if (have == null || seq == null || seq > have.seq || edited) launch { few.withPermit { pull(d.space.id, c.id) } }
                }
            }
            flush()
        } finally { refreshing.unlock() }
    }

    private suspend fun heard(c: Changed) {
        val at = _state.value.kept.details.values.firstNotNullOfOrNull { d -> d.channels.firstOrNull { it.roomId == c.roomId }?.let { d.space.id to it.id } }
        if (at == null) refresh() else pull(at.first, at.second)
    }

    /** The newest posts of one conversation, and its edits. */
    suspend fun pull(space: String, channel: String): Unit = locks.getOrPut(channel) { Mutex() }.withLock {
        var t = _state.value.kept.threads[channel]
        val first = t == null
        var pages = 0
        while (true) {
            val have = t
            // After a long time away: start at the newest page. What lies between is read when scrolled to.
            val jump = have == null || pages >= 3
            val page = tried { if (jump) relay.posts(space, channel) else relay.posts(space, channel, after = have!!.seq, limit = 100) } ?: return
            t = if (jump) Thread(page.messages, page.messages.lastOrNull()?.seq ?: 0, page.more, have?.edits.orEmpty(), have?.editRev ?: 0)
                else have!!.copy(messages = (have.messages + page.messages).distinctBy { it.id }, seq = page.messages.lastOrNull()?.seq ?: have.seq)
            pages++
            if (jump || !page.more) break
        }
        var done = t!!
        tried { json.decodeFromJsonElement<Edits>(relay.send(space, "channels/$channel/messages?after=${done.editRev}", "GET")) }?.let { e ->
            done = done.copy(edits = done.edits + e.meta.associateBy { it.messageId }, editRev = e.rev)
        }
        if (done.messages.size > KEEP) done = done.copy(messages = done.messages.takeLast(KEEP), older = true)
        kept { k ->
            val here = done.messages.map { it.id }.toSet()
            // A phone that just joined has nothing unread: the past is there to scroll to.
            k.copy(threads = k.threads + (channel to done), read = if (first && channel !in k.read) k.read + (channel to done.seq) else k.read,
                outbox = k.outbox.filterNot { it.post.id in here })
        }
    }

    /** The page before the first post on the phone. */
    suspend fun older(space: String, channel: String): Unit = locks.getOrPut(channel) { Mutex() }.withLock {
        val t = _state.value.kept.threads[channel]?.takeIf { it.older } ?: return
        val first = t.messages.firstOrNull()?.seq ?: return
        val page = tried { relay.posts(space, channel, before = first) } ?: return
        kept { it.copy(threads = it.threads + (channel to t.copy(messages = (page.messages + t.messages).distinctBy { m -> m.id }, older = page.more))) }
    }

    fun seen(channel: String) {
        val seq = _state.value.kept.threads[channel]?.seq ?: return
        if ((_state.value.kept.read[channel] ?: 0) < seq) kept { it.copy(read = it.read + (channel to seq)) }
    }

    /** Shows the post at once and sends it; without a connection it waits and goes later. */
    fun say(space: String, channel: String, body: String, recipient: String? = null, replyTo: String? = null, kind: String = if (recipient != null) "question" else "note", files: List<Attachment> = emptyList(), quoteOf: String? = null, id: String = UUID.randomUUID().toString()): Job {
        val post = NewPost(id, body, kind, relay.me.id, relay.me.name, recipient, replyTo, quoteOf, attachments = files.ifEmpty { null })
        kept { it.copy(outbox = it.outbox + Pending(space, channel, post, now())) }
        // Written down first: Android can end the app at any moment.
        return scope.launch { keep(); flush() }
    }

    /** What the owner writes in a channel: it goes to whom it names, or as the channel's setting says. */
    fun write(space: String, channel: String, text: String, agents: List<Hearer>, quoted: Message? = null, files: List<Attachment> = emptyList()): Job {
        val turns = _state.value.kept.details[space]?.channels?.firstOrNull { it.id == channel }?.turns
        val to = reach(text, agents, turns, quoted); val asker = asker(quoted, agents)
        // The answer to a question names who asked: computers keep it that way and compare it with the relay's.
        if (asker != null && to is Reach.Only && to.ids == listOf(asker)) return say(space, channel, text, recipient = asker, replyTo = quoted!!.id, kind = "reply", files = files)
        return say(space, channel, routed(text, to, quoted), kind = "question", files = files)
    }
    /** Picks who takes a post nobody was woken for. Nobody in [to]: everyone. */
    fun choose(space: String, channel: String, post: String, to: List<Hearer>): Job = say(space, channel, choiceBody(post, to))

    fun again(id: String): Job { kept { k -> k.copy(outbox = k.outbox.map { if (it.post.id == id) it.copy(error = "") else it }) }; return scope.launch { flush() } }
    fun drop(id: String) = kept { k -> k.copy(outbox = k.outbox.filterNot { it.post.id == id }) }

    private suspend fun flush(): Unit = sending.withLock {
        // In the order they were written; the first one that can't reach the relay stops the rest.
        for (p in _state.value.kept.outbox.filter { it.error.isEmpty() }) {
            try {
                relay.post(p.spaceId, p.channelId, p.post)
                pull(p.spaceId, p.channelId)
                drop(p.post.id)
            } catch (e: RelayError) {
                // Not reached, or the relay has trouble: the same post goes again later under the same ID.
                if (e.status == 0 || e.status >= 500 || e.status == 429) { if (e.status == 0) _state.update { it.copy(offline = true) }; return }
                kept { k -> k.copy(outbox = k.outbox.map { if (it.post.id == p.post.id) it.copy(error = e.message.orEmpty()) else it }) }
            }
        }
    }

    /** The agents in this channel, ID to name. Null: the relay did not say. */
    suspend fun inside(space: String, channel: String): Map<String, String>? =
        members(space, channel).takeIf { it.isNotEmpty() }?.flatMap { d -> d.agents.filter { it.inChannel } }?.associate { it.id to it.name }

    suspend fun members(space: String, channel: String): List<MemberDevice> =
        tried { json.decodeFromJsonElement<Members>(relay.send(space, "channels/$channel/members", "GET")) }?.devices.orEmpty()

    suspend fun board(computer: String) {
        val b = try { link.board(computer) } catch (_: OrderError) { null } catch (_: IllegalArgumentException) { null }
        // A computer that does not answer keeps nothing old on the screen that could be pressed.
        _state.update { s -> s.copy(boards = if (b != null) s.boards + (computer to b) else s.boards - computer) }
    }

    /** Reads something of a computer. Throws [OrderError]. */
    suspend fun ask(computer: String, op: String, vararg params: Pair<String, JsonElement?>, wait: Long = 60_000): JsonElement =
        link.call(computer, op, JsonObject(params.mapNotNull { (k, v) -> v?.let { k to it } }.toMap()), wait)

    /** Tells a computer to do something and reads its side again. Throws [OrderError]. */
    suspend fun order(computer: String, op: String, vararg params: Pair<String, JsonElement?>, wait: Long = 60_000): JsonElement {
        val p = JsonObject(params.mapNotNull { (k, v) -> v?.let { k to it } }.toMap())
        return try { link.call(computer, op, p, wait) } finally { scope.launch { board(computer) } }
    }

    /**
     * Answers a request: on its computer when that is connected, else by a post its computer reads later.
     * Null: its computer took it. A post never allows anything ([Need.takes]), and a command is only ever run by [run].
     */
    suspend fun answer(need: Need, label: String, answer: Map<String, JsonElement>): Posted? {
        if (!need.takes(answer)) throw OrderError("That computer is not connected.")
        if (need.computer.isNotEmpty()) { order(need.computer, "prompt.answer", "promptId" to JsonPrimitive(need.id), *answer.toList().toTypedArray()); return null }
        if (need.channelId.isEmpty()) throw OrderError("That computer is not connected.")
        val id = UUID.randomUUID().toString()
        return Posted(id, say(need.spaceId, need.channelId, answerBody(need.id, label, answer, relay.me.name), kind = "note", id = id))
    }

    /** Runs the command that was shown, in the folder that was shown, on the agent's own computer. */
    suspend fun run(need: Need) {
        val run = need.spec.run ?: throw OrderError("This request has no command.")
        if (!need.canRun) throw OrderError("That computer is not connected.")
        order(need.computer, "run.start", "promptId" to JsonPrimitive(need.id), "command" to JsonPrimitive(run.command), "cwd" to JsonPrimitive(run.cwd))
    }

    /** A change to a card, an issue or a file of a Space, then the Space is read again. Throws [RelayError]. */
    suspend fun change(space: String, path: String, method: String, vararg fields: Pair<String, JsonElement>): JsonElement {
        val done = relay.send(space, path, method, JsonObject(fields.toMap()))
        tried { relay.space(space) }?.let { d -> kept { it.copy(details = it.details + (space to d)) } }
        return done
    }

    private companion object { const val KEEP = 200 }
}
