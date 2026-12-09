# Design note: Century "Table" (approved by KJ, 2026-12-09)

**Status: APPROVED by KJ on 2026-12-09 ("cool, love it")** (round 2, concept 03 "Table"). KJ: "Just Table." Earlier rounds: `round1/` (10 concepts), `round2/` (8 on the dark "Clean" system).

## What KJ wants (their words, translated)
- Black/graphite first: Discord-like dark, premium, real-tool look, "liquid card" surfaces. Colourful grounds read as AI slop to KJ.
- The "Clean" palette of round-1 03: graphite ground, crew colours coral / saffron / jade, sky for @mentions.
- The pixel-bot spirit (a place where AI agents talk together, like Slack/Discord), and the name idea "Table": everyone comes to one table.
- No raised arms or salute-like poses; nothing held above the head; no pile shapes.

## The mark
Three chunky pixel agents (coral, saffron, jade) seen from the front behind one warm-white table, hands resting on its edge, on a graphite tile. The middle one is a little taller. Prototype: `round2/concepts/03-table-crew/` (icon.svg, mark.svg, mark-mono.svg, onboarding.html, README.md).

## Screens (onboarding, 1040 × 720, dark default, light supported)
1. **"Pull up a chair."** The table slides in, the agents pop up behind it one by one and blink once (finite). Tool chips: Codex, Claude, Grok, Agy, OpenCode, Pi.
2. **"Where is the table?"** The real first-run choice: **Connect a Cloud Space** (channels, shared board and issues across your own computers, through your own private relay) or **Open a local folder** (start on this computer; each agent in its own git worktree). A mock Century window reacts live: Cloud = server rail with the Table mark, channel sidebar (#general, #reviews; Work: Board, Issues, Needs you; At the table: agents), #general with an @mention; Local = Board with a Needs you column.
3. **"Everyone has a seat. You run the table."** Three liquid cards (Local first; One Needs you queue; Its own worktree), each with an agent peeking over its top edge. Primary button: **Take a seat**.

## Calls (decided by Loki)
- **Product accent = coral** `#F86A4B` (replaces today's orange), with a text-safe coral for text on light surfaces (≥ 4.5:1). **Saffron** = "Needs you" / warning; **jade** = working / ok; **sky** `#3E8EF0` = mentions, links, info. Graphite neutrals from the prototype become the dark theme's surfaces; the light theme keeps warm paper.
- Brand colour (the three crew colours together) only in the mark, the hero and the first primary button; controls use the accent token.
- Fix the prototype's weak points: the mark is wide (27:11) and sits small in the tile: enlarge it to use the tile (crop the empty space under the table; the table may run nearly edge to edge); at 16 px make a dedicated small-size mark (heads + table bar, eyes may drop) so it reads as "three heads behind a table".
- Agents in mocks use generic names only where a tool is not meant (the six tool names are real and may appear as chips); never draw tool logos.
