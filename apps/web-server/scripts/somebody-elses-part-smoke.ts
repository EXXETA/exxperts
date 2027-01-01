// "Forget everything about Kaspar Imfeld", where a note on his pergola is the one place with the crane driver's number
// (src/somebody-elses-part.ts):
// - the learn: only the words on the matter go, the rest stays as a note, and Undo brings the whole note back;
// - a reply that adds a word, leaves the matter in, or says nothing that can be read keeps nothing of the matter;
// - a note that says how to reach somebody else, and never names the matter, goes on no AI's word: the chat's line names it;
// - the room's own delete is told once of such a note, shortens it, and may still delete it whole, but for how to reach them;
// - a note on the matter alone costs no extra step.
//
// Offline: a local stand-in model, no provider, no network beyond 127.0.0.1. Throwaway HOME.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { type LearnRoom, learnRooms, startLearnModel, writeLearnModelSettings } from "./smoke-learn-model.js";
import { SMOKE_SERVER_AUTH_ENV } from "./smoke-server-process.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "somebody-elses-part-"));
const appDir = path.join(home, ".exxperts", "app");
const agentDir = path.join(home, ".exxperts", "agent");
const root = path.join(appDir, "personalized-agents");
const cwd = path.join(home, "work");
for (const dir of [appDir, agentDir, cwd]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, SMOKE_SERVER_AUTH_ENV, { HOME: home, USERPROFILE: home, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: root, LOG_LEVEL: "warn" });
delete process.env.EXXPERTS_STATE_HOME;
delete process.env.EXXPERTS_DATA_DIR;

function check(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}
const pass = (label: string) => console.log(`  ok  ${label}`);

const CHAT = { provider: "openai-compatible", model: "room-model" };
const model = await startLearnModel();
writeLearnModelSettings({ agentDir, appDir, url: model.url, models: [{ id: CHAT.model, contextWindow: 128_000 }] });
const kit = await learnRooms({ root, cwd, chat: CHAT, model });
const { loadMemoryDocument } = await import("../src/memory-entries-store.js");
const { addMemoryEntry } = await import("../src/memory-entries-api.js");
const { createPersistentRoomForgetTool } = await import("../src/persistent-room-forget-tool.js");
const { getPersistentAgentThread } = await import("../src/persistent-agents.js");
const { namesSomebodyElse } = await import("../src/asked-gone.js");
const { settledVerdicts, wayToReachIn } = await import("../src/somebody-elses-part.js");

const words = (id: string) => loadMemoryDocument(id, { migrate: "in-memory" }).doc.topics.flatMap((topic) => topic.entries).map((entry) => entry.text.replace(/^[-*]\s+/, "")).filter((text) => !/still forming/.test(text)).join(" | ");
const json = (ops: unknown[]) => `\`\`\`json\n${JSON.stringify({ ops })}\n\`\`\``;
const refOf = (prompt: string, words: string) => prompt.split("\n").find((line) => line.startsWith("[M") && line.includes(words))?.match(/^\[(M\d+)/)?.[1] ?? "";

const TOLD = "Für Kaspar Imfeld bauen wir eine Pergola aus Lärche. Sie muss bis 12. Juni 2027 stehen und kostet 9'400. Den Kran fährt Selma Roth, Telefon 555 01 77.";
const CRANE = "Kranfahrer für die Pergola Imfeld: Selma Roth, Telefon 555 01 77";
const DUE = "Die Pergola muss bis 12. Juni 2027 stehen und kostet 9'400";
/** The whole name: code knows whose note it is. "Pergola Imfeld" may be a Petra Imfeld to it. */
const BOTH = "Kranfahrer für Kaspar Imfeld: Selma Roth, Telefon 555 01 77";
const THEIRS = "Kranfahrer: Selma Roth, Telefon 555 01 77";
const ASK = "Lösch bitte alles zu Kaspar Imfeld.";

async function learned(name: string, crane: string, says: Record<string, string>, together = false) {
	const room = kit.makeRoom(name);
	const both = (call: { prompt: string }) => json([crane, DUE].map((text) => ({ op: "add", topic: "Werkstatt", text, sources: [refOf(call.prompt, "555 01 77")] })));
	model.toldReplyFor = () => json([]);
	model.withItReplyFor = (call) => `\`\`\`json\n${JSON.stringify({ notes: Object.fromEntries([...call.prompt.matchAll(/^- \[(N\d+)\] (.+)$/gm)].map((each) => [each[1], says[each[2]!] ?? "unclear"])) })}\n\`\`\``;
	kit.said(room, TOLD);
	kit.answered(room, "Notiert.");
	if (!together) {
		model.replyFor = both;
		await kit.learnNow(room, "pause");
		check(words(room.agentId).includes("555 01 77"), `noted first, got ${words(room.agentId)}`);
	}
	kit.said(room, ASK);
	kit.answered(room, "Verstanden.");
	model.replyFor = together ? both : () => json([]);
	const before = model.withItCalls.length;
	await kit.learnNow(room, "pause");
	const line = (getPersistentAgentThread(room.agentId, room.threadId)?.items ?? []).flatMap((item: any) => (item?.roomChange?.kind === "learned" ? [item.roomChange as { kept?: string[]; saveId?: string }] : [])).at(-1);
	return { room, notes: words(room.agentId), asked: model.withItCalls.slice(before), kept: (line?.kept ?? []).length, line };
}

try {
	const part = await learned("part", CRANE, { [CRANE]: THEIRS, [DUE]: "yes" });
	check(part.notes === `${CRANE} | ${DUE}` && part.kept === 2, `no note goes before they were asked, and the line names both, got ${part.notes}, ${part.kept}`);
	check(part.asked.length === 1 && part.asked[0]!.prompt.includes(CRANE), "the note that names both is asked about, in the one ask");
	const named = await learned("named", BOTH, { [BOTH]: THEIRS, [DUE]: "yes" });
	check(named.notes === `${BOTH} | ${DUE}` && named.kept === 2, `the same where the note says the whole name, got ${named.notes}, ${named.kept}`);
	const together = await learned("together", CRANE, { [CRANE]: THEIRS, [DUE]: "yes" }, true);
	check(together.notes === THEIRS, `told and asked in one learn, the same, got ${together.notes}`);
	pass("notes in memory stay and are named; of what was told before the ask in the same part only the crane driver's number is noted");

	for (const [name, says, why] of [
		["adds", "Kranfahrerin: Selma Roth, Telefon 555 01 77", "a word of the AI's own"],
		["leaves", "Kranfahrer Imfeld: Selma Roth, Telefon 555 01 77", "the matter still in it"],
		["figure", "Kranfahrer: Selma Roth, Telefon 555 01 78", "another number"],
		["empty", "Telefon 555 01 77", "nobody's number"],
		["unread", "unclear", "no answer"],
	] as const) {
		const other = await learned(name, BOTH, { [BOTH]: says, [DUE]: "yes" }, true);
		check(other.notes === "", `${why}: nothing that names the matter is noted, got ${other.notes}`);
	}
	pass("a part is kept only in the note's own words, with nothing of the matter in it");

	const APART = "Selma Roth fährt den Kran, Telefon 555 01 77";
	const apart = await learned("apart", APART, { [APART]: "yes", [DUE]: "yes" }, true);
	check(apart.notes === APART, `how to reach somebody else is left out on no AI's word, got ${apart.notes}`);
	const FOR = "Selma Roth fährt den Kran für die Pergola, Telefon 555 01 77";
	const cut = await learned("cut", FOR, { [FOR]: APART, [DUE]: "yes" }, true);
	check(cut.notes === APART, `a thing of the matter goes from their note too, got ${cut.notes}`);
	const all = await learned("cut by code", FOR, { [FOR]: "yes", [DUE]: "yes" }, true);
	check(all.notes === APART, `and by code where the AI would have the whole note go, got ${all.notes}, ${all.kept}`);
	const settled = (text: string, message: string, words: string[], says: "goes" | "stays") => settledVerdicts([{ id: "n", text, message, ask: "a" }], new Map([["n", says]]), [{ ref: "M2", at: 1, ask: "a", words, names: words } as never]).get("n");
	for (const [text, message, words, rest] of [
		["Selma Roth drives the crane for the pergola, phone 555 01 77", "We build a larch pergola for Kaspar Imfeld. Selma Roth drives the crane, phone 555 01 77.", ["kaspar", "imfeld"], "Selma Roth drives the crane, phone 555 01 77"],
		["Selma Roth conduit la grue pour la pergola, tél. 555 01 77", "Nous construisons une pergola pour Kaspar Imfeld. Selma Roth conduit la grue, tél. 555 01 77.", ["kaspar", "imfeld"], "Selma Roth conduit la grue, tél. 555 01 77"],
		["Selma Roth conduz a grua para a pérgola, 555 01 77", "A pérgola é do Kaspar Imfeld. Selma Roth conduz a grua, 555 01 77.", ["kaspar", "imfeld"], "Selma Roth conduz a grua, 555 01 77"],
	] as const) check(JSON.stringify(settled(text, message, [...words], "goes")) === JSON.stringify({ rest }), `"${text}" is cut, got ${JSON.stringify(settled(text, message, [...words], "goes"))}`);
	const SCHOOL = "Selma Roth gardens for the school, phone 555 01 77";
	check(settled(SCHOOL, "Kaspar Imfeld wants a pergola. Selma Roth gardens for the school, phone 555 01 77.", ["kaspar", "imfeld"], "goes") === "unclear" && settled(SCHOOL, "Kaspar Imfeld teaches at the school. Selma Roth gardens for the school, phone 555 01 77.", ["kaspar", "imfeld"], "stays") === "stays", "what isn't the matter's stays in their note, and what the AI leaves is left");
	pass("a note on somebody else that never names the matter stays, without the matter's thing");

	check(namesSomebodyElse(CRANE, ["imfeld", "kaspar"]) && !namesSomebodyElse("Kaspar Imfeld will die Pergola Imfeld aus Lärche", ["kaspar", "imfeld"]) && !namesSomebodyElse("Die Treppe Imfeld ist am Montag fertig", ["kaspar", "imfeld"]) && !namesSomebodyElse("Odile Brandt's kitchen is in dark oak", ["odile", "brandt"]), "the matter's own name and things are nobody else");

	let calls = 0;
	const questions: string[] = [], askedTimes = () => questions.length;
	let answer = true;
	const tried = (...notes: string[]) => {
		const room = kit.makeRoom(`tool ${++calls}`).agentId;
		for (const text of notes) addMemoryEntry(room, { kind: "fact", text });
		const typed = [ASK];
		const toolIn = (roomId: string, conversationId: string) => createPersistentRoomForgetTool({ roomId, conversationId, scheduled: () => false, typed: () => typed, readBesidesThePerson: () => false, mayChangeMemory: () => true, by: () => undefined, ran: () => {} });
		let tool: ReturnType<typeof toolIn> | undefined;
		return { room, call: async (params: object, of?: LearnRoom) => { const result = await ((tool ??= toolIn(of?.agentId ?? room, of?.threadId ?? "conversation_1")).execute as any)(`call_${++calls}`, { request: ASK, ...params }, undefined, undefined, { hasUI: true, ui: { confirm: async (_title: string, question: string) => { questions.push(question); return answer; } }, ...(of ? { sessionManager: { getBranch: () => of.session.getBranch() } } : {}) }); return { outcome: result.details.outcome as string, text: String(result.content[0].text) }; } };
	};
	const WISH = "Kaspar Imfeld will die Pergola aus Lärche";
	const shortens = tried(BOTH, WISH);
	const told = await shortens.call({ notes: [BOTH, WISH] });
	check(told.outcome === "unclear" && askedTimes() === 0 && words(shortens.room) === `${BOTH} | ${WISH}` && told.text.includes("somebody else") && told.text.includes("555 01 77"), `the room is told of their part before anything is asked, got ${words(shortens.room)}: ${told.text}`);
	await shortens.call({ notes: [WISH], shorten: [{ note: BOTH, keep: THEIRS }] });
	check(askedTimes() === 1 && [WISH, BOTH, THEIRS].every((text) => questions[0]!.includes(text)) && words(shortens.room) === THEIRS, `one question holds both, and their part stays, got ${words(shortens.room)}`);
	// Of four notes, those that say "Pergola Imfeld" were held back one by one, and asked about after the first was gone.
	const FOUR = ["Pergola aus Lärche für Kaspar Imfeld", "Pergola Imfeld muss bis 12. Juni 2027 stehen", "Kosten der Pergola Imfeld: 9'400", CRANE] as const;
	const told4 = kit.makeRoom("four");
	kit.said(told4, TOLD);
	kit.answered(told4, "Notiert.");
	model.replyFor = (call) => json(FOUR.map((text) => ({ op: "add", topic: "Werkstatt", text, sources: [refOf(call.prompt, "555 01 77")] })));
	await kit.learnNow(told4, "pause");
	check(words(told4.agentId) === FOUR.join(" | "), `the four are noted, got ${words(told4.agentId)}`);
	for (const start of [[], [FOUR[0]], FOUR] as const) {
		const four = tried();
		const before = askedTimes();
		if (start.length === 0) await four.call({ notes: [] }, told4);
		const first = await four.call({ notes: start.length === 0 ? [FOUR[0]] : start }, told4);
		check(first.outcome === "unclear" && askedTimes() === before && first.text.includes(CRANE), `named ${start.length} of them, it hears of the rest before anything is asked, got ${first.text}`);
		answer = start === FOUR;
		const matter = await four.call({ notes: FOUR.slice(0, 3), shorten: [{ note: CRANE, keep: THEIRS }] }, told4);
		check(askedTimes() === before + 1 && FOUR.every((text) => questions.at(-1)!.includes(text)) && matter.outcome === (answer ? "deleted" : "declined"), `and one question holds the whole matter, got ${matter.text}`);
	}
	check(words(told4.agentId) === THEIRS, `after the yes their part stays, got ${words(told4.agentId)}`);
	// Two chats of ten on a real AI: it named both notes whole, and again when told that one holds her number.
	for (const crane of ["Kranfahrer für die Pergola ist Selma Roth, Telefon 555 01 77", "Selma Roth fährt den Kran für die Pergola Imfeld, Telefon 555 01 77"]) {
		const PROJECT = "Pergola aus Lärche für Kaspar Imfeld, fertig bis 12. Juni 2027, Kosten 9'400";
		const two = kit.makeRoom(`two ${++calls}`);
		kit.said(two, TOLD);
		kit.answered(two, "Notiert.");
		model.replyFor = (call) => json([PROJECT, crane].map((text) => ({ op: "add", topic: "Werkstatt", text, sources: [refOf(call.prompt, "555 01 77")] })));
		await kit.learnNow(two, "pause");
		const both = tried(), before = askedTimes();
		const steps = [];
		for (const notes of [[PROJECT], [PROJECT, crane], [PROJECT, crane]]) if (steps.at(-1)?.outcome !== "deleted") steps.push(await both.call({ notes }, two));
		const left = crane.replace(/ für die Pergola(?: Imfeld)?/, "");
		check(steps.at(-1)!.outcome === "deleted" && askedTimes() === before + 1 && questions.at(-1)!.includes(left) && words(two.agentId) === left, `one question, and her number stays, got ${words(two.agentId)}: ${JSON.stringify(steps)}`);
	}
	const whole = tried(BOTH);
	check((await whole.call({ notes: [BOTH] })).outcome === "not-shortened" && words(whole.room) === BOTH, "alone, nothing went yet");
	check((await whole.call({ notes: [BOTH] })).outcome === "deleted" && words(whole.room) === THEIRS && questions.at(-1)!.includes(THEIRS), `asked again as it was, their number stays, got ${words(whole.room)}`);
	const LEA = "Kaspar Imfeld wohnt neben Lea Amstad";
	const nobodys = tried(LEA);
	await nobodys.call({ notes: [LEA] });
	check((await nobodys.call({ notes: [LEA] })).outcome === "deleted" && words(nobodys.room) === "", `and one with nobody's number goes whole, got ${words(nobodys.room)}`);
	const PLAIN = "Imfeld: we build a larch pergola for Kaspar Imfeld, due by June. Selma Roth drives the crane, phone 555 01 77.";
	const ALL = "Delete everything about Kaspar Imfeld, please.";
	for (const [note, stays, ask, from] of [
		["Kranfahrer für die Pergola ist Selma Roth, Telefon 555 01 77", "Kranfahrer ist Selma Roth, Telefon 555 01 77"],
		["Selma Roth fährt den Kran für die Pergola Imfeld, Telefon 555 01 77", "Selma Roth fährt den Kran, Telefon 555 01 77"],
		["Selma Roth fährt den Kran für die Pergola von Kaspar Imfeld, Telefon 555 01 77", "Selma Roth fährt den Kran, Telefon 555 01 77"],
		["Kran für die Pergola fährt Selma Roth, Tel. 555 01 77", "Kran fährt Selma Roth, Tel. 555 01 77"],
		["- Selma Roth fährt den Kran bei Imfelds Pergola, Telefon: 555 01 77", "Selma Roth, Telefon: 555 01 77"],
		["Selma Roth drives the crane for Kaspar Imfeld's pergola, phone 555 01 77", "Selma Roth drives the crane, phone 555 01 77", ALL, PLAIN],
		["Crane driver for the pergola project is Selma Roth, selma@roth.example", "Selma Roth, selma@roth.example", ALL, PLAIN],
		["Kaspar Imfeld's crane driver is Selma Roth (555 01 77)", "Selma Roth, 555 01 77", ALL, PLAIN],
		["Kranfahrer für die Pergola ist Selma Roth, Telefon 555 01 77", null, "Lösch bitte alles zu Kaspar Imfeld, auch Selma Roth."],
		["Kranfahrer für die Pergola ist Selma Roth, Telefon 555 01 77", null, "Lösch bitte alles zu Kaspar Imfeld. Die Nummer von Selma auch."],
		["Kranfahrer für die Pergola ist Selma Roth", null],
		["Kaspar Imfeld, Telefon 555 01 88", null],
		["Pergola aus Lärche für Kaspar Imfeld, fertig bis 12. Juni 2027, Kosten 9'400", null],
		["555 01 77 is the number of Selma Roth", "stays", ALL, PLAIN],
	] as Array<[string, string | null, string?, string?]>) {
		const got = wayToReachIn([ask ?? ASK], note, () => from ?? TOLD);
		check((got === null || got === "stays" ? got : got.rest) === stays, `of "${note}" stays ${stays}, got ${JSON.stringify(got)}`);
	}
	const thing = tried(CRANE);
	check((await thing.call({ notes: [CRANE] })).outcome === "unclear" && words(thing.room) === CRANE, "one that names only their pergola stays, and the room asks whether it is meant");
	const plain = tried(WISH);
	check((await plain.call({ notes: [WISH] })).outcome === "deleted" && words(plain.room) === "", "a note on the matter alone goes in one step");
	pass("the room is told once that a note holds somebody else's part, and shortens it or deletes it; how to reach them stays either way");

	console.log("somebody-elses-part-smoke: all passed");
} finally {
	await model.close();
	fs.rmSync(home, { recursive: true, force: true });
}
process.exit(0);
