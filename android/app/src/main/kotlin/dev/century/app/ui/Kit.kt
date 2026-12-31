package dev.century.app.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

@Composable fun Txt(text: String, style: TextStyle = Type.body, color: Color = c.fgDefault, modifier: Modifier = Modifier, max: Int = Int.MAX_VALUE, align: TextAlign = TextAlign.Unspecified) =
    BasicText(text, modifier, style.merge(TextStyle(color = color, textAlign = align)), overflow = TextOverflow.Ellipsis, maxLines = max)

private val shapes = HashMap<String, Path>()
private fun shape(name: String) = synchronized(shapes) { shapes.getOrPut(name) { PathParser().parsePathString(ICON_PATHS.getValue(name)).toPath() } }

/** An icon next to words needs no label; one on its own is inside [IconBtn], which has one. */
@Composable fun Ico(name: String, size: Dp = 20.dp, color: Color = c.fgIcon, modifier: Modifier = Modifier) {
    val path = remember(name) { shape(name) }
    Canvas(modifier.size(size)) { scale(this.size.width / 24f, Offset.Zero) { drawPath(path, color, style = Stroke(1.65f, cap = StrokeCap.Round, join = StrokeJoin.Round)) } }
}

@Composable fun IconBtn(name: String, label: String, modifier: Modifier = Modifier, color: Color = c.fgIcon, size: Dp = 22.dp, enabled: Boolean = true, onClick: () -> Unit) =
    Box(modifier.size(48.dp).clip(CircleShape).clickable(enabled, label, Role.Button, onClick = onClick).semantics { contentDescription = label }, Alignment.Center) { Ico(name, size, if (enabled) color else c.fgFaint) }

enum class Look { Plain, Primary, Go, No, Ghost }

@Composable fun Btn(text: String, modifier: Modifier = Modifier, look: Look = Look.Plain, icon: String? = null, small: Boolean = false, enabled: Boolean = true, busy: Boolean = false, onClick: () -> Unit) {
    val (back, fore, line) = when (look) {
        Look.Plain -> Triple(c.bgRaised, c.fgDefault, c.borderStrong); Look.Primary -> Triple(c.primaryBg, c.fgOnPrimary, c.primaryBg)
        Look.Go -> Triple(c.approveBg, c.fgOnApprove, c.approveBg); Look.No -> Triple(c.bgRaised, c.dangerFg, c.borderStrong); Look.Ghost -> Triple(Color.Transparent, c.fgSoft, Color.Transparent)
    }
    val on = enabled && !busy
    val shape = RoundedCornerShape(12.dp)
    Row(modifier.heightIn(min = if (small) 44.dp else 48.dp).clip(shape).background(if (enabled) back else c.bgRaised).border(1.dp, if (enabled) line else c.borderSubtle, shape)
        .clickable(on, role = Role.Button, onClick = onClick).padding(horizontal = if (small) 14.dp else 18.dp, vertical = 8.dp),
        Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally), Alignment.CenterVertically) {
        val ink = if (enabled) fore else c.fgFaint
        if (busy) CircularProgressIndicator(Modifier.size(18.dp), ink, 2.dp) else if (icon != null) Ico(icon, 18.dp, ink)
        Txt(text, Type.strong, ink, Modifier.weight(1f, false), align = TextAlign.Center)
    }
}

/** Two buttons side by side; they go under each other when their words need it. */
@OptIn(ExperimentalLayoutApi::class)
@Composable fun Acts(modifier: Modifier = Modifier, content: @Composable FlowRowScope.() -> Unit) =
    FlowRow(modifier.fillMaxWidth(), Arrangement.spacedBy(10.dp), Arrangement.spacedBy(10.dp), content = content)

@Composable fun Panel(modifier: Modifier = Modifier, pad: Boolean = false, content: @Composable ColumnScope.() -> Unit) {
    val shape = RoundedCornerShape(16.dp)
    Column(modifier.fillMaxWidth().clip(shape).background(c.bgSurface).border(1.dp, c.borderSubtle, shape).then(if (pad) Modifier.padding(16.dp, 14.dp) else Modifier), content = content)
}

/** A line in a [Panel]. The first line's upper edge is the panel's own. */
@Composable fun Item(title: String, sub: String = "", lead: (@Composable () -> Unit)? = null, onClick: (() -> Unit)? = null, titleColor: Color = c.fgDefault, wrap: Boolean = false, trail: (@Composable () -> Unit)? = if (onClick != null) ({ Ico("right", 18.dp, c.fgMuted) }) else null) {
    val line = c.borderSubtle
    Row(Modifier.fillMaxWidth().drawBehind { drawRect(line, size = Size(size.width, 1.dp.toPx())) }.then(if (onClick != null) Modifier.clickable(role = Role.Button, onClick = onClick) else Modifier)
        .heightIn(min = 60.dp).padding(16.dp, 10.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        lead?.invoke()
        Column(Modifier.weight(1f)) {
            Txt(title, Type.strong, titleColor, max = if (wrap) Int.MAX_VALUE else 1)
            if (sub.isNotEmpty()) Txt(sub, Type.small, c.fgMuted, max = if (wrap) Int.MAX_VALUE else 1)
        }
        trail?.invoke()
    }
}

@Composable fun Head(text: String, modifier: Modifier = Modifier, end: @Composable RowScope.() -> Unit = {}) =
    Row(modifier.fillMaxWidth().padding(top = 18.dp, bottom = 8.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
        Txt(text, Type.label, c.fgMuted, Modifier.weight(1f).semantics { heading() }); end()
    }

@Composable fun Sq(icon: String, color: Color = c.fgIcon) = Box(Modifier.size(36.dp).clip(RoundedCornerShape(10.dp)).background(c.bgInset), Alignment.Center) { Ico(icon, 19.dp, color) }
@Composable fun Mark(text: String, size: Dp = 36.dp) =
    Box(Modifier.size(size).clip(RoundedCornerShape(10.dp)).background(c.bgInset), Alignment.Center) { Txt(text, if (size < 30.dp) Type.tiny else Type.label, c.fgSoft, max = 1) }

/** The owner, on every device. */
@Composable fun Me(size: Dp = 36.dp) = Box(Modifier.size(size).clip(RoundedCornerShape(size * .28f)).background(c.accent), Alignment.Center) { Ico("user", size * .55f, c.onAccent) }

@Composable fun Dot(color: Color, size: Dp = 8.dp) = Box(Modifier.size(size).background(color, CircleShape))

private val EYES = Color(0xFF141518)
/** `tone`: the colour of the state dot. */
@Composable fun FaceOf(name: String, tone: Color? = null, size: Dp = 36.dp, ring: Color = c.bgSurface) = Box(Modifier.size(size)) {
    val face = remember(name) { faceOf(name) }
    Box(Modifier.matchParentSize().clip(RoundedCornerShape(size * .28f)).background(c.bgInset), Alignment.Center) {
        if (face == null) Ico("user", size * .55f) else Canvas(Modifier.size(size * .67f)) {
            val u = this.size.width / 12f
            fun put(boxes: List<List<Int>>, color: Color) = boxes.forEach { (x, y, w, h) ->
                // Whole pixels: no lines between the blocks.
                val l = kotlin.math.round(x * u); val t = kotlin.math.round(y * u)
                drawRect(color, Offset(l, t), Size(kotlin.math.round((x + w) * u) - l, kotlin.math.round((y + h) * u) - t))
            }
            put(listOf(listOf(2, 4, 8, 7)), Color(FACE_COLORS[face.color])); put(HATS[face.hat], Color(FACE_COLORS[face.hatColor])); put(LOOKS[face.look], EYES)
        }
    }
    if (tone != null) Box(Modifier.align(Alignment.BottomEnd).offset(2.dp, 2.dp).size(if (size < 30.dp) 9.dp else 11.dp).background(ring, CircleShape).padding(2.dp).background(tone, CircleShape))
}

@Composable fun Tag(text: String, color: Color = c.fgSoft, back: Color = c.pillNeutralBg, icon: String? = null) =
    Row(Modifier.clip(RoundedCornerShape(7.dp)).background(back).padding(9.dp, 3.dp), Arrangement.spacedBy(5.dp), Alignment.CenterVertically) { if (icon != null) Ico(icon, 14.dp, color); Txt(text, Type.tiny, color) }

/** `named`: it calls the owner. Else it only counts. */
@Composable fun Badge(n: Int, named: Boolean = true, modifier: Modifier = Modifier) = Box(modifier.defaultMinSize(18.dp, 18.dp).clip(CircleShape).background(if (named) c.warnFg else c.borderStrong).padding(horizontal = 5.dp), Alignment.Center) {
    Txt(if (n > 99) "99+" else "$n", Type.tiny, if (!named) c.fgDefault else if (c.dark) c.fgOnPrimary else Color.White)
}

@Composable fun Chip(text: String, on: Boolean, modifier: Modifier = Modifier, lead: (@Composable () -> Unit)? = null, onClick: () -> Unit) =
    Row(modifier.heightIn(min = 40.dp).clip(CircleShape).background(if (on) c.bgSelected else Color.Transparent).border(1.dp, if (on) c.borderInput else c.borderStrong, CircleShape)
        .clickable(role = Role.Tab, onClick = onClick).padding(14.dp, 8.dp), Arrangement.spacedBy(7.dp), Alignment.CenterVertically) {
        lead?.invoke(); Txt(text, if (on) Type.label else Type.small, if (on) c.fgDefault else c.fgSoft, max = 1)
    }

@Composable fun Chips(modifier: Modifier = Modifier, edge: Dp = 16.dp, content: @Composable RowScope.() -> Unit) =
    Row(modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = edge), Arrangement.spacedBy(8.dp), content = content)

@Composable fun Note(text: String, icon: String = "info", color: Color = c.fgSoft, modifier: Modifier = Modifier) =
    Row(modifier.fillMaxWidth(), Arrangement.spacedBy(10.dp)) { Ico(icon, 17.dp, color, Modifier.padding(top = 2.dp)); Txt(text, Type.small, color) }

/** Text that belongs to a program: a command, a path. */
@Composable fun Code(text: String, modifier: Modifier = Modifier) {
    val shape = RoundedCornerShape(14.dp)
    androidx.compose.foundation.text.selection.SelectionContainer(modifier.fillMaxWidth().clip(shape).background(c.bgTerm).border(1.dp, c.borderSubtle, shape).padding(16.dp, 14.dp)) {
        Txt(text, Type.code, if (c.dark) c.fgDefault else Color(0xFFEDEAE3))
    }
}

@Composable fun Radio(on: Boolean, many: Boolean = false) {
    val shape = if (many) RoundedCornerShape(6.dp) else CircleShape
    Box(Modifier.size(20.dp).clip(shape).background(if (on && many) c.accent else Color.Transparent).border(2.dp, if (on) (if (many) c.accent else c.accentFg) else c.borderInput, shape), Alignment.Center) {
        if (on && many) Ico("check", 14.dp, c.onAccent) else if (on) Dot(c.accentFg, 10.dp)
    }
}

@Composable fun Pick(title: String, sub: String, on: Boolean, many: Boolean = false, onClick: () -> Unit) {
    val shape = RoundedCornerShape(14.dp)
    Row(Modifier.fillMaxWidth().padding(bottom = 10.dp).clip(shape).background(if (on) c.accentSoft else c.bgSurface).border(if (on) 2.dp else 1.dp, if (on) c.accentFg else c.borderStrong, shape)
        .clickable(role = if (many) Role.Checkbox else Role.RadioButton, onClick = onClick).heightIn(min = 60.dp).padding(16.dp, 12.dp), Arrangement.spacedBy(14.dp), Alignment.CenterVertically) {
        Radio(on, many)
        Column(Modifier.weight(1f)) { Txt(title, Type.strong); if (sub.isNotEmpty()) Txt(sub, Type.small, c.fgMuted) }
    }
}

@Composable fun Switch(on: Boolean) = Box(Modifier.semantics { stateDescription = if (on) tr("On", "เปิด") else tr("Off", "ปิด") }.size(52.dp, 32.dp).clip(CircleShape).background(if (on) c.accent else c.borderStrong).padding(6.dp), if (on) Alignment.CenterEnd else Alignment.CenterStart) { Dot(if (on) c.onAccent else c.fgSoft, 20.dp) }

@Composable fun Field(value: String, onChange: (String) -> Unit, hint: String, modifier: Modifier = Modifier, lines: Int = 1, bad: Boolean = false, mono: Boolean = false,
    keys: KeyboardOptions = KeyboardOptions.Default, actions: KeyboardActions = KeyboardActions.Default, look: VisualTransformation = VisualTransformation.None, end: (@Composable () -> Unit)? = null) {
    var focused by remember { mutableStateOf(false) }
    val shape = RoundedCornerShape(14.dp)
    BasicTextField(value, onChange, modifier.fillMaxWidth().onFocusChanged { focused = it.isFocused }, textStyle = (if (mono) Type.code else Type.body).copy(color = c.fgDefault), cursorBrush = SolidColor(c.accentFg),
        singleLine = lines == 1, minLines = lines, keyboardOptions = keys, keyboardActions = actions, visualTransformation = look) { inner ->
        Row(Modifier.clip(shape).background(c.bgInput).border(1.dp, if (bad) c.dangerFg else if (focused) c.accentFg else c.borderInput, shape).heightIn(min = 48.dp).padding(start = 16.dp, end = if (end != null) 4.dp else 16.dp),
            verticalAlignment = if (lines > 1) Alignment.Top else Alignment.CenterVertically) {
            Box(Modifier.weight(1f).padding(vertical = 12.dp)) { if (value.isEmpty()) Txt(hint, Type.body, c.fgMuted, max = lines); inner() }
            end?.invoke()
        }
    }
}


@Composable fun Top(title: String, sub: String = "", back: (() -> Unit)? = null, close: Boolean = false, acts: @Composable RowScope.() -> Unit = {}) =
    Row(Modifier.fillMaxWidth().statusBarsPadding().heightIn(min = 56.dp).padding(start = if (back != null) 4.dp else 16.dp, end = 8.dp, top = 4.dp, bottom = 4.dp), Arrangement.spacedBy(4.dp), Alignment.CenterVertically) {
        if (back != null) IconBtn(if (close) "x" else "left", if (close) tr("Close", "ปิด") else tr("Back", "กลับ"), onClick = back)
        Column(Modifier.weight(1f)) {
            Txt(title, if (back != null) Type.head else Type.title, max = 1, modifier = Modifier.semantics { heading() })
            if (sub.isNotEmpty()) Txt(sub, Type.small, c.fgMuted, max = 1)
        }
        acts()
    }

/** The actions under a page: always above the keyboard and the system's bar. */
@Composable fun Foot(content: @Composable ColumnScope.() -> Unit) {
    val line = c.borderSubtle
    Column(Modifier.fillMaxWidth().background(c.bgRail).drawBehind { drawRect(line, size = Size(size.width, 1.dp.toPx())) }
        .windowInsetsPadding(WindowInsets.navigationBars.union(WindowInsets.ime)).padding(16.dp, 12.dp), Arrangement.spacedBy(10.dp), content = content)
}

@Composable fun Empty(icon: String, title: String, text: String, tone: Color = c.fgMuted, act: (@Composable () -> Unit)? = null) =
    Column(Modifier.fillMaxWidth().padding(28.dp, 96.dp, 28.dp, 24.dp), Arrangement.spacedBy(6.dp), Alignment.CenterHorizontally) {
        Ico(icon, 40.dp, tone); Spacer(Modifier.height(8.dp)); Txt(title, Type.title, align = TextAlign.Center); Txt(text, Type.body, c.fgSoft, align = TextAlign.Center)
        if (act != null) { Spacer(Modifier.height(14.dp)); act() }
    }

@Composable fun Bones(rows: Int = 5) = Column(Modifier.padding(16.dp, 8.dp), Arrangement.spacedBy(20.dp)) {
    repeat(rows) { n -> Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        val b = c.bgRaised
        Box(Modifier.size(36.dp).background(b, RoundedCornerShape(10.dp)))
        Column(Modifier.weight(1f).padding(top = 4.dp), Arrangement.spacedBy(9.dp)) { for (w in listOf(.34f, listOf(.88f, .72f, .94f, .5f, .85f)[n % 5])) Box(Modifier.fillMaxWidth(w).height(12.dp).background(b, RoundedCornerShape(6.dp))) }
    } }
}

@Composable fun Bar(part: Float, color: Color = c.okFg) {
    val back = c.borderStrong
    Canvas(Modifier.fillMaxWidth().height(8.dp)) {
        val r = CornerRadius(size.height / 2)
        drawRoundRect(back, cornerRadius = r); if (part > 0) drawRoundRect(color, size = Size((size.width * part.coerceIn(0f, 1f)).coerceAtLeast(size.height), size.height), cornerRadius = r)
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable fun Sheet(onClose: () -> Unit, content: @Composable ColumnScope.() -> Unit) = ModalBottomSheet(onClose, sheetState = rememberModalBottomSheetState(true), containerColor = c.bgSurface, contentColor = c.fgDefault, scrimColor = c.bgScrim,
    dragHandle = { Box(Modifier.padding(top = 12.dp, bottom = 14.dp).size(36.dp, 4.dp).background(c.borderInput, CircleShape)) }) {
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp).padding(bottom = 12.dp), content = content)
}

/** A list of actions or choices from the bottom of the screen. */
@Composable fun MenuRow(text: String, icon: String? = null, color: Color = c.fgDefault, on: Boolean = false, sub: String = "", lead: (@Composable () -> Unit)? = null, onClick: () -> Unit) =
    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).clickable(role = Role.Button, onClick = onClick).heightIn(min = 52.dp).padding(8.dp, 8.dp), Arrangement.spacedBy(14.dp), Alignment.CenterVertically) {
        if (lead != null) lead() else if (icon != null) Ico(icon, 20.dp, if (color == c.fgDefault) c.fgIcon else color)
        Column(Modifier.weight(1f)) { Txt(text, Type.body, color); if (sub.isNotEmpty()) Txt(sub, Type.small, c.fgMuted) }
        if (on) Ico("check", 18.dp, c.accentFg)
    }

/** Three at one table. The table takes the text's colour, so it reads on light and dark. */
@Composable fun Logo(width: Dp = 64.dp) {
    val table = c.fgDefault
    Canvas(Modifier.size(width, width * 9 / 16).semantics { contentDescription = "Century" }) {
        val u = size.width / 16
        fun put(x: Int, y: Int, w: Int, h: Int, color: Color) = drawRect(color, Offset(x * u, y * u), Size(w * u, h * u))
        put(1, 2, 4, 4, Color(0xFFF86A4B)); put(6, 1, 4, 5, Color(0xFFF7B52C)); put(11, 2, 4, 4, Color(0xFF22B48D)); put(0, 6, 16, 2, table)
    }
}
