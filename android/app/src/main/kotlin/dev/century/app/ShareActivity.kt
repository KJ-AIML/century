package dev.century.app

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.widget.Toast
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp
import androidx.core.content.IntentCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.century.app.screens.*
import dev.century.app.ui.*
import dev.century.core.*
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull

/** Takes what another app shares and sends it to a channel, as a card or as an issue. */
class ShareActivity : Window() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val uris = (if (intent.action == Intent.ACTION_SEND_MULTIPLE) IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri::class.java) else listOfNotNull(IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java))).orEmpty()
        val text = listOfNotNull(intent.getStringExtra(Intent.EXTRA_SUBJECT), intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString()).filter { it.isNotBlank() }.distinct().joinToString("\n").take(8000)
        fun nothing() { Toast.makeText(this, tr("There is nothing here to send.", "ไม่มีอะไรให้ส่ง"), Toast.LENGTH_LONG).show(); finish() }
        if (uris.isEmpty() && text.isEmpty()) return nothing()
        show {
            val app = App.me; val desk = app.desk
            if (app.locked) Box(Modifier.fillMaxSize().background(c.bgCanvas)) { LockPage() }
            else if (desk != null) {
                val files by produceState<List<Given>?>(null) { val got = uris.take(MOST_FILES).mapNotNull { given(applicationContext, it) }; if (got.isEmpty() && text.isEmpty()) nothing() else value = got }
                CompositionLocalProvider(LocalDesk provides desk) { val s by desk.state.collectAsStateWithLifecycle(); CompositionLocalProvider(LocalState provides s) { files?.let { f -> ShareSheet(f, text, uris.size - f.size) { sent -> if (sent != null) Toast.makeText(this, sent, Toast.LENGTH_SHORT).show(); finish() } } ?: Sheet({ finish() }) { Bones(2) } } }
            }
            else if (app.open) Sheet({ finish() }) { Txt(tr("Sign in to your relay first", "เข้า relay ก่อน"), Type.title); Spacer(Modifier.height(16.dp)); Btn(tr("Open Century", "เปิด Century"), Modifier.fillMaxWidth(), Look.Primary) { startActivity(Intent(this@ShareActivity, MainActivity::class.java)); finish() } }
        }
    }
}

@Composable private fun ShareSheet(files: List<Given>, first: String, left: Int, close: (String?) -> Unit) {
    val s = state; val desk = desk; val app = App.me; val act = rememberAct()
    val rooms = s.kept.spaces.mapNotNull { s.kept.details[it.id] }.flatMap { d -> d.shown.filter { it.kind == "chat" }.map { d to it } }
    var kind by rememberSaveable { mutableStateOf("post") }
    var room by rememberSaveable { mutableStateOf(app.vault.shareTo) }
    var who by rememberSaveable { mutableStateOf("") }
    var text by rememberSaveable { mutableStateOf(first) }
    var made by rememberSaveable { mutableStateOf("") }
    var pick by remember { mutableStateOf("") }
    // Kept over a second try, so nothing is uploaded twice.
    val sent = remember { mutableMapOf<String, Attachment>() }
    val at = rooms.firstOrNull { it.second.id == room } ?: rooms.firstOrNull()
    if (at == null) { Sheet({ close(null) }) { if (!s.loaded && !s.offline) Bones(2) else Txt(tr("There is no channel to send to yet.", "ยังไม่มีห้องให้ส่ง"), Type.body) }; return }
    val (d, ch) = at
    val here = remember(s.boards, s.kept.details, d.space.id) { s.everyone().filter { d.space.id in it.spaces } }
    val person = here.firstOrNull { it.id == who }
    val fixed = made.isNotEmpty()
    Sheet({ close(null) }) {
        if (pick == "room") {
            Txt(tr("To which channel", "ส่งไปห้องไหน"), Type.head, modifier = Modifier.padding(8.dp))
            Column(Modifier.heightIn(max = 460.dp).verticalScroll(rememberScrollState())) { rooms.forEach { (sp, c2) -> MenuRow("# " + c2.name, sub = sp.space.name, on = c2.id == ch.id, lead = { Mark(placeMark(sp.space.name)) }) { if (sp.space.id != d.space.id) who = ""; room = c2.id; pick = "" } } }
            return@Sheet
        }
        if (pick == "who") { Txt(tr("To whom", "ส่งให้ใคร"), Type.head, modifier = Modifier.padding(8.dp)); WhoList(d.space.id, who) { who = it?.id.orEmpty(); pick = "" }; return@Sheet }
        Row(Modifier.padding(bottom = 14.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) { Logo(40.dp); Txt(tr("Send to Century", "ส่งเข้า Century"), Type.head) }
        Column(Modifier.weight(1f, false).verticalScroll(rememberScrollState())) {
            if (files.isNotEmpty()) Panel {
                val g = files.first(); val total = files.sumOf { it.size }
                Row(Modifier.padding(16.dp, 12.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                    Box(Modifier.size(48.dp).clip(RoundedCornerShape(8.dp)).background(c.bgInset), Alignment.Center) { Ico(if (g.mime.startsWith("image/")) "image" else "file") }
                    Column(Modifier.weight(1f)) { Txt(g.name, Type.strong, max = 1); Txt(listOf(if (files.size > 1) tr("and ${many(files.size - 1, "more file")}", "และอีก ${files.size - 1} ไฟล์") else "", if (total > 0) size(total) else "").filter { it.isNotEmpty() }.joinToString(" · "), Type.small, c.fgMuted) }
                }
            }
            if (left > 0) Note(tr("${many(left, "file")} can't be sent. A message takes 8 at most.", "ส่งไม่ได้ $left ไฟล์ ข้อความหนึ่งแนบได้ไม่เกิน 8 ไฟล์"), "info", modifier = Modifier.padding(top = 8.dp))
            Head(tr("Send as", "ส่งเป็น"))
            Chips(Modifier.padding(bottom = 12.dp), edge = 0.dp) { listOf("post" to tr("Message", "ข้อความในห้อง"), "card" to tr("New card", "การ์ดใหม่"), "issue" to "Issue").forEach { (k, w) -> Chip(w, kind == k) { if (!fixed) kind = k } } }
            Panel {
                Item("# " + ch.name, d.space.name, { Mark(placeMark(d.space.name)) }, { if (!fixed) pick = "room" }, trail = { Ico("down", 18.dp) })
                Item(person?.let { plainName(it.name) } ?: tr("No agent", "ไม่เจาะจงเอเจนต์"), person?.let { listOf(it.provider, tr("on ${it.device}", "บน ${it.device}")).filter { t -> t.isNotBlank() }.joinToString(" · ") }.orEmpty(), { if (person != null) FaceOf(person.name, tone(person.mood)) else Sq("people") }, { if (!fixed) pick = "who" }, trail = { Ico("down", 18.dp) })
            }
            Spacer(Modifier.height(12.dp))
            if (fixed) { Note(tr("It is made. Only the message is left.", "สร้างแล้ว เหลือแค่ส่งข้อความ"), "check", c.okFg, Modifier.padding(bottom = 8.dp)); Txt(text) }
            else Field(text, { text = it.take(8000) }, if (kind == "post") tr("Write something with it", "พิมพ์ข้อความประกอบ") else tr("The first line is the title", "บรรทัดแรกเป็นชื่อเรื่อง"), lines = 2)
            if (kind != "post" && files.isNotEmpty()) Note(tr("The files go to #${ch.name}, next to a link to it.", "ไฟล์จะอยู่ใน #${ch.name} พร้อมอ้างอิงถึงรายการนี้"), "info", modifier = Modifier.padding(top = 10.dp))
        }
        Spacer(Modifier.height(14.dp))
        val note = app.notice
        if (note != null) Txt(note, Type.small, c.dangerFg, Modifier.padding(bottom = 10.dp))
        Btn(if (person != null) tr("Send to ${plainName(person.name)}", "ส่งให้ ${plainName(person.name)}") else tr("Send to #${ch.name}", "ส่งเข้า #${ch.name}"), Modifier.fillMaxWidth(), Look.Primary, "send", enabled = text.isNotBlank() || kind == "post" && files.isNotEmpty(), busy = act.busy != null) { app.notice = null; act.go {
            app.vault.shareTo = ch.id
            val lines = text.trim().lines(); val long = lines.first().length > 200; val title = lines.first().take(200); val body = if (long) text.trim() else lines.drop(1).joinToString("\n").trim()
            if (kind != "post" && made.isEmpty()) {
                val by = arrayOf("title" to JsonPrimitive(title), "body" to JsonPrimitive(body), "assignee" to JsonPrimitive(person?.name.orEmpty()), "assigneeId" to JsonPrimitive(person?.id.orEmpty()), "author" to JsonPrimitive("You"))
                val home = d.channels.firstOrNull { it.kind == if (kind == "card") "board" else "issues" }?.let { arrayOf("channelId" to JsonPrimitive(it.id)) }.orEmpty()
                val got = if (kind == "card") desk.change(d.space.id, "board", "POST", *by, "stage" to JsonPrimitive("open"), *home) else desk.change(d.space.id, "issues", "POST", *by, "priority" to JsonPrimitive("medium"), "device" to JsonPrimitive(desk.relay.me.name), *home)
                fun word(o: JsonObject?, k: String) = (o?.get(k) as? JsonPrimitive)?.contentOrNull
                val row = (got as? JsonObject)?.let { it[kind] as? JsonObject ?: it }
                made = if (kind == "card") tr("Card: ", "การ์ด: ") + word(row, "id").orEmpty() else "Issue #" + word(row, "number").orEmpty()
            }
            if (kind == "post" || person != null || files.isNotEmpty()) {
                val up = files.map { g -> sent.getOrPut(ch.id + g.uri) { upload(app, desk, d.space.id, ch.id, g) } }
                val words = if (kind == "post") text.trim() else text.trim() + "\n\n" + made
                if (person != null) tell(desk, s, person, d.space.id, ch.id, words, up) else {
                    val room = desk.members(d.space.id, ch.id).flatMap { m -> m.agents.filter { it.inChannel }.map { it.id } }.toSet().takeIf { it.isNotEmpty() }
                    desk.write(d.space.id, ch.id, words, hearers(here, room), files = up).join()
                }
            }
            val waits = desk.state.value.kept.outbox.any { it.channelId == ch.id }
            close(if (waits) tr("It goes when you are back online", "จะส่งเองเมื่อมีเน็ต") else tr("Sent to #${ch.name}", "ส่งเข้า #${ch.name} แล้ว"))
        } }
    }
}
