# PR: Brand "Table" A: app icon and in-app logo (`loki/brand-icon`, on `feat/spaces-channels`)

Row A of the approved brand plan (`docs/design/brand-table/PLAN.md`, branch `loki/brand-table`, PR #6). Re-skin only: the mark changes, nothing else does.

## What
- **App icons** `src-tauri/icons/icon.icns`, `icon.ico`, `icon.png` come from `brand-table/icon.svg`. File names and size sets are the same as before:
  - `.icns`: the same 9 elements (`ic04` 16, `ic05` 32, `ic11` 16@2x, `ic12` 32@2x, `ic07` 128, `ic13` 128@2x, `ic08` 256, `ic14` 256@2x, `ic09` 512). There is still no 1024 element.
  - `.ico`: 7 PNG entries at 16, 24, 32, 48, 64, 128 and 256.
  - `.png`: 512 × 512.
  
  `tauri.conf.json` is unchanged. It lists exactly these three files.
- **`ui/assets/century-icon.svg`** is now the Table icon cropped to its tile (`viewBox="100 100 824 824"`). The artwork is the same as `icon.svg`. The file name is unchanged, so every reference keeps working: the favicon, the README top image (64 × 64) and the three onboarding/empty-state `<img>` spots in `ui/onboard-variants.js`.
- **Sidebar header logo** (`ui/index.html` `.brand-icon`): the inline copy of the old four-squares mark is replaced by `<image href="assets/century-icon.svg">`. It sits inside the same `<svg class="brand-icon" width="26" height="26">`, so every CSS rule that sizes or places it (`styles.css`, `studio.css`, `workspace.css`, `theme-signal.css`, `.brand svg`) still applies unchanged. No other inline copies of the old mark exist in `ui/`. A grep for its paths and for `c-cut` now finds nothing.

## Why the tile and not the bare mark
The logo slots are square: 26–28 px in the header, 22 px in the macOS header, and 14 or 18 px in the onboarding variants. The bare 31:11 mark would be about 5 px tall at 14 px. An `<img>` SVG also cannot see the app's `data-theme`, so a two-colour-set mark would need new colours outside the token files, and that is PR B's job. The tile carries its own graphite ground, so the same file reads on dark and light, and it matches the dock and taskbar icon. `mark-dark`/`mark-light`/`mark-mono` stay available for wide spots in later PRs (D: onboarding hero).

## How the icons were made
The Tauri CLI is not installed in this repo's tooling, so I used:
1. The headless renderer `century-brand/round2/tools/shot`. It renders at 2× DPR, so each size was rendered from a copy of `icon.svg` with `width`/`height` set to half the target.
2. `iconutil -c icns` on an `.iconset` with the 9 slots above.
3. A small stdlib-only Python script that packs the 7 PNGs into the `.ico` (PNG-in-ICO, 32 bpp).

No repo dependencies were added, and the scripts are not committed. I checked the 16, 32, 128, 256 and 1024 renders on dark and light grounds. At 16 and 32 they read as "three heads behind a table". The eyes drop out at 16, which the design note allows.

## Before / after (visual matrix)
`tests/visual/out/base` (before = `origin/feat/spaces-channels` @ `966622f`) vs `tests/visual/out/after`, with diff images in `out/after/diff/` (git-ignored, Loki's worktree `/tmp/century-brand-icon`).

- **68 shots, 0 console/page errors** in both runs.
- **48 changed, 20 identical.** In every changed shot the only region that differs is the sidebar header logo box (about 26 × 26 CSS px at the top left):
  - `welcome`, `local-studio`, `space-chat`, `space-board`, `space-issues`, `focus-*`, at 1040 and 1360: 1 800–2 579 px (0.04–0.09 %).
  - `onboarding-1…4`, at 1040 and 1360: 4 294–7 191 px (0.09–0.24 %). This is the same logo seen blurred behind the onboarding modal, so the blur spreads the change.
- **Identical:** all 20 shots at 840 × 570, where the sidebar is hidden.
- No layout, copy, colour or provider-icon pixels changed.

## Tests (macOS, Chrome for Testing)
- `cargo test --locked --manifest-path src-tauri/Cargo.toml`: **89 passed, 0 failed, 5 ignored** (81 + 2 + 1 + 5 across the test binaries).
- `cargo build --locked --manifest-path src-tauri/Cargo.toml`: passes. The icons are embedded through `tauri-build`.
- JS `tests/*.mjs` except `team-chat.mjs`: **8/8**.
- Windows E2E selectors (`#modal [data-act=team-invite]`, `#modal form[data-form=team-join]`): untouched. No JS changed.
- Not run: the CI `windows-2022` job, real WebView2 / WKWebView, or `tests/windows/test-century-icon.ps1`. That test compares the exe icon to `icon.ico`, and both now come from the same new file.

## Risks
- `icon.svg` keeps Apple's icon-grid margin (100/1024 on each side). The old icon nearly filled its square, so on Windows (taskbar, Alt-Tab, ICO) the new icon looks about 20 % smaller than before. If KJ wants a full-bleed Windows variant, that needs a separate `.ico` source.
- In the sidebar header the tile's own corner radius (about 22 %) sits inside the existing CSS `border-radius: 7px`. The corners clip by less than 1 px.
- On the dark theme, the graphite tile sits close to the dark rail colour. Its top-edge highlight separates it, but the contrast is low by design (the mark itself is ≥ 6.48:1).
- The server rail's ⌂ / "LS" Local Studio pill is a text glyph, not the logo. It is left unchanged; using the Table icon there belongs with the rail re-skin.
