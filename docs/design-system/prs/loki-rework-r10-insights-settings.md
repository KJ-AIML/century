# PR: Rework R10, Insights and Settings (`loki/rework-r10-insights`)

Row R10 of `docs/design-system/02-rework-build-plan.md`. Design: `century-brand/app-redesign/` (IA.md "Insights", "Settings", title bar; COMPONENTS.md "Tabs", "Segmented", "KPI tile", "Meter", "Title chip", "Popover", "Switch", "Empty state"; INVENTORY.md §2.9 Insights and §2.11 Settings; renders `insights-*`, `quota-popover-*`, `settings-*`). Base: `feat/spaces-channels` @ `349b524`. KJ's approved change: **quota cards replace the account map (orbit)**. E2E note for Thor: `docs/team/2026-12-10-loki-r10-e2e.md`.

## What
### Insights (`ui/insights.js`, `ui/insights.css`)
One **Insights** view with tabs **Quotas · Costs · Tokens** (the sidebar's Insights row, as R3 left it).
- **View header (44 px):** chart icon, "Insights", topic ("This Mac · Agy, Claude, …" from the installed local tools, the project name, or "… · Illustrative data"), source segmented **This Mac / Project / Example data**, then **Refresh** (Quotas, live accounts) or a re-scan icon + **Export** menu (Costs / Tokens: Export CSV, Export Markdown).
- **Tabs (36 px)** with the 2 px accent underline; **Example data** shows the full-width note under the tabs.
- **Quotas:** low-quota banner (saffron, one line: "Low quota: N windows at or under T%. … has 14% left, resets in 1 h 41 min. Healthy accounts: …", **Threshold T%** opens Settings › Agents and quotas); toolbar with provider segmented (All N / Claude / Codex …), account count + "Updated", search, Import OAuth folder; **live account cards** (provider icon, account label, plan, refresh icon; one row per window: name, "N% left", 6 px meter, "Resets in 2 h 10 min" or "Resets Sat 9:00 AM"; "Updated 9:59 AM"); **session quota cards** for Project / Example data (same rows, Details face, Use session / Preview selection); **Upcoming resets** (7-day lanes with provider icon, day grid, accent now line, focusable pins, reading line); **AI tools on this Mac** as a table (Tool, Status, Turns, Tokens, Cache, Last active; cost and surfaces as the tool's sub-line).
- **Costs / Tokens:** toolbar (24 hours / 7 days / 30 days, All models, All sessions, Bars / Area), **4 KPI tiles**, **By hour / By day** chart beside **By agent** (Costs) or **Activity by hour** (Tokens), **Model breakdown** table with Estimated / Partial tags, then the other side panel, **Model rates** (Costs, own data) and **Session transcripts**. Empty range: the design empty state ("No usage reports in this range", **Show 30 days**).
- **Title-bar chip:** clock icon + the lowest window ("Codex 14%"), saffron at or under the Settings threshold; `aria-label` gives the whole reading. **Popover (340):** "Quota windows · This Mac · local CLIs", one row per account window with meter and reset, "View quotas and resets →". On This Mac, CLIs without a window are left out of the popover.
- **Honest charts:** every number is printed (meters carry "N% left" beside them and `role="meter"` + `aria-valuenow`; bars have a text `aria-label` and tooltip, and with 7 bars the value is printed above each; agent share shows % and amount; heat cells have labels + an "Inspect an hour" picker). Bars are neutral; the current period is brighter and the selected one uses the accent, never colour alone.

### Settings (`ui/settings.js`, new `ui/settings.css`)
A full view (⌘, / Ctrl , and the sidebar gear): 44 px header with **Done**, a left section nav (208 px; 190 at 1040, 180 at 840) and one panel. While Settings is open the sidebar steps aside (the server rail, traffic lights and Windows caption buttons stay).
- **General:** Display name, quick names (You / Operator / Lead / Dev), Language English / ไทย.
- **Appearance** (R2, kept and fitted): theme cards Black (Default) / Graphite / Light, Follow system appearance switch, accent swatches (coral default + 5), Contrast, Density, Message text size, **Reduce motion** switch (the existing `motion` action; locked on when the OS asks).
- **Agents and quotas:** Default tool (provider icons), Install the century-board skill automatically (switch), Low-quota warning 10–30 %, Credential folders (lists the saved folders, **Add folder…**).
- **Cloud relay:** status line (Connected / Relay set up / Relay unreachable / No relay, URL, Space count), Relay URL, access secret, **Save and test**, **Clear relay**.
- **Keyboard:** only shortcuts that exist today (⌘K, ⌘N, ⌘⇧N on the board, ⌘,, ⌘↵, ⌥↑/↓ sidebar rows, M / ⌥←/→ board card, ⌘Z board undo); Ctrl / Alt / Shift on Windows.
- **Advanced:** Restore default settings. **About:** Table mark, "Century", version.

### Shared files (kept small; R8 / R9 run in parallel)
- `ui/app.js` +17: `settings-page` (section nav; also used by the banner's Threshold link), `settings-done`, and `navigate()` remembers `state.settingsReturn`.
- `ui/index.html` +1: `settings.css` link. `ui/visuals.js`, `ui/workbench-actions.js` untouched (its `render()` at ~139 still patches `#page` with `insightsPage(s)` and `#quota-strip` with `quotaStrip(s)`; same exports and signatures).

## INVENTORY checklist (§2.9 Insights, §2.11 Settings, title bar)
| Today | Now | `invoke` / action |
|---|---|---|
| Quota strip (ring chips, "⚠ N low") | Title chip: lowest window, saffron at threshold, count in `aria-label` | `quota-menu` |
| Quota popover ("Quota windows", "View quotas and resets →") | Same, design rows with meters | `quotas.live`, `insights.read`, `insights.local` (data already loaded) |
| Tabs Quotas / Costs / Tokens | Tabs in one Insights view | `nav` |
| Source This Mac / Project data / Example data | Segmented This Mac / Project / Example data | `insight-source` |
| Refresh (local), Export CSV / MD | Refresh, re-scan icon, Export menu (CSV, Markdown; `details[data-expand]` so it stays open across repaints) | `insights.local`, `quotas.live`, `insights.exportFile` |
| Live quotas: Import OAuth folder, Refresh Quota, provider filter, search, account cards, values, countdown, per-account refresh | Toolbar + live cards (same controls) | `quotas.pickDir`, `quotas.live` (`insight-pick-cred-dir`, `insight-refresh-live-quotas`, `insight-refresh-quota-account`, `insight-live-provider`, `insight-live-search`) |
| Low-quota banner + recommended accounts | One-line banner, "Healthy accounts", Threshold link | `settings-page` |
| Local tools panel | AI tools on this Mac table | `insights.local` |
| Session quota cards, flip details, Use session | Cards, Details / Overview face, Use session / Preview selection | `insight-flip`, `insight-use-session`, `insight-example-next` |
| Account map (orbit) | **Retired** (KJ agreed); cards replace it | `insight-quota-view` removed |
| Upcoming resets (7-day lanes, pins) | Same, design lanes | `insight-account`, `insight-reset`, `insight-reset-row` |
| Range, Model, Session filters, total, Bars / Area, bucket select | Toolbar, KPI tiles, chart | `insight-range`, `insight-model`, `insight-session`, `insight-chart`, `insight-bucket`, `insight-clear` |
| Token details (input, output, cached, reasoning) | Tokens KPI tiles (Input + cached share, Output + reasoning) | – |
| Agent share, heatmap, model breakdown | By agent, Activity by hour, Model breakdown | `insight-heat` |
| Model rates form | Model rates (Costs, own data) | `insight-rate-model`, `insight-rate-save`, `insight-rate-remove` (device storage) |
| Import session usage | Session transcripts | `insights.importUsage` (`usage-import-session`) |
| Empty / error copy | Empty state, "No usage reports in this range", Show 30 days | `insight-range` |
| Settings: profile name + presets, language | General | `set-user-name`, `set-user-name-preset`, `set-language` |
| 01 Theme mode, 03 accent / contrast / font size | Appearance (+ Reduce motion) | `set-theme-mode`, `set-accent-color`, `set-contrast-mode`, `set-ui-density`, `reader-size`, `motion` |
| 02 App template | Retired in R2 | – |
| 04 AI team and alerts | Agents and quotas (+ credential folders) | `set-default-provider`, `set-auto-skill`, `set-quota-threshold`, `quotas.pickDir` |
| 05 Cloud relay | Cloud relay | `desktop.teamRelayConfig` (`form[data-form=team-relay-config]`, `clear-relay-config`) |
| Back to Desk, Reset defaults | Done, Advanced › Restore default settings | `settings-done`, `reset-all-settings` |
| Version in the brand bar (moved out in R1) | Settings › About | snapshot `appVersion` |

No `invoke(...)` op was added, removed or changed. No Rust change.

## Kept selectors
`#quota-strip`, `#quota-trigger` (`data-act=quota-menu`, `aria-controls=quota-popover`, `aria-expanded`), `.ix-quota-trigger`, `.ix-trigger-label` (hidden at ≤ 900 by `shell.css`), `#quota-popover .ix-pop`, `.ix-page[data-insight-view]`, `.ix-page-tabs [data-view][aria-current]`, `.ix-source-switch`, `.ix-period-switch`, `.ix-chart-controls`, `.ix-segment[aria-pressed]`, `.ix-bucket`, `.ix-heat-grid .ix-heat-cell`, `.ix-account[data-face]`, `.ix-card-details`, `.ix-lane[data-account]`, `.ix-pin`, `#ix-reset-row-*`, `.ix-rates`, every `data-act` / `data-change` above; Settings: `.settings-studio`, `.ap-theme`, `.ap-swatch[data-id]`, `.ap-seg`, `.ap-switch`, `.st-relay-form`, `[data-form=team-relay-config]`, `#rail-profile [data-view=settings]`, `#appearance`, `html[data-accent-color|data-theme|data-contrast-mode|data-ui-density]`. **No Windows E2E file changed.** `tests/insights.mjs` changed with the orbit retirement (Thor note above).

## Tests (macOS, Node 26, Chrome for Testing)
- `cargo test --locked --manifest-path src-tauri/Cargo.toml`: **89 passed** (81 + 2 + 1 + 5), 0 failed, 5 ignored.
- JS `tests/*.mjs` except team-chat: **12/12** pass, including the new **`tests/insights-settings.mjs`** (every Settings page renders with the nav, Done and its save actions; relay URL and user name escaped; honest relay status; real shortcuts with Ctrl on Windows; no "Reset local cache" without a backend; app.js wiring; Insights header, live cards, meters with numbers, threshold banner, chip and popover, KPI tiles, no invented cache savings, export menu, empty and example states; insights.css / settings.css with 0 hex, 0 rgb, 0 `!important`) and the updated `tests/insights.mjs`.
- Token lint: `insights.css` 0 hex, 0 rgb, 0 `!important`; `settings.css` 0 / 0 / 0.
- Visual matrix: **705 shots, 0 console/page errors** (base `349b524`: 576, also 0). Pixel diff vs a clean base run (`git worktree` of `349b524`, same Chrome): 9 identical, 567 changed, 129 new. Changed = (a) every existing scene only in the title-bar quota chip (with the harness's empty quota data the old chip listed the session names "Jackal Molt"; the new chip reads "Quotas"; at ≤ 1150 the in-line search shifts with it; 362 of these are < 0.3 % of the frame; spot-checked diff images show nothing outside the title bar), and (b) the views this PR rebuilds (`local-insights`, `settings`, `settings-appearance`, `settings-accent-contrast`; the last two now click Appearance in the new nav first). Second run of every R10 scene: **159/159 byte-identical**.
  New scenes (1360 + 840 unless noted, mac-dark / mac-graphite / win-light): `insights-quotas`, `insights-costs`, `insights-tokens` (1360 / 1040 / 840), `insights-costs-month-area`, `insights-bucket`, `insights-export-menu`, `insights-example`, `insights-project`, `insights-card-details`, `insights-empty`, `quota-popover`, `settings-page-{general,appearance}` (1360 / 1040 / 840), `settings-page-{agents,relay,keyboard,advanced,about}`, `settings-done` (Board → Settings → Done → Board, 1360), `settings-keyboard-focus` (1360). The fake backend gained opt-in Insights data (`insights: "local" | "project"`: six local tools, 30 days of usage, five live accounts incl. a low Codex window, an info-only and an empty account, two project session windows); other scenes keep the empty data.

## Compared with the design renders
Read in Black, Graphite and Light against `insights-dark-1360`, `insights-costs-dark-1360`, `insights-tokens-dark-1360`, `insights-empty-dark-1360`, `quota-popover-dark-1360`, `settings-*-1360`: 44 px header with icon, title, divider and topic; source segmented + Refresh / Export at the right; 36 px tabs with the coral underline; Example data strip; saffron low-quota banner with "Threshold 20%"; provider segmented + search + Import OAuth folder; three-up cards with icon, name, plan, refresh icon, "N% left", 6 px jade / saffron / red meters and reset lines; Upcoming resets lanes with day axis; AI tools table; Costs / Tokens toolbar, four KPI tiles, By day chart with the current day brighter, By agent / Activity by hour, Model breakdown with Estimated / Partial tags, Model rates; empty state with Show 30 days; chip "Codex 14%" in saffron and the popover rows; Settings header with Done, section nav with icons, 680 px panel, theme cards with previews and radio, switches, segmented controls, accent dots, relay status line + fields + Save and test / Clear relay, key caps. They match in order, size and spacing. Differences: live cards show the account label the backend reports (an email or file name) rather than "Claude"; Settings › General has no "Open on" row and Cloud relay no invite section (backend gaps below); Keyboard lists only shortcuts that exist (no ⌘1…9, ⌘⇧A, ⌘\\, ⌘., ^`); the chart's KPI deltas appear only when history covers the previous range; crumbs are R3's.

## Backend gaps (left out, not invented)
- **General › Startup "Open on"**: no stored setting or startup hook.
- **Advanced › Reset local cache…** (INVENTORY "New"): needs a backend op to clear the local Space cache and onboarding state.
- **Cloud relay › Invite another device** (one-use code, LAN invite): `desktop.teamRelayInvite` is card-scoped (needs a `taskId`); there is no device / Space-level invite op. Card invites stay in the members dialog.
- **About:** the build branch / channel and an updater are not exposed by the backend; only `appVersion` is shown.
- **Relay "Connected"** means the Spaces list loaded from that URL; Settings does not ping the relay.
- **Live account cards** have no "Use session": live accounts are logins, not sessions. Cards show the account label (e.g. an email) and plan as reported, not a provider display name.
- **Upcoming resets** lanes come from session quota windows as before; live-account reset times are on the cards but not yet on the lanes.
- **Costs:** one total ("Recorded cost" or "Cost including estimates"), not both; "vs previous" only when history covers the previous range (unchanged rule). **Estimated cache savings** shows "—" until model rates exist.

## Deferred
- Thai copy for the new Settings labels is in place; Insights copy stays English as before.
- The old `.settings-studio` / `.st-*` rules in `architectural.css` and old `.ix-*` rules in `architectural.css` / `workspace.css` are now unused or outranked; left in place to avoid conflicts with R8 / R9 (clean-up row later).
- Crumbs for Insights / Settings ("Projects › … › Settings") are R3's; the design shows "This Mac / Insights / Quotas" and "Settings".

## Risks (real-machine check)
1. Settings hides the sidebar via `body[data-screen=settings]`; check the macOS traffic lights and Windows caption buttons with the narrower title lead.
2. WebView2 `select` popups for Model / Session / Message text size use the native list.
