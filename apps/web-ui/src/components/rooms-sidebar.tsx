import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type HTMLAttributes, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import type { RoomLook } from "../../../web-server/src/room-look-choice";
import { createPortal } from "react-dom";
import { shownRoomName } from "../../../web-server/src/room-name";
import type { RoomOrderChoice } from "../../../web-server/src/room-order";
import { roomControls } from "../../../web-server/src/shared-room-label";
import { appRouteHash, followLink, type AppRoute } from "../app-route";
import { openFinder } from "../finder-open";
import { roomGroups, type HomeRoomOrderView } from "../home-room-order";
import { keysToChat } from "../keys-to-chat";
import { renamePersistentRoom, restorePersistentRoom } from "../persistent-room-management-api";
import { useOwnKeyWords } from "../own-keys";
import { isTouchScreen, settingsChordHint } from "../platform";
import { usePhoneWidth } from "../phone-width";
import { useRemoteClientContext } from "../remote-client-context";
import { roomWhen, useNow, whoseRoomLabel } from "../room-row-words";
import { useRowGlide } from "../use-row-glide";
import { useRoomDrag } from "../use-room-drag";
import { closeSidebarOnPhone, PanelIcon, SidebarDrawerBackdrop, SidebarResizeHandle, SidebarToggleButton, toggleSidebar, useShowSidebarName, useSidebarCollapsed, useSidebarNews } from "../sidebar-collapse";
import { useSidebarInUse } from "../sidebar-in-use";
import { heldRooms, numberedRooms, type RoomNumbers } from "../sidebar-list";
import { showSidebarNotice, useSidebarNotice, type SidebarNotice } from "../sidebar-notice";
import { useRoomKeys } from "../sidebar-room-keys";
import type { PersistentAgentCreateRequest, PersistentAgentCreateResponse, PersistentAgentId, PersistentAgentStatus } from "../types";
import type { HomeRoomOrderFailedSave } from "../use-home-room-order";
import { toldByReminder, useCameDue, useRoomsWithDue } from "../due-reminders";
import { useTasksToSee } from "../tasks-to-see";
import { roomsWaitWords } from "../turn-running-words";
import type { SettingsPane } from "./RoomSettingsModal";
import { CreateRoomPanel } from "./create-room-panel";
import { ArrowDownIcon, ClockIcon, CloseIcon, GearIcon, OpenInProgramIcon, PlusIcon, RoomsIcon, SearchIcon, TrashIcon } from "./icons";
import { roomActivity, roomActivityMark, type RoomActivityMark } from "./launcher-room-card";
import { SettingsLine, RemoteOnPill, SignedInAs, type ThemeMode } from "./product-shell";
import { ROOM_SORT_MIN_ROOMS } from "./RoomSortControl";
import { sideState, type SideState } from "../side-state";
import { useListEdges, useOutOfView, useStaysInView } from "../sidebar-list-view";
import type { RoomDoorLight } from "./room-door";
import { SidebarRoomRow, type RowActions, type RowShape } from "./sidebar-room-row";
import { readScheduledAhead } from "./scheduled-page";
import type { RoomMenuItem } from "./room-menu";
import { SidebarRowMenu } from "./sidebar-row-menu";
import { ToastStack } from "./toast-stack";
import { openInOwnWindow } from "../desktop/room-window";
import { shell } from "../desktop/shell";
import { END_AND_DELETE } from "./temporary-chat";
import { useEscapeKey } from "./use-escape-key";

/** The screen the sidebar sits beside: one of the pages, or a room (`roomId` null while it shows none of the listed rooms). */
/** `leaving`: the room this page is leaving on its way to `roomId`. Until its leave ends, what its status says was read
 *  while this page held it, so its row shows no mark, as the current room's doesn't. */
export type SidebarScreen = { page: "home" | "scheduled" | "dashboard" } | { page: "room"; roomId: string | null; leaving?: string | null };

// What the sidebar keeps while the person moves between screens, each of which
// draws a sidebar of its own: how far the list is scrolled, the places the rooms
// stood in and in which order, and the row that gets the focus once it is there.
// Page state only; a reload starts afresh.
const kept: { scrollTop: number; rooms: readonly string[] | null; order: string; numbers: RoomNumbers | null; /** Just brought back by Undo. */ back: string | null; focus: string | null } = { scrollTop: 0, rooms: null, order: "", numbers: null, back: null, focus: null };
/** What a row's menu asks of the app, and what the app alone knows of a room. */
export interface SidebarRoomWays {
	/** The words typed in the room in this browser and not sent. */
	draftOf: (roomId: PersistentAgentId) => string;
	openSettings: (roomId: PersistentAgentId, pane?: SettingsPane) => void;
	/** Ends a temporary chat, once the person is sure about its files. */
	end: (roomId: PersistentAgentId) => Promise<void>;
	refresh: () => Promise<unknown>;
	/** An archived room is about to be deleted: what it returns drops the words this page held for it. */
	purging: (roomId: PersistentAgentId) => () => void;
}

export interface RoomsSidebarProps {
	screen: SidebarScreen;
	statuses: readonly PersistentAgentStatus[];
	/** Rooms whose answer finished after the person left them (the card's Answer ready). */
	backgroundReadyRooms: ReadonlySet<PersistentAgentId>;
	/** What the room on screen does right now, as its chat knows it before the list does. */
	openRoomDoes?: "input-needed" | "yours" | "answering" | null;
	/** Whether that chat was read since the room was opened. Until then the list's word stands. */
	openRoomRead?: boolean;
	/** The room a call is on with, if any. */
	callWith?: string;
	/** Left during the call, that room waits for the person: the call hears of it before the list does. */
	callAsks?: boolean;
	order: HomeRoomOrderView;
	failedSave: HomeRoomOrderFailedSave | null;
	onChooseOrder: (choice: RoomOrderChoice) => Promise<boolean>;
	/** Opens the Rooms page arranging (Arrange…). */
	/** Goes where an address goes: a row, and the links at the bottom. */
	onGo: (route: AppRoute) => void;
	onNewRoom: () => void;
	/** Without it the rows have no menu. */
	ways?: SidebarRoomWays;
	theme: ThemeMode;
	onSettings: (section?: "remote" | "connectors") => void;
}

/** Up to here every room has a roomy row, whatever it has to say. */
const ROOMY_UP_TO = 10;
const nameOf = (status: PersistentAgentStatus | undefined, id: string) => shownRoomName(status?.displayName) || id;

/**
 * The one column on every screen (a room, All rooms, Scheduled, Usage):
 * the rooms in the person's order, each a link with its door, its name and
 * a short state where it has one (side-state.ts); then All rooms, Scheduled and
 * Settings, whose menu holds Usage, Help and the theme. Connecting an account
 * is set up once, so it has its place in Settings and none here. A room that
 * waits for the person stays in its place with its sign; a small button over the
 * list's edge leads to it while it is out of view. The heading over the rooms holds their
 * order. Folded, the column is a strip of doors, with the head's buttons in the foot. Its right edge sets its width;
 * at phone width it is a full screen (both in sidebar-collapse.tsx).
 */
export function RoomsSidebar({ screen, statuses, backgroundReadyRooms, openRoomDoes = null, openRoomRead = true, callWith = "", callAsks = false, order, failedSave, onChooseOrder, onGo, onNewRoom, ways, theme, onSettings }: RoomsSidebarProps) {
	const remoteClient = useRemoteClientContext(), findKeys = useOwnKeyWords("find"), newKeys = useOwnKeyWords("newRoom"), sidebarKeys = useOwnKeyWords("sidebar"), showName = useShowSidebarName();
	const { sharedServer } = remoteClient;
	const readOnly = remoteClient.remote && remoteClient.capability === "read-only";
	const [menu, setMenu] = useState<{ id: string; at: { x: number; y: number } } | null>(null);
	const scrollRef = useRef<HTMLDivElement | null>(null);
	useLayoutEffect(() => {
		if (scrollRef.current) scrollRef.current.scrollTop = kept.scrollTop;
	}, []);
	const { yours, sharedWithMe } = useMemo(() => roomGroups(statuses, order.listed, order.lastUsed, sharedServer), [statuses, order.listed, order.lastUsed, sharedServer]);
	const byId = useMemo(() => new Map(statuses.map((status) => [status.id as string, status])), [statuses]);
	const openRoomId = screen.page === "room" ? screen.roomId : null;
	const leavingRoomId = screen.page === "room" ? screen.leaving ?? null : null;
	const sortShown = order.listed !== null && !sharedServer && !readOnly && yours.length >= ROOM_SORT_MIN_ROOMS;
	const go = (route: AppRoute) => {
		closeSidebarOnPhone();
		onGo(route);
	};
	// The card's mark; none for the open room, whose chat knows it first (openRoomDoes). The room being left still is that chat's.
	const doesNow = openRoomDoes === "yours" ? "input-needed" as const : openRoomDoes;
	const markOf = (status: PersistentAgentStatus): RoomActivityMark | null => (status.id === openRoomId ? null : status.id === leavingRoomId ? doesNow : callAsks && status.id === callWith ? "input-needed" : roomActivityMark(status, backgroundReadyRooms.has(status.id), sharedServer));
	// What each room's mark was while it wasn't open: the server says no more that a room waits once this page is in it.
	const marks = useRef(new Map<string, RoomActivityMark | null>());
	for (const status of [...yours, ...sharedWithMe]) if (status.id !== openRoomId) marks.current.set(status.id, markOf(status));
	const asListed = ({ id }: PersistentAgentStatus): RoomActivityMark | null => {
		const mark = openRoomRead ? null : marks.current.get(id);
		return mark === "input-needed" || mark === "answering" ? mark : null;
	};
	// The light on its door. A room held by one of its scheduled tasks works too; one open elsewhere has none.
	const lightOf = (status: PersistentAgentStatus, mark: RoomActivityMark | null): RoomDoorLight | null => (mark !== "locked" ? mark : roomActivity(status, sharedServer).lockedByScheduler ? "answering" : null);
	const came = useCameDue(), dueIn = useRoomsWithDue();
	const stateOf = (status: PersistentAgentStatus): SideState | null => {
		const here = status.id === openRoomId;
		const mark = here ? (asListed(status) ?? (leavingRoomId ? null : doesNow ?? (status.waitsInJob ? "input-needed" : null))) : markOf(status);
		return sideState(status, mark === "answer-ready" && toldByReminder(status, came) ? null : mark, { draft: ways?.draftOf(status.id) ?? "", here, onCall: status.id === callWith, due: dueIn.has(status.id) });
	};
	const many = yours.length + sharedWithMe.length > ROOMY_UP_TO;
	const says = new Map([...yours, ...sharedWithMe].map((status) => [status.id as string, stateOf(status)]));
	const waits = new Set([...says].flatMap(([id, state]) => (state?.tone === "waits" && id !== openRoomId && id !== leavingRoomId ? [id] : [])));
	// The button that shows a hidden sidebar says how many rooms listed here wait for this person, else that one has a
	// new answer; the open room and the one being left are left off.
	useSidebarNews(waits.size, [...says.values()].some((state) => state?.tone === "news"));

	// The places on screen: a choice of the order is the person's own and shows at once, anything else waits until the
	// pointer has left the rooms and the keyboard the column.
	const inUse = useSidebarInUse();
	const orderKey = order.listed ? `${order.listed.mode} ${order.listed.customOrder.join(" ")}` : "";
	const places = heldRooms(kept.order === orderKey ? kept.rooms : null, [...yours, ...sharedWithMe].map((status) => status.id), inUse, kept.back ?? openRoomId);
	useEffect(() => { kept.rooms = places; kept.order = orderKey; if (kept.back && says.has(kept.back)) kept.back = null; });
	const own = new Set(yours.map((status) => status.id as string));
	const listedRooms = places.flatMap((id) => (own.has(id) ? byId.get(id) ?? [] : []));
	const { listed, draggedId, moves } = useRoomDrag(listedRooms, order.listed !== null && !order.saving && !sharedServer && !readOnly && yours.length > 1, async (choice) => {
		const saved = await onChooseOrder(choice);
		if (!saved) showSidebarNotice({ text: "The new order didn't save.", sub: "Try again.", failed: true });
		return saved;
	});
	const inOrder = [...listed, ...sharedWithMe].map((status) => status.id as string);
	const waitingIds = inOrder.filter((id) => waits.has(id));
	useRowGlide(scrollRef, inOrder, draggedId !== null);

	const numbers = numberedRooms(kept.numbers, inOrder, orderKey, Date.now());
	const keepNumbers = () => { if (inOrder.length > 0) kept.numbers = { rooms: numbers, order: orderKey, usedAt: Date.now() }; };
	const numbered = useRoomKeys((to) => {
		const here = openRoomId ? inOrder.indexOf(openRoomId) : -1;
		if ("number" in to) keepNumbers();
		const id = "number" in to ? numbers[to.number - 1] : inOrder[here < 0 ? (to.by === 1 ? 0 : inOrder.length - 1) : here + to.by];
		// The room that is open already: its number leads back to its message box.
		if (id && id === openRoomId && "number" in to) return void keysToChat();
		if (!id || id === openRoomId) return;
		go({ screen: "room", agentId: id });
	});
	// Shown is as good as used: what the person reads on a row must be what the key then opens.
	useEffect(() => { if (numbered) keepNumbers(); }, [numbered]);
	// The open room stays in view: reached by its key, the search or a link it may stand outside what the list shows, and
	// it moves up as the person writes there. Another room moving past it leaves the list where the person scrolled it.
	const openAt = openRoomId ? inOrder.indexOf(openRoomId) : -1, wasAt = useRef<{ id: string; at: number } | null>(null);
	useLayoutEffect(() => {
		const was = wasAt.current;
		wasAt.current = openRoomId ? { id: openRoomId, at: openAt } : null;
		if (openRoomId && (was?.id !== openRoomId || openAt < was.at)) showRow(scrollRef.current, openRoomId);
	}, [openRoomId, openAt]);
	// The row an action was about gets the focus once it is on screen: after its menu or an Undo.
	useEffect(() => {
		const link = kept.focus ? rowLink(scrollRef.current, kept.focus) : null;
		if (!link) return;
		kept.focus = null;
		link.focus();
	});

	// Who can only chat in a room has its menu too: its settings say on each page what this person may change.
	const hasMenu = (id: string) => !!ways && byId.has(id) && !readOnly && !(remoteClient.remote && remoteClient.capability !== "full");
	async function end(id: string): Promise<void> {
		closeSidebarOnPhone();
		try {
			await ways?.end(id);
		} catch (error) {
			showSidebarNotice({ text: `${nameOf(byId.get(id), id)} is still here.`, sub: messageOf(error), failed: true });
		}
	}
	async function undo(what: NonNullable<SidebarNotice["undo"]>): Promise<void> {
		showSidebarNotice(null);
		try {
			if (what.does === "rename") await renamePersistentRoom(what.roomId, what.name);
			else { await restorePersistentRoom(what.roomId); what.putBack(); kept.back = what.roomId; }
			await ways?.refresh();
			if (what.does === "restore" && what.reopen) onGo({ screen: "room", agentId: what.roomId });
			else kept.focus = what.roomId;
		} catch (error) {
			showSidebarNotice({ text: what.does === "rename" ? "The old name isn't back." : "The room is still archived.", sub: messageOf(error), failed: true });
		}
	}
	const closeMenu = useCallback((byKey: boolean) => setMenu((now) => {
		if (now && byKey) kept.focus = now.id;
		return null;
	}), []);
	const menuItems = (id: string): RoomMenuItem[] => {
		const ownWindow = <OpenInProgramIcon size={16} />;
		// Its name, its picture and Archive are in its settings.
		return [
			{ label: "Room settings", icon: <GearIcon />, onPick: () => { closeSidebarOnPhone(); ways!.openSettings(id); } },
			...(shell() ? [{ label: "New window", icon: ownWindow, onPick: () => openInOwnWindow(id) }]
				: !remoteClient.remote && !phone ? [{ label: "New tab", icon: ownWindow, onPick: () => void window.open(`/${appRouteHash({ screen: "room", agentId: id })}`, "_blank", "noopener") }] : []),
			...(byId.get(id)?.temporary ? [{ label: END_AND_DELETE, icon: <TrashIcon />, danger: true, onPick: () => void end(id) }]
				// From a phone a room can't be deleted, only archived.
				: !remoteClient.remote && roomControls(byId.get(id)?.sharing).ownerOnly ? [{ label: "Delete", icon: <TrashIcon />, danger: true, onPick: () => { closeSidebarOnPhone(); ways!.openSettings(id, "danger"); } }] : []),
		];
	};

	// One object for the life of the column, over this render's own functions, so a row is drawn again only for its words.
	const now = { open: (id: string) => go({ screen: "room", agentId: id }), moves };
	const nowRef = useRef(now);
	nowRef.current = now;
	const actions = useMemo<RowActions>(() => ({
		open: (id) => nowRef.current.open(id),
		menu: (id, at) => setMenu((shown) => (shown?.id === id && shown.at.x === at.x ? null : { id, at })),
		moves: (id): HTMLAttributes<HTMLElement> => ({
			draggable: true,
			onDragStart: (event) => nowRef.current.moves(id).onDragStart?.(event),
			onDragOver: (event) => nowRef.current.moves(id).onDragOver?.(event),
			onDrop: (event) => nowRef.current.moves(id).onDrop?.(event),
			onDragEnd: (event) => nowRef.current.moves(id).onDragEnd?.(event),
			onKeyDown: (event) => nowRef.current.moves(id).onKeyDown?.(event),
		}),
	}), []);
	useNow();
	const collapsed = useSidebarCollapsed(), phone = usePhoneWidth(), folded = collapsed && !phone;
	useListEdges(scrollRef);
	useStaysInView(scrollRef, openRoomId, showRow);
	const outOfView = useOutOfView(scrollRef, waitingIds);
	// A person who never chose an order keeps the one they see, and from then on it is theirs: what a room does shows on its
	// row and moves none. Only here, where the whole list is known: another device may see a part of it.
	const keepsSeen = sortShown && !remoteClient.remote && order.order?.neverChosen === true && order.order.mode === "recent" && !order.saving && !failedSave;
	useEffect(() => {
		if (keepsSeen) void onChooseOrder({ mode: "custom", customOrder: listed.map((status) => status.id) });
	}, [keepsSeen]);
	// Many rooms: one with nothing to say takes one short line. The rows hold their height while the pointer or the keyboard is in the list.
	const shapes = useRef(new Map<string, RowShape>());
	const shapeOf = (id: string): RowShape => {
		if (folded) return "strip";
		const shape = (inUse ? shapes.current.get(id) : undefined) ?? (many && !says.get(id) ? "brief" : "roomy");
		shapes.current.set(id, shape);
		return shape;
	};
	const row = (status: PersistentAgentStatus) => {
		const id = status.id as string, name = nameOf(status, id), current = id === openRoomId;
		// What the open room does or asks stands in full in the chat beside it. A job's question stands under the chat, not in
		// it, so only the server's word says that it still waits. While another room is being left, what the page knows is still that room's.
		const mark = !current ? markOf(status) : asListed(status) ?? (leavingRoomId ? null : doesNow ?? (status.waitsInJob ? "input-needed" : status.longJob?.is === "works" ? "answering" : null));
		const at = Date.parse(roomWhen(status) ?? "");
		return (
			<SidebarRoomRow
				key={id}
				id={id}
				name={name}
				label={whoseRoomLabel(name, status.sharing)}
				light={lightOf(status, mark)}
				state={says.get(id) ?? null}
				at={Number.isNaN(at) ? null : at}
				elsewhere={mark === "locked" && lightOf(status, mark) === null}
				current={current}
				number={numbers.indexOf(id) + 1 || null}
				hasMenu={hasMenu(id)}
				menuOpen={menu?.id === id}
				dragged={draggedId === id}
				movable={moves(id).draggable === true}
				actions={actions}
				shape={shapeOf(id)}
			/>
		);
	};

	// The keys inside the list: the arrows, Home and End go from row to row, and letters to the next name that starts with them.
	const typed = useRef({ words: "", at: 0 });
	const onListKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
		if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || !(event.target instanceof Element) || !event.target.matches("a.rooms-sidebar-row")) return;
		const rows = [...event.currentTarget.querySelectorAll<HTMLAnchorElement>("a.rooms-sidebar-row")], here = rows.indexOf(event.target as HTMLAnchorElement);
		let to: HTMLAnchorElement | undefined;
		if (event.key === "ArrowDown") to = rows[here + 1] ?? rows[here];
		else if (event.key === "ArrowUp") to = rows[here - 1] ?? rows[here];
		else if (event.key === "Home") to = rows[0];
		else if (event.key === "End") to = rows.at(-1);
		else if (event.key.length === 1 && event.key !== " ") {
			const letter = event.key.toLocaleLowerCase(), last = typed.current;
			const words = event.timeStamp - last.at < 700 ? last.words + letter : letter;
			typed.current = { words, at: event.timeStamp };
			// The same letter again goes on to the next name with it.
			const again = words.length > 1 && [...words].every((one) => one === letter);
			const start = again ? letter : words, from = here + (words.length === 1 || again ? 1 : 0);
			to = [...rows.slice(from), ...rows.slice(0, from)].find((link) => (link.querySelector(".rooms-sidebar-name")?.textContent ?? "").toLocaleLowerCase().startsWith(start));
			if (!to) return;
		}
		if (!to) return;
		event.preventDefault();
		to.focus();
	};

	const page = (target: "home" | "scheduled" | "dashboard") => ({ "aria-current": screen.page === target ? ("page" as const) : undefined });
	const settingsChord = settingsChordHint();
	const line = (icon: ReactNode, words: string, onClick: () => void, more: { here?: Parameters<typeof page>[0]; title?: string; /** There is something to see on it. */ says?: string | null; onNear?: () => void; /** A window over the page. */ opens?: boolean; keys?: string; /** What it is called where its words alone say too little. */ name?: string } = {}) => (
		<button type="button" className="side-line" aria-label={more.name ?? (more.says ? `${words}. ${more.says}` : folded ? words : undefined)} title={!folded ? more.title : more.keys && !isTouchScreen() ? `${words} (${more.keys})` : words} {...(more.opens ? { "aria-haspopup": "dialog" as const } : {})} {...(more.here ? page(more.here) : {})} onPointerEnter={more.onNear} onFocus={more.onNear} onClick={onClick}><span className="side-icon">{icon}</span><span className="side-words">{words}</span>{more.says && <span className="side-dot is-waits" title={more.says} />}</button>
	);
	const tasksToSee = useTasksToSee(screen.page === "scheduled");
	return (
		<>
		{/* The room's chat view draws its own dim (in-room-chat.tsx); the pages get theirs here, beside the drawer
		    so it dims the page and not the drawer, and one Escape closes the drawer once. */}
		{screen.page !== "room" && <SidebarDrawerBackdrop />}
		<aside className={`sidebar rooms-sidebar${folded ? " is-folded" : ""}${numbered ? " is-numbered" : ""}`}>
			<SidebarResizeHandle />
			<div className="sidebar-header">
				<div className="brand"><img src={theme === "light" ? "/brand/exxperts-logo.png" : "/brand/exxperts-logo-negative.png"} alt="exxperts" className="logo" draggable={false} /></div>
				{!folded && <SidebarToggleButton />}
				{!folded && <button type="button" className="side-mark rooms-sidebar-search" aria-haspopup="dialog" aria-label="Search" title={isTouchScreen() ? "Search" : `Find a room, a note or a message (${findKeys})`} onClick={() => { closeSidebarOnPhone(); openFinder(); }}><SearchIcon size={16} /></button>}
				{!folded && !readOnly && <button type="button" className="side-mark rooms-sidebar-new" aria-haspopup="dialog" aria-label="New room" title="New room" onClick={() => { closeSidebarOnPhone(); onNewRoom(); }}><PlusIcon size={16} /></button>}
			</div>
			<div className="rooms-sidebar-scroll" ref={scrollRef} onScroll={(event) => { kept.scrollTop = event.currentTarget.scrollTop; }} onKeyDown={onListKeyDown}>
				<nav aria-label="Rooms"><ul className="rooms-sidebar-list" id="rooms-sidebar-own">{listed.map(row)}</ul></nav>
				{sharedWithMe.length > 0 && <nav aria-labelledby="rooms-sidebar-shared"><h2 className="rooms-sidebar-label" id="rooms-sidebar-shared">Shared with me</h2><ul className="rooms-sidebar-list">{sharedWithMe.map(row)}</ul></nav>}
			</div>
			{outOfView.length > 0 && <button type="button" className={`side-more-wait${outOfView.every((id) => isAbove(scrollRef.current, id)) ? " is-above" : ""}`} aria-label={roomsWaitWords(outOfView.length)} title={roomsWaitWords(outOfView.length)} onClick={() => showRow(scrollRef.current, outOfView[0]!)}><ArrowDownIcon size={12} />{!folded && roomsWaitWords(outOfView.length)}</button>}
			<SidebarNoticePlace onUndo={(what) => void undo(what)} />
			{/* No connection status here on purpose: a healthy app says nothing
			    about its plumbing, and a sustained failure gets a banner that
			    speaks in words the person can act on. */}
			<div className="product-sidebar-footer">
				<SignedInAs />
				<RemoteOnPill onSettings={onSettings} />
				{/* Folded, nothing stands over the doors: the head's three are the first of the foot. */}
				{folded && line(<PanelIcon />, "Show sidebar", toggleSidebar, { keys: sidebarKeys, name: showName })}
				{folded && !readOnly && line(<PlusIcon size={16} />, "New room", onNewRoom, { opens: true, keys: newKeys })}
				{folded && line(<SearchIcon size={16} />, "Search", () => openFinder(), { opens: true, keys: findKeys })}
				<nav className="rooms-sidebar-foot" aria-label="Pages">
					<a className="side-line sidebar-home-btn" href={appRouteHash({ screen: "home" })} aria-label={folded ? "All rooms" : undefined} title={folded ? "All rooms" : undefined} {...page("home")} onClick={(event) => followLink(event, () => go({ screen: "home" }))}><span className="side-icon"><RoomsIcon size={16} /></span><span className="side-words">All rooms</span></a>
					{line(<ClockIcon size={16} />, "Scheduled", () => go({ screen: "scheduled" }), { here: "scheduled", title: "What your rooms do on their own, and when", says: tasksToSee ? "A task didn't run" : null, onNear: readScheduledAhead })}
					<SettingsLine folded={folded} on={screen.page === "dashboard"} {...(settingsChord ? { keys: settingsChord } : {})} onOpen={() => { closeSidebarOnPhone(); onSettings(); }} />
				</nav>
			</div>
			{menu && says.has(menu.id) && <SidebarRowMenu label={`More for ${nameOf(byId.get(menu.id), menu.id)}`} at={menu.at} items={menuItems(menu.id)} onClose={closeMenu} />}
		</aside>
		</>
	);
}

/** Whether a room's row lies above what the list shows. */
const isAbove = (list: HTMLElement | null, id: string): boolean => { const row = rowLink(list, id); return !!list && !!row && row.getBoundingClientRect().top < list.getBoundingClientRect().top; };

/** Brings a room's row into the list's view, clear of the fade at its edges (02-sidebar.css), by the place it takes: one that glides there (use-row-glide.ts) still shows at its old one. */
function showRow(list: HTMLElement | null, id: string): void {
	const row = rowLink(list, id)?.parentElement;
	if (!list || !row) return;
	const at = row.getBoundingClientRect(), view = list.getBoundingClientRect(), glides = new DOMMatrixReadOnly(getComputedStyle(row).transform).m42;
	const clear = Math.max(0, Math.min(28, (view.height - at.height) / 2));
	const above = at.top - glides - view.top - clear, below = at.bottom - glides - view.bottom + clear;
	if (above < 0) list.scrollTop += above;
	else if (below > 0) list.scrollTop += below;
}

const rowLink = (list: HTMLElement | null, id: string) => list?.querySelector<HTMLAnchorElement>(`[data-room="${CSS.escape(id)}"] > a`) ?? null;
const messageOf = (error: unknown) => (error instanceof Error && error.message ? error.message : "Something went wrong. Try again.");
/** What the list just did, over the foot of the column, with its Undo. */
function SidebarNoticePlace({ onUndo }: { onUndo: (what: NonNullable<SidebarNotice["undo"]>) => void }) {
	const notice = useSidebarNotice(), hidden = useSidebarCollapsed();
	if (!notice) return null;
	const { undo } = notice;
	// The column is hidden, and what was done in the room's own bar still says so.
	const place = (what: ReactNode) => (hidden ? createPortal(<div className="rooms-sidebar-notice is-alone">{what}</div>, document.body) : <div className="rooms-sidebar-notice">{what}</div>);
	return place(<ToastStack toasts={[{ id: notice.text, tone: notice.failed ? "error" : "success", text: notice.text, sub: notice.sub, action: undo && { label: "Undo", onClick: () => onUndo(undo) } }]} />);
}

/**
 * Create a room, the one dialog the Rooms page's New room card and the
 * sidebar's + open. A room is created to be talked to: after
 * Create it opens the way its card's Enter would, on the room's conversation
 * model; without a model that can run it is listed and waits.
 */
export function CreateRoomDialog({ startName, startJob, startLook, roomNames, onCreate, onClose, onCreated }: { /** A name to begin with, already typed somewhere else. */ startName?: string; /** Its first job, from an idea the person picked. */ startJob?: string; /** The door it was shown with. */ startLook?: RoomLook; /** The rooms there are: a suggested name is none of theirs. */ roomNames?: readonly string[]; onCreate: (request: PersistentAgentCreateRequest) => Promise<PersistentAgentCreateResponse>; onClose: () => void; /** `firstJob`: what the room is asked first, or nothing. */ onCreated: (created: PersistentAgentCreateResponse | null, firstJob: string) => void }) {
	// Closed with nothing made, what opened it has the keys again; a room made takes them for its own box. Read as it is
	// first drawn: its first field has them right after.
	const [openedBy] = useState(() => (document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null));
	const closed = useRef(false);
	useEffect(() => () => { if (closed.current && openedBy?.isConnected) openedBy.focus({ preventScroll: true }); }, [openedBy]);
	const close = () => { closed.current = true; onClose(); };
	useEscapeKey(close);
	return (
		<div className="room-settings-overlay create-room-overlay" role="dialog" aria-modal="true" aria-label="Create room" onClick={close}>
			<div className="sched-dialog create-room-modal" onClick={(event) => event.stopPropagation()}>
				<header>
					<h2>New room</h2>
					<button type="button" className="sched-close" onClick={close} aria-label="Close"><CloseIcon size={16} /></button>
				</header>
				<CreateRoomPanel startName={startName} startJob={startJob} startLook={startLook} roomNames={roomNames} onCreate={onCreate} onCreated={onCreated} onCancel={close} />
			</div>
		</div>
	);
}
