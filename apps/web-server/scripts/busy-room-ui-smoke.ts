// A room with much in it, in a real page against a real server; no model is asked.
//
// B1  a file goes to another room by the menu of its row: it leaves this room, keeps its bytes, and takes another name where that room has one of its own; Undo brings it back and takes it out of there
// B2  kept here too, it is a copy in both rooms, and Undo takes only the copy
// B3  where the other room can't take it, the file stays and a line says so
// B6  words written in a file and not saved yet go with it to the other room, wait there for its Edit, and come back with Undo
// B7  a file asked to have a name that is taken, and whose first free one is its own, keeps it, and a line says so
// B4  a long table's column names stay at the chat's top edge while its rows pass, and none shows above them; a table wider than the chat still scrolls sideways
// B5  in a low window the room one writes in keeps its place in the list, and stays in sight
import assert from "node:assert/strict";
import { type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type Browser } from "playwright";
import { closeBrowser } from "./smoke-close-context.js";
import { openAppHome, openRoomPanel } from "./smoke-open-app.js";
import { freePort, SMOKE_AUTH_HEADERS, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("busy room UI smoke skipped (Chromium not installed)");
	process.exit(0);
}

const port = await freePort();
const base = `http://127.0.0.1:${port}`;
const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-busy-room-"));
const agentsRoot = path.join(tempHome, "rooms"), agentDir = path.join(tempHome, ".exxperts", "agent");
process.env.EXXPERTS_CODING_AGENT_DIR = agentDir;
process.env.HOME = process.env.USERPROFILE = tempHome;
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = agentsRoot;
const ok = (row: string, what: string) => console.log(`  ok  ${row}: ${what}`);
const until = waitEvery(50, 15_000);

async function ask(method: string, target: string, body?: unknown): Promise<any> {
	const res = await fetch(`${base}${target}`, { method, headers: { ...SMOKE_AUTH_HEADERS, ...(body ? { "content-type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
	assert.ok(res.ok, `${method} ${target}: ${res.status}`);
	return res.json();
}

let server: ChildProcessWithoutNullStreams | undefined;
let browser: Browser | undefined;
try {
	const write = (file: string, value: unknown) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };
	write(path.join(agentDir, "models.json"), { providers: { fake: { name: "Fake", baseUrl: "http://127.0.0.1:9", api: "anthropic-messages", apiKey: "synthetic", models: [{ id: "fake", name: "Fake", input: ["text"], contextWindow: 200_000, maxTokens: 1_000 }] } } });
	write(path.join(tempHome, ".exxperts", "app", "custom-ai-profiles.json"), { version: 1, profiles: [{ id: "custom-fake", providerId: "fake", label: "Fake", roomModels: ["fake"], learnModel: "fake", reviewMemoryModel: "fake" }] });
	write(path.join(tempHome, ".exxperts", "app", "persistent-agent-ai-profile.json"), { profileId: "custom-fake" });
	server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv });
	await waitEvery(150)(() => fetch(`${base}/healthz`).then((r) => r.ok).catch(() => false), "the server has started", 60_000);

	const threads = await import("../src/persistent-agent-threads.js");
	const newRoom = async (displayName: string): Promise<string> => (await ask("POST", "/api/persistent-agents", { displayName, userName: "Synthetic User" })).agent.agentId;
	const kitchen = await newRoom("Kitchen"), client = await newRoom("Client");
	const model = { provider: "fake", model: "fake" };
	const chat = (room: string, thread: string, items: unknown[]) => {
		threads.writePersistentAgentThread(room, thread, { state: "standby", origin: "home", model, items } as any);
		threads.writePersistentAgentRuntimeState(room, { state: "standby", activeThreadId: thread, model } as any);
	};
	const others = [kitchen];
	for (const name of ["Garden", "Car", "Health", "Trip", "Tax", "Choir"]) others.push(await newRoom(name));
	others.forEach((room, at) => chat(room, `pi_other_${at}`, [{ kind: "user", id: "o1", text: "Hello", ts: 1 }, { kind: "assistant", id: "o2", text: "Hello.", ts: 2 }]));
	const rows = Array.from({ length: 60 }, (_, at) => `| ${at + 1} | Item ${at + 1} | ${100 + at} |`).join("\n");
	const wide = Array.from({ length: 14 }, (_, at) => `Column number ${at + 1}`);
	chat(client, "pi_client_chat", [
		{ kind: "user", id: "q0", text: "Everything about them", ts: 1 },
		{ kind: "assistant", id: "a0", text: `| ${wide.join(" | ")} |\n| ${wide.map(() => "---").join(" | ")} |\n| ${wide.map((_, at) => `value-${at}-long`).join(" | ")} |`, ts: 2 },
		{ kind: "user", id: "q1", text: "The whole list", ts: 3 },
		{ kind: "assistant", id: "a1", text: `Here it is.\n\n| No | Thing | Price |\n|---|---|---:|\n${rows}\n\nThat is all.`, ts: 4 },
	]);
	const put = (room: string, filename: string, text: string) => ask("POST", `/api/persistent-agents/${room}/files`, { filename, contentBase64: Buffer.from(text).toString("base64") });
	await put(client, "Offer.md", "The client's offer");
	await put(client, "Photos.txt", "A list of photos");
	await put(kitchen, "Offer.md", "The kitchen's offer");
	const files = async (room: string): Promise<string[]> => (await ask("GET", `/api/persistent-agents/${room}/files`)).files.map((file: { name: string }) => file.name).sort();
	const words = async (room: string, name: string) => (await fetch(`${base}/api/persistent-agents/${room}/files/${encodeURIComponent(name)}?download=1`, { headers: SMOKE_AUTH_HEADERS })).text();
	const has = (room: string, names: string[], what: string) => until(async () => JSON.stringify(await files(room)) === JSON.stringify(names), what);

	browser = await chromium.launch();
	const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
	const errors: string[] = [];
	page.on("pageerror", (error) => errors.push(error.message));
	await openAppHome(page, base);
	await page.goto(`${base}/#/room/${client}`);
	await page.locator(".topbar").getByText("Client", { exact: true }).first().waitFor();
	await openRoomPanel(page, "Files");
	const dialog = page.getByRole("dialog", { name: "Move to another room" });
	const toast = page.locator(".room-toast");
	const move = async (name: string) => {
		await page.getByRole("button", { name: `More for ${name}` }).click();
		await page.getByRole("menuitem", { name: "Move to another room…" }).click();
		await dialog.waitFor();
	};

	await move("Offer.md");
	assert.equal(await dialog.getByRole("button", { name: "Client" }).count(), 0, "B1 the room it is in is not offered");
	assert.ok(await dialog.getByRole("button", { name: "Move", exact: true }).isDisabled(), "B1 no room is picked for the person");
	await page.keyboard.type("kit");
	await page.keyboard.press("Enter");
	await toast.getByText("“Offer” is now in Kitchen.").waitFor();
	await toast.getByText("It is called “Offer (2)” there, as that room has one of its name.").waitFor();
	await has(client, ["Photos.txt"], "B1 it left this room");
	assert.deepEqual([await words(kitchen, "Offer (2).md"), await words(kitchen, "Offer.md")], ["The client's offer", "The kitchen's offer"], "B1 it is whole there, beside the one of its name");
	await toast.getByRole("button", { name: "Undo" }).click();
	await has(client, ["Offer.md", "Photos.txt"], "B1 Undo brings it back");
	await has(kitchen, ["Offer.md"], "B1 and takes it out of there");
	ok("B1", "a file moves to another room, and Undo brings it back");

	await move("Photos.txt");
	await dialog.getByRole("button", { name: "Garden" }).click();
	await dialog.getByLabel("Keep a copy in this room").check();
	await dialog.getByRole("button", { name: "Copy", exact: true }).click();
	await toast.getByText("“Photos.txt” is also in Garden.").waitFor();
	const garden = (await ask("GET", "/api/persistent-agents")).find((room: { displayName: string }) => room.displayName === "Garden").id;
	assert.deepEqual([await files(garden), await files(client)], [["Photos.txt"], ["Offer.md", "Photos.txt"]], "B2 it is in both");
	await toast.getByRole("button", { name: "Undo" }).click();
	await has(garden, [], "B2 Undo takes the copy");
	assert.deepEqual(await files(client), ["Offer.md", "Photos.txt"], "B2 and leaves the file");
	ok("B2", "a copy, and its Undo");

	await put(client, "Photos (2).txt", "Another list");
	await page.getByRole("button", { name: "More for Photos (2).txt" }).click();
	await page.getByRole("menuitem", { name: "Rename", exact: true }).click();
	const field = page.locator(".assets-rename-input");
	await field.fill((await field.inputValue()).replace(" (2)", ""));
	await field.press("Enter");
	await toast.getByText("That name is taken. The file is still called “Photos (2).txt”.").waitFor();
	assert.deepEqual(await files(client), ["Offer.md", "Photos (2).txt", "Photos.txt"], "B7 both are there");
	await ask("POST", `/api/persistent-agents/${client}/files/${encodeURIComponent("Photos (2).txt")}/delete`);
	await has(client, ["Offer.md", "Photos.txt"], "B7 it goes again");
	ok("B7", "a name that is taken changes nothing, and it's said");

	// Kept in the browser and in no file: Back leaves them there, as a window that closes does.
	const inEditor = page.locator(".file-edit"), openFile = async (name: string) => page.locator(".attachments-browser").getByText(name, { exact: true }).click();
	const enter = async (room: string, name: string) => {
		await page.goto(`${base}/#/room/${room}`);
		await page.locator(".topbar").getByText(name, { exact: true }).first().waitFor();
		await openRoomPanel(page, "Files");
	};
	const car = others[2]!;
	await put(client, "Tides.txt", "A list of tides");
	await openFile("Tides.txt");
	await page.getByRole("button", { name: "Edit", exact: true }).click();
	await inEditor.getByText("A list of tides").click();
	await page.keyboard.press("End");
	await page.keyboard.type(" from May");
	await until(() => page.evaluate(() => Object.values(localStorage).some((kept) => String(kept).includes("tides from May"))), "B6 the browser keeps them");
	await page.goto("about:blank");
	await enter(client, "Client");
	await move("Tides.txt");
	await dialog.getByRole("button", { name: "Car" }).click();
	await dialog.getByRole("button", { name: "Move", exact: true }).click();
	await toast.getByText("“Tides.txt” is now in Car.").waitFor();
	await toast.getByRole("button", { name: "Undo" }).click();
	await has(client, ["Offer.md", "Photos.txt", "Tides.txt"], "B6 Undo brings the file back");
	const waits = async (what: string) => {
		await openFile("Tides.txt");
		await page.getByText("Not saved yet. Press Edit.").first().waitFor({ timeout: 5_000 }).catch(() => assert.fail(what));
	};
	await waits("B6 and its words");
	await page.getByRole("button", { name: "Back to Files" }).click();
	await move("Tides.txt");
	await dialog.getByRole("button", { name: "Car" }).click();
	await dialog.getByRole("button", { name: "Move", exact: true }).click();
	await toast.getByText("“Tides.txt” is now in Car.").waitFor();
	assert.equal(await words(car, "Tides.txt"), "A list of tides", "B6 what nobody saved isn't in the file");
	await enter(car, "Car");
	await waits("B6 they wait in the other room");
	await page.getByRole("button", { name: "Edit", exact: true }).click();
	await inEditor.getByText("A list of tides from May").waitFor();
	await page.getByRole("button", { name: "Save", exact: true }).click();
	await until(async () => await words(car, "Tides.txt") === "A list of tides from May", "B6 and are saved there");
	ok("B6", "words that aren't saved yet go along");
	await enter(client, "Client");

	await page.route(`**/api/persistent-agents/${kitchen}/files`, (route) => (route.request().method() === "POST" ? route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "The file could not be saved to this room's Files." }) }) : route.continue()));
	await move("Photos.txt");
	await dialog.getByRole("button", { name: "Kitchen" }).click();
	await dialog.getByRole("button", { name: "Move", exact: true }).click();
	await toast.getByText("could not be saved").waitFor();
	assert.deepEqual(await files(client), ["Offer.md", "Photos.txt"], "B3 the file is still here");
	await page.unrouteAll({ behavior: "ignoreErrors" });
	ok("B3", "a move that fails takes nothing away");

	const both = "“Photos.txt” is in Garden now, and still here too.", standing = (room: string) => path.join(agentsRoot, room, "files", "Photos.txt");
	const toGarden = async (button: "Move" | "Copy") => {
		await move("Photos.txt");
		await dialog.getByRole("button", { name: "Garden" }).click();
		if (button === "Copy") await dialog.getByLabel("Keep a copy in this room").check();
		await dialog.getByRole("button", { name: button, exact: true }).click();
	};
	for (const [button, said] of [["Copy", "“Photos.txt” is also in Garden."], ["Move", "“Photos.txt” is now in Garden."]] as const) {
		await toGarden(button);
		await toast.getByText(said).waitFor();
		fs.writeFileSync(standing(garden), "Written in the garden since");
		await toast.getByRole("button", { name: "Undo" }).click();
		await has(client, ["Offer.md", "Photos.txt"], "B4 Undo brings it back");
		await page.getByText(both).waitFor();
		assert.equal(await words(garden, "Photos.txt"), "Written in the garden since", `B4 what was written there since stays (${button})`);
		fs.rmSync(standing(garden));
	}
	await page.route(`**/api/persistent-agents/${garden}/files`, (route) => {
		if (route.request().method() === "POST") fs.writeFileSync(standing(client), "Saved while it was on its way");
		return route.continue();
	});
	// The line from before says the same, so the answer to the delete is waited for.
	const kept = page.waitForResponse((answer) => answer.url().endsWith("/Photos.txt/delete") && answer.status() === 409);
	await toGarden("Move");
	await kept;
	await page.getByText(both).waitFor();
	assert.deepEqual([await words(garden, "Photos.txt"), await words(client, "Photos.txt")], ["A list of photos", "Saved while it was on its way"], "B4 a save on the way stays here");
	await page.unrouteAll({ behavior: "ignoreErrors" });
	ok("B4", "a file changed since it was copied stays, by Undo and by the move itself");

	const table = page.locator('.messages [data-item="a1"] table');
	await table.locator("tbody tr").nth(30).evaluate((row) => { row.closest(".messages")!.dispatchEvent(new WheelEvent("wheel", { deltaY: -1 })); row.scrollIntoView({ block: "center" }); });
	await page.waitForTimeout(300);
	const seen = await table.evaluate((table: HTMLTableElement) => {
		// The room's name floats over the chat, so what a person sees of the chat starts under it. More room than the bound between the two and a row shows over the names.
		const top = document.querySelector(".topbar > .left")!.getBoundingClientRect().bottom, head = table.tHead!.rows[0]!.cells[1]!.getBoundingClientRect();
		const [inHead, under] = [head.top + 10, head.bottom + 12].map((y) => document.elementFromPoint(head.left + 20, y)?.closest("th, td"));
		return { below: Math.round(head.top - top), head: inHead?.textContent, firstRow: under?.tagName };
	});
	assert.ok(seen.below >= 0 && seen.below <= 24, `B4 the names stay at the top of what shows of the chat (${seen.below} px under the room's name)`);
	assert.deepEqual([seen.head, seen.firstRow], ["Thing", "TD"], "B4 over the rows that pass");
	const sideways = await page.locator('.messages [data-item="a0"] .md-table-scroll').evaluate((box) => [getComputedStyle(box).overflowX, box.scrollWidth > box.clientWidth]);
	assert.deepEqual(sideways, ["auto", true], "B4 a wide table scrolls by itself");
	ok("B4", "column names stay in sight");

	await page.setViewportSize({ width: 1280, height: 420 });
	const last = page.locator(".rooms-sidebar [data-room]").last();
	const lastId = (await last.getAttribute("data-room"))!;
	await page.goto(`${base}/#/room/${lastId}`);
	await page.waitForFunction((id) => location.hash.includes(id) && document.querySelector(`.rooms-sidebar [data-room="${id}"] [aria-current]`), lastId);
	const list = page.locator(".rooms-sidebar-scroll");
	assert.ok(await list.evaluate((list) => list.scrollTop > 0), "B5 the room is far down in the list");
	const box = page.locator(".workbench:not(.room-frame) .composer textarea").first();
	await box.click();
	await box.fill("One more thing");
	// Before the room has its connection, Enter leaves the words in the box.
	await page.locator(".workbench:not(.room-frame) .send-btn:enabled").first().waitFor();
	await page.keyboard.press("Enter");
	await page.locator(".bubble-row.user", { hasText: "One more thing" }).first().waitFor();
	await page.waitForTimeout(600);
	assert.equal(await page.locator(".rooms-sidebar [data-room]").last().getAttribute("data-room"), lastId, "B5 written in, the room keeps its place");
	assert.ok(await page.locator(`.rooms-sidebar [data-room="${lastId}"]`).evaluate((row) => { const at = row.getBoundingClientRect(), view = row.closest(".rooms-sidebar-scroll")!.getBoundingClientRect(); return at.top >= view.top && at.bottom <= view.bottom; }), "B5 and the list shows it there");
	ok("B5", "the room one writes in stays in sight in a low window");
	assert.deepEqual(errors, [], "no page errors");
	console.log("busy room UI smoke passed");
} finally {
	if (browser) await closeBrowser(browser);
	if (server) await stopSmokeServer(server);
	fs.rmSync(tempHome, { recursive: true, force: true });
}
