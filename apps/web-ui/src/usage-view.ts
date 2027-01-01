// What the Usage page says and draws, worked out from the server's sums (/api/usage/sums), the plans' own words on how
// much is used (/api/usage/plans) and the monthly limit. Pure: usage-page.tsx only shows it.

import type { PlanUse } from "../../web-server/src/plan-use";
import { shownRoomName } from "../../web-server/src/room-name";
import { monthPace } from "../../web-server/src/spending-pace";
import type { UsageKind } from "../../web-server/src/usage-log";
import { clockHour, clockTime } from "./clock";
import { modelDisplayName, providerDisplayName, splitProviderLabel } from "./model-names";
import { dayLocale, personLocale } from "./person-locale";
import { type Guessed, guessedLine, type Money, money, roughMoney, sumWords } from "./usage-words";
import { language, plural, small, t } from "./words";

/** What answered, as the server lists it: the account and the model. */
export interface SourceAnswer { provider?: string; authType?: "oauth" | "api_key"; model?: string; modelLabel?: string; modelName?: string; /** Whose price it is counted at, while nobody has said its own. */ like?: string }
/** The server's sums: the start of the hour, the place of its room and of its source, answers, tokens, the cost of what is paid per use and where its price is from, what it was for, and how much of the cost the provider told or was estimated. */
export type SumAnswer = [hour: number, room: number, source: number, answers: number, tokens: number, cost: number | null, pricedAt: "turn" | "today" | "dearest" | "none" | null, kind?: UsageKind, told?: number, estimated?: number];
export interface UsageAnswer { at: string; rooms: { id: string; name: string | null }[]; sources: SourceAnswer[]; sums: SumAnswer[] }

export type Paid = "plan" | "use" | "unknown";
export interface Source { key: string; provider: string; paid: Paid; name: string; model: string; like?: string }
/** A room's use of one model for one kind of work in one hour. */
export interface Sum { hour: number; day: number; room: string; source: Source; kind: UsageKind; answers: number; tokens: number; cost: number; told: number; unpriced: boolean; guessed?: Guessed }
/** Oldest first. `rooms`: the names of the rooms there are. */
export interface Usage { at: string; rooms: ReadonlyMap<string, string>; sums: Sum[] }

export type Plans = Partial<Record<string, PlanUse>>;
/** The AIs connected now, by provider, as the server lists them. */
export type Connected = Record<string, { paid?: "plan" | "use"; name?: string }>;
/** The monthly limit as far as the AIs' tabs need it. */
export type LimitLevel = "" | "near" | "reached";

/** A calendar month, or all there is. `to` isn't in it. */
export interface Period { key: string; name: string; from: number; to: number; now: boolean; all?: boolean }

const DAY = 86_400_000, HOUR = 3_600_000;
export const NEAR = 0.8;
/** The log's name for questions over all rooms: they belong to none. */
export const ASK_YOUR_ROOMS = "hivemind:memory";
export const GONE = "gone";
export const CHATGPT_USAGE_PAGE = "https://chatgpt.com/settings/usage";

export const midnight = (ts: number): number => new Date(ts).setHours(0, 0, 0, 0);
const dayAfter = (ts: number, days = 1): number => { const at = new Date(ts); return new Date(at.getFullYear(), at.getMonth(), at.getDate() + days).getTime(); };
const monthStart = (ts: number, by = 0): number => { const at = new Date(ts); return new Date(at.getFullYear(), at.getMonth() + by, 1).getTime(); };
export const counted = (count: number): string => plural(count, "{n} answer|{n} answers");

// READING THE SUMS ----------------------------------------------------------

// ChatGPT and Copilot are only ever plans, so their older lines are too; how any other older line was paid is unknown.
const PLAN_BY_LABEL: Record<string, string> = { "ChatGPT Plus/Pro": "openai-codex", "OpenAI / ChatGPT subscription": "openai-codex", "GitHub Copilot": "github-copilot" };
const PLANS = new Set(Object.values(PLAN_BY_LABEL));
const SHORT_NAMES: Record<string, string> = { "openai-codex": "ChatGPT", "github-copilot": "Copilot", "anthropic-api-key": "Claude key", google: "Gemini", "openai-compatible": "Your gateway" };
const nameOf = (provider: string): string => SHORT_NAMES[provider] ?? providerDisplayName(provider);
const isGateway = (provider: string | undefined): boolean => provider === "openai-compatible" || !!provider?.startsWith("gateway-");

function sourceOf(answer: SourceAnswer, gateways: ReadonlyMap<string, string>): Source {
	const own = isGateway(answer.provider);
	const label = splitProviderLabel(answer.modelLabel ?? "")?.provider ?? (own ? gateways.get(answer.provider!) : undefined);
	const provider = answer.provider ?? PLAN_BY_LABEL[label ?? ""] ?? "";
	const paid: Paid = answer.authType === "api_key" ? "use" : answer.authType === "oauth" || PLANS.has(provider) ? "plan" : "unknown";
	// A gateway goes by the name its owner gave it, never by its id.
	const known = nameOf(provider);
	const name = paid === "unknown" ? "Earlier use" : own ? (label ?? "Your gateway") : known !== provider ? known : (label ?? "Your gateway");
	// One removed and added again is still the same one to the person: they count together, by name.
	return { key: paid === "unknown" ? paid : `${paid} ${own && label ? label : provider}`, provider, paid, name, model: answer.modelName || modelDisplayName(answer), ...(answer.like ? { like: answer.like } : {}) };
}

export function usageOf({ at, rooms, sources, sums }: UsageAnswer): Usage {
	// A line of upkeep may lack its model's label, and still belongs to the gateway it ran on.
	const gateways = new Map<string, string>();
	for (const { provider, modelLabel } of sources) {
		const label = splitProviderLabel(modelLabel ?? "")?.provider;
		if (provider && label && !gateways.has(provider)) gateways.set(provider, label);
	}
	const from = sources.map((source) => sourceOf(source, gateways));
	// A gateway goes by the last name it answered under: renamed, or added again at its address, it is still the same one.
	const last = new Map<string, { hour: number; name: string; key: string }>();
	for (const [hour, , source] of sums) {
		const { provider, name, key, paid } = from[source]!;
		if (isGateway(provider) && paid === "use" && hour >= (last.get(provider)?.hour ?? 0)) last.set(provider, { hour, name, key });
	}
	for (const source of from) { const now = source.paid === "use" ? last.get(source.provider) : undefined; if (now) { source.name = now.name; source.key = now.key; } }
	return {
		at,
		rooms: new Map(rooms.flatMap(({ id, name }) => (name === null ? [] : [[id, shownRoomName(name) || id] as const]))),
		sums: sums.map(([hour, room, source, answers, tokens, cost, pricedAt, kind = "chat", told = 0]) => ({ hour, day: midnight(hour), room: rooms[room]!.id, source: from[source]!, kind, answers, tokens, cost: cost ?? 0, told, unpriced: pricedAt === "none", ...(pricedAt === "dearest" ? { guessed: { name: from[source]!.model, like: from[source]!.like ?? "Claude model" } } : {}) })).sort((a, b) => a.hour - b.hour),
	};
}

const monthName = (ts: number, now: number): string => new Date(ts).toLocaleDateString(dayLocale(), { month: "long", ...(new Date(ts).getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" }) });

/** This month, then each earlier one with use, then all of them. */
export function periodsOf(usage: Usage, now: number): Period[] {
	const months = new Set([monthStart(now), ...usage.sums.map((sum) => monthStart(sum.hour))]);
	const periods = [...months].sort((a, b) => b - a).map((from): Period => ({ key: String(from), name: monthName(from, now), from, to: monthStart(from, 1), now: from === monthStart(now) }));
	return periods.length < 2 ? periods : [...periods, { key: "all", name: t("All time"), from: periods.at(-1)!.from, to: periods[0]!.to, now: true, all: true }];
}

export const within = (sums: readonly Sum[], { from, to }: Period): Sum[] => sums.filter((sum) => sum.hour >= from && sum.hour < to);

// MONEY ---------------------------------------------------------------------

export function moneyOf(sums: readonly Sum[]): Money {
	let cost = 0, told = 0, unpriced = false;
	const guessed = new Map<string, Guessed>();
	for (const sum of sums) { cost += sum.cost; told += sum.told; unpriced ||= sum.unpriced; if (sum.guessed) guessed.set(sum.guessed.name, sum.guessed); }
	return { cost, told: guessed.size === 0 && cost > 0 && cost - told < 1e-6, unpriced, ...(guessed.size > 0 ? { guessed: [...guessed.values()] } : {}) };
}

// WHEN ----------------------------------------------------------------------

const daysOn = (at: number, now: number): number => Math.round((midnight(at) - midnight(now)) / DAY);
const weekday = (at: number): string => new Date(at).toLocaleDateString(dayLocale(), { weekday: "long" });
export const dayAndMonth = (at: number, month: "long" | "short" = "long"): string => new Date(at).toLocaleDateString(personLocale() ?? "en-GB", { day: "numeric", month });

/** "today", "tomorrow", "on Friday", "on 1 January"; `bare` without its "on", where it stands alone. */
function onDay(at: number, now: number, bare = false): string {
	const days = daysOn(at, now);
	return days === 0 ? t("today") : days === 1 ? t("tomorrow") : days === -1 ? t("yesterday") : days > 1 && days < 7 ? (bare ? weekday(at) : t("on {weekday}", { weekday: weekday(at) })) : bare ? dayAndMonth(at) : t("on {date}", { date: dayAndMonth(at) });
}
/** A limit's moment is told to the second and starts on the hour or minute people know. */
export const whenWords = (at: number, now: number): string => (daysOn(at, now) >= 7 ? onDay(at, now) : t("{day} at {time}", { day: onDay(at, now), time: clockTime(Math.round(at / 60_000) * 60_000) }));

/** A moment worked out from a pace: "tomorrow evening", "on Friday morning", never to the minute. */
function aboutWhen(at: number, now: number, bare = false): string {
	const hour = new Date(at).getHours(), part = hour < 5 ? "night" : hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening"; // not shown
	const day = onDay(hour < 5 ? at - 5 * HOUR : at, now, bare), days = daysOn(hour < 5 ? at - 5 * HOUR : at, now);
	return daysOn(at, now) >= 7 ? day : days === -1 || days === 0 ? (part === "night" || part === "evening" ? t("tonight") : part === "morning" ? t("this morning") : t("this afternoon")) : part === "night" ? t("{day} night", { day }) : part === "morning" ? t("{day} morning", { day }) : part === "afternoon" ? t("{day} afternoon", { day }) : t("{day} evening", { day });
}

// PICTURES ------------------------------------------------------------------

/** How something grew since `from`, 0 to 1 across, and where it goes. */
export interface Line { kind: "line"; unit: "percent" | "dollars"; about: boolean; /** Part of it is counted at a guessed price. */ upTo?: boolean; from: string; to: string; line: readonly (readonly [at: number, value: number, says: string])[]; /** What it comes to by the end at this pace. */ ahead?: { value: number; /** As the line over the picture says it. */ says: string }; /** Where it meets the top before the end. */ full?: { at: number; says: string }; /** The limit, where it is drawn. */ top?: { value: number; says: string } }
/** Answers in each stretch of time. */
export interface Bars { kind: "bars"; bars: readonly { start: number; name: string; today?: true; short?: string; count: number }[] }
export type Picture = Line | Bars;

/** A bar a day in a month, or a month each over a longer time. */
export function barsOf(sums: readonly Sum[], period: Period, now: number): Bars {
	const step = period.all ? (at: number) => monthStart(at, 1) : (at: number) => dayAfter(at);
	const bars: { start: number; name: string; today?: true; short?: string; count: number }[] = [];
	for (let at = period.from; at < period.to; at = step(at)) {
		const today = at === midnight(now), day = new Date(at).getDate();
		bars.push({
			start: at, count: 0,
			...(at === midnight(now) && !period.all ? { today: true as const } : {}),
			name: period.all ? monthName(at, now) : today ? t("today") : `${weekday(at)}, ${dayAndMonth(at)}`,
			...(period.all ? { short: new Date(at).toLocaleDateString(dayLocale(), { month: "short", ...(new Date(at).getMonth() === 0 ? { year: "numeric" } : {}) }) } : today ? { short: "Today" } : day === 1 || day % 7 === 1 ? { short: dayAndMonth(at, "short") } : {}),
		});
	}
	// "Today" stands alone: a date beside it would run into it.
	const now1 = bars.findIndex((bar) => bar.today);
	if (now1 >= 0) for (const [i, bar] of bars.entries()) if (i !== now1 && Math.abs(i - now1) < 4) delete bar.short;
	// Over a long time only some months have their name, up to the newest.
	if (period.all && bars.length > 12) for (const [i, bar] of bars.entries()) if ((bars.length - 1 - i) % Math.ceil(bars.length / 8) !== 0) delete bar.short;
	for (const { hour, answers } of sums) {
		let at = bars.length - 1;
		while (at > 0 && bars[at]!.start > hour) at--;
		if (bars[at]) bars[at]!.count += answers;
	}
	return { kind: "bars", bars };
}

// ONE AI --------------------------------------------------------------------

export interface AiView {
	key: string; provider: string; name: string; paid: Paid;
	/** Used in the time shown, and not connected any more. */
	gone?: true;
	/** What needs the person, in the tab and before all others. */
	level: LimitLevel;
	/** The picture's own limit is what is near: another one may be. */
	pressed?: boolean;
	/** The line under its name. */
	short: string;
	/** How full its limit is, 0 to 1. */
	part?: number;
	head: string; line: string; link?: { href: string; says: string };
	picture: Picture | null;
	/** Beside the main limit, the one over five hours. */
	fiveHours?: { name: string; used: number; says: string };
	answers: number; sums: readonly Sum[]; money: Money;
}

const percent = (part: number): string => `${Math.floor(part * 100 + 1e-6)}%`;

const hoursOf = ({ startsAt, resetsAt }: { startsAt: number; resetsAt: number }): number => Math.round((resetsAt - startsAt) / HOUR);
/** How long a plan's limit runs. */
function lengthOf(limit: { startsAt: number; resetsAt: number }): "hours" | "week" | "month" {
	const hours = hoursOf(limit);
	return hours <= 24 ? "hours" : hours <= 8 * 24 ? "week" : "month";
}

/** "5-hour limit", or the plan's longest by its own length. */
const limitName = (limit: { startsAt: number; resetsAt: number }): string => { const length = lengthOf(limit); return length === "week" ? "weekly limit" : length === "month" ? "monthly limit" : `${hoursOf(limit)}-hour limit`; };

const during = (limit: { startsAt: number; resetsAt: number }): string => { const length = lengthOf(limit); return length === "hours" ? `in this ${hoursOf(limit)}-hour window` : `this ${length}`; };

/** When one that isn't the plan's longest starts again, by its own length. */
function shortAgain(limit: { startsAt: number; resetsAt: number }, when: string): string {
	const length = lengthOf(limit);
	return length === "week" ? `The weekly limit starts again ${when}.` : length === "month" ? `The monthly limit starts again ${when}.` : `The ${hoursOf(limit)}-hour limit starts again ${when}.`;
}

/** Where a limit comes to by its end, at the pace of what is used of it; undefined while too little of it has passed. */
function aheadOf({ used, startsAt, resetsAt }: { used: number; startsAt: number; resetsAt: number }, at: number): number | undefined {
	const passed = (at - startsAt) / (resetsAt - startsAt);
	return passed >= 0.12 && passed < 1 && used > 0 ? used / passed : undefined;
}

type Told = Pick<AiView, "level" | "pressed" | "short" | "part" | "head" | "line" | "link" | "fiveHours"> & { picture?: Line };

const TELLS_NOTHING: Record<string, Pick<AiView, "line" | "link">> = {
	"openai-codex": { line: "ChatGPT doesn't tell apps how much of your plan is left.", link: { href: CHATGPT_USAGE_PAGE, says: "See it at ChatGPT" } },
	"github-copilot": { line: "GitHub hasn't said how much of your plan is used." },
	anthropic: { line: "How much of your plan is used shows after Claude's next answer." },
};

/** The provider counts the whole account: more can be used than was asked here. */
const ALL_USE_COUNTS = "Everything you do on this plan counts, also outside exxperts.";

/** What a plan's own provider says of its limit now, in words and as a picture. Null where it says nothing. */
export function planWords(name: string, provider: string, plan: PlanUse, now: number): Told | null {
	const { main, short, reachedAt, readings } = plan, at = plan.at ?? now;
	const over = [short, main].filter((one) => one && one.used >= 1).sort((a, b) => b!.resetsAt - a!.resetsAt)[0];
	const picture = main ? lineOf(main, at, readings, now) : undefined;
	const fiveHours = main && short ? { name: limitName(short), used: short.used, says: t("starts again {when}", { when: whenWords(short.resetsAt, now) }) } : undefined;
	const rest = { pressed: !!main && (main.used >= NEAR || picture?.full !== undefined), ...(picture ? { picture } : {}), ...(fiveHours ? { fiveHours } : {}) };
	// With the week not used up, the line says which one it is.
	if (over) return { level: "reached", short: "Limit reached", part: 1, head: `${name}'s limit is reached`, line: `${over === short ? shortAgain(over, whenWords(over.resetsAt, now)) : `It starts again ${whenWords(over.resetsAt, now)}.`} ${ALL_USE_COUNTS}`, ...rest };
	if (reachedAt) return { level: "reached", short: "Limit reached", part: 1, head: `${name}'s limit is reached`, line: TELLS_NOTHING[provider]?.link ? `${name} said so ${whenWords(reachedAt, now)} and doesn't tell apps when it starts again.` : `${name} said so ${whenWords(reachedAt, now)}.`, ...(TELLS_NOTHING[provider]?.link ? { link: TELLS_NOTHING[provider].link } : {}), ...rest };
	if (!main) return null;
	const ahead = aheadOf(main, at), runsOut = ahead !== undefined && ahead >= 1 ? main.startsAt + (at - main.startsAt) / main.used : undefined;
	const tight = short && short.used >= NEAR && short.used > main.used ? short : undefined;
	const near = main.used >= NEAR || !!tight || (runsOut !== undefined && main.used >= 0.5);
	const again = whenWords(main.resetsAt, now);
	const line = tight ? shortAgain(tight, whenWords(tight.resetsAt, now))
		: runsOut !== undefined ? `At this pace it runs out ${aboutWhen(Math.max(runsOut, now), now)}. It starts again ${again}.`
		: ahead !== undefined ? `It lasts at this pace: about ${Math.round(ahead * 100)}% when it starts again ${again}.`
		: `It starts again ${again}.`;
	return {
		level: near ? "near" : "",
		short: tight ? (lengthOf(tight) === "hours" ? t("{percent} of {hours} hours", { percent: percent(tight.used), hours: hoursOf(tight) }) : lengthOf(tight) === "week" ? `${percent(tight.used)} of week` : `${percent(tight.used)} of month`) : t("{percent} used", { percent: percent(main.used) }),
		part: tight ? tight.used : main.used,
		// The tab names the fuller one, so the line over the picture does too.
		head: tight ? `${name}: ${percent(tight.used)} used ${during(tight)}, ${percent(main.used)} ${during(main)}` : `${name}: ${percent(main.used)} used ${during(main)}`,
		// What is used elsewhere since the last answer here isn't known, so an older reading says how old it is.
		line: `${line}${now - at > HOUR ? ` Read ${whenWords(at, now)}.` : ""} ${ALL_USE_COUNTS}`,
		...rest,
	};
}

function lineOf(main: { used: number; startsAt: number; resetsAt: number }, at: number, readings: PlanUse["readings"], now: number): Line {
	const across = (when: number) => Math.min(1, Math.max(0, (when - main.startsAt) / (main.resetsAt - main.startsAt)));
	const read = readings.filter(([when]) => when >= main.startsAt && when <= at);
	if (read.at(-1)?.[0] !== at) read.push([at, main.used]);
	const ahead = aheadOf(main, at), full = ahead !== undefined && ahead > 1 && main.used < 1 ? main.startsAt + (at - main.startsAt) / main.used : undefined;
	const ends = lengthOf(main) === "month" ? (when: number) => dayAndMonth(when, "short") : (when: number) => `${new Date(when).toLocaleDateString(dayLocale(), { weekday: "short" })} ${clockTime(Math.round(when / 60_000) * 60_000)}`;
	return {
		kind: "line", unit: "percent", about: false, from: ends(main.startsAt), to: ends(main.resetsAt),
		line: [[0, 0, ""], ...read.map(([when, used]) => [across(when), used * 100, whenWords(when, now)] as const)],
		...(full !== undefined ? { full: { at: across(full), says: aboutWhen(Math.max(full, now), now, true) } } : ahead !== undefined && main.used < 1 ? { ahead: { value: Math.min(100, ahead * 100), says: `${Math.round(ahead * 100)}%` } } : {}),
		top: { value: 100, says: "100%" },
	};
}

const LIMIT_SHORT: Record<Exclude<LimitLevel, "">, string> = { near: "Limit near", reached: "Limit reached" };

const answersIn = (name: string, answers: string, period: Period): string => (period.all ? `${name}: ${answers} since you started` : t("{name}: {answers} in {month}", { name, answers, month: period.name }));

/** An AI paid per use in one month: what it cost, what it comes to, and the line it makes. */
function paidWords(all: readonly Sum[], inside: readonly Sum[], name: string, period: Period, cost: Money, limit: { level: LimitLevel; /** Drawn where this is the one AI it is for. */ all: number | null }, now: number): Pick<AiView, "level" | "pressed" | "short" | "head" | "line" | "picture"> {
	const answers = inside.reduce((sum, one) => sum + one.answers, 0), level = period.now && !period.all ? limit.level : "";
	// The box says what is known: without any price, how many answers.
	const short = level ? LIMIT_SHORT[level] : cost.cost === 0 && cost.unpriced ? counted(answers) : sumWords(cost);
	if (cost.cost === 0) {
		const line = cost.unpriced ? `${name} doesn't tell exxperts its price. If you pay for it, its own bill says how much.`
			// Answers without a single token: nobody counted them, so nobody here knows what they cost.
			: inside.some((sum) => sum.answers > 0 && sum.tokens === 0) ? `${name} didn't say how much was used, so what it cost isn't known.`
			: "Nothing was billed.";
		return { level, short, head: answersIn(name, counted(answers), period), line, picture: barsOf(inside, period, now) };
	}
	const billed = cost.told ? "As your provider bills it." : inside.some((one) => one.told > 0) ? "Partly as billed, the rest from list prices." : "Worked out from list prices.";
	const guess = !!cost.guessed && !cost.unpriced;
	const left = `${cost.guessed ? ` ${guessedLine(cost.guessed)}` : ""}${cost.unpriced ? " What some models cost isn't known, so it isn't in this." : ""}`;
	const spent = small(sumWords(cost));
	const head = period.all ? `${name}: ${spent} since you started` : period.now ? t("{name}: {spent} so far in {month}", { name, spent, month: period.name }) : t("{name}: {spent} in {month}", { name, spent, month: period.name });
	if (period.all) return { level, short, head, line: `${billed}${left}`, picture: barsOf(inside, period, now) };
	const perDay = new Map<number, number>();
	for (const { day, cost: spent } of period.now ? all : inside) perDay.set(day, (perDay.get(day) ?? 0) + spent);
	const pace = period.now ? monthPace(perDay, limit.all, new Date(now)) : null;
	const comes = pace?.state === "known" ? roughMoney(pace.cost, cost.cost) : null, isUnder = pace?.state === "known" && pace.cost < 1;
	const month = period.name, atLeast = cost.unpriced && !cost.guessed;
	// "At least under $1" says nothing.
	const first = comes ? (atLeast && isUnder ? "" : atLeast ? `At this pace at least ${comes} by the end of ${month}.` : isUnder ? `At this pace it stays ${comes} by the end of ${month}.` : guess ? `At this pace up to ${comes} by the end of ${month}.` : `At this pace about ${comes} by the end of ${month}.`)
		: pace?.state === "early" ? `Too early to say what it comes to by the end of ${month}.` : "";
	const line = `${first && `${first} `}${billed}${left}`;
	// The money of each day, added up.
	const across = (at: number) => (at - period.from) / (period.to - period.from), until = period.now ? now : period.to;
	const points: [number, number, string][] = [[0, 0, ""]];
	let sum = 0;
	for (let day = period.from; day < until; day = dayAfter(day)) {
		sum += perDay.get(day) ?? 0;
		points.push([across(Math.min(until, dayAfter(day))), sum, onDay(day, now, true)]);
	}
	const top = limit.all !== null && limit.all <= Math.max(sum, pace?.state === "known" ? pace.cost : 0) * 5 ? { value: limit.all, says: `Your limit, ${money(limit.all).replace(/\.00$/, "")}` } : undefined;
	const full = pace?.state === "known" && pace.full !== undefined && top && sum < top.value ? pace.full : undefined;
	return {
		level, short, head, line, pressed: full !== undefined || (level !== "" && limit.all !== null && sum >= limit.all * NEAR),
		picture: {
			kind: "line", unit: "dollars", about: !cost.told, ...(guess ? { upTo: true } : {}), from: dayAndMonth(period.from, "short"), to: dayAndMonth(period.to - 1, "short"), line: points, ...(top ? { top } : {}),
			...(full !== undefined ? { full: { at: Math.max(across(full), points.at(-1)![0]), says: onDay(full, now, true) } } : pace?.state === "known" && !(atLeast && isUnder) ? { ahead: { value: Math.max(pace.cost, sum), says: isUnder ? "Under $1" : atLeast ? `At least ${comes}` : guess ? `Up to ${comes}` : `About ${comes}` } } : {}),
		},
	};
}

/** Every AI used in the time shown, and the plans connected now: first what needs the person, then the most used. */
export function aisOf(usage: Usage, period: Period, plans: Plans, limit: { level: LimitLevel; all: number | null }, now: number, connected?: Connected): AiView[] {
	const inside = within(usage.sums, period), thisMonth = period.now && !period.all;
	const accounts = new Map<string, { source: Source; sums: Sum[] }>();
	for (const sum of inside) {
		const one = accounts.get(sum.source.key) ?? { source: sum.source, sums: [] };
		one.sums.push(sum);
		accounts.set(sum.source.key, one);
	}
	if (thisMonth) for (const [provider, plan] of Object.entries(plans)) {
		// A plan's limit counts what is used elsewhere too, so it stands here unused as well.
		if (!plan || (!plan.main && !plan.reachedAt) || accounts.has(`plan ${provider}`)) continue;
		accounts.set(`plan ${provider}`, { source: { key: `plan ${provider}`, provider, paid: "plan", name: nameOf(provider), model: "" }, sums: [] });
	}
	const all = [...accounts.values()].map(({ source, sums }) => ({ source, sums, answers: sums.reduce((count, sum) => count + sum.answers, 0), tokens: sums.reduce((count, sum) => count + sum.tokens, 0), money: moneyOf(sums) }))
		// One set up or tried, that nothing came from, was never used; old lines that don't say how they were paid stand only alone.
		.filter(({ source, answers, tokens, money }) => answers > 0 || tokens > 0 || money.cost > 0 || source.model === "");
	const known = all.filter(({ source }) => source.paid !== "unknown"), shown = known.length > 0 ? known : all;
	/** By any of its sums: a gateway added again before the app knew it by its address has two ids and one name. */
	const today = ({ source, sums }: { source: Source; sums: readonly Sum[] }) => [source, ...sums.map((sum) => sum.source)].map(({ provider, paid }) => { const one = connected?.[provider]; return one && (!one.paid || paid === "unknown" || one.paid === paid) ? one : undefined; }).find((one) => one);
	const paidOnes = shown.filter(({ source }) => source.paid === "use").length;
	const twice = (name: string) => shown.filter(({ source }) => source.name === name).length > 1;
	const views = shown.map(({ source: used, sums, answers, money: cost }): AiView => {
		const here = today({ source: used, sums }), source = here?.name ? { ...used, name: here.name } : used;
		const name = twice(source.name) ? (source.paid === "plan" ? t("{name} plan", { name: source.name }) : t("{name} key", { name: source.name })) : source.name;
		const base = { key: source.key, provider: source.provider, name, paid: source.paid, answers, sums, money: cost, ...(connected && !here && source.paid !== "unknown" ? { gone: true as const } : {}) };
		if (source.paid === "use") return { ...base, ...paidWords(usage.sums.filter((sum) => sum.source.key === source.key), sums, name, period, cost, { level: limit.level, all: paidOnes === 1 ? limit.all : null }, now) };
		const plan = thisMonth ? plans[source.provider] : undefined;
		const told = source.paid === "plan" && plan ? planWords(name, source.provider, plan, now) : null;
		const bars = answers > 0 ? barsOf(sums, period, now) : null;
		if (told) return { ...base, ...told, picture: told.picture ?? bars };
		const said = plan ? (plan.unlimited ? { line: "Your plan has no limit." } : TELLS_NOTHING[source.provider]) : undefined;
		return { ...base, level: "", short: counted(answers), head: answersIn(name, counted(answers), period), line: source.paid === "unknown" ? "These answers don't say how they were paid." : "Included in your plan.", ...said, picture: bars };
	});
	const rank = { reached: 0, near: 1, "": 2 };
	return views.sort((a, b) => rank[a.level] - rank[b.level] || b.answers - a.answers || b.money.cost - a.money.cost);
}

// WHERE IT WENT -------------------------------------------------------------

export interface Share { key: string; name: string; part: number; money?: Money }

export const KIND_NAMES: Record<UsageKind, string> = { chat: "Chats", upkeep: "Learning and memory", scheduled: "Scheduled tasks", hivemind: "Ask your rooms", cli: "In the terminal", consult: "One room asking another", task: "Long jobs" };

/** By room, kind of work or model, the biggest first: by what it cost where that is known, else by how much was read and written. */
export function sharesOf(sums: readonly Sum[], of: (sum: Sum) => { key: string; name: string } | null, paid: boolean): Share[] {
	const groups = new Map<string, { name: string; sums: Sum[] }>();
	for (const sum of sums) {
		const one = of(sum);
		if (!one) continue;
		const group = groups.get(one.key) ?? { name: one.name, sums: [] };
		group.sums.push(sum);
		groups.set(one.key, group);
	}
	const total = moneyOf(sums), byCost = paid && total.cost > 0 && !total.unpriced;
	const sizes = [...groups].map(([key, group]) => ({ key, name: group.name, size: group.sums.reduce((size, sum) => size + (byCost ? sum.cost : sum.tokens), 0), money: moneyOf(group.sums) }));
	const whole = sizes.reduce((sum, one) => sum + one.size, 0);
	return sizes.filter((one) => one.size > 0).sort((a, b) => b.size - a.size).map(({ size, money: cost, ...one }) => ({ ...one, part: size / whole, ...(paid && total.cost > 0 ? { money: cost } : {}) }));
}

/** Each share in whole per cent, together exactly 100: what rounding leaves over goes to those it cut the most from. */
export function wholeShares(parts: readonly number[]): number[] {
	const whole = parts.map((part) => Math.floor(part * 100)), left = Math.round(parts.reduce((sum, part) => sum + part, 0) * 100) - whole.reduce((sum, one) => sum + one, 0);
	const most = parts.map((part, at) => ({ at, cut: part * 100 - whole[at]! })).sort((a, b) => b.cut - a.cut);
	for (const { at } of most.slice(0, left)) whole[at]!++;
	return whole;
}

// THE RHYTHM ----------------------------------------------------------------

export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const ON_MOST = ["Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays", "Sundays"];
/** "Mon" for 0; 1 January 2024 was a Monday. */
export const shortWeekday = (day: number): string => new Date(2024, 0, 1 + day).toLocaleDateString(dayLocale(), { weekday: "short" });

/** When the person asks: a row per weekday, from Monday, with 24 hours each. What runs by itself says nothing of them. */
export function weekOf(sums: readonly Sum[]): number[][] {
	const week = WEEKDAYS.map(() => new Array<number>(24).fill(0));
	for (const { hour, answers, kind } of sums) {
		if (kind !== "chat" && kind !== "hivemind" && kind !== "cli") continue;
		const when = new Date(hour);
		week[(when.getDay() + 6) % 7]![when.getHours()]! += answers;
	}
	return week;
}

/** The day and the three hours most is asked in; null with too little to call it a rhythm. */
export function rhythmWords(week: readonly (readonly number[])[]): string | null {
	const days = week.map((hours) => hours.reduce((a, b) => a + b, 0)), all = days.reduce((a, b) => a + b, 0);
	if (all < 10 || days.filter((day) => day > 0).length < 3) return null;
	const day = days.indexOf(Math.max(...days));
	const hours = Array.from({ length: 24 }, (_, hour) => week.reduce((sum, of) => sum + of[hour]!, 0));
	const stretch = Array.from({ length: 22 }, (_, from) => hours[from]! + hours[from + 1]! + hours[from + 2]!), best = stretch.indexOf(Math.max(...stretch));
	// Hours at its ends that nothing is asked in aren't said.
	let from = best, to = best + 3;
	while (hours[from] === 0) from++;
	while (hours[to - 1] === 0) to--;
	return t("Mostly on {days}, and between {from} and {to}", { days: language() === "en" ? ON_MOST[day] : small(ON_MOST[day]), from: clockHour(from), to: clockHour(to) });
}

/** The time the rhythm is taken from: eight weeks up to now, or the time shown where that is over or longer. */
export function rhythmTime(period: Period, now: number): { from: number; to: number; says: string } {
	if (period.all) return { from: period.from, to: period.to, says: "All time" };
	return period.now ? { from: dayAfter(midnight(now), -55), to: period.to, says: "Last 8 weeks" } : { from: period.from, to: period.to, says: period.name };
}
