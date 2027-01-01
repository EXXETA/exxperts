/**
 * What a phone is told of: a room or a job that waits for an answer, an answer that came while the person was away, a
 * job or a scheduled task that ended. The computer only wakes the phone (web-push.ts); the phone then asks here, over
 * the private tunnel, what there is, so what a notification says never passes a push service.
 *
 * Off until the person switches it on at the computer, for each phone until the phone's own yes, and never on a shared
 * server. Kept on disk: the switch, the keys, each phone's address, and which things were already told, by id alone.
 */
import { writeFileAtomic } from "@exxeta/exxperts-runtime";
import { ensureProductAppStateRoot, productAppStatePath } from "../../../../pi-package/product-state-paths.js";
import { listPersistentRoomScheduleJobs, type PersistentRoomScheduleJob } from "../../../../pi-package/extensions/schedule-prompt/index.js";
import { type BackgroundRunRecord, listBackgroundRuns } from "../background-runs.js";
import { cutWords, plainLines } from "../message-first-line.js";
import { dueRemindersNow } from "../due-reminders.js";
import { getPersistentAgentUnseenLandedAnswer, listPersistentAgents } from "../persistent-agents.js";
import { remoteDevices, remoteMode, remoteRoomExposure } from "../request-checks.js";
import { listRoomJobs } from "../room-jobs/jobs-store.js";
import { planWaits } from "../room-jobs/job-plan.js";
import { PLAN_READY } from "../room-jobs/job-plan-words.js";
import { reminderName, remindsOf } from "../room-jobs/reminder-words.js";
import { openCardsOf } from "../room-live-sessions.js";
import { shownRoomName } from "../room-name.js";
import { onlyLooking, savedTextOrThrow } from "../saved-text.js";
import { RUN_STOPPED_REASON } from "../scheduled-runs-now.js";
import { scheduledQuestionsOf } from "../scheduled-run-questions.js";
import { isSharedServer } from "../server-hooks.js";
import { app } from "../server-app.js";
import { newPushKeys, type PushAddress, type PushKeys, wakePhone } from "./web-push.js";

/** One thing to tell, as the phone shows it. */
export interface PhoneNotice {
	/** Which one it is, the same as long as it stands. */
	key: string;
	kind: "asks" | "reminder" | "answered" | "done" | "failed" | "hello" | "more";
	title: string;
	body: string;
	/** Where a tap goes. */
	url: string;
}

interface Found extends PhoneNotice {
	roomId: string;
	at: number;
	/** Someone has the room open, so a question is on their screen already. */
	watched?: boolean;
}

interface Phone extends PushAddress { addedAt: number }
interface Kept {
	on: boolean;
	keys?: PushKeys;
	phones: Record<string, Phone>;
	/** What was told, by key: its number, for a phone to ask what came after, and when. */
	told: Record<string, { n: number; at: number }>;
	last: number;
}

const FILE = () => productAppStatePath("phone-notices.json");
const LOOK_EVERY_MS = Number(process.env.EXXPERTS_PHONE_TEST_LOOK_MS ?? "") || 3_000;
/** A question on an open screen is the person's to answer there; past this it is taken for a screen nobody looks at. */
const WATCHED_WAIT_MS = Number(process.env.EXXPERTS_PHONE_TEST_WATCHED_MS ?? "") || 60_000;
/** A push service that is down for a moment, or a computer that is: the wake is tried again after each of these, and then let go. */
const TRY_AGAIN_MS = [15_000, 60_000, 5 * 60_000, 20 * 60_000].map((wait) => Number(process.env.EXXPERTS_PHONE_TEST_AGAIN_MS ?? "") || wait);
/** Something that ended longer ago than this when it is first seen (phone access was off, the computer slept) is old news. */
const OLD_NEWS_MS = 60 * 60_000;
const TOLD_FOR_MS = 30 * 24 * 60 * 60_000;
const HELLO_FOR_MS = 2 * 60_000;
const BODY_MAX = 140;
/** Its words stand near the top of a long answer. */
const READ_CHARS = 20_000;
const SHOWN_MAX = 5;
const RUNS_LOOKED_AT = 200;

const OFF: Kept = { on: false, phones: {}, told: {}, last: 0 };

/** Throws where the disk doesn't give the file just now: it isn't off then, and a change would forget every phone. */
function readToChange(): Kept {
	const text = savedTextOrThrow(FILE());
	if (text !== null) try {
		const kept = JSON.parse(text) as Partial<Kept>;
		return { on: kept.on === true, ...(kept.keys ? { keys: kept.keys } : {}), phones: kept.phones ?? {}, told: kept.told ?? {}, last: Number(kept.last) || 0 };
	} catch {
		// Damaged means off: the phones ask for it again once the person switches it on.
		app.log.warn("the phones' notifications file could not be read; they are off");
	}
	return structuredClone(OFF);
}
const read = (): Kept => onlyLooking(readToChange, structuredClone(OFF));

function write(kept: Kept): void {
	ensureProductAppStateRoot();
	writeFileAtomic(FILE(), `${JSON.stringify(kept, null, 2)}\n`, { mode: 0o600 });
}

export const phoneNoticesOffered = (): boolean => !isSharedServer();

/** Words that hold no marks, such as a name or a first line that is plain already: one line, cut. Nothing in them is a mark: "-5 °C", "plan_2027.xlsx". */
const inOneLine = (words: string): string => cutWords(words.replace(/\s+/g, " ").trim(), BODY_MAX);

/** Plain words for a notification: no table, code or marks of a formatted answer, one line, cut. */
function plain(text: string | undefined): string {
	const lines = plainLines(String(text ?? "").slice(0, READ_CHARS).replace(/```[\s\S]*?(?:```|$)/g, "\n").replace(/^[^\S\n]*\|.*$/gm, ""));
	return inOneLine(lines.join(" "));
}

const roomUrl = (roomId: string): string => `/#/room/${encodeURIComponent(roomId)}`;

/** Failed runs are read from every run's own file, so far less often than the rest is looked at. */
const FAILED_READ_EVERY_MS = LOOK_EVERY_MS * 10;
let failedRead: { at: number; runs: BackgroundRunRecord[] } | undefined;

/**
 * The scheduled tasks whose newest run failed, each by the first run that did since one last went well: a task that goes
 * wrong every hour is told once, and again only after it has worked in between. Not a run the person started or stopped.
 */
function failedTasks(): BackgroundRunRecord[] {
	if (failedRead && Date.now() - failedRead.at < FAILED_READ_EVERY_MS) return failedRead.runs;
	const first = new Map<string, BackgroundRunRecord>(), wentWell = new Set<string>();
	for (const run of listBackgroundRuns({ kind: "scheduled-prompt", limit: RUNS_LOOKED_AT })) {
		const task = run.scope.kind === "persistent-room" && run.source.schedulerJobId && `${run.scope.roomId} ${run.source.schedulerJobId}`;
		if (!task || wentWell.has(task)) continue;
		if (run.status === "succeeded") wentWell.add(task);
		else if (run.status === "failed" && run.source.trigger !== "manual" && run.reason !== RUN_STOPPED_REASON) first.set(task, run);
	}
	failedRead = { at: Date.now(), runs: [...first.values()] };
	return failedRead.runs;
}

function tasksOf(roomId: string): PersistentRoomScheduleJob[] {
	try {
		return listPersistentRoomScheduleJobs(roomId);
	} catch {
		return [];
	}
}

/** Everything there is to tell now, in every room a phone may see. */
function found(): Found[] {
	const failed = failedTasks();
	return listPersistentAgents("every room").filter((room) => room.exists && !remoteRoomExposure.isHidden(room.id)).flatMap((room): Found[] => {
		const name = shownRoomName(room.displayName ?? "") || room.id;
		const base = { roomId: room.id, url: roomUrl(room.id) };
		const things: Found[] = [];
		const open = openCardsOf(room.id);
		for (const card of open.cards) things.push({ ...base, key: `ask ${room.id} ${card.id}`, kind: "asks", title: `${name} needs your answer`, body: inOneLine(String(card.payload.title ?? "")), at: Date.now(), watched: open.watched });
		const landed = getPersistentAgentUnseenLandedAnswer(room.id);
		const tasks = room.scheduleSummary?.totalCount ? tasksOf(room.id) : [];
		// A reminder says what it is for, whether its room has an answer to it or not.
		for (const [id, { dueAt, done }] of Object.entries(dueRemindersNow(room.id, tasks))) {
			const task = tasks.find((one) => one.id === id)!;
			if (!done) things.push({ ...base, key: `reminder ${room.id} ${id} ${dueAt}`, kind: "reminder", title: inOneLine(reminderName(task)), body: `Your reminder in ${name}.`, at: Date.parse(dueAt) });
		}
		if (landed && !landed.reminder) {
			const task = landed.origin === "scheduled-run";
			// The room's last words may be those of the answer before the one that failed.
			const good = landed.terminalReason === "completed";
			things.push({ ...base, key: `answer ${room.id} ${landed.turnId}`, kind: good ? "answered" : "failed", title: good ? (task ? `${name} finished its task` : `${name} answered`) : task ? `${name} couldn't finish its task` : `${name} couldn't finish`, body: good ? (room.activeThread?.threadId === landed.threadId && room.lastMessage?.from === "room" && inOneLine(room.lastMessage.words)) || "The answer is in the room." : "Open the room to see why.", at: landed.landedAt });
		}
		// A run that failed leaves no answer in the room, and Scheduled says why.
		for (const run of failed) {
			if (run.scope.kind !== "persistent-room" || run.scope.roomId !== room.id) continue;
			const its = tasks.find(({ id }) => id === run.source.schedulerJobId), task = its?.name ?? "";
			if (its && remindsOf(its.prompt) !== null) continue;
			things.push({ ...base, url: "/#/scheduled", key: `task ${room.id} ${run.runId} failed`, kind: "failed", title: `${name} couldn't finish its task`, body: inOneLine(`${task ? `${task}. ` : ""}Open Scheduled to see why.`), at: Date.parse(run.finishedAt ?? run.updatedAt) });
		}
		const cards = scheduledQuestionsOf(room.id, { device: "phone", person: undefined, role: "owner" });
		for (const card of cards) things.push({ ...base, key: `ask ${room.id} ${card.card.id}`, kind: "asks", title: `${name} needs your answer`, body: inOneLine(`${card.taskName}: ${String(card.card.title ?? "")}`), at: Date.now() });
		for (const job of listRoomJobs(room.id)) {
			if (job.state === "needs_you" && job.question) things.push({ ...base, key: `job ${room.id} ${job.id} asks ${job.question.askedAt}`, kind: "asks", title: `${name} needs your answer`, body: inOneLine(`${job.name}: ${plain(job.question.text)}`), at: job.question.askedAt });
			else if (job.state === "needs_you" && job.held) things.push({ ...base, key: `job ${room.id} ${job.id} asks ${job.held.askedAt}`, kind: "asks", title: `${name} needs your answer`, body: inOneLine(`${job.name}: ${job.held.card.title}`), at: job.held.askedAt });
			else if (planWaits(job)) things.push({ ...base, key: `job ${room.id} ${job.id} plan ${job.plan!.askedAt}`, kind: "asks", title: `${name} needs your answer`, body: inOneLine(`${PLAN_READY}: ${job.name}`), at: job.plan!.askedAt });
			else if ((job.state === "done" || job.state === "failed") && job.seenAt === undefined && job.endedAt) things.push({ ...base, key: `job ${room.id} ${job.id} ended ${job.endedAt}`, kind: job.state, title: job.state === "done" ? `${name}: ${inOneLine(job.name)} is done` : `${name}: ${inOneLine(job.name)} stopped early`, body: plain(job.state === "done" ? job.result : job.problem), at: job.endedAt });
		}
		return things;
	});
}

/** What a phone shows after a wake: what was told after `after` and still stands, newest first, the oldest of many as one line, and how many rooms wait. */
export function phoneNoticesAfter(deviceId: string, afterThere: number): { notices: PhoneNotice[]; last: number; waiting: number } {
	const kept = read();
	// It is awake and reads all there is: nothing is left to wake it for.
	unsent.delete(deviceId);
	// A phone ahead of this file counted along another one, since lost.
	const after = afterThere > kept.last ? 0 : afterThere;
	const things = kept.on ? found() : [];
	const phone = kept.phones[deviceId];
	const hello: PhoneNotice[] = phone && Date.now() - phone.addedAt < HELLO_FOR_MS && after === 0 ? [{ key: "hello", kind: "hello", title: "Notifications are on", body: "You'll hear when a room needs you or finishes something.", url: "/" }] : [];
	const all = things.filter((thing) => (kept.told[thing.key]?.n ?? 0) > after)
		.sort((a, b) => kept.told[b.key]!.n - kept.told[a.key]!.n)
		.map(({ key, kind, title, body, url }): PhoneNotice => ({ key, kind, title, body, url }));
	// The phone counts all of them as told, so the older ones are named together rather than lost.
	const notices = all.length > SHOWN_MAX ? [...all.slice(0, SHOWN_MAX - 1), { key: "more", kind: "more" as const, title: `${all.length - SHOWN_MAX + 1} more things to see`, body: "Open exxperts to see them all.", url: "/" }] : all;
	return { notices: notices.length > 0 ? notices : hello, last: kept.last, waiting: new Set(things.filter((thing) => thing.kind === "asks").map((thing) => thing.roomId)).size };
}

export function phoneNoticesView(deviceId?: string): { offered: boolean; on: boolean; publicKey: string | null; phones: number; thisPhone: boolean } {
	const kept = phoneNoticesOffered() ? read() : null;
	const paired = kept ? pairedPhones(kept) : [];
	return { offered: kept !== null, on: kept?.on === true, publicKey: kept?.on ? kept.keys?.publicKey ?? null : null, phones: paired.length, thisPhone: deviceId !== undefined && paired.some(([id]) => id === deviceId) };
}

/** Phones that asked for notifications and are still paired: a removed one hears nothing more. */
const pairedPhones = (kept: Kept): Array<[string, Phone]> => {
	const paired = new Set(remoteDevices.list().map((device) => device.id));
	return Object.entries(kept.phones).filter(([id]) => paired.has(id));
};

/** The computer's switch. Off forgets every phone's address and the keys, so switched on again each phone asks anew. */
export function switchPhoneNotices(on: boolean): void {
	const kept = readToChange();
	if (kept.on === on) return;
	// Counted from 1, since a phone that was told nothing yet asks for what came after 0.
	write(on ? { ...kept, on, keys: newPushKeys(), last: Math.max(kept.last, 1) } : { on, phones: {}, told: {}, last: kept.last });
	if (on) startLooking();
}

export async function addPhone(deviceId: string, address: PushAddress): Promise<"added" | "off" | "not reached"> {
	const before = readToChange();
	if (!before.on || !before.keys) return "off";
	const same = before.phones[deviceId]?.endpoint === address.endpoint;
	const phone = { ...address, addedAt: same ? before.phones[deviceId]!.addedAt : Date.now() };
	// What stands when the first phone joins was there before it asked.
	if (pairedPhones(before).length === 0) tell(before, found());
	write({ ...before, phones: { ...Object.fromEntries(pairedPhones(before)), [deviceId]: phone } });
	startLooking();
	if (same) return "added";
	const { outcome } = await wakePhone(address, before.keys);
	if (outcome === "sent") return "added";
	removePhone(deviceId);
	return "not reached";
}

export function removePhone(deviceId: string): void {
	unsent.delete(deviceId);
	const kept = read();
	if (!kept.phones[deviceId]) return;
	const { [deviceId]: _gone, ...phones } = kept.phones;
	write({ ...kept, phones });
}

/** Notes these as told, each with the next number. */
function tell(kept: Kept, things: readonly Found[]): void {
	for (const thing of things) if (!kept.told[thing.key]) kept.told[thing.key] = { n: ++kept.last, at: Date.now() };
}

/** Since when each open question is on somebody's screen, so one nobody answers there reaches the phone. */
const onScreenSince = new Map<string, number>();
/** Phones whose last wake wasn't taken: what it was for, how often it was tried again, and when it is next. Not kept over a restart. */
const unsent = new Map<string, { keys: string[]; tries: number; next: number }>();
let looking: ReturnType<typeof setInterval> | undefined;
let lookUnderWay = false;

async function look(): Promise<void> {
	if (lookUnderWay) return;
	lookUnderWay = true;
	try {
		const kept = readToChange();
		const phones = pairedPhones(kept);
		if (!kept.on || !kept.keys || phones.length === 0) return stopLooking();
		// A phone that can't reach this computer couldn't read what it is woken for.
		if (!remoteMode.status().enabled) return;
		const now = Date.now();
		const things = found();
		for (const key of onScreenSince.keys()) if (!things.some((thing) => thing.key === key)) onScreenSince.delete(key);
		const news = things.filter((thing) => {
			if (kept.told[thing.key]) return false;
			if (!thing.watched) return true;
			if (!onScreenSince.has(thing.key)) onScreenSince.set(thing.key, now);
			return now - onScreenSince.get(thing.key)! >= WATCHED_WAIT_MS;
		});
		if (news.length === 0 && unsent.size === 0) return;
		if (news.length > 0) {
			tell(kept, news);
			const standing = new Set(things.map((thing) => thing.key));
			for (const [key, told] of Object.entries(kept.told)) if (!standing.has(key) && now - told.at > TOLD_FOR_MS) delete kept.told[key];
			// Written before anything is sent: a cut between the two tells the phone once less, never the same thing again and again.
			write(kept);
		}
		const worthIt = new Set(things.filter((thing) => thing.kind === "asks" || now - thing.at < OLD_NEWS_MS).map((thing) => thing.key));
		const fresh = news.map((thing) => thing.key).filter((key) => worthIt.has(key));
		await Promise.all(phones.map(async ([id, phone]) => {
			const waits = unsent.get(id);
			// What was answered, read or hidden meanwhile is no reason any more.
			const keys = [...(waits?.keys.filter((key) => worthIt.has(key)) ?? []), ...fresh];
			if (keys.length === 0) return void unsent.delete(id);
			if (fresh.length === 0 && now < waits!.next) return;
			const { outcome, status } = await wakePhone(phone, kept.keys!);
			const tries = fresh.length > 0 ? 0 : waits!.tries + 1;
			if (outcome === "not now" && tries < TRY_AGAIN_MS.length) return void unsent.set(id, { keys, tries, next: Date.now() + TRY_AGAIN_MS[tries]! });
			unsent.delete(id);
			if (outcome === "gone") removePhone(id);
			else if (outcome !== "sent") app.log.warn({ deviceId: id, status }, "a phone could not be told of news");
		}));
	} catch (error) {
		app.log.warn({ err: error }, "looking for news for the phones failed");
	} finally {
		lookUnderWay = false;
	}
}

function startLooking(): void {
	if (looking || !phoneNoticesOffered()) return;
	looking = setInterval(() => void look(), LOOK_EVERY_MS);
	looking.unref?.();
}

function stopLooking(): void {
	clearInterval(looking);
	looking = undefined;
	onScreenSince.clear();
	unsent.clear();
}

/** The phones' part of the app's start. Nothing runs while no phone asked for notifications. */
export function startPhoneNotices(): { stop(): void } {
	if (phoneNoticesOffered() && read().on) startLooking();
	return { stop: stopLooking };
}
