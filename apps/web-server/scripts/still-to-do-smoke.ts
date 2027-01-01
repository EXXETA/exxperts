// A note that still says "to do" of what the person just told as done (src/still-to-do.ts), with a stand-in model whose
// learn keeps nothing of it, as a small AI did with a letter that had gone out:
// - the pair is asked about in one small call, and what is done goes: an open item is ticked, another note is archived;
// - a reply that names nothing leaves every note, and a note the learn saw to itself is asked about by no call;
// - no call for a question, a plan, something not done yet, another matter, a way of working or a long paste;
// - a secret in a note reaches the small call masked, and a note brought from elsewhere says so there.
//
// Offline: a local stand-in model, no provider, no network beyond 127.0.0.1. Throwaway HOME.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { type LearnRoom, learnRooms, startLearnModel, writeLearnModelSettings } from "./smoke-learn-model.js";
import { SMOKE_SERVER_AUTH_ENV } from "./smoke-server-process.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "still-to-do-"));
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
const { MEMORY_ACTIVE_ITEMS_TOPIC } = await import("../src/memory-entries.js");
const { maybeDone, stillToDoPrompt, withDoneTakenOut } = await import("../src/still-to-do.js");
const { WAYS_TOPIC } = await import("../src/ways-of-working.js");

const json = (value: unknown) => `\`\`\`json\n${JSON.stringify(value)}\n\`\`\``;
const NONE = json({ ops: [] });
const entriesOf = (room: LearnRoom) => loadMemoryDocument(room.agentId, { migrate: false }).doc.topics.flatMap((topic) => topic.entries).filter((entry) => !entry.text.includes("Durable understanding is still forming"));
const words = (room: LearnRoom) => entriesOf(room).map((entry) => entry.text.replace(/^[-*]\s+/, "")).join(" | ");

const LETTER = "Letter to the members still has to go out by 15 January.";
const WENT = "By the way, the letter to the members went out this morning.";
/** A room that holds one note, then hears `hers`, and learns again with the learn's own reply `second`. */
async function later(name: string, topic: string, text: string, hers: string, reply: string, second: (prompt: string) => string = () => NONE) {
	const room = kit.makeRoom(name);
	kit.said(room, `Please remember: ${text}`);
	kit.answered(room, "I will.");
	model.replyFor = (call) => json({ ops: [{ op: "add", topic, text, sources: [call.prompt.match(/^\[(M\d+)/m)?.[1]] }] });
	await kit.learnNow(room);
	check(words(room) === text, `the room holds its note, got ${words(room)}`);
	kit.said(room, hers);
	kit.answered(room, "Good.");
	model.replyFor = (call) => second(call.prompt);
	model.doneReplyFor = () => reply;
	const since = model.doneCalls.length;
	await kit.learnNow(room);
	return { room, asked: model.doneCalls.slice(since).map((call) => call.prompt) };
}

try {
	{
		const { room, asked } = await later("letter", "Club", LETTER, WENT, json({ done: ["N1"] }));
		check(asked.length === 1 && asked[0].includes(LETTER) && asked[0].includes("went out this morning"), "the note and what was said are asked about once");
		check(entriesOf(room).length === 0, `the letter is no note any more, got ${words(room)}`);
		const item = await later("item", MEMORY_ACTIVE_ITEMS_TOPIC, "Send the letter to the members", WENT, json({ done: ["N1"] }));
		check(item.asked.length === 1 && entriesOf(item.room)[0]?.status === "done", `an open item is ticked, got ${words(item.room)}`);
		// "done" on an ordinary note, as a small AI writes it: it takes a note out that says "to do", and does nothing to another.
		const done = (words: string) => (prompt: string) => json({ ops: [{ op: "done", id: prompt.match(new RegExp(String.raw`\[([\w-]+)[^\]]*\][^\n]*${words}`))?.[1], sources: [...prompt.matchAll(/^\[(M\d+)/gm)].map((each) => each[1]) }] });
		const said = await later("said-done", "Club", LETTER, WENT, json({ done: [] }), done("Letter to the members"));
		check(said.asked.length === 0 && entriesOf(said.room).length === 0, `a note called done goes with no further call, got ${words(said.room)}`);
		const JONNA = "The letters to the members are written by Jonna.";
		const other = await later("said-done-other", "Club", JONNA, WENT, json({ done: [] }), done("letters to the members"));
		check(words(other.room) === JONNA, `a note that says nothing of "to do" stays, got ${words(other.room)}`);
		pass("what was told as done is no longer kept as still to do");
	}
	{
		const { room, asked } = await later("other-letter", "Club", LETTER, "The letter to the members of the choir went out.", json({ done: [] }));
		check(asked.length === 1 && words(room) === LETTER, "a note the reply doesn't name stays");
		const broken = await later("broken", "Club", LETTER, WENT, "I think N1 is done.");
		check(words(broken.room) === LETTER, "so it does where the reply is no answer");
		const seen = await later("seen", "Club", LETTER, WENT, json({ done: ["N1"] }), (prompt) => json({ ops: [{ op: "remove", id: prompt.match(/\[([\w-]+)[^\]]*\][^\n]*Letter to the members/)?.[1], sources: [prompt.match(/^\[(M\d+)[^\n]*went out/m)?.[1]] }] }));
		check(seen.asked.length === 0 && entriesOf(seen.room).length === 0, `the learn's own change needs no call, got ${seen.asked.length} and ${words(seen.room)}`);
		pass("a doubt leaves the note, and the learn's own change costs nothing more");
	}
	const note = (text: string, topic = "Club") => ({ id: "e1", topic, text });
	const pairs = (text: string, hers: string, topic?: string) => maybeDone([], [note(text, topic) as any], [{ ref: "M1", who: "person", text: hers }]).length;
	for (const [text, hers] of [
		[LETTER, WENT],
		["The tax return must be filed by the end of March.", "I filed the tax return yesterday."],
		["Der Brief an die Mitglieder muss noch raus.", "Der Brief an die Mitglieder ist raus."],
		["Die Rechnung vom Gärtner ist noch offen.", "Hab die Rechnung vom Gärtner bezahlt."],
		["Il faut encore envoyer le dossier à la mairie.", "Le dossier est envoyé à la mairie."],
		["Falta pagar la factura del taller.", "La factura del taller está pagada."],
		["Bisogna inviare il modulo alla scuola entro venerdì.", "Il modulo per la scuola è stato inviato."],
	]) check(pairs(text, hers) === 1, `"${hers}" may end "${text}"`);
	for (const [text, hers] of [
		[LETTER, "Has the letter to the members gone out?"],
		[LETTER, "The letter to the members will be sent on Friday."],
		[LETTER, "The letter to the members isn't finished yet."],
		[LETTER, "The hedge is finished."],
		[LETTER, `The letter to the members went out. ${"Lorem ipsum dolor sit amet. ".repeat(30)}`],
		["The members' letter is written by Jonna.", WENT],
	]) check(pairs(text, hers) === 0, `"${hers}" asks nothing about "${text}"`);
	check(pairs("Letters to the members must be sent as PDF.", WENT, WAYS_TOPIC) === 0, "a way of working is never over by a job done");
	check(maybeDone([], [note(LETTER) as any], [{ ref: "M1", who: "assistant", text: WENT }]).length === 0, "the room's own words end nothing");
	check(maybeDone([{ op: "remove", id: "e1", sources: ["M1"] } as any], [note(LETTER) as any], [{ ref: "M1", who: "person", text: WENT }]).length === 0, "nor is a note asked about that goes already");
	pass("a job done is seen in six languages, and not in a question, a plan or another matter");
	{
		const each = [{ note: { ...note("The letter with key sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789 still has to go out."), broughtFrom: "ChatGPT" } as any, ref: "M1", said: WENT }];
		const prompt = stillToDoPrompt(each);
		check(!prompt.includes("abcdefghijklmnop") && /information only/i.test(prompt), `the call shows no secret and marks what was brought, got ${prompt.slice(-300)}`);
		check(withDoneTakenOut([], each, json({ done: ["N2", "N10", "e1"] })).length === 0, "and only a note it was shown can be named");
		pass("a secret is masked, and only shown notes can go");
	}
	console.log("still to do smoke: passed");
} finally {
	await model.close();
	fs.rmSync(home, { recursive: true, force: true });
}
