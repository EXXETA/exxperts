// What a person sees of what they wrote and of what answered it, in the browser against a real spawned server with a
// synthetic model:
//
// - Enter pressed in a room whose connection is still being made sends the message once, when it stands.
// - Words typed and sent the moment a room shows, coming from All rooms, go to that room, once.
// - Words left with another room to ask, a quote or a file stay in the box where Enter falls in the room's first picture,
//   which shows only the words: they never go without what stands with them. Words alone go.
// - Stop gives the box the keys at once and puts the queued messages back in it, in the order they were written; with
//   words in the box they stand above it, with one Send each. The stopped answer offers Try again, which asks the same
//   message once more in its own place while nothing was written yet.
// - A message that fails before anything came of it turns to "Not sent", with why, in one picture and where it stands.
// - A message that fails while an older one waits unsent is what the person sees, with why, above the box.
// - An answer that came while they were away opens at its beginning, under their own message, with "New" above it, and
//   above nothing they have read. A reply is never cut in two by it.
// - Opened without a connection, a room says so in one line, and opens by itself once the connection is back.
// - A request written while a question is open stands in view over the question it brings, and the room's name stands
//   over each answer to messages sent while it answered.
// - A room's unsent words outlive its archive and its restore.
// - Create a room and the finder, closed with Escape, give the keys back to what opened them.
//
// Every row runs and reports, so a run against an older page shows each one that fails.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type Page } from "playwright";
import { HELD_SEND_LINE } from "../../web-ui/src/held-send.js";
import { boxIsWordsAlone, EMPTY_BOX, NO_NOTE } from "../../web-ui/src/outgoing-messages.js";
import { QUESTION_READ_MS } from "../../web-ui/src/question-keys.js";
import { firstNewAnswer } from "../../web-ui/src/new-since.js";
import { closeBrowser, closeContext } from "./smoke-close-context.js";
import { modelGateway } from "./smoke-model-gateway.js";
import { openAppHome } from "./smoke-open-app.js";
import { authedFetch, freePort, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { sendFromBox, waitEvery } from "./smoke-wait.js";

const waitUntil = waitEvery(50, 15_000);
function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}
{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("room send place ui smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-room-send-place-")));
const appDir = path.join(home, ".exxperts", "app"), agentDir = path.join(home, ".exxperts", "agent"), agentsRoot = path.join(appDir, "personalized-agents");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: home, USERPROFILE: home, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });
const gateway = modelGateway();
await new Promise<void>((resolve) => gateway.server.listen(0, "127.0.0.1", resolve));
gateway.writeSettings(agentDir, appDir);
const agents = await import("../src/persistent-agents.js");
const ids: Record<string, string> = {};
for (const displayName of ["Alder", "Birch", "Cedar", "Dogwood", "Elm", "Hazel"]) ids[displayName] = agents.createPersistentAgentFromScaffoldInput({ displayName, userName: "Robin", preferredUserAddress: "Robin" }).agent.agentId;

const port = await freePort(), baseUrl = `http://127.0.0.1:${port}`;
const server = startSmokeServer({ env: smokeHomeEnv(home, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) });
const browser = await chromium.launch();
const shots = process.env.SMOKE_SHOTS;

const ROOM = ".workbench:not(.room-frame)";
const LONG = Array.from({ length: 40 }, (_, n) => `Paragraph ${n + 1} of the answer, long enough to take its place in the chat.`).join("\n\n");
const box = (page: Page) => page.locator(`${ROOM} .composer textarea`);
const boxHasKeys = (page: Page) => box(page).evaluate((el) => document.activeElement === el);
const mine = (page: Page, words: string) => page.locator(`${ROOM} .bubble.user`, { hasText: words });
/** The turn these words began: an earlier one may hold the same answer. */
const turnOf = (page: Page, words: string) => page.locator(`${ROOM} .transcript-turn`, { hasText: words });
async function openRoom(page: Page, name: string): Promise<void> {
	await page.evaluate((id) => { location.hash = `#/room/${id}`; }, ids[name]!);
	await page.locator(`${ROOM} .topbar .title`).filter({ hasText: new RegExp(`^${name}$`) }).waitFor({ timeout: 20_000 });
	await page.locator(`${ROOM} .composer textarea:enabled`).waitFor();
}
async function ask(page: Page, words: string, answer: string): Promise<void> {
	gateway.words.push(answer);
	await box(page).fill(words);
	await sendFromBox(page);
	await page.locator(".bubble", { hasText: answer.split("\n")[0]! }).last().waitFor({ timeout: 20_000 });
	await page.locator(".stop-btn").waitFor({ state: "detached" });
}
/** The model answers nothing until the returned press. */
function holdAnswers(): () => void {
	let letGo = () => {};
	gateway.answers = new Promise<void>((resolve) => { letGo = resolve; });
	return () => { letGo(); gateway.answers = Promise.resolve(); };
}
/** Whether all of it stands in the chat's view, which ends above the box. */
const inView = (page: Page, selector: string, words: string) => page.locator(`${ROOM} .messages`).evaluate((chat, [selector, words]) => {
	const it = [...chat.querySelectorAll(selector!)].filter((el) => el.textContent!.includes(words!)).at(-1);
	const view = chat.getBoundingClientRect(), at = it?.getBoundingClientRect();
	return !!at && at.top >= view.top - 1 && at.bottom <= view.bottom + 1;
}, [selector, words]);

const failures: string[] = [];
async function row(page: Page, name: string, run: () => Promise<void>): Promise<void> {
	try {
		await run();
		console.log(`  ok  ${name}`);
	} catch (error) {
		failures.push(name);
		console.log(`  FAIL  ${name}: ${(error as Error).message.split("\n").slice(0, 3).join(" / ")}`);
	}
	if (shots) await page.screenshot({ path: path.join(shots, `${name.replace(/\W+/g, "-").slice(0, 50)}.png`) });
	await page.keyboard.press("Escape").catch(() => {});
	await page.unrouteAll({ behavior: "ignoreErrors" });
}

try {
	// A reply whose beginning was seen is new from there; one asked for elsewhere, or none, is not new.
	const u = (id: string) => ({ kind: "user" as const, id, text: "q" }), a = (id: string) => ({ kind: "assistant" as const, id, text: "a" });
	const chat = [u("k1"), a("k1-a1"), u("k2"), a("k2-a1"), a("k2-a2"), a("task-1")] as never[];
	assert(firstNewAnswer(chat, "k2") === "k2-a1" && firstNewAnswer(chat, "k2-a1") === "k2-a1" && firstNewAnswer(chat, "k2-a2") === "task-1" && firstNewAnswer(chat, "task-1") === null && firstNewAnswer(chat, "k1") === null, "New stands above whole answers only");
	console.log("  ok  New never cuts a reply in two");

	await waitForServer(server, baseUrl, 60_000);
	const context = await browser.newContext({ viewport: { width: 1360, height: 800 } });
	const page = await context.newPage();
	const errors: string[] = [];
	page.on("pageerror", (error) => errors.push(error.message));
	// Each connection the page makes stands once this has resolved. Set before the page loads, as Playwright asks.
	let connecting = Promise.resolve();
	// What it sends is this long on its way. With `endHeld` set, the end of an answer, and all after it, waits there.
	let onTheWayMs = 0, endHeld: Array<() => void> | null = null;
	await page.routeWebSocket(/.*/, async (socket) => {
		await connecting;
		const server = socket.connectToServer();
		server.onMessage((words) => {
			if (endHeld && (endHeld.length > 0 || String(words).includes('"agent_end"'))) endHeld.push(() => socket.send(words));
			else socket.send(words);
		});
		socket.onMessage((words) => { if (onTheWayMs) setTimeout(() => server.send(words), onTheWayMs); else server.send(words); });
	});
	await openAppHome(page, baseUrl);

	await row(page, "Enter while the room's connection is made is sent once, when it stands", async () => {
		let connect = () => {};
		connecting = new Promise<void>((resolve) => { connect = resolve; });
		await openRoom(page, "Dogwood");
		await box(page).fill("Sent before the connection stood");
		await box(page).press("Enter");
		const said = await waitUntil(() => page.getByText(HELD_SEND_LINE).isVisible(), "it is said", 1_500).then(() => true, () => false);
		if (shots) await page.screenshot({ path: path.join(shots, "swap.png") });
		connect();
		assert(said, "the page says the message waits, though the room shows");
		await mine(page, "Sent before the connection stood").waitFor({ timeout: 10_000 });
		await page.getByText(HELD_SEND_LINE).waitFor({ state: "detached", timeout: 10_000 });
		await page.waitForTimeout(800);
		assert((await mine(page, "Sent before the connection stood").count()) === 1 && (await box(page).inputValue()) === "", "the message went out once and left the box");
	});

	await row(page, "what waits for its room as one goes on to another is back in that room's box, with its quote and file, and nowhere else", async () => {
		const press = (name: string) => page.locator(".rooms-sidebar-row").filter({ hasText: name }).first().click();
		const stands = (name: string) => page.locator(`${ROOM} .topbar .title`).filter({ hasText: new RegExp(`^${name}$`) }).waitFor({ timeout: 20_000 });
		const cpu = await page.context().newCDPSession(page);
		const lost: string[] = [];
		let connect = () => {};
		const noConnection = () => { connecting = new Promise<void>((resolve) => { connect = resolve; }); };
		await openRoom(page, "Alder");
		await ask(page, "What about the hedge?", "The hedge is cut in June.");
		// With a file it waits in the box, else above it.
		for (const [slower, file] of [[1, false], [4, false], [1, true]] as const) {
			await cpu.send("Emulation.setCPUThrottlingRate", { rate: slower });
			const at = (words: string) => `${words}, ${slower}${file ? " with a file" : ""}`, asked = gateway.said.length;
			if (file) {
				await openRoom(page, "Alder");
				await page.locator(`${ROOM} .composer input.composer-attach-input`).first().setInputFiles({ name: "fence.txt", mimeType: "text/plain", buffer: Buffer.from("made up\n") });
				await page.locator(`${ROOM} .composer`).getByText("fence").first().waitFor();
			}
			await openRoom(page, "Elm");
			noConnection();
			await press("Alder");
			await stands("Alder");
			const answer = page.locator(`${ROOM} .bubble-row:not(.user)`, { hasText: "The hedge is cut in June." }).last();
			await answer.hover();
			await answer.getByRole("button", { name: "Reply", exact: true }).click();
			await box(page).fill(at("Waits in Alder"));
			await box(page).press("Enter");
			if (!file) await page.locator(`${ROOM} .bubble`, { hasText: at("Waits in Alder") }).waitFor();
			// Closing a room takes a while, so the next frames come before Alder's box is put away.
			await page.route(/\/threads\//, async (route) => {
				if (route.request().method() === "PUT") await new Promise((resolve) => setTimeout(resolve, 1_200));
				await route.continue().catch(() => {});
			});
			for (const next of ["Birch", "Cedar"]) {
				await press(next);
				const frame = page.locator(".room-frame").filter({ has: page.locator(".topbar .title", { hasText: next }) }).locator(".composer textarea");
				await frame.fill(at(`Waits in ${next}`));
				await frame.press("Enter");
			}
			await press("Dogwood");
			await stands("Dogwood");
			await page.unrouteAll({ behavior: "ignoreErrors" });
			connecting = Promise.resolve();
			connect();
			await page.locator(`${ROOM} .composer textarea:enabled`).waitFor();
			await page.waitForTimeout(600 * slower);
			const there = [await box(page).inputValue(), ...(await page.locator(ROOM).getByText("Waits in").allTextContents())].filter(Boolean);
			if (there.length > 0) lost.push(at(`Dogwood has "${there.join(" | ")}"`));
			for (const name of ["Alder", "Birch", "Cedar"]) {
				await press(name);
				await stands(name);
				await page.locator(`${ROOM} .composer textarea:enabled`).waitFor();
				const words = await waitUntil(async () => (await box(page).inputValue()) !== "", "", 3_000 * slower).catch(() => {}).then(() => box(page).inputValue());
				if (words !== at(`Waits in ${name}`)) lost.push(`${at(name)} has "${words}"`);
				const quotes = await page.locator(`${ROOM} .composer-box .reply-quote`).count(), files = await page.locator(`${ROOM} .composer`).getByText("fence").count();
				if (quotes !== (name === "Alder" ? 1 : 0) || files > 0 !== (file && name === "Alder")) lost.push(`${at(name)}: ${quotes} quotes, ${files} files`);
				if (name === "Alder") await page.locator(`${ROOM} .composer-box .reply-quote-row`).getByRole("button", { name: /^Don't reply to/ }).first().click().catch(() => {});
				await box(page).fill("");
				if (file && name === "Alder") await page.locator(`${ROOM} .composer-staged-remove`).first().click();
			}
			if (gateway.said.slice(asked).some((request) => request.includes("Waits in"))) lost.push(at("one went out by itself"));
		}
		await cpu.send("Emulation.setCPUThrottlingRate", { rate: 1 });
		// On to another room and straight back, before the first was left: it stands there once, sent or in the box.
		await openRoom(page, "Elm");
		noConnection();
		await press("Birch");
		await stands("Birch");
		await box(page).fill("There and back");
		await box(page).press("Enter");
		await page.route(/\/threads\//, async (route) => {
			if (route.request().method() === "PUT") await new Promise((resolve) => setTimeout(resolve, 1_200));
			await route.continue().catch(() => {});
		});
		await press("Cedar");
		await page.waitForTimeout(150);
		await press("Birch");
		await page.waitForTimeout(2_500);
		await page.unrouteAll({ behavior: "ignoreErrors" });
		connecting = Promise.resolve();
		connect();
		await stands("Birch");
		await page.locator(`${ROOM} .composer textarea:enabled`).waitFor();
		await page.getByText(HELD_SEND_LINE).waitFor({ state: "detached" });
		await page.waitForTimeout(1_000);
		await page.locator(".stop-btn").waitFor({ state: "detached" });
		const [inChat, inBox] = [await mine(page, "There and back").count(), await box(page).inputValue()];
		if (inChat + (inBox === "There and back" ? 1 : 0) !== 1 || (inChat === 1 && inBox !== "")) lost.push(`there and back: ${inChat} in the chat, "${inBox}" in the box`);
		await box(page).fill("");
		// Back before the room was left, and on again: what was sent on the way back stands in its box once, in place of what the box held.
		await openRoom(page, "Elm");
		noConnection();
		await press("Alder");
		await stands("Alder");
		await box(page).fill("Half typed");
		await page.route(/\/threads\//, async (route) => {
			if (route.request().method() === "PUT") await new Promise((resolve) => setTimeout(resolve, 1_200));
			await route.continue().catch(() => {});
		});
		await press("Cedar");
		await press("Alder");
		await page.locator(".room-frame .composer textarea").fill("Sent on the way back");
		await page.locator(".room-frame .composer textarea").press("Enter");
		await press("Cedar");
		await stands("Cedar");
		await page.unrouteAll({ behavior: "ignoreErrors" });
		connecting = Promise.resolve();
		connect();
		await openRoom(page, "Alder");
		await page.waitForTimeout(1_000);
		if ((await box(page).inputValue()) !== "Sent on the way back") lost.push(`back and on again: "${await box(page).inputValue()}" in the box`);
		await box(page).fill("");
		assert(lost.length === 0, lost.join("; "));
	});

	await row(page, "a box is words alone only without a room asked, a note, a quote, an answer, or what a later version adds", async () => {
		const words = { ...EMPTY_BOX, text: "Does it fit?", begun: 1, note: NO_NOTE, answers: null, quotes: [] };
		assert(boxIsWordsAlone(words) && boxIsWordsAlone(EMPTY_BOX), "words alone");
		const more = { asking: "oak", note: { picks: [{ person: "sam", name: "Sam", at: 0, length: 4 }], tried: null }, quotes: [{ of: "a1", text: "The hedge" }], answers: { roomId: "oak", jobId: "job", askedAt: 1, name: "Dinner" }, addedLater: "anything" };
		for (const [key, value] of Object.entries(more)) assert(!boxIsWordsAlone({ ...words, [key]: value } as unknown as Parameters<typeof boxIsWordsAlone>[0]), key);
	});

	// The room's requests are slow, so its first picture stands for a while with the words left there, and Enter falls in it.
	const enterInFirstPicture = async (words: string): Promise<void> => {
		await openRoom(page, "Elm");
		await page.route(/\/api\//, async (route) => {
			await new Promise((resolve) => setTimeout(resolve, 500));
			await route.continue().catch(() => {});
		});
		await page.locator(".rooms-sidebar-row").filter({ hasText: "Alder" }).first().click();
		const first = page.locator(".room-frame .composer textarea");
		await first.waitFor();
		assert((await first.inputValue()) === words, `its first picture shows the words: "${await first.inputValue()}"`);
		await first.press("Enter");
		await page.unrouteAll({ behavior: "ignoreErrors" });
		await page.locator(`${ROOM} .topbar .title`).filter({ hasText: /^Alder$/ }).waitFor({ timeout: 20_000 });
		await page.locator(`${ROOM} .composer textarea:enabled`).waitFor();
		await page.getByText(HELD_SEND_LINE).waitFor({ state: "detached" });
		await page.waitForTimeout(1_000);
	};
	const inBox = {
		"another room to ask": { put: async () => { await box(page).click(); await page.keyboard.type("@Birch"); await page.waitForTimeout(400); await page.keyboard.press("Enter"); }, stands: `${ROOM} .composer-asking-name`, clear: async () => { await box(page).fill(""); await box(page).press("Backspace"); } },
		"a quote": { put: async () => { const answer = page.locator(`${ROOM} .bubble-row:not(.user)`, { hasText: "The gate is green." }).last(); await answer.hover(); await answer.getByRole("button", { name: "Reply", exact: true }).click(); }, stands: `${ROOM} .composer-box .reply-quote`, clear: async () => { await box(page).fill(""); await page.locator(`${ROOM} .composer-box .reply-quote-row`).getByRole("button", { name: /^Don't reply to/ }).first().click(); } },
		"a file": { put: async () => { await page.locator(`${ROOM} .composer input.composer-attach-input`).first().setInputFiles({ name: "gate.txt", mimeType: "text/plain", buffer: Buffer.from("made up\n") }); }, stands: `${ROOM} .composer-staged-remove`, clear: async () => { await box(page).fill(""); await page.locator(`${ROOM} .composer-staged-remove`).first().click(); } },
	};
	for (const [what, { put, stands, clear }] of Object.entries(inBox)) {
		await row(page, `words left with ${what} stay with it where Enter falls in the room's first picture`, async () => {
			await openRoom(page, "Alder");
			await box(page).fill("");
			await ask(page, `Which gate, before ${what}?`, "The gate is green.");
			await put();
			await page.locator(stands).first().waitFor();
			const words = `Left with ${what}`, asked = gateway.said.length;
			await box(page).focus();
			await page.keyboard.type(words);
			await enterInFirstPicture(words);
			const now = { sent: gateway.said.slice(asked).some((request) => request.includes(words)) || (await mine(page, words).count()) > 0, box: await box(page).inputValue(), stands: await page.locator(stands).count() };
			await clear().catch(() => {});
			assert(!now.sent && now.box === words && now.stands === 1, JSON.stringify(now));
		});
	}
	await row(page, "words left alone go out once where Enter falls in the room's first picture", async () => {
		await openRoom(page, "Alder");
		await box(page).fill("Left alone");
		await enterInFirstPicture("Left alone");
		await mine(page, "Left alone").waitFor({ timeout: 10_000 });
		await page.locator(".stop-btn").waitFor({ state: "detached" });
		assert((await mine(page, "Left alone").count()) === 1 && (await box(page).inputValue()) === "", "once, and it left the box");
	});

	await row(page, "what is sent the moment a room shows goes to it, once", async () => {
		// A page of its own, whose connections are the browser's: All rooms' is still open as the room first shows.
		const quick = await context.newPage();
		const lost: string[] = [];
		for (let n = 0; n < 12; n += 1) {
			const name = ["Alder", "Birch", "Cedar", "Dogwood", "Elm"][n % 5]!, words = `At once ${n}`;
			await openAppHome(quick, baseUrl);
			await quick.waitForTimeout(n % 2 ? 300 : 0);
			await quick.locator(".rooms-sidebar-row").filter({ hasText: name }).first().click();
			await quick.locator(".composer textarea").first().fill(words);
			await quick.keyboard.press("Enter");
			if (!(await mine(quick, words).waitFor({ timeout: 5_000 }).then(() => true, () => false))) lost.push(words);
			// It moves from the waiting ones into the chat, and may be in neither for a moment: what counts is where it ends.
			else if (!(await waitUntil(async () => (await mine(quick, words).count()) === 1, "it stands once", 3_000).then(() => quick.waitForTimeout(200)).then(async () => (await mine(quick, words).count()) === 1, () => false))) lost.push(`${words}, ${await mine(quick, words).count()} times`);
		}
		await quick.close();
		assert(lost.length === 0, `not in their room: ${lost.join(", ")}`);
	});

	await row(page, "Stop puts what waited back in the empty box, which has the keys", async () => {
		await openRoom(page, "Alder");
		const letGo = holdAnswers();
		await box(page).fill("First question");
		await sendFromBox(page);
		await page.locator(".stop-btn").waitFor();
		for (const words of ["Second thing", "Third thing"]) {
			await box(page).fill(words);
			await box(page).press("Enter");
			await mine(page, words).waitFor();
		}
		await page.locator(".stop-btn").click();
		assert(await boxHasKeys(page), "the box has the keys right after Stop");
		await waitUntil(async () => (await box(page).inputValue()) === "Second thing\n\nThird thing", `what waited is in the box, in order (${await box(page).inputValue()})`);
		await waitUntil(async () => (await page.locator(`${ROOM} .bubble.queued`).count()) === 0, "and nowhere else");
		letGo();
		// The stopped question's own request ends first: the words below are the next one's.
		await page.waitForTimeout(400);
		const asked = gateway.asked;
		gateway.words.push("Answered the second time.");
		await page.locator(".answer-stop-line").getByRole("button", { name: "Try again" }).click();
		await page.locator(".bubble", { hasText: "Answered the second time." }).waitFor();
		assert(gateway.asked === asked + 1 && (await mine(page, "First question").count()) === 1, "Try again asks the same message once more, in its place");
		assert((await box(page).inputValue()) === "Second thing\n\nThird thing" && (await page.locator(".answer-stop-line").count()) === 0, "the box keeps its words, and the stop's line is gone");
		await box(page).fill("");
	});

	await row(page, "with words in the box what waited stands above it", async () => {
		await openRoom(page, "Alder");
		const letGo = holdAnswers();
		await box(page).fill("Another question");
		await sendFromBox(page);
		await page.locator(".stop-btn").waitFor();
		await box(page).fill("This one waits");
		await box(page).press("Enter");
		await mine(page, "This one waits").waitFor();
		await box(page).pressSequentially("half a thou");
		await page.keyboard.press("Escape");
		await page.keyboard.type("ght");
		const held = page.locator(`${ROOM} .bubble-row.queued[data-held]`, { hasText: "This one waits" });
		await held.waitFor();
		assert((await box(page).inputValue()) === "half a thought", "the box keeps what is typed, also right after Stop");
		assert((await held.locator(".bubble-queued-action").count()) === 1 && await inView(page, ".bubble-row.queued", "This one waits"), "the message stands above the box with one button");
		letGo();
		await box(page).fill("");
		await held.locator(".bubble-queued-action").click();
		await held.waitFor({ state: "detached" });
		await page.locator(".stop-btn").waitFor({ state: "detached" });
	});

	await row(page, "an unsent message's files stand under it and leave it its width", async () => {
		await openRoom(page, "Alder");
		await page.locator(`${ROOM} .composer-attach-input`).first().setInputFiles(["guest list.txt", "seating plan.txt"].map((name) => ({ name, mimeType: "text/plain", buffer: Buffer.from(`${name}\n`) })));
		await page.locator(`${ROOM} .composer`).getByText("seating plan.txt").first().waitFor();
		const words = "Please look at both of these and tell me who sits beside whom at the long table";
		await box(page).fill(words);
		gateway.failNext = true;
		await sendFromBox(page);
		const held = page.locator(`${ROOM} .queued-col`, { hasText: "Please look at both" });
		await held.locator(".user-attachment-strip").waitFor();
		for (const width of [1360, 390]) {
			await page.setViewportSize({ width, height: 800 });
			const [bubble, files, caption, row] = await held.evaluate((col) => [".bubble", ".user-attachment-strip", ".bubble-queued-caption", ""].map((selector) => (selector ? col.querySelector(selector)! : col.parentElement!).getBoundingClientRect().toJSON() as DOMRect)) as [DOMRect, DOMRect, DOMRect, DOMRect];
			assert(files.top >= bubble.bottom && caption.top >= files.bottom - 1, `the files stand between the message and its line at ${width}`);
			assert(Math.abs(files.right - bubble.right) <= 1, `they end where the message ends at ${width}`);
			assert(bubble.width >= row.width * 0.4, `the message keeps its width at ${width}: ${Math.round(bubble.width)} of ${Math.round(row.width)}`);
		}
		await page.setViewportSize({ width: 1360, height: 800 });
	});

	await row(page, "many files and a long draft leave Send in the window", async () => {
		await openRoom(page, "Alder");
		await page.locator(`${ROOM} .composer-attach-input`).first().setInputFiles(Array.from({ length: 10 }, (_, n) => ({ name: `page ${n + 1} of the plan.txt`, mimeType: "text/plain", buffer: Buffer.from(`${n}\n`) })));
		await page.locator(`${ROOM} .composer-staged`).getByText("page 10 of the plan.txt").waitFor();
		await box(page).fill(LONG);
		for (const [width, height] of [[1360, 800], [761, 600], [390, 780], [380, 400]] as const) {
			await page.setViewportSize({ width, height });
			const [whole, send] = [(await page.locator(`${ROOM} .composer-box`).boundingBox())!, (await page.locator(`${ROOM} .composer .send-btn`).boundingBox())!];
			assert(whole.y >= 40 && send.y + send.height <= height, `the box's top and its Send are in a window of ${width} x ${height}: ${Math.round(whole.y)} to ${Math.round(send.y + send.height)}`);
		}
		await page.setViewportSize({ width: 1360, height: 800 });
		await box(page).fill("");
		const away = page.locator(`${ROOM} .composer-staged`).getByRole("button", { name: /^Remove/ });
		while (await away.count()) await away.first().click();
	});

	await row(page, "a message that fails turns to Not sent where it stands, in one picture", async () => {
		await openRoom(page, "Elm");
		// The first message of a chat, one with an older one unsent, one after a long answer, and a long one in a narrow window.
		for (const words of ["Which venue has a garden", "And which one has a stage", "Which one is nearest", `Compare all four of them: ${"by price, by size, by light, ".repeat(9)}please`]) {
			if (words === "Which one is nearest") await ask(page, "Tell me everything", LONG);
			if (words.length > 200) await page.setViewportSize({ width: 390, height: 780 });
			await box(page).fill(words);
			gateway.failNext = true;
			const letGo = holdAnswers();
			await sendFromBox(page);
			await mine(page, words).waitFor();
			// Its glide to its place is over.
			await page.waitForTimeout(1200);
			const seen = page.locator(`${ROOM} .messages`).evaluate(async (chat, words) => {
				const pictures: string[] = [];
				for (const until = performance.now() + 2500; performance.now() < until; await new Promise(requestAnimationFrame)) {
					const bubble = [...chat.querySelectorAll(".bubble.user")].filter((el) => el.textContent!.includes(words)).at(-1);
					const now = [
						bubble ? `at ${Math.round(bubble.getBoundingClientRect().top)} to ${Math.round(bubble.getBoundingClientRect().bottom)}` : "gone",
						bubble?.closest("[data-not-sent]") ? "not sent" : "sent",
						...(chat.querySelector(".thinking-row") ? ["Thinking"] : []),
						...(bubble?.closest(".bubble-row")?.nextElementSibling?.matches(".failure-line") ? ["why"] : []),
					].join(", ");
					if (now !== pictures.at(-1)) pictures.push(now);
				}
				return pictures;
			}, words);
			await page.waitForTimeout(200);
			letGo();
			const pictures = await seen;
			await page.setViewportSize({ width: 1360, height: 800 });
			const at = pictures[0]!.split(", ")[0];
			assert(pictures.length === 2 && pictures[0] === `${at}, sent, Thinking` && pictures[1] === `${at}, not sent, why`, `from Thinking to Not sent with why, in one picture and one place: ${pictures.join(" | ")}`);
		}
	});

	await row(page, "a long message is as wide while it waits, and where it can't be sent, as once it is sent, with a mouse and by touch", async () => {
		const touch = await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });
		const phone = await touch.newPage();
		await openAppHome(phone, baseUrl);
		for (const [on, width] of [[page, 1360], [page, 390], [phone, 390]] as const) {
			await on.setViewportSize({ width, height: 780 });
			await openRoom(on, "Elm");
			const first = `Begin with ${on === page ? "the lake" : "the town"} at ${width}`, words = `And ${first} then: ${"by price, by size, by light, ".repeat(9)}please`;
			const letGo = holdAnswers();
			gateway.words.push("The first is said.", "The second is said.");
			await box(on).fill(first);
			await sendFromBox(on);
			await on.locator(".stop-btn").waitFor();
			await box(on).fill(words);
			await sendFromBox(on);
			const waits = on.locator(`${ROOM} .queued-col .bubble.user`, { hasText: words }), sent = on.locator(`${ROOM} .bubble-col .bubble.user`, { hasText: words });
			await waits.waitFor();
			const before = (await waits.boundingBox())!;
			letGo();
			await sent.waitFor({ timeout: 20_000 });
			await on.locator(".stop-btn").waitFor({ state: "detached" });
			const after = (await sent.boundingBox())!;
			assert(Math.abs(before.width - after.width) < 0.5 && Math.abs(before.height - after.height) < 0.5, `${on === page ? "with a mouse" : "by touch"} at ${width}: ${before.width} x ${before.height} while it waits, ${after.width} x ${after.height} once sent`);
			gateway.failNext = true;
			await box(on).fill(`Again: ${words}`);
			await sendFromBox(on);
			const failed = on.locator(`${ROOM} .bubble-row[data-not-sent]`, { hasText: `Again: ${words}` });
			await failed.waitFor({ timeout: 20_000 });
			const unsent = (await failed.locator(".bubble.user").boundingBox())!;
			assert(Math.abs(unsent.width - after.width) < 0.5, `${on === page ? "with a mouse" : "by touch"} at ${width}: ${after.width} wide once sent, ${unsent.width} where it can't be`);
			await failed.hover();
			await failed.getByRole("button", { name: "Remove" }).click();
			await failed.waitFor({ state: "detached" });
		}
		await closeContext(touch);
		await page.setViewportSize({ width: 1360, height: 800 });
	});

	await row(page, "a message sent with several unsent ones under it goes straight to its place", async () => {
		await openRoom(page, "Hazel");
		await ask(page, "Tell me everything", LONG);
		for (const words of ["The first that fails", "The second that fails", "The third that fails", "The fourth that fails"]) {
			gateway.failNext = true;
			await box(page).fill(words);
			await sendFromBox(page);
			await page.locator(`${ROOM} .bubble-row[data-not-sent]`, { hasText: words }).waitFor();
			await page.locator(".stop-btn").waitFor({ state: "detached" });
		}
		await page.setViewportSize({ width: 1360, height: 560 });
		await page.waitForTimeout(600);
		await box(page).fill("Compare the three venues");
		const letGo = holdAnswers();
		const seen = page.locator(`${ROOM} .messages`).evaluate(async (chat) => {
			const tops: number[] = [];
			for (const until = performance.now() + 3500; performance.now() < until; await new Promise(requestAnimationFrame)) {
				const bubble = [...chat.querySelectorAll(".bubble.user")].filter((el) => el.textContent!.includes("Compare the three")).at(-1);
				const top = bubble && Math.round(bubble.getBoundingClientRect().top - chat.getBoundingClientRect().top);
				if (top !== undefined && top !== tops.at(-1)) tops.push(top);
			}
			return tops;
		});
		await sendFromBox(page);
		const tops = await seen;
		letGo();
		assert(tops.length > 0 && tops.every((top, at) => at === 0 || top <= tops[at - 1]!), `on its way up it never comes down again: ${tops.join(" ")}`);
		await page.locator(".stop-btn").waitFor({ state: "detached" });
		// One that fails at once is what one sees, with why, also after the time its glide may take.
		gateway.failNext = true;
		await box(page).fill("The fifth that fails");
		await sendFromBox(page);
		await page.waitForTimeout(3000);
		const under = await page.locator(`${ROOM} .messages`).evaluate((chat) => {
			const bubble = [...chat.querySelectorAll(".bubble-row[data-not-sent]")].filter((el) => el.textContent!.includes("The fifth")).at(-1), why = bubble?.nextElementSibling;
			const view = chat.getBoundingClientRect();
			return !bubble || !why?.matches(".failure-line") ? "gone" : [Math.round(bubble.getBoundingClientRect().top - view.top), Math.round(view.bottom - why.getBoundingClientRect().bottom)].join(" ");
		});
		await page.setViewportSize({ width: 1360, height: 800 });
		assert(/^\d+ \d+$/.test(under), `the one that failed and why are in view, by their distance to its edges: ${under}`);
	});

	await row(page, "back in a room that is writing, its answer stands there from the first picture on", async () => {
		const pressed = (name: string) => page.locator(".sidebar").getByText(name, { exact: true }).first().click();
		await openRoom(page, "Dogwood");
		await openRoom(page, "Hazel");
		gateway.linePauseMs = 250;
		const wrong: string[] = [];
		try {
			gateway.words.push(LONG);
			await box(page).fill("Tell me the whole story");
			await sendFromBox(page);
			await turnOf(page, "Tell me the whole story").getByText("Paragraph 3 ").waitFor({ timeout: 20_000 });
			for (const away of [300, 2_500]) {
				await pressed("Dogwood");
				await page.locator(`${ROOM} .topbar .title`).filter({ hasText: /^Dogwood$/ }).waitFor();
				await page.waitForTimeout(away);
				const film = page.evaluate(async () => {
					const seen: string[] = [], began = performance.now();
					for (; performance.now() - began < 2_500; await new Promise(requestAnimationFrame)) {
						// What lies on top, wherever it is drawn: the frame, the picture of what was left, or the room.
						const chats = [...document.querySelectorAll(".messages")].filter((chat) => chat.textContent!.includes("Tell me the whole story") && chat.checkVisibility());
						const now = chats.map((chat) => {
							const answer = [...chat.querySelectorAll<HTMLElement>(".bubble.answer")].at(-1), first = answer?.querySelector("p");
							let shows = 1;
							for (let el: Element | null | undefined = first; el; el = el.parentElement) shows *= Number(getComputedStyle(el).opacity);
							return first ? `${chat.closest(".room-frame") ? "frame" : chat.closest(".page-left") ? "left" : "room"} ${shows.toFixed(1)}${chat.querySelector(".thinking-row") ? ", Thinking under it" : ""}` : "no answer";
						}).join(" + ") || "another room";
						if (now !== seen.at(-1)?.split(": ")[1]) seen.push(`${Math.round(performance.now() - began)}: ${now}`);
					}
					return seen;
				});
				await pressed("Hazel");
				const seen = await film;
				const from = seen.findIndex((each) => !each.endsWith("another room"));
				if (from < 0 || seen.slice(from).some((each) => !/ 1\.0$/.test(each))) wrong.push(`after ${away} ms: ${seen.join(", ")}`);
			}
		} finally {
			await page.locator(".stop-btn").first().click().catch(() => {});
			gateway.linePauseMs = 0;
		}
		assert(wrong.length === 0, wrong.join("; "));
	});

	await row(page, "a message that fails is what the person sees, with an older one unsent", async () => {
		await openRoom(page, "Birch");
		await ask(page, "Tell me everything", LONG);
		gateway.failNext = true;
		await box(page).fill("The older one that fails");
		await sendFromBox(page);
		await page.locator(`${ROOM} .failure-line, ${ROOM} .bubble-row[data-not-sent]`).first().waitFor();
		await page.waitForTimeout(600);
		gateway.failNext = true;
		await box(page).fill("Compare the three venues");
		await sendFromBox(page);
		await page.waitForTimeout(1500);
		await page.locator(".stop-btn").waitFor({ state: "detached" });
		assert(await inView(page, ".bubble.user", "Compare the three venues"), "what was just sent is in view, above the box");
		assert(await page.locator(`${ROOM} .messages`).evaluate((chat) => /could not answer this message/i.test([...chat.querySelectorAll("*")].filter((el) => el.children.length === 0 && el.getBoundingClientRect().top >= chat.getBoundingClientRect().top && el.getBoundingClientRect().bottom <= chat.getBoundingClientRect().bottom + 1).map((el) => el.textContent).join(" "))), "and so is why it failed");
	});

	await row(page, "an answer that came while they were away opens at its beginning", async () => {
		await openRoom(page, "Cedar");
		await ask(page, "Earlier question", "Read in front of the person.");
		await openRoom(page, "Dogwood");
		await openRoom(page, "Cedar");
		await page.waitForTimeout(400);
		assert((await page.locator(".new-since").count()) === 0, "New stands above nothing they have read");
		const letGo = holdAnswers();
		gateway.legs.push([{ name: "read", arguments: { path: "one.md" } }], [{ name: "read", arguments: { path: "two.md" } }]);
		gateway.words.push(LONG);
		await box(page).fill("Write it all down for me");
		await sendFromBox(page);
		await page.locator(".stop-btn").waitFor();
		await openRoom(page, "Dogwood");
		letGo();
		await waitUntil(async () => /Paragraph 40 /.test(JSON.stringify(await (await authedFetch(`${baseUrl}/api/persistent-agents`)).json())) || fs.readdirSync(path.join(agentsRoot, ids.Cedar!, "runtime", "threads")).some((file) => fs.readFileSync(path.join(agentsRoot, ids.Cedar!, "runtime", "threads", file), "utf8").includes("Paragraph 40 ")), "the answer has landed");
		// Once the list says so too, its frame has the line, and the room stands where the frame did.
		await page.locator(`.sidebar [data-room="${ids.Cedar}"] .room-mark.is-answering`).waitFor({ state: "detached" });
		await page.waitForTimeout(500);
		await openRoom(page, "Cedar");
		await page.locator(".new-since").waitFor();
		await page.waitForTimeout(500);
		assert(await inView(page, ".new-since", "New") && await inView(page, "p", "Paragraph 1 "), "the answer's beginning is in view under New");
		const next = (await page.locator(".new-since + *").innerText()).trim();
		assert(/step|find|read/i.test(next) && !next.includes("Paragraph"), `New stands over the answer's steps too, got ${next.slice(0, 80)}`);
		assert(await inView(page, ".bubble.user", "Write it all down for me"), "under their own message");
		// Away and back again, as when another window covers this one: nothing new came, and nothing moves.
		const place = () => page.locator(ROOM).getByText("Paragraph 1 ").first().evaluate((words) => Math.round(words.getBoundingClientRect().top));
		const stood = await place();
		for (const hidden of [true, false]) await page.evaluate((hidden) => {
			Object.defineProperty(document, "hidden", { configurable: true, value: hidden });
			document.dispatchEvent(new Event("visibilitychange"));
		}, hidden);
		await page.waitForTimeout(500);
		assert((await page.locator(".new-since").count()) === 1 && (await place()) === stood, `New stands, and the answer under it, got ${await place()} for ${stood}`);
		await ask(page, "Thank you", "You are welcome.");
		assert((await page.locator(".new-since").count()) === 0, "it goes as they write");
	});

	await row(page, "a request written over an open question stands in view over the next one", async () => {
		await openRoom(page, "Dogwood");
		await ask(page, "Tell me it all again", LONG);
		const question = (address: string) => page.locator(ROOM).getByText(address, { exact: true });
		const requests = ["Answer Miriam that we come", "Invite Tom to lunch", "Call off the lunch"];
		for (const [n, words] of requests.entries()) {
			const address = `https://page-${n}.example/`;
			gateway.legs.push([{ name: "fetch_url", arguments: { url: address } }]);
			await box(page).fill(words);
			await sendFromBox(page);
			await question(address).waitFor({ timeout: 20_000 });
			// Long enough that the person has seen the question: words after it are a no to it.
			await page.waitForTimeout(QUESTION_READ_MS + 500);
			assert(await inView(page, ".bubble.user", words), `“${words}” is in view over its question`);
		}
		const names = await page.locator(`${ROOM} [data-turn]`).last().evaluate((turn) => [...turn.children].filter((el) => el.matches(".answer-by, .bubble-row.user")).map((el) => (el.matches(".user") ? "you" : "room")).join(" "));
		assert(names === "you room you room you room", `the room's name stands over each answer (${names})`);
		gateway.words.push("As you like.");
		await page.locator(ROOM).getByRole("button", { name: "Not now" }).click();
		await page.locator(".bubble", { hasText: "As you like." }).waitFor();
		await page.locator(".stop-btn").waitFor({ state: "detached" });
	});

	await row(page, "what stands in the chat stays as more comes after it, and never appears a second time", async () => {
		await openRoom(page, "Elm");
		// A message or an answer put into the page anew plays its coming in once more: for a moment it is gone.
		await page.evaluate((room) => {
			const drawn = new Map<string, Element>(), again: string[] = (window as unknown as { drawnAgain: string[] }).drawnAgain = [];
			new MutationObserver((changes) => {
				for (const { addedNodes } of changes) for (const node of addedNodes) for (const one of node instanceof Element ? [node, ...node.querySelectorAll("[data-item]")] : []) {
					const id = one.getAttribute("data-item");
					if (!id) continue;
					if (drawn.has(id) && drawn.get(id) !== one) again.push(one.textContent!.slice(0, 40));
					drawn.set(id, one);
				}
			}).observe(document.querySelector(`${room} .messages`)!, { subtree: true, childList: true });
		}, ROOM);
		const told: string[] = [];
		const quiet = async (when: string) => {
			await page.locator(".stop-btn").waitFor({ state: "detached" });
			const again = await page.evaluate(() => (window as unknown as { drawnAgain: string[] }).drawnAgain.splice(0));
			if (again.length) told.push(`${when}: ${JSON.stringify(again)}`);
		};
		const begins = (n: number) => page.locator(`${ROOM} .bubble.answer`, { hasText: LONG.slice(0, 20) }).nth(n).waitFor({ timeout: 20_000 });
		await ask(page, "A first one", LONG);
		await quiet("an answer that ends");
		gateway.words.push(LONG, "Taken after it.");
		await box(page).fill("A long one");
		await sendFromBox(page);
		await begins(1);
		await box(page).fill("One that waits");
		await box(page).press("Enter");
		await page.locator(".bubble", { hasText: "Taken after it." }).waitFor({ timeout: 20_000 });
		await quiet("a message that waited is taken");
		// The model writes on for some seconds.
		gateway.linePauseMs = 40;
		gateway.words.push(LONG, "Taken at once.");
		await box(page).fill("Another long one");
		await sendFromBox(page);
		await begins(2);
		await box(page).fill("One sent now");
		await box(page).press("Enter");
		await page.getByRole("button", { name: /^Send now/ }).click();
		await page.locator(".bubble", { hasText: "Taken at once." }).waitFor({ timeout: 20_000 });
		await quiet("Send now");
		gateway.words.push(LONG);
		await box(page).fill("One to stop");
		await sendFromBox(page);
		await begins(3);
		await page.locator(".stop-btn").click();
		await quiet("Stop");
		gateway.linePauseMs = 0;
		assert(told.length === 0, `drawn anew, ${told.join("; ")}`);
	});

	await row(page, "without a connection a room says so once and opens when it is back", async () => {
		await page.evaluate(() => { location.hash = "#/rooms"; });
		await page.locator(".rooms-sidebar-row", { hasText: "Elm" }).waitFor();
		await page.waitForTimeout(400);
		await page.route((url) => url.pathname.startsWith("/api/"), (route) => route.abort());
		await page.locator(".rooms-sidebar-row", { hasText: "Elm" }).click();
		await page.getByText("No connection right now. The room opens by itself once it is back.").waitFor();
		assert((await page.getByText(/no longer (available|here)|own service|restart exxperts/i).filter({ visible: true }).count()) === 0, "one wording says it");
		await page.unrouteAll({ behavior: "ignoreErrors" });
		await page.locator(`${ROOM} .topbar .title`).filter({ hasText: /^Elm$/ }).waitFor({ timeout: 15_000 });
		assert((await page.getByText(/No connection right now/).count()) === 0, "and the line is gone");
	});

	await row(page, "a room's chat and its unsent words outlive an archive and a restore", async () => {
		await openRoom(page, "Elm");
		await ask(page, "Which tree is this?", "It is an elm.");
		await box(page).fill("Not sent before the archive");
		await page.locator(".rooms-sidebar-row", { hasText: "Elm" }).hover();
		await page.getByRole("button", { name: "More for Elm" }).click();
		await page.getByRole("menuitem", { name: "Room settings" }).click();
		await page.locator(".settings-dialog-nav-item").filter({ hasText: "Archive or delete" }).click();
		await page.getByRole("dialog").getByRole("button", { name: "Archive", exact: true }).click();
		await waitUntil(async () => !JSON.stringify(await (await authedFetch(`${baseUrl}/api/persistent-agents`)).json()).includes('"Elm"'), "the room is archived");
		await page.getByText("Archived “Elm”.").waitFor();
		assert(await page.getByText("Elm is archived").count() === 0, "one notice says it, with its Undo");
		await page.locator(".archived-rooms-summary").click();
		const put = page.locator(`.archived-room-row[data-room-id="${ids.Elm}"]`);
		await put.locator(".archived-room-main").click();
		await put.getByRole("button", { name: "Restore" }).click();
		await page.locator(".rooms-sidebar-row", { hasText: "Elm" }).waitFor({ timeout: 20_000 });
		await openRoom(page, "Elm");
		await waitUntil(async () => (await box(page).inputValue()) === "Not sent before the archive", "the words are in its box");
		await page.locator(`${ROOM} .bubble`, { hasText: "It is an elm." }).waitFor();
		assert(await page.locator(`${ROOM} .empty-chat`).count() === 0, "its chat is there, so it isn't welcomed as a new room");
		await box(page).fill("");
	});

	await row(page, "a press anywhere in the message box's area puts the cursor in it", async () => {
		await box(page).fill("");
		const area = (await page.locator(`${ROOM} .composer-box`).boundingBox())!;
		// At its left edge the + stands in the line, 6 px in: the box's own edge is before it.
		for (const [where, x, y] of [["its middle", 0.5, 0.5], ["its lower half", 0.45, 0.85], ["its bottom edge", 0.5, 0.97], ["its left edge", 3 / area.width, 0.5]] as const) {
			await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
			await page.mouse.click(area.x + area.width * x, area.y + area.height * y);
			assert(await boxHasKeys(page), `the box has the keys after a press on ${where}`);
		}
	});

	await row(page, "Create a room and the finder give the keys back", async () => {
		await page.evaluate(() => { location.hash = "#/rooms"; });
		for (const opener of [page.locator(".rooms-sidebar-search"), page.locator(".sidebar").getByRole("button", { name: /new room|create a room/i }).first()]) {
			await opener.focus();
			await page.keyboard.press("Enter");
			await page.getByRole("dialog").waitFor();
			await page.waitForTimeout(150);
			await page.keyboard.press("Escape");
			await page.getByRole("dialog").waitFor({ state: "detached" });
			await waitUntil(() => opener.evaluate((el) => document.activeElement === el), "what opened it has the keys", 2_000);
		}
	});

	await row(page, "a room left at any moment of an answer holds that answer once and whole, and nothing else of it", async () => {
		// A line now and then, and a slow save: what comes while the room is saved on the way out stands long enough to be saved too.
		const story = Array.from({ length: 6 }, (_, n) => `Line ${n + 1} of the story about the harbour and its slipway.`).join("\n\n");
		await page.route(/\/threads\//, async (route) => {
			if (route.request().method() === "PUT") await new Promise((resolve) => setTimeout(resolve, 2_600));
			await route.continue().catch(() => {});
		});
		gateway.linePauseMs = 1_100;
		const wrong: string[] = [];
		const press = (name: string) => page.locator(".sidebar").getByText(name, { exact: true }).first().click();
		const opensElm = async () => {
			await press("Elm");
			await page.locator(`${ROOM} .topbar .title`).filter({ hasText: /^Elm$/ }).waitFor({ timeout: 20_000 });
			await page.locator(`${ROOM} .composer textarea:enabled`).waitFor();
		};
		const left = async (how: string, after: number, leave: () => Promise<unknown>) => {
			await opensElm();
			const words = `Left by ${how} after ${after} ms`;
			gateway.words.push(story);
			await box(page).fill(words);
			await sendFromBox(page);
			await mine(page, words).waitFor();
			await page.locator(`${ROOM} .transcript-turn`).last().locator(".bubble.answer").first().waitFor({ timeout: 20_000 });
			await page.waitForTimeout(after);
			await leave();
			const answers = () => {
				const dir = path.join(agentsRoot, ids.Elm!, "runtime", "threads");
				const items = fs.readdirSync(dir).filter((name) => name.endsWith(".json")).flatMap((name) => JSON.parse(fs.readFileSync(path.join(dir, name), "utf8")).items as Array<{ id: string; kind: string; text?: string }>);
				const asked = items.findIndex((item) => item.text === words);
				return asked < 0 ? [] : items.slice(asked + 1).filter((item) => item.kind === "assistant").map((item) => item.text ?? "");
			};
			await waitUntil(() => answers().some((text) => text.includes("Line 6 ")), `${words}: the answer is saved whole`);
			await opensElm();
			// A page saves what it shows a moment later.
			await page.waitForTimeout(1_500);
			const saved = answers(), shown = await page.locator(`${ROOM} .transcript-turn`).last().locator(".bubble.answer").allTextContents();
			if (saved.length !== 1 || saved[0]!.trim() !== story || shown.length !== 1) wrong.push(`${words}: saved ${JSON.stringify(saved.map((text) => text.slice(0, 60)))}, shown ${shown.length}`);
		};
		try {
			// The last of them: the answer ends while that save still runs.
			for (const after of [0, 700, 4_600]) await left("another room", after, () => press("Dogwood"));
			for (const after of [300]) await left("All rooms", after, () => press("All rooms"));
			await left("closing the page", 300, async () => { await page.goto("about:blank"); await page.goto(baseUrl); });
		} finally { gateway.linePauseMs = 0; }
		assert(wrong.length === 0, wrong.join("; "));
	});

	await row(page, "a room that writes says nothing of Thinking under its words as one leaves it", async () => {
		gateway.linePauseMs = 250;
		const wrong: string[] = [];
		for (const after of [200, 600, 1_000]) {
			await openRoom(page, "Hazel");
			gateway.words.push(LONG);
			await box(page).fill(`Left after ${after} ms`);
			await sendFromBox(page);
			const answer = turnOf(page, `Left after ${after} ms`).locator(".bubble.answer").first();
			await answer.waitFor({ timeout: 20_000 });
			await page.waitForTimeout(after);
			const film = page.evaluate(async () => {
				let left = 0;
				for (const began = performance.now(); performance.now() - began < 1_500; await new Promise(requestAnimationFrame)) {
					if ([...document.querySelectorAll(".transcript-turn:last-of-type")].some((turn) => turn.checkVisibility() && turn.querySelector(".bubble.answer p") && turn.closest(".messages")!.querySelector(".wk-lead"))) left += 1;
				}
				return left;
			});
			await page.locator(".sidebar").getByText("All rooms", { exact: true }).first().click();
			const pictures = await film;
			if (pictures > 0) wrong.push(`${pictures} pictures after ${after} ms`);
			await openRoom(page, "Hazel");
			await page.locator(".stop-btn").first().click();
			await page.locator(".stop-btn").waitFor({ state: "detached" });
		}
		gateway.linePauseMs = 0;
		assert(wrong.length === 0, `Thinking came up: ${wrong.join(", ")}`);
	});

	await row(page, "the door of a room shows that it works from one answer to the next one that waits", async () => {
		const told: string[] = [];
		await openRoom(page, "Cedar");
		gateway.linePauseMs = 250;
		// A message that is still on its way to the server as the answer ends.
		for (const before of [600, 300, 100]) {
			gateway.words.push(Array.from({ length: 8 }, (_, line) => `Line ${line + 1} of an answer.`).join("\n\n"), "The next answer.");
			await box(page).fill(`First, ${before}`);
			await sendFromBox(page);
			await page.locator(".stop-btn").waitFor();
			await page.locator(`${ROOM} .transcript-turn`).last().getByText("Line 8 ").waitFor({ timeout: 20_000 });
			await page.evaluate((id) => {
				const seen: string[] = (window as unknown as { lights: string[] }).lights = [];
				const eye = { look() {
					const now = document.querySelector(`.sidebar [data-room="${id}"] .room-mark`)?.classList.contains("is-answering") ? "works" : "dark";
					if (seen.at(-1) !== now) seen.push(now);
					requestAnimationFrame(eye.look);
				} };
				requestAnimationFrame(eye.look);
			}, ids.Cedar!);
			onTheWayMs = before;
			await box(page).fill(`Second, ${before}`);
			await box(page).press("Enter");
			await page.locator(`${ROOM} .transcript-turn`, { hasText: `Second, ${before}` }).getByText("The next answer.").waitFor({ timeout: 20_000 });
			await page.locator(".stop-btn").waitFor({ state: "detached" });
			onTheWayMs = 0;
			const seen = await page.evaluate(() => (window as unknown as { lights: string[] }).lights);
			if (seen.filter((one) => one === "works").length !== 1) told.push(`${before} ms: ${seen.join(", ")}`);
		}
		gateway.linePauseMs = 0;
		assert(told.length === 0, told.join("; "));
	});

	await row(page, "Thinking that comes late under a long answer is in view for who follows it", async () => {
		await openRoom(page, "Birch");
		gateway.linePauseMs = 60;
		gateway.words.push(LONG);
		await box(page).fill("One I read along");
		await sendFromBox(page);
		await turnOf(page, "One I read along").getByText("Paragraph 20 ").waitFor({ timeout: 20_000 });
		// Down to its end, where the view goes along with it: once more where a line landed under it in the same moment.
		await page.locator(`${ROOM} .messages`).hover();
		await waitUntil(async () => {
			await page.mouse.wheel(0, 20_000);
			await page.waitForTimeout(300);
			return await page.locator(`${ROOM} .messages`).evaluate((chat) => chat.scrollHeight - chat.clientHeight - chat.scrollTop <= 1);
		}, "the view goes along with the answer");
		const ends = endHeld = [];
		await page.locator(`${ROOM} .messages .wk-lead`).waitFor({ timeout: 20_000 });
		await page.waitForTimeout(300);
		const under = await page.locator(`${ROOM} .messages`).evaluate((chat) => Math.round(chat.querySelector(".wk-lead")!.getBoundingClientRect().bottom - chat.getBoundingClientRect().bottom));
		endHeld = null;
		gateway.linePauseMs = 0;
		for (const goOn of ends as Array<() => void>) goOn();
		await page.locator(".stop-btn").waitFor({ state: "detached" });
		assert(under <= 0, `it stands ${under} px under what one sees`);
	});

	await row(page, "a task just made in a room stands on Scheduled from its first picture on", async () => {
		const scheduled = page.locator(".sidebar").getByText("Scheduled", { exact: true }).first();
		// Seen once while no room has a task.
		await scheduled.click();
		await page.locator(".sched-ideas").waitFor();
		await openRoom(page, "Birch");
		gateway.legs.push([{ name: "suggest_task", arguments: { name: "Weekly tip", instructions: "Give me one tip for the garden.", repeat: "week", days: ["Sun"], time: "18:14" } }]);
		await ask(page, "One tip each Sunday, please", "Press Create to set it.");
		await page.locator(ROOM).getByRole("button", { name: "Create", exact: true }).click();
		await page.locator(ROOM).getByRole("button", { name: "Create", exact: true }).waitFor({ state: "detached" });
		await page.waitForTimeout(700);
		// Reading them anew takes a moment.
		await page.route(/scheduled-tasks|schedules$/, async (route) => { await new Promise((resolve) => setTimeout(resolve, 400)); await route.continue().catch(() => {}); });
		const film = page.evaluate(async () => {
			const seen: string[] = [];
			for (const began = performance.now(); performance.now() - began < 1_200; await new Promise(requestAnimationFrame)) {
				const lists = document.querySelector(".sched-column");
				const now = !lists ? "the room" : lists.querySelector(".sched-ideas") ? "the empty page" : lists.querySelector(".task-row") ? "the task" : "nothing";
				if (seen.at(-1) !== now) seen.push(now);
			}
			return seen;
		});
		await scheduled.click();
		const seen = await film;
		assert(seen.join() === "the room,the task", `one after the other: ${seen.join(", ")}`);
	});

	await row(page, "a room that works says so in the list and on All rooms all the while one leaves it", async () => {
		// The list is read a while later.
		await page.route(/\/api\/persistent-agents$/, async (route) => { await new Promise((resolve) => setTimeout(resolve, 700)); await route.continue().catch(() => {}); });
		gateway.linePauseMs = 300;
		const told: string[] = [];
		for (const [from, to] of [["Cedar", "Dogwood"], ["Birch", "All rooms"]] as const) {
			await page.locator(".sidebar").getByText(from, { exact: true }).first().click();
			await page.locator(`${ROOM} .topbar .title`).filter({ hasText: new RegExp(`^${from}$`) }).waitFor({ timeout: 20_000 });
			gateway.words.push(LONG);
			await box(page).fill(`On the way to ${to}`);
			await sendFromBox(page);
			await turnOf(page, `On the way to ${to}`).locator(".bubble.answer").first().waitFor({ timeout: 20_000 });
			await page.evaluate(([id, name]) => {
				const seen: string[] = (window as unknown as { lights: string[] }).lights = [];
				const eye = { look() {
					// Its door in the list, and its tile where All rooms shows.
					const doors = [document.querySelector(`.sidebar [data-room="${id}"] .room-mark`), ...[...document.querySelectorAll(".persistent-agent-card")].filter((tile) => tile.querySelector("h2")?.textContent?.includes(name!)).map((tile) => tile.querySelector(".room-mark"))];
					const now = doors.map((door) => (door?.classList.contains("is-answering") ? "works" : "dark")).join();
					if (seen.at(-1) !== now) seen.push(now);
					requestAnimationFrame(eye.look);
				} };
				requestAnimationFrame(eye.look);
			}, [ids[from]!, from]);
			await page.locator(".sidebar").getByText(to, { exact: true }).first().click();
			await page.waitForTimeout(2_000);
			const seen = await page.evaluate(() => (window as unknown as { lights: string[] }).lights);
			if (seen.some((one) => one.includes("dark"))) told.push(`${to}: ${seen.join(" | ")}`);
		}
		gateway.linePauseMs = 0;
		assert(told.length === 0, told.join("; "));
	});

	assert(errors.length === 0, `the page threw: ${errors.join(" / ")}`);
	await closeContext(context);
	assert(failures.length === 0, `${failures.length} failed: ${failures.join("; ")}`);
	console.log("room send place ui smoke passed");
} finally {
	await closeBrowser(browser);
	await stopSmokeServer(server);
	gateway.server.close();
	fs.rmSync(home, { recursive: true, force: true });
}
