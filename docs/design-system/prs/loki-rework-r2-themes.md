# PR: Rework R2, themes (`loki/rework-r2-themes`)

Row R2 of `docs/design-system/02-rework-build-plan.md`. Design: `century-brand/app-redesign/` (COMPONENTS.md "Themes", IA.md Settings, `src/styles.css` values, renders `*-dark-*`, `*-graphite-*`, `*-light-*`, `settings-appearance-*`). Base: `loki/rework-r1-shell` @ `b96a7b1`.

## What
- **Tokens** (`ui/tokens/`): primitives shared (new `--c-onyx-*` neutrals for Black, a few coral/jade/saffron/sky/red steps, `--c-rose-*`); semantic layer per theme:
  - **Black** = `:root` / `html[data-theme=dark]` (default dark, neutral near-black),
  - **Graphite** = `html[data-theme=graphite]` (the earlier Table dark),
  - **Light** = `html[data-theme=light]` (warm paper, unchanged).
  New roles: `--bg-sidebar`, `--bg-menu`, `--bg-term`, `--tile-home(-ring)`, `--fg-faint` (non-text), `--h-ctl(-sm/-lg)`, `--h-row`.
- **Accent choices** keep their saved ids (`orange` = Coral default, `emerald` = Jade, `blue` = Sky, `amber` = Saffron, `rose` = Rose, `mono` = Ink) with design hues, a text-safe `--accent-fg` per theme and an `--on-accent` >= 4.5:1 on the fill. **Contrast**: High (default) = the designed values; Standard softens text and lines but keeps every text role >= 4.5:1. **Density**: Compact (designed default, 28 px controls) / Default / Comfortable set `--h-ctl*` / `--h-row`; components adopt them from R3 on, so density has no visible effect outside Settings yet.
- **Templates retired**: `theme-signal.css` deleted; six template desks removed from `onboard-variants.js` (the Local desk keeps the start card and workspace hub until R8 Home); template, accent and contrast engines, template pickers and mini previews removed from `architectural.css` (4934 -> ~3240 lines, rule-level prune, trimmed selectors logged). Light desk roles now follow the semantic tokens. `[data-theme=dark]` selectors now `:not([data-theme=light])` so Graphite gets them.
- **Migration** (`ui/appearance.js`, before the first paint, once, `appearanceVersion: 3`): a saved `uiTemplate` is dropped; people on Dark with a softer-dark template (Technical Blueprint, Warm Paper, Signal Paper, Tactile Instrument, Carbon Studio) get Graphite, Solid Glass / Minimal Linear get Black; Light and System are kept; the accent is kept (templates never changed it); density restarts at Compact (it used to be a font-size preset; text size is its own setting and was saved separately, so it is kept). No crash for unknown or missing values.
- **Settings > Appearance** (in today's settings page; R10 does the left-nav layout): theme cards Black (Default) / Graphite / Light, Follow system appearance switch (OS dark -> Black, light -> Light; turning it off keeps the current look), accent swatches, Contrast and Density segments, Message text size (the existing reader size). Persisted in `century-settings-v1` + `century-appearance-v2` as before; native window theme gets `dark` for Graphite.
- **Shell**: Local tile uses `--tile-home`, sidebar uses `--bg-sidebar` (scoped `--desk-rail` / `--rail` inside it so its children match).

Kept: `#appearance` (values `dark`, `light`, `system`, plus `graphite`), `data-act` names `set-theme-mode`, `set-accent-color`, `set-contrast-mode`, `set-ui-density`, `reset-all-settings`, `preview-template-desk`. No `invoke(...)` changed. Sidebar structure, `ui/views.js` and `ui/spaces.js` untouched.

## Contrast (min over resting surfaces: canvas, rail, surface, inset, raised, selected, menu, input; hover/pressed are transient)
| Role (min over resting surfaces) | Black | Graphite | Light |
|---|---|---|---|
| `--fg-default` | #EDEDEF 13.56 (selected) | #EDEAE3 11.35 (raised) | #1D2026 12.98 (raised) |
| `--fg-soft` | #A1A1A8 6.17 (selected) | #B2B0AA 6.29 (raised) | #5B5F68 5.09 (raised) |
| `--fg-muted` | #8E8E96 4.88 (selected) | #93959C 4.56 (raised) | #64666D 4.56 (raised) |
| `--fg-default (Standard)` | #D4D4D8 10.72 (selected) | #D3D0C9 8.85 (raised) | #2A2E35 10.84 (raised) |
| `--fg-soft (Standard)` | #8E8E96 4.88 (selected) | #93959C 4.56 (raised) | #64666D 4.56 (raised) |
| `--ok-fg` | #22B48D 6.02 (selected) | #22B48D 5.18 (raised) | #0B7055 4.82 (raised) |
| `--warn-fg` | #F7B52C 8.76 (selected) | #F7B52C 7.53 (raised) | #8A5A00 4.72 (raised) |
| `--info-fg` | #5A9CF2 5.64 (selected) | #5A9CF2 4.85 (raised) | #1E64BE 4.61 (raised) |
| `--danger-fg` | #F87171 5.73 (selected) | #F87171 4.93 (raised) | #B42318 5.23 (raised) |
| `--accent-fg Coral` | #F86A4B 5.40 (selected) | #F86A4B 4.64 (raised) | #B43E1E 4.58 (raised) |
| `--accent-fg Jade` | #22B48D 6.02 (selected) | #22B48D 5.18 (raised) | #0B7055 4.82 (raised) |
| `--accent-fg Sky` | #5A9CF2 5.64 (selected) | #5A9CF2 4.85 (raised) | #1E64BE 4.61 (raised) |
| `--accent-fg Saffron` | #F7B52C 8.76 (selected) | #F7B52C 7.53 (raised) | #8A5A00 4.72 (raised) |
| `--accent-fg Rose` | #F47376 5.71 (selected) | #F47376 4.91 (raised) | #B8282E 4.94 (raised) |
| `--accent-fg Ink` | #B2B0AA 7.31 (selected) | #B2B0AA 6.29 (raised) | #1D2026 12.98 (raised) |
| `--border-input` (>= 3, field surfaces: canvas, surface, inset, input, menu) | #6E6E76 3.44 | #6E7380 3.15 | #857F73 3.53 |
| `--focus-ring Coral (>=3)` | #F86A4B 5.40 (selected) | #F86A4B 4.64 (raised) | #B43E1E 4.58 (raised) |
| `--on-accent` on Coral fill | 6.74 | 6.48 | 6.74 |
| `--on-accent` on Jade fill | 7.52 | 7.23 | 7.52 |
| `--on-accent` on Sky fill | 5.97 | 5.74 | 5.97 |
| `--on-accent` on Saffron fill | 10.93 | 10.51 | 10.93 |
| `--on-accent` on Rose fill | 5.06 | 4.86 | 5.06 |
| `--on-accent` on Ink fill | 9.13 | 8.77 | 16.32 |

Design values that fail 4.5:1 on `--bg-raised`, replaced by the repo's QA'd values: Graphite `--fg-muted` #8A8D94 (4.10) -> #93959C; Light `--fg-muted` #65686F (4.44) -> #64666D; Light `--info-fg` #1F66C2 (4.47) -> #1E64BE; Light `--accent-fg` #B8401F (4.41) -> #B43E1E. Accent fills in Light (coral #F86A4B on paper, 2.6:1) are as designed; focus rings and text use `--accent-fg`.

## Tests (macOS, Node 26, Chrome for Testing)
- `cargo test --locked --manifest-path src-tauri/Cargo.toml`: **89 passed** (81 + 2 + 1 + 5), 0 failed, 5 ignored.
- JS `tests/*.mjs` except team-chat: **9/9** pass.
- Visual matrix: new combo `mac-graphite` (mac-dark is now Black, win-light is Light) and two views `settings-appearance`, `settings-accent-contrast` (Sky accent + Standard contrast). **240 shots, 0 console/page errors** (was 147). Two after runs: **240/240 identical**. Before (R1 base, 147 shots) -> after: every shared shot differs (intended: Black replaces the old dark; Light canvas follows the tokens).
- Token lint: hex outside tokens **572 -> 203**, `!important` **86 -> 39**.

## For Thor (Windows E2E, not changed here)
1. `tests/windows/test-century-smoke.mjs` 220–227 "keeps the chosen template across Dark and Light" uses `set-ui-template` and asserts `dataset.uiTemplate`; templates are gone, so this step will fail. Proposed replacement: pick an accent (`set-accent-color` `blue`) and assert `dataset.accentColor` survives the Dark/Light switch. Needs your OK before I touch `tests/windows/*`.
2. `tests/windows/test-century-desktop.mjs` `expectAppearance` checks root background `rgb(21, 23, 26)` / `rgb(245, 244, 239)`; that was already off on the R1 base (#17191d); with Black it is `rgb(10, 10, 11)` (Light `rgb(244, 241, 234)`). Selectors (`#appearance`, values) are unchanged.

## Deferred
- R3+: components adopt `--h-ctl*` / `--h-row` (density), `--bg-menu`, `--bg-term`, `--fg-faint`; remaining hex in component CSS.
- R10: Settings left-nav layout, Reduce motion row.

## Risks (real machines)
- WKWebView / WebView2 `color-mix()` for non-coral accent soft fills (supported since Safari 16.2 / Chromium 111).
- Native title bar colour on macOS / Windows follows `setTheme("dark")` for both Black and Graphite.
