# Editable Space setup (Loki, 2026-12-11)

KJ: "I can't choose anything, I can only press Continue." The "Set up <Space> on this Mac" wizard
now lets you add, edit and delete everything in it. Every section carries a label saying where it
applies: **Applies to everyone in the Space** (saved to the relay at once, every device sees it) or
**Only this Mac / Only this PC** (applied by "Make folder and join", or kept in this device's store).

## What is editable where

| Step | Section | Scope | What you can do | Ops |
|---|---|---|---|---|
| 1 | Folder location | This device | default / custom base, folder name (unchanged) | `desktop.spaceOnboard` |
| 1 | Starter layout | Space | add, rename (extra folders), remove folders | `desktop.spaceUpdate {folders}` |
| 1 | Starter files | Space | edit inline (Markdown Edit / Preview, JSON checked), new file, delete file | `desktop.spaceFileSave`, `desktop.spaceFileDelete` |
| 2 | Space channels | Space | add, rename, edit topic, delete, move up / down | `desktop.spaceCreateChannel`, `desktop.spaceChannelUpdate / Delete / Order` (#29) |
| 2 | Channels this device's agent joins | This device | tick which chat channels to join | `desktop.spaceOnboard {channelIds}` |
| 2 | Pinned Space brief | Space | edit and save | `desktop.spaceUpdate {pinnedBrief}` |
| 3 | Tools | This device | Re-check (unchanged), plain words per tool | `desktop.spaceCheckTools` |
| 3 | Keys this Space needs | Space | add, edit (name, description, required), remove; names only | `desktop.spaceUpdate {requiredKeys}` |
| 3 | Values on this device | This device | set, replace, delete; "N keys missing" | `desktop.spaceSecretSet / Delete / List` |
| 4 | Agent | This device | tool, name (default now `Codex-Mac` / `Codex-PC`), template, role, persona (#44) | `desktop.spaceOnboard`, `agent.profile.set` |

Create a Space (Welcome card and the dialog): pick **Dev team** (#general #dev #reviews),
**Product** (#general #roadmap #feedback) or **Blank** (one channel you name), then rename, add
(up to 10) or remove channels before creating. #task-board, #issues and #share-resources are
always made.

## Decisions

- **Space-wide edits save at once**, device choices apply on "Make folder and join". On a device
  joining a Space another device already uses (`devices` in the detail has another name), every
  Space-wide edit first shows "... This changes it for everyone in the Space." with Cancel /
  Change for everyone. Deleting a channel or a file and removing a synced folder always ask.
- **Synced folders** (docs/, rules/, share-resources/) keep their names: every device and the relay
  match them. They can be removed, with a warning: devices set up afterwards skip that folder's
  Space files (the files stay in the Space). repos/ is optional; extra folders are plain folders
  each device makes.
- **No channel is forced.** A Space keeps at least one chat channel (the relay refuses deleting the
  last one; the wizard disables it with the reason). The pinned brief goes to #general when this
  device joins it, else to the first channel it joins (`space_setup::brief_channel`).
- **Required keys are names only** (`blueprint.credentials`, `{key, scope, required}`).
  CENTURY_RELAY_SECRET stays first and is not editable. A value never reaches the relay; typed but
  unsaved values are saved locally with the join.
- **Deleting a file** removes it from the Space; this device's copy goes too unless it was changed
  here since the last sync ("kept"); other devices keep theirs (a sync never deletes on a device).
- **Older relays** (no `setupEdit` in the detail): the layout applies to this device only, the brief
  and keys are read-only, file delete says to update the relay; channel rename / order / delete
  need `channelManage`. A create on a relay without `templateChannels` is brought to the template
  (create the template's channels, then delete the defaults it did not ask for).

## Relay (needs a deploy; not deployed)

- `POST /v1/spaces {channels}`: 1 to 10 chat channels, no twins, not a work-room name; answers
  `templateChannels: 1`. SETUP.md names the first chat channel instead of #general.
- `PATCH /v1/spaces/:id` also takes `pinnedBrief`, `requiredKeys`, `folders` (`relay/src/setup.ts`).
- `DELETE /v1/spaces/:id/files {relPath}`.
- Space detail flag `setupEdit: 1`. SPACE_TOOL_KEY's default description is in plain words.

## UX user 3 findings folded in (PR #47)

Starter file tabs wrap long names (share-resources/space-manifest.json); plain EN/TH help for
worktree (step 4), SPACE_TOOL_KEY, the pinned brief and missing tools (cargo "builds Rust code");
the Welcome title says "Pick a Space" / "Create your first Space" once the relay is connected; the
default agent name is tool + device ("Codex-Mac"), still editable and unique.

## Click path (designed; the blind driver run was skipped at KJ's request to save usage)

1. Rail `+` -> Create a Space: name "Blank Crew", Start from **Blank**, type `onboarding`,
   Add a channel, type `news`, Create Space & Onboard.
2. Step 1: Starter files tab `rules/AGENTS.md`, edit, Save to Space; Add folder `design`.
3. Continue -> Step 2: channels show #onboarding #news; edit the brief, Save brief.
4. Continue -> Step 3: Keys this Space needs: `OPENAI_API_KEY`, Add key; Values on this Mac shows
   "1 key missing"; type the value, Save.
5. Continue -> Step 4: Template "Dev reviewer" fills role and persona; Make folder and join.
6. Second device: Space -> Set up on this device: sees #onboarding #news, the edited AGENTS.md,
   "1 key missing" in step 3; Save the value; any Space-wide edit asks "Change for everyone".

Covered by `tests/editable-setup.mjs`, `tests/e2e-real/editable-setup-flows.mjs` (A creates from
Blank with #onboarding + #news, edits AGENTS.md, adds a key; B sees them and "1 key missing", adds
it; both agents @mention across), nav-map starts `setup-step-1..4` and `space-create-template`, and
the visual scenes `setup-edit-*` / `setup-create-*` (EN and TH).

Windows E2E: no `tests/windows/*` file uses the onboarding wizard selectors; nothing to update.
