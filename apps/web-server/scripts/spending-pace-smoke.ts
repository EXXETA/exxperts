// What a month will come to at the pace so far (spending-pace.ts), day by day of a month, and the limit offered for it:
// - a week of whole days makes a pace, today never does; less than that gives no number;
// - from its second week a month is its own pace, before that the last four weeks are;
// - a limit the pace meets says when; the sum offered is a round one above the month.
import { monthPace, roundSum, suggestedLimit } from "../src/spending-pace.js";

const same = (got: unknown, want: unknown, what: string): void => { if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: got ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`); };
const day = (of: number, month = 11): number => new Date(2026, month, of).getTime();
const at = (of: number, hour = 9): Date => new Date(2026, 11, of, hour);
/** The same cost on each day from one to another, both included. */
const daily = (cost: number, from: number, to: number, month = 11): [number, number][] => Array.from({ length: to - from + 1 }, (_, i) => [day(from + i, month), cost]);
const pace = (costs: [number, number][], now: Date, limit: number | null = null) => {
	const found = monthPace(new Map(costs), limit, now);
	return found?.state === "known" ? { ...found, cost: Math.round(found.cost * 100) / 100 } : found;
};

same(pace([], at(20)), null, "nothing used");
same(pace(daily(1, 15, 20), at(20)), { state: "early" }, "five whole days and today are too few");
same(pace(daily(1, 13, 20), at(20)), { state: "known", cost: 19, from: day(13), basis: "first-use" }, "a week since the first use tells the month");
same(pace([[day(12), 3]], at(20)), { state: "early" }, "one day of use in a week says nothing");
same(pace([[day(1), 3]], at(20)), { state: "known", cost: 4.89, from: day(1), basis: "month" }, "one in nearly three weeks does");
same(pace(daily(1, 1, 20), at(21, 0)), { state: "known", cost: 31, from: day(1), basis: "month" }, "a day not begun counts as an ordinary one");
same(pace([...daily(1, 1, 20), [day(21), 6]], at(21)), { state: "known", cost: 36, from: day(1), basis: "month" }, "a dear day under way counts whole, and not as the pace");
same(pace([...daily(2, 1, 30, 10), ...daily(1, 1, 20)], at(21)), { state: "known", cost: 31, from: day(1), basis: "month" }, "a month under way leaves the one before it out");
same(pace([...daily(2, 1, 30, 10), ...daily(1, 1, 2)], at(3)), { state: "known", cost: 57.93, from: day(5, 10), basis: "weeks" }, "in a month's first days the four weeks before are the pace");
same(pace(daily(2, 1, 4, 10), at(9)), null, "after weeks without use there is no pace");
same(pace(daily(1, 1, 31), at(31)), { state: "known", cost: 31, from: day(1), basis: "month" }, "the last day");
same(pace(daily(1, 1, 20), at(21), 25), { state: "known", cost: 31, from: day(1), basis: "month", full: day(25) }, "the day a limit would be reached");
same(pace(daily(1, 1, 20), at(21), 40), { state: "known", cost: 31, from: day(1), basis: "month" }, "a limit the month stays under");
same([0.2, 5.1, 10, 11, 26, 42, 76, 101, 190, 1100].map(roundSum), [5, 10, 10, 15, 30, 50, 100, 150, 200, 1500], "sums people would type");
same([suggestedLimit({ state: "known", cost: 31, from: 0, basis: "month" }, 20), suggestedLimit({ state: "early" }, 2), suggestedLimit({ state: "early" }, 30)], [50, 20, 100], "half more than the month, or a start of 20");
console.log("spending pace smoke: ok");
