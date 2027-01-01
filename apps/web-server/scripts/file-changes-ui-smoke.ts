// All files an answer or a job changed, told together on the page. A real server, a scripted model, Chromium.
//
// U1  one line under the answer says what was done to how many files; a press opens the list beside the chat, with what changed in each
// U2  Undo of one, of all, and Redo; the line says so, also after the page was opened anew
// U3  a file changed again since is left, asks where it stands, and goes back only after that yes
// U4  a file opens from the list and goes back to it; Escape closes it
// U5  one changed file and up to two new ones keep their cards, with no line
// U6  a long job's changes have the same line over its report, and the same list
// U7  a whole folder that went is one line and comes back; what couldn't come back is asked about before
// U8  so do those of a scheduled task, which ran while nobody was there; its answer stays though the page read the conversation before it
// U9  on another device the names unfold under the line, with nothing to undo and nothing asked of the computer
// U10 a file that one command renamed and the next one changed has the line and its way back, though it is one file alone
// U11 so has one that was changed, deleted and written anew, whose card says that it is new
// U12 and one over 10 MB that a command changed, of which no version is kept
// U13 one that was changed before the person pressed Stop is named by its step, as no card stands there
// U14 a file the room deletes while it is open beside the chat says so and has no Edit until it is back
//
// SMOKE_SHOTS=<folder> keeps pictures, on a computer and a phone, light and dark.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type Page } from "playwright";
import { fromMore } from "./smoke-message-menu.js";
import type { GatewayCall } from "./smoke-model-gateway.js";
import { longJobsModel } from "./long-jobs-model.js";
import { openAppHome } from "./smoke-open-app.js";
import { authedFetch, keptPort, smokeHomeEnv, SMOKE_SERVER_AUTH_ENV, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("file changes ui smoke skipped (Chromium not installed)");
	process.exit(0);
}
const waitUntil = waitEvery(50, 20_000);
const ok = (what: string) => console.log(`  ok   ${what}`);
const shots = process.env.SMOKE_SHOTS;
if (shots) fs.mkdirSync(shots, { recursive: true });

const tempHome = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-file-changes-ui-")));
const appDir = path.join(tempHome, ".exxperts", "app"), agentsRoot = path.join(appDir, "personalized-agents"), agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });

const folder = path.join(tempHome, "Lisbon");
const at = (name: string) => path.join(folder, ...name.split("/"));
const words = (name: string) => fs.readFileSync(at(name), "utf8");
for (const [name, content] of Object.entries({
	"Itinerary.md": "# Lisbon, 14 to 17 May\n\n## Thursday\n\nArrive 11:40, train to Cais do Sodré\nLunch at the market\nTile museum at 15:00\n\n## Friday\n\nTram 28 to Graça\nLunch in Alfama\nFado in the evening\n",
	"Budget.csv": "What,Euro\nFlights,412\nHotel,540\nMuseums,48\nMeals,260\n",
	"Packing list.txt": "Passports\nAdapter\nRain jackets\n",
	"Offers/Hotel offer old.txt": "Hotel do Rio\n3 nights, 610 euro\nBreakfast not included\n",
	"harbour.png": Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0xff]), Buffer.alloc(80_000, 7)]),
})) {
	fs.mkdirSync(path.dirname(at(name)), { recursive: true });
	fs.writeFileSync(at(name), content);
}

const command = (doing: string, ...lines: string[]): GatewayCall => ({ name: "bash", arguments: { doing, command: lines.join(" && ") } });
const edit = (file: string, oldText: string, newText: string): GatewayCall => ({ name: "edit", arguments: { path: file, edits: [{ oldText, newText }] } });
const write = (file: string, content: string): GatewayCall => ({ name: "write", arguments: { path: file, content } });
const TALK: Record<string, { calls: GatewayCall[]; words: string }> = {
	"The museum moved us to 16:30": {
		calls: [
			edit("Itinerary.md", "Tile museum at 15:00", "Tile museum at 16:30"),
			edit("Itinerary.md", "Lunch in Alfama", "Lunch in Alfama for four"),
			edit("Budget.csv", "Hotel,540", "Hotel,498"),
			write("Addresses.md", "# Addresses\n\nHotel do Rio, Rua Augusta 100\nTile museum, Rua da Madre de Deus 4\n"),
			command("Tidying the folder", "mkdir -p Photos", "mv harbour.png Photos/", "rm -r Offers"),
		],
		words: "The museum is at 16:30 now and lunch on Friday is for four. I put the new hotel price into the budget, wrote down both addresses, moved the photo into its own folder and threw the old offer away.",
	},
	"Add a hat": { calls: [edit("Packing list.txt", "Rain jackets", "Rain jackets\nA hat")], words: "It's on the list." },
	"Look after the money": { calls: [edit("Budget.csv", "Flights,412", "Flights,430"), edit("Packing list.txt", "Passports", "Passports, checked")], words: "The flights went up by 18 euro." },
	"Make some room": { calls: [command("Deleting the old photos", "rm -r 'Old photos'", "rm ../Taxes.pdf")], words: "The old photos and the tax letter are gone." },
	"A clearer name": { calls: [command("Giving it a clearer name", "mv Addresses.md Where.md"), command("Adding the airport", "echo Airport >> Where.md")], words: "It has a clearer name, and the airport is in it." },
	"Start the list anew": { calls: [command("Clearing the list", "echo gone > 'Packing list.txt'"), command("Taking it away", "rm 'Packing list.txt'"), command("Starting anew", "echo Swimsuit > 'Packing list.txt'")], words: "The list starts anew." },
	"One more reading": { calls: [command("Adding a reading", "echo last,1 >> Readings.txt")], words: "The reading is in the file." },
	"Cheaper meals": { calls: [edit("Budget.csv", "Meals,", "Meals, by the river,")], words: "" },
	"Drop the first note": { calls: [command("Deleting the note", "rm One.md")], words: "The first note is away." },
	"I need it after all": { calls: [write("One.md", "one again\n")], words: "The first note is back." },
	"Two notes": { calls: [write("One.md", "one\n"), write("Two.md", "two\n")], words: "Both are there." },
};
const played = ({ calls, words: said }: { calls: GatewayCall[]; words: string }, results: string[]) => (results.length < calls.length ? { calls: [calls[results.length]!] } : { words: said });
const model = longJobsModel({
	"Bring the lists together": ({ results }) => played({ calls: [write("Everything.md", "# All\n\nPassports\n"), edit("Packing list.txt", "Adapter", "Two adapters"), edit("Budget.csv", "Museums,48", "Museums,60")], words: "Everything is in one now." }, results),
	chat: ({ told, results }) => { const part = Object.entries(TALK).find(([start]) => told.includes(start))?.[1]; if (part && !part.words && results.length > 0) return new Promise(() => {}); return part ? played(part, results) : { words: "Fine." }; },
});
await new Promise<void>((resolve) => model.server.listen(0, "127.0.0.1", resolve));
model.writeSettings(agentDir, appDir);
const agents = await import("../src/persistent-agents.js");
const roomId = String(agents.createPersistentAgentFromScaffoldInput({ displayName: "Lisbon trip", userName: "Alex", preferredUserAddress: "Alex" }).agent.agentId);

const port = await keptPort(), baseUrl = `http://127.0.0.1:${port}`, output: string[] = [];
const server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH ?? "" }) });
for (const stream of [server.stdout, server.stderr]) stream.on("data", (chunk) => output.push(String(chunk)));
await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 60_000);
const send = (method: string, route: string, body: unknown) => authedFetch(`${baseUrl}/api/persistent-agents/${roomId}/${route}`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const browser = await chromium.launch();
const WIDE = { width: 1280, height: 860 }, PHONE = { width: 390, height: 844 };

try {
	assert.equal((await send("PUT", "workspace-default", { root: folder, workspaceAccessMode: "localFiles", bashEnabled: true })).status, 200);
	const open = async (viewport = WIDE, remote?: "full" | "read"): Promise<Page> => {
		const page = await (await browser.newContext({ viewport, locale: "en-GB", deviceScaleFactor: shots ? 2 : 1 })).newPage();
		page.on("pageerror", (error) => output.push(`page error: ${error.message}`));
		if (remote) await page.route("**/api/remote/client-context", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ remote: true, capability: remote, sharedServer: false }) }));
		await openAppHome(page, baseUrl);
		await page.goto(`${baseUrl}/#/room/${roomId}`);
		if (remote !== "read") await page.locator(".composer-box textarea").first().waitFor();
		return page;
	};
	const page = await open();
	const shot = async (name: string) => {
		if (!shots) return;
		for (const [size, viewport] of [["desktop", WIDE], ["phone", PHONE]] as const) {
			await page.setViewportSize(viewport);
			for (const colorScheme of ["light", "dark"] as const) {
				await page.emulateMedia({ colorScheme });
				await page.waitForTimeout(500);
				assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} on a ${size} is wider than the screen`);
				await page.screenshot({ path: path.join(shots, `${name}-${size}-${colorScheme}.png`) });
			}
		}
		await page.emulateMedia({ colorScheme: "light" });
		await page.setViewportSize(WIDE);
	};
	const say = async (text: string, answer: string) => {
		// The app may put a link into a file behind each sentence, so an answer isn't found by all its words at once.
		const lastSentence = answer.split(/(?<=\.) /).at(-1)!;
		if (text) {
			await page.locator(".composer-box textarea").first().fill(text);
			await page.keyboard.press("Enter");
		}
		await waitUntil(async () => {
			// A question's yes takes no press in its first moments.
			const yes = page.locator('.ask-panel [data-awake="1"]').first();
			if (await yes.isVisible()) await yes.click();
			return await page.getByRole("main").getByText(lastSentence).isVisible().catch(() => false) && (await page.locator(".stop-btn").count()) === 0;
		}, `“${text}” is answered`, 40_000);
	};
	const started = Object.fromEntries(["Itinerary.md", "Budget.csv", "Offers/Hotel offer old.txt"].map((name) => [name, words(name)]));

	const first = "The museum moved us to 16:30, and four of us have lunch on Friday. The hotel is 498 now. Tidy the folder too.";
	await say(first, TALK["The museum moved us to 16:30"]!.words);
	const line = page.locator(".changes-line-open"), list = page.locator(".changes-panel");
	await waitUntil(async () => (await line.innerText()) === "Changed 2 files, made 1, moved 1 and deleted 1", "the line says what was done");
	assert.deepEqual(await page.locator(".made-file-name").allInnerTexts(), ["Addresses.md"], "a card for the new file alone");
	await shot("1-line");
	await line.click();
	const file = (name: string) => list.getByRole("region", { name, exact: true });
	await file("Itinerary.md").getByText("2 lines changed").waitFor();
	const names = () => list.locator(".ch-title").allInnerTexts();
	assert.deepEqual(await names(), ["Itinerary.md", "Budget.csv", "Addresses.md", "harbour.png", "Hotel offer old.txt"]);
	assert.deepEqual(await file("Itinerary.md").locator(".fv-line.is-changed").first().evaluate((el) => [el.querySelector("del")!.textContent, el.querySelector("ins")!.textContent]), ["15:00", "16:30"]);
	assert.equal(await file("harbour.png").locator(".ch-what").innerText(), "Moved from the room's folder");
	await file("Hotel offer old.txt").scrollIntoViewIfNeeded();
	await file("Hotel offer old.txt").getByText("Breakfast not included").waitFor();
	await list.locator(".ch-body").evaluate((el) => { el.scrollTop = 0; });
	await shot("2-list");
	ok("U1 one line under the answer, and all changes beside the chat");

	await file("Hotel offer old.txt").getByRole("button", { name: "Undo Hotel offer old.txt" }).click();
	await file("Hotel offer old.txt").getByText(/^Undone/).waitFor();
	assert.equal(words("Offers/Hotel offer old.txt"), started["Offers/Hotel offer old.txt"]);
	assert.equal(words("Itinerary.md").includes("16:30"), true, "the others stay");
	await waitUntil(async () => (await line.innerText()).endsWith(", 1 undone"), "the line says one is undone");
	await list.getByRole("button", { name: "Undo all", exact: true }).click();
	await list.getByRole("button", { name: "Redo all", exact: true }).waitFor();
	assert.deepEqual([words("Itinerary.md"), words("Budget.csv"), fs.existsSync(at("Addresses.md")), fs.existsSync(at("harbour.png")), fs.existsSync(at("Photos"))], [started["Itinerary.md"], started["Budget.csv"], false, true, false]);
	await waitUntil(async () => (await line.innerText()).endsWith(", all undone"), "the line says all is undone");
	await shot("3-undone");
	await list.getByRole("button", { name: "Redo all", exact: true }).click();
	await list.getByRole("button", { name: "Undo all", exact: true }).waitFor();
	assert.deepEqual([words("Itinerary.md").includes("16:30"), fs.existsSync(at("Photos/harbour.png")), fs.existsSync(at("Offers"))], [true, true, false]);
	await file("Hotel offer old.txt").getByRole("button", { name: /^Undo/ }).click();
	await file("Hotel offer old.txt").getByText(/^Undone/).waitFor();
	await page.reload();
	await waitUntil(async () => (await line.innerText().catch(() => "")).endsWith(", 1 undone"), "opened anew the line still says so");
	ok("U2 undo and redo, one or all, and the line says so");

	fs.writeFileSync(at("Itinerary.md"), words("Itinerary.md").replace("16:30", "17:00"));
	fs.writeFileSync(at("Budget.csv"), words("Budget.csv").replace("Meals,260", "Meals,275"));
	await line.click();
	await file("Itinerary.md").getByText("Changed again since.", { exact: true }).waitFor();
	await file("Budget.csv").getByText("Changed again since. Undo keeps that.").waitFor();
	await list.getByRole("button", { name: "Undo all", exact: true }).click();
	const question = file("Itinerary.md").getByRole("group", { name: "Undo Itinerary.md anyway?" });
	await question.waitFor();
	await list.getByText("One file is left as it is and asks you below.").waitFor();
	assert.deepEqual([words("Itinerary.md").includes("17:00"), words("Budget.csv")], [true, "What,Euro\nFlights,412\nHotel,540\nMuseums,48\nMeals,275\n"], "what somebody changed since is never lost");
	await shot("4-asks");
	await question.getByRole("button", { name: "Leave it" }).click();
	assert.ok(words("Itinerary.md").includes("17:00"));
	await file("Itinerary.md").getByRole("button", { name: "Undo Itinerary.md" }).click();
	// Changed once more under the question: the yes was for another file than the one there now.
	fs.writeFileSync(at("Itinerary.md"), words("Itinerary.md").replace("17:00", "17:30 sharp"));
	await question.getByRole("button", { name: "Undo anyway" }).click();
	await waitUntil(async () => !(await question.getByRole("button", { name: "Undo anyway" }).isDisabled().catch(() => true)), "it asks again");
	assert.ok(words("Itinerary.md").includes("17:30 sharp"));
	await question.getByRole("button", { name: "Undo anyway" }).click();
	await file("Itinerary.md").getByText(/^Undone/).waitFor();
	assert.equal(words("Itinerary.md"), started["Itinerary.md"]);
	ok("U3 what was changed since is kept or asked about");

	await list.getByRole("button", { name: "Redo all", exact: true }).click();
	await list.getByRole("button", { name: "Undo all", exact: true }).waitFor();
	await file("Itinerary.md").getByRole("button", { name: "Itinerary.md 2 lines changed" }).click();
	const viewer = page.locator(".artifact-viewer:not(.changes-panel)");
	await viewer.getByRole("button", { name: "Back to what changed" }).click();
	await file("Itinerary.md").waitFor();
	await page.keyboard.press("Escape");
	await list.waitFor({ state: "detached" });
	ok("U4 a file opens from the list and goes back to it");

	await say("Add a hat", TALK["Add a hat"]!.words);
	await say("Two notes", TALK["Two notes"]!.words);
	await page.locator(".made-file", { hasText: "Two.md" }).waitFor();
	assert.deepEqual([await line.count(), await page.locator(".made-file-name").allInnerTexts()], [1, ["Addresses.md", "Packing list.txt", "One.md", "Two.md"]]);
	ok("U5 what the cards say already has no line");

	assert.equal((await send("POST", "jobs", { name: "Bring the lists together", instructions: "Bring the lists together.", typed: true })).status, 201);
	const job = page.locator(".job-in-chat");
	await job.locator(".changes-line-open").waitFor({ timeout: 60_000 });
	assert.deepEqual([await job.locator(".changes-line-open").innerText(), await job.locator(".made-file-name").allInnerTexts()], ["Changed 2 files and made 1", ["Everything.md"]]);
	await job.scrollIntoViewIfNeeded();
	await shot("5-job");
	await job.locator(".changes-line-open").click();
	await list.getByRole("button", { name: "Undo all", exact: true }).click();
	await list.getByRole("button", { name: "Redo all", exact: true }).waitFor();
	assert.deepEqual([fs.existsSync(at("Everything.md")), words("Packing list.txt"), words("Budget.csv").includes("Museums,48")], [false, "Passports\nAdapter\nRain jackets\nA hat\n", true]);
	await page.keyboard.press("Escape");
	await list.waitFor({ state: "detached" });
	ok("U6 a job's changes are told and undone the same way");

	for (let n = 0; n < 300; n++) { fs.mkdirSync(at("Old photos"), { recursive: true }); fs.writeFileSync(at(`Old photos/IMG_${n}.jpg`), `picture ${n}`); }
	fs.writeFileSync(path.join(tempHome, "Taxes.pdf"), "mine");
	// Protected, a room's commands can't reach beyond its folder, so nothing there is asked about: turned off, as a person can. Where there is no protection it is off already.
	const { protection } = await (await authedFetch(`${baseUrl}/api/persistent-agents/${roomId}/bash-settings`)).json() as { protection?: { state: string; cause?: string } };
	if (protection && protection.cause !== "computer") assert.ok((await send("PUT", "protection", { state: "off" })).ok, "the room's protection is off");
	await page.locator(".composer-box textarea").first().fill("Make some room");
	await page.keyboard.press("Enter");
	const panel = page.locator(".ask-panel");
	await waitUntil(async () => {
		if (await panel.getByText("couldn't be brought back").isVisible().catch(() => false)) return true;
		const yes = panel.locator('[data-awake="1"]').first();
		if (await yes.isVisible()) await yes.click();
		return false;
	}, "what can't be brought back is asked about");
	assert.ok(fs.existsSync(at("Old photos/IMG_1.jpg")) && fs.existsSync(path.join(tempHome, "Taxes.pdf")), "nothing ran before the yes");
	await shot("8-asks-before-a-loss");
	await say("", TALK["Make some room"]!.words);
	await waitUntil(async () => (await line.last().innerText()) === "Deleted Old photos with 300 files", "a whole folder is one line");
	await line.last().click();
	await file("Old photos").getByText("300 files deleted").waitFor();
	await shot("9-folder");
	assert.equal(await file("Old photos").getByRole("button", { name: "Undo Old photos" }).count(), 1);
	assert.equal(await page.locator(".changes-line").last().getByRole("button").count(), 1, "the line is its own button, the way back is in the list");
	await file("Old photos").getByRole("button", { name: "Undo Old photos" }).click();
	await file("Old photos").getByText(/^Undone/).waitFor();
	assert.equal(fs.readdirSync(at("Old photos")).length, 300);
	await waitUntil(async () => (await line.last().innerText()) === "Deleted Old photos with 300 files, undone", "the line knows that it is back");
	await page.keyboard.press("Escape");
	await list.waitFor({ state: "detached" });
	ok("U7 a folder that went comes back whole, and what couldn't is asked about first");

	// The room does its tasks once nobody has it open.
	await page.goto(`${baseUrl}/#/scheduled`);
	const { runtime } = await (await authedFetch(`${baseUrl}/api/persistent-agents/${roomId}/status`)).json() as { runtime: { activeThreadId: string } };
	const conversation = `${baseUrl}/api/persistent-agents/${roomId}/threads/${runtime.activeThreadId}`;
	const before = await (await authedFetch(conversation)).text();
	const task = await send("POST", "schedules", { name: "Money", type: "once", schedule: new Date(Date.now() + 86_400_000).toISOString(), prompt: "Look after the money.", enabled: true });
	assert.equal(task.status, 201, await task.clone().text());
	const { job: money } = await task.json() as { job: { id: string } };
	assert.ok((await send("POST", `schedules/${money.id}/run`, {})).ok);
	await waitUntil(() => words("Packing list.txt").startsWith("Passports, checked"), "the task has run", 60_000);
	await waitUntil(async () => (await (await authedFetch(conversation)).text()).includes(TALK["Look after the money"]!.words), "the task's answer is written");
	// Opened in the moment the task ends: the page has read the conversation as it was before.
	let readBefore = 0;
	const early = (address: URL) => address.href === conversation;
	await page.route(early, (route) => {
		if (route.request().method() !== "GET" || readBefore > 0) return route.continue();
		readBefore++;
		return route.fulfill({ contentType: "application/json", body: before });
	});
	await page.goto(`${baseUrl}/#/room/${roomId}`);
	await page.getByRole("main").getByText(TALK["Look after the money"]!.words).waitFor();
	assert.equal(readBefore, 1, "the page read the older conversation");
	await page.unroute(early);
	assert.ok((await (await authedFetch(conversation)).text()).includes(TALK["Look after the money"]!.words), "the page's save keeps the task's answer");
	await waitUntil(async () => (await line.last().innerText()) === "Changed 2 files", "a task's answer has the line too");
	await line.last().click();
	await list.getByRole("button", { name: "Undo all", exact: true }).click();
	await list.getByRole("button", { name: "Redo all", exact: true }).waitFor();
	assert.deepEqual([words("Budget.csv").includes("Flights,412"), words("Packing list.txt").startsWith("Passports\n")], [true, true]);
	ok("U8 so are a scheduled task's");

	// One file alone, so its card might seem to say it all: but a card has no way back to the old name.
	const earlier = words("Addresses.md");
	await say("A clearer name", TALK["A clearer name"]!.words);
	await waitUntil(async () => (await line.last().innerText()) === "Moved Where.md", "a file that got another name and was changed has the line");
	await line.last().click();
	await list.getByRole("button", { name: "Undo Where.md" }).click();
	await waitUntil(async () => !fs.existsSync(at("Where.md")) && fs.existsSync(at("Addresses.md")) && words("Addresses.md") === earlier, "the old name and the old words are back");
	ok("U10 a file renamed by one command and changed by the next can go back");
	const firstList = words("Packing list.txt");
	await say("Start the list anew", TALK["Start the list anew"]!.words);
	await waitUntil(async () => (await line.last().innerText()) === "Changed Packing list.txt", "a file deleted and written anew has the line");
	await line.last().click();
	await list.getByRole("button", { name: "Undo Packing list.txt" }).click();
	await waitUntil(async () => fs.existsSync(at("Packing list.txt")) && words("Packing list.txt") === firstList, "the list as it was first is back");
	ok("U11 so can one that was changed, deleted and written anew");
	const readings = "first,1\n".repeat(1_400_000);
	fs.writeFileSync(at("Readings.txt"), readings);
	await say("One more reading", TALK["One more reading"]!.words);
	await waitUntil(async () => (await line.last().innerText()) === "Changed Readings.txt", "a changed file without versions has the line");
	await line.last().click();
	await list.getByRole("button", { name: "Undo Readings.txt" }).click();
	await waitUntil(async () => words("Readings.txt") === readings, "the large file as it was is back");
	await fromMore(page.locator(".bubble-row.with-marks:not(.user)").last(), "What it did");
	assert.equal(await page.locator(".steps-beside[data-open] .wk-rows > .wk-row").count(), 1, "the step waits in the answer's menu");
	ok("U12 so can one over 10 MB, of which no version is kept");

	const phone = await open(PHONE, "full"), asked: string[] = [];
	phone.on("request", (request) => { if (request.url().includes("/folder/")) asked.push(request.url()); });
	const there = phone.locator(".message-row, .bubble-row, .transcript-turn").locator(".changes-line").first();
	await there.locator(".changes-line-open").click();
	assert.deepEqual(await there.locator("li").allInnerTexts().then((all) => all.map((text) => text.split("\n")[0]).sort()), ["Addresses.md", "Budget.csv", "Hotel offer old.txt", "Itinerary.md", "harbour.png"]);
	await there.getByText("See what changed in them, or undo it, at the computer.").waitFor();
	assert.deepEqual([asked, await phone.getByRole("button", { name: /Undo/ }).count()], [[], 0]);
	if (shots) await phone.screenshot({ path: path.join(shots, "6-another-device.png") });
	const looks = await open(PHONE, "read");
	const seen = looks.locator(".changes-line").first();
	await seen.locator(".changes-line-open").click();
	await seen.getByText("Itinerary.md").waitFor();
	assert.equal(await looks.getByRole("button", { name: /Undo/ }).count(), 0);
	if (shots) await looks.screenshot({ path: path.join(shots, "7-view-only-phone.png") });
	ok("U9 another device sees the names, and nothing to undo, also one that may only look");
	await page.keyboard.press("Escape");
	await list.waitFor({ state: "detached" });
	await page.locator(".made-file", { hasText: "One.md" }).first().click();
	const edits = viewer.getByRole("button", { name: "Edit", exact: true }), wentAway = viewer.getByText("Moved or deleted since", { exact: true });
	await edits.waitFor();
	await say("Drop the first note", TALK["Drop the first note"]!.words);
	await wentAway.waitFor();
	assert.deepEqual([await edits.count(), await viewer.getByText("one", { exact: true }).isVisible()], [0, true]);
	await shot("10-deleted-while-open");
	await say("I need it after all", TALK["I need it after all"]!.words);
	await edits.waitFor();
	assert.equal(await wentAway.count(), 0);
	ok("U14 a file the room deleted while it is open says so, and is for writing again once it is back");
	await page.locator(".composer-box textarea").first().fill("Cheaper meals");
	await page.keyboard.press("Enter");
	await waitUntil(async () => words("Budget.csv").includes("by the river"), "the file is changed");
	await page.locator(".stop-btn").first().click();
	const named = () => page.locator(".messages .transcript-turn").last().getByText(/^(Changed|Edited) Budget\.csv$/).waitFor();
	await named();
	await page.reload();
	await named();
	ok("U13 a file changed before Stop is named, also once the page was opened anew");
	assert.deepEqual(output.filter((each) => each.startsWith("page error")), []);
	console.log("file-changes-ui smoke: ok");
} catch (error) {
	await browser.contexts()[0]?.pages()[0]?.screenshot({ path: path.join(shots ?? os.tmpdir(), "file-changes-failed.png") }).catch(() => {});
	console.error(output.join("").split("\n").filter((each) => !each.includes("incoming request") && !each.includes("request completed")).join("\n").slice(-2000));
	console.error(error);
	process.exitCode = 1;
} finally {
	await browser.close();
	await stopSmokeServer(server);
	model.server.closeAllConnections();
	model.server.close();
	fs.rmSync(tempHome, { recursive: true, force: true });
}
process.exit(process.exitCode ?? 0);
