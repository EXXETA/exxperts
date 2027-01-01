// Notes from a recording in the page, against the real server and a synthetic gateway. What understands speech is stood in
// for, as no test machine has it: the script says what was heard, and writes it where the server would.
//
// Nothing is sent before the person says so; the notes are corrected, those who spoke named and counted; only then they are
// a file, a line in the chat and notes in the room's memory; a mail is only proposed; a browser without the desktop app
// adds a recording as a file; and notes of a call, which an earlier version listened to, still open.
//
// Run: npm run smokes -- call-notes-ui
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page, type WebSocketRoute } from "playwright";
import { openAppHome } from "./smoke-open-app.js";
import { closeBrowser, closeContext } from "./smoke-close-context.js";
import { keptPort, SMOKE_AUTH_HEADERS, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { roomReady, waitEvery, watchRoomReady } from "./smoke-wait.js";

const waitUntil = waitEvery(50, 15_000);
function assert(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(message); }
const same = (got: unknown, wanted: unknown, message: string) => assert(JSON.stringify(got) === JSON.stringify(wanted), `${message}: got ${JSON.stringify(got)}, wanted ${JSON.stringify(wanted)}`);

if (!fs.existsSync(chromium.executablePath() || "")) {
	console.log("call notes ui smoke skipped (Chromium not installed)");
	process.exit(0);
}

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const port = await keptPort(), baseUrl = `http://127.0.0.1:${port}`;
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-call-notes-ui-")), tempHome = path.join(tempRoot, "home");
const appDir = path.join(tempHome, ".exxperts", "app"), agentsRoot = path.join(appDir, "personalized-agents"), agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });
const store = await import("../src/call-notes/store.js");
type SaidLine = import("../src/call-notes/shapes.js").SaidLine;

const ROOM = "New café", OTHER = "Garden";
const NOTES = { title: "Opening the café", summary: "The kitchen is ready on 12 March. Person 2 trains two people in it.", decisions: ["The café opens on Saturday, 21 March.", "The music may cost 600 euros."], todos: [{ what: "Order the flour", who: "Person 2", by: "Friday" }, { what: "Send the invitations", who: "Robin", by: "Monday" }], open: ["Is a permit needed?"] };
const SAID: SaidLine[] = [
	{ id: 1, who: "all", person: 1, at: 2, text: "Then we open on Saturday." },
	{ id: 2, who: "all", person: 1, at: 5, text: "I'll send the invitations." },
	{ id: 3, who: "all", person: 2, at: 8, text: "And I order the flour. I have to train two people first." },
];

/** What an answer of the AI waits for. */
let mayAnswer: Promise<unknown> = Promise.resolve();
/** What the AI was asked for notes, and what it answers; null fails. */
const written: string[] = [];
let answer: string | null = JSON.stringify(NOTES);
const gateway = http.createServer((req, res) => {
	let raw = "";
	req.on("data", (chunk) => { raw += chunk; });
	req.on("end", async () => {
		const body = JSON.parse(raw || "{}"), all = JSON.stringify(body.messages ?? []);
		const isNotes = all.includes("You write the notes of a");
		if (isNotes) written.push(all);
		if (isNotes) await mayAnswer;
		if (isNotes && answer === null) { res.writeHead(400, { "content-type": "application/json" }).end('{"error":{"message":"made up"}}'); return; }
		const sse = (delta: unknown, finish: string | null) => res.write(`data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", created: 1, model: body.model, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
		res.writeHead(200, { "content-type": "text/event-stream" });
		sse({ role: "assistant", content: isNotes ? answer : "Noted." }, null);
		sse({}, "stop");
		res.end("data: [DONE]\n\n");
	});
});

let server: ChildProcessWithoutNullStreams | undefined, browser: Browser | undefined, passes = 0;
const serverOutput: string[] = [], failures: string[] = [], roomIds = new Map<string, string>();
const folder = (room: string, ...more: string[]) => path.join(agentsRoot, roomIds.get(room)!, ...more);
const waiting = (room = ROOM) => store.listNotes(roomIds.get(room)!);

type Call = { page: Page; frames(): number; told: string[]; begins(): Promise<unknown>; open(): number };

async function openRoom({ desktop = true, /** What was said in it. */ says = SAID, /** The server says that it can't be read after all. */ fails = false, /** It is never read further than its first second. */ stays = false, /** So long the last words take, and the server says how far it is meanwhile. */ late = 0 } = {}): Promise<Call> {
	const context = await browser!.newContext({ viewport: { width: 1280, height: 900 }, permissions: ["clipboard-read", "clipboard-write"] });
	await context.addInitScript("globalThis.__name = (one) => one;");
	if (desktop) await context.addInitScript(() => { (window as any).exxpertsShell = { rooms: { tell: () => {} } }; });
	const told: string[] = [], streams = new Set<WebSocketRoute>();
	let frames = 0;
	/** The real server has the notes written in the same moment; here the page waits for it. */
	let begins: Promise<unknown> = Promise.resolve();
	await context.route("**/call-notes", async (route) => { await begins; await route.continue(); });
	await context.routeWebSocket(/\/ws\/call-notes/, (ws) => {
		const asked = new URL(ws.url()).searchParams, room = asked.get("room")!, id = store.beginNotes(room, { from: "recording", file: asked.get("recording")!, told: [asked.get("told")!] });
		for (const line of says) store.addSaid(room, id, line);
		streams.add(ws);
		ws.onMessage((message) => {
			if (typeof message !== "string") { frames += 1; return; }
			told.push(JSON.parse(message).type);
			if (told.at(-1) === "drop") store.dropNotes(room, id);
			if (told.at(-1) !== "stop") return;
			const ends = () => {
				clearInterval(tells);
				streams.delete(ws);
				store.changeNotes(room, id, { seconds: 95 });
				if (store.readNotes(room, id)!.said.length === 0) store.dropNotes(room, id);
				else begins = fetch(`${baseUrl}/api/persistent-agents/${room}/call-notes/${id}/write`, { method: "POST", headers: SMOKE_AUTH_HEADERS });
				void ws.close();
			};
			if (!late) return ends();
			begins = new Promise((resolve) => setTimeout(() => { ends(); resolve(begins); }, late));
		});
		/** It says how far it is, also while the last words are understood. */
		const tells = setInterval(() => { if (streams.has(ws)) ws.send(JSON.stringify({ type: "at", seconds: stays ? Math.min(1, frames / 10) : frames / 10 })); }, 100);
		ws.onClose(() => { clearInterval(tells); streams.delete(ws); });
		ws.send(JSON.stringify(fails ? { type: "error", code: "error", message: "The voice stopped unexpectedly. Try again." } : { type: "ready", id }));
		if (fails) { store.dropNotes(room, id); void ws.close(); }
	});
	await context.route("**/api/voice/settings", async (route) => {
		const response = await route.fetch(), payload = await response.json();
		await route.fulfill({ response, json: { ...payload, engine: { available: true, message: null }, models: payload.models.map((model: { bytes: number }) => ({ ...model, installed: true, download: { phase: "ready", receivedBytes: model.bytes, totalBytes: model.bytes, error: null } })) } });
	});
	const page = await context.newPage();
	page.setDefaultTimeout(10_000);
	await watchRoomReady(page);
	await openAppHome(page, baseUrl);
	await goTo(page, ROOM);
	return {
		page, told, begins: () => begins, frames: () => frames, open: () => streams.size,
	};
}
async function goTo(page: Page, room: string): Promise<void> {
	await page.locator("a.rooms-sidebar-row", { hasText: room }).click();
	await page.locator(".composer-box textarea").first().waitFor();
	await roomReady(page);
}
const pick = async (page: Page, name: RegExp) => { await page.getByRole("button", { name: "Add", exact: true }).click(); await page.getByRole("menuitem", { name }).click(); };
/** Four seconds of a tone, as a recording the person has. */
const RECORDING = (() => {
	const rate = 16_000, sound = Buffer.alloc(rate * 4 * 2), head = Buffer.alloc(44);
	for (let i = 0; i < rate * 4; i++) sound.writeInt16LE(Math.round(8000 * Math.sin((2 * Math.PI * 440 * i) / rate)), i * 2);
	head.write("RIFF", 0); head.writeUInt32LE(36 + sound.length, 4); head.write("WAVEfmt ", 8); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
	head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write("data", 36); head.writeUInt32LE(sound.length, 40);
	return { name: "meeting.wav", mimeType: "audio/wav", buffer: Buffer.concat([head, sound]) };
})();
const add = async (page: Page) => { const [chooser] = await Promise.all([page.waitForEvent("filechooser"), pick(page, /Add files/)]); await chooser.setFiles(RECORDING); };
const start = async (page: Page) => { await add(page); await page.getByRole("button", { name: "Write the notes" }).click(); };
const strip = (page: Page, words: string) => page.locator(".call-notes-panel .call-word", { hasText: words }).waitFor();
const review = (page: Page) => page.locator(".call-notes-review");
const filesOf = (room = ROOM) => fs.existsSync(folder(room, "files")) ? fs.readdirSync(folder(room, "files")).filter((name) => name.endsWith(".md")) : [];
const memoryOf = (room = ROOM) => { const file = folder(room, "L1b", "current.md"); return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : ""; };

async function row(label: string, options: Parameters<typeof openRoom>[0], check: (call: Call) => Promise<void>): Promise<void> {
	if (process.env.ROW && !label.includes(process.env.ROW)) return;
	let call: Call | undefined;
	try {
		answer = JSON.stringify(NOTES);
		written.length = 0;
		call = await openRoom(options);
		await check(call);
		passes += 1;
		console.log(`  ok  ${label}`);
	} catch (error) {
		failures.push(label);
		console.error(`  FAILED ${label}: ${(error as Error).message}`);
		if (call && process.env.SHOTS) await call.page.screenshot({ path: `${process.env.SHOTS}/failed-${failures.length}.png` });
	} finally {
		if (call) await closeContext(call.page.context());
		for (const room of [ROOM, OTHER]) for (const { id } of waiting(room)) store.dropNotes(roomIds.get(room)!, id);
	}
}

try {
	await new Promise<void>((resolve) => gateway.listen(0, "127.0.0.1", resolve));
	const write = (file: string, value: unknown) => fs.writeFileSync(file, JSON.stringify(value), { mode: 0o600 });
	write(path.join(agentDir, "models.json"), { providers: Object.fromEntries([["fake-gpt", "Fake GPT"], ["other-gpt", "Other GPT"]].map(([id, name]) => [id, { name, baseUrl: `http://127.0.0.1:${(gateway.address() as AddressInfo).port}/v1`, api: "openai-completions", models: [{ id: "gpt-fake", name: "GPT Fake", input: ["text"], contextWindow: 128000, maxTokens: 8000 }] }])) });
	write(path.join(agentDir, "auth.json"), { "fake-gpt": { type: "api_key", key: "synthetic-gpt" }, "other-gpt": { type: "api_key", key: "synthetic-other" } });
	write(path.join(appDir, "custom-ai-profiles.json"), { version: 1, profiles: [["fake-gpt", "Fake GPT"], ["other-gpt", "Other GPT"]].map(([providerId, label]) => ({ id: `custom-${providerId}`, providerId, label, roomModels: ["gpt-fake"], learnModel: "gpt-fake", reviewMemoryModel: "gpt-fake" })) });
	write(path.join(appDir, "persistent-agent-ai-profile.json"), { profileId: "custom-fake-gpt" });
	const agents = await import("../src/persistent-agents.js"), { writeRoomModels } = await import("../src/room-models.js");
	for (const displayName of [ROOM, OTHER]) {
		const id = agents.createPersistentAgentFromScaffoldInput({ displayName, userName: "Synthetic User", preferredUserAddress: "Robin" }).agent.agentId;
		roomIds.set(displayName, id);
		writeRoomModels(id, { conversation: { provider: "fake-gpt", model: "gpt-fake" } });
	}
	server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv });
	for (const out of [server.stdout, server.stderr]) out.on("data", (chunk) => serverOutput.push(String(chunk)));
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "server ready", 25_000);
	// In a C locale the browser gives a file with an é in its name another one.
	browser = await chromium.launch({ env: { ...process.env, LC_ALL: "C.UTF-8" } as Record<string, string> });

	const askWindow = (page: Page) => page.locator(".call-notes-start"), inBox = (page: Page) => page.locator(".composer").getByText("meeting.wav");
	await row("a recording that is added asks first, and is a file where the person wants no notes", {}, async (call) => {
		const { page } = call;
		await add(page);
		await askWindow(page).getByText("meeting.wav, 4 s").waitFor();
		await askWindow(page).getByText("Then the text goes to Fake GPT, where this room's AI writes the notes.").waitFor();
		await askWindow(page).getByRole("button", { name: "Cancel" }).click();
		await askWindow(page).waitFor({ state: "detached" });
		same([call.open(), await inBox(page).count()], [0, 0], "cancelled, nothing is read and nothing added");
		// Pasted, it asks the same.
		await page.locator(".composer-box textarea").evaluate((box, bytes) => {
			const data = new DataTransfer();
			data.items.add(new File([Uint8Array.from(bytes)], "meeting.wav", { type: "audio/wav" }));
			box.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
		}, [...RECORDING.buffer]);
		await askWindow(page).getByRole("button", { name: "Only add the file" }).click();
		await inBox(page).first().waitFor();
		same([call.open(), waiting().length, await askWindow(page).count()], [0, 0, 0], "added, nothing is read");
	});

	await row("the window names the AI the room has now, and no other gets the words before the person says so", { late: 1500 }, async (call) => {
		const { page } = call;
		const id = roomIds.get(ROOM)!, asked = (path: string, body?: object) => fetch(`${baseUrl}/api/persistent-agents${path}`, { method: body ? "POST" : "GET", headers: { ...SMOKE_AUTH_HEADERS, ...(body && { "content-type": "application/json" }) }, ...(body && { body: JSON.stringify(body) }) });
		const turnTo = async (provider: string) => {
			const rooms = Object.values(await (await asked("")).json() as Record<string, { id: string; runtime: { activeThreadId: string } }[]>).flat();
			const answer = await asked(`/${id}/threads/${rooms.find((room) => room?.id === id)!.runtime.activeThreadId}/switch-model`, { provider, model: "gpt-fake" });
			assert(answer.ok, `the room is switched: ${await answer.clone().text()}`);
		};
		await add(page);
		await askWindow(page).getByText("Then the text goes to Fake GPT, where").waitFor();
		await turnTo("other-gpt");
		await askWindow(page).getByText("Then the text goes to Other GPT, where").waitFor();
		await turnTo("fake-gpt");
		await askWindow(page).getByText("Then the text goes to Fake GPT, where").waitFor();
		// While it is read, the room's AI is switched: what counts is the name the window had.
		await page.getByRole("button", { name: "Write the notes" }).click();
		await strip(page, "Reading");
		await turnTo("other-gpt");
		const card = review(page);
		await card.getByText("You were told that the text goes to Fake GPT. This room's AI was switched since, so it would go to Other GPT.").waitFor();
		same(written.length, 0, "the other AI got nothing");
		await card.getByRole("button", { name: "Try again" }).click();
		await waitUntil(async () => !(await card.getByRole("button", { name: "Save notes" }).isDisabled()) && written.length === 1, "it writes them once the person says so");
		await turnTo("fake-gpt");
	});

	await row("Cancel ends it, and it is in sight from another room", { stays: true }, async (call) => {
		const { page } = call;
		await start(page);
		await strip(page, "Reading meeting.wav");
		await waitUntil(() => call.frames() > 30, "its sound goes to the server");
		await goTo(page, OTHER);
		const away = page.getByRole("region", { name: `Notes from a recording for ${ROOM}` });
		await away.getByText("Reading a recording").waitFor();
		await away.getByRole("button", { name: `Back to ${ROOM}` }).or(away.getByRole("button")).first().click();
		await strip(page, "Reading meeting.wav");
		await page.getByRole("button", { name: "Cancel" }).click();
		await page.locator(".call-notes-panel").waitFor({ state: "detached" });
		same([call.told, waiting().length, written.length], [["drop"], 0, 0], "nothing is kept and no AI asked");
	});

	await row("a recording that can't be read says why, and leaves nothing", { fails: true }, async ({ page }) => {
		await start(page);
		await page.getByText("The voice stopped unexpectedly. Try again.").waitFor();
		same([waiting().length, await page.locator(".call-clock").count()], [0, 0], "nothing goes on");
	});

	await row("a recording without a word has no notes", { says: [] }, async ({ page }) => {
		await start(page);
		await page.getByText("Nothing was said, so there are no notes.").waitFor();
		same([waiting().length, written.length], [0, 0], "nothing is kept and no AI asked");
	});

	await row("the notes are corrected, those who spoke named, and only then they are in the room", {}, async (call) => {
		const { page } = call;
		await start(page);
		const card = review(page);
		await card.waitFor();
		await waitUntil(async () => (await card.getByLabel("Title").inputValue()) === NOTES.title, "the AI's notes stand there");
		assert(written.length === 1 && written[0]!.includes("Person 2: And I order the flour"), "it was sent who said what");
		same([filesOf(), memoryOf().includes("21 March")], [[], false], "nothing of it is in the room yet");
		await page.getByLabel("Name of Person 2").fill("Mira");
		await page.keyboard.press("Enter");
		await waitUntil(async () => (await card.getByLabel("Who does it: Order the flour").inputValue()) === "Mira", "a name stands with the to-do");
		assert((await card.getByRole("textbox", { name: "Summary" }).inputValue()).includes("Mira trains"), "and in the summary");
		assert((await card.getByRole("button", { name: "One more" }).count()) === 0, "without the voices nobody is counted anew");
		await card.getByRole("button", { name: "Take out: The music may cost 600 euros." }).click();
		await card.getByRole("button", { name: "Close" }).click();
		await page.getByRole("button", { name: "Look at them" }).click();
		same([await card.getByLabel("Name of Person 2").inputValue(), await card.getByRole("textbox", { name: "Decision" }).count()], ["Mira", 1], "closed and opened again, it is as it was left");
		await card.getByRole("tab", { name: "What was said" }).click();
		await card.getByRole("tabpanel", { name: "What was said" }).getByText("Mira").waitFor();
		assert(await card.getByLabel("Keep what was said too").isChecked(), "every word is kept unless the person says no");
		await card.getByRole("button", { name: "Save notes" }).click();
		await card.waitFor({ state: "detached" });
		const day = new Date(), date = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`, names = [`${date} ${NOTES.title}.md`, `${date} What was said - ${NOTES.title}.md`];
		same([filesOf().sort(), waiting().length], [names, 0], "saved: the notes and every word, each a file, and nothing waits");
		const [file, every] = names.map((name) => fs.readFileSync(folder(ROOM, "files", name), "utf8")) as [string, string];
		assert(file.includes("- Order the flour (Mira, by Friday)") && !file.includes("And I order") && !file.includes("600 euros"), `the notes are what the person left: ${file}`);
		assert(every.includes("**Mira:** And I order"), `every word, by the names the person gave: ${every}`);
		assert(memoryOf().includes("The café opens on Saturday, 21 March.") && memoryOf().includes("Send the invitations (Robin, by Monday)") && !memoryOf().includes("600 euros"), `and the memory: ${memoryOf()}`);
		const inChat = page.locator(".messages").getByRole("region", { name: `Notes: ${NOTES.title}` });
		await inChat.getByText("3 remembered").waitFor();
		const taken = async (which: string, how: string) => {
			const [download] = await Promise.all([page.waitForEvent("download"), inChat.getByRole("group", { name: `Take along: ${which}` }).getByRole("button", { name: how }).click()]);
			return { name: download.suggestedFilename(), bytes: fs.readFileSync(await download.path()) };
		};
		const word = await taken("Notes", "Word"), text = await taken("What was said", "Text");
		same([word.name, word.bytes.subarray(0, 2).toString()], [names[0]!.replace(/md$/, "docx"), "PK"], "the notes come as a Word file");
		assert(text.name === names[1]!.replace(/md$/, "txt") && text.bytes.toString().includes("Mira: And I order") && !/[*#]/.test(text.bytes.toString()), `every word comes as plain text: ${text.name}\n${text.bytes}`);
		await inChat.getByRole("button", { name: "Copy: Notes" }).click();
		await inChat.getByRole("button", { name: "Copied" }).waitFor();
		assert((await page.evaluate(() => navigator.clipboard.readText())).includes("Order the flour (Mira, by Friday)"), "and can be copied");
		await inChat.getByRole("button", { name: "What was said", exact: true }).click();
		await page.locator(".artifact-viewer", { hasText: "And I order the flour" }).waitFor();
		await inChat.getByRole("button", { name: "Draft a mail" }).click();
		assert((await page.locator(".composer-box textarea").inputValue()).startsWith("Draft a short follow-up mail"), "a mail is only words in the box");
		await page.keyboard.press("Enter");
		await page.getByText("Noted.").waitFor();
		await page.reload();
		await inChat.waitFor();
		fs.rmSync(folder(ROOM, "files", names[1]!));
		await page.reload();
		await inChat.getByText("Moved or deleted since").waitFor();
		assert(await inChat.getByRole("button", { name: "Notes", exact: true }).isEnabled(), "a file that is gone says so, and the other still opens");
	});

	await row("every word is kept only where the person wants it, and that is remembered", {}, async (call) => {
		const { page } = call;
		for (const round of [1, 2]) {
			await start(page);
			const card = review(page), keeps = card.getByLabel("Keep what was said too");
			await waitUntil(async () => !(await card.getByRole("button", { name: "Save notes" }).isDisabled()), "the notes are there");
			same(await keeps.isChecked(), round === 1, "as it was left the last time");
			await keeps.uncheck();
			const before = filesOf().length;
			await card.getByRole("button", { name: "Save notes" }).click();
			await card.waitFor({ state: "detached" });
			same(filesOf().length - before, 1, "only the notes are a file");
			same(await page.locator(".messages .notes-card").last().getByRole("listitem").count(), 1, "and the card offers only them");
		}
	});

	await row("the same notes in two windows: a change in one takes back nothing of the other", {}, async (call) => {
		const { page } = call;
		await start(page);
		const card = review(page), kept = () => waiting()[0]!.draft!;
		await waitUntil(async () => !(await card.getByRole("button", { name: "Save notes" }).isDisabled()), "the notes are there");
		const second = await page.context().newPage();
		await watchRoomReady(second);
		await openAppHome(second, baseUrl);
		await goTo(second, ROOM);
		await second.getByRole("button", { name: "Look at them" }).click();
		await waitUntil(async () => (await review(second).getByLabel("Title").inputValue()) === NOTES.title, "both have them");
		await card.getByRole("textbox", { name: "Decision" }).nth(1).fill("The music may cost 900 euros.");
		// What the desktop app does before it quits, without waiting for the pause after a change.
		await page.evaluate(() => (window as any).exxpertsFilesSaved());
		same(kept().decisions[1], "The music may cost 900 euros.", "a correction in the first is kept, also right before the app quits");
		await review(second).getByLabel("Title").fill("Opening in March");
		await waitUntil(() => kept().title === "Opening in March", "a title in the second");
		same(kept().decisions, [NOTES.decisions[0], "The music may cost 900 euros."], "and the correction is there still");
		await waitUntil(async () => (await review(second).getByRole("textbox", { name: "Decision" }).nth(1).inputValue()).includes("900"), "the second shows it now");
		// The first hasn't seen the new title, and saves.
		same(await card.getByLabel("Title").inputValue(), NOTES.title, "the first has the old title");
		await card.getByRole("button", { name: "Save notes" }).click();
		await card.waitFor({ state: "detached" });
		const file = filesOf().find((name) => name.endsWith("Opening in March.md") && !name.includes("What was said"));
		assert(file && fs.readFileSync(folder(ROOM, "files", file), "utf8").includes("900 euros"), `what is saved has both: ${filesOf()}`);
	});

	await row("a correction typed while another window has the notes written anew is in the new ones", {}, async (call) => {
		const { page } = call, kept = () => waiting()[0]!;
		await start(page);
		const card = review(page);
		await waitUntil(async () => !(await card.getByRole("button", { name: "Save notes" }).isDisabled()), "the notes are there");
		let answers = () => {};
		mayAnswer = new Promise<void>((resolve) => { answers = resolve; });
		answer = JSON.stringify({ ...NOTES, title: "Written anew" });
		await fetch(`${baseUrl}/api/persistent-agents/${roomIds.get(ROOM)}/call-notes/${kept().id}/write`, { method: "POST", headers: SMOKE_AUTH_HEADERS });
		await waitUntil(() => kept().step === "writing" && written.length === 2, "the other window has them written");
		await card.getByRole("textbox", { name: "Decision" }).nth(1).fill("The music may cost 900 euros.");
		await waitUntil(() => kept().draft!.decisions[1] === "The music may cost 900 euros.", "the correction is kept at once");
		answers();
		await waitUntil(() => kept().step === "ready", "the new notes are there");
		same([kept().draft!.title, kept().draft!.decisions], ["Written anew", [NOTES.decisions[0], "The music may cost 900 euros."]], "with the correction");
		await card.getByRole("button", { name: "Save notes" }).click();
		await card.waitFor({ state: "detached" });
		const file = filesOf().find((name) => name.endsWith("Written anew.md") && !name.includes("What was said"));
		assert(file && fs.readFileSync(folder(ROOM, "files", file), "utf8").includes("900 euros"), `and so it is saved: ${filesOf()}`);
	});

	await row("a recording another exxperts on the same data still reads is left alone, and one that was broken off goes", {}, async () => {
		const id = roomIds.get(ROOM)!, half = store.beginNotes(id, { from: "recording", file: "meeting.wav" });
		const listed = async () => (await (await fetch(`${baseUrl}/api/persistent-agents/${id}/call-notes`, { headers: SMOKE_AUTH_HEADERS })).json() as { notes: unknown[] }).notes.length;
		same([await listed(), waiting().length], [0, 1], "it isn't shown, and it stays");
		const file = folder(ROOM, "runtime", "call-notes", `${half}.json`), before = new Date(Date.now() - 5 * 60_000);
		fs.utimesSync(file, before, before);
		store.isRead(id, half);
		same([await listed(), waiting().length], [0, 1], "as long as it is read");
		fs.utimesSync(file, before, before);
		same([await listed(), waiting().length], [0, 0], "then it goes");
	});

	await row("a line that is too long to keep says so at once, not only at Save", {}, async (call) => {
		const { page } = call;
		await start(page);
		const card = review(page), decision = card.getByRole("textbox", { name: "Decision" }).first(), says = card.getByText("The notes are too long to keep");
		await waitUntil(async () => !(await card.getByRole("button", { name: "Save notes" }).isDisabled()), "the notes are there");
		await decision.fill("We open. ".repeat(230));
		await says.waitFor();
		await decision.fill("We open in March.");
		await says.waitFor({ state: "detached" });
		same(waiting()[0]!.draft!.decisions[0], "We open in March.", "shortened, it is kept");
	});

	await row("what was said and can't be read for a moment is neither lost nor taken for nothing", {}, async (call) => {
		const { page } = call;
		await start(page);
		const card = review(page), save = card.getByRole("button", { name: "Save notes" });
		await waitUntil(async () => !(await save.isDisabled()), "the notes are there");
		await card.getByLabel("Keep what was said too").check();
		// Another program holds the file: a folder in its place can't be read either.
		const before = filesOf().length, words = folder(ROOM, "runtime", "call-notes", `${waiting()[0]!.id}.said`);
		fs.renameSync(words, `${words}.away`);
		fs.mkdirSync(words);
		await save.click();
		await card.getByText("What was said can't be read right now, so nothing was saved.").waitFor();
		same([filesOf().length - before, waiting().length], [0, 1], "nothing is saved and nothing thrown away");
		fs.rmdirSync(words);
		fs.renameSync(`${words}.away`, words);
		await save.click();
		await card.waitFor({ state: "detached" });
		const every = filesOf().filter((name) => name.includes("What was said")).map((name) => fs.readFileSync(folder(ROOM, "files", name), "utf8"));
		same([filesOf().length - before, waiting().length], [2, 0], "the second press saves both files");
		assert(every.every((text) => text.includes("And I order the flour")), "with every word");
	});

	await row("notes that can't be read right now are told, hide no others and are there again by themselves", {}, async ({ page }) => {
		const id = roomIds.get(ROOM)!, two = [0, 1].map((at) => { const one = store.beginNotes(id, { from: "recording", file: `talk ${at + 1}.wav` }); store.addSaid(id, one, SAID[0]!); store.changeNotes(id, one, { step: "ready", draft: { ...NOTES, people: [] } }); return folder(ROOM, "runtime", "call-notes", `${one}.json`); });
		fs.renameSync(two[0]!, `${two[0]}.away`);
		fs.mkdirSync(two[0]!);
		await page.reload();
		await roomReady(page);
		await strip(page, "can't be read right now");
		await strip(page, "Notes from talk 2.wav aren't saved yet");
		same(await page.getByRole("button", { name: "Look at them" }).count(), 1, "only the others can be looked at");
		fs.rmdirSync(two[0]!);
		fs.renameSync(`${two[0]}.away`, two[0]!);
		await strip(page, "Notes from talk 1.wav aren't saved yet");
		same(await page.locator(".call-notes-panel .call-word").count(), 2, "and nothing is told twice");
	});

	await row("how many spoke can be put right, and the notes written once more", { says: SAID.map((line) => ({ ...line, person: 1 })) }, async (call) => {
		const { page } = call;
		let counted = () => {}, mayCount: Promise<void> = Promise.resolve();
		// The voices are the server's own: here they say what the script does.
		await page.route("**/call-notes", async (route) => { await call.begins(); const response = await route.fetch(), payload = await response.json(); await route.fulfill({ response, json: { notes: payload.notes.map((one: object) => ({ ...one, canCount: true })) } }); });
		await page.route("**/call-notes/*/people", async (route) => {
			const { id, said } = waiting()[0]!, is = route.request().postDataJSON().count === 2 ? SAID : said;
			await mayCount;
			store.tellPeople(roomIds.get(ROOM)!, id, is);
			await route.fulfill({ json: { said: is } });
		});
		await start(page);
		const card = review(page), who = card.getByRole("region", { name: "Who spoke" });
		await who.getByText("1 person", { exact: true }).waitFor();
		assert(await who.getByRole("button", { name: "One less" }).isDisabled(), "somebody spoke");
		await waitUntil(async () => !(await card.getByRole("button", { name: "Save notes" }).isDisabled()), "the notes are there");
		await page.getByLabel("Name of Person 1").fill("Mira");
		await page.keyboard.press("Enter");
		// What is changed while the voices are counted stays.
		mayCount = new Promise<void>((resolve) => { counted = resolve; });
		await who.getByRole("button", { name: "One more" }).click();
		await card.getByLabel("Title").fill("Opening in March");
		await card.getByRole("button", { name: "Take out: The music may cost 600 euros." }).click();
		counted();
		await who.getByText("2 people", { exact: true }).waitFor();
		same([await card.getByLabel("Title").inputValue(), await card.getByRole("textbox", { name: "Decision" }).count()], ["Opening in March", 1], "and takes no change back");
		await waitUntil(() => waiting()[0]!.draft!.title === "Opening in March" && waiting()[0]!.draft!.people.includes("Mira"), "nor on the disk");
		same([await page.getByLabel("Name of Person 1").inputValue(), await page.getByLabel("Name of Person 2").inputValue()], ["", "Mira"], "the name stays with who said most of it");
		let answers = () => {};
		mayAnswer = new Promise<void>((resolve) => { answers = resolve; });
		await who.getByRole("button", { name: "Write them again" }).click();
		await card.getByText("Writing the notes…").waitFor();
		same(await card.locator("[inert]").getByLabel("Title").or(card.locator("[inert]").getByLabel("Name of Person 1")).count(), 2, "what the new notes would replace can't be typed meanwhile");
		answers();
		await waitUntil(() => written.length === 2, "the AI is asked again");
		assert(written[1]!.includes("Mira: And I order the flour") && written[1]!.includes("Person 1: Then we open"), "with the names and who said what now");
		await waitUntil(async () => !(await card.getByRole("button", { name: "Save notes" }).isDisabled()), "they are there again");
		await who.getByRole("button", { name: "One more" }).click();
		await who.getByText("No other voice can be told apart.").waitFor();
		await card.getByRole("button", { name: "Throw away" }).click();
		await page.getByRole("alertdialog").or(page.getByRole("dialog", { name: "Throw these notes away?" })).getByRole("button", { name: "Throw away" }).click();
		await card.waitFor({ state: "detached" });
		same([waiting().length, fs.readdirSync(folder(ROOM, "runtime", "call-notes"))], [0, []], "thrown away, nothing is left");
	});

	await row("a name that is typed stays when Escape closes the notes, and two names the wrong way round can be put right", {}, async (call) => {
		const { page } = call, card = review(page), name = (person: number) => page.getByLabel(`Name of Person ${person}`), again = card.getByText("The notes below were written before that.");
		await start(page);
		await waitUntil(async () => await name(1).isVisible() && !(await card.getByRole("button", { name: "Save notes" }).isDisabled()), "the notes are there");
		await name(1).fill("Mira");
		await page.keyboard.press("Escape");
		await card.waitFor({ state: "detached" });
		await waitUntil(() => waiting()[0]!.draft!.people[0] === "Mira", "the name is kept");
		await page.getByRole("button", { name: "Look at them" }).click();
		same(await name(1).inputValue(), "Mira", "and there again");
		await name(2).fill("Jonas");
		await name(1).fill("Jonas");
		same(await again.count(), 0, "nothing to say while each has their own work");
		await name(2).fill("Mira");
		await page.keyboard.press("Enter");
		await again.waitFor();
	});

	await row("notes that couldn't be written can be tried again, and nothing said is lost", {}, async (call) => {
		const { page } = call;
		answer = null;
		await start(page);
		const card = review(page);
		await card.getByRole("alert").waitFor();
		await card.getByText("I order the flour").first().waitFor();
		answer = JSON.stringify(NOTES);
		await card.getByRole("button", { name: "Try again" }).click();
		await waitUntil(async () => (await card.getByLabel("Title").inputValue()) === NOTES.title, "the second try has them");
		await page.reload();
		await roomReady(page);
		await page.getByText("aren't saved yet").waitFor();
	});

	await row("a recording whose last words take a while becomes notes, and others can be begun after it", { late: 1500 }, async (call) => {
		const { page } = call;
		await start(page);
		await strip(page, "Reading");
		await waitUntil(() => call.told.includes("stop"), "all of it is sent");
		await page.waitForTimeout(500);
		await strip(page, "Writing the notes");
		const card = review(page);
		await waitUntil(async () => (await card.getByLabel("Title").inputValue()) === NOTES.title, "the notes open by themselves");
		await card.getByRole("button", { name: "Close" }).click();
		same(await page.locator(".call-notes-panel .call-word").allInnerTexts(), ["Notes from meeting.wav aren't saved yet"], "nothing is read any more");
		await add(page);
		await page.getByRole("button", { name: "Write the notes" }).waitFor();
	});

	await row("notes of a call from an earlier version still open, are written and saved", {}, async ({ page }) => {
		const id = roomIds.get(ROOM)!, old = store.beginNotes(id, { from: "call", told: ["Fake GPT"] });
		for (const line of [{ id: 1, who: "others", person: 1, at: 2, text: "Then we open on Saturday." }, { id: 2, who: "you", at: 5, text: "I'll send the invitations." }, { id: 3, who: "others", at: 8, text: "Good." }] as SaidLine[]) store.addSaid(id, old, line);
		await page.reload();
		await roomReady(page);
		await strip(page, "Notes from your call at");
		await page.getByRole("button", { name: "Look at them" }).click();
		const card = review(page);
		await card.getByText("exxperts was closed before these notes were written.").waitFor();
		same((await card.locator(".call-notes-said p > span").allInnerTexts()).map((words) => words.replace(/\s*\d+:\d+$/, "")), ["Person 1", "You", "Others"], "who said what stands there");
		await card.getByRole("button", { name: "Try again" }).click();
		await waitUntil(async () => (await card.getByLabel("Title").inputValue()) === NOTES.title, "the AI writes them");
		assert(written[0]!.includes("Robin: I'll send the invitations."), "with the person by their name");
		await card.getByRole("button", { name: "Save notes" }).click();
		await card.waitFor({ state: "detached" });
		await page.locator(".messages").getByRole("region", { name: `Notes: ${NOTES.title}` }).getByText("Call · ").waitFor();
	});

	await row("without the desktop app a recording is a file like any other", { desktop: false }, async ({ page }) => {
		await add(page);
		await inBox(page).first().waitFor();
		same(await askWindow(page).count(), 0, "and nothing is asked");
	});

	if (failures.length > 0) throw new Error(`${failures.length} of ${failures.length + passes} rows failed`);
	console.log(`call-notes-ui-smoke: ${passes} checks passed`);
} catch (error) {
	console.error(`call-notes-ui-smoke FAILED: ${(error as Error).message}`);
	console.error(serverOutput.join("").slice(-3000));
	process.exitCode = 1;
} finally {
	if (browser) await closeBrowser(browser);
	if (server) await stopSmokeServer(server);
	gateway.closeAllConnections();
	await new Promise<void>((resolve) => gateway.close(() => resolve()));
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
