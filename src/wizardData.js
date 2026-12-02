// Wizard session storage: the ONLY module that reads/writes the wizard
// session in extension_settings. Stage 13: canon rules, sources, chat.
// Stage 21: multi-session — sessions live in wizardSessions[], the active
// one is pointed to by wizardSessionId. getWizardSession() keeps its exact
// signature (returns the ACTIVE session's wizard object), so every
// consumer is session-aware with zero changes.
import { extension_settings } from "../../../../extensions.js";
import { saveSettingsDebounced } from "../../../../../script.js";
import { extensionName, MODE_LOREBOOK, MODE_CHARACTER } from "./config.js";

// Migrate the pre-Stage-21 single wizard object (if present) into
// wizardSessions[0] and point the id at it. Idempotent.
function ensureSessions() {
    const s = extension_settings[extensionName];
    if (!Array.isArray(s.wizardSessions)) {
        s.wizardSessions = [];
        // Legacy single wizard (may be undefined on fresh installs) → session 0
        if (s.wizard && typeof s.wizard === "object") {
            s.wizardSessions.push({
                id: crypto.randomUUID(),
                name: "Main",
                createdAt: Date.now(),
                wizard: s.wizard,
            });
        }
        delete s.wizard;
    }
    if (!s.wizardSessions.length) {
        s.wizardSessions.push({
            id: crypto.randomUUID(),
            name: "Main",
            createdAt: Date.now(),
            wizard: { canonRules: "", sources: [], messages: [], lorebookTarget: "", proposals: [] },
        });
    }
    const valid = s.wizardSessions.some(sess => sess.id === s.wizardSessionId);
    if (!valid) s.wizardSessionId = s.wizardSessions[0].id;
}

// Normalize one session's wizard object (missing fields filled, wrong
// types reset) — same job getWizardSession did pre-Stage-21.
function normalizeWizard(w) {
    if (!w || typeof w !== "object") w = {};
    if (typeof w.canonRules !== "string") w.canonRules = "";
    if (!Array.isArray(w.sources)) w.sources = [];
    if (!Array.isArray(w.messages)) w.messages = [];
    if (typeof w.lorebookTarget !== "string") w.lorebookTarget = "";
    if (!Array.isArray(w.proposals)) w.proposals = [];
    // Proposals predating the card editor are entry cards.
    for (const p of w.proposals) {
        if (p && p.kind !== "field") p.kind = "entry";
    }
    // Authoring focus: what this project is building. Pre-Lore-Foundry
    // sessions were lorebook-only, which stays the default.
    if (w.mode !== MODE_CHARACTER) w.mode = MODE_LOREBOOK;
    if (!w.cardTarget || typeof w.cardTarget !== "object") {
        w.cardTarget = { avatar: "", name: "" };
    }
    // Card drafts are kept outside the (synced) settings blob — see cardDrafts.js.
    if ("cardDraft" in w) delete w.cardDraft;
    // Messages predating edit/delete have no id. Assign one so the chat's
    // proposal lookup (byId.get(m.id)) and the message tools work.
    for (const m of w.messages) {
        if (m && !m.id) m.id = crypto.randomUUID();
    }
    return w;
}

export function getWizardSession() {
    ensureSessions();
    const s = extension_settings[extensionName];
    const sess = s.wizardSessions.find(sess => sess.id === s.wizardSessionId);
    sess.wizard = normalizeWizard(sess.wizard);
    return sess.wizard;
}

// The id of the ACTIVE session. drafts.js stamps entries with this and
// filters the deck by it, so a session switch shows only its own entries.
export function getActiveSessionId() {
    ensureSessions();
    return extension_settings[extensionName].wizardSessionId;
}

// ---------- Session management (Stage 21) ----------

export function listWizardSessions() {
    ensureSessions();
    const s = extension_settings[extensionName];
    return s.wizardSessions.map(sess => ({
        id: sess.id,
        name: sess.name,
        createdAt: sess.createdAt,
        active: sess.id === s.wizardSessionId,
        mode: sess.wizard?.mode === MODE_CHARACTER ? MODE_CHARACTER : MODE_LOREBOOK,
        cardTarget: sess.wizard?.cardTarget?.name || "",
        sources: sess.wizard?.sources?.length || 0,
        messages: sess.wizard?.messages?.length || 0,
        proposals: sess.wizard?.proposals?.length || 0,
    }));
}

// Create a new empty session and make it active. Returns its id.
export function createWizardSession(name, { mode = MODE_LOREBOOK } = {}) {
    ensureSessions();
    const s = extension_settings[extensionName];
    const sess = {
        id: crypto.randomUUID(),
        name: String(name || `Project ${s.wizardSessions.length + 1}`).trim() || `Project ${s.wizardSessions.length + 1}`,
        createdAt: Date.now(),
        wizard: {
            mode: mode === MODE_CHARACTER ? MODE_CHARACTER : MODE_LOREBOOK,
            canonRules: "", sources: [], messages: [], lorebookTarget: "", proposals: [],
            cardTarget: { avatar: "", name: "" },
        },
    };
    s.wizardSessions.push(sess);
    s.wizardSessionId = sess.id;
    saveSettingsDebounced();
    return sess.id;
}

// Switch the active session. No-op (returns false) when id is unknown or
// already active. Caller re-renders on true.
export function switchWizardSession(id) {
    ensureSessions();
    const s = extension_settings[extensionName];
    if (s.wizardSessionId === id) return false;
    if (!s.wizardSessions.some(sess => sess.id === id)) return false;
    s.wizardSessionId = id;
    saveSettingsDebounced();
    return true;
}

// Delete a session (never the last one). Switches to the first remaining
// when deleting the active one. Also drops that session's UNCOMMITTED staged
// entries — committed entries already live in a lorebook, so they stay for
// provenance. The draft pruning is done directly on extension_settings here
// (NOT via drafts.js) to avoid a wizardData ↔ drafts import cycle.
export function deleteWizardSession(id) {
    ensureSessions();
    const s = extension_settings[extensionName];
    if (s.wizardSessions.length <= 1) return false;
    const i = s.wizardSessions.findIndex(sess => sess.id === id);
    if (i === -1) return false;
    const wasActive = s.wizardSessionId === id;
    s.wizardSessions.splice(i, 1);
    if (wasActive) s.wizardSessionId = s.wizardSessions[0].id;

    const drafts = Array.isArray(s.drafts) ? s.drafts : [];
    const keep = drafts.filter(d => !(d.sessionId === id && !d.committedTo));
    if (keep.length !== drafts.length) {
        s.drafts = keep;
        console.log(`[${extensionName}] Session deleted — removed ${drafts.length - keep.length} uncommitted entr${drafts.length - keep.length === 1 ? "y" : "ies"}`);
    }

    saveSettingsDebounced();
    return true;
}

// Rename a session. Returns the new name (caller re-renders).
export function renameWizardSession(id, name) {
    ensureSessions();
    const sess = extension_settings[extensionName].wizardSessions.find(sess => sess.id === id);
    if (!sess) return null;
    sess.name = String(name ?? "").trim() || sess.name;
    saveSettingsDebounced();
    return sess.name;
}

export function setCanonRules(text) {
    const w = getWizardSession();
    w.canonRules = String(text ?? "");
    saveSettingsDebounced();
}

export function addSource({ title, text, lorebook }) {
    const w = getWizardSession();
    if (!String(text ?? "").trim()) throw new Error("Source text is empty");
    const source = {
        id: crypto.randomUUID(),
        title: String(title || "Untitled source").trim(),
        text: String(text ?? ""),
        active: true, // included in AI context (deck checkbox)
        addedAt: Date.now(),
    };
    // Imported lorebooks keep their entries + per-entry context modes, so the
    // entry browser can rebuild source.text without re-reading the book.
    if (lorebook && Array.isArray(lorebook.entries)) {
        source.lorebook = {
            name: String(lorebook.name || title || "").trim(),
            entries: lorebook.entries,
            modes: { ...(lorebook.modes || {}) },
        };
    }
    w.sources.unshift(source);
    saveSettingsDebounced();
    return source;
}

// Replace the generated context text + mode map of an imported lorebook.
// drafts.js owns text building; this only stores the result on the session.
export function updateLorebookSource(id, { text, modes }) {
    const w = getWizardSession();
    const source = w.sources.find(s => s.id === id);
    if (!source?.lorebook) return false;
    source.text = String(text ?? source.text);
    source.lorebook.modes = { ...(modes || {}) };
    saveSettingsDebounced();
    return true;
}

export function deleteSource(id) {
    const w = getWizardSession();
    const i = w.sources.findIndex(s => s.id === id);
    if (i !== -1) {
        w.sources.splice(i, 1);
        saveSettingsDebounced();
    }
}

// Flip a source in/out of the AI context (deck checkbox). Returns the new state.
export function toggleSourceActive(id) {
    const w = getWizardSession();
    const s = w.sources.find(s => s.id === id);
    if (!s) return null;
    s.active = s.active === false; // undefined counts as active
    saveSettingsDebounced();
    return s.active;
}

export function activeSources() {
    return getWizardSession().sources.filter(s => s.active !== false);
}

// ---------- Chat history (Stage 13) ----------

export function pushWizardMessage(role, text) {
    const w = getWizardSession();
    const msg = {
        id: crypto.randomUUID(),
        role: role === "assistant" ? "assistant" : "user",
        text: String(text ?? ""),
        ts: Date.now(),
    };
    w.messages.push(msg);
    saveSettingsDebounced();
    return msg;
}

export function clearWizardMessages() {
    const w = getWizardSession();
    w.messages = [];
    w.proposals = [];
    saveSettingsDebounced();
}

// ---------- Message edit / delete (UI #2) ----------

// Replace a message's text in place. The transcript is sent to the model
// as-is, so an edit changes what later replies see.
export function editWizardMessage(id, text) {
    const w = getWizardSession();
    const m = w.messages.find(m => m.id === id);
    if (!m) return null;
    m.text = String(text ?? "");
    saveSettingsDebounced();
    return m;
}

// Remove a message. Its pending/rejected proposals go with it (they were
// anchored to that bubble); accepted proposals survive and simply lose their
// msgId — their entry is already saved, so the card has nothing left to do.
export function deleteWizardMessage(id) {
    const w = getWizardSession();
    const i = w.messages.findIndex(m => m.id === id);
    if (i === -1) return false;
    w.messages.splice(i, 1);
    w.proposals = w.proposals.filter(p => {
        if (p.msgId !== id) return true;
        if (p.status === "accepted") {
            p.msgId = "";
            return true;
        }
        return false;
    });
    saveSettingsDebounced();
    return true;
}

export function setLorebookTarget(name) {
    const w = getWizardSession();
    w.lorebookTarget = String(name ?? "").trim();
    if (w.lorebookTarget) w.mode = MODE_LOREBOOK;
    saveSettingsDebounced();
}

// ---------- Authoring focus (Lore Foundry) ----------

export function getMode() {
    return getWizardSession().mode || MODE_LOREBOOK;
}

export function setMode(mode) {
    const w = getWizardSession();
    w.mode = mode === MODE_CHARACTER ? MODE_CHARACTER : MODE_LOREBOOK;
    saveSettingsDebounced();
    return w.mode;
}

// Which card this project authors. avatar "" = a card that does not exist yet.
export function getCardTarget() {
    return getWizardSession().cardTarget || { avatar: "", name: "" };
}

export function setCardTarget({ avatar = "", name = "" } = {}) {
    const w = getWizardSession();
    w.cardTarget = { avatar: String(avatar || "").trim(), name: String(name || "").trim() };
    if (w.cardTarget.avatar || w.cardTarget.name) w.mode = MODE_CHARACTER;
    saveSettingsDebounced();
    return w.cardTarget;
}

// ---------- Provenance (feature E) ----------
// Stored in extension_settings so the receipt travels with the session.
export function getProvenance(lorebookName) {
    const all = extension_settings[extensionName].provenance;
    if (!all || typeof all !== "object") return {};
    return all[String(lorebookName || "")] || {};
}

export function setProvenance(lorebookName, uid, record) {
    const s = extension_settings[extensionName];
    if (!s.provenance || typeof s.provenance !== "object") s.provenance = {};
    const key = String(lorebookName || "");
    if (!s.provenance[key]) s.provenance[key] = {};
    if (record) s.provenance[key][String(uid)] = record;
    else delete s.provenance[key][String(uid)];
    saveSettingsDebounced();
}

// ---------- Entry proposals (Stage 14) ----------

// Adds extracted items as pending proposals. Two kinds share the queue:
//   entry - a lorebook entry (action new|update, title, keys, content)
//   field - a single character-card field (field, value)
// Dedupe: an item identical to a pending or accepted proposal is skipped. A
// pending proposal with the same identity (title, or field key) but different
// wording is superseded - marked rejected, so only the newest stays open.
// Returns the proposals created.
export function addWizardProposals(items, msgId) {
    const w = getWizardSession();
    const created = [];
    for (const e of items || []) {
        const isField = e?.kind === "field" && String(e?.field ?? "").trim() !== "";
        const content = String(e?.content ?? "").trim();
        const value = typeof e?.value === "number" ? e.value : String(e?.value ?? "").trim();
        if (!isField && !content) continue;

        const card = isField
            ? {
                kind: "field",
                id: crypto.randomUUID(),
                msgId: String(msgId || ""),
                field: String(e.field).trim(),
                value,
                quote: String(e?.quote ?? "").trim(),
                status: "pending",
                createdAt: Date.now(),
            }
            : {
                kind: "entry",
                id: crypto.randomUUID(),
                msgId: String(msgId || ""),
                action: e?.action === "update" ? "update" : "new",
                target: String(e?.target ?? "").trim(),
                title: String(e?.title || "Untitled").trim(),
                keys: Array.isArray(e?.keys) ? e.keys.map(k => String(k).trim()).filter(Boolean) : [],
                content,
                quote: String(e?.quote ?? "").trim(),
                status: "pending",
                createdAt: Date.now(),
            };

        const identity = p => (p.kind === "field" ? "field:" + p.field : "entry:" + p.title);
        const bodyOf = p => JSON.stringify(p.kind === "field" ? p.value : p.content);
        const sameAsKept = w.proposals.some(p =>
            (p.status === "pending" || p.status === "accepted") &&
            identity(p) === identity(card) && bodyOf(p) === bodyOf(card));
        if (sameAsKept) continue;

        for (const p of w.proposals) {
            if (p.status === "pending" && identity(p) === identity(card) && bodyOf(p) !== bodyOf(card)) {
                p.status = "rejected"; // superseded by this newer wording
            }
        }

        w.proposals.push(card);
        created.push(card);
    }
    saveSettingsDebounced();
    return created;
}

// Pending card-field proposals, oldest first, optionally for one field key.
export function cardFieldProposals(field = null) {
    return getWizardSession().proposals
        .filter(p => p.kind === "field" && p.status === "pending" && (!field || p.field === field))
        .sort((a, b) => a.createdAt - b.createdAt);
}

// Every proposal, newest first, for the Proposals pane.
export function listWizardProposals({ kind = null, status = null } = {}) {
    return getWizardSession().proposals
        .filter(p => (kind ? p.kind === kind : true) && (status ? p.status === status : true))
        .slice()
        .sort((a, b) => b.createdAt - a.createdAt);
}

export function updateWizardProposal(id, status) {
    const w = getWizardSession();
    const p = w.proposals.find(p => p.id === id);
    if (p) {
        p.status = status;
        saveSettingsDebounced();
    }
    return p;
}