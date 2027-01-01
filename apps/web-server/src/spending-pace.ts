// What this month will come to at the pace so far, and the limit that suits it. Pure: the days' costs come from the
// month's own sums (spending-limit.ts), so the forecast and the limit count the same use.
//
// Only whole days make the pace: today is not over, so a morning would always look cheap. The month's own days are
// the pace once there are a week of them; before that, the last four weeks are. With less than a week since the
// first paid use there is no honest number, and none is given.

const WEEK = 7;
const FOUR_WEEKS = 28;
/** Fewer days with use than this say little about a month, unless there were two weeks to look at. */
const DAYS_WITH_USE = 3;

/** `from`: the first day the pace is taken from. `full`: when a limit would be reached at this pace, where that is before the month ends. */
export type MonthPace =
	| { state: "early" }
	| { state: "known"; cost: number; from: number; basis: "month" | "weeks" | "first-use"; full?: number };

const dayStart = (at: Date, days = 0): number => new Date(at.getFullYear(), at.getMonth(), at.getDate() + days).getTime();
const daysBetween = (from: number, to: number): number => Math.round((to - from) / 86_400_000);

/** `costs`: what each day with paid use cost, by the start of the day. Null where none was. */
export function monthPace(costs: ReadonlyMap<number, number>, limit: number | null, now = new Date()): MonthPace | null {
	const used = [...costs].filter(([, cost]) => cost > 0).map(([day]) => day);
	if (used.length === 0) return null;
	const today = dayStart(now), first = Math.min(...used);
	const month = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
	const ownMonth = daysBetween(month, today) >= WEEK;
	const start = ownMonth ? month : dayStart(now, -FOUR_WEEKS), from = Math.max(first, start);
	const days = daysBetween(from, today);
	const known = used.filter((day) => day >= from && day < today);
	if (days < WEEK || (known.length < DAYS_WITH_USE && days < 2 * WEEK)) {
		// Use that stopped weeks ago says nothing of this month.
		return first < dayStart(now, -FOUR_WEEKS) && known.length === 0 ? null : { state: "early" };
	}
	const perDay = known.reduce((sum, day) => sum + costs.get(day)!, 0) / days;
	const spentToday = costs.get(today) ?? 0;
	const spent = used.reduce((sum, day) => (day >= month && day < today ? sum + costs.get(day)! : sum), 0);
	const next = new Date(now.getFullYear(), now.getMonth() + 1, 1).getTime();
	let total = spent + Math.max(spentToday, perDay), full: number | undefined;
	for (let ahead = 1; dayStart(now, ahead) < next; ahead++) {
		total += perDay;
		if (limit !== null && full === undefined && total >= limit) full = dayStart(now, ahead);
	}
	if (limit !== null && spent + Math.max(spentToday, perDay) >= limit) full = today;
	return { state: "known", cost: total, from, basis: from === month ? "month" : from === start ? "weeks" : "first-use", ...(full === undefined ? {} : { full }) };
}

const STEPS = [10, 15, 20, 25, 30, 40, 50, 60, 75, 100];

/** The next sum people would type: 5, 10, 15, 20, 25, 30, 40, 50, 60, 75, 100, 150 and so on. */
export function roundSum(least: number): number {
	if (least <= 5) return 5;
	for (let by = 1; ; by *= 10) for (const step of STEPS) if (step * by >= least) return step * by;
}

/**
 * A limit to offer: half more than the month looks like, so an ordinary month never meets it. Before the month can be
 * told, 20 dollars, or three times what is spent already.
 */
export function suggestedLimit(pace: MonthPace | null, spent: number): number {
	return roundSum(pace?.state === "known" ? Math.max(pace.cost, spent) * 1.5 : Math.max(20, spent * 3));
}
