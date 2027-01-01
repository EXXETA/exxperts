// What stood around a room's chat as the person left it: the marks in its message box, those in its bar, and its panel.
// The next room's frame shows them until that room is there, so that a move changes the words and never blinks: without
// them the whole right side went empty and came back at each press. Copies of what was on screen, in this page's memory
// only, dead to every press and key; nothing in them is ever read as the room's state.
import { whenForgotten } from "./components/kept-state";
import { onFolderFilesChanged } from "./folder-changes";
import { onMemoryChanged, onMemoryWritten } from "./memory-entries-api";
import type { PersistentAgentId } from "./types";

export interface RoomPicture {
	/** The panel beside the chat, and its tab, null for the side chat; null while it was closed. */
	panel: { tab: string | null; node: HTMLElement } | null;
	/** What stands at the left of the box's bottom row, and at its right before Send. */
	left: HTMLElement | null;
	right: HTMLElement | null;
	/** Who answers, in the row under the box. */
	model: HTMLElement | null;
	/** The call's button stood where Send does. */
	calls: boolean;
	/** The marks at the end of the room's bar, and the button that opens its panel, which stands there while that is closed. */
	bar: HTMLElement | null;
	opensPanel: HTMLElement | null;
}

/** The rooms a person goes between; the one left longest ago makes room. */
const PICTURES_KEPT = 10;
const pictures = new Map<PersistentAgentId, RoomPicture>();
let last: RoomPicture | null = null;

/** A copy with what is drawn in it, as the small pictures of files are: copied alone, their places come out empty. */
export function copyDrawn(node: HTMLElement): HTMLElement {
	const copy = node.cloneNode(true) as HTMLElement, canvases = node.querySelectorAll("canvas");
	copy.querySelectorAll("canvas").forEach((canvas, at) => { try { canvas.getContext("2d")?.drawImage(canvases[at]!, 0, 0); } catch { /* a page's own picture may not be copied: its place stays empty */ } });
	return copy;
}

let copies = 0;
/** A drawing names its own colours and shapes, as a door does the colour of its glass: the copy has them under names of its own, or it would be drawn without. */
function ownNames(drawing: Element): void {
	const start = `still-${++copies}-`, parts = [...drawing.querySelectorAll("*")], names = new Set(parts.map((part) => part.id).filter(Boolean));
	for (const part of parts) for (const { name, value } of [...part.attributes]) {
		if (name === "id") part.id = start + value;
		else if (value.includes("#")) part.setAttribute(name, value.replace(/#([^)"'\s]+)/g, (whole, of: string) => (names.has(of) ? `#${start}${of}` : whole)));
	}
}

/** A copy that is only looked at: no name another part of the page could find it by, and nothing in it that would load or run again. */
function still(node: HTMLElement, pictures = false): HTMLElement {
	const copy = copyDrawn(node);
	if (pictures) drawnPictures(node, copy);
	copy.querySelectorAll("iframe, video, audio, input[type=file], [role=menu], [role=dialog]").forEach((part) => part.remove());
	for (const drawing of copy.querySelectorAll("svg:has([id])")) ownNames(drawing);
	for (const named of [copy, ...copy.querySelectorAll(":not(svg *)[id], [autofocus]")]) { named.removeAttribute("id"); named.removeAttribute("autofocus"); }
	// Nor is a message, a report or a note in it one to go to (finder-jump.ts).
	for (const place of copy.querySelectorAll<HTMLElement>("[data-item], [data-job], [data-note]")) for (const name of ["data-item", "data-job", "data-note"]) place.removeAttribute(name);
	return copy;
}

/** Where a picture stands and how it is cut. */
const PICTURE_STYLE = ["display", "position", "inset", "width", "height", "margin", "padding", "border", "border-radius", "background-color", "box-sizing", "object-fit", "object-position", "opacity", "transform"];
/** The pictures in sight as they are drawn now: a copied one is read anew, and until it is there its place is empty and the words close up. */
function drawnPictures(node: HTMLElement, copy: HTMLElement): void {
	const copies = copy.querySelectorAll("img");
	node.querySelectorAll("img").forEach((picture, at) => {
		const { top, bottom, width, height } = picture.getBoundingClientRect();
		if (!picture.complete || !picture.naturalWidth || !width || !height) return;
		const drawn = document.createElement("canvas"), style = getComputedStyle(picture);
		// As sharp as the screen shows it, and only what is in sight takes the time to be drawn.
		const scale = Math.min(1, (Math.max(width / picture.naturalWidth, height / picture.naturalHeight)) * devicePixelRatio);
		drawn.className = picture.className;
		for (const name of PICTURE_STYLE) drawn.style.setProperty(name, style.getPropertyValue(name));
		if (bottom > 0 && top < innerHeight) {
			drawn.width = Math.max(1, Math.round(picture.naturalWidth * scale));
			drawn.height = Math.max(1, Math.round(picture.naturalHeight * scale));
			drawn.getContext("2d")?.drawImage(picture, 0, 0, drawn.width, drawn.height);
		}
		copies[at]?.replaceWith(drawn);
	});
}

const barParts = "button, .composer-actions";
/** The box's right end without Stop, Send and what belongs to an answer or to words typed there. */
function restingControls(controls: HTMLElement): HTMLElement {
	const copy = still(controls);
	for (const part of [...copy.children]) if (!part.matches(".composer-actions")) part.remove();
	copy.querySelectorAll(".composer-actions > *").forEach((part) => { if (!part.matches(barParts)) part.remove(); });
	return copy;
}

const panelPicture = (workbench: HTMLElement): RoomPicture["panel"] => {
	const panel = workbench.querySelector<HTMLElement>(":scope > .attachments-panel:not(.artifact-viewer)");
	return panel && { tab: panel.querySelector(".panel-tab-on")?.getAttribute("data-tab") ?? null, node: still(panel) };
};
/** The panel a file stands in place of. */
let behind: { agentId: PersistentAgentId; panel: RoomPicture["panel"] } | null = null;
export function keepPanelBehind(agentId: PersistentAgentId, workbench: HTMLElement | null): void {
	const panel = workbench && panelPicture(workbench);
	if (panel) behind = { agentId, panel };
}

/** Taken as the person presses, before anything covers the room. `panelRead`: a panel left before its notes or files were read shows none of them, and is no picture of it. */
export function takeRoomPicture(agentId: PersistentAgentId, workbench: HTMLElement | null, panelRead: (tab: string | null) => boolean): void {
	if (!workbench) return;
	const find = (what: string) => workbench.querySelector<HTMLElement>(what);
	const status = find(".composer-box-status"), controls = find(".composer-box-controls"), model = find(".composer-under-controls"), bar = find(".topbar-actions");
	const panel = panelPicture(workbench);
	const picture: RoomPicture = {
		panel: panel ? (panelRead(panel.tab) ? panel : null) : (find(":scope > .artifact-viewer") && behind?.agentId === agentId ? behind.panel : null),
		// While something is dictated or talked, other marks stand there: the last ones seen at rest serve.
		left: status ? still(status) : last?.left ?? null,
		right: status && controls ? restingControls(controls) : last?.right ?? null,
		model: model ? still(model) : last?.model ?? null,
		// A room that can't go on has none, and the next one may.
		calls: find(".voice-talk-btn, .room-model-notice") !== null || last?.calls === true,
		bar: bar && still(bar),
		opensPanel: null,
	};
	// The way back stands for one visit only, and the frame has its own.
	picture.bar?.querySelector(".way-back")?.remove();
	picture.opensPanel = picture.bar?.querySelector<HTMLElement>(".side-button") ?? null;
	picture.opensPanel?.remove();
	last = picture;
	pictures.delete(agentId);
	pictures.set(agentId, picture);
	while (pictures.size > PICTURES_KEPT) pictures.delete(pictures.keys().next().value!);
}

/** The room's own panel as it was left there, at the place it opens at now. */
export function ownPanelPicture(agentId: PersistentAgentId, tab: string | null): HTMLElement | null {
	const panel = pictures.get(agentId)?.panel;
	return panel && panel.tab === tab ? panel.node : null;
}
/** The marks around the message box: the room's own as they were, else the last room's. */
export function framePicture(agentId: PersistentAgentId): { around: RoomPicture | null; own: boolean } {
	const own = pictures.get(agentId);
	return { around: own ?? last, own: own !== undefined };
}
export const lastRoomPicture = (): RoomPicture | null => last;

/** What the frame of the room gone to still waits for: whether it is there, who tells, and how long it is worth waiting for. */
export interface PageParts { now: () => boolean; on: (listener: () => void) => () => void; within?: number }

/** How long what was left may stand while a room opens. */
export const LEFT_STANDS_MS = 500;
/**
 * A picture of what is left, to lie over the next room's frame while that would still come in parts: before the page's
 * first room nothing here says what stands around a chat, and a room not read yet has no messages or no notes. `whole` tells
 * when the frame has them; without it only the room itself ends it. The frame has the keys from the press all the same, and the
 * first one shows it. Taken at the press.
 */
export function pictureOfLeft(left: HTMLElement | null, whole?: PageParts): (() => () => void) | null {
	if (!left || whole?.now()) return null;
	const at = left.getBoundingClientRect(), since = performance.now(), cover = still(left, true);
	const typed = left.querySelectorAll("textarea");
	cover.querySelectorAll("textarea").forEach((box, index) => { box.value = typed[index]?.value ?? ""; });
	cover.classList.add("page-left");
	cover.inert = true;
	cover.setAttribute("aria-hidden", "true");
	Object.assign(cover.style, { left: `${at.x}px`, top: `${at.y}px`, width: `${at.width}px`, height: `${at.height}px`, padding: getComputedStyle(left).padding });
	const scrolls = (of: HTMLElement) => [of, ...of.querySelectorAll<HTMLElement>(".messages, .memory-panel-body, .att-list, .att-body")];
	const places = scrolls(left).map((part) => part.scrollTop);
	// Once the new room was seen, what was left never comes back over it, also where the frame is drawn anew on the way.
	let seen = false;
	return () => {
		const stands = since + (whole?.within ?? LEFT_STANDS_MS) - performance.now();
		if (seen || stands <= 0 || whole?.now()) return () => {};
		const end = () => {
			window.clearTimeout(timer);
			document.removeEventListener("keydown", show, true);
			stop?.();
			cover.remove();
		};
		const show = () => { seen = true; end(); };
		const timer = window.setTimeout(show, stands);
		const stop = whole?.on(() => { if (whole.now()) show(); });
		document.addEventListener("keydown", show, true);
		document.body.append(cover);
		scrolls(cover).forEach((part, index) => { part.scrollTop = places[index] ?? 0; });
		return end;
	};
}

/** Whatever takes a room's words away takes its picture too. */
export function dropRoomPicture(agentId: PersistentAgentId): void {
	if (pictures.get(agentId) === last) last = last && { ...last, panel: null };
	if (behind?.agentId === agentId) behind = null;
	pictures.delete(agentId);
}
const dropPanels = () => {
	pictures.clear();
	behind = null;
	if (last) last = { ...last, panel: null };
};
onMemoryChanged(dropRoomPicture);
onFolderFilesChanged((agentId) => {
	const kept = pictures.get(agentId);
	if (kept) pictures.set(agentId, { ...kept, panel: null });
	if (behind?.agentId === agentId) behind = null;
});
// A note given to all rooms stands in each of their panels.
onMemoryWritten(dropPanels);
whenForgotten(() => { pictures.clear(); last = behind = null; });

/** How long the panel waits behind its picture for what it reads. */
const PANEL_WAITS_MS = 1_500;

/**
 * A room's files or workspace are read once the room is there: until they are, what stood there last time lies over them.
 * It goes as soon as the panel says the same, at the first press or key, and after a second and a half whatever the panel says: a room that opens keeps its computer busy for most of one.
 */
export function holdPanelPicture(panel: HTMLElement, picture: HTMLElement): () => void {
	const words = (of: Element) => (of.textContent ?? "").replace(/\s+/g, " ");
	const now = words(panel), was = words(picture);
	if (now === was) return () => {};
	const cover = document.createElement("div");
	cover.className = "panel-picture";
	cover.inert = true;
	cover.setAttribute("aria-hidden", "true");
	cover.append(...[...copyDrawn(picture).childNodes]);
	let timer = 0;
	const end = () => {
		window.clearTimeout(timer);
		watch.disconnect();
		document.removeEventListener("pointerdown", end, true);
		document.removeEventListener("keydown", end, true);
		cover.remove();
	};
	const watch = new MutationObserver(() => {
		const said = [...panel.children].filter((part) => part !== cover).map((part) => part.textContent ?? "").join("").replace(/\s+/g, " ");
		if (said === was) end();
	});
	panel.append(cover);
	watch.observe(panel, { childList: true, characterData: true, subtree: true });
	timer = window.setTimeout(end, PANEL_WAITS_MS);
	document.addEventListener("pointerdown", end, true);
	document.addEventListener("keydown", end, true);
	return end;
}
