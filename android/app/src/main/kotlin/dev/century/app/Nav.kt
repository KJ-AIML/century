package dev.century.app

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.snapshots.SnapshotStateList
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.century.app.screens.*
import dev.century.app.ui.*
import dev.century.core.Desk
import dev.century.core.DeskState
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json

/** A page on top of a tab. */
@Serializable sealed interface Go {
    @Serializable data class Channel(val space: String, val id: String) : Go
    @Serializable data class Members(val space: String, val channel: String) : Go
    @Serializable data class Ask(val id: String) : Go
    @Serializable data class Card(val space: String, val id: String) : Go
}

enum class Tab(val icon: String) { Spaces("stack"), Needs("inbox"), Board("board"), Agents("people"), You("user") }
private fun word(t: Tab) = when (t) { Tab.Spaces -> "Space"; Tab.Needs -> tr("Needs you", "รอคุณ"); Tab.Board -> tr("Board", "บอร์ด"); Tab.Agents -> tr("Agents", "เอเจนต์"); Tab.You -> tr("You", "คุณ") }

class Nav(tab: Tab = Tab.Spaces, pages: List<Go> = emptyList()) {
    var tab by mutableStateOf(tab); private set
    val pages: SnapshotStateList<Go> = mutableStateListOf<Go>().apply { addAll(pages) }
    fun go(tab: Tab) { pages.clear(); this.tab = tab }
    fun open(page: Go) { if (pages.lastOrNull() != page) pages += page }
    fun back() { pages.removeLastOrNull() }
    companion object {
        @Serializable private data class Kept(val tab: Int, val pages: List<Go>)
        val saver = Saver<Nav, String>({ Json.encodeToString(Kept(it.tab.ordinal, it.pages.toList())) }, { s -> runCatching { Json.decodeFromString<Kept>(s) }.getOrNull()?.let { Nav(Tab.entries[it.tab], it.pages) } ?: Nav() })
    }
}

val LocalNav = staticCompositionLocalOf<Nav> { error("No Nav") }
val LocalDesk = staticCompositionLocalOf<Desk> { error("No Desk") }
val LocalState = compositionLocalOf<DeskState> { error("No state") }
val nav: Nav @Composable get() = LocalNav.current
val desk: Desk @Composable get() = LocalDesk.current
val state: DeskState @Composable get() = LocalState.current

/** Runs one action at a time for a page; what went wrong is said at the bottom of the screen. */
class Act(private val scope: CoroutineScope) {
    var busy by mutableStateOf<String?>(null); private set
    fun go(name: String = "go", work: suspend () -> Unit) {
        if (busy != null) return
        busy = name
        scope.launch { try { work() } catch (e: CancellationException) { throw e } catch (e: Exception) { App.me.notice = said(e) } finally { busy = null } }
    }
}
@Composable fun rememberAct(): Act { val scope = rememberCoroutineScope(); return remember { Act(scope) } }

@Composable fun Root(app: App) = Box(Modifier.fillMaxSize().background(c.bgCanvas)) {
    val d = app.desk
    if (d != null) CompositionLocalProvider(LocalDesk provides d) {
        val s by d.state.collectAsStateWithLifecycle()
        val nav = rememberSaveable(saver = Nav.saver) { Nav() }
        CompositionLocalProvider(LocalState provides s, LocalNav provides nav) { Home() }
    } else if (app.open) Connect()
    val note = app.notice
    if (note != null) {
        LaunchedEffect(note) { delay(5_000); if (app.notice == note) app.notice = null }
        Row(Modifier.align(Alignment.BottomCenter).navigationBarsPadding().imePadding().padding(16.dp, 0.dp, 16.dp, 96.dp).clip(RoundedCornerShape(12.dp)).background(c.primaryBg).clickable { app.notice = null }
            .padding(16.dp, 12.dp).semantics { liveRegion = LiveRegionMode.Polite }) { Txt(note, Type.small, c.fgOnPrimary) }
    }
}

@Composable private fun Home() = BoxWithConstraints(Modifier.fillMaxSize()) {
    val wide = maxWidth
    val nav = nav
    val focus = LocalFocusManager.current
    val holder = rememberSaveableStateHolder()
    val top = nav.pages.lastOrNull()
    LaunchedEffect(top, nav.tab) { focus.clearFocus() }
    BackHandler(top != null || nav.tab != Tab.Spaces) { if (top != null) nav.back() else nav.go(Tab.Spaces) }
    val root: @Composable () -> Unit = { holder.SaveableStateProvider("tab-${nav.tab}") { Main(nav.tab) } }
    val page: @Composable (Go) -> Unit = { p -> holder.SaveableStateProvider("page-${nav.pages.size}-$p") { Show(p) } }
    if (wide >= 720.dp) Row {
        // A tablet or an unfolded phone: the list stays next to what is open.
        Rail()
        Box(Modifier.width(if (wide >= 1000.dp) 420.dp else 356.dp).fillMaxHeight()) { root() }
        Box(Modifier.fillMaxHeight().width(1.dp).background(c.borderSubtle))
        Box(Modifier.weight(1f).fillMaxHeight()) { if (top != null) page(top) else Empty("open", tr("Nothing open", "ยังไม่ได้เปิดอะไร"), tr("Choose something on the left.", "เลือกจากรายการด้านซ้าย")) }
    } else if (top != null) page(top) else Column { Box(Modifier.weight(1f)) { root() }; Bottom() }
}

@Composable private fun Main(tab: Tab) = when (tab) {
    Tab.Spaces -> Spaces()
    Tab.Needs -> Needs()
    Tab.Board -> Board()
    Tab.Agents -> Agents()
    Tab.You -> You()
}

@Composable private fun Show(p: Go) = when (p) {
    is Go.Channel -> Conversation(p.space, p.id)
    is Go.Members -> MembersPage(p.space, p.channel)
    is Go.Ask -> AskPage(p.id)
    is Go.Card -> CardPage(p.space, p.id)
}

@Composable private fun Stop(t: Tab, modifier: Modifier) {
    val nav = nav
    val on = nav.tab == t
    val n = if (t == Tab.Needs) waiting(state) else 0
    Column(modifier.selectable(on, role = Role.Tab) { nav.go(t) }.padding(top = 8.dp, bottom = 6.dp), Arrangement.spacedBy(3.dp), Alignment.CenterHorizontally) {
        Box(Modifier.size(56.dp, 30.dp)) {
            Box(Modifier.matchParentSize().clip(CircleShape).background(if (on) c.accentSoft else androidx.compose.ui.graphics.Color.Transparent), Alignment.Center) { Ico(t.icon, 21.dp, if (on) c.accentFg else c.fgMuted) }
            if (n > 0) Badge(n, modifier = Modifier.align(Alignment.TopEnd).offset(0.dp, (-3).dp))
        }
        Txt(word(t), Type.tiny, if (on) c.fgDefault else c.fgMuted, max = 1)
    }
}
@Composable private fun Bottom() {
    val line = c.borderSubtle
    Row(Modifier.fillMaxWidth().background(c.bgRail).drawBehind { drawRect(line, size = Size(size.width, 1.dp.toPx())) }.navigationBarsPadding().padding(horizontal = 4.dp).selectableGroup()) { Tab.entries.forEach { Stop(it, Modifier.weight(1f)) } }
}
@Composable private fun Rail() = Column(Modifier.width(84.dp).fillMaxHeight().background(c.bgRail).statusBarsPadding().navigationBarsPadding().padding(top = 8.dp).selectableGroup(), Arrangement.spacedBy(8.dp)) { Tab.entries.forEach { Stop(it, Modifier.fillMaxWidth()) } }
