import { Fragment, memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ClipboardEvent, CSSProperties, HTMLAttributes, KeyboardEvent, MutableRefObject, ReactNode, Ref } from "react";
import { answersHere, keyboardAnswers } from "./Approval";
import { pasteMarkdownOf } from "./composer-paste-markdown";
import { BubbleEditor, ConsultThreadItem, Message, QueuedBubbles, TaskThreadItem, WaitingLine, type FailureLineActions, type MessageAttachmentAccess, type QueuedBubbleActions, type WaitingLineActions } from "./Message";
import { deletableMessages } from "../../../web-server/src/deletable-message";
import { DeleteHolder } from "./delete-messages";
import { boxIsNote, jumpWords, NO_NOTE, type BoxNote, type LineMessage, type QueuedBubble } from "../outgoing-messages";
import { MentionConsultPopover, MentionConsultPopoverBusy, type MentionSupport } from "./mention-consult-popover";
import type { NoteBoxWords, NoteSend } from "../room-additions";
import { newRequestId } from "./room-memory-entries";
import { SkillPickList } from "./skill-pick-list";
import { BACK_TO_ROOMS_LABEL } from "../back-to-rooms-label";
import { draftAfterSkillPick, filterSkillPicks, skillPickEntries, skillPickQuery, type SkillPickEntry } from "../skill-pick-list";
import { fetchSkills } from "../skills-api";
import { fetchPersistentRoomSkillSettings } from "../persistent-room-management-api";
import { escapeLayerOpen, useEscapeKey } from "./use-escape-key";
import { foldChoiceOf, TurnCard, WorkStretch } from "./work-card";
import { RunningAnswerSteps } from "./box-ask-rows";
import { askPanelChord, askPanelEscape, useBoxChord } from "./ask-panel";
import { isThoughtOpen } from "../thinking-text-store";
import { isWorkItem, workPieces } from "../work-look";
import { enterReachesQuestion, isTextField, setComposerEmpty } from "../question-keys";
import { SidebarDrawerBackdrop, usePhoneWidth } from "../sidebar-collapse";
import type { ApprovalPreviewData } from "../approval-preview";
import type { ChatItem, ContextHealthStatus, EarlierPart } from "../types";
import { AppErrorBoundary } from "./app-error-boundary";
import { ANOTHER_ROOM, askHint, askingWords, detectMentionQuery, detectPersonQuery, draftAfterPersonPick, draftAfterPick, draftStart, EVERYONE, filterMentionCandidates, filterMentionPeople, labelAtFirstSpace, laterMentionRoom, listedRoom, picksAfterEdit, picksAfterSent, picksInText, ROOM_GONE, TYPE_QUESTION, type MentionCandidateRoom, type MentionPerson } from "../mention-popover";
import { replyCopyTargets } from "../reply-copy";
import { EARLIER_STEPS_LATER_SENTENCE } from "../turn-running-words";
import { answerStopNote, isStopLine } from "../turn-failure-line";
import { keyOfId } from "../../../web-server/src/thread-items-by-id";
import { chordHeld } from "../platform";
import { fitBox, type FittedBox, keepDraftOutOfPage } from "../draft-textarea";
import { formatModelWithProvider } from "../model-names";
import { knownOnThisComputer, knownRemoteClientContext, mayBeOnSharedServer, useRemoteClientContext } from "../remote-client-context";
import { isRoomFromRoomLine, RoomFromRoomLine } from "./new-room-from-room";
import { rememberGone } from "../memory-surface-copy";
import { LearnedLine, type LearnedLines } from "./learned-line";
import { filesUnderAnswers } from "./made-files";
import { ForgottenNotesRow, type ForgottenRows } from "./forgotten-notes-row";
import { PERSISTENT_ROOM_FORGET_TOOL_NAME } from "../../../web-server/src/persistent-room-tool-policy";

export interface InRoomChatUsage {
	turns: number;
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
	cost: number;
	totalTokens: number;
	contextTokens?: number | null;
}

export interface InRoomChatShellViewProps {
	sidebar: ReactNode;
	/** Phone-only affordance (hidden by CSS above the breakpoint): the rail
	 *  is a drawer there, so the topbar carries a direct way home. */
	onHome?: () => void;
	withPreview?: boolean;
	activeDisplay: string;
	ownerSecondary?: string | null;
	busy: boolean;
	usage: InRoomChatUsage;
	contextHealth?: ContextHealthStatus | null;
	/** The model's canonical name, shown as given: a gateway's saved name can hold a dash. */
	currentModelLabel?: string | null;
	/** Provider behind that label. Tooltip only; the face stays the bare name. */
	currentModelProvider?: string | null;
	topbarActions?: ReactNode;
	composerRightActions?: ReactNode;
	/** The paperclip: inside the box, at the left on wider screens and beside Remember on the phone. */
	composerAttachSlot?: ReactNode;
	/** Remember (and on the phone the command mode before it): in the row under the box on wider screens, inside the box on the phone. */
	composerRememberSlot?: ReactNode;
	/** The model and effort control, drawn for where the layout puts it: the row under the box, or the phone's header. */
	composerModelSlot?: (placement: "row" | "header") => ReactNode;
	/** Files UI slice: staged-attachment chips above the composer textarea. */
	composerStagingSlot?: ReactNode;
	/** Files UI slice: staged attachments make an attachments-only send legal. */
	composerAllowEmptySend?: boolean;
	/** Image files pasted into the textarea are handed here to be staged. */
	composerOnPasteFiles?: (files: File[]) => void;
	connected: boolean;
	/** Room auto-reconnect: "reconnecting" while backoff attempts run, "failed" once capped. */
	reconnectState?: "idle" | "reconnecting" | "failed";
	/** Starts a fresh reconnect cycle immediately (the "Reconnect" affordance when failed). */
	onReconnect?: () => void;
	/** The room stopped because its model cannot run (a signed-out provider, a model no longer offered), not a lost connection: one notice with the ways on, and no Reconnect. */
	connectionStopped?: ConnectionStopped;
	items: ChatItem[];
	/** The chat's earlier messages, held apart from `items` and never saved: drawn above them, the next part asked for as the reader nears the top. */
	earlier?: { parts: EarlierPart[]; more: boolean; onLoad: () => void };
	/** The screen was cleared: shows the messages from before again, in place. */
	onEarlierMessages?: () => void;
	empty: boolean;
	messagesRef?: Ref<HTMLDivElement>;
	onSend: (text: string) => boolean;
	onStop?: () => void;
	/** While the room answers, Stop shows with an empty box; Send takes its place once text is typed. */
	stopVisible?: boolean;
	stopDisabled?: boolean;
	stopLabel?: string;
	/** Cmd/Ctrl+Enter with text: send now, stopping the answer at the words on screen. */
	onSendNow?: (text: string) => boolean;
	/** Cmd/Ctrl+Enter in an empty box: the first queued message goes now. */
	onSendQueuedNow?: () => boolean;
	/** While the room answers: why the box cannot queue this text (`asking`: to the room on its label, by id), or null; Send greys with it as its hover. */
	queueRefusal?: (text: string, asking: string | null) => string | null;
	/** Esc while the room answers, nothing else taking it: true when it stopped the answer. */
	onEscapeStop?: () => boolean;
	/** Messages the room has not taken, drawn as "Queued" bubbles under the answer. */
	queued?: ReadonlyArray<QueuedBubble>;
	/** A question to another room while it is asked, or ended without its answer, drawn last in the chat (AskedRoom). */
	askedSlot?: ReactNode;
	/** What changes as that question's answer grows or ends (its phase and length): the view follows it, not each draw. */
	askedSize?: string;
	queuedActions?: QueuedBubbleActions;
	/** The room can't take a message now (a model change settling, no connection): a held message's Send and Try again are grey, as Send is. */
	heldWaits?: boolean;
	/** No connection, or one the room has not caught up yet (its ready, and a running answer's replay): a held message's Remove is grey, as only the room lets it go. */
	heldStays?: boolean;
	/** The room's waiting line on a shared server, drawn under the answer and above the queued messages. */
	waitingLine?: ReadonlyArray<LineMessage>;
	waitingLineActions?: WaitingLineActions;
	/** Other people write in this room (a shared server): their new messages leave the reader where they are, and the jump button counts them. */
	othersWrite?: boolean;
	/** The newest message this page sent, or one of this person's that the line started: it brings the view down as a send does. */
	sentHere?: string | null;
	textareaRef?: Ref<HTMLTextAreaElement>;
	composerPlaceholder: string;
	sendUnavailable?: boolean;
	initialDraftValue?: string;
	/** The room on the box's label when the box is filled again (draftResetKey), by its id. */
	initialAsking?: string | null;
	draftResetKey?: string | number;
	/** Told the room on the box's label, by its id, or null, on each change. */
	onAskingChange?: (roomId: string | null) => void;
	/** A line above the box about what the person just tried (ComposerInput's `notice`). */
	composerNotice?: { key: number; words: string; mark?: string } | null;
	mention?: MentionSupport;
	onResolveApproval: (requestId: string, value: any, label: string) => void;
	onApprovalPreview?: (preview: ApprovalPreviewData) => void;
	previewSlot?: ReactNode;
	checkpointPreviewSlot?: ReactNode;
	globalOverlaySlot?: ReactNode;
	/**
	 * The room's transient notices (taste pass): floats directly above the
	 * composer, anchored to the composer COLUMN — a viewport-centred overlay
	 * drifts off it as soon as the viewer pane opens. Overlay, not in flow, so
	 * a toast never pushes the transcript the way the dock does.
	 */
	composerOverlaySlot?: ReactNode;
	// Optional hooks for the resizable right pane (e.g. approval preview).
	// All absent in fixtures, so default behaviour is unchanged.
	workbenchRef?: Ref<HTMLDivElement>;
	workbenchClassName?: string;
	workbenchStyle?: CSSProperties;
	/** What stands in the workbench's place while the person is on the way to another room (that room's frame). The
	 *  room stays drawn behind it, undisplayed, inert and taking no keys, so its leave reads its box as ever and a
	 *  refused leave shows it again. */
	covering?: ReactNode;
	beforeMessagesSlot?: ReactNode;
	emptySlot?: ReactNode;
	renderItem?: (item: ChatItem, index: number, items: ChatItem[]) => ReactNode;
	/** Consult MR-5: ids of transferred consult items still awaiting the next send. */
	pendingConsultIds?: ReadonlySet<string>;
	/** Visuals V6: opens a transferred task item's artifact in the right-pane viewer. */
	onOpenTaskArtifact?: (taskId: string, relativePath: string) => void;
	/** Taste pass: a message's attachment chip opens that file in the viewer, like its Files row. */
	attachmentAccess?: MessageAttachmentAccess;
	/** The first answer that came while the person was away (new-since.ts): "New" stands above it. */
	newFrom?: string | null;
	/** A note in the conversation and Send to team on each answer, where an edition gives them (room-additions.ts). */
	teamNotes?: TeamNotes;
	/** A learn's line with See and Undo (learned-line.tsx); without it the line is its words alone. */
	learnedLines?: LearnedLines;
	/** The row under an answer that took notes out of memory (forgotten-notes-row.tsx); without it there is none. */
	forgottenRows?: ForgottenRows;
	/** Notes waiting for the running answer's end, drawn under it by the note view until the server places them. */
	waitingNotes?: readonly ChatItem[];
	/** Notes from the box, where a shared room gives them (ComposerInput's `notes`), its mode when filled again, and each change of it. */
	composerNotes?: ComposerNotes;
	initialNote?: BoxNote;
	onNoteChange?: (note: BoxNote) => void;
	/** What the newest failure line's buttons do. */
	failureLineActions?: FailureLineActions;
	/** The answer a reconnect's replay drew in one paint: the blocks drawn then do not fade in. */
	answerDrawnAtOnceId?: string | null;
	/** Another window took the room: its running steps go on there. */
	stepsElsewhere?: boolean;
	/** The running answer shows from its newest message on: a line above that message says its earlier steps show once it is done. */
	earlierStepsLater?: boolean;
	/** A quiet line in the working dot's place while the room does something other than answer, such as shortening the conversation. */
	statusLine?: string | null;
	aboveComposerSlot?: ReactNode;
	/** Editing the newest message: where the pencil shows, what is being edited, and what is dimmed. */
	edit?: LastMessageEdit;
}

/**
 * Editing the newest message the person sent, in its bubble. From Edit until
 * the server takes the edit, the message's turn is dimmed: its answer while
 * the bubble is edited, all of it once the edit is sent.
 */
export interface LastMessageEdit {
	/** The bubble that shows the pencil, when one may be edited. */
	editableId: string | null;
	/** The bubble that says how to correct it where the pencil would be: in a room shared with anyone else. */
	hintId: string | null;
	/** The bubble being edited, with the text it shows. */
	editing: { id: string; text: string } | null;
	/** The bubble whose edit was sent and is not yet taken. */
	sentId: string | null;
	onEdit: (id: string) => void;
	onCancel: () => void;
	onSend: (text: string) => void;
}

/**
 * Following the answer is decided by the reader's gestures, not by position
 * math (the tail of a trackpad gesture used to count as a move down, and a
 * near-bottom threshold then pulled the reader back). A gesture up (wheel,
 * touch, PageUp/ArrowUp/Home, a scrollbar drag) stops following at once,
 * wherever the view is; a wheel up only where the chat overflows, so a
 * wheel on a short chat does not leave the answer growing out of sight.
 * Following resumes when the reader reaches the true bottom themselves
 * (within this distance) or clicks the pill; or when a scroll down driven by
 * a downward wheel, finger or key, or by the scroll bar (a scroll with no
 * wheel or finger behind it), lands within FOLLOW_CATCH_BOTTOM_PX of a
 * bottom that keeps moving away, with no gesture up in the last
 * UP_GESTURE_QUIET_MS (that rules out a gesture's tail). After Send the
 * message glides to the top of the view and the view stays there while the
 * answer grows below it: only the reader's own scroll to the end, or the
 * pill, starts following.
 */
const FOLLOW_RESUME_BOTTOM_PX = 2;
const FOLLOW_CATCH_BOTTOM_PX = 24;
const UP_GESTURE_QUIET_MS = 300;
/** A scroll this soon after a wheel or touch event belongs to that gesture. */
const GESTURE_SCROLL_WINDOW_MS = 100;
/** A scroll this soon after the app wrote scrollTop is the app's own. */
const PROGRAMMATIC_SCROLL_WINDOW_MS = 50;
/**
 * A smooth programmatic scroll is the page's own until it lands on its
 * target; this caps one that never lands. A long glide runs well past half a
 * second, and its last steps reach the bottom: read as the reader's, they
 * would start following.
 */
const SMOOTH_SCROLL_MAX_MS = 2000;
/** A dropped socket this short is a blink, not news: the banner waits this long. */
const CONNECTION_BANNER_DELAY_MS = 800;

/** Why the room stopped when the connection is fine but its model cannot run, and the ways on. */
export interface ConnectionStopped {
	line: string;
	/** Settings, AI setup, at the provider's row; absent when signing in cannot help. */
	onSignIn?: () => void;
	/** That button's words: "Sign in", or "Add key" for a key provider. */
	signInLabel?: string;
	/** This room's Room settings, Model. */
	onChooseModel?: () => void;
	/** That button's words, when not "Choose another model". */
	chooseModelLabel?: string;
	/** A conversation the room closed (the save that filled it): Home, or Memorize. */
	onReturnHome?: () => void;
	onMemorize?: () => void;
	/** A window the room moved on from: join the room's conversation. */
	onReload?: () => void;
	/** A window another took the room from: take it back here. */
	onOpenHere?: () => void;
	/** The room still writes an answer this window cannot follow: it opens again by itself once the answer lands. */
	answering?: true;
	/** The room stopped on its key or sign-in: the notice carries the failure lines' mark. */
	failed?: true;
}

/** Whether the stopped notice shows: with the connection up, or once reconnecting gave up. */
export function stoppedNoticeShows(stopped: ConnectionStopped | undefined, connected: boolean, reconnectState: "idle" | "reconnecting" | "failed"): boolean {
	return Boolean(stopped) && (connected || reconnectState === "failed");
}

function bottomDistance(el: HTMLElement): number {
	return el.scrollHeight - el.scrollTop - el.clientHeight;
}

/**
 * The newest thing the reader could read: the last row of the last turn
 * (the thinking row aside), measured at its message body when it has one so
 * the time row under a message never counts. For a fresh send with no answer
 * yet that is the user's own bubble; while an answer streams it is the
 * growing reply. Empty reserved space below it is never content.
 */
function newestContent(el: HTMLElement): Element | null {
	const turns = el.querySelectorAll(":scope > .transcript-turn");
	const scope = turns.length > 0 ? turns[turns.length - 1] : el;
	let row = scope.lastElementChild;
	while (row && row.classList.contains("thinking-row")) row = row.previousElementSibling;
	if (!row) return null;
	const bodies = row.querySelectorAll(".bubble");
	return bodies.length > 0 ? bodies[bodies.length - 1] : row;
}

/**
 * The pill shows while not following once the newest content has gone past
 * the box's visible bottom edge; one rect pair per call. The pill's fade only
 * exists while the pill does, so a line still above the edge is fully
 * readable; the half pixel only absorbs subpixel rounding.
 */
function shouldShowJumpToLatest(el: HTMLElement, empty: boolean): boolean {
	if (empty) return false;
	const newest = newestContent(el);
	if (!newest) return false;
	return newest.getBoundingClientRect().bottom - el.getBoundingClientRect().bottom > 0.5;
}

function prefersReducedMotion(): boolean {
	return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function assignRef<T>(ref: Ref<T> | undefined, value: T | null): void {
	if (!ref) return;
	if (typeof ref === "function") {
		ref(value);
		return;
	}
	(ref as MutableRefObject<T | null>).current = value;
}

function fmtCost(n: number): string {
	if (n === 0) return "$0";
	if (n < 0.01) return "<$0.01";
	return "$" + n.toFixed(2);
}

function fmtContextTok(n: number): string {
	if (n < 1000) return String(n);
	if (n < 10_000) return `${(n / 1000).toFixed(1)}K`;
	if (n < 1_000_000) return `${Math.round(n / 1000)}K`;
	return `${(n / 1_000_000).toFixed(1)}M`;
}

function fmtExact(n: number): string {
	return new Intl.NumberFormat("en-US").format(Math.round(n));
}

/**
 * The context meter's ring: filled as far as the conversation has come
 * towards the recommended context, in the zone's colour; empty when the
 * reading is unknown, offline, or not in yet.
 */
function ContextRing({ percent }: { percent: number | null }) {
	const radius = 5;
	const circumference = 2 * Math.PI * radius;
	const filled = percent == null ? 0 : Math.min(100, Math.max(0, percent)) / 100;
	return (
		<svg className="context-ring" width={14} height={14} viewBox="0 0 14 14" aria-hidden="true" focusable="false">
			<circle className="context-ring-track" cx="7" cy="7" r={radius} fill="none" strokeWidth={2} />
			{filled > 0 && <circle className="context-ring-fill" cx="7" cy="7" r={radius} fill="none" strokeWidth={2} strokeLinecap="round" strokeDasharray={`${(filled * circumference).toFixed(2)} ${circumference.toFixed(2)}`} transform="rotate(-90 7 7)" />}
		</svg>
	);
}

function ContextPill({
	status,
	usage,
	currentModelLabel,
	currentModelProvider,
	connected,
	reconnectState = "idle",
	stopped,
}: {
	status: ContextHealthStatus;
	usage: InRoomChatUsage;
	currentModelLabel?: string | null;
	currentModelProvider?: string | null;
	connected: boolean;
	reconnectState?: "idle" | "reconnecting" | "failed";
	/** Not offline: the notice above the composer says why the room stopped, or that it still answers. */
	stopped?: "paused" | "answering";
}) {
	const [open, setOpen] = useState(false);
	const anchorRef = useRef<HTMLDivElement | null>(null);
	const popoverId = useId();
	const known = status.tokens != null && status.checkpointPercent != null;
	const offline = !connected && !stopped;
	const reconnecting = offline && reconnectState === "reconnecting";
	// Its dot is red whenever the room is down, reconnecting too; the line in the working dot's place says the words.
	const zone = offline ? "offline" : status.zone ?? "unknown";
	// While it reconnects, the line in the working dot's place says so.
	const shownPercent = known && !(offline && !reconnecting) ? Math.round(status.checkpointPercent!) : null;
	// Only a shared server's rooms have the meter, and they keep trying until
	// stopped on purpose: nothing there is the person's to restart.
	const title = offline ? "This room lost its connection. It keeps trying by itself." : "Context and model details";

	useEscapeKey(() => setOpen(false), open);


	useEffect(() => {
		if (!open) return;
		function onPointerDown(event: MouseEvent) {
			const anchor = anchorRef.current;
			if (anchor && event.target instanceof Node && !anchor.contains(event.target)) {
				setOpen(false);
			}
		}
		document.addEventListener("mousedown", onPointerDown);
		return () => document.removeEventListener("mousedown", onPointerDown);
	}, [open]);

	return (
		<div className="composer-context-anchor" ref={anchorRef}>
			<button
				type="button"
				className={`composer-context-pill ${zone}`}
				title={title}
				aria-label={offline && !reconnecting ? "Offline" : shownPercent !== null ? `${shownPercent}% of recommended context` : "Context: appears after the next response"}
				aria-expanded={open}
				aria-haspopup="dialog"
				aria-controls={open ? popoverId : undefined}
				onClick={() => setOpen((v) => !v)}
			>
				<ContextRing percent={shownPercent} />
				<span className="composer-context-pill-label">
					{/* The number alone; the panel's first line says what it is of. An
					    unknown reading (after a summary) is a dash until the next answer. */}
					{offline && !reconnecting ? "Offline" : shownPercent !== null ? `${shownPercent}%` : "\u2013"}
				</span>
			</button>
			{open && (
				<div className="composer-context-popover" id={popoverId} role="dialog" aria-label="Context and model details">
					{known && <p className="composer-context-popover-lead">{`${Math.round(status.checkpointPercent!)}% of recommended context`}</p>}
					{currentModelLabel && (
						<div className="composer-context-popover-row" title={`current chat model: ${formatModelWithProvider(currentModelLabel ?? "", currentModelProvider)}`}>
							<span>model</span>
							<strong>{currentModelLabel}</strong>
						</div>
					)}
					{known && (
						<div className="composer-context-popover-row">
							<span>context</span>
							<strong>{fmtExact(status.tokens!)} tokens</strong>
						</div>
					)}
					{!known && (
						<div className="composer-context-popover-row">
							<span>context</span>
							<strong>appears after the next response</strong>
						</div>
					)}
					<div className="composer-context-popover-row">
						<span>recommended</span>
						<strong>{fmtContextTok(status.checkpointTokens)}</strong>
					</div>
					{status.contextWindow && (
						<div className="composer-context-popover-row">
							<span>window</span>
							<strong>{fmtContextTok(status.contextWindow)}</strong>
						</div>
					)}
					<div className="composer-context-popover-row">
						<span>turns</span>
						<strong>{usage.turns}</strong>
					</div>
					<div className="composer-context-popover-row">
						<span>cost</span>
						<strong>{fmtCost(usage.cost)}</strong>
					</div>
					<div className="composer-context-popover-row">
						<span>connection</span>
						<strong>{connected ? "Online" : stopped === "answering" ? "Answering" : stopped ? "Paused" : reconnecting ? "Reconnecting…" : "Offline"}</strong>
					</div>
					<p className="composer-context-popover-note">
						{zone === "red"
							? "Recommended context size reached. Consider using Remember soon. Nothing happens automatically."
							: zone === "yellow"
								? "Approaching the recommended context size."
								: "Models lose sharpness as context grows. Use Remember before you reach the recommendation to keep answers sharp."}
					</p>
				</div>
			)}
		</div>
	);
}

/**
 * Losing the server is said above the composer, not only in its footer: a
 * banner while the room reconnects, and a Reconnect button once the automatic
 * attempts have given up, so a dead room always leaves the user a way back.
 * Typed text stays in the composer; Send waits for the connection.
 */
function ConnectionBanner({ connected, reconnectState, onReconnect, stopped }: { connected: boolean; reconnectState: "idle" | "reconnecting" | "failed"; onReconnect?: () => void; stopped?: ConnectionStopped }) {
	const lost = !connected && reconnectState !== "idle";
	const [shown, setShown] = useState(false);
	useEffect(() => {
		if (!lost) {
			setShown(false);
			return;
		}
		const timer = window.setTimeout(() => setShown(true), CONNECTION_BANNER_DELAY_MS);
		return () => window.clearTimeout(timer);
	}, [lost]);
	// Stopped on its model (the socket refused, or a turn failed on the sign-in
	// with the socket up): Reconnect cannot help, so the notice offers the two
	// ways on, and the room carries on once one of them is taken.
	// It takes the workspace nudge's panel, in the same place, so the two
	// read as one family and stack cleanly.
	if (stopped && stoppedNoticeShows(stopped, connected, reconnectState)) {
		// Someone who can only chat may get the line alone, with no way on of their own: then no empty row of buttons under it.
		const anyWay = !!(stopped.onChooseModel || stopped.onSignIn || stopped.onReturnHome || stopped.onMemorize || stopped.onReload || stopped.onOpenHere);
		return (
			<div className="room-workspace-nudge room-model-notice" role="status">
				<span className={`room-workspace-nudge-text${stopped.failed ? " with-failure-mark" : ""}`}>
					{stopped.failed && <span className="failure-mark" aria-hidden="true" />}
					{stopped.failed ? <span>{stopped.line}</span> : stopped.line}
				</span>
				{anyWay && <div className="room-workspace-nudge-actions">
					{stopped.onChooseModel && <button type="button" className="rs-btn rs-btn-sm" onClick={stopped.onChooseModel}>{stopped.chooseModelLabel ?? "Choose another model"}</button>}
					{stopped.onSignIn && <button type="button" className="rs-btn rs-btn-primary rs-btn-sm" onClick={stopped.onSignIn}>{stopped.signInLabel ?? "Sign in"}</button>}
					{stopped.onReturnHome && <button type="button" className="rs-btn rs-btn-sm" onClick={stopped.onReturnHome}>{BACK_TO_ROOMS_LABEL}</button>}
					{stopped.onMemorize && <button type="button" className="rs-btn rs-btn-primary rs-btn-sm" onClick={stopped.onMemorize}>Memorize</button>}
					{stopped.onReload && <button type="button" className="rs-btn rs-btn-primary rs-btn-sm" onClick={stopped.onReload}>Reload</button>}
					{stopped.onOpenHere && <button type="button" className="rs-btn rs-btn-primary rs-btn-sm" onClick={stopped.onOpenHere}>Open here</button>}
				</div>}
			</div>
		);
	}
	// While it reconnects, the line in the working dot's place says so.
	if (!lost || !shown || reconnectState !== "failed") return null;
	return (
		<div className="connection-banner" role="status">
			<span>Connection lost.</span>
			{onReconnect && <button type="button" className="rs-btn rs-btn-sm connection-banner-action" onClick={onReconnect}>Reconnect</button>}
		</div>
	);
}

/** How a conversation draws its notes, and the Send to team button beside each answer's Copy; pass a stable object. */
export type TeamNotes = { readonly view?: (item: Extract<ChatItem, { kind: "system" }>) => ReactNode; readonly sendToTeam?: { readonly label: string; readonly onSend: (answerId: string) => void } };

interface TranscriptItemsProps {
	newFrom?: string | null;
	items: ChatItem[];
	empty: boolean;
	emptySlot?: ReactNode;
	renderItem?: (item: ChatItem, index: number, items: ChatItem[]) => ReactNode;
	onResolveApproval: (requestId: string, value: any, label: string) => void;
	onApprovalPreview?: (preview: ApprovalPreviewData) => void;
	/** Consult MR-5: ids of transferred consult items still awaiting the next send. */
	pendingConsultIds?: ReadonlySet<string>;
	/** Visuals V6: opens a transferred task item's artifact in the right-pane viewer. */
	onOpenTaskArtifact?: (taskId: string, relativePath: string) => void;
	/** Taste pass: a message's attachment chip opens that file in the viewer, like its Files row. */
	attachmentAccess?: MessageAttachmentAccess;
	/** A note in the conversation and Send to team on each answer, where an edition gives them (room-additions.ts). */
	teamNotes?: TeamNotes;
	/** A learn's line with See and Undo (learned-line.tsx); without it the line is its words alone. */
	learnedLines?: LearnedLines;
	/** The row under an answer that took notes out of memory (forgotten-notes-row.tsx); without it there is none. */
	forgottenRows?: ForgottenRows;
	showThinkingIndicator: boolean;
	/** Turn in flight: the last reply's copy button waits for it to end. */
	busy: boolean;
	/** The user message whose turn holds the answer space (see groupIntoTurns). */
	reservedTurnId: string | null;
	failureLineActions?: FailureLineActions;
	/** The answer a reconnect's replay drew in one paint: the blocks drawn then do not fade in. */
	answerDrawnAtOnceId?: string | null;
	/** A quiet line in the working dot's place, such as "Reconnecting…". */
	turnStatusLine?: string | null;
	/** Another window took the room: its running steps go on there. */
	stepsElsewhere?: boolean;
	/** The running answer shows from its newest message on (InRoomChat's `earlierStepsLater`). */
	earlierStepsLater?: boolean;
	/** The "Queued" bubbles, under everything else in the last turn. */
	queuedSlot?: ReactNode;
	/** A closed part drawn above the conversation: the conversation follows everything in it, so no line in it is the newest. */
	earlierPart?: boolean;
	edit?: LastMessageEdit;
	/** The messages a delete takes on its own, judged over the whole chat in order, every part drawn above included. */
	deletable: ReadonlySet<ChatItem>;
}

/**
 * The transcript: each run of thinking, steps and questions is one stretch,
 * drawn as one work card that folds when something comes after it, or as
 * its thinking rows when it only thought. A finished turn with several cards
 * folds its work into one card above its answer. The reply
 * copy buttons are decided over the raw array (reply-copy.ts).
 */
/**
 * A stop told once: the answers a room's line below names someone else as the stopper of, before the next message (the
 * line tells it, so the answer draws no mark), and this person's own stop lines whose answer already shows its mark.
 */
function stopsToldOnce(items: readonly ChatItem[]): { toldBelow: ReadonlySet<string>; markedAbove: ReadonlySet<string> } {
	const toldBelow = new Set<string>();
	const markedAbove = new Set<string>();
	let answer: { id: string; marked: boolean } | null = null;
	for (const item of items) {
		if (item.kind === "user") answer = null;
		else if (item.kind === "assistant") answer = { id: item.id, marked: answerStopNote(item.text).stopLine !== null };
		else if (item.kind === "system" && isStopLine(item.text)) answer = { id: item.id, marked: true };
		else if (item.kind === "system" && item.stopTold && answer) toldBelow.add(answer.id);
		else if (item.kind === "system" && item.stopMine && answer?.marked) markedAbove.add(item.id);
	}
	return { toldBelow, markedAbove };
}

/** The keyed turns whose answer showed words: another person's failed turn keeps a plain mark only under words that showed. */
function turnsWithWords(items: readonly ChatItem[]): ReadonlySet<string> {
	const keys = new Set<string>();
	for (const item of items) {
		const key = item.kind === "assistant" && item.text.trim() ? keyOfId(item.id) : undefined;
		if (key) keys.add(key);
	}
	return keys;
}

function renderTranscript(
	items: ChatItem[],
	busy: boolean,
	onResolveApproval: TranscriptItemsProps["onResolveApproval"],
	onApprovalPreview: TranscriptItemsProps["onApprovalPreview"],
	pendingConsultIds: TranscriptItemsProps["pendingConsultIds"],
	onOpenTaskArtifact: TranscriptItemsProps["onOpenTaskArtifact"],
	attachmentAccess: TranscriptItemsProps["attachmentAccess"],
	failureLineActions: TranscriptItemsProps["failureLineActions"],
	answerDrawnAtOnceId: string | null,
	stepsElsewhere: boolean,
	edit: LastMessageEdit | undefined,
	messagesWaitBelow: boolean,
	teamNotes: TeamNotes | undefined,
	earlierStepsLater: boolean,
	earlierPart: boolean,
	deletable: ReadonlySet<ChatItem>,
	learnedLines?: LearnedLines,
	forgottenRows?: ForgottenRows,
): IndexedNode[] {
	const copyTargets = replyCopyTargets(items, busy);
	const madeFiles = filesUnderAnswers(items, copyTargets);
	// The conversation's last items: the last answer or message and the lines after it. Everything above them has
	// something after it, and with queued or held messages under the transcript, so do they.
	let lastFrom = items.length - 1;
	while (lastFrom > 0 && items[lastFrom].kind === "system") lastFrom--;
	const followedBefore = messagesWaitBelow || earlierPart ? items.length : lastFrom;
	const keyboardApprovalId = soleKeyboardApproval(items)?.requestId ?? null;
	const newestFailureId = earlierPart ? null : newestFailureLineId(items);
	const stops = stopsToldOnce(items);
	const answerShown = turnsWithWords(items);
	const rendered: IndexedNode[] = [];
	for (let index = 0; index < items.length; index++) {
		const it = items[index];
		// Tries one after the other, with nothing said between them: the newest one's line says it for all.
		const after = items[index + 1];
		if (it.kind === "system" && it.level === "error" && it.failure && after?.kind === "system" && after.level === "error" && after.failure) continue;
		if (isWorkItem(it)) {
			let end = index;
			while (end + 1 < items.length && isWorkItem(items[end + 1])) end++;
			const run = items.slice(index, end + 1);
			// An answer not written yet is no stretch of its own.
			if (run.some((item) => item.kind !== "assistant")) {
				const next = items[end + 1] as (ChatItem & { ts?: number }) | undefined;
				rendered.push({
					index,
					stretch: run,
					node: <WorkStretch key={it.id} items={run} live={busy && !next} endTs={next?.ts} elsewhere={stepsElsewhere} keyboardApprovalId={keyboardApprovalId} onResolve={onResolveApproval} onPreview={onApprovalPreview} />,
				});
				index = end;
				continue;
			}
		}
		rendered.push({ index, node:
			it.kind === "consult" ? (
				<ConsultThreadItem key={it.id} item={it} pending={pendingConsultIds?.has(it.id) ?? false} />
			) : it.kind === "task" ? (
				<TaskThreadItem key={it.id} item={it} onOpenTaskArtifact={onOpenTaskArtifact} />
			) : isRoomFromRoomLine(it) ? (
				<RoomFromRoomLine key={it.id} item={it} />
			) : it.kind === "system" && it.note && teamNotes?.view ? (
				<Fragment key={it.id}>{teamNotes.view(it)}</Fragment>
			) : it.kind === "system" && it.learned && learnedLines ? (
				<LearnedLine key={it.id} item={it} lines={learnedLines} />
			) : it.kind === "user" && edit?.editing?.id === it.id ? (
				<BubbleEditor key={`edit-${it.id}`} text={edit.editing.text} onCancel={edit.onCancel} onSend={edit.onSend} />
			) : (
				<Message key={it.id} item={it} madeFiles={madeFiles.get(it.id)} attachmentAccess={attachmentAccess} copyText={copyTargets.get(it.id)?.text} copyTs={copyTargets.get(it.id)?.ts} newestFailure={it.id === newestFailureId} failureActions={it.id === newestFailureId ? failureLineActions : undefined} drawnAtOnce={it.id === answerDrawnAtOnceId} elsewhere={stepsElsewhere} followed={index < followedBefore} stopToldBelow={stops.toldBelow.has(it.id)} stopMarkedAbove={stops.markedAbove.has(it.id)} answerShown={it.kind === "system" && it.forOthers === true && answerShown.has(keyOfId(it.id) ?? "")} onEdit={it.id === edit?.editableId && !edit.editing ? edit.onEdit : undefined} editHint={it.id === edit?.hintId} sender={it.kind === "user" ? it.sender : undefined} sendToTeam={teamNotes?.sendToTeam} deletable={deletable.has(it)} />
			),
		});
	}
	if (forgottenRows) placeForgottenRows(items, rendered, forgottenRows);
	if (earlierStepsLater) placeEarlierStepsLine(items, rendered);
	return foldLongTurns(items, rendered, busy);
}

/**
 * The row of each step that took notes out of memory, under the end of its answer: after the last item before the
 * person's next message, in that item's node, so it stays in its turn.
 */
function placeForgottenRows(items: ChatItem[], rendered: IndexedNode[], rows: ForgottenRows): void {
	for (let at = 0; at < items.length; at++) {
		const item = items[at];
		// Every forget step gets its row: a delete's shows what its result holds; an archiving step's shows only what the
		// archive holds from it, a step cut before its result too.
		if (item.kind !== "tool" || item.name !== PERSISTENT_ROOM_FORGET_TOOL_NAME || !item.callId) continue;
		const callId = item.callId;
		let end = at;
		while (end + 1 < items.length && !(items[end + 1].kind === "user" && (items[end + 1] as { steered?: true }).steered !== true)) end++;
		let host = -1;
		for (let node = 0; node < rendered.length; node++) if (rendered[node].index <= end) host = node;
		if (host < 0) continue;
		const row = <ForgottenNotesRow key={`forgotten-${item.id}`} callId={callId} details={item.details} rows={rows} />;
		rendered[host] = { ...rendered[host], node: <Fragment key={`with-forgotten-${item.id}`}>{rendered[host].node}{row}</Fragment> };
	}
}

/**
 * The line where a running answer's earlier steps go, while it shows from its
 * newest message on: under the message the answer is for, the person's last
 * one not sent into it, in that message's node, so it stays in its turn. Never
 * an item, so never saved.
 */
function placeEarlierStepsLine(items: ChatItem[], rendered: IndexedNode[]): void {
	const line = <div key="earlier-steps" className="thinking-row turn-status-line earlier-steps-line">{EARLIER_STEPS_LATER_SENTENCE}</div>;
	let askedAt = items.length - 1;
	for (; askedAt >= 0; askedAt--) {
		const item = items[askedAt];
		if (item.kind === "user" && item.steered !== true) break;
	}
	const at = askedAt < 0 ? -1 : rendered.findIndex((node) => node.index === askedAt);
	if (at < 0) {
		rendered.unshift({ index: 0, node: line });
		return;
	}
	rendered[at] = { ...rendered[at], node: <Fragment key={items[askedAt].id}>{rendered[at].node}{line}</Fragment> };
}

/**
 * The steps of the answer the room is running: those after the person's last
 * message, since one sent while the room answers joins that answer, and after
 * a failure line, since Try again under it starts a new answer with no
 * message. None while the room is idle. Each line under a yes asks by its own
 * step, since a card or a folded turn can hold steps of two answers.
 */
function runningAnswerSteps(items: ChatItem[], busy: boolean): ReadonlySet<string> {
	const steps = new Set<string>();
	if (!busy) return steps;
	for (let at = items.length - 1; at >= 0; at--) {
		const item = items[at];
		if ((item.kind === "user" && item.steered !== true) || (item.kind === "system" && item.level === "error")) break;
		if (item.kind === "tool") steps.add(item.id);
	}
	return steps;
}

/** A finished turn's cards, and the notes between them, as one card above its answer, when it had more than one card. */
function foldLongTurns(items: ChatItem[], nodes: IndexedNode[], busy: boolean): IndexedNode[] {
	const out: IndexedNode[] = [];
	let turn: IndexedNode[] = [];
	const closeTurn = (last: boolean) => {
		const cards = turn.filter((node) => node.stretch?.some((item) => item.kind === "tool"));
		let answerAt = -1;
		for (let at = turn.length - 1; at >= 0; at--) {
			const item = items[turn[at].index];
			if (item.kind === "assistant" && item.text.trim() && !turn[at].stretch) {
				answerAt = at;
				break;
			}
		}
		const firstCard = cards.length ? turn.indexOf(cards[0]) : -1;
		const folding = firstCard >= 0 && answerAt > firstCard ? turn.slice(firstCard, answerAt) : [];
		const foldId = folding.length ? `worked:${items[folding[0].index].id}` : "";
		// A thought the person opened is hidden only by the person: no fold over it, unless they folded or opened this one themselves.
		const overOpenThought = folding.some((node) => node.stretch?.some((item) => item.kind === "thinking" && isThoughtOpen(item.id)));
		if ((last && busy) || cards.length < 2 || !folding.length || (foldChoiceOf(foldId) === undefined && overOpenThought)) {
			out.push(...turn);
			turn = [];
			return;
		}
		const steps = folding.flatMap((node) => (node.stretch ? workPieces(node.stretch) : [])).filter((piece): piece is Extract<ReturnType<typeof workPieces>[number], { kind: "step" }> => piece.kind === "step");
		const user = items[turn[0].index];
		const answer = items[turn[answerAt].index] as ChatItem & { ts?: number };
		const ms = user.kind === "user" && user.ts !== undefined && answer.ts !== undefined && answer.ts >= user.ts ? answer.ts - user.ts : undefined;
		out.push(...turn.slice(0, firstCard));
		out.push({ index: folding[0].index, node: <TurnCard key={foldId} foldId={foldId} steps={steps} ms={ms}>{folding.map((node) => node.node)}</TurnCard> });
		out.push(...turn.slice(answerAt));
		turn = [];
	};
	for (const node of nodes) {
		if (items[node.index]?.kind === "user" && turn.length) closeTurn(false);
		turn.push(node);
	}
	if (turn.length) closeTurn(true);
	return out;
}

/**
 * The newest failure line: the last one, with nothing the person sent or the
 * model answered after it. Every other failure line folds.
 */
export function newestFailureLineId(items: ChatItem[]): string | null {
	for (let index = items.length - 1; index >= 0; index--) {
		const item = items[index];
		if (item.kind !== "system") return null;
		// Another person's failure offers this page nothing to do.
		if (item.level === "error" && !item.forOthers) return item.id;
	}
	return null;
}

/**
 * The one pending yes/no card the composer may answer by keyboard: Enter
 * approves and Escape declines while the composer is empty. With two cards
 * pending, a card that asks for a choice or an answer, or a question in the
 * panel above the box (which takes no Enter), the keys keep their usual
 * meaning. Only the current turn is looked at (back to the last
 * user message), so the scan stays a few items long on every render.
 */
function soleKeyboardApproval(items: ChatItem[]): Extract<ChatItem, { kind: "approval" }> | null {
	let found: Extract<ChatItem, { kind: "approval" }> | null = null;
	for (let index = items.length - 1; index >= 0; index--) {
		const item = items[index];
		if (item.kind === "user") break;
		if (item.kind !== "approval" || !answersHere(item)) continue;
		if (found || item.uiKind !== "confirm") return null;
		found = item;
	}
	return found;
}

interface IndexedNode {
	/** Index of the first transcript item the node renders. */
	index: number;
	node: ReactNode;
	/** The items of a stretch of work the node draws as one card. */
	stretch?: ChatItem[];
}

/**
 * Wraps each turn (a user message and everything after it, up to the next
 * user message) in its own element, keyed by the user message, so a turn
 * never remounts when a newer one starts. The turn the user just sent is the
 * reserved one: it is at least as tall as the messages box, which leaves
 * empty space under the message for the answer to grow into while the
 * viewport stands still. Anything before the first user message stays
 * unwrapped. The trailing node (the thinking row) joins the last turn so the
 * reservation covers it too.
 */
function groupIntoTurns(items: ChatItem[], nodes: IndexedNode[], trailing: ReactNode, reservedTurnId: string | null, edit?: LastMessageEdit): ReactNode[] {
	const out: ReactNode[] = [];
	let turn: { id: string; nodes: ReactNode[] } | null = null;
	// The edited message's answer is dimmed while its bubble is the box; all of its turn once the edit is sent.
	const dimmed = (id: string) => (id === edit?.sentId ? " edit-dim-all" : id === edit?.editing?.id ? " edit-dim-answer" : "");
	const closeTurn = () => {
		if (!turn) return;
		out.push(
			<div key={`turn-${turn.id}`} className={`transcript-turn${turn.id === reservedTurnId ? " reserved" : ""}${dimmed(turn.id)}`}>
				{turn.nodes}
			</div>,
		);
		turn = null;
	};
	for (const { index, node } of nodes) {
		const item = items[index];
		// A message the room took while it answered belongs to that answer's turn, unless it is being edited: its own answer dims on its own.
		const edited = item?.kind === "user" && (item.id === edit?.sentId || item.id === edit?.editing?.id);
		if (item?.kind === "user" && (edited || !(turn && item.steered === true))) {
			closeTurn();
			turn = { id: item.id, nodes: [] };
		}
		if (turn) turn.nodes.push(node);
		else out.push(node);
	}
	if (trailing) {
		if (turn) (turn as { id: string; nodes: ReactNode[] }).nodes.push(trailing);
		else out.push(trailing);
	}
	closeTurn();
	return out;
}

/**
 * Sizes the sent message's reserved turn so the glide to the bottom stops
 * with the bottom of what sits above the message (an answer's copy row, a
 * failure line, a steps card) at the box's top edge, whatever gap that item
 * keeps. At the box's top padding alone it would stop with the bottom of that
 * item showing under the header, since items sit closer together than the
 * padding. Measured on the turn's first layout, before any lift is set.
 */
function fitReservedTurn(box: HTMLElement): void {
	const turn = box.querySelector<HTMLElement>(":scope > .transcript-turn.reserved");
	const above = turn?.previousElementSibling;
	if (!turn || !above) return;
	// A scroll position is whole pixels and the browser rounds a fractional
	// scroll range to the nearest one, so the stop is the position that brings
	// the bottom of the item above to the top edge, rounded up, and the lift
	// makes the range reach just under half a pixel past it: it still rounds
	// to the stop when what is above settles by under a pixel after the send
	// (the end of a steps card's fold). Worked out from the boxes' positions:
	// the box's scroll sizes are rounded too.
	const edges = box.getBoundingClientRect();
	const paddingBottom = Number.parseFloat(getComputedStyle(box).paddingBottom) || 0;
	const stop = Math.ceil(box.scrollTop + above.getBoundingClientRect().bottom - edges.top - 0.001);
	const lift = edges.bottom + (stop - box.scrollTop) - turn.getBoundingClientRect().bottom - paddingBottom + 31 / 64;
	turn.style.setProperty("--reserved-turn-lift", `${lift}px`);
}

const TranscriptItems = memo(function TranscriptItems({
	items,
	empty,
	emptySlot,
	renderItem,
	onResolveApproval,
	onApprovalPreview,
	pendingConsultIds,
	onOpenTaskArtifact,
	attachmentAccess,
	newFrom,
	teamNotes,
	learnedLines,
	forgottenRows,
	showThinkingIndicator,
	busy,
	reservedTurnId,
	failureLineActions,
	answerDrawnAtOnceId = null,
	turnStatusLine = null,
	stepsElsewhere = false,
	earlierStepsLater = false,
	queuedSlot = null,
	edit,
	earlierPart = false,
	deletable,
}: TranscriptItemsProps) {
	// A live card or thinking row already says the room works: the dot shows only before anything has arrived.
	const last = items[items.length - 1];
	const cardSaysIt = !renderItem && !!last && (last.kind === "tool" || last.kind === "approval" || (last.kind === "thinking" && last.ms === undefined));
	const thinking = turnStatusLine ? (
		<div key="thinking-row" className="thinking-row turn-status-line" role="status">
			<span className="thinking-dot" aria-hidden="true" />
			<span>{turnStatusLine}</span>
		</div>
	) : showThinkingIndicator && !cardSaysIt ? (
		<div key="thinking-row" className="thinking-row" role="status" aria-label="thinking">
			<span className="thinking-dot" aria-hidden="true" />
		</div>
	) : null;
	const trailing = thinking || queuedSlot ? <>{thinking}{queuedSlot}</> : null;
	const runningSteps = useMemo(() => runningAnswerSteps(items, busy), [items, busy]);
	if (empty) return <>{emptySlot ?? null}{trailing}</>;
	const nodes: IndexedNode[] = renderItem
		? items.map((it, index) => ({ index, node: renderItem(it, index, items) }))
		: renderTranscript(items, busy, onResolveApproval, onApprovalPreview, pendingConsultIds, onOpenTaskArtifact, attachmentAccess, failureLineActions, answerDrawnAtOnceId, stepsElsewhere, edit, queuedSlot !== null, teamNotes, earlierStepsLater, earlierPart, deletable, learnedLines, forgottenRows);
	// A node holds the items from its own up to the next node's: the first new answer may have folded into a card.
	const newAt = newFrom ? items.findIndex((item) => item.id === newFrom) : -1;
	let newNode = -1;
	if (newAt >= 0) for (let at = 0; at < nodes.length && nodes[at].index <= newAt; at++) newNode = at;
	const marked = newNode >= 0
		? nodes.map((each, at) => (at === newNode ? { ...each, node: <Fragment key={`new-${newFrom}`}><div className="new-since" role="separator">New</div>{each.node}</Fragment> } : each))
		: nodes;
	return <RunningAnswerSteps.Provider value={runningSteps}>{groupIntoTurns(items, marked, trailing, reservedTurnId, edit)}</RunningAnswerSteps.Provider>;
});

interface ComposerInputProps {
	onSend: (text: string) => boolean;
	onStop?: () => void;
	stopVisible?: boolean;
	stopDisabled?: boolean;
	stopLabel?: string;
	textareaRef?: Ref<HTMLTextAreaElement>;
	placeholder: string;
	sendUnavailable?: boolean;
	/** Tooltip of the Send button (says why it is waiting when it is). */
	sendTitle?: string;
	initialDraftValue?: string;
	/** The room on the box's label when the box is filled again (draftResetKey), by its id. */
	initialAsking?: string | null;
	draftResetKey?: string | number;
	/** Told the room on the box's label, by its id, or null, on each change. */
	onAskingChange?: (roomId: string | null) => void;
	mention?: MentionSupport;
	statusSlot?: ReactNode;
	rightActions?: ReactNode;
	/** Files UI slice: the staged-attachment chip row, rendered above the textarea. */
	stagingSlot?: ReactNode;
	/** Files UI slice: ready attachments make an empty-text send legal (the note alone rides). */
	allowEmptySend?: boolean;
	/** Files pasted into the textarea (images, documents alike) are handed here to be staged. */
	onPasteFiles?: (files: File[]) => void;
	/** The sole pending yes/no card, answered by Enter and Escape while the composer is empty. */
	keyboardApproval?: { approve: () => void; decline: () => void } | null;
	/** The room is hidden behind another room's frame: no key, pressed on the page or in its box, answers its question,
	 *  stops its answer or types into the box, whether or not the browser keeps the hidden box focused. */
	keysOff?: boolean;
	onSendNow?: (text: string) => boolean;
	onSendQueuedNow?: () => boolean;
	queueRefusal?: (text: string, asking: string | null) => string | null;
	onEscapeStop?: () => boolean;
	/** Whether the box holds words or a room on its label, so Cmd/Ctrl+Enter is the box's and not the first queued message's; told on each change. */
	onBoxHoldsChange?: (holds: boolean) => void;
	/** A line above the box about what the person just tried; it goes once the box changes. `key` tells one try from the next; `mark` names the line on the page (data-notice), for a check that it is in view. */
	notice?: { key: number; words: string; mark?: string } | null;
	/** Notes from this box, where a shared room gives them; none elsewhere. */
	notes?: ComposerNotes;
	/** The people picked in the box when it is filled again (draftResetKey). */
	initialNote?: BoxNote;
	/** Told the people picked in the box on each change. */
	onNoteChange?: (note: BoxNote) => void;
}

/**
 * Notes from a shared room's box (room-additions.ts, addNoteBox): the room's name for the hint, the people a note may
 * name, the words, and the send, which answers null once the server has the note, else the line saying why.
 */
export type ComposerNotes = { readonly room: string; readonly people: readonly MentionPerson[]; readonly words: NoteBoxWords; readonly send: (note: NoteSend) => Promise<string | null> };

/** Something else on the page takes Esc first: a dialog, a menu, a viewer. */
function otherLayerOpen(): boolean {
	return escapeLayerOpen() || !!document.querySelector('[aria-modal="true"], [role="menu"], [role="listbox"], .diagram-zoom-overlay');
}

/** The room's message box. Exported so a smoke can type into it and press its keys. */
export function ComposerInput({
	onSend,
	onStop,
	stopVisible = false,
	stopDisabled = false,
	stopLabel = "Stop",
	textareaRef,
	placeholder,
	sendUnavailable = false,
	sendTitle = "Send",
	initialDraftValue,
	initialAsking,
	draftResetKey,
	onAskingChange,
	mention,
	statusSlot,
	rightActions,
	stagingSlot,
	allowEmptySend = false,
	onPasteFiles,
	keyboardApproval = null,
	keysOff = false,
	onSendNow,
	onSendQueuedNow,
	queueRefusal,
	onEscapeStop,
	onBoxHoldsChange,
	notice = null,
	notes,
	initialNote,
	onNoteChange,
}: ComposerInputProps) {
	// The box draws again once the page hears which server it is on.
	useRemoteClientContext();
	// A word names a room by its id's start only once the server has said it is
	// this computer: a shared server's ids are random, and the page may be on one
	// until that answer comes, or after a first read failed.
	const idsByStart = knownRemoteClientContext() !== null && !mayBeOnSharedServer();
	const [draft, setDraft] = useState(() => initialDraftValue ?? "");
	// The draft as last drawn, for a note's answer that comes after the person typed on.
	const draftRef = useRef(draft);
	draftRef.current = draft;
	const boxHasText = draft.trim() !== "";
	const [caret, setCaret] = useState(0);
	// The room the message goes to instead of this one, by its id: a label on the box, never a word in the text.
	const [asking, setAsking] = useState<string | null>(() => initialAsking ?? null);
	// The people picked and the last note's key, where the room gives notes: a draft that starts with a pick is a note.
	const [note, setNote] = useState<BoxNote>(() => initialNote ?? NO_NOTE);
	const noteRef = useRef(note);
	noteRef.current = note;
	const noting = !!notes && boxIsNote({ text: draft, asking, note });
	const [noteSending, setNoteSending] = useState(false);
	const [noteFailed, setNoteFailed] = useState<string | null>(null);
	// Each fill of the box counts one, so a note's answer for the box before it changes nothing.
	const fillsRef = useRef(0);
	useEffect(() => {
		onNoteChange?.(note);
	}, [note, onNoteChange]);
	// Archived or deleted since it was picked: the label stays, without its name, and nothing is sent to it.
	const askedRoom = asking && mention ? listedRoom(asking, mention.candidates, mention.currentRoomId) : null;
	const askingGone = !!asking && !askedRoom;
	const askingName = asking ? askedRoom?.displayName ?? ANOTHER_ROOM : null;
	useEffect(() => {
		onAskingChange?.(asking);
	}, [asking, onAskingChange]);
	const boxHolds = boxHasText || !!asking;
	useEffect(() => {
		onBoxHoldsChange?.(boxHolds);
	}, [boxHolds, onBoxHoldsChange]);
	const boxEmpty = draft === "" && !asking;
	const [mentionIndex, setMentionIndex] = useState(0);
	// §8.3: the visible rejection when a composer @-mention is attempted while a
	// consult card is docked. Cleared on the next keystroke so it never lingers.
	const [consultGateNotice, setConsultGateNotice] = useState<string | null>(null);
	// Esc dismisses the popover for the current trigger; any further typing
	// (onChange) clears this so it reopens.
	const [mentionDismissed, setMentionDismissed] = useState(false);
	// The notice the box has changed since, which no longer shows; one there when the box is made belongs to the box before it.
	const [noticeDone, setNoticeDone] = useState<number | null>(() => notice?.key ?? null);
	const noticeShown = notice && notice.key !== noticeDone ? notice.words : null;
	// The draft as it was when an input method began composing, or null while none composes.
	const composeFromRef = useRef<string | null>(null);
	const textareaNodeRef = useRef<HTMLTextAreaElement | null>(null);
	// Caret to restore after a programmatic draft edit (a room picked or labelled).
	const pendingCaretRef = useRef<number | null>(null);
	// Asking a room needs a question, files attached or not: files do not go with it.
	const awaitingQuestion = !!asking && !draft.trim();
	const queueRefused = draft.trim() ? queueRefusal?.(draft, asking) ?? null : null;
	const sendOff = sendUnavailable;
	// A note goes by itself, whatever the answer does: only its words and its send on the way decide.
	const sendDisabled = noting ? noteSending || !draft.trim() : sendOff || askingGone || awaitingQuestion || !!queueRefused || (!draft.trim() && !allowEmptySend);
	const sendButtonTitle = noting ? notes!.words.send : sendUnavailable ? sendTitle : askingGone ? ROOM_GONE : awaitingQuestion ? TYPE_QUESTION : queueRefused ?? sendTitle;
	// A later '@' word that names one room: the line above the box says how to ask it; the message still goes to this room.
	const laterRoom = mention && !asking && !noting ? laterMentionRoom(draft, mention.candidates, mention.currentRoomId, idsByStart) : null;

	// Mention popover state. The interactive picker opens only when a trigger is
	// active, no room is on the box, the room is not busy, it has not been
	// dismissed, and at least one room matches, so an unmatched '@' never traps
	// Enter. While busy a trigger shows only the disabled affordance (with a
	// title).
	const rawTrigger = mention && !asking && !noting ? detectMentionQuery(draft, caret) : null;
	const mentionQuery = mention && !mention.busy && !mentionDismissed ? rawTrigger : null;
	const mentionMatches: MentionCandidateRoom[] = mention && mentionQuery
		? filterMentionCandidates(mention.candidates, mentionQuery.query, mention.currentRoomId, idsByStart)
		: [];
	// People, where the room gives notes, everyone first: after any @ in a note, and after the rooms for an @ that starts
	// the draft, where a pick makes it a note. A later @ in a message to the assistant offers none: a pick there would
	// tell nobody.
	const personQuery = notes && !asking && !mentionDismissed ? detectPersonQuery(draft, caret) : null;
	const peopleMatches = personQuery && (noting || personQuery.start === draftStart(draft)) ? [...filterMentionPeople([EVERYONE], personQuery.query), ...filterMentionPeople(notes!.people, personQuery.query)] : [];
	// The people a note picked, as the line over it names them: everyone, or each by name.
	const notePicks = noting ? picksInText(note.picks, draft) : [];
	const noteLine = !noting ? null : notePicks.some((pick) => pick.everyone) ? notes!.words.noteToEveryone(notes!.room) : notes!.words.noteTo(notePicks.map((pick) => pick.name), notes!.room);
	const menuRows = mentionMatches.length + peopleMatches.length;
	const mentionOpen = menuRows > 0;
	const mentionBusyActive = Boolean(mention?.busy) && rawTrigger !== null;
	const activeMentionIndex = menuRows > 0 ? Math.min(mentionIndex, menuRows - 1) : 0;

	// The "/" list: the skills on in this room, asked for at each opening, so a
	// skill switched on a moment ago is there. Never under a room's label (that
	// question goes to the other room as typed), and none while its skills load,
	// after a failed lookup, or when nothing fits: Enter then sends the text as
	// typed, and the server reads a leading "/name" all the same.
	const skillRoomId = mention && !asking ? mention.currentRoomId : null;
	const skillQuery = skillRoomId ? skillPickQuery(draft, caret) : null;
	const [skillDismissed, setSkillDismissed] = useState(false);
	// Esc closes it as leaving the "/" does: typing after it is a new opening, which asks again.
	const skillListWanted = skillQuery !== null && !mentionOpen && !skillDismissed;
	const [skillIndex, setSkillIndex] = useState(0);
	const [skillLibrary, setSkillLibrary] = useState<{ roomId: string; entries: SkillPickEntry[] } | null>(null);
	// Closed: its entries go in the same render, so an opening right after shows only its own answer, never the last one's.
	if (!skillListWanted && skillLibrary !== null) setSkillLibrary(null);
	useEffect(() => {
		if (!skillListWanted || !skillRoomId) return;
		let current = true;
		Promise.all([fetchSkills(), fetchPersistentRoomSkillSettings(skillRoomId)])
			.then(([library, room]) => {
				// An answer for a room the person has left, or a list closed since, is dropped.
				if (current) setSkillLibrary({ roomId: skillRoomId, entries: skillPickEntries(library, room.skills) });
			})
			.catch(() => {});
		return () => {
			current = false;
		};
	}, [skillListWanted, skillRoomId]);
	const skillMatches = skillListWanted && skillLibrary?.roomId === skillRoomId ? filterSkillPicks(skillLibrary.entries, skillQuery!) : [];
	const skillOpen = skillMatches.length > 0;
	const activeSkillIndex = skillOpen ? Math.min(skillIndex, skillMatches.length - 1) : 0;
	useEffect(() => {
		setSkillIndex(0);
	}, [skillQuery]);

	const setTextareaNode = useCallback((node: HTMLTextAreaElement | null) => {
		if (node) keepDraftOutOfPage(node);
		textareaNodeRef.current = node;
		assignRef(textareaRef, node);
	}, [textareaRef]);

	useEffect(() => {
		setDraft(initialDraftValue ?? "");
		setAsking(initialAsking ?? null);
		setNote(initialNote ?? NO_NOTE);
		fillsRef.current++;
		setNoteSending(false);
		setNoteFailed(null);
		setMentionDismissed(false);
		setSkillDismissed(false);
	}, [draftResetKey]);

	// A room that just opened is there to be typed into: focus the composer
	// once per draft reset (mount, room change, a sent message) with the caret
	// after any restored draft. Never when something outside the composer
	// holds focus (a modal's field, an approval card) so a re-render can't
	// steal it; the composer's own controls (the Send button just clicked)
	// hand focus back. Never on touch devices, where focusing pops the
	// keyboard over the room. The caret goes after the draft this reset
	// installs (the DOM still shows the previous value at this point).
	useEffect(() => {
		const el = textareaNodeRef.current;
		if (!el) return;
		if (typeof window.matchMedia === "function" && window.matchMedia("(hover: none)").matches) return;
		const active = document.activeElement;
		if (active && active !== document.body && active !== el && !active.closest(".composer-box")) return;
		el.focus();
		const end = (initialDraftValue ?? "").length;
		el.setSelectionRange(end, end);
		setCaret(end);
	}, [draftResetKey]);

	// Reset the highlighted row whenever the query changes.
	useEffect(() => {
		setMentionIndex(0);
	}, [mentionQuery?.query, personQuery?.query]);

	// Auto-grow: the draft's own height drives the box, the stylesheet's
	// max-height (40vh) is the single cap — past it the textarea scrolls
	// internally, and a viewport resize re-clamps without any JS. The textarea
	// must NOT be a flex-basis-0 item for this to work (a `flex: 1` in the
	// column layout silently discarded this height for a month).
	const fittedRef = useRef<FittedBox | null>(null);
	useLayoutEffect(() => {
		const el = textareaNodeRef.current;
		if (el) fittedRef.current = fitBox(el, fittedRef.current);
	}, [draft]);

	// Restore the caret after picking or labelling a room rewrote the draft.
	useLayoutEffect(() => {
		const el = textareaNodeRef.current;
		if (!el || pendingCaretRef.current == null) return;
		const pos = pendingCaretRef.current;
		pendingCaretRef.current = null;
		el.focus();
		el.setSelectionRange(pos, pos);
		setCaret(pos);
	}, [draft, asking]);

	useEffect(() => setComposerEmpty(boxEmpty), [boxEmpty]);
	// The box changed: a notice about what it held before no longer applies.
	// eslint-disable-next-line react-hooks/exhaustive-deps
	useEffect(() => setNoticeDone(notice?.key ?? null), [draft, asking]);
	useEffect(() => () => setComposerEmpty(true), []);

	// Enter and Esc from anywhere on the page, one layer at a time: an open
	// dialog, menu or viewer takes Esc first and that Esc does nothing else;
	// a text field keeps its own keys. With nothing open and the box empty,
	// Enter answers the one waiting question with yes and Esc with no, unless
	// a button or link has the focus, since Enter presses it. The room's
	// question above the box takes Esc as its no, and Cmd/Ctrl+Enter as its
	// Allow this time where the box would send nothing.
	const pageKeyRef = useRef<(key: "enter" | "escape" | "chord", repeat: boolean) => boolean>(() => false);
	pageKeyRef.current = (key, repeat) => {
		if (keysOff) return false;
		if (key === "chord") return askPanelChord(repeat);
		if (keyboardApproval && boxEmpty) {
			if (key === "enter") keyboardApproval.approve();
			else keyboardApproval.decline();
			return true;
		}
		if (key === "escape" && boxEmpty && askPanelEscape(repeat)) return true;
		// Esc anywhere on the page stops the answer while it runs.
		return key === "escape" && !!onEscapeStop?.();
	};
	useEffect(() => {
		const onKeyDown = (event: globalThis.KeyboardEvent) => {
			const enter = event.key === "Enter" && !event.shiftKey && !event.altKey && !event.metaKey && !event.ctrlKey;
			const chord = event.key === "Enter" && !event.shiftKey && !event.altKey && chordHeld(event);
			if ((event.key !== "Escape" && !enter && !chord) || event.defaultPrevented || event.isComposing) return;
			const target = event.target instanceof HTMLElement ? event.target : null;
			if (target?.closest(".composer-box")) return;
			if (isTextField(target)) return;
			if ((enter || chord) && target && !enterReachesQuestion(target)) return;
			if (otherLayerOpen()) return;
			if (pageKeyRef.current(chord ? "chord" : enter ? "enter" : "escape", event.repeat)) event.preventDefault();
		};
		document.addEventListener("keydown", onKeyDown);
		return () => document.removeEventListener("keydown", onKeyDown);
	}, []);

	const syncCaret = useCallback((el: HTMLTextAreaElement) => {
		setCaret(el.selectionStart ?? el.value.length);
	}, []);

	/** The draft rewritten, by a pick, the box's own label or typing (with the caret after it): the people picked move with their words. */
	const setDraftKeepingPicks = useCallback((next: string, caret?: number) => {
		setNote((now) => (now.picks.length ? { ...now, picks: picksAfterEdit(now.picks, draft, next, caret) } : now));
		setDraft(next);
	}, [draft]);

	const selectMention = useCallback((room: MentionCandidateRoom) => {
		const rest = draftAfterPick(draft);
		pendingCaretRef.current = Math.max(0, caret - (draft.length - rest.length));
		setMentionDismissed(false);
		setAsking(room.id);
		setDraftKeepingPicks(rest);
	}, [draft, caret, setDraftKeepingPicks]);

	// A person picked, or everyone: "@Name " in the @ word's place. At the draft's start it makes the draft a note.
	const selectPerson = useCallback((person: MentionPerson) => {
		if (!personQuery) return;
		const picked = draftAfterPersonPick(draft, personQuery, person, note.picks);
		pendingCaretRef.current = picked.caret;
		setMentionDismissed(false);
		setNote((now) => ({ ...now, picks: picked.picks }));
		setDraft(picked.text);
	}, [draft, personQuery, note.picks]);

	// A skill picked from the "/" list: the draft's first word becomes "/name ", the caret after it.
	const selectSkill = useCallback((entry: SkillPickEntry) => {
		const picked = draftAfterSkillPick(draft, entry.name);
		pendingCaretRef.current = picked.caret;
		setSkillDismissed(false);
		setDraft(picked.draft);
	}, [draft]);

	// Typing in the box. The space after a word at the start that names one
	// room puts that room on the box, unless Esc dismissed the list for it.
	// While an input method composes, the words stay as they are: the label
	// forms once the word is done (`from`, the draft before it began).
	function changeDraft(box: HTMLTextAreaElement, from = draft) {
		const next = box.value;
		const composing = composeFromRef.current !== null;
		const labelled = !composing && mention && !mention.busy && !asking && !noting && !mentionDismissed ? labelAtFirstSpace(from, next, mention.candidates, mention.currentRoomId, idsByStart) : null;
		// Esc holds while an input method composes, so the word it ends with is judged with Esc's choice.
		if (!composing) {
			setMentionDismissed(false);
			setSkillDismissed(false);
		}
		setConsultGateNotice(null);
		setNoteFailed(null);
		if (labelled) {
			pendingCaretRef.current = Math.max(0, (box.selectionStart ?? next.length) - (next.length - labelled.rest.length));
			setAsking(labelled.room.id);
			setDraftKeepingPicks(labelled.rest);
			return;
		}
		setDraftKeepingPicks(next, box.selectionStart ?? undefined);
		syncCaret(box);
	}

	// A note: the words as typed and each person still picked in them, with the last try's key while those stay the same.
	async function sendNote() {
		if (!notes || noteSending || !draft.trim()) return;
		const text = draft;
		const carried = note.picks;
		const named = picksInText(note.picks, text).map(({ person, everyone, at, length }) => (everyone ? { everyone, at, length } : { person, at, length }));
		const sent = JSON.stringify([text, named]);
		const key = note.tried?.sent === sent ? note.tried.key : newRequestId();
		const fills = fillsRef.current;
		setNote((now) => ({ ...now, tried: { key, sent } }));
		setNoteSending(true);
		setNoteFailed(null);
		const failed = await notes.send({ text, named, requestId: key });
		if (fills !== fillsRef.current) return;
		setNoteSending(false);
		if (failed !== null) {
			setNoteFailed(failed);
			return;
		}
		// Sent: its words leave the box, and what the person typed after them stays, with its picks: a note again only if it starts with one.
		// When the box can't be sure which words left, it never guesses a recipient: it keeps everything, and the person decides.
		const now = draftRef.current;
		const left = picksAfterSent(carried, text, noteRef.current.picks, now);
		if (left === null) return;
		const rest = now.slice(text.length);
		setDraft(rest);
		setNote(rest === "" ? NO_NOTE : { picks: left, tried: null });
	}

	// The label comes off; the text stays, and goes to this room.
	const stopAsking = useCallback(() => {
		setAsking(null);
		setConsultGateNotice(null);
		textareaNodeRef.current?.focus();
	}, []);

	// Asking a room: a fresh question to it, now or once the answer here ends.
	const askRoom = useCallback((now: boolean) => {
		if (!mention || !asking) return;
		// A mention here always means a fresh consult, so while one is asked it is
		// refused visibly: where the answer is a card, the card is where you follow
		// up, and a keystroke must never drop a stack not yet added to the
		// conversation. The draft is kept so nothing is lost.
		if (mention.refusedLine) {
			setConsultGateNotice(mention.refusedLine);
			return;
		}
		if (mention.activeConsultDisplayName) {
			setConsultGateNotice(knownOnThisComputer() ? `${mention.activeConsultDisplayName} is still answering.` : `a consult with @${mention.activeConsultDisplayName} is open. Follow up in the card, or dismiss it first.`);
			return;
		}
		// Only clear the box if the consult was accepted. With one already
		// active, or the socket down, the request is refused, and wiping the
		// typed question would lose it with no feedback; the box stays for a
		// retry, its label with it.
		if (mention.onConsultRequest(asking, draft.trim(), now)) {
			setDraft("");
			setAsking(null);
			setMentionDismissed(false);
		}
	}, [mention, asking, draft]);

	const submitDraft = useCallback(() => {
		if (sendDisabled) return;
		if (noting) {
			void sendNote();
			return;
		}
		if (asking) {
			askRoom(false);
			return;
		}
		const accepted = onSend(draft);
		if (accepted) {
			setDraft("");
		}
	// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [draft, onSend, sendDisabled, asking, askRoom, noting, note, notes, noteSending]);

	// Cmd+Enter on a Mac, Ctrl+Enter elsewhere: now, even through the answer; in an empty box, the first queued message goes now.
	function sendNowByChord() {
		// In a note the chord sends it as Enter does: it never cuts the answer or sends a queued message.
		if (noting) {
			if (!sendDisabled) void sendNote();
			return;
		}
		// A room on the label waits for its question, also with messages queued.
		if (!boxHolds) onSendQueuedNow?.();
		else if (sendOff || askingGone || awaitingQuestion || queueRefused) return;
		else if (asking) askRoom(true);
		else if (onSendNow?.(draft)) setDraft("");
	}
	// The same chord pressed on the room's question above the box, when its answer doesn't take it.
	useBoxChord(sendNowByChord);

	function handleComposerKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
		if (keysOff) {
			e.preventDefault();
			return;
		}
		// Enter that confirms a Japanese, Chinese or Korean word is the input method's, never a send.
		if (e.nativeEvent.isComposing || e.keyCode === 229) return;
		// Backspace at the very start of the box takes the room's label off.
		if (asking && e.key === "Backspace" && e.currentTarget.selectionStart === 0 && e.currentTarget.selectionEnd === 0) {
			e.preventDefault();
			stopAsking();
			return;
		}
		if (skillOpen) {
			// As in the "@" list: moving and picking never send the message.
			if (e.key === "ArrowDown") { e.preventDefault(); setSkillIndex((i) => (Math.min(i, skillMatches.length - 1) + 1) % skillMatches.length); return; }
			if (e.key === "ArrowUp") { e.preventDefault(); setSkillIndex((i) => (Math.min(i, skillMatches.length - 1) - 1 + skillMatches.length) % skillMatches.length); return; }
			if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); selectSkill(skillMatches[activeSkillIndex]!); return; }
			if (e.key === "Escape") { e.preventDefault(); setSkillDismissed(true); return; }
		}
		if (mentionOpen) {
			// Navigation and selection never submit the message (spec invariant). The rooms come first, then the people.
			if (e.key === "ArrowDown") { e.preventDefault(); setMentionIndex((i) => (Math.min(i, menuRows - 1) + 1) % menuRows); return; }
			if (e.key === "ArrowUp") { e.preventDefault(); setMentionIndex((i) => (Math.min(i, menuRows - 1) - 1 + menuRows) % menuRows); return; }
			if (e.key === "Enter" || e.key === "Tab") {
				e.preventDefault();
				if (activeMentionIndex < mentionMatches.length) selectMention(mentionMatches[activeMentionIndex]);
				else selectPerson(peopleMatches[activeMentionIndex - mentionMatches.length]);
				return;
			}
			if (e.key === "Escape") { e.preventDefault(); setMentionDismissed(true); return; }
		}
		// An empty composer answers the one pending yes/no card; with text in
		// it, Enter sends as always and the card stays.
		// Cmd/Ctrl+Enter is never the card's: in an empty box it sends the first queued message now.
		if (e.key === "Escape" && otherLayerOpen()) return;
		if (keyboardApproval && boxEmpty && !e.shiftKey && !(e.key === "Enter" && chordHeld(e.nativeEvent)) && (e.key === "Enter" || e.key === "Escape")) {
			e.preventDefault();
			e.stopPropagation();
			if (e.key === "Enter") keyboardApproval.approve();
			else keyboardApproval.decline();
			return;
		}
		// The room's question above the box: Esc in the empty box is its no, not Stop.
		if (e.key === "Escape" && boxEmpty && askPanelEscape(e.nativeEvent.repeat)) {
			e.preventDefault();
			e.stopPropagation();
			return;
		}
		// Cmd/Ctrl+Enter with nothing in the box and nothing queued: its Allow this time, once awake.
		if (e.key === "Enter" && !e.shiftKey && !e.altKey && chordHeld(e.nativeEvent) && !boxHolds && askPanelChord(e.nativeEvent.repeat)) {
			e.preventDefault();
			return;
		}
		if (e.key === "Enter" && !e.shiftKey && !e.altKey && chordHeld(e.nativeEvent) && (onSendNow || onSendQueuedNow)) {
			e.preventDefault();
			sendNowByChord();
			return;
		}
		if (e.key === "Enter" && !e.shiftKey) {
			e.preventDefault();
			submitDraft();
			return;
		}
		if (e.key === "Escape" && onEscapeStop?.()) e.preventDefault();
	}

	// A pasted file stages as an attachment, through the exact path the
	// 📎 uses. Every FILE on the clipboard is taken (a screenshot, a copied
	// picture, a PDF or spreadsheet copied from the file manager) — what the
	// room can read is the server's call at upload, which answers with the
	// same parse note or refusal the 📎 gets. Any plain-text paste is
	// untouched, and a mixed clipboard (text + file) stages the file AND lets
	// the text paste normally, so preventDefault fires only when there is no
	// text for the textarea to receive. A file copied from the file manager
	// rides with its own name as the text: that name is the file, not a
	// message, so it is not pasted either.
	function handleComposerPaste(e: ClipboardEvent<HTMLTextAreaElement>) {
		// A note is words only: a pasted file is not taken, and its words, if any, paste as words.
		if (noting) return;
		const clip = e.clipboardData;
		const files = Array.from(clip?.files ?? []);
		if (files.length > 0) {
			if (!onPasteFiles || !clip) return;
			onPasteFiles(files);
			const text = clip.getData("text/plain").trim();
			const names = new Set(files.map((file) => file.name));
			const onlyFileNames = text.split(/\r?\n/).every((line) => names.has(line.trim()));
			if (!text || onlyFileNames) e.preventDefault();
			return;
		}
		// Words with formatting ride their HTML: the box takes the markdown they carry, so a heading, a list or a link pastes as it shows. Nothing formatted goes on as the plain text paste, exactly as before.
		const html = clip?.getData("text/html");
		if (!html) return;
		let parsed: Document | null = null;
		try {
			parsed = new DOMParser().parseFromString(html, "text/html");
		} catch {
			return;
		}
		const markdown = parsed ? pasteMarkdownOf(parsed.body) : null;
		if (!markdown) return;
		e.preventDefault();
		const box = e.currentTarget;
		const start = box.selectionStart ?? box.value.length;
		const end = box.selectionEnd ?? start;
		const next = box.value.slice(0, start) + markdown + box.value.slice(end);
		// Through the box's own input path, as typed words go: the box's state and its caret keep what every other change keeps.
		Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, next);
		box.setSelectionRange(start + markdown.length, start + markdown.length);
		box.dispatchEvent(new Event("input", { bubbles: true }));
	}

	return (
		<>
		{/* Above the box, outside it: a line about the message, never a line of it. */}
		{noticeShown && <div className="composer-edit-line" role="status" data-notice={notice?.mark}>{noticeShown}</div>}
		{laterRoom && <div className="composer-ask-hint" role="status">{askHint(laterRoom.displayName)}</div>}
		{askingGone && <div className="composer-room-gone" role="status">{`${ROOM_GONE}.`}</div>}
		{/* Before it goes, who reads the note: the box holds it, so this line is its hint. A refused send takes its place
		    until the next edit, so the line never says the note will go beside the line saying it didn't. */}
		{noteFailed ? <div className="composer-edit-line composer-note-failed" role="alert">{noteFailed}</div> : noteLine && <div className="composer-edit-line composer-note-line" role="status">{noteLine}</div>}
		<div className={`composer-box${noting ? " composer-box-note" : notes ? " composer-box-notes" : ""}`}>
			{mentionOpen && (
				<MentionConsultPopover
					matches={mentionMatches}
					query={mentionQuery?.query ?? ""}
					activeIndex={activeMentionIndex}
					onHover={setMentionIndex}
					onSelect={selectMention}
					people={notes ? { people: peopleMatches, heading: notes.words.people, everyone: notes.words.everyone, onSelect: selectPerson } : undefined}
				/>
			)}
			{mentionBusyActive && mention && <MentionConsultPopoverBusy title={mention.busyTitle} />}
			{skillOpen && <SkillPickList entries={skillMatches} activeIndex={activeSkillIndex} onHover={setSkillIndex} onSelect={selectSkill} />}
			{consultGateNotice && <div className="composer-consult-gate" role="status">{consultGateNotice}</div>}
			{stagingSlot}
			{noting && stagingSlot && <div className="composer-note-files" role="note">{notes!.words.filesStay}</div>}
			<div className="composer-input">
				{askingName && (
					<span className="composer-asking">
						<span className="composer-asking-name">{askingWords(askingName)}</span>
						<button type="button" className="composer-asking-off" aria-label={`Don't ask ${askingName}`} title={`Don't ask ${askingName}`} onClick={stopAsking}>×</button>
					</span>
				)}
				<textarea
					ref={setTextareaNode}
					value={draft}
					onChange={(e) => changeDraft(e.target)}
					onCompositionStart={() => { composeFromRef.current ??= draft; }}
					onCompositionEnd={(e) => {
						const from = composeFromRef.current ?? draft;
						composeFromRef.current = null;
						changeDraft(e.currentTarget, from);
					}}
					onKeyUp={(e) => syncCaret(e.currentTarget)}
					onClick={(e) => syncCaret(e.currentTarget)}
					onSelect={(e) => syncCaret(e.currentTarget)}
					onKeyDown={handleComposerKeyDown}
					onPaste={handleComposerPaste}
					placeholder={placeholder}
					rows={2}
					spellCheck={false}
				/>
			</div>
			<div className="composer-box-bottom">
				<div className="composer-box-status">{statusSlot}</div>
				<div className="composer-box-controls">
					{rightActions && <div className="composer-actions">{rightActions}</div>}
					{stopVisible && !draft.trim() ? (
						<button className="send-btn stop-btn" onClick={onStop} disabled={stopDisabled} aria-label={stopLabel} title={stopLabel}><span aria-hidden="true">■</span></button>
					) : (
						<button className="send-btn" onClick={submitDraft} disabled={sendDisabled} aria-label={noting ? notes!.words.send : "Send"} title={sendButtonTitle}>↑</button>
					)}
				</div>
			</div>
		</div>
		</>
	);
}

/** The room's top bar's way back to All rooms, drawn also by the room's frame while it opens (RoomFrame). */
export function TopbarHomeButton({ onHome }: { onHome: () => void }) {
	return (
		<button className="topbar-home-btn" aria-label={BACK_TO_ROOMS_LABEL} title={BACK_TO_ROOMS_LABEL} onClick={onHome}>
			<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true">
				<path d="M2.5 7.5 8 2.5l5.5 5" />
				<path d="M4 7v6h8V7" />
			</svg>
		</button>
	);
}

/** How long a room's frame stays still before it shows it is still opening: a quick switch shows no sign. */
const FRAME_SIGN_AFTER_MS = 500;

/** The box a room's frame draws: what it starts with (the room's words as the person left them), its hint, and each change typed in it. */
export interface FrameBox {
	start: string;
	placeholder: string;
	onWords: (text: string) => void;
}

/** A room's screen before the room binds (App.tsx, while a switch to it passes): the room's top bar with its name, the
 *  places of the model line and the buttons kept empty (38-phone.css), and the room's box, so nothing moves when the
 *  room shows. The box takes the keys from the click, as the room's own box takes them once it opens (focus as
 *  ComposerInput's): what is typed in it is the room's (`box.onWords`), and Enter waits for the room. `since` is the
 *  click's time (performance.now()): from FRAME_SIGN_AFTER_MS after it, the room's own working sign shows beside the
 *  name, also when the frame is drawn anew on the way. */
export function RoomFrame({ name, since, asked, onHome, box }: { name: string; since: number; asked: number; onHome: () => void; box: FrameBox }) {
	const phone = usePhoneWidth();
	const [slowSince, setSlowSince] = useState<number | null>(() => (performance.now() - since >= FRAME_SIGN_AFTER_MS ? since : null));
	useEffect(() => {
		const timer = window.setTimeout(() => setSlowSince(since), Math.max(0, since + FRAME_SIGN_AFTER_MS - performance.now()));
		return () => window.clearTimeout(timer);
	}, [since]);
	const boxRef = useRef<HTMLTextAreaElement | null>(null);
	// Before the browser paints and before any key comes: the frame is drawn anew where Home would be once the room left
	// is gone, and its box keeps the keys; a press that asks for the room again (`asked`) gives them back to it.
	useLayoutEffect(() => {
		const el = boxRef.current;
		if (!el || (typeof window.matchMedia === "function" && window.matchMedia("(hover: none)").matches)) return;
		const active = document.activeElement;
		if (active instanceof HTMLElement && active !== el && !active.closest(".composer-box") && (active.isContentEditable || active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement)) return;
		el.focus();
		el.setSelectionRange(el.value.length, el.value.length);
	}, [asked]);
	return (
		<div className="workbench room-frame">
			<main className="main" aria-busy="true">
				<div className="topbar">
					<div className="left">
						<TopbarHomeButton onHome={onHome} />
						<div className="title-stack">
							<div className="title-row">
								<span className="title">{name || "…"}</span>
								{slowSince === since && <span className="spinner" />}
							</div>
							{phone && <span className="room-frame-model-place" aria-hidden="true" />}
						</div>
					</div>
					<div className="topbar-actions" />
				</div>
				<div className="messages-frame">
					<div className="messages" />
				</div>
				<div className="composer">
					<div className="composer-layout">
						<div className="composer-stack">
							<div className="composer-box">
								<div className="composer-input">
									<textarea
										ref={boxRef}
										defaultValue={box.start}
										onInput={(e) => box.onWords(e.currentTarget.value)}
										onKeyDown={(e) => {
											if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) e.preventDefault();
										}}
										placeholder={box.placeholder}
										rows={2}
										spellCheck={false}
									/>
								</div>
								<div className="composer-box-bottom">
									<div className="composer-box-status" />
									<div className="composer-box-controls">
										<button className="send-btn" disabled aria-label="Send" title="Send">↑</button>
									</div>
								</div>
							</div>
						</div>
					</div>
				</div>
			</main>
		</div>
	);
}

export function InRoomChatShellView({
	sidebar,
	onHome,
	withPreview = false,
	activeDisplay,
	ownerSecondary,
	busy,
	usage,
	contextHealth,
	currentModelLabel,
	currentModelProvider,
	topbarActions,
	composerRightActions,
	composerAttachSlot,
	composerRememberSlot,
	composerModelSlot,
	composerStagingSlot,
	composerAllowEmptySend,
	composerOnPasteFiles,
	connected,
	reconnectState = "idle",
	onReconnect,
	connectionStopped,
	items,
	empty,
	messagesRef,
	onSend,
	onStop,
	stopVisible,
	stopDisabled,
	stopLabel,
	onSendNow,
	onSendQueuedNow,
	queueRefusal,
	onEscapeStop,
	queued,
	askedSlot,
	askedSize,
	queuedActions,
	heldWaits = false,
	heldStays = false,
	waitingLine,
	waitingLineActions,
	othersWrite = false,
	sentHere = null,
	textareaRef,
	composerPlaceholder,
	sendUnavailable,
	initialDraftValue,
	initialAsking,
	draftResetKey,
	onAskingChange,
	composerNotice,
	mention,
	onResolveApproval,
	onApprovalPreview,
	previewSlot,
	checkpointPreviewSlot,
	globalOverlaySlot,
	composerOverlaySlot,
	workbenchRef,
	workbenchClassName,
	workbenchStyle,
	covering,
	beforeMessagesSlot,
	emptySlot,
	renderItem,
	pendingConsultIds,
	onOpenTaskArtifact,
	attachmentAccess,
	newFrom,
	teamNotes,
	learnedLines,
	forgottenRows,
	failureLineActions,
	answerDrawnAtOnceId = null,
	stepsElsewhere = false,
	earlierStepsLater = false,
	statusLine = null,
	aboveComposerSlot,
	edit,
	waitingNotes,
	composerNotes,
	initialNote,
	onNoteChange,
	earlier,
	onEarlierMessages,
}: InRoomChatShellViewProps) {
	// At the phone breakpoint the model moves to the header and the row under the box goes.
	const phone = usePhoneWidth();
	const messagesElRef = useRef<HTMLDivElement | null>(null);
	const dockElRef = useRef<HTMLDivElement | null>(null);
	// The column holding the dock and the composer, where the dock's height is
	// kept for the composer's notices to read.
	const columnElRef = useRef<HTMLElement | null>(null);
	const autoFollowRef = useRef(true);
	const lastItemIdRef = useRef<string | null>(null);
	const lastScrollTopRef = useRef(0);
	const prevItemsRef = useRef<ChatItem[]>(items);
	// The list on screen, by its first item, and its newest question as it opened; none once the view has gone to it.
	const openedRef = useRef<{ list?: string; asked?: string }>({});
	// The turn the user just sent (see groupIntoTurns). Kept until the next
	// send so a short answer never snaps the view back when the turn ends.
	const [reservedTurnId, setReservedTurnId] = useState<string | null>(null);
	// A smooth programmatic scroll (the send, a pill click) is running until
	// this time: the per-tick bottom pin must not cut it short.
	const smoothScrollUntilRef = useRef(0);
	// Where that smooth scroll lands: its scroll there ends it.
	const glideTargetRef = useRef<number | null>(null);
	// A glide the reader cut short: until it would have landed, reaching the
	// bottom is the glide's leftover, not the reader coming back.
	const glideInterruptedUntilRef = useRef(0);
	// Gesture bookkeeping for the follow decision (see FOLLOW_RESUME_BOTTOM_PX).
	const lastGestureAtRef = useRef(0);
	const lastDownGestureAtRef = useRef(0);
	const lastUpGestureAtRef = useRef(0);
	const lastProgrammaticScrollAtRef = useRef(0);
	const lastScrollHeightRef = useRef(0);
	const [showJumpToLatest, setShowJumpToLatest] = useState(false);
	const lastItem = items[items.length - 1];
	// A message another person sent, or a schedule's run, as the newest item: it never pulls the reader down. One whose
	// sender is not told yet counts as another's unless this page sent it.
	const othersNewest = othersWrite && lastItem?.kind === "user" && (lastItem.sender ? lastItem.sender.is !== "you" : lastItem.id !== sentHere);
	// Other people's messages that came while the reader was further up, by id: the jump button counts them.
	const [unseenOthers, setUnseenOthers] = useState<ReadonlySet<string>>(() => new Set());
	const seenOthersRef = useRef<Set<string> | null>(null);
	// Busy spans the whole turn (agent_start -> agent_end). Thinking phases
	// and gaps between tool calls used to read as dead air because the
	// indicator vanished once anything followed the user's message; hide it
	// only while assistant text is actually growing on screen.
	const visiblyStreaming = lastItem?.kind === "assistant" && lastItem.streaming === true && !!lastItem.text;
	// The one "Reconnecting…" the page shows, in the working dot's place.
	const turnStatusLine = !connected && reconnectState === "reconnecting" && !connectionStopped ? "Reconnecting…" : statusLine;
	const showThinkingIndicator = Boolean(turnStatusLine) || (busy && items.length > 0 && !visiblyStreaming);
	const [boxHolds, setBoxHolds] = useState(false);
	const queuedSlot = useMemo(() => {
		const waiting = waitingNotes?.length && teamNotes?.view ? waitingNotes.map((item) => (item.kind === "system" ? <Fragment key={item.id}>{teamNotes.view!(item)}</Fragment> : null)) : null;
		const lineShown = waitingLine && waitingLine.length > 0 && waitingLineActions ? <WaitingLine key="line" messages={waitingLine} actions={waitingLineActions} /> : null;
		const queuedShown = queued && queued.length > 0 && queuedActions ? <QueuedBubbles key="queued" messages={queued} actions={queuedActions} boxHolds={boxHolds} heldWaits={heldWaits} heldStays={heldStays} /> : null;
		return askedSlot || waiting || lineShown || queuedShown ? <>{askedSlot}{waiting}{lineShown}{queuedShown}</> : null;
	}, [askedSlot, waitingNotes, teamNotes, waitingLine, waitingLineActions, queued, queuedActions, boxHolds, heldWaits, heldStays]);
	const soleApproval = soleKeyboardApproval(items);
	const keyboardApproval = useMemo(() => {
		if (!soleApproval) return null;
		const { enter, escape } = keyboardAnswers(soleApproval);
		return {
			approve: () => onResolveApproval(soleApproval.requestId, enter[0], enter[1]),
			decline: () => onResolveApproval(soleApproval.requestId, escape[0], escape[1]),
		};
	}, [soleApproval, onResolveApproval]);
	// The context ring and Reconnect: under the box on wider screens, inside it
	// on the phone. Before the room's first ready frame, an empty ring.
	const offlineWord = !connected && !connectionStopped && reconnectState !== "reconnecting" ? "Offline" : null;
	// A room still answering where this window cannot follow has no reading yet: the pill says what the notice says.
	const waitingWord = offlineWord ?? (!connected && connectionStopped?.answering ? "Answering" : null);
	// Where the room shortens a long chat by itself there is no share to watch: only the word, when there is one.
	const meterGone = rememberGone(useRemoteClientContext());
	const contextSlot = (
		<>
			{meterGone && !waitingWord ? null : contextHealth && !meterGone ? (
				<ContextPill
					status={contextHealth}
					usage={usage}
					currentModelLabel={currentModelLabel}
					currentModelProvider={currentModelProvider}
					connected={connected}
					reconnectState={reconnectState}
					stopped={connectionStopped ? (connectionStopped.answering ? "answering" : "paused") : undefined}
				/>
			) : (
				<span className={`composer-context-pill composer-context-waiting ${offlineWord ? "offline" : "unknown"}`} role="status" aria-label={waitingWord ?? "Context: appears when the room is ready"} title={offlineWord && meterGone ? "This room lost its connection. Use Reconnect to try again, or restart the app if it keeps happening." : undefined}>
					<ContextRing percent={null} />
					{/* Under the box, an empty label keeps the share's place, so Remember
					    and the model do not move when the room becomes ready. */}
					{waitingWord ? <span className="composer-context-pill-label">{waitingWord}</span> : <span className="composer-context-pill-label composer-context-keep" aria-hidden="true" />}
				</span>
			)}
			{!connected && reconnectState === "failed" && onReconnect && !connectionStopped && (
				<button type="button" className="rs-btn rs-btn-sm composer-reconnect-btn" title="The automatic reconnect gave up. Try again now. If it keeps failing, restart exxperts." onClick={onReconnect}>Reconnect</button>
			)}
		</>
	);
	const composerLayoutClass = [
		"composer-layout",
		composerRightActions ? "with-actions" : "",
	].filter(Boolean).join(" ");

	const setMessagesNode = useCallback((node: HTMLDivElement | null) => {
		messagesElRef.current = node;
		assignRef(messagesRef, node);
	}, [messagesRef]);

	// The app's own bottom pin: remembered, so the scroll event it causes is
	// never mistaken for the reader.
	const pinToBottom = useCallback((el: HTMLElement) => {
		lastProgrammaticScrollAtRef.current = performance.now();
		el.scrollTop = el.scrollHeight;
		lastScrollTopRef.current = el.scrollTop;
		lastScrollHeightRef.current = el.scrollHeight;
	}, []);

	// Gestures up stop following at once. Passive listeners, a boolean and a
	// timestamp each; a gesture up also stops a send or pill glide in progress
	// where the reader is, so it holds from the first moment after Send.
	useEffect(() => {
		const el = messagesElRef.current;
		if (!el) return;
		const stopFollowing = () => {
			autoFollowRef.current = false;
			const now = performance.now();
			if (now < smoothScrollUntilRef.current) {
				glideInterruptedUntilRef.current = smoothScrollUntilRef.current;
				lastProgrammaticScrollAtRef.current = now;
				// An instant write to the current position cancels the smooth one.
				if (typeof el.scrollTo === "function") el.scrollTo({ top: el.scrollTop, behavior: "auto" });
				else el.scrollTop = el.scrollTop;
			}
			smoothScrollUntilRef.current = 0;
			glideTargetRef.current = null;
		};
		const onWheel = (event: WheelEvent) => {
			const now = performance.now();
			lastGestureAtRef.current = now;
			if (event.deltaY > 0) lastDownGestureAtRef.current = now;
			if (event.deltaY < 0) {
				lastUpGestureAtRef.current = now;
				// Whether the chat overflows, not scrollTop: the browser may have applied
				// this wheel's scroll already, so a wheel that reached the top reads 0.
				if (el.scrollHeight - el.clientHeight > FOLLOW_RESUME_BOTTOM_PX) stopFollowing();
			}
		};
		let touchY: number | null = null;
		const onTouchStart = (event: TouchEvent) => {
			lastGestureAtRef.current = performance.now();
			touchY = event.touches[0]?.clientY ?? null;
		};
		const onTouchMove = (event: TouchEvent) => {
			lastGestureAtRef.current = performance.now();
			const y = event.touches[0]?.clientY;
			// A finger moving down drags the content down: reading back up.
			if (y !== undefined && touchY !== null && y > touchY) {
				lastUpGestureAtRef.current = lastGestureAtRef.current;
				stopFollowing();
			} else if (y !== undefined && touchY !== null && y < touchY) lastDownGestureAtRef.current = lastGestureAtRef.current;
			if (y !== undefined) touchY = y;
		};
		const onKeyDown = (event: globalThis.KeyboardEvent) => {
			const up = event.key === "PageUp" || event.key === "ArrowUp" || event.key === "Home";
			const down = event.key === "PageDown" || event.key === "ArrowDown" || event.key === "End";
			if (!up && !down) return;
			const target = event.target as HTMLElement | null;
			if (target && (target.tagName === "TEXTAREA" || target.tagName === "INPUT" || target.tagName === "SELECT" || target.isContentEditable)) return;
			if (down) {
				lastDownGestureAtRef.current = performance.now();
				return;
			}
			lastUpGestureAtRef.current = performance.now();
			stopFollowing();
		};
		el.addEventListener("wheel", onWheel, { passive: true });
		el.addEventListener("touchstart", onTouchStart, { passive: true });
		el.addEventListener("touchmove", onTouchMove, { passive: true });
		document.addEventListener("keydown", onKeyDown);
		return () => {
			el.removeEventListener("wheel", onWheel);
			el.removeEventListener("touchstart", onTouchStart);
			el.removeEventListener("touchmove", onTouchMove);
			document.removeEventListener("keydown", onKeyDown);
		};
	}, [empty]);

	// The chat's earlier messages: the next part is asked for while the reader is within a screen of the top, which
	// is also where a chat that does not fill the view sits. The asker drops a repeat while one is on its way.
	const earlierRef = useRef(earlier);
	earlierRef.current = earlier;
	const askEarlierNearTop = useCallback((el: HTMLElement) => {
		if (earlierRef.current?.more && el.scrollTop <= el.clientHeight) earlierRef.current.onLoad();
	}, []);
	useEffect(() => {
		const el = messagesElRef.current;
		if (el) askEarlierNearTop(el);
	}, [earlier, askEarlierNearTop]);
	// One rule over the whole chat, as the server reads it: a message taken into an answer can open the part after the
	// message whose answer took it, which then loses its bin all the same. Kept while every part holds the same items: the
	// page hands in `earlier` anew on each of its renders, and a new set would draw every part again.
	const deletableRef = useRef<{ lists: ReadonlyArray<readonly ChatItem[]>; set: ReadonlySet<ChatItem> } | null>(null);
	const lists = [...(earlier?.parts.map((part) => part.items) ?? []), items];
	const kept = deletableRef.current;
	if (!kept || kept.lists.length !== lists.length || kept.lists.some((list, index) => list !== lists[index])) deletableRef.current = { lists, set: deletableMessages(lists.flat()) };
	const deletable = deletableRef.current!.set;

	const handleMessagesScroll = useCallback(() => {
		const el = messagesElRef.current;
		if (!el) return;
		askEarlierNearTop(el);
		const now = performance.now();
		const previousScrollTop = lastScrollTopRef.current;
		const previousScrollHeight = lastScrollHeightRef.current;
		lastScrollTopRef.current = el.scrollTop;
		lastScrollHeightRef.current = el.scrollHeight;
		// A glide that has landed: its own last step, and from here a scroll is the reader's again.
		if (now < smoothScrollUntilRef.current && glideTargetRef.current !== null && Math.abs(el.scrollTop - glideTargetRef.current) <= 1) {
			smoothScrollUntilRef.current = 0;
			glideTargetRef.current = null;
			lastProgrammaticScrollAtRef.current = now;
			return;
		}
		// The app's own writes and glides decide nothing.
		if (now < smoothScrollUntilRef.current || now - lastProgrammaticScrollAtRef.current < PROGRAMMATIC_SCROLL_WINDOW_MS) return;
		// Content that shrank clamps scrollTop; that is not the reader either.
		const shrank = el.scrollHeight < previousScrollHeight;
		if (!shrank) {
			// Moving with no wheel or touch behind it: the scrollbar, or keys.
			const noGesture = now - lastGestureAtRef.current > GESTURE_SCROLL_WINDOW_MS;
			if (el.scrollTop < previousScrollTop - 1 && noGesture) {
				autoFollowRef.current = false;
			}
			// The reader reached the true bottom themselves: follow again.
			if (!autoFollowRef.current && bottomDistance(el) <= FOLLOW_RESUME_BOTTOM_PX && now >= glideInterruptedUntilRef.current) {
				autoFollowRef.current = true;
			}
			// Or scrolled down to just short of a bottom that keeps moving away.
			const downOnPurpose = noGesture || now - lastDownGestureAtRef.current <= GESTURE_SCROLL_WINDOW_MS;
			const caughtUp = el.scrollTop > previousScrollTop && bottomDistance(el) <= FOLLOW_CATCH_BOTTOM_PX && downOnPurpose && now - lastUpGestureAtRef.current > UP_GESTURE_QUIET_MS;
			if (!autoFollowRef.current && caughtUp && now >= glideInterruptedUntilRef.current) {
				autoFollowRef.current = true;
			}
		}
		setShowJumpToLatest(!autoFollowRef.current && shouldShowJumpToLatest(el, empty));
	}, [empty]);

	/** Glides to the bottom; false when there is no glide to run (reduced motion, no smooth scroll, already there). */
	const glideToBottom = useCallback((el: HTMLElement): boolean => {
		const target = Math.max(0, el.scrollHeight - el.clientHeight);
		if (prefersReducedMotion() || typeof el.scrollTo !== "function" || Math.abs(el.scrollTop - target) <= 1) return false;
		smoothScrollUntilRef.current = performance.now() + SMOOTH_SCROLL_MAX_MS;
		glideTargetRef.current = target;
		el.scrollTo({ top: target, behavior: "smooth" });
		return true;
	}, []);

	// The one animated scroll besides the send: the stream's own ticks never
	// animate, and they hold off until this glide has landed.
	const jumpToLatest = useCallback(() => {
		const el = messagesElRef.current;
		if (!el) return;
		autoFollowRef.current = true;
		setShowJumpToLatest(false);
		if (!glideToBottom(el)) pinToBottom(el);
	}, [pinToBottom, glideToBottom]);

	// The above-composer dock (consult / task card) shares the column with the
	// messages: when it mounts or grows it shrinks the scroll area from below,
	// which used to cut the latest message mid-line. Observe the messages box
	// and the dock slot, and re-pin to the bottom while auto-following (or
	// refresh the jump-to-latest affordance otherwise). The re-pin runs now AND
	// on the next frame: WebKit can deliver the observation while the scroll
	// geometry still reflects the previous layout, which would clamp the write.
	useEffect(() => {
		const el = messagesElRef.current;
		if (!el || typeof ResizeObserver === "undefined") return;
		const dock = dockElRef.current;
		// With no dock nothing is measured, so what the last dock left behind
		// is cleared here.
		const column = columnElRef.current;
		if (!dock) column?.style.removeProperty("--above-composer-dock-height");
		// Re-pins only while following; a resize never moves a reader who
		// stopped following, it only refreshes the pill.
		const pinOrRefresh = () => {
			if (performance.now() < smoothScrollUntilRef.current) return;
			if (autoFollowRef.current) pinToBottom(el);
			else setShowJumpToLatest(shouldShowJumpToLatest(el, empty));
		};
		const observer = new ResizeObserver(() => {
			if (dock) {
				// The room's notices float above the composer; this keeps them
				// above the dock too (the workspace hint, a consult card).
				column?.style.setProperty("--above-composer-dock-height", `${dock.offsetHeight}px`);
			}
			pinOrRefresh();
			requestAnimationFrame(pinOrRefresh);
		});
		observer.observe(el);
		if (dock) observer.observe(dock);
		return () => observer.disconnect();
	}, [empty, aboveComposerSlot != null, pinToBottom]);

	// Earlier messages drawn above keep what the reader sees where it was, the newest message included while following:
	// the view moves down by what was added. The height is the one the last commit left (measured below, after the pin).
	const earlierCountRef = useRef(0);
	const heightAfterCommitRef = useRef(0);
	useLayoutEffect(() => {
		const el = messagesElRef.current;
		const count = earlier?.parts.reduce((sum, part) => sum + part.items.length, 0) ?? 0;
		if (el && count > earlierCountRef.current && heightAfterCommitRef.current > 0) {
			lastProgrammaticScrollAtRef.current = performance.now();
			// From where the reader was, not where the browser left it: a browser that keeps its own anchor has moved it already.
			el.scrollTop = lastScrollTopRef.current + el.scrollHeight - heightAfterCommitRef.current;
			lastScrollTopRef.current = el.scrollTop;
			lastScrollHeightRef.current = el.scrollHeight;
		}
		earlierCountRef.current = count;
	}, [earlier?.parts]);

	useLayoutEffect(() => {
		const el = messagesElRef.current;
		if (!el) return;

		// A live send appends exactly one user message to the list as it was
		// (its last answer may get its unshown rest in the same render, so it
		// is compared by id); anything else that changes the first item (a
		// room switch, a fresh thread, a refetch after reattach) is a new list
		// and drops the reservation, so those still open at the bottom as before.
		const prevItems = prevItemsRef.current;
		prevItemsRef.current = items;
		const appendedSend = items.length === prevItems.length + 1
			&& lastItem?.kind === "user"
			&& !othersNewest
			&& (prevItems.length === 0 || items[items.length - 2]?.id === prevItems[prevItems.length - 1]?.id);
		if (appendedSend) {
			if (lastItem.id !== reservedTurnId) {
				// Render the reserved space first; this effect runs again for it.
				autoFollowRef.current = true;
				setReservedTurnId(lastItem.id);
				return;
			}
		} else if (reservedTurnId && items !== prevItems && items[0] !== prevItems[0]) {
			setReservedTurnId(null);
		}

		// Back in a room that is still answering: its question stands at the top and the view stays there, as if the
		// person had never left. Never once the reader has moved.
		const question = [...items].reverse().find((item) => item.kind === "user" && !item.steered)?.id;
		if (items[0]?.id !== openedRef.current.list) openedRef.current = { list: items[0]?.id, asked: question };
		if (busy && question && question === openedRef.current.asked && autoFollowRef.current) {
			if (reservedTurnId !== question) {
				setReservedTurnId(question);
				return;
			}
			openedRef.current.asked = undefined;
			fitReservedTurn(el);
			const above = el.querySelector(":scope > .transcript-turn.reserved")?.previousElementSibling;
			lastProgrammaticScrollAtRef.current = performance.now();
			el.scrollTop = above ? Math.ceil(el.scrollTop + above.getBoundingClientRect().bottom - el.getBoundingClientRect().top) : 0;
			lastScrollTopRef.current = el.scrollTop;
			lastScrollHeightRef.current = el.scrollHeight;
			lastItemIdRef.current = lastItem?.id ?? null;
			autoFollowRef.current = false;
			setShowJumpToLatest(shouldShowJumpToLatest(el, empty));
			return;
		}

		const lastItemId = lastItem?.id ?? null;
		const lastItemChanged = lastItemIdRef.current !== lastItemId;
		lastItemIdRef.current = lastItemId;
		if (lastItemChanged && lastItem?.kind === "user" && !othersNewest) {
			autoFollowRef.current = true;
			if (lastItem.id === reservedTurnId) {
				// The reserved turn is at least the box's height, so the bottom
				// of the list is the sent message at the top of the box, with
				// what sits above it just out of view (fitReservedTurn). The
				// view stays where it lands: the answer grows below until the
				// reader scrolls down to it.
				fitReservedTurn(el);
				if (!glideToBottom(el)) pinToBottom(el);
				autoFollowRef.current = false;
				setShowJumpToLatest(false);
				return;
			}
		}

		if (performance.now() < smoothScrollUntilRef.current) return;

		if (autoFollowRef.current) {
			pinToBottom(el);
			setShowJumpToLatest(false);
			return;
		}

		// Each reveal tick commits one items change, so while not following
		// this measures the growing reply once per tick and never per token.
		setShowJumpToLatest(shouldShowJumpToLatest(el, empty));
	}, [busy, empty, items, lastItem, showThinkingIndicator, reservedTurnId, pinToBottom, glideToBottom, queued?.length, waitingLine?.length, othersNewest, askedSize]);

	useLayoutEffect(() => {
		heightAfterCommitRef.current = messagesElRef.current?.scrollHeight ?? 0;
	});

	// While the reader follows the newest, every message is seen; while they read further up, other people's new
	// messages, sent or waiting in the line, are counted once each (a waiting one keeps its id when its turn starts).
	useEffect(() => {
		if (!othersWrite) return;
		const others = [
			...items.flatMap((item) => (item.kind === "user" && item.sender && item.sender.is !== "you" && item.sender.is !== "unknown" ? [item.id] : [])),
			...(waitingLine ?? []).flatMap((message) => (message.sender.is !== "you" && message.sender.is !== "unknown" ? [message.id] : [])),
		];
		if (!showJumpToLatest || !seenOthersRef.current) {
			seenOthersRef.current = new Set(others);
			setUnseenOthers((was) => (was.size ? new Set() : was));
			return;
		}
		const seen = seenOthersRef.current;
		const fresh = others.filter((id) => !seen.has(id));
		if (fresh.length === 0) return;
		for (const id of fresh) seen.add(id);
		setUnseenOthers((was) => new Set([...was, ...fresh]));
	}, [othersWrite, items, waitingLine, showJumpToLatest]);

	return (
		<div className="app">
			<SidebarDrawerBackdrop />
			{sidebar}

			{covering}
			{/* Inert as well as undisplayed: a browser that keeps focus on a hidden element must not let it answer the
			    room left's question. React 18 knows no `inert` prop, so the attribute is passed as a string. */}
			<div ref={workbenchRef} className={`workbench ${withPreview ? "with-preview" : ""} ${workbenchClassName ?? ""}`.trim()} style={covering ? { ...workbenchStyle, display: "none" } : workbenchStyle} {...(covering ? ({ inert: "" } as HTMLAttributes<HTMLDivElement>) : {})}>
				<main className="main" ref={columnElRef}>
					<div className="topbar">
						<div className="left">
							{onHome && <TopbarHomeButton onHome={onHome} />}
							<div className="title-stack">
								{/* The working spinner keeps to the name's line, right after it however the name is cut. */}
								<div className="title-row">
									<span className="title">{activeDisplay || "…"}</span>
									{busy && <span className="spinner" />}
								</div>
								{ownerSecondary && <span className="subtitle">{ownerSecondary}</span>}
								{phone && composerModelSlot?.("header")}
							</div>
						</div>
						{topbarActions && <div className="topbar-actions">{topbarActions}</div>}
					</div>

					{beforeMessagesSlot}
					<div className="messages-frame">
						<div className="messages" ref={setMessagesNode} onScroll={handleMessagesScroll} data-has-unseen-latest={showJumpToLatest ? "true" : undefined}>
							{onEarlierMessages && <p className="cleared-messages"><button type="button" onClick={onEarlierMessages}>Earlier messages</button></p>}
							{/* Each part on its own: one a later release wrote in a shape this page can't draw is left out, and the rest still show. */}
							{earlier?.parts.map((part) => (
								<AppErrorBoundary key={part.seq} leaveOut>
									<DeleteHolder.Provider value={part.from}>
										<TranscriptItems
											items={part.items}
											empty={false}
											renderItem={renderItem}
											onResolveApproval={onResolveApproval}
											onApprovalPreview={onApprovalPreview}
											pendingConsultIds={pendingConsultIds}
											onOpenTaskArtifact={onOpenTaskArtifact}
											attachmentAccess={attachmentAccess}
											teamNotes={teamNotes}
											learnedLines={learnedLines}
											forgottenRows={forgottenRows}
											showThinkingIndicator={false}
											busy={false}
											reservedTurnId={null}
											earlierPart
											deletable={deletable}
										/>
									</DeleteHolder.Provider>
								</AppErrorBoundary>
							))}
							<TranscriptItems
								items={items}
								empty={empty}
								emptySlot={emptySlot}
								renderItem={renderItem}
								onResolveApproval={onResolveApproval}
								onApprovalPreview={onApprovalPreview}
								pendingConsultIds={pendingConsultIds}
								onOpenTaskArtifact={onOpenTaskArtifact}
								attachmentAccess={attachmentAccess}
								newFrom={newFrom}
								teamNotes={teamNotes}
								learnedLines={learnedLines}
								forgottenRows={forgottenRows}
								showThinkingIndicator={showThinkingIndicator}
								busy={busy}
								reservedTurnId={reservedTurnId}
								failureLineActions={failureLineActions}
								answerDrawnAtOnceId={answerDrawnAtOnceId}
								turnStatusLine={turnStatusLine}
								stepsElsewhere={stepsElsewhere}
								earlierStepsLater={earlierStepsLater}
								queuedSlot={queuedSlot}
								edit={edit}
								deletable={deletable}
							/>
						</div>
						{showJumpToLatest && (
							<button type="button" className="jump-to-latest" onClick={jumpToLatest} aria-label="Jump to latest message" title="Jump to the newest message">
								{jumpWords(unseenOthers.size, busy)}
							</button>
						)}
					</div>
					{aboveComposerSlot && (
						<div className="above-composer-dock" ref={dockElRef}>
							{aboveComposerSlot}
						</div>
					)}
					<ConnectionBanner connected={connected} reconnectState={reconnectState} onReconnect={onReconnect} stopped={connectionStopped} />

					<div className="composer">
						{composerOverlaySlot}
						<div className={composerLayoutClass}>
							<div className="composer-stack">
							<ComposerInput
								keysOff={!!covering}
								onSend={onSend}
								onStop={onStop}
								stopVisible={stopVisible}
								stopDisabled={stopDisabled}
								stopLabel={stopLabel}
								textareaRef={textareaRef}
								placeholder={composerPlaceholder}
								sendUnavailable={sendUnavailable}
								sendTitle={connected ? "Send" : "Waiting for the connection"}
								initialDraftValue={initialDraftValue}
								initialAsking={initialAsking}
								draftResetKey={draftResetKey}
								onAskingChange={onAskingChange}
								mention={mention}
								statusSlot={phone ? contextSlot : composerAttachSlot && <div className="composer-actions">{composerAttachSlot}</div>}
								rightActions={phone ? <>{composerAttachSlot}{composerRememberSlot}{composerRightActions}</> : composerRightActions}
								stagingSlot={composerStagingSlot}
								allowEmptySend={composerAllowEmptySend}
								onPasteFiles={composerOnPasteFiles}
								keyboardApproval={keyboardApproval}
								onSendNow={onSendNow}
								onSendQueuedNow={onSendQueuedNow}
								queueRefusal={queueRefusal}
								onEscapeStop={onEscapeStop}
								onBoxHoldsChange={setBoxHolds}
								notice={composerNotice}
								notes={composerNotes}
								initialNote={initialNote}
								onNoteChange={onNoteChange}
							/>
							{/* Wider screens keep the box to the text, the paperclip and Send;
							    the meter, Remember and the model sit on one quiet row under it.
							    The phone has no such row: it would sit on the keyboard. */}
							{!phone && (
								<div className="composer-under-row">
									<div className="composer-under-left">
										{contextSlot}
										{composerRememberSlot && <div className="composer-actions composer-under-actions">{composerRememberSlot}</div>}
									</div>
									<div className="composer-under-right">{composerModelSlot?.("row")}</div>
								</div>
							)}
							</div>
						</div>
					</div>
				</main>
				{previewSlot}
				{checkpointPreviewSlot}
			</div>
			{globalOverlaySlot}
		</div>
	);
}
