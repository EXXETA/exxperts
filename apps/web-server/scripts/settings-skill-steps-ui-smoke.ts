// The steps on Settings, Skills that no other smoke takes: a skill opens at its
// top and going back finds the list where it was; the review of an upload warns
// of hidden characters, opens the scripts and names a file outside the skill's
// folder; Escape closes only Add skill's menu, and Escape or a press beside the
// upload dialog only the dialog; on a phone Add to library stays above the
// keyboard; a repository or Browse featured that can't be read says so, with a
// way on; Update in the message above the list updates that skill; Update all
// leaves a skill with hidden characters as it is. The repositories are folders
// on this machine; throwaway HOME.
//
// Run: node scripts/run-smokes.mjs settings-skill-steps-ui
import { spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";
import { chromium, type Browser, type BrowserContextOptions, type Page } from "playwright";
import * as copy from "../../web-ui/src/skill-source-copy.js";
import { assert, desktop, goToPage, lookPages, phone, same } from "./settings-look-smoke-parts.js";
import { authedFetch, freePort, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

const waitUntil = waitEvery(50, 15_000);

{
	const executable = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!executable || !fs.existsSync(executable)) {
		console.log("settings skill steps ui smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const tempRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-settings-skill-steps-")));
const tempHome = path.join(tempRoot, "home");
const store = path.join(tempHome, ".exxperts", "agent", "skills");
const team = path.join(tempRoot, "team");
fs.mkdirSync(store, { recursive: true });
fs.mkdirSync(team, { recursive: true });
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;
const ROOM = "Monthly reporting";
const { openPage, openWindow } = lookPages({ baseUrl, room: ROOM });

function git(...args: string[]): void {
	const run = spawnSync("git", ["-c", "user.email=smoke@test", "-c", "user.name=Smoke", ...args], { cwd: team, encoding: "utf-8" });
	assert(run.status === 0, `git ${args.join(" ")}: ${run.stderr || run.stdout}`);
}
const manifest = (name: string, body: string) => `---\nname: ${name}\ndescription: About ${name}.\n---\n\n${body}\n`;
function writeSkill(root: string, name: string, body: string): void {
	fs.mkdirSync(path.join(root, name), { recursive: true });
	fs.writeFileSync(path.join(root, name, "SKILL.md"), manifest(name, body));
}
/** The team's repository with these skills' instructions, committed. */
function commit(skills: Record<string, string>): void {
	for (const [name, body] of Object.entries(skills)) writeSkill(team, name, body);
	git("add", "-A");
	git("commit", "-q", "-m", "next");
}
const installed = (name: string) => fs.readFileSync(path.join(store, name, "SKILL.md"), "utf-8");
async function post(route: string, body: unknown): Promise<any> {
	const answer = await authedFetch(`${baseUrl}${route}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
	const read = await answer.json();
	assert(answer.ok, `POST ${route}: ${answer.status} ${JSON.stringify(read)}`);
	return read;
}

const SKILLS = ".settings-dialog-pane .skills-page";
const button = (page: Page, name: string) => page.locator(".settings-dialog").getByRole("button", { name, exact: true });
const addButton = (page: Page) => button(page, copy.ADD_TO_LIBRARY);
const list = (page: Page) => page.locator(`${SKILLS} .skill-table`);
async function addWay(page: Page, way: keyof typeof copy.ADD_SKILL_WAYS): Promise<void> {
	await button(page, "Add skill").click();
	await page.getByRole("menuitem", { name: copy.ADD_SKILL_WAYS[way], exact: true }).click();
}
/** Uploads a zip of a skill with these instructions and opens its review. */
async function review(page: Page, body: string, files: string[] = []): Promise<void> {
	const zip = new JSZip();
	zip.file("report/SKILL.md", manifest("report", body));
	for (const file of files) zip.file(`report/${file}`, "x");
	await addWay(page, "upload");
	await page.locator(".skill-upload-input").setInputFiles({ name: "report.zip", mimeType: "application/octet-stream", buffer: await zip.generateAsync({ type: "nodebuffer" }) });
	await addButton(page).waitFor();
}
async function checkNow(page: Page, found: number): Promise<void> {
	await button(page, copy.CHECK_NOW).click();
	await page.getByText(copy.skillUpdatesFoundLine(found)).waitFor({ timeout: 30_000 });
}
/** The skills whose update the page asks the server for from now on. */
function updatesSent(page: Page): string[] {
	const sent: string[] = [];
	page.on("request", (request) => {
		const name = /\/api\/skills\/([^/]+)\/update$/.exec(new URL(request.url()).pathname)?.[1];
		if (name) sent.push(name);
	});
	return sent;
}

/** One row, on a page of its own with Settings, Skills open. */
async function row(browser: Browser, name: string, run: (page: Page) => Promise<void>, options: BrowserContextOptions = desktop()): Promise<void> {
	try {
		const page = await openPage(browser, options, "on");
		page.setDefaultTimeout(15_000);
		await openWindow(page, "settings");
		await goToPage(page, "Skills");
		await list(page).waitFor();
		await run(page);
		await page.context().close();
	} catch (error) {
		throw new Error(`${name}: ${(error as Error).message}`);
	}
	console.log(`  ok  ${name}`);
}

let server: ChildProcessWithoutNullStreams | null = null;
let browser: Browser | null = null;
try {
	// The list is longer than its window, and so is a skill's page.
	for (let i = 1; i <= 8; i++) writeSkill(store, `notes-${i}`, Array.from({ length: 30 }, (_, at) => `${at + 1}. Do the next thing.`).join("\n"));
	git("init", "-q", "-b", "main");
	commit({ pdf: "First.", letters: "First.", minutes: "First." });
	server = startSmokeServer({
		env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXETA_SKILLS_ALLOW_LOCAL_REPO: "1", EXXPERTS_SKILLS_FEATURED_SOURCES: JSON.stringify([{ source: team, author: "team" }]) }) as NodeJS.ProcessEnv,
		stdio: ["ignore", "pipe", "pipe"],
	});
	await waitForServer(server, baseUrl, { tries: 100 });
	await post("/api/persistent-agents", { displayName: ROOM, userName: "Synthetic User", preferredUserAddress: "Synthetic User" });
	const { token } = await post("/api/skills/repo/scan", { source: team });
	for (const name of ["pdf", "letters", "minutes"]) await post("/api/skills/repo/import", { token, path: name });
	browser = await chromium.launch();

	await row(browser, "a skill opens at its top, and going back finds the list where it was", async (page) => {
		const place = () => page.locator(".settings-dialog-pane").evaluate((pane) => Math.round(pane.scrollTop));
		const last = page.locator(`${SKILLS} .skill-table-row`).last();
		await last.scrollIntoViewIfNeeded();
		const left = await place();
		assert(left > 100, `the list is scrolled down (${left})`);
		await last.click();
		await page.locator(`${SKILLS} .skill-detail`).waitFor();
		same(await place(), 0, "where the skill's page opens");
		await page.locator(".settings-dialog-pane").evaluate((pane) => { pane.scrollTop = pane.scrollHeight; });
		await button(page, copy.SKILL_PAGE_BACK_NAME).click();
		await list(page).waitFor();
		same(await place(), left, "the list's place on going back");
	}, desktop(1440, 420));

	await row(browser, "the review warns of hidden characters", async (page) => {
		const warning = page.locator(SKILLS).getByRole("alert").filter({ hasText: "hidden character" });
		await review(page, "Read\u200b the\u202e figures.");
		assert(await warning.isVisible(), "no warning on a skill with hidden characters");
		await button(page, "Cancel").click();
		await review(page, "Read the figures.");
		same(await warning.count(), 0, "warnings on a skill without any");
	});

	await row(browser, "the review's Show scripts opens the scripts, and a line names a file outside the skill's folder", async (page) => {
		const outside = "../../brand/guide.pdf";
		const namesOutside = page.locator(SKILLS).getByText(copy.skillOutsideFolderLine(outside));
		await review(page, `Read ${outside} first.\n\n${"Then the next page.\n\n".repeat(40)}`, ["scripts/fill.py", "scripts/merge.py"]);
		assert(await namesOutside.isVisible(), "no line names the file outside the skill's folder");
		const scripts = page.locator(SKILLS).getByRole("button", { name: new RegExp(`^${copy.SKILL_FILE_KIND_NAMES.scripts}`) });
		await scripts.click();
		same(await scripts.getAttribute("aria-expanded"), "false", "the scripts folded away");
		await button(page, copy.SHOW_SCRIPTS).click();
		await waitUntil(() => scripts.evaluate((one) => one.getAttribute("aria-expanded") === "true" && one === document.activeElement), "Show scripts opens the scripts, with the keyboard on them");
		await page.locator(SKILLS).getByText("merge.py").waitFor();
		await button(page, "Cancel").click();
		await review(page, "Read guide.pdf first.");
		same([await namesOutside.count(), await button(page, copy.SHOW_SCRIPTS).count()], [0, 0], "the line and Show scripts on a skill with neither");
	});

	// Every file a skill will run shows before it is added: scrolled to its end, the review's last line, its last
	// script's name, ends above the foot that holds Add to library.
	for (const [width, options] of [["a desktop", desktop()], ["a phone", phone()]] as const) {
		await row(browser, `on ${width} the review's last file ends above its foot`, async (page) => {
			await review(page, "Read the figures, then fill the form.\n\n".repeat(60), ["scripts/fill.py", "scripts/merge.py", "scripts/send.py"]);
			const pane = page.locator(".settings-dialog-pane");
			const end = () => pane.evaluate((one) => { one.scrollTop = one.scrollHeight; return Math.round(one.scrollTop); });
			// Scrolled until the page stops moving: the review's instructions may still be laying out.
			await waitUntil(async () => (await end()) === (await end()), "the review scrolled to its end");
			const read = await page.evaluate(() => {
				const review = document.querySelector(".settings-dialog-pane .skill-review")!;
				const foot = review.querySelector(".skill-review-actions")!.getBoundingClientRect();
				const lines = [...review.querySelectorAll("*")].filter((one) => !one.closest(".skill-review-actions") && one.getClientRects().length && [...one.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent!.trim()));
				const last = lines.at(-1)!;
				return { text: last.textContent!.trim(), bottom: Math.round(last.getBoundingClientRect().bottom), footTop: Math.round(foot.top) };
			});
			assert(/send\.py$/.test(read.text), `the review's last line is its last script, got ${JSON.stringify(read.text)}`);
			assert(read.bottom <= read.footTop, `the last script, ${read.text}, ends at ${read.bottom}, under the foot that starts at ${read.footTop}`);
		}, options);
	}

	await row(browser, "Escape closes only Add skill's menu, and Escape or a press beside the upload dialog only the dialog", async (page) => {
		await button(page, "Add skill").click();
		await page.getByRole("menu").waitFor();
		await page.keyboard.press("Escape");
		await page.getByRole("menu").waitFor({ state: "detached" });
		assert(await list(page).isVisible(), "Escape on the menu closes the settings window too");
		const dialog = page.getByRole("dialog", { name: "Upload skill" });
		for (const [how, close] of [["Escape", () => page.keyboard.press("Escape")], ["a press beside it", () => page.mouse.click(4, 4)]] as const) {
			await addWay(page, "upload");
			await dialog.waitFor();
			await close();
			await dialog.waitFor({ state: "detached" }).catch(() => { throw new Error(`${how} leaves the dialog open`); });
			assert(await list(page).isVisible(), `${how} closes the settings window too`);
		}
	});

	await row(browser, "on a phone Add to library stays above the keyboard", async (page) => {
		const keyboard = 300;
		await review(page, "Read the figures.\n\n".repeat(40));
		await page.locator(SKILLS).getByRole("textbox").first().focus();
		// A phone's keyboard shrinks the part of the page that shows.
		await page.evaluate((keyboard) => {
			Object.defineProperty(window.visualViewport!, "height", { configurable: true, get: () => window.innerHeight - keyboard });
			window.visualViewport!.dispatchEvent(new Event("resize"));
		}, keyboard);
		await waitUntil(() => addButton(page).evaluate((one, keyboard) => {
			const box = one.getBoundingClientRect();
			return box.bottom <= window.innerHeight - keyboard && one.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
		}, keyboard), "Add to library can be pressed above the keyboard");
	}, phone());

	await row(browser, "a repository that can't be read says why, and another address works after it", async (page) => {
		await addWay(page, "repository");
		const address = page.locator(SKILLS).getByRole("textbox");
		const missing = path.join(tempRoot, "missing");
		const refused = await authedFetch(`${baseUrl}/api/skills/repo/scan`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ source: missing }) });
		const why = (await refused.json()).error as string;
		assert(!refused.ok && why, "the server refuses an address with nothing there, and says why");
		await address.fill(missing);
		await button(page, "Scan").click();
		await page.locator(SKILLS).getByText(why).waitFor();
		// No host here asks for a sign-in, so the server's answer for one that does is given to the page.
		const signIn = "This computer has no sign-in for gitlab.example.com.";
		await page.route("**/api/skills/repo/scan", (route) => route.fulfill({ status: 502, json: { error: copy.repositoryFailedLine({ reason: "sign-in", message: signIn, host: "gitlab.example.com" }, undefined, "pasted") } }));
		await address.fill("https://gitlab.example.com/team/skills");
		await button(page, "Scan").click();
		await page.locator(SKILLS).getByText(signIn).waitFor();
		assert(await page.locator(SKILLS).getByText(copy.REPOSITORY_UPLOAD_INSTEAD_LINE).isVisible(), "a repository that needs a sign-in names the way without one");
		await page.unroute("**/api/skills/repo/scan");
		await address.fill(team);
		await button(page, "Scan").click();
		await page.locator(SKILLS).getByRole("button", { name: /^minutes/ }).waitFor();
		same([await page.locator(SKILLS).getByText(signIn).count()], [0], "the last failure after a scan that worked");
	});

	await row(browser, "Browse featured that can't be read says why, and Try again reads it again", async (page) => {
		const why = "Couldn't load the featured sources.";
		await page.route("**/api/skills/featured", (route) => route.fulfill({ status: 500, json: { error: why } }));
		await addWay(page, "featured");
		await page.locator(SKILLS).getByText(why).waitFor();
		await page.unroute("**/api/skills/featured");
		await button(page, "Try again").click();
		await button(page, "Review and add minutes").waitFor();
	});

	await row(browser, "Update in the message above the list updates that skill", async (page) => {
		commit({ pdf: "Second." });
		await checkNow(page, 1);
		const sent = updatesSent(page);
		await page.getByRole("status").getByRole("button", { name: `${copy.UPDATE_SKILL} pdf` }).click();
		await page.getByText(copy.skillUpdatedNotice("pdf")).waitFor();
		same(sent, ["pdf"], "the updates sent");
		assert(installed("pdf").includes("Second."), "pdf isn't the new version");
		assert(await list(page).isVisible(), "the update left the list");
	});

	await row(browser, "Update all leaves a skill with hidden characters waiting", async (page) => {
		commit({ pdf: "Third.", letters: "Second,\u200b hidden.", minutes: "Second." });
		await checkNow(page, 3);
		const sent = updatesSent(page);
		await button(page, copy.UPDATE_ALL).click();
		await page.getByText(copy.skillUpdateAllLine(2, [{ name: "letters", why: "waits", hasUpdate: true }])).waitFor()
			.catch(() => { throw new Error(`no line says letters is waiting; updates sent: ${sent.join(", ")}`); });
		same(sent.sort(), ["minutes", "pdf"], "the updates sent");
		assert(installed("pdf").includes("Third.") && installed("minutes").includes("Second."), "the other two aren't the new version");
		assert(installed("letters").includes("First."), "letters was changed");
		assert(await button(page, `${copy.UPDATE_SKILL} letters`).isVisible(), "letters lost its own Update");
	});
	console.log("settings skill steps ui smoke passed");
} finally {
	await browser?.close();
	await stopSmokeServer(server);
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
