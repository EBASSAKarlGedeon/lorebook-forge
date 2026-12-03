// Card tab (Lore Foundry): the character-card authoring surface.
// The working copy is a device-local draft (cardDrafts.js). Every keystroke patches
// it and updates the status dots in place — the editor is never re-rendered
// under the cursor. Full re-renders happen only on structural events: load,
// revert, apply, undo, accepting a wizard proposal, switching target.
import { extensionName, MODE_CHARACTER } from "./config.js";
import { escapeHtml, icon, estimateTokens } from "./helpers.js";
import {
    getWizardSession, getActiveSessionId, getMode, setMode, getCardTarget, setCardTarget,
    cardFieldProposals, updateWizardProposal,
} from "./wizardData.js";
import { getCardDraft, setCardDraft, patchCardDraft, setCardDraftIdProvider } from "./cardDrafts.js";
import {
    CARD_FIELDS, CARD_FIELD_GROUPS, CARD_FIELD_BY_KEY, emptyCardFields, fieldsFromCharacter,
    fieldEquals, validateCard, cardTokenCost, withField, normalizeTags, normalizeGreetings, diffCardFields,
} from "./cardData.js";
import {
    fetchCharacter, characterImageUrl, applyCard, restoreCardSnapshot, lastCardSnapshot,
} from "./cardCommit.js";
import { listLorebooks, loadLorebookEntries } from "./wiData.js";
import { diffLines, diffStats } from "./diff.js";
import { dropSnapshot } from "./history.js";

// Drafts are keyed by project id; the panel always works on the active one.
setCardDraftIdProvider(() => getActiveSessionId());

let portraitFile = null;
let showDiff = false;
let embedName = "";
let baseline = null; // flat fields of the card as stored, for diffs + "revert"
let baselineFromCard = false;
let bound = false;

const status = (text) => $("#lf_studio_status").text(text);
const pane = () => document.getElementById("lf_card_pane");

function keybindsHint() {
    return "";
}

// ---------- Rendering ----------

export async function renderCardPane() {
    if (!pane()) return;
    bindEvents();
    const body = $("#lf_card_body");
    if (getMode() !== MODE_CHARACTER) {
        body.html(
            '<div class="lf-pane-empty">'
            + '<div class="lf-reader-empty-icon">' + icon("user") + "</div>"
            + "<h3>Character mode</h3>"
            + "<p>This project is focused on a lorebook. Switch the header to <b>Character</b><br>to author or update a character card, and the Lorebook tab keeps building the book.</p>"
            + '<button id="lf_card_goto_character" class="menu_button lf-btn-primary" type="button">' + icon("user") + "Switch to Character mode</button>"
            + "</div>"
        );
        return;
    }

    const w = getWizardSession();
    const target = getCardTarget();
    let draft = getCardDraft();
    let rolled = "";

    // First visit: seed the working copy from the card (or an empty sheet).
    if (!draft) {
        if (baseline) {
            rolled = "kept";
        } else if (target.avatar) {
            try {
                const raw = await fetchCharacter(target.avatar);
                baseline = fieldsFromCharacter(raw);
                baselineFromCard = true;
                draft = setCardDraft(baseline);
                rolled = "loaded";
            } catch (err) {
                console.error("[" + extensionName + "] Card seed failed:", err);
                rolled = "failed";
            }
        }
        if (!draft) {
            draft = setCardDraft({ ...emptyCardFields(), name: target.name || "" });
            rolled = rolled || "blank";
        }
    } else if (!baseline && target.avatar) {
        // Session restored: recover the stored baseline for diffs.
        try {
            const raw = await fetchCharacter(target.avatar);
            baseline = fieldsFromCharacter(raw);
            baselineFromCard = true;
        } catch (err) { console.warn("[" + extensionName + "] Baseline unavailable:", err); }
    }

    if (!baseline) baseline = emptyCardFields();

    if (target.avatar && draft.name && draft.name !== target.name) {
        // Keep the pill in sync with an edited name after a reload.
    }

    const issues = validateCard(draft);
    const cost = cardTokenCost(draft);
    const proposals = cardFieldProposals();
    const pill = target.avatar
        ? (baseline ? "Editing existing card" : "Editing card")
        : "New card — will be created on apply";

    body.html(
        '<div class="lf-card-toolbar">'
        + targetBlock(target, draft)
        + '<div class="lf-card-actions">'
        + '<button id="lf_card_load" class="lf-ghost-btn" type="button" title="Re-read the card and replace the working copy">' + icon("reset", "lf-ic-sm") + "Load from card</button>"
        + '<button id="lf_card_blank" class="lf-ghost-btn" type="button" title="Start an empty card sheet">' + icon("plus", "lf-ic-sm") + "New blank</button>"
        + '<button id="lf_card_revert" class="lf-ghost-btn" type="button" title="Drop every unsaved change">' + icon("reset", "lf-ic-sm") + "Revert</button>"
        + '<button id="lf_card_undo" class="lf-ghost-btn" type="button" title="Restore the card from the last snapshot before an apply">' + icon("bookmark", "lf-ic-sm") + "Undo last apply</button>"
        + "</div>"
        + "</div>"
        + '<div class="lf-card-subtoolbar">'
        + '<span class="lf-card-pill">' + escapeHtml(pill) + "</span>"
        + '<span class="lf-card-metric">' + icon("database", "lf-ic-sm") + "~" + cost.total.toLocaleString() + " tok</span>"
        + '<span class="lf-card-metric">' + draft.alternate_greetings.length + " greetings</span>"
        + '<span class="lf-card-metric">' + normalizeTags(draft.tags).length + " tags</span>"
        + (proposals.length ? '<span class="lf-card-metric lf-card-props">' + icon("sparkles", "lf-ic-sm") + proposals.length + " wizard suggestion" + (proposals.length === 1 ? "" : "s") + "</span>" : "")
        + '<span class="lf-card-grow"></span>'
        + '<label class="lf-card-toggle"><input id="lf_card_diff_toggle" type="checkbox"' + (showDiff ? " checked" : "") + " /> Show diff</label>"
        + "</div>"
        + embedBar(w, target)
        + validationStrip(issues)
        + '<div class="lf-card-main">'
        + fieldIndex(draft)
        + '<div class="lf-card-editor">' + CARD_FIELDS.map(f => editorBlock(f, draft)).join("") + "</div>"
        + "</div>"
        + (rolled === "failed" ? '<div class="lf-card-warn">Could not read the card — the sheet starts empty. Check the console.</div>' : "")
    );

    applyPortraitLabel();

// The action bar lives in the pane, below the scrolling body: pinned at the
// bottom of the column instead of floating over the fields it would cover.
pane().querySelectorAll(":scope > .lf-card-footer").forEach(node => node.remove());
$(footerBarHtml(w, target, issues)).appendTo(pane());
    fitIndexHeight();
}

function targetBlock(target, draft) {
    const has = !!target.avatar;
    const src = has ? characterImageUrl(target.avatar) : "";
    const initials = escapeHtml((String(draft.name || "?").trim()[0] || "?").toUpperCase());
    return '<div class="lf-card-target">'
        + (has
            ? '<img class="lf-card-thumb" src="' + escapeHtml(src) + '" alt="" loading="lazy">'
            : '<div class="lf-card-thumb lf-card-thumb-empty">' + initials + "</div>")
        + '<div class="lf-card-target-meta">'
        + '<div class="lf-card-target-name">' + (has ? escapeHtml(target.name || target.avatar) : "Untitled card") + "</div>"
        + '<div class="lf-card-target-file">' + (has ? escapeHtml(target.avatar) : "not created yet") + "</div>"
        + "</div>"
        + '<label class="lf-card-portrait" title="Replace the portrait"><input id="lf_card_portrait_input" type="file" accept="image/png,image/jpeg,image/webp" hidden>'
        + '<button id="lf_card_portrait_btn" class="lf-ghost-btn" type="button">' + icon("image", "lf-ic-sm") + '<span id="lf_card_portrait_label">Portrait</span></button></label>'
        + "</div>";
}

function applyPortraitLabel() {
    if (portraitFile) {
        $("#lf_card_portrait_label").text(portraitFile.name || "image");
    }
}

function embedBar(w, target) {
    const book = embedName || w.lorebookTarget || "";
    return '<div class="lf-card-embedbar">'
        + '<label class="lf-card-toggle" title="Copy the lorebook entries into the card as character_book">'
        + '<input id="lf_card_embed" type="checkbox"' + (book ? " checked" : "") + (book ? "" : " disabled") + " /> Embed lorebook</label>"
        + '<select id="lf_card_embed_book" class="text_pole lf-select lf-select-sm"' + (book ? "" : " disabled") + ">"
        + (book ? '<option value="' + escapeHtml(book) + '" selected>' + escapeHtml(book) + "</option>" : '<option value="">no lorebook target</option>')
        + "</select>"
        + '<span class="lf-card-hint" title="Embedding writes data.character_book into the card; the standalone lorebook stays the source of truth.">Writes <code>data.character_book</code>; the lorebook stays canonical.</span>'
        + "</div>";
}

function validationStrip(issues) {
    if (!issues.length) return '<div class="lf-card-valid ok">' + icon("checkCircle", "lf-ic-sm") + "Card passes validation.</div>";
    // One line per issue: a run-on sentence of four warnings is unreadable.
    const shown = issues.slice(0, 2);
    const more = issues.length - shown.length;
    return '<ul class="lf-card-valid" role="list">'
        + shown.map(i => '<li class="lf-card-issue ' + i.level + '">' + (i.level === "error" ? icon("alert", "lf-ic-sm") : icon("checkCircle", "lf-ic-sm")) + '<span>' + escapeHtml(i.message) + "</span></li>").join("")
        + (more > 0 ? '<li class="lf-card-issue more"><span>+' + more + " more to fix</span></li>" : "")
        + "</ul>";
}

function fieldIndex(draft) {
    const rows = CARD_FIELD_GROUPS.map(group => {
        const fields = CARD_FIELDS.filter(f => f.group === group.id);
        if (!fields.length) return "";
        return '<div class="lf-index-group"><div class="lf-index-group-label">' + escapeHtml(group.label) + "</div>"
            + fields.map(f => {
                const changed = baseline ? !fieldEquals(f.key, baseline[f.key], draft[f.key]) : false;
                const proposed = cardFieldProposals(f.key).length > 0;
                const value = draft[f.key];
                const tokens = estimateTokens(Array.isArray(value) ? value.join("\n") : value);
return '<button class="lf-card-index-row' + (changed ? " changed" : "") + (proposed ? " proposed" : "") + '" type="button" data-field="' + escapeHtml(f.key) + '" title="' + escapeHtml(f.label + " — " + tokens + " tokens") + (changed ? " · changed" : "") + (proposed ? " · wizard suggestion waiting" : "") + '">'
+ '<span class="lf-idx-check" aria-hidden="true">' + (changed || proposed ? icon(proposed ? "sparkles" : "check", "lf-ic-sm") : "") + "</span>"
+ '<span class="lf-idx-label">' + escapeHtml(f.label) + "</span>"
+ '<span class="lf-idx-tok lf-mono">' + (tokens || "") + "</span>"
+ "</button>";
            }).join("")
            + "</div>";
    }).join("");
    return '<aside class="lf-card-index">' + rows + "</aside>";
}
// The index is a sticky column inside the scrolling body. Its height cannot be a
// viewport calc: the chrome above it (toolbar, embed bar, validation list) grows
// and shrinks per mode, and an over-tall index gets clipped by the body.
function fitIndexHeight() {
    const bodyEl = document.getElementById("lf_card_body");
    const mainEl = bodyEl?.querySelector(".lf-card-main");
    const indexEl = mainEl?.querySelector(".lf-card-index");
    if (!bodyEl || !mainEl || !indexEl) return;
    let used = 0;
    for (const child of bodyEl.children) {
        if (child === mainEl) break;
        used += child.getBoundingClientRect().height + 8;
    }
    indexEl.style.maxHeight = Math.max(160, bodyEl.clientHeight - used - 8) + "px";
}

function footerBarHtml(w, target, issues) {
  const hint = issues.length
    ? issues.length + (issues.length === 1 ? " thing" : " things") + " to fix first"
    : (target.avatar ? "Unsaved changes stay in this device's draft" : "Nothing is written until you create the card");
  const title = target.avatar
    ? "Writes the changed fields through /api/characters/merge-attributes, then re-reads the card to verify. A snapshot is kept for undo."
    : "Creates the card through /api/characters/create, then re-reads it to verify.";
  return '<div class="lf-card-footer">'
    + '<button id="lf_card_apply" class="menu_button lf-btn-primary" type="button" title="' + title + '">' + icon(target.avatar ? "check" : "plus") + (target.avatar ? "Apply to card" : "Create card") + "</button>"
    + '<span class="lf-card-footer-hint">' + hint + "</span>"
    + "</div>";
}


function editorBlock(f, draft) {
    const value = draft[f.key];
    const changed = baseline ? !fieldEquals(f.key, baseline[f.key], draft[f.key]) : false;
    const proposals = cardFieldProposals(f.key);
    const id = "lf_card_f_" + f.key.replace(/[^a-z0-9]/gi, "_");
    let input = "";

    if (f.kind === "greetings") {
        input = '<textarea id="' + id + '" class="text_pole lf-card-input lf-card-textarea" rows="' + (f.rows || 6) + '" data-field="' + escapeHtml(f.key) + '" placeholder="One greeting per line">' + escapeHtml(normalizeGreetings(value).join("\n")) + "</textarea>";
    } else if (f.kind === "tags") {
        input = '<input id="' + id + '" class="text_pole lf-card-input" type="text" data-field="' + escapeHtml(f.key) + '" value="' + escapeHtml(normalizeTags(value).join(", ")) + '" placeholder="npc, romance, mystery" />';
    } else if (f.kind === "select") {
        input = '<select id="' + id + '" class="text_pole lf-card-input lf-select" data-field="' + escapeHtml(f.key) + '">'
            + f.options.map(([val, label]) => '<option value="' + escapeHtml(val) + '"' + (val === value ? " selected" : "") + ">" + escapeHtml(label) + "</option>").join("")
            + "</select>";
    } else if (f.kind === "number") {
        input = '<input id="' + id + '" class="text_pole lf-card-input lf-card-number" type="number" data-field="' + escapeHtml(f.key) + '" value="' + Number(value) + '" min="' + (f.min ?? 0) + '" max="' + (f.max ?? 100) + '" step="' + (f.step ?? 1) + '" />';
    } else if (f.kind === "lorebook") {
        input = '<div class="lf-card-lorebook-note">The embedded book is written from the project lorebook target above.</div>';
    } else if (f.kind === "line") {
        input = '<input id="' + id + '" class="text_pole lf-card-input" type="text" data-field="' + escapeHtml(f.key) + '" value="' + escapeHtml(String(value ?? "")) + '" />';
    } else {
        input = '<textarea id="' + id + '" class="text_pole lf-card-input lf-card-textarea" rows="' + (f.rows || 4) + '" data-field="' + escapeHtml(f.key) + '">' + escapeHtml(String(value ?? "")) + "</textarea>";
    }

    const propHtml = proposals.map(p => '<div class="lf-card-prop" data-id="' + escapeHtml(p.id) + '">'
        + '<span class="lf-prop-ico">' + icon("sparkles", "lf-ic-sm") + "</span>"
        + '<span class="lf-prop-value">' + escapeHtml(String(p.value ?? "").slice(0, 400)) + "</span>"
        + '<button class="lf-ghost-btn lf-prop-apply" type="button">Apply</button>'
        + '<button class="lf-icon-btn lf-prop-dismiss" type="button" title="Dismiss">' + icon("x", "lf-ic-sm") + "</button>"
        + "</div>").join("");

    let diffHtml = "";
    if (showDiff && changed && baseline) {
        const ops = diffLines(String(baseline[f.key] ?? ""), String(value ?? ""));
        const stats = diffStats(ops);
        diffHtml = '<div class="lf-card-diff"><div class="lf-card-diff-head">was → now · +' + stats.added + " / −" + stats.removed + "</div>"
            + '<div class="lf-card-diff-body">' + ops.map(o => '<span class="lf-diff-' + o.type + '">' + escapeHtml(o.text || " ") + "</span>").join("") + "</div></div>";
    }

    const tokens = estimateTokens(Array.isArray(value) ? value.join("\n") : value);
    return '<section class="lf-card-field' + (changed ? " changed" : "") + '" data-field="' + escapeHtml(f.key) + '">'
        + '<header class="lf-card-field-head">'
        + '<span class="lf-card-field-label">' + escapeHtml(f.label) + "</span>"
        + (changed ? '<span class="lf-card-badge">edited</span>' : "")
        + '<span class="lf-card-field-tok lf-mono">' + tokens + " tok</span>"
        + "</header>"
        + (f.hint ? '<div class="lf-card-field-hint">' + escapeHtml(f.hint) + "</div>" : "")
        + input
        + propHtml
        + diffHtml
        + "</section>";
}

// ---------- Actions ----------

async function loadFromCard() {
    const target = getCardTarget();
    if (!target.avatar) { toastr.info("No card is targeted yet — apply once to create one, or pick a card from the target pill.", "Lore Foundry"); return; }
    try {
        const raw = await fetchCharacter(target.avatar);
        baseline = fieldsFromCharacter(raw);
        setCardDraft(baseline);
        status("Loaded " + target.avatar);
        await renderCardPane();
    } catch (err) {
        console.error("[" + extensionName + "] Card load failed:", err);
        toastr.error("Load failed: " + err.message, "Lore Foundry");
    }
}

async function revertEdits() {
    if (!baseline || !baselineFromCard) { toastr.info("Nothing to revert to — this card has not been written yet.", "Lore Foundry"); return; }
    setCardDraft(baseline);
    status("Reverted to the stored card");
    await renderCardPane();
}

async function newBlank() {
    setCardDraft(emptyCardFields());
    emit("lf-target-changed");
    await renderCardPane();
}

function embedSelection() {
    if (!$("#lf_card_embed").prop("checked")) return "";
    const book = String($("#lf_card_embed_book").val() || "").trim();
    return book;
}

async function applyNow() {
    const draft = getCardDraft();
    if (!draft) return;
    const target = getCardTarget();
    const errors = validateCard(draft).filter(i => i.level === "error");
    if (errors.length) { toastr.error(errors[0].message, "Lore Foundry"); return; }

    const verb = target.avatar ? "Apply these fields to" : "Create a new card";
    if (!window.confirm(verb + ' "' + draft.name + '"?\n\nWrites only the changed fields and re-reads the card to verify.')) return;

    let book = null;
    const bookName = embedSelection();
    if (bookName) {
        try {
            const raw = await loadLorebookEntries(bookName);
            book = { name: bookName, entries: Object.values(raw) };
        } catch (err) {
            toastr.error("Could not read \"" + bookName + "\": " + err.message, "Lore Foundry");
            return;
        }
    }

    const btn = $("#lf_card_apply").prop("disabled", true).text("Writing…");
    try {
        const res = await applyCard(draft, { target, book, portraitFile });
        portraitFile = null;
        setCardTarget({ avatar: res.avatar, name: String(draft.name || "").trim() });
        try {
            const raw = await fetchCharacter(res.avatar);
            baseline = fieldsFromCharacter(raw);
            baselineFromCard = true;
            setCardDraft(baseline);
        } catch (err) { console.warn("[" + extensionName + "] Post-apply re-read failed:", err); }
        emit("lf-target-changed");
        await renderCardPane();

        if (res.verified?.ok === false) {
            toastr.warning("Written, but the re-read shows differences: " + JSON.stringify(res.verified.mismatches).slice(0, 200), "Lore Foundry");
        } else {
            toastr.success(res.created ? 'Card "' + draft.name + '" created — verify the portrait in the character list.' : 'Card updated: ' + res.changed.join(", "), "Lore Foundry");
        }
        status((res.created ? "Created " : "Updated ") + res.avatar);
    } catch (err) {
        console.error("[" + extensionName + "] Card apply failed:", err);
        toastr.error("Apply failed: " + err.message, "Lore Foundry");
        btn.prop("disabled", false).html(icon("check") + "Apply to card");
    }
}

async function undoApply() {
    const target = getCardTarget();
    const snapshot = lastCardSnapshot(target.avatar);
    if (!snapshot) { toastr.info("No card snapshot for this target yet.", "Lore Foundry"); return; }
    if (!window.confirm('Restore "' + (snapshot.label || target.avatar) + '" from the snapshot taken ' + new Date(snapshot.at).toLocaleString() + "?")) return;
    try {
        await restoreCardSnapshot(snapshot);
        dropSnapshot(snapshot.id);
        const raw = await fetchCharacter(target.avatar);
        baseline = fieldsFromCharacter(raw);
        setCardDraft(baseline);
        emit("lf-target-changed");
        await renderCardPane();
        toastr.success("Card restored.", "Lore Foundry");
    } catch (err) {
        console.error("[" + extensionName + "] Card undo failed:", err);
        toastr.error("Undo failed: " + err.message, "Lore Foundry");
    }
}

function onFieldInput(el) {
    const key = String(el.dataset.field || "");
    const field = CARD_FIELD_BY_KEY[key];
    if (!field) return;
    let value = el.value;
    if (field.kind === "number") value = Number(value);
    if (field.kind === "tags") value = normalizeTags(value);
    if (field.kind === "greetings") value = normalizeGreetings(value);
    patchCardDraft({ [key]: value });

    // In-place status refresh — no re-render, the caret stays put.
    const block = el.closest(".lf-card-field");
    const changed = baseline ? !fieldEquals(key, baseline[key], value) : false;
    block.toggleClass("changed", changed);
    const badge = block.querySelector(".lf-card-badge");
    if (changed && !badge) {
        $('<span class="lf-card-badge">edited</span>').insertBefore(block.querySelector(".lf-card-field-tok"));
    } else if (!changed && badge) {
        badge.remove();
    }
    const row = document.querySelector('.lf-card-index-row[data-field="' + CSS.escape(key) + '"]');
    if (row) {
        row.classList.toggle("changed", changed);
        const tokens = estimateTokens(Array.isArray(value) ? value.join("\n") : value);
        const tok = row.querySelector(".lf-idx-tok");
        if (tok) tok.textContent = tokens || "";
        const check = row.querySelector(".lf-idx-check");
        const proposed = row.classList.contains("proposed");
        // A wizard suggestion outranks the edited tick — it is the thing waiting on you.
        if (check) check.innerHTML = changed || proposed ? icon(proposed ? "sparkles" : "check", "lf-ic-sm") : "";
    }
    const metric = document.querySelector(".lf-card-metric");
    if (metric) metric.innerHTML = icon("database", "lf-ic-sm") + "~" + cardTokenCost(getCardDraft()).total.toLocaleString() + " tok";
}

function acceptProposal(id) {
    const w = getWizardSession();
    const p = w.proposals.find(x => x.id === id);
    if (!p || p.kind !== "field") return;
    const field = CARD_FIELD_BY_KEY[p.field];
    if (!field) { toastr.warning('Unknown field "' + p.field + '" in this proposal.', "Lore Foundry"); return; }
    let value = p.value;
    if (field.kind === "number") value = Number(value);
    if (field.kind === "tags") value = normalizeTags(value);
    if (field.kind === "greetings") value = normalizeGreetings(value);
    setCardDraft(withField(getCardDraft() || emptyCardFields(), p.field, value));
    updateWizardProposal(id, "accepted");
    toastr.success('Applied "' + field.label + '" from the wizard.', "Lore Foundry");
    renderCardPane();
    document.getElementById("lf_studio_root")?.dispatchEvent(new CustomEvent("lf-proposals-changed"));
}

// ---------- Wiring ----------

function emit(name) {
    pane()?.dispatchEvent(new CustomEvent(name, { bubbles: true }));
}

export function initCardPane() {
    bindEvents();
    let resizeTimer = 0;
    window.addEventListener("resize", () => {
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(fitIndexHeight, 120);
    });
}

function bindEvents() {
    if (bound) return;
    bound = true;

    $(document).off("click.lfcard").on("click.lfcard", "#lf_card_goto_character", () => {
        setMode(MODE_CHARACTER);
        emit("lf-mode-changed");
        renderCardPane();
    })
    .on("click.lfcard", "#lf_card_load", loadFromCard)
    .on("click.lfcard", "#lf_card_blank", newBlank)
    .on("click.lfcard", "#lf_card_revert", revertEdits)
    .on("click.lfcard", "#lf_card_apply", applyNow)
    .on("click.lfcard", "#lf_card_undo", undoApply)
    .on("click.lfcard", "#lf_card_portrait_btn", () => $("#lf_card_portrait_input").trigger("click"))
    .on("change.lfcard", "#lf_card_portrait_input", function () {
        portraitFile = this.files?.[0] || null;
        applyPortraitLabel();
        if (portraitFile) toastr.info("Portrait will be uploaded when you apply the card.", "Lore Foundry");
    })
    .on("change.lfcard", "#lf_card_diff_toggle", function () {
        showDiff = !!this.checked;
        renderCardPane();
    })
    .on("change.lfcard", "#lf_card_embed", function () {
        $("#lf_card_embed_book").prop("disabled", !this.checked);
        if (this.checked) loadEmbedBooks();
    })
    .on("input.lfcard change.lfcard", ".lf-card-input", function () { onFieldInput(this); })
    .on("click.lfcard", ".lf-card-index-row", function () {
        const key = String($(this).data("field"));
        document.querySelector('.lf-card-field[data-field="' + CSS.escape(key) + '"]')?.scrollIntoView({ behavior: "smooth", block: "center" });
    })
    .on("click.lfcard", ".lf-prop-apply", function () {
        acceptProposal($(this).closest(".lf-card-prop").data("id"));
    })
    .on("click.lfcard", ".lf-prop-dismiss", function () {
        const id = $(this).closest(".lf-card-prop").data("id");
        updateWizardProposal(id, "rejected");
        renderCardPane();
    });
}

async function loadEmbedBooks() {
    const select = $("#lf_card_embed_book");
    if (!select.length || select.find("option").length > 1) return;
    try {
        const books = await listLorebooks();
        const current = getWizardSession().lorebookTarget || "";
        const names = books.map(b => b.name).filter(Boolean);
        select.html(names.map(n => '<option value="' + escapeHtml(n) + '"' + (n === current ? " selected" : "") + ">" + escapeHtml(n) + "</option>").join(""));
    } catch (err) {
        console.warn("[" + extensionName + "] Lorebook list unavailable:", err);
    }
}

// The wizard accepted a field proposal elsewhere — refresh the sheet if open.
$(document).off("lf-proposals-changed.lfcard").on("lf-proposals-changed.lfcard", () => {
    if (document.getElementById("lf_card_pane") && !document.getElementById("lf_card_pane").classList.contains("lf-hidden")) {
        renderCardPane();
    }
});