// The Studio overlay: full-screen workspace.
// Stage 25 layout (v1/v2 convergence): one header (brand + lorebook pill +
// workspace tabs + deck toggle + theme picker + export + close) over TWO
// full-bleed columns — ONE active center tab (Wizard, Proposals, Search,
// Map) | the Entries panel (accepted entries, batch commit, export). Sources
// live in the left rail, which also holds web search. The Search tab header
// is the Reader's search box.
// Every pane owns a single full-height scroll region. Themes are
// CSS-variable presets switched via data-theme on the root, persisted in
// extension settings.
// Cross-module asks arrive as DOM events on the root (avoids circular
// imports): research.js → "lf-show-reader", wizard.js → "lf-show-center",
// "lf-show-sources" (focus the deck).
import { extension_settings } from "../../../../extensions.js";
import { saveSettingsDebounced } from "../../../../../script.js";
import { extensionName, APP_NAME, MODE_LOREBOOK, MODE_CHARACTER } from "./config.js";
import { escapeHtml, icon } from "./helpers.js";
import { initResearch, getPageCache, closeReaderOverlay } from "./research.js";
import { renderDraftsList, initDraftsDeck } from "./drafts.js";
import { initWizard } from "./wizard.js";
import { renderGraph } from "./graph.js";
import { getWizardSession, getMode, setMode, getCardTarget, setCardTarget, setLorebookTarget } from "./wizardData.js";
import { listCharacters, characterImageUrl } from "./cardCommit.js";
import { listLorebooks } from "./wiData.js";
import { initCardPane, renderCardPane } from "./cardPanel.js";
import { renderSimulatePane } from "./simulatePane.js";

let studioRoot = null;
let activeCenter = "wizard";
const railState = { research: true, drafts: true };

// Swatch = the preset's signature accent (shown in the picker)
const THEMES = [
    { id: "obsidian-cyber",   label: "Obsidian Cyber",   swatch: "#7aa2f7" },
    { id: "tavern-parchment", label: "Tavern Parchment", swatch: "#f59e0b" },
    { id: "neon-cyberpunk",   label: "Neon Cyberpunk",   swatch: "#ff007f" },
    { id: "royal-velvet",     label: "Royal Velvet",     swatch: "#c084fc" },
    { id: "emerald-codex",    label: "Emerald Codex",    swatch: "#10b981" },
    { id: "night-forge",      label: "Night Forge",      swatch: "#e08e3c" },
];

export function isStudioOpen() {
    return !!studioRoot;
}

// Esc peels one layer at a time: modal → theme menu → the Studio itself.
// The reader overlay guards unsaved edits and owns a running batch, so it is
// closed through closeReaderOverlay() rather than a bare DOM removal.
function onStudioEsc(e) {
    if (e.key !== "Escape") return;
    e.preventDefault();
    const modal = studioRoot?.querySelector(".lf-modal-backdrop");
    if (modal) {
        if (modal.classList.contains("lf-reader-overlay")) {
            if (modal.hasAttribute("data-dirty") &&
                !window.confirm("Discard your edits and close the reader?")) return;
            closeReaderOverlay();
        } else {
            modal.remove();
        }
        return;
    }
    if (studioRoot?.querySelector(".lf-theme-menu.open")) return toggleThemeMenu(false);
    closeStudio();
}

export function closeStudio() {
    document.removeEventListener("keydown", onStudioEsc);
    document.removeEventListener("click", onOutsideClick);
    if (studioRoot) {
        studioRoot.remove();
studioRoot = null;
activeCenter = "wizard";
        console.log(`[${extensionName}] Studio closed`);
    }
}

export function setStudioStatus(text) {
    if (studioRoot) {
        studioRoot.querySelector("#lf_studio_status").textContent = text;
    }
}

function toggleSidePanel(name, force) {
    if (!studioRoot) return;
    railState[name] = force ?? !railState[name];
    studioRoot.querySelector(`.lf-panel-${name}`).classList.toggle("lf-panel-hidden", !railState[name]);
    const btn = studioRoot.querySelector(`#lf_toggle_${name}`);
    btn.classList.toggle("active", railState[name]);
    btn.setAttribute("aria-pressed", String(railState[name]));
}

// ---- Sources focus: the wizard, book pill and "Add source" ask the rail to come forward ----
function focusDeck() {
    if (!studioRoot) return;
    toggleSidePanel("research", true);
    const body = studioRoot.querySelector(".lf-panel-research .lf-rail-body");
    if (body) body.scrollTo({ top: 0, behavior: "smooth" });
}

// ---- Theme engine ----
function applyTheme(id) {
    const theme = THEMES.find(t => t.id === id) || THEMES[0];
    studioRoot.dataset.theme = theme.id;
    studioRoot.querySelector("#lf_theme_label").textContent = theme.label;
    for (const item of studioRoot.querySelectorAll(".lf-theme-item")) {
        item.setAttribute("aria-checked", String(item.dataset.theme === theme.id));
    }
    return theme;
}

function toggleThemeMenu(open) {
    const menu = studioRoot?.querySelector(".lf-theme-menu");
    if (!menu) return;
    const on = open ?? !menu.classList.contains("open");
    menu.classList.toggle("open", on);
    studioRoot.querySelector("#lf_theme_btn").setAttribute("aria-expanded", String(on));
}

function onOutsideClick(e) {
    if (!e.target.closest?.(".lf-theme-picker")) toggleThemeMenu(false);
if (!e.target.closest?.(".lf-target-picker")) togglePillMenu(false);
}

// ---- Center workspace tabs: radio behavior — exactly one pane visible ----
const CENTER_TABS = {
wizard: { pane: "#lf_wizard", tab: "#lf_tab_wizard" },
proposals: { pane: "#lf_proposals_pane", tab: "#lf_tab_proposals", onShow: () => renderProposals() },
card: { pane: "#lf_card_pane", tab: "#lf_tab_card", onShow: () => renderCardPane() },
reader: { pane: "#lf_reader_pane", tab: "#lf_tab_reader" },
// Fresh render every activation — the page cache may have grown since
graph: { pane: "#lf_graph_pane", tab: "#lf_tab_graph", onShow: () => renderGraph(getPageCache()) },
simulate: { pane: "#lf_simulate_pane", tab: "#lf_tab_simulate", onShow: () => renderSimulatePane() },
};

function showCenter(name) {
if (!studioRoot || !CENTER_TABS[name]) return;
activeCenter = name;
    for (const [key, { pane, tab }] of Object.entries(CENTER_TABS)) {
        const on = key === name;
        studioRoot.querySelector(pane).classList.toggle("lf-hidden", !on);
        const tabEl = studioRoot.querySelector(tab);
        tabEl.classList.toggle("active", on);
        tabEl.setAttribute("aria-selected", String(on));
    }
    CENTER_TABS[name].onShow?.();
}

// Drag-to-resize the drafts panel; width persists in settings.
function initDraftsResizer() {
    const handle = studioRoot.querySelector("#lf_drafts_resize");
    handle.addEventListener("mousedown", (e) => {
        e.preventDefault();
        studioRoot.classList.add("lf-resizing");
        const onMove = (ev) => {
            // Panel is flush with the window's right edge (full-bleed columns)
            const width = Math.min(600, Math.max(260, window.innerWidth - ev.clientX));
            studioRoot.style.setProperty("--lf-drafts-w", `${Math.round(width)}px`);
        };
        const onUp = () => {
            document.removeEventListener("mousemove", onMove);
            document.removeEventListener("mouseup", onUp);
            studioRoot.classList.remove("lf-resizing");
            const s = extension_settings[extensionName];
            s.draftsPanelWidth = Math.round(parseFloat(studioRoot.style.getPropertyValue("--lf-drafts-w")) || 340);
            saveSettingsDebounced();
            console.log(`[${extensionName}] Drafts panel width saved: ${s.draftsPanelWidth}px`);
        };
        document.addEventListener("mousemove", onMove);
        document.addEventListener("mouseup", onUp);
    });
}

function buildStudio() {
    const el = document.createElement("div");
    el.id = "lf_studio_root";
    el.innerHTML = `
        <div class="lf-studio-page">
            <header class="lf-studio-header">
<div class="lf-studio-title">
    <span class="lf-studio-logo">${icon("hammer")}</span>
    <span class="lf-studio-name">${APP_NAME}</span>
    <span class="lf-studio-sub">Studio</span>
</div>
<div class="lf-mode-switch" role="radiogroup" aria-label="Authoring focus">
    <button id="lf_mode_lorebook" class="lf-mode-btn" type="button" role="radio" aria-checked="false" data-mode="lorebook" title="Build and extend a lorebook">${icon("book", "lf-ic-sm")}Lorebook</button>
    <button id="lf_mode_character" class="lf-mode-btn" type="button" role="radio" aria-checked="false" data-mode="character" title="Author or update a character card">${icon("user", "lf-ic-sm")}Character</button>
</div>
<div class="lf-target-picker">
    <button id="lf_book_pill" class="lf-book-pill" type="button" aria-haspopup="dialog" aria-expanded="false" title="Current target — click to change it">
        <img id="lf_pill_thumb" class="lf-pill-thumb" alt="" hidden />
        <span id="lf_pill_ic" class="lf-pill-ic">${icon("book", "lf-ic-sm")}</span>
        <span id="lf_pill_label" class="lf-book-pill-label">Lorebook</span>
        <span id="lf_book_pill_name" class="lf-book-pill-name">none</span>
        <span id="lf_book_pill_kb" class="lf-book-pill-kb"></span>
        ${icon("chevron", "lf-ic-sm")}
    </button>
    <div id="lf_pill_menu" class="lf-pill-menu" hidden></div>
</div>
<nav class="lf-tabs" role="tablist">
    <button id="lf_tab_wizard" class="lf-tab active" type="button" role="tab" aria-selected="true">${icon("wand")}Wizard</button>
    <button id="lf_tab_proposals" class="lf-tab" type="button" role="tab" aria-selected="false">${icon("pull")}Proposals<span class="lf-tab-badge lf-hidden"></span></button>
    <button id="lf_tab_card" class="lf-tab" type="button" role="tab" aria-selected="false">${icon("user")}Card</button>
    <button id="lf_tab_reader" class="lf-tab" type="button" role="tab" aria-selected="false">${icon("search")}Search</button>
    <button id="lf_tab_graph" class="lf-tab" type="button" role="tab" aria-selected="false">${icon("network")}Canon Map</button>
    <button id="lf_tab_simulate" class="lf-tab" type="button" role="tab" aria-selected="false">${icon("activity")}Simulate</button>
</nav>
<div class="lf-header-actions">
                    <div id="lf_context_chip" class="lf-context-chip lf-hidden" title="Token estimate of the active sources staged for the Wizard">
                        ${icon("database", "lf-ic-sm")}<span>Context: <strong class="lf-mono"></strong> tok</span>
                    </div>
                    <button id="lf_toggle_research" class="lf-icon-btn active" type="button" aria-pressed="true" title="Toggle Canon Research & Sources rail">${icon("panelLeft")}</button>
                    <button id="lf_toggle_drafts" class="lf-icon-btn active" type="button" aria-pressed="true" title="Toggle Entries">${icon("panelRight")}</button>
                    <div class="lf-theme-picker">
                        <button id="lf_theme_btn" class="lf-ghost-btn" type="button" aria-haspopup="menu" aria-expanded="false">
                            ${icon("palette")}<span id="lf_theme_label"></span>${icon("chevron", "lf-ic-sm")}
                        </button>
                        <div class="lf-theme-menu" role="menu">
                            <div class="lf-theme-menu-label">Studio themes</div>
                            ${THEMES.map(t => `
                                <button class="lf-theme-item" type="button" role="menuitemradio" aria-checked="false" data-theme="${t.id}">
                                    <span class="lf-theme-swatch" style="--sw:${t.swatch}"></span>${t.label}${icon("check", "lf-theme-check")}
                                </button>`).join("")}
                        </div>
                    </div>
                    <button class="lf-ghost-btn lf-export-json" type="button" title="Download staged drafts as a SillyTavern lorebook (.json)">${icon("download")}Export JSON</button>
                    <button id="lf_settings_gear" class="lf-icon-btn" type="button" title="Open Lore Foundry settings in the Extensions panel">${icon("gear")}</button>
                    <button class="lf-studio-close lf-icon-btn" type="button" title="Close (Esc)">${icon("x")}</button>
                </div>
            </header>
            <div class="lf-studio-main">
                <aside class="lf-panel lf-panel-research">
                    <div class="lf-panel-header">
                        ${icon("compass", "lf-ic-accent")}<span>Canon Research &amp; Sources</span>
                        <button class="lf-icon-btn lf-panel-collapse" type="button" data-panel="research" title="Collapse">${icon("panelLeftClose")}</button>
                    </div>
                    <div class="lf-rail-search">
                        <div class="lf-search-field">
                            ${icon("search")}
                            <input id="lf_rail_search" class="text_pole lf-text-input" type="text" placeholder="Search the web, or paste a URL…" autocomplete="off" />
                            <button id="lf_rail_search_go" class="lf-rail-go" type="button" title="Search with the Reader">Go</button>
                        </div>
                        <div class="lf-rail-filters">
                            <span class="lf-rail-filters-label">Quick Filters:</span>
                            <button class="lf-rail-filter" type="button" data-filter="magic" title="Sources matching magic / law">Magic Laws</button>
                            <button class="lf-rail-filter" type="button" data-filter="chars" title="Sources matching char / person">Characters</button>
                            <button class="lf-rail-filter" type="button" data-filter="relics" title="Sources matching relic / artifact / item">Relics</button>
                        </div>
                    </div>
                    <div class="lf-rail-body">
                        <div class="lf-deck-toolbar">
                            <button class="lf-ghost-btn lf-deck-addsource" type="button">${icon("plus", "lf-ic-sm")}Add source</button>
                            <button class="lf-ghost-btn lf-deck-import" type="button">${icon("download", "lf-ic-sm")}Import lorebook</button>
                            <button class="lf-ghost-btn lf-deck-canon" type="button">${icon("compare", "lf-ic-sm")}Canon rules</button>
                        </div>
                        <div id="lf_deck_addsource" class="lf-deck-form" style="display:none;"></div>
                        <div id="lf_deck_import" class="lf-deck-form" style="display:none;"></div>
                        <div id="lf_deck_canon" class="lf-deck-form" style="display:none;"></div>
                        <div class="lf-rail-sources-head">
                            <span>Active Context Sources (<span id="lf_rail_count">0</span>)</span>
                            <button id="lf_rail_addsource" class="lf-rail-add" type="button">${icon("plus", "lf-ic-sm")}Add Source</button>
                        </div>
                        <div id="lf_rail_sources" class="lf-rail-sources"></div>
                    </div>
                    <div class="lf-rail-footer">
                        <div class="lf-recon-row">
                            <span>Reconciliation Status</span>
                            <span id="lf_recon_value" class="lf-recon-value">—</span>
                        </div>
                        <div class="lf-recon-track"><div id="lf_recon_bar" class="lf-recon-fill"></div></div>
                        <div class="lf-recon-line">${icon("sparkles", "lf-ic-sm")}<span id="lf_recon_text">No key conflicts detected in active sources.</span></div>
                    </div>
                </aside>
                <section class="lf-center">
                    <div id="lf_wizard" class="lf-pane lf-wizard"></div>
                    <section id="lf_proposals_pane" class="lf-pane lf-proposals-pane lf-hidden">
                        <div class="lf-pane-header">
                            <span class="lf-tile">${icon("pull")}</span>
                            <span class="lf-pane-title">Proposals</span>
                            <span id="lf_proposals_count" class="lf-chip"></span>
                            <span class="lf-pane-hint">Every card carries an evidence quote, checked against this session's chat and sources.</span>
                        </div>
                        <div id="lf_grounding" class="lf-grounding lf-grounding-pane"></div>
                        <div id="lf_proposals_scroll" class="lf-proposals-scroll">
                            <div id="lf_proposals" class="lf-proposal-grid"></div>
                        </div>
                    </section>
                    <section class="lf-pane lf-reader-pane lf-hidden" id="lf_reader_pane">
                        <div class="lf-pane-header">
                            <span class="lf-tile">${icon("search")}</span>
                            <span class="lf-pane-title">Search</span>
                            <div class="lf-search-row lf-reader-search">
                                <span class="lf-search-field">
                                    ${icon("search")}
                                    <input id="lf_search_query" class="text_pole lf-text-input" type="text" placeholder="Search the web, or paste a URL…" autocomplete="off" />
                                </span>
                                <button id="lf_search_btn" class="menu_button" type="button">Go</button>
                            </div>
                        </div>
                        <div class="lf-reader-col">
                            <div id="lf_search_results" class="lf-search-results"></div>
                            <div class="lf-reader-empty">
                                <div class="lf-reader-empty-icon">📖</div>
                                <h3>Search</h3>
                                <p>Search the web or paste a URL.<br>Read opens the page in an overlay.</p>
                            </div>
                        </div>
                    </section>
                    <div class="lf-pane lf-graph-pane lf-hidden" id="lf_graph_pane">
                        <div id="lf_graph"></div>
                    </div>
                <section id="lf_card_pane" class="lf-pane lf-card-pane lf-hidden">
<div class="lf-pane-header">
    <span class="lf-tile">${icon("user")}</span>
    <span class="lf-pane-title">Card</span>
                    <span class="lf-pane-hint" title="Edits stay in the project until you apply them: the card is written field by field, then re-read to verify.">Draft a card field by field. Nothing is written until you apply.</span>
</div>
<div id="lf_card_body" class="lf-card-body"></div>
</section>
<section id="lf_simulate_pane" class="lf-pane lf-simulate-pane lf-hidden">
<div class="lf-pane-header">
    <span class="lf-tile">${icon("activity")}</span>
    <span class="lf-pane-title">Simulate</span>
    <span class="lf-pane-hint">Dry-run the World Info engine: which entries fire on a scene, in what order, and what they cost.</span>
</div>
<div id="lf_simulate_body" class="lf-simulate-body"></div>
</section>
</section>
                <aside class="lf-panel lf-panel-drafts">
                    <div id="lf_drafts_resize" class="lf-drafts-resize" title="Drag to resize"></div>
                    <div class="lf-panel-header">
                        ${icon("layers", "lf-ic-accent2")}<span>Artifacts</span>
<span class="lf-artifacts-tabs" role="tablist">
    <button id="lf_artifacts_entries" class="lf-artifacts-tab active" type="button" role="tab" aria-selected="true">Entries</button>
    <button id="lf_artifacts_provenance" class="lf-artifacts-tab" type="button" role="tab" aria-selected="false">Receipts</button>
</span>
                        <span id="lf_drafts_count" class="lf-count"></span>
                        <button class="lf-icon-btn lf-panel-collapse" type="button" data-panel="drafts" title="Collapse">${icon("panelRight")}</button>
                    </div>
                    <div class="lf-batchbar">
                        <label class="lf-batch-all"><input id="lf_drafts_all" type="checkbox" /> Select all</label>
                        <span id="lf_drafts_selected" class="lf-batch-count"></span>
                        <button id="lf_batch_commit" class="menu_button lf-btn-good" type="button" title="Commit every ticked draft to one lorebook">${icon("checks")}Commit selected</button>
                    </div>
                    <div id="lf_batch_form" class="lf-commit-form lf-batch-form" style="display:none;"></div>
                    <div class="lf-panel-body">
                        <div id="lf_drafts_list" class="lf-drafts-list"></div>
                    </div>
                    <div class="lf-panel-footer">
                        <button class="menu_button lf-btn-primary lf-export-json" type="button">${icon("download")}Export staged → JSON</button>
                    </div>
                </aside>
            </div>
            <footer class="lf-studio-statusbar">
                <span class="lf-status-dot"></span>
                <span id="lf_studio_status">Ready — research in the rail, agree in the Wizard, review in Proposals, then write from Card or Artifacts.</span>
            </footer>
        </div>
    `;

    el.querySelector(".lf-studio-close").addEventListener("click", closeStudio);
    for (const name of Object.keys(CENTER_TABS)) {
        el.querySelector(CENTER_TABS[name].tab).addEventListener("click", () => showCenter(name));
    }
    el.querySelector("#lf_toggle_drafts").addEventListener("click", () => toggleSidePanel("drafts"));
    el.querySelector("#lf_toggle_research").addEventListener("click", () => toggleSidePanel("research"));
    // v1 settings gear: jump to this extension's drawer in the Extensions
    // panel and open it. If the panel isn't mounted, say so and stay here.
    el.querySelector("#lf_settings_gear").addEventListener("click", () => {
        const drawer = document.querySelector("#extensions_settings2 .lorebook-forge-settings, #extensions_settings .lorebook-forge-settings");
        if (!drawer) {
            toastr.info("The Extensions panel isn't mounted — open it from the ST extensions menu, then use the gear again.", "Lore Foundry");
            return;
        }
        const toggle = drawer.querySelector(".inline-drawer-toggle");
        if (toggle) $(toggle).trigger("click");
        drawer.scrollIntoView({ behavior: "smooth" });
        closeStudio();
    });
    for (const btn of el.querySelectorAll(".lf-panel-collapse")) {
        btn.addEventListener("click", () => toggleSidePanel(btn.dataset.panel, false));
    }
    el.querySelector("#lf_mode_lorebook").addEventListener("click", () => applyMode(MODE_LOREBOOK));
el.querySelector("#lf_mode_character").addEventListener("click", () => applyMode(MODE_CHARACTER));
el.querySelector("#lf_book_pill").addEventListener("click", (e) => { e.stopPropagation(); togglePillMenu(); });

    el.querySelector("#lf_theme_btn").addEventListener("click", () => toggleThemeMenu());
    for (const item of el.querySelectorAll(".lf-theme-item")) {
        item.addEventListener("click", () => {
            const theme = applyTheme(item.dataset.theme);
            extension_settings[extensionName].theme = theme.id;
            saveSettingsDebounced();
            toggleThemeMenu(false);
            setStudioStatus(`Theme: ${theme.label}`);
        });
    }

    // research.js asks for the Reader tab; wizard.js and drafts.js ask for
    // the deck — native DOM events on the root (no circular imports).
    el.addEventListener("lf-mode-changed", () => renderTargetPill());
el.addEventListener("lf-pill-refresh", () => renderTargetPill());
el.addEventListener("lf-target-changed", () => { renderTargetPill(); renderDraftsList(); });
el.addEventListener("lf-show-reader", () => showCenter("reader"));
    el.addEventListener("lf-show-center", (e) => showCenter(e.detail));
    el.addEventListener("lf-show-sources", focusDeck);
    el.addEventListener("lf-show-entries", () => toggleSidePanel("drafts", true));

    return el;
}

export function openStudio() {
    if (studioRoot) return;
    studioRoot = buildStudio();
    document.body.appendChild(studioRoot);

    // Restore persisted panel width + theme (older settings lack `theme`)
    const s = extension_settings[extensionName];
    studioRoot.style.setProperty("--lf-drafts-w", `${Number(s.draftsPanelWidth) || 340}px`);
    applyTheme(s.theme);

    // Restore the panels the user collapsed before closing (railState
    // persists across Studio reopen within the session)
    for (const name of Object.keys(railState)) {
        if (!railState[name]) toggleSidePanel(name, false);
    }

    initResearch();        // wires search + the reader overlay (fresh DOM each open)
    initDraftsDeck();      // batch bar + export (fresh DOM each open)
    renderDraftsList();    // drafts into the panel
    initWizard();          // wizard + sources + proposals (fresh DOM each open)
    initDraftsResizer();
initCardPane(); // card sheet handlers (fresh DOM each open)
renderTargetPill(); // mode switch + target pill
applyMode(getMode()); // honor the last focus   // drag handle on the drafts panel

    document.addEventListener("keydown", onStudioEsc);
    document.addEventListener("click", onOutsideClick);
    console.log(`[${extensionName}] Studio opened`);
}
// ---- Lore Foundry v0.3.0: mode switch + target pill ----
// A project is either a lorebook (build/extend a World Info book) or a
// character card (author/update a card, optionally embedding the book).
// The pill is a VIEW over the session: lorebook mode shows the book target,
// character mode shows the card target. It stores nothing of its own.
export function renderTargetPill() {
    if (!studioRoot) return;
    const mode = getMode();
    const isChar = mode === MODE_CHARACTER;
    const book = getWizardSession().lorebookTarget || "";
    const card = getCardTarget();
    studioRoot.dataset.mode = mode;

    for (const btn of studioRoot.querySelectorAll(".lf-mode-btn")) {
        const on = btn.dataset.mode === mode;
        btn.classList.toggle("active", on);
        btn.setAttribute("aria-checked", String(on));
    }

    const pill = studioRoot.querySelector("#lf_book_pill");
    const thumb = studioRoot.querySelector("#lf_pill_thumb");
    const pillIcon = studioRoot.querySelector("#lf_pill_ic");
    const label = studioRoot.querySelector("#lf_pill_label");
    const nameEl = studioRoot.querySelector("#lf_book_pill_name");
    const kbEl = studioRoot.querySelector("#lf_book_pill_kb");

    label.textContent = isChar ? "Card" : "Lorebook";
    pill.classList.toggle("is-card", isChar);
    if (isChar) {
        const has = !!(card.avatar || card.name);
        nameEl.textContent = card.name || card.avatar || "No card";
        pill.classList.toggle("is-set", has);
        thumb.hidden = !card.avatar;
        pillIcon.hidden = !!card.avatar;
        if (card.avatar) thumb.src = characterImageUrl(card.avatar);
        kbEl.textContent = "";
    } else {
        nameEl.textContent = book || "No lorebook";
        pill.classList.toggle("is-set", !!book);
        thumb.hidden = true;
        pillIcon.hidden = false;
    }
    studioRoot.querySelector("#lf_tab_card").classList.toggle("lf-tab-muted", !isChar);
}

// Switch authoring focus and show the pane that belongs to it.
export function applyMode(mode) {
    if (!studioRoot) return;
    setMode(mode);
    renderTargetPill();
    showCenter(mode === MODE_CHARACTER ? "card" : "wizard");
    document.dispatchEvent(new CustomEvent("lf-mode-changed"));
}

function togglePillMenu(open) {
    const menu = studioRoot?.querySelector("#lf_pill_menu");
    if (!menu) return;
    const on = open ?? menu.hidden;
    menu.hidden = !on;
    studioRoot.querySelector("#lf_book_pill").setAttribute("aria-expanded", String(on));
    if (on) renderPillMenu();
}

async function renderPillMenu() {
    const menu = studioRoot?.querySelector("#lf_pill_menu");
    if (!menu) return;
    const isChar = getMode() === MODE_CHARACTER;
    menu.innerHTML = isChar
        ? "<div class='lf-pill-menu-label'>Target card</div>"
          + "<div class='lf-pill-menu-actions'>"
          + "<button id='lf_pill_card_upload' class='lf-ghost-btn' type='button'>" + icon("image", "lf-ic-sm") + "Pick a card PNG...</button>"
          + "<button id='lf_pill_card_new' class='lf-ghost-btn' type='button'>" + icon("plus", "lf-ic-sm") + "New empty card</button>"
          + "</div>"
          + "<input id='lf_pill_card_search' class='text_pole lf-text-input' type='text' placeholder='Filter cards...' autocomplete='off' />"
          + "<div id='lf_pill_list' class='lf-pill-list'><div class='lf-pill-empty'>Loading...</div></div>"
          + "<input id='lf_pill_card_file' type='file' accept='image/png' hidden />"
        : "<div class='lf-pill-menu-label'>Target lorebook</div>"
          + "<div id='lf_pill_list' class='lf-pill-list'><div class='lf-pill-empty'>Loading...</div></div>"
          + "<div class='lf-pill-menu-actions'><button id='lf_pill_book_none' class='lf-ghost-btn' type='button'>Clear target</button></div>";

    const list = menu.querySelector("#lf_pill_list");
    if (isChar) {
        const card = getCardTarget();
        const cards = listCharacters();
        const draw = (filterText) => {
            const q = String(filterText || "").toLowerCase();
            const rows = cards.filter(c => !q || c.name.toLowerCase().includes(q));
            list.innerHTML = rows.length
                ? rows.slice(0, 400).map(c => "<button class='lf-pill-item" + (c.avatar === card.avatar ? " active" : "") + "' type='button' data-avatar='" + escapeHtml(c.avatar) + "' data-name='" + escapeHtml(c.name) + "'>"
                    + "<img class='lf-pill-item-thumb' src='" + escapeHtml(characterImageUrl(c.avatar)) + "' alt='' loading='lazy' />"
                    + "<span class='lf-pill-item-name'>" + escapeHtml(c.name) + "</span>"
                    + "<span class='lf-pill-item-meta'>" + (c.bookEntries ? c.bookEntries + " book" : "") + "</span></button>").join("")
                : "<div class='lf-pill-empty'>No card matches.</div>";
        };
        draw("");
        menu.querySelector("#lf_pill_card_search").addEventListener("input", (e) => draw(e.target.value));
        list.addEventListener("click", (e) => {
            const item = e.target.closest(".lf-pill-item");
            if (!item) return;
            setCardTarget({ avatar: item.dataset.avatar, name: item.dataset.name });
            togglePillMenu(false);
            renderTargetPill();
            renderCardPane();
        });
        menu.querySelector("#lf_pill_card_new").addEventListener("click", () => {
            setCardTarget({ avatar: "", name: "" });
            togglePillMenu(false);
            renderTargetPill();
            renderCardPane();
        });
        menu.querySelector("#lf_pill_card_upload").addEventListener("click", () => menu.querySelector("#lf_pill_card_file").click());
        menu.querySelector("#lf_pill_card_file").addEventListener("change", async (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            try {
                const commit = await import("./cardCommit.js");
                const data = await import("./cardData.js");
                const avatar = await commit.importCharacterPng(file);
                if (!avatar) return;
                try {
                    const raw = await commit.fetchCharacter(avatar);
                    setCardTarget({ avatar, name: String(raw?.name || avatar) });
                    data.setCardDraft ? null : null;
                    const { setCardDraft } = await import("./cardDrafts.js");
                    setCardDraft(data.fieldsFromCharacter(raw));
                } catch (err) {
                    console.warn("[lorebook-forge] Could not seed the imported card:", err);
                    setCardTarget({ avatar, name: avatar });
                }
                togglePillMenu(false);
                renderTargetPill();
                renderCardPane();
            } catch (err) {
                console.error("[lorebook-forge] Card import failed:", err);
                toastr.error("Import failed: " + err.message, APP_NAME);
            }
        });
        return;
    }

    const book = getWizardSession().lorebookTarget || "";
    try {
        const books = await listLorebooks();
        list.innerHTML = books.length
            ? books.map(b => "<button class='lf-pill-item" + (b.name === book ? " active" : "") + "' type='button' data-book='" + escapeHtml(b.name) + "'>"
                + icon("book", "lf-ic-sm") + "<span class='lf-pill-item-name'>" + escapeHtml(b.name) + "</span></button>").join("")
            : "<div class='lf-pill-empty'>No lorebooks found.</div>";
        list.addEventListener("click", (e) => {
            const item = e.target.closest(".lf-pill-item");
            if (!item) return;
            setLorebookTarget(item.dataset.book);
            togglePillMenu(false);
            renderTargetPill();
            renderDraftsList();
        });
    } catch (err) {
        list.innerHTML = "<div class='lf-pill-empty'>Could not list lorebooks: " + escapeHtml(err.message) + "</div>";
    }
    menu.querySelector("#lf_pill_book_none").addEventListener("click", () => {
        setLorebookTarget("");
        togglePillMenu(false);
        renderTargetPill();
        renderDraftsList();
    });
}
