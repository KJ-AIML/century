package dev.century.app

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.os.Bundle
import android.view.View
import android.widget.RemoteViews
import androidx.compose.ui.graphics.toArgb
import dev.century.app.screens.cards
import dev.century.app.ui.*
import dev.century.core.*
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.decodeFromJsonElement

/** An agent's face as a picture, for places outside the app. */
fun faceBitmap(name: String, size: Int, back: Int = 0): Bitmap? {
    val face = faceOf(name) ?: return null
    val out = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888); val on = Canvas(out); val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    if (back != 0) { paint.color = back; on.drawRoundRect(0f, 0f, size.toFloat(), size.toFloat(), size * .28f, size * .28f, paint) }
    paint.isAntiAlias = false
    val u = size * (if (back != 0) .67f else 1f) / 12; val at = (size - u * 12) / 2
    fun put(boxes: List<List<Int>>, color: Int) { paint.color = color; boxes.forEach { (x, y, w, h) -> on.drawRect(at + x * u, at + y * u, at + (x + w) * u, at + (y + h) * u, paint) } }
    put(listOf(listOf(2, 4, 8, 7)), FACE_COLORS[face.color].toInt()); put(HATS[face.hat], FACE_COLORS[face.hatColor].toInt()); put(LOOKS[face.look], 0xFF141518.toInt())
    return out
}

class NeedsWidget : Widget(); class WorkWidget : Widget(); class PlanWidget : Widget()
abstract class Widget : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) { Widgets.draw(App.me); Notices.listen(App.me) }
    override fun onAppWidgetOptionsChanged(context: Context, manager: AppWidgetManager, id: Int, options: Bundle) = Widgets.draw(App.me)
}

/** The plan with the least left, as a computer last said it. */
@Serializable data class PlanLeft(val provider: String, val label: String, val left: Double, val at: Long)

object Widgets {
    private val all = listOf(NeedsWidget::class.java, WorkWidget::class.java, PlanWidget::class.java)
    private fun ids(app: App, w: Class<*>) = AppWidgetManager.getInstance(app)?.getAppWidgetIds(ComponentName(app, w)) ?: IntArray(0)
    fun any(app: App) = all.any { ids(app, it).isNotEmpty() }
    @Volatile private var last = ""

    /** Draws again when what they show is different, or old. */
    fun update(app: App, s: DeskState) {
        if (!s.loaded || !any(app)) return
        val now = listOf(s.needs.map { it.id }, s.cards().filter { it.card.stage == "review" }.map { it.card.id }, s.everyone().filter { it.mood == Mood.Working }.map { it.id }, app.vault.plan, app.vault.hush, app.theme, thai, System.currentTimeMillis() / 600_000).toString()
        if (now != last) { last = now; draw(app) }
    }

    /** Asks a computer what is left, at most every 20 minutes and only for the widget. */
    suspend fun plan(app: App, desk: Desk) {
        if (ids(app, PlanWidget::class.java).isEmpty() || System.currentTimeMillis() - app.vault.planAt < 20 * 60_000) return
        val boards = desk.state.value.boards.filterValues { it.spaces.isNotEmpty() }.ifEmpty { return }
        app.vault.planAt = System.currentTimeMillis()
        val tight = boards.flatMap { (id, b) -> try { json.decodeFromJsonElement<Quotas>(desk.ask(id, "quotas", "workspaceId" to JsonPrimitive(b.spaces.first().workspaceId))).accounts } catch (_: OrderError) { emptyList() } catch (_: IllegalArgumentException) { emptyList() } }
            .flatMap { a -> a.groups.flatMap { it.rows }.mapNotNull { r -> r.remainingPercent?.let { PlanLeft(a.provider, r.label, it, System.currentTimeMillis()) } } }.minByOrNull { it.left } ?: return
        app.vault.plan = tight; update(app, desk.state.value)
    }

    fun draw(app: App) {
        val m = AppWidgetManager.getInstance(app) ?: return
        val dark = app.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
        val name = if (app.theme == "auto") { if (dark) "dark" else "light" } else app.theme
        val c = themes[name] ?: themes.getValue("dark")
        val back = when (name) { "graphite" -> R.drawable.widget_graphite; "light" -> R.drawable.widget_light; else -> R.drawable.widget_dark }
        val s = app.desk?.state?.value
        fun new(layout: Int) = RemoteViews(app.packageName, layout).apply { setInt(R.id.box, "setBackgroundResource", back) }
        fun RemoteViews.text(id: Int, text: String, color: Int) { setTextViewText(id, text); setTextColor(id, color) }
        val none = if (s == null) tr("Open Century to sign in", "เปิด Century เพื่อเข้าใช้งาน") else ""
        val hush = app.vault.hush

        for (id in ids(app, NeedsWidget::class.java)) m.updateAppWidget(id, new(R.layout.widget_needs).apply {
            data class Line(val who: String, val title: String, val sub: String, val page: Go)
            val lines = s?.let { it.needs.map { n -> Line(n.agent, kindOf(n).word, if (n.spec.kind == "question") needTitle(n) else plainName(n.agent), Go.Ask(n.id)) } +
                it.cards().filter { w -> w.card.stage == "review" }.sortedByDescending { w -> w.card.updatedAt }.map { w -> Line(w.card.assignee, tr("Ready to check", "รอตรวจ"), w.card.title, Go.Card(w.space.space.id, w.card.id)) } }.orEmpty()
            val tall = m.getAppWidgetOptions(id).getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 200)
            text(R.id.title, tr("Needs you", "รอคุณ"), c.fgDefault.toArgb())
            setViewVisibility(R.id.count, if (lines.isEmpty()) View.GONE else View.VISIBLE); text(R.id.count, "${lines.size}", c.warnFg.toArgb())
            text(R.id.time, s?.kept?.heardAt?.takeIf { it > 0 }?.let { clock(it) }.orEmpty(), c.fgMuted.toArgb())
            removeAllViews(R.id.list)
            for (l in lines.take(((tall - 58) / 50).coerceIn(1, 8))) addView(R.id.list, RemoteViews(app.packageName, R.layout.widget_row).apply {
                faceBitmap(l.who, 96, c.bgInset.toArgb())?.let { setImageViewBitmap(R.id.face, it) }
                text(R.id.title, l.title, c.fgDefault.toArgb()); text(R.id.sub, if (hush) plainName(l.who) else l.sub, c.fgMuted.toArgb())
                setOnClickPendingIntent(R.id.row, open(app, l.page))
            })
            setViewVisibility(R.id.empty, if (lines.isEmpty()) View.VISIBLE else View.GONE); text(R.id.empty, none.ifEmpty { tr("Nothing needs you", "ไม่มีอะไรรอคุณ") }, c.fgSoft.toArgb())
            setOnClickPendingIntent(R.id.box, open(app, null, Tab.Needs))
        })
        for (id in ids(app, WorkWidget::class.java)) m.updateAppWidget(id, new(R.layout.widget_work).apply {
            val busy = s?.everyone()?.filter { it.mood == Mood.Working }.orEmpty()
            text(R.id.title, if (s == null) none else if (busy.isEmpty()) tr("Nobody is working", "ไม่มีใครทำงานอยู่") else tr("${busy.size} working", "กำลังทำ ${busy.size}"), (if (busy.isEmpty()) c.fgSoft else c.workFg).toArgb())
            listOf(R.id.a, R.id.b, R.id.c, R.id.d).forEachIndexed { i, v -> val who = busy.getOrNull(i); setViewVisibility(v, if (who == null) View.GONE else View.VISIBLE); if (who != null) { faceBitmap(who.name, 96, c.bgInset.toArgb())?.let { setImageViewBitmap(v, it) }; setContentDescription(v, plainName(who.name)) } }
            text(R.id.more, if (busy.size > 4) "+${busy.size - 4}" else "", c.fgMuted.toArgb())
            setOnClickPendingIntent(R.id.box, open(app, null, Tab.Agents))
        })
        for (id in ids(app, PlanWidget::class.java)) m.updateAppWidget(id, new(R.layout.widget_plan).apply {
            val p = app.vault.plan?.takeIf { s != null }
            text(R.id.sub, if (p == null) tr("Plans", "โควตา") else listOf(p.provider, p.label).filter { it.isNotBlank() }.joinToString(" · "), c.fgMuted.toArgb())
            text(R.id.title, if (p == null) none.ifEmpty { tr("Waiting for a computer", "รอคอมเปิด") } else tr("${p.left.toInt()}% left", "เหลือ ${p.left.toInt()}%"), c.fgDefault.toArgb())
            text(R.id.time, p?.takeIf { System.currentTimeMillis() - it.at > 3_600_000 }?.let { ago(it.at) }.orEmpty(), c.fgMuted.toArgb())
            val bars = listOf(R.id.ok, R.id.warn, R.id.danger); val use = if (p == null) null else if (p.left < 15) R.id.danger else if (p.left < 40) R.id.warn else R.id.ok
            bars.forEach { setViewVisibility(it, if (it == use) View.VISIBLE else View.GONE) }
            if (p != null) setProgressBar(use!!, 100, p.left.toInt().coerceIn(0, 100), false)
            setOnClickPendingIntent(R.id.box, open(app, Go.Quotas))
        })
    }
}
