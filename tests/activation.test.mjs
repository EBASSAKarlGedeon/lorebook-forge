import test from "node:test";
import assert from "node:assert/strict";

import { matchEntry, simulateActivation } from "../src/activation.js";

const entry = (over = {}) => ({
    uid: 1, key: ["dock"], keysecondary: [], comment: "Dock", content: "A long wooden dock.",
    order: 100, displayIndex: 0, position: 0, disable: false, constant: false, selectiveLogic: 0, ...over,
});

test("constant entries always fire", () => {
    const m = matchEntry(entry({ constant: true }), "nothing here");
    assert.equal(m.matched, true);
    assert.equal(m.via, "constant");
});

test("primary key matches case-insensitively", () => {
    assert.equal(matchEntry(entry(), "The DOCK creaks").matched, true);
    assert.equal(matchEntry(entry(), "The pier creaks").matched, false);
});

test("case-sensitive matching is opt-in", () => {
    assert.equal(matchEntry(entry(), "The DOCK creaks", { caseSensitive: true }).matched, false);
    assert.equal(matchEntry(entry(), "The dock creaks", { caseSensitive: true }).matched, true);
});

test("secondary keys honour selectiveLogic", () => {
    const e = entry({ keysecondary: ["ferry", "night"] });
    assert.equal(matchEntry(e, "dock ferry", {}).matched, true); // AND ANY
    assert.equal(matchEntry(e, "dock ferry night", {}).matched, true);
    assert.equal(matchEntry(e, "dock only", {}).matched, false);

    assert.equal(matchEntry({ ...e, selectiveLogic: 1 }, "dock ferry night").matched, false); // NOT ALL
    assert.equal(matchEntry({ ...e, selectiveLogic: 1 }, "dock ferry").matched, true);

    assert.equal(matchEntry({ ...e, selectiveLogic: 2 }, "dock only").matched, true); // NOT ANY
    assert.equal(matchEntry({ ...e, selectiveLogic: 2 }, "dock night").matched, false);

    assert.equal(matchEntry({ ...e, selectiveLogic: 3 }, "dock night ferry").matched, true); // ALL
    assert.equal(matchEntry({ ...e, selectiveLogic: 3 }, "dock night").matched, false);
});

test("secondary keys are ignored when there is no primary hit", () => {
    assert.equal(matchEntry(entry({ keysecondary: ["ferry"] }), "ferry only").matched, false);
});

test("simulateActivation sorts by order and totals tokens", () => {
    const summary = simulateActivation([
        entry({ uid: 1, key: ["dock"], order: 50 }),
        entry({ uid: 2, key: ["inn"], order: 10, comment: "Inn", content: "Warm." }),
        entry({ uid: 3, key: ["zzz"], order: 1, comment: "Never" }),
    ], "The dock and the inn.");
    assert.deepEqual(summary.active.map(r => r.uid), [2, 1]);
    assert.ok(summary.totalTokens > 0);
    assert.equal(summary.counts.active, 2);
    assert.equal(summary.counts.never, 1);
});

test("disabled entries never fire", () => {
    const summary = simulateActivation([entry({ disable: true })], "dock");
    assert.equal(summary.active.length, 0);
    assert.equal(summary.counts.disabled, 1);
});

test("entry titles strip the LF provenance suffix", () => {
    const summary = simulateActivation([entry({ comment: "Dock - LF source: https://x" })], "dock");
    assert.equal(summary.active[0].title, "Dock");
});
