import { asWritten, withWholeWords } from "./voice-written.js";

/**
 * Listening: what a microphone stream says, and when the person is done.
 *
 * Two uses share it. Dictation turns speech into text for the message box and
 * ends when the person says so. A conversation is hands-free: the person just
 * talks, and a pause ends their turn. How long that pause must be depends on
 * the words: a finished sentence needs only a short one, a sentence left
 * hanging on "and" or "um" gets time to go on, so nobody is cut off while
 * they think.
 *
 * The recogniser wants to end what it hears: given the silence behind "I need a
 * plan for", it writes "I need a plan for it." So the last words are heard a
 * second time with the sound cut where the voice stopped. A sentence that was
 * finished gets its full stop there too, one that was left hanging mostly
 * doesn't.
 *
 * No words and no sound tell for sure that someone is done: whoever pauses in
 * a sentence sounds finished more often than not. So there are two waits. After
 * the short one the words go to the room, which can already think; the voice
 * may begin only after the longer one. Who goes on in between never notices
 * that they were taken for finished.
 *
 * What only asks to be told something is told even sooner, while the turn is
 * still open: the room begins on it in silence, and begins again with all of it
 * when more is said. Statements and errands aren't: measured on recorded people,
 * an earlier answer to a statement fell into their long pauses twice as often.
 *
 * The recogniser takes a whole piece of sound at once, so the piece being
 * spoken is heard again every moment and its words shown as they settle; a
 * longer pause closes the piece. By the time a turn may end, its words have
 * been heard to the last one, so ending it costs no further wait.
 *
 * Nothing here knows the models: they come in as two functions, which is how
 * the smoke checks the timing without them.
 */

export const LISTENING_RATE = 16_000;
const ms = (count: number) => Math.round((count * LISTENING_RATE) / 1000);

/** Sound kept from before the voice was noticed, so a first word is whole. */
const LEAD = ms(400);
/** The voice detector answers this late that the voice stopped; a pause is counted from where it began. */
const DETECTOR_LAG = ms(200);
/** Silence kept at the end of a piece; more of it only costs time. */
const TAIL = ms(400);
/** Silence put behind a piece when it is heard: without it the recogniser takes the end of the sound for a sentence that goes on. */
const AFTER = ms(500);
/** Left behind the voice when a piece is heard without its silence, and how quiet, against its loudest moment, counts as silence. */
const BARE_TAIL = ms(80);
const BARE_QUIET = 0.1;
/** After a pause this long, words said behind it may be missing from the whole piece, and are looked for on their own. */
const LONG_PAUSE = ms(700);
/** So loud, against the piece's loudest moment, for so many frames close together, is a sound the voice detector may have missed a word in. */
const MISSED_LOUD = 0.2;
const MISSED_FRAMES = 6;
/** The piece is heard again after at least this much new sound. */
const STEP = ms(320);
/** A pause this long closes a piece in dictation; in a conversation only a long piece is closed, at a short pause. */
const DICTATION_PIECE_PAUSE = ms(1000);
const LONG_PIECE = ms(12_000);
const LONG_PIECE_PAUSE = ms(350);
/** A piece never grows past this, pause or not. */
const LONGEST_PIECE = ms(25_000);

/** After this much quiet a question that sounds finished is told, before its turn is over: its words are hardly known sooner. */
const SOON = 350;
/** Not worth it when the turn ends this soon after it, in milliseconds. */
const SOON_AHEAD = 150;

export type ListeningMode = "dictation" | "conversation";
export type ListeningEvent =
	/** Someone began to speak. */
	| { type: "speech" }
	/** All the words so far of what is being said. */
	| { type: "partial"; text: string }
	/** The turn goes on, but this question may well be all of it. A `turn` follows, with the same words or with more. */
	| { type: "soon"; text: string }
	/** A conversation's turn is over: these are its words, none when the sound held none. `rest`: for this long, in milliseconds, they may still go on, and the voice shouldn't begin. `open`: ended by the person themselves, in the middle of a sentence. */
	| { type: "turn"; text: string; rest?: number; open?: true }
	/** Dictation was finished: all its words. */
	| { type: "final"; text: string };

/** Words a sentence does not end on, in the four languages: whoever stops here is still thinking. */
const HANGING = new Set([
	"and", "or", "but", "so", "because", "the", "a", "an", "to", "of", "with", "for", "in", "on", "at", "from", "by", "about", "that", "which", "who", "if", "when", "while", "than", "as", "my", "your", "our", "their", "his", "her", "its", "is", "are", "was", "um", "uh", "uhm", "er", "erm", "hmm", "well", "like", "also", "then", "maybe", "actually", "has", "have", "had", "will", "would", "can", "could", "should", "do", "does", "did", "very", "between", "into", "until", "since", "without", "whether", "where", "how", "this", "these", "those", "not", "i", "too", "every", "another", "near", "per", "via", "during", "towards", "thee",
	"und", "oder", "aber", "weil", "dass", "ich", "wir", "der", "die", "das", "den", "dem", "des", "ein", "eine", "einen", "einem", "einer", "zu", "zum", "zur", "mit", "für", "im", "am", "an", "auf", "von", "vom", "bei", "nach", "über", "wenn", "ob", "wie", "als", "mein", "meine", "meinen", "dein", "deine", "unser", "unsere", "ihr", "ihre", "sein", "seine", "äh", "ähm", "hm", "vielleicht", "dann", "durch", "gegen", "ohne", "zwischen", "bis", "seit", "nicht", "sehr", "hat", "haben", "wird", "werden", "kann", "soll", "muss", "diese", "dieser", "dieses", "diesen",
	"et", "ou", "mais", "parce", "que", "qui", "le", "la", "les", "un", "une", "du", "au", "aux", "de", "à", "avec", "pour", "dans", "sur", "sans", "chez", "si", "quand", "mon", "ma", "mes", "notre", "nos", "ce", "cette", "ces", "est", "sont", "euh", "alors", "très",
	"y", "o", "pero", "porque", "el", "los", "las", "una", "unos", "del", "al", "con", "para", "por", "en", "sin", "sobre", "cuando", "mi", "mis", "nuestro", "nuestra", "este", "esta", "estos", "es", "son", "eh", "entonces", "muy",
]);

/** Of those, the ones a sentence may end on after all: "I like that", "das glaube ich nicht". */
const MAY_END = new Set(["too", "that", "this", "these", "those", "it", "is", "are", "was", "do", "does", "did", "will", "can", "have", "not", "then", "das", "dies", "diese", "dieses", "nicht", "sein", "haben", "werden", "hat", "kann", "este", "esta"]);
/** What the recogniser puts behind a sentence that stopped short: "a plan for it". */
const MADE_UP = new Set(["it", "me", "you", "him", "her", "them", "us", "that", "this", "es", "ihn", "ihm", "ihr", "sie", "mich", "mir", "dich", "dir", "uns", "das", "moi", "toi", "lui", "nous", "vous", "ça", "mí", "ti", "él", "ella", "eso", "esto"]);
/** And after a question word: "where are you from?". Without one, "can you send it to?" goes on. */
const ENDS_A_QUESTION = /(?:^|\s)(?:what|who|where|which|when|how|why|was|wer|wo|wie|wann|woher|wohin|qui|quoi|où|qué|quién|dónde)(?:'s)?\s.*\s(?:for|from|with|about|on|in|at|to|of|like|by|an|auf|zu|mit|aus|so)$/u;

/** A hum, as the recogniser writes it: "hm", "mmm", "uhm", "äh", "hum". */
const HUM = /^(?:h+u?m+|m+h*m*|u+[hm]+|e+[hr]*m+|e+h+|ä+h*m*|euh+)$/;

/**
 * Whole sentences by their words, but nobody stops there who isn't looking for
 * the next word: "Could you find me", "Zeig mir". The recogniser gives them a
 * question mark or a full stop all the same. "Tell me." and "Call me." are
 * complete, and so is what ends on "give it to me".
 */
const WANTS_MORE = new RegExp(`(?:${[
	"(?<!\\p{L})(?:(?:find|show|give|get|send|bring|buy|order|book|make|write|draft|read|hand|lend|pick|choose|suggest|recommend) (?:me|us)|give (?:him|her|them))",
	"(?<!\\p{L})(?:can|could|would|will) you(?: please)?(?: tell (?:me|us))?",
	"(?<!\\p{L})(?:gib|gibt|zeig|zeige|zeigt|such|suche|find|finde|schick|schicke|bring|bringe|besorg|kauf|buch|buche|bestell|bestelle|nenn|nenne|mach|schreib|schreibe|lies|erklär|erkläre|erzähl|erzähle) (?:mir|me|uns|ihm|ihr|ihnen|mal|mir mal|mir bitte|uns bitte)",
	"(?<!\\p{L})(?:kannst|könntest|würdest|können|könnten) (?:du|sie|wir) (?:mir|uns)(?: (?:mal|bitte|kurz))*(?: (?:sagen|zeigen|geben|suchen|finden|schicken|nennen|erklären))?",
	"(?<!\\p{L})(?:trouve|cherche|montre|donne|envoie|apporte|écris|lis|fais|explique|trouvez|montrez|donnez|envoyez)[- ]+(?:moi|nous|lui)",
	"(?<!\\p{L})(?:peux[- ]tu|tu peux|pouvez[- ]vous|vous pouvez)(?: (?:me|nous|m'))?",
	"(?<!\\p{L})(?:dame|búscame|muéstrame|enséñame|mándame|envíame|tráeme|encuéntrame|hazme|escríbeme|léeme|explícame|puedes|podrías)",
	// Only as the whole sentence: "that is what I need" is complete.
	"^(?:(?:and|so|but|well|okay|ok|yes|then|i think|i guess) )*(?:i|we)(?: would|'d)? (?:need|want|like|think|guess|mean|suppose|wonder)",
	"^(?:(?:und|also|aber|ja|okay|dann|ich glaube|ich denke) )*(?:ich|wir) (?:brauche|brauchen|möchte|möchten|will|wollen|hätte gerne?|denke|glaube|meine)",
	"^(?:(?:et|alors|oui|mais) )*(?:je voudrais|je veux|j'ai besoin|il me faut|j'aimerais|je pense)",
	"^(?:(?:y|pues|sí|pero) )*(?:necesito|quiero|quisiera|creo que|me gustaría)",
	// "Ich glaube, dass", which sounds like "das", and "I think that".
	"(?<!\\p{L})(?:ich|wir) (?:glaube|glauben|denke|denken|hoffe|hoffen|meine|finde|finden) das",
	"(?<!\\p{L})(?:i|we) (?:think|believe|hope|guess|suppose|mean) that",
	// "The names of", with an "of" that was hardly said.
	"(?<!\\p{L})(?:names?|list|number|kind|sort|type|part|rest|copy|price|date|address) (?:up|off)",
].join("|")})$`, "u");

/**
 * A question by its words as well as its mark: the recogniser also hears one in
 * a voice that stays up in the middle of a sentence. Only the last one counts.
 */
const BEGINS_A_QUESTION = new RegExp(`^[¿\\s]*(?:(?:and|so|but|okay|ok|well|also|then|hey|sorry|und|aber|dann|et|alors|mais|y|entonces|pero)[,\\s]+)*(?:${[
	"what|what's|who|who's|whose|when|when's|where|where's|why|how|how's|which|is|are|am|was|were|do|does|did|can|could|shall|should|will|would|have|has|isn't|aren't|don't|doesn't|didn't|can't|couldn't|won't|wouldn't|haven't|hasn't|any",
	"wer|wem|wen|wessen|wann|wo|woher|wohin|warum|wieso|weshalb|wie|was|welche[rsmn]?|womit|wofür|wovon|woran|worauf|worum|wozu|ist|sind|bist|seid|war|waren|hat|hast|habt|haben|hatte|kann|kannst|könnt|können|könnte|könntest|könnten|soll|sollst|sollen|sollte|sollten|muss|musst|müssen|darf|dürfen|gibt|wird|wirst|werden|würde|würdest|willst|wollen|möchtest|magst|geht|kommt|weisst|weißt",
	"qui|quand|où|pourquoi|comment|combien|que|quoi|quel|quelle|quels|quelles|qu'est|est|est-ce|as-tu|avez-vous|peux-tu|pouvez-vous|c'est quoi|c'est quand",
	"qué|quién|cuándo|dónde|cómo|cuánto|cuánta|cuántos|cuántas|cuál|por qué|puedes|podrías|tienes|hay|está|están",
].join("|")})(?![\\p{L}'])`, "u");

/** Asks to be told something: nothing else is to be done for it, and hardly anybody goes on after it. */
const WANTS_TO_KNOW = new RegExp(`(?:^|[,;:]\\s+)(?:(?:and|so|but|okay|ok|then|now|please|no|yes|just|und|aber|dann|bitte|jetzt|nein|ja|et|mais|alors|y|pero|entonces|por favor)[,\\s]+)*(?:${[
	"tell|show me|explain|describe|summari[sz]e|compare|give me|repeat|say|name|look up|find out|shorter|in short|more about|what about|how about",
	"sag|sage|erzähl|erzähle|erklär|erkläre|zeig mir|zeige mir|nenn|nenne|beschreib|beschreibe|vergleich|vergleiche|gib mir|wiederhol|wiederhole|kürzer|mehr über",
	"dis-moi|dis|raconte|raconte-moi|explique|explique-moi|montre-moi|donne-moi|décris|résume|compare|répète|plus court",
	"dime|cuéntame|explica|explícame|muéstrame|enséñame|dame|describe|resume|compara|repite|más corto",
].join("|")})(?![\\p{L}'])`, "u");
/** "Can you send it?", "soll ich": asked like a question, and something to be done. */
const ASKS_TO_DO = /^[¿\s]*(?:(?:and|so|but|okay|ok|well|also|then|hey|und|aber|dann|et|alors|y|entonces)[,\s]+)*(?:can|could|shall|should|will|would|kann|kannst|könnt|können|könnte|könntest|könnten|soll|sollst|sollen|sollte|sollten|wirst|würdest|willst|wollen|möchtest|peux-tu|pouvez-vous|puedes|podrías)(?![\p{L}'])/u;

/** Whether the room may begin on it before the turn is over. A statement often goes on after a long pause, and an errand isn't begun on half its words. */
function mayBegin(text: string): boolean {
	const sentence = text.toLowerCase().replace(/’/g, "'").replace(/[.!?…"”)\s]+$/u, "").split(/[.!?…]\s+/).at(-1)!.trim();
	return !ASKS_TO_DO.test(sentence) && (BEGINS_A_QUESTION.test(sentence) || WANTS_TO_KNOW.test(sentence));
}

/** Fewer words than this are more often the beginning of a question: "How far", "Which hotel". */
const WHOLE_QUESTION = 4;

type Ending = "question" | "asking" | "raised" | "finished" | "open" | "trailing" | "hanging" | "hum" | "nothing";

/** In milliseconds: the pause after which the words go to the room, and the quiet before the voice may answer. */
const WAITS: Record<Ending, readonly [send: number, voice: number]> = {
	question: [600, 1300],
	// "Tell me about the boats.": as good as a question, and more often gone on with.
	asking: [1000, 1700],
	// A whole question whose voice stays up at its end, as many people's does; or they go on with it.
	raised: [1200, 2300],
	finished: [1200, 2600],
	open: [1800, 3200],
	// Finished by its words, but not by the voice.
	trailing: [3600, 5000],
	hanging: [6000, 6500],
	// Alone it says nothing, and the voice it fell into should soon go on.
	hum: [600, 600],
	nothing: [800, 800],
};
/** However patient: nobody waits longer than this for the other to go on. */
const LONGEST_WAIT = 8000;

function endingOf(text: string): Ending {
	const words = text.toLowerCase().split(/\s+/).map((word) => word.replace(/[^\p{L}\p{N}]/gu, "")).filter(Boolean);
	const last = words.at(-1);
	if (!last) return "nothing";
	// A hum behind words is someone who thinks.
	if (HUM.test(last)) return words.every((word) => HUM.test(word)) ? "hum" : "hanging";
	const sentence = text.toLowerCase().replace(/[.!?…"”’)\s]+$/u, "").split(/[.!?…]\s+/).at(-1)!.replace(/[,;:]/g, "").replace(/’/g, "'").trim();
	const asks = /\?["'”’)]*$/.test(text) && BEGINS_A_QUESTION.test(sentence);
	if (WANTS_MORE.test(sentence)) return "hanging";
	if (HANGING.has(last)) return asks && (MAY_END.has(last) || ENDS_A_QUESTION.test(sentence)) ? (mayBegin(text) ? "asking" : "finished") : MAY_END.has(last) && /[.!]["'”’)]*$/.test(text) ? "open" : "hanging";
	// The recogniser writes a comma or leaves the end open when the voice stays up.
	if (!/[.!?]["'”’)]*$/.test(text)) return "open";
	return asks ? "question" : mayBegin(text) ? "asking" : "finished";
}

const lastWord = (text: string) => text.toLowerCase().split(/\s+/).map((word) => word.replace(/[^\p{L}\p{N}]/gu, "")).filter(Boolean).at(-1);

/** `bare`: the last of these words as they were heard without the silence behind them. */
function endingWith(text: string, bare: string): Ending {
	const ending = endingOf(text);
	if (!bare.trim() || (ending !== "question" && ending !== "asking" && ending !== "finished" && ending !== "open")) return ending;
	// With another last word the silence made one up: "a plan for it." was "a plan for".
	if (lastWord(bare) !== lastWord(text) && endingOf(bare) === "hanging") return "hanging";
	if (/[.!?]["'”’)]*$/.test(bare)) return ending;
	if (!/[,;:]$/.test(bare)) return "trailing";
	return countWords(text) >= WHOLE_QUESTION && mayBegin(text) ? "raised" : "open";
}

function waitFor(text: string, which: 0 | 1, patience: number, bare: string): number {
	const ending = endingWith(text, bare);
	const wait = WAITS[ending][which];
	return ending === "hum" || ending === "nothing" ? wait : Math.min(wait * patience, Math.max(wait, LONGEST_WAIT));
}

/** How long a pause must be, in milliseconds, before these words go to the room. */
export const pauseThatEnds = (text: string, patience = 1, bare = ""): number => waitFor(text, 0, patience, bare);
/** How long it must have been quiet, in milliseconds, before the voice may answer them. */
export const quietBeforeVoice = (text: string, patience = 1, bare = ""): number => waitFor(text, 1, patience, bare);

/** Whoever went on after they were taken for finished gets more time from then on; it goes again when they never do. */
const MORE_PATIENCE = 0.25;
const LESS_PATIENCE = 0.04;
const MOST_PATIENCE = 2;
/** "Give me more time", said in a call. */
export const MORE_TIME = 1.5;

/** How a question starts. The recogniser goes by the voice, and ends many of them with a full stop. */
const ASKS = new RegExp(`^(?:${[
	"(?:what|who|when|where|why|how|which) (?:is|are|was|were|do|does|did|can|could|should|will|would|has|have)",
	"(?:is|are|was|were|do|does|did|can|could|should|will|would|have|has) (?:you|we|i|he|she|it|they|there|this|that|the)",
	"(?:was|wer|wann|wo|warum|wieso|wie|welche[rsmn]?) (?:ist|sind|war|waren|hat|haben|kann|kannst|können|soll|sollen|muss|müssen|gibt|steht)",
	"(?:ist|sind|hat|haben|kann|kannst|können|könnten|soll|sollen|gibt) (?:du|wir|ich|er|sie|es|der|die|das)",
	"est-ce que|qu'est-ce que|pourquoi|combien|qué|quién|cuándo|dónde|cómo|cuánto|por qué",
].join("|")})(?!\\p{L})`, "iu");

/** Puts the question mark a sentence was spoken with. */
export function askingMarks(text: string): string {
	return text.replace(/[^.!?]+\.(?=\s|$)/g, (sentence) => (ASKS.test(sentence.trimStart()) ? `${sentence.slice(0, -1)}?` : sentence));
}

export function joinHeard(before: string, next: string): string {
	const words = askingMarks(next.trim());
	const starts = !before.trim() || /[.!?]["'”’)]*$/.test(before.trim());
	return [before.trim(), starts ? words.charAt(0).toUpperCase() + words.slice(1) : words].filter(Boolean).join(" ");
}

const FRAME = ms(20);
/** How loud each frame of a sound is. */
function loudness(sound: Float32Array): number[] {
	const loud: number[] = [];
	for (let from = 0; from + FRAME <= sound.length; from += FRAME) {
		let sum = 0;
		for (let i = from; i < from + FRAME; i++) sum += sound[i] ** 2;
		loud.push(Math.sqrt(sum / FRAME));
	}
	return loud;
}

function joined(parts: Float32Array[]): Float32Array {
	const all = new Float32Array(parts.reduce((sum, part) => sum + part.length, 0));
	let at = 0;
	for (const part of parts) {
		all.set(part, at);
		at += part.length;
	}
	return all;
}

const plainWords = (text: string) => text.toLowerCase().split(/\s+/).map((word) => word.replace(/[^\p{L}\p{N}]/gu, ""));
/** `first` without the words at its end that `next` begins with: "in seventeen" before "seventeen fifty-five". */
function withoutOverlap(first: string, next: string): string {
	const words = first.trim().split(/\s+/);
	const [before, after] = [plainWords(first), plainWords(next)];
	for (let count = Math.min(before.length, after.length); count > 0; count--) {
		if (before.slice(-count).every((word, at) => word && word === after[at])) return words.slice(0, -count).join(" ");
	}
	return first;
}

const countWords = (text: string) => text.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;

/** The sound up to where its voice stopped, with a moment of silence behind it. */
function untilQuiet(sound: Float32Array): Float32Array {
	const loud = loudness(sound);
	const quiet = Math.max(...loud) * BARE_QUIET;
	let frames = loud.length;
	while (frames > 0 && loud[frames - 1] <= quiet) frames--;
	const end = frames * FRAME;
	const cut = new Float32Array(end + BARE_TAIL);
	cut.set(sound.subarray(0, end));
	return cut;
}

export class Listener {
	private lead: Float32Array[] = [];
	private piece: Float32Array[] = [];
	private pieceLength = 0;
	/** The piece's length when the voice was last heard. */
	private voicedLength = 0;
	/** The piece's length when it was last heard as words. */
	private heardLength = 0;
	private silence = 0;
	private begun = false;
	private closed = false;
	private holding = false;
	/** Words of the pieces already closed, and of the piece being spoken. */
	private before = "";
	private words = "";
	private shown = "";
	/** The words last told as `soon`. */
	private toldSoon = "";
	/** The piece's words without the silence behind them, and the voiced length they were heard at. */
	private bare = "";
	private bareLength = 0;
	/** The sound since the voice stopped, past what the piece keeps of it. */
	private quiet: Float32Array[] = [];
	/** Where in the piece they went on after a long pause, and how many words there were before it; undefined while those weren't all heard. */
	private wentOnAt: { at: number; words?: number } | null = null;
	private hearing: Promise<void> | null = null;
	/** How much new sound the next hearing waits for: more on a computer that hears slowly. */
	private step = STEP;
	private generation = 0;
	/** The patience chosen in Settings, and what this conversation taught on top of it. */
	private chosen = 1;
	private learned = 1;
	private moreTime = false;

	constructor(private readonly options: {
		mode: ListeningMode;
		/** The words in a piece of 16 kHz sound. */
		hear(samples: Float32Array): Promise<string>;
		/** Takes the next sound and says whether someone is speaking. */
		voiced(samples: Float32Array): boolean;
		onEvent(event: ListeningEvent): void;
		onError(error: Error): void;
		/** How patient to be, from Settings: 1 is normal. Asked at the start of every turn. */
		patience?(): number;
	}) {}

	push(samples: Float32Array): void {
		if (this.closed || samples.length === 0) return;
		const voiced = this.options.voiced(samples);
		if (!this.begun) {
			this.keepLead(samples);
			if (!voiced) return;
			this.begun = true;
			this.chosen = this.options.patience?.() ?? 1;
			for (const part of this.lead) this.add(part);
			this.lead = [];
			this.voicedLength = this.pieceLength;
			this.options.onEvent({ type: "speech" });
		} else {
			// Past the tail nothing is kept but the newest moment: a voice is noticed only after it began.
			if (voiced) {
				if (this.silence >= LONG_PAUSE && this.options.mode === "conversation") this.goOn(this.missed(true) ?? joined(this.lead));
				else for (const part of this.lead) this.add(part);
				this.lead = [];
				this.quiet = [];
				this.add(samples);
			} else if (this.silence < TAIL) this.add(samples);
			else {
				this.keepLead(samples);
				if (this.options.mode === "conversation") this.quiet.push(samples);
			}
			if (voiced) {
				this.silence = 0;
				this.voicedLength = this.pieceLength;
			} else {
				this.silence = this.silence === 0 ? DETECTOR_LAG + samples.length : this.silence + samples.length;
			}
		}
		this.advance();
	}

	/** Held to talk: while on, no pause ends the turn; letting go ends it at once. */
	hold(on: boolean): void {
		if (this.holding === on) return;
		this.holding = on;
		if (!on && !this.closed) void this.settle().then(() => this.endTurn(true), this.options.onError);
	}

	/** What was heard was not the person: the room's own voice from the loudspeaker. */
	drop(): void {
		this.reset();
	}

	/** They had only paused: their last turn was not over yet. */
	wentOn(): void {
		this.learned = Math.min(MOST_PATIENCE, this.learned + MORE_PATIENCE);
	}

	/** Asked for in the call itself, which counts at once, whatever Settings say. */
	giveTime(on: boolean): void {
		this.moreTime = on;
	}

	private get patience(): number {
		return (this.moreTime ? Math.max(MORE_TIME, this.chosen) : this.chosen) * this.learned;
	}

	/** Dictation is done: every word up to now goes out. */
	async finish(): Promise<void> {
		await this.settle();
		if (this.closed) return;
		const text = joinHeard(this.before, this.words);
		this.reset();
		this.options.onEvent({ type: "final", text: this.written(text) });
	}

	close(): void {
		this.closed = true;
		this.reset();
	}

	private keepLead(samples: Float32Array): void {
		this.lead.push(samples);
		let kept = this.lead.reduce((sum, part) => sum + part.length, 0);
		while (this.lead.length > 1 && kept - this.lead[0].length >= LEAD) kept -= this.lead.shift()!.length;
	}

	private add(samples: Float32Array): void {
		this.piece.push(samples);
		this.pieceLength += samples.length;
	}

	/** They went on after a long pause: `sound` is where. */
	private goOn(sound: Float32Array): void {
		this.wentOnAt = { at: this.pieceLength, ...(this.settled ? { words: countWords(this.words) } : {}) };
		this.add(sound);
	}

	/**
	 * The sound of a pause from where something in it was as loud as a word, up
	 * to where that ends. A short word in poor sound isn't always noticed as a
	 * voice, and a lost word is worse than hearing a cough once more. When the
	 * voice `goesOn`, everything from there on belongs to it.
	 */
	private missed(goesOn = false): Float32Array | null {
		if (this.quiet.length === 0) return null;
		const sound = joined(this.quiet);
		const enough = Math.max(...loudness(joined(this.piece))) * MISSED_LOUD;
		const loud = loudness(sound).flatMap((level, at) => (level > enough ? [at] : []));
		const first = loud.findIndex((at, n) => loud[n + MISSED_FRAMES - 1] - at < MISSED_FRAMES * 3);
		if (first < 0) return null;
		const from = Math.max(0, loud[first] * FRAME - LEAD / 2);
		return goesOn ? sound.slice(Math.min(from, Math.max(0, sound.length - LEAD))) : sound.slice(from, (loud.at(-1)! + 1) * FRAME + LEAD / 2);
	}

	private get settled(): boolean {
		return this.heardLength >= this.voicedLength;
	}

	/** The words as a person writes them. */
	private written(all: string): string {
		return asWritten(all, { commands: this.options.mode === "dictation" });
	}

	/**
	 * The words so far, as they are shown. In a conversation numbers stay words
	 * until the turn is over: the page tells its own voice by them, and "4,500"
	 * is too little to know four misheard words by.
	 */
	private soFar(all: string): string {
		// Without a new word nothing is being gone on with: a noise takes no written number apart.
		return this.options.mode === "dictation" ? asWritten(all, { commands: true, open: this.words !== "" }) : withWholeWords(all);
	}

	private show(text: string): void {
		if (text === this.shown) return;
		this.shown = text;
		this.options.onEvent({ type: "partial", text });
	}

	private advance(): void {
		if (this.closed || this.hearing || !this.begun) return;
		if (!this.settled) {
			if (this.silence > 0 || this.pieceLength - this.heardLength >= this.step) void this.listen();
			return;
		}
		const all = joinHeard(this.before, this.words);
		if (this.options.mode === "conversation" && !this.holding && this.words && this.silence > 0 && this.bareLength !== this.voicedLength) {
			// Only what sounds finished can turn out not to be.
			if (pauseThatEnds(all) < WAITS.hanging[0]) return void this.listenBare();
			this.bare = "";
			this.bareLength = this.voicedLength;
		}
		if (this.wentOnAt && this.silence > 0) {
			const { at, words } = this.wentOnAt;
			this.wentOnAt = null;
			if (words === undefined || countWords(this.bare || this.words) <= words) return void this.listenBehind(at, words);
		}
		if (this.options.mode === "conversation" && !this.holding && this.silence >= ms(pauseThatEnds(all, this.patience, this.bare))) {
			const missed = ["hanging", "trailing"].includes(endingWith(all, this.bare)) ? this.missed() : null;
			this.quiet = [];
			if (missed) {
				this.goOn(missed);
				this.voicedLength = this.pieceLength;
				return void this.listen();
			}
			this.endTurn();
			return;
		}
		this.tellSoon(all);
		const pause = this.options.mode === "dictation" ? DICTATION_PIECE_PAUSE : LONG_PIECE_PAUSE;
		const mayClose = this.options.mode === "dictation" || this.pieceLength >= LONG_PIECE;
		if ((mayClose && this.silence >= pause) || this.pieceLength >= LONGEST_PIECE) this.closePiece(all);
	}

	private tellSoon(all: string): void {
		if (this.options.mode !== "conversation" || this.holding || !this.words || this.silence < ms(SOON) || this.bareLength !== this.voicedLength) return;
		if (!["question", "asking", "raised"].includes(endingWith(all, this.bare)) || pauseThatEnds(all, this.patience, this.bare) < SOON + SOON_AHEAD) return;
		const text = this.written(all);
		if (text === this.toldSoon || !mayBegin(text)) return;
		this.toldSoon = text;
		this.options.onEvent({ type: "soon", text });
	}

	private closePiece(all: string): void {
		// Read while the person thinks: nothing of it waits for a next word any more.
		if (this.options.mode === "dictation") this.show(this.written(all));
		this.before = all;
		this.words = "";
		this.generation++;
		this.piece = [];
		this.wentOnAt = null;
		this.pieceLength = this.voicedLength = this.heardLength = this.bareLength = 0;
		// The next piece waits for a voice again, but the turn goes on.
		if (this.options.mode === "dictation") {
			this.begun = false;
			this.silence = 0;
		}
	}

	/** `now`: they said themselves that they are done. */
	private endTurn(now = false): void {
		if (this.closed) return;
		const heard = joinHeard(this.before, this.words);
		const ending = endingWith(heard, this.bare);
		// The word that the silence made up was never said.
		const text = !now && ending === "hanging" && endingOf(heard) !== "hanging" ? joinHeard(this.before, this.bare) : heard;
		const rest = now ? 0 : Math.max(0, Math.round(quietBeforeVoice(heard, this.patience, this.bare) - (this.silence * 1000) / LISTENING_RATE));
		this.reset();
		if (text && !now) this.learned = Math.max(1, this.learned - LESS_PATIENCE);
		// The recogniser puts a full stop also behind "the names of".
		const open = !now && (ending === "hanging" || ending === "trailing") ? text.replace(/\.$/, "") : text;
		this.options.onEvent({ type: "turn", text: this.written(open), ...(rest ? { rest } : {}), ...(now && ending === "hanging" ? { open: true as const } : {}) });
	}

	private reset(): void {
		this.generation++;
		this.lead = [];
		this.quiet = [];
		this.wentOnAt = null;
		this.piece = [];
		this.pieceLength = this.voicedLength = this.heardLength = this.bareLength = this.silence = 0;
		this.begun = false;
		this.before = this.words = this.shown = this.bare = this.toldSoon = "";
	}

	/** Every sound with a voice in it has been heard as words. */
	private async settle(): Promise<void> {
		while (!this.closed && (this.hearing || (this.begun && !this.settled))) await (this.hearing ?? this.listen());
	}

	/** Hears the piece once more, cut where the voice stopped. */
	private listenBare(): void {
		const generation = this.generation;
		const length = this.voicedLength;
		this.hearing = this.hears(this.options.hear(untilQuiet(joined(this.piece).subarray(0, length))), (words) => {
			if (generation !== this.generation) return;
			this.bare = words.trim();
			this.bareLength = length;
		});
	}

	/**
	 * Hears only what was said behind a long pause. In the whole piece the
	 * recogniser at times leaves out a short word there: "Please send it to",
	 * three seconds, "Anna" stayed "Please send it to."
	 */
	private listenBehind(from: number, before?: number): void {
		const generation = this.generation;
		const length = this.pieceLength;
		this.hearing = this.hears(this.options.hear(joined([joined(this.piece).subarray(from), new Float32Array(AFTER)])), (heard) => {
			// Someone who already speaks again is heard whole first.
			if (generation !== this.generation) return;
			if (this.voicedLength > length) { this.wentOnAt ??= { at: from, words: before }; return; }
			const words = heard.trim();
			if (["hum", "nothing"].includes(endingOf(words))) return;
			// It was there after all, only not without its silence.
			const has = (text: string) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).includes(lastWord(words)!);
			// Among its neighbours a word is heard better than alone.
			const said = before !== undefined && countWords(this.words) > before && !MADE_UP.has(lastWord(this.words)!);
			if (said) { this.bare = ""; return; }
			if (has(this.words)) { if (!has(this.bare)) this.bare = ""; return; }
			const first = withoutOverlap(this.bare || this.words, words);
			const open = endingOf(first) === "hanging";
			this.before = joinHeard(this.before, open ? first.replace(/[.!?]+$/, "") : first);
			const start = words.split(/\s/)[0];
			const small = open && start !== "I" && HANGING.has(start.toLowerCase());
			this.words = small ? words.charAt(0).toLowerCase() + words.slice(1) : words;
			this.piece = [joined(this.piece).slice(from)];
			this.pieceLength -= from;
			this.voicedLength -= from;
			this.heardLength = length - from;
			this.bare = "";
			this.bareLength = 0;
			this.show(this.soFar(joinHeard(this.before, this.words)));
		});
	}

	/** One hearing at a time; then on with what came meanwhile. */
	private hears(hearing: Promise<string>, take: (words: string) => void): Promise<void> {
		return hearing.then(take).catch((error) => {
			this.closed = true;
			this.options.onError(error as Error);
		}).finally(() => {
			this.hearing = null;
			this.advance();
		});
	}

	private listen(): Promise<void> {
		const generation = this.generation;
		const length = this.pieceLength;
		const started = performance.now();
		this.hearing = this.hears(this.options.hear(joined([...this.piece, new Float32Array(AFTER)])), (words) => {
			if (generation !== this.generation) return;
			this.step = Math.max(STEP, ms((performance.now() - started) * 1.5));
			this.words = words.trim();
			this.heardLength = length;
			this.show(this.soFar(joinHeard(this.before, this.words)));
		});
		return this.hearing;
	}
}
