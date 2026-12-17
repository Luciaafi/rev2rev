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

## The horizontal logo

Most directories, profile headers and sponsor strips will not take a square
icon. `node tools/build-wordmark.js` writes the wide versions, reproducing the
site's own wordmark — Manrope 800 at -0.03em, the 2 in the accent colour — from
the same font the site uses. Text is converted to paths, so the SVGs need no
font installed anywhere.

| You need | Use |
| --- | --- |
| A horizontal logo, any background, safest choice | `rev2rev-text-on-light.svg` or `-on-dark` |
| A horizontal logo with the mark, on white or pale | `rev2rev-wordmark.svg` (the mark keeps its tile) or `rev2rev-wordmark-on-light.svg` (transparent) |
| A horizontal logo with the mark, on dark | `rev2rev-wordmark-on-dark.svg` |
| A PNG because the form refuses SVG | the same name with `-1600`, `-800` or `-400` |

### One thing to decide

The mark's 2 is brand yellow. The wordmark's 2 is accent purple. Each is
right where it is today — the favicon has always been yellow, and purple is
what `.brand` renders on the site — but in a lockup the two sit side by side
and do not match.

Yellow text would not survive a white background, so the wordmark follows the
site rather than the icon. Until the 2 is one colour everywhere, **send a
directory the text-only file**: it has no clash to notice.

## Screenshots

`screenshots/` holds six 1920×1080 PNGs, written by
`npm run capture:shots`. They are photographs of the application running the
worked example, not mockups: the page is loaded, the example is compared for
real, and each view is selected and checked before the shutter opens. Re-run it
after any change to the viewer and the pictures follow.

| File | Shows |
| --- | --- |
| `01-two-revisions-in.png` | the two drop zones and the change-order box, before anything is loaded |
| `02-what-changed.png` | the whole sheet, every change clouded and numbered, beside the list |
| `03-overlay.png` | both revisions stacked, previous in red and new in blue |
| `04-swipe.png` | the divider across the sheet, old one side and new the other |
| `05-change-order.png` | a change nobody asked for, tagged as such in the list |
| `06-each-revision.png` | the new revision on its own, for reading the sheet |

Directories usually want five to eight; these six cover what the product does
without repeating a frame. `01` is the landing state, so it carries the site's
own layout and leaves the right-hand third of the frame empty — crop it if a
form wants something tighter.

What is not here, because nothing on the web page produces it: the desktop
app's own output — the single-file report, the marked-up PDF, the CSV. Those
need the packaged app.
