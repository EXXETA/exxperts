/**
 * The most one job may use: money where its AI is paid per use and has a price, else minutes at work. A plan has no bill,
 * so its jobs never speak of dollars.
 *
 * The limit ends the research, never the report. Before each call to the AI the job asks whether that call still leaves
 * enough for a last one that writes down what was found (`hold`); once it doesn't, its work ends there and the last call
 * is made, held to what is left: its length is capped, and what it reads is cut where even that would be too much. So a
 * job doesn't pass its limit, but for searches an AI's company makes inside an answer, which nobody can count beforehand;
 * for those the dearest answer so far is kept back too. Where no report comes out of it, the app hands over the job's own
 * notes and pages (`handOverWithout`).
 *
 * A long job's conversation may be shortened midway, and the summary is a call of its own (summary-writers.ts): it is made
 * only where the report can still be paid after it (`mayShorten`), else the research ends there too.
 *
 * Counted with the job (`cost`, `worked`), so a restart, a question or a second turn starts nothing from zero. Time counts
 * only while the job works: not in the queue, not while a card waits for the person, not while the computer sleeps.
 */
import { type Api, type Context, type Model, type SimpleStreamOptions } from "@exxeta/exxperts-ai";
import type { AgentSession } from "@exxeta/exxperts-runtime";
import { getWebChatModelRegistry } from "../ai-models.js";
import type { CallUsage } from "../call-usage.js";
import type { PersistentAgentModelLock } from "../persistent-agents.js";
import { paidPerUse } from "../spending-limit.js";
import { notAsked } from "../spending-limit-steps.js";
import { priceOnFile, priceRow, type UsagePrice } from "../usage-prices.js";
import { isMoney, JOB_LIMIT_DOLLARS, type JobLimit, limitsLike } from "./job-plan-words.js";
import { listRoomJobs, type RoomJob } from "./jobs-store.js";

/** The code of a call that wasn't made because the job is at its limit. */
export const JOB_LIMIT_CODE = "job_limit";
const JOB_LIMIT_WORDS = "This job is at its limit.";

export const WRITE_NOW = "You are at the limit the person set for this job, so the research ends here. Write the result now from what you have: answer each question as far as you can, with your sources, and say at the end which ones are still open. Use no tools, none of them works any more.";

/** What a call may be asked to write at least, and what is kept back for the report. */
const LEAST_OUT = 2_000, REPORT_OUT = 5_000;
/** What one step may bring in before the report is written. */
const STEP_IN = 12_000;
/** How much thinking may come on top of a call's cap (simple-options.ts in the AI package). */
const THINKING: Record<string, number> = { minimal: 1_024, low: 2_048, medium: 8_192, high: 16_384, xhigh: 16_384, max: 16_384 };
/** A provider keeps what it read for five minutes at least; a little less, so that we never count on what is gone. */
const CACHE_HOLDS_MS = 4 * 60_000;
/** On purpose too many: what a prompt really holds is known from the last call, and only what came since is counted so. */
const CHARS_PER_TOKEN = 3;
const RESULT_CUTS = [20_000, 8_000, 3_000, 1_000, 300] as const;

/** Prices are looked up as the page asks, so not anew at each look. */
const PRICE_HOLDS_MS = 10_000;
const looked = new Map<string, { at: number; model: Model<Api> | undefined }>();
/** The job's AI as it is known now. */
export function modelOf({ provider, model }: Pick<PersistentAgentModelLock, "provider" | "model">): Model<Api> | undefined {
	const key = `${provider}/${model}`, before = looked.get(key);
	if (before && Date.now() - before.at < PRICE_HOLDS_MS) return before.model;
	let found: Model<Api> | undefined;
	try {
		found = getWebChatModelRegistry().find(provider, model) as Model<Api> | undefined;
	} catch { /* Said when the job begins: a plan can be read without it. */ }
	looked.set(key, { at: Date.now(), model: found });
	return found;
}
const priceOf = (lock: Pick<PersistentAgentModelLock, "provider" | "model">): UsagePrice | undefined => priceOnFile(lock.provider, lock.model, () => modelOf(lock));

type Tokens = Partial<Record<"input" | "output" | "cacheRead" | "cacheWrite" | "cacheWrite1h", number>>;
/** What a call with these tokens costs now; undefined where the model has no price. */
function costOf(lock: Pick<PersistentAgentModelLock, "provider" | "model">, price: UsagePrice | undefined, tokens: Tokens): number | undefined {
	const priced = priceRow({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, ...tokens, cost: 0, provider: lock.provider, model: lock.model, ts: Date.now() }, () => price);
	return priced.pricedAt === "none" ? undefined : priced.cost;
}

/** What a call costs that reads `known` from the provider's cache and `fresh` for the first time, at the dearest its way of counting may make that: some charge for what they write to their cache, and more to keep it an hour. */
const readingCost = (lock: Pick<PersistentAgentModelLock, "provider" | "model">, price: UsagePrice | undefined, { known, fresh }: { known: number; fresh: number }, output: number, hour = false): number =>
	Math.max(...[{ input: fresh }, { cacheWrite: fresh }, ...(hour ? [{ cacheWrite: fresh, cacheWrite1h: fresh }] : [])].map((read) => costOf(lock, price, { cacheRead: known, ...read, output }) ?? 0));

/** What a job on this AI is held to. */
export const limitKind = (lock: Pick<PersistentAgentModelLock, "provider" | "model">): "dollars" | "minutes" => (paidPerUse(lock.provider) && costOf(lock, priceOf(lock), { input: 1_000, output: 1_000 }) !== undefined ? "dollars" : "minutes");

/** What a room's prompt and tools hold before the job has read anything, and what it has read half way. */
const PROMPT_AT_FIRST = 20_000, PROMPT_HALF_WAY = 40_000;

/** The limits a person may choose for this AI, thinking as long as it does: none so small that it would be reached before anything was read. */
export function limitsFor(lock: Pick<PersistentAgentModelLock, "provider" | "model">, level: string | undefined): JobLimit[] {
	if (limitKind(lock) === "minutes") return limitsLike({ minutes: 0 });
	const price = priceOf(lock);
	const thinks = level ? THINKING[level] ?? 0 : 0;
	const least = 2 * readingCost(lock, price, { known: 0, fresh: PROMPT_AT_FIRST }, LEAST_OUT + thinks) + readingCost(lock, price, { known: 0, fresh: PROMPT_HALF_WAY }, REPORT_OUT);
	const enough = JOB_LIMIT_DOLLARS.filter((dollars) => dollars >= least);
	return (enough.length > 0 ? enough : JOB_LIMIT_DOLLARS.slice(-1)).map((dollars) => ({ dollars }));
}

const FEW_JOBS = 3;
/** The first limit a plan shows: above what research of this size costs, by the room's own jobs with this AI once there are a few. */
export function firstLimit(lock: PersistentAgentModelLock, questions: number, level?: string, roomId?: string): JobLimit {
	if (limitKind(lock) === "minutes") return { minutes: questions <= 2 ? 20 : questions <= 5 ? 30 : 45 };
	const before = (roomId ? listRoomJobs(roomId) : []).filter((job) => job.plan && job.state === "done" && job.cost && job.model.provider === lock.provider && job.model.model === lock.model).map((job) => job.cost!).sort((a, b) => a - b);
	const calls = 4 + 4 * questions;
	const usual = before.length >= FEW_JOBS ? before[Math.floor(before.length / 2)]! : calls * costOf(lock, priceOf(lock), { cacheRead: PROMPT_HALF_WAY, cacheWrite: 7_000, output: 800 })!;
	const limits = limitsFor(lock, level);
	return limits.find((each) => isMoney(each) && each.dollars >= 1.5 * usual) ?? limits.at(-1)!;
}

/** How long is kept for the report: enough to write it, never more than a sixth of the whole. */
const reportMs = (minutes: number): number => Math.min(Math.max(minutes * 60_000 * 0.15, 60_000), 180_000);

type Used = Pick<RoomJob, "cost" | "worked" | "limitFrom">;
/** What it has used since the limit began to count: from its start, or from the change last asked for. */
const usedOf = ({ cost = 0, worked = 0, limitFrom }: Used) => ({ cost: cost - (limitFrom?.cost ?? 0), worked: worked - (limitFrom?.worked ?? 0) });
/** The limit counts anew from here: the person asked for more after a result. */
export const countAnew = ({ cost = 0, worked = 0 }: Used): Pick<RoomJob, "limitFrom" | "limitReached"> => ({ limitFrom: { cost, worked }, limitReached: undefined });

export interface JobMeter {
	/** Adds what a call used. */
	spend(usage: CallUsage, by?: Pick<PersistentAgentModelLock, "provider" | "model">): void;
	/** The research has to end here. */
	readonly reached: boolean;
	/** From here on only the report is written. `tooLong`: the last call was refused for its length, so the report must read less. */
	writeNow(tooLong?: boolean): void;
	readonly writing: boolean;
	/** What a search in a request of its own is refused with. */
	refuses(): string | null;
	/** Whether a summary by this AI, which reads and writes so many tokens at most, still leaves the report. Where none does, the research is over. */
	mayShorten(by: Pick<PersistentAgentModelLock, "provider" | "model">, tokens: { reads: number; writes: number }): boolean;
	/** The conversation is another one now: nothing of the last call holds for the next. */
	shortened(): void;
	/** Looks at each call this session makes. */
	hold(session: AgentSession): void;
	/** Counts time; `working`: whether the job is at work now. `cut` ends the call or step under way, `last` once no more may come. */
	watch(working: () => boolean, cut: (last: boolean) => void): void;
	end(): void;
}

export function createJobMeter(job: RoomJob, options: { searchesInside: boolean; keep(used: { cost: number; worked: number }): void; now?: () => number }): JobMeter {
	const now = options.now ?? Date.now;
	const { model: lock } = job;
	const price = priceOf(lock), paid = limitKind(lock) === "dollars";
	// Paid otherwise than when the plan was started: held all the same, to the usual limit of the right kind.
	const limit = job.limit && (isMoney(job.limit) === paid ? job.limit : firstLimit(lock, job.plan?.questions.length ?? 3));
	let cost = job.cost ?? 0, worked = job.worked ?? 0;
	const used = () => usedOf({ cost, worked, limitFrom: job.limitFrom });
	let reached = false, writing = false, tooLong = false, reports = 0, dearest = 0;
	/** The last call, by what it really read and wrote. */
	let last: { read: number; wrote: number; cached: boolean; at: number; messages: number } | undefined;
	/** Its provider was asked to keep what it reads for an hour, which costs more. */
	let hour = false;
	let asked = 0;
	/** The most a report may read, by the AI's window or by what it just refused. */
	let readable = modelOf(lock)?.contextWindow || Infinity;
	let timer: ReturnType<typeof setInterval> | undefined;

	const charsOf = (value: unknown): number => JSON.stringify(value ?? "", (key, each) => (key === "data" && typeof each === "string" ? "x".repeat(4_500) : each)).length;
	/** What a prompt holds: what the last call is known to have read, and an estimate of the rest. */
	const promptOf = (context: Context): { known: number; fresh: number } => {
		if (!last || context.messages.length < last.messages) return { known: 0, fresh: Math.ceil((charsOf(context.systemPrompt) + charsOf(context.tools) + charsOf(context.messages)) / CHARS_PER_TOKEN) };
		// The answer to it is counted with what it wrote.
		const since = context.messages.slice(last.messages).filter((message) => message.role !== "assistant");
		return { known: last.read, fresh: last.wrote + Math.ceil(charsOf(since) / CHARS_PER_TOKEN) };
	};
	/** Dollars for a call, at the dearest it can be: what isn't surely in the provider's cache is written to it anew. */
	const callCost = ({ known, fresh }: { known: number; fresh: number }, out: number, cached = true): number => {
		const holds = cached && last?.cached === true && now() - last.at < CACHE_HOLDS_MS;
		return readingCost(lock, price, holds ? { known, fresh } : { known: 0, fresh: known + fresh }, out, hour);
	};
	const writes = (out: number): number => callCost({ known: 0, fresh: 0 }, 1_000_000) / 1_000_000 * out;
	/** What an answer costs where the report has to read it too. */
	const writesAndReads = (out: number): number => writes(out) + callCost({ known: 0, fresh: 1_000_000 }, 0) / 1_000_000 * out;
	const thinks = (level: SimpleStreamOptions["reasoning"]): number => (level ? THINKING[level] ?? THINKING.high! : 0);

	/** The last call: as it is where that fits, else without thinking, else with its pages cut short. */
	const report = (context: Context, reasoning: SimpleStreamOptions["reasoning"]): { context: Context; more: Partial<SimpleStreamOptions> } | null => {
		const left = isMoney(limit!) ? limit.dollars - used().cost : Infinity;
		const prompt = promptOf(context), whole = prompt.known + prompt.fresh;
		if (tooLong) readable = Math.min(readable, whole * 0.6);
		const ways: Array<{ context: Context; reads: number; cost: number; reasoning: SimpleStreamOptions["reasoning"]; least: number }> = [
			{ context, reads: whole, cost: callCost(prompt, 0, !options.searchesInside), reasoning, least: LEAST_OUT },
			{ context, reads: whole, cost: callCost({ known: 0, fresh: whole }, 0, false), reasoning: undefined, least: LEAST_OUT },
		];
		for (const most of RESULT_CUTS) {
			const cutText = (text: string): string => (text.length > most ? `${text.slice(0, most)}\n[cut here]` : text);
			// A step's own words count too: a file it wrote stands whole in what it asked for.
			const cutWithin = (value: unknown): unknown => (typeof value === "string" ? cutText(value) : Array.isArray(value) ? value.map(cutWithin) : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([key, each]) => [key, cutWithin(each)])) : value);
			const short = <Part extends { type: string }>(part: Part): Part => (part.type === "text" && "text" in part && typeof part.text === "string" ? { ...part, text: cutText(part.text) } : part.type === "toolCall" && "arguments" in part ? { ...part, arguments: cutWithin(part.arguments) } : part);
			const cut: Context = { ...context, messages: context.messages.map((message) => (message.role === "toolResult" ? { ...message, content: message.content.map(short) } : message.role === "assistant" ? { ...message, content: message.content.map(short) } : message)) };
			const reads = Math.ceil((charsOf(cut.systemPrompt) + charsOf(cut.tools) + charsOf(cut.messages)) / CHARS_PER_TOKEN);
			ways.push({ context: cut, reads, cost: callCost({ known: 0, fresh: reads }, 0, false), reasoning: undefined, least: LEAST_OUT / 2 });
		}
		for (const way of ways) {
			const out = Math.floor(Math.min((left - way.cost) / writes(1), readable - way.reads)) - thinks(way.reasoning);
			if (out >= way.least) return { context: way.context, more: { ...(way.reasoning === reasoning ? {} : { reasoning: way.reasoning }), maxTokens: out } };
		}
		// Time costs nothing to try with: an AI that reads little may still take the shortest.
		return isMoney(limit!) ? null : { context: ways.at(-1)!.context, more: { reasoning: undefined, maxTokens: LEAST_OUT } };
	};

	const meter: JobMeter = {
		get reached() { return reached; },
		get writing() { return writing; },
		writeNow: (refusedForLength = false) => { reached = writing = true; tooLong = refusedForLength; },
		refuses: () => (limit && reached ? JOB_LIMIT_WORDS : null),
		spend: (usage, by = lock) => {
			const priced = priceRow({ input: usage.input ?? 0, output: usage.output ?? 0, cacheRead: usage.cacheRead ?? 0, cacheWrite: usage.cacheWrite ?? 0, cacheWrite1h: usage.cacheWrite1h, cost: usage.cost ?? 0, told: usage.told, provider: by.provider, model: by.model, ts: Date.now() }, () => (by === lock ? price : priceOf(by)));
			// What a plan covers has no cost to speak of.
			if (paid) cost += priced.cost;
			if (by === lock) {
				dearest = Math.max(dearest, priced.cost);
				hour ||= (usage.cacheWrite1h ?? 0) > 0;
				last = { read: (usage.input ?? 0) + (usage.cacheRead ?? 0) + (usage.cacheWrite ?? 0), wrote: usage.output ?? 0, cached: (usage.cacheRead ?? 0) > 0 || (usage.cacheWrite ?? 0) > 0, at: now(), messages: asked };
			}
			options.keep({ cost, worked });
		},
		mayShorten: (by, { reads, writes: wrote }) => {
			if (!limit || (!reached && !isMoney(limit))) return true;
			// Kept beside it: a report that reads what the shortening leaves.
			if (!reached && isMoney(limit)) reached = used().cost + readingCost(by, priceOf(by), { known: 0, fresh: reads }, wrote) + readingCost(lock, price, { known: 0, fresh: PROMPT_HALF_WAY }, REPORT_OUT, hour) > limit.dollars;
			return !reached;
		},
		shortened: () => { last = undefined; },
		hold: (session) => {
			if (!limit) return;
			const { agent } = session, ask = agent.streamFn;
			agent.streamFn = (model, context, given) => {
				const refuse = () => notAsked(model, JOB_LIMIT_WORDS, JOB_LIMIT_CODE);
				if (writing) {
					// One report. Another is asked for only where the first call went to a tool in its place, and not over and over.
					const way = reports < 2 ? report(context, given?.reasoning) : null;
					if (!way) return refuse();
					reports += 1;
					asked = way.context.messages.length;
					const most = way.more.maxTokens!, usual = Math.min(model.maxTokens || 32_000, 32_000);
					return ask(model, way.context, { ...given, ...way.more, maxTokens: Math.min(most, given?.maxTokens ?? usual, usual) });
				}
				if (reached || !isMoney(limit)) {
					if (reached) return refuse();
					asked = context.messages.length;
					return ask(model, context, given);
				}
				const prompt = promptOf(context), level = given?.reasoning;
				const inCache = !options.searchesInside;
				const after = { known: prompt.known + prompt.fresh, fresh: STEP_IN };
				const kept = Math.min(callCost(after, REPORT_OUT + thinks(level), inCache), callCost(after, REPORT_OUT, false));
				const free = limit.dollars - used().cost - kept - callCost(prompt, 0);
				const out = Math.floor(free / writesAndReads(1)) - thinks(level);
				if (out < LEAST_OUT || (options.searchesInside && limit.dollars - used().cost - kept < dearest)) {
					reached = true;
					return refuse();
				}
				asked = context.messages.length;
				const usual = Math.min(model.maxTokens || 32_000, given?.maxTokens ?? 32_000);
				return ask(model, context, out < usual ? { ...given, maxTokens: out } : given);
			};
		},
		watch: (working, cut) => {
			let before = now(), kept = worked, cutAt = 0;
			timer = setInterval(() => {
				const at = now();
				// A gap is a sleep, or a computer too busy to look: neither is the job's work.
				if (working()) worked += Math.min(Math.max(at - before, 0), 2_000);
				before = at;
				if (worked - kept >= 15_000) {
					kept = worked;
					options.keep({ cost, worked });
				}
				if (!limit || isMoney(limit)) return;
				const left = limit.minutes * 60_000 - used().worked, whole = reportMs(limit.minutes);
				if (left <= whole) reached = true;
				// The step under way may end by itself first; then it is ended.
				if (cutAt === 0 && !writing && left <= whole * 0.8) { cutAt = 1; cut(false); }
				if (cutAt < 2 && left <= 0) { cutAt = 2; cut(true); }
			}, 1_000);
			timer.unref?.();
		},
		end: () => {
			clearInterval(timer);
			options.keep({ cost, worked });
		},
	};
	return meter;
}

/** What the job has, where no report came out of it: its own notes as it went, and the pages it read. */
export function handOverWithout(branch: readonly { message?: { role?: string; content?: unknown; toolName?: string; details?: unknown; isError?: boolean } }[]): string {
	const notes: string[] = [], pages = new Map<string, string>();
	for (const { message } of branch) {
		if (message?.role === "assistant" && Array.isArray(message.content)) {
			const said = message.content.filter((part) => part?.type === "text").map((part) => String(part.text ?? "").trim()).filter(Boolean).join("\n\n");
			if (said) notes.push(said);
		}
		if (message?.role === "toolResult" && message.toolName === "fetch_url" && !message.isError) {
			const { url, finalUrl, title } = (message.details ?? {}) as { url?: unknown; finalUrl?: unknown; title?: unknown };
			const address = typeof finalUrl === "string" ? finalUrl : typeof url === "string" ? url : "";
			if (/^https?:\/\/[^\s()<>]+$/.test(address)) pages.set(address, typeof title === "string" && title.trim() ? title.replace(/[[\]\\`*_<>|\n]/g, " ").trim().slice(0, 120) : address);
		}
	}
	return [
		"The AI wrote no report before the limit. This is what the job had.",
		...(notes.length > 0 ? ["## Its notes", ...notes.slice(-12)] : []),
		...(pages.size > 0 ? ["## Pages it read", [...pages].map(([address, title]) => `- [${title}](${address})`).join("\n")] : []),
		...(notes.length + pages.size === 0 ? ["It had found nothing yet."] : []),
	].join("\n\n");
}
