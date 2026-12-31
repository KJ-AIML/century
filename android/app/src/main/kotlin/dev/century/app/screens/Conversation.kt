package dev.century.app.screens

import android.content.ClipData
import android.graphics.BitmapFactory
import android.net.Uri
import android.provider.OpenableColumns
import android.util.LruCache
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.core.animate
import androidx.compose.foundation.gestures.*
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChange
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.IntOffset
import kotlin.math.roundToInt
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.ClipEntry
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import dev.century.app.*
import dev.century.app.ui.*
import dev.century.core.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** What is typed and attached but not sent, by channel. Lives as long as the app. */
private class Draft { var text by mutableStateOf(TextFieldValue()); val files = mutableStateListOf<Attachment>(); var reply by mutableStateOf<Message?>(null); var sending by mutableIntStateOf(0) }
private val drafts = HashMap<String, Draft>()
/** Words that could not be sent, put where they can be sent again. What was typed there stays. */
fun keepDraft(channel: String, text: String) { val d = drafts.getOrPut(channel) { Draft() }; if (d.text.text.isBlank()) d.text = TextFieldValue(text, TextRange(text.length)) }

private sealed interface Row { val key: String
    data class Post(val m: Message, val head: Boolean, val done: Marker.Status?, val need: Need?, val sent: Boolean) : Row { override val key get() = m.id }
    data class Mine(val p: Pending) : Row { override val key get() = "p" + p.post.id }
    data class Day(val at: Long) : Row { override val key get() = "d$at" } }

private fun rows(posts: List<Message>, waiting: List<Pending>, needs: Map<String, Need>): List<Row> {
    val done = posts.mapNotNull { m -> (marker(m.body) as? Marker.Status)?.takeIf { m.sessionId != null } }.associateBy { it.id }
    val sent = posts.mapNotNull { m -> (marker(m.body) as? Marker.Answer)?.takeIf { m.sessionId == null }?.id }.toSet()
    val out = ArrayList<Row>()
    var last: Message? = null
    for (m in posts) {
        val k = marker(m.body)
        // Answers and outcomes are shown on the request they belong to.
        if (k is Marker.Answer || k is Marker.Status || m.sessionId == null && "```century-answers" in m.body) continue
        if (last == null || date(last.createdAt) != date(m.createdAt)) out += Row.Day(m.createdAt)
        val same = last != null && last.author == m.author && last.sessionId == m.sessionId && m.createdAt - last.createdAt < 300_000 && k == null && m.kind == "note" && m.replyTo == null && out.last() !is Row.Day
        out += Row.Post(m, !same, (k as? Marker.Request)?.let { done[it.id] }, (k as? Marker.Request)?.let { needs[it.id] }, (k as? Marker.Request)?.id in sent)
        last = m
    }
    waiting.filter { p -> posts.none { it.id == p.post.id } && (p.error.isNotEmpty() || choiceOf(p.post.body) == null) }.forEach { out += Row.Mine(it) }
    return out.asReversed()
}

/**
 * A channel. On a phone it can be pulled aside: to the right for the list of channels, to the left for who
 * is in it. The buttons at the top do the same.
 */
@Composable fun Conversation(space: String, id: String) {
    if (LocalWide.current) { Talk(space, id); return }
    val nav = nav; val focus = LocalFocusManager.current
    BoxWithConstraints(Modifier.fillMaxSize().clipToBounds()) {
        val far = maxWidth - 64.dp; val open = with(LocalDensity.current) { far.toPx() }
        var x by remember { mutableFloatStateOf(0f) }
        var speed by remember { mutableFloatStateOf(0f) }; var turn by remember { mutableIntStateOf(0) }
        LaunchedEffect(nav.side, turn, open) { if (nav.side != 0) focus.clearFocus(); val v = speed; speed = 0f; animate(x, nav.side * open, v) { at, _ -> x = at } }
        val side by remember { derivedStateOf { if (x > 0.5f) 1 else if (x < -0.5f) -1 else 0 } }
        val drag = rememberDraggableState { d -> x = (x + d).coerceIn(if (nav.side > 0) 0f else -open, if (nav.side < 0) 0f else open) }
        Box(Modifier.fillMaxSize().draggable(drag, Orientation.Horizontal, onDragStopped = { v ->
            speed = v
            nav.side = if (v > 900) (if (nav.side < 0) 0 else 1) else if (v < -900) (if (nav.side > 0) 0 else -1) else if (x > open * .45f) 1 else if (x < -open * .45f) -1 else 0
            turn++
        })) {
            if (side > 0) Box(Modifier.width(far).fillMaxHeight()) { Spaces(space) }
            if (side < 0) Box(Modifier.align(Alignment.CenterEnd).width(far).fillMaxHeight()) { MembersPage(space, id, false) }
            val line = c.borderStrong
            Box(Modifier.fillMaxSize().offset { IntOffset(x.roundToInt(), 0) }.background(c.bgCanvas).drawWithContent { drawContent(); if (side != 0) drawRect(line, androidx.compose.ui.geometry.Offset(if (side > 0) 0f else size.width - 1.dp.toPx(), 0f), size.copy(width = 1.dp.toPx())) }) {
                Talk(space, id)
                if (nav.side != 0) Box(Modifier.fillMaxSize().clickable(remember { MutableInteractionSource() }, null, onClickLabel = tr("Back to the channel", "กลับไปที่ห้อง")) { nav.side = 0 })
            }
        }
    }
}

/** Pulled to the left, a message is answered. */
@Composable private fun Pulled(on: () -> Unit, content: @Composable () -> Unit) {
    val far = with(LocalDensity.current) { 64.dp.toPx() }; val scope = rememberCoroutineScope(); val feel = LocalHapticFeedback.current; val act by rememberUpdatedState(on)
    var x by remember { mutableFloatStateOf(0f) }
    Box(Modifier.pointerInput(far) { awaitEachGesture {
        val down = awaitFirstDown(false)
        // To the right is not taken, so it pulls the whole channel.
        val start = awaitHorizontalTouchSlopOrCancellation(down.id) { ch, over -> if (over < 0) { ch.consume(); x = over } } ?: return@awaitEachGesture
        var felt = false
        val whole = horizontalDrag(start.id) { ch -> x = (x + ch.positionChange().x).coerceIn(-far * 1.4f, 0f); ch.consume(); if (!felt && x <= -far) { felt = true; feel.performHapticFeedback(HapticFeedbackType.GestureThresholdActivate) } }
        if (whole && x <= -far) act()
        scope.launch { animate(x, 0f) { at, _ -> x = at } }
    } }) {
        if (x < -8f) Ico("corner", 20.dp, if (x <= -far) c.accentFg else c.fgMuted, Modifier.align(Alignment.CenterEnd).padding(end = 12.dp))
        Box(Modifier.offset { IntOffset(x.roundToInt(), 0) }) { content() }
    }
}

@Composable private fun Talk(space: String, id: String) {
    val s = state; val desk = desk; val nav = nav
    val d = s.kept.details[space]; val ch = d?.channels?.firstOrNull { it.id == id }
    val thread = s.kept.threads[id]
    val here = remember(s.boards, s.kept.details, s.needs) { s.everyone().filter { space in it.spaces } }
    val list = remember(thread, s.kept.outbox, s.needs) { rows(thread?.shown.orEmpty(), s.kept.outbox.filter { it.channelId == id }, s.needs.associateBy { it.id }) }
    val scroll = rememberLazyListState()
    val scope = rememberCoroutineScope()
    val draft = remember(id) { drafts.getOrPut(id) { Draft() } }
    var chosen by remember { mutableStateOf<Message?>(null) }
    // Who is in this channel, not only in its Space. Until the relay says so, everyone in the Space.
    val members by produceState<Map<String, String>?>(null, id, s.kept.details[space]?.devices) { desk.inside(space, id)?.let { value = it } }
    val hearers = remember(here, members) { hearers(here, members) }
    val waiting = remember(s.kept.outbox) { s.kept.outbox.filter { it.error.isEmpty() }.mapNotNull { choiceOf(it.post.body) } }
    val chosenFor = remember(thread, waiting) { (thread?.choices.orEmpty() + waiting).associateBy { it.id } }
    LaunchedEffect(id) { desk.pull(space, id) }
    // Seen when its newest post is on the screen.
    LaunchedEffect(thread?.seq, scroll.firstVisibleItemIndex == 0) { if (scroll.firstVisibleItemIndex == 0) desk.seen(id) }
    val newest = list.firstOrNull()?.key
    LaunchedEffect(newest) { if (scroll.firstVisibleItemIndex <= 2) scroll.animateScrollToItem(0) }
    val atEnd by remember { derivedStateOf { val i = scroll.layoutInfo; i.totalItemsCount > 0 && (i.visibleItemsInfo.lastOrNull()?.index ?: 0) >= i.totalItemsCount - 4 } }
    LaunchedEffect(atEnd, thread?.messages?.size) { if (atEnd && thread?.older == true) desk.older(space, id) }

    Column(Modifier.fillMaxSize()) {
        val inside = here.filter { w -> members?.let { w.id in it } != false }
        val working = inside.count { it.mood == Mood.Working }
        Top("# " + (ch?.name ?: ""), listOfNotNull(d?.space?.name, tr(many(inside.size, "agent"), "${inside.size} เอเจนต์"), if (working > 0) tr("$working working", "กำลังทำ $working") else null).joinToString(" · "), { nav.back() }) {
            IconBtn("people", tr("Who is here", "ใครอยู่ในห้อง")) { nav.open(Go.Members(space, id)) }
        }
        Offline()
        if (thread == null) Box(Modifier.weight(1f)) { if (s.offline) Empty("cloud", tr("Not connected", "ไม่ได้เชื่อมต่อ"), tr("This conversation has not been read on this phone yet.", "ยังไม่เคยเปิดห้องนี้บนมือถือ")) else Bones() }
        else if (list.isEmpty()) Box(Modifier.weight(1f)) { Empty("chat", tr("Nothing here yet", "ยังไม่มีข้อความ"), tr("Write the first message. Use @ to ask an agent.", "เริ่มพิมพ์ได้เลย ใช้ @ เพื่อสั่งเอเจนต์")) }
        else LazyColumn(Modifier.weight(1f).fillMaxWidth(), scroll, PaddingValues(16.dp, 8.dp), reverseLayout = true) {
            items(list, { it.key }, { it::class }) { r -> when (r) {
                is Row.Day -> Txt(date(r.at), Type.tiny, c.fgMuted, Modifier.fillMaxWidth().padding(vertical = 12.dp), align = androidx.compose.ui.text.style.TextAlign.Center)
                is Row.Post -> Pulled({ draft.reply = r.m }) { Post(space, id, r, thread.shown, hearers, chosenFor[r.m.id], waiting.any { it.id == r.m.id }) { chosen = r.m } }
                is Row.Mine -> Waiting(r.p)
            } }
            if (thread.older) item { Txt(tr("Reading older posts", "กำลังอ่านข้อความเก่า"), Type.small, c.fgMuted, Modifier.fillMaxWidth().padding(16.dp), align = androidx.compose.ui.text.style.TextAlign.Center) }
        }
        Composer(space, id, ch?.name.orEmpty(), inside, draft, { reach(it, hearers, ch?.turns, draft.reply) }) {
            desk.write(space, id, it, hearers, draft.reply, draft.files.toList())
            draft.text = TextFieldValue(); draft.files.clear(); draft.reply = null
            scope.launch { scroll.scrollToItem(0) }
        }
    }
    chosen?.let { m ->
        val clip = LocalClipboard.current
        Sheet({ chosen = null }) {
            Txt(shownBody(m.body).ifBlank { author(m.author) }, Type.small, c.fgMuted, Modifier.padding(8.dp, 0.dp, 8.dp, 8.dp), 2)
            MenuRow(tr("Reply", "ตอบกลับ"), "corner") { draft.reply = m; chosen = null }
            MenuRow(tr("Copy text", "คัดลอกข้อความ"), "copy") { scope.launch { clip.setClipEntry(ClipEntry(ClipData.newPlainText("Century", shownBody(m.body)))) }; chosen = null }
        }
    }
}

@Composable private fun Post(space: String, channel: String, r: Row.Post, all: List<Message>, agents: List<Hearer>, choice: Choice?, going: Boolean, onHold: () -> Unit) {
    val m = r.m; val nav = nav
    val request = marker(m.body) as? Marker.Request
    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp)).combinedClickable(onLongClick = onHold, onLongClickLabel = tr("More", "เพิ่มเติม"), onClick = {}).padding(top = if (r.head) 12.dp else 2.dp, bottom = 2.dp), Arrangement.spacedBy(12.dp)) {
        Box(Modifier.width(36.dp)) { if (r.head) { if (m.sessionId != null) FaceOf(m.author) else if (isMe(m.author)) Me() else Mark(mark(m.author)) } }
        Column(Modifier.weight(1f), Arrangement.spacedBy(4.dp)) {
            if (r.head) Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                Txt(author(m.author), Type.strong, max = 1, modifier = Modifier.weight(1f, false)); Txt(clock(m.createdAt), Type.small, c.fgMuted)
                if (request == null) when (m.kind) {
                    "result" -> Tag(tr("Result", "ผลลัพธ์"), c.okFg, c.okBg, "check"); "handoff" -> Tag(tr("Handoff", "ส่งต่องาน"), c.infoFg, c.infoBg)
                    "decision" -> Tag(tr("Decision", "ตัดสินใจแล้ว"), c.infoFg, c.infoBg); "question" -> if (m.sessionId != null) Tag(tr("Question", "คำถาม"), c.warnFg, c.warnBg, "ask")
                }
            }
            (m.replyTo ?: m.quoteOf)?.let { to -> all.firstOrNull { it.id == to }?.let { q -> Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) { Ico("corner", 14.dp, c.fgMuted); Txt(author(q.author) + ": " + shownBody(q.body).lineSequence().firstOrNull().orEmpty(), Type.small, c.fgMuted, max = 1) } } }
            val text = remember(m.body) { shownBody(m.body) }
            if (request == null && text.isNotBlank()) Rich(text)
            m.attachments.forEach { Attached(space, channel, it) }
            if (m.sessionId == null && routeOf(m.body)?.by == "ask") Taker(space, channel, m, all, agents, choice, going)
            if (request != null) {
                val need = r.need ?: Need(request.id, request.spec, m.sessionId.orEmpty(), m.author, m.createdAt, space, channel, m.id)
                val open = r.need != null && r.done == null
                Panel(Modifier.padding(top = 2.dp), pad = true) {
                    val k = kindOf(need)
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) { Ico(k.icon, 14.dp, if (open) c.warnFg else c.fgMuted); Txt(k.word, Type.small, if (open) c.warnFg else c.fgMuted) }
                    Txt(needTitle(need), Type.strong, modifier = Modifier.padding(top = 2.dp))
                    if (open) { Spacer(Modifier.height(10.dp)); Quick(need) } else Row(Modifier.padding(top = 6.dp), Arrangement.spacedBy(6.dp)) {
                        Ico(if (r.done?.status == "answered") "check" else "clock", 15.dp, c.fgMuted)
                        Txt(if (r.done?.status == "answered") listOf(tr("Answered: ", "ตอบแล้ว: ") + r.done.label, r.done.device).filter { it.isNotEmpty() }.joinToString(" · ") else if (r.done != null) tr("Closed without an answer here", "ปิดไปแล้วโดยไม่ได้ตอบที่นี่") else if (r.sent) tr("Answered, waiting for its computer", "ตอบแล้ว รอคอมของเอเจนต์") else tr("Closed", "ปิดไปแล้ว"), Type.small, c.fgMuted)
                    }
                }
            }
        }
    }
}

/** Under a post that named no one: who should take it, or who was asked to. */
@Composable private fun Taker(space: String, channel: String, m: Message, all: List<Message>, agents: List<Hearer>, choice: Choice?, going: Boolean) {
    val desk = desk
    if (choice != null) {
        // Not asked yet: it still has to reach the relay.
        if (going) { Txt(if (state.offline) tr("Your choice is not sent. It goes by itself when you are back online.", "ยังไม่ได้ส่งคนที่เลือก จะส่งเองเมื่อมีเน็ต") else tr("Sending", "กำลังส่ง"), Type.small, c.fgMuted); return }
        val names = choice.to.mapNotNull { id -> agents.firstOrNull { it.id == id }?.let { plainName(it.name) } }
        if (choice.everyone) Txt(tr("Asked everyone", "ขอให้ทุกคนรับเรื่องนี้"), Type.small, c.fgMuted)
        else if (names.isNotEmpty()) Txt(tr("Asked ${names.joinToString()}", "ขอให้ ${names.joinToString()} รับเรื่องนี้"), Type.small, c.fgMuted)
        return
    }
    val here = agents.filter { it.inChannel != false }.sortedByDescending { it.onCall }
    if (here.isEmpty() || all.any { it.sessionId != null && it.replyTo == m.id }) return
    var more by remember { mutableStateOf(false) }
    Txt(tr("Who should take this?", "ใครควรรับเรื่องนี้?"), Type.small, c.fgMuted, Modifier.padding(top = 6.dp, bottom = 2.dp))
    Acts {
        // With one more than fits, the button for the rest would take that one's place.
        val shown = if (more || here.size <= 7) here else here.take(6)
        shown.forEach { a -> Btn(plainName(a.name), small = true) { desk.choose(space, channel, m.id, listOf(a)) } }
        if (shown.size < here.size) Btn(tr("${here.size - shown.size} more", "อีก ${here.size - shown.size} ตัว"), small = true) { more = true }
        Btn(tr("Everyone", "ทุกคน"), small = true) { desk.choose(space, channel, m.id, emptyList()) }
    }
}

private fun notHere(names: List<String>) = names.joinToString { plainName(it) }.let { tr("$it is not in this channel", "$it ไม่ได้อยู่ในห้องนี้") }

/** The agents of a Space as the rules for posts see them. One whose computer is in the channel but does not report to the Space counts too. */
fun hearers(here: List<Who>, inChannel: Map<String, String>?) = here.map { Hearer(it.id, it.name, it.mood != Mood.Off, inChannel?.let { l -> it.id in l }) } +
    inChannel.orEmpty().filterKeys { id -> here.none { it.id == id } }.map { (id, name) -> Hearer(id, name, onCall = false) }

@Composable private fun Waiting(p: Pending) = Row(Modifier.fillMaxWidth().padding(top = 12.dp), Arrangement.spacedBy(12.dp)) {
    val desk = desk
    Me()
    Column(Modifier.weight(1f), Arrangement.spacedBy(4.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) { Txt(tr("You", "คุณ"), Type.strong); Txt(clock(p.at), Type.small, c.fgMuted) }
        Rich(shownBody(p.post.body), c.fgSoft)
        if (p.error.isEmpty()) Row(horizontalArrangement = Arrangement.spacedBy(7.dp), verticalAlignment = Alignment.CenterVertically) { Ico("clock", 15.dp, c.fgMuted); Txt(if (state.offline) tr("Not sent. It goes by itself when you are back online.", "ยังไม่ได้ส่ง จะส่งเองเมื่อมีเน็ต") else tr("Sending", "กำลังส่ง"), Type.small, c.fgMuted) }
        else { Note(tr("Not sent: ", "ส่งไม่ได้: ") + p.error, "alert", c.dangerFg); Acts { Btn(tr("Try again", "ลองอีกครั้ง"), small = true) { desk.again(p.post.id) }; Btn(tr("Remove", "ลบ"), small = true, look = Look.No) { desk.drop(p.post.id) } } }
    }
}

private val pictures = object : LruCache<String, ImageBitmap>(48 * 1024) { override fun sizeOf(key: String, value: ImageBitmap) = value.width * value.height * 4 / 1024 }
private fun decode(bytes: ByteArray, side: Int): ImageBitmap? {
    val o = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, o)
    if (o.outWidth <= 0) return null
    // A small file can hold a huge picture: only what the screen needs is unpacked.
    o.inJustDecodeBounds = false; o.inSampleSize = 1
    while (maxOf(o.outWidth, o.outHeight) / o.inSampleSize > side) o.inSampleSize *= 2
    return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, o)?.asImageBitmap()
}

@Composable fun Attached(space: String, channel: String, a: Attachment) {
    val desk = desk
    val picture = a.mime.startsWith("image/")
    var big by remember { mutableStateOf(false) }
    if (picture) {
        val shown by produceState(pictures.get(a.id), a.id) { if (value == null) value = withContext(Dispatchers.IO) { runCatching { decode(desk.relay.file(space, channel, a.id), 1600) }.getOrNull() }?.also { pictures.put(a.id, it) } }
        val img = shown
        val shape = RoundedCornerShape(12.dp)
        if (img != null) {
            Image(img, a.name, Modifier.widthIn(max = 320.dp).heightIn(max = 260.dp).clip(shape).border(1.dp, c.borderSubtle, shape).clickable { big = true }, contentScale = ContentScale.Fit)
            if (big) Dialog({ big = false }, DialogProperties(usePlatformDefaultWidth = false)) { Box(Modifier.fillMaxSize().background(Color.Black).clickable { big = false }, Alignment.Center) { Image(img, a.name, Modifier.fillMaxSize(), contentScale = ContentScale.Fit) } }
            return
        }
    }
    val shape = RoundedCornerShape(12.dp); val act = rememberAct(); val context = LocalContext.current
    Row(Modifier.fillMaxWidth().clip(shape).background(c.bgSurface).border(1.dp, c.borderSubtle, shape).clickable(act.busy == null, tr("Open the file", "เปิดไฟล์"), Role.Button) { act.go { openWith(context, desk, space, channel, a) } }.heightIn(min = 48.dp).padding(14.dp, 11.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) { if (act.busy != null) androidx.compose.material3.CircularProgressIndicator(Modifier.size(17.dp), c.fgIcon, 2.dp) else Ico(if (picture) "image" else "file", 17.dp); Txt(a.name, Type.code, max = 1, modifier = Modifier.weight(1f)); Txt(size(a.size), Type.small, c.fgMuted) }
}

@Composable private fun Composer(space: String, id: String, name: String, here: List<Who>, draft: Draft, to: (String) -> Reach, send: (String) -> Unit) {
    val desk = desk; val app = App.me; val context = LocalContext.current
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        // The upload goes on when the person leaves the page; the draft keeps it.
        for (u in uris.take(MOST_FILES - draft.files.size)) { draft.sending++; app.scope.launch(Dispatchers.IO) {
            val done = runCatching { upload(context.applicationContext, desk, space, id, given(context, u) ?: throw OrderError("")) }
            withContext(Dispatchers.Main) { draft.sending--; done.onSuccess { draft.files += it }.onFailure { app.notice = said(it) } }
        } }
    }
    val typed = draft.text
    val keys = remember { FocusRequester() }
    // Picking a post to answer goes straight to typing, once the sheet it was picked in is gone.
    val front = androidx.compose.ui.platform.LocalWindowInfo.current.isWindowFocused
    var answering by remember { mutableStateOf(draft.reply?.id) }
    LaunchedEffect(draft.reply?.id, front) { if (front && draft.reply?.id != answering) { answering = draft.reply?.id; if (answering != null) keys.requestFocus() } }
    val word = remember(typed) { if (typed.selection.collapsed) Regex("(?:^|[^\\w@])@([\\p{L}\\p{M}\\p{N}_-]*)$").find(typed.text.take(typed.selection.start))?.groupValues?.get(1) else null }
    val people = if (word == null) emptyList() else here.filter { plainName(it.name).startsWith(word, true) }.sortedBy { it.mood == Mood.Off }
    val everyone = word != null && here.size > 1 && "everyone".startsWith(word, true)
    fun put(person: String) { val end = typed.selection.start; val text = typed.text.take(end - word!!.length) + person + " "; draft.text = TextFieldValue(text + typed.text.drop(end).trimStart(), TextRange(text.length)) }
    if (people.isNotEmpty() || everyone) Panel(Modifier.padding(12.dp, 0.dp, 12.dp, 8.dp)) { Column(Modifier.heightIn(max = 340.dp).verticalScroll(rememberScrollState())) {
        people.forEach { w -> Item(plainName(w.name), listOf(w.provider, tr("on ${w.device}", "บน ${w.device}"), moodWord(w.mood)).filter { it.isNotBlank() }.joinToString(" · "), { FaceOf(w.name, tone(w.mood)) }, { put(w.name) }, trail = null) }
        if (everyone) Item(tr("Everyone", "ทุกคน"), tr("Every agent in this channel", "ส่งถึงเอเจนต์ทั้งห้อง"), { Sq("people") }, { put("everyone") }, trail = null)
    } }
    Foot {
        draft.reply?.let { m -> Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) { Ico("corner", 16.dp); Txt(tr("Reply to ", "ตอบ ") + author(m.author) + ": " + shownBody(m.body).lineSequence().firstOrNull().orEmpty(), Type.small, c.fgSoft, Modifier.weight(1f), 1); IconBtn("x", tr("Do not reply", "ยกเลิกการตอบ"), size = 18.dp) { draft.reply = null } } }
        if (draft.files.isNotEmpty() || draft.sending > 0) Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            draft.files.toList().forEach { f -> Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) { Ico(if (f.mime.startsWith("image/")) "image" else "file", 17.dp); Txt(f.name, Type.small, max = 1, modifier = Modifier.weight(1f)); Txt(size(f.size), Type.small, c.fgMuted); IconBtn("x", tr("Remove ${f.name}", "เอา ${f.name} ออก"), size = 18.dp) { draft.files -= f } } }
            if (draft.sending > 0) Txt(tr("Adding ${many(draft.sending, "file")}", "กำลังแนบ ${draft.sending} ไฟล์"), Type.small, c.fgMuted)
        }
        // Said before it is sent: who gets a turn from it.
        if (typed.text.isNotBlank() && people.isEmpty() && !everyone) {
            val far = to(typed.text)
            fun name(id: String) = here.firstOrNull { it.id == id }?.let { plainName(it.name) } ?: draft.reply?.takeIf { it.sessionId == id }?.let { plainName(it.author) }
            Row(Modifier.semantics { liveRegion = LiveRegionMode.Polite }, Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                Ico(when (far) { is Reach.Only -> "at"; Reach.Everyone -> "people"; is Reach.Nobody -> "info" }, 16.dp, c.fgSoft)
                Txt(when (far) {
                    is Reach.Only -> far.ids.mapNotNull(::name).let { n -> if (n.isEmpty()) tr("To 1 agent", "ถึงเอเจนต์ 1 ตัว") else tr("To ${n.joinToString()}", "ถึง ${n.joinToString()}") } + if (far.away.isEmpty()) "" else " · " + notHere(far.away)
                    Reach.Everyone -> tr("To everyone in this channel", "ถึงทุกคนในห้อง")
                    is Reach.Nobody -> if (far.away.isNotEmpty()) notHere(far.away) else tr("Nobody is tagged. It wakes no agent.", "ยังไม่ได้แท็กใคร ส่งแล้วยังไม่ปลุกเอเจนต์")
                }, Type.small, c.fgSoft, Modifier.weight(1f), 2)
            }
        }
        val shape = RoundedCornerShape(14.dp)
        val ready = (typed.text.isNotBlank() || draft.files.isNotEmpty()) && draft.sending == 0 && typed.text.length <= LONGEST
        if (typed.text.length > LONGEST) Note(tr("This is too long for one message. Send it as a file.", "ยาวเกินหนึ่งข้อความ ส่งเป็นไฟล์แทน"), "alert", c.dangerFg)
        Row(Modifier.fillMaxWidth().clip(shape).background(c.bgInput).border(1.dp, c.borderInput, shape).padding(end = 4.dp), verticalAlignment = Alignment.Bottom) {
            BasicTextField(typed, { draft.text = it }, Modifier.weight(1f).focusRequester(keys).padding(start = 16.dp, top = 13.dp, bottom = 13.dp), textStyle = Type.body.copy(color = c.fgDefault), cursorBrush = SolidColor(c.accentFg), maxLines = 6,
                keyboardOptions = KeyboardOptions(KeyboardCapitalization.Sentences)) { inner -> Box { if (typed.text.isEmpty()) Txt(tr("Message #$name", "ข้อความถึง #$name"), color = c.fgMuted, max = 1); inner() } }
            if (here.isNotEmpty()) IconBtn("at", tr("Tag an agent", "แท็กเอเจนต์"), Modifier.width(44.dp)) {
                if (word == null) { val from = typed.selection.min; val text = typed.text.take(from).let { if (it.isEmpty() || it.last().isWhitespace()) it else "$it " } + "@"; draft.text = TextFieldValue(text + typed.text.drop(typed.selection.max), TextRange(text.length)) }
                keys.requestFocus()
            }
            IconBtn("clip", tr("Attach files", "แนบไฟล์")) { picker.launch(arrayOf("*/*")) }
            Box(Modifier.size(48.dp).padding(4.dp).clip(RoundedCornerShape(12.dp)).background(if (ready) c.primaryBg else c.bgRaised), Alignment.Center) { IconBtn("send", tr("Send", "ส่ง"), color = c.fgOnPrimary, size = 18.dp, enabled = ready) { send(typed.text.trim()) } }
        }
    }
}

@Composable fun MembersPage(space: String, channel: String, page: Boolean = true) {
    val s = state; val desk = desk; val nav = nav
    val list by produceState<List<MemberDevice>?>(null, channel) { value = desk.members(space, channel) }
    val all = remember(s.boards, s.kept.details, s.needs) { s.everyone().associateBy { it.id } }
    Column(Modifier.fillMaxSize()) {
        Top("# " + (s.kept.details[space]?.channels?.firstOrNull { it.id == channel }?.name ?: ""), tr("Who is in this channel", "ใครอยู่ในห้องนี้"), if (page) ({ nav.back() }) else null)
        val devices = list
        if (devices == null) Bones() else Column(Modifier.verticalScroll(rememberScrollState()).padding(16.dp, 0.dp, 16.dp, 24.dp).navigationBarsPadding()) {
            for (d in devices) {
                val agents = d.agents.filter { it.inChannel }
                Head(d.deviceName) { Txt(if (d.online) tr("Online", "ออนไลน์") else ago(d.lastSeen), Type.small, c.fgMuted); Dot(if (d.online) c.okFg else c.fgFaint) }
                Panel { if (agents.isEmpty()) Item(tr("No agents in this channel", "ไม่มีเอเจนต์ในห้องนี้"), titleColor = c.fgMuted)
                    agents.forEach { a -> val w = all[a.id]; val m = w?.mood ?: if (d.online) mood(a.status) else Mood.Off; Item(plainName(a.name), a.provider + " · " + moodWord(m), { FaceOf(a.name, tone(m)) }) } }
            }
            Head(desk.relay.me.name) { Dot(c.okFg) }
            Panel { Item(tr("You", "คุณ"), tr("On this phone now", "ใช้อยู่ตอนนี้"), { Me() }) }
        }
    }
}
