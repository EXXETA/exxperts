// The question before a job's web search takes a word of a file along, as the person meets it, and under the finished report
// what was really searched for. The same question in the chat, its Allow for this room, and the switch that brings the
// questions back, under "What the room may do". A real server, a scripted model and a stand-in search engine, Chromium. The rules behind it
// are search-asks-smoke.ts's.
//
// SEARCH_ASKS_SHOTS=<folder> keeps pictures, on a computer and a phone, light and dark.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { chromium, type Locator, type Page } from "playwright";

import { ASKS, SEARCHES, SEARCHES_YES_LINE, YES } from "../src/room-box/card-text.js";
import { longJobsModel } from "./long-jobs-model.js";
import { chooseRight, openAppHome, openMayDo, openRight, rightNow, searchesAsk } from "./smoke-open-app.js";
import { standInShell } from "./smoke-shell-stand-in.js";
import { authedFetch, keptPort, smokeHomeEnv, SMOKE_SERVER_AUTH_ENV, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("search asks ui smoke skipped (Chromium not installed)");
	process.exit(0);
}
const waitUntil = waitEvery(100, 20_000);
const row = (text: string) => console.log(`✓ ${text}`);
const shots = process.env.SEARCH_ASKS_SHOTS;
if (shots) fs.mkdirSync(shots, { recursive: true });

const tempHome = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-search-asks-ui-")), "home");
const appDir = path.join(tempHome, ".exxperts", "app"), agentsRoot = path.join(appDir, "personalized-agents"), agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, TZ: "UTC" });

const engine = http.createServer((_req, res) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ results: [{ title: "A camp", url: "https://camp.example/", content: "By the lake." }] })));
await new Promise<void>((resolve) => engine.listen(0, "127.0.0.1", resolve));
const search = (query: string) => ({ calls: [{ name: "web_search", arguments: { query } }] });
const model = longJobsModel({
	"Find a camp": ({ results }) => [
		{ calls: [{ name: "read_file", arguments: { name: "letter.txt" } }] },
		search("campsites by a lake open in May"),
		search("Lac de Quarnelle camping for four"),
		search("rules for passports, Mirela"),
	][results.length] ?? { words: "**Camp Rive** fits best: by the lake, open from May, room for four.\n\nThe second choice is Camp du Pont, ten minutes further on." },
	chat: ({ told, results }) => /letter/.test(told) ? [{ calls: [{ name: "read_file", arguments: { name: "letter.txt" } }] }, search("ferries on the Lac de Quarnelle for a car, four people and two dogs"), search("Lac de Quarnelle weather in May")][results.length] ?? { words: "The ferry runs every hour from April on, and May is mild there." } : (/camp/.test(told) && results.length === 0 ? { calls: [{ name: "start_job", arguments: { name: "Find a camp", instructions: "Find a camp for four near where we meet, as my letter says." } }] } : { words: "It is on it." }),
});
await new Promise<void>((resolve) => model.server.listen(0, "127.0.0.1", resolve));
model.writeSettings(agentDir, appDir);
const agents = await import("../src/persistent-agents.js");
const roomId = agents.createPersistentAgentFromScaffoldInput({ displayName: "Trips", userName: "Alex", preferredUserAddress: "Alex" }).agent.agentId;

const port = await keptPort(), baseUrl = `http://127.0.0.1:${port}`, output: string[] = [];
const server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, TZ: "UTC", EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH ?? "", EXXETA_SEARCH_PROVIDER: "searxng", EXXETA_SEARCH_BASE_URL: `http://127.0.0.1:${(engine.address() as AddressInfo).port}` }) });
for (const stream of [server.stdout, server.stderr]) stream.on("data", (chunk) => output.push(String(chunk)));
await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 60_000);
const browser = await chromium.launch();
const WIDE = { width: 1280, height: 900 }, PHONE = { width: 390, height: 844 };
const shot = async (page: Page, name: string, shows?: string) => {
	for (const [size, viewport] of [["desktop", WIDE], ["phone", PHONE]] as const) {
		await page.setViewportSize(viewport);
		await page.waitForTimeout(shots ? 500 : 150);
		if (shows) await page.locator(shows).last().scrollIntoViewIfNeeded();
		assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} on a ${size} is wider than the screen`);
		for (const colorScheme of shots ? ["light", "dark"] as const : []) {
			await page.emulateMedia({ colorScheme });
			await page.waitForTimeout(400);
			await page.screenshot({ path: path.join(shots!, `${name}-${size}-${colorScheme}.png`) });
		}
	}
	await page.emulateMedia({ colorScheme: "light" });
	await page.setViewportSize(WIDE);
};

try {
	const put = await authedFetch(`${baseUrl}/api/persistent-agents/${roomId}/files`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ filename: "letter.txt", contentBase64: Buffer.from("Dear Alex, we meet at the Lac de Quarnelle. Please bring Mirela's papers.").toString("base64") }) });
	assert.ok(put.ok, await put.text());
	const page = await (await browser.newContext({ timezoneId: "UTC", locale: "en-GB", viewport: WIDE, deviceScaleFactor: shots ? 2 : 1 })).newPage();
	page.on("pageerror", (error) => output.push(`page error: ${error.message}`));
	await openAppHome(page, baseUrl);
	await page.locator(".sidebar").getByRole("link", { name: /Trips/ }).first().click();
	await page.locator(".composer-box textarea").first().fill("Find a camp for four near where we meet, in the background");
	await page.keyboard.press("Enter");
	const ask = page.locator(".ask-panel");
	await ask.getByText("Tell SearXNG or DuckDuckGo “Lac de Quarnelle” from your files?").waitFor({ timeout: 30_000 });
	await ask.getByText("Lac de Quarnelle camping for four", { exact: true }).waitFor();
	await ask.getByText("Allow this time: searches with these words, until this job is done.").waitFor();
	assert.equal(await ask.getByRole("button", { name: "Allow for this room" }).count(), 0, "no yes to a search lasts for the room");
	await shot(page, "1-search-asks");
	// A press right as the question appears doesn't count.
	await page.waitForTimeout(1_200);
	await ask.getByRole("button", { name: "Allow this time" }).click();
	await ask.getByText("Tell SearXNG or DuckDuckGo “Mirela” from your files?").waitFor({ timeout: 30_000 });
	await page.waitForTimeout(1_200);
	await ask.getByRole("button", { name: "Not now" }).click();
	const report = page.locator(".job-in-chat .job-row");
	await report.getByText("You didn't allow “Search for rules for passports, Mirela”, so it went on without.").waitFor({ timeout: 30_000 });
	const list = report.locator(".job-searches");
	await list.getByText("2 web searches").click();
	await list.getByText("Sent to SearXNG, word for word:").waitFor();
	assert.deepEqual(await list.locator("li").allTextContents(), ["campsites by a lake open in May", "Lac de Quarnelle camping for four"]);
	await shot(page, "2-what-was-searched", ".job-searches li");
	row("the question shows the search and names its words, and under the report stands what was sent, without what got a no");

	// ── In the chat ──
	await page.locator(".composer-box textarea").first().fill("How do we get around where we meet? It is in my letter.");
	await page.keyboard.press("Enter");
	await ask.getByText("Tell SearXNG or DuckDuckGo “Lac de Quarnelle” from your files?").waitFor({ timeout: 30_000 });
	await ask.getByText("Allow this time: searches with these words, in this chat.").waitFor();
	await ask.getByText("Allow for this room: every search, always, also the AI company's own. You can take it back in Room settings.").waitFor();
	await shot(page, "3-search-asks-in-chat");
	// In the small window over another program the search is read whole, and each of the three answers is whole on the panel.
	const small = await page.context().newPage();
	await standInShell(small);
	await small.setViewportSize({ width: 420, height: 480 });
	await small.goto(`${baseUrl}/?small#/room/${roomId}`);
	const inSmall = small.locator(".ask-panel");
	await inSmall.getByRole("button", { name: "Not now" }).waitFor({ timeout: 30_000 });
	await small.waitForTimeout(400);
	if (shots) await small.screenshot({ path: path.join(shots, "3-search-asks-small-window.png") });
	const box = async (of: Locator) => (await of.boundingBox())!;
	const holds = async (outer: Locator, inner: Locator) => { const a = await box(outer), b = await box(inner); return b.y >= a.y && b.y + b.height <= a.y + a.height && b.x + b.width <= a.x + a.width; };
	assert.ok(await holds(inSmall.locator(".ask-panel-in"), inSmall.locator("dd code")), "the small window cuts the search");
	for (const answer of await inSmall.locator(".ask-actions button").all()) {
		assert.ok(await holds(inSmall, answer), `the small window cuts “${await answer.innerText()}”`);
		assert.ok(await answer.evaluate((one) => one.scrollWidth <= one.clientWidth), `“${await answer.innerText()}” is wider than its button`);
	}
	await small.close();
	await page.getByRole("button", { name: "Answer here" }).click();
	await page.waitForTimeout(1_200);
	await ask.getByRole("button", { name: "Allow for this room" }).click();
	await page.getByText("The ferry runs every hour from April on").first().waitFor({ timeout: 30_000 });
	assert.equal(await ask.count(), 0, "the second search asks nothing");
	const mayDo = await openMayDo(page);
	assert.equal(await rightNow(mayDo, SEARCHES), YES);
	await (await openRight(mayDo, SEARCHES)).getByText(SEARCHES_YES_LINE).waitFor();
	await shot(page, "4-may-do");
	await chooseRight(mayDo, SEARCHES, ASKS);
	assert.equal(await searchesAsk(mayDo), true, "the row says that it asks again");
	assert.deepEqual(await (await authedFetch(`${baseUrl}/api/persistent-agents/${roomId}/search-asks`)).json(), { asks: true });
	row("the chat asks the same; Allow for this room ends the questions there, and the row in what the room may do brings them back");
	assert.deepEqual(output.filter((line) => line.startsWith("page error")), []);
	console.log("search asks ui smoke passed");
} catch (error) {
	await browser.contexts()[0]?.pages()[0]?.screenshot({ path: path.join(shots ?? os.tmpdir(), "search-asks-failed.png") }).catch(() => {});
	console.error(output.join("").split("\n").filter((line) => !line.includes("incoming request") && !line.includes("request completed")).join("\n").slice(-3000));
	throw error;
} finally {
	await browser.close();
	await stopSmokeServer(server);
	for (const each of [model.server, engine]) { each.closeAllConnections(); each.close(); }
	fs.rmSync(path.dirname(tempHome), { recursive: true, force: true });
}
process.exit(0);
