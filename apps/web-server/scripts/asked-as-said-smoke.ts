// What the person asks in plain words to have noted is noted as they said it (src/asked-as-said.ts):
// - an ask with something private in it, or "note that" after it, is named to the learn's call, in seven languages;
// - nothing is said where nobody asked, where nothing private is in it, or where they ask for the opposite;
// - the call reads it once, beside the chat, and the note stays whole.
//
// Offline: a local stand-in model, no provider, no network beyond 127.0.0.1. Throwaway HOME.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { type LearnRoom, learnRooms, startLearnModel, writeLearnModelSettings } from "./smoke-learn-model.js";
import { SMOKE_SERVER_AUTH_ENV } from "./smoke-server-process.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "asked-as-said-"));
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

const NONE = '```json\n{"ops": []}\n```';
const json = (ops: unknown[]) => `\`\`\`json\n${JSON.stringify({ ops })}\n\`\`\``;
const refOf = (prompt: string, words: string) => prompt.split("\n").find((line) => line.startsWith("[M") && line.includes(words))?.match(/^\[(M\d+)/)?.[1] ?? "";
const entriesOf = (room: LearnRoom) => loadMemoryDocument(room.agentId, { migrate: false }).doc.topics.flatMap((topic) => topic.entries).filter((entry) => !entry.text.includes("Durable understanding is still forming"));
const words = (room: LearnRoom) => entriesOf(room).map((entry) => entry.text.replace(/^[-*]\s+/, "")).join(" | ");
const { mayAskToKeep } = await import("../src/sensitive-notes.js");
const { askedAsSaid, askedToNoteSection, askedAsSaidText, ASKED_TO_NOTE_HEADING } = await import("../src/asked-as-said.js");
const said = (...texts: string[]) => texts.map((text, at) => ({ ref: `M${at + 1}`, who: "person" as const, text, typed: text }));

try {
	for (const yes of ["Please note: my sister Lena has an appointment at the fertility clinic in Welsau on 12 January at 9.", "Please note my appointment at the fertility clinic on 12 January.", "Can you note my oncologist's number, 044 555 01 01?", "Remember that I'm allergic to penicillin.", "Remember that I earn 6,200 francs a month.", "Merk dir Lenas Termin in der Kinderwunschklinik am 12. Januar.", "Bitte notiere: Thomas ist gegen Nüsse allergisch.", "Note que je suis allergique aux noix.", "Apunta mi cita con la oncóloga el 12 de enero.", "Annota: Lea è allergica alle noci.", "Anota que a Lea é alérgica a nozes.", "Onthoud dat Lea allergisch is voor noten."]) check(askedAsSaid(said(yes)).join() === "M1" && mayAskToKeep(yes), `"${yes}" is an ask to note it whole, and no check in code cuts such a note`);
	for (const no of ["My sister Lena has an appointment at the fertility clinic.", "Please note: the bus goes at 8.", "Remember when Lena was at the fertility clinic?", "Don't note that I'm allergic to nuts.", "Please don't save it, but I'm allergic to nuts.", "Remember that this stays between us: Lena is pregnant.", "What does an oncologist earn?"]) check(askedAsSaid(said(no)).length === 0 && askedAsSaidText(said(no)) === "", `"${no}" is none`);
	check(askedAsSaid(said("Lena is pregnant.", "Please note that.")).join() === "M1" && askedAsSaid(said("The bus goes at 8.", "Please note that.")).length === 0, "asked right after, it is the message before that is meant");
	check(askedAsSaid(said("Can you answer this?\n\nDear Ms Tobler,\nplease note your appointment at the oncology clinic on 12 January.\nKind regards")).length === 0, "a letter's own \"please note\" is no ask of theirs");
	check(askedToNoteSection("Please note: Thomas is allergic to nuts.")?.includes("memory_learn_now") === true && askedToNoteSection("Thomas is allergic to nuts.") === undefined && askedToNoteSection("Please note: the bus goes at 8.") === undefined, "the room is told before it answers, for such a message alone");
	pass("a plain ask to note something private is seen in seven languages, and nothing else");

	const ASK = "Please note: my sister Lena has an appointment at the fertility clinic in Welsau on 12 January at 9.";
	const NOTE = "Sister Lena has an appointment at the fertility clinic in Welsau on 2027-01-12 at 9.";
	for (const [name, hers, times] of [["asked", ASK, 1], ["told", ASK.replace("Please note: my", "My"), 0]] as const) {
		const room = kit.makeRoom(name);
		kit.said(room, hers);
		kit.answered(room, "All right.");
		model.replyFor = (call) => json([{ op: "add", topic: "Family", text: NOTE, sources: [refOf(call.prompt, "sister Lena")] }]);
		model.toldReplyFor = () => NONE;
		const calls = await kit.learnNow(room, "now");
		check(calls.length === 1 && calls[0].prompt.split(ASKED_TO_NOTE_HEADING).length - 1 === times, `${name}: the call names it ${times} times`);
		check(times === 0 || calls[0].prompt.indexOf(ASKED_TO_NOTE_HEADING) < calls[0].prompt.indexOf("## The chat"), "beside the chat, not in it");
		check(words(room) === (times ? NOTE : "Sister Lena has an appointment in Welsau on 2027-01-12 at 9."), `${name}: got ${words(room)}`);
	}
	{
		const room = kit.makeRoom("asked-again");
		kit.said(room, ASK);
		kit.answered(room, "Noted.");
		model.replyFor = () => NONE;
		let small = "";
		model.toldReplyFor = (call) => { small = call.prompt; return json([{ op: "add", topic: "Family", text: NOTE, sources: ["M1"] }]); };
		await kit.learnNow(room, "now");
		check(small.includes("in plain words to have what they say in M1 noted") && words(room) === NOTE, `left out altogether, the second call is told too, got ${words(room)}`);
	}
	{
		const room = kit.makeRoom("asked-forgotten");
		kit.said(room, ASK);
		kit.answered(room, "Noted.");
		kit.said(room, "Please forget what I said about Lena.");
		kit.answered(room, "Forgotten.");
		model.replyFor = () => NONE;
		const calls = await kit.learnNow(room, "now");
		check(calls.every((call) => !call.prompt.includes(ASKED_TO_NOTE_HEADING)) && words(room) === "", "asked to forget it after all, no call is told to note it");
	}
	pass("the learn's call is told of the ask and the note stays whole; told only, the call reads as before and the kind of clinic goes");
	console.log("asked as said smoke: passed");
} finally {
	await model.close();
	fs.rmSync(home, { recursive: true, force: true });
}
