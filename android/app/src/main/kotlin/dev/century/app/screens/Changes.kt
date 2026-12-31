package dev.century.app.screens

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import dev.century.app.*
import dev.century.app.ui.*
import dev.century.core.*
import kotlinx.serialization.json.*

/** The changes with the state they belong to. `sure`: nothing changed while they were read. */
private class Review(val status: WorkStatus, val changes: Changes?, val sure: Boolean)
private fun all(v: Changes) = v.totals.added + v.totals.deleted > 0

@Composable fun ChangesPage(agent: String) {
    val s = state; val desk = desk; val nav = nav; val act = rememberAct()
    val w = s.everyone().firstOrNull { it.id == agent }
    val board = w?.let { s.boards[it.deviceId] }
    val card = board?.on?.firstOrNull { it.sessionId == agent }?.taskId
    val name = plainName(w?.name.orEmpty())
    val id = "sessionId" to JsonPrimitive(agent)
    var reading by remember { mutableStateOf(false) }
    val got = load(agent, w?.deviceId, card, on = board != null) {
        reading = true
        try {
            suspend fun status() = json.decodeFromJsonElement<WorkStatus>(desk.ask(w!!.deviceId, "work.status", id))
            val before = status()
            if (card == null) Review(before, null, false) else {
                val changes = json.decodeFromJsonElement<Changes>(desk.ask(w!!.deviceId, "work.changes", id, "taskId" to JsonPrimitive(card)))
                val after = if (before.exists) status() else before
                Review(after, changes, changes.whole && before.seen.isNotEmpty() && before.seen == after.seen)
            }
        } finally { reading = false }
    }
    var open by rememberSaveable { mutableStateOf("") }
    var sheet by remember { mutableStateOf("") }
    val v = got.value?.changes; val st = got.value?.status
    // Old or half-read files are never the ground for a commit or a merge.
    val sure = got.value?.sure == true && got.error == null && !reading
    val file = load(agent, open, v, on = open.isNotEmpty() && v != null) { val (section, path) = open.split("/", limit = 2); json.decodeFromJsonElement<FileDiff>(desk.ask(w!!.deviceId, "work.file", id, "taskId" to JsonPrimitive(card), "section" to JsonPrimitive(section), "path" to JsonPrimitive(path), "head" to v!!.head.ifEmpty { null }?.let(::JsonPrimitive))) }
    fun again() = got.again()
    /** What was shown is what is done. When it changed since, the computer refuses and the page reads it again. */
    suspend fun apply(op: String, vararg f: Pair<String, JsonElement>): JsonElement { val seen = st?.seen.orEmpty(); sheet = ""; return try { desk.order(w!!.deviceId, op, id, "seen" to JsonPrimitive(seen), *f) } finally { again() } }
    Column(Modifier.fillMaxSize()) {
        Top(tr("Changed files", "ไฟล์ที่แก้"), listOfNotNull(v?.branch?.ifBlank { null } ?: st?.branch?.ifBlank { null } ?: name, v?.takeIf { it.ok && all(it) }?.let { "+${it.totals.added} −${it.totals.deleted}" }).joinToString(" · "), { nav.back() }) { IconBtn("refresh", tr("Read again", "อ่านใหม่"), onClick = ::again) }
        Offline()
        val all = v?.all.orEmpty()
        Box(Modifier.weight(1f)) { when {
            board == null -> NoComputer()
            card == null -> Empty("card", tr("$name is not on a card", "$name ยังไม่ได้อยู่ในการ์ดไหน"), tr("Century compares the files of an agent that works in a channel or on a card.", "Century เทียบไฟล์ให้เอเจนต์ที่อยู่ในห้องหรือการ์ด"))
            v == null && got.error == null -> Bones()
            v == null || !v.ok -> Empty("alert", v?.title?.ifBlank { null } ?: tr("Could not read the changes", "อ่านไฟล์ที่แก้ไม่ได้"), v?.reason ?: got.error.orEmpty()) { Btn(tr("Try again", "ลองใหม่"), icon = "refresh") { again() } }
            all.isEmpty() -> Empty("check", tr("Nothing changed", "ยังไม่มีไฟล์ที่แก้"), tr("$name has the same files as the main branch.", "ไฟล์ของ $name ตรงกับ branch หลัก"), c.okFg)
            else -> LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(16.dp, 4.dp, 16.dp, 24.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                for (part in listOf(false, true)) {
                    val rows = all.filter { (it.first == "committed") == part }; if (rows.isEmpty()) continue
                    item(key = "head$part") { Head(if (part) tr("Committed", "commit แล้ว") else tr("Not committed yet", "ยังไม่ได้ commit")) { Txt("${rows.size}", Type.small, c.fgMuted) } }
                    for ((section, f) in rows) {
                        val key = "$section/${f.path}"; val on = open == key
                        item(key = key) { Panel(Modifier.clip(RoundedCornerShape(16.dp)).clickable(role = Role.Button) { open = if (on) "" else key }) {
                            Item(f.path.substringAfterLast('/'), listOf(f.path.substringBeforeLast('/', ""), if (f.binary) tr("not text", "ไม่ใช่ข้อความ") else "+${f.added ?: 0} −${f.deleted ?: 0}").filter { it.isNotEmpty() }.joinToString(" · "), { Sq("file") },
                                trail = { if (section == "untracked" || f.status.startsWith("A", true)) Txt(tr("New", "ใหม่"), Type.small, c.okFg) else if (f.status.startsWith("D", true)) Txt(tr("Deleted", "ลบ"), Type.small, c.dangerFg); Ico(if (on) "up" else "down", 18.dp, c.fgMuted) })
                        } }
                        if (on) {
                            val d = file.value
                            if (d == null || !d.ok || d.binary || d.hunks.isEmpty()) item(key = "$key text") { Txt(file.error ?: d?.reason?.ifBlank { null } ?: if (d == null) tr("Reading", "กำลังอ่าน") else tr("Nothing to show as text.", "ไม่มีข้อความให้แสดง"), Type.small, c.fgMuted, Modifier.padding(16.dp, 4.dp)) }
                            else item(key = "$key diff") { Diff(d) }
                        }
                    }
                }
                if (listOf(v.committed, v.staged, v.unstaged, v.untracked).any { it.truncated }) item(key = "more") { Note(tr("There are more files than shown here. See all of them on the computer.", "มีไฟล์มากกว่านี้ ดูทั้งหมดบนคอม")) }
            }
        } }
        if (board != null && w != null) Foot {
            if (got.value?.sure == false && v?.ok == true && st?.exists == true && !reading) Note(if (!v.whole) tr("Not every file is shown here. Commit or merge on ${w.device}.", "ที่นี่แสดงไฟล์ไม่ครบ ให้ commit หรือ merge บน ${w.device}") else if (st.seen.isEmpty()) tr("Update Century on ${w.device} to commit or merge from here.", "อัปเดต Century บน ${w.device} ก่อน จึงจะ commit หรือ merge จากที่นี่ได้") else tr("$name is still changing files. Read again to commit or merge.", "$name ยังแก้ไฟล์อยู่ อ่านใหม่ก่อน commit หรือ merge"), "info")
            if (st?.exists == true && !st.canMerge && st.mergeBlocker.isNotBlank() && st.ahead > 0 && st.dirtyCount == 0) Note(st.mergeBlocker, "info")
            Acts {
                Btn(tr("Ask for changes", "บอกให้แก้"), Modifier.weight(1f), icon = "chat") { sheet = "tell" }
                if (st?.exists == true) {
                    // What is not committed yet blocks a merge.
                    if (st.dirtyCount > 0) Btn(tr("Commit", "Commit"), Modifier.weight(1f), Look.Primary, "check", enabled = sure, busy = act.busy != null) { sheet = "commit" }
                    else if (st.ahead > 0) Btn(tr("Merge into ${st.baseBranch}", "Merge เข้า ${st.baseBranch}"), Modifier.weight(1f), Look.Primary, "branch", enabled = sure && st.canMerge, busy = act.busy != null) { sheet = "merge" }
                }
            }
        }
    }
    if (w == null) return
    when (sheet) {
        "tell" -> GiveWork(w, "") { sheet = "" }
        "commit" -> Sheet({ sheet = "" }) {
            var text by rememberSaveable { mutableStateOf("") }
            Txt(tr("Commit ${many(st?.dirtyCount ?: 0, "file")}", "Commit ${st?.dirtyCount} ไฟล์"), Type.title); Txt(tr("On ${st?.branch}, on ${w.device}. Nothing is pushed.", "ที่ ${st?.branch} บน ${w.device} ยังไม่ push"), color = c.fgSoft, modifier = Modifier.padding(top = 4.dp, bottom = 12.dp))
            Field(text, { text = it.take(160) }, tr("What changed", "แก้อะไรไป"), lines = 3); Spacer(Modifier.height(14.dp))
            Btn(tr("Commit", "Commit"), Modifier.fillMaxWidth(), Look.Primary, "check", enabled = text.isNotBlank() && sure, busy = act.busy != null) { act.go { val done = apply("work.commit", "message" to JsonPrimitive(text.trim())); if ((done as? JsonObject)?.get("hooksChanged") == JsonPrimitive(true)) App.me.notice = tr("Committed. The project's Git hooks changed the files first.", "Commit แล้ว แต่ Git hook ของโปรเจกต์แก้ไฟล์ก่อน commit") } }
        }
        "merge" -> Sheet({ sheet = "" }) {
            Txt(tr("Merge into ${st?.baseBranch}?", "Merge เข้า ${st?.baseBranch} ไหม"), Type.title)
            Txt(tr("${many(st?.ahead ?: 0, "commit")} from ${st?.branch} go into ${st?.baseBranch} on ${w.device}. Nothing is pushed.", "${st?.ahead} commit จาก ${st?.branch} จะรวมเข้า ${st?.baseBranch} บน ${w.device} ยังไม่ push"), color = c.fgSoft, modifier = Modifier.padding(top = 4.dp, bottom = 16.dp))
            Acts { Btn(tr("Not now", "ไว้ก่อน"), Modifier.weight(1f)) { sheet = "" }; Btn("Merge", Modifier.weight(1f), Look.Primary, "branch", enabled = sure, busy = act.busy != null) { act.go { val into = st?.baseBranch; apply("work.merge"); App.me.notice = tr("Merged into $into", "Merge เข้า $into แล้ว") } } }
        }
    }
}

private const val MOST_LINES = 600
@Composable private fun Diff(d: FileDiff) {
    val shape = RoundedCornerShape(14.dp); val ink = if (c.dark) c.fgDefault else Color(0xFFEDEAE3); val quiet = Color(0xFF93959C)
    Column(Modifier.fillMaxWidth().clip(shape).background(c.bgTerm).border(1.dp, c.borderSubtle, shape).padding(vertical = 10.dp)) {
        var left = MOST_LINES
        d.hunks.forEachIndexed { i, h ->
            if (left > 0) {
                if (i > 0) Txt("⋯", Type.code, quiet, Modifier.padding(14.dp, 4.dp))
                h.lines.take(left).forEach { l ->
                    val add = l.t == "+"; val cut = l.t == "-"
                    Row(Modifier.fillMaxWidth().background(if (add) Color(0x3322B48D) else if (cut) Color(0x33E5484D) else Color.Transparent).padding(14.dp, 1.dp).semantics(true) {}, Arrangement.spacedBy(8.dp)) {
                        Txt("${l.n ?: l.o ?: ""}", Type.code, quiet, Modifier.width(38.dp), 1, androidx.compose.ui.text.style.TextAlign.End); Txt(l.t.ifBlank { " " }, Type.code, if (add) Color(0xFF3CCBA3) else if (cut) Color(0xFFFF8A80) else quiet); Txt(l.s, Type.code, ink, Modifier.weight(1f))
                    }
                }
                left -= h.lines.size
            }
        }
        if (left < 0 || d.truncated) Txt(tr("The rest is on the computer.", "ส่วนที่เหลือดูบนคอม"), Type.small, quiet, Modifier.padding(14.dp, 8.dp))
    }
}
