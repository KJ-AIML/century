package dev.century.app.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import dev.century.app.*
import dev.century.app.ui.*
import dev.century.core.DeskState
import dev.century.core.SpaceDetail
import dev.century.core.Unread

private fun DeskState.unreadIn(d: SpaceDetail): Unread = d.channels.filter { it.kind == "chat" && !it.archived }.map { unread(it.id) }.let { l -> Unread(l.sumOf { it.posts }, l.sumOf { it.named }) }

@Composable fun Spaces(first: String = "") {
    val s = state
    val rows = s.kept.spaces
    var at by rememberSaveable { mutableStateOf(first) }
    val space = rows.firstOrNull { it.id == at } ?: rows.firstOrNull()
    if (space == null) {
        Column { Top("Space"); Offline(); if (!s.loaded && !s.offline) Bones() else Empty("stack", tr("No Spaces yet", "ยังไม่มี Space"), tr("Make a Space in Century on a computer that uses this relay. It appears here by itself.", "สร้าง Space ใน Century บนคอมที่ใช้ relay นี้ แล้วจะขึ้นที่นี่เอง")) }
        return
    }
    Row(Modifier.fillMaxSize()) {
        Column(Modifier.width(76.dp).fillMaxHeight().background(c.bgRail).verticalScroll(rememberScrollState()).statusBarsPadding().padding(vertical = 10.dp), Arrangement.spacedBy(12.dp), Alignment.CenterHorizontally) {
            for (r in rows) {
                val d = s.kept.details[r.id]
                val u = remember(s.kept.threads, s.kept.read, d) { d?.let { s.unreadIn(it) } ?: Unread(0, 0) }
                val on = r.id == space.id
                Box(Modifier.size(76.dp, 50.dp).selectable(on, role = Role.Tab) { at = r.id }.semantics { contentDescription = r.name + if (u.named > 0) tr(", ${u.named} for you", " เรียกคุณ ${u.named}") else if (u.posts > 0) tr(", new posts", " มีข้อความใหม่") else "" }) {
                    if (on || u.posts > 0) Box(Modifier.align(Alignment.CenterStart).size(4.dp, if (on) 34.dp else 8.dp).background(c.fgDefault, RoundedCornerShape(0.dp, 3.dp, 3.dp, 0.dp)))
                    Box(Modifier.align(Alignment.Center).size(50.dp).clip(RoundedCornerShape(16.dp)).background(if (on) c.accent else c.bgInset).clearAndSetSemantics {}, Alignment.Center) { Txt(placeMark(r.name), Type.strong, if (on) c.onAccent else c.fgSoft, max = 1) }
                    if (u.named > 0) Badge(u.named, modifier = Modifier.align(Alignment.BottomEnd).offset((-8).dp, 3.dp))
                }
            }
        }
        Box(Modifier.width(1.dp).fillMaxHeight().background(c.borderSubtle))
        Column(Modifier.weight(1f)) { s.kept.details[space.id]?.let { Inside(it) } ?: run { Top(space.name); Bones() } }
    }
}

@Composable private fun Inside(d: SpaceDetail) {
    val s = state; val nav = nav
    val here = remember(s.boards, s.kept.details, s.needs) { s.everyone().filter { d.space.id in it.spaces } }
    val on = here.filter { it.mood != Mood.Off }
    val computers = on.map { it.deviceId }.distinct().size
    Top(d.space.name, tr(many(computers, "computer") + " · " + many(on.size, "agent"), "$computers เครื่อง · ${on.size} เอเจนต์")) { SearchBtn() }
    Offline()
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(8.dp, 0.dp, 8.dp, 16.dp)) {
        item { Group(tr("Channels", "ห้อง")) }
        items(d.shown.filter { it.kind == "chat" }, { it.id }) { ch ->
            val u = s.unread(ch.id)
            Line("hash", ch.name, bold = u.posts > 0, end = { if (u.posts > 0) Badge(if (u.named > 0) u.named else u.posts, u.named > 0) }) { nav.open(Go.Channel(d.space.id, ch.id)) }
        }
        item {
            val open = d.boardCards.count { it.stage != "done" }; val issues = d.issues.count { it.status !in SETTLED }
            val asks = s.boards.values.sumOf { b -> val here = b.spaces.filter { it.spaceId == d.space.id }.map { it.workspaceId }; b.memory.count { it.workspaceId in here } }
            Group(tr("In this Space", "ใน Space นี้"))
            Line("board", tr("Board", "บอร์ด"), end = { Count(open) }) { nav.go(Tab.Board); nav.place = d.space.id }
            Line("flag", tr("Issues", "Issue"), end = { Count(issues) }) { nav.open(Go.Issues(d.space.id)) }
            Line("box", tr("Shared files", "ไฟล์ที่แชร์"), end = { Count(d.files.size) }) { nav.open(Go.Files(d.space.id)) }
            Line("bookmark", tr("Project memory", "ความจำของโปรเจกต์"), end = { if (asks > 0) Badge(asks) }) { nav.open(Go.Memory(d.space.id)) }
            Line("people", tr("Computers and agents", "คอมและเอเจนต์")) { nav.open(Go.People(d.space.id)) }
        }
        item { Group(tr("Agents", "เอเจนต์")) }
        if (here.isEmpty()) item { Txt(tr("No agents here yet.", "ยังไม่มีเอเจนต์ที่นี่"), Type.small, c.fgMuted, Modifier.padding(12.dp, 6.dp)) }
        items(here, { it.id }) { w -> Line(null, plainName(w.name), lead = { FaceOf(w.name, tone(w.mood), 24.dp, c.bgCanvas) }, end = { Txt(moodWord(w.mood), Type.small, if (w.mood == Mood.Off) c.fgMuted else tone(w.mood)) }) { nav.open(Go.Agent(w.id)) } }
    }
}

@Composable private fun Count(n: Int) { if (n > 0) Txt("$n", Type.small, c.fgMuted) }
@Composable private fun Group(text: String) = Txt(text, Type.label, c.fgMuted, Modifier.padding(12.dp, 14.dp, 12.dp, 4.dp))
@Composable private fun Line(icon: String?, text: String, bold: Boolean = false, lead: (@Composable () -> Unit)? = null, end: @Composable () -> Unit = {}, onClick: () -> Unit) =
    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).clickable(role = Role.Button, onClick = onClick).heightIn(min = 48.dp).padding(12.dp, 6.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        if (lead != null) lead() else if (icon != null) Ico(icon, 18.dp, c.fgMuted)
        Txt(text, if (bold) Type.strong else Type.body, if (bold || lead != null) c.fgDefault else c.fgSoft, Modifier.weight(1f), 1); end()
    }

/** Says when what is on the screen is old, and why. */
@Composable fun Offline(modifier: Modifier = Modifier) {
    val s = state
    if (!s.offline && !s.refused) return
    val shape = RoundedCornerShape(12.dp)
    Row(modifier.fillMaxWidth().padding(16.dp, 0.dp, 16.dp, 10.dp).clip(shape).background(if (s.refused) c.dangerBg else c.bgRaised).border(1.dp, c.borderSubtle, shape).padding(14.dp, 11.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
        Ico(if (s.refused) "alert" else "cloud", 18.dp, if (s.refused) c.dangerFg else c.fgIcon)
        Txt(if (s.refused) tr("The relay's password changed. Sign out in You, then sign in again.", "รหัสของ relay เปลี่ยนแล้ว ออกจาก relay ในหน้า คุณ แล้วเข้าใหม่") else tr("Not connected. You see what was here last.", "ไม่ได้เชื่อมต่อ ดูของเดิมได้"), Type.small, modifier = Modifier.weight(1f))
        if (!s.refused && s.kept.heardAt > 0) Txt(ago(s.kept.heardAt), Type.small, c.fgMuted)
    }
}
