import { fetchJson } from "../api";
import { guessLanguage, SPOKEN_LANGUAGES, type SpokenLanguage } from "../../../web-server/src/voice-language";
import type { JobDo } from "../room-jobs";
import { AnswerAloud, asksToHear, asksToReadOn, WANT_IT } from "./answer-aloud";
import { FillerPlanner, type ToolCall } from "./filler";
import { answersGoodbye, goodbyeAloud, mayAnswer, saysGoodbye } from "./goodbye";
import type { TalkJob } from "./job-lines";
import { JobTalk } from "./job-talk";
import { Levels } from "./levels";
import { CONNECTION_LOST, DIDNT_WORK, HAS_ANSWER, LASTING_MS, LINK_BACK, LINK_LOST, NO_ANSWER, NOT_READY, VoiceTries } from "./link";
import { openMicrophone, unsettled, type Heard, type Microphone, type VoiceFailure } from "./microphone";
import { asksMoreTime, TAKES_MORE_TIME } from "./more-time";
import { withNames } from "./names";
import { playSound } from "./sounds";
import { SpeechQueue } from "./speech-queue";
import { AFTER_THIS, askAloud, asksHowItGoes, CHOOSE_ON_SCREEN, howItGoes, onlyChooses, onlyYes, plain, saysBoth, saysNo, saysStop, saysYesAnd, stillOn, TAKEN_AS_NO, yesIsOnScreen, type RoomAsk } from "./spoken-lines";
import type { Spoken } from "./spoken-text";

/**
 * A conversation: hands-free, from the button that starts it to the one that
 * ends it. The person talks; when they stop, the server knows from the pause
 * and the words that they are done (voice-listening.ts), and what they said
 * goes to the room as a message of theirs. The answer is spoken as it is
 * written. They can talk over it at any time: the voice steps back at the
 * first sound, and stops once there are words. A job the room has begun is
 * another matter: only "stop" and the Stop button end it, and what is said
 * meanwhile waits for its end.
 *
 * A pause can't be told from an end, so the words go early and the voice
 * begins late: who goes on before the answer was really heard had only paused,
 * and both halves become one message. What was said last always comes first:
 * no older answer is read over it. A question that sounds finished goes even
 * before its pause is over: the room begins on it unheard, and what is said
 * after all makes it begin again.
 *
 * This sits between the microphone, the room's normal send path and the
 * speech queue. The room above keeps filling with both sides as text; the
 * app's own lines (a "one moment", a "searching the web for …") are only ever
 * spoken.
 */

export type ConversationStatus =
	/** The microphone is opening. */
	| "starting"
	| "listening"
	/** What was said waits until the room takes it: it is shortening the chat, or reconnecting. */
	| "waiting"
	/** The person speaks. */
	| "hearing"
	/** The room works on an answer. */
	| "thinking"
	| "speaking"
	/** The room waits for a yes or no on the screen. */
	| "asking";
export type ConversationState = {
	status: ConversationStatus;
	muted: boolean;
	/** What the person is saying, what the voice is saying, or what the room does. */
	caption: string;
	/** The microphone gives no sound at all. */
	silentMicrophone: boolean;
	/** When the room began on this answer, by performance.now(); the panel counts from it. */
	since: number;
	/** The room is doing something, not only thinking. */
	working: boolean;
	/** What that is right now, in a few words; empty between two steps. */
	doing: string;
	/** What was said while the room works, and goes to it afterwards. */
	next: string;
	/** Something covers the room: nothing is heard or said until it is gone. */
	covered: boolean;
	/** What the room asks may be refused by voice. */
	takesNo: boolean;
	/** The words went to the room, but the person may still go on: to them it listens. The status says already what the room does. */
	mayGoOn?: boolean;
	/** The connection is gone: what is said is kept ("keeps"), or can't even be heard ("deaf"). */
	offline?: "keeps" | "deaf";
	/** "Hold on": it waits until they speak again. */
	held?: boolean;
	/** It waits longer in a pause than it does by itself. */
	moreTime?: boolean;
};

/** Whoever goes on this soon after their last words was only pausing; later it is a new message. */
const ONE_MESSAGE_MS = 8000;
/** So little of an answer counts as not heard: whoever is speaking by then began before they could take it in. With what it takes to notice a voice. */
const HARDLY_HEARD_MS = 1400;

/** After an "um" the voice waits at least this long again. */
const THINKS_MS = 1500;
/** The room thinks for so long already that a small sound says they were heard. */
const HEARD_AFTER_MS = 900;
/** Silence after a message before the app says a word itself. */
const PATIENCE_MS = 3000;
/** A step has ended without a word about it: the next one often starts within this. */
const QUIET_AFTER_STEP_MS = 1200;
/** Silences while the room works before the app says what it is at; the last one repeats. Without eyes on the screen, a longer one sounds broken. */
const STILL_MS = [15_000, 25_000, 45_000];
/** A message the room can't take yet, as its last answer is still stopping, is tried again this often. */
const SEND_AGAIN_MS = 150;
/** After this many tries the panel says that the room isn't ready. */
const SEND_TRIES_UNSAID = 14;
/** The room still doesn't take what was said after this many tries: that is told aloud too. */
const SEND_TRIES_SILENT = 40;
/** A step that may ask the person first is announced only after this: "opening three pages" is wrong while it is still a question. */
const MAY_ASK_MS = 800;
/** While a job works, whoever left is still to hear of it; past this the microphone goes off all the same. */
const LEFT_WITH_A_JOB_MS = 30 * 60_000;
/** This long after the words of a goodbye were heard, and no more came, it is one. */
const BYE_AFTER_MS = 900;
/** A goodbye ends the conversation even when its last word can't be said. */
const BYE_WITHIN_MS = 6000;
/** Nobody spoke for this long: the microphone doesn't stay open in an empty room. */
const LEFT_ALONE_MS = 5 * 60_000;
/** Without the faintest sound for this long, the microphone is off or the wrong one. */
const SILENT_MICROPHONE_MS = 5000;

/** A sound that begins this soon after the voice ended may be its own echo. */
const OWN_ECHO_MS = 600;
/** What begins later than this after the voice ended holds hardly more of it than its last word. */
const LAST_WORD_MS = 200;
/** This much of what was heard is in what the voice says, by whole words or by groups of three letters: it is the voice. The room blurs the rest. */
const ECHO_WORDS = 0.75;
const ECHO_LETTERS = 0.7;
/** Up to here small words like "to the" make up most of it by chance. */
const FEW_WORDS = 8;
/** How long the page waits to be told how a sentence sounds before it goes by the written words alone. */
const SOUNDS_WITHIN_MS = 1500;
/** A slow computer needs this long at most to hear the last sentence before Mute. */
const LAST_WORDS_MS = 10_000;

const wordsOf = (text: string) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** A hum, as the recogniser writes it. It answers nothing: a chair or a cough comes back as the same letters. */
const isHum = (word: string) => /^(?:[mh]+|u[hm]+|huh|ah+a?|oh|eh|er?m|euh|ähm?)$/.test(word);
/** Words that mean "I follow", not "let me speak". */
const NODS = new Set(["okay", "ok", "yeah", "yes", "yep", "right", "sure", "ja", "genau", "gut", "klar", "stimmt", "ya", "oui", "si", "sí", "vale", "accord"]);
/** The ones that answer a question the voice is still finishing. The others are what listeners say all the time. */
const YES = new Set(["yes", "yep", "yeah", "sure", "ja", "oui", "si", "sí"]);
/** One of these alone is enough to stop the voice. */
const STOPS = new Set(["stop", "stopp", "wait", "warte", "halt", "no", "nein", "non", "moment", "enough", "genug", "quiet", "pause", "arrête", "arrêtez", "annule", "basta", "attends", "attendez", "espera", "silence", "silencio"]);
/** Said over the voice, one of these alone asks for the word. */
const CALLS = new Set(["hello", "hey", "hallo", "allô", "allo", "hola", "oye", "sorry", "excuse", "entschuldigung", "pardon", "perdón", "perdona"]);
/** And these alone are a question. */
const LONE_QUESTIONS = new Set(["what", "why", "who", "when", "where", "how", "which", "really", "was", "wieso", "warum", "wer", "wann", "wo", "wie", "welche", "welcher", "welches", "wirklich", "bitte", "quoi", "pourquoi", "comment", "où", "qui", "quand", "vraiment", "qué", "cómo", "quién", "cuándo", "dónde", "cuál"]);
/** Steps that only look something up: begun for half a question, they are begun again for the whole one, and nothing is lost. */
const LOOKS_UP = /^(?:web_search|fetch_url|kb_.*|read|read_file|search_file|ls|find|grep)$/;
/** "Stop. Only the ones in Lisbon": the comma or full stop one hears tells it from "stop at the second venue". */
const STOP_THEN = /^(?:no\W+|nein\W+|non\W+)?(?:stop|stopp|halt)\s*[,.!;]/i;
/** Over the voice, a sound the recogniser makes a letter or two of is a hum too. */
const nods = (word: string) => NODS.has(word) || isHum(word) || (word.length <= 2 && !STOPS.has(word));

export const onlyHums = (text: string): boolean => wordsOf(text).every(isHum);
export const saysYes = (text: string): boolean => wordsOf(text).some((word) => YES.has(word));

const beginsAnAnswer = (text: string): boolean => { const [first] = wordsOf(text); return YES.has(first) || STOPS.has(first); };

const joined = (before: string, after: string) => [before, after].filter(Boolean).join(" ");

/** Words that go on with a sentence far more often than they begin one. */
const GOES_ON = new Set("from to at in on for with without and or but of by than near between because which who von nach mit ohne für und oder aber im am bei zum zur weil als à de pour avec sans et ou mais dans parce con sin para y o pero en porque".split(" "));

/** "Hello?" over the voice: it should stop and listen, there is nothing in it to answer. */
export const onlyCalls = (text: string): boolean => {
	const words = wordsOf(text);
	return words.length > 0 && words.length <= 3 && words.every((word) => CALLS.has(word) || word === "me") && words.some((word) => CALLS.has(word));
};

/** Small words no name begins with: after a pause the recogniser writes them large, as if a sentence began. */
const SMALL_WORDS = new Set("the a an this that these those my your our their his her its it we you they he she some any all both next last another every each one two three four five six seven eight nine ten not is are was were have has do can will would should der die das den dem des ein eine einen einem einer mein meine meinen dein deine unser unsere wir ich du er es nächste nächsten nicht ist sind war hat haben kann wird le la les un une mon ma mes notre nos votre je tu il elle nous vous ils ce cette ces el los las una mi mis tu nuestro nuestra yo este esta estos estas".split(" "));

/** A sentence the person paused in, made one again: the pause had put a full stop or a question mark in it. */
export function wholeAgain(before: string, after: string): string {
	const mark = /[.?!…]+$/.exec(before)?.[0] ?? "";
	const first = wordsOf(after)[0];
	const goesOn = GOES_ON.has(first);
	if (!goesOn && (mark || !SMALL_WORDS.has(first))) return joined(before, after);
	const rest = after.charAt(0).toLowerCase() + after.slice(1);
	return `${before.slice(0, before.length - mark.length)} ${mark === "?" ? rest.replace(/\.$/, "?") : rest}`;
}

/** Three letters at a time, whatever the spaces: numbers are heard as one word here and as four there. */
function lettersOf(text: string): string[] {
	const letters = wordsOf(text).join("");
	return Array.from({ length: Math.max(0, letters.length - 2) }, (_, at) => letters.slice(at, at + 3));
}

/** How much of these words is in the others, in the same order: an echo keeps the order, and "parking to the report" is no echo of "the report would like to open it". */
function shareInOrder(words: readonly string[], all: readonly string[]): number {
	let row = new Array<number>(all.length + 1).fill(0);
	for (const word of words) {
		const next = [0];
		all.forEach((other, at) => next.push(word === other ? row[at] + 1 : Math.max(row[at + 1], next[at])));
		row = next;
	}
	return words.length === 0 ? 0 : row[all.length] / words.length;
}

function shareIn<T>(parts: readonly T[], all: ReadonlySet<T>): number {
	return parts.length === 0 ? 0 : parts.filter((part) => all.has(part)).length / parts.length;
}

/**
 * What words heard while the voice speaks mean: they cut in, they only nod
 * along, or they are the voice itself, back through the microphone. `sounds` is
 * the same sentence as the listener hears it (voice.ts, tellHowItSounds).
 */
export function overheard(heard: string, saying: string, sounds = ""): "cuts in" | "nods" | "echo" | "unclear" {
	const words = wordsOf(heard);
	if (words.length === 0) return "unclear";
	const said = new Set([...wordsOf(saying), ...wordsOf(sounds)]);
	// Whoever begins with "wait" or "no" means it, whatever follows.
	if (STOPS.has(words[0]) && !said.has(words[0])) return "cuts in";
	const few = words.length > 2 && words.length <= FEW_WORDS;
	const share = few ? Math.max(shareInOrder(words, wordsOf(saying)), shareInOrder(words, wordsOf(sounds))) : shareIn(words, said);
	// A lone "yes" is an answer, also to "yes or no?".
	if (words.length === 1 ? share === 1 && !YES.has(words[0]) && !STOPS.has(words[0]) : words.length === 2 ? share === 1 : share >= ECHO_WORDS || shareIn(lettersOf(heard), new Set([...lettersOf(saying), ...lettersOf(sounds)])) >= ECHO_LETTERS) return "echo";
	if (words.every(nods)) return "nods";
	if (words.some((word) => STOPS.has(word) && !said.has(word))) return "cuts in";
	return words.length >= 2 || CALLS.has(words[0]) || LONE_QUESTIONS.has(words[0]) ? "cuts in" : "unclear";
}

/** What is left of the words heard once the sentences they begin with are the voice's own: loudspeakers put its last one in front of the person's. */
export function withoutItsOwn(heard: string, saying: string, sounds = ""): string {
	const sentences = heard.trim().split(/(?<=[.!?…])\s+/u);
	let own = 0;
	while (own < sentences.length - 1 && wordsOf(sentences[own]).length > 2 && overheard(sentences[own], saying, sounds) === "echo") own++;
	return own > 0 ? sentences.slice(own).join(" ") : heard;
}

const HUSHES = new Set(["stop", "stopp", "wait", "warte", "halt", "moment", "enough", "genug", "quiet", "pause", "arrête", "arrêtez", "basta", "attends", "attendez", "espera", "silence", "silencio"]);
const POLITE = new Set(["please", "bitte", "thanks", "thank", "you", "danke", "okay", "ok", "now", "jetzt", "a", "one", "einen", "mal", "kurz", "that", "s", "is", "das", "ist"]);

/** Why they are gone for a moment. Said behind "hold on", it is no question to the room. */
const CALLED_AWAY = "(?:(?:there s |there is )?(?:someone|somebody) (?:is |s )?(?:at|on|in|here|calling|just)(?: \\S+){0,5}|(?:the|my) (?:door|doorbell|phone|bell|other phone)(?: \\S+){0,3}|i(?: ll| will) be (?:right )?back|i(?: have to| need to| ve got to| must) (?:get|take|answer|open)(?: \\S+){0,4}|(?:es|da|jemand) (?:klingelt|klopft|ist)(?: \\S+){0,5}|ich bin gleich (?:wieder da|zuruck)|(?:on|quelqu un) (?:sonne|frappe|est)(?: \\S+){0,4}|je reviens|(?:llaman|alguien (?:llama|esta))(?: \\S+){0,4}|(?:ahora )?vuelvo)";
/** Somebody is at the door: "wait, hold on a second". Nothing in it is for the room, whether the voice speaks or not. */
const HOLDS = new RegExp(`^(?:(?:oh|um|uh|sorry|wait|okay|ok|please|and|no|just|bitte|warte|warten sie|ja|attends|attendez|espera|perdon|pardon) )*(?:(?:hold|hang) on|(?:just |only )?(?:a|one) (?:moment|second|sec|minute)|bear with me|(?:can you |could you )?give me (?:just )?(?:a|one) (?:moment|second|sec|minute)|gib mir (?:mal |kurz |bitte )*(?:einen|eine|ne) (?:moment|augenblick|sekunde|minute)|donne moi une? (?:instant|moment|seconde|minute)|dame un (?:momento|segundo|minuto)|(?:einen |eine |ein )?(?:kleinen |kurzen )?(?:moment|augenblick|sekunde|minute)|warte (?:mal|kurz)(?: kurz)?|(?:un|une) (?:instant|moment|seconde|minute)|(?:un|espera un) (?:momento|segundo|minuto|momentito))(?: (?:for )?(?:(?:a|one|just a) (?:moment|second|sec|minute|bit)|please|wait|hold on|hang on|(?:mal|kurz|bitte)|s il te plait|por favor|there|now|sorry))*(?: (?:because )?${CALLED_AWAY})?$`);
export const asksToHold = (text: string): boolean => HOLDS.test(plain(text));

/** "Stop, please" said over the voice asks for silence, not for an answer. */
export function onlyHushes(text: string): boolean {
	if (asksToHold(text)) return true;
	const words = wordsOf(text);
	return words.some((word) => HUSHES.has(word)) && words.every((word) => HUSHES.has(word) || POLITE.has(word));
}

export class Conversation {
	readonly hearing = new Levels();
	readonly saying = new Levels();
	private state: ConversationState = { status: "starting", muted: false, caption: "", silentMicrophone: false, since: 0, working: false, doing: "", next: "", covered: false, takesNo: false };
	private readonly context = new AudioContext();
	private readonly queue: SpeechQueue;
	/** Of the answer, what is said. */
	private readonly aloud = new AnswerAloud(() => this.language, true);
	private readonly tries = new VoiceTries();
	private readonly jobTalk: JobTalk;
	private readonly planner = new FillerPlanner();
	private microphone: Microphone | null = null;
	private fixedLanguage: SpokenLanguage | null = null;
	private language: SpokenLanguage = SPOKEN_LANGUAGES.find((language) => navigator.language.toLowerCase().startsWith(language)) ?? "en";
	/** An answer is under way: being thought about, written or spoken. */
	private turn: "none" | "writing" | "written" = "none";
	/** The sentence before and the one the voice says now, to know them again when the microphone hears them. */
	private said: string[] = [];
	private saidAt = -Infinity;
	/** How each sentence sounds to the listener, once it is told. */
	private readonly sounds = new Map<string, string>();
	private fellSilentAt = -Infinity;
	private speechAt = 0;
	/** The person makes a sound; false again once their turn is over. */
	private personSpeaks = false;
	/** What is being said began over the voice. */
	private cutIn = false;
	/** Whether to go on is not decided while they still speak: the voice starts no new sentence. */
	private undecided = false;
	/** Someone began to speak while nothing sounded: nothing new begins before it is clear what they want. */
	private waits = false;
	/** The room has begun to do something: ending the answer would lose it. */
	private worked = false;
	/** Something else than a look-up ran: that is not begun again for a word that was missing. */
	private realWork = false;
	/** The person has heard something of the answer itself, not only the app's own lines. */
	private heardAnswer = false;
	/** When they first did. */
	private heardAt = Infinity;
	/** The person talked over the rest of this answer: it is only in the chat. */
	private notAloud = false;
	/** What was said since comes first: nothing more of this answer is read, also not after its next step. */
	private overtaken = false;
	/** When the words that are answered were over. */
	private askedAt = -Infinity;
	/** Until then they may still go on with what they said last, and until then the voice stays silent. */
	private rest = 0;
	private voiceFrom = 0;
	private voiceTimer = 0;
	/** What is being said now began while the voice was silent: it is no cough over it, and not its echo. */
	private inSilence = false;
	/** The message that what is being said now goes on with, as far as their timing tells. */
	private goesOn = "";
	/** The sentences of the answer itself: those said before the last step only led up to it. */
	private readonly answer = new Set<string>();
	/** The message that is being answered. */
	private asked = "";
	private ask: RoomAsk | null = null;
	private askLine = "";
	/** Since when the person can have heard the question: words from before it answer something else. */
	private askSaidAt = Infinity;
	/** What was last talked over was an answer already written: nothing was lost by it. */
	private wasDone = false;
	/** Said, but not yet taken by the room. */
	private unsent = "";
	/** Gone to the room before their turn was over; empty again once it is, or once they went on. */
	private ahead = "";
	/** Stopped before their turn was over: its end may be on its way already, and isn't sent again. */
	private forgotten = "";
	/** The message in the chat that `unsent` completes, as the person only paused in it. */
	private completes = "";
	private sendTimer = 0;
	private byeTimer = 0;
	/** Muted, and the words from before it are still being heard: until then this waits for them. */
	private lastWords = 0;
	private patience = 0;
	private stillTimer = 0;
	private stillSaid = 0;
	private leftAlone = 0;
	private silentCheck = 0;
	private over = false;
	/** The announcement of a step that may still turn out to be a question. */
	private announcing = 0;
	/** The voice was stopped in the answer, or a part of it couldn't be said: "go on" goes on there. */
	private brokenOff = false;
	/** A sentence of this answer had no sound. */
	private missed = false;
	private saidWhyYes = false;
	/** What the voice says is a line of the app's own, with nothing of the room's under way. */
	private between = false;
	/** The goodbye is being said. */
	private leaving = false;
	private someoneAt = 0;
	/** The microphone's connection broke then; 0 while it stands. */
	private deafSince = 0;
	private linkGone = false;

	constructor(private readonly hooks: {
		/** The room's send path; false when it can't take a message right now. With `completes`, it goes in place of that message, the newest. */
		send(text: string, completes?: string): boolean;
		/** Stop the room's running answer, as the Stop button would. */
		interrupt(): void;
		/** Words the room never took: they go in the message box, so nothing said is lost. */
		keep(text: string): void;
		/** Names the chat holds, for those the recogniser can't know. */
		names(): readonly string[];
		/** The answer to the last message as the chat shows it, and whether it ended in a failure whose reason stands there. */
		shown?(): { text: string; failed: boolean; did?: boolean };
		/** Does something with a long job, as its card would. */
		job?(job: TalkJob, what: JobDo): Promise<unknown>;
		onState(state: ConversationState): void;
		onEnd(failure: VoiceFailure | null, leftAlone?: boolean): void;
	}) {
		this.queue = new SpeechQueue(this.context, this.saying, {
			onSaying: (text) => this.onSaying(text),
			onError: (failure) => this.finish(failure),
			someoneBegins: () => !this.state.muted && this.hearing.rises,
			onFailed: (failure, tries) => this.notSaid(this.tries.failed(failure, tries, this.linkGone)),
		});
		this.jobTalk = new JobTalk({
			language: () => this.language,
			quietFor: () => this.quietFor(),
			answeredSince: (at) => this.state.since > at,
			roomAsked: () => { const last = this.said.at(-1); return !!last && /\?$/.test(last) && [...this.answer].some((piece) => piece.trim() === last); },
			answerJustEnded: () => this.answer.size > 0 && !this.between && !this.brokenOff,
			say: (lines, asks) => { if (asks) playSound(this.context, "asks"); this.sayBetween(lines); },
			send: (text) => this.sendForThem(text),
			yesLine: () => this.yesLine(),
			act: (job, what) => this.hooks.job?.(job, what) ?? Promise.reject(new Error("no jobs")),
			changed: () => this.settle(),
		});
	}

	/** `again`: the microphone's connection broke, and this opens it anew. */
	async start(again = false): Promise<void> {
		if (!again) this.hooks.onState(this.state);
		this.readLanguage();
		try {
			const microphone = await openMicrophone({
				mode: "conversation",
				context: this.context,
				levels: this.hearing,
				own: this.queue.sound,
				onOpen: () => {
					if (this.over || again) return;
					playSound(this.context, "listening");
					this.set({ status: "listening" });
					this.silentCheck = window.setTimeout(() => { if (!this.hearing.alive && !this.state.covered) this.set({ silentMicrophone: true }); }, SILENT_MICROPHONE_MS);
				},
				onHeard: (heard) => { if (heard.type === "ready") this.hearsAgain(); else this.onHeard(heard); },
				onError: (failure) => this.microphoneFails(failure),
			});
			if (this.over) { microphone.close(); return; }
			this.microphone = microphone;
			microphone.mute(this.state.muted || this.state.covered);
			if (this.state.moreTime) microphone.giveTime(true);
			this.someoneThere();
		} catch (error) {
			this.finish((error as { failure: VoiceFailure }).failure);
		}
	}

	private readLanguage(): void {
		void fetchJson<{ settings: { language: "auto" | SpokenLanguage; pauses?: string } }>("/api/voice/settings")
			.then(({ settings }) => {
				// Chosen in this call on a phone, it isn't in Settings.
				if (settings.pauses === "patient" && !this.state.moreTime) this.set({ moreTime: true });
				this.fixedLanguage = settings.language === "auto" ? null : settings.language;
				this.language = this.fixedLanguage ?? this.language;
			})
			.catch(() => {});
	}

	/** A permission waits that a no answers. */
	get takesNo(): boolean {
		return this.state.takesNo || this.jobTalk.mayRefuse;
	}

	get offline(): boolean {
		return this.linkGone;
	}

	/** The person ends it: microphone off, voice off, the room's text as it is. */
	end(): void {
		if (!this.over) playSound(this.context, "over");
		this.finish(null);
	}

	mute(on: boolean): void {
		if (this.over || this.state.muted === on) return;
		this.microphone?.mute(on || this.state.covered);
		this.someoneThere();
		this.set({ muted: on, silentMicrophone: false });
		window.clearTimeout(this.lastWords);
		this.lastWords = 0;
		if (!on || this.state.covered || !this.microphone) return;
		// Mute is often pressed as soon as a sentence is out, before the pause that would send it.
		this.lastWords = window.setTimeout(() => { this.lastWords = 0; if (!this.over) this.dropHalfSaid(); }, LAST_WORDS_MS);
		this.microphone.hold(true);
		this.microphone.hold(false);
	}

	/** What was heard up to Mute. False when nothing of it is for the room. */
	private hadLastWords(heard: Extract<Heard, { type: "turn" }>): boolean {
		window.clearTimeout(this.lastWords);
		this.lastWords = 0;
		// In the middle of a sentence they turned to someone else.
		if (heard.text.trim() && !heard.alone && !heard.open) return true;
		this.dropHalfSaid();
		return false;
	}

	/** Settings, say, lies over the room: who talks now talks to someone else, and an answer would talk over it. */
	cover(on: boolean): void {
		if (this.over || this.state.covered === on) return;
		this.microphone?.mute(on || this.state.muted);
		this.set({ covered: on });
		window.clearTimeout(this.lastWords);
		this.lastWords = 0;
		if (on) {
			this.dropHalfSaid();
			void this.context.suspend().catch(() => {});
		} else {
			// What was changed there counts from the next sentence on.
			this.readLanguage();
			void this.context.resume().catch(() => {});
			this.someoneThere();
			this.waitSaying();
		}
		this.holdVoice();
	}

	/** The microphone went off, and what was being said was not for the room. */
	private dropHalfSaid(): void {
		// A whole sentence, and the room is at it already.
		if (this.ahead) { this.microphone?.drop(); this.wasAll(0); return; }
		if (!this.personSpeaks && !this.undecided) return;
		this.cutIn = false;
		// What went before it stands in the chat as it is.
		if (!this.unsent) this.completes = "";
		this.ignore();
		if (this.unsent) { this.set({ status: "thinking", caption: this.unsent }); this.send(0); }
		else this.settle();
	}

	private holdVoice(): void {
		const early = performance.now() < this.voiceFrom;
		this.queue.hold(early || this.undecided || this.waits || this.state.covered);
		// To the person it still listens; what they say now belongs to what they said.
		const mayGoOn = (this.turn !== "none" || !!this.unsent) && !this.queue.audible && (early || (this.waits && !!this.goesOn));
		if (mayGoOn !== !!this.state.mayGoOn) this.set({ mayGoOn });
	}

	/** The voice waits until they surely had their say. */
	private waitForMore(until: number): void {
		window.clearTimeout(this.voiceTimer);
		this.voiceFrom = until;
		this.holdVoice();
		const left = Math.max(0, until - performance.now());
		// Only for a wait that goes on: in a pause it would be an interruption too, and an answer says better that they were heard.
		const sound = () => { if (!this.personSpeaks && this.turn !== "none" && this.queue.idle && this.answer.size === 0) playSound(this.context, "heard"); };
		this.voiceTimer = window.setTimeout(() => {
			this.voiceFrom = 0;
			this.holdVoice();
			if (left > 0) this.voiceTimer = window.setTimeout(sound, HEARD_AFTER_MS);
			else sound();
		}, left);
	}

	/** What is being said began soon enough to go on with the message that is being answered, and little of the answer was heard by then. */
	private get couldGoOn(): boolean {
		// A short question, asked to its end nearly: they answer it.
		if (this.turn === "written" && this.queue.audible && this.queue.onLast && /\?$/.test(this.said.at(-1) ?? "")) return false;
		return this.turn !== "none" && this.couldHaveGoneOn;
	}

	private get couldHaveGoneOn(): boolean {
		return !!this.asked && this.speechAt - this.askedAt < ONE_MESSAGE_MS && this.speechAt - this.heardAt < HARDLY_HEARD_MS;
	}

	/** The talk key, held: take all the time you want; letting go sends. */
	hold(on: boolean): void {
		// Letting go always counts, or no pause would end a turn any more.
		if (this.over || (on && (this.state.muted || this.state.covered))) return;
		if (on && this.turn !== "none" && !this.ask) this.stepBack();
		this.microphone?.hold(on);
	}

	/** What was said is complete, whatever the pause. */
	sayDone(): void {
		if (this.state.mayGoOn && !this.personSpeaks) { this.waitForMore(0); return; }
		this.microphone?.hold(true);
		this.microphone?.hold(false);
	}

	/** Stops the voice and the answer, and listens. False when there was nothing to stop. */
	hush(): boolean {
		if (this.over) return false;
		const left = this.jobTalk.leave();
		if (this.turn === "none" && !this.unsent) return left;
		this.forgetAhead();
		if (this.turn !== "none") this.interrupt();
		else this.wasDone = false;
		this.stopped();
		return true;
	}

	/** Longer pauses, for this call and the next ones; a phone can't change the computer's settings, so there it is only for this call. */
	giveTime(on: boolean): void {
		this.microphone?.giveTime(on);
		this.set({ moreTime: on });
		void fetchJson("/api/voice/settings", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ pauses: on ? "patient" : "normal" }) }).catch(() => {});
	}

	/** What was said for after this answer isn't wanted any more. */
	dropNext(): void {
		if (this.state.next) this.set({ next: "" });
	}

	/** The page fell silent by itself: its Stop was pressed (`stopped`), or another message starts its answer. */
	quiet(stopped: boolean): void {
		if (this.over || this.turn === "none") return;
		this.forgetAhead();
		this.silence();
		if (stopped) this.stopped();
		else this.settle();
	}

	/** After a stop. What waited for the end of an answer that was written anyway still goes; else it is put where it can be seen. */
	private stopped(): void {
		if (this.wasDone && this.state.next) { this.answered(); return; }
		this.keepUnsent();
		this.settle();
	}

	/** The room asks something on the screen, asks something else, or no longer asks. */
	asking(ask: RoomAsk | null): void {
		if (this.over) return;
		// The same question over a new connection: a no goes over that one.
		if (this.ask?.id === ask?.id) { this.ask = ask; return; }
		window.clearTimeout(this.announcing);
		if (this.askLine) this.queue.forget(this.askLine);
		this.ask = ask;
		this.askLine = "";
		this.askSaidAt = Infinity;
		this.set({ takesNo: !!ask?.no });
		if (this.turn === "none") return;
		window.clearTimeout(this.patience);
		if (ask) { playSound(this.context, "asks"); this.sayAsk(ask); }
		else {
			// Answered: it waits for no OK any more, also while the voice still gets its next line.
			if (this.state.status === "asking") this.set({ status: "thinking", caption: "" });
			this.settle();
			this.waitSaying();
		}
	}

	private sayAsk(ask: RoomAsk): void {
		this.askLine = askAloud(ask, this.language);
		this.queue.say({ text: this.askLine });
	}

	/** A message typed during the conversation: whoever listens hears its answer too. */
	typed(text: string): void {
		if (this.over || this.turn !== "none") return;
		// Said before it, but not taken by the room yet: it goes after it.
		window.clearTimeout(this.sendTimer);
		if (this.unsent) this.set({ next: joined(this.state.next, this.unsent) });
		this.unsent = this.completes = "";
		this.language = this.fixedLanguage ?? guessLanguage(text, this.language);
		// Nothing said after it completes it.
		this.begin("");
		this.set({ status: "thinking", caption: text });
	}

	// ── The room's answer, as it comes ──────────────────────────────────────

	onTurnText(delta: string): void {
		if (this.turn !== "writing") return;
		window.clearTimeout(this.patience);
		window.clearTimeout(this.announcing);
		this.planner.onModelText();
		for (const piece of this.aloud.push(delta)) this.sayAnswer(piece);
	}

	onTurnTextEnd(): void {
		if (this.turn !== "writing") return;
		for (const piece of this.aloud.flush()) this.sayAnswer(piece);
	}

	onTurnTools(calls: ToolCall[]): void {
		if (this.turn !== "writing") return;
		const plan = this.planner.planForTools(calls, this.language);
		// Housekeeping isn't told, so a silence over it still gets its "one moment".
		if (plan.label) window.clearTimeout(this.patience);
		this.works(plan.label, calls);
		if (plan.speak) this.announceStep(plan.speak, plan.mayAsk ? MAY_ASK_MS : 0);
	}

	/** A step is being written, which can take as long as doing it: a document is written into its call. */
	onToolBegins(call: ToolCall): void {
		if (this.turn === "writing") this.works(this.planner.begins([call], this.language), [call]);
	}

	/** Done with it, the AI thinks about what it got: "still reading" would no longer be true. */
	onToolEnds(): void {
		if (this.turn !== "writing") return;
		window.clearTimeout(this.announcing);
		const { label } = this.planner;
		this.planner.step = "";
		if (this.state.doing) this.set({ doing: "" });
		if (label && this.state.status === "thinking" && this.state.caption === label) this.set({ caption: "" });
		// A step too short to be told leaves the person without a word while the AI thinks about it.
		if (this.said.length === 0 && this.queue.idle) this.sayOneMoment(Math.max(QUIET_AFTER_STEP_MS, PATIENCE_MS - (performance.now() - this.state.since)));
	}

	private works(label: string | null, calls: readonly ToolCall[]): void {
		// Memory housekeeping is no job.
		if (!label) return;
		this.worked = true;
		if (calls.some((call) => !LOOKS_UP.test(call.name) && !call.name.startsWith("memory_"))) this.realWork = true;
		// What was said before this step was not the answer yet.
		this.answer.clear();
		this.aloud.reset(asksToHear(this.asked));
		this.heardAnswer = this.notAloud = false;
		if (!this.state.working || this.state.doing !== label) this.set({ working: true, doing: label });
		if (this.state.status === "thinking" && this.state.caption !== label) this.set({ caption: label });
	}

	onTurnEnd(): void {
		// An answer the conversation had no part in is over: what waited may go.
		if (this.turn === "none" && this.state.next && !this.personSpeaks && !this.over) { this.answered(); return; }
		if (this.turn !== "writing") return;
		const shown = this.hooks.shown?.();
		const missing = shown ? this.aloud.missing(shown.text) : "";
		if (missing) this.onTurnText(missing);
		this.onTurnTextEnd();
		if (shown && !this.state.offline && (shown.failed || (this.aloud.empty && !shown.text && !shown.did && !this.worked))) this.sayMyself((shown.failed ? DIDNT_WORK : NO_ANSWER)[this.language]);
		window.clearTimeout(this.patience);
		window.clearTimeout(this.stillTimer);
		this.turn = "written";
		if (this.queue.idle) this.answered();
	}

	// ── What the microphone hears ───────────────────────────────────────────

	private onHeard(heard: Heard): void {
		if (this.over || this.leaving) return;
		if (heard.type === "own") {
			this.sounds.set(heard.text, heard.heard);
			return;
		}
		// On its way when the microphone went off.
		if (this.state.covered || (this.state.muted && !this.lastWords)) return;
		if (this.lastWords && heard.type === "turn" && !this.hadLastWords(heard)) return;
		switch (heard.type) {
			case "speech":
				this.forgotten = "";
				this.personSpeaks = true;
				this.speechAt = heard.began ?? performance.now();
				this.inSilence = heard.began === undefined && !this.queue.audible;
				// Found only after the answer: they went on with their question all the same.
				this.goesOn = this.couldGoOn || (heard.began !== undefined && this.couldHaveGoneOn) ? this.asked : "";
				this.someoneThere();
				if (!this.queue.audible) {
					this.waits = true;
					this.holdVoice();
				}
				if (!this.queue.idle) this.queue.duck(true);
				else if (this.turn === "none") this.set({ status: "hearing", caption: this.unsent });
				return;
			case "soon":
				this.sendAhead(withNames(heard.text.trim(), this.hooks.names()));
				return;
			case "partial":
				this.someoneThere();
				this.maySayBye(heard.alone ? "" : heard.text);
				if (this.ahead && wordsOf(heard.text).length > wordsOf(this.ahead).length) this.wentPast();
				if (this.turn !== "none") {
					// A question on the screen is answered by whole words only, and must not be cut off by the first.
					const meant = heard.alone ? "echo" : this.overheard(heard.text);
					if (this.ask) {
						if (onlyHushes(heard.text) && meant === "cuts in") this.queue.clear();
						return;
					}
					// "Yes, lunch" is in the options it read out as well: dropped here, the answer would lose its first words. The whole turn tells.
					// So would "and who could book the music", as the voice has just said "and" too: a word or two tell nothing yet.
					if (meant === "echo" && (heard.alone || (wordsOf(heard.text).length > 2 && !beginsAnAnswer(heard.text)))) this.ignore();
					// One word may be the first of an echo; as a whole turn it counts.
					if (LONE_QUESTIONS.has(wordsOf(heard.text).join(" "))) return;
					if (meant !== "cuts in" || (this.unsure && !onlyHushes(heard.text))) return;
					this.stepBack();
					this.cutIn = true;
				}
				this.set({ status: "hearing", caption: [this.unsent || (this.joins ? this.goesOn : ""), unsettled(heard.text)].filter(Boolean).join(" ") });
				return;
			case "turn":
				window.clearTimeout(this.byeTimer);
				this.rest = performance.now() + (heard.rest ?? 0);
				{
					const said = heard.alone || this.longSilent ? heard.text : withoutItsOwn(heard.text, this.said.join(" "), this.said.map((line) => this.sounds.get(line) ?? "").join(" "));
					const text = heard.alone ? "" : withNames(said.trim(), this.hooks.names());
					if (this.ahead && text === this.ahead) { this.wasAll(this.rest); return; }
					if (this.ahead) this.wentPast();
					const stopped = !!text && text === this.forgotten;
					this.forgotten = "";
					if (stopped) { this.ignore(); return; }
					this.onTurnSaid(text);
				}
				return;
		}
	}

	// ── A head start: the room begins before their turn is over ─────────────

	/** Only for a plain message to a room that does nothing: whatever the app itself may be meant by waits for the whole. */
	private sendAhead(text: string): void {
		if (this.ahead || this.turn !== "none" || this.unsent || this.state.next || this.ask || this.leaving || this.state.offline || !this.personSpeaks) return;
		if (wordsOf(text).length < 3 || this.speechAt - this.fellSilentAt < OWN_ECHO_MS || this.jobTalk.waits || this.jobTalk.mayRefuse || this.jobTalk.working) return;
		if (Object.values(WANT_IT).includes(this.said.at(-1) ?? "") || saysGoodbye(text, this.language) || asksMoreTime(text) || asksToReadOn(text) || asksToHold(text) || onlyHushes(text) || saysStop(text)) return;
		if (!this.hooks.send(text, this.completes || undefined)) return;
		this.completes = "";
		this.ahead = text;
		this.language = this.fixedLanguage ?? guessLanguage(text, this.language);
		// Nothing of it is heard before they surely had their say.
		this.voiceFrom = Infinity;
		this.begin(text);
	}

	/** It was all they had to say. */
	private wasAll(rest: number): void {
		const text = this.ahead;
		this.ahead = this.goesOn = "";
		this.personSpeaks = this.waits = this.undecided = this.cutIn = false;
		this.askedAt = performance.now();
		if (this.turn === "none") { this.voiceFrom = 0; this.holdVoice(); this.settle(); return; }
		this.set({ status: this.ask ? "asking" : "thinking", caption: this.ask ? "" : this.planner.label || text });
		this.waitForMore(rest);
	}

	/** They went on: the whole goes in its place, once it is whole. */
	private wentPast(): void {
		const text = this.ahead;
		this.ahead = "";
		this.voiceFrom = 0;
		// A job that has begun is not begun twice.
		if (this.realWork) return;
		if (this.turn !== "none") this.interrupt();
		this.wasDone = false;
		this.completes = text;
	}

	/** Stopped: the turn that is still open is not to come after it. */
	private forgetAhead(): void {
		if (!this.ahead) return;
		this.forgotten = this.ahead;
		this.ahead = "";
		this.voiceFrom = 0;
		this.personSpeaks = this.waits = false;
		this.microphone?.drop();
	}

	/** `at`: when they began to say it. `again`: looked at once more, and they may be on their next sentence by now. */
	private onTurnSaid(text: string, at = this.speechAt, again = false): void {
		if (!again) {
			this.personSpeaks = false;
			this.waits = false;
			this.holdVoice();
			this.queue.duck(false);
		}
		if (this.forTheApp(text, at)) { if (!this.unsent) this.completes = ""; return; }
		if (this.turn !== "none") {
			const stops = saysStop(text) && !this.saidItself(text);
			const heard = text ? this.overheard(text) : "unclear";
			const meant = stops && heard !== "echo" ? "cuts in" : heard;
			if (this.unsure && !stops && !onlyHushes(text) && (meant === "cuts in" || (this.ask && meant !== "echo"))) { window.setTimeout(() => { if (!this.over) this.onTurnSaid(text, at, true); }, 100); return; }
			if (this.ask && (!stops || (this.ask.no && saysNo(text)))) { this.answerAsk(this.ask, text, meant, at); return; }
			// A "yes" to the question the voice is just finishing is an answer.
			const answers = this.turn === "written" && this.queue.onLast && (meant === "unclear" || saysYes(text));
			// One odd word over the voice is more often a cough than a message.
			const pausing = this.inSilence && !!this.goesOn;
			const slight = pausing ? wordsOf(text).every((word) => NODS.has(word) || isHum(word)) : meant === "nods" || (meant === "unclear" && !this.queue.idle);
			if (!text || meant === "echo" || (slight && !answers)) {
				// It had fallen silent for this.
				if (this.undecided) this.notAloud = false;
				// An "um" in a pause is someone who looks for the next word.
				if (pausing && text && onlyHums(text)) this.waitForMore(performance.now() + THINKS_MS);
				this.goOn();
				return;
			}
			if ((this.turn === "writing" || !this.heardAnswer) && this.duringWork(text, stops)) return;
			this.interrupt();
			this.cutIn = true;
		}
		const hushed = (this.cutIn && (onlyHushes(text) || saysStop(text) || onlyCalls(text))) || (!this.unsent && asksToHold(text));
		this.cutIn = false;
		if (hushed) { this.goesOn = ""; this.stopped(); if (asksToHold(text) && this.state.status === "listening") this.set({ held: true }); return; }
		// The voice's last words can reach the microphone just after it fell silent.
		const ownEnd = this.speechAt - this.fellSilentAt < OWN_ECHO_MS && this.overheard(text) === "echo" && !this.picks(text);
		if (!this.unsent && (ownEnd || onlyHums(text))) { this.settle(); return; }
		this.askedAt = performance.now();
		// The answer to the first half is taken back, and the whole goes again.
		if (this.joins && !this.unsent) {
			this.completes = this.unsent = this.goesOn;
			this.microphone?.wentOn();
		}
		this.goesOn = "";
		if (this.state.next && !this.completes) {
			// Said earlier, so it comes first: "and a table", then "actually, a chart".
			this.unsent = joined(this.state.next, this.unsent);
			this.set({ next: "" });
		}
		this.unsent = this.completes && this.unsent ? wholeAgain(this.unsent, text) : joined(this.unsent, text);
		this.language = this.fixedLanguage ?? guessLanguage(this.unsent, this.language);
		window.clearTimeout(this.sendTimer);
		this.voiceFrom = this.rest;
		// Their words stay in view until there is something to say.
		this.set({ status: "thinking", caption: this.unsent, since: performance.now() });
		this.send(0);
		this.waitForMore(this.rest);
	}

	/** What is being said goes on with the message before; not when a job has begun for that one. */
	private get joins(): boolean {
		return !!this.goesOn && !this.realWork;
	}

	/**
	 * Words said before the answer was written or heard, once they are whole. True when
	 * they leave the answer running: a job isn't lost for a question about it.
	 */
	private duringWork(text: string, stops: boolean): boolean {
		if (stops || STOP_THEN.test(text) || (onlyHushes(text) && !this.worked)) return false;
		if (onlyHushes(text) || (this.worked && this.heardAnswer && onlyCalls(text))) {
			// "Wait" and "quiet" are for the voice, not for the work.
			if (this.heardAnswer) this.notAloud = true;
			this.queue.clear();
			this.goOn();
			return true;
		}
		if (!this.heardAnswer && asksHowItGoes(text)) {
			this.voiceFrom = this.rest;
			this.goOn();
			// With the answer about to be heard, it is the answer to this too.
			if (this.answer.size === 0) this.sayMyself(howItGoes(this.planner.step, (performance.now() - this.state.since) / 1000, this.language));
			this.waitForMore(this.rest);
			return true;
		}
		// Written to its end, or never more than thoughts and a look-up: nothing is lost by it, and the newest words are answered.
		if (this.turn === "written" || !this.worked || this.joins) return false;
		// A job goes on. Its answer isn't read over a question asked since, nor when it had only just begun.
		if (this.answer.size > 0 || /\?$/.test(text)) {
			this.overtaken = true;
			this.queue.clear();
		}
		this.next(text);
		this.voiceFrom = this.rest;
		this.goOn();
		this.sayMyself(AFTER_THIS[this.language]);
		this.waitForMore(this.rest);
		return true;
	}

	/** What is said to a question on the screen. A no is taken, as nothing happens by one; a yes is not, as it may be misheard or somebody else's. */
	private answerAsk(ask: RoomAsk, text: string, meant: ReturnType<typeof overheard>, at: number): void {
		this.goOn();
		if (!text || meant === "echo" || onlyHums(text)) return;
		const no = saysNo(text);
		if (at < this.askSaidAt) {
			// About something else, as nobody had heard this question yet: it is still to be asked.
			if (wordsOf(text).length > 1 && !onlyYes(text) && !onlyChooses(text) && !onlyHushes(text) && (!no || no.more)) {
				playSound(this.context, "heard");
				this.next(text);
			}
			return;
		}
		// The words are whole and for the app: what it was saying is out of date.
		this.queue.clear();
		const yesAnd = onlyYes(text) ? null : saysYesAnd(text);
		if (no && ask.no) {
			playSound(this.context, "heard");
			if (no.more) this.next(text);
			this.sayMyself(TAKEN_AS_NO[this.language]);
			ask.no();
			return;
		}
		if (onlyHushes(text)) return;
		if (onlyYes(text)) { this.sayMyself(this.yesLine()); return; }
		if (/\?$/.test(text) || asksHowItGoes(text) || saysBoth(text)) { this.sayAsk(ask); return; }
		if (yesAnd) {
			if (yesAnd.rest) this.next(yesAnd.rest);
			this.sayMyself(this.yesLine());
			return;
		}
		if (wordsOf(text).length < 2) return;
		if (onlyChooses(text)) { this.sayMyself(CHOOSE_ON_SCREEN[this.language]); return; }
		this.next(text);
		this.sayMyself(AFTER_THIS[this.language]);
	}

	/** Waits for the end of what runs now, then goes as a message. */
	private next(text: string): void {
		this.set({ next: joined(this.state.next, text) });
	}

	/** Someone talks over the answer. Told at once by the voice; the room's work is stopped only when their words are whole and mean it. */
	private stepBack(): void {
		if (this.heardAnswer && (this.turn === "written" || !this.worked)) { this.interrupt(); return; }
		if (this.heardAnswer) {
			this.notAloud = true;
			this.queue.clear();
		}
		this.undecided = true;
		this.holdVoice();
	}

	/** It wasn't a reason to stop: the voice goes on. */
	private goOn(): void {
		this.cutIn = false;
		this.release();
		this.settle();
		this.waitSaying();
	}

	private sayMyself(text: string): void {
		this.queue.say({ text });
	}

	private sayAnswer(piece: Spoken): void {
		this.answer.add(piece.text);
		// With their next words waiting, a sentence tells how it went; the rest stands in the chat.
		if (this.notAloud || this.overtaken || (this.state.next && this.answer.size > 1)) return;
		this.queue.say(piece);
	}

	/** Says what the room is at when it has been silent for long. */
	private waitSaying(): void {
		window.clearTimeout(this.stillTimer);
		if (this.turn !== "writing") return;
		this.stillTimer = window.setTimeout(() => {
			if (this.turn !== "writing" || this.ask || this.state.covered || !this.queue.idle || this.personSpeaks) return;
			this.sayMyself(stillOn(this.planner.step, this.language, this.stillSaid++));
		}, STILL_MS[Math.min(this.stillSaid, STILL_MS.length - 1)]);
	}

	private overheard(heard: string): ReturnType<typeof overheard> {
		// What begins well after the voice has ended isn't the voice, however alike the words.
		if (this.longSilent) return overheard(heard, "");
		return overheard(heard, this.said.join(" "), this.said.map((text) => this.sounds.get(text) ?? "").join(" "));
	}

	private get longSilent(): boolean {
		return this.queue.idle && this.speechAt - this.fellSilentAt > OWN_ECHO_MS;
	}

	/** All of it is in what the voice says just now: a "stop" read aloud stops nothing. */
	private saidItself(text: string): boolean {
		const said = new Set(this.said.flatMap(wordsOf));
		return !this.longSilent && wordsOf(text).every((word) => said.has(word));
	}

	/** Not told yet how what it says now sounds: what seems to cut in may be the voice itself. */
	private get unsure(): boolean {
		const now = this.said.at(-1);
		return now !== undefined && !this.sounds.has(now) && performance.now() - this.saidAt < SOUNDS_WITHIN_MS;
	}

	/** Not meant for the room: the voice goes on as before. */
	private ignore(): void {
		this.personSpeaks = false;
		this.microphone?.drop();
		this.release();
	}

	private release(): void {
		this.undecided = false;
		if (!this.personSpeaks) this.waits = false;
		this.holdVoice();
		if (!this.personSpeaks) this.queue.duck(false);
	}

	private send(tries: number): void {
		// Speaking again: the words wait and go with what follows.
		if (this.over || !this.unsent || this.personSpeaks) return;
		// Out of the way first: sending starts an answer on the page, which hushes whatever was before it.
		const text = this.unsent;
		const completes = this.completes;
		this.unsent = this.completes = "";
		if (!this.hooks.send(text, completes || undefined)) {
			this.unsent = text;
			this.completes = completes;
			if (tries === SEND_TRIES_UNSAID) this.set({ status: "waiting" });
			if (tries === SEND_TRIES_SILENT && !this.state.offline) this.sayBetween([NOT_READY[this.language]]);
			this.sendTimer = window.setTimeout(() => this.send(tries + 1), SEND_AGAIN_MS);
			return;
		}
		this.begin(text);
	}

	private begin(asked: string): void {
		this.turn = "writing";
		this.asked = asked;
		this.worked = this.realWork = this.heardAnswer = this.notAloud = this.overtaken = this.undecided = false;
		this.heardAt = Infinity;
		this.answer.clear();
		this.stillSaid = 0;
		this.set({ since: performance.now(), working: false, doing: "" });
		this.holdVoice();
		this.said = [];
		this.sounds.clear();
		this.aloud.reset(asksToHear(this.asked));
		this.brokenOff = this.missed = this.between = false;
		this.planner.startTurn();
		this.queue.begin(this.language);
		this.sayOneMoment(PATIENCE_MS);
		this.waitSaying();
	}

	/** Two words for the first long silence of an answer. */
	private sayOneMoment(after: number): void {
		window.clearTimeout(this.patience);
		this.patience = window.setTimeout(() => {
			if (this.turn === "writing" && this.planner.quiet && !this.personSpeaks) this.sayMyself(this.planner.acknowledgement(this.language));
		}, after);
	}

	private onSaying(text: string | null): void {
		if (this.over) return;
		if (text === null && this.leaving) { this.end(); return; }
		if (text !== null) {
			this.tries.worked();
			this.aloud.begins(text);
			// The sentence before still hangs in the room when the next one starts.
			this.said = [...this.said.slice(-1), text.trim()];
			this.saidAt = performance.now();
			if (this.answer.has(text)) {
				this.heardAnswer = true;
				this.heardAt = Math.min(this.heardAt, this.saidAt);
			}
			if (text === this.askLine) this.askSaidAt = this.saidAt;
			this.set({ status: "speaking", caption: text, mayGoOn: false });
			this.jobTalk.says(text);
			return;
		}
		this.fellSilentAt = performance.now();
		// Whoever talks over it has ended the turn before the voice falls silent.
		this.jobTalk.says(null, this.turn === "none");
		if (this.turn === "written") { this.answered(); return; }
		this.settle();
		this.waitSaying();
	}

	/** The room itself said goodbye, as it understood them where the words alone didn't: the call is over. */
	private roomLeaves(): boolean {
		if (this.turn !== "written" || this.realWork || this.personSpeaks || this.ahead || this.unsent || this.state.next || this.ask) return false;
		const shown = this.hooks.shown?.();
		return !!shown && !shown.failed && answersGoodbye(this.asked, shown.text);
	}

	private answered(): void {
		if (this.roomLeaves()) { this.end(); return; }
		this.turn = "none";
		this.someoneThere();
		const next = this.state.next;
		if (!next) { this.settle(); return; }
		// Said during the answer before, in the order it was said.
		this.unsent = joined(next, this.unsent);
		this.set({ status: "thinking", caption: this.unsent, next: "", since: performance.now() });
		this.send(0);
	}

	/** Stop the model only while it still writes: afterwards there is nothing to stop, and asking would leave the room waiting for an end that never comes. */
	private interrupt(): void {
		const writing = this.turn === "writing";
		this.silence();
		if (writing) this.hooks.interrupt();
	}

	private silence(): void {
		window.clearTimeout(this.announcing);
		this.brokenOff ||= !this.queue.idle;
		this.wasDone = this.turn === "written";
		this.turn = "none";
		window.clearTimeout(this.patience);
		window.clearTimeout(this.stillTimer);
		this.undecided = false;
		this.holdVoice();
		this.queue.clear();
	}

	private keepUnsent(): void {
		window.clearTimeout(this.sendTimer);
		const text = joined(this.state.next, this.unsent);
		this.unsent = this.completes = "";
		if (this.state.next) this.set({ next: "" });
		if (text) this.hooks.keep(text);
	}

	/** Back to what is true when nothing is being said. */
	private settle(): void {
		if (this.over || !this.queue.idle) return;
		if (this.turn !== "none") this.set({ status: this.ask ? "asking" : "thinking", caption: this.ask ? "" : this.planner.label || (this.state.status === "thinking" ? this.state.caption : "") });
		else this.set({ status: this.personSpeaks ? "hearing" : "listening", caption: "", ...this.waitsWhile() });
	}

	// ── What the app itself says and understands ────────────────────────────

	/** The room's long jobs, whenever they change. */
	jobs(jobs: readonly TalkJob[]): void {
		if (!this.over) this.jobTalk.stand(jobs);
	}

	/** What is said reaches the room's AI, or no longer does. */
	connection(there: boolean): void {
		if (this.over || this.linkGone === !there) return;
		this.linkGone = !there;
		this.tellLink();
	}

	/** Words for the app rather than for the room, whatever the room does just now: a goodbye, "read it to me", an answer to a job. */
	private forTheApp(text: string, at: number): boolean {
		if (this.leaving) return true;
		if (!text || this.saidItself(text) || (this.turn !== "none" && this.unsure)) return false;
		const heard = this.heardAs(text, at);
		if (heard === "echo") return false;
		if (this.saysBye(text)) { this.leave(); return true; }
		if (this.turn === "none" && !this.unsent && asksMoreTime(text)) {
			this.cutIn = false;
			this.giveTime(true);
			this.sayBetween([TAKES_MORE_TIME[this.language]]);
			return true;
		}
		if (!this.ask && Object.values(WANT_IT).includes(this.said.at(-1) ?? "")) {
			if (onlyYes(text) && this.readOn()) return true;
			if (this.turn === "none" && !this.unsent && saysNo(text)?.more === false) {
				this.cutIn = false;
				playSound(this.context, "heard");
				this.settle();
				return true;
			}
		}
		if (!this.ask && this.jobTalk.refuses(text)) {
			this.cutIn = false;
			playSound(this.context, "heard");
			if (this.turn === "none") this.settle();
			else this.goOn();
			return true;
		}
		if (!this.ask && asksToReadOn(text) && this.readOn()) return true;
		// Said over the room's own talk, it names what it answers: otherwise the job would wait on, and nobody would know.
		if (!this.ask && this.turn !== "none" && !this.between && heard === "cuts in" && this.jobTalk.namesWhatWaits(text)) {
			this.cutIn = false;
			playSound(this.context, "heard");
			this.goOn();
			return true;
		}
		// Said over a line of the app's own: that was heard, and it is out of date.
		if (this.turn === "written" && this.between && (heard === "cuts in" || saysYes(text) || saysNo(text)) && !onlyHushes(text) && !saysStop(text)) this.silence();
		if (this.turn !== "none" || this.unsent || this.state.next || onlyHums(text) || !this.jobTalk.takes(text, at)) {
			// "Stop" to a job's question leaves it on the screen; to a voice that says something else it does what it always did.
			if (this.turn === "none" && (onlyHushes(text) || saysStop(text)) && this.jobTalk.leave()) { this.cutIn = false; this.settle(); return true; }
			return false;
		}
		this.cutIn = false;
		playSound(this.context, "heard");
		this.settle();
		return true;
	}

	/**
	 * A quick answer in the words of the question, "today or tomorrow?". Taken only where it can't be the end of the
	 * voice coming back: the last word isn't in it. To a job's question it stays in doubt, and is said again.
	 */
	private picks(text: string): boolean {
		const question = this.said.at(-1) ?? "", asked = wordsOf(question), last = asked.at(-1) ?? "", words = wordsOf(text);
		return this.inSilence && this.speechAt - this.fellSilentAt > LAST_WORD_MS && /\?["'”’»)]*$/.test(question) && !Object.values(WANT_IT).includes(question) && !this.jobTalk.waits
			&& words.length > 0 && words.every((word) => asked.includes(word)) && last.length > 2 && !words.includes(last);
	}

	/** A goodbye, and not the answer to what it asked just now. */
	private saysBye(text: string): boolean {
		return saysGoodbye(text, this.language) && !this.said.some((line) => mayAnswer(line, text));
	}

	private heardAs(text: string, at: number): ReturnType<typeof overheard> {
		return at > this.fellSilentAt && this.queue.idle ? overheard(text, this.longSilent ? "" : this.said.at(-1) ?? "") : this.overheard(text);
	}

	/**
	 * After a goodbye nobody waits for an answer: it needs no longer pause than
	 * a sentence that goes on would leave. The listener can't know, as to it
	 * "okay, that's all, bye" may be one that stopped short. One word alone is
	 * left to it: "by" may go on.
	 */
	private maySayBye(text: string): void {
		window.clearTimeout(this.byeTimer);
		if (this.unsent || wordsOf(text).length < 2 || !this.saysBye(text)) return;
		this.byeTimer = window.setTimeout(() => {
			if (this.over || this.leaving || this.state.muted || this.state.covered || (this.turn !== "none" && this.unsure) || this.saidItself(text) || this.heardAs(text, this.speechAt) === "echo") return;
			this.microphone?.drop();
			this.leave();
		}, BYE_AFTER_MS);
	}

	/** A line while the room does nothing is talked over like an answer that is already written; beside an answer it takes its turn. */
	private sayBetween(lines: string[]): void {
		if (this.over || this.leaving) return;
		if (this.turn === "none") {
			this.turn = "written";
			this.asked = "";
			this.worked = this.realWork = this.notAloud = this.overtaken = this.undecided = false;
			this.heardAnswer = this.between = true;
			this.answer.clear();
			this.said = [];
			this.sounds.clear();
			this.queue.begin(this.language);
			this.holdVoice();
		}
		for (const line of lines) this.sayMyself(line);
	}

	/** How long nobody has spoken and nothing has been under way; 0 while something is. */
	private quietFor(): number {
		if (this.turn !== "none" || !this.queue.idle || this.personSpeaks || this.waits || this.unsent || this.state.next || this.state.covered || this.ask || this.leaving || this.state.offline === "deaf" || this.state.status === "starting") return 0;
		return performance.now() - Math.max(this.fellSilentAt, this.speechAt, this.state.since);
	}

	private sendForThem(text: string): void {
		this.unsent = joined(this.unsent, text);
		window.clearTimeout(this.sendTimer);
		this.set({ status: "thinking", caption: this.unsent, since: performance.now() });
		this.send(0);
	}

	private yesLine(): string {
		const why = !this.saidWhyYes;
		this.saidWhyYes = true;
		return yesIsOnScreen(this.language, why);
	}

	/** What a long job waits for, while nothing else goes on. */
	private waitsWhile(): Partial<ConversationState> {
		const waits = this.jobTalk.waits;
		if (waits && !this.personSpeaks) return { status: "asking", ...waits };
		return this.unsent && !this.personSpeaks ? { status: "waiting", caption: this.unsent, takesNo: false } : { takesNo: false };
	}

	private announceStep(line: string, after: number): void {
		window.clearTimeout(this.announcing);
		this.announcing = window.setTimeout(() => {
			if (this.turn === "writing" && !this.ask && !this.personSpeaks) this.sayMyself(line);
		}, after);
	}

	/** "Bye", and what goes on without them. What the room does isn't stopped by it. */
	private leave(): void {
		const answer = this.turn === "writing" && this.worked;
		this.leaving = true;
		this.microphone?.mute(true);
		this.silenceVoice();
		this.sayMyself(goodbyeAloud({ jobs: this.jobTalk.goOn(), answer, asks: !!this.ask }, this.language));
		window.setTimeout(() => { if (!this.over) this.end(); }, BYE_WITHIN_MS);
	}

	/** Quiet now, and nothing holds the next line back. */
	private silenceVoice(): void {
		window.clearTimeout(this.announcing);
		this.personSpeaks = this.waits = this.undecided = this.cutIn = false;
		this.ahead = "";
		this.voiceFrom = 0;
		this.queue.clear();
		this.holdVoice();
	}

	/** "Read it to me": the part that stands in the chat, or the answer from where the voice was stopped. */
	private readOn(): boolean {
		const stopped = this.brokenOff || this.missed || (this.turn !== "none" && !this.queue.idle);
		if (!this.aloud.hasMore(stopped)) return false;
		const writing = this.turn === "writing";
		const lines = this.aloud.more(stopped);
		if (lines.length === 0 && !writing) return false;
		this.silenceVoice();
		playSound(this.context, "heard");
		this.brokenOff = this.missed = this.notAloud = this.overtaken = false;
		if (!writing) { this.turn = "none"; this.sayBetween([]); }
		for (const line of lines) this.sayAnswer(line);
		return true;
	}

	private notSaid(next: number | "skip" | "end"): number | "skip" | "end" {
		if (next === "skip") {
			if (!this.missed) playSound(this.context, "lost");
			this.missed = true;
			this.aloud.misses();
		}
		// Nothing sounds meanwhile, whatever the panel said last.
		if (next !== "end" && this.state.status === "speaking") this.set({ status: this.between || this.turn === "none" ? "listening" : "thinking", caption: "" });
		return next;
	}

	/** Said once when it goes and once when it is back; the sound comes in any case, as the voice may need the same connection. */
	private tellLink(): void {
		const offline = this.deafSince ? "deaf" : this.linkGone ? "keeps" : undefined;
		const was = this.state.offline;
		if (offline === was) return;
		this.set({ offline });
		if (this.state.status === "starting") return;
		if (!was || !offline) playSound(this.context, offline ? "lost" : "back");
		if (offline === "keeps") this.sayBetween([LINK_LOST[this.language]]);
		else if (!offline) {
			this.queue.forget(LINK_LOST[this.language]);
			// An answer that goes on where it was says it by itself.
			if (this.turn !== "none" && !this.between && !this.missed) return;
			this.sayBetween([LINK_BACK[this.language], ...(this.missed ? [HAS_ANSWER[this.language]] : [])]);
		}
	}

	/** Without its connection it hears nothing, but the app may only be restarting: it is opened again for a while before the conversation ends. */
	private microphoneFails(failure: VoiceFailure): void {
		if (this.over) return;
		const now = performance.now();
		if (failure.code !== CONNECTION_LOST.code || (this.deafSince && now - this.deafSince > LASTING_MS)) { this.finish(failure.code === CONNECTION_LOST.code ? CONNECTION_LOST : failure); return; }
		this.microphone = null;
		this.deafSince ||= now;
		if (this.ahead) this.wasAll(0);
		this.personSpeaks = this.waits = false;
		this.release();
		this.settle();
		this.tellLink();
		this.silentCheck = window.setTimeout(() => void this.reachMicrophone(), 1000);
	}

	private async reachMicrophone(): Promise<void> {
		try {
			await fetchJson("/api/voice/settings");
		} catch {
			this.microphoneFails(CONNECTION_LOST);
			return;
		}
		if (!this.over) await this.start(true);
	}

	private hearsAgain(): void {
		if (!this.deafSince) return;
		this.deafSince = 0;
		this.tellLink();
	}

	private someoneThere(): void {
		window.clearTimeout(this.leftAlone);
		if (this.personSpeaks || !this.someoneAt) this.someoneAt = performance.now();
		this.leftAlone = window.setTimeout(() => {
			if (this.jobTalk.working && performance.now() - this.someoneAt < LEFT_WITH_A_JOB_MS) { this.someoneThere(); return; }
			if (this.turn !== "none" || this.unsent || this.state.covered) { this.someoneThere(); return; }
			playSound(this.context, "over");
			this.finish(null, true);
		}, LEFT_ALONE_MS);
	}

	private set(patch: Partial<ConversationState>): void {
		if (this.over) return;
		// Any sound at all, and the microphone works after all.
		if (this.state.silentMicrophone && this.hearing.alive) patch = { silentMicrophone: false, ...patch };
		if (patch.status && this.state.held) patch = { held: false, ...patch };
		this.state = { ...this.state, ...patch };
		this.hooks.onState(this.state);
	}

	private finish(failure: VoiceFailure | null, leftAlone = false): void {
		if (this.over) return;
		this.over = true;
		for (const timer of [this.sendTimer, this.byeTimer, this.voiceTimer, this.patience, this.stillTimer, this.leftAlone, this.silentCheck, this.announcing]) window.clearTimeout(timer);
		this.unsent = joined(this.jobTalk.stop(), this.unsent);
		this.queue.stop();
		this.keepUnsent();
		this.microphone?.close();
		this.microphone = null;
		// The last sound still plays.
		window.setTimeout(() => void this.context.close().catch(() => {}), 500);
		this.hooks.onEnd(failure, leftAlone);
	}
}
