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
import dev.century.app.R
import dev.century.app.ui.*
import dev.century.core.*
import kotlinx.serialization.json.*

@Composable fun SearchBtn() { val nav = nav; IconBtn("search", tr("Search", "ค้นหา")) { nav.open(Go.Search) } }

/** The mark of an agent's tool. Black ones take the text's colour. */
@Composable fun ToolMark(provider: String, size: Dp = 26.dp) {
    val (id, plain) = when (provider) { "Claude" -> R.drawable.tool_claude to false; "Codex" -> R.drawable.tool_codex to true; "Grok" -> R.drawable.tool_grok to true; "Agy" -> R.drawable.tool_agy to false
        "Kimi" -> R.drawable.tool_kimi to false; "OpenCode" -> R.drawable.tool_opencode to false; "Pi" -> R.drawable.tool_pi to true; else -> R.drawable.tool_other to true }
    Image(painterResource(id), null, Modifier.size(size), colorFilter = if (plain) ColorFilter.tint(c.fgDefault) else null)
}

fun effortWord(e: String) = when (e) { "" -> ""; "low" -> tr("low", "ต่ำ"); "medium" -> tr("medium", "กลาง"); "high" -> tr("high", "สูง"); "xhigh" -> tr("very high", "สูงมาก"); "max" -> tr("max", "สูงสุด"); else -> e }
private fun tuning(model: String, effort: String) = listOfNotNull(model.ifBlank { tr("Tool's own model", "โมเดลตามเครื่องมือ") }, effort.ifBlank { null }?.let { "effort " + effortWord(it) }).joinToString(" · ")

@Composable private fun Gone(what: String) { val nav = nav; Column { Top(what, "", { nav.back() }); Empty("people", tr("Not here", "ไม่พบเอเจนต์นี้"), tr("It was removed, or its computer has not told the relay about it yet.", "ถูกลบ หรือคอมยังไม่ได้แจ้ง relay")) } }

@Composable fun AgentPage(id: String) {
    val s = state; val desk = desk; val nav = nav; val act = rememberAct()
    val w = remember(s.boards, s.kept.details, s.needs, s.offline) { s.everyone().firstOrNull { it.id == id } }
    var sheet by remember { mutableStateOf("") }
    if (w == null) { Gone(tr("Agent", "เอเจนต์")); return }
    val name = plainName(w.name); val takes = w.deviceId in s.boards; val off = w.mood == Mood.Off; val a = w.live
    val work = remember(s.kept.details, id) { s.cards().filter { it.card.assigneeId == id && it.card.stage != "done" }.sortedBy { it.card.stage != "in_progress" } }
    val said = remember(s.kept.threads, id) { s.kept.details.values.flatMap { d -> d.shown.filter { it.kind == "chat" }.flatMap { ch -> s.kept.threads[ch.id]?.shown.orEmpty().filter { it.sessionId == id }.map { Triple(d, ch, it) } } }.sortedByDescending { it.third.createdAt }.take(4) }
    val need = s.needs.firstOrNull { it.agentId == id }
    val tree = load(id, a?.status, on = takes && a?.branch?.isNotBlank() == true) { json.decodeFromJsonElement<WorkStatus>(desk.ask(w.deviceId, "work.status", "sessionId" to JsonPrimitive(id))) }.value
    Column(Modifier.fillMaxSize()) {
        Top(name, listOf(w.provider, tr("on ${w.device}", "บน ${w.device}")).filter { it.isNotBlank() }.joinToString(" · "), { nav.back() }); Offline()
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(16.dp, 4.dp, 16.dp, 24.dp)) {
            Row(Modifier.padding(bottom = 16.dp), Arrangement.spacedBy(16.dp), Alignment.CenterVertically) {
                FaceOf(w.name, tone(w.mood), 64.dp, c.bgCanvas)
                Column(Modifier.weight(1f)) {
                    Txt(moodWord(w.mood) + if (w.mood == Mood.Working && w.since > 0) " · " + ago(w.since) else "", Type.strong, if (off) c.fgMuted else tone(w.mood))
                    work.firstOrNull()?.let { Txt(it.card.title, max = 2) }
                    if (a != null) Txt(tuning(a.model, a.effort), Type.small, c.fgMuted)
                }
            }
            if (takes) {
                Acts {
                    Btn(tr("Give work", "สั่งงาน"), Modifier.weight(1f), Look.Primary, "chat", small = true) { sheet = "work" }
                    if (off) Btn(tr("Start", "เริ่ม"), Modifier.weight(1f), icon = "play", small = true, busy = act.busy == "start") { act.go("start") { desk.order(w.deviceId, "agent.start", "sessionId" to JsonPrimitive(id)); desk.board(w.deviceId) } }
                    else { Btn(tr("Stop", "หยุด"), Modifier.weight(1f), Look.No, "stop", true, busy = act.busy == "stop") { sheet = "stop" }; Btn(tr("Live", "จอสด"), Modifier.weight(1f), icon = "prompt", small = true) { nav.open(Go.Live(id)) } }
                }
            } else Panel(pad = true) {
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) { Sq("shield"); Column(Modifier.weight(1f)) {
                    val on = s.computers.any { it.deviceId == w.deviceId } || !off
                    Txt(if (on) tr("${w.device} does not take orders from the phone", "${w.device} ยังไม่รับคำสั่งจากมือถือ") else tr("${w.device} is not connected", "${w.device} ไม่ได้เชื่อมต่ออยู่"), Type.strong)
                    Txt(if (on) tr("You can still send $name messages. To see its screen, stop or start it, turn on \"Let my phone and other computers control this one\" in Settings, Relay on that computer.", "ส่งข้อความหา $name ได้ตามปกติ ถ้าจะดูจอสด หยุด หรือเริ่มเอเจนต์ ให้เปิด \"ให้มือถือและเครื่องอื่นของฉันสั่งเครื่องนี้\" ใน ตั้งค่า, Relay บนคอมเครื่องนั้น")
                        else tr("A message waits in the channel until it is on.", "ข้อความจะรออยู่ในห้องจนกว่าคอมเปิด"), Type.small, c.fgSoft)
                } }
            }
            if (need != null) { Head(tr("Needs you", "รอคุณ")); Panel { Item(needTitle(need), kindOf(need).word, { Sq(kindOf(need).icon, c.warnFg) }, { nav.open(Go.Ask(need.id)) }, wrap = true) } }
            if (work.isNotEmpty()) { Head(tr("Cards", "การ์ด")); Panel { work.take(5).forEach { k -> Item(k.card.title, k.space.space.name + " · " + stageWord(k.card.stage), { Box(Modifier.size(36.dp), Alignment.Center) { Stage(k.card.stage) } }, { nav.open(Go.Card(k.space.space.id, k.card.id)) }) } } }
            if (said.isNotEmpty()) { Head(tr("Said last", "พูดล่าสุด")); Panel { said.forEach { (d, ch, m) -> Item(shownBody(m.body).lineSequence().firstOrNull { it.isNotBlank() }?.replace(Regex("[*`#>]+"), "")?.trim().orEmpty().ifEmpty { tr("A file", "ไฟล์") }, "${d.space.name} #${ch.name} · ${ago(m.createdAt)}", { Sq("chat") }, { nav.open(Go.Channel(d.space.id, ch.id)) }) } } }
            a?.context?.pct?.let { p -> val left = (100 - p).toInt().coerceIn(0, 100); Head(tr("Context", "บริบท")) { Txt(tr("$left% left", "เหลือ $left%"), Type.small, if (left < 15) c.dangerFg else c.fgSoft) }; Bar(p.toFloat() / 100, if (left < 15) c.dangerFg else c.infoFg) }
            if (takes && a != null) {
                Head(tr("Settings", "ตั้งค่า"))
                Panel {
                    Item(tr("Model and effort", "โมเดลและ effort"), tuning(a.model, a.effort), { Sq("settings") }, { sheet = "model" })
                    if (a.branch.isNotBlank()) Item(a.branch, if (tree == null) tr("Changed files", "ไฟล์ที่แก้") else tr(many(tree.ahead, "commit") + " · ${many(tree.dirtyCount, "file")} not committed", "${tree.ahead} commit · แก้ค้าง ${tree.dirtyCount} ไฟล์"), { Sq("branch") }, { nav.open(Go.Changes(id)) })
                    else if (s.boards[w.deviceId]?.on?.any { it.sessionId == id } == true) Item(tr("Changed files", "ไฟล์ที่แก้"), tr("In the project folder", "ในโฟลเดอร์โปรเจกต์"), { Sq("branch") }, { nav.open(Go.Changes(id)) })
                }
            }
        }
        if (!takes) Foot { Btn(tr("Message $name", "ส่งข้อความหา $name"), Modifier.fillMaxWidth(), icon = "chat") { sheet = "work" } }
    }
    when (sheet) {
        "work" -> GiveWork(w, "") { sheet = "" }
        "model" -> if (a != null) Sheet({ sheet = "" }) { Tune(w.deviceId, a.workspaceId, a.provider, a.model, a.effort, tr("Use this", "ใช้แบบนี้"), if (off) "" else tr("$name starts again to use it. Work it is doing now stops.", "$name จะเริ่มใหม่เพื่อใช้ค่านี้ งานที่ทำอยู่ตอนนี้จะหยุด")) { m, e ->
            desk.order(w.deviceId, "agent.model", "sessionId" to JsonPrimitive(id), "model" to JsonPrimitive(m), "effort" to JsonPrimitive(e), "restart" to JsonPrimitive(!off)); sheet = "" } }
        "stop" -> Sheet({ sheet = "" }) {
            Txt(tr("Stop $name?", "หยุด $name ไหม"), Type.head)
            Txt(tr("Its terminal on ${w.device} closes and unfinished work stops. Files it changed stay. You can start it again.", "เทอร์มินัลบน ${w.device} จะปิด งานที่ค้างอยู่จะหยุด ไฟล์ที่แก้ไว้ยังอยู่ และเริ่มใหม่ได้"), color = c.fgSoft, modifier = Modifier.padding(top = 4.dp, bottom = 16.dp))
            Acts { Btn(tr("Keep it on", "ให้ทำต่อ"), Modifier.weight(1f)) { sheet = "" }; Btn(tr("Stop", "หยุด"), Modifier.weight(1f), Look.No, "stop") { sheet = ""; act.go("stop") { desk.order(w.deviceId, "agent.stop", "sessionId" to JsonPrimitive(id)); desk.board(w.deviceId) } } }
        }
    }
}

/** The channels of these Spaces, the ones this agent spoke in last first. Posts are counted in each channel apart, so their time decides. */
fun DeskState.roomsOf(spaces: List<String>, agent: String): List<Pair<SpaceDetail, Channel>> = spaces.mapNotNull { kept.details[it] }.flatMap { d -> d.shown.filter { it.kind == "chat" }.map { d to it } }
    .sortedByDescending { (_, ch) -> kept.threads[ch.id]?.shown.orEmpty().filter { it.sessionId == agent }.maxOfOrNull { it.createdAt } ?: 0 }

/** Says something to one agent in a channel, and puts it in that channel first when it is not there. */
suspend fun tell(desk: Desk, s: DeskState, w: Who, space: String, channel: String, text: String, files: List<Attachment> = emptyList()) {
    suspend fun there() = desk.members(space, channel).ifEmpty { throw RelayError(0, "") }.any { d -> d.agents.any { it.id == w.id && it.inChannel } }
    if (!there()) {
        val place = s.boards[w.deviceId]?.spaces?.firstOrNull { it.spaceId == space } ?: throw OrderError(tr("${plainName(w.name)} is not in this channel. Add it on its computer, or choose another channel.", "${plainName(w.name)} ไม่ได้อยู่ในห้องนี้ เพิ่มจากคอมของมัน หรือเลือกห้องอื่น"))
        desk.order(w.deviceId, "agent.join", "spaceId" to JsonPrimitive(place.localId), "channelId" to JsonPrimitive(channel), "sessionId" to JsonPrimitive(w.id))
        // Its computer tells the relay in a moment; before that the relay takes no post for it.
        var tries = 0
        while (!there()) { if (++tries > 12) throw OrderError(tr("${plainName(w.name)} is not in the channel yet. Try again in a moment.", "${plainName(w.name)} ยังเข้าห้องไม่เสร็จ รอสักครู่แล้วลองใหม่")); kotlinx.coroutines.delay(800) }
    }
    // By its ID: another agent can have the same name, and a name can change while the post waits.
    desk.say(space, channel, "@${w.name} " + text.trim(), recipient = w.id, files = files).join()
}

@Composable fun GiveWork(w: Who, first: String, close: () -> Unit) {
    val s = state; val desk = desk; val nav = nav; val act = rememberAct()
    var text by rememberSaveable { mutableStateOf(first) }
    val rooms = remember(s.kept.details, w.id) { s.roomsOf(w.spaces, w.id) }
    var room by rememberSaveable { mutableStateOf(rooms.firstOrNull()?.second?.id.orEmpty()) }
    val name = plainName(w.name)
    Sheet(close) {
        Txt(tr("Work for $name", "งานของ $name"), Type.title, modifier = Modifier.padding(bottom = 12.dp))
        Column(Modifier.weight(1f, false).verticalScroll(rememberScrollState())) {
            Field(text, { text = it.take(8000) }, tr("What should be done?", "อยากให้ทำอะไร"), lines = 4)
            Head(tr("In which channel", "คุยในห้องไหน"))
            Chips(edge = 0.dp) { rooms.forEach { (d, ch) -> Chip((if (w.spaces.size > 1) d.space.name + " " else "") + "#" + ch.name, ch.id == room) { room = ch.id } } }
        }
        Spacer(Modifier.height(14.dp))
        Btn(tr("Send to $name", "ส่งให้ $name"), Modifier.fillMaxWidth(), Look.Primary, "send", enabled = text.isNotBlank() && room.isNotEmpty(), busy = act.busy != null) { act.go { val (d, ch) = rooms.first { it.second.id == room }; tell(desk, s, w, d.space.id, ch.id, text); close(); nav.open(Go.Channel(d.space.id, ch.id)) } }
    }
}

@Composable private fun ColumnScope.Tune(computer: String, project: String, provider: String, model: String, effort: String, word: String, note: String, use: suspend (String, String) -> Unit) {
    val desk = desk; val act = rememberAct()
    var m by remember { mutableStateOf(model) }; var e by remember { mutableStateOf(effort) }
    val list = load(computer, project, provider) { json.decodeFromJsonElement<Models>(desk.ask(computer, "agent.models", "workspaceId" to JsonPrimitive(project), "provider" to JsonPrimitive(provider))) }
    Txt(tr("Model and effort", "โมเดลและ effort"), Type.title, modifier = Modifier.padding(bottom = 8.dp))
    Column(Modifier.weight(1f, false).verticalScroll(rememberScrollState())) {
        val v = list.value
        MenuRow(tr("Tool's own model", "โมเดลตามเครื่องมือ"), on = m.isEmpty(), sub = tr("What $provider uses by itself", "ใช้ค่าที่ $provider ตั้งไว้")) { m = "" }
        if (v == null) Txt(list.error ?: tr("Asking $provider", "กำลังถาม $provider"), Type.small, c.fgMuted, Modifier.padding(8.dp)) else {
            v.models.forEach { o -> MenuRow(o.label.ifBlank { o.id }, on = m == o.id) { m = o.id } }
            if (v.efforts.isNotEmpty()) { Head("Effort"); Chips(edge = 0.dp) { Chip(tr("Tool's own", "ตามเครื่องมือ"), e.isEmpty()) { e = "" }; v.efforts.forEach { x -> Chip(effortWord(x), e == x) { e = x } } } }
        }
    }
    if (note.isNotEmpty()) Note(note, modifier = Modifier.padding(top = 14.dp))
    Spacer(Modifier.height(14.dp))
    Btn(word, Modifier.fillMaxWidth(), Look.Primary, "check", enabled = m != model || e != effort || note.isEmpty(), busy = act.busy != null) { act.go { use(m, e) } }
}

@Composable fun LivePage(id: String) {
    val s = state; val nav = nav; val clip = LocalClipboardManager.current
    val w = s.everyone().firstOrNull { it.id == id }
    if (w == null) { Gone(tr("Live screen", "จอสด")); return }
    val seen = watch(w.deviceId, "sessionId", id, w.deviceId in s.boards)
    Column(Modifier.fillMaxSize()) {
        Top(tr("${plainName(w.name)}'s screen", "จอสดของ ${plainName(w.name)}"), w.device + " · " + moodWord(w.mood), { nav.back() }) { IconBtn("copy", tr("Copy the screen", "คัดลอกจอ"), enabled = seen.screen != null) { clip.setText(AnnotatedString(seen.screen?.lines.orEmpty().joinToString("\n") { it.trimEnd() }.trimEnd())); App.me.notice = tr("Copied", "คัดลอกแล้ว") } }
        Terminal(seen, Modifier.weight(1f), 0.dp)
        Foot {
            if (seen.error != null && seen.screen != null) Note(seen.error, "alert", c.warnFg)
            Keys(w.deviceId, "sessionId", id, seen.screen != null && w.deviceId in s.boards)
            Note(tr("These keys go to the real computer. Use them when the terminal waits for an answer.", "ปุ่มเหล่านี้ส่งไปที่คอมจริง ใช้เมื่อเทอร์มินัลรอคำตอบ"))
        }
    }
}

private val NAMES = listOf("Molt", "Kite", "Vega", "Ember", "Jackal", "Onyx", "Pico", "Rune", "Sable", "Tarn", "Wren", "Yarrow", "Basil", "Cobalt", "Dune", "Fable", "Gale", "Hazel", "Indigo", "Juno", "Lark", "Moss", "Nimbus", "Orca")

@Composable fun NewAgent(space: String) {
    val s = state; val desk = desk; val nav = nav; val act = rememberAct()
    val spots = spots(s)
    if (spots.isEmpty()) { Column { Top(tr("Start an agent", "เริ่มเอเจนต์"), "", { nav.back() }, true); NoComputer() }; return }
    val used = s.everyone().map { plainName(it.name) }
    var at by rememberSaveable { mutableStateOf(spots.firstOrNull { it.place.spaceId == space }?.key ?: spots.first().key) }
    val spot = spots.firstOrNull { it.key == at } ?: spots.first()
    val tools = s.boards[spot.computer]?.tools.orEmpty().filter { it.installed }
    var pick by rememberSaveable { mutableStateOf("") }
    val tool = tools.firstOrNull { it.provider == pick } ?: tools.firstOrNull()
    var name by rememberSaveable { mutableStateOf(NAMES.filter { it !in used }.randomOrNull() ?: "Agent ${used.size + 1}") }
    var model by rememberSaveable(tool?.provider, spot.computer) { mutableStateOf("") }; var effort by rememberSaveable(tool?.provider, spot.computer) { mutableStateOf("") }
    var own by rememberSaveable { mutableStateOf(false) }
    var job by rememberSaveable { mutableStateOf("") }
    val rooms = s.kept.details[spot.place.spaceId]?.shown.orEmpty().filter { it.kind == "chat" }
    var room by rememberSaveable { mutableStateOf("") }
    val chat = rooms.firstOrNull { it.id == room } ?: rooms.firstOrNull()
    var sheet by remember { mutableStateOf("") }
    Column(Modifier.fillMaxSize()) {
        Top(tr("Start an agent", "เริ่มเอเจนต์"), "", { nav.back() }, true)
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(16.dp, 0.dp, 16.dp, 24.dp)) {
            Head(tr("Tool", "เครื่องมือ"))
            if (tools.isEmpty()) Note(tr("No tool is installed on ${spot.name} yet.", "${spot.name} ยังไม่ได้ติดตั้งเครื่องมือ"), "alert", c.warnFg)
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) { tools.chunked(3).forEach { row -> Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                row.forEach { t -> val on = t == tool; val shape = RoundedCornerShape(16.dp)
                    Column(Modifier.weight(1f).heightIn(min = 84.dp).clip(shape).background(if (on) c.accentSoft else c.bgSurface).border(if (on) 2.dp else 1.dp, if (on) c.accentFg else c.borderSubtle, shape).selectable(on, role = Role.RadioButton) { pick = t.provider }.padding(8.dp, 14.dp), Arrangement.spacedBy(6.dp, Alignment.CenterVertically), Alignment.CenterHorizontally) { ToolMark(t.provider); Txt(t.provider, if (on) Type.label else Type.small, max = 1) } }
                repeat(3 - row.size) { Spacer(Modifier.weight(1f)) } } } }
            Head(tr("Where", "ทำงานที่ไหน"))
            Panel {
                val n = s.boards[spot.computer]?.agents?.count { mood(it.status) != Mood.Off } ?: 0
                Item(spot.name + " · " + spot.place.name, tr("Online · ${many(n, "agent")}", "ออนไลน์ · $n เอเจนต์"), { Sq("laptop") }, { sheet = "where" }, trail = { Ico("down", 18.dp) })
                Item(tr("Own copy of the code", "แยก worktree"), tr("Its own Git branch and folder", "มี branch และโฟลเดอร์ของตัวเอง"), { Sq("branch") }, { own = !own }, trail = { Switch(own) })
                Item(tuning(model, effort), tr("Model and effort", "โมเดลและ effort"), { Sq("settings") }, { if (tool != null) sheet = "model" }, trail = { Ico("down", 18.dp) })
                if (chat != null) Item("#" + chat.name, tr("The channel it joins", "ห้องที่เข้าไปคุย"), { Sq("hash") }, { sheet = "room" }, trail = { Ico("down", 18.dp) })
            }
            Head(tr("Name", "ชื่อ")); Field(name, { name = it.take(40) }, tr("Name", "ชื่อ"), bad = name.trim() in used, end = { Box(Modifier.padding(end = 8.dp)) { FaceOf(name) } })
            if (name.trim() in used) Txt(tr("Another agent has this name.", "มีเอเจนต์ชื่อนี้แล้ว"), Type.small, c.dangerFg, Modifier.padding(top = 6.dp))
            Head(tr("First job", "งานแรก")); Field(job, { job = it.take(8000) }, tr("Say what to do, or leave it empty", "บอกงานแรก หรือเว้นไว้ก่อนก็ได้"), lines = 3)
            Note(tr("The agent runs on that computer with the account signed in there.", "เอเจนต์รันบนคอมที่เลือก และใช้บัญชีที่เข้าสู่ระบบไว้บนเครื่องนั้น"), "shield", modifier = Modifier.padding(top = 16.dp))
        }
        Foot { Btn(tr("Start the agent", "เริ่มเอเจนต์"), Modifier.fillMaxWidth(), Look.Primary, "play", enabled = tool != null && name.isNotBlank() && name.trim() !in used, busy = act.busy != null) { act.go {
            val made = desk.order(spot.computer, "agent.create", "workspaceId" to JsonPrimitive(spot.place.workspaceId), "name" to JsonPrimitive(name.trim()), "provider" to JsonPrimitive(tool!!.provider), "mode" to JsonPrimitive("linked"),
                "model" to model.ifEmpty { null }?.let(::JsonPrimitive), "effort" to effort.ifEmpty { null }?.let(::JsonPrimitive), "worktree" to JsonPrimitive(own), wait = 180_000)
            val id = ((made as? JsonObject)?.get("id") as? JsonPrimitive)?.contentOrNull ?: throw OrderError("")
            // From here on the agent is there: a channel that fails is said, and its page opens all the same.
            try {
                if (chat != null) {
                    if (job.isBlank()) desk.order(spot.computer, "agent.join", "spaceId" to JsonPrimitive(spot.place.localId), "channelId" to JsonPrimitive(chat.id), "sessionId" to JsonPrimitive(id))
                    else tell(desk, desk.state.value, Who(id, name.trim(), tool!!.provider, Mood.Ready, spot.name, spot.computer, listOf(spot.place.spaceId), null), spot.place.spaceId, chat.id, job)
                }
            } catch (e: Exception) {
                if (e is kotlinx.coroutines.CancellationException) throw e
                // The first job is not lost: it waits in the channel, ready to send.
                if (chat != null && job.isNotBlank()) keepDraft(chat.id, "@${name.trim()} " + job.trim())
                App.me.notice = tr("$name started, but could not join #${chat?.name}: ", "$name เริ่มแล้ว แต่เข้า #${chat?.name} ไม่ได้: ") + said(e)
            }
            desk.board(spot.computer)
            // Leaving this page ends what it still does, so that is last.
            nav.back(); nav.open(Go.Agent(id))
        } } }
    }
    when (sheet) {
        "where" -> Sheet({ sheet = "" }) { Txt(tr("Where", "ทำงานที่ไหน"), Type.title, modifier = Modifier.padding(bottom = 8.dp)); Column(Modifier.verticalScroll(rememberScrollState())) { spots.forEach { p -> MenuRow(p.place.name, "stack", on = p.key == spot.key, sub = tr("on ${p.name}", "บน ${p.name}")) { at = p.key; room = ""; sheet = "" } } } }
        "room" -> Sheet({ sheet = "" }) { Column(Modifier.verticalScroll(rememberScrollState())) { rooms.forEach { r -> MenuRow(r.name, "hash", on = r.id == chat?.id) { room = r.id; sheet = "" } } } }
        "model" -> Sheet({ sheet = "" }) { Tune(spot.computer, spot.place.workspaceId, tool!!.provider, model, effort, tr("Use this", "ใช้แบบนี้"), "") { m, e -> model = m; effort = e; sheet = "" } }
    }
}

/** A project of a Space on a computer that takes orders. */
data class Spot(val computer: String, val name: String, val place: Place) { val key get() = "$computer/${place.workspaceId}" }
fun spots(s: DeskState) = s.boards.flatMap { (id, b) -> b.spaces.map { Spot(id, b.computer, it) } }.sortedBy { it.place.name.lowercase() + it.name }

@Composable fun NoComputer() = Empty("monitor", tr("No computer takes orders now", "ยังไม่มีคอมที่รับคำสั่ง"), tr("Turn a computer on, and in Century choose Settings, Relay, \"Let my phone and other computers control this one\".", "เปิดคอม แล้วใน Century ไปที่ ตั้งค่า, Relay และเปิด \"ให้มือถือและเครื่องอื่นของฉันสั่งเครื่องนี้\""))
