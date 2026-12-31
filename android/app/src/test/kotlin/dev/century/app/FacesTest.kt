package dev.century.app

import dev.century.app.ui.Face
import dev.century.app.ui.faceOf
import dev.century.app.ui.mark
import dev.century.app.ui.placeMark
import org.junit.Assert.*
import org.junit.Test

class FacesTest {
    /** Values from ui/faces.js: one agent has one face on every device. */
    @Test fun aFaceIsTheSameAsOnTheDesktop() {
        assertEquals(Face(4, 1, 6, 3), faceOf("Molt")); assertEquals(Face(7, 1, 2, 2), faceOf("crab")); assertEquals(Face(7, 1, 2, 2), faceOf("Crab · Play Mac"))
        assertEquals(Face(6, 7, 1, 1), faceOf("แพร")); assertEquals(Face(6, 3, 2, 3), faceOf("Jackal · KJ-WIN")); assertEquals(Face(1, 4, 3, 1), faceOf("Kite")); assertEquals(Face(4, 0, 0, 3), faceOf("É"))
        assertNull(faceOf("  "))
    }
    @Test fun marks() {
        assertEquals(listOf("KJ", "พ", "พ", "PM", "?"), listOf("Kong Jet", "แพร", "คุณแพร", "Play Mac", "…").map(::mark))
        assertEquals(listOf("CE", "PM", "T"), listOf("Century", "Play Mac", "T").map(::placeMark))
    }
}
