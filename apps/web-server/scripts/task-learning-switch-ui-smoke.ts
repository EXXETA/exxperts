// A task's Learning switch as its room's Learning decides it, by its one way in,
// the Scheduled page (a shared server's Room settings has a page of tasks too, and
// their window has no such switch). In a room whose Learning
// is off: off and locked from the window's first frame, while the room's own
// read is still out, with no slide when it lands and never a line that says
// the room can learn; the same when the room is chosen in the window. In a room
// whose Learning is on, the switch is on and takes a press. Opening the window,
// the read landing, and a Save never change the task's own saved switch. The
// row is one line, and its switch sits as the window's other switch does, and
// as the Scheduled page's list switches do down their list.
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Locator, type Page } from "playwright";
import { authedFetch, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, freePort, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { closeBrowser } from "./smoke-close-context.js";
import { openAppHome, openRoomSettings } from "./smoke-open-app.js";
import { assert, DARK, desktop, goToPage, LIGHT, phone, same, type Theme } from "./settings-look-smoke-parts.js";
import { TASK_LEARNING_LABEL, TASK_LEARNING_ROOM_OFF_LABEL } from "../../web-ui/src/components/scheduled-tasks.js";

{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("task learning switch ui smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-task-learning-switch-"));
const tempHome = path.join(tempRoot, "home");
const appDir = path.join(tempHome, ".exxperts", "app");
const agentsRoot = path.join(appDir, "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
// A provider whose key is not saved; its models are never called.
fs.writeFileSync(path.join(agentDir, "models.json"), JSON.stringify({ providers: { synthetic: { name: "Synthetic", baseUrl: "http://127.0.0.1:9/v1", api: "openai-completions", models: [{ id: "room-model", name: "Room Model", input: ["text"], contextWindow: 128000, maxTokens: 16384 }] } } }));
fs.writeFileSync(path.join(appDir, "custom-ai-profiles.json"), JSON.stringify({ version: 1, profiles: [{ id: "custom-synthetic", providerId: "synthetic", label: "Synthetic", roomModels: ["room-model"], learnModel: "room-model", reviewMemoryModel: "room-model" }] }));

const OFF_ROOM = "Board papers";
const ON_ROOM = "Client offers";
/** In the room whose Learning is off: the task's own switch on, and off. */
const OFF_TASK = "Weekly summary";
const OFF_TASK_KEPT_OFF = "Monthly figures";
const ON_TASK = "Morning news";
const ids: Record<string, string> = {};

async function api(method: "GET" | "POST" | "PUT", route: string, body?: unknown): Promise<any> {
	const answer = await authedFetch(`${baseUrl}${route}`, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
	const text = await answer.text();
	assert(answer.ok, `${method} ${route}: ${answer.status} ${text}`);
	return JSON.parse(text);
}
const storedMemoryOff = async (room: string, task: string): Promise<boolean> => ((await api("GET", `/api/persistent-agents/${ids[room]}/schedules`)).jobs as Array<{ name: string; memoryOff?: boolean }>).find((job) => job.name === task)?.memoryOff === true;

/** The Learning switch of a task's window, as it stood at each change of the page: its state and the words beside it. */
type Frame = { checked: boolean; disabled: boolean; label: string | null };
/**
 * Records, from the page's first moment, each state the task window's Learning switch shows, as the page changes and
 * before it paints, and each transition it runs.
 */
const FRAME_RECORDER = `(() => {
	globalThis.__frames = []; globalThis.__runs = [];
	const SWITCH = ${JSON.stringify(`.sched-dialog input[role=switch][aria-label="${TASK_LEARNING_LABEL}"]`)};
	const look = () => {
		const one = document.querySelector(SWITCH);
		if (!one) return;
		const frame = { checked: one.checked, disabled: one.disabled, label: one.closest("label")?.textContent ?? null };
		const last = globalThis.__frames.at(-1);
		if (!last || last.checked !== frame.checked || last.disabled !== frame.disabled || last.label !== frame.label) globalThis.__frames.push(frame);
	};
	new MutationObserver(look).observe(document, { childList: true, subtree: true, characterData: true, attributes: true });
	document.addEventListener("transitionrun", (event) => { if (event.target instanceof Element && event.target.matches(SWITCH)) globalThis.__runs.push(event.propertyName + (event.pseudoElement || "")); }, true);
})()`;
const resetFrames = (page: Page) => page.evaluate(() => { (globalThis as any).__frames = []; (globalThis as any).__runs = []; });
const framesOf = (page: Page) => page.evaluate(() => ({ frames: (globalThis as any).__frames as Frame[], runs: (globalThis as any).__runs as string[] }));

/** Holds the page's reads of a room's Learning until the returned function lets them go on. */
async function holdLearningRead(page: Page, room: string): Promise<() => Promise<void>> {
	let release = () => {};
	const gate = new Promise<void>((resolve) => { release = resolve; });
	let held = 0;
	await page.route((url) => url.pathname === `/api/persistent-agents/${ids[room]}/memory-switch`, async (route) => {
		if (route.request().method() !== "GET") return route.fallback();
		held += 1;
		await gate;
		await route.fallback();
	});
	return async () => {
		assert(held > 0, `the page read ${room}'s Learning`);
		release();
		await page.unrouteAll({ behavior: "wait" });
	};
}

/** The room list without its rooms' Learning: the page knows it only from the room's own read. */
async function listWithoutLearning(page: Page): Promise<void> {
	await page.route((url) => url.pathname === "/api/persistent-agents", async (route) => {
		if (route.request().method() !== "GET") return route.fallback();
		const answer = await route.fetch({ maxRetries: 1 });
		const rooms = (await answer.json()) as Array<{ messageBox?: { memory?: unknown } }>;
		for (const room of rooms) delete room.messageBox?.memory;
		await route.fulfill({ response: answer, json: rooms });
	});
}

async function openPage(browser: Browser, before?: (page: Page) => Promise<void>, screen = desktop(), sharedServer = false): Promise<Page> {
	// Motion as a person has it by default: a switch that slides is seen to slide.
	const context = await browser.newContext({ ...screen, reducedMotion: "no-preference" });
	// tsx wraps named functions in a helper the page does not have.
	await context.addInitScript("globalThis.__name = (target) => target");
	await context.addInitScript(FRAME_RECORDER);
	if (sharedServer) await context.route("**/api/remote/client-context", async (route) => {
		const response = await route.fetch();
		await route.fulfill({ response, json: { ...(await response.json()), sharedServer: true } });
	});
	const page = await context.newPage();
	page.setDefaultTimeout(8_000);
	await before?.(page);
	await openAppHome(page, baseUrl);
	await page.locator(".persistent-agent-card").filter({ hasText: OFF_ROOM }).waitFor();
	return page;
}

const taskWindow = (page: Page, title = "Edit task") => page.getByRole("dialog", { name: title, exact: true });
const learningSwitch = (window: Locator) => window.getByRole("switch", { name: TASK_LEARNING_LABEL, exact: true });
/** The Learning row's words, the switch's label. */
const learningLabel = (window: Locator) => window.locator(".sched-switches label").filter({ has: window.page().getByRole("switch", { name: TASK_LEARNING_LABEL, exact: true }) });
/** The row is one line: nothing stands under the switches. */
const noLineUnder = async (window: Locator, where: string) => same(await window.locator(".sched-switches > :not(label)").count(), 0, `${where}: no text under the Learning row`);

/** The Scheduled page, from the room list the page already holds. */
async function bySchedulePage(page: Page, task: string): Promise<Locator> {
	await page.evaluate(() => { location.hash = "#/scheduled"; });
	await page.locator(".task-row").filter({ has: page.getByRole("button", { name: task, exact: true }) }).getByRole("button", { name: task, exact: true }).click();
	await taskWindow(page).waitFor();
	return taskWindow(page);
}

/** Room settings, Scheduled, of the task's room: a page only a shared server has. */
async function byRoomSettings(page: Page, task: string, room: string): Promise<Locator> {
	await openRoomSettings(page.locator(".persistent-agent-card").filter({ hasText: room }));
	await page.locator(".rs-shell").waitFor();
	await goToPage(page, "Scheduled");
	await page.locator(".room-task-open").filter({ hasText: task }).click();
	await taskWindow(page).waitFor();
	return taskWindow(page);
}
const WAYS_IN: Record<string, (page: Page, task: string) => Promise<Locator>> = { "the Scheduled page": bySchedulePage };

/** Waits until the page has painted twice since now: any transition a change started has run by then. */
const twoFrames = (page: Page) => page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));

/** Every state the switch showed was off and locked, beside one of the row's two labels (`label` where it must be that one); and it never slid. */
function offAndLockedThroughout(frames: Frame[], runs: string[], where: string, label?: string): void {
	assert(frames.length > 0, `${where}: the switch was seen`);
	for (const frame of frames) assert(!frame.checked && frame.disabled && (label ? frame.label === label : frame.label === TASK_LEARNING_LABEL || frame.label === TASK_LEARNING_ROOM_OFF_LABEL), `${where}: every frame off and locked${label ? `, beside "${label}"` : ""}, got ${JSON.stringify(frames)}`);
	same(runs.length, 0, `${where}: the switch never slides, got ${JSON.stringify(runs)}`);
}

/** Where a switch and its words stand, in CSS pixels, once nothing on the page moves. */
type Box = { left: number; right: number; top: number; bottom: number; width: number; height: number };
type SwitchLook = { checked: boolean; disabled: boolean; opacity: number; box: Box; words: Box | null; lineHeight: number; knobFromLeft: number; knobFromRight: number; inset: number };
/** Each switch in `scope` (a selector) with the box of its words beside it: the knob's gaps to the track's two inner edges, and the gap it keeps when at rest. */
async function switchLooks(page: Page, scope: string): Promise<SwitchLook[]> {
	await page.waitForFunction(() => document.getAnimations().length === 0);
	return page.evaluate((scope) => [...document.querySelectorAll<HTMLInputElement>(`${scope} input[role=switch]`)].map((one) => {
		const box = (element: Element): Box => { const r = element.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
		const track = getComputedStyle(one), knob = getComputedStyle(one, "::before");
		const inner = one.getBoundingClientRect().width - parseFloat(track.borderLeftWidth) - parseFloat(track.borderRightWidth);
		const shift = knob.transform === "none" ? 0 : new DOMMatrixReadOnly(knob.transform).m41;
		const knobFromLeft = parseFloat(knob.left) + shift;
		const words = one.closest("label")?.querySelector("span") ?? null;
		return { checked: one.checked, disabled: one.disabled, opacity: Number(track.opacity), box: box(one), words: words && box(words), lineHeight: words ? parseFloat(getComputedStyle(words).lineHeight) : 0, knobFromLeft, knobFromRight: inner - knobFromLeft - parseFloat(knob.width), inset: parseFloat(knob.left) };
	}), scope);
}
const near = (a: number, b: number, within = 0.5) => Math.abs(a - b) <= within;
const centre = (box: Box) => (box.top + box.bottom) / 2;
const px = (n: number) => Math.round(n * 100) / 100;
/** Off: the knob fully at the left; on: fully at the right, as far in from that edge; locked: off and dimmed. */
function knobAtRest(look: SwitchLook, where: string): void {
	if (look.checked) assert(near(look.knobFromRight, look.inset), `${where}: on, the knob is fully at the right, got ${px(look.knobFromRight)} px from it, ${px(look.inset)} at rest`);
	else assert(near(look.knobFromLeft, look.inset), `${where}: off, the knob is fully at the left, got ${px(look.knobFromLeft)} px from it, ${px(look.inset)} at rest`);
	if (look.disabled) assert(!look.checked && look.opacity < 1, `${where}: locked is off and dimmed, got ${JSON.stringify({ checked: look.checked, opacity: look.opacity })}`);
}

const failed: string[] = [];
async function row(name: string, work: () => Promise<void>): Promise<void> {
	try {
		await work();
		console.log(`  ok  ${name}`);
	} catch (error) {
		failed.push(`${name}: ${(error as Error).message.split("\n").filter((line, i) => i === 0 || /waiting for/.test(line)).slice(0, 2).join(" ")}`);
		console.log(`  FAIL ${failed.at(-1)}`);
	}
}

let server: ChildProcessWithoutNullStreams | null = null;
try {
	server = startSmokeServer({
		env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv,
		stdio: ["ignore", "pipe", "pipe"],
	});
	await waitForServer(server, baseUrl, { tries: 100 });
	for (const room of [OFF_ROOM, ON_ROOM]) ids[room] = (await api("POST", "/api/persistent-agents", { displayName: room, userName: "Synthetic User", preferredUserAddress: "Synthetic User" })).agent.id;
	const newTask = (room: string, name: string, memoryOff: boolean) => api("POST", `/api/persistent-agents/${ids[room]}/schedules`, { name, type: "cron", schedule: "0 0 9 * * 1", prompt: `Write the ${name.toLowerCase()}.`, enabled: true, memoryOff });
	await newTask(OFF_ROOM, OFF_TASK, false);
	await newTask(OFF_ROOM, OFF_TASK_KEPT_OFF, true);
	await newTask(ON_ROOM, ON_TASK, false);
	await api("PUT", `/api/persistent-agents/${ids[OFF_ROOM]}/memory-switch`, { on: false });
	await api("PUT", `/api/persistent-agents/${ids[ON_ROOM]}/memory-switch`, { on: true });

	const browser = await chromium.launch();
	try {
		for (const [way, open] of Object.entries(WAYS_IN)) {
			await row(`by ${way}, in a room whose Learning is off, the task's switch is off and locked from the first frame, while the room's read is out and after, with no slide`, async () => {
				const page = await openPage(browser);
				try {
					const release = await holdLearningRead(page, OFF_ROOM);
					await resetFrames(page);
					const window = await open(page, OFF_TASK);
					offAndLockedThroughout((await framesOf(page)).frames, [], `${way}, the read still out: the room list already says Learning is off`, TASK_LEARNING_ROOM_OFF_LABEL);
					same(await learningLabel(window).innerText(), TASK_LEARNING_ROOM_OFF_LABEL, `${way}: the row says the room's Learning is off`);
					await noLineUnder(window, way);
					await release();
					await twoFrames(page);
					const { frames, runs } = await framesOf(page);
					offAndLockedThroughout(frames, runs, `${way}, the read landed`, TASK_LEARNING_ROOM_OFF_LABEL);
					same(await learningSwitch(window).isChecked(), false, `${way}: off`);
					same(await learningSwitch(window).isDisabled(), true, `${way}: locked`);
				} finally {
					await page.context().close();
				}
			});
			await row(`by ${way}, where the page doesn't know the room's Learning, the switch is off and locked beside its own label until the read lands, then takes its state with no slide`, async () => {
				const page = await openPage(browser, listWithoutLearning);
				try {
					const release = await holdLearningRead(page, OFF_ROOM);
					await resetFrames(page);
					const window = await open(page, OFF_TASK);
					const waiting = (await framesOf(page)).frames;
					offAndLockedThroughout(waiting, [], `${way}, the read still out: the row's own label, never one that turns out wrong`, TASK_LEARNING_LABEL);
					await release();
					await learningLabel(window).getByText(TASK_LEARNING_ROOM_OFF_LABEL, { exact: true }).waitFor();
					await twoFrames(page);
					const { frames, runs } = await framesOf(page);
					offAndLockedThroughout(frames, runs, `${way}, the read landed`);
				} finally {
					await page.context().close();
				}
			});
			await row(`by ${way}, where the page doesn't know the room's Learning and it is on, the switch is off and locked beside its own label until the read lands, then on with no slide, never saying the room's Learning is off`, async () => {
				const page = await openPage(browser, listWithoutLearning);
				try {
					const release = await holdLearningRead(page, ON_ROOM);
					await resetFrames(page);
					const window = await open(page, ON_TASK);
					const waiting = (await framesOf(page)).frames;
					offAndLockedThroughout(waiting, [], `${way}, the read still out`, TASK_LEARNING_LABEL);
					await resetFrames(page);
					await release();
					await learningSwitch(window).and(page.locator(":checked:enabled")).waitFor();
					await twoFrames(page);
					const { frames, runs } = await framesOf(page);
					assert(frames.length > 0 && frames.every((frame) => frame.checked && !frame.disabled && frame.label === TASK_LEARNING_LABEL), `${way}: once the read lands, on and free beside its own label, got ${JSON.stringify(frames)}`);
					same(runs.length, 0, `${way}: the switch takes its state with no slide, got ${JSON.stringify(runs)}`);
				} finally {
					await page.context().close();
				}
			});
			await row(`by ${way}, in a room whose Learning is on, the task's switch is on from the first frame and takes a press`, async () => {
				const page = await openPage(browser);
				try {
					const release = await holdLearningRead(page, ON_ROOM);
					await resetFrames(page);
					const window = await open(page, ON_TASK);
					await release();
					await twoFrames(page);
					const { frames, runs } = await framesOf(page);
					assert(frames.length > 0 && frames.every((frame) => frame.checked && !frame.disabled && frame.label === TASK_LEARNING_LABEL), `${way}: every frame on, free, beside its own label, got ${JSON.stringify(frames)}`);
					same(runs.length, 0, `${way}: the switch never slides on its own, got ${JSON.stringify(runs)}`);
					await noLineUnder(window, way);
					await learningSwitch(window).click();
					same(await learningSwitch(window).isChecked(), false, `${way}: a press turns it off`);
					same(await learningLabel(window).innerText(), TASK_LEARNING_LABEL, `${way}: switched off, the row keeps its label`);
					await noLineUnder(window, `${way}, switched off`);
				} finally {
					await page.context().close();
				}
			});
		}

		await row("a room chosen in a new task's window takes its Learning from the first frame: off and locked in a room whose Learning is off, with no slide, then on in one whose Learning is on", async () => {
			const page = await openPage(browser);
			try {
				await page.evaluate(() => { location.hash = "#/scheduled"; });
				await page.getByRole("button", { name: "New task", exact: true }).first().click();
				const window = taskWindow(page, "New task");
				await window.getByRole("button", { name: "More", exact: true }).click();
				const release = await holdLearningRead(page, OFF_ROOM);
				await resetFrames(page);
				await window.getByRole("button", { name: /^Room:/ }).click();
				await page.getByRole("menuitemradio", { name: OFF_ROOM, exact: true }).click();
				await learningLabel(window).getByText(TASK_LEARNING_ROOM_OFF_LABEL, { exact: true }).waitFor();
				await release();
				await twoFrames(page);
				const { frames, runs } = await framesOf(page);
				offAndLockedThroughout(frames.slice(frames.findIndex((frame) => frame.label === TASK_LEARNING_ROOM_OFF_LABEL || frame.disabled)), runs, "the room whose Learning is off chosen");
				await window.getByRole("button", { name: /^Room:/ }).click();
				await page.getByRole("menuitemradio", { name: ON_ROOM, exact: true }).click();
				await learningLabel(window).getByText(TASK_LEARNING_LABEL, { exact: true }).waitFor();
				await learningSwitch(window).and(page.locator(":checked:enabled")).waitFor();
				same(await learningSwitch(window).isChecked() && await learningSwitch(window).isEnabled(), true, "the room whose Learning is on chosen: on and free");
			} finally {
				await page.context().close();
			}
		});

		const SCREENS = { desktop: (theme: Theme) => desktop(1440, 900, theme), "390 wide": (theme: Theme) => phone(theme) } as const;
		for (const [screenName, screen] of Object.entries(SCREENS)) for (const theme of [LIGHT, DARK] as const) {
			for (const [way, open] of Object.entries(WAYS_IN)) {
				await row(`by ${way}, ${screenName}, ${theme}: the window's two switches share their right edge and size, each centred on its words, the words beside it; the knob at rest on, switched off and locked`, async () => {
					const page = await openPage(browser, undefined, screen(theme));
					try {
						const numbers: string[] = [];
						for (const [state, room, task] of [["on", ON_ROOM, ON_TASK], ["switched off", ON_ROOM, ON_TASK], ["locked", OFF_ROOM, OFF_TASK]] as const) {
							const window = await open(page, task);
							if (room === ON_ROOM) await learningSwitch(window).and(page.locator(":checked:enabled")).waitFor();
							else await learningLabel(window).getByText(TASK_LEARNING_ROOM_OFF_LABEL, { exact: true }).waitFor();
							if (state === "switched off") await learningSwitch(window).click();
							const looks = await switchLooks(page, ".sched-dialog .sched-switches");
							same(looks.length, 2, `${state}: two switches`);
							const [tell, learn] = looks as [SwitchLook, SwitchLook];
							same(learn.checked, state === "on", `${state}: the Learning switch's state`);
							same(learn.disabled, state === "locked", `${state}: locked only in a room whose Learning is off`);
							const where = `${state}`;
							assert(near(tell.box.right, learn.box.right), `${where}: one right edge, got ${px(tell.box.right)} and ${px(learn.box.right)}`);
							assert(near(tell.box.width, learn.box.width) && near(tell.box.height, learn.box.height), `${where}: one size, got ${px(tell.box.width)}x${px(tell.box.height)} and ${px(learn.box.width)}x${px(learn.box.height)}`);
							for (const [name, look] of [["Only tell me", tell], ["Learning", learn]] as const) {
								assert(look.words, `${where}, ${name}: its words`);
								assert(near(centre(look.box), centre(look.words!), 1), `${where}, ${name}: centred on its words, got the switch's centre at ${px(centre(look.box))} and its words' at ${px(centre(look.words!))}`);
								assert(look.words!.right <= look.box.left, `${where}, ${name}: the words stand beside the switch, never under or over it, got words to ${px(look.words!.right)}, switch from ${px(look.box.left)}`);
								knobAtRest(look, `${where}, ${name}`);
							}
							numbers.push(`${state}: right ${px(tell.box.right)}/${px(learn.box.right)}, size ${px(learn.box.width)}x${px(learn.box.height)}, centre-to-words ${px(centre(tell.box) - centre(tell.words!))}/${px(centre(learn.box) - centre(learn.words!))}, Learning words ${Math.round(learn.words!.height / learn.lineHeight)} line(s), knob ${px(learn.knobFromLeft)}|${px(learn.knobFromRight)}${learn.disabled ? `, opacity ${learn.opacity}` : ""}`);
							await window.getByRole("button", { name: "Cancel", exact: true }).click();
							await window.waitFor({ state: "detached" });
							if (await page.locator(".settings-dialog").count()) {
								await page.locator(".settings-dialog-close").first().click();
								await page.locator(".settings-dialog").first().waitFor({ state: "detached" });
							}
						}
						console.log(`       ${numbers.join("; ")}`);
					} finally {
						await page.context().close();
					}
				});
			}
			const besideWhat = "its row";
			await row(`the Scheduled page's list, ${screenName}, ${theme}: each task's switch at one right edge down the list, centred on ${besideWhat}`, async () => {
				const page = await openPage(browser, undefined, screen(theme));
				try {
					await page.evaluate(() => { location.hash = "#/scheduled"; });
					await page.locator(".task-row input[role=switch]").nth(2).waitFor();
					const rows = await page.evaluate(() => [...document.querySelectorAll(".task-row")].map((one) => { const r = one.getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; }));
					const looks = await switchLooks(page, ".task-row");
					same(looks.length, 3, "a switch for each of the three tasks");
					const numbers = looks.map((look, i) => {
						assert(near(look.box.right, looks[0]!.box.right), `task ${i + 1}: one right edge down the list, got ${px(look.box.right)} and ${px(looks[0]!.box.right)}`);
						assert(near(look.box.width, looks[0]!.box.width) && near(look.box.height, looks[0]!.box.height), `task ${i + 1}: one size down the list`);
						assert(near(centre(look.box), (rows[i]!.top + rows[i]!.bottom) / 2, 1), `task ${i + 1}: centred on ${besideWhat}, got ${px(centre(look.box))} and theirs ${px((rows[i]!.top + rows[i]!.bottom) / 2)}`);
						knobAtRest(look, `task ${i + 1}`);
						return `right ${px(look.box.right)}, centre offset ${px(centre(look.box) - (rows[i]!.top + rows[i]!.bottom) / 2)}`;
					});
					console.log(`       ${numbers.join("; ")}`);
				} finally {
					await page.context().close();
				}
			});
		}

		await row("on a shared server a task opened from Room settings has no Learning switch", async () => {
			const page = await openPage(browser, undefined, desktop(), true);
			try {
				const window = await byRoomSettings(page, ON_TASK, ON_ROOM);
				await window.getByRole("button", { name: "Save", exact: true }).waitFor();
				await twoFrames(page);
				same(await learningSwitch(window).count(), 0, "no switch");
				same((await framesOf(page)).frames.length, 0, "and none for a moment");
			} finally {
				await page.context().close();
			}
		});

		await row("opening a task's window, the room's read landing, and Save never change the task's own Learning switch as saved", async () => {
			const page = await openPage(browser);
			const sent: unknown[] = [];
			page.on("request", (request) => { if (request.method() === "PATCH" && request.url().includes("/schedules/")) sent.push(JSON.parse(request.postData() ?? "{}")); });
			try {
				for (const [room, task, was] of [[OFF_ROOM, OFF_TASK, false], [OFF_ROOM, OFF_TASK_KEPT_OFF, true], [ON_ROOM, ON_TASK, false]] as const) {
					for (const [way, open] of Object.entries(WAYS_IN)) {
						// Save untouched, then Save with only the name changed and back.
						let named: string = task;
						for (const rename of [null, `${task} 2`, task]) {
							const window = await open(page, named);
							await (room === OFF_ROOM ? learningLabel(window).getByText(TASK_LEARNING_ROOM_OFF_LABEL, { exact: true }) : learningSwitch(window).and(page.locator(":checked:enabled"))).waitFor();
							if (rename) await window.getByRole("textbox", { name: "Name", exact: true }).fill(rename);
							await window.getByRole("button", { name: "Save", exact: true }).click();
							await window.waitFor({ state: "detached" });
							if (await page.locator(".settings-dialog").count()) {
								await page.locator(".settings-dialog-close").first().click();
								await page.locator(".settings-dialog").first().waitFor({ state: "detached" });
							}
							named = rename ?? named;
							same(await storedMemoryOff(room, named), was, `${way}, ${task}${rename ? ", renamed" : ""}: its own switch as saved`);
						}
					}
				}
				assert(sent.length > 0 && sent.every((body) => !("memoryOff" in (body as object))), `no Save sends the task's switch, got ${JSON.stringify(sent)}`);
			} finally {
				await page.context().close();
			}
		});
	} finally {
		await closeBrowser(browser);
	}
	assert(failed.length === 0, `${failed.length} rows failed:\n${failed.join("\n")}`);
	console.log("task learning switch ui smoke passed");
} finally {
	await stopSmokeServer(server);
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
