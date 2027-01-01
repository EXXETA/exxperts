import { createContext, useContext, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { COMMANDS_ASK_LINES, COMMANDS_OFF_LINE, COMMANDS_ON_LINE, COMPUTER_GIVEN_LINE, computerLateLine, folderAlreadyLine, folderPickedLine, worksThereAlreadyLine, worksThereLine, folderPickedThisTimeLine, folderRemovedLine, FOLDER_PANEL_PRESSES, type FolderPanelPress, MAY_DO, REMOVE, TURN_OFF, UNDO } from "../../../web-server/src/room-box/card-text";
import { PAGE_ASK_KINDS } from "../../../web-server/src/room-browser/send-words";
import { readShownParts } from "../../../web-server/src/everyday-apps/call-shown";
import { readCardWords } from "../../../web-server/src/everyday-apps/card-words";
import { readWrittenSince } from "../../../web-server/src/everyday-apps/mail-on-card";
import { readConnectorFormFields } from "../../../web-server/src/connector-form-ask";
import { useRemoteClientContext } from "../remote-client-context";
import type { RoomAskGiven } from "../work-look";
import type { ChatItem } from "../types";
import { said } from "../words";
import { composerTextarea } from "./Approval";
import { LineUndo } from "./memory-line";
import { FolderIcon, OwnComputerIcon, TerminalIcon } from "./icons";

type ApprovalItem = Extract<ChatItem, { kind: "approval" }>;
type Resolve = (requestId: string, value: any, label: string) => void;

/** Answers the card and hands the focus back: the card folds to a line, and focus must not die on the page. */
export function answerer(ask: ApprovalItem, onResolve: Resolve) {
	return (value: unknown, label: string): void => {
		onResolve(ask.requestId, value, label);
		composerTextarea()?.focus();
	};
}

/** Enter on this button does nothing, so a yes takes a click; Space stays for people who work by keyboard. True when it was Enter, so that its place can say so. */
export function refuseEnter(event: ReactKeyboardEvent<HTMLButtonElement>): boolean {
	if (event.key !== "Enter") return false;
	event.preventDefault();
	return true;
}

/**
 * What the room's asks send, given once by the page that holds the room's
 * connection. `press`: a yes on a site or commands card, or an Allow button on
 * a folder card, which opens the computer's window for as long as the button
 * says: sent once, and the card waits for the server's reply, which says what
 * was taken. `pressed`: the value of that card's press while it still waits, else undefined. `action`: a way
 * back on the line after a yes, true once the server has done it.
 */
export interface RoomAsks {
	press: (requestId: string, value: unknown) => void;
	pressed: (requestId: string) => unknown;
	action: (frame: { type: "room_folder_remove" | "room_folder_restore"; path: string } | { type: "room_commands_off" }) => Promise<boolean>;
	/** Keeps on the step whether its yes was taken back, so the saved conversation says so. */
	takenBack: (stepId: string, takenBack: boolean) => void;
	/** Whether this connection removed the folder, so its Undo can put it back: the server keeps that per connection. */
	removedHere: (path: string) => boolean;
	/** Opens Settings, Connectors on this connector's own page, and checks it there as Check connection does. */
	openConnector: (connectorId: string) => void;
	/** Opens what this room may do, where it works among it. */
	openMayDo: () => void;
	/** Shows the room's browser beside the chat. */
	openWorkspace: () => void;
	/** Whether it stands there now. */
	browserBeside: boolean;
	/** The person has its page in the middle of the answer. */
	browserHeld: boolean;
}
export const RoomAsksContext = createContext<RoomAsks | null>(null);
/** The ids of the steps in the answer the room is running, for the line under a yes for this answer only. */
export const RunningAnswerSteps = createContext<ReadonlySet<string>>(new Set());
type RoomAskAction = RoomAsks["action"];

type AfterStage = "given" | "taken-back";
type AfterFrame = Parameters<RoomAskAction>[0];
type AfterButton = { label: string; frame: AfterFrame; next: AfterStage };

/** Each stage of the line: its words, and the button that leads on with the frame it sends. */
function afterStage(given: RoomAskGiven, stage: AfterStage, answerRunning: boolean): { line: string | null; button: AfterButton | null } {
	if (given.kind === "folder") {
		// Given for this answer only: the pick put nothing on the list, so there is nothing to remove.
		// Files names it from then on, with its way to another.
		if (given.lasts === "work") return { line: worksThereLine(given.name), button: null };
		if (given.lasts === "answer") return { line: folderPickedThisTimeLine(given.access, given.name, answerRunning), button: null };
		return stage === "given"
			? { line: folderPickedLine(given.access, given.name), button: { label: REMOVE, frame: { type: "room_folder_remove", path: given.path }, next: "taken-back" } }
			: { line: folderRemovedLine(given.name), button: { label: UNDO, frame: { type: "room_folder_restore", path: given.path }, next: "given" } };
	}
	// Its way back asks first and takes what the room installed, so it is in the room's settings alone.
	if (given.kind === "computer") return { line: given.late ? computerLateLine(given.late) : COMPUTER_GIVEN_LINE, button: null };
	if (given.kind === "folder-already") return { line: given.lasts ? worksThereAlreadyLine(given.name) : folderAlreadyLine(given.access, given.name), button: null };
	// The Commands switch in Room settings is the way back after Turn off.
	return stage === "given" ? { line: COMMANDS_ON_LINE, button: { label: TURN_OFF, frame: { type: "room_commands_off" }, next: "taken-back" } } : { line: COMMANDS_OFF_LINE, button: null };
}

/**
 * The line under a yes: a press opens what this room may do, where it is switched, and its way back stands behind the words. Only the computer has both.
 * `id`: the step whose yes it is; `takenBack`: saved on that step. Undo shows
 * only while this connection holds the Remove: the server puts back only what
 * that connection removed.
 */
export function RoomAskAfterLine({ id, given, takenBack }: { id: string; given: RoomAskGiven; takenBack: boolean }) {
	const { remote } = useRemoteClientContext();
	const roomAsks = useContext(RoomAsksContext);
	const answerRunning = useContext(RunningAnswerSteps).has(id);
	const [sending, setSending] = useState(false);
	const stage: AfterStage = takenBack ? "taken-back" : "given";
	const { line, button } = afterStage(given, stage, answerRunning);
	if (line === null) return null;
	const words = <span className="memory-line-words is-whole"><span className="memory-line-sign">{given.kind === "commands" ? <TerminalIcon /> : given.kind === "computer" ? <OwnComputerIcon /> : <FolderIcon />}</span>{said(line)}</span>;
	const shown = button && (button.frame.type !== "room_folder_restore" || roomAsks?.removedHere(button.frame.path)) ? button : null;
	const press = (pressed: AfterButton) => {
		if (!roomAsks) return;
		setSending(true);
		void roomAsks.action(pressed.frame).then((done) => {
			if (!done) return;
			roomAsks.takenBack(id, pressed.next === "taken-back");
		}).finally(() => setSending(false));
	};
	return (
		<div className="learned-line learned-note box-room-after">
			<div className="learned-note-row" role={stage === "given" ? undefined : "status"}>
				{!remote && roomAsks && given.kind !== "folder" && (button || given.kind === "computer") ? <button type="button" className="learned-line-head" title={said(MAY_DO)} onClick={roomAsks.openMayDo}>{words}</button> : <span className="learned-line-head">{words}</span>}
				{!remote && roomAsks && shown && <LineUndo does={said(shown.label)} about={said(line)} busy={sending} onUndo={() => press(shown)} />}
			</div>
		</div>
	);
}

/** Each way back's frame, the server's reply to it, and the field that says it was done. */
const AFTER_REPLIES = {
	room_folder_remove: { reply: "room_folder_removed", done: "removed" },
	room_folder_restore: { reply: "room_folder_restored", done: "restored" },
	room_commands_off: { reply: "room_commands_turned_off", done: null },
} as const;

/**
 * The ways back's replies on one connection: `send` resolves when the server
 * answers its frame, and false when the connection goes first, so a lost reply
 * leaves the line as it was.
 */
export function roomAskReplies(post: (frame: object) => boolean) {
	const waiting: Array<{ reply: string; path: string; done: string | null; settle: (done: boolean) => void }> = [];
	// The folders this connection removed, which only its Undo can put back.
	const removed = new Set<string>();
	return {
		send: (frame: Parameters<RoomAskAction>[0]): Promise<boolean> => {
			const { reply, done } = AFTER_REPLIES[frame.type];
			const path = "path" in frame ? frame.path : "";
			if (!post(frame)) return Promise.resolve(false);
			return new Promise((settle) => waiting.push({ reply, path, done, settle }));
		},
		/** True when the frame was a reply this connection waited on. */
		take: (frame: { type?: unknown; path?: unknown; [field: string]: unknown }): boolean => {
			const at = waiting.findIndex((entry) => entry.reply === frame.type && (entry.done === null || entry.path === frame.path));
			if (at < 0) return false;
			const [entry] = waiting.splice(at, 1);
			const done = entry.done === null || frame[entry.done] === true;
			if (done && entry.reply === "room_folder_removed") removed.add(entry.path);
			if (entry.reply === "room_folder_restored") removed.delete(entry.path);
			entry.settle(done);
			return true;
		},
		removedHere: (path: string): boolean => removed.has(path),
		closed: (): void => {
			for (const entry of waiting.splice(0)) entry.settle(false);
		},
	};
}

const COMMANDS_LINE_KEYS = new Set(Object.keys(COMMANDS_ASK_LINES));

type RoomAskFrame = { kind?: unknown; access?: unknown; roomHasFolder?: unknown; canChoose?: unknown; line?: unknown; anyway?: unknown; choosing?: unknown; failure?: unknown; picture?: unknown; suggested?: unknown; work?: unknown; connector?: unknown; sent?: unknown; parts?: unknown; words?: unknown; changed?: unknown; since?: unknown; mayBeDone?: unknown; stamp?: unknown; readOnly?: unknown; destructive?: unknown; toolCallId?: unknown; page?: unknown; fields?: unknown; fieldLines?: unknown; on?: unknown; downloadBytes?: unknown };

/** A form's lines from the server, by field: each a line of words, read where it enters. */
function fieldLinesOf(value: unknown): Record<string, string> | undefined {
	if (typeof value !== "object" || value === null) return undefined;
	const lines = Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === "string");
	return lines.length > 0 ? Object.fromEntries(lines) : undefined;
}

const FOLDER_PANEL_PRESS_VALUES: ReadonlySet<unknown> = new Set(Object.values(FOLDER_PANEL_PRESSES));
/** The folder a card shows, only whole: a name, a path, whether one click may give it and the file named in it; or the room's own words for a place, which no press gives. */
function suggestedFolder(value: unknown): ApprovalItem["suggested"] {
	if (typeof value !== "object" || value === null) return undefined;
	const { name, path, once, file, named, reads } = value as Record<string, unknown>;
	if (typeof named === "string" && named !== "") return { named, once: false };
	if (typeof name !== "string" || typeof path !== "string" || typeof once !== "boolean") return undefined;
	return { name, path, once, ...(typeof file === "string" && file !== "" ? { file } : {}), ...(reads === true ? { reads } : {}) };
}

/** That the room would work in the folder, and what it could do there: a value the page doesn't know says the most. */
function workAsk(value: unknown): ApprovalItem["work"] {
	if (typeof value !== "object" || value === null) return undefined;
	const { changes, commands } = value as Record<string, unknown>;
	return { changes: changes !== false, commands: commands === "off" || commands === "asks" ? commands : "free" };
}

/** What a room's card may change while it stays open, from a frame that carries it: a field the frame leaves out stays as it was. */
export function roomAskState(frame: RoomAskFrame): Partial<ApprovalItem> {
	return {
		...("line" in frame ? { line: typeof frame.line === "string" ? frame.line : undefined } : {}),
		...("canChoose" in frame ? { canChoose: frame.canChoose !== false } : {}),
		...("choosing" in frame ? { choosing: FOLDER_PANEL_PRESS_VALUES.has(frame.choosing) ? frame.choosing as FolderPanelPress : null } : {}),
		...("suggested" in frame ? { suggested: suggestedFolder(frame.suggested) } : {}),
		...("failure" in frame ? { failure: typeof frame.failure === "string" ? frame.failure : undefined } : {}),
		...("fieldLines" in frame ? { fieldLines: fieldLinesOf(frame.fieldLines) } : {}),
		...mailState(frame),
	};
}

/** A mail or an event on a card: as it would go out now, its words to change, and what went to the same people since. A field the frame leaves out or empty changes nothing. */
function mailState(frame: RoomAskFrame): Partial<ApprovalItem> {
	const parts = readShownParts(frame.parts), words = readCardWords(frame.words), since = readWrittenSince(frame.since);
	return {
		...(parts ? { parts } : {}),
		...(words ? { words } : {}),
		...(frame.changed === true ? { changed: true as const } : {}),
		...(since.length > 0 ? { since } : {}),
		...(typeof frame.stamp === "number" ? { stamp: frame.stamp } : {}),
	};
}

/** The rows a page's question may have beside what it sends. Typed by the card's own fields, so a new row can't be left out here unseen. */
const PAGE_ASK_ROWS: Readonly<Record<Exclude<keyof NonNullable<ApprovalItem["page"]>, "kind">, true>> = { asks: true, shows: true, before: true, wrote: true, again: true, earlier: true, missing: true };

/** A page's question in the room's browser: what it is about, what the page itself asks and shows, and what the person wrote. */
function pageAsk(value: unknown): Partial<ApprovalItem> {
	if (typeof value !== "object" || value === null) return {};
	const given = value as Record<string, unknown>;
	const known = PAGE_ASK_KINDS.find((each) => each === given.kind);
	return known ? { page: { kind: known, ...Object.fromEntries(Object.keys(PAGE_ASK_ROWS).flatMap((row) => (typeof given[row] === "string" && given[row] ? [[row, given[row]]] : []))) } } : {};
}

/** A room's ask from its ui_request frame: the fields its card reads, by its kind. */
export function roomAskFields(frame: RoomAskFrame): Partial<ApprovalItem> {
	const line = typeof frame.line === "string" ? frame.line : undefined;
	const failure = { failure: typeof frame.failure === "string" ? frame.failure : undefined };
	if (frame.kind === "folder") return { access: frame.access === "write" ? "write" : "read", roomHasFolder: frame.roomHasFolder === true, canChoose: frame.canChoose !== false, line, suggested: suggestedFolder(frame.suggested), work: workAsk(frame.work), choosing: roomAskState({ choosing: frame.choosing }).choosing ?? null };
	if (frame.kind === "commands") return { commandsLine: line && COMMANDS_LINE_KEYS.has(line) ? line as ApprovalItem["commandsLine"] : undefined, anyway: frame.anyway === true, ...failure };
	if (frame.kind === "computer") return { on: frame.on === "mac" ? "mac" : "other", downloadBytes: typeof frame.downloadBytes === "number" ? frame.downloadBytes : 0, ...failure };
	if (frame.kind === "site") return { ...failure, ...(Array.isArray(frame.picture) ? { picture: frame.picture.map(String) } : {}) };
	if (frame.kind === "form") {
		return {
			connector: typeof frame.connector === "string" ? frame.connector : "",
			fields: readConnectorFormFields(frame.fields),
			fieldLines: fieldLinesOf(frame.fieldLines),
			...(typeof frame.toolCallId === "string" && frame.toolCallId ? { toolCallId: frame.toolCallId } : {}),
		};
	}
	if (frame.kind === "connector") {
		return {
			connector: typeof frame.connector === "string" ? frame.connector : "",
			sent: typeof frame.sent === "string" ? frame.sent : "",
			parts: readShownParts(frame.parts) ?? undefined,
			...mailState(frame),
			...(frame.mayBeDone === true ? { mayBeDone: true as const } : {}),
			...(frame.readOnly === true ? { readOnly: true as const } : frame.destructive === false ? { destructive: false as const } : {}),
			...(typeof frame.toolCallId === "string" && frame.toolCallId ? { toolCallId: frame.toolCallId } : {}),
			...pageAsk(frame.page),
			...failure,
		};
	}
	return {};
}

