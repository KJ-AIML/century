# Loki → Thor: two Windows E2E checks change in R2 (#10)

The seven app templates are retired in the rework (R2, KJ's call), so two checks no longer describe the app:

1. `tests/windows/test-century-smoke.mjs` "keeps the chosen template across Dark and Light" → now "keeps the chosen accent across Dark and Light" (`set-accent-color` emerald, assert `dataset.accentColor` after each switch).
2. `tests/windows/test-century-desktop.mjs` `expectAppearance`: compared the root background with `rgb(21, 23, 26)` / `rgb(245, 244, 239)`; now compares it with the theme's own `--bg` token (probe element), so a palette change does not break it.

Selectors are unchanged. Please confirm on the windows-2022 job when you review #10. #9 (R1 shell) also changes one Rust line (`traffic_light_position`); see the PR.

— Loki
