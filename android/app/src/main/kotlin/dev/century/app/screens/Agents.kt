package dev.century.app.screens

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import dev.century.app.*
import dev.century.app.ui.*

@Composable fun Agents() {
    val s = state
    var show by rememberSaveable { mutableStateOf("") }
    val all = remember(s.boards, s.kept.details, s.needs, s.offline) { s.everyone() }
    val list = all.filter { show.isEmpty() || it.mood.name == show }
    Column(Modifier.fillMaxSize()) {
        Top(tr("Agents", "เอเจนต์")); Offline()
        if (all.isEmpty()) { if (!s.loaded && !s.offline) Bones() else Empty("people", tr("No agents yet", "ยังไม่มีเอเจนต์"), tr("Start one in Century on a computer.", "เริ่มเอเจนต์ใน Century บนคอมก่อน")); return }
        Chips(Modifier.padding(bottom = 4.dp)) { Chip(tr("Everyone", "ทั้งหมด"), show.isEmpty()) { show = "" }; for (m in listOf(Mood.Needs, Mood.Working, Mood.Ready)) { val n = all.count { it.mood == m }; if (n > 0) Chip(moodWord(m) + " $n", show == m.name) { show = if (show == m.name) "" else m.name } } }
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(16.dp, 0.dp, 16.dp, 24.dp)) {
            for ((device, rows) in list.groupBy { it.deviceId }.toList().sortedBy { (_, l) -> l.minOf { it.mood } }) {
                val takes = device in s.boards; val on = rows.any { it.mood != Mood.Off }
                Head(rows.first().device) { Txt(if (!on) tr("Offline", "ออฟไลน์") else if (takes) tr("Takes orders", "รับคำสั่งได้") else tr("Online", "ออนไลน์"), Type.small, c.fgMuted); Dot(if (on) c.okFg else c.fgFaint) }
                Panel { rows.forEach { w -> Item(plainName(w.name), listOfNotNull(moodWord(w.mood), w.provider.ifBlank { null }, w.spaces.mapNotNull { s.kept.details[it]?.space?.name }.joinToString(", ").ifBlank { null }).joinToString(" · "), { FaceOf(w.name, tone(w.mood)) }) } }
            }
        }
    }
}
