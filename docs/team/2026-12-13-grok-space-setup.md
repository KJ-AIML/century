# Space setup in settings + agent proposals (Grok, 2026-12-13)

Round 1 of the Loki handoff (`~/Desktop/century-setup-handoff.md`). Base `origin/main` `690ffc4`.

## What changed

**A. Space settings → Space setup** (above This device). The owner edits Space-wide setup there without the per-device wizard:

- starter files (`docs/`, `rules/`, `share-resources/`)
- chat channels
- pinned brief
- required key names
- starter folders

The editors are the ones in `ui/setup-edit.js` (`spaceSetupSections` / `installSetupEdit`). The wizard still uses them. "Run setup again" stays under This device for folder, tools, key values and the agent.

Existing rules still hold: "Applies to everyone in the Space", confirm when other devices are set up, delete always asks, old relays without `setupEdit` stay read-only.

**B. `century-board setup show|propose`.** The agent never applies a change. `propose` stores a pending request (`setup.propose` / `setup.poll`, same table as `prompt.open`). The owner sees a diff card in the thread and a Needs you item. **Apply for everyone** / **Reject** (ใช้กับทุกคน / ไม่ใช้) run `desktop.spaceSetupApply` / `desktop.spaceSetupReject`. Apply uses the existing ops in order (`desktop.spaceUpdate`, channel create/update/delete, `desktop.spaceFileSave`). If a step fails, it stops and reports which step failed and what already went through.

Invalid JSON is an error for the agent, never a card. `--wait` matches `ask --wait`; otherwise the result is an inbox message with a `century-setup` fence.

Agent instructions (`controller/board.rs` skill, `century-board --help`, native console guide) mention `setup show|propose`.

## New ops and CLI

| Surface | Op / command |
|---|---|
| CLI | `century-board setup show [--space SPACE_ID]` |
| CLI | `century-board setup propose --json JSON \| --stdin [--wait [--timeout S]] [--space SPACE_ID]` |
| Store | `setup.propose`, `setup.poll` (aliases on `prompt.open` source `setup` / `prompt.poll`) |
| Desktop | `desktop.spaceSetupApply {id}` or `{taskId, messageId}` for a remote card |
| Desktop | `desktop.spaceSetupReject {id}` or `{taskId, messageId}` |

No relay change. Apply uses PATCH / channels / files routes that already exist.

## Tests

- `src-tauri/src/setup_propose.rs` (validation + apply-order failure report)
- `store::agent_prompts::tests::a_setup_proposal_posts_a_card_and_does_not_apply_until_answered`
- `tests/setup-proposal.mjs` (card, Needs you, settings reuse)
- `tests/e2e-real/setup-proposal-flows.mjs`
- nav-map start `space-setup`; visual `space-setup`, `space-setup-th`, `setup-proposal-card`, `setup-proposal-card-th`

## Handoff vs code

Trusted the code where they differed: prompt cards already travel as channel posts (`century-request:`), so a remote owner can apply without a new relay route. `setup.propose` is a thin alias on `prompt.open` with `source: "setup"` rather than a second table.

## Verified (opencode, 2026-12-14)

- Names agree everywhere: `desktop.spaceSetupApply` / `desktop.spaceSetupReject` (code, UI, tests, this note). The answered line is localized (ใช้กับทุกคนแล้ว / ไม่ใช้ / ใช้ไม่สำเร็จ) and the Needs you verb is ตรวจสอบ like ask.
- The Space setup shot opens its section, and `space-setup-th` plus both Flat variants are in the visual matrix. The wizard is pixel-identical to `origin/main` for `setup-edit-1..4`, `setup-long-1..4` and the folder/channel confirms (102/102 shots, 3 themes × 2 sizes).
- Gate: `cargo test --locked` 336 passed / 0 failed; 47/47 `tests/*.mjs` (team-chat excluded); `node tests/e2e-real/run.mjs --no-build` 127 passed / 0 failed, including invalid JSON is an error, propose → apply → the other device sees `#design` and `SETUP.md`, and the apply-order failure report.
- Nothing left in round 1. Round 2 is not started.
