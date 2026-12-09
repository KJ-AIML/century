# PR: Token layers as aliases (`loki/tokens-layer`, on top of `loki/visual-harness`)

Step 2 of the design-system order of work (`01-decisions-v0.md`). **Zero pixel diff.**

## What
- `ui/palette.css` is replaced by three files, loaded at its old place in `ui/index.html`:
  - `ui/tokens/primitives.css`: 94 raw colour values (`--c-<family>-<lightness>[-a<alpha>]`, exactly today's palette values), plus the decided type (`--text-11…32`, `--weight-400/500/600`), space (`--space-2…64`), radius (`--radius-4…16, -full`) and motion scales. The scales are not used by components yet.
  - `ui/tokens/semantic.css`: roles for dark (`:root`) and light (`:root[data-theme="light"]`): `--bg-canvas/rail/surface/inset/raised/hover/selected/input/scrim`, `--fg-default/soft/muted/icon/on-primary`, `--border-subtle/strong/input/input-hover/etch/hatch/image`, `--accent`, `--focus-ring`, `--primary-bg(-hover)`, `--ok-fg/bg/border`, `--warn-fg/bg/tint/border`, `--danger(-bg/-border)`, `--info`, `--shadow-1/2/3`, `--shadow-ring(-hover)`, `--ease-standard`, stage/meter/pill tokens. Every value aliases the old one.
  - `ui/tokens/legacy-aliases.css`: old names → roles (`--bg: var(--bg-canvas)`, `--line: var(--border-subtle)`, `--positive: var(--ok-fg)`, `--amber: var(--warn-fg)`, …). Declared on `:root, :root[data-theme="light"]` so the light values keep palette.css's specificity.
- Deleted the dead `--desk-*` `:root` blocks in `workspace.css` (4 lines) and `workbench.css` (3 declarations lines); `architectural.css` redefines all of them later at equal specificity.
- Bare `--ok` / `--warn` are deliberately **not** defined yet (that changes Spaces colours; PR 3). Radius names are numeric because `styles.css` references an undefined `--radius-sm` whose fallback must not change.

## Why
Gives later PRs one place for colour, so the accessibility fixes (PR 3) and components can change roles instead of 8 names per concept.

## Proof
- Pixel diff vs `loki/visual-harness`: **54/54 identical, 0 px** after the token layers and again after deleting the dead blocks.
- Token lint: hex outside `ui/tokens/` 695 → **594**, rgb/rgba 324 → **278**, distinct colours 527 → 513, `!important` 88 (unchanged).

## Tests run (macOS, Node 26.12.1, Chrome for Testing)
- `cargo test --locked --manifest-path src-tauri/Cargo.toml`: **84 passed**, 0 failed.
- JS `tests/*.mjs` (runbook set, `team-chat.mjs` needs a live relay): **8/8**.
- Visual matrix: 54 shots, **0 console/page errors**, **0 px diff**.
- Not run: CI `windows-2022` job, relay (untouched).

## Screenshots
`tests/visual/out/base/` (before) and `tests/visual/out/pr2/` (after) in Loki's checkout; identical. Re-run: `node tests/visual/shoot.mjs --baseline <base dir>`.

## Risks
- The matrix covers the default template (Solid Glass), default contrast mode and default accent. Other states (Signal Paper, `data-accent-color`, `data-desk-accent`) are covered by reasoning, not pixels: they set old names on `:root` with higher or equal specificity than before, and nothing reads the new names yet.
- `getComputedStyle(...).getPropertyValue("--accent")` etc. still returns the substituted value.
