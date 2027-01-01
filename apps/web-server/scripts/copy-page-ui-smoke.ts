// Settings, Privacy and data, Copy and move, as a person uses it on two computers (copy-section.tsx), in a real browser with a scripted AI:
// - a room is talked to, a copy is saved from the page, and the page says no more than a browser lets it know, after a start too;
// - in the desktop app it is called saved once the app says that the file is there, and not on Cancel;
// - on the other computer the page shows what is in the file before anything comes in; the room is then in the list,
//   its chat goes on, and the AI is told what was said before; its task is off until it is switched on there;
// - what belongs to all rooms and can't be written there is named, and comes in with a second try;
// - a file that is no copy is refused in words, and Cancel puts one away;
// - the page fits a phone's width.
// Serves apps/web-ui/dist, so build that first.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type Page } from "playwright";
import { Computer, holds, same } from "./copy-smoke-parts.js";
import { modelGateway } from "./smoke-model-gateway.js";
import { openAppHome, openSettingsFromSidebar } from "./smoke-open-app.js";
import { standInShell } from "./smoke-shell-stand-in.js";
import { waitForTurnSettled } from "./smoke-turn-settle.js";
import { sendFromBox, waitEvery } from "./smoke-wait.js";

const waitUntil = waitEvery(100);
const browserAt = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
if (!browserAt || !fs.existsSync(browserAt)) {
	console.log("copy page smoke skipped (Chromium not installed)");
	process.exit(0);
}

const temp = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-copy-page-"));
const old = new Computer(path.join(temp, "old")), next = new Computer(path.join(temp, "new"));
const gateway = modelGateway();
try {
	await new Promise<void>((resolve) => gateway.server.listen(0, "127.0.0.1", resolve));
	for (const computer of [old, next]) {
		gateway.writeSettings(computer.agent, computer.app);
		await computer.start({ EXXPERTS_CODING_AGENT_DIR: computer.agent });
	}
	const room = (await old.must("POST", "/api/persistent-agents", { displayName: "Garden", userName: "Synthetic User", preferredUserAddress: "Synthetic User" })).agent.id;
	await old.must("POST", `/api/persistent-agents/${room}/schedules`, { name: "Water the roses", type: "cron", schedule: "0 0 8 * * *", prompt: "Say what to water.", enabled: true });
	await old.must("PUT", "/api/settings/instructions", { text: "Answer in German." });
	await old.must("POST", "/api/saved-prompts", { name: "Report", text: "Write the report." });
	// Something else lies there under the name of the instructions, so they can't be written.
	const inTheWay = path.join(next.app, "instructions.md");
	fs.mkdirSync(inTheWay);
	fs.writeFileSync(path.join(old.rooms, room, "runtime", "folder-waits.json"), JSON.stringify({ version: 1, waits: [{ id: "one", name: "New invoice", paused: true }] }));
	const browser = await chromium.launch();
	try {
		const errors: string[] = [];
		const pageOn = async (computer: Computer, viewport = { width: 1280, height: 860 }, desktop = false): Promise<Page> => {
			const page = await (await browser.newContext({ viewport, acceptDownloads: true })).newPage();
			page.setDefaultTimeout(15_000);
			page.on("pageerror", (error) => errors.push(error.message));
			if (desktop) await standInShell(page);
			await openAppHome(page, computer.base);
			return page;
		};
		const talk = async (computer: Computer, page: Page, id: string, words: string, answer: string): Promise<void> => {
			await page.goto(`${computer.base}/#/room/${id}`);
			await page.locator(':is(button[title="Send"], .voice-talk-btn)').first().waitFor({ timeout: 30_000 });
			gateway.words.push(answer);
			await page.locator("textarea").first().fill(words);
			await sendFromBox(page);
			await waitForTurnSettled((at) => computer.call("GET", at), id, "the answer has ended");
			await page.getByRole("main").getByText(answer).first().waitFor();
		};
		const openCopy = async (page: Page): Promise<void> => {
			await openSettingsFromSidebar(page);
			await page.locator(".settings-dialog-nav-item").filter({ hasText: "Privacy and data" }).click();
			await page.locator('[data-opens="copy"]').click();
			await page.locator(".settings-copy .settings-rows").first().waitFor();
		};

		const here = await pageOn(old);
		await talk(old, here, room, "The code word is marigold.", "Noted, the code word it is.");
		await openCopy(here);
		await here.getByText(/^1 room, \d+ KB$/).waitFor();
		await here.getByText("1 task that starts when a file or a mail comes isn't in it. Make it again on the other computer.").waitFor();
		const [download] = await Promise.all([here.waitForEvent("download"), here.getByRole("button", { name: "Save", exact: true }).click()]);
		holds(/^Exxperts copy \d{4}-\d\d-\d\d\.exxperts$/.test(download.suggestedFilename()), `the file's name: ${download.suggestedFilename()}`);
		const file = path.join(temp, "copy.exxperts");
		await download.saveAs(file);
		// A browser says to nobody whether the file was kept.
		await here.getByText(/^The copy is made, \d+ KB\. See that the file is with your downloads/).waitFor();
		await old.stop();
		await old.start({ EXXPERTS_CODING_AGENT_DIR: old.agent });
		await openAppHome(here, old.base);
		await openCopy(here);
		await here.getByText(/^A copy was last made on .+, \d+ KB\.$/).waitFor();
		same(await here.getByText(/saved on|^Saved/).count(), 0, "nor does the page claim it");
		console.log("  ok  a copy is saved from the page");

		// The desktop app holds the bytes while its save window is open, and says how that ends (download-told.ts).
		const app = await pageOn(old, undefined, true), save = app.getByRole("button", { name: "Save", exact: true }), stands = app.locator(".copy-line");
		await openCopy(app);
		const ends = async (how: string, meanwhile = async () => {}): Promise<void> => {
			await Promise.all([app.waitForEvent("download").then((each) => each.path()), save.click()]);
			let now: { id: string; state: string };
			await waitUntil(async () => (now = (await old.must("GET", "/api/copy")).saving).state === "sent", "all of it is sent");
			await app.getByText("Choose where to keep it.").waitFor();
			await meanwhile();
			// Two looks of the page later it still says no more.
			await app.waitForTimeout(1_600);
			same(await stands.innerText(), "Choose where to keep it.", "while the window is open");
			await old.must("POST", `/api/copy/save/${now!.id}/ended`, { how });
		};
		await ends("cancelled");
		await app.getByText("Cancelled. Nothing was saved.").waitFor();
		await ends("interrupted");
		await app.getByText("The copy couldn't be finished.").waitFor();
		await ends("completed", async () => { await app.reload(); await openCopy(app); });
		await app.getByText(/^Saved, \d+ KB\. It is where you chose to keep it\.$/).waitFor();
		await old.stop();
		await old.start({ EXXPERTS_CODING_AGENT_DIR: old.agent });
		await openAppHome(app, old.base);
		await openCopy(app);
		await app.getByText(/^Last saved on .+, \d+ KB\.$/).waitFor();
		// What no computer would take back is named before a copy is saved, and once one is.
		const attic = (await old.must("POST", "/api/persistent-agents", { displayName: "Attic", userName: "Synthetic User", preferredUserAddress: "Synthetic User" })).agent.id;
		fs.rmSync(path.join(old.rooms, attic, "L1a.md"));
		fs.writeFileSync(path.join(old.rooms, room, "runtime", "threads", "one (conflicted copy).json"), "{}");
		// The page's count of what a copy would hold is kept for half a minute.
		await old.stop();
		await old.start({ EXXPERTS_CODING_AGENT_DIR: old.agent });
		await openAppHome(app, old.base);
		await openCopy(app);
		for (const each of ["Can't be copied: Attic.", "Not everything can be copied.", "runtime/threads/one (conflicted copy).json in Garden"]) await app.locator(".copy-points").getByText(each).waitFor();
		await ends("completed");
		await app.getByText(/^Saved, .+ Not everything is in it: see Good to know\.$/).waitFor();
		await old.stop();
		console.log("  ok  in the desktop app it is saved once the file is there, also for a page loaded anew meanwhile");

		const there = await pageOn(next);
		// A new computer has no room yet, and no sidebar: the way in is on its first page.
		await there.getByRole("button", { name: "Bring rooms from another computer" }).click();
		await there.locator(".settings-copy .settings-rows").first().waitFor();
		// With nothing to save yet, bringing one in is all the page offers.
		await there.getByText("Save a copy", { exact: true }).waitFor({ state: "detached" });
		const choose = there.locator('input[type="file"][accept*="exxperts"]'), letter = path.join(temp, "letter.txt");
		fs.writeFileSync(letter, "Dear Anna");
		await choose.setInputFiles(letter);
		await there.getByRole("alert").getByText("This isn't a copy of exxperts.").waitFor();
		await choose.setInputFiles(file);
		await there.getByText(/^Copy from /).waitFor();
		const row = there.locator(".copy-list .settings-row").first();
		holds(/Garden/.test(await row.innerText()) && /1 scheduled task/.test(await row.innerText()), `the file's room: ${await row.innerText()}`);
		same(next.names(), [], "nothing is in yet");
		await there.getByRole("button", { name: "Cancel" }).click();
		await there.getByRole("button", { name: "Choose a file" }).waitFor();
		await choose.setInputFiles(file);
		await there.getByRole("button", { name: "Bring in 1 room" }).click();
		await there.getByText("One room is here").waitFor();
		same(next.names(), [room], "the room is there, under its own id");
		same(await there.getByRole("alert").allInnerTexts(), ["Not brought in: instructions for all rooms. Choose the file again to try once more."], "what couldn't be written is named, and nothing else");
		same((await next.must("GET", "/api/saved-prompts")).prompts.length, 1, "the saved prompts are in");
		const task = there.getByRole("switch", { name: "Water the roses, Garden" });
		same(await task.isChecked(), false, "its task is off");
		await task.click();
		await waitUntil(async () => (await next.must("GET", `/api/persistent-agents/${room}/schedules`)).jobs[0].enabled === true, "it is on once switched on");
		await there.reload();
		await openCopy(there);
		await there.getByText("One room is here").waitFor();
		await there.getByRole("button", { name: "Open Garden" }).click();
		await there.getByText("Noted, the code word it is.").first().waitFor();
		const before = gateway.said.length;
		await talk(next, there, room, "What was it?", "It was marigold.");
		holds(gateway.said.slice(before).some((request) => request.includes("The code word is marigold.")), "the AI is told what was said on the other computer");
		console.log("  ok  the room goes on where it stopped, its task off until it is switched on");

		const phone = await pageOn(next, { width: 390, height: 844 });
		await openSettingsFromSidebar(phone);
		await phone.locator(".settings-dialog").waitFor();
		if (await phone.locator(".settings-dialog-back").isVisible()) await phone.locator(".settings-dialog-back").click();
		await phone.locator(".settings-dialog-nav-item").filter({ hasText: "Privacy and data" }).click();
		await phone.locator('[data-opens="copy"]').click();
		await phone.getByRole("button", { name: "Done", exact: true }).click();
		await phone.getByRole("button", { name: "Choose a file" }).waitFor();
		same(await phone.locator(".settings-dialog-pane").evaluate((pane) => pane.scrollWidth - pane.clientWidth), 0, "nothing sideways at a phone's width");
		fs.rmdirSync(inTheWay);
		const again = (await next.send(file)).body, second = await next.bring(again.id, [], true);
		same([again.shared, second.state, second.notIn, fs.readFileSync(inTheWay, "utf8").trim()], [["all-rooms/instructions.md"], "done", [], "Answer in German."], "a second try brings it in");
		same(errors, [], "no page error");
		console.log("  ok  it fits a narrow page");
	} finally {
		await browser.close();
	}
	console.log("copy page smoke: ok");
} catch (error) {
	console.error([...old.output, ...next.output].join("").split("\n").filter((line) => /"level":[56]|\[copy\]/.test(line)).slice(-20).join("\n"));
	throw error;
} finally {
	await old.stop();
	await next.stop();
	gateway.server.close();
	fs.rmSync(temp, { recursive: true, force: true });
}
