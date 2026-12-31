package dev.century.app

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import androidx.core.content.FileProvider
import dev.century.app.ui.tr
import dev.century.core.Attachment
import dev.century.core.Desk
import dev.century.core.OrderError
import java.io.ByteArrayOutputStream
import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** A file another app or the picker gives. */
data class Given(val uri: Uri, val name: String, val mime: String, val size: Long)
const val MOST_FILES = 8
private const val MOST = 25 * 1024 * 1024
private fun authority(c: Context) = c.packageName + ".opened"

/** Only what another app lends: never a path, which could point at this app's own files. The other app may be slow to say. */
suspend fun given(c: Context, uri: Uri): Given? = withContext(Dispatchers.IO) { ask(c, uri) }
private fun ask(c: Context, uri: Uri): Given? {
    if (uri.scheme != "content" || uri.authority.orEmpty().substringAfter('@') == authority(c)) return null
    return try {
        val r = c.contentResolver
        var name = "file"; var size = 0L
        r.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { if (it.moveToFirst()) {
            // An app may leave either out.
            fun at(column: String) = it.getColumnIndex(column).takeIf { i -> i >= 0 && !it.isNull(i) }
            at(OpenableColumns.DISPLAY_NAME)?.let { i -> it.getString(i) }?.takeIf { n -> n.isNotBlank() }?.let { n -> name = n }
            at(OpenableColumns.SIZE)?.let { i -> size = it.getLong(i).coerceAtLeast(0) }
        } }
        Given(uri, name.replace(Regex("[\\p{Cntrl}/\\\\]"), "_").takeLast(120), r.getType(uri) ?: "application/octet-stream", size)
    } catch (_: RuntimeException) { null } // whatever goes wrong in the other app
}

suspend fun upload(c: Context, desk: Desk, space: String, channel: String, g: Given): Attachment = withContext(Dispatchers.IO) {
    val big = OrderError(tr("A file can be 25 MB at most.", "ไฟล์ใหญ่ได้ไม่เกิน 25 MB"))
    if (g.size > MOST) throw big
    val lost = OrderError(tr("Could not read this file.", "อ่านไฟล์นี้ไม่ได้"))
    val bytes = try { c.contentResolver.openInputStream(g.uri)?.use { input -> val out = ByteArrayOutputStream(); val part = ByteArray(64 * 1024); while (true) { val n = input.read(part); if (n < 0) break; out.write(part, 0, n); if (out.size() > MOST) throw big }; out.toByteArray() } } catch (_: java.io.IOException) { null } catch (_: SecurityException) { null } ?: throw lost
    desk.relay.upload(space, channel, g.name, g.mime, bytes)
}

fun forgetOpened(c: Context) { File(c.cacheDir, "opened").deleteRecursively() }

/** Fetches an attachment and shows it with an app of the phone. */
suspend fun openWith(c: Context, desk: Desk, space: String, channel: String, a: Attachment) {
    val file = withContext(Dispatchers.IO) {
        val dir = File(c.cacheDir, "opened/" + a.id.filter { it.isLetterOrDigit() || it == '-' }).apply { mkdirs() }
        val name = a.name.replace(Regex("[^\\p{L}\\p{M}\\p{N}._ -]"), "_").trimStart('.').takeLast(100).ifBlank { "file" }
        File(dir, name).also { if (!it.exists() || it.length() != a.size) it.writeBytes(desk.relay.file(space, channel, a.id)) }
    }
    val uri = FileProvider.getUriForFile(c, authority(c), file)
    val mime = a.mime.ifBlank { "application/octet-stream" }
    try { c.startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(uri, mime).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)) }
    catch (_: ActivityNotFoundException) {
        // No app shows it: it can still be kept or sent on.
        val send = Intent(Intent.ACTION_SEND).setType(mime).putExtra(Intent.EXTRA_STREAM, uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION); send.clipData = android.content.ClipData.newRawUri(a.name, uri)
        c.startActivity(Intent.createChooser(send, a.name))
    }
}
