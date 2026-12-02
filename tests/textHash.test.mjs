import test from "node:test";
import assert from "node:assert/strict";

import { hashText } from "../src/textHash.js";

test("hashText is stable and 8 hex chars", () => {
    assert.match(hashText("hello"), /^[0-9a-f]{8}$/);
    assert.equal(hashText("hello"), hashText("hello"));
});

test("hashText separates different inputs", () => {
    assert.notEqual(hashText("hello"), hashText("hello "));
    assert.equal(hashText(""), "811c9dc5");
});

test("hashText handles null and non-strings", () => {
    assert.equal(hashText(null), hashText(""));
    assert.equal(hashText(12), hashText("12"));
});
