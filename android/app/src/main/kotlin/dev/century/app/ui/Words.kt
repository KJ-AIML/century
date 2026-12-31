package dev.century.app.ui

import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import dev.century.core.Agent
import dev.century.core.DeskState
import dev.century.core.Need
import java.text.DateFormat
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale

private val locale get() = if (thai) Locale.forLanguageTag("th-TH-u-ca-gregory") else Locale.getDefault().takeIf { it.language == "en" } ?: Locale.ENGLISH
fun clock(at: Long): String = android.text.format.DateFormat.getTimeFormat(dev.century.app.App.me).format(Date(at))
fun date(at: Long): String = SimpleDateFormat("d MMM", locale).format(Date(at))
fun clockMin(min: Int): String = "%02d:%02d".format(min / 60 % 24, min % 60)

/** now, 4m, 10:42, Yesterday 16:20, Mon 09:10, 12 Dec. */
fun ago(at: Long, now: Long = System.currentTimeMillis()): String {
    if (at <= 0) return ""
    val gone = now - at
    if (gone < 60_000) return tr("now", "เมื่อสักครู่")
    if (gone < 3_600_000) return "${gone / 60_000}" + tr("m", " นาที")
    val today = Calendar.getInstance().run { timeInMillis = now; for (f in listOf(Calendar.HOUR_OF_DAY, Calendar.MINUTE, Calendar.SECOND, Calendar.MILLISECOND)) set(f, 0); timeInMillis }
    return when {
        at >= today -> clock(at)
        at >= today - 86_400_000L -> tr("Yesterday ", "เมื่อวาน ") + clock(at)
        at >= today - 6 * 86_400_000L -> SimpleDateFormat("EEE", locale).format(Date(at)) + " " + clock(at)
        else -> date(at)
    }
}
fun size(bytes: Long) = when { bytes < 1024 -> "$bytes B"; bytes < 1024 * 1024 -> "${bytes / 1024} KB"; else -> "%.1f MB".format(Locale.ROOT, bytes / 1048576.0) }

enum class Mood { Needs, Working, Ready, Off }

/** An agent of any computer in any Space, from what its computer says or, without that, from the relay. */
data class Who(val id: String, val name: String, val provider: String, val mood: Mood, val device: String, val deviceId: String, val spaces: List<String>, val live: Agent?, val since: Long = 0)

fun mood(status: String) = when (status) { "running", "working", "starting" -> Mood.Working; "waiting", "review" -> Mood.Needs; "idle", "ready" -> Mood.Ready; else -> Mood.Off }

fun DeskState.everyone(): List<Who> {
    val asks = needs.filter { it.spec.kind != "run" && it.spec.cards == null }.map { it.agentId }.toSet()
    // An agent can be in channels of a Space that is not its own project's.
    val seen = kept.details.values.flatMap { d -> d.devices.flatMap { m -> m.agents.map { it.id to d.space.id } } }.groupBy({ it.first }, { it.second })
    val live = boards.flatMap { (id, b) ->
        val at = b.spaces.groupBy({ it.workspaceId }, { it.spaceId })
        b.agents.map { a -> Who(a.id, a.name, a.provider, if (a.id in asks) Mood.Needs else mood(a.status), b.computer, id, (at[a.workspaceId].orEmpty() + seen[a.id].orEmpty()).distinct(), a, a.updatedAt) }
    }
    val known = live.map { it.id }.toSet()
    val rest = kept.details.values.flatMap { d -> d.devices.flatMap { m -> m.agents.filter { it.id !in known }.map { a -> d.space.id to (m to a) } } }
        .groupBy { it.second.second.id }.map { (id, rows) ->
            val (m, a) = rows.maxBy { it.second.first.lastSeen }.second
            Who(id, a.name, a.provider, if (id in asks) Mood.Needs else if (m.online && !offline) mood(a.status) else Mood.Off, m.deviceName, m.deviceId, rows.map { it.first }.distinct(), null)
        }
    return (live + rest).sortedWith(compareBy({ it.mood }, { it.name.lowercase() }))
}

@Composable fun tone(m: Mood): Color = when (m) { Mood.Needs -> c.warnFg; Mood.Working -> c.workFg; Mood.Ready -> c.okFg; Mood.Off -> c.fgFaint }
fun moodWord(m: Mood) = when (m) { Mood.Needs -> tr("Needs you", "รอคุณ"); Mood.Working -> tr("Working", "กำลังทำงาน"); Mood.Ready -> tr("Ready", "พร้อม"); Mood.Off -> tr("Offline", "ออฟไลน์") }

data class Kind(val word: String, val icon: String)
fun kindOf(n: Need) = when {
    n.spec.cards != null -> Kind(tr("Suggested cards", "การ์ดที่เสนอ"), "card")
    n.spec.computer != null -> Kind(tr("Wants a computer", "ขอใช้คอมพิวเตอร์"), "monitor")
    n.spec.kind == "run" -> Kind(tr("Asks you to run a command", "ขอให้คุณรันคำสั่ง"), "prompt")
    n.spec.kind == "permission" -> Kind(tr("Asks for permission", "ขออนุญาต"), "shield")
    n.spec.kind == "setup" -> Kind(tr("Space setup", "ตั้งค่า Space"), "settings")
    n.spec.trust.isNotEmpty() -> Kind(tr("First start", "เริ่มครั้งแรก"), "shield")
    n.spec.kind == "question" -> Kind(tr("Question for you", "คำถามถึงคุณ"), "ask")
    else -> Kind(tr("Terminal is waiting", "เทอร์มินัลรอคำตอบ"), "prompt")
}
fun needTitle(n: Need) = when {
    n.spec.trust == "hooks" && n.spec.cli.isNotEmpty() -> tr("${n.spec.cli} asks to trust its hooks", "${n.spec.cli} ขอให้เชื่อถือ hooks ของตัวเอง")
    n.spec.trust == "folder" && n.spec.cli.isNotEmpty() -> tr("${n.spec.cli} asks to trust this folder", "${n.spec.cli} ขอให้เชื่อถือโฟลเดอร์นี้")
    else -> n.spec.title
}
/** Choices with a fixed meaning are said in the app's language; an agent's own words stay as they are. */
fun optionWord(n: Need, id: String, label: String) = when {
    n.spec.kind == "permission" && id == "allow" -> if (label == "Approve") tr(label, "อนุญาต") else tr("Allow once", "อนุญาตครั้งนี้")
    n.spec.kind == "permission" && id == "always" -> tr("Always allow", "อนุญาตเสมอ")
    n.spec.kind == "permission" && id == "deny" -> if (label == "Decline") tr(label, "ไม่อนุญาต") else tr("Deny", "ไม่อนุญาต")
    else -> label
}

val STAGES = listOf("open", "in_progress", "review", "done")
fun stageWord(s: String) = when (s) { "in_progress" -> tr("In progress", "กำลังทำ"); "review" -> tr("In review", "รอตรวจ"); "done" -> tr("Done", "เสร็จแล้ว"); else -> tr("Open", "รอทำ") }
fun author(name: String) = if (isMe(name)) tr("You", "คุณ") + name.removePrefix("You") else name.split(" · ")[0]
fun isMe(name: String) = name == "You" || name.startsWith("You ·")
/** English counts: "1 agent", "2 agents". Thai needs no plural. */
fun many(n: Int, one: String) = if (n == 1) "1 $one" else "$n ${one}s"
