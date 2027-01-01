// Whose word a learned note stands on (src/whose-word.ts), with a stand-in model that names whatever it likes as sources:
// - a page, a mail, a file or the room's own answer never takes the place of what the person told: a page's
//   figure is no note where it speaks against theirs, also when the person's question is named with it;
// - their own word changes the note, and so does taking up what a page said;
// - the room's own answer, a command's output and a list of search results are no note until the person takes them up;
// - what a page, a mail or a file says stays a note, marked with where it came from.
//
// Offline: a local stand-in model, no provider, no network beyond 127.0.0.1. Throwaway HOME.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { type LearnRoom, learnRooms, startLearnModel, writeLearnModelSettings } from "./smoke-learn-model.js";
import { SMOKE_SERVER_AUTH_ENV } from "./smoke-server-process.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "whose-word-"));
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
const { ofTheSame, onTheirWord, tells, withWriterNamed } = await import("../src/whose-word.js");

const json = (value: unknown) => `\`\`\`json\n${JSON.stringify(value)}\n\`\`\``;

const WEB = { name: "fetch_url", arguments: { url: "https://rents.example/a" } };
const RENT = "The rent of our flat is 900 a month.";
const PAGE = "PAGE Rents in the area: the rent of a flat is 1,200 a month.";
const DEARER = "The rent of our flat is 1,200 a month.";
interface Turn { hers: string; tool?: { name: string; arguments: Record<string, unknown> }; read?: string; answer: string; then?: string }
let trials = 0;
/** One told note, then one turn: what the room holds after a learn that names the rows whose words are given. */
async function after(turn: Turn, op: { change?: string; add?: string; topic?: string; from: string[] }): Promise<string[]> {
	const room: LearnRoom = kit.makeRoom(`whose word ${++trials}`);
	const refOf = (prompt: string, words: string) => {
		const line = prompt.slice(prompt.indexOf("## The chat")).split("\n").find((each) => /^\[M\d+/.test(each) && each.includes(words));
		check(line, `the call shows "${words}"`);
		return line.match(/^\[(M\d+)/)![1]!;
	};
	kit.said(room, `Please remember: ${RENT}`);
	kit.answered(room, "I will.");
	model.replyFor = (call) => json({ ops: [{ op: "add", topic: "Flat", text: RENT, sources: [refOf(call.prompt, "Please remember")] }] });
	await kit.learnNow(room);
	const notes = () => loadMemoryDocument(room.agentId, { migrate: false }).doc.topics.flatMap((topic) => topic.entries).filter((entry) => !/still forming/.test(entry.text));
	const id = notes()[0]?.id;
	check(id && notes().length === 1, `the rent is noted, got ${JSON.stringify(notes())}`);
	kit.said(room, turn.hers);
	if (turn.tool) kit.readTool(room, turn.read ?? "", turn.tool);
	kit.answered(room, turn.answer);
	if (turn.then) { kit.said(room, turn.then); kit.answered(room, "Fine."); }
	model.replyFor = (call) => {
		if (!call.prompt.includes("## The chat")) return json({ ops: [] });
		const sources = op.from.map((words) => refOf(call.prompt, words));
		return json({ ops: [op.change ? { op: "change", id, text: op.change, sources } : { op: "add", topic: op.topic ?? "Kilns", text: op.add, sources }] });
	};
	await kit.learnNow(room);
	return notes().map((entry) => `${entry.text.replace(/^- /, "")} [${entry.origin}]`);
}
const same = (got: string[], want: string[], message: string) => check(JSON.stringify(got) === JSON.stringify(want), `${message}, got ${JSON.stringify(got)}`);
const TOLD = `${RENT} [chat]`;

try {
	const ask: Turn = { hers: "What do flats cost here?", tool: WEB, read: PAGE, answer: "About 1,200." };
	for (const from of [["PAGE"], ["PAGE", "What do"], ["About 1,200"], ["What do", "PAGE", "About 1,200"]])
		same(await after(ask, { change: DEARER, from }), [TOLD], `a page's rent is no note beside the one they told (${from.join(" and ")})`);
	same(await after({ ...ask, then: "Thanks!" }, { change: DEARER, from: ["PAGE"] }), [TOLD], "thanks take nothing up");
	same(await after(ask, { add: "The rent of the flat is 1,200 a month.", topic: "Flat", from: ["PAGE"] }), [TOLD], "nor as a note of its own");
	same(await after({ ...ask, read: "Our house: 140 square metres. My old boiler is gone, says Rolf K." }, { add: "House is 140 square metres; old boiler is gone.", from: ["Our house"] }), [TOLD], "a page's writer speaks of their own house");
	check((await after({ ...ask, read: "We build boats in Thun." }, { add: "Norvane builds boats in Thun.", from: ["We build"] })).length === 2, "a firm named by its name is another matter");
	same(await after({ hers: "What do flats cost here?", answer: "Yours costs 1,200." }, { change: DEARER, from: ["Yours costs"] }), [TOLD], "the room's own answer changes nothing");
	pass("what the person told stays when a page or the room's own answer says otherwise");

	same(await after({ hers: "Our rent went up to 1,200.", answer: "Noted." }, { change: DEARER, from: ["Our rent", "Noted"] }), [`${DEARER} [chat]`], "their own word changes it");
	same(await after({ hers: "Our rent went up.", answer: "To how much?", then: "1,200 a month." }, { change: DEARER, from: ["To how much", "1,200 a month"] }), [`${DEARER} [chat]`], "also told in two messages");
	const taken = await after({ hers: "Read the new lease, please.", tool: WEB, read: "PAGE New lease: the rent of our flat is 1,200 a month.", answer: "The rent goes up.", then: "Right, that holds from now on." }, { change: DEARER, from: ["PAGE", "Right, that holds"] });
	check(taken.length === 1 && taken[0]!.startsWith(DEARER), `and what they take up from a page does, got ${JSON.stringify(taken)}`);
	pass("their own word changes it, and so does what they take up");

	const KILNS = "Tom Brandt sells kilns in Olten since 1998.";
	const look = (tool: Turn["tool"], then?: string): Turn => ({ hers: "Have a look?", tool, read: `PAGE ${KILNS}`, answer: "Done.", ...(then ? { then } : {}) });
	const BASH = { name: "bash", arguments: { command: "cat kilns.txt" } };
	const SEARCH = { name: "web_search", arguments: { query: "kilns" } };
	for (const tool of [BASH, SEARCH]) {
		same(await after(look(tool), { add: KILNS, from: ["PAGE"] }), [TOLD], `${tool.name} alone gives no note`);
		check((await after(look(tool, "Good, we buy from Tom Brandt then."), { add: KILNS, from: ["PAGE"] })).length === 2, `${tool.name} taken up does`);
	}
	same(await after({ hers: "Any idea who sells kilns?", answer: "Tom Brandt sells kilns in Olten since 1998." }, { add: KILNS, from: ["Tom Brandt"] }), [TOLD], "nor does the room's own answer");
	check((await after({ hers: "Any idea who sells kilns?", answer: "Tom Brandt sells kilns in Olten since 1998.", then: "Yes, let's take him." }, { add: KILNS, from: ["Tom Brandt"] })).length === 2, "agreed to, it does");
	pass("the room's own answer, a command's output and search results are kept once they are taken up");

	for (const [tool, origin] of [[WEB, "web"], [{ name: "mail_read", arguments: {} }, "email"], [{ name: "read", arguments: { path: "a.txt" } }, "file"]] as const)
		same(await after(look(tool), { add: KILNS, from: ["PAGE"] }), [TOLD, `${KILNS} [${origin}]`], `a ${origin} the room opened may give a note, marked so`);
	pass("a page, a mail and a file still give notes, marked with where they came from");

	// The three best customers were asked for, no answer came, and the first three rows of the file were noted as the person's word.
	const CSV = { name: "read", arguments: { path: "sales.csv" } };
	const SALES = "customer,month,amount\nC-1103,2025-01,120.50\nC-1047,2025-01,87.10\nC-1061,2025-02,45.00\nC-1040,2025-02,990.00";
	const BEST = "Best customers 2025: C-1103, C-1047, C-1061";
	const best = (hers: string, then?: string): Turn => ({ hers, tool: CSV, read: SALES, answer: "I couldn't finish that.", ...(then ? { then } : {}) });
	for (const hers of ["Who were our three best customers in 2025? It's all in sales.csv.", "Read sales.csv and tell me the three best customers of 2025.", "Lies sales.csv und nenn mir die drei besten Kunden 2025."])
		same(await after(best(hers), { add: BEST, from: [hers.slice(0, 12)] }), [TOLD], `an answer nobody gave is no note ("${hers}")`);
	check((await after(best("Who were our three best customers in 2025?", "C-1103, C-1047 and C-1061 are the best, I looked."), { add: BEST, from: ["C-1103, C-1047 and"] })).length === 2, "told by the person, it is one");
	check((await after(best("Who were our three best customers in 2025?", "Right, those are the ones to invite."), { add: BEST, from: ["Who were"] })).length === 2, "and taken up below, it is one");
	const mail = (hers: string): Turn => ({ hers, tool: { name: "mail_read", arguments: {} }, read: "PAGE Norvane delivers the kiln on 14 May 2027 for 12,400 francs.", answer: "Done." });
	check((await after(mail("Read the mail from Norvane, please."), { add: "Norvane delivers the kiln on 14 May 2027.", from: ["Read the mail"] })).length === 2, "a fact in the mail's own words stays");
	check((await after(mail("The supplier we chose is the one in the mail. Read it."), { add: "Chosen supplier: Norvane, 12,400 francs.", from: ["The supplier"] })).length === 2, "and one they tell part of");
	check((await after({ hers: "Can you remember that the deposit is nine hundred?", answer: "Noted, 900 francs." }, { add: "The deposit is 900 francs.", from: ["Can you"] })).length === 2, "and a number they wrote in words");
	pass("what the note-taker answers itself, out of a file, is no note");

	for (const typed of ["Thanks!", "Vielen Dank.", "Merci beaucoup !", "Ok, thank you very much", "What does it cost?", "Can you check it?", "¿Cuánto cuesta?", "Schreib mir eine Mail", "👍"]) check(!tells(typed), `"${typed}" tells nothing`);
	for (const typed of ["Yes, note that.", "Ja, genau.", "We take the second one.", "Thanks. We stay until June.", "D'accord, on prend celui-là."]) check(tells(typed), `"${typed}" tells something`);
	check(onTheirWord("Ida comes on 29 December.", undefined, [{ at: 2, who: "assistant" }], [{ at: 1, who: "person", typed: "Ida comes next Tuesday, can you note that?" }, { at: 2, who: "assistant" }]), "a room's \"noted\" stands on the message it answers");
	pass("what tells and what only asks or thanks, in several languages");
	const LETTER = "Please write a warm answer to this:\n\nIt's done, I signed! I start at the sawmill in Grindau on 1 March and give up my room in town. Only the cello has no place until summer. Hug, Jonna";
	const named = (text: string, ...typed: string[]) => withWriterNamed(text, typed);
	check(named("Starts at the sawmill in Grindau on 1 March 2027.", LETTER) === "Jonna: Starts at the sawmill in Grindau on 1 March 2027.", "news out of a letter says whose it is");
	check(named("Fängt am 1. März im Sägewerk in Grindau an.", "Schreib mir eine Antwort darauf:\n\nIch fange am 1. März im Sägewerk in Grindau an!\nJonna") === "Jonna: Fängt am 1. März im Sägewerk in Grindau an.", "in German too");
	for (const [text, ...typed] of [
		["Jonna starts at the sawmill in Grindau on 1 March 2027.", LETTER],
		["The sister starts at the sawmill in Grindau on 1 March 2027.", LETTER],
		["The cello can stay in the study until August.", LETTER, "The cello can stay in my study until August."],
		["Starts at the sawmill in Grindau on 1 March.", "I start at the sawmill in Grindau on 1 March."],
		["The deposit is 2,000 euros, due on 1 March.", "Is this fine:\n\nThe deposit is 2,000 euros, due on 1 March. Regards, Kiln Works"],
	] as const) check(named(text, ...typed) === text, `"${text}" stays as it is, got "${named(text, ...typed)}"`);
	check(ofTheSame("Der Hofladen ist samstags von 9 bis 16 Uhr offen.", "Der Hofladen ist samstags von 8 bis 13 Uhr offen."), "two hours of one shop are the same matter");
	check(!ofTheSame("Three rooms in Welsau cost 1,240 francs a month on average.", "Rent of the flat is 900 francs a month."), "an average in a town is another");
	pass("a note out of a pasted letter names who wrote it, and no other note changes");
	console.log("whose word smoke: passed");
} finally {
	await model.close();
	fs.rmSync(home, { recursive: true, force: true });
}
