// Pure lorebook context logic: no host imports, no side effects.
// An imported lorebook becomes a compact context instead of a dump:
//   FULL   — title, keys and the entry content (what the AI may quote)
//   INDEX  — title and keys only (the AI knows it exists, not what it says)
//   HIDDEN — not sent at all
// The entry browser (lorebookBrowser.js) edits the mode map; this module
// builds the text the AI sees and provides the filter/sort primitives.

import { estimateTokens, entryDisplayTitle } from "./helpers.js";

export const MODE_FULL = "full";
export const MODE_INDEX = "index";
export const MODE_HIDDEN = "hidden";
export const DEFAULT_MODE = MODE_INDEX;

// The index is bounded on its own so a 4000-entry book still leaves room for
// the full entries before llmData's per-call material cap kicks in.
export const INDEX_CHAR_CAP = 40000;

const num = (value, fallback = 0) => (Number.isFinite(Number(value)) ? Number(value) : fallback);

function keyList(value) {
    const raw = Array.isArray(value)
        ? value
        : (typeof value === "string" ? value.split(",") : []);
    return raw.map(k => String(k ?? "").trim()).filter(Boolean);
}

// ST stores entries as an object keyed by uid ({ entries: { 0: {...} } }).
// Returns display-ordered entries with everything the browser filters on.
export function normalizeLorebookEntries(raw) {
    const list = Array.isArray(raw)
        ? raw
        : (raw && typeof raw === "object" ? Object.values(raw) : []);
    return list
        .filter(e => e && typeof e === "object")
        .map((e, i) => ({
            uid: num(e.uid, i),
            title: entryDisplayTitle(e.comment),
            keys: keyList(e.key),
            secondaryKeys: keyList(e.keysecondary),
            content: String(e.content ?? ""),
            disabled: !!e.disable,
            constant: !!e.constant,
            group: String(e.group ?? "").trim(),
            position: num(e.position, 0),
            order: num(e.order, 100),
            displayIndex: num(e.displayIndex, i),
            tokens: estimateTokens(e.content) + estimateTokens(e.comment),
            chars: String(e.content ?? "").length,
        }))
        .sort((a, b) => a.displayIndex - b.displayIndex || a.uid - b.uid);
}

// ---------- Context modes ----------
// Only non-default modes are stored, so the map stays small for a big book
// where most entries are indexed.

export function modeOf(modes, uid) {
    const mode = modes?.[uid];
    return mode === MODE_FULL || mode === MODE_HIDDEN ? mode : DEFAULT_MODE;
}

export function withMode(modes, uid, mode) {
    const next = { ...(modes || {}) };
    if (mode === MODE_FULL || mode === MODE_HIDDEN) next[uid] = mode;
    else delete next[uid];
    return next;
}

function indexLine(entry) {
    const keys = entry.keys.length ? entry.keys.join(", ") : "(no keys)";
    return `- "${entry.title}" (keys: ${keys})`;
}

export function summarizeEntries(entries, modes) {
    const summary = { total: entries.length, full: 0, index: 0, hidden: 0, fullTokens: 0, indexTokens: 0, includedTokens: 0 };
    for (const e of entries) {
        const mode = modeOf(modes, e.uid);
        if (mode === MODE_FULL) {
            summary.full++;
            summary.fullTokens += e.tokens + estimateTokens(indexLine(e));
        } else if (mode === MODE_HIDDEN) {
            summary.hidden++;
        } else {
            summary.index++;
            summary.indexTokens += estimateTokens(indexLine(e));
        }
    }
    summary.includedTokens = summary.fullTokens + summary.indexTokens;
    return summary;
}

// The exact string that becomes source.text and is sent to every AI call.
export function buildLorebookContextText(name, entries, modes) {
    const list = Array.isArray(entries) ? entries : [];
    const summary = summarizeEntries(list, modes);
    const full = list.filter(e => modeOf(modes, e.uid) === MODE_FULL);
    const indexed = list.filter(e => modeOf(modes, e.uid) === MODE_INDEX);
    const book = String(name || "lorebook");

    const parts = [];
    parts.push(`EXISTING LOREBOOK: "${book}" — the entries below ALREADY EXIST in the user's lorebook. ` +
        `They are current state, not new material. When other sources extend or contradict them, ` +
        `propose an UPDATE targeting that entry's title rather than a duplicate.`);

    let selection = `CONTEXT SELECTION: ${summary.full} of ${summary.total} entries include full content; ` +
        `${summary.index} are listed by title and keys only (their content is NOT provided)`;
    if (summary.hidden) selection += `; ${summary.hidden} are hidden from this context entirely`;
    selection += `. Do not quote, infer or propose updates for an indexed entry — only its title and keys are known.`;
    parts.push(selection);

    if (full.length) {
        parts.push("FULL ENTRIES (content included):");
        full.forEach((e, i) => {
            const keys = e.keys.length ? e.keys.join(", ") : "(no keys)";
            parts.push(`## Entry ${i + 1}: "${e.title}" (keys: ${keys})\n${e.content.trim()}`);
        });
    } else {
        parts.push("No entry content is currently included — every entry is indexed by title and keys only.");
    }

    if (indexed.length) {
        const lines = [];
        let used = 0;
        for (const e of indexed) {
            const line = indexLine(e);
            if (used + line.length + 1 > INDEX_CHAR_CAP) break;
            used += line.length + 1;
            lines.push(line);
        }
        parts.push(`INDEXED ENTRIES (title and keys only — content NOT included):\n${lines.join("\n")}`);
        if (lines.length < indexed.length) {
            parts.push(`- … and ${indexed.length - lines.length} more indexed entries (index truncated to stay within budget)`);
        }
    }

    return parts.join("\n\n");
}

// ---------- Filtering ----------
// Query: case-insensitive substring over title, keys and content. Several
// space-separated terms must ALL match. /pattern/flags is treated as a regex
// over the same fields when it compiles, otherwise as literal text.

function queryMatcher(query) {
    const q = String(query ?? "").trim();
    if (!q) return () => true;

    const reSource = q.length > 2 && q.startsWith("/") && q.lastIndexOf("/") > 0 ? q : "";
    if (reSource) {
        const end = reSource.lastIndexOf("/");
        const body = reSource.slice(1, end);
        const flags = reSource.slice(end + 1).replace(/[^imsu]/g, "");
        try {
            const re = new RegExp(body, flags);
            return (e) => re.test(e.title) || re.test(e.keys.join(" ")) ||
                re.test(e.secondaryKeys.join(" ")) || re.test(e.content);
        } catch { /* invalid regex — fall through to literal terms */ }
    }

    const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
    return (e) => {
        const hay = `${e.title}\n${e.keys.join(" ")}\n${e.secondaryKeys.join(" ")}\n${e.content}`.toLowerCase();
        return terms.every(t => hay.includes(t));
    };
}

export function filterEntries(entries, criteria = {}) {
    const match = queryMatcher(criteria.query);
    const position = criteria.position === undefined || criteria.position === "any" || criteria.position === ""
        ? null : Number(criteria.position);
    const min = criteria.minTokens === undefined || criteria.minTokens === "" ? null : Number(criteria.minTokens);
    const max = criteria.maxTokens === undefined || criteria.maxTokens === "" ? null : Number(criteria.maxTokens);
    const group = criteria.group === undefined ? "any" : criteria.group;

    return entries.filter(e => {
        if (!match(e)) return false;
        if (criteria.disabled === "only" && !e.disabled) return false;
        if (criteria.disabled === "exclude" && e.disabled) return false;
        if (criteria.constant === "only" && !e.constant) return false;
        if (criteria.constant === "exclude" && e.constant) return false;
        if (position !== null && !Number.isNaN(position) && e.position !== position) return false;
        if (group === "__none__" && e.group) return false;
        if (group !== "any" && group !== "__none__" && e.group !== group) return false;
        if (min !== null && !Number.isNaN(min) && e.tokens < min) return false;
        if (max !== null && !Number.isNaN(max) && e.tokens > max) return false;
        return true;
    });
}

// ---------- Sorting ----------
export const SORT_KEYS = ["display", "title", "tokens-desc", "tokens-asc", "keys-desc", "order", "status"];

export function sortEntries(entries, sort = "display") {
    const list = [...entries];
    switch (sort) {
        case "title":
            return list.sort((a, b) => a.title.localeCompare(b.title));
        case "tokens-desc":
            return list.sort((a, b) => b.tokens - a.tokens || a.title.localeCompare(b.title));
        case "tokens-asc":
            return list.sort((a, b) => a.tokens - b.tokens || a.title.localeCompare(b.title));
        case "keys-desc":
            return list.sort((a, b) => b.keys.length - a.keys.length || a.title.localeCompare(b.title));
        case "order":
            return list.sort((a, b) => a.order - b.order || a.displayIndex - b.displayIndex);
        case "status":
            return list.sort((a, b) => Number(b.disabled) - Number(a.disabled) ||
                Number(b.constant) - Number(a.constant) || a.title.localeCompare(b.title));
        case "display":
        default:
            return list.sort((a, b) => a.displayIndex - b.displayIndex || a.uid - b.uid);
    }
}
