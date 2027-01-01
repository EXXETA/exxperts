// The one mark a room's card and its sidebar row show, from the room's status,
// on this computer and on a shared server: Input needed wins over every other,
// then Answering, then held elsewhere, then Answer ready. The sidebar draws
// these marks its own way; which mark a room gets is this rule alone, and the
// table below, written by hand, is what it gives today.
//
// Run: node --import tsx apps/web-server/scripts/room-marks-smoke.ts
type Mark = "input-needed" | "answering" | "locked" | "answer-ready" | null;
const { roomActivityMark } = (await import(new URL("../../web-ui/src/components/launcher-room-card.tsx", import.meta.url).href)) as { roomActivityMark: (status: unknown, backgroundReady: boolean, sharedServer: boolean) => Mark };

const at = new Date(0).toISOString();
const web = { activeLock: { surface: "web", acquiredAt: at } };
const scheduler = { activeLock: { surface: "scheduler", acquiredAt: at } };
const working = { activeThread: { working: true } };
const idle = { activeThread: { working: false } };

/** A status, the room's unseen answer, and the mark on this computer and on a shared server. */
const cases: { name: string; status: Record<string, unknown> | null; ready: boolean; desktop: Mark; shared: Mark }[] = [
	{ name: "nothing going on", status: {}, ready: false, desktop: null, shared: null },
	{ name: "no status yet", status: null, ready: false, desktop: null, shared: null },
	{ name: "no status yet, an answer unseen", status: null, ready: true, desktop: "answer-ready", shared: "answer-ready" },
	{ name: "waits for this person", status: { waitsForYou: true }, ready: false, desktop: "input-needed", shared: "input-needed" },
	{ name: "waits for this person while it answers in another window", status: { waitsForYou: true, ...web, ...working }, ready: false, desktop: "input-needed", shared: "input-needed" },
	{ name: "waits for this person with an answer unseen", status: { waitsForYou: true }, ready: true, desktop: "input-needed", shared: "input-needed" },
	{ name: "waits for this person while a scheduled task holds it", status: { waitsForYou: true, ...scheduler, ...working }, ready: true, desktop: "input-needed", shared: "input-needed" },
	{ name: "waits for someone else", status: { waitsForYou: false, ...web, ...working }, ready: false, desktop: "answering", shared: "answering" },
	{ name: "answers in another window", status: { ...web, ...working }, ready: false, desktop: "answering", shared: "answering" },
	{ name: "answers in another window, an earlier answer unseen", status: { ...web, ...working }, ready: true, desktop: "answering", shared: "answering" },
	{ name: "open in another window, not answering", status: { ...web, ...idle }, ready: false, desktop: "locked", shared: null },
	{ name: "open in another window, an answer unseen", status: { ...web, ...idle }, ready: true, desktop: "locked", shared: "answer-ready" },
	{ name: "a scheduled task runs in it", status: { ...scheduler, ...working }, ready: false, desktop: "locked", shared: "locked" },
	{ name: "a scheduled task holds it, an answer unseen", status: { ...scheduler, ...idle }, ready: true, desktop: "locked", shared: "locked" },
	{ name: "answers with no window holding it", status: { ...working }, ready: false, desktop: null, shared: "answering" },
	{ name: "a long job works in it", status: { ...idle, longJob: { is: "works", name: "Venues" } }, ready: false, desktop: "answering", shared: "answering" },
	{ name: "a long job works in it while it is open in another window", status: { ...web, ...idle, longJob: { is: "works", name: "Venues" } }, ready: false, desktop: "answering", shared: "answering" },
	{ name: "a long job ended and nobody looked", status: { ...idle, longJob: { is: "done", name: "Venues", at: 1 } }, ready: false, desktop: "answer-ready", shared: "answer-ready" },
	{ name: "an answer unseen", status: { ...idle }, ready: true, desktop: "answer-ready", shared: "answer-ready" },
];

const failures: string[] = [];
for (const { name, status, ready, desktop, shared } of cases) {
	const got = { desktop: roomActivityMark(status, ready, false), shared: roomActivityMark(status, ready, true) };
	if (got.desktop === desktop && got.shared === shared) console.log(`  ok  ${name}`);
	else {
		console.log(`  FAIL  ${name}: on this computer ${got.desktop} (want ${desktop}), on a shared server ${got.shared} (want ${shared})`);
		failures.push(name);
	}
}
// What the row says then, in words.
const { roomSays, saysLine } = await import("../../web-ui/src/room-row-words.js");
const later = Date.parse(at) + 3_600_000;
const base = { exists: true, status: "ready", errors: [], lastUsedAt: at, lastMessage: { from: "room", words: "I've started the report.", at } };
const rows: { name: string; status: Record<string, unknown>; mark: Mark; says: Record<string, unknown> }[] = [
	{ name: "a job at work", status: { longJob: { is: "works", name: "Venues" } }, mark: "answering", says: { beside: "Working", words: "On a job: Venues" } },
	{ name: "a report nobody opened", status: { longJob: { is: "done", name: "Venues" } }, mark: "answer-ready", says: { beside: "Report ready", words: "Venues" } },
	{ name: "a job that failed", status: { longJob: { is: "failed", name: "Venues" } }, mark: "answer-ready", says: { beside: undefined, words: "Didn't finish: Venues", tone: "bad" } },
	{ name: "a report the person read, nothing said since", status: { jobEnd: { is: "done", name: "Venues", at: later } }, mark: null, says: { words: "Done: Venues" } },
	{ name: "a mail that went after a yes", status: { jobEnd: { is: "done", name: "Answer Tom", words: "Sent to tom@example.org.", at: later } }, mark: null, says: { words: "Sent to tom@example.org." } },
	{ name: "a mail that got a no", status: { jobEnd: { is: "no", name: "Answer Tom", at: later } }, mark: null, says: { words: "You said no: Answer Tom" } },
	{ name: "a job the person stopped", status: { jobEnd: { is: "stopped", name: "Venues", at: later } }, mark: null, says: { words: "Stopped: Venues" } },
	{ name: "a report, and words since", status: { jobEnd: { is: "done", name: "Venues", at: later - 7_200_000 } }, mark: null, says: { words: "I've started the report." } },
	{ name: "an answer lost as the app closed", status: { stoppedEarly: true }, mark: null, says: { words: "Didn't finish" } },
	{ name: "a silent room with an open item", status: { lastUsedAt: null, lastMessage: undefined, notes: 3, firstOpenItem: "Book the venue" }, mark: null, says: { words: "To do: Book the venue" } },
	{ name: "a silent room with notes", status: { lastUsedAt: null, lastMessage: undefined, notes: 3 }, mark: null, says: { words: "3 notes, nothing said yet" } },
	{ name: "an empty room", status: { lastUsedAt: null, lastMessage: undefined }, mark: null, says: { words: "Nothing here yet" } },
];
for (const { name, status, mark, says } of rows) {
	const got = roomSays({ ...base, ...status } as never, mark) as unknown as Record<string, unknown>;
	const wrong = Object.keys(says).filter((key) => got[key] !== says[key]);
	console.log(`  ${wrong.length ? "FAIL" : "ok"}  ${name}${wrong.length ? `: ${JSON.stringify(got)}` : ""}`);
	if (wrong.length) failures.push(name);
}
// The room on screen tells of a lost answer in its chat, which may work again already: its row says what was said last.
const { sideState } = await import("../../web-ui/src/side-state.js");
for (const [here, says] of [[false, "Didn't finish"], [true, saysLine(roomSays(base as never, null))]] as const) {
	const got = sideState({ ...base, stoppedEarly: true } as never, null, { draft: "", here, onCall: false, due: false })?.words;
	console.log(`  ${got === says ? "ok" : "FAIL"}  an answer lost as the app closed, in the sidebar ${here ? "beside its own chat" : "from elsewhere"}: ${got}`);
	if (got !== says) failures.push(`sidebar, ${here ? "here" : "elsewhere"}`);
}
// A reminder is told by itself: its own words are no news of the room. What the room says after it is.
const { toldByReminder } = await import("../../web-ui/src/due-reminders.js");
const after = (seconds: number) => new Date(Date.UTC(2026, 11, 28, 9) + seconds * 1_000).toISOString();
const itsJob = { task: { room: { status: { id: "garden" } }, job: { id: "sched_1", name: "Water the ferns" } }, dueAt: after(0), done: true };
for (const [name, saidAt, at, own] of [
	["a reminder's own words", 2, 1, true],
	["a reminder's words that its AI took five minutes for", 302, 4, true],
	["an answer 20 seconds after a reminder", 2, 22, false],
	["an answer from before the reminder was due", 2, -30, false],
] as const) {
	const got = toldByReminder({ ...base, id: "garden", lastMessage: { from: "room", words: "Yes.", at: after(at) } } as never, [{ ...itsJob, saidAt: after(saidAt) }] as never);
	console.log(`  ${got === own ? "ok" : "FAIL"}  ${name}: ${got ? "the reminder's" : "the room's"}`);
	if (got !== own) failures.push(name);
}
if (failures.length) throw new Error(`room marks smoke: ${failures.length} case(s) failed: ${failures.join("; ")}`);
console.log("room marks smoke: ok");
