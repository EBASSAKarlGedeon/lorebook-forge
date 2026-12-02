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
