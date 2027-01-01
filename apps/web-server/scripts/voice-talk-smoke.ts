// A conversation's order of events: what the microphone hears against what the
// room does and what is pressed. The conversation itself runs, on a microphone,
// a loudspeaker and a room that this script plays; the page around it is
// voice-ui-smoke's.
//
// A job ends only by a stop; words said meanwhile are kept, in their order, and
// go afterwards; a question on the screen takes a no only once it was heard and
// never a yes; and nothing leaves the voice silent for good or talking over
// the person. A pause is no end: who goes on finds one message made of it, and
// no answer to older words is read over newer ones.
//
// Run: npm run smokes -- voice-talk, and with ROW="part of a row's name" only those rows
import type { Conversation as Talk, ConversationState } from "../../web-ui/src/voice/conversation.js";
import type { TalkJob } from "../../web-ui/src/voice/job-lines.js";
import type { RoomAsk } from "../../web-ui/src/voice/spoken-lines.js";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
async function until(what: () => boolean, label: string): Promise<void> {
	for (let i = 0; i < 300; i++) {
		if (what()) return;
		await pause(10);
	}
	throw new Error(`never: ${label}`);
}

/** How long each sentence sounds, and whether the page is told how it sounded. */
let clipMs = 40;
let tells = true;
let told: string[] = [];
let voice: { onmessage: ((event: { data: string }) => void) | null } | null = null;
const hears = (event: { type: string; text?: string; heard?: string; rest?: number }) => voice!.onmessage!({ data: JSON.stringify(event) });

const param = () => ({ value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, setTargetAtTime() {} });
const node = (more: object = {}) => ({ connect: (to: unknown) => to, disconnect() {}, gain: param(), frequency: param(), start() {}, stop() {}, ...more });
class FakeContext {
	state = "running";
	destination = node();
	audioWorklet = { addModule: async () => {} };
	get currentTime() { return performance.now() / 1000; }
	createGain() { return node(); }
	createOscillator() { return node(); }
	createAnalyser() { return node({ fftSize: 1024, getFloatTimeDomainData() {} }); }
	createMediaStreamSource() { return node(); }
	createBufferSource() {
		const source = node({ onended: null as (() => void) | null, buffer: null }) as ReturnType<typeof node> & { onended: (() => void) | null };
		let timer: NodeJS.Timeout;
		source.start = () => { timer = setTimeout(() => source.onended?.(), clipMs); };
		source.stop = () => { clearTimeout(timer); setTimeout(() => source.onended?.(), 1); };
		return source;
	}
	async decodeAudioData() { return {}; }
	async suspend() { this.state = "suspended"; }
	async resume() { this.state = "running"; }
	async close() {}
}
class FakeSocket {
	static OPEN = 1;
	readyState = 1;
	onmessage: ((event: { data: string }) => void) | null = null;
	onclose: (() => void) | null = null;
	constructor() {
		voice = this;
		setTimeout(() => this.onmessage?.({ data: JSON.stringify({ type: "ready" }) }), 0);
	}
	send(what: unknown) { if (typeof what === "string") told.push(what); }
	close() {}
}
const define = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
/** A clock that can be put forward: nobody waits ten seconds here. */
let ahead = 0;
const clock = performance.now.bind(performance);
performance.now = () => clock() + ahead;
define("window", globalThis);
define("addEventListener", () => {});
define("document", { addEventListener() {}, visibilityState: "visible" });
define("localStorage", { getItem: () => null, setItem() {}, removeItem() {} });
define("sessionStorage", { getItem: () => null, setItem() {}, removeItem() {} });
define("location", { protocol: "http:", host: "here", pathname: "/", search: "", hash: "", href: "http://here/" });
define("AudioContext", FakeContext);
let capture: { port: { onmessage: ((event: { data: unknown }) => void) | null } } | null = null;
/** A frame of the microphone's sound, for how loud it is. */
const loudness = (loud: number) => capture!.port.onmessage!({ data: new Int16Array(640).fill(loud).buffer });
/** What the audio thread says of the microphone: whether more than the app's own voice is in it (echo-gate.js). */
const someone = (sure: boolean, late?: number) => capture!.port.onmessage?.({ data: { sure, late } });
define("AudioWorkletNode", class { constructor() { capture = this as never; } port = { onmessage: null }; connect(to: unknown) { return to; } disconnect() {} });
define("WebSocket", FakeSocket);
define("navigator", { language: "en-US", mediaDevices: { getUserMedia: async () => ({ getTracks: () => [], getAudioTracks: () => [] }) } });
define("requestAnimationFrame", () => 0);
define("cancelAnimationFrame", () => {});
let spoken: string[] = [];
/** How the app answers a sentence to be said: with its sound, not at all, or with a refusal. */
let sound: "comes" | "no app" | "refused" = "comes";
define("fetch", async (input: string, init?: { body?: string }) => {
	if (!String(input).includes("/tts")) return new Response(JSON.stringify({ settings: { language: "auto" } }), { headers: { "content-type": "application/json" } });
	const { text } = JSON.parse(init!.body!);
	if (sound === "no app") throw new TypeError("Failed to fetch");
	if (sound === "refused") return new Response(JSON.stringify({ code: "model", error: "The voice is gone." }), { status: 500 });
	spoken.push(text);
	if (tells) setTimeout(() => hears({ type: "own", text, heard: text }), 5);
	return new Response(new Uint8Array(4));
});

const { Conversation } = await import("../../web-ui/src/voice/conversation.js");

type Room = {
	talk: Talk;
	state(): ConversationState;
	sent: string[];
	/** The sentences whose sound began, unlike those only made. */
	aloud: string[];
	completed: (string | undefined)[];
	kept: string[];
	stops(): number;
	/** `rest`: how long they may still go on, as the listener tells it. */
	say(words: string, partial?: string, rest?: number): void;
	/** One answer's step, text and end. */
	tool(name?: string): void;
	answer(text: string): void;
	question(id: string): { ask: RoomAsk; refused(): number };
	/** The room's jobs as they stand from now on, and what was done with them. */
	jobs(...jobs: Partial<TalkJob>[]): void;
	did: string[];
	/** Which question each answer was for, by when it was asked. */
	answered: (number | undefined)[];
	fails: { answer: boolean; shown: string; job: boolean; send: boolean };
	/** How the conversation ended: with this failure, or with none. */
	over(): string | null | undefined;
};

let rows = 0;
async function room(check: (room: Room) => Promise<void>, label: string): Promise<void> {
	if (process.env.ROW && !label.includes(process.env.ROW)) return;
	rows += 1;
	clipMs = 40; tells = true; told = []; spoken = []; sound = "comes";
	let state!: ConversationState;
	let stops = 0;
	const sent: string[] = [], aloud: string[] = [], completed: (string | undefined)[] = [], kept: string[] = [];
	const did: string[] = [], answered: (number | undefined)[] = [];
	const fails = { answer: false, shown: "x", job: false, send: false };
	let over: string | null | undefined;
	const talk = new Conversation({
		shown: () => ({ text: fails.shown, failed: fails.answer }),
		job: async (job, what) => { if (what.do === "answer") answered.push(what.askedAt); did.push(`${job.id} ${what.do === "answer" || what.do === "tell" ? `${what.words}${what.spoken ? "" : " as typed"}` : what.do === "card" ? `${what.card} ${"notNow" in what.answer ? "no" : "ALLOWED"}` : what.do}`); if (fails.job) throw new Error("gone"); },
		send: (text, completes) => { if (fails.send) return false; sent.push(text); completed.push(completes); return true; },
		interrupt: () => { stops++; talk.quiet(true); },
		keep: (text) => { kept.push(text); },
		names: () => [],
		onState: (next) => {
			if (next.status === "speaking" && aloud.at(-1) !== next.caption) aloud.push(next.caption);
			state = next;
		},
		onEnd: (failure) => { over = failure?.message ?? null; },
	});
	await talk.start();
	await pause(5);
	try {
		await check({
			talk, sent, aloud, completed, kept, did, answered, fails, over: () => over,
			jobs: (...jobs) => talk.jobs(jobs.map((job) => ({ id: "report", roomId: "r", name: "Venue report", state: "working", steps: [], createdAt: Date.now(), seen: false, ...job }))),
			state: () => state, stops: () => stops,
			say: (words, partial = words, rest) => { hears({ type: "speech" }); hears({ type: "partial", text: partial }); hears({ type: "turn", text: words, ...(rest ? { rest } : {}) }); },
			tool: (name = "artifact_write") => talk.onTurnTools([{ name, args: {} }]),
			answer: (text) => { talk.onTurnText(text); talk.onTurnEnd(); },
			question: (id) => {
				let refused = 0;
				const ask: RoomAsk = { id, wants: "open", sites: [`${id}.example`], no: () => { refused++; talk.asking(null); } };
				talk.asking(ask);
				return { ask, refused: () => refused };
			},
		});
		console.log(`  ok  ${label}`);
	} catch (error) {
		console.error(`  FAILED ${label}: ${(error as Error).message}\n    sent ${JSON.stringify(sent)} spoken ${JSON.stringify(spoken)} kept ${JSON.stringify(kept)} stops ${stops} ${JSON.stringify(state)}`);
		process.exitCode = 1;
	} finally {
		talk.end();
	}
}

/** What it was about to say is said. */
const silent = async (r: Room) => {
	await pause(20);
	await until(() => r.state().status !== "speaking", "the voice ends");
};

for (const words of ["Stop.", "No, stop!", "Hey, stop.", "Can you stop please?", "Stop it.", "Please cancel.", "Hör auf.", "Arrêtez.", "Para.", "Annule."]) await room(async (r) => {
	r.say("Write the report.");
	r.tool();
	await silent(r);
	r.say(words);
	await pause(20);
	assert(r.stops() === 1 && r.sent.length === 1 && r.state().next === "" && r.state().status === "listening", "the job ends, and the stop goes nowhere");
}, `ends a job: ${words}`);

for (const words of ["Wait.", "One moment please.", "Quiet please.", "Cancel the Friday booking too.", "Halt mich auf dem Laufenden.", "No, I meant the other hotel."]) await room(async (r) => {
	r.say("Write the report.");
	r.tool();
	await silent(r);
	r.say(words);
	await pause(20);
	assert(r.stops() === 0, "the job goes on");
	r.answer("The report is ready.");
	await until(() => spoken.includes("The report is ready."), "its answer is spoken");
}, `doesn't end a job: ${words}`);

await room(async (r) => {
	r.say("Write the report.");
	r.talk.onTurnText("Let me look at the calendar. This may take a while. ");
	r.tool("web_search");
	await until(() => r.state().caption === "This may take a while.", "it leads up to the work");
	r.say("How long will it take?");
	await until(() => spoken.some((line) => line === "Yes, I'm here. Searching the web."), "it says how it goes");
	r.talk.onToolEnds();
	await silent(r);
	r.say("Still there?");
	await until(() => spoken.some((line) => line === "Yes, I'm here. I'm thinking."), "and no step that is over");
	r.answer("The report is ready.");
	await until(() => spoken.includes("The report is ready."), "and the answer is spoken");
	assert(r.sent.length === 1, "nothing of it went to the room");
}, "words that only lead up to the work are not the answer");

await room(async (r) => {
	r.say("Write the report.");
	r.tool();
	clipMs = 200;
	r.talk.onTurnText("The first part is this. ");
	await until(() => r.state().caption === "The first part is this.", "the answer is spoken");
	r.say("Mhm.", "what the");
	r.answer("The second part is that.");
	await until(() => spoken.includes("The second part is that."), "it speaks on");
}, "a hum misheard for a moment doesn't silence the answer");

await room(async (r) => {
	r.say("Write the report.");
	r.talk.onTurnText("Sure, I'll write it now. ");
	r.talk.onToolBegins({ name: "artifact_write", args: {} });
	assert(r.state().working, "it works while the step is still written");
	await silent(r);
	r.say("And add a table.");
	assert(r.stops() === 0 && r.state().next === "And add a table.", "the job goes on, and the words wait");
}, "a step counts from its first word on");

await room(async (r) => {
	r.say("Compare the hotels.");
	r.tool();
	await silent(r);
	hears({ type: "speech" });
	hears({ type: "partial", text: "No, I meant" });
	const { refused } = r.question("first");
	hears({ type: "turn", text: "No, I meant the other hotel." });
	await until(() => spoken.some((line) => line.includes("first dot example")), "the question is said after them");
	assert(refused() === 0 && r.state().next === "No, I meant the other hotel.", "a no from before the question refuses nothing");
	await silent(r);
	r.say("No.");
	assert(refused() === 1, "one after it does");
	const second = r.question("second");
	r.say("Don't do that.");
	assert(second.refused() === 0, "the next question isn't refused before it was said");
	await until(() => spoken.some((line) => line.includes("second dot example")), "it is said");
	await silent(r);
	r.say("Yes, go ahead.");
	r.say("Don't worry, go ahead.");
	r.say("No, it's fine, allow it.");
	assert(second.refused() === 0, "no yes is taken for a no");
	r.say("Wait.");
	assert(r.stops() === 0, "and wait ends nothing");
	await silent(r);
	r.say("Refuse it.");
	assert(second.refused() === 1, "the words it asks for refuse it");
}, "a question takes a no only once it was heard");

await room(async (r) => {
	r.say("Write the report.");
	r.tool();
	await silent(r);
	r.say("And a table.");
	await silent(r);
	clipMs = 400;
	r.answer("The report is ready and it is long.");
	await until(() => r.state().status === "speaking", "the answer is spoken");
	r.say("Actually make it a chart.");
	await until(() => r.sent.length === 2, "both go");
	assert(r.sent[1] === "And a table. Actually make it a chart.", "in the order they were said");
}, "what waited goes before what was said later");

await room(async (r) => {
	r.say("Write the invitation.");
	r.tool();
	await silent(r);
	r.say("And print the menu.");
	await silent(r);
	r.answer("The invitation is ready. It names the place and the time of the dinner. Nineteen people are on the list so far.");
	await until(() => r.sent.length === 2, "the order goes");
	assert(r.aloud.includes("The invitation is ready.") && !r.aloud.some((text) => text.includes("Nineteen")), `one sentence before it, got ${JSON.stringify(r.aloud)}`);
}, "an order that waits is begun after one sentence of the answer before it");

await room(async (r) => {
	r.say("Write the report.");
	r.tool();
	await silent(r);
	r.say("And a table.");
	await silent(r);
	clipMs = 400;
	r.answer("The report is ready and it is long.");
	await until(() => r.state().status === "speaking", "the answer is spoken");
	r.say("Stop.");
	await until(() => r.sent.length === 2, "what waited goes");
	assert(r.stops() === 0 && r.sent[1] === "And a table." && r.kept.length === 0, "only the reading was stopped");
	r.tool();
	r.say("And a list.");
	assert(r.talk.hush() && r.kept.join() === "And a list." && r.stops() === 1, "stopped in the middle of the work, it is put in the box");
}, "a stop to a finished answer ends the reading, not what waits");

await room(async (r) => {
	r.say("Write the report.");
	r.tool();
	await silent(r);
	r.say("And a table.");
	r.answer("Ready.");
	r.talk.quiet(false);
	r.talk.typed("Typed in between.");
	assert(r.kept.length === 0 && r.state().next === "And a table.", "a typed message leaves it waiting");
	r.answer("Typed answer.");
	await until(() => r.sent.length === 2, "it goes after the typed one's answer");
	assert(r.sent[1] === "And a table.", "whole");
}, "a message typed meanwhile loses nothing that waits");

await room(async (r) => {
	r.say("Write the report.");
	r.tool();
	await silent(r);
	r.talk.cover(true);
	r.talk.hold(true);
	r.talk.hold(false);
	hears({ type: "turn", text: "" });
	r.talk.cover(false);
	r.answer("The report is ready.");
	await until(() => spoken.includes("The report is ready.") && r.state().status === "listening", "the answer is spoken after the settings");
	r.talk.hold(true);
	r.talk.mute(true);
	told = [];
	r.talk.hold(false);
	assert(told.some((frame) => frame.includes('"on":false')), "letting go of the key counts while muted");
}, "the talk key under the settings or before Mute holds nothing for ever");

await room(async (r) => {
	r.say("Did you move the lunch?");
	r.answer("It is on Thursday now, and everyone was told.");
	await until(() => r.state().status === "speaking", "the answer is read");
	hears({ type: "speech" });
	r.talk.mute(true);
	assert(told.slice(-2).every((frame) => frame.includes('"hold"')), "the listener hears their words to the end");
	hears({ type: "turn", text: "Move it back to Friday, please." });
	await until(() => r.sent.length === 2 && r.sent[1].endsWith("Move it back to Friday, please."), "said over the answer, then Mute");
	r.answer("It is on Friday.");
	hears({ type: "speech" });
	hears({ type: "turn", text: "Somebody else's words." });
	await new Promise((resolve) => setTimeout(resolve, 200));
	assert(r.sent.length === 2 && r.state().muted, "nothing after it");
}, "a sentence said over the answer right before Mute is sent");

await room(async (r) => {
	r.say("How far is the hotel?");
	hears({ type: "speech" });
	r.answer("Ten minutes.");
	await pause(80);
	assert(r.state().status !== "speaking", "it doesn't start over the person");
	hears({ type: "partial", text: "from the station" });
	hears({ type: "turn", text: "From the station." });
	assert(r.sent[1] === "How far is the hotel from the station?" && r.completed[1] === "How far is the hotel?", "the halves become one message");
}, "the answer to half a question doesn't begin while the rest is said");

await room(async (r) => {
	tells = false;
	clipMs = 150;
	r.say("Write the report.");
	r.tool();
	await until(() => r.state().status === "speaking", "it says what it does");
	r.say("And a table for Anna.");
	told = [];
	hears({ type: "speech" });
	await pause(1800);
	assert(r.state().next === "And a table for Anna." && !told.some((frame) => frame.includes("drop")), "the words wait, and the next ones are still listened to");
	hears({ type: "partial", text: "And please a list" });
	hears({ type: "turn", text: "And please a list." });
	await until(() => r.state().next.endsWith("And please a list."), "both are kept");
}, "a turn that is looked at again drops nothing said after it");

await room(async (r) => {
	r.say("Compare the hotels.");
	r.tool();
	await silent(r);
	clipMs = 300;
	const { ask } = r.question("first");
	await until(() => r.state().caption.includes("first dot example"), "it is said");
	r.talk.asking(null);
	assert(r.state().status !== "speaking" && ask.id === "first", "answered on the screen, it isn't said to the end");
}, "a question answered on the screen is said no further");

const wentOn = () => told.filter((frame) => frame.includes("wentOn")).length;

await room(async (r) => {
	r.say("How far is the hotel?", undefined, 300);
	assert(r.sent.length === 1 && r.state().mayGoOn && r.state().status === "thinking", "the room thinks already, and it still listens");
	r.answer("Ten minutes.");
	await pause(120);
	assert(r.state().status === "thinking" && r.state().mayGoOn, "an answer that is ready waits");
	hears({ type: "speech" });
	await pause(300);
	assert(r.state().status !== "speaking" && r.state().mayGoOn, "and goes on waiting while they speak");
	hears({ type: "partial", text: "from the station" });
	assert(r.state().caption === "How far is the hotel? from the station", `both halves are in view: ${r.state().caption}`);
	hears({ type: "turn", text: "From the station.", rest: 200 });
	r.say("And from the lake?", undefined, 200);
	r.say("I will walk.", undefined, 100);
	assert((r.sent.length as number) === 4 && r.sent[3] === "How far is the hotel from the station and from the lake? I will walk." && r.completed[3] === r.sent[2] && r.completed[2] === r.sent[1] && r.completed[1] === r.sent[0], `each time it is one message: ${JSON.stringify(r.completed)}`);
	assert(wentOn() === 3, "and the listener learns to wait longer");
	r.answer("Half an hour.");
	await until(() => r.state().status === "speaking", "it is answered");
	assert(spoken.at(-1) === "Half an hour." && !r.state().mayGoOn, "once, for all of it");
}, "whoever pauses, more than once too, has said one message");

await room(async (r) => {
	r.say("A man called", undefined, 200);
	r.answer("Yes?");
	r.say("Aristarchus.", undefined, 200);
	assert(r.sent[1] === "A man called Aristarchus." && r.state().status !== "speaking", "one word in a pause goes on with the sentence");
	r.answer("Yes?");
	r.say("Um.");
	await pause(400);
	assert(r.sent.length === 2 && r.state().status !== "speaking", "and an um asks for more time");
	await until(() => r.state().status === "speaking", "which ends");
}, "a word or a hum in a pause is no reason to begin");

await room(async (r) => {
	r.say("How far is the hotel?", undefined, 200);
	r.answer("Ten minutes.");
	hears({ type: "speech" });
	hears({ type: "turn", text: "" });
	assert(r.state().status === "thinking" && r.state().mayGoOn, "a noise changes nothing");
	await until(() => r.state().status === "speaking", "the voice begins when the pause is over");
	assert(r.sent.length === 1 && wentOn() === 0, "one message");
}, "a noise in the pause doesn't hold the answer up");

await room(async (r) => {
	for (let i = 0; i < 30; i++) loudness(20);
	r.say("How far is the hotel?");
	r.talk.onTurnText("Ten minutes. ");
	loudness(5000);
	await pause(120);
	assert(r.state().status !== "speaking", "a sound just now may be a voice");
	hears({ type: "speech" });
	await pause(500);
	assert(r.state().status !== "speaking", "and it was one");
	hears({ type: "turn", text: "From the station." });
	assert(r.sent[1] === "How far is the hotel from the station?", "one message");
	r.talk.onTurnText("Half an hour. ");
	await until(() => r.state().status === "speaking", "a sound that is none doesn't hold it up for long");
}, "the voice doesn't begin in the very moment someone goes on");

await room(async (r) => {
	r.say("How far is the hotel?", undefined, 5000);
	r.answer("Ten minutes.");
	await pause(30);
	assert(r.state().mayGoOn, "it waits");
	r.talk.sayDone();
	await until(() => r.state().status === "speaking", "said to be done, it speaks at once");
}, "Send now ends the wait");

await room(async (r) => {
	clipMs = 2000;
	r.say("How far is the hotel?");
	r.talk.onTurnText("Ten minutes on foot. ");
	await until(() => r.state().status === "speaking", "it begins to answer");
	r.say("From the station.");
	assert(r.stops() === 1 && r.sent[1] === "How far is the hotel from the station?" && r.completed[1] === r.sent[0], "hardly heard, the answer is taken back");
	r.talk.onTurnText("Half an hour on foot. ");
	await until(() => r.state().status === "speaking", "it begins again");
	ahead += 1500;
	r.say("And from the lake?");
	assert(r.sent[2] === "And from the lake?" && r.completed[2] === undefined, "after more of it, what they say is a new message");
}, "an answer that had only just begun was in the way of a pause");

await room(async (r) => {
	clipMs = 800;
	r.say("Book the hotel.");
	r.answer("In which city?");
	await until(() => r.state().status === "speaking", "it asks");
	await pause(20);
	r.say("In Lisbon.");
	assert(r.sent[1] === "In Lisbon." && r.completed[1] === undefined, "an answer of its own");
}, "a short question of the room is answered, not gone on with");

await room(async (r) => {
	r.say("How far is the hotel?");
	ahead += 9000;
	r.say("I will walk.");
	assert(r.sent[1] === "I will walk." && r.completed[1] === undefined && r.stops() === 1, "a new message, and the newest is answered");
	ahead += 3000;
	r.say("Slowly.");
	assert(r.sent[2] === "I will walk. Slowly." && r.completed[2] === "I will walk.", "a pause is still a pause");
}, "words after a long silence are a message of their own");

await room(async (r) => {
	r.say("What is the weather in the town?");
	r.tool("web_search");
	r.say("Of Lisbon.");
	assert(r.stops() === 1 && r.sent[1] === "What is the weather in the town of Lisbon?" && r.completed[1] === r.sent[0], "a look-up begins again for the whole question");
	r.tool("browser");
	r.say("On Friday.");
	assert(r.stops() === 1 && r.sent.length === 2 && r.state().next === "On Friday.", "a job doesn't");
}, "a step that only looks something up is no work that would be lost");

await room(async (r) => {
	r.say("Write the report.");
	r.tool();
	await silent(r);
	hears({ type: "speech" });
	r.answer("The report is ready. It has ten pages. All of them are good.");
	hears({ type: "partial", text: "Who is coming" });
	hears({ type: "turn", text: "Who is coming on Friday?" });
	assert(r.sent[1] === "Who is coming on Friday?" && r.completed[1] === undefined && r.state().next === "" && r.stops() === 0, "it goes at once");
	r.answer("Anna is.");
	await until(() => spoken.includes("Anna is."), "it is answered");
	assert(!r.aloud.some((line) => line.startsWith("The report")), "without the old answer before it");
}, "a question asked just as a job's answer arrives comes before it");

for (const [words, read] of [["Who is coming on Friday?", false], ["And a table.", true]] as const) await room(async (r) => {
	r.say("Write the report.");
	r.tool();
	await silent(r);
	r.say(words);
	assert(r.stops() === 0 && r.state().next === words, "the job goes on");
	r.tool("browser");
	r.talk.onTurnText("The report is ready. It has ten pages. ");
	await pause(600);
	r.talk.onTurnEnd();
	await until(() => r.sent.length === 2, "then what waited goes");
	assert(r.aloud.includes("The report is ready.") === read, read ? "its answer is read first" : "its answer isn't read over the question");
}, `said while a job runs: ${words}`);

await room(async (r) => {
	r.say("Write the report.");
	r.tool();
	await silent(r);
	clipMs = 2000;
	r.talk.onTurnText("The report is ready. It has ten pages. ");
	await until(() => r.state().caption === "The report is ready.", "it is read");
	r.say("Who is coming on Friday?");
	assert(r.stops() === 0 && r.state().caption !== "The report is ready.", "the reading ends at once");
	r.talk.onTurnText("All of them are good. ");
	r.talk.onTurnEnd();
	ahead += 5000;
	clipMs = 40;
	await until(() => r.sent.length === 2, "the question goes when it is written");
	assert(!r.aloud.includes("All of them are good."), "and nothing more of it is read");
}, "a question over a job's answer ends the reading, not the writing");

for (const [words, goes] of [["Hello?", false], ["Hey.", false], ["Hallo?", false], ["Excuse me.", false], ["Why?", true], ["Warum?", true]] as const) await room(async (r) => {
	clipMs = 2000;
	r.say("Tell me everything.");
	r.answer("It is a long story. It began in May.");
	await until(() => r.state().status === "speaking", "it reads");
	await pause(20);
	ahead += 2000;
	r.say(words);
	await pause(20);
	if (goes) assert(r.sent[1] === words, "it is a question to the room");
	else assert(r.sent.length === 1 && r.state().status === "listening", `it listens, got ${r.state().status}`);
}, `one word stops the voice: ${words}`);

for (const words of ["Mhm.", "Okay.", "Long story.", "Berlin."]) await room(async (r) => {
	clipMs = 2000;
	r.say("Tell me everything.");
	r.answer("It is a long story. It began in May.");
	await until(() => r.state().status === "speaking", "it reads");
	await pause(20);
	ahead += 2000;
	r.say(words);
	await pause(20);
	assert(r.sent.length === 1 && r.state().status === "speaking", "it reads on");
}, `a nod, its echo or one odd word doesn't: ${words}`);
await room(async (r) => {
	r.say("How far is the hotel?");
	clipMs = 600;
	r.answer("Ten minutes on foot. The train takes three.");
	await until(() => r.state().status === "speaking", "it answers");
	someone(false);
	hears({ type: "speech" });
	hears({ type: "partial", text: "Benedict offered" });
	hears({ type: "turn", text: "Benedict offered none." });
	hears({ type: "speech" });
	hears({ type: "partial", text: "No tea" });
	await pause(20);
	assert(r.state().status === "speaking" && r.sent.length === 1, "what the room makes of its own voice stops nothing");
	// Past the first moment, in which words still belong to the question.
	ahead += 2000;
	someone(true);
	await pause(5);
	hears({ type: "speech" });
	hears({ type: "partial", text: "And by car" });
	assert(r.state().status === "hearing", "a person does, at once");
	hears({ type: "turn", text: "And by car?" });
	await until(() => r.sent.length === 2, "and is answered");
	assert(r.sent[1] === "And by car?", "in their own words only");
}, "its own voice, misheard, doesn't interrupt it");

await room(async (r) => {
	r.say("How far is the hotel?");
	clipMs = 200;
	r.answer("Ten minutes on foot. The train takes three.");
	await until(() => r.state().status === "speaking", "it answers");
	someone(false);
	hears({ type: "speech" });
	hears({ type: "partial", text: "minutes" });
	someone(true);
	await until(() => spoken.includes("The train takes three.") && r.state().status === "listening", "it speaks to the end");
}, "a sound dropped as its own leaves nobody to wait for");

// ── Long jobs ──

const heard = (line: string) => until(() => spoken.includes(line), `it says "${line}", not ${JSON.stringify(spoken)}`);
/** The question was said, and long enough ago to be answered. */
const askedLongAgo = async (r: Room) => { await until(() => r.state().status === "asking", "it waits for an answer"); await pause(1300); };
const LUNCH = { state: "needs_you" as const, question: { text: "Must lunch be served at the venue?", options: ["Yes, at the venue", "No, nearby is fine"], askedAt: 1 } };
const PAGE = { state: "needs_you" as const, card: { id: "page", title: "Open a page on casadorio.example?" }, wants: { wants: "open" as const, sites: ["casadorio.example"] } };
const PAGE_ASKED = "The report would like to open casadorio dot example. Allow it on the screen, or tell me not to.";

await room(async (r) => {
	r.jobs({});
	clipMs = 3000;
	r.jobs(PAGE);
	await until(() => r.state().caption === PAGE_ASKED, "it asks");
	clipMs = 40;
	r.say("No, I meant the hotel in Porto.");
	await until(() => r.sent.length === 1, "words from before the question was heard are for the room");
	assert(r.did.length === 0, "and refuse nothing");
	r.answer("Porto it is.");
	await until(() => spoken.filter((line) => line === PAGE_ASKED).length === 2, "it asks again");
	await askedLongAgo(r);
	assert(r.state().takesNo && r.state().caption === "", "the panel waits for an OK or a no");
	r.say("Yes, go ahead, that is okay.");
	await heard("A yes only counts on the screen, because a voice could be anyone's. I'll wait.");
	await silent(r);
	r.say("Allow this time.");
	await heard("The yes has to be on the screen. I'll wait.");
	await silent(r);
	assert(r.did.length === 0 && r.sent.length === 1 && r.state().next === "" && r.state().status === "asking", "a yes allows nothing and goes nowhere");
	r.say("Now to open them.");
	await until(() => r.did.length === 1, "a no is taken, however it was written down");
	assert(r.did[0] === "report page no", "as the card's own no");
	await heard("Okay, I won't.");
	assert(r.state().status !== "asking", "and nothing waits any more");
}, "a job's permission: asked aloud, a no is taken, a yes isn't");

for (const [when, words, no] of [["speaks", "No, don't open it.", true], ["speaks", "No.", true], ["is done", "No, don't open it.", true], ["is done", "No.", true], ["has asked something itself", "No.", false], ["has asked something itself", "No, don't open it.", true], ["speaks", "No, I meant the hotel in Porto.", false]] as const) await room(async (r) => {
	r.say("What can we do in the evening?");
	clipMs = when === "speaks" ? 600 : 40;
	r.answer(when === "has asked something itself" ? "There is a boat trip. Shall I look one up?" : "There is a boat trip. There is a concert too.");
	await until(() => r.state().status === "speaking", "it answers");
	r.jobs(PAGE);
	if (when !== "speaks") await until(() => r.state().status !== "speaking", "to the end");
	r.say(words);
	if (!no) { await until(() => r.sent.length === 2, "it is for the room"); assert(r.did.length === 0, "and refuses nothing"); return; }
	await until(() => r.did.length === 1, "it counts");
	assert(r.did[0] === "report page no" && r.sent.length === 1, "as the card's no, and goes nowhere else");
}, `a permission is on the screen while the room ${when}: ${words}`);

await room(async (r) => {
	r.say("What can we do in the evening?");
	r.answer("There is a boat trip.");
	await until(() => r.state().status === "speaking", "it answers");
	r.jobs({ state: "done", endedAt: Date.now() + 1000 });
	await until(() => r.state().status !== "speaking", "to the end");
	const ended = performance.now();
	await heard("The report is ready. It's in the chat.");
	assert(performance.now() - ended < 700, `at the end of the answer, not ${Math.round(performance.now() - ended)} ms later`);
}, "a job that ended meanwhile is told at the end of the answer");

for (const words of ["Give me more time.", "Can you give me a bit more time, please?", "Don't interrupt me.", "Lass mich ausreden.", "Gib mir bitte mehr Zeit."]) await room(async (r) => {
	r.say(words);
	await until(() => !!r.state().moreTime, "it takes more time");
	assert(told.some((frame) => frame.includes('"moreTime"') && frame.includes("true")) && r.sent.length === 0, "the listener knows, and the room gets nothing");
	await until(() => spoken.length === 1, "and it says so");
}, `asks for longer pauses: ${words}`);

for (const words of ["Give me more time for the speech.", "I need a time for lunch."]) await room(async (r) => {
	r.say(words);
	await until(() => r.sent.length === 1, "it is for the room");
	assert(!r.state().moreTime, "and changes nothing");
}, `is about something else: ${words}`);

await room(async (r) => {
	r.talk.typed("Was soll ich heute Abend kochen?");
	r.answer("Reis.");
	await silent(r);
	r.talk.typed("And something with rice for tomorrow?");
	r.answer("Yes.");
	await silent(r);
	r.jobs({ state: "done", endedAt: Date.now() + 1000 });
	await heard("The report is ready. It's in the chat.");
}, "its own lines are in the language typed last");

await room(async (r) => {
	r.jobs({});
	r.jobs(LUNCH);
	await heard("Yes, at the venue; or: No, nearby is fine.");
	await askedLongAgo(r);
	assert(r.state().caption.endsWith("Must lunch be served at the venue?"), "the panel shows the question");
	r.say("How far is it?");
	await heard("The report is waiting for your answer.");
	await until(() => spoken.filter((line) => line.startsWith("The report asks:")).length === 2, "and the question again");
	await askedLongAgo(r);
	r.say("No, nearby is fine.");
	await heard("Okay: No, nearby is fine.");
	assert(r.did.length === 0, "it can be taken back for a moment");
	await pause(1500);
	await until(() => r.did.length === 1, "then the answer goes to the job");
	assert(r.did[0] === "report No, nearby is fine", "in the option's words, marked as spoken");
	assert(r.sent.length === 0, "and not to the room");
}, "a job's choice is answered with the words of an option");

for (const [words, takes] of [["The first one.", "report Yes, at the venue"], ["Only for the vegetarians.", "report Only for the vegetarians."]] as const) await room(async (r) => {
	r.jobs(LUNCH);
	await askedLongAgo(r);
	r.say(words);
	await pause(1500);
	await until(() => r.did.length === 1, "it is taken");
	assert(r.did[0] === takes, `as ${r.did[0]}`);
	assert(r.answered[0] === LUNCH.question.askedAt, "for the question it was given to, and no later one");
}, `a question that waited before the conversation began, answered: ${words}`);

for (const words of ["Remind me to call the dentist.", "Actually, tell me about gifts for my mother."]) await room(async (r) => {
	r.jobs(LUNCH);
	await askedLongAgo(r);
	r.say(words);
	await until(() => r.sent.length === 1, "it goes to the room");
	assert(r.sent[0].startsWith(words) && r.did.length === 0, "and not to the job");
}, `said after a job's question, but not to it: ${words}`);

for (const when of ["before it was read out", "after a question to the room"] as const) for (const [words, takes] of [["Yes, lunch must be served there.", true], ["Lunch in Porto is cheap.", false], ["Yes, and book the boat.", false]] as const) await room(async (r) => {
	r.jobs(LUNCH);
	if (when === "after a question to the room") {
		await askedLongAgo(r);
		r.say("What does Quinta Verde cost?");
		r.answer("120 euros a head.");
		await until(() => spoken.includes("120 euros a head."), "it answers");
		await until(() => r.state().status !== "speaking", "to the end");
	}
	const sent = r.sent.length;
	r.say(words);
	if (takes) await pause(1500);
	await until(() => r.did.length === 1 || r.sent.length === sent + 1, "it goes somewhere");
	assert((r.did.length === 1) === takes && (!takes || r.sent.length === sent), `got ${r.did} ${r.sent}`);
}, `a job's question ${when}: ${words}`);

// Heard as other words that sound the same, or as something else altogether: it is asked about, and the job doesn't wait on in silence.
for (const [words, reply, takes] of [["Yes, on sight, please.", "", "report Yes, on site"], ["Yes, on the scythe, please.", "Yes.", "report Yes, on the scythe, please."], ["Yes, on the scythe, please.", "No, that was for you.", null]] as const) await room(async (r) => {
	r.jobs({ ...LUNCH, question: { text: "Must lunch be served on site?", options: ["Yes, on site", "No, nearby is fine"], askedAt: 1 } });
	await askedLongAgo(r);
	r.say("What does Quinta Verde cost?");
	r.answer("120 euros a head.");
	await until(() => spoken.includes("120 euros a head."), "it answers");
	await until(() => r.state().status !== "speaking", "to the end");
	r.say(words);
	if (reply) {
		await heard("Is that for the report?");
		assert(r.did.length === 0 && r.sent.length === 1, "it goes nowhere yet");
		await silent(r);
		r.say(reply);
	}
	if (takes) await pause(1500);
	await until(() => r.did.length === 1 || r.sent.length === 2, "it gets where it belongs");
	assert(takes ? r.did[0] === takes && r.sent.length === 1 : r.sent[1] === words && r.did.length === 0, `got ${r.did} ${r.sent}`);
}, `an answer to a job, misheard: ${words} ${reply}`);

// The options the voice reads out hold the same first words as the answer said over them.
await room(async (r) => {
	clipMs = 1500;
	r.jobs(LUNCH);
	await until(() => r.aloud.includes("Yes, at the venue; or: No, nearby is fine."), "it reads the options out");
	told = [];
	hears({ type: "speech" });
	hears({ type: "partial", text: "Yes lunch" });
	assert(!told.some((frame) => frame.includes('"drop"')), "the listener keeps the first words");
	clipMs = 40;
	hears({ type: "partial", text: "Yes lunch must be served there" });
	hears({ type: "turn", text: "Yes, lunch must be served there." });
	await pause(1500);
	await until(() => r.did.length === 1, "the job gets it");
	assert(r.did[0] === "report Yes, lunch must be served there." && r.sent.length === 0, `whole, got ${r.did} ${r.sent}`);
	told = [];
}, "an answer said while the options are still read out keeps its first words");

// A question over an answer may begin with a word the voice has just used itself.
await room(async (r) => {
	r.say("What is still open?");
	await until(() => r.sent.length === 1, "it is sent");
	clipMs = 1500;
	r.answer("The caterer needs the number of guests, and nobody has booked the music yet.");
	await until(() => r.aloud.length > 0, "the voice says it");
	await pause(200);
	// Long enough into it that they aren't just going on with their question.
	ahead += 5000;
	told = [];
	hears({ type: "speech" });
	hears({ type: "partial", text: "And" });
	assert(!told.some((frame) => frame.includes('"drop"')), "the listener keeps the first word");
	clipMs = 40;
	hears({ type: "partial", text: "And who could book the music" });
	hears({ type: "turn", text: "And who could book the music for us?" });
	await until(() => r.sent.length === 2, "it goes to the room");
	assert(r.sent[1] === "And who could book the music for us?", `whole, got ${r.sent[1]}`);
	told = [];
}, "a question over an answer keeps a first word that the answer holds too");

for (const words of ["Hold on.", "Hold on a second, someone is at the door.", "Give me a second please."]) await room(async (r) => {
	r.say(words);
	await until(() => !!r.state().held, "it says that it waits");
	assert(r.sent.length === 0 && r.state().status === "listening", "and nothing goes to the room");
	r.say("How far is it?");
	await until(() => r.sent.length === 1, "the next words do");
	assert(!r.state().held, "and it waits no more");
}, `somebody is at the door: ${words}`);

for (const [reply, takes] of [["Yes.", "report Yes, lunch must be served there."], ["Yes, lunch should be there.", "report Yes, lunch should be there."], ["No, that was for you.", null]] as const) await room(async (r) => {
	r.jobs(LUNCH);
	await askedLongAgo(r);
	r.say("What does Quinta Verde cost?");
	r.answer("120 euros a head. Shall I ask them?");
	await until(() => spoken.includes("Shall I ask them?"), "the room asks something too");
	await until(() => r.state().status !== "speaking", "to the end");
	r.say("Yes, lunch must be served there.");
	await heard("Is that for the report?");
	assert(r.did.length === 0 && r.sent.length === 1, "it goes nowhere yet");
	await silent(r);
	r.say(reply);
	if (takes) await pause(1500);
	await until(() => r.did.length === 1 || r.sent.length === 2, "it gets where it belongs");
	assert(takes ? r.did[0] === takes && r.sent.length === 1 : r.sent[1] === "Yes, lunch must be served there." && r.did.length === 0, `got ${r.did} ${r.sent}`);
}, `an answer to the job after the room's own question is asked about: ${reply}`);

await room(async (r) => {
	r.jobs(LUNCH);
	await askedLongAgo(r);
	r.say("Write the invitation.");
	r.tool();
	clipMs = 400;
	r.talk.onTurnText("I have the first half of it now. ");
	await until(() => r.state().caption === "I have the first half of it now.", "the room talks");
	r.say("Yes, lunch must be served there.");
	r.answer("");
	clipMs = 40;
	await pause(1500);
	await until(() => r.did.length === 1, "the job gets it");
	assert(r.sent.length === 1 && r.stops() === 0, "the room's own work goes on");
}, "an answer to the job, said over the room");

for (const [words, more, ends] of [["Okay, that's all, bye", "", true], ["See you", "See you at the venue on Friday", false], ["By", "", false]] as const) await room(async (r) => {
	hears({ type: "speech" });
	hears({ type: "partial", text: words });
	if (more) { await pause(500); hears({ type: "partial", text: more }); }
	await until(() => r.over() !== undefined, "").catch(() => {});
	assert((r.over() !== undefined) === ends, `over: ${r.over()}`);
}, `a goodbye needs no long pause: ${more || words}`);

for (const words of ["Hold on a second, please.", "Moment mal."]) await room(async (r) => {
	r.say(words);
	await pause(60);
	assert(r.sent.length === 0 && r.state().status === "listening", "it waits without a word");
	r.say("What does Quinta Verde cost?");
	await until(() => r.sent.length === 1, "and hears what comes next");
	assert(r.sent[0] === "What does Quinta Verde cost?", `alone: ${r.sent[0]}`);
}, `said while nothing goes on: ${words}`);

await room(async (r) => {
	r.jobs(PAGE);
	r.say("Yes, open it.");
	await until(() => spoken.some((line) => /on the screen/.test(line) && line !== PAGE_ASKED), "it says where a yes counts");
	assert(r.did.length === 0 && r.sent.length === 0, "and nothing is opened or asked of the room");
}, "a yes to a permission before it was read out");

for (const [reply, job] of [["Yes.", true], ["No.", false], ["No, that was for you.", false]] as const) await room(async (r) => {
	r.jobs(LUNCH);
	await askedLongAgo(r);
	r.say("My sister is coming on Friday.");
	await heard("Is that your answer to: Must lunch be served at the venue?");
	assert(r.did.length === 0 && r.sent.length === 0, "nothing is done with it yet");
	await silent(r);
	r.say(reply);
	if (job) await pause(1500);
	await until(() => (job ? r.did : r.sent).length === 1, "it gets where it belongs");
	assert(job ? r.did[0] === "report My sister is coming on Friday." && r.sent.length === 0 : r.sent[0] === "My sister is coming on Friday." && r.did.length === 0, `got ${r.did} ${r.sent}`);
}, `words that may be an answer are asked about: ${reply}`);

for (const reply of ["Take it back.", "No, you misheard me.", "Du hast mich falsch verstanden."]) await room(async (r) => {
	r.jobs(LUNCH);
	await askedLongAgo(r);
	r.say("My sister is coming on Friday.");
	await heard("Is that your answer to: Must lunch be served at the venue?");
	await silent(r);
	r.say(reply);
	await until(() => spoken.some((line) => /^Okay, (?:I haven't passed it on|ich habe es nicht weitergegeben)/.test(line)), "it asks what was meant");
	await pause(600);
	assert(r.did.length === 0 && r.sent.length === 0, `nobody gets the misheard words, got ${r.did} ${r.sent}`);
	await askedLongAgo(r);
	r.say("The first one.");
	await pause(1500);
	await until(() => r.did[0] === "report Yes, at the venue", "and the job gets the next answer");
}, `words that were misheard go nowhere: ${reply}`);

for (const [words, reply, right] of [
	["My sister is coming on Friday.", "You misheard me. I said the second one.", "No, nearby is fine"], ["My sister is coming on Friday.", "Du hast mich falsch verstanden. Ich habe nur mittags gesagt.", "nur mittags."],
	["Only for the vegetarians.", "You misheard me. I said only for the librarians.", "only for the librarians."],
] as const) await room(async (r) => {
	r.jobs(LUNCH);
	await askedLongAgo(r);
	r.say(words);
	await heard(words.startsWith("My") ? "Is that your answer to: Must lunch be served at the venue?" : `Okay: ${words}`);
	await silent(r);
	r.say(reply);
	await heard(`Okay: ${right.replace(/\.$/, "")}.`);
	await pause(1500);
	await until(() => r.did.length === 1, "the job gets an answer");
	assert(r.did[0] === `report ${right}` && r.sent.length === 0, `it gets the right words alone, got ${r.did} ${r.sent}`);
}, `heard wrong, and said again in the same breath: ${reply}`);

for (const [words, as, reply, room_] of [["Only for the vegetarians.", "Only for the vegetarians.", "Take it back.", false], ["The second one.", "No, nearby is fine.", "Take it back.", false], ["Only for the vegetarians.", "Only for the vegetarians.", "No, that was for you.", true]] as const) await room(async (r) => {
	r.jobs(LUNCH);
	await askedLongAgo(r);
	r.say(words);
	await heard(`Okay: ${as}`);
	await silent(r);
	r.say(reply);
	if (room_) await until(() => r.sent[0] === "Only for the vegetarians.", "the room gets it");
	else await heard("Okay, I haven't passed it on. What shall I tell it?");
	await pause(3300);
	assert(r.did.length === 0, "the job never got it");
	if (!room_) {
		await askedLongAgo(r);
		r.say("The first one.");
		await pause(1500);
		await until(() => r.did[0] === "report Yes, at the venue", "and gets the next answer");
	}
}, `an answer is taken back: ${words} ${reply}`);

await room(async (r) => {
	r.jobs(LUNCH);
	await askedLongAgo(r);
	r.say("My sister is coming on Friday.");
	await until(() => spoken.some((line) => line.startsWith("Is that your answer to")), "it asks");
	r.talk.end();
	assert(r.kept.join() === "My sister is coming on Friday.", "hung up before that was clear, the words are in the box");
}, "words nobody has decided about aren't lost with the call");

await room(async (r) => {
	r.jobs({ ...LUNCH, question: { text: "Which weekend?", options: ["12 to 14 March", "19 to 21 March"], askedAt: 2 } });
	await askedLongAgo(r);
	r.say("In March.");
	await heard("That could be more than one of them. Which one?");
	await silent(r);
	r.say("What does Quinta Verde cost?");
	await until(() => r.sent.length === 1, "a question is for the room");
	r.answer("120 euros a head. Shall I ask them?");
	await until(() => r.state().status === "asking", "then the job waits on");
	r.say("No.");
	await until(() => r.sent.length === 2, "a bare no answers what the room said last");
	r.answer("Okay.");
	await silent(r);
	r.fails.job = true;
	r.say("The 19th to the 21st of March.");
	await heard("Okay: 19 to 21 March.");
	await pause(1500);
	await until(() => r.did.length === 1, "an option's own words still answer the job");
	await heard("That didn't go through. Please answer it on the screen.");
}, "an answer that fits two options, a question in between, and one that didn't go through");

await room(async (r) => {
	r.jobs({ state: "needs_you", question: { text: "Shall I send the invitation to all 24 guests?", options: ["Yes, send it", "No, wait"], askedAt: 3 } });
	await heard("Please answer it on the screen.");
	await askedLongAgo(r);
	r.say("Yes, send it.");
	await pause(50);
	assert(r.did.length === 0 && r.sent.length === 0, "what can't be taken back is not set going by a voice");
	await silent(r);
	r.say("No, wait.");
	await until(() => r.did.length === 1, "but refused by one");
	assert(r.did[0] === "report No, wait" && r.answered[0] === 3, "in the option's words, for this question");
}, "a permission put as a question keeps its yes on the screen");

await room(async (r) => {
	r.jobs({}, { id: "old", name: "Budget list", state: "done", endedAt: Date.now() - 60_000 });
	r.say("What does Quinta Verde cost?");
	r.jobs({ state: "done", endedAt: Date.now() + 1 });
	r.answer("120 euros a head.");
	await heard("The report is ready. It's in the chat.");
	await heard("Shall I tell you the short version?");
	assert(spoken.indexOf("120 euros a head.") < spoken.indexOf("The report is ready. It's in the chat."), "not before the room has answered");
	await silent(r);
	r.say("Yes, please.");
	await until(() => r.sent.length === 2, "a yes asks the room for it");
	assert(r.sent[1] === "Tell me the short version of “Venue report”.", "in a message of its own");
	r.jobs({ state: "done", endedAt: Date.now() });
	r.answer("Casa do Rio is the best.");
	await silent(r);
	await pause(1200);
	assert(spoken.filter((line) => line.startsWith("The report is ready")).length <= 2 && !spoken.some((line) => line.includes("list")), "one from before the conversation isn't told");
}, "a finished job says so and offers the short version");

await room(async (r) => {
	r.jobs({});
	r.jobs({ state: "failed", problem: "The account has no credit left.", endedAt: Date.now() + 1 });
	await heard("The report couldn't go on. The account has no credit left.");
	r.jobs({ state: "failed", problem: "The account has no credit left.", endedAt: 1 });
	await silent(r);
	r.jobs({ steps: [{ text: "Find venues", state: "done" }, { text: "Read their offers", state: "now" }] });
	r.say("How far is it?");
	await heard("The report is at step 2 of 2: Read their offers.");
	assert(r.sent.length === 0, "without asking the room");
	await silent(r);
	r.say("How far is the hotel?");
	await until(() => r.sent.length === 1, "anything else is for the room");
}, "a job that failed says why, and one that works says how far it is");

// ── A goodbye ──

await room(async (r) => {
	r.jobs({});
	r.say("Thank you, goodbye.");
	await until(() => r.over() !== undefined, "it ends");
	assert(spoken.at(-1) === "The report goes on. Bye." && r.sent.length === 0 && r.kept.length === 0 && r.over() === null, "with a word, and nothing sent");
}, "a goodbye ends the conversation, and the job goes on");

await room(async (r) => {
	r.say("Write the report.");
	r.tool();
	await silent(r);
	r.say("That's all for today.");
	await until(() => r.over() === null, "it ends");
	assert(spoken.at(-1) === "I'll finish this in the chat. Bye." && r.stops() === 0, "the work isn't stopped by it");
}, "a goodbye while the room works leaves it to its work");

// What repeats the question's last word may be the voice itself, however sure the microphone is that somebody speaks.
for (const [asked, words, ms, goes] of [
	["Soll ich es auf heute oder auf morgen legen?", "Morgen.", 300, true], ["Tu préfères le train ou l'avion ?", "Le train.", 300, true], ["Do you want the blue one or the red one?", "The blue.", 300, true],
	["Soll ich es auf heute oder auf morgen legen?", "Morgen.", 50, false], ["Soll ich es auf heute oder auf morgen legen?", "Morgen legen.", 300, false], ["Do you want the blue one or the red one?", "The red one.", 300, false], ["It is today and not tomorrow, I think.", "Not tomorrow.", 300, false],
] as const) await room(async (r) => {
	r.say("Move the meeting, please.");
	r.answer(asked);
	await silent(r);
	ahead += ms;
	r.say(words);
	await pause(60);
	assert((r.sent[1] === words) === goes, goes ? "the room gets it" : "it may be the voice itself");
}, `${ms} ms after "${asked}": ${words}`);

for (const [asked, words, ends] of [
	["Mache ich. Bis wann brauchst du ihn?", "Bis morgen.", false], ["¿Hasta cuándo te quedas?", "Hasta mañana.", false], ["Je la reporte à quand ?", "À demain.", false], ["By when do you need it? Then I can plan it.", "By then.", false],
	["What should I tell Anna?", "See you tomorrow.", false], ["What should it say?", "Have a nice day.", false], ["Was soll ich ihr schreiben?", "Tschüss, bis bald.", false], ["Bis wann brauchst du ihn?", "Tschüss, bis morgen.", true],
	["When shall we do the rest?", "That's all for today.", true], ["What should I tell Anna?", "Hang up the call.", true], ["Was soll ich als Nächstes tun?", "Das war's, danke.", true], ["Anything else?", "See you tomorrow.", true], ["The table is booked.", "Bis morgen.", true],
] as const) await room(async (r) => {
	r.say("Move the meeting, please.");
	r.answer(asked);
	await silent(r);
	ahead += 1000;
	r.say(words);
	await (ends ? until(() => r.over() === null, "it ends") : until(() => r.sent.length === 2, "the room gets it"));
	await pause(ends ? 0 : 1000);
	assert(ends || (r.over() === undefined && r.sent[1] === words), "and the call goes on");
}, `${ends ? "ends the call" : "is an answer"}: ${asked} ${words}`);

for (const [when, words] of [["it listens", "Net hang up the call."], ["it speaks", "Hang up the call."], ["it said that it can't", "Can you hang up the call?"]] as const) await room(async (r) => {
	if (when !== "it listens") {
		r.say("What can we do in the evening?");
		if (when === "it speaks") clipMs = 1500;
		r.answer(when === "it speaks" ? "There is a boat trip." : "I can't hang up the call myself. Please press the red button.");
		await until(() => r.state().status === "speaking", "it answers");
		if (when !== "it speaks") await silent(r);
	}
	const sent = r.sent.length;
	r.say(words);
	await until(() => spoken.at(-1) === "Bye.", "it says goodbye");
	assert(r.sent.length === sent, "and the room gets nothing");
}, `the call is ended by voice while ${when}: ${words}`);

// ── The connection ──

await room(async (r) => {
	r.fails.send = true;
	r.talk.connection(false);
	await heard("I've lost the connection. I'll keep what you say.");
	assert(r.state().offline === "keeps", "the panel shows it");
	await silent(r);
	r.say("Which venue is cheaper?");
	await pause(50);
	r.say("Hello, are you there?");
	r.fails.send = false;
	r.talk.connection(true);
	await until(() => r.sent.length === 1, "it goes once there is one");
	assert(r.sent[0] === "Which venue is cheaper? Hello, are you there?" && r.state().offline === undefined, "whole");
	await heard("I'm back.");
	assert(spoken.filter((line) => line.startsWith("I've lost")).length === 1, "each said once");
}, "a lost connection is told, and so is its return");

await room(async (r) => {
	r.say("Give me a plan for dinner.");
	sound = "no app";
	r.answer("First the onions. Then the rice. Then the fish.");
	await pause(4600);
	assert(r.over() === undefined, "one failure doesn't end it");
	sound = "comes";
	r.say("Go on.");
	await heard("Then the fish.");
	assert(spoken[0] === "First the onions." && r.sent.length === 1, "it is read when the voice is back");
}, "sentences that couldn't be said don't end the conversation");

await room(async (r) => {
	r.say("Tell me a story.");
	sound = "refused";
	r.answer("One. Two is here. Three is here. Four is here.");
	await until(() => r.over() !== undefined, "it ends");
	assert(r.over() === "The voice is gone.", `with the true reason: ${r.over()}`);
}, "a voice that refuses for good ends it with its reason");

await room(async (r) => {
	r.say("What is new?");
	r.fails.answer = true;
	r.talk.onTurnEnd();
	await heard("That didn't work. The reason is in the chat.");
	await silent(r);
	r.say("And now?");
	r.fails.answer = false;
	r.fails.shown = "";
	r.talk.onTurnEnd();
	await heard("I didn't get an answer. Please try again.");
	await silent(r);
	r.say("And after that?");
	const before = spoken.length;
	r.answer("All is well.");
	await heard("All is well.");
	await silent(r);
	assert(spoken.slice(before).join() === "All is well.", `one the chat only shows a moment later did not: ${spoken.slice(before)}`);
}, "an answer that failed is told");

await room(async (r) => {
	r.say("What is new?");
	r.talk.onTurnText("The first half is here. ");
	r.talk.connection(false);
	sound = "no app";
	r.fails.shown = "The first half is here. The second came later.";
	await pause(600);
	sound = "comes";
	r.talk.connection(true);
	r.talk.onTurnEnd();
	await heard("The second came later.");
}, "what the page missed of an answer is said too");

// ── What is announced, and what of an answer is said ──

await room(async (r) => {
	r.say("Compare the hotels.");
	r.tool("browser");
	await pause(200);
	r.question("first");
	await until(() => spoken.some((line) => line.includes("first dot example")), "the question is said");
	await pause(900);
	assert(spoken.length === 1, `and nothing was announced before it: ${JSON.stringify(spoken)}`);
}, "a step that turns out to be a question isn't announced as done");

await room(async (r) => {
	r.say("Compare the hotels.");
	r.tool("browser");
	await pause(200);
	r.talk.onToolEnds();
	await pause(900);
	assert(spoken.length === 0, "a step that is over isn't");
	r.tool("check_jobs");
	await pause(900);
	assert(spoken.length === 0, "nor is a word to a job");
	await until(() => spoken.length === 1, "but while the AI thinks about it, a word comes");
}, "a quick step isn't announced");

await room(async (r) => {
	r.say("How far is the hotel?");
	r.answer("About ten minutes on foot.");
	await heard("About ten minutes on foot.");
	const began = performance.now();
	await silent(r);
	someone(true, performance.now() - began);
	hears({ type: "speech" });
	hears({ type: "turn", text: "From the train station?" });
	await until(() => r.sent.length === 2, "it goes to the room");
	assert(r.sent[1] === "How far is the hotel from the train station?" && r.completed[1] === "How far is the hotel?", `as one question: ${JSON.stringify(r.sent)}`);
}, "what they went on with as the answer began is found after it, and still one question");

await room(async (r) => {
	r.say("Compare the three venues in a table.");
	r.answer("Casa do Rio is the cheapest.\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\nIt has a terrace for sixty people as well.");
	await heard("The table is in the chat.");
	await silent(r);
	assert(!spoken.some((line) => line.includes("terrace")), "what stands below the beginning isn't read");
	r.say("Read it to me.");
	await heard("It has a terrace for sixty people as well.");
	assert(r.sent.length === 1, "until it is asked for");
	await silent(r);
	r.say("Read it to me.");
	await until(() => r.sent.length === 2, "with nothing left to read, it is for the room");
}, "the beginning of an answer is said, and the rest on a word");

for (const [reply, reads] of [["Yes, please.", true], ["Can you tell me the details actually?", true], ["No.", false]] as const) await room(async (r) => {
	const TABLE = "Casa do Rio is the cheapest.\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\nIt has a terrace for sixty people as well.";
	r.say("Compare the three venues in a table.");
	r.answer(TABLE);
	await heard("Do you want to hear it?");
	await silent(r);
	r.say(reply);
	if (reads) await heard("It has a terrace for sixty people as well.");
	else await silent(r);
	assert(r.sent.length === 1, "and the room isn't asked again");
	await silent(r);
	r.say("And now in francs.");
	r.answer(TABLE);
	await until(() => spoken.filter((line) => line === "The table is in the chat.").length === 2, "it says where the table is");
	await silent(r);
	assert(spoken.filter((line) => line === "Do you want to hear it?").length === 1, "and asks only once in a conversation");
}, `the rest of an answer is offered once: ${reply}`);

await room(async (r) => {
	r.say("Compare the hotels.");
	r.tool();
	r.question("first");
	await until(() => spoken.some((line) => line.includes("first dot example")), "it is asked");
	await silent(r);
	for (const words of ["Yes, go ahead, that is okay.", "Only the first one.", "Yes, the one we saw."]) { r.say(words); await silent(r); }
	assert(r.state().next === "", `an answer to the question is never kept for later: ${r.state().next}`);
	r.say("Yes, and book the hotel for Friday.");
	assert(r.state().next === "book the hotel for Friday.", "a wish behind a yes is");
}, "a yes in more words gets the honest answer");

if (rows === 0) { console.log(`No row is named like ${process.env.ROW}.`); process.exitCode = 1; }
console.log(process.exitCode ? "voice-talk-smoke: FAILED" : "voice-talk-smoke: OK");
process.exit(process.exitCode ?? 0);
