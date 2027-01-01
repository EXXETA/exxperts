// Two profiles open at the same address, one after the other, and both may have a room called Budget: what a person
// typed in one and didn't send, and what they wrote in a file and couldn't save, is there again in that profile alone.
// What an earlier version kept under no profile comes back in the only one there is, and among several only in the one
// that holds its conversation. A page that can't be told which profile it shows leaves every profile's words where they are.
// Run: npm run smokes -- profile-words-ui
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type BrowserContext, type Page } from "playwright";
import { closeBrowser } from "./smoke-close-context.js";
import { LINE_END } from "./smoke-keys.js";
import { modelGateway } from "./smoke-model-gateway.js";
import { openAppHome, openRoomPanel } from "./smoke-open-app.js";
import { authedFetch, freePort, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("SKIPPED: profile-words-ui-smoke (Chromium not installed)");
	process.exit(0);
}

const waitUntil = waitEvery(100);
function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-profile-words-")));
const home = path.join(root, "home");
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;
const gateway = modelGateway();
await new Promise<void>((resolve) => gateway.server.listen(0, "127.0.0.1", resolve));

/** The standard profile, or the one by this name, with its room Budget and that room's file Plan.md. */
class Profile {
	private readonly dir: string;
	private server: ReturnType<typeof startSmokeServer> | undefined;
	constructor(private readonly name: string | null) {
		this.dir = name === null ? home : path.join(home, `.exxperts-${name}`);
	}
	/** The room's own file, which goes by the same place in every profile. */
	private get file() { return path.join(this.dir, ".exxperts", "app", "personalized-agents", "budget", "files", "Plan.md"); }
	get plan() { return fs.readFileSync(this.file, "utf-8"); }
	set plan(text: string) { fs.writeFileSync(this.file, text); }
	async start(): Promise<void> {
		const isNew = !fs.existsSync(path.join(this.dir, ".exxperts"));
		const app = path.join(this.dir, ".exxperts", "app"), agent = path.join(this.dir, ".exxperts", "agent");
		if (isNew) {
			for (const each of [app, agent]) fs.mkdirSync(each, { recursive: true, mode: 0o700 });
			gateway.writeSettings(agent, app);
		}
		// As the launcher starts the server for a profile (serverEnvForProfile).
		const env = { ...smokeHomeEnv(home, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV }), ...(this.name === null ? {} : { EXXPERTS_STATE_HOME: this.dir, EXXPERTS_CODING_AGENT_DIR: agent }) };
		this.server = startSmokeServer({ env: env as NodeJS.ProcessEnv });
		this.server.stdout.resume();
		this.server.stderr.resume();
		await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 60_000);
		if (!isNew) return;
		const ask = async (way: string, method: string, body: unknown) => {
			const response = await authedFetch(`${baseUrl}${way}`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
			assert(response.ok, `${way}, got ${response.status}`);
			return await response.json() as any;
		};
		const { agent: made } = await ask("/api/persistent-agents", "POST", { displayName: "Budget", userName: "Synthetic User", preferredUserAddress: "Synthetic User" });
		assert(made.agentId === "budget", `the room has the id every Budget gets, got ${made.agentId}`);
		await ask("/api/persistent-agents/budget/files", "POST", { filename: "Plan.md", contentBase64: Buffer.from("The plan\n").toString("base64") });
	}
	async stop(): Promise<void> {
		if (this.server) await stopSmokeServer(this.server);
		this.server = undefined;
	}
}

const box = (page: Page) => page.locator(".workbench:not(.room-frame) textarea").first();
const viewer = (page: Page) => page.locator(".artifact-viewer");
const boxHas = async (page: Page, text: string, what: string) => {
	let seen = "";
	await waitUntil(async () => (seen = await box(page).inputValue()) === text, what, 5_000).catch(() => { throw new Error(`${what}; the box has ${JSON.stringify(seen)}`); });
};
async function budget(context: BrowserContext): Promise<Page> {
	const page = await context.newPage();
	await openAppHome(page, baseUrl);
	await page.goto(`${baseUrl}/#/room/budget`);
	await page.locator(':is(button[title="Send"], .voice-talk-btn)').first().waitFor({ timeout: 30_000 });
	// What waits for this room is in the box a moment after it.
	await page.waitForTimeout(500);
	return page;
}
async function editPlan(page: Page): Promise<void> {
	await openRoomPanel(page, "Files");
	await page.locator(".attachments-browser").getByText("Plan", { exact: true }).click();
	await viewer(page).getByRole("button", { name: "Edit", exact: true }).click();
	await page.locator(".file-edit").waitFor({ timeout: 10_000 });
}
/** Writes these words into the plan while the app can't save, until the browser has them. */
async function writeUnsaved(page: Page, words: string): Promise<void> {
	await editPlan(page);
	await page.route((url) => url.pathname.endsWith("/files/Plan.md/text"), (route) => (route.request().method() === "POST" ? route.abort() : route.continue()));
	await page.locator(".file-edit").getByText("The plan").click();
	await page.keyboard.press(LINE_END);
	await page.keyboard.type(words);
	await page.waitForFunction((words) => Object.values({ ...localStorage }).some((kept) => kept.includes(words)), words, { timeout: 10_000 });
}
/** What was kept is in the editor again, and goes into the file: by itself, or as the person saves it. */
async function savedAfterAll(page: Page, profile: Profile, text: string, what: string): Promise<void> {
	await page.locator(".file-edit").getByText(text, { exact: true }).waitFor({ timeout: 10_000 });
	const save = viewer(page).getByRole("button", { name: "Save", exact: true });
	if (await save.count()) await save.click();
	await waitUntil(() => profile.plan === `${text}\n`, what, 10_000);
}
/** Longer than the page takes to keep what is typed, then the window is closed. */
async function closeIt(page: Page): Promise<void> {
	await page.waitForTimeout(3_000);
	await page.close();
}
/** What this browser keeps with these words in it gets the name a version before the profiles' marks gave it. How many there were. */
async function unmark(context: BrowserContext, having: string): Promise<number> {
	// A page of this address that runs nothing of the app.
	const page = await context.newPage();
	await page.route("**/still", (route) => route.fulfill({ contentType: "text/html", body: "still" }));
	await page.goto(`${baseUrl}/still`);
	const count = await page.evaluate((having) => {
		let count = 0;
		for (const [name, words] of Object.entries({ ...localStorage })) {
			const old = name.replace(/^(exxperts-left-words) [0-9a-f]{16} /, "$1 ").replace(/^(exxperts:file-draft:)[0-9a-f]{16}:/, "$1");
			if (old === name || !words.includes(having)) continue;
			localStorage.removeItem(name);
			localStorage.setItem(old, words);
			count += 1;
		}
		return count;
	}, having);
	await page.close();
	return count;
}

const standard = new Profile(null), demo = new Profile("demo"), twin = new Profile("twin");
const browser = await chromium.launch();
let failure: unknown;
try {
	await standard.start();
	const context = await browser.newContext({ viewport: { width: 1360, height: 850 }, serviceWorkers: "block" });
	let page = await budget(context);
	await box(page).fill("Kept by the version before");
	await writeUnsaved(page, " of the version before");
	await closeIt(page);
	assert(await unmark(context, "version before") === 2, "the box's words and the file's stand under a mark");
	page = await budget(context);
	await boxHas(page, "Kept by the version before", "with one profile, words kept under no mark are its own");
	await editPlan(page);
	await savedAfterAll(page, standard, "The plan of the version before", "and so is the text of a file, which is saved after all");
	await viewer(page).getByRole("button", { name: "Done", exact: true }).click();
	console.log("ok what the version before kept comes back where there is one profile");

	standard.plan = "The plan\n";
	await page.close();
	page = await budget(context);
	await box(page).fill("The salaries of the standard profile");
	await writeUnsaved(page, " of the standard profile");
	await closeIt(page);
	await standard.stop();

	await demo.start();
	page = await budget(context);
	await boxHas(page, "", "the other profile's Budget has nobody's words in its box");
	await editPlan(page);
	await page.waitForTimeout(2_000);
	assert(demo.plan === "The plan\n" && await page.locator(".file-edit").getByText("The plan", { exact: true }).count() === 1, `its file has its own text, got ${JSON.stringify(demo.plan)}`);
	await viewer(page).getByRole("button", { name: "Done", exact: true }).click();
	await box(page).fill("Typed in the demo");
	await closeIt(page);
	console.log("ok another profile's room of the same name gets neither unsent words nor a file's text");

	// Of before the marks, typed in this profile's Budget: the other profile leaves it where it is.
	assert(await unmark(context, "Typed in the demo") === 1, "the demo's words stand under a mark");
	await demo.stop();
	await standard.start();
	page = await budget(context);
	await boxHas(page, "The salaries of the standard profile", "back in the first profile, its words are there");
	assert(await page.evaluate(() => JSON.stringify({ ...localStorage }).includes("Typed in the demo")), "the demo's still wait");
	await editPlan(page);
	await savedAfterAll(page, standard, "The plan of the standard profile", "and its file's text is saved after all");
	await closeIt(page);
	await standard.stop();
	await demo.start();
	page = await budget(context);
	await boxHas(page, "Typed in the demo", "and come back in the demo");
	await page.close();
	console.log("ok each profile's words come back in it, and of the version before the ones whose conversation it has");

	page = await budget(context);
	await box(page).fill("The salaries of the demo");
	await closeIt(page);
	await demo.stop();
	await standard.start();
	page = await budget(context);
	await box(page).fill("The holidays of the standard profile");
	await closeIt(page);
	await standard.stop();
	const markFile = path.join(home, ".exxperts", "app", "data-mark");
	fs.renameSync(markFile, `${markFile}.away`);
	fs.mkdirSync(markFile);
	await standard.start();
	page = await budget(context);
	await boxHas(page, "", "a page that can't be told which profile it shows has nobody's words in its box");
	assert(await page.evaluate(() => { const kept = JSON.stringify({ ...localStorage }); return kept.includes("The salaries of the demo") && kept.includes("The holidays of the standard profile"); }), "and leaves both profiles' where they are");
	await closeIt(page);
	fs.rmdirSync(markFile);
	fs.renameSync(`${markFile}.away`, markFile);
	page = await budget(context);
	await boxHas(page, "The holidays of the standard profile", "once it can be told again, that profile's are back");
	await page.close();
	await standard.stop();
	await demo.start();
	page = await budget(context);
	await boxHas(page, "The salaries of the demo", "and so are the other's");
	await page.close();
	console.log("ok while a profile's mark can't be read, its page takes no profile's words");
	await context.close();

	const mark = async () => (await (await authedFetch(`${baseUrl}/api/remote/client-context`)).json() as { data?: string }).data;
	const demos = await mark();
	await demo.stop();
	// A profile copied by hand is a profile too.
	fs.cpSync(path.join(home, ".exxperts-demo"), path.join(home, ".exxperts-twin"), { recursive: true });
	await twin.start();
	const twins = await mark();
	await twin.stop();
	fs.rmSync(path.join(home, ".exxperts-twin", ".exxperts", "app", "data-mark"));
	fs.mkdirSync(path.join(home, ".exxperts-twin", ".exxperts", "app", "data-mark"));
	await twin.start();
	const unread = await mark();
	await twin.stop();
	await standard.start();
	const standards = await mark();
	assert([demos, twins, standards].every((each) => /^[0-9a-f]{16}$/.test(each ?? "")) && new Set([demos, twins, standards]).size === 3, `each profile has a mark of its own, got ${JSON.stringify([demos, twins, standards])}`);
	assert(unread === undefined, "none is made up where the profile's own can't be read");
	console.log("ok a profile copied by hand has a mark of its own, and one that can't be read is none");
} catch (error) {
	failure = error;
	try { await browser.contexts()[0]?.pages().at(-1)?.screenshot({ path: "/tmp/exxperts-smoke-failures/profile-words-ui.png" }); } catch {}
}
await closeBrowser(browser);
await standard.stop();
await demo.stop();
await twin.stop();
gateway.server.close();
fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
if (failure) throw failure;
console.log("profile-words-ui smoke: ok");
