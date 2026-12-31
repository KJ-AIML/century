package dev.century.app.screens

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.semantics.contentType
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.*
import androidx.compose.ui.unit.dp
import dev.century.app.App
import dev.century.app.said
import dev.century.app.ui.*
import dev.century.core.Me
import dev.century.core.PhoneCode
import dev.century.core.Relay
import dev.century.core.RelayError
import dev.century.app.BuildConfig
import dev.century.core.relayAddress
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import okhttp3.HttpUrl

@Composable fun Connect() {
    val app = App.me
    val scope = rememberCoroutineScope()
    var url by rememberSaveable { mutableStateOf(app.vault.url) }
    // Not saved with the screen: the password never goes into Android's saved state.
    var password by remember { mutableStateOf("") }
    var name by rememberSaveable { mutableStateOf(app.vault.name) }
    var shown by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var badUrl by remember { mutableStateOf<String?>(null) }
    var badPassword by remember { mutableStateOf<String?>(null) }
    var scanning by rememberSaveable { mutableStateOf(false) }
    // Holds the password, so it is not saved with the screen either.
    var code by remember { mutableStateOf<PhoneCode?>(null) }
    var badCode by remember { mutableStateOf<String?>(null) }
    val ready = url.isNotBlank() && password.isNotBlank() && !busy
    fun enter(address: HttpUrl, secret: String, wrong: (String) -> Unit, unreached: (String) -> Unit) {
        busy = true
        scope.launch {
            try { app.signIn(Relay(address, secret, Me(app.vault.deviceId, name.trim().ifEmpty { app.vault.name })), secret) }
            catch (e: CancellationException) { throw e }
            catch (e: RelayError) {
                if (e.wrongPassword) wrong(tr("This password does not match the relay. If you don't remember it, scan the QR code on your computer: Settings > Relays > Add phone.", "รหัสนี้ไม่ตรงกับ relay ถ้าจำไม่ได้ สแกน QR จากคอม: ตั้งค่า > รีเลย์ > เพิ่มมือถือ"))
                else unreached(if (e.status == 0) said(e) else tr("This address is not a Century relay.", "ที่อยู่นี้ไม่ใช่ relay ของ Century"))
            } catch (_: Exception) { unreached(tr("This address is not a Century relay.", "ที่อยู่นี้ไม่ใช่ relay ของ Century")) }
            busy = false
        }
    }
    fun go() {
        if (!ready) return
        badUrl = null; badPassword = null
        val address = relayAddress(url, BuildConfig.DEBUG)
        if (address == null) { badUrl = tr("Use the relay's https address, as on your computer.", "ใส่ที่อยู่ https ของ relay เหมือนบนคอม"); return }
        enter(address, password.trim(), { badPassword = it }, { badUrl = it })
    }
    fun scan() { code = null; badCode = null; scanning = true }
    BackHandler(scanning || code != null) { if (!busy) { scanning = false; code = null } }
    if (scanning) { Scan({ scanning = false }) { code = it; badCode = null; scanning = false }; return }
    code?.let { found ->
        // Nothing is sent before the owner has seen where to.
        Column(Modifier.fillMaxSize()) {
            Top(tr("Scanned", "สแกนแล้ว"), back = { if (!busy) code = null })
            Column(Modifier.weight(1f).widthIn(max = 520.dp).align(Alignment.CenterHorizontally).verticalScroll(rememberScrollState()).padding(24.dp, 12.dp)) {
                Txt(tr("Sign in to this relay?", "เข้า relay นี้ไหม"), Type.big)
                Txt(tr("Check that the address matches the one on your computer.", "ดูว่าที่อยู่ตรงกับบนจอคอมของคุณ"), color = c.fgSoft, modifier = Modifier.padding(top = 6.dp, bottom = 16.dp))
                Panel {
                    Item(found.name.ifEmpty { tr("Relay", "Relay") }, found.address.toString().removePrefix("https://").removeSuffix("/"), { Sq("link") }, wrap = true)
                    Item(tr("Password", "รหัส"), tr("From the QR code", "ได้จาก QR แล้ว"), { Sq("key") })
                }
                badCode?.let { Bad(it) }
                Label(tr("Name of this device", "ชื่อเครื่องนี้"))
                Field(name, { name = it.take(60) }, app.vault.name, keys = KeyboardOptions(imeAction = ImeAction.Done))
                Note(tr("Your password is kept in Android's own key storage and goes only to this relay.", "รหัสเก็บในที่เก็บรหัสของ Android ไม่ส่งไปที่อื่นนอกจาก relay นี้"), "shield", modifier = Modifier.padding(top = 18.dp))
            }
            Column(Modifier.widthIn(max = 520.dp).align(Alignment.CenterHorizontally).windowInsetsPadding(WindowInsets.navigationBars.union(WindowInsets.ime)).padding(24.dp, 12.dp), Arrangement.spacedBy(4.dp)) {
                Btn(tr("Sign in", "เข้าใช้งาน"), Modifier.fillMaxWidth(), Look.Primary, busy = busy) {
                    badCode = null
                    enter(found.address, found.password, { badCode = tr("The relay does not accept this code. Its password may have changed. Show a new one on the computer.", "relay ไม่รับ QR นี้ รหัสอาจเปลี่ยนไปแล้ว แสดง QR ใหม่บนคอม") }, { badCode = it })
                }
                Btn(tr("Scan again", "สแกนใหม่"), Modifier.fillMaxWidth(), Look.Ghost, "qr", enabled = !busy) { scan() }
            }
        }
        return
    }
    Column(Modifier.fillMaxSize().statusBarsPadding(), horizontalAlignment = Alignment.CenterHorizontally) {
        Column(Modifier.weight(1f).widthIn(max = 520.dp).verticalScroll(rememberScrollState()).padding(24.dp, 20.dp)) {
            Logo()
            Spacer(Modifier.height(20.dp))
            Txt(tr("Sign in to your relay", "เข้า relay ของคุณ"), Type.big)
            Txt(tr("Use the same address and password as on your computer. You will see every Space on this relay.", "ใช้ที่อยู่และรหัสเดียวกับบนคอม แล้วจะเห็นทุก Space ที่อยู่ใน relay นี้"), color = c.fgSoft, modifier = Modifier.padding(top = 6.dp, bottom = 8.dp))
            Label(tr("Relay address", "ที่อยู่ relay"))
            Field(url, { url = it; badUrl = null }, "https://", bad = badUrl != null, keys = KeyboardOptions(autoCorrectEnabled = false, keyboardType = KeyboardType.Uri, imeAction = ImeAction.Next))
            badUrl?.let { Bad(it) }
            Label(tr("Password", "รหัส"))
            Field(password, { password = it; badPassword = null }, "", Modifier.semantics { contentType = ContentType.Password }, bad = badPassword != null, look = if (shown) VisualTransformation.None else PasswordVisualTransformation(),
                keys = KeyboardOptions(autoCorrectEnabled = false, keyboardType = KeyboardType.Password, imeAction = ImeAction.Next),
                end = { IconBtn(if (shown) "eye-off" else "eye", if (shown) tr("Hide the password", "ซ่อนรหัส") else tr("Show the password", "แสดงรหัส")) { shown = !shown } })
            badPassword?.let { Bad(it) }
            Label(tr("Name of this device", "ชื่อเครื่องนี้"))
            Field(name, { name = it.take(60) }, app.vault.name, keys = KeyboardOptions(imeAction = ImeAction.Go), actions = KeyboardActions(onGo = { go() }))
            Note(tr("Your password is kept in Android's own key storage and goes only to this relay.", "รหัสเก็บในที่เก็บรหัสของ Android ไม่ส่งไปที่อื่นนอกจาก relay นี้"), "shield", modifier = Modifier.padding(top = 18.dp))
        }
        Column(Modifier.widthIn(max = 520.dp).windowInsetsPadding(WindowInsets.navigationBars.union(WindowInsets.ime)).padding(24.dp, 12.dp), Arrangement.spacedBy(4.dp)) {
            Btn(if (badPassword != null) tr("Try again", "ลองอีกครั้ง") else tr("Sign in", "เข้าใช้งาน"), Modifier.fillMaxWidth(), Look.Primary, enabled = ready || busy, busy = busy) { go() }
            Btn(tr("Scan QR from computer", "สแกน QR จากคอม"), Modifier.fillMaxWidth(), Look.Ghost, "qr", enabled = !busy) { scan() }
        }
    }
}
@Composable private fun Label(text: String) = Txt(text, Type.label, modifier = Modifier.padding(top = 16.dp, bottom = 6.dp))
@Composable private fun Bad(text: String) = Note(text, "alert", c.dangerFg, Modifier.padding(top = 8.dp))
