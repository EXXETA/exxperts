import { type ClaudeMoved, NoAiNotice } from "./claude-code-setup";
import { useNoConnection } from "../phone/connection";
import { useState, useRef, useEffect, useLayoutEffect, type ReactNode } from "react";
import { shownRoomName } from "../../../web-server/src/room-name";
import { isSharedWithYou, LEAVE_ROOM_WORDS } from "../../../web-server/src/shared-room-label";
import { fmtMemoryDay } from "../memory-surface-copy";
import { useRoomDrag } from "../use-room-drag";
import { ChevronDownIcon, PlusIcon } from "./icons";
import { useEscapeKey } from "./use-escape-key";
import { connectCardHeading, noModelSentence } from "./launcher-room-card";
import { FEW_ROOMS, RoomIdeas, type RoomIdea } from "./room-ideas";
import { RoomDoor } from "./room-door";
import { RoomRow, type RoomRowProps } from "./room-row";
import { ROOM_SORT_MIN_ROOMS, RoomSortControl, ROOM_ARRANGE_HINT_ID } from "./RoomSortControl";
import { customOpensArranging, roomGroups, type HomeRoomOrderView } from "../home-room-order";
import type { HomeRoomOrderFailedSave } from "../use-home-room-order";
import { type RoomOrderChoice, type RoomOrderMode } from "../../../web-server/src/room-order";
import { type RoomArrangement, createRoomArrangement, moveByKey } from "../home-room-arrange";
import { type CardDrag, createCardDrag, type CardDragView, type Rect, type SlotLayout, ROOM_LONG_PRESS_MS } from "../home-room-drag";
import { arrangeSlots, slotRestBox, useArrangeEdgeScroll, useRoomArrangeMotion } from "../use-room-arrange-motion";
import type { SettingsSection } from "./settings-overlay";
import { deleteArchivedRooms } from "../delete-rooms";
import { aiSetupLocked, sharedServerRole, showsComputerOnlyControls, useRemoteClientContext } from "../remote-client-context";
import { RoomSettingsModal } from "./RoomSettingsModal";
import { knownRemoteClientContext } from "../remote-client-context";
import { REMEMBER_SAVED_REOPEN_SENTENCE, REMEMBER_SAVED_ELSEWHERE_SENTENCE } from "../remember-read";
import type { PersistentAgentStatus, PersistentAgentId, PersistentAgentArchiveResponse, PersistentAgentPurgeResponse, WebChatModelStatus, PersistentAgentAiProfileSelectionStatus, ArchivedPersistentAgentSummary } from "../types";
import { fetchArchivedPersistentRooms, leaveSharedRoom, restorePersistentRoom } from "../persistent-room-management-api";
import { useHomeView } from "../home-items";
import { readRoomSettingsAhead } from "../settings-ahead";
import { useKeptScroll } from "../kept-scroll";
import { confirmDialog } from "./confirm-dialog";
import type { MaintainTarget } from "../room-thread-items";
import { homeAiProfileStatus } from "./ai-profile-switcher";
import { usePageMark } from "../page-marks";
import { UnreadLine } from "./unread-line";
import { RemindersOnTop } from "./due-reminders";
import { usePressElsewhere } from "./use-press-elsewhere";
import { LanguageOffer } from "./language-offer";
import { PartBoundary } from "./app-error-boundary";
import { PhoneWelcome } from "../phone/phone-welcome";
import { usePhoneApp } from "../phone/phone-app";
import { whoseRoomLabel } from "../room-row-words";
import { plural, said, t } from "../words";


/** About a room that couldn't open, or what happened as one was left. */
function PageNotices({ error, status }: { error?: string | null; status?: string | null }) {
	return (
		<>
			{error && (error === REMEMBER_SAVED_REOPEN_SENTENCE || error === REMEMBER_SAVED_ELSEWHERE_SENTENCE
				? <div className="home-resume-status" role="status">{error}</div>
				: <div className="home-resume-error" role="alert">{error}</div>
			)}
			{status && <div className="home-resume-status" role="status">{status}</div>}
		</>
	);
}

export function Landing({ atComputer = false, roomsKnown, sidebar, roomOrder, roomOrderFailedSave, onChooseRoomOrder, onNewRoom, onRoomIdea, createRoomOpen = false, firstRun, firstJobAsked = false, archived, archivedFocus = null, onArchivedFocused, onOpenSettings, onOpenRoom, onMaintainPersistentAgent, onArchiveRoom, onPurgeRoom, onArchivedPurging, onMementoForget, modelStatus, persistentAgentStatuses, persistentResumeError, homeStatusLine, onRefreshPersistentAgent, aiProfileStatus: aiProfileSelection, backgroundReadyRooms, purgingRooms, claudeMoved, closedNotice }: {
	claudeMoved?: ClaudeMoved;
	/** Every AI's saved key or sign-in is closed for now: the line that says so. */
	closedNotice?: ReactNode;
	/** What a room may do is set at the computer only. */
	atComputer?: boolean; /** The list of rooms has been read once: until then no rooms means nothing. */ roomsKnown: boolean; /** The one sidebar (rooms-sidebar.tsx), drawn beside the page. */ sidebar: ReactNode; roomOrder: HomeRoomOrderView; roomOrderFailedSave: HomeRoomOrderFailedSave | null; onChooseRoomOrder: (choice: RoomOrderChoice) => Promise<boolean>;   /** Opens Create a room, the dialog the sidebar's + New room opens. */ onNewRoom: () => void; /** The same dialog, filled in from an idea. */ onRoomIdea: (idea: RoomIdea) => void; /** Create a room is open: arranging ends as every way out of Rooms ends it, keeping the moves. */ createRoomOpen?: boolean; /** The first run, drawn in place of the page's own first steps: connecting an AI, then the first room. */ firstRun?: ReactNode; /** It asks for the first job, and its question is the page's heading. */ firstJobAsked?: boolean; archived: ArchivedRooms; /** An archived room the sidebar asked for: Archived opens at its row. */ archivedFocus?: PersistentAgentId | null; onArchivedFocused?: () => void; onOpenSettings: (section?: SettingsSection) => void; /** Opens a room as its row in the sidebar does. */ onOpenRoom: (roomId: PersistentAgentId) => void; onMaintainPersistentAgent: (target: MaintainTarget) => void; onArchiveRoom: (agentId: PersistentAgentId, confirmation: string) => Promise<PersistentAgentArchiveResponse>; onPurgeRoom: (agentId: PersistentAgentId, confirmation: string) => Promise<PersistentAgentPurgeResponse>; /** An archived room is being deleted forever from its row here: what it returns runs once the room is gone. */ onArchivedPurging: (agentId: PersistentAgentId) => () => void; onMementoForget: (agentId: PersistentAgentId) => void; modelStatus: WebChatModelStatus | null; persistentAgentStatuses: PersistentAgentStatus[]; persistentResumeError: string | null; homeStatusLine?: string | null; onRefreshPersistentAgent: () => void; aiProfileStatus: PersistentAgentAiProfileSelectionStatus | null; backgroundReadyRooms?: ReadonlySet<PersistentAgentId>; purgingRooms?: ReadonlySet<PersistentAgentId> }) {
	const markRef = usePageMark("page");
	const [settingsRoomId, setSettingsRoomId] = useState<PersistentAgentId | null>(null);
	// The modal must track the LIVE status for its room: a snapshot taken when
	// it opened could carry stale mid-stream inFlight/working flags and e.g.
	// keep Memento disabled forever (the home screen's arrival refreshes the
	// statuses once, home-room-order.ts, not while the modal is open), and
	// onRefresh must be able to update what the open modal shows.
	const settingsRoom = settingsRoomId ? persistentAgentStatuses.find((status) => status.id === settingsRoomId) ?? null : null;
	const openRoomSettings = (status: PersistentAgentStatus): void => {
		void readRoomSettingsAhead(status.id).then(() => setSettingsRoomId(status.id));
		onRefreshPersistentAgent();
	};

	// The ONE ordering (room-order.ts). While the saved order is read again
	// (home-room-order.ts: on every arrival) the rooms stand as the sidebar
	// lists them, so the page never starts empty.
	const roomStatuses = persistentAgentStatuses;
	// On a shared server the order is A to Z and cannot be changed (use-home-room-order.ts).
	const remoteClientContext = useRemoteClientContext();
	const { sharedServer } = remoteClientContext;
	// On a shared server, rooms someone else owns get their own section, A to Z.
	const drawnOrder = roomOrder.order ?? roomOrder.listed;
	/** The rooms stand here, in their order: nothing around them comes before, as if there were none. */
	const roomsShow = persistentAgentStatuses.length > 0 && drawnOrder !== null;
	const { yours: yourRooms, sharedWithMe } = roomGroups(persistentAgentStatuses, drawnOrder, roomOrder.lastUsed, sharedServer);

	// Arrange mode. The arrangement itself is home-room-arrange.ts (plain,
	// immutable); this screen holds it as ONE piece of state that dies with
	// the screen. While arranging the grid is drawn from the arrangement, not
	// from the saved order: the cards are the set at entry, minus rooms gone
	// meanwhile (retain, below). The order is kept once, when the person
	// finishes: Done, or leaving All rooms, each ONE choice handed to the
	// controller (mode custom + the ids). Escape drops the arrangement and
	// nothing is written. Moves and Escape are not taken while a save is in
	// flight: what was sent is what closes, and a write already sent cannot
	// be cancelled.
	const [arrangement, setArrangement] = useState<RoomArrangement | null>(null);
	const [announcement, setAnnouncement] = useState("");
	const arranging = arrangement !== null;
	useEffect(() => {
		if (!arrangement) return;
		const kept = arrangement.retain(new Set(persistentAgentStatuses.map((status) => status.id)));
		if (kept !== arrangement) setArrangement(kept);
	}, [arrangement, persistentAgentStatuses]);
	// The live region is emptied whenever arrange mode closes (Escape, a Done
	// that landed): a sentence identical to the last one announced is
	// not a change to the DOM and would be read by nobody, and the same
	// position can come round again in a later arrange session.
	// Whether this arranging's Done failed: its line, "try again", is about
	// that Done only, never about a failure remembered from before Arrange.
	const [doneFailed, setDoneFailed] = useState(false);
	const startArranging = (): void => {
		setDoneFailed(false);
		setArrangement(createRoomArrangement(yourRooms.map((status) => status.id)));
	};
	const cancelArranging = (): void => { if (!roomOrder.saving) { setAnnouncement(""); setArrangement(null); } };
	// Registered once for the whole arrange session, never re-registered: the
	// Escape stack is in enabling order, so an entry pushed again after a
	// failed save would sit above an overlay opened during the save (the
	// guide, Settings) and take the Escape meant for it. While saving the
	// handler itself does nothing.
	useEscapeKey(cancelArranging, arranging);
	// What finishing keeps, the same for Done and for leaving All rooms: the
	// arrangement, when there is something to keep. Moves made; Custom not
	// saved yet (chosen the first time, which opened arranging); or a failed
	// save remembered, which may have landed with other moves. Otherwise
	// nothing is sent.
	const arrangementToKeep = (): RoomOrderChoice | null => arrangement && (arrangement.dirty() || roomOrder.order?.mode !== "custom" || roomOrderFailedSave !== null) ? { mode: "custom", customOrder: arrangement.ids() } : null;
	async function finishArranging(): Promise<void> {
		if (!arrangement || roomOrder.saving) return;
		setDoneFailed(false);
		const keep = arrangementToKeep();
		if (keep && !(await onChooseRoomOrder(keep))) {
			setDoneFailed(true);
			return;
		}
		setAnnouncement("");
		setArrangement(null);
	}
	// Every way out of All rooms while arranging (the sidebar, Back and Forward,
	// any change of address, a finished answer's Open) keeps the order, and
	// asks nothing: this screen closing is the ONE place, so no way out is
	// missed. A layout effect's cleanup runs before the app's passive one that
	// tells the controller All rooms was left (use-home-room-order.ts), so the
	// choice reaches it while it still holds the order; the controller lets
	// the save finish after All rooms is gone and says a failure on the next
	// arrival. Closing the browser tab or quitting the app unmounts nothing,
	// so the moves go without a word.
	const keepOnLeaveRef = useRef<() => void>(() => {});
	keepOnLeaveRef.current = () => {
		const keep = arrangementToKeep();
		if (keep) void onChooseRoomOrder(keep);
	};
	useLayoutEffect(() => () => keepOnLeaveRef.current(), []);
	// Create a room, or an archived room, asked for from the sidebar while arranging: the arrangement is kept, as on
	// the way out of Rooms, and Archived opens at the room once arranging has ended.
	useEffect(() => {
		if ((createRoomOpen || archivedFocus) && arranging) void finishArranging();
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [createRoomOpen, archivedFocus]);
	const chooseMode = (mode: RoomOrderMode): Promise<boolean> => {
		if (customOpensArranging(roomOrder.order, mode)) {
			startArranging();
			return Promise.resolve(true);
		}
		return onChooseRoomOrder({ mode });
	};
	// The keyboard: each card is focusable while arranging, and a key moves
	// the focused card (moveByKey: the arrows one place, Home and End to the
	// ends), animated like a drag. The focus stays with the moved card: it is
	// found again after the render, because the card's DOM node moves with it
	// and a moved node loses focus. No key is taken while a card is held or a
	// save is in flight.
	const pendingFocusRef = useRef<string | null>(null);
	// The ONE name a room has in arrange mode: its display name, and its id
	// as well when another room shows the same name, so two rooms' cards
	// never share a label and two consecutive moves never produce the same
	// announcement (a repeated sentence is no change to the live region).
	const arrangeName = (status: PersistentAgentStatus): string => hasDuplicateDisplayName(status) ? t("{name} (room {id})", { name: shownRoomName(status.displayName) || status.id, id: status.id }) : shownRoomName(status.displayName) || status.id;
	// The ONE announcement of a move, whichever way it was made (a key, a drop).
	const announceMoved = (status: PersistentAgentStatus, next: RoomArrangement): void => setAnnouncement(t("{room}, position {position} of {count}", { room: arrangeName(status), position: next.positionOf(status.id)!, count: next.count() }));
	const moveByKeyboard = (status: PersistentAgentStatus, event: React.KeyboardEvent<HTMLDivElement>): void => {
		if (!arrangement || event.target !== event.currentTarget || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
		const next = moveByKey(arrangement, status.id, event.key);
		if (next === null) return;
		event.preventDefault(); // the arrows, Home and End are the card's while it has the focus, not the page's scroll
		if (next === arrangement || roomOrder.saving || cardDrag.activeId() !== null) return;
		pendingFocusRef.current = status.id;
		setArrangement(next);
		announceMoved(status, next);
	};
	// A card's arrows, for a click or a tap: the moves the arrow keys make, with
	// the same announcement. The focus is left where it is.
	const moveByArrow = (status: PersistentAgentStatus, which: "earlier" | "later"): void => {
		if (!arrangement || roomOrder.saving || cardDrag.activeId() !== null) return;
		const next = which === "earlier" ? arrangement.moveEarlier(status.id) : arrangement.moveLater(status.id);
		if (next === arrangement) return;
		setArrangement(next);
		announceMoved(status, next);
	};
	useLayoutEffect(() => {
		const pending = pendingFocusRef.current;
		if (!pending) return;
		pendingFocusRef.current = null;
		const slot = arrangeSlots(gridRef.current).find((element) => element.dataset.arrangeSlot === pending);
		slot?.focus({ preventScroll: true });
		slot?.scrollIntoView({ block: "nearest" }); // a card moved off screen (End) is brought into view
	}, [arrangement]);
	const statusById = new Map(persistentAgentStatuses.map((status) => [status.id, status]));
	// Dragging a card (slice 4). The gesture is home-room-drag.ts;
	// this screen feeds it the pointer events of the card's slot (the wrapper
	// around the card, whose own controls are inert while arranging) and the
	// slots' boxes at rest, and draws what it says: while a card is held the grid is
	// the arrangement as it would be after the drop (a moveTo preview, nothing
	// written), so the others step aside and the gap is where it lands; the
	// motion is use-room-arrange-motion.ts. The preview is drawn with the
	// slots' CSS order, never by moving them in the DOM: a moved node loses
	// the pointer capture (and the drag with it), and the focus. A drop ends
	// in ONE moveTo and the same announcement as a button move; focus stays
	// where it was. A finger or a pen picks a card up with a long press (the
	// timer is this screen's, the rule the module's); moving sooner scrolls
	// the page, and once a card is held the page does not scroll under the
	// finger (touchmove is refused while held, and the long press's menu is
	// refused while arranging). Near the top or bottom edge a held card
	// scrolls the page slowly (use-room-arrange-motion.ts). Escape while a card is
	// held puts it back and nothing else: its entry is enabled only while held,
	// so it sits above arrange mode's and leaves the stack with the drag. A
	// gesture the browser takes away (pointercancel, a lost capture) puts the
	// card back too, as does the card's room vanishing or arrange mode closing
	// under it (Escape, a save landing), for a
	// press not yet held as well, whose handle unmounts with its release still
	// to come; left in the module, the next session's first move would lift
	// the card pressed before. Another pointer changes nothing while one
	// holds a card: its release and its cancel are its own. A press while a save is in flight starts nothing, and a drop that
	// lands during one is refused, as a key is.
	const cardDragRef = useRef<CardDrag | null>(null);
	if (!cardDragRef.current) cardDragRef.current = createCardDrag();
	const cardDrag = cardDragRef.current;
	const [dragView, setDragView] = useState<CardDragView | null>(null);
	const dragging = dragView !== null;
	const gridRef = useRef<HTMLElement | null>(null);
	// The held card's box on screen at the press: it is drawn where the pointer carries it from there.
	const grabRef = useRef<{ id: string; box: Rect } | null>(null);
	const slotLayout = (heldId: string): SlotLayout => {
		const grid = gridRef.current;
		// In the order drawn: the preview's CSS order, the DOM's where none is set (a stable sort).
		const slotElements = arrangeSlots(grid).sort((a, b) => Number(a.style.order || 0) - Number(b.style.order || 0));
		const gridBox = grid?.getBoundingClientRect();
		return {
			slots: grid ? slotElements.map((element) => slotRestBox(grid, element, gridBox)) : [],
			held: slotElements.findIndex((element) => element.dataset.arrangeSlot === heldId),
		};
	};
	const pointOf = (event: React.PointerEvent): { x: number; y: number } => ({ x: event.clientX, y: event.clientY });
	const longPressRef = useRef<number | null>(null);
	const stopLongPress = (): void => { if (longPressRef.current !== null) window.clearTimeout(longPressRef.current); longPressRef.current = null; };
	useEffect(() => stopLongPress, []);
	// The pressing pointer and where it is, for the edge scroll.
	const pointerRef = useRef<{ id: number; x: number; y: number } | null>(null);
	const cancelDrag = (pointerId?: number): void => { cardDrag.cancel(pointerId); if (cardDrag.activeId() === null) stopLongPress(); setDragView(cardDrag.view()); };
	const cancelByPointer = (event: React.PointerEvent<HTMLDivElement>): void => cancelDrag(event.pointerId);
	const pressCard = (status: PersistentAgentStatus, event: React.PointerEvent<HTMLDivElement>): void => {
		if (!arrangement || roomOrder.saving) return;
		if (!cardDrag.press(status.id, pointOf(event), event.pointerType, event.button, event.pointerId)) return;
		event.currentTarget.setPointerCapture(event.pointerId);
		pointerRef.current = { id: event.pointerId, ...pointOf(event) };
		const box = event.currentTarget.getBoundingClientRect();
		grabRef.current = { id: status.id, box: { left: box.left, top: box.top, width: box.width, height: box.height } };
		if (event.pointerType === "mouse") return;
		const pointerId = event.pointerId;
		stopLongPress();
		longPressRef.current = window.setTimeout(() => { longPressRef.current = null; const held = cardDrag.hold(pointerId, slotLayout); if (held) setDragView(held); }, ROOM_LONG_PRESS_MS);
	};
	const carryCard = (event: React.PointerEvent<HTMLDivElement>): void => {
		if (event.pointerId === pointerRef.current?.id) pointerRef.current = { id: event.pointerId, ...pointOf(event) };
		setDragView(cardDrag.move(pointOf(event), event.pointerId, slotLayout));
		if (cardDrag.activeId() === null) stopLongPress(); // a finger that moved before the long press: the page scrolls
	};
	const dropCard = (event: React.PointerEvent<HTMLDivElement>): void => {
		// The drop is read first: releasing the capture may end the gesture (lostpointercapture) before a release read after it could land.
		const landed = cardDrag.release(pointOf(event), event.pointerId, slotLayout);
		if (cardDrag.activeId() === null) stopLongPress();
		setDragView(cardDrag.view()); // null once the gesture ended; still the held card when another pointer went up
		try { event.currentTarget.releasePointerCapture(event.pointerId); } catch {}
		if (!landed || !arrangement || roomOrder.saving) return;
		const status = statusById.get(landed.id);
		const next = arrangement.moveTo(landed.id, landed.position);
		if (!status || next === arrangement) return;
		setArrangement(next);
		announceMoved(status, next);
	};
	useEscapeKey(cancelDrag, dragging);
	useEffect(() => {
		const active = cardDrag.activeId(); // pressed or held: a press under the threshold is a gesture too
		if (active !== null && (!arrangement || arrangement.positionOf(active) === null)) cancelDrag();
	}, [arrangement, dragView]);
	useEffect(() => {
		if (!dragging) return;
		const onScroll = (): void => { setDragView(cardDrag.scrolled(slotLayout)); };
		// Registered by hand: React's touchmove is passive and could not refuse the page's scroll.
		const onTouchMove = (event: TouchEvent): void => { if (event.cancelable) event.preventDefault(); };
		document.addEventListener("scroll", onScroll, { capture: true, passive: true });
		document.addEventListener("touchmove", onTouchMove, { passive: false });
		return () => {
			document.removeEventListener("scroll", onScroll, { capture: true });
			document.removeEventListener("touchmove", onTouchMove);
		};
	}, [dragging]);
	useArrangeEdgeScroll(gridRef, dragging, pointerRef);
	const arrangedStatuses = arrangement ? arrangement.ids().map((id) => statusById.get(id)).filter((status): status is PersistentAgentStatus => status !== undefined) : null;
	// While a card is held, the arrangement after its drop, drawn by each slot's CSS order. The orders are
	// negative so the "New room" card (order 0) stays last.
	const preview = arrangement && dragView ? arrangement.moveTo(dragView.id, dragView.position) : null;
	const previewOrder = (id: string): number | undefined => (preview ? (preview.positionOf(id) ?? 0) - 1 - preview.count() : undefined);
	const grab = grabRef.current;
	useRoomArrangeMotion(gridRef, arranging, dragView && grab?.id === dragView.id ? { id: dragView.id, grab: grab.box, dx: dragView.dx, dy: dragView.dy } : null);
	const displayNameCounts = roomStatuses.reduce((counts, status) => {
		const key = shownRoomName(status.displayName).toLocaleLowerCase();
		if (!key) return counts;
		counts.set(key, (counts.get(key) ?? 0) + 1);
		return counts;
	}, new Map<string, number>());
	const hasDuplicateDisplayName = (status: PersistentAgentStatus): boolean => {
		const key = shownRoomName(status.displayName).toLocaleLowerCase();
		return key ? (displayNameCounts.get(key) ?? 0) > 1 : false;
	};
	const aiReadiness = homeAiProfileStatus(modelStatus, aiProfileSelection);
	// Without a room the page leads with what comes next: connecting an AI while
	// nothing can answer, then the first room once it could talk. Null once rooms
	// exist, and before the rooms and the models are read, so no line shows that
	// turns out wrong a moment later.
	const firstStep = roomStatuses.length > 0 || !roomsKnown ? null : aiReadiness === "no-model" || aiReadiness === "default-unavailable" ? "connect" : aiReadiness === "ready" ? "create" : null;
	// An AI is connected, but not the one new rooms would answer with.
	const chooseAi = aiReadiness === "default-unavailable" && !sharedServer;
	// Where AI setup is read-only, All rooms says who connects one: a paired device
	// is offered a look at it, and a shared server's member is sent to the
	// admin, with nothing to press.
	const aiSetupRole = sharedServerRole(remoteClientContext);
	const aiSetupReadOnly = aiSetupLocked(remoteClientContext);
	const connectLine = aiSetupRole ? noModelSentence(aiSetupRole) : aiSetupReadOnly ? "Connect one on the computer this app runs on, in Settings, AI models." : "Use a subscription you already pay for, an API key, your company's gateway, or a model running on this computer.";
	const readOnly = remoteClientContext.remote && remoteClientContext.capability === "read-only";
	const { listed, draggedId, moves } = useRoomDrag(yourRooms, !arranging && !!roomOrder.order && !roomOrder.saving && !sharedServer && !readOnly && yourRooms.length > 1, onChooseRoomOrder);
	const { view, ticked } = useHomeView(), phoneApp = usePhoneApp();
	const page = useRef<HTMLDivElement>(null);
	useKeptScroll(page, "rooms");
	const few = roomStatuses.length <= FEW_ROOMS;
	const itemsOf = (roomId: string) => view ? view.open.find((room) => room.roomId === roomId)?.items ?? [] : undefined;
	const cardOf = (status: PersistentAgentStatus, arrangeArrows?: RoomRowProps["arrangeArrows"]) => <RoomRow key={status.id} noAiAbove={aiReadiness === "no-model"} status={status} items={itemsOf(status.id)} ticked={ticked} arranging={arranging} duplicateDisplayName={hasDuplicateDisplayName(status)} backgroundReady={backgroundReadyRooms?.has(status.id) ?? false} purging={purgingRooms?.has(status.id) ?? false} onOpen={onOpenRoom} onMaintain={onMaintainPersistentAgent} onOpenSettings={() => openRoomSettings(status)} arrangeArrows={arrangeArrows} />;

	return (
		<div ref={markRef} className="landing-shell with-product-sidebar">
			{sidebar}
			<div role="main" ref={page} className={`landing home-page${firstStep ? " is-first" : ""}`}>
			<section className="landing-hero">
				<div className={`page-head landing-hero-head${arranging ? " is-arranging" : ""}`}>
					<div>
						<h1 className={firstStep || roomsShow ? undefined : "is-late"}>{firstStep === "create" && firstRun ? (firstJobAsked ? "What should we do first?" : "You're in") : firstStep ? "Welcome to exxperts" : "All rooms"}</h1>
						{firstStep === "create" && !firstRun && <><p>A room is for one project or topic. It remembers what you tell it.</p><button type="button" className="rs-btn rs-btn-primary home-first-room" onClick={onNewRoom}>Create your first room</button></>}
					</div>
					<div className="page-head-actions landing-hero-actions">
						{drawnOrder && !sharedServer && (arranging || roomStatuses.length >= ROOM_SORT_MIN_ROOMS) && (
							<RoomSortControl order={drawnOrder} saving={roomOrder.saving || !roomOrder.order} failedSave={roomOrderFailedSave} onChoose={chooseMode} onArrange={startArranging} arranging={arrangement ? { onDone: () => void finishArranging(), doneFailed } : null} />
						)}
						<div className="room-arrange-live" role="status" aria-live="polite">{announcement}</div>
						{/* The phone app has no list of rooms with its + beside this page, and the doorway for a new room stands after the last one. */}
						{phoneApp && roomStatuses.length > 0 && !arranging && <button type="button" className="rs-btn rs-btn-icon rs-btn-quiet phone-new-room" aria-label="New room" title="New room" onClick={onNewRoom}><PlusIcon size={18} /></button>}
					</div>
				</div>
				{/* One place for both steps: it stays mounted as connecting turns into the first room. */}
				{firstStep && firstRun}
				{!roomsKnown && roomStatuses.length === 0 && <UnreadLine late line="Your rooms can't be shown right now." onAgain={() => onRefreshPersistentAgent()} />}
				{firstStep === "connect" && !firstRun && (
					<div className="home-connect-card">
						<h2>{chooseAi ? "Choose the AI for your rooms" : connectCardHeading(aiSetupRole)}</h2>
						{aiSetupRole !== "member" && <button type="button" className={`rs-btn${aiSetupReadOnly ? "" : " rs-btn-primary"}`} onClick={() => onOpenSettings("ai-setup")}>{aiSetupReadOnly || chooseAi ? "See AI models" : "Connect AI"}</button>}
						<p>{chooseAi ? "The one chosen now can't answer." : connectLine}</p>
					</div>
				)}
				{roomStatuses.length > 0 && aiReadiness === "no-model" && (
					<NoAiNotice moved={claudeMoved} connect={aiSetupReadOnly ? "See AI models" : "Connect AI"} onConnect={() => onOpenSettings("ai-setup")} />
				)}
				{closedNotice}
				<PageNotices error={persistentResumeError} status={homeStatusLine} />
				<LanguageOffer />
			</section>
			{roomsShow && !arranging && <PartBoundary what="Your reminders" drawnFrom={persistentAgentStatuses}><RemindersOnTop otherwise={phoneApp && !roomStatuses.some((status) => status.waitsForYou) && <PhoneWelcome />} /></PartBoundary>}
			<section ref={gridRef} className={`room-rows${arranging ? " is-arranging" : ""}`} aria-label="Rooms">
				{!arrangedStatuses && listed.map((status) => <div key={status.id} className={`room-card-drag${draggedId === status.id ? " is-dragged" : ""}`} {...moves(status.id)}>{cardOf(status)}</div>)}
				{arrangedStatuses?.map((status, index, list) => {
					const held = dragView?.id === status.id;
					return (
						<div
							className={`room-arrange-slot${held ? " is-dragging" : ""}`}
							key={status.id}
							data-arrange-slot={status.id}
							style={{ order: previewOrder(status.id) }}
							tabIndex={0}
							role="group"
							aria-roledescription="movable room"
							aria-label={t("{room}, position {position} of {count}", { room: arrangeName(status), position: index + 1, count: list.length })}
							aria-describedby={ROOM_ARRANGE_HINT_ID}
							onKeyDown={(event) => moveByKeyboard(status, event)}
							onPointerDown={(event) => pressCard(status, event)}
							onPointerMove={carryCard}
							onPointerUp={dropCard}
							onPointerCancel={cancelByPointer}
							onLostPointerCapture={cancelByPointer}
							onContextMenu={(event) => event.preventDefault()}
						>
							{cardOf(status, { onEarlier: index > 0 && !roomOrder.saving ? () => moveByArrow(status, "earlier") : null, onLater: index < list.length - 1 && !roomOrder.saving ? () => moveByArrow(status, "later") : null })}
						</div>
					);
				})}
				{roomsShow && !arranging && (
					<button type="button" className="home-new-room" onClick={onNewRoom}>
						<svg viewBox="0 0 100 100" aria-hidden="true"><path d="M18.500 98V21a19 19 0 0 1 19-19H64a19 19 0 0 1 19 19V98Z" strokeDasharray="5 5" /><path d="M50.500 40v22M39.500 51h22" /></svg>
						<span className="room-row-name">New room</span>
					</button>
				)}
			</section>
			{sharedWithMe.length > 0 && (
				<>
					<h2 className="landing-section-title">Shared with me</h2>
					<section className="room-rows" aria-label="Shared with me">{sharedWithMe.map((status) => cardOf(status))}</section>
				</>
			)}
			{few && roomsShow && !arranging && !readOnly && aiReadiness === "ready" && <RoomIdeas names={roomStatuses.map((status) => shownRoomName(status.displayName) ?? "")} onIdea={onRoomIdea} />}
			{!arranging && <ArchivedRoomsSection archived={archived} focus={archivedFocus} onFocused={onArchivedFocused} onRestored={onRefreshPersistentAgent} onPurging={onArchivedPurging} />}
			</div>
			{settingsRoom && (
				<RoomSettingsModal status={settingsRoom} mayDo={atComputer ? {} : knownRemoteClientContext()?.sharedServer ? undefined : "at-computer"} onClose={() => setSettingsRoomId(null)} onArchive={onArchiveRoom} onPurge={onPurgeRoom} onRefresh={onRefreshPersistentAgent} onMementoForget={() => onMementoForget(settingsRoom.id)} onOpenRoom={onOpenRoom} />
			)}
		</div>
	);
}

/** The person's archived rooms, read once for the Rooms page's section and the sidebar's Archived (useArchivedRooms). */
export interface ArchivedRooms {
	/** Null until a read has answered; a later failed read keeps the rows known. */
	rooms: ArchivedPersistentAgentSummary[] | null;
	loadFailed: boolean;
	/** Counts the reads started, and says whether the newest was a reconnect's or a notice's ask, which keeps what the section was saying. */
	asked: { count: number; keepsWords: boolean };
	retry: () => void;
	/** Takes a room off the rows at once (restored, deleted or left from the section). */
	drop: (id: PersistentAgentId) => void;
}

// The active-room count changing means a room was archived, restored, or
// created somewhere: read again so the section, the sidebar and the grid
// never disagree. A reconnect after an outage asks again too: a load that
// failed meanwhile would otherwise wait for Try again. So does a notice that
// this person's rooms changed.
/** `homeArrivals` counts arrivals at All rooms: each reads again (another window may have deleted one), keeping the rows in hand meanwhile. */
export function useArchivedRooms(activeRoomCount: number, serviceBack: number, roomsChanged: number, homeArrivals: number): ArchivedRooms {
	const [rooms, setRooms] = useState<ArchivedPersistentAgentSummary[] | null>(null);
	const [loadFailed, setLoadFailed] = useState(false);
	const [retryNonce, setRetryNonce] = useState(0);
	const [asked, setAsked] = useState({ count: 0, keepsWords: false });
	const serviceBackSeenRef = useRef(serviceBack);
	const roomsChangedSeenRef = useRef(roomsChanged);
	useEffect(() => {
		const keepsWords = serviceBackSeenRef.current !== serviceBack || roomsChangedSeenRef.current !== roomsChanged;
		serviceBackSeenRef.current = serviceBack;
		roomsChangedSeenRef.current = roomsChanged;
		setAsked((before) => ({ count: before.count + 1, keepsWords }));
		let cancelled = false;
		fetchArchivedPersistentRooms()
			.then((rows) => {
				if (cancelled) return;
				setRooms(rows);
				setLoadFailed(false);
			})
			.catch(() => { if (!cancelled) setLoadFailed(true); });
		return () => { cancelled = true; };
	}, [activeRoomCount, retryNonce, serviceBack, roomsChanged, homeArrivals]);
	return {
		rooms,
		loadFailed,
		asked,
		retry: () => setRetryNonce((n) => n + 1),
		drop: (id) => setRooms((rows) => (rows ?? []).filter((row) => row.id !== id)),
	};
}

// Archived rooms live below the grid, folded away: they left All rooms on purpose,
// so they only take up one line until asked. Hidden entirely when empty —
// but a FAILED load is not "empty": this section is the only way back to an
// archived room, so a fetch failure shows itself with a retry.
function ArchivedRoomsSection({ archived, focus, onFocused, onRestored, onPurging }: { archived: ArchivedRooms; focus: PersistentAgentId | null; onFocused?: () => void; onRestored: () => void; onPurging: (agentId: PersistentAgentId) => () => void }) {
	const { rooms, loadFailed } = archived;
	const lost = useNoConnection();
	const [open, setOpen] = useState(false);
	const [busy, setBusy] = useState<{ id: PersistentAgentId; action: "restore" | "leave" } | null>(null);
	const client = useRemoteClientContext();
	// The rooms picked to be deleted together; null while nobody is picking.
	const [picked, setPicked] = useState<ReadonlySet<PersistentAgentId> | null>(null);
	const [deleting, setDeleting] = useState<{ ids: readonly PersistentAgentId[]; at: number } | null>(null);
	useEscapeKey(() => setPicked(null), picked !== null && deleting === null);
	// The door that was pressed, with what can be done with its room under it.
	const [asked, setAsked] = useState<PersistentAgentId | null>(null), panel = useRef<HTMLDivElement>(null);
	const nothingElseOpen = open && !!archived.rooms?.some(({ id }) => id === asked) && busy === null && deleting === null;
	usePressElsewhere(panel, () => setAsked(null), nothingElseOpen);
	useEffect(() => { panel.current?.querySelector(".archived-room-actions")?.scrollIntoView({ block: "nearest" }); }, [asked]);
	useEscapeKey(() => { setAsked(null); panel.current?.querySelector<HTMLElement>('[aria-expanded="true"]')?.focus(); }, nothingElseOpen);
	const [error, setError] = useState<string | null>(null);
	const [note, setNote] = useState<string | null>(null);
	// Set by this section's own restore/delete right before they trigger a
	// refetch: their status note must survive that one refetch, while any
	// OTHER cause (a room archived elsewhere, a retry) clears stale notes.
	const keepNoteThroughRefetchRef = useRef(false);
	// The button that was pressed goes with its row: the keys stay in the section, on its first line, or on what it says once no row is left.
	const section = useRef<HTMLElement>(null);
	const stayHere = (): void => { requestAnimationFrame(() => { if (document.activeElement === document.body) section.current?.querySelector<HTMLElement>(".archived-rooms-summary, .archived-rooms-note")?.focus(); }); };

	// Each read started clears what the section was saying, unless the section's own restore or leave started it,
	// or a reconnect's or a notice's ask did: a restore's note or a failed restore is still true then.
	const askedSeenRef = useRef(archived.asked.count);
	useEffect(() => {
		if (askedSeenRef.current === archived.asked.count) return;
		askedSeenRef.current = archived.asked.count;
		if (keepNoteThroughRefetchRef.current) {
			keepNoteThroughRefetchRef.current = false;
		} else if (!archived.asked.keepsWords) {
			setNote(null);
			setError(null);
		}
	}, [archived.asked]);
	// The sidebar's archived row: the section opens at that room's row, which takes the focus once the section is drawn open.
	// The room waits in `focusing` until then: a frame's callback can come before that render on a busy computer.
	const [focusing, setFocusing] = useState<PersistentAgentId | null>(null);
	useEffect(() => {
		if (!focus || !rooms) return;
		setOpen(true);
		setFocusing(focus);
		onFocused?.();
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [focus, rooms]);
	useEffect(() => {
		if (!focusing || !open) return;
		setFocusing(null);
		const row = document.querySelector<HTMLElement>(`.archived-room-row[data-room-id="${CSS.escape(focusing)}"] > .archived-room-main`);
		row?.scrollIntoView({ block: "center" });
		row?.focus({ preventScroll: true });
	}, [focusing, open]);

	async function restoreRoom(room: ArchivedPersistentAgentSummary): Promise<void> {
		setBusy({ id: room.id, action: "restore" });
		setError(null);
		setNote(null);
		const name = shownRoomName(room.displayName) || room.id;
		try {
			const response = await restorePersistentRoom(room.id);
			archived.drop(room.id);
			const parts = [`${name} is back in Rooms.`];
			if (response.enabledSchedules > 0) parts.push(plural(response.enabledSchedules, "Its {n} scheduled task resumes at the usual time.|Its {n} scheduled tasks resume at the usual times."));
			if (response.missedOnceSchedules > 0) parts.push(plural(response.missedOnceSchedules, "{n} one-time task missed its time while archived and needs a new one.|{n} one-time tasks missed their time while archived and need a new one."));
			if (response.scheduleNotice) parts.push(said(response.scheduleNotice));
			setNote(parts.join(" "));
			keepNoteThroughRefetchRef.current = true;
			onRestored();
			stayHere();
		} catch (e) {
			setError((e as Error).message || "Failed to restore room.");
		} finally {
			setBusy(null);
		}
	}

	// A room someone else owns: you leave it, and it goes from your list; only its owner restores or deletes it.
	async function leaveRoom(room: ArchivedPersistentAgentSummary): Promise<void> {
		const name = whoseRoomLabel(shownRoomName(room.displayName) || room.id, room.sharing);
		const question = LEAVE_ROOM_WORDS.question(name);
		if (!(await confirmDialog({ cancelLabel: "Cancel", danger: true, title: said(question.title), body: said(question.body), confirmLabel: said(question.confirmLabel) }))) return;
		setBusy({ id: room.id, action: "leave" });
		setError(null);
		setNote(null);
		try {
			const answer = await leaveSharedRoom(room.id);
			if (answer !== null && "left" in answer) {
				archived.drop(room.id);
				setNote(said(LEAVE_ROOM_WORDS.left(name)));
				return;
			}
			// Not taken, or no answer: the list read again says whether the room is still yours to leave.
			keepNoteThroughRefetchRef.current = answer !== null;
			if (answer !== null) setError(answer.refused);
			archived.retry();
		} finally {
			setBusy(null);
		}
	}

	async function deleteForever(which: readonly ArchivedPersistentAgentSummary[]): Promise<void> {
		if (deleting) return;
		setError(null);
		setNote(null);
		setDeleting({ ids: which.map((room) => room.id), at: -1 });
		try {
			// An archived room has no card, badge or bound session for the App-level purge handler to clean up. Words the
			// page holds for it as it is sent go with it, so a new room that takes its name never gets them, and words left
			// in that new room before the answer comes stay.
			const done = await deleteArchivedRooms(which.map((room) => ({ id: room.id, name: shownRoomName(room.displayName) || room.id })), {
				onThisComputer: showsComputerOnlyControls(client),
				purging: onPurging,
				onDeleting: (at) => setDeleting((now) => now && { ...now, at }),
				onGone: archived.drop,
			});
			if (!done) return;
			setPicked(null);
			(done.failed ? setError : setNote)(done.words);
			stayHere();
		} finally {
			setDeleting(null);
		}
	}

	// A failed load with nothing cached must not read as "no archived rooms".
	if (loadFailed && (!rooms || rooms.length === 0)) {
		// The line above the page has said why.
		if (lost) return null;
		return (
			<section className="archived-rooms" aria-label="Archived rooms">
				<div className="archived-rooms-note" role="alert">
					Archived rooms could not be loaded.{" "}
					<button type="button" className="rs-btn rs-btn-quiet rs-btn-sm rs-quiet archived-rooms-retry" onClick={archived.retry}>Try again</button>
				</div>
			</section>
		);
	}
	// The note must survive the last row disappearing, so the section only
	// hides once the list is empty AND there is nothing left to say.
	if (!rooms || (rooms.length === 0 && !note && !error)) return null;

	// Deleting for good is for the computer itself, never for a phone; a room someone else owns is theirs to delete.
	const deletable = client.remote ? [] : rooms.filter((room) => !isSharedWithYou(room));
	const chosen = deletable.filter((room) => picked?.has(room.id));
	const pick = (id: PersistentAgentId): void => setPicked((now) => { const next = new Set(now); if (!next.delete(id)) next.add(id); return next; });
	// While the question stands the buttons stay as they are, so the keys go back to the one that asked it.
	const deletingNow = deleting !== null && deleting.at >= 0;

	const archivedDate = (archivedAt: number): string => `Archived ${fmtMemoryDay(archivedAt)}`;

	return (
		<section className="archived-rooms" ref={section} aria-label="Archived rooms">
			{rooms.length > 0 && (
				<div className="archived-rooms-head">
					<button type="button" className="archived-rooms-summary" aria-expanded={open} onClick={() => { setOpen((v) => !v); setPicked(null); }}>Archived <span>{rooms.length}</span><ChevronDownIcon size={12} /></button>
					{open && !picked && deletable.length > 1 && <button type="button" className="rs-btn rs-btn-quiet rs-btn-sm" disabled={deletingNow} onClick={() => { setPicked(new Set()); setNote(null); setError(null); }}>Select</button>}
				</div>
			)}
			{open && picked && (
				<div className="archived-rooms-picking" role="group" aria-label="Delete archived rooms">
					<label className="archived-room-pick">
						<input type="checkbox" autoFocus disabled={deletingNow} checked={chosen.length === deletable.length} ref={(box) => { if (box) box.indeterminate = chosen.length > 0 && chosen.length < deletable.length; }} onChange={() => setPicked(new Set(chosen.length === deletable.length ? [] : deletable.map((room) => room.id)))} />
						<span role="status">{deletingNow ? `Deleting ${deleting.at + 1} of ${deleting.ids.length}…` : chosen.length === 0 ? "All" : plural(chosen.length, "{n} selected|{n} selected")}</span>
					</label>
					<div className="archived-room-actions">
						<button type="button" className="rs-btn rs-btn-quiet" disabled={deletingNow} onClick={() => { setPicked(null); stayHere(); }}>Cancel</button>
						<button type="button" className="rs-btn rs-btn-danger rs-btn-danger-soft" disabled={deletingNow || chosen.length === 0} onClick={() => void deleteForever(chosen)}>Delete forever</button>
					</div>
				</div>
			)}
			{open && rooms.length > 0 && (
				<div className="archived-rooms-panel" ref={panel}>
					{rooms.map((room) => {
						const name = shownRoomName(room.displayName) || room.id, waits = busy?.id === room.id || deletingNow;
						const words = (
							<>
								<RoomDoor id={room.id} name={name} size={64} />
								<span className="archived-room-name">{whoseRoomLabel(name, room.sharing)}</span>
								<span className="archived-room-meta">{archivedDate(room.archivedAt)}</span>
							</>
						);
						return (
						<div key={room.id} className="archived-room-row" data-room-id={room.id} title={room.archivedReason}>
							{picked && deletable.includes(room) ? (
								<label className="archived-room-main"><input type="checkbox" checked={picked.has(room.id)} disabled={deletingNow} onChange={() => pick(room.id)} />{words}</label>
							) : <button type="button" className="archived-room-main" disabled={picked !== null} aria-expanded={asked === room.id} onClick={() => setAsked(asked === room.id ? null : room.id)}>{words}</button>}
							{asked !== room.id || picked ? null : isSharedWithYou(room) ? (
								<div className="archived-room-actions">
									<button type="button" className="rs-btn" disabled={waits} onClick={() => void leaveRoom(room)}>
										{busy?.id === room.id && busy.action === "leave" ? said(LEAVE_ROOM_WORDS.leaving) : said(LEAVE_ROOM_WORDS.leave)}
									</button>
								</div>
							) : (
							<div className="archived-room-actions">
								<button type="button" className="rs-btn rs-btn-quiet" disabled={waits} onClick={() => void restoreRoom(room)}>{busy?.id === room.id && busy.action === "restore" ? "Restoring…" : "Restore"}</button>
								{!client.remote && <button type="button" className="rs-btn rs-btn-quiet" disabled={waits} onClick={() => void deleteForever([room])}>
									{deletingNow && deleting.ids.includes(room.id) ? "Deleting…" : "Delete forever"}
								</button>}
							</div>
							)}
						</div>
						);
					})}
				</div>
			)}
			{note && <p className="archived-rooms-note" role="status" tabIndex={-1}>{note}</p>}
			{error && <div className="workspaces-error archived-rooms-note">{error}</div>}
		</section>
	);
}
