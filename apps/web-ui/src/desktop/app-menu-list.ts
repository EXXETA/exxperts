import type { DoorState } from "../components/door-picture";
import type { RoomPanelTab } from "../components/room-panel";
import type { RoomRow } from "./shell-rooms";
import { language } from "../words";

// The menus of the desktop app: File, Edit, View, Rooms, Window and Help. They are written once, here, where the page
// knows what is open and which rooms there are. The shell makes the Mac's own menu bar of them, and takes their keys on
// every system (apps/desktop/src/app-menu.ts); on Windows, whose window has no menu bar, the page draws them
// (app-menu-button.tsx). This file only says what stands in them; app-menu.ts does it.

/** What the system does for the window in front. */
export type MenuRole = "undo" | "redo" | "cut" | "copy" | "paste" | "pasteAndMatchStyle" | "selectAll" | "resetZoom" | "zoomIn" | "zoomOut" | "togglefullscreen" | "reload" | "toggleDevTools" | "minimize" | "zoom" | "close" | "quit";
/** What the shell does itself. */
export type ShellAct = "updates" | "browser" | "wrong";

export interface MenuLine { line: true }
export interface MenuEntry {
	id: string;
	label: string;
	/** Its key as Electron writes one, "CmdOrCtrl+K". */
	keys?: string;
	/** The page takes the key already: it is only shown. */
	keyIsPages?: boolean;
	role?: MenuRole;
	shell?: ShellAct;
	off?: boolean;
	/** With a tick or without one. */
	on?: boolean;
	/** A room: its door, and what it says. */
	room?: { id: string; name: string; door: DoorState; says: string; pictures?: string[] };
}
export type MenuItem = MenuLine | MenuEntry;
export interface AppMenu { id: string; label: string; items: MenuItem[] }

export const isLine = (item: MenuItem): item is MenuLine => "line" in item;

export interface MenuState {
	mac: boolean;
	rooms: readonly RoomRow[];
	/** The room on screen. */
	openRoom: string | null;
	/** What stands beside its chat; null for nothing. */
	place: RoomPanelTab | null;
	places: readonly RoomPanelTab[];
	sidebar: boolean;
	/** The side chat stands beside the chat; undefined where a room has none. */
	side?: boolean;
	page: "home" | "rooms" | "scheduled" | "usage" | null;
	/** This person may make a room here, and change the open one. */
	makesRooms: boolean;
	changesRoom: boolean;
	/** The keys the person gave these (own-keys.ts), as Electron writes them; "" for keys it has no word for. */
	own?: Record<"newRoom" | "find" | "sidebar" | "side", string>;
}

const line: MenuLine = { line: true };
const PLACE_NAMES: Record<RoomPanelTab, string> = { memory: "Memory", files: "Files", computer: "Browser" };
/** As many as have a number of their own; the rest are under All rooms. */
const ROOMS_SHOWN = 9;

/** A Mac writes its menus with capitals, "Open Room in New Window"; Windows, and all else in the app, as a sentence. */
const SMALL = new Set(["a", "for", "in", "on", "or", "the", "to", "with"]);
const titleCase = (label: string): string => (language() !== "en" ? label : label.split(" ").map((word, at, all) => (word === "exxperts" || (SMALL.has(word) && at < all.length - 1) ? word : word.charAt(0).toUpperCase() + word.slice(1))).join(" "));

export function appMenus({ mac, rooms, openRoom, place, places, sidebar, side, page, makesRooms, changesRoom, own = { newRoom: "CmdOrCtrl+Shift+O", find: "CmdOrCtrl+K", sidebar: "CmdOrCtrl+B", side: "CmdOrCtrl+Shift+S" } }: MenuState): AppMenu[] {
	const pages = (act: keyof typeof own) => (own[act] ? { keys: own[act], keyIsPages: true } : {});
	const role = (name: MenuRole, label: string, keys?: string): MenuEntry => ({ id: name, label, role: name, ...(keys ? { keys } : {}) });
	const settings: MenuEntry = { id: "settings", label: "Settings…", keys: "CmdOrCtrl+,", keyIsPages: true };
	const about: MenuEntry = { id: "about", label: "About exxperts" };
	const updates: MenuEntry = { id: "updates", label: "Check for updates…", shell: "updates" };
	const browser: MenuEntry = { id: "browser", label: "Open in browser", shell: "browser" };
	const news = rooms.find(({ id, news: has }) => has && id !== openRoom);
	const all: AppMenu[] = [
		...(mac ? [{ id: "app", label: "exxperts", items: [about, updates, line, settings, line, browser] }] : []),
		{
			id: "file", label: "File", items: [
				{ id: "newRoom", label: "New room…", ...pages("newRoom"), off: !makesRooms },
				{ id: "ownWindow", label: "Open room in new window", keys: "CmdOrCtrl+Shift+N", off: !openRoom },
				line,
				{ id: "addFiles", label: "Add files to room…", off: !openRoom },
				{ id: "roomSettings", label: "Room settings…", keys: "CmdOrCtrl+Shift+,", keyIsPages: true, off: !openRoom || !changesRoom },
				line,
				...(mac ? [] : [settings, browser, line]),
				role("close", "Close window", mac ? "Cmd+W" : "Ctrl+W"),
				...(mac ? [] : [role("quit", "Quit exxperts")]),
			],
		},
		{
			id: "edit", label: "Edit", items: [
				role("undo", "Undo", "CmdOrCtrl+Z"),
				role("redo", "Redo", mac ? "Shift+Cmd+Z" : "Ctrl+Y"),
				line,
				role("cut", "Cut", "CmdOrCtrl+X"),
				role("copy", "Copy", "CmdOrCtrl+C"),
				role("paste", "Paste", "CmdOrCtrl+V"),
				role("pasteAndMatchStyle", "Paste without formatting", mac ? "Cmd+Option+Shift+V" : "Ctrl+Shift+V"),
				role("selectAll", "Select all", "CmdOrCtrl+A"),
				line,
				{ id: "find", label: "Find a room, note or message…", ...pages("find") },
			],
		},
		{
			id: "view", label: "View", items: [
				{ id: "sidebar", label: "Sidebar", ...pages("sidebar"), on: sidebar },
				...places.map((each): MenuEntry => ({ id: `place:${each}`, label: PLACE_NAMES[each], on: place === each, off: !openRoom })),
				...(side === undefined ? [] : [{ id: "side", label: "Ask on the side", ...pages("side"), on: side, off: !openRoom }]),
				line,
				role("resetZoom", "Actual size", "CmdOrCtrl+0"),
				role("zoomIn", "Zoom in", "CmdOrCtrl+Plus"),
				role("zoomOut", "Zoom out", "CmdOrCtrl+-"),
				line,
				role("togglefullscreen", "Full screen", mac ? "Ctrl+Cmd+F" : "F11"),
				line,
				role("reload", "Reload", "CmdOrCtrl+R"),
				role("toggleDevTools", "Developer tools", mac ? "Alt+Cmd+I" : "Ctrl+Shift+I"),
			],
		},
		{
			id: "rooms", label: "Rooms", items: [
				{ id: "news", label: "Next room with news", off: !news },
				line,
				...rooms.slice(0, ROOMS_SHOWN).map(({ id, name, door, says }, at): MenuEntry => ({ id: `room:${id}`, label: name, on: id === openRoom, keys: mac ? `Cmd+${at + 1}` : `Alt+${at + 1}`, keyIsPages: true, room: { id, name, door, says } })),
				...(rooms.length > 0 ? [line] : []),
				{ id: "page:rooms", label: "All rooms", on: page === "rooms" },
				{ id: "page:scheduled", label: "Scheduled", on: page === "scheduled" },
				line,
				{ id: "back", label: "Back", keys: mac ? "Cmd+[" : "Alt+Left", keyIsPages: true },
				{ id: "forward", label: "Forward", keys: mac ? "Cmd+]" : "Alt+Right", keyIsPages: true },
			],
		},
		{ id: "window", label: "Window", items: [role("minimize", "Minimize", mac ? "Cmd+M" : undefined), role("zoom", mac ? "Zoom" : "Maximize")] },
		{
			id: "help", label: "Help", items: [
				{ id: "how", label: "How exxperts works" },
				{ id: "shortcuts", label: "Keyboard shortcuts", keys: "CmdOrCtrl+/", keyIsPages: true },
				line,
				{ id: "wrong", label: "See what's wrong…", shell: "wrong" },
				...(mac ? [] : [updates, line, about]),
			],
		},
	];
	if (!mac) return all;
	return all.map((menu) => ({ ...menu, items: menu.items.map((item) => (isLine(item) || item.room ? item : { ...item, label: titleCase(item.label) })) }));
}
