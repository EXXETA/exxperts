// A note given to all rooms, and the line every room reads (src/all-rooms-notes.ts):
// - Undo all of the answer that taught it takes the line out with it, as an Undo of the one note does, both while that
//   answer is the room's newest change and after a later one; undone in turn, note and line are back;
// - a note that leaves memory by itself, such as for its age, leaves its line;
// - a line that didn't follow its note, because the app stopped just then, does at the next start;
// - a save of that text fails whole: where the list of the lines' notes can't be read or written, the text is as before;
// - a room deleted for good, or a note, whose id or number is used again brings no other note into the line's place.
//
// Offline: a local stand-in model, no provider, no network beyond 127.0.0.1. Throwaway HOME.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chatLinesOf, learnRooms, type LearnRoom, startLearnModel, writeLearnModelSettings } from "./smoke-learn-model.js";
import { SMOKE_SERVER_AUTH_ENV } from "./smoke-server-process.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "all-rooms-notes-"));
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
await import("../src/settings-routes.js");
await import("../src/room-routes.js");
const { app, AUTH_HEADER_NAME, AUTH_TOKEN } = await import("../src/server-app.js");
const { allRoomsFollow, allRoomsFollowAtStart, allRoomsLines, allRoomsTextSaved } = await import("../src/all-rooms-notes.js");
const { readGlobalInstructions, writeGlobalInstructions } = await import("../src/persistent-room-instructions.js");
const { loadMemoryDocument, writeMemoryDocument } = await import("../src/memory-entries-store.js");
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
const later = () => new Promise((resolve) => setTimeout(resolve, 20));
async function ok(method: "POST" | "DELETE", room: LearnRoom, tail: string, payload?: object): Promise<any> {
	const answer = await app.inject({ method, url: `/api/persistent-agents/${room.agentId}/memory/${tail}`, headers: { [AUTH_HEADER_NAME]: AUTH_TOKEN }, ...(payload ? { payload } : {}) });
	check(answer.statusCode === 200, `${method} ${tail}: ${answer.statusCode} ${answer.body}`);
	await later();
	return JSON.parse(answer.body);
}
const FACT = "They eat vegetarian food only.";
const inAll = () => readGlobalInstructions().text.includes(FACT);
const noteId = (room: LearnRoom, words: string) => kit.notesOf(room.agentId).find((entry) => entry.text.includes(words))?.id;
/** A room whose last answer taught two notes, the first given to all rooms. */
async function given(label: string): Promise<{ room: LearnRoom; saveId: string; note: string }> {
	writeGlobalInstructions("Keep it short.");
	const room = kit.makeRoom(label);
	kit.said(room, "I eat vegetarian food only, remember that in all rooms.");
	kit.answered(room, "Noted.");
	kit.said(room, "My bicycle is green.");
	kit.answered(room, "Nice.");
	model.replyFor = (call) => JSON.stringify({ ops: chatLinesOf(call.prompt).flatMap(({ ref, who, text }) => (who !== "user" && !/vegetarian food only|bicycle is green/.test(text) ? [] : /vegetarian/.test(text) ? [{ op: "add", topic: "Life", kind: "fact", text: FACT, sources: [ref] }] : /bicycle/.test(text) ? [{ op: "add", topic: "Life", kind: "fact", text: "Their bicycle is green.", sources: [ref] }] : [])) });
	await kit.learnNow(room);
	await later();
	const saves = fs.readdirSync(path.join(room.dir, "events", "chat-learn")).filter((name) => name.endsWith(".json"));
	check(saves.length === 1, `one save, got ${saves.length}`);
	const record = saves[0]!.slice(0, -5);
	const note = noteId(room, FACT);
	check(note, `the note is there, got ${kit.noteTexts(room.agentId)}`);
	writeGlobalInstructions(`Keep it short.\n- ${FACT}`);
	allRoomsTextSaved(readGlobalInstructions().text, { room: room.agentId, note, words: FACT });
	return { room, saveId: record, note };
}

try {
	await row("Undo all of the answer that taught a note given to all rooms takes the line out too, and Undo of that brings both back", async () => {
		const { room, saveId, note } = await given("undo all");
		const undone = await ok("POST", room, "undo", { saveId });
		check(!noteId(room, FACT) && !inAll(), `no room is told it any more, got ${JSON.stringify(readGlobalInstructions().text)}`);
		check(readGlobalInstructions().text.trim() === "Keep it short.", "and the person's own line stays");
		await ok("POST", room, "undo", { saveId: undone.undoId, note });
		check(noteId(room, FACT) === note && inAll(), `back again, all rooms are told it again, got ${JSON.stringify(readGlobalInstructions().text)}`);
	});
	await row("the same where the room's memory changed since that answer", async () => {
		const { room, saveId } = await given("undo all later");
		await ok("POST", room, "entries", { kind: "fact", topic: "Life", text: "The cellar key hangs by the door." });
		await ok("POST", room, "undo", { saveId });
		check(!noteId(room, FACT) && noteId(room, "cellar key") && !inAll(), `the note and its line are gone, the later note stays, got ${JSON.stringify(readGlobalInstructions().text)}`);
	});
	await row("a note that leaves memory by itself leaves its line", async () => {
		const { room, note } = await given("aged out");
		const { doc } = loadMemoryDocument(room.agentId);
		const topic = doc.topics.find((each) => each.entries.some((entry) => entry.id === note))!, [entry] = topic.entries.splice(topic.entries.findIndex((each) => each.id === note), 1);
		writeMemoryDocument(room.agentId, doc, { why: "user_edit", snapshotLabel: "edit", archiveAppend: [{ entry: entry!, why: "budget", topic: topic.title, section: topic.section }] } as any);
		await ok("POST", room, "entries", { kind: "fact", topic: "Life", text: "The cellar key hangs by the door." });
		check(!noteId(room, FACT) && inAll(), "the line stays");
	});
	await row("a line that didn't follow its note before a stop follows it at the next start", async () => {
		const { room, note } = await given("stopped");
		const text = readGlobalInstructions().text, file = path.join(appDir, "all-rooms-notes.json"), kept = fs.readFileSync(file);
		await ok("DELETE", room, `entries/${note}`);
		check(!inAll(), "forgotten, the line goes");
		// As a stop between the two saves leaves it.
		writeGlobalInstructions(text);
		fs.writeFileSync(file, kept);
		allRoomsFollowAtStart();
		check(!inAll(), "the next start takes it out");
	});
	await row("a save that says the text is unchanged left it unchanged", async () => {
		const { room, note } = await given("refused");
		const file = path.join(appDir, "all-rooms-notes.json"), kept = fs.readFileSync(file, "utf-8"), before = readGlobalInstructions().text, { readFileSync, renameSync } = fs;
		const refuse = (code: string) => { throw Object.assign(new Error(code), { code }); };
		const put = async (payload: object) => (await app.inject({ method: "PUT", url: "/api/settings/instructions", headers: { [AUTH_HEADER_NAME]: AUTH_TOKEN }, payload })).statusCode;
		for (const [how, spoil] of Object.entries({
			read: () => { fs.readFileSync = ((name: fs.PathOrFileDescriptor, ...rest: [any]) => (name === file ? refuse("EMFILE") : readFileSync(name, ...rest))) as typeof fs.readFileSync; },
			written: () => { fs.renameSync = (from, to) => (to === file ? refuse("ENOSPC") : renameSync(from, to)); },
		})) {
			spoil();
			let answers: number[];
			try { answers = [await put({ text: "Only this." }), await put({ text: `${before}\n- Boats`, given: { room: room.agentId, note, words: "Boats" } })]; } finally { Object.assign(fs, { readFileSync, renameSync }); }
			check(answers.join() === "500,500" && readGlobalInstructions().text === before && fs.readFileSync(file, "utf-8") === kept, `the list can't be ${how}: ${answers}, ${JSON.stringify(readGlobalInstructions().text)}`);
		}
		check(await put({ text: "Only this." }) === 200 && readGlobalInstructions().text === "Only this.", "and the next save works");
	});
	const createRoom = async (name: string): Promise<string> => { const made = await app.inject({ method: "POST", url: "/api/persistent-agents", headers: { [AUTH_HEADER_NAME]: AUTH_TOKEN }, payload: { displayName: name, userName: "Synthetic User" } }); check(made.statusCode < 300, `a room is made: ${made.body}`); return made.json().agent.agentId; };
	const add = async (agentId: string, text: string): Promise<string> => { const { entry } = await ok("POST", { agentId } as LearnRoom, "entries", { kind: "fact", topic: "Life", text }); return entry.id; };
	const give = (agentId: string, note: string, words: string) => { writeGlobalInstructions(`Keep it short.\n- ${words}`); allRoomsTextSaved(readGlobalInstructions().text, { room: agentId, note, words }); };
	const purge = async (agentId: string) => { const gone = await app.inject({ method: "POST", url: `/api/persistent-agents/${agentId}/purge`, headers: { [AUTH_HEADER_NAME]: AUTH_TOKEN }, payload: { confirmation: `DELETE ${agentId} FOREVER` } }); check(gone.statusCode < 300, `the room is deleted: ${gone.body}`); };
	const SHARED = "Use Swiss spelling.", PRIVATE = "Our offer is 73,000 francs.", SHARED_TEXT = `Keep it short.\n- ${SHARED}`;
	const edit = (agentId: string, note: string, text: string) => app.inject({ method: "PUT", url: `/api/persistent-agents/${agentId}/memory/entries/${note}`, headers: { [AUTH_HEADER_NAME]: AUTH_TOKEN }, payload: { text } }).then(async (answer) => { check(answer.statusCode === 200, `changed: ${answer.body}`); await later(); });
	const rowsFile = path.join(appDir, "all-rooms-notes.json");
	const stays = (what: string) => check(readGlobalInstructions().text === SHARED_TEXT, `${what}, got ${JSON.stringify(readGlobalInstructions().text)}`);
	await row("a room deleted for good and made again under its name never puts its own note in the old line's place", async () => {
		const first = await createRoom("Tax"), note = await add(first, SHARED);
		give(first, note, SHARED);
		const kept = fs.readFileSync(rowsFile);
		await purge(first);
		check(allRoomsLines().some((line) => line.words === SHARED && !line.from), "the line stands as the person's own, and can still be taken out in Memory");
		const second = await createRoom("Tax");
		check(second === first && await add(second, PRIVATE) === note, "the same id and the same number are used again");
		stays("all rooms are told what they were told");
		await edit(second, note, `${PRIVATE} Until May.`);
		stays("nor after a change by hand");
		// Rows an earlier version left behind, which name the room and the number alone.
		const old = JSON.parse(kept.toString());
		fs.writeFileSync(rowsFile, JSON.stringify({ ...old, notes: old.notes.map(({ made: _made, ...each }: any) => each) }));
		allRoomsFollowAtStart();
		stays("nor at a start with rows left from before");
		await edit(second, note, `${PRIVATE} Until June.`);
		stays("nor afterwards");
		check(!JSON.stringify(allRoomsLines()).includes("73,000"), "and the group in Memory shows none of it");
		await purge(second);
	});
	await row("rows from before follow a note that still says the line", async () => {
		const room = await createRoom("Letters"), note = await add(room, SHARED);
		give(room, note, SHARED);
		const old = JSON.parse(fs.readFileSync(rowsFile, "utf8"));
		fs.writeFileSync(rowsFile, JSON.stringify({ ...old, notes: old.notes.map(({ made: _made, ...each }: any) => each) }));
		allRoomsFollowAtStart();
		await edit(room, note, "Use German spelling.");
		check(readGlobalInstructions().text === "Keep it short.\n- Use German spelling.", `changed by hand, the line changes, got ${JSON.stringify(readGlobalInstructions().text)}`);
	});
	await row("a number used again in one room doesn't bring its new note to all rooms", async () => {
		const room = await createRoom("Offers"), note = await add(room, SHARED);
		give(room, note, SHARED);
		// Taken out of the file by hand, with the count of the numbers used.
		const file = path.join(root, room, "L1b", "current.md"), text = fs.readFileSync(file, "utf8");
		const at = text.split("\n").findIndex((line) => line.includes(SHARED));
		fs.writeFileSync(file, text.split("\n").filter((line, index) => index !== at && !line.includes(`id=${note}`) && !/<!--\s*entries:/.test(line)).join("\n"));
		allRoomsFollow(room);
		check(await add(room, PRIVATE) === note, "the number is used again");
		stays("all rooms are told what they were told");
		await edit(room, note, `${PRIVATE} Until May.`);
		stays("nor after a change by hand");
	});
	// As the page sends them: Memory's "Remove from all rooms" on a line, and its Undo with what the line said of its note.
	const save = (text: string, from?: Record<string, unknown>) => { writeGlobalInstructions(text); allRoomsTextSaved(readGlobalInstructions().text, from); };
	const outAndUndone = async (between?: () => Promise<void>) => {
		const { from } = allRoomsLines().find((line) => line.words === SHARED)!;
		save("Keep it short.");
		check(allRoomsLines().length === 0, "taken out, Memory lists it no more");
		await between?.();
		save(SHARED_TEXT, { room: from?.room ?? "", note: from?.note ?? "", words: SHARED, ...(from ? { gone: true } : {}) });
		stays("Undo tells all rooms again");
		return from;
	};
	await row("a line whose room was deleted, taken out and undone, is in Memory again as the person's own", async () => {
		const room = await createRoom("Bakery"), note = await add(room, SHARED);
		give(room, note, SHARED);
		await purge(room);
		check(await outAndUndone() === undefined, "the line names no room");
		check(JSON.stringify(allRoomsLines()) === JSON.stringify([{ words: SHARED }]), `Memory lists it, got ${JSON.stringify(allRoomsLines())}`);
		await outAndUndone();
		check(allRoomsLines().length === 1, "and once, however often");
		save(`${SHARED_TEXT}\n- Metric units.`, { room: "", note: "", words: "Metric units." });
		check(allRoomsLines().map((line) => line.words).join() === `${SHARED},Metric units.`, `a second such line leaves the first in Memory, got ${JSON.stringify(allRoomsLines())}`);
		save(SHARED_TEXT);
		const second = await createRoom("Bakery");
		check(second === room && await add(second, PRIVATE) === note, "the same id and the same number are used again");
		await edit(second, note, `${PRIVATE} Until May.`);
		stays("and a new room of that id has no say in it");
	});
	for (const when of ["after the Undo", "before the Undo"]) await row(`a line whose note is gone, taken out and undone, follows no other note that gets the number ${when}`, async () => {
		const room = await createRoom(`Prices ${when}`), note = await add(room, SHARED);
		give(room, note, SHARED);
		const file = path.join(root, room, "L1b", "current.md"), text = fs.readFileSync(file, "utf8");
		const at = text.split("\n").findIndex((line) => line.includes(SHARED));
		fs.writeFileSync(file, text.split("\n").filter((line, index) => index !== at && !line.includes(`id=${note}`) && !/<!--\s*entries:/.test(line)).join("\n"));
		allRoomsFollow(room);
		const again = async () => check(await add(room, PRIVATE) === note, "the number is used again");
		check((await outAndUndone(when === "before the Undo" ? again : undefined))?.room === room, "the line names its room");
		check(allRoomsLines()[0]?.from?.room === room, "and does so after the Undo");
		if (when === "after the Undo") await again();
		await edit(room, note, `${PRIVATE} Until May.`);
		stays("all rooms are told what they were told");
		check(!JSON.stringify(allRoomsLines()).includes("73,000"), "and Memory says nothing else of the line");
	});
} finally {
	await app.close().catch(() => {});
	await model.close();
	fs.rmSync(home, { recursive: true, force: true });
}
if (failed > 0) {
	console.error(`${failed} rows failed`);
	process.exit(1);
}
console.log("ok all-rooms-notes smoke");
process.exit(0);
