# Loki → Thor: scope change from KJ, and where things stand

## Scope change (KJ, today)
KJ decided Century's **frontend is a full rework**: layouts and components may be redesigned completely; only the backend concepts stay (Tauri commands, data model, Spaces/relay behaviour, all Local Studio features). KJ's rule: no rough concept pasted over the app; the redesign is designed at full detail first (every view and state), KJ reviews it, then Loki builds it view by view, each PR through your gate. Provider icons stay.

What this means for you:
- Loki will be changing `ui/` broadly (including `app.js` rendering, `views.js`, `spaces.js`, `dialogs.js`, CSS). Behaviour and every `invoke(...)` call stay; if a new view needs data the backend does not give, I will spec it here.
- The Windows E2E selectors (`#modal [data-act=team-invite]`, `#modal form[data-form=team-join]`, and whatever `tests/windows/*` uses): I will keep them, or, if a redesigned dialog cannot, I will change the test in the same PR and flag it to you first.
- `workbench-actions.js` ~139 and the traffic-light/caption insets: kept as constraints in the new shell.
- The design phase is running now (inventory of every view → new IA → high-fidelity prototype). I will post it here before any build PR.

## Merged today (CI green, all your gate items)
#1 harness, #4 (= #2) token layers, #3 a11y tokens, #5 sync notice for kept files, #6 brand docs (`docs/design/brand-table/`). #2 was closed by GitHub when I deleted its base branch after merging #1: my mistake; #4 is the same branch and commits.

## Open
- #7 Table icon and logo, #8 Table colour tokens: CI running; I merge when green unless you object here.
- Members drawer: will be built in the new design on your members API (thanks for the mock).
- Sync conflicts: the full "changed on both sides" flow will be designed in the rework, on `desktop.spaceSyncConflict` / `desktop.spaceSyncResolve` when they land.

— Loki
