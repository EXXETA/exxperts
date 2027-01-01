// A phone out of reach, as in a lift or on a train, with the real pairing: what the person presses there is kept or
// refused in plain words, and what is done on one screen shows on the other.
//
// W1 without a connection a waiting message offers no Send now; both messages go, in order, each once
// W2 a pressed answer to a long job's question waits, says so, and goes by itself
// W3 an answer that comes late never answers the job's next question
// W4 an open item ticked waits too, can be ticked back meanwhile, and is saved once the connection is back
// W5 what is ticked on one screen shows on the other within seconds, and stays in its place where it was pressed
// W5b words changed in a room's list on All rooms are saved by a press beside it
// W6 a yes that lets a room act is not kept for later, and says so
// W7 Back to the rooms stands where they were left
// W8 on a slow line a room says at once that it opens, with its door and its name, and never speaks of earlier messages it hasn't
// W9 the phone's own Back leaves a report opened from the search, and the next one doesn't open its room
// W10 "It's on" for a secure address answers in its own row
// W11 the chat just left opens without a connection: its messages to read, and a box whose messages wait and can be taken back
// W12 a room this page has nothing of says so, takes words all the same, and Back leaves it for good
// W13 what waits is counted on the room's tile, and goes out from there once the connection is back, once each
// W14 an answer that ended between the page's read of the chat and the room's opening is there, with its message
// W15 Memory shows what was read last, says from when, offers no change, and stands under a whole row of tabs
// W16 what waits is not lost with the page: loaded anew, it stands in the room's box
// W17 what the room keeps as waiting already stands there, and not in the box as well
// W18 an answer that ends before the phone has let go of the message it sent from its list of rooms is new there: nobody saw it
// W19 a message that goes out from the list of rooms and can't be answered says so there until its room is open
// W20 so does one that fails at the computer after the person left the room while it was being answered
// W22 put away while a task has the open room, the phone comes back to the room once the task is over, and what waits goes
// W21 every message says in which time zone the phone is, also those that join the answer to the first
//
// Run: npm run smokes -- phone-away-ui
import fs from "node:fs";
import path from "node:path";
import { chromium, type Page, type WebSocket as PageLine } from "playwright";
import { assert, inChat, openPhoneWorld } from "./phone-smoke-parts.js";
import { doorSaying } from "./smoke-all-rooms.js";
import { SMOKE_AUTH_TOKEN } from "./smoke-server-process.js";
import { waitEvery } from "./smoke-wait.js";

const waitUntil = waitEvery(50, 15_000);
const world = await openPhoneWorld();
const browser = await chromium.launch();
const failures: string[] = [];
const shots = process.env.PHONE_AWAY_SHOTS;
async function row(label: string, check: () => Promise<void>): Promise<void> {
	try {
		await check();
		console.log(`ok ${label}`);
	} catch (error) {
		failures.push(label);
		console.error(`FAIL ${label}: ${(error as Error).message}`);
		if (shots) await phone.screenshot({ path: path.join(shots, `failed-${failures.length}.png`) }).catch(() => {});
		await phone.context().setOffline(false);
	}
}
const shoot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`) }); };
const { page: phone } = await world.phone(browser);
const computer = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
const box = phone.locator(".workbench:not(.room-frame) .composer textarea").first();
const lost = phone.getByText("No connection. What you send waits until it's back.");
async function away(is: boolean): Promise<void> {
	await phone.context().setOffline(is);
	await lost.waitFor({ state: is ? "visible" : "detached" });
}
/** The connection of the phone's room once the server has said on it that the room is ready. */
let readyLine: PageLine | null = null;
/** Every message the phone sent, as it left. */
const sent: Array<{ type: string; text: string; timeZone?: string }> = [];
phone.on("websocket", (line) => {
	line.on("framesent", ({ payload }) => { if (/^\{"type":"(prompt|steer)"/.test(String(payload))) sent.push(JSON.parse(String(payload))); });
	line.on("framereceived", ({ payload }) => { if (String(payload).startsWith('{"type":"ready"')) readyLine = line; });
	line.on("close", () => { if (readyLine === line) readyLine = null; });
});
/** The phone's room takes messages. Its box looks ready a moment earlier, and until then keeps the words to itself. */
async function roomOpen(): Promise<void> {
	await box.waitFor();
	await waitUntil(() => readyLine !== null, "the phone's room is open");
	// Two frames: the page has drawn what the word changed.
	await phone.evaluate(() => new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn))));
}
async function open(page: Page, at: string): Promise<void> {
	await page.goto(at);
	await page.reload();
}

try {
	const room = await world.room("Workshop"), garden = await world.room("Garden");
	world.scripts.push(
		{ when: "check the heating", legs: [{ say: "The heating is on." }] },
		{ when: "check the lift", legs: [{ say: "The lift works." }] },
	);
	const jobs = path.join(world.home, ".exxperts", "app", "personalized-agents", room, "jobs");
	/** A long job of the room that waits for the person: with a question, or with a page it wants to open. */
	const job = (id: string, name: string, more: Record<string, unknown>) => {
		const file = path.join(jobs, `job_${id.repeat(10)}`, "job.json");
		fs.mkdirSync(path.dirname(file), { recursive: true });
		fs.writeFileSync(file, JSON.stringify({ version: 1, id: `job_${id.repeat(10)}`, roomId: room, name, instructions: "x", model: { provider: "fake-gpt", model: "gpt-fake" }, steps: [], state: "needs_you", createdAt: Date.now() - 60_000, startedAt: Date.now() - 60_000, ...more }));
		return { id: `job_${id.repeat(10)}`, read: () => JSON.parse(fs.readFileSync(file, "utf8")), gone: () => fs.rmSync(path.dirname(file), { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) };
	};
	const item = async (roomId: string, text: string) => {
		const made = await world.json(`/api/persistent-agents/${roomId}/memory/entries`, { method: "POST", json: { kind: "item", text } });
		assert(made.status < 300, `an open item: ${JSON.stringify(made.body)}`);
	};
	const openItems = async (): Promise<string[]> => (await world.json("/api/home")).body.open.flatMap((one: { items: Array<{ text: string }> }) => one.items.map((each) => each.text));
	for (const page of [phone, computer]) page.setDefaultTimeout(15_000);
	await phone.goto(`${world.phoneUrl}/#/room/${room}`);
	await roomOpen();

	await row("W1 without a connection a waiting message has no Send now, and both go, in order, once", async () => {
		await away(true);
		await box.fill("check the heating");
		await box.press("Enter");
		await phone.locator(".bubble-row.user.queued").getByText("Waits for the connection").waitFor();
		await box.fill("check the lift");
		await box.press("Enter");
		const queued = phone.locator(".bubble-row.user.queued").filter({ hasText: "check the lift" });
		await queued.getByText("Waits for the connection").waitFor();
		assert(await queued.getByRole("button", { name: /Send now/ }).count() === 0, "nothing offers to send it now");
		assert(await phone.locator(".topbar .room-now").count() === 0, "the top says nothing it can't know");
		assert(await box.getAttribute("placeholder") !== "Waiting for the connection…", "and the box doesn't say it again");
		await shoot(phone, "waits");
		// The keys' own way is no way past the first message either.
		await box.press("Control+Enter");
		await phone.waitForTimeout(500);
		assert(await phone.getByText(/Stopping/).count() === 0, "nothing is being stopped");
		await phone.waitForTimeout(5_000);
		await away(false);
		await inChat(phone, "The heating is on.").waitFor();
		await inChat(phone, "The lift works.").waitFor();
		for (const words of ["check the heating", "check the lift"]) assert(await phone.locator(".bubble-row.user").filter({ hasText: words }).count() === 1, `“${words}” stands there once`);
	});

	await row("W2 a pressed answer to a long job's question waits, says so, and goes by itself", async () => {
		const venue = job("a1", "Compare the venues", { question: { text: "Must lunch be at the venue?", options: ["Yes, on site", "No, nearby is fine"], askedAt: Date.now() } });
		await open(phone, `${world.phoneUrl}/#/room/${room}`);
		const no = phone.locator(".jobs-dock").getByRole("button", { name: "No, nearby is fine" });
		await no.waitFor();
		await away(true);
		await phone.waitForTimeout(1_500);
		await no.tap();
		await phone.getByText("Your answer “No, nearby is fine” waits for the connection.").waitFor();
		assert(await phone.getByText("That didn't go through").count() === 0, "nothing calls it a failure");
		await shoot(phone, "answer-waits");
		await phone.locator(".topbar-home-btn").first().tap();
		await phone.locator(".persistent-agent-card").first().waitFor();
		assert(await doorSaying(phone, "Waits for you").count() === 0, "the rooms don't ask for it again");
		assert(await phone.getByText(/needs you|Waits for your answer/).count() === 0, "nor says that a room needs the person");
		await shoot(phone, "answer-waits-rooms");
		await away(false);
		await waitUntil(() => venue.read().said?.some((said: { words: string }) => said.words === "No, nearby is fine"), "the job has the answer");
		assert(venue.read().said.length === 1, "once");
		venue.gone();
	});

	await row("W3 an answer that comes late never answers the job's next question", async () => {
		const later = job("b2", "Plan the trip", { question: { text: "By train or by car?", options: ["Train", "Car"], askedAt: 2_000 } });
		const answer = (askedAt: number) => world.json(`/api/persistent-agents/${room}/jobs/${later.id}`, { method: "POST", json: { do: "answer", words: "Train", askedAt } });
		assert((await answer(1_000)).status === 409 && later.read().question?.askedAt === 2_000, "the question still stands");
		assert((await answer(2_000)).status === 200 && !later.read().question, "its own answer is taken");
		later.gone();
	});

	await row("W4 a tick waits for the connection, can be taken back meanwhile, and is saved once it is back", async () => {
		await item(room, "Return the van");
		await item(room, "Call the florist");
		await open(phone, `${world.phoneUrl}/#/rooms`);
		const line = (words: string) => phone.locator(".home-items li").filter({ hasText: words }).first();
		await phone.getByRole("button", { name: "2 to do in Workshop" }).tap();
		await line("Call the florist").waitFor();
		await away(true);
		for (const words of ["Return the van", "Call the florist"]) {
			await line(words).locator(".home-tick").tap();
			await line(words).getByText("Saved once the connection is back.").waitFor();
		}
		await line("Call the florist").locator(".home-tick").tap();
		await shoot(phone, "tick-waits");
		assert(await line("Return the van").locator(".home-tick").getAttribute("aria-checked") === "true", "the tick shows");
		assert((await openItems()).includes("Return the van"), "nothing is saved yet");
		await away(false);
		await waitUntil(async () => !(await openItems()).includes("Return the van"), "the tick is saved");
		await line("Return the van").getByText("Saved once").waitFor({ state: "detached" });
		assert((await openItems()).includes("Call the florist"), "the one ticked back stays open");
	});

	await row("W5 a tick shows on the other screen within seconds, both ways", async () => {
		await item(garden, "Order the seeds");
		await item(garden, "Mend the fence");
		await open(computer, `${world.baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/rooms`);
		await open(phone, `${world.phoneUrl}/#/rooms`);
		const line = (page: Page, words: string) => page.locator(".landing li").filter({ hasText: words }).filter({ has: page.locator(".home-tick") }).first();
		for (const page of [phone, computer]) await page.getByRole("button", { name: / to do in Garden$/ }).click();
		for (const page of [phone, computer]) await line(page, "Mend the fence").waitFor();
		await line(phone, "Order the seeds").locator(".home-tick").tap();
		await line(computer, "Order the seeds").waitFor({ state: "detached", timeout: 6_000 });
		await phone.waitForTimeout(4_000);
		assert(await line(phone, "Order the seeds").locator(".home-tick").getAttribute("aria-checked") === "true", "where it was pressed it stays, struck through");
		await line(phone, "Order the seeds").locator(".home-tick").tap();
		await line(computer, "Order the seeds").waitFor({ timeout: 6_000 });
		await line(computer, "Mend the fence").locator(".home-tick").click();
		await line(phone, "Mend the fence").waitFor({ state: "detached", timeout: 6_000 });
	});

	await row("W5b words changed in a room's list are saved by a press beside it, and its keys move no room", async () => {
		await item(garden, "Paint the gate");
		await open(computer, `${world.baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/rooms`);
		await computer.getByRole("button", { name: / to do in Garden$/ }).click();
		const list = computer.locator(".room-row-items"), order = () => computer.locator(".home-page .room-row-name").allInnerTexts();
		await list.getByRole("button", { name: "Change “Paint the gate”" }).click();
		const before = await order();
		await list.locator("textarea").fill("Paint the gate green");
		for (const key of ["Alt+Shift+ArrowLeft", "Alt+Shift+ArrowRight"]) {
			await computer.keyboard.press(key);
			assert((await order()).join() === before.join(), "no room moved");
		}
		await computer.locator(".home-page h1").click();
		await waitUntil(async () => (await openItems()).includes("Paint the gate green"), "the words are saved");
		await computer.locator(".home-page h1").click();
		await list.waitFor({ state: "detached" });
	});

	await row("W6 a yes that lets a room act is not kept for later, and says so", async () => {
		const page = job("c3", "Answer Tom", { held: { runId: "bg_1", askedAt: Date.now(), call: { server: "mail", tool: "send_mail", args: { to: ["tom@example.org"], text: "Take the gas one." }, pin: "a pin" }, card: { title: "Send this mail?", connector: "Mail", sent: "To: tom@example.org" } } });
		await open(phone, `${world.phoneUrl}/#/rooms`);
		await doorSaying(phone, "Waits for you").getByRole("link").click();
		const yes = phone.locator(".jobs-dock, .ask-panel").getByRole("button", { name: "Allow this time" }).first();
		await yes.waitFor();
		await away(true);
		await phone.waitForTimeout(1_500);
		await yes.tap();
		await phone.getByText("Not sent: there is no connection. This one never goes out later by itself, so press again once it's back.").waitFor();
		await shoot(phone, "yes-not-kept");
		await away(false);
		await phone.getByText("The connection is back. Press again if you still want this.").waitFor();
		await phone.waitForTimeout(3_000);
		assert(page.read().state === "needs_you", "it still waits for a yes");
		page.gone();
	});

	await row("W7 Back to the rooms stands where they were left", async () => {
		const names = ["Kitchen", "Library", "Travel", "Taxes", "Moving", "Choir", "School", "Letters"];
		for (const name of names) await world.room(name);
		await open(phone, `${world.phoneUrl}/#/rooms`);
		const page = phone.locator(".landing").first(), where = () => page.evaluate((el) => el.scrollTop);
		for (const name of names) await doorSaying(phone, name).waitFor();
		await phone.waitForTimeout(500);
		await page.evaluate((el) => el.scrollTo(0, 200));
		const was = await where();
		assert(was > 60, `the page is long enough to scroll: ${was}`);
		await doorSaying(phone, "Taxes").locator(".door-link").evaluate((el: HTMLElement) => el.click());
		await box.waitFor();
		await phone.locator(".topbar-home-btn").first().click();
		for (const name of names) await doorSaying(phone, name).waitFor();
		await phone.waitForTimeout(400);
		assert(Math.abs(was - await where()) < 4, `the same place: ${was}, then ${await where()}`);
	});

	await row("W8 on a slow line a room says at once that it opens", async () => {
		const quiet = await world.room("Spanish");
		await open(phone, `${world.phoneUrl}/#/rooms`);
		const line = await phone.context().newCDPSession(phone);
		await line.send("Network.enable");
		const speed = (latency: number) => line.send("Network.emulateNetworkConditions", { offline: false, latency, downloadThroughput: -1, uploadThroughput: -1 });
		for (const [id, name, says, first] of [[quiet, "Spanish", "What should we do?", "I remember what you tell me here"], [room, "Workshop", "Getting your chat…", "The lift works."]] as const) {
			const link = phone.locator(`a.door-link[href="#/room/${id}"]`).filter({ visible: true }).first();
			await link.waitFor();
			await speed(700);
			// On the page's own clock, which stands still while a busy computer gives it no time.
			const took = await link.evaluate((el: HTMLElement, words) => new Promise<{ said: number; shown: number }>((resolve) => {
				let ms = 0, said = Infinity;
				const timer = setInterval(() => {
					ms += 10;
					const at = document.querySelector(".room-frame .empty-chat");
					if (said === Infinity && at && [at, ...at.querySelectorAll("*")].some((one) => one.textContent?.trim() === words)) said = ms;
					const shown = said < Infinity && at !== null && Number(getComputedStyle(at).opacity) === 1;
					if (!shown && ms < 3_000) return;
					clearInterval(timer);
					resolve({ said, shown: shown ? ms : Infinity });
				}, 10);
				el.click();
			}), says);
			assert(took.said < 1_000 && took.shown < 1_500, `${name}: within a moment of the press: said after ${took.said} ms, shown after ${took.shown} ms`);
			assert(await phone.locator(".room-frame .topbar").getByText(name, { exact: true }).first().isVisible(), `${name}: its name stands at the top`);
			await shoot(phone, `w8-${name}`);
			let earlier = false;
			await waitUntil(async () => { earlier ||= await phone.getByText("Loading earlier messages…").count() > 0; return phone.locator(".workbench:not(.room-frame)").getByText(first).first().isVisible(); }, `${name} opens`);
			await phone.waitForTimeout(1_500);
			assert(!earlier && await phone.getByText("Loading earlier messages…").count() === 0, `${name}: no word of earlier messages`);
			await speed(0);
			await open(phone, `${world.phoneUrl}/#/rooms`);
		}
		await line.detach();
	});

	await row("W9 the phone's own Back leaves a report opened from the search", async () => {
		const finished = (id: string, name: string) => job(id, name, { state: "done", question: undefined, result: "# Venues\n\nCasa do Rio is the cheapest.", endedAt: Date.now() });
		// One for each way back.
		const report = phone.locator(".report-pane");
		const opens = (one: { id: string }) => phone.locator(`[data-opens-report="${one.id}"]`).filter({ visible: true }).first();
		const length = () => phone.evaluate(() => window.history.state.appIndex as number);
		const reports: ReturnType<typeof job>[] = [];
		for (const [id, name, leave] of [["e5", "Report on the venues", () => phone.goBack()], ["e6", "Report on the caterers", () => phone.getByRole("button", { name: "Back to where you were" }).filter({ visible: true }).first().tap()]] as const) {
			const one = finished(id, name);
			reports.push(one);
			await open(phone, `${world.phoneUrl}/#/rooms`);
			const at = await length();
			await phone.locator(".phone-bar-place").filter({ hasText: "Search" }).tap();
			await phone.getByRole("combobox", { name: "Find" }).fill(name);
			await phone.locator(".finder .list-row, .finder [role=option]").filter({ hasText: name }).first().tap();
			await report.getByText("Casa do Rio is the cheapest.").waitFor();
			await phone.waitForTimeout(800);
			await leave();
			await waitUntil(async () => await report.count() === 0 && await phone.locator(".landing").first().isVisible(), "the rooms show again");
			await phone.waitForTimeout(500);
			assert(await length() === at, "the page it was opened from is there, not one more on top of the room");
		}
		// The report opened in its room is only closed.
		await phone.goto(`${world.phoneUrl}/#/room/${room}`);
		await box.waitFor();
		await opens(reports[1]!).tap();
		await report.waitFor();
		await phone.waitForTimeout(500);
		await phone.goBack();
		await waitUntil(async () => await report.count() === 0 && await box.isVisible(), "its room shows again");
		for (const one of reports) one.gone();
	});

	await row("W10 It's on for a secure address answers in its own row", async () => {
		await open(computer, `${world.baseUrl}/#/rooms`);
		await computer.getByRole("button", { name: /New room/ }).first().waitFor();
		await computer.keyboard.press("ControlOrMeta+Comma");
		await computer.getByText("Phone access", { exact: true }).first().click();
		const secure = computer.locator(".remote-secure-row");
		// The code comes first and nothing asks for a certificate before it (tester Ilse gave up there).
		assert(await secure.getByText("HTTPS").count() === 0, "folded, without a word of certificates");
		await secure.getByRole("button", { name: "Set up" }).click();
		await secure.getByText("Scan the code on this page once more").waitFor();
		await secure.getByRole("button", { name: "It's on" }).click();
		await secure.getByRole("alert").getByText("Not yet: Tailscale has no certificate for this computer.").waitFor();
		assert(await secure.getByRole("button", { name: "It's on" }).isEnabled(), "and can be asked again");
		assert(await computer.getByText("Tailscale has no certificate").count() === 1, "said once");
		await shoot(computer, "w10-secure");
	});

	const frame = phone.locator(".room-frame"), bubble = (words: string) => phone.locator(".bubble-row.user").filter({ hasText: words });
	const home = () => phone.locator(".topbar-home-btn").first().tap();
	const tile = (name: string) => phone.locator(".persistent-agent-card").filter({ hasText: name });

	await row("W11 the chat just left opens without a connection, to read and to write in", async () => {
		world.scripts.push({ when: "count the chairs", legs: [{ say: "There are forty chairs." }] }, { when: "count the tables", legs: [{ say: "There are nine tables." }] });
		await open(phone, `${world.phoneUrl}/#/rooms`);
		await tile("Workshop").locator(".door-link").tap();
		await roomOpen();
		await inChat(phone, "The lift works.").waitFor();
		await away(true);
		await home();
		await tile("Workshop").locator(".door-link").tap();
		await frame.getByText("The lift works.").waitFor();
		const send = frame.getByRole("button", { name: "Send" });
		assert(await send.isDisabled(), "an empty box sends nothing");
		for (const words of ["count the chairs", "count the tables"]) {
			await frame.locator("textarea").fill(words);
			await send.tap();
			await bubble(words).getByText("Waits for the connection").waitFor();
			assert(await frame.locator("textarea").inputValue() === "", "the box is free for the next one");
		}
		assert(await phone.evaluate(() => location.hash) === `#/room/${room}`, "the address is the room's");
		await bubble("count the tables").getByRole("button", { name: "Edit" }).tap();
		assert(await frame.locator("textarea").inputValue() === "count the tables", "one can be taken back to change");
		await send.tap();
		await shoot(phone, "w11-frame");
		await away(false);
		for (const words of ["There are forty chairs.", "There are nine tables."]) await inChat(phone, words).waitFor();
		for (const words of ["count the chairs", "count the tables"]) assert(await bubble(words).count() === 1, `“${words}” stands there once`);
		assert(await phone.getByText(/Not sent/).count() === 0, "and nothing says that it wasn't sent");
	});

	await row("W12 a room this page has nothing of says so, and still takes words", async () => {
		await open(phone, `${world.phoneUrl}/#/rooms`);
		await tile("Workshop").locator(".door-link").waitFor();
		await away(true);
		await tile("Workshop").locator(".door-link").tap();
		await frame.getByText("Your chat shows once the connection is back. What you write here goes out then.").waitFor();
		assert(await frame.getByText("Opening…").count() === 0, "nothing says that it opens");
		await shoot(phone, "w12-nothing-kept");
		// The address follows the page by a few milliseconds: a Back pressed in between, as only a machine can, leaves the page before.
		await phone.waitForURL(/#\/room\//);
		await phone.goBack();
		await tile("Workshop").waitFor();
		assert(await frame.count() === 0, "Back leaves it");
		await away(false);
		await phone.waitForTimeout(3_000);
		assert(await box.count() === 0, "and it doesn't open behind the person's back");
	});

	await row("W13 what waits is said on its tile, and goes out from there once the connection is back", async () => {
		// The model takes longer than the phone does to hand its messages over and go again, as a real one.
		let goOn = () => {};
		const handedOver = new Promise<void>((resolve) => { goOn = resolve; });
		world.scripts.push({ when: "water the roses", legs: [{ tool: "ls", args: { path: "." }, hold: handedOver }, { say: "The roses have water." }] }, { when: "feed the birds", legs: [{ say: "The birds are fed." }] });
		await open(phone, `${world.phoneUrl}/#/room/${garden}`);
		await roomOpen();
		await away(true);
		for (const words of ["water the roses", "feed the birds"]) {
			await box.fill(words);
			await box.press("Enter");
			await bubble(words).getByText("Waits for the connection").waitFor();
		}
		await home();
		await tile("Garden").getByText("2 messages wait for the connection").waitFor();
		await shoot(phone, "w13-rooms");
		phone.on("websocket", (line) => { if (line.url().includes(`persistentAgentId=${garden}`)) line.once("close", goOn); });
		await away(false);
		await tile("Garden").getByText("New answer").waitFor();
		assert(await tile("Garden").getByText(/messages? wait|going out/).count() === 0, "its answer takes the line's place");
		assert(new URL(phone.url()).hash === "#/rooms", "the person stays there");
		await tile("Garden").locator(".door-link").tap();
		await box.waitFor();
		for (const words of ["water the roses", "feed the birds"]) {
			await bubble(words).waitFor();
			assert(await bubble(words).count() === 1, `“${words}” stands there once`);
		}
		await inChat(phone, "The birds are fed.").waitFor();
		assert(await phone.getByText(/Not sent/).count() === 0, "and nothing waits any more");
	});

	await row("W13b a room that doesn't take its messages holds up no other", async () => {
		world.scripts.push({ when: "oil the hinges", legs: [{ say: "The hinges are quiet." }] }, { when: "trim the yew", legs: [{ say: "The yew is trimmed." }] });
		let refuses = true;
		await phone.routeWebSocket((url) => url.searchParams.get("persistentAgentId") === room && url.searchParams.has("handover"), (line) => {
			if (refuses) void line.close();
			else line.connectToServer();
		});
		await open(phone, `${world.phoneUrl}/#/rooms`);
		await tile("Garden").locator(".door-link").tap();
		await roomOpen();
		await home();
		await tile("Workshop").locator(".door-link").tap();
		await roomOpen();
		await away(true);
		await box.fill("oil the hinges");
		await box.press("Enter");
		await bubble("oil the hinges").getByText("Waits for the connection").waitFor();
		await home();
		await tile("Garden").locator(".door-link").tap();
		await frame.locator("textarea").fill("trim the yew");
		await frame.getByRole("button", { name: "Send" }).tap();
		await bubble("trim the yew").getByText("Waits for the connection").waitFor();
		await home();
		await away(false);
		await tile("Garden").getByText("New answer").waitFor();
		refuses = false;
		await tile("Workshop").getByText("New answer").waitFor();
		// The next one goes on in Garden, opened by its address.
		await open(phone, `${world.phoneUrl}/#/room/${garden}`);
		await roomOpen();
	});

	await row("W14 an answer that ended as the room opened again is there, with its message", async () => {
		world.scripts.push({ when: "paint the gate", legs: [{ say: "The gate is green." }] });
		await phone.waitForTimeout(500);
		// The page's read of the chat is from before the message came: it is answered with what the chat held then.
		const chat = ((await world.json("/api/persistent-agents")).body as Array<{ id: string; runtime: { activeThreadId: string } }>).find((one) => one.id === garden)!.runtime.activeThreadId;
		const old = JSON.stringify((await world.json(`/api/persistent-agents/${garden}/threads/${chat}`)).body);
		assert(old.includes("The birds are fed."), "the chat as it was is read");
		let before = false, reads = 0;
		await phone.route(/\/threads\/c_[^/]+$/, async (route) => {
			if (route.request().method() !== "GET" || !before) return route.fallback();
			reads += 1;
			await route.fulfill({ status: 200, contentType: "application/json", body: old });
		});
		phone.on("websocket", (socket) => socket.on("framereceived", ({ payload }) => { if (String(payload).startsWith('{"type":"ready"')) before = false; }));
		await box.fill("paint the gate");
		await box.press("Enter");
		await home();
		await waitUntil(async () => JSON.stringify((await world.json(`/api/persistent-agents/${garden}/threads/${chat}`)).body).includes("The gate is green."), "the answer is in the chat");
		before = true;
		await phone.locator(".phone-bar-place").filter({ hasText: "Rooms" }).tap();
		await tile("Garden").locator(".door-link").tap();
		await box.waitFor();
		await inChat(phone, "The gate is green.").waitFor();
		assert(reads > 0, "the room opened with the old read");
		assert(await bubble("paint the gate").count() === 1, "its message stands there once");
		await phone.unroute(/\/threads\/c_[^/]+$/);
	});

	await row("W15 Memory shows what was read last, under a whole row of tabs", async () => {
		const made = await world.json(`/api/persistent-agents/${garden}/memory/entries`, { method: "POST", json: { kind: "fact", text: "The gate squeaks in winter." } });
		assert(made.status < 300, `a note: ${JSON.stringify(made.body)}`);
		// The page reads the notes by itself once the room has been open for a moment.
		const read = phone.waitForResponse(async (response) => response.url().endsWith(`/${garden}/memory/entries`) && (await response.text().catch(() => "")).includes("The gate squeaks in winter."));
		await open(phone, `${world.phoneUrl}/#/room/${garden}`);
		await roomOpen();
		await read;
		await away(true);
		await phone.getByRole("tab", { name: "Memory" }).tap();
		await phone.getByText("The gate squeaks in winter.").waitFor();
		// A phone says times on its own clock, and this one speaks American English.
		await phone.getByText(/^As it was at \d{1,2}:\d\d\s[AP]M\. You can change it once the connection is back\.$/).waitFor();
		assert(await phone.getByRole("button", { name: /^(Forget|Edit)/ }).count() === 0, "nothing offers a change that couldn't be saved");
		const tabs = (await phone.locator(".room-places").boundingBox())!, panel = (await phone.locator(".memory-panel").boundingBox())!;
		assert(panel.y >= tabs.y + tabs.height - 1, `the tabs are whole: they end at ${tabs.y + tabs.height}, Memory begins at ${panel.y}`);
		await shoot(phone, "w15-memory");
		await away(false);
		await phone.getByText(/^As it was at/).waitFor({ state: "detached" });
	});

	await row("W16 what waits comes back in the box when the page is loaded anew", async () => {
		await open(phone, `${world.phoneUrl}/#/room/${garden}`);
		await roomOpen();
		await away(true);
		for (const words of ["sweep the path", "rake the leaves"]) {
			await box.fill(words);
			await box.press("Enter");
			await bubble(words).getByText("Waits for the connection").waitFor();
		}
		await phone.context().setOffline(false);
		await phone.reload();
		await waitUntil(async () => await box.inputValue().catch(() => "") === "sweep the path\n\nrake the leaves", "both stand in the box");
		assert(await bubble("sweep the path").count() === 0, "and went nowhere by themselves");
	});

	await row("W17 what the room already keeps doesn't come back in the box as well", async () => {
		await box.fill("");
		const heard: string[] = [];
		phone.on("websocket", (socket) => socket.on("framereceived", ({ payload }) => heard.push(String(payload))));
		await open(phone, `${world.phoneUrl}/#/room/${garden}`);
		await roomOpen();
		await away(true);
		// Sent in the first second after the connection is back, a message still waits, and the room keeps it meanwhile.
		await away(false);
		await box.fill("feed the hedgehog");
		await box.press("Enter");
		await waitUntil(() => heard.some((frame) => frame.startsWith('{"type":"held_changed"') && frame.includes("hedgehog")), "the room keeps it", 1_200);
		await phone.reload();
		await box.waitFor();
		await phone.locator(".workbench:not(.room-frame) .bubble-row.user").filter({ hasText: "feed the hedgehog" }).first().waitFor();
		assert(await box.inputValue() === "", `the box is empty, not ${JSON.stringify(await box.inputValue())}`);
	});

	type HeldPage = { letGo?: () => void; held?: () => number };
	const newInGarden = tile("Garden");
	/** The kind of end the garden has for the person that nobody saw, or nothing. */
	const unseen = async (): Promise<string | undefined> => ((await world.json("/api/persistent-agents")).body as Array<{ id: string; unseenLandedAnswer?: { terminalReason: string } }>).find((one) => one.id === garden)!.unseenLandedAnswer?.terminalReason;
	/** Written without a connection, sent from the list of rooms, and at its end (`ends`) before the phone's own close of that connection arrives, as on a slow line. */
	async function endsBeforeThePhoneLetsGo(words: string, ends: string): Promise<void> {
		await open(phone, `${world.phoneUrl}/#/room/${garden}`);
		await roomOpen();
		await away(true);
		await box.fill(words);
		await box.press("Enter");
		await bubble(words).getByText("Waits for the connection").waitFor();
		await home();
		assert(await unseen() === undefined, "nothing is new before it is sent");
		await away(false);
		await waitUntil(async () => await unseen() === ends, "the room keeps that nobody saw it");
		assert(await phone.evaluate(() => (window as unknown as HeldPage).held!()) === 1, "and the phone had not let go by then");
		await phone.evaluate(() => (window as unknown as HeldPage).letGo!());
	}
	await phone.addInitScript(() => {
		const page = window as unknown as HeldPage, close = WebSocket.prototype.close, closes = new Map<WebSocket, () => void>();
		page.held = () => closes.size;
		page.letGo = () => { for (const go of closes.values()) go(); closes.clear(); };
		WebSocket.prototype.close = function (this: WebSocket, ...why) {
			if (location.hash !== "#/rooms" || !this.url.includes("/ws?") || this.readyState !== WebSocket.OPEN) return close.apply(this, why);
			closes.set(this, () => close.apply(this, why));
		};
	});

	await row("W18 an answer that ends while the phone still hands its message over is new", async () => {
		world.scripts.push({ when: "prune the hedge", legs: [{ say: "The hedge is pruned." }] });
		await endsBeforeThePhoneLetsGo("prune the hedge", "completed");
		await newInGarden.getByText("New answer").waitFor();
		await shoot(phone, "w18-rooms");
		await newInGarden.locator(".door-link").tap();
		await box.waitFor();
		await waitUntil(async () => await unseen() === undefined, "seen once the room is open");
		assert(await bubble("prune the hedge").count() === 1, "and stands there once");
	});

	await row("W19 a message sent from the list of rooms that can't be answered says so there", async () => {
		world.scripts.push({ when: "mow the lawn", legs: [{ refuse: "Incorrect API key provided." }] });
		await endsBeforeThePhoneLetsGo("mow the lawn", "failed");
		await newInGarden.getByText("Didn't finish").waitFor();
		await shoot(phone, "w19-rooms");
		await newInGarden.locator(".door-link").tap();
		await box.waitFor();
		await phone.getByText("mow the lawn").first().waitFor();
		await shoot(phone, "w19-room");
		await waitUntil(async () => await unseen() === undefined, "seen once the room is open");
	});

	await row("W20 a message that can't be answered after the person left says so on the computer", async () => {
		let refuse = () => {};
		world.scripts.push({ when: "clip the ivy", legs: [{ refuse: "Incorrect API key provided.", hold: new Promise<void>((resolve) => { refuse = resolve; }) }] });
		await open(computer, `${world.baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/room/${garden}`);
		const writes = computer.locator(".workbench:not(.room-frame) .composer textarea").first();
		await writes.waitFor();
		await computer.waitForTimeout(1_500);
		const before = world.asked.length;
		await writes.fill("clip the ivy");
		await writes.press("Enter");
		await waitUntil(() => world.asked.length > before, "the room asks its AI");
		await computer.goto(`${world.baseUrl}/#/rooms`);
		await computer.locator(".home-page").waitFor();
		refuse();
		const missed = computer.locator(".persistent-agent-card").filter({ hasText: "Garden" });
		await missed.getByText("Didn't finish").waitFor();
		await computer.locator(".sidebar").getByText("Didn't finish").waitFor();
		await shoot(computer, "w20-rooms");
	});

	await row("W22 put away while a task runs in its open room, the phone comes back to the room and sends what waits", async () => {
		let done = () => {};
		world.scripts.push({ when: "Read the garden news", legs: [{ say: "The news is read.", hold: new Promise<void>((resolve) => { done = resolve; }) }] }, { when: "and the roses", legs: [{ say: "The roses are fine." }] });
		const shown = (is: "hidden" | "visible") => phone.evaluate(`Object.defineProperty(document, "visibilityState", { configurable: true, get: () => ${JSON.stringify(is)} }); Object.defineProperty(document, "hidden", { configurable: true, get: () => ${is === "hidden"} }); document.dispatchEvent(new Event("visibilitychange"));`);
		await open(phone, `${world.phoneUrl}/#/room/${room}`);
		await roomOpen();
		const made = await world.json(`/api/persistent-agents/${room}/schedules`, { method: "POST", json: { name: "Garden news", type: "once", schedule: new Date(Date.now() + 3_000).toISOString(), prompt: "Read the garden news" } });
		assert(made.status < 300, `a task: ${JSON.stringify(made.body)}`);
		await phone.getByText(/“Garden news” is running/).waitFor({ timeout: 60_000 });
		await box.fill("and the roses");
		await box.press("Enter");
		await phone.locator(".bubble-row.user.queued").filter({ hasText: "and the roses" }).waitFor();
		await shown("hidden");
		done();
		await phone.waitForTimeout(6_000);
		await shown("visible");
		await inChat(phone, "The roses are fine.").waitFor({ timeout: 20_000 });
		assert(await phone.locator(".bubble-row.user").filter({ hasText: "and the roses" }).count() === 1, "it went once");
	});

	await row("W23 what waits for an answer goes, once, also where the connection blinks just as it ends", async () => {
		let done = () => {}, painted = () => {};
		const waits = ["paint the fence", "oil the fence", "shut the fence"];
		world.scripts.push({ when: "look at the fence", legs: [{ say: "The fence is old.", hold: new Promise<void>((resolve) => { done = resolve; }) }] }, { when: "shut the fence", legs: [{ say: "All three are done." }] }, { when: "paint the fence", legs: [{ say: "It is green now.", hold: new Promise<void>((resolve) => { painted = resolve; }) }] });
		// The first goes as the next message. The others are handed to its answer, which hasn't begun and refuses them, and just then the phone has no connection for a moment.
		await phone.addInitScript(`{
			const send = WebSocket.prototype.send;
			const connection = (there) => { Object.defineProperty(navigator, "onLine", { configurable: true, get: () => there }); dispatchEvent(new Event(there ? "online" : "offline")); };
			let left = 2;
			WebSocket.prototype.send = function (data) {
				if (left === 0 || !document.body.dataset.blinks || !String(data).startsWith('{"type":"steer"')) return send.call(this, data);
				if (left-- === 2) { queueMicrotask(() => connection(false)); setTimeout(() => { connection(true); document.body.dataset.blinked = "1"; }, 400); }
				setTimeout(() => this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify({ type: "steer_refused", id: JSON.parse(data).id }) })), 100);
			};
		}`);
		await open(phone, `${world.phoneUrl}/#/room/${garden}`);
		await roomOpen();
		await open(computer, `${world.baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/room/${garden}`);
		const there = computer.locator(".workbench:not(.room-frame) .composer textarea").first();
		await there.fill("look at the fence");
		await there.press("Enter");
		await phone.locator(".bubble-row.user").filter({ hasText: "look at the fence" }).waitFor();
		for (const words of waits) {
			await box.fill(words);
			await box.press("Enter");
			await computer.locator(".bubble-row.user").filter({ hasText: words }).waitFor();
		}
		await phone.evaluate(() => { document.body.dataset.blinks = "1"; });
		done();
		await phone.locator("body[data-blinked]").waitFor({ state: "attached" });
		painted();
		await inChat(phone, "It is green now.").waitFor({ timeout: 20_000 });
		await inChat(phone, "All three are done.").waitFor({ timeout: 20_000 });
		await phone.waitForTimeout(1_000);
		for (const page of [phone, computer]) for (const words of waits) assert(await page.locator(".bubble-row.user").filter({ hasText: words }).count() === 1, `“${words}” stands once on the ${page === phone ? "phone" : "computer"}`);
	});

	await row("W21 every message says in which time zone the phone is", async () => {
		// A message without one gives the room back this computer's clock: "tomorrow at 9" would be another hour abroad.
		for (const words of ["check the lift", "feed the birds"]) assert(sent.some(({ type, text }) => type === "steer" && text === words), `“${words}” joined the answer before it`);
		assert(sent.every(({ timeZone }) => timeZone), `without a zone: ${sent.filter(({ timeZone }) => !timeZone).map(({ type, text }) => `${type} “${text}”`).join(", ")}`);
	});

	assert(!world.output.some((line) => line.startsWith("phone page error")), world.output.filter((line) => line.startsWith("phone page error")).join("\n"));
	assert(failures.length === 0, `phone away: ${failures.length} failed`);
	console.log("phone away ui smoke passed");
} finally {
	await browser.close();
	await world.close();
}
