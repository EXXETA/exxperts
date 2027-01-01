// A note opens the message it came from (src/note-message.ts, memory-notes.tsx), in the real page:
// M1  a note from a part of the chat closed long ago: the chat reads back to it, and of the messages in the note's stretch
//     the one that says the note is lit, a long one at the very words
// M2  a note from the newest part; one from what the room read leads to the message that asked for it
// M3  a message that stands in the chat no more: the note's line says so, and the page stays where it is
// M4  the person's own note leads nowhere; on a phone the notes make way for the chat
// Offline: planted rooms, no model. Run: tsx this file; NOTE_MESSAGE_SHOTS=<folder> keeps pictures
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { noteById, noteSource, openNote } from "./memory-panel-smoke-parts.js";
import { openRoomPanel } from "./smoke-open-app.js";
import { writeLearnModelSettings } from "./smoke-learn-model.js";
import { writeSegmentedConversation } from "./smoke-segments.js";
import { authedFetch, freePort, SMOKE_AUTH_TOKEN, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("note message ui smoke skipped (Chromium not installed)");
	process.exit(0);
}
const home = fs.mkdtempSync(path.join(os.tmpdir(), "note-message-"));
const agentDir = path.join(home, ".exxperts", "agent"), appDir = path.join(home, ".exxperts", "app");
const agentsRoot = path.join(appDir, "personalized-agents"), cwd = path.join(home, "work");
fs.mkdirSync(cwd, { recursive: true });
Object.assign(process.env, { HOME: home, USERPROFILE: home, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });
delete process.env.EXXPERTS_STATE_HOME;
delete process.env.EXXPERTS_DATA_DIR;
writeLearnModelSettings({ agentDir, appDir, url: "http://127.0.0.1:9/v1", models: [{ id: "room-model", contextWindow: 128_000 }] });
const port = await freePort();
const base = `http://127.0.0.1:${port}`;
const server = startSmokeServer({ env: smokeHomeEnv(home, { ...SMOKE_SERVER_AUTH_ENV, PORT: String(port), EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) });
const output: string[] = [];
for (const stream of [server.stdout, server.stderr]) stream.on("data", (chunk) => output.push(String(chunk)));
const ok = (what: string) => console.log(`  ok  ${what}`);
const until = waitEvery(50, 15_000);
const shots = process.env.NOTE_MESSAGE_SHOTS;
const ask = async (method: string, url: string, body?: unknown) => {
	const response = await authedFetch(`${base}${url}`, { method, ...(body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}) });
	return { status: response.status, body: await response.json() as any };
};

let browser: Browser | null = null;
let page: Page | null = null;
try {
	await waitForServer(server, base, 60_000);
	const room = (await ask("POST", "/api/persistent-agents", { displayName: "Garden", userName: "Anna" })).body.agent.id;
	const CHAT = "c_note_message";
	const LONG = `${"The weather was dull and we talked about nothing much. ".repeat(40)}The big ladder belongs to Odile. ${"Then we went home and had soup. ".repeat(40)}`;
	const filler = (from: number, many: number) => Array.from({ length: many }, (_, at) => ({ user: `Question number ${from + at}?`, answer: `Answer number ${from + at}. ${"It goes on for a while. ".repeat(12)}` }));
	const written = await writeSegmentedConversation({
		agentId: room, threadId: CHAT, cwd,
		segments: [
			[{ user: "Hello there", answer: "Hello." }, { user: "The tulips go along the southern wall.", answer: "Along the southern wall." }, { user: "And something else entirely.", answer: "Go on." }, { user: LONG, answer: "I see." }, ...filler(1, 12)],
			filler(20, 30),
		],
		live: [...filler(60, 4), { user: "Read plan.md for me", answer: "It says that the pond is 2 metres deep." }, { user: "The compost comes on Friday.", answer: "On Friday, then." }, ...filler(70, 8)],
	});
	const entriesOf = (file: string) => fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)).filter((entry) => entry.type === "message");
	const says = (file: string, words: string): string => {
		const text = (entry: any) => (typeof entry.message.content === "string" ? entry.message.content : entry.message.content.map((part: any) => part.text ?? "").join(""));
		return entriesOf(file).find((entry) => text(entry).includes(words))!.id;
	};
	const [oldest, , live] = written.sessionFiles as [string, string, string];
	const NOTES: Array<[string, string?, string?]> = [
		["Tulips go along the southern wall.", `${CHAT}:${says(oldest, "Hello there")}..${says(oldest, "Question number 1?")}`],
		["The big ladder is Odile's.", `${CHAT}:${says(oldest, "The weather was dull")}..${says(oldest, "The weather was dull")}`],
		["The compost comes on Friday.", `${CHAT}:${says(live, "The compost comes")}..${says(live, "The compost comes")}`],
		["The pond is 2 metres deep.", `${CHAT}:${says(live, "2 metres deep")}..${says(live, "2 metres deep")}`],
		["The shed key hangs by the door.", "c_long_gone:aaaa1111..aaaa1111"],
		["I water on Sundays."],
	];
	const ids = new Map<string, string>();
	for (const [text] of NOTES) ids.set(text, (await ask("POST", `/api/persistent-agents/${room}/memory/entries`, { kind: "fact", text })).body.entry.id);
	const memory = path.join(agentsRoot, room, "L1b", "current.md");
	let file = fs.readFileSync(memory, "utf8");
	for (const [text, parts] of NOTES) if (parts) file = file.replace(new RegExp(`(<!-- e: id=${ids.get(text)} [^\\n]*?)origin=you([^\\n]*?) -->`), `$1origin=chat$2 parts=${parts} -->`);
	fs.writeFileSync(memory, file);
	const cards = (await ask("GET", `/api/persistent-agents/${room}/memory/entries`)).body.topics.flatMap((topic: any) => topic.entries);
	assert.deepEqual(NOTES.map(([text]) => cards.find((card: any) => card.text.includes(text))?.said ?? false), NOTES.map(([, parts]) => parts !== undefined), "each note that can say its message tells the page so");
	const messageOf = (text: string) => ask("GET", `/api/persistent-agents/${room}/memory/entries/${ids.get(text)}/message`);
	assert.equal((await messageOf(NOTES[4]![0])).body.message, null, "one whose message is gone has none");
	assert.equal((await ask("GET", `/api/persistent-agents/${room}/memory/entries/e-9999/message`)).body.code, "memory_entry_unknown", "no such note");

	browser = await chromium.launch();
	page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1 })).newPage();
	page.setDefaultTimeout(20_000);
	const errors: string[] = [];
	page.on("pageerror", (error) => errors.push(error.message));
	await page.goto(`${base}/auth/session?token=${SMOKE_AUTH_TOKEN}#/rooms`);
	const news = page.locator(".whats-new-close");
	await news.waitFor({ timeout: 3_000 }).then(() => news.click(), () => undefined);
	await page.locator(".rooms-sidebar-row").filter({ hasText: "Garden" }).click();
	await page.getByText("Question number 77?").first().waitFor();
	const showsLit = (words: string) => until(() => page!.evaluate((words) => {
		const lit = document.querySelector(".messages [data-found]");
		const view = lit?.closest(".messages")?.getBoundingClientRect(), at = lit?.getBoundingClientRect();
		return !!lit && !!at && !!view && lit.textContent!.includes(words) && at.bottom > view.top && at.top < view.bottom && at.width > 0;
	}, words), `"${words}" is on screen and lit`);
	const row = (text: string) => noteById(page!, ids.get(text)!);
	const link = async (text: string) => noteSource(await openNote(page!, page!.locator(`.memory-panel .note[data-note="${ids.get(text)}"]`)));
	const go = async (text: string) => (await link(text)).getByRole("button").click();
	const shot = async (name: string) => {
		if (!shots) return;
		fs.mkdirSync(shots, { recursive: true });
		await page!.screenshot({ path: path.join(shots, `${name}.png`) });
	};

	await openRoomPanel(page, "Memory");
	await go("Tulips go along the southern wall.");
	await showsLit("The tulips go along the southern wall.");
	await shot("old-message");
	await go("The big ladder is Odile's.");
	await showsLit("belongs to Odile");
	await until(() => page!.evaluate(() => {
		const box = document.querySelector(".messages")!.getBoundingClientRect();
		const walk = document.createTreeWalker(document.querySelector(".messages [data-found]") ?? document.body, NodeFilter.SHOW_TEXT);
		for (let node = walk.nextNode(); node; node = walk.nextNode()) {
			const at = node.textContent!.indexOf("The big ladder");
			if (at < 0) continue;
			const range = document.createRange();
			range.setStart(node, at);
			range.setEnd(node, at + 14);
			const place = range.getBoundingClientRect();
			return place.top > box.top && place.bottom < box.bottom;
		}
		return false;
	}), "the very words of a long message are on screen");
	ok("M1 a note from long ago opens its message, read back to, and a long one at the words");

	await go("The compost comes on Friday.");
	await showsLit("The compost comes on Friday.");
	await go("The pond is 2 metres deep.");
	await showsLit("Read plan.md for me");
	await until(() => page!.evaluate(() => document.activeElement?.textContent?.includes("Read plan.md") ?? false), "the keyboard is at the message too");
	ok("M2 a note from the newest part, and one from what the room read for them");

	await go("The shed key hangs by the door.");
	await row("The shed key hangs by the door.").getByText("The message isn't in this chat any more.").waitFor();
	await shot("gone");
	ok("M3 a message that is gone is said to be");

	assert.equal(await (await link("I water on Sundays.")).getByRole("button").count(), 0, "their own note leads nowhere");
	await page.keyboard.press("Escape");
	await page.setViewportSize({ width: 390, height: 844 });
	if (!(await page.locator(".memory-panel").isVisible())) await openRoomPanel(page, "Memory");
	await go("Tulips go along the southern wall.");
	await showsLit("The tulips go along the southern wall.");
	assert.equal(await page.locator(".memory-panel").isVisible(), false, "on a phone the notes make way");
	await shot("phone");
	assert.deepEqual(errors, [], "no error on the page");
	ok("M4 their own note leads nowhere, and a phone shows the chat");
	console.log("note message ui smoke passed");
} catch (error) {
	console.error(output.join("").slice(-3_000));
	if (page) await page.screenshot({ path: "/tmp/note-message-failed.png" }).catch(() => {});
	throw error;
} finally {
	await browser?.close();
	await stopSmokeServer(server);
	fs.rmSync(home, { recursive: true, force: true });
}
process.exit(0);
