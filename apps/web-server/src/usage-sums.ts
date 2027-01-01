// The Usage page's sums: answers, tokens and money per local hour, room, what answered, and what for. The
// usage log stays the record: the sums are kept in a file beside it, with how far they have read it,
// and are made again from the log whenever that file or its place in the log can't be trusted.

import fs from "node:fs";
import { writeFileAtomic } from "@exxeta/exxperts-runtime";
import { productAppStatePath } from "../../../pi-package/product-state-paths.js";
import { forEachNewUsageRow, type UsageKind, type UsageLogMark, type UsageRow } from "./usage-log.js";

/** What answered: the account and the model, as the log names them. */
export type UsageSumSource = Pick<UsageRow, "provider" | "authType" | "model" | "modelLabel">;
/** The tokens of the calls stored with no price, priced as they are read. */
export type UnpricedTokens = { input: number; output: number; cacheRead: number; cacheWrite: number; cacheWrite1h: number };
export interface UsageSum {
	/** The start of the local hour. */
	hour: number;
	/** Where its room and its source stand in the lists. */
	room: number;
	source: number;
	/** What the calls were for: a chat, looking after memory, a job. */
	kind: UsageKind;
	answers: number;
	tokens: number;
	cost: number;
	/** How much of `cost` is the provider's own figure, and how much is for answers cut before they were counted. */
	told: number;
	estimated: number;
	unpriced?: UnpricedTokens;
}

interface Sums {
	version: 2;
	mark: UsageLogMark | null;
	rooms: string[];
	sources: UsageSumSource[];
	sums: UsageSum[];
	/** Each room's answer under way: the tools its calls have used so far. */
	tools: Record<string, number>;
}

const SUMS_FILE = productAppStatePath("usage-sums.json");
// The file is written again once this much of the log is new, which a start then reads again at most.
const SAVE_AFTER_BYTES = 8 * 1024 * 1024;

const emptySums = (): Sums => ({ version: 2, mark: null, rooms: [], sources: [], sums: [], tools: {} });

function readSaved(): Sums {
	try {
		const saved = JSON.parse(fs.readFileSync(SUMS_FILE, "utf-8")) as Sums;
		if (saved?.version === 2 && typeof saved.mark?.at === "number" && [saved.rooms, saved.sources, saved.sums].every(Array.isArray) && saved.tools
			// A sum that is no number would keep every limit from being reached: made again from the log.
			&& saved.sums.every((sum) => [sum.answers, sum.tokens, sum.cost, sum.told, sum.estimated].every(Number.isFinite))) return saved;
	} catch {
		// No file yet, or one that can't be read: the log is read from its start.
	}
	return emptySums();
}

/**
 * Whether a call finished an answer. The log has a line per call, not per answer: in a chat, a call
 * that adds a tool is a step on the way, and the one that adds none ends the answer; a scheduled
 * run's row says itself that it is a step. Looking after
 * memory, a helper's work and a web search or a picture on its own is no answer.
 */
function finishesAnswer(row: UsageRow, tools: Record<string, number>): boolean {
	const kind = row.kind ?? "chat";
	if (row.search || row.picture || row.step || kind === "upkeep" || kind === "task") return false;
	if (kind !== "chat") return true;
	const used = row.tools?.length ?? 0, step = used > 0 && used !== (tools[row.agent] ?? 0);
	if (step) tools[row.agent] = used;
	else delete tools[row.agent];
	return !step;
}

function hourOf(ts: number): number {
	const at = new Date(ts);
	return at.setMinutes(0, 0, 0);
}

class UsageSums {
	private now = emptySums();
	private readonly roomAt = new Map<string, number>();
	private readonly sourceAt = new Map<string, number>();
	private readonly sumAt = new Map<string, UsageSum>();

	/** How much of the log the file holds. */
	private savedAt: number;

	constructor(saved: Sums) {
		this.take(saved);
		this.savedAt = saved.mark?.at ?? 0;
	}

	private take(sums: Sums): void {
		this.now = sums;
		for (const index of [this.roomAt, this.sourceAt, this.sumAt]) index.clear();
		sums.rooms.forEach((room, at) => this.roomAt.set(room, at));
		sums.sources.forEach((source, at) => this.sourceAt.set(sourceKey(source), at));
		for (const sum of sums.sums) this.sumAt.set(`${sum.hour} ${sum.room} ${sum.source} ${sum.kind}`, sum);
	}

	private add(row: UsageRow): void {
		const source: UsageSumSource = { provider: row.provider, authType: row.authType, model: row.model, modelLabel: row.modelLabel };
		const room = placeOf(this.roomAt, this.now.rooms, row.agent, row.agent), from = placeOf(this.sourceAt, this.now.sources, sourceKey(source), source);
		const hour = hourOf(row.ts), kind = row.kind ?? "chat", key = `${hour} ${room} ${from} ${kind}`;
		let sum = this.sumAt.get(key);
		if (!sum) {
			sum = { hour, room, source: from, kind, answers: 0, tokens: 0, cost: 0, told: 0, estimated: 0 };
			this.sumAt.set(key, sum);
			this.now.sums.push(sum);
		}
		const tokens = row.input + row.output + row.cacheRead + (row.cacheWrite || 0);
		if (finishesAnswer(row, this.now.tools)) sum.answers += 1;
		sum.tokens += tokens;
		sum.cost += row.cost;
		if (row.told) sum.told += row.cost;
		if (row.estimated) sum.estimated += row.cost;
		if (row.cost > 0 || row.told || tokens === 0) return;
		sum.unpriced ??= { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0 };
		for (const part of Object.keys(sum.unpriced) as (keyof UnpricedTokens)[]) sum.unpriced[part] += row[part] || 0;
	}

	/** Reads what the log has new, and keeps it. */
	async readOn(): Promise<Readonly<Sums>> {
		const startAgain = () => {
			this.take(emptySums());
			this.savedAt = 0;
		};
		const mark = await forEachNewUsageRow(this.now.mark, startAgain, (row) => this.add(row));
		this.now.mark = mark;
		if (mark.at - this.savedAt >= SAVE_AFTER_BYTES) {
			try {
				writeFileAtomic(SUMS_FILE, JSON.stringify(this.now), { hiddenTemp: true });
				this.savedAt = mark.at;
			} catch (error) {
				console.warn(`[usage] the sums could not be saved; the next start reads the log again: ${(error as NodeJS.ErrnoException).code ?? "Error"}`);
			}
		}
		return this.now;
	}
}

const sourceKey = (source: UsageSumSource): string => JSON.stringify([source.provider, source.authType, source.model, source.modelLabel]);

function placeOf<T>(places: Map<string, number>, list: T[], key: string, item: T): number {
	let at = places.get(key);
	if (at === undefined) places.set(key, (at = list.push(item) - 1));
	return at;
}

let sums: UsageSums | undefined;
let reading: Promise<Readonly<Sums>> | undefined;
let after: Promise<Readonly<Sums>> | undefined;

/**
 * The sums with every row written before this was asked. A read under way took the log's end when it began, so who
 * asks meanwhile gets the next one, shared by all who wait. Throws when the log can't be read; a read that failed part
 * way is made again from the last save.
 */
export function usageSums(): Promise<Readonly<Sums>> {
	if (reading) return (after ??= reading.catch(() => {}).then(() => {
		after = undefined;
		return usageSums();
	}));
	reading = (sums ??= new UsageSums(readSaved())).readOn()
		.catch((error) => {
			sums = undefined;
			throw error;
		})
		.finally(() => { reading = undefined; });
	return reading;
}
