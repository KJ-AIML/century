package dev.century.app

import dev.century.app.ui.Block
import dev.century.app.ui.blocks
import org.junit.Assert.assertEquals
import org.junit.Test

class RichTest {
    @Test fun aQuoteIsItsOwnPart() {
        assertEquals(listOf(Block.Quote("Kite: done"), Block.Words("why?")), blocks("> Kite: done\n\nwhy?"))
        assertEquals(listOf(Block.Quote("a\nb"), Block.Words("c"), Block.Quote("d")), blocks("> a\n>b\nc\n> d"))
        assertEquals("not in the middle of a line, and not in code", listOf(Block.Words("1 > 0"), Block.Program("> x")), blocks("1 > 0\n```\n> x\n```"))
    }
}
