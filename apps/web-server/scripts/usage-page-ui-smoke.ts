// The Usage page in each state it can be in, with made-up answers of its routes (usage-page-made-up.ts) at a fixed time:
// - one AI: how much of the plan is used, how it grew, where it goes, by room, by work and by model, and the rhythm;
// - several: which one needs the person comes first and is open, ChatGPT says what was used and where the rest is told,
//   a price nobody knows is never $0, a plan never shows money;
// - the monthly limit: set, refused and taken away; another month, and all of them; all numbers behind one press;
// - the first days, never used, and unreadable: a line and something to press; nothing runs out on a phone.
// - one box for each connection there is now, also after a new name; those no longer connected in one closed line, off
//   which each can be taken while its answers stay in all sums; and every way to Usage opens it inside Settings.
// Serves apps/web-ui/dist, so build that first. Offline: no model is called.
// OUT=<folder> takes pictures of every state instead (ONLY=<part of a name> for some).
import { type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Page } from "playwright";
import { openAppHome } from "./smoke-open-app.js";
import { freePort, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";
import { limitAnswer, madeUp, NOW, type State } from "./usage-page-made-up.js";

const waitUntil = waitEvery(150);
function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("usage page smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-usage-page-"));
const tempHome = path.join(tempRoot, "home");
const agentsRoot = path.join(tempHome, ".exxperts", "app", "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
process.env.HOME = tempHome;
process.env.USERPROFILE = tempHome;
// The app's state follows these before HOME: left set, the smoke would write into the profile they name.
delete process.env.EXXPERTS_DATA_DIR;
delete process.env.EXXPERTS_STATE_HOME;
process.env.EXXPERTS_CODING_AGENT_DIR = agentDir;
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = agentsRoot;

let server: ChildProcessWithoutNullStreams | undefined;
const output: string[] = [];
try {
	const agents = await import("../src/persistent-agents.js");
	const rooms = ["Taxes", "Newsletter", "Family trip", "Job search", "Thesis", "Kitchen renovation"].map((name) => ({ id: agents.createPersistentAgentFromScaffoldInput({ displayName: name, userName: "Sam Keller", preferredUserAddress: "Sam" }).agent.agentId, name }));

	server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv });
	server.stdout.on("data", (chunk) => output.push(String(chunk)));
	server.stderr.on("data", (chunk) => output.push(String(chunk)));
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 60_000);

	const browser = await chromium.launch(), errors: string[] = [];
	/** A window of its own, whose Usage page is opened anew in the state asked for. */
	const openWindow = async (width: number, theme: "light" | "dark" = "light") => {
		const context = await browser.newContext({ viewport: { width, height: width < 500 ? 844 : 900 }, deviceScaleFactor: process.env.OUT ? 2 : 1, colorScheme: theme, timezoneId: "Europe/Zurich", locale: "en-GB", reducedMotion: "reduce" });
		const page = await context.newPage();
		page.on("pageerror", (error) => errors.push(error.message));
		await page.clock.setFixedTime(NOW);
		const states = madeUp(rooms);
		let state: State = "plan", saves = true;
		await page.route("**/api/usage/sums*", (route) => { const { sums } = states[state]; return sums === "unreadable" ? route.fulfill({ status: 500, json: { code: "usage_unreadable" } }) : route.fulfill({ json: sums }); });
		await page.route("**/api/usage/plans", async (route) => {
			const { hidden } = await (await route.fetch()).json() as { hidden: Record<string, number> };
			return route.fulfill({ json: { plans: states[state].plans, connected: states[state].connected, hidden } });
		});
		await page.route("**/api/usage/limit", (route) => {
			if (route.request().method() !== "PUT") return route.fulfill({ json: limitAnswer(states[state], rooms) });
			if (!saves) return route.fulfill({ status: 500, json: { error: "The limit could not be saved. Try again." } });
			const { room, limit } = route.request().postDataJSON() as { room: string | null; limit: number | null }, now = states[state].limit;
			if (room === null) now.all = limit; else if (limit === null) delete now.rooms[room]; else now.rooms[room] = limit;
			return route.fulfill({ json: { ok: true } });
		});
		await openAppHome(page, baseUrl);
		const open = async (next: State): Promise<void> => {
			state = next;
			await page.evaluate((to) => { document.querySelector<HTMLElement>(".settings-dialog-close")?.click(); document.documentElement.dataset.theme = to; }, theme);
			await page.locator(".use-page").waitFor({ state: "detached" });
			// The page opens with what it showed last: it is looked at once all it reads anew has come and is drawn.
			const read = Promise.all(["sums", "plans", "limit"].map((part) => page.waitForResponse((answer) => new URL(answer.url()).pathname === `/api/usage/${part}`, { timeout: 20_000 }).then((answer) => answer.finished())));
			await page.evaluate(() => { location.hash = "#/dashboard"; });
			await read;
			await page.locator(":is(.use-head, .use-nothing, .use-page .unread-line)").first().waitFor({ timeout: 20_000 });
			await page.evaluate(() => new Promise((resolve) => setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(resolve)), 50)));
		};
		return { page, open, saving: (works: boolean) => { saves = works; }, tab: (name: string) => page.locator(".use-tabs > button").filter({ hasText: name }) };
	};
	const runsOut = (page: Page): Promise<boolean> => page.evaluate(() => document.documentElement.scrollWidth > innerWidth || [...document.querySelectorAll(".landing")].some((one) => one.scrollWidth > one.clientWidth));
	try {
		if (process.env.OUT) await pictures(process.env.OUT, new RegExp(process.env.ONLY ?? ""));
		else await Promise.all([one(), several(), moneyAndTime(), nothing(), phone(), noLongerConnected(), waysIn()]);
		assert(errors.length === 0, `the page threw: ${errors.join("; ")}`);
	} finally {
		await browser.close();
	}

	/** One plan alone: its limit, where it went and the rhythm. */
	async function one(): Promise<void> {
		const { page, open } = await openWindow(1440);
		await open("plan");
		const usage = page.locator(".use-page"), said = () => usage.locator(".use-answer").innerText();
		assert((await page.locator(".use-tabs").count()) === 0, "one AI needs no tabs");
		assert((await usage.locator(".use-head").innerText()) === "Claude: 48% used this week", `the plan's week, got ${await said()}`);
		assert((await usage.locator(".use-line").innerText()) === "It lasts at this pace: about 61% when it starts again on Friday at 09:00. Everything you do on this plan counts, also outside exxperts.", `where the week goes, got ${await said()}`);
		assert((await usage.locator(".use-picture").getAttribute("aria-label")) === "48% so far, about 61% by Fri 09:00", "the picture says itself in words");
		assert(/^5-hour limit\s+34%\s+starts again today at 23:10$/.test(await usage.locator(".use-five .list-row").innerText()), `the five hours stand under it, got ${await usage.locator(".use-five").innerText()}`);
		assert(!/\$|token|Monthly limit/.test(await usage.innerText()), "with a plan alone there is no money, no limit to set and no token");
		const went = page.getByRole("region", { name: "What used your AI most" }), rows = went.locator(".list-row");
		assert((await rows.count()) === 5 && (await went.locator(".room-door, .room-mark").count()) === 4 && (await went.getByText("Ask your rooms").count()) === 1, `each room with its door, got ${await went.innerText()}`);
		const shares = (await rows.locator(".use-share").allInnerTexts()).map(parseFloat);
		assert(Math.abs(shares.reduce((a, b) => a + b, 0) - 100) <= 3 && shares.every((share, i) => i === 0 || share <= shares[i - 1]!), `the parts make a whole, the biggest first, got ${shares}`);
		await went.getByRole("button", { name: "Kinds of work" }).click();
		await went.getByText("Scheduled tasks").waitFor();
		await went.getByRole("button", { name: "Models" }).click();
		await went.getByText("Claude Haiku 5.5").waitFor();
		const rhythm = page.getByRole("region", { name: "Your rhythm" });
		assert(/Mostly on Tuesdays, and between \d\d:00 and \d\d:00/.test(await rhythm.innerText()) && (await rhythm.locator(".use-rhythm-day:not(.is-hours)").count()) === 7, `the week with its hours, got ${await rhythm.innerText()}`);
		await rhythm.locator(".use-rhythm-day").nth(1).locator("i").nth(9).hover();
		assert(/answers/.test(await rhythm.locator(".use-tip").innerText()), "an hour under the pointer says its answers");
		console.log("  ok  one plan: how much is used, where it goes, who used it, and the rhythm");
	}

	/** Several AIs: what needs the person first, each with what is known of it. */
	async function several(): Promise<void> {
		const { page, open, tab } = await openWindow(1440, "dark");
		await open("several");
		const usage = page.locator(".use-page"), head = () => usage.locator(".use-head").innerText(), tabs = () => page.locator(".use-tabs > button").allInnerTexts();
		assert((await tabs()).length === 5 && (await page.locator(".use-tabs > .is-near").count()) === 0, `five AIs, none in need, got ${await tabs()}`);
		await tab("ChatGPT").click();
		assert(/^ChatGPT: \d+ answers in December$/.test(await head()) && (await usage.locator(".use-line").innerText()) === "ChatGPT doesn't tell apps how much of your plan is left. See it at ChatGPT", `ChatGPT says what was used here and what it doesn't tell, got ${await head()}`);
		assert((await usage.getByRole("link", { name: "See it at ChatGPT" }).getAttribute("href")) === "https://chatgpt.com/settings/usage", "ChatGPT's own page is one press away");
		assert((await usage.locator(".use-bars i").count()) > 10 && (await page.getByRole("region", { name: "What used your AI most" }).locator(".list-row").count()) === 4, "ChatGPT's answers by day and by room");
		await tab("Work gateway").click();
		assert(/answers/.test(await head()) && !/\$0(\D|$)/.test(await usage.innerText()), "a price nobody knows is never $0");
		await tab("Claude key").click();
		assert(/^Claude key: about \$\d+ so far in December$/.test(await head()) && /Worked out from list prices/.test(await usage.locator(".use-line").innerText()), `what is worked out says so, got ${await head()}`);
		const comes = /about (\$[\d.]+) by the end/.exec(await usage.locator(".use-line").innerText())![1]!;
		assert((await usage.locator(".use-tag.is-end").innerText()) === `About ${comes}` && (await usage.locator(".use-picture").getAttribute("aria-label"))!.includes(`about ${comes} by`), "the picture says the same forecast as the line");
		await open("near");
		assert(/^Claude\n+86% used$/.test((await tabs())[0]!) && (await page.locator(".use-tabs > .is-near").count()) === 1 && (await head()) === "Claude: 86% used this week", `the one in need is first, marked and open, got ${JSON.stringify(await tabs())}`);
		assert((await usage.locator(".use-line").innerText()) === "At this pace it runs out tomorrow evening. It starts again on Friday at 09:00. Everything you do on this plan counts, also outside exxperts.", "when it runs out, no closer than it is known");
		assert(/^\$\d+\.\d\d$/.test((await tabs())[2]!.split("\n").at(-1)!), `what a gateway counted itself stands to the cent, got ${(await tabs())[2]}`);
		await open("reached");
		assert((await head()) === "Claude's limit is reached" && (await usage.locator(".use-line").innerText()) === "The 5-hour limit starts again today at 23:10. Everything you do on this plan counts, also outside exxperts.", `which limit is reached, got ${await head()}`);
		await tab("ChatGPT").click();
		assert((await usage.locator(".use-line").innerText()) === "ChatGPT said so today at 20:42 and doesn't tell apps when it starts again. See it at ChatGPT", "ChatGPT's limit, with no guess when it starts again");
		await open("told");
		assert((await head()) === "ChatGPT: 37% used this week" && /Read today at 18:30\. Everything you do on this plan counts/.test(await usage.locator(".use-line").innerText()), "where ChatGPT does tell it, it stands like any other plan's, with the time it was read");
		console.log("  ok  several AIs: the one in need comes first, ChatGPT says all it lets apps know, no made-up money");
	}

	/** The monthly limit, other months, and all numbers. */
	async function moneyAndTime(): Promise<void> {
		const { page, open, saving, tab } = await openWindow(1440);
		await open("first");
		await tab("Claude").click();
		const limit = page.getByRole("region", { name: "Monthly limit" }), all = limit.locator(".list-row").first();
		assert(/^All rooms\s+None\s+Set a limit$/.test(await all.innerText()), `no limit yet, got ${await all.innerText()}`);
		await all.getByRole("button", { name: "Set a limit for all rooms" }).click();
		const amount = limit.getByRole("textbox", { name: "Monthly limit for all rooms, in dollars" });
		assert((await amount.inputValue()) === "20", "an amount is offered");
		saving(false);
		await amount.fill("12,50");
		await amount.press("Enter");
		await limit.getByText("The limit could not be saved. Try again.").waitFor();
		saving(true);
		await amount.press("Enter");
		await all.getByText("of $12.50").waitFor();
		await all.getByRole("button", { name: "Change the limit for all rooms" }).click();
		await limit.getByRole("button", { name: "Remove limit" }).click();
		await all.getByText("None").waitFor();
		await limit.getByRole("button", { name: "Limit one room" }).click();
		await limit.getByRole("menuitemradio", { name: "Taxes" }).click();
		await limit.getByRole("textbox").fill("0.10");
		await limit.getByRole("textbox").press("Enter");
		await page.locator(".use-tabs > .is-near").getByText(/Limit (near|reached)/).waitFor();
		console.log("  ok  the monthly limit: refused, set, taken away, and one for a room that marks the AI");

		await open("several");
		await page.getByTitle("Choose the month").click();
		assert((await page.getByRole("menuitem").allInnerTexts()).join() === "December,November,October,All time", "this month, the earlier ones, and all of them");
		await page.getByRole("menuitem", { name: "November" }).click();
		await page.locator(".use-head").getByText(/answers in November$/).waitFor();
		assert((await page.locator(".use-tabs .use-full").count()) === 0 && (await limit.count()) === 0, "a month that is over has no limit to show");
		await page.getByRole("button", { name: "All numbers" }).click();
		const numbers = page.getByRole("region", { name: "All numbers" });
		assert(/^GPT-6\.2 Sol\s+ChatGPT\s+\d+\s+\d[\d.]*[kM]\s+Included$/m.test(await numbers.innerText()) && /Kimi K2\.5\s+Work gateway\s+\d+\s+\S+\s+Price not known/.test(await numbers.innerText()), `each model with its counts, got ${await numbers.innerText()}`);
		assert((await page.getByRole("link", { name: "Download as a spreadsheet" }).getAttribute("href")) === "/api/usage/export.csv", "the spreadsheet can be downloaded");
		console.log("  ok  another month, and all numbers behind one press");
	}

	/** Never used, and unreadable. */
	async function nothing(): Promise<void> {
		const { page, open } = await openWindow(1440);
		await open("nothing");
		await page.getByText("No usage yet. Send a message in one of your rooms.").waitFor();
		assert((await page.locator(".use-page :is(button, a)").count()) === 1, "nothing used: a line and one thing to press");
		await open("key-added");
		await page.getByText("No usage yet. Send a message in one of your rooms.").waitFor();
		await page.getByRole("button", { name: "Set a limit for all rooms" }).click();
		await page.getByRole("button", { name: "Save", exact: true }).click();
		await page.getByRole("region", { name: "Monthly limit" }).getByText("$0 of $20").waitFor();
		await open("nothing");
		await page.getByRole("link", { name: "Go to your rooms" }).click();
		await page.locator(".use-page").waitFor({ state: "detached" });
		await open("unreadable");
		await page.getByText("Usage can't be shown right now.").waitFor();
		await page.getByRole("button", { name: "Try again" }).click();
		await page.getByText("Usage can't be shown right now.").waitFor();
		console.log("  ok  a page with nothing to show says why and has something to press");
	}

	/** Every state on a phone: nothing runs out sideways, and no name is cut. */
	async function phone(): Promise<void> {
		const { page, open } = await openWindow(390);
		for (const state of ["plan", "several", "removed", "near", "reached", "told", "first", "key-added", "nothing", "unreadable"] as const) {
			await open(state);
			if (state === "removed") await page.getByRole("button", { name: /^No longer connected/ }).click();
			assert(!(await runsOut(page)), `${state}: the page scrolls sideways on a phone`);
			const cut = await page.locator(".use-page :is(.list-row-title, .use-tab-name, .use-tabs small)").evaluateAll((all) => all.filter((one) => one.scrollWidth > one.clientWidth).map((one) => one.textContent));
			assert(cut.length === 0, `${state}: cut on a phone: ${cut.join(", ")}`);
		}
		console.log("  ok  every state fits a phone");
	}

	/** A gateway with a new name, and three that are gone. */
	async function noLongerConnected(): Promise<void> {
		const { page, open } = await openWindow(1440);
		await open("removed");
		const tabs = (await page.locator(".use-tabs .use-tab-name").allInnerTexts()).sort();
		assert(tabs.join() === "ChatGPT,Claude,Copilot,Work gateway", `one box for each one connected, got ${tabs}`);
		assert(!(await page.locator(".use-tabs").innerText()).includes("Price not known"), "a box says how many answers, not that nobody knows a price");
		const old = page.getByRole("region", { name: "No longer connected" }), rows = old.locator("li"), line = old.getByRole("button", { name: /^No longer connected/ });
		assert((await rows.count()) === 0 && /3$/.test(await line.innerText()), `the rest is one closed line, got ${await old.innerText()}`);
		await line.click();
		assert((await rows.allInnerTexts()).map((row) => row.split("\n")[0]).sort().join() === "All models test,OpenAI-compatible gateway,Trial", `each one that is gone, got ${await old.innerText()}`);
		await old.getByRole("button", { name: "Remove Trial from this list" }).click();
		await old.getByRole("button", { name: "Put Trial back" }).click();
		await old.getByRole("button", { name: "Remove Trial from this list" }).click();
		await old.getByRole("button", { name: "Put Trial back" }).waitFor();
		assert(/2$/.test(await line.innerText()), `one less, got ${await line.innerText()}`);
		await open("removed");
		await line.click();
		assert((await rows.count()) === 2 && !(await old.innerText()).includes("Trial"), `it stays off the list, got ${await old.innerText()}`);
		await page.getByRole("button", { name: "All numbers" }).click();
		const numbers = page.getByRole("region", { name: "All numbers" });
		assert(/Trial/.test(await numbers.innerText()), "and stays in the numbers");
		await numbers.locator("tr").last().scrollIntoViewIfNeeded();
		// Scrolled to its end, the last row is clear of the window's foot, and the cards go under the head, never under the window's cross.
		await page.locator(".settings-dialog-pane").evaluate((pane) => { pane.scrollTop = pane.scrollHeight; });
		const pane = (await page.locator(".settings-dialog-pane").boundingBox())!, last = (await numbers.boundingBox())!, head = (await page.locator(".use-page > .pane-top").boundingBox())!, cross = (await page.locator(".settings-dialog-close").filter({ visible: true }).boundingBox())!;
		assert(pane.y + pane.height - last.y - last.height >= 16, `the last row stands ${pane.y + pane.height - last.y - last.height} above the window's foot`);
		assert(Math.abs(head.y - pane.y) < 1 && head.y + head.height >= cross.y + cross.height, `the head covers what goes by the cross: ${JSON.stringify({ head, cross })}`);
		console.log("  ok  one box for each connection, the old ones in one closed line, and one taken off it still counts");
	}

	/** Usage is a page of Settings, wherever one comes from, and the page behind it stays. */
	async function waysIn(): Promise<void> {
		const { page, open } = await openWindow(1440);
		const inSettings = async (from: string, behind: string) => {
			await page.locator(".settings-dialog .use-page .use-head").waitFor();
			assert((await page.locator(".settings-dialog-nav .active").innerText()).trim() === "Usage", `${from}: Usage is the page marked in Settings' list`);
			await waitUntil(() => page.evaluate((at) => location.hash === at, behind), `${from}: the address is ${behind} again`);
			await page.keyboard.press("Escape");
			await page.locator(".settings-dialog").waitFor({ state: "detached" });
			assert((await page.evaluate(() => location.hash)) === behind, `${from}: the page behind stays`);
		};
		await open("plan");
		await inSettings("an address typed", "#/rooms");
		await page.evaluate(() => { location.hash = "#/dashboard"; });
		await inSettings("the same address once more", "#/rooms");
		await page.locator("aside.rooms-sidebar").getByRole("button", { name: "Scheduled", exact: true }).click();
		await waitUntil(() => page.evaluate(() => location.hash === "#/scheduled"), "Scheduled is open");
		await page.keyboard.press("ControlOrMeta+k");
		await page.keyboard.type("usage");
		await page.getByRole("option", { name: "Usage" }).first().waitFor();
		await page.keyboard.press("Enter");
		await inSettings("search", "#/scheduled");
		await page.goBack();
		await waitUntil(() => page.evaluate(() => location.hash === "#/rooms"), "Back goes to the page before, not to Usage");
		await page.goto("about:blank");
		await page.goto(`${baseUrl}/#/dashboard`);
		await inSettings("the page loaded at its old address", "#/rooms");
		await open("plan");
		await page.getByRole("region", { name: "What used your AI most" }).getByRole("link", { name: /Thesis/ }).click();
		await page.locator(".settings-dialog").waitFor({ state: "detached" });
		await page.locator(".workbench:not(.room-frame) .title").filter({ hasText: "Thesis" }).waitFor({ timeout: 20_000 });
		console.log("  ok  every way to Usage opens it inside Settings, and a room pressed there opens");
	}

	async function pictures(out: string, only: RegExp): Promise<void> {
		fs.mkdirSync(out, { recursive: true });
		const shots: [State, string?, string?][] = [["plan"], ["removed"], ["removed", "gone"], ["several"], ["several", "ChatGPT"], ["several", "Copilot"], ["several", "Claude key"], ["several", "Work gateway"], ["near"], ["reached"], ["told"], ["chatgpt"], ["first"], ["key-added"], ["nothing"], ["unreadable"], ["several", "Claude", "November"], ["several", "Claude", "All time"]];
		await Promise.all(([[1440, "light"], [1440, "dark"], [390, "light"], [390, "dark"]] as const).map(async ([width, theme]) => {
			const wanted = shots.map(([state, ai, month]) => ({ state, ai, month, name: [state, ai, month, width, theme].filter(Boolean).join("-").toLowerCase().replaceAll(" ", "-") })).filter(({ name }) => only.test(name));
			if (wanted.length === 0) return;
			const { page, open, tab } = await openWindow(width, theme);
			for (const { state, ai, month, name } of wanted) {
				await open(state);
				if (month) { await page.getByTitle("Choose the month").click(); await page.getByRole("menuitem", { name: month }).click(); }
				if (ai === "gone") await page.getByRole("button", { name: "No longer connected" }).click(); else if (ai) await tab(ai).first().click();
				await page.mouse.move(2, 2);
				await page.waitForTimeout(200);
				if (await runsOut(page)) console.log("RUNS OUT SIDEWAYS", name);
				if (ai === "gone") await page.locator(".use-gone").scrollIntoViewIfNeeded();
				await page.screenshot({ path: path.join(out, `${name}.png`) });
			}
		}));
		console.log(errors.length ? `PAGE ERRORS ${errors.join("; ")}` : "pictures taken");
	}
	console.log("usage page smoke: ok");
} catch (error) {
	console.error(output.join("").slice(-4_000));
	throw error;
} finally {
	if (server) await stopSmokeServer(server);
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
process.exit(0);
