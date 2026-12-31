package dev.century.app

import android.app.Application
import android.net.ConnectivityManager
import android.net.Network
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import dev.century.app.ui.Mood
import dev.century.app.ui.everyone
import dev.century.app.ui.thai
import dev.century.core.Desk
import dev.century.core.OrderError
import dev.century.core.Pace
import dev.century.core.Relay
import dev.century.core.RelayError
import dev.century.core.Shelves
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.cancel
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

class App : Application() {
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    val vault by lazy { Vault(this) }
    /** Null while it is being opened, or when nobody signed in ([open] tells which). */
    var desk by mutableStateOf<Desk?>(null); private set
    var open by mutableStateOf(false); private set
    var theme by mutableStateOf("auto"); private set
    /** One short sentence at the bottom of the screen. */
    var notice by mutableStateOf<String?>(null)
    /** Windows on the screen: the app itself, and the sheet another app shares to. */
    private var windows = 0
    private val front get() = windows > 0
    @Volatile private var service = false
    @Volatile private var looks = 0
    private val opened = CompletableDeferred<Unit>()
    /** One sign-in: its desk, and all the work done for it outside the screen. That work ends with it. */
    private class SignIn(val desk: Desk, val scope: CoroutineScope)
    @Volatile private var now: SignIn? = null
    /** Where a notification or widget wants to go. */
    var target by mutableStateOf<Target?>(null)
    /** Set when the owner comes back after a long time. */
    var away by mutableStateOf<Go.Catchup?>(null)
    var lock by mutableStateOf(false); private set
    var rules by mutableStateOf(Rules()); private set
    fun set(r: Rules) { val hushed = vault.hush; rules = r; vault.rules = r; if (vault.hush != hushed) hushed() }
    /** What stands outside the app already is written again, with or without its text. */
    private fun hushed() { Notices.again(this, desk?.state?.value); Widgets.draw(this) }
    var locked by mutableStateOf(false); private set
    private var hiddenAt = 0L

    override fun onCreate() {
        super.onCreate()
        me = this
        theme = vault.theme
        language(vault.language)
        Notices.channels(this)
        rules = vault.rules
        lock = vault.lock; locked = lock
        scope.launch(Dispatchers.IO) {
            val relay = vault.relay()
            shelves.keepOnly(if (relay != null) vault.signInId else null)
            val d = relay?.let(::desk)
            withContext(Dispatchers.Main) { desk = d; open = true; d?.let(::follow); pace(); opened.complete(Unit); if (front) Notices.listen(this@App) }
            forgetOpened(this@App)
        }
        getSystemService(ConnectivityManager::class.java)?.registerDefaultNetworkCallback(object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) { if (front || service) desk?.hurry() }
        })
    }

    fun pick(theme: String) { vault.theme = theme; this.theme = theme }
    fun language(pick: String) {
        if (vault.language != pick) vault.language = pick
        thai = if (pick == "auto") resources.configuration.locales[0].language == "th" else pick == "th"
    }

    /** The app is on the screen: only then is it connected. */
    fun front(on: Boolean) {
        val was = front
        windows = (windows + if (on) 1 else -1).coerceAtLeast(0)
        if (was == front) return
        val now = System.currentTimeMillis(); val tick = android.os.SystemClock.elapsedRealtime()
        if (front) {
            // A short look at another app does not lock.
            if (lock && hiddenAt > 0 && tick - hiddenAt > 60_000) locked = true
            val left = vault.leftAt
            if (vault.catchup && left > 0 && now - left > AWAY && target == null) away = Go.Catchup(left, now, vault.leftOn)
            Notices.listen(this)
        } else {
            hiddenAt = tick; vault.leftAt = now
            desk?.state?.value?.takeIf { it.loaded }?.let { s -> vault.leftOn = s.everyone().filter { it.mood != Mood.Off }.map { it.id } }
        }
        pace()
    }
    private fun pace() { desk?.pace(if (front) Pace.Front else if (service || looks > 0) Pace.Quiet else Pace.Off) }
    fun serving(on: Boolean) { service = on; pace() }
    /** The desk once it is known whether somebody is signed in. */
    suspend fun ready(): Desk? { opened.await(); return desk }
    /** Does something for the one who is signed in now. Signing out stops it and waits until it has stopped. Null: nobody is. */
    suspend fun <T> signedIn(work: suspend (Desk) -> T): T? {
        opened.await()
        val mine = now ?: return null
        val job = mine.scope.async { work(mine.desk) }
        try { return job.await() } finally { job.cancel() }
    }
    /** One look at the relay with the app off the screen. */
    suspend fun look() = signedIn { d ->
        looks++; pace()
        try { withTimeoutOrNull(25_000) { d.state.first { it.loaded }; delay(6_000); Notices.update(this@App, d.state.value, front); Widgets.plan(this@App, d); Widgets.update(this@App, d.state.value) } } finally { looks--; pace() }
    }
    /** Tells and draws what changes, for as long as this sign-in lasts. */
    private fun follow(d: Desk) {
        now?.scope?.cancel()
        val mine = SignIn(d, CoroutineScope(SupervisorJob(scope.coroutineContext[Job]) + Dispatchers.Default)); now = mine
        mine.scope.launch { d.state.collect { s -> Notices.update(this@App, s, front); Widgets.update(this@App, s); Widgets.plan(this@App, d); delay(700) } }
    }

    fun secure() = getSystemService(android.app.KeyguardManager::class.java).isDeviceSecure
    fun unlock() { locked = false }
    fun lock(on: Boolean) { val hushed = vault.hush; vault.lock = on; lock = on; if (vault.hush != hushed) hushed() }

    private val shelves by lazy { Shelves(filesDir) }
    private fun desk(relay: Relay) = Desk(relay, shelves.of(vault.signInId), scope)

    /** Tries the address and password; keeps them only when the relay takes them. Throws [RelayError]. */
    suspend fun signIn(relay: Relay, password: String) {
        val health = relay.health()
        relay.spaces()
        if (health.link == 0 || health.posts == 0) notice = say("old-relay")
        withContext(Dispatchers.IO) {
            vault.signIn(relay.url.toString(), password, relay.me.name)
            val d = desk(vault.relay() ?: relay)
            shelves.keepOnly(vault.signInId)
            withContext(Dispatchers.Main) { desk = d; follow(d); pace(); Notices.listen(this@App) }
        }
    }

    /** Forgets the password and everything read from the relay. The sign-in page opens when that is done. */
    fun signOut() {
        val old = desk; val mine = now
        open = false
        desk = null; now = null; away = null; target = null
        // First and in one step: if the app ends here, it does not open again without the lock and with the old password.
        vault.forget(); lock = false; locked = false
        Notices.listen(this, false); Notices.clear(this); Widgets.draw(this)
        scope.launch(Dispatchers.IO) {
            // Work that was under way may still have told something: only after its end is it all taken away.
            mine?.scope?.coroutineContext?.get(Job)?.cancelAndJoin()
            old?.close(); vault.signOut(); Notices.clear(this@App); Widgets.draw(this@App)
            forgetOpened(this@App); shelves.keepOnly(null); withContext(Dispatchers.Main) { open = true }
        }
    }

    companion object { lateinit var me: App; private set; private const val AWAY = 4 * 3_600_000L }
}

/** An error in the app's language. What another computer said and is not known here stays as it is. */
fun said(e: Throwable): String = when (e) {
    is RelayError -> when { e.status == 0 -> say("no-relay"); e.wrongPassword -> say("wrong-password"); else -> known(e.message.orEmpty()) }
    is OrderError -> known(e.message.orEmpty())
    else -> say("failed")
}

fun say(key: String): String = when (key) {
    "no-relay" -> t("Can't reach the relay. Check the address and your connection.", "ติดต่อ relay ไม่ได้ ตรวจที่อยู่และอินเทอร์เน็ต")
    "wrong-password" -> t("The relay did not take this password.", "relay ไม่รับรหัสนี้")
    "old-relay" -> t("This relay is an older version. Update it to use everything on the phone.", "relay ตัวนี้เป็นเวอร์ชันเก่า อัปเดตก่อนจึงใช้บนมือถือได้ครบ")
    else -> t("It did not work. Try again.", "ไม่สำเร็จ ลองอีกครั้ง")
}
private fun t(en: String, th: String) = dev.century.app.ui.tr(en, th)
const val LATE = "That computer did not answer in time. It may still have done it."
private fun known(text: String): String = when (text) {
    "That computer is not connected." -> t(text, "คอมเครื่องนั้นไม่ได้เชื่อมต่ออยู่")
    "Not connected to the relay.", "The connection to the relay was lost.", "The connection to the relay was closed." -> t(text, "การเชื่อมต่อกับ relay ขาดไป")
    LATE -> t(text, "คอมเครื่องนั้นไม่ตอบทันเวลา แต่อาจทำไปแล้ว")
    "This computer does not take orders from other devices." -> t(text, "คอมเครื่องนี้ยังไม่รับคำสั่งจากอุปกรณ์อื่น")
    "This request is closed." -> t(text, "คำขอนี้ปิดไปแล้ว")
    "This is not the command that was asked for. Nothing was run." -> t(text, "คำสั่งไม่ตรงกับที่ขอไว้ จึงไม่ได้รันอะไร")
    "Something changed after you looked at these files. Nothing was done. Read them again first." -> t("Something changed after you looked. Nothing was done. Look again first.", "ไฟล์เปลี่ยนหลังจากที่คุณดู ยังไม่ได้ทำอะไร ดูใหม่ก่อน")
    "Git is busy in this worktree. Try again." -> t(text, "Git กำลังทำงานอื่นอยู่ในที่นี้ ลองอีกครั้ง")
    "This agent is no longer in the channel." -> t(text, "เอเจนต์นี้ไม่ได้อยู่ในห้องแล้ว")
    "This terminal is closed." -> t(text, "เทอร์มินัลนี้ปิดแล้ว")
    "The board changed while you were moving this card. Refresh and try again." -> t(text, "บอร์ดเปลี่ยนไประหว่างที่ย้ายการ์ด ลองใหม่อีกครั้ง")
    "" -> say("failed")
    else -> text
}
