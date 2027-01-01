// What a watched page or an awaited mail brought is told once, whatever happens to the run that tells it.
//
// - watched words that disappear are a change too, once a second look says so;
// - a page that changes twice before the room read it comes with both changes, one that changes back with none;
// - what comes is told also where the same words stood on the page already, naming the line above it;
// - a run the monthly limit or a plan's limit holds up is still to come: its task stays, and nothing is asked twice;
// - one that failed is asked once more, later, and is told to check first; one the person stopped isn't;
// - one that failed twice keeps its line in the list of tasks, for Run again;
// - paused or deleted, nothing of it is told any more, also where its run is under way or has just ended;
// - closed between writing down the news and setting the task, exxperts sets the one task at its next start;
// - a list that can't be read right after its task was set makes no second task;
// - a wait counts from when it was made or went on, however late the first look at the mail account works;
// - where the disk refuses to note the task that was set, no second one is made, also when it told its news meanwhile.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startMailStandIn } from "./everyday-mail-stand-in.mjs";

const home = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-watched-news-")), "home");
const appDir = path.join(home, ".exxperts", "app"), agentsRoot = path.join(appDir, "personalized-agents"), agentDir = path.join(home, ".exxperts", "agent");
// The last is where an installed Chrome looks for its default folder on Windows: without it, it refuses to be driven.
for (const dir of [agentsRoot, agentDir, path.join(home, "AppData", "Local")]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: home, USERPROFILE: home, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, EXXETA_HOME: process.cwd(), EXXPERTS_KEY_STORE: "off" });
const row = (text: string) => console.log(`✓ ${text}`);

const { createPersistentAgentFromScaffoldInput } = await import("../src/persistent-agents.js");
const { createBackgroundRun } = await import("../src/background-runs.js");
const { runsNow } = await import("../src/scheduled-runs-now.js");
const { stillWanted, TRY_AGAIN_MS } = await import("../src/asked-by-app.js");
const { listPersistentRoomScheduleJobs, removePersistentRoomScheduleJob } = await import("../../../pi-package/extensions/schedule-prompt/index.js");
const { asleepForSmoke } = await import("../src/asleep.js");
const { roomBrowser } = await import("../src/room-browser/room-browser.js");
const { addWatch, changeWatch, readWatches } = await import("../src/room-browser/browser-store.js");
const { changedLines, lookAtWatch, pauseWatch, readChange, stopWatch } = await import("../src/room-browser/page-watches.js");
const { addMailWait, changeMailWait, editMailWait, lookForAwaitedMail, pauseMailWait, readMailWaits, removeMailWait, roomMailAccounts } = await import("../src/everyday-apps/mail-waits.js");
const { connectMail } = await import("../src/everyday-apps/everyday-connect.js");
const { ownConnectorEntries } = await import("../src/mcp-admin.js");
const { grantPersistentRoomMcpConnector } = await import("../src/persistent-room-mcp-settings.js");

const newRoom = (name: string) => createPersistentAgentFromScaffoldInput({ displayName: name, userName: "Robin", preferredUserAddress: "Robin" }).agent.agentId;
let clock = Date.now();
const later = (ms = 60_000) => (clock += ms);
/** A task's run, as the scheduler leaves it. */
const ends = (roomId: string, jobId: string, status: string, more: object = {}) => createBackgroundRun({ kind: "scheduled-prompt", scope: { kind: "persistent-room", roomId }, source: { trigger: "schedule-due", schedulerJobId: jobId, dueAt: new Date(clock).toISOString() }, status, now: new Date(later()), ...more } as any);
const LIMIT = { status: "blocked", more: { reason: "spending_limit" } };
const PLAN = { status: "failed", more: { reason: "ai_did_not_answer", error: { code: "ai_did_not_answer", message: "Limit.", ai: { cause: "quota", provider: "anthropic", model: "m", said: "Limit.", quotaWay: { kind: "sign-in", provider: "Claude", resetsAt: new Date(clock + 3 * 3_600_000).toISOString() } } } } };
const tasks = (roomId: string) => listPersistentRoomScheduleJobs(roomId);
/** Its run answers now, until it is stopped. */
const runs = (roomId: string, taskId: string) => {
	const limit = new AbortController();
	runsNow.set(taskId, { runId: taskId, roomId, taskId, name: "", startedAt: 0, limit });
	return limit.signal;
};

/** The disk takes no change to `file` once a task was set, until `during` is over. */
async function unnoted(file: string, during: () => Promise<unknown>): Promise<void> {
	const rename = fs.renameSync;
	let set = false;
	fs.renameSync = (from, to) => {
		if (set && String(to).endsWith(file)) throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
		rename(from, to);
		set ||= /schedules\.json$/.test(String(to));
	};
	try { await during().catch(() => {}); } finally { fs.renameSync = rename; }
	assert.ok(set, "a task was set");
}

try {
	// ── Watched pages ──
	const watched = (name: string) => {
		const roomId = newRoom(name);
		let says = "Price: 120";
		(roomBrowser(roomId) as any).readAside = async () => ({ title: "Shop", text: says });
		const id = addWatch(roomId, { url: "https://shop.example.org/", task: "Tell me the price.", near: "", everyMinutes: 60, conversationId: "" })!.id;
		const now = () => readWatches(roomId).find((each) => each.id === id)!;
		const look = async (text = says) => { says = text; return lookAtWatch(roomId, now(), later()); };
		return { roomId, id, now, look, reads: () => readChange(roomId, now()) };
	};
	const shop = watched("Shop");
	assert.equal(await shop.look(), "same");
	assert.equal(await shop.look("Price: 99"), "changed");
	await shop.look("Price: 89");
	assert.equal(tasks(shop.roomId).length, 1, "one task tells both");
	assert.deepEqual(shop.reads(), { went: ["Price: 120"], came: ["Price: 89"] }, "it is compared with what the room last knew");
	await shop.look("Price: 79");
	ends(shop.roomId, tasks(shop.roomId)[0]!.id, "succeeded");
	assert.equal(await shop.look(), "changed", "what changed after it was read is told next");
	assert.deepEqual(shop.reads(), { went: ["Price: 89"], came: ["Price: 79"] });
	ends(shop.roomId, tasks(shop.roomId)[0]!.id, "succeeded");
	assert.equal(await shop.look(), "same");
	row("a page that changes again before the room read it comes with both changes, and none is told twice");

	const sizes = watched("Sizes"), list = (...stock: string[]) => stock.map((says, at) => `Size ${41 + at}\n${says}`).join("\n");
	await sizes.look(list("Sold out", "In stock", "Sold out", "In stock"));
	assert.equal(await sizes.look(list("Sold out", "In stock", "In stock", "In stock")), "changed");
	assert.deepEqual(sizes.reads(), { went: ["Sold out (below “Size 43”)"], came: ["In stock (below “Size 43”)"] }, "the same words stood on the page already");
	assert.deepEqual(changedLines("Mon 4 January\n09:00\n10:00\nTue 5 January\n11:00", "Mon 4 January\n09:00\n10:00\nTue 5 January\n10:00\n11:00"), { went: [], came: ["10:00 (below “Tue 5 January”)"] });
	assert.deepEqual(changedLines("Yoga\nPilates\nZumba", "Zumba\nYoga\nPilates"), { went: ["Zumba (below “Pilates”)"], came: ["Zumba"] }, "what didn't change isn't told as gone");
	const flats = Array.from({ length: 90 }, (_, at) => `Flat ${at + 1}, CHF ${1200 + at * 10}`);
	assert.ok(changedLines(flats.join("\n"), [...flats].reverse().concat("Flat 91, CHF 990").join("\n")).came.includes("Flat 91, CHF 990"), "the one new flat is told of a long list in another order");
	const long = (lines: number, last: string) => Array.from({ length: lines }, (_, at) => String(at % 7)).concat(last).join("\n"), began = Date.now();
	for (const lines of [2_000, 100_000]) assert.ok(changedLines(long(lines, "a"), `x\n${long(lines, "b")}`).came.includes("b"));
	assert.ok(Date.now() - began < 3_000, `a long page is compared soon, not in ${Date.now() - began} ms`);
	row("what comes on a page that says the same elsewhere is told with the line above it");

	// Longer than what is compared: said to the room and in the list, until the page is shorter again.
	const longer = watched("Long");
	await longer.look(Array.from({ length: 900 }, (_, at) => `- text: Line ${at} of a long page`).join("\n"));
	assert.equal(longer.now().long, true);
	await longer.look("Price: 120");
	assert.equal(longer.now().long, undefined);
	row("a page longer than what is compared says so");

	const back = watched("Back");
	await back.look();
	await back.look("Price: 99");
	assert.equal(await back.look("Price: 120"), "same");
	assert.equal(tasks(back.roomId).length, 0);
	row("a page that changes back before anybody read it is no news");

	const boots = watched("Boots");
	changeWatch(boots.roomId, boots.id, { near: "In stock" });
	await boots.look("Boots\nIn stock: 3");
	assert.equal(await boots.look("Loading"), "waits", "one look without the words may be a page that loaded half");
	assert.equal(await boots.look("Boots\nIn stock: 3"), "same");
	await boots.look("Boots\nSold out");
	assert.equal(await boots.look(), "changed", "gone at two looks in a row, they are gone");
	assert.deepEqual(boots.reads()!.came.filter(Boolean), []);
	assert.ok(boots.reads()!.went.includes("In stock: 3"));
	ends(boots.roomId, tasks(boots.roomId)[0]!.id, "succeeded");
	assert.equal(await boots.look(), "same", "which is told once");
	assert.equal(await boots.look("Boots\nIn stock: 3"), "changed", "and so is their coming back");
	row("watched words that disappear are told once a second look finds them gone");

	const shut = watched("Shut");
	(roomBrowser(shut.roomId) as any).readAside = async () => { throw new Error("Target closed"); };
	asleepForSmoke({ networkUp: () => false });
	for (let n = 1; n <= 12; n += 1) assert.equal(await shut.look(), "failed");
	assert.deepEqual([shut.now().paused, shut.now().failed], [undefined, "the page didn't open"], "no network for hours pauses no watch");
	asleepForSmoke({ networkUp: () => true });
	for (let n = 1; n <= 10; n += 1) assert.equal(await shut.look(), "failed");
	assert.deepEqual([shut.now().paused, shut.now().failures], [true, 10], "a browser that breaks at each look pauses the watch, as a page that doesn't open does");
	row("a watch whose browser breaks each time is paused and says why");

	for (const [name, { status, more }] of Object.entries({ "Monthly limit": LIMIT, "Plan limit": PLAN })) {
		const held = watched(name);
		await held.look();
		await held.look("Price: 99");
		const [task] = tasks(held.roomId);
		ends(held.roomId, task!.id, status, more);
		for (const price of ["Price: 89", "Price: 89", "Price: 79"]) await held.look(price);
		assert.deepEqual(tasks(held.roomId).map((job) => job.id), [task!.id], "the run comes back by itself, so its task stays and no other is made");
	}
	row("a run held up by a limit is still to come: its task stays, and nobody is asked twice");

	const half = watched("Half way");
	await half.look();
	await half.look("Price: 99");
	ends(half.roomId, tasks(half.roomId)[0]!.id, "failed", { ...PLAN.more, error: { ...PLAN.more.error, ai: { ...PLAN.more.error.ai, underWay: true } } });
	later(TRY_AGAIN_MS);
	assert.equal(await half.look(), "waits", "a plan's limit reached half way: not before it ends");
	later(4 * 3_600_000);
	assert.equal(await half.look(), "changed");

	const broke = watched("Broke");
	await broke.look();
	await broke.look("Price: 99");
	ends(broke.roomId, tasks(broke.roomId)[0]!.id, "failed", { reason: "execution_failed" });
	assert.equal(await broke.look(), "waits", "not at once");
	later(TRY_AGAIN_MS);
	assert.equal(await broke.look(), "changed", "but once more");
	assert.match(tasks(broke.roomId).at(-1)!.prompt, /check before you repeat anything that sends/);
	assert.deepEqual(broke.reads(), { went: ["Price: 120"], came: ["Price: 99"] });
	ends(broke.roomId, tasks(broke.roomId).at(-1)!.id, "failed", { reason: "execution_failed" });
	later(TRY_AGAIN_MS);
	assert.equal(await broke.look(), "waits", "never a third time");
	assert.equal(await broke.look("Price: 59"), "changed");
	assert.deepEqual(broke.reads(), { went: ["Price: 120"], came: ["Price: 59"] }, "the next change comes with what was never told");
	ends(broke.roomId, tasks(broke.roomId).at(-1)!.id, "failed", { reason: "stopped_by_person" });
	later(TRY_AGAIN_MS);
	assert.equal(await broke.look(), "same", "one the person stopped isn't tried again");
	row("a change whose run failed is told once more, later");

	const off = watched("Off");
	await off.look();
	await off.look("Price: 99");
	const signal = runs(off.roomId, tasks(off.roomId)[0]!.id);
	pauseWatch(off.roomId, off.id, true);
	assert.equal(signal.aborted, true, "a run under way ends");
	assert.equal(tasks(off.roomId).length, 0);
	pauseWatch(off.roomId, off.id, false);
	assert.equal(await off.look(), "changed", "what nobody was told of is told once it goes on");
	const [own] = tasks(off.roomId), inside = runs(off.roomId, own!.id);
	stopWatch(off.roomId, off.id, true);
	assert.deepEqual([inside.aborted, stillWanted(off.roomId, own!.id)], [false, true], "a run that ends its own watch still tells what it found");
	runsNow.clear();
	const gone = watched("Gone");
	await gone.look();
	let release = () => {};
	(roomBrowser(gone.roomId) as any).readAside = async () => { await new Promise<void>((open) => { release = open; }); return { title: "Shop", text: "Price: 99" }; };
	const looking = lookAtWatch(gone.roomId, gone.now(), later());
	pauseWatch(gone.roomId, gone.id, true);
	release();
	assert.equal(await looking, "waits");
	assert.equal(tasks(gone.roomId).length, 0);
	row("paused or deleted, nothing of a page is told, also where it was being read or told");

	const cut = watched("Cut");
	await cut.look();
	await cut.look("Price: 99");
	const { job: noted, ...asked } = cut.now().asked!;
	changeWatch(cut.roomId, cut.id, { asked });
	await cut.look();
	assert.deepEqual([tasks(cut.roomId).length, cut.now().asked!.job], [1, noted]);
	row("closed before a task was noted, exxperts finds it again and makes no second one");

	for (const told of [false, true]) {
		const full = watched(told ? "Full told" : "Full");
		await full.look();
		await unnoted("watches.json", () => full.look("Price: 99"));
		const [one] = tasks(full.roomId);
		if (told) ends(full.roomId, one!.id, "succeeded");
		assert.equal(await full.look(), told ? "same" : "waits");
		assert.deepEqual(tasks(full.roomId).map(({ id }) => id), [one!.id], told ? "told already, it isn't told again" : "it is still to come");
		if (told) {
			assert.equal(await full.look("Price: 89"), "changed");
			assert.deepEqual(full.reads(), { went: ["Price: 99"], came: ["Price: 89"] }, "and the next change is told against that");
		}
	}
	row("where a task can't be noted, a page's change isn't told twice");

	// ── Awaited mail ──
	const awaited = (name: string, came = 2) => {
		const roomId = newRoom(name), id = addMailWait(roomId, { name: "School", instructions: "Tell me what they want.", from: ["school"], subject: "" })!.id;
		changeMailWait(roomId, id, { came: Array.from({ length: came }, (_, at) => ({ in: "mail", id: `INBOX:7:${at + 1}` })) });
		return { roomId, id, now: () => readMailWaits(roomId).find((each) => each.id === id)!, round: () => lookForAwaitedMail(later()) };
	};
	const school = awaited("School", 12);
	await school.round();
	const [first] = tasks(school.roomId);
	assert.deepEqual([tasks(school.roomId).length, school.now().came.length, school.now().asked?.mails.length], [1, 2, 10]);
	ends(school.roomId, first!.id, LIMIT.status, LIMIT.more);
	await school.round();
	assert.deepEqual(tasks(school.roomId).map((job) => job.id), [first!.id], "held up by the monthly limit, it is still to come");
	ends(school.roomId, first!.id, "failed", { reason: "execution_failed" });
	await school.round();
	assert.equal(school.now().asked?.job, first!.id, "not at once");
	later(TRY_AGAIN_MS);
	await school.round();
	assert.equal(tasks(school.roomId).length, 1);
	assert.ok(tasks(school.roomId)[0]!.prompt.includes("INBOX:7:1, ") && /check before you repeat/.test(tasks(school.roomId)[0]!.prompt), "the same mails go once more");
	ends(school.roomId, tasks(school.roomId)[0]!.id, "succeeded");
	await school.round();
	assert.match(tasks(school.roomId)[0]!.prompt, /read_mail of the connector mail: INBOX:7:11, INBOX:7:12\./, "then the rest");
	assert.equal(school.now().came.length, 0);
	row("mails stay kept until their report landed, and go once more after a run that failed");

	const lost = awaited("Lost", 1), lines = () => tasks(lost.roomId).map(({ prompt }) => /INBOX:7:\d+/.exec(prompt)?.[0]);
	for (let n = 0; n < 2; n += 1) {
		await lost.round();
		ends(lost.roomId, tasks(lost.roomId).at(-1)!.id, "failed", { reason: "execution_failed" });
		later(TRY_AGAIN_MS);
	}
	const twice = tasks(lost.roomId)[0]!.id;
	await lost.round();
	changeMailWait(lost.roomId, lost.id, { came: [{ in: "mail", id: "INBOX:7:5" }] });
	await lost.round();
	assert.deepEqual(lines(), ["INBOX:7:1", "INBOX:7:5"], "the next mail has a task of its own, and the line of the failed one stays");
	ends(lost.roomId, twice, "succeeded");
	ends(lost.roomId, tasks(lost.roomId).at(-1)!.id, "succeeded");
	changeMailWait(lost.roomId, lost.id, { came: [{ in: "mail", id: "INBOX:7:6" }] });
	await lost.round();
	assert.deepEqual(lines(), ["INBOX:7:6"], "run again and told, its line goes like any other");
	row("a mail whose run failed twice keeps its line, with Run again, until a run of it went well");

	const paused = awaited("Paused");
	await paused.round();
	const stopped = runs(paused.roomId, tasks(paused.roomId)[0]!.id);
	pauseMailWait(paused.roomId, paused.id, true);
	assert.deepEqual([stopped.aborted, tasks(paused.roomId).length, paused.now().asked], [true, 0, undefined]);
	const deleted = awaited("Deleted");
	await deleted.round();
	removeMailWait(deleted.roomId, deleted.id);
	assert.equal(tasks(deleted.roomId).length, 0);
	const edited = awaited("Edited");
	await edited.round();
	editMailWait(edited.roomId, edited.id, { name: "School", instructions: "Put it into my calendar.", from: ["school"], subject: "" });
	await edited.round();
	assert.equal(tasks(edited.roomId).length, 1);
	assert.match(tasks(edited.roomId)[0]!.prompt, /INBOX:7:1, INBOX:7:2\.[^]*Put it into my calendar/);
	row("a paused or deleted wait tells nothing more, and what came goes by the new words after a change");

	const closed = awaited("Closed");
	await closed.round();
	const { job: _made, ...left } = closed.now().asked!;
	changeMailWait(closed.roomId, closed.id, { asked: left });
	await closed.round();
	assert.equal(tasks(closed.roomId).length, 1);
	const changed = awaited("Changed");
	await changed.round();
	const { job: _set, ...notNoted } = changed.now().asked!;
	changeMailWait(changed.roomId, changed.id, { asked: notNoted });
	editMailWait(changed.roomId, changed.id, { name: "Bank", instructions: "Tell me.", from: ["bank"], subject: "" });
	assert.deepEqual([tasks(changed.roomId).length, changed.now().asked, changed.now().came], [0, undefined, []], "it waits for somebody else now, and is asked about the old mails");
	const twin = addMailWait(closed.roomId, { name: "School", instructions: "Count them.", from: ["kita"], subject: "" })!.id;
	changeMailWait(closed.roomId, twin, { came: [{ in: "mail", id: "INBOX:7:9" }] });
	await closed.round();
	assert.equal(tasks(closed.roomId).length, 2, "another wait of the same name doesn't hold it up");
	row("closed before the task was noted, no mail is lost and none told twice");

	/** The disk refuses `file` once, at the first read after the room's next task was set. */
	const unreadOnceAsked = async (roomId: string, file: string, during: () => Promise<unknown>) => {
		const real = fs.readFileSync, before = tasks(roomId).length;
		let refused = 0;
		fs.readFileSync = ((name: any, ...rest: any[]) => {
			if (refused === 0 && String(name).endsWith(file) && String(name).includes(roomId) && tasks(roomId).length > before) {
				refused += 1;
				throw Object.assign(new Error("EMFILE: too many open files"), { code: "EMFILE" });
			}
			return (real as any)(name, ...rest);
		}) as typeof fs.readFileSync;
		try { await during(); } catch { /* the round says it in the log */ } finally { fs.readFileSync = real; }
		assert.equal(refused, 1, `${file} was never read after the task was set`);
	};
	const unread = awaited("Unread");
	await unreadOnceAsked(unread.roomId, "mail-waits.json", unread.round);
	const [only] = tasks(unread.roomId);
	await unread.round();
	assert.deepEqual([tasks(unread.roomId).map(({ id }) => id), unread.now().asked?.job, unread.now().came], [[only!.id], only!.id, []], "the same mails are given to a second task");
	ends(unread.roomId, only!.id, "succeeded");
	await unread.round();
	assert.equal(unread.now().asked, undefined);
	const missed = awaited("Missed");
	await unreadOnceAsked(missed.roomId, "mail-waits.json", missed.round);
	ends(missed.roomId, tasks(missed.roomId)[0]!.id, "succeeded");
	removePersistentRoomScheduleJob(missed.roomId, { jobId: tasks(missed.roomId)[0]!.id });
	await missed.round();
	await missed.round();
	assert.deepEqual([tasks(missed.roomId).length, missed.now().asked], [0, undefined], "one that ran and was deleted before it was noted holds up the next mails for good");
	const shelf = watched("Shelf");
	await shelf.look();
	await unreadOnceAsked(shelf.roomId, "watches.json", () => shelf.look("Price: 99"));
	const [told] = tasks(shelf.roomId);
	await shelf.look();
	assert.deepEqual([tasks(shelf.roomId).map(({ id }) => id), shelf.now().asked?.job, shelf.now().told.length], [[told!.id], told!.id, 1]);
	row("a list that can't be read right after its task was set makes no second task, of a mail or a page");

	const ADDRESS = "anna.becker@example.com", PASSWORD = "sample-app-password";
	const service = await startMailStandIn({ address: ADDRESS, password: PASSWORD });
	try {
		const [imap, smtp] = [service.imapPort, service.smtpPort].map((port) => ({ host: "127.0.0.1", port, security: "none" }));
		const account = await connectMail({ address: ADDRESS, password: PASSWORD, servers: { imap, smtp }, may: "read" });
		assert.ok(account.ok, JSON.stringify(account));
		const byMail = newRoom("By mail"), ask = { name: "School", instructions: "Tell me.", from: ["school"], subject: "" };
		grantPersistentRoomMcpConnector(byMail, account.name, [account.name]);
		const mailOn = roomMailAccounts(byMail, await ownConnectorEntries());
		assert.deepEqual(mailOn, [account.name]);
		const comes = (subject: string, at: number) => service.addMessage({ from: "Linden School <office@linden-school.example.org>", to: ADDRESS, subject, date: at, text: "Hello." } as never);
		const news = (id: string) => { const wait = readMailWaits(byMail).find((each) => each.id === id)!; return [...wait.came, ...wait.asked?.mails ?? []].length; };
		const real = Date.now, HOUR = 3_600_000;
		let made: string[];
		comes("Two hours ago", real() - 2 * HOUR);
		// All of it an hour ago, and exxperts closed before the first look.
		Date.now = () => real() - HOUR;
		try {
			made = ["School", "Paused"].map((name) => addMailWait(byMail, { ...ask, name }, undefined, mailOn)!.id);
			pauseMailWait(byMail, made[1]!, true);
			pauseMailWait(byMail, made[1]!, false, mailOn);
			made.push(addMailWait(byMail, { ...ask, name: "Without mail" })!.id);
		} finally {
			Date.now = real;
		}
		comes("Half an hour ago", real() - HOUR / 2);
		await lookForAwaitedMail();
		assert.deepEqual(made.map(news), [1, 1, 0], "the mail that came meanwhile is missed, or one is told of that came before the wait, or before the room had the account");
	} finally {
		await service.close();
	}
	row("a wait counts from when it was made or went on, also where the first look comes much later");
	const full = awaited("Full mail", 1);
	await unnoted("mail-waits.json", full.round);
	const [one] = tasks(full.roomId);
	ends(full.roomId, one!.id, "succeeded");
	for (let n = 0; n < 3; n += 1) await full.round();
	assert.deepEqual([tasks(full.roomId).filter(({ id }) => id !== one!.id), full.now().came, full.now().asked], [[], [], undefined]);
	row("nor is a mail whose task couldn't be noted");
} finally {
	fs.rmSync(path.dirname(home), { recursive: true, force: true });
}
console.log("watched news smoke passed");
process.exit(0);
