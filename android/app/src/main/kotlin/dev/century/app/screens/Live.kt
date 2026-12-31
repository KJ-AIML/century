package dev.century.app.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import dev.century.app.*
import dev.century.app.ui.*
import dev.century.core.OrderError
import dev.century.core.Screen
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

data class Seen(val screen: Screen?, val error: String?)

/** The terminal of an agent (`sessionId`) or of a command (`promptId`) on its computer, as it is now. */
@Composable fun watch(computer: String, key: String, id: String, on: Boolean = true): Seen {
    val desk = desk
    var seen by remember(computer, id) { mutableStateOf(Seen(null, null)) }
    LaunchedEffect(computer, id, on) {
        if (!on || computer.isEmpty()) return@LaunchedEffect
        var at = ""
        while (isActive) {
            try {
                val next = desk.link.look(computer, JsonObject(mapOf(key to JsonPrimitive(id))), at)
                if (!next.same) { at = next.at; seen = Seen(next, null) } else if (seen.error != null) seen = seen.copy(error = null)
            } catch (e: OrderError) { seen = seen.copy(error = said(e)); delay(3_000) } catch (_: IllegalArgumentException) { delay(3_000) }
        }
    }
    return seen
}

@Composable fun Terminal(s: Seen, modifier: Modifier = Modifier, corner: androidx.compose.ui.unit.Dp = 14.dp) {
    val shape = RoundedCornerShape(corner)
    val ink = if (c.dark) c.fgDefault else Color(0xFFEDEAE3)
    Column(modifier.fillMaxWidth().clip(shape).background(c.bgTerm).border(1.dp, c.borderSubtle, shape)) {
        val lines = s.screen?.lines.orEmpty().dropLastWhile { it.isBlank() }
        val down = rememberScrollState()
        LaunchedEffect(lines) { down.scrollTo(down.maxValue) }
        Box(Modifier.verticalScroll(down).horizontalScroll(rememberScrollState()).padding(16.dp, 14.dp)) {
            if (lines.isEmpty()) Txt(s.error ?: tr("Reading the screen", "กำลังอ่านจอ"), Type.small, Color(0xFF93959C)) else Txt(lines.joinToString("\n") { it.trimEnd() }, Type.code, ink)
        }
    }
}

/** Keys that answer a waiting terminal. They go to the real computer. */
@Composable fun Keys(computer: String, key: String, id: String, on: Boolean) {
    val desk = desk; val act = rememberAct()
    var typing by remember { mutableStateOf(false) }
    var text by remember { mutableStateOf("") }
    fun press(data: String) = act.go { desk.order(computer, "agent.type", key to JsonPrimitive(id), "data" to JsonPrimitive(data)) }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            for ((label, data) in listOf("Enter" to "\r", "Esc" to "\u001b", "↑" to "\u001b[A", "↓" to "\u001b[B")) Btn(label, Modifier.weight(1f), small = true, enabled = on) { press(data) }
            Btn(tr("Type", "พิมพ์"), Modifier.weight(1.2f), small = true, enabled = on) { typing = !typing }
        }
        if (typing && on) Field(text, { text = it }, tr("Text for the terminal", "ข้อความที่จะพิมพ์ในเทอร์มินัล"), mono = true, keys = androidx.compose.foundation.text.KeyboardOptions(autoCorrectEnabled = false),
            end = { IconBtn("send", tr("Type it on the computer", "พิมพ์ลงบนคอม"), enabled = text.isNotEmpty() && act.busy == null) { press(text + "\r"); text = "" } })
    }
}
