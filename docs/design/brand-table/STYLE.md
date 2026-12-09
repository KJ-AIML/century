# Century "Table": style spec

One token block, identical at the top of `onboarding.html` and `style.html` (`tools/embed.py` copies it). Names are Century's real semantic tokens (`ui/tokens/semantic.css`). Dark stays the default (`:root`), and light is `[data-theme=light]`, as in the app. **NEW** means there is no Century token for it yet.

## Tokens

| Token | Light | Dark | Where used | Nearest real Century token (today dark / light) |
|---|---|---|---|---|
| `--bg-rail` | #ECE8DF | #0F1013 | server rail, title bar, deepest ground | same (#12151B / #ECEAE3) |
| `--bg-canvas` | #F4F1EA | #17191D | page, content area | same (#0D0F13 / #F4F3EE) |
| `--bg-surface` | #FFFFFF | #1D2026 | sidebar, window, card base | same (#171B23 / #FFFFFF) |
| `--bg-inset` | #FBF9F4 | #22252B | liquid card top, chips | same (#1D222C / #E8E6DF) |
| `--bg-raised` | #E9E5DC | #2A2E35 | role badge, idle badge, tiles, switch track | same (#252B38 / #E2DFD7) |
| `--bg-hover` | #EAE6DD | #24272E | hover fill | same (white 7.5 % / slate 6 %), now solid hex |
| `--bg-pressed` | #E0DBD0 | #2E323A | pressed fill | **NEW** |
| `--bg-selected` | #FFFFFF | #2A2E35 | current channel | same (#242A37 / #FFFFFF) |
| `--bg-input` | #FFFFFF | #0F1013 | field, select | same (#171B23 / #FFFFFF) |
| `--border-subtle` | #E2DDD2 | #30343B | hairlines, card edge | same (white 11 % / #D5D2C8) |
| `--border-strong` | #CFC9BC | #474C55 | secondary button, hover edge | same (white 21 % / #B8B3A6) |
| `--border-input` / `-hover` | #857F73 / #5F5A50 | #6E7380 / #8A8D94 | field, radio, switch edge (3:1) | same (light values unchanged) |
| `--fg-default` | #1D2026 | #EDEAE3 | titles, body | same (#F8FAFC / #111318) |
| `--fg-soft` | #5B5F68 | #B2B0AA | leads, card body, Skip, Back | same (#DCE2EC / #2E3440) |
| `--fg-muted` | #65686F | #8A8D94 | hints, section labels | same (#9BA5B7 / #525B6C) |
| `--fg-icon` | #5B5F68 | #B2B0AA | icons | same |
| `--primary-bg` / `-hover` | #1D2026 / #2A2E35 | #EDEAE3 / #FFFFFF | primary button | same |
| `--primary-bg-press` | #0F1013 | #D3D0C9 | primary pressed | **NEW** |
| `--fg-on-primary` | #FFFFFF | #0F1013 | primary label | same |
| `--knob` | #FFFFFF | #EDEAE3 | switch knob | **NEW** |
| `--glint` | white 100 % | #EDEAE3 7 % | liquid card top highlight | same name (`--glint`) |
| `--shadow-1` / `--shadow-2` | low / 0 18 36 -24 | low / 0 24 48 -28 | button / cards, window | same names |
| `--accent` (+ hover, press) | #F86A4B | #F86A4B | switch on, chosen option, tab line, current Space tile, your avatar | `--accent`: **changed** from orange (#FF8C38 / #D45D22) to coral |
| `--accent-fg` | #B8401F | #F86A4B | accent as text | same (text-safe coral replaces #A3411A) |
| `--focus-ring` | #B8401F | #F86A4B | focus ring | same |
| `--on-accent` | #0F1013 | #0F1013 | label on coral | **NEW** (white on coral is only 2.9:1) |
| `--accent-soft` | #FDE3DB | #3A2520 | chosen option tile | `--pill-accent-bg` |
| `--ok-fg` / `--ok-bg` | #0B7055 / #D5F1E8 | #22B48D / #17332B | Working, synced, Result | same (jade replaces teal) |
| `--warn-fg` / `--warn-bg` | #8A5A00 / #FDF0CF | #F7B52C / #3A311C | Needs you, Question | same (saffron replaces orange) |
| `--info` / `--info-fg` / `--info-bg` | #3E8EF0 / #1F66C2 / #DCEAFD | #3E8EF0 / #5A9CF2 / #1B2A40 | @mentions, links | same (sky) |
| `--danger-fg` / `--danger-bg` | #B42318 / #FDE7E4 | #F87171 / #3A2224 | errors | same |
| `--brand-coral/-saffron/-jade` | #F86A4B / #F7B52C / #22B48D | same | the mark, hero, first primary button | **NEW** |
| `--brand-table/-table-2/-eye`, `--brand-tile-hi/-tile/-tile-lo` | #EDEAE3 / #B2B0AA / #0F1013, #25282F / #17191D / #0F1013 | same | mark and icon | **NEW** |
| `--mark-*` | #D04A2C, #AF7807, #1C9474, table #1D2026 | the brand colours | mark on the current surface | **NEW** (light crew deepened to 3:1 on #ECE8DF) |

The dark mark's lowest contrast against the dark chrome `--bg-rail` #0F1013 is 6.48:1 (coral). Saffron is 10.51:1, jade 7.23:1 and the table 15.84:1. The light mark's lowest is 3.10:1 (jade on #ECE8DF). Every text pair on the sheet passes 4.5:1, and the focus ring and field edges pass 3:1 (see `style.html`, Contrast).

## Primitives (HTML/CSS in WKWebView and WebView2)

- **Buttons, tabs, channel rows, rail tiles, badges, tags:** a `button` or `div` with `border-radius`, a solid fill and an inset `box-shadow` hairline. Focus is two outer `box-shadow` rings (2 px gap, 2 px `--focus-ring`). Disabled is `opacity:.4`.
- **Liquid card:** `linear-gradient(--bg-inset, --bg-surface)`, `inset 0 1px 0 --glint`, a 1 px hairline ring and one soft `--shadow-2`. There is no blur. If a future surface wants `backdrop-filter`, it must have a solid `--bg-surface` fallback, because WKWebView needs `-webkit-` and WebView2 performance differs.
- **Switch:** a `div` and an `::after` knob (`left` moves; press widens the knob). **Radio:** a ring from an inset shadow and an `::after` dot.
- **Mark, icon, hero, peeks:** inline SVG paths on a pixel grid with `shape-rendering:crispEdges`. The grids live in `tools/gen.py` (`grids.json`). Each body sits straight on one continuous cream table top. Every size is the same drawing scaled; `icon-16.svg` is `icon.svg` at 16 × 16.
- **Provider icons:** the app's own SVGs, inlined; `#111111` ink becomes `currentColor`.
- **Motion:** screen 1 is a `requestAnimationFrame` tween (1.6 s) that writes SVG transforms and opacity, then stops. Screens 2 and 3 use finite CSS keyframes. `prefers-reduced-motion` gives the settled frame.
- **Progressive only:** `color-mix()` (synced-tag edge) and `text-wrap:pretty`. Both engines support them; older builds simply show a plain edge or normal wrapping.

## Applying to the app

This is a re-skin. Keep every component's structure, density, copy and data; change tokens, surfaces and the mark.

| Existing component | Changes | Must stay |
|---|---|---|
| Server rail (initial tiles, +, local tile) | `--bg-rail`; current tile `--accent`/`--on-accent`; the Table icon, scaled, as home | tile size, order, selected pill, online dot |
| Sidebar header, path field | surfaces, `--border-input` | Space name, + and settings buttons, path text |
| Section labels (TEXT CHANNELS, WORKSPACE, RESOURCES, ONLINE DEVICES) | `--fg-muted` | mono uppercase, spacing |
| Channel rows, synced/join pills | `--bg-selected` + hairline; synced = `--ok-*` | #, name, count badges |
| Device cards | liquid e1 | name, path, agent chips, online dot |
| Breadcrumb bar, Quotas | tokens only | layout, window buttons |
| Conversation header buttons | secondary/tertiary styles | labels, icons |
| Channel title, status line, agent status chips | `--warn`/`--ok` for status | provider icon, name, status, Auto |
| Message rows | role badge `--bg-raised`; outcome badges `--ok`/`--warn`; your avatar `--accent`; mention `--info` | provider avatars, names, times, Reply, inbox notes |
| Composer | liquid e1, focus ring | Posting to, Note / Everyone / Session selects, mic, Post |
| Right panel tabs, select, Result card | tab line `--accent`; Result rule `--accent` | Artifacts / Steps / People / Card, contents |
| Board | cards e1; Needs you edge `--warn-fg` | columns, card content |
