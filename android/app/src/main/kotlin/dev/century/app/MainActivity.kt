package dev.century.app

import android.content.Intent
import android.content.res.Configuration
import android.os.Bundle
import kotlinx.serialization.json.Json

class MainActivity : Window() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (savedInstanceState == null) go(intent)
        show { Root(App.me) }
    }
    override fun onNewIntent(intent: Intent) { super.onNewIntent(intent); go(intent) }
    /** A notification or a widget opens its page. It only shows something: nothing is done by it. */
    private fun go(intent: Intent) {
        val app = App.me
        val page = intent.getStringExtra(PAGE)?.let { runCatching { Json.decodeFromString<Go>(it) }.getOrNull() }
        val tab = intent.getStringExtra(TAB)?.let { t -> Tab.entries.firstOrNull { it.name == t } }
        if (page != null || tab != null) app.target = Target(tab, page)
    }
    override fun onConfigurationChanged(newConfig: Configuration) { super.onConfigurationChanged(newConfig); App.me.language(App.me.vault.language) }
}
data class Target(val tab: Tab?, val page: Go?)
