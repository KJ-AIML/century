# PR: Visual harness + token lint (`loki/visual-harness`)

Step 1 of the design-system order of work (`01-decisions-v0.md`, audit §7.3). **No UI change.**

## What
- `tests/visual/shoot.mjs`: renders `ui/` in headless Chrome with a fake `window.__TAURI__` (moved from the audit's `/tmp` harness). No npm: CDP over Node's built-in `WebSocket` (`cdp.mjs`), tiny PNG codec (`png.mjs`), fixtures in `fixtures.mjs`.
- Chrome comes from `CHROME_PATH` (clear error if unset or missing). No absolute paths.
- Thor's matrix: `mac-dark` and `win-light` × 1360×880, 1040×720, 840×570 × 9 views (welcome, Local Studio, Space #general, Space board, Space issues, onboarding steps 1–4) = **54 shots** into the ignored `tests/visual/out/`.
- Console check: `console.error/warn`, page exceptions, failed resource loads and failed steps fail the run (exit 1).
- Pixel diff: `--baseline DIR` (shoot then diff) or `--compare A B`; red diff images and `diff-report.json`; exit 2 on any difference.
- Deterministic: pinned clock, UTC, reduced motion, frozen animations, GPU/partial raster off. Two runs: **54/54 identical**.
- `tests/visual/token-lint.mjs`: report only (exit 0).

## Why
So every later PR can prove "zero pixel diff" or show a deliberate before/after, and so token drift shows as numbers.

## Token lint today (baseline for later PRs)
| Metric | Now | Target |
|---|---:|---:|
| font sizes (distinct literal) | 41 | 8 |
| font weights | 27 | 3 |
| spacing values | 57 | 12 |
| radii | 20 | 6 |
| box-shadows (distinct) | 61 | |
| distinct colours (hex + rgb) | 527 | |
| `!important` | 88 | |
| hex outside `ui/tokens/` | 695 | 0 |
| rgb/rgba outside `ui/tokens/` | 324 | 0 |
| custom props defined | 127 | |

Hex (695), rgb (324), `!important` (≈90) and custom props (127) match the audit. Scale counts differ from the audit's codemod numbers because the lint counts distinct normalized literal values (e.g. `13px` and `13px` in `font:` shorthand once).

## Tests run (macOS, Node 26.12.1, Chrome for Testing)
- `cargo test --locked --manifest-path src-tauri/Cargo.toml`: **84 passed** (76 + 2 + 1 + 5), 0 failed, 5 ignored.
- JS `tests/*.mjs` per the runbook (skipping `team-chat.mjs`, which needs a live relay): **8/8**.
- Visual matrix: **54 shots, 0 console/page errors**; rerun vs first run **0 px diff on 54/54**.
- Not run here: relay typecheck/E2E (no relay change), CI `windows-2022` job.

## Screenshots
Local: `tests/visual/out/base/` (54 PNG + `report.json`). Re-create with `node tests/visual/shoot.mjs`.

## Risks
- Baselines are only comparable on the same OS + Chrome build (fonts and raster differ).
- Shots show the reduced-motion end state; native traffic lights and the Windows frame are not drawn.
- Seen while shooting, not fixed here: onboarding step 4's "Onboarding Summary" rows overflow the card at 1040×720 (pre-existing).
