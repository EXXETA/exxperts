// A new room's memory starts empty: no open item the person never wrote. On the real server in a throwaway HOME,
// with a synthetic model that is never asked:
// R1 a memory file whose Open items section is empty (the starter line taken out) reads with its four sections, shows
//    no note, and saves a note and an open item added by hand, the item ticked off;
// R2 a room made now has no "Get to know" line in its memory file and no note or open item in its Memory tab, and its
//    first message is answered with no first goal in what the room is told;
// R3 a room made before, whose file holds the starter line, still shows it as an open item and saves a note beside it;
// R4 the Memory tab of a room made now says how notes come, with no note or open item, at desktop and phone width;
// R6 the Memory tab of a room made now with Learning off says Learning is off: to add notes yourself for whoever has
//    Add a note, and no more for a member of the room, who has none;
// R5 with the hosted switch on, a room made now has no "Get to know" line and nothing open either. Last, since the
//    switch can't be turned off again in this process; the server stays as it started.
import fs from "node:fs";
import path from "node:path";
import { chromium, type Browser, type BrowserContextOptions } from "playwright";
import { agentsRoot, assert, baseUrl, openRoom, requestJson, RoomSocket, startRoomStateServer, stopRoomStateServer } from "./room-state-setup.js";
import { openAppHome } from "./smoke-open-app.js";
import { closeBrowser, closeContext } from "./smoke-close-context.js";
import { desktop, phone } from "./settings-look-smoke-parts.js";
import { memoryPanel, toMemory } from "./memory-panel-smoke-parts.js";
import { ADD_NOTE_LINE_LABEL, notesEmptySentence } from "../../web-ui/src/memory-surface-copy.js";
import { newRoomGoal } from "../src/open-items.js";

const ok = (row: string, what: string) => console.log(`ok ${row} ${what}`);
const memoryFile = (roomId: string) => path.join(agentsRoot, roomId, "L1b", "current.md");
const SECTIONS = ["## Chronos", "## Deep Memory", "## Active Items", "## Recent Context"];
/** The line every room made before this change starts its Open items with, as it was written. */
const starterLine = `- ${newRoomGoal("Synthetic User")}`;

type Listed = { topics: Array<{ section: string; entries: Array<{ id: string; kind: string; text: string; status?: string }> }> };
const entriesOf = async (roomId: string) => {
	const listed = await requestJson(`/api/persistent-agents/${roomId}/memory/entries`);
	assert(listed.status === 200, `the Memory tab reads the room's memory, got ${listed.status} ${JSON.stringify(listed.body)}`);
	return (listed.body as Listed).topics.flatMap((topic) => topic.entries.map((entry) => ({ ...entry, section: topic.section })));
};

async function addByHand(roomId: string, kind: "fact" | "item", text: string): Promise<string> {
	const made = await requestJson(`/api/persistent-agents/${roomId}/memory/entries`, { method: "POST", body: JSON.stringify({ kind, topic: kind === "fact" ? "Mine" : undefined, newTopic: kind === "fact" ? true : undefined, text }) });
	assert(made.status === 200, `a ${kind} added by hand saves, got ${made.status} ${JSON.stringify(made.body)}`);
	return String(made.body?.entry?.id);
}

/** A note and an open item added by hand, the item ticked off: both stay, the item done. */
async function savesByHand(roomId: string, label: string): Promise<void> {
	await addByHand(roomId, "fact", "My spare key is under the mat.");
	const itemId = await addByHand(roomId, "item", "Book the offsite venue.");
	const ticked = await requestJson(`/api/persistent-agents/${roomId}/memory/entries/${itemId}`, { method: "PUT", body: JSON.stringify({ status: "done" }) });
	assert(ticked.status === 200, `${label}: the item ticks off, got ${ticked.status} ${JSON.stringify(ticked.body)}`);
	const after = await entriesOf(roomId);
	assert(after.some((entry) => entry.text.includes("My spare key") && entry.section === "Deep Memory"), `${label}: the note stands among the notes, got ${JSON.stringify(after)}`);
	assert(after.some((entry) => entry.id === itemId && entry.section === "Active Items" && entry.status === "done"), `${label}: the item stands ticked off, got ${JSON.stringify(after)}`);
	const file = fs.readFileSync(memoryFile(roomId), "utf-8");
	assert(SECTIONS.every((heading) => file.includes(`\n${heading}\n`)) && file.includes("My spare key") && file.includes("Book the offsite venue"), `${label}: the file keeps its four sections and both, got ${file}`);
}

async function checkEmptySection(): Promise<void> {
	const { roomId } = await openRoom("Empty Section");
	const file = memoryFile(roomId);
	fs.writeFileSync(file, fs.readFileSync(file, "utf-8").replace(`${starterLine}\n\n`, ""));
	assert(/## Active Items\n\n## Recent Context/.test(fs.readFileSync(file, "utf-8")), "the file's Open items section is empty");
	assert((await entriesOf(roomId)).length === 0, "a memory with an empty Open items section shows no note");
	await savesByHand(roomId, "empty Open items");
	ok("R1", "an empty Open items section reads with its four sections, shows nothing, and saves a note and a ticked item added by hand");
}

async function checkMadeNow(): Promise<void> {
	const { roomId, conversationId } = await openRoom("Made Now");
	const file = fs.readFileSync(memoryFile(roomId), "utf-8");
	assert(!file.includes("Get to know"), `a room made now has no "Get to know" line in its memory file, got ${file}`);
	assert(SECTIONS.every((heading) => file.includes(`\n${heading}\n`)), `and its four sections, got ${file}`);
	const shown = await entriesOf(roomId);
	assert(shown.length === 0, `a room made now shows no note or open item in its Memory tab, got ${JSON.stringify(shown)}`);
	// Its first message is answered, and what the room is told at the start names no first goal.
	const socket = await RoomSocket.connect(roomId, conversationId);
	try {
		const sent = await socket.prompt("Hello, this is my first message.");
		assert(sent.length > 0 && sent.every((request) => !`${request.system}\n${request.messages.map((message) => message.text).join("\n")}`.includes("Get to know")), `the first message reaches the model with no first goal in what the room is told, got ${sent.length} requests`);
		assert(sent[0].system.includes("## Active Items") || sent[0].system.includes("## Open items"), "the start text still holds the memory's open items section");
	} finally {
		await socket.close();
	}
	await savesByHand(roomId, "made now");
	ok("R2", "a room made now has no \"Get to know\" line and nothing in its Memory tab, its first message is answered without one, and it saves what is added by hand");
}

async function checkMadeBefore(): Promise<void> {
	const { roomId } = await openRoom("Made Before");
	const file = memoryFile(roomId);
	// The room as it was made before: its file holds the starter line.
	const before = fs.readFileSync(file, "utf-8");
	fs.writeFileSync(file, before.includes(starterLine) ? before : before.replace("## Active Items\n\n", `## Active Items\n\n${starterLine}\n\n`));
	const shown = await entriesOf(roomId);
	assert(shown.length === 1 && shown[0].text === starterLine && shown[0].section === "Active Items" && shown[0].status === "open" && /^m-\d{4}$/.test(shown[0].id), `a room made before shows its starter line as an open item, got ${JSON.stringify(shown)}`);
	await savesByHand(roomId, "made before");
	assert(fs.readFileSync(file, "utf-8").includes(starterLine) && (await entriesOf(roomId)).some((entry) => entry.text === starterLine && entry.status === "open"), "a save leaves the starter line where it was, open");
	ok("R3", "a room made before still shows its starter line as an open item and saves beside it");
}

async function checkTab(browser: Browser): Promise<void> {
	await openRoom("Fresh Tab");
	for (const [at, options] of [["desktop", desktop()], ["phone", phone()]] as Array<[string, BrowserContextOptions]>) {
		const context = await browser.newContext({ reducedMotion: "reduce", ...options });
		await context.addInitScript("globalThis.__name = (target) => target");
		const page = await context.newPage();
		await openAppHome(page, baseUrl);
		await page.locator(".persistent-agent-card").filter({ hasText: "Fresh Tab" }).getByRole("link").click();
		await page.locator(".attachments-entry").click();
		await page.locator(".attachments-browser").first().waitFor({ timeout: 10_000 });
		await toMemory(page);
		await memoryPanel(page).getByText(notesEmptySentence(true), { exact: true }).waitFor({ timeout: 10_000 }).catch(async () => {
			throw new Error(`${at}: the Memory tab of a room made now never says how notes come; it reads ${JSON.stringify(await memoryPanel(page).innerText())}`);
		});
		const rows = await memoryPanel(page).locator(".note[data-note]").count();
		assert(rows === 0, `${at}: the Memory tab of a room made now shows no note or open item, got ${rows}: ${await memoryPanel(page).innerText()}`);
		await closeContext(context);
	}
	ok("R4", "the Memory tab of a room made now says how notes come, with nothing in it, at desktop and phone width");
}

async function checkLearningOff(browser: Browser): Promise<void> {
	const room = "Learning Off Tab";
	const { roomId } = await openRoom(room);
	const off = await requestJson(`/api/persistent-agents/${roomId}/memory-switch`, { method: "PUT", body: JSON.stringify({ on: false }) });
	assert(off.status === 200 && off.body?.on === false, `Learning turned off, got ${off.status} ${JSON.stringify(off.body)}`);
	for (const role of ["owner", "member"] as const) {
		const context = await browser.newContext({ reducedMotion: "reduce", ...desktop() });
		await context.addInitScript("globalThis.__name = (target) => target");
		const page = await context.newPage();
		// A member of the room, as a shared room says it: the tab offers no Add a note.
		if (role === "member") {
			const as = (status: { id?: string }) => (status.id === roomId ? { ...status, sharing: { yourRole: "member", ownerName: "Room Owner", isNew: false, withOthers: true } } : status);
			await page.route((url) => url.pathname === "/api/persistent-agents", async (route) => { const answer = await route.fetch({ maxRetries: 1 }); await route.fulfill({ response: answer, json: ((await answer.json()) as Array<{ id?: string }>).map(as) }); });
			await page.route((url) => url.pathname === `/api/persistent-agents/${roomId}/status`, async (route) => { const answer = await route.fetch({ maxRetries: 1 }); await route.fulfill({ response: answer, json: as((await answer.json()) as { id?: string }) }); });
		}
		await openAppHome(page, baseUrl);
		await page.locator(".persistent-agent-card").filter({ hasText: room }).getByRole("link").click();
		await page.locator(".attachments-entry").click();
		await page.locator(".attachments-browser").first().waitFor({ timeout: 10_000 });
		await toMemory(page);
		const expected = notesEmptySentence(role === "owner", true);
		await memoryPanel(page).getByText(expected, { exact: true }).waitFor({ timeout: 10_000 }).catch(async () => {
			throw new Error(`${role}: the Memory tab of a room whose Learning is off never says ${JSON.stringify(expected)}; it reads ${JSON.stringify(await memoryPanel(page).innerText())}`);
		});
		const adds = await memoryPanel(page).getByRole("textbox", { name: ADD_NOTE_LINE_LABEL, exact: true }).count();
		assert(role === "owner" ? adds === 1 : adds === 0, `${role}: Add a note ${role === "owner" ? "offered" : "not offered"}, got ${adds}`);
		await closeContext(context);
	}
	assert(notesEmptySentence(true, true) !== notesEmptySentence(true) && notesEmptySentence(false, true) !== notesEmptySentence(false), "with Learning off the line reads otherwise than with it on");
	ok("R6", "the Memory tab of a room made now with Learning off says so, with add notes yourself only for whoever has Add a note");
}

async function checkHosted(): Promise<void> {
	const { registerServerHooks } = await import("../src/server-hooks.js");
	registerServerHooks({});
	const { createPersistentAgentFromScaffoldInput } = await import("../src/persistent-agents.js");
	const { loadMemoryDocument } = await import("../src/memory-entries-store.js");
	const { openItemsOf } = await import("../src/open-items.js");
	const roomId = createPersistentAgentFromScaffoldInput({ displayName: "Hosted Made Now", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
	const file = fs.readFileSync(memoryFile(roomId), "utf-8");
	assert(!file.includes("Get to know"), `with the hosted switch on, a room made now has no "Get to know" line, got ${file}`);
	const doc = loadMemoryDocument(roomId, { migrate: "in-memory" }).doc;
	const notes = doc.topics.flatMap((topic) => topic.entries);
	assert(notes.length === 0 && openItemsOf(doc).length === 0, `with the hosted switch on, a room made now holds no note or open item, got ${JSON.stringify(notes)}`);
	ok("R5", "with the hosted switch on, a room made now has no \"Get to know\" line and nothing open");
}

const executable = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
let failure: unknown;
try {
	await startRoomStateServer();
	await checkEmptySection();
	await checkMadeNow();
	await checkMadeBefore();
	if (!executable || !fs.existsSync(executable)) console.log("skip R4 and R6 (Chromium not installed)");
	else {
		const browser = await chromium.launch();
		try {
			await checkTab(browser);
			await checkLearningOff(browser);
		} finally {
			await closeBrowser(browser);
		}
	}
	// In this process, not the server's: the server's home is gone once it stops.
	await checkHosted();
	console.log("memory-new-room-smoke: OK");
} catch (error) {
	failure = error;
	throw error;
} finally {
	await stopRoomStateServer(failure);
}
