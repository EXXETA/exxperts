// The folders of a room as a person meets them: the menu under the message box has all it can use, the tick is where it
// works, beside each stands what it may do there, and one press moves the tick with no question. Files shows the folder
// with the tick from the first picture on, also changed while it is out of sight, and what the room made before its first
// folder as Room folder. How many more it can use stands beside its name from the press on. The ⋯ of a folder ends its use, with Undo. A room from 0.17.1 keeps each folder and its right,
// one that is gone stands there grey, and a press during an answer counts once the answer is over. Asked for in the chat,
// it is the same. And deleting the room says in its number that the kept files go.
//
// ROOM_FOLDER_SHOTS=<folder> keeps pictures, light and dark.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type Page, type Request } from "playwright";

import { modelGateway } from "./smoke-model-gateway.js";
import { openAppHome, openRoomEnd, openRoomPanel } from "./smoke-open-app.js";
import { authedFetch, keptPort, smokeHomeEnv, SMOKE_SERVER_AUTH_ENV, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { roomReady, waitEvery, watchRoomReady } from "./smoke-wait.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("room folder chosen ui smoke skipped (Chromium not installed)");
	process.exit(0);
}
const waitUntil = waitEvery(100);
const row = (text: string) => console.log(`✓ ${text}`);
const shots = process.env.ROOM_FOLDER_SHOTS;

delete process.env.EXXPERTS_OWN_FOLDERS;
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-folder-chosen-ui-")));
const appDir = path.join(home, ".exxperts", "app"), agentDir = path.join(home, ".exxperts", "agent");
for (const dir of [appDir, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
const port = await keptPort(), baseUrl = `http://127.0.0.1:${port}`;
const gateway = modelGateway();
await new Promise<void>((resolve) => gateway.server.listen(0, "127.0.0.1", resolve));
gateway.writeSettings(agentDir, appDir);
// The computer's folder window, where a press in the chat opens it: the person picks what is noted here. This home is not the login's, so no folder the room names is offered before that.
const bin = path.join(home, "bin");
fs.mkdirSync(bin);
fs.writeFileSync(path.join(bin, "zenity"), `#!/bin/sh\ncat "${bin}/pick"\n`, { mode: 0o755 }); // portability-ok: only Linux runs this, see the folder window below
const output: string[] = [];
const server = startSmokeServer({ env: smokeHomeEnv(home, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, DISPLAY: ":0", PATH: `${bin}${path.delimiter}${process.env.PATH}` }) as NodeJS.ProcessEnv });
for (const from of [server.stdout, server.stderr]) from.on("data", (chunk) => output.push(String(chunk)));

const folder = (name: string, files: Record<string, string> = {}) => {
	const at = path.join(home, "Documents", name);
	fs.mkdirSync(at, { recursive: true });
	for (const [file, words] of Object.entries(files)) fs.writeFileSync(path.join(at, file), words);
	return at;
};
const invoices = folder("Invoices", { "Printer paper.md": "18.90\n", "Train to Basel.md": "64.00\n" }), taxes = folder("Taxes 2026", { "Notes.md": "n\n" });
const person = await chromium.launch();
try {
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 90_000);
	const newRoom = async (displayName: string): Promise<string> => {
		const answer = await authedFetch(`${baseUrl}/api/persistent-agents`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ displayName, userName: "Robin", preferredUserAddress: "Robin" }) });
		return (await answer.json() as { agent: { id: string } }).agent.id;
	};
	const roomId = await newRoom("Costs"), elsewhere = await newRoom("Plans"), own = path.join(home, ".exxperts rooms", "Costs");
	assert.deepEqual(fs.readdirSync(home).filter((name) => !name.startsWith(".") && name !== "AppData").sort(), ["Documents", "bin"], "a folder nobody asked for stands among the person's");
	const page: Page = await (await person.newContext({ viewport: { width: 1360, height: 850 }, deviceScaleFactor: shots ? 2 : 1, colorScheme: "light" })).newPage();
	await watchRoomReady(page);
	const shot = async (name: string) => {
		if (!shots) return;
		fs.mkdirSync(shots, { recursive: true });
		for (const scheme of ["light", "dark"] as const) {
			await page.emulateMedia({ colorScheme: scheme });
			await page.waitForTimeout(350);
			await page.screenshot({ path: path.join(shots, `${name}-${scheme}.png`) });
		}
		await page.emulateMedia({ colorScheme: "light" });
	};
	let picks = "";
	await page.route((url) => url.pathname === "/api/system/choose-folder", (route) => route.fulfill({ json: { cancelled: false, path: picks } }));
	await openAppHome(page, baseUrl);
	const open = async (id = roomId) => {
		await page.goto(`${baseUrl}/#/room/${id}`);
		await page.reload();
		await page.locator("textarea").first().waitFor({ timeout: 30_000 });
		await roomReady(page);
		if (await page.locator(".attachments-panel").count() === 0) await openRoomPanel(page, "Files");
	};
	const files = page.locator(".attachments-panel"), top = files.locator(".ff-room"), under = page.locator(".works-in:visible"), dialog = page.getByRole("alertdialog").or(page.getByRole("dialog")).last(), toast = page.locator(".toast, .composer-toast, [class*=toast]").first();
	const heads = async () => (await files.locator(".att-section-title").allInnerTexts()).map((each) => each.replace(/\s+/g, " ").trim());
	const list = async () => { if (await under.getByRole("menu").count() === 0) await under.getByRole("button").first().click(); await under.getByRole("menuitem", { name: /^Choose a/ }).waitFor(); };
	const choose = async (place: string) => {
		picks = place;
		await list();
		await under.getByRole("menuitem", { name: /^Choose a/ }).click();
	};
	const folderRow = (name: string) => under.getByRole("menuitemradio", { name: new RegExp(`^${name}(,|$)`) });
	/** Each folder with what stands beside it and what a press on it does, ✓ where the tick is. */
	const rows = async () => { await list(); return under.getByRole("menuitemradio").evaluateAll((all) => all.map((each) => `${each.getAttribute("aria-label") ?? each.textContent}${each.getAttribute("aria-checked") === "true" ? " ✓" : ""}`)); };
	const work = async (name: string) => { await list(); await folderRow(name).click(); };
	const more = async (name: string, item: string) => { await list(); await folderRow(name).hover(); await under.getByRole("button", { name: `More for ${name}` }).click(); await under.getByRole("menuitem", { name: item }).click(); };
	const works = (name: string) => waitUntil(async () => ((await heads()).find((each) => each !== "From the chat") ?? "").startsWith(name) && (await under.getByRole("button").first().innerText()).startsWith(name), `Files and the name under the box say ${name}`, 10_000);

	// ── Without a folder ──
	await open();
	await top.getByText("Room folder", { exact: true }).waitFor({ timeout: 15_000 });
	assert.ok(await files.evaluate((list) => list.querySelector(".place-sign")!.getBoundingClientRect().top - list.querySelector(".ff-head")!.getBoundingClientRect().bottom) >= 8, "the sign of an empty Room folder stands clear of its heading");
	await shot("1-nothing-yet");
	for (const [name, words] of [["Costs November.md", "# Costs\n"], ["Hotel.md", "182.50\n"]]) fs.writeFileSync(path.join(own, name), words);
	await open();
	await files.getByText("Hotel").first().waitFor({ timeout: 15_000 });
	await under.getByRole("button", { name: "Works in Room folder" }).click();
	assert.deepEqual([await rows(), (await under.getByRole("menuitem").allInnerTexts()).at(-1)], [["Room folder ✓"], "Choose a folder…"]);
	await shot("2-room-folder");
	await page.keyboard.press("Escape");
	row("a new room works in its Room folder with nothing to set up, and nothing appears among the person's folders");

	// ── The first folder ──
	await choose(invoices);
	await works("Invoices");
	assert.equal(await page.getByRole("alertdialog").count(), 0, "it asks something");
	await files.getByText("Train to Basel").first().waitFor({ timeout: 10_000 });
	assert.deepEqual(await rows(), ["Invoices, Read and change ✓", "Room folder, Only read, Work here"]);
	await shot("3-first-folder");
	await page.keyboard.press("Escape");
	assert.equal((await files.locator(".ff-folder").innerText()).trim(), "Room folder");
	await files.locator(".ff-folder").click();
	await files.getByText("Hotel").first().waitFor({ timeout: 10_000 });
	await files.locator(".ff-back").click();
	assert.deepEqual(fs.readdirSync(own).sort(), ["Costs November.md", "Hotel.md"]);
	row("the first folder is there after one choice, and what was made before stays in sight as Room folder");

	// ── Another folder ──
	const write = (name: string) => ({ name: "write", arguments: { path: name, content: `${name}\n` } });
	const say = async (words: string, legs: typeof gateway.legs) => {
		gateway.legs = legs;
		await page.locator("textarea").first().fill(words);
		await page.keyboard.press("Enter");
	};
	const answered = () => waitUntil(async () => gateway.legs.length === 0 && await page.locator(".stop-btn").count() === 0, "the room has answered", 20_000);
	await choose(taxes);
	await works("Taxes 2026");
	const order = (await rows()).map((each) => each.replace(/,.*/, ""));
	assert.deepEqual([await folderRow("Invoices").getAttribute("aria-label"), await folderRow("Taxes 2026").getAttribute("aria-label")], ["Invoices, Only read, Work here", "Taxes 2026, Read and change"]);
	await folderRow("Invoices").hover();
	assert.deepEqual([await folderRow("Invoices").getByText("Work here").isVisible(), await folderRow("Invoices").getByText("Only read").isVisible()], [true, false], "pointed at, a row says what a press does");
	await shot("4-a-second-one");
	await work("Invoices");
	await works("Invoices");
	assert.deepEqual((await rows()).map((each) => each.replace(/,.*/, "")), order, "the rows changed places");
	assert.deepEqual([await folderRow("Invoices").getAttribute("aria-checked"), await folderRow("Taxes 2026").getAttribute("aria-label")], ["true", "Taxes 2026, Only read, Work here"]);
	await page.keyboard.press("Escape");
	const button = under.getByRole("button").first();
	assert.deepEqual([(await button.innerText()).replace(/\s+/g, " "), await button.getAttribute("title")], ["Invoices +1", "Can also use Taxes 2026"]);
	await work("Room folder");
	await works("Room folder");
	assert.equal(await page.getByRole("alertdialog").count(), 0, "Room folder asks something");
	await work("Invoices");
	await works("Invoices");
	const counts = await page.evaluateHandle(() => {
		const seen: (string | null)[] = [];
		new MutationObserver(() => { seen.push(document.querySelector(".works-in:not(.room-may) small")?.textContent ?? null); }).observe(document.body, { subtree: true, childList: true, characterData: true });
		return seen;
	});
	for (const name of ["Taxes 2026", "Invoices"]) {
		await work(name);
		await works(name);
	}
	await list();
	assert.deepEqual([...new Set(await counts.jsonValue())], ["+1"], "the number beside the folder's name jumps");
	await page.keyboard.press("Escape");
	row("one press each way moves the tick, Files follows, no row changes its place, and nothing is asked");

	await openAppHome(page, baseUrl);
	let opens = () => {};
	const held = new Promise<void>((resolve) => { opens = resolve; });
	await page.route((url) => url.pathname.startsWith(`/api/persistent-agents/${roomId}/`), async (route) => { if (route.request().method() !== "GET") await held; await route.continue(); });
	await page.evaluate((id) => { location.hash = `#/room/${id}`; }, roomId);
	const inFrame = page.locator(".room-frame .works-in:not(.room-may) button");
	await waitUntil(async () => (await inFrame.innerText()).replace(/\s+/g, " ") === "Invoices +1", "how many more folders it can use stands there while the room still opens", 10_000);
	opens();
	await open();
	row("a room that opens shows its folder and how many more it can use at once");

	await files.locator(".ff-folder", { hasText: "Room folder" }).click();
	await files.getByRole("button", { name: "Back from Room folder" }).waitFor();
	await work("Taxes 2026");
	await works("Taxes 2026");
	row("Files shows the folder just chosen, also from inside Room folder");

	const inFiles = (name: string) => files.locator(".ff-file", { hasText: name }).first();
	await work("Invoices");
	await works("Invoices");
	fs.mkdirSync(path.join(invoices, "May"));
	fs.writeFileSync(path.join(invoices, "May", "Tent.md"), "t\n");
	await work("Taxes 2026");
	await works("Taxes 2026");
	fs.writeFileSync(path.join(invoices, "While away.md"), "w\n");
	await work("Invoices");
	await works("Invoices");
	await inFiles("While away").waitFor({ timeout: 10_000 });
	await files.locator(".ff-folder", { hasText: "May" }).click();
	await inFiles("Tent").waitFor();
	await work("Taxes 2026");
	await works("Taxes 2026");
	fs.writeFileSync(path.join(invoices, "May", "Chairs.md"), "c\n");
	await work("Invoices");
	await works("Invoices");
	await files.locator(".ff-folder", { hasText: "May" }).click();
	await inFiles("Chairs").waitFor({ timeout: 10_000 });
	await work("Taxes 2026");
	await works("Taxes 2026");
	fs.writeFileSync(path.join(taxes, "From another program.md"), "p\n");
	await page.evaluate(() => { window.dispatchEvent(new Event("focus")); });
	await inFiles("From another program").waitFor({ timeout: 10_000 });
	fs.unlinkSync(path.join(taxes, "From another program.md"));
	row("back in a folder, or in the window, Files shows what came into it meanwhile");

	const second = await page.context().newPage();
	await watchRoomReady(second);
	await openAppHome(second, baseUrl);
	await second.goto(page.url());
	await roomReady(second);
	if (await second.locator(".attachments-panel").count() === 0) await openRoomPanel(second, "Files");
	const secondShows = (name: string, more: string) => waitUntil(async () => {
		const button = second.locator(".works-in:visible").getByRole("button").first();
		return (await button.innerText()).startsWith(name) && await button.getAttribute("title") === `Can also use ${more}` && (await second.locator(".attachments-panel .ff-room").innerText()).includes(name);
	}, `the second window says ${name}`, 10_000);
	await secondShows("Taxes 2026", "Invoices");
	await work("Invoices");
	await works("Invoices");
	await second.evaluate(() => { window.dispatchEvent(new Event("focus")); });
	await secondShows("Invoices", "Taxes 2026");
	await second.close();
	row("a second window on the room follows as it comes to the front");

	// The window that comes to the front reads the folders again too: only once no read is on its way does the menu keep what it shows.
	let reads = 0, lastRead = Date.now();
	const ofFolders = (request: Request) => request.method() === "GET" && new URL(request.url()).pathname.endsWith("/folder");
	const begins = (request: Request) => { if (ofFolders(request)) reads += 1; }, ends = (request: Request) => { if (ofFolders(request)) { reads -= 1; lastRead = Date.now(); } };
	const asItOpens = page.waitForResponse((response) => ofFolders(response.request()));
	page.on("request", begins).on("requestfinished", ends).on("requestfailed", ends);
	await list();
	await (await asItOpens).finished();
	await waitUntil(() => reads <= 0 && Date.now() - lastRead > 1_000, "the folders are read", 10_000);
	page.off("request", begins).off("requestfinished", ends).off("requestfailed", ends);
	fs.renameSync(taxes, `${taxes} away`);
	fs.symlinkSync(folder("Private"), taxes);
	await folderRow("Taxes 2026").click();
	await under.getByText("Taxes 2026 wasn’t found").waitFor({ timeout: 10_000 });
	await works("Invoices");
	await waitUntil(async () => (await rows()).includes("Taxes 2026, Not found"), "its row says so too", 10_000);
	await page.keyboard.press("Escape");
	fs.unlinkSync(taxes);
	fs.renameSync(`${taxes} away`, taxes);
	await open();
	await works("Invoices");
	row("a folder that became a link while the menu was open is not found, and the room stays where it works");

	fs.symlinkSync(folder("Kept elsewhere", { "Far.md": "f\n" }), path.join(path.dirname(invoices), "Linked"));
	await choose(path.join(path.dirname(invoices), "Linked"));
	await inFiles("Far").waitFor({ timeout: 10_000 });
	await waitUntil(async () => (await button.innerText()).replace(/\s+/g, " ").endsWith(" +2"), "two more are counted", 10_000);
	assert.doesNotMatch(await button.innerText(), /\(/, "a folder chosen through a link stands beside itself");
	await work("Invoices");
	await works("Invoices");
	await more("Kept elsewhere", "Stop using this folder");
	await waitUntil(async () => /\+1$/.test((await button.innerText()).trim()), "it is off the list", 10_000);
	row("a folder chosen through a link is counted once");

	// ── Out of use ──
	await more("Taxes 2026", "Stop using this folder");
	await waitUntil(async () => (await button.innerText()).trim() === "Invoices", "it is off the list", 10_000);
	await page.getByRole("button", { name: "Undo" }).last().click();
	await waitUntil(async () => /\+1/.test(await button.innerText()), "and on it again", 10_000);
	await more("Taxes 2026", "Stop using this folder");
	const said = page.getByText("This room doesn't use Taxes 2026 any more.");
	await said.waitFor({ timeout: 10_000 });
	await waitUntil(async () => (await rows()).length === 2, "its row goes", 10_000);
	assert.equal(await said.count(), 0, "what was said of the last change stands over the next choice");
	await page.keyboard.press("Escape");
	row("the ⋯ of a folder ends its use, with Undo, and the line about it goes as the menu opens");

	// ── A room from 0.17.1 ──
	const finance = folder("Finance", { "Fees.md": "f\n" }), archive = folder("Archive 2025", { "Old.md": "o\n" }), stick = folder("Stick", { "Copy.md": "c\n" });
	const updated = await newRoom("Club"), allowed = path.join(appDir, "personalized-agents", updated, "runtime", "also-allowed.json");
	await authedFetch(`${baseUrl}/api/persistent-agents/${updated}/workspace-default`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ root: invoices, workspaceAccessMode: "localFiles" }) });
	fs.writeFileSync(allowed, JSON.stringify({ folders: [{ path: finance, access: "write" }, { path: archive, access: "read" }, { path: stick, access: "read" }], sites: [] }));
	fs.renameSync(stick, `${stick} away`);
	await open(updated);
	await works("Invoices");
	assert.deepEqual((await rows()).sort(), ["Archive 2025, Only read, Work and change here", "Finance, Read and change, Work here", "Invoices, Read and change ✓", "Room folder, Only read, Work here", "Stick, Not found"]);
	assert.match(await button.innerText(), /\+2/, "one that isn't there is counted");
	await shot("5-an-updated-room");
	await folderRow("Stick").click({ force: true });
	assert.equal(await under.getByRole("menu").count(), 1, "a folder that isn't there takes the tick");
	await page.keyboard.press("Escape");
	fs.renameSync(`${stick} away`, stick);
	await waitUntil(async () => (await rows()).includes("Stick, Only read, Work and change here"), "a folder that came back can be pressed again", 10_000);
	await page.keyboard.press("Escape");
	fs.renameSync(stick, `${stick} away`);
	await waitUntil(async () => (await rows()).includes("Stick, Not found"), "one that went is said as the menu opens", 10_000);
	await page.keyboard.press("Escape");
	row("a folder that went or came back is said so as the menu opens");
	await work("Archive 2025");
	await works("Archive 2025");
	await work("Finance");
	await works("Finance");
	assert.deepEqual((await rows()).sort(), ["Archive 2025, Only read, Work and change here", "Finance, Read and change ✓", "Invoices, Only read, Work here", "Room folder, Only read, Work here", "Stick, Not found"]);
	await page.keyboard.press("Escape");
	await work("Invoices");
	await works("Invoices");
	assert.equal(await (await list(), folderRow("Finance")).getAttribute("aria-label"), "Finance, Read and change, Work here", "a folder that may be changed lost that");
	await page.keyboard.press("Escape");
	await more("Finance", "Only read");
	await waitUntil(async () => (await rows()).includes("Finance, Only read, Work and change here"), "it is only read from now on", 10_000);
	await page.keyboard.press("Escape");
	await more("Stick", "Stop using this folder");
	await waitUntil(async () => !(await rows()).some((each) => each.startsWith("Stick")), "one that isn't there goes too", 10_000);
	await page.keyboard.press("Escape");
	row("a room from 0.17.1 has its folders with their rights, a press says when it lets files be changed, and one that isn't there is grey");

	// ── While it answers ──
	let goOn = () => {};
	gateway.answers = new Promise((resolve) => { goOn = resolve; });
	await say("The sum", [[]]);
	await page.locator(".stop-btn").waitFor({ timeout: 10_000 });
	await work("Archive 2025");
	await works("Archive 2025");
	assert.deepEqual([await (await list(), folderRow("Archive 2025")).getAttribute("aria-label"), await folderRow("Invoices").getAttribute("aria-label")], ["Archive 2025, After this answer", "Invoices, Read and change, Work here"]);
	await shot("6-while-it-answers");
	await page.keyboard.press("Escape");
	goOn();
	await answered();
	await waitUntil(async () => (await rows()).includes("Archive 2025, Read and change ✓"), "and works there after it", 10_000);
	assert.equal(await folderRow("Invoices").getAttribute("aria-label"), "Invoices, Only read, Work here");
	await page.keyboard.press("Escape");
	row("a press while the room answers moves the tick at once, and says that it counts after this answer");

	// ── Changed while Files is out of sight ──
	const go = async (id: string) => {
		await page.evaluate((to) => { location.hash = `#/room/${to}`; }, id);
		await page.waitForFunction((to) => location.hash.endsWith(to), id);
		await roomReady(page);
		await page.waitForTimeout(2_000);
	};
	/** The folder Files names on top in every picture of the two seconds after a press, each once. */
	const namesAfter = (press: string) => page.evaluate(async (button) => {
		const names = new Set<string>();
		document.querySelector<HTMLElement>(button)!.click();
		for (const end = performance.now() + 2_000; performance.now() < end;) {
			await new Promise((drawn) => requestAnimationFrame(drawn));
			for (const name of document.querySelectorAll(".attachments-panel .ff-room .ff-name")) names.add(name.textContent!);
		}
		return [...names];
	}, press);
	const readSlowly = (url: URL) => /\/folder$/.test(url.pathname);
	await go(elsewhere);
	await go(roomId);
	await page.route(readSlowly, async (route) => { await new Promise((late) => setTimeout(late, 300)); await route.continue(); });
	const seen: string[][] = [];
	for (const [place, name, file] of [[taxes, "Taxes 2026"], [invoices, "Invoices"], [taxes, "Taxes 2026", "Train to Basel"], [invoices, "Invoices", "Notes"]] as const) {
		await (file ? files.getByText(file, { exact: true }).first() : files.locator('[data-tab="memory"]')).click();
		if (file) await page.locator(".artifact-viewer-back").waitFor({ timeout: 10_000 });
		await choose(place);
		await under.getByRole("button", { name: new RegExp(`^Works in ${name}`) }).waitFor({ timeout: 10_000 });
		await page.waitForTimeout(1_500);
		seen.push(await namesAfter(file ? ".artifact-viewer-back" : '.attachments-panel [data-tab="files"]'));
	}
	assert.deepEqual(seen, [["Taxes 2026"], ["Invoices"], ["Taxes 2026"], ["Invoices"]], "back from Memory or from an open file, Files shows a folder the room had before");
	await page.unroute(readSlowly);
	row("a folder chosen while Memory or a file is open: Files has it from the first picture on");
	{
		const kitchen = folder("Kitchen", { "Costs.md": "c\n" }), panel = page.locator(".ask-panel"), title = "This room wants to change files in Kitchen.";
		const askChange = (at: string) => ({ name: "ask_for_folder", arguments: { access: "change", reason: "Your Kitchen folder, for the new list", folder: at } });
		const asks = async (displayName: string, at: string, file: string) => {
			await open(await newRoom(displayName));
			await choose(kitchen);
			await works("Kitchen");
			await work("Room folder");
			await works("Room folder");
			await say("Put a list in my Kitchen folder", [[askChange(at)], [write(path.join(kitchen, file))]]);
			await panel.getByText(title).waitFor({ timeout: 20_000 });
			await page.waitForTimeout(1_200);
		};
		await asks("Kitchen", "~/Documents/Kitchen", "Allowed.md");
		assert.deepEqual((await panel.getByRole("button").allInnerTexts()).map((each) => each.replace(/Esc$/, "").trim()), ["Not now", "Allow changes"]);
		await shot("6-to-change");
		await panel.getByRole("button", { name: "Allow changes" }).click();
		await waitUntil(() => fs.existsSync(path.join(kitchen, "Allowed.md")), "one yes lets it change files there", 20_000);
		await answered();
		assert.deepEqual((await rows()).sort(), ["Kitchen, Read and change, Work here", "Room folder, Read and change ✓"]);
		await page.keyboard.press("Escape");
		await asks("Kitchen 2", "~/Documents/Kitchen/Chosen.md", "Chosen.md");
		await work("Kitchen");
		await waitUntil(() => fs.existsSync(path.join(kitchen, "Chosen.md")), "the folder pressed in the menu is the yes to the question about it", 20_000);
		await answered();
		await waitUntil(async () => (await rows()).includes("Kitchen, Read and change ✓"), "and the room works there", 10_000);
		await page.keyboard.press("Escape");
		await asks("Kitchen 3", "~/Documents/Kitchen", "Taken.md");
		await more("Kitchen", "Stop using this folder");
		await waitUntil(async () => !(await rows()).some((each) => each.startsWith("Kitchen")), "the folder leaves the room", 10_000);
		await page.keyboard.press("Escape");
		await panel.getByRole("button", { name: "Allow changes" }).click();
		await panel.getByText("This room can’t use that folder.").or(panel.getByText("This room can't use that folder.")).waitFor({ timeout: 10_000 });
		await panel.getByRole("button", { name: /^Not now/ }).click();
		await answered();
		assert.equal(fs.existsSync(path.join(kitchen, "Taken.md")), false, "a folder taken from the room was changed");
		await asks("Kitchen 4", "~/Documents/Kitchen", "By hand.md");
		await list();
		await folderRow("Kitchen").hover();
		await under.getByRole("button", { name: "More for Kitchen" }).click();
		assert.equal((await under.getByRole("menu").last().getByRole("menuitem").allInnerTexts())[0], "Read and change");
		await shot("6-by-hand");
		await under.getByRole("menuitem", { name: "Read and change" }).click();
		await waitUntil(() => fs.existsSync(path.join(kitchen, "By hand.md")), "set by hand it is the yes to the question about it", 20_000);
		await answered();
		await waitUntil(async () => (await rows()).includes("Kitchen, Read and change, Work here"), "and it says so", 10_000);
		await page.keyboard.press("Escape");
		await more("Kitchen", "Only read");
		await waitUntil(async () => (await rows()).some((each) => each.startsWith("Kitchen, Only read")), "and back", 10_000);
		await page.keyboard.press("Escape");
		await work("Kitchen");
		await works("Kitchen");
		await more("Room folder", "Read and change");
		await waitUntil(async () => (await rows()).includes("Room folder, Read and change, Work here"), "the room's own folder too", 10_000);
		await page.keyboard.press("Escape");
		row("to change files in a folder it only reads the room asks for that folder, one yes or the menu gives it, by hand too, and one taken away meanwhile is not given");
	}
	// ── Asked for in the chat ──
	// The folder window has a stand-in on Linux only (bin/zenity): elsewhere the computer's own would open and wait.
	if (process.platform !== "linux") row("skip asked for in the chat: no stand-in for this computer's folder window");
	else {
		const askTo = { name: "ask_for_folder", arguments: { access: "work", reason: "The folder Trips, to work in it", folder: "~/Documents/Trips" } };
		const trips = folder("Trips", { "Lisbon.md": "l\n" }), tripsRoom = await newRoom("Holidays"), kept = path.join(home, ".exxperts rooms", "Holidays");
		const card = page.locator(".ask-panel");
		const pickInChat = async (place: string) => {
			fs.writeFileSync(path.join(bin, "pick"), `${place}\n`);
			await card.getByText("Work in this folder?").waitFor({ timeout: 20_000 });
			await page.waitForTimeout(800);
			await card.getByRole("button", { name: "Choose folder" }).click();
			await card.getByRole("button", { name: "Work here" }).waitFor({ timeout: 10_000 });
			await page.waitForTimeout(800);
		};
		await open(tripsRoom);
		await say("Work in my folder Trips", [[write("Before.md")], [askTo], [write("During.md"), write(path.join(trips, "Whole path.md"))]]);
		await card.getByText("Work in this folder?").waitFor({ timeout: 20_000 });
		await files.getByText("Before", { exact: true }).waitFor({ timeout: 5_000 });
		await pickInChat(trips);
		assert.deepEqual((await card.getByRole("button").allInnerTexts()).map((each) => each.replace(/Esc$/, "").trim()).filter((each) => /Not now|time|here/.test(each)), ["Not now", "Only this time", "Work here"]);
		await shot("6-asked-in-the-chat");
		// Files names it from the press on, while the room still answers, and what the room works with changes after.
		gateway.answers = new Promise((resolve) => { goOn = resolve; });
		await card.getByRole("button", { name: "Work here" }).click();
		await waitUntil(async () => /^Trips$/.test((await heads())[0] ?? ""), "Files names the folder while the room answers", 10_000);
		assert.deepEqual([await page.locator(".stop-btn").count(), await page.getByRole("alertdialog").count()], [1, 0]);
		await shot("6b-pressed");
		goOn();
		await answered();
		const cards = page.locator(".made-card");
		await waitUntil(async () => await cards.count() === 3 && !/No longer/.test((await cards.allInnerTexts()).join()), "what it made before is still open from the chat", 10_000);
		await shot("7-after-the-answer");
		assert.deepEqual([fs.readdirSync(kept), fs.readdirSync(trips).sort()], [["Before.md", "During.md"], ["Lisbon.md", "Whole path.md"]]);
		await say("And a list", [[write("List.md")]]);
		await waitUntil(() => fs.existsSync(path.join(trips, "List.md")), "a plain name lands in the folder from the next message on", 20_000);
		await answered();
		row("asked for in the chat: Files shows what was made while the question waits, and names the folder from the press on; the room works there once its answer is over");

		await say("Work in my folder Taxes 2026", [[{ ...askTo, arguments: { ...askTo.arguments, folder: "~/Documents/Taxes 2026" } }], [write(path.join(taxes, "Once.md"))]]);
		await pickInChat(taxes);
		await card.getByRole("button", { name: "Only this time" }).click();
		await answered();
		await waitUntil(() => fs.existsSync(path.join(taxes, "Once.md")), "it writes there in this answer", 10_000);
		fs.rmSync(path.join(taxes, "Once.md"));
		await say("One more", [[write("One more.md")]]);
		await waitUntil(() => fs.existsSync(path.join(trips, "One more.md")), "it works where it did", 20_000);
		assert.equal((await rows()).filter((each) => /Taxes/.test(each)).length, 0);
		await page.keyboard.press("Escape");
		row("only this time leaves the room where it works");

		// Two of one name.
		const older = path.join(home, "Archive", "Trips");
		fs.mkdirSync(older, { recursive: true });
		await choose(older);
		await works("Trips (Archive)");
		await list();
		assert.deepEqual((await under.getByRole("menuitemradio").allInnerTexts()).map((each) => each.replace(/\s+/g, " ").trim()).filter((each) => /^Trips/.test(each)).map((each) => /^Trips \(\w+\)/.exec(each)?.[0]).sort(), ["Trips (Archive)", "Trips (Documents)"]);
		await shot("8-two-of-one-name");
		await page.keyboard.press("Escape");
		row("two folders of one name show where they lie");
	}
	await open();

	// ── Deleting ──
	fs.mkdirSync(own, { recursive: true });
	fs.writeFileSync(path.join(own, "Left.md"), "l\n");
	// Pressed before the page knows of the person's folder, the question waits for it.
	await page.route("**/workspace-default", async (route) => { await new Promise((go) => setTimeout(go, 1_500)); await route.continue(); });
	await openRoomEnd(page);
	await page.getByRole("button", { name: /^Delete/ }).last().click();
	await dialog.getByText("Delete Costs?").waitFor({ timeout: 10_000 });
	assert.match(await dialog.innerText(), /3 files are deleted\..*The folder you linked is not touched\./s, await dialog.innerText());
	await shot("10-delete");
	await dialog.getByRole("button", { name: "Delete room" }).click();
	await waitUntil(() => !fs.existsSync(own), "the kept files go", 15_000);
	assert.deepEqual([fs.readdirSync(taxes), fs.readdirSync(invoices).length], [["Notes.md"], 4]);
	row("deleting the room takes what the app kept, says so in its number, and leaves the person's folders");
	void toast;
	console.log("room folder chosen ui smoke passed");
} catch (error) {
	console.error(output.join("").slice(-2_000));
	for (const context of person.contexts()) for (const page of context.pages()) await page.screenshot({ path: "/tmp/room-folder-chosen-ui-failed.png" }).catch(() => {});
	throw error;
} finally {
	await person.close();
	await stopSmokeServer(server);
	gateway.server.close();
	fs.rmSync(home, { recursive: true, force: true });
}
process.exit(0);
