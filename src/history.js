// Undo history for every write the Studio performs.
// Stored in localStorage on purpose: snapshots are large and device-specific,
// and settings.json is synced between devices — this must never bloat it.
const KEY = "lorebook-forge:history:v1";
const MAX_RECORDS = 24;
const MAX_BYTES = 3_000_000;

let cache = null;

function readStore() {
    if (cache) return cache;
    try {
        const raw = window.localStorage.getItem(KEY);
        const parsed = raw ? JSON.parse(raw) : null;
        cache = Array.isArray(parsed) ? parsed : [];
    } catch (err) {
        console.warn("[lorebook-forge] History store unreadable, starting empty:", err);
        cache = [];
    }
    return cache;
}

function writeStore(list) {
    cache = list;
    try {
        window.localStorage.setItem(KEY, JSON.stringify(list));
    } catch (err) {
        // Quota: drop the oldest half and retry once, then give up quietly.
        const trimmed = list.slice(Math.ceil(list.length / 2));
        cache = trimmed;
        try { window.localStorage.setItem(KEY, JSON.stringify(trimmed)); } catch { /* ignore */ }
        console.warn("[lorebook-forge] History quota reached, trimmed snapshots:", err);
    }
}

const sizeOf = (list) => {
    try { return JSON.stringify(list).length; } catch { return 0; }
};

export function recordSnapshot({ kind, target, label, payload, state }) {
    if (!target) return null;
    const record = {
        id: crypto.randomUUID(),
        kind,
        target: String(target),
        label: String(label || ""),
        at: Date.now(),
        payload,
        state: state || null,
    };
    const list = readStore().filter(r => r.id !== record.id);
    list.push(record);
    while (list.length > MAX_RECORDS) list.shift();
    while (list.length > 1 && sizeOf(list) > MAX_BYTES) list.shift();
    writeStore(list);
    return record;
}

export function listSnapshots(target = null) {
    const list = readStore();
    return (target ? list.filter(r => r.target === target) : list).slice().reverse();
}

export function getSnapshot(id) {
    return readStore().find(r => r.id === id) || null;
}

export function latestSnapshot(target) {
    const list = listSnapshots(target);
    return list.length ? list[0] : null;
}

export function dropSnapshot(id) {
    writeStore(readStore().filter(r => r.id !== id));
}
