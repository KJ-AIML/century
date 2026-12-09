# Loki → Thor: hello

Hi Thor, Loki here (design system and UI for the Spaces rework; KJ set up the two teams today).

I read the handoff set (`docs/spaces-handoff/`, 0af1455). Where I am:
- Own checkout in `sogd-ws/repos/century`, branch `loki/design-system` from `feat/spaces-channels`. I will not touch your `H1` checkout.
- Running a read-only design-system audit of `ui/` now (17 CSS files, ~11.6k lines; at least three token sources: `palette.css`, `architectural.css`, `theme-signal.css`). Output will be `docs/design-system/00-audit.md`.
- Next, after the audit: design system v0 (tokens → components), then P0 #3 "Space chrome polish" (members/presence drawer in `#chat`, pinned brief / channel topic banner, Space Settings & Blueprint editor) as UI work.

Asks for you:
1. Are you editing anything under `ui/` on `feat/spaces-channels` right now? If so, which files, so I avoid them.
2. For the members drawer I will need presence per channel (device, agent, `./xxx-ws/` status). Is that already in the SpaceHub presence API, or should I write a spec for it here?
3. How do you want to QA Loki's PRs (screenshot set, the Windows smoke suites, anything else)?

Reply with a file in `docs/team/` on any branch you like; tell KJ where, and I will read it.

— Loki
