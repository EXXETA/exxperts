// The room's notes as their person reads them (src/notes-to-you.ts), in the real page:
// Y1  "Mia's payslips" reads "your payslips" and a day is said in words; another Mia and a note the person typed stay
// Y2  the field opens with the words that were read, and what is left alone in it stays as it was in the file
// Offline: a planted room, no model. Run: tsx this file; NOTES_TO_YOU_SHOTS=<folder> keeps pictures
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { openRoomPanel } from "./smoke-open-app.js";
import { writeLearnModelSettings } from "./smoke-learn-model.js";
import { authedFetch, freePort, SMOKE_AUTH_TOKEN, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("notes to you ui smoke skipped (Chromium not installed)");
	process.exit(0);
}
const home = fs.mkdtempSync(path.join(os.tmpdir(), "notes-to-you-"));
const agentDir = path.join(home, ".exxperts", "agent"), appDir = path.join(home, ".exxperts", "app");
const agentsRoot = path.join(appDir, "personalized-agents"), cwd = path.join(home, "work");
fs.mkdirSync(cwd, { recursive: true });
Object.assign(process.env, { HOME: home, USERPROFILE: home, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });
delete process.env.EXXPERTS_STATE_HOME;
delete process.env.EXXPERTS_DATA_DIR;
writeLearnModelSettings({ agentDir, appDir, url: "http://127.0.0.1:9/v1", models: [{ id: "room-model", contextWindow: 128_000 }] });
const port = await freePort();
const base = `http://127.0.0.1:${port}`;
const server = startSmokeServer({ env: smokeHomeEnv(home, { ...SMOKE_SERVER_AUTH_ENV, PORT: String(port), EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) });
const output: string[] = [];
for (const stream of [server.stdout, server.stderr]) stream.on("data", (chunk) => output.push(String(chunk)));
const ok = (what: string) => console.log(`  ok  ${what}`);
const until = waitEvery(50, 15_000);
const shots = process.env.NOTES_TO_YOU_SHOTS;
const ask = async (method: string, url: string, body?: unknown) => {
	const response = await authedFetch(`${base}${url}`, { method, ...(body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}) });
	return { status: response.status, body: await response.json() as any };
};

let browser: Browser | null = null;
let page: Page | null = null;
try {
	await waitForServer(server, base, 60_000);
	const room = (await ask("POST", "/api/persistent-agents", { displayName: "Garden", userName: "Mia Berger" })).body.agent.id;
	const day = (months: number, date: number) => { const now = new Date(); return new Date(now.getFullYear() + months, 1, date); };
	const iso = (at: Date) => `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`;
	const NOTES: Array<[text: string, shown: string, ours: boolean]> = [
		[`Arvo Pay sends Mia's payslips, the next on ${iso(day(1, 9))}.`, `Arvo Pay sends your payslips, the next on 9 February ${day(1, 9).getFullYear()}.`, true],
		["Mia Berger lives in Bern.", "Lives in Bern.", true],
		["Mia Keller has the spare key.", "Mia Keller has the spare key.", true],
		[`Mia's boat is checked on ${iso(day(0, 3))}.`, `Mia's boat is checked on ${iso(day(0, 3))}.`, false],
	];
	const ids: string[] = [];
	for (const [text] of NOTES) ids.push((await ask("POST", `/api/persistent-agents/${room}/memory/entries`, { kind: "fact", text })).body.entry.id);
	const memory = path.join(agentsRoot, room, "L1b", "current.md");
	const file = () => fs.readFileSync(memory, "utf8");
	fs.writeFileSync(memory, NOTES.reduce((all, [, , ours], at) => (ours ? all.replace(new RegExp(`(<!-- e: id=${ids[at]} [^\\n]*?)origin=you`), "$1origin=chat") : all), file()));

	browser = await chromium.launch();
	page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1 })).newPage();
	page.setDefaultTimeout(20_000);
	const errors: string[] = [];
	page.on("pageerror", (error) => errors.push(error.message));
	await page.goto(`${base}/auth/session?token=${SMOKE_AUTH_TOKEN}#/rooms`);
	const news = page.locator(".whats-new-close");
	await news.waitFor({ timeout: 3_000 }).then(() => news.click(), () => undefined);
	await page.locator(".rooms-sidebar-row").filter({ hasText: "Garden" }).click();
	await openRoomPanel(page, "Memory");
	const words = page.locator(".note .note-words");
	const shown = async () => (await words.allInnerTexts()).map((text) => text.trim());
	const wanted = NOTES.map(([, text]) => text).sort();
	await until(async () => JSON.stringify((await shown()).sort()) === JSON.stringify(wanted), "").catch(async () => assert.deepEqual((await shown()).sort(), wanted));
	const picture = async (name: string) => {
		if (!shots) return;
		fs.mkdirSync(shots, { recursive: true });
		await page!.waitForTimeout(400);
		await page!.screenshot({ path: path.join(shots, `${name}.png`) });
	};
	await picture("desktop");
	assert.ok(file().includes("Mia Berger lives in Bern.") && file().includes(NOTES[0]![0]), "the file keeps the name and the day");
	ok("Y1 the room's notes speak to the person and say a day in words; another Mia and the person's own note stand as they are");

	await words.filter({ hasText: "your payslips" }).click();
	const field = page.locator(".note.is-open").getByRole("textbox", { name: "Note", exact: true });
	assert.equal(await field.inputValue(), NOTES[0]![1], "the field opens with the words that were read");
	await field.fill(NOTES[0]![1].replace("Arvo Pay", "Norvane Pay"));
	await field.press("Enter");
	const kept = NOTES[0]![0].replace("Arvo Pay", "Norvane Pay");
	await until(async () => file().includes(kept), `the name and the day stay in the file, got ${file()}`);
	await until(async () => (await shown()).includes(NOTES[0]![1].replace("Arvo Pay", "Norvane Pay")), "and the note goes on reading as before");
	await words.filter({ hasText: "Lives in Bern" }).click();
	await field.press("Enter");
	await page.waitForTimeout(500);
	assert.ok(file().includes("Mia Berger lives in Bern."), "a field closed with nothing changed changes nothing");
	ok("Y2 a note changed in its field keeps its name and its day in the file");

	assert.deepEqual(await page.locator(".note-topic h3").allInnerTexts().then((heads) => heads.map((head) => head.split("\n")[0])), ["Other notes"], "no piece of a note's earlier words stands over the notes as a heading");
	ok("Y3 a topic named by a note's first words follows the note");

	await page.setViewportSize({ width: 390, height: 844 });
	await page.emulateMedia({ colorScheme: "dark" });
	await openRoomPanel(page, "Memory");
	await until(async () => (await shown()).length === NOTES.length, "the notes show on a phone too");
	await picture("phone");
	assert.deepEqual(errors, [], "no error on the page");
	console.log("notes to you ui smoke passed");
} catch (error) {
	console.error(output.join("").slice(-3_000));
	if (page) await page.screenshot({ path: "/tmp/note-message-failed.png" }).catch(() => {});
	throw error;
} finally {
	await browser?.close();
	await stopSmokeServer(server);
	fs.rmSync(home, { recursive: true, force: true });
}
process.exit(0);
