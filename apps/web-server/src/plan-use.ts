/**
 * How much of the person's own AI plans is used, as the plans' providers say it.
 * It counts everything done with the plan, in other apps too, so it can't be
 * worked out from the usage log. Claude says it after an answer, GitHub when it
 * is asked. ChatGPT says it only through the earlier sign-in; through OpenAI's
 * sign-in for apps it says no more than that the limit is reached, once it is.
 *
 * Kept with readings over time, so a page can show where it is heading.
 */
import fs from "node:fs";
import path from "node:path";
import { onChatGPTPlanUse } from "@exxeta/exxperts-ai/chatgpt-plan-use";
import { onClaudePlanUse, type PlanWindow } from "@exxeta/exxperts-ai/claude-code";
import { AuthStorage, getAgentDir, writeFileAtomic } from "@exxeta/exxperts-runtime";
import { CLAUDE_PLAN_PROVIDER } from "./claude-code-connect.js";
import { COPILOT_PROVIDER, copilotAccountPlanUse } from "./copilot-connect.js";
import { isSharedServer } from "./server-hooks.js";
import { onUsageRow } from "./usage-log.js";

/** When it was read, and how much was used then, from 0 to 1. */
export type PlanReading = [at: number, used: number];
export interface PlanUse {
	/** Absent until the provider has said something. */
	at?: number;
	/** The plan's longest limit: Claude's week, Copilot's month. */
	main?: PlanWindow;
	/** Claude's limit over five hours. */
	short?: PlanWindow;
	/** GitHub says that this plan has no limit. */
	unlimited?: true;
	/** The provider refused a call because the plan's limit is reached, and nothing went through since. */
	reachedAt?: number;
	/** Of the main limit, since it last started anew. */
	readings: PlanReading[];
}
const CHATGPT_PROVIDER = "openai-codex";
export type PlanProvider = typeof CLAUDE_PLAN_PROVIDER | typeof COPILOT_PROVIDER | typeof CHATGPT_PROVIDER;

/** Asking may start GitHub's program, so not at every look. */
const ASK_AGAIN_AFTER_MS = 10 * 60_000;
const READING_EVERY_MS = 15 * 60_000;
/** One limit's start can be told a little differently from one answer to the next. */
const SAME_WINDOW_MS = 60 * 60_000;
const READINGS_MOST = 3000;

/** A refusal says little of today once this has gone by, whatever the limit was. */
const REACHED_MOST_MS = 7 * 86_400_000;

/** How each plan's sign-in is kept. Copilot's earlier one can't be asked how much is used. */
const SIGN_IN: Record<PlanProvider, readonly string[]> = { [CLAUDE_PLAN_PROVIDER]: ["claude_code"], [COPILOT_PROVIDER]: ["copilot_program", "oauth"], [CHATGPT_PROVIDER]: ["oauth"] };
const file = () => path.join(getAgentDir(), "plan-use.json");

let kept: Partial<Record<PlanProvider, PlanUse>> | undefined;
let askedAt = Number.NEGATIVE_INFINITY;
/** Counts the sign-ins: an answer about the one before says nothing about this one. */
let signIn = 0;

const isTime = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value > 0;
const isShare = (value: unknown): value is number => typeof value === "number" && value >= 0 && value <= 1;
const isWindow = (value: any): value is PlanWindow => isShare(value?.used) && isTime(value?.startsAt) && isTime(value?.resetsAt);

function readKept(): Partial<Record<PlanProvider, PlanUse>> {
	if (kept) return kept;
	kept = {};
	try {
		const saved = JSON.parse(fs.readFileSync(file(), "utf8"));
		for (const provider of Object.keys(SIGN_IN) as PlanProvider[]) {
			const { at, main, short, unlimited, reachedAt, readings } = saved?.[provider] ?? {};
			if (!Array.isArray(readings)) continue;
			kept[provider] = {
				...(isTime(at) ? { at } : {}),
				...(isTime(reachedAt) ? { reachedAt } : {}),
				...(isWindow(main) ? { main } : {}),
				...(isWindow(short) ? { short } : {}),
				...(unlimited === true ? { unlimited } : {}),
				readings: readings.filter((one) => Array.isArray(one) && isTime(one[0]) && isShare(one[1])),
			};
		}
	} catch {
		// Read anew with the next answer.
	}
	return kept;
}

function save(): void {
	try {
		writeFileAtomic(file(), `${JSON.stringify(readKept())}\n`);
	} catch {
		// Kept until the app stops.
	}
}

/** Takes in what a provider said. */
export function notePlanUse(provider: PlanProvider, told: Pick<PlanUse, "main" | "short" | "unlimited">, now = Date.now()): void {
	const before = readKept()[provider];
	const { main } = told;
	const goesOn = main && before?.main && Math.abs(before.main.resetsAt - main.resetsAt) < SAME_WINDOW_MS;
	const readings = goesOn || (!main && !told.unlimited) ? [...before?.readings ?? []] : [];
	if (main) {
		// The newest always stands; between two that stay there is some time.
		if (readings.length > 1 && now - readings[readings.length - 2]![0] < READING_EVERY_MS) readings.pop();
		readings.push([now, main.used]);
	}
	// Claude can speak of its five hours alone, or of the week alone: the other limit stands as it was last told.
	const stands = told.unlimited || !before ? {} : { ...(before.main ? { main: before.main } : {}), ...(before.short ? { short: before.short } : {}) };
	readKept()[provider] = { at: now, ...stands, ...told, ...(before?.reachedAt ? { reachedAt: before.reachedAt } : {}), readings: readings.slice(-READINGS_MOST) };
	save();
}

const isPlan = (provider: string): provider is PlanProvider => Object.hasOwn(SIGN_IN, provider);

/** A call was refused because the plan's limit is reached. */
export function notePlanReached(provider: string, now = Date.now()): void {
	if (!isPlan(provider) || isSharedServer() || !isConnected(provider)) return;
	readKept()[provider] = { readings: [], ...readKept()[provider], reachedAt: now };
	save();
}

/** An answer came, so the plan goes on. */
function notePlanAnswers(provider: string): void {
	const use = isPlan(provider) ? readKept()[provider] : undefined;
	if (!use?.reachedAt) return;
	delete use.reachedAt;
	save();
}

/** A new sign-in, or none: it may be another account. */
export function forgetPlanUse(provider: string): void {
	if (!isPlan(provider)) return;
	signIn++;
	askedAt = Number.NEGATIVE_INFINITY;
	if (!readKept()[provider]) return;
	delete readKept()[provider];
	save();
}

const signInOf = (provider: PlanProvider): string => AuthStorage.create().get(provider)?.type ?? "";
const isConnected = (provider: PlanProvider): boolean => {
	const signedIn = AuthStorage.create().get(provider);
	// A Claude Code whose login bills every message has no plan to use up.
	return !!signedIn && SIGN_IN[provider].includes(signedIn.type) && !(signedIn.type === "claude_code" && signedIn.billed);
};

/** Asks GitHub behind what the person is doing. */
function askCopilotBehind(): void {
	if (Date.now() - askedAt < ASK_AGAIN_AFTER_MS || isSharedServer() || signInOf(COPILOT_PROVIDER) !== "copilot_program") return;
	askedAt = Date.now();
	const mine = signIn;
	void copilotAccountPlanUse().then(
		(use) => {
			if (!use || mine !== signIn) return;
			if (use.unlimited) notePlanUse(COPILOT_PROVIDER, { unlimited: true });
			else if (use.main) notePlanUse(COPILOT_PROVIDER, { main: use.main });
		},
		() => {
			// GitHub doesn't say: what it said last stays, with its time.
		},
	);
}

/** The connected plans, with what their providers said. A limit that started anew since isn't told: nobody has read it yet. */
export function planUses(now = Date.now()): Partial<Record<PlanProvider, PlanUse>> {
	askCopilotBehind();
	const uses: Partial<Record<PlanProvider, PlanUse>> = {};
	for (const provider of Object.keys(SIGN_IN) as PlanProvider[]) {
		if (!isConnected(provider)) continue;
		const { main, short, reachedAt, readings, ...rest } = readKept()[provider] ?? { readings: [] };
		const stands = main && main.resetsAt > now;
		uses[provider] = { ...rest, ...(stands ? { main } : {}), ...(short && short.resetsAt > now ? { short } : {}), ...(reachedAt && now - reachedAt < REACHED_MOST_MS ? { reachedAt } : {}), readings: stands ? readings : [] };
	}
	return uses;
}

/** Listens from the app's start on. A shared server connects no plans. */
export function startReadingPlanUse(): void {
	onClaudePlanUse(({ fiveHours, week }) => notePlanUse(CLAUDE_PLAN_PROVIDER, { ...(week ? { main: week } : {}), ...(fiveHours ? { short: fiveHours } : {}) }));
	onChatGPTPlanUse((use) => notePlanUse(CHATGPT_PROVIDER, use));
	onUsageRow((row) => {
		notePlanAnswers(row.provider ?? "");
		if (row.provider === COPILOT_PROVIDER) askCopilotBehind();
	});
}
