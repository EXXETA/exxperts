import { useEffect, useRef } from "react";
import { ownKeyOf } from "./own-keys";
import { closeSidebarOnPhone, sidebarIsShown, toggleSidebar } from "./sidebar-collapse";
import { keysToChat } from "./keys-to-chat";
import { replyByKey } from "./reply-box";

// The keys for what otherwise takes a press on the screen's edge: a new room, the sidebar, the panel beside the chat and
// the way back to the message box, in the window that asks all rooms its box. The same on every screen.
// Which keys they are, and which ones may be chosen in their place: own-keys.ts.

export interface AppKeys {
	/** Undefined where this person or device makes no room. */
	newRoom?: () => void;
	/** Opens the panel, or closes it. Undefined outside a room. */
	panel?: () => void;
	/** Asks on the side of the open chat. Undefined where there is no side chat. */
	side?: () => void;
	/** Takes away what lies over the message box; the keys go there next. */
	uncoverChat: () => void;
}

/** Another window has the keys; the sidebar, open over a narrow page, is one too, and these still work in it. */
const windowOpen = () => !!document.querySelector('[aria-modal="true"]:not(.rooms-sidebar), [role="alertdialog"], .mermaid-viewer-overlay');

/** The sidebar opens with the keys in its list, on the room that is open, and gives them to the message box as it closes. */
function sidebar(): void {
	const from = document.activeElement;
	const opens = !sidebarIsShown();
	toggleSidebar();
	requestAnimationFrame(() => {
		if (opens) (document.querySelector<HTMLElement>(".rooms-sidebar-row.is-current") ?? document.querySelector<HTMLElement>("a.rooms-sidebar-row"))?.focus();
		// The button that closed it is gone with it, and so is every row.
		else if (from === document.body || from?.closest(".rooms-sidebar")) keysToChat();
	});
}

export function useAppKeys(keys: AppKeys): void {
	const now = useRef(keys);
	now.current = keys;
	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.repeat || event.defaultPrevented) return;
			const act = ownKeyOf(event);
			// The search has its own listener (finder.tsx).
			if (!act || act === "find" || windowOpen()) return;
			const { newRoom, panel, side, uncoverChat } = now.current;
			const run = act === "sidebar" ? sidebar : act === "newRoom" ? newRoom : act === "panel" ? panel : act === "side" ? side : act === "reply" ? replyByKey() : () => {
				closeSidebarOnPhone();
				uncoverChat();
				requestAnimationFrame(() => requestAnimationFrame(() => {
					// All rooms' scrolls with its page.
					document.querySelector(".composer-box textarea")?.scrollIntoView({ block: "nearest" });
					keysToChat();
				}));
			};
			if (!run) return;
			event.preventDefault();
			run();
		};
		document.addEventListener("keydown", onKeyDown);
		return () => document.removeEventListener("keydown", onKeyDown);
	}, []);
}
