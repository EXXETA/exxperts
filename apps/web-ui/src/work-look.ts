/**
 * How a room looks while it works: one card per stretch of work (thinking,
 * steps and questions in the order they came), whose rows read as plain
 * sentences and which folds to one line once the answer's text starts.
 * Everything here is built from the steps the page already has: no model is
 * asked for a word of it.
 */
import { MAKE_IMAGE_TOOL_NAME } from "../../web-server/src/pictures/picture-words";
import { ROOM_OFFER_TOOL } from "../../web-server/src/room-jobs/room-offer";
import { TASK_OFFER_TOOL } from "../../web-server/src/room-jobs/task-offer";
import { TASK_CHANGE_TOOL } from "../../web-server/src/scheduled-task-change";
import { notSent as pageDidNotSend, PAGE_ASK_MINE } from "../../web-server/src/room-browser/send-words";
import { everydayStepWords, isSent } from "./everyday-apps/step-words";
import { browserYesWords, noPageOpened, pagesNotOpened, sentIn } from "./browser-words";
import { allowedWords, seriousYes } from "./serious-yes";
import { fileSays, folderSays, programSays, type Says, searchSays } from "./plain-step";
import { GENERIC_TOOL_VIEWS } from "./tool-views";
import type { ChatItem } from "./types";
import { ASK_COMPUTER_LATE, ASK_FOLDER, ASK_FOR_COMMANDS_TOOL_NAME, ASK_FOR_COMPUTER_TOOL_NAME, ASK_FOR_FOLDER_TOOL_NAME, ASK_OUTCOME, ASKED_FOR_COMMANDS, ASKED_FOR_COMPUTER, ASKED_FOR_FOLDER, type AskOutcome, commandAsShown, type ComputerLate, type FolderAskAccess, type FolderLasts, LINUX_MISS_LINES, pageCardAddress, RUN_OUTSIDE_BOX_TOOL_NAME, WAITING_FOR_OK } from "../../web-server/src/room-box/card-text";
import { commandAborted, commandDeclined, connectorCallRefused, connectorDeclinedByPerson, connectorNotRunLine, isCommandStep, keptForYes, lastName, nobodyToApprove, pageNotOpened, pageSentOn, searchHeldBack, searchSkipped, taskGaveWay, taskChangeGaveWay, writeGaveWay, stoppedBeforeAnswer, stoppedBeforeAsking, stoppedBeforeFinished, waitedForMessage } from "./step-lines";
import type { BrowserStepNow } from "../../web-server/src/web-client-event-projection";
import { approvalAsking, declinedAnswer } from "./components/Approval";
import { waitsForBrowser } from "./browser-turn";
export { waitsForBrowser };
import { splitFencedBrief } from "./card-answers";
import { connectorApprovalSubject } from "../../web-server/src/room-approval-titles";
import { ASK_TO_OPEN_TOOL_NAME, EXXPERTS_GUIDE_TOOL_NAME, PERSISTENT_ROOM_FORGET_TOOL_NAME, PERSISTENT_ROOM_LEARN_NOW_TOOL_NAME } from "../../web-server/src/persistent-room-tool-policy";
import { jobStepFolded } from "./job-step-words";
import { MEMORY_RECALL_STEP } from "./memory-recall-display";
import { FORGET_STEP, FORGET_STEP_DELETED, forgetStepDone } from "./memory-surface-copy";
import { language, listOf, plural, said, small, t, tAs } from "./words";

type ToolItem = Extract<ChatItem, { kind: "tool" }>;
type ApprovalItem = Extract<ChatItem, { kind: "approval" }>;
type ThinkingItem = Extract<ChatItem, { kind: "thinking" }>;

/** What goes into a work card. An empty assistant message (one that never wrote a word) does not end a stretch. */
export function isWorkItem(item: ChatItem): boolean {
	return item.kind === "thinking" || item.kind === "tool" || item.kind === "approval" || (item.kind === "assistant" && !item.text.trim());
}

/** A card's pieces: a thinking row, a step (with the question it asked, when it asked one), or a question no step is known for. */
export type WorkPiece =
	/** `item`, the first thought; `group`, it and the thoughts right after it with nothing shown between (one row). */
	| { kind: "thinking"; item: ThinkingItem; group: ThinkingItem[] }
	| { kind: "step"; item: ToolItem; ask?: ApprovalItem }
	| { kind: "ask"; item: ApprovalItem };

/** The command a command question saved before the run question asks about, as the server wrote it under its fence; null for any other question. */
export function askedCommand(ask: ApprovalItem): string | null {
	const fenced = splitFencedBrief(ask.message) ?? splitFencedBrief(ask.detail);
	return fenced && /command/i.test(fenced.label) ? fenced.brief : null;
}

// The server clips a long command's preview far past this, so the heads of the two always agree.
const COMMAND_HEAD = 200;
const commandHead = (text: string) => text.trim().slice(0, COMMAND_HEAD);

/**
 * The step a question belongs to. The items do not link a question to its
 * step, and the steps of one message are all placed before the first of them
 * asks. A command question names its command: it belongs to the earliest
 * command step with that command that has not asked yet, since the steps of
 * a message are prepared in order. The run question carries its command
 * whole, as shown; one saved before it carries it under its fence, clipped
 * when long. The run-outside question is its step's until a yes. Any other question belongs to the newest
 * step still at work that has not asked; a step the page does not draw (a
 * hand-off) leaves its question a row of its own, never an earlier step's.
 * A room's folder, commands or computer card belongs to the earliest ask step of its
 * kind that has none, and a page card to the earliest page step for its
 * address. A connector question that names its call belongs to that call's
 * step and no other, so two calls at once each keep their own; one saved
 * before questions named their call is placed as any other question.
 */
function askOwner(pieces: WorkPiece[], ask: ApprovalItem): Extract<WorkPiece, { kind: "step" }> | null {
	const command = askedCommand(ask);
	const open = pieces.filter((piece): piece is Extract<WorkPiece, { kind: "step" }> => piece.kind === "step" && !piece.ask);
	// A room's folder, commands or computer card is its ask step's, ended or not: those asks come one at a time, in order.
	const askTool = ask.uiKind === "folder" ? ASK_FOR_FOLDER_TOOL_NAME : ask.uiKind === "commands" ? ASK_FOR_COMMANDS_TOOL_NAME : ask.uiKind === "computer" ? ASK_FOR_COMPUTER_TOOL_NAME : null;
	if (askTool !== null) return open.find((piece) => piece.item.name === askTool) ?? null;
	// A page card names its address: it is the earliest page step for that address, ended or not.
	// One for several pages is the step's that listed them (ask-for-pages.ts), or the first page's where they were opened together.
	if (ask.uiKind === "site" && ask.address !== undefined) {
		const first = ask.address.split("\n")[0];
		return open.find((piece) => piece.item.name === ASK_TO_OPEN_TOOL_NAME && pagesOf(piece.item).includes(first)) ?? open.find((piece) => piece.item.name === "fetch_url" && pageCardAddress(String(piece.item.args?.url ?? "")) === first) ?? null;
	}
	// So does a picture's, by its words.
	if (ask.picture) return open.find((piece) => piece.item.name === MAKE_IMAGE_TOOL_NAME && commandAsShown(String(piece.item.args?.prompt ?? "").trim()) === ask.detail) ?? null;
	if (ask.uiKind === "run") return open.find((piece) => piece.item.name === "bash" && commandAsShown(String(piece.item.args?.command ?? "")) === ask.command) ?? null;
	// Asking, answered no, or still waiting when exxperts closed: its step says so. After a yes the step runs, and the question keeps a row of its own, which says it ran outside.
	if (ask.uiKind === "outside") return askOpen(ask) || declinedAnswer(ask.done) || ask.unanswered === true ? open.find((piece) => isOutsideAskStep(piece.item, ask)) ?? null : null;
	if (command !== null) return open.find((piece) => isCommandStep(piece.item.name) && commandHead(String(piece.item.args?.command ?? "")) === commandHead(command)) ?? null;
	if (ask.uiKind === "connector" && ask.toolCallId) return open.find((piece) => piece.item.callId === ask.toolCallId) ?? null;
	// A connector's form asks for details, not whether the step may run: its answer never says the step was not done, so it keeps a row of its own.
	if (ask.uiKind === "form") return null;
	const newest = open.at(-1);
	return newest && !isCommandStep(newest.item.name) && (newest.item.status === "writing" || newest.item.status === "running") ? newest : null;
}

/** Whether a run-outside question is this step's: its command, at work or ended by that question's no or by the stop while it waited. A call refused before it asked never takes one. */
function isOutsideAskStep(item: ToolItem, ask: ApprovalItem): boolean {
	if (item.name !== RUN_OUTSIDE_BOX_TOOL_NAME || commandAsShown(String(item.args?.command ?? "")) !== ask.command) return false;
	return item.status === "running" || (!askOpen(ask) && (commandDeclined(item.result) || (ask.unanswered === true && stoppedBeforeAsking(item.result))));
}

/**
 * A question can come after words the answer wrote past the call that asks it, and then stands in a later stretch than its
 * step. The open questions after `end` that steps of `stretch` still wait for, so their card says it waits.
 */
export function askedLater(stretch: readonly ChatItem[], after: readonly ChatItem[]): ApprovalItem[] {
	const steps = stretch.filter((item): item is ToolItem => item.kind === "tool" && (item.status === "running" || item.status === "writing"));
	if (steps.length === 0) return [];
	const next = after.findIndex((item) => item.kind === "user" && !item.steered);
	const pieces: WorkPiece[] = steps.map((item) => ({ kind: "step", item }));
	return (next < 0 ? after : after.slice(0, next)).filter((item): item is ApprovalItem => {
		const step = item.kind === "approval" && askOpen(item) ? askOwner(pieces, item) : null;
		if (step) step.ask = item as ApprovalItem;
		return step !== null;
	});
}

/**
 * An ask to learn that went through: no row of its own. The answer says it will remember and the line under it says what
 * was noted, so the row said the same news a third time. One that couldn't ask keeps its row.
 */
const learnAskedQuietly = (item: ToolItem): boolean =>
	item.name === PERSISTENT_ROOM_LEARN_NOW_TOOL_NAME && item.status !== "error" && (item.details as { outcome?: unknown } | null | undefined)?.outcome !== "cant-run";

/** The addresses a step asked to open, as its card shows them. */
const pagesOf = (item: ToolItem): string[] => (Array.isArray(item.args?.addresses) ? item.args.addresses : []).flatMap((address: unknown) => pageCardAddress(String(address)) ?? []);

/** A page that wasn't opened so that all pages are asked for together: the step after it asks, and the page has a row once it opens. */
const askedWithOthers = (item: ToolItem): boolean => item.name === "fetch_url" && item.status === "error" && typeof item.result === "string" && item.result.startsWith("Not opened yet: ");

/** The pieces of one stretch, each question in the row of the step that asks it, or a row of its own. */
export function workPieces(stretch: ReadonlyArray<ChatItem>): WorkPiece[] {
	const pieces: WorkPiece[] = [];
	for (const item of stretch) {
		if (item.kind === "thinking") {
			const last = pieces[pieces.length - 1];
			if (last?.kind === "thinking") last.group.push(item);
			else pieces.push({ kind: "thinking", item, group: [item] });
		}
		else if (item.kind === "tool") {
			if (!learnAskedQuietly(item) && !askedWithOthers(item)) pieces.push({ kind: "step", item });
		}
		else if (item.kind === "approval") {
			const owner = askOwner(pieces, item);
			if (owner) owner.ask = item;
			else pieces.push({ kind: "ask", item });
		}
	}
	// Once a connector step has ended, askOwner no longer gives it its card, as a command's own words do after a
	// reload; with one connector step and one connector card in the stretch, the card can only be that step's.
	// A yes keeps its own row too, so the card still shows it; a No or no answer is said by the step's row.
	const steps = pieces.filter((piece) => piece.kind === "step");
	const asks = pieces.filter((piece) => piece.kind === "ask");
	if (steps.length === 1 && asks.length === 1 && !steps[0].ask && steps[0].item.name === "mcp" && connectorApprovalSubject(asks[0].item.title) !== null) {
		const ask = asks[0].item;
		steps[0].ask = ask;
		if (ask.stopped || ask.unanswered || declinedAnswer(ask.done)) return pieces.filter((piece) => piece.kind !== "ask");
	}
	// A page card that ended with no yes and no step of its own here (its step is in an earlier stretch): the step's row says what came of it.
	return pieces.filter((piece) => !(piece.kind === "ask" && piece.item.uiKind === "site" && piece.item.address !== undefined && (piece.item.stopped || piece.item.unanswered || declinedAnswer(piece.item.done))));
}

/** Whether the answer under way is at work in the room's browser: its newest step is one there, so between two of them, too. */
export function browserWorksNow(items: ReadonlyArray<ChatItem>): boolean {
	for (let index = items.length - 1; index >= 0; index--) {
		const item = items[index];
		if (item.kind === "tool") return item.name === "browser";
		if (item.kind === "user" && !item.steered) return false;
	}
	return false;
}

/**
 * The newest command still running in the answer under way, as the site
 * question's Running now row shows it, or null when none runs (a job an
 * earlier command left running can reach a site too). A message the room
 * took in while it answered doesn't end the answer. A step reads running from
 * the moment the model has written it, so only one the server said has begun
 * counts, and a command that waits for its own run-outside question has not.
 */
export function commandRunningNow(items: ReadonlyArray<ChatItem>): string | null {
	// A question comes after its step, so the scan back meets it first.
	const askedOutside = new Set<string>();
	for (let index = items.length - 1; index >= 0; index--) {
		const item = items[index];
		if (item.kind === "user" && !item.steered) return null;
		if (item.kind === "approval" && item.uiKind === "outside" && askOpen(item)) askedOutside.add(item.command ?? "");
		if (item.kind !== "tool" || !isCommandStep(item.name) || item.status !== "running" || item.startedAt === undefined) continue;
		const command = commandAsShown(String(item.args?.command ?? ""));
		if (!(item.name === RUN_OUTSIDE_BOX_TOOL_NAME && askedOutside.has(command))) return command;
	}
	return null;
}

/** A question still waiting for the person. */
export function askOpen(ask: ApprovalItem | undefined): boolean {
	return !!ask && approvalAsking(ask);
}

/** What a yes to a room's ask gave, as the line under it says it, and its way back. */
export type RoomAskGiven =
	| { kind: "folder"; path: string; name: string; access: FolderAskAccess; lasts: FolderLasts }
	// A pick of a folder the room could already use: nothing new to take back.
	| { kind: "folder-already"; name: string; access: FolderAskAccess; lasts?: "work" }
	| { kind: "commands" }
	/** `late`: why it isn't ready. */
	| { kind: "computer"; late?: ComputerLate };


const isLate = (value: unknown): value is ComputerLate => value === "on-its-way" || (typeof value === "string" && Object.hasOwn(LINUX_MISS_LINES, value));

const ASK_OUTCOMES: ReadonlySet<string> = new Set<AskOutcome>(["yes", "already", "not-now", "nobody", "not-asked"]);

/** Whether a step's details say a room's ask was answered yes: the room's folders or commands changed. */
export function roomAskYes(details: unknown): boolean {
	return !!details && typeof details === "object" && (details as Record<string, unknown>)[ASK_OUTCOME] === "yes";
}

/**
 * What a room's ask came to, from its step's details: its outcome, and on a
 * yes what it gave, for the line under it. Null for any other step, or an
 * ask whose details can't be read.
 */
export function roomAskResult(item: ToolItem): { outcome: AskOutcome; given: RoomAskGiven | null } | null {
	if (item.name !== ASK_FOR_FOLDER_TOOL_NAME && item.name !== ASK_FOR_COMMANDS_TOOL_NAME && item.name !== ASK_FOR_COMPUTER_TOOL_NAME) return null;
	const details = item.details && typeof item.details === "object" ? item.details : {};
	const outcome = details[ASK_OUTCOME];
	if (typeof outcome !== "string" || !ASK_OUTCOMES.has(outcome)) return null;
	const folder = details[ASK_FOLDER];
	const named = folder && typeof folder.path === "string" && typeof folder.name === "string" && (folder.access === "read" || folder.access === "write") ? { path: folder.path as string, name: folder.name as string, access: folder.access as FolderAskAccess } : null;
	if (outcome === "already" && item.name === ASK_FOR_FOLDER_TOOL_NAME) return { outcome, given: named ? { kind: "folder-already", name: named.name, access: named.access, ...(folder.lasts === "work" ? { lasts: "work" } : {}) } : null };
	if (outcome !== "yes") return { outcome: outcome as AskOutcome, given: null };
	if (item.name === ASK_FOR_COMMANDS_TOOL_NAME) return { outcome, given: { kind: "commands" } };
	if (item.name === ASK_FOR_COMPUTER_TOOL_NAME) return { outcome, given: { kind: "computer", ...(isLate(details[ASK_COMPUTER_LATE]) ? { late: details[ASK_COMPUTER_LATE] } : {}) } };
	// A pick that doesn't say how long it lasts went on the room's list.
	return { outcome, given: named ? { kind: "folder", ...named, lasts: folder.lasts === "answer" || folder.lasts === "work" ? folder.lasts : "room" } : null };
}

/** Where a step stands, as its row shows it. */
export type StepState = "writing" | "asking" | "running" | "done" | "failed" | "denied" | "stopped";

export function stepState(item: ToolItem, ask: ApprovalItem | undefined): StepState {
	if (askOpen(ask)) return "asking";
	// Said no, or Stop answered for the person: not run, even before the step's own result comes back.
	if (ask && item.status !== "done" && (ask.stopped || declinedAnswer(ask.done))) return "denied";
	if (item.status === "writing") return "writing";
	if (item.status === "running") return "running";
	// The room's folder and commands asks land the stop's answer to their question as their own answer, so it ends them too.
	const askStopped = roomAskResult(item)?.outcome === "not-asked" && stoppedBeforeAsking(item.result);
	if (item.status === "done" && (item.name === "browser" || item.name === ASK_TO_OPEN_TOOL_NAME) && pageNotOpened(item) !== null) return "denied";
	if (item.status === "done" && !askStopped) return "done";
	if (item.status === "stopped" || askStopped || (item.status === "error" && (commandAborted(item.result) || stoppedBeforeAsking(item.result) || stoppedBeforeAnswer(item.result) || stoppedBeforeFinished(item.result)))) return "stopped";
	if (item.status === "error" && (commandDeclined(item.result) || nobodyToApprove(item.result) || connectorNotRunLine(item) !== null || connectorCallRefused(item) || pageNotOpened(item) !== null)) return "denied";
	return answeredStep(item) ? "done" : "failed";
}

/** The kind of a step, for its icon and for the folded line. */
export type StepKind = "read" | "write" | "edit" | "command" | "search" | "web" | "page" | "list" | "handoff" | "connector" | "browser" | "memory" | "skill" | "folder-ask" | "commands-ask" | "computer-ask" | "pages-ask" | "picture" | "other";

export function stepKind(name: string): StepKind {
	switch (name) {
		case "read":
		case "read_file":
		case "new_files":
		case "artifact_read":
			return "read";
		case "write":
		case "keep_new_file":
		case "artifact_write":
		case "artifact_write_html_deck":
			return "write";
		case "edit":
			return "edit";
		case "bash":
		case RUN_OUTSIDE_BOX_TOOL_NAME:
			return "command";
		case "grep":
		case "find":
		case "search_file":
		case "kb_search":
			return "search";
		case "web_search":
			return "web";
		case "fetch_url":
			return "page";
		case "ls":
		case "artifact_list":
			return "list";
		case "browser":
			return "browser";
		case "delegate_task":
			return "handoff";
		case "mcp":
			return "connector";
		case "memory_recall":
		case PERSISTENT_ROOM_LEARN_NOW_TOOL_NAME:
		case PERSISTENT_ROOM_FORGET_TOOL_NAME:
			return "memory";
		case "read_skill":
			return "skill";
		case ASK_FOR_FOLDER_TOOL_NAME:
			return "folder-ask";
		case ASK_FOR_COMMANDS_TOOL_NAME:
			return "commands-ask";
		case ASK_FOR_COMPUTER_TOOL_NAME:
			return "computer-ask";
		case ASK_TO_OPEN_TOOL_NAME:
			return "pages-ask";
		case MAKE_IMAGE_TOOL_NAME:
			return "picture";
		default:
			return "other";
	}
}

const PROGRAMS_WITH_VERBS = new Set(["git", "npm", "pnpm", "yarn", "npx", "node", "python", "python3", "docker", "kubectl", "cargo", "go", "make", "brew", "pip", "pip3", "gh", "dotnet", "mvn", "gradle"]);

/** What a command runs, in a word or two: "git status", "ls", "npm test". The whole command shows when its row is opened. */
function commandName(tokens: ShellToken[]): string {
	// A quote that never closes takes in the rest of the line, so its word is read up to its first space.
	const words = tokens.flatMap((token) => ("op" in token ? [] : [token.unclosed ? token.word.split(/\s/)[0] : token.word])).filter((word) => !/^[A-Z_][A-Z0-9_]*=/.test(word));
	const first = lastName(words[0] ?? "");
	if (!first) return t("a command");
	const second = words[1] ?? "";
	return PROGRAMS_WITH_VERBS.has(first) && /^[a-z][\w:-]*$/.test(second) ? `${first} ${second}` : first;
}

/**
 * What a command does, for the common read-only ones the card can say in
 * plain words (on a Mac's or Linux's shell, or Windows' own names for the
 * same); "run" for every other one program; "line" for a command that
 * chains or wraps several things (a pipe, a list, a redirect, a second
 * program inside it, a loop, a script of several lines), which only the
 * command itself says.
 */
export type CommandAction =
	| { kind: "list"; folder: string }
	| { kind: "read"; files: string[] }
	| { kind: "search"; word: string; where: string }
	| { kind: "git-status" }
	| { kind: "git-diff"; file: string }
	| { kind: "git-log" }
	| { kind: "run"; program: string }
	/** `line`: the command's first line after the settings it begins with, with " …" after it when more lines follow. */
	| { kind: "line"; line: string };

type ShellToken = { word: string; unclosed?: boolean } | { op: string };

/**
 * A command line's words with their quotes taken off, and the operators between them. A backslash escapes only a space, a quote or an operator's character, so a Windows path keeps its own.
 * A second program inside double quotes (`"$(date)"`, a backtick) runs as one outside them does, so it is an operator too; in single quotes, or escaped, it is only words.
 */
function shellTokens(command: string): ShellToken[] {
	const tokens: ShellToken[] = [];
	let word = "";
	let inWord = false;
	let quote: "'" | '"' | null = null;
	const endWord = () => {
		if (inWord) tokens.push(quote ? { word, unclosed: true } : { word });
		word = "";
		inWord = false;
	};
	for (let index = 0; index < command.length; index++) {
		const char = command[index];
		if (quote) {
			if (char === quote) quote = null;
			else if (quote === '"' && char === "\\" && /["\\$`]/.test(command[index + 1] ?? "")) word += command[++index];
			else {
				if (quote === '"' && (char === "`" || (char === "$" && command[index + 1] === "("))) tokens.push({ op: char });
				word += char;
			}
			continue;
		}
		if (char === "'" || char === '"') {
			quote = char;
			inWord = true;
		} else if (char === "\\" && /[\s'"|;&<>`$]/.test(command[index + 1] ?? "")) {
			word += command[++index];
			inWord = true;
		} else if (/\s/.test(char)) endWord();
		else if (/[|;&<>`]/.test(char) || (char === "$" && command[index + 1] === "(")) {
			endWord();
			const op = /^(&&|\|\||>>|[|;&<>`$])/.exec(command.slice(index))![0];
			tokens.push({ op });
			index += op.length - 1;
		} else {
			word += char;
			inWord = true;
		}
	}
	endWord();
	return tokens;
}

const LIST_PROGRAMS = new Set(["ls", "dir", "gci", "get-childitem", "tree"]);
const READ_PROGRAMS = new Set(["cat", "head", "tail", "less", "more", "bat", "nl", "type", "gc", "get-content"]);
const SEARCH_PROGRAMS = new Set(["grep", "egrep", "fgrep", "rg", "ag", "ack", "findstr", "select-string", "sls"]);
// Options that take the next word as their value, so it is neither the word searched for nor a file, by kind of program.
// PowerShell's own options ("-Tail") are matched in any case, a letter option ("-A") only as written.
const VALUE_OPTIONS = {
	list: new Set(["-I", "-L", "-depth", "-filter", "-include", "-exclude"]),
	read: new Set(["-n", "-c", "--lines", "--bytes", "-tail", "-totalcount", "-head", "-first", "-encoding"]),
	search: new Set(["-A", "-B", "-C", "-m", "-g", "-t", "-f", "--max-count", "--glob", "--type", "--include", "--exclude", "--exclude-dir", "--file", "-encoding", "-context"]),
};
const PATTERN_OPTIONS = new Set(["-e", "--regexp", "-pattern"]);
const PATH_OPTIONS = new Set(["-path", "-literalpath"]);

/** The words of a command that are neither options nor an option's value; an option's pattern or path is taken out first. */
function commandOperands(words: string[], valueOptions: ReadonlySet<string>): { operands: string[]; pattern?: string; path?: string } {
	const operands: string[] = [];
	let pattern: string | undefined;
	let path: string | undefined;
	for (let index = 0; index < words.length; index++) {
		const word = words[index];
		const option = /^-[A-Za-z]{2,}$/.test(word) ? word.toLowerCase() : word;
		if (PATTERN_OPTIONS.has(option)) pattern ??= words[++index];
		else if (PATH_OPTIONS.has(option)) path ??= words[++index];
		else if (valueOptions.has(option)) index++;
		else if (word === "--") continue;
		else if (/^-/.test(word) && word.length > 1) continue;
		else if (/^\/[a-z?]$/i.test(word)) continue;
		else operands.push(word);
	}
	return { operands, pattern, path };
}

// Far more than a row shows on a desktop, where the row cuts the line with "…"; on a phone the row takes the lines it needs.
const LINE_HEAD = 300;

// A value's variable ("$A", "${A:-b}"); a form that can hold a space or a quote of another kind ("${A:-$(b)}", "$'a b'") is no plain one.
const VARIABLE = String.raw`\$(?:\w|\{[^{}$"'\x60\\()]*\})`;
// A space, or a line that goes on with the next.
const GAP = String.raw`(?:\s|\\\r?\n)`;
// A setting before what runs ("NAME=value", its value plain, quoted or a variable) and the ";", "&&", space or line end after it.
// A value that runs something itself ("$(date)", a backtick) is no plain setting, nor is one an operator or a comment follows.
const SETTING = new RegExp(String.raw`^[A-Za-z_]\w*=(?:'[^']*'|"(?:[^"\\$\x60]|\\[^]|${VARIABLE})*"|\\.|${VARIABLE}|[^\s'"\\$\x60;&|<>()])*(?:${GAP}*(?:;|&&)${GAP}*|${GAP}+|$)(?!${GAP}|[;&|<>#])`);

/** A command from what it runs on, without the settings at its start; nothing but settings stays as it is. */
function withoutSettings(command: string): string {
	let rest = command;
	for (let setting = SETTING.exec(rest); setting; setting = SETTING.exec(rest)) rest = rest.slice(setting[0].length);
	return rest || command;
}

export function commandAction(command: string): CommandAction {
	const whole = command.trim();
	const lines = withoutSettings(whole).split(/\r?\n/);
	// The token reader takes a line break for a space, so a script of several lines is named by its first line before any of its words are read as one program's.
	if (/\n/.test(whole)) return { kind: "line", line: `${lines[0].trimEnd().slice(0, LINE_HEAD)}${lines.length > 1 ? " …" : ""}` };
	let tokens = shellTokens(command);
	// Decided on the whole line, before "cd src &&" is cut: "cd src && npm test" is named by itself, unless plain words below say what it does ("cd src && ls").
	const run: CommandAction = tokens.some((token) => "op" in token) ? { kind: "line", line: lines[0].slice(0, LINE_HEAD) } : { kind: "run", program: commandName(tokens) };
	// "cd src && ls" lists src's folder as much as "ls src" does.
	let cdFolder = "";
	if (tokens.length > 3 && "word" in tokens[0] && tokens[0].word === "cd" && "word" in tokens[1] && "op" in tokens[2] && tokens[2].op === "&&") {
		cdFolder = tokens[1].word;
		tokens = tokens.slice(3);
	}
	if (tokens.some((token) => "op" in token)) return run;
	const words = (tokens as { word: string }[]).map((token) => token.word);
	while (words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0])) words.shift();
	const program = lastName(words[0] ?? "").toLowerCase().replace(/\.exe$/, "");
	const rest = words.slice(1);
	if (LIST_PROGRAMS.has(program)) {
		const { operands, path } = commandOperands(rest, VALUE_OPTIONS.list);
		const folder = path ?? operands[0] ?? cdFolder;
		return { kind: "list", folder: folder === "." || folder === "./" ? "" : folder };
	}
	if (READ_PROGRAMS.has(program)) {
		const { operands, path } = commandOperands(rest, VALUE_OPTIONS.read);
		const files = (path ? [path] : operands).filter((word) => !/^[+-]?\d+$/.test(word));
		return files.length ? { kind: "read", files } : run;
	}
	const search = (args: string[]): CommandAction => {
		const { operands, pattern, path } = commandOperands(args, VALUE_OPTIONS.search);
		const word = pattern ?? operands.shift();
		if (!word) return run;
		const where = path ?? operands[0] ?? "";
		return { kind: "search", word, where: where === "." ? "" : where };
	};
	if (SEARCH_PROGRAMS.has(program)) return search(rest);
	if (program === "git") {
		// "git -C repo status": the folder after -C is not the verb.
		const sub = rest.findIndex((word, index) => !word.startsWith("-") && rest[index - 1] !== "-C");
		const verb = rest[sub];
		const after = rest.slice(sub + 1);
		if (verb === "status") return { kind: "git-status" };
		if (verb === "log") return { kind: "git-log" };
		if (verb === "grep") return search(after);
		if (verb === "diff") {
			const { operands } = commandOperands(after, VALUE_OPTIONS.read);
			return { kind: "git-diff", file: operands.find((word) => /[./\\]/.test(word) && !/^[\w.-]+\.\.[\w.-]*$/.test(word)) ?? "" };
		}
	}
	return run;
}

// Programs that end with 1 when they worked and there was nothing to find, or a difference: a real failure of theirs is 2 or more.
const FINDS_NOTHING = new Set(["grep", "egrep", "fgrep", "rg", "ag", "pgrep", "pidof"]);
const FINDS_A_DIFFERENCE = new Set(["diff", "cmp"]);

/** What a command that ended with this code says, when that is an answer and not a failure: "Found nothing", "Found a difference". Only where the code is surely that program's: one alone, or the last of a pipe. */
export function answeredByCode(command: string, exitCode: number | undefined): string | null {
	if (exitCode !== 1 || /\n/.test(command.trim())) return null;
	const tokens = shellTokens(withoutSettings(command.trim()));
	if (tokens.some((token) => "op" in token && token.op !== "|")) return null;
	const words = tokens.slice(tokens.map((token) => "op" in token).lastIndexOf(true) + 1).flatMap((token) => ("word" in token ? [token.word] : []));
	const program = lastName(words[0] ?? "").toLowerCase();
	return FINDS_NOTHING.has(program) ? "Found nothing" : FINDS_A_DIFFERENCE.has(program) ? "Found a difference" : null;
}

/** The same for a step of the chat, whose code stands at the end of what it printed, and for a page that sent on to another site. */
const answeredStep = (item: ToolItem): boolean =>
	pageSentOn(item) || searchSkipped(item) || writeGaveWay(item) || taskGaveWay(item) || taskChangeGaveWay(item) || isCommandStep(item.name) && typeof item.result === "string" && /(?:^|\n)Command exited with code 1\s*$/.test(item.result) && answeredByCode(String(item.args?.command ?? ""), 1) !== null;

/** The kind a command counts as on the folded line and for its icon: listing a folder counts as listing one. */
export function commandKind(action: CommandAction): StepKind {
	return action.kind === "list" ? "list" : action.kind === "read" ? "read" : action.kind === "search" ? "search" : "command";
}

/** What a command is for, as the room told the person when it ran it (room-command-tool.ts), on one line. "" where it said nothing. */
export function commandDoing(item: { name: string; args?: any }): string {
	return isCommandStep(item.name) && typeof item.args?.doing === "string" ? doingWords(item.args.doing) : "";
}
export function doingWords(told: string): string {
	const words = told.replace(/\s+/g, " ").trim().replace(/[.…:]+$/, "");
	return `${words.charAt(0).toUpperCase()}${words.slice(1, 80)}`;
}

/** A step's kind, a command's from what it does. */
export function itemKind(item: ToolItem): StepKind {
	// A connector's own tool, called directly, is a connector's step as the `mcp` tool's is: the room names its connector on it.
	if (typeof item.details?.connectorId === "string") return "connector";
	return isCommandStep(item.name) ? commandKind(commandAction(String(item.args?.command ?? ""))) : stepKind(item.name);
}

/**
 * A command's sentence: the verb as a question asks it, while it runs, once
 * done and when it failed, and what it acts on, "Listed src", "Searched the
 * code for “limit”", "Ran npm test"; `code` when the name is the command
 * itself, drawn as the opened row draws a command: "Ran `cd src && npm test`".
 */
export function commandSentence(action: CommandAction): { verbs: [string, string, string, string]; name: string; where?: string; code?: boolean } {
	switch (action.kind) {
		case "list":
			return { verbs: ["List", "Listing", "Listed", "Couldn't list"], name: action.folder ? lastName(action.folder) || action.folder : t("the folder") };
		case "read":
			return { verbs: [tAs("Read", "to do"), "Reading", "Read", "Couldn't read"], name: action.files.length === 1 ? lastName(action.files[0]) : plural(action.files.length, "{n} file|{n} files") };
		case "search":
			return { verbs: ["Search the code for", "Searching the code for", "Searched the code for", "Couldn't search the code for"], name: `“${action.word.slice(0, 80)}”`, where: action.where ? lastName(action.where) || action.where : undefined };
		case "git-status":
			return { verbs: ["Check what changed", "Checking what changed", "Checked what changed", "Couldn't check what changed"], name: "" };
		case "git-diff":
			if (!action.file) return { verbs: ["Look at the changes", "Looking at the changes", "Looked at the changes", "Couldn't look at the changes"], name: "" };
			return { verbs: ["Look at the changes in", "Looking at the changes in", "Looked at the changes in", "Couldn't look at the changes in"], name: lastName(action.file) };
		case "git-log":
			return { verbs: [tAs("Read the history", "to do"), "Reading the history", "Read the history", "Couldn't read the history"], name: "" };
		case "run":
			return { verbs: ["Run", "Running", "Ran", "Couldn't run"], name: action.program };
		case "line":
			return { verbs: ["Run", "Running", "Ran", "Couldn't run"], name: action.line, code: true };
	}
}

/** The same in the chat once it is no question: what the command did, never the command itself, which a press further shows. */
export function commandSays(action: CommandAction): Says {
	switch (action.kind) {
		case "list": return { verbs: ["Listing", "Listed", "Couldn't list"], name: folderSays(action.folder) };
		case "read": return { verbs: ["Reading", "Read", "Couldn't read"], name: fileSays(action.files) };
		case "search": return searchSays(action.word, action.where);
		case "run": return programSays(action.program);
		case "line": return programSays("");
	}
	const { verbs: [, ...verbs], name, where } = commandSentence(action);
	return { verbs, name, where };
}

/** How much a write or the page's copy of it holds: "800 B", "4.2 KB", "12 KB". */
export function sizeText(chars: number): string {
	if (chars < 1024) return `${chars} B`;
	const kb = chars / 1024;
	return kb < 10 ? `${kb.toFixed(1)} KB` : `${Math.round(kb)} KB`;
}

/** What a finished step's row says besides what it did: that it found nothing, or what the person allowed a page. */
export function stepResultWords(item: ToolItem): string {
	if (item.status !== "done") return "";
	const kind = stepKind(item.name);
	const result = typeof item.result === "string" ? item.result : "";
	if (kind === "browser") return browserYesWords(item.details);
	const looks = item.name === "search_file" || item.name === "grep" || item.name === "find" || item.name === "ls";
	return looks && (!result.trim() || /^No (?:matches|files found)|^\(empty directory\)/i.test(result)) ? t("nothing found") : "";
}

/** A browser step with what it just said of itself: the page shows, the person has the browser, or the room has it again. */
export function withBrowserNow(item: ToolItem, now: BrowserStepNow, at: number): ToolItem {
	if (now === "shows") return { ...item, pageShows: true };
	const yours = item.yours ?? [];
	const open = yours.at(-1);
	const waits = open !== undefined && open.to === undefined;
	if (now === "yours") return waits ? item : { ...item, yours: [...yours, { from: at }] };
	return waits ? { ...item, yours: [...yours.slice(0, -1), { from: open.from, to: at }] } : item;
}

const handsOver = (item: ToolItem): boolean => item.name === "browser" && item.args?.action === "hand_over";

/**
 * When a stretch of steps ended: as what the room wrote after it began. What the person wrote next says nothing of it, as
 * it may be hours later: there the last step's own end counts.
 */
export function stretchEnd(run: readonly ChatItem[], next: (ChatItem & { ts?: number }) | undefined): number | undefined {
	if (next?.kind !== "user") return next?.ts;
	const ends = run.flatMap((item) => (item.kind === "tool" && item.endedAt !== undefined ? [item.endedAt] : []));
	return ends.length > 0 ? Math.max(...ends) : undefined;
}

/** How much of the time from `from` to `to` the room waited for the person: a question open, or its browser in their hands. Two at once count once. */
export function personsTime(items: readonly ChatItem[], from: number, to: number): number {
	const waits = items.flatMap((item): Array<[number, number]> => {
		if (item.kind === "approval" && item.openedAt !== undefined) {
			const from = item.waitsFrom ?? item.openedAt;
			return [[from, item.answeredAt ?? (askOpen(item) ? to : from)]];
		}
		if (item.kind === "tool" && item.yours) return item.yours.map((turn) => [turn.from, turn.to ?? to]);
		// Read back from the saved chat, the step's result says it. One saved before it did knows only its own ends.
		if (item.kind === "tool" && item.name === "browser" && Array.isArray(item.details?.personHad)) return item.details.personHad.map((turn: { from: number; to: number }) => [turn.from, turn.to]);
		return item.kind === "tool" && handsOver(item) && item.startedAt !== undefined ? [[item.startedAt, item.endedAt ?? (item.status === "running" ? to : item.startedAt)]] : [];
	}).map(([start, end]): [number, number] => [Math.max(start, from), Math.min(end, to)]).filter(([start, end]) => end > start).sort(([a], [b]) => a - b);
	let [waited, until] = [0, from];
	for (const [start, end] of waits) {
		waited += Math.max(0, end - Math.max(start, until));
		until = Math.max(until, end);
	}
	return waited;
}

const PRICE = /(?:CHF|EUR|USD|GBP|Fr\.|[€$£])\s?\d[\d.,'’]*|\d[\d.,'’]*\s?(?:CHF|EUR|USD|GBP|Fr\.|[€$£])/g;
/** What the person said yes to where a page pays, deletes or publishes, in the words of its question: "Pay CHF 148.00 at alpenboots.example". Null for any other question, or one with no yes. */
export function allowedThing(ask: ApprovalItem): string | null {
	const { page, connector } = ask;
	if (!page || (page.kind !== "money" && page.kind !== "delete" && page.kind !== "publish")) return null;
	if (!ask.done || ask.stopped || ask.unanswered || declinedAnswer(ask.done)) return null;
	const site = connector ?? "";
	const asked = ask.title.lastIndexOf(site ? ` on ${site}?` : "?");
	const step = (asked > 0 ? ask.title.slice(0, asked) : ask.title).trim();
	const pressed = /^Press “(.+)”$/.exec(step)?.[1] ?? said(step);
	// The amount stands on the button, or beside it where the question showed one price alone.
	const prices = [...new Set((page.shows ?? "").match(PRICE) ?? [])];
	const amount = page.kind === "money" && !pressed.match(PRICE) && prices.length === 1 ? ` (${prices[0]})` : "";
	const thing = `${pressed}${amount}`;
	return site ? t("{thing} at {site}", { thing, site }) : thing;
}

/** A step's, a card's or a thought's own time, from a second on: a shorter one is no wait, so it says nothing. */
export function tookText(ms: number): string {
	return ms < 1000 ? "" : durationText(ms);
}

/** "0.4 s", "3.4 s", "12 s", "1 min 12 s". */
export function durationText(ms: number): string {
	const seconds = Math.max(0, ms) / 1000;
	if (seconds < 10) return `${seconds.toFixed(1)} s`;
	const whole = Math.round(seconds);
	return whole < 60 ? `${whole} s` : `${Math.floor(whole / 60)} min ${whole % 60} s`;
}

const KIND_PHRASES: Record<StepKind, (count: number) => string> = {
	read: (n) => plural(n, "read a file|read {n} files"),
	write: (n) => plural(n, "wrote a file|wrote {n} files"),
	edit: (n) => plural(n, "edited a file|edited {n} files"),
	command: (n) => plural(n, "ran a command|ran {n} commands"),
	search: () => t("looked through the files"),
	web: () => t("searched the web"),
	page: (n) => plural(n, "opened a page|opened {n} pages"),
	list: () => t("looked through the files"),
	handoff: (n) => plural(n, "handed off a task|handed off {n} tasks"),
	browser: () => t("used the browser"),
	connector: () => t("used a connector"),
	memory: () => small(MEMORY_RECALL_STEP.done),
	skill: (n) => plural(n, "read a skill|read {n} skills"),
	"folder-ask": (n) => timesOf(said(ASKED_FOR_FOLDER))(n),
	"pages-ask": () => t("asked to open pages"),
	"commands-ask": (n) => timesOf(said(ASKED_FOR_COMMANDS))(n),
	"computer-ask": () => small(said(ASKED_FOR_COMPUTER)),
	picture: (n) => plural(n, "made a picture|made {n} pictures"),
	other: (n) => plural(n, "used a tool|used {n} tools"),
};

/** The site a page was to be read on, whichever way: fetched, or opened in the room's browser. */
const pageSite = (item: ToolItem): string => (["page", "browser"].includes(itemKind(item)) ? siteOf(item.details?.finalUrl ?? item.details?.url ?? item.args?.url) : "");

/** A page was allowed to send something and the step was then cut off: whether it went out, nobody knows. */
export const mayHaveGoneOut = (item: ToolItem): boolean => item.name === "browser" && (/^What the page sent was allowed/.test(item.result ?? "") || (item.status !== "done" && item.status !== "running" && item.status !== "writing" && sentIn(item.details).some(({ decision }) => !pageDidNotSend(decision))));

/** Whether a failed step was made good, so the line above the answer doesn't count it: a later one of its kind worked, or the page it was after opened the other way.
 *  A press or a look on a page the room could go on without: anything it did after it says so.
 *  A search held back in a task: the others did the looking up, before it or after. */
export function madeGood(steps: ReadonlyArray<{ item: ToolItem; ask?: ApprovalItem }>, failed: { item: ToolItem }): boolean {
	// A later look at the page doesn't say whether it went out.
	if (mayHaveGoneOut(failed.item)) return false;
	if (searchHeldBack(failed.item) && steps.some(({ item, ask }) => item.name === "web_search" && !searchSkipped(item) && stepState(item, ask) === "done")) return true;
	const at = steps.findIndex((step) => step.item === failed.item);
	const site = pageSite(failed.item), onPage = failed.item.name === "browser" && failed.item.args?.action !== "open";
	return steps.slice(at + 1).some((later) => stepState(later.item, later.ask) === "done"
		&& (onPage || itemKind(later.item) === itemKind(failed.item) || (site !== "" && pageSite(later.item) === site && !noPageOpened(later.item.args, later.item.details))));
}

/** Whether the app switched a reminder off at once, as asked. */
export const reminderOff = (details: ToolItem["details"]): boolean => (details?.change as { was?: { enabled?: unknown } } | undefined)?.was?.enabled === true;

/** A forget step is counted by what it did, in its own done words: one that took notes out never reads as a search. */
type PhraseKind = StepKind | "job" | "task-offer" | "room-offer" | "room-made" | "task-change" | "reminder-set" | "reminder-moved" | "reminder-off" | "card-away" | "job-check" | "forget" | "forget-deleted" | "forget-none";
const timesOf = (done: string) => (n: number) => (n === 1 ? small(done) : plural(n, "{did} {n} time|{did} {n} times", { did: small(done) }));
const PHRASES: Record<PhraseKind, (count: number) => string> = { ...KIND_PHRASES, job: (n) => plural(n, "started a job|started {n} jobs"), "task-offer": (n) => plural(n, "filled in a scheduled task|filled in {n} scheduled tasks"), "room-offer": (n) => plural(n, "filled in a new room|filled in {n} new rooms"), "room-made": (n) => plural(n, "made a new room|made {n} new rooms"), "task-change": (n) => plural(n, "filled in a change to a scheduled task|filled in {n} changes to scheduled tasks"), "reminder-set": (n) => plural(n, "set a reminder|set {n} reminders"), "reminder-moved": (n) => plural(n, "moved a reminder|moved {n} reminders"), "reminder-off": (n) => plural(n, "switched off a reminder|switched off {n} reminders"), "card-away": (n) => plural(n, "took a card away|took {n} cards away"), "job-check": () => t("looked at the room's jobs"), forget: timesOf(FORGET_STEP.done), "forget-deleted": timesOf(FORGET_STEP_DELETED), "forget-none": timesOf(forgetStepDone({ outcome: "none" })) };
function phraseKind(item: ToolItem): PhraseKind {
	if (item.name === "start_job") return "job";
	if (item.name === "check_jobs") return "job-check";
	if (reminderOff(item.details)) return "reminder-off";
	if ((item.name === "change_task" || item.name === "suggest_task") && (item.details?.change as { was?: unknown } | undefined)?.was) return "reminder-moved";
	if (item.name === ROOM_OFFER_TOOL) return item.details?.made ? "room-made" : "room-offer";
	if (item.name === "change_task") return item.details?.away !== undefined ? "card-away" : "task-change";
	if (item.name === "suggest_task") return item.details?.set ? "reminder-set" : item.details?.change ? "task-change" : "task-offer";
	if (item.name !== PERSISTENT_ROOM_FORGET_TOOL_NAME) return itemKind(item);
	const done = forgetStepDone(item.details);
	return done === FORGET_STEP.done ? "forget" : done === FORGET_STEP_DELETED ? "forget-deleted" : "forget-none";
}

/** What a card or a line right under the answer says whole (job-in-chat.tsx): over the answer it would be told twice. */
const UNDER_THE_ANSWER: ReadonlySet<PhraseKind> = new Set(["task-offer", "room-offer", "room-made", "task-change", "reminder-set", "reminder-moved"]);

const WITH_JOB = "with-job: ";

/** The browser's looks at a page, apart from what it does there. */
const BROWSER_LOOKS: ReadonlySet<unknown> = new Set(["open", "look", "see", "scroll", "wait_for", "close"]);

interface Phrase {
	key: string;
	words: (count: number, names: readonly string[]) => string;
	/** What it used, where the line names it: a site, a file. */
	name?: string;
	/** The room's own work for the answer: reading, looking, writing a file, which has its card under the answer. Of several such steps the line only says how many. */
	quiet?: boolean;
}

/** A step whose outcome has a line of its own in the chat: a note deleted, a reminder moved, a folder given. The steps don't tell it a second time. */
const toldInALine = (item: ToolItem): boolean => item.name === PERSISTENT_ROOM_FORGET_TOOL_NAME ? item.details?.outcome === "deleted" : item.name === TASK_OFFER_TOOL || item.name === TASK_CHANGE_TOOL ? Boolean(item.details?.change) : Boolean(roomAskResult(item)?.given);

/** A step's part of the folded line, and what it is counted with. What was done in the person's own mail or calendar says so, and a connector goes by its name. `page`: the address the browser showed before, for a step that names none. */
function phraseOf(item: ToolItem, page = ""): Phrase {
	const phrase = phraseFor(item, page);
	return toldInALine(item) ? { ...phrase, quiet: true } : phrase;
}

function phraseFor(item: ToolItem, page: string): Phrase {
	const everyday = everydayStepWords(item);
	if (everyday) return { key: `everyday-${everyday.kind}`, words: everyday.folded, quiet: everyday.kind.startsWith("look-") };
	if (writeGaveWay(item)) return { key: "read-first", words: () => t("went to read your file first"), quiet: true };
	if (taskGaveWay(item)) return { key: "page-first", words: () => t("went to your page first"), quiet: true };
	if (taskChangeGaveWay(item)) return { key: "tasks-looked", words: () => t("looked at your scheduled tasks"), quiet: true };
	if (searchSkipped(item)) return { key: "search-skipped", words: () => t("skipped a web search"), quiet: true };
	const withJob = item.name === "check_jobs" ? jobStepFolded(item.details) : null;
	if (withJob) return { key: `${WITH_JOB}${withJob}`, words: () => withJob };
	const kind = phraseKind(item);
	// A look through what the connectors can do, of none by name, is no use of one.
	if (item.name === "mcp" && !item.details?.connector && !item.args?.tool && !item.args?.connect && !item.args?.action) return { key: "connector-look", words: () => "looked through the connectors", quiet: true };
	if (UNDER_THE_ANSWER.has(kind)) return { key: kind, words: PHRASES[kind], quiet: true };
	const view = kind === "other" ? GENERIC_TOOL_VIEWS[item.name] : undefined;
	if (view) return { key: item.name, words: (count) => timesOf(view.done)(count), quiet: item.name === EXXPERTS_GUIDE_TOOL_NAME };
	const connector = kind === "connector" && typeof item.details?.connector === "string" ? item.details.connector : "";
	if (connector) return { key: `connector-${connector}`, words: () => t("used {what}", { what: connector }) };
	const args = item.args && typeof item.args === "object" ? item.args : {};
	// What was read, wherever it stands: "read kunsthaus.example and budget.csv".
	const named = (key: string, did: (what: string) => string, name: string): Phrase => ({ key, words: (count, names) => (names.length === 1 ? did(names[0]!) : PHRASES[kind](count)), name: name.trim().slice(0, 60), quiet: true });
	const [read, used] = [(what: string) => t("read {what}", { what }), (what: string) => t("used {what}", { what })];
	switch (kind) {
		case "read": {
			const action = isCommandStep(item.name) ? commandAction(String(args.command ?? "")) : null;
			return named("read", read, action ? commandSays(action).name : lastName(String(args.path ?? args.name ?? "")));
		}
		case "page": return named("read", read, siteOf(item.details?.finalUrl ?? args.url));
		case "browser": {
			const site = siteOf(item.details?.url ?? args.url ?? page).replace(/^about:blank$/, "");
			return BROWSER_LOOKS.has(args.action) ? named("read", read, site) : named("browser", used, site);
		}
		case "write": return typeof item.details?.renamedFrom === "string"
			? named("rename", (what) => t("renamed {what}", { what }), item.details.renamedFrom)
			: named("write", (what) => t("wrote {what}", { what }), lastName(String(item.details?.keptAs ?? args.path ?? "")));
		case "edit": return named("edit", (what) => t("changed {what}", { what }), lastName(String(args.path ?? "")));
		case "skill": return { key: kind, words: (count, names) => (names.length === 1 ? t("read the skill {what}", { what: names[0]! }) : PHRASES[kind](count)), name: String(args.name ?? args.skill ?? "").trim().slice(0, 60), quiet: true };
		case "web": case "pages-ask": case "command": case "memory": case "picture": return { key: kind, words: PHRASES[kind], quiet: true };
		case "list": case "search": return { key: "search", words: PHRASES.search, quiet: true };
	}
	return { key: kind, words: PHRASES[kind] };
}

/** What one step that did not work says when the card has no words of its own for it. */
const FAILED_PHRASES: Record<StepKind, string> = {
	read: "Couldn't read a file",
	write: "Couldn't write a file",
	edit: "Couldn't edit a file",
	command: "Couldn't run a command",
	search: "Couldn't search",
	web: "Couldn't search the web",
	page: "Couldn't open a page",
	list: "Couldn't list a folder",
	handoff: "Couldn't hand off a task",
	browser: "Couldn't use the browser",
	connector: "Couldn't use a connector",
	memory: MEMORY_RECALL_STEP.failed,
	skill: "Couldn't read a skill",
	"folder-ask": "Couldn't ask for a folder",
	"pages-ask": "Couldn't ask to open pages",
	"commands-ask": "Couldn't ask to run commands",
	"computer-ask": "Couldn't ask for a computer of its own",
	picture: "Couldn't make a picture",
	other: "Couldn't use a tool",
};

const siteOf = (address: unknown): string => {
	const text = typeof address === "string" ? address.trim() : "";
	try {
		return new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`).hostname.replace(/^www\./, "");
	} catch {
		return text.slice(0, 80);
	}
};

/** What a question of a page in the room's browser asks to do there (send-words.ts). */
const PAGE_ASK_THINGS = { type: t("typing"), send: t("sending something"), unclear: t("pressing a button"), money: t("paying or booking"), delete: t("deleting something"), publish: t("publishing something") } as const;

/** `command`: the whole of it, for telling two apart, since the sentence says "a command". */
export interface AskedThing { name: string; command?: string }
const A_COMMAND = t("a command");
/** A connector's tool with the connector it is of, "create issue in Linear": both names stay, and only the word between them is the app's. */
export function toolOf(use: string, connector: unknown): string {
	const tool = typeof connector === "string" && connector && use.endsWith(` in ${connector}`) ? use.slice(0, -` in ${connector}`.length) : "";
	return tool ? t("{tool} in {connector}", { tool, connector: String(connector) }) : use;
}
/** Whether two steps asked for the same thing. */
export const sameAsked = (one: AskedThing, other: AskedThing): boolean => one.name === other.name && one.command === other.command;
/** The names of these things, each once, with several commands counted. */
function thingsNamed(things: readonly AskedThing[]): string[] {
	const each = things.filter((thing, at) => things.findIndex((other) => sameAsked(thing, other)) === at);
	const commands = each.filter(({ command }) => command !== undefined).length;
	return [...new Set(each.map(({ name, command }) => (command !== undefined && commands > 1 ? plural(commands, "{n} command|{n} commands") : name)))];
}

/**
 * What the person was asked to allow, as the sentence of their answer names
 * it: the site, a command, the file, the folder, the connector's tool.
 */
export function askedThing(item: ToolItem | undefined, ask: ApprovalItem | undefined): AskedThing {
	const args = item?.args && typeof item.args === "object" ? item.args : {};
	const details = item?.details && typeof item.details === "object" ? item.details : {};
	if (ask?.page) {
		const what = PAGE_ASK_THINGS[ask.page.kind] ?? t("a step");
		return { name: ask.connector ? t("{what} on {site}", { what, site: ask.connector }) : t("{what} on this site", { what }) };
	}
	if (item && connectorCallRefused(item)) return { name: typeof details.connector === "string" && details.connector ? t("{connector} to use this room's model", { connector: details.connector }) : t("a connector to use this room's model") };
	const everyday = item ? everydayStepWords(item) : null;
	if (everyday) return { name: everyday.asked };
	const use = (ask ? connectorApprovalSubject(ask.title) : null) ?? (typeof details.use === "string" && details.use ? details.use : null);
	if (use) return { name: toolOf(use, details.connector ?? ask?.connector) };
	if (ask?.uiKind === "folder" || item?.name === ASK_FOR_FOLDER_TOOL_NAME) {
		const suggested = ask?.suggested;
		return { name: suggested ? t("the folder {name}", { name: "named" in suggested ? suggested.named : suggested.name }) : ask?.roomHasFolder ? t("another folder") : t("a folder") };
	}
	if (ask?.uiKind === "commands" || item?.name === ASK_FOR_COMMANDS_TOOL_NAME) return { name: t("commands") };
	if (ask?.uiKind === "computer" || item?.name === ASK_FOR_COMPUTER_TOOL_NAME) return { name: t("a computer of its own") };
	const pages = ask?.address?.split("\n") ?? (item?.name === ASK_TO_OPEN_TOOL_NAME ? pagesOf(item) : []);
	if (pages.length > 1 || item?.name === ASK_TO_OPEN_TOOL_NAME) return { name: pages.length === 1 ? siteOf(pages[0]) : plural(pages.length, "{n} page|{n} pages") };
	const command = ask?.command ?? (isCommandStep(item?.name) ? String(args.command ?? "") : "");
	if (command.trim()) return { name: A_COMMAND, command: command.trim() };
	switch (item ? itemKind(item) : null) {
		case "page":
		case "browser": {
			const site = siteOf(ask?.address ?? args.url ?? details.url);
			return { name: site || t("this page") };
		}
		case "read":
		case "write":
		case "edit":
			return { name: lastName(String(args.path ?? args.name ?? "")) || t("this file") };
		case "list":
			return { name: lastName(String(args.path ?? "")).replace(/^\.$/, "") || t("this folder") };
		case "connector":
			return { name: typeof details.connector === "string" && details.connector ? details.connector : t("a connector") };
		case "handoff":
			return { name: t("the hand-off") };
		case "picture":
			return { name: t("this picture") };
	}
	return { name: ask?.address ? siteOf(ask.address) : t("this step") };
}

/** Why a step a question stood before did not happen: the person's no, their Stop, nobody there, nobody there but kept for their yes, a tool blocked in Settings, a field that is the person's own to fill in, their message, which the room reads first, or something the room has to put right first. Null for any other step. */
export function askedNo(item: ToolItem, ask: ApprovalItem | undefined): "no" | "stop" | "nobody" | "blocked" | "yours" | "message" | "kept" | "early" | null {
	if (ask?.stopped || (item.status === "error" && stoppedBeforeAnswer(item.result))) return "stop";
	const room = roomAskResult(item)?.outcome;
	if (room === "not-now") return "no";
	if (room === "nobody") return "nobody";
	if (ask?.done === PAGE_ASK_MINE) return "yours";
	if (ask?.done && declinedAnswer(ask.done)) return "no";
	// A browser step whose page was kept from sending ends as done, so this comes before the status.
	const page = pageNotOpened(item);
	if (page) return page === "declined" ? "no" : page;
	if (item.status !== "error") return null;
	if (item.details?.error === "connector_tool_blocked") return "blocked";
	if (waitedForMessage(item)) return "message";
	if (keptForYes(item)) return "kept";
	if (commandDeclined(item.result) || connectorCallRefused(item)) return "no";
	if (nobodyToApprove(item.result)) return "nobody";
	return connectorNotRunLine(item) === null ? null : connectorDeclinedByPerson(item) ? "no" : "nobody";
}

/** `who` as the page names who said no: "you", a name, or null where it can't know (work-card.tsx, answerer). */
export function notAllowedWords(who: string | null, things: readonly string[]): string {
	const all = [...new Set(things)];
	// Said as what matters: a person who wrote "looks good" instead of pressing Send must see that nothing went.
	if (notSent(all)) return all.length > 2 ? plural(all.length, "Not sent: {n} mail|Not sent: {n} mails") : t("Not sent: {what}", { what: listOf(all, "or") });
	const what = all.length > 2 ? plural(all.length, "{n} thing|{n} things") : listOf(all, "or");
	return !who ? t("Not allowed: {what}", { what }) : who === "you" ? t("You didn't allow {what}", { what }) : t("{name} didn't allow {what}", { name: `${who.charAt(0).toUpperCase()}${who.slice(1)}`, what });
}

/** Whether every one of these would have gone out to somebody. */
export const notSent = (things: readonly string[]): boolean => things.length > 0 && things.every(isMail);

/** What a scheduled task kept: true before the yes and after it. */
export const keptWords = (thing: string): string => `Kept ${thing} for your yes`;
/** What goes out to people, as an everyday app's step names it, or a question's own title from the server. */
const isMail = (thing: string): boolean => isSent(thing) || /^(?:the mail|the invitation|an answer|inviting) /.test(thing);
/** Kept back for the person's own message, which the room had not read yet. */
export const waitedWords = (thing: string, mails = isMail(thing)): string => `${mails ? "Not sent" : "Not done"}, as you wrote something first: ${thing}`;

/** What the card knows and the steps alone don't: who answered, whether this person's Stop ended the answer, and a failed step's own sentence. */
export interface FoldedKnows {
	who?: (ask: ApprovalItem | undefined) => string | null;
	youStopped?: boolean;
	failed?: (step: { item: ToolItem; ask?: ApprovalItem }) => string;
	/** Every question of the steps: a yes to pay, delete or publish is written down as a no is. */
	asks?: readonly ApprovalItem[];
}

/** "You allowed: Pay CHF 148.00 at alpenboots.example", one for each yes to pay, delete or publish. */
export function allowedSentences(asks: readonly ApprovalItem[], who: FoldedKnows["who"] = () => "you"): string[] {
	return [...new Set(asks.flatMap((ask) => {
		const thing = allowedThing(ask);
		const by = who(ask);
		return thing ? [!by ? t("Allowed: {thing}", { thing }) : by === "you" ? t("You allowed: {thing}", { thing }) : t("{name} allowed: {thing}", { name: `${by.charAt(0).toUpperCase()}${by.slice(1)}`, thing })] : [];
	}))];
}

const upToTwo = (things: readonly AskedThing[], between: "and" | "or"): string => { const names = thingsNamed(things); return names.length > 2 ? plural(names.length, "{n} thing|{n} things") : listOf(names, between); };

/** "read a.csv and searched the web"; a comma before the last "and" where a phrase has one of its own. */
const listed = (phrases: string[]): string => (language() !== "en" ? listOf(phrases) : phrases.length < 2 ? phrases.join("") : `${phrases.slice(0, -1).join(", ")}${phrases.some((phrase) => phrase.includes(" and ")) ? "," : ""} and ${phrases.at(-1)}`);

/**
 * Whether finished work leaves no line over the answer: none or one step, that worked and was only a look for the
 * answer, as reading a file or a page. A command, whatever it did, a file written or changed, what was sent, what the person was asked about, and what failed always has its line.
 */
const MORE_THAN_A_LOOK: ReadonlySet<StepKind> = new Set(["write", "edit", "pages-ask"]);
export function saysNothingMore(steps: ReadonlyArray<{ item: ToolItem; ask?: ApprovalItem }>, items: readonly ChatItem[]): boolean {
	return steps.length < 2 && allowedSentences(items.filter((item): item is ApprovalItem => item.kind === "approval")).length === 0 && steps.every(({ item, ask }) =>
		ask === undefined && stepState(item, ask) === "done" && askedNo(item, ask) === null && seriousYes(item, ask).length === 0 && phraseOf(item).quiet === true && !isCommandStep(item.name) && !MORE_THAN_A_LOOK.has(itemKind(item)) && (item.name !== "browser" || (BROWSER_LOOKS.has(item.args?.action) && !pagesNotOpened(item.args, item.details))));
}

/**
 * Whether finished work has nothing the person must know once its answer stands: every step worked, or a later one made it
 * good, and was the room's own work for the answer. Its line then stands beside the answer's marks and not in the talk.
 * `stopped`: by the person, which the answer's own line says, and what it cut off didn't fail.
 */
export function onlyLedToTheAnswer(pieces: readonly WorkPiece[], items: readonly ChatItem[], stopped = false): boolean {
	const steps = pieces.filter((piece): piece is Extract<WorkPiece, { kind: "step" }> => piece.kind === "step");
	return allowedSentences(items.filter((item): item is ApprovalItem => item.kind === "approval")).length === 0
		&& pieces.every((piece) => piece.kind !== "ask" || (Boolean(piece.item.done) && !piece.item.stopped && !piece.item.unanswered && !declinedAnswer(piece.item.done!)))
		&& steps.every((step) => {
			const state = stepState(step.item, step.ask);
			return !mayHaveGoneOut(step.item) && (state === "done" || (state === "failed" && madeGood(steps, step)) || (stopped && (state === "stopped" || state === "failed"))) && askedNo(step.item, step.ask) === null && seriousYes(step.item, step.ask).length === 0 && phraseOf(step.item).quiet === true;
		});
}

/**
 * The folded line's words, from the steps alone. It names only what the person has to know without opening it, and with
 * nothing of that it is "7 steps". What was sent, changed or started comes first ("Sent a mail to Ada"), then a sentence
 * each for what did not work, what the person did not allow and what was stopped: "You didn't allow corner.shop". So does a yes to
 * paying, deleting or publishing. A person's own no names the thing and is never counted as a failure. One step alone says
 * what it was.
 */
export function foldedWords(steps: ReadonlyArray<{ item: ToolItem; ask?: ApprovalItem }>, knows: FoldedKnows = {}): string {
	const [only] = steps;
	if (steps.length === 1 && only.item.args?.query && itemKind(only.item) === "web" && !searchSkipped(only.item) && stepState(only.item, only.ask) === "done") return "Searched the web";
	const counts = new Map<string, { count: number; names: Set<string>; phrase: Phrase }>();
	let page = "";
	const failed: string[] = [];
	const allowed: string[] = [];
	const refused = new Map<string | null, AskedThing[]>();
	const nobody: AskedThing[] = [];
	const kept: AskedThing[] = [];
	const blocked: AskedThing[] = [];
	const waited: AskedThing[] = [];
	let yours = false;
	let early = false;
	let maybeSent = false;
	let stopped = 0;
	let youStopped = knows.youStopped === true;
	let waits = false;
	for (const step of steps) {
		const state = stepState(step.item, step.ask);
		// It hasn't run: what it would do is no part of what was done.
		if (state === "asking" && (step.item.status === "running" || step.item.status === "writing")) {
			waits = true;
			continue;
		}
		const no = askedNo(step.item, step.ask);
		// A yes to paying, deleting or publishing is looked for later as a no is, so it stands in the same line.
		// Its question, where the page still holds it, says it below with the amount.
		if (!(knows.asks ?? []).some((ask) => (ask === step.ask || (ask.toolCallId !== undefined && ask.toolCallId === step.item.callId)) && allowedThing(ask) !== null)) for (const yes of seriousYes(step.item, step.ask)) allowed.push(allowedWords(knows.who ? knows.who(step.ask) : "you", yes));
		if (no === "stop") {
			stopped++;
			youStopped = true;
			continue;
		}
		if (no !== null) {
			const thing = askedThing(step.item, step.ask);
			if (no === "nobody") nobody.push(thing);
			else if (no === "kept") kept.push(thing);
			else if (no === "blocked") blocked.push(thing);
			else if (no === "yours") yours = true;
			else if (no === "early") early = true;
			else if (no === "message") waited.push(thing);
			else {
				const who = knows.who ? knows.who(step.ask) : "you";
				refused.set(who, [...(refused.get(who) ?? []), thing]);
			}
		}
		if (mayHaveGoneOut(step.item)) maybeSent = true;
		else if (state === "failed") {
			// What the person's Stop cut off didn't fail; a mail that may not have gone is told all the same.
			if (knows.youStopped && phraseOf(step.item).quiet) stopped++;
			else if (!madeGood(steps, step)) failed.push(knows.failed?.(step) ?? FAILED_PHRASES[itemKind(step.item)]);
		} else if (state === "stopped") stopped++;
		// A page step that ran up to its question did what came before it; an ask that got a no did nothing else.
		else if (state !== "denied" && !(no && roomAskResult(step.item))) {
			// The answer may rest on a page nobody read: that is said here too, unless a later one opened.
			const shut = step.item.name === "browser" ? pagesNotOpened(step.item.args, step.item.details) : null;
			if (shut && !steps.slice(steps.indexOf(step) + 1).some(({ item: later }) => later.name === "browser" && later.args?.action === "open" && later.status === "done" && !pagesNotOpened(later.args, later.details))) failed.push(shut);
			// A site that never opened isn't named among what was read.
			if (shut && noPageOpened(step.item.args, step.item.details)) continue;
			const phrase = phraseOf(step.item, page);
			const { key } = phrase;
			if (step.item.name === "browser") page = String(step.item.details?.url ?? step.item.args?.url ?? page);
			const before = counts.get(key);
			counts.set(key, { count: (before?.count ?? 0) + 1, names: new Set([...(before?.names ?? []), ...(phrase.name ? [phrase.name] : [])]), phrase: before?.phrase ?? phrase });
		}
	}
	// The look before it says nothing beside what was done with the job.
	if ([...counts.keys()].some((key) => key.startsWith(WITH_JOB))) counts.delete("job-check");
	const all = [...counts.values()];
	// What was sent, changed or started is named whole: a mail in the trash is never one of "2 more steps".
	const told = all.filter(({ phrase }) => !phrase.quiet);
	const total = steps.filter(({ item, ask }) => stepState(item, ask) !== "asking").length;
	const worked = all.reduce((sum, { count }) => sum + count, 0);
	const phrases = listed(told.map(({ count, names, phrase }) => phrase.words(count, [...names])));
	const done = worked === 0 ? ""
		: told.length > 0 ? phrases
		// One alone says what it was.
		: worked === 1 ? all[0]!.phrase.words(1, [...all[0]!.names])
		: plural(total, "{n} step|{n} steps");
	const doneSaid = done && done.charAt(0).toUpperCase() + done.slice(1);
	const sentences = [
		told.length > 0 && doneSaid,
		...allowedSentences(knows.asks ?? [], knows.who),
		maybeSent && said("What you allowed may have been sent. Check the page"),
		failed.length > 1 ? plural(failed.length, "{n} step didn't work|{n} steps didn't work") : failed[0],
		...new Set(allowed),
		...[...refused.entries()].map(([who, things]) => notAllowedWords(who, thingsNamed(things))),
		nobody.length > 0 && t("Nobody was there to allow {what}", { what: upToTwo(nobody, "or") }),
		kept.length > 0 && keptWords(upToTwo(kept, "and")),
		waited.length > 0 && waitedWords(listOf(thingsNamed(waited), "or"), waited.every(({ name }) => isMail(name))),
		yours && "Left a field for you to fill in",
		blocked.length > 0 && plural(thingsNamed(blocked).length, "{things} is blocked|{things} are blocked", { things: listOf(thingsNamed(blocked)) }),
		// Under what was done, the answer's own line says already who stopped it.
		stopped > 0 && (youStopped ? !(knows.youStopped && done) && "You stopped it" : stopped > 1 ? plural(stopped, "{n} step stopped before it finished|{n} steps stopped before they finished") : t("Stopped before it finished")),
		waits && said(WAITING_FOR_OK),
	].filter((sentence): sentence is string => !!sentence);
	// Nothing the person has to know once the room went on and put it right.
	if (early && sentences.length === 0) sentences.push("Held back before it was sent");
	return sentences.length > 1 ? `${sentences.join(". ")}.` : sentences[0] ?? (doneSaid || "Worked");
}
