// A room's scheduled tasks as a person at the page meets them, against a real
// server and a real scheduled run:
//
// - Escape in a new task with nothing written ends it, and settings stay open;
//   with words in it the first Escape keeps them and says they aren't saved,
//   more words take that line away, and a second Escape in a row, or Cancel,
//   leaves; words an Escape kept can still be saved; an Escape in the task's
//   window leaves the room's name being changed behind it as it was, and a
//   phone's list of pages closes settings;
// - a task's switch turns it off and on again, each saved, and opening the task
//   and leaving its window with Cancel leaves it on;
// - a task that finishes in a room she isn't in puts Answer ready on that
//   room's row, with no reload and nothing clicked: while she stays on Rooms
//   after saving that room's first task there, and from inside another room; a
//   room with no finished task has no mark;
// - on the Scheduled page, in a list of three, each row opens its own task, and
//   its switch, its menu and its room's name do what they say, by mouse, by
//   keyboard and by touch; a task switched off leaves the week;
// - the task's window sends only what she changed, so a change made elsewhere
//   meanwhile stays; a one-time task she switched off stays off when given a
//   new time, and one that ran, or whose time went by while its room was
//   archived, runs at the new one; a move whose answer is lost deletes nothing
//   that may be the task's only copy, and says so when it can't tell; a moved
//   copy is switched on only once the old one is surely gone, so at most one
//   of them runs, and the window saves nothing more, by keyboard either; a
//   move from a window opened before the task changed elsewhere deletes
//   nothing and copies nothing, and a copy changed meanwhile in its new room
//   stays; a new task whose answer is lost after it was made says it may not
//   be saved, never just to try again, and keeps its room, so Create again
//   makes it once, there, and a refusal there makes it in no other room.
import fs from "node:fs";
import path from "node:path";
import { chromium, type Browser, type Page, type Request } from "playwright";
import { ANSWER_READY_MARK } from "../../web-ui/src/turn-running-words.js";
import { agentsRoot, assert, baseUrl, MODEL, openRoom, requestJson, startRoomStateServer, stopRoomStateServer, waitUntil } from "./room-state-setup.js";
import { closeBrowser } from "./smoke-close-context.js";
import { openAppHome, openRoomSettings } from "./smoke-open-app.js";
import { keepARoute } from "./smoke-keep-route.js";
import { TASK_CHANGED_MEANWHILE_LINE, TASK_CREATED_THEN_GONE_LINE, TASK_IN_BOTH_ROOMS_LINE, TASK_IN_BOTH_ROOMS_ON_LINE, TASK_MAYBE_NOT_SAVED_LINE, TASK_MOVED_MAYBE_OFF_LINE, TASK_STILL_HERE_COPY_GONE_LINE, TASK_TOO_LATE_TO_RETRY_LINE } from "../../web-ui/src/components/scheduled-tasks.js";

{
	const executable = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!executable || !fs.existsSync(executable)) {
		console.log("scheduled-task-page-ui-smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const TASK_ROOM = "Task Room";
const OPEN_ROOM = "Open Room";
const LATER_ROOM = "Later Room";
const IDLE_ROOM = "Idle Room";
const NAME = "Morning brief";
const PROMPT = "Summarise what changed since yesterday.";
// How long no move may start after a key that must start none: twice a move held back half a second, which a single look
// right after the key misses and this catches on a loaded computer too.
const MOVE_QUIET_MS = 1000;

const cardOf = (page: Page, room: string) => page.locator(".persistent-agent-card").filter({ has: page.getByRole("heading", { name: room, exact: true }) });
const marksOf = (page: Page, room: string) => page.locator("a.rooms-sidebar-row").filter({ hasText: room }).locator(".rooms-sidebar-mark");

async function checkEscape(page: Page, roomId: string): Promise<void> {
	await openRoomSettings(cardOf(page, TASK_ROOM));
	const settings = page.locator(".settings-dialog");
	await settings.locator(".settings-dialog-nav-item").filter({ hasText: /^Scheduled$/ }).click();
	const form = taskWindow(page);
	const name = form.getByLabel("Name", { exact: true });
	const prompt = form.locator("textarea");
	const unsaved = form.getByRole("status");
	const start = async () => {
		await settings.getByRole("button", { name: "New task" }).click();
		await name.waitFor();
	};
	const left = async (how: string) => {
		await form.waitFor({ state: "detached", timeout: 5_000 });
		assert(await settings.isVisible(), `${how}: settings stay open`);
	};
	const kept = async (how: string, words: string) => {
		await unsaved.waitFor({ timeout: 5_000 }).catch(() => undefined);
		assert(await settings.isVisible() && await form.isVisible(), `${how}: the task and settings stay open`);
		assert(await prompt.inputValue() === words, `${how}: the words are kept, got ${JSON.stringify(await prompt.inputValue())}`);
		assert(await unsaved.isVisible(), `${how}: a line says they aren't saved`);
	};

	await start();
	assert(await form.getByRole("button", { name: /^Room:/ }).count() === 0, "in a room's settings there is no room to choose");
	await prompt.fill(PROMPT);
	await prompt.press("Escape");
	await kept("Escape with words in it", PROMPT);
	await prompt.press("End");
	await prompt.pressSequentially(" Be brief.");
	assert(await unsaved.count() === 0, "more words take the line away");
	await prompt.press("Escape");
	await kept("Escape after more words", `${PROMPT} Be brief.`);
	await prompt.press("Escape");
	await left("a second Escape in a row");

	await start();
	await name.press("Escape");
	await left("Escape with nothing written");

	const rename = settings.getByRole("button", { name: "Rename room" });
	// The name is on General: the renaming is begun there, and found as it was there after the task's window.
	const go = (label: string) => settings.locator(".settings-dialog-nav-item").filter({ hasText: new RegExp(`^${label}$`) }).click();
	await go("General");
	await rename.click();
	await settings.getByLabel("Room name").fill("Another name");
	await go("Scheduled");
	await start();
	await prompt.fill(PROMPT);
	await prompt.press("Escape");
	await kept("Escape over a renaming", PROMPT);
	await prompt.press("Escape");
	await left("a second Escape over a renaming");
	await go("General");
	assert(await settings.getByLabel("Room name").inputValue() === "Another name", "Escape in the task's window leaves the room's new name as it was");
	await settings.getByLabel("Room name").press("Escape");
	await rename.waitFor({ timeout: 5_000 }).catch(() => { throw new Error("Escape in the room's name ends the renaming"); });
	await go("Scheduled");

	await start();
	await prompt.fill(PROMPT);
	await form.getByRole("button", { name: "Cancel" }).click();
	await left("Cancel");

	await start();
	await name.fill(NAME);
	await prompt.fill(PROMPT);
	await prompt.press("Escape");
	await kept("Escape before saving", PROMPT);
	await form.getByRole("button", { name: "Create" }).click();
	await left("Create");
	await settings.getByText(NAME, { exact: true }).first().waitFor();
	console.log("  ok  Escape keeps a new task's words once, a second one or Cancel leaves, and settings stay open");

	// The task's switch saves each press; its window, opened and left with Cancel, changes nothing.
	const task = settings.locator(".settings-row").filter({ hasText: NAME });
	const enabled = task.getByRole("switch", { name: NAME, exact: true });
	const stored = async () => ((await requestJson(`/api/persistent-agents/${roomId}/schedules`)).body.jobs as Array<{ name: string; enabled: boolean }>).find((job) => job.name === NAME)?.enabled;
	assert(await enabled.isChecked() && await stored() === true, "a new task is on, and its switch says so");
	for (const on of [false, true]) {
		await enabled.click();
		await waitUntil(async () => await stored() === on && await enabled.isChecked() === on && await enabled.isEnabled(), `the switch turns the task ${on ? "on" : "off"} and it stays saved`);
	}
	await task.locator(".room-task-open").click();
	await form.waitFor();
	await form.getByRole("button", { name: "Cancel", exact: true }).click();
	await left("Cancel in a task's window");
	assert(await enabled.isChecked() && await stored() === true, "Cancel leaves the task on");
	await settings.locator(".settings-dialog-close").first().click();
	await settings.waitFor({ state: "detached" });
	console.log("  ok  a task's switch turns it off and on again, each saved, and Cancel in its window leaves it on");
}

/** On a phone, Escape is for what shows: the task's window, then the list of pages. */
async function checkPhoneList(page: Page): Promise<void> {
	await openRoomSettings(cardOf(page, TASK_ROOM));
	const settings = page.locator(".settings-dialog");
	await settings.locator(".settings-dialog-nav-item").filter({ hasText: /^Scheduled$/ }).click();
	await settings.getByRole("button", { name: "New task" }).click();
	await taskWindow(page).waitFor();
	await page.keyboard.press("Escape");
	await taskWindow(page).waitFor({ state: "detached", timeout: 5_000 });
	assert(await settings.isVisible(), "Escape in a phone's task window leaves settings open");
	await settings.locator(".settings-dialog-back").click();
	await page.keyboard.press("Escape");
	await settings.waitFor({ state: "detached", timeout: 5_000 }).catch(() => { throw new Error("Escape on a phone's list of pages closes settings"); });
	await openRoomSettings(cardOf(page, TASK_ROOM));
	// Settings open on the page they showed last: the list first, then General, where the name is.
	const nav = settings.locator(".settings-dialog-nav-item");
	const back = settings.locator(".settings-dialog-back");
	if (await back.isVisible()) await back.click();
	await nav.filter({ hasText: /^General$/ }).click();
	await settings.getByRole("button", { name: "Rename room" }).click();
	const roomName = settings.getByLabel("Room name");
	await roomName.fill("Another name");
	await back.click();
	await nav.filter({ hasText: /^Scheduled$/ }).click();
	await roomName.waitFor({ state: "hidden" });
	await page.keyboard.press("Escape");
	await nav.filter({ hasText: /^General$/ }).waitFor({ timeout: 5_000 }).catch(() => { throw new Error("Escape on a phone's page goes back to the list"); });
	await nav.filter({ hasText: /^General$/ }).click();
	await roomName.waitFor({ timeout: 5_000 }).catch(() => { throw new Error("General still has the name begun there"); });
	assert(await roomName.inputValue() === "Another name", "the name begun on General is kept");
	console.log("  ok  on a phone, Escape is for what shows: the list closes settings, a page goes back to the list, and nothing out of sight takes it");
}

/**
 * On a phone with the keyboard open, the task window's Instructions stay in place inside the window, while a room's
 * message box still rides up with the keyboard. The lift is set as phone-viewport.ts sets it from the keyboard.
 */
async function checkPhoneKeyboard(page: Page): Promise<void> {
	const lift = (px: number) => page.evaluate((value) => document.documentElement.style.setProperty("--phone-keyboard-lift", `${value}px`), px);
	// Settings may still be open from the check before, on the page it showed last: back to the list of pages first.
	const settings = page.locator(".settings-dialog");
	if (!await settings.isVisible()) await openRoomSettings(cardOf(page, TASK_ROOM));
	if (await settings.locator(".settings-dialog-back").isVisible()) await settings.locator(".settings-dialog-back").click();
	await settings.locator(".settings-dialog-nav-item").filter({ hasText: /^Scheduled$/ }).click();
	await settings.getByRole("button", { name: "New task" }).click();
	const form = taskWindow(page);
	await form.waitFor();
	await form.getByLabel("Name", { exact: true }).focus();
	await lift(300);
	const box = form.locator(".sched-box");
	const read = await box.evaluate((one) => {
		const fields = one.closest(".sched-fields")!.getBoundingClientRect(), own = one.getBoundingClientRect();
		return { transform: getComputedStyle(one).transform, inside: own.top >= fields.top && own.top < fields.bottom };
	});
	assert(read.transform === "none" && read.inside, `with the keyboard open, Instructions stay in place in the window, got ${JSON.stringify(read)}`);
	const instructions = form.locator("textarea");
	await instructions.fill("Summarize the news.");
	assert(await instructions.inputValue() === "Summarize the news.", "and take what is typed");
	await lift(0);
	await openAppHome(page, baseUrl);
	// The neighbour: in a room, the message box rides up with the keyboard.
	// Not the room the desktop page holds open.
	await cardOf(page, IDLE_ROOM).getByRole("link").click();
	const chat = page.locator(".composer textarea");
	await chat.waitFor();
	await chat.focus();
	await lift(300);
	await page.waitForFunction(() => getComputedStyle(document.querySelector(".composer")!).transform === "matrix(1, 0, 0, 1, 0, -300)", undefined, { timeout: 5_000 }).catch(() => { throw new Error("a room's message box rides up with the keyboard"); });
	await lift(0);
	console.log("  ok  on a phone with the keyboard open, a task's Instructions stay in place and take what is typed, and a room's message box still rides up");
}

const taskWindow = (page: Page) => page.getByRole("dialog", { name: /scheduled task$/ });
const rowOf = (page: Page, task: string) => page.locator(".task-row").filter({ has: page.getByRole("button", { name: task, exact: true }) });

/** The Scheduled page with a task in each of three rooms. `act` is how the person presses: a click, or a tap. */
async function checkRows(page: Page, rooms: ReadonlyArray<{ room: string; id: string; task: string }>, act: "click" | "tap"): Promise<void> {
	const openScheduled = async () => {
		await page.evaluate(() => { location.hash = "#/scheduled"; });
		await page.locator(".task-row").nth(rooms.length - 1).waitFor();
	};
	const stored = async (id: string) => (await requestJson(`/api/persistent-agents/${id}/schedules`)).body.jobs[0];
	await openScheduled();
	for (const { room, id, task } of rooms) {
		const row = rowOf(page, task);
		// Anywhere on the row that isn't something else: its time.
		const when = (await row.locator(".task-when").boundingBox())!;
		const at = [when.x + 8, when.y + when.height / 2] as const;
		if (act === "tap") await page.touchscreen.tap(...at); else await page.mouse.click(...at);
		await taskWindow(page).waitFor();
		assert(await taskWindow(page).getByLabel("Name", { exact: true }).inputValue() === task, `the row of ${task} opens ${task}`);
		await page.keyboard.press("Escape");
		await taskWindow(page).waitFor({ state: "detached" });

		const onOff = row.getByRole("switch");
		await onOff[act]();
		await waitUntil(async () => (await stored(id)).enabled === false, `the switch of ${task} turns it off`);
		await waitUntil(async () => await page.locator(".week-run").filter({ hasText: task }).count() === 0, `${task}, switched off, leaves the week`);
		await page.waitForFunction((name) => !document.querySelector<HTMLInputElement>(`[role="switch"][aria-label="${name}"]`)!.disabled, task);
		await onOff[act]();
		await waitUntil(async () => (await stored(id)).enabled === true, `the switch of ${task} turns it on`);
		await waitUntil(async () => await page.locator(".week-run").filter({ hasText: task }).count() > 0, `${task}, switched on, is in the week`);
		assert(await taskWindow(page).count() === 0, "a switch opens no task");

		await row.getByRole("button", { name: "More", exact: true })[act]();
		await page.getByRole("menuitem", { name: "Delete" })[act]();
		await row.getByRole("button", { name: "Keep" })[act]();
		assert((await stored(id)).name === task, `${task} is kept`);

		await row.getByRole("button", { name: room, exact: true })[act]();
		await page.waitForURL((url) => url.hash === `#/room/${id}`);
		await openScheduled();
	}
	console.log(`  ok  in a list of three, every row's task, switch, menu and room answer a ${act}`);
}

/** The same by keyboard, and a task deleted from its row's menu. */
async function checkRowKeys(page: Page, { id, task }: { id: string; task: string }): Promise<void> {
	const row = rowOf(page, task), opener = row.getByRole("button", { name: task, exact: true });
	await opener.focus();
	await page.keyboard.press("Enter");
	await taskWindow(page).waitFor();
	await page.keyboard.press("Escape");
	await taskWindow(page).waitFor({ state: "detached" });
	assert(await opener.evaluate((one) => one === document.activeElement), "a closed task gives the focus back to its row");
	await row.getByRole("button", { name: "More", exact: true }).focus();
	await page.keyboard.press("Enter");
	await page.getByRole("menuitem", { name: "Edit" }).waitFor();
	await page.keyboard.press("Escape");
	await page.getByRole("menuitem", { name: "Edit" }).waitFor({ state: "detached" });
	await page.keyboard.press("Enter");
	await page.getByRole("menuitem", { name: "Delete" }).click();
	await row.getByRole("button", { name: "Delete", exact: true }).click();
	await row.waitFor({ state: "detached" });
	assert((await requestJson(`/api/persistent-agents/${id}/schedules`)).body.jobs.length === 0, `${task} is deleted`);
	console.log("  ok  a row's task and menu open by keyboard, and Delete deletes after it has asked");
}

/** What the task's window writes, against what is stored and what else changed it. */
async function checkWindowWrites(page: Page, ids: Record<string, string>): Promise<void> {
	const failed: string[] = [];
	const part = async (name: string, work: () => Promise<void>) => {
		try {
			await work();
			console.log(`  ok  ${name}`);
		} catch (error) {
			const where = String((error as Error)?.stack ?? "").split("\n").find((line) => line.includes("scheduled-task-page-ui-smoke.ts"))?.trim() ?? "";
			failed.push(`${name}: ${error instanceof Error ? error.message : error} ${where}`);
			await page.unrouteAll();
		}
	};
	const jobsOf = async (id: string): Promise<any[]> => (await requestJson(`/api/persistent-agents/${id}/schedules`)).body.jobs;
	const jobOf = async (id: string, task: string) => (await jobsOf(id)).find((job) => job.name === task);
	const open = async (task: string, done = false) => {
		// Read afresh: the same address again is only a hash, so the page is loaded again too.
		await page.goto(`${baseUrl}/#/scheduled`);
		await page.reload();
		await page.locator(".task-row").first().waitFor();
		// A finished one may be folded away under Done.
		if (done && await rowOf(page, task).count() === 0 && await page.locator(".sched-fold").count()) await page.locator(".sched-fold").click();
		await rowOf(page, task).getByRole("button", { name: task, exact: true }).click();
		await taskWindow(page).waitFor();
		return taskWindow(page);
	};
	const sent: Record<string, unknown>[] = [];
	page.on("request", (request) => { if (request.method() === "PATCH" && request.url().includes("/schedules/")) sent.push(JSON.parse(request.postData() ?? "{}")); });
	const at = new Date(Date.now() + 86_400_000), tomorrow = `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`;
	const retime = async (form: Awaited<ReturnType<typeof open>>, time = "09:30", dated = true) => {
		if (dated) await form.getByLabel("Day", { exact: true }).fill(tomorrow);
		await form.getByLabel("Time", { exact: true }).fill(time);
		await form.getByRole("button", { name: "Save" }).click();
		await form.waitFor({ state: "detached" });
	};

	const once = async (name: string, schedule: string, enabled: boolean) => {
		const saved = await requestJson(`/api/persistent-agents/${ids[IDLE_ROOM]}/schedules`, { method: "POST", body: JSON.stringify({ name, type: "once", schedule, prompt: PROMPT, enabled }) });
		assert(saved.status === 201, `the task ${name} should save, got ${saved.status}`);
		return saved.body.job;
	};
	// A move whose answer is lost: the room it left is asked, and nothing is deleted on a guess.
	// `reaches`: the delete was done before its answer was lost, or never got there.
	const move = async (task: string, from: string, to: string, { reaches, checkFails }: { reaches: boolean; checkFails: boolean }) => {
		const fromId = ids[from]!, jobId = (await jobOf(fromId, task)).id;
		// By its path: the delete names the version it copied in its query.
		await page.route((url) => url.pathname === `/api/persistent-agents/${fromId}/schedules/${jobId}`, async (route) => {
			if (route.request().method() !== "DELETE") return route.continue();
			if (reaches) await route.fetch();
			await route.abort("connectionreset");
		});
		if (checkFails) await page.route(`**/api/persistent-agents/${fromId}/schedules`, (route) => route.request().method() === "GET" ? route.abort("connectionreset") : route.continue());
		const form = await open(task);
		await form.getByRole("button", { name: /^Room:/ }).click();
		await page.getByRole("menuitemradio", { name: to, exact: true }).click();
		await form.getByRole("button", { name: "Save" }).click();
		return form;
	};

	await part("the task's window sends only what she changed, and a change made elsewhere meanwhile stays", async () => {
		const form = await open("Task number 1");
		await form.getByLabel("Name", { exact: true }).fill("Task number one");
		const job1 = await jobOf(ids[TASK_ROOM]!, "Task number 1");
		await requestJson(`/api/persistent-agents/${ids[TASK_ROOM]}/schedules/${job1.id}`, { method: "PATCH", body: JSON.stringify({ prompt: "Changed elsewhere." }) });
		sent.length = 0;
		await form.getByRole("button", { name: "Save" }).click();
		await form.waitFor({ state: "detached" });
		const renamed = await jobOf(ids[TASK_ROOM]!, "Task number one");
		assert(JSON.stringify(sent) === JSON.stringify([{ name: "Task number one" }]), `only the name is sent, got ${JSON.stringify(sent)}`);
		assert(renamed?.prompt === "Changed elsewhere.", `the change made elsewhere stays, got ${JSON.stringify(renamed?.prompt)}`);
	});

	// One-time, and three ways to be at rest: she switched it off, it ran, or its time went by while its room was archived.
	await part("a one-time task she switched off, given a new time, stays off", async () => {
		await once("Switched off", "+2d", false);
		await retime(await open("Switched off"));
		const stored = await jobOf(ids[IDLE_ROOM]!, "Switched off");
		assert(stored.enabled === false && stored.nextRunAt.startsWith(tomorrow), `a one-time task she switched off has its new time and stays off, got ${stored.enabled} at ${stored.nextRunAt}`);
	});
	await part("a one-time task that ran, or whose time went by while its room was archived, runs at its new time", async () => {
		const ran = await once("Ran once", "+1s", true);
		await waitUntil(async () => (await requestJson(`/api/persistent-agents/${ids[IDLE_ROOM]}/background-runs?scheduleId=${ran.id}`)).body.runs?.some((run: any) => run.status === "succeeded"), "the one-time task runs", 90_000);
		await retime(await open("Ran once", true));
		let stored = await jobOf(ids[IDLE_ROOM]!, "Ran once");
		assert(stored.enabled === true && stored.nextRunAt.startsWith(tomorrow), `a one-time task that ran is on at its new time, got ${stored.enabled} at ${stored.nextRunAt}`);
		const missed = await once("Went by", "+2d", true);
		// As restoring an archived room leaves a one-time task whose time went by meanwhile.
		const file = path.join(path.dirname(agentsRoot), "persistent-room-schedules", ids[IDLE_ROOM]!, "schedules.json");
		const store = JSON.parse(fs.readFileSync(file, "utf-8"));
		Object.assign(store.jobs.find((job: any) => job.id === missed.id), { enabled: false, lastStatus: "missed", nextRunAt: new Date(Date.now() - 60_000).toISOString() });
		fs.writeFileSync(file, JSON.stringify(store));
		await retime(await open("Went by", true));
		stored = await jobOf(ids[IDLE_ROOM]!, "Went by");
		assert(stored.enabled === true && stored.nextRunAt.startsWith(tomorrow), `a one-time task whose time went by while its room was archived is on at its new time, got ${stored.enabled} at ${stored.nextRunAt}`);
	});
	await part("a task whose time went by, switched off by her after a new time, stays off at the next new time", async () => {
		const went = await jobOf(ids[IDLE_ROOM]!, "Went by");
		await requestJson(`/api/persistent-agents/${ids[IDLE_ROOM]}/schedules/${went.id}`, { method: "PATCH", body: JSON.stringify({ enabled: false }) });
		await retime(await open("Went by", true), "10:15");
		const stored = await jobOf(ids[IDLE_ROOM]!, "Went by");
		assert(stored.enabled === false && stored.nextRunAt.startsWith(tomorrow), `a task she switched off stays off at its next new time, got ${stored.enabled} at ${stored.nextRunAt}`);
	});
	await part("a daily task whose runs were skipped while its room was archived, switched off by her, stays off at a new time", async () => {
		await addTask(ids[IDLE_ROOM]!, "Skipped daily", "cron", "0 0 7 * * *");
		// As restoring an archived room marks a daily task whose runs were skipped meanwhile; she then switches it off.
		const file = path.join(path.dirname(agentsRoot), "persistent-room-schedules", ids[IDLE_ROOM]!, "schedules.json");
		const store = JSON.parse(fs.readFileSync(file, "utf-8"));
		Object.assign(store.jobs.find((job: any) => job.name === "Skipped daily"), { enabled: false, lastStatus: "missed" });
		fs.writeFileSync(file, JSON.stringify(store));
		await retime(await open("Skipped daily"), "10:15", false);
		const stored = await jobOf(ids[IDLE_ROOM]!, "Skipped daily");
		assert(stored.enabled === false && stored.schedule === "0 15 10 * * *", `a daily task she switched off stays off at its new time, got ${stored.enabled} at ${stored.schedule}`);
	});
	await part("a window opened on a task whose time went by doesn't switch it on once she has given it a new time and switched it off elsewhere", async () => {
		const missed = await once("Stale window", "+2d", true);
		const file = path.join(path.dirname(agentsRoot), "persistent-room-schedules", ids[IDLE_ROOM]!, "schedules.json");
		const store = JSON.parse(fs.readFileSync(file, "utf-8"));
		Object.assign(store.jobs.find((job: any) => job.id === missed.id), { enabled: false, lastStatus: "missed", nextRunAt: new Date(Date.now() - 60_000).toISOString() });
		fs.writeFileSync(file, JSON.stringify(store));
		const form = await open("Stale window", true);
		// Meanwhile, in another window: a new time, then Off.
		const elsewhere = `/api/persistent-agents/${ids[IDLE_ROOM]}/schedules/${missed.id}`;
		assert((await requestJson(elsewhere, { method: "PATCH", body: JSON.stringify({ type: "once", schedule: new Date(Date.now() + 3 * 86_400_000).toISOString() }) })).status === 200, "the other window gives it a new time");
		assert((await requestJson(elsewhere, { method: "PATCH", body: JSON.stringify({ enabled: false }) })).status === 200, "and switches it off");
		await retime(form, "11:45");
		const stored = await jobOf(ids[IDLE_ROOM]!, "Stale window");
		assert(stored.enabled === false && stored.nextRunAt.startsWith(tomorrow), `a task switched off elsewhere stays off at the time this window gives it, got ${stored.enabled} at ${stored.nextRunAt}`);
	});
	await part("a window opened on a task whose time went by doesn't switch it on once she has switched it off elsewhere, with no new time", async () => {
		const missed = await once("Off elsewhere", "+2d", true);
		const file = path.join(path.dirname(agentsRoot), "persistent-room-schedules", ids[IDLE_ROOM]!, "schedules.json");
		const store = JSON.parse(fs.readFileSync(file, "utf-8"));
		Object.assign(store.jobs.find((job: any) => job.id === missed.id), { enabled: false, lastStatus: "missed", nextRunAt: new Date(Date.now() - 60_000).toISOString() });
		fs.writeFileSync(file, JSON.stringify(store));
		const form = await open("Off elsewhere", true);
		// Meanwhile, from a row that still showed it on: Off, and nothing else.
		assert((await requestJson(`/api/persistent-agents/${ids[IDLE_ROOM]}/schedules/${missed.id}`, { method: "PATCH", body: JSON.stringify({ enabled: false }) })).status === 200, "it is switched off elsewhere");
		await retime(form, "11:45");
		const stored = await jobOf(ids[IDLE_ROOM]!, "Off elsewhere");
		assert(stored.enabled === false && stored.nextRunAt.startsWith(tomorrow), `a task switched off elsewhere stays off at the time this window gives it, got ${stored.enabled} at ${stored.nextRunAt}`);
	});
	for (const name of ["Switched off", "Ran once", "Went by", "Skipped daily", "Stale window", "Off elsewhere"]) {
		const job = await jobOf(ids[IDLE_ROOM]!, name);
		if (job) await requestJson(`/api/persistent-agents/${ids[IDLE_ROOM]}/schedules/${job.id}`, { method: "DELETE" });
	}

	await part("a move whose answer is lost, and which the room it left shows done, keeps the moved task", async () => {
		const form = await move("Task number 3", IDLE_ROOM, LATER_ROOM, { reaches: true, checkFails: false });
		await Promise.race([form.waitFor({ state: "detached" }), form.getByRole("alert").waitFor()]);
		await page.unrouteAll();
		const moved = await jobOf(ids[LATER_ROOM]!, "Task number 3");
		assert(moved !== undefined, "a move whose answer was lost, and which the room it left shows done, keeps the moved task");
		assert(moved.enabled === true, "switched on, as it was before the move");
		assert((await jobOf(ids[IDLE_ROOM]!, "Task number 3")) === undefined, "and the room it left has it no more");
		assert(await form.count() === 0, "and the window closes, the move done");
	});
	await part("a move whose answer is lost, and whose room it left can't be read, keeps both and says so", async () => {
		// Where the move before left it, or made again if that move lost it.
		if (!await jobOf(ids[LATER_ROOM]!, "Task number 3") && !await jobOf(ids[IDLE_ROOM]!, "Task number 3")) await addTask(ids[LATER_ROOM]!, "Task number 3", "cron", "0 0 10 * * *");
		const from = (await jobOf(ids[LATER_ROOM]!, "Task number 3")) ? LATER_ROOM : IDLE_ROOM, to = from === LATER_ROOM ? IDLE_ROOM : LATER_ROOM;
		const form = await move("Task number 3", from, to, { reaches: true, checkFails: true });
		await form.getByRole("alert").filter({ hasText: TASK_IN_BOTH_ROOMS_LINE }).waitFor({ timeout: 10_000 }).catch(() => { throw new Error(`a move that can't be told says "${TASK_IN_BOTH_ROOMS_LINE}"`); });
		assert(await form.getByRole("button", { name: "Save" }).isDisabled(), "and it can't be saved again");
		assert((await jobOf(ids[to]!, "Task number 3")) !== undefined, "a move that can't be told keeps the moved task");
		// Nor by keyboard: another copy would be one more task that runs.
		const another = page.waitForRequest((request) => request.method() === "POST" && /\/schedules$/.test(request.url()), { timeout: 3_000 }).then(() => true, () => false);
		await form.locator("textarea").press("Control+Enter");
		assert(!await another, "and Ctrl+Enter saves no other copy");
		assert((await jobsOf(ids[to]!)).filter((job) => job.name === "Task number 3").length === 1, "the room it went to has one copy");
		await page.unrouteAll();
		await form.getByRole("button", { name: "Cancel" }).click();
	});
	await part("a move whose delete never got there, and whose room it left can't be read, leaves one task that runs, and the page shows which", async () => {
		await addTask(ids[IDLE_ROOM]!, "Moved daily", "cron", "0 0 7 * * *");
		const form = await move("Moved daily", IDLE_ROOM, LATER_ROOM, { reaches: false, checkFails: true });
		await form.getByRole("alert").filter({ hasText: TASK_IN_BOTH_ROOMS_LINE }).waitFor({ timeout: 10_000 }).catch(() => { throw new Error(`a move that can't be told says "${TASK_IN_BOTH_ROOMS_LINE}"`); });
		await page.unrouteAll();
		const left = await jobOf(ids[IDLE_ROOM]!, "Moved daily"), copy = await jobOf(ids[LATER_ROOM]!, "Moved daily");
		assert(left !== undefined && copy !== undefined, "both rooms have it, as the line says");
		assert(left.enabled === true && copy.enabled === false, `only the one it left runs, got left ${left.enabled}, copy ${copy.enabled}`);
		await form.getByRole("button", { name: "Cancel" }).click();
		await form.waitFor({ state: "detached" });
		const switches = page.getByRole("switch", { name: "Moved daily", exact: true });
		await waitUntil(async () => await switches.count() === 2, "the list shows both");
		const on = await switches.evaluateAll((all) => all.filter((one) => (one as HTMLInputElement).checked).length);
		assert(on === 1, `the list shows one of them switched on, got ${on}`);
		for (const id of [ids[IDLE_ROOM]!, ids[LATER_ROOM]!]) for (const job of (await jobsOf(id)).filter((one) => one.name === "Moved daily")) await requestJson(`/api/persistent-agents/${id}/schedules/${job.id}`, { method: "DELETE" });
	});
	await part("a move whose delete got no answer, while the room it left still lists the task, keeps the copy when that delete lands late", async () => {
		await addTask(ids[IDLE_ROOM]!, "Late delete", "cron", "0 0 7 * * *");
		const jobId = (await jobOf(ids[IDLE_ROOM]!, "Late delete")).id;
		// The delete is held: the page hears nothing back, and the server gets it only after the page has decided.
		let held = "";
		await page.route((url) => url.pathname === `/api/persistent-agents/${ids[IDLE_ROOM]}/schedules/${jobId}`, async (route) => {
			if (route.request().method() !== "DELETE") return route.continue();
			held = new URL(route.request().url()).pathname + new URL(route.request().url()).search;
			await route.abort("connectionreset");
		});
		const form = await open("Late delete");
		await form.getByRole("button", { name: /^Room:/ }).click();
		await page.getByRole("menuitemradio", { name: LATER_ROOM, exact: true }).click();
		await form.getByRole("button", { name: "Save" }).click();
		await Promise.race([form.waitFor({ state: "detached" }), form.getByRole("alert").waitFor()]);
		await page.unrouteAll();
		assert(held !== "", "the move sent its delete");
		const late = await requestJson(held, { method: "DELETE" });
		assert(late.status === 200, `the held delete lands late, got ${late.status}`);
		const copy = await jobOf(ids[LATER_ROOM]!, "Late delete");
		assert(copy !== undefined && copy.enabled === false, `the copy stays, switched off, got ${JSON.stringify(copy && { enabled: copy.enabled })}`);
		assert(await form.getByRole("alert").filter({ hasText: TASK_IN_BOTH_ROOMS_LINE }).count() === 1, `the window says "${TASK_IN_BOTH_ROOMS_LINE}"`);
		await form.getByRole("button", { name: "Cancel" }).click();
		for (const id of [ids[IDLE_ROOM]!, ids[LATER_ROOM]!]) for (const one of (await jobsOf(id)).filter((each) => each.name === "Late delete")) await requestJson(`/api/persistent-agents/${id}/schedules/${one.id}`, { method: "DELETE" });
	});
	await part("a move done whose copy couldn't be switched on leaves one task, switched off, and says so", async () => {
		await addTask(ids[IDLE_ROOM]!, "Moved off", "cron", "0 0 7 * * *");
		await page.route(`**/api/persistent-agents/${ids[LATER_ROOM]}/schedules/*`, (route) => route.request().method() === "PATCH" ? route.abort("connectionreset") : route.continue());
		const form = await move("Moved off", IDLE_ROOM, LATER_ROOM, { reaches: true, checkFails: false });
		await form.getByRole("alert").filter({ hasText: TASK_MOVED_MAYBE_OFF_LINE }).waitFor({ timeout: 10_000 }).catch(() => { throw new Error(`a copy that may be off says "${TASK_MOVED_MAYBE_OFF_LINE}"`); });
		assert(await form.getByRole("button", { name: "Save" }).isDisabled(), "and it can't be saved again");
		await page.unrouteAll();
		const copy = await jobOf(ids[LATER_ROOM]!, "Moved off");
		assert((await jobOf(ids[IDLE_ROOM]!, "Moved off")) === undefined && copy?.enabled === false, `one task, in its new room, switched off, got ${JSON.stringify(copy?.enabled)}`);
		await form.getByRole("button", { name: "Cancel" }).click();
		await requestJson(`/api/persistent-agents/${ids[LATER_ROOM]}/schedules/${copy.id}`, { method: "DELETE" });
	});
	await part("a move from a window opened before the task changed elsewhere keeps what changed, and copies nothing", async () => {
		await addTask(ids[IDLE_ROOM]!, "Changed meanwhile", "cron", "0 0 7 * * *");
		const form = await open("Changed meanwhile");
		const job = await jobOf(ids[IDLE_ROOM]!, "Changed meanwhile");
		await requestJson(`/api/persistent-agents/${ids[IDLE_ROOM]}/schedules/${job.id}`, { method: "PATCH", body: JSON.stringify({ prompt: "Changed elsewhere.", enabled: false }) });
		await form.getByRole("button", { name: /^Room:/ }).click();
		await page.getByRole("menuitemradio", { name: LATER_ROOM, exact: true }).click();
		await form.getByRole("button", { name: "Save" }).click();
		await Promise.race([form.waitFor({ state: "detached" }), form.getByRole("alert").waitFor()]);
		const kept = await jobOf(ids[IDLE_ROOM]!, "Changed meanwhile");
		assert(kept?.prompt === "Changed elsewhere." && kept.enabled === false, `the task changed elsewhere stays as it was changed, got ${JSON.stringify(kept && { prompt: kept.prompt, enabled: kept.enabled })}`);
		assert((await jobsOf(ids[LATER_ROOM]!)).every((one) => one.name !== "Changed meanwhile"), "and the room it was to go to has no copy");
		await form.getByRole("alert").filter({ hasText: TASK_CHANGED_MEANWHILE_LINE }).waitFor({ timeout: 10_000 }).catch(() => { throw new Error(`a window opened before the change says "${TASK_CHANGED_MEANWHILE_LINE}"`); });
		assert(await form.getByRole("button", { name: "Save" }).isDisabled(), "and it can't be saved again");
		await form.getByRole("button", { name: "Cancel" }).click();
		for (const id of [ids[IDLE_ROOM]!, ids[LATER_ROOM]!]) for (const one of (await jobsOf(id)).filter((each) => each.name === "Changed meanwhile")) await requestJson(`/api/persistent-agents/${id}/schedules/${one.id}`, { method: "DELETE" });
	});
	await part("a move undone because the task changed elsewhere keeps its copy when that copy was changed meanwhile", async () => {
		await addTask(ids[IDLE_ROOM]!, "Copy edited", "cron", "0 0 7 * * *");
		const form = await open("Copy edited");
		const job = await jobOf(ids[IDLE_ROOM]!, "Copy edited");
		await requestJson(`/api/persistent-agents/${ids[IDLE_ROOM]}/schedules/${job.id}`, { method: "PATCH", body: JSON.stringify({ prompt: "Changed elsewhere." }) });
		// The delete in the room it leaves waits until the copy has been changed in its new room.
		let letGo = () => {};
		const released = new Promise<void>((resolve) => { letGo = resolve; });
		await page.route((url) => url.pathname === `/api/persistent-agents/${ids[IDLE_ROOM]}/schedules/${job.id}`, async (route) => {
			if (route.request().method() === "DELETE") await released;
			await route.continue();
		});
		await form.getByRole("button", { name: /^Room:/ }).click();
		await page.getByRole("menuitemradio", { name: LATER_ROOM, exact: true }).click();
		await form.getByRole("button", { name: "Save" }).click();
		let copy: any;
		await waitUntil(async () => Boolean(copy = await jobOf(ids[LATER_ROOM]!, "Copy edited")), "the copy is made in its new room");
		await requestJson(`/api/persistent-agents/${ids[LATER_ROOM]}/schedules/${copy.id}`, { method: "PATCH", body: JSON.stringify({ prompt: "Edited in its new room." }) });
		letGo();
		await Promise.race([form.waitFor({ state: "detached" }), form.getByRole("alert").waitFor()]);
		await page.unrouteAll();
		const kept = await jobOf(ids[LATER_ROOM]!, "Copy edited");
		assert(kept?.prompt === "Edited in its new room.", `the copy changed meanwhile is kept, got ${JSON.stringify(kept?.prompt)}`);
		assert((await jobOf(ids[IDLE_ROOM]!, "Copy edited"))?.prompt === "Changed elsewhere.", "and so is the task changed in the room it was to leave");
		await form.getByRole("alert").filter({ hasText: TASK_IN_BOTH_ROOMS_LINE }).waitFor({ timeout: 10_000 }).catch(() => { throw new Error(`a move that leaves both says "${TASK_IN_BOTH_ROOMS_LINE}"`); });
		assert(kept.enabled === false, "the copy kept is switched off, as the line says");
		await form.getByRole("button", { name: "Cancel" }).click();
		for (const id of [ids[IDLE_ROOM]!, ids[LATER_ROOM]!]) for (const one of (await jobsOf(id)).filter((each) => each.name === "Copy edited")) await requestJson(`/api/persistent-agents/${id}/schedules/${one.id}`, { method: "DELETE" });
	});
	await part("a move doesn't switch its copy on once someone has switched that copy on and off elsewhere", async () => {
		await addTask(ids[IDLE_ROOM]!, "Copy switched", "cron", "0 0 7 * * *");
		const job = await jobOf(ids[IDLE_ROOM]!, "Copy switched");
		const form = await open("Copy switched");
		// The delete in the room it leaves waits until the copy has been switched on and off again in its new room.
		let letGo = () => {};
		const released = new Promise<void>((resolve) => { letGo = resolve; });
		await page.route((url) => url.pathname === `/api/persistent-agents/${ids[IDLE_ROOM]}/schedules/${job.id}`, async (route) => {
			if (route.request().method() === "DELETE") await released;
			await route.continue();
		});
		await form.getByRole("button", { name: /^Room:/ }).click();
		await page.getByRole("menuitemradio", { name: LATER_ROOM, exact: true }).click();
		await form.getByRole("button", { name: "Save" }).click();
		let copy: any;
		await waitUntil(async () => Boolean(copy = await jobOf(ids[LATER_ROOM]!, "Copy switched")), "the copy is made in its new room");
		for (const enabled of [true, false]) {
			const switched = await requestJson(`/api/persistent-agents/${ids[LATER_ROOM]}/schedules/${copy.id}`, { method: "PATCH", body: JSON.stringify({ enabled }) });
			assert(switched.status === 200, `the copy is switched ${enabled ? "on" : "off"} elsewhere, got ${switched.status}`);
		}
		letGo();
		await Promise.race([form.waitFor({ state: "detached" }), form.getByRole("alert").waitFor()]);
		await page.unrouteAll();
		assert((await jobOf(ids[IDLE_ROOM]!, "Copy switched")) === undefined, "the task has left the room it was in");
		const kept = await jobOf(ids[LATER_ROOM]!, "Copy switched");
		assert(kept?.enabled === false, `the copy stays off, as it was switched last, got ${JSON.stringify(kept?.enabled)}`);
		if (await form.count()) await form.getByRole("button", { name: "Cancel" }).click();
		for (const id of [ids[IDLE_ROOM]!, ids[LATER_ROOM]!]) for (const one of (await jobsOf(id)).filter((each) => each.name === "Copy switched")) await requestJson(`/api/persistent-agents/${id}/schedules/${one.id}`, { method: "DELETE" });
	});
	// A move whose copy is made in its new room, switched off, and the answer to that Create lost.
	const moveLosingCopyAnswer = async (name: string) => {
		await addTask(ids[IDLE_ROOM]!, name, "cron", "0 0 7 * * *");
		let lost = false;
		await page.route((url) => url.pathname === `/api/persistent-agents/${ids[LATER_ROOM]}/schedules`, async (route) => {
			if (route.request().method() !== "POST" || lost) return route.continue();
			lost = true;
			await route.fetch();
			await route.abort("connectionreset");
		});
		const form = await open(name);
		await form.getByRole("button", { name: /^Room:/ }).click();
		await page.getByRole("menuitemradio", { name: LATER_ROOM, exact: true }).click();
		await form.getByRole("button", { name: "Save" }).click();
		await form.getByRole("alert").filter({ hasText: TASK_MAYBE_NOT_SAVED_LINE }).waitFor({ timeout: 10_000 }).catch(() => { throw new Error(`the window says "${TASK_MAYBE_NOT_SAVED_LINE}"`); });
		const copy = await jobOf(ids[LATER_ROOM]!, name);
		assert(copy?.enabled === false, `the copy was made all the same, switched off, got ${JSON.stringify(copy && copy.enabled)}`);
		return { form, copy };
	};
	// After Save again: the task in the room it was to leave is as it was, and its copy as it stands now.
	const bothKept = async (name: string, prompt: string) => {
		const left = await jobsOf(ids[IDLE_ROOM]!), copies = (await jobsOf(ids[LATER_ROOM]!)).filter((one) => one.name === name);
		const original = left.find((one) => one.name === name);
		assert(original?.enabled === true && original.prompt === PROMPT, `the task stays in the room it was to leave, as it was, got ${JSON.stringify(original && { enabled: original.enabled, prompt: original.prompt })}`);
		assert(copies.length === 1, `one copy in its new room, got ${copies.length}`);
		assert(copies[0].enabled === false && copies[0].prompt === prompt, `the copy stays off, as it stands, got ${JSON.stringify({ enabled: copies[0].enabled, prompt: copies[0].prompt })}`);
	};
	// Done when the window has closed or says so.
	const settled = async (form: Awaited<ReturnType<typeof open>>) => {
		await Promise.race([form.waitFor({ state: "detached" }), form.getByRole("alert").filter({ hasText: TASK_IN_BOTH_ROOMS_LINE }).waitFor()]).catch(() => {});
		await page.unrouteAll();
	};
	const saysBoth = async (form: Awaited<ReturnType<typeof open>>) => {
		assert(await form.getByRole("alert").filter({ hasText: TASK_IN_BOTH_ROOMS_LINE }).count() === 1, `the window stays, saying "${TASK_IN_BOTH_ROOMS_LINE}"`);
		assert(await form.getByRole("button", { name: "Save" }).isDisabled(), "and it can't be saved again");
	};
	const clear = async (name: string) => { for (const id of [ids[IDLE_ROOM]!, ids[LATER_ROOM]!]) for (const one of (await jobsOf(id)).filter((each) => each.name === name)) await requestJson(`/api/persistent-agents/${id}/schedules/${one.id}`, { method: "DELETE" }); };
	await part("a move whose copy's answer is lost, its copy then changed and switched off elsewhere, keeps that copy off with its changes when Save is pressed again, and the task where it was", async () => {
		const { form, copy } = await moveLosingCopyAnswer("Lost copy edited");
		for (const change of [{ prompt: "Edited in its new room.", enabled: true }, { enabled: false }]) {
			const changed = await requestJson(`/api/persistent-agents/${ids[LATER_ROOM]}/schedules/${copy.id}`, { method: "PATCH", body: JSON.stringify(change) });
			assert(changed.status === 200, `the copy is changed elsewhere, got ${changed.status}`);
		}
		await form.getByRole("button", { name: "Save" }).click();
		await settled(form);
		await bothKept("Lost copy edited", "Edited in its new room.");
		await saysBoth(form);
		await form.getByRole("button", { name: "Cancel" }).click();
		await clear("Lost copy edited");
	});
	await part("a move whose copy's answer is lost stops when Save is pressed again, with the task in both rooms and the copy off", async () => {
		const { form } = await moveLosingCopyAnswer("Lost copy");
		await form.getByRole("button", { name: "Save" }).click();
		await settled(form);
		await bothKept("Lost copy", PROMPT);
		await saysBoth(form);
		await form.getByRole("button", { name: "Cancel" }).click();
		await clear("Lost copy");
	});
	// A new task's window with its words written in a room, whose next Create is made on the server and its answer lost.
	const newTaskLosingAnswer = async (name: string, on: Page = page) => {
		await on.goto(`${baseUrl}/#/scheduled`);
		await on.reload();
		await on.getByRole("button", { name: "New task", exact: true }).click();
		const form = taskWindow(on);
		await form.getByRole("button", { name: /^Room:/ }).click();
		await on.getByRole("menuitemradio", { name: IDLE_ROOM, exact: true }).click();
		await form.getByLabel("Name", { exact: true }).fill(name);
		await form.locator("textarea").fill(PROMPT);
		let lost = false;
		await on.route((url) => /^\/api\/persistent-agents\/[^/]+\/schedules$/.test(url.pathname), async (route) => {
			if (route.request().method() !== "POST" || lost) return route.continue();
			lost = true;
			await route.fetch();
			await route.abort("connectionreset");
		});
		await form.getByRole("button", { name: "Create" }).click();
		await form.getByRole("alert").filter({ hasText: TASK_MAYBE_NOT_SAVED_LINE }).waitFor({ timeout: 10_000 }).catch(() => { throw new Error(`the window says "${TASK_MAYBE_NOT_SAVED_LINE}"`); });
		const made = (await jobsOf(ids[IDLE_ROOM]!)).filter((job) => job.name === name);
		assert(made.length === 1, `the task was made all the same, once, got ${made.length}`);
		assert(!("requestId" in made[0]), "the id of the Create that made it never leaves the server");
		return { form, made: made[0] };
	};
	const named = async (name: string) => (await Promise.all([IDLE_ROOM, LATER_ROOM].map(async (room) => (await jobsOf(ids[room]!)).filter((job) => job.name === name).map((job) => ({ room, job }))))).flat();
	await part("a new task whose answer is lost after it was made is made once when Create is pressed again", async () => {
		const { form } = await newTaskLosingAnswer("Answer lost");
		await form.getByRole("button", { name: "Create" }).click();
		await form.waitFor({ state: "detached", timeout: 10_000 }).catch(() => { throw new Error("the second Create closes the window"); });
		await page.unrouteAll();
		const made = await named("Answer lost");
		assert(made.length === 1 && made[0].room === IDLE_ROOM && made[0].job.enabled === true, `one task, switched on, in its room, got ${JSON.stringify(made.map(({ room, job }) => [room, job.enabled]))}`);
		await page.getByRole("button", { name: "Answer lost", exact: true }).waitFor({ timeout: 10_000 }).catch(() => { throw new Error("the list shows the task that was made"); });
		// A new window is a new task, though its words are the same.
		await page.getByRole("button", { name: "New task", exact: true }).click();
		const next = taskWindow(page);
		await next.getByRole("button", { name: /^Room:/ }).click();
		await page.getByRole("menuitemradio", { name: IDLE_ROOM, exact: true }).click();
		await next.getByLabel("Name", { exact: true }).fill("Answer lost");
		await next.locator("textarea").fill(PROMPT);
		await next.getByRole("button", { name: "Create" }).click();
		await next.waitFor({ state: "detached", timeout: 10_000 }).catch(() => { throw new Error("a new window's Create closes it"); });
		const both = await named("Answer lost");
		assert(both.length === 2, `a new window makes a second task, got ${both.length}`);
		for (const { room, job } of both) await requestJson(`/api/persistent-agents/${ids[room]}/schedules/${job.id}`, { method: "DELETE" });
	});
	await part("a new task whose answer is lost after it was made, then changed elsewhere, keeps that change, and her own when Create is pressed again", async () => {
		const { form, made } = await newTaskLosingAnswer("Answer lost changed");
		const renamed = await requestJson(`/api/persistent-agents/${ids[IDLE_ROOM]}/schedules/${made.id}`, { method: "PATCH", body: JSON.stringify({ name: "Renamed elsewhere" }) });
		assert(renamed.status === 200, `the task is renamed elsewhere, got ${renamed.status}`);
		await form.locator("textarea").fill("Her new words.");
		await form.getByRole("button", { name: "Create" }).click();
		await form.waitFor({ state: "detached", timeout: 10_000 }).catch(() => { throw new Error("the second Create closes the window"); });
		await page.unrouteAll();
		const jobs = await jobsOf(ids[IDLE_ROOM]!);
		const kept = jobs.filter((job) => job.id === made.id || job.name === "Answer lost changed" || job.name === "Renamed elsewhere");
		assert(kept.length === 1, `one task, got ${kept.length}`);
		assert(kept[0].name === "Renamed elsewhere", `the name given elsewhere stays, got ${JSON.stringify(kept[0].name)}`);
		assert(kept[0].prompt === "Her new words.", `the words she changed in the window are saved, got ${JSON.stringify(kept[0].prompt)}`);
		await requestJson(`/api/persistent-agents/${ids[IDLE_ROOM]}/schedules/${kept[0].id}`, { method: "DELETE" });
	});
	await part("a new task whose answer is lost after it was made keeps its room, says so beside it, and Create again leaves one task there", async () => {
		const { form } = await newTaskLosingAnswer("Answer lost kept");
		const room = form.getByRole("button", { name: /^Room:/ });
		assert(await room.isDisabled(), "the room can't be changed once a Create got no answer");
		assert((await room.getAttribute("aria-label")) === `Room: ${IDLE_ROOM}`, `the room it went to still shows, got ${await room.getAttribute("aria-label")}`);
		assert(await form.locator(".sched-field").filter({ has: page.getByRole("button", { name: /^Room:/ }) }).getByText(TASK_MAYBE_NOT_SAVED_LINE, { exact: true }).isVisible(), `"${TASK_MAYBE_NOT_SAVED_LINE}" stands beside the room`);
		assert(await form.getByText(TASK_MAYBE_NOT_SAVED_LINE, { exact: true }).count() === 1, "the window says it once");
		await form.getByRole("button", { name: "Create" }).click();
		await form.waitFor({ state: "detached", timeout: 10_000 }).catch(() => { throw new Error("the second Create closes the window"); });
		await page.unrouteAll();
		const made = await named("Answer lost kept");
		assert(made.length === 1 && made[0].room === IDLE_ROOM && made[0].job.enabled === true, `one task, switched on, in the room it went to first, got ${JSON.stringify(made.map(({ room, job }) => [room, job.enabled]))}`);
		for (const { room, job } of made) await requestJson(`/api/persistent-agents/${ids[room]}/schedules/${job.id}`, { method: "DELETE" });
	});
	await part("a new task whose answer is lost after it was made, refused in that room when Create is pressed again, is made in no other room", async () => {
		const { form } = await newTaskLosingAnswer("Answer lost refused");
		const room = form.getByRole("button", { name: /^Room:/ }), create = form.getByRole("button", { name: "Create" });
		// Where the window still lets her, she gives it another room.
		if (await room.isEnabled()) {
			await room.click();
			await page.getByRole("menuitemradio", { name: LATER_ROOM, exact: true }).click();
		}
		// The room the lost Create went to now refuses her, as a shared server does once she may no longer give it tasks.
		let refusedThere = false;
		await page.route((url) => url.pathname === `/api/persistent-agents/${ids[IDLE_ROOM]}/schedules`, async (route) => {
			if (route.request().method() !== "POST") return route.fallback();
			refusedThere = true;
			await route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: "You can't give this room tasks." }) });
		});
		await create.click();
		await waitUntil(async () => refusedThere && ((await form.count()) === 0 || await create.isEnabled()), "the Create sent again is refused, and the window has done with it");
		await page.unrouteAll();
		const made = await named("Answer lost refused");
		assert(made.length === 1 && made[0].room === IDLE_ROOM, `only the task the lost Create made, in its room, got ${JSON.stringify(made.map(({ room }) => room))}`);
		assert(await form.getByText(TASK_MAYBE_NOT_SAVED_LINE, { exact: true }).isVisible(), `the window stays, saying "${TASK_MAYBE_NOT_SAVED_LINE}"`);
		await form.getByRole("button", { name: "Cancel" }).click();
		for (const { room, job } of made) await requestJson(`/api/persistent-agents/${ids[room]}/schedules/${job.id}`, { method: "DELETE" });
	});
	// Every room's tasks of that name.
	const anywhere = async (name: string) => (await Promise.all(Object.entries(ids).map(async ([room, id]) => (await jobsOf(id)).filter((job) => job.name === name).map((job) => ({ room, job }))))).flat();
	// What another window does to the task the lost Create made, then Create pressed again in the first.
	const goneElsewhere = async (name: string, elsewhere: (made: any) => Promise<string | undefined>) => {
		const { form, made } = await newTaskLosingAnswer(name);
		const left = await elsewhere(made);
		const answered = page.waitForResponse((response) => response.request().method() === "POST" && /\/schedules$/.test(new URL(response.url()).pathname));
		await form.getByRole("button", { name: "Create" }).click();
		const answer = await (await answered).text();
		await Promise.race([form.waitFor({ state: "detached" }), form.getByRole("alert").filter({ hasText: TASK_CREATED_THEN_GONE_LINE }).waitFor()]).catch(() => {});
		await page.unrouteAll();
		const all = await anywhere(name);
		assert(all.length === (left ? 1 : 0) && all.every(({ job }) => job.id === left), `only what the other window left, and nothing made after it, got ${JSON.stringify(all.map(({ room, job }) => [room, job.enabled]))}`);
		assert(!Object.entries(ids).some(([room, id]) => answer.includes(id) || answer.includes(room)), `the answer names no room, got ${answer}`);
		assert(await form.getByRole("alert").filter({ hasText: TASK_CREATED_THEN_GONE_LINE }).count() === 1, `the window says "${TASK_CREATED_THEN_GONE_LINE}"`);
		assert(await form.getByRole("button", { name: "Create" }).isDisabled(), "and only closing is left");
		await form.getByRole("button", { name: "Cancel" }).click();
		for (const { room, job } of all) await requestJson(`/api/persistent-agents/${ids[room]}/schedules/${job.id}`, { method: "DELETE" });
	};
	await part("a new task whose answer is lost after it was made, then moved to another room from another window, is made nowhere again when Create is pressed again", async () => {
		await goneElsewhere("Lost then moved", async (made) => {
			// As a window moves it: a copy in the new room, switched off, the task out of its first room, then the copy on.
			const copy = await requestJson(`/api/persistent-agents/${ids[LATER_ROOM]}/schedules`, { method: "POST", body: JSON.stringify({ name: made.name, type: made.type, schedule: made.schedule, prompt: made.prompt, enabled: false }) });
			assert(copy.status === 201, `the copy is made, got ${copy.status}`);
			assert((await requestJson(`/api/persistent-agents/${ids[IDLE_ROOM]}/schedules/${made.id}`, { method: "DELETE" })).status === 200, "the task leaves its first room");
			assert((await requestJson(`/api/persistent-agents/${ids[LATER_ROOM]}/schedules/${copy.body.job.id}`, { method: "PATCH", body: JSON.stringify({ enabled: true }) })).status === 200, "the copy is switched on");
			return copy.body.job.id;
		});
	});
	await part("a new task whose answer is lost after it was made, then deleted from another window, is made nowhere again when Create is pressed again", async () => {
		await goneElsewhere("Lost then deleted", async (made) => {
			assert((await requestJson(`/api/persistent-agents/${ids[IDLE_ROOM]}/schedules/${made.id}`, { method: "DELETE" })).status === 200, "the task is deleted");
			return undefined;
		});
	});
	await part("a new task whose answer is lost offers trying again for a day, and after it only closing", async () => {
		const context = await page.context().browser()!.newContext({ viewport: { width: 1440, height: 900 } });
		try {
			const later = await context.newPage();
			await later.clock.install();
			await openAppHome(later, baseUrl);
			const { form } = await newTaskLosingAnswer("Lost a day ago", later);
			const create = form.getByRole("button", { name: "Create" });
			assert(await create.isEnabled(), "Create can be pressed again at first");
			await later.clock.fastForward("24:00:01");
			await waitUntil(async () => await create.isDisabled(), "a day later, Create can't be pressed again");
			assert(await form.getByText(TASK_TOO_LATE_TO_RETRY_LINE, { exact: true }).isVisible(), `the window says "${TASK_TOO_LATE_TO_RETRY_LINE}"`);
			assert(await form.getByText(TASK_MAYBE_NOT_SAVED_LINE, { exact: true }).count() === 0, "and no longer offers trying again");
			const another = later.waitForRequest((request) => request.method() === "POST" && /\/schedules$/.test(new URL(request.url()).pathname), { timeout: 3_000 }).then(() => true, () => false);
			await form.locator("textarea").press("Control+Enter");
			assert(!await another, "nor by keyboard");
			await form.getByRole("button", { name: "Cancel" }).click();
		} finally {
			await context.close();
		}
		for (const { room, job } of await anywhere("Lost a day ago")) await requestJson(`/api/persistent-agents/${ids[room]}/schedules/${job.id}`, { method: "DELETE" });
	});
	await part("a new task's room can't be changed while its Create waits, so trying again after a lost answer sends nothing written for another room", async () => {
		await page.goto(`${baseUrl}/#/scheduled`);
		await page.reload();
		await page.getByRole("button", { name: "New task", exact: true }).click();
		const form = taskWindow(page), room = form.getByRole("button", { name: /^Room:/ }), create = form.getByRole("button", { name: "Create" });
		await room.click();
		await page.getByRole("menuitemradio", { name: IDLE_ROOM, exact: true }).click();
		await form.getByLabel("Name", { exact: true }).fill("Held then lost");
		await form.locator("textarea").fill(PROMPT);
		// The first Create is held, then made on the server and its answer lost.
		let release = () => {}, seen = false;
		const released = new Promise<void>((resolve) => { release = resolve; });
		await page.route((url) => /^\/api\/persistent-agents\/[^/]+\/schedules$/.test(url.pathname), async (route) => {
			if (route.request().method() !== "POST" || seen) return route.continue();
			seen = true;
			await released;
			await route.fetch();
			await route.abort("connectionreset");
		});
		await create.click();
		await waitUntil(() => seen, "the Create is sent and waits");
		// While it waits, she gives it another room where the window lets her.
		const switched = await room.isEnabled();
		if (switched) {
			await room.click();
			await page.getByRole("menuitemradio", { name: LATER_ROOM, exact: true }).click();
		}
		release();
		await form.getByText(TASK_MAYBE_NOT_SAVED_LINE, { exact: true }).waitFor({ timeout: 10_000 }).catch(() => { throw new Error(`the window says "${TASK_MAYBE_NOT_SAVED_LINE}"`); });
		const shown = await room.getAttribute("aria-label");
		// Words meant for the room the window shows.
		if (shown === `Room: ${LATER_ROOM}`) await form.locator("textarea").fill("Private words for the other room.");
		await create.click();
		await Promise.race([form.waitFor({ state: "detached" }), form.getByRole("alert").filter({ hasText: TASK_CREATED_THEN_GONE_LINE }).waitFor()]).catch(() => {});
		await page.unrouteAll();
		const all = await anywhere("Held then lost");
		assert(!all.some(({ job }) => job.prompt.includes("Private words")), `nothing written for another room reaches ${IDLE_ROOM}, got ${JSON.stringify(all.map(({ room, job }) => [room, job.prompt]))}`);
		assert(all.length === 1 && all[0].room === IDLE_ROOM, `one task, in the room its Create went to, got ${JSON.stringify(all.map(({ room }) => room))}`);
		assert(!switched, "the room can't be changed while its Create waits");
		assert(shown === `Room: ${IDLE_ROOM}`, `the window shows the room its Create went to, got ${shown}`);
		for (const { room: where, job } of all) await requestJson(`/api/persistent-agents/${ids[where]}/schedules/${job.id}`, { method: "DELETE" });
		if (await form.count()) await form.getByRole("button", { name: "Cancel" }).click();
	});
	await part("a move whose copy's answer is lost deletes nothing from that window, so the task in both rooms is told as it is", async () => {
		const { form } = await moveLosingCopyAnswer("Lost copy delete");
		const remove = form.getByRole("button", { name: "Delete", exact: true });
		const offered = await remove.isEnabled();
		if (offered) {
			await remove.click();
			await form.getByRole("button", { name: "Delete", exact: true }).click();
			await Promise.race([form.waitFor({ state: "detached" }), form.getByRole("alert").filter({ hasText: /couldn't be deleted/ }).waitFor()]).catch(() => {});
		}
		await page.unrouteAll();
		await bothKept("Lost copy delete", PROMPT);
		assert(!offered, "Delete can't be pressed while the copy may be in the other room");
		if (await form.count()) await form.getByRole("button", { name: "Cancel" }).click();
		await clear("Lost copy delete");
	});
	await part("a move whose copy's answer is lost, its copy then deleted elsewhere, says when Save is pressed again that the task is still in its room, as it was", async () => {
		const { form, copy } = await moveLosingCopyAnswer("Lost copy gone");
		assert((await requestJson(`/api/persistent-agents/${ids[LATER_ROOM]}/schedules/${copy.id}`, { method: "DELETE" })).status === 200, "the copy is deleted elsewhere");
		await form.getByRole("button", { name: "Save" }).click();
		await Promise.race([form.waitFor({ state: "detached" }), form.getByRole("alert").filter({ hasText: /moved or deleted/ }).waitFor()]).catch(() => {});
		await page.unrouteAll();
		const original = await jobOf(ids[IDLE_ROOM]!, "Lost copy gone"), copies = (await jobsOf(ids[LATER_ROOM]!)).filter((one) => one.name === "Lost copy gone");
		assert(original?.enabled === true && original.prompt === PROMPT, `the task stays in its room, as it was, got ${JSON.stringify(original && { enabled: original.enabled, prompt: original.prompt })}`);
		assert(copies.length === 0, `nothing is made again in the other room, got ${copies.length}`);
		assert(await form.getByRole("alert").filter({ hasText: TASK_STILL_HERE_COPY_GONE_LINE }).count() === 1, `the window says "${TASK_STILL_HERE_COPY_GONE_LINE}"`);
		assert(await form.getByRole("alert").filter({ hasText: TASK_CREATED_THEN_GONE_LINE }).count() === 0, "and not that the task itself was moved or deleted");
		if (await form.count()) await form.getByRole("button", { name: "Cancel" }).click();
		await clear("Lost copy gone");
	});
	await part("Ctrl+Enter while Delete is asked moves nothing, so confirming deletes the task and leaves no copy in the room chosen", async () => {
		const name = "Asked then moved";
		await addTask(ids[IDLE_ROOM]!, name, "cron", "0 0 7 * * *");
		const form = await open(name);
		await form.getByRole("button", { name: /^Room:/ }).click();
		await page.getByRole("menuitemradio", { name: LATER_ROOM, exact: true }).click();
		await form.getByRole("button", { name: "Delete", exact: true }).click();
		await form.getByRole("button", { name: "Keep" }).waitFor();
		// Each Create the page sends to the room chosen, from the key to the end of the row, by when after the key.
		const creates: number[] = [];
		let pressed = 0;
		const watch = (request: Request) => {
			if (request.method() === "POST" && new URL(request.url()).pathname === `/api/persistent-agents/${ids[LATER_ROOM]}/schedules`) creates.push(Date.now() - pressed);
		};
		page.on("request", watch);
		try {
			pressed = Date.now();
			await page.keyboard.press("Control+Enter");
			// A move need not start inside the key's own handler: one queued behind a request or a timer sends its Create a
			// moment later, after the window has looked unchanged. None may go out for a while after the key.
			await page.waitForTimeout(MOVE_QUIET_MS);
			assert(creates.length === 0, `Ctrl+Enter sent the task's Create to the room chosen, ${creates[0]} ms after the key`);
			await form.getByRole("button", { name: "Delete", exact: true }).click();
			await form.waitFor({ state: "detached", timeout: 10_000 });
			const copy = await jobOf(ids[LATER_ROOM]!, name), original = await jobOf(ids[IDLE_ROOM]!, name);
			assert(creates.length === 0 && copy === undefined, `no copy of the task is left in the room chosen, got ${creates.length} Create sent and ${JSON.stringify(copy && { enabled: copy.enabled })}`);
			assert(original === undefined, "the task is deleted from its room");
		} finally {
			page.off("request", watch);
		}
		await clear(name);
	});
	await part("a move whose copy's answer is lost, its copy then switched on elsewhere, says so when Save is pressed again, and leaves that switch as it is", async () => {
		const { form, copy } = await moveLosingCopyAnswer("Lost copy on");
		assert((await requestJson(`/api/persistent-agents/${ids[LATER_ROOM]}/schedules/${copy.id}`, { method: "PATCH", body: JSON.stringify({ enabled: true }) })).status === 200, "the copy is switched on elsewhere");
		await form.getByRole("button", { name: "Save" }).click();
		await Promise.race([form.waitFor({ state: "detached" }), form.getByRole("alert").filter({ hasText: /both rooms/ }).waitFor()]).catch(() => {});
		await page.unrouteAll();
		const kept = await jobOf(ids[LATER_ROOM]!, "Lost copy on"), original = await jobOf(ids[IDLE_ROOM]!, "Lost copy on");
		assert(kept?.enabled === true && original?.enabled === true, `both stay as they are, got copy ${kept?.enabled}, original ${original?.enabled}`);
		assert(await form.getByRole("alert").filter({ hasText: TASK_IN_BOTH_ROOMS_ON_LINE }).count() === 1, `the window says "${TASK_IN_BOTH_ROOMS_ON_LINE}"`);
		assert(await form.getByRole("alert").filter({ hasText: TASK_IN_BOTH_ROOMS_LINE }).count() === 0, "and not that the copy is off");
		if (await form.count()) await form.getByRole("button", { name: "Cancel" }).click();
		await clear("Lost copy on");
	});
	if (failed.length) throw new Error(`the task's window: ${failed.length} failed: ${failed.join("; ")}`);
}

async function addTask(roomId: string, name: string, type: string, schedule: string): Promise<void> {
	const saved = await requestJson(`/api/persistent-agents/${roomId}/schedules`, { method: "POST", body: JSON.stringify({ name, type, schedule, prompt: PROMPT, enabled: true }) });
	assert(saved.status === 200 || saved.status === 201, `the task ${name} should save, got ${saved.status}: ${JSON.stringify(saved.body)}`);
}

/** A task due at once in a room, and its row's mark a few seconds after the run has ended. */
async function checkDot(page: Page, room: string, roomId: string, where: string): Promise<void> {
	assert(await marksOf(page, room).count() === 0, `no mark before a task has run, ${where}`);
	await addTask(roomId, "Due now", "once", "+1s");
	await waitUntil(async () => ((await requestJson(`/api/persistent-agents/${roomId}/status`)).body?.unseenLandedAnswer?.terminalReason) === "completed", "the scheduled run landed its answer", 90_000);
	await marksOf(page, room).first().waitFor({ timeout: 15_000 }).catch(() => { throw new Error(`the row has no mark 15 seconds after the task finished, ${where}`); });
	const says = await marksOf(page, room).first().getAttribute("aria-label");
	assert(says === ANSWER_READY_MARK, `the row says ${ANSWER_READY_MARK}, got ${says}`);
	assert(await marksOf(page, IDLE_ROOM).count() === 0, "a room with no finished task has no mark");
	console.log(`  ok  a scheduled task that finishes in another room marks its row with no reload, ${where}`);
}

let browser: Browser | undefined;
let failure: unknown;
try {
	// A due job becomes a run on these loops' ticks, a minute apart by default.
	process.env.EXXPERTS_SCHEDULER_PREFLIGHT_LOOP_INTERVAL_MS = "1000";
	process.env.EXXPERTS_SCHEDULER_EXECUTION_LOOP_INTERVAL_MS = "1000";
	await startRoomStateServer();
	const ids: Record<string, string> = {};
	for (const room of [TASK_ROOM, OPEN_ROOM, LATER_ROOM, IDLE_ROOM]) {
		ids[room] = (await openRoom(room)).roomId;
		const pinned = await requestJson(`/api/persistent-agents/${ids[room]}/models`, { method: "PUT", body: JSON.stringify({ conversation: MODEL, memory: MODEL }) });
		assert(pinned.status === 200, `the room's models should save, got ${pinned.status}`);
	}
	browser = await chromium.launch();
	const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
	await keepARoute(page.context());
	await openAppHome(page, baseUrl);
	await checkEscape(page, ids[TASK_ROOM]!);
	// The task was saved in the room's settings, in the room: the person goes on to All rooms, where nothing is open.
	await page.evaluate(() => { location.hash = "#/rooms"; });
	await cardOf(page, TASK_ROOM).waitFor();
	await checkDot(page, TASK_ROOM, ids[TASK_ROOM]!, "on All rooms after its first task was saved in the room");
	// Off again, so the page looks out for the second room's task alone.
	for (const job of (await requestJson(`/api/persistent-agents/${ids[TASK_ROOM]}/schedules`)).body.jobs) await requestJson(`/api/persistent-agents/${ids[TASK_ROOM]}/schedules/${job.id}`, { method: "PATCH", body: JSON.stringify({ enabled: false }) });
	await addTask(ids[LATER_ROOM]!, "Daily", "cron", "0 0 8 * * *");
	await cardOf(page, OPEN_ROOM).getByRole("link").click();
	await page.locator(".composer textarea").waitFor();
	await checkDot(page, LATER_ROOM, ids[LATER_ROOM]!, "from inside another room");
	const phone = await (await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true })).newPage();
	await keepARoute(phone.context());
	await openAppHome(phone, baseUrl);
	await checkPhoneList(phone);
	await checkPhoneKeyboard(phone);

	// One task in each of three rooms, in two days' time, the week's order their own.
	const three = [TASK_ROOM, LATER_ROOM, IDLE_ROOM].map((room, index) => ({ room, id: ids[room]!, task: `Task number ${index + 1}` }));
	for (const { id } of three) for (const job of (await requestJson(`/api/persistent-agents/${id}/schedules`)).body.jobs) await requestJson(`/api/persistent-agents/${id}/schedules/${job.id}`, { method: "DELETE" });
	for (const [index, { id, task }] of three.entries()) await addTask(id, task, "cron", `0 0 ${8 + index} * * ${(new Date().getDay() + 2) % 7}`);
	await checkRows(page, three, "click");
	await checkRows(phone, three, "tap");
	await checkRowKeys(page, three[1]!);
	await checkWindowWrites(page, ids);
	console.log("scheduled-task-page-ui-smoke: passed");
} catch (error) {
	failure = error;
} finally {
	if (browser) await closeBrowser(browser);
	await stopRoomStateServer(failure);
}
if (failure) throw failure;
