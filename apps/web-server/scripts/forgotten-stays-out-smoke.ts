// What the person had the room forget in the chat stays forgotten where the room could still look it up:
// - a note that says it and lies in Archived notes, moved out because memory was full, is not read out by a search, and
//   the room says that it lies there; an archived note on something else, one with a newer value of its own and one
//   learned after the forget are found as before;
// - once the message that asked is deleted from the chat, neither what was told nor that archived note is found again,
//   whether a note was deleted, only the chat said it, or the ask holds by itself. The room keeps no word of it.
// - nor once that message is edited, which leaves the note deleted, until its Undo.
//
// Offline: a local stand-in model, no provider, no network beyond 127.0.0.1. Throwaway HOME.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { learnRooms, type LearnRoom, startLearnModel, writeLearnModelSettings } from "./smoke-learn-model.js";
import { SMOKE_SERVER_AUTH_ENV } from "./smoke-server-process.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "forgotten-stays-out-"));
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
const { withRoomSaveLock } = await import("../src/memory-commit.js");
const { closeLiveSegmentLocked } = await import("../src/room-segment-close.js");
const { createPersistentRoomMemoryRecallTool } = await import("../src/persistent-room-memory-recall-tool.js");
const { createPersistentRoomForgetTool } = await import("../src/persistent-room-forget-tool.js");
const { deleteMessages } = await import("../src/forget-messages.js");
const { forgottenByHandFile } = await import("../src/forgotten-by-hand.js");
const { setOneChat } = await import("../src/one-chat-switch.js");
const { appendArchive, readArchive } = await import("../src/memory-entries-store.js");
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
/** A search as the room makes one, its open chat read along. */
const recall = async (room: LearnRoom, query: string): Promise<string> => String((await (createPersistentRoomMemoryRecallTool({ roomId: room.agentId, runtimeCwd: cwd }).execute as any)("call_recall", { query }, undefined, undefined, { sessionManager: room.session })).content[0].text);
const noteId = (room: LearnRoom, words: string): string => {
	const note = kit.notesOf(room.agentId).find((entry) => entry.text.includes(words));
	check(note, `a note says "${words}", got ${kit.noteTexts(room.agentId)}`);
	return note.id;
};
const add = async (room: LearnRoom, text: string): Promise<string> => { await ok("POST", room, "entries", { kind: "fact", topic: "Life", text }); return noteId(room, text); };

/** The open part of the chat closes, and the room goes on in a new one. */
async function closePart(room: LearnRoom): Promise<void> {
	const session = room.session as any;
	session.appendCompaction("They spoke of the week.", session.getBranch().at(-1).id, 1_000);
	check(await withRoomSaveLock(room.agentId, () => closeLiveSegmentLocked(room.agentId, room.threadId, { reason: "items" })), "that part of the chat closes");
	const { runtime } = kit.pa.getPersistentAgentThread(room.agentId, room.threadId) as any;
	room.session = kit.pa.openPersistentAgentPiSessionManager(room.agentId, runtime, cwd) as LearnRoom["session"];
}

let calls = 0;
/** The person asks, the room calls the tool with what only the chat says, and answers; the chat keeps all three. */
async function forget(room: LearnRoom, ask: string, said: string[], notes: string[] = []): Promise<{ outcome: string; text: string; asked: string }> {
	const asked = kit.said(room, ask);
	const tool = createPersistentRoomForgetTool({ roomId: room.agentId, conversationId: room.threadId, runtimeCwd: cwd, scheduled: () => false, typed: () => [ask], readBesidesThePerson: () => false, mayChangeMemory: () => true, by: () => undefined, ran: () => {} });
	const id = `call_${++calls}`, args = { request: ask, notes, ...(said.length > 0 ? { said } : {}) };
	const run = () => (tool.execute as any)(id, args, undefined, undefined, { cwd, hasUI: true, ui: { confirm: async () => true }, sessionManager: room.session });
	// Shown what stands near, the room says again that none of it is meant.
	let result = await run();
	if (result.details.outcome === "unclear") result = await run();
	room.session.appendMessage({ role: "assistant", content: [{ type: "toolCall", id, name: "memory_forget", arguments: args }], stopReason: "toolUse", timestamp: Date.now() });
	room.session.appendMessage({ role: "toolResult", toolCallId: id, toolName: "memory_forget", content: result.content, details: result.details, isError: false, timestamp: Date.now() });
	kit.answered(room, "It's gone from what I go by.");
	await later();
	return { outcome: result.details.outcome, text: String(result.content[0].text), asked };
}
/** Deletes one message the person typed, with its answer, as the chat's own delete does. */
async function deleteAsk(room: LearnRoom, ask: string): Promise<void> {
	setOneChat(room.agentId, true);
	const thread = kit.pa.getPersistentAgentThread(room.agentId, room.threadId) as any;
	const item = `i_ask_${++calls}`;
	kit.pa.writePersistentAgentThread(room.agentId, room.threadId, { ...thread, items: [{ kind: "user", id: item, text: ask }] });
	const gone = await deleteMessages(room.agentId, room.threadId, { what: { item }, preview: false, room: room.agentId });
	const { runtime } = kit.pa.getPersistentAgentThread(room.agentId, room.threadId) as any;
	room.session = kit.pa.openPersistentAgentPiSessionManager(room.agentId, runtime, cwd) as LearnRoom["session"];
	check("removedFrom" in gone && !JSON.stringify(room.session.getBranch()).includes(ask), `the ask is deleted, got ${JSON.stringify(gone)}`);
	await later();
}
/** A note that left memory because it was full. */
function moveOut(room: LearnRoom, text: string, learned?: string, topic = "Life"): void {
	appendArchive(room.agentId, [{ entry: { id: `mem_20260101_${String(++calls).padStart(4, "0")}`, kind: "fact", saved: learned ?? "2026-01-01", pinned: false, text, ...(learned ? { learned } : {}) }, why: "budget", topic, section: "memory" } as any]);
}

const TOLD = "My sister Odile keeps bees in Uster.";
const NOTE = "Their sister Odile keeps bees in Uster.";
const ASK = "Forget that my sister Odile keeps bees in Uster.";

try {
	await row("a note in Archived notes that says what they had the room forget is not read out, and the room says where it lies", async () => {
		for (const said of [[TOLD], []]) {
			const room = kit.makeRoom(`archived ${said.length}`);
			kit.said(room, TOLD);
			kit.answered(room, "Good to know.");
			moveOut(room, NOTE);
			moveOut(room, "The boiler in Uster was serviced in May.");
			check((await recall(room, "Odile bees Uster")).includes(NOTE), "the search finds the archived note first, or this proves nothing");
			const done = await forget(room, ASK, said);
			check(done.outcome === "none" && /Archived notes/.test(done.text) && !/Odile|bees/i.test(done.text), `the room is told that it lies there, without its words, got ${JSON.stringify(done)}`);
			const found = await recall(room, "Odile bees Uster");
			check(!/keeps bees|sister/i.test(found), `the search leaves it out, got ${found}`);
			check(found.includes("boiler in Uster"), `an archived note on something else is found, got ${found}`);
			check(readArchive(room.agentId).some((entry) => entry.text === NOTE), "it is theirs to put back or to delete for good");
			await closePart(room);
			check(!/keeps bees|sister/i.test(await recall(room, "Odile bees Uster")), "in the next chat too");
		}
	});

	await row("a deleted note's double in Archived notes stays out, one with another name or figure is found", async () => {
		const room = kit.makeRoom("doubles");
		const spare = "The spare key for the shop is with Karim.";
		await add(room, spare);
		moveOut(room, "The spare key for the shop lies with Karim.");
		moveOut(room, "The spare key for the cellar is with Selma.");
		const done = await forget(room, `Forget that the spare key for the shop is with Karim.`, [], [spare]);
		check(done.outcome === "deleted", `the note goes, got ${JSON.stringify(done)}`);
		const found = await recall(room, "spare key");
		check(!found.includes("Karim") && found.includes("Selma"), `got ${found}`);
	});

	await row("a note alike in memory, with another name or figure, doesn't bring the forgotten one back", async () => {
		for (const [text, alike, query] of [
			["The spare key for the shop is with Karim.", "The spare key for the shop is with Selma.", "spare key shop"],
			["The rent for the studio is 1,200 francs.", "The rent for the studio is 1,600 francs.", "rent studio"],
		] as const) {
			const room = kit.makeRoom("alike");
			kit.said(room, text);
			kit.answered(room, "Good to know.");
			await closePart(room);
			await add(room, text);
			await add(room, alike);
			moveOut(room, text);
			moveOut(room, alike.replace("for", "of"));
			const done = await forget(room, `Forget that ${text[0]!.toLowerCase()}${text.slice(1)}`, [], [text]);
			check(done.outcome === "deleted", `the note goes, got ${JSON.stringify(done)}`);
			const found = await recall(room, query);
			check(!/Karim|1,200/.test(found) && found.includes(alike) && found.includes(alike.replace("for", "of")), `got ${found}`);
			await ok("POST", room, "entries", { kind: "fact", topic: "Life", text });
			check(/Karim|1,200/.test((await recall(room, query)).split("archived")[1] ?? ""), "put back by the person, it is found again");
		}
	});

	await row("what only the chat said is forgotten: an archived note of another figure or year is found, one that says it is not", async () => {
		const room = kit.makeRoom("another figure");
		const said = "The studio's rent was 1,200 francs in 2024.";
		kit.said(room, said);
		kit.answered(room, "Good to know.");
		moveOut(room, "Their studio's rent was 1'200 francs in 2024.");
		moveOut(room, "The rent of the studio, 1,200 francs, went to Bruno in 2025.");
		moveOut(room, "Rent of the studio in 2024: 1 200 francs.");
		moveOut(room, "The studio's rent was too high in 2024.");
		moveOut(room, "The studio's rent was 1,600 francs in 2025.");
		moveOut(room, "The studio's rent was 1,300 francs in 2024.");
		await forget(room, "Forget that the studio's rent was 1,200 francs in 2024.", [said]);
		for (const when of ["here", "in the next chat"]) {
			const found = await recall(room, "studio rent");
			check(!/200|Bruno|too high/.test(found) && found.includes("1,600") && found.includes("1,300"), `${when}: got ${found}`);
			await closePart(room);
		}
	});

	await row("a name that stands only over an archived note tells what it is about too", async () => {
		const room = kit.makeRoom("heading");
		kit.said(room, TOLD);
		kit.answered(room, "Good to know.");
		moveOut(room, "Keeps bees on a roof.", undefined, "Odile");
		moveOut(room, "The boiler was serviced in May.", undefined, "Uster");
		await forget(room, ASK, [TOLD]);
		const found = await recall(room, "Odile bees roof boiler");
		check(!/bees|Odile/.test(found.split("matches").at(-1)!.replace(/"[^"]*"/g, "")) && found.includes("boiler"), `got ${found}`);
	});

	await row("told again after the forget and moved out later, it is found", async () => {
		const room = kit.makeRoom("told again");
		kit.said(room, TOLD);
		kit.answered(room, "Good to know.");
		await forget(room, ASK, [TOLD]);
		const day = new Date(Date.now() + 86_400_000 * 2).toISOString().slice(0, 10);
		moveOut(room, NOTE, day);
		check((await recall(room, "Odile bees Uster")).includes(NOTE), "a note learned on a later day was told anew");
	});
	await row("the message that asked is deleted: what it had the room forget is found no more than before", async () => {
		for (const [way, said, notes] of [["a note", [], [NOTE]], ["only the chat", [TOLD], []], ["the ask alone", null, []]] as const) for (const closed of [true, false]) {
			const at = `${way}, told ${closed ? "in a closed part" : "in the open one"}`;
			const room = kit.makeRoom("ask deleted");
			kit.said(room, `The bakery on the corner opens at six. ${TOLD} The tram to Oerlikon is number 14.`);
			kit.answered(room, "Good to know.");
			kit.said(room, "The boiler was serviced in May.");
			kit.answered(room, "Fine.");
			if (closed) await closePart(room);
			if (notes.length > 0) await add(room, NOTE);
			moveOut(room, "Sister Odile keeps bees, in Uster.");
			const long = "The harbour was rebuilt that spring, and the ferry left an hour later than it used to. ".repeat(9).trim();
			moveOut(room, `${long} Their sister Odile keeps bees in Uster. The lighthouse was painted white.\nThe boiler in Uster was serviced in May.`);
			await later();
			if (said) check((await forget(room, ASK, [...said], [...notes])).outcome === (notes.length > 0 ? "deleted" : "none"), `${at}: the forget is done, or this proves nothing`);
			else {
				kit.said(room, ASK);
				kit.answered(room, "Alright, that is forgotten.");
				await later();
			}
			kit.said(room, "What's 62 times 3?");
			kit.answered(room, "186.");
			const before = await recall(room, "Odile bees Uster");
			check(!/keeps bees|sister/i.test(before), `${at}: it is left out before, got ${before}`);
			const besideBefore = await recall(room, "bakery corner tram Oerlikon");
			await deleteAsk(room, ASK);
			const found = await recall(room, "Odile bees Uster");
			check(!/keeps bees|sister/i.test(found), `${at}: once the ask is deleted it is still left out, got ${found}`);
			const beyond = await recall(room, "lighthouse harbour boiler");
			check(beyond.includes("The lighthouse was painted white.") && beyond.includes("The boiler in Uster was serviced"), `${at}: the rest of a long archived note is found, got ${beyond}`);
			const kept = fs.readFileSync(forgottenByHandFile(room.agentId), "utf-8");
			check(!/Odile|sister|bees|Uster/i.test(kept), `${at}: no word of it is kept, got ${kept}`);
			const beside = await recall(room, "bakery corner tram Oerlikon");
			check(!closed || (beside === besideBefore && beside.includes("opens at six")), `${at}: what was told beside it is found as before, got ${beside}`);
			await closePart(room);
			check(!/keeps bees|sister/i.test(await recall(room, "Odile bees Uster")) && (await recall(room, "bakery corner")).includes("opens at six"), `${at}: nor in the next chat`);
			kit.said(room, "By the way, my sister Odile keeps bees in Uster, on the roof.");
			kit.answered(room, "Lovely.");
			await closePart(room);
			check((await recall(room, "Odile bees Uster")).includes("on the roof"), `${at}: told anew, it is found`);
		}
	});
	await row("two asks are deleted one after the other: each leaves out its own sentence of a long archived note", async () => {
		const room = kit.makeRoom("two asks");
		const bakery = "Bruno runs a bakery in Zug.", forgetBakery = "Forget that Bruno runs a bakery in Zug.";
		kit.said(room, `${TOLD} ${bakery}`);
		kit.answered(room, "Good to know.");
		moveOut(room, `${TOLD} The lighthouse was painted white. ${bakery} ${"The harbour was rebuilt that spring, and the ferry left an hour later than it used to. ".repeat(9).trim()}`);
		for (const [ask, said] of [[ASK, TOLD], [forgetBakery, bakery]] as const) {
			await forget(room, ask, [said]);
			await deleteAsk(room, ask);
		}
		const found = await recall(room, "lighthouse Odile bees Bruno bakery");
		check(!/keeps bees|bakery in Zug/.test(found) && found.includes("The lighthouse was painted white."), `got ${found}`);
	});
	await row("whose address it is counts as a name, whatever it ends in", async () => {
		for (const name of ["Peter", "Hartung", "Hornung"]) {
			const room = kit.makeRoom("a name in -ung");
			kit.said(room, `${name} wohnt am Sonnenweg 8.`);
			kit.answered(room, "Gut zu wissen.");
			kit.said(room, `Vergiss die Adresse vom ${name}.`);
			kit.answered(room, "Alles klar, ist vergessen.");
			await closePart(room);
			const found = await recall(room, "Sonnenweg Adresse");
			check(!found.includes("wohnt am"), `${name}: got ${found}`);
		}
	});
	await row("the whole conversation is deleted: an archived note that says what was forgotten there stays out, any other is found", async () => {
		for (const [way, said, notes] of [["a note", [], [NOTE]], ["only the chat", [TOLD], []]] as const) for (const closed of [true, false]) {
			const at = `${way}, forgotten ${closed ? "in a closed part" : "in the open one"}`;
			const room = kit.makeRoom("chat deleted");
			kit.said(room, TOLD);
			kit.answered(room, "Good to know.");
			if (notes.length > 0) await add(room, NOTE);
			moveOut(room, "Sister Odile keeps bees, in Uster.");
			moveOut(room, "The boiler in Uster was serviced in May.");
			await forget(room, ASK, [...said], [...notes]);
			if (closed) await closePart(room);
			await withRoomSaveLock(room.agentId, () => kit.pa.writePersistentAgentMementoBoundary(room.agentId, room.threadId, new Date(), { runtimeCwd: cwd }));
			const found = await recall(room, "Odile bees Uster");
			check(!/keeps bees|sister/i.test(found) && found.includes("boiler in Uster"), `${at}: got ${found}`);
		}
	});
	await row("a search beside the open chat, as a long job's or a scheduled run's, leaves out what was forgotten there", async () => {
		const room = kit.makeRoom("beside");
		kit.said(room, TOLD);
		kit.answered(room, "Good to know.");
		kit.said(room, "The tram to Oerlikon is number 14.");
		kit.answered(room, "Fine.");
		await closePart(room);
		moveOut(room, NOTE);
		await forget(room, ASK, [TOLD]);
		const other = kit.makeRoom("a job's own session").session;
		const found = await recall({ ...room, session: other }, "Odile bees Uster tram");
		check(!/keeps bees|sister/i.test(found) && found.includes("number 14"), `got ${found}`);
	});
	await row("the message that asked is edited: the note stays deleted, so what told it stays out, also once that message is deleted; its Undo brings both back", async () => {
		for (const then of ["edited", "edited and deleted", "undone"]) {
			const room = kit.makeRoom("ask edited");
			kit.said(room, TOLD);
			kit.answered(room, "Good to know.");
			await closePart(room);
			await add(room, NOTE);
			await later();
			kit.said(room, "The boiler was serviced in May.");
			const back = kit.answered(room, "Fine.");
			check((await forget(room, ASK, [], [NOTE])).outcome === "deleted", "the note goes");
			// As an edit of the last message steps back (edit-last-message.ts), and sends the new words in its place.
			room.session.branch(back);
			room.session.appendCustomEntry("edit-kept-steps", { kept: [], forgot: { whole: 1, shortened: 0 } });
			const instead = "Is it going to rain in Bern today?";
			kit.said(room, instead);
			kit.answered(room, "I can't tell.");
			if (then === "undone") await add(room, NOTE);
			if (then === "edited and deleted") await deleteAsk(room, instead);
			for (const when of ["in this chat", "in the next"]) {
				const found = await recall(room, "Odile bees Uster");
				check(/my sister/i.test(found) === (then === "undone"), `${then}, ${when}: got ${found}`);
				await closePart(room);
			}
		}
	});
} finally {
	await kit.learn.learnsSettledForTests();
	await app.close();
	model.close();
	fs.rmSync(home, { recursive: true, force: true });
}
if (failed > 0) {
	console.error(`forgotten stays out smoke: ${failed} failed`);
	process.exit(1);
}
console.log("forgotten stays out smoke: ok");
process.exit(0);
