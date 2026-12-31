package dev.century.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp

sealed interface Block {
    data class Words(val text: String) : Block
    data class Heading(val text: String) : Block
    data class Point(val mark: String, val text: String, val depth: Int) : Block
    data class Program(val text: String) : Block
    /** What a post is about, in another one's words. */
    data class Quote(val text: String) : Block
}
private val POINT = Regex("^(\\s*)([-*•]|\\d{1,3}[.)])\\s+(.*)$")
private val QUOTE = Regex("^\\s{0,3}>\\s?(.*)$")
private val HEAD = Regex("^#{1,6}\\s+(.*)$")

/** The parts of a post: paragraphs, lists, headings, and code as it was written. */
fun blocks(text: String): List<Block> {
    val out = ArrayList<Block>()
    val words = ArrayList<String>()
    fun close() { if (words.any { it.isNotBlank() }) out += Block.Words(words.joinToString("\n").trim('\n')); words.clear() }
    val lines = text.lines()
    var n = 0
    while (n < lines.size) {
        val line = lines[n]
        val fence = line.trimStart().takeWhile { it == '`' }.takeIf { it.length >= 3 }
        if (fence != null) {
            close()
            val end = (n + 1 until lines.size).firstOrNull { lines[it].trim().let { l -> l.startsWith(fence) && l.all { ch -> ch == '`' } } } ?: lines.size
            out += Block.Program(lines.subList(n + 1, end).joinToString("\n")); n = end + 1; continue
        }
        if (line.trimStart().startsWith("|")) {
            close()
            val end = (n until lines.size).firstOrNull { !lines[it].trimStart().startsWith("|") } ?: lines.size
            out += Block.Program(lines.subList(n, end).joinToString("\n")); n = end; continue
        }
        val quote = QUOTE.find(line); val point = POINT.find(line); val head = HEAD.find(line)
        when {
            quote != null -> { close(); val more = out.lastOrNull() as? Block.Quote; val said = quote.groupValues[1]; if (more != null && n > 0 && QUOTE.matches(lines[n - 1])) out[out.lastIndex] = Block.Quote(more.text + "\n" + said) else out += Block.Quote(said) }
            head != null -> { close(); out += Block.Heading(head.groupValues[1]) }
            point != null -> { close(); val (space, mark, rest) = point.destructured; out += Block.Point(if (mark[0].isDigit()) mark else "•", rest, (space.length / 2).coerceAtMost(3)) }
            line.isBlank() -> close()
            else -> words += line
        }
        n++
    }
    close()
    return out
}

private val INLINE = Regex("`([^`\\n]+)`|\\*\\*([^*\\n]+)\\*\\*|\\[([^\\]\\n]{1,200})]\\((https?://[^\\s)]+)\\)|(https?://[^\\s<>\"]+[^\\s<>\".,;:!?)\\]])|(?<![\\w@])@([\\p{L}\\p{M}\\p{N}_.-]*[\\p{L}\\p{M}\\p{N}_-])")

fun rich(text: String, colors: Colors): AnnotatedString = buildAnnotatedString {
    var at = 0
    for (m in INLINE.findAll(text)) {
        append(text, at, m.range.first); at = m.range.last + 1
        val (code, bold, label, url, bare, name) = m.destructured
        val link = TextLinkStyles(SpanStyle(colors.infoFg, textDecoration = TextDecoration.Underline))
        when {
            code.isNotEmpty() -> withStyle(SpanStyle(fontFamily = Mono, fontSize = Type.code.fontSize, background = colors.bgRaised)) { append(code) }
            bold.isNotEmpty() -> withStyle(SpanStyle(fontFamily = sans(600), fontWeight = FontWeight.SemiBold)) { append(bold) }
            // The address is shown when the words are another address than where the link goes.
            url.isNotEmpty() -> withLink(LinkAnnotation.Url(url, link)) { append(if ("://" in label && label != url) url else label) }
            bare.isNotEmpty() -> withLink(LinkAnnotation.Url(bare, link)) { append(bare) }
            else -> withStyle(SpanStyle(if (name.equals("you", true)) colors.warnFg else colors.infoFg, fontFamily = sans(600), fontWeight = FontWeight.SemiBold)) { append("@$name") }
        }
    }
    append(text, at, text.length)
}

@Composable fun Rich(text: String, color: Color = c.fgDefault, modifier: Modifier = Modifier) {
    val colors = c
    val parts = remember(text) { blocks(text) }
    Column(modifier, Arrangement.spacedBy(6.dp)) {
        for (b in parts) when (b) {
            is Block.Words -> BasicText(remember(b, colors) { rich(b.text, colors) }, style = Type.body.copy(color = color))
            is Block.Heading -> BasicText(remember(b, colors) { rich(b.text, colors) }, Modifier.padding(top = 4.dp), Type.strong.copy(color = color))
            is Block.Point -> Row(Modifier.padding(start = (b.depth * 14).dp), Arrangement.spacedBy(8.dp)) { Txt(b.mark, color = c.fgMuted); BasicText(remember(b, colors) { rich(b.text, colors) }, style = Type.body.copy(color = color)) }
            is Block.Quote -> Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) { Ico("corner", 14.dp, c.fgMuted, Modifier.padding(top = 3.dp)); BasicText(remember(b, colors) { rich(b.text, colors) }, style = Type.small.copy(color = c.fgMuted)) }
            is Block.Program -> Box(Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(c.bgTerm).horizontalScroll(rememberScrollState()).padding(12.dp, 10.dp)) { BasicText(b.text, style = Type.code.copy(color = if (c.dark) c.fgDefault else Color(0xFFEDEAE3)), softWrap = false) }
        }
    }
}
