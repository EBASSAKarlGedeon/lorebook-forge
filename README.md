# Lore Foundry

A SillyTavern extension studio for **authoring** character cards and World Info
(lorebook) entries, and for **maintaining** them later — grounded in sources you
can check, and reviewed before anything is written.

> Renamed from *Lorebook Forge* in v0.3.0. The extension id, folder, settings
> namespace and data keys are unchanged (`lorebook-forge`), so existing
> installations keep working with no migration.

## Two authoring modes

The Studio serves two different jobs, and the header switch says which one a
project is doing:

- **Lorebook** — build or extend a book: research → chat → entries → commit.
- **Character** — author a full character card (18 fields: description,
personality, scenario, greetings, example dialogue, system prompt, depth
prompt, tags, …), and edit it again months later without losing the rest of the
card.

The **target pill** next to the switch names what the project writes to: a
lorebook, or a card (with its portrait as a thumbnail). Clicking it opens a
picker with your cards and books, *Pick a card PNG…*, *New empty card* and
*Clear target*.

A book can also live **inside** a card (`character_book`). Adding that is an
explicit step — the Card tab has an *Embed book into card* bar — so you always
know whether you are editing the standalone book or the copy inside the card.

## What it does

Lore Foundry turns web pages and pasted text — or just a conversation — into
character cards and World Info entries through a grounded, review-first workflow:

1. **Research** — search the web (SearXNG) or open a URL, read pages in an
   editable reader overlay, follow wiki links, and enumerate MediaWiki
   categories. Pages read this session are cached.
2. **Stage sources** — save a read page (or pasted text, or an imported
   lorebook) as a source in the Sources rail. Sources are context for the
   Wizard; they never become entries by themselves.
3. **Chat, then propose** — talk an entry through with the Wizard and iterate.
   When you agree on it, hit *Propose from chat*: only what you agreed to
   becomes a proposal, copied verbatim from the chat.
4. **Review** — proposals render as a horizontal carousel inside the Wizard
   reply, each with an evidence quote checked against the chat and sources.
   Add what you want to Entries, reject the rest.
5. **Commit** — accepted proposals are entries in the Entries panel. Commit
   them to any lorebook (new or existing), or export them as World Info JSON.

## The Studio

The Studio is a full-screen workspace opened from the extension drawer. It has
four regions:

- **Wizard** — the conversational console: sessions, chat, quick-forge chips and
  the proposal carousel.
- **Reader / Research** — SearXNG search and results. "Read" (or a pasted URL)
  opens the reader overlay, which is also where sources are staged.
- **Proposals** — every proposed entry for the active session, with evidence
  verdicts and a grounding meter.
- **Sources (left rail)** — sources, canon rules, lorebook import (with the
  entry browser) and web search.
- **Entries (right panel)** — accepted entries for the active session, batch
  commit and JSON export.

## Sessions

The Wizard is session-scoped: each session has its own sources, chat, proposals
and staged entries. Switch, create, rename (double-click a chip) and delete
(right-click a chip) sessions from the sessions strip. Deleting a session also
removes its uncommitted staged entries.

## Grounding

Every AI-proposed entry carries an evidence quote copied from the sources. The UI
verifies each quote against the staged source text and flags it:

- **Verified** — the quote appears verbatim in a source.
- **Near-match** — close but not exact; check it.
- **Unverified** — not found; treat with suspicion.

The Proposals pane and the left rail show the share of verified proposals as a
grounding meter.

## Canon rules

Per-session canon rules are prepended to every AI call and override the sources
whenever they conflict.

## Importing a lorebook

Import a whole World Info book from the Sources rail. Lore Foundry does not dump every
entry into the prompt: on import it builds a compact index of titles and keys,
and appends full content only for the entries you choose.

**Manage entries** on a lorebook source card opens the entry browser:

- **Full** — the entry's content is sent as authoritative current state.
- **Index** — only its title and keys are sent. This is the default: the AI
  knows the entry exists, but cannot quote or revise it.
- **Hide** — the entry is left out of the source text entirely.

Search matches title, keys and content (case-insensitive substring; several
words must all match; `/regex/flags` also works). Filters cover disabled and
constant state, group, position and token length. Sort by native order, title,
size, key count or status. **Full / Index / Hide for
matching** applies to every entry the current search and filters return, not
just the rows on screen, and the footer counts what is actually sent.

These controls only change what the AI sees; the lorebook file itself is never
edited by the browser. Selections are saved per Wizard session and survive
closing the Studio, so a book is imported once and re-selected as needed. The
source text is rebuilt on every change.

The index is capped at 40,000 characters (roughly 10k tokens); beyond that the
remaining entries collapse into "… and N more indexed entries". A source is
still subject to the per-call material cap shown in the Wizard header, so a very
large index can push other sources out — hide entries you do not need. Only
**Full** entries can be targeted by an update proposal; the Wizard is told never
to rewrite an indexed entry from its title alone.

## Writing cards safely

- Edits go through `POST /api/characters/merge-attributes` with only the changed
fields, then the card is re-read and compared — never `POST /api/characters/edit`,
which rebuilds the card from flat fields and blanks whatever the payload omits.
- New cards are created, given their portrait (`edit-avatar`), then given the
embedded book, then verified — in that order.
- *Undo* keeps the last applied snapshot per card.
- Uploading a card PNG imports it as a new character (`/api/characters/import`,
`preserved_name`), so the original file is never edited in place.

## LLM usage

All generation goes through the active SillyTavern connection profile using
`generateRaw`, falling back to `generateQuietPrompt` on older builds. Nothing is
written to any chat. When staged sources exceed the per-call material cap, the
omitted sources are surfaced in the Wizard header and the status line rather than
being dropped silently.

## Storage

Sources, sessions, entries, receipts and settings are stored in
`extension_settings` under the extension's namespace and survive a page refresh
(and sync, where enabled).

Card drafts are **device-local** (`localStorage`, key
`lorebook-forge:card-drafts:v1`, capped at 2 MB, oldest evicted first) because
they can hold a portrait; the card itself stays the source of truth.

## Development notes

- No new dependencies.
- User-visible strings say "entry" (not "draft"); storage keys and DOM ids keep
  the original `draft` naming for compatibility.
- Cross-module UI requests use `CustomEvent`s on `#lf_studio_root` instead of
  circular imports.
- Source files are UTF-8 without BOM.

## Status

Active development.
