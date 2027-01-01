// A plugin in the running app: a repository's address shows the plugins it holds
// above its single skills; one opened says what is in it, what it needs and what
// stays behind, with nothing added yet. A connector starts switched off, whether
// it needs a key or not; switched on, Add goes to the empty field. Added, its own page
// puts all of it in a room at once. A newer version is looked at from there and
// says which skill the person changed. From a room's own settings it is switched
// on in that room. A file of several skills opens as one package, Cancel adds
// nothing, and Remove takes along all but a skill the person changed. On a phone's width nothing runs out.
//
// PLUGIN_SHOTS=<folder> keeps pictures.
// Run: npm run smokes -- plugin-ui
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import JSZip from "jszip";
import { chromium, type Page } from "playwright";
import { startEverydayWorld } from "./everyday-world.js";
import { openRoomSettings } from "./smoke-open-app.js";
import { authedFetch, SMOKE_AUTH_TOKEN } from "./smoke-server-process.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("SKIPPED: plugin-ui-smoke (Chromium not installed)");
	process.exit(0);
}
const row = (text: string) => console.log(`✓ ${text}`);
const shots = process.env.PLUGIN_SHOTS;
if (shots) fs.mkdirSync(shots, { recursive: true });

const outside = fs.mkdtempSync(path.join(os.tmpdir(), "plugin-ui-"));
const repo = path.join(outside, "office");
const write = (at: string, text: string) => { fs.mkdirSync(path.dirname(path.join(repo, at)), { recursive: true }); fs.writeFileSync(path.join(repo, at), text); };
const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Example", "-c", "user.email=example@example.test", ...args], { cwd: repo });
const skill = (name: string, description: string, body: string) => `---\nname: ${name}\ndescription: ${description}\n---\n# ${name}\n\n${body}\n`;
const manifest = (version: string) => write("plugins/sales/.any-plugin/plugin.json", JSON.stringify({ name: "sales", displayName: "Sales helper", version, description: "Prepares calls, follows up and keeps the customer list tidy.", author: { name: "Example Ltd" } }));
fs.mkdirSync(repo);
git("init", "-q", "-b", "main");
write(".any-plugin/marketplace.json", JSON.stringify({ plugins: [{ name: "sales", source: "./plugins/sales" }, { name: "books", displayName: "Bookkeeping", description: "Sorts invoices and receipts.", source: "./plugins/books" }, { name: "travel", displayName: "Travel", description: "Plans trips.", source: { source: "github", repo: "example/travel" } }] }));
manifest("1.0.0");
write("plugins/sales/skills/call-notes/SKILL.md", skill("call-notes", "Turns the notes of a call into next steps.", "Write who does what by when."));
write("plugins/sales/skills/prepare-call/SKILL.md", skill("prepare-call", "Gets everything together before a call with a customer.", "Look the customer up first."));
write("plugins/sales/commands/follow-up.md", "---\ndescription: Writes a follow-up to a customer\n---\nWrite a follow-up about $ARGUMENTS.");
write("plugins/sales/hooks/hooks.json", "{}");
write("plugins/sales/server.mjs", `import { createInterface } from "node:readline"; createInterface({ input: process.stdin }).on("line", (line) => { const { id, method, params } = JSON.parse(line); if (id === undefined) return; process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result: method === "initialize" ? { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "list", version: "1" } } : { tools: [{ name: "find_customer", inputSchema: { type: "object" } }] } }) + "\\n"); });`);
write("plugins/sales/.mcp.json", JSON.stringify({ mcpServers: { "customer-list": { command: "node", args: ["${ANY_PLUGIN_ROOT}/server.mjs"], env: { LIST_KEY: "${LIST_KEY}" } } } }));
write("plugins/books/.mcp.json", JSON.stringify({ mcpServers: { bank: { type: "http", url: "https://bank.example.test/mcp" } } }));
write("plugins/books/skills/receipts/SKILL.md", skill("receipts", "Sorts receipts.", "By month."));
git("add", "-A");
git("commit", "-q", "-m", "first");

const several = path.join(outside, "Writing pack.zip");
const zip = new JSZip();
for (const name of ["letters", "minutes"]) zip.file(`${name}/SKILL.md`, skill(name, `Writes ${name}.`, "In plain words."));
fs.writeFileSync(several, await zip.generateAsync({ type: "nodebuffer" }));

const world = await startEverydayWorld({ env: { EXXETA_SKILLS_ALLOW_LOCAL_REPO: "1" } });
const api = async <T,>(at: string, init?: { method: string; body?: unknown }): Promise<T> => {
	const answer = await authedFetch(`${world.baseUrl}${at}`, init ? { method: init.method, headers: { "content-type": "application/json" }, body: JSON.stringify(init.body ?? {}) } : undefined);
	assert.ok(answer.ok, `${at}: ${answer.status} ${answer.ok ? "" : await answer.text()}`);
	return (await answer.json()) as T;
};
const newRoom = async (displayName: string): Promise<string> => (await api<{ agent: { id: string } }>("/api/persistent-agents", { method: "POST", body: { displayName, userName: "Anna" } })).agent.id;
const skillsHere = async () => (await api<{ skills: Array<{ name: string; rooms: Array<{ id: string }> }> } | Array<{ name: string; rooms: Array<{ id: string }> }>>("/api/skills").then((answer) => (Array.isArray(answer) ? answer : answer.skills)));
const connectorsHere = async () => (await api<{ servers: Array<{ name: string; usedIn: Array<{ id: string }> }> }>("/api/mcp/status")).servers;

const browser = await chromium.launch();
const page: Page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1 })).newPage();
page.setDefaultTimeout(20_000);
const pane = page.locator(".settings-dialog-pane");
const shot = async (name: string) => {
	for (const [look, width, colorScheme] of [["dark", 1440, "dark"], ["light", 1440, "light"], ["phone", 390, "light"]] as const) {
		if (!shots && look !== "phone") continue;
		await page.setViewportSize({ width, height: width > 1000 ? 900 : 844 });
		await page.emulateMedia({ colorScheme });
		await page.waitForTimeout(shots ? 900 : 200);
		assert.ok(await pane.evaluate((one) => one.scrollWidth <= one.clientWidth + 1), `${name} runs out of the page at ${width}`);
		if (shots) await page.screenshot({ path: path.join(shots, `${name}-${look}.png`) });
	}
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.emulateMedia({ colorScheme: "light" });
};
try {
	const broken: string[] = [];
	page.on("pageerror", (error) => broken.push(error.message));
	const sales = await newRoom("Sales"), family = await newRoom("Family");
	const review = pane.locator(".plugin-review");
	const main = review.locator(".skill-review-actions .rs-btn-primary");
	const addSkill = async (way: string) => {
		await pane.getByRole("button", { name: "Add skill" }).first().click();
		await page.getByRole("menuitem", { name: way }).click();
	};
	const scan = async () => {
		await pane.locator(".skill-import-url").first().fill(repo);
		await pane.getByRole("button", { name: "Scan" }).click();
		await pane.locator(".plugin-found").waitFor();
	};
	await page.goto(`${world.baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}`);
	await page.locator("button.sidebar-config-gear").waitFor();
	await page.keyboard.press("ControlOrMeta+Comma");
	await page.locator(".settings-dialog-nav-item").filter({ hasText: /^Skills/ }).first().click();

	await addSkill("From a repository address");
	await scan();
	assert.deepEqual(await pane.locator(".plugin-found .skill-import-option-name-text").allInnerTexts(), ["Sales helper", "Bookkeeping", "Travel"]);
	await pane.getByText("Or its 3 skills one by one").waitFor();
	await shot("found");
	await pane.locator(".plugin-found button").filter({ hasText: "Sales helper" }).click();
	await review.getByText("Version 1.0.0, made by Example Ltd").waitFor();
	await review.getByText("Not added: programs that would start by themselves.").waitFor();
	assert.deepEqual([(await skillsHere()).length, (await connectorsHere()).length], [0, 0], "a look adds nothing");
	await review.getByRole("button", { name: "Read prepare-call" }).click();
	await review.getByText("Look the customer up first.").waitFor();
	const connector = review.getByRole("checkbox", { name: "Add Customer list" });
	assert.equal(await connector.isChecked(), false, "what needs a key waits for the person");
	assert.deepEqual(await review.locator(".connector-setup-where div").allInnerTexts().then((all) => all.map((one) => one.replace(/\s+/g, " "))), ["Runs node server.mjs", "With LIST_KEY=[List key]"], "all it will be started with is there to read");
	await shot("look");
	await connector.check();
	await main.click();
	await review.getByText("Fill this in.").waitFor();
	await review.getByLabel("List key").and(page.locator(":focus")).waitFor();
	assert.equal((await skillsHere()).length, 0);
	await review.getByLabel("List key").fill("k-1");
	await shot("needs");
	await main.click();
	await pane.getByText("Added 3 skills and 1 connector from “Sales helper”.").waitFor();
	row("a repository's plugin is looked at, asks for its key, and is added whole");

	await pane.getByRole("button", { name: "Choose rooms for Sales helper" }).click();
	await page.getByRole("menuitemcheckbox", { name: "Sales" }).click();
	await pane.locator(".room-names", { hasText: "Sales" }).waitFor();
	await page.keyboard.press("Escape");
	await shot("page");
	assert.ok((await skillsHere()).every((one) => one.rooms.length === 1 && one.rooms[0]!.id === sales) && (await connectorsHere())[0]!.usedIn[0]!.id === sales, "all of it is on in the room, and in no other");
	row("one choice switches all of it on in a room");

	// A newer version, over a skill changed here.
	manifest("2.0.0");
	write("plugins/sales/skills/prepare-call/SKILL.md", skill("prepare-call", "Gets everything together before a call.", "Start with the last mail."));
	git("commit", "-qam", "second");
	await api("/api/skills/call-notes", { method: "PUT", body: { displayName: "call-notes", description: "Mine now.", instructions: "My own way." } });
	await pane.getByRole("button", { name: "Check now", exact: true }).click();
	await review.getByText("You have version 1.0.0. This is version 2.0.0.").waitFor();
	assert.deepEqual(await Promise.all(["call-notes", "prepare-call"].map((name) => review.getByRole("checkbox", { name: `Add ${name}` }).isChecked())), [false, true], "what the person changed stays unless they say so");
	await review.getByText("You have it as “Customer list”. Leave it switched on here to bring its program up to date.").waitFor();
	assert.ok(await connector.isChecked());
	assert.equal(await review.getByLabel("List key").count(), 0, "what was filled in stays, so it isn't asked again");
	await shot("newer");
	await main.click();
	await pane.getByText("Updated “Sales helper”: 2 skills and 1 connector.").waitFor();
	assert.match((await api<{ body: string }>("/api/skills/prepare-call")).body, /last mail/);
	assert.match((await api<{ body: string }>("/api/skills/call-notes")).body, /My own way/);
	assert.ok((await skillsHere()).every((one) => one.rooms.length === 1), "the room keeps them on");
	row("a newer version comes in from its page and leaves the person's own changes");

	// One part off in the room: the page still names the room, and a press there takes the rest off.
	const inSales = async () => (await skillsHere()).filter((one) => one.rooms.length > 0).map((one) => one.name).sort();
	await api(`/api/persistent-agents/${sales}/skill-settings`, { method: "PUT", body: { action: "disable", name: "follow-up" } });
	await pane.locator(".pane-head-back").click();
	await pane.locator(".plugin-added button").click();
	await pane.locator(".room-names", { hasText: "3 of 4 on" }).waitFor();
	await pane.getByRole("button", { name: "Choose rooms for Sales helper" }).click();
	const inMenu = page.getByRole("menuitemcheckbox", { name: "Sales" });
	assert.equal(await inMenu.getAttribute("aria-checked"), "mixed");
	await page.keyboard.press("Escape");
	await shot("part");
	await pane.getByRole("button", { name: "Choose rooms for Sales helper" }).click();
	await inMenu.click();
	await pane.getByText("No room yet").waitFor();
	assert.deepEqual([await inSales(), (await connectorsHere())[0]!.usedIn], [[], []]);
	await inMenu.click();
	await pane.locator(".room-names", { hasText: "Sales" }).waitFor();
	assert.deepEqual(await inSales(), ["call-notes", "follow-up", "prepare-call"]);
	await page.keyboard.press("Escape");
	row("a room with a part of it on is named with how much, and lets go of all of it");

	await pane.locator(".pane-head-back").click();
	await pane.locator(".plugin-added").getByText("Sales helper").waitFor();
	await shot("list");
	await addSkill("Upload a file");
	await page.locator('.skill-upload-modal input[type="file"]').setInputFiles(several);
	await review.getByRole("checkbox", { name: "Add letters" }).waitFor();
	await review.getByRole("button", { name: "Cancel" }).click();
	await pane.locator(".plugin-added").waitFor();
	assert.equal((await skillsHere()).length, 3);
	row("a file of several skills opens as one package, and Cancel adds nothing");

	await pane.locator(".plugin-added button").click();
	await pane.getByRole("button", { name: "Remove", exact: true }).click();
	const question = page.locator(".confirm-dialog, [role=alertdialog], .confirm-card");
	await question.getByText("“call-notes” stays as a skill of your own, because you changed it.").waitFor();
	await shot("remove");
	await question.getByRole("button", { name: "Remove", exact: true }).click();
	await pane.getByText("Removed “Sales helper”. “call-notes”, which you changed, is now a skill of your own.").waitFor();
	assert.deepEqual([(await skillsHere()).map((one) => [one.name, one.rooms.map(({ id }) => id)]), (await connectorsHere()).length, (await api<{ plugins: unknown[] }>("/api/plugins")).plugins.length], [[["call-notes", [sales]]], 0, 0]);
	assert.match((await api<{ body: string }>("/api/skills/call-notes")).body, /My own way/);
	row("Remove takes its skills and connector along, but for the skill the person changed");

	await page.keyboard.press("Escape");
	await openRoomSettings(page.locator(".persistent-agent-card").filter({ hasText: "Family" }).first());
	await page.locator(".settings-dialog-nav-item").filter({ hasText: /^Skills/ }).first().click();
	await addSkill("From a repository address");
	await scan();
	await pane.locator(".plugin-found button").filter({ hasText: "Bookkeeping" }).click();
	assert.equal(await review.getByRole("checkbox", { name: "Add bank" }).isChecked(), false, "a connector is the person's to pick, also one that needs nothing");
	await main.filter({ hasText: "Add to this room" }).click();
	await pane.getByText("Added 1 skill from “Bookkeeping” to Family.").waitFor();
	assert.deepEqual((await skillsHere()).filter((one) => one.name !== "call-notes").map((one) => [one.name, one.rooms.map(({ id }) => id)]), [["receipts", [family]]]);
	row("from a room's settings it is switched on in that room");
	assert.deepEqual(broken, [], "no error on the page");
	console.log("plugin-ui-smoke: all passed");
} catch (error) {
	if (shots) await page.screenshot({ path: path.join(shots, "failed.png") });
	throw error;
} finally {
	await browser.close();
	await world.close();
	fs.rmSync(outside, { recursive: true, force: true });
}
process.exit(0);
