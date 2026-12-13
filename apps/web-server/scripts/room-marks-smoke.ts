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
if (failures.length) throw new Error(`room marks smoke: ${failures.length} case(s) failed: ${failures.join("; ")}`);
console.log("room marks smoke: ok");
