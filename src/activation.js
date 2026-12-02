// Pure World Info activation simulation for the Simulate tab: given a lorebook
// and a block of scene text, which entries fire, in what order, at what cost.
// Literal key matching only (ST keys can be regex; the simulator says so).
import { estimateTokens } from "./helpers.js";

const keyList = (value) => (Array.isArray(value) ? value : (value ? String(value).split(",") : []))
    .map(k => String(k ?? "").trim()).filter(Boolean);

export function matchEntry(entry, text, { caseSensitive = false } = {}) {
    const hay = caseSensitive ? String(text ?? "") : String(text ?? "").toLowerCase();
    const pick = (k) => (caseSensitive ? String(k) : String(k).toLowerCase());
    const primary = keyList(entry.key).map(pick);
    const secondary = keyList(entry.keysecondary).map(pick);
    const hits = primary.filter(k => hay.includes(k));

    if (entry.constant) return { matched: true, via: "constant", hits };
    if (!hits.length) return { matched: false, via: "", hits };
    if (!secondary.length) return { matched: true, via: "primary", hits };

    const secHits = secondary.filter(k => hay.includes(k));
    const logic = Number(entry.selectiveLogic) || 0;
    if (logic === 1) return { matched: secHits.length < secondary.length, via: "not all secondary", hits };
    if (logic === 2) return { matched: secHits.length === 0, via: "no secondary", hits };
    if (logic === 3) return { matched: secHits.length === secondary.length, via: "all secondary", hits };
    return { matched: secHits.length > 0, via: "any secondary", hits };
}

// A single simulated generation turn.
export function simulateActivation(entries, text) {
    const list = Array.isArray(entries) ? entries : Object.values(entries || {});
    const results = list
        .filter(e => e && typeof e === "object")
        .map(e => {
            const m = matchEntry(e, text);
            return {
                uid: e.uid,
                title: String(e.comment ?? "").replace(/\s+[—–-]\s+LF (source|update)[\s\S]*$/, "").trim() || "(untitled)",
                keys: keyList(e.key),
                disabled: !!e.disable,
                constant: !!e.constant,
                position: Number(e.position) || 0,
                order: Number(e.order) || 100,
                displayIndex: Number(e.displayIndex) || 0,
                tokens: estimateTokens(e.content),
                content: String(e.content ?? ""),
                matched: m.matched && !e.disable,
                via: m.via,
                hits: m.hits,
            };
        })
        .sort((a, b) => (a.displayIndex - b.displayIndex));

    const active = results.filter(r => r.matched)
        .sort((a, b) => (a.order - b.order) || (a.displayIndex - b.displayIndex));
    const totalTokens = active.reduce((sum, r) => sum + r.tokens, 0);
    return {
        results,
        active,
        totalTokens,
        counts: {
            total: results.length,
            active: active.length,
            disabled: results.filter(r => r.disabled).length,
            constant: active.filter(r => r.constant).length,
            never: results.length - active.length,
        },
    };
}
