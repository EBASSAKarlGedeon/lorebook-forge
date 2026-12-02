import test from "node:test";
import assert from "node:assert/strict";

import { diffLines, diffWords, diffStats, overlapRatio, toLines } from "../src/diff.js";

test("toLines normalizes CRLF and keeps empty lines", () => {
    assert.deepEqual(toLines("a\r\nb\r\n"), ["a", "b", ""]);
});

test("diffLines marks an inserted line as add only", () => {
    const ops = diffLines("one\ntwo", "one\nmiddle\ntwo");
    assert.deepEqual(ops.map(o => [o.type, o.text]), [
        ["same", "one"], ["add", "middle"], ["same", "two"],
    ]);
});

test("diffLines keeps unchanged lines as same and reports stats", () => {
    const ops = diffLines("a\nb\nc", "a\nB\nc");
    assert.deepEqual(diffStats(ops), { added: 1, removed: 1, changed: 2 });
    assert.equal(ops.filter(o => o.type === "same").length, 2);
});

test("diffLines of identical text is all same", () => {
    const ops = diffLines("x\ny", "x\ny");
    assert.ok(ops.every(o => o.type === "same"));
    assert.equal(overlapRatio(ops), 1);
});

test("overlapRatio is 0 when nothing survives", () => {
    const ops = diffLines("old", "new");
    assert.equal(overlapRatio(ops), 0);
});

test("diffWords keeps whitespace so the text rebuilds verbatim", () => {
    const before = "The inn is dark and quiet.";
    const after = "The inn is dark, dim and quiet.";
    const ops = diffWords(before, after);
    const text = t => ops.filter(o => o.type !== "add").map(o => o.text).join("");
    assert.equal(text(), before);
    assert.ok(ops.some(o => o.type === "add" && o.text.includes("dim")));
});

test("diffWords on punctuation-only change still produces a diff", () => {
    const ops = diffWords("Hello there", "Hello, there");
    assert.ok(ops.some(o => o.type === "add" || o.type === "del"));
});
