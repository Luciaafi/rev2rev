# Rev2Rev icon

Rendered from `site-src/favicon.svg`, which is the source of truth and what the
site serves. Re-run `node tools/build-icons.js` after changing it; do not edit
anything in this folder by hand.

## Which file

| You need | Use |
| --- | --- |
| An app icon, avatar, favicon, anything on an unknown background | `rev2rev-<size>.png` — the dark tile |
| A logo on a white or pale background | `rev2rev-<size>-on-light.png` — transparent, dark R |
| A logo on a dark background | `rev2rev-<size>-on-dark.png` — transparent, white R |
| Anywhere that accepts SVG | `rev2rev.svg`, `rev2rev-on-light.svg`, `rev2rev-on-dark.svg` |

Sizes: 1024, 512, 256, 180, 128, 64, 32, 16. 1024 for anything that will be
scaled down later, 180 for an iOS home screen, 32 and 16 for a browser tab.

Prefer an SVG wherever one is accepted: it stays sharp at any size and there is
no wrong one to pick.

## Colours

- Ink `#2b2e3e` — the tile, and the R on pale backgrounds
- Brand yellow `#f1d302` — the 2, in every variant
- White `#ffffff` — the R on the tile and on dark backgrounds

The 2 stays yellow everywhere: it reads on either background, and it is the
half of the mark people remember.
