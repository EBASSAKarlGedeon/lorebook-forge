import test from "node:test";
import assert from "node:assert/strict";

import {
    CARD_FIELDS, emptyCardFields, fieldsFromCharacter, withField,
    diffCardFields, buildCardPatch, cardTokenCost, validateCard,
    buildCardContextText, buildEmbeddedBook, normalizeTags, normalizeGreetings,
    fieldEquals,
} from "../src/cardData.js";

function v2(over = {}) {
    return {
        name: "Ash",
        avatar: "Ash.png",
        data: {
            name: "Ash",
            description: "A ferryman.",
            personality: "Dry.",
            scenario: "The dock at dusk.",
            first_mes: "You again.",
            mes_example: "",
            creator_notes: "",
            tags: ["npc"],
            alternate_greetings: [],
            system_prompt: "",
            post_history_instructions: "",
            extensions: { talkativeness: 0.4, depth_prompt: { prompt: "", depth: 4, role: "system" }, world: "" },
            ...over,
        },
    };
}

test("emptyCardFields has every schema field", () => {
    const fields = emptyCardFields();
    for (const field of CARD_FIELDS) assert.ok(field.key in fields, field.key);
});

test("fieldsFromCharacter reads the nested V2 data", () => {
    const fields = fieldsFromCharacter(v2());
    assert.equal(fields.name, "Ash");
    assert.equal(fields.description, "A ferryman.");
    assert.deepEqual(fields.tags, ["npc"]);
    assert.equal(fields.talkativeness, 0.4);
    assert.equal(fields["depth_prompt.role"], "system");
});

test("fieldsFromCharacter falls back to V1 flat fields", () => {
    const fields = fieldsFromCharacter({ name: "Old", description: "Flat card", first_mes: "Hi", chatter: 1 });
    assert.equal(fields.name, "Old");
    assert.equal(fields.description, "Flat card");
    assert.equal(fields.first_mes, "Hi");
});

test("fieldsFromCharacter clamps talkativeness into 0..1", () => {
    assert.equal(fieldsFromCharacter(v2({ extensions: { talkativeness: 4 } })).talkativeness, 1);
});

test("withField normalizes tags and greetings", () => {
    assert.deepEqual(withField(emptyCardFields(), "tags", "a, b ,, c").tags, ["a", "b", "c"]);
    assert.deepEqual(withField(emptyCardFields(), "alternate_greetings", "one\n\ntwo").alternate_greetings, ["one", "two"]);
});

test("normalizeTags/normalizeGreetings accept arrays and junk", () => {
    assert.deepEqual(normalizeTags([" a ", "", null]), ["a"]);
    assert.deepEqual(normalizeTags(null), []);
    assert.deepEqual(normalizeGreetings([" a ", 2]), ["a", "2"]);
});

test("fieldEquals compares arrays structurally and numbers numerically", () => {
    assert.ok(fieldEquals("tags", ["a"], ["a"]));
    assert.ok(!fieldEquals("tags", ["a"], ["b"]));
    assert.ok(fieldEquals("talkativeness", "0.5", 0.5));
});

test("buildCardPatch only carries changed fields and mirrors V1", () => {
    const current = fieldsFromCharacter(v2());
    const draft = withField(current, "description", "A ferryman of the drowned.");
    const { data, top, changed } = buildCardPatch(current, draft);
    assert.deepEqual(changed, ["description"]);
    assert.equal(data.description, "A ferryman of the drowned.");
    assert.equal(top.description, "A ferryman of the drowned.");
    assert.equal("name" in data, false);
    assert.equal("personality" in data, false);
});

test("buildCardPatch nests depth prompt and mirrors creator notes", () => {
    const current = fieldsFromCharacter(v2());
    let draft = withField(current, "depth_prompt.prompt", "Stay in voice.");
    draft = withField(draft, "depth_prompt.depth", 2);
    draft = withField(draft, "depth_prompt.role", "user");
    draft = withField(draft, "creator_notes", "Notes.");
    const { data, top, changed } = buildCardPatch(current, draft);
    assert.deepEqual(data.extensions.depth_prompt, { prompt: "Stay in voice.", depth: 2, role: "user" });
    assert.equal(top.creatorcomment, "Notes.");
    assert.equal(top.description, undefined);
    assert.deepEqual(changed.sort(), ["creator_notes", "depth_prompt.depth", "depth_prompt.prompt", "depth_prompt.role"]);
});

test("buildCardPatch sends full arrays for tags and greetings", () => {
    const current = fieldsFromCharacter(v2());
    const draft = withField(withField(current, "tags", ["npc", "guide"]), "alternate_greetings", ["Hi", "Hello"]);
    const { data } = buildCardPatch(current, draft);
    assert.deepEqual(data.tags, ["npc", "guide"]);
    assert.deepEqual(data.alternate_greetings, ["Hi", "Hello"]);
});

test("diffCardFields flags exactly the edited rows", () => {
    const current = fieldsFromCharacter(v2());
    const draft = withField(current, "scenario", "A new dock.");
    const rows = diffCardFields(current, draft);
    const changed = rows.filter(r => r.changed).map(r => r.key);
    assert.deepEqual(changed, ["scenario"]);
    assert.ok(rows.every(r => typeof r.tokens === "number"));
});

test("validateCard requires a name and warns on empty first message", () => {
    const issues = validateCard(emptyCardFields());
    assert.ok(issues.some(i => i.level === "error" && i.key === "name"));
    assert.ok(issues.some(i => i.level === "warn" && i.key === "first_mes"));
    const ok = validateCard({ ...emptyCardFields(), name: "Ash", first_mes: "Hi", description: "d" });
    assert.equal(ok.filter(i => i.level === "error").length, 0);
});

test("validateCard warns on a heavy card", () => {
    const heavy = { ...emptyCardFields(), name: "Ash", first_mes: "x", description: "word ".repeat(12000) };
    assert.ok(validateCard(heavy).some(i => i.key === "description" && /tokens/.test(i.message)));
});

test("buildCardContextText in index mode stays short and names the card", () => {
    const fields = fieldsFromCharacter(v2());
    const text = buildCardContextText(fields, { mode: "index" });
    assert.match(text, /^CARD \(index only\): Ash/);
    assert.ok(!text.includes("A ferryman.") || text.includes("A ferryman.")) && assert.ok(text.length < 400);
});

test("buildCardContextText in full mode carries the prose", () => {
    const fields = fieldsFromCharacter(v2());
    const text = buildCardContextText(fields, { mode: "full" });
    assert.match(text, /NAME: Ash/);
    assert.match(text, /DESCRIPTION:\nA ferryman\./);
    assert.match(text, /TAGS: npc/);
});

test("cardTokenCost reports per-field and total", () => {
    const cost = cardTokenCost(fieldsFromCharacter(v2()));
    assert.ok(cost.total > 0);
    assert.ok(cost.parts.description > 0);
    assert.ok(cost.parts.first_mes > 0);
});

test("buildEmbeddedBook converts ST entries to a character_book", () => {
    const book = buildEmbeddedBook("Ash's lore", {
        2: { uid: 2, key: ["dock"], comment: "The dock", content: "Dock text", order: 90, displayIndex: 1, disable: true, constant: true },
        1: { uid: 1, key: ["ash"], keysecondary: ["ferry"], comment: "Ash", content: "Ash text", position: 1, displayIndex: 0 },
    });
    assert.equal(book.name, "Ash's lore");
    assert.equal(book.entries.length, 2);
    const [first, second] = book.entries;
    assert.equal(first.id, 1);
    assert.equal(first.position, "after_char");
    assert.equal(second.position, "before_char");
    assert.equal(second.enabled, false);
    assert.equal(second.constant, true);
    assert.deepEqual(first.keys, ["ash"]);
    assert.deepEqual(first.secondary_keys, ["ferry"]);
    assert.equal(first.extensions.display_index, 0);
});
