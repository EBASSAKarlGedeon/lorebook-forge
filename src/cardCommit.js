// The only module allowed to write character cards.
// Contract (see public/scripts + src/endpoints/characters.js):
// - updates go through POST /api/characters/merge-attributes, never /edit
//   (/edit rebuilds the card from flat fields and blanks everything omitted);
// - the merge is a deep merge, arrays are replaced wholesale;
// - /create takes multipart form data and returns the avatar filename;
// - the portrait is swapped afterwards with /edit-avatar.
import { getContext } from "../../../../extensions.js";
import { extensionName } from "./config.js";
import {
    fieldsFromCharacter, buildCardPatch, buildEmbeddedBook,
    normalizeTags, normalizeGreetings, validateCard,
} from "./cardData.js";
import { recordSnapshot, latestSnapshot } from "./history.js";

const log = (...args) => console.log("[" + extensionName + "]", ...args);

function headers(ctx, omitContentType = false) {
    if (typeof ctx.getRequestHeaders === "function") return ctx.getRequestHeaders({ omitContentType });
    return omitContentType ? {} : { "Content-Type": "application/json" };
}

async function postJson(path, body) {
    const ctx = getContext();
    const response = await fetch(path, {
        method: "POST",
        headers: headers(ctx),
        body: JSON.stringify(body),
    });
    if (!response.ok) {
        const detail = await response.text().catch(() => "");
        throw new Error(path + " failed: " + response.status + " " + detail.slice(0, 200));
    }
    return response;
}

export async function fetchCharacter(avatar) {
    const response = await postJson("/api/characters/get", { avatar_url: avatar });
    return response.json();
}

export function characterImageUrl(avatar) {
    if (!avatar) return "";
    const ctx = getContext();
    try {
        if (typeof ctx.getThumbnailUrl === "function") return ctx.getThumbnailUrl("avatar", avatar);
    } catch { /* fall through */ }
    return "/characters/" + encodeURIComponent(avatar);
}

// Cards the user can target, straight from the host's loaded list.
export function listCharacters() {
    const ctx = getContext();
    const list = Array.isArray(ctx.characters) ? ctx.characters : [];
    return list
        .filter(c => c && c.avatar)
        .map(c => ({
            avatar: c.avatar,
            name: String(c.name || c.avatar),
            tags: normalizeTags(c.data?.tags),
            bookEntries: Number(c.data?.character_book?.entries?.length) || 0,
        }))
        .sort((a, b) => a.name.localeCompare(b.name));
}

function createFormData(fields) {
    const form = new FormData();
    form.append("ch_name", String(fields.name || "").trim());
    form.append("description", fields.description || "");
    form.append("personality", fields.personality || "");
    form.append("scenario", fields.scenario || "");
    form.append("first_mes", fields.first_mes || "");
    form.append("mes_example", fields.mes_example || "");
    form.append("creator_notes", fields.creator_notes || "");
    form.append("creator", fields.creator || "");
    form.append("character_version", fields.character_version || "");
    form.append("system_prompt", fields.system_prompt || "");
    form.append("post_history_instructions", fields.post_history_instructions || "");
    form.append("tags", normalizeTags(fields.tags).join(", "));
    form.append("talkativeness", String(Number(fields.talkativeness ?? 0.5)));
    form.append("depth_prompt_prompt", fields["depth_prompt.prompt"] || "");
    form.append("depth_prompt_depth", String(Number(fields["depth_prompt.depth"] ?? 4)));
    form.append("depth_prompt_role", fields["depth_prompt.role"] || "system");
    for (const greeting of normalizeGreetings(fields.alternate_greetings)) {
        form.append("alternate_greetings", greeting);
    }
    form.append("extensions", JSON.stringify({
        talkativeness: Number(fields.talkativeness ?? 0.5),
        depth_prompt: {
            prompt: fields["depth_prompt.prompt"] || "",
            depth: Number(fields["depth_prompt.depth"] ?? 4),
            role: fields["depth_prompt.role"] || "system",
        },
    }));
    if (fields.world) form.append("world", String(fields.world));
    return form;
}

async function uploadPortrait(avatar, file) {
    const ctx = getContext();
    const form = new FormData();
    form.append("avatar", file, file.name || "avatar.png");
    form.append("avatar_url", avatar);
    const response = await fetch("/api/characters/edit-avatar", {
        method: "POST",
        headers: headers(ctx, true),
        body: form,
    });
    if (!response.ok) throw new Error("/api/characters/edit-avatar failed: " + response.status);
}

// Re-read the written card and compare the fields we sent. Network success is
// not proof the card was stored correctly.
export async function verifyCharacter(avatar, fields) {
    const raw = await fetchCharacter(avatar);
    const stored = fieldsFromCharacter(raw);
    const mismatches = [];
    for (const key of ["name", "description", "personality", "scenario", "first_mes", "mes_example"]) {
        const want = String(fields[key] ?? "").trim();
        const got = String(stored[key] ?? "").trim();
        if (want !== got) mismatches.push({ key, want: want.length, got: got.length });
    }
    const wantTags = normalizeTags(fields.tags);
    const gotTags = normalizeTags(stored.tags);
    if (JSON.stringify(wantTags) !== JSON.stringify(gotTags)) {
        mismatches.push({ key: "tags", want: wantTags, got: gotTags });
    }
    return { ok: mismatches.length === 0, mismatches, stored };
}

// Create a brand new card. Returns its avatar filename.
export async function createCharacter(fields, { portraitFile = null } = {}) {
    const errors = validateCard(fields).filter(i => i.level === "error");
    if (errors.length) throw new Error(errors[0].message);
    const ctx = getContext();
    const response = await fetch("/api/characters/create", {
        method: "POST",
        headers: headers(ctx, true),
        body: createFormData(fields),
    });
    if (!response.ok) {
        const detail = await response.text().catch(() => "");
        throw new Error("/api/characters/create failed: " + response.status + " " + detail.slice(0, 200));
    }
    const avatar = (await response.text()).trim();
    if (!avatar) throw new Error("Character was created but no avatar name was returned");
    if (portraitFile) await uploadPortrait(avatar, portraitFile);
    log("Created character", avatar);
    return avatar;
}

export async function restoreCardSnapshot(snapshot) {
    if (!snapshot || !snapshot.payload) throw new Error("Snapshot has no card payload");
    await postJson("/api/characters/merge-attributes", {
        avatar: snapshot.target,
        data: snapshot.payload,
    });
    const raw = await fetchCharacter(snapshot.target);
    log("Restored card snapshot for", snapshot.target, raw?.name || "");
    return snapshot.target;
}

/**
 * Write a card, creating it when the target has no avatar yet.
 * @param {object} fields flat card fields
 * @param {{target?: {avatar?: string, name?: string}, portraitFile?: File|null, book?: {name: string, entries: object[]}|null}} options
 */
export async function applyCard(fields, { target = null, portraitFile = null, book = null } = {}) {
    const errors = validateCard(fields).filter(i => i.level === "error");
    if (errors.length) throw new Error(errors[0].message);

    if (target && target.avatar) {
        const raw = await fetchCharacter(target.avatar);
        const current = fieldsFromCharacter(raw);
        const { data, top, changed } = buildCardPatch(current, fields);
        if (book) {
            data.character_book = buildEmbeddedBook(book.name, book.entries);
            changed.push("character_book");
        }
        if (!changed.length) {
            const verified = await verifyCharacter(target.avatar, fields);
            return { avatar: target.avatar, created: false, changed, verified, noop: true };
        }
        recordSnapshot({
            kind: "card",
            target: target.avatar,
            label: String(fields.name || target.name || target.avatar),
            payload: raw.data || raw,
        });
        await postJson("/api/characters/merge-attributes", {
            avatar: target.avatar,
            ...top,
            data,
        });
        const verified = await verifyCharacter(target.avatar, fields);
        log("Updated character", target.avatar, "fields:", changed.join(", ") || "(book only)");
        return { avatar: target.avatar, created: false, changed, verified };
    }

    const avatar = await createCharacter(fields, { portraitFile });
    if (book) {
        // The create payload cannot carry a book directly; link it afterwards.
        try {
            await postJson("/api/characters/merge-attributes", {
                avatar,
                data: { character_book: buildEmbeddedBook(book.name, book.entries) },
            });
        } catch (err) {
            log("Embedded book write failed after create:", err);
        }
    }
    const verified = await verifyCharacter(avatar, fields);
    return { avatar, created: true, changed: ["*"], verified };
}

// Last card snapshot for undo, if it belongs to this avatar.
export function lastCardSnapshot(avatar) {
    const snapshot = latestSnapshot(avatar);
    return snapshot && snapshot.kind === "card" ? snapshot : null;
}

// Bring an existing card PNG into the library and return its avatar name.
// The host's import route takes the file as "avatar" and the format as
// "file_type"; the character list is reloaded so the new card is targetable
// without a page refresh.
export async function importCharacterPng(file, { preservedName = "" } = {}) {
    if (!file) throw new Error("No file selected");
    const ctx = getContext();
    const form = new FormData();
    form.append("avatar", file, file.name || "card.png");
    form.append("file_type", "png");
    form.append("user_name", "");
    if (preservedName) form.append("preserved_name", preservedName);
    const response = await fetch("/api/characters/import", {
        method: "POST",
        headers: headers(ctx, true),
        body: form,
    });
    if (!response.ok) throw new Error("/api/characters/import failed: " + response.status);
    const data = await response.json();
    if (data.error || !data.file_name) throw new Error("Import returned no file name");
    log("Imported character", data.file_name);
    try {
        const { getCharacters } = await import("../../../../../script.js");
        if (typeof getCharacters === "function") await getCharacters();
    } catch (err) {
        console.warn("[" + extensionName + "] Character list refresh failed:", err);
    }
    return data.file_name;
}
