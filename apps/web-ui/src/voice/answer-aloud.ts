import type { SpokenLanguage } from "../../../web-server/src/voice-language";
import { linesToRead } from "./read-aloud-lines";
import { plain } from "./spoken-lines";
import { cleanForSpeech, NO_MARK, SentenceSplitter, type Spoken } from "./spoken-text";
import { withoutPlaces } from "../../../web-server/src/file-place";

/**
 * Which part of an answer a conversation says. The AI is asked to begin with a
 * few sentences for the ear and to put a table, a list or a long text below
 * them (spoken-message.ts); not every AI does, so the page decides by what
 * comes. Read whole: a short answer in plain sentences, and whatever was asked
 * for to be heard, such as a story. Else the beginning, then where the rest is; "read it to me" or "go on" says the rest too.
 * The rest stands in the chat (call-fold.ts) only where it is made for the eye: a table, a list, code, or a text of some
 * length. A few more sentences make no sense there without their beginning, so they stay with the call's words.
 */

type Shown = "table" | "list" | "code" | "rest";
const WHERE: Record<SpokenLanguage, Record<Shown, string>> = {
	en: { table: "The table is in the chat.", list: "The list is in the chat.", code: "The code is in the chat.", rest: "The rest is in the chat." },
	de: { table: "Die Tabelle steht im Chat.", list: "Die Liste steht im Chat.", code: "Der Code steht im Chat.", rest: "Der Rest steht im Chat." },
	fr: { table: "Le tableau est dans le chat.", list: "La liste est dans le chat.", code: "Le code est dans le chat.", rest: "La suite est dans le chat." },
	es: { table: "La tabla está en el chat.", list: "La lista está en el chat.", code: "El código está en el chat.", rest: "El resto está en el chat." },
};

/** Asked once in a conversation: "the rest is in the chat" alone leaves people wondering what to do. */
export const WANT_IT: Record<SpokenLanguage, string> = { en: "Do you want to hear it?", de: "Willst du es hören?", fr: "Tu veux l'entendre ?", es: "¿Quieres oírlo?" };

/** Said before that question where the rest is too little to be shown. */
const MORE: Record<SpokenLanguage, string> = { en: "There is a little more.", de: "Es gibt noch etwas mehr.", fr: "Il y a encore un peu plus.", es: "Hay un poco más." };

/** The answer says itself where to look. */
const POINTS_THERE = /(?<!\p{L})(?:below|in the chat|on (?:the|your) screen|im Chat|unten|auf dem Bildschirm|dans le chat|ci-dessous|à l['’]écran|en el chat|abajo|en la pantalla)(?!\p{L})/iu;

/** Said by then, the end of a paragraph is the end of what is said: about a quarter of a minute. */
const ENOUGH_SENTENCES = 3;
const ENOUGH_WORDS = 45;
/** In a paragraph that never ends, the end of a sentence is, after this many. */
const MOST_WORDS = 65;
/** So little left is said too: "the rest is in the chat" would be as long. */
const LITTLE = 16;
/** A plain text this long is something to read, such as a letter it wrote. */
const LONG = 60;
/** The question an answer closes with is for the person, wherever the rest is. */
const QUESTION_WORDS = 25;

/** A list as short as this is said with the rest of a short answer. */
const LIST_ITEMS = 5;
const LIST_WORDS = 25;

const count = (text: string) => text.split(/\s+/).filter(Boolean).length;

const FENCE = /^\s*(?:`{3,}|~{3,})/;
const TABLE = /^\s*\|/;
const LIST = /^\s*(?:[-*+•]|\d{1,3}[.)])\s+/;
const HEADING = /^\s{0,3}#{1,6}\s|^\s*(?:\*\*|__)[^*_]+(?:\*\*|__):?\s*$/;
const RULE = /^\s*(?:[-*_]\s*){3,}$/;
const FORMULA = /^\s*(?:\$\$|\\\[)/;
/** What a line is can't be told yet: it may still become a list, a heading, a table or a rule. */
const UNTOLD = /^\s*(?:$|[#|`~$\\_*+•-]|\d{1,3}[.)]?\s*$|>)/;

type Kind = "text" | "blank" | "heading" | Exclude<Shown, "rest">;
function kindOf(line: string): Kind {
	if (!line.trim() || RULE.test(line)) return "blank";
	if (FENCE.test(line) || FORMULA.test(line)) return "code";
	if (TABLE.test(line)) return "table";
	// A table without its outer bars, by the bars between its cells.
	if (/\S \| \S.*\S \| \S/.test(line)) return "table";
	if (HEADING.test(line)) return "heading";
	return LIST.test(line) ? "list" : "text";
}

export class AnswerAloud {
	private readonly splitter = new SentenceSplitter(() => this.language() === "de");
	/** Everything written so far, and how much of it was looked at. */
	private raw = "";
	private at = 0;
	private finished = false;
	/** The line being written is plain text and goes out as it comes. */
	private within = false;
	private fenced = false;
	private words = 0;
	private sentences = 0;
	/** The items of a list, until it is clear that they are few enough to be said. */
	private listed: Spoken[] = [];
	/** Enough was said: these wait until it is clear whether they are the end or the beginning of more. */
	private held: Spoken[] = [];
	private full = false;
	/** Where the part that isn't said begins; -1 while there is none. The person was told of it. */
	private restAt = -1;
	private told = false;
	/** What isn't said is plain text so far, and whether it is long enough to be shown is known at its end. */
	private plainRest = false;
	/** The person asked for all of it. */
	private everything = false;
	/** What went to the voice, and how many of them it began: one that was talked over can go on. */
	private given: Spoken[] = [];
	private begun = 0;
	/** The first of them that had no sound; -1 while none was lost. */
	private missedAt = -1;

	/** `offers`: it asks whether to read what it left out, the first time. */
	constructor(private readonly language: () => SpokenLanguage, private offers = false) {}

	/** A new answer comes. `whole`: all of it is for the ear. */
	reset(whole = false): void {
		this.splitter.reset();
		this.raw = "";
		this.at = this.words = this.sentences = this.begun = 0;
		this.restAt = this.missedAt = -1;
		this.held = [];
		this.listed = [];
		this.given = [];
		this.finished = this.within = this.fenced = this.full = this.told = this.plainRest = false;
		this.everything = whole;
		this.last = "";
	}

	/** The next words of the answer, and what of it is to be said now. */
	push(delta: string): Spoken[] {
		this.raw += delta;
		this.finished = false;
		return this.give(this.look(false));
	}

	/** The answer, or this part of it, is written. */
	flush(): Spoken[] {
		if (this.finished) return [];
		const out = this.look(true);
		this.finished = true;
		this.within = false;
		this.closeText(out);
		this.closeList(out);
		if (this.held.length > 0 && !this.told) {
			// It was the end after all.
			out.push(...this.held);
			this.held = [];
			this.restAt = -1;
		}
		if (this.plainRest && !this.everything && count(this.left) >= LONG) this.sayWhere("rest", out);
		const asks = this.told && !this.everything ? this.closingQuestion() : null;
		if (asks) out.push({ text: asks });
		else if (this.offers && this.told && !this.everything) {
			this.offers = false;
			if (this.plainRest) out.push({ text: MORE[this.language()] });
			out.push({ text: WANT_IT[this.language()] });
		}
		return this.give(out);
	}

	/** The part that isn't said, or nothing. */
	private get left(): string {
		return this.restAt >= 0 && this.told ? this.raw.slice(this.restAt).trim() : "";
	}

	/** The part that is shown, or nothing, with the line that leads to it: "Here are the three:". A sentence or two before it belong to what was said. */
	get toRead(): string {
		if (!this.left || this.plainRest) return "";
		const lines = this.raw.slice(this.restAt).split("\n"), first = lines.findIndex((line) => !["text", "blank"].includes(kindOf(line)));
		const loose = lines.slice(0, first).join("\n"), from = this.restAt + (first > 0 && count(loose) < LONG ? loose.length : 0);
		const lead = /(?:^|\n)[^\n]*:[*_]*\s*$/.exec(this.raw.slice(0, from));
		return `${lead?.[0] ?? ""}${this.raw.slice(from)}`.trim();
	}

	/** Not a word of it came. */
	get empty(): boolean {
		return this.raw.trim() === "";
	}

	/** What of this text, the answer as the chat shows it, never came here: a page that lost its connection gets the rest from the server in one piece. */
	missing(answer: string): string {
		// Where an answer stands in a file is for the eye.
		const shown = withoutPlaces(answer);
		const known = this.raw.trimEnd();
		return shown.length > this.raw.length && shown.startsWith(known) ? shown.slice(known.length) : "";
	}

	/** The voice begins with this one. */
	begins(text: string): void {
		const at = this.given.findIndex((piece, index) => index >= this.begun && piece.text === text);
		if (at >= 0) this.begun = at + 1;
	}

	/** The next one couldn't be said. */
	misses(): void {
		if (this.missedAt < 0) this.missedAt = this.begun;
	}

	/** Something of it can still be said: the part it left out, or what the voice was stopped in (`stopped`). */
	hasMore(stopped: boolean): boolean {
		return (this.restAt >= 0 && this.told) || (stopped && this.given.length > 0 && (this.missedAt >= 0 || (this.begun > 0 && this.begun < this.given.length)));
	}

	/** What hasMore promises, as lines to say; from here on nothing is left out. `stopped`: the voice was, so the sentence it was in comes again. */
	more(stopped: boolean): Spoken[] {
		const where = [...Object.values(WHERE[this.language()]), ...Object.values(WANT_IT), ...Object.values(MORE)];
		const again = stopped ? this.given.slice(this.missedAt >= 0 ? this.missedAt : Math.max(0, this.begun - 1)).filter((piece) => !where.includes(piece.text)) : [];
		const from = this.restAt;
		this.everything = true;
		this.restAt = -1;
		this.held = [];
		this.listed = [];
		let lines: Spoken[] = [];
		if (from >= 0) {
			// The line still being written follows by itself, once it is whole.
			if (!this.finished) {
				this.at = Math.max(from, this.raw.lastIndexOf("\n") + 1);
				this.within = false;
				this.splitter.reset();
			}
			lines = linesToRead(this.raw.slice(from, this.at), this.language()).lines;
			// "The table is in the chat" was the last thing said.
			if (lines.length > 1 && POINTS_THERE.test(lines[0].text)) lines.shift();
		}
		this.given = [];
		this.begun = 0;
		this.missedAt = -1;
		return this.give([...again, ...lines]);
	}

	private give(pieces: Spoken[]): Spoken[] {
		this.given.push(...pieces);
		return pieces;
	}

	private look(done: boolean): Spoken[] {
		const out: Spoken[] = [];
		for (;;) {
			const end = this.raw.indexOf("\n", this.at);
			const line = this.raw.slice(this.at, end < 0 ? undefined : end + 1);
			if (!line) break;
			if (!this.within) {
				// Marks at its beginning may still turn into something that isn't read.
				if (end < 0 && !done && (this.fenced || UNTOLD.test(line) || line.trim().length < 3)) break;
				// "42. That includes the children.": a number the answer begins with, and no list.
				const number = this.fenced || this.raw.slice(0, this.at).trim() ? 0 : Number(/^\s*(\d{1,3})[.)]\s/.exec(line)?.[1] ?? 0), next = end < 0 ? "" : this.raw.slice(end + 1).trimStart();
				// Only the line after it tells: "2. Milk" with "3. Eggs" behind it is a list all the same.
				if (number > 1 && !done && !/^(?:\d{1,3}[.)]\s|\D|\d{1,3}[^\d.)]|\d{4})/.test(next)) break;
				const answers = number > 1 && Number(/^(\d{1,3})[.)]\s/.exec(next)?.[1]) !== number + 1;
				const kind = this.fenced ? "code" : answers ? "text" : kindOf(line);
				if (kind === "code" && FENCE.test(line)) this.fenced = !this.fenced;
				if (kind === "list" && !this.everything && this.reads(line, end >= 0 || done, out)) {
					if (end < 0 && !done) break;
					this.at += line.length;
					continue;
				}
				if (kind === "blank") {
					this.at += line.length;
					if (this.listed.length === 0) this.paragraphEnds(out);
					continue;
				}
				if (kind !== "text" && !(this.everything && (kind === "list" || kind === "heading"))) {
					this.shown(kind, out);
					this.at += line.length;
					continue;
				}
				this.closeList(out);
				if (answers) this.splitter.push(NO_MARK);
			}
			this.take(line, out);
			this.within = end < 0;
		}
		return out;
	}

	private take(line: string, out: Spoken[]): void {
		// Below the part that is said everything is only for the eye.
		if (this.told && !this.everything) { this.at += line.length; return; }
		// A sentence at a time, to know where the rest begins. "angebot.docx" has none of its ends in it.
		for (const part of line.match(/(?:[^.!?…]|[.!?…](?=[\p{L}\p{N}]))*(?:[.!?…]+\s*|$)/gu)?.filter(Boolean) ?? [line]) {
			this.at += part.length;
			for (const piece of this.splitter.push(part)) this.say(piece, out);
		}
	}

	private say(marked: Spoken, out: Spoken[]): void {
		const piece = { ...marked, text: marked.text.replace(NO_MARK, "") };
		if (this.everything) { out.push(piece); return; }
		if (this.told) return;
		if (this.full) {
			this.held.push(piece);
			if (this.held.reduce((sum, one) => sum + count(one.text), 0) > LITTLE) {
				this.told = this.plainRest = true;
				this.held = [];
			}
			return;
		}
		out.push(piece);
		this.words += count(piece.text);
		if (piece.clause) return;
		this.sentences++;
		if (this.words >= MOST_WORDS) this.enough(this.at - this.splitter.waiting);
	}

	/** Nothing more is said, unless only a few words follow. */
	private enough(restAt: number): void {
		this.full = true;
		this.restAt = restAt;
	}

	private closeText(out: Spoken[]): void {
		const text = this.splitter.flush();
		if (text) this.say({ text }, out);
	}

	private paragraphEnds(out: Spoken[]): void {
		this.closeText(out);
		if (!this.full && !this.told && !this.everything && (this.sentences >= ENOUGH_SENTENCES || this.words >= ENOUGH_WORDS)) this.enough(this.at);
	}

	/** Whether this item of a list may still be said: a list of a few words is part of a short answer. */
	private reads(line: string, whole: boolean, out: Spoken[]): boolean {
		if (this.told || this.full || this.words >= ENOUGH_WORDS) return false;
		this.closeText(out);
		const text = cleanForSpeech(line);
		if (this.listed.length === 0) this.listAt = this.at;
		if (this.listed.length === LIST_ITEMS || this.listed.reduce((sum, one) => sum + count(one.text), count(text)) > LIST_WORDS) return false;
		if (whole && text) this.listed.push({ text: /[.!?:;,]$/.test(text) ? text : `${text}.`, pause: 0.3 });
		return true;
	}
	private listAt = 0;

	private closeList(out: Spoken[]): void {
		for (const item of this.listed) this.say(item, out);
		this.listed = [];
	}

	/** Something for the eye begins here. A heading over the very first words is only skipped. */
	private shown(kind: Exclude<Kind, "text" | "blank">, out: Spoken[]): void {
		this.closeText(out);
		const from = kind === "list" && this.listed.length > 0 ? this.listAt : this.at;
		if (kind === "list") this.listed = [];
		else this.closeList(out);
		if (this.everything) {
			if (kind !== this.last) out.push({ text: WHERE[this.language()][kind as Shown] });
			this.last = kind;
			return;
		}
		if ((this.told && !this.plainRest) || (kind === "heading" && this.words === 0)) return;
		const was = this.full;
		if (this.restAt < 0) this.restAt = from;
		this.sayWhere(kind === "heading" || was ? "rest" : kind, out);
	}
	private last = "";

	private sayWhere(what: Shown, out: Spoken[]): void {
		this.told = true;
		this.plainRest = false;
		this.held = [];
		if (!POINTS_THERE.test(out.at(-1)?.text ?? this.given.at(-1)?.text ?? "")) out.push({ text: WHERE[this.language()][what] });
	}

	/** "Shall I book it?" under a list: unheard, both would wait for each other. */
	private closingQuestion(): string | null {
		const last = this.raw.trim().split(/\n\s*\n/).at(-1)!;
		if (!/\?["'”’)*_]*$/.test(last) || this.raw.trimEnd().length - last.length < this.restAt || kindOf(last) !== "text" || last.includes("\n")) return null;
		const question = linesToRead(last, this.language()).lines.map((line) => line.text).join(" ").match(/[^.!?]+[.!?]+/g)?.at(-1)?.trim() ?? "";
		return question && count(question) <= QUESTION_WORDS ? question : null;
	}
}

const leftOf = new Map<string, string>();
/** What of an answer a call shows, by its text alone. Asked again with every redraw of a chat, so the last ones are kept. */
export function partToRead(text: string): string {
	const known = leftOf.get(text);
	if (known !== undefined) return known;
	const aloud = new AnswerAloud(() => "en");
	aloud.push(text);
	aloud.flush();
	const left = aloud.toRead;
	if (leftOf.size > 200) leftOf.clear();
	leftOf.set(text, left);
	return left;
}

/** The answer without that part, and without the marks of where a thing stands in a file. */
export function partHeard(text: string): string {
	const left = partToRead(text);
	return withoutPlaces(left ? text.slice(0, text.lastIndexOf(left)).trimEnd() : text);
}

/** What people tell each other rather than hand over, and the words that ask for it to be said. With a word for writing it is meant to be read. */
const TOLD = /\b(?:stor(?:y|ies)|(?:fairy)?tales?|jokes?|poems?|riddles?|anecdotes?|geschichten?|marchen|witze?|gedichte?|ratsel|anekdoten?|histoires?|contes?|blagues?|poemes?|devinettes?|historias?|cuentos?|chistes?|poemas?|adivinanzas?)\b/;
const TELLS = /\b(?:tell|recite|hear|erzahl\w*|horen|racont\w*|entendre|cuenta\w*|contar\w*|recita\w*|oir)\b/;
const READS = /\bread (?:(?:it|that|this|them) )?(?:to )?(?:me|us|aloud|out)\b|\bread .+ (?:to (?:me|us)|aloud|out loud)\b|\blies .*\bvor(?: bitte)?$|\bvorlesen\b|\blis (?:moi|nous)\b|\blee(?:me|nos)\b/;
const WRITES = /\b(?:write|draft|send|mail|email|schreib\w*|schick\w*|ecri\w*|envoi\w*|escrib\w*|envia\w*)\b/;
/** "Tell me a story", "read me the letter": the answer is said to its end. */
export function asksToHear(text: string): boolean {
	const words = plain(text);
	return READS.test(words) || (TOLD.test(words) && TELLS.test(words) && !WRITES.test(words));
}

const READ_ON = /^(?:(?:okay|ok|yes|please|and|so|now|can you|could you|would you|ja|bitte|und|dann|kannst du|oui|et|alors|tu peux|peux tu|si|y|puedes) )*(?:read (?:it|that|this|them|the (?:rest|list|table|whole thing|plan|answer|text|draft|code|recipe|letter|mail|email))(?: (?:out|aloud|to me|out loud|all|on))*|read (?:on|out|aloud|more|all of it|everything|me (?:the rest|the list|the table|all of it))(?: (?:to me|please))*|go on(?: reading)?|continue(?: reading)?|carry on(?: reading)?|keep (?:going|reading)|(?:tell|give) me (?:(?:all )?the (?:rest|details|whole thing)|more|everything)|(?:i want to|i d like to|let me) hear (?:it|the (?:rest|details|list|table)|everything|more)|(?:the|what s the|what is the) (?:rest|details)|what are the details|what do you mean(?: (?:by|with))? (?:the )?(?:rest|list|table) is (?:in the chat|on (?:the|your|my) screen)|(?:weiter|mach weiter|lies weiter|weiterlesen|weiter lesen|vorlesen|fahr fort)|(?:lies|leas|les|dies) (?:(?:es|ist|das|mir|sie|ihn|alles|den rest|die liste|die tabelle|den plan|den text|bitte) )*vor|these four|den rest(?: auch)?|(?:sag|erzahl|nenn) mir (?:den rest|(?:die )?(?:details|einzelheiten)|mehr|alles)|ich (?:will|mochte) (?:es|den rest|alles) horen|was meinst du mit der rest steht (?:im chat|auf dem bildschirm)|(?:continue|poursuis|lis)(?: (?:la suite|le reste|la liste|le tableau|le moi|moi|tout|ca|a haute voix))*|la suite|(?:dis|donne) moi (?:la suite|le reste|les details|tout)|(?:sigue|continua)(?: leyendo)?|lee(?:lo|la|melo|mela)?(?: (?:el resto|la lista|la tabla|todo|lo demas|en voz alta))*|el resto|(?:dime|dame|cuentame) (?:el resto|los detalles|mas|todo))(?: (?:actually|then|instead|now|eigentlich|doch|jetzt|en fait|maintenant|ahora|please|bitte|s il te plait|por favor|for me))*$/;
/** "Read it to me", "go on": what the voice left out, or was stopped in. */
export const asksToReadOn = (text: string): boolean => READ_ON.test(plain(text));
