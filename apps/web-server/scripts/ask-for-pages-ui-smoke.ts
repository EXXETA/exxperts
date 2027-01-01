// The chat asks once for all the websites an answer needs, in the running app with a scripted model that opens one page after
// another, as a real one did when it was asked to compare ten programs. The card shows every address whole, one yes opens them
// all, the work card says it as one question, and after a no the answer goes on without any of them.
//
// ASK_FOR_PAGES_SHOTS=<folder> keeps pictures of each stage, on a computer and a phone, light and dark.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { type BrowserContextOptions, chromium, type Page } from "playwright";

import { gate, longJobsModel } from "./long-jobs-model.js";
import { askMeFirst } from "./ask-me-first.js";
import { fromMore } from "./smoke-message-menu.js";
import { openAppHome } from "./smoke-open-app.js";
import { authedFetch, keptPort, smokeHomeEnv, SMOKE_SERVER_AUTH_ENV, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("ask for pages ui smoke skipped (Chromium not installed)");
	process.exit(0);
}
const waitUntil = waitEvery(100);
const row = (text: string) => console.log(`✓ ${text}`);
const shots = process.env.ASK_FOR_PAGES_SHOTS;
if (shots) fs.mkdirSync(shots, { recursive: true });

const tempHome = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-ask-for-pages-ui-")), "home");
const appDir = path.join(tempHome, ".exxperts", "app");
const agentsRoot = path.join(appDir, "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });

// ── Ten made-up websites on this computer ──
const opened: string[] = [];
const web = http.createServer((req, res) => {
	const host = (req.headers.host ?? "").split(":")[0]!, name = host.replace(".test", "");
	opened.push(`${host}${req.url}`);
	if (name === "foxmaker") return void res.writeHead(302, { location: `http://www.foxbrowser.test:${(web.address() as AddressInfo).port}/download` }).end();
	if (name === "guarded") return void res.writeHead(403, { "content-type": "text/html" }).end("<!doctype html><title>Just a moment...</title><p>Verify you are human by completing the action below.</p>");
	res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><title>${name[0]!.toUpperCase()}${name.slice(1)} pricing</title><article><h1>Pricing</h1><p>${"The small plan sends as many invoices as you like, with reminders. ".repeat(12)}</p></article>`);
});
await new Promise<void>((resolve) => web.listen(0, "127.0.0.1", resolve));
const at = (name: string, page = "pricing") => `http://${name}.test:${(web.address() as AddressInfo).port}/${page}`;
const PROGRAMS = ["paperlane", "billbird", "tallybook", "invoice-garden", "coinleaf", "sendwell", "ledgerlight", "duefox", "quillbooks", "northtill"];
const TABLE = ["**Billbird** fits best: 8 francs a month, reminders by itself, and invoices in two languages.", "", "| Program | A month | Reminders |", "|---|---|---|", "| Billbird | CHF 8 | Yes |", "| Paperlane | CHF 9 | Yes |", "| Duefox | CHF 12 | By hand |"].join("\n");

const open = (url: string) => ({ calls: [{ name: "fetch_url", arguments: { url } }] });
const hears = new Map<string, string[]>();
const tableGo = gate();
const model = longJobsModel({
	"chat": async ({ told, results }) => {
		const ask = ["Compare ten", "Look at three", "Read two", "Is Billbird", "Which browser"].find((words) => told.includes(words));
		if (!ask) return { words: "Hello." };
		hears.set(ask, results);
		if (ask === "Compare ten") {
			if (results.length === 0) return open(at(PROGRAMS[0]!));
			if (results.length === 1) return { calls: [{ name: "ask_to_open", arguments: { addresses: PROGRAMS.map((name) => at(name)) } }] };
			if (results.length < 2 + PROGRAMS.length) return open(at(PROGRAMS[results.length - 2]!));
			await tableGo.opened;
			return { words: TABLE };
		}
		if (ask === "Look at three") {
			if (results.length === 0) return { calls: [{ name: "ask_to_open", arguments: { addresses: ["coinleaf", "sendwell", "duefox"].map((name) => at(name, "terms")) } }] };
			return results.length === 1 ? open(at("sendwell", "about")) : { words: "I went on without the three sites, so their terms are missing here." };
		}
		// Never asks for all at once: opens both again, in one message.
		if (ask === "Read two") return results.length < 4 ? { calls: ["quillbooks", "northtill"].map((name) => open(at(name, "help")).calls[0]!) } : { words: "Both explain it in their help pages." };
		if (ask === "Which browser") {
			if (results.length < 2) return open(at("foxmaker", "browser"));
			return results.length === 2 ? open(/another address, (\S+), which/.exec(results[1]!)![1]!) : { words: "It is the one from Foxbrowser." };
		}
		return results.length < 2 ? open(at("billbird", "status")) : { words: "Yes, it is up." };
	},
	"Drawing programs": ({ results }) => {
		hears.set("Drawing programs", results);
		if (results.length === 0) return { calls: [{ name: "ask_to_open", arguments: { addresses: [at("guarded", "features"), at("sketchpad", "features")] } }] };
		return results.length < 3 ? open(at(results.length === 1 ? "guarded" : "sketchpad", "features")) : { words: "Sketchpad does all you asked for. I couldn't read Guarded's page." };
	},
}, ["chat"]);
await new Promise<void>((resolve) => model.server.listen(0, "127.0.0.1", resolve));
model.writeSettings(agentDir, appDir);
const agents = await import("../src/persistent-agents.js");
const roomId = agents.createPersistentAgentFromScaffoldInput({ displayName: "Office", userName: "Robin", preferredUserAddress: "Robin" }).agent.agentId;

const port = await keptPort();
const baseUrl = `http://127.0.0.1:${port}`;
const names = new URL("./names-here-preload.mjs", import.meta.url).href;
const server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, EXXETA_FETCH_URL_ALLOW_PRIVATE: "1", EXXETA_FETCH_URL_BROWSER: "off", NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import ${names}`.trim() }) });
await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 60_000);
askMeFirst(baseUrl);
const browser = await chromium.launch();
const LOOKS: Array<[name: string, options: BrowserContextOptions]> = [
	["desktop-light", { viewport: { width: 1440, height: 900 }, colorScheme: "light" }],
	["phone-light", { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, colorScheme: "light" }],
	["phone-dark", { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, colorScheme: "dark" }],
];
const looks: Array<[string, Page]> = [];
const shot = async (page: Page, name: string) => {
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
		await other.waitForTimeout(2_300);
		await other.screenshot({ path: path.join(shots, `${name}-${look}.png`) });
		await other.goto("about:blank");
	}
	// Another window took the room over.
	await page.reload();
	await page.locator(".composer-box textarea").last().waitFor();
	await page.waitForTimeout(2_000);
};
const allowed = async () => ((await (await authedFetch(`${baseUrl}/api/persistent-agents/${roomId}/also-allowed`)).json()) as { sites?: unknown[] }).sites ?? [];

try {
	const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1, colorScheme: "dark" })).newPage();
	page.setDefaultTimeout(20_000);
	const broken: string[] = [];
	page.on("pageerror", (error) => broken.push(error.message));
	await openAppHome(page, baseUrl);
	await page.goto(`${baseUrl}/#/room/${roomId}`);
	const box = page.locator(".composer-box textarea").last(), question = page.locator(".ask-panel"), work = page.locator(".wk-card").last();
	const say = async (words: string) => { await box.fill(words); await waitUntil(async () => { await box.press("Enter"); await page.waitForTimeout(150); return await box.inputValue() === ""; }, "the message box takes the words"); };
	const steps = async () => { if (await work.getAttribute("data-open") === "0") await fromMore(page.locator(".bubble-row.with-marks:not(.user)").last(), "What it did"); await work.locator(".wk-rows").waitFor(); return work.innerText(); };

	// ── Ten sites, one question ──
	await say("Compare ten programs for writing invoices and say which one fits a small shop.");
	await question.getByText("Open 10 pages on 10 sites?").waitFor({ timeout: 30_000 });
	assert.deepEqual(await question.locator("code").allInnerTexts(), PROGRAMS.map((name) => at(name)), "every address whole");
	assert.deepEqual(opened, [], "nothing is opened before the yes");
	await page.waitForTimeout(1_200);
	await shot(page, "1-asks-once");
	await question.getByRole("button", { name: "Allow this time" }).click();
	await waitUntil(() => opened.length === PROGRAMS.length, "one yes opens all ten", 30_000);
	assert.equal(await question.count(), 0, "and nothing else is asked");
	await waitUntil(() => hears.get("Compare ten")!.length === 2 + PROGRAMS.length, "it has read them all");
	await page.waitForTimeout(500);
	await shot(page, "2-reads-them");
	tableGo.open();
	await page.getByText("fits best: 8 francs a month").waitFor({ timeout: 30_000 });
	const did = await steps();
	assert.equal((await work.getAttribute("data-steps"))!.split(" ").length, 11);
	assert.doesNotMatch(did, /Not opened yet|Couldn't|didn't open/i, "the page it was told to ask for with the others is no failure");
	await shot(page, "3-answer");
	assert.deepEqual(await allowed(), [], "this time leaves nothing on the room's list");
	row("a model that opens one page after another asks once for all ten sites, whole addresses on the card, and one yes opens them");

	// ── The yes was that answer's ──
	const before = opened.length;
	await say("Is Billbird up right now?");
	// A name the person wrote themselves asks nothing only where it is a site's name, which this is not.
	await question.getByText(/Open a page on billbird\.test/).waitFor({ timeout: 30_000 });
	assert.equal(opened.length, before);
	await page.waitForTimeout(1_200);
	await question.getByRole("button", { name: "Allow this time" }).click();
	await page.getByRole("main").getByText("Yes, it is up.").waitFor({ timeout: 30_000 });
	row("the next answer asks again, and one page alone still has its own card");

	// ── A no is a no to all ──
	await say("Look at three more and tell me their terms.");
	await question.getByText("Open 3 pages on 3 sites?").waitFor({ timeout: 30_000 });
	const read = opened.length;
	await page.waitForTimeout(1_200);
	await question.getByRole("button", { name: "Not now" }).click();
	await page.getByText("I went on without the three sites").waitFor({ timeout: 30_000 });
	assert.equal(opened.length, read, "none of them is opened, nor another page of one");
	assert.match(hears.get("Look at three")![1]!, /declined/);
	assert.match(await work.innerText(), /You didn't allow 3 pages/);
	await page.reload();
	await page.getByRole("main").getByText("I went on without the three sites").waitFor({ timeout: 30_000 });
	assert.match(await work.innerText(), /You didn't allow 3 pages/, "also after a reload");
	await shot(page, "4-said-no");
	row("one no covers all three sites, another page of one is not asked for, and the answer goes on without");

	// ── Two at once ──
	await say("Read two help pages about reminders.");
	await question.getByText("Open 2 pages on 2 sites?").waitFor({ timeout: 30_000 });
	assert.deepEqual(await question.locator("code").allInnerTexts(), ["quillbooks", "northtill"].map((name) => at(name, "help")));
	await page.waitForTimeout(1_200);
	await shot(page, "5-two-at-once");
	await question.getByRole("button", { name: "Allow this time" }).click();
	await page.getByRole("main").getByText("Both explain it in their help pages.").waitFor({ timeout: 30_000 });
	assert.equal(opened.length, read + 2);
	row("pages opened in one message share one card, also when the model never asks for them together");

	// ── One allowed page sends on to another site ──
	await say("Which browser does Foxmaker make?");
	await question.getByText("Open a page on foxmaker.test?").waitFor({ timeout: 30_000 });
	await page.waitForTimeout(1_200);
	await question.getByRole("button", { name: "Allow this time" }).click();
	await question.getByText("foxmaker.test sends you on to www.foxbrowser.test. Open it?").waitFor({ timeout: 30_000 });
	assert.equal(opened.at(-1), "foxmaker.test/browser", "the other site isn't opened before the yes");
	await page.waitForTimeout(1_200);
	await shot(page, "6-sends-on");
	await question.getByRole("button", { name: "Allow this time" }).click();
	await page.getByRole("main").getByText("It is the one from Foxbrowser.").waitFor({ timeout: 30_000 });
	const went = await steps();
	assert.match(went, /Sent on by foxmaker\.test/);
	assert.doesNotMatch(went, /Couldn't/, "a page that sends on is no failure");
	row("a page that sends on to another site asks for it, and says who sends");

	// ── A long job and a check for robots ──
	assert.equal((await authedFetch(`${baseUrl}/api/persistent-agents/${roomId}/jobs`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "Drawing programs", instructions: "Compare two drawing programs.", typed: false }) })).status, 201);
	await question.getByText("Open 2 pages on 2 sites?").waitFor({ timeout: 30_000 });
	await page.waitForTimeout(1_200);
	await question.getByRole("button", { name: "Allow this time" }).click();
	await page.getByText("Sketchpad does all you asked for.").waitFor({ timeout: 30_000 });
	assert.match(hears.get("Drawing programs")![1]!, /checks for robots.*go on with everything else/);
	const yours = page.getByText("This page checks for robots, so only you can open it: guarded.test");
	await yours.waitFor();
	assert.equal(await yours.locator("a").getAttribute("href"), at("guarded", "features"));
	await shot(page, "7-robot-check");
	row("a long job doesn't wait at a check for robots: it finishes the rest, and says which page needs the person");
	assert.deepEqual(broken, []);
	console.log("ask for pages ui smoke passed");
} catch (error) {
	console.log(JSON.stringify([...hears]).slice(0, 3000), opened);
	throw error;
} finally {
	await browser.close();
	await stopSmokeServer(server);
	model.server.close();
	web.close();
}
process.exit(0);
