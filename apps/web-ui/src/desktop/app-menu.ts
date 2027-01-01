import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { openShortcuts } from "../components/keys-list";
import type { RoomPanelTab } from "../components/room-panel";
import { openFinder } from "../finder-open";
import { goBack, goForward } from "../history-arrows";
import { type OwnKeyAct, useOwnKeys } from "../own-keys";
import { roomLook } from "../room-look";
import { toggleSidebar, useSidebarCollapsed } from "../sidebar-collapse";
import { appMenus, isLine, type AppMenu, type MenuEntry, type MenuState } from "./app-menu-list";
import { doorPng } from "./door-png";
import { openInOwnWindow } from "./room-window";
import { inRoomWindow, inSmallWindow, shell } from "./shell";

// The desktop app's menus (app-menu-list.ts) as they stand now, told to the shell and answered.

/** What only the app's page can do. */
export interface MenuWays {
	newRoom: () => void;
	settings: () => void;
	roomSettings: () => void;
	addFiles: () => void;
	side: () => void;
	place: (place: RoomPanelTab) => void;
	openRoom: (id: string) => void;
	page: (page: "home" | "rooms" | "scheduled") => void;
}

let menus: AppMenu[] = [];
const menuListeners = new Set<() => void>();
const subscribeMenus = (cb: () => void) => { menuListeners.add(cb); return () => { menuListeners.delete(cb); }; };
/** The menus as they stand, for the page that draws them. */
export const useMenus = (): AppMenu[] => useSyncExternalStore(subscribeMenus, () => menus);

/** The two windows the Help menu and the app's own menu open, drawn by app-menu-button.tsx. */
export type MenuWindow = "about" | "how" | null;
let menuWindow: MenuWindow = null;
const windowListeners = new Set<() => void>();
const subscribeWindow = (cb: () => void) => { windowListeners.add(cb); return () => { windowListeners.delete(cb); }; };
export const useMenuWindow = (): MenuWindow => useSyncExternalStore(subscribeWindow, () => menuWindow);
export function showMenuWindow(next: MenuWindow): void { menuWindow = next; for (const cb of [...windowListeners]) cb(); }

let act: (entry: MenuEntry) => void = () => {};
/** Does what a line of the menu says, from the drawn menu or the system's own. */
export function pickMenu(entry: MenuEntry): void {
	if (entry.off) return;
	if (entry.role) shell()?.menu.role(entry.role);
	else if (entry.shell) shell()?.menu.act(entry.shell);
	else act(entry);
}

/** A door in a Mac's menu, in points, and the pixels for it on a usual screen and on a sharp one. */
const DOOR_SIDE = 20, DOOR_PIXELS = [DOOR_SIDE, 2 * DOOR_SIDE];
const withPictures = async (all: AppMenu[]): Promise<AppMenu[]> => Promise.all(all.map(async (menu) => ({
	...menu,
	items: await Promise.all(menu.items.map(async (item) => (isLine(item) || !item.room ? item : { ...item, room: { ...item.room, pictures: await Promise.all(DOOR_PIXELS.map((side) => doorPng(item.room!.id, item.room!.name, item.room!.door, side, DOOR_SIDE))) } }))),
})));

const SOON_MS = 150;

/** A key was pressed and the page did not take it, as a window over the page has the keys. */
const keyIsHeld = (byKey: boolean): boolean => byKey && document.querySelector('[aria-modal="true"]:not(.rooms-sidebar), [role="alertdialog"]') !== null;
type FromSystem = (id: string, byKey: boolean) => void;
/** Answers the system's menu until it is called. */
function answerSystem(here: FromSystem): () => void {
	const page = window as unknown as { exxpertsMenu?: FromSystem };
	page.exxpertsMenu = here;
	return () => { delete page.exxpertsMenu; };
}

/** Keeps the menus as the page is, and answers them. Only in the desktop app's main window; a room's own window answers a few. */
export function useAppMenu(state: Omit<MenuState, "mac" | "sidebar" | "own">, ways: MenuWays): void {
	const collapsed = useSidebarCollapsed(), chosen = useOwnKeys();
	const keys = (act: OwnKeyAct) => (/^[A-Z]$/.test(chosen[act].key) ? `CmdOrCtrl+${chosen[act].shift ? "Shift+" : ""}${chosen[act].key}` : ""); // not shown
	const next = appMenus({ ...state, sidebar: !collapsed, own: { newRoom: keys("newRoom"), find: keys("find"), sidebar: keys("sidebar"), side: keys("side") }, mac: document.documentElement.classList.contains("desktop-app-mac") });
	const words = shell() && !inSmallWindow() ? JSON.stringify(next) : "";
	// A new colour or sign on a door is told too, though no word changed.
	const doors = useMemo(() => JSON.stringify(state.rooms.map(({ id, name }) => roomLook(id, name))), [state.rooms]);
	const now = useRef({ ways, state });
	now.current = { ways, state };
	useEffect(() => {
		if (!words) return;
		menus = JSON.parse(words) as AppMenu[];
		for (const cb of [...menuListeners]) cb();
		let old = false;
		const timer = window.setTimeout(() => { void withPictures(menus).then((drawn) => { if (!old) shell()?.menu.tell(drawn); }); }, SOON_MS);
		return () => { old = true; window.clearTimeout(timer); };
	}, [words, doors]);
	useEffect(() => {
		if (inRoomWindow()) {
			// What its keys do in it too. For all else the shell brings the app's window to the front (apps/desktop/src/app-menu.ts).
			const does: Record<string, () => void> = { find: () => openFinder(), settings: () => now.current.ways.settings(), shortcuts: openShortcuts };
			return answerSystem((id, byKey) => { if (!keyIsHeld(byKey)) does[id]?.(); });
		}
		if (!shell() || inSmallWindow()) return;
		act = ({ id }) => {
			const { ways: to, state: at } = now.current, [what, which = ""] = id.split(/:(.*)/s);
			if (what === "room") return to.openRoom(which);
			if (what === "page") return to.page(which as "home" | "rooms" | "scheduled");
			if (what === "place") return to.place(which as RoomPanelTab);
			const does: Record<string, () => void> = {
				newRoom: to.newRoom, settings: to.settings, roomSettings: to.roomSettings, addFiles: to.addFiles, side: to.side,
				ownWindow: () => { if (at.openRoom) openInOwnWindow(at.openRoom); },
				find: () => openFinder(), sidebar: toggleSidebar, back: goBack, forward: goForward, shortcuts: openShortcuts,
				news: () => { const room = at.rooms.find(({ id: one, news }) => news && one !== at.openRoom); if (room) to.openRoom(room.id); },
				about: () => showMenuWindow("about"), how: () => showMenuWindow("how"),
			};
			does[what]?.();
		};
		const unanswer = answerSystem((id, byKey) => {
			const entry = menus.flatMap(({ items }) => items).find((item): item is MenuEntry => !isLine(item) && item.id === id);
			if (entry && !keyIsHeld(byKey)) pickMenu(entry);
		});
		return () => { act = () => {}; unanswer(); };
	}, []);
}
