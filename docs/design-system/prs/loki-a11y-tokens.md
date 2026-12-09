# PR: Accessibility tokens (`loki/a11y-tokens`, on top of `loki/tokens-layer`)

Step 3 of the design-system order of work: the deliberate visual fixes from `01-decisions-v0.md` §Calls. Small, intended diff.

## What
- **`--accent-fg`** (text-safe accent). Dark: `= --accent`. Light, default orange: `#a3411a`; other accents already dark in light mode: `= --accent`. The 60 `color: var(--accent)` / `color: var(--desk-mark)` text rules now use `--accent-fg`. Fills and marks keep `--accent`. (Decisions said ≈`#b4471a`; it is 4.36 on inset and 4.09 on surface2, so I went one step darker.)
- **Status set** `--ok`, `--warn`, `--danger`, `--info`, each with `-fg`, `-bg`, `-border`. This defines the missing `--ok`/`--warn` that `spaces.css` and `styles.css` used with `#10b981`/`#f59e0b` fallbacks. Light `-fg` values are darkened; old names (`--positive`, `--amber`, `--danger`, `--info`) follow them.
- **Focus ring**: `--focus-ring` is opaque (dark `--accent`, light `--accent-fg`). Global `:focus-visible` uses it; inputs/select/textarea (`styles.css` and the cascade winner `architectural.css`), `.search-input` and `.picker-search` get an opaque 2px ring (border + 1px shadow) instead of a 12–14% glow; Spaces items (`.server-pill`, `.space-ch-btn`, `.space-file-item`, `.so-step-pill`, `.so-provider-btn`, `.so-choice`, `.welcome-space-row`) get explicit `:focus-visible` rules.
- **Input borders** `--border-input` ≥ 3:1: light `#857f73` (was `#c8c4b8`), dark `#6e7689` (was white 15%).
- **`::selection`** uses `--selection-bg/-fg`: light `#f7c9a8` + default text, dark `#6b3a1a` + white.
- Harness: 3 keyboard-focus views (server pill, channel, input); the rail ones start at 1040 because the rails are hidden at 840 today (audit §6 defect 1, fixed in step 4).

No JS, no selectors used by `tests/windows/*`, no Rust/relay changes.

## Contrast (WCAG 2.x)
Light surfaces: bg `#f4f3ee` / rail `#eceae3` / surface `#fff` / inset `#e8e6df` / surface2 `#e2dfd7`.

| Token (light) | Before | After |
|---|---|---|
| accent text `--accent-fg` `#a3411a` | 3.5 / 3.2 / 3.9 / 3.1 / 2.9 (`#d45d22`) | **5.68 / 5.24 / 6.31 / 5.05 / 4.74** |
| `--ok-fg` `#0c6a42` | 5.1 / 4.7 / 5.7 / 4.5 / 4.25 | **5.99 / 5.53 / 6.65 / 5.33 / 5.00** |
| `--ok` in Spaces (was fallback `#10b981`) | 2.3 / 2.1 / 2.5 / 2.0 / 1.9 | **same as `--ok-fg`** |
| `--warn-fg` `#8f3f06` (also `--warn`, was `#f59e0b` fallback 1.6–2.2) | 4.5 / 4.2 / 5.0 / 4.0 / 3.8 (`#b45309`) | **6.56 / 6.05 / 7.29 / 5.84 / 5.47** |
| `--danger-fg` `#b42318` | 4.35 / 4.0 / 4.8 / 3.9 / 3.6 | **5.92 / 5.46 / 6.57 / 5.26 / 4.94** |
| `--info-fg` `#075f96` | 3.7 / 3.4 / 4.1 / 3.3 / 3.1 | **6.12 / 5.65 / 6.80 / 5.45 / 5.11** |
| focus ring (opaque `#a3411a`) | 1.6 (38% orange) | **5.68 on bg, 6.31 on surface** |
| input border `#857f73` | 1.6 / 1.7 | **3.58 bg, 3.98 vs input bg `#fff`** (2.99 if an input ever sits on surface2) |
| `::selection` text | ≈1.4 (white on 35% orange) | **12.28** (`#111318` on `#f7c9a8`) |

Dark (bg `#0d0f13` … surface2 `#252b38`): focus ring `#ff8c38` **8.28 … 6.12** (was 3.2 translucent); input border `#6e7689` **4.22 / 4.02 / 3.79 (vs input bg) / 3.50 / 3.12** (was ≈1.5); selection white on `#6b3a1a` **9.35**; `--ok` `#2dd4bf` ≥ 7.62, `--warn` `#ff9838` ≥ 6.62; accent text unchanged (8.28 … 6.12).

## Before / after
`tests/visual/out/pr2/` (before, = `loki/tokens-layer`) vs `tests/visual/out/pr3/` (after), diff images in `tests/visual/out/pr3/diff/`, Loki's checkout. **66 of 68 shots change** (max 1.15% of pixels: input borders, green/amber Spaces chips, accent text in light, focus rings); `local-studio` and `space-chat` at mac-dark 840×570 are unchanged. Re-run: check out each branch and `node tests/visual/shoot.mjs --out <dir>`, then `--compare`.

## Tests run (macOS, Node 26.12.1, Chrome for Testing)
- `cargo test --locked --manifest-path src-tauri/Cargo.toml`: **84 passed**, 0 failed.
- JS `tests/*.mjs` (runbook set, `team-chat.mjs` needs a live relay): **8/8**.
- Visual matrix: **68 shots, 0 console/page errors**.
- Token lint: hex outside tokens 594 → 593, rgb 278 → 277, colour-mix 98 → 94.
- Not run: CI `windows-2022` job; real WebView2 / WKWebView (headless Chromium only).

## Risks
- Darker light-mode input borders and status colours are visible everywhere; intended, but worth a look on real Windows (ClearType) and macOS.
- Non-default `data-accent-color` values keep their own translucent `--focus` in `architectural.css`; rules changed here use `--focus-ring` (opaque, follows the accent), but a few untouched rules still read `--focus` (`insights.css` `.ix-pop`, `task-terminal.css`).
- `outline: none` remains on message rows, the reader body, the composer textarea and context-menu items (each has a background/inset-bar indicator); not changed here.
- Signal Paper template sets its own outlines with `!important`; not in the matrix.
