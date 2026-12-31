package dev.century.app.screens

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import dev.century.app.*
import dev.century.app.ui.*
import dev.century.core.LinkState

fun themeWord(t: String) = when (t) { "dark" -> tr("Black", "ดำ"); "graphite" -> tr("Graphite", "เทาเข้ม"); "light" -> tr("Light", "สว่าง"); else -> tr("As the phone", "ตามมือถือ") }
fun languageWord(l: String) = when (l) { "th" -> "ไทย"; "en" -> "English"; else -> tr("As the phone", "ตามมือถือ") }

@Composable fun You() {
    val app = App.me; val s = state; val desk = desk
    var sheet by remember { mutableStateOf("") }
    var language by remember { mutableStateOf(app.vault.language) }
    Column(Modifier.fillMaxSize()) {
        Top(tr("You", "คุณ")); Offline()
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(16.dp, 0.dp, 16.dp, 24.dp)) {
            Panel { Item(desk.relay.me.name, if (s.offline) tr("Not connected", "ไม่ได้เชื่อมต่อ") else tr("Connected to the relay", "เชื่อม relay แล้ว"), { Me() }, trail = { Dot(if (s.offline || s.refused) c.fgFaint else c.okFg) }) }
            Head(tr("Relay", "Relay"))
            Panel {
                Item(desk.relay.url.host, tr(many(s.kept.spaces.size, "Space"), "${s.kept.spaces.size} Space"), { Sq("cloud") })
                Item(tr("Live link", "การเชื่อมสด"), when (s.link) { LinkState.On -> tr("On · ${many(s.computers.size, "computer")} connected", "เปิดอยู่ · เชื่อมคอม ${s.computers.size} เครื่อง"); LinkState.Old -> tr("This relay does not have it yet", "relay ตัวนี้ยังไม่มี"); LinkState.Refused -> tr("The password was not taken", "relay ไม่รับรหัส"); else -> tr("Connecting", "กำลังเชื่อม") }, { Sq("activity") }, trail = { Dot(if (s.link == LinkState.On) c.okFg else c.fgFaint) })
            }
            Head(tr("Look", "หน้าตา"))
            Panel { Item(tr("Theme", "ธีม"), themeWord(app.theme), { Sq("sun") }, { sheet = "theme" }); Item(tr("Language", "ภาษา"), languageWord(language), { Sq("user") }, { sheet = "language" }) }
            Spacer(Modifier.height(20.dp))
            Btn(tr("Sign out of this relay", "ออกจาก relay นี้"), Modifier.fillMaxWidth(), Look.No, "leave") { sheet = "out" }
        }
    }
    when (sheet) {
        "theme" -> Sheet({ sheet = "" }) { for (t in listOf("auto", "dark", "graphite", "light")) MenuRow(themeWord(t), on = app.theme == t) { app.pick(t); sheet = "" } }
        "language" -> Sheet({ sheet = "" }) { for (l in listOf("auto", "th", "en")) MenuRow(languageWord(l), on = language == l) { app.language(l); language = l; sheet = "" } }
        "out" -> Sheet({ sheet = "" }) {
            Txt(tr("Sign out?", "ออกจาก relay ไหม"), Type.head)
            Txt(tr("The password and the conversations kept on this phone are removed. Nothing changes on your computers.", "รหัสและข้อความที่เก็บในมือถือเครื่องนี้จะถูกลบ บนคอมไม่มีอะไรเปลี่ยน"), color = c.fgSoft, modifier = Modifier.padding(top = 4.dp, bottom = 16.dp))
            Acts { Btn(tr("Stay", "อยู่ต่อ"), Modifier.weight(1f)) { sheet = "" }; Btn(tr("Sign out", "ออก"), Modifier.weight(1f), Look.No, "leave") { sheet = ""; app.signOut() } }
        }
    }
}
