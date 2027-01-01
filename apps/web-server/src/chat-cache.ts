// What the chat's own prompt cache is worth, read from the chat's past calls on
// the model now answering: their start times and what the provider counted. So
// a restart, a reconnect or another page decides the same. The one thing those
// calls don't show is stored beside them (SentStart): what the last request
// began with, and when a change of it had old results swapped.
//
// Two things are decided here:
// - whether a call's cache lives its usual few minutes or an hour. An hour's
//   writes cost more, so a chat begins one only when its cache is cold and its
//   calls so far would have cost less that way: a person who comes back within
//   the hour, not one who asks once a day;
// - up to which message old tool results are swapped for a short note
//   (pi-package/extensions/tool-result-aging): when the cache is cold, or the
//   request begins another way than the last one, when the next call writes the
//   whole chat again anyway.
// The hour is paid before it saves anything, so it goes on only while what the
// chat has spent above the usual cache and results swapped as they age stays
// under HOUR_CAP. It keeps the worst days down, and is no limit: what the
// chat's own calls don't show, such as an answer an edit took off the branch,
// isn't counted. In a warm cache old results are held whole until reading them
// has cost as much as swapping them would.
// Sizes are estimated, and counted in the provider's tokens as the chat's own
// calls show them.
//
// The pause clock (memory-pause.ts) is another one: a pause begins after a few
// minutes however long the cache lives.

import { createHash } from "node:crypto";
import path from "node:path";
import { calculateCost, estimateTokens as estimateMessageTokens, type ExtensionAPI, type ExtensionContext } from "@exxeta/exxperts-runtime";
import { ageToolResults, agingBoundaryTurn, charsSavedByAging } from "../../../pi-package/extensions/tool-result-aging/index.js";
import { readSentStart, type SentStart, sentStartFile, writeSentStart } from "./chat-start-store.js";
import { callCacheRetention, keepsCacheAnHour } from "./memory-call-cache.js";
import { SCHEDULED_PROMPT_MARK } from "./memory-off-marks.js";
import { chatCacheLifeMs } from "./memory-pause.js";
import { sessionPathOf } from "./room-segment-close.js";
import { ownClosedSegmentFiles, readClosedSegment } from "./room-segments.js";
import { estimateTokensFromChars, modelTokenFactor } from "./token-estimate.js";

const HOUR = 60 * 60_000;

/** How far above the usual cache a chat's spending may go for the hour, in dollars at the model's published price. 0: only from what it has saved. */
export const HOUR_CAP = 0.2;

/** A model as this file reads it: the catalogue's entry, its prices and its address. */
export interface ChatCacheModel {
	provider: string;
	id: string;
	baseUrl?: string;
	compat?: unknown;
	cost: { input: number; output: number; cacheRead: number; cacheWrite: number };
}

/** What a provider counted of a prompt. */
interface Prompt {
	input: number;
	cacheRead: number;
	cacheWrite: number;
	/** The part of cacheWrite kept for an hour. */
	cacheWrite1h: number;
}

/** One call of the chat: when it started, and its prompt. */
export interface ChatCall extends Prompt {
	at: number;
}

/** The chat's cache on one model, as its past calls left it. */
export interface ChatCache {
	/** The chat's calls on this model, oldest first. */
	calls: ChatCall[];
	/** When old results were last swapped as they age: the last call that found no cache, or the last one that swapped those it held. */
	agedAt: number;
	/** The tokens at the start of the last call's prompt that the provider keeps an hour from `hourKeptAt`: all of it after a call marked for the hour. */
	hourKept: number;
	hourKeptAt: number;
	/** What the calls cost more than they would have with the usual cache and results swapped as they age, at most; below 0 where they saved. */
	owed: number;
	/** The tokens the next call adds to the last one's prompt, estimated. */
	fresh: number;
	/** The tokens of the old results the next call would hold whole past their swap, estimated. */
	held: number;
	/** The tokens from the oldest of them to the end, estimated: what swapping them later writes again. */
	swapWrite: number;
	/** The tokens the usual cache writes again on the next call, from the first result that becomes a note there, estimated. */
	rewrite: number;
	/**
	 * Where the chat has results that will become notes: what it grew by since its cache was last found cold, which
	 * holding them through as long a stretch again would write later.
	 */
	holdGrowth: number;
	/** The tokens the calls have read of old results held whole since they were last swapped, estimated. */
	heldRead: number;
}

/** What the decisions keep in hand below HOUR_CAP for what the estimates miss, in dollars. */
const IN_HAND = 0.01;

/** How far a chat's prompt grows, in estimated tokens, before its own calls set how many the provider counts per one. */
const SCALE_FROM_TOKENS = 1_000;

type AgedResult = { turn: number; chars: number; from: number };

/** The results old enough to be notes by now that are still whole when they were last swapped at `agedAt`, oldest first. */
function heldWhole(asked: readonly number[], results: readonly AgedResult[], agedAt: number): AgedResult[] {
	const swapped = agingBoundaryTurn(asked.filter((time) => !(time > agedAt)).length);
	const due = agingBoundaryTurn(asked.length);
	return results.filter((each) => each.turn > swapped && each.turn <= due);
}

type PathEntry = { type: string; id?: string; customType?: string; firstKeptEntryId?: string; message?: unknown };
type ChatMessage = Parameters<typeof estimateMessageTokens>[0];

const tokensOf = (prompt: Prompt): number => prompt.input + prompt.cacheRead + prompt.cacheWrite;

// At the price of a request under any long-prompt size, as these decisions were made before a model could have one:
// a price by size would change what a long chat asks for. Most prices here are parts of a request, not whole ones.
function price(model: ChatCacheModel, prompt: Prompt): number {
	const { input, output, cacheRead, cacheWrite } = model.cost;
	return calculateCost({ cost: { input, output, cacheRead, cacheWrite } }, { ...prompt, output: 0, totalTokens: tokensOf(prompt), cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }).total;
}

const written = (cacheWrite: number, hour = false): Prompt => ({ input: 0, cacheRead: 0, cacheWrite, cacheWrite1h: hour ? cacheWrite : 0 });

const read = (cacheRead: number): Prompt => ({ input: 0, cacheRead, cacheWrite: 0, cacheWrite1h: 0 });

/** What writing `tokens` again costs more than reading them. */
const rewriteCost = (model: ChatCacheModel, tokens: number): number => price(model, written(tokens)) - price(model, read(tokens));

type Holding = CacheKept & Pick<ChatCache, "held" | "swapWrite" | "rewrite">;

/**
 * The most a chat that owes `owed` can owe once a call at `at` has sent the old results it holds whole, and a later call
 * has swapped them: their read, or their write where the request's start changed (`startChanged`); less the rewrite
 * the usual cache makes at this call as results become notes, which holding them spares; and that later call's write of
 * all after the first of them, which the usual cache would have read.
 */
function owedHolding(cache: Holding, model: ChatCacheModel, owed: number, at: number, startChanged: boolean): number {
	const last = cache.calls.at(-1);
	const spares = !startChanged && last !== undefined && at - last.at < chatCacheLifeMs(model);
	const sent = startChanged ? price(model, written(cache.held)) : price(model, read(cache.held));
	return owedAt(cache, cache.held, model, owed, at, startChanged) + sent - (spares ? rewriteCost(model, cache.rewrite) : 0) + rewriteCost(model, cache.swapWrite - cache.held);
}

/**
 * Whether the next call swaps the old results the chat holds in a warm cache. At the next pause that costs nothing, so
 * not before reading them has cost as much as writing the chat again from the first of them would: whenever the pause
 * comes, holding them then costs at most twice what the better of the two would have.
 */
function swapsHeld(cache: Pick<ChatCache, "held" | "swapWrite" | "heldRead">, model: ChatCacheModel): boolean {
	const again = cache.swapWrite - cache.held;
	// A model that writes its cache for nothing bills what it has to read anew as input.
	const sentAgain = Math.max(rewriteCost(model, again), price(model, { input: again, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0 }) - price(model, read(again)));
	return cache.held > 0 && price(model, read(cache.heldRead)) >= sentAgain;
}

/**
 * Whether sparing a warm cache pays for sending old tool results longer: only where a cached read is a small part of the
 * input price. A model that names no price for it has its results swapped as they age.
 */
function sparesWarmCache(model: ChatCacheModel): boolean {
	return model.cost.cacheRead > 0 && model.cost.cacheRead <= model.cost.input / 8;
}

/**
 * What a chat that owes `owed` will owe once a call at `at` has read its cache, where the usual cache would have gone
 * cold since the last call: less by the write of the last prompt the usual one would have had, without the `held` old
 * results it holds whole, which the call reads instead. Else `owed`, as where the request's start changed
 * (`startChanged`): the call reads nothing then.
 */
function owedAt(cache: CacheKept, held: number, model: ChatCacheModel, owed: number, at: number, startChanged: boolean): number {
	const last = cache.calls.at(-1);
	const reads = readAt(cache, model, at);
	if (startChanged || !last || reads === 0 || at - last.at < chatCacheLifeMs(model)) return owed;
	// It reads what is kept and writes the rest; the usual cache writes all of it but those results.
	return owed + price(model, read(reads)) + price(model, written(held)) - price(model, written(reads));
}

type CacheKept = Pick<ChatCache, "calls" | "hourKept" | "hourKeptAt">;

/** Whether part of the chat is still kept for the hour at `at`. */
const inHour = (cache: CacheKept, at: number): boolean => cache.hourKept > 0 && at - cache.hourKeptAt < HOUR;

/** The tokens of the last call's prompt a call at `at` reads from the cache: all within the usual life, the part kept an hour within that hour, else none. */
function readAt(cache: CacheKept, model: ChatCacheModel, at: number): number {
	const last = cache.calls.at(-1);
	if (!last) return 0;
	if (at - last.at < chatCacheLifeMs(model)) return last.cacheRead + last.cacheWrite;
	return inHour(cache, at) ? cache.hourKept : 0;
}

/**
 * The chat's cache on this model, from its session's path. A scheduled run sends other tools, so it neither reads nor
 * warms the chat's cache. `swappedAt`: when a request that began another way last had old results swapped (SentStart).
 */
export function readChatCache(branch: readonly PathEntry[], model: ChatCacheModel, swappedAt?: number): ChatCache {
	const cache: ChatCache = { calls: [], agedAt: 0, hourKept: 0, hourKeptAt: 0, owed: 0, fresh: 0, held: 0, swapWrite: 0, rewrite: 0, holdGrowth: 0, heldRead: 0 };
	// Sizes below are estimated, then counted in the provider's tokens by `scale`: the model's factor until the chat's
	// own calls show how its prompt grows against the estimate, from its first call since the last shortening.
	let scale = modelTokenFactor({ provider: model.provider, model: model.id });
	let anchor: { tokens: number; estimate: number } | undefined;
	const estimateOf = (list: readonly AgedResult[]) => estimateTokensFromChars(list.reduce((sum, each) => sum + each.chars, 0));
	// What a call sent at `end` would hold whole of the results old enough to be notes, and of those that become so at
	// that call, after which the usual cache writes all again.
	const holding = (end: number) => {
		const kept = sparesWarmCache(model) ? heldWhole(asked, results, cache.agedAt) : [];
		const newly = kept.filter((each) => each.turn > due);
		const held = estimateOf(kept);
		return { newly, held: held * scale, swapWrite: kept[0] ? (end - kept[0].from) * scale : 0, rewrite: newly[0] ? Math.max(0, end - newly[0].from - held) * scale : 0 };
	};
	// What the model is sent since the last shortening: when each message was asked, the results that age, by their turn
	// and the tokens before them, and the tokens of it all.
	let asked: number[] = [];
	let results: AgedResult[] = [];
	let sent = 0;
	const see = (message: { role?: string; timestamp?: number }): number => {
		if (message.role === "user") asked.push(Number(message.timestamp));
		const chars = charsSavedByAging(message);
		if (chars > 0) results.push({ turn: asked.length, chars, from: sent });
		const tokens = estimateMessageTokens(message as ChatMessage);
		sent += tokens;
		return tokens;
	};
	// The turn up to which results were notes for the usual cache at the chat's last call.
	let due = 0;
	let marked = false;
	let inRun = false;
	// The prompt of the last call that found no cache.
	let coldTokens = 0;
	branch.forEach((entry, at) => {
		if (entry.type === "custom" && entry.customType === SCHEDULED_PROMPT_MARK) marked = true;
		if (entry.type === "compaction") {
			const kept = branch.findIndex((each) => each.id === entry.firstKeptEntryId);
			asked = [];
			results = [];
			sent = 0;
			due = 0;
			anchor = undefined;
			cache.heldRead = 0;
			if (kept >= 0) for (const each of branch.slice(kept, at)) if (each.type === "message") see(each.message as object);
			const last = cache.calls.at(-1);
			if (last) cache.fresh += tokensOf(last) / scale;
		}
		if (entry.type !== "message") return;
		const message = entry.message as { role?: string; provider?: string; model?: string; timestamp?: number; usage?: Partial<Prompt> };
		const tokens = see(message);
		if (message.role === "user") {
			inRun = marked;
			marked = false;
		}
		const { input = 0, cacheRead = 0, cacheWrite = 0, cacheWrite1h = 0 } = message.usage ?? {};
		const call = { at: Number(message.timestamp), input, cacheRead, cacheWrite, cacheWrite1h };
		if (message.role === "assistant" && !inRun && message.provider === model.provider && message.model === model.id && Number.isFinite(call.at) && tokensOf(call) > 0) {
			const before = cache.calls.at(-1);
			const cold = readAt(cache, model, call.at) === 0;
			if (cold) cache.agedAt = call.at;
			// The request's start is not known here, so it is taken as unchanged: a call that saw it change swapped as often or
			// more, and counting it as holding only counts more owed.
			const { newly, ...hold } = holding(sent - tokens);
			const startSwapped = swappedAt !== undefined && call.at >= swappedAt && !(before && before.at >= swappedAt);
			const swappedHeld = !cold && (startSwapped || swapsHeld({ ...hold, heldRead: cache.heldRead }, model));
			if (swappedHeld) cache.agedAt = call.at;
			const old = swappedHeld ? 0 : hold.held;
			// Those that became notes at this call: the usual cache would have swapped them here and written all after the
			// first of them again.
			const rewrite = swappedHeld && newly[0] ? Math.max(0, sent - tokens - newly[0].from - estimateOf(newly)) * scale : hold.rewrite;
			// After a pause the usual cache would have been written again. Where this call swapped what it held, it would
			// have been read but for what is new and that rewrite. Else it would have been read, less those results, and
			// written less them where they went again, or sent less them where the provider missed its cache and billed
			// them as input.
			const spared = !cold && before !== undefined && call.at - before.at >= chatCacheLifeMs(model);
			const usualRead = Math.max(0, cacheRead - old);
			const writtenOld = Math.max(0, old - cacheRead);
			const usualInput = Math.max(0, input - Math.max(0, writtenOld - cacheWrite));
			const newer = Math.min(cacheWrite, cache.fresh * scale + rewrite);
			const usual = spared
				? { input: usualInput, cacheRead: 0, cacheWrite: Math.max(0, cacheRead + cacheWrite - old), cacheWrite1h: 0 }
				: swappedHeld
					? { input, cacheRead: cacheRead + cacheWrite - newer, cacheWrite: newer, cacheWrite1h: 0 }
					: { input: usualInput, cacheRead: usualRead - Math.min(usualRead, rewrite), cacheWrite: Math.max(0, cacheWrite - writtenOld) + Math.min(usualRead, rewrite), cacheWrite1h: 0 };
			due = agingBoundaryTurn(asked.length);
			cache.owed += price(model, call) - price(model, usual);
			cache.calls.push(call);
			if (cold) coldTokens = tokensOf(call);
			cache.heldRead = cold || swappedHeld ? 0 : cache.heldRead + old;
			// A call marked for the hour keeps all it sent an hour. One that is not keeps the part kept before only where it
			// read just that part, which begins its hour again; one that read less went another way from it.
			if (cacheWrite1h > 0) Object.assign(cache, { hourKept: cacheRead + cacheWrite, hourKeptAt: call.at });
			else if (cacheRead < cache.hourKept || !(call.at - cache.hourKeptAt < HOUR)) cache.hourKept = 0;
			else if (cacheRead === cache.hourKept) cache.hourKeptAt = call.at;
			// What this call sent, estimated: the messages, the results it sent as notes left out.
			const notes = sparesWarmCache(model) ? agingBoundaryTurn(asked.filter((time) => !(time > cache.agedAt)).length) : due;
			const estimate = sent - tokens - estimateOf(results.filter((each) => each.turn <= notes));
			if (!anchor) anchor = { tokens: tokensOf(call), estimate };
			else if (estimate - anchor.estimate >= SCALE_FROM_TOKENS) scale = Math.min(3, Math.max(0.5, (tokensOf(call) - anchor.tokens) / (estimate - anchor.estimate)));
			cache.fresh = 0;
		}
		cache.fresh += tokens;
	});
	const { held, swapWrite, rewrite } = holding(sent);
	const last = cache.calls.at(-1);
	const ageing = results.some((each) => each.turn > agingBoundaryTurn(asked.length));
	return Object.assign(cache, { fresh: cache.fresh * scale, held, swapWrite, rewrite, holdGrowth: last && ageing && sparesWarmCache(model) ? Math.max(0, tokensOf(last) - coldTokens) : 0 });
}

/** What the prompts of these calls would have cost, had each cache lived `life` at that life's write price. */
function promptCost(calls: readonly ChatCall[], model: ChatCacheModel, life: number): number {
	let cost = 0;
	calls.forEach((call, n) => {
		const before = calls[n - 1];
		const cacheRead = before && call.at - before.at < life ? Math.min(tokensOf(call), tokensOf(before)) : 0;
		const cacheWrite = tokensOf(call) - cacheRead;
		cost += price(model, { input: 0, cacheRead, cacheWrite, cacheWrite1h: life === HOUR ? cacheWrite : 0 });
	});
	return cost;
}

/**
 * Whether the chat's next call asks for an hour: a cold cache where the calls so far, the pause that just ended
 * included, would have cost less that way, and one with a part still kept for the hour. Its extra price goes on only
 * while it fits under HOUR_CAP, with IN_HAND kept, beside what the chat owes, on other models too (`owedElsewhere`),
 * and what holding old results may still cost; a call that swaps what it held asks for the usual cache. Where the
 * request's start is not the last one's (`startChanged`: other tools, or not known since a bind), the whole chat is
 * written again, so all of it counts.
 */
export function asksForHour(cache: ChatCache, model: ChatCacheModel, now: number, owedElsewhere = 0, startChanged = false): boolean {
	const last = cache.calls.at(-1);
	if (callCacheRetention("chat", model) !== "short" || !last || !keepsCacheAnHour(model)) return false;
	const reads = readAt(cache, model, now);
	const cold = reads === 0;
	const withThisPause = [...cache.calls, { ...last, at: now }];
	if (cold ? promptCost(withThisPause, model, HOUR) >= promptCost(withThisPause, model, chatCacheLifeMs(model)) : !inHour(cache, now)) return false;
	const owed = cache.owed + owedElsewhere;
	if (!cold && swapsHeld(cache, model)) return false;
	// A cold cache begun for the hour leaves room to hold the results that become notes before the next pause: swapping
	// them breaks it from the first of them.
	const after = cold ? owed + rewriteCost(model, cache.holdGrowth) : cache.held > 0 ? owedHolding(cache, model, owed, now, startChanged) : owedAt(cache, 0, model, owed, now, startChanged);
	const cacheWrite = cache.fresh + (startChanged ? tokensOf(last) : tokensOf(last) - reads);
	return after + price(model, written(cacheWrite, true)) - price(model, written(cacheWrite)) <= HOUR_CAP - IN_HAND;
}

/**
 * When the old tool results sent now were last swapped as they age: now, where the next call writes the whole chat again
 * anyway, since its cache is cold or its request is known to begin another way than the last one (`startChanged`), or
 * where holding them on no longer pays (swapsHeld). Else as they were.
 */
export function resultsAgedAsOf(cache: ChatCache, model: ChatCacheModel, now: number, startChanged = false): number | undefined {
	if (!sparesWarmCache(model)) return undefined;
	return readAt(cache, model, now) === 0 || startChanged || swapsHeld(cache, model) ? now : cache.agedAt;
}

type FindModel = (provider: string, id: string) => ChatCacheModel | undefined;

/** What the calls on `branch` owe on the models that answered there but `except`. One the catalogue no longer has counts for nothing. */
function owedOnModels(branch: readonly PathEntry[], find: FindModel, except?: ChatCacheModel): number {
	const others = new Map<string, ChatCacheModel>();
	for (const entry of branch) {
		const { role, provider, model: id } = (entry.type === "message" ? entry.message : {}) as { role?: string; provider?: string; model?: string };
		if (role !== "assistant" || !provider || !id || (provider === except?.provider && id === except?.id)) continue;
		const other = find(provider, id);
		if (other) others.set(`${provider}/${id}`, other);
	}
	return [...others.values()].reduce((sum, other) => sum + readChatCache(branch, other).owed, 0);
}

/**
 * What the chat owes in the parts of it set aside so far (room-segments.ts), on every model. Each call counts once: its
 * answer's copy in a later part reads no usage. Each part is read from its own calls, so one that read a cache kept from
 * the part before counts as one that found none, which counts more owed. A part that can't be read owes all there is:
 * the chat then asks for what it asks today.
 */
function owedInClosedParts(roomDir: string, conversationId: string, find: FindModel): number {
	return ownClosedSegmentFiles(roomDir, conversationId).reduce((sum, file) => {
		const part = readClosedSegment(file);
		try {
			return part ? sum + owedOnModels(sessionPathOf(path.join(roomDir, part.session.sessionFileRelPath)), find) : Infinity;
		} catch {
			return Infinity;
		}
	}, 0);
}

/** An Anthropic request with every cache mark asking for an hour. */
function keptAnHour(payload: any): unknown {
	const mark = (part: any) => (part?.cache_control ? { ...part, cache_control: { ...part.cache_control, ttl: "1h" } } : part);
	const all = (parts: unknown) => (Array.isArray(parts) ? parts.map(mark) : parts);
	return {
		...payload,
		...(payload.tools ? { tools: all(payload.tools) } : {}),
		...(payload.system ? { system: all(payload.system) } : {}),
		messages: payload.messages.map((message: any) => ({ ...message, content: all(message.content) })),
	};
}

/**
 * The chat's extension: asks for the hour call by call, and swaps old tool results when the cache is cold. A schedule's
 * run answered through the chat's session (`inRun`) sends other tools, so it has no part in the chat's cache: it asks
 * for what every scheduled run does, and its results are swapped as they age. A room whose Memory the person switched
 * off (`memoryOff`) asks for what it asks today and swaps its results as they age; its requests' start still counts,
 * so the chat's next request after the switch goes back on knows the whole chat is written again. What the chat owes
 * counts the parts of it set aside (`chat`) too.
 */
export function chatCacheExtension(inRun: () => boolean, memoryOff: () => boolean, chat: { roomDir: string; conversationId: string }) {
	return (pi: ExtensionAPI) => {
		// What the chat's last answered request began with. A request that fails wrote nothing, so its start counts only
		// once an answer reports what the provider counted.
		const file = sentStartFile(chat.roomDir, chat.conversationId);
		let sent = readSentStart(file);
		let asked: SentStart | undefined;
		// When the request under way swapped old results because it begins another way.
		let swapped: number | undefined;
		// Not the effort, though a change of it breaks the cache of the messages too: back at the one before, that cache may
		// still stand, and old results swapped meanwhile would miss it.
		const startOf = (ctx: ExtensionContext) => {
			const active = new Set(pi.getActiveTools());
			const tools = pi.getAllTools().filter(({ name }) => active.has(name)).map(({ name, description, parameters }) => [name, description, parameters]);
			return createHash("sha256").update(JSON.stringify([ctx.getSystemPrompt(), tools])).digest("hex");
		};
		// Read once: a part is set aside only between turns, and the session is bound again to go on after it.
		let owedSetAside: number | undefined;
		const owedElsewhere = (ctx: ExtensionContext, model: ChatCacheModel) => {
			const find: FindModel = (provider, id) => ctx.modelRegistry.find(provider, id);
			owedSetAside ??= owedInClosedParts(chat.roomDir, chat.conversationId, find);
			return owedSetAside + owedOnModels(ctx.sessionManager.getBranch(), find, model);
		};
		pi.on("context", (event, ctx) => {
			const model = ctx.model;
			let asOf: number | undefined;
			let swappedAt: number | undefined;
			if (!inRun() && !memoryOff() && model) {
				const now = Date.now();
				const cache = readChatCache(ctx.sessionManager.getBranch(), model, sent?.swappedAt);
				const startChanged = sent !== undefined && startOf(ctx) !== sent.start;
				asOf = resultsAgedAsOf(cache, model, now, startChanged);
				if (startChanged) swappedAt = now;
			}
			swapped = swappedAt;
			const aged = ageToolResults(event.messages, asOf);
			return aged.stats.agedCount === 0 ? undefined : { messages: aged.messages };
		});
		pi.on("before_provider_request", (event, ctx) => {
			const model = ctx.model;
			if (inRun()) return undefined;
			const start = startOf(ctx);
			const startChanged = start !== sent?.start;
			const swappedAt = swapped ?? sent?.swappedAt;
			asked = { start, ...(swappedAt === undefined ? {} : { swappedAt }) };
			if (memoryOff() || !model || !keepsCacheAnHour(model)) return undefined;
			return asksForHour(readChatCache(ctx.sessionManager.getBranch(), model, sent?.swappedAt), model, Date.now(), owedElsewhere(ctx, model), startChanged) ? keptAnHour(event.payload) : undefined;
		});
		pi.on("message_end", (event) => {
			const { role, usage } = event.message as { role?: string; usage?: Partial<Prompt> };
			if (inRun() || role !== "assistant" || asked === undefined || !usage || tokensOf({ input: 0, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, ...usage }) === 0) return;
			if (asked.start !== sent?.start || asked.swappedAt !== sent.swappedAt) writeSentStart(file, asked);
			sent = asked;
			asked = undefined;
		});
	};
}
