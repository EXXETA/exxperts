// What a note says, and that it is there at all, survives what goes wrong around it:
// - a delete asked for in the chat leaves a note alone that was put right while the step waited, and says so;
// - a note kept shortened never loses only its "not", its "until" or a figure's minus;
// - a deleted note comes back with its days, its tick and what it came from;
// - what was done to a note kept shortened (its topic, its pin) stays where Undo makes it whole again;
// - an answer the app is killed in still has its line with Undo for the notes it deleted, and none where nothing went;
// - Undo all of a learn never puts back a copy of memory that was damaged since;
// - a note asked for once more in shorter words keeps the first ones when the shorter ones drop a figure or a "not";
// - an answer of the AI with a note nobody can read is asked for once more, and what it named in its own way is read;
// - a removal the AI gives no reason for stands only where the person's own message speaks of the note;
// - a long message that asks to put something on the list puts it there, and one that only holds a page doesn't;
// - a save the disk doesn't give just now stays, to be finished later;
// - an Undo says no while the archived notes can't be read, and a copy says no while a room can't be read;
// - a long text of an imported list is read to its end; a note put back is a way of working again.
//
// Offline: a local stand-in model, no provider, no network beyond 127.0.0.1. Throwaway HOME.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chatLinesOf, factsReply, type LearnCall, learnRooms, type LearnRoom, notesShownIn, SHORTEN_TASK, startLearnModel, writeLearnModelSettings } from "./smoke-learn-model.js";
import { SMOKE_SERVER_AUTH_ENV } from "./smoke-server-process.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "notes-kept-whole-"));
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
const { loadMemoryDocument, readArchive, writeMemoryDocument } = await import("../src/memory-entries-store.js");
const { applyUserEdit, findEntryLocation, restoreEntry } = await import("../src/memory-entries.js");
const { clearCommitIntent, commitIntentPath, readCommitIntent, settleCommits } = await import("../src/memory-commit.js");
const { deleteNotesAskedInChat } = await import("../src/forget-note.js");
const { wordsTakenOut } = await import("../src/words-taken-out.js");
const { forgottenRowKey } = await import("../src/persistent-room-tool-policy.js");
const { readChangeSaves } = await import("../src/memory-changes.js");
const { createPersistentAgentInstance } = await import("../src/persistent-agents.js");
const { addMemoryEntry, restoreDeletedNotes } = await import("../src/memory-entries-api.js");
const { lookAgainAt } = await import("../src/killed-turn-line.js");
const { settleRoom } = await import("../src/room-settle.js");
const { addForgotInChat, writeRunningTurn } = await import("../src/turn-pieces-store.js");
const { beginPersistentAgentTurn, finishPersistentAgentTurn } = await import("../src/persistent-agent-turns.js");
const { undoMemorySave } = await import("../src/memory-undo.js");
const { readImport } = await import("../src/memory-import-read.js");
const { planCopy } = await import("../src/copy-save.js");

let failed = 0;
function check(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}
async function row(name: string, run: () => Promise<void> | void): Promise<void> {
	try {
		await run();
		console.log(`  ok  ${name}`);
	} catch (error) {
		failed += 1;
		console.log(`  FAIL  ${name}: ${error instanceof Error ? error.message : String(error)}`);
	}
}
const ops = (list: object[]) => `\`\`\`json\n${JSON.stringify({ ops: list })}\n\`\`\``;
/** A note of the person's own, as the Memory tab saves it; answers its id. */
function add(room: LearnRoom, text: string, kind: "fact" | "item" = "fact"): string {
	addMemoryEntry(room.agentId, { kind, text });
	return kit.notesOf(room.agentId).find((entry) => entry.text.includes(text))!.id;
}
function edit(room: LearnRoom, id: string, text: string): void {
	const applied = applyUserEdit(loadMemoryDocument(room.agentId).doc, { op: "edit", id, text });
	writeMemoryDocument(room.agentId, applied.doc, { why: "user_edit", snapshotLabel: "edit", operation: "edit", entryId: id });
}
const turnPieceFile = (room: LearnRoom, piece: string) => path.join(room.dir, "runtime", "turn-pieces", `${room.threadId}.${piece}.json`);
const texts = (room: LearnRoom) => kit.noteTexts(room.agentId);
const noteOf = (room: LearnRoom, id: string) => kit.notesOf(room.agentId).find((entry) => entry.id === id);
/** What the disk doesn't give: a folder where the file belongs, as a file can't be made unreadable for root or on Windows. */
async function unreadable(file: string, during: () => Promise<void> | void): Promise<void> {
	const aside = `${file}.aside`;
	const there = fs.existsSync(file);
	if (there) fs.renameSync(file, aside);
	fs.mkdirSync(file, { recursive: true });
	try {
		await during();
	} finally {
		fs.rmSync(file, { recursive: true });
		if (there) fs.renameSync(aside, file);
	}
}
const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

try {
	await row("a delete asked for in the chat leaves a note that says something else by now, and answers what it says; the others go", async () => {
		const room = kit.makeRoom("Changed meanwhile");
		const [lena, rent] = [add(room, "Lena is allergic to nuts."), add(room, "The rent is 1,200 francs.")];
		const read = { [lena]: noteOf(room, lena)!.text, [rent]: noteOf(room, rent)!.text };
		edit(room, lena, "Lena is not allergic to nuts, only to bee stings.");
		const done = await deleteNotesAskedInChat(room.agentId, { noteIds: [lena, rent], read, key: "changed-1", allowed: () => true });
		check(typeof done === "object" && done.notes.length === 1 && done.notes[0].text.includes("rent"), `one note goes, got ${JSON.stringify(done)}`);
		check(done.changed?.length === 1 && done.changed[0].text.includes("bee stings") && texts(room).includes("bee stings"), `the changed one stays and is named, got ${JSON.stringify(done)}`);
	});

	await row("a note kept shortened keeps its \"not\", its \"until\" and a figure's minus; other words still go", () => {
		for (const [note, kept] of [
			["The deposit is not refundable.", "The deposit is refundable."],
			["Do not call before 9.", "Do call before 9."],
			["Der Vertrag ist nicht kündbar.", "Der Vertrag ist kündbar."],
			["The freezer runs at -18 degrees.", "The freezer runs at 18 degrees."],
			["The shop is closed until 4 May.", "The shop is closed 4 May."],
		]) check(wordsTakenOut(note, kept) === null, `"${kept}" is refused for "${note}", got ${wordsTakenOut(note, kept)}`);
		check(wordsTakenOut("The deposit is not refundable and Karim holds it.", "The deposit is not refundable.") !== null, "words that turn nothing go");
		check(wordsTakenOut("The freezer runs at -18 degrees in the cellar.", "The freezer runs at -18 degrees.") !== null, "a figure that keeps its minus stays right");
		check(wordsTakenOut("Tours are Monday to Friday, not on Sundays.", "Tours are Monday to Friday.") !== null, "a whole part with its own \"not\" may go");
		// The "not" goes with a word beside it, and what it said no to stays.
		const turned: Array<[string, string]> = [
			["Mira does not normally attend on Tuesdays. Imfeld pays the fee.", "Mira does attend on Tuesdays."],
			["Mira doesn't usually attend on Tuesdays.", "Mira does attend on Tuesdays."],
			["Mira kommt normalerweise nicht am Dienstag. Imfeld zahlt.", "Mira kommt am Dienstag."],
			["Mira kommt dienstags nicht. Imfeld zahlt.", "Mira kommt."],
			["The flat has no real garden, says Imfeld.", "The flat has garden."],
			["Mira komt meestal niet op dinsdag.", "Mira komt op dinsdag."],
			["Mira no viene nunca los martes.", "Mira viene los martes."],
			["Mira ne vient presque jamais le mardi.", "Mira vient le mardi."],
			["Mira hardly ever attends.", "Mira attends."],
			["Mira non viene quasi mai il martedì.", "Mira viene il martedì."],
			["Neither Rolf nor Mira eats meat.", "Mira eats meat."],
		];
		const plain: Array<[string, string]> = [
			["Selma has no car and brings the salads.", "Selma brings the salads."],
			["The meeting without Imfeld is on Monday.", "The meeting is on Monday."],
			["Mira does not normally attend on Tuesdays. Imfeld pays the fee.", "Mira does not normally attend on Tuesdays."],
			["Imfeld never pays on time. The fee is 300.", "The fee is 300."],
			["Selma, who has no sister, brings the salads.", "Selma brings the salads."],
			["Selma bringt den Salat und kommt nicht am Montag.", "Selma bringt den Salat."],
			["Selma bringt keinen Wein, sondern den Salat.", "Selma bringt den Salat."],
			["Crane driver for the Pergola Imfeld: Selma Roth, phone 555 01 77.", "Crane driver: Selma Roth, phone 555 01 77."],
			["Imfeld does not pay. Mira attends.", "Mira attends."],
			["Room 4 is free, not for Imfeld.", "Room 4 is free."],
			["Team lunch in June, no pork because of Imfeld", "Team lunch in June"],
			["Team lunch in June, no pork because of Imfeld", "Team lunch in June, no pork"],
		];
		for (const [note, kept] of turned) check(wordsTakenOut(note, kept) === null, `"${kept}" says the opposite of "${note}", got ${wordsTakenOut(note, kept)}`);
		for (const [note, kept] of plain) check(wordsTakenOut(note, kept) !== null, `"${kept}" may stay of "${note}"`);
	});

	await row("a deleted note comes back with its days, its tick and that the person changed it", async () => {
		const room = kit.makeRoom("Back as it was");
		const id = add(room, "Send the lease to Karim.", "item");
		edit(room, id, "Send the signed lease to Karim.");
		const ticked = applyUserEdit(loadMemoryDocument(room.agentId).doc, { op: "status", id, status: "done", today: "2026-03-04" });
		writeMemoryDocument(room.agentId, ticked.doc, { why: "user_edit", snapshotLabel: "edit", operation: "status", entryId: id });
		const file = path.join(room.dir, "L1b", "current.md");
		check(fs.existsSync(file), "the notes file is where this check looks");
		fs.writeFileSync(file, fs.readFileSync(file, "utf-8").replace(/saved=\d{4}-\d{2}-\d{2}/g, "saved=2026-03-02"));
		const before = noteOf(room, id)!;
		check(before.status === "done" && before.saved === "2026-03-02", `the item is ticked and from March, got ${JSON.stringify(before)}`);
		const done = await deleteNotesAskedInChat(room.agentId, { noteIds: [id], read: { [id]: before.text }, key: forgottenRowKey("back", "call_1"), allowed: () => true });
		check(typeof done === "object" && done.notes.length === 1 && !texts(room).includes("lease"), "the note is gone");
		restoreDeletedNotes(room.agentId, { undoOf: forgottenRowKey("back", "call_1"), notes: done.notes });
		const back = kit.notesOf(room.agentId).find((entry) => entry.text.includes("signed lease"))!;
		const marks = (entry: typeof before) => JSON.stringify([entry.text, entry.kind, entry.status, entry.saved, entry.updated, entry.edited, entry.learned, entry.parts]);
		check(back && marks(back) === marks(before), `it is as it was, got ${back && marks(back)} for ${marks(before)}`);
	});

	await row("Undo of a note kept shortened leaves the topic and the pin it was given since", async () => {
		for (const since of ["nothing", "moved", "pinned"] as const) {
			const room = kit.makeRoom(`Shortened, then ${since}`);
			const whole = "The trip to Lugano is in May and Karim pays the hotel.";
			const id = add(room, whole);
			const key = forgottenRowKey("short", `call_${since}`);
			const done = await deleteNotesAskedInChat(room.agentId, { noteIds: [id], shorten: { [id]: "The trip to Lugano is in May." }, key, allowed: () => true });
			check(typeof done === "object" && done.notes.length === 1, "a part is taken out");
			const kept = kit.notesOf(room.agentId).find((entry) => entry.text === "The trip to Lugano is in May.")!;
			const change = since === "moved" ? { op: "move" as const, id: kept.id, topic: "Holidays" } : since === "pinned" ? { op: "pin" as const, id: kept.id, today: "2026-03-04" } : null;
			if (change) writeMemoryDocument(room.agentId, applyUserEdit(loadMemoryDocument(room.agentId).doc, change).doc, { why: "user_edit", snapshotLabel: "edit", operation: change.op, entryId: kept.id });
			restoreDeletedNotes(room.agentId, { undoOf: key, notes: done.notes });
			const { doc } = loadMemoryDocument(room.agentId);
			const back = doc.topics.flatMap((topic) => topic.entries.map((entry) => ({ topic: topic.title, ...entry }))).filter((entry) => entry.text.includes("Lugano"));
			check(back.length === 1 && back[0]!.text === whole, `${since}: the note is whole again, once, got ${JSON.stringify(back)}`);
			check(back[0]!.pinned === (since === "pinned") && (back[0]!.topic === "Holidays") === (since === "moved"), `${since}: as it was given since, got ${back[0]!.topic}, pinned ${back[0]!.pinned}`);
		}
	});

	await row("an answer the app is killed in still shows what it deleted, with Undo", async () => {
		for (const [name, saved, erases] of [["the page saved nothing", false, true], ["the page saved the step", true, true], ["killed before anything went", false, false]] as const) {
			const room = kit.makeRoom(`Killed: ${name}`);
			const id = add(room, "Their alarm code is with Karim.");
			const callId = "call_killed", key = forgottenRowKey(room.threadId, callId);
			const file = turnPieceFile(room, "forgot");
			writeRunningTurn(room.agentId, room.threadId, { turnId: "turn_1", key: "k_killed", startedAt: Date.now(), continued: false, own: [{ kind: "user", id: "k_killed", text: "Forget the alarm code" }] });
			const step = { kind: "tool", id: "k_killed-t1", name: "memory_forget", args: {}, callId, status: "running" };
			if (saved) kit.pa.writePersistentAgentThread(room.agentId, room.threadId, { state: "active", model: CHAT, items: [{ kind: "user", id: "k_killed", text: "Forget the alarm code" }, step] } as any);
			// The app is gone right behind the erase: no result, no end of the turn.
			await deleteNotesAskedInChat(room.agentId, { noteIds: [id], key, allowed: () => true, keepForUndo: (notes) => { addForgotInChat(room.agentId, room.threadId, { callId, notes: [...notes] }); if (!erases) throw new Error("killed here"); } }).catch((error) => { if (erases) throw error; });
			check(fs.existsSync(file) && texts(room).includes("alarm code") === !erases, `${name}: the notes wait beside the turn, got ${texts(room)}`);
			lookAgainAt(room.dir);
			settleRoom(room.agentId);
			const items = kit.pa.getPersistentAgentThread(room.agentId, room.threadId)!.items as any[];
			const steps = items.filter((item) => item.kind === "tool");
			check(!fs.existsSync(file), `${name}: nothing is kept beside the chat any more`);
			check(items[0].id === "k_killed" && items.at(-1).kind === "system", `${name}: the question first, the stop line last, got ${JSON.stringify(items)}`);
			if (!erases) { check(steps.length === 0, `${name}: no line says a delete, got ${JSON.stringify(steps)}`); continue; }
			check(steps.length === 1 && steps[0].callId === callId && steps[0].details?.outcome === "deleted", `${name}: one step tells it, got ${JSON.stringify(steps)}`);
			check(restoreDeletedNotes(room.agentId, { undoOf: key, notes: steps[0].details.deleted }).restored === 1 && texts(room).includes("alarm code"), `${name}: Undo brings it back`);
		}
		const room = kit.makeRoom("Not killed");
		addForgotInChat(room.agentId, room.threadId, { callId: "call_1", notes: [{ text: "x" }] });
		const turn = beginPersistentAgentTurn(room.agentId, room.threadId, { key: "k_whole" });
		finishPersistentAgentTurn(room.agentId, room.threadId, { turnId: turn.turnId, terminalReason: "completed" });
		check(!fs.existsSync(turnPieceFile(room, "forgot")), "an answer that ends takes them along");
	});

	await row("Undo all of a learn goes note by note where the copy of memory from before it was damaged", async () => {
		for (const damaged of [false, true]) {
			const room = kit.makeRoom(`Copy ${damaged ? "damaged" : "whole"}`);
			add(room, "The landlord is Selma Roth.");
			kit.said(room, "FACT the cellar key is blue. FACT the bins go out on Tuesday.");
			kit.answered(room, "Noted.");
			model.replyFor = (call) => factsReply(call.prompt);
			await kit.learnNow(room);
			check(texts(room).includes("cellar key"), `it is learned, got ${texts(room)}`);
			const save = readChangeSaves(createPersistentAgentInstance(room.agentId)).filter((each) => each.kind === "chat-learn").at(-1)!;
			const copy = path.join(room.dir, save.record.paths.archivedL1bRelPath);
			const was = fs.readFileSync(copy, "utf-8");
			check(was.includes("Selma Roth"), "the copy holds the older note");
			if (damaged) fs.writeFileSync(copy, was.replace(/<!-- e: [^\n]*\n[^\n]*Selma Roth[^\n]*\n/, ""));
			check(fs.readFileSync(copy, "utf-8").includes("Selma Roth") === !damaged, "the copy is as this check wants it");
			undoMemorySave(room.agentId, save.saveId);
			check(texts(room).includes("Selma Roth") && !texts(room).includes("cellar key"), `${damaged ? "damaged" : "whole"}: the learn goes and the older note stays, got ${texts(room)}`);
		}
	});

	await row("a long note asked for in shorter words keeps the first ones where the shorter ones drop a figure or a \"not\"", async () => {
		const long = `the deposit of 4,800 francs is not refundable ${"and the agency keeps the papers of the flat in the cellar of the house on the hill ".repeat(6)}`.trim();
		const shorter = (words: string) => `\`\`\`json\n${JSON.stringify({ notes: [{ for: "L1", texts: [words] }] })}\n\`\`\``;
		for (const [name, words, taken] of [
			["not", "The deposit of 4,800 francs is refundable.", false],
			["figure", "The deposit is not refundable.", false],
			["whole", "The deposit of 4,800 francs is not refundable.", true],
		] as const) {
			const room = kit.makeRoom(`Shorter ${name}`);
			kit.said(room, `FACT ${long}.`);
			kit.answered(room, "Noted.");
			model.replyFor = (call) => (call.prompt.includes(SHORTEN_TASK) ? shorter(words) : factsReply(call.prompt));
			const calls = await kit.learnNow(room);
			check(calls.some((call) => call.prompt.includes(SHORTEN_TASK)), `${name}: shorter words are asked for`);
			check(texts(room).includes("not refundable") && texts(room).includes("4,800") && texts(room).includes("in the cellar") === !taken, `${name}: got ${texts(room).slice(0, 200)}`);
		}
	});

	await row("an answer with a note nobody can read is asked for once more; still unreadable, the notes that can be read are kept; an op named in the AI's own way is read at once", async () => {
		const good = (call: LearnCall) => ({ op: "add", topic: "Home", text: "The courier is Zelvik.", sources: [chatLinesOf(call.prompt)[0].ref] });
		const chat = (label: string) => {
			const room = kit.makeRoom(label);
			kit.said(room, "The courier is Zelvik and the budget is 4200 euros.");
			kit.answered(room, "Noted.");
			return room;
		};
		let calls = 0;
		const mended = chat("Mended");
		model.replyFor = (call) => ops([good(call), calls++ === 0 ? { op: "add", topic: "Home" } : { ...good(call), text: "The budget is 4200 euros." }]);
		await kit.learnNow(mended);
		check(calls === 2 && texts(mended).includes("4200") && texts(mended).match(/Zelvik/g)!.length === 1, `both facts are noted once after ${calls} asks, got ${texts(mended)}`);
		calls = 0;
		const still = chat("Still broken");
		model.replyFor = (call) => { calls += 1; return ops([good(call), { op: "add", topic: "Home" }]); };
		await kit.learnNow(still);
		check(calls === 2 && texts(still).includes("Zelvik"), `what can be read is kept after ${calls} asks, got ${texts(still)}`);
		calls = 0;
		const named = chat("Own names");
		model.replyFor = (call) => { calls += 1; const { op: _op, text, ...rest } = good(call); return ops([{ ...rest, op: "create", note: text }]); };
		await kit.learnNow(named);
		check(calls === 1 && texts(named).includes("Zelvik"), `the note is read at the first ask, got ${calls} asks and ${texts(named)}`);
	});

	await row("a removal that names no message takes a note out only where the person's own message speaks of it", async () => {
		const run = async (label: string, said: string) => {
			const room = kit.makeRoom(label);
			kit.said(room, "FACT their dentist is Dr Amsler in Uster.");
			kit.answered(room, "Noted.");
			model.replyFor = (call) => factsReply(call.prompt);
			await kit.learnNow(room);
			check(texts(room).includes("Amsler"), "the dentist is noted");
			kit.said(room, said);
			kit.answered(room, "All right.");
			model.replyFor = (call) => ops(notesShownIn(call.prompt).filter((note) => note.text.includes("Amsler")).map((note) => ({ op: "remove", id: note.id })));
			await kit.learnNow(room);
			return texts(room).includes("Amsler");
		};
		check(await run("Another matter", "What is a good soup for a cold evening with friends?"), "a chat about soup leaves the dentist noted");
		check(!(await run("The dentist", "I no longer go to Amsler, that is over.")), "the person's own word on the dentist takes the note out");
	});

	await row("a long message that asks for the list puts the item there; one that only holds a page with to-dos doesn't", async () => {
		const page = "The caretaker walks through the house every Monday and writes down what the tenants told him in the week before. ".repeat(25);
		const run = async (label: string, said: string) => {
			const room = kit.makeRoom(label);
			kit.said(room, said);
			kit.answered(room, "Done.");
			model.replyFor = (call) => ops([{ op: "add", topic: "Active Items", text: "Send the boiler form to Karim.", sources: [chatLinesOf(call.prompt)[0].ref] }]);
			await kit.learnNow(room);
			return kit.notesOf(room.agentId).some((entry) => entry.kind === "item" && entry.text.includes("boiler form"));
		};
		check(await run("Asks", `Please put sending the boiler form to Karim on my list. Here is the page it comes from:\n${page}`), "the item asked for is on the list");
		check(!(await run("Only a page", `What does this page say?\n${page}\nSend the boiler form to Karim.`)), "a page's own to-do is not");
	});

	await row("a pending save the disk doesn't give just now is not taken for none: it stays and is finished later", async () => {
		const room = kit.makeRoom("Pending");
		const file = commitIntentPath(room.dir, "forget");
		check(readCommitIntent(room.dir, "forget") === null, "no save waits at first");
		const quiet = console.error;
		await unreadable(file, () => {
			let threw = false;
			try { readCommitIntent(room.dir, "forget"); } catch { threw = true; }
			check(threw, "one that can't be read is an error, not none");
			console.error = () => {};
			try { settleCommits(room.agentId, room.dir); } finally { console.error = quiet; }
			check(fs.existsSync(file), "and it is not cleared away");
		});
		fs.writeFileSync(file, "{ broken");
		check(readCommitIntent(room.dir, "forget") === null, "one that is read and holds nothing is none, as before");
		clearCommitIntent(room.dir, "forget");
	});

	await row("an Undo says no while the archived notes can't be read, and takes nothing; read again, it works", async () => {
		const room = kit.makeRoom("Archive away");
		kit.said(room, "FACT the gym is in Wetzikon.");
		kit.answered(room, "Noted.");
		model.replyFor = (call) => factsReply(call.prompt);
		await kit.learnNow(room);
		kit.said(room, "The gym is in Uster now.");
		kit.answered(room, "Noted.");
		model.replyFor = (call) => ops(notesShownIn(call.prompt).filter((note) => note.text.includes("Wetzikon")).map((note) => ({ op: "change", id: note.id, text: "The gym is in Uster.", sources: [chatLinesOf(call.prompt)[0].ref] })));
		await kit.learnNow(room);
		check(texts(room).includes("Uster") && !texts(room).includes("Wetzikon"), `the gym moved, got ${texts(room)}`);
		const saveId = readChangeSaves(createPersistentAgentInstance(room.agentId)).filter((save) => save.kind === "chat-learn").sort((a, b) => b.ts - a.ts)[0].saveId;
		await unreadable(path.join(room.dir, "L1b", "archive", "entries.md"), () => {
			let said = "";
			try { undoMemorySave(room.agentId, saveId, new Date()); } catch (error) { said = reason(error); }
			check(said && texts(room).includes("Uster") && !texts(room).includes("Wetzikon"), `the Undo is refused and nothing changed, got "${said}" and ${texts(room)}`);
		});
		undoMemorySave(room.agentId, saveId, new Date());
		check(texts(room).includes("Wetzikon") && !texts(room).includes("Uster") && !readArchive(room.agentId).some((entry) => entry.text.includes("Wetzikon")), "then it is back, and in one place only");
	});

	await row("a copy for another computer is not made while a room's memory can't be read", async () => {
		const room = kit.makeRoom("Copied");
		add(room, "The piano tuner is Ferro.");
		const words = async () => (await planCopy()).entries.map((entry) => ("words" in entry && entry.words ? entry.words.toString() : "")).join("\n");
		check((await words()).includes("Ferro"), "the plan holds the notes as they are now, all of a room's memory at one moment");
		const read = fs.promises.readFile;
		(fs.promises as any).readFile = async (file: any, ...rest: any[]) => { if (String(file).startsWith(room.dir) && String(file).endsWith("current.md")) throw Object.assign(new Error("busy"), { code: "EBUSY" }); return await (read as any)(file, ...rest); };
		let said = "";
		try { await planCopy(); } catch (error) { said = reason(error); } finally { (fs.promises as any).readFile = read; }
		check(said.startsWith("Not everything in ") && said.endsWith(" can be read right now, so no copy was made. Try again in a moment."), `it says so, got "${said}"`);
	});

	await row("a long text of an imported list is read to its end", () => {
		const facts = Array.from({ length: 400 }, (_, at) => `The locker number ${1000 + at} belongs to the tenant of flat ${at + 1}.`);
		const read = readImport([{ name: "memories.json", text: JSON.stringify({ memories: [{ content: facts.join(" ") }] }) }], "other");
		const all = JSON.stringify([read.notes, read.leftOut]);
		check(facts.join(" ").length > 16_000 && all.includes("locker number 1399") && all.includes("locker number 1000"), `the last one is there, got ${read.notes.length} notes, ${read.leftOut.length} left out, ${all.length} characters`);
	});

	await row("a note put back is a way of working again, and still says which room it was copied from", () => {
		const room = kit.makeRoom("Way back");
		const id = add(room, "Answers in short sentences.");
		const doc = loadMemoryDocument(room.agentId).doc;
		const at = findEntryLocation(doc, id)!;
		const marks = { way: "0123456789abcd", copiedFrom: "Other room", copied: "2026-12-01" };
		const back = restoreEntry(applyUserEdit(doc, { op: "delete", id }).doc, { ...at.entry, ...marks, archived: "2026-12-02", why: "user", topic: at.topic.title, section: at.topic.section });
		const entry = back.topics.flatMap((topic) => topic.entries).find((each) => each.id === id)!;
		check(entry.way === marks.way && entry.copiedFrom === marks.copiedFrom && entry.copied === marks.copied, `got ${JSON.stringify(entry)}`);
	});
} finally {
	await kit.learn.learnsSettledForTests();
	model.close();
	fs.rmSync(home, { recursive: true, force: true });
}
if (failed > 0) {
	console.error(`notes kept whole smoke: ${failed} failed`);
	process.exit(1);
}
console.log("notes kept whole smoke: ok");
process.exit(0);
