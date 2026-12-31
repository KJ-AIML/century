package dev.century.app

import android.app.KeyguardManager
import android.content.Intent
import android.hardware.biometrics.BiometricManager
import android.hardware.biometrics.BiometricPrompt
import android.os.Build
import android.os.CancellationSignal
import android.provider.Settings
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import dev.century.app.ui.*

/** What each window of the app has: its look, its link to the relay while it is shown, and the lock. */
abstract class Window : ComponentActivity() {
    private var answer: ((Boolean) -> Unit)? = null
    private val ask = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { r -> answer?.invoke(r.resultCode == RESULT_OK); answer = null }

    fun show(content: @Composable () -> Unit) = setContent {
        val app = App.me
        val colors = themes[if (app.theme == "auto") { if (isSystemInDarkTheme()) "dark" else "light" } else app.theme] ?: themes.getValue("dark")
        LaunchedEffect(colors) { val none = android.graphics.Color.TRANSPARENT; val bars = if (colors.dark) SystemBarStyle.dark(none) else SystemBarStyle.light(none, none); enableEdgeToEdge(bars, bars) }
        val hidden = app.lock
        LaunchedEffect(hidden) {
            // The list of recent apps shows no conversations when the app is locked.
            if (Build.VERSION.SDK_INT >= 33) setRecentsScreenshotEnabled(!hidden) else if (hidden) window.addFlags(WindowManager.LayoutParams.FLAG_SECURE) else window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
        }
        CenturyTheme(colors, content)
    }
    override fun onStart() { super.onStart(); App.me.front(true) }
    override fun onStop() { App.me.front(false); super.onStop() }

    /** Asks for a fingerprint, a face or the phone's own PIN. */
    @Suppress("DEPRECATION")
    fun confirm(why: String, done: (Boolean) -> Unit) {
        if (Build.VERSION.SDK_INT >= 30) {
            BiometricPrompt.Builder(this).setTitle("Century").setSubtitle(why).setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_WEAK or BiometricManager.Authenticators.DEVICE_CREDENTIAL).build()
                .authenticate(CancellationSignal(), mainExecutor, object : BiometricPrompt.AuthenticationCallback() {
                    override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult?) = done(true)
                    override fun onAuthenticationError(code: Int, text: CharSequence?) = done(false)
                })
            return
        }
        val intent: Intent = getSystemService(KeyguardManager::class.java).createConfirmDeviceCredentialIntent("Century", why) ?: return done(false)
        answer = done; ask.launch(intent)
    }
}

@Composable fun LockPage() {
    val app = App.me; val window = LocalContext.current as? Window
    var secure by remember { mutableStateOf(app.secure()) }
    LifecycleResumeEffect(Unit) { secure = app.secure(); onPauseOrDispose {} }
    fun open() { if (app.secure()) window?.confirm(tr("Open Century", "เปิด Century")) { ok -> if (ok) app.unlock() } }
    LaunchedEffect(secure) { open() }
    Column(Modifier.fillMaxSize().systemBarsPadding().padding(24.dp), Arrangement.Center, Alignment.CenterHorizontally) {
        Logo(72.dp); Spacer(Modifier.height(20.dp)); Txt(tr("Century is locked", "Century ล็อกอยู่"), Type.title); Spacer(Modifier.height(20.dp))
        if (secure) Btn(tr("Unlock", "ปลดล็อก"), look = Look.Primary, icon = "key") { open() }
        else {
            // The phone's own lock was taken off after this one was turned on: it does not open without either.
            Txt(tr("This phone has no screen lock now. Set one to open Century, or sign out and enter the relay password again.", "มือถือเครื่องนี้ไม่มีล็อกหน้าจอแล้ว ตั้งใหม่เพื่อเปิด Century หรือออกแล้วใส่รหัส relay อีกครั้ง"), Type.body, c.fgMuted, Modifier.widthIn(max = 360.dp), align = TextAlign.Center); Spacer(Modifier.height(20.dp))
            Btn(tr("Set a screen lock", "ตั้งล็อกหน้าจอ"), look = Look.Primary, icon = "shield") { window?.startActivity(Intent(Settings.ACTION_SECURITY_SETTINGS)) }; Spacer(Modifier.height(10.dp))
            Btn(tr("Sign out of this relay", "ออกจาก relay นี้"), look = Look.No, icon = "leave") { app.signOut() }
        }
    }
}
