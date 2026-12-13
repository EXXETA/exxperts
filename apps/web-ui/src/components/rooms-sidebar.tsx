import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { shownRoomName } from "../../../web-server/src/room-name";
import { ROOM_ORDER_MODES, type RoomOrderChoice, type RoomOrderMode } from "../../../web-server/src/room-order";
import { sharedRoomLabel } from "../../../web-server/src/shared-room-label";
import { appRouteHash, followLink, type AppRoute } from "../app-route";
import { roomGroups, type HomeRoomOrderView } from "../home-room-order";
import { useRemoteClientContext } from "../remote-client-context";
import { useRoomDrag } from "../use-room-drag";
import { closeSidebarOnPhone, RoomDot, SidebarDrawerBackdrop, SidebarResizeHandle, SidebarToggleButton, useSidebarDot } from "../sidebar-collapse";
import { ANSWER_READY_TITLE, ANSWERING_MARK } from "../turn-running-words";
import type { ArchivedPersistentAgentSummary, PersistentAgentCreateRequest, PersistentAgentCreateResponse, PersistentAgentId, PersistentAgentStatus } from "../types";
import type { HomeRoomOrderFailedSave } from "../use-home-room-order";
import { SHARED_USAGE_NAV, SHARED_USAGE_NAV_HOVER } from "../usage-words";
import { CreateRoomPanel } from "./create-room-panel";
import { ChevronDownIcon, ClockIcon, CloseIcon, HomeIcon, PlusIcon, RoomsIcon, SortIcon, WalletIcon } from "./icons";
import { roomActivityMark, type RoomActivityMark } from "./launcher-room-card";
import type { ArchivedRooms } from "./landing";
import { ConfigMenu, RemoteOnPill, SignedInAs, type AppearancePreference, type ThemeMode } from "./product-shell";
import { ROOM_ORDER_LABELS, ROOM_SORT_MIN_ROOMS, roomOrderLine } from "./RoomSortControl";
import { useEscapeKey } from "./use-escape-key";

/** The screen the sidebar sits beside: one of the pages, or a room (`roomId` null while it shows none of the listed rooms). */
/** `leaving`: the room this page is leaving on its way to `roomId`. Until its leave ends, what its status says was read
 *  while this page held it, so its row shows no mark, as the current room's doesn't. */
export type SidebarScreen = { page: "home" | "memory" | "scheduled" | "dashboard" } | { page: "room"; roomId: string | null; leaving?: string | null };

// What the sidebar keeps while the person moves between screens, each of which
// draws a sidebar of its own: which groups are open, and how far the list is
// scrolled. Page state only; a reload starts afresh. Shared with me starts
// open (its rows carry marks), Archived folded.
const kept = { sharedOpen: true, archivedOpen: false, scrollTop: 0 };
// Whether Rooms is folded is this browser's own choice, kept over a reload.
const ROOMS_FOLDED_KEY = "exxperts.sidebar-rooms-folded";
const readRoomsFolded = (): boolean => { try { return localStorage.getItem(ROOMS_FOLDED_KEY) === "1"; } catch { return false; } };

export interface RoomsSidebarProps {
	screen: SidebarScreen;
	statuses: readonly PersistentAgentStatus[];
	/** Rooms whose answer finished after the person left them (the card's Answer ready). */
	backgroundReadyRooms: ReadonlySet<PersistentAgentId>;
	order: HomeRoomOrderView;
	failedSave: HomeRoomOrderFailedSave | null;
	onChooseOrder: (choice: RoomOrderChoice) => Promise<boolean>;
	/** Opens the Rooms page arranging (Arrange…). */
	onArrange: () => void;
	archived: ArchivedRooms;
	/** Goes where an address goes: a row, and the links at the bottom. */
	onGo: (route: AppRoute) => void;
	/** Opens the Rooms page with Archived open at that room. */
	onOpenArchived: (roomId: PersistentAgentId) => void;
	onNewRoom: () => void;
	theme: ThemeMode;
	appearance: AppearancePreference;
	onSetAppearance: (pref: AppearancePreference) => void;
	onSettings: (section?: "remote") => void;
}

/**
 * The one sidebar on every screen (a room, Home, All rooms, Scheduled, Usage): the
 * pages; the person's rooms in their saved order under a heading that folds
 * them, each a link to its address, with the card's mark when it has one;
 * Shared with me on a shared server; Archived, folded; then the gear, Remote on
 * and Signed in as. Its right edge sets its width; at phone width it is a
 * drawer (both in sidebar-collapse.tsx).
 */
export function RoomsSidebar({ screen, statuses, backgroundReadyRooms, order, failedSave, onChooseOrder, onArrange, archived, onGo, onOpenArchived, onNewRoom, theme, appearance, onSetAppearance, onSettings }: RoomsSidebarProps) {
	const remoteClient = useRemoteClientContext();
	const { sharedServer } = remoteClient;
	const readOnly = remoteClient.remote && remoteClient.capability === "read-only";
	const [sharedOpen, setSharedOpen] = useState(kept.sharedOpen);
	const [archivedOpen, setArchivedOpen] = useState(kept.archivedOpen);
	const [roomsFolded, setRoomsFolded] = useState(readRoomsFolded);
	const foldRooms = () => {
		try { localStorage.setItem(ROOMS_FOLDED_KEY, roomsFolded ? "0" : "1"); } catch { /* not kept: the rooms show next time */ }
		setRoomsFolded(!roomsFolded);
	};
	const scrollRef = useRef<HTMLDivElement | null>(null);
	useLayoutEffect(() => {
		if (scrollRef.current) scrollRef.current.scrollTop = kept.scrollTop;
	}, []);
	const { yours, sharedWithMe } = roomGroups(statuses, order.listed, order.lastUsed, sharedServer);
	const openRoomId = screen.page === "room" ? screen.roomId : null;
	const leavingRoomId = screen.page === "room" ? screen.leaving ?? null : null;
	const archivedRooms = archived.rooms ?? [];
	const sortShown = order.listed !== null && !sharedServer && !readOnly && yours.length >= ROOM_SORT_MIN_ROOMS;
	const go = (route: AppRoute) => {
		closeSidebarOnPhone();
		onGo(route);
	};
	// The card's mark, as every row draws it; none on the open room's row, nor on the row of the room being left.
	const markOf = (status: PersistentAgentStatus): RoomActivityMark | null => (status.id === openRoomId || status.id === leavingRoomId ? null : roomActivityMark(status, backgroundReadyRooms.has(status.id), sharedServer));
	// The button that shows a hidden sidebar carries the orange dot while a room listed here waits for this person,
	// else the lilac dot of one whose answer is ready; the open room's and the one being left are left off, as on their rows.
	const marks = [...yours, ...sharedWithMe].map(markOf);
	useSidebarDot(marks.includes("input-needed") ? "input-needed" : marks.includes("answer-ready") ? "answer-ready" : null);
	// Folded, the Rooms heading carries the mark its rows would.
	const ownMarks = yours.map(markOf);
	const foldedMark = (["input-needed", "answer-ready", "answering"] as const).find((mark) => ownMarks.includes(mark));
	const { listed, draggedId, moves } = useRoomDrag(yours, order.listed !== null && !order.saving && !sharedServer && !readOnly && yours.length > 1, onChooseOrder);
	const row = (status: PersistentAgentStatus) => {
		const current = status.id === openRoomId;
		const mark = markOf(status);
		const route: AppRoute = { screen: "room", agentId: status.id };
		return (
			<li key={status.id} className={draggedId === status.id ? "is-dragged" : undefined} {...moves(status.id)}>
				<a draggable={false} className={`rooms-sidebar-row${current ? " is-current" : ""}${mark === "answer-ready" ? " is-unseen" : ""}`} href={appRouteHash(route)} aria-current={current ? "page" : undefined} onClick={(event) => followLink(event, () => go(route))}>
					<span className="rooms-sidebar-name">{sharedRoomLabel(shownRoomName(status.displayName) || status.id, status.sharing)}</span>
					{mark && mark !== "locked" && <RoomMark mark={mark} />}
				</a>
			</li>
		);
	};
	const archivedRow = (room: ArchivedPersistentAgentSummary) => (
		<li key={room.id}>
			<a className="rooms-sidebar-row is-archived" href={appRouteHash({ screen: "home" })} onClick={(event) => followLink(event, () => { closeSidebarOnPhone(); onOpenArchived(room.id); })}>
				<span className="rooms-sidebar-name">{sharedRoomLabel(shownRoomName(room.displayName) || room.id, room.sharing)}</span>
			</a>
		</li>
	);
	const page = (target: "home" | "memory" | "scheduled" | "dashboard") => ({ className: `list-btn${target === "home" ? " sidebar-home-btn" : ""}${screen.page === target ? " active" : ""}`, "aria-current": screen.page === target ? ("page" as const) : undefined });
	return (
		<>
		{/* The room's chat view draws its own dim (in-room-chat.tsx); the pages get theirs here, beside the drawer
		    so it dims the page and not the drawer, and one Escape closes the drawer once. */}
		{screen.page !== "room" && <SidebarDrawerBackdrop />}
		<aside className="sidebar rooms-sidebar">
			<SidebarResizeHandle />
			<div className="sidebar-header">
				<SidebarToggleButton />
				<div className="brand">
					<img src={theme === "light" ? "/brand/exxperts-logo.png" : "/brand/exxperts-logo-negative.png"} alt="exxperts" className="logo" />
				</div>
			</div>
			<nav className="product-nav" aria-label="Pages">
				<button type="button" {...page("memory")} onClick={() => go({ screen: "memory" })} title="Ask your rooms, and see what is open and new"><HomeIcon size={14} />Home</button>
				<button type="button" {...page("home")} onClick={() => go({ screen: "home" })} title="Your rooms, one per project or topic"><RoomsIcon size={14} />All rooms</button>
				<button type="button" {...page("scheduled")} onClick={() => go({ screen: "scheduled" })} title="What your rooms do on their own, and when"><ClockIcon size={14} />Scheduled</button>
				{sharedServer
					? <button type="button" {...page("dashboard")} onClick={() => go({ screen: "dashboard" })} title={SHARED_USAGE_NAV_HOVER}><WalletIcon size={14} />{SHARED_USAGE_NAV}</button>
					: <button type="button" {...page("dashboard")} onClick={() => go({ screen: "dashboard" })} title="What you've used, and what it cost"><WalletIcon size={14} />Usage</button>}
			</nav>
			<div className="rooms-sidebar-scroll" ref={scrollRef} onScroll={(event) => { kept.scrollTop = event.currentTarget.scrollTop; }}>
				{(yours.length > 0 || !readOnly) && (
					<nav className="rooms-sidebar-group" aria-labelledby="rooms-sidebar-rooms">
						<div className={`rooms-sidebar-head${yours.length === 0 ? " is-empty" : ""}`}>
							<h2 className="rooms-sidebar-label" id="rooms-sidebar-rooms">
								<button type="button" className="rooms-sidebar-head-fold" aria-expanded={!roomsFolded} aria-controls="rooms-sidebar-own" disabled={yours.length === 0} onClick={foldRooms}>
									Rooms
									<span className="rooms-sidebar-chevron" aria-hidden="true"><ChevronDownIcon size={12} /></span>
								</button>
							</h2>
							{roomsFolded && foldedMark && <RoomMark mark={foldedMark} />}
							<span className="rooms-sidebar-head-tools">
								{sortShown && !roomsFolded && <SortMenu order={order} failedSave={failedSave} onChoose={onChooseOrder} onArrange={() => { closeSidebarOnPhone(); onArrange(); }} />}
								{!readOnly && <button type="button" className="rooms-sidebar-sort-btn" aria-label="New room" title="New room" onClick={() => { closeSidebarOnPhone(); onNewRoom(); }}><PlusIcon size={16} /></button>}
							</span>
						</div>
						{!roomsFolded && <ul className="rooms-sidebar-list" id="rooms-sidebar-own">{listed.map(row)}</ul>}
					</nav>
				)}
				{sharedWithMe.length > 0 && (
					<FoldedGroup id="shared" title="Shared with me" count={sharedWithMe.length} open={sharedOpen} onToggle={() => setSharedOpen((value) => (kept.sharedOpen = !value))}>
						{sharedWithMe.map(row)}
					</FoldedGroup>
				)}
				{archivedRooms.length > 0 && (
					<FoldedGroup id="archived" title="Archived" count={archivedRooms.length} open={archivedOpen} onToggle={() => setArchivedOpen((value) => (kept.archivedOpen = !value))}>
						{archivedRooms.map(archivedRow)}
					</FoldedGroup>
				)}
			</div>
			{/* No connection status here on purpose: a healthy app says nothing
			    about its plumbing, and a sustained failure gets a banner that
			    speaks in words the person can act on. */}
			{/* The gear at the bottom left, then Remote on when it is; who is signed in on a line of its own above them. */}
			<div className="product-sidebar-footer">
				<SignedInAs />
				<div className="sidebar-footer-controls">
					<ConfigMenu onSettings={onSettings} appearance={appearance} onSetAppearance={onSetAppearance} />
				</div>
				<RemoteOnPill onSettings={onSettings} />
			</div>
		</aside>
		</>
	);
}

/**
 * A row's mark, each carrying its words as name and title: Input needed an
 * orange dot, Answering the spinner a running step shows in the chat, Answer
 * ready a lilac dot beside the name in bold (the row's is-unseen).
 */
function RoomMark({ mark }: { mark: "input-needed" | "answering" | "answer-ready" }) {
	if (mark === "answering") return <span className="spinner rooms-sidebar-mark is-answering" role="img" aria-label={ANSWERING_MARK} title={ANSWERING_MARK} />;
	return <RoomDot mark={mark} className="rooms-sidebar-mark" title={mark === "answer-ready" ? ANSWER_READY_TITLE : undefined} />;
}

function FoldedGroup({ id, title, count, open, onToggle, children }: { id: string; title: string; count: number; open: boolean; onToggle: () => void; children: ReactNode }) {
	const listId = `rooms-sidebar-${id}`;
	return (
		<nav className="rooms-sidebar-group" aria-label={title}>
			<button type="button" className="rooms-sidebar-fold" aria-expanded={open} aria-controls={listId} onClick={onToggle}>
				<span className="rooms-sidebar-chevron" aria-hidden="true"><ChevronDownIcon size={12} /></span>
				<span className="rooms-sidebar-fold-title">{title}</span>
				<span className="rooms-sidebar-count">{count}</span>
			</button>
			{open && <ul className="rooms-sidebar-list" id={listId}>{children}</ul>}
		</nav>
	);
}

/**
 * The order of the rooms, beside Rooms: the orders, the current one ticked
 * (Custom once there is one), and on a touch screen, where no room can be
 * dragged, Arrange…. A
 * choice is saved first and drawn after, by the one controller the Rooms page
 * shares (home-room-order.ts); while a read or a save is out the orders wait.
 * A failed save's sentence, or the problem with the saved order, shows in the
 * menu (roomOrderLine). Escape and a click outside close it.
 */
function SortMenu({ order, failedSave, onChoose, onArrange }: { order: HomeRoomOrderView; failedSave: HomeRoomOrderFailedSave | null; onChoose: (choice: RoomOrderChoice) => Promise<boolean>; onArrange: () => void }) {
	const [open, setOpen] = useState(false);
	const openRef = useRef(false);
	openRef.current = open;
	const rootRef = useRef<HTMLDivElement | null>(null);
	const buttonRef = useRef<HTMLButtonElement | null>(null);
	const menuRef = useRef<HTMLDivElement | null>(null);
	// The order the menu ticks: the one the list is drawn in.
	const shown = order.listed!;
	const waiting = order.order === null || order.saving;
	const { line, failed } = roomOrderLine(shown, failedSave, false);
	const close = (refocus: boolean) => {
		setOpen(false);
		if (refocus) buttonRef.current?.focus();
	};
	useEscapeKey(() => close(true), open);
	useEffect(() => {
		if (!open) return;
		const onPointerDown = (event: PointerEvent) => {
			if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
		};
		document.addEventListener("pointerdown", onPointerDown);
		return () => document.removeEventListener("pointerdown", onPointerDown);
	}, [open]);
	// Opened, the focus goes to the ticked order, so the arrows start from it.
	useEffect(() => {
		if (open) menuRef.current?.querySelector<HTMLButtonElement>('[aria-checked="true"], [role="menuitem"]')?.focus();
	}, [open]);
	const items = () => [...(menuRef.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])];
	const onMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
		if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
		event.preventDefault();
		const all = items();
		const at = all.indexOf(document.activeElement as HTMLButtonElement);
		all[(at + (event.key === "ArrowDown" ? 1 : all.length - 1)) % all.length]?.focus();
	};
	async function choose(mode: RoomOrderMode): Promise<void> {
		if (!(await onChoose({ mode }))) return;
		if (openRef.current) close(true);
	}
	return (
		<div className="rooms-sidebar-sort" ref={rootRef}>
			<button type="button" ref={buttonRef} className="rooms-sidebar-sort-btn" aria-label="Order of your rooms" title="Choose the order of your rooms" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((value) => !value)}><SortIcon /></button>
			{open && (
				<div className="rooms-sidebar-sort-menu" role="menu" aria-label="Order of your rooms" ref={menuRef} onKeyDown={onMenuKeyDown}>
					{ROOM_ORDER_MODES.filter((mode) => mode !== "custom" || shown.mode === "custom" || (order.order?.customOrder.length ?? 0) > 0).map((mode) => (
						<button key={mode} type="button" role="menuitemradio" aria-checked={mode === shown.mode} className={`rooms-sidebar-sort-item${mode === shown.mode ? " is-current" : ""}`} disabled={waiting} onClick={() => void choose(mode)}>
							<span className="rooms-sidebar-tick" aria-hidden="true">{mode === shown.mode ? "✓" : ""}</span>
							{ROOM_ORDER_LABELS[mode]}
						</button>
					))}
					<div className="rooms-sidebar-sort-rule is-touch" role="separator" />
					<button type="button" role="menuitem" className="rooms-sidebar-sort-item is-touch" disabled={order.saving} onClick={() => { close(false); onArrange(); }}>
						<span className="rooms-sidebar-tick" aria-hidden="true" />
						Arrange…
					</button>
					{line && <p className={`rooms-sidebar-sort-line${failed ? " is-failed" : ""}`} role={failed ? "alert" : "status"}>{line}</p>}
				</div>
			)}
		</div>
	);
}

/**
 * Create a room, the one dialog the Rooms page's New room card and the
 * sidebar's + open. A room is created to be talked to: after
 * Create it opens the way its card's Enter would, on the room's conversation
 * model; without a model that can run it is listed and waits.
 */
export function CreateRoomDialog({ onCreate, onClose, onCreated }: { onCreate: (request: PersistentAgentCreateRequest) => Promise<PersistentAgentCreateResponse>; onClose: () => void; onCreated: (created: PersistentAgentCreateResponse | null) => void }) {
	useEscapeKey(onClose);
	return (
		<div className="room-settings-overlay create-room-overlay" role="dialog" aria-modal="true" aria-label="Create room" onClick={onClose}>
			<div className="room-settings-modal create-room-modal" onClick={(event) => event.stopPropagation()}>
				<div className="room-settings-head">
					<div className="room-settings-title-block">
						<div className="room-settings-title-row">
							<h2>Create a room</h2>
						</div>
					</div>
					<button className="rs-btn rs-btn-icon settings-dialog-close" onClick={onClose} aria-label="Close"><CloseIcon size={16} /></button>
				</div>
				<div className="room-settings-body">
					<CreateRoomPanel onCreate={onCreate} initialOpen variant="section" onCreated={onCreated} onCancel={onClose} />
				</div>
			</div>
		</div>
	);
}
