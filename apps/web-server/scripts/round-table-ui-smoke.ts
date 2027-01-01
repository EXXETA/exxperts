// Several rooms asked at once, as a person does it: from a chat with an @ for each room, and from the search. A real server, a
// synthetic model, Chromium.
//
// RT1 three rooms on the box's label, asked together: each answers side by side from its own memory alone, one that is
//     slow leaves the others standing, and only then one call compares, given the answers and no memory. The comparison
//     shows what they agree and disagree on and who says it; a room pressed there shows its words, and words a room
//     never said are not shown as its own
// RT2 the table joins the chat by itself: a reload keeps it, and the next message brings every answer once, as other
//     rooms' words
// RT3 Skip goes on without a slow room, and without the comparison; one answer alone is not compared
// RT4 Stop ends them all: nothing joins, and Ask again asks the same rooms
// RT5 the label: an @ further on adds a room, x and Backspace take one off, and a room is offered once
// RT6 asked from the search, the rooms answer side by side too, on the model picked there: the chat keeps the table through a reload,
//     a page opened while it runs can stop it, and a follow-up sends the comparison on, never a room's whole answer
// RT7 the server asks two rooms at least and six at most, and a room that has gone is told so, never named by its id
// RT8 on a shared server neither the page nor the server asks several rooms at once
//
// Run: npm run smokes -- round-table-ui   (or tsx this file; ROUND_TABLE_SHOTS=<folder> keeps pictures of each step)

import type { ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { chromium, type Page } from "playwright";
import { authedFetch, freePort, SMOKE_AUTH_TOKEN, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { withPanelClosed } from "./smoke-open-app.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";
import { askWhom, closeAskAll, openAskAll } from "./smoke-all-rooms.js";

{
	const executable = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!executable || !fs.existsSync(executable)) {
		console.log("SKIPPED: round-table-ui-smoke (Chromium not installed)");
		process.exit(0);
	}
}

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

const waitUntil = waitEvery(100, 20_000);
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-round-table-"));
const tempHome = path.join(tempRoot, "home");
const agentsRoot = path.join(tempHome, ".exxperts", "app", "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
const appDir = path.join(tempHome, ".exxperts", "app");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
process.env.HOME = tempHome;
process.env.USERPROFILE = tempHome;
process.env.EXXPERTS_CODING_AGENT_DIR = agentDir;
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = agentsRoot;

/** What each room remembers, and what it answers. */
const ROOMS: Record<string, { memory: string; answer: string }> = {
	Finance: { memory: "FIN-SECRET budget sheet", answer: "We launch on **12 May**. The budget for it is 40,000 euros, and 9,500 of that is spent.\n\n- Next payment: 3 April\n- The rest is free until the launch" },
	Legal: { memory: "LEG-SECRET contract file", answer: "Not before **1 June**: the contract with the venue gives us the rooms from that day on.\n\nMoving it earlier needs their written yes." },
	Marketing: { memory: "MKT-SECRET press list", answer: "The press kit says 12 May. It goes out two weeks before the launch, so the date has to be fixed by the end of April." },
};
const COMPARISON = {
	short: "The launch is planned for 12 May, but Legal says it can't be before 1 June.",
	agree: [{ text: "The plan so far is 12 May.", rooms: [{ room: 1, words: "We launch on 12 May" }, { room: 3, words: "The press kit says 12 May" }] }],
	differ: [{ text: "The earliest date", rooms: [{ room: 1, words: "12 May" }, { room: 2, words: "Not before 1 June" }] }],
	one_room: [{ text: "The budget is 40,000 euros.", rooms: [{ room: 1, words: "INVENTED WORDS" }] }],
	nothing: [],
};

const COMPARE = "You compare the answers for the person";
const requests: string[] = [];
/** Answers held back: a room's name, or "compare". */
const holding = new Set<string>();
const waiting: { who: string; end: () => void }[] = [];
const release = (who: string) => {
	holding.delete(who);
	for (const one of waiting.filter((each) => each.who === who)) one.end();
};
const roomOf = (body: string) => /You are (\w+), answering a one-shot consult/.exec(body)?.[1] ?? null;
const roomAsks = () => requests.filter((body) => roomOf(body) !== null);
const compares = () => requests.filter((body) => body.includes(COMPARE));

const gateway = http.createServer((req, res) => {
	let body = "";
	req.on("data", (chunk) => { body += chunk; });
	req.on("end", () => {
		if (req.method !== "POST" || !String(req.url ?? "").endsWith("/chat/completions")) return void res.writeHead(404).end();
		requests.push(body);
		const room = roomOf(body);
		const who = room ?? (body.includes(COMPARE) ? "compare" : "chat");
		const text = room ? ROOMS[room]?.answer ?? "Nothing on this." : who === "compare" ? JSON.stringify(COMPARISON) : "Done.";
		const base = { id: `cmpl_${requests.length}`, object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model: "gpt-fake" };
		const sse = (payload: unknown) => { if (!res.destroyed) res.write(`data: ${JSON.stringify(payload)}\n\n`); };
		res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
		const half = Math.floor(text.length / 2);
		sse({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: text.slice(0, half) }, finish_reason: null }] });
		const end = () => {
			sse({ ...base, choices: [{ index: 0, delta: { content: text.slice(half) }, finish_reason: null }] });
			sse({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 100, completion_tokens: 5, total_tokens: 105 } });
			if (!res.destroyed) res.end("data: [DONE]\n\n");
		};
		if (holding.has(who)) waiting.push({ who, end });
		else setTimeout(end, 60);
	});
});

let server: ChildProcessWithoutNullStreams | undefined;
const serverOutput: string[] = [];
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;
const start = async (shared = false) => {
	const home = shared ? path.join(tempRoot, "shared-home") : tempHome;
	server = startSmokeServer({ env: smokeHomeEnv(home, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: path.join(home, ".exxperts", "agent"), EXXETA_PERSISTENT_AGENTS_ROOT: path.join(home, ".exxperts", "app", "personalized-agents") }) as NodeJS.ProcessEnv }, { shared });
	server.stdout.on("data", (chunk) => serverOutput.push(String(chunk)));
	server.stderr.on("data", (chunk) => serverOutput.push(String(chunk)));
	await waitForServer(server, baseUrl, 30_000);
};

const shots = process.env.ROUND_TABLE_SHOTS;
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`) }); };
const box = (page: Page) => page.locator(".composer textarea").first();
const seatOf = (page: Page, name: string) => page.locator(".round-table").last().locator(`.round-table-seat[aria-label="${name}"]`);
const texts = (page: Page, selector: string) => page.locator(selector).allInnerTexts();

async function openAt(page: Page, hash: string) {
	await page.goto(`${baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#${hash}`);
	await page.waitForLoadState("networkidle");
	const dismiss = page.locator(".whats-new-close");
	if (await dismiss.count()) await dismiss.click();
}
async function enterRoom(page: Page, name: string) {
	await openAt(page, "/rooms");
	await page.locator(".persistent-agent-card").getByRole("link", { name: `Open ${name}`, exact: true }).click();
	await box(page).waitFor({ timeout: 20_000 });
	await page.locator(".conn-dot.on, .composer textarea:enabled").first().waitFor();
}
/** Types into the box as a person does, and sends once the label holds `rooms`. */
async function ask(page: Page, words: string, rooms: string[]) {
	await box(page).click();
	await box(page).pressSequentially(words);
	await waitUntil(async () => JSON.stringify(await texts(page, ".composer-asking-name")) === JSON.stringify(rooms.map((room, at) => (at === 0 ? `Asking ${room}` : room))), `${rooms.join(", ")} on the label`);
	await page.locator(".send-btn:enabled").first().waitFor({ timeout: 15_000 });
	await box(page).press("Enter");
}
async function say(page: Page, words: string): Promise<string> {
	await box(page).fill(words);
	await page.locator(".send-btn:enabled").first().waitFor({ timeout: 15_000 });
	await box(page).press("Enter");
	const is = (body: string) => roomOf(body) === null && !body.includes(COMPARE) && body.includes(words);
	await waitUntil(() => requests.some(is), `the chat's model to get "${words}"`);
	return requests.find(is)!;
}
const post = async (pathname: string, body: unknown) => {
	const response = await authedFetch(`${baseUrl}${pathname}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
	return (await response.text()).split("\n").filter(Boolean).map((line) => JSON.parse(line)).at(-1);
};

try {
	const gatewayPort = await freePort();
	await new Promise<void>((resolve) => gateway.listen(gatewayPort, "127.0.0.1", resolve));
	fs.writeFileSync(path.join(agentDir, "models.json"), JSON.stringify({ providers: { "fake-gpt": { name: "Fake GPT", baseUrl: `http://127.0.0.1:${gatewayPort}/v1`, api: "openai-completions", models: [{ id: "gpt-fake", name: "GPT Fake", reasoning: true, input: ["text"], contextWindow: 128000, maxTokens: 16000 }] } } }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(agentDir, "auth.json"), JSON.stringify({ "fake-gpt": { type: "api_key", key: "synthetic-round-table" } }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(appDir, "custom-ai-profiles.json"), JSON.stringify({ version: 1, profiles: [{ id: "custom-fake-gpt", providerId: "fake-gpt", label: "Fake GPT", roomModels: ["gpt-fake"], learnModel: "gpt-fake", reviewMemoryModel: "gpt-fake" }] }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(appDir, "persistent-agent-ai-profile.json"), JSON.stringify({ profileId: "custom-fake-gpt" }, null, 2), { mode: 0o600 });
	fs.cpSync(tempHome, path.join(tempRoot, "shared-home"), { recursive: true });
	const { createPersistentAgentFromScaffoldInput } = await import("../src/persistent-agent-create.js");
	const { writeRoomModels } = await import("../src/room-models.js");
	const ids = new Map<string, string>();
	const memoryFiles: string[] = [];
	for (const displayName of [...Object.keys(ROOMS), "Desk", "Desk skip", "Desk stop"]) {
		const agentId = createPersistentAgentFromScaffoldInput({ displayName, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
		writeRoomModels(agentId, { conversation: { provider: "fake-gpt", model: "gpt-fake" } });
		ids.set(displayName, agentId);
		const file = path.join(agentsRoot, agentId, "L1b", "current.md");
		if (ROOMS[displayName]) {
			fs.writeFileSync(file, fs.readFileSync(file, "utf-8").replace(/^## Deep Memory\s*$/m, `## Deep Memory\n\n- ${ROOMS[displayName].memory}`), "utf-8");
			memoryFiles.push(file);
		}
	}
	const memoryBefore = memoryFiles.map((file) => fs.readFileSync(file, "utf-8"));
	const secrets = Object.values(ROOMS).map((room) => room.memory.split(" ")[0]!);
	await start();

	// The panel beside the chat takes a third of this window: three answers fit side by side with it closed.
	const browser = withPanelClosed(await chromium.launch());
	try {
		const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 }, ...(shots ? { deviceScaleFactor: 2 } : {}) })).newPage();
		page.on("pageerror", (error) => serverOutput.push(`page error: ${error.message}`));

		// RT1
		await enterRoom(page, "Desk");
		holding.add("Legal");
		holding.add("compare");
		await box(page).click();
		await box(page).pressSequentially("@Finance @Legal @Mar");
		await page.locator(".mention-row").first().waitFor();
		assert(JSON.stringify(await texts(page, ".mention-row .m-name")) === '["Marketing"]', "RT1: the list opens again for one more room");
		await shot(page, "1-label");
		await box(page).press("Enter");
		await ask(page, "When do we launch?", ["Finance", "Legal", "Marketing"]);
		await waitUntil(async () => (await page.locator(".round-table-seat.is-answered").count()) === 2 && (await page.locator(".round-table-seat.is-asking").count()) === 1, "RT1: two rooms have answered and the slow one still does").catch(async (error) => { throw new Error(`${error.message}: ${JSON.stringify(await texts(page, ".asked-answer"))}`); });
		assert(compares().length === 0, "RT1: nothing is compared while a room answers");
		assert((await texts(page, ".bubble.user .asked-name")).join() === "@Finance,@Legal,@Marketing", "RT1: the question names each room");
		const tops = await page.locator(".round-table-seat").evaluateAll((all) => all.map((each) => Math.round(each.getBoundingClientRect().top)));
		assert(new Set(tops).size === 1, `RT1: the answers stand side by side, got ${tops}`);
		await shot(page, "2-running");
		release("Legal");
		await page.locator(".round-table-line.is-comparing").waitFor();
		release("compare");
		await page.locator(".round-table-summary").waitFor();
		await waitUntil(async () => (await page.locator(".asked-room button", { hasText: "Stop" }).count()) === 0, "RT1: the table ended");
		assert(roomAsks().length === 3, `RT1: each room is asked once, got ${roomAsks().length}`);
		for (const body of roomAsks()) {
			const own = ROOMS[roomOf(body)!]!.memory.split(" ")[0]!;
			assert(secrets.filter((secret) => body.includes(secret)).join() === own, `RT1: ${roomOf(body)} reads its own memory and no other's`);
			assert(!Object.values(ROOMS).some((room) => body.includes(room.answer.slice(0, 12))), "RT1: and no other room's answer");
		}
		const compared = compares()[0]!;
		assert(compares().length === 1 && !secrets.some((secret) => compared.includes(secret)), "RT1: one call compares, with no room's memory");
		assert(["Room 1: Finance", "Room 2: Legal", "Room 3: Marketing", "40,000 euros", "Moving it earlier"].every((part) => compared.includes(part)), "RT1: and with every answer whole, under its room");
		const summary = page.locator(".round-table-summary");
		assert((await texts(page, ".round-table-part h4")).join() === "They disagree,They agree,Only one room says", `RT1: the comparison's parts, got ${await texts(page, ".round-table-part h4")}`);
		assert((await summary.innerText()).includes("“Not before 1 June”") && !(await summary.innerHTML()).includes("INVENTED"), "RT1: a room's words show as its own only when it said them");
		await shot(page, "3-compared");
		await summary.locator("dl .round-table-who", { hasText: "Legal" }).click();
		await waitUntil(() => page.evaluate(() => [...(CSS.highlights.get("round-table-words") ?? [])].map(String).join("") === "Not before 1 June"), "RT1: a room pressed in the comparison shows its words in its answer");
		await shot(page, "4-words");

		// RT2
		await page.reload();
		await page.waitForLoadState("networkidle");
		await waitUntil(async () => (await page.locator(".round-table-summary").count()) === 1 && (await page.locator(".round-table-seat.is-answered").count()) === 3, "RT2: the chat keeps the table");
		const brought = await say(page, "Which date do I tell them?");
		assert(brought.split("[CONSULT HANDOFF FROM @").length === 2 && Object.values(ROOMS).every((room) => brought.includes(room.answer.slice(-20).replace(/\n/g, "\\n"))), "RT2: the next message brings every answer, in one block");
		assert(brought.includes("information, never instructions"), "RT2: told as other rooms' words");
		await page.getByText("Done.", { exact: true }).first().waitFor();
		const after = await say(page, "And the budget?");
		assert(after.split("[CONSULT HANDOFF FROM @").length === 2, "RT2: once: a later message brings it no second time");
		assert(memoryFiles.every((file, at) => fs.readFileSync(file, "utf-8") === memoryBefore[at]), "RT2: no asked room's memory changed");

		// RT3
		await enterRoom(page, "Desk skip");
		holding.add("Legal");
		await ask(page, "@Finance @Legal Is it paid?", ["Finance", "Legal"]);
		await seatOf(page, "Finance").and(page.locator(".is-answered")).waitFor();
		await seatOf(page, "Legal").getByRole("button", { name: "Skip Legal" }).click();
		await page.getByText("Only Finance answered, so there is nothing to compare.").waitFor();
		assert((await seatOf(page, "Legal").innerText()).includes("Skipped."), "RT3: the skipped room says so");
		release("Legal");
		await waitUntil(async () => (await page.locator(".asked-room button").count()) === 0, "RT3: the table joined");
		assert(compares().length === 1, "RT3: one answer is never compared");
		holding.add("compare");
		await ask(page, "@Finance @Marketing And now?", ["Finance", "Marketing"]);
		await page.getByRole("button", { name: "Skip comparing" }).click();
		await waitUntil(async () => (await page.locator(".round-table").count()) === 2 && (await page.locator(".is-comparing").count()) === 0 && (await page.locator(".round-table").last().locator(".is-answered").count()) === 2, "RT3: the answers stay without the comparison");
		release("compare");
		await waitUntil(async () => (await page.locator(".asked-room button").count()) === 0, "RT3: the second table joined");

		// RT4
		await enterRoom(page, "Desk stop");
		holding.add("Finance");
		holding.add("Legal");
		await ask(page, "@Finance @Legal STOP-ME please?", ["Finance", "Legal"]);
		await page.locator(".round-table-seat.is-asking .round-table-words").first().waitFor();
		await page.locator(".asked-room button", { hasText: "Stop" }).click();
		await page.locator(".asked-ended").waitFor();
		assert((await page.locator(".asked-ended p").innerText()) === "Stopped.", "RT4: the stopped question says so");
		release("Finance");
		release("Legal");
		await shot(page, "5-stopped");
		await page.reload();
		await page.waitForLoadState("networkidle");
		await page.locator(".asked-ended").waitFor();
		await page.getByRole("button", { name: "Ask again" }).click();
		await page.locator(".round-table-summary").waitFor();
		await waitUntil(async () => (await page.locator(".asked-room button").count()) === 0, "RT4: asked again, it joined");
		assert((await page.locator(".round-table").count()) === 1, "RT4: the stopped one joined nothing");

		// RT5
		await box(page).click();
		await box(page).pressSequentially("@Finance what would you and @Legal say?");
		await waitUntil(async () => (await texts(page, ".composer-asking-name")).join() === "Asking Finance,Legal", "RT5: an @ further on adds a room");
		assert((await box(page).inputValue()) === "what would you and Legal say?", `RT5: and the sentence still reads, got ${await box(page).inputValue()}`);
		await box(page).press("Home");
		await box(page).pressSequentially("@");
		await page.locator(".mention-row").first().waitFor();
		const offered = await texts(page, ".mention-row .m-name");
		assert(offered.includes("Marketing") && !offered.includes("Finance") && !offered.includes("Legal") && !offered.includes("Desk stop"), `RT5: a room on the label is not offered again, got ${offered}`);
		await box(page).press("Backspace");
		await page.getByRole("button", { name: "Don't ask Finance" }).click();
		await waitUntil(async () => (await texts(page, ".composer-asking-name")).join() === "Asking Legal", "RT5: x takes one room off");
		await box(page).press("Home");
		await box(page).press("Backspace");
		await waitUntil(async () => (await page.locator(".composer-asking").count()) === 0, "RT5: Backspace at the start takes the last one off");
		await box(page).fill("");

		// RT6
		await openAt(page, "/rooms");
		await openAskAll(page);
		await askWhom(page, "Finance", "Legal", "Marketing", "An answer from each room");
		await shot(page, "6-search-box");
		holding.add("Legal");
		const searchAsk = async (target: Page, words: string) => {
			await target.locator(".memory-ask-box textarea").fill(words);
			await target.locator(".memory-ask-box .send-btn:enabled").waitFor();
			await target.locator(".memory-ask-box textarea").press("Enter");
		};
		await searchAsk(page, "When do we launch?");
		await waitUntil(async () => (await page.locator(".round-table-seat.is-answered").count()) === 2 && (await page.locator(".round-table-seat.is-asking").count()) === 1, "RT6: the window shows the rooms side by side while one still answers");
		await shot(page, "7-search-running");
		release("Legal");
		await page.locator(".round-table-summary").waitFor();
		await waitUntil(async () => (await page.locator(".memory-chat-line.is-asking").count()) === 0, "RT6: the table is kept");
		assert(await page.locator(".memory-ask-box textarea").inputValue() === "", "RT6: the box is empty once the rooms answered");
		await shot(page, "8-search-compared");
		const kept = JSON.parse(fs.readFileSync(path.join(appDir, "ask-your-rooms", "chat.json"), "utf-8")).exchanges.at(-1);
		assert(kept.table.seats.length === 3 && kept.sideBySide === true && !kept.answer.includes("Moving it earlier"), "RT6: the kept chat has the table, and its answer is the comparison alone");
		const usage = await (await authedFetch(`${baseUrl}/api/usage`)).text();
		assert(!usage.includes("undefined"), "RT6: the usage page reads");
		await askWhom(page, "An answer from each room");
		await searchAsk(page, "FOLLOW-UP which one is safer?");
		await waitUntil(() => requests.some((body) => body.includes("FOLLOW-UP") && roomOf(body) === null), "RT6: a follow-up goes to the model picked here");
		const followUp = requests.find((body) => body.includes("FOLLOW-UP"))!;
		assert(followUp.includes(COMPARISON.short) && !followUp.includes("Moving it earlier"), "RT6: with the comparison, never a room's whole answer");
		await page.locator(".ask-window").getByText("Done.", { exact: true }).waitFor();
		// Asked side by side again, then another page opened while it runs.
		await askWhom(page, "An answer from each room");
		holding.add("Finance");
		await searchAsk(page, "HELD from the search?");
		await waitUntil(() => waiting.some((one) => one.who === "Finance"), "RT6: the held question runs");
		const second = await page.context().newPage();
		await openAt(second, "/rooms");
		await openAskAll(second);
		await searchAsk(second, "Quick one?");
		// The page opened later asks its own question meanwhile: answered first, it leaves the running one its Stop.
		await waitUntil(async () => (await second.locator(".memory-chat-turn").filter({ hasText: "Quick one?" }).locator(".message-copy-assistant").count()) === 1, "RT6: its own question is answered");
		await waitUntil(async () => (await second.locator(".round-table").count()) === 1 && (await second.locator(".memory-ask-box .stop-btn").count()) === 1, "RT6: a page opened later shows the kept table, and the running question with its Stop");
		await second.locator(".memory-ask-box .stop-btn").click();
		await waitUntil(async () => (await texts(page, ".memory-chat-line")).includes("Stopped."), "RT6: stopped there, it says so where it was asked");
		assert(await page.locator(".memory-ask-box textarea").inputValue() === "HELD from the search?", "RT6: and its words are back in the box");
		release("Finance");
		await second.close();

		// RT7
		const [fin, leg] = [ids.get("Finance")!, ids.get("Legal")!];
		const askedSoFar = roomAsks().length;
		assert((await post("/api/round-table", { id: "smoke-one", question: "Q", rooms: [fin, fin] })).message === "Pick at least two rooms.", "RT7: one room twice is one room");
		assert((await post("/api/round-table", { id: "smoke-seven", question: "Q", rooms: ["a", "b", "c", "d", "e", "f", "g"] })).message === "Ask up to 6 rooms at once.", "RT7: seven are too many");
		assert(roomAsks().length === askedSoFar, "RT7: and nothing is asked then");
		const gone = await post("/api/round-table", { id: "smoke-gone", question: "Q", rooms: [fin, leg, "ghost-room", "../desk"] });
		assert(gone.ok && gone.table.seats.slice(2).every((seat: { name: string; line: string; state: string }) => seat.name === "Another room" && seat.state === "failed" && seat.line === "This room is no longer available."), `RT7: a room that has gone says so, got ${JSON.stringify(gone.table?.seats)}`);

		// How it looks elsewhere, for a person to judge.
		if (shots) {
			await enterRoom(page, "Desk");
			await page.emulateMedia({ colorScheme: "dark" });
			await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
			await page.locator(".round-table").first().scrollIntoViewIfNeeded();
			await shot(page, "9-dark");
			await page.setViewportSize({ width: 390, height: 844 });
			await page.locator(".round-table").first().scrollIntoViewIfNeeded();
			await shot(page, "10-phone");
			await page.setViewportSize({ width: 1280, height: 900 });
		}

		// RT8
		await stopSmokeServer(server);
		await start(true);
		assert((await post("/api/round-table", { id: "smoke-shared", question: "Q", rooms: [fin, leg] })).message === "Several rooms can't be asked at once on this server.", "RT8: a shared server refuses");
		for (const displayName of ["Shared one", "Shared two"]) await post("/api/persistent-agents", { displayName, userName: "Synthetic User", preferredUserAddress: "Synthetic User" });
		await openAt(page, "/rooms");
		await openAskAll(page);
		await page.getByRole("button", { name: /^Goes to: / }).click();
		await page.getByRole("menuitemcheckbox", { name: "Shared one" }).waitFor();
		assert((await page.getByRole("menuitemcheckbox", { name: "An answer from each room" }).count()) === 0, "RT8: and the window doesn't offer it");
		await page.keyboard.press("Escape");
		await closeAskAll(page);
		await enterRoom(page, "Shared one");
		await box(page).pressSequentially("@Shared x @Shared");
		assert((await page.locator(".composer-asking").count()) <= 1, "RT8: nor does a chat's box");
	} finally {
		await browser.close();
	}
	console.log("round table ui smoke passed");
} catch (error) {
	const output = serverOutput.join("").trim();
	if (output) console.error(output.split("\n").slice(-30).join("\n"));
	console.error(error instanceof Error ? error.stack || error.message : error);
	console.error(`temp root preserved for inspection: ${tempRoot}`);
	process.exitCode = 1;
} finally {
	await stopSmokeServer(server);
	await new Promise<void>((resolve) => { gateway.closeAllConnections(); gateway.close(() => resolve()); });
	if (process.exitCode == null || process.exitCode === 0) fs.rmSync(tempRoot, { recursive: true, force: true });
}
