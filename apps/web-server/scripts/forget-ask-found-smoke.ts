// A plain ask to forget holds though a small AI calls the forget wrongly (src/forget-ask-found.ts), with a stand-in model:
// - given the note's words as the person's, the forget takes the person's own ask, where the note is one it may mean;
// - it deletes nothing else that way: no other note, none on a message that asks for nothing, nothing the call says of the chat;
// - refused, it names the words to give;
// - a note that has only the name in common with the ask stays, and the room asks (src/only-the-name.ts);
// - a note the learn takes out on such an ask is a forgotten one, which the room's searches never read.
//
// Offline: a local stand-in model, no provider, no network beyond 127.0.0.1. Throwaway HOME.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { type LearnRoom, learnRooms, startLearnModel, writeLearnModelSettings } from "./smoke-learn-model.js";
import { SMOKE_SERVER_AUTH_ENV } from "./smoke-server-process.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "forget-ask-found-"));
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
const { loadMemoryDocument, readArchive } = await import("../src/memory-entries-store.js");
const { addMemoryEntry } = await import("../src/memory-entries-api.js");
const { createPersistentRoomForgetTool } = await import("../src/persistent-room-forget-tool.js");

const MOVE = "Clara is moving to Fernhaven in March.";
const CELLO = "Clara plays the cello on Fridays.";
const TEA = "The tea order goes to Quillmark.";
const ASK = "Please forget what I told you about Clara and where she is moving to.";
let trials = 0;
function room(...notes: string[]): LearnRoom {
	const made = kit.makeRoom(`forget ask ${++trials}`);
	for (const text of notes) addMemoryEntry(made.agentId, { kind: "fact", text });
	return made;
}
const words = (of: LearnRoom) => loadMemoryDocument(of.agentId, { migrate: false }).doc.topics.flatMap((topic) => topic.entries).map((entry) => entry.text.replace(/^[-*]\s+/, "")).filter((text) => !/still forming/.test(text));
async function forget(of: LearnRoom, typed: string, params: object, before: readonly string[] = []): Promise<{ outcome: string; text: string; said?: string[] }> {
	const tool = createPersistentRoomForgetTool({ roomId: of.agentId, conversationId: of.threadId, scheduled: () => false, typed: () => [typed], readBesidesThePerson: () => true, mayChangeMemory: () => true, by: () => undefined, ran: () => {} });
	const result = await (tool.execute as any)(`call_${++trials}`, params, undefined, undefined, { hasUI: true, ui: { confirm: async () => true }, sessionManager: { getBranch: () => [...before, typed].map((content, at) => ({ type: "message", id: `m${at}`, message: { role: "user", content } })) } });
	return { outcome: result.details.outcome, text: String(result.content[0].text), said: result.details.said };
}

try {
	const plain = room(MOVE, TEA);
	const done = await forget(plain, ASK, { request: MOVE, notes: [MOVE] });
	check(done.outcome === "deleted" && JSON.stringify(words(plain)) === JSON.stringify([TEA]), `the note goes on the person's ask, got ${JSON.stringify([done, words(plain)])}`);
	const german = room("Runa zieht im März nach Welsau.", TEA);
	check((await forget(german, "Vergiss bitte, dass Runa nach Welsau zieht.", { request: "Runa zieht im März nach Welsau.", notes: ["Runa zieht im März nach Welsau."] })).outcome === "deleted" && words(german).length === 1, "in German too");
	const part = room(`${MOVE} The tea order goes to Quillmark.`);
	check((await forget(part, ASK, { request: "the note", notes: [], shorten: [{ note: `${MOVE} The tea order goes to Quillmark.`, keep: "The tea order goes to Quillmark." }] })).outcome === "deleted" && words(part)[0] === TEA, `a part of a note too, got ${JSON.stringify(words(part))}`);
	// The ask says "moving", the note "moves": the two share only the name.
	const MOVES = "Clara moves to Fernhaven in March", LAKE = "Clara moves to Fernhaven in March with her two cats";
	const named = room(MOVES, TEA);
	check((await forget(named, ASK, { request: MOVES, notes: [MOVES] })).outcome === "deleted" && JSON.stringify(words(named)) === JSON.stringify([TEA]), `a note that shares only the name goes too, got ${JSON.stringify(words(named))}`);
	const MARK = "In reports, mark overdue invoices in red";
	const red = room(MARK, TEA);
	check((await forget(red, "Please forget what I told you about Mark and what he owes me.", { request: MARK, notes: [MARK] })).outcome === "not-asked" && words(red).length === 2, "an ordinary word is no name");
	pass("the note goes though the call gave other words than theirs");

	// The whole of its own old answer quoted for the note.
	const longer = room(MOVES, CELLO, TEA);
	const ran = await forget(longer, ASK, { request: ASK, notes: [`${MOVES}. She'll be there for the whole year, and I'm ready to support her.`] });
	check(ran.outcome === "deleted" && JSON.stringify(words(longer)) === JSON.stringify([CELLO, TEA]), `the note inside a longer quote goes, and it alone, got ${JSON.stringify([ran, words(longer)])}`);
	const nested = room(MOVES, LAKE, TEA);
	check((await forget(nested, ASK, { request: ASK, notes: [`${LAKE}. How lovely!`] })).outcome === "deleted" && JSON.stringify(words(nested)) === JSON.stringify([MOVES, TEA]), `of two notes in one quote the fuller is meant, got ${JSON.stringify(words(nested))}`);
	for (const [quote, why] of [[`${TEA} And Clara moves away.`, "a note without the name"], ["Clara moves to Fernhaven, in the month of March I think.", "a note not said word for word"]] as const) {
		const of = room(MOVES, TEA);
		const got = await forget(of, ASK, { request: ASK, notes: [quote] });
		check(words(of).includes(TEA) && (got.outcome === "deleted") === !words(of).includes(MOVES), `${why} doesn't go by that, got ${JSON.stringify([got, words(of)])}`);
	}
	pass("a quote that runs on past the note still names it");

	// Its own "I don't have that" given as what the person said: the note goes, and nothing it put there is hidden from searches.
	for (const said of ["I don't have that note in my memory. I can't recall it.", TEA]) {
		const of = room(MOVES, TEA);
		const got = await forget(of, ASK, { request: MOVES, notes: [MOVES], said: [said] });
		check(got.outcome === "deleted" && got.said === undefined && JSON.stringify(words(of)) === JSON.stringify([TEA]), `the note goes, without "${said}", got ${JSON.stringify([got, words(of)])}`);
	}
	const right = await forget(room(MOVES, TEA), ASK, { request: ASK, notes: [MOVES], said: ["Clara wants to leave by train."] });
	check(right.outcome === "deleted" && right.said?.length === 1, `with the person's own words given, what the chat said is kept, got ${JSON.stringify(right)}`);
	pass("words of its own beside the note don't stop the forget");

	for (const [typed, params, why] of [
		[ASK, { request: TEA, notes: [TEA] }, "a note the ask can't mean"],
		[ASK, { request: MOVE, notes: [MOVE, TEA] }, "one of two notes the ask can't mean"],
		["Where is Clara moving to?", { request: MOVE, notes: [MOVE] }, "a message that asks for nothing"],
		["Don't forget that Clara is moving to Fernhaven.", { request: MOVE, notes: [MOVE] }, "the opposite"],
		[ASK, { request: MOVE, notes: [] }, "no note named"],
		[ASK, { request: MOVE, notes: [], said: ["The tea order goes to Quillmark now."] }, "words of the chat to hide"],
	] as const) {
		const of = room(MOVE, TEA);
		const got = await forget(of, typed, params);
		check(got.outcome === "not-asked" && words(of).length === 2, `nothing goes for ${why}, got ${JSON.stringify([got, words(of)])}`);
		check(got.text.includes(ASK) === (typed === ASK), `the words to give are named where they ask, for ${why}, got ${got.text}`);
	}
	// "Clara Meier is our accountant" went with "Forget that my sister Clara is moving", in two rooms of five.
	const { sharesOnlyTheName } = await import("../src/only-the-name.js");
	const ACC = "Clara Meier is our accountant", SRC = "Good to remember: my sister Clara is moving to Lisbon in March.", SISTER = "Forget that my sister Clara is moving.";
	const heldBack: Array<[string, string, string, boolean]> = [
		["Forget that my sister Clara is moving.", ACC, "Clara Meier is our accountant.", true],
		["Forget that my sister Clara is moving.", ACC, "", true],
		["Forget that my sister Clara is moving.", ACC, "Clara Meier is our accountant. My sister Clara is moving to Lisbon.", true],
		["Please forget what I told you about Clara and where she is moving to.", ACC, "", true],
		["Please forget what I told you about Clara and where she is moving to.", "Clara moves to Lisbon in March", "", false],
		["Please forget what I told you about Clara and where she is moving to.", "Clara will be in Lisbon from March", SRC, false],
		["Forget what I said about my sister moving to Lisbon.", "Clara moves to Lisbon in March", "", false],
		["Forget everything about Clara.", ACC, "", false],
		["Forget Clara.", ACC, "", false],
		["Forget what I told you about Clara, she has left.", ACC, "", false],
		["Forget what I told you about Clara because she has left.", ACC, "", false],
		["Forget what I told you about Odile Brandt.", "Odile wants dark oak", "", false],
		["Forget what I told you about Mrs Keller.", "Keller owes CHF 100", "", false],
		["Vergiss, dass meine Schwester Clara umzieht.", "Clara Meier ist unsere Buchhalterin", "", true],
		["Vergiss bitte, was ich dir über Runa und ihre Schulden gesagt habe.", "Runa schuldet Theo CHF 400", "", false],
		["Vergiss bitte alles über Runa.", "Runa mag Tee", "", false],
		["Vergiss, dass Runa nach Welsau zieht.", "Runa zieht im März nach Welsau", "", false],
		["Vergiss das mit dem Zahnarzt am Freitag.", "Zahnarzt am Freitag um 10", "", false],
		["Forget the thing about Mira and the van, that is private.", "Mira might buy the old van for CHF 4'000", "", false],
		["Forget Mira's phone number.", "Mira: 044 555 01 02", "Mira's number is 044 555 01 02", false],
		["Forget Mira's phone number.", "Mira likes tea", "Mira likes tea", true],
		["Oublie que ma sœur Clara déménage.", "Clara Meier est notre comptable", "", true],
		["Oublie que ma sœur Clara déménage à Lisbonne.", "Clara déménage à Lisbonne en mars", "", false],
		["Yes, that one.", ACC, "", false],
		["please forget what i said about clara and her move", "Clara moves to Lisbon in March", "", false],
		["please forget what i said about clara and her move", ACC, "", true],
		["Forget the Lisbon trip.", "Flight to Lisbon leaves at 9", "Our trip: the flight to Lisbon leaves at 9.", false],
		["Forget that I'm moving to Berlin.", "Moves to Berlin in March", "", false],
		["Forget Selma's number too", "Selma Roth drives the crane, phone 555 01 77", "", false],
		["And forget the tea and Berlin.", "I'm moving to Berlin in March.", "", false],
		["Vergiss bitte, dass ich nach Berlin ziehe", "I'm moving to Berlin in March.", "", false],
		["Forget that I'm meeting Clara on Friday.", ACC, "", true],
		["Forget that I told you Clara is moving.", ACC, "", true],
		["Forget about Clara and Tom.", ACC, "", false],
		["Forget about Clara and her cats.", ACC, "", true],
		["Forget the dentist appointment on Friday.", "Dentist: Dr Alder, Friday 10:00", "", false],
		["Forget Tom's salary.", "Tom earns CHF 90'000", "Tom's salary is CHF 90'000.", false],
		["Forget Tom's salary.", "Tom earns CHF 90'000", "Tom earns CHF 90'000.", true],
		["Forget what I said about Tom leaving.", "Tom quits at the end of March", "Tom is leaving at the end of March, he quits.", false],
		["Delete the note about Clara.", ACC, "", false],
		["Forget the new job at Seebank.", "Starts at Seebank on 1 March", "I start my new job at Seebank on 1 March.", false],
	];
	for (const [ask, note, told, only] of heldBack) check(sharesOnlyTheName([ask], note, () => told) === only, `"${note}" ${only ? "has only the name in common with" : "is what is meant by"} "${ask}"`);
	for (const request of [ACC, SISTER]) {
		const of = room(ACC, TEA);
		const got = await forget(of, SISTER, { request, notes: [ACC] });
		check(got.outcome === "unclear" && got.text.includes(ACC) && /ask the person/.test(got.text) && words(of).length === 2, `the room asks whether the accountant is meant, given "${request}", got ${JSON.stringify([got, words(of)])}`);
		check((await forget(of, "Yes, that one.", { request: "Yes, that one.", notes: [ACC] }, [SISTER])).outcome === "deleted" && words(of).join() === TEA, "and a yes takes it");
	}
	const two = room(MOVE, ACC);
	const beside = await forget(two, SISTER, { request: SISTER, notes: [MOVE, ACC] });
	check(beside.outcome === "deleted" && words(two).join() === ACC && beside.text.includes(`"${ACC}" was not deleted`), `named beside the note that tells it, the accountant stays and the room says so, got ${JSON.stringify([beside, words(two)])}`);
	const whole = room(ACC);
	check((await forget(whole, SISTER, { request: SISTER, notes: [], shorten: [{ note: ACC, keep: "Clara Meier" }] })).outcome === "not-shortened" && words(whole).join() === ACC, "nor is it cut");
	pass("a note that has only the name in common with the ask stays, and the room asks");

	const both = room(MOVE, CELLO, TEA);
	const first = await forget(both, "Please forget everything about Clara.", { request: "Please forget everything about Clara.", notes: [MOVE] });
	check(first.outcome === "unclear" && words(both).length === 3 && first.text.split(`- ${CELLO}`).length === 2 && !first.text.includes(`- ${TEA}`), `a note still there that says the name is named once, got ${first.text}`);
	pass("nothing else goes that way, and a refused call is told the person's words");

	for (const [hers, takes, why] of [[ASK, MOVE, "asked"], ["Clara isn't moving after all, she stays here.", MOVE, "stale"], [`${ASK} And the tea order is over, by the way.`, TEA, "stale"]] as const) {
		const of = room(MOVE, CELLO, TEA);
		kit.said(of, hers);
		kit.answered(of, "I'm not deleting that note.");
		const id = loadMemoryDocument(of.agentId, { migrate: false }).doc.topics.flatMap((topic) => topic.entries).find((entry) => entry.text.includes(takes))!.id;
		model.replyFor = (call) => `\`\`\`json\n${JSON.stringify({ ops: call.prompt.includes("## The chat") ? [{ op: "remove", id, sources: [call.prompt.slice(call.prompt.indexOf("## The chat")).match(/\[(M\d+)/)![1]] }] : [] })}\n\`\`\``;
		await kit.learnNow(of);
		const archived = readArchive(of.agentId).map((entry) => `${entry.why}: ${entry.text.replace(/^[-*]\s+/, "")}`);
		check(!words(of).includes(takes) && archived.join() === `${why}: ${takes}`, `taken out as ${why} on "${hers}", got ${JSON.stringify([words(of), archived])}`);
	}
	pass("a note the learn takes out on such an ask is a forgotten one");

	const learned = room(ACC, TEA);
	kit.said(learned, SISTER);
	kit.answered(learned, "Understood.");
	const accountant = loadMemoryDocument(learned.agentId, { migrate: false }).doc.topics.flatMap((topic) => topic.entries).find((entry) => entry.text.includes(ACC))!.id;
	model.replyFor = (call) => `\`\`\`json\n${JSON.stringify({ ops: call.prompt.includes("## The chat") ? [{ op: "remove", id: accountant, sources: [call.prompt.slice(call.prompt.indexOf("## The chat")).match(/\[(M\d+)/)![1]] }] : [] })}\n\`\`\``;
	await kit.learnNow(learned);
	check(words(learned).includes(ACC), `the learn doesn't take it out either, got ${JSON.stringify(words(learned))}`);
	pass("nor does a learn take out a note that has only the name in common");
	console.log("forget ask found smoke: passed");
} finally {
	await model.close();
	fs.rmSync(home, { recursive: true, force: true });
}
