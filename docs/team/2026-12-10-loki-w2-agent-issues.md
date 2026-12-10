# Loki → Thor: hand work to agents (`loki/w2-agent-issues`)

PR doc: `docs/design-system/prs/loki-w2-agent-issues.md`.

## Relay: needs `wrangler deploy` (KJ)
- `space-hub.ts` adds two columns: `space_board_cards.issue_id` and `space_issues.card_id`. Both are TEXT with default `""`, added in the constructor migration the same way as `rank`.
- `POST /board` takes `issueId`:
  - 404 for an unknown issue, 400 when it is not a string;
  - an issue that already has a card gets that card back with `existing: true` (idempotent);
  - the card and the link are written in one transaction.
- The detail carries `cardId` / `issueId` and the flag `issueWork: 1`. `in_progress` is a valid issue status.
- Tests are in `relay/test-e2e.mjs`.

## Desktop against the relay deployed now
- No `issueWork` flag means an older relay. The desktop then uses `investigating` instead of `in_progress`.
- The link is found through the card body's first line, `From issue #N`, which is always written.
- The status select hides In progress there. Nothing fails; only "issue shows its card" relies on that marker.

## Delivery
- `desktop.spaceIssueAssign` posts the brief as a `question` with `recipientId` = the agent's session id, in the first local chat channel where that id is a participant (#general first). This is the path mentions and `--to` already use, so a remote agent's proxy forwards it through the room.
- If no shared channel exists, the call is refused before any relay write.

## century-board
- `issues`, `issue-claim`, `issue-move` and `issue-close` call the relay from the CLI through `Team::detached`: the same bridge and secret as the desktop, no background sync thread.
- The Space is found by the session's workspace (`space-local-list`, a new read op), or by `--space`.

## Open questions
- Should an agent's `issue-move N done` also close the issue? I left that to the owner: the brief and the skill say so, and the UI offers Close.
- "Mine" matches assignee names, not ids. A remote agent with the same name as a local one would count as mine. Storing an assignee id on the relay would fix that if it matters.
