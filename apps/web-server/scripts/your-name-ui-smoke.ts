// Settings, General, Your name, against the real server. With none saved it opens on the name the first room was made
// with, though later rooms were made for somebody else and this browser holds their name. A saved one
// reaches every room's next message and the next room made, and no question asks for it again. And what fails: a name
// that is none, a save the server refuses, and a name that can't be read. A room an earlier version made with the
// account's name, surname first, says it turned round; a name typed that way stands.
// Serves apps/web-ui/dist, so build that first. Offline: no model is called.
import { type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { openAppHome, openSettingsFromSidebar } from "./smoke-open-app.js";
import { authedFetch, freePort, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

const waitUntil = waitEvery(150);
function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("your name smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-your-name-"));
const tempHome = path.join(tempRoot, "home");
const agentsRoot = path.join(tempHome, ".exxperts", "app", "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
process.env.HOME = tempHome;
process.env.USERPROFILE = tempHome;
// The app's state follows these before HOME: left set, the smoke would write into the profile they name.
delete process.env.EXXPERTS_DATA_DIR;
delete process.env.EXXPERTS_STATE_HOME;
process.env.EXXPERTS_CODING_AGENT_DIR = agentDir;
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = agentsRoot;
process.env.EXXPERTS_TEST_ACCOUNT_NAME = "Rossi, Anna";

let server: ChildProcessWithoutNullStreams | undefined;
const output: string[] = [];
try {
	const agents = await import("../src/persistent-agents.js");
	const { nameInRooms } = await import("../src/your-name.js");
	const newRoom = (displayName: string, userName: string): string => agents.createPersistentAgentFromScaffoldInput({ displayName, userName }).agent.agentId;
	const rooms = [newRoom("Odd Room", "Synthetic Person")];
	// A later moment, so which room is the first is plain.
	const later = () => new Promise((resolve) => setTimeout(resolve, 20));
	const told = (room: string): string => agents.buildPersistentAgentCurrentIdentitySection(room);
	assert(rooms.every((room) => !told(room).includes("The person you work with")), "with no name chosen, no message says more than before");

	server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXPERTS_TEST_ACCOUNT_NAME: "Rossi, Anna", EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv });
	server.stdout.on("data", (chunk) => output.push(String(chunk)));
	server.stderr.on("data", (chunk) => output.push(String(chunk)));
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 60_000);
	/** A room as an earlier version left it: its name and address as they were offered, whatever is made of them now. */
	const olderRoom = async (displayName: string, user: { displayName: string; preferredAddress: string }): Promise<{ id: string; file: string; was: string }> => {
		await later();
		const id = newRoom(displayName, "Somebody Else"), file = path.join(agentsRoot, id, "agent.json");
		fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, "utf8")), user }, null, 2));
		rooms.push(id);
		return { id, file, was: fs.readFileSync(file, "utf8") };
	};
	const nameAsked = async () => (await (await authedFetch(`${baseUrl}/api/your-name`)).json()) as { yourName: { name: string; calledBy: string } | null; inRooms: string | null };
	const typed = await olderRoom("Typed Room", { displayName: "Bianchi, Marco", preferredAddress: "Bianchi," });
	assert(told(typed.id).includes("The person you work with is **Bianchi, Marco**; call them **Marco**."), `a surname-first name that isn't the account's stands, and no one is called by a surname with its comma: ${told(typed.id)}`);
	const chosen = await olderRoom("Chosen Room", { displayName: "Bianchi, Marco", preferredAddress: "Chief" });
	assert(!told(chosen.id).includes("The person you work with"), "an address someone chose stands");
	const turned = await olderRoom("Turned Room", { displayName: "Rossi, Anna", preferredAddress: "Rossi," });
	assert(told(turned.id).includes("The person you work with is **Anna Rossi**; call them **Anna**."), `the account's own name is turned round: ${told(turned.id)}`);
	const inRooms = (...ids: string[]): string => JSON.stringify(nameInRooms(ids));
	assert(inRooms(turned.id) === JSON.stringify({ name: "Anna Rossi", calledBy: "Anna" }), `a person with that room is called by it turned round: ${inRooms(turned.id)}`);
	assert([typed, chosen, turned].every(({ file, was }) => fs.readFileSync(file, "utf8") === was), "no room's own record is rewritten");
	// The browser that made the older room still holds the name, and sends it for the next one.
	await later();
	const next = JSON.parse(fs.readFileSync(path.join(agentsRoot, newRoom("Next Room", "Rossi, Anna"), "agent.json"), "utf8")).user;
	assert(JSON.stringify(next) === JSON.stringify({ displayName: "Anna Rossi", preferredAddress: "Anna" }), `the next room is made with it turned round: ${JSON.stringify(next)}`);
	console.log("  ok  the account's name, surname first, is said turned round in rooms from before, and a typed name stands");
	await later();
	const other = newRoom("Second Room", "Somebody Else");
	rooms.push(other);
	const mine = JSON.stringify({ name: "Synthetic Person", calledBy: "Synthetic" });
	assert(JSON.stringify(await nameAsked()) === JSON.stringify({ yourName: null, inRooms: "Synthetic Person" }), `no name is chosen yet, and a room made for somebody else doesn't change what the next room is made with: ${JSON.stringify(await nameAsked())}`);
	assert(((await (await authedFetch(`${baseUrl}/api/account-name`)).json()) as { name: string }).name === "Synthetic Person", "nor what the next room is offered");
	const card = path.join(agentsRoot, other, "agent.json"), asMade = fs.readFileSync(card, "utf8");
	fs.writeFileSync(card, JSON.stringify({ ...JSON.parse(asMade), createdAt: 1, archivedAt: Date.now() }, null, 2));
	assert(inRooms(other, rooms[0]!) === mine && inRooms(rooms[0]!, other) === mine, "an archived room names nobody beside one in use, even an older one");
	assert(inRooms(other) === JSON.stringify({ name: "Somebody Else", calledBy: "Somebody" }), "where every room is archived, one still says it");
	fs.writeFileSync(card, asMade);
	console.log("  ok  a later room for somebody else changes nothing, and an archived one is asked last");

	const put = (name: unknown) => authedFetch(`${baseUrl}/api/your-name`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ name }) });
	for (const none of ["", "  ", "12", "**bold**", "a\u0000b", "<!-- x", "x".repeat(61), 7, undefined]) assert((await put(none)).status === 400, `not a name: ${JSON.stringify(none)}`);
	const nameFile = path.join(tempHome, ".exxperts", "app", "your-name.json");
	assert(!fs.existsSync(nameFile), "a refused name writes nothing");
	console.log("  ok  what is no name is refused and writes nothing");

	const browser = await chromium.launch();
	try {
		const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
		const errors: string[] = [];
		page.on("pageerror", (error) => errors.push(error.message));
		await openAppHome(page, baseUrl);
		// A browser holds the name the last room was made with.
		await page.evaluate(() => localStorage.setItem("exxperts.lastUserName", "Somebody Else"));
		await page.reload();
		const dialog = page.locator(".settings-dialog"), part = dialog.locator(".your-name");
		const open = async () => {
			await openSettingsFromSidebar(page);
			await dialog.locator(".settings-dialog-nav-item").filter({ hasText: "General" }).click();
		};
		const close = async () => { await dialog.getByRole("button", { name: "Close", exact: true }).click(); await dialog.waitFor({ state: "detached" }); };
		await open();
		await part.getByText("So rooms know what to call you.").waitFor({ timeout: 10_000 });
		assert(await part.getByText("Synthetic Person").count() === 0, "Settings takes no name from a room");
		console.log("  ok  it starts empty");

		const change = part.getByRole("button", { name: /^(Add|Change) your name$/ }), field = part.getByRole("textbox", { name: "Your name" }), save = part.getByRole("button", { name: "Save", exact: true });
		await change.click();
		await field.fill("#1 *");
		await save.click();
		await part.getByRole("alert").getByText("Use letters, without signs such as * or #.").waitFor({ timeout: 10_000 });
		// The server fails: what was typed stays, and the line names no path.
		await page.route("**/api/your-name", (route) => route.request().method() === "PUT" ? route.fulfill({ status: 500, json: { error: "Your name wasn't saved. Try again." } }) : route.continue());
		await field.fill("Robin Fielding");
		await save.click();
		await part.getByRole("alert").getByText("Your name wasn't saved. Try again.").waitFor({ timeout: 10_000 });
		assert(await field.inputValue() === "Robin Fielding" && !fs.existsSync(nameFile), "a failed save keeps what was typed and claims nothing");
		await page.unroute("**/api/your-name");
		await field.press("Escape");
		assert(await dialog.count() === 1 && await part.getByText("So rooms know what to call you.").count() === 1, "Escape leaves the field, not Settings, and it is still empty");
		console.log("  ok  a refused or failed save says why, keeps the words, and Escape changes nothing");

		await change.click();
		await field.fill("Robin  Fielding");
		await field.press("Enter");
		await part.getByText("Robin Fielding", { exact: true }).waitFor({ timeout: 10_000 });
		await part.getByText("Every room calls you Robin from its next answer. Notes about you change with it.").waitFor();
		await waitUntil(() => change.evaluate((button) => document.activeElement === button), "the focus is back on the button");
		for (const room of rooms) assert(told(room).includes("The person you work with is **Robin Fielding**; call them **Robin**."), `each room is told, whatever name it was made with: ${told(room)}`);
		await close();
		console.log("  ok  a saved name reaches every room's next message");

		// Another browser knows no name of its own: the account's suggestion is the chosen one.
		assert(((await (await authedFetch(`${baseUrl}/api/account-name`)).json()) as { name: string }).name === "Robin Fielding", "another browser is offered the chosen name");
		await page.evaluate(() => { location.hash = "#/rooms"; });
		await page.getByRole("button", { name: /New room/ }).first().click();
		const make = page.getByRole("dialog");
		await make.waitFor({ timeout: 10_000 });
		assert(await make.locator('input[autocomplete="name"]').count() === 0, "a new room doesn't ask for the name again");
		await make.locator("input, textarea").first().fill("Plan the garden");
		await make.getByRole("button", { name: /^Create/ }).click();
		const madeWith = () => fs.readdirSync(agentsRoot).filter((id) => !rooms.includes(id) && !id.startsWith(".")).map((id) => { try { return JSON.parse(fs.readFileSync(path.join(agentsRoot, id, "agent.json"), "utf8")).user?.displayName; } catch { return undefined; } });
		await waitUntil(() => madeWith().includes("Robin Fielding"), `the new room is made with the chosen name: ${madeWith()}`);
		console.log("  ok  the next room is made with it, and doesn't ask");

		await page.route("**/api/your-name", (route) => route.abort());
		await page.evaluate(() => { location.hash = "#/rooms"; });
		await open();
		await part.getByText("It couldn't be read.").waitFor({ timeout: 10_000 });
		await page.unroute("**/api/your-name");
		await part.getByRole("button", { name: "Try again" }).click();
		await part.getByText("Robin Fielding", { exact: true }).waitFor({ timeout: 10_000 });
		await page.setViewportSize({ width: 390, height: 844 });
		await change.click();
		assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "the form scrolls sideways on a phone");
		console.log("  ok  a name that can't be read says so and is read again");
		// A file someone broke by hand: the rooms fall back to the name they were made with.
		fs.writeFileSync(nameFile, "{");
		assert(!told(rooms[0]!).includes("The person you work with"), "a broken file adds nothing to a message");
		assert(errors.length === 0, `the page threw: ${errors.join("; ")}`);
	} finally {
		await browser.close();
	}
	console.log("your name smoke: ok");
} catch (error) {
	console.error(output.join("").slice(-4_000));
	throw error;
} finally {
	if (server) await stopSmokeServer(server);
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
process.exit(0);
