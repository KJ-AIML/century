package dev.century.app.screens

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import dev.century.app.*
import dev.century.app.ui.*
import dev.century.core.*

/** Channels with posts the owner has not seen, those that name the owner first. */
private fun DeskState.fresh() = kept.details.values.flatMap { d -> d.shown.filter { it.kind == "chat" }.map { Triple(d, it, unread(it.id)) } }.filter { it.third.posts > 0 }.sortedWith(compareBy({ it.third.named == 0 }, { -it.third.posts }))
private fun DeskState.done(since: Long) = cards().filter { it.card.stage == "review" && it.card.updatedAt >= since }.sortedByDescending { it.card.updatedAt }
fun DeskState.news(since: Long) = needs.isNotEmpty() || done(since).isNotEmpty() || fresh().isNotEmpty()

/** What happened while the owner was away. */
@Composable fun CatchupPage(since: Long, until: Long, on: List<String>) {
    val s = state; val nav = nav
    val needs = s.needs; val done = remember(s.kept.details) { s.done(since) }; val fresh = remember(s.kept) { s.fresh() }
    val gone = remember(s.boards, s.kept.details) { s.everyone().filter { it.id in on && it.mood == Mood.Off } }
    val min = ((until - since) / 60_000).toInt()
    val long = if (min >= 2880) tr("${min / 1440} days", "${min / 1440} วัน") else tr("${min / 60} h ${min % 60} min", "${min / 60} ชม. ${min % 60} นาที")
    Column(Modifier.fillMaxSize()) {
        Top(tr("While you were away", "ตอนคุณไม่อยู่"), tr("You were away $long", "คุณไม่อยู่ $long"), { nav.back() }, close = true); Offline()
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(16.dp, 0.dp, 16.dp, 24.dp)) {
            if (needs.isNotEmpty()) { Head(tr("Needs you", "รอคุณ") + " ${needs.size}"); Panel { needs.take(6).forEach { n -> Item(needTitle(n), listOfNotNull(kindOf(n).word, s.kept.details[n.spaceId]?.space?.name).joinToString(" · "), { FaceOf(n.agent) }, { nav.open(Go.Ask(n.id)) }) } } }
            if (done.isNotEmpty()) { Head(tr("Done, ready to check", "เสร็จแล้ว รอตรวจ") + " ${done.size}"); Panel { done.take(6).forEach { w -> Item(w.card.title, listOf(plainName(w.card.assignee), w.space.space.name).filter { it.isNotBlank() }.joinToString(" · "), { FaceOf(w.card.assignee) }, { nav.open(Go.Card(w.space.space.id, w.card.id)) }) } } }
            if (fresh.isNotEmpty()) { Head(tr("New messages", "ข้อความใหม่")); Panel { fresh.take(8).forEach { (d, ch, u) ->
                val last = s.kept.threads[ch.id]?.shown.orEmpty().lastOrNull { !isMe(it.author) }
                Item("# ${ch.name}", last?.let { plainName(it.author) + ": " + shownBody(it.body).lineSequence().firstOrNull { l -> l.isNotBlank() }.orEmpty().replace(Regex("[*`#>]+"), "").trim() }.orEmpty(), { Mark(placeMark(d.space.name)) }, { nav.open(Go.Channel(d.space.id, ch.id)) }, trail = { Badge(if (u.named > 0) u.named else u.posts, u.named > 0) })
            } } }
            if (gone.isNotEmpty()) { Head(tr("Stopped", "หยุดทำงาน")); Panel { gone.take(8).forEach { w -> Item(plainName(w.name), listOf(w.live?.statusReason?.ifBlank { null } ?: tr("Not running now", "ตอนนี้ไม่ได้ทำงาน"), tr("on ${w.device}", "บน ${w.device}")).joinToString(" · "), { FaceOf(w.name, tone(w.mood)) }, { nav.open(Go.Agent(w.id)) }) } } }
            if (needs.isEmpty() && done.isEmpty() && fresh.isEmpty() && gone.isEmpty()) Empty("check", tr("You have seen it all", "ดูครบแล้ว"), "", c.okFg)
        }
        if (needs.isNotEmpty()) Foot { Btn(tr("Open Needs you", "เปิดรายการรอคุณ"), Modifier.fillMaxWidth(), Look.Primary) { nav.go(Tab.Needs) } }
    }
}
