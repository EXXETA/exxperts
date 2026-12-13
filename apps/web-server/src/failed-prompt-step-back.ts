// A message the model could not answer goes back to the person: the
// conversation steps back to before it with the runtime's own tree move (its
// "edit and resend"), so the next answer does not answer it too.

import { isSignInFailure } from "../../web-ui/src/sign-in-failure.js";
import { answerStarted, contentRefused, failedTurnKey, failureCodesOf, quotaWayOf, turnFailureOf } from "./model-call-causes.js";
import type { GatewayFind, QuotaWay } from "../../web-ui/src/turn-failure-line.js";
import { gatewayModelFind } from "./gateway-model-find.js";
import { anthropicKeyNeedsWorkspace, type CredentialKey } from "./model-not-offered.js";
import { sentMessageText, SUMMARY_ENTRY_TYPES, typedMessageText } from "./edit-last-message.js";
import { emptyAnswer } from "./usage-log.js";

/** What the step back needs of a room's session. */
interface SteppingManager {
	getLeafEntry(): StepEntry | undefined;
	getEntry(id: string): StepEntry | undefined;
	appendCustomEntry(customType: string, data?: unknown): string;
}

interface SteppingSession {
	sessionManager: SteppingManager;
	navigateTree(targetId: string): Promise<{ cancelled: boolean }>;
}

interface StepMessage {
	role?: string;
	stopReason?: string;
	content?: unknown;
	errorMessage?: string;
	errorStatus?: number;
	errorType?: string;
	provider?: string;
	model?: string;
}

interface StepEntry {
	id: string;
	parentId: string | null;
	type: string;
	message?: StepMessage;
	customType?: string;
	data?: unknown;
}

/** A message handed back, with what the room needs to say why: the cause and the model the last attempt ran on. */
export interface ReturnedPrompt {
	/** The step back's own id: the room says its line once, however often the message is offered again. */
	id?: string;
	text: string;
	failure?: string;
	model?: { provider: string; model: string };
	/** Who can lift a spent limit, for a quota failure. */
	quotaWay?: QuotaWay;
	/** After a gateway's bare "not found": what its model list said. */
	gatewayFind?: GatewayFind;
	/** The failed attempt's own words, as the live failure frame carries them: the page says the same line and Details from them. */
	words?: string;
	/** The failure went to the key or sign-in notice: the room adds no line of its own. */
	notice?: true;
	/** For that notice on a key connection: its key is missing, refused, or made outside a workspace. */
	key?: CredentialKey;
	/** Stop ended the turn while the runtime waited to try again. */
	stopped?: true;
	/** The files the message named, by their names in the room's Attachments: its held copy names them too. */
	files?: string[];
}

const RETURNED_PROMPT = "failed-prompt-returned";
// The page handed the message back, or kept it because the box held other text.
const RETURNED_PROMPT_HANDED = "failed-prompt-handed";
const RETURNED_PROMPT_KEPT = "failed-prompt-kept";
// A turn the app started by itself failed here: its prompt is not the person's to take back.
const APP_TURN_FAILED = "app-turn-failed";
const MARKS = new Set([RETURNED_PROMPT, RETURNED_PROMPT_HANDED, RETURNED_PROMPT_KEPT, APP_TURN_FAILED]);

/** The entry before this one that is a message, one of the marks above or a summary; the model or thinking level a bind writes is passed over. */
function markOrMessageFrom(manager: SteppingSession["sessionManager"], entry: StepEntry | undefined): StepEntry | undefined {
	while (entry && entry.type !== "message" && !SUMMARY_ENTRY_TYPES.has(entry.type) && !(entry.type === "custom" && MARKS.has(entry.customType ?? ""))) {
		entry = entry.parentId ? manager.getEntry(entry.parentId) : undefined;
	}
	return entry;
}

/**
 * Steps the session back to before its last user message when everything
 * after that message is a failed attempt that left nothing on screen, and
 * returns what was handed back. A turn that ran tools before it failed is left
 * as it is, so the model never loses sight of work it did, and so is an answer
 * cut off part way, whose text the person has read: the page keeps both above,
 * and its Try again continues the turn. So is a message that carries more than
 * the person typed and its files (a transfer, an image). A message with files
 * (`withFiles`: its words as typed, the wire text its page sent, the files'
 * names) goes back when the session holds that wire text: its words and the
 * files' names, which its held copy keeps. The note the room puts in front of a message
 * after a cut, a Stop or an edit is the room's, not the person's: the message
 * goes back without it. `stopped`: Stop ended a retry wait. `shown`: the text the room
 * shows for the message; one the model was sent otherwise (an older room's
 * restored context before it) stays where it is.
 */
export async function stepBackFromFailedPrompt(session: SteppingSession, options: { stopped?: boolean; shown?: string; withFiles?: { typed: string; wire: string; files: string[] } } = {}): Promise<ReturnedPrompt | undefined> {
	// Read from the session file: while the runtime waits to try again, its own list has already let the failed attempt go.
	const manager = session.sessionManager;
	const from = markOrMessageFrom(manager, manager.getLeafEntry());
	let entry = from;
	const attempts: StepMessage[] = [];
	while (entry && entry.type === "message" && entry.message?.role === "assistant" && (entry.message.stopReason === "error" || emptyAnswer(entry.message))) {
		attempts.push(entry.message);
		entry = markOrMessageFrom(manager, entry.parentId ? manager.getEntry(entry.parentId) : undefined);
	}
	if (!from || attempts.length === 0 || !entry || entry.type !== "message" || entry.message?.role !== "user") return undefined;
	const withFiles = options.withFiles?.files.length ? options.withFiles : undefined;
	const sent = withFiles ? (sentMessageText(entry.message.content)?.trim() === withFiles.wire.trim() ? withFiles.typed.trim() : undefined) : typedMessageText(entry.message.content);
	if (sent === undefined || (!withFiles && sent !== (options.shown ?? "").trim())) return undefined;
	if (attempts.some((attempt) => answerStarted(attempt.content))) return undefined;
	const failed = attempts[0]!;
	const words = String(failed.errorMessage ?? "");
	const provider = String(failed.provider ?? "");
	const codes = failureCodesOf(failed);
	const failure = options.stopped ? undefined : emptyAnswer(failed) ? "empty-answer" : turnFailureOf(words, attempts.length > 1, provider, false, codes);
	const notice = !options.stopped && (isSignInFailure(words) || anthropicKeyNeedsWorkspace(words) || failure === "signed-out");
	const key = notice ? failedTurnKey(provider, words, codes) : undefined;
	const gatewayFind = failure === "gateway-not-found" ? await gatewayModelFind(provider, String(failed.model ?? "")) : undefined;
	const returned: ReturnedPrompt = {
		text: sent,
		...(withFiles ? { files: withFiles.files } : {}),
		...(options.stopped ? { stopped: true as const } : { failure }),
		...(failure === "quota" ? { quotaWay: quotaWayOf(provider, words) } : {}),
		...(gatewayFind ? { gatewayFind } : {}),
		...(!options.stopped && words.trim() ? { words } : {}),
		...(provider && failed.model ? { model: { provider, model: String(failed.model) } } : {}),
		...(notice ? { notice: true as const } : {}),
		...(key ? { key } : {}),
	};
	const moved = await session.navigateTree(entry.id);
	if (moved.cancelled) return undefined;
	// The session file's last entry is where it reopens, and a custom entry
	// never reaches the model: written down, the step back outlasts a reload.
	// `from` is where the conversation was, should the page keep the message.
	const id = manager.appendCustomEntry(RETURNED_PROMPT, { ...returned, from: from.id });
	return { ...returned, id };
}

/** The text of the conversation's last message from the person, as the room shows it. */
export function lastShownUserText(items: ReadonlyArray<unknown> | undefined): string | undefined {
	const lastUser = [...(items ?? [])].reverse().find((item) => (item as { kind?: unknown } | null)?.kind === "user") as { text?: unknown } | undefined;
	return typeof lastUser?.text === "string" ? lastUser.text : undefined;
}

/**
 * A turn the app started by itself (a scheduled task, the request for a
 * missing answer after tools) that ended on a failed attempt keeps that
 * failure where it is: marked, so no later open hands its prompt to the
 * person, who only ever gets back a message they typed.
 */
export function keepAppTurnFailure(session: Pick<SteppingSession, "sessionManager">): void {
	const manager = session.sessionManager;
	const leaf = markOrMessageFrom(manager, manager.getLeafEntry());
	if (leaf?.type !== "message" || leaf.message?.role !== "assistant" || !(leaf.message.stopReason === "error" || emptyAnswer(leaf.message))) return;
	manager.appendCustomEntry(APP_TURN_FAILED, {});
}

/** The message the session stepped back from, while the page has not yet handed it back and nothing came after the step: the page puts it back when it opens. */
export function returnedPromptOf(session: Pick<SteppingSession, "sessionManager"> | null | undefined): ReturnedPrompt | undefined {
	const manager = session?.sessionManager;
	const entry = manager ? markOrMessageFrom(manager, manager.getLeafEntry()) : undefined;
	if (entry?.type !== "custom" || entry.customType !== RETURNED_PROMPT) return undefined;
	const { from: _from, ...returned } = (entry.data ?? {}) as ReturnedPrompt & { from?: unknown };
	// A message of files alone has no words: its files' names are what it holds.
	const files = Array.isArray(returned.files) ? returned.files.filter((name): name is string => typeof name === "string" && name.length > 0) : [];
	if (typeof returned.text !== "string" || (!returned.text.trim() && files.length === 0)) return undefined;
	const { files: _files, ...rest } = returned;
	return { ...rest, ...(files.length ? { files } : {}), id: entry.id };
}

/** Where the conversation was before it stepped back from the message it still offers: that message is read from there. */
export function returnedPromptFrom(session: Pick<SteppingSession, "sessionManager"> | null | undefined): string | undefined {
	const manager = session?.sessionManager;
	const entry = manager ? markOrMessageFrom(manager, manager.getLeafEntry()) : undefined;
	if (entry?.type !== "custom" || entry.customType !== RETURNED_PROMPT) return undefined;
	const from = (entry.data as { from?: unknown } | undefined)?.from;
	return typeof from === "string" && manager?.getEntry(from) ? from : undefined;
}

/** What the erase needs of a conversation's record: its own writer, so memory and disk change together. */
export interface ErasingManager extends SteppingManager {
	getEntries(): StepEntry[];
	getBranch(): StepEntry[];
	rewriteEntries(change: (entry: StepEntry) => StepEntry | undefined): number;
}

/**
 * Which step back may be erased: one the page handed back (`handed`, it has a handed mark below it), or one whose offer
 * was withdrawn when its writer's words were deleted (`withdrawn`, never settled: the caller holds the landing that says so).
 */
export type EraseWay = "handed" | "withdrawn";

/** What an erase found: done now, done before, no such step back, or one it may not touch (not handed, or back on the conversation's path). */
export type StepBackErase = "erased" | "already" | "missing" | "kept";

// An erased attempt keeps what the usage import and the failure's kind read, never the provider's words: a field added later goes too.
// A declined attempt's error type is the safety check that declined it, which sums up what the person asked: it goes too.
const ATTEMPT_KEPT = ["role", "api", "provider", "model", "responseModel", "responseId", "usage", "stopReason", "errorStatus", "errorType", "timestamp"] as const;
const DECLINED_ATTEMPT_KEPT = ATTEMPT_KEPT.filter((field) => field !== "errorType");
/** The fields an erased attempt keeps. */
export const attemptKept = (message: unknown): readonly string[] => contentRefused(String((message as { errorMessage?: unknown } | undefined)?.errorMessage ?? "")) ? DECLINED_ATTEMPT_KEPT : ATTEMPT_KEPT;
// An erased step back keeps its failure's kind, never the message's words, files, or the attempt's words.
const STEP_BACK_KEPT = ["from", "failure", "model", "quotaWay", "gatewayFind", "notice", "key", "stopped"] as const;

export const picked = (value: unknown, fields: readonly string[]): Record<string, unknown> => {
	const source = (value ?? {}) as Record<string, unknown>;
	return Object.fromEntries(fields.filter((field) => source[field] !== undefined).map((field) => [field, source[field]]));
};

/** Whether this step back was handed back: a handed mark stands below it. */
function handedBelow(manager: ErasingManager, stepBack: StepEntry): boolean {
	return manager.getEntries().some((entry) => entry.type === "custom" && entry.customType === RETURNED_PROMPT_HANDED && !!entry.parentId && markOrMessageFrom(manager, manager.getEntry(entry.parentId))?.id === stepBack.id);
}

/**
 * Blanks the record's copy of a message handed back: the person's message U (now off the conversation's path), the
 * failed attempts below it and the step back's own words. Nothing is removed, so ids, parents and the tree stay, and
 * each changed entry carries `erased: true` beside its id, never inside the message a provider is sent. U and the
 * attempts are never changed while they are on the conversation's path (a message kept above, never handed). Safe to
 * run twice. The caller passes the conversation's own writer and has checked the conversation is not forgotten.
 */
export function eraseStepBack(manager: ErasingManager, stepBackId: string, way: EraseWay): StepBackErase {
	const stepBack = manager.getEntry(stepBackId);
	if (stepBack?.type !== "custom" || stepBack.customType !== RETURNED_PROMPT) return "missing";
	const data = (stepBack.data ?? {}) as { from?: unknown; erased?: unknown };
	if (data.erased === true) return "already";
	if (way === "handed" && !handedBelow(manager, stepBack)) return "kept";
	// From where the conversation was up to the person's message: the step back stands beside it, under the same parent.
	const between: StepEntry[] = [];
	let entry = typeof data.from === "string" ? manager.getEntry(data.from) : undefined;
	while (entry && entry.parentId !== stepBack.parentId) {
		between.push(entry);
		entry = entry.parentId ? manager.getEntry(entry.parentId) : undefined;
	}
	const message = entry;
	if (!message || message.type !== "message" || message.message?.role !== "user") return "missing";
	const attempts = new Set(between.filter((each) => each.type === "message" && each.message?.role === "assistant").map((each) => each.id));
	const onPath = new Set(manager.getBranch().map((each) => each.id));
	if (onPath.has(message.id) || [...attempts].some((id) => onPath.has(id))) return "kept";
	manager.rewriteEntries((each) => {
		if (each.id === stepBack.id) return { ...each, data: { ...picked(each.data, STEP_BACK_KEPT), erased: true } };
		if (each.id === message.id) return { ...each, message: { role: "user", content: [{ type: "text", text: "" }], ...picked(each.message, ["timestamp"]) }, erased: true } as StepEntry;
		if (attempts.has(each.id)) return { ...each, message: { ...picked(each.message, attemptKept(each.message)), content: [] }, erased: true } as StepEntry;
		return undefined;
	});
	return "erased";
}

/** A step back still holding words, for a held copy with no link (one held before links were kept): its text, files and the message's entry. */
export interface HandedStepBack { id: string; text: string; files: string[]; from: string }

/** Every handed step back of the record not yet erased: what an older held copy is matched against by its text, files and writer. */
export function handedStepBacks(manager: ErasingManager): HandedStepBack[] {
	return manager.getEntries().flatMap((entry) => {
		if (entry.type !== "custom" || entry.customType !== RETURNED_PROMPT) return [];
		const data = (entry.data ?? {}) as { text?: unknown; files?: unknown; from?: unknown; erased?: unknown };
		if (data.erased === true || typeof data.text !== "string" || typeof data.from !== "string" || !handedBelow(manager, entry)) return [];
		const files = Array.isArray(data.files) ? data.files.filter((name): name is string => typeof name === "string") : [];
		return [{ id: entry.id, text: data.text, files, from: data.from }];
	});
}

/**
 * The page handed the message back (into the box), or kept it, because the
 * box held other text: the conversation then returns to where it was, so the
 * model still sees the message the room still shows. Either way it is said
 * once, never again on the next open.
 */
export async function settleReturnedPrompt(session: SteppingSession, kept: boolean): Promise<void> {
	const manager = session.sessionManager;
	const entry = markOrMessageFrom(manager, manager.getLeafEntry());
	if (entry?.type !== "custom" || entry.customType !== RETURNED_PROMPT) return;
	const from = (entry.data as { from?: unknown } | undefined)?.from;
	if (kept && typeof from === "string" && manager.getEntry(from)) {
		const moved = await session.navigateTree(from);
		if (moved.cancelled) return;
	}
	manager.appendCustomEntry(kept ? RETURNED_PROMPT_KEPT : RETURNED_PROMPT_HANDED, {});
}
