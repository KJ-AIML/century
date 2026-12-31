package dev.century.core

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/** Everything from a relay or another computer is read leniently: a newer version may add fields. */
val json = Json { ignoreUnknownKeys = true; coerceInputValues = true; explicitNulls = false; encodeDefaults = true }

@Serializable data class SpaceRow(val id: String, val slug: String = "", val name: String = "", val description: String = "", val icon: String = "", val color: String? = null, val channelCount: Int = 0)
@Serializable data class SpaceList(val spaces: List<SpaceRow> = emptyList())

@Serializable data class Channel(
    val id: String, val name: String = "", val kind: String = "chat", val category: String = "", val topic: String = "",
    val roomId: String? = null, val position: Double = 0.0, val archived: Boolean = false, val turns: Turns? = null,
)
@Serializable data class SpaceFile(val relPath: String, val content: String = "", val version: Int = 1, val updatedBy: String = "", val updatedAt: Long = 0)
@Serializable data class Issue(
    val id: String, val channelId: String = "", val number: Int = 0, val title: String = "", val body: String = "", val status: String = "open",
    val priority: String = "", val assignee: String = "", val assigneeId: String = "", val author: String = "", val updatedAt: Long = 0, val cardId: String = "",
)
@Serializable data class Card(
    val id: String, val channelId: String = "", val title: String = "", val body: String = "", val stage: String = "open", val assignee: String = "",
    val assigneeId: String = "", val author: String = "", val updatedAt: Long = 0, val rank: Double = 0.0, val result: String = "", val notes: Int = 0, val review: String = "",
)
@Serializable data class DeviceAgent(val id: String = "", val name: String = "", val provider: String = "", val status: String = "")
@Serializable data class Device(val deviceId: String, val deviceName: String = "", val platform: String = "", val agents: List<DeviceAgent> = emptyList(), val lastSeen: Long = 0, val online: Boolean = false)
@Serializable data class SpaceDetail(
    val space: SpaceRow, val channels: List<Channel> = emptyList(), val files: List<SpaceFile> = emptyList(), val issues: List<Issue> = emptyList(),
    val boardCards: List<Card> = emptyList(), val devices: List<Device> = emptyList(),
) {
    /** The channels a person sees, in the order of the Space. */
    val shown get() = channels.filter { !it.archived }.sortedBy { it.position }
}

@Serializable data class Attachment(val id: String, val kind: String = "file", val name: String = "", val mime: String = "", val size: Long = 0, val w: Int? = null, val h: Int? = null)
@Serializable data class Message(
    val id: String, val seq: Long = 0, val author: String = "", val sessionId: String? = null, val recipientId: String? = null, val replyTo: String? = null,
    val quoteOf: String? = null, val kind: String = "note", val body: String = "", val createdAt: Long = 0, val attachments: List<Attachment> = emptyList(),
)
@Serializable data class Page(val messages: List<Message> = emptyList(), val more: Boolean = false, val seq: Long = 0, val rev: Long = 0)
@Serializable data class Sent(val message: Message)
@Serializable data class NewPost(
    val id: String, val body: String, val kind: String, val deviceId: String, val device: String, val recipientId: String? = null, val replyTo: String? = null,
    val quoteOf: String? = null, val attachments: List<Attachment>? = null,
)

@Serializable data class SpaceState(val rev: Long = 0, val metaRev: Long = 0, val presence: String = "", val rooms: Map<String, List<Long>> = emptyMap(), val missing: Boolean = false)
@Serializable data class Sync(val spaces: Map<String, SpaceState> = emptyMap())

@Serializable data class Health(val link: Int = 0, val posts: Int = 0, val configured: Boolean = false)

/** A device on the live link. `serves` is a computer that takes orders. */
@Serializable data class LinkDevice(val deviceId: String, val name: String = "", val platform: String = "", val serves: Boolean = false)

/** `board` of a computer (src-tauri/src/controller/remote.rs remote_board). */
@Serializable data class Computer(
    val computer: String = "", val platform: String = "", val version: String = "", val spaces: List<Place> = emptyList(), val agents: List<Agent> = emptyList(),
    val on: List<OnCard> = emptyList(), val prompts: List<Prompt> = emptyList(), val night: Night = Night(), val memory: List<Suggestion> = emptyList(), val tools: List<Tool> = emptyList(),
)
@Serializable data class Place(val localId: String = "", val spaceId: String = "", val name: String = "", val workspaceId: String = "")
@Serializable data class OnCard(val taskId: String = "", val sessionId: String = "")
@Serializable data class Tool(val provider: String = "", val installed: Boolean = false, val supportsManaged: Boolean = false)
@Serializable data class Meter(val pct: Double? = null, val used: Long? = null, val window: Long? = null, val state: String = "", val reason: String = "")
@Serializable data class Agent(
    val id: String, val workspaceId: String = "", val name: String = "", val provider: String = "", val mode: String = "", val status: String = "", val statusReason: String = "",
    val taskId: String = "", val model: String = "", val effort: String = "", val branch: String = "", val updatedAt: Long = 0, val context: Meter? = null,
)
@Serializable data class Prompt(
    val id: String, val taskId: String = "", val sessionId: String = "", val messageId: String = "", val source: String = "", val spec: Spec = Spec(),
    val status: String = "", val createdAt: Long = 0, val terminal: Terminal? = null,
)
@Serializable data class Terminal(val state: String = "", val exit: Int? = null, val stopped: Boolean = false, val seconds: Long = 0)
@Serializable data class Option(val id: String = "", val label: String = "", val description: String = "", val scope: String = "", val reason: Boolean = false, val trust: Boolean = false)
@Serializable data class Question(
    val question: String = "", val header: String = "", val multiSelect: Boolean = false, val options: List<Option> = emptyList(), val recommended: String = "", val other: Boolean = true,
)
@Serializable data class Heli(val actions: List<String> = emptyList(), val folders: List<String> = emptyList(), val minutes: Int? = null)
@Serializable data class Run(val command: String = "", val cwd: String = "", val heli: Heli? = null)
@Serializable data class Spec(
    val kind: String = "", val title: String = "", val detail: String = "", val options: List<Option> = emptyList(), val questions: List<Question> = emptyList(),
    val text: Boolean = false, val run: Run? = null, val ask: Boolean = false, val trust: String = "", val cli: String = "", val cards: JsonElement? = null, val proposal: JsonElement? = null, val computer: JsonElement? = null,
)
@Serializable data class Night(val shifts: List<Shift> = emptyList(), val cards: List<NightCard> = emptyList(), val routines: List<Routine> = emptyList())
@Serializable data class Shift(
    val workspaceId: String = "", val keep: Double = 0.0, val usd: Double = 0.0, val startMin: Int = 0, val endMin: Int = 0, val nightly: JsonElement? = null, val state: String = "",
    val startsAt: Long = 0, val endsAt: Long = 0, val lastFrom: Long = 0, val lastUntil: Long = 0, val note: String = "",
)
@Serializable data class NightCard(val workspaceId: String = "", val taskId: String = "", val sessionId: String = "", val picked: JsonElement? = null, val state: String = "", val title: String = "", val name: String = "", val note: String = "", val spaceId: String = "", val sentAt: Long = 0, val doneAt: Long = 0, val answer: String = "")
@Serializable data class Routine(val id: String, val workspaceId: String = "", val sessionId: String = "", val title: String = "", val body: String = "", val days: JsonElement? = null, val atMin: Int = 0, val onlyNew: JsonElement? = null, val enabled: JsonElement? = null, val offReason: String = "")

/** A flag of the board comes as true or as 1. */
val JsonElement?.on: Boolean get() = (this as? JsonPrimitive)?.content.let { it == "true" || it == "1" || it == "1.0" }

/** A note an agent asks the owner to keep (`board.memory`). */
@Serializable data class Suggestion(val id: String, val workspaceId: String = "", val sessionId: String = "", val agent: String = "", val fact: String = "", val ref: String = "", val replaces: String = "", val createdAt: Long = 0)
@Serializable data class Remembered(val id: String = "", val text: String = "", val by: String = "", val at: JsonElement? = null, val ref: String = "", val changed: Boolean = false)
@Serializable data class Memory(val exists: Boolean = false, val notes: List<Remembered> = emptyList())

@Serializable data class WorkStatus(val exists: Boolean = false, val branch: String = "", val baseBranch: String = "", val ahead: Int = 0, val behind: Int = 0, val dirtyCount: Int = 0, val canMerge: Boolean = false, val mergeBlocker: String = "",
    /** Names exactly this state. A commit or merge sends it back, and the computer refuses when it is not so any more. */
    val seen: String = "")
@Serializable data class ChangedFile(val path: String = "", val oldPath: String = "", val status: String = "", val added: Int? = null, val deleted: Int? = null, val binary: Boolean = false)
@Serializable data class ChangedFiles(val files: List<ChangedFile> = emptyList(), val truncated: Boolean = false)
@Serializable data class Totals(val added: Int = 0, val deleted: Int = 0, val files: Int = 0)
/** `work.changes`. `ok` false: `title` and `reason` say why there is nothing to compare. */
@Serializable data class Changes(val ok: Boolean = false, val title: String = "", val reason: String = "", val branch: String = "", val head: String = "", val committed: ChangedFiles = ChangedFiles(), val staged: ChangedFiles = ChangedFiles(), val unstaged: ChangedFiles = ChangedFiles(), val untracked: ChangedFiles = ChangedFiles(), val totals: Totals = Totals()) {
    /** Every changed file is in it. Only then it is a ground to commit or merge on. */
    val whole get() = ok && listOf(committed, staged, unstaged, untracked).none { it.truncated }
    val all get() = listOf("committed" to committed, "staged" to staged, "unstaged" to unstaged, "untracked" to untracked).flatMap { (s, l) -> l.files.map { s to it } }
}
@Serializable data class DiffLine(val t: String = " ", val o: Int? = null, val n: Int? = null, val s: String = "")
@Serializable data class Hunk(val header: String = "", val lines: List<DiffLine> = emptyList())
@Serializable data class FileDiff(val ok: Boolean = false, val title: String = "", val reason: String = "", val hunks: List<Hunk> = emptyList(), val binary: Boolean = false, val truncated: Boolean = false)

@Serializable data class Models(val models: List<Option> = emptyList(), val efforts: List<String> = emptyList())
@Serializable data class Limit(val label: String = "", val remainingPercent: Double? = null, val resetAtMs: Long? = null, val detail: String = "")
@Serializable data class LimitGroup(val title: String = "", val rows: List<Limit> = emptyList())
@Serializable data class Account(val provider: String = "", val plan: String = "", val status: String = "", val groups: List<LimitGroup> = emptyList())
@Serializable data class Quotas(val fetchedAt: Long = 0, val accounts: List<Account> = emptyList())
/** What one agent used on one day (`costs`). `day` counts from 1970 in the phone's own time; `unpriced` turns have no known price. */
@Serializable data class Cost(val workspaceId: String = "", val sessionId: String = "", val name: String = "", val provider: String = "", val day: Long = 0, val tokens: Long = 0, val usd: Double = 0.0, val unpriced: Int = 0)

/** An agent's screen (`agent.look`). `same` means nothing changed since `at`. */
@Serializable data class Screen(
    val at: String = "", val same: Boolean = false, val lines: List<String> = emptyList(), val row: Int = 0, val col: Int = 0, val cols: Int = 0, val rows: Int = 0,
    val live: Boolean = false, val exit: JsonElement? = null,
)

internal fun obj(vararg pairs: Pair<String, JsonElement>) = JsonObject(pairs.toMap())
