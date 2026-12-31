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
import kotlinx.coroutines.flow.first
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
    @Serializable data class Agent(val id: String) : Go
    @Serializable data class Live(val id: String) : Go
    @Serializable data class Changes(val agent: String) : Go
    @Serializable data class New(val space: String = "") : Go
    @Serializable data class Night(val computer: String = "", val project: String = "") : Go
    @Serializable data class Morning(val computer: String, val project: String) : Go
    @Serializable data object Quotas : Go
    @Serializable data object Computers : Go
    @Serializable data object Settings : Go
    @Serializable data object Search : Go
    @Serializable data class Issues(val space: String) : Go
    @Serializable data class Issue(val space: String, val id: String) : Go
    @Serializable data class Files(val space: String) : Go
    @Serializable data class File(val space: String, val path: String) : Go
    @Serializable data class Memory(val space: String) : Go
    @Serializable data class People(val space: String) : Go
    @Serializable data class Catchup(val since: Long, val until: Long, val on: List<String> = emptyList()) : Go
}

enum class Tab(val icon: String) { Spaces("stack"), Needs("inbox"), Board("board"), Agents("people"), You("user") }
private fun word(t: Tab) = when (t) { Tab.Spaces -> "Space"; Tab.Needs -> tr("Needs you", "รอคุณ"); Tab.Board -> tr("Board", "บอร์ด"); Tab.Agents -> tr("Agents", "เอเจนต์"); Tab.You -> tr("You", "คุณ") }

class Nav(tab: Tab = Tab.Spaces, pages: List<Go> = emptyList()) {
    var tab by mutableStateOf(tab); private set
    /** The Space whose board is shown. Empty: all. */
    var place by mutableStateOf("")
    val pages: SnapshotStateList<Go> = mutableStateListOf<Go>().apply { addAll(pages) }
    /** What is pulled over a channel: 1 the list of channels, -1 who is in it, 0 nothing. */
    var side by mutableIntStateOf(0)
    fun go(tab: Tab) { side = 0; pages.clear(); this.tab = tab }
    fun open(page: Go) {
        // From one channel to the next: back still goes to the list.
        if (side != 0 && page is Go.Channel && pages.lastOrNull() is Go.Channel) pages[pages.lastIndex] = page else if (pages.lastOrNull() != page) pages += page
        side = 0
    }
    fun back() { side = 0; pages.removeLastOrNull() }
    companion object {
        @Serializable private data class Kept(val tab: Int, val pages: List<Go>)
        val saver = Saver<Nav, String>({ Json.encodeToString(Kept(it.tab.ordinal, it.pages.toList())) }, { s -> runCatching { Json.decodeFromString<Kept>(s) }.getOrNull()?.let { Nav(Tab.entries[it.tab], it.pages) } ?: Nav() })
    }
}

val LocalNav = staticCompositionLocalOf<Nav> { error("No Nav") }
val LocalDesk = staticCompositionLocalOf<Desk> { error("No Desk") }
val LocalState = compositionLocalOf<DeskState> { error("No state") }
/** Two panes: the list is next to what is open. */
val LocalWide = compositionLocalOf { false }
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
/** What a page reads from a relay or a computer: the answer, or a sentence why there is none. */
class Loaded<T>(val value: T?, val error: String?, val again: () -> Unit)
@Composable fun <T> load(vararg keys: Any?, on: Boolean = true, work: suspend () -> T): Loaded<T> {
    var turn by remember { mutableIntStateOf(0) }
    var got by remember(*keys) { mutableStateOf<T?>(null) }
    var error by remember(*keys) { mutableStateOf<String?>(null) }
    LaunchedEffect(*keys, on, turn) { if (on) try { got = work(); error = null } catch (e: CancellationException) { throw e } catch (e: Exception) { error = said(e) } }
    return Loaded(got, error) { turn++ }
}
@Composable fun rememberAct(): Act { val scope = rememberCoroutineScope(); return remember { Act(scope) } }

@Composable fun Root(app: App) = Box(Modifier.fillMaxSize().background(c.bgCanvas)) {
    val d = app.desk
    if (d != null) CompositionLocalProvider(LocalDesk provides d) {
        val s by d.state.collectAsStateWithLifecycle()
        val nav = rememberSaveable(saver = Nav.saver) { Nav() }
        CompositionLocalProvider(LocalState provides s, LocalNav provides nav) { if (app.locked) LockPage() else { Arrive(app, s); Home() } }
    } else if (app.open) Connect()
    val note = app.notice
    if (note != null) {
        LaunchedEffect(note) { delay(5_000); if (app.notice == note) app.notice = null }
        Row(Modifier.align(Alignment.BottomCenter).navigationBarsPadding().imePadding().padding(16.dp, 0.dp, 16.dp, 96.dp).clip(RoundedCornerShape(12.dp)).background(c.primaryBg).clickable { app.notice = null }
            .padding(16.dp, 12.dp).semantics { liveRegion = LiveRegionMode.Polite }) { Txt(note, Type.small, c.fgOnPrimary) }
    }
}

/** Goes where a notification points, asks once whether to notify, and says what happened after a long time away. */
@Composable private fun Arrive(app: App, s: DeskState) {
    val nav = nav; val now by rememberUpdatedState(s)
    val ask = androidx.activity.compose.rememberLauncherForActivityResult(androidx.activity.result.contract.ActivityResultContracts.RequestPermission()) { Notices.listen(app) }
    LaunchedEffect(Unit) { if (!app.vault.asked) { app.vault.asked = true; if (android.os.Build.VERSION.SDK_INT >= 33 && !Notices.allowed(app)) ask.launch(android.Manifest.permission.POST_NOTIFICATIONS) else Notices.listen(app) } }
    LaunchedEffect(app.target) { app.target?.let { t -> t.tab?.let(nav::go); t.page?.let(nav::open); app.target = null } }
    LaunchedEffect(Unit) { snapshotFlow { app.away }.collect { a ->
        if (a == null) return@collect
        val at = nav.tab to nav.pages.toList(); app.away = null
        // Only while nothing was opened yet: it never pulls the owner away from something.
        val news = kotlinx.coroutines.withTimeoutOrNull(12_000) { snapshotFlow { now }.first { it.loaded }; delay(1_500); snapshotFlow { now }.first { it.news(a.since) } }
        if (news != null && nav.tab to nav.pages.toList() == at) nav.open(a)
    } }
}

@Composable private fun Home() = BoxWithConstraints(Modifier.fillMaxSize()) {
    val wide = maxWidth
    val nav = nav
    val focus = LocalFocusManager.current
    val holder = rememberSaveableStateHolder()
    val top = nav.pages.lastOrNull()
    LaunchedEffect(top, nav.tab) { focus.clearFocus() }
    BackHandler(top != null || nav.tab != Tab.Spaces) { if (nav.side != 0) nav.side = 0 else if (top != null) nav.back() else nav.go(Tab.Spaces) }
    val root: @Composable () -> Unit = { holder.SaveableStateProvider("tab-${nav.tab}") { Main(nav.tab) } }
    val page: @Composable (Go) -> Unit = { p -> holder.SaveableStateProvider("page-${nav.pages.size}-$p") { Show(p) } }
    CompositionLocalProvider(LocalWide provides (wide >= 720.dp)) { if (wide >= 720.dp) Row {
        // A tablet or an unfolded phone: the list stays next to what is open.
        Rail()
        Box(Modifier.width(if (wide >= 1000.dp) 420.dp else 356.dp).fillMaxHeight()) { root() }
        Box(Modifier.fillMaxHeight().width(1.dp).background(c.borderSubtle))
        Box(Modifier.weight(1f).fillMaxHeight()) { if (top != null) page(top) else Empty("open", tr("Nothing open", "ยังไม่ได้เปิดอะไร"), tr("Choose something on the left.", "เลือกจากรายการด้านซ้าย")) }
    } else if (top != null) page(top) else Column { Box(Modifier.weight(1f)) { root() }; Bottom() } }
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
    is Go.Agent -> AgentPage(p.id)
    is Go.Live -> LivePage(p.id)
    is Go.Changes -> ChangesPage(p.agent)
    is Go.New -> NewAgent(p.space)
    is Go.Night -> NightPage(p.computer, p.project)
    is Go.Morning -> MorningPage(p.computer, p.project)
    Go.Quotas -> QuotasPage()
    Go.Computers -> ComputersPage()
    Go.Settings -> SettingsPage()
    Go.Search -> SearchPage()
    is Go.Issues -> IssuesPage(p.space)
    is Go.Issue -> IssuePage(p.space, p.id)
    is Go.Files -> FilesPage(p.space)
    is Go.File -> FilePage(p.space, p.path)
    is Go.Memory -> MemoryPage(p.space)
    is Go.People -> PeoplePage(p.space)
    is Go.Catchup -> CatchupPage(p.since, p.until, p.on)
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
