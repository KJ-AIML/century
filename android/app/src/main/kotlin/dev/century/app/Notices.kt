package dev.century.app

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import dev.century.app.screens.picked
import dev.century.app.ui.*
import dev.century.core.*
import java.util.Calendar
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json

/** What the owner wants to hear about. `muted`: Spaces left out, by kind. */
@Serializable data class Rules(
    val ask: Boolean = true, val named: Boolean = true, val check: Boolean = true, val muted: Map<String, Set<String>> = emptyMap(),
    /** Stay connected, so it comes at once. Else it is looked up about every 15 minutes. */
    val live: Boolean = true, val quiet: Boolean = false, val from: Int = 1380, val until: Int = 420,
    /** Say who, never what. */
    val hide: Boolean = false,
) {
    fun on(k: AlertKind) = when (k) { AlertKind.Ask -> ask; AlertKind.Named -> named; AlertKind.Check -> check }
    fun with(k: AlertKind, on: Boolean) = when (k) { AlertKind.Ask -> copy(ask = on); AlertKind.Named -> copy(named = on); AlertKind.Check -> copy(check = on) }
    fun out(k: AlertKind) = muted[k.name].orEmpty()
    fun wants(a: Alert) = on(a.kind) && a.spaceId !in out(a.kind)
    val any get() = ask || named || check
}

/** An address inside the app. Different for each page, so Android keeps their taps apart. */
fun open(context: Context, page: Go?, tab: Tab? = null): PendingIntent = PendingIntent.getActivity(context, 0,
    Intent(context, MainActivity::class.java).setData(Uri.parse("century:" + (page?.let { Json.encodeToString(it) } ?: tab?.name.orEmpty()).hashCode()))
        .putExtra(PAGE, page?.let { Json.encodeToString(it) }).putExtra(TAB, tab?.name).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP),
    PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
const val PAGE = "page"; const val TAB = "tab"

object Notices {
    private const val ID = 1
    private const val LIVE = "live"
    private const val ALL = "all"
    private fun manager(c: Context) = NotificationManagerCompat.from(c)
    fun allowed(c: Context) = Build.VERSION.SDK_INT < 33 || ContextCompat.checkSelfPermission(c, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
    fun shown(c: Context) = allowed(c) && manager(c).areNotificationsEnabled()

    fun channels(c: Context) = manager(c).createNotificationChannels(listOf(
        NotificationChannel(AlertKind.Ask.name, tr("Questions and permissions", "คำถามและคำขออนุญาต"), NotificationManager.IMPORTANCE_HIGH),
        NotificationChannel(AlertKind.Named.name, tr("Messages for you", "ข้อความที่ @ ถึงคุณ"), NotificationManager.IMPORTANCE_DEFAULT),
        NotificationChannel(AlertKind.Check.name, tr("Work ready to check", "งานเสร็จ รอตรวจ"), NotificationManager.IMPORTANCE_DEFAULT),
        NotificationChannel(LIVE, tr("Connected", "การเชื่อมต่อ"), NotificationManager.IMPORTANCE_MIN).apply { setShowBadge(false) }))

    /** Compares what is there with what was told, and tells the rest. */
    @Synchronized fun update(app: App, s: DeskState, front: Boolean) {
        if (!s.loaded) return
        val rules = app.vault.rules
        val next = step(s.alerts(), app.vault.told, front, s.boards.keys, rules::wants)
        val here = shown(app)
        next.cancel.forEach { manager(app).cancel(it, ID) }
        val silent = rules.quiet && Calendar.getInstance().let { quiet(it.get(Calendar.HOUR_OF_DAY) * 60 + it.get(Calendar.MINUTE), rules.from, rules.until) }
        if (here) next.post.forEach { a -> try { manager(app).notify(a.tag, ID, build(app, s, a, silent)) } catch (_: SecurityException) {} }
        // Our own group: when Android makes one, it mutes all that come after the first.
        if (here && next.post.isNotEmpty()) try { manager(app).notify(ALL, ID, base(app, AlertKind.Ask.name).setGroup(ALL).setGroupSummary(true).setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_CHILDREN).setContentTitle("Century").setContentIntent(open(app, null, Tab.Needs)).build()) } catch (_: SecurityException) {}
        if (next.told.shown.isEmpty()) manager(app).cancel(ALL, ID)
        if (next.told != app.vault.told) app.vault.told = next.told
    }

    /** Writes the notifications that stand once more, without a sound: whether their text may be seen has changed. */
    @Synchronized fun again(app: App, s: DeskState?) {
        val there = app.getSystemService(NotificationManager::class.java).activeNotifications.filter { it.id == ID && it.tag != ALL }.mapNotNull { it.tag }
        val known = app.vault.told?.shown.orEmpty()
        val all = s?.takeIf { it.loaded }?.alerts().orEmpty().associateBy { it.tag }
        there.forEach { tag ->
            val a = all[tag]?.takeIf { tag in known }
            // What can't be written again is taken away.
            if (s == null || a == null) manager(app).cancel(tag, ID) else try { manager(app).notify(tag, ID, build(app, s, a, true)) } catch (_: SecurityException) {}
        }
    }

    fun clear(c: Context) = manager(c).cancelAll()

    private fun base(c: Context, channel: String) = NotificationCompat.Builder(c, channel).setSmallIcon(R.drawable.mark_small).setColor(0xFFF86A4B.toInt()).setAutoCancel(true).setOnlyAlertOnce(false)

    private fun build(app: App, s: DeskState, a: Alert, silent: Boolean): Notification {
        val place = s.kept.details[a.spaceId]?.space?.name.orEmpty()
        val hush = app.vault.hush
        val need = a.need
        val who = plainName(need?.agent ?: a.message?.author ?: a.card?.assignee.orEmpty()).ifEmpty { tr("An agent", "เอเจนต์") }
        val room = s.kept.details[a.spaceId]?.channels?.firstOrNull { it.id == a.channelId }?.name
        val (title, text) = when {
            // What would be allowed or run is only shown inside the app, next to where it is decided.
            need != null && need.spec.kind == "question" -> tr("$who asks you", "$who ถามคุณ") to needTitle(need)
            need != null -> "$who: " + kindOf(need).word to tr("Open Century to see it and answer", "เปิด Century เพื่อดูและตอบ")
            a.message != null -> (if (room != null) tr("$who in #$room", "$who ใน #$room") else who) to shownBody(a.message!!.body).replace(Regex("[*`#>]+"), "").trim().take(400)
            else -> tr("$who is done: ready to check", "$who ทำงานเสร็จแล้ว รอตรวจ") to a.card?.title.orEmpty()
        }
        val page = when { need != null -> Go.Ask(need.id); a.message != null -> Go.Channel(a.spaceId, a.channelId); else -> Go.Card(a.spaceId, a.card!!.id) }
        val b = base(app, a.kind.name).setContentTitle(title).setContentText(if (hush) tr("Open Century to see it", "เปิด Century เพื่อดู") else text).setSubText(place).setWhen(a.at).setShowWhen(a.at > 0)
            .setContentIntent(open(app, page)).setCategory(if (need != null) NotificationCompat.CATEGORY_MESSAGE else NotificationCompat.CATEGORY_STATUS)
        if (silent) b.setSilent(true)
        b.setGroup(ALL).setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_CHILDREN).setSortKey("${a.kind.ordinal}")
        faceBitmap(who, 128)?.let(b::setLargeIcon)
        if (!hush) b.setStyle(NotificationCompat.BigTextStyle().bigText(text))
        // Answers on the lock screen are for short questions only, and not when the app itself is locked.
        if (!hush) need?.quick?.options?.forEach { o ->
            val go = PendingIntent.getBroadcast(app, 0, Intent(app, AnswerReceiver::class.java).setData(Uri.fromParts("century", "answer", need.id + "/" + o.label + "/" + mark(app, need))).putExtra("need", need.id).putExtra("label", o.label).putExtra("mark", mark(app, need)), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
            b.addAction(NotificationCompat.Action.Builder(0, o.label, go).setShowsUserInterface(false).build())
        }
        return b.build()
    }

    fun answered(app: App, id: String) = manager(app).cancel(ASK + id, ID)
    /** Names the question as it was shown and the sign-in it was shown to. */
    fun mark(app: App, need: Need): String = java.security.MessageDigest.getInstance("SHA-256").digest((app.vault.signInId + "\n" + need.id + "\n" + need.quick).toByteArray()).joinToString("") { "%02x".format(it) }

    /** The answer is on its way but the relay was not reached. It goes by itself later. */
    fun waits(app: App, id: String) = tell(app, id, tr("Your answer waits", "คำตอบรอส่งอยู่"), tr("It goes when the relay can be reached.", "จะส่งเองเมื่อติดต่อ relay ได้"))
    /** It may have arrived: the question goes away by itself when it did. */
    fun unsure(app: App, id: String) = tell(app, id, tr("Your answer may not have arrived", "ไม่แน่ใจว่าคำตอบถึงหรือยัง"), tr("Nothing came back in time. Open Century to see it.", "ไม่มีอะไรตอบกลับทันเวลา เปิด Century เพื่อดู"))
    fun failed(app: App, id: String, why: String) = tell(app, id, tr("Your answer was not sent", "ยังไม่ได้ส่งคำตอบ"), if (app.vault.hush) tr("Open Century to see it", "เปิด Century เพื่อดู") else why)
    @Synchronized private fun tell(app: App, id: String, title: String, text: String) { if (shown(app)) try { manager(app).notify(ASK + id, ID, base(app, AlertKind.Ask.name).setContentTitle(title).setContentText(text).setContentIntent(open(app, Go.Ask(id))).build()) } catch (_: SecurityException) {} }

    fun live(c: Context): Notification = base(c, LIVE).setAutoCancel(false).setOngoing(true).setSilent(true).setShowWhen(false).setContentTitle(tr("Connected to your relay", "เชื่อมต่อกับ relay อยู่"))
        .setContentText(tr("Tells you at once when an agent needs you", "แจ้งทันทีเมื่อเอเจนต์ต้องการคุณ")).setContentIntent(open(c, null)).build()

    /** Turns the ways of listening on or off, as the settings say. */
    fun listen(app: App, signedIn: Boolean = app.desk != null) {
        val rules = app.vault.rules
        val on = signedIn && rules.any && shown(app)
        val service = Intent(app, LinkService::class.java)
        if (on && rules.live) try { ContextCompat.startForegroundService(app, service) } catch (_: IllegalStateException) {} else app.stopService(service)
        val jobs = app.getSystemService(JobScheduler::class.java)
        if (on || signedIn && Widgets.any(app)) { if (jobs.getPendingJob(ID) == null) jobs.schedule(JobInfo.Builder(ID, ComponentName(app, LookJob::class.java)).setPeriodic(15 * 60_000L).setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setPersisted(true).build()) }
        else jobs.cancel(ID)
    }
}

/** Keeps the link to the relay while the app is off the screen, so what happens is told at once. */
class LinkService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        try { startForeground(2, Notices.live(this)) } catch (_: IllegalStateException) { stopSelf(); return START_NOT_STICKY }
        App.me.scope.launch { if (App.me.ready() == null) stopSelf() else App.me.serving(true) }
        return START_STICKY
    }
    override fun onDestroy() { App.me.serving(false); super.onDestroy() }
}

/** The look every 15 minutes. */
class LookJob : JobService() {
    private var work: Job? = null
    override fun onStartJob(params: JobParameters): Boolean { work = App.me.scope.launch { try { App.me.look() } finally { jobFinished(params, false) } }; return true }
    override fun onStopJob(params: JobParameters): Boolean { work?.cancel(); return false }
}

/** After the phone starts, or the app is updated. */
class StartReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action !in setOf(Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED)) return
        val wait = goAsync()
        App.me.scope.launch { try { withTimeoutOrNull(8_000) { if (App.me.ready() != null) Notices.listen(App.me) } } finally { wait.finish() } }
    }
}

/** An answer pressed in a notification. Only a short question that is still open takes one. */
class AnswerReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val app = App.me; val id = intent.getStringExtra("need") ?: return; val label = intent.getStringExtra("label") ?: return
        val wait = goAsync()
        app.scope.launch {
            try {
                if (app.vault.hush) return@launch
                val changed = tr("The question changed. Open the app to answer.", "คำถามเปลี่ยนไปแล้ว เปิดแอปเพื่อตอบ")
                app.signedIn { desk ->
                    var sent: Posted? = null
                    val done = try { withTimeoutOrNull(8_500) {
                        val need = desk.state.value.needs.firstOrNull { it.id == id } ?: throw OrderError(tr("Open the app to answer.", "เปิดแอปเพื่อตอบ"))
                        if (Notices.mark(app, need) != intent.getStringExtra("mark")) throw OrderError(changed)
                        val q = need.quick?.takeIf { q -> q.options.any { it.label == label } } ?: throw OrderError(changed)
                        val (words, answer) = picked(q, listOf(label))
                        sent = desk.answer(need, words, answer); sent?.job?.join(); true
                    } } catch (e: OrderError) { if (e.message == LATE) Notices.unsure(app, id) else Notices.failed(app, id, said(e)); return@signedIn }
                    // Tried, a post can still wait for a connection or have been refused.
                    val post = sent?.let { desk.state.value.kept.waiting(it.post) }
                    when {
                        post != null && post.error.isEmpty() -> Notices.waits(app, id)
                        post != null -> Notices.failed(app, id, said(OrderError(post.error)))
                        done == true -> Notices.answered(app, id)
                        else -> Notices.unsure(app, id)
                    }
                }
            } catch (e: CancellationException) { throw e } catch (e: Exception) { Notices.failed(app, id, said(e)) } finally { wait.finish() }
        }
    }
}
