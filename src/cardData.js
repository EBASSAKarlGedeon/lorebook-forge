// Pure character-card model: schema, normalization, diffing and the
// character_book conversion. No host imports, no side effects — every host
// interaction (reading, writing, verifying) lives in cardCommit.js.
//
// The flat `fields` object is the card as the Studio edits it; the nested
// TavernCard V2 shape is only built when a patch or an export is needed.

import { estimateTokens } from "./helpers.js";

export const CARD_FIELD_GROUPS = [
    { id: "identity", label: "Identity", hint: "Who the card is and how it is filed." },
    { id: "voice", label: "Voice", hint: "How the character speaks and what rules it follows." },
    { id: "scene", label: "Scene", hint: "Where a chat starts and how it opens." },
    { id: "meta", label: "Meta", hint: "Notes for humans and the depth prompt." },
    { id: "book", label: "Lorebook", hint: "The lore this card carries with it." },
];

// kind: line | text | tags | greetings | number | select | lorebook
export const CARD_FIELDS = [
    { key: "name", label: "Name", group: "identity", kind: "line", required: true,
      hint: "The character's name as it appears in chat." },
    { key: "creator", label: "Creator", group: "identity", kind: "line", hint: "Who made the card." },
    { key: "character_version", label: "Version", group: "identity", kind: "line", hint: "Card revision, e.g. 1.0." },
    { key: "tags", label: "Tags", group: "identity", kind: "tags",
      hint: "Comma separated. Used for filtering in the character list." },

    { key: "description", label: "Description", group: "voice", kind: "text", rows: 12,
      hint: "Facts about the character: appearance, history, relationships, knowledge. No instructions." },
    { key: "personality", label: "Personality", group: "voice", kind: "text", rows: 4,
      hint: "A short summary of temperament. Optional if the description already carries it." },
    { key: "mes_example", label: "Example messages", group: "voice", kind: "text", rows: 8,
      hint: "Dialogue samples in <START> blocks. Teaches voice better than adjectives." },
    { key: "system_prompt", label: "System prompt", group: "voice", kind: "text", rows: 3,
      hint: "Overrides the main prompt for chats with this character." },
    { key: "post_history_instructions", label: "Post-history instructions", group: "voice", kind: "text", rows: 3,
      hint: "Appended after the chat history on every turn." },

    { key: "scenario", label: "Scenario", group: "scene", kind: "text", rows: 4,
      hint: "The situation the chat opens in." },
    { key: "first_mes", label: "First message", group: "scene", kind: "text", rows: 8,
      hint: "The opening message. Sets the voice and hands the turn to the user." },
    { key: "alternate_greetings", label: "Alternate greetings", group: "scene", kind: "greetings",
      hint: "One per line. Alternate openings selectable by swipe." },

    { key: "creator_notes", label: "Creator notes", group: "meta", kind: "text", rows: 3,
      hint: "Shown to users, never sent to the model." },
    { key: "depth_prompt.prompt", label: "Depth prompt", group: "meta", kind: "text", rows: 3,
      hint: "Injected near the end of the context on every turn." },
    { key: "depth_prompt.depth", label: "Depth", group: "meta", kind: "number", min: 0, max: 100, step: 1 },
    { key: "depth_prompt.role", label: "Depth role", group: "meta", kind: "select",
      options: [["system", "System"], ["user", "User"], ["assistant", "Assistant"]] },
    { key: "talkativeness", label: "Talkativeness", group: "meta", kind: "number", min: 0, max: 1, step: 0.05,
      hint: "Group chat chattiness, 0 to 1." },

    { key: "world", label: "Embedded lorebook", group: "book", kind: "lorebook",
      hint: "A lorebook linked to this card. Embedding copies its entries into the card itself." },
];

export const CARD_FIELD_BY_KEY = Object.fromEntries(CARD_FIELDS.map(f => [f.key, f]));

const V1_MIRRORS = ["name", "description", "personality", "scenario", "first_mes", "mes_example"];

// ---------- Field access ----------

export function emptyCardFields() {
    return {
        name: "",
        creator: "",
        character_version: "",
        tags: [],
        description: "",
        personality: "",
        mes_example: "",
        system_prompt: "",
        post_history_instructions: "",
        scenario: "",
        first_mes: "",
        alternate_greetings: [],
        creator_notes: "",
        "depth_prompt.prompt": "",
        "depth_prompt.depth": 4,
        "depth_prompt.role": "system",
        talkativeness: 0.5,
        world: "",
    };
}

// Read the flat field view out of a raw /api/characters/get card (V2 with V1
// fallbacks). Never throws: junk fields fall back to their defaults.
export function fieldsFromCharacter(raw) {
    const out = emptyCardFields();
    if (!raw || typeof raw !== "object") return out;
    const data = (raw.data && typeof raw.data === "object") ? raw.data : raw;
    const str = (value) => (typeof value === "string" ? value : "");
    const arr = (value) => (Array.isArray(value) ? value.filter(x => typeof x === "string") : []);

    out.name = str(data.name) || str(raw.name);
    out.creator = str(data.creator);
    out.character_version = str(data.character_version);
    out.tags = arr(data.tags);
    out.description = str(data.description) || str(raw.description);
    out.personality = str(data.personality) || str(raw.personality);
    out.mes_example = str(data.mes_example) || str(raw.mes_example);
    out.system_prompt = str(data.system_prompt);
    out.post_history_instructions = str(data.post_history_instructions);
    out.scenario = str(data.scenario) || str(raw.scenario);
    out.first_mes = str(data.first_mes) || str(raw.first_mes);
    out.alternate_greetings = arr(data.alternate_greetings);
    out.creator_notes = str(data.creator_notes) || str(raw.creatorcomment);

    const ext = (data.extensions && typeof data.extensions === "object") ? data.extensions : {};
    const depth = (ext.depth_prompt && typeof ext.depth_prompt === "object") ? ext.depth_prompt : {};
    out["depth_prompt.prompt"] = str(depth.prompt);
    out["depth_prompt.depth"] = Number.isFinite(Number(depth.depth)) ? Number(depth.depth) : 4;
    out["depth_prompt.role"] = ["system", "user", "assistant"].includes(depth.role) ? depth.role : "system";
    out.talkativeness = Number.isFinite(Number(ext.talkativeness))
        ? Math.min(1, Math.max(0, Number(ext.talkativeness)))
        : (Number.isFinite(Number(raw.talkativeness)) ? Math.min(1, Math.max(0, Number(raw.talkativeness))) : 0.5);
    out.world = str(ext.world) || str(raw.world);
    return out;
}

// A copy with one field replaced (keeps the object shape uniform).
export function withField(fields, key, value) {
    const next = { ...emptyCardFields(), ...fields, [key]: value };
    if (key === "tags") next.tags = normalizeTags(value);
    if (key === "alternate_greetings") next.alternate_greetings = normalizeGreetings(value);
    return next;
}

export function normalizeTags(value) {
    if (Array.isArray(value)) return value.map(t => String(t ?? "").trim()).filter(Boolean);
    return String(value ?? "").split(",").map(t => t.trim()).filter(Boolean);
}

export function normalizeGreetings(value) {
    if (Array.isArray(value)) return value.map(v => String(v ?? "").trim()).filter(Boolean);
    return String(value ?? "").split("\n").map(v => v.trim()).filter(Boolean);
}

// ---------- Diff & patch ----------

const setPath = (obj, path, value) => {
    const parts = path.split(".");
    let node = obj;
    for (let i = 0; i < parts.length - 1; i++) {
        if (!node[parts[i]] || typeof node[parts[i]] !== "object") node[parts[i]] = {};
        node = node[parts[i]];
    }
    node[parts[parts.length - 1]] = value;
};

export function fieldEquals(key, a, b) {
    if (key === "tags" || key === "alternate_greetings") {
        return JSON.stringify(normalizeTags(a)) === JSON.stringify(normalizeTags(b));
    }
    if (key === "talkativeness" || key === "depth_prompt.depth") return Number(a) === Number(b);
    return String(a ?? "") === String(b ?? "");
}

// Per-field comparison for the review UI.
export function diffCardFields(current, draft) {
    const rows = [];
    for (const field of CARD_FIELDS) {
        const key = field.key;
        const before = current?.[key] ?? emptyCardFields()[key];
        const after = draft?.[key] ?? emptyCardFields()[key];
        const changed = !fieldEquals(key, before, after);
        rows.push({
            field,
            key,
            label: field.label,
            group: field.group,
            kind: field.kind,
            before,
            after,
            changed,
            chars: typeof after === "string" ? after.length : 0,
            tokens: estimateTokens(Array.isArray(after) ? after.join("\n") : after),
        });
    }
    return rows;
}

// Only the changed fields, shaped the way POST /api/characters/merge-attributes
// expects: nested `data` (V2) plus the V1 mirrors SillyTavern still reads.
// Arrays are replaced wholesale by the server merge, which is what we want.
export function buildCardPatch(current, draft) {
    const data = {};
    const changed = [];
    for (const field of CARD_FIELDS) {
        const key = field.key;
        const before = current?.[key] ?? emptyCardFields()[key];
        const after = draft?.[key] ?? emptyCardFields()[key];
        if (fieldEquals(key, before, after)) continue;
        changed.push(key);

        if (key === "depth_prompt.prompt" || key === "depth_prompt.depth" || key === "depth_prompt.role") {
            setPath(data, "extensions.depth_prompt." + key.split(".")[1], after);
        } else if (key === "talkativeness") {
            setPath(data, "extensions.talkativeness", Number(after));
            setPath(data, "talkativeness", Number(after));
        } else if (key === "world") {
            setPath(data, "extensions.world", String(after ?? ""));
            setPath(data, "world", String(after ?? ""));
        } else if (key === "creator_notes") {
            setPath(data, "creator_notes", String(after ?? ""));
        } else if (key === "tags") {
            setPath(data, "tags", normalizeTags(after));
        } else if (key === "alternate_greetings") {
            setPath(data, "alternate_greetings", normalizeGreetings(after));
        } else {
            setPath(data, key, typeof after === "string" ? after : String(after ?? ""));
        }
    }

    // V1 mirrors for the six fields older code paths still read.
    const top = {};
    for (const key of V1_MIRRORS) {
        if (changed.includes(key)) top[key] = String(draft?.[key] ?? "");
    }
    if (changed.includes("tags")) top.tags = normalizeTags(draft?.tags);
    if (changed.includes("creator_notes")) top.creatorcomment = String(draft?.creator_notes ?? "");

    return { data, top, changed };
}

// How heavy the card is in a chat: description, personality, scenario, first
// message, examples and the depth prompt all ride the context.
export function cardTokenCost(fields) {
    const parts = {};
    for (const key of ["description", "personality", "scenario", "first_mes", "mes_example",
        "system_prompt", "post_history_instructions", "depth_prompt.prompt"]) {
        parts[key] = estimateTokens(fields?.[key] ?? "");
    }
    parts.alternate_greetings = estimateTokens(normalizeGreetings(fields?.alternate_greetings).join("\n"));
    const total = Object.values(parts).reduce((a, b) => a + b, 0);
    return { parts, total };
}

export function validateCard(fields) {
    const issues = [];
    const name = String(fields?.name ?? "").trim();
    if (!name) issues.push({ level: "error", key: "name", message: "A name is required — it becomes the avatar filename." });
    if (name.length > 60) issues.push({ level: "error", key: "name", message: "Name is longer than 60 characters; the filename may be truncated." });
    if (!String(fields?.first_mes ?? "").trim()) issues.push({ level: "warn", key: "first_mes", message: "No first message — the chat will open on the user's turn." });
    if (!String(fields?.description ?? "").trim()) issues.push({ level: "warn", key: "description", message: "Empty description — the model knows nothing about the character." });
    const cost = cardTokenCost(fields);
    if (cost.total > 12000) issues.push({ level: "warn", key: "description", message: "Card costs about " + cost.total + " tokens in every chat (" + cost.parts.description + " from the description)." });
    if (!String(fields?.mes_example ?? "").trim()) issues.push({ level: "info", key: "mes_example", message: "No example messages — voice consistency is usually better with them." });
    return issues;
}

// ---------- Context for the Wizard ----------

// What the AI sees of an existing card. "full" carries the prose fields so an
// update can be written against them; "index" is name + tags + a one-line
// summary so the model knows the card exists without being able to rewrite it
// from memory.
export function buildCardContextText(fields, { mode = "full" } = {}) {
    if (!fields || !String(fields.name ?? "").trim()) return "";
    const name = String(fields.name).trim();
    if (mode === "index") {
        const tags = normalizeTags(fields.tags);
        const firstLine = String(fields.description ?? "").trim().split("\n")[0].slice(0, 160);
        return "CARD (index only): " + name
            + (tags.length ? " [tags: " + tags.join(", ") + "]" : "")
            + (firstLine ? " — " + firstLine : "");
    }
    const blocks = [];
    blocks.push("NAME: " + name);
    const tags = normalizeTags(fields.tags);
    if (tags.length) blocks.push("TAGS: " + tags.join(", "));
    for (const key of ["description", "personality", "scenario", "first_mes", "mes_example",
        "system_prompt", "post_history_instructions", "creator_notes", "depth_prompt.prompt"]) {
        const value = String(fields[key] ?? "").trim();
        if (!value) continue;
        blocks.push(key.toUpperCase() + ":\n" + value);
    }
    const greetings = normalizeGreetings(fields.alternate_greetings);
    if (greetings.length) blocks.push("ALTERNATE_GREETINGS:\n" + greetings.map((g, i) => "[" + (i + 1) + "] " + g).join("\n"));
    if (fields.world) blocks.push("EMBEDDED_LOREBOOK: " + fields.world);
    return blocks.join("\n\n");
}

// ---------- Embedded lorebook ----------

// Entries (world-info shape) -> TavernCard V2 character_book. Mirrors the
// server's own conversion so an embedded book behaves like a linked one.
export function buildEmbeddedBook(bookName, entries) {
    const list = Array.isArray(entries) ? entries : Object.values(entries || {});
    const sorted = list
        .filter(e => e && typeof e === "object")
        .sort((a, b) => (Number(a.displayIndex ?? 0) - Number(b.displayIndex ?? 0)));
    return {
        name: String(bookName || "").trim() || "Embedded lorebook",
        entries: sorted.map((e, i) => ({
            id: Number.isFinite(Number(e.uid)) ? Number(e.uid) : i,
            keys: Array.isArray(e.key) ? e.key : (e.key ? [e.key] : []),
            secondary_keys: Array.isArray(e.keysecondary) ? e.keysecondary : [],
            comment: String(e.comment ?? ""),
            content: String(e.content ?? ""),
            constant: !!e.constant,
            selective: !!e.selective,
            insertion_order: Number.isFinite(Number(e.order)) ? Number(e.order) : 100,
            enabled: e.disable !== true,
            position: (Number(e.position) || 0) === 0 ? "before_char" : "after_char",
            use_regex: true,
            extensions: {
                position: Number(e.position) || 0,
                exclude_recursion: !!e.excludeRecursion,
                display_index: Number.isFinite(Number(e.displayIndex)) ? Number(e.displayIndex) : i,
                probability: e.probability ?? null,
                useProbability: !!e.useProbability,
                depth: Number(e.depth) || 4,
                selectiveLogic: Number(e.selectiveLogic) || 0,
                outlet_name: e.outletName ?? "",
                group: e.group ?? "",
                group_override: !!e.groupOverride,
                group_weight: e.groupWeight ?? null,
                prevent_recursion: !!e.preventRecursion,
                delay_until_recursion: !!e.delayUntilRecursion,
                scan_depth: e.scanDepth ?? null,
                match_whole_words: e.matchWholeWords ?? null,
                use_group_scoring: !!e.useGroupScoring,
                case_sensitive: e.caseSensitive ?? null,
                automation_id: e.automationId ?? "",
                role: e.role ?? null,
                vectorized: !!e.vectorized,
                sticky: e.sticky ?? null,
                cooldown: e.cooldown ?? null,
                delay: e.delay ?? null,
                match_persona_description: !!e.matchPersonaDescription,
                match_character_description: !!e.matchCharacterDescription,
                match_character_personality: !!e.matchCharacterPersonality,
                match_character_depth_prompt: !!e.matchCharacterDepthPrompt,
                match_scenario: !!e.matchScenario,
                match_creator_notes: !!e.matchCreatorNotes,
                triggers: Array.isArray(e.triggers) ? e.triggers : [],
                ignore_budget: !!e.ignoreBudget,
            },
        })),
    };
}
