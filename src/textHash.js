// Pure, dependency-free string hash for provenance and staleness checks.
// 32-bit FNV-1a: stable across sessions and devices, cheap on long source text.
export function hashText(input) {
    const text = String(input ?? "");
    let hash = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) {
        hash ^= text.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash.toString(16).padStart(8, "0");
}
