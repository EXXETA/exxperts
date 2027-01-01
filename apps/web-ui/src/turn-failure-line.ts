// The plain line a room shows when a chat turn fails, and the note while the
// runtime retries it. The server reads the cause from the provider's words,
// and from the status where they name nothing (turnFailureOf and
// retryFailureOf in model-call-causes.ts). Under the line,
// Details holds the provider's own sentence, keys masked; the whole words go
// only to the console.

import type { AwayLimitFailure } from "../../web-server/src/thread-items-by-id";
import { STOP_CUT_ANSWER_FIRST, STOP_CUT_ANSWER_SENTENCE, type TurnEndedBy } from "../../web-server/src/turn-ended-by";
import { clockWhen } from "./clock";

/** A model that could not be reached: over the internet, or at an address on this computer, where a local model's app answers. */
export type Unreached = "connection" | "local-connection";

/**
 * A failed turn's cause: a spent usage limit or credit, still busy once the runtime's own retries gave up, a dropped connection, a refusal, an answer cut off part way, a request larger than the account takes at once, one refused for its bytes, more than the model reads at once, an empty answer, minutes in which nothing came, or anything else.
 * A refused sign-in and a model no longer offered are named only when the status said so: the page reads them from the words otherwise.
 * The person's own monthly limit, reached between two steps of an answer, is one too: the next call was never made. So are saved sign-ins the computer's key store keeps closed.
 * A gateway's bare "not found" is its own cause: there it almost always means a wrong address or model name.
 */
export type TurnFailure = "quota" | "region-or-plan" | "gateway-refused" | "gateway-not-found" | "still-busy" | Unreached | "refused" | "cut-off" | "too-large" | "request-size" | "overflow" | "empty-answer" | "silent" | "signed-out" | "not-offered" | "spending-limit" | "sign-ins-closed" | "other";

/** Why the runtime is asking again: the model is busy, sent nothing for minutes, the connection dropped, or its provider had an error. */
export type RetryFailure = "busy" | "silent" | "connection" | "provider-error";

// A model that could not be reached: the chat's line, the Memory model's
// notice and Review's and Memorize's paused lines say the cause after the
// model's name, then what is safe, then the way on.

/** Who can lift a spent usage limit or credit: a key's own account, the Claude key's console, a company gateway's owner, a sign-in's plan, or a shared server's admin. A key whose account is at a limit that ends by itself reads as a plan does (`byKey`): no credit is missing, so waiting is the way on. */
export type QuotaWay = { kind: "key" | "gateway"; provider: string; /** The provider's words name credit, not a limit. */ noCredit?: true; /** They name a limit, not credit. */ limitOnly?: true } | { kind: "sign-in"; provider: string; resetsAt?: string; byKey?: true } | { kind: "claude-key" | "free-day" | "shared"; noCredit?: true };

/** When a sign-in plan resets, by the clock, so a line made once stays true: "at 15:40", "tomorrow at 09:10"; null once it is past or unknown. */
function planResetWhen(resetsAt: string | undefined): string | null {
	const ms = resetsAt ? Date.parse(resetsAt) - Date.now() : NaN;
	return ms > 0 ? clockWhen(resetsAt!) : null;
}

/** Whether a sign-in plan's reset time is known and already behind us. */
function planResetPassed(resetsAt: string | undefined): boolean {
	const at = resetsAt ? Date.parse(resetsAt) : NaN;
	return Number.isFinite(at) && at <= Date.now();
}

/** A spent usage limit or credit, after the model's name; a sign-in's is its plan's. */
const QUOTA_CAUSE = "has reached its usage limit or run out of credit";
export function quotaCause(way: QuotaWay | undefined): string {
	if (way && "noCredit" in way && way.noCredit) return "has no credit left";
	if (way && "limitOnly" in way && way.limitOnly) return "has reached its usage limit";
	return way?.kind === "sign-in" ? (way.byKey ? "has reached your account's limit" : "has reached your plan's usage limit") : way?.kind === "free-day" ? "has used up today's free answers" : QUOTA_CAUSE;
}

/** What a person can do about it where a button offers another model; for a sign-in, when its plan resets, if that is known. */
export function quotaWayOn(way: QuotaWay | undefined): string {
	switch (way?.kind) {
		case "key": return `Check your plan or balance with ${way.provider}.`;
		case "free-day": return "Try again tomorrow.";
		case "claude-key": return "Check the balance at console.anthropic.com.";
		case "gateway": return `Ask whoever runs ${way.provider} about the limit.`;
		case "shared": return "Tell your admin.";
		case "sign-in": {
			const when = planResetWhen(way.resetsAt);
			if (when) return `It resets ${when}.`;
			return planResetPassed(way.resetsAt) ? "It has reset: try again." : "Try again later.";
		}
		default: return "";
	}
}

/** Whether Try again can help: only a plan whose reset is unknown is sure to refuse again now. */
export function quotaOffersTryAgain(way: QuotaWay | undefined): boolean {
	return !(way?.kind === "sign-in" && planResetWhen(way.resetsAt) === null && !planResetPassed(way.resetsAt));
}

/** In chat no button offers another model, so the way on offers it too. */
function quotaChatWayOn(way: QuotaWay | undefined): string {
	const when = way?.kind === "sign-in" ? planResetWhen(way.resetsAt) : null;
	if (when) return `It resets ${when}: try again then, or choose another model.`;
	if (way?.kind === "sign-in" && planResetPassed(way.resetsAt)) return "It has reset: try again, or choose another model.";
	const wayOn = quotaWayOn(way);
	return wayOn ? `${wayOn.slice(0, -1)}, or choose another model.` : "Choose another model.";
}

/** A 403's cause, after the model's name: the provider refused the request, not the key. */
export const REGION_OR_PLAN_CAUSE = "refused this request: it may not be offered in your region or on your plan";

/** A company gateway's bare 403, after the model's name: the key or the model, the gateway does not say which. */
export const GATEWAY_REFUSED_CAUSE = "refused this request: the gateway may not accept the saved key, or the model may not be offered to you";

/** A gateway's bare 403's way on: on a shared server the gateway's key is the admin's, so the admin is the way on. */
export function gatewayRefusedWayOn(shared: boolean): string {
	return shared ? "Tell your admin" : "Replace the gateway's key in Settings, AI models";
}

/**
 * What one look at a gateway's model list said after its bare "not found": the model is no longer listed, the list
 * itself is not found at the saved address, the model is listed but its call still failed, or the list could not be read.
 */
export type GatewayFind = "model-gone" | "address" | "model-listed" | "unread";

/**
 * A gateway's bare "not found", by what its model list said; the gateway named as AI setup names it. Without a look yet,
 * the list unread. On a shared server AI setup is the admin's, so the admin ends each line, as for a gateway's key.
 */
export function gatewayNotFoundLine(gateway: string, modelName: string, find: GatewayFind | undefined, shared: boolean): FailureLineParts {
	const admin = gatewayRefusedWayOn(true);
	switch (find) {
		case "model-gone": return { cause: `${gateway} no longer has ${modelName}.`, wayOn: shared ? `Choose one of its current models, or ${admin.toLowerCase()}.` : "Choose one of its current models." };
		case "address": return { cause: `${gateway} isn't answering at its saved address.`, wayOn: shared ? `${admin}.` : "Check the address in AI models." };
		case "model-listed": return { cause: `${gateway} lists ${modelName} but couldn't run it.`, wayOn: shared ? `Try again later, or ${admin.toLowerCase()}.` : "Try again later, or tell whoever runs the gateway." };
		default: return { cause: `${gateway} could not find ${modelName}.`, wayOn: shared ? `${admin}.` : "Check the gateway in AI models." };
	}
}

/** Whether a value a frame or a saved line carries is one of the four. */
export function isGatewayFind(value: unknown): value is GatewayFind {
	return value === "model-gone" || value === "address" || value === "model-listed" || value === "unread";
}

/** The cause, after the model's name. On a shared server a local address is the server's, not this computer's. */
export function unreachedCause(where: Unreached, shared = false): string {
	return where === "local-connection" && !shared ? "could not be reached on this computer" : "could not be reached";
}

/** On a shared server, a way on for what only the admin can look into: a model at the server's own address, or a cause behind Details. */
export const TELL_ADMIN_IF_IT_KEEPS_FAILING = "Try again, and tell your admin if it keeps failing.";

/** What a person can do about it. On a shared server the connection is not theirs to check: their admin is the way on. */
export function unreachedWayOn(where: Unreached, shared = false): string {
	if (where === "local-connection") return shared ? TELL_ADMIN_IF_IT_KEEPS_FAILING : "Check that the app running it is open, then try again.";
	return shared ? "Try again in a moment; if it repeats, tell your admin." : "Check your internet connection, then try again.";
}

/**
 * A failure line's words, the cause first. Where the failed message is comes right after the cause and before `wayOn`; a line with no
 * `wayOn` says where only once the message stayed above, after all its words. A message back in the box is said by nothing: the box shows it.
 */
export interface FailureLineParts {
	cause: string;
	wayOn?: string;
}

/** A failure line as its item keeps it. */
export type SavedFailureLine = { text: string; parts?: FailureLineParts; details?: string; failure?: FailureCause; quotaWay?: QuotaWay; gatewayFind?: GatewayFind; messageAbove?: true; messageBack?: true; messageHeld?: true };

/**
 * Where a failed message is: nothing of it lost, still above (Try again continues its turn), back in the box, or, in a
 * shared room, back with its sender as their held message (its own Send sends it again, so its line offers no Try again).
 */
export type MessageWhere = "lost" | "above" | "back" | "held";

/** A failure line's words once a shared room gave its message back to its sender as their held message. */
export const MESSAGE_WENT_BACK = "The message went back to its sender.";

/** The same, where the line is its one sender's alone (the desktop): it stands under their message, which waits there with Try again. */
export const MESSAGE_NOT_SENT = "Your message wasn't sent.";
/** The same as older builds saved it, when the line stood above the message. */
const OLDER_NOT_SENT = "Your message wasn't sent: it's below.";
/** A held message's line in today's words. */
export const heldLineWords = (text: string): string => text.replace(MESSAGE_WENT_BACK, MESSAGE_NOT_SENT).replace(OLDER_NOT_SENT, MESSAGE_NOT_SENT);

/**
 * Whether a line is about a message not sent: on the desktop it is drawn under that message (QueuedBubble.failed), and only
 * while the message is there, so a Remove takes it too. Every other line stands in the chat.
 */
export const isHeldLine = (item: { kind: string; messageHeld?: true }): boolean => item.kind === "system" && item.messageHeld === true;

const WHERE_SENTENCE: Record<MessageWhere, string> = { lost: "Nothing was lost.", above: "Your message is still above.", back: "", held: MESSAGE_WENT_BACK };

/** Where the message is as saved lines say it: older builds also said when a message was back in the box. */
const SAVED_WHERE_SENTENCE: Record<MessageWhere, string> = { ...WHERE_SENTENCE, back: "Your message is back in the box." };

/** A failure line's text, from its parts and where its message is. `heldWords`: what a held message's line says of it. */
export function failureLineText(parts: FailureLineParts, where: MessageWhere, heldWords = MESSAGE_WENT_BACK): string {
	const said = parts.wayOn !== undefined || where !== "lost" ? (where === "held" ? heldWords : WHERE_SENTENCE[where]) : "";
	return [parts.cause, said, parts.wayOn ?? ""].filter(Boolean).join(" ");
}

/** A failure line's words and where its message is, as its item keeps them: the text and the fields say it together. */
export function failureLine(parts: FailureLineParts, where: MessageWhere, heldWords?: string): { text: string; parts: FailureLineParts; messageAbove?: true; messageBack?: true; messageHeld?: true } {
	return { text: failureLineText(parts, where, heldWords), parts, ...(where === "above" ? { messageAbove: true as const } : where === "back" ? { messageBack: true as const } : where === "held" ? { messageHeld: true as const } : {}) };
}

/** Where a saved line says its message is. */
export const messageWhereOf = (line: SavedFailureLine): MessageWhere => (line.messageAbove ? "above" : line.messageBack ? "back" : line.messageHeld ? "held" : "lost");

/** A failure line's way on when Try again cannot send its message again whole and cannot give its words back to the box. */
export const NOT_SENT_AGAIN = "It can't be sent again as it was. Send what you need in a new message.";

/** A failure line once its message is somewhere else. A line saved without parts keeps its text as its cause. */
export function lineWithMessage<T extends SavedFailureLine>(line: T, where: MessageWhere, heldWords?: string): T & SavedFailureLine {
	const { messageAbove: _above, messageBack: _back, messageHeld: _held, ...rest } = line;
	return { ...rest, ...failureLine(line.parts ?? { cause: line.text }, where, heldWords) } as T & SavedFailureLine;
}

const CHOOSE_MODEL = "Choose another model.";

/** Saved sign-ins the computer's key store keeps closed: the server's own words for its kind of computer (closed-words.ts), the first sentence the cause. */
export function signInsClosedLine(words: string): FailureLineParts {
	const [cause, ...wayOn] = words.split(/(?<=\.) /);
	return { cause: cause!, wayOn: wayOn.join(" ") };
}

/** `quotaWay`: who can lift a spent limit, as the server worked it out; a line without it falls back to the admin on a shared server, else the Claude key's console. `shared`: the admin is the way on for what the person cannot change there (the connection, a gateway's key or address). `gateway`: the provider as AI setup names it; `gatewayFind`: what its model list said after a bare "not found". */
export function turnFailureLine(modelName: string, failure: TurnFailure | undefined, provider?: string, quotaWay?: QuotaWay, shared = false, gateway?: string, gatewayFind?: GatewayFind): FailureLineParts {
	if (failure === "quota") {
		const way = quotaWay ?? (shared ? { kind: "shared" as const } : provider === "anthropic-api-key" ? { kind: "claude-key" as const } : undefined);
		return { cause: `${modelName} ${quotaCause(way)}.`, wayOn: quotaChatWayOn(way) };
	}
	if (failure === "spending-limit") return { cause: "This answer stopped because your monthly limit is reached.", wayOn: "Raise the limit on the Usage page, then try again." };
	if (failure === "region-or-plan") return { cause: `${modelName} ${REGION_OR_PLAN_CAUSE}.`, wayOn: CHOOSE_MODEL };
	if (failure === "gateway-refused") return { cause: `${modelName} ${GATEWAY_REFUSED_CAUSE}.`, wayOn: `${gatewayRefusedWayOn(shared)}, or choose another model.` };
	if (failure === "gateway-not-found") return gatewayNotFoundLine(gateway || provider || "The gateway", modelName, gatewayFind, shared);
	if (failure === "still-busy") return { cause: `${modelName} is still busy after several tries.`, wayOn: "Try again later." };
	if (failure === "empty-answer") return { cause: `${modelName} sent back an empty answer.`, wayOn: "Try again; if it repeats, choose another model." };
	if (failure === "silent") return { cause: `${modelName} was asked twice and sent nothing for minutes.`, wayOn: "Try again; if it repeats, choose another model." };
	if (failure === "connection" || failure === "local-connection") return { cause: `${modelName} ${unreachedCause(failure, shared)}.`, wayOn: unreachedWayOn(failure, shared) };
	if (failure === "refused") return { cause: `${modelName} declined to answer this message.`, wayOn: "You can reword it, or choose another model." };
	if (failure === "too-large") return { cause: `${modelName} can't take this much at once on your account.`, wayOn: shared ? "Remember, then continue, or choose another model." : CHOOSE_MODEL };
	if (failure === "request-size") return { cause: `${modelName} can't take this much at once.`, wayOn: "Ask for fewer pictures or files at a time." };
	if (failure === "cut-off") return { cause: `${modelName} stopped in the middle of its answer.`, wayOn: "Try again." };
	return { cause: `${modelName} could not answer this message.`, wayOn: "Try again; if it repeats, choose another model." };
}

/**
 * A failure line as a member of a shared server reads it: they don't see the provider's own words (Details), so the plain cause, the one
 * those words explained, sends them to the admin instead of guessing at another model. Only the words change: its buttons, Choose another
 * model included, stay. Every other cause keeps its own way on, and so does a line Try again could not send again whole (NOT_SENT_AGAIN).
 */
export function failureLineForMember<T extends SavedFailureLine>(line: T): T {
	if (line.failure !== "other" || !line.parts || line.parts.wayOn === NOT_SENT_AGAIN) return line;
	return { ...line, ...failureLine({ ...line.parts, wayOn: TELL_ADMIN_IF_IT_KEEPS_FAILING }, messageWhereOf(line)) };
}

/** A line the room's model row says too, in its words with its way out: where the message is goes before that way out. */
export function lineBeforeChooseModel(line: string): FailureLineParts {
	return line.endsWith(` ${CHOOSE_MODEL}`) ? { cause: line.slice(0, -CHOOSE_MODEL.length - 1), wayOn: CHOOSE_MODEL } : { cause: line };
}

/**
 * A failure line's cause, kept with it: the server's, or what the provider's words said (the model not on the account, no longer offered,
 * the conversation and memory more than it reads at once, the message alone more than that, the conversation alone in a room with nothing
 * in memory, or a model that reads less than the window set for it), or an away limit that stopped a turn nobody watched.
 */
export type FailureCause = TurnFailure | "not-on-account" | "message-over-window" | "conversation-over-window" | "window-set-larger" | "could-not-shorten" | "chat-cannot-go-on" | AwayLimitFailure;

/** A stop by an away limit: Try again sends its message again, since a stopped answer is not one the runtime continues. */
export function isAwayLimitStop(cause: FailureCause | undefined): boolean {
	return cause === "away-no-progress" || cause === "away-time-limit";
}

/**
 * The conversation and the room's memory are more than the model reads at once: Review shrinks memory, a larger model reads more.
 * `shared`: Review is there; on the desktop it is gone, and a larger model is the way on.
 */
export function overflowLine(modelName: string, shared = true): FailureLineParts {
	if (!shared) return { cause: `${modelName} can't read this chat and the room's notes at once.`, wayOn: "Continue on a model that can read more at once." };
	return { cause: `${modelName} can't read this conversation and the room's memory at once.`, wayOn: "Shrink memory with Review from Maintain, or continue on a model that can read more at once." };
}

/** The message alone is more than the model reads at once, so shrinking memory cannot help. */
export function messageOverWindowLine(modelName: string): FailureLineParts {
	return { cause: `${modelName} can't read this message at once.`, wayOn: "Shorten it, or continue on a model that can read more at once." };
}

/** In a room with nothing in memory, a message that fits by itself: the conversation as the model gets it is more than it reads at once. */
export function conversationOverWindowLine(modelName: string): FailureLineParts {
	return { cause: `${modelName} can't read this conversation at once.`, wayOn: "Continue on a model that can read more at once." };
}

/**
 * The room could not shorten the conversation for its model, a size problem: a summary cut at the model's output limit needs a model
 * that writes longer answers (`summaryCut`), anything else one that reads more at once. `messageAbove`: a message failed for it and is
 * still above, said right after the cause; with none, the line says nothing of a message until one moves.
 */
export function couldNotShortenLine(modelName: string, summaryCut: boolean, messageAbove = false, desktop?: { noModelReadsMore: boolean }): { parts: FailureLineParts; failure: FailureCause } {
	// On the desktop Remember is gone, so the way on is another model; on the model that reads the most there is none, and no button.
	if (desktop?.noModelReadsMore && !summaryCut) return { parts: { cause: `The room couldn't shorten this chat enough for ${modelName}, and no model here reads more at once, so this chat can't go on.` }, failure: "chat-cannot-go-on" };
	const cause = desktop ? `The room couldn't shorten this chat enough for ${modelName}.` : `The room could not shorten this conversation enough for ${modelName}.`;
	const better = summaryCut ? "writes longer answers" : "reads more at once";
	const wayOn = desktop ? `Continue on a model that ${summaryCut ? "writes longer answers" : "can read more at once"}.` : `Your memory is unchanged. Remember, then continue, or choose a model that ${better}.`;
	return { parts: messageAbove ? { cause, wayOn } : { cause: `${cause} ${wayOn}` }, failure: "could-not-shorten" };
}

// Grouped as the other token counts on screen (fmtTokenCount in memory-v2-copy.ts, which imports this file).
const tokenCount = (value: number) => Math.round(value).toLocaleString("en-US");

/**
 * The provider names the model's real limit, smaller than the context window set for it: every check of the app judged by the larger number.
 * On a shared server the number is the admin's to correct.
 */
export function windowSetLargerLine(modelName: string, limit: number, window: number, shared = false): FailureLineParts {
	return shared
		? { cause: `${modelName} can read only ${tokenCount(limit)} tokens at once, less than the context window set for it (${tokenCount(window)}).`, wayOn: "Tell your admin, or choose another model." }
		: { cause: `${modelName} can read only ${tokenCount(limit)} tokens at once, less than the context window set in AI models (${tokenCount(window)}).`, wayOn: "Correct it in AI models, or choose another model." };
}

// How providers name the most a model reads at once, from their documented
// error texts: OpenAI, Azure, vLLM and LiteLLM ("maximum context length is
// 8192 tokens"), LM Studio ("context length of only 4096 tokens"), Mistral
// ("too large for model with 32768 maximum context length"), newer vLLM
// ("the maximum model length of 4096"), llama.cpp, which Ollama and LM Studio
// build on ("the available context size (4096 tokens)"), text-generation-
// inference ("must be <= 4096"), Anthropic ("> 200000 maximum"). A count the
// request reached, or went over by, is never read as the limit.
const NAMED_LIMITS: readonly RegExp[] = [
	/maximum context length is (\d[\d,]*)/i,
	/context length of only (\d[\d,]*)/i,
	/(\d[\d,]*) maximum context length/i,
	/maximum model length (?:is |of )?(\d[\d,]*)/i,
	/context size \((\d[\d,]*) tokens\)/i,
	/max_new_tokens`? must be <= (\d[\d,]*)/i,
	/tokens > (\d[\d,]*) maximum/i,
];

/** The most the model reads at once, in tokens, when the provider's words name it. */
export function namedContextLimit(words: string): number | undefined {
	// Providers name the limit near the start; a gateway's error body has no cap, and a long run of digits makes these patterns slow, on a shared server for everyone.
	const head = words.slice(0, 4000);
	for (const form of NAMED_LIMITS) {
		const limit = Number(form.exec(head)?.[1]?.replace(/,/g, ""));
		if (Number.isFinite(limit) && limit > 0) return limit;
	}
	return undefined;
}

/** What the page knows of an overflow. `windowSetInSetup`: the window AI setup holds for a gateway's model, undefined where the number is the app's own. */
export interface OverflowFacts {
	modelName: string;
	words: string;
	messageOverWindow: boolean;
	memoryEmpty: boolean;
	windowSetInSetup?: number;
	shared: boolean;
}

/**
 * The overflow line, by its real cause: a model that reads less than the window set for it first, whatever is in memory; then a message
 * over the window by itself; then, with nothing in memory, the conversation; else the conversation and memory, which Review shrinks.
 */
export function overflowLineOf(facts: OverflowFacts): { parts: FailureLineParts; failure: FailureCause } {
	const limit = namedContextLimit(facts.words);
	if (limit !== undefined && facts.windowSetInSetup !== undefined && limit < facts.windowSetInSetup) {
		return { parts: windowSetLargerLine(facts.modelName, limit, facts.windowSetInSetup, facts.shared), failure: "window-set-larger" };
	}
	if (facts.messageOverWindow) return { parts: messageOverWindowLine(facts.modelName), failure: "message-over-window" };
	if (facts.memoryEmpty) return { parts: conversationOverWindowLine(facts.modelName), failure: "conversation-over-window" };
	return { parts: overflowLine(facts.modelName, facts.shared), failure: "overflow" };
}

/** The buttons of the newest failure line, one for each way on its words name. */
export interface FailureButtons {
	tryAgain: boolean;
	chooseModel: boolean;
	replaceKey: boolean;
	reviewMemory: boolean;
	aiSetup: boolean;
}

// Try again only where trying now can work: never for credit, a plan whose reset is ahead or unknown, a model the account, region or plan lacks, or a request too long. A declined message may pass the next time.
const TRYING_AGAIN_CAN_WORK: ReadonlySet<FailureCause> = new Set<FailureCause>(["connection", "local-connection", "other", "cut-off", "empty-answer", "silent", "still-busy", "refused", "spending-limit", "sign-ins-closed", "away-no-progress", "away-time-limit"]);
const ANOTHER_MODEL_NAMED: ReadonlySet<FailureCause> = new Set<FailureCause>(["quota", "region-or-plan", "gateway-refused", "refused", "too-large", "empty-answer", "silent", "other", "not-on-account", "not-offered", "overflow", "message-over-window", "conversation-over-window", "window-set-larger", "could-not-shorten"]);

/**
 * `shared`: on a shared server a gateway's key and address are the admin's, and no button tells the admin. `gatewayFind`: after a
 * gateway's bare "not found", what its model list said: a model gone offers another, one listed Try again, else AI setup.
 */
export function failureButtons(cause: FailureCause | undefined, quotaWay: QuotaWay | undefined, shared: boolean, gatewayFind?: GatewayFind): FailureButtons {
	if (!cause) return { tryAgain: false, chooseModel: false, replaceKey: false, reviewMemory: false, aiSetup: false };
	const notFound = cause === "gateway-not-found";
	return {
		tryAgain: TRYING_AGAIN_CAN_WORK.has(cause) || (cause === "quota" && quotaWay?.kind === "sign-in" && planResetPassed(quotaWay.resetsAt)) || (notFound && gatewayFind === "model-listed"),
		chooseModel: ANOTHER_MODEL_NAMED.has(cause) || (notFound && gatewayFind === "model-gone"),
		replaceKey: cause === "gateway-refused" && !shared,
		reviewMemory: cause === "overflow" && shared,
		aiSetup: notFound && !shared && (gatewayFind === undefined || gatewayFind === "address" || gatewayFind === "unread"),
	};
}

/**
 * The newest line's words: a button takes the place of the words that say where its way on is, and of a sentence that says only what it does.
 * `othersChoose`: for someone who can only chat, who can choose another model, said in place of sending them to choose one.
 */
export function failureLineWords(text: string, buttons: FailureButtons, othersChoose?: string): string {
	let words = text;
	if (othersChoose) {
		words = words
			.replace(/(^|\s)(?:Choose another model|Continue on a model that can read more at once)\.(?=\s|$)/g, `$1${othersChoose}`)
			.replace(/[,;] (?:or |if it repeats, )?(?:choose another model|continue on a model that can read more at once)\./g, `. ${othersChoose}`);
	}
	if (buttons.tryAgain) words = words.replace(/(^|\s)Try again\.(?=\s|$)/g, "$1");
	if (buttons.chooseModel) words = words.replace(/(^|\s)Choose another model\.(?=\s|$)/g, "$1");
	if (buttons.replaceKey) words = words.replace(/ in Settings, AI (?:models|setup)(?=[.,;:])/g, "");
	if (buttons.reviewMemory) words = words.replace(/ with Review from Maintain(?=[.,;:])/g, " with Review");
	if (buttons.aiSetup) words = words.replace(/ in AI (?:models|setup)(?=[.,;:])/g, "");
	return words.replace(/\s{2,}/g, " ").trim();
}

/** A file a message carried, as its item keeps it. */
export interface CarriedFile {
	name: string;
	bytes: number;
	extension: string;
}

/** What Try again sends again for a line whose message stayed above, with the page's id for that message; null when the page cannot send it whole or it holds nothing. `existingNames`: the room's files, once listed. */
export function messageSentAgain(items: ReadonlyArray<{ kind: string; id: string; text?: string; attachments?: CarriedFile[] }>, lineId: string, existingNames?: ReadonlySet<string>): { id: string; text: string; attachments: CarriedFile[] } | null {
	const lastUserBefore = (end: number) => {
		for (let index = end - 1; index >= 0; index--) if (items[index]!.kind === "user") return index;
		return -1;
	};
	const user = lastUserBefore(items.findIndex((item) => item.id === lineId));
	if (user < 0) return null;
	// A transfer rides ahead of the next message sent; its item stays, what rode with the message does not.
	if (items.slice(lastUserBefore(user) + 1, user).some((item) => item.kind === "consult" || item.kind === "task")) return null;
	const text = String(items[user]!.text ?? "");
	const attachments = items[user]!.attachments ?? [];
	if (existingNames && attachments.some((file) => !existingNames.has(file.name))) return null;
	return text.trim() || attachments.length > 0 ? { id: items[user]!.id, text, attachments } : null;
}

/**
 * What a message tells the room of Memory as it goes. A Try again that sends a message again names it (`again`), so the
 * room takes that message's own decision as it first reached the assistant; any other says when the page showed Memory off.
 */
export function memoryOfSend(againOf: string | undefined, shownOff: boolean): { again: string } | { memoryOff: true } | Record<string, never> {
	return againOf ? { again: againOf } : shownOff ? { memoryOff: true } : {};
}

/** A failure line as its row shows it: the cause its parts keep, whatever full stops the model's name holds, then the rest; a line with nothing after its cause, or none kept, by its first sentence. */
export function failureLineParts(line: { text: string; parts?: FailureLineParts }): { cause: string; rest: string } {
	const cause = line.parts?.cause;
	if (cause !== undefined && line.text.length > cause.length) return { cause, rest: line.text.slice(cause.length).trim() };
	const cut = (/[.!?](?=\s+\S)/.exec(line.text)?.index ?? -1) + 1;
	return cut > 0 ? { cause: line.text.slice(0, cut).trim(), rest: line.text.slice(cut).trim() } : { cause: line.text.trim(), rest: "" };
}

/** The note Stop leaves. */
export const STOPPED_LINE = "You stopped this answer.";

/** The line under an answer the person's message cut (Cmd/Ctrl+Enter or Send now): they never pressed Stop. */
export const STOPPED_FOR_NEXT_LINE = "Stopped here for your message.";

/** Stop's note as older builds saved it: a saved thread still carries it, and it reads as Stop's note too. */
const OLDER_STOPPED_LINE = "Response interrupted by Stop.";

/** Whether a note is Stop's or a cut's, in this build's words or an older build's. */
export function isStopLine(text: string): boolean {
	return text === STOPPED_LINE || text === STOPPED_FOR_NEXT_LINE || text === OLDER_STOPPED_LINE;
}

/**
 * An answer's text and the Stop note at its end, which the answer draws as its
 * own muted line. The note is kept in the answer's text, as it is saved
 * (`_note_` after a blank line, or the note alone when nothing was written).
 */
export function answerStopNote(text: string): { answer: string; stopLine: string | null } {
	const trimmed = text.trimEnd();
	if (isStopLine(trimmed)) return { answer: "", stopLine: shownStopLine(trimmed) };
	const match = /\n\n_([^_\n]+)_$/.exec(trimmed);
	if (match && isStopLine(match[1])) return { answer: trimmed.slice(0, match.index), stopLine: shownStopLine(match[1]) };
	return { answer: text, stopLine: null };
}

/** The item under which the person's own Stop of the newest answer shows, or null: the answer ended otherwise, or their message is not one to send again (another person's, a task's). */
export function stoppedAnswerId(items: ReadonlyArray<{ kind: string; id: string; text?: string; stopMine?: unknown; task?: unknown; sender?: { is: string } }>): string | null {
	const asked = items.map((item) => item.kind).lastIndexOf("user");
	const message = items[asked];
	if (!message || message.task || (message.sender && message.sender.is !== "you")) return null;
	const stops = items.slice(asked + 1).filter((item) => (item.kind === "system" && item.stopMine) || ((item.kind === "system" || item.kind === "assistant") && answerStopNote(String(item.text ?? "")).stopLine === STOPPED_LINE));
	// An answer with words of its own shows the line, and a later line of the same stop then doesn't.
	return (stops.find((item) => item.kind === "assistant") ?? stops[0])?.id ?? null;
}

/** A stop note as this build says it: an older build's Stop note reads as Stop's. */
function shownStopLine(note: string): string {
	return note === STOPPED_FOR_NEXT_LINE ? STOPPED_FOR_NEXT_LINE : STOPPED_LINE;
}

/**
 * A line or answer as the page shows it once something follows it: a message
 * sent after it, or queued or held messages waiting under it. The server
 * stop's line, saved as its own line or as the last line of the cut answer,
 * then leaves out "Send your message again if something is missing.": the
 * person has carried on, and the sentence would read as if those messages
 * were lost. Every other text, and the saved line, stay whole.
 */
export function withoutSendAgain(text: string): string {
	if (text === STOP_CUT_ANSWER_SENTENCE) return STOP_CUT_ANSWER_FIRST;
	const note = `_${STOP_CUT_ANSWER_SENTENCE}_`;
	const trimmed = text.trimEnd();
	return trimmed.endsWith(note) ? `${trimmed.slice(0, -note.length)}_${STOP_CUT_ANSWER_FIRST}_` : text;
}

/** The note a turn that ended early leaves on its answer, from the server's `endedBy`: the same words in every window that watched it. */
export function turnEndedLine(endedBy: TurnEndedBy): string {
	switch (endedBy) {
		case "stop": return STOPPED_LINE;
		case "next": return STOPPED_FOR_NEXT_LINE;
		case "server-stop": return STOP_CUT_ANSWER_SENTENCE;
		case "left": return "Response interrupted because you left the room.";
		case "failed": return "Response interrupted.";
	}
}

/** The other notes the app leaves in an answer's text, as `_note_` at its end or alone: they are drawn with it, where Stop's has its own line. */
const NOTES_IN_ANSWER: ReadonlySet<string> = new Set([STOP_CUT_ANSWER_SENTENCE, STOP_CUT_ANSWER_FIRST, "Response interrupted because you left the room.", "Response interrupted: the connection was lost.", "Response interrupted."]);

/** That note, where an answer ends with one. */
export function noteAtEnd(text: string): string | null {
	const note = /(?:^|\n)_([^_\n]+)_\s*$/.exec(text)?.[1] ?? text.trim();
	return NOTES_IN_ANSWER.has(note) ? note : null;
}

/** The line under an edit the server refused because the conversation moved on; the edit is in the box. */
export const EDIT_REFUSED_LINE = "The conversation moved on, so this message can't be edited.";

/** The refused edit's line as older builds saved it. */
const OLDER_EDIT_REFUSED_LINE = "The conversation moved on, so this message can't be edited. Your text is in the message box.";

export function retryNoteLine(modelName: string, failure: RetryFailure | undefined): string {
	if (failure === "busy") return `${modelName} is busy. Trying again…`;
	if (failure === "silent") return `${modelName} sent nothing for minutes. Trying again…`;
	if (failure === "connection") return "The connection dropped. Trying again…";
	return `${modelName} hit an error at its provider. Trying again…`;
}

/** The readable message inside a provider's JSON: its `message` or `detail`, under `error` too. */
function messageOf(body: unknown): string | undefined {
	if (typeof body === "string") return body.trim() || undefined;
	if (!body || typeof body !== "object") return undefined;
	const fields = body as Record<string, unknown>;
	for (const key of ["message", "detail"]) if (typeof fields[key] === "string" && (fields[key] as string).trim()) return (fields[key] as string).trim();
	return fields.error === undefined ? undefined : messageOf(fields.error);
}

const mixesLettersAndDigits = (text: string): boolean => /\d/.test(text) && /[A-Za-z]/.test(text);

/**
 * Anything shaped like a key or a token: a provider key by its prefix (sk-,
 * xai-, pplx-, a Google AIza… key), a bearer token, a long run of letters and
 * digits with no hyphen, or a run of 40 characters or more with hyphens where
 * one part of 8 or more mixes letters and digits. A model's id is made of
 * words, numbers and short parts like "70b", so it stays even when long.
 */
function maskSecrets(text: string): string {
	return text
		.replace(/\bBearer\s+[^\s,;"']+/gi, "Bearer …")
		.replace(/\b(sk|rk|pk|xai|pplx)-[\w.*-]{4,}/g, "$1-…")
		.replace(/\bAIza[\w-]{20,}/g, "AIza…")
		.replace(/[\w-]{24,}/g, (word) => mixesLettersAndDigits(word) && (!word.includes("-") || (word.length >= 40 && word.split("-").some((part) => part.length >= 8 && mixesLettersAndDigits(part)))) ? "…" : word);
}

const SHOWN_MAX = 500;

/**
 * The provider's own sentence for a failure, for Details: the message field
 * of its JSON when there is one, an error page's title, otherwise its words,
 * never the JSON or the markup around it and never a leading status code;
 * anything that looks like a key or a token masked, and a cut said with "…".
 */
export function providerSentence(raw: string): string | undefined {
	// The runtime's own words, not the provider's: a stream that ended early says so; no connection made says nothing.
	const runtimeWords = /^(?:\w*Error: )?(terminated|Connection error|fetch failed)(?::\s*[A-Z_]+)?\.?$/i.exec(raw.trim());
	if (runtimeWords) return /^terminated$/i.test(runtimeWords[1]!) ? "The connection closed before the answer arrived." : undefined;
	// The OpenAI library's own words for an answer with no body: nothing the provider said.
	if (/^(?:[1-5]\d\d\s+)?status code \(no body\)$/i.test(raw.trim())) return undefined;
	const text = raw.trim().replace(/^[1-5]\d\d\s+(?=[A-Za-z<{"])/, "");
	const start = text.indexOf("{");
	const end = text.lastIndexOf("}");
	let sentence = text;
	if (/<(?:!doctype|html|head|body|title)\b/i.test(text)) {
		// A proxy's error page: its title says it; the rest is markup.
		sentence = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(text)?.[1] ?? text.replace(/<[^>]*>/g, " ");
	} else if (start >= 0) {
		try {
			sentence = messageOf(JSON.parse(text.slice(start, end + 1))) ?? "";
		} catch {
			// A cut-off body (an old saved line kept 300 characters): its message field alone, or the words outside the braces.
			const field = /"(?:message|detail)"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(text)?.[1];
			try { sentence = field ? JSON.parse(`"${field}"`) : text.slice(0, start); } catch { sentence = text.slice(0, start); }
		}
	}
	const shown = maskSecrets(sentence.replace(/\s+/g, " ").trim());
	if (shown.length <= SHOWN_MAX) return shown || undefined;
	return `${shown.slice(0, SHOWN_MAX - 1).replace(/\s+\S*$/, "")}…`;
}

/** A retry note a window saved before it left; the retry it speaks of is long over by the time anyone reads it. */
export function isRetryNote(text: string): boolean {
	return / Trying again…$|^Connection hiccup\. Retrying…$/.test(text);
}

// Older builds wrote the provider's raw words into the conversation. The
// fallback line is shown as the plain line, without a model's name, since it
// never said which model failed; the overflow line keeps its words. Both keep
// the provider's sentence, in Details.
const SAVED_RAW_FAILURE_LINE = /^The model could not respond · (?:([\s\S]*) · )?check the model and its sign-in in AI setup\.$/;
const SAVED_OVERFLOW_LINE_DETAIL = /^(The model could not respond: the conversation plus this room's memory (?:are more than it can read at once|exceed its context window)) · ([\s\S]*)(\. Run Review from Maintain to shrink memory, or [^.]+\.)$/;


/** Older builds named a place for a room's model, which is chosen under the message box now. */
const withoutOldPlace = (words: string) => words.replace(/( model(?: that [^.,;]+)?) in Room settings, General(?=[.,;])/g, "$1");

/**
 * A saved failure line as it shows when the conversation opens: a line an older build saved is read into fields here, once, and a
 * plan's reset is worded for now ("at 15:40" is false the next morning).
 */
export function savedFailureLineShown<T extends SavedFailureLine>(saved: T): T & SavedFailureLine {
	const line = !saved.text.includes("Room settings, General") ? saved : { ...saved, text: withoutOldPlace(saved.text), ...(saved.parts ? { parts: { ...saved.parts, ...(saved.parts.wayOn === undefined ? {} : { wayOn: withoutOldPlace(saved.parts.wayOn) }) } } : {}) };
	// A line whose message is back is worded again from its parts: older builds said so in its text.
	const read = !line.parts ? savedLineRead(line) : line.messageBack ? { ...line, text: failureLineText(line.parts, "back") } : line;
	if (read.failure !== "quota" || read.quotaWay?.kind !== "sign-in" || read.parts?.wayOn === undefined) return read;
	return { ...read, ...failureLine({ ...read.parts, wayOn: quotaChatWayOn(read.quotaWay) }, messageWhereOf(read)) };
}

/**
 * Any saved line of the room as it shows when the conversation opens: a failure line, and a line whose message went back in the box
 * (a Stop line has no level; older builds said where in its words), as `savedFailureLineShown` reads them; a refused edit's in today's words.
 */
export function savedLineShown<T extends SavedFailureLine & { level?: string }>(line: T): T & SavedFailureLine {
	if (line.text === OLDER_EDIT_REFUSED_LINE) return { ...line, text: EDIT_REFUSED_LINE };
	return line.level === "error" || line.messageBack || line.text.includes(SAVED_WHERE_SENTENCE.back) ? savedFailureLineShown(line) : line;
}

function savedLineRead<T extends SavedFailureLine>(line: T): T & SavedFailureLine {
	const details = (raw: string | undefined) => {
		const said = raw && !line.details ? providerSentence(raw) : undefined;
		return said ? { details: said } : {};
	};
	const raw = SAVED_RAW_FAILURE_LINE.exec(line.text);
	if (raw) return { ...line, ...failureLine(turnFailureLine("The model", "other"), "lost"), ...details(raw[1]) };
	const overflow = SAVED_OVERFLOW_LINE_DETAIL.exec(line.text);
	if (overflow) return { ...line, text: `${overflow[1]}${overflow[3]}`, ...details(overflow[2]) };
	// Saved before its words were kept as fields: where the message is says where the cause ends.
	const said = (Object.entries(SAVED_WHERE_SENTENCE) as Array<[MessageWhere, string]>).map(([where, sentence]) => ({ where, at: line.text.indexOf(sentence), sentence })).filter(({ at }) => at > 0).sort((a, b) => a.at - b.at)[0];
	if (!said) return line;
	const before = line.text.slice(0, said.at).trim();
	const after = line.text.slice(said.at + said.sentence.length).trim();
	// Older builds put the way on before where the message is: it is read out of the cause.
	return { ...line, ...failureLine({ wayOn: after, ...(after ? { cause: before } : lineBeforeChooseModel(before)) }, said.where) };
}
