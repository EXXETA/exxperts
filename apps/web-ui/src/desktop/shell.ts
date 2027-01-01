import type { RoomFace } from "./room-face";
import type { AppMenu, MenuRole, ShellAct } from "./app-menu-list";

/**
 * What the desktop app lets its own pages ask of it (apps/desktop/src/preload.ts). In a browser there is none of it:
 * a page has no icon in the menu bar and no key that works everywhere.
 */
export interface ShellSettings {
	mac: boolean;
	windows: boolean;
	/** Opens when the person signs in to this computer; null where this build can't be registered for that. */
	login: boolean | null;
	/** The keys that open the small window from anywhere, or null while they are off. */
	askKeys: string | null;
	/** Chosen before, and another program had them as the app started. Absent in an older app, as those for pointing. */
	lostAskKeys?: string | null;
	/** The keys offered first. */
	suggestedKeys: string;
	/** The keys that light up what is under the pointer, or null while they are off, and the ones offered first. Absent in an older app. */
	pointKeys?: string | null;
	lostPointKeys?: string | null;
	suggestedPointKeys?: string;
	/** A door stands on the screen that starts the pointing. Absent in an older app. */
	deskDoor?: boolean;
	/** The last look for a newer version found none. */
	newest: boolean;
	/** Some Linux desktops hand out no keys that work in every program. */
	keysEverywhere: boolean;
}

/** What the person pointed at on the screen (pointing.ts in apps/desktop), or a picture they pasted. */
export interface Picked {
	/** The program it stands in, and what it is called there; "" where nobody can tell. */
	app: string;
	/** Of the window. */
	title: string;
	name: string;
	/** Its words, as the program gives them. */
	words: string;
	/** A PNG as a data address. */
	picture: string | null;
}

/** All of it, and the room the pointer had. */
export interface PickedOnScreen {
	/** The same number is the same thing, shown again. */
	which: number;
	all: Picked[];
	/** It still has its frame on the screen, which shows what goes. */
	framed: boolean;
	roomId: string | null;
}

export interface Shell {
	/** The server hears from the app how a download ended (download-told.ts in apps/desktop). Missing in an older app. */
	tellsDownloads?: boolean;
	settings: () => Promise<ShellSettings>;
	/** Light, dark or as the computer is was chosen: the window buttons and the system's own menus follow it. Missing in an older app. */
	appearanceChosen?: () => void;
	/** The page was zoomed: on Windows the window's buttons stay as tall as its top row. Missing in an older app. */
	zoomed?: () => void;
	/** Says on Windows whether the window fills the screen, as it changes and after each `zoomed`. Missing in an older app. */
	onFull?: (does: (full: boolean) => void) => void;
	/** Whether other windows lie over the app's own, where a Mac lets the page believe that it is seen. Missing in an older app. */
	covered?: () => Promise<boolean>;
	setLogin: (on: boolean) => Promise<ShellSettings>;
	/** Takes these keys, true for the first that are free, or none. False: another program has them, or no computer takes them as a key for everywhere. */
	setAskKeys: (keys: string | true | null) => Promise<boolean>;
	setPointKeys?: (keys: string | true | null) => Promise<boolean>;
	setDeskDoor: (on: boolean) => Promise<ShellSettings>;
	/** Looks for a newer version now. One that is found also reaches the page as its notice (update-notice.ts). */
	lookForUpdate: () => Promise<"update" | "none" | "error">;
	/** The small window for a question: only that window is answered. */
	ask: {
		/** It is as tall as what stands in it. */
		size: (height: number) => void;
		/** The question is on its way: the window becomes the room's chat. */
		chat: (roomId: string) => void;
		close: () => void;
		/** Shows the room in the app's own window, with words that never went, and closes the small one. */
		openInApp: (roomId: string | null, unsent?: string, files?: string) => void;
		/** Lets the person point at something on the screen, also at more than they have (`adding`); what they pick comes to `onPicked`. */
		point: (adding?: boolean) => void;
		picked: () => Promise<PickedOnScreen | null>;
		onPicked: (hear: () => void) => void;
		/** The words in one of the picked pictures, read on this computer; "" where it has no reader or finds none. */
		readPicture: (at: number) => Promise<string>;
		/** The room a call was asked for with, from the door on the screen; once. */
		callWith: () => Promise<string | null>;
		/** On a Mac, where a picture is the person's own to take: whether the one in the clipboard came after what was picked. */
		pastedIsNew: () => Promise<"yes" | "no" | "unknown">;
		/** What was picked is let go of: it is kept nowhere. */
		unpick: (at?: number) => void;
		/** The room that is asked: the pointer and the door on the screen look like it. */
		face: (face: RoomFace) => void;
		/** While it listens, or asks for the microphone, the window stays though the person goes elsewhere. */
		listens: (on: boolean) => void;
	};
	/** The app's menus (app-menu.ts): the page tells them, and asks for what only the system or the shell can do. */
	menu: {
		tell: (menus: readonly AppMenu[]) => void;
		role: (role: MenuRole) => void;
		act: (act: ShellAct) => void;
	};
	/** A room's chat in a window of its own, beside the app's. */
	rooms: {
		/** `begun`: the message begun in its box here (room-window.tsx), which goes on there. */
		popOut: (roomId: string, begun?: string) => void;
		/** From such a window: the begun messages that waited while it opened, once each. */
		begun: () => Promise<string[]>;
		/** From such a window: shows its room in the app's own window, and closes. `begun`: the message begun in its box. */
		backToApp: (roomId: string | null, begun?: string) => void;
		/** Lets the person point at something on the screen for this room's chat, while its window steps aside. Null: nothing was picked. Missing in an older app. */
		point?: (roomId: string) => Promise<Picked[] | null>;
		/** Keeps that window over all others, or no longer. Answers how it stands. */
		keepOnTop: (on: boolean | null) => Promise<boolean | null>;
	};
}

export const shell = (): Shell | null => (window as unknown as { exxpertsShell?: Shell }).exxpertsShell ?? null;

/** Whether somebody will say if a download's file was kept: a browser never does. */
export const downloadsAreTold = (): boolean => shell()?.tellsDownloads === true;

/** The app in the small window: one room's chat, which a question from anywhere opened (ask-window.ts in apps/desktop). */
export const inSmallWindow = (): boolean => shell() !== null && new URLSearchParams(window.location.search).has("small");
/** The same for a room the person took out of the app's window (room-windows.ts in apps/desktop): it stays until it is closed. */
export const inRoomWindow = (): boolean => inSmallWindow() && new URLSearchParams(window.location.search).has("own");
