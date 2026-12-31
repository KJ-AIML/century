package dev.century.app.screens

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
import dev.century.core.Relay
import dev.century.core.RelayError
import dev.century.app.BuildConfig
import dev.century.core.relayAddress
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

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
    val ready = url.isNotBlank() && password.isNotBlank() && !busy
    fun go() {
        if (!ready) return
        badUrl = null; badPassword = null
        val address = relayAddress(url, BuildConfig.DEBUG)
        if (address == null) { badUrl = tr("Use the relay's https address, as on your computer.", "ใส่ที่อยู่ https ของ relay เหมือนบนคอม"); return }
        busy = true
        scope.launch {
            try { app.signIn(Relay(address, password.trim(), Me(app.vault.deviceId, name.trim().ifEmpty { app.vault.name })), password.trim()) }
            catch (e: CancellationException) { throw e }
            catch (e: RelayError) {
                if (e.wrongPassword) badPassword = tr("This password does not match the relay. Find it on your computer: Settings, then Relays.", "รหัสนี้ไม่ตรงกับ relay ดูรหัสได้ที่คอม: ตั้งค่า แล้วเปิด Relay")
                else badUrl = if (e.status == 0) said(e) else tr("This address is not a Century relay.", "ที่อยู่นี้ไม่ใช่ relay ของ Century")
            } catch (_: Exception) { badUrl = tr("This address is not a Century relay.", "ที่อยู่นี้ไม่ใช่ relay ของ Century") }
            busy = false
        }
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
        Column(Modifier.widthIn(max = 520.dp).windowInsetsPadding(WindowInsets.navigationBars.union(WindowInsets.ime)).padding(24.dp, 12.dp)) {
            Btn(if (badPassword != null) tr("Try again", "ลองอีกครั้ง") else tr("Sign in", "เข้าใช้งาน"), Modifier.fillMaxWidth(), Look.Primary, enabled = ready || busy, busy = busy) { go() }
        }
    }
}
@Composable private fun Label(text: String) = Txt(text, Type.label, modifier = Modifier.padding(top = 16.dp, bottom = 6.dp))
@Composable private fun Bad(text: String) = Note(text, "alert", c.dangerFg, Modifier.padding(top = 8.dp))
