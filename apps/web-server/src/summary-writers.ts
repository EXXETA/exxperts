// Who writes the summary when a room's chat is shortened, and what stands in for it when nobody can.
//
// A shortening always ends with a shorter chat. The summary is asked of one AI after the other, each at most once: the
// smaller AI that takes the room's notes, the chat's own, then the one the person is switching to. Where none can (the
// account's limit is reached, no connection, the summary cut off), the app keeps a part of each message and answer in
// its place, with no call. A chat left long would be sent whole with every message, and pay for a failed summary again
// each time; and a person at the limit of one AI could not move the chat to another.
//
// Only where no AI could be reached at all is a full context left for the next message: that message can't be sent
// either, so waiting costs nothing, and an AI may write the summary once the connection is back.
//
// The chat itself loses nothing: it is on the page and in the room's search as before.

import { compact, convertToLlm, serializeConversation, type CompactionResult, type SessionBeforeCompactEvent, type SessionEntry } from "@exxeta/exxperts-runtime";
import { callUsageOf, type CallUsage } from "./call-usage.js";
import { classifyModelFailure, compactionFailureOf, providerNamedWaitMs } from "./model-call-causes.js";
import { isSmallModel, notesByOf, notesModelRefused } from "./memory-learn-small-model.js";
import { persistentAgentModelLocksEqual, type PersistentAgentModelLock } from "./persistent-agent-ai-profiles.js";
import { userAuthoredPromptText } from "./persistent-room-delegate-tool.js";
import { createRoomModelCatalog, type RoomModelCatalog } from "./room-models.js";
import { spendingStop } from "./spending-limit.js";
import { withoutCallHints } from "./spoken-message.js";
import { summaryForgetting } from "./summary-forgetting.js";
import { charsWithinTokens, estimateTokensFromChars, modelTokenFactor } from "./token-estimate.js";
import { modelCallMetadata } from "./usage-log.js";

type Preparation = SessionBeforeCompactEvent["preparation"];
type Registry = RoomModelCatalog["registry"];
type Model = NonNullable<ReturnType<Registry["find"]>>;

/** One AI's time for the summary: with three asked in a row, the app's own still comes before the ceiling on a shortening (OVERFLOW_RECOVERY_CEILING_MS). A smoke sets it shorter. */
export const WRITER_TIME_MS = Number(process.env.EXXPERTS_TEST_WRITER_TIME_MS) || 75_000;
/** What a summary's call holds beside the chat: its instructions and the answer. */
const SUMMARY_CALL_TOKENS = 24_000;

/** Models whose account is at its limit, and until when: asked again before that, they refuse again. */
const atLimit = new Map<string, number>();
const LIMIT_UNNAMED_MS = 10 * 60_000;
const keyOf = (model: PersistentAgentModelLock) => `${model.provider}\u0000${model.model}`;

/** A call to this model was refused for the account's limit. `words`: the provider's, which may name the wait. */
export function noteAtLimit(model: PersistentAgentModelLock, words: string, now = Date.now()): void {
	atLimit.set(keyOf(model), now + (providerNamedWaitMs(words) ?? LIMIT_UNNAMED_MS));
}
/** This model answered, so its account has room again. */
export function noteAnswered(model: PersistentAgentModelLock): void {
	atLimit.delete(keyOf(model));
}
export const isAtLimit = (model: PersistentAgentModelLock, now = Date.now()): boolean => (atLimit.get(keyOf(model)) ?? 0) > now;

export interface SummaryMeter {
	mayShorten(by: PersistentAgentModelLock, tokens: { reads: number; writes: number }): boolean;
	spend(usage: CallUsage, by: PersistentAgentModelLock): void;
}

export interface SummaryAsk {
	agentId: string;
	/** The model the chat is on. */
	chat: PersistentAgentModelLock;
	/** The model the person is switching to, which reads the chat next anyway. */
	next?: PersistentAgentModelLock;
	preparation: Preparation;
	branch: readonly SessionEntry[];
	instructions?: string;
	/**
	 * When the shortening can wait for a later message rather than have the app write: "unreached", the context is full, and
	 * no AI could be reached; "unwritten", it isn't full yet, and none could for its account's limit, the room's spending
	 * limit or the connection. Undefined: it can't wait.
	 */
	mayWait?: "unreached" | "unwritten";
	/** What a job may use (room-jobs/job-limit.ts): an AI whose summary it can't pay beside its report isn't asked, and nothing is written in its place, since the job ends with its report then. */
	meter?: SummaryMeter;
	signal: AbortSignal;
	registry: Registry;
	cwd: string;
	log?: (fields: object, words: string) => void;
}

/**
 * The AIs to ask, in order: never one twice. The one that takes the notes writes the summary only where it is a small model
 * of the chat's own provider: a pick for notes is no yes to send the whole chat to another company, nor to pay more for it.
 */
export function writersFor(ask: Pick<SummaryAsk, "agentId" | "chat" | "next">, catalog: Pick<RoomModelCatalog, "availability" | "registry">): PersistentAgentModelLock[] {
	const notes = notesByOf(ask.agentId, ask.chat, catalog).lock;
	const small = notes && notes.provider === ask.chat.provider && isSmallModel(notes) ? notes : null;
	return [small, ask.chat, ask.next ?? null].filter((each): each is PersistentAgentModelLock => each !== null).filter((each, at, all) => all.findIndex((other) => persistentAgentModelLocksEqual(each, other)) === at);
}

/** The size of a summary's request on a model, in the model's own tokens. */
function callTokens(preparation: Preparation, model: PersistentAgentModelLock): number {
	const text = serializeConversation(convertToLlm([...preparation.messagesToSummarize, ...preparation.turnPrefixMessages]));
	return estimateTokensFromChars(text.length + (preparation.previousSummary?.length ?? 0)) * modelTokenFactor(model) + SUMMARY_CALL_TOKENS;
}

/** A model may count more tokens than are estimated here. */
const COUNTS_MORE = 4 / 3;
/** The most the calls of one shortening may write, thinking included: one for what is cut whole, one for the part of a turn that goes (runtime compaction.ts). */
function writesAtMost({ messagesToSummarize, turnPrefixMessages, previousSummary, settings }: Preparation, model: Model): number {
	const thinks = model.reasoning ? 10_240 : 0, call = (share: number) => Math.min(Math.floor(share * settings.reserveTokens) + thinks, model.maxTokens > 0 ? model.maxTokens + thinks : Infinity);
	return (messagesToSummarize.length > 0 || previousSummary || turnPrefixMessages.length === 0 ? call(0.8) : 0) + (turnPrefixMessages.length > 0 ? call(0.5) : 0);
}

/** The chat's older part in fewer words: by an AI where one can, else the app's own. Null once the person stopped it, or where it waits for a connection. */
export async function writeSummary(ask: SummaryAsk): Promise<CompactionResult | null> {
	const { signal } = ask;
	const preparation = { ...ask.preparation, messagesToSummarize: withoutCallHints(ask.preparation.messagesToSummarize), turnPrefixMessages: withoutCallHints(ask.preparation.turnPrefixMessages) };
	const nothingNew = preparation.messagesToSummarize.length === 0 && preparation.turnPrefixMessages.length === 0;
	// Only the summary from before is left to shorten: it is kept as it is, never paid for again.
	if (nothingNew) return inPlaceOfSummary(ask, preparation.previousSummary ?? "");
	/** Providers that can't be reached or signed in to: their other models fail the same way. */
	const away = new Set<string>();
	/** Whether an AI that could be reached was passed over or failed. */
	let reached = false;
	/** Whether an AI was asked and failed at the writing itself: asked again it would fail again, and be paid again. */
	let failedToWrite = false;
	for (const writer of writersFor(ask, createRoomModelCatalog())) {
		if (signal.aborted) return null;
		if (away.has(writer.provider)) continue;
		if (isAtLimit(writer)) { reached = true; continue; }
		const model = ask.registry.find(writer.provider, writer.model) as Model | undefined;
		if (!model || !(Number(model.contextWindow) >= callTokens(preparation, writer))) { reached = true; continue; }
		if (await spendingStop(ask.agentId, writer.provider)) { reached = true; continue; }
		if (ask.meter && !ask.meter.mayShorten(writer, { reads: callTokens(preparation, writer) * COUNTS_MORE, writes: writesAtMost(preparation, model) })) return null;
		const auth = await ask.registry.getApiKeyAndHeaders(model as never);
		if (!auth.ok || !auth.apiKey) continue;
		const time = AbortSignal.timeout(WRITER_TIME_MS);
		try {
			const written = await compact(preparation, model as never, auth.apiKey, auth.headers, ask.instructions, AbortSignal.any([signal, time]), "low", modelCallMetadata(ask.agentId, "upkeep"), (usage) => recordSpent(ask, writer, usage));
			if (signal.aborted) return null;
			// The part it read may hold what the person had the room forget, beside the ask itself.
			const summary = summaryForgetting(ask.agentId, written.summary, ask.branch, ask.cwd);
			if (summary.trim()) return { ...written, summary };
			reached = failedToWrite = true;
			ask.log?.({ provider: writer.provider, model: writer.model, cause: "empty" }, "a shortening's summary came back empty");
		} catch (error) {
			if (signal.aborted) return null;
			const words = (error instanceof Error ? error.message : String(error)).replace(/^(?:Turn prefix )?[Ss]ummarization failed: /, "");
			const cause = classifyModelFailure(new Error(words), { provider: writer.provider });
			ask.log?.({ provider: writer.provider, model: writer.model, ...compactionFailureOf(words, writer.provider).log, ...(time.aborted ? { cause: "timed-out" } : {}) }, "a shortening's summary failed; the next in line writes it");
			if (cause.cause === "unreachable" && cause.detail === "quota") noteAtLimit(writer, words);
			// The small one refused to this account is not asked for its notes either (memory-learn-small-model.ts).
			else if (cause.cause === "unreachable" && (cause.detail === "not-on-account" || cause.detail === "not-offered") && !persistentAgentModelLocksEqual(writer, ask.chat)) notesModelRefused(writer, ask.chat.provider);
			else if ((cause.cause === "unreachable" && cause.detail === "signed-out") || (cause.cause === "busy" && cause.detail === "connection")) away.add(writer.provider);
			if (!away.has(writer.provider)) reached = true;
			if (cause.cause !== "unreachable" && cause.cause !== "busy") failedToWrite = true;
		}
	}
	if (signal.aborted || (ask.mayWait === "unreached" && !reached) || (ask.mayWait === "unwritten" && !failedToWrite)) return null;
	return inPlaceOfSummary(ask, chatInBrief(ask));
}

/** What a summary's call cost, kept or not, goes in the usage list. Loaded when it is needed: usage-recording.ts brings the server's own module, which a scheduled run's loads without. */
function recordSpent({ agentId, log, meter }: SummaryAsk, writer: PersistentAgentModelLock, usage: Parameters<NonNullable<Parameters<typeof compact>[8]>>[0]): void {
	const used = callUsageOf(usage);
	if (used) meter?.spend(used, writer);
	void import("./usage-recording.js").then(({ recordSummaryUsage }) => recordSummaryUsage(agentId, { usage, model: { provider: writer.provider, id: writer.model } })).catch((error) => log?.({ err: error }, "a summary's usage row was not written"));
}

function inPlaceOfSummary({ preparation }: SummaryAsk, summary: string): CompactionResult {
	return { summary, firstKeptEntryId: preparation.firstKeptEntryId, tokensBefore: preparation.tokensBefore, details: { writtenByApp: true } };
}

/** The most the app's own shortening holds, the summary from before included. */
export const BRIEF_TOKENS = 12_000;
/** One message's share: what the person wrote is kept first, since that is where names, dates and wishes stand. */
const ASKED_CHARS = { least: 240, most: 600 };
const ANSWERED_CHARS = 300;
export const BRIEF_HEADING = "## The earlier part of this chat, shortened by the app";
const BRIEF_NOTE = "No AI could summarize it. These are parts of the messages and answers, as many as fit, the newest first to be kept. A figure or a date may have changed in a part that isn't here. The whole is still in the room's earlier chat: look it up with memory_recall before relying on it, or saying it isn't known.";

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
const startOf = (text: string, chars: number) => (text.length <= chars ? text : `${text.slice(0, chars).replace(/\s+\S*$/, "")} …`);
/** The start and the end: a long paste stands in the middle more often than what is asked about it. */
const partOf = (text: string, chars: number) => (text.length <= chars ? text : `${startOf(text, Math.floor(chars * 0.7))} ${text.slice(-Math.floor(chars * 0.3)).replace(/^\S*\s+/, "")}`);
const textIn = (content: unknown): string => (typeof content === "string" ? content : Array.isArray(content) ? content.filter((part) => part?.type === "text").map((part) => String(part.text ?? "")).join("\n") : "");

/**
 * The older part without an AI: what the person wrote, each message by its first and last words, from the newest back as
 * far as they fit, then the first words of the answers in the room left, under the summary from before. What the person
 * had the room forget is left out, as from every summary (summary-forgetting.ts).
 */
export function chatInBrief({ agentId, preparation, branch, cwd }: Pick<SummaryAsk, "agentId" | "preparation" | "branch" | "cwd">): string {
	const turns: { asked: string; answered: string }[] = [];
	for (const message of [...preparation.messagesToSummarize, ...preparation.turnPrefixMessages] as { role: string; content?: unknown; stopReason?: string }[]) {
		if (message.role === "user") {
			const asked = oneLine(userAuthoredPromptText(textIn(message.content)));
			if (asked) turns.push({ asked, answered: "" });
		} else if (message.role === "assistant" && message.stopReason !== "error" && turns.length > 0) {
			// The last words of a turn answer it; what came before was said on the way.
			const answered = oneLine(textIn(message.content));
			if (answered) turns[turns.length - 1]!.answered = answered;
		}
	}
	const whole = charsWithinTokens(BRIEF_TOKENS);
	const before = (preparation.previousSummary ?? "").trim();
	// The summary from before says the most in the fewest words: it goes first, and may take two thirds.
	const kept = startOf(before, Math.floor((whole * 2) / 3));
	let left = whole - kept.length - BRIEF_HEADING.length - BRIEF_NOTE.length;
	const share = Math.min(ASKED_CHARS.most, Math.max(ASKED_CHARS.least, Math.floor((left * 0.85) / Math.max(1, turns.length)) - "- Asked: \n".length));
	const lines: { asked: string; answered: string; from: string }[] = [];
	for (const turn of turns.reverse()) {
		const asked = `- Asked: ${partOf(turn.asked, share)}`;
		if (asked.length + 1 > left) break;
		left -= asked.length + 1;
		lines.push({ asked, answered: "", from: turn.answered });
	}
	for (const line of lines) {
		if (!line.from) continue;
		const answered = `\n  Answered: ${startOf(line.from, ANSWERED_CHARS)}`;
		if (answered.length > left) break;
		left -= answered.length;
		line.answered = answered;
	}
	// A brief from before goes on under its own heading.
	const own = before.includes(BRIEF_HEADING) ? "" : `${BRIEF_HEADING}\n${BRIEF_NOTE}\n\n`;
	return summaryForgetting(agentId, `${kept ? `${kept}\n\n` : ""}${own}${lines.reverse().map((line) => line.asked + line.answered).join("\n")}`.trim(), branch, cwd);
}
