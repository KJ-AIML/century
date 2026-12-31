package dev.century.app.screens

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp
import dev.century.app.*
import dev.century.app.ui.*
import dev.century.core.*
import kotlinx.serialization.json.*

data class Work(val space: SpaceDetail, val card: Card)
fun DeskState.cards(): List<Work> = kept.details.values.flatMap { d -> d.boardCards.map { Work(d, it) } }
private fun DeskState.toCheck() = cards().filter { it.card.stage == "review" }.sortedByDescending { it.card.updatedAt }
fun waiting(s: DeskState) = s.needs.size + s.toCheck().size

private fun DeskState.where(n: Need) = listOfNotNull(kept.details[n.spaceId]?.let { d -> d.space.name + (d.channels.firstOrNull { it.id == n.channelId }?.let { " #" + it.name } ?: "") }, boards[n.computer]?.computer?.let { tr("on $it", "บน $it") }).joinToString(" · ")

@Composable fun Needs() {
    val s = state; val nav = nav
    var place by rememberSaveable { mutableStateOf("") }
    val asks = s.needs; val checks = remember(s.kept.details) { s.toCheck() }
    val count = (asks.map { it.spaceId } + checks.map { it.space.space.id }).groupingBy { it }.eachCount()
    Column(Modifier.fillMaxSize()) {
        Top(tr("Needs you", "รอคุณ")) { SearchBtn() }
        Offline()
        if (asks.isEmpty() && checks.isEmpty()) {
            val busy = remember(s.boards, s.kept.details) { s.everyone().count { it.mood == Mood.Working } }
            if (!s.loaded && !s.offline) Bones() else Empty("check", tr("Nothing needs you", "ไม่มีอะไรรอคุณ"), if (busy > 0) tr(many(busy, "agent") + (if (busy == 1) " is working." else " are working."), "$busy เอเจนต์กำลังทำงาน") else tr("No agent is working now.", "ตอนนี้ไม่มีเอเจนต์ทำงานอยู่"), c.okFg) { Btn(tr("See who does what", "ดูว่าใครทำอะไร"), icon = "people", small = true) { nav.go(Tab.Agents) } }
            return
        }
        if (count.size > 1) Chips(Modifier.padding(bottom = 12.dp)) {
            Chip(tr("All Spaces", "ทุก Space") + " ${asks.size + checks.size}", place.isEmpty()) { place = "" }
            for (d in s.kept.details.values) count[d.space.id]?.let { n -> Chip("${d.space.name} $n", place == d.space.id) { place = d.space.id } }
        }
        val at = place.takeIf { it in count }.orEmpty()
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(16.dp, 0.dp, 16.dp, 16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            items(asks.filter { at.isEmpty() || it.spaceId == at }, { it.id }) { n -> Panel(Modifier.clip(RoundedCornerShape(16.dp)).clickable { nav.open(Go.Ask(n.id)) }, true) { NeedHead(n.agent, kindOf(n), c.warnFg, n.at, needTitle(n), s.where(n)); Spacer(Modifier.height(12.dp)); Quick(n) } }
            items(checks.filter { at.isEmpty() || it.space.space.id == at }, { it.card.id }) { w -> Panel(Modifier.clip(RoundedCornerShape(16.dp)).clickable { nav.open(Go.Card(w.space.space.id, w.card.id)) }, true) { NeedHead(w.card.assignee, Kind(tr("Ready to check", "รอตรวจ"), "check"), c.infoFg, w.card.updatedAt, w.card.title, w.space.space.name) } }
        }
    }
}

@Composable private fun NeedHead(agent: String, k: Kind, color: androidx.compose.ui.graphics.Color, at: Long, title: String, sub: String) = Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
    FaceOf(agent)
    Column(Modifier.weight(1f)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) { Ico(k.icon, 14.dp, color); Txt(k.word, Type.small, color, Modifier.weight(1f), 1); Txt(ago(at), Type.small, c.fgMuted) }
        Txt(title, Type.strong, max = 4, modifier = Modifier.padding(top = 3.dp))
        Txt(listOf(plainName(agent), sub).filter { it.isNotBlank() }.joinToString(" · "), Type.small, c.fgMuted, max = 1)
    }
}

private fun picked(q: Question, picks: List<String>, other: String = ""): Pair<String, Map<String, JsonElement>> {
    val given = (picks + other.trim()).filter { it.isNotEmpty() }
    val key = q.question
    return given.joinToString(", ") to buildMap {
        put("answers", JsonObject(mapOf(key to JsonPrimitive(given.joinToString(", ")))))
        if (picks.isNotEmpty()) put("selected", JsonObject(mapOf(key to JsonArray(picks.map(::JsonPrimitive)))))
        if (other.isNotBlank()) put("other", JsonObject(mapOf(key to JsonPrimitive(other.trim()))))
    }
}

/** A short question is answered where it stands. Everything that allows something is opened first. */
@Composable fun Quick(n: Need) {
    val desk = desk; val nav = nav; val act = rememberAct()
    val q = n.spec.questions.singleOrNull()?.takeIf { n.spec.kind == "question" && !it.multiSelect && it.options.size <= 3 && it.options.all { o -> o.label.length <= 24 } }
    Acts {
        if (q != null) q.options.forEach { o -> Btn(o.label, Modifier.weight(1f), small = true, enabled = act.busy == null || act.busy == o.label, busy = act.busy == o.label) { val (label, answer) = picked(q, listOf(o.label)); act.go(o.label) { desk.answer(n, label, answer) } } }
        else Btn(if (n.spec.kind == "question") tr("Answer", "ตอบ") else tr("Review", "ดูแล้วตอบ"), Modifier.weight(1f), small = true) { nav.open(Go.Ask(n.id)) }
    }
}

@Composable fun AskPage(id: String) {
    val s = state; val nav = nav
    val now = s.needs.firstOrNull { it.id == id }
    // Stays readable after it was answered, here or anywhere else.
    var last by remember { mutableStateOf(now) }
    LaunchedEffect(now) { if (now != null) last = now }
    val n = now ?: last
    Column(Modifier.fillMaxSize()) {
        Top(n?.let { kindOf(it).word } ?: tr("Request", "คำขอ"), n?.let { s.where(it) }.orEmpty(), { nav.back() }) { if (n != null && n.channelId.isNotEmpty()) IconBtn("chat", tr("Open the conversation", "เปิดบทสนทนา")) { nav.open(Go.Channel(n.spaceId, n.channelId)) } }
        if (n == null) { Empty("check", tr("This request is closed", "คำขอนี้ปิดไปแล้ว"), tr("It was answered, or the agent moved on.", "มีคนตอบแล้ว หรือเอเจนต์ทำต่อไปแล้ว")); return }
        val open = now != null
        when {
            n.spec.kind == "run" -> RunIt(n, open)
            n.spec.kind == "question" && n.spec.questions.isNotEmpty() -> Answer(n, open)
            else -> Choose(n, open)
        }
    }
}

@Composable private fun Asker(n: Need) {
    val s = state
    val w = remember(s.boards, s.kept.details) { s.everyone().firstOrNull { it.id == n.agentId } }
    val waits = n.spec.kind != "run" && n.spec.cards == null
    Row(Modifier.padding(top = 8.dp, bottom = 14.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        FaceOf(n.agent)
        Column { Txt(plainName(n.agent), Type.strong); Txt(listOfNotNull(w?.provider, ago(n.at), if (waits) tr("waiting for you", "งานหยุดรออยู่") else null).filter { it.isNotBlank() }.joinToString(" · "), Type.small, c.fgMuted) }
    }
    Txt(needTitle(n), Type.title)
}
@Composable private fun Closed() = Foot { Note(tr("Answered. You can close this page.", "ตอบแล้ว ปิดหน้านี้ได้"), "check", c.okFg) }
@Composable private fun ColumnScope.Page(content: @Composable ColumnScope.() -> Unit) = Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(16.dp, 0.dp, 16.dp, 20.dp), content = content)

@Composable private fun ColumnScope.Answer(n: Need, open: Boolean) {
    val desk = desk; val nav = nav; val act = rememberAct()
    val picks = remember(n.id) { n.spec.questions.map { mutableStateListOf<String>() } }
    val others = remember(n.id) { n.spec.questions.map { mutableStateOf<String?>(null) } }
    Page {
        Asker(n)
        if (n.spec.detail.isNotBlank()) Rich(n.spec.detail, c.fgSoft, Modifier.padding(top = 8.dp))
        n.spec.questions.forEachIndexed { i, q ->
            if (n.spec.questions.size > 1 || q.question != n.spec.title) { Spacer(Modifier.height(18.dp)); Txt(q.question, Type.head) }
            if (q.multiSelect) Txt(tr("Choose any", "เลือกได้หลายข้อ"), Type.small, c.fgMuted)
            Spacer(Modifier.height(14.dp))
            q.options.forEach { o ->
                val on = o.label in picks[i]
                Pick(o.label, listOf(if (q.recommended == o.label) tr("Recommended", "แนะนำ") else "", o.description).filter { it.isNotBlank() }.joinToString(" · "), on, q.multiSelect) { if (!open) return@Pick; if (on && q.multiSelect) picks[i] -= o.label else { if (!q.multiSelect) { picks[i].clear(); others[i].value = null }; if (!on) picks[i] += o.label } }
            }
            if (q.other) {
                Pick(tr("Something else", "ตอบเอง"), if (others[i].value == null) tr("Write your own answer", "พิมพ์คำตอบ") else "", others[i].value != null, q.multiSelect) { if (!open) return@Pick; if (others[i].value != null) others[i].value = null else { others[i].value = ""; if (!q.multiSelect) picks[i].clear() } }
                others[i].value?.let { t -> Field(t, { others[i].value = it.take(2000) }, tr("Your answer", "คำตอบของคุณ"), lines = 3) }
            }
        }
    }
    if (!open) { Closed(); return }
    Foot {
        val ready = n.spec.questions.indices.all { picks[it].isNotEmpty() || !others[it].value.isNullOrBlank() }
        Btn(tr("Send answer", "ส่งคำตอบ"), Modifier.fillMaxWidth(), Look.Primary, "send", enabled = ready, busy = act.busy != null) { act.go {
            val each = n.spec.questions.mapIndexed { i, q -> picked(q, picks[i].toList(), others[i].value.orEmpty()) }
            val all = HashMap<String, JsonElement>()
            for ((_, a) in each) for ((k, v) in a) all[k] = JsonObject((all[k] as? JsonObject).orEmpty() + v.jsonObject)
            desk.answer(n, each.joinToString(" · ") { it.first }, all); nav.back()
        } }
    }
}

/** A permission, a menu in a terminal, or anything else with fixed choices. */
@Composable private fun ColumnScope.Choose(n: Need, open: Boolean) {
    val desk = desk; val nav = nav; val act = rememberAct()
    var text by rememberSaveable { mutableStateOf("") }
    // These need the computer: a list of cards to pick from, or a new setup for everyone.
    val there = n.spec.kind == "setup" || n.spec.cards != null
    Page {
        Asker(n)
        if (n.spec.detail.isNotBlank()) Code(n.spec.detail, Modifier.padding(top = 14.dp))
        n.spec.options.filter { it.scope.isNotBlank() }.map { it.scope }.distinct().forEach { Note(tr("Always allow covers: ", "อนุญาตเสมอ ครอบคลุม: ") + it, "shield", modifier = Modifier.padding(top = 12.dp)) }
        (n.spec.computer as? JsonObject)?.let { m ->
            fun num(k: String) = (m[k] as? JsonPrimitive)?.doubleOrNull ?: 0.0
            Panel(Modifier.padding(top = 14.dp)) {
                Item("Colab · " + (m["machine"] as? JsonPrimitive)?.contentOrNull.orEmpty().uppercase(), tr("For ${num("minutes").toInt()} minutes, then it stops by itself", "ใช้ ${num("minutes").toInt()} นาที แล้วปิดเอง"), { Sq("cloud") })
                Item(tr("At most %.1f units".format(num("most")), "ไม่เกิน %.1f หน่วย".format(num("most"))), tr("You have ${num("units").toInt()}", "คุณเหลือ ${num("units").toInt()} หน่วย"), { Sq("activity") })
            }
        }
        if (n.spec.trust == "hooks") Note(tr("Hooks can run outside the sandbox after you trust them. Look at them in the agent's terminal first.", "hooks รันนอก sandbox ได้หลังจากเชื่อถือ ดูรายการในเทอร์มินัลของเอเจนต์ก่อน"), "shield", c.warnFg, Modifier.padding(top = 14.dp))
        if (there) Note(tr("Look at this one on a computer: it changes more than fits here.", "รายการนี้ดูบนคอมจะเห็นครบกว่า"), "monitor", modifier = Modifier.padding(top = 14.dp))
        if (n.computer.isEmpty()) Note(tr("Its computer is not connected, so this can't be checked against what it asks. You can say no now, or allow it when it is on.", "คอมของเอเจนต์ไม่ได้เชื่อมต่ออยู่ จึงเทียบกับคำขอจริงบนเครื่องไม่ได้ ตอนนี้ปฏิเสธได้ ถ้าจะอนุญาตให้รอคอมเปิดก่อน"), "clock", modifier = Modifier.padding(top = 14.dp))
        if (n.computer.isNotEmpty() && (n.spec.options.any { it.reason } || n.spec.text || n.spec.options.isEmpty())) { Spacer(Modifier.height(16.dp)); Field(text, { text = it.take(2000) }, if (n.spec.options.any { it.reason }) tr("Reason if you say no (optional)", "เหตุผลถ้าไม่อนุญาต (ไม่บังคับ)") else tr("Type what the terminal asks for", "พิมพ์สิ่งที่เทอร์มินัลถาม"), lines = 2) }
    }
    if (!open) { Closed(); return }
    fun give(id: String?, label: String) = act.go(id ?: "text") { desk.answer(n, label, buildMap { if (id != null) put("choice", JsonPrimitive(id)); if (n.computer.isNotEmpty() && text.isNotBlank()) put("text", JsonPrimitive(text.trim())) }); nav.back() }
    Foot {
        if (n.spec.options.isEmpty() && n.computer.isNotEmpty()) Btn(tr("Send", "ส่ง"), Modifier.fillMaxWidth(), Look.Primary, "send", enabled = text.isNotBlank(), busy = act.busy != null) { give(null, text) }
        val yes = if (there) emptyList() else n.spec.options.filter { it.id !in NO && n.takes(it.id) }; val refuse = n.spec.options.filter { it.id in NO }
        // Trusting hooks is never the suggested choice.
        yes.forEachIndexed { i, o -> Btn(optionWord(n, o.id, o.label), Modifier.fillMaxWidth(), if (i == 0 && n.spec.trust != "hooks") (if (n.spec.kind == "permission") Look.Go else Look.Primary) else Look.Plain, busy = act.busy == o.id, enabled = act.busy == null || act.busy == o.id) { give(o.id, o.label) } }
        refuse.forEach { o -> Btn(optionWord(n, o.id, o.label), Modifier.fillMaxWidth(), Look.No, busy = act.busy == o.id, enabled = act.busy == null || act.busy == o.id) { give(o.id, o.label) } }
    }
}

/** A command an agent asks the owner to run: shown whole, run on the agent's own computer. */
@Composable private fun ColumnScope.RunIt(n: Need, open: Boolean) {
    val desk = desk; val nav = nav; val act = rememberAct()
    val run = n.spec.run ?: return
    val computer = state.boards[n.computer]?.computer.orEmpty()
    val t = n.terminal
    val started = t != null
    val running = t?.state == "running"
    Page {
        Asker(n)
        if (n.spec.detail.isNotBlank()) Txt(n.spec.detail, color = c.fgSoft, modifier = Modifier.padding(top = 8.dp))
        Code(run.command, Modifier.padding(top = 16.dp))
        Panel(Modifier.padding(top = 12.dp)) {
            Item(if (computer.isEmpty()) tr("Its computer is not connected", "คอมของเอเจนต์ไม่ได้เชื่อมต่ออยู่") else computer, if (computer.isEmpty()) tr("The command can run when it is on", "รันได้เมื่อคอมเครื่องนั้นเปิด") else tr("Runs on this computer, because ${plainName(n.agent)} is there", "รันบนเครื่องนี้ เพราะ ${plainName(n.agent)} อยู่ที่นี่"), { Sq("monitor") }, wrap = true)
            Item(run.cwd, tr("In this folder", "ในโฟลเดอร์นี้"), { Sq("folder") }, wrap = true)
            run.heli?.let { h -> Item(tr("Gives permission through Heli", "ให้สิทธิ์ผ่าน Heli"), (h.actions + h.folders).joinToString(", ") + (h.minutes?.let { tr(" · $it minutes", " · $it นาที") } ?: ""), { Sq("shield", c.warnFg) }, wrap = true) }
        }
        if (run.heli != null) Note(tr("This gives agents a permission on that computer until it runs out. Read the whole list and the command before you run it.", "คำสั่งนี้ให้สิทธิ์เอเจนต์บนคอมเครื่องนั้นจนกว่าจะหมดเวลา อ่านรายการและคำสั่งให้ครบก่อนรัน"), "shield", c.warnFg, Modifier.padding(top = 14.dp))
        else if (!started) Note(tr("It runs with your rights on that computer, and a program can do more than its line shows.", "คำสั่งรันด้วยสิทธิ์ของคุณบนคอมเครื่องนั้น และโปรแกรมอาจทำมากกว่าที่เห็นในคำสั่ง"), "shield", modifier = Modifier.padding(top = 14.dp))
        if (started) {
            Head(if (running) tr("Running on $computer", "กำลังรันบน $computer") else tr("Ended", "จบแล้ว") + (t?.exit?.let { tr(" with exit code $it", " ด้วยรหัส $it") } ?: "")) { Dot(if (running) c.warnFg else if (t?.exit == 0) c.okFg else c.dangerFg) }
            Terminal(watch(n.computer, "promptId", n.id), Modifier.heightIn(min = 160.dp, max = 380.dp))
            if (running) { Spacer(Modifier.height(10.dp)); Keys(n.computer, "promptId", n.id, open) }
            Note(tr("What the terminal shows is not sent to ${plainName(n.agent)}.", "ข้อความในเทอร์มินัลไม่ถูกส่งให้ ${plainName(n.agent)}"), "shield", modifier = Modifier.padding(top = 14.dp))
        }
    }
    if (!open) { Closed(); return }
    fun tell(choice: String, label: String) = act.go(choice) { desk.answer(n, label, mapOf("choice" to JsonPrimitive(choice))); nav.back() }
    Foot {
        if (!started) {
            Btn(if (computer.isEmpty()) tr("Run it", "รันคำสั่ง") else tr("Run on $computer", "รันบน $computer"), Modifier.fillMaxWidth(), Look.Go, "play", enabled = n.canRun, busy = act.busy == "run") { act.go("run") { desk.run(n) } }
            Btn(tr("Decline", "ไม่รัน"), Modifier.fillMaxWidth(), Look.No, busy = act.busy == "decline") { tell("decline", "Declined") }
        } else {
            Btn(tr("Done, tell ${plainName(n.agent)}", "เสร็จแล้ว บอก ${plainName(n.agent)}"), Modifier.fillMaxWidth(), Look.Primary, "check", busy = act.busy == "done") { tell("done", "Done") }
            Acts {
                Btn(tr("It didn't work", "ไม่สำเร็จ"), Modifier.weight(1f), busy = act.busy == "failed") { tell("failed", "It didn't work") }
                if (running) Btn(tr("Stop it", "หยุดคำสั่ง"), Modifier.weight(1f), Look.No, "stop", busy = act.busy == "stop") { act.go("stop") { desk.order(n.computer, "run.stop", "promptId" to JsonPrimitive(n.id)) } }
            }
        }
    }
}
