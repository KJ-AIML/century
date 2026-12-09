# Century design system v0: decisions

Loki, 2026-12-09. Based on `00-audit.md`. Each call is `[decided-by-loki]` and can be reversed by KJ.

## Principles
1. **One product.** Local Studio and Spaces use the same components and words (one kanban, one stage vocabulary, one empty-state voice).
2. **Calm surface, loud only for people.** Colour marks things that need a human (a question, a failure, "Needs you"); everything else is neutral.
3. **Equal on macOS and Windows.** Platform differences live in one place (`platform.css`), never as one-off overrides.
4. **Readable first.** Text ≥ 4.5:1, UI lines and focus ≥ 3:1, in both themes; every action reachable by keyboard with a visible focus ring.

## Calls
- [decided-by-loki] **Token layers:** `ui/tokens/primitives.css` (raw scales: colour ramps, type, space, radius, shadow, motion, z) → `ui/tokens/semantic.css` (roles: `--bg-*`, `--fg-*`, `--border-*`, `--accent-*`, status, focus) → component tokens next to each component. Light and dark are two sets of semantic values over the same primitives. Nothing outside `ui/tokens/` may contain a hex or rgba value (lint).
- [decided-by-loki] **Primary action uses the accent.** One primary per view, accent fill with a text-safe foreground; secondary is neutral outline; tertiary is text. Orange stops being used for non-actions (labels, crumbs).
- [decided-by-loki] **Text-safe accent:** a separate `--accent-fg` for accent-coloured text (light ≈ `#b4471a`, 4.9:1); the bright accent is for fills and marks only.
- [decided-by-loki] **Status set:** `--ok`, `--warn`, `--danger`, `--info`, each with `-fg` (text), `-bg` (tint) and `-border`, all meeting contrast in both themes. "Working / Idle / Needs you / Offline" map to these.
- [decided-by-loki] **Type scale:** 8 steps (11, 12, 13, 14, 16, 20, 24, 32 px), 3 weights (400, 500, 600). Mono only for code, paths, ids and hashes; never for titles, crumbs or tags.
- [decided-by-loki] **Space scale:** 4-px base (2, 4, 6, 8, 12, 16, 20, 24, 32, 40, 48, 64). **Radii:** 4, 6, 8, 12, 16, full.
- [decided-by-loki] **Icons:** the stroke set in `visuals.js` `icon()` everywhere; no emoji as UI icons.
- [decided-by-loki] **Shell:** one grid with `--servers-w` and `--rail-w`; the server rail never hides, so Spaces can always be switched (also at 840×570).
- [decided-by-loki] **Thai text:** check Leelawadee UI (Windows) vs the macOS system Thai face in the visual matrix first; bundle Noto Sans Thai only if they differ enough to break layouts.

## Order of work (PRs into `feat/spaces-channels`, each with the screenshot matrix)
1. Visual harness into `tests/visual/` + token lint (no UI change).
2. Token layers added as aliases of today's values + `legacy-aliases.css`; delete dead `:root` blocks (zero pixel diff).
3. Accessibility tokens: `--accent-fg`, status set (defines the missing `--ok`/`--warn`), focus ring, input borders, `::selection` (small, deliberate diff).
4. Shell grid + `platform.css` (server rail always visible; restore the rail resize).
5. Components one per PR: button → input/select → badge → nav/channel item → card → modal/toast → chat → kanban (one kanban for Spaces and Local Studio).
6. Members drawer (after Thor's endpoint), on the new components.
