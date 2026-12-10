# PR: ⌘K / Ctrl K search and command palette (`loki/w2-search`)

Design: `century-brand/app-redesign/` COMPONENTS.md "Command palette" (600 w, dialog surface, grouped results, highlighted row, empty "No matches"), "Search box (title bar)" and IA.md §1 ("Search (⌘K) covers projects, tasks, sessions, requests, Spaces, channels, issues and files, plus commands"), §3 keys. Base: `feat/spaces-channels` @ `f8372b2`.

## Before
The title-bar "Search Century" box and Ctrl K opened a dialog that filtered the in-memory snapshot with `includes()`: task titles/goals, session names, project names/paths and open requests. No message text, no Space data, no commands, no scopes, no recent searches, no ranking; Thai only matched as an exact substring of those few fields.

## What

### Backend: `search.query { q, scope, limit, includeSample }` (new `src-tauri/src/store/search.rs`)
- **SQLite FTS5, `trigram` tokenizer** (rusqlite `bundled` already ships FTS5). Any substring of 3+ characters matches, so **Thai without spaces** is searchable (`พรุ่งนี้` inside `ประชุมทีมพรุ่งนี้เวลาสิบโมง`). Terms under 3 characters fall back to a bound, escaped `LIKE`.
- One index (`search_fts(title, body)`) plus `search_docs(kind, ref)` mapping, kept current by **triggers** on `workspaces`, `tasks`, `sessions`, `messages` and the new `search_space_items` (insert / delete / update of the indexed columns only, so card moves and rank changes do not churn the index). Triggers are recreated on every open; a `search_meta.version` bump rebuilds the index from the source tables (first open of an existing board backfills everything).
- **Space data:** joined channels already mirror their messages into `messages`, so channel messages are found with their channel and Space name. Channels, issues, files (name + content, first 100k chars) and board cards come from the relay; `desktop.spaceDetail` now stores what this device last saw (`Store::cache_space_for_search`, one call in `spaces.rs`; items gone from the relay are dropped, unchanged rows are not rewritten). Search works offline over that cache.
- **Injection-safe:** user input never becomes FTS5 syntax. Every term is a double-quoted phrase with quotes doubled; `LIKE` patterns escape `% _ \`. Scope and limit are validated; queries are capped at 200 characters.
- **Ranking:** bm25 (title weight 8, body 1) plus boosts: exact name > name prefix > name contains; projects and channels above tasks/sessions above issues/cards/files above messages. Single-word queries add a **fuzzy** name pass (subsequence: `cntrydsk` finds "Century Desktop").
- Rows carry ids for navigation, project / Space / channel names, author and time for messages, and a plain-text **snippet** around the first hit (never split before a Thai vowel or tone mark). Deleted sessions and the sample project (unless you are in it) are hidden.

### UI: `ui/search-palette.js` + `ui/search-palette.css`
- Opens from the title-bar box (unchanged `data-act="search"`), **⌘K / Ctrl K** (now toggles), 600 px, compact: 44 px input, scope tabs, 32 px rows (44 with a snippet), footer key hints.
- **Scopes:** All / Messages / Tasks / Files / Commands. **Tab / Shift Tab** cycles, `>` jumps to Commands, Backspace on an empty box returns to All.
- **Keyboard first:** typing filters (70 ms debounce, stale responses dropped, last results stay while loading), **↑ ↓** move the highlighted row (`role=combobox` + `aria-activedescendant`, rows are `role=option`), **Enter** opens (ignored during IME composition), **Esc** closes.
- **Groups:** Commands (first only on a strong match) · Projects · Spaces · Channels · Tasks · Sessions · Issues · Board cards · Files · Messages · Requests · Settings.
- **Commands:** New task, New session, New project, Switch to light/dark theme, Open Terminal, Go to Needs you / Home / Board / Sessions / Projects / Insights, Open Settings, Toggle sidebar, plus Sync resources (onboarded Space), Refresh Space, Toggle members (when the Members button is on screen), and every Settings page. Each runs the **existing app action** (`new-task`, `toggle-theme`, `sidebar-terminal`, `needs-you`, `space-sync-resources`, `settings-page`, …), so behaviour is the app's own.
- **Opening results:** tasks/sessions/projects/requests use the old actions (`search-task`, `search-session`, `switch-workspace`, `request` / `input` / `open-session-terminal`); a message opens its task scrolled to the post (`data-at`); channels, issues, board cards and files open the Space on the right channel (files select the file in share-resources).
- **Recent searches** (last 6, `localStorage century-search-recent-v1`, Clear), shown on an empty box with the top commands.
- **Highlight is safe:** `highlight()` finds matches on the raw text and escapes every slice itself; only its own `<mark>` is added. Every data string goes through `esc()`. Tokens only, 0 hex. Thai strings for every new label (scopes, groups, commands, empty/error states, hints).

## INVENTORY checklist
| Today | Now | `invoke` / action |
|---|---|---|
| Search dialog (snapshot `includes()`) | ⌘K palette | `search.query` (new), `search-task`, `search-session`, `switch-workspace`, `request`, `input`, `open-session-terminal` (kept) |
| — | Space channels / issues / files / cards in search | `desktop.spaceDetail` (unchanged reply; now also cached) |
| — | Commands | existing actions only |

No existing `invoke(...)` changed. Kept: `#search-box`, `#results`, `.topbar .search-trigger`, `data-dialog="search"`, `searchRows()` export (used by tests), `tests/windows/*` untouched.

## Tests (macOS, Chrome for Testing)
- `cargo test --locked`: **106 passed**, 0 failed. New `store/tests/search.rs` (7): projects/tasks/sessions/message text with snippet and scopes; **Thai** substring in titles, goals, messages, mixed Thai+English AND, 2-character fallback; **ranking** (exact name > title prefix > body mentions); **injection** (`"`, `" OR ""="`, `title:`, `*`, `^`, `NEAR(`, `'; DROP TABLE`, `%`, `_`, `\` stay literal, never error, never return everything); index follows rename/delete, sample hidden, rebuild after a version bump; Space cache (issues, files incl. Thai content, channels, channel message labels, stale items dropped); fuzzy names and snippet bounds incl. Thai marks.
- `node tests/*.mjs` except team-chat: all pass, incl. `ops-contract` (`search.query` routed) and new **`tests/search-palette.mjs`** (hostile HTML in data and query, Thai highlight, fuzzy, commands availability, scopes/Tab order, grouping and actions, stale vs loading results, recent searches, Thai UI strings, wiring).
- `node tests/e2e-real/run.mjs` (with Chrome UI flows): **38 passed**, new step **"search: a message posted on B is found by ⌘K search on A (English and Thai)"** (author, channel name, snippet; channel found after the detail is cached).
- Visual: new scenes `palette-empty`, `palette-results`, `palette-no-results`, `palette-thai` (Thai UI + Thai query), `palette-commands` at 1360 and 840 in Black, Graphite and Light; full matrix **1194 shots, 0 console errors**. PNGs read in all three themes.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
