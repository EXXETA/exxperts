// When a person is done talking (voice-listening.ts), without a microphone or
// a model: sound here is a number, one for a voice and zero for silence, and
// the words are the ones the script gives. Time is counted in sound, so the
// smoke runs as fast as it can.
//
// Run: npm run smokes -- voice-listening
import { askingMarks, LISTENING_RATE, Listener, pauseThatEnds, quietBeforeVoice, type ListeningEvent, type ListeningMode } from "../src/voice-listening.js";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

const FRAME = LISTENING_RATE / 25;

function listening(mode: ListeningMode, patience = 1) {
	const events: ListeningEvent[] = [];
	let words = "";
	const listener = new Listener({
		mode,
		hear: async () => words,
		voiced: (samples) => samples[0] === 1,
		onEvent: (event) => events.push(event),
		onError: (error) => { throw error; },
		patience: () => patience,
	});
	const sound = async (milliseconds: number, value: 0 | 1) => {
		for (let at = 0; at < milliseconds; at += 40) {
			listener.push(new Float32Array(FRAME).fill(value));
			await new Promise((resolve) => setImmediate(resolve));
		}
	};
	return {
		listener,
		events,
		says: (text: string, milliseconds = 1200) => { words = text; return sound(milliseconds, 1); },
		quiet: (milliseconds: number) => sound(milliseconds, 0),
		/** How long it is quiet until the turn ends, up to eight seconds. */
		quietUntilTurn: async () => {
			for (let waited = 0; waited < 9000; waited += 40) {
				if (events.some((event) => event.type === "turn")) return waited;
				await sound(40, 0);
			}
			return Infinity;
		},
		turns: () => events.filter((event) => event.type === "turn").map((event) => (event as { text: string }).text),
	};
}

// The words decide how long a pause must be.
assert(pauseThatEnds("Can you book it?") < pauseThatEnds("I can book it."), "a question ends soonest");
assert(pauseThatEnds("I can book it.") < pauseThatEnds("I can book it") && pauseThatEnds("I can book it") < pauseThatEnds("I can book it and"), "a sentence left open gets longer, one left hanging longest");
assert(pauseThatEnds("Salt water crocodiles do not live in the ocean?") === pauseThatEnds("I can book it."), "a question mark alone makes no question");
for (const text of ["And how far is it?", "We have eight guests. Is that okay?", "Gibt es noch Zimmer?", "Quand part le train ?", "¿Cuánto cuesta?"]) assert(quietBeforeVoice(text) <= 1300, `"${text}" is one, got ${quietBeforeVoice(text)}`);
for (const text of ["Was kostet das?", "What is that?", "Where are you from?", "Woran liegt das?", "I like that.", "Das glaube ich nicht."]) assert(quietBeforeVoice(text) <= 3200, `"${text}" may be all of it, got ${quietBeforeVoice(text)}`);
assert(pauseThatEnds("Wir buchen das und.") === pauseThatEnds("I can book it and"), "in German too, whatever mark was put behind it");

// Whoever stops at these looks for the next word, though the recogniser ends them as a sentence.
for (const words of ["Could you find me?", "Can you send me?", "Tell me about.", "Show me.", "I need the names of.", "I need the names up.", "I think.", "I need", "Gib mir.", "Zeig mir.", "Kannst du mir sagen?", "Ich brauche", "Montre- moi.", "Je voudrais", "Búscame.", "Quiero", "I need a room. Hmm.", "I need a room, hum.", "Ein Zimmer, äh.", "Can you send it to?", "I need thee.", "Ich glaube, wir brauchen."]) assert(pauseThatEnds(words) >= 6000, `"${words}" waits for more, got ${pauseThatEnds(words)}`);
// These are whole, and a hum alone holds nothing up.
for (const words of ["Tell me.", "Call me.", "Can you help me?", "Did you find him?", "Can you send it to me?", "That is what I need.", "That's fine, I think.", "What do you need?", "Turn the lights up.", "Sag mir Bescheid.", "Das habe ich ihm gesagt.", "Kannst du mir helfen?", "Dis-moi.", "Mhm.", "Hm."]) assert(pauseThatEnds(words) <= 1200, `"${words}" is complete, got ${pauseThatEnds(words)}`);

for (const [text, atMost, atLeast] of [["Can you book it?", 600, 400], ["I can book it.", 1200, 900], ["I can book it and", 6000, 5400]] as const) {
	const room = listening("conversation");
	await room.quiet(1000);
	assert(room.events.length === 0, "silence says nothing");
	await room.says(text);
	const waited = await room.quietUntilTurn();
	assert(waited >= atLeast && waited <= atMost, `"${text}" ends after ${waited} ms`);
	assert(room.events[0].type === "speech" && JSON.stringify(room.turns()) === JSON.stringify([text]), `the voice is told first, then the words, once: ${JSON.stringify(room.events)}`);
}

// The words go early, but the voice begins late: later after a statement than after a question, latest when someone hangs.
{
	const quiet = (text: string) => quietBeforeVoice(text) - pauseThatEnds(text);
	for (const text of ["Can you book it?", "I can book it.", "I can book it", "I can book it and"]) assert(quiet(text) >= 400, `"${text}": there is time to go on after it was sent, got ${quiet(text)}`);
	for (const text of ["Tell me about the boats.", "What is the old town like?", "Erzähl mir von den Booten."]) assert(quietBeforeVoice(text) <= 1700 && pauseThatEnds(text) >= 1000, `"${text}" is answered nearly as soon as a question, got ${quietBeforeVoice(text)}`);
	assert(quietBeforeVoice("Can you book it?") <= 1300 && quietBeforeVoice("I can book it.") >= 1600, "a question is answered sooner than a statement");
	assert(quietBeforeVoice("I can book it and", 3) <= 8000 && pauseThatEnds("Mhm.", 2) === pauseThatEnds("Mhm."), "nobody waits for ever, and a hum alone holds nothing up");
}

// A question that sounds finished is told long before its pause is over, once, and the turn stays open: what is said after all belongs to it.
{
	const soon = (room: ReturnType<typeof listening>) => room.events.filter((event) => event.type === "soon").map((event) => (event as { text: string }).text);
	const room = listening("conversation");
	await room.says("Tell me about the old town.");
	// The detector itself notices a silence a moment late, and counts that in.
	await room.quiet(80);
	assert(soon(room).length === 0, "not between two words");
	await room.quiet(280);
	assert(JSON.stringify(soon(room)) === JSON.stringify(["Tell me about the old town."]) && room.turns().length === 0, `told, with the turn still open: ${JSON.stringify(room.events)}`);
	await room.says("Tell me about the old town. But only the museums.");
	const waited = await room.quietUntilTurn();
	assert(JSON.stringify(soon(room)) === JSON.stringify(["Tell me about the old town."]) && JSON.stringify(room.turns()) === JSON.stringify(["Tell me about the old town. But only the museums."]), `one turn with all of it: ${JSON.stringify(room.events)}`);
	assert(waited >= 900 && waited <= 1200, `it waits as long as ever, got ${waited}`);
	await room.says("Tell me about the lake.");
	await room.quiet(1400);
	assert(soon(room).at(-1) === "Tell me about the lake." && room.turns().at(-1) === "Tell me about the lake.", "the same words come at the end of the turn");
	// Statements and errands wait for the end of the turn, as whatever sounds unfinished does.
	for (const words of ["Tell me about the old town and", "Tell me about the old town", "I can book it.", "Write a mail to Anna.", "Can you book it.", "The old town, which is by the lake, is closed.", "Kannst du es buchen.", "I need the names of."]) {
		const open = listening("conversation");
		await open.says(words);
		await open.quietUntilTurn();
		assert(soon(open).length === 0 && open.turns().length === 1, `"${words}" isn't told early`);
	}
	for (const words of ["Where are you from?", "Not sure, but tell me about the city in detail.", "No, shorter please.", "Was kostet das?", "Erzähl mir von der Altstadt.", "Dis-moi ce qui est ouvert.", "Cuéntame algo del lago."]) {
		const asks = listening("conversation");
		await asks.says(words);
		await asks.quietUntilTurn();
		assert(soon(asks).length === 1 && asks.turns().length === 1, `"${words}" is: ${JSON.stringify(asks.events)}`);
	}
	const written = listening("dictation");
	await written.says("Tell me about the old town.");
	await written.quiet(2000);
	const held = listening("conversation");
	held.listener.hold(true);
	await held.says("Tell me about the old town.");
	await held.quiet(2000);
	assert(soon(written).length === 0 && soon(held).length === 0, "nothing goes early in dictation, or while the key is held");
}

// How long it still may go on is told with the turn; letting go of the key says that it doesn't.
{
	const room = listening("conversation");
	await room.says("I can book it.");
	await room.quietUntilTurn();
	const turn = room.events.at(-1) as { rest?: number };
	assert(turn.rest! > 500 && turn.rest! <= 1400, `the voice waits for the rest, got ${turn.rest}`);
	room.listener.hold(true);
	await room.says("I can book it.");
	room.listener.hold(false);
	await new Promise((resolve) => setTimeout(resolve, 10));
	assert(room.turns().length === 2 && !(room.events.at(-1) as { rest?: number }).rest, "said to be done, it is answered at once");
}

// Settings choose the pace, and whoever goes on after they were taken for finished gets more time, until they no longer do.
{
	const waits = async (room: ReturnType<typeof listening>) => {
		const before = room.turns().length;
		await room.says("I can book it.");
		for (let waited = 0; waited < 9000; waited += 40) {
			if (room.turns().length > before) return waited;
			await room.quiet(40);
		}
		return Infinity;
	};
	const [quick, normal, patient] = [await waits(listening("conversation", 0.7)), await waits(listening("conversation")), await waits(listening("conversation", 1.5))];
	assert(quick < normal && normal < patient, `quick, normal, patient: ${quick}, ${normal}, ${patient}`);
	const asked = listening("conversation");
	asked.listener.giveTime(true);
	assert(await waits(asked) === patient, "asked for in the call, it waits as Patient does");
	asked.listener.giveTime(false);
	assert(await waits(asked) === normal, "until it is taken back");
	const room = listening("conversation");
	for (let i = 0; i < 9; i++) room.listener.wentOn();
	const learned = await waits(room);
	assert(learned >= 1.7 * normal && learned <= 2.3 * normal, `it learns, up to about double: ${learned} after ${normal}`);
	for (let i = 0; i < 30; i++) await waits(room);
	assert(await waits(room) === normal, "and forgets again");
}

// A full stop the recogniser put behind a hanging word isn't there: the sentence goes on.
{
	const room = listening("conversation");
	await room.says("I need the names of.");
	await room.quietUntilTurn();
	assert(room.turns()[0] === "I need the names of", `no end behind it: ${room.turns()[0]}`);
}

// Given the silence behind it, the recogniser ends a sentence that goes on. Heard without it, it says so.
for (const [silent, bare, atLeast, atMost] of [
	["I need a plan for it.", "I need a plan for", 5400, 6000],
	["The UN also hopes.", "The UN also hopes", 3000, 3600],
	["I can book it.", "I can book it.", 900, 1200],
	["Can you book it?", "Can you book it", 3000, 3600],
	["Where are you from?", "where are you from.", 700, 1000],
	["Where is the old town?", "where is the old town,", 900, 1200],
	["Which hotel?", "which hotel,", 1500, 1800],
	["Where is the old town?", "where is the old town", 3000, 3600],
] as const) {
	const events: ListeningEvent[] = [];
	const listener = new Listener({
		mode: "conversation",
		// The sound that was cut where the voice stopped is the only one with next to no silence behind it.
		hear: async (samples) => (samples.subarray(-LISTENING_RATE * 0.2).some((sample) => sample !== 0) ? bare : silent),
		voiced: (samples) => samples[0] !== 0,
		onEvent: (event) => events.push(event),
		onError: (error) => { throw error; },
	});
	const push = async (value: number) => { listener.push(new Float32Array(FRAME).fill(value)); await new Promise((resolve) => setImmediate(resolve)); };
	for (let i = 0; i < 25; i++) await push(0.3);
	let waited = 0;
	while (!events.some((event) => event.type === "turn") && waited < 9000) { await push(0); waited += 40; }
	const turn = events.find((event) => event.type === "turn") as { text: string };
	assert(waited >= atLeast && waited <= atMost, `"${silent}", in truth "${bare}", ends after ${waited} ms`);
	assert(turn.text === (atLeast > 5000 ? bare.replace(/^./, (letter) => letter.toUpperCase()) : atLeast > 2000 ? silent.replace(/\.$/, "") : silent), `"${bare}" is written ${turn.text}`);
}

// A pause to think doesn't cut the sentence, and the first letter is a capital.
{
	const room = listening("conversation");
	await room.says("we need the numbers and");
	await room.quiet(900);
	assert(room.turns().length === 0, "still thinking");
	await room.says("we need the numbers and the music.");
	await room.quietUntilTurn();
	assert(JSON.stringify(room.turns()) === JSON.stringify(["We need the numbers and the music."]), `one turn with all of it: ${JSON.stringify(room.turns())}`);
}

// Held to talk: no pause ends it, letting go does, and an empty hold is an empty turn.
{
	const room = listening("conversation");
	room.listener.hold(true);
	await room.says("So.");
	await room.quiet(3000);
	assert(room.turns().length === 0, "the key holds the turn open");
	room.listener.hold(false);
	await new Promise((resolve) => setTimeout(resolve, 10));
	assert(JSON.stringify(room.turns()) === JSON.stringify(["So."]), "letting go sends it");
	room.listener.hold(true);
	room.listener.hold(false);
	await new Promise((resolve) => setTimeout(resolve, 10));
	assert(room.turns().at(-1) === "" && room.turns().length === 2, "nothing said is told as nothing");
}

// Ended by the person, the turn says whether it stopped in the middle of a sentence.
for (const [words, open] of [["The layoffs are on Monday, don't tell the", true], ["The layoffs are on Monday.", undefined]] as const) {
	const room = listening("conversation");
	await room.says(words);
	room.listener.hold(true);
	room.listener.hold(false);
	await new Promise((resolve) => setTimeout(resolve, 10));
	const turn = room.events.at(-1)!;
	assert(turn.type === "turn" && turn.open === open, `"${words}" ${open ? "breaks off" : "is whole"}: ${JSON.stringify(turn)}`);
}

for (const [heard, meant] of [
	["What is still open for the party.", "What is still open for the party?"],
	["Was ist noch offen. Ich frage nur.", "Was ist noch offen? Ich frage nur."],
	["Whatever is open can wait.", "Whatever is open can wait."],
	["It costs 3.5 francs. Can you book it.", "It costs 3.5 francs. Can you book it?"],
]) assert(askingMarks(heard) === meant, `"${heard}" is written "${meant}", got "${askingMarks(heard)}"`);

// A voice is noticed a moment after it began, also after a pause to think: its first sound is heard all the same.
{
	let inARow = 0;
	let voice = 0;
	const listener = new Listener({
		mode: "conversation",
		hear: async (samples) => { voice = Math.max(voice, samples.reduce((sum, sample) => sum + sample, 0)); return "we need the numbers and"; },
		voiced: (samples) => { inARow = samples[0] === 1 ? inARow + 1 : 0; return inARow >= 4; },
		onEvent: () => {},
		onError: (error) => { throw error; },
	});
	for (const [frames, value] of [[10, 0], [20, 1], [30, 0], [20, 1], [6, 0]] as const) {
		for (let i = 0; i < frames; i++) {
			listener.push(new Float32Array(FRAME).fill(value));
			await new Promise((resolve) => setImmediate(resolve));
		}
	}
	assert(voice === 40 * FRAME, `all of both halves is heard, got ${voice / FRAME} of 40 frames`);
}

// The room's own voice is forgotten.
{
	const room = listening("conversation");
	await room.says("numbers by Friday");
	room.listener.drop();
	assert((await room.quietUntilTurn()) === Infinity, "dropped words never become a turn");
}

// Dictation waits for the person, over any pause, and keeps every piece.
{
	const room = listening("dictation");
	await room.says("First sentence.");
	await room.quiet(3000);
	await room.says("Second one.");
	assert(room.turns().length === 0, "a pause ends nothing");
	await room.listener.finish();
	const last = room.events.at(-1);
	assert(last?.type === "final" && last.text === "First sentence. Second one.", `both pieces, in order: ${JSON.stringify(last)}`);
	await room.listener.finish();
	assert(room.events.at(-1)?.type === "final" && (room.events.at(-1) as { text: string }).text === "", "and an empty one is empty");
}

// Words go out as a person writes them: in dictation with its commands, once a pause or the next word settles them; in a conversation without.
{
	const room = listening("dictation");
	const shown = () => (room.events.filter((event) => event.type === "partial").at(-1) as { text: string }).text;
	await room.says("We meet at half past nine");
	assert(shown() === "We meet at half past nine", `it may go on: ${shown()}`);
	await room.quiet(1500);
	assert(shown() === "We meet at 9:30", `the pause settles it: ${shown()}`);
	await room.says("New line.");
	await room.quiet(1500);
	await room.says("");
	assert(shown() === "We meet at 9:30\n", `a noise takes nothing apart: ${JSON.stringify(shown())}`);
	await room.says("See you to morrow.");
	await room.listener.finish();
	const last = room.events.at(-1) as { text: string };
	assert(last.text === "We meet at 9:30\nSee you tomorrow.", `and all of it stays: ${JSON.stringify(last)}`);
	const talk = listening("conversation");
	await talk.says("What does new line mean, to day at half past nine?");
	await talk.quietUntilTurn();
	assert(JSON.stringify(talk.turns()) === JSON.stringify(["What does new line mean, today at 9:30?"]), `no pen in a conversation: ${JSON.stringify(talk.turns())}`);
	assert(talk.events.some((event) => event.type === "partial" && event.text === "What does new line mean, today at half past nine?"), "and numbers are words until the turn is over, for the page to know its own voice by");
}

// What is said after a pause to think is never lost, however badly it came through.
for (const [what, whole, bare, behind, noticed, expected] of [
	["missing without the silence behind it", "Please send it to. Anna.", "Please send it to", "Anna.", true, "Please send it to. Anna."],
	["not in the whole piece", "Please send it to.", "Please send it to", "Anna.", true, "Please send it to Anna."],
	["never noticed as a voice", "I need a plan for.", "I need a plan for", "The weekend.", false, "I need a plan for the weekend."],
	["with a word made up instead of it", "I need a plan for it.", "I need a plan for", "The weekend.", true, "I need a plan for the weekend."],
	["heard in part", "It was built in seventeen.", "It was built in seventeen", "Seventeen fifty five.", true, "It was built in 1755."],
	["only a cough", "I need a plan for.", "I need a plan for", "Hm.", true, "I need a plan for"],
	["only a knock", "I need a plan for.", "I need a plan for", "", false, "I need a plan for"],
] as const) {
	const events: ListeningEvent[] = [];
	const [FIRST, SECOND] = [0.3, 0.2];
	let gone = false;
	const listener = new Listener({
		mode: "conversation",
		hear: async (samples) => {
			const has = (value: number) => samples.some((sample) => Math.abs(sample - value) < 0.01);
			const cut = samples.subarray(-LISTENING_RATE * 0.2).some((sample) => sample !== 0);
			if (!has(SECOND)) return bare;
			return has(FIRST) ? (cut ? bare : whole) : behind;
		},
		voiced: (samples) => samples[0] > (noticed ? 0.1 : 0.25),
		onEvent: (event) => { events.push(event); gone ||= event.type === "turn"; },
		onError: (error) => { throw error; },
	});
	const push = async (milliseconds: number, value: number) => { for (let at = 0; at < milliseconds && !gone; at += 40) { listener.push(new Float32Array(FRAME).fill(value)); await new Promise((resolve) => setImmediate(resolve)); } };
	await push(1000, FIRST);
	await push(2500, 0);
	assert(!gone, `${what}: still thinking`);
	await push(400, SECOND);
	await push(12_000, 0);
	const turns = events.flatMap((event) => (event.type === "turn" ? [event.text] : []));
	assert(JSON.stringify(turns) === JSON.stringify([expected]), `${what}: ${JSON.stringify(turns)}`);
}

console.log("voice-listening-smoke: OK");
