package dev.century.app.screens

import android.content.Intent
import android.provider.Settings
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import dev.century.app.*
import dev.century.app.ui.*
import dev.century.core.AlertKind

private fun word(k: AlertKind) = when (k) { AlertKind.Ask -> tr("Questions and permissions", "คำถามและคำขออนุญาต"); AlertKind.Named -> tr("Messages for you", "ข้อความที่ @ ถึงคุณ"); AlertKind.Check -> tr("Work ready to check", "งานเสร็จ รอตรวจ") }

/** The settings are kept on this phone; a change counts at once. */
@Composable private fun rules(): Pair<Rules, (Rules) -> Unit> {
    val app = App.me
    return app.rules to { r -> app.set(r); Notices.listen(app); Widgets.draw(app); app.desk?.state?.value?.let { Notices.update(app, it, true) } }
}

@Composable fun NoticeSettings(open: (String) -> Unit) {
    val app = App.me; val s = state; val context = LocalContext.current; val window = context as? Window
    val (r, put) = rules()
    var shown by remember { mutableStateOf(Notices.shown(app)) }
    LifecycleResumeEffect(Unit) { shown = Notices.shown(app); Notices.listen(app); onPauseOrDispose {} }
    fun where(k: AlertKind): String { val out = r.out(k); return if (!r.on(k)) tr("Off", "ปิดอยู่") else if (out.isEmpty()) tr("Every Space", "ทุก Space") else s.kept.spaces.filter { it.id !in out }.joinToString(", ") { it.name }.ifEmpty { tr("No Space", "ไม่มี Space") } }
    @Composable fun flip(title: String, sub: String, icon: String, on: Boolean, set: () -> Unit) = Item(title, sub, { Sq(icon) }, set, wrap = true, trail = { Switch(on) })
    Head(tr("Notifications", "แจ้งเตือน"))
    if (!shown) Panel(Modifier.padding(bottom = 12.dp), true) {
        Txt(tr("Android does not let Century notify you", "Android ยังไม่ให้ Century แจ้งเตือน"), Type.strong); Spacer(Modifier.height(10.dp))
        Btn(tr("Open Android settings", "เปิดตั้งค่า Android"), icon = "bell", small = true) { context.startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)) }
    }
    Panel {
        for ((k, icon) in listOf(AlertKind.Ask to "ask", AlertKind.Named to "chat", AlertKind.Check to "check")) Item(word(k), where(k), { Sq(icon) }, { open(k.name) })
        flip(tr("At once", "แจ้งทันที"), if (r.live) tr("Stays connected. Android shows a small sign for it.", "เชื่อมต่อไว้ตลอด Android จะแสดงแถบเล็ก ๆ ว่าทำงานอยู่") else tr("Looks about every 15 minutes", "เช็กประมาณทุก 15 นาที"), "activity", r.live) { put(r.copy(live = !r.live)) }
        Item(tr("Quiet hours", "ไม่รบกวน"), if (r.quiet) "${clockMin(r.from)} – ${clockMin(r.until)}" else tr("Off", "ปิดอยู่"), { Sq("moon") }, { open("quiet") })
    }
    Head(tr("Security", "ความปลอดภัย"))
    Panel {
        flip(tr("Lock the app", "ล็อกแอป"), tr("Asks for your fingerprint or the phone's PIN when you open it", "ถามลายนิ้วมือหรือ PIN ของเครื่องเมื่อเปิดแอป"), "shield", app.lock) {
            if (!app.secure()) app.notice = tr("Set a screen lock on the phone first.", "ตั้งล็อกหน้าจอของมือถือก่อน")
            else window?.confirm(if (app.lock) tr("Turn the lock off", "ปิดล็อกแอป") else tr("Turn the lock on", "เปิดล็อกแอป")) { ok -> if (ok) app.lock(!app.lock) }
        }
        flip(tr("Hide what is said", "ซ่อนเนื้อหา"), (if (app.lock) tr("Always on with the lock. ", "เปิดเสมอเมื่อล็อกแอป ") else "") + tr("Notifications and widgets say who, never what. The plan widget still shows what is left.", "แจ้งเตือนและวิดเจ็ตบอกแค่ว่าใคร ไม่แสดงข้อความ ส่วนวิดเจ็ตโควตายังแสดงว่าเหลือเท่าไร"), "eye-off", r.hide || app.lock) { if (!app.lock) put(r.copy(hide = !r.hide)) }
    }
    var catch by remember { mutableStateOf(app.vault.catchup) }
    Head(tr("When you come back", "เมื่อกลับมา"))
    Panel { flip(tr("What happened while you were away", "สรุปตอนคุณไม่อยู่"), tr("After more than 4 hours", "เมื่อไม่ได้เปิดเกิน 4 ชั่วโมง"), "clock", catch) { catch = !catch; app.vault.catchup = catch } }
}

@Composable fun KindSheet(k: AlertKind, close: () -> Unit) {
    val s = state; val (r, put) = rules(); val out = r.out(k)
    Sheet(close) {
        Row(Modifier.fillMaxWidth().clickable(role = Role.Switch) { put(r.with(k, !r.on(k))) }.heightIn(min = 56.dp).padding(horizontal = 8.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) { Txt(word(k), Type.head, modifier = Modifier.weight(1f)); Switch(r.on(k)) }
        if (r.on(k)) s.kept.spaces.forEach { p -> MenuRow(p.name, on = p.id !in out, lead = { Mark(placeMark(p.name)) }) { put(r.copy(muted = r.muted + (k.name to if (p.id in out) out - p.id else out + p.id))) } }
        Spacer(Modifier.height(8.dp))
    }
}

@Composable fun QuietSheet(close: () -> Unit) {
    val (r, put) = rules()
    Sheet(close) {
        Row(Modifier.fillMaxWidth().clickable(role = Role.Switch) { put(r.copy(quiet = !r.quiet)) }.heightIn(min = 56.dp).padding(horizontal = 8.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) { Txt(tr("Quiet hours", "ไม่รบกวน"), Type.head, modifier = Modifier.weight(1f)); Switch(r.quiet) }
        Txt(tr("Notifications still come, without a sound.", "แจ้งเตือนยังเข้า แต่ไม่มีเสียง"), Type.small, c.fgMuted, Modifier.padding(horizontal = 8.dp))
        if (r.quiet) { Head(tr("From", "ตั้งแต่")); Time(r.from) { put(r.copy(from = it)) }; Head(tr("Until", "ถึง")); Time(r.until) { put(r.copy(until = it)) } }
        Spacer(Modifier.height(8.dp))
    }
}
