// Pure text diffing for the review UI: line and word level. No host imports.
// Used by entry update previews and the card field diff. Never mutates input.

const MAX_CELLS = 900_000; // LCS table guard — bigger inputs fall back to a block diff

function opsFor(a, b) {
    const n = a.length;
    const m = b.length;
    const blockFallback = () => a.map(t => ({ type: "del", text: t }))
        .concat(b.map(t => ({ type: "add", text: t })));

    if (!n || !m) return blockFallback();
    if ((n + 1) * (m + 1) > MAX_CELLS) return blockFallback();

    // dp[i][j] = LCS length of a[i..] and b[j..]
    const dp = new Uint16Array((n + 1) * (m + 1));
    for (let i = n - 1; i >= 0; i--) {
        for (let j = m - 1; j >= 0; j--) {
            dp[i * (m + 1) + j] = a[i] === b[j]
                ? dp[(i + 1) * (m + 1) + j + 1] + 1
                : Math.max(dp[(i + 1) * (m + 1) + j], dp[i * (m + 1) + j + 1]);
        }
    }

    const ops = [];
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
        if (a[i] === b[j]) {
            ops.push({ type: "same", text: a[i] });
            i++;
            j++;
        } else if (dp[(i + 1) * (m + 1) + j] >= dp[i * (m + 1) + j + 1]) {
            ops.push({ type: "del", text: a[i] });
            i++;
        } else {
            ops.push({ type: "add", text: b[j] });
            j++;
        }
    }
    while (i < n) ops.push({ type: "del", text: a[i++] });
    while (j < m) ops.push({ type: "add", text: b[j++] });
    return ops;
}

export function toLines(text) {
    return String(text ?? "").split("\r\n").join("\n").split("\n");
}

// Line diff. Returns [{type: "same"|"add"|"del", text}].
export function diffLines(before, after) {
    return opsFor(toLines(before), toLines(after));
}

// Word-ish diff for a single paragraph: keeps whitespace so the rendered
// inline result can be rebuilt verbatim.
const WORD_RE = /[A-Za-z0-9_'’-]+|[^A-Za-z0-9_\s]+|\s+/g;

export function diffWords(before, after) {
    const a = String(before ?? "").match(WORD_RE) || [];
    const b = String(after ?? "").match(WORD_RE) || [];
    return opsFor(a, b);
}

export function diffStats(ops) {
    let added = 0;
    let removed = 0;
    for (const op of ops) {
        if (op.type === "add") added++;
        else if (op.type === "del") removed++;
    }
    return { added, removed, changed: added + removed };
}

// Share of the old text that survives (0..1) — a cheap "how invasive" number.
export function overlapRatio(ops) {
    let same = 0;
    let total = 0;
    for (const op of ops) {
        if (op.type === "same") same++;
        if (op.type === "same" || op.type === "del") total++;
    }
    return total ? same / total : 1;
}
