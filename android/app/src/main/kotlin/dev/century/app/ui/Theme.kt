package dev.century.app.ui

import android.graphics.fonts.Font as AndroidFont
import android.graphics.fonts.FontFamily as AndroidFamily
import android.os.Build
import androidx.annotation.RequiresApi
import androidx.compose.foundation.LocalIndication
import androidx.compose.material3.ripple
import androidx.compose.foundation.text.selection.LocalTextSelectionColors
import androidx.compose.foundation.text.selection.TextSelectionColors
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.text.ExperimentalTextApi
import androidx.compose.ui.text.PlatformTextStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontVariation
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.font.Typeface
import androidx.compose.ui.text.style.LineHeightStyle
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import dev.century.app.App
import dev.century.app.R

val LocalColors = staticCompositionLocalOf { Black }
/** The theme's colours, the same names as on the desktop. */
val c: Colors @Composable get() = LocalColors.current

/** The interface language. Follows the phone until the person chooses. */
var thai by mutableStateOf(false)
fun tr(en: String, th: String) = if (thai) th else en

/**
 * Geist has no Thai letters. As on the desktop, Noto Sans Thai comes with the app, so Thai is as bold as the
 * words around it. Before Android 10 the phone's own Thai font is used.
 */
private val families = HashMap<Pair<Int, Int>, FontFamily>()
private fun family(file: Int, weight: Int): FontFamily = synchronized(families) { families.getOrPut(file to weight) { if (Build.VERSION.SDK_INT >= 29) joined(file, weight) else plain(file, weight) } }
@OptIn(ExperimentalTextApi::class)
private fun plain(file: Int, weight: Int) = FontFamily(Font(file, FontWeight(weight), variationSettings = FontVariation.Settings(FontVariation.weight(weight))))
@RequiresApi(29) private fun joined(file: Int, weight: Int): FontFamily {
    fun one(id: Int) = AndroidFamily.Builder(AndroidFont.Builder(App.me.resources, id).setFontVariationSettings("'wght' $weight").setWeight(weight).build()).build()
    return FontFamily(Typeface(android.graphics.Typeface.CustomFallbackBuilder(one(file)).addCustomFallback(one(R.font.noto_thai)).setSystemFallback("sans-serif").setStyle(android.graphics.fonts.FontStyle(weight, 0)).build()))
}
fun sans(weight: Int) = family(R.font.geist, weight)
val Mono get() = family(R.font.geist_mono, 400)

private fun style(size: Int, line: Double, weight: Int = 400, family: FontFamily = sans(weight)) = TextStyle(
    fontFamily = family, fontSize = size.sp, fontWeight = FontWeight(weight), lineHeight = line.em,
    // Thai marks above and below the line are never cut off.
    platformStyle = PlatformTextStyle(includeFontPadding = false), lineHeightStyle = LineHeightStyle(LineHeightStyle.Alignment.Center, LineHeightStyle.Trim.None),
)
object Type {
    val big = style(26, 1.4, 600)
    val title = style(22, 1.35, 600)
    val head = style(17, 1.4, 600)
    val strong = style(15, 1.5, 600)
    val body = style(15, 1.55)
    val small = style(13, 1.5)
    val label = style(13, 1.5, 600)
    val tiny = style(12, 1.3, 600)
    val code = style(13, 1.6, 400, Mono)
}

@Composable
fun CenturyTheme(colors: Colors, content: @Composable () -> Unit) = CompositionLocalProvider(
    LocalColors provides colors,
    LocalIndication provides ripple(color = colors.fgDefault),
    LocalTextSelectionColors provides TextSelectionColors(colors.accent, colors.accent.copy(alpha = .35f)),
    content = content,
)
internal val themes get() = mapOf("dark" to Black, "graphite" to Graphite, "light" to Light)
