

// A stored width means the user dragged the divider. The old key also captured
// auto-persisted defaults, which would mask the equal-split open size forever,
// so the key is bumped once instead of migrating those values.
const KNOWLEDGE_PANE_WIDTH_STORAGE_KEY = "exxperts.rightPane.width";

const RIGHT_PANE_MIN_WIDTH = 360;
// Keep at least this much of the workbench for the chat column when the pane
// grows; without it a wide pane can squeeze the chat (a 1fr track) to zero.
const RIGHT_PANE_MIN_CHAT_WIDTH = 360;
const RIGHT_PANE_RESIZER_WIDTH = 8;

function getRightPaneMaxWidth(hostWidth?: number) {
	// Clamp against the workbench (chat + divider + pane) when we can measure
	// it; the window is only a bootstrap fallback (initial state, no ref yet).
	if (typeof hostWidth === "number" && hostWidth > 0) {
		return Math.floor(hostWidth - RIGHT_PANE_RESIZER_WIDTH - RIGHT_PANE_MIN_CHAT_WIDTH);
	}
	if (typeof window === "undefined") return 820;
	return Math.floor(window.innerWidth * 0.7);
}

function clampRightPaneWidth(width: number, hostWidth?: number) {
	const max = Math.max(RIGHT_PANE_MIN_WIDTH, getRightPaneMaxWidth(hostWidth));
	return Math.max(RIGHT_PANE_MIN_WIDTH, Math.min(max, Math.round(width)));
}

function getDefaultKnowledgePaneWidth() {
	if (typeof window === "undefined") return 520;
	return clampRightPaneWidth(window.innerWidth * 0.5);
}

function equalSplitPaneWidth(hostWidth?: number) {
	// The pane opens sharing the workbench with the chat half and half; the
	// sidebar sits outside the workbench, so this splits what they share.
	if (typeof hostWidth === "number" && hostWidth > 0) {
		return clampRightPaneWidth(Math.floor((hostWidth - RIGHT_PANE_RESIZER_WIDTH) / 2), hostWidth);
	}
	return getDefaultKnowledgePaneWidth();
}

/** The width the person gave the room's panel, on Memory or Files. An open file has the wider one above. */
const SIDE_PANEL_WIDTH_STORAGE_KEY = "exxperts.sidePanel.width";
/** A column of short notes, with the panel's tabs and marks in its head whole. */
const SIDE_PANEL_WIDTH = 348;
const SIDE_PANEL_MIN_WIDTH = 300;
/** On a big screen the panel starts wider, so its notes don't stand in a thin strip beside an almost empty chat. */
const SIDE_PANEL_MAX_START_WIDTH = 460;
const startWidth = (): number => Math.round(Math.max(SIDE_PANEL_WIDTH, Math.min(SIDE_PANEL_MAX_START_WIDTH, window.innerWidth * 0.19)));

function clampSidePanelWidth(width: number, hostWidth?: number) {
	return Math.max(SIDE_PANEL_MIN_WIDTH, Math.min(Math.max(SIDE_PANEL_MIN_WIDTH, getRightPaneMaxWidth(hostWidth)), Math.round(width)));
}

function readSidePanelWidth(): number {
	try {
		return Number(localStorage.getItem(SIDE_PANEL_WIDTH_STORAGE_KEY)) || startWidth();
	} catch {
		return startWidth();
	}
}

function keepSidePanelWidth(width: number): void {
	try { localStorage.setItem(SIDE_PANEL_WIDTH_STORAGE_KEY, String(width)); } catch { /* not kept: the usual width next time */ }
}

/** The width the person gave the panel with the browser in it. */
const BROWSER_PANE_WIDTH_STORAGE_KEY = "exxperts.browserPane.width";
// The chat beside a page that is watched: still wide enough to read and answer in.
const CHAT_BESIDE_BROWSER_WIDTH = 460;

/** The browser opens with all the room the chat can spare, and never less than half. */
function browserPaneDefaultWidth(hostWidth?: number) {
	const host = typeof hostWidth === "number" && hostWidth > 0 ? hostWidth : typeof window === "undefined" ? 1280 : window.innerWidth;
	return Math.max(equalSplitPaneWidth(hostWidth), host - RIGHT_PANE_RESIZER_WIDTH - CHAT_BESIDE_BROWSER_WIDTH);
}

export { clampSidePanelWidth, keepSidePanelWidth, readSidePanelWidth };
export { BROWSER_PANE_WIDTH_STORAGE_KEY, browserPaneDefaultWidth, KNOWLEDGE_PANE_WIDTH_STORAGE_KEY, clampRightPaneWidth, equalSplitPaneWidth, getDefaultKnowledgePaneWidth };
