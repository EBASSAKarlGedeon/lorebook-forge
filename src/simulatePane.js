// Simulate tab: dry-run the World Info activation engine against a scene.
// Pure matching lives in activation.js; this module only renders and reads
// the selected lorebook from the host.
import { extensionName, MODE_CHARACTER } from "./config.js";
import { escapeHtml, icon } from "./helpers.js";
import { getWizardSession, setLorebookTarget, getMode } from "./wizardData.js";
import { listLorebooks, loadLorebookEntries } from "./wiData.js";
import { simulateActivation } from "./activation.js";

let bound = false;
let simulatedText = "";
let lastReport = null;

const root = () => document.getElementById("lf_simulate_pane");
const status = (text) => $("#lf_studio_status").text(text);

function bookOptions(books, current) {
    const names = books.map(b => b.name || b.file_id).filter(Boolean);
    if (current && !names.includes(current)) names.unshift(current);
    return names.map(n => '<option value="' + escapeHtml(n) + '"' + (n === current ? " selected" : "") + ">" + escapeHtml(n) + "</option>").join("");
}

export async function renderSimulatePane() {
    if (!root()) return;
    lastReport = null;
    bindPaneEvents();
    const w = getWizardSession();
    let books = [];
    try { books = await listLorebooks(); } catch (err) { console.warn("[" + extensionName + "] Lorebook list unavailable:", err); }
    const book = w.lorebookTarget || "";
    const bookCount = books.length;

    $("#lf_simulate_body").html(
        '<div class="lf-sim-head">'
        + '<label class="lf-sim-book"><span>Lorebook</span>'
        + '<select id="lf_sim_book" class="text_pole lf-select">' + bookOptions(books, book) + "</select></label>"
        + '<span class="lf-sim-hint">' + icon("activity", "lf-ic-sm") + bookCount + " lorebook" + (bookCount === 1 ? "" : "s") + " installed. Literal key matching (regex keys are approximated).</span>"
        + "</div>"
        + '<textarea id="lf_sim_text" class="text_pole lf-sim-text" rows="7" placeholder="Paste a scene or the opening of a chat — the simulator reports which entries fire, in what order, and what they cost."></textarea>'
        + '<div class="lf-sim-actions"><button id="lf_sim_run" class="menu_button lf-btn-primary" type="button">' + icon("zap") + "Simulate</button>"
        + '<span id="lf_sim_summary" class="lf-sim-summary"></span></div>'
        + '<div id="lf_sim_results" class="lf-sim-results"></div>'
    );

    $("#lf_sim_text").val(simulatedText);
}

// Delegated handlers — bound once; the pane markup is rebuilt on every visit.
function bindPaneEvents() {
    if (bound) return;
    bound = true;
    $(document).off("click.lfsim").on("click.lfsim", "#lf_sim_run", runSimulation);
    $(document).off("change.lfsim").on("change.lfsim", "#lf_sim_book", function () {
        setLorebookTarget(String($(this).val() || ""));
        if (getMode() === MODE_CHARACTER) {
            document.getElementById("lf_studio_root")?.dispatchEvent(new CustomEvent("lf-mode-changed"));
        }
    });
    $(document).on("click.lfsim", "#lf_sim_copy", copyReport);
}

async function copyReport() {
    const report = lastReport;
    if (!report) return;
    const lines = [
        "Lorebook: " + report.name,
        "Active: " + report.counts.active + " / " + report.counts.total + " · ~" + report.totalTokens + " tokens",
        "",
        ...report.results.map(r => (r.matched ? "[x] " : "[ ] ") + r.title + " — " + (r.matched ? r.via : "no hit") + " (" + r.tokens + " tok)"),
    ];
    try { await navigator.clipboard.writeText(lines.join("\n")); toastr.success("Report copied.", "Lore Foundry"); }
    catch (err) { toastr.error("Copy failed: " + err.message, "Lore Foundry"); }
}

async function runSimulation() {
    const name = String($("#lf_sim_book").val() || "").trim();
    simulatedText = String($("#lf_sim_text").val() || "");
    if (!name) { toastr.warning("Pick a lorebook first.", "Lore Foundry"); return; }
    if (!simulatedText.trim()) { toastr.warning("Paste some scene text to simulate against.", "Lore Foundry"); return; }
    const btn = $("#lf_sim_run").prop("disabled", true);
    try {
        const raw = await loadLorebookEntries(name);
        const entries = Object.values(raw);
        lastReport = { name, ...simulateActivation(entries, simulatedText) };
        renderReport(lastReport);
        status("Simulated " + lastReport.counts.active + " active entries in \"" + name + "\"");
    } catch (err) {
        console.error("[" + extensionName + "] Simulation failed:", err);
        toastr.error("Simulation failed: " + err.message, "Lore Foundry");
    } finally {
        btn.prop("disabled", false);
    }
}

function renderReport(report) {
    const results = $("#lf_sim_results");
    if (!results.length) return;
    $("#lf_sim_summary").text(report.totalTokens
        ? report.counts.active + " active · ~" + report.totalTokens.toLocaleString() + " tokens injected"
        : "No entries fire on this text");

    const rows = report.results.map(r => {
        const cls = r.matched ? "active" : "idle";
        const why = r.matched ? (r.via === "constant" ? "constant" : "keys: " + r.hits.join(", ")) : (r.disabled ? "disabled" : "no key hit");
        const keys = r.keys.length ? r.keys.map(k => '<span class="lf-sim-key">' + escapeHtml(k) + "</span>").join("") : '<span class="lf-sim-key lf-sim-key-none">no keys</span>';
        return '<div class="lf-sim-row ' + cls + '" title="' + escapeHtml(why) + '">'
            + '<span class="lf-sim-dot"></span>'
            + '<span class="lf-sim-order">' + escapeHtml(String(r.order)) + "</span>"
            + '<span class="lf-sim-title">' + escapeHtml(r.title) + "</span>"
            + '<span class="lf-sim-keys">' + keys + "</span>"
            + '<span class="lf-sim-pos">' + (r.position === 0 ? "before" : "after") + "</span>"
            + '<span class="lf-sim-tok">' + r.tokens + " tok</span>"
            + '<span class="lf-sim-why">' + escapeHtml(why) + "</span>"
            + "</div>";
    }).join("");

    results.html(
        '<div class="lf-sim-counts">'
        + '<span>' + report.counts.total + " entries</span>"
        + '<span class="good">' + report.counts.active + " active</span>"
        + '<span class="bad">' + report.counts.never + " silent</span>"
        + '<span>' + report.counts.constant + " constant</span>"
        + "</div>"
        + '<div class="lf-sim-list">' + rows + "</div>"
        + '<div class="lf-sim-foot"><button id="lf_sim_copy" class="lf-ghost-btn" type="button">' + icon("copy", "lf-ic-sm") + "Copy report</button>"
        + '<span class="lf-sim-foot-hint">Order follows insertion order, then display index — the same order World Info injects.</span></div>'
    );
}
