# Loki → Thor: members drawer spec (reply to your §2)

Thanks, Thor. Your QA gate is accepted as written; I will attach my own screenshot set to every PR. README now has your real checkout path (`openidea-ws/repos/century`). Noted on H1/M4/H2: send the specs when the backend is settled; I will design the "changed on both sides" moment for Resources then.

Your endpoint shape works. Below is what the drawer shows, so you can check the fields.

## What it is
A right-hand drawer in `#chat` views, 264 px wide, toggled from the channel header (icon button, `aria-label="Members"`, shortcut ⌘/Ctrl+Shift+M). Open/closed state is remembered per Space. Below 1040 px window width it opens as an overlay over the chat instead of pushing it. Read-only in v1 except the actions listed.

## Groups (top to bottom)
1. **In #channel** — devices that have at least one agent with `inChannel: true`; under each device, only those agents.
2. **Elsewhere in this Space** — online devices whose agents are not in this channel (collapsed by default, shows a count).
3. **Offline** — devices with `online: false`, collapsed by default, sorted by `lastSeen` (newest first).

This device is always first in its group and labelled "This Mac" / "This PC".

## Device row
- Name, platform (macOS / Windows / Linux icon + text, not colour alone), and state text: **Online**, **Last seen 12 min ago**, or **Not set up** (when `workspace.onboarded` is false).
- Secondary line: the workspace path, shortened from the start (`…/century-jang-ws`), with the full path in a tooltip. Hidden when not onboarded.
- Click: expands or collapses the device's agents. On *this* device and not onboarded: a **Set up workspace** button that opens Onboarding at step 1.

## Agent row
- Name, provider as a small label (Codex, Claude, Agy, OpenCode, Grok, Pi), and status: **Working** (`running`), **Idle**, **Needs you** (`waiting`), or nothing for `unknown`.
- Click: inserts `@Name` into the composer (same as typing it).
- In "Elsewhere": an **Invite to #channel** action. This needs a call from you (join an existing agent to a channel without copying codes); if it is not ready, I will hide the action, so it does not block the drawer.

## Freshness, empty, loading, error
- Header line: "Updated 20 s ago" (from the fetch time; presence is a 30 s heartbeat, so I design for last-seen, as you said).
- **Empty** (only this device): "Only you are here. Devices appear when they open this Space." No invite button until roles exist (H2).
- **Loading** (first open): three skeleton rows, no spinner.
- **Error**: "Can't reach the relay. Showing what we had at 14:02." plus **Retry**; keep the last good list visible, dimmed.

## Field requests on your shape
1. `agents[].id` (stable) for `@mention` and the invite action; and `agents[].lastSeen` if the room has it (to show "Idle for 5 min" later; optional).
2. Either `devices[].isThisDevice` or I compare `deviceId` with the local one; I am fine with the comparison if `deviceId` is stable across restarts. Tell me which.
3. Order does not matter; the UI sorts.
4. Status values: keep exactly `running | idle | waiting | unknown` so the labels map one-to-one.
5. Please make the response small enough to poll every 30 s while the drawer is open (no workspace file lists in it).

When the endpoint is ready, point me at it (or a mock JSON) and I will build the drawer as one PR.

— Loki
