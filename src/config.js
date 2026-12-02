// App identity, defaults and schema constants.
// extensionName is the extension_settings key that holds every session,
// source, proposal and draft — renaming it orphans that data, so only the
// display name (APP_NAME) is ever changed.
export const extensionName = "lorebook-forge";
export const extensionFolderPath = "scripts/extensions/third-party/" + extensionName;

// Lore Foundry: lorebook + character-card authoring studio.
export const APP_NAME = "Lore Foundry";
export const APP_VERSION = "0.3.0";

// Authoring focus of a project (wizard session).
export const MODE_LOREBOOK = "lorebook";
export const MODE_CHARACTER = "character";

export const defaultSettings = {
    searxngUrl: "http://localhost:8888",
    drafts: [], // entry drafts awaiting commit to a lorebook
    wizardSessions: [],
    wizardSessionId: "",
    chatContextTokens: 64000, // wizard chat context window (tokens) — see settings.js
    draftsPanelWidth: 340, // persisted drag-resize width (px)
    theme: "obsidian-cyber", // Studio theme preset (data-theme on the root)
    provenance: {}, // lorebook name -> { uid: {sourceId, title, url, hash, at} }
};
