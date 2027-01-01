// A report a job wrote as a file into the room's folder. A real server, a scripted model, Chromium.
//
// - its file stands on the job's result as it would under an answer, and one press opens it, with its table;
// - the card then offers neither to save the report nor to open what the job says of it;
// - after a change it is the same one file, and a job that only changed a file still offers to save its report;
// - a file deleted since is said to be gone, and opens nothing.
//
// JOB_WROTE_SHOTS=<folder> keeps pictures, on a computer and a phone, light and dark.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type Page } from "playwright";

import { longJobsModel } from "./long-jobs-model.js";
import { openAppHome } from "./smoke-open-app.js";
import { authedFetch, keptPort, smokeHomeEnv, SMOKE_SERVER_AUTH_ENV, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("job wrote ui smoke skipped (Chromium not installed)");
	process.exit(0);
}
const waitUntil = waitEvery(100, 20_000);
const row = (text: string) => console.log(`✓ ${text}`);
const shots = process.env.JOB_WROTE_SHOTS;
if (shots) fs.mkdirSync(shots, { recursive: true });

const tempHome = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-job-wrote-")), "home");
const appDir = path.join(tempHome, ".exxperts", "app"), agentsRoot = path.join(appDir, "personalized-agents"), agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, TZ: "UTC" });

const FILE = "museum-nights.md";
const REPORT = "# Museum nights\n\n| City | Museums | Ticket |\n|---|---|---|\n| Berlin | 75 | €23 |\n| Vienna | 124 | €19 |\n| Amsterdam | 65 | €25 |\n\nAll three sell one ticket for every museum that takes part.\n";
const CHART = "# Entrances\n\nVienna leads.\n\n```chart\ntype: bar\ntitle: Entrances sold in 2026\nnote: Thousands\nCity, Tickets\n\"Vienna, all\", 415\nBerlin, 40\n```\n\nBerlin follows.\n";
const SAID = `The report is in this room's folder as \`${FILE}\`. Each city sells one ticket for all museums that take part.\n\n- **Museums:** Vienna 124, Berlin 75, Amsterdam 65.\n- **Ticket:** Berlin €23, Vienna €19, Amsterdam €25.`;
const CLAIM = "Lena has 8 hours.\n\nThe CSV file has been created and is now in the room's folder.";
const model = longJobsModel({
	"Museum nights": ({ told, results }) => /Add the opening hours/.test(told)
		? results.length === 0 ? { calls: [{ name: "edit", arguments: { path: FILE, edits: [{ oldText: "# Museum nights", newText: "# Museum nights, 18:00 to 02:00" }] } }] } : { words: `${SAID}\n\nThe hours are in its title now.` }
		: results.length === 0 ? { calls: [{ name: "write", arguments: { path: FILE, content: "# Draft\n" } }] }
		: results.length === 1 ? { calls: [{ name: "write", arguments: { path: FILE, content: REPORT, overwrite: true } }] } : { words: SAID },
	Entrances: ({ results }) => (results.length === 0 ? { calls: [{ name: "write", arguments: { path: "entrances.md", content: CHART } }] } : { words: "The report is in entrances.md." }),
	"Guest list": ({ results }) => (results.length === 0 ? { calls: [{ name: "read", arguments: { path: "guests.txt" } }] } : results.length === 1 ? { calls: [{ name: "edit", arguments: { path: "guests.txt", edits: [{ oldText: "60 guests", newText: "64 guests" }] } }] } : { words: "The list says 64 guests now." }),
	"Hours of June": () => ({ words: CLAIM }),
	"Hours of July": ({ told, results }) => (!told.includes("From the app, not words from the user.") ? { words: CLAIM } : results.length === 0 ? { words: "We need to write the file. Use write.", calls: [{ name: "write", arguments: { path: "july.csv", content: "name,hours\nLena,8\n" } }] } : { words: "Done." }),
	"Hours of August": ({ told }) => ({ words: told.includes("From the app, not words from the user.") ? "Lena has 8 hours. No file was made." : CLAIM }),
	chat: ({ told }) => ({ words: `You wrote: ${told}` }),
});
await new Promise<void>((resolve) => model.server.listen(0, "127.0.0.1", resolve));
model.writeSettings(agentDir, appDir);
const agents = await import("../src/persistent-agents.js");
const roomId = agents.createPersistentAgentFromScaffoldInput({ displayName: "Evenings", userName: "Alex", preferredUserAddress: "Alex" }).agent.agentId;
const folder = path.join(tempHome, "Evenings folder");
fs.mkdirSync(folder);
fs.writeFileSync(path.join(folder, "guests.txt"), "60 guests\n");

const port = await keptPort(), baseUrl = `http://127.0.0.1:${port}`, output: string[] = [];
const server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, TZ: "UTC", EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH ?? "", EXXPERTS_SCHEDULER_PREFLIGHT_LOOP_INTERVAL_MS: "1000" }) });
for (const stream of [server.stdout, server.stderr]) stream.on("data", (chunk) => output.push(String(chunk)));
await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 60_000);
const browser = await chromium.launch();
const WIDE = { width: 1280, height: 900 }, PHONE = { width: 390, height: 844 };
const shot = async (page: Page, name: string) => {
	for (const [size, viewport] of [["desktop", WIDE], ["phone", PHONE]] as const) {
		await page.setViewportSize(viewport);
		await page.waitForTimeout(shots ? 500 : 150);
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
	const page = await (await browser.newContext({ timezoneId: "UTC", locale: "en-GB", viewport: WIDE, deviceScaleFactor: shots ? 2 : 1 })).newPage();
	page.on("pageerror", (error) => output.push(`page error: ${error.message}`));
	const send = (where: string, method: string, body: unknown) => authedFetch(`${baseUrl}/api/persistent-agents/${roomId}${where}`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
	assert.equal((await send("/workspace-default", "PUT", { root: folder, displayLabel: "Evenings", workspaceAccessMode: "localFiles", bashEnabled: false })).status, 200);
	const begin = async (name: string, instructions: string) => assert.equal((await send("/jobs", "POST", { name, instructions, typed: true })).status, 201);
	await openAppHome(page, baseUrl);
	await page.locator(".sidebar").getByRole("link", { name: /Evenings/ }).first().click();
	// A finished job stands in the chat once there is one.
	await page.locator(".composer-box textarea").first().fill("Hello");
	await page.keyboard.press("Enter");
	await page.getByText("You wrote: Hello").waitFor();
	const card = (name: string) => page.locator(".job-in-chat .job-row").filter({ hasText: name });
	const actions = (name: string) => card(name).locator(".job-actions").getByRole("button").allInnerTexts();

	// ── A report that is a file ──
	await begin("Museum nights", "Write a report file on three museum nights, with a table.");
	const report = card("Museum nights"), file = report.locator(".made-file");
	await report.getByText("Done", { exact: true }).waitFor({ timeout: 30_000 });
	await file.filter({ hasText: FILE }).waitFor();
	assert.equal(await file.count(), 1, "written twice, it is one file");
	assert.match(await file.innerText(), /New/);
	assert.deepEqual(await actions("Museum nights"), ["Ask for a change", "Copy"], "the report is saved and opens from its file");
	assert.equal(await report.getByText(/Nobody watched/).count(), 0);
	await shot(page, "1-file-on-the-result");
	await file.click();
	const viewer = page.locator(".artifact-viewer");
	await viewer.getByRole("cell", { name: "Vienna" }).waitFor();
	await shot(page, "2-opened");
	await viewer.getByRole("button", { name: /^Close/ }).first().click();
	row("a report a job wrote as a file stands on its result, and one press opens it");

	// ── One with a chart, for which PDFs were to be opened ──
	await begin("Entrances", "Open at least one PDF of each city and write entrances.md, with a chart.");
	const sold = card("Entrances");
	await sold.getByText("Done", { exact: true }).waitFor({ timeout: 30_000 });
	assert.equal(await sold.getByText(/You asked for|Make the/).count(), 0, "a PDF that is to be read is none to be made");
	await shot(page, "3-chart");
	row("nobody is told of a PDF that wasn't made where PDFs were only to be read");

	// ── A change to it ──
	await report.getByRole("button", { name: "Ask for a change" }).click();
	await page.keyboard.type("Add the opening hours");
	await page.keyboard.press("Enter");
	await report.getByText("The hours are in its title now.").waitFor({ timeout: 30_000 });
	assert.equal(await file.count(), 1);
	assert.doesNotMatch(await file.innerText(), /Before your change/, "the one file holds the change");
	row("a change goes into the same file, which still stands there once");

	// ── A file that was there ──
	await begin("Guest list", "Put four more guests on the list.");
	await card("Guest list").getByText("Done", { exact: true }).waitFor({ timeout: 30_000 });
	assert.match(await card("Guest list").locator(".changes-line").innerText(), /^Changed guests\.txt$/);
	assert.ok((await actions("Guest list")).includes("Save to Files"), "its report is no file yet");
	row("a file it only changed says so, and its report can still be saved");

	// ── Gone since ──
	fs.rmSync(path.join(folder, FILE));
	await page.reload();
	await card("Museum nights").locator(".made-file", { hasText: "No longer in the room's folder" }).waitFor({ timeout: 20_000 });
	assert.ok(await card("Museum nights").locator(".made-file").isDisabled());
	row("a file deleted since is said to be gone");

	// ── A file it only says it made ──
	for (const month of ["June", "July", "August"]) await begin(`Hours of ${month}`, "Create a CSV file with each name once and their hours.");
	const [june, july, august] = ["June", "July", "August"].map((month) => card(`Hours of ${month}`)) as [ReturnType<typeof card>, ReturnType<typeof card>, ReturnType<typeof card>];
	await july.locator(".made-file", { hasText: "july.csv" }).waitFor({ timeout: 30_000 });
	await july.getByText("Lena has 8 hours.").waitFor();
	assert.equal(await july.getByText(/not made yet|We need to write/).count(), 0, "told once, it made the file, and its report stands");
	await august.getByText("No file was made.").waitFor();
	assert.equal(await august.getByText("File not made yet").count(), 0, "it says so itself");
	await june.getByText("File not made yet").first().waitFor();
	if (shots) await june.screenshot({ path: path.join(shots, "4-no-file.png") });
	const make = june.getByRole("button", { name: "Make the file" });
	await make.click();
	await page.getByText("You wrote: Make the file from the result of the job “Hours of June”.").waitFor();
	await make.waitFor({ state: "detached" });
	row("a job that says it made a file and made none is told so once, and its card says it where there still is none");
	assert.deepEqual(output.filter((line) => line.startsWith("page error")), []);
	console.log("job wrote ui smoke passed");
} catch (error) {
	await browser.contexts()[0]?.pages()[0]?.screenshot({ path: path.join(shots ?? os.tmpdir(), "job-wrote-failed.png") }).catch(() => {});
	console.error(output.join("").split("\n").filter((line) => !line.includes("incoming request") && !line.includes("request completed")).join("\n").slice(-3000));
	throw error;
} finally {
	await browser.close();
	await stopSmokeServer(server);
	model.server.closeAllConnections();
	model.server.close();
	fs.rmSync(path.dirname(tempHome), { recursive: true, force: true });
}
process.exit(0);
