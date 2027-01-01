// Adding a connector from what its help page shows, in the running app: the
// block is pasted as it is, the page says where it goes and what it still
// needs, Add with the key missing goes to that field and adds nothing, and with
// it the connector is there, its key sent. A block with two, one switched off,
// adds one. A program starts in the folder its block names. A file is opened from the same page: what it is, its fields, a folder
// that isn't there said in words, then it runs. Text without a connector and a
// file that is none are said plainly. On a phone's width nothing runs out.
//
// SETUP_SHOTS=<folder> keeps pictures.
// Run: npm run smokes -- connector-from-setup-ui
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import JSZip from "jszip";
import { chromium } from "playwright";
import { startEverydayWorld } from "./everyday-world.js";
import { openAllRooms, openAddConnector, openRoomSettings } from "./smoke-open-app.js";
import { authedFetch, SMOKE_AUTH_TOKEN } from "./smoke-server-process.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("SKIPPED: connector-from-setup-ui-smoke (Chromium not installed)");
	process.exit(0);
}
const row = (text: string) => console.log(`✓ ${text}`);
const shots = process.env.SETUP_SHOTS;
if (shots) fs.mkdirSync(shots, { recursive: true });

// A connector at a web address that wants its key in a header.
const keys: string[] = [];
const web = http.createServer((req, res) => {
	let body = "";
	req.on("data", (chunk) => (body += chunk)).on("end", () => {
		keys.push(String(req.headers["x-wiki-key"] ?? ""));
		if (req.method !== "POST") return void res.writeHead(405).end();
		const { id, method, params } = JSON.parse(body);
		if (id === undefined) return void res.writeHead(202).end();
		const result = method === "initialize" ? { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "wiki", version: "1" } } : { tools: [{ name: "find_page", inputSchema: { type: "object" } }] };
		res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id, result }));
	});
});
await new Promise<void>((done) => web.listen(0, "127.0.0.1", done));
const address = `http://127.0.0.1:${(web.address() as AddressInfo).port}/mcp`;

const outside = fs.mkdtempSync(path.join(os.tmpdir(), "connector-from-setup-"));
const notes = path.join(outside, "My notes");
fs.mkdirSync(notes);
const program = `import fs from "node:fs"; import { createInterface } from "node:readline"; fs.writeFileSync(process.argv[2] + "/started.txt", "yes"); createInterface({ input: process.stdin }).on("line", (line) => { const { id, method, params } = JSON.parse(line); if (id === undefined) return; process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result: method === "initialize" ? { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "notes", version: "1" } } : { tools: [{ name: "find", inputSchema: { type: "object" } }] } }) + "\\n"); });`;
const zip = new JSZip();
zip.file("manifest.json", JSON.stringify({ manifest_version: "0.3", name: "notes", display_name: "Notes", version: "1.4.0", description: "Finds and reads the notes in a folder of yours.", author: { name: "Example Ltd" }, server: { type: "node", entry_point: "index.mjs", mcp_config: { command: "node", args: ["${__dirname}/index.mjs", "${user_config.folder}"], env: { NOTES_KEY: "${user_config.key}" } } }, user_config: { folder: { type: "directory", title: "Notes folder", description: "The folder your notes are in.", required: true }, key: { type: "string", title: "Key", sensitive: true }, archived: { type: "boolean", title: "Read archived notes too", default: true } } }));
zip.file("index.mjs", program);
const file = path.join(outside, "notes.mcpb");
fs.writeFileSync(file, await zip.generateAsync({ type: "nodebuffer" }));
const noConnector = path.join(outside, "broken.mcpb");
fs.writeFileSync(noConnector, "<!doctype html>");

const world = await startEverydayWorld();
const connectors = async (): Promise<string[]> => ((await (await authedFetch(`${world.baseUrl}/api/mcp/status`)).json()) as { servers: Array<{ name: string }> }).servers.map(({ name }) => name);
const api = async (at: string, { method, body }: { method: string; body: unknown }) => {
	const answer = await authedFetch(`${world.baseUrl}${at}`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
	assert.ok(answer.ok, `${method} ${at}: ${answer.status}`);
};
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1 })).newPage();
page.setDefaultTimeout(20_000);
const fits = () => page.locator(".settings-dialog-pane").evaluate((pane) => pane.scrollWidth <= pane.clientWidth + 1);
const shot = async (name: string) => {
	for (const [look, width, colorScheme] of [["dark", 1440, "dark"], ["light", 1440, "light"], ["phone", 390, "light"]] as const) {
		if (!shots && look !== "phone") continue;
		await page.setViewportSize({ width, height: width > 1000 ? 900 : 844 });
		await page.emulateMedia({ colorScheme });
		await page.waitForTimeout(shots ? 900 : 200);
		assert.ok(await fits(), `${name} runs out of the page at ${width}`);
		if (shots) await page.screenshot({ path: path.join(shots, `${name}-${look}.png`) });
	}
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.emulateMedia({ colorScheme: "light" });
};
try {
	const broken: string[] = [];
	page.on("pageerror", (error) => broken.push(error.message));
	const pane = page.locator(".settings-dialog-pane");
	const form = pane.locator(".connector-setup");
	const paste = form.getByLabel("Setup instructions");
	const add = form.locator(".settings-form-foot .rs-btn-primary");
	const openForm = async () => {
		await openAddConnector(page, "From setup instructions or a file");
		await paste.waitFor();
	};
	/** All the page says of what goes out or runs, a line each. */
	const starts = async () => (await form.locator(".connector-setup-where > div").allInnerTexts()).map((one) => one.replace(/\s+/g, " "));
	const back = async (name: string) => {
		await form.waitFor({ state: "detached" });
		await pane.locator(".connector-item").filter({ hasText: name }).first().waitFor();
	};
	await page.goto(`${world.baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}`);
	await page.locator("button.sidebar-config-gear").waitFor({ state: "attached" }); // The first start hides it.
	await page.keyboard.press("ControlOrMeta+Comma");
	await page.locator(".settings-dialog-nav-item").filter({ hasText: /^Connectors/ }).first().click();
	await openForm();
	// The keyboard starts in the paste box.
	await paste.and(page.locator(":focus")).waitFor();
	await shot("paste-empty");

	await paste.fill("Thanks for choosing us!");
	await form.getByText("No connector was found in this.").waitFor();
	assert.ok(await add.isDisabled());
	row("text without a connector is said plainly");

	await paste.fill(`{\n  // Add this to your settings\n  "mcpServers": {\n    "team-wiki": {\n      "type": "http",\n      "url": "${address}",\n      "headers": { "X-Wiki-Key": "<your-wiki-key>", "X-Region": "eu" },\n    }\n  }\n}`);
	await form.locator(".connector-setup-where code", { hasText: address }).waitFor();
	assert.equal(await form.getByLabel("Name").inputValue(), "Team wiki");
	await add.click();
	await form.getByText("Fill this in.").waitFor();
	const key = form.getByLabel("Wiki key");
	await key.and(page.locator(":focus")).waitFor();
	assert.equal(await key.getAttribute("type"), "password", "Add goes to what is missing, a key hidden");
	assert.deepEqual(await connectors(), []);
	await form.getByRole("button", { name: "1 setting it comes with" }).click();
	assert.equal(await form.locator(".connector-oauth-fields").getByLabel("X-Region").inputValue(), "eu");
	assert.deepEqual(await starts(), [`Goes to ${address}`, "Sends X-Wiki-Key: [Wiki key] X-Region: eu"]);
	await shot("paste-found");
	await key.fill("k-123");
	await add.click();
	await back("Team wiki");
	await pane.getByText("Team wiki added.").waitFor();
	assert.ok(keys.includes("k-123"), "the key goes with each request");
	row("a pasted block is read, asks for its key, and connects");

	await openForm();
	await paste.fill(JSON.stringify({ mcpServers: { "wiki-two": { url: `${address}?two` }, "do-not-want": { command: "npx", args: ["-y", "@example/never"] } } }, null, 2));
	await form.getByText("2 connectors found").waitFor();
	await shot("paste-two");
	await form.getByRole("checkbox", { name: "Add Do not want" }).uncheck();
	await add.click();
	await back("Wiki two");
	assert.equal((await connectors()).length, 2, "the one switched off isn't added");
	row("of two in one block, only the one that is wanted is added");

	await openForm();
	const pick = form.locator('input[type="file"]');
	await pick.setInputFiles(noConnector);
	await form.getByText("This file can't be read.").waitFor();
	await pick.setInputFiles(file);
	await form.getByText("Version 1.4.0, made by Example Ltd").waitFor();
	assert.equal((await connectors()).length, 2, "opening adds nothing");
	await form.getByText("Add starts it once to check that it works.").waitFor();
	assert.deepEqual(await starts(), ["Runs node index.mjs [Notes folder]", "With NOTES_KEY=[Key]"], "and all it will be started with is there to read");
	await shot("file");
	await add.click();
	await form.getByText("Fill this in.").waitFor();
	await form.getByLabel("Notes folder").fill(path.join(outside, "gone"));
	await add.click();
	await form.getByRole("alert").filter({ hasText: "isn't on this computer" }).waitFor();
	assert.ok(!fs.existsSync(path.join(notes, "started.txt")), "nothing ran");
	await form.getByLabel("Notes folder").fill(notes);
	await add.click();
	await back("Notes");
	await pane.getByText("Notes added.").waitFor();
	assert.ok(fs.existsSync(path.join(notes, "started.txt")));
	row("a file is opened, fills in its folder, and runs");

	// The folder a block names is kept, and said when it isn't there.
	const inFolder = (cwd: string) => JSON.stringify({ mcpServers: { "from-folder": { command: "node", args: ["index.mjs", "."], cwd, env: { NOTES_MODE: "fast" } } } }, null, 2);
	fs.writeFileSync(path.join(notes, "index.mjs"), program);
	fs.rmSync(path.join(notes, "started.txt"));
	await openForm();
	await paste.fill(inFolder("/no/such place"));
	assert.deepEqual(await starts(), ["Runs node index.mjs .", "With NOTES_MODE=fast", "In /no/such place"]);
	await add.click();
	await form.getByRole("alert").filter({ hasText: "isn't on this computer" }).waitFor();
	await shot("paste-program");
	await paste.fill(inFolder(notes));
	await add.click();
	await back("From folder");
	await pane.getByText("From folder added.").waitFor();
	assert.ok(fs.existsSync(path.join(notes, "started.txt")), "it starts in that folder");
	row("a program starts in the folder its block names");

	// One of two can't be saved: the page says which is added, and what leaving now means.
	const two = (first: string, second: string) => JSON.stringify({ mcpServers: { [first]: { url: `${address}?${first}` }, [second]: { url: `${address}?${second}` } } });
	await page.route("**/api/mcp/servers", (route) => (route.request().postDataJSON()?.name === "Wiki four" ? route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "It couldn't be saved." }) }) : route.fallback()));
	await openForm();
	await paste.fill(two("wiki-three", "wiki-four"));
	await form.getByText("2 connectors found").waitFor();
	await add.click();
	await form.getByText("Added: “Wiki three”. The one below isn't added yet.").waitFor();
	await form.getByText("It couldn't be saved.").waitFor();
	assert.equal(await form.getByRole("button", { name: "Cancel" }).count(), 0, "it can't be cancelled anymore");
	await shot("paste-partly");
	await form.getByRole("button", { name: "Finish without the rest" }).click();
	await back("Wiki three");
	assert.equal((await connectors()).length, 5);
	row("one of two that can't be added is told apart from the one that was");

	// Into a room: what couldn't be switched on is named, also when the last one could.
	await api("/api/persistent-agents", { method: "POST", body: { displayName: "Library", userName: "Anna" } });
	await page.route("**/mcp-connectors", (route) => (route.request().postDataJSON()?.name === "wiki-five" ? route.fulfill({ status: 500, contentType: "application/json", body: "{}" }) : route.fallback()));
	await openAllRooms(page, world.baseUrl);
	await openRoomSettings(page.locator(".persistent-agent-card").filter({ hasText: "Library" }).first());
	await page.locator(".settings-dialog-nav-item").filter({ hasText: /^Connectors/ }).first().click();
	await openForm();
	await paste.fill(two("wiki-five", "wiki-six"));
	await add.click();
	await pane.getByText("“Wiki six” is added to Library. “Wiki five” is added, but couldn't be switched on in Library. Try its switch in the room's list.").first().waitFor();
	const said = await pane.locator(".added-in-room").boundingBox(), around = (await pane.boundingBox())!;
	assert.ok(said && said.y >= around.y && said.y + said.height <= around.y + around.height, "and in sight");
	await shot("room-partly");
	row("several added to a room: each that couldn't be switched on is named");
	assert.deepEqual(broken, [], "no error on the page");
	console.log("connector-from-setup-ui-smoke: all passed");
} catch (error) {
	if (shots) await page.screenshot({ path: path.join(shots, "failed.png") });
	throw error;
} finally {
	await browser.close();
	await world.close();
	web.close();
	fs.rmSync(outside, { recursive: true, force: true });
}
process.exit(0);
