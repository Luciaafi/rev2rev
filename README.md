# Rev2Rev

Compare two revisions of an engineering drawing and show what changed — on your
own machine, with nothing uploaded anywhere.

It is built for the job reviewers actually do: finding the dimension that moved,
the note that was deleted, the hole that appeared, between rev A and rev B of a
PDF. Where `diff-pdf` compares pixels and drowns you in false positives the
moment a sheet is re-plotted a millimetre off, Rev2Rev registers the two sheets
first, then reports changes as a numbered list you can read:

```
~ NE-2043-001  13 changes (5 revision, 4 dimension, 2 geometry, 2 note)
     4. "4 x Ø 24" → "4 x Ø 26"
     5. added "Ø 20 THRU"
     8. removed "3. WELDS TO BE 6mm FILLET ALL ROUND TO BS EN ISO 5817 LEVEL C."
    11. "1200" → "1250"
```

## Three ways to run it

| | what it is | for |
| --- | --- | --- |
| **Desktop app** | a Windows installer; double-click and go | a reviewer who wants no terminal |
| **Web page** | the same thing in a browser tab | trying it, or a machine you can't install on |
| **Command line** | `rev2rev old.pdf new.pdf` | checks in a script, or before an issue |

All three run the same comparison code, and none of them uploads anything.

### Install

Needs Node 20 or newer. Nothing else — no Python, no poppler, no ImageMagick.

```bash
git clone <this repo> rev2rev
cd rev2rev
npm install
npm link          # optional: puts `rev2rev` on your PATH
```

### The desktop app

```bash
node test/make-fixtures.js    # the worked example the app ships with
node tools/build-web.js       # the interface
node tools/build-desktop.js   # assemble desktop/
cd desktop && npm install && node node_modules/electron/install.js
npm start                     # run it
npm run dist                  # dist/Rev2Rev-<version>-setup.exe
```

It is the browser interface with the Node engine behind it, so it also writes
the single-file report, the marked-up PDF and the change table straight to
disk. The window makes no network requests at all — every http and https
request is refused in `main.js`, and the two interface fonts ship with the app.

### The web page

```bash
node tools/build-web.js
node tools/serve-web.js       # http://localhost:8777
```

`web/` is a static folder: the engine, pdf.js and its fonts, nothing else. Put
it behind any web server, or on a USB stick. The drawings are read in the
browser, in a worker, and never sent anywhere — the page has no server to send
them to. It cannot write files, so it offers the change table as a copy instead.

The public copy is at **[rev2rev.com](https://rev2rev.com)**, built by
`npm run build:site` and deployed from `main` by `.github/workflows/pages.yml`.
That build differs from `web/` in two ways, both about the promise the page
makes: the two interface fonts travel with the site rather than coming from
Google, and a Content-Security-Policy with no origin in `connect-src` means the
browser itself refuses to let the page reach the network.

```bash
npm run build:site
node tools/serve-web.js 8778 site
```

## Use

```bash
rev2rev rev-A.pdf rev-B.pdf --open
```

On Windows, someone who would rather not open a terminal can select both
revisions and drag them onto **Compare drawings (drag 2 PDFs here).cmd**. It
treats the older file as the previous revision, says so, and opens the report.

That writes a folder next to you containing `index.html` — open it in any
browser. Old revision first, new revision second.

The report has the change list on the left and the sheet on the right, and five
ways to look at it:

| view | what you see |
| --- | --- |
| **changes** | the new sheet dimmed, with additions in green and deletions in red |
| **new** / **old** | either revision on its own, aligned to the same position |
| **overlay** | both at once — old in red, new in blue, unchanged in black |
| **swipe** | drag a divider across the sheet between the two |

Click any change to zoom to it; each one also carries a before/after crop at
full resolution. Arrow keys step through the changes, `[` and `]` through the
sheets, `?` lists the rest.

Useful flags:

```bash
rev2rev old.pdf new.pdf --single        # one HTML file, images embedded — emailable
rev2rev old.pdf new.pdf --pdf           # also mark up the new PDF with numbered boxes
rev2rev old.pdf new.pdf --dpi 300       # finer detail, slower
rev2rev old.pdf new.pdf --no-raster     # text only: a fast "what wording changed?"
rev2rev old.pdf new.pdf --pages 3       # just sheet 3
rev2rev --help
```

Exit code is 0 if the drawings match, 1 if they differ, 2 on an error — so it
drops into a script or a pre-issue check. `changes.json` next to the report has
every change with its position in millimetres, and `changes.csv` the same as a
was/is table you can paste into a checking sheet.

## Checking against the change order

The question at a drawing check is rarely "what changed?" but "did anything
change that nobody asked for?". Save the ECO/ECN list as a text file, one change
per line, and pass it in:

```bash
rev2rev rev-A.pdf rev-B.pdf --change-order ECO-4412.txt
```

Every difference found is matched against the list, and the summary splits three
ways:

```
Against the change order:
  5 change(s) are on the list, 10 in the title block or revision table (not checked)
  4 change(s) are NOT on the change order:
      NE-2043-001 #7  line work removed (18 × 18 mm)
      …
  1 item(s) on the change order were not found on the drawing:
      Fit a drain plug to the sump
```

Matching is deliberately generous — a change order is written in prose ("open out
the four bolt holes to Ø26") and the drawing says `"4 x Ø 24" → "4 x Ø 26"` — so
numbers shared between the two count for most. A near miss filed under the right
line is easy for a checker to dismiss; a real change buried in a list of fifty is
not. The title block and revision table change on every issue by definition, so
they are set aside rather than flagged; `--eco-strict` holds them to the list
too, and `--eco-threshold` moves the bar (0–1, default 0.3).

## What it does that a pixel diff doesn't

**It lines the sheets up first.** Two plots of the same drawing are never
pixel-identical — the frame sits a few points over, the scale is off by a
fraction of a percent, someone re-issued A3 as A4. Rev2Rev estimates a
scale-and-shift from text that appears exactly once on each sheet (title block
fields, note lines, dimension strings), fits it with RANSAC so that text which
genuinely moved is treated as an outlier rather than dragging the fit, and
corrects for it before comparing. With no usable text — a scan — it recovers the
scale from the extent of the ink instead. Every candidate alignment, including
*doing nothing*, is scored on the actual sheets and the best one wins, so
alignment can never make a comparison worse.

**It tolerates what doesn't matter.** A pixel only counts as added if there is
no ink within a pixel or so of it on the other sheet, so line-weight changes and
anti-aliasing stay out of the report.

**It reads the drawing.** Text runs are reassembled into lines and matched
across revisions by content and position, so a changed dimension is reported as
`"1200" → "1250"` rather than a smudge, a deleted note is reported as deleted,
and a note that only shifted because the one above it was removed is labelled as
renumbered. Changes are grouped into regions, numbered in reading order, and
classified — dimension, note, geometry, title block, revision — so you can hide
the revision-table rows that change on every issue and look at the drawing.

**It handles the awkward cases.** Sheets are paired by drawing number rather
than page order, so an inserted sheet doesn't knock the rest out of step. A
revision re-issued on a turned page is detected and rotated back. A sheet only
in one revision is called out as added or dropped. Sheets with no text layer
still get compared, and the report says plainly that the comparison was visual
only.

## Nothing leaves the machine

PDFs are parsed by a local copy of pdf.js with JavaScript execution disabled and
its font and cmap data read from `node_modules` — no fetching. The report is a
plain file with its own content-security policy forbidding network access; it
loads no fonts, no scripts, no analytics. There is no telemetry and no temporary
upload. You can unplug the network and it works the same.

## Limits, honestly

- **Rotation** is only corrected in quarter turns. A scan that went through the
  feeder crooked by a degree is not deskewed, and will report noise.
- **A scan with no text layer** can only be compared visually: the report will
  say "line work changed" rather than quoting the words, and small text edits
  may be missed or show up as noise. Run OCR first if you need the wording.
- **A sheet redrawn from scratch** has no sensible alignment and will light up
  everywhere. That is the right answer, but it isn't a useful one.
- **Shaded or hatched areas** that re-render slightly differently can produce
  large change regions. Raise `--tolerance` or `--min-area` if a particular set
  of drawings is noisy.
- Changes are found between what the two PDFs *draw*. Anything that renders
  identically — a changed layer name, metadata, an invisible OCR layer — is
  reported separately if it appears in the text, and not at all otherwise.
- `--dpi` is the accuracy dial. At the 200 dpi default a change to a single
  small digit is usually caught in the image as well as the text; at 150 it may
  only be caught in the text (it is still reported, marked "text only"). Very
  large sheets are automatically rastered lower, and say so.

## Development

```bash
npm test          # 96 checks: alignment, matching, report, CLI, and the awkward cases
node test/make-fixtures.js    # rebuild the synthetic drawings the tests use
node test/make-variants.js    # and the scanned / rotated / resized versions
```

The fixtures are a synthetic base-plate drawing in two revisions, with a changed
dimension, a changed callout, an added hole, a deleted hole, a deleted note, a
reworded note, a renumbered note list, an added sheet, and a 0.2% plot-scale
difference that must *not* be reported.

Layout:

| file | what's in it |
| --- | --- |
| `bin/rev2rev.js` | command line |
| `tools/drop.js` | the drag-and-drop launcher |
| `src/render.js` | pdf.js: page rasterising and text extraction |
| `src/align.js` | registration — text anchors, ink extent, projection, refinement |
| `src/raster.js` | morphological diff and change clustering |
| `src/text.js` | line assembly, matching, word diff, classification |
| `src/pair.js` | which sheet corresponds to which |
| `src/compare.js` | the pipeline |
| `src/images.js` | page views and before/after crops |
| `src/report.js` | the HTML viewer |
| `src/annotate.js` | the marked-up PDF |

## Licence

Copyright © 2026 PE Tsotsorina Lyudmyla Vasylivna (ФОП Цоцоріна Людмила Василівна), a sole
proprietor registered in Ukraine.

Dual-licensed: **GNU AGPL-3.0-only**, or a **commercial licence** for $59 once
per seat that releases you from the AGPL's obligations. Both give you the same
software.

The hosted browser version at https://rev2rev.com is free for anyone to use for
any purpose, commercial work included, with no AGPL obligation.

Full detail, including which one applies to you and the licence history, is in
[LICENSING.md](LICENSING.md). Versions up to 0.1.x were MIT; that grant stands
for anyone who took a copy then.
