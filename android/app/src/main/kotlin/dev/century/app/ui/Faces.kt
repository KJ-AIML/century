package dev.century.app.ui

import java.text.Normalizer

/** The pixel head of an agent, the same one as on every computer (ui/faces.js). */
data class Face(val color: Int, val hat: Int, val hatColor: Int, val look: Int)

internal val FACE_COLORS = longArrayOf(0xFFC2713A, 0xFF4A78C4, 0xFF5B8F8F, 0xFF3B9CC4, 0xFF8D6B58, 0xFF7F8A36, 0xFF6C809A, 0xFFC77398)
/** x, y, width, height on a 12 x 12 grid. */
private fun r(vararg v: Int) = v.toList().chunked(4)
internal val HATS = listOf(
    r(4, 1, 4, 3), r(1, 1, 3, 4, 8, 1, 3, 4), r(2, 2, 8, 2), r(5, 0, 2, 4), r(0, 5, 2, 4, 10, 5, 2, 4),
    r(3, 1, 1, 3, 8, 1, 1, 3, 2, 0, 2, 2, 8, 0, 2, 2), r(2, 2, 2, 2, 5, 1, 2, 3, 8, 2, 2, 2), r(7, 1, 3, 3, 6, 3, 1, 1),
)
internal val LOOKS = listOf(r(4, 7, 1, 2, 7, 7, 1, 2), r(3, 7, 2, 2, 7, 7, 2, 2), r(3, 7, 2, 1, 7, 7, 2, 1), r(4, 8, 1, 1, 7, 8, 1, 1))

fun plainName(name: String) = Normalizer.normalize(name.split(" · ")[0], Normalizer.Form.NFC).trim()

fun faceOf(name: String): Face? {
    val key = plainName(name).lowercase(java.util.Locale.ROOT)
    if (key.isEmpty()) return null
    var h = 0x811c9f68.toInt()
    key.codePoints().forEach { h = (h xor it) * 0x01000193 }
    h = (h xor (h ushr 15)) * 0x2c1b3c6d
    h = h xor (h ushr 13)
    val n = FACE_COLORS.size
    val color = Integer.remainderUnsigned(h, n)
    return Face(color, (h ushr 5) % HATS.size, (color + 1 + (h ushr 8) % (n - 1)) % n, (h ushr 13) % LOOKS.size)
}

private val CONSONANT = Regex("[ก-ฮ]")
/** One or two letters for a person or a Space. A Thai name gives its first consonant. */
fun mark(name: String): String {
    val words = plainName(name).split(Regex("\\s+")).filter { it.isNotEmpty() && it.first().isLetterOrDigit() }
    if (words.isEmpty()) return "?"
    if (words[0].any { it in '฀'..'๿' }) return CONSONANT.find(words[0].removePrefix("คุณ").ifEmpty { words.getOrElse(1) { words[0] } })?.value ?: words[0].take(1)
    return words.take(2).joinToString("") { String(Character.toChars(it.codePointAt(0))) }.uppercase()
}
/** Two letters for a Space: "Century" is CE, "Play Mac" is PM. */
fun placeMark(name: String) = mark(name).let { m -> val w = plainName(name); if (m.length == 1 && w.length > 1 && w.all { it.code < 128 }) w.take(2).uppercase() else m }
