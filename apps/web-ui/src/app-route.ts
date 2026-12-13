import type { MouseEvent } from "react";

// The address of the screen the app shows, so Back and Forward move between
// Home, a room and Maintain as on a normal website, and a reload on a room's
// address opens that room again. The address lives in the hash: the server
// serves the one page at every path it knows, and a hash never reaches it.
// A room's linked room (room-additions.ts, addLinkedRoom), the person's own
// beside a shared room, is named by that room and "private", since no list
// holds it.

/** `memory` is Home, which grew out of the Memory page; `home` is All rooms. */
export type AppRoute =
	| { screen: "home" }
	| { screen: "memory" }
	| { screen: "scheduled" }
	| { screen: "dashboard" }
	| { screen: "room"; agentId: string; linked?: true }
	| { screen: "maintain"; agentId: string };

// Each page's address says what the page is called. An address it had before still opens it.
const PAGE_ADDRESS = { memory: "#/", home: "#/rooms", scheduled: "#/scheduled", dashboard: "#/dashboard" } as const;
const PAGE_BY_NAME: Record<string, keyof typeof PAGE_ADDRESS> = { rooms: "home", scheduled: "scheduled", dashboard: "dashboard", home: "memory", memory: "memory" };

export function appRouteHash(route: AppRoute): string {
	if (route.screen === "room" && route.linked) return `#/room/${encodeURIComponent(route.agentId)}/private`;
	if (route.screen === "room" || route.screen === "maintain") return `#/${route.screen}/${encodeURIComponent(route.agentId)}`;
	return PAGE_ADDRESS[route.screen];
}

/** The screen an address names; anything else is Home. */
export function parseAppRouteHash(hash: string): AppRoute {
	const parts = hash.replace(/^#\/?/, "").split("/").filter(Boolean);
	if ((parts[0] === "room" || parts[0] === "maintain") && parts[1]) {
		try {
			const agentId = decodeURIComponent(parts[1]);
			return parts[0] === "room" && parts[2] === "private" ? { screen: "room", agentId, linked: true } : { screen: parts[0], agentId };
		} catch {
			return { screen: "memory" };
		}
	}
	// Only the table's own names: "constructor" or "valueOf" name no page.
	const name = parts[0] ?? "";
	return { screen: Object.hasOwn(PAGE_BY_NAME, name) ? PAGE_BY_NAME[name] : "memory" };
}

/** An address that names no page or room, "" and "#/" included: Home shows under it, and it stays as it was typed. */
export function namesNoPage(hash: string): boolean {
	const first = hash.replace(/^#\/?/, "").split("/").filter(Boolean)[0];
	return parseAppRouteHash(hash).screen === "memory" && (first === undefined || !Object.hasOwn(PAGE_BY_NAME, first));
}

/** A plain click follows the link in the page; a click that opens a new tab or window is the browser's. */
export function followLink(event: MouseEvent<HTMLAnchorElement>, follow: () => void): void {
	if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
	event.preventDefault();
	follow();
}
