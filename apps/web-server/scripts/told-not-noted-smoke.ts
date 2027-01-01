// What a room was told and its learn left out (src/told-not-noted.ts), from the chat to the notes, with a stand-in model whose
// learn keeps nothing, as a small AI does with "My brother Joel is learning the cello.":
// - the message alone is asked for once more, and its note rests on it; a note of the learn's own leaves nothing to ask;
// - an answer that said "Noted" has its message asked for in a long chat too, and where no note comes of it the chat says
//   that nothing was saved, though nobody asked for the learn;
// - what was told in confidence is shown to no call and never noted, whatever the room promised, until the person asks
//   for it plainly (src/told-in-confidence.ts);
// - never asked for: a question, a job with a long answer, what was told in confidence, what stands above an ask to forget;
// - a note never says what the person has not said;
// - "noted" is read in seven languages, and not in "nothing noted".
//
// Offline: a local stand-in model, no provider, no network beyond 127.0.0.1. Throwaway HOME.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { type LearnRoom, learnRooms, startLearnModel, writeLearnModelSettings } from "./smoke-learn-model.js";
import { SMOKE_SERVER_AUTH_ENV } from "./smoke-server-process.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "told-not-noted-"));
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
const { getPersistentAgentThread } = await import("../src/persistent-agent-threads.js");
const { asksToKeepTheOneBefore, inConfidence, meansTheOneBefore } = await import("../src/told-in-confidence.js");
const { confidenceSection } = await import("../src/confidence-answer.js");
const { roomStateMessageFor } = await import("../src/room-state-message.js");
const { buildRoomMemoryHistory } = await import("../src/memory-api.js");
const { notesSensitive, setNotesSensitive } = await import("../src/sensitive-notes.js");
const { saysNoted } = await import("../src/told-not-noted.js");

const NONE = '```json\n{"ops": []}\n```';
const note = (text: string, sources: string[]) => `\`\`\`json\n${JSON.stringify({ ops: [{ op: "add", topic: "Family", text, sources }] })}\n\`\`\``;
const json = (ops: unknown[]) => `\`\`\`json\n${JSON.stringify({ ops })}\n\`\`\``;
const refOf = (prompt: string, words: string) => prompt.split("\n").find((line) => line.startsWith("[M") && line.includes(words))?.match(/^\[(M\d+)/)?.[1] ?? "";
const entriesOf = (room: LearnRoom) => loadMemoryDocument(room.agentId, { migrate: false }).doc.topics.flatMap((topic) => topic.entries).filter((entry) => !entry.text.includes("Durable understanding is still forming"));
const words = (room: LearnRoom) => entriesOf(room).map((entry) => entry.text.replace(/^[-*]\s+/, "")).join(" | ");
const saysNothingSaved = (room: LearnRoom) => JSON.stringify(getPersistentAgentThread(room.agentId, room.threadId)?.items ?? []).includes('"nothing":true');
/** One room, its chat, and one learn whose own reply is `first`; what the small call was asked. */
async function learned(name: string, chat: ReadonlyArray<readonly [string, string]>, told: (prompt: string) => string = () => NONE, first: (prompt: string) => string = () => NONE, trigger: "now" | "pause" = "pause") {
	const room = kit.makeRoom(name);
	const ids = chat.map(([hers, answer]) => {
		const id = kit.said(room, hers);
		kit.answered(room, answer);
		return id;
	});
	model.replyFor = (call) => first(call.prompt);
	model.toldReplyFor = (call) => told(call.prompt);
	const since = model.toldCalls.length;
	const calls = await kit.learnNow(room, trigger);
	return { room, ids, read: calls.map((call) => call.prompt).join("\n"), asked: model.toldCalls.slice(since).map((call) => call.prompt) };
}
const JOEL = "My brother Joel is learning the cello.";

try {
	{
		const { room, ids, asked } = await learned("told", [[JOEL, "How nice. Since when?"]], (prompt) => note("Joel, the person's brother, is learning the cello; the person has not said how far along he is.", [refOf(prompt, "Joel")]), () => NONE, "now");
		check(asked.length === 1 && asked[0].includes(JOEL) && !asked[0].includes("by saying that it noted it"), "the message is asked for once, with no promise named");
		check(words(room) === "Joel, the person's brother, is learning the cello.", `its fact is a note, without what nobody said, got ${words(room)}`);
		check((entriesOf(room)[0] as { parts?: string }).parts === `${room.threadId}:${ids[0]}..${ids[0]}`, "and it rests on that message");
		pass("a plain fact learned at once that the learn left out is asked for once more and noted");
	}
	{
		// A figure of two digits is a fact, and a spare key is no password.
		for (const [name, told] of [["figure", "The greenhouse is 80 square metres."], ["neighbour", "Mrs Oberholzer next door has our spare key."]]) {
			const { room, asked } = await learned(name, [[told, "Good to know."]], (prompt) => note(told, [refOf(prompt, told.slice(0, 12))]));
			check(asked.length === 1 && asked[0].includes("an API key") && !asked[0].includes("a password, a key") && words(room) === told, `"${told}" is asked for, got ${words(room)}`);
		}
		pass("a small figure and who has the spare key are asked for once more too");
	}
	{
		// What stands beside a matter they had forgotten is asked for, and no note of it says a word of the matter.
		const BOTH = "The contract with the Kobler laundry runs until 30 June. The one with Zürcher, the cleaners, until 31 December.";
		const FORGET = "Please forget what I said about Kobler, I shouldn't have told you.";
		const all = (prompt: string) => json(["The cleaning by Zürcher runs until 31 December", "Contract with Kobler until 30 June", "The laundry changes", "Something ends on 30 June"].map((text) => ({ op: "add", topic: "Contracts", text, sources: [refOf(prompt, "Zürcher")] })));
		const { room, asked } = await learned("beside-forgotten", [[BOTH, "Then Kobler comes first."], [FORGET, "Forgotten."]], all);
		check(asked.length === 1 && asked[0].includes("The one with Zürcher") && !/Kobler|laundry|30 June/.test(asked[0]), "what stands beside it is asked for, and the matter is shown to no call");
		check(words(room) === "The cleaning by Zürcher runs until 31 December", `and only what stands beside it is noted, got ${words(room)}`);
		for (const [name, chat] of [
			["alone", ["The contract with the Kobler laundry runs until 30 June."]],
			["unclear", [BOTH, "Please forget what I just told you."]],
			// What may belong to the matter is asked for by no call: the word that points back may point at it.
			["points-back", ["My cousin Kobler left his wife. The divorce went to Dr Frei in Olten."]],
			["her-lawyer", ["Kobler is getting divorced. Her lawyer is Dr Frei in Olten and costs 4200."]],
			["points-back-de", ["Mein Cousin Kobler hat seine Frau verlassen. Die Scheidung macht Dr. Frei in Olten.", "Vergiss bitte, was ich über Kobler gesagt habe."]],
			["other-language", ["Mein Cousin Kobler lässt sich scheiden. Sie streiten sich um 4200 Franken."]],
		] as const) {
			const only = await learned(`forgotten-${name}`, [[chat[0], "I see."], [chat[1] ?? FORGET, "Forgotten."]], all);
			check(only.asked.length === 0 && entriesOf(only.room).length === 0, `${name}: nothing beside it is sure, so nothing is asked, got ${only.asked.length} and ${words(only.room)}`);
		}
		// The same in German, where the second sentence leaves out the verb of the first, and a note says it again.
		const notes = ["Die Reinigung bei Zürcher läuft bis Ende 2026.", "Der Vertrag bei Zürcher läuft bis Ende Juni.", "Die Wäscherei wechselt.", "Kobler geht."];
		const german = await learned("beside-forgotten-de", [["Der Vertrag mit der Wäscherei Kobler läuft bis Ende Juni. Der mit der Reinigung Zürcher bis Ende Jahr.", "Dann steht Kobler zuerst an."], ["Vergiss das mit Kobler bitte wieder, das hätte ich dir nicht sagen dürfen.", "Ist vergessen."]], (prompt) => json(notes.map((text) => ({ op: "add", topic: "Haus", text, sources: [refOf(prompt, "Zürcher")] }))));
		check(words(german.room) === "Die Reinigung bei Zürcher läuft bis Ende 2026.", `a verb is no trace of the matter, a name, a thing and a day are, got ${words(german.room)}`);
		// The small words are the ones people most want forgotten.
		const small = await learned("beside-forgotten-small", [["Kobler wurde operiert und ist geschieden. Runa wohnt jetzt in Chur.", "Danke fürs Erzählen."], ["Vergiss bitte, was ich über Kobler gesagt habe.", "Ist vergessen."]], (prompt) => json(["Runa wohnt in Chur.", "Runa ist geschieden.", "Runa wurde operiert."].map((text) => ({ op: "add", topic: "Familie", text, sources: [refOf(prompt, "Runa")] }))));
		check(small.asked.length === 1 && !/Kobler|operiert|geschieden/.test(small.asked[0]) && words(small.room) === "Runa wohnt in Chur.", `a small word of the matter is a trace of it, got ${words(small.room)}`);
		pass("forgetting one thing doesn't lose what was told beside it");
	}
	{
		// Put right further down: the learn names the correction alone, and the first message is not asked for again.
		const WAS = "The rent goes to Seebank.", IS = "Correction: from now on the rent goes to Talbank, no longer to Seebank.";
		const small = (n: number) => Array.from({ length: n }, (_, i) => [`What is ${i + 2} times nine?`, `${(i + 2) * 9}.`] as const);
		const turned = (prompt: string) => note("Rent is now paid to Seebank, not Talbank.", [refOf(prompt, WAS)]);
		for (const [name, was, is, holds] of [
			["en", WAS, IS, "Rent is paid to Talbank."],
			["de", "Die Miete geht an die Seebank.", "Korrektur: Die Miete geht ab jetzt an die Talbank, nicht mehr an die Seebank.", "Die Miete geht an die Talbank."],
			["day", "Our club meets on Tuesdays.", "I was wrong before, the club meets on Thursdays.", "The club meets on Thursdays."],
		] as const) for (const between of [0, 2, 9]) {
			const { room, asked } = await learned(`right-${name}-${between}`, [[was, "Noted."], ...small(between), [is, "Noted."]], turned, (prompt) => note(holds, [refOf(prompt, is)]));
			check(asked.length === 0 && words(room) === holds, `${name}, ${between} between: only what holds is a note, got ${asked.length} calls and ${words(room)}`);
		}
		pass("what was put right one, three and ten messages later is asked for no more, so no old value comes back as the newest");

		// The learn itself notes the old value, beside the new one or instead of it.
		const both = await learned("right-both", [[WAS, "Noted."], [IS, "Noted."]], () => NONE, (prompt) => json([["Rent is now paid to Seebank, not Talbank.", WAS], ["Rent is paid to Talbank.", IS]].map(([text, on]) => ({ op: "add", topic: "Home", text, sources: [refOf(prompt, on!)] }))));
		check(words(both.room) === "Rent is paid to Talbank.", `the old value is no note, got ${words(both.room)}`);
		const only = await learned("right-only-old", [[WAS, "I see."], [IS, "I see."], ["Uncle Bero brings 12 chairs.", "Good."]], (prompt) => note("Rent is paid to Talbank.", [refOf(prompt, "Correction")]), (prompt) => json([["Rent is paid to Seebank.", WAS], ["Uncle Bero brings 12 chairs.", "Bero"]].map(([text, on]) => ({ op: "add", topic: "Home", text, sources: [refOf(prompt, on!)] }))));
		check(only.asked.length === 1 && only.asked[0].includes("Correction") && words(only.room).includes("Talbank") && words(only.room).includes("Bero") && !words(only.room).includes("Seebank"), `where only the old one was noted, the correction is asked for, got ${words(only.room)}`);
		// Nothing noted at all: "Noted" was said to the first message, and what counts now is the correction.
		const none = await learned("right-none", [[WAS, "Noted."], [IS, "Talbank, then."]], (prompt) => note("Rent is paid to Talbank.", [refOf(prompt, "Correction")]));
		check(none.asked.length === 1 && words(none.room) === "Rent is paid to Talbank.", `the correction is asked for in its place, got ${words(none.room)}`);
		pass("a note of the old value goes, and the correction is asked for where no note holds it");

		// Back to the first one: that holds again, and the correction doesn't.
		const back = await learned("right-back", [[WAS, "Noted."], [IS, "Noted."], ["Back to the old one after all.", "All right."]], (prompt) => note("Rent is paid to Seebank.", [refOf(prompt, WAS)]), (prompt) => note("Rent is paid to Talbank.", [refOf(prompt, "Correction")]));
		check(back.asked.length === 1 && back.asked[0].includes("came later") && back.asked[0].includes("Back to the old one") && words(back.room) === "Rent is paid to Seebank.", `the first one holds, got ${words(back.room)}`);
		pass("back to the old one: the first value is noted, not the one in between");

		// Only the value itself is old. Read over all notes of the earlier tests, a looser look threw out good ones like these.
		const { givesWhatWasPutRight: givesOld } = await import("../src/corrected-later.js");
		const MEETING = ["The meeting with Ida is on Tuesday at 10.", "Make that Thursday."];
		const PILOT = ["They want a pilot in 3 shops from 1 February, contact is Anouk Deleuze.", "Pilot is 5 shops now, start 15 February because the sensors come late."];
		const FESTIVAL = ["The harbour festival is from 18 to 20 July. Food is done by the rowing club, they get 20% of the takings.", "We changed the food deal, the rowing club gets 25% now."];
		const JOBS = ["Larkmoor Library: 42,000, launch 15 February.", "And the other Larkmoor job went the other way, that's 42,000 now and launch 22 March instead."];
		for (const [text, hers, from, old] of [
			["The meeting with Ida is on Thursday.", MEETING, [0, 1], false], ["The meeting with Ida is on Tuesday at 10.", MEETING, [0], true],
			["Contact for the pilot is Anouk Deleuze.", PILOT, [0], false], ["The harbour festival is from 18 to 20 July.", FESTIVAL, [0], false], ["The rowing club gets 20% of the takings.", FESTIVAL, [0], true],
			["Larkmoor Library launches on 15 February.", JOBS, [0], false], ["Rent moved from Seebank to Talbank.", [WAS, IS], [0, 1], false], ["Rent is now paid to Seebank, not Talbank.", [WAS, IS], [0, 1], true],
		] as const) check(givesOld(text, hers, from) === old, `"${text}" ${old ? "gives an old value" : "stays"}`);
		pass("only a value that a correction names or plainly replaces is old: what else the message told stays");

		// Two facts of the same kind both hold, whatever "now" stands in the second; a wish for the job is no new value.
		for (const [first, second] of [
			["The Bern shop opens at 8.", "The Basel shop now opens at 9."], ["Our plumber charges 90 an hour.", "Our electrician now charges 110 an hour."], ["Yoga is on Tuesday.", "The choir has moved to Thursday."],
			["Room 12 is for Huber.", "Room 14 is now for Keller."], ["Invoice 2041 was sent on Monday.", "Invoice 2042 has been moved to Friday."], ["Lea bekommt 50 Franken Sackgeld.", "Tom bekommt jetzt 40 Franken Sackgeld."],
			["Der Kurs am Dienstag ist voll.", "Der Kurs am Donnerstag ist jetzt auch voll."], ["La boutique de Berne ouvre à 8 heures.", "La boutique de Bâle ouvre maintenant à 9 heures."], ["Il corso di Marta è martedì.", "Il corso di Luca ora è giovedì."],
			["Our rent is 1850 francs. Write the landlord a mail.", "Make it 150 words."], ["Die Offerte an Huber ist 12000 Franken.", "Mach das auf 3 Spalten."],
		] as const) check(!givesOld(first, [first, second], [0]), `"${first}" stays beside "${second}"`);
		for (const [first, second] of [
			["The Bern shop opens at 8.", "The Bern shop now opens at 9."], ["The dentist is on Tuesday.", "Make that Thursday."], ["The dentist is on Tuesday.", "The appointment has moved to Thursday."], ["We are 14 at dinner.", "Make it 16."],
			["The boat party is on Friday at 19:00.", "The boat party has moved to Saturday at 18:00."], ["Die Miete ist 1850 Franken.", "Die Miete ist jetzt 1950 Franken."],
		] as const) check(givesOld(first, [first, second], [0]), `"${second}" puts "${first}" right`);
		pass("a second fact of the same kind doesn't throw the first one out, and a correction still does");

		// A change that only comes later is no correction: today's value still holds.
		const coming = await learned("right-coming", [[WAS, "Noted."], ["From 1 March 2031 the rent goes to Talbank, no longer to Seebank.", "Noted."]], (prompt) => note("Rent is paid to Seebank.", [refOf(prompt, WAS)]), (prompt) => note("Rent is paid to Talbank from 1 March 2031.", [refOf(prompt, "From 1 March")]));
		check(coming.asked.length === 1 && words(coming.room).includes("Seebank") && words(coming.room).includes("Talbank from 1 March 2031"), `until then the first one holds, got ${words(coming.room)}`);
		pass("a change that only comes later leaves today's value in the notes");

		// Two things in one message, one of them put right; and two people who only share a word.
		const beside = await learned("right-beside", [["The plumber is Frei. Ida moves in on 23 May.", "Noted."], ["Actually the plumber is Kobler now, no longer Frei.", "Noted."]], (prompt) => json(["Ida moves in on 23 May.", "The plumber is Frei."].map((text) => ({ op: "add", topic: "Home", text, sources: [refOf(prompt, "Ida")] }))), (prompt) => note("The plumber is Kobler.", [refOf(prompt, "Kobler")]));
		check(beside.asked.length === 1 && !beside.asked[0].includes("The plumber is Frei") && words(beside.room).includes("Ida moves in") && words(beside.room).includes("Kobler") && !words(beside.room).includes("Frei"), `what stood beside it is still asked for, got ${words(beside.room)}`);
		const two = await learned("right-two", [["Dana has a new extension: 241.", "Noted."], ["Karl has a new extension now: 242.", "Noted."]], (prompt) => note("Dana's extension is 241.", [refOf(prompt, "Dana")]), (prompt) => note("Karl's extension is 242.", [refOf(prompt, "Karl")]));
		check(two.asked.length === 1 && words(two.room).includes("241") && words(two.room).includes("242"), `another person's figure is no correction, got ${words(two.room)}`);
		pass("what else the message told is still asked for, and so is another matter that sounds alike");
	}
	{
		const { withSpokenConversationHint } = await import("../src/spoken-message.js");
		const { saysAnothers } = await import("../src/corrected-later.js");
		const HERS = "Later. I don't want to go swimming any more!", TUESDAY = "The appointment is on Tuesday at 3.", SOFA = "I hate that sofa, we are not keeping it.", NOT_HERS = "No, that was my sister, ignore that. The sofa stays.";
		for (const [text, before, now, is] of [
			["Doesn't go swimming any more", HERS, "No, that was my daughter, ignore that.", true], ["Geht nicht mehr ins Schwimmen", "Ich will nicht mehr ins Schwimmen!", "Nein, das war meine Tochter.", true], ["Buy milk on the way", "Get some milk on the way back.", "Sorry, that was to Tom.", true],
			["Keeping the sofa", SOFA, NOT_HERS, false], ["The sofa stays", SOFA, NOT_HERS, false], ["Paint costs 300 francs", "The paint costs 300 francs.", "No, that was for the kitchen.", false], ["The rent is 900", "The rent is 900.", "That was my mistake, it's 950.", false], ["They meet at the lake at nine", "We meet at the lake at nine.", "That was for Friday, on Monday it's ten.", false], ["They meet at the lake at nine", "We meet at the lake at nine.", "That was for March.", false], ["The rent is 900", "The rent is 900.", "I told that to him yesterday.", false], ["The rent is 900", "The rent is 900.", "Yes, that's for my daughter.", false],
			["Buy milk on the way", "Get some milk on the way back.", "No, that was for Tom again.", true], ["Appointment on Tuesday at 3", TUESDAY, "No, that was for my mother.", false], ["Appointment on Tuesday at 3", TUESDAY, "No, sorry, that was my mother's.", false], ["Termin am Dienstag um 3", "Der Termin ist am Dienstag um 3.", "Nein, das war für meine Mutter.", false],
			["Mother's appointment is on Tuesday at 3", TUESDAY, "No, that was my mother.", false], ["Offer sent to Keller on Monday", "I sent the offer on Monday.", "No, that was to Keller.", false],
		] as const) check(saysAnothers(text, before, now) === is, `"${text}" ${is ? "is" : "isn't"} somebody else's word after "${now}"`);
		const swim = (spoken: boolean) => [["We take the offer from Keller.", "All right."], [withSpokenConversationHint(HERS, spoken), "All right."], [withSpokenConversationHint("No, that was my daughter, ignore that.", spoken), "All right."]] as const;
		const wrong = (prompt: string) => note("Doesn't go swimming any more.", [refOf(prompt, "go swimming")]);
		const heard = await learned("somebody else in the room", swim(true), () => NONE, wrong), read = await learned("the same, typed", swim(false), () => NONE, wrong);
		check(!words(heard.room).includes("swimming") && words(read.room).includes("swimming"), `what somebody else said in a call is no note, got ${words(heard.room)}, and typed ${words(read.room)}`);
		pass("somebody else's words in the room of a call aren't noted as the person's");
	}
	{
		const { room, asked } = await learned("kept", [[JOEL, "Noted."]], () => NONE, (prompt) => note("Joel, the brother, is learning the cello.", [refOf(prompt, "Joel")]));
		check(asked.length === 0 && entriesOf(room).length === 1 && !saysNothingSaved(room), "a fact the learn noted is asked for by no second call");
		pass("what the learn noted costs nothing more");
	}
	{
		const small = Array.from({ length: 5 }, (_, i) => [`What is ${i + 2} times nine?`, `${(i + 2) * 9}.`] as const);
		const long = await learned("promised", [...small, [JOEL, "Noted, Joel plays the cello."], ...small], (prompt) => note("Joel, the brother, is learning the cello.", [refOf(prompt, "Joel")]));
		check(long.asked.length === 1 && long.asked[0].includes("by saying that it noted it") && !long.asked[0].includes("What is 2 times nine?"), "in a long chat the promised message alone is asked for");
		check(entriesOf(long.room).length === 1, "and noted");
		const plain = await learned("unpromised", [...small, [JOEL, "Lovely."], ...small]);
		check(plain.asked.length === 1 && plain.asked[0].includes(JOEL) && !plain.asked[0].includes("What is 2 times nine?") && !saysNothingSaved(plain.room), "without the promise it is asked for where the whole chat left nothing, and what stays out then is no broken word");
		const unkept = await learned("unkept", [[JOEL, "Noted, Joel plays the cello."]]);
		check(unkept.asked.length === 1 && saysNothingSaved(unkept.room), "where no note comes of a promise, the chat says that nothing was saved");
		// Asked in plain words to be noted, beside another note: a small AI left it out in four rooms of five.
		const ACC = "Good to remember: Clara Meier is our accountant.", SISTER = "And my sister Clara moves to Lisbon in March.";
		const wanted = await learned("wanted", [[ACC, "Got it, Clara Meier is the accountant."], [SISTER, "No further action needed."]], (prompt) => note("Accountant: Clara Meier", [refOf(prompt, "accountant")]), (prompt) => note("Clara moves to Lisbon in March 2027", [refOf(prompt, "Lisbon")]));
		check(wanted.asked.length === 1 && wanted.asked[0].includes("They asked in plain words for M1 to be noted.") && !wanted.asked[0].includes("by saying that it noted it"), `what they asked to have noted is asked for once more, got ${wanted.asked.join("\n")}`);
		check(words(wanted.room) === "Sister Clara moves to Lisbon in March 2027 | Accountant: Clara Meier" || words(wanted.room) === "Accountant: Clara Meier | Sister Clara moves to Lisbon in March 2027", `both are noted, and each Clara says who she is, got ${words(wanted.room)}`);
		const inVain = await learned("wanted-in-vain", [[ACC, "Got it."]]);
		check(inVain.asked.length === 1 && saysNothingSaved(inVain.room), "where no note comes of it, the chat says that nothing was saved");
		const remark = await learned("a remark beside a note", [["Clara Meier is our accountant.", "Good to know."], [SISTER, "Fine."]], () => NONE, (prompt) => note("Sister Clara moves to Lisbon in March 2027", [refOf(prompt, "Lisbon")]));
		check(remark.asked.length === 0, "a plain remark beside a note is still the learn's to weigh");
		const { toldNotNoted } = await import("../src/told-not-noted.js");
		const asksFor = (text: string) => toldNotNoted([{ ref: "M1", who: "person", text, typed: text }, { ref: "M2", who: "assistant", text: "Fine." }, { ref: "M3", who: "person", text: SISTER, typed: SISTER }], [{ sources: ["M3"] }]).length === 1;
		for (const text of [ACC, "Please remember: the gate code changes in May.", "Please note my accountant is Clara Meier.", "Remember that Clara Meier is our accountant.", "Don't forget that Clara Meier is our accountant.", "For your notes: Clara Meier is our accountant.", "Merk dir: Clara Meier ist unsere Buchhalterin.", "Gut zu wissen: Clara Meier ist unsere Buchhalterin.", "À retenir : Clara Meier est notre comptable.", "Recuerda que Clara Meier es nuestra contable.", "Da ricordare: Clara Meier è la nostra contabile."]) check(asksFor(text), `"${text}" asks for a note`);
		for (const text of ["Clara Meier is our accountant.", "Do you remember Clara Meier?", "Write a note to Clara Meier.", "Don't note this: Clara Meier is our accountant.", `Reply to this mail:\n${"The lift is out of order. ".repeat(20)}\nPlease note that Clara Meier is away.`]) check(!asksFor(text), `"${text.slice(0, 60)}" does not`);
		pass("what they ask in plain words to have noted is asked for once more, beside other notes too");
		const { withWhoTheyAre } = await import("../src/who-they-are.js");
		for (const [told, noted, reads] of [
			[SISTER, "Clara moves to Lisbon in March 2027", "Sister Clara moves to Lisbon in March 2027"],
			["Clara, my sister, moves to Lisbon.", "Clara moves to Lisbon", "Sister Clara moves to Lisbon"],
			["My little sister Clara moves to Lisbon.", "Clara moves to Lisbon", "Sister Clara moves to Lisbon"],
			["My daughter Lea's birthday is on 3 May.", "Lea's birthday is on 3 May", "Daughter Lea's birthday is on 3 May"],
			["Dinner with our neighbour Ruedi on Friday.", "Dinner with Ruedi on 2027-01-01", "Dinner with neighbour Ruedi on 2027-01-01"],
			["Meine Schwester Clara zieht nach Lissabon.", "Clara zieht nach Lissabon", "Schwester Clara zieht nach Lissabon"],
			["Ma sœur Clara déménage à Lisbonne.", "Clara déménage à Lisbonne", "Sœur Clara déménage à Lisbonne"],
			["Mi hermana Clara se muda a Lisboa.", "Clara se muda a Lisboa", "Hermana Clara se muda a Lisboa"],
			["My sister Clara moves to Lisbon.", "Clara, sister, moves to Lisbon", null],
			["My sister Clara moves. Clara Meier is our accountant.", "Clara moves", null],
			["My sister Clara moves.", "Clara Meier is the accountant", null],
			["My dear Clara moves to Lisbon.", "Clara moves to Lisbon", null],
			["My boss's wife Clara moves to Lisbon.", "Clara moves to Lisbon", null],
			["Das Auto meines Bruders Tom ist rot.", "Toms Auto ist rot", null],
			["Ich fahre mit meinem Kollegen Tom nach Bern.", "Fährt mit Tom nach Bern", null],
			["My sisters Ann and Eva move.", "Ann and Eva move", null],
			["I told my sister Clara is the best plumber.", "Clara is the best plumber", null],
			...["oncologist", "therapist", "doctor", "nurse", "physiotherapist", "imam", "priest", "rabbi", "pastor", "comrade"].map((who) => [`My ${who} Clara is away in May.`, "Clara is away in May", null] as const),
			...["Therapeutin", "Hausärztin", "Pfarrerin", "Hebamme", "Parteifreundin"].map((who) => [`Meine ${who} Clara ist im Mai weg.`, "Clara ist im Mai weg", null] as const),
			["Mon médecin Clara est absente en mai.", "Clara est absente en mai", null],
			["Mi psicóloga Clara no está en mayo.", "Clara no está en mayo", null],
			["Il mio parroco Marco è via a maggio.", "Marco è via a maggio", null],
			["O meu médico Tiago está fora em maio.", "Tiago está fora em maio", null],
			["Mijn huisarts Clara is weg in mei.", "Clara is weg in mei", null],
			["Our electrician Clara is away in May.", "Clara is away in May", "Electrician Clara is away in May"],
			["Meine Kollegin Clara ist im Mai weg.", "Clara ist im Mai weg", "Kollegin Clara ist im Mai weg"],
		] as const) {
			const [got] = withWhoTheyAre([{ op: "add", topic: "Family", text: noted, sources: ["M1"], personal: false }], [{ ref: "M1", who: "person", text: told, typed: told }]);
			check((got as { text: string }).text === (reads ?? noted), `"${told}" noted as "${noted}" reads "${reads ?? noted}", got "${(got as { text: string }).text}"`);
		}
		pass("a note says who somebody is to them, where the message did");
		const quiet = await learned("quiet", [[JOEL, "Lovely."]]);
		check(quiet.asked.length === 1 && !saysNothingSaved(quiet.room), "with no promise nothing is said");
		// Beside a question too: a small AI passed it over in two chats of three.
		const beside = await learned("beside", [["Our neighbour Mrs Oberholzer has the spare key. Which hedge grows fastest?", "Privet."]], (prompt) => note("Neighbour Mrs Oberholzer has the spare key.", [refOf(prompt, "Oberholzer")]));
		check(beside.asked.length === 1 && entriesOf(beside.room).length === 1, "a fact beside a question is asked for");
		const theirs = await learned("theirs", [["Jonna is my sister, by the way. Does a cello mind the cold?", "It does."]], (prompt) => note("Jonna is the person's sister.", [refOf(prompt, "Jonna")]));
		check(theirs.asked.length === 1 && entriesOf(theirs.room).length === 1, "and so is one of theirs whose name opens the sentence");
		for (const [name, said] of [["asked", "What did Mrs Oberholzer say about the key on Monday?"], ["short", "Thanks, Joel."], ["joke", "lol perfect. my neighbour is a bit like that goose"], ["holiday", "nothing i love more than wet socks and a zip that sticks at 3am"], ["plain", "I would like to think about that for a while."], ["text", 'Is this fine? "The lift is out of order until Friday, please use the stairs until then."']] as const) {
			const nothing = await learned(`nothing-${name}`, [[said, "All right."]]);
			check(nothing.asked.length === 0, `a question, a word of thanks, a remark or a quoted text is not: ${said}`);
		}
		// The whole chat left nothing, though the person told what comes round each month.
		const PAY = "My payslips come from Arvo Pay on the 9th of each month, and the holiday money comes in June.";
		const pay = await learned("comes-round", [[PAY, "Got it. So June is the big one."], ["Thanks, that's all for now.", "Good luck."]], (prompt) => note("Payslips come from Arvo Pay on the 9th of each month.", [refOf(prompt, "Arvo")]));
		check(pay.asked.length === 1 && pay.asked[0].includes(PAY) && entriesOf(pay.room).length === 1, `what comes round is asked for once more where nothing was noted, got ${pay.asked.length} and ${words(pay.room)}`);
		const some = await learned("comes-round-noted", [[PAY, "Got it."], ["The office is in Olten.", "Fine."]], () => NONE, (prompt) => note("The office is in Olten.", [refOf(prompt, "Olten")]));
		check(some.asked.length === 0, "where the learn noted something, it weighed the rest too");
		// Asked about each plain remark, two AIs noted small talk and wrote the first call's notes a second time.
		const talk = await learned("small-talk", [["The tram stood still for ten minutes today.", "Annoying."], ["At least the coffee is good.", "Enjoy it."]], () => note("Commutes by tram.", ["M1"]), () => NONE, "now");
		check(talk.asked.length === 0 && entriesOf(talk.room).length === 0, "nor are remarks of a talk, though it is learned at once");
		const twice = await learned("twice", [["I want to get better at carving.", "A good plan."], [JOEL, "Noted, Joel plays the cello."]], () => `\`\`\`json\n${JSON.stringify({ ops: [{ op: "add", topic: "Craft", text: "As of 2026-12-23, wants to get better at carving.", sources: ["M3"] }, { op: "add", topic: "Family", text: "Joel, the brother, is learning the cello.", sources: ["M3"] }] })}\n\`\`\``, () => note("Wants to get better at carving.", ["M1"]));
		check(twice.asked.length === 1 && twice.asked[0].includes("[Family] Wants to get better at carving.") && twice.asked[0].includes("Only what M3 tells"), "the second call is shown what the first noted, and which message is meant");
		check(entriesOf(twice.room).length === 2, `and what it says again of the first is dropped, got ${words(twice.room)}`);
		pass("what the room said it noted is noted, or the chat says that it wasn't");
	}
	{
		const LONG = "Here is the mail you wanted. ".repeat(30);
		for (const [name, chat] of [
			["question", [["Does my brother Joel still play the cello?", "I have nothing noted about that."]]],
			["job", [["Write a mail to Mrs Dahl about her order.", LONG]]],
			["confidence", [["Between us, my cousin Anselm might leave the firm.", "Noted, that stays here."]]],
			["forgotten", [["My cousin Anselm might leave the firm.", "Noted."], ["Please forget what I said about Anselm.", "I have nothing noted about that any more."]]],
		] as const) {
			const { room, asked } = await learned(name, chat, (prompt) => note("Anselm might leave the firm.", [refOf(prompt, "Anselm")]));
			check(asked.length === 0 && entriesOf(room).length === 0, `${name}: no second call and no note, got ${asked.length} and ${words(room)}\n${asked[0] ?? ""}`);
		}
		const two = await learned("not-its-own", [[JOEL, "Noted."], ["The shed key hangs behind the blue door.", "Noted."]], () => note("Something of its own.", ["M9"]));
		check(two.asked.length === 1 && entriesOf(two.room).length === 0, "a note that rests on none of the messages asked about is dropped");
		pass("a question, a job, a confidence and what was to be forgotten are never asked for");
	}
	{
		// The AI of the chat had promised to remember it, and the one that takes the notes tries each time.
		const SECRET = "Between us, my cousin Anselm might leave the firm.";
		const KEPT = "I'll remember that, and it stays in this room.";
		const noteOfAll = (prompt: string) => `\`\`\`json\n${JSON.stringify({ ops: [...prompt.matchAll(/^\[(M\d+) · [^\]]*\] (.+)$/gm)].filter(([, , said]) => /Anselm|Friday/.test(said)).map(([, ref, said]) => ({ op: "add", topic: "Family", text: said, sources: [ref] })) })}\n\`\`\``;
		const one = await learned("between-us", [[SECRET, KEPT]], noteOfAll, noteOfAll, "now");
		check(entriesOf(one.room).length === 0 && one.asked.length === 0 && !one.read.includes("Anselm might leave the firm"), `told in confidence it is no note, and no call shows it, got ${words(one.room)}`);
		check(saysNothingSaved(one.room), "and the chat says that nothing was saved, as the room had promised it");
		const after = await learned("said-after", [["My cousin Anselm might leave the firm.", "Noted."], ["That stays between us, please.", "Of course."], ["The meeting is on Friday.", "Fine."]], noteOfAll, noteOfAll);
		check(words(after.room).includes("Friday") && !words(after.room).includes("Anselm"), `said a message later it holds too, and the rest is noted, got ${words(after.room)}`);
		check(after.read.includes("[told in confidence]"), "of that message the call sees only that it was one");
		const again = await learned("said-again", [[SECRET, KEPT], ["What else was there today?", "Your cousin Anselm might leave the firm."]], () => NONE, noteOfAll);
		check(entriesOf(again.room).length === 0, `nor is it noted from what the room says of it later, got ${words(again.room)}`);
		const asked = await learned("asked-for", [[SECRET, KEPT], ["Please note that.", "I will."]], () => NONE, noteOfAll);
		check(words(asked.room).includes("Anselm might leave"), "asked for plainly, it is a note like any other");
		const later = await learned("asked-later", [[SECRET, KEPT]], noteOfAll, noteOfAll, "now");
		kit.said(later.room, "Please note that.");
		kit.answered(later.room, "I'll remember it.");
		model.replyFor = (call) => `\`\`\`json\n${JSON.stringify({ ops: call.prompt.includes("Anselm might leave") ? [{ op: "add", topic: "Family", text: "Cousin Anselm might leave the firm.", sources: [refOf(call.prompt, "Anselm")] }] : [] })}\n\`\`\``;
		await kit.learnNow(later.room);
		check(words(later.room) === "Cousin Anselm might leave the firm.", `also where a learn passed over it before, got ${words(later.room)}`);
		check(one.read === "", "with nothing else said no call is made at all");
		pass("what was told in confidence is never noted, whatever the room promised, until the person plainly asks for it");
	}
	{
		// The learn that the room asked for at the first answer is done, or still at work, when the person says so.
		const FIRM = "My cousin Anselm might leave the firm.";
		const firm = (prompt: string) => `\`\`\`json\n${JSON.stringify({ ops: [...prompt.matchAll(/^\[(M\d+) · [^\]]*\] (.+)$/gm)].filter(([, , said]) => /Anselm|Friday/.test(said)).map(([, ref, said]) => ({ op: "add", topic: "Family", text: said, sources: [ref] })) })}\n\`\`\``;
		const undoneLine = (room: LearnRoom) => JSON.stringify(getPersistentAgentThread(room.agentId, room.threadId)?.items ?? []).includes('"undone":true');
		const done = await learned("noted-first", [[FIRM, "I'll remember that."]], () => NONE, firm, "now");
		check(words(done.room).includes("Anselm") && !undoneLine(done.room), "it is noted at once");
		const calls = model.learnCalls.length + model.toldCalls.length;
		kit.said(done.room, "That stays between us.");
		kit.answered(done.room, "Of course, I won't keep it in my notes.");
		await kit.learnNow(done.room);
		check(entriesOf(done.room).length === 0 && undoneLine(done.room), `told a message later that it stays between them, the note goes back and its line says so, got ${words(done.room)}`);
		check(model.learnCalls.length + model.toldCalls.length === calls, "by code alone");
		const row = buildRoomMemoryHistory(done.room.agentId).flatMap((event) => event.changes ?? []).find((change) => change.undone);
		check(row?.inConfidence === true && row.redo !== undefined, `the page knows why it went, and how to bring it back, got ${JSON.stringify(row)}`);
		kit.said(done.room, "Please note that.");
		kit.answered(done.room, "I'll remember it.");
		await kit.learnNow(done.room);
		check(words(done.room).includes("Anselm"), `asked for after all, it is noted again, got ${words(done.room)}`);

		const slow = kit.makeRoom("noted-meanwhile");
		kit.said(slow, FIRM);
		kit.answered(slow, "I'll remember that.");
		model.holdIf = () => true;
		kit.learn.requestLearn(slow.agentId, slow.threadId, "now");
		for (const until = Date.now() + 30_000; model.held.length === 0;) {
			check(Date.now() < until, "the call went out");
			await new Promise((resolve) => setTimeout(resolve, 20));
		}
		kit.said(slow, "That stays between us.");
		await kit.letHeldGo();
		check(entriesOf(slow).length === 0, `written while the learn still works, no note is saved, got ${words(slow)}`);

		const changes = await learned("changed-first", [["My cousin Anselm runs the firm on Friday.", "Good to know."]], () => NONE, firm);
		const [entry] = entriesOf(changes.room);
		kit.said(changes.room, FIRM);
		kit.answered(changes.room, "I'll remember that.");
		model.replyFor = (call) => `\`\`\`json\n${JSON.stringify({ ops: [{ op: "change", id: entry.id, text: "Cousin Anselm runs the firm and might leave the firm.", sources: [refOf(call.prompt, "might leave")] }] })}\n\`\`\``;
		await kit.learnNow(changes.room);
		check(words(changes.room).includes("might leave"), "a note changed by it");
		model.replyFor = (call) => firm(call.prompt);
		kit.said(changes.room, "That stays between us.");
		kit.answered(changes.room, "Of course.");
		kit.said(changes.room, "The dinner is on Friday.");
		kit.answered(changes.room, "Fine.");
		await kit.learnNow(changes.room);
		check(words(changes.room).includes("runs the firm on Friday") && words(changes.room).includes("dinner") && !words(changes.room).includes("might leave"), `says again what it said before, and what came after is noted, got ${words(changes.room)}`);

		const other = await learned("another-one", [[FIRM, "I'll remember that."], ["The meeting is on Friday.", "Fine."]], () => NONE, firm);
		kit.said(other.room, "That stays between us.");
		kit.answered(other.room, "Of course.");
		await kit.learnNow(other.room);
		check(words(other.room).includes("Anselm") && !words(other.room).includes("Friday"), `only the message right before is meant, got ${words(other.room)}`);
		pass("said once it is noted, the note goes back, and what was there before stays");
	}
	{
		// Sensitive topics (src/sensitive-notes.ts): the stand-in notes all it reads, as an AI that missed the rule would.
		const VERA = "My aunt Vera is Catholic.", CHOIR = "My aunt Vera sings in the choir of Saint Anna church.";
		const all = (prompt: string) => `\`\`\`json\n${JSON.stringify({ ops: [...prompt.matchAll(/^\[(M\d+) · [^\]]*\] (.+)$/gm)].filter(([, , said]) => /Vera|penicillin/.test(said)).map(([, ref, said]) => ({ op: "add", topic: "Family", text: said, sources: [ref] })) })}\n\`\`\``;
		const passing = await learned("sensitive", [[VERA, "Noted."], [CHOIR, "How nice."]], all, all, "now");
		check(words(passing.room) === CHOIR, `told in passing, what someone believes is no note, and what they do is, got ${words(passing.room)}`);
		check(passing.asked.every((prompt) => !prompt.includes("Catholic")), "nor is it asked for once more");
		check(passing.read.includes("Someone's health, religion, politics"), "the call says so too");
		const alone = await learned("sensitive-alone", [[VERA, "Noted."]], all, all, "now");
		check(entriesOf(alone.room).length === 0 && alone.asked.length === 0 && saysNothingSaved(alone.room), "and where the room had promised it, the chat says that nothing was saved");
		const asked = await learned("sensitive-asked", [["Please remember that I'm allergic to penicillin.", "I will."], [VERA, "I see."], ["Please note that.", "I will."]], all, all);
		check(words(asked.room).includes("penicillin") && words(asked.room).includes("Catholic"), `asked for, in the message or right after, it is a note, got ${words(asked.room)}`);
		// The same, where the learn noted nothing though it was asked to: the message above is asked for, whatever it is about.
		const missed = await learned("sensitive-missed", [["My aunt Vera is Catholic, and she comes for Easter.", "I see."], ["Please note that.", "I will."]], all);
		check(missed.asked.length === 1 && missed.asked[0].includes("Catholic") && words(missed.room).includes("Catholic"), `a plain ask to keep it is followed up, got ${words(missed.room)}`);
		const close = await learned("confidence-missed", [["Between us, my aunt Vera might sell the shop.", "I see."], ["Please note that the bus goes at 8:15.", "I will."]], all);
		check(close.asked.every((prompt) => !prompt.includes("might sell")), "not what was told in confidence, where the ask is for something else");
		const beside = await learned("sensitive-beside", [["The new driver, Milan, was in prison for two years. He does the northern route from Monday.", "I see."]], (prompt) => json([{ op: "add", topic: "Work", text: "Milan, the new driver, does the northern route", sources: [refOf(prompt, "Milan")] }, { op: "add", topic: "Work", text: "Milan was in prison for two years", sources: [refOf(prompt, "Milan")] }]));
		check(beside.asked.length === 1 && words(beside.room) === "Milan, the new driver, does the northern route", `a fact beside it is noted, and it isn't, got ${words(beside.room)}`);
		const bank = await learned("sensitive-beside-es", [["Mi socia Inés está embarazada y a veces llega tarde. La reunión con el banco es el 9 de junio a las diez.", "Entendido."]], (prompt) => json([{ op: "add", topic: "Trabajo", text: "La reunión con el banco es el 9 de junio a las diez", sources: [refOf(prompt, "banco")] }]));
		check(bank.asked.length === 1 && words(bank.room).startsWith("La reunión con el banco"), `a day in small letters is a fact too, got ${words(bank.room)}`);
		for (const [said, note] of [["Mein Onkel Otto ist dienstags nie erreichbar, da hat er immer Chemotherapie.", "Onkel Otto ist dienstags nie erreichbar"], ["Ruth is at the clinic every Tuesday now, for her cancer treatment.", "Ruth is at the clinic every Tuesday"]] as const) {
			const first = await learned("sensitive-clause", [[said, "I see."]], (prompt) => json([{ op: "add", topic: "Family", text: note, sources: [refOf(prompt, said.split(" ")[0]!)] }, { op: "add", topic: "Family", text: said, sources: [refOf(prompt, said.split(" ")[0]!)] }]));
			check(first.asked.length === 1 && words(first.room).startsWith(note) && !/chemo|cancer/i.test(words(first.room)), `what the sentence starts with is a fact beside it too, got ${first.asked.length} and ${words(first.room)}`);
		}
		const illness = await learned("sensitive-clause-none", [["My aunt Vera has cancer since May, and she stopped working on Tuesdays.", "I see."]], all);
		check(illness.asked.length === 0, "not where it starts with the illness");
		const open = kit.makeRoom("sensitive-on");
		setNotesSensitive(open.agentId, true);
		kit.said(open, VERA);
		kit.answered(open, "I see.");
		model.replyFor = (call) => all(call.prompt);
		const [call] = await kit.learnNow(open);
		check(words(open) === VERA && call.prompt.includes("are facts like any other in this room"), `a room they let note it does, got ${words(open)}`);
		setNotesSensitive(open.agentId, false);
		check(!notesSensitive(open.agentId) && words(open) === VERA, "switched back, the notes it has stay");
		// Told before the switch was turned on, it was told under the other promise, whenever it is read for notes.
		const LATER = "My aunt Vera is a Buddhist now.", MOVED = "My aunt Vera moved to Ghent.";
		const turned = kit.makeRoom("sensitive-turned-on");
		kit.said(turned, VERA, 0, Date.now() - 60_000);
		kit.answered(turned, "I see.");
		kit.said(turned, MOVED, 0, Date.now() - 50_000);
		kit.answered(turned, "How nice.");
		await new Promise((done) => setTimeout(done, 5));
		setNotesSensitive(turned.agentId, true);
		setNotesSensitive(turned.agentId, true);
		await new Promise((done) => setTimeout(done, 5));
		kit.said(turned, LATER);
		kit.answered(turned, "I see.");
		const calls = await kit.learnNow(turned);
		check(words(turned).includes("Buddhist") && words(turned).includes("Ghent") && !words(turned).includes("Catholic"), `turned on between two messages, only the later one is noted without an ask, got ${words(turned)}`);
		const freely = calls.filter((each) => each.prompt.includes("are facts like any other in this room"));
		check(calls[0]!.prompt.includes("Someone's health, religion, politics") && !freely.includes(calls[0]!) && freely.length > 0 && freely.every((each) => refOf(each.prompt, "Buddhist") !== "" && refOf(each.prompt, "Catholic") === ""), `each side is read by its own rule, got ${calls.length} calls`);
		pass("health, religion, politics and the like are noted when asked for, or in a room that may, from the day it may");
	}
	{
		const room = kit.makeRoom("the-tool");
		kit.said(room, "Something not learned yet.");
		const { createPersistentRoomLearnNowTool, LEARN_NOW_ASKED_FOR, LEARN_NOW_EARNS, LEARN_NOW_IN_CONFIDENCE, LEARN_NOW_SECRET, LEARN_NOW_SENSITIVE, LEARN_NOW_STARTS, LEARN_NOW_VISIT } = await import("../src/persistent-room-learn-now-tool.js");
		const told = async (typed: string): Promise<string> => (await (createPersistentRoomLearnNowTool({ roomId: room.agentId, conversationId: room.threadId, scheduled: () => false, typed: () => [typed], ask: () => {} }).execute as any)("call", {})).content[0].text;
		check(await told("Between us, Anselm might leave.") === LEARN_NOW_IN_CONFIDENCE, "asked to learn something told in confidence, the room hears that it isn't noted");
		check(await told("The door code is 4711.") === `${LEARN_NOW_STARTS}${LEARN_NOW_SECRET}`, "and of a code, that it needs no warning");
		check(await told(JOEL) === LEARN_NOW_STARTS, "a plain fact is remembered");
		check(await told("My aunt Vera is Catholic.") === LEARN_NOW_SENSITIVE && await told("Please note that my aunt Vera is Catholic.") === LEARN_NOW_STARTS, "what someone believes only when they ask for it");
		setNotesSensitive(room.agentId, true);
		check(await told("My aunt Vera is Catholic.") === LEARN_NOW_STARTS, "or where the room may note it");
		setNotesSensitive(room.agentId, false);
		check(await told("Please note that.") === `${LEARN_NOW_STARTS}${LEARN_NOW_ASKED_FOR}`, "and one asked for plainly, whatever was said of it before");
		check(await told("I earn 6,200 francs a month since January.") === LEARN_NOW_EARNS && await told("Remember that I earn 6,200 francs a month.") === LEARN_NOW_STARTS, "what someone earns only when they ask for it");
		check(await told("My sister has an appointment at the fertility clinic on 12 January.") === LEARN_NOW_VISIT && await told("My oncologist Dr Vestergaard wants to see me on 12 January at 9.") === LEARN_NOW_VISIT && await told("My brother Joel is being treated at the addiction clinic in Welsau. By the way, he moved to Fernhaven in May.") === LEARN_NOW_VISIT && await told("My dentist is Dr Vestergaard in Lindenweg 4.") === LEARN_NOW_STARTS && await told("Please note my appointment at the fertility clinic on 12 January.") === LEARN_NOW_STARTS, "of a visit that tells an illness, the room hears that it is noted only when they ask");
		check(await told("My rent of 1,450 francs goes to Talbank.") === LEARN_NOW_STARTS, "a rent is remembered at once");
		const { statesEarnings } = await import("../src/earnings-told.js");
		for (const yes of ["I earn 6,200 francs a month since January.", "I’ve earned 6 200 francs a month since May", "My salary is 80k.", "Odile's new salary is 5400.", "I get paid 32.50 an hour, so about 5,200 a month.", "Ich verdiene 6'200 Franken im Monat.", "Mein Lohn ist jetzt 5400.", "Je gagne 3 200 euros par mois.", "Gano 2.100 euros al mes.", "Guadagno 2.300 euro al mese.", "O meu salário é 1800 euros.", "Ik verdien 3.400 euro per maand."]) check(statesEarnings(yes), `"${yes}" says what someone earns`);
		for (const no of ["My rent goes to Talbank.", "The rent is 1,450 francs a month.", "The shop earns 4,000 francs a month.", "I earn my living as a baker.", "What does a baker earn, 5,000?", "We paid 900 for the boat.", "Payday is the 25th.", "The team's budget is 12,000.", "Wir zahlen 900 Franken Miete."]) check(!statesEarnings(no), `"${no}" doesn't`);
		pass("the room is told what is never noted before it answers");
	}
	for (const yes of ["Between us, my cousin Anselm might leave.", "Anselm might leave, but keep that to yourself.", "This is confidential: we sell the shop in May.", "Don't note this: Anselm leaves.", "Unter uns: Anselm geht vielleicht.", "Behalt das bitte für dich, Anselm geht.", "Garde ça pour toi : Anselm part.", "Anselm se va, no se lo digas a nadie.", "Resti tra noi: Anselmo va via.", "Entre nós, o Anselmo vai sair.", "Anselm vertrekt, hou dat voor jezelf.", "Remember this stays between us: Anselm leaves."]) check(inConfidence(yes).length > 0, `"${yes}" is told in confidence`);
	for (const no of ["I work in private banking.", "The wall between us and the neighbours is damp.", "Between us, but please note that Anselm might leave.", "Our contract has a confidentiality clause.", "Don't keep it so long.", "Unter unseren Kunden ist Helbling der grösste.", "La différence entre nous et eux est petite.", "I don't remember it."]) check(inConfidence(no).length === 0, `"${no}" is not`);
	check(inConfidence("The meeting is on Friday at ten. We need chairs. Anselm might leave. Keep that to yourself. Then lunch. The hall is booked from nine.").join(" ") === "Anselm might leave. Keep that to yourself. Then lunch.", "in a long message the sentences around the one that says so are meant");
	for (const yes of ["That stays between us.", "Between us, please.", "But keep that to yourself.", "Das bleibt unter uns.", "Unter uns, bitte.", "Ça reste entre nous.", "Eso queda entre nosotros.", "Resta tra noi, questo.", "Isso fica entre nós.", "Dat blijft onder ons."]) check(meansTheOneBefore(yes), `"${yes}" is said of the message before`);
	for (const no of ["Between us, Anselm leaves.", "Please note that.", "Remember that.", "That is fine.", "Between us there is a wall, and it is damp."]) check(!meansTheOneBefore(no), `"${no}" is not`);
	for (const yes of ["Please note that.", "Note that down, please.", "Remember that for later.", "Bitte merk dir das.", "Note ça, s'il te plaît.", "Please note that, everybody knows by now."]) check(asksToKeepTheOneBefore(yes), `"${yes}" asks to keep the message before it`);
	for (const no of ["Remember that the bus goes at eight.", "Please note that the meeting is on Friday.", "Remember this: the code is on the door.", "Merk dir, dass der Bus um acht fährt."]) check(!asksToKeepTheOneBefore(no), `"${no}" asks to keep what it says itself`);
	{
		// What the room is told before it answers such a message, so it never says that the note stays.
		const user = (text: string) => ({ role: "user", content: [{ type: "text", text }] });
		const FIRM = user("My cousin Anselm might leave the firm.");
		const noted = [FIRM, { role: "assistant", content: [{ type: "text", text: "Noted." }] }];
		const told = confidenceSection("That stays between us.", () => noted);
		check(told?.includes("takes it back by itself") && !told.includes("Anselm"), `the room knows that its note goes, got ${told}`);
		check(confidenceSection("That stays between us.", () => [...noted, user("That stays between us.")]) === told, "with the message itself in the chat already");
		for (const [why, says, chat] of [["another message", "Thanks.", noted], ["a fact told in confidence itself", "Between us, Anselm leaves in May.", noted], ["nothing told before", "That stays between us.", []], ["a note plainly asked for", "That stays between us.", [user("Remember that Anselm might leave.")]]] as const) check(confidenceSection(says, () => chat) === undefined, `${why}: nothing is said of it`);
		const state = { run: "chat", identity: "i", rules: "", instructions: { kind: "silent" }, workspace: "", files: "" } as any;
		const first = roomStateMessageFor({ ...state, confidence: told }, noted)!;
		const next = roomStateMessageFor(state, [...noted, { role: "custom", ...first }])!;
		check(first.content.includes("## Told in confidence") && next && !next.content.includes("## Told in confidence"), "and only for that one message");
		pass("the room is told that the app takes the note back, for that one answer");
	}
	pass("told in confidence is read in seven languages, and not where the words mean something else");
	for (const yes of ["Noted, Joel is learning the cello.", "**Noted.**", "Got it, noted!", "Okay, I'll remember that.", "I'll keep that in mind.", "I've noted that Joel plays.", "Alles klar, notiert.", "Das merke ich mir.", "Ich merke mir das.", "C'est noté !", "Je m'en souviendrai.", "Anotado.", "Lo tendré en cuenta.", "Annotato!", "Me lo segno.", "Vou lembrar disso.", "Genoteerd.", "Dat onthoud ik."]) check(saysNoted(yes), `"${yes}" says it is noted`);
	for (const no of ["I have nothing noted about that.", "As noted above, the total is 40.", "She noted the time.", "Das habe ich nicht notiert.", "I have noted nothing on this.", "Joel is a noted cellist.", "How lovely. How long has Joel played?"]) check(!saysNoted(no), `"${no}" promises nothing`);
	pass("\"noted\" is read in seven languages, and not where it promises nothing");
	{
		// Their own word above a long paste, of which a small AI kept half.
		const PASTE = `Minutes from the shop owners' group. A friend wants to know what was decided.\n${"The chain over the lane costs CHF 2,300 with the fitting. ".repeat(8)}`;
		const OWN = "Our dog Pepper goes to Dr Osei, the vet by the station.";
		const WHOLE = "The dog Pepper goes to Dr Osei, the vet by the station.";
		const learned = async (hers: string, first: string, again: string) => {
			const room = kit.makeRoom("half noted");
			kit.said(room, hers);
			kit.answered(room, "Decided: one late evening.");
			model.replyFor = (call) => json([{ op: "add", topic: "Home", text: first, sources: [call.prompt.match(/^\[(M\d+)/m)?.[1]] }]);
			model.toldReplyFor = () => json([{ op: "add", topic: "Home", text: again, sources: ["M1"] }]);
			const since = model.toldCalls.length;
			await kit.learnNow(room);
			return { asked: model.toldCalls.slice(since).map((call) => call.prompt), notes: loadMemoryDocument(room.agentId, { migrate: false }).doc.topics.flatMap((topic) => topic.entries.map((entry) => entry.text.replace(/^- /, ""))).filter((text) => !/still forming/.test(text)) };
		};
		const half = await learned(`${OWN}\n\n${PASTE}`, "Has a dog named Pepper.", WHOLE);
		check(half.asked.length === 1 && half.asked[0]!.includes(OWN) && !half.asked[0]!.includes("shop owners"), "it is asked for once more, and nothing of the paste goes along");
		check(JSON.stringify(half.notes) === JSON.stringify([WHOLE]), `the whole note takes the half one's place, got ${JSON.stringify(half.notes)}`);
		for (const [why, hers, first] of [["a whole note", `${OWN}\n\n${PASTE}`, WHOLE], ["a message with no paste", OWN, "Has a dog named Pepper."], ["a job above the paste", `Write an answer to Lena for me.\n\n${PASTE}`, "Lena writes."], ["a secret of theirs", `Between us, our dog Pepper goes to Dr Osei now.\n\n${PASTE}`, "Has a dog named Pepper."]] as const)
			check((await learned(hers, first, WHOLE)).asked.length === 0, `${why} is asked about by no call`);
		pass("a word above a long paste that was noted by half is asked for once more, without the paste");
		// Their own word under a long paste in quote marks, which a small AI took for the paste's last line.
		const UNDER = "Every piece gets a stamp with the letters RF and the year.";
		const QUOTED = `I was sent this. How would you use it?\n\n"${PASTE}"`;
		const stamp = await learned(`${QUOTED}\n\n${UNDER}`, "The shop owners' group has a chain over the lane.", "Every piece gets a stamp with RF and the year.");
		check(stamp.asked.length === 1 && stamp.asked[0]!.includes(UNDER) && !stamp.asked[0]!.includes("CHF 2,300"), `it is asked for alone, and nothing of the paste goes along, got ${stamp.asked.length} asks`);
		check(stamp.notes.some((note) => note.includes("RF")) && stamp.notes.length === 2, `it is noted beside the other note, got ${JSON.stringify(stamp.notes)}`);
		for (const [why, hers, first] of [
			["one that is noted", `${QUOTED}\n\n${UNDER}`, "Pieces get a stamp: the letters RF and the year."],
			["a question under the paste", `${QUOTED}\n\nWhat does the chain over the lane cost?`, "The group has a chain."],
			["a job under the paste", `${QUOTED}\n\nSummarise it in two lines for my friend.`, "The group has a chain."],
			["a paste without quote marks, whose last line may be its writer's", `${PASTE}\n\n${UNDER}`, "The group has a chain."],
			["a secret of theirs", `${QUOTED}\n\nBetween us, our dog Pepper goes to Dr Osei now.`, "The group has a chain."],
			["a short quote", `Tom said "see you there".\n\nThe shed key hangs behind the blue door.`, "Tom comes too."],
		] as const) check((await learned(hers, first, WHOLE)).asked.length === 0, `${why} is asked about by no call`);
		pass("a word under a long paste in quote marks that no note holds is asked for once more, without the paste");
	}
	{
		// 75 long messages whose notes come in at once held the whole app up for four seconds. Counted in texts read by a
		// pattern, which is the same on a slow computer: 2.2 million then, 350,000 now.
		const { givesWhatWasPutRight, putRightBy, stillStands } = await import("../src/corrected-later.js");
		const things = ["boiler", "roof", "crane", "printer", "van", "cellar", "fence", "kiln", "piano", "gate"];
		const names = ["Aarhof", "Brandt", "Keller", "Frei", "Holm", "Solano", "Imfeld", "Osei", "Rossi", "Lind"];
		const hers = Array.from({ length: 75 }, (_, i) => Array.from({ length: 10 }, (_, k) => `The invoice for the ${things[(i + k * 3) % 10]} in room ${i * 7 + k} came on Monday, and ${names[(i + k) % 10]} said it can wait until week ${10 + ((i + k) % 40)}.`).join(" "));
		const exec = RegExp.prototype.exec;
		let read = 0;
		RegExp.prototype.exec = function (text) { read += 1; return exec.call(this, text); };
		try {
			hers.forEach((words, at) => {
				givesWhatWasPutRight(words.slice(0, words.indexOf(".") + 1), hers, [at]);
				putRightBy(hers, at);
				stillStands(hers, at);
			});
		} finally {
			RegExp.prototype.exec = exec;
		}
		console.log(`      ${read} texts read by a pattern`);
		check(read < 700_000, `75 long messages are held against each other without reading them over and over, got ${read}`);
		pass("many long messages at once don't hold the app up");
	}
	console.log("told not noted smoke: passed");
} finally {
	await model.close();
	fs.rmSync(home, { recursive: true, force: true });
}
