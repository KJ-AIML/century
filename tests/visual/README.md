# Visual harness and token lint

Renders `ui/` in headless Chrome **without the Tauri backend**: a local HTTP server serves `ui/`, and an init script fakes `window.__TAURI__` (`core.invoke("dispatch", {op})` returns canned `snapshot`, `desktop.spaceList`, `desktop.spaceDetail`, `task.thread` data; `event.listen` and `getCurrentWindow` are stubs). No npm packages: it talks to Chrome over the DevTools Protocol with Node's built-in `WebSocket` (Node 22+).

## Setup

Set `CHROME_PATH` to any Chrome, Chrome for Testing or Chromium binary:

```bash
export CHROME_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"   # macOS
$env:CHROME_PATH = "C:\Program Files\Google\Chrome\Application\chrome.exe"          # Windows PowerShell
export CHROME_PATH="$(which chromium)"                                              # Linux
```

The harness stops with a clear error if it is unset or wrong. Pixel baselines are only comparable when taken with the same Chrome build on the same OS.

## Run

```bash
node tests/visual/shoot.mjs                                   # matrix -> tests/visual/out/current
node tests/visual/shoot.mjs --out tests/visual/out/base       # e.g. on the base branch
node tests/visual/shoot.mjs --baseline tests/visual/out/base  # shoot and pixel-diff against base
node tests/visual/shoot.mjs --compare DIR_A DIR_B             # diff two folders, no browser
node tests/visual/shoot.mjs --only onboarding                 # subset by file name
node tests/visual/token-lint.mjs [--json]                     # token drift report (never fails)
```

`tests/visual/out/` is git-ignored. Each run writes `report.json` (per shot: theme, platform, mocked ops called, console errors). A diff run writes `diff-report.json` and red-on-grey diff images to `<out>/diff/`.

Exit codes: `0` ok; `1` console errors, page errors or a failed step; `2` pixel differences.

## Matrix (Thor's gate, `docs/team/2026-12-09-thor-reply.md`)

- **Platforms/themes:** `mac-dark` (`navigator.platform = MacIntel`), `win-light` (`Win32` + Edge UA).
- **Sizes:** 1360×880, 1040×720, 840×570 at 2× DPR.
- **Views:** `welcome` (empty first run), `local-studio`, `space-chat` (#general), `space-board`, `space-issues`, `onboarding-1` … `onboarding-4` (opened from the Space via `[data-act=open-space-onboard]`, then the step pills).

54 screenshots, named `<view>--<combo>-<w>x<h>.png`. To add a view, add an entry to `views` in `shoot.mjs` (fixture data is in `fixtures.mjs`).

## Determinism

Two runs of the same UI are pixel-identical: the page clock is pinned (`fixtures.mjs` `NOW`), timezone is UTC and locale en-US, `prefers-reduced-motion: reduce` is emulated (stops the ASCII ring), animations and transitions are frozen and the caret hidden before the shot, and Chrome runs with GPU and partial raster off. So the shots show the reduced-motion end state, and native traffic lights and the Windows frame do not appear.

## Console check

Any `console.error`/`console.warn`, uncaught exception, failed resource load (Log domain) or failed step counts as an error and makes the run exit 1.
