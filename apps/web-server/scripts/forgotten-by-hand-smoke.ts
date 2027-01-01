// Forget in the Memory tab, and the chat the note came from (src/forgotten-by-hand.ts):
// - the room's search of its earlier chat leaves out the person's sentence that told the forgotten note, and an earlier
//   version of the note, and gives the rest of that chat as before;
// - Put back brings it into the search again;
// - after Delete for good it stays out, and the room keeps no word of it for that, only where in the chat it was told;
// - told again afterwards, it is found again;
// - while the archive can't be read, nothing is found rather than what was forgotten;
// - Delete for good refuses where the note says something else by now than its question showed;
// - the note is not told by the name of its topic either, which the room reads at the start of every chat; a name of
//   the person's own stays, and Put back brings the topic again;
// - a learn that reads an older message only then brings the note back neither as a new one nor inside another;
// - a note that a correction in an import or an Undo took out hides nothing.
//
// Offline: a local stand-in model, no provider, no network beyond 127.0.0.1. Throwaway HOME.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chatLinesOf, factsReply, learnRooms, type LearnRoom, startLearnModel, writeLearnModelSettings } from "./smoke-learn-model.js";
import { SMOKE_SERVER_AUTH_ENV } from "./smoke-server-process.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "forgotten-by-hand-"));
const appDir = path.join(home, ".exxperts", "app");
const agentDir = path.join(home, ".exxperts", "agent");
const root = path.join(appDir, "personalized-agents");
const cwd = path.join(home, "work");
for (const dir of [appDir, agentDir, cwd]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, SMOKE_SERVER_AUTH_ENV, { HOME: home, USERPROFILE: home, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: root, LOG_LEVEL: "warn" });
delete process.env.EXXPERTS_STATE_HOME;
delete process.env.EXXPERTS_DATA_DIR;

const CHAT = { provider: "openai-compatible", model: "room-model" };
const model = await startLearnModel();
writeLearnModelSettings({ agentDir, appDir, url: model.url, models: [{ id: CHAT.model, contextWindow: 128_000 }] });
const kit = await learnRooms({ root, cwd, chat: CHAT, model });
await import("../src/memory-routes.js");
await import("../src/memory-import-routes.js");
const { app, AUTH_HEADER_NAME, AUTH_TOKEN } = await import("../src/server-app.js");
const { loadMemoryDocument } = await import("../src/memory-entries-store.js");
const { withRoomSaveLock } = await import("../src/memory-commit.js");
const { closeLiveSegmentLocked } = await import("../src/room-segment-close.js");
const { createPersistentRoomMemoryRecallTool } = await import("../src/persistent-room-memory-recall-tool.js");
const { forgottenByHandFile, placesForgotten } = await import("../src/forgotten-by-hand.js");
app.log.level = "silent";

let failed = 0;
function check(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}
async function row(name: string, run: () => Promise<void>): Promise<void> {
	try {
		await run();
		console.log(`  ok  ${name}`);
	} catch (error) {
		failed += 1;
		console.log(`  FAIL  ${name}: ${error instanceof Error ? error.message : String(error)}`);
	}
}
/** Times are kept to the millisecond: what comes after must also be later. */
const later = () => new Promise((resolve) => setTimeout(resolve, 20));
async function ok(method: "GET" | "PUT" | "POST" | "DELETE", room: LearnRoom, tail: string, payload?: object): Promise<any> {
	const answer = await app.inject({ method, url: `/api/persistent-agents/${room.agentId}/memory/${tail}`, headers: { [AUTH_HEADER_NAME]: AUTH_TOKEN }, ...(payload ? { payload } : {}) });
	check(answer.statusCode === 200, `${method} ${tail}: ${answer.statusCode} ${answer.body}`);
	await later();
	return JSON.parse(answer.body);
}
const recall = async (room: LearnRoom, query: string): Promise<string> => String((await (createPersistentRoomMemoryRecallTool({ roomId: room.agentId, runtimeCwd: cwd }).execute as any)("call_recall", { query })).content[0].text);
const noteId = (room: LearnRoom, words: string): string => {
	const note = kit.notesOf(room.agentId).find((entry) => entry.text.includes(words));
	check(note, `a note says "${words}", got ${kit.noteTexts(room.agentId)}`);
	return note.id;
};
const add = async (room: LearnRoom, text: string): Promise<string> => { await ok("POST", room, "entries", { kind: "fact", topic: "Life", text }); return noteId(room, text); };

const TOLD = "My sister Odile keeps bees in Uster.";
const NOTE = "Their sister Odile keeps bees in Uster.";
/** The open part of the chat closes, and the room goes on in a new one. */
async function closePart(room: LearnRoom): Promise<void> {
	const session = room.session as any;
	session.appendCompaction("They spoke of the week.", session.getBranch().at(-1).id, 1_000);
	check(await withRoomSaveLock(room.agentId, () => closeLiveSegmentLocked(room.agentId, room.threadId, { reason: "items" })), "that part of the chat closes");
	const { runtime } = kit.pa.getPersistentAgentThread(room.agentId, room.threadId) as any;
	room.session = kit.pa.openPersistentAgentPiSessionManager(room.agentId, runtime, cwd) as LearnRoom["session"];
}
/** A room whose chat told the note between other things, in a part that is closed since. */
async function toldRoom(label: string): Promise<{ room: LearnRoom; note: string }> {
	const room = kit.makeRoom(label);
	kit.said(room, `The bakery on the corner opens at six. ${TOLD} The tram to Oerlikon is number 14.`);
	kit.answered(room, "Good to know.");
	kit.said(room, "The boiler was serviced in May.");
	kit.answered(room, "Fine.");
	await closePart(room);
	await later();
	const note = await add(room, NOTE);
	check(/Odile keeps bees/.test(await recall(room, "Odile bees Uster")), "the search finds what was told, or this proves nothing");
	return { room, note };
}
const hidden = async (room: LearnRoom, when: string) => {
	const found = await recall(room, "Odile bees Uster");
	// A search that finds nothing says what was searched for.
	check(!/keeps bees|sister/i.test(found), `${when}, the search leaves it out, got ${found}`);
	const beside = await recall(room, "bakery corner tram Oerlikon");
	check(beside.includes("opens at six") && beside.includes("number 14") && !/Odile|bees/i.test(beside), `${when}, the sentences beside it are found, got ${beside}`);
};

try {
	await row("Forget takes the note's words out of the search of the earlier chat; Put back brings them in again", async () => {
		const { room, note } = await toldRoom("puts back");
		await ok("DELETE", room, `entries/${note}`);
		await hidden(room, "after Forget");
		check(!fs.existsSync(forgottenByHandFile(room.agentId)), "nothing is kept beside the archive while the note lies there");
		await ok("POST", room, `archive/${note}/restore`);
		check(/Odile keeps bees/.test(await recall(room, "Odile bees Uster")), "put back, it is found");
	});

	await row("Delete for good: it stays out, and the room keeps no word of it; told again, it is found", async () => {
		const { room, note } = await toldRoom("deletes for good");
		await ok("DELETE", room, `entries/${note}`);
		await ok("DELETE", room, `archive/${note}`);
		const kept = fs.readFileSync(forgottenByHandFile(room.agentId), "utf-8");
		check(!/Odile|sister|bees|Uster/i.test(kept), `no word of it is kept, got ${kept}`);
		check([...placesForgotten(room.agentId).values()].flat().length === 1 && [...placesForgotten(room.agentId).values()].flat()[0]!.sentences.join() === "1", `the one sentence is, got ${kept}`);
		await hidden(room, "after Delete for good");
		// Chat is searched in pieces, and one that began before the forget goes by it as a whole.
		kit.said(room, "We went on with the supplier.", 60);
		kit.said(room, "By the way, my sister Odile keeps bees in Uster, on the roof.");
		kit.answered(room, "Lovely.");
		await closePart(room);
		check((await recall(room, "Odile bees Uster")).includes("on the roof"), "what they say afterwards is theirs to find");
	});

	await row("an archive that can't be read hides everything of the chat, never nothing", async () => {
		const { room, note } = await toldRoom("unreadable archive");
		await ok("DELETE", room, `entries/${note}`);
		const file = path.join(root, room.agentId, "L1b", "archive", "entries.md");
		check(fs.existsSync(file), "the archive is where this check looks");
		fs.renameSync(file, `${file}.away`);
		fs.mkdirSync(file);
		const found = await recall(room, "Odile bees Uster").catch((error) => String(error));
		check(!/keeps bees|sister/i.test(found), `got ${found}`);
		fs.rmdirSync(file);
		fs.renameSync(`${file}.away`, file);
		await hidden(room, "once it can be read again");
	});

	await row("Delete for good takes the words its question showed, never newer ones under the same note", async () => {
		const room = kit.makeRoom("asked before");
		for (const way of ["one", "several"]) {
			const note = await add(room, `The ${way} spare key is with Karim.`);
			await ok("DELETE", room, `entries/${note}`);
			const asked = `The ${way} spare key is with Karim.`;
			const send = (over: string) => app.inject({ headers: { [AUTH_HEADER_NAME]: AUTH_TOKEN }, ...(way === "one" ? { method: "DELETE" as const, url: `/api/persistent-agents/${room.agentId}/memory/archive/${note}`, payload: { over } } : { method: "POST" as const, url: `/api/persistent-agents/${room.agentId}/memory/archive/delete`, payload: { ids: [note], over: [{ id: note, text: over }] } }) });
			// Meanwhile, in another window.
			await ok("POST", room, `archive/${note}/restore`);
			await ok("PUT", room, `entries/${note}`, { text: `The ${way} spare key is with Selma.` });
			await ok("DELETE", room, `entries/${note}`);
			const late = await send(asked);
			check(late.statusCode === 409 && JSON.parse(late.body).code === "memory_delete_changed", `${way}: refused, got ${late.statusCode} ${late.body}`);
			const archive = async () => JSON.stringify((await ok("GET", room, "archive")).entries);
			check((await archive()).includes(`${way} spare key is with Selma`), `${way}: the newer words are still there`);
			const now = await send(`The ${way} spare key is with Selma.`);
			check(now.statusCode === 200 && !(await archive()).includes(`${way} spare key`), `${way}: asked anew it goes, got ${now.statusCode} ${now.body}`);
			check((await send(asked)).statusCode === 200, `${way}: sent again after it went, it answers as before`);
		}
	});

	await row("an earlier version of a forgotten note is not found either", async () => {
		const room = kit.makeRoom("earlier version");
		const note = await add(room, "The rent goes to Mrs Halloway.");
		await ok("PUT", room, `entries/${note}`, { text: "The rent goes to the Halloway estate." });
		await ok("DELETE", room, `entries/${noteId(room, "Halloway estate")}`);
		const found = await recall(room, "rent Halloway");
		check(!found.includes("Mrs Halloway") && !found.includes("Halloway estate"), `got ${found}`);
	});

	await row("the name of its topic doesn't tell it either: made from the note's words, it goes or is made from the next note's", async () => {
		const room = kit.makeRoom("topic names");
		const topics = () => loadMemoryDocument(room.agentId, { migrate: false }).doc.topics.map((topic) => topic.title);
		const bare = async (text: string) => { await ok("POST", room, "entries", { kind: "fact", text }); return noteId(room, text); };
		const alone = await bare("Odile keeps bees behind the shed in Uster.");
		check(topics().some((title) => title.startsWith("Odile keeps bees")), `the topic is named by the note's words, or this proves nothing, got ${topics()}`);
		await ok("DELETE", room, `entries/${alone}`);
		check(!topics().some((title) => title.includes("Odile")), `it goes with the note, got ${topics()}`);
		await ok("POST", room, `archive/${alone}/restore`);
		check(topics().some((title) => title.startsWith("Odile keeps bees")), "Put back brings it again");
		const second = await bare("The bees behind the shed need sugar in autumn.");
		check(kit.notesOf(room.agentId).length > 0 && !topics().some((title) => title.startsWith("The bees")), "a second note stands under it");
		await ok("DELETE", room, `entries/${alone}`);
		check(!topics().some((title) => title.includes("Odile")) && kit.notesOf(room.agentId).some((note) => note.id === second), `the second note stays, under another name, got ${topics()}`);
		for (const [topic, stays] of [["Odile", false], ["Family", true]] as const) {
			await ok("POST", room, "entries", { kind: "fact", topic, text: `Their aunt Odile sells honey, ${topic === "Family" ? "white" : "dark"}.` });
			await ok("DELETE", room, `entries/${noteId(room, topic === "Family" ? "white" : "dark")}`);
			check(topics().includes(topic) === stays, `"${topic}" ${stays ? "is a name of its own and stays" : "names who it was about and goes"}, got ${topics()}`);
		}
	});

	await row("a message learned only afterwards brings the note back neither new nor inside another; told again, it is noted", async () => {
		const reply = (ops: object[]) => `\`\`\`json\n${JSON.stringify({ ops })}\n\`\`\``;
		for (const again of [false, true]) {
			const room = kit.makeRoom(`learns afterwards ${again}`);
			const note = await add(room, NOTE), garden = await add(room, "The garden is behind the house.");
			kit.said(room, `${TOLD} The bakery on the corner opens at six.`);
			kit.answered(room, "Good to know.");
			await later();
			await ok("DELETE", room, `entries/${note}`);
			await ok("DELETE", room, `archive/${note}`);
			if (again) kit.said(room, "Note it after all: my sister Odile keeps bees in Uster.");
			model.replyFor = (call) => {
				const sources = chatLinesOf(call.prompt).filter((line) => line.who === "you" || line.who === "person").slice(-1).map((line) => line.ref);
				return reply([
					{ op: "add", topic: "Life", text: NOTE, sources },
					{ op: "add", topic: "Life", text: "The bakery on the corner opens at six.", sources },
					...(again ? [] : [{ op: "change", id: garden, text: `The garden is behind the house. ${NOTE}`, sources }]),
				]);
			};
			check((await kit.learnNow(room)).length > 0, "the messages are read");
			model.replyFor = (call) => factsReply(call.prompt);
			const notes = kit.noteTexts(room.agentId);
			check(notes.includes("Odile") === again && notes.includes("The garden is behind the house."), `${again ? "told again it is noted" : "it stays out"}, got ${notes}`);
			check(again || notes.includes("opens at six"), `the rest of the message is learned, got ${notes}`);
		}
	});

	await row("a note an import's correction or an Undo took out hides nothing of the chat", async () => {
		const { room, note } = await toldRoom("undone");
		// By its note: the save that set the room up can stand in the same millisecond.
		const added = (await ok("GET", room, "history")).history.find((save: any) => save.changes?.some((change: any) => change.note === note));
		await ok("POST", room, "undo", { saveId: added.saveId, note, requestId: "undo-added" });
		check(!kit.noteTexts(room.agentId).includes("Odile"), "the note is gone with its Undo");
		check(/Odile keeps bees/.test(await recall(room, "Odile bees Uster")), "and the chat is searched as before");
		const other = await toldRoom("imported");
		const text = kit.notesOf(other.room.agentId).find((entry) => entry.id === other.note)!.text;
		const saved = await ok("POST", other.room, "import", { source: "chatgpt", requestId: "import-corrects", notes: [{ text: "Their sister Odile keeps bees in Dübendorf.", instead: [{ id: other.note, text }] }] });
		check(saved.replaced === 1 && !kit.noteTexts(other.room.agentId).includes("Uster"), `the import's note takes its place, got ${JSON.stringify(saved)}`);
		check(/My sister Odile keeps bees in Uster/.test(await recall(other.room, "Odile bees Uster")), "and the chat still tells what was said then");
	});
} finally {
	await kit.learn.learnsSettledForTests();
	await app.close();
	model.close();
	fs.rmSync(home, { recursive: true, force: true });
}
if (failed > 0) {
	console.error(`forgotten by hand smoke: ${failed} failed`);
	process.exit(1);
}
console.log("forgotten by hand smoke: ok");
process.exit(0);
