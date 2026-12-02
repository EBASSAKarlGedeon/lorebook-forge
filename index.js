// Lore Foundry — entry point (id, folder and settings key stay `lorebook-forge`).
// NOTE: the Open Studio button is wired HERE, not in settings.js,
// to avoid a circular import (studio → research → settings → studio).
import { loadExtensionSettings, getContext } from "../../../extensions.js";
import { eventSource, event_types } from "../../../../script.js";
import { extensionName, extensionFolderPath } from "./src/config.js";
import { initSettings } from "./src/settings.js";
import { openStudio } from "./src/studio.js";

// Entry point on the character panel: a small hammer next to the card name.
// It opens the Studio on the CURRENTLY SELECTED character in Character mode,
// which is where an author starts when they want to improve an existing card
// rather than build a book. The button lives in public/index.html
// (#lf_char_open, empty div) and stays hidden until we mount it, so an
// extension that fails to load never leaves a dead control on the panel.
function addCharacterPanelButton() {
    const button = document.getElementById("lf_char_open");
    if (!button) return;
    const context = getContext();
    const character = context?.characters?.[context.characterId];
    if (!character) {
        button.hidden = true;
        return;
    }
    if (!button.dataset.bound) {
        button.dataset.bound = "1";
        button.innerHTML = '<i class="fa-solid fa-hammer" aria-hidden="true"></i>';
        button.addEventListener("click", (event) => {
            event.preventDefault();
            event.stopPropagation();
            openCharacterInStudio();
        });
    }
    button.hidden = false;
    button.title = `Open ${character.name || "this card"} in Lore Foundry`;
}

async function openCharacterInStudio() {
    const context = getContext();
    const character = context?.characters?.[context.characterId];
    if (!character) return;
    const { setMode, setCardTarget } = await import("./src/wizardData.js");
    const { MODE_CHARACTER } = await import("./src/config.js");
    setMode(MODE_CHARACTER);
    setCardTarget({ avatar: String(character.avatar || ""), name: String(character.name || "") });
    await openStudio();
    const { renderCardPane } = await import("./src/cardPanel.js");
    await renderCardPane();
}

// The panel re-renders whenever the selected character changes, so the button
// is re-mounted (cheaply, idempotently) on each of those events.
function refreshCharacterPanelButton() {
    try {
        addCharacterPanelButton();
    } catch (error) {
        console.warn(`[${extensionName}] Character panel button refresh failed:`, error);
    }
}

// Entry point in the native Worlds/Lorebooks panel header: a hammer icon
// right before the "?" docs link. Target verified from the user's pasted
// DOM: #WorldInfo > h3.margin0 > a.notes-link (fa-circle-question).
function addWorldInfoButton() {
    if ($("#lf_world_button").length) return; // duplicate-mount guard
    const anchor = $("#WorldInfo h3 a.notes-link");
    if (!anchor.length) {
        console.warn(`[${extensionName}] Worlds/Lorebooks header link not found — markup differs in this ST version.`);
        return;
    }
    const button = $(`
        <div id="lf_world_button" class="fa-solid fa-hammer interactable" tabindex="0" role="button"
             title="Lore Foundry Studio — research, entries, commit"></div>
    `);
    anchor.before(button);
    button.on("click", openStudio);
    console.log(`[${extensionName}] World Info header button added (before the ? link)`);
}

jQuery(async () => {
    console.log(`[${extensionName}] Loading...`);
    try {
        loadExtensionSettings(extensionName);
        const settingsHtml = await $.get(`${extensionFolderPath}/example.html`);
        $("#extensions_settings2").append(settingsHtml);

        initSettings();
        $("#lf_open_studio").on("click", openStudio);
        addWorldInfoButton();
        refreshCharacterPanelButton();

        // Safety net: if the panel mounts later than we do, retry once
        if (!$("#lf_world_button").length && event_types.APP_READY) {
            eventSource.once(event_types.APP_READY, addWorldInfoButton);
        }
        if (event_types.APP_READY) eventSource.once(event_types.APP_READY, refreshCharacterPanelButton);
        for (const name of ["CHARACTER_SELECTED", "CHAT_CHANGED", "CHARACTER_EDITED", "CHARACTER_RENAMED"]) {
            if (event_types[name]) eventSource.on(event_types[name], refreshCharacterPanelButton);
        }

        console.log(`[${extensionName}] ✅ Loaded successfully`);
    } catch (error) {
        console.error(`[${extensionName}] ❌ Failed to load:`, error);
    }
});
