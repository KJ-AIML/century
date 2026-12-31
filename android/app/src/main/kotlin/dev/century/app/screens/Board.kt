package dev.century.app.screens

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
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
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import dev.century.app.*
import dev.century.app.ui.*
import dev.century.core.*
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.*

@Composable fun Stage(s: String) {
    val color = when (s) { "in_progress" -> c.workFg; "review" -> c.warnFg; "done" -> c.okFg; else -> c.fgMuted }
    Canvas(Modifier.size(16.dp)) {
        val r = 6.5f / 16 * size.width; val pen = 2f / 16 * size.width
        if (s == "done") drawCircle(color, r + pen / 2) else {
            drawCircle(color, r, style = Stroke(pen))
            val turn = when (s) { "in_progress" -> 180f; "review" -> 270f; else -> 0f }
            if (turn > 0) drawArc(color, -90f, turn, true, androidx.compose.ui.geometry.Offset(center.x - r, center.y - r), androidx.compose.ui.geometry.Size(r * 2, r * 2))
        }
    }
}

@Composable fun Board() {
    val s = state; val nav = nav
    val place = nav.place.takeIf { p -> s.kept.spaces.any { it.id == p } }.orEmpty()
    var stage by rememberSaveable { mutableStateOf("in_progress") }
    var making by rememberSaveable { mutableStateOf(false) }
    val all = remember(s.kept.details) { s.cards() }
    val here = all.filter { place.isEmpty() || it.space.space.id == place }
    // The board's own order inside one Space; the newest first when Spaces are mixed.
    val shown = here.filter { it.card.stage == stage }.sortedByDescending { if (place.isEmpty()) it.card.updatedAt.toDouble() else it.card.rank }
    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize()) {
            Top(tr("Board", "บอร์ด")) { SearchBtn() }
            Offline()
            if (s.kept.spaces.size > 1) Chips(Modifier.padding(bottom = 8.dp)) { Chip(tr("All Spaces", "ทุก Space"), place.isEmpty()) { nav.place = "" }; s.kept.spaces.forEach { r -> Chip(r.name, place == r.id) { nav.place = r.id } } }
            Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp)) { for (st in STAGES) {
                val on = st == stage
                Column(Modifier.weight(1f).selectable(on, role = Role.Tab) { stage = st }.padding(top = 6.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    Row(horizontalArrangement = Arrangement.spacedBy(5.dp), verticalAlignment = Alignment.CenterVertically) { Stage(st); Txt("${here.count { it.card.stage == st }}", Type.small, if (on) c.fgDefault else c.fgMuted) }
                    Txt(stageWord(st), Type.tiny, if (on) c.fgDefault else c.fgMuted, Modifier.padding(top = 2.dp, bottom = 8.dp), 1)
                    Box(Modifier.fillMaxWidth().height(2.dp).background(if (on) c.accentFg else androidx.compose.ui.graphics.Color.Transparent))
                }
            } }
            Box(Modifier.fillMaxWidth().height(1.dp).background(c.borderSubtle))
            if (shown.isEmpty()) { if (!s.loaded && all.isEmpty() && !s.offline) Bones() else Empty("board", tr("No cards here", "ไม่มีการ์ดในช่องนี้"), tr("Cards that agents or people move to ${stageWord(stage)} appear here.", "การ์ดที่ย้ายมา ${stageWord(stage)} จะขึ้นที่นี่")) }
            else LazyColumn(Modifier.weight(1f), contentPadding = PaddingValues(16.dp, 14.dp, 16.dp, 88.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                items(shown, { it.space.space.id + it.card.id }) { w -> CardBox(w, place.isEmpty()) { nav.open(Go.Card(w.space.space.id, w.card.id)) } }
            }
        }
        if (s.kept.spaces.isNotEmpty()) Row(Modifier.align(Alignment.BottomEnd).padding(16.dp).clip(RoundedCornerShape(18.dp)).background(c.accent).clickable(role = Role.Button) { making = true }.heightIn(min = 56.dp).padding(horizontal = 20.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) { Ico("plus", 20.dp, c.onAccent); Txt(tr("New card", "การ์ดใหม่"), Type.strong, c.onAccent) }
    }
    if (making) NewCard(place.ifEmpty { s.kept.spaces.first().id }) { making = false }
}

@Composable private fun CardBox(w: Work, named: Boolean, onClick: () -> Unit) {
    val s = state; val k = w.card
    val ask = s.needs.firstOrNull { it.agentId.isNotEmpty() && it.agentId == k.assigneeId && k.stage != "done" && it.spec.kind != "run" && it.spec.cards == null }
    Panel(Modifier.clip(RoundedCornerShape(16.dp)).clickable(role = Role.Button, onClick = onClick), true) {
        Row { Txt(if (named) w.space.space.name else "", Type.small, c.fgMuted, Modifier.weight(1f), 1); Txt(ago(k.updatedAt), Type.small, c.fgMuted) }
        Txt(k.title, Type.strong, max = 3, modifier = Modifier.padding(vertical = 3.dp))
        val text = k.result.ifBlank { k.body }.replace(Regex("[#*`>_]+"), "").trim()
        if (text.isNotEmpty()) Txt(text, Type.small, c.fgMuted, max = 2)
        if (ask != null) Row(Modifier.padding(top = 4.dp), Arrangement.spacedBy(6.dp), Alignment.CenterVertically) { Ico("ask", 15.dp, c.warnFg); Txt(tr("Needs you: ", "รอคุณ: ") + needTitle(ask), Type.small, c.warnFg, max = 1) }
        Row(Modifier.padding(top = 10.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
            if (k.assignee.isBlank()) Txt(tr("Nobody yet", "ยังไม่มีคนทำ"), Type.small, c.fgMuted, Modifier.weight(1f)) else { FaceOf(k.assignee, size = 24.dp); Txt(plainName(k.assignee), Type.small, modifier = Modifier.weight(1f), max = 1) }
            if (k.review == "changes") Tag(tr("Changes asked", "ขอให้แก้"), c.warnFg, c.warnBg)
            if (k.notes > 0) { Ico("chat", 15.dp, c.fgMuted); Txt("${k.notes}", Type.small, c.fgMuted) }
        }
    }
}

@Serializable data class Event(val id: String = "", val kind: String = "", val body: String = "", val verdict: String = "", val author: String = "", val authorId: String = "", val device: String = "", val createdAt: Long = 0, val links: List<Linked> = emptyList(), val data: JsonObject? = null, val from: String = "", val to: String = "")
@Serializable data class Linked(val url: String = "", val path: String = "", val label: String = "")

@Composable fun CardPage(space: String, id: String) {
    val s = state; val desk = desk; val nav = nav; val act = rememberAct()
    val d = s.kept.details[space]; val now = d?.boardCards?.firstOrNull { it.id == id }
    var menu by remember { mutableStateOf("") }
    var words by rememberSaveable { mutableStateOf("") }
    var turn by remember { mutableIntStateOf(0) }
    val story by produceState<List<Event>?>(null, id, turn, now?.updatedAt, now?.notes) {
        value = try { val a = desk.relay.send(space, "board/$id/activity", "GET").jsonObject; json.decodeFromJsonElement<List<Event>>(a["activity"] ?: a["items"] ?: JsonArray(emptyList())) } catch (_: RelayError) { value ?: emptyList() } catch (_: IllegalArgumentException) { emptyList() }
    }
    if (now == null) { Column { Top(tr("Card", "การ์ด"), "", { nav.back() }); Empty("card", tr("This card is gone", "ไม่มีการ์ดนี้แล้ว"), tr("It was deleted, or its Space left this relay.", "ถูกลบ หรือ Space ออกจาก relay นี้แล้ว")) }; return }
    val by = desk.relay.me.name
    val me = arrayOf<Pair<String, JsonElement>>("by" to JsonPrimitive("You"), "device" to JsonPrimitive(by))
    fun change(name: String, vararg f: Pair<String, JsonElement>) = act.go(name) { desk.change(space, "board/$id", "PATCH", *f, *me) }
    suspend fun write(kind: String, text: String, verdict: String) { desk.change(space, "board/$id/activity", "POST", "kind" to JsonPrimitive(kind), "body" to JsonPrimitive(text), "verdict" to JsonPrimitive(verdict), "author" to JsonPrimitive("You"), "device" to JsonPrimitive(by)); turn++ }
    Column(Modifier.fillMaxSize()) {
        Top(tr("Card", "การ์ด"), (d.space.name) + " · " + stageWord(now.stage), { nav.back() }) { IconBtn("dots", tr("Card menu", "เมนูการ์ด")) { menu = "menu" } }
        Offline()
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(16.dp, 4.dp, 16.dp, 24.dp)) {
            Row(Modifier.clip(RoundedCornerShape(8.dp)).clickable(onClickLabel = tr("Move", "ย้าย")) { menu = "stage" }.heightIn(min = 40.dp).padding(end = 8.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) { Stage(now.stage); Txt(stageWord(now.stage), Type.label); Ico("down", 16.dp) }
            Txt(now.title, Type.title)
            Row(Modifier.padding(top = 6.dp).clip(RoundedCornerShape(8.dp)).clickable(onClickLabel = tr("Assign", "มอบงาน")) { menu = "who" }.heightIn(min = 44.dp).padding(end = 8.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                if (now.assignee.isBlank()) Txt(tr("Nobody yet", "ยังไม่มีคนทำ"), Type.body, c.fgMuted) else { FaceOf(now.assignee, size = 24.dp); Txt(plainName(now.assignee)) }
                Ico("down", 16.dp)
            }
            if (now.result.isNotBlank()) { Head(tr("Result", "ผลลัพธ์")); Rich(now.result) }
            if (now.body.isNotBlank()) { Head(tr("What to do", "สิ่งที่ต้องทำ")); Rich(now.body) }
            Head(tr("History", "ประวัติ"))
            val list = story
            if (list == null) Txt(tr("Reading", "กำลังอ่าน"), Type.small, c.fgMuted) else if (list.isEmpty()) Txt(tr("Nothing written yet", "ยังไม่มีบันทึก"), Type.small, c.fgMuted)
            else list.asReversed().forEach { e -> Happened(e) }
        }
        Foot {
            val shape = RoundedCornerShape(14.dp)
            Row(Modifier.clip(shape), verticalAlignment = Alignment.CenterVertically) { Field(words, { words = it.take(8000) }, if (now.stage == "review") tr("Comment, or what to change", "ความเห็น หรือสิ่งที่ต้องแก้") else tr("Write a comment", "เขียนความเห็น"),
                end = { IconBtn("send", tr("Send comment", "ส่งความเห็น"), enabled = words.isNotBlank() && act.busy == null) { act.go("note") { write("comment", words.trim(), ""); words = "" } } }) }
            if (now.stage == "review") Acts {
                Btn(tr("Ask for changes", "ขอให้แก้"), Modifier.weight(1f), icon = "pencil", enabled = words.isNotBlank() && act.busy == null, busy = act.busy == "changes") { act.go("changes") { write("review", words.trim(), "changes"); words = ""; desk.change(space, "board/$id", "PATCH", "stage" to JsonPrimitive("in_progress"), *me) } }
                Btn(tr("Approve", "ให้ผ่าน"), Modifier.weight(1f), Look.Go, "check", busy = act.busy == "ok", enabled = act.busy == null || act.busy == "ok") { act.go("ok") { write("review", words.trim(), "approved"); words = ""; desk.change(space, "board/$id", "PATCH", "stage" to JsonPrimitive("done"), *me) } }
            }
        }
    }
    if (menu == "stage") Sheet({ menu = "" }) { Txt(tr("Move to", "ย้ายไป"), Type.head, modifier = Modifier.padding(8.dp, 0.dp, 8.dp, 8.dp)); STAGES.forEach { st -> MenuRow(stageWord(st), on = st == now.stage, lead = { Stage(st) }) { menu = ""; if (st != now.stage) change("move", "stage" to JsonPrimitive(st), "fromStage" to JsonPrimitive(now.stage)) } } }
    if (menu == "who") Sheet({ menu = "" }) { Txt(tr("Who does it", "ใครทำ"), Type.head, modifier = Modifier.padding(8.dp, 0.dp, 8.dp, 8.dp)); WhoList(space, now.assigneeId) { w -> menu = ""; change("assign", "assignee" to JsonPrimitive(w?.name.orEmpty()), "assigneeId" to JsonPrimitive(w?.id.orEmpty()), "fromAssigneeId" to JsonPrimitive(now.assigneeId)) } }
    if (menu == "menu") Sheet({ menu = "" }) {
        val talk = d.channels.firstOrNull { it.id == now.channelId && it.kind == "chat" }
        MenuRow(tr("Move to another stage", "ย้ายช่อง"), "arrow") { menu = "stage" }
        MenuRow(tr("Give it to someone", "มอบงาน"), "people") { menu = "who" }
        if (talk != null) MenuRow(tr("Open #${talk.name}", "เปิด #${talk.name}"), "chat") { menu = ""; nav.open(Go.Channel(space, talk.id)) }
        MenuRow(tr("Delete the card", "ลบการ์ด"), "trash", c.dangerFg) { menu = "delete" }
    }
    if (menu == "delete") Sheet({ menu = "" }) {
        Txt(tr("Delete this card?", "ลบการ์ดนี้ไหม"), Type.head); Txt(tr("It goes away for everyone in ${d.space.name}, with its history.", "การ์ดและประวัติจะหายไปสำหรับทุกคนใน ${d.space.name}"), color = c.fgSoft, modifier = Modifier.padding(top = 4.dp, bottom = 16.dp))
        Acts { Btn(tr("Keep it", "เก็บไว้"), Modifier.weight(1f)) { menu = "" }; Btn(tr("Delete", "ลบ"), Modifier.weight(1f), Look.No, "trash", busy = act.busy != null) { act.go { desk.change(space, "board/$id", "DELETE"); menu = ""; nav.back() } } }
    }
}

@Composable private fun Happened(e: Event) = Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), Arrangement.spacedBy(12.dp)) {
    fun field(k: String) = (e.data?.get(k) as? JsonPrimitive)?.contentOrNull
    val from = field("from") ?: e.from; val to = field("to") ?: e.to
    if (e.authorId.isNotBlank()) FaceOf(e.author, size = 24.dp) else if (isMe(e.author)) Me(24.dp) else Mark(mark(e.author), size = 24.dp)
    Column(Modifier.weight(1f), Arrangement.spacedBy(3.dp)) {
        val what = when (e.kind) { "move" -> tr("moved it to ${stageWord(to)}", "ย้ายไป ${stageWord(to)}"); "assign" -> if (to.isBlank()) tr("took ${plainName(from)} off", "เอา ${plainName(from)} ออก") else tr("gave it to ${plainName(to)}", "มอบให้ ${plainName(to)}")
            "review" -> if (e.verdict == "approved") tr("approved", "ให้ผ่าน") else tr("asked for changes", "ขอให้แก้"); "evidence" -> tr("added evidence", "เพิ่มหลักฐาน"); "source" -> tr("added a source", "เพิ่มแหล่งที่มา"); else -> "" }
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) { Txt((author(e.author) + " " + what).trim(), Type.small, c.fgSoft, Modifier.weight(1f)); Txt(ago(e.createdAt), Type.small, c.fgMuted) }
        if (e.body.isNotBlank()) Rich(e.body)
        e.links.forEach { l -> if (l.url.isNotEmpty()) Rich(l.url) else if (l.path.isNotEmpty()) Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) { Ico("file", 15.dp); Txt(l.label.ifBlank { l.path }, Type.code) } }
    }
}

@Composable fun WhoList(space: String, chosen: String, nobody: Boolean = true, pick: (Who?) -> Unit) {
    val list = state.everyone().filter { space in it.spaces }
    Column(Modifier.heightIn(max = 420.dp).verticalScroll(rememberScrollState())) {
        list.forEach { w -> MenuRow(plainName(w.name), on = w.id == chosen, sub = listOf(moodWord(w.mood), tr("on ${w.device}", "บน ${w.device}")).joinToString(" · "), lead = { FaceOf(w.name, tone(w.mood)) }) { pick(w) } }
        if (nobody) MenuRow(tr("Nobody", "ไม่มีใคร"), "user", on = chosen.isEmpty()) { pick(null) }
    }
}

@Composable private fun NewCard(first: String, close: () -> Unit) {
    val s = state; val desk = desk; val nav = nav; val act = rememberAct()
    var text by rememberSaveable { mutableStateOf("") }
    var space by rememberSaveable { mutableStateOf(first) }
    var who by rememberSaveable { mutableStateOf("") }
    var now by rememberSaveable { mutableStateOf(true) }
    // A card that was made while its agent could not be told: the next try only tells.
    var made by rememberSaveable { mutableStateOf("") }
    val here = s.everyone().filter { space in it.spaces }
    val person = here.firstOrNull { it.id == who }
    Sheet(close) {
        Txt(tr("New work", "สั่งงานใหม่"), Type.title, modifier = Modifier.padding(bottom = 12.dp))
        Column(Modifier.weight(1f, false).verticalScroll(rememberScrollState())) {
            // The card is made as it says here, so from then on it stays so.
            if (made.isNotEmpty()) { Note(tr("The card is made. Only the message to ${plainName(person?.name.orEmpty())} is left.", "สร้างการ์ดแล้ว เหลือแค่ส่งข้อความถึง ${plainName(person?.name.orEmpty())}"), "check", c.okFg, Modifier.padding(bottom = 10.dp)); Txt(text) }
            else {
            Field(text, { text = it.take(8000) }, tr("What should be done?", "อยากให้ทำอะไร"), lines = 4)
            if (s.kept.spaces.size > 1) { Head("Space"); Chips(edge = 0.dp) { s.kept.spaces.forEach { r -> Chip(r.name, r.id == space) { space = r.id; who = "" } } } }
            Head(tr("Who does it", "ใครทำ"))
            Chips(edge = 0.dp) { Chip(tr("Later", "ไว้ก่อน"), person == null) { who = "" }; here.forEach { w -> Chip(plainName(w.name) + " · " + moodWord(w.mood), w.id == who, lead = { FaceOf(w.name, size = 24.dp) }) { who = w.id } } }
            if (person != null) Row(Modifier.fillMaxWidth().padding(top = 10.dp).clickable(role = Role.Switch) { now = !now }.heightIn(min = 56.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) { Sq("play"); Column(Modifier.weight(1f)) { Txt(tr("Start now", "เริ่มทำทันที"), Type.strong); Txt(tr("${plainName(person.name)} is told in a channel", "บอก ${plainName(person.name)} ในห้องให้เลย"), Type.small, c.fgMuted) }; Switch(now) }
            }
        }
        Spacer(Modifier.height(12.dp))
        Btn(if (person != null && now) tr("Give to ${plainName(person.name)}", "สั่งงาน ${plainName(person.name)}") else tr("Make the card", "สร้างการ์ด"), Modifier.fillMaxWidth(), Look.Primary, "send", enabled = text.isNotBlank(), busy = act.busy != null) { act.go {
            val lines = text.trim().lines(); val title = lines.first().take(200); val body = (if (lines.first().length > 200) text.trim() else lines.drop(1).joinToString("\n")).trim()
            val d = s.kept.details[space]
            if (made.isEmpty()) { val got = desk.change(space, "board", "POST", "title" to JsonPrimitive(title), "body" to JsonPrimitive(body), "stage" to JsonPrimitive("open"), "assignee" to JsonPrimitive(person?.name.orEmpty()), "assigneeId" to JsonPrimitive(person?.id.orEmpty()), "author" to JsonPrimitive("You"),
                *listOfNotNull(d?.channels?.firstOrNull { it.kind == "board" }?.let { "channelId" to JsonPrimitive(it.id) }).toTypedArray())
            made = ((got as? JsonObject)?.get("card") as? JsonObject)?.get("id")?.jsonPrimitive?.content.orEmpty() }
            val room = person?.let { s.roomsOf(listOf(space), it.id).firstOrNull() }
            if (person != null && now && room == null) throw OrderError(tr("The card is made, but this Space has no channel to tell ${plainName(person.name)} in.", "สร้างการ์ดแล้ว แต่ Space นี้ไม่มีห้องให้ส่งถึง ${plainName(person.name)}"))
            if (person != null && now && room != null) tell(desk, s, person, space, room.second.id, text.trim() + if (made.isNotEmpty()) "\n\n" + tr("Card: ", "การ์ด: ") + made else "")
            val id = made; close(); if (id.isNotEmpty()) nav.open(Go.Card(space, id))
        } }
    }
}
