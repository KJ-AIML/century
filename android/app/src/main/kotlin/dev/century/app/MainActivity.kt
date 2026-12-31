package dev.century.app

import android.content.res.Configuration
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.runtime.LaunchedEffect
import dev.century.app.ui.CenturyTheme
import dev.century.app.ui.themes

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            val app = App.me
            val colors = themes[if (app.theme == "auto") { if (isSystemInDarkTheme()) "dark" else "light" } else app.theme] ?: themes.getValue("dark")
            LaunchedEffect(colors) {
                val none = android.graphics.Color.TRANSPARENT
                val bars = if (colors.dark) SystemBarStyle.dark(none) else SystemBarStyle.light(none, none)
                enableEdgeToEdge(bars, bars)
            }
            CenturyTheme(colors) { Root(app) }
        }
    }
    override fun onStart() { super.onStart(); App.me.front(true) }
    override fun onStop() { App.me.front(false); super.onStop() }
    override fun onConfigurationChanged(newConfig: Configuration) { super.onConfigurationChanged(newConfig); App.me.language(App.me.vault.language) }
}
