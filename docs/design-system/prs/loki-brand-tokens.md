# PR B: Brand "Table" colour tokens (`loki/brand-tokens`, on `feat/spaces-channels`)

Row B of `docs/design/brand-table/PLAN.md`. This is a re-skin that changes token values only. Layouts, copy, data, density and the AI provider icons are untouched. There is no JS change and no Rust change, and no `tests/windows/*` selector is touched.

## What
- **`ui/tokens/primitives.css`**: the old slate/orange/teal ramps are replaced by the brand palette from `STYLE.md`. That is **graphite** (dark surfaces and light-theme ink), **paper** (warm light surfaces), **coral** (accent), **saffron** (needs you), **jade** (working/ok) and **sky** (info), each with its soft tints, plus `-text` shades that are text-safe. Neutral alpha, shadow, type, space, radius and motion primitives are kept.
- **`ui/tokens/semantic.css`** (dark and light):
  - Dark surfaces come from graphite: rail `#0f1013`, canvas `#17191d`, surface `#1d2026`, inset `#22252b`, raised/selected `#2a2e35`, hover `#24272e`, input `#0f1013`.
  - The light theme keeps the warm paper from `STYLE.md`.
  - The default accent is **coral `#f86a4b`**, with `--accent-fg` (light `#b43e1e`, dark `#f86a4b`) and `--on-accent` `#0f1013` (white on coral is only 2.94:1).
  - `--warn*` = saffron ("Needs you", Question, review stage). `--ok*` = jade (Working, synced, Result, done). `--info*` = sky (mentions, links, Reply).
  - New roles from `STYLE.md`: `--bg-pressed`, `--primary-bg-press`, `--knob`, `--accent-hover/-press/-soft`, `--on-accent`, `--brand-coral/-saffron/-jade/-sky`.
- **Every accent choice gets a text-safe shade** (Thor QA finding 1). `--accent-fg`/`--on-accent` are set per `data-accent-color`: amber light `#a54c08` (was `#b45309`, 3.99 on raised), emerald light `#0f7549`, blue dark `#5895f7`, rose dark `#f6647d`. The rest already pass. The id `orange` stays the default and now renders coral.
- **Where I moved off `STYLE.md`, and why:** these `STYLE.md` values fell under 4.5:1 on `--bg-raised` (badges, tiles), so I nudged lightness only.
  - Light `--accent-fg` `#b8401f` → `#b43e1e` (it was 4.41 on raised).
  - Light `--fg-muted` `#65686f` → `#64666d` (4.44).
  - Light `--info-fg` `#1f66c2` → `#1e64be` (4.47).
  - Dark `--fg-muted` `#8a8d94` → `#93959c` (4.10). `#8a8d94` stays as `--border-input-hover`.
  - `--info` (used as text in `board.css`, `styles.css`) = `--info-fg` in both themes. Brand sky `#3e8ef0` is `--brand-sky`.
- **Non-token one-line swaps** (a hex replaced by the token that had the same value before this branch). Without these, the default UI ignored the tokens:
  - `architectural.css` `:root` `--desk-*`/`--ix-*` dark defaults (canvas, rail, paper, inspector, edge, mist, mark, action, well, accent, cool, sheet, well, line, wash).
  - Light `--desk-mark`/`--ix-accent`/`--ix-cool`/`--ix-wash`.
  - The default **Solid Glass** template's 4 dark surfaces. Sidebar → `--bg-surface`; recessed well → `--bg-canvas`.
  - The Split Technical light primary label `#fff` → `--on-accent`.
  - `chat-slack.css` light `#thread .mention` → `--info-fg`.

## Contrast (WCAG 2.x, computed from the token files)
Resting surfaces, in order: rail / canvas / surface / inset / raised / hover. Gate: text ≥ 4.5, focus ring and input border ≥ 3.

**Light** (`#ece8df` / `#f4f1ea` / `#fff` / `#fbf9f4` / `#e9e5dc` / `#eae6dd`)

| Token | Ratios | Min |
|---|---|---|
| `--fg-default` `#1d2026` | 13.35 / 14.47 / 16.32 / 15.51 / 12.98 / 13.10 | **12.98** |
| `--fg-soft`, `--fg-icon` `#5b5f68` | 5.23 / 5.67 / 6.40 / 6.08 / 5.09 / 5.14 | **5.09** |
| `--fg-muted` `#64666d` | 4.69 / 5.08 / 5.73 / 5.45 / 4.56 / 4.60 | **4.56** |
| `--accent-fg`, `--focus-ring` (coral) `#b43e1e` | 4.71 / 5.10 / 5.76 / 5.47 / 4.58 / 4.62 | **4.58** |
| `--ok-fg` (jade) `#0b7055` | 4.96 / 5.38 / 6.06 / 5.76 / 4.82 / 4.87 | **4.82** |
| `--warn-fg` (saffron) `#8a5a00` | 4.85 / 5.25 / 5.93 / 5.63 / 4.72 / 4.76 | **4.72** |
| `--info-fg` (sky) `#1e64be` | 4.74 / 5.14 / 5.80 / 5.51 / 4.61 / 4.66 | **4.61** |
| `--danger-fg` `#b42318` | 5.38 / 5.83 / 6.57 / 6.25 / 5.23 / 5.28 | **5.23** |
| `--border-input` `#857f73` | 3.25 / 3.53 / 3.98 / 3.78 / 3.16 / 3.19 | **3.16** |
| `--border-input-hover` `#5f5a50` | 5.60 / 6.07 / 6.85 / 6.51 / 5.45 / 5.50 | **5.45** |
| emerald `--accent-fg` `#0f7549` | 4.69 / 5.09 / 5.74 / 5.45 / 4.56 / 4.61 | **4.56** |
| blue `--accent-fg` `#1d4ed8` | 5.48 / 5.94 / 6.70 / 6.37 / 5.33 / 5.38 | **5.33** |
| amber `--accent-fg` `#a54c08` | 4.72 / 5.12 / 5.77 / 5.49 / 4.59 / 4.64 | **4.59** |
| rose `--accent-fg` `#be123c` | 5.14 / 5.57 / 6.29 / 5.97 / 5.00 / 5.05 | **5.00** |
| mono `--accent-fg` `#1e293b` | 11.96 / 12.97 / 14.63 / 13.90 / 11.64 / 11.75 | **11.64** |

**Dark** (`#0f1013` / `#17191d` / `#1d2026` / `#22252b` / `#2a2e35` / `#24272e`)

| Token | Ratios | Min |
|---|---|---|
| `--fg-default` `#edeae3` | 15.84 / 14.65 / 13.58 / 12.78 / 11.35 / 12.44 | **11.35** |
| `--fg-soft`, `--fg-icon` `#b2b0aa` | 8.77 / 8.12 / 7.53 / 7.08 / 6.29 / 6.89 | **6.29** |
| `--fg-muted` `#93959c` | 6.36 / 5.88 / 5.45 / 5.13 / 4.56 / 5.00 | **4.56** |
| `--accent-fg`, `--focus-ring` (coral) `#f86a4b` | 6.48 / 6.00 / 5.56 / 5.23 / 4.64 / 5.09 | **4.64** |
| `--ok-fg` (jade) `#22b48d` | 7.23 / 6.69 / 6.20 / 5.84 / 5.18 / 5.68 | **5.18** |
| `--warn-fg` (saffron) `#f7b52c` | 10.51 / 9.72 / 9.01 / 8.48 / 7.53 / 8.26 | **7.53** |
| `--info-fg` (sky) `#5a9cf2` | 6.77 / 6.26 / 5.81 / 5.46 / 4.85 / 5.32 | **4.85** |
| `--danger-fg` `#f87171` | 6.88 / 6.36 / 5.90 / 5.55 / 4.93 / 5.40 | **4.93** |
| `--border-input` `#6e7380` | 4.01 (vs input bg) / 3.71 / 3.44 / 3.24 / 2.87 / 3.15 | 3.24 on the surfaces inputs sit on |
| emerald `#10b981` / blue `#5895f7` / amber `#f59e0b` / rose `#f6647d` / mono `#e2e8f0` | min on raised | 5.37 / 4.58 / 6.35 / 4.57 / 11.06 |

**Pairs**

| Pair | Ratio |
|---|---|
| `--on-accent` `#0f1013` on coral (both themes) | 6.48 |
| `--on-accent` on dark blue / rose; white on light emerald / amber | 5.17 / 5.18; 5.66 / 5.02 |
| Primary label, dark / light | 15.84 / 16.32 |
| Accent pill, dark `#fb8a70` on `#3a2520` / light `#b43e1e` on `#fde3db` | 6.12 / 4.71 |
| Ok pill, dark / light | 5.17 / 5.08 |
| Warn pill, dark / light | 7.09 / 5.23 |
| Info pill, dark / light | 5.15 / 4.76 |
| Danger, dark / light | 5.29 / 5.55 |
| `::selection`, dark / light | 10.31 / 10.96 |

`--bg-pressed` is a momentary fill under a control's own label and is not in the gate. Coral on pressed is 4.38 (dark) and 4.0 (light).

## Before / after
- Before: `tests/visual/out/base/` (= `origin/feat/spaces-channels` 966622f). After: `tests/visual/out/after/`. Diff images are in `tests/visual/out/after/diff/` (Loki's checkout, git-ignored).
- **68 of 68 shots change**, as intended. Dark shots are about 98% changed, because every surface moves from slate to graphite. Light shots change 1.6–6.6% (accent, status colours, paper tones).
- I checked each view (welcome, local-studio, space-chat, space-board, space-issues, onboarding 1–4, focus-server-pill/channel/input) in both themes:
  - No text became unreadable.
  - Card and input borders are still visible.
  - Status colours keep their meaning: synced/Result/done/online = jade, Question/Needs you/review = saffron, @mention/Reply = sky, the current Space tile/your avatar/tab line/Result rule/focus ring = coral.
- To re-run: check out each commit, run `node tests/visual/shoot.mjs --out <dir>`, then `--compare`.

## Tests (macOS, Chrome for Testing)
- `cargo test --locked --manifest-path src-tauri/Cargo.toml`: **89 passed**, 0 failed, 5 ignored (81 + 2 + 1 + 5 across targets; no Rust changed).
- JS `tests/*.mjs` except `team-chat.mjs`: **8/8 pass**.
- Visual matrix: **68 shots, 0 console/page errors**.
- Token lint: hex outside tokens 593 → 572, rgb 277 → 273, custom props 326 → 317.
- Windows E2E selectors: untouched (no JS or HTML change).
- Not run: CI, real WebView2/WKWebView.

## Risks
- **Dark surfaces are now solid.** `--border-subtle` (`#30343b`) and `--bg-hover` (`#24272e`) used to be white alphas. Hover on a raised tile is now darker than the tile. Worth a look in PR C (liquid cards).
- **Light `--bg-inset` is now `#fbf9f4`** (near white; `STYLE.md`), where it used to be `#e8e6df`. The base-token chips are lighter. The `architectural.css` light `--desk-well`/`--desk-mist` keep their hex values, so most light wells are unchanged.
- **Other accent choices** still set a translucent legacy `--focus` in the `architectural.css` accent engine. Their `--accent-fg` is fixed here, and their focus ring is unchanged from before.
- **Other UI templates** (Split Technical, Warm Paper, Tactile Instrument dark) keep their own slate/brown surfaces with a coral accent. Only the default Solid Glass moved to graphite.
- **Settings swatch:** `settings.js` `ACCENT_COLORS` still shows "Century Orange" `#ff8c38`/`#d45d22`, while the app renders coral. This is a JS copy/hex change, left for PR C or D.

## Hard-coded colours left for PR C
- `chat-slack.css:138–141`: light `.kind.question/.result/.reply/.decision` badges use `!important` hex in the old orange/green/blue. Their meaning matches, but the hue is off-brand. Swap them to `--warn-*`, `--ok-*`, `--info-*`.
- `chat-slack.css:321`: light `.mention.is-me` `#9a4a06`.
- `workbench.css:3–11`: `--bench-lavender`, `--wb-color` `#e59244`/`#c87424` (orange) and `--bench-line`/`--bench-soft` light hex.
- `styles.css:787`: `.avatar[data-device=codex]` `--device-ink: #e59244`.
- `insights.css:2–3`, `overview.css:154`: orange `#e59244` fallbacks. They are only used if the tokens are missing.
- `architectural.css`: 27 orange and 16 teal hex/rgba literals, mostly the onboarding variants (`.ob-*`) and the template blocks. Also `--desk-ticks` (white 22%) and the light `--desk-rail/-edge/-mist/-well` hex.
- `theme-signal.css`: Signal Paper's own `--sp-signal` orange. This is template-specific and keeps its orange by design.
- `spaces.css`/`styles.css`: `var(--ok, #10b981)` fallbacks are harmless, because `--ok` is always defined.
