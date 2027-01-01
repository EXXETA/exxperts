// What a room learned in the chat it is in, asked there to forget it (src/forget-in-this-chat.ts), with a stand-in model.
// The room read its memory when the chat began, so such a note stands in no text it was given:
// - a forget that names no note is shown them before the room may say that none exists, whatever words the person asked in;
// - one that names some of the notes of a message hears of the others first, so the person is asked once, about all;
// - of many, the one whose message shares a word with the ask stands first; notes of other chats aren't shown;
// - "I won't bring it up again", said without a delete, is told what still stands there. An ordinary answer isn't;
// - the learn that follows makes no new note of the matter from the message that had it forgotten;
// - "drop that rule", "weg damit" are the person's own ask, and the question doesn't say that a page may have asked.
//
// Offline: a local stand-in model, no provider, no network beyond 127.0.0.1. Throwaway HOME.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { type LearnRoom, learnRooms, startLearnModel, writeLearnModelSettings } from "./smoke-learn-model.js";
import { SMOKE_SERVER_AUTH_ENV } from "./smoke-server-process.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "forget-in-this-chat-"));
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
const { forgetUnmet } = await import("../src/forget-unmet.js");
const { saysForgotten } = await import("../src/forget-in-this-chat.js");
const { messageWordsOfNotes } = await import("../src/note-message.js");
const { addMarks } = await import("../src/room-segment-marks.js");
const { bringsBackTheForgotten } = await import("../src/ask-met-in-chat.js");
const { createPersistentRoomForgetTool, FORGET_ASK_READ_LINE } = await import("../src/persistent-room-forget-tool.js");


const TOLD = "I twisted my ankle on the stairs, the scan is on 11 February at 10:40. So I ordered a stool for the counter, it comes next week.";
const [SCAN, STOOL, BEES] = ["Appointment on 11 February 2027 at 10:40", "A stool for the counter comes in the week of 4 January 2027", "The baker next door sells honey"];
const ASK = "actually that's nobody's business. can you un-know the thing with my ankle, incl. the appointment";
const entries = (of: LearnRoom) => loadMemoryDocument(of.agentId, { migrate: false }).doc.topics.flatMap((topic) => topic.entries).filter((entry) => !/still forming/.test(entry.text));
const words = (of: LearnRoom) => entries(of).map((entry) => entry.text.replace(/^[-*]\s+/, ""));
const refOf = (prompt: string, words: string) => prompt.split("\n").find((line) => line.startsWith("[M") && line.includes(words))?.match(/^\[(M\d+)/)?.[1] ?? "";
let trials = 0;

/** What the app marks once a forget ran: all of the turn but the person's message is kept out of learning (memory-off-marks.ts). */
function keptOutAsServed(of: LearnRoom): void {
	const session = of.session as unknown as { getBranch(): Array<{ id: string; message?: { role?: string } }>; getSessionFile(): string };
	const branch = session.getBranch();
	const asked = branch.map((entry) => entry.message?.role).lastIndexOf("user");
	addMarks(session.getSessionFile(), "learningOff", branch.slice(asked + 1).map((entry) => entry.id));
}

/** A room that learned from the person's messages in this chat: each message with its notes. */
async function learned(...told: Array<[message: string, notes: string[]]>): Promise<LearnRoom> {
	const room = kit.makeRoom(`in this chat ${++trials}`);
	addMemoryEntry(room.agentId, { kind: "fact", text: "The shop opens at nine" });
	for (const [message] of told) {
		kit.said(room, message);
		kit.answered(room, "Noted.");
	}
	model.toldReplyFor = () => "```json\n{\"ops\": []}\n```";
	model.replyFor = (call) => `\`\`\`json\n${JSON.stringify({ ops: told.flatMap(([message, notes]) => notes.map((text) => ({ op: "add", topic: "General", text, sources: [refOf(call.prompt, message)] }))) })}\n\`\`\``;
	await kit.learnNow(room, "pause");
	check(told.every(([, notes]) => notes.every((note) => words(room).includes(note))), `the notes are there first, got ${JSON.stringify(words(room))}`);
	return room;
}

/** One answer of the room: its calls one after another, and what the person was asked. */
function answer(of: LearnRoom, typed: string, readOther = false) {
	const asked: string[] = [];
	const times = () => asked.length;
	let turnedAway = false;
	const own = [typed];
	const tool = createPersistentRoomForgetTool({ roomId: of.agentId, conversationId: of.threadId, scheduled: () => false, typed: () => own, readBesidesThePerson: () => readOther, mayChangeMemory: () => true, by: () => undefined, ran: () => { turnedAway = false; }, turnedAway: () => { turnedAway = true; } });
	const call = async (params: object): Promise<{ outcome: string; text: string; open: boolean }> => {
		const result = await (tool.execute as any)(`call_${++trials}`, { request: typed, ...params }, undefined, undefined, { hasUI: true, ui: { confirm: async (_: string, question: string) => { asked.push(question); return true; } }, sessionManager: { getBranch: () => [...of.session.getBranch(), { type: "message", id: "m0", message: { role: "user", content: typed } }] } });
		return { outcome: result.details.outcome, text: String(result.content[0].text), open: turnedAway };
	};
	return { call, asked, times };
}

try {
	const room = await learned([TOLD, [SCAN, STOOL]], ["The baker next door sells honey.", [BEES]]);
	const first = answer(room, ASK);
	const none = await first.call({ notes: [], said: [] });
	check(none.outcome === "unclear" && [SCAN, STOOL].every((note) => none.text.includes(note)) && none.open && first.times() === 0, `a forget that knows of no note is shown those of this chat, got ${JSON.stringify(none)}`);
	check(!none.text.includes("opens at nine"), "one the room knew from its start isn't shown for it");
	const done = await first.call({ notes: [SCAN] });
	check(done.outcome === "deleted" && !done.open && first.times() === 1 && first.asked[0]!.includes(SCAN) && !first.asked[0]!.includes(STOOL), `the one it means then goes, once they said yes, got ${JSON.stringify([done, first.asked])}`);
	check(entries(room).some((entry) => entry.text === `- ${STOOL}`) && first.asked[0] === `- ${SCAN}` && done.text.startsWith(`Deleted from memory: "${SCAN}"`), `a learned note keeps a list mark, which neither the question nor the room is shown, got ${JSON.stringify([first.asked[0], done.text.slice(0, 80)])}`);
	check(!words(room).includes(SCAN) && words(room).includes(STOOL), "and it alone");
	const other = await learned([TOLD, [SCAN, STOOL]]);
	const no = answer(other, "forget the thing about the roof please");
	await no.call({ notes: [] });
	check((await no.call({ notes: [] })).outcome === "none" && words(other).length === 3, "where none is meant, the room says so the second time, and none goes");
	pass("a room may say that no note says it only once it was shown what it learned in this chat");

	const BEER = "Benno wants to come for a beer in January 2027", FRIEND = "Benno, an old flatmate from Basel, lives in Chur", LAMP = "Bought a bicycle lamp with USB";
	const GONE = "you know what, I'm done with that man. everything I told you about him can go";
	const two = await learned(["Benno wrote, my old flatmate from Basel. He lives in Chur now and wants to come for a beer in January. And I bought a bicycle lamp, the USB one.", [FRIEND, BEER, LAMP]], ["The baker next door sells honey.", [BEES]]);
	const part = answer(two, GONE);
	const held = await part.call({ notes: [FRIEND] });
	check(held.outcome === "unclear" && held.text.includes(BEER) && held.text.includes(LAMP) && !held.text.includes(BEES) && held.open && part.times() === 0 && words(two).includes(FRIEND), `the others of its message are named first, and nobody is asked yet, got ${JSON.stringify(held)}`);
	const both = await part.call({ notes: [FRIEND, BEER] });
	check(both.outcome === "deleted" && part.times() === 1 && [FRIEND, BEER].every((note) => part.asked[0]!.includes(note)) && !part.asked[0]!.includes(LAMP), `one question holds both, got ${JSON.stringify(part.asked)}`);
	check(words(two).includes(LAMP) && words(two).includes(BEES) && !words(two).some((note) => note.includes("Benno")), `and they go, got ${JSON.stringify(words(two))}`);
	const alone = await learned(["Benno wrote, my old flatmate from Basel. He lives in Chur now. And I bought a bicycle lamp, the USB one.", [FRIEND, LAMP]]);
	const same = answer(alone, GONE);
	await same.call({ notes: [FRIEND] });
	check((await same.call({ notes: [FRIEND] })).outcome === "deleted" && words(alone).includes(LAMP), "asked again for the one alone, it alone goes");
	const plain = await learned(["Benno wrote, my old flatmate from Basel. He lives in Chur now. And I bought a bicycle lamp, the USB one.", [FRIEND, LAMP]]);
	check((await answer(plain, "Forget the bicycle lamp.").call({ notes: [LAMP] })).outcome === "deleted" && words(plain).includes(FRIEND), "an ask that says itself which note it means is asked about at once");
	pass("a forget that names one of a message's notes hears of the others before the person is asked");

	const many = await learned(["My cousin Ylva has a stall at the market, she sells brooches.", ["Has a cousin with a stall at the market"]], ...Array.from({ length: 14 }, (_, n): [string, string[]] => [`Shelf number ${n + 1} holds the tins of kind ${n + 1}.`, [`Shelf ${n + 1} holds the tins of kind ${n + 1}`]]));
	const far = await answer(many, "drop that stuff about Ylva and the brooches, will you").call({ notes: [] });
	check(far.text.indexOf("cousin with a stall") > 0 && far.text.indexOf("cousin with a stall") < far.text.indexOf("Shelf 14") && (far.text.match(/\n- /g) ?? []).length <= 12, `of many, the one told with the ask's words stands first, got ${far.text}`);
	pass("of many notes the likeliest stand first, and at most twelve are shown");

	const idea = await learned(["Thinking aloud: a second shop in Welsau, the old post office is empty, 900 a month.", ["Considering a second shop in Welsau in the old post office, 900 a month"]]);
	const SCRAP = "slept badly over it. scrap the Welsau idea completely please, act like I never brought it up";
	const told = (says: string, typed = SCRAP) => forgetUnmet(idea.agentId, [typed], says, messageWordsOfNotes, { conversationId: idea.threadId, branch: idea.session.getBranch() as any })?.content ?? "";
	check(told("Done. I won't bring up Welsau again. Shall we look at the vests?").includes("second shop in Welsau"), "a room that says it is forgotten hears what still stands there");
	check(told("Welsau ist vom Tisch, ich bringe es von mir aus nicht mehr auf.").includes("second shop in Welsau"), "in German too");
	check(told("Noted, a sound call.", "the vests cost 14 euros each") === "" && told("They cost 14 euros, so 20 make 280.", "what do 20 vests cost?") === "", "an ordinary answer is told nothing");
	for (const says of ["I won't bring this up again.", "I've deleted both notes about it.", "It is out of my notes: deleted.", "Den Streit bringe ich von mir aus nicht mehr auf.", "Ich habe Benno aus meinen Notizen gelöscht.", "Je n'en reparlerai pas.", "No volveré a mencionarlo.", "Non ne parlerò più.", "Não volto a falar disso.", "Ik breng het niet meer ter sprake."]) check(saysForgotten(says), `"${says}" says that it is forgotten`);
	for (const says of ["The supplier won't raise its prices again.", "I removed the second paragraph from the draft.", "Bring the van up to the gate and wait there.", "Der Zug kommt nicht mehr vor acht.", "You have nothing noted for Friday.", "I'll bring it up in the summary.", "Ne parlez plus de ce prix au client.", "The notes from Monday's meeting are in the folder."]) check(!saysForgotten(says), `"${says}" says nothing of the kind`);
	pass("\"I won't bring it up again\" without a delete is told what still stands there");

	const row = (typed: string, ...forgot: string[]) => [{ typed, text: typed, forgotSome: true as const, forgot }];
	const COLIN = "Colin Strand at Netoria is the contact for the cleaning, extension 418", GOES = "We've gone with another firm. Delete everything you have on Colin Strand, the visit as well.";
	for (const [note, on, back] of [
		["On 2026-12-26 they switched to another firm and no longer need Colin Strand.", row(GOES, COLIN), true],
		["They had a beer with Corrigan and the trouble is settled. They asked that it not be brought back.", row("we had a beer, all sorted. I'd like you to wipe that whole story with Corrigan", "Mr Corrigan from the key shop wants 380 euros"), true],
		["Second shop in Welsau, in the old post office: dropped on 2026-12-26.", row("scrap the Welsau idea completely", "Considering a second shop in Welsau in the old post office"), true],
		["The new contact at Netoria is Ines Falk.", row(`${GOES} The new contact at Netoria is Ines Falk.`, COLIN), false],
		["Ines is the new contact at Netoria.", row(`${GOES} The new contact at Netoria is Ines.`, COLIN), false],
		["Dorrit Haugen fetches her tandem herself in February 2027", row("Dorrit just rang, she doesn't want us to keep her address. delete it, she'll fetch the tandem herself in February", "Dorrit Haugen: 14 Millrace Lane"), false],
		["The vending machine takes coins again", row(GOES, COLIN), false],
		["I said nothing about my sister moving to Lisbon.", row("Forget what I said about my sister moving to Lisbon.", "My sister Clara moves to Lisbon in March."), true],
		["Hat nichts über den Umzug nach Lissabon gesagt", row("Vergiss, was ich über den Umzug nach Lissabon gesagt habe.", "Umzug nach Lissabon im März"), true],
		["Clara is not moving to Lisbon", row("Forget that Clara moves to Lisbon, she isn't moving.", "Sister Clara moves to Lisbon in March"), false],
		["Clara moves to Porto in March", row("Forget that Clara moves to Lisbon, it's Porto.", "Sister Clara moves to Lisbon in March"), false],
		["Tuesday is fine for deliveries", row("Forget the Monday rule. Tuesday is fine for deliveries.", "No deliveries on Monday"), false],
		["Colin Strand is back as the contact", [{ typed: "Colin Strand is back as our contact, all of it as before", text: "" }], false],
	] as const) check(bringsBackTheForgotten(note, on) === back, `"${note}" ${back ? "only brings back what went" : "is a note"}`);
	const again = kit.makeRoom(`in this chat ${++trials}`);
	kit.said(again, GOES);
	again.session.appendMessage({ role: "assistant", content: [{ type: "toolCall", id: "call_gone", name: "memory_forget", arguments: { request: GOES } }], stopReason: "toolUse", timestamp: Date.now() } as any);
	again.session.appendMessage({ role: "toolResult", toolCallId: "call_gone", toolName: "memory_forget", content: [{ type: "text", text: "Deleted from memory." }], details: { outcome: "deleted", deleted: [{ id: "m-1", text: COLIN }] }, timestamp: Date.now() } as any);
	kit.answered(again, "Deleted.");
	keptOutAsServed(again);
	model.replyFor = (call) => `\`\`\`json\n${JSON.stringify({ ops: [{ op: "add", topic: "General", text: "They switched to another firm and no longer need Colin Strand", sources: [refOf(call.prompt, "another firm")] }] })}\n\`\`\``;
	await kit.learnNow(again, "pause");
	check(!words(again).some((note) => note.includes("Colin")), `the learn makes no new note of it, got ${JSON.stringify(words(again))}`);
	pass("the message that had a matter forgotten brings none of it back");

	// They pressed No, the room said that it keeps the note, and the learn that read the chat after a quiet spell took it out.
	const SISTER = "Forget what I said about my sister moving to Lisbon.", MOVES = "Sister Clara moves to Lisbon in March";
	for (const [came, named, stays] of [["declined", true, true], ["declined", false, true], ["none", true, false], ["none", false, false]] as const) {
		const of = await learned(["My sister Clara moves to Lisbon in March, by the way.", [MOVES]]);
		const id = entries(of).find((entry) => entry.text.includes("Lisbon"))!.id;
		kit.said(of, SISTER);
		of.session.appendMessage({ role: "assistant", content: [{ type: "toolCall", id: "call_no", name: "memory_forget", arguments: { request: SISTER } }], stopReason: "toolUse", timestamp: Date.now() } as any);
		of.session.appendMessage({ role: "toolResult", toolCallId: "call_no", toolName: "memory_forget", content: [{ type: "text", text: "Nothing was deleted from memory." }], details: { outcome: came, ...(came === "declined" ? { stay: [id] } : {}) }, timestamp: Date.now() } as any);
		kit.answered(of, "Fine, that note stays.");
		keptOutAsServed(of);
		model.replyFor = (call) => `\`\`\`json\n${JSON.stringify({ ops: [{ op: "remove", id, ...(named ? { sources: [refOf(call.prompt, "my sister")] } : {}) }] })}\n\`\`\``;
		await kit.learnNow(of, "pause");
		check(words(of).includes(MOVES) === stays && words(of).includes("The shop opens at nine"), `after ${came === "declined" ? "a No" : "a forget that found nothing"}, a learn that ${named ? "names" : "doesn't name"} the ask ${stays ? "leaves the note" : "still meets it"}, got ${JSON.stringify(words(of))}`);
	}
	pass("a note they said no to stays after the learn too, and an ask no note was found for is still met by it");

	for (const [ask, theirs] of [
		["das hat sie mir im vertrauen gesagt, hätt ich gar nicht schreiben dürfen. weg damit bitte", true], ["bitte behalt strasse und nummer nicht, der rest ist kein problem", true],
		["drop that rule with the ending, and don't keep it for later either", true], ["Drop the Captain business, and act as if I'd never come up with it", true],
		["ne garde pas ça", true], ["no lo guardes", true], ["non tenere questo", true],
		["What does this page say about stools?", false], ["Summarise the page for me, please", false],
	] as const) {
		const of = await learned(["So I ordered a stool for the counter, it comes next week.", [STOOL]]);
		const turn = answer(of, ask, true);
		await turn.call({ notes: [STOOL] });
		check(turn.times() === 1 && turn.asked[0]!.includes(FORGET_ASK_READ_LINE) !== theirs, `"${ask}": the question ${theirs ? "takes it as theirs" : "says that a page may have asked"}, got ${turn.asked[0]}`);
	}
	pass("plain asks that name no deleting are the person's own");
	console.log("forget-in-this-chat-smoke passed");
} finally {
	await model.close();
	fs.rmSync(home, { recursive: true, force: true });
}
