// What three people missed in long jobs (new-user round 2), in a real room with a scripted model. A job on three sites asks
// once for all of them, and a second job that waits for one of them goes on by the same yes. A no is said on the result. A
// change that is asked for keeps the old report until the new one is there, with the words that asked and what they changed. A
// job started on Scheduled brings its report to the room's chat as well. A report can be copied, saved and opened whole, the
// search finds a word in it, and it is deleted where it stands.
//
// LONG_JOBS_SHOTS=<folder> keeps pictures of each stage, on a computer and a phone, light and dark.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import JSZip from "jszip";
import { type BrowserContextOptions, chromium, type Page } from "playwright";

import { askMeFirst } from "./ask-me-first.js";
import { gate, longJobsModel, progress } from "./long-jobs-model.js";
import { openRoomPanel, panelStill } from "./smoke-open-app.js";
import { openAppHome } from "./smoke-open-app.js";
import { authedFetch, keptPort, smokeHomeEnv, SMOKE_SERVER_AUTH_ENV, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("long jobs report ui smoke skipped (Chromium not installed)");
	process.exit(0);
}
const waitUntil = waitEvery(100);
const row = (text: string) => console.log(`✓ ${text}`);
const shots = process.env.LONG_JOBS_SHOTS;
if (shots) fs.mkdirSync(shots, { recursive: true });

const tempHome = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-long-jobs-report-")), "home");
const appDir = path.join(tempHome, ".exxperts", "app");
const agentsRoot = path.join(appDir, "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });

const report = (lines: string[]) => ["**Casa do Rio** fits best: room for 14, a projector, and six minutes from the station.", "", "## What each costs", "", "| Venue | Room for | One day | Lunch for 14 | Total |", "| --- | --- | --- | --- | --- |", ...lines, "", "## What to know", "", "- Casa do Rio is free from 12 to 14 March.", "- Quinta da Serra needs a taxi both ways.", "- LX Factory is loud on Fridays, so ask for the room at the back.", "", "## Getting there", "", "- Casa do Rio is six minutes on foot from the station.", "- Quinta da Serra is a taxi of 25 minutes.", "- LX Factory has a tram stop at its gate.", "", "## Next", "", "Book Casa do Rio by Friday: two other groups asked for the same days."].join("\n");
const CASA = "| Casa do Rio | 14 | €420 | €210 | €630 |", SERRA = "| Quinta da Serra | 20 | €380 | €280 | €660 |", LX = "| LX Factory | 40 | €700 | €250 | €950 |";
// Names no lookup finds, so a yes opens nothing outside and the job goes on.
const sites = ["casadorio.invalid", "quintadaserra.invalid", "lxfactory.invalid"];
const fetches = (...hosts: string[]) => ({ calls: hosts.map((host) => ({ name: "fetch_url", arguments: { url: `https://${host}/rooms` } })) });
const [changeGo, sameGo, menusGo] = [gate(), gate(), gate()];
const steps = (now: number) => progress(...["Read the three venues' pages", "Compare the prices", "Write the report"].map((text, at): [string, "done" | "now" | "next"] => [text, at < now ? "done" : at === now ? "now" : "next"]));
let chatStarts: Array<{ name: string; instructions: string }> = [];
const model = longJobsModel({
	"chat": ({ results }) => (results.length > 0 || chatStarts.length === 0 ? { words: "I'm on it. You'll find the report here when it's done." } : { calls: chatStarts.map((job) => ({ name: "start_job", arguments: job })) }),
	"Report on the three venues": async ({ told, results }) => {
		if (told.includes("shorter still")) { await sameGo.opened; return { words: report([CASA, SERRA]) }; }
		if (told.includes("cheapest first")) { await changeGo.opened; return { words: report([CASA, SERRA]) }; }
		if (results.length === 0) return { calls: [steps(0)] };
		if (results.length === 1) return fetches(...sites);
		return results.length < 5 ? { calls: [steps(3)] } : { words: report([LX, CASA, SERRA]) };
	},
	"Check the lunch menus": async ({ results }) => (results.length === 0 ? (await menusGo.opened, fetches(sites[1]!)) : { words: "Quinta da Serra has two menus without meat." }),
	"Ask about parking": ({ told, results }) => (told.startsWith("The person answers") ? { words: "There is a car park behind the station, but I couldn't check its prices." }
		: results.length === 0 ? fetches("parking.invalid") : { calls: [{ name: "ask_person", arguments: { question: "How many cars come?", options: ["Three", "Five"] } }] }),
	"Weekly summary": ({ messages }) => (messages.includes("for the board") ? { words: "The board gets three lines: the venue, the date and the price." } : { words: "The team gets one page, with the train times." }),
});
await new Promise<void>((resolve) => model.server.listen(0, "127.0.0.1", resolve));
model.writeSettings(agentDir, appDir);
const agents = await import("../src/persistent-agents.js");
const roomId = agents.createPersistentAgentFromScaffoldInput({ displayName: "Lisbon offsite", userName: "Robin", preferredUserAddress: "Robin" }).agent.agentId;

const port = await keptPort();
const baseUrl = `http://127.0.0.1:${port}`;
const output: string[] = [];
const server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH ?? "" }) });
for (const stream of [server.stdout, server.stderr]) stream.on("data", (chunk) => output.push(String(chunk)));
await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 60_000);
askMeFirst(baseUrl);
const browser = await chromium.launch();
const LOOKS: Array<[name: string, options: BrowserContextOptions]> = [
	["desktop-light", { viewport: { width: 1440, height: 900 }, colorScheme: "light" }],
	["phone-light", { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, colorScheme: "light" }],
	["phone-dark", { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, colorScheme: "dark" }],
];
const looks: Array<[string, Page]> = [];
const shot = async (page: Page, name: string, prepare?: (page: Page) => Promise<unknown>) => {
	if (!shots) return;
	await page.screenshot({ path: path.join(shots, `${name}-desktop-dark.png`) });
	if (looks.length === 0) for (const [look, options] of LOOKS) {
		const other = await (await browser.newContext({ ...options, deviceScaleFactor: 2 })).newPage();
		await openAppHome(other, baseUrl);
		looks.push([look, other]);
	}
	for (const [look, other] of looks) {
		await other.goto("about:blank");
		await other.goto(page.url());
		await other.waitForTimeout(1_800);
		await prepare?.(other).catch((error: Error) => console.log(`(${name}-${look}: ${error.message.split("\n")[0]})`));
		await other.waitForTimeout(400);
		await other.screenshot({ path: path.join(shots, `${name}-${look}.png`) });
		await other.goto("about:blank");
	}
};

try {
	const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1, colorScheme: "dark" })).newPage();
	await openAppHome(page, baseUrl);
	const toRoom = () => page.goto(`${baseUrl}/#/room/${roomId}`);
	await toRoom();
	const sendButton = page.locator(':is(button[title="Send"], .voice-talk-btn)').first();
	const say = async (words: string, ...starts: typeof chatStarts) => {
		chatStarts = starts;
		const before = await page.getByText("I'm on it.").count();
		await sendButton.waitFor({ timeout: 30_000 });
		await page.locator(".composer textarea").last().fill(words);
		await sendButton.click();
		await waitUntil(async () => await page.getByText("I'm on it.").count() > before, `“${words}” is answered`, 40_000);
	};
	const working = (name: string) => page.locator(".jobs-dock .job-row").filter({ hasText: name });
	const ended = (name: string) => page.locator(".job-in-chat .job-row").filter({ hasText: name });

	// ── One yes for every site, and for every job that waits for one of them ──
	await say("Write me a full report on the three venues, and check their lunch menus.",
		{ name: "Report on the three venues", instructions: `Compare the venues: ${sites.join(", ")}.` },
		{ name: "Check the lunch menus", instructions: `Read the menus on ${sites[1]}.` });
	const asks = working("Report on the three venues");
	const question = page.locator(".ask-panel");
	await question.getByText("Open 3 pages on 3 sites?").waitFor({ timeout: 30_000 });
	for (const site of sites) await question.getByText(`https://${site}/`).waitFor();
	assert.equal(await question.getByRole("button", { name: "Not now" }).getAttribute("aria-disabled"), "true", "a press in the first moment a question is there counts for nothing");
	assert.ok(await asks.getByText("Waits for your answer").isVisible(), "the job says that the card under it is its own");
	const started = page.locator(".wk-job");
	assert.deepEqual((await started.allInnerTexts()).map((text) => text.trim()), ["Started a job: “Report on the three venues”", "Started a job: “Check the lunch menus”"], "the answer says what it did, and leaves how it stands to the jobs under it");
	menusGo.open();
	await waitUntil(async () => (await working("Check the lunch menus").getAttribute("class"))?.includes("is-needs_you") === true, "the second job waits too", 30_000);
	assert.equal(await question.count(), 1, "one card at a time, the one that has waited longest");
	await question.getByText("1 more question waiting").waitFor();
	await shot(page, "1-asks-once");
	await page.waitForTimeout(800);
	await question.getByRole("button", { name: "Allow for this room" }).click();
	const venues = ended("Report on the three venues");
	await venues.locator("table").getByText("€630").waitFor({ timeout: 40_000 });
	await ended("Check the lunch menus").getByText("Quinta da Serra has two menus without meat.").first().waitFor({ timeout: 30_000 });
	const list = await (await authedFetch(`${baseUrl}/api/persistent-agents/${roomId}/also-allowed`)).json() as { sites?: Array<{ host: string }> };
	assert.deepEqual((list.sites ?? []).map((site) => site.host).sort(), [...sites].sort(), "the room allows the three the card named and nothing else");
	row("a job on three sites asks once, and the yes lets the second job that waited go on");

	// ── The report, at the bottom of the chat ──
	await venues.getByRole("button", { name: "Show all" }).waitFor();
	await shot(page, "2-report");
	// Tab goes round what is folded away, or its lines would push the report's beginning out of the card.
	await venues.getByRole("button", { name: "Show all" }).focus();
	for (let stops = 0; stops < 8; stops++) {
		await page.keyboard.press("Shift+Tab");
		const at = await venues.locator(".job-paper").evaluate((paper) => ({ moved: paper.scrollTop, below: paper.contains(document.activeElement) && document.activeElement!.getBoundingClientRect().bottom > paper.getBoundingClientRect().bottom + 1 }));
		assert(at.moved === 0 && !at.below, `the folded report keeps its beginning as Tab passes it (${JSON.stringify(at)})`);
	}
	await venues.getByRole("button", { name: "Show all" }).press("Enter");
	assert.equal(await venues.locator('.job-paper [tabindex="-1"]').count(), 0, "all of it shown, Tab stops at everything in it");
	await venues.getByRole("button", { name: "Show less" }).press("Enter");
	await openRoomPanel(page, "Files");
	const panel = page.locator(".attachments-panel");
	await panel.waitFor();
	await page.waitForTimeout(800);
	assert.equal(await panel.getByText("Report on the three venues").count(), 0);
	await venues.getByRole("button", { name: "Save to Files" }).click();
	await venues.getByText("Saved in Files").waitFor();
	assert(await venues.getByText("Saved in Files").evaluate((el) => el.contains(document.activeElement) || document.activeElement!.contains(el)), "the button that saved it keeps the keyboard");
	await panel.locator(".att-row-name").getByText("Report on the three venues", { exact: true }).waitFor({ timeout: 5_000 });
	assert.equal(await panel.locator(".att-row").filter({ hasText: "Report on the three venues" }).getByTitle(/made by the room/i).count(), 1, "Files says who wrote it");
	await page.screenshot({ path: path.join(shots ?? os.tmpdir(), "2b-saved-beside-desktop-dark.png") });
	// Opened from there with Enter, the keys scroll it, and Escape leads back to its row.
	const savedRow = panel.locator("[data-opens-file]").filter({ hasText: "Report on the three venues" });
	assert.equal(await panel.getByText("This folder is empty.").count(), 0, "nothing beside what was just saved says empty");
	// For somebody who can't open the file as it is: a Word document with the same words, a heading a heading and a link a link.
	await savedRow.click({ button: "right" });
	const [taken] = await Promise.all([page.waitForEvent("download"), panel.getByRole("menuitem", { name: "Download for Word" }).click()]);
	assert.equal(taken.suggestedFilename(), "Report on the three venues.docx");
	const word = await JSZip.loadAsync(fs.readFileSync(await taken.path()));
	const inWord = await word.file("word/document.xml")!.async("string");
	assert(inWord.includes("Book Casa do Rio by Friday") && inWord.includes('w:val="Heading') && !inWord.includes("**"), "the Word document holds the report's words, without Markdown's marks");
	await savedRow.press("Enter");
	await waitUntil(async () => page.evaluate(() => !!document.activeElement?.closest("[data-file-words]")), "the keys are in the part of the file that scrolls", 10_000);
	await page.keyboard.press("Escape");
	await waitUntil(async () => savedRow.evaluate((row) => row === document.activeElement), "Escape leads back to the file's row", 10_000);
	await page.reload();
	await venues.getByText("Saved in Files").waitFor();
	assert.equal(await venues.getByRole("button", { name: "Save to Files" }).count(), 0, "it isn't offered again");
	const files = await (await authedFetch(`${baseUrl}/api/persistent-agents/${roomId}/files`)).json() as { files: Array<{ name: string }> };
	assert.deepEqual(files.files.map((file) => file.name), ["Report on the three venues.md"]);
	// Pressed, it shows the file.
	await venues.getByRole("button", { name: "Saved in Files" }).click();
	await page.locator("[data-file-words]").getByText("Book Casa do Rio by Friday").waitFor({ timeout: 10_000 });
	await page.keyboard.press("Escape");
	// The Files beside it list it at once, and the button still knows it after the page was away.
	await openRoomPanel(page, "Files");
	await page.locator(".attachments-panel").getByText("Report on the three venues").first().waitFor({ timeout: 5_000 });
	await page.reload();
	await venues.getByText("Saved in Files").waitFor({ timeout: 20_000 });
	await venues.getByRole("button", { name: "Open", exact: true }).click();
	const whole = page.locator(".report-pane");
	await whole.getByText("Book Casa do Rio by Friday").waitFor();
	assert.ok(await whole.evaluate((el) => { const at = document.activeElement!; return el.contains(at) && at.classList.contains("job-page-words"); }), "the keys are in the part of the report that scrolls");
	await panelStill(page);
	const [pane, chatBox] = [(await whole.boundingBox())!, (await page.locator(".composer textarea").last().boundingBox())!];
	assert.ok(pane.height > 700 && chatBox.x + chatBox.width <= pane.x + 1, "it stands beside the chat from top to bottom, and the chat stays free to write in");
	// At a Mac or Windows computer it opens in its own app, and the new tab is in its menu.
	for (const name of ["Copy", process.platform === "linux" ? "Open in a new tab" : /^Open( |$)/, "More for this report"]) assert.ok(await whole.getByRole("button", { name }).first().isVisible(), `the report has ${name}`);
	const reportAt = `${baseUrl}/api/persistent-agents/${roomId}/jobs/${await page.evaluate(async (id) => (await (await fetch(`/api/room-jobs`)).json()).jobs.find((job: { roomId: string; name: string }) => job.roomId === id && job.name === "Report on the three venues").id, roomId)}/report`;
	const asked = await page.evaluate(async (at) => (await fetch(at, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "open" }) })).status, reportAt);
	assert.equal(asked, 403, "no page can open a file on this computer without the app's own header");
	await shot(page, "3-whole", async (other) => other.locator(".job-in-chat").filter({ hasText: "Report on the three venues" }).getByRole("button", { name: "Open", exact: true }).click({ timeout: 5_000 }));
	await page.keyboard.press("Escape");
	await whole.waitFor({ state: "detached" });
	assert.equal(await started.getByRole("button").count(), 0, "the report opens from its own card alone");
	row("the report stands open in the chat; it can be saved to Files and opened whole beside the chat");

	// ── A change ──
	await venues.getByRole("button", { name: "Ask for a change" }).click();
	await venues.getByLabel("Ask for a change").fill("put the cheapest first and leave out LX Factory");
	await venues.getByRole("button", { name: "Send" }).click();
	await venues.getByText("Changing it now:").waitFor({ timeout: 30_000 });
	assert.ok(await venues.getByText("put the cheapest first and leave out LX Factory").isVisible());
	assert.ok(await venues.locator("table").getByText("€950").isVisible(), "the report as it was stays until there is a new one");
	await shot(page, "4-changing");
	changeGo.open();
	await venues.getByText("You asked:").waitFor({ timeout: 30_000 });
	await venues.getByRole("button", { name: "What changed" }).click();
	assert.equal((await venues.locator(".job-changes del").allTextContents()).join(), "LX Factory · 40 · €700 · €250 · €950");
	await shot(page, "5-what-changed", async (other) => other.getByRole("button", { name: "What changed" }).click({ timeout: 5_000 }));
	// While it is changed, the change is the step it is at: all steps done would look finished before it began.
	await venues.getByRole("button", { name: "Show the report" }).click();
	await venues.getByRole("button", { name: "Save to Files" }).click();
	await venues.getByText("Saved in Files").waitFor();
	const saved = async () => ((await (await authedFetch(`${baseUrl}/api/persistent-agents/${roomId}/files`)).json()) as { files: unknown[] }).files.length;
	const files2 = await saved();
	await venues.getByRole("button", { name: "Ask for a change" }).click();
	await venues.getByLabel("Ask for a change").fill("make it shorter still");
	await venues.getByRole("button", { name: "Send" }).click();
	await venues.getByRole("img", { name: /^(\d+) of \d+ steps done$/ }).waitFor({ timeout: 30_000 });
	assert.notEqual(...((await venues.getByRole("img", { name: /steps done$/ }).getAttribute("aria-label"))!.match(/\d+/g) as [string, string]), "one step is still to do");
	await shot(page, "5-changing-again");
	sameGo.open();
	await venues.getByText("Nothing in the report changed.").waitFor({ timeout: 30_000 });
	assert.ok(await venues.getByText("Nothing changed", { exact: true }).isVisible(), "and its line doesn't call that done");
	assert.equal(await venues.locator(".job-line .job-mark.is-done").count(), 0);
	await venues.getByText("Saved in Files").waitFor();
	assert.equal(await saved(), files2, "the file it was saved as still holds it, so none is offered again");
	await shot(page, "5-nothing-changed");
	row("a change keeps the old report meanwhile, and says what was asked and what it changed, or that nothing did");

	// ── Found by a word in it ──
	await page.keyboard.press("ControlOrMeta+k");
	await page.keyboard.type("taxi");
	await page.getByRole("dialog", { name: "Find" }).getByRole("option").filter({ hasText: "Report" }).filter({ hasText: "taxi" }).first().click();
	await page.locator(".report-pane").waitFor();
	await page.waitForFunction(() => [...(CSS.highlights.get("round-table-words") ?? [])].some((range) => String(range) === "taxi" && (range as Range).startContainer.parentElement!.closest(".report-pane")), undefined, { timeout: 5_000 });
	assert.equal(await page.locator(".report-pane .job-page-words").evaluate((el) => getComputedStyle(el).outlineStyle), "none", "no ring around the whole report");
	await page.screenshot({ path: path.join(shots ?? os.tmpdir(), "5-found-desktop-dark.png") });
	await page.keyboard.press("Escape");
	await page.locator(".report-pane").waitFor({ state: "detached" });
	row("a word found by the search is marked in the report it opens");

	// ── A no ──
	await say("Is there parking?", { name: "Ask about parking", instructions: "Read parking.invalid." });
	await question.getByText("Open a page on parking.invalid?").waitFor({ timeout: 30_000 });
	await page.waitForTimeout(1_200);
	await question.getByRole("button", { name: /^Not now/ }).click();
	await working("Ask about parking").getByRole("button", { name: "Three" }).click({ timeout: 30_000 });
	await ended("Ask about parking").getByText("You didn't allow parking.invalid, so it went on without.").waitFor({ timeout: 30_000 });
	assert.equal(await page.getByText("Needs your answer").count(), 0, "an answered question leaves no word of waiting on its job");
	const comeDown = async () => await ended("Ask about parking").evaluate((line) => line.getBoundingClientRect().bottom < [...document.querySelectorAll(".composer textarea")].at(-1)!.getBoundingClientRect().top);
	await waitUntil(comeDown, "the chat has come down to it");
	// On a busy computer the last of a report is drawn once the chat stands still again.
	await page.waitForTimeout(900);
	assert.ok(await ended("Ask about parking").evaluate((line) => {
		(line as HTMLElement).style.paddingBottom = "160px";
		return line.getBoundingClientRect().bottom > [...document.querySelectorAll(".composer textarea")].at(-1)!.getBoundingClientRect().top;
	}), "its last part begins out of sight");
	await waitUntil(comeDown, "the chat comes down for what is drawn late too");
	await ended("Ask about parking").evaluate((line) => { (line as HTMLElement).style.paddingBottom = ""; });
	await shot(page, "8-refused");
	// It named no steps, so what folds away under its report is only the question it asked.
	await ended("Ask about parking").getByText("What it asked").click();
	await ended("Ask about parking").getByText("How many cars come?").waitFor();
	assert.equal(await page.getByText("0 steps").count(), 0);
	await ended("Ask about parking").getByRole("button", { name: "Open it after all" }).click();
	await ended("Ask about parking").or(working("Ask about parking")).getByText("Open parking.invalid after all").first().waitFor({ timeout: 30_000 });
	await waitUntil(async () => await page.getByText("You didn't allow parking.invalid").count() === 0, "the no is taken back", 30_000);
	row("a no is said on what came of the job, the chat comes down to it, and the site can be opened after all");

	// ── From Scheduled, twice by one name ──
	await page.goto(`${baseUrl}/#/scheduled`);
	for (const who of ["for the team", "for the board"]) {
		await page.getByRole("button", { name: "New task" }).first().click();
		const form = page.getByRole("dialog");
		await form.getByRole("button", { name: "More", exact: true }).click();
		await form.getByLabel("Name").fill("Weekly summary");
		await form.locator("textarea").fill(`Sum up the week ${who}.`);
		await form.getByRole("button", { name: /^Repeat|Every|How often/ }).first().click();
		await page.getByRole("option", { name: "Now", exact: true }).or(page.getByRole("menuitemradio", { name: "Now", exact: true })).first().click();
		await form.getByRole("button", { name: "Start task", exact: true }).click();
		await form.waitFor({ state: "detached" });
	}
	await page.locator(".sched-started").getByText("Lisbon offsite has started.").waitFor();
	assert.equal(await page.locator(".job-row").count(), 0, "Scheduled lists no job");

	// From the search the report opens in its room, and the arrow goes back to where the person was.
	await page.goto(`${baseUrl}/#/rooms`);
	await page.keyboard.press("ControlOrMeta+k");
	await page.getByRole("combobox", { name: "Find" }).fill("Weekly summary");
	await page.locator(".finder-row").filter({ hasText: "Weekly summary" }).first().click();
	await page.locator(".report-pane").getByText(/The (board gets three lines|team gets one page)/).first().waitFor({ timeout: 30_000 });
	assert.ok(page.url().includes(roomId), "the report opens in its room");
	await page.locator(".report-pane .artifact-viewer-back").click();
	await page.waitForURL((url) => url.hash === "#/rooms");
	row("from the search a report opens in its room beside the chat, and the way back is the page it was opened from");

	await toRoom();
	await ended("Weekly summary").getByText("The board gets three lines").first().waitFor({ timeout: 30_000 });
	await page.waitForTimeout(1_500);
	await page.reload();
	assert.equal(await (async () => { await ended("Weekly summary").first().waitFor({ timeout: 30_000 }); return ended("Weekly summary").count(); })(), 2);
	assert.equal(await venues.count(), 1);
	await shot(page, "7-from-scheduled");
	row("a job started on Scheduled brings its report to the chat, and all of them are still there once read");

	// ── Deleted on its line, and beside the open report ──
	await ended("Weekly summary").last().getByRole("button", { name: "More" }).click();
	await shot(page, "9-delete");
	await page.getByRole("menuitem", { name: "Delete report" }).click();
	await waitUntil(async () => await ended("Weekly summary").count() === 1, "one of the two is gone");
	await ended("Weekly summary").getByRole("button", { name: "Open", exact: true }).or(ended("Weekly summary").getByRole("button", { name: "Open the report “Weekly summary”" })).first().click();
	await page.locator(".report-pane").getByRole("button", { name: "More for this report" }).click();
	await page.getByRole("menuitem", { name: "Delete report" }).click();
	await page.locator(".report-pane").waitFor({ state: "detached" });
	await waitUntil(async () => await ended("Weekly summary").count() === 0, "the other is gone too");
	row("a report is deleted on its line in the chat, or beside it when it is open");
	console.log("long jobs report ui smoke passed");
} catch (error) {
	const open = browser.contexts()[0]?.pages()[0];
	await open?.screenshot({ path: path.join(shots ?? os.tmpdir(), "failed.png") }).catch(() => {});
	console.log(output.join("").split("\n").filter((each) => /\[jobs\]|"level":[56]/.test(each)).slice(-8).join("\n"));
	throw error;
} finally {
	menusGo.open();
	changeGo.open();
	sameGo.open();
	await browser.close();
	await stopSmokeServer(server);
	model.server.close();
}
process.exit(0);
