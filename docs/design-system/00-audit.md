# Century UI: Design-System Audit (00)

Team Loki · branch `loki/design-system` (= `feat/spaces-channels` @ `0af1455`) · read-only audit, 2026-12-09.

Method: static analysis of `ui/*.css`, `ui/assets/border-beam.css`, `ui/*.js`, `ui/index.html`, `src-tauri/tauri.conf.json` and `src-tauri/src/lib.rs`. All counts come from a regex scan with comments stripped. They are approximate (±a few) but good enough for prioritising. Screenshots were taken with headless Chrome for Testing and a mocked `window.__TAURI__` (§6).

---

## 0. Executive summary

- **There is no single design system.** There are **five token layers**, all on `:root`. Later files override earlier ones, and the result depends on `<link>` order in `index.html`:
  1. `palette.css`: the base semantic tokens.
  2. `workspace.css` and `workbench.css`: they redefine `--desk-*`, but these values are dead because a later file overrides them.
  3. `architectural.css`: redefines `--desk-*`, `--text` and `--line`, and adds the `--ix-*`, `--shadow-beautiful-*`, accent, contrast and template engines.
  4. `theme-signal.css`: the full "Signal Paper" retheme, with 45 `!important`.
  5. Ad-hoc fallbacks such as `--ok` and `--warn`, which are never defined.
- **The scales have drifted badly:**

  | Property | Distinct values |
  |---|---|
  | font-size | 74 |
  | font-weight | 29 |
  | line-height | 36 |
  | letter-spacing | 39 |
  | border-radius | 35 |
  | spacing (px) | 50 |
  | transition durations | 26 |
  | box-shadow | 97 |
  | hex colours (in 695 uses) | 348 |
  | rgba literals (in 324 uses) | 184 |

- **`architectural.css` is the problem file.** It has 4,933 lines (43% of all CSS), 322 declarations that bypass tokens, 6 "desk templates" and 7 app templates. It loads after nearly everything and overrides by specificity tricks, for example `.button:not(.primary):not(.attention-button):not(.top-new):not(.spotlight-action)`.
- **The new Spaces chrome (`spaces.css`) is small and mostly tokenised**, with three real problems:
  - It uses undefined `--ok` and `--warn` with fallbacks `#10b981` and `#f59e0b`. These fail contrast in light mode (2.3:1 and 1.9:1).
  - It hard-codes `.shell` columns `54px 237px`, which **breaks the rail resize divider**. The divider still sets `--user-rail`, and its position is computed without the 54px server rail.
  - It defines no focus styles.
- **Accessibility:**
  - Dark mode text contrast is excellent.
  - Light mode fails for the **accent as text (3.5:1)**, `--info` (3.7), `--danger` on canvas (4.35), the **focus ring (1.6:1)** and input borders (1.6:1).
  - Inputs remove their outline and rely on a faint 12% ring.
  - There are only 20 `:focus-visible` rules in 11.6k lines.
- **Visual result:** the Space and Local Studio screens look like two different products. They have two kanban designs, monochrome primary buttons next to orange accents, emoji next to stroke icons, and mono and sans headings mixed. The 840×570 minimum window loses Space navigation entirely.

---

## 1. Inventory

### 1.1 CSS files (load order from `index.html`)

| # | File | Lines | Bytes | Purpose | Views / surfaces |
|---|---|---:|---:|---|---|
| 1 | `fonts.css` | 16 | 752 | `@font-face` Geist Mono (latin, latin-ext) from `ui/fonts/` | global (second mono fallback only) |
| 2 | `palette.css` | 132 | 3,963 | **Base semantic tokens**, dark `:root` + `[data-theme=light]`, 62 vars each | global |
| 3 | `assets/border-beam.css` | 187 | 6,589 | Animated conic "beam" border (third-party style) | Overview attention button |
| 4 | `styles.css` | 1,794 | 48,550 | Fonts (`Century Geist`, `Century Mono`), `--type-*` scale, reset, base form controls, shell grid, topbar, rail, buttons, notice, search, responsive, **platform chrome** | global + Local Studio |
| 5 | `overview.css` | 363 | 20,527 | Overview / Needs-you KPI chips, channels, attention cards | Overview, Needs you |
| 6 | `portfolio.css` | 177 | 15,568 | Projects list, spotlight, workflow board cards | Projects |
| 7 | `assets/xterm/xterm.css` | n/a | n/a | vendor | terminal |
| 8 | `task-terminal.css` | 71 | 3,881 | In-app terminal dock | Desk terminal |
| 9 | `board.css` | 114 | 11,120 | Local Studio task board (workboard, lanes, meters) | Task board |
| 10 | `reader.css` | 96 | 7,090 | Expanded file / markdown reader dialog | `#artifact-reader` |
| 11 | `studio.css` | 267 | 22,656 | Desk sheet, page padding tokens, button re-skin #2, drawer | Desk / sheet |
| 12 | `workspace.css` | 293 | 29,027 | "Continuous workspace shell". **Redefines `--desk-*` on `:root` (dead, overridden by #16)**, plus shell grid #2, live-desk composer, popovers, press feedback | Desk, popovers |
| 13 | `workbench.css` | 230 | 27,522 | Workbench / console. **Redefines `--desk-*` (dead)**, plus `--bench-*`, `data-desk-accent`, `data-field-focus`, shell grid #3, pane dividers | Sessions console, Desk |
| 14 | `insights.css` | 273 | 24,202 | Quotas / Costs / Tokens (`--ix-*` local tokens) | Insights |
| 15 | `composer-shortcuts.css` | 84 | 2,913 | `@` / `$` / `/` picker popover | Composer |
| 16 | `architectural.css` | **4,933** | **114,154** | "Minimalist Architectural System", 17 sections: typography override, buttons, pills, inputs, rail, desk, overview, board, insights, modals, provider logos, terminal quick-launch, quota banner, **6 desk templates (≈1,250 lines)**, **accent / contrast / template engine**, Settings studio, profile dock, workspace hub | everything (global override layer) |
| 17 | `session-menu.css` | 512 | 15,647 | Context menu, new-session dialog, worktree card, **toast #2**, rail peers | Sessions, dialogs |
| 18 | `chat-slack.css` | 388 | 10,042 | Slack-style message rows, hover toolbar, day divider, mentions, composer tweaks | Desk `#thread`, Space `#chat` |
| 19 | `spaces.css` | 875 | 15,355 | Server rail, channel tree, empty welcome, Space board / issues / resources, onboarding wizard; **shell grid #4** | Spaces |
| 20 | `theme-signal.css` | 548 | 23,440 | "Signal Paper" template, a full retheme with 98 var defs and 45 `!important` | global when `data-ui-template=signal-paper` |
| | **Total (own CSS)** | **11,616** | ≈409 KB | | |

Several files are written one rule per line (`workbench.css`, `workspace.css`, `studio.css`, `insights.css`), so their line counts hide their size. Compare bytes instead.

### 1.2 Token sources and counts

| Source | Custom props defined | `var()` uses | Hex uses (distinct) | rgb/rgba uses | Literal-colour declarations outside token defs | `!important` |
|---|---:|---:|---:|---:|---:|---:|
| `palette.css` | 125 | 0 | 79 (57) | 40 | 0 | 0 |
| `architectural.css` | 166 | 543 | **374 (172)** | 177 | **322** | 19 |
| `theme-signal.css` | 98 | 123 | 68 (33) | 36 | 20 | **45** |
| `workbench.css` | 55 | 208 | 89 (78) | 0 | 24 | 2 |
| `styles.css` | 30 | 359 | 15 (13) | 4 | 15 | 3 |
| `workspace.css` | 19 | 211 | 12 (11) | 7 | 1 | 2 |
| `insights.css` | 11 | 216 | 3 | 1 | 2 | 0 |
| `overview.css` | 6 | 201 | 9 | 3 | 12 | 0 |
| `chat-slack.css` | 3 | 73 | 21 (16) | 0 | 21 | 10 |
| `spaces.css` | 0 | 112 | 15 (3) | 0 | 15 | 2 |
| others | 4–5 | n/a | ≈2 | ≈3 | ≈7 | ≈4 |
| **All** | **127 unique** | ≈2,400 | **695 (348 distinct)** | **324 (184 distinct)** | **≈450** | **≈90** |

There are also 98 `color-mix()` and 38 `oklch()` uses. Many are one-off derived colours that should be tokens.

### 1.3 Duplicate or competing token systems

| Concept | Defined in (cascade winner is last) | Notes |
|---|---|---|
| Canvas / surfaces | `palette` `--bg --rail --surface --inset --surface2` **and** `architectural` `--desk-canvas --desk-rail --desk-paper --desk-well --desk-mist --desk-inspector` **and** `--ix-sheet --ix-well` | Two parallel names for the same values (`#0d0f13` = `--bg` = `--desk-canvas`). `workspace.css` and `workbench.css` also define `--desk-*` (`#141517`, `#171820`, light `#ffffff`). These lose to `architectural.css`, so they are **dead code that looks authoritative**. |
| Borders | `--line`, `--line-hi`, `--desk-edge`, `--ix-line`, `--bench-line`, `--etch`, `--hatch-line`, `--input-border` | 8 names for "hairline". |
| Accent | `--accent`, `--desk-mark`, `--ix-accent`, `--wb-color`, `--meter-working`, `--bench-lavender` (it is orange), `--sp-signal`, `--pill-violet-*` (it is orange) | The accent engine must set 5 aliases per accent. `--wb-color` and `--bench-lavender` stay `#e59244` in some paths. Names lie: "violet" and "lavender" are orange. |
| Accent selectors | `data-accent-color` (Settings: 6 accents) **and** `data-desk-accent` (workbench: blue / graphite, also rewrites `--primary`) **and** signal-paper's `--sp-signal` | Three accent mechanisms. |
| Shadows | `--shadow-sm/md/lg/border` (palette), `--shadow-beautiful-sm/md/lg` (arch), `--billdr-card-shadow/hover`, `--card-shadow`, `--wb-field-shadow` | `--shadow-md`, `--shadow-border` and `--shadow-beautiful-lg` are **never used**. |
| Easing | `--ease-out`, `--ease-spring`, `--ease-drawer` (all the same curve, `cubic-bezier(.2,0,0,1)`), `--ease-tactile` (same again) | 4 names, 1 value. `--ease-drawer` is unused. |
| Mono font | `--mono` (styles) and `--sp-mono` (signal) | Same stack, duplicated. |
| Contrast | `palette` text tokens are overridden by `architectural` `[data-contrast-mode=high]`, **which is the default** | The "normal" palette values are effectively dead for new users. High-contrast light also swaps the warm `--line #d5d2c8` for a cool `#c7ccd6` on a warm canvas. |
| Density | `data-ui-density` is set by `appearance.js` and `settings.js` | **No CSS consumes it** (0 selectors). |
| Templates | `data-ui-template` with 7 ids (signal-paper, solid-glass (default), split-technical, warm-paper, molded-instrument, minimal-list, carbon-orange) | Only signal-paper is a full theme. The others are 5–20 line patches, and `carbon-orange` has **no CSS at all**. |
| Shell grid | `styles.css` (237px), `workspace.css` (clamp), `workbench.css` (`--user-rail`), `studio.css` (≥1101px clamp), `spaces.css` (`54px 237px`) | `spaces.css` wins and ignores `--user-rail` (see issue #2). |
| Toast `.notice` | `styles.css:1589`, `session-menu.css:433`, `architectural.css:1555` | Three definitions. |
| `.button` | `styles.css:582` (r 6px), `studio.css:29` (r 10px), `architectural.css:325` (r 9px, via 4× `:not()`), `theme-signal` (2px), `split-technical` (2px `!important`) | Five skins stacked. |

**Referenced but never defined.** 19 names are referenced and never defined in CSS. Most are set inline by JS on purpose (`--dots`, `--effort`, `--ix-bins`, `--orbit-*`, `--wb-reading`, `--user-*`, `--ring`). The real bugs are:
- `--ok` and `--warn` (`spaces.css`, `styles.css`)
- `--sans` (`architectural.css:2074`)
- `--surface-subtle` and `--radius-sm` (`styles.css:1346`)
- `--beam-*-opacity` and `--beam-strength`

**Hard-coded colours that bypass tokens (examples):**
- `chat-slack.css:138-141,320-321`: light-mode `.kind` chip colours and mentions as `!important` hex.
- `spaces.css`: `.server-pill.is-active { color:#111 }` and the `#10b981` / `#f59e0b` fallbacks.
- `styles.css`: `::selection` is `rgba(229,146,68,.35)` with `#fff` text in **both** themes. This is the old `#e59244` orange, not `--accent`.
- `index.html`: the brand SVG falls back to `#e59244`.
- `styles.css:483`: Windows close hover `#b73235`.
- `tauri.conf.json`: `backgroundColor #15171a` matches neither `--bg` dark (`#0d0f13`) nor light (`#f4f3ee`), so light mode flashes on launch.
- `architectural.css`: 322 literal-colour declarations, mostly the desk templates and onboarding variants.

---

## 2. Foundations as they are

### 2.1 Colour

**Core semantic palette (`palette.css`, effective defaults).** The defaults are dark, solid-glass, orange, and contrast-mode **high**, so the high-contrast column is what users see.

| Token | Dark | Dark (high, default) | Light | Light (high, default) |
|---|---|---|---|---|
| `--bg` / `--desk-canvas` | `#0d0f13` | n/a | `#f4f3ee` | n/a |
| `--rail` / `--desk-rail` | `#12151b` | n/a | `#eceae3` / `#ebe9e1` (they differ) | n/a |
| `--surface` / `--desk-paper` | `#171b23` | n/a | `#ffffff` | n/a |
| `--inset` / `--desk-well` | `#1d222c` | n/a | `#e8e6df` / `#eceae2` (they differ) | n/a |
| `--surface2` | `#252b38` | n/a | `#e2dfd7` | n/a |
| `--text` | `#f8fafc` | `#ffffff` | `#111318` | `#0b0d12` |
| `--soft` | `#dce2ec` | `#e6ecf5` | `#2e3440` | `#222730` |
| `--muted` | `#9ba5b7` | `#b0bac9` | `#525b6c` | `#454e5e` |
| `--line` | `rgba(255,255,255,.11)` | `.15` | `#d5d2c8` | `#c7ccd6` (cool on warm) |
| `--accent` | `#ff8c38` | n/a | `#d45d22` | n/a |
| `--focus` | `rgba(255,140,56,.55)` | n/a | `rgba(212,93,34,.38)` | n/a |
| `--primary` (button fill) | `#f8fafc` (white) | n/a | `#14161c` (black) | n/a |

The primary button is **monochrome** while the accent is orange. Orange is used for eyebrows, the active server pill, card outlines and links. The result is that the "one focal accent" rule is applied inconsistently.

**Semantic colours:**

| Role | Dark | Light | Notes |
|---|---|---|---|
| positive / done | `#2dd4bf` (teal) / `--done #34d399` (green) | `#0f764a` | Two different greens in dark. Spaces uses a third (`#10b981`). |
| info | `#38bdf8` | `#0284c7` | |
| warning / amber | `#ff9838` | `#b45309` | Dark amber is nearly identical to the accent `#ff8c38`, so warnings read as accent. |
| review | `#fb923c` | `#d45d22` (= accent) | |
| danger | `#f87171` | `#dc2626` | |
| meter-* | open `#384152`, working = accent, review `#fbbf24`, done `#34d399` | n/a | |

**Orange variants in use:** `#ff8c38`, `#ff9838`, `#fb923c`, `#e59244`, `#c87424`, `#d45d22`, `#e8461e`, `#ff5a2a`, `#b84712`, `#ffb370`, `#9a3f06`, `#9a4a06`, `#a33a07`. That is **13 oranges**.

**Accent engine:** 6 accents × 2 themes (`architectural.css` §14). Each sets `--accent`, `--desk-mark`, `--ix-accent`, `--wb-color`, `--meter-working`, `--focus` and `--pill-violet-*`.

### 2.2 Typography

**Families:**

| Name | Source | Actual font | Used |
|---|---|---|---|
| `--display` | `styles.css:2` `@font-face "Century Geist"` → `assets/fonts/geist-latin.woff2` (variable 100–900, **latin only**) | Geist. Then Segoe UI Variable Text → Segoe UI → **Leelawadee UI** (Windows Thai) → system-ui | 18 explicit + root |
| `--mono` | `styles.css:7` `"Century Mono"` → `assets/fonts/jetbrains-mono-latin.woff2` | **JetBrains Mono**. Then Geist Mono (`fonts.css`), Cascadia Mono, Consolas | 50 |
| `--sp-mono` | theme-signal | duplicate of `--mono` | 6 |
| `"Geist Mono"` | `fonts.css` | Only reached for glyphs JetBrains lacks, which produces mixed mono glyphs | n/a |
| `--sans` | **undefined** | Falls back to the inherited font | 1 |

- The header comment of `architectural.css` claims "Neue Montreal 400/500, never 700". That is wrong: the font is Geist, and 600–750 weights are used 150+ times.
- Thai text, which the UI ships, renders in Leelawadee UI on Windows and the system Thai font on macOS. The two platforms will look different.

**Root:** `font: 430 14px/1.55`, `letter-spacing: -0.006em`.

**Type tokens:** `--type-meta` 12px, `--type-label` 13.5px, `--type-ui` 14px, `--type-body` clamp(14px, reading, 20px), `--type-reading` 15/17/20/24 (user setting). These tokens cover only **124 of 669** font-size declarations. **The other 545 are literals.**

**Font sizes in use: 74 distinct values.**

| Size | Uses | | Size | Uses |
|---|---:|---|---|---:|
| 12px | 130 | | 14px | 18 |
| var(--type-label) | 75 | | 13.5px | 17 |
| 13px | 62 | | 10px | 17 |
| 11px | 61 | | var(--type-ui) | 11 |
| 11.5px | 58 | | 15 / 16 px | 8 / 8 |
| 12.5px | 55 | | 9px | 3 |
| var(--type-meta) | 33 | | **26 distinct `clamp()` heading sizes** | 1 each |
| 10.5px | 23 | | 17 / 15.5 / 18 / 24 / 14.5 / 19 / 20 / 22 / 23 / 25 / 26 / 28 / 30 / 40 px, plus em/rem | 1–6 |

Between 10px and 14px alone there are **9 steps**: 10, 10.5, 11, 11.5, 12, 12.5, 13, 13.5, 14. Half-pixel steps are not perceptible as hierarchy.

**Weights: 29 distinct values.** By use: 600 (85), 560 (35), 500 (30), 650 (29), 580 (24), 540 (22), 550 (22), 520, 620, 400, 630, 530, 480, 610, 640, 700, 450, 460, 570, 590, 430, 750, 360, 470, …

**Line-heights: 36 distinct values,** from 0.98 to 1.8. The most common are 1.5, 1.4, 1.45, 1.55 and 1.35.

**Letter-spacing: 39 distinct values,** from −0.075em to +0.08em. Upper-case mono eyebrows use 0.06–0.08em.

### 2.3 Spacing

There is **no spacing token.** Across padding, margin and gap there are 2,218 px values with **50 distinct**:

| px | 8 | 10 | 6 | 12 | 4 | 7 | 5 | 14 | 2 | 9 | 16 | 3 | 18 | 11 | 20 | 1 | 24 | 15 | 13 | 22 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| uses | 260 | 208 | 205 | 169 | 166 | 131 | 121 | 112 | 110 | 100 | 95 | 87 | 75 | 65 | 52 | 48 | 32 | 30 | 27 | 27 |

- Odd values (7, 5, 9, 11, 3, 13, 15) are a quarter of all uses. A 4px grid is not followed.
- The only layout tokens are `--page-pad: clamp(20px,2.4vw,38px)` and `--panel-pad` in `studio.css`.

### 2.4 Radii

**35 distinct values** in 591 uses: 8 (72), 7 (56), 999 (51), 14 (50), 6 (47), 50% (46), 10 (45), 0 (40), 9 (32), 12 (32), 5 (25), 4 (21), 2 (15), 11, 3, 13, 16, 1, 15, 18, 22, plus asymmetric shapes.

The only radius tokens are `--sp-radius` (signal-paper) and the undefined `--radius-sm`. The same `.button` gets 6, 10, 9 or 2px depending on which file wins.

### 2.5 Borders

- Border widths: 1px (424), 2px (15), 1.5px (9), 3px (2). This is consistent.
- Border colour has 8 token names (§1.3).

### 2.6 Shadows

- **97 distinct** `box-shadow` values in 218 uses.
- 61 uses are `none`. Only 24 use a token: `--card-shadow` (30, but its value is `none`), `--shadow-sm` (9), `--shadow-lg` (8) and `--shadow-beautiful-sm` (3).
- Templates add inset rim lights (`inset 0 1px 0 rgba(255,255,255,.12)`) to a hand-picked list of cards.

### 2.7 Motion

**Durations: 26 distinct values.**

| Duration | Uses |
|---|---:|
| 140ms | 60 |
| 150ms | 16 |
| 120ms | 12 |
| 160ms | 11 |
| 180ms | 5 |
| 0.16s | 5 |
| 200ms | 4 |
| 0.13s | 4 |
| 220ms | 3 |
| 0.18s | 3 |
| 90 / 100 / 190 / 240 / 260 / 280 / 320 ms | 1–2 each |
| loops: 1.4s, 3.7s, 5s | n/a |

There is one duration token, `--motion-time` (160ms), plus a 450ms slow-motion mode, both in `workbench.css`.

**Easings:** `ease` (68), `ease-out` (40), `var(--ease-tactile)` (10), `var(--ease-spring)` (9), `linear` (9), `var(--ease-out)` (5), plus two one-off cubic-beziers. Every easing token has the same value.

**Reduced motion:**
- JS sets `html[data-motion=on|off]` from the system setting plus a user toggle (`app.js:154`).
- About 17 blocks are guarded with `prefers-reduced-motion` and/or `[data-motion=on]`.
- Gaps:
  - Press `scale(.96)` (`workspace.css:237`) runs even under reduced motion. This is deliberate per the comment.
  - Base `button` / `a` colour transitions are gated, but `spaces.css` transitions (server-pill radius morph) are **not** gated.
  - `border-beam` loops are gated via `data-motion=off`.

### 2.8 Z-index

There are 11 distinct values and no scale: −1, 1, 2, 3, 4, 7, 11 (rail shade), 12 (mobile rail), 15 (terminal), 20, and **2147483000** (`session-menu.css`). Top-layer `<dialog>` and `popover` do most of the stacking, which is good.

### 2.9 Breakpoints and window sizes

- Tauri window: 1360×880 default, min 840×570 (`tauri.conf.json`).
- **47 distinct `@media` queries.** Width breakpoints: 470, 540, 570, 620, 630, 660, 680, 700, 720, 760, 780, 820, 860, 890, 900, 920, 940, 960, 1000, 1020, 1050, 1080, 1090, 1100, 1101, 1130, 1240, 1250 and 1600. Height breakpoints: 620 and 680. There are 20 `(hover:hover)` and 1 `(forced-colors)`.
- Everything below 840 can never occur in the desktop window. About 15 of these queries only matter if the minimum width changes.
- Within 840–1360 the meaningful steps are ≈890, 940, 1050 and 1100, defined per file.
- 1 `@container` query.

---

## 3. Components as they are

Legend: ✓ covered · ~ partial or inconsistent · ✗ missing.

| Component | Defined in | Variants | Hover | Active | Focus-visible | Disabled | Loading | Error | Inconsistencies |
|---|---|---|---|---|---|---|---|---|---|
| **Button** `.button` | `styles.css:582`, re-skinned in `studio.css:29`, `architectural.css:277-340` (`:not()` chain), `workspace.css:231` (press), `theme-signal`, split-technical | primary, compact, danger, review-button, switch-session, top-new, attention-button, wt-commit / merge, ws-hub-attn, `.text-button`, onboarding `sg-/st-/mi-/sp-btn` (4 more families) | ✓ (`:hover:enabled`, sometimes inside `@media(hover)`) | ✓ scale .96 | ~ global `:focus-visible` outline using `--focus`; light ring 1.6:1 | ✓ opacity .5 (only `:disabled`; no `aria-disabled`) | ✗ none (no `aria-busy`, no spinner) | n/a | Radius 6/9/10/2; primary is black/white, not accent; 15+ bespoke button classes; heights 28/37 plus ad hoc |
| **Icon button** `.icon-button` | `styles.css`, `workspace`, `workbench`, `chat-slack` | n/a | ✓ | ✓ | global | ~ | ✗ | n/a | Spaces uses `.button` text "+" and "⚙" glyphs instead |
| **Input / textarea** | `styles.css:78-118`, `architectural.css:350-366` | `.field`, `.search-input`, `.picker-search`, composer textarea | ✓ border | n/a | ~ outline removed; 3px ring at 12–14% accent; `data-field-focus` alt modes (workbench) | ✓ | n/a | ~ `.form-error` text only; 1 `:invalid` rule; no `aria-invalid` styling | Border 1.6:1 in light; focus spec defined twice (`--focus` vs `--accent`) |
| **Select** | `styles.css:91` (custom chevron SVG with hard-coded `#767787`) | composer selects (borderless), board stage select | ✓ | n/a | ~ as input | ✓ | n/a | n/a | Chevron colour is not themed |
| **Toggle / switch** | `styles.css` (9), `architectural.css` (6), `workspace.css` (6) | Mostly `aria-pressed` buttons and segmented controls | ✓ | n/a | global | ~ | n/a | n/a | No real switch component; 53 `aria-pressed` selectors styled per-site |
| **Tabs / segmented** | `.desk-modes .mode-button`, `.desk-tab`, `.ix-segment`, `.layout-switch`, `.workboard-filters` | ≥5 implementations | ✓ | ✓ | ~ (`.mode-button` only) | n/a | n/a | n/a | No `role=tab` styling (`aria-selected` used twice) |
| **Nav / rail item** | `.nav-item` across 6 files (styles, workspace ×9, architectural ×13, studio, workbench, theme-signal) | active via `aria-current` (10) | ✓ | n/a | global | n/a | n/a | n/a | Six files fight over one item |
| **Server pill** (new) | `spaces.css:24-97` | default, active, add (dashed), local, online dot | ✓ | n/a | **✗ no focus style (only global outline)** | n/a | n/a | n/a | Active text `#111` hard-coded; dashed add border is near-invisible in light; `--ok` undefined |
| **Channel item** (new) | `spaces.css` `.space-ch-btn`, `.space-ch-tag` | joined / unjoined, `synced` / `join` tags, count | ✓ | n/a | ✗ | n/a | n/a | n/a | Tags are mono, counts are sans; emoji 📦 next to `#`, ▦, ⚑ glyphs |
| **Card** | `.work-card`, `.portfolio-project`, `.ix-panel`, `.ix-live-card`, `.st-section`, `.welcome-card`, `.space-panel`, `.so-card`, `.space-device-row` … | template-dependent rim / shadow | ~ | n/a | n/a | n/a | n/a | n/a | Templates patch an explicit list of card classes, so new Spaces cards are **not** in the list and don't pick up template styling |
| **Modal / dialog** | `#modal` (`styles.css`, `architectural §9`, `session-menu`, `spaces`), `#sheet` (studio ×19), `#artifact-reader` (reader) | sticky footer variant (session-menu) | n/a | n/a | ✓ native dialog focus | n/a | n/a | ~ `.form-error` | Backdrop blur 4px; arrive animation defined twice (`styles.css` 0.13s and `studio.css` 0.19s) |
| **Menu / popover** | `session-menu.css` (`.ctx-item`), `.desk-popover`, composer picker | danger item | ✓ | n/a | ✓ (`.ctx-item` explicit) | ✓ | n/a | n/a | Uses `backdrop-filter` 14px; z-index 2147483000 |
| **Badge / pill / chip** | `.kind` (chat-slack + theme-signal ×15), `.kpi-pill`, `.count`, `.nav-count`, `.space-ch-tag`, `.space-ws-pill`, `--pill-violet/mint/neutral-*` | question / result / reply / decision / handoff | n/a | n/a | n/a | n/a | n/a | n/a | Light-mode chip colours are `!important` hex; status chips use 3 different shapes |
| **Toast** `.notice` | `styles.css:1589`, `session-menu.css:433`, `architectural.css:1555` | `.is-error` | n/a | n/a | n/a | n/a | n/a | ✓ | Defined three times; `role=status` with `aria-live` is correct |
| **Empty states** | `.empty-desk` (`architectural`, 22 rules plus onboarding variants), `.welcome-empty` (spaces), `.console-empty`, `.space-empty-rail-body` | 7 onboarding templates (`onboard-variants.js`, 535 lines) | n/a | n/a | n/a | n/a | n/a | n/a | Two unrelated empty-state languages (Space welcome vs Local onboarding) |
| **Chat message** | `chat-slack.css` (`#thread .chat-message`), `architectural §5` (`.live-desk .message`), `workspace`, `theme-signal` | own / peer, hover toolbar, day divider, mentions | ✓ | n/a | ✓ via `:focus-within` (outline removed on row) | n/a | ✗ (no pending / sending state) | ~ | `.message` is defined in 7 files |
| **Composer** | `.card-composer` across `workbench` ×14, `workspace` ×10, `architectural` ×11, `chat-slack`, `theme-signal`, `studio` | n/a | n/a | n/a | ~ container `:focus-within` only; textarea outline removed | ✓ | ✗ | n/a | Six files |
| **Kanban card** | Local: `board.css`, `portfolio.css` `.task-card`, `architectural §7`. Space: `spaces.css` `.space-board-*` | n/a | ~ translateY(-2px) in Local only | n/a | n/a | n/a | ✗ | n/a | **Two unrelated designs** (see §6): stage labels `todo/in_progress` vs `Open/In Progress` |
| **Issue row** | `spaces.css:588` | status select | ~ | n/a | ✗ | n/a | n/a | n/a | n/a |
| **Table** | `reader.css` (markdown), `insights.css` | n/a | n/a | n/a | n/a | n/a | n/a | n/a | No shared table component |
| **Scrollbar** | `styles.css:131` (`::-webkit-scrollbar` 5px, `--scroll-thumb`), `scrollbar-width:none/thin` in 3 places, `scrollbar-gutter` ×4 | n/a | ✓ thumb hover | n/a | n/a | n/a | n/a | n/a | 5px is hard to grab; on WebView2 (Chromium ≥121) any element with `scrollbar-width` ignores the `::-webkit-scrollbar` styling, so the two engines render differently |
| **Focus ring** | `styles.css:67` global `:focus-visible { outline:2px solid var(--focus); offset 2px }`, plus 19 local rules and 10 `outline:none` | signal-paper uses `--accent !important` | n/a | n/a | n/a | n/a | n/a | n/a | Light `--focus` is 38% alpha, so the ring is 1.6:1 (fails WCAG 1.4.11); inputs drop the outline |

---

## 4. Platform chrome

| Aspect | macOS (WKWebView) | Windows (WebView2) |
|---|---|---|
| Window | `decorations(true)` + `TitleBarStyle::Overlay` + `hidden_title` + traffic lights at (16, 22) (`lib.rs:119-124`) | `decorations:false` (`tauri.conf.json`), so caption buttons are custom HTML |
| Detection | `html[data-platform=macos]` from `navigator.platform` (`app.js:2525`). There is **no** `data-platform=windows`, so Windows is "not mac". | n/a |
| Caption controls | `.caption-slot` hidden | `#window-actions` (min / max / close, 43px each, 35px ≤890, 32px ≤700). Close hover `#b73235`. The controls follow the top modal via `popover=manual` so they stay clickable above inert dialogs (`app.js:2601-2623`). |
| Brand | Moved by JS into `.mac-brand-row` inside the rail when windowed, back to `.brand-bar` in fullscreen (`setupMacBrandLayout`). This leaves an empty ≈48px (67px in screenshots) strip above the server rail for traffic lights. | Brand stays in `.brand-bar` (row 1, spans `brand brand`) |
| Insets | `body.rail-hidden .topbar { padding-inline-start: 86px !important }` and the same at ≤700px | none |
| Drag region | `data-tauri-drag-region` plus `app-region: drag` / `no-drag` | same. Snap Layouts flyout on hover-maximize is **not available** with custom HTML caption buttons. |
| Native theme | `appearance.js` calls `window.setTheme()` | same |
| Launch colour | `backgroundColor #15171a`, which mismatches both themes | same |

**Engine differences the CSS works around or depends on:**
- `-webkit-backdrop-filter` is duplicated next to `backdrop-filter` (Safari needs the prefix).
- `-webkit-line-clamp` / `-webkit-box` is used in about 10 places (both engines support it).
- `::-webkit-scrollbar` is used for both engines (see the scrollbar row in §3).
- `-webkit-font-smoothing: auto` only affects macOS.
- `architectural.css` §1 is titled "Crisp Windows DirectWrite Rendering".
- The font stack includes Segoe UI Variable / Leelawadee UI (Windows-only) and nothing macOS-specific for Thai.
- `popover` is feature-guarded (`showPopover` check). `color-mix`, `oklch`, `:has` (11) and `text-wrap: balance/pretty` need Safari ≥16.2 / 17.5, so on older macOS versions `text-wrap` degrades silently and `color-mix` / `oklch` declarations are dropped. **Decision needed: minimum macOS / Safari version.**
- There is **no CSS hook for Windows**, so Windows-only tweaks are expressed as "not mac". The design system should add `data-platform="windows"` explicitly.

---

## 5. Accessibility quick check

**WCAG 2.x contrast of text tokens on surfaces (defaults: contrast-mode high):**

Dark:

| Token | bg `#0d0f13` | rail `#12151b` | surface `#171b23` | inset `#1d222c` | surface2 `#252b38` |
|---|---|---|---|---|---|
| text `#fff` | 19.2 | 18.3 | 17.3 | 15.9 | 14.2 |
| soft `#e6ecf5` | 16.2 | 15.4 | 14.5 | 13.4 | 11.9 |
| muted `#b0bac9` | 9.8 | 9.3 | 8.8 | 8.1 | 7.2 |
| muted (normal mode) `#9ba5b7` | 7.7 | 7.4 | 7.0 | 6.4 | 5.7 |
| accent `#ff8c38` | 8.3 | 7.9 | 7.4 | 6.9 | 6.1 |
| danger `#f87171` | 6.9 | 6.6 | 6.2 | 5.8 | 5.1 |
| info `#38bdf8` | 9.0 | 8.5 | 8.1 | 7.4 | 6.6 |
| line (rgba .15) as a UI boundary | 1.5 | 1.6 | 1.6 | 1.6 | 1.6 |

Light:

| Token | bg `#f4f3ee` | rail `#eceae3` | surface `#fff` | inset `#e8e6df` | surface2 `#e2dfd7` |
|---|---|---|---|---|---|
| text `#0b0d12` | 17.5 | 16.1 | 19.4 | 15.6 | 14.6 |
| muted `#454e5e` | 7.6 | 7.0 | 8.4 | 6.7 | 6.3 |
| muted (normal) `#525b6c` | 6.2 | 5.7 | 6.8 | 5.5 | 5.1 |
| **accent `#d45d22`** | **3.5** ✗ | **3.2** ✗ | **3.9** ✗ | **3.1** ✗ | **2.9** ✗ |
| positive `#0f764a` | 5.1 | 4.7 | 5.7 | 4.5 | 4.25 ✗ |
| **danger `#dc2626`** | **4.35** ✗ | **4.0** ✗ | 4.8 | **3.9** ✗ | **3.6** ✗ |
| **info `#0284c7`** | **3.7** ✗ | **3.4** ✗ | **4.1** ✗ | **3.3** ✗ | **3.1** ✗ |
| amber `#b45309` | 4.5 | 4.2 ✗ | 5.0 | 4.0 ✗ | 3.8 ✗ |
| **`--ok` fallback `#10b981`** (Spaces) | **2.3** ✗ | 2.1 ✗ | 2.5 ✗ | 2.0 ✗ | 1.9 ✗ |
| **`--warn` fallback `#f59e0b`** (Spaces) | **1.9** ✗ | 1.8 ✗ | 2.2 ✗ | 1.7 ✗ | 1.6 ✗ |
| line `#c7ccd6` / input border `#c8c4b8` | 1.45 / 1.6 | n/a | 1.6 / 1.7 | n/a | n/a |

(✗ = fails 4.5:1 for normal text. Eyebrows and tags are 10–12px, so the small-text threshold applies.)

**Other pairs:**

| Pair | Ratio |
|---|---|
| Primary button, dark (`#0d0f13` on `#f8fafc`) | 18.3 ✓ |
| Server pill active, dark (`#111` on `#ff8c38`) | 8.2 ✓ |
| Server pill active, light (`#111` on `#d45d22`) | 4.85 ✓ |
| White on light accent | 3.9 ✗ |
| Windows close hover | 6.0 ✓ |
| **Focus ring, light** (38% `#d45d22` on `#f4f3ee` / `#fff`) | **1.6** ✗ (WCAG 2.2 1.4.11 needs 3:1) |
| Focus ring, dark | 3.2 (borderline pass) |
| `::selection`, light (white text on 35% `#e59244` over light bg) | ≈1.4 ✗ (estimated) |
| Signal-paper light accent `#e8461e` on paper | 3.5 ✗ |
| Signal-paper light muted | 5.2 ✓ |

**Focus visibility:**
- There is a global `:focus-visible` outline, but only 20 `:focus-visible` rules exist in total, and 10 `outline:none` rules remove it for inputs, message rows, the reader body, the composer textarea and the picker.
- The replacement focus indicator for inputs is a 3px ring at 12–14% accent, which is effectively invisible in light mode.
- `spaces.css` has **0** focus rules.

**Reduced motion:** generally respected (system setting plus user toggle via `data-motion`). Gaps are the press-scale and the Spaces transitions (§2.7).

**Other:**
- Emoji icons (📦 💻 🖥️ 📁) are read aloud by screen readers unless marked `aria-hidden`.
- Hit areas: the 5px scrollbar and the 36px server pills are fine; the 28px `.button.compact` is below the 44px guidance but acceptable on desktop.
- `forced-colors` is handled in exactly one place (`overview.css` history plot).

---

## 6. Visual check

The UI renders fully without the Tauri backend. The harness is `/tmp/century-audit-harness/shoot.js`, and the repo is unchanged. It works like this:
- `ui/` is served over a local HTTP server.
- `addInitScript` sets `navigator.platform` (`MacIntel` / `Win32`) and seeds `localStorage` with the theme and saved view.
- A fake `__TAURI__.core.invoke("dispatch", {op})` returns canned `snapshot`, `desktop.spaceList`, `desktop.spaceDetail` and `task.thread` data. `event.listen` and `window.getCurrentWindow` are stubbed.
- **0 console errors, 0 page errors.**
- Native traffic lights and Windows frame chrome do not appear in headless shots.

Screenshots (2× DPR) are in `/tmp/century-audit-shots/`:

| View | Files |
|---|---|
| Empty first-run | `welcome--mac-dark-1360x880.png`, `welcome--win-light-1040x720.png`, `welcome--mac-dark-840x570.png`, `welcome--win-light-840x570.png` |
| Space #chat (joined) | `space-chat--mac-dark-1360x880.png`, `space-chat--win-light-1040x720.png`, `space-chat--win-dark-840x570.png` |
| Space #chat (unjoined) | `space-chat-unjoined--mac-dark-1360x880.png`, `space-chat-unjoined--win-light-1040x720.png` |
| Space board | `space-board--mac-dark-1360x880.png`, `space-board--win-light-1040x720.png` |
| Space issues | `space-issues--mac-dark-1360x880.png`, `space-issues--win-light-1040x720.png` |
| Local Studio desk | `local-studio-desk--mac-dark-1360x880.png`, `local-studio-desk--win-light-1040x720.png` |
| Local Studio task board | `local-studio-board--mac-dark-1360x880.png`, `local-studio-board--win-light-1040x720.png` |

**Observed defects:**
1. **At 840×570 (the minimum window) there is no way to switch Spaces.** The app sets `rail-hidden` and `spaces.css` hides `.server-rail` with it. Only the hamburger is left.
2. **The chat area is squeezed.**
   - At 840×570 the message list is about 200px tall and the "Task steps 0 / 0" row collides with the last message.
   - At 1040×720 it touches the message with no gap.
3. **There are two kanban designs.**
   - The Space board has flat compact cards, an in-card stage `<select>`, and labels "Open / In Progress / In Review / Done".
   - The Local board has floating white cards with shadows and raw ids `todo / in_progress` (and `IN_PROGRESS` in uppercase in the chat header crumb).
   - At 1040px the Local board's "Done" lane is clipped off-screen.
4. **Primary buttons are monochrome** (white on dark, black on light), while orange is used for eyebrows, card outlines, the active server pill and links. This makes the hierarchy ambiguous.
5. **Emoji used as icons** (📦 💻 🖥️ 📁) sit next to monochrome `#`, ▦, ⚑ glyphs and stroke SVG icons.
6. **Mono and sans are mixed in headings.** The `▦ task-board` and `⚑ issues` titles are mono, `#general` is sans, crumbs mix both, the `synced` / `join` tags are mono, and the count badges are sans.
7. **Status chips come in three shapes:** green "synced" pill, grey circled counts, and `Result` / `Question` chips.
8. **The light theme reads as thin.** Inputs, cards and server pills are close to the canvas, and the dashed "+" server pill border is barely visible.
9. **On macOS there is an empty ≈67px strip** above the server rail (reserved for traffic lights). The brand sits in the channel sidebar instead.

---

## 7. Recommendations

### 7.1 Token architecture (primitive → semantic → component)

```
tokens/
  primitives.css   --c-neutral-{0..1000}, --c-orange-{50..950}, --c-green-*, --c-red-*, --c-blue-*, --c-amber-*
                   (≈10 steps each, OKLCH-authored, emitted as hex for old WebKit)
                   --size-{0..12} (4px grid: 0 2 4 6 8 12 16 20 24 32 40 48 64)
                   --radius-{0,xs 2,sm 4,md 6,lg 8,xl 12,full}
                   --font-sans, --font-mono
                   --text-{2xs 11, xs 12, sm 13, md 14, lg 16, xl 20, 2xl 24, 3xl 30}
                   --weight-{regular 430, medium 530, semibold 620}
                   --leading-{tight 1.2, snug 1.35, normal 1.5}
                   --dur-{fast 120ms, base 160ms, slow 240ms}, --ease-{standard, emphasized}
                   --z-{base 0, raised 1, sticky 10, rail-overlay 20, toast 40}   (dialogs/popovers = top layer)
  semantic.css     per [data-theme] × [data-contrast]:
                   --bg-canvas, --bg-rail, --bg-surface, --bg-inset, --bg-raised, --bg-hover, --bg-selected
                   --fg-default, --fg-soft, --fg-muted, --fg-on-accent, --fg-on-primary
                   --border-subtle, --border-default, --border-strong, --border-input (≥3:1)
                   --accent, --accent-fg (text-safe ≥4.5:1), --accent-bg (tint), --focus-ring (≥3:1, opaque)
                   --status-{success,warning,danger,info}-{fg,bg,border}
                   --shadow-{1,2,3}, --space-{inline,stack}-{xs..xl}
  accents.css      [data-accent-color] overrides only --accent, --accent-fg, --accent-bg, --focus-ring
  components/*.css component tokens + rules: --button-*, --input-*, --pill-*, --card-*, --rail-*, --chat-*
  platform.css     html[data-platform=macos|windows] insets, caption sizes, font-smoothing
```

**Naming:** use `--{category}-{role}-{variant}` and drop the product codenames (`desk-`, `ix-`, `billdr-`, `bench-`, `wb-`, `sp-`). During migration, keep the old names as **alias shims** (`--desk-paper: var(--bg-surface)`) in a single `legacy-aliases.css` so nothing breaks.

**Templates:** cut the seven `data-ui-template` values down to **one default plus at most one alternative** (keep Signal Paper only if the product owner wants it). Implement a template as a *semantic-token override only*. It should never use selector lists of component classes or `!important`.

### 7.2 Files to merge or delete

| Action | Files |
|---|---|
| **Create** | `tokens/primitives.css`, `tokens/semantic.css`, `tokens/accents.css`, `platform.css`, `legacy-aliases.css` |
| **Merge into tokens** | `palette.css` (semantic base); the `:root` blocks from `architectural.css` (lines 10–56, §14), `workbench.css` (1–22) and `workspace.css` (1–5) |
| **Delete (dead)** | `--desk-*` blocks in `workspace.css` and `workbench.css`; unused tokens (`--bench-lavender`, `--bench-warm`, `--ease-drawer`, `--shadow-beautiful-lg`, `--shadow-border`, `--shadow-md`, `--sp-ink`, `--station-*`); `carbon-orange`, `split-technical`, `warm-paper`, `molded-instrument` and `minimal-list` template patches plus `architectural.css` §13 "6 desk templates" (≈1,250 lines) if the product owner agrees; `data-ui-density` (or implement it); `data-desk-accent` and `data-field-focus` (superseded by `data-accent-color`) |
| **Split `architectural.css`** | into `components/button.css`, `input.css`, `rail.css`, `chat.css`, `kanban.css`, `modal.css`, `settings.css`, `onboarding.css`, removing the `:not()` override chains as each component moves |
| **Unify** | `.notice` (3 definitions → 1), `.button` (5 skins → 1 with variants), `.shell` grid (5 definitions → 1 using `--rail-w` and `--servers-w`), the two kanban designs → one `kanban.css` used by both Local and Space boards |
| **Fix in place** | `spaces.css` `--ok` / `--warn` → `--status-success/warning-fg`; `#111` → `--fg-on-accent`; `::selection` → accent tokens; `tauri.conf.json` `backgroundColor` → `#0d0f13` (and set the native theme early) |

### 7.3 Migration order (app stays working on macOS and Windows at every step)

Each step is one PR, includes the Chromium screenshot matrix from §6 (mac-dark 1360, win-light 1040, 840×570 for both), and changes no selectors used by `tests/windows/*`.

1. **Freeze and measure.** Commit the screenshot harness (it is currently in `/tmp`) under `tests/visual/`, plus a token-lint script that reports the counts in this audit, so drift is visible in CI.
2. **Add primitives and semantic tokens alongside the old ones.** No visual change: semantic tokens are initially *aliases of the current values*.
3. **Add `legacy-aliases.css`** so the old names point at the semantic tokens. Delete the dead `:root` blocks in `workspace.css` and `workbench.css`. This produces zero pixel diff; verify with the screenshots.
4. **Fix accessibility tokens:** light `--accent-fg` (≈`#b4471a`, 4.9:1), `--focus-ring` opaque, `--border-input` ≥3:1, `--info` / `--danger` darkened, `--ok` / `--warn` defined. This is a small, deliberate visual diff.
5. **Platform layer:** add `data-platform="windows"` in `app.js`, then move mac insets and caption sizes into `platform.css`. Re-test traffic-light fullscreen toggling and Windows caption-over-modal on real hardware.
6. **Shell grid:** one definition with `--servers-w` and `--rail-w`. Restore the rail resize divider. Keep the server rail visible when the channel rail is hidden at 840px.
7. **Components, one per PR:** button → input/select → pill/badge → nav/channel item → card → modal/toast → chat → kanban. Each one moves its rules out of `architectural.css` and deletes the `:not()` overrides.
8. **Type and spacing scales:** codemod literal px to the nearest step (font sizes 74 → 8, spacing 50 → 13, radius 35 → 6). Do it per file, with screenshot review.
9. **Templates:** reduce to the chosen set; delete `architectural.css` §13 and the onboarding variants that were not kept.
10. **Delete `architectural.css`** once it is empty, then add a lint rule: no hex or rgba outside `tokens/`, and no `!important` outside `platform.css`.

### 7.4 Top 10 issues by user-visible impact

| # | Issue | Evidence | Fix |
|---|---|---|---|
| 1 | **Space and Local Studio look like two products**: two kanban designs, two stage vocabularies (`todo/in_progress` vs `Open/In Progress`), two empty-state languages | `space-board--*` vs `local-studio-board--*` screenshots; `board.css` + `portfolio.css` vs `spaces.css` | One kanban component and one stage label map |
| 2 | **Spaces cannot be switched at the minimum window size (840×570)**, and the **rail resize divider is broken** (`spaces.css` hard-codes `54px 237px`; the divider still uses `--user-rail`) | `space-chat--win-dark-840x570.png`; `spaces.css:3,99-105`; `workbench.css:24,42` | Single shell grid with variables; keep the server rail visible |
| 3 | **Light-mode accent, info and danger text fail contrast** (2.9–4.35:1); Spaces status colours fail badly (1.6–2.5:1) | §5 | Text-safe `--accent-fg` and status tokens; define `--ok` / `--warn` |
| 4 | **Focus is nearly invisible in light mode** (ring 1.6:1, inputs drop the outline, Spaces has 0 focus rules) | `styles.css:67-74,106-110`; `palette.css` `--focus` | Opaque `--focus-ring` ≥3:1 and a component focus spec |
| 5 | **Primary action hierarchy is unclear**: the primary button is monochrome while orange marks non-actions | welcome / board screenshots; `--primary` | Decide whether primary uses the accent, and apply it consistently |
| 6 | **Chat area is cramped and overlapping** at small windows (Task steps row collides) | `space-chat--win-*` | Composer / task-steps layout tokens; a min-height rule |
| 7 | **Typographic noise**: 74 font sizes, 29 weights, mono/sans mixed in titles, crumbs and tags | §2.2 | 8-step type scale; rule that mono is only for code, paths and ids |
| 8 | **Emoji icons mixed with the stroke icon set**; inconsistent channel glyphs | Space sidebar screenshots; `spaces.js` | Use `visuals.js` `icon()` everywhere |
| 9 | **Light theme feels washed out**: low-contrast borders and inputs, cool-grey lines on a warm canvas (contrast-mode "high" is the default and swaps the line colour) | `space-issues--win-light-*`; `architectural.css:3556` | `--border-input` ≥3:1; drop the contrast-mode line override |
| 10 | **Token and template sprawl makes every change risky**: 7 templates × 6 accents × 2 themes × 2 contrast modes; templates patch hard-coded class lists, so new Spaces surfaces don't follow templates; 90 `!important` | §1.3 | Token architecture §7.1 and migration §7.3 |

Also worth fixing early (low effort):
- The launch flash from `backgroundColor #15171a`.
- `::selection` is hard-coded and fails in light mode.
- The undefined `--sans`, `--surface-subtle` and `--radius-sm`.
- Thai font parity between Windows (Leelawadee UI) and macOS. Decide whether to bundle a Thai face such as Noto Sans Thai.
- The `architectural.css` header claims Neue Montreal; correct it.
