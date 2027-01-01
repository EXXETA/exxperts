// Notes from a recording, without a model or an AI: sound here is a number, one for a voice and zero for silence, the words
// and the marks of each voice are the ones the script gives, and the AI's answers are written down below.
//
// The sound becomes lines, voices are told apart and counted anew, an AI's answer is read as data, and what is saved says
// who does what by the names the person gave. Notes of calls that an earlier version listened to still open.
//
// Run: npm run smokes -- call-notes-smoke
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-call-notes-"));
process.env.HOME = process.env.USERPROFILE = home;
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = path.join(home, "rooms");

const { FRAME, RATE, RecordingListener } = await import("../src/call-notes/listening.js");
const { turnsOf, WhoSpoke } = await import("../src/call-notes/who-spoke.js");
const { draftIn, draftTooLong, readDraft, talkOf } = await import("../src/call-notes/write-up.js");
const { notesFile, saveNotes, toRemember, wordsFile } = await import("../src/call-notes/save.js");
const { withBoth } = await import("../src/call-notes/two-windows.js");
const store = await import("../src/call-notes/store.js");
const { EMPTY_DRAFT, NOT_UNDERSTOOD, peopleIn, readNotesMark } = await import("../src/call-notes/shapes.js");
type SaidLine = import("../src/call-notes/shapes.js").SaidLine;
type VoicePart = import("../src/call-notes/who-spoke.js").VoicePart;
type WholePiece = import("../src/call-notes/who-spoke.js").WholePiece;
const { ToFrames } = await import(new URL("../../web-ui/src/call-notes/recording.ts", import.meta.url).href) as typeof import("../../web-ui/src/call-notes/recording.js");
const { carried, mixedUp, named } = await import(new URL("../../web-ui/src/call-notes/who-spoke.tsx", import.meta.url).href) as typeof import("../../web-ui/src/call-notes/who-spoke.js");

function assert(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(message); }
function same(got: unknown, wanted: unknown, message: string): void {
	assert(JSON.stringify(got) === JSON.stringify(wanted), `${message}\n   got ${JSON.stringify(got)}\nwanted ${JSON.stringify(wanted)}`);
}

/** What is said: from and to in seconds, and the words. */
interface Said { from: number; to: number; words: string }

/** A recording of so many seconds, heard. */
async function heard(said: Said[], seconds: number, apart?: (samples: Float32Array) => VoicePart[]): Promise<{ line: SaidLine; voice: readonly VoicePart[]; whole?: WholePiece }[]> {
	const lines: { line: SaidLine; voice: readonly VoicePart[]; whole?: WholePiece }[] = [], errors: Error[] = [];
	const listener = new RecordingListener({
		// The words of everything that is in it: each thing said has a tone of its own, in the third decimal.
		hear: async (samples) => [...new Set([...samples].map((value) => Math.round(value * 1000) % 100).filter(Boolean))].map((one) => said[one - 1]!.words).join(" "),
		voiced: (samples) => samples.some((value) => value > 0),
		apart: apart && (async (samples) => apart(samples)),
		onLine: (line, voice, whole) => lines.push({ line, voice, ...(whole && { whole }) }),
		onError: (error) => errors.push(error),
	});
	const at = (sample: number) => { const one = said.findIndex(({ from, to }) => sample >= from * RATE && sample < to * RATE); return one < 0 ? 0 : 0.5 + (one + 1) / 1000; };
	for (let from = 0; from < seconds * RATE; from += FRAME) {
		listener.push(Float32Array.from({ length: FRAME }, (_, i) => at(from + i)));
		await new Promise((resolve) => setImmediate(resolve));
	}
	await listener.finish();
	assert(errors.length === 0, `heard without a fault: ${errors[0]?.message}`);
	same([listener.seconds, listener.behind], [seconds, 0], "all of it is understood");
	return lines;
}
const shown = (lines: readonly { line: SaidLine }[]) => lines.map(({ line }) => `${line.at} ${line.who}: ${line.text}`);

console.log("call notes smoke");

same(shown(await heard([{ from: 1, to: 3, words: "Hello everybody." }, { from: 4, to: 6, words: "good morning" }, { from: 7, to: 9, words: "to all of you." }], 11)), ["1 all: Hello everybody.", "4 all: Good morning", "7 all: to all of you."], "what is said becomes lines, each where a pause ends it, and a sentence that goes on begins small");
same(await heard([], 5), [], "silence says nothing");
same((await heard([{ from: 1, to: 45, words: "A long talk" }], 47)).length > 2, true, "who talks without a pause is cut into pieces");
// The recogniser breaks off: at the second piece once, at the third for good.
{
	const lines: SaidLine[] = [];
	let faults = 0, asked = 0;
	const listener = new RecordingListener({
		hear: async (samples) => { asked += 1; const which = samples.find((value) => value > 0); if (asked === 2 || which === 0.75) { faults += 1; throw new Error("gone"); } return `Words ${which}.`; },
		voiced: (samples) => samples.some((value) => value > 0),
		onLine: (line) => lines.push(line), onError: () => {},
	});
	for (const which of [0.25, 0.5, 0.75, 1]) for (let frame = 0; frame < 30; frame++) listener.push(new Float32Array(FRAME).fill(frame < 15 ? which : 0));
	await listener.finish();
	same([lines.map((line) => [line.text, line.lost ?? false]), faults], [[["Words 0.25.", false], ["Words 0.5.", false], [NOT_UNDERSTOOD, true], ["Words 1.", false]], 3], "what can't be understood is heard once more, then a line says so");
}

// Voices: three directions of their own; `near` leans towards another one.
const voice = (which: number, near = which, lean = 0) => { const marks = new Float32Array(4); marks[which] = Math.sqrt(1 - lean * lean); if (near !== which) marks[near] = lean; return marks; };
const part = (from: number, to: number, marks: Float32Array): VoicePart => ({ from, to, marks });
same(turnsOf([part(0, 2, voice(0)), part(2, 4, voice(0, 1, 0.3)), part(4, 6, voice(1)), part(6, 7, voice(0))]).map((one) => one.length), [2, 1, 1], "a new turn begins where another voice goes on");

const two = await heard([{ from: 1, to: 6, words: "Is Friday fine?" }], 8, () => [part(0, 2.5, voice(0)), part(2.7, 5.4, voice(1))]);
same(two.map(({ line, voice: marks, whole }) => [line.text, marks.length, whole?.text]), [["Is Friday fine?", 1, "Is Friday fine?"], ["Is Friday fine?", 1, "Is Friday fine?"]], "two voices without a pause are two lines, and the piece is heard as a whole too");

/** A line for each voice, five seconds long. */
const call = (voices: Float32Array[]) => {
	const who = new WhoSpoke();
	for (const [at, marks] of voices.entries()) who.add({ id: at + 1, who: "others", at: at * 6, text: `Line ${at + 1}.` }, [part(0, 5, marks)]);
	return who;
};
const people = (lines: readonly SaidLine[]) => lines.map((line) => line.person ?? 0);
const three = call([voice(2), voice(0), voice(2), voice(1), voice(0, 3, 0.4), voice(1)]);
same(people(three.tell()), [1, 2, 1, 3, 2, 3], "each voice is a person, numbered as they first spoke");
same(people(three.tell(1)), [1, 1, 1, 1, 1, 1], "told that it was one, all is that one's");
same(people(three.tell()), [1, 2, 1, 3, 2, 3], "counting anew changes nothing it knows");
// Two alike voices, 0.6 of each in the other.
const alike = call([voice(0), voice(0, 1, 0.6), voice(0), voice(0, 1, 0.6), voice(2)]);
same(peopleIn(alike.tell()), 2, "two alike voices are taken for one");
same(people(alike.tell(3)), [1, 2, 1, 2, 3], "told how many there were, it tells them apart");
same(peopleIn(alike.tell(20)) <= 5, true, "no more people than voices");
same(people(call([voice(0), voice(0, 1, 0.87), voice(0), voice(0, 1, 0.87)]).tell()), [1, 2, 1, 2], "two who are half alike, each always the same, are two once both have said enough");
const short = new WhoSpoke();
short.add({ id: 1, who: "others", at: 0, text: "Hello." }, [part(0, 5, voice(0))]);
short.add({ id: 2, who: "others", at: 6, text: "Yes." }, [part(0, 0.8, voice(1))]);
short.add({ id: 3, who: "you", at: 8, text: "Fine." }, []);
same(short.tell(), [{ id: 1, who: "others", at: 0, text: "Hello.", person: 1 }, { id: 2, who: "others", at: 6, text: "Yes." }, { id: 3, who: "you", at: 8, text: "Fine." }], "a voice nobody can be told for stays with the others");
const cut = new WhoSpoke(), whole = { at: 0, text: "I'll order the flour by Friday." };
cut.add({ id: 1, who: "others", at: 0, text: "I'll order the." }, [part(0, 3, voice(0))], whole);
cut.add({ id: 2, who: "others", at: 3, text: "Flower by Friday." }, [part(0, 3, voice(0, 1, 0.5))], whole);
cut.add({ id: 3, who: "others", at: 9, text: "Good." }, [part(0, 4, voice(2))]);
same(cut.tell().map((line) => [line.id, line.person, line.text]), [[1, 1, "I'll order the flour by Friday."], [3, 2, "Good."]], "a sentence that was cut though one voice said it is whole again");
const unsure = new WhoSpoke();
unsure.add({ id: 1, who: "others", at: 0, text: "Is Friday fine?" }, [part(0, 5, voice(0))], { at: 0, text: "Is Friday fine? Yes." });
unsure.add({ id: 2, who: "others", at: 5, text: "Yes." }, [part(0, 0.8, voice(1))], { at: 0, text: "Is Friday fine? Yes." });
same(unsure.tell().map((line) => [line.id, line.person ?? 0, line.text]), [[1, 1, "Is Friday fine?"], [2, 0, "Yes."]], "words nobody can be told for aren't put into the mouth of whoever spoke before");
same(new WhoSpoke().tell(), [], "nothing said, nobody there");

// What the AI reads, and what is made of its answer.
const said: SaidLine[] = [{ id: 1, who: "you", at: 0, text: "Hello." }, { id: 2, who: "others", person: 1, at: 5, text: "I bake" }, { id: 3, who: "others", person: 1, at: 8, text: "the cake." }, { id: 4, who: "others", person: 2, at: 65, text: "The key is sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGH." }, { id: 5, who: "others", at: 70, text: "Yes." }];
const talk = talkOf(said, ["Mira"]).join();
assert(talk.startsWith("[0:00] You: Hello.\n[0:05] Mira: I bake the cake.\n[1:05] Person 2: ") && talk.endsWith("[1:10] Others: Yes."), `each turn on a line, with the names that are known: ${talk}`);
assert(!talk.includes("sk-ant-api03"), "a key somebody read out isn't sent");
same(talkOf(Array.from({ length: 3000 }, (_, id) => ({ id, who: id % 2 ? "you" : "others", at: id, text: "Something was said about the new café and its kitchen." }))).length, 3, "a very long call is read in parts");
assert(talkOf(said, [], "Robin").join().startsWith("[0:00] Robin: Hello.\n"), "in an old call the person goes by the name the room knows");
same(draftIn('Here you go:\n```json\n{"title":"Opening","summary":"We open.","decisions":["On Saturday.",7,""],"todos":[{"what":"Bake","who":"Person 1"},{"who":"nobody"},"x"],"open":"none","sends":"a mail"}\n```'), { title: "Opening", summary: "We open.", decisions: ["On Saturday."], todos: [{ what: "Bake", who: "Person 1", by: "" }], open: [], people: [] }, "only its own fields are read from an answer, whatever stands around them");
same([draftIn("I can't do that."), draftIn("{broken}"), draftIn('{"title":""}')], [null, null, null], "an answer without notes is none");
const long = { title: "Long", summary: "x".repeat(20_000), decisions: Array.from({ length: 90 }, (_, at) => `${at} ${"y".repeat(900)}`), todos: [{ what: "z".repeat(1500), who: "Mira", by: "" }] };
same([readDraft(long).summary, readDraft(long).decisions, readDraft(long).todos, draftTooLong(long)], [long.summary, long.decisions, long.todos, false], "long notes stay whole");
same([draftTooLong({ summary: "x".repeat(30_001) }), draftTooLong({ decisions: Array(501).fill("y") }), draftTooLong({ open: ["y".repeat(2001)] }), draftTooLong({ todos: [{ what: "y".repeat(2001) }] }), draftTooLong(null)], [true, true, true, true, false], "what is too long to keep is refused, not cut");

// Names.
const draft = { ...EMPTY_DRAFT, title: "Person 1 and Person 12", summary: "Person 1 bakes.", todos: [{ what: "Bake", who: "Person 1", by: "Friday" }, { what: "Ask Person 2", who: "You", by: "" }], people: [] as string[] };
const mira = named(draft, 1, " Mira ");
same([mira.title, mira.summary, mira.todos[0]!.who, mira.people], ["Mira and Person 12", "Mira bakes.", "Mira", ["Mira"]], "a name stands everywhere the number did, and nowhere else");
same(named(mira, 1, "").summary, "Person 1 bakes.", "a name taken back is the number again");
same(named(named(mira, 2, "Mira"), 2, "Lea").summary, "Mira bakes.", "two with the same name stay as they are");
const both = named(mira, 2, "Mira");
same([mixedUp(mira, 2, "Mira"), mixedUp(both, 1, "Lea"), mixedUp(both, 1, " Mira "), mixedUp(mira, 1, "Lea")], [false, true, false, false], "and it is known when a new name can't reach what is written");
const by = (...persons: number[]): SaidLine[] => persons.map((person, id) => ({ id, who: "others", at: id, text: "The same words.", ...(person ? { person } : {}) }));
same(carried(["Mira", "Jonas"], by(1, 2, 1, 2), by(1, 2, 3, 2)), ["Mira", "Jonas", ""], "after another count a name stays with its lines");
same(carried(["Mira", "Jonas", "Lea"], by(1, 2, 3, 3), by(1, 2, 2, 2)), ["Mira", "Lea"], "of two who become one, whoever said more");
same(carried(["", "Jonas"], by(2, 1), by(1, 2)), ["Jonas", ""], "and it moves when the numbers do");

// The same notes in two windows: `before` is what both read, one of them has changed it since.
const before = { ...EMPTY_DRAFT, title: "Opening", summary: "We open.", decisions: ["On Saturday.", "Music for 600."], todos: [{ what: "Bake", who: "Person 2", by: "" }, { what: "Invite", who: "", by: "" }], people: [] as string[] };
const other = { ...before, title: "The opening", decisions: ["On Saturday.", "Music for 900."], todos: [{ what: "Bake", who: "Mira", by: "" }, { what: "Invite", who: "", by: "" }], people: ["", "Mira"] };
same(withBoth(before, { ...before, summary: "We open in March." }, other), { ...other, summary: "We open in March." }, "a change of one window leaves the other's");
same(withBoth(before, { ...before, decisions: ["On Sunday.", "Music for 600."] }, other).decisions, ["On Sunday.", "Music for 900."], "in one list too");
same(withBoth(before, { ...before, todos: [{ what: "Bake", who: "Person 2", by: "Friday" }, before.todos[1]!] }, other).todos[0], { what: "Bake", who: "Mira", by: "Friday" }, "and in one to-do");
same(withBoth(before, { ...before, title: "Our opening" }, other).title, "Our opening", "of the very same thing the later change counts");
same(withBoth(before, { ...before, decisions: ["On Saturday.", "Music for 600.", "No speeches."] }, other).decisions, ["On Saturday.", "No speeches.", "Music for 900."], "a new line and a corrected one both stay");
same(withBoth(before, { ...before, decisions: ["On Sunday.", "Music for 600."] }, { ...before, decisions: ["On Saturday."] }).decisions, ["On Sunday."], "what one took out stays out");
same(withBoth(before, { ...before, people: ["Jonas"] }, other).people, ["Jonas", "Mira"], "names go by their place");
same([withBoth(before, before, other), withBoth(before, other, before)], [other, other], "who changed nothing takes nothing back");
const turned = { ...before, decisions: [...before.decisions].reverse(), todos: [...before.todos].reverse() };
same([withBoth(before, { ...before, title: "Our opening" }, turned), withBoth(before, turned, { ...before, title: "Our opening" })], [{ ...turned, title: "Our opening" }, { ...turned, title: "Our opening" }], "another order stays where the other window changed only the title");
const tasks = (...lines: string[]) => ({ ...before, todos: lines.map((line) => { const [what, who, by] = line.split("/"); return { what: what!, who: who!, by: by! }; }) });
const merged = (...three: [string[], string[], string[]]) => { const [was, mine, kept] = three.map((lines) => tasks(...lines)); return withBoth(was!, mine!, kept!).todos.map(({ what, who, by }) => `${what}/${who}/${by}`); };
same(merged(["Send quote/Ann/", "Book train/Bob/"], ["Book train/Bob/", "Order lunch/Chris/"], ["Send quote/Ann/Friday", "Book train/Bob/"]), ["Send quote/Ann/Friday", "Book train/Bob/", "Order lunch/Chris/"], "a task taken out in one window and given a day in the other stays, and nobody else gets the day");
same(merged(["Send quote/Ann/", "Book train/Bob/"], ["Send quote/Ann/Friday", "Book train/Bob/"], ["Book train/Bob/", "Order lunch/Chris/"]), ["Send quote/Ann/Friday", "Book train/Bob/", "Order lunch/Chris/"], "the other way round too");
same(merged(["Pay rent/Jane/Friday"], ["Pay rent/Jo/Friday", "Order lunch/Chris/"], ["Pay rent/Jane/Monday"]), ["Pay rent/Jo/Monday", "Order lunch/Chris/"], "a name changed in one and a day in the other are one task, also beside a new one");
same(merged(["Call/Ann/", "Call/Bob/"], ["Call/Chris/"], ["Call/Ann/Friday", "Call/Bob/"]), ["Call/Chris/", "Call/Ann/Friday"], "of two that say the same nobody guesses which one it was");
same(merged(["Bake/Mira/"], ["Bake a cake/Mira/"], ["Bake/Mira/Friday"]), ["Bake a cake/Mira/", "Bake/Mira/Friday"], "in doubt both are there");
// Any changes at all: a day or a name stands only on a task that had it, and what somebody wrote is there.
let turn = 7;
const upTo = (most: number) => (turn = (turn * 48271) % 2147483647) % most;
for (let round = 0; round < 3000; round++) {
	const written = Array.from({ length: upTo(5) }, (_, at) => ({ what: `task ${at} ${upTo(2)}`, who: ["", "Ann", "Bob"][upTo(3)]!, by: "" })), added = new Set<string>();
	const changed = (whose: string) => {
		const list = written.map((one) => ({ ...one }));
		for (let count = upTo(4); count > 0; count--) {
			const at = upTo(list.length + 1), one = list[at], name = `${whose}${round}.${count}`;
			if (!one || upTo(4) === 0) { list.splice(at, 0, { what: `new ${name}`, who: "", by: "" }); added.add(`new ${name}`); }
			else if (upTo(3) === 0) { list.splice(at, 1); added.delete(one.what); }
			else if (upTo(2)) one.by = name;
			else one.who = name;
		}
		return list;
	};
	const [mine, kept] = [changed("a"), changed("b")], all = withBoth({ ...before, todos: written }, { ...before, todos: mine }, { ...before, todos: kept }).todos, sources = [...written, ...mine, ...kept];
	const case_ = JSON.stringify({ written, mine, kept, all });
	assert(all.every((one) => sources.some(({ what, who }) => what === one.what && who === one.who) && sources.some(({ what, by }) => what === one.what && by === one.by)), `nothing moves to another task: ${case_}`);
	assert([...added].every((what) => all.filter((one) => one.what === what).length === 1), `every new task is there once: ${case_}`);
	assert(kept.every((one) => !one.by || all.some(({ what, by }) => what === one.what && (by === one.by || mine.some((other) => other.what === what && other.by === by)))), `a day given in the other window stays: ${case_}`);
	assert(mine.every((one) => !one.by || all.some(({ what, by }) => what === one.what && by === one.by)), `and so does this one's: ${case_}`);
}

// The file.
const taken = { from: "call" as const, since: new Date(2026, 2, 3, 9, 5).getTime(), seconds: 100 }, corrected = { ...EMPTY_DRAFT, title: "Eröffnung", summary: "# Wir eröffnen am Samstag, und die Küche ist dann fertig.", decisions: ["Wir eröffnen am Samstag."], todos: [{ what: "Kuchen backen.", who: "Mira", by: "Freitag" }, { what: "Einladen", who: "You", by: "" }], people: ["Mira"] };
const file = notesFile(taken, corrected), every = wordsFile(taken, corrected, said);
for (const words of ["# Eröffnung\n", "2026-03-03, 09:05, 2 min", "\n\\# Wir", "## Entschieden", "- Kuchen backen (Mira, bis Freitag)", "- Einladen (Ich)"]) assert(file.includes(words), `the notes are in the language of the call and have "${words}":\n${file}`);
assert(!file.includes("I bake"), "and not every word");
for (const words of ["# Was gesagt wurde: Eröffnung\n", "2026-03-03, 09:05, 2 min", "0:05 **Mira:** I bake the cake.\n", "1:05 **Person 2:**", "1:10 **Andere:** Yes."]) assert(every.includes(words), `the file with every word has "${words}":\n${every}`);
const jobs = { ...EMPTY_DRAFT, decisions: ["We open."], todos: [{ what: "Bake", who: "Mira", by: "Friday" }, { what: "Invite", who: "You", by: "" }, { what: "Pay", who: "robin", by: "" }, { what: "Sweep", who: "Person 2", by: "" }, { what: "Ask", who: "", by: "" }, { what: "?!", who: "", by: "" }] };
const kept = (from: "call" | "recording") => toRemember(from, jobs, ["Robin", "Robin Example"]).map((one) => `${one.kind}: ${one.text}`);
same(kept("call"), ["fact: We open.", "fact: Bake (Mira, by Friday)", "item: Invite (Robin)", "item: Pay (robin)", "fact: Sweep (somebody else)", "fact: Ask (nobody named yet)", "fact: ?! (nobody named yet)"], "the room's list of what is still to do gets only what stands with the person's name");
same(kept("recording")[4], "fact: Sweep (somebody in the recording)", "in a recording too");
same(toRemember("call", { ...EMPTY_DRAFT, decisions: ["We open. **must-keep**", "...", "**must-keep**"] }, []).map((one) => one.text), ["We open."], "what was said pins nothing, and marks alone are no note");
const inGerman: SaidLine[] = [{ id: 1, who: "you", at: 0, text: "Wir eröffnen am Samstag, und ich backe den Kuchen." }, { id: 2, who: "others", at: 9, text: NOT_UNDERSTOOD, lost: true }];
same([wordsFile(taken, EMPTY_DRAFT, inGerman).split("\n")[0], notesFile({ ...taken, said: inGerman }, EMPTY_DRAFT).split("\n")[0], notesFile({ ...taken, said }, EMPTY_DRAFT).split("\n")[0], notesFile({ ...taken, said }, corrected).includes("## Entschieden")], ["# Was gesagt wurde: Notizen aus einer Aufnahme", "# Notizen aus einer Aufnahme", "# Notes from a recording", true], "without notes of the AI the headings are in the language that was spoken");
const when = (by: string, what = "Send the list and the prices") => notesFile(taken, { ...EMPTY_DRAFT, todos: [{ what, who: "Anna", by }] }).split("- ")[1]!.trim();
for (const by of ["as soon as possible", "in two weeks", "before Friday", "immediately", "by Friday", "until June", "on Monday", "during the week"]) same(when(by), `Send the list and the prices (Anna, ${by})`, "a time that needs no by");
for (const by of ["Friday", "tomorrow", "the end of March", "next week", "12 March", "9:30", "Tues", "Wednesday evening", "May", "Christmas", "Dec 5", "Sept 3", "EOD", "five", "half past nine", "first of May", "close of business", "Q2"]) same(when(by), `Send the list and the prices (Anna, by ${by})`, "a time that does");
same([when("so bald wie möglich", "Schick die Liste und den Preis"), when("Ende März", "Schick die Liste und den Preis"), when("Monatsende", "Schick die Liste und den Preis"), when("Freitagabend", "Schick die Liste und den Preis"), when("spätestens Freitag", "Schick die Liste und den Preis"), when("d'ici vendredi", "Envoie la liste et le prix"), when("la fin du mois", "Envoie la liste et le prix"), when("cuanto antes", "Envía la lista y los precios"), when("el viernes", "Envía la lista y los precios")], ["Schick die Liste und den Preis (Anna, so bald wie möglich)", "Schick die Liste und den Preis (Anna, bis Ende März)", "Schick die Liste und den Preis (Anna, bis Monatsende)", "Schick die Liste und den Preis (Anna, bis Freitagabend)", "Schick die Liste und den Preis (Anna, spätestens Freitag)", "Envoie la liste et le prix (Anna, d'ici vendredi)", "Envoie la liste et le prix (Anna, pour la fin du mois)", "Envía la lista y los precios (Anna, cuanto antes)", "Envía la lista y los precios (Anna, para el viernes)"], "in the four languages");
same(toRemember("call", { ...EMPTY_DRAFT, todos: [{ what: "Schick die Liste und den Preis", who: "Kim", by: "Freitag" }] }, [])[0]!.text, "Schick die Liste und den Preis (Kim, bis Freitag)", "in the room's memory too");
assert(wordsFile(taken, corrected, [{ id: 1, who: "you", at: 0, text: NOT_UNDERSTOOD, lost: true }]).includes("**Ich:** [nicht verstanden]"), "a gap stands in the file, in its language");
const passedOn = notesFile({ from: "call", since: 0, seconds: 10 }, { ...EMPTY_DRAFT, todos: [{ what: "Invite", who: "Robin", by: "" }, { what: "Bake", who: "You", by: "" }] }, "Robin");
assert(passedOn.includes("- Invite (Robin)") && passedOn.includes("- Bake (Robin)") && wordsFile(taken, EMPTY_DRAFT, said, "Robin").includes("0:00 **Robin:** Hello."), `whoever gets the file knows whose a line is:\n${passedOn}`);

fs.mkdirSync(path.join(process.env.EXXETA_PERSISTENT_AGENTS_ROOT!, "bakery"), { recursive: true });
const saved = await saveNotes("bakery", { id: store.beginNotes("bakery", { from: "call" }), ...taken, step: "failed", draft: null, said: inGerman }, EMPTY_DRAFT, { remember: false, words: true });
same([saved.mark.file, saved.mark.words], ["2026-03-03 Notizen aus einer Aufnahme.md", "2026-03-03 Was gesagt wurde - Notizen aus einer Aufnahme.md"], "and so are the names of the files");

// What waits is on the disk, and gone with one call.
fs.mkdirSync(path.join(process.env.EXXETA_PERSISTENT_AGENTS_ROOT, "cafe"), { recursive: true });
const id = store.beginNotes("cafe", { from: "call" });
for (const line of said) store.addSaid("cafe", id, line);
const folder = path.join(process.env.EXXETA_PERSISTENT_AGENTS_ROOT, "cafe", "runtime", "call-notes");
fs.appendFileSync(path.join(folder, `${id}.said`), '{"id":6,"who":"oth');
same(store.readNotes("cafe", id)!.said, said, "a line cut off by a crash is left out");
store.tellPeople("cafe", id, by(1, 2));
same(store.listNotes("cafe").map((one) => peopleIn(one.said)), [2], "who said it is kept");
// For a moment another program holds the file: a folder in its place can't be read either.
const words = path.join(folder, `${id}.said`), notes = path.join(folder, `${id}.json`);
fs.renameSync(words, `${words}.away`);
fs.mkdirSync(words);
same([store.readNotes("cafe", id)!.unread, store.changeNotes("cafe", id, { seconds: 7 })!.unread, /unread/.test(fs.readFileSync(notes, "utf8"))], [true, true, false], "what was said and can't be read isn't the same as nothing said, and that isn't kept");
fs.rmdirSync(words);
same(store.readNotes("cafe", id)!.said, [], "a file that isn't there is nothing said");
fs.renameSync(`${words}.away`, words);
same([store.readNotes("cafe", id)!.unread, peopleIn(store.readNotes("cafe", id)!.said)], [undefined, 2], "and it is there again once it can be read");
fs.renameSync(notes, `${notes}.away`);
fs.mkdirSync(notes);
let refused = "";
const beside = store.beginNotes("cafe", { from: "call" }), listed = store.listNotes("cafe");
same([listed.map((one) => one.id).sort(), listed.find((one) => one.id === beside)!.away, listed.find((one) => one.id === id)!.away], [[id, beside].sort(), undefined, true], "notes that can't be read are told, and hide no others");
same(new Set(listed.map((one) => Math.abs(one.since - Date.now()) < 60_000)), new Set([true]), "with the time they began");
store.dropNotes("cafe", beside);
try { store.readNotes("cafe", id); } catch (error) { refused = (error as Error).message; }
fs.rmdirSync(notes);
fs.renameSync(`${notes}.away`, notes);
same([refused, store.listNotes("cafe").length], [store.UNREADABLE, 1], "notes that can't be read aren't told as gone");
assert(!fs.readdirSync(folder).some((name) => /marks|voice/.test(name)) && !/marks/.test(fs.readFileSync(path.join(folder, `${id}.said`), "utf8")), "what tells a voice again is not");
same([store.readNotes("cafe", "../../agent"), store.readNotes("cafe", "n0000000000")], [null, null], "nothing else is read");
store.besideNotes("cafe", id, "half saved");
fs.writeFileSync(path.join(folder, `${id}.json.4711.tmp`), "{}");
fs.writeFileSync(path.join(folder, "n00000000gone.json.4711.tmp"), "{}");
same([store.listNotes("cafe").length, fs.existsSync(path.join(folder, "n00000000gone.json.4711.tmp"))], [1, false], "what a crash left of notes that are gone goes too");
const cutOff = `${notes}.4711-0a1b2c3d.aside`;
fs.renameSync(notes, cutOff);
same([store.listNotes("cafe").length, fs.existsSync(cutOff), fs.existsSync(words)], [0, true, true], "a move that Windows cut off costs no word: what was said waits for the next start too");
fs.renameSync(cutOff, notes);
same(peopleIn(store.listNotes("cafe")[0]!.said), 2, "and then it is all there again");
store.dropNotes("cafe", id);
same(fs.readdirSync(folder), [], "thrown away is gone");
same(readNotesMark({ id: "n1", from: "call", title: "T", seconds: 5, file: "a.md", remembered: 1, more: 1 }), { id: "n1", from: "call", title: "T", seconds: 5, file: "a.md", remembered: 1 }, "a line of the chat is read back");
same(readNotesMark({ id: "n1", from: "call", title: "T", seconds: 5, file: "a.md", words: "b.md", remembered: 1 })?.words, "b.md", "with the file of every word");
same(readNotesMark({ id: "n1", from: "elsewhere", title: "T", seconds: 5, file: "a.md", remembered: 1 }), undefined, "and only one of its own");

// A recording's sound, at any rate and with any channels.
for (const [rate, channels] of [[48_000, 2], [44_100, 1], [8_000, 1], [16_000, 6]] as const) {
	const frames: Int16Array[] = [], to = new ToFrames((frame) => frames.push(frame));
	const tone = Float32Array.from({ length: rate * 2 }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 440 * i) / rate));
	for (let from = 0; from < tone.length; from += 1000) to.take(Array.from({ length: channels }, () => tone.subarray(from, from + 1000)), rate);
	to.end();
	const all = frames.flatMap((frame) => [...frame]), turns = all.filter((value, i) => i > 0 && value >= 0 && all[i - 1]! < 0).length;
	assert(frames.every((frame) => frame.length === FRAME) && Math.abs(frames.length - 20) <= 1 && Math.abs(turns - 880) <= 3 && Math.abs(Math.max(...all) - 16383) < 900, `${rate} Hz with ${channels} channels comes out as it was: ${frames.length} frames, ${turns} turns, ${Math.max(...all)}`);
}

fs.rmSync(home, { recursive: true, force: true });
console.log("call notes smoke passed");
