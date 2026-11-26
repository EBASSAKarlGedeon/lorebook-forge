// The lorebook entry browser: one modal per imported book.
// Each entry has a context mode — Full (content sent), Index (title + keys
// only) or Hidden (not sent). Filters, sort and bulk selection operate on the
// currently matching set. This module is pure UI: it owns no storage, it just
// hands the new mode map to onChange() and lets drafts.js regenerate + persist
// the source text.

import { escapeHtml, icon, keysHtml, estimateTokens } from "./helpers.js";
import { filterEntries, sortEntries, summarizeEntries, modeOf, withMode,
         MODE_FULL, MODE_INDEX, MODE_HIDDEN } from "./lorebookIndex.js";

const PAGE = 150;

const POSITIONS = [
    [0, "↑Char"], [1, "↓Char"], [2, "↑AN"], [3, "↓AN"],
    [4, "@D"], [5, "↑EM"], [6, "↓EM"],
];

const SORTS = [
    ["display", "Lorebook order"],
    ["title", "Title A–Z"],
    ["tokens-desc", "Largest first"],
    ["tokens-asc", "Smallest first"],
    ["keys-desc", "Most keys"],
    ["order", "WI order (#)"],
    ["status", "Disabled first"],
];

const MODE_TITLES = {
    full: "Send this entry's full content",
    index: "Send title and keys only",
    hidden: "Send nothing for this entry",
};

function tokensLabel(n) {
    return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
}

function snippetOf(text) {
    const flat = String(text || "").replace(/\s+/g, " ").trim();
    return flat.length > 180 ? `${flat.slice(0, 180)}…` : flat;
}

function positionLabel(value) {
    const found = POSITIONS.find(([v]) => v === value);
    return found ? found[1] : `pos ${value}`;
}

function modeButton(mode, current, label, title) {
    const on = current === mode;
    return `<button type="button" class="lf-lb-mode${on ? " on" : ""}" data-mode="${mode}" aria-pressed="${on}" title="${title}">${label}</button>`;
}

export function openLorebookBrowser(source, { onChange } = {}) {
    const lorebook = source?.lorebook;
    const root = document.getElementById("lf_studio_root");
    if (!lorebook || !Array.isArray(lorebook.entries) || !root) return;

    root.querySelector(".lf-browser-backdrop")?.remove();

    const entries = lorebook.entries;
    const state = {
        query: "",
        filters: { disabled: "any", constant: "any", position: "any", group: "any", minTokens: "", maxTokens: "" },
        sort: "display",
        limit: PAGE,
        modes: { ...(lorebook.modes || {}) },
    };

    const groups = [...new Set(entries.map(e => e.group).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    const totalTokens = entries.reduce((sum, e) => sum + e.tokens, 0);

    const modal = document.createElement("div");
    modal.className = "lf-modal-backdrop lf-browser-backdrop";
    modal.innerHTML = `
        <div class="lf-modal lf-modal-browser" role="dialog" aria-modal="true" aria-labelledby="lf_lb_title">
            <div class="lf-modal-head">
                <span class="lf-tile">${icon("book")}</span>
                <div>
                    <h3 id="lf_lb_title">${escapeHtml(lorebook.name || source.title)}</h3>
                    <div class="lf-modal-sub">${entries.length} entries · ~${tokensLabel(totalTokens)} tokens in the whole book</div>
                </div>
                <button type="button" class="lf-icon-btn lf-modal-close" title="Close (Esc)">${icon("x")}</button>
            </div>
            <div class="lf-browser-toolbar">
                <label class="lf-browser-searchwrap">
                    ${icon("search")}
                    <input class="text_pole lf-browser-search" type="search" autocomplete="off"
                        aria-label="Filter entries"
                        placeholder="Filter title, keys or content — /regex/ works." />
                </label>
                <select class="text_pole lf-browser-sort" title="Sort entries" aria-label="Sort entries"></select>
                <div class="lf-browser-filterwrap">
                    <button type="button" class="lf-ghost-btn lf-browser-filterbtn">${icon("layers")}Filters <span class="lf-browser-badge"></span></button>
                    <div class="lf-browser-popover" hidden>
                        <div class="lf-popover-grid">
                            <label class="lf-field"><span>Disabled</span><select data-filter="disabled">
                                <option value="any">Any</option><option value="only">Disabled only</option><option value="exclude">Enabled only</option>
                            </select></label>
                            <label class="lf-field"><span>Constant</span><select data-filter="constant">
                                <option value="any">Any</option><option value="only">Constant only</option><option value="exclude">Not constant</option>
                            </select></label>
                            <label class="lf-field"><span>Position</span><select data-filter="position">
                                <option value="any">Any</option>
                                ${POSITIONS.map(([v, l]) => `<option value="${v}">${l}</option>`).join("")}
                            </select></label>
                            <label class="lf-field"><span>Group</span><select data-filter="group">
                                <option value="any">Any</option><option value="__none__">Ungrouped</option>
                                ${groups.map(g => `<option value="${escapeHtml(g)}">${escapeHtml(g)}</option>`).join("")}
                            </select></label>
                            <label class="lf-field"><span>Min tokens</span><input class="text_pole" type="number" min="0" step="10" data-filter="minTokens" /></label>
                            <label class="lf-field"><span>Max tokens</span><input class="text_pole" type="number" min="0" step="10" data-filter="maxTokens" /></label>
                        </div>
                        <div class="lf-popover-foot">
                            <span>Filters combine with the search box.</span>
                            <button type="button" class="lf-ghost-btn lf-browser-reset-filters">Reset filters</button>
                        </div>
                    </div>
                </div>
                <button type="button" class="lf-ghost-btn lf-browser-reset">Clear filters</button>
            </div>
            <div class="lf-browser-bulk">
                <span class="lf-browser-match" aria-live="polite"></span>
                <div class="lf-browser-bulkbtns">
                    <button type="button" class="lf-lb-bulk" data-bulk="full">${icon("check")}Full for matching</button>
                    <button type="button" class="lf-lb-bulk" data-bulk="index">Index matching</button>
                    <button type="button" class="lf-lb-bulk" data-bulk="hidden">Hide matching</button>
                </div>
            </div>
            <div class="lf-browser-list" tabindex="0"></div>
            <div class="lf-modal-foot lf-browser-foot">
                <span class="lf-browser-summary" aria-live="polite"></span>
                <button type="button" class="menu_button lf-browser-done">Done</button>
            </div>
        </div>`;
    root.appendChild(modal);

    const el = {
        search: modal.querySelector(".lf-browser-search"),
        sort: modal.querySelector(".lf-browser-sort"),
        filterBtn: modal.querySelector(".lf-browser-filterbtn"),
        badge: modal.querySelector(".lf-browser-badge"),
        popover: modal.querySelector(".lf-browser-popover"),
        match: modal.querySelector(".lf-browser-match"),
        list: modal.querySelector(".lf-browser-list"),
        summary: modal.querySelector(".lf-browser-summary"),
    };

    el.sort.innerHTML = SORTS.map(([v, l]) => `<option value="${v}">${l}</option>`).join("");

    function visible() {
        const filtered = filterEntries(entries, { ...state.filters, query: state.query });
        return sortEntries(filtered, state.sort);
    }

    function activeFilterCount() {
        return Object.entries(state.filters).filter(([, v]) => v !== "any" && v !== "").length;
    }

    function renderSummary() {
        const s = summarizeEntries(entries, state.modes);
        el.summary.textContent = `${s.full} full · ${s.index} indexed · ${s.hidden} hidden · ~${tokensLabel(s.includedTokens)} tok sent`;
        el.summary.title = "Full = content sent. Index = title and keys only. Hidden = not sent at all.";
    }

    function renderBadge() {
        const n = activeFilterCount();
        el.badge.textContent = n ? String(n) : "";
        el.badge.classList.toggle("on", n > 0);
    }

    function rowHtml(entry) {
        const mode = modeOf(state.modes, entry.uid);
        const badges = [
            entry.disabled ? `<span class="lf-lb-badge lf-badge-warn">disabled</span>` : "",
            entry.constant ? `<span class="lf-lb-badge">constant</span>` : "",
            entry.group ? `<span class="lf-lb-badge">${escapeHtml(entry.group)}</span>` : "",
        ].join("");
        return `
            <article class="lf-browser-row lf-mode-${mode}" data-uid="${entry.uid}">
                <div class="lf-lb-seg" role="group" aria-label="Context mode for ${escapeHtml(entry.title)}">
                    ${modeButton(MODE_FULL, mode, "Full", MODE_TITLES.full)}
                    ${modeButton(MODE_INDEX, mode, "Index", MODE_TITLES.index)}
                    ${modeButton(MODE_HIDDEN, mode, "Hide", MODE_TITLES.hidden)}
                </div>
                <div class="lf-lb-main">
                    <div class="lf-lb-titlerow"><span class="lf-lb-title">${escapeHtml(entry.title)}</span>${badges}</div>
                    ${keysHtml(entry.keys) || `<div class="lf-lb-nokeys">no keys</div>`}
                    <div class="lf-lb-snippet">${escapeHtml(snippetOf(entry.content))}</div>
                </div>
                <div class="lf-lb-meta">
                    <span>~${tokensLabel(entry.tokens)} tok</span>
                    <span>#${entry.displayIndex}</span>
                    <span>${positionLabel(entry.position)}</span>
                </div>
            </article>`;
    }

    // Counts + bulk availability for one visible set. Separate from renderList
    // so a single mode flip can update the label without rebuilding the rows
    // (which would drop scroll position and keyboard focus).
    function updateMatchLabel(rows) {
        const fullCount = rows.filter(e => modeOf(state.modes, e.uid) === MODE_FULL).length;
        el.match.textContent = `${rows.length} of ${entries.length} matching · ${fullCount} full`;
        for (const btn of modal.querySelectorAll("[data-bulk]")) {
            btn.disabled = !rows.length;
        }
    }

    function renderList() {
        const rows = visible();
        const shown = rows.slice(0, state.limit);
        const more = rows.length - shown.length;
        el.list.innerHTML = shown.length
            ? shown.map(rowHtml).join("") +
                (more > 0 ? `<button type="button" class="lf-browser-more">Show ${Math.min(PAGE, more)} more (${more} left)</button>` : "")
            : `<div class="lf-browser-empty">No entry matches this filter.${entries.length ? " Try clearing the search or filters." : ""}</div>`;
        updateMatchLabel(rows);
    }

    function renderAll() {
        renderBadge();
        renderList();
        renderSummary();
    }

    function notify() {
        onChange?.({ ...state.modes });
        renderSummary();
    }

    function setMode(uid, mode) {
        if (modeOf(state.modes, uid) === mode) return;
        state.modes = withMode(state.modes, uid, mode);
        const row = el.list.querySelector(`.lf-browser-row[data-uid="${uid}"]`);
        if (row) {
            row.className = `lf-browser-row lf-mode-${mode}`;
            for (const btn of row.querySelectorAll("[data-mode]")) {
                const on = btn.dataset.mode === mode;
                btn.classList.toggle("on", on);
                btn.setAttribute("aria-pressed", String(on));
            }
        }
        updateMatchLabel(visible());
        notify();
    }

    function applyBulk(mode) {
        const rows = visible();
        if (!rows.length) return;
        for (const e of rows) state.modes = withMode(state.modes, e.uid, mode);
        const y = el.list.scrollTop;
        renderList();
        el.list.scrollTop = y;
        notify();
    }

    function resetFilters() {
        state.query = "";
        el.search.value = "";
        state.filters = { disabled: "any", constant: "any", position: "any", group: "any", minTokens: "", maxTokens: "" };
        for (const input of el.popover.querySelectorAll("[data-filter]")) input.value = "";
        for (const select of el.popover.querySelectorAll("select[data-filter]")) select.value = "any";
        state.limit = PAGE;
        renderAll();
    }

    // ---- events ----
    el.search.addEventListener("input", () => {
        state.query = el.search.value;
        state.limit = PAGE;
        renderAll();
    });

    el.sort.addEventListener("change", () => {
        state.sort = el.sort.value;
        state.limit = PAGE;
        renderList();
    });

    el.filterBtn.addEventListener("click", () => {
        el.popover.hidden = !el.popover.hidden;
        el.filterBtn.classList.toggle("open", !el.popover.hidden);
    });

    el.popover.addEventListener("change", (event) => {
        const input = event.target.closest("[data-filter]");
        if (!input) return;
        state.filters[input.dataset.filter] = input.value;
        state.limit = PAGE;
        renderAll();
    });

    el.popover.addEventListener("input", (event) => {
        const input = event.target.closest("input[data-filter]");
        if (!input) return;
        state.filters[input.dataset.filter] = input.value;
        state.limit = PAGE;
        renderAll();
    });

    modal.querySelector(".lf-browser-reset-filters").addEventListener("click", resetFilters);
    modal.querySelector(".lf-browser-reset").addEventListener("click", resetFilters);

    el.list.addEventListener("click", (event) => {
        const modeBtn = event.target.closest("[data-mode]");
        if (modeBtn) {
            const row = modeBtn.closest(".lf-browser-row");
            if (row) setMode(Number(row.dataset.uid), modeBtn.dataset.mode);
            return;
        }
        if (event.target.closest(".lf-browser-more")) {
            state.limit += PAGE;
            const y = el.list.scrollTop;
            renderList();
            el.list.scrollTop = y;
        }
    });

    modal.querySelector(".lf-browser-bulkbtns").addEventListener("click", (event) => {
        const btn = event.target.closest("[data-bulk]");
        if (btn) applyBulk(btn.dataset.bulk);
    });

    const close = () => {
        document.removeEventListener("click", onDocClick);
        modal.remove();
    };
    modal.querySelector(".lf-modal-close").addEventListener("click", close);
    modal.querySelector(".lf-browser-done").addEventListener("click", close);

    // Outside click closes the filter popover only (the modal itself is modal).
    function onDocClick(event) {
        if (!modal.isConnected) {
            document.removeEventListener("click", onDocClick);
            return;
        }
        if (el.popover.hidden) return;
        if (el.popover.contains(event.target) || el.filterBtn.contains(event.target)) return;
        el.popover.hidden = true;
        el.filterBtn.classList.remove("open");
    }
    document.addEventListener("click", onDocClick);

    renderAll();
    el.search.focus({ preventScroll: true });
}
