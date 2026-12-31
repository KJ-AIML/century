package dev.century.app

import android.app.Application
import android.net.ConnectivityManager
import android.net.Network
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import dev.century.app.ui.thai
import dev.century.core.Desk
import dev.century.core.OrderError
import dev.century.core.Relay
import dev.century.core.RelayError
import dev.century.core.Shelf
import java.io.File
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class App : Application() {
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    val vault by lazy { Vault(this) }
    /** Null while it is being opened, or when nobody signed in ([open] tells which). */
    var desk by mutableStateOf<Desk?>(null); private set
    var open by mutableStateOf(false); private set
    var theme by mutableStateOf("auto"); private set
    /** One short sentence at the bottom of the screen. */
    var notice by mutableStateOf<String?>(null)
    private var front = false

    override fun onCreate() {
        super.onCreate()
        me = this
        theme = vault.theme
        language(vault.language)
        scope.launch(Dispatchers.IO) {
            val relay = vault.relay()
            val d = relay?.let(::desk)
            withContext(Dispatchers.Main) { desk = d; open = true; if (front) d?.start() }
        }
        getSystemService(ConnectivityManager::class.java)?.registerDefaultNetworkCallback(object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) { if (front) desk?.hurry() }
        })
    }

    fun pick(theme: String) { vault.theme = theme; this.theme = theme }
    fun language(pick: String) {
        if (vault.language != pick) vault.language = pick
        thai = if (pick == "auto") resources.configuration.locales[0].language == "th" else pick == "th"
    }

    /** The app is on the screen: only then is it connected. */
    fun front(on: Boolean) {
        front = on
        val d = desk ?: return
        if (on) d.start() else scope.launch(Dispatchers.IO) { d.stop() }
    }

    private val file get() = File(filesDir, "desk.json")
    private fun desk(relay: Relay) = Desk(relay, object : Shelf {
        override fun read() = runCatching { file.readText() }.getOrNull()
        /** Whole or not at all: a phone can stop at any moment. */
        @Synchronized override fun write(text: String) { runCatching { val next = File(filesDir, "desk.new"); next.writeText(text); next.renameTo(file) } }
    }, scope)

    /** Tries the address and password; keeps them only when the relay takes them. Throws [RelayError]. */
    suspend fun signIn(relay: Relay, password: String) {
        val health = relay.health()
        relay.spaces()
        if (health.link == 0 || health.posts == 0) notice = say("old-relay")
        withContext(Dispatchers.IO) {
            vault.signIn(relay.url.toString(), password, relay.me.name)
            val d = desk(vault.relay() ?: relay)
            withContext(Dispatchers.Main) { desk = d; if (front) d.start() }
        }
    }

    /** Forgets the password and everything read from the relay. */
    fun signOut() {
        val old = desk
        desk = null
        scope.launch(Dispatchers.IO) { old?.stop(); vault.signOut(); file.delete() }
    }

    companion object { lateinit var me: App; private set }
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
private fun known(text: String): String = when (text) {
    "That computer is not connected." -> t(text, "คอมเครื่องนั้นไม่ได้เชื่อมต่ออยู่")
    "Not connected to the relay.", "The connection to the relay was lost.", "The connection to the relay was closed." -> t(text, "การเชื่อมต่อกับ relay ขาดไป")
    "That computer did not answer in time. It may still have done it." -> t(text, "คอมเครื่องนั้นไม่ตอบทันเวลา แต่อาจทำไปแล้ว")
    "This computer does not take orders from other devices." -> t(text, "คอมเครื่องนี้ยังไม่รับคำสั่งจากอุปกรณ์อื่น")
    "This request is closed." -> t(text, "คำขอนี้ปิดไปแล้ว")
    "This is not the command that was asked for. Nothing was run." -> t(text, "คำสั่งไม่ตรงกับที่ขอไว้ จึงไม่ได้รันอะไร")
    "This terminal is closed." -> t(text, "เทอร์มินัลนี้ปิดแล้ว")
    "The board changed while you were moving this card. Refresh and try again." -> t(text, "บอร์ดเปลี่ยนไประหว่างที่ย้ายการ์ด ลองใหม่อีกครั้ง")
    "" -> say("failed")
    else -> text
}
