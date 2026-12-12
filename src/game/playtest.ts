// A playtest build (the playtest site's, built with VITE_PLAYTEST=1): the whole dev menu (F9), and
// nothing of a save leaves it (no export, no cloud save), so what the tools do stays on the site.
// Saves come in by import as anywhere.
export const PLAYTEST = import.meta.env.VITE_PLAYTEST === "1";

// The dev menu and what it drives: the dev server's, and a playtest build's
export const DEV_TOOLS = import.meta.env.DEV || PLAYTEST;
