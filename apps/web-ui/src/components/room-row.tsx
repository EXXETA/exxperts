import { useContext, useRef, useState, type HTMLAttributes, type MouseEvent } from "react";
import { appRouteHash, followLink } from "../app-route";
import { ROOM_ARRANGE_MOVE_EARLIER, ROOM_ARRANGE_MOVE_LATER } from "../home-room-arrange";
import { agoOf, HomeRooms, waitingToGo } from "../home-rooms";
import { rememberGone } from "../memory-surface-copy";
import { useNoConnection } from "../phone/connection";
import { useRemoteClientContext } from "../remote-client-context";
import { toldByReminder, useCameDue, useRoomsWithDue } from "../due-reminders";
import { knowsWords, plainRoomName, roomIsBroken, roomWhen, waitsWords, whoseRoomLabel } from "../room-row-words";
import { stateNow } from "../side-state";
import type { PersistentAgentId, PersistentAgentStatus } from "../types";
import { MENTIONED_MARK } from "../../../web-server/src/shared-room-label";
import { ChevronDownIcon, GearIcon } from "./icons";
import { type LauncherRoomMaintainTarget, memoryIsFull, MemoryByHand, roomActivity, roomActivityMark } from "./launcher-room-card";
import { type OpenItem, OpenItems } from "./open-items";
import { roomColour, RoomDoor, type RoomDoorLight } from "./room-door";
import { useEscapeKey } from "./use-escape-key";
import { usePressElsewhere } from "./use-press-elsewhere";
import { said } from "../words";

/** A room on All rooms: its door, its name, and under it what it does now or when it was last used (43-all-rooms.css). */
/** What unfolds under a door at the page's edge moves so far to the side that it stays on the page. */
function fitted(box: HTMLElement | null): void {
	const page = box?.closest(".room-rows")?.getBoundingClientRect(), { left = 0, right = 0 } = box?.getBoundingClientRect() ?? {};
	if (box && page) box.style.marginLeft = `${Math.max(page.left - left, Math.min(0, page.right - right))}px`;
}

/** A right click on a door opens the menu of the room's row in the list, there where the door was pressed. On a phone the list is hidden, and its menu too. */
function menuOfItsRow(event: MouseEvent, id: string): void {
	const { clientX, clientY, button } = event, row = document.querySelector(`.rooms-sidebar-item[data-room="${CSS.escape(id)}"] > a`);
	if (row?.getClientRects().length && !row.dispatchEvent(new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX, clientY, button }))) event.preventDefault();
}

export type RoomRowProps = {
	status: PersistentAgentStatus;
	/** Its open items; undefined while they are being read. */
	items?: readonly OpenItem[];
	ticked: ReadonlySet<string>;
	/** The page says once that no AI is connected, so no row says it again. */
	noAiAbove?: boolean;
	duplicateDisplayName?: boolean;
	/** Opens the room as its row in the sidebar does: where it can't open, the app says why. */
	onOpen: (roomId: PersistentAgentId) => void;
	onMaintain: (target: LauncherRoomMaintainTarget) => void;
	onOpenSettings: () => void;
	/** A response finished in this room after the user left it. */
	backgroundReady?: boolean;
	/** A purge for this room is in flight: every door into the room closes until it resolves. */
	purging?: boolean;
	/** All rooms is in arrange mode: nothing on the row can be pressed or reached, and it is moved as a whole by the list. */
	arranging?: boolean;
	/**
	 * While arranging, the row's two arrows: each moves the room one place, null where it cannot (an end, a save in
	 * flight). They sit outside the inert part, each with its name, and are for a pointer or a finger: not Tab stops (the
	 * row is one, moved by the arrow keys), and a press on them never starts a carry.
	 */
	arrangeArrows?: { onEarlier: (() => void) | null; onLater: (() => void) | null };
};

export function RoomRow({ status, items, ticked, noAiAbove = false, duplicateDisplayName = false, onOpen, onMaintain, onOpenSettings, backgroundReady = false, purging = false, arranging = false, arrangeArrows }: RoomRowProps) {
	// React 18 knows no `inert` prop: the attribute is passed as a string.
	const inertWhileArranging = arranging ? ({ inert: "", "aria-hidden": true } as HTMLAttributes<HTMLElement>) : {};
	const remoteContext = useRemoteClientContext();
	const { draftOf, waitsOf } = useContext(HomeRooms), waits = waitsOf(status.id), lost = useNoConnection();
	const [unfolded, setUnfolded] = useState(false), tile = useRef<HTMLElement>(null);
	// Words being changed there are saved as the press leaves them; until they are, the list stays.
	usePressElsewhere(tile, () => { if (!tile.current?.querySelector(".is-editing")) setUnfolded(false); }, unfolded);
	useEscapeKey(() => { setUnfolded(false); tile.current?.querySelector<HTMLElement>(".room-row-open")?.focus(); }, unfolded);
	const label = plainRoomName(status);
	const broken = roomIsBroken(status);
	const mark = broken ? null : roomActivityMark(status, backgroundReady && !status.stoppedEarly, remoteContext.sharedServer);
	const { lockedByScheduler } = roomActivity(status, remoteContext.sharedServer);
	const works = mark === "answering" || (mark === "locked" && lockedByScheduler);
	const came = useCameDue();
	const now = stateNow(status, mark === "answer-ready" && toldByReminder(status, came) ? null : mark, { draft: draftOf(status.id), here: false, onCall: false, due: useRoomsWithDue().has(status.id) });
	const light: RoomDoorLight | null = now?.tone === "waits" ? "input-needed" : now?.tone === "news" ? "answer-ready" : works ? "answering" : null;
	const byHand = !broken && !rememberGone(remoteContext), full = byHand && memoryIsFull(status);
	const shut = purging || full;
	// The room opens and can be read, but no AI there can answer until its model is chosen again.
	const noModel = !broken && !!status.models && !status.models.conversation.effective;
	const at = roomWhen(status), open = items?.length ?? status.openItems ?? 0;
	const enter = shut ? {} : { href: appRouteHash({ screen: "room", agentId: status.id }), onClick: (event: MouseEvent<HTMLAnchorElement>) => followLink(event, () => onOpen(status.id)) };
	const title = broken ? "This room can't be opened: its files are missing or damaged." : purging ? "This room is being deleted." : duplicateDisplayName ? `Room id ${status.id}` : mark === "locked" && !lockedByScheduler ? "Open in another window" : now?.tone === "waits" && mark === "input-needed" ? waitsWords(status) : undefined;
	const line = noModel && !noAiAbove ? <span>No AI model to answer with</span>
		: waits > 0 ? <span>{lost ? waitingToGo(waits) : waits === 1 ? "Your message is going out" : "Your messages are going out"}</span>
		: now ? <span className={now.tone ? `is-${now.tone}` : undefined}>{now.words}</span>
		: at ? <time dateTime={new Date(at).toISOString()}>{agoOf(at)}</time> : <span>{knowsWords(status)}</span>;
	return (
		<article ref={tile} className={`persistent-agent-card room-row has-room-colour${light ? ` is-${light}` : ""}${broken || noModel ? " cant-open" : ""}${byHand ? " is-by-hand" : ""}${arranging ? " arranging" : ""}`} style={roomColour(status.id)} title={broken ? title : undefined}>
			{/* The link lies over the door and its words; what can be pressed on its own stands above it. */}
			{!broken && <a className="door-link" {...inertWhileArranging} draggable={false} role="link" aria-label={`Open ${label}`} title={title} aria-disabled={shut || undefined} {...enter} onContextMenu={(event) => menuOfItsRow(event, status.id)} />}
			<RoomDoor id={status.id} name={label} size={112} light={light} />
			<h2 className="room-row-name">
				{/* Before the name: behind a long one it would be cut off with it. One of the two, or a phone's name has no room left. */}
				{status.sharing?.mentioned ? <span className="persistent-agent-badge room-new-mark room-mentioned-mark">{said(MENTIONED_MARK)}</span>
					: status.sharing?.isNew && <span className="persistent-agent-badge room-new-mark">New</span>}
				<span>{whoseRoomLabel(label, status.sharing)}</span>
			</h2>
			{arrangeArrows ? (
				// The press stops here: the slot around the door would take it as the start of a carry.
				<span className="room-arrange-arrows" onPointerDown={(event) => event.stopPropagation()}>
					<button type="button" tabIndex={-1} className="rs-btn rs-btn-icon rs-btn-sm rs-btn-quiet room-arrange-arrow is-earlier" aria-label={ROOM_ARRANGE_MOVE_EARLIER} title={ROOM_ARRANGE_MOVE_EARLIER} disabled={!arrangeArrows.onEarlier} onClick={arrangeArrows.onEarlier ?? undefined}><ChevronDownIcon size={16} /></button>
					<button type="button" tabIndex={-1} className="rs-btn rs-btn-icon rs-btn-sm rs-btn-quiet room-arrange-arrow is-later" aria-label={ROOM_ARRANGE_MOVE_LATER} title={ROOM_ARRANGE_MOVE_LATER} disabled={!arrangeArrows.onLater} onClick={arrangeArrows.onLater ?? undefined}><ChevronDownIcon size={16} /></button>
				</span>
			) : (
				<div className="room-row-line">
					{line}
					{!broken && open > 0 && (items ? <button type="button" className="room-row-open" aria-expanded={unfolded} aria-label={`${open} to do in ${label}`} onClick={() => setUnfolded(!unfolded)}>{open} to do</button> : <span className="room-row-open">{open} to do</span>)}
					{unfolded && items && <div className="room-row-items" ref={fitted}><OpenItems status={status} items={items} ticked={ticked} /></div>}
				</div>
			)}
			{/* A room's settings are in the menu of the list and in the room. One that can't be opened has them here too, as a phone shows no list beside it. */}
			{broken && status.exists && !arranging && <button type="button" className="rs-btn rs-btn-icon rs-btn-sm rs-btn-quiet card-gear-btn" aria-label="Room settings" title="Room settings" disabled={purging} onClick={onOpenSettings}><GearIcon size={16} /></button>}
			{byHand && !arranging && <MemoryByHand status={status} label={label} full={full} purging={purging} inert={inertWhileArranging} onMaintain={onMaintain} />}
		</article>
	);
}
