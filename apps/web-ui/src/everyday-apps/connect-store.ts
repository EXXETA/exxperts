import { useSyncExternalStore } from "react";
import { everydayAppOf as appOfEntry, type EverydayApp } from "../../../web-server/src/everyday-apps/everyday-tools";
import type { McpConnectorStatus } from "../mcp-api";
import { canBeConnected } from "./microsoft-offered";

export type { EverydayApp };

/**
 * Who asks for the connect window, and who hears that something was
 * connected. A link in a room's answer, Settings and a room's own settings
 * all open the same window, so it is asked for here rather than handed down.
 */
/** A connected account, by its connector's name, to give a new password or other servers; or a calendar's new private link. */
export interface RenewedAccount { name: string; link?: boolean; /** What was pressed, so the window is called that; without it, the password. */ changes?: "servers" | "address"; /** What they chose for rooms, where that needs the sign-in once more. */ may?: "write" }
let openWindow: ((app: EverydayApp, account?: RenewedAccount) => void) | null = null;
const listeners = new Set<() => void>();

export function openConnectWindow(app: EverydayApp, account?: RenewedAccount): void {
	openWindow?.(app, account);
}

/** The room whose own settings are open: an app connected from there is switched on there, whichever room stands behind. */
let settingsRoom: { id: string; name: string } | null = null;
export const roomInSettings = () => settingsRoom;
export function connectFor(room: { id: string; name: string }): () => void {
	settingsRoom = room;
	return () => {
		if (settingsRoom === room) settingsRoom = null;
	};
}

/** The one window, while it is on the page. */
export function hostConnectWindow(open: (app: EverydayApp, account?: RenewedAccount) => void): () => void {
	openWindow = open;
	return () => {
		if (openWindow === open) openWindow = null;
	};
}

export function everydayAppsChanged(): void {
	for (const listener of listeners) listener();
}

export function onEverydayAppsChanged(listener: () => void): () => void {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

/** Which everyday app a connector is, however it was added. */
export function everydayAppOf(server: Pick<McpConnectorStatus, "target" | "everyday">): EverydayApp | null {
	return server.everyday?.app ?? appOfEntry({ url: server.target });
}

/** Whether a connector gives a room this everyday app, as itself or as a part of it. */
export const givesApp = (server: Pick<McpConnectorStatus, "target" | "everyday">, app: EverydayApp): boolean => everydayAppOf(server) === app || server.everyday?.also?.includes(app) === true;

/** An everyday app reached through a program that isn't ours: what it runs is worth seeing, and it keeps its own sign-in, which removing it here doesn't delete. */
export const runsAnothersProgram = (server: McpConnectorStatus): boolean => server.everyday !== undefined && !["mail", "calendar"].includes(server.everyday.app) && server.transport !== "http" && !((server.everyday.app === "google" || server.everyday.app === "microsoft") && /\b(?:google|microsoft)-program\.mjs\b/.test(server.target));

/** Added, with its sign-in in the browser never finished. */
export const waitsForSignIn = (server: McpConnectorStatus): boolean => server.everyday !== undefined && server.auth.mode === "oauth" && !server.auth.hasStoredTokens && server.tools === null;

// The room behind the windows, which a link in its answers is about.
let openRoom: string | null = null;
const roomListeners = new Set<() => void>();

export function setOpenRoom(roomId: string | null): void {
	if (roomId === openRoom) return;
	openRoom = roomId;
	for (const listener of roomListeners) listener();
}

export const useOpenRoom = (): string | null => useSyncExternalStore((listener) => {
	roomListeners.add(listener);
	return () => roomListeners.delete(listener);
}, () => openRoom);

const LINKS: Readonly<Record<string, EverydayApp>> = { "#connect-mail": "mail", "#connect-calendar": "calendar", "#connect-slack": "slack", "#connect-google": "google", /* In answers from before Google had one sign-in for all. */ "#connect-drive": "google", "#connect-microsoft": "microsoft", "#connect-notion": "notion", "#connect-linear": "linear" };

/** The app a link in an answer connects, by the address the room was given for it (room-scope.ts); null for any other link. */
export const connectLinkApp = (href: string | null | undefined): EverydayApp | null => (href && Object.hasOwn(LINKS, href) && canBeConnected(LINKS[href]) ? LINKS[href] : null);
