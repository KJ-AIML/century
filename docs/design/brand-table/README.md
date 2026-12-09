# Century "Table": first run and style guide

**Contents**
- `onboarding.html`: three screens (1040 × 720), dark by default, light from the system.
- `style.html`: tokens, contrast, type, spacing, components in five states, artwork, motion.
- `STYLE.md`: token table, primitives, "Applying to the app".
- Artwork: `icon.svg`, `icon-16.svg` (the same icon at 16 px), `mark-light.svg`, `mark-dark.svg`, `mark-mono.svg`, `icon-1024.png`.
- `render/`: PNGs of every state (`_*` = scratch).
- `tools/`: `gen.py` writes artwork; `embed.py` syncs tokens, grids, provider icons. `_*`, `variants.html` = scratch.

**States.** Join flags with `-` on `onboarding.html`:
- `1` `2` `3`; `dark` `light`; `still` `at-700` `reduced`
- `cloud` `local` (none = Next disabled)
- `focus[-cloud|local|next|back|skip]`, `hover-…`, `press-…`, `end`

Example: `#2-local-light`.

**Changed from the prototype**
- New crew (owner notes): broad heads, no nub, bodies sitting straight on one continuous cream table top.
- Icon crew about a third larger; table edge to edge, legs cropped.
- One drawing at every size: small sizes are the icon scaled.
- Century's real token names; coral accent; saffron, jade, sky for status.
- Real provider icons and role badges; the mock follows the app's components.
- Light-mode text colours reach 4.5:1.

**Weak points**
- At 16 px the scaled icon is soft; the eyes merge.
- Light-surface saffron deepens to ochre (3:1).
- Screen-3 peeking agents are decoration; drop them if they read as avatars.
