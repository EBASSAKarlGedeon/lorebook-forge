import test from "node:test";
import assert from "node:assert/strict";

import {
    MODE_FULL, MODE_INDEX, MODE_HIDDEN, DEFAULT_MODE, INDEX_CHAR_CAP,
    normalizeLorebookEntries, modeOf, withMode, summarizeEntries,
    buildLorebookContextText, filterEntries, sortEntries,
} from "../src/lorebookIndex.js";

// Minimal ST-shaped entry. `entries` in world files is an object keyed by uid.
function raw(uid, over = {}) {
    return {
        uid,
        key: ["alpha"],
        keysecondary: [],
        comment: `Entry ${uid}`,
        content: `Content ${uid}`,
        displayIndex: uid,
        order: 100,
        position: 0,
        disable: false,
        constant: false,
        group: "",
        ...over,
    };
}

test("normalizeLorebookEntries reads object maps, parses keys and strips provenance", () => {
    const entries = normalizeLorebookEntries({
        7: raw(7, { comment: "Ashvale — LF source: https://example.com/a", key: "ash, vale", displayIndex: 2 }),
        3: raw(3, { comment: "", key: ["solo"], displayIndex: 1, disable: true, constant: true, group: " faction " }),
    });
    assert.equal(entries.length, 2);
    assert.deepEqual(entries.map(e => e.uid), [3, 7], "sorted by displayIndex");
    assert.equal(entries[0].title, "(untitled)");
    assert.equal(entries[1].title, "Ashvale");
    assert.deepEqual(entries[1].keys, ["ash", "vale"]);
    assert.equal(entries[0].disabled, true);
    assert.equal(entries[0].constant, true);
    assert.equal(entries[0].group, "faction");
    assert.equal(entries[1].tokens,
        Math.ceil("Content 7".length / 4) + Math.ceil("Ashvale — LF source: https://example.com/a".length / 4));
});

test("normalizeLorebookEntries tolerates arrays and junk", () => {
    assert.deepEqual(normalizeLorebookEntries(null), []);
    assert.deepEqual(normalizeLorebookEntries([null, 4, raw(1)]).map(e => e.uid), [1]);
});

test("modes default to index, and only deviations are stored", () => {
    assert.equal(DEFAULT_MODE, MODE_INDEX);
    assert.equal(modeOf(undefined, 1), MODE_INDEX);
    assert.equal(modeOf({ 1: "bogus" }, 1), MODE_INDEX);
    assert.equal(modeOf({ 1: MODE_FULL }, 1), MODE_FULL);

    let modes = withMode({}, 1, MODE_FULL);
    assert.deepEqual(modes, { 1: "full" });
    modes = withMode(modes, 2, MODE_HIDDEN);
    assert.deepEqual(modes, { 1: "full", 2: "hidden" });
    modes = withMode(modes, 1, MODE_INDEX);
    assert.deepEqual(modes, { 2: "hidden" }, "index is the default, so it is not persisted");
});

test("summarizeEntries counts modes and estimates the tokens actually sent", () => {
    const entries = normalizeLorebookEntries([raw(1), raw(2), raw(3)]);
    const modes = { 1: MODE_FULL, 3: MODE_HIDDEN };
    const s = summarizeEntries(entries, modes);
    assert.deepEqual(
        { total: s.total, full: s.full, index: s.index, hidden: s.hidden },
        { total: 3, full: 1, index: 1, hidden: 1 });
    assert.ok(s.includedTokens > 0);
    assert.ok(s.fullTokens > s.indexTokens, "a full entry costs more than its index line");
    assert.equal(s.includedTokens, s.fullTokens + s.indexTokens);
});

test("buildLorebookContextText sends full content, index lines, and never hidden content", () => {
    const entries = normalizeLorebookEntries([
        raw(1, { comment: "Full One", content: "The full body of entry one." }),
        raw(2, { comment: "Indexed Two", content: "SECRET-INDEXED-CONTENT" }),
        raw(3, { comment: "Hidden Three", content: "SECRET-HIDDEN-CONTENT" }),
    ]);
    const text = buildLorebookContextText("Big Book", entries, { 1: MODE_FULL, 3: MODE_HIDDEN });

    assert.match(text, /^EXISTING LOREBOOK: "Big Book"/);
    assert.match(text, /CONTEXT SELECTION: 1 of 3 entries include full content; 1 are listed by title and keys only/);
    assert.match(text, /1 are hidden from this context entirely/);
    assert.match(text, /## Entry 1: "Full One" \(keys: alpha\)\nThe full body of entry one\./);
    assert.ok(text.includes('- "Indexed Two" (keys: alpha)'), "index line has title and keys");
    assert.ok(!text.includes("SECRET-INDEXED-CONTENT"), "indexed content must never be sent");
    assert.ok(!text.includes("SECRET-HIDDEN-CONTENT"), "hidden content must never be sent");
    assert.ok(!text.includes("Hidden Three"), "hidden entries must not even be listed");
    assert.match(text, /Do not quote, infer or propose updates for an indexed entry/);
});

test("buildLorebookContextText says when no content is included", () => {
    const entries = normalizeLorebookEntries([raw(1)]);
    const text = buildLorebookContextText("B", entries, {});
    assert.match(text, /No entry content is currently included/);
    assert.match(text, /INDEXED ENTRIES/);
});

test("buildLorebookContextText truncates the index at INDEX_CHAR_CAP and says so", () => {
    const many = [];
    for (let i = 0; i < 900; i++) {
        many.push(raw(i, { comment: `Very Long Title Number ${i} `.padEnd(60, "x"), content: "c" }));
    }
    const entries = normalizeLorebookEntries(many);
    const text = buildLorebookContextText("Huge", entries, {});
    const indexPart = text.slice(text.indexOf("INDEXED ENTRIES"));
    assert.ok(indexPart.length < INDEX_CHAR_CAP + 1000, "index body stays near the cap");
    assert.match(text, /more indexed entries \(index truncated to stay within budget\)/);
    assert.ok(!text.includes("Very Long Title Number 899"), "the tail is dropped, not the head");
});

test("filterEntries: substring, multi-word AND and case insensitivity", () => {
    const entries = normalizeLorebookEntries([
        raw(1, { comment: "Ashvale Academy", content: "A school of fire magic." }),
        raw(2, { comment: "Frost Keep", content: "Cold northern fortress." }),
        raw(3, { comment: "Guild Hall", content: "Where the Ashvale mages meet.", key: ["guild", "ashvale"] }),
    ]);
    assert.deepEqual(filterEntries(entries, { query: "ashvale" }).map(e => e.uid), [1, 3]);
    assert.deepEqual(filterEntries(entries, { query: "ASHVALE MAGES" }).map(e => e.uid), [3]);
    assert.deepEqual(filterEntries(entries, { query: "frost cold" }).map(e => e.uid), [2]);
    assert.deepEqual(filterEntries(entries, { query: "magic" }).map(e => e.uid), [1]);
    assert.equal(filterEntries(entries, { query: "   " }).length, 3);
});

test("filterEntries: /regex/ syntax, flags stripped safely, invalid regex is literal", () => {
    const entries = normalizeLorebookEntries([
        raw(1, { comment: "Ashvale" }),
        raw(2, { comment: "ashvale" }),
        raw(3, { comment: "Frost" }),
    ]);
    assert.deepEqual(filterEntries(entries, { query: "/^ashvale$/i" }).map(e => e.uid), [1, 2]);
    assert.deepEqual(filterEntries(entries, { query: "/frost/i" }).map(e => e.uid), [3]);
    assert.deepEqual(filterEntries(entries, { query: "/[/" }).map(e => e.uid), [], "invalid regex matches no literal hit");
    assert.deepEqual(filterEntries(entries, { query: "/[a/i" }).map(e => e.uid), [], "bad pattern does not throw");
});

test("filterEntries: flags, group, position and token range combine", () => {
    const entries = normalizeLorebookEntries([
        raw(1, { comment: "A", disable: true, group: "g1", tokens: 0, position: 1 }),
        raw(2, { comment: "B", constant: true, group: "g2", position: 2 }),
        raw(3, { comment: "C", content: "x".repeat(400), position: 2 }),
    ]);
    assert.deepEqual(filterEntries(entries, { disabled: "only" }).map(e => e.uid), [1]);
    assert.deepEqual(filterEntries(entries, { disabled: "exclude" }).map(e => e.uid), [2, 3]);
    assert.deepEqual(filterEntries(entries, { constant: "only" }).map(e => e.uid), [2]);
    assert.deepEqual(filterEntries(entries, { group: "g2" }).map(e => e.uid), [2]);
    assert.deepEqual(filterEntries(entries, { group: "__none__" }).map(e => e.uid), [3]);
    assert.deepEqual(filterEntries(entries, { position: 2 }).map(e => e.uid), [2, 3]);
    assert.deepEqual(filterEntries(entries, { minTokens: 100 }).map(e => e.uid), [3]);
    assert.deepEqual(filterEntries(entries, { maxTokens: 50 }).map(e => e.uid), [1, 2]);
    assert.deepEqual(filterEntries(entries, { disabled: "exclude", position: 2, maxTokens: 50 }).map(e => e.uid), [2]);
});

test("sortEntries: display, title, size, keys, order and status", () => {
    const entries = normalizeLorebookEntries([
        raw(1, { comment: "Zulu", content: "x".repeat(400), key: ["a"], order: 30, displayIndex: 3 }),
        raw(2, { comment: "alpha", content: "x", key: ["a", "b", "c"], order: 10, displayIndex: 1 }),
        raw(3, { comment: "Mike", content: "x".repeat(80), key: ["a", "b"], order: 20, displayIndex: 2, disable: true }),
    ]);
    assert.deepEqual(sortEntries(entries, "display").map(e => e.uid), [2, 3, 1]);
    assert.deepEqual(sortEntries(entries, "title").map(e => e.uid), [2, 3, 1]);
    assert.deepEqual(sortEntries(entries, "tokens-desc").map(e => e.uid), [1, 3, 2]);
    assert.deepEqual(sortEntries(entries, "tokens-asc").map(e => e.uid), [2, 3, 1]);
    assert.deepEqual(sortEntries(entries, "keys-desc").map(e => e.uid), [2, 3, 1]);
    assert.deepEqual(sortEntries(entries, "order").map(e => e.uid), [2, 3, 1]);
    assert.deepEqual(sortEntries(entries, "status").map(e => e.uid), [3, 2, 1]);
    assert.deepEqual(sortEntries(entries, "nope").map(e => e.uid), [2, 3, 1], "unknown sort falls back to display order");
    assert.deepEqual(entries.map(e => e.uid), [2, 3, 1], "sortEntries does not mutate its input");
});
