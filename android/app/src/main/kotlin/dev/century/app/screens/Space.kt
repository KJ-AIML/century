package dev.century.app.screens

import androidx.activity.compose.BackHandler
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
import androidx.compose.ui.focus.focusRequester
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

val SETTLED = setOf("fixed", "closed")
private val ISSUE_STATES = listOf("open", "investigating", "in_progress", "fixed", "closed")
private val PRIORITIES = listOf("urgent", "high", "medium", "low")
fun issueWord(x: String) = when (x) { "investigating" -> tr("Looking into it", "กำลังหาสาเหตุ"); "in_progress" -> tr("In progress", "กำลังแก้"); "fixed" -> tr("Fixed", "แก้แล้ว"); "closed" -> tr("Closed", "ปิดแล้ว"); else -> tr("Open", "เปิดอยู่") }
private fun rush(x: String) = when (x) { "urgent" -> tr("Urgent", "ด่วน"); "high" -> tr("High", "สูง"); "low" -> tr("Low", "ต่ำ"); else -> tr("Medium", "กลาง") }
@Composable private fun rushTone(x: String) = when (x) { "urgent" -> c.dangerFg; "high" -> c.warnFg; else -> c.fgMuted }

@Composable private fun NoSpace(title: String) { val nav = nav; Column { Top(title, "", { nav.back() }); Empty("stack", tr("This Space is gone", "ไม่มี Space นี้แล้ว"), tr("It was deleted, or it left this relay.", "ถูกลบ หรือออกจาก relay นี้แล้ว")) } }

@Composable fun IssuesPage(space: String) {
    val s = state; val nav = nav; val d = s.kept.details[space] ?: run { NoSpace(tr("Issues", "Issue")); return }
    var closed by rememberSaveable { mutableStateOf(false) }; var making by rememberSaveable { mutableStateOf(false) }
    val (done, open) = d.issues.partition { it.status in SETTLED }
    val rows = if (closed) done.sortedByDescending { it.updatedAt } else open.sortedWith(compareBy<Issue> { PRIORITIES.indexOf(it.priority).let { p -> if (p < 0) 2 else p } }.thenByDescending { it.updatedAt })
    Column(Modifier.fillMaxSize()) {
        Top(tr("Issues", "รายการ Issue"), d.space.name, { nav.back() }) { IconBtn("plus", tr("Report an issue", "แจ้งปัญหา")) { making = true } }; Offline()
        Chips(Modifier.padding(bottom = 10.dp)) { Chip(tr("Open ${open.size}", "เปิดอยู่ ${open.size}"), !closed) { closed = false }; Chip(tr("Closed ${done.size}", "ปิดแล้ว ${done.size}"), closed) { closed = true } }
        if (rows.isEmpty()) Empty(if (closed) "flag" else "check", if (closed) tr("Nothing closed yet", "ยังไม่มีที่ปิดแล้ว") else tr("No open issues", "ไม่มี issue ค้าง"), if (closed) tr("Fixed and closed issues appear here.", "issue ที่แก้หรือปิดแล้วจะอยู่ตรงนี้") else tr("Report what went wrong, and give it to an agent.", "เจอปัญหาก็แจ้งไว้ แล้วมอบให้เอเจนต์ได้")) { if (!closed) Btn(tr("Report an issue", "แจ้งปัญหา"), look = Look.Primary, icon = "plus") { making = true } }
        else Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(16.dp, 0.dp, 16.dp, 24.dp).navigationBarsPadding()) { Panel { rows.forEach { i ->
            Item(i.title, listOf("#${i.number}", if (closed) issueWord(i.status) else rush(i.priority), plainName(i.assignee).ifEmpty { tr("nobody yet", "ยังไม่มีคนทำ") }).joinToString(" · "), { Sq("flag", if (closed) c.fgMuted else rushTone(i.priority)) }, { nav.open(Go.Issue(space, i.id)) }, wrap = true) } } }
    }
    if (making) NewIssue(d) { making = false }
}

@Composable private fun NewIssue(d: SpaceDetail, close: () -> Unit) {
    val desk = desk; val act = rememberAct(); val s = state
    var text by rememberSaveable { mutableStateOf("") }; var how by rememberSaveable { mutableStateOf("medium") }; var who by rememberSaveable { mutableStateOf("") }
    val here = s.everyone().filter { d.space.id in it.spaces }; val person = here.firstOrNull { it.id == who }
    Sheet(close) {
        Txt(tr("Report an issue", "แจ้งปัญหา"), Type.title, modifier = Modifier.padding(bottom = 12.dp))
        Column(Modifier.weight(1f, false).verticalScroll(rememberScrollState())) {
            Field(text, { text = it.take(16_000) }, tr("What goes wrong? The first line is the title.", "เกิดอะไรขึ้น บรรทัดแรกเป็นชื่อเรื่อง"), lines = 4)
            Head(tr("How urgent", "ความสำคัญ")); Chips(edge = 0.dp) { PRIORITIES.forEach { p -> Chip(rush(p), p == how) { how = p } } }
            Head(tr("Who does it", "ใครทำ")); Chips(edge = 0.dp) { Chip(tr("Later", "ไว้ก่อน"), person == null) { who = "" }; here.forEach { w -> Chip(plainName(w.name), w.id == who, lead = { FaceOf(w.name, size = 24.dp) }) { who = w.id } } }
        }
        Spacer(Modifier.height(14.dp))
        Btn(tr("Report it", "แจ้งเลย"), Modifier.fillMaxWidth(), Look.Primary, "send", enabled = text.isNotBlank(), busy = act.busy != null) { act.go {
            val lines = text.trim().lines(); val title = lines.first().take(200); val body = if (lines.first().length > 200) text.trim() else lines.drop(1).joinToString("\n").trim()
            desk.change(d.space.id, "issues", "POST", "title" to JsonPrimitive(title), "body" to JsonPrimitive(body), "priority" to JsonPrimitive(how), "assignee" to JsonPrimitive(person?.name.orEmpty()), "assigneeId" to JsonPrimitive(person?.id.orEmpty()), "author" to JsonPrimitive("You"), "device" to JsonPrimitive(desk.relay.me.name),
                *listOfNotNull(d.channels.firstOrNull { it.kind == "issues" }?.let { "channelId" to JsonPrimitive(it.id) }).toTypedArray()); close()
        } }
    }
}

@Composable fun IssuePage(space: String, id: String) {
    val s = state; val desk = desk; val nav = nav; val act = rememberAct()
    val d = s.kept.details[space]; val i = d?.issues?.firstOrNull { it.id == id }
    var sheet by remember { mutableStateOf("") }
    if (i == null) { Column { Top("Issue", "", { nav.back() }); Empty("flag", tr("This issue is gone", "ไม่มี issue นี้แล้ว"), "") }; return }
    fun change(vararg f: Pair<String, JsonElement>) { sheet = ""; act.go { desk.change(space, "issues/$id", "PATCH", *f, "by" to JsonPrimitive("You"), "device" to JsonPrimitive(desk.relay.me.name)) } }
    val w = s.everyone().firstOrNull { it.id == i.assigneeId }
    Column(Modifier.fillMaxSize()) {
        Top("#${i.number}", d.space.name + " · " + issueWord(i.status), { nav.back() }); Offline()
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(16.dp, 4.dp, 16.dp, 24.dp)) {
            Txt(i.title, Type.title); Txt(tr("${author(i.author)} · changed ${ago(i.updatedAt)}", "${author(i.author)} · แก้ล่าสุด ${ago(i.updatedAt)}"), Type.small, c.fgMuted, Modifier.padding(top = 4.dp, bottom = 14.dp))
            Panel {
                Item(issueWord(i.status), tr("State", "สถานะ"), { Sq("activity") }, { sheet = "state" }, trail = { Ico("down", 18.dp) })
                Item(rush(i.priority), tr("How urgent", "ความสำคัญ"), { Sq("flag", rushTone(i.priority)) }, { sheet = "rush" }, trail = { Ico("down", 18.dp) })
                Item(plainName(i.assignee).ifEmpty { tr("Nobody yet", "ยังไม่มีคนทำ") }, tr("Who does it", "ใครทำ"), { if (i.assignee.isBlank()) Sq("user") else FaceOf(i.assignee) }, { sheet = "who" }, trail = { Ico("down", 18.dp) })
            }
            if (i.body.isNotBlank()) { Head(tr("What happens", "รายละเอียด")); Rich(i.body) }
            if (d.boardCards.any { it.id == i.cardId }) { Spacer(Modifier.height(16.dp)); Panel { Item(tr("Its card on the board", "การ์ดในบอร์ด"), "", { Sq("card") }, { nav.open(Go.Card(space, i.cardId)) }) } }
        }
        Foot { Acts {
            if (w != null) Btn(tr("Tell ${plainName(w.name)}", "บอก ${plainName(w.name)}"), Modifier.weight(1f), icon = "chat") { sheet = "tell" }
            if (i.status in SETTLED) Btn(tr("Open again", "เปิดใหม่"), Modifier.weight(1f), icon = "refresh", busy = act.busy != null) { change("status" to JsonPrimitive("open")) }
            else Btn(tr("Fixed", "แก้แล้ว"), Modifier.weight(1f), Look.Go, "check", busy = act.busy != null) { change("status" to JsonPrimitive("fixed")) }
        } }
    }
    when (sheet) {
        "state" -> Sheet({ sheet = "" }) { ISSUE_STATES.forEach { x -> MenuRow(issueWord(x), on = x == i.status) { change("status" to JsonPrimitive(x)) } } }
        "rush" -> Sheet({ sheet = "" }) { PRIORITIES.forEach { x -> MenuRow(rush(x), "flag", on = x == i.priority) { change("priority" to JsonPrimitive(x)) } } }
        "who" -> Sheet({ sheet = "" }) { WhoList(space, i.assigneeId) { p -> change("assignee" to JsonPrimitive(p?.name.orEmpty()), "assigneeId" to JsonPrimitive(p?.id.orEmpty())) } }
        "tell" -> if (w != null) GiveWork(w, "Issue #${i.number}: ${i.title}\n") { sheet = "" }
    }
}

private fun fixed(path: String) = path.startsWith("rules/") || path == "docs/SETUP.md"
private fun table(path: String) = path.endsWith(".csv", true) || path.endsWith(".tsv", true)
private fun prose(path: String) = path.endsWith(".md", true) || path.endsWith(".txt", true) || '.' !in path.substringAfterLast('/')

@Composable fun FilesPage(space: String) {
    val s = state; val nav = nav; val d = s.kept.details[space] ?: run { NoSpace(tr("Shared files", "ไฟล์ที่แชร์")); return }
    var show by rememberSaveable { mutableStateOf("") }
    val all = d.files.sortedByDescending { it.updatedAt }
    val rows = all.filter { when (show) { "text" -> prose(it.relPath); "table" -> table(it.relPath); else -> true } }
    Column(Modifier.fillMaxSize()) {
        Top(tr("Shared files", "ไฟล์ที่แชร์"), d.space.name, { nav.back() }) { IconBtn("plus", tr("New file", "ไฟล์ใหม่")) { nav.open(Go.File(space, "")) } }; Offline()
        if (all.any { table(it.relPath) }) Chips(Modifier.padding(bottom = 4.dp)) { for ((k, w) in listOf("" to tr("All", "ทั้งหมด"), "text" to tr("Documents", "เอกสาร"), "table" to tr("Tables", "ตาราง"))) Chip(w, show == k) { show = k } }
        if (rows.isEmpty()) Empty("box", tr("No files here", "ไม่มีไฟล์"), tr("Documents, rules and tables of this Space appear here on every device.", "เอกสาร กฎ และตารางของ Space นี้จะเห็นเหมือนกันทุกเครื่อง"))
        else Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(16.dp, 0.dp, 16.dp, 24.dp).navigationBarsPadding()) {
            for ((folder, word) in listOf("share-resources" to tr("Shared", "ที่แชร์"), "docs" to tr("Documents", "เอกสาร"), "rules" to tr("Team rules", "กฎของทีม"))) {
                val l = rows.filter { it.relPath.startsWith("$folder/") }; if (l.isEmpty()) continue
                Head(word); Panel { l.forEach { f -> val rel = f.relPath.removePrefix("$folder/"); Item(rel.substringAfterLast('/'), listOf(rel.substringBeforeLast('/', ""), if (fixed(f.relPath)) tr("read only on the phone", "อ่านอย่างเดียวบนมือถือ") else author(f.updatedBy), ago(f.updatedAt)).filter { it.isNotBlank() }.joinToString(" · "), { Sq(if (table(rel)) "list" else "file") }, { nav.open(Go.File(space, f.relPath)) }) } }
            }
        }
    }
}

/** Rows of a comma or tab separated file, with quoted cells. */
fun cells(text: String, by: Char): List<List<String>> {
    val out = ArrayList<List<String>>(); var row = ArrayList<String>(); val cell = StringBuilder(); var quoted = false; var n = 0
    while (n < text.length) { val ch = text[n]
        if (quoted) { if (ch == '"') { if (text.getOrNull(n + 1) == '"') { cell.append('"'); n++ } else quoted = false } else cell.append(ch) }
        else when (ch) { '"' -> if (cell.isEmpty()) quoted = true else cell.append(ch); by -> { row.add(cell.toString()); cell.clear() }; '\r' -> {}; '\n' -> { row.add(cell.toString()); cell.clear(); out.add(row); row = ArrayList() }; else -> cell.append(ch) }
        n++ }
    if (cell.isNotEmpty() || row.isNotEmpty()) { row.add(cell.toString()); out.add(row) }
    return out
}

@Composable fun FilePage(space: String, path: String) {
    val s = state; val desk = desk; val nav = nav; val act = rememberAct()
    val f = s.kept.details[space]?.files?.firstOrNull { it.relPath == path }
    val new = path.isEmpty()
    if (f == null && !new) { Column { Top(path.substringAfterLast('/'), "", { nav.back() }); Empty("file", tr("This file is gone", "ไม่มีไฟล์นี้แล้ว"), tr("It was deleted or renamed.", "ถูกลบหรือเปลี่ยนชื่อแล้ว")) }; return }
    var edit by rememberSaveable { mutableStateOf(new) }
    var text by rememberSaveable { mutableStateOf("") }; var name by rememberSaveable { mutableStateOf("") }; var base by rememberSaveable { mutableIntStateOf(0) }
    // What was typed is only let go when that is said.
    var leave by remember { mutableStateOf(false) }
    val typed = edit && if (new) name.isNotBlank() || text.isNotBlank() else text != f!!.content
    fun close() { if (typed) leave = true else if (edit && !new) edit = false else nav.back() }
    BackHandler(edit) { close() }
    if (leave) Sheet({ leave = false }) {
        Txt(tr("Leave without saving?", "ออกโดยไม่บันทึกไหม"), Type.title); Spacer(Modifier.height(16.dp))
        Acts { Btn(tr("Keep writing", "เขียนต่อ"), Modifier.weight(1f)) { leave = false }; Btn(tr("Leave", "ออก"), Modifier.weight(1f), Look.No) { leave = false; if (new) nav.back() else edit = false } }
    }
    Column(Modifier.fillMaxSize()) {
        Top(if (new) tr("New file", "ไฟล์ใหม่") else path.substringAfterLast('/'), if (f == null) "" else path.substringBeforeLast('/') + " · " + ago(f.updatedAt), { close() }, edit) {
            if (!edit && f != null && !fixed(path)) IconBtn("pencil", tr("Edit", "แก้ไข")) { text = f.content; base = f.version; edit = true } }
        Offline()
        if (edit) {
            Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(16.dp, 4.dp, 16.dp, 16.dp)) {
                if (new) { Field(name, { name = it.take(160) }, tr("Name, like notes.md", "ชื่อไฟล์ เช่น notes.md"), mono = true, keys = androidx.compose.foundation.text.KeyboardOptions(autoCorrectEnabled = false)); Spacer(Modifier.height(10.dp)) }
                Field(text, { text = it }, tr("Write here", "เขียนตรงนี้"), lines = 14, mono = !prose(path))
            }
            Foot { Btn(tr("Save for everyone", "บันทึกให้ทุกเครื่อง"), Modifier.fillMaxWidth(), Look.Primary, "check", enabled = if (new) name.isNotBlank() else text != f!!.content, busy = act.busy != null) { act.go {
                val at = if (new) "share-resources/" + name.trim().trimStart('/').let { if ('.' in it) it else "$it.md" } else path
                if (new && s.kept.details[space]?.files?.any { it.relPath == at } == true) throw OrderError(tr("There is a file with this name already.", "มีไฟล์ชื่อนี้อยู่แล้ว"))
                desk.change(space, "files", "PUT", "relPath" to JsonPrimitive(at), "content" to JsonPrimitive(text), "updatedBy" to JsonPrimitive("You"), "baseVersion" to JsonPrimitive(base))
                if (new) { nav.back(); nav.open(Go.File(space, at)) } else edit = false
            } } }
        } else if (f!!.content.isBlank()) Empty("file", tr("This file is empty", "ไฟล์นี้ว่าง"), "")
        else if (table(path)) {
            val rows = remember(f.content) { cells(f.content, if (path.endsWith(".tsv", true)) '\t' else ',').filter { it.any(String::isNotBlank) } }
            val across = rememberScrollState(); val wide = rows.maxOf { it.size }.coerceAtMost(30)
            val widths = remember(rows) { (0 until wide).map { i -> (rows.take(200).maxOf { it.getOrNull(i)?.length ?: 0 }.coerceIn(5, 28) * 8 + 24).dp } }
            Box(Modifier.weight(1f).horizontalScroll(across)) { LazyColumn(Modifier.width(widths.fold(0.dp) { a, b -> a + b }), contentPadding = WindowInsets.navigationBars.add(WindowInsets(bottom = 24.dp)).asPaddingValues()) { items(rows.size) { n -> Row(Modifier.background(if (n == 0) c.bgRaised else if (n % 2 == 0) c.bgSurface else Color.Transparent)) { widths.forEachIndexed { i, w -> Txt(rows[n].getOrNull(i).orEmpty(), if (n == 0) Type.label else Type.small, modifier = Modifier.width(w).padding(12.dp, 9.dp), max = 4) } } } } }
        } else Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(16.dp, 4.dp, 16.dp, 24.dp).navigationBarsPadding()) { if (prose(path)) Rich(f.content) else Code(f.content) }
    }
}

@Composable fun MemoryPage(space: String) {
    val s = state; val desk = desk; val nav = nav; val act = rememberAct()
    val d = s.kept.details[space] ?: run { NoSpace(tr("Project memory", "ความจำของโปรเจกต์")); return }
    val spots = spots(s).filter { it.place.spaceId == space }
    val spot = spots.firstOrNull()
    val file = d.files.firstOrNull { it.relPath == "rules/MEMORY.md" }
    var sheet by remember { mutableStateOf("") }; var text by rememberSaveable { mutableStateOf("") }; var note by remember { mutableStateOf<Remembered?>(null) }
    val got = load(spot?.key, file?.version, on = spot != null) { json.decodeFromJsonElement<Memory>(desk.ask(spot!!.computer, "memory.get", "workspaceId" to JsonPrimitive(spot.place.workspaceId))) }
    // Each computer has the suggestions of its own agents.
    val asks = spots.flatMap { p -> s.boards[p.computer]?.memory.orEmpty().filter { it.workspaceId == p.place.workspaceId }.map { p to it } }.distinctBy { it.second.id }.sortedByDescending { it.second.createdAt }
    fun change(p: Spot, name: String, vararg f: Pair<String, JsonElement>) = act.go(name) { desk.order(p.computer, "memory.change", "workspaceId" to JsonPrimitive(p.place.workspaceId), *f); sheet = ""; note = null; text = ""; got.again(); desk.board(p.computer) }
    Column(Modifier.fillMaxSize()) {
        Top(tr("Project memory", "ความจำของโปรเจกต์"), tr("Every agent reads it before it starts", "ทุกเอเจนต์อ่านก่อนเริ่มงาน"), { nav.back() }) { if (spot != null) IconBtn("plus", tr("Add a note", "เพิ่มบันทึก")) { sheet = "add" } }; Offline()
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(16.dp, 0.dp, 16.dp, 24.dp).navigationBarsPadding()) {
            if (asks.isNotEmpty()) { Head(tr("For you to decide", "รอคุณตัดสิน")); Column(verticalArrangement = Arrangement.spacedBy(10.dp)) { asks.forEach { (p, m) -> Panel(pad = true) {
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) { FaceOf(m.agent); Column(Modifier.weight(1f)) { Txt(tr("${plainName(m.agent)} suggests · ${ago(m.createdAt)}", "${plainName(m.agent)} เสนอ · ${ago(m.createdAt)}"), Type.small, c.fgMuted); Txt(m.fact, Type.strong); if (m.ref.isNotBlank()) Txt(m.ref, Type.code, c.fgMuted) } }
                Acts(Modifier.padding(top = 12.dp)) { Btn(tr("Remember", "จำไว้"), Modifier.weight(1f), Look.Go, small = true, busy = act.busy == "yes${m.id}") { change(p, "yes${m.id}", "action" to JsonPrimitive("accept"), "id" to JsonPrimitive(m.id)) }; Btn(tr("No", "ไม่ต้อง"), Modifier.weight(1f), small = true, busy = act.busy == "no${m.id}") { change(p, "no${m.id}", "action" to JsonPrimitive("dismiss"), "id" to JsonPrimitive(m.id)) } }
            } } } }
            val v = got.value
            if (spot == null || v == null && got.error != null) {
                Note(got.error ?: tr("To add or change notes, a computer with this Space has to be on and take orders.", "ถ้าจะเพิ่มหรือแก้บันทึก ต้องเปิดคอมที่มี Space นี้และให้รับคำสั่งได้"), "monitor", modifier = Modifier.padding(vertical = 12.dp))
                if (file != null) Rich(file.content.replace(Regex("<!--[\\s\\S]*?-->"), "")) else Txt(tr("Nothing is remembered yet.", "ยังไม่มีบันทึก"), Type.small, c.fgMuted)
            } else if (v == null) Bones(3)
            else if (v.notes.isEmpty()) { if (asks.isEmpty()) Empty("bookmark", tr("Nothing remembered yet", "ยังไม่มีบันทึก"), tr("Write down what every agent of this project should know.", "จดสิ่งที่ทุกเอเจนต์ในโปรเจกต์นี้ควรรู้")) { Btn(tr("Add a note", "เพิ่มบันทึก"), look = Look.Primary, icon = "plus") { sheet = "add" } } }
            else { Head(tr("Remembered", "จำไว้แล้ว")); Panel { v.notes.forEach { n -> Item(n.text, listOf(author(n.by), if (n.changed) tr("its file changed since", "ไฟล์ที่อ้างถึงเปลี่ยนไปแล้ว") else n.ref).filter { it.isNotBlank() }.joinToString(" · "), { Sq("bookmark", if (n.changed) c.warnFg else c.fgIcon) }, { note = n }, wrap = true, trail = null) } } }
        }
    }
    if (sheet == "add" && spot != null) Sheet({ sheet = "" }) { Txt(tr("What should every agent know?", "อยากให้ทุกเอเจนต์รู้อะไร"), Type.title, modifier = Modifier.padding(bottom = 12.dp)); Field(text, { text = it.replace("\n", " ").take(280) }, tr("One fact, one sentence", "หนึ่งเรื่อง หนึ่งประโยค"), lines = 3); Spacer(Modifier.height(14.dp))
        Btn(tr("Remember", "จำไว้"), Modifier.fillMaxWidth(), Look.Primary, "bookmark", enabled = text.isNotBlank(), busy = act.busy != null) { change(spot, "add", "action" to JsonPrimitive("add"), "text" to JsonPrimitive(text.trim())) } }
    note?.let { n -> if (spot != null) Sheet({ note = null }) { Txt(n.text, Type.head); if (n.ref.isNotBlank()) Txt(n.ref, Type.code, c.fgMuted); Spacer(Modifier.height(16.dp))
        Acts { if (n.changed) Btn(tr("Still true", "ยังถูกอยู่"), Modifier.weight(1f), Look.Go, "check", busy = act.busy == "keep") { change(spot, "keep", "action" to JsonPrimitive("keep"), "id" to JsonPrimitive(n.id)) }; Btn(tr("Forget it", "เลิกจำ"), Modifier.weight(1f), Look.No, "trash", busy = act.busy == "remove") { change(spot, "remove", "action" to JsonPrimitive("remove"), "id" to JsonPrimitive(n.id)) } } } }
}

private fun system(p: String) = when (p) { "darwin", "macos" -> "macOS"; "win32", "windows" -> "Windows"; "linux" -> "Linux"; "android" -> "Android"; else -> p }
private data class Machine(val id: String, val name: String, val platform: String, val on: Boolean, val seen: Long, val spaces: List<String>)
private fun DeskState.machines(): List<Machine> = kept.details.values.flatMap { d -> d.devices.map { d.space.name to it } }.groupBy { it.second.deviceId }.map { (id, l) -> val n = l.maxBy { it.second.lastSeen }.second; Machine(id, n.deviceName, n.platform, !offline && l.any { it.second.online }, n.lastSeen, l.map { it.first }.distinct()) }
    .let { l -> l + computers.filter { x -> l.none { it.id == x.deviceId } }.map { Machine(it.deviceId, it.name, it.platform, true, 0, emptyList()) } }.sortedWith(compareBy({ !it.on }, { it.name.lowercase() }))

@Composable private fun MachineBox(m: Machine) {
    val s = state; val nav = nav; val b = s.boards[m.id]
    val agents = s.everyone().filter { it.deviceId == m.id }
    Panel(Modifier.padding(bottom = 12.dp)) {
        Item(m.name, listOf(system(m.platform), b?.version?.ifBlank { null }?.let { "Century $it" }, if (m.on) null else tr("seen ${ago(m.seen)}", "เห็นล่าสุด ${ago(m.seen)}")).filterNotNull().joinToString(" · "), { Sq(if (m.platform == "darwin" || m.platform == "macos") "laptop" else "monitor") }, trail = { Tag(if (m.on) tr("Online", "ออนไลน์") else tr("Off", "ปิดอยู่"), if (m.on) c.okFg else c.fgSoft, if (m.on) c.okBg else c.pillNeutralBg) })
        Item(if (b != null) tr("Takes orders from this phone", "รับคำสั่งจากมือถือนี้") else tr("Does not take orders now", "ตอนนี้ยังไม่รับคำสั่ง"), if (b != null) b.spaces.joinToString(", ") { it.name } else if (m.on) tr("Turn it on in Settings, Relay on that computer", "เปิดได้ที่ ตั้งค่า, Relay บนคอมเครื่องนั้น") else tr("It is off or not connected", "คอมปิดหรือไม่ได้เชื่อมต่อ"), { Sq("shield", if (b != null) c.okFg else c.fgIcon) }, wrap = true)
        agents.take(8).forEach { w -> Item(plainName(w.name), w.provider + " · " + moodWord(w.mood), { FaceOf(w.name, tone(w.mood)) }, { nav.open(Go.Agent(w.id)) }) }
    }
}

@Composable fun ComputersPage() {
    val s = state; val nav = nav; val list = remember(s.kept.details, s.computers, s.offline) { s.machines().filter { it.platform != "android" } }
    Column(Modifier.fillMaxSize()) { Top(tr("Computers", "คอมพิวเตอร์"), tr("Where agents work", "ที่เอเจนต์ใช้ทำงาน"), { nav.back() }); Offline()
        if (list.isEmpty()) Empty("monitor", tr("No computers yet", "ยังไม่มีคอม"), tr("Open Century on a computer and use this relay.", "เปิด Century บนคอมแล้วใช้ relay นี้")) else Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(16.dp, 4.dp, 16.dp, 12.dp).navigationBarsPadding()) { list.forEach { MachineBox(it) } } }
}

@Composable fun PeoplePage(space: String) {
    val s = state; val desk = desk; val nav = nav; val d = s.kept.details[space] ?: run { NoSpace(tr("Computers and agents", "คอมและเอเจนต์")); return }
    val list = remember(s.kept.details, s.computers, s.offline) { s.machines().filter { d.space.name in it.spaces } }
    Column(Modifier.fillMaxSize()) { Top(tr("Computers and agents", "คอมและเอเจนต์"), d.space.name, { nav.back() }) { if (s.boards.values.any { b -> b.spaces.any { it.spaceId == space } }) IconBtn("plus", tr("Start an agent", "เริ่มเอเจนต์")) { nav.open(Go.New(space)) } }; Offline()
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(16.dp, 4.dp, 16.dp, 12.dp).navigationBarsPadding()) {
            Panel(Modifier.padding(bottom = 12.dp)) { Item(tr("You", "คุณ"), desk.relay.me.name + " · " + tr("this phone", "มือถือเครื่องนี้"), { Me() }, trail = { Dot(if (s.offline) c.fgFaint else c.okFg) }) }
            list.forEach { MachineBox(it) }
            Note(tr("Every device with the relay's password sees all its Spaces. If a phone is lost, change the password on a computer.", "ทุกเครื่องที่มีรหัส relay เห็นทุก Space ถ้ามือถือหาย ให้เปลี่ยนรหัส relay บนคอม"), "shield")
        } }
}

@Composable fun SearchPage() {
    val s = state; val nav = nav; var q by rememberSaveable { mutableStateOf("") }; var show by rememberSaveable { mutableStateOf("") }
    val word = q.trim(); val focus = remember { androidx.compose.ui.focus.FocusRequester() }
    LaunchedEffect(Unit) { if (q.isEmpty()) runCatching { focus.requestFocus() } }
    fun hit(vararg t: String) = t.any { it.contains(word, true) }
    val ds = s.kept.details.values
    val cards = remember(word, s.kept.details) { if (word.length < 2) emptyList() else s.cards().filter { hit(it.card.title, it.card.body, it.card.result) }.sortedByDescending { it.card.updatedAt } }
    val agents = remember(word, s.kept.details, s.boards) { if (word.length < 2) emptyList() else s.everyone().filter { hit(it.name, it.provider) } }
    val issues = remember(word, s.kept.details) { if (word.length < 2) emptyList() else ds.flatMap { d -> d.issues.filter { hit(it.title, it.body, "#${it.number}") }.map { d to it } } }
    val files = remember(word, s.kept.details) { if (word.length < 2) emptyList() else ds.flatMap { d -> d.files.filter { hit(it.relPath, it.content) }.map { d to it } } }
    val posts = remember(word, s.kept.threads) { if (word.length < 2) emptyList() else ds.flatMap { d -> d.shown.filter { it.kind == "chat" }.flatMap { ch -> s.kept.threads[ch.id]?.shown.orEmpty().filter { hit(shownBody(it.body), it.author) }.map { Triple(d, ch, it) } } }.sortedByDescending { it.third.createdAt } }
    fun around(t: String): String { val one = t.replace(Regex("\\s+"), " ").trim(); val at = one.indexOf(word, ignoreCase = true); return if (at < 30) one.take(120) else "…" + one.substring(at - 24).take(120) }
    Column(Modifier.fillMaxSize()) {
        Row(Modifier.statusBarsPadding().padding(4.dp, 6.dp, 16.dp, 10.dp), Arrangement.spacedBy(4.dp), Alignment.CenterVertically) { IconBtn("left", tr("Back", "กลับ")) { nav.back() }; Field(q, { q = it }, tr("Search everything on this phone", "ค้นหาทุกอย่างในมือถือ"), Modifier.weight(1f).then(Modifier.focusRequester(focus)), end = if (q.isEmpty()) null else ({ IconBtn("x", tr("Clear", "ล้าง"), size = 18.dp) { q = "" } })) }
        val groups = listOf("cards" to (tr("Cards", "การ์ด") to cards.size), "posts" to (tr("Messages", "ข้อความ") to posts.size), "issues" to ("Issue" to issues.size), "files" to (tr("Files", "ไฟล์") to files.size), "agents" to (tr("Agents", "เอเจนต์") to agents.size)).filter { it.second.second > 0 }
        if (word.length < 2) { Empty("search", tr("Find a card, message, file or agent", "ค้นหาการ์ด ข้อความ ไฟล์ หรือเอเจนต์"), tr("Type at least two letters. Older messages that this phone has not read are not included.", "พิมพ์อย่างน้อย 2 ตัวอักษร ข้อความเก่าที่มือถือยังไม่เคยอ่านจะไม่อยู่ในผล")); return }
        if (groups.isEmpty()) { Empty("search", tr("Nothing found", "ไม่พบอะไร"), tr("Nothing on this phone has \"$word\".", "ในมือถือไม่มี \"$word\"")); return }
        val now = show.takeIf { x -> groups.any { it.first == x } }.orEmpty(); val most = if (now.isEmpty()) 4 else 60
        Chips(Modifier.padding(bottom = 2.dp)) { Chip(tr("All", "ทั้งหมด"), now.isEmpty()) { show = "" }; groups.forEach { (k, g) -> Chip("${g.first} ${g.second}", now == k) { show = if (now == k) "" else k } } }
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(16.dp, 0.dp, 16.dp, 24.dp).navigationBarsPadding()) { for ((k, g) in groups) if (now.isEmpty() || now == k) { Head(g.first); Panel { when (k) {
            "cards" -> cards.take(most).forEach { x -> Item(x.card.title, listOf(x.space.space.name, stageWord(x.card.stage), plainName(x.card.assignee)).filter { it.isNotBlank() }.joinToString(" · "), { Box(Modifier.size(36.dp), Alignment.Center) { Stage(x.card.stage) } }, { nav.open(Go.Card(x.space.space.id, x.card.id)) }) }
            "posts" -> posts.take(most).forEach { (d, ch, m) -> Item(author(m.author) + tr(" in ${d.space.name} #${ch.name}", " ใน ${d.space.name} #${ch.name}"), around(shownBody(m.body)), { if (m.sessionId != null) FaceOf(m.author) else Me() }, { nav.open(Go.Channel(d.space.id, ch.id)) }) }
            "issues" -> issues.take(most).forEach { (d, i) -> Item(i.title, "${d.space.name} · #${i.number} · ${issueWord(i.status)}", { Sq("flag", rushTone(i.priority)) }, { nav.open(Go.Issue(d.space.id, i.id)) }) }
            "files" -> files.take(most).forEach { (d, f) -> Item(f.relPath.substringAfterLast('/'), d.space.name + " · " + f.relPath.substringBeforeLast('/'), { Sq("file") }, { nav.open(Go.File(d.space.id, f.relPath)) }) }
            else -> agents.take(most).forEach { w -> Item(plainName(w.name), w.provider + " · " + moodWord(w.mood) + " · " + w.device, { FaceOf(w.name, tone(w.mood)) }, { nav.open(Go.Agent(w.id)) }) }
        } } } }
    }
}
