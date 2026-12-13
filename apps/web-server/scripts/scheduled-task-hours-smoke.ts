// A daily task's hour in the week of the Scheduled page across a clock change: a task set at 02:30 shows 02:30 on
// every day of the week, in the week before a spring change and before an autumn change, in a zone with clock changes
// and in one without. Only the spring change's own day, which has no 02:30, shows the hour after. The page's clock and
// zone are set here as a browser's would be; runsUntil is the week's own reading (scheduled-tasks.ts).
import type { PersistentRoomScheduleJob } from "../../web-ui/src/types.js";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

const { runsUntil } = await import("../../web-ui/src/components/scheduled-tasks.js");

const RealDate = Date;
/** The page's clock at `iso`, in `zone`, as the browser it runs in would have it. */
function pageClockAt(zone: string, iso: string): void {
	process.env.TZ = zone;
	const fixed = new RealDate(iso).getTime();
	globalThis.Date = class extends RealDate {
		constructor(...args: unknown[]) {
			if (args.length === 0) super(fixed);
			else super(...(args as [string]));
		}
		static now(): number {
			return fixed;
		}
	} as DateConstructor;
}

const DAY = 86_400_000;
const job = { id: "daily", type: "cron", schedule: "0 30 2 * * *", enabled: true } as unknown as PersistentRoomScheduleJob;
/** The hours the week shows for the task, day by day, on the page's clock. */
function weekHours(zone: string): string[] {
	const task = { job, room: { status: { id: "room", displayName: "Room" }, jobs: [job], runs: [], timeZone: zone }, run: null } as unknown as Parameters<typeof runsUntil>[0];
	return runsUntil(task, Date.now() + 8 * DAY).map((run) => {
		const at = new RealDate(run);
		return `${at.getMonth() + 1}-${at.getDate()} ${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
	});
}

let passed = 0;
const pass = (label: string) => { passed += 1; console.log(`  ok  ${label}`); };

try {
	// Europe/Zurich: summer time from `2027-03-28` at 02:00, which goes to 03:00; back on `2027-10-31`.
	pageClockAt("Europe/Zurich", "2027-03-22T10:00:00+01:00");
	const spring = weekHours("Europe/Zurich");
	assert(spring.length === 8, `eight days of the week have the task, got ${JSON.stringify(spring)}`);
	assert(spring.find((hour) => hour.startsWith("3-28 ")) === "3-28 03:30", `the day of the spring change, which has no 02:30, shows 03:30, got ${JSON.stringify(spring)}`);
	assert(spring.filter((hour) => !hour.startsWith("3-28 ")).every((hour) => hour.endsWith(" 02:30")), `every other day shows 02:30, the days after the change too, got ${JSON.stringify(spring)}`);
	pass("in the week before the spring change, the task shows 02:30 every day, and the change's own day 03:30");

	pageClockAt("Europe/Zurich", "2027-10-25T10:00:00+02:00");
	const autumn = weekHours("Europe/Zurich");
	assert(autumn.length === 8 && autumn.every((hour) => hour.endsWith(" 02:30")), `in the week before the autumn change, every day shows 02:30, got ${JSON.stringify(autumn)}`);
	pass("in the week before the autumn change, the task shows 02:30 every day");

	// Asia/Tokyo has no clock change: the same weeks show 02:30 every day.
	for (const iso of ["2027-03-22T10:00:00+09:00", "2027-10-25T10:00:00+09:00"]) {
		pageClockAt("Asia/Tokyo", iso);
		const hours = weekHours("Asia/Tokyo");
		assert(hours.length === 8 && hours.every((hour) => hour.endsWith(" 02:30")), `in a zone with no clock change, the week of ${iso} shows 02:30 every day, got ${JSON.stringify(hours)}`);
	}
	pass("in a zone with no clock change, the same weeks show 02:30 every day");

	console.log(`scheduled task hours smoke passed (${passed} rows)`);
} finally {
	globalThis.Date = RealDate;
}
