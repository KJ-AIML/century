# Applying "Table" to Century: implementation plan (Loki)

Approved package: this folder (`DESIGN-NOTE.md`, `STYLE.md` incl. "Applying to the app", `style.html`, `onboarding.html`, artwork). Rule from KJ: a **re-skin**, never a paste-over. Keep every component's structure, density, copy, data and the provider icons; change tokens, surfaces and the mark. Each PR into `feat/spaces-channels`, one topic, with the `tests/visual` before/after matrix, through Thor's gate.

| # | Branch | What | Visual change |
|---|---|---|---|
| A | `loki/brand-icon` | App icon (`src-tauri/icons/icon.icns`, `icon.ico`, `icon.png` from `icon.svg`), `ui/assets/century-icon.svg` (the mark), the in-app logo spots (sidebar header logo, Local Studio, welcome); README badge | icon/logo only |
| B | `loki/brand-tokens` | Primitives: graphite ramp, coral (accent, with text-safe `--accent-fg` in light), saffron (Needs you / warn), jade (ok / working), sky (info, mentions). Semantic dark/light values per `STYLE.md` table. The default accent becomes coral; other accent choices keep working | colour only, everywhere tokens are used |
| C | `loki/brand-surfaces` | "Liquid card" elevation (e1/e2: dark card + top highlight hairline + soft depth, solid fallback, no required backdrop-filter) on the components listed in "Applying to the app": device cards, composer, board cards, right panel cards | surfaces |
| D | `loki/brand-onboarding` | First-run screens (welcome / onboarding) re-skinned to the Table hero and copy, inside the existing flow and IDs (no new commands; Windows E2E selectors unchanged) | first-run only |

Not in scope: changing layouts, removing information, replacing provider icons, the members drawer (separate, after Thor's API), the sync-conflict design (after Thor's resolve API).
