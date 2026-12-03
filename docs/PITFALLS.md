# Pitfalls (Lore Foundry)

Every entry: symptom → measured cause → rule → check. Keep it short; this file
exists so the same mistake is not paid for twice.

## Host markup: a card-panel button that silently deleted its own header

**Symptom** — after injecting the *Open in Lore Foundry* button into
`public/index.html`, the selected-character header vanished and the right panel's
`<div>` nesting was unbalanced (a stray `</div>` appeared before `#result_info`).

**Cause** — the patch replaced the range from `<div id="rm_button_selected_ch">`
up to the first `</div>` after the `<h2>` — which was the *wrapper's* closing tag,
so the header's own markup was consumed. The injection looked plausible in
isolation and only the surrounding context revealed the loss.

**Rule** — when inserting markup into host HTML, replace an exact, fully-quoted
range (open tag → its own matching close tag). Never anchor an insertion on "the
next `</div>`".

**Check** — after any host markup edit, re-read ~20 lines around the change and
verify that tag nesting still balances; boot the dev copy and confirm the panel
re-renders.

## Character cards: never write through `/api/characters/edit`

**Symptom** — a card write that looked successful came back with most fields
empty.

**Cause** — `POST /api/characters/edit` rebuilds the card from the flat body
fields it receives; anything not sent is written as blank.

**Rule** — write cards with `POST /api/characters/merge-attributes` (minimal
patch), and only for the fields that changed. New cards: `create` →
`edit-avatar` → `merge-attributes`. Always verify by decoding the stored PNG
(or re-reading the card), not by trusting the response.

## Header chrome: two writers for one label

**Symptom** — in Character mode the target pill kept showing the lorebook name
after switching modes.

**Cause** — three modules wrote `#lf_book_pill_name` (`studio.js`, `drafts.js`,
`wizard.js`); the last render won.

**Rule** — exactly one module owns a DOM node. Other modules request a refresh
with a `CustomEvent` on `#lf_studio_root` (`lf-pill-refresh`), and the owner
re-renders. Events used for refreshes must not be the same events their handler
dispatches, or they loop.

## Editing source files: CRLF + stripped indentation

**Symptom** — multi-line patch anchors stopped matching after the first edit,
and a patched block lost its indentation.

**Cause** — the checkout uses `core.autocrlf=true` on Windows, so files on disk
carry `\r\n`; anchors written with `\n` never match, and line-based splices that
reuse a trimmed anchor drop the original indentation.

**Rule** — normalize the target file to LF before line-array edits, and re-use
the exact leading whitespace of the line being replaced (or splice by index, not
by hand-typed anchor).

## Card drafts are device-local

**Symptom** — a card draft appeared to vanish on another device.

**Cause** — drafts live in `localStorage` (`lorebook-forge:card-drafts:v1`), not
in synced `extension_settings`.

**Rule** — say so in the UI; the card file is the source of truth, the draft is
a work area. Never claim a draft is backed up.

## Card sheet: a sticky footer inside the scroll container eats the fields

**Symptom** — with the sheet scrolled, the *Create card* bar floated over the
`Tags` field and its hint text showed through the inputs (worse on a 1.25×
display, where the translucent bar read as double-printed text).

**Cause** — `.lf-card-footer` was `position: sticky; bottom: 0` and a child of
`.lf-card-body` (the element that scrolls). A sticky footer inside the scroller
always overlays the last rows; measured at an 800 px CSS viewport the scroll box
was ~53 px shorter than its padding box, so `footer.top (689) < tags.top (731)`.

**Rule** — a pinned action bar is a *sibling* of the scroll box, never a child:
pane = column of [header, body(flex:1, overflow:auto), footer(flex-shrink:0)].
Column heights that depend on the chrome above (the field index) must be fitted
in JS after render — a viewport `calc()` drifts as the validation list grows.

**Check** — in the card pane at 640 px height with the sheet scrolled to the
bottom, `lastField.bottom <= footer.top` and `body.bottom === footer.top`.

## Header popovers anchored to the pill get clipped at the pane edge

**Symptom** — the target picker opened *under* the center pane, covering the
sheet, and its list was cut off by the pane's `overflow: hidden`.

**Cause** — the menu was absolutely positioned inside the header pill, i.e. in a
clipping ancestor.

**Rule** — portalled menus (`#lf_portal` / body-level) positioned from
`getBoundingClientRect()`, clamped to the viewport on both axes, and re-anchored
on `resize`/`scroll` (close when the trigger scrolls out).

**Check** — open the pill menu at a 1280×640 viewport: `menu.top >= 0`,
`menu.bottom <= innerHeight`, and no element under it receives stray glyphs.

## Badge with `white-space: nowrap` on an inline `span` bleeds across grid columns

**Symptom** — a long proposal target name spilled out of its card and printed
under the neighbouring card's text.

**Cause** — `.lf-proposal-updbadge` had `max-width:100%; overflow:hidden;
text-overflow:ellipsis` but computed `display: inline`, where none of those
apply; the nowrap label forced a 453 px line into a 284 px column (grid items
overflow into the gutter, they do not clip).

**Rule** — truncation requires a block-ish box: `display: inline-block` (or
`block`) before `max-width`/`text-overflow`; grid children also need
`min-width: 0` so they can shrink below their content.

**Check** — `[...pane.querySelectorAll('*')].filter(e => e.scrollWidth >
e.clientWidth + 2 && getComputedStyle(e).overflowX === 'visible')` is empty.
