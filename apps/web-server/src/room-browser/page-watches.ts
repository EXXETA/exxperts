import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { readPersistentRoomScheduleStore, removePersistentRoomScheduleJob } from "../../../../pi-package/extensions/schedule-prompt/index.js";
import { type AskedEnd, askedTaskOf, endOfTask, setAskedTask, takeBackTask, taskIsOver, TRY_AGAIN_MS } from "../asked-by-app.js";
import { hasNetwork } from "../asleep.js";
import { listPersistentAgents } from "../persistent-agents.js";
import { changeWatch, type PageWatch, readWatches, removeWatch, roomBrowserFolder, roomBrowserOn } from "./browser-store.js";
import { roomBrowserRunsHere } from "./engine.js";
import { linesAbout } from "./page-text.js";
import { openRoomBrowser, roomBrowser } from "./room-browser.js";
import { WATCH_PROMPT_MARK } from "./watch-prompt.js";

/**
 * Watched pages: each is opened beside the room's tabs when its time comes,
 * with the room's own sign-ins, and compared with the last look. No model
 * reads it. Only a change asks the room, as a one-time scheduled task, so
 * everything a scheduled task keeps to holds here too: one answer at a time,
 * the room's model and spending, and nobody asked while the person is away.
 *
 * The task's text never holds the page's words: it is written where the
 * person's own words go, and a page's words must never pass for them. The room
 * reads what changed through its browser tool, marked as a page's.
 *
 * A change is told against what the room last read, not against the last look:
 * a page that changes twice before anybody read it comes as one report with
 * both, and one that changes back meanwhile as none.
 */

const LOOK_EVERY_MS = 60_000;
/** Shorter in the smokes, which can't wait a minute. */
const ENV_INTERVAL_MS = "EXXPERTS_PAGE_WATCH_LOOP_INTERVAL_MS";
const TOLD_PER_DAY = 12;
const DAY_MS = 24 * 60 * 60_000;
/** After this many failed looks in a row a watch rests, so a page that is gone isn't asked for ever. */
const FAILURES_BEFORE_PAUSE = 10;
const SEEN_CHARS = 20_000;

/** What of the page counts: the lines near the watch's words, or the whole page; refs and what a look alone changes are out. */
export function watchedText(text: string, near: string): { text: string; long?: true } | null {
	const part = near ? linesAbout(text, near) : text;
	if (part === null) return null;
	const all = part.split("\n").map((line) => line.replace(/ \[(?:ref=\w+|active|selected|expanded)\]/g, "").trim()).filter((line) => line && line !== "…" && !line.startsWith("- /url:")).join("\n");
	return { text: all.slice(0, SEEN_CHARS), ...(all.length > SEEN_CHARS ? { long: true as const } : {}) };
}

/** What the room and the person are told of a watch on a page longer than what is compared. */
export const ONLY_ITS_START = "only the start of this long page is compared";

/** Two texts with more lines than this between them, multiplied, are only told by the lines one side has alone. */
const PLACES_MAX = 4_000_000;
/**
 * Lines that went and lines that came, by their place: "In stock" that comes under one size stood under another before. Such a
 * line, which the other side has too, names the one above it, which says what it is about, and never takes the place of one
 * that is new altogether, as where a long list only came in another order.
 */
export function changedLines(before: string, now: string): { went: string[]; came: string[] } {
	const [old, fresh] = [before.split("\n"), now.split("\n")];
	const [hadThen, hasNow] = [new Set(old), new Set(fresh)], shorter = Math.min(old.length, fresh.length);
	let from = 0, tail = 0;
	while (from < shorter && old[from] === fresh[from]) from++;
	while (tail < shorter - from && old[old.length - 1 - tail] === fresh[fresh.length - 1 - tail]) tail++;
	const [a, b] = [old.slice(from, old.length - tail), fresh.slice(from, fresh.length - tail)];
	if (a.length * b.length > PLACES_MAX) return { went: old.filter((line) => !hasNow.has(line)).slice(0, 60), came: fresh.filter((line) => !hadThen.has(line)).slice(0, 60) };
	// How many lines the rest of both has in common, from each place on.
	const same = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
	for (let x = a.length - 1; x >= 0; x--) for (let y = b.length - 1; y >= 0; y--) same[x]![y] = a[x] === b[y] ? same[x + 1]![y + 1]! + 1 : Math.max(same[x + 1]![y]!, same[x]![y + 1]!);
	const [went, came] = [new Set<number>(), new Set<number>()];
	for (let x = 0, y = 0; x < a.length || y < b.length;) {
		if (x < a.length && y < b.length && a[x] === b[y]) [x, y] = [x + 1, y + 1];
		else if (y >= b.length || (x < a.length && same[x + 1]![y]! >= same[x]![y + 1]!)) went.add(from + x++);
		else came.add(from + y++);
	}
	const told = (lines: string[], changed: Set<number>, other: Set<string>): string[] => {
		const alone = [...changed].filter((at) => !other.has(lines[at]!)), moved = [...changed].filter((at) => other.has(lines[at]!));
		return [...alone, ...moved].slice(0, 60).sort((one, two) => one - two).map((at) => (at > 0 && other.has(lines[at]!) && !changed.has(at - 1) ? `${lines[at]} (below “${lines[at - 1]!.slice(0, 120)}”)` : lines[at]!));
	};
	return { went: told(old, went, hasNow), came: told(fresh, came, hadThen) };
}

/** What a changed watch says to the room: which one, and the task it was given. */
export const watchPrompt = (watch: PageWatch): string =>
	`${WATCH_PROMPT_MARK} A page this room watches has changed.\nRead what changed first: use browser with action watch and changed "${watch.id}".${watch.asked?.again ? " An earlier try at this broke off: check before you repeat anything that sends, books or writes." : ""}\nThen do this: ${watch.task}\nIf the change has nothing to do with that, there is nothing new to say.`;

const taskEnd = (roomId: string, watch: PageWatch, now: number): AskedEnd | undefined => (watch.asked?.job ? endOfTask(roomId, watch.asked.job, now) : undefined);

/** What the page said when the room last heard of it. */
function heardOf(watch: PageWatch, end: AskedEnd | undefined): string | null {
	const { asked } = watch, heard = watch.heard ?? watch.seen;
	return asked && (end?.is === "told" || end?.is === "over") ? asked.read ?? asked.said : heard;
}

/** The room reads what changed, in the task it was given. Null where the page says again what the room knew. */
export function readChange(roomId: string, watch: PageWatch): { went: string[]; came: string[] } | null {
	const now = watch.seen ?? "", before = (watch.asked ? watch.heard : undefined) ?? watch.before ?? "";
	if (watch.asked) changeWatch(roomId, watch.id, { asked: { ...watch.asked, read: now } });
	return before === now ? null : changedLines(before, now);
}

/** The person pauses a watch, or lets it go on. What the page changes meanwhile is told once it goes on. */
export function pauseWatch(roomId: string, id: string, paused: boolean): void {
	const watch = readWatches(roomId).find((each) => each.id === id);
	if (!watch) return;
	const heard = heardOf(watch, taskEnd(roomId, watch, Date.now())) ?? undefined;
	changeWatch(roomId, id, paused ? { paused, heard, asked: undefined } : { paused, failures: 0, failed: undefined, checkedAt: null });
	if (paused && watch.asked?.job) takeBackTask(roomId, watch.asked.job, "stop");
}

/** Nothing of it is told any more. `byRoom`: the room stopped it, maybe in the very run that tells of it, which goes on. */
export function stopWatch(roomId: string, id: string, byRoom = false): void {
	const watch = readWatches(roomId).find((each) => each.id === id);
	removeWatch(roomId, id);
	if (watch?.asked?.job) takeBackTask(roomId, watch.asked.job, byRoom ? "leave" : "stop");
}

const working = new Set<string>();

/** One look at one watched page. */
export async function lookAtWatch(roomId: string, asLooked: PageWatch, now = Date.now()): Promise<"same" | "changed" | "failed" | "waits"> {
	const { id } = asLooked;
	if (working.has(id)) return "waits";
	working.add(id);
	const wasOpen = openRoomBrowser(roomId) !== undefined;
	const browser = roomBrowser(roomId);
	try {
		const page = await browser.readAside(asLooked.url).catch((error: unknown) => {
			console.warn(`[page watch] ${roomId}: a page could not be read (${error instanceof Error ? error.message.split("\n")[0] : String(error)})`);
			return { failed: "the page didn't open" };
		});
		// As it is now: it may have been paused or removed while the page loaded.
		let watch = readWatches(roomId).find((each) => each.id === id);
		if (!watch || watch.paused) return "waits";
		// Its task was set, and noting that failed: it may have told the change by now.
		const set = watch.asked && !watch.asked.job ? askedTaskOf(roomId, watch.asked.id) : undefined;
		if (set) watch = changeWatch(roomId, id, { asked: { ...watch.asked!, job: set } }) ?? watch;
		if ("failed" in page) {
			// On a train or with the Wi-Fi off no page opens, which says nothing about this one: else ten such looks paused every watch for good.
			const failures = (watch.failures ?? 0) + (hasNetwork() ? 1 : 0);
			changeWatch(roomId, watch.id, { checkedAt: now, failed: page.failed, failures, ...(failures >= FAILURES_BEFORE_PAUSE ? { paused: true } : {}) });
			return "failed";
		}
		const found = watchedText(page.text, watch.near), text = found?.text ?? "";
		const looked = { checkedAt: now, failed: undefined, failures: 0, gone: found === null ? true as const : undefined, long: found?.long };
		// The words it looks for aren't there. From the first look on, their coming is a change. Gone, they are one as well, once
		// a second look says so: a page that loaded half says it too.
		if (found === null && (watch.seen === null || (watch.seen !== "" && !watch.gone))) {
			changeWatch(roomId, watch.id, { ...looked, seen: watch.seen ?? "" });
			return "waits";
		}
		const { asked } = watch, end = taskEnd(roomId, watch, now), heard = heardOf(watch, end);
		if (end?.is === "comes") {
			// The room reads it as it is by then. Changed back before that, there is nothing to tell.
			const back = text === heard && asked!.read === undefined && takeBackTask(roomId, asked!.job!, "leave");
			changeWatch(roomId, watch.id, { ...looked, seen: text, ...(back ? { heard: undefined, asked: undefined } : {}) });
			return back ? "same" : "waits";
		}
		if (heard === null || heard === text) {
			changeWatch(roomId, watch.id, { ...looked, seen: text, heard: undefined, asked: undefined });
			return "same";
		}
		const again = end?.is === "failed" && text === asked!.said;
		// The run that was to tell it failed: once more a little later, and then not before the page changes again.
		if (again && (asked!.again || now - end.at < TRY_AGAIN_MS)) {
			changeWatch(roomId, watch.id, { ...looked, seen: text });
			return "waits";
		}
		const told = watch.told.filter((at) => now - at < DAY_MS), unnoted = asked && !asked.job ? asked : undefined;
		// Told often enough today: the change waits, compared with what the room last heard of.
		if (told.length >= TOLD_PER_DAY && !unnoted) {
			changeWatch(roomId, watch.id, { ...looked, seen: text, heard, asked: undefined, told });
			return "waits";
		}
		// Written down before the task is set, and the task made under this id: closed between the two, or failed, the next look finds it or sets it.
		const asks = { id: unnoted?.id ?? randomUUID(), said: text, ...(again ? { again: true as const } : {}) };
		const changed = changeWatch(roomId, watch.id, { ...looked, seen: text, heard, before: heard, changedAt: now, told: unnoted ? told : [...told, now], asked: asks });
		if (!changed) return "waits";
		changeWatch(roomId, watch.id, { asked: { ...asks, job: askRoom(roomId, changed, asks.id, now) } });
		return "changed";
	} finally {
		working.delete(id);
		// Opened only for this look: it closes again, unless someone began to use it meanwhile.
		if (!wasOpen && !browser.hasPage && !browser.inUse && !browser.personHasControls) await browser.close();
	}
}

const JOB_NAME = "Page watch: ";

function askRoom(roomId: string, watch: PageWatch, id: string, now: number): string {
	// The ones that ran are done with; the list of tasks is the person's.
	for (const job of readPersistentRoomScheduleStore(roomId).jobs) {
		if (job.name.startsWith(JOB_NAME) && job.type === "once" && taskIsOver(roomId, job.id)) removePersistentRoomScheduleJob(roomId, { jobId: job.id });
	}
	return setAskedTask(roomId, id, { name: `${JOB_NAME}${new URL(watch.url).hostname}`.slice(0, 80), prompt: watchPrompt(watch) }, now);
}

const due = (watch: PageWatch, now: number): boolean => !watch.paused && (watch.checkedAt === null || now - watch.checkedAt >= watch.everyMinutes * 60_000);

/** Every due watch of every room, one after another, so a slow page holds up only the looks behind it. */
export async function lookAtDueWatches(now = Date.now()): Promise<void> {
	for (const { id: roomId } of listPersistentAgents("every room")) {
		if (!fs.existsSync(path.join(roomBrowserFolder(roomId), "watches.json")) || !roomBrowserOn(roomId)) continue;
		for (const watch of readWatches(roomId)) {
			if (!due(watch, now)) continue;
			if (!await roomBrowserRunsHere()) return;
			// The person is in this room's browser, maybe half way through a sign-in: the look waits.
			if (openRoomBrowser(roomId)?.personHasControls) continue;
			await lookAtWatch(roomId, watch, now).catch((error: unknown) => {
				console.warn(`[page watch] ${roomId}: a look failed (${error instanceof Error ? error.message.split("\n")[0] : String(error)})`);
				changeWatch(roomId, watch.id, { checkedAt: now });
			});
		}
	}
}

export function startPageWatches(): { stop(): void } {
	let stopped = false;
	const every = Math.max(100, Number(process.env[ENV_INTERVAL_MS]) || LOOK_EVERY_MS);
	let timer: ReturnType<typeof setTimeout>;
	const next = () => {
		timer = setTimeout(() => void lookAtDueWatches().catch((error: unknown) => console.warn(`[page watch] ${error instanceof Error ? error.message : String(error)}`)).finally(() => { if (!stopped) next(); }), every);
		timer.unref();
	};
	next();
	return { stop: () => { stopped = true; clearTimeout(timer); } };
}
