// A new room as a person meets it, with nothing set up: they drop a file in,
// ask "make me a spreadsheet from this", and get one. A real room, a scripted
// model and real commands. No line asks for a folder, no card asks a question,
// the spreadsheet lies in the room's own folder and opens beside the chat, and
// the list What it may do says whose folder it is. Then the same on a computer where
// nothing can hold commands: they stay off, the app says so and what would
// bring them, and the room still keeps files.
//
// ROOM_OWN_FOLDER_SHOTS=<folder> keeps pictures, wide and phone width, light and dark.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { chromium, type Page } from "playwright";
import * as XLSX from "xlsx";

import type { RoomComputer } from "../src/room-computer-shapes.js";
import { ROOM_FOLDER } from "../src/room-box/card-text.js";
import { modelGateway } from "./smoke-model-gateway.js";
import { closeRoomPanel, openAppHome, openMayDo, openRoomPanel } from "./smoke-open-app.js";
import { authedFetch, keptPort, smokeHomeEnv, SMOKE_SERVER_AUTH_ENV, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { roomReady, sendFromBox, waitEvery, watchRoomReady } from "./smoke-wait.js";

if (process.platform === "win32") {
	console.log("room own folder ui smoke skipped (its commands are written for bash)");
	process.exit(0);
}
if (!fs.existsSync(chromium.executablePath())) {
	console.log("room own folder ui smoke skipped (Chromium not installed)");
	process.exit(0);
}
const waitUntil = waitEvery(100);
const row = (text: string) => console.log(`✓ ${text}`);
const shots = process.env.ROOM_OWN_FOLDER_SHOTS;

// The runner keeps both off; here they are the point. A home below /tmp is a room no person has.
delete process.env.EXXPERTS_LINUX_BOX;
delete process.env.EXXPERTS_OWN_FOLDERS;
// The runner's no-flush preload takes only a home in the temp folder, and says so by ending the process.
if (process.env.NODE_OPTIONS) process.env.NODE_OPTIONS = process.env.NODE_OPTIONS.replace(/\s*--import=\S*smoke-no-flush-preload\S*/, "");
const tempRoot = fs.realpathSync(fs.mkdtempSync(path.join(process.platform === "linux" ? "/var/tmp" : os.tmpdir(), "exxperts-own-folder-")));
const tempHome = path.join(tempRoot, "home");
const appDir = path.join(tempHome, ".exxperts", "app");
const agentsRoot = path.join(appDir, "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });

const port = await keptPort();
const baseUrl = `http://127.0.0.1:${port}`;
const gateway = modelGateway();
await new Promise<void>((resolve) => gateway.server.listen(0, "127.0.0.1", resolve));
gateway.writeSettings(agentDir, appDir);
const output: string[] = [];
const start = (extra: Record<string, string> = {}) => {
	const server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, ...extra }) as NodeJS.ProcessEnv });
	server.stdout.on("data", (chunk) => output.push(String(chunk)));
	server.stderr.on("data", (chunk) => output.push(String(chunk)));
	return server;
};
const ready = () => waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 90_000);
const createRoom = async (displayName: string): Promise<string> => {
	const answer = await authedFetch(`${baseUrl}/api/persistent-agents`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ displayName, userName: "Robin", preferredUserAddress: "Robin" }) });
	assert.equal(answer.status, 201);
	return (await answer.json() as { agent: { id: string } }).agent.id;
};
const computerOf = async (roomId: string) => await (await authedFetch(`${baseUrl}/api/persistent-agents/${roomId}/computer`, { headers: { "x-exxperts-local-action": "folder-files" } })).json() as RoomComputer;

const EXPENSES = "date,what,amount\n2026-11-03,Train to Basel,64.00\n2026-11-04,Hotel,182.50\n2026-11-05,Lunch with the supplier,47.20\n2026-11-09,Printer paper,18.90\n";
/** What a model writes for this: a workbook made with Python's own library alone, so no package is fetched. */
const toWorkbook = (from: string) => `python3 - <<'PY'
import csv, zipfile
from xml.sax.saxutils import escape
rows = list(csv.reader(open("${from}")))
rows.append(["Total", "", sum(float(r[2]) for r in rows[1:])])
def cell(v, at):
    try: return f'<c r="{at}"><v>{float(v)}</v></c>'
    except ValueError: return f'<c r="{at}" t="inlineStr"><is><t>{escape(v)}</t></is></c>'
sheet = "".join(f'<row r="{i}">' + "".join(cell(v, "ABC"[j] + str(i)) for j, v in enumerate(r)) + "</row>" for i, r in enumerate(rows, 1))
ns = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
pkg = "http://schemas.openxmlformats.org/package/2006"
with zipfile.ZipFile("Expenses November.xlsx", "w") as z:
    z.writestr("[Content_Types].xml", f'<Types xmlns="{pkg}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>')
    z.writestr("_rels/.rels", f'<Relationships xmlns="{pkg}/relationships"><Relationship Id="r1" Type="{rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>')
    z.writestr("xl/workbook.xml", f'<workbook {ns} xmlns:r="{rel}"><sheets><sheet name="Expenses" sheetId="1" r:id="r1"/></sheets></workbook>')
    z.writestr("xl/_rels/workbook.xml.rels", f'<Relationships xmlns="{pkg}/relationships"><Relationship Id="r1" Type="{rel}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>')
    z.writestr("xl/worksheets/sheet1.xml", f'<worksheet {ns}><sheetData>{sheet}</sheetData></worksheet>')
print("Wrote Expenses November.xlsx,", len(rows), "rows")
PY`;

// A room 0.17 made, there before this version first starts: no folder, and files that would start its commands with one the person chose.
const OLD_ROOM = "boat-house";
{
	const files = JSON.parse(gunzipSync(fs.readFileSync(new URL("./fixtures/room-from-0.17.0.json.gz", import.meta.url))).toString("utf8")) as Record<string, string>;
	const now = new Date().toISOString();
	files["runtime/commands-start-on.json"] = JSON.stringify({ schemaVersion: 1, createdAt: now });
	files["runtime/bash-settings.json"] = JSON.stringify({ schemaVersion: 1, autoApprove: false, runWithoutAsking: "automatic", perProtection: true, updatedAt: now });
	for (const [name, text] of Object.entries(files)) {
		// Its open chat was kept without what the room was told at its start, so it begins another.
		if (/^runtime\/(?:state\.json|threads\/|pi-sessions\/)/.test(name)) continue;
		fs.mkdirSync(path.dirname(path.join(agentsRoot, OLD_ROOM, name)), { recursive: true });
		fs.writeFileSync(path.join(agentsRoot, OLD_ROOM, name), text.replaceAll("synthetic-model", "room-model"));
	}
}

let server = start();
const person = await chromium.launch();
try {
	await ready();
	const page: Page = await (await person.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1, colorScheme: "light" })).newPage();
	await watchRoomReady(page);
	const shot = async (name: string) => {
		if (!shots) return;
		fs.mkdirSync(shots, { recursive: true });
		await page.mouse.move(0, 0);
		for (const [size, width, height] of [["wide", 1440, 900], ["phone", 390, 844]] as const) {
			await page.setViewportSize({ width, height });
			for (const scheme of ["light", "dark"] as const) {
				await page.emulateMedia({ colorScheme: scheme });
				await page.waitForTimeout(400);
				await page.screenshot({ path: path.join(shots, `${name}-${size}-${scheme}.png`) });
			}
		}
		await page.emulateMedia({ colorScheme: "light" });
		await page.setViewportSize({ width: 1440, height: 900 });
	};
	const open = async (roomId: string) => {
		await page.goto(`${baseUrl}/#/room/${roomId}`);
		// The list of rooms was read before this one was made.
		await page.reload();
		await page.locator("textarea").first().waitFor({ timeout: 30_000 });
		await roomReady(page);
	};
	const ask = async (words: string) => {
		await page.locator(".composer .composer-attach-input").first().setInputFiles({ name: "expenses.csv", mimeType: "text/csv", buffer: Buffer.from(EXPENSES) });
		await page.locator(".composer").getByText("expenses.csv").first().waitFor({ timeout: 15_000 });
		await page.locator("textarea").first().fill(words);
		await sendFromBox(page);
	};
	const mayDo = async (roomId: string) => {
		await open(roomId);
		return openMayDo(page);
	};
	// ── A new room, nothing set up ──
	const roomId = await createRoom("Expenses");
	await openAppHome(page, baseUrl);
	const own = path.join(tempHome, ".exxperts rooms", "Expenses");
	assert.ok(fs.statSync(own).isDirectory(), "the room has a folder of its own from the start");
	await open(roomId);
	await page.waitForTimeout(500);
	assert.equal(await page.locator(".room-workspace-nudge").count(), 0, "a line asks for a folder");
	await shot("1-new-room");
	const computer = await computerOf(roomId);
	assert.deepEqual(computer.folder, { state: "open", own: true, name: "Expenses", path: own, canChange: true });
	// Its folder is empty, and what was deleted from it is a longer list than a low window: each stays in reach, and so does the button under it.
	const deletedList = (url: URL) => url.pathname.endsWith("/folder/deleted");
	await page.route(deletedList, (route) => route.fulfill({ json: { files: Array.from({ length: 20 }, (_, at) => ({ token: `t${at}`, name: `Old list ${at + 1}.md`, bytes: 1, at: new Date().toISOString() })) } }));
	await page.setViewportSize({ width: 1200, height: 600 });
	await openRoomPanel(page, "Files");
	const filesPanel = page.locator(".attachments-panel");
	await filesPanel.getByRole("button", { name: /^20 deleted files/ }).click();
	// By the wheel, as a person does: a script would move what no hand can.
	await filesPanel.getByRole("button", { name: "Put back: Old list 1.md" }).hover();
	await page.mouse.wheel(0, 5_000);
	const inReach = async (name: string) => { const box = await filesPanel.getByRole("button", { name, exact: true }).boundingBox(); return !!box && box.y > 0 && box.y + box.height <= 600; };
	await waitUntil(async () => await inReach("Put back: Old list 20.md") && await inReach("Add a file"), "the last deleted file and Add a file are in reach", 5_000);
	await page.unroute(deletedList);
	await page.setViewportSize({ width: 1440, height: 900 });
	await closeRoomPanel(page);
	row("an empty folder's long list of deleted files scrolls, with Add a file under it");
	const held = computer.protection.state === "on";
	if (!held) console.log("SKIPPED: the spreadsheet's rows (nothing holds commands on this computer)");
	else {
		assert.equal(computer.commands, "on");
		row("a new room has its own folder and may run commands, and nothing asks for a folder");

		gateway.legs.push([{ name: "bash", arguments: { command: toWorkbook(path.join(agentsRoot, roomId, "files", "expenses.csv")) } }]);
		gateway.words.push("Your spreadsheet is ready: four expenses, and the total below them.");
		await ask("Make me a spreadsheet from this");
		// A question of any kind, folder, site or command, would stand here.
		let questions = 0;
		await waitUntil(async () => {
			questions += await page.locator(".approval-card, .room-ask, .ask-panel, [data-room-ask]").count();
			return await page.getByText("Your spreadsheet is ready: four expenses, and the total below them.", { exact: true }).count() > 0;
		}, "the answer came", 60_000);
		assert.equal(questions, 0, "a question was asked");
		const made = path.join(own, "Expenses November.xlsx");
		assert.ok(fs.existsSync(made), JSON.stringify((await computerOf(roomId)).runs));
		const sheet = XLSX.utils.sheet_to_json<string[]>(XLSX.read(fs.readFileSync(made)).Sheets.Expenses, { header: 1 });
		assert.equal(sheet.length, 6);
		assert.equal(Number(sheet[5][2]).toFixed(2), "312.60");
		assert.deepEqual(fs.readdirSync(own), ["Expenses November.xlsx"], "anything else was left in the room's folder");
		row("“Make me a spreadsheet from this” gives one, from the file in the chat, with no question");
		await shot("2-spreadsheet-made");

		await openRoomPanel(page, "Files");
		assert.deepEqual((await page.locator(".att-head").getByRole("tab").allInnerTexts()).map((each) => each.trim()), ["Memory", "Files", "Browser"]);
		const inFiles = filesPanel.locator(".ff-row").filter({ hasText: "Expenses November.xlsx" });
		await inFiles.waitFor({ timeout: 15_000 });
		await shot("3-files");
		await inFiles.click();
		await page.getByText("Train to Basel").first().waitFor({ timeout: 20_000 });
		await page.getByRole("button", { name: "Back to Files" }).waitFor();
		await shot("4-opened");
		row("Files shows it, and it opens beside the chat");
	}

	// ── A room from 0.17 ──
	await open(OLD_ROOM);
	const old = await computerOf(OLD_ROOM);
	assert.ok(old.folder.state === "open" && old.folder.own && old.folder.canChange, JSON.stringify(old.folder));
	assert.notEqual(old.commands, "on", "opening it turned its commands on");
	if (held) {
		gateway.legs.push([{ name: "ask_for_commands", arguments: { reason: "To make the spreadsheet" } }], [{ name: "bash", arguments: { command: "echo made > made.txt" } }]);
		gateway.words.push("The spreadsheet is ready.");
		await page.locator("textarea").first().fill("Make me a spreadsheet of the berths");
		await sendFromBox(page);
		await page.getByText("Allow this room to run commands?", { exact: true }).waitFor({ timeout: 30_000 });
		await shot("6-older-room-asks");
		assert.notEqual((await computerOf(OLD_ROOM)).commands, "on", "nothing is on before the yes");
		await page.getByRole("button", { name: "Turn on commands", exact: true }).click();
		await page.getByText("The spreadsheet is ready.", { exact: true }).waitFor({ timeout: 60_000 });
		assert.equal(fs.readFileSync(path.join(old.folder.path, "made.txt"), "utf8"), "made\n");
		assert.equal((await computerOf(OLD_ROOM)).commands, "on");
	}
	row("a room from 0.17 gets a folder, and asks its person before its first command");

	// ── Whose folder it is, and back to it ──
	await open(roomId);
	const works = page.locator(".works-in button").first();
	const folders = page.getByRole("menu", { name: "Where this room works" });
	await works.getByText(ROOM_FOLDER, { exact: true }).waitFor({ timeout: 20_000 });
	await works.click();
	await folders.getByRole("menuitemradio", { name: ROOM_FOLDER, checked: true }).waitFor();
	assert.equal(await folders.getByRole("button", { name: `More for ${ROOM_FOLDER}` }).count(), 0, "the room's own folder can be taken away");
	await folders.getByText("Choose a folder…").waitFor();
	await shot("5-folders");
	await page.keyboard.press("Escape");
	const chosen = path.join(tempHome, "Invoices");
	fs.mkdirSync(chosen);
	const put = await authedFetch(`${baseUrl}/api/persistent-agents/${roomId}/workspace-default`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ root: chosen }) });
	assert.equal(put.status, 200, await put.clone().text());
	await open(roomId);
	await works.getByText("Invoices", { exact: true }).waitFor({ timeout: 20_000 });
	await works.click();
	await folders.getByRole("menuitemradio", { name: ROOM_FOLDER }).click();
	await works.getByText(ROOM_FOLDER, { exact: true }).waitFor({ timeout: 15_000 });
	const back = await computerOf(roomId);
	assert.deepEqual([back.folder, back.commands], [{ state: "open", own: true, name: "Expenses", path: own, canChange: true }, held ? "on" : back.commands]);
	assert.ok(fs.existsSync(chosen), "the chosen folder went");
	row("the menu under the message box names the room's own folder, and one press leads back to it");

	// ── Nothing can hold commands ──
	if (process.platform === "linux") {
		await stopSmokeServer(server);
		server = start({ EXXPERTS_LINUX_BOX: "missing" });
		await ready();
		const bare = await createRoom("Plain");
		const without = await computerOf(bare);
		assert.deepEqual([without.commands, without.protection], ["off", { state: "off", cause: "computer" }]);
		assert.equal(without.folder.state, "open");
		await open(bare);
		assert.equal(await page.locator(".room-workspace-nudge").count(), 0);
		gateway.legs.push([{ name: "bash", arguments: { command: "echo ran > ran.txt" } }], [{ name: "read_file", arguments: { name: "expenses.csv" } }], [{ name: "write", arguments: { path: "Notes.md", content: "# Notes\n" } }]);
		gateway.words.push("I wrote the notes instead.");
		await ask("Make me a spreadsheet from this");
		await page.getByRole("main").getByText("I wrote the notes instead.", { exact: true }).waitFor({ timeout: 60_000 });
		assert.deepEqual(fs.readdirSync(path.join(tempHome, ".exxperts rooms", "Plain")), ["Notes.md"], "a command ran with nothing to hold it");
		await openRoomPanel(page, "Browser");
		await page.locator(".browser-panel").waitFor();
		await shot("6-no-protection");
		const off = await mayDo(bare);
		await off.getByText(/bubblewrap.*then restart exxperts/).waitFor();
		await shot("7-no-protection-may-do");
		row("where nothing can hold commands they stay off, the app says what would bring them, and the room still keeps files");
	}
	console.log("room own folder ui smoke passed");
} catch (error) {
	if (shots) await person.contexts()[0]?.pages()[0]?.screenshot({ path: path.join(shots, "failed.png") }).catch(() => {});
	console.error(output.join("").slice(-3000));
	throw error;
} finally {
	await person.close();
	gateway.server.close();
	await stopSmokeServer(server);
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
process.exit(0);
