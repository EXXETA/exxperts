// The pause clock: when the chat's own cache has gone cold, so the room may
// shorten what the model reads with the next message without dropping a warm
// cache mid-task. A pause is measured from the end of the last chat call
// that sent this conversation's view, for as long as that call's cache lived.
// Only the chat's own calls set it: learn, consult and scheduled
// calls never do, since none reads or refreshes the chat's cache.
//
// The cache life comes from a table read beside the cache policy
// (memory-call-cache.ts), which this file only reads: nothing a provider is
// sent changes here. A chat whose cache is kept for an hour (chat-cache.ts)
// still pauses after the 5 minutes: learning and shortening don't wait longer.
//
// File: <room>/runtime/chat-calls/<conversation id>.json =
//   { "schemaVersion": 1, "endedAt": "<ISO time>", "lifeMs": <number>, "netSummaryFailedAt"?: "<ISO time>", "pauseLearnAsked"?: true, "sinceUpdate"?: true }
// netSummaryFailedAt: when a summary at the net failed, so the messages before
// the next pause don't each pay for it again; a call that starts after a pause
// begun since then drops it. lifeMs 0: no chat call yet, only that memo. pauseLearnAsked: the learn of this pause
// was asked for, so it is asked once per pause. sinceUpdate: a version that writes it answered here; without it the last
// answer is an older version's, and its chat waits for the person's next message (answered-since-update.ts).
//
// The learn as a pause begins (armPauseLearn, learnAsPauseBegins) comes
// PAUSE_LEARN_MS after the last answer on every provider, whatever its cache
// life, in a short chat too, whether a page has the room open or not. Where
// only a word or two is new since the last learn it waits for LITTLE_LEARN_MS:
// each learn reads the room's notes again, so a day of short exchanges with
// coffee in between paid for them at every cup. A smaller AI that takes the notes
// costs a tenth of a cent a time, so it never waits longer. Its timer
// is this process's; after a restart the room's next opening arms it again, and
// the quiet spell (memory-learn.ts) is the safety net behind it.

import fs from "node:fs";
import path from "node:path";
import { isDirectAnthropicProvider, writeFileAtomic } from "@exxeta/exxperts-runtime";
import { returnedPromptOf } from "./failed-prompt-step-back.js";
import { callCacheRetention, type CacheCallModel } from "./memory-call-cache.js";
import { requestLearn, unlearnedTokens } from "./memory-learn.js";
import { learnModelOf } from "./memory-learn-model.js";
import { isSmallModel } from "./memory-learn-small-model.js";
import { memoryOn } from "./memory-switch.js";
import { openPersistentAgentPiSessionManager } from "./persistent-agent-conversation-model.js";
import { readLearnedEntries } from "./room-learned-mark.js";
import { createPersistentAgentInstance, getPersistentAgentActiveTurnState } from "./persistent-agent-store.js";
import { getPersistentAgentThread } from "./persistent-agent-threads.js";
import { isSharedServer } from "./server-hooks.js";

const MINUTE = 60_000;
/** How long after the last answer the learn as a pause begins comes. */
export const PAUSE_LEARN_MS = 5 * MINUTE;
/** The same where less than LITTLE_LEARN_TOKENS is new, the chat was learned from before and the chat's own AI takes the notes: more may come soon, and one learn reads both. */
export const LITTLE_LEARN_MS = 30 * MINUTE;
/** About 450 words: two short exchanges. */
export const LITTLE_LEARN_TOKENS = 600;

/** A model as the clock reads it: the cache policy's fields, and the address the call goes to where one is set. */
export type PauseCallModel = CacheCallModel & { baseUrl?: string };

/**
 * How long a chat call's cache lives on this model unless the chat asked for an hour, by the table beside the cache policy:
 * - 5 minutes where the 5-minute mark is sent, where the life is unknown, or where nothing is cached;
 * - 30 minutes on an OpenAI key whose models keep 30 by default (those that charge for cache writes),
 *   only where the address is OpenAI's own; an overridden address gets 5;
 * - under PI_CACHE_RETENTION=long only, as the policy grants it: an hour on Anthropic's own API and
 *   Bedrock, 24 hours on OpenAI models whose cache writes are free.
 * The ChatGPT sign-in sends a cache key with no life, so it reads 5 minutes.
 */
export function chatCacheLifeMs(model: PauseCallModel): number {
	const retention = callCacheRetention("chat", model);
	if (retention === "long") {
		if (isDirectAnthropicProvider(model.provider) || model.provider === "amazon-bedrock") return 60 * MINUTE;
		if (model.provider === "openai" && model.cost.cacheWrite === 0) return 24 * 60 * MINUTE;
	}
	if (retention !== "none" && model.provider === "openai" && model.cost.cacheWrite > 0 && (model.baseUrl ?? "").includes("api.openai.com")) return 30 * MINUTE;
	return 5 * MINUTE;
}

const CONVERSATION_ID = /^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/;

function clockFile(agentId: string, conversationId: string): string {
	if (!CONVERSATION_ID.test(conversationId) || conversationId.includes("..")) throw new Error("invalid conversation id");
	return path.join(createPersistentAgentInstance(agentId).runtimeDir(), "chat-calls", `${conversationId}.json`);
}

/** `lifeMs` 0: no chat call yet, only a failed summary's memo. `netSummaryFailedAt`: when a summary at the net failed. */
type ClockRecord = { schemaVersion: 1; endedAt: string; lifeMs: number; netSummaryFailedAt?: string; pauseLearnAsked?: true; sinceUpdate?: true };

/** The record as written; null where there is none, undefined where it can't be read. */
function readClock(agentId: string, conversationId: string): ClockRecord | null | undefined {
	let text: string;
	try {
		text = fs.readFileSync(clockFile(agentId, conversationId), "utf-8");
	} catch (error) {
		return (error as NodeJS.ErrnoException)?.code === "ENOENT" ? null : undefined;
	}
	try {
		const raw = JSON.parse(text);
		if (raw?.schemaVersion !== 1 || !Number.isFinite(Date.parse(raw.endedAt)) || typeof raw.lifeMs !== "number" || !(raw.lifeMs >= 0)) return undefined;
		const failedAt = typeof raw.netSummaryFailedAt === "string" && Number.isFinite(Date.parse(raw.netSummaryFailedAt)) ? raw.netSummaryFailedAt : undefined;
		return { schemaVersion: 1, endedAt: raw.endedAt, lifeMs: raw.lifeMs, ...(failedAt ? { netSummaryFailedAt: failedAt } : {}), ...(raw.pauseLearnAsked === true ? { pauseLearnAsked: true } : {}), ...(raw.sinceUpdate === true ? { sinceUpdate: true } : {}) };
	} catch {
		return undefined;
	}
}

function writeClock(agentId: string, conversationId: string, record: ClockRecord): void {
	const file = clockFile(agentId, conversationId);
	fs.mkdirSync(path.dirname(file), { recursive: true });
	writeFileAtomic(file, `${JSON.stringify(record)}\n`);
}

/**
 * Called as each chat call that sends this conversation's view ends, never for any other kind of call. A
 * failed summary's memo goes with the first pause that begins after the failure: a pause that began before it (a
 * summary that failed at the first message after a pause) leaves it for that message's own call. `began`: when the call
 * started, which tells what pause it came after, however long it took. Written to a
 * temporary file renamed over the old one.
 */
export function recordChatCall(agentId: string, conversationId: string, model: PauseCallModel, at: Date = new Date(), began: Date = at): void {
	const before = readClock(agentId, conversationId);
	const pauseBegan = before ? Date.parse(before.endedAt) + before.lifeMs : 0;
	const failedAt = before?.netSummaryFailedAt;
	const keep = !!failedAt && (began.getTime() < pauseBegan || pauseBegan <= Date.parse(failedAt));
	writeClock(agentId, conversationId, { schemaVersion: 1, endedAt: at.toISOString(), lifeMs: chatCacheLifeMs(model), sinceUpdate: true, ...(keep ? { netSummaryFailedAt: failedAt } : {}) });
}

/**
 * A summary at the net failed: the messages before the next pause send without trying it again. Where no chat call
 * was recorded yet, the memo alone, with no cache life and no pause learn to ask. Nothing where the record can't be read.
 */
export function noteNetSummaryFailed(agentId: string, conversationId: string, at: Date = new Date()): void {
	const clock = readClock(agentId, conversationId);
	if (clock === undefined) return;
	const failedAt = at.toISOString();
	writeClock(agentId, conversationId, clock ? { ...clock, netSummaryFailedAt: failedAt } : { schemaVersion: 1, endedAt: failedAt, lifeMs: 0, sinceUpdate: true, netSummaryFailedAt: failedAt, pauseLearnAsked: true });
}

/** Whether a summary at the net that failed since the last pause holds back the next try. */
export function netSummaryHeld(agentId: string, conversationId: string, now: number = Date.now()): boolean {
	return !!readClock(agentId, conversationId)?.netSummaryFailedAt && !chatAtPause(agentId, conversationId, now);
}

/** How long after the last answer this pause's learn comes. A chat never learned from doesn't wait longer: a new room's first notes are what shows that it learns. */
function pauseLearnWait(agentId: string, conversationId: string): number {
	return unlearnedTokens(agentId, conversationId) < LITTLE_LEARN_TOKENS && learnedBefore(agentId, conversationId) && !learnsCheaply(agentId, conversationId) ? LITTLE_LEARN_MS : PAUSE_LEARN_MS;
}

function learnsCheaply(agentId: string, conversationId: string): boolean {
	const { lock } = learnModelOf(agentId, conversationId);
	return lock !== null && isSmallModel(lock);
}

function learnedBefore(agentId: string, conversationId: string): boolean {
	try {
		const runtime = getPersistentAgentThread(agentId, conversationId)?.runtime;
		return runtime?.kind === "pi-session-jsonl" && readLearnedEntries(path.join(createPersistentAgentInstance(agentId).rootDir, runtime.sessionFileRelPath)).size > 0;
	} catch {
		return false;
	}
}

/** When this pause's learn comes, in the past where it is overdue; null where none is asked for: nothing new, already asked, an answer that runs, Memory off, a shared server. */
export function pauseLearnAt(agentId: string, conversationId: string): number | null {
	if (isSharedServer() || !memoryOn(agentId)) return null;
	const clock = readClock(agentId, conversationId);
	if (!clock || clock.pauseLearnAsked || !clock.sinceUpdate || getPersistentAgentActiveTurnState(agentId, conversationId).state !== "idle") return null;
	if (!endsWithAnswer(agentId, conversationId) || unlearnedTokens(agentId, conversationId) <= 0) return null;
	return Date.parse(clock.endedAt) + pauseLearnWait(agentId, conversationId);
}

/** True once per pause, from `wait` after the last answer: its learn is asked for then, and never again for it. */
export function takePauseLearn(agentId: string, conversationId: string, now: number = Date.now(), wait: number = PAUSE_LEARN_MS): boolean {
	const clock = readClock(agentId, conversationId);
	if (!clock || clock.pauseLearnAsked || now < Date.parse(clock.endedAt) + wait) return false;
	writeClock(agentId, conversationId, { ...clock, pauseLearnAsked: true });
	return true;
}

/**
 * When the pause begins: the last chat call's end plus its cache life. Null when no chat call was ever
 * recorded (nothing is cached, so it is a pause already); undefined when the record is there and can't be
 * read, which never counts as a pause, so an unreadable clock never shortens a chat mid-task.
 */
export function pauseBeginsAt(agentId: string, conversationId: string): number | null | undefined {
	const clock = readClock(agentId, conversationId);
	return clock ? Date.parse(clock.endedAt) + clock.lifeMs : clock;
}

/** Whether the chat is at a pause now: the `atPause` input of shorteningDue. */
export function chatAtPause(agentId: string, conversationId: string, now: number = Date.now()): boolean {
	const begins = pauseBeginsAt(agentId, conversationId);
	return begins === null || (begins !== undefined && now >= begins);
}

/** Whether the conversation's newest turn ended with an answer: one left without (a failed attempt, a message offered back to the box) is never learned. */
function endsWithAnswer(agentId: string, conversationId: string): boolean {
	const thread = getPersistentAgentThread(agentId, conversationId);
	if (!thread || thread.state === "closed" || thread.runtime.kind !== "pi-session-jsonl") return false;
	const sessionManager = openPersistentAgentPiSessionManager(agentId, thread.runtime, process.cwd());
	const last = sessionManager.buildSessionContext().messages.at(-1) as { role?: string; stopReason?: string } | undefined;
	return last?.role === "assistant" && last.stopReason !== "error" && !returnedPromptOf({ sessionManager } as Parameters<typeof returnedPromptOf>[0]);
}

/**
 * PAUSE_LEARN_MS after the last answer (LITTLE_LEARN_MS where little is new): one learn, where Memory is on, no answer runs and something is not yet learned,
 * asked once per pause. "later" where that time has not come, also because a newer answer moved it on.
 */
export function learnAsPauseBegins(agentId: string, conversationId: string, now: number = Date.now()): "asked" | "later" | "none" {
	if (isSharedServer() || !memoryOn(agentId)) return "none";
	const clock = readClock(agentId, conversationId);
	if (!clock || clock.pauseLearnAsked || !clock.sinceUpdate) return "none";
	if (now < Date.parse(clock.endedAt) + PAUSE_LEARN_MS) return "later";
	// An answer that runs sets the timer again as it ends.
	if (getPersistentAgentActiveTurnState(agentId, conversationId).state !== "idle") return "none";
	if (!endsWithAnswer(agentId, conversationId) || unlearnedTokens(agentId, conversationId) <= 0) return "none";
	const wait = pauseLearnWait(agentId, conversationId);
	if (now < Date.parse(clock.endedAt) + wait) return "later";
	if (!takePauseLearn(agentId, conversationId, now, wait)) return "none";
	// A pause that waits for another learn learns nothing once an answer has begun or ended meanwhile: the next pause does.
	const endedAt = clock.endedAt;
	const stillDue = () => readClock(agentId, conversationId)?.endedAt === endedAt && getPersistentAgentActiveTurnState(agentId, conversationId).state === "idle" && endsWithAnswer(agentId, conversationId);
	requestLearn(agentId, conversationId, "pause", { stillDue });
	return "asked";
}

/** Each conversation's wait for its pause: this process's, whatever pages come and go. */
const pauseTimers = new Map<string, NodeJS.Timeout>();

/** Asks for the conversation's learn once its pause has begun, at once when overdue. Called as an answer ends and as a page opens the room. */
export function armPauseLearn(agentId: string, conversationId: string): void {
	armFor(agentId, conversationId, PAUSE_LEARN_MS);
}

function armFor(agentId: string, conversationId: string, wait: number): void {
	if (isSharedServer()) return;
	const key = `${agentId}\u0000${conversationId}`;
	clearTimeout(pauseTimers.get(key));
	pauseTimers.delete(key);
	const clock = readClock(agentId, conversationId);
	if (!clock || clock.pauseLearnAsked || !clock.sinceUpdate) return;
	const timer = setTimeout(() => {
		pauseTimers.delete(key);
		try {
			if (learnAsPauseBegins(agentId, conversationId) !== "later") return;
			// Later than the first look only where little is new, or where a newer answer moved the pause on.
			const ended = readClock(agentId, conversationId)?.endedAt;
			armFor(agentId, conversationId, ended !== undefined && Date.now() >= Date.parse(ended) + PAUSE_LEARN_MS ? LITTLE_LEARN_MS : PAUSE_LEARN_MS);
		} catch (error) {
			console.warn(`[memory-pause] the learn as a pause begins could not be asked for: ${(error as Error)?.name ?? typeof error}`);
		}
	}, Math.max(0, Date.parse(clock.endedAt) + wait - Date.now()) + 50);
	timer.unref?.();
	pauseTimers.set(key, timer);
}
