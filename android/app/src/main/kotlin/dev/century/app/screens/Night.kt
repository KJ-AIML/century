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
import androidx.compose.foundation.Canvas
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import java.time.LocalDate
import java.util.TimeZone

/** `spaceId` empty: a card that only lives on its computer. */
private data class NightRow(val id: String, val title: String, val card: Card?, val row: NightCard?)

private fun why(note: String) = when (note) {
    "hold" -> tr("Waiting: this agent is on hold", "รอก่อน เอเจนต์ตัวนี้พักอยู่"); "offline" -> tr("Waiting: the Space can't be read now", "รอก่อน ตอนนี้อ่านบอร์ดของ Space ไม่ได้"); "taken" -> tr("Somebody else is on it", "มีคนอื่นทำอยู่แล้ว")
    "finished" -> tr("Finished on the board already", "บนบอร์ดทำเสร็จแล้ว"); "gone" -> tr("No longer on the board", "ไม่อยู่บนบอร์ดแล้ว"); "channel" -> tr("Its agent is in no channel of the Space", "เอเจนต์ไม่ได้อยู่ในห้องของ Space")
    "start" -> tr("Couldn't start its agent. Untick and tick again to retry", "เปิดเอเจนต์ไม่ได้ เอาติ๊กออกแล้วติ๊กใหม่เพื่อลองอีกครั้ง"); else -> tr("Waiting: its plan is at the part you keep", "รอก่อน โควตาเหลือเท่าที่กันไว้แล้ว") }
/** What became of one card in a shift. */
private fun outcome(k: NightCard, running: Boolean) = when { k.state == "done" -> tr("Answered ${clock(k.doneAt)}", "ตอบแล้ว ${clock(k.doneAt)}"); k.state == "held" -> why(k.note)
    k.state != "sent" -> if (running) tr("Next in line", "รอคิว") else tr("Not started", "ยังไม่ได้เริ่ม"); running -> tr("Working since ${clock(k.sentAt)}", "ทำอยู่ตั้งแต่ ${clock(k.sentAt)}"); else -> tr("No answer by the end", "หมดกะแล้วยังไม่ตอบ") }

private fun last(b: Computer, project: String) = b.night.shifts.firstOrNull { it.workspaceId == project }?.takeIf { it.state != "running" && it.lastUntil > 0 }?.let { sh -> sh to b.night.cards.filter { it.workspaceId == project && (it.sentAt >= sh.lastFrom || it.state == "held") } }?.takeIf { it.second.isNotEmpty() }

private val DAYS = listOf("Su" to "อา", "Mo" to "จ", "Tu" to "อ", "We" to "พ", "Th" to "พฤ", "Fr" to "ศ", "Sa" to "ส")
private fun daysWord(d: Int) = when (d) { 127 -> tr("Every day", "ทุกวัน"); 62 -> tr("Weekdays", "จันทร์ถึงศุกร์"); else -> DAYS.filterIndexed { i, _ -> d shr i and 1 == 1 }.joinToString(" ") { tr(it.first, it.second) } }

@Composable fun NightPage(computer: String, project: String) {
    val s = state; val desk = desk; val nav = nav; val act = rememberAct()
    val spots = spots(s)
    var at by rememberSaveable { mutableStateOf("$computer/$project") }
    // The project whose shift is on or planned comes first.
    val spot = spots.firstOrNull { it.key == at } ?: spots.firstOrNull { p -> s.boards[p.computer]?.night?.shifts.orEmpty().any { it.workspaceId == p.place.workspaceId && it.state in listOf("running", "planned") } } ?: spots.firstOrNull { p -> s.boards[p.computer]?.let { last(it, p.place.workspaceId) } != null } ?: spots.firstOrNull()
    if (spot == null) { Column { Top(tr("Night shift", "กะกลางคืน"), "", { nav.back() }); NoComputer() }; return }
    val b = s.boards.getValue(spot.computer); val ws = spot.place.workspaceId
    val sh = b.night.shifts.firstOrNull { it.workspaceId == ws } ?: Shift(ws, 30.0, 0.0, 23 * 60, 7 * 60)
    val running = sh.state == "running"; val planned = sh.state == "planned"
    val agents = b.agents.filter { it.workspaceId == ws }
    val rows = remember(s.kept.details, b.night, ws) {
        val mine = b.night.cards.filter { it.workspaceId == ws }.associateBy { it.taskId }
        val space = s.kept.details[spot.place.spaceId]?.boardCards.orEmpty().filter { it.stage == "open" || it.stage == "in_progress" }.sortedByDescending { it.rank }.map { NightRow(it.id, it.title, it, mine[it.id]) }
        space + mine.values.filter { m -> space.none { it.id == m.taskId } && (m.spaceId.isEmpty() || running) }.map { NightRow(it.taskId, it.title, null, it) }
    }
    fun ticked(r: NightRow) = r.row?.picked.on && (running || r.row?.state != "done")
    var sheet by remember { mutableStateOf("") }
    var routine by remember { mutableStateOf<Routine?>(null) }
    val w = "workspaceId" to JsonPrimitive(ws)
    fun rule(vararg f: Pair<String, JsonElement>) = act.go("rule") { desk.order(spot.computer, "night.shift", w, *f); desk.board(spot.computer) }
    fun put(r: NightRow, agent: String, on: Boolean) = act.go(r.id) {
        val local = r.card == null && r.row?.spaceId.isNullOrEmpty()
        desk.order(spot.computer, "night.card", w, "taskId" to JsonPrimitive(r.id), "sessionId" to JsonPrimitive(agent), "picked" to JsonPrimitive(on), "spaceId" to if (local) null else JsonPrimitive(spot.place.localId), "title" to if (local) null else JsonPrimitive(r.title.take(200)), "rank" to r.card?.rank?.let(::JsonPrimitive))
        desk.board(spot.computer)
    }
    fun shift(action: String) = act.go(action) { desk.order(spot.computer, "night.go", w, "action" to JsonPrimitive(action)); desk.board(spot.computer) }
    val picked = rows.count(::ticked)
    Column(Modifier.fillMaxSize()) {
        Top(tr("Night shift", "กะกลางคืน"), tr("${spot.place.name} · runs on ${spot.name}", "${spot.place.name} · รันบน ${spot.name}"), { nav.back() }) { IconBtn("dots", tr("Shift menu", "เมนูกะ")) { sheet = "menu" } }
        Offline()
        if (spots.size > 1) Chips(Modifier.padding(bottom = 8.dp)) { spots.forEach { p -> Chip(p.place.name + if (spots.count { it.place.spaceId == p.place.spaceId } > 1) " · ${p.name}" else "", p.key == spot.key) { at = p.key } } }
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(16.dp, 0.dp, 16.dp, 24.dp)) {
            last(b, ws)?.let { (l, cards) -> Panel(Modifier.padding(bottom = 12.dp)) { Item(tr("Last shift: ${cards.count { it.state == "done" }} of ${cards.size} done", "กะที่แล้ว เสร็จ ${cards.count { it.state == "done" }} จาก ${cards.size} งาน"), ago(l.lastUntil), { Sq("sun") }, { nav.open(Go.Morning(spot.computer, ws)) }) } }
            Panel { Row(Modifier.fillMaxWidth().padding(16.dp, 12.dp), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f).clip(RoundedCornerShape(10.dp)).clickable(onClickLabel = tr("Change", "แก้"), role = Role.Button) { sheet = "startMin" }.padding(4.dp)) { Txt(tr("Starts", "เริ่ม"), Type.small, c.fgMuted); Txt(clockMin(sh.startMin), Type.title) }
                Ico("arrow"); Column(Modifier.weight(1f).clip(RoundedCornerShape(10.dp)).clickable(onClickLabel = tr("Change", "แก้"), role = Role.Button) { sheet = "endMin" }.padding(4.dp), horizontalAlignment = Alignment.End) { Txt(tr("Ends", "จบ"), Type.small, c.fgMuted); Txt(clockMin(sh.endMin), Type.title) }
            } }
            Head(if (running) tr("Tonight's work", "งานกะนี้") else tr("Work for tonight", "งานคืนนี้")) { Txt(tr("$picked of ${rows.size} chosen", "เลือก $picked จาก ${rows.size}"), Type.small, c.fgMuted) }
            if (rows.isEmpty()) Panel { Item(tr("No open cards in ${spot.place.name}", "${spot.place.name} ไม่มีการ์ดที่รอทำ"), tr("Make one on the board first", "สร้างการ์ดในบอร์ดก่อน"), { Sq("board") }, { nav.go(Tab.Board); nav.place = spot.place.spaceId }, wrap = true) }
            else Panel { rows.forEach { r ->
                val who = agents.firstOrNull { it.id == (r.row?.sessionId ?: r.card?.assigneeId) }
                val fixed = running && r.row != null && r.row.state in listOf("sent", "done"); val on = ticked(r)
                val sub = when { running && on -> (who?.let { plainName(it.name) + " · " } ?: "") + outcome(r.row!!, true); who != null -> plainName(who.name); r.card?.assignee?.isNotBlank() == true -> tr("${plainName(r.card.assignee)} is on another computer", "${plainName(r.card.assignee)} อยู่คอมเครื่องอื่น"); else -> tr("No agent chosen yet", "ยังไม่ได้เลือกเอเจนต์") }
                Item(r.title, sub, { Radio(on, true) }, { when { fixed -> if (r.card != null) nav.open(Go.Card(spot.place.spaceId, r.id)); who == null -> sheet = "who:${r.id}"; act.busy == null -> put(r, who.id, !on) } }, wrap = true,
                    trail = { if (!fixed) Box(Modifier.size(48.dp).clip(RoundedCornerShape(12.dp)).clickable(onClickLabel = tr("Choose an agent", "เลือกเอเจนต์"), role = Role.Button) { sheet = "who:${r.id}" }, Alignment.Center) { if (who != null) FaceOf(who.name, size = 30.dp) else Ico("plus") } else if (who != null) FaceOf(who.name, size = 30.dp) })
            } }
            Head(tr("Rules", "กติกา"))
            Panel {
                Item(tr("Stop when the plan is down to", "หยุดเมื่อโควตาเหลือ"), "", { Sq("chart") }, { sheet = "keep" }, trail = { Txt("${sh.keep.toInt()}%", Type.strong) }, wrap = true)
                Item(tr("Most to spend per API key agent", "ค่า API สูงสุดต่อเอเจนต์"), "", { Sq("activity") }, { sheet = "usd" }, trail = { Txt(if (sh.usd > 0) "$" + sh.usd.toInt() else tr("No limit", "ไม่จำกัด"), Type.strong) }, wrap = true)
                Item(tr("Questions", "คำถาม"), tr("Kept for the end", "เก็บไว้ถามตอนเช้า"), { Sq("ask") }); Item(tr("Merging into main", "Merge เข้า main"), tr("Agents are told not to", "สั่งเอเจนต์ไว้ว่าห้ามทำ"), { Sq("branch") })
                Item(tr("Every night", "ทุกคืน"), tr("Plans the next shift by itself", "วางกะคืนถัดไปให้เอง"), { Sq("refresh") }, { rule("nightly" to JsonPrimitive(!sh.nightly.on)) }, trail = { Switch(sh.nightly.on) })
            }
            val routines = b.night.routines.filter { it.workspaceId == ws }
            Head(tr("Routines", "งานประจำ")) { if (agents.isNotEmpty()) IconBtn("plus", tr("New routine", "เพิ่มงานประจำ")) { routine = Routine("") } }
            if (routines.isEmpty()) Txt(tr("Work an agent does by itself at a set time.", "งานที่เอเจนต์ทำเองตามเวลาที่ตั้งไว้"), Type.small, c.fgMuted)
            else Panel { routines.forEach { r -> val who = b.agents.firstOrNull { it.id == r.sessionId }; Item(r.title, listOfNotNull(who?.let { plainName(it.name) }, daysWord((r.days as? JsonPrimitive)?.intOrNull ?: 0) + " " + clockMin(r.atMin)).joinToString(" · "), { if (who != null) FaceOf(who.name) else Sq("clock") }, { routine = r },
                trail = { Box(Modifier.clip(RoundedCornerShape(16.dp)).clickable(role = Role.Switch, onClickLabel = tr("Turn on or off", "เปิดหรือปิด")) { act.go("routine") { desk.order(spot.computer, "routine.enable", "routineId" to JsonPrimitive(r.id), "enabled" to JsonPrimitive(!r.enabled.on)); desk.board(spot.computer) } }) { Switch(r.enabled.on) } }) } }
        }
        Foot {
            if (running) Btn(tr("End the shift now", "จบกะตอนนี้"), Modifier.fillMaxWidth(), Look.No, "stop", busy = act.busy == "stop") { sheet = "stop" }
            else if (planned) { Note(tr("Starts by itself ${ago2(sh.startsAt)}. ${spot.name} has to stay on.", "จะเริ่มเอง ${ago2(sh.startsAt)} ต้องเปิด ${spot.name} ไว้"), "moon", c.okFg); Btn(tr("Cancel tonight", "ยกเลิกคืนนี้"), Modifier.fillMaxWidth(), busy = act.busy == "stop") { shift("stop") } }
            else Btn(tr("Start tonight ${clockMin(sh.startMin)}", "เริ่มคืนนี้ ${clockMin(sh.startMin)}"), Modifier.fillMaxWidth(), Look.Primary, "moon", enabled = rows.any { ticked(it) && it.row?.state != "done" }, busy = act.busy == "plan") { shift("plan") }
        }
    }
    routine?.let { r -> RoutineSheet(spot, agents, r) { routine = null } }
    when {
        sheet == "startMin" || sheet == "endMin" -> Sheet({ sheet = "" }) { val key = sheet; var m by remember { mutableIntStateOf(if (key == "startMin") sh.startMin else sh.endMin) }
            Txt(if (key == "startMin") tr("Starts", "เริ่มกะ") else tr("Ends", "จบกะ"), Type.title); Time(m) { m = it }; Btn(tr("Use this time", "ใช้เวลานี้"), Modifier.fillMaxWidth(), Look.Primary, "check") { sheet = ""; rule(key to JsonPrimitive(m)) } }
        sheet == "keep" -> Sheet({ sheet = "" }) { Txt(tr("Stop when the plan is down to", "หยุดเมื่อโควตาเหลือ"), Type.title); for (n in listOf(10, 20, 30, 40, 50)) MenuRow("$n%", on = sh.keep.toInt() == n) { sheet = ""; rule("keep" to JsonPrimitive(n)) } }
        sheet == "usd" -> Sheet({ sheet = "" }) { Txt(tr("Most to spend per API key agent", "ค่า API สูงสุดต่อเอเจนต์"), Type.title); for (n in listOf(0, 1, 3, 5, 10, 20)) MenuRow(if (n == 0) tr("No limit", "ไม่จำกัด") else "$$n", on = sh.usd.toInt() == n) { sheet = ""; rule("usd" to JsonPrimitive(n)) } }
        sheet == "menu" -> Sheet({ sheet = "" }) {
            if (!running) MenuRow(tr("Start the shift now", "เริ่มกะเดี๋ยวนี้"), "play") { sheet = "now" }
            if (last(b, ws) != null) MenuRow(tr("What the last shift did", "กะที่แล้วทำอะไรไปบ้าง"), "sun") { sheet = ""; nav.open(Go.Morning(spot.computer, ws)) }
            MenuRow(tr("Plans and costs", "โควตาและค่าใช้จ่าย"), "chart") { sheet = ""; nav.open(Go.Quotas) }
        }
        sheet == "now" -> Sheet({ sheet = "" }) { Txt(tr("Start the shift now?", "เริ่มกะเดี๋ยวนี้ไหม"), Type.head); Txt(tr("${many(picked, "card")} go to their agents on ${spot.name} until ${clockMin(sh.endMin)}.", "$picked การ์ดจะไปถึงเอเจนต์บน ${spot.name} และทำจนถึง ${clockMin(sh.endMin)}"), color = c.fgSoft, modifier = Modifier.padding(top = 4.dp, bottom = 16.dp)); Acts { Btn(tr("Not now", "ไว้ก่อน"), Modifier.weight(1f)) { sheet = "" }; Btn(tr("Start", "เริ่ม"), Modifier.weight(1f), Look.Primary, "play") { sheet = ""; shift("now") } } }
        sheet == "stop" -> Sheet({ sheet = "" }) { Txt(tr("End the shift now?", "จบกะตอนนี้ไหม"), Type.head); Txt(tr("No new cards are handed out. What an agent is doing now goes on.", "จะไม่แจกการ์ดใบใหม่ งานที่เอเจนต์ทำอยู่ยังทำต่อ"), color = c.fgSoft, modifier = Modifier.padding(top = 4.dp, bottom = 16.dp)); Acts { Btn(tr("Go on", "ทำต่อ"), Modifier.weight(1f)) { sheet = "" }; Btn(tr("End it", "จบกะ"), Modifier.weight(1f), Look.No, "stop") { sheet = ""; shift("stop") } } }
        sheet.startsWith("who:") -> Sheet({ sheet = "" }) { val r = rows.firstOrNull { it.id == sheet.removePrefix("who:") }
            Txt(tr("Who does it tonight", "คืนนี้ให้ใครทำ"), Type.title, modifier = Modifier.padding(bottom = 8.dp))
            if (agents.isEmpty()) { Note(tr("No agent of ${spot.place.name} is on ${spot.name} yet.", "ยังไม่มีเอเจนต์ของ ${spot.place.name} บน ${spot.name}")); Spacer(Modifier.height(12.dp)); Btn(tr("Start an agent", "เริ่มเอเจนต์"), Modifier.fillMaxWidth(), icon = "play") { sheet = ""; nav.open(Go.New(spot.place.spaceId)) } }
            Column(Modifier.verticalScroll(rememberScrollState())) { agents.forEach { x -> MenuRow(plainName(x.name), on = x.id == r?.row?.sessionId, sub = x.provider + " · " + moodWord(mood(x.status)), lead = { FaceOf(x.name, tone(mood(x.status))) }) { sheet = ""; if (r != null) put(r, x.id, true) } } } }
    }
}
private fun ago2(at: Long) = if (at <= 0) "" else if (LocalDate.now() == java.time.Instant.ofEpochMilli(at).atZone(java.time.ZoneId.systemDefault()).toLocalDate()) tr("today at ${clock(at)}", "วันนี้ ${clock(at)}") else tr("${date(at)} at ${clock(at)}", "${date(at)} ${clock(at)}")

/** Hours and minutes with large steps, for a thumb. */
@Composable private fun Time(min: Int, set: (Int) -> Unit) = Row(Modifier.fillMaxWidth().padding(vertical = 14.dp), Arrangement.spacedBy(12.dp, Alignment.CenterHorizontally), Alignment.CenterVertically) {
    @Composable fun part(text: String, step: Int, up: String, down: String) = Column(horizontalAlignment = Alignment.CenterHorizontally) { IconBtn("up", up) { set((min + step) % 1440) }; Txt(text, Type.title); IconBtn("down", down) { set((min - step + 1440) % 1440) } }
    part("%02d".format(min / 60), 60, tr("One hour later", "เพิ่มหนึ่งชั่วโมง"), tr("One hour earlier", "ลดหนึ่งชั่วโมง")); Txt(":", Type.title); part("%02d".format(min % 60), 5, tr("Five minutes later", "เพิ่มห้านาที"), tr("Five minutes earlier", "ลดห้านาที"))
}

@Composable private fun RoutineSheet(spot: Spot, agents: List<Agent>, r: Routine, close: () -> Unit) {
    val desk = desk; val act = rememberAct()
    var title by remember { mutableStateOf(r.title) }; var body by remember { mutableStateOf(r.body) }; var who by remember { mutableStateOf(r.sessionId.ifEmpty { agents.firstOrNull()?.id.orEmpty() }) }
    var days by remember { mutableIntStateOf((r.days as? JsonPrimitive)?.intOrNull ?: 62) }; var at by remember { mutableIntStateOf(if (r.id.isEmpty()) 9 * 60 else r.atMin) }; var only by remember { mutableStateOf(r.onlyNew.on) }; var sure by remember { mutableStateOf(false) }
    fun go(name: String, op: String, vararg f: Pair<String, JsonElement?>) = act.go(name) { desk.order(spot.computer, op, "routineId" to r.id.ifEmpty { null }?.let(::JsonPrimitive), *f); desk.board(spot.computer); close() }
    Sheet(close) {
        Txt(if (r.id.isEmpty()) tr("New routine", "งานประจำใหม่") else tr("Routine", "งานประจำ"), Type.title, modifier = Modifier.padding(bottom = 12.dp))
        Column(Modifier.weight(1f, false).verticalScroll(rememberScrollState())) {
            Field(title, { title = it.take(120) }, tr("Name", "ชื่องาน")); Spacer(Modifier.height(10.dp)); Field(body, { body = it.take(4000) }, tr("What to do each time", "ทำอะไรทุกรอบ"), lines = 3)
            Head(tr("Who does it", "ใครทำ")); Chips(edge = 0.dp) { agents.forEach { x -> Chip(plainName(x.name), x.id == who, lead = { FaceOf(x.name, size = 24.dp) }) { who = x.id } } }
            Head(tr("Days", "วัน")); Chips(edge = 0.dp) { DAYS.forEachIndexed { i, d -> Chip(tr(d.first, d.second), days shr i and 1 == 1) { days = days xor (1 shl i) } } }
            Head(tr("Time", "เวลา")); Time(at) { at = it }
            Row(Modifier.fillMaxWidth().clickable(role = Role.Switch) { only = !only }.heightIn(min = 56.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) { Column(Modifier.weight(1f)) { Txt(tr("Only when there is something new", "ทำเมื่อมีอะไรใหม่เท่านั้น"), Type.strong); Txt(tr("New commits or posts since the last time", "มี commit หรือข้อความใหม่ตั้งแต่รอบก่อน"), Type.small, c.fgMuted) }; Switch(only) }
        }
        Spacer(Modifier.height(12.dp))
        Btn(tr("Save", "บันทึก"), Modifier.fillMaxWidth(), Look.Primary, "check", enabled = title.isNotBlank() && body.isNotBlank() && days > 0 && who.isNotEmpty(), busy = act.busy == "save") { go("save", "routine.save", "workspaceId" to JsonPrimitive(spot.place.workspaceId), "sessionId" to JsonPrimitive(who), "title" to JsonPrimitive(title.trim()), "body" to JsonPrimitive(body.trim()), "days" to JsonPrimitive(days), "atMin" to JsonPrimitive(at), "onlyNew" to JsonPrimitive(only)) }
        if (r.id.isNotEmpty()) Acts(Modifier.padding(top = 10.dp)) { Btn(tr("Run now", "ทำเดี๋ยวนี้"), Modifier.weight(1f), icon = "play", busy = act.busy == "run") { go("run", "routine.run") }; Btn(if (sure) tr("Really delete", "ลบจริง ๆ") else tr("Delete", "ลบ"), Modifier.weight(1f), Look.No, "trash", busy = act.busy == "delete") { if (sure) go("delete", "routine.delete") else sure = true } }
    }
}

@Composable fun MorningPage(computer: String, project: String) {
    val s = state; val desk = desk; val nav = nav
    val b = s.boards[computer]; val l = b?.let { last(it, project) }; val place = b?.spaces?.firstOrNull { it.workspaceId == project }
    Column(Modifier.fillMaxSize()) {
        Top(tr("Last shift", "กะที่แล้ว"), if (l == null || place == null) "" else place.name + " · " + tr("ended ${ago(l.first.lastUntil)}", "จบ ${ago(l.first.lastUntil)}"), { nav.back() }); Offline()
        if (b == null) { NoComputer(); return }
        if (l == null || place == null) { Empty("moon", tr("No shift yet", "ยังไม่เคยมีกะ"), tr("What the night shift did is shown here in the morning.", "ตอนเช้าจะเห็นตรงนี้ว่ากะกลางคืนทำอะไรไป")); return }
        val (sh, cards) = l; val (done, stuck) = cards.partition { it.state == "done" }
        val quota = load(computer, project) { json.decodeFromJsonElement<Quotas>(desk.ask(computer, "quotas", "workspaceId" to JsonPrimitive(project))) }.value
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(16.dp, 4.dp, 16.dp, 24.dp).navigationBarsPadding()) {
            val m = ((sh.lastUntil - sh.lastFrom) / 60_000).coerceAtLeast(0)
            Txt(tr("${done.size} of ${many(cards.size, "card")} done", "เสร็จ ${done.size} จาก ${cards.size} งาน"), Type.title)
            Txt(tr("${m / 60} h ${m % 60} min", "ใช้เวลา ${m / 60} ชม. ${m % 60} นาที"), color = c.fgSoft)
            @Composable fun row(k: NightCard, sub: String) { val a = b.agents.firstOrNull { it.id == k.sessionId }; Item(k.title, sub, { FaceOf(a?.name ?: k.name) }, if (k.spaceId.isNotEmpty()) ({ nav.open(Go.Card(place.spaceId, k.taskId)) }) else null, wrap = true) }
            if (done.isNotEmpty()) { Head(tr("To check", "รอตรวจ")); Panel { done.forEach { k -> row(k, k.answer.replace(Regex("[*`#>]+"), "").trim().take(160).ifEmpty { outcome(k, false) }) } } }
            if (stuck.isNotEmpty()) { Head(tr("Not finished", "ยังไม่เสร็จ")); Panel { stuck.forEach { k -> row(k, outcome(k, false)) } }
                s.needs.filter { n -> stuck.any { it.sessionId == n.agentId } }.forEach { n -> Panel(Modifier.padding(top = 10.dp)) { Item(needTitle(n), plainName(n.agent) + " · " + kindOf(n).word, { Sq(kindOf(n).icon, c.warnFg) }, { nav.open(Go.Ask(n.id)) }, wrap = true) } } }
            val used = cards.mapNotNull { k -> b.agents.firstOrNull { it.id == k.sessionId }?.provider }.toSet(); val left = quota?.accounts.orEmpty().filter { it.provider in used }
            if (left.isNotEmpty()) { Head(tr("Plans now", "โควตาตอนนี้")); Panel { left.forEach { Meter(it) } } }
        }
    }
}

private fun Account.tight() = groups.flatMap { it.rows }.filter { it.remainingPercent != null }.minByOrNull { it.remainingPercent!! }
@Composable private fun left(p: Double) = if (p < 15) c.dangerFg else if (p < 40) c.warnFg else c.okFg
private fun reset(at: Long?): String { val gone = (at ?: return "") - System.currentTimeMillis(); return if (gone <= 0) "" else if (gone < 20 * 3_600_000L) tr("resets ${clock(at)}", "รีเซ็ต ${clock(at)}") else { val d = java.time.Instant.ofEpochMilli(at).atZone(java.time.ZoneId.systemDefault()).dayOfWeek.value % 7; if (gone < 6 * 86_400_000L) tr("resets ${DAYS[d].first} ${clock(at)}", "รีเซ็ต ${DAYS[d].second} ${clock(at)}") else tr("resets ${date(at)}", "รีเซ็ต ${date(at)}") } }

/** One plan: its tightest limit first, the others after a tap. */
@Composable private fun Meter(a: Account) {
    var all by rememberSaveable(a.provider, a.plan) { mutableStateOf(false) }
    val t = a.tight(); val rest = a.groups.flatMap { g -> g.rows.map { g.title to it } }.filter { it.second !== t }
    val line = c.borderSubtle
    Column(Modifier.fillMaxWidth().then(if (rest.isNotEmpty()) Modifier.clickable(role = Role.Button) { all = !all } else Modifier)) {
        @Composable fun one(r: Limit, title: String?) = Column(Modifier.fillMaxWidth().padding(16.dp, 12.dp), Arrangement.spacedBy(8.dp)) {
            val p = r.remainingPercent
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                if (title != null) { ToolMark(a.provider, 20.dp); Txt(title, Type.strong) }
                Txt(listOf(r.label, reset(r.resetAtMs)).filter { it.isNotBlank() }.joinToString(" · "), Type.small, c.fgMuted, Modifier.weight(1f), 1)
                if (p != null) Txt(tr("${p.toInt()}% left", "เหลือ ${p.toInt()}%"), Type.label, left(p)) else if (r.detail.isNotBlank()) Txt(r.detail, Type.small, c.fgSoft)
            }
            if (p != null) Bar((p / 100).toFloat(), left(p))
        }
        if (t != null) one(t, a.provider) else Item(a.provider, a.plan.ifBlank { tr("No limits reported", "ไม่มีข้อมูลโควตา") }, { ToolMark(a.provider, 20.dp) })
        if (all) rest.forEach { one(it.second, null) }
        Box(Modifier.fillMaxWidth().height(1.dp).background(line))
    }
}

private fun money(v: Double) = if (v > 0 && v < 0.01) "<$0.01" else "$%,.2f".format(java.util.Locale.ROOT, v)
private fun tokens(n: Long) = when { n >= 1_000_000_000 -> "%.1fB".format(java.util.Locale.ROOT, n / 1e9); n >= 1_000_000 -> "%.1fM".format(java.util.Locale.ROOT, n / 1e6); n >= 1_000 -> "${n / 1_000}K"; else -> "$n" }

@Composable fun QuotasPage() {
    val s = state; val desk = desk; val nav = nav
    var tab by rememberSaveable { mutableStateOf("plan") }
    val computers = s.boards.filter { it.value.spaces.isNotEmpty() }.toList().sortedBy { it.second.computer }
    val plans = computers.map { (id, b) -> b to load(id, "plan") { json.decodeFromJsonElement<Quotas>(desk.ask(id, "quotas", "workspaceId" to JsonPrimitive(b.spaces.first().workspaceId))) } }
    val offset = remember { TimeZone.getDefault().getOffset(System.currentTimeMillis()) / 60_000 }
    val costs = computers.map { (id, b) -> b to load(id, "cost", on = tab != "plan") { json.decodeFromJsonElement<List<Cost>>(desk.ask(id, "costs", "workspaceId" to JsonPrimitive(b.spaces.first().workspaceId), "offsetMin" to JsonPrimitive(offset), wait = 90_000)) } }
    Column(Modifier.fillMaxSize()) {
        Top(tr("Plans and costs", "โควตาและค่าใช้จ่าย"), tr("Every computer that takes orders", "ทุกเครื่องที่รับคำสั่ง"), { nav.back() }) { IconBtn("refresh", tr("Read again", "อ่านใหม่")) { (if (tab == "plan") plans.map { it.second.again } else costs.map { it.second.again }).forEach { it() } } }
        Offline()
        if (computers.isEmpty()) { NoComputer(); return }
        Chips(Modifier.padding(bottom = 8.dp)) { for ((k, w) in listOf("plan" to tr("Plans", "โควตา"), "cost" to tr("Costs", "ค่าใช้จ่าย"), "tokens" to tr("Tokens", "โทเคน"), "agent" to tr("By agent", "ตามเอเจนต์"))) Chip(w, tab == k) { tab = k } }
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(16.dp, 0.dp, 16.dp, 24.dp).navigationBarsPadding()) {
            if (tab == "plan") for ((b, l) in plans) {
                if (plans.size > 1) Head(b.computer)
                val v = l.value
                if (v == null) Txt(l.error ?: tr("Asking the tools on ${b.computer}", "กำลังถามเครื่องมือบน ${b.computer}"), Type.small, c.fgMuted, Modifier.padding(vertical = 12.dp))
                else if (v.accounts.isEmpty()) Txt(tr("No tool reports its limits here.", "ไม่มีเครื่องมือที่รายงานโควตา"), Type.small, c.fgMuted) else {
                    Panel { v.accounts.forEach { Meter(it) } }
                    v.accounts.filter { (it.tight()?.remainingPercent ?: 100.0) < 15 }.forEach { a -> Note(tr("${a.provider} is almost used up", "${a.provider} ใกล้หมด") + reset(a.tight()?.resetAtMs).let { if (it.isEmpty()) "" else ", $it" }, "alert", c.warnFg, Modifier.padding(top = 12.dp)) }
                }
            } else {
                val rows = costs.flatMap { it.second.value.orEmpty() }; val waiting = costs.filter { it.second.value == null }
                waiting.forEach { (b, l) -> Txt(l.error?.let { "${b.computer}: $it" } ?: tr("Counting on ${b.computer}", "กำลังนับบน ${b.computer}"), Type.small, c.fgMuted, Modifier.padding(vertical = 8.dp)) }
                if (waiting.size < costs.size) {
                    val today = LocalDate.now(); val monday = today.minusDays(today.dayOfWeek.value - 1L).toEpochDay(); val month = today.withDayOfMonth(1).toEpochDay()
                    val cash = tab != "tokens"; val value = { x: Cost -> if (cash) x.usd else x.tokens.toDouble() }; val say = { v: Double -> if (cash) money(v) else tokens(v.toLong()) }
                    if (tab == "agent") {
                        val by = rows.filter { it.day >= month }.groupBy { it.sessionId.ifEmpty { it.provider } }.map { (_, l) -> l.first() to l }.sortedByDescending { (_, l) -> l.sumOf { it.usd } }
                        Head(tr("This month", "เดือนนี้")) { Txt(money(by.sumOf { (_, l) -> l.sumOf { it.usd } }), Type.strong) }
                        if (by.isEmpty()) Txt(tr("Nothing used yet.", "ยังไม่ได้ใช้"), Type.small, c.fgMuted) else Panel { by.forEach { (a, l) -> Item(plainName(a.name).ifEmpty { a.provider }, a.provider + " · " + tokens(l.sumOf { it.tokens }) + tr(" tokens", " โทเคน"), { if (a.name.isEmpty()) ToolMark(a.provider) else FaceOf(a.name) }, trail = { Txt(money(l.sumOf { it.usd }), Type.strong) }) } }
                    } else {
                        val week = rows.filter { it.day >= monday }; val per = (0..6).map { d -> week.filter { it.day == monday + d }.sumOf(value) }
                        Head(tr("This week", "สัปดาห์นี้")) { Txt(say(per.sum()), Type.strong) }
                        Panel(pad = true) { Week(per, today.dayOfWeek.value - 1, say) }
                        Head(tr("By tool", "ตามเครื่องมือ"))
                        val by = week.groupBy { it.provider }.mapValues { (_, l) -> l.sumOf(value) }.toList().sortedByDescending { it.second }
                        if (by.isEmpty()) Txt(tr("Nothing used this week.", "สัปดาห์นี้ยังไม่ได้ใช้"), Type.small, c.fgMuted) else Panel { by.forEach { (p, v) -> Item(p, "", { ToolMark(p) }, trail = { Txt(say(v), Type.strong) }) } }
                    }
                    if (cash) Note(tr("Counted at API prices from the tools' own records. A subscription does not bill this amount.", "คิดตามราคา API จากบันทึกของเครื่องมือ ถ้าใช้แบบสมาชิกจะไม่ถูกเก็บเงินยอดนี้") + if (rows.any { it.unpriced > 0 }) tr(" Some turns have no known price and are left out.", " บางรอบไม่ทราบราคา จึงไม่ได้รวม") else "", modifier = Modifier.padding(top = 14.dp))
                }
            }
        }
    }
}

@Composable private fun Week(per: List<Double>, today: Int, say: (Double) -> String) {
    var pick by rememberSaveable { mutableIntStateOf(today) }
    val most = per.maxOrNull()?.takeIf { it > 0 } ?: 1.0
    Txt(tr(DAYS[(pick + 1) % 7].first, DAYS[(pick + 1) % 7].second) + " · " + say(per[pick]), Type.small, c.fgSoft, Modifier.padding(bottom = 10.dp))
    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(10.dp), Alignment.Bottom) { per.forEachIndexed { i, v ->
        val day = DAYS[(i + 1) % 7]; val color = if (i == pick) c.accent else c.borderInput
        Column(Modifier.weight(1f).clip(RoundedCornerShape(6.dp)).selectable(i == pick, role = Role.Tab) { pick = i }.semantics { contentDescription = tr(day.first, day.second) + " " + say(v) }, Arrangement.spacedBy(6.dp), Alignment.CenterHorizontally) {
            Canvas(Modifier.fillMaxWidth().height(96.dp)) { val h = (size.height * (v / most)).toFloat().coerceAtLeast(3.dp.toPx()); drawRoundRect(color, Offset(0f, size.height - h), Size(size.width, h), CornerRadius(5.dp.toPx())) }
            Txt(tr(day.first, day.second), Type.tiny, if (i == pick) c.fgDefault else c.fgMuted)
        }
    } }
}
