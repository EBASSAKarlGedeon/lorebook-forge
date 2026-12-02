// Card drafts: the working copy of a card being authored.
//
// Kept in localStorage, NOT in extension_settings. The settings blob is synced
// between devices (settings.json goes through a per-key 3-way merge); a draft is
// a half-finished edit made on THIS device, so pushing it to the hub would mean
// a laptop's unsaved scratch sheet overwriting work done elsewhere. Same reason
// history.js lives in localStorage.
//
// Shape: { [projectId]: { fields, touchedAt, seedName } } where fields is the
// flat card-field map from cardData.js.
import { emptyCardFields } from "./cardData.js";

const KEY = "lorebook-forge:card-drafts:v1";
const MAX_BYTES = 2_000_000;

function readAll() {
    try {
        const raw = localStorage.getItem(KEY);
        if (!raw) return {};
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === "object" ? parsed : {};
    } catch (err) {
        console.warn("[lorebook-forge] Card drafts unreadable, starting clean:", err);
        return {};
    }
}

function writeAll(all) {
    try {
        localStorage.setItem(KEY, JSON.stringify(all));
        return true;
    } catch (err) {
        // Quota: drop the oldest drafts until it fits, then retry once.
        console.warn("[lorebook-forge] Card draft store full:", err);
        const ids = Object.keys(all).sort((a, b) => (all[a].touchedAt || 0) - (all[b].touchedAt || 0));
        while (ids.length) {
            delete all[ids.shift()];
            try {
                localStorage.setItem(KEY, JSON.stringify(all));
                return true;
            } catch { /* keep dropping */ }
        }
        return false;
    }
}

function byteLength(all) {
    try { return JSON.stringify(all).length * 2; } catch { return 0; }
}

/** The stored working copy for a project, or null. Always a full field map. */
export function getCardDraft(projectId = null) {
    const id = projectId || currentId();
    if (!id) return null;
    const rec = readAll()[id];
    if (!rec || !rec.fields) return null;
    return { ...emptyCardFields(), ...rec.fields };
}

/** Replace the working copy. Returns the stored fields. */
export function setCardDraft(fields, projectId = null) {
    const id = projectId || currentId();
    if (!id) return null;
    const all = readAll();
    const next = { ...emptyCardFields(), ...(fields || {}) };
    all[id] = { fields: next, touchedAt: Date.now(), seedName: all[id]?.seedName || "" };
    if (byteLength(all) > MAX_BYTES) {
        const ids = Object.keys(all).sort((a, b) => (all[a].touchedAt || 0) - (all[b].touchedAt || 0));
        while (ids.length > 1 && byteLength(all) > MAX_BYTES) delete all[ids.shift()];
    }
    writeAll(all);
    return next;
}

/** Merge a partial update into the working copy (one per keystroke). */
export function patchCardDraft(patch, projectId = null) {
    const current = getCardDraft(projectId) || emptyCardFields();
    return setCardDraft({ ...current, ...(patch || {}) }, projectId);
}

export function hasCardDraft(projectId = null) {
    return !!getCardDraft(projectId);
}

export function dropCardDraft(projectId = null) {
    const id = projectId || currentId();
    if (!id) return;
    const all = readAll();
    delete all[id];
    writeAll(all);
}

/** Move a draft from one project id to another (session clone / rename). */
export function copyCardDraft(fromId, toId) {
    const all = readAll();
    if (!fromId || !toId || !all[fromId]) return;
    all[toId] = { ...all[fromId], touchedAt: Date.now() };
    writeAll(all);
}

// The active project id lives in extension_settings (wizardSessionId), but this
// module must not import wizardData.js (wizardData imports nothing from here,
// but cardPanel does; a cycle would still resolve — cleaner to read the id from
// the DOM side instead). Callers normally pass the id explicitly.
let idProvider = () => null;
export function setCardDraftIdProvider(fn) {
    idProvider = typeof fn === "function" ? fn : () => null;
}
function currentId() {
    return idProvider();
}
