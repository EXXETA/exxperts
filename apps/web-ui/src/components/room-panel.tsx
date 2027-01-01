// The panel beside a room's chat: its tabs, by name, and what the person last did with it on this browser. On a phone the
// same places are tabs under the room's name, and each takes the whole screen.

import { createContext, type KeyboardEvent, type ReactNode, useContext, useEffect, useLayoutEffect, useRef } from "react";
import { MEMORY_TAB_LABEL, notesPhrase } from "../memory-surface-copy";
import { isTouchScreen } from "../platform";
import { usePanelCovers } from "../sidebar-collapse";
import { type RemoteClientContext, useRemoteClientContext } from "../remote-client-context";
import { usePanelCounts } from "../room-panel-counts";
import { CloseIcon } from "./icons";
import { usePhoneApp } from "../phone/phone-app";
import { closeWords, SideButton } from "./side-button";
import { escapeLayerOpen } from "./use-escape-key";
import { plural } from "../words";

/** Which tab the panel beside the chat shows. */
export type RoomPanelTab = "files" | "memory" | "computer";

const PANEL_TAB_KEY = "exxperts.room-panel-tab";
/** The tab last chosen in each room, the last room first: [room, tab]. */
const PANEL_TABS_KEY = "exxperts.room-panel-tabs";
const PANEL_CLOSED_KEY = "exxperts.room-panel-closed";
/** The rooms whose panel the person opened themselves, the last first: it stands open there also while the room knows nothing. */
const PANEL_OPENED_KEY = "exxperts.room-panel-opened";
const ROOMS_KEPT = 100;
/** From this window width the panel stands open beside the chat, unless the person closed it. */
export const WIDE_PANEL_WINDOW = 1180;

function tabsByRoom(): Array<[string, RoomPanelTab]> {
	try {
		const kept: unknown = JSON.parse(localStorage.getItem(PANEL_TABS_KEY) ?? "[]");
		if (!Array.isArray(kept)) return [];
		// The browser once had a tab of its own: a room left on it is on its computer now.
		return kept.map((one) => (Array.isArray(one) && one[1] === "browser" ? [one[0], "computer"] : one)).filter((one): one is [string, RoomPanelTab] => Array.isArray(one) && typeof one[0] === "string" && TABS.has(one[1]));
	} catch {
		return [];
	}
}
const TABS: ReadonlySet<unknown> = new Set<RoomPanelTab>(["files", "memory", "computer"]);

/**
 * The tab last chosen in this room, on this device. A room where none was chosen yet shows its files where those were
 * chosen last elsewhere, else its memory: a page or a command that one room was at says nothing about another.
 */
export function readRoomPanelTab(roomId: string | undefined): RoomPanelTab {
	const own = tabsByRoom().find(([id]) => id === roomId)?.[1];
	if (own) return own;
	try {
		return localStorage.getItem(PANEL_TAB_KEY) === "files" ? "files" : "memory";
	} catch {
		return "memory";
	}
}

export function keepRoomPanelTab(tab: RoomPanelTab, roomId: string | undefined): void {
	try {
		localStorage.setItem(PANEL_TAB_KEY, tab);
		if (roomId) localStorage.setItem(PANEL_TABS_KEY, JSON.stringify([[roomId, tab], ...tabsByRoom().filter(([id]) => id !== roomId)].slice(0, ROOMS_KEPT)));
	} catch { /* not kept: the panel opens on the memory next time */ }
}

/** The window is wide enough for the panel to stand beside the chat by itself. */
export const panelStandsOpen = (): boolean => typeof window !== "undefined" && window.innerWidth >= WIDE_PANEL_WINDOW;

/** Words begun in the panel, as in a note of the memory: it goes only by the person's own press. */
export const writtenInPanel = (): boolean => [...document.querySelectorAll<HTMLTextAreaElement>(".workbench > .attachments-panel textarea")].some((box) => box.value.trim() !== "");

/** Opened or closed by the person: kept only where the panel stands open, since in a narrow window it is opened for a look. */
export function keepRoomPanelClosed(closed: boolean, roomId?: string): void {
	if (!panelStandsOpen()) return;
	try {
		if (roomId) localStorage.setItem(PANEL_OPENED_KEY, JSON.stringify([...(closed ? [] : [roomId]), ...openedByPerson().filter((id) => id !== roomId)].slice(0, ROOMS_KEPT)));
		if (closed) localStorage.setItem(PANEL_CLOSED_KEY, "1");
		else localStorage.removeItem(PANEL_CLOSED_KEY);
	} catch { /* not kept: the panel stands open next time */ }
}

function openedByPerson(): string[] {
	try {
		const kept: unknown = JSON.parse(localStorage.getItem(PANEL_OPENED_KEY) ?? "[]");
		return Array.isArray(kept) ? kept.filter((id): id is string => typeof id === "string") : [];
	} catch {
		return [];
	}
}

function closedByPerson(): boolean {
	try {
		return localStorage.getItem(PANEL_CLOSED_KEY) !== null;
	} catch {
		return false;
	}
}

/**
 * The panel as a room opens, and as the window crosses the width it stands open at: open on the person's tab on a wide
 * window unless they closed it, or the room has no note yet and they never opened it there, else closed: an empty panel beside an empty chat only takes room.
 * From one room to the next it stays as it stands (`stands`), so the chat's edge doesn't move under the eye.
 * `knows` is unset until the room list has said it. `onArrive` comes with the room, before it is painted; `onWindow` with a window
 * that got wide or narrow while the room stays; `onEscape` with Esc while the keyboard is in the panel, outside its fields.
 */
export function useRoomPanel({ roomId, offered, knows, stands, onArrive, onWindow, onEscape }: { roomId: string | null; offered: boolean; knows: boolean | undefined; stands: (roomId: string) => boolean; onArrive: (open: boolean) => void; onWindow: (open: boolean) => void; onEscape: () => void }): void {
	const now = useRef({ roomId, offered, knows, stands, onArrive, onWindow, onEscape });
	now.current = { roomId, offered, knows, stands, onArrive, onWindow, onEscape };
	const known = knows !== undefined, arrived = useRef<string | null>(null);
	useLayoutEffect(() => {
		const open = roomId !== null && offered && roomPanelWillOpen(now.current.knows === true || now.current.stands(roomId));
		const here = roomId !== null && offered ? roomId : null;
		// The list's word comes after the room did: it may open the panel, never close one the person has opened since.
		if (arrived.current !== null && arrived.current === here && !open) return;
		arrived.current = here;
		now.current.onArrive(open);
	}, [roomId, offered, known]);
	useEffect(() => {
		if (typeof window.matchMedia !== "function") return;
		const wide = window.matchMedia(`(min-width: ${WIDE_PANEL_WINDOW}px)`);
		let opened: string | null = null;
		const changed = () => {
			const { roomId: room, offered: may, knows: used, onWindow: tell } = now.current;
			if (room === null || !may) return;
			// One opened in the narrow window stays in the wide one, and there again after it: zoomed out a step and back, nothing has changed.
			if (wide.matches) opened = document.querySelector(".workbench > .attachments-panel") ? room : null;
			if (wide.matches ? !opened && used === true && !closedByPerson() : opened !== room) tell(wide.matches);
		};
		wide.addEventListener("change", changed);
		return () => wide.removeEventListener("change", changed);
	}, []);
	// Standing beside the chat it is no layer over it: Esc in the message box is the room's own, and Esc in a web page the page's.
	// Heard on the page's body, after what is open inside the panel and before the room, so one Esc never also answers a question.
	useEffect(() => {
		const onKey = (event: globalThis.KeyboardEvent) => {
			if (event.key !== "Escape" || event.defaultPrevented || escapeLayerOpen() || !panelStandsOpen() || !(event.target instanceof HTMLElement)) return;
			if (event.target.closest(".workbench > .attachments-panel:not(.browser-panel:not([data-start]))") && !event.target.closest("input, textarea, [contenteditable], [role=menu], [role=dialog]")) {
				event.preventDefault();
				event.stopPropagation();
				now.current.onEscape();
			}
		};
		document.body.addEventListener("keydown", onKey);
		return () => document.body.removeEventListener("keydown", onKey);
	}, []);
}

/** Whether the panel has something to show there: the room list says the room holds a note or an open item, or the person opened it there before. A temporary chat notes nothing. Unset while the room isn't listed. */
export const panelHasUse = (status: { id: string; notes?: number; temporary?: true } | undefined): boolean | undefined => status && ((status.notes !== 0 && !status.temporary) || openedByPerson().includes(status.id));

/** Whether a room about to open will show its panel, so its frame can keep the panel's place. */
export const roomPanelWillOpen = (knows: boolean): boolean => knows && panelStandsOpen() && !closedByPerson();

/** Left, Right, Home and End go through a row of tabs, as in every tab row. */
function moveInTabs(event: KeyboardEvent<HTMLElement>): void {
	const tabs = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')];
	const at = tabs.indexOf(document.activeElement as HTMLElement);
	const to = event.key === "ArrowRight" ? at + 1 : event.key === "ArrowLeft" ? at - 1 : event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : null;
	if (at < 0 || to === null) return;
	event.preventDefault();
	const next = tabs[(to + tabs.length) % tabs.length]!;
	const name = next.dataset.tab;
	next.focus();
	if (next.getAttribute("aria-selected") !== "true") next.click();
	// The panel of the tab chosen may draw a strip of its own: the keyboard goes on in that one.
	requestAnimationFrame(() => { if (document.activeElement === document.body) document.querySelector<HTMLElement>(`.panel-tabs [data-tab="${name}"]`)?.focus(); });
}

/** The tabs this device has in a room, in order. A shared server's rooms have no computer, a temporary chat no memory; on a paired phone it is the browser alone (room-computer.tsx). */
export const roomPanelTabs = (context: RemoteClientContext, temporary = false): RoomPanelTab[] => [...(temporary ? [] : ["memory" as const]), "files", ...(context.sharedServer ? [] : ["computer" as const])];

/** What the answer under way does beside the chat, in words: from any other tab, the Browser's says so. */
export const PlacesAtWork = createContext<{ readonly [place in RoomPanelTab]?: string }>({});
export const BROWSER_WORKS = "The room is working here";

/** Whose panel it is; a temporary chat notes nothing, so its panel has no memory. */
export const PanelRoom = createContext<{ temporary?: boolean; asks?: boolean }>({});

export const ASKS_IN_CHAT = "The room asks you something in the chat";

export function TurnLine({ tone, text, more = "", children }: { tone: string; text: string; more?: string; children?: ReactNode }) {
	return <footer className="browser-turn" data-tone={tone} role="status"><i aria-hidden="true" /><p><b>{text}</b>{more && <span>{more}</span>}</p>{children}</footer>;
}

export function AsksInChat({ onShow }: { onShow: () => void }) {
	const covers = usePanelCovers(), { asks } = useContext(PanelRoom);
	return covers && asks ? <TurnLine tone="asks" text={ASKS_IN_CHAT}><button type="button" className="rs-btn rs-btn-sm" onClick={onShow}>Show me</button></TurnLine> : null;
}

/**
 * The panel's head: its places by name, Memory first, and the button that closes the panel. `bare`: beside a page of its own
 * (All changes), which has its own name and way back.
 */
export function PanelTabs({ current, filesLabel, onTab, onClose, bare = false }: { current: RoomPanelTab; filesLabel: string; onTab: (tab: RoomPanelTab) => void; onClose: () => void; bare?: boolean }) {
	const context = useRemoteClientContext();
	const counts = usePanelCounts();
	const atWork = useContext(PlacesAtWork);
	const room = useContext(PanelRoom);
	const phoneApp = usePhoneApp();
	// Said to who can't see the notes or the files under the name.
	const held: Partial<Record<RoomPanelTab, { count: number; of: string }>> = {
		memory: { count: counts.notes ?? 0, of: notesPhrase(counts.notes ?? 0) },
		files: { count: counts.files ?? 0, of: plural(counts.files ?? 0, "{n} file|{n} files") },
	};
	const labelOf = (value: RoomPanelTab) => (value === "files" ? filesLabel : PLACE_NAMES[value]);
	const tab = (value: RoomPanelTab) => {
		const open = current === value, { count = 0, of } = held[value] ?? {};
		const working = open ? undefined : atWork[value];
		const more = working ?? (count > 0 ? of : undefined);
		const rest = { role: "tab", tabIndex: open ? 0 : -1, className: `panel-tab${open ? " panel-tab-on" : ""}`, "aria-selected": open, "aria-description": more, title: working ?? PLACE_MEANS[value] };
		return <button key={value} {...rest} type="button" data-tab={value} onClick={() => { if (!open) onTab(value); }}><span className="panel-tab-label" data-words={labelOf(value)}>{labelOf(value)}</span>{working && <i className="panel-tab-runs" aria-hidden="true" />}</button>;
	};
	return (
		<div className="panel-tabs">
			{!bare && <h2 className="sr-only">{labelOf(current)}</h2>}
			{!bare && <div className="panel-tabs-row" role="tablist" aria-label={BESIDE_CHAT_LABEL} onKeyDown={moveInTabs}>{roomPanelTabs(context, room.temporary).map(tab)}</div>}
			{/* On a phone held sideways a cross closes. */}
			{!phoneApp && <SideButton open onClick={onClose} />}
			{phoneApp && <button type="button" className="rs-btn rs-btn-icon rs-btn-sm artifact-viewer-close" onClick={onClose} aria-label={closeWords(labelOf(current))} title="Close"><CloseIcon size={18} /></button>}
		</div>
	);
}
/** What each place is for, as its name is pointed at. */
const PLACE_MEANS: Record<RoomPanelTab, string> = { memory: "What this room remembers", files: "Files you add and files it makes", computer: "Websites it opens for you" };

export const BESIDE_CHAT_LABEL = "Beside the chat";

/** What the phone's tabs show: the chat, or one of the panel's tabs over the whole screen. */
export interface RoomPlaces {
	current: "chat" | RoomPanelTab;
	/** The places this room has, in order, after the chat. */
	places: readonly RoomPanelTab[];
	onGo: (place: "chat" | RoomPanelTab) => void;
}

export const PLACE_NAMES: Record<"chat" | RoomPanelTab, string> = { chat: "Chat", memory: MEMORY_TAB_LABEL, files: "Files", computer: "Browser" };

/** Back in the chat to write in it. The arrows, which walk the tabs, stay on the tab. */
function typeInChat(): void {
	if (!isTouchScreen()) requestAnimationFrame(() => document.querySelector<HTMLElement>(".composer-box textarea")?.focus({ preventScroll: true }));
}

/** The room's places by name, under its bar on a phone. */
export function RoomPlaceTabs({ places: { current, places, onGo } }: { places: RoomPlaces }) {
	return (
		<div className="room-places" role="tablist" aria-label="In this room" onKeyDown={moveInTabs}>
			{(["chat", ...places] as const).map((place) => (
				<button key={place} type="button" role="tab" data-tab={place} tabIndex={current === place ? 0 : -1} aria-selected={current === place} onClick={(event) => { if (current !== place) onGo(place); if (place === "chat" && (event.detail > 0 || current === "chat")) typeInChat(); }}>{PLACE_NAMES[place]}</button>
			))}
		</div>
	);
}
