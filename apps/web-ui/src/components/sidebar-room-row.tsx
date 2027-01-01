import { memo, type HTMLAttributes, type MouseEvent as ReactMouseEvent } from "react";
import { appRouteHash, followLink } from "../app-route";
import { formatAbsoluteTime } from "../message-time";
import type { SideState } from "../side-state";
import { MoreIcon } from "./icons";
import { RoomDoor, type RoomDoorLight } from "./room-door";

/** What a row can do; the same object for the life of the column, so a row is drawn again only when its own words change. */
export interface RowActions {
	open: (id: string) => void;
	/** The row's menu, at a point of the window or under the row's button. */
	menu: (id: string, at: { x: number; y: number }, byKey: boolean) => void;
	moves: (id: string) => HTMLAttributes<HTMLElement>;
}

export interface SidebarRoomRowProps {
	id: string;
	name: string;
	/** The name as rooms are named among others: with its owner's, in a room shared with the person. */
	label: string;
	light: RoomDoorLight | null;
	/** What is true of it now, in a few words, or nothing. */
	state: SideState | null;
	/** Null in a room nobody used. */
	at: number | null;
	/** Another window has it open. */
	elsewhere: boolean;
	current: boolean;
	/** The key that opens it by number (sidebar-list.ts, numberedRooms); null where it has none. */
	number: number | null;
	hasMenu: boolean;
	menuOpen: boolean;
	dragged: boolean;
	/** Whether it can be moved: what the item needs for it changes with every move. */
	movable: boolean;
	actions: RowActions;
	shape: RowShape;
}

/** A door with a name and its state under it; one short line for a quiet room among many; a door alone, in the folded column. */
export type RowShape = "roomy" | "brief" | "strip";
const DOOR = { roomy: 36, brief: 24, strip: 28 } as const;

/** One room in the left column. Its door says what the room does, and stands open in the row of the room on screen; words say it under its name. */
export const SidebarRoomRow = memo(function SidebarRoomRow({ id, name, label, light, state, at, elsewhere, current, number, hasMenu, menuOpen, dragged, movable, actions, shape }: SidebarRoomRowProps) {
	const route = { screen: "room", agentId: id } as const;
	const nameId = `rooms-sidebar-name-${id}`, stateId = `rooms-sidebar-state-${id}`;
	const byPointer = (event: ReactMouseEvent<HTMLElement>) => {
		if (!hasMenu) return;
		event.preventDefault();
		actions.menu(id, menuPoint(event), menuByKey(event));
	};
	const says = shape === "roomy" ? state : null, tone = state?.tone;
	// Heard with the name: what the room does whole, last words only their beginning, and not where the chat itself says them.
	const heard = !state ? null : tone ? state.words : current ? null : beginningOf(state.words);
	const does: RoomDoorLight | null = tone === "waits" ? "input-needed" : tone === "news" ? "answer-ready" : light === "answering" ? light : null;
	const door = <RoomDoor id={id} name={name} size={DOOR[shape]} light={does} open={current} />;
	const className = ["rooms-sidebar-row", `is-${shape}`, says ? "has-line" : "", current ? "is-current" : "", tone === "news" ? "is-unseen" : "", tone === "waits" ? "is-asking" : ""].filter(Boolean).join(" ");
	const title = elsewhere ? "Open in another window" : shape === "strip" ? [label, state?.words].filter(Boolean).join(", ") : at !== null ? `${label}, ${formatAbsoluteTime(at)}` : label;
	return (
		<li className={`rooms-sidebar-item${dragged ? " is-dragged" : ""}${menuOpen ? " has-menu-open" : ""}`} data-room={id} data-number={number ?? undefined} {...(dragged ? { "data-dragged": "" } : {})} {...(movable ? actions.moves(id) : {})}>
			<a draggable={false} className={className} title={title} href={appRouteHash(route)} aria-current={current ? "page" : undefined} aria-labelledby={nameId} aria-describedby={heard ? stateId : undefined} onClick={(event) => followLink(event, () => actions.open(id))} onContextMenu={byPointer}>
				{door}
				<span className="rooms-sidebar-name" id={nameId}>{label}</span>
				{/* Drawn by the style (data-words): a search in the page should find the message, not this. */}
				{says && <span className={`rooms-sidebar-line${says.tone ? ` is-${says.tone}` : ""}`} data-words={says.words} />}
				{heard && <span className="sr-only" id={stateId}>{heard}</span>}
			</a>
			{/* Not a stop for Tab: Shift+F10 on the row opens the same menu, and a stop more on every row would double the way through the list. */}
			{hasMenu && shape !== "strip" && <RowMenuButton label={label} open={menuOpen} onOpen={(at, byKey) => actions.menu(id, at, byKey)} />}
		</li>
	);
});

const HEARD = 60;
const beginningOf = (words: string): string => (words.length <= HEARD ? words : `${words.slice(0, words.lastIndexOf(" ", HEARD) > 0 ? words.lastIndexOf(" ", HEARD) : HEARD)}…`);

/** The menu key and Shift+F10 say so with no pointer: the menu then opens under the name. */
const menuByKey = (event: ReactMouseEvent<HTMLElement>): boolean => event.button !== 2 || (event.clientX === 0 && event.clientY === 0);
export function menuPoint(event: ReactMouseEvent<HTMLElement>): { x: number; y: number } {
	const box = event.currentTarget.getBoundingClientRect();
	return menuByKey(event) ? { x: box.left + 44, y: box.bottom - 4 } : { x: event.clientX, y: event.clientY };
}

/** The ⋯ at the end of a row, which takes the time's place under the pointer. */
export function RowMenuButton({ label, open, onOpen }: { label: string; open: boolean; onOpen: (at: { x: number; y: number }, byKey: boolean) => void }) {
	return (
		<span className="rooms-sidebar-more">
			<button type="button" className="rs-btn rs-btn-icon rs-btn-sm" tabIndex={-1} aria-label={`More for ${label}`} title="More" aria-haspopup="menu" aria-expanded={open} onClick={(event) => {
				const box = event.currentTarget.getBoundingClientRect();
				onOpen({ x: box.left, y: box.bottom + 4 }, event.detail === 0);
			}}><MoreIcon size={16} /></button>
		</span>
	);
}
