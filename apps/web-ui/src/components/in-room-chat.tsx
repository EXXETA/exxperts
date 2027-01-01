import { Fragment, memo, startTransition, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { WayOn } from "../ways-on";
import { WayOnButton } from "./ways-on-buttons";
import { CANT_SEE_WORK } from "../connection-said";
import { useNoConnection } from "../phone/connection";
import type { ClipboardEvent, CSSProperties, HTMLAttributes, KeyboardEvent, MouseEvent as ReactMouseEvent, MutableRefObject, ReactNode, Ref } from "react";
import { answersHere, approvalAsking, keyboardAnswers } from "./Approval";
import { BubbleEditor, ConsultThreadItem, Message, NotDoneAgain, QueuedBubbles, TaskThreadItem, WaitingLine, type FailureLineActions, type MessageAttachmentAccess, type QueuedBubbleActions, type WaitingLineActions } from "./Message";
import { ChangesLine } from "./changes-line";
import { fileStepOf } from "../answer-changes";
import { deletableMessages } from "../../../web-server/src/deletable-message";
import { type ChatPlace, goToPlace } from "../chat-place";
import { DRAWN_PER_STEP, newestTurn, notFull, opensTurn, turnAfter, turnsBefore, turnsLeftForLater, useOlderTurns } from "../draw-turns";
import { DeleteHolder } from "./delete-messages";
import { boxIsNote, jumpWords, NO_NOTE, type BoxNote, type LineMessage, type QueuedBubble } from "../outgoing-messages";
import { MentionConsultPopover, MentionConsultPopoverBusy, type MentionSupport } from "./mention-consult-popover";
import type { NoteBoxWords, NoteSend } from "../room-additions";
import { newRequestId } from "./room-memory-entries";
import { SkillPickList } from "./skill-pick-list";
import { SAVED_PROMPTS, SavedPromptRows, SavedPromptsWindow } from "./saved-prompts";
import { draftAfterPrompt, fetchSavedPrompts, fittingPrompts, nextBlank, offersToSave, type SavedPrompt, withoutSlash } from "../saved-prompts";
import { BACK_TO_ROOMS_LABEL } from "../back-to-rooms-label";
import { sendsNowHint } from "../composer-hint";
import { ASK_WHILE_OPENING, NOT_SENT, NOT_SENT_ADDED, NOT_SENT_ASKED, NOT_SENT_FILE, keepsWaiting, leftWaiting, sendsWhen } from "../send-waits";
import { boxStands, dropHeldOf, heldWent, holdSend, keepSendOnlyFor, landHeld, type SendHeld, useHeldSends, withHeld, withoutHeld, withoutHeldQuotes } from "../held-send";
import { HeldBubbles } from "./held-bubbles";
import { ArrowDownIcon, ArrowUpIcon } from "./icons";
import { roomColour, useRoomAccent } from "./room-door";
import { type RoomPanelTab, type RoomPlaces, RoomPlaceTabs } from "./room-panel";
import { type RoomNow, RoomTopbar } from "./room-topbar";
import { draftAfterSkillPick, filterSkillPicks, skillPickEntries, skillPickQuery, type SkillPickEntry } from "../skill-pick-list";
import { fetchSkills } from "../skills-api";
import { fetchPersistentRoomSkillSettings } from "../persistent-room-management-api";
import { RoomOpening } from "./empty-chat";
import { escapeLayerOpen, useEscapeKey } from "./use-escape-key";
import { RoomAskAfterLines, TurnCard, foldOpened, showsItsLine, WorkLine, WorkStretch } from "./work-card";
import { RunningAnswerSteps } from "./box-ask-rows";
import { askPanelChord, askPanelEnter, askPanelEscape, inAskPanel, useBoxChord } from "./ask-panel";
import { isThoughtOpen } from "../thinking-text-store";
import { askedLater, askOpen, isWorkItem, onlyLedToTheAnswer, personsTime, saysNothingMore, stretchEnd, workPieces } from "../work-look";
import { useBoxAnswer, useQuestionGone, type BoxAnswer } from "../job-answer-box";
import { boxQuotes, dropBoxQuote, joinQuotes, openReplyBox, setBoxQuotes, useBoxQuotes } from "../reply-box";
import type { ReplyQuote } from "../reply-quote";
import { AnswerRoom, BoxQuotes, MarkedReply } from "./reply-quote";
import { draftPlaced, enterReachesQuestion, isTextField, setComposerEmpty } from "../question-keys";
import { usePhoneWidth } from "../phone-width";
import { SidebarDrawerBackdrop } from "../sidebar-collapse";
import type { ApprovalPreviewData } from "../approval-preview";
import type { ChatItem, ContextHealthStatus, EarlierPart, PersistentAgentStatus } from "../types";
import { NotesEntry } from "../call-notes/notes-entry";
import { UnsavedLine } from "./file-edit/unsaved-line";
import { CallEntry } from "./call-entry";
import { DayLine, dayLines, lastWritten } from "./day-line";
import { notSoLines } from "../said-without-doing";
import { MadePictures } from "./made-pictures";
import { answersWithNothingOpened, BEFORE_FILE, BEFORE_SET_UP, FIRST_ANSWER, holdsMore, isNeverPressed, isNoFault, NOTHING_DONE, NOTHING_SENT, saidAgain, saidBeforeOpening } from "../nothing-opened";
import { AnswerBy, RestToCome, WaitingWords } from "./answer-by";
import { AnsweringRoom } from "./ThinkingRow";
import { chatCostWords } from "../usage-words";
import { AppErrorBoundary, PartBoundary } from "./app-error-boundary";
import { ADDS_A_ROOM, detectNextRoom, draftAfterNextRoom, endedNextRoom, labelledRooms, roomsAskedAtStart, takeTypedEarly, typedEarly, withoutRoom, withRoom } from "../asked-rooms";
import { askedRoomsOf, ROUND_TABLE_FULL, ROUND_TABLE_MAX_ROOMS } from "../../../web-server/src/round-table";
import { ANOTHER_ROOM, askHint, askingWords, detectMentionQuery, detectPersonQuery, draftAfterPersonPick, draftAfterPick, draftStart, EVERYONE, filterMentionCandidates, filterMentionPeople, fitRoom, laterMentionRoom, picksAfterEdit, picksAfterSent, picksInText, ROOM_GONE, TYPE_QUESTION, type MentionCandidateRoom, type MentionPerson } from "../mention-popover";
import { replyCopyTargets, replyPartTargets } from "../reply-copy";
import { ANSWERING_MARK, EARLIER_STEPS_LATER_SENTENCE, WORDS_ENDED_MS } from "../turn-running-words";
import { isRetryNote, answerStopNote, isStopLine, STOPPED_FOR_NEXT_LINE } from "../turn-failure-line";
import { keyOfId, ROOM_MEMORY_UPDATED } from "../../../web-server/src/thread-items-by-id";
import { chordHeld, isMacPlatform, isTouchScreen } from "../platform";
import { boxLeaves, takesKeysOn } from "../touch-box-keys";
import { fitBox, type FittedBox, keepDraftOutOfPage } from "../draft-textarea";
import { formatModelWithProvider } from "../model-names";
import { markTablesNow } from "./Markdown";
import { behind, foldCalls, unfolded } from "../voice/call-fold";
import { ReadAloudContext, type ReadAloud } from "../voice/read-aloud";
import { ReadAloudNow } from "./read-aloud-now";
import { knownOnThisComputer, knownRemoteClientContext, mayBeOnSharedServer, useRemoteClientContext } from "../remote-client-context";
import { isRoomFromRoomLine, RoomFromRoomLine } from "./new-room-from-room";
import { rememberGone } from "../memory-surface-copy";
import { allRoomsAskAbove } from "./learned-all-rooms";
import { LearnedLine, type LearnedLines, learnsOfAnswer } from "./learned-line";
import { NOT_TAKEN } from "../../../web-server/src/files-asked";
import { filesNotSaved, filesUnderAnswers } from "./made-files";
import { type ComposerVoice, TalkButton } from "./voice-composer";
import { FirstAttach, FirstControls, FirstModel, FirstSideButton } from "./frame-marks";
import { modelPickWords } from "./model-pick-control";
import { asksAboutNotes } from "./notes-ask";
import { makeInert, PanelInFrame, StillPicture } from "./still-picture";
import { framePicture } from "../room-picture";
import { ForgottenNotesRow, type ForgottenRows } from "./forgotten-notes-row";
import { ReminderSaid, useWaitsAtEnd } from "./due-reminders";
import { reminderCame, ScheduledPromptLine, sentByTask } from "./scheduled-prompt-line";
import { onJobLanded, placeJobs } from "./job-in-chat";
import { placeStoppedQuestion } from "./stopped-question";
import { StagedFiles } from "./staged-files";
import type { StagedAttachment } from "../composer-staging";
import { PERSISTENT_ROOM_FORGET_TOOL_NAME } from "../../../web-server/src/persistent-room-tool-policy";
import { said } from "../words";

export interface InRoomChatUsage {
	turns: number;
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
	/** What was paid per use. `inPlan`: some answers were a subscription's, which has no price per use. */
	cost: number;
	inPlan?: boolean;
	totalTokens: number;
	contextTokens?: number | null;
}

export interface InRoomChatShellViewProps {
	sidebar: ReactNode;
	/** Phone-only affordance (hidden by CSS above the breakpoint): the rail
	 *  is a drawer there, so the topbar carries a direct way home. */
	onHome?: () => void;
	withPreview?: boolean;
	/** The open room, by its id: its door, its name over its answers, and what a message sent early waits for. */
	roomId?: string | null;
	/** What the room does now, beside its name; without it, `busy` alone says it works. */
	roomNow?: RoomNow;
	/** Other rooms that wait for this person, on a phone's way back to the list. */
	roomsWaiting?: number;
	/** What the room's name opens; without it the name is words. */
	/** What the room's name opens; none where this person can only look or write in the room. */
	onSettings?: () => void;
	/** On a phone: the chat, the memory, the files and the browser, each a whole screen. */
	places?: RoomPlaces;
	activeDisplay: string;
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
	/** Remember, where a server still has it: in the row under the box on wider screens, inside the box on the phone. */
	composerRememberSlot?: ReactNode;
	/** Where the room works: a line under the box. */
	worksIn?: ReactNode;
	/** Whether it asks before it runs commands: at the end of that line. */
	roomMay?: ReactNode;
	/** The model and effort control, in the row under the box; "header" opens it as the phone's sheet. */
	composerModelSlot?: (placement: "row" | "header") => ReactNode;
	/** Files UI slice: staged-attachment chips above the composer textarea. */
	composerStagingSlot?: ReactNode;
	/** Files UI slice: staged attachments make an attachments-only send legal. */
	composerAllowEmptySend?: boolean;
	composerSendWaits?: string | null;
	composerFiles?: ReadonlyArray<{ stageId: string }>;
	composerFilesNotIn?: number;
	composerStops?: number;
	/** Image files pasted into the textarea are handed here to be staged. */
	composerOnPasteFiles?: (files: File[]) => void;
	connected: boolean;
	/** Room auto-reconnect: "reconnecting" while backoff attempts run, "failed" once capped. */
	reconnectState?: "idle" | "reconnecting" | "failed";
	/** Tries again at once ("Try now"). */
	onReconnect?: () => void;
	/** The server is gone for longer than a moment: the line over the message box says so. */
	lossSaid?: boolean;
	/** Something ran when it went, and nobody can tell from here whether it still does. */
	workUnseen?: boolean;
	/** The room stopped because its model cannot run (a signed-out provider, a model no longer offered), not a lost connection: one notice with the ways on, and no Reconnect. */
	connectionStopped?: ConnectionStopped;
	items: ChatItem[];
	/** The chat's earlier messages, held apart from `items` and never saved: drawn above them, the next part asked for as the reader nears the top. */
	earlier?: { parts: EarlierPart[]; more: boolean; /** As far as the list knows nobody ever wrote here: nothing says that messages are coming. */ unwritten?: boolean; onLoad: () => void };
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
	/** Sends what was held for the room as it opened (held-send.ts). */
	onSendHeld?: SendHeld;
	/** The room's held message whose words Edit put in the box. */
	heldEdit?: string | null;
	/** Cmd/Ctrl+Enter with text: send now, stopping the answer at the words on screen. */
	onSendNow?: (text: string) => boolean;
	/** A mail or an event waits for a yes on its card: "Ctrl+Enter sends it now" beside the box would read as that mail. */
	mailWaits?: boolean;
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
	/** What the last thing asked is missing, such as a folder: a line at the end of the chat with one button. */
	needsSlot?: ReactNode;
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
	/** When that draft was begun, if it was put away since. */
	initialDraftBegun?: number;
	draftResetKey?: string | number;
	/** Told the room on the box's label, by its id, or null, on each change. */
	onAskingChange?: (roomId: string | null) => void;
	/** What the words the box is filled with answer (draftResetKey). */
	initialAnswers?: BoxAnswer | null;
	/** What the restored draft replies to. */
	initialQuotes?: readonly ReplyQuote[];
	/** Told the long job's question the box answers, or null for the room, on each change. */
	onAnswersChange?: (question: BoxAnswer | null) => void;
	/** Sends the words as the question's answer. */
	onAnswer?: (question: BoxAnswer, text: string) => boolean;
	/** The question the words answered is no longer asked: they are the room's now. */
	onQuestionGone?: () => void;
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
	covering?: boolean;
	/** Where the person stood in this chat as they left it: the chat opens there. */
	openAt?: ChatPlace;
	beforeMessagesSlot?: ReactNode;
	/** At the start of the messages, gone up with them. */
	chatStartSlot?: ReactNode;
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
	composerVoice?: ComposerVoice;
	/** Reads an answer aloud, where that is offered now; without it no answer has the button. */
	readAloud?: ReadAloud | null;
	initialNote?: BoxNote;
	onNoteChange?: (note: BoxNote) => void;
	/** What the newest failure line's buttons do. */
	failureLineActions?: FailureLineActions;
	/** The answer a reconnect's replay drew in one paint: the blocks drawn then do not fade in. */
	answerDrawnAtOnceId?: string | null;
	/** The room just opened, and what it writes is not here yet: words it has said so far count as being written. */
	catchingUp?: boolean;
	/** Another window took the room: its running steps go on there. */
	stepsElsewhere?: boolean;
	/** The running answer shows from its newest message on: a line above that message says its earlier steps show once it is done. */
	earlierStepsLater?: boolean;
	/** A quiet line in the working dot's place while the room does something other than answer, such as shortening the conversation. */
	statusLine?: string | null;
	/** The scheduled task that runs in this room: its name stands where its answer comes. */
	taskRuns?: string | null;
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
	/** The words in the open editor as they change. */
	onDraft: (text: string) => void;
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
/** The rest of a wheel's glide, once the strip with the way to the newest message has gone. */
const STRIP_SETTLES_MS = 500;
/** A scroll this soon after the app wrote scrollTop is the app's own. */
const PROGRAMMATIC_SCROLL_WINDOW_MS = 50;
/** The columns beside the chat find their widths a moment after a zoom. */
const ZOOM_SETTLES_MS = 500;
/**
 * A smooth programmatic scroll is the page's own until it lands on its
 * target; this caps one that never lands. A long glide runs well past half a
 * second, and its last steps reach the bottom: read as the reader's, they
 * would start following.
 */
const SMOOTH_SCROLL_MAX_MS = 2000;
/** How long a failed message's line waits for the message to come back not sent, before it stands under it where it is. */
const COMES_BACK_MS = 1000;
/** One press of an arrow key in the empty message box, as far as a browser scrolls for it; and what a Page key leaves of the page before. */
const KEY_LINE_PX = 40;
const KEY_PAGE_KEEPS_PX = 40;
/** A new answer the view goes to begins this far under the top; it counts as seen once this much of it shows. */
const ANSWER_FROM_TOP_PX = 16;
const ANSWER_SEEN_PX = 24;
/** What stays free over and under a question that came into view, clear of the chat's fades. */
const QUESTION_FREE_PX = 16;
/** A report that ended comes up to here: what started it stays in view over it. */
const REPORT_FROM_TOP = 0.3;
/** As long as a report may take to be drawn whole. */
const REPORT_DRAWN_MS = 5_000;
/** Room under a card to press, clear of the fade above the message box. */
const OFFER_FROM_BOTTOM = 40;
/** Who moved the chat this short a time ago is reading: nothing moves it for them. */
const READING_MS = 8_000;
/** How long "Reconnecting…" stands alone before the page offers a press of the person's own. */
const RECONNECTING_LONG_MS = 8_000;

/** Why the room stopped when the connection is fine but its model cannot run, and the ways on. */
export interface ConnectionStopped {
	line: string;
	/** Settings, AI setup, at the provider's row; absent when signing in cannot help. */
	onSignIn?: () => void;
	/** That button's words: "Sign in", or "Add key" for a key provider. */
	signInLabel?: string;
	/** This room's Room settings, General. */
	onChooseModel?: () => void;
	/** That button's words, when not "Choose another model". */
	chooseModelLabel?: string;
	/** Another AI the person has, in place of choosing one: the main button where signing in isn't one. */
	useOther?: WayOn;
	/** What using it costs. */
	note?: string;
	/** A conversation the room closed (the save that filled it): All rooms, or Memorize. */
	onReturnHome?: () => void;
	onMemorize?: () => void;
	/** A window the room moved on from: join the room's conversation. */
	onReload?: () => void;
	/** A window another took the room from: take it back here. */
	onOpenHere?: () => void;
	openHereLabel?: string;
	/** Another of the person's screens has the running answer: stop it there. */
	onStopThere?: () => void;
	/** The room still writes an answer this window cannot follow: it opens again by itself once the answer lands. */
	answering?: true;
	/** It has only begun, and most often it is over before a line about it could be read. */
	unsaid?: true;
	/** The room stopped on its key or sign-in: the notice carries the failure lines' mark. */
	failed?: true;
	/** It stands while the connection is made, too: known before the room answered, or refused and asked again. */
	stands?: true;
}

/** Whether the stopped notice shows: with the connection up, once reconnecting gave up, or where it stands meanwhile. */
export function stoppedNoticeShows(stopped: ConnectionStopped | undefined, connected: boolean, reconnectState: "idle" | "reconnecting" | "failed"): boolean {
	return stopped !== undefined && !stopped.unsaid && (connected || stopped.stands === true || reconnectState === "failed");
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
	while (row && (row.classList.contains("thinking-row") || row.classList.contains("answer-by"))) row = row.previousElementSibling;
	if (!row) return null;
	const bodies = row.querySelectorAll(".bubble");
	return bodies.length > 0 ? bodies[bodies.length - 1] : row;
}

/** The question in the chat that waits for this person's press, the oldest where there are several. */
const askingCard = (el: HTMLElement): HTMLElement | null => el.querySelector<HTMLElement>('.wk-ask[data-s="asking"]');

/**
 * The pill shows while not following once the newest content has gone past
 * the box's visible bottom edge; one rect pair per call. The pill's fade only
 * exists while the pill does, so a line still above the edge is fully
 * readable; the half pixel only absorbs subpixel rounding.
 */
function shouldShowJumpToLatest(el: HTMLElement, empty: boolean): boolean {
	if (empty) return false;
	const newest = askingCard(el) ?? newestContent(el);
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
	// Its dot is red whenever the room is down; the line over the box says the words.
	const zone = offline ? "offline" : status.zone ?? "unknown";
	const shownPercent = known ? Math.round(status.checkpointPercent!) : null;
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
				aria-label={shownPercent !== null ? `${shownPercent}% of recommended context` : "Context: appears after the next response"}
				aria-expanded={open}
				aria-haspopup="dialog"
				aria-controls={open ? popoverId : undefined}
				onClick={() => setOpen((v) => !v)}
			>
				<ContextRing percent={shownPercent} />
				<span className="composer-context-pill-label">
					{/* The number alone; the panel's first line says what it is of. An
					    unknown reading (after a summary) is a dash until the next answer. */}
					{shownPercent !== null ? `${shownPercent}%` : "\u2013"}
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
						<strong>{chatCostWords(usage)}</strong>
					</div>
					<div className="composer-context-popover-row">
						<span>connection</span>
						<strong>{connected ? "Online" : stopped === "answering" ? ANSWERING_MARK : stopped ? "Paused" : reconnecting ? "Reconnecting…" : "Offline"}</strong>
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
 * The one notice of a room stopped on its model (the socket refused, or a turn failed on the sign-in with the socket
 * up): Reconnect cannot help, so it offers the two ways on, and the room carries on once one of them is taken. It takes
 * the workspace nudge's panel, in the same place, so the two read as one family and stack cleanly.
 */
function StoppedNotice({ stopped }: { stopped: ConnectionStopped }) {
	// Someone who can only chat may get the line alone, with no way on of their own: then no empty row of buttons under it.
	const anyWay = !!(stopped.useOther || stopped.onChooseModel || stopped.onSignIn || stopped.onReturnHome || stopped.onMemorize || stopped.onReload || stopped.onOpenHere || stopped.onStopThere);
	return (
		<div className="room-workspace-nudge room-model-notice" role="status">
			<span className={`room-workspace-nudge-text${stopped.failed ? " with-failure-mark" : ""}`}>
				{stopped.failed && <span className="failure-mark" aria-hidden="true" />}
				{stopped.failed || stopped.note ? <span>{stopped.line}{stopped.note && <span className="ways-on-note">{stopped.note}</span>}</span> : stopped.line}
			</span>
			{anyWay && <div className="room-workspace-nudge-actions">
				{stopped.useOther && <WayOnButton way={stopped.useOther} main={!stopped.onSignIn} />}
				{stopped.onChooseModel && <button type="button" className="rs-btn rs-btn-sm" onClick={stopped.onChooseModel}>{stopped.chooseModelLabel ?? "Choose another model"}</button>}
				{stopped.onSignIn && <button type="button" className="rs-btn rs-btn-primary rs-btn-sm" onClick={stopped.onSignIn}>{stopped.signInLabel ?? "Sign in"}</button>}
				{stopped.onReturnHome && <button type="button" className="rs-btn rs-btn-sm" onClick={stopped.onReturnHome}>{BACK_TO_ROOMS_LABEL}</button>}
				{stopped.onMemorize && <button type="button" className="rs-btn rs-btn-primary rs-btn-sm" onClick={stopped.onMemorize}>Memorize</button>}
				{stopped.onReload && <button type="button" className="rs-btn rs-btn-primary rs-btn-sm" onClick={stopped.onReload}>Reload</button>}
				{stopped.onStopThere && <button type="button" className="rs-btn rs-btn-sm" onClick={stopped.onStopThere}>Stop</button>}
				{stopped.onOpenHere && <button type="button" className="rs-btn rs-btn-primary rs-btn-sm" onClick={stopped.onOpenHere}>{stopped.openHereLabel ?? "Open here"}</button>}
			</div>}
		</div>
	);
}

/**
 * What stands over the message box where the room can't go on. A lost server
 * is one line, the only place in the room that says so: the page goes on
 * trying by itself, and after a while the line has a button to try at once.
 * Typed text stays in the composer; Send waits for the connection.
 */
function ConnectionBanner({ connected, reconnectState, lossSaid, onReconnect, stopped }: { connected: boolean; reconnectState: "idle" | "reconnecting" | "failed"; lossSaid: boolean; onReconnect?: () => void; stopped?: ConnectionStopped }) {
	const [long, setLong] = useState(false);
	const [tries, setTries] = useState(0);
	useEffect(() => {
		setLong(false);
		if (!lossSaid) return;
		const timer = window.setTimeout(() => setLong(true), RECONNECTING_LONG_MS);
		return () => window.clearTimeout(timer);
	}, [lossSaid, tries]);
	if (stopped && stoppedNoticeShows(stopped, connected, reconnectState)) return <StoppedNotice stopped={stopped} />;
	if (!lossSaid) return null;
	// A shared server's room never gets here: nobody who reads this could restart it.
	const lasts = reconnectState === "failed";
	return (
		<div className="connection-banner" role="status">
			<span>{lasts ? "No connection. If it stays, restart exxperts." : "Reconnecting…"}</span>
			{(long || lasts) && onReconnect && <button type="button" className="rs-btn rs-btn-sm connection-banner-action" onClick={() => { setTries((count) => count + 1); onReconnect(); }}>Try now</button>}
		</div>
	);
}

/** How far the chat goes to stand at its line "New", 0 where it is in sight as it should be. `atEnd`: the chat stands at its end. */
export function toNewLine(el: HTMLElement, atEnd: boolean): number {
	const line = el.querySelector<HTMLElement>(".new-since");
	if (!line) return 0;
	const view = el.getBoundingClientRect(), at = line.getBoundingClientRect().top;
	const turn = line.closest("[data-turn]")?.getBoundingClientRect().top ?? at;
	const fromTop = NEW_LINE_FROM_TOP_PX + Math.min(at - turn, view.height * NEW_LINE_BELOW_MESSAGE);
	const above = at - view.top - fromTop;
	return (atEnd ? above >= 0 : at >= view.top && above <= view.height * NEW_LINE_BELOW_MESSAGE) ? 0 : above;
}

/** How a conversation draws its notes, and Send to team in each answer's menu; pass a stable object. */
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
	taskRuns?: string | null;
	/** Another window took the room: its running steps go on there. */
	stepsElsewhere?: boolean;
	/** The running answer shows from its newest message on (InRoomChat's `earlierStepsLater`). */
	earlierStepsLater?: boolean;
	/** The "Queued" bubbles, under everything else in the last turn. */
	queuedSlot?: ReactNode;
	/** The newest failure stands under its message, in queuedSlot: every line here is an older one. */
	failedBelow?: boolean;
	/** That message was the reserved turn's: it stands in its place. */
	cameBack?: { sentAt?: number };
	/** A closed part drawn above the conversation: the conversation follows everything in it, so no line in it is the newest. */
	earlierPart?: boolean;
	edit?: LastMessageEdit;
	/** The messages a delete takes on its own, judged over the whole chat in order, every part drawn above included. */
	deletable: ReadonlySet<ChatItem>;
	/** How many of the oldest turns aren't drawn yet (draw-turns.ts). */
	later?: number;
	/** When the last message above these was written, in an earlier part of the same chat. */
	writtenBefore?: number;
	/** The room that answers, named above each answer; without it no answer is signed. */
	byId?: string;
	byName?: string;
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

/** Whether the answer the item at `at` is in ended by this person's own Stop, as its note or its line says; one the room says somebody else stopped did not. */
function stoppedByPerson(items: readonly ChatItem[], at: number): boolean {
	let stopped = false;
	for (let index = at; index < items.length; index++) {
		const item = items[index];
		if (item.kind === "user" && item.steered !== true) break;
		if (item.kind === "system" && item.stopMine) return true;
		if (item.kind === "system" && item.stopTold) return false;
		const line = item.kind === "assistant" ? answerStopNote(item.text).stopLine : item.kind === "system" && isStopLine(item.text) ? item.text : null;
		if (line !== null && line !== STOPPED_FOR_NEXT_LINE) stopped = true;
	}
	return stopped;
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
	failedBelow: boolean,
	deletable: ReadonlySet<ChatItem>,
	learnedLines?: LearnedLines,
	forgottenRows?: ForgottenRows,
	/** These are from a call: everything said and done in it. */
	call?: readonly ChatItem[],
): IndexedNode[] {
	const copyTargets = replyCopyTargets(items, busy), partTargets = replyPartTargets(items, busy);
	// What a call holds counts for the answers of it that stand in the chat.
	const whole = call ? [...call] : unfolded(items), finished = whole === items ? copyTargets : replyCopyTargets(whole, busy);
	const { cards: madeFiles, changes } = filesUnderAnswers(whole, finished), notSaved = filesNotSaved(whole, finished);
	// The conversation's last items: the last answer or message and the lines after it. Everything above them has
	// something after it, and with queued or held messages under the transcript, so do they.
	let lastFrom = items.length - 1;
	while (lastFrom > 0 && items[lastFrom].kind === "system") lastFrom--;
	const followedBefore = messagesWaitBelow || earlierPart ? items.length : lastFrom;
	const keyboardApprovalId = soleKeyboardApproval(items)?.requestId ?? null;
	const newestFailureId = earlierPart || failedBelow ? null : newestFailureLineId(items);
	const stops = stopsToldOnce(items);
	const answerShown = turnsWithWords(items);
	const rendered: IndexedNode[] = [];
	for (let index = 0; index < items.length; index++) {
		const it = items[index];
		// Tries one after the other, with nothing said between them: the newest one's line says it for all.
		const after = items[index + 1];
		if (it.kind === "system" && it.level === "error" && it.failure && after?.kind === "system" && after.level === "error" && after.failure) continue;
		// Under the line of what the room noted, "Room memory updated" says the same thing again.
		if (it.kind === "system" && it.text === ROOM_MEMORY_UPDATED && items[index - 1]?.kind === "system" && (items[index - 1] as typeof it).learned) continue;
		if (isWorkItem(it)) {
			let end = index;
			while (end + 1 < items.length && isWorkItem(items[end + 1])) end++;
			const run = items.slice(index, end + 1);
			// An answer not written yet is no stretch of its own.
			if (run.some((item) => item.kind !== "assistant")) {
				const next = items[end + 1] as (ChatItem & { ts?: number }) | undefined;
				const waitsFor = busy && next ? askedLater(run, items.slice(end + 1)) : [];
				const before = items[index - 1];
				rendered.push({
					index,
					stretch: run,
					node: <WorkStretch key={it.id} items={waitsFor.length > 0 ? [...run, ...waitsFor] : run} since={before?.kind === "user" ? before.ts : undefined} live={busy && !next} endTs={stretchEnd(run, next)} elsewhere={stepsElsewhere} keyboardApprovalId={keyboardApprovalId} onResolve={onResolveApproval} onPreview={onApprovalPreview} youStopped={stoppedByPerson(items, index)} />,
				});
				index = end;
				continue;
			}
		}
		rendered.push({ index, node:
			it.kind === "system" && it.call ? (
				<CallEntry key={it.id} item={it} draw={(inCall, all) => {
					const may = new Set(all.filter((one) => deletable.has(one)).map((one) => one.id));
					const turns: ReactNode[][] = [];
					for (const { index, node } of renderTranscript(inCall, false, onResolveApproval, onApprovalPreview, pendingConsultIds, onOpenTaskArtifact, attachmentAccess, undefined, null, stepsElsewhere, edit, true, teamNotes, false, true, false, new Set(inCall.filter((one) => may.has(one.id))), learnedLines, forgottenRows, all)) {
						if (turns.length === 0 || inCall[index]?.kind === "user") turns.push([]);
						turns.at(-1)!.push(node);
					}
					return turns.map((nodes, at) => <div key={at} className="transcript-turn">{nodes}</div>);
				}} />
			) : it.kind === "system" && it.callNotes ? (
				<NotesEntry key={it.id} mark={it.callNotes} />
			) : it.kind === "consult" ? (
				<ConsultThreadItem key={it.id} item={it} pending={pendingConsultIds?.has(it.id) ?? false} />
			) : it.kind === "task" ? (
				<TaskThreadItem key={it.id} item={it} onOpenTaskArtifact={onOpenTaskArtifact} />
			) : isRoomFromRoomLine(it) ? (
				<RoomFromRoomLine key={it.id} item={it} />
			) : it.kind === "system" && it.note && teamNotes?.view ? (
				<Fragment key={it.id}>{teamNotes.view(it)}</Fragment>
			) : it.kind === "system" && it.learned && learnedLines ? (
				<LearnedLine key={it.id} item={it} lines={learnedLines} {...learnsOfAnswer(items, index, call !== undefined)} allRoomsAsk={allRoomsAskAbove(items, index)} />
			) : it.kind === "user" && edit?.editing?.id === it.id ? (
				<BubbleEditor key={`edit-${it.id}`} text={edit.editing.text} onDraft={edit.onDraft} onCancel={edit.onCancel} onSend={edit.onSend} />
			) : sentByTask(it) ? (
				<ScheduledPromptLine key={it.id} item={it} says={reminderCame(it) && saysAfter(items, index, busy)} />
			) : (
				<Message key={it.id} item={it} madeFiles={madeFiles.get(it.id)} fileSteps={changes.get(it.id)} notSaved={notSaved.get(it.id)} attachmentAccess={attachmentAccess} copyText={partTargets.get(it.id)?.text} copyTs={partTargets.get(it.id)?.ts} wholeId={partTargets.get(it.id)?.whole?.id} wholeText={partTargets.get(it.id)?.whole?.text} newestFailure={it.id === newestFailureId} failureActions={it.id === newestFailureId ? failureLineActions : undefined} drawnAtOnce={it.id === answerDrawnAtOnceId} followed={index < followedBefore} stopToldBelow={stops.toldBelow.has(it.id)} stopMarkedAbove={stops.markedAbove.has(it.id)} answerShown={it.kind === "system" && it.forOthers === true && answerShown.has(keyOfId(it.id) ?? "")} onEdit={it.id === edit?.editableId && !edit.editing ? edit.onEdit : undefined} editHint={it.id === edit?.hintId} sender={it.kind === "user" ? it.sender : undefined} sendToTeam={teamNotes?.sendToTeam} deletable={deletable.has(it)} />
			),
		});
	}
	placeNothingOpened(items, whole, rendered, finished);
	// Where a call is opened, all this stands under its line already.
	if (forgottenRows && !call) placeForgottenRows(items, rendered, forgottenRows);
	if (!earlierPart) placeStoppedQuestion(items, rendered);
	if (!call) placeJobs(items, whole, rendered, finished, busy);
	if (!call && !earlierPart) placeReminders(items, rendered);
	if (earlierStepsLater) placeEarlierStepsLine(items, rendered);
	return foldTurns(items, rendered, busy, (id) => finished.has(id), attachmentAccess, { elsewhere: stepsElsewhere, keyboardApprovalId, onResolve: onResolveApproval, onPreview: onApprovalPreview });
}

/**
 * The row of each step that took notes out of memory, under the end of its answer: after the last item before the
 * person's next message, so it stays in its turn.
 */
function placeForgottenRows(items: ChatItem[], rendered: IndexedNode[], rows: ForgottenRows): void {
	for (let at = 0; at < items.length; at++) for (const item of behind(items[at])) {
		// Every forget step gets its row: a delete's shows what its result holds; an archiving step's shows only what the
		// archive holds from it, a step cut before its result too.
		if (item.kind !== "tool" || item.name !== PERSISTENT_ROOM_FORGET_TOOL_NAME || !item.callId) continue;
		const callId = item.callId;
		let end = at;
		while (end + 1 < items.length && !(items[end + 1].kind === "user" && (items[end + 1] as { steered?: true }).steered !== true)) end++;
		let host = -1;
		for (let node = 0; node < rendered.length; node++) if (rendered[node].index <= end + 0.25) host = node;
		if (host < 0) continue;
		// A node of its own: inside the last item's it would move on with each new one, and the card it left would start over.
		rendered.splice(host + 1, 0, { index: end + 0.25, node: <ForgottenNotesRow key={`forgotten-${item.id}`} callId={callId} details={item.details} rows={rows} /> });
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

/** Whether an answer with words follows this message, or is still being written. */
function saysAfter(items: readonly ChatItem[], index: number, busy: boolean): boolean {
	const next = items.findIndex((item, at) => at > index && item.kind === "user" && !item.steered);
	return (next < 0 && busy) || items.slice(index + 1, next < 0 ? undefined : next).some((item) => item.kind === "assistant" && item.text.trim() !== "");
}

/** Done and Later, under each reminder that ends the chat: nothing but others follows it. */
function placeReminders(items: readonly ChatItem[], rendered: IndexedNode[]): void {
	for (let end = items.length, at = items.length - 1; at >= 0; at -= 1) {
		const item = items[at]!;
		if (!opensTurn(item)) continue;
		if (!reminderCame(item) || !saysAfter(items, at, false)) return;
		const { name, dueAt } = item.task!, host = rendered.filter(({ index }) => index < end).length;
		rendered.splice(host, 0, { index: end - 0.25, node: <AnswerRoom.Consumer key={`answer-${item.id}`}>{(room) => room && <ReminderSaid roomId={room} name={name} dueAt={dueAt} />}</AnswerRoom.Consumer> });
		end = at;
	}
}

/** Over an answer that opened nothing though the person wrote an address, where its steps would stand: what it says of that page isn't from there. */
function placeNothingOpened(items: ChatItem[], whole: ChatItem[], rendered: IndexedNode[], finished: { has(id: string): boolean }): void {
	const opened = answersWithNothingOpened(whole, finished), notSo = notSoLines(whole, finished);
	const answers = new Map([...notSo.lines, ...opened]);
	const before = saidBeforeOpening(whole);
	const again = new Set([...saidAgain(whole), ...notSo.takenBack]);
	if (answers.size === 0 && before.size === 0 && again.size === 0) return;
	const folded = (id: string, words: string, node: ReactNode) => <details key={id} className="said-early"><summary className="nothing-opened quiet-line">{said(words)}</summary>{node}</details>;
	for (const [at, one] of rendered.entries()) {
		const id = items[one.index]?.id;
		if (id && !one.stretch && again.has(id)) {
			rendered[at] = { ...one, node: holdsMore(whole, id) ? folded(id, FIRST_ANSWER, one.node) : null };
			continue;
		}
		const words = !id || one.stretch ? null : answers.get(id) ?? before.get(id) ?? null;
		// "Reminder set" over a card that still asks to set it: the card and the answer under it say all of it, so what was said too early opens on a press.
		if (words === BEFORE_SET_UP) {
			rendered[at] = { ...one, node: folded(id!, words, one.node) };
			continue;
		}
		if (words) rendered[at] = { ...one, node: <Fragment key={id}><p className="nothing-opened quiet-line" data-false={isNoFault(words) ? undefined : ""}>{words}{(words === NOTHING_DONE || words === NOTHING_SENT || isNeverPressed(words) || notSo.lines.get(id!) === words) && <NotDoneAgain id={id} />}</p>{one.node}</Fragment> };
	}
}

/**
 * A turn's work, and every word the room said stays where it was said, while it works and after. Steps that only led to
 * the answer leave no line in the talk (onlyLedToTheAnswer): while the room works the last line says what it does now, and
 * once the answer stands its menu opens them (message-marks.tsx). What a person has to know, as something sent, refused or failed,
 * and everything where no answer came, is one line, "7 steps". It stands where the first of it was, and what
 * comes later joins it there, so nothing already on the page moves. Only what was said too early is folded in with the steps: "Your table is booked", before the question whether to book it.
 */
function foldTurns(items: ChatItem[], nodes: IndexedNode[], busy: boolean, stands: (answerId: string) => boolean, access: MessageAttachmentAccess | undefined, card: Pick<Parameters<typeof TurnCard>[0], "elsewhere" | "keyboardApprovalId" | "onResolve" | "onPreview">): IndexedNode[] {
	const out: IndexedNode[] = [], early = saidBeforeOpening(items);
	let turn: IndexedNode[] = [];
	const stepsOf = (node: IndexedNode) => (node.stretch ? workPieces(node.stretch).filter((piece) => piece.kind === "step") : []);
	const closeTurn = (last: boolean) => {
		// What was placed between two items, as the tasks set in this turn (placeJobs), is no work: the last item is.
		// The end of a turn can come a moment before its last words are drawn.
		const written = items.at(-1), running = last && (busy || (written?.kind === "assistant" && written.streaming === true)), live = last && busy ? turn.filter((node) => Number.isInteger(node.index)).at(-1) : undefined;
		// What still works, a question that waits and a thought the person opened stand by themselves.
		const done = turn.filter((node) => node !== live && node.stretch && !node.stretch.some((item) => (item.kind === "approval" && askOpen(item)) || (item.kind === "thinking" && isThoughtOpen(item.id))));
		const worked = done.filter((node) => stepsOf(node).length > 0);
		const first = turn.indexOf(worked[0]!), words = (node: IndexedNode) => { const item = node.stretch ? undefined : items[node.index]; return item?.kind === "assistant" && !isStopLine(item.text.trim()) ? item : undefined; };
		const tooEarly = (node: IndexedNode, index: number) => { const said = words(node), line = said && early.get(said.id); return index > first && line !== undefined && line !== BEFORE_FILE; };
		const answer = turn.map(words).filter((item) => item?.text.trim()).at(-1) as (ChatItem & { ts?: number }) | undefined;
		const parts = turn.filter((node, index) => done.includes(node) || tooEarly(node, index));
		const user = items[turn[0]!.index];
		const ms = !running && user?.kind === "user" && user.ts !== undefined && answer?.ts !== undefined && answer.ts >= user.ts ? answer.ts - user.ts - personsTime(items.slice(turn[0]!.index, items.indexOf(answer)), user.ts, answer.ts) : undefined;
		const foldOf = (node: IndexedNode) => `card:${workPieces(node.stretch!)[0]!.item.id}`;
		const turnCard = (foldId: string, node: IndexedNode, beside = false, alone = false) => <TurnCard key={foldId} {...card} foldId={foldId} holds={parts.map((part) => items[Math.floor(part.index)]?.id ?? "").join(" ")} parts={parts.map((part) => (part.stretch ? { items: part.stretch } : { node: part.node }))} ms={ms} beside={beside} alone={alone} behind={beside ? turn.flatMap((part) => (!part.stretch && items[part.index]?.kind === "assistant" ? items[part.index]!.id : [])).join(" ") : ""} youStopped={stoppedByPerson(items, node.index)} />;
		// What it made and what it was given stay where they came.
		const stays = (node: IndexedNode): IndexedNode => ({ index: node.index, node: <Fragment key={`made:${items[node.index]!.id}`}><MadePictures steps={stepsOf(node)} /><RoomAskAfterLines steps={stepsOf(node)} /></Fragment> });
		const stopped = worked.length > 0 && stoppedByPerson(items, worked[0]!.index);
		const onlyLed = (nodes: IndexedNode[]) => { const all = nodes.flatMap((node) => node.stretch!); return onlyLedToTheAnswer(workPieces(all), all, stopped) && !all.some((item) => item.kind === "tool" && showsItsLine(item)); };
		const led = worked.length > 0 && !turn.some(tooEarly) && (running || (answer !== undefined && (stopped || stands(answer.id)) && !turn.some((node) => { const item = items[node.index]; return item?.kind === "system" && item.level === "error"; })));
		if (led && onlyLed(worked)) {
			// One the person opened while the room works stays open under their eyes.
			const last = turn.filter((node) => !node.stretch && items[node.index]?.kind === "assistant").at(-1);
			for (const node of turn) {
				out.push(!worked.includes(node) || (running && foldOpened(foldOf(node))) ? node : stays(node));
				// Right under the answer, before any line about it. Between two items: it is none itself, and stays in its turn.
				if (!running && node === last) out.push({ index: node.index + 0.5, node: turnCard(foldOf(worked[0]!), worked[0]!, true) });
			}
			turn = [];
			return;
		}
		// Stopped before a word of it came: the stop line says it, and the files that were changed until then have theirs.
		if (stopped && !running && !answer && !turn.some(tooEarly) && onlyLed(worked)) {
			const files = worked.flatMap((node) => node.stretch!).flatMap((item) => fileStepOf(item) ?? []);
			for (const node of turn) {
				out.push(worked.includes(node) ? stays(node) : node);
				if (node === worked.at(-1) && files.length > 0) out.push({ index: node.index, node: <ChangesLine key={`changes:${files[0]!.id}`} steps={files} access={access} /> });
			}
			out.push({ index: Math.floor(turn.at(-1)!.index) + 0.5, node: turnCard(foldOf(worked[0]!), worked[0]!, true, true) });
			turn = [];
			return;
		}
		const at = worked.findIndex((_, index) => !(led ? onlyLed(worked.slice(0, index + 1)) : saysNothingMore(worked.slice(0, index + 1).flatMap(stepsOf), worked.slice(0, index + 1).flatMap((node) => node.stretch!))));
		if (at < 0 || worked.length < 2) {
			out.push(...turn);
			turn = [];
			return;
		}
		// The same fold as the card that stood here before a second one joined it, so one the person opened stays open.
		for (const node of turn) {
			if (node === worked[at]) out.push({ index: node.index, node: turnCard(foldOf(node), node) });
			if (!parts.includes(node)) out.push(node);
			// A picture stands where it was made.
			else if (stepsOf(node).length > 0) out.push(stays(node));
		}
		turn = [];
	};
	for (const node of nodes) {
		const item = items[node.index];
		if (item && (item.kind === "user" || opensTurn(item)) && turn.length) closeTurn(false);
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
	/** Index of the first transcript item the node renders; between two of them for what stands there and is no item. */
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
const ANSWER_KINDS: ReadonlySet<ChatItem["kind"]> = new Set(["assistant", "tool", "thinking", "approval"]);

function groupIntoTurns(items: ChatItem[], nodes: IndexedNode[], trailing: ReactNode, reservedTurnId: string | null, edit?: LastMessageEdit, by?: string | null, waits = false, later = 0, writtenBefore?: number, cameBack?: { sentAt?: number }): ReactNode[] {
	const out: ReactNode[] = [];
	let turns = 0;
	let turn: { id: string; nodes: ReactNode[]; signed?: boolean; names?: number } | null = null;
	const days = dayLines(items, writtenBefore);
	/** The room's name is read before the first thing of its answer, and before the wait for it. */
	const sign = () => {
		if (!by || !turn || turn.signed) return;
		turn.signed = true;
		turn.names = (turn.names ?? 0) + 1;
		turn.nodes.push(<AnswerBy key={`by-${turn.names}`} name={by} />);
	};
	// The edited message's answer is dimmed while its bubble is the box; all of its turn once the edit is sent.
	const dimmed = (id: string) => (id === edit?.sentId ? " edit-dim-all" : id === edit?.editing?.id ? " edit-dim-answer" : "");
	const closeTurn = () => {
		if (!turn) return;
		// The oldest turns, and what stands above them, wait while a long chat opens (draw-turns.ts).
		if (++turns <= later) out.length = 0;
		else out.push(
			<div key={`turn-${turn.id}`} data-turn={turn.id} className={`transcript-turn${turn.id === reservedTurnId ? " reserved" : ""}${dimmed(turn.id)}`}>
				{turn.nodes}
			</div>,
		);
		turn = null;
	};
	for (const { index, node } of nodes) {
		const item = items[index];
		// A message the room took while it answered belongs to that answer's turn, unless it is being edited: its own answer dims on its own.
		const edited = item?.kind === "user" && (item.id === edit?.sentId || item.id === edit?.editing?.id);
		if (item && ((item.kind === "user" && (edited || !(turn && item.steered === true))) || (item.kind !== "user" && opensTurn(item) && Number.isInteger(index)))) {
			closeTurn();
			const day = days.get(item.id);
			// Inside the turn it heads: a sent message glides to the top with it.
			turn = { id: item.id, nodes: day === undefined ? [] : [<DayLine key="day" at={day} />] };
		}
		if (item && ANSWER_KINDS.has(item.kind)) sign();
		// What follows a message the room took while it answered is signed again: it answers that message.
		else if (item?.kind === "user" && turn && turn.id !== item.id) turn.signed = false;
		if (turn) turn.nodes.push(node);
		else out.push(node);
	}
	if (waits) sign();
	if (trailing) {
		// The message that came back not sent keeps the turn it had, and the day over it, so the view stays as it is.
		if (cameBack && reservedTurnId !== null) {
			closeTurn();
			const day = dayLines([...items, { kind: "user", id: reservedTurnId, text: "", ts: cameBack.sentAt }], writtenBefore).get(reservedTurnId);
			turn = { id: reservedTurnId, nodes: [...(day === undefined ? [] : [<DayLine key="day" at={day} />]), trailing] };
		} else if (turn) (turn as { id: string; nodes: ReactNode[] }).nodes.push(trailing);
		else out.push(trailing);
	}
	closeTurn();
	return out;
}

/** How much of the box still shows what was said before once a message is sent. */
const KEEPS_ABOVE = 0.28;
/** The sent message and the first lines of its answer have at least this much of the box. */
const SENT_NEEDS = 0.62;

/** The turn with room for its answer, in a room or in its frame (kept-messages.tsx). */
const reservedTurn = (box: HTMLElement): HTMLElement | null => box.querySelector<HTMLElement>(":is(:scope, .kept-messages) > .transcript-turn.reserved");

/** The sent message's row, in the reserved turn. */
const sentRow = (box: HTMLElement): HTMLElement | null => reservedTurn(box)?.querySelector<HTMLElement>(":scope > .bubble-row.user") ?? null;

/** Where something in the chat begins, from the chat's top. */
const topIn = (box: HTMLElement, it: Element): number => box.scrollTop + it.getBoundingClientRect().top - box.getBoundingClientRect().top;

/** The room's name floats over the box's top: this much of it is not for reading (the style's scroll-padding-top). */
const underName = (box: HTMLElement): number => Number.parseFloat(getComputedStyle(box).scrollPaddingTop) || 0;

/**
 * How far under the box's top edge the chat before a sent message ends. The end of the last answer stays in view over the
 * message, as in a conversation, instead of an empty page with the message alone at its top; a long message has that room itself.
 */
function keptAbove(box: HTMLElement): number {
	const message = sentRow(box);
	const height = box.clientHeight;
	return Math.round(Math.max(underName(box), Math.min(height * KEEPS_ABOVE, height * SENT_NEEDS - (message?.offsetHeight ?? 0))));
}

/** The scroll position that brings the end of what stands above the sent message to its place, in whole pixels, as a scroll position is. */
const sentStop = (box: HTMLElement, above: Element): number => Math.max(0, Math.ceil(box.scrollTop + above.getBoundingClientRect().bottom - box.getBoundingClientRect().top - keptAbove(box) - 0.001));

/**
 * Sizes the sent message's reserved turn so the glide to the bottom stops
 * with the bottom of what sits above the message (an answer's copy row, a
 * failure line, a steps card) at its place under the box's top edge
 * (keptAbove), whatever gap that item keeps. `at`: the scroll position to end at instead, for a turn whose content
 * changed.
 */
export function fitReservedTurn(box: HTMLElement, at?: number): void {
	const turn = reservedTurn(box);
	const above = turn?.previousElementSibling;
	if (!turn || (!above && at === undefined)) return;
	// A scroll position is whole pixels and the browser rounds a fractional
	// scroll range to the nearest one, so the stop is that position rounded up
	// (sentStop), and the lift
	// makes the range reach just under half a pixel past it: it still rounds
	// to the stop when what is above settles by under a pixel after the send
	// (the end of a steps card's fold). Worked out from the boxes' positions:
	// the box's scroll sizes are rounded too.
	const edges = box.getBoundingClientRect();
	const { paddingTop: top, paddingBottom: bottom } = getComputedStyle(box);
	const paddingTop = Number.parseFloat(top) || 0, paddingBottom = Number.parseFloat(bottom) || 0;
	const stop = at ?? sentStop(box, above!);
	const own = turn.getBoundingClientRect();
	const lift = edges.bottom + (stop - box.scrollTop) - own.bottom - paddingBottom + 31 / 64 + own.height - (edges.height - paddingTop - paddingBottom);
	turn.style.setProperty("--reserved-turn-lift", `${lift}px`);
}

/**
 * Where a task's answer that came by itself, whole, is read: right under what was said last, in the space kept there, and
 * nothing moves. Where it doesn't fit, the chat goes up by what is missing, never past the turn's own beginning. The turn
 * keeps only the space down to the view's end. The scroll position it is read at.
 */
function fitTaskTurn(box: HTMLElement): number {
	const turn = box.querySelector<HTMLElement>(":scope > .transcript-turn.reserved");
	if (!turn) return box.scrollTop;
	const { paddingTop, paddingBottom } = getComputedStyle(box);
	const under = Number.parseFloat(paddingBottom) || 0, whole = box.clientHeight - (Number.parseFloat(paddingTop) || 0) - under;
	const from = box.scrollTop;
	turn.style.setProperty("--reserved-turn-lift", `${-whole}px`);
	const rect = turn.getBoundingClientRect(), top = box.scrollTop + rect.top - box.getBoundingClientRect().top;
	const shows = Math.ceil(top + rect.height + under - box.clientHeight), begins = Math.floor(top - underName(box) - ANSWER_FROM_TOP_PX);
	const to = Math.max(0, Math.min(Math.max(from, shows), begins));
	turn.style.setProperty("--reserved-turn-lift", `${to + box.clientHeight - under - top - whole + 31 / 64}px`);
	box.scrollTop = from;
	return to;
}

/** What is shown of a chat's end with a line of a word or two under it still counts as seen. */
const END_SEEN_PX = 48;

/** Whether the last words of this turn are in view, whatever space is kept under them. A chat that isn't laid out counts as at its end. */
function endSeen(box: HTMLElement, turnId: string | undefined): boolean {
	const turn = turnId === undefined || box.clientHeight === 0 ? null : box.querySelector(`:scope > [data-turn="${CSS.escape(turnId)}"]`);
	return !turn || Math.max(...[...turn.children].map((each) => each.getBoundingClientRect()).filter(({ height }) => height > 0).map(({ bottom }) => bottom)) <= box.getBoundingClientRect().bottom + END_SEEN_PX;
}

const turnedBack = (item: ChatItem): boolean => item.kind === "tool" && typeof item.result === "string" && item.result.startsWith(NOT_TAKEN);

export const TranscriptItems = memo(function TranscriptItems({
	items: given,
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
	taskRuns = null,
	stepsElsewhere = false,
	earlierStepsLater = false,
	queuedSlot = null,
	edit,
	earlierPart = false,
	failedBelow = false,
	cameBack,
	deletable,
	later,
	writtenBefore,
	byId,
	byName,
}: TranscriptItemsProps) {
	const items = useMemo(() => (renderItem ? given : foldCalls(given.some(turnedBack) ? given.filter((item) => !turnedBack(item)) : given)), [given, renderItem]);
	const answeredBy = byId && !renderItem ? byName ?? byId : null;
	const room = useMemo(() => (answeredBy === null ? null : { id: byId!, name: answeredBy }), [byId, answeredBy]);
	// A live card or thinking row already says the room works, also between a thought and what comes of it: the line of its own shows only before anything has arrived.
	const last = items[items.length - 1];
	// While the AI is asked again the live line says so; the note itself is for those who come in on it.
	const retry = !renderItem && showThinkingIndicator && !turnStatusLine && last?.kind === "system" && isRetryNote(last.text) ? last.text : undefined;
	// An answer that has begun with no word yet leaves the card the last thing to be seen.
	const seen = last?.kind === "assistant" && !last.text ? items.at(-2) : last;
	const cardSaysIt = !renderItem && !!seen && (seen.kind === "tool" || seen.kind === "approval" || seen.kind === "thinking");
	const thinking = turnStatusLine ? (
		<div key="thinking-row" className="thinking-row turn-status-line" role="status">
			{turnStatusLine !== CANT_SEE_WORK && <span className="thinking-dot" aria-hidden="true" />}
			<span>{turnStatusLine}</span>
		</div>
	) : taskRuns ? <WorkLine key="thinking-row" words={taskRuns} /> : showThinkingIndicator && !cardSaysIt ? <WaitingWords key="thinking-row" since={(retry ? [...items].reverse().find((item) => item.kind === "user") : last?.kind === "user" ? last : undefined)?.ts} retry={retry && said(retry)} /> : null;
	const rest = busy && !renderItem && !earlierPart && !thinking && last?.kind === "assistant" && last.streaming && last.text ? <RestToCome key="rest" written={last.text.length} /> : null;
	// By its own name it stays what it is as more comes before it.
	const trailing = thinking || rest || queuedSlot ? <Fragment key="trailing">{thinking}{rest}{queuedSlot}</Fragment> : null;
	const runningSteps = useMemo(() => runningAnswerSteps(items, busy), [items, busy]);
	if (empty) return <>{emptySlot ?? null}{trailing}</>;
	const nodes: IndexedNode[] = renderItem
		? items.map((it, index) => ({ index, node: renderItem(it, index, items) }))
		: renderTranscript(retry ? items.slice(0, -1) : items, busy, onResolveApproval, onApprovalPreview, pendingConsultIds, onOpenTaskArtifact, attachmentAccess, failureLineActions, answerDrawnAtOnceId, stepsElsewhere, edit, queuedSlot !== null, teamNotes, earlierStepsLater, earlierPart, failedBelow, deletable, learnedLines, forgottenRows);
	// A node holds the items from its own up to the next node's: the first new answer may have folded into a card.
	const newAt = newFrom ? items.findIndex((item) => item.id === newFrom) : -1;
	let newNode = -1;
	if (newAt >= 0) for (let at = 0; at < nodes.length && nodes[at].index <= newAt; at++) newNode = at;
	// The steps of that answer are new with it.
	while (newNode > 0 && items.slice(nodes[newNode - 1].index, nodes[newNode].index).every((item) => item.kind === "tool" || item.kind === "thinking" || item.kind === "approval")) newNode -= 1;
	const marked = newNode >= 0
		? nodes.map((each, at) => (at === newNode ? { ...each, node: <Fragment key={`new-${newFrom}`}><div className="new-since" role="separator">New</div>{each.node}</Fragment> } : each))
		: nodes;
	return <AnsweringRoom.Provider value={room}><AnswerRoom.Provider value={room?.id ?? null}><RunningAnswerSteps.Provider value={runningSteps}>{groupIntoTurns(items, marked, trailing, reservedTurnId, edit, answeredBy, thinking !== null && !turnStatusLine, later, writtenBefore, cameBack)}</RunningAnswerSteps.Provider></AnswerRoom.Provider></AnsweringRoom.Provider>;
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
	/** When that draft was begun, if it was put away since. */
	initialDraftBegun?: number;
	draftResetKey?: string | number;
	/** Told the room on the box's label, by its id, or null, on each change. */
	onAskingChange?: (roomId: string | null) => void;
	/** What the words the box is filled with answer (draftResetKey). */
	initialAnswers?: BoxAnswer | null;
	/** What the restored draft replies to. */
	initialQuotes?: readonly ReplyQuote[];
	/** Told the long job's question the box answers, or null for the room, on each change. */
	onAnswersChange?: (question: BoxAnswer | null) => void;
	/** Sends the words as the question's answer. */
	onAnswer?: (question: BoxAnswer, text: string) => boolean;
	/** The question the words answered is no longer asked: they are the room's now. */
	onQuestionGone?: () => void;
	mention?: MentionSupport;
	statusSlot?: ReactNode;
	rightActions?: ReactNode;
	/** Files UI slice: the staged-attachment chip row, rendered above the textarea. */
	stagingSlot?: ReactNode;
	/** Files UI slice: ready attachments make an empty-text send legal (the note alone rides). */
	allowEmptySend?: boolean;
	/** What a message with these files has to wait for (send-waits.ts), or null. Sent meanwhile, it goes once that is over. */
	sendWaits?: string | null;
	/** The files in the box, on their way in or there. */
	files?: ReadonlyArray<{ stageId: string }>;
	/** Counts the files that could not be added. */
	filesNotIn?: number;
	/** Counts the person's Stops: a message that waited through one goes only when it is sent again. */
	stops?: number;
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
	/** Dictation and talking, where voice is offered (voice/use-voice.tsx). */
	voice?: ComposerVoice;
	/** The room this box writes to, by its id, for a message sent before the room is ready (held-send.ts). */
	roomId?: string | null;
	/** The room is still opening: Enter or Send keeps the message, which goes out by itself once the room is ready. */
	opening?: boolean;
	/** The room can't take what was held as the person meant it, such as with a question waiting that a message would answer: it stays in the box. */
	holdOff?: boolean;
	/** Sends what was held for the room once it is ready (App.tsx sendHeld). */
	onSendHeld?: SendHeld;
	/** The room's held message whose words Edit put in the box. */
	heldEdit?: string | null;
	/** A message sent now waits its turn, unless the chord sends it. */
	waitsItsTurn?: boolean;
	/** The message this person sent last, which a new saved prompt starts with. */
	lastSaid?: string;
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

/** A press anywhere in the box that is no control of its own puts the cursor in it, where it last was. */
function pressInBox(event: ReactMouseEvent<HTMLElement>, field: HTMLTextAreaElement | null): void {
	const pressed = event.target as Element;
	if (event.button !== 0 || !field || !event.currentTarget.contains(pressed)) return;
	const own = pressed.closest('button, a, input, textarea, select, label, summary, [contenteditable], [tabindex], [role]:not([role="status"])');
	if (own && event.currentTarget.contains(own)) return;
	event.preventDefault();
	field.focus();
}

/** So long after Stop went the call button in its place takes no press. */
const CALL_AFTER_STOP_MS = 1000;

const NO_FILES: ReadonlyArray<{ stageId: string }> = [];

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
	initialDraftBegun,
	draftResetKey,
	onAskingChange,
	initialAnswers,
	initialQuotes,
	onAnswersChange,
	onAnswer,
	onQuestionGone,
	mention,
	statusSlot,
	rightActions,
	stagingSlot,
	allowEmptySend = false,
	sendWaits = null,
	files = NO_FILES,
	filesNotIn = 0,
	stops = 0,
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
	voice,
	roomId = null,
	opening = false,
	holdOff = false,
	onSendHeld,
	heldEdit = null,
	waitsItsTurn = false,
	lastSaid = "",
}: ComposerInputProps) {
	// The box draws again once the page hears which server it is on.
	useRemoteClientContext();
	// A word names a room by its id's start only once the server has said it is
	// this computer: a shared server's ids are random, and the page may be on one
	// until that answer comes, or after a first read failed.
	const idsByStart = knownRemoteClientContext() !== null && !mayBeOnSharedServer();
	const [draft, setDraft] = useState(() => withoutHeld(roomId, initialDraftValue ?? ""));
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
	const askedRooms = mention ? labelledRooms(asking, mention.candidates, mention.currentRoomId) : [];
	const askingGone = !!asking && (askedRooms.length === 0 || askedRooms.some((room) => room.name === null));
	useEffect(() => {
		onAskingChange?.(asking);
	}, [asking, onAskingChange]);
	// What the message replies to is a part of it: with a quote and no word yet, Enter answers no question.
	const quotes = useBoxQuotes();
	const boxHolds = boxHasText || !!asking || quotes.length > 0;
	useEffect(() => {
		onBoxHoldsChange?.(boxHolds);
	}, [boxHolds, onBoxHoldsChange]);
	const boxEmpty = draft === "" && !asking && quotes.length === 0;
	// The call button comes where Stop stood: a second press meant for Stop must not start a call.
	const stopWentAt = useRef(-Infinity);
	useEffect(() => { if (stopVisible) return () => { stopWentAt.current = performance.now(); }; }, [stopVisible]);
	const notMeantAsCall = (event: ReactMouseEvent) => { if (performance.now() - stopWentAt.current < CALL_AFTER_STOP_MS && (event.target as Element).closest(".voice-talk-btn")) event.stopPropagation(); };
	// Whom the words go to while a long job asks: the label's room and a note say it themselves.
	const forJob = useBoxAnswer(boxHasText, draftResetKey, { hasText: !!initialDraftValue?.trim(), answers: initialAnswers ?? null });
	const { answers } = forJob;
	const roomOnly = !!stagingSlot || draft.startsWith("/");
	const goesToJob = !!answers && !asking && !noting && !roomOnly && quotes.length === 0;
	// Before the next key: an Enter pressed right after the first letter goes where the line says.
	useLayoutEffect(() => { onAnswersChange?.(answers); }, [answers, onAnswersChange]);
	useLayoutEffect(() => () => onAnswersChange?.(null), [onAnswersChange]);
	// The room's messages offer Reply for as long as its box can take one.
	useEffect(() => (roomId && !keysOff ? openReplyBox(roomId, () => { textareaNodeRef.current?.focus(); }) : undefined), [roomId, keysOff]);
	useLayoutEffect(() => () => setBoxQuotes(), []);
	useLayoutEffect(() => (roomId ? boxStands(roomId) : undefined), [roomId]);
	const questionGone = useQuestionGone(boxHasText ? answers : null);
	useEffect(() => {
		if (!questionGone) return;
		forJob.letGo();
		onQuestionGone?.();
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [questionGone]);
	// An empty box is the room's, as always, and says nothing about it.
	const goesLine = questionGone || asking || noting || !(answers ?? (boxHasText ? forJob.standing : null)) ? null : (
		<div className="composer-edit-line composer-goes">
			<span role="status">{goesToJob ? <>Your answer to “{answers!.name}”</> : roomOnly && stagingSlot ? "Goes to the room, as it has a file" : "Goes to the room"}</span>
			{goesToJob ? (
				<button type="button" className="rs-btn rs-btn-sm rs-btn-quiet" onClick={() => { forJob.toRoom(); textareaNodeRef.current?.focus(); }}>Write to the room instead</button>
			) : !roomOnly && forJob.standing && (
				<button type="button" className="rs-btn rs-btn-sm rs-btn-quiet" disabled={sendUnavailable} onClick={() => { if (onAnswer?.(forJob.standing!, draft)) setDraft(""); textareaNodeRef.current?.focus(); }}>Send as your answer</button>
			)}
		</div>
	);
	const [mentionIndex, setMentionIndex] = useState(0);
	// §8.3: the visible rejection when a composer @-mention is attempted while a
	// consult card is docked. Cleared on the next keystroke so it never lingers.
	const [consultGateNotice, setConsultGateNotice] = useState<string | null>(null);
	// Esc dismisses the popover for the current trigger; any further typing
	// (onChange) clears this so it reopens.
	const [mentionDismissed, setMentionDismissed] = useState(false);
	// The notice the box has changed since, which no longer shows; one there when the box is made belongs to the box before it.
	const [noticeDone, setNoticeDone] = useState<number | null>(() => notice?.key ?? null);
	// One that came together with the words the box is filled with is about them, so their arrival doesn't end it.
	const noticeWithFill = useRef<number | null>(null);
	const lastNotice = useRef<number | null>(notice?.key ?? null);
	const noticeShown = notice && notice.key !== noticeDone ? said(notice.words) : null;
	// The draft as it was when an input method began composing, or null while none composes.
	const composeFromRef = useRef<string | null>(null);
	const textareaNodeRef = useRef<HTMLTextAreaElement | null>(null);
	// Caret to restore after a programmatic draft edit (a room picked or labelled).
	const pendingCaretRef = useRef<number | null>(null);
	/** Where the marked words end that start at the pending caret: a blank of a saved prompt. Tab goes on to its next one. */
	const pendingEndRef = useRef<number | null>(null), fillsBlanksRef = useRef(false);
	// Asking a room needs a question, files attached or not: files do not go with it.
	const awaitingQuestion = !!asking && !draft.trim();
	// Sent while its files are on their way in, or while the room can't take files: it waits here with the words it was
	// pressed on. Other words, another room on the label or "Don't send" take that back, and so does what is put to it
	// afterwards, a file or an answer it replies to: only what stood there at the press may go by itself.
	const [pressed, setPressed] = useState<{ room: string | null | undefined; draft: string; filesNotIn: number; stops: number; holdOff: boolean; with: readonly unknown[] } | null>(null);
	const goesAlong = [...quotes, ...files.map((file) => file.stageId)];
	const [notSent, setNotSent] = useState<{ draft: string; words: string } | null>(null);
	const canWait = sendWaits !== null && !asking && !noting;
	const addedSince = pressed !== null && goesAlong.some((each) => !pressed.with.includes(each));
	const waiting = pressed !== null && pressed.draft === draft && !addedSince && !asking && !noting;
	const queueRefused = !canWait && draft.trim() ? queueRefusal?.(draft, asking) ?? null : null;
	// While the room opens Send takes a message as Enter does: one of words alone waits above the box (held-send.ts), one
	// with files in it.
	const holds = opening && !!roomId && !asking && !noting && !stagingSlot;
	const sendOff = sendUnavailable && !holds && !(opening && canWait);
	// A note goes by itself, whatever the answer does: only its words and its send on the way decide.
	const sendDisabled = noting ? noteSending || !draft.trim() : sendOff || askingGone || awaitingQuestion || waiting || !!queueRefused || (!draft.trim() && !allowEmptySend);
	// The keys that send at once, for words that would wait: an answer to a job never does.
	const chordHint = waitsItsTurn && !noting && !goesToJob && !canWait ? sendsNowHint(isTouchScreen() ? "touch" : isMacPlatform() ? "mac" : "windows") : null;
	const sendButtonTitle = noting ? notes!.words.send : holds ? sendsWhen("the room is open") : sendOff ? sendTitle : askingGone ? ROOM_GONE : awaitingQuestion ? TYPE_QUESTION : queueRefused ?? (waiting && sendWaits ? sendsWhen(sendWaits) : chordHint ? `${sendTitle}, ${chordHint}` : sendTitle);
	// A later '@' word that names one room: the line above the box says how to ask it; the message still goes to this room.
	const laterRoom = mention && !asking && !noting ? laterMentionRoom(draft, mention.candidates, mention.currentRoomId, idsByStart) : null;

	// Mention popover state. The interactive picker opens only when a trigger is
	// active, no room is on the box, the room is not busy, it has not been
	// dismissed, and at least one room matches, so an unmatched '@' never traps
	// Enter. While busy a trigger shows only the disabled affordance (with a
	// title).
	// With a room on the label an @ anywhere names one more to ask along with it, up to the most a round table takes.
	const nextRoom = !!mention?.several && !!asking && !noting;
	const tableFull = nextRoom && askedRooms.length >= ROUND_TABLE_MAX_ROOMS;
	const roomsLeft = (mention?.candidates ?? []).filter((room) => !askedRooms.some((asked) => asked.id === room.id));
	const rawTrigger = nextRoom ? detectNextRoom(draft, caret) : mention && !asking && !noting ? detectMentionQuery(draft, caret) : null;
	const mentionQuery = mention && !mention.busy && !mentionDismissed && !tableFull ? rawTrigger : null;
	const mentionMatches: MentionCandidateRoom[] = mention && mentionQuery
		? filterMentionCandidates(roomsLeft, mentionQuery.query, mention.currentRoomId, idsByStart)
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
	const [skillLibrary, setSkillLibrary] = useState<{ roomId: string; entries: SkillPickEntry[]; prompts: SavedPrompt[] | null } | null>(null);
	// Closed: its entries go in the same render, so an opening right after shows only its own answer, never the last one's.
	if (!skillListWanted && skillLibrary !== null) setSkillLibrary(null);
	useEffect(() => {
		if (!skillListWanted || !skillRoomId) return;
		let current = true;
		const skills = Promise.all([fetchSkills(), fetchPersistentRoomSkillSettings(skillRoomId)]).then(([library, room]) => skillPickEntries(library, room.skills)).catch(() => []);
		// The saved prompts stand after them (saved-prompts.tsx); null where there are none to have, as on a shared server.
		const prompts = mayBeOnSharedServer() ? null : fetchSavedPrompts().catch(() => null);
		void Promise.all([skills, prompts]).then(([entries, saved]) => {
			// An answer for a room the person has left, or a list closed since, is dropped.
			if (current) setSkillLibrary({ roomId: skillRoomId, entries, prompts: saved });
		});
		return () => {
			current = false;
		};
	}, [skillListWanted, skillRoomId]);
	const skillMatches = skillListWanted && skillLibrary?.roomId === skillRoomId ? filterSkillPicks(skillLibrary.entries, skillQuery!) : [];
	const savedPrompts = skillListWanted && skillLibrary?.roomId === skillRoomId ? skillLibrary.prompts : null;
	const promptMatches = savedPrompts ? fittingPrompts(savedPrompts, skillQuery!) : [];
	const promptsToEdit = savedPrompts !== null && offersToSave(skillQuery!);
	const slashRows = skillMatches.length + promptMatches.length + (promptsToEdit ? 1 : 0);
	const skillOpen = slashRows > 0;
	const activeSkillIndex = skillOpen ? Math.min(skillIndex, slashRows - 1) : 0;
	const [promptsWindow, setPromptsWindow] = useState<{ prompts: SavedPrompt[]; words: string } | null>(null);
	useEffect(() => {
		setSkillIndex(0);
	}, [skillQuery]);

	const fittedRef = useRef<FittedBox | null>(null);
	const [tall, setTall] = useState(false);
	const widthSeenRef = useRef<ResizeObserver | null>(null);
	const setTextareaNode = useCallback((node: HTMLTextAreaElement | null) => {
		if (node) keepDraftOutOfPage(node);
		// Less room, a file opened beside the chat, makes the same words take more lines: without this the last of them stood out of sight.
		widthSeenRef.current?.disconnect();
		widthSeenRef.current = null;
		if (node && typeof ResizeObserver !== "undefined") {
			// In the next picture, so that the chat above learns of the new height in the same one.
			widthSeenRef.current = new ResizeObserver(() => requestAnimationFrame(() => {
				if (node.value === "" || !node.isConnected || !fittedRef.current || fittedRef.current.width === node.clientWidth) return;
				fittedRef.current = fitBox(node, fittedRef.current);
				if (node.scrollHeight > ONE_LINE_PX) setTall(true);
			}));
			widthSeenRef.current.observe(node);
		}
		textareaNodeRef.current = node;
		assignRef(textareaRef, node);
	}, [textareaRef]);

	// Before the browser paints and takes the next key: a key typed as the room opens lands in its box, after these words.
	useLayoutEffect(() => {
		landHeld(roomId, initialDraftValue ?? "");
		setBoxQuotes(withoutHeldQuotes(roomId, initialQuotes));
		setDraft(withoutHeld(roomId, initialDraftValue ?? ""));
		setAsking(initialAsking ?? null);
		setNote(initialNote ?? NO_NOTE);
		draftPlaced(initialDraftBegun);
		fillsRef.current++;
		noticeWithFill.current = notice && notice.key !== lastNotice.current ? notice.key : null;
		setNoteSending(false);
		setNoteFailed(null);
		setMentionDismissed(false);
		setSkillDismissed(false);
		setPressed(null);
		const back = withoutHeld(roomId, initialDraftValue ?? "");
		setNotSent((back.trim() || files.length) && leftWaiting(roomId, back) ? { draft: back, words: NOT_SENT } : null);
	}, [draftResetKey]);

	// A room that just opened is there to be typed into: focus the composer
	// once per draft reset (mount, room change, a sent message) with the caret
	// after any restored draft. Never when something outside the composer
	// holds focus (a modal's field, an approval card) so a re-render can't
	// steal it; the composer's own controls (the Send button just clicked)
	// hand focus back. Never on touch devices, where focusing pops the
	// keyboard over the room, unless the box of the frame before had it. The caret goes after the draft this reset
	// installs (the DOM still shows the previous value at this point).
	useLayoutEffect(() => {
		const el = textareaNodeRef.current;
		if (!el) return;
		const takenOn = takesKeysOn();
		if (!takenOn && typeof window.matchMedia === "function" && window.matchMedia("(hover: none)").matches) return;
		const active = document.activeElement;
		if (active && active !== document.body && active !== el && !active.closest(".composer-box")) return;
		const words = withoutHeld(roomId, initialDraftValue ?? "");
		// The same words put back while they are being written, as a reminder came: the next key goes where the last one did.
		if (active === el && el.value === words) return;
		el.focus();
		el.setSelectionRange(words.length, words.length);
		setCaret(words.length);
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
	useLayoutEffect(() => {
		const el = textareaNodeRef.current, before = fittedRef.current?.words ?? "";
		if (el) fittedRef.current = fitBox(el, fittedRef.current);
		// The words before these went off by themselves, a question asked from the small window: what waits is measured on one line again.
		if (tall && draft !== "" && before.length > draft.length + 1 && before.endsWith(draft)) return setTall(false);
		// Words that need more than their one line take the box's whole width, with the marks under them; and keep it until the box is empty, as less room beside the marks would make them jump back and forth.
		setTall((was) => (draft === "" ? false : was || draft.includes("\n") || (el !== null && el.scrollHeight > ONE_LINE_PX)));
	}, [draft, tall]);

	// Restore the caret after picking or labelling a room rewrote the draft.
	useLayoutEffect(() => {
		const el = textareaNodeRef.current;
		if (!el || pendingCaretRef.current == null) return;
		const pos = pendingCaretRef.current;
		pendingCaretRef.current = null;
		el.focus();
		el.setSelectionRange(pos, pendingEndRef.current ?? pos);
		pendingEndRef.current = null;
		setCaret(pos);
	}, [draft, asking]);

	useEffect(() => setComposerEmpty(boxEmpty), [boxEmpty]);
	// The box changed: a notice about what it held before no longer applies.
	// eslint-disable-next-line react-hooks/exhaustive-deps
	useEffect(() => {
		const arrived = noticeWithFill.current;
		noticeWithFill.current = null;
		if (arrived === null || arrived !== notice?.key || draft !== (initialDraftValue ?? "")) setNoticeDone(notice?.key ?? null);
	}, [draft, asking]);
	useLayoutEffect(() => { lastNotice.current = notice?.key ?? null; }, [notice?.key]);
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

	// One more room for the label: its @ word leaves the question.
	const addRoom = (room: MentionCandidateRoom, text: string, at: { start: number; caret: number }) => {
		const rest = draftAfterNextRoom(text, at, room.displayName);
		pendingCaretRef.current = rest.caret;
		setMentionDismissed(false);
		setAsking((now) => withRoom(now, room.id));
		setDraft(rest.text);
	};
	const selectMention = (room: MentionCandidateRoom) => {
		if (nextRoom && mentionQuery) {
			addRoom(room, draft, mentionQuery);
			return;
		}
		const rest = draftAfterPick(draft);
		pendingCaretRef.current = Math.max(0, caret - (draft.length - rest.length));
		setMentionDismissed(false);
		setAsking(room.id);
		setDraftKeepingPicks(rest);
	};

	// A person picked, or everyone: "@Name " in the @ word's place. At the draft's start it makes the draft a note.
	const selectPerson = useCallback((person: MentionPerson) => {
		if (!personQuery) return;
		const picked = draftAfterPersonPick(draft, personQuery, person, note.picks);
		pendingCaretRef.current = picked.caret;
		setMentionDismissed(false);
		setNote((now) => ({ ...now, picks: picked.picks }));
		setDraft(picked.text);
	}, [draft, personQuery, note.picks]);

	// A skill picked from the "/" list: what was typed becomes "/name ", the caret after it.
	const selectSkill = useCallback((entry: SkillPickEntry) => {
		const picked = draftAfterSkillPick(draft, caret, entry.name);
		pendingCaretRef.current = picked.caret;
		setSkillDismissed(false);
		setDraft(picked.draft);
	}, [draft, caret]);
	/** A saved prompt takes the "/" word's place, to be read and changed before it is sent. */
	const selectPrompt = (prompt: SavedPrompt) => {
		// One that begins with "@" and a room's name goes to that room, as when it is typed: also where it is nothing else.
		const labelled = mention && !mention.busy && !asking && !noting ? roomsAskedAtStart("", /^@\S+(?:\s+@\S+)*$/.test(prompt.text) ? `${prompt.text} ` : prompt.text, mention.candidates, mention.currentRoomId, idsByStart, mention.several === true) : null;
		const picked = draftAfterPrompt(draft, caret, labelled?.rest ?? prompt.text);
		if (labelled) setAsking(labelled.rooms);
		pendingCaretRef.current = picked.start;
		pendingEndRef.current = picked.end;
		fillsBlanksRef.current = picked.end > picked.start;
		setDraft(picked.draft);
	};
	/** The window that saves one starts with what stands in the box, else with the message sent last. */
	const editPrompts = () => {
		const words = withoutSlash(draft, caret);
		pendingCaretRef.current = words.length;
		setDraft(words);
		setPromptsWindow({ prompts: savedPrompts ?? [], words: words.trim() || lastSaid });
	};
	const pickSlashRow = (index: number) => {
		const skill = skillMatches[index], prompt = promptMatches[index - skillMatches.length];
		if (skill) selectSkill(skill);
		else if (prompt) selectPrompt(prompt);
		else editPrompts();
	};

	// Typing in the box. The space after a word at the start that names one
	// room puts that room on the box, unless Esc dismissed the list for it.
	// While an input method composes, the words stay as they are: the label
	// forms once the word is done (`from`, the draft before it began).
	function changeDraft(box: HTMLTextAreaElement, from = draft) {
		const next = box.value;
		const composing = composeFromRef.current !== null;
		const labelled = !composing && mention && !mention.busy && !asking && !noting && !mentionDismissed ? roomsAskedAtStart(from, next, mention.candidates, mention.currentRoomId, idsByStart, mention.several === true) : null;
		if (!mention?.candidates.length) typedEarly(roomId, from);
		const ended = !composing && nextRoom && !tableFull && !mentionDismissed ? endedNextRoom(next, box.selectionStart ?? next.length) : null;
		const more = ended && fitRoom(ended.query, roomsLeft, mention!.currentRoomId, idsByStart);
		// Esc holds while an input method composes, so the word it ends with is judged with Esc's choice.
		if (!composing) {
			setMentionDismissed(false);
			setSkillDismissed(false);
		}
		setConsultGateNotice(null);
		setNoteFailed(null);
		if (ended && more) {
			addRoom(more, next, ended);
			return;
		}
		if (labelled) {
			labelRooms(labelled, box, next);
			return;
		}
		setDraftKeepingPicks(next, box.selectionStart ?? undefined);
		syncCaret(box);
	}
	function labelRooms({ rooms, rest }: { rooms: string; rest: string }, box: HTMLTextAreaElement | null, words: string) {
		pendingCaretRef.current = Math.max(0, (box?.selectionStart ?? words.length) - (words.length - rest.length));
		setAsking(rooms);
		setDraftKeepingPicks(rest);
	}
	// What was typed while the room opened: its first word is read now that the rooms are known.
	const roomsKnown = !!mention?.candidates.length;
	useLayoutEffect(() => {
		if (!roomsKnown || !draft || composeFromRef.current !== null) return;
		const early = takeTypedEarly(roomId);
		const labelled = early && !asking && !noting ? roomsAskedAtStart(early.from, draft, mention!.candidates, mention!.currentRoomId, idsByStart, mention!.several === true) : null;
		if (labelled) labelRooms(labelled, textareaNodeRef.current, draft);
	// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [roomsKnown, draft, roomId]);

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

	// The room comes off the label; with none left the text stays, and goes to this room.
	const stopAsking = useCallback((roomId: string) => {
		setAsking((now) => withoutRoom(now, roomId));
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
			setConsultGateNotice(null);
		}
	}, [mention, asking, draft]);

	const submitDraft = useCallback(() => {
		if (holds) {
			if (!draft.trim()) return;
			holdSend(roomId, draft, { answers: goesToJob ? answers : null, replaces: heldEdit });
			setDraft("");
			return;
		}
		if (sendDisabled) {
			// An ordinary message is kept until the room is open; a question to another room isn't, so the box says so.
			if (asking && opening && !askingGone && !awaitingQuestion) setConsultGateNotice(ASK_WHILE_OPENING);
			return;
		}
		if (noting) {
			void sendNote();
			return;
		}
		if (asking) {
			askRoom(false);
			return;
		}
		if (canWait) {
			setNotSent(null);
			keepsWaiting(roomId, draft);
			setPressed({ room: roomId, draft, filesNotIn, stops, holdOff, with: goesAlong });
			return;
		}
		const accepted = onSend(draft);
		if (accepted) {
			setDraft("");
		}
	// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [draft, onSend, sendDisabled, asking, askRoom, noting, note, notes, noteSending, canWait, filesNotIn, stops, holdOff, holds, roomId, goesToJob, answers, heldEdit, quotes, files, opening, askingGone]);

	// The room is open: "The room is still opening" is over.
	useEffect(() => { if (!opening) setConsultGateNotice((was) => (was === ASK_WHILE_OPENING ? null : was)); }, [opening]);

	// What was pressed goes once nothing holds it. Not when a file it waited for never came, nor past a question asked meanwhile.
	useEffect(() => {
		if (!pressed || pressed.room !== roomId) return;
		const words = addedSince && pressed.draft === draft ? NOT_SENT_ADDED : !waiting ? "" : stops !== pressed.stops ? NOT_SENT : holdOff && !pressed.holdOff ? NOT_SENT_ASKED : filesNotIn !== pressed.filesNotIn ? NOT_SENT_FILE : null;
		if (words === null && (canWait || sendUnavailable || keysOff)) return;
		setPressed(null);
		keepsWaiting(roomId, null);
		if (words !== null) setNotSent(words ? { draft, words } : null);
		else if (onSend(draft)) setDraft("");
		else setNotSent({ draft, words: NOT_SENT });
	}, [pressed, waiting, addedSince, holdOff, filesNotIn, stops, draft, canWait, sendUnavailable, keysOff, onSend, roomId]);

	if (voice) voice.submitRef.current = submitDraft;

	// Enter pressed before the room was ready: each message goes once, in order, when it is, and only to the room itself.
	// With a question waiting here, or the room open elsewhere, the person looks first: they are words in the box again.
	const heldHere = useHeldSends(roomId, true), noConnection = useNoConnection();
	useEffect(() => {
		if (!roomId || heldHere.length === 0 || keysOff || !(holdOff || (!sendUnavailable && !opening))) return;
		const { went, waits } = holdOff ? { went: 0, waits: false } : onSendHeld?.(heldHere) ?? { went: 0, waits: false };
		heldWent(roomId, went);
		if (waits) return;
		dropHeldOf(roomId);
		const left = heldHere.slice(went).map((message) => message.words);
		if (left.length) setDraft((now) => [...left, now].filter((words) => words.trim()).join("\n\n"));
		if (left.length) setBoxQuotes(joinQuotes(...heldHere.slice(went).map((message) => message.quotes), boxQuotes()));
	}, [heldHere, opening, keysOff, holdOff, sendUnavailable, onSendHeld, roomId]);

	// Cmd+Enter on a Mac, Ctrl+Enter elsewhere: now, even through the answer; in an empty box, the first queued message goes now.
	function sendNowByChord() {
		// In a note the chord sends it as Enter does: it never cuts the answer or sends a queued message.
		if (noting) {
			if (!sendDisabled) void sendNote();
			return;
		}
		// A room on the label waits for its question, also with messages queued.
		if (!boxHolds) onSendQueuedNow?.();
		else if (sendOff || askingGone || awaitingQuestion || waiting || queueRefused) return;
		else if (canWait) submitDraft();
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
		// Backspace at the very start of the box takes the last room's label off.
		if (asking && e.key === "Backspace" && e.currentTarget.selectionStart === 0 && e.currentTarget.selectionEnd === 0) {
			e.preventDefault();
			stopAsking(askedRoomsOf(asking).at(-1)!);
			return;
		}
		// The same takes the last quote off, and Esc does with nothing else in the box, before it is a no or a Stop.
		if (quotes.length > 0 && ((e.key === "Backspace" && e.currentTarget.selectionStart === 0 && e.currentTarget.selectionEnd === 0) || (e.key === "Escape" && !draft && !asking && !otherLayerOpen()))) {
			e.preventDefault();
			e.stopPropagation();
			dropBoxQuote(quotes.at(-1)!);
			return;
		}
		if (skillOpen) {
			// As in the "@" list: moving and picking never send the message.
			if (e.key === "ArrowDown") { e.preventDefault(); setSkillIndex((i) => (Math.min(i, slashRows - 1) + 1) % slashRows); return; }
			if (e.key === "ArrowUp") { e.preventDefault(); setSkillIndex((i) => (Math.min(i, slashRows - 1) - 1 + slashRows) % slashRows); return; }
			if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); pickSlashRow(activeSkillIndex); return; }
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
		// A picked prompt's next blank, while there is one ahead: after the last one Tab leaves the box as always.
		if (e.key === "Tab" && !e.shiftKey && fillsBlanksRef.current) {
			const blank = nextBlank(draft, e.currentTarget.selectionEnd);
			fillsBlanksRef.current = blank !== null;
			if (blank) {
				e.preventDefault();
				e.currentTarget.setSelectionRange(blank.start, blank.end);
				return;
			}
		}
		// An empty composer answers the one pending yes/no card; with text in
		// it, Enter sends as always and the card stays.
		// Cmd/Ctrl+Enter is never the card's: in an empty box it sends the first queued message now.
		if (e.key === "Escape" && otherLayerOpen()) return;
		if (keyboardApproval && boxEmpty && !e.shiftKey && !(e.key === "Enter" && chordHeld(e.nativeEvent)) && (e.key === "Enter" || e.key === "Escape")) {
			e.preventDefault();
			e.stopPropagation();
			// A key still held down from elsewhere, as the box took the keys, answers nothing.
			if (e.nativeEvent.repeat) return;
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
			if (!boxHolds && !stagingSlot && !allowEmptySend && askPanelEnter()) return;
			submitDraft();
			return;
		}
		if (e.key === "Escape" && onEscapeStop?.()) e.preventDefault();
	}

	function handleComposerPaste(e: ClipboardEvent<HTMLTextAreaElement>) {
		// A note is words only: a pasted file is not taken, and its words, if any, paste as words.
		if (onPasteFiles && !noting) takePastedFiles(e, onPasteFiles);
	}

	return (
		<>
		{/* Above the box, outside it: a line about the message, never a line of it. */}
		{noticeShown && <div className="composer-edit-line" role="status" data-notice={notice?.mark}>{noticeShown}</div>}
		{waiting ? (
			<div className="composer-edit-line composer-goes">
				<span role="status">{sendWaits ? `${sendsWhen(sendWaits)}.` : "Sending…"}</span>
				<button type="button" className="rs-btn rs-btn-sm rs-btn-quiet" onClick={() => { setPressed(null); keepsWaiting(roomId, null); textareaNodeRef.current?.focus(); }}>Don't send</button>
			</div>
		) : notSent?.draft === draft && !noticeShown && <div className="composer-edit-line" role="alert">{notSent.words}</div>}
		{laterRoom && <div className="composer-ask-hint" role="status">{askHint(laterRoom.displayName)}</div>}
		{tableFull && rawTrigger && !mentionDismissed && <div className="composer-ask-hint" role="status">{said(ROUND_TABLE_FULL)}</div>}
		{askingGone && <div className="composer-room-gone" role="status">{`${ROOM_GONE}.`}</div>}
		{/* Before it goes, who reads the note: the box holds it, so this line is its hint. A refused send takes its place
		    until the next edit, so the line never says the note will go beside the line saying it didn't. */}
		{noteFailed ? <div className="composer-edit-line composer-note-failed" role="alert">{noteFailed}</div> : noteLine && <div className="composer-edit-line composer-note-line" role="status">{noteLine}</div>}
		<HeldBubbles messages={heldHere} noConnection={noConnection} onEdit={(words) => { setDraft((now) => [words, now].filter((each) => each.trim()).join("\n\n")); textareaNodeRef.current?.focus(); }} />
		{goesLine}
		{roomId && (boxHasText || voice?.panel) && <UnsavedLine roomId={roomId} />}
		{/* A call is a strip on the box, which stays as it is. */}
		{voice?.panel}
		<div className={`composer-box${noting ? " composer-box-note" : notes ? " composer-box-notes" : ""}${tall || quotes.length > 0 ? " is-tall" : ""}`} onMouseDown={(e) => pressInBox(e, textareaNodeRef.current)}>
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
			{skillOpen && (
				<SkillPickList entries={skillMatches} activeIndex={activeSkillIndex} heading={SAVED_PROMPTS} onHover={setSkillIndex} onSelect={selectSkill}>
					<SavedPromptRows prompts={promptMatches} from={skillMatches.length} activeIndex={activeSkillIndex} hasAny={(savedPrompts?.length ?? 0) > 0} onHover={setSkillIndex} onSelect={selectPrompt} onEdit={promptsToEdit ? editPrompts : undefined} />
				</SkillPickList>
			)}
			{promptsWindow && <SavedPromptsWindow {...promptsWindow} onClose={() => { setPromptsWindow(null); textareaNodeRef.current?.focus(); }} />}
			{consultGateNotice && <div className="composer-consult-gate" role="status">{consultGateNotice}</div>}
			<BoxQuotes room={roomId} staysHere={noting ? "The people in the room see your words without this." : asking && !askingGone ? `${askedRooms.length > 1 ? "The other rooms don't" : `${askedRooms[0]!.name ?? ANOTHER_ROOM} doesn't`} see this.` : null} />
			{stagingSlot}
			{noting && stagingSlot && <div className="composer-note-files" role="note">{notes!.words.filesStay}</div>}
			<div className="composer-input">
				{askedRooms.length > 0 && (
					<span className="composer-asking-rooms">
						{askedRooms.map(({ id, name }, at) => {
							const shown = name ?? ANOTHER_ROOM;
							return (
								<span key={id} className="composer-asking">
									<span className="composer-asking-name">{at === 0 ? askingWords(shown) : shown}</span>
									<button type="button" className="composer-asking-off" aria-label={`Don't ask ${shown}`} title={`Don't ask ${shown}`} onClick={() => stopAsking(id)}>×</button>
								</span>
							);
						})}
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
					placeholder={nextRoom && askedRooms.length === 1 && !askingGone && roomsLeft.length > 1 ? `${placeholder} @ ${ADDS_A_ROOM}` : placeholder}
					rows={1}
					spellCheck={false}
				/>
			</div>
			<div className="composer-box-bottom">
				{voice?.bar ?? <div className="composer-box-status">{statusSlot}</div>}
				<div className="composer-box-controls" onClickCapture={notMeantAsCall}>
					{!voice?.bar && boxHasText && chordHint && <span className="composer-chord">{chordHint}</span>}
					{!voice?.bar && (rightActions || voice) && <div className="composer-actions">{rightActions}{voice?.microphone}</div>}
					{voice?.sendDictated ? (
						<button className="send-btn" onClick={voice.sendDictated} aria-label="Send" title="Send"><ArrowUpIcon /></button>
					) : voice?.talk && !voice.bar && boxEmpty && !stopVisible && !stagingSlot && (!sendUnavailable || opening) ? (sendUnavailable ? <span className="still-picture" ref={makeInert}>{voice.talk}</span> : voice.talk) : stopVisible && !draft.trim() ? (
						<button className="send-btn stop-btn" onClick={onStop} disabled={stopDisabled} aria-label={stopLabel} title={stopLabel}><span aria-hidden="true" /></button>
					) : (
						<button className="send-btn" onClick={submitDraft} disabled={sendDisabled} aria-label={noting ? notes!.words.send : "Send"} title={sendButtonTitle}><ArrowUpIcon /></button>
					)}
				</div>
			</div>
		</div>
		</>
	);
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
function takePastedFiles(e: ClipboardEvent<HTMLTextAreaElement>, take: (files: File[]) => void) {
	const files = Array.from(e.clipboardData?.files ?? []);
	if (files.length === 0) return;
	take(files);
	const text = e.clipboardData.getData("text/plain").trim();
	const names = new Set(files.map((file) => file.name));
	const onlyFileNames = text.split(/\r?\n/).every((line) => names.has(line.trim()));
	if (!text || onlyFileNames) e.preventDefault();
}

/** One line of the box with its padding, and a little: from here on the words have wrapped. */
const ONE_LINE_PX = 40;

/** How far under the top of the chat the "New" line stands when the chat opens at it. */
const NEW_LINE_FROM_TOP_PX = 12;
/** The share of the view the message above the "New" line may take there. */
const NEW_LINE_BELOW_MESSAGE = 0.4;
/** How long a chat that opens waits for the part of it the person stood in, before the place is let go. */
const PLACE_WAITS_MS = 5_000;

/** How long a room's frame stays still before it shows it is still opening: a quick switch shows no sign. */
const FRAME_SIGN_AFTER_MS = 500;

const nothing = () => {};

/** The box a room's frame draws: what it starts with (the room's words as the person left them), its hint, and each change typed in it. */
export interface FrameBox {
	start: string;
	placeholder: string;
	onWords: (text: string) => void;
	/** Whether the room's own box has words alone to give. Else (another room asked, a file, a quote) nothing goes out of this one, which shows only the words: they wait in it for the room's own. */
	wordsAlone: () => boolean;
	files: readonly StagedAttachment[];
	/** Files pasted into it: they are in the room's own box once it is there. */
	onFiles: (files: File[]) => void;
}

/** A room's screen before the room binds (App.tsx, while a switch to it passes): the room's top bar with its door and its
 *  name, the panel's place where it will stand (`panelWidth`), and the room's box, so nothing moves when the room shows.
 *  The box takes the keys from the click, as the room's own box takes them once it opens (focus as ComposerInput's): what
 *  is typed in it is the room's (`box.onWords`), and Enter is kept until the room can take the message (held-send.ts).
 *  `since` is the click's time (performance.now()): from FRAME_SIGN_AFTER_MS after it, the room's own working sign shows
 *  beside the name, also when the frame is drawn anew on the way. */
/** The words alone, each message on its own, for a chat whose steps and cards can't be drawn: what was said can still be read. */
export function PlainMessages({ items }: { items: ChatItem[] }) {
	return <>{items.map((item) => ((item.kind === "user" || item.kind === "assistant") && typeof item.text === "string" && item.text.trim() ? <AppErrorBoundary key={item.id} leaveOut><Message item={item} /></AppErrorBoundary> : null))}</>;
}

export function RoomFrame({ id = "", dock, worksIn, roomMay, stopped, linesAside = false, answering = false, roomsWaiting, panelTab, model, voice = false, nameOpens = false, name, since, asked, onHome, box, onSend, panelWidth = null, places, messages, notes, pageLeft }: { /** The page this one is gone to from, lying over the frame for a moment (room-picture.ts). */ pageLeft?: (() => () => void) | null; /** The room's Memory as its panel shows it, for the panel's place. */ notes?: ReactNode; /** What waits over the message box already. */ dock?: ReactNode; /** Where the room works, under the box. */ worksIn?: ReactNode; roomMay?: ReactNode; /** Its AI is signed out: what the room will say of it. */ stopped?: ConnectionStopped; /** Its lines give way to the panel, as in the room. */ linesAside?: boolean; /** It writes: its box has Stop. */ answering?: boolean; /** Other rooms that wait for this person. */ roomsWaiting: number; /** The place the room's panel opens at. */ panelTab?: RoomPanelTab | null; /** The AI the room answers with, for its mark in the box. */ model?: PersistentAgentStatus["messageBox"]; /** Talking is offered here: the box has the microphone and the call. */ voice?: boolean; /** The room's name will open its menu, so it has that button's shape already. */ nameOpens?: boolean; /** Takes a message at once, to wait for the connection: a room a phone can't reach now. */ onSend?: (words: string) => void; id?: string; name: string; since: number; asked: number; onHome: () => void; box: FrameBox; panelWidth?: number | null; places?: RoomPlaces; /** What the room last showed (kept-messages.tsx), or nothing. `fill` puts words in the box. */ messages?: (fill: (words: string) => void) => ReactNode }) {
	const phone = usePhoneWidth();
	const [slowSince, setSlowSince] = useState<number | null>(() => (performance.now() - since >= FRAME_SIGN_AFTER_MS ? since : null));
	useEffect(() => {
		const timer = window.setTimeout(() => setSlowSince(since), Math.max(0, since + FRAME_SIGN_AFTER_MS - performance.now()));
		return () => window.clearTimeout(timer);
	}, [since]);
	useLayoutEffect(() => pageLeft?.(), []);
	const heldHere = useHeldSends(id || null), noConnection = useNoConnection();
	// The marks around the chat stay where they are from room to room (room-picture.ts), so only the words change.
	const [{ around, own }] = useState(() => framePicture(id));
	const words = own || !model?.model ? undefined : modelPickWords(model.model.name, model.effort), named = words && { name: words.name, level: words.level ?? "" };
	const calls = voice && !stopped && (around ? around.calls : true);
	useEffect(() => keepSendOnlyFor(id), [id]);
	const accent = useRoomAccent(id);
	const boxRef = useRef<HTMLTextAreaElement | null>(null);
	const [start] = useState(() => withoutHeld(id, box.start)), [files] = useState(box.files);
	const heldBefore = useRef(heldHere);
	useEffect(() => {
		if (heldBefore.current === heldHere) return;
		heldBefore.current = heldHere;
		if (boxRef.current) keep(boxRef.current.value);
	}, [heldHere]);
	// The room gets the box's words with those already sent on from it above them.
	const keep = (words: string) => box.onWords(withHeld(id, words));
	const fill = (words: string) => {
		typedEarly(id, start);
		if (boxRef.current) boxRef.current.value = words;
		setHasWords(words.trim() !== "");
		keep(words);
	};
	const [hasWords, setHasWords] = useState(start.trim() !== "");
	const sends = () => {
		const words = boxRef.current?.value ?? "";
		if (!id || !words.trim() || !box.wordsAlone()) return;
		if (onSend) {
			fill("");
			onSend(words.trim());
			return;
		}
		// The words as they stand, also those left here from before.
		holdSend(id, words, { early: true });
		fill("");
	};
	// Before the browser paints and before any key comes: the frame is drawn anew where All rooms would be once the room left
	// is gone, and its box keeps the keys; a press that asks for the room again (`asked`) gives them back to it.
	useLayoutEffect(() => {
		const el = boxRef.current;
		if (!el || (!takesKeysOn() && typeof window.matchMedia === "function" && window.matchMedia("(hover: none)").matches)) return;
		const active = document.activeElement;
		if (active instanceof HTMLElement && active !== el && !active.closest(".composer-box") && (active.isContentEditable || active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement)) return;
		el.focus();
		el.setSelectionRange(el.value.length, el.value.length);
	}, [asked]);
	useLayoutEffect(() => {
		const el = boxRef.current;
		return () => boxLeaves(el);
	}, []);
	return (
		<div className={`workbench room-frame${accent ? " in-room" : ""}${panelWidth === null ? "" : " with-right-pane with-file-pane"}${linesAside ? " lines-aside" : ""}`} style={{ ...accent, ...(panelWidth === null ? {} : { "--right-pane-width": `${panelWidth}px` }) } as CSSProperties}>
			<main className={`main${id ? " has-room-colour" : ""}`} style={id ? roomColour(id) : undefined} aria-busy="true">
				<RoomTopbar id={id || null} name={name} now={null} onHome={onHome} waiting={roomsWaiting} slowSign={slowSince === since && !noConnection} nameOpens={nameOpens}>{id && around && <StillPicture of={around.bar} spread />}{id && !phone && (panelWidth === null || panelTab === null) && (nameOpens || around?.opensPanel) && <FirstSideButton />}</RoomTopbar>
				{places && <RoomPlaceTabs places={places} />}
				<div className="messages-frame">
					{messages ? messages(fill) : <RoomOpening id={id} name={name} since={since} />}
				</div>
				{dock && <div className="above-composer-dock" aria-hidden="true" ref={makeInert}>{dock}</div>}
				{stopped && <div style={{ display: "contents" }} aria-hidden="true" ref={makeInert}><StoppedNotice stopped={stopped} /></div>}
				<div className="composer">
					<div className="composer-layout">
						<div className="composer-stack">
							<HeldBubbles messages={heldHere} noConnection={noConnection} onEdit={(words) => { fill([words, boxRef.current?.value ?? ""].filter((each) => each.trim()).join("\n\n")); boxRef.current?.focus(); }} />
							<div className="composer-box" onMouseDown={(e) => pressInBox(e, boxRef.current)}>
								{files.length > 0 && <StagedFiles still files={files} onOpen={nothing} onRemove={nothing} />}
								<div className="composer-input">
									<textarea
										ref={boxRef}
										defaultValue={start}
										onInput={(e) => {
											typedEarly(id, start);
											setHasWords(e.currentTarget.value.trim() !== "");
											keep(e.currentTarget.value);
										}}
										onPaste={(e) => takePastedFiles(e, box.onFiles)}
										onKeyDown={(e) => {
											if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing || e.keyCode === 229) return;
											e.preventDefault();
											if (!id || !e.currentTarget.value.trim()) return;
											sends();
										}}
										placeholder={box.placeholder}
										rows={1}
										spellCheck={false}
									/>
								</div>
								<div className="composer-box-bottom">
									{/* The page's first room has no picture of these marks: they are drawn. */}
									{!id ? <div className="composer-box-status" /> : around?.left ? <StillPicture of={around.left} /> : <FirstAttach />}
									<div className="composer-box-controls">
										{id && (around ? <StillPicture of={around.right} spread /> : <FirstControls voice={voice} />)}
										{/* A frame that is the room for now, without a connection, has a Send of its own and no call to offer. */}
										{answering && !hasWords ? <button type="button" className="send-btn stop-btn" aria-hidden="true" ref={makeInert}><span /></button> : id && calls && !hasWords && files.length === 0 && !onSend && !noConnection ? <span className="still-picture" ref={makeInert}><TalkButton onPress={nothing} /></span> : <button className="send-btn" disabled={!hasWords || (!noConnection && !onSend) || !box.wordsAlone()} aria-label="Send" title="Send" onClick={sends}><ArrowUpIcon /></button>}
									</div>
								</div>
							</div>
							<div className="composer-under-row"><div className="composer-under-left">{worksIn}</div><div className="composer-under-right">{id && (around?.model ? <StillPicture of={around.model} model={named} /> : <FirstModel box={model} phone={phone} />)}{roomMay}</div></div>
						</div>
					</div>
				</div>
			</main>
			{panelWidth !== null && <><div className="pane-resizer" /><PanelInFrame id={id} tab={panelTab === undefined ? "memory" : panelTab} notes={notes} /></>}
		</div>
	);
}

/** Where the reader reads: the block at the top of the view and how far down in it the view starts, so that the same
 *  words are there again once the column has another width. */
function readingPlace(el: HTMLElement): { block: Element; into: number; below: number } | null {
	const view = el.getBoundingClientRect();
	if (el.scrollTop <= 0 || view.width === 0) return null;
	for (const block of el.querySelectorAll("p, li, pre, tr, h1, h2, h3, h4, .bubble.user, .work-card, .consult-item, .task-item")) {
		const box = block.getBoundingClientRect();
		if (box.height === 0 || box.bottom <= view.top + 1) continue;
		// Into the block by a share of its height, or above it by the space left there.
		return { block, into: box.top < view.top ? (view.top - box.top) / box.height : 0, below: Math.max(0, box.top - view.top) };
	}
	return null;
}

export function InRoomChatShellView({
	sidebar,
	onHome,
	withPreview = false,
	roomId = null,
	roomNow,
	roomsWaiting = 0,
	onSettings,
	places,
	activeDisplay,
	busy,
	usage,
	contextHealth,
	currentModelLabel,
	currentModelProvider,
	topbarActions,
	composerRightActions,
	composerAttachSlot,
	composerRememberSlot,
	worksIn,
	roomMay,
	composerModelSlot,
	composerStagingSlot,
	composerAllowEmptySend,
	composerSendWaits,
	composerFiles,
	composerFilesNotIn,
	composerStops,
	composerOnPasteFiles,
	connected,
	reconnectState = "idle",
	lossSaid = false,
	workUnseen = false,
	onReconnect,
	connectionStopped,
	items: given,
	empty,
	messagesRef,
	onSend,
	onStop,
	stopVisible,
	stopDisabled,
	stopLabel,
	onSendHeld,
	heldEdit,
	onSendNow,
	mailWaits,
	onSendQueuedNow,
	queueRefusal,
	onEscapeStop,
	queued,
	askedSlot,
	needsSlot,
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
	initialDraftBegun,
	draftResetKey,
	onAskingChange,
	initialAnswers,
	initialQuotes,
	onAnswersChange,
	onAnswer,
	onQuestionGone,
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
	openAt,
	beforeMessagesSlot,
	chatStartSlot,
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
	catchingUp = false,
	stepsElsewhere = false,
	earlierStepsLater = false,
	statusLine = null,
	taskRuns = null,
	aboveComposerSlot,
	edit,
	waitingNotes,
	composerNotes,
	composerVoice,
	readAloud,
	initialNote,
	onNoteChange,
	earlier,
	onEarlierMessages,
}: InRoomChatShellViewProps) {
	// At the phone breakpoint the box's foot holds everything, and the row under it only what is off.
	const phone = usePhoneWidth();
	// A call stands in the chat as one line (voice/call-fold.ts): all that looks at the chat's end looks at what is drawn.
	const onCallSince = composerVoice?.since ?? 0;
	const drawn = useMemo(() => (renderItem ? given : foldCalls(given, { live: onCallSince, busy })), [given, renderItem, onCallSince, busy]);
	// The turn the user just sent (see groupIntoTurns). Kept until the next
	// send so a short answer never snaps the view back when the turn ends.
	const [reservedTurnId, setReservedTurnId] = useState<string | null>(null);
	// A message that failed before anything came of it is handed back not sent a moment after its line came: the wait
	// stands until both can be drawn in one picture.
	const failed = drawn.at(-1);
	const comesBack = failed?.kind === "system" && failed.level === "error" && failed.failure !== "empty-answer" && !failed.returnedId && reservedTurnId !== null && drawn.at(-2)?.id === reservedTurnId ? failed.id : null;
	const [standsHere, setStandsHere] = useState<string | null>(null);
	useEffect(() => {
		if (comesBack === null) return;
		const timer = window.setTimeout(() => setStandsHere(comesBack), COMES_BACK_MS);
		return () => window.clearTimeout(timer);
	}, [comesBack]);
	const holdsLine = comesBack !== null && comesBack !== standsHere;
	const items = useMemo(() => (holdsLine ? drawn.slice(0, -1) : drawn), [drawn, holdsLine]);
	const backInPlace = reservedTurnId !== null && !!queued?.some((message) => message.failed?.returnedId === reservedTurnId);
	const sentTsRef = useRef<number | undefined>(undefined);
	const cameBack = useMemo(() => (backInPlace ? { sentAt: sentTsRef.current } : undefined), [backInPlace]);
	const messagesElRef = useRef<HTMLDivElement | null>(null);
	const dockElRef = useRef<HTMLDivElement | null>(null);
	// The composer, where the dock's height is kept for its notices to read.
	const composerElRef = useRef<HTMLDivElement | null>(null);
	const autoFollowRef = useRef(true);
	const lastItemIdRef = useRef<string | null>(null);
	const lastScrollTopRef = useRef(0);
	const prevItemsRef = useRef<ChatItem[]>(items);
	// The list on screen, by its first item, and its newest question as it opened; none once the view has gone to it.
	const openedRef = useRef<{ list?: string; asked?: string }>({});
	// Where the reserved turn's message stands in the chat, from its top.
	const sentTopRef = useRef(0);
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
	// When the person last sent something here, and what was not sent then: a message that comes back unsent is shown.
	const sentAtRef = useRef(0);
	const unsentRef = useRef<readonly string[]>([]);
	// When the box last sent something, and the messages seen so far that wait for the answer or went into it: a new one is
	// shown however much came with it, unless the person read further up since.
	const boxSentAtRef = useRef(0);
	const addedRef = useRef<readonly string[]>([]);
	const fromBox = (send: ((text: string) => boolean) | undefined, text: string) => {
		const before = boxSentAtRef.current;
		boxSentAtRef.current = performance.now();
		const sent = send?.(text) ?? false;
		if (!sent) boxSentAtRef.current = before;
		return sent;
	};
	const sendFromBox = (text: string) => fromBox(onSend, text);
	const sendNowFromBox = (text: string) => fromBox(onSendNow, text);
	const sendHeld: SendHeld = (messages) => {
		let sent = { went: 0, waits: false };
		fromBox(() => (sent = onSendHeld?.(messages) ?? sent).went > 0, "");
		return sent;
	};
	const queuedKey = (queued ?? []).map((message) => `${message.id}${message.held ? " held" : ""}`).join("\n");
	// The person's last word to the answer under way, a message or the answer to its question; and an answer that ended since.
	const spokeAtRef = useRef(0);
	const askingRef = useRef(false);
	const stripWentAtRef = useRef(-Infinity);
	const wasBusyRef = useRef(busy);
	const answerEndedRef = useRef(false);
	const lastProgrammaticScrollAtRef = useRef(0);
	const lastScrollHeightRef = useRef(0);
	/** The chat's height in sight, as it was last measured. */
	const viewHeightRef = useRef(0);
	const [showJumpToLatest, setShowJumpToLatest] = useState(false);
	// In a room just opened it stands there with the chat, as it did in the frame; later it comes in softly.
	const arrowComes = useCallback((button: HTMLElement | null) => { if (button && lastGestureAtRef.current === 0 && performance.now() - openedAtRef.current < PLACE_WAITS_MS) button.style.animation = "none"; }, []);
	const lastItem = items[items.length - 1];
	const lastSaid = useMemo(() => {
		for (let at = given.length - 1; at >= 0; at -= 1) { const item = given[at]!; if (item.kind === "user") return item.text; }
		return "";
	}, [given]);
	// A message another person sent, or a schedule's run, as the newest item: it never pulls the reader down. One whose
	// sender is not told yet counts as another's unless this page sent it.
	const fromOthers = (item: ChatItem | undefined) => othersWrite && item?.kind === "user" && (item.sender ? item.sender.is !== "you" : item.id !== sentHere);
	const othersNewest = fromOthers(lastItem);
	// Other people's messages that came while the reader was further up, by id: the jump button counts them.
	const [unseenOthers, setUnseenOthers] = useState<ReadonlySet<string>>(() => new Set());
	const seenOthersRef = useRef<Set<string> | null>(null);
	// Busy spans the whole turn (agent_start -> agent_end). Thinking phases
	// and gaps between tool calls used to read as dead air because the
	// indicator vanished once anything followed the user's message; hide it
	// only while assistant text is actually growing on screen.
	const visiblyStreaming = lastItem?.kind === "assistant" && (lastItem.streaming === true || catchingUp) && !!lastItem.text;
	// Its words end for a moment at each step, and as the room is left: Thinking comes under them only once nothing followed.
	const wordsEnded = busy && lastItem?.kind === "assistant" && !!lastItem.text && !visiblyStreaming;
	const [nothingFollowed, setNothingFollowed] = useState(false);
	useEffect(() => {
		if (!wordsEnded) return setNothingFollowed(false);
		const timer = setTimeout(() => setNothingFollowed(true), WORDS_ENDED_MS);
		return () => clearTimeout(timer);
	}, [wordsEnded]);
	const turnStatusLine = workUnseen ? CANT_SEE_WORK : statusLine;
	// While its own task has the room, the notice over the box says so, and the box takes messages for afterwards.
	const waitsForTask = !!connectionStopped?.answering && !sendUnavailable;
	// Spoken to, the call shows that it thinks.
	const answersCall = useMemo(() => {
		const asked = onCallSince ? [...given].reverse().find((item) => item.kind === "user") : undefined;
		return asked?.kind === "user" && asked.call === onCallSince;
	}, [given, onCallSince]);
	// Nor does an answer to it change what stands in the chat: the foot under the last typed one would go and come with every word said.
	const busyInChat = holdsLine || busy && !(answersCall && lastItem?.kind !== "tool" && !(lastItem?.kind === "approval" && !inAskPanel(lastItem)));
	const nothingWrittenYet = lastItem?.kind === "assistant" && lastItem.streaming === true && !lastItem.text;
	const showThinkingIndicator = Boolean(turnStatusLine) || Boolean(taskRuns) || holdsLine || ((busy || nothingWrittenYet) && items.length > 0 && !visiblyStreaming && (!wordsEnded || nothingFollowed) && !waitsForTask && !answersCall);
	const [boxHolds, setBoxHolds] = useState(false);
	const queuedSlot = useMemo(() => {
		const waiting = waitingNotes?.length && teamNotes?.view ? waitingNotes.map((item) => (item.kind === "system" ? <Fragment key={item.id}>{teamNotes.view!(item)}</Fragment> : null)) : null;
		const lineShown = waitingLine && waitingLine.length > 0 && waitingLineActions ? <WaitingLine key="line" messages={waitingLine} actions={waitingLineActions} /> : null;
		const queuedShown = queued && queued.length > 0 && queuedActions ? <QueuedBubbles key="queued" messages={queued} actions={queuedActions} failureActions={failureLineActions} boxHolds={boxHolds} heldWaits={heldWaits} heldStays={heldStays} /> : null;
		return needsSlot || askedSlot || waiting || lineShown || queuedShown ? <>{needsSlot}{askedSlot}{waiting}{lineShown}{queuedShown}</> : null;
	}, [needsSlot, askedSlot, waitingNotes, teamNotes, waitingLine, waitingLineActions, queued, queuedActions, failureLineActions, boxHolds, heldWaits, heldStays]);
	// The room is opening and has said nothing yet: not a lost connection, and nothing that stopped it. Asked of the
	// connection itself (`heldStays`): between two rooms the screen says connected, and Enter pressed then would go nowhere. So would one behind a message sent before the
	// room was ready, which can wait for that answer only once it is.
	// A connection made anew counts from the moment it stands, as when an AI was just connected.
	const opening = (!!sendUnavailable || busy) && heldStays && (reconnectState === "idle" || !!connected) && !connectionStopped && items.every((item) => item.kind !== "approval" || !answersHere(item));
	// A message for a room its own task has waits for that in the room's queue.
	const holdOff = (!waitsForTask && (!!connectionStopped || (reconnectState === "failed" && !connected))) || items.some((item) => item.kind === "approval" && answersHere(item));
	const soleApproval = soleKeyboardApproval(items);
	const keyboardApproval = useMemo(() => {
		if (!soleApproval) return null;
		const { enter, escape } = keyboardAnswers(soleApproval);
		return {
			// Not for notes: their Allow is pressed, so an Enter meant for the box deletes nothing.
			approve: () => { if (!asksAboutNotes(soleApproval)) onResolveApproval(soleApproval.requestId, enter[0], enter[1]); },
			decline: () => onResolveApproval(soleApproval.requestId, escape[0], escape[1]),
		};
	}, [soleApproval, onResolveApproval]);
	// The context ring: under the box on wider screens, inside it
	// on the phone. Before the room's first ready frame, an empty ring.
	// A room still answering where this window cannot follow has no reading yet: the pill says what the notice says. While its
	// own task has the room the notice says it all, and the box takes messages as ever.
	const waitingWord = !connected && connectionStopped?.answering && sendUnavailable ? ANSWERING_MARK : null;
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
				<span className="composer-context-pill composer-context-waiting unknown" role="status" aria-label={waitingWord ?? "Context: appears when the room is ready"}>
					<ContextRing percent={null} />
					{/* Under the box, an empty label keeps the share's place, so Remember
					    and the model do not move when the room becomes ready. */}
					{waitingWord ? <span className="composer-context-pill-label">{waitingWord}</span> : <span className="composer-context-pill-label composer-context-keep" aria-hidden="true" />}
				</span>
			)}
		</>
	);
	const composerLayoutClass = [
		"composer-layout",
		composerRightActions ? "with-actions" : "",
	].filter(Boolean).join(" ");

	// The panel beside the chat opens, closes or is dragged: the lines break anew, and the ones being read stay where they
	// are. Read while the page still stands as it was, before this render is drawn.
	const frameKey = `${workbenchClassName ?? ""} ${JSON.stringify(workbenchStyle ?? null)}`;
	const frameKeyRef = useRef(frameKey);
	const readingRef = useRef<ReturnType<typeof readingPlace>>(null);
	const backToPlace = useCallback((el: HTMLElement, place: NonNullable<ReturnType<typeof readingPlace>>) => {
		if (!place.block.isConnected) return;
		const box = place.block.getBoundingClientRect();
		const moved = box.top + place.into * box.height - place.below - el.getBoundingClientRect().top;
		if (Math.abs(moved) < 1) return;
		lastProgrammaticScrollAtRef.current = performance.now();
		el.scrollTop += moved;
		lastScrollTopRef.current = el.scrollTop;
		lastScrollHeightRef.current = el.scrollHeight;
	}, []);
	if (frameKeyRef.current !== frameKey) {
		frameKeyRef.current = frameKey;
		readingRef.current = messagesElRef.current && !autoFollowRef.current ? readingPlace(messagesElRef.current) : null;
	}
	/** Where the person left the room, until that is on screen; `placed`: gone to, for as long as nothing else moved the chat. */
	const openAtRef = useRef(openAt === "end" ? undefined : openAt);
	const placedRef = useRef<ChatPlace | undefined>(undefined);
	const openedAtRef = useRef(performance.now());
	useLayoutEffect(markTablesNow);
	useLayoutEffect(() => {
		const el = messagesElRef.current, place = readingRef.current;
		readingRef.current = null;
		if (!el) return;
		// A room that just opened gets its panel right after its messages: the place it was left at counts, not the words
		// that stood there for that moment, over the whole width.
		if (placedRef.current && lastGestureAtRef.current === 0 && performance.now() - openedAtRef.current < PLACE_WAITS_MS) {
			lastProgrammaticScrollAtRef.current = performance.now();
			goToPlace(el, placedRef.current);
			lastScrollTopRef.current = el.scrollTop;
			lastScrollHeightRef.current = el.scrollHeight;
			return;
		}
		if (sentGlidesRef.current) return;
		// At the newest message it stays there with the same picture, not with the next one.
		if (autoFollowRef.current && performance.now() >= smoothScrollUntilRef.current) pinToBottom(el);
		else if (place) backToPlace(el, place);
	}, [frameKey, backToPlace]);

	const setMessagesNode = useCallback((node: HTMLDivElement | null) => {
		messagesElRef.current = node;
		assignRef(messagesRef, node);
	}, [messagesRef]);

	// The app's own bottom pin: remembered, so the scroll event it causes is
	// never mistaken for the reader.
	const pinToBottom = useCallback((el: HTMLElement) => {
		// A room's welcome is read from its top, also where a low window doesn't hold all of it, and stays where the person moves it.
		// A first message that wasn't sent stands under the welcome, and is what they look for.
		const welcome = el.querySelector(".queued-messages") ? null : el.querySelector(".empty-chat");
		if (welcome && lastGestureAtRef.current > 0) return;
		lastProgrammaticScrollAtRef.current = performance.now();
		el.scrollTop = welcome ? el.scrollTop + welcome.getBoundingClientRect().top - el.getBoundingClientRect().top - 24 : el.scrollHeight;
		lastScrollTopRef.current = el.scrollTop;
		lastScrollHeightRef.current = el.scrollHeight;
	}, []);

	// A sent message is on its way to the top of the view and has not been seen to arrive. What changes above it meanwhile,
	// such as earlier messages that load, ends the browser's glide wherever it is: the view then goes there at once.
	const sentGlidesRef = useRef(false);
	/** The message just sent whose turn was given its space, and is to come into view. */
	const toLandRef = useRef<string | null>(null);
	/** The task's turn that came by itself and is to come into view (fitTaskTurn). */
	const taskCameRef = useRef<string | null>(null);
	/** Whether the person read something else as this task's turn came. */
	const readsOnRef = useRef<{ id: string; on: boolean } | null>(null);
	const landSent = useCallback(() => {
		const el = messagesElRef.current;
		if (!el || !sentGlidesRef.current) return false;
		sentGlidesRef.current = false;
		if (lastUpGestureAtRef.current > sentAtRef.current || lastDownGestureAtRef.current > sentAtRef.current) return false;
		const above = el.querySelector(":scope > .transcript-turn.reserved")?.previousElementSibling;
		if (!above) return false;
		const to = sentStop(el, above);
		smoothScrollUntilRef.current = 0;
		glideTargetRef.current = null;
		if (Math.abs(to - el.scrollTop) > 1) {
			lastProgrammaticScrollAtRef.current = performance.now();
			el.scrollTop = to;
		}
		lastScrollTopRef.current = el.scrollTop;
		lastScrollHeightRef.current = el.scrollHeight;
		return true;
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
			// With nothing in the message box these keys have nothing to do there: they move the chat, as they do outside it.
			if (target instanceof HTMLTextAreaElement && target.value === "" && target.closest(".composer-box") && !event.defaultPrevented && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey && el.clientHeight > 0) {
				event.preventDefault();
				if (up) {
					lastUpGestureAtRef.current = performance.now();
					if (el.scrollHeight - el.clientHeight > FOLLOW_RESUME_BOTTOM_PX) stopFollowing();
				} else lastDownGestureAtRef.current = performance.now();
				const page = Math.max(KEY_LINE_PX, el.clientHeight - KEY_PAGE_KEEPS_PX);
				const to = event.key === "Home" ? 0 : event.key === "End" ? el.scrollHeight : el.scrollTop + (up ? -1 : 1) * (event.key.startsWith("Arrow") ? KEY_LINE_PX : page);
				el.scrollTop = to;
				return;
			}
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
	// The oldest turns still to draw; a glide on its way is not disturbed by them.
	const [oldestDrawn, setOldestDrawn] = useState(() => turnAfter(items, turnsLeftForLater(items, openAt)));
	const later = useMemo(() => turnsBefore(items, oldestDrawn), [items, oldestDrawn]);
	// Once all is drawn it stays so, also where what went comes back.
	if (later === 0 && oldestDrawn !== null) setOldestDrawn(null);
	const laterRef = useRef(later);
	laterRef.current = later;
	const [laterAtFirst] = useState(later);
	// Before the page is drawn: a tall window is filled at once, and nothing goes down as more turns come.
	useLayoutEffect(() => {
		if (later > 0 && notFull(messagesElRef.current)) setOldestDrawn(turnAfter(items, later - DRAWN_PER_STEP));
	}, [later]);
	const olderTurnsRef = useRef<(el: HTMLElement) => void>(() => {});
	olderTurnsRef.current = useOlderTurns({
		left: later,
		leftAtFirst: laterAtFirst,
		box: () => messagesElRef.current,
		ready: () => performance.now() >= smoothScrollUntilRef.current,
		draw: () => startTransition(() => setOldestDrawn(turnAfter(items, later - DRAWN_PER_STEP))),
	});
	const askEarlierNearTop = useCallback((el: HTMLElement) => {
		olderTurnsRef.current(el);
		// The top of what is drawn is not the chat's while its oldest turns still wait.
		if (laterRef.current === 0 && earlierRef.current?.more && el.scrollTop <= el.clientHeight) earlierRef.current.onLoad();
	}, []);
	useEffect(() => {
		const el = messagesElRef.current;
		if (el) askEarlierNearTop(el);
	}, [earlier, later, askEarlierNearTop]);
	// One rule over the whole chat, as the server reads it: a message taken into an answer can open the part after the
	// message whose answer took it, which then loses its bin all the same. Kept while every part holds the same items: the
	// page hands in `earlier` anew on each of its renders, and a new set would draw every part again.
	const deletableRef = useRef<{ lists: ReadonlyArray<readonly ChatItem[]>; set: ReadonlySet<ChatItem> } | null>(null);
	const lists = [...(earlier?.parts.map((part) => part.items) ?? []), given];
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
			landSent();
			return;
		}
		// The app's own writes and glides decide nothing.
		if (now < smoothScrollUntilRef.current || now - lastProgrammaticScrollAtRef.current < PROGRAMMATIC_SCROLL_WINDOW_MS) return;
		// Content that shrank clamps scrollTop; that is not the reader either.
		const shrank = el.scrollHeight < previousScrollHeight;
		if (!shrank) {
			// Moving with no wheel or touch behind it: the scrollbar, or keys.
			const noGesture = now - lastGestureAtRef.current > GESTURE_SCROLL_WINDOW_MS;
			// At the very end it was the view that grew, as a question over the box went.
			if (el.scrollTop < previousScrollTop - 1 && noGesture && bottomDistance(el) > 1) {
				autoFollowRef.current = false;
			}
			// The reader reached the true bottom themselves: follow again. Not where the strip under the words went and the
			// view, grown by it, came to stand there: that takes another move of theirs.
			const stripBroughtIt = now - stripWentAtRef.current < STRIP_SETTLES_MS && stripWentAtRef.current > lastDownGestureAtRef.current;
			if (!autoFollowRef.current && !stripBroughtIt && bottomDistance(el) <= FOLLOW_RESUME_BOTTOM_PX && now >= glideInterruptedUntilRef.current) {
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
	}, [empty, landSent]);

	// A glide of a send that never reached its place: it goes there once its time is up.
	useEffect(() => {
		if (!reservedTurnId) return;
		const timer = window.setTimeout(landSent, SMOOTH_SCROLL_MAX_MS);
		return () => window.clearTimeout(timer);
	}, [reservedTurnId, landSent]);

	// The way to the newest message takes a strip under the words: the scroll its coming or going makes is not the reader's.
	useLayoutEffect(() => {
		const el = messagesElRef.current;
		if (!el) return;
		lastProgrammaticScrollAtRef.current = performance.now();
		if (!showJumpToLatest) stripWentAtRef.current = performance.now();
		lastScrollTopRef.current = el.scrollTop;
	}, [showJumpToLatest]);

	/** Glides to the bottom, or to `at`; false when there is no glide to run (reduced motion, no smooth scroll, already there). */
	const glideToBottom = useCallback((el: HTMLElement, at = Infinity): boolean => {
		const target = Math.max(0, Math.min(at, el.scrollHeight - el.clientHeight));
		if (prefersReducedMotion() || typeof el.scrollTo !== "function" || Math.abs(el.scrollTop - target) <= 1) return false;
		smoothScrollUntilRef.current = performance.now() + SMOOTH_SCROLL_MAX_MS;
		glideTargetRef.current = target;
		el.scrollTo({ top: target, behavior: "smooth" });
		return true;
	}, []);

	/** The message that came back not sent stays where the person saw it, its line under it in view; false when it can't. */
	const staysInPlace = useCallback((el: HTMLElement): boolean => {
		const line = [...el.querySelectorAll<HTMLElement>(":scope > .transcript-turn.reserved .queued-messages > .failure-line")].at(-1);
		const message = line?.previousElementSibling;
		if (!line || !message) return false;
		const moved = Math.round(topIn(el, message) - sentTopRef.current);
		const glidesTo = performance.now() < smoothScrollUntilRef.current ? glideTargetRef.current : null;
		const from = el.scrollTop + moved, to = (glidesTo ?? el.scrollTop) + moved;
		if (topIn(el, message) < to || topIn(el, line) + line.offsetHeight > to + el.clientHeight) return false;
		setShowJumpToLatest(false);
		if (moved === 0) return true;
		fitReservedTurn(el, to);
		lastProgrammaticScrollAtRef.current = performance.now();
		el.scrollTop = from;
		if (glidesTo !== null) glideToBottom(el, to);
		lastScrollTopRef.current = el.scrollTop;
		lastScrollHeightRef.current = el.scrollHeight;
		return true;
	}, [glideToBottom]);

	/**
	 * An answer ended with none of its words in view: its question, its steps or a panel over the chat took the room. The
	 * view goes to where the answer begins, unless the person has read further up since they last spoke. A chat that
	 * isn't laid out, under a narrow window's browser, goes there once it shows again.
	 */
	const showEndedAnswer = useCallback((el: HTMLElement) => {
		if (!answerEndedRef.current || el.clientHeight === 0) return;
		answerEndedRef.current = false;
		if (spokeAtRef.current === 0 || lastUpGestureAtRef.current > spokeAtRef.current || autoFollowRef.current) return;
		const turn = [...el.querySelectorAll(":scope > .transcript-turn")].at(-1);
		// A task's turn that came while the person reads something else is no answer to them: they stay where they read.
		if (readsOnRef.current?.on && turn?.getAttribute("data-turn") === readsOnRef.current.id) return;
		const answer = [...(turn?.querySelectorAll<HTMLElement>(".bubble:not(.user)") ?? [])].at(-1);
		if (!answer) return;
		const view = el.getBoundingClientRect(), words = answer.getBoundingClientRect();
		if (words.top <= view.bottom - Math.min(ANSWER_SEEN_PX, words.height) && words.bottom > view.top) return;
		const to = el.scrollTop + words.top - view.top - Math.max(ANSWER_FROM_TOP_PX, underName(el));
		if (glideToBottom(el, to)) return;
		lastProgrammaticScrollAtRef.current = performance.now();
		el.scrollTop = to;
		lastScrollTopRef.current = el.scrollTop;
		lastScrollHeightRef.current = el.scrollHeight;
	}, [glideToBottom]);

	/**
	 * What came over the box took the end of a chat that stood there whole, as a long job's question does a moment after
	 * the answer that began the job: the answer comes up as far as it was covered, and stops where it begins.
	 */
	const keepAnswerSeen = useCallback((el: HTMLElement) => {
		const lost = viewHeightRef.current - el.clientHeight;
		viewHeightRef.current = el.clientHeight;
		if (lost <= 0 || el.clientHeight === 0 || autoFollowRef.current || wasBusyRef.current || bottomDistance(el) - lost > 1) return;
		const turn = [...el.querySelectorAll(":scope > .transcript-turn")].at(-1);
		const answer = [...(turn?.querySelectorAll<HTMLElement>(".bubble:not(.user)") ?? [])].at(-1);
		if (!answer) return;
		const by = Math.min(bottomDistance(el), answer.getBoundingClientRect().top - el.getBoundingClientRect().top - ANSWER_FROM_TOP_PX);
		if (by <= 0) return;
		lastProgrammaticScrollAtRef.current = performance.now();
		el.scrollTop += by;
		lastScrollTopRef.current = el.scrollTop;
		lastScrollHeightRef.current = el.scrollHeight;
	}, []);

	/**
	 * A question takes most of the window, as a mail with the one it answers does, and leaves the chat a line or two. What
	 * the person asked for stood lower than that: it comes up, so the question is read with the words that led to it.
	 */
	const showWhatWasAsked = useCallback((el: HTMLElement) => {
		if (!askingRef.current || el.clientHeight === 0 || autoFollowRef.current || lastUpGestureAtRef.current > spokeAtRef.current) return;
		const words = [...el.querySelectorAll<HTMLElement>(":scope > .transcript-turn > .bubble-row.user")].at(-1)?.getBoundingClientRect();
		const view = el.getBoundingClientRect();
		if (!words || words.bottom <= view.bottom || words.top <= view.top) return;
		lastProgrammaticScrollAtRef.current = performance.now();
		el.scrollTop += words.top - view.top - Math.max(underName(el), Math.min(ANSWER_FROM_TOP_PX, (view.height - words.height) / 2));
		lastScrollTopRef.current = el.scrollTop;
		lastScrollHeightRef.current = el.scrollHeight;
	}, []);

	/** Brings the question that waits for a press wholly into view; of one taller than the chat its first lines, or its `answers`. */
	const showQuestion = useCallback((el: HTMLElement, answers = false) => {
		const card = askingCard(el);
		if (!card || el.clientHeight === 0) return;
		const view = el.getBoundingClientRect(), top = view.top + underName(el) + QUESTION_FREE_PX, bottom = view.bottom - QUESTION_FREE_PX;
		const at = card.getBoundingClientRect();
		if (at.top >= top - 1 && at.bottom <= bottom + 1) return;
		const to = el.scrollTop + ((at.height > bottom - top ? !answers : at.top < top) ? at.top - top : at.bottom - bottom);
		autoFollowRef.current = false;
		setShowJumpToLatest(false);
		if (glideToBottom(el, to)) return;
		lastProgrammaticScrollAtRef.current = performance.now();
		el.scrollTop = to;
		lastScrollTopRef.current = el.scrollTop;
		lastScrollHeightRef.current = el.scrollHeight;
	}, [glideToBottom]);
	// It comes into view by itself when it is asked and whenever it or the chat changes its size, unless the person has read
	// further up since they last spoke: the button says then that it is there.
	const asksInChat = items.find((item) => item.kind === "approval" && answersHere(item) && !inAskPanel(item))?.id;
	const reminds = useWaitsAtEnd(roomId), jumpSays = asksInChat !== undefined || reminds !== undefined;
	useEffect(() => {
		const el = messagesElRef.current;
		if (!el || asksInChat === undefined || typeof ResizeObserver === "undefined") return;
		let timer = 0;
		const look = () => {
			window.clearTimeout(timer);
			// Not in the middle of a glide, as of the message just sent.
			if (performance.now() < smoothScrollUntilRef.current) timer = window.setTimeout(look, 50);
			else if (lastUpGestureAtRef.current <= spokeAtRef.current) {
				showQuestion(el);
				// The chat over it may change its height on the way, and the button stayed on the page although the question stood in view.
				timer = window.setTimeout(lookAtButton, Math.max(0, smoothScrollUntilRef.current - performance.now()) + 50);
			} else lookAtButton();
		};
		// While it waits nothing else changes in the chat, so the button is looked at as each scroll ends.
		const lookAtButton = () => setShowJumpToLatest(!autoFollowRef.current && shouldShowJumpToLatest(el, empty));
		el.addEventListener("scrollend", lookAtButton);
		const sizes = new ResizeObserver(look);
		sizes.observe(el);
		const card = askingCard(el);
		if (card) sizes.observe(card);
		return () => { sizes.disconnect(); window.clearTimeout(timer); el.removeEventListener("scrollend", lookAtButton); };
	}, [asksInChat, showQuestion, empty]);

	// A long job ends under words that say it has only begun: its report comes up to where the person looks. Not while an
	// answer is written, they read, or it is far from where they stand: the way to the newest message is there then.
	const landedRef = useRef<(card: HTMLElement, whole: boolean) => void>(() => {});
	const landingRef = useRef<{ end(): void } | null>(null);
	// A report's last parts are drawn after it came up, on a busy computer a good while later: it comes up for them as well,
	// until the person presses or moves anything.
	const keepLanded = (el: HTMLElement, card: HTMLElement) => {
		landingRef.current?.end();
		if (typeof ResizeObserver === "undefined") return;
		const since = performance.now();
		let timer = 0, stood = Number.NaN;
		const sizes = new ResizeObserver(() => again());
		const landing = { end: () => {
			sizes.disconnect();
			window.clearTimeout(timer);
			for (const press of ["pointerdown", "keydown"]) document.removeEventListener(press, landing.end, true);
			if (landingRef.current === landing) landingRef.current = null;
		} };
		const again = () => {
			window.clearTimeout(timer);
			if (!card.isConnected || lastGestureAtRef.current > since || performance.now() - since > REPORT_DRAWN_MS) return landing.end();
			// Not in the middle of the glide that brings it up.
			if (performance.now() < smoothScrollUntilRef.current && el.scrollTop !== stood) {
				stood = el.scrollTop;
				timer = window.setTimeout(again, 100);
				return;
			}
			const view = el.getBoundingClientRect(), report = card.getBoundingClientRect();
			const to = report.top - view.top - view.height * REPORT_FROM_TOP;
			if (report.bottom <= view.bottom || to <= 1) return;
			lastProgrammaticScrollAtRef.current = performance.now();
			el.scrollTop += to;
			lastScrollTopRef.current = el.scrollTop;
			lastScrollHeightRef.current = el.scrollHeight;
			setShowJumpToLatest(shouldShowJumpToLatest(el, empty));
		};
		landingRef.current = landing;
		for (const press of ["pointerdown", "keydown"]) document.addEventListener(press, landing.end, true);
		sizes.observe(card);
	};
	landedRef.current = (card, whole) => {
		const el = messagesElRef.current;
		if (!el || !el.contains(card) || el.clientHeight === 0) return;
		const view = el.getBoundingClientRect(), report = card.getBoundingClientRect(), begins = report.top - view.top;
		const inView = begins >= 0 && (report.bottom <= view.bottom || (!whole && begins <= view.height / 2));
		const reads = performance.now() - lastGestureAtRef.current < READING_MS && lastGestureAtRef.current > 0;
		if (!whole && begins >= 0 && begins <= view.height * 1.5 && !busy && !reads) keepLanded(el, card);
		if (inView || begins < 0 || begins > view.height * 1.5 || busy || reads) {
			setShowJumpToLatest(shouldShowJumpToLatest(el, empty));
			return;
		}
		autoFollowRef.current = false;
		// A card to press comes up just as far as it needs, so the answer above it stays in sight.
		const to = whole && report.height < view.height ? el.scrollTop + report.bottom - view.bottom + OFFER_FROM_BOTTOM : el.scrollTop + begins - view.height * REPORT_FROM_TOP;
		if (glideToBottom(el, to)) return;
		lastProgrammaticScrollAtRef.current = performance.now();
		el.scrollTop = to;
		lastScrollTopRef.current = el.scrollTop;
		lastScrollHeightRef.current = el.scrollHeight;
	};
	useEffect(() => {
		const off = onJobLanded((card, whole) => landedRef.current(card, whole));
		return () => { off(); landingRef.current?.end(); };
	}, []);

	// The one animated scroll besides the send: the stream's own ticks never
	// animate, and they hold off until this glide has landed.
	const jumpToLatest = useCallback(() => {
		const el = messagesElRef.current;
		if (!el) return;
		if (askingCard(el)) return showQuestion(el, true);
		autoFollowRef.current = true;
		sentGlidesRef.current = false;
		setShowJumpToLatest(false);
		if (!glideToBottom(el)) pinToBottom(el);
	}, [pinToBottom, glideToBottom, showQuestion]);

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
		const composer = composerElRef.current;
		if (!dock) composer?.style.removeProperty("--above-composer-dock-height");
		// Re-pins only while following; a resize never moves a reader who
		// stopped following, it only refreshes the pill.
		const pinOrRefresh = () => {
			if (performance.now() < smoothScrollUntilRef.current) return;
			keepAnswerSeen(el);
			showEndedAnswer(el);
			showWhatWasAsked(el);
			if (autoFollowRef.current) pinToBottom(el);
			else setShowJumpToLatest(shouldShowJumpToLatest(el, empty));
		};
		const observer = new ResizeObserver(() => {
			if (dock) {
				// The room's notices float above the composer; this keeps them
				// above the dock too (the workspace hint, a consult card). It
				// is said on the composer, where they are, and not on the
				// column: everything below where it is said is styled anew,
				// which there was every message in the chat.
				composer?.style.setProperty("--above-composer-dock-height", `${dock.offsetHeight}px`);
			}
			pinOrRefresh();
			requestAnimationFrame(pinOrRefresh);
		});
		observer.observe(el);
		if (dock) observer.observe(dock);
		// A picture has no height until it is there, and the chat it stands in keeps its own size as it grows.
		const drawn = (event: Event) => { if (event.target instanceof HTMLImageElement) pinOrRefresh(); };
		el.addEventListener("load", drawn, true);
		return () => { observer.disconnect(); el.removeEventListener("load", drawn, true); };
	}, [empty, aboveComposerSlot != null, pinToBottom, keepAnswerSeen, showEndedAnswer, showWhatWasAsked]);

	// A room that just opened stands at its newest message, and its long answers are drawn to the end a moment later: each
	// that grows takes the end further down, and at the app's start the last of them left the newest line half hidden.
	const grownRef = useRef<ResizeObserver | null>(null);
	useEffect(() => {
		const el = messagesElRef.current;
		const left = PLACE_WAITS_MS - (performance.now() - openedAtRef.current);
		if (!el || left <= 0 || typeof ResizeObserver === "undefined") return;
		const sizes = grownRef.current = new ResizeObserver(() => {
			if (autoFollowRef.current && lastGestureAtRef.current === 0 && !sentGlidesRef.current && performance.now() >= smoothScrollUntilRef.current && bottomDistance(el) >= 1) pinToBottom(el);
		});
		const timer = window.setTimeout(() => sizes.disconnect(), left);
		return () => { sizes.disconnect(); window.clearTimeout(timer); grownRef.current = null; };
	}, [pinToBottom]);
	useEffect(() => {
		if (performance.now() - openedAtRef.current > PLACE_WAITS_MS) return;
		messagesElRef.current?.querySelectorAll(":scope > .transcript-turn").forEach((turn) => grownRef.current?.observe(turn));
	}, [items, earlier?.parts]);

	// Zooming breaks the lines anew too, and the browser leaves the chat where it stood in pixels: who stood at its end
	// stands there again, and the lines being read stay at the top, the same ones after every step until the person scrolls.
	useEffect(() => {
		const el = messagesElRef.current;
		if (!el || typeof ResizeObserver === "undefined") return;
		let zoom = window.devicePixelRatio, zoomedAt = -Infinity;
		let end: { row: Element; words: number } | null = null, place: ReturnType<typeof readingPlace> = null;
		const settles = () => performance.now() - zoomedAt < ZOOM_SETTLES_MS;
		const look = () => {
			if (settles()) return;
			const row = bottomDistance(el) <= 1 ? newestContent(el) : null;
			end = row && { row, words: row.textContent?.length ?? 0 };
			place = row ? null : readingPlace(el);
		};
		const sizes = new ResizeObserver(() => {
			if (window.devicePixelRatio !== zoom) {
				zoom = window.devicePixelRatio;
				zoomedAt = performance.now();
			}
			if (!settles() || autoFollowRef.current || lastGestureAtRef.current > zoomedAt || performance.now() < smoothScrollUntilRef.current) return;
			// Not where more was written below since.
			if (end && end.row === newestContent(el) && end.words === end.row.textContent?.length) pinToBottom(el);
			else if (place) backToPlace(el, place);
			setShowJumpToLatest(shouldShowJumpToLatest(el, empty));
		});
		// And once what was written is all there.
		let timer = 0;
		const written = new MutationObserver(() => { window.clearTimeout(timer); timer = window.setTimeout(look, 300); });
		look();
		sizes.observe(el);
		written.observe(el, { childList: true, subtree: true, characterData: true });
		el.addEventListener("scrollend", look);
		return () => { sizes.disconnect(); written.disconnect(); window.clearTimeout(timer); el.removeEventListener("scrollend", look); };
	}, [empty, pinToBottom, backToPlace]);

	// Earlier messages drawn above keep what the reader sees where it was, the newest message included while following:
	// the view moves down by what was added. The height is the one the last commit left (measured below, after the pin).
	const earlierCountRef = useRef(0);
	const laterDrawnRef = useRef(later);
	const heightAfterCommitRef = useRef(0);
	const clearedComesBackRef = useRef(false);
	useLayoutEffect(() => {
		const el = messagesElRef.current;
		const count = earlier?.parts.reduce((sum, part) => sum + part.items.length, 0) ?? 0;
		if (el && (count > earlierCountRef.current || later < laterDrawnRef.current) && heightAfterCommitRef.current > 0) {
			lastProgrammaticScrollAtRef.current = performance.now();
			// From where the reader was, not where the browser left it: a browser that keeps its own anchor has moved it already.
			el.scrollTop = lastScrollTopRef.current + el.scrollHeight - heightAfterCommitRef.current;
			lastScrollTopRef.current = el.scrollTop;
			lastScrollHeightRef.current = el.scrollHeight;
			// A message on its way to its place glides on when a part of the chat closed, unless the person scrolled since.
			const movedSince = Math.max(lastUpGestureAtRef.current, lastDownGestureAtRef.current) > sentAtRef.current;
			const above = count > earlierCountRef.current && sentGlidesRef.current && !movedSince ? el.querySelector(":scope > .transcript-turn.reserved")?.previousElementSibling : null;
			if (!above || !glideToBottom(el, sentStop(el, above))) landSent();
		}
		earlierCountRef.current = count;
		laterDrawnRef.current = later;
	}, [earlier?.parts, later, landSent, glideToBottom]);

	// What was cleared comes back above: its end shows, where the person left off, and not the chat's beginning.
	useLayoutEffect(() => {
		const el = messagesElRef.current;
		if (!el || onEarlierMessages || !clearedComesBackRef.current) return;
		clearedComesBackRef.current = false;
		const before = heightAfterCommitRef.current;
		// Where the messages since then fill the view already, half of it goes to the ones that came back.
		const above = before > el.clientHeight + 1 ? el.clientHeight / 2 : 0;
		lastProgrammaticScrollAtRef.current = performance.now();
		el.scrollTop = el.scrollHeight - before - above;
		autoFollowRef.current = bottomDistance(el) <= FOLLOW_RESUME_BOTTOM_PX;
		lastScrollTopRef.current = el.scrollTop;
		lastScrollHeightRef.current = el.scrollHeight;
		setShowJumpToLatest(shouldShowJumpToLatest(el, empty));
	}, [onEarlierMessages, empty]);

	// Back in a room: where the person stood, once that turn is drawn, unless they moved first.
	useLayoutEffect(() => {
		const el = messagesElRef.current;
		const place = openAtRef.current;
		if (!el || !place) return;
		if (lastGestureAtRef.current > 0 || performance.now() - openedAtRef.current > PLACE_WAITS_MS) openAtRef.current = undefined;
		else if (goToPlace(el, place)) {
			placedRef.current = place;
			openAtRef.current = undefined;
			autoFollowRef.current = false;
			lastItemIdRef.current = items.at(-1)?.id ?? null;
			lastProgrammaticScrollAtRef.current = performance.now();
			lastScrollTopRef.current = el.scrollTop;
			lastScrollHeightRef.current = el.scrollHeight;
			setShowJumpToLatest(shouldShowJumpToLatest(el, empty));
		}
	}, [earlier?.parts, items, empty]);
	// What came while they were away: from its first line on, when it doesn't fit above the box.
	// Their own message stands over it, whole where it is short, by its end where it is long. Also where they had stood
	// further up: what is new comes before the old place, unless they moved since, or it is in view there.
	useLayoutEffect(() => {
		const el = messagesElRef.current;
		const above = el && newFrom && (autoFollowRef.current || lastGestureAtRef.current === 0) ? toNewLine(el, autoFollowRef.current) : 0;
		if (!el || !above) return;
		autoFollowRef.current = false;
		placedRef.current = undefined;
		lastProgrammaticScrollAtRef.current = performance.now();
		el.scrollTop += above;
		lastScrollTopRef.current = el.scrollTop;
		lastScrollHeightRef.current = el.scrollHeight;
		setShowJumpToLatest(shouldShowJumpToLatest(el, empty));
	}, [newFrom]);

	useLayoutEffect(() => {
		const el = messagesElRef.current;
		if (!el) return;

		const asking = items.some((item) => item.kind === "approval" && approvalAsking(item));
		if (askingRef.current && !asking) spokeAtRef.current = performance.now();
		askingRef.current = asking;
		if (busy) answerEndedRef.current = false;
		else if (wasBusyRef.current) answerEndedRef.current = true;
		wasBusyRef.current = busy;

		// A live send appends exactly one user message to the list as it was
		// (its last answer may get its unshown rest in the same render, so it
		// is compared by id); anything else that changes the first item (a
		// room switch, a fresh thread, a refetch after reattach) is a new list
		// and drops the reservation, so those still open at the bottom as before.
		const prevItems = prevItemsRef.current;
		prevItemsRef.current = items;
		// A part of the chat that closed stands above now, as it stood: the list begins further down and is no new one.
		const movedUp = prevItems.findIndex(({ id }) => id === items[0]?.id) > 0;
		// What comes right behind it in the same render, as the first step of a quick answer, changes nothing.
		const next = items.length > prevItems.length && (prevItems.length === 0 ? items.length === 1 : items[prevItems.length - 1]?.id === prevItems[prevItems.length - 1]?.id) ? items[prevItems.length] : undefined;
		// Only the chat's last turn may keep the space for an answer, or it stands as a hole over what came after. A task's run
		// can come with lines of the app before it, two at once, or in a saved copy that takes the place of this one.
		const newest = newestTurn(items);
		const cameWithMore = newest !== next && prevItems.length > 0 && items[0]?.id === prevItems[0]?.id && (!next || next.kind !== "user" || sentByTask(next)) && newest !== undefined && newest.id !== newestTurn(prevItems)?.id && !prevItems.some(({ id }) => id === newest.id);
		const sent = cameWithMore ? newest : next;
		// One the room took while it answered is part of the turn above it.
		// A task's instructions came with its answer, by themselves: who doesn't have the chat's end in view reads something else,
		// as the beginning of a long answer, and stays there.
		const readsOn = (item: ChatItem | undefined) => {
			if (item?.kind !== "user" || !item.task) return false;
			if (readsOnRef.current?.id !== item.id) readsOnRef.current = { id: item.id, on: !endSeen(el, newestTurn(prevItems)?.id) };
			return readsOnRef.current.on;
		};
		// On a computer of one's own a task's answer, or why there is none, is there whole as it comes; in a shared room it is written while they look.
		const cameWhole = sent !== undefined && sentByTask(sent) && (saysAfter(items, items.indexOf(sent), false) || items.slice(items.indexOf(sent) + 1).some(({ kind }) => kind === "system"));
		if (sent && cameWhole && !readsOn(sent) && el.clientHeight === 0) {
			// A file as large as the window lies over the chat, which opens at its end again: there is nothing to measure yet.
			autoFollowRef.current = true;
			if (reservedTurnId) { setReservedTurnId(null); return; }
		} else if (sent && cameWhole && !readsOn(sent)) {
			// It takes the space kept under the turn before.
			taskCameRef.current = sent.id;
			if (sent.id !== reservedTurnId) { setReservedTurnId(sent.id); return; }
		} else if (sent?.kind === "user" && !sent.steered && !fromOthers(sent) && !readsOn(sent)) {
			sentAtRef.current = spokeAtRef.current = performance.now();
			if (sent.id !== reservedTurnId) {
				// Render the reserved space first; this effect runs again for it.
				autoFollowRef.current = true;
				toLandRef.current = sent.id;
				setReservedTurnId(sent.id);
				return;
			}
		} else if (reservedTurnId && sent && readsOn(sent)) {
			// The space for an answer goes to the newest turn, or it would stand between the two; the view stays.
			taskCameRef.current = cameWhole ? sent.id : null;
			setReservedTurnId(sent.id);
			return;
		} else if (reservedTurnId && !backInPlace && items !== prevItems && items[0]?.id !== prevItems[0]?.id && !movedUp) {
			setReservedTurnId(null);
		} else if (sent?.kind === "system" && sent.call && lastUpGestureAtRef.current <= spokeAtRef.current) {
			// The line of a call follows what stands there: the space kept for an answer goes.
			autoFollowRef.current = true;
			if (reservedTurnId) { setReservedTurnId(null); return; }
		}

		if (reservedTurnId && taskCameRef.current === reservedTurnId) {
			taskCameRef.current = null;
			lastItemIdRef.current = lastItem?.id ?? null;
			lastProgrammaticScrollAtRef.current = performance.now();
			const to = fitTaskTurn(el);
			if (readsOn(newest)) {
				autoFollowRef.current = false;
				setShowJumpToLatest(shouldShowJumpToLatest(el, empty));
				return;
			}
			autoFollowRef.current = false;
			if (!glideToBottom(el, to)) el.scrollTop = to;
			lastScrollTopRef.current = el.scrollTop;
			lastScrollHeightRef.current = el.scrollHeight;
			setShowJumpToLatest(false);
			return;
		}

		// Back in a room that is still answering: its question stands at the top and the view stays there, as if the
		// person had never left. Never once the reader has moved.
		// What was asked in a call stands in the call's line: no older message is the question then.
		const asked = [...items].reverse().find((item) => (item.kind === "user" ? !item.steered : item.kind === "system" && !!item.call));
		const question = asked?.kind === "user" ? asked.id : undefined;
		if (movedUp) openedRef.current.list = items[0]?.id;
		if (items[0]?.id !== openedRef.current.list) openedRef.current = { list: items[0]?.id, asked: question };
		const added = (queued ?? []).map((message) => message.id);
		for (let at = items.length - 1; at >= 0; at--) {
			const item = items[at];
			if (item.kind !== "user") continue;
			if (!item.steered) break;
			if (!item.sender || item.sender.is === "you") added.push(item.id);
		}
		const joined = added.some((id) => !addedRef.current.includes(id));
		addedRef.current = added;
		if (joined && boxSentAtRef.current > 0 && lastUpGestureAtRef.current < boxSentAtRef.current) {
			spokeAtRef.current = performance.now();
			autoFollowRef.current = true;
			openedRef.current.asked = undefined;
		}
		if (busy && question && question === openedRef.current.asked && autoFollowRef.current) {
			if (reservedTurnId !== question) {
				setReservedTurnId(question);
				return;
			}
			openedRef.current.asked = undefined;
			fitReservedTurn(el);
			const above = el.querySelector(":scope > .transcript-turn.reserved")?.previousElementSibling;
			lastProgrammaticScrollAtRef.current = performance.now();
			el.scrollTop = above ? sentStop(el, above) : 0;
			lastScrollTopRef.current = el.scrollTop;
			lastScrollHeightRef.current = el.scrollHeight;
			lastItemIdRef.current = lastItem?.id ?? null;
			autoFollowRef.current = false;
			setShowJumpToLatest(shouldShowJumpToLatest(el, empty));
			return;
		}

		// What the person just sent failed or waits unsent: it leaves the place it had and stands last, under any older one,
		// with why under it. They see that, also with a glide of the send still on its way, unless they read further up since.
		// The answer's own message stays where it stood, when its line has room there.
		const unsent = [newestFailureLineId(items) ?? [], (queued ?? []).filter((message) => message.held).map((message) => message.id)].flat();
		const cameBack = unsent.some((id) => !unsentRef.current.includes(id)) && sentAtRef.current > 0 && lastUpGestureAtRef.current < sentAtRef.current;
		unsentRef.current = unsent;
		if (cameBack) {
			sentGlidesRef.current = false;
			lastItemIdRef.current = lastItem?.id ?? null;
			if (backInPlace && staysInPlace(el)) return;
			smoothScrollUntilRef.current = 0;
			glideTargetRef.current = null;
			autoFollowRef.current = true;
			pinToBottom(el);
			setShowJumpToLatest(false);
			return;
		}

		const lastItemId = lastItem?.id ?? null;
		const lastItemChanged = lastItemIdRef.current !== lastItemId;
		lastItemIdRef.current = lastItemId;
		const toLand = reservedTurnId !== null && toLandRef.current === reservedTurnId;
		toLandRef.current = null;
		if (toLand || (lastItemChanged && lastItem?.kind === "user" && !othersNewest && !readsOn(lastItem))) {
			autoFollowRef.current = true;
			if (toLand || lastItem?.id === reservedTurnId) {
				// The reserved turn is at least the box's height, so the bottom
				// of the list is the sent message in its place, under the end of
				// what was said before (fitReservedTurn). The
				// view stays where it lands: the answer grows below until the
				// reader scrolls down to it.
				fitReservedTurn(el);
				sentAtRef.current = performance.now();
				// A place this room was to open at is left with the message.
				openAtRef.current = undefined;
				// Older ones not sent stand under it, and may reach further down than the view: it goes to its place, not to the
				// end. Where the end was in view already it stands there at once: nothing just sent glides down.
				const above = el.querySelector(":scope > .transcript-turn.reserved")?.previousElementSibling;
				const to = above ? sentStop(el, above) : undefined;
				sentGlidesRef.current = true;
				if (((to ?? Infinity) < el.scrollTop || !glideToBottom(el, to)) && !landSent()) pinToBottom(el);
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

		showEndedAnswer(el);
		// Each reveal tick commits one items change, so while not following
		// this measures the growing reply once per tick and never per token.
		setShowJumpToLatest(shouldShowJumpToLatest(el, empty));
	}, [busy, empty, items, lastItem, showThinkingIndicator, reservedTurnId, pinToBottom, glideToBottom, landSent, showEndedAnswer, queuedKey, waitingLine?.length, othersNewest, askedSize]);

	useLayoutEffect(() => {
		const el = messagesElRef.current, message = el && !backInPlace ? sentRow(el) : null;
		if (!message) return;
		sentTopRef.current = topIn(el!, message);
		const sent = items.find((item) => item.id === reservedTurnId);
		sentTsRef.current = sent?.kind === "user" ? sent.ts : undefined;
	}, [items, reservedTurnId, backInPlace, queuedKey]);

	// Stop puts all that was written so far on the screen at once, and its line under it: who had the end in view keeps it.
	const stopHere = () => {
		const el = messagesElRef.current;
		if (el && endSeen(el, newestTurn(items)?.id)) autoFollowRef.current = true;
		onStop?.();
	};

	// The notice of a refused key takes its place from the chat, just as the message comes back not sent: that message
	// and its Try again stay in view, unless the reader has scrolled up since they sent it. A task that runs moves nothing.
	const isStopped = connectionStopped != null && !connectionStopped.answering;
	useEffect(() => {
		const el = messagesElRef.current;
		if (!el || !isStopped || lastUpGestureAtRef.current > sentAtRef.current) return;
		smoothScrollUntilRef.current = 0;
		autoFollowRef.current = true;
		pinToBottom(el);
	}, [isStopped, queued?.length, pinToBottom]);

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

	const accent = useRoomAccent(roomId);
	return (
		// Covered, it lays nothing out but its windows, which stand over the page.
		<div className="app" style={covering ? { display: "contents" } : undefined}>
			{!covering && <SidebarDrawerBackdrop />}
			{sidebar}

			{/* Inert as well as undisplayed: a browser that keeps focus on a hidden element must not let it answer the
			    room left's question. React 18 knows no `inert` prop, so the attribute is passed as a string. */}
			<div ref={workbenchRef} className={`workbench ${accent ? "in-room" : ""} ${withPreview ? "with-preview" : ""} ${workbenchClassName ?? ""}`.trim()} style={{ ...accent, ...workbenchStyle, ...(covering ? { display: "none" } : {}) }} {...(covering ? ({ inert: "" } as HTMLAttributes<HTMLDivElement>) : {})}>
				<main className={`main${roomId ? " has-room-colour" : ""}`} style={roomId ? roomColour(roomId) : undefined}>
					<RoomTopbar id={roomId} name={activeDisplay} now={roomNow === undefined ? (busy ? "works" : null) : roomNow} onHome={onHome} waiting={roomsWaiting} onSettings={onSettings}>{topbarActions}</RoomTopbar>
					{places && <RoomPlaceTabs places={places} />}

					{beforeMessagesSlot}
					<div className={showJumpToLatest ? `messages-frame has-jump${unseenOthers.size > 0 ? " says-who" : ""}` : "messages-frame"}>
						<div className="messages" ref={setMessagesNode} onScroll={handleMessagesScroll} data-has-unseen-latest={showJumpToLatest ? "true" : undefined}>
							{chatStartSlot}
							{onEarlierMessages && <p className="cleared-messages"><button type="button" onClick={() => { clearedComesBackRef.current = true; onEarlierMessages(); }}>Earlier messages</button></p>}
							<ReadAloudContext.Provider value={readAloud ?? null}>
							{/* The day line under the last part names the day this chat began: with no message in it yet, it dates nothing. */}
							{/* Each part on its own: one a later release wrote in a shape this page can't draw is left out, and the rest still show. */}
							{/* Someone who scrolls faster than the messages come sees that this isn't the beginning. Not before that: a chat that fits its page may have nothing earlier, and the line would only come and go. */}
							{earlier?.more && (earlier.parts.length > 0 || showJumpToLatest) && !(empty && earlier.unwritten) && <p className="earlier-more">Loading earlier messages…</p>}
							{earlier?.parts.map((part, at) => (
								<AppErrorBoundary key={part.seq} leaveOut>
									<DeleteHolder.Provider value={part.from}>
										<TranscriptItems
											byId={roomId ?? undefined}
											byName={activeDisplay}
											items={empty && part === earlier.parts.at(-1) && part.items.at(-1)?.id.startsWith("day_") ? part.items.slice(0, -1) : part.items}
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
											writtenBefore={lastWritten(earlier.parts[at - 1])}
											deletable={deletable}
										/>
									</DeleteHolder.Provider>
								</AppErrorBoundary>
							))}
							<PartBoundary what="Part of this chat" drawnFrom={items} instead={<PlainMessages items={given} />}>
							<TranscriptItems
								byId={roomId ?? undefined}
								byName={activeDisplay}
								items={items}
								empty={empty}
								// The chat goes on in a new part, as after an archive: its messages stand above, so it is no new room.
								emptySlot={earlier?.parts.some((part) => part.items.length > 0) ? null : emptySlot}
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
								busy={busyInChat}
								reservedTurnId={reservedTurnId}
								failureLineActions={failureLineActions}
								answerDrawnAtOnceId={answerDrawnAtOnceId}
								turnStatusLine={turnStatusLine}
								taskRuns={taskRuns}
								stepsElsewhere={stepsElsewhere}
								earlierStepsLater={earlierStepsLater}
								queuedSlot={queuedSlot}
								failedBelow={queued?.some((message) => message.failed)}
								cameBack={cameBack}
								edit={edit}
								deletable={deletable}
								later={later}
								writtenBefore={lastWritten(earlier?.parts.at(-1))}
							/>
							</PartBoundary>
							</ReadAloudContext.Provider>
						</div>
						<MarkedReply roomId={roomId ?? null} chat={messagesElRef} />
						{readAloud && <ReadAloudNow reader={readAloud} />}
						{showJumpToLatest && (
							<button type="button" ref={arrowComes} className={`jump-to-latest${jumpSays || unseenOthers.size > 0 ? " has-words" : ""}${busy && !jumpSays ? " is-growing" : ""}`} onClick={jumpToLatest} aria-label={jumpSays ? undefined : "Jump to latest message"} title={jumpSays ? undefined : "Jump to the newest message"}>
								<ArrowDownIcon /><span className="jump-words">{jumpWords(unseenOthers.size, busy, asksInChat !== undefined, reminds)}</span>
							</button>
						)}
					</div>
					{aboveComposerSlot && (
						<div className="above-composer-dock" ref={dockElRef}>
							<PartBoundary what="What stands here" drawnFrom={aboveComposerSlot}>{aboveComposerSlot}</PartBoundary>
						</div>
					)}
					<ConnectionBanner connected={connected} reconnectState={reconnectState} lossSaid={lossSaid} onReconnect={onReconnect} stopped={connectionStopped} />

					<div className="composer" ref={composerElRef}>
						{composerOverlaySlot}
						<div className={composerLayoutClass}>
							<div className="composer-stack">
							<ComposerInput
								lastSaid={lastSaid}
								keysOff={covering}
								onSend={sendFromBox}
								onStop={onStop && stopHere}
								stopVisible={stopVisible}
								stopDisabled={stopDisabled}
								stopLabel={stopLabel}
								textareaRef={textareaRef}
								placeholder={composerPlaceholder}
								sendUnavailable={sendUnavailable}
								sendTitle={connected || !sendUnavailable ? "Send" : "Waiting for the connection"}
								initialDraftValue={initialDraftValue}
								initialAsking={initialAsking}
								initialDraftBegun={initialDraftBegun}
								draftResetKey={draftResetKey}
								onAskingChange={onAskingChange}
								initialAnswers={initialAnswers}
								initialQuotes={initialQuotes}
								onAnswersChange={onAnswersChange}
								onAnswer={onAnswer}
								onQuestionGone={onQuestionGone}
								mention={mention}
								roomId={roomId}
								opening={opening}
								holdOff={holdOff}
								onSendHeld={sendHeld}
								heldEdit={heldEdit}
								waitsItsTurn={!!stopVisible && !!onSendNow && !waitingLine?.length && !mailWaits}
								statusSlot={<>{composerAttachSlot && <div className="composer-actions">{composerAttachSlot}</div>}{phone && contextSlot}</>}
								rightActions={<>{phone && composerRememberSlot}{composerRightActions}</>}
								stagingSlot={composerStagingSlot}
								allowEmptySend={composerAllowEmptySend}
								sendWaits={composerSendWaits}
								files={composerFiles}
								filesNotIn={composerFilesNotIn}
								stops={composerStops}
								onPasteFiles={composerOnPasteFiles}
								keyboardApproval={keyboardApproval}
								onSendNow={onSendNow && sendNowFromBox}
								onSendQueuedNow={onSendQueuedNow}
								queueRefusal={queueRefusal}
								onEscapeStop={onEscapeStop}
								onBoxHoldsChange={setBoxHolds}
								notice={composerNotice}
								notes={composerNotes}
								voice={connectionStopped?.answering && composerVoice ? { ...composerVoice, talk: undefined } : composerVoice}
								initialNote={initialNote}
								onNoteChange={onNoteChange}
							/>
							{/* Under the box how the room works: in which folder, who answers and whether it asks first. On a shared server, which has no folders, the meter and Remember stand at the left. */}
							<div className="composer-under-row">
								<div className="composer-under-left">
									{worksIn}
									{!phone && contextSlot}
									{!phone && composerRememberSlot && <div className="composer-actions composer-under-actions">{composerRememberSlot}</div>}
								</div>
								<div className="composer-under-right">{composerModelSlot?.(phone ? "header" : "row")}{roomMay}</div>
							</div>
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
