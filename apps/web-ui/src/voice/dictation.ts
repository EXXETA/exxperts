import { isTouchScreen } from "../platform";
import { focusBox } from "./phone-voice";
import { DictatedText } from "./dictated-text";
import type { Field } from "./fields";
import { Levels } from "./levels";
import { openMicrophone, unsettled, type Heard, type Microphone, type VoiceFailure } from "./microphone";
import { guessLanguage, type SpokenLanguage } from "../../../web-server/src/voice-language";

/**
 * Dictation: speech becomes text in the message box or another field, at the
 * caret, while it is being said. Nothing is sent and nothing is answered
 * aloud; the text is the person's to correct before it goes.
 *
 * The box stays theirs too: what they type or correct meanwhile is kept, and
 * the words go on behind it (dictated-text.ts).
 */

/** Where the words go: what stood before and after the caret when it began, and what was selected and goes. */
export type Place = { before: string; after: string; replaced?: string; /** The words go on from ones that stand already: their first letter is as it should be. */ goesOn?: boolean };

/**
 * Words a sentence often begins with that are never a name or a German noun.
 * German "Sie" and "Ihr" are missing on purpose: written to the person, they
 * keep their capital anywhere.
 */
export const SMALL_WORDS: Record<SpokenLanguage, string> = {
	en: "a about after all also although an and any are as at because been before both but by could did do does each every everybody everyone everything few for from had has have he her here his how however if in instead into is it its just let many maybe more most my no nobody not nothing now of on once one only or our perhaps please she should since so some somebody someone something soon such than thank thanks that the their them then there therefore these they this those though to today together tomorrow too under unless until was we were what whatever when where whether which while who whose why with within without would yes yesterday yet you your",
	de: "aber alle allerdings alles als also am an andere auch auf aus außerdem bei beim bis bisher da dabei dafür daher damit danach danke dann daran darüber darum das dass davon dazu dein deine dem den denn der des deshalb dich die dies diese diesem diesen dieser dieses dir doch dort du durch ein eine einem einen einer eines einige er es etwas euch euer eure falls für ganz gegen genau gestern gibt habe haben hat hast heute hier hinter ich im immer in ins ist ja jede jeder jedes jetzt jemand kann kannst kein keine können könnten man manchmal mein meine meinen meiner mich mir mit müssen nach nachdem natürlich neben nein nicht nichts nie niemand noch nun nur ob obwohl oder ohne schon sehr seid seit sich sind so sobald sollen sollten sondern sonst statt trotzdem über um und uns unser unsere unter viele vielleicht vom vor war waren warum was wegen weil welche welcher welches wenn wer werden wie wieder wir wird wo wobei wohin wurde zu zuerst zum zur zusammen zwar zwischen",
	fr: "à afin ainsi alors après au aucun aucune aujourd'hui aussi autour aux avant avec avez avons bien car ce cela celle celui ces cet cette ceux chaque chez combien comme comment dans de demain depuis des donc du elle elles en encore enfin ensuite entre es est et était eux hier ici il ils je jusque la le les leur leurs lorsque lui ma mais malgré même merci mes moi moins mon ne ni non nos notre nous on ont or où ou oui par parce parfois pas pendant peut peux plus plusieurs pour pourquoi pouvez pouvons presque puis puisque quand que quel quelle quelles quelqu'un quelque quelques quels qui quoi sa sans se selon ses seulement si son sont sous sur ta tes toi ton toujours tous tout toute toutes très trop tu un une vers voici voilà vos votre vous",
	es: "a ahora al algo alguien algún alguna algunas algunos allí antes aquel aquella aquí así aunque ayer bajo bien cada casi como cómo con contra cual cuál cuando cuándo cuánto de debe del desde después donde dónde durante e él el ellas ellos en entonces entre era es esa esas ese eso esos esta está están estamos estas este esto estos estoy fue gracias ha había hace hacia han hasta hay he hemos hoy la las le les lo los luego mañana más me mi mientras mis muchas mucho muchos muy nada nadie ni ningún ninguna no nos nosotras nosotros nuestra nuestro nunca o os otra otro para pero poco podemos por porque primero pues puede puedes que qué quién quien quiero se según ser si sí siempre sin sobre solo sólo somos son soy su sus también tampoco tan tanto te tengo tenemos ti tiene tienen toda todas todavía todo todos tu tus un una unas uno unos usted ustedes vamos y ya yo",
};
const NEVER_NAMES = new Set(Object.values(SMALL_WORDS).join(" ").split(" "));
/** Small in one of the other languages, a noun in German: "Mais" is corn there. */
const NOUNS_IN_GERMAN = new Set(["all", "car", "mais", "not", "ton"]);
/** "La Rochelle", "El Prado", "Da Vinci": with a capital behind it, the small word may belong to a name. */
const OPENS_NAMES = /^(?:(?:Al|Da|De|Del|Des|Di|Do|Du|El|L[ae]s?|Los)[ -]\p{Lu}|[DL]['’]\p{Lu}|Den Haag|The Hague)/u;
/** One word with a capital and what may follow it; "IT", "A4", "A. Meier" and "In-Ear" are something else. */
const FIRST_WORD = /^(\p{Lu}\p{Ll}*(?:['’]\p{Ll}+)?)(?=$|[\s,;:…!?]|\.(?:\s|$)|-\p{Ll})/u;

const listed = (words: string) => new Set(words.trim().split(/\s+/));
/** These keep their capital in the middle of an English sentence, and first names, towns and countries in any. */
const ENGLISH_CAPITALS = listed(`i monday tuesday wednesday thursday friday saturday sunday january february march april may june july august september october november december
	english german french spanish swiss italian austrian dutch portuguese polish russian turkish greek chinese japanese korean indian american british scottish irish european african asian canadian australian brazilian mexican swedish danish norwegian finnish hungarian czech ukrainian arabic hebrew latin
	christmas easter halloween thanksgiving ramadan hanukkah mr mrs ms miss dr sir god internet google microsoft github exxperts claude`);
const NAMES = listed(`adam alex alexander alexandra alice amy ana andrea andreas andrew angela anna anne antonio anja barbara ben benjamin bernd bob brian bruno carla carlos carmen caroline catherine charles charlotte chris christian christina christine christoph claire claudia daniel daniela david diana diego elena elias elisabeth elizabeth emil emily emma eric erik eva fabian felix fernando florian francisco frank franz frederic gabriel george giulia hans hannah heinz helen helena henry isabel isabelle ivan jack jacob jakob james jan jana jane jean jennifer jessica joan joana john jonas jonathan jorge jose josé joseph juan julia julian julie julien karin karl kate katharina kevin klaus lara laura lea lena leo leon linda lisa louis louise luca lucas lucia lucy luis lukas marc marco marcel margaret maria marie marina mario markus marta martha martin martina mary matthias max maya mia michael michel michelle miguel mike monika moritz nadia natalie nicolas nicole nina noah nora olga oliver olivia oscar pablo pascal patricia patrick paul paula pedro peter petra philip philipp philippe pierre rachel ralph raphael rebecca richard robert roland ruth sabine sam samuel sandra sara sarah sebastian silvia simon simone sofia sonja sophia sophie stefan stefanie stephan stephen steve susan susanne sven sylvie teresa theo thomas tim tina tobias tom tony ursula valerie vanessa vera victor victoria walter werner william wolfgang yves
	amsterdam athens athen athènes atenas barcelona barcelone basel bâle berlin bern berne brussels brüssel bruxelles chicago cologne dublin düsseldorf edinburgh europe europa frankfurt geneva genf genève hamburg köln lausanne lisbon lissabon lisbonne lisboa london londres lucerne luzern lyon madrid mailand mannheim milan montreal moscow moskau munich münchen paris porto prague prag rome rom roma singapore stockholm stuttgart tokyo toronto valencia vienna wien winterthur zurich zürich
	africa america asia australia austria belgium brazil britain canada china denmark england finland france germany greece hungary india ireland israel italy japan mexico norway poland portugal russia scotland spain sweden switzerland turkey ukraine
	deutschland österreich schweiz frankreich spanien italien polen allemagne autriche belgique espagne suisse italie españa francia alemania suiza italia argentina chile colombia perú`);
/** Behind these comes a name: "Mr", "Frau", "Hello". */
const TITLED = /(?:^|[^\p{L}])(?:mr|mrs|ms|dr|prof|dear|hi|hello|hey|herr|herrn|frau|liebe|lieber|hallo|monsieur|madame|bonjour|cher|chère|señor|señora|don|doña|hola|querido|querida)\.?,?\s*$/iu;
/** Behind these an unknown word is as likely a name, "ask Kofi"; one that ends like these is none. */
const MAY_BE_NAMED = /(?:^|[^\p{L}])(?:ask|call|tell|meet|met|invite|email|text|remind|thank|with|and|or|by|near|avec|et|ou|demande|appelle|con|y|llama|pregunta)\s*$/iu;
const NO_NAME_ENDS = /(?:ed|ing|ly|able|ible|ful|less|ous|ive|tion|tions|ment|ments|ness|ance|ence|ity|é|ée|és|ées|ement|euse|eux|ado|ada|ados|adas|ido|ida|idos|idas|mente|ción|ciones|dad)$/u;
/** Someone goes, so someone may come. */
const SOMEONE = listed("he him she her they them someone somebody anyone er ihn ihm sie ihr ihnen es jemand jemanden wir il elle lui eux él ella ellos quelqu'un alguien");

/** In German only what is surely no noun goes small: these, and what ends as adjectives, adverbs and participles do. */
const GERMAN_SMALL = listed(`abends absolut allein ausgezeichnet bald bereit besonders besser best blau breit bestens bekannt besetzt deutlich dringend dreimal drüben eben echt eher einfach einmal endlich eng erst ernst etwa fast fein fest früh früher frei fertig gelb genug gerade gern gerne gleich groß grün gut heiß hell hoch immerhin irgendwie jederzeit kalt kaputt klar klein kurz lang lange langsam laut leer leicht leider leise letztens links meist meistens mehr mehrmals mindestens mittags morgens nachts nah nett neu niemals nirgends oben oft offen perfekt pünktlich rechts rot ruhig rund scharf schlecht schnell schwarz schwer schön sicher sofort später spät spannend stark still streng super teuer tief toll total überall überhaupt übermorgen unten ungefähr viel vielmals voll völlig vorbei vorgestern vorher weit weiter weiß wenig wenigstens wichtig wirklich wohl wunderbar ziemlich zufrieden zuletzt zweimal
	bezahlt besprochen entschieden erledigt erreicht fährt findet funktioniert gebucht gefunden gegangen gehört gekauft gekommen gemacht geplant geschickt geschlossen geschrieben gesagt gesehen getan gewesen gezeigt geht gehen kommt kommen liegt macht machen passt passen sagt sagen schreibt sieht steht verschoben verkauft vereinbart vorbereitet abgesagt abgemacht angenommen abgelehnt braucht brauchen bleibt bleiben`);
const GERMAN_SMALL_ENDS = /(?:\p{L}{3}(?:lich|isch|bar|sam|los|haft|mäßig)|\p{L}{2}(?:iert|ndig|igt|chtig|ftig|ltig|ßig|stig|rig|zig))(?:e[mnrs]?)?$/u;
const GERMAN_ARTICLE = /(?:^|[^\p{L}])(?:der|die|das|den|dem|des|(?:m|d|s|k)?ein(?:e[mnrs]?)?|(?:unser|ihr|euer|dies|jed|welch)(?:e[mnrs]?)?|im|am|zum|zur|vom|beim|ins)\s*$/iu;
/** Nouns that end like that. */
const GERMAN_NOUNS_LIKE = /(?:schaft|nachbar\p{L}*|botschaft\p{L}*|leipzig|danzig|könig|honig|gemisch\p{L}*|gebüsch|barbar\p{L}*|kolibri)$/u;
const GERMAN_NOUN_ENDS = /(?:ung|ungen|heit|heiten|keit|keiten|schaft|schaften|tion|tionen|tät|täten|ismus|ment|mente|ling|linge)$/u;

/** Whether the text shows that word with a capital in the middle of a sentence, or small. */
function seenAs(word: string, text: string): "capital" | "small" | null {
	const at = new RegExp(`(?<![\\p{L}\\p{N}])${word}(?![\\p{L}\\p{N}])`, "giu");
	let small = false;
	for (const match of text.matchAll(at)) {
		if (match[0] === match[0].toLowerCase()) small = true;
		else if (/[\p{L}\p{N},;)] $/u.test(text.slice(0, match.index))) return "capital";
	}
	return small ? "small" : null;
}

/** The language with the most small words, and null where it may be German or not: a noun would lose its capital for a guess. */
function languageOf(text: string): SpokenLanguage | null {
	const words = text.toLowerCase().split(/[^\p{L}']+/u);
	const count = (language: SpokenLanguage) => { const small = new Set(SMALL_WORDS[language].split(" ")); return words.filter((word) => small.has(word)).length; };
	const german = count("de") + (/[äöß]/i.test(text) ? 1 : 0);
	const others = (["en", "fr", "es"] as const).map((language) => ({ language, count: count(language) })).sort((a, b) => b.count - a.count);
	return german > others[0].count ? "de" : others[0].count > german ? others[0].language : null;
}

/**
 * The recogniser begins everything with a capital, also what goes on in the
 * middle of a sentence. It goes from any word but a name; in German, where
 * every noun has one, only from words that surely are none.
 */
function withoutCapital(spoken: string, { before, after, replaced }: Place): string {
	const first = FIRST_WORD.exec(spoken)?.[1].replace("’", "'").toLowerCase();
	if (!first || (first.length === 1 && spoken[1] === ".") || OPENS_NAMES.test(spoken)) return spoken;
	const lowered = spoken.charAt(0).toLowerCase() + spoken.slice(1);
	// "It's", "Don't", "C'est", "Qu'il": known by the part in front, or by the "t" of a "not".
	const [head, behind] = first.split("'");
	const around = `${before.slice(-300)} ${after.slice(0, 300)}`;
	const small = NEVER_NAMES.has(first) || (head !== "i" && behind !== undefined && (behind === "t" || NEVER_NAMES.has(head) || /^(?:[cdjlmnst]|qu)$/.test(head)));
	if (small) return NOUNS_IN_GERMAN.has(first) && guessLanguage(`${before.slice(-300)} ${spoken}`) === "de" ? spoken : lowered;

	const language = languageOf(`${around} ${spoken}`);
	// "Anna Meier", "Casa Blanca": the word behind has its capital from the name. Nothing in German, where it may be any noun.
	const ofAName = language !== "de" && /^\p{L}+[ -]\p{Lu}\p{Ll}/u.test(spoken);
	if (ofAName || NAMES.has(head) || TITLED.test(before) || ((language === "en" || language === null) && ENGLISH_CAPITALS.has(head))) return spoken;
	const seen = seenAs(head, `${before}\n${after}`);
	if (seen) return seen === "small" ? lowered : spoken;
	const goes = replaced?.trim() ?? "";
	const someone = SOMEONE.has(goes);
	const smallGoes = !someone && /^\p{Ll}/u.test(goes);
	if (language === "de" || language === null) {
		if (GERMAN_NOUN_ENDS.test(first) || GERMAN_NOUNS_LIKE.test(first)) return spoken;
		// "Eine neue für die Reise": in place of "neue" may come the noun itself.
		const mayBeNoun = GERMAN_ARTICLE.test(before) && !/^\s*\p{Lu}/u.test(after);
		return (smallGoes && !mayBeNoun) || (language === "de" && (GERMAN_SMALL.has(first) || GERMAN_SMALL_ENDS.test(first))) ? lowered : spoken;
	}
	// In place of a word with a capital comes another name.
	if (/^\p{Lu}/u.test(goes)) return spoken;
	return !smallGoes && (someone || MAY_BE_NAMED.test(before)) && !NO_NAME_ENDS.test(first) ? spoken : lowered;
}

/** Something stands on this line, and its sentence isn't over; behind an opening quote a new one begins. */
function inSentence(before: string): boolean {
	const line = before.slice(before.lastIndexOf("\n") + 1);
	return /[\p{L}\p{N}]/u.test(line) && !/(?:[.!?:…]["'”’»)]*|[“„«]|\s["'])\s*$/.test(line);
}

/** The line goes on with the same sentence: a small letter, a comma, a dash, a bracket that closes. */
const GOES_ON = /^[^\S\n]*(?:\p{Ll}|[,;:.!?…)–—]|- )/u;
/** A full stop that is only that: not three of them, and not the one of "p.m." or "etc.". */
const FULL_STOP = /(?<!\.|\.\s?\p{L}|(?<!\p{L})(?:etc|usw|bzw|inc|ltd|jr|sr|nr))\.$/iu;

/** A bracket or a quotation mark that opens, or closes: no gap belongs inside of it. */
const OPENS = /(?:[([{„¿¡]|(?:^|[\s([{])["'‘“«»])$/;
const CLOSES = /^(?:[)\]}]|["'’”“»«](?=$|[\s,;:.!?…)\]}]))/;
/** " looks the same at both ends, and French puts a space inside of « »: there the marks before it in its line tell which end it is. */
const isOpen = (before: string, opens: string, closes: string): boolean => {
	const line = before.slice(before.lastIndexOf("\n") + 1), begun = line.split(opens).length - 1;
	return opens === closes ? begun % 2 === 1 : begun > line.split(closes).length - 1;
};
const opensAt = (before: string): boolean => OPENS.test(before) && !(before.endsWith('"') && !isOpen(before, '"', '"')) && !(before.endsWith("»") && isOpen(before.slice(0, -1), "«", "»"));
const closesAt = (before: string, after: string): boolean => CLOSES.test(after) && !(after.startsWith('"') && !isOpen(before, '"', '"')) && !(after.startsWith("«") && !isOpen(before, "»", "«"));

/**
 * The box with the spoken words in their place, and where the caret then
 * stands. The recogniser hears a sentence of its own; put into one that is
 * already there, its capital and its full stop go.
 */
export function withWords(place: Place, words: string): { text: string; caret: number } {
	let { before, after } = place;
	// Not the line breaks: at either end they were said, "new line".
	let spoken = words.replace(/^[^\S\n]+|[^\S\n]+$/g, "");
	if (!spoken) return { text: before + after, caret: before.length };
	const [breaks, broken] = [spoken.startsWith("\n"), spoken.endsWith("\n")];
	// A mark said by itself, "comma", stands at the word before it.
	const lead = before && !breaks && !/\s$/.test(before) && !opensAt(before) && !/^[,;:.!?…]/.test(spoken) ? " " : "";
	const tail = after && !broken && !/^[\s,;:.!?…]/.test(after) && !closesAt(before, after) ? " " : "";
	if (breaks) before = before.replace(/[^\S\n]+$/, "");
	else if (/(^|[.!?…\n])\s*$/.test(before)) spoken = spoken.charAt(0).toUpperCase() + spoken.slice(1);
	else if (!place.goesOn && inSentence(before)) spoken = withoutCapital(spoken, place);
	if (broken) after = after.replace(/^[^\S\n]+/, "");
	else if (GOES_ON.test(after)) spoken = spoken.replace(FULL_STOP, "");
	const text = before + lead + spoken;
	return { text: text + tail + after, caret: text.length };
}

/** Puts text into the box as if typed, so the box's own rules see it: past React, which keeps a setter of its own on the element. */
function put(box: Field, text: string): void {
	if (box.value !== text) {
		const kind = box instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement;
		Object.getOwnPropertyDescriptor(kind.prototype, "value")!.set!.call(box, text);
		box.dispatchEvent(new Event("input", { bubbles: true }));
	}
}

/** On a phone a selection alone can open the keyboard over a box nobody is typing in. */
function select(box: Field, from: number, to: number): void {
	if (document.activeElement === box || !isTouchScreen()) box.setSelectionRange(from, to);
}

function write(box: Field, { text, caret }: { text: string; caret: number }): void {
	put(box, text);
	select(box, caret, caret);
	// Long dictations keep the newest words in view.
	if (caret === text.length) box.scrollTop = box.scrollHeight;
}

/** Words with no place of their own go behind what the box holds. */
export function putInBox(box: Field, words: string): void {
	write(box, withWords({ before: box.value, after: "" }, words));
}

/** How long after the last word the microphone stays open by itself. */
const FORGOTTEN_MS = 120_000;
/** The words are there a moment after the end; past this the voice is stuck. */
const FINISH_MS = 8000;

/** How it ended: every word is there, or some may be missing, or the person took it back. */
export type DictationOutcome = { complete: boolean; words: string };
/** Words the person took back, and the way to have them again. */
export type Removed = { words: string; corrected: boolean; undo(): void };

export class Dictation {
	readonly levels = new Levels();
	private readonly context = new AudioContext();
	private microphone: Microphone | null = null;
	private words = "";
	private readonly text: DictatedText;
	/** Our own change is on its way through the box. */
	private writing = false;
	/** The person typed, and it isn't looked at yet. */
	private touched = false;
	/** Letters of a Japanese or Chinese word, or an accent, are being put together: the box must hold still. */
	private composing = false;
	private waiting: Heard | null = null;
	private done: ((outcome: DictationOutcome) => void) | null = null;
	private forgotten = 0;
	private over = false;

	constructor(private readonly box: Field, private readonly hooks: {
		/** The microphone is open. */
		onListening(): void;
		onEnd(failure: VoiceFailure | null): void;
	}) {
		const [from, to] = this.cursor();
		this.text = new DictatedText(box.value, from, to, withWords);
		box.addEventListener("input", this.onInput);
		box.addEventListener("compositionstart", this.onComposing);
		box.addEventListener("compositionend", this.onComposed);
	}

	/** Where the person's cursor stands. */
	private cursor(): [number, number] {
		const { box } = this;
		const end = box.selectionEnd ?? box.value.length;
		if (document.activeElement === box || !isTouchScreen()) return [box.selectionStart ?? end, end];
		// Nobody is typing in it: the words go on where they are.
		if (this.words) return [this.text.caret, this.text.caret];
		// A box never tapped on a phone has its caret in front of the words it was given.
		return end === 0 ? [box.value.length, box.value.length] : [box.selectionStart ?? end, end];
	}

	private readonly onInput = (): void => {
		if (this.writing) return;
		this.touched = true;
		// Looked at once the box has taken the key: a redraw before that would put its old words back.
		window.setTimeout(() => this.lookAtBox(), 0);
	};
	private readonly onComposing = (): void => { this.composing = true; };
	private readonly onComposed = (): void => {
		this.composing = false;
		window.setTimeout(() => {
			if (this.over || this.composing) return;
			this.lookAtBox();
			const { waiting } = this;
			this.waiting = null;
			if (waiting) this.onHeard(waiting);
		}, 0);
	};

	/** What the person did to the box is taken over; false once the dictation is over by it. */
	private lookAtBox(): boolean {
		if (this.over) return false;
		if (this.composing || this.box.value === this.text.text) return true;
		// Not by the person: the message went, or the box was filled anew.
		if (!this.touched || this.text.changed(this.box.value, this.box.selectionEnd ?? this.box.value.length) === "over") { this.end(null); return false; }
		this.touched = false;
		this.stillThere();
		return true;
	}

	async start(): Promise<void> {
		this.stillThere();
		try {
			const microphone = await openMicrophone({
				mode: "dictation",
				context: this.context,
				levels: this.levels,
				onOpen: () => { if (!this.over) this.hooks.onListening(); },
				onHeard: (heard) => this.onHeard(heard),
				onError: (failure) => this.end(failure),
			});
			if (this.over) { microphone.close(); return; }
			this.microphone = microphone;
			// Let go before the microphone was open: what was said since is still heard.
			if (this.done) microphone.finish();
		} catch (error) {
			this.end((error as { failure: VoiceFailure }).failure);
		}
	}

	/** Done talking: the last words settle in the box, and the microphone closes. */
	finish(): Promise<DictationOutcome> {
		if (this.over) return Promise.resolve({ complete: false, words: this.words });
		return new Promise((resolve) => {
			this.done = resolve;
			this.microphone?.mute(true);
			this.microphone?.finish();
			window.setTimeout(() => { if (!this.over) this.end(null); }, FINISH_MS);
		});
	}

	/** Never mind: the dictated words go, and what the person typed beside them stays. Null when there were none. */
	cancel(): Removed | null {
		if (!this.lookAtBox()) return null;
		const { box } = this;
		const [had, caret, { text, from, to, words, at }, { corrected }] = [box.value, this.text.caret, this.text.takenBack(), this.text];
		this.write(text);
		select(box, from, to);
		this.words = "";
		this.end(null);
		if (!words) return null;
		const left = box.value;
		return { words, corrected, undo: () => {
			if (!box.isConnected) return;
			const now = box.value;
			if (now === left) write(box, { text: had, caret });
			// Typed in since: the words go where they were, or behind it all.
			else { const place = now.startsWith(left.slice(0, at)) ? at : now.length; write(box, withWords({ before: now.slice(0, place), after: now.slice(place) }, words)); }
			focusBox(box);
		} };
	}

	/** The room or the page goes away. */
	leave(): void {
		this.end(null);
	}

	private write(text: string): void {
		this.writing = true;
		try { put(this.box, text); } finally { this.writing = false; }
	}

	/** The words so far go into the box, and the person's cursor stays with their words. */
	private show(told: string): void {
		const { box, text } = this;
		const [[start, end], until, length, scrolled] = [this.cursor(), text.caret, text.text.length, box.scrollTop];
		const follows = start === end && end === until;
		const first = this.words === "";
		if (first) text.startAt(start, end);
		if (!text.hear(told)) return;
		// No longer than the field takes: the last words go, not what stands behind them.
		const over = box.maxLength >= 0 ? text.text.length - box.maxLength : 0;
		if (over > 0) text.hear(told.slice(0, Math.max(0, told.length - over)).replace(/\S*$/, ""));
		this.write(text.text);
		// The field has rules of its own: what it made of it counts.
		if (box.value !== text.text) text.changed(box.value, box.value.length);
		if (follows || first) {
			select(box, text.caret, text.caret);
			// Long dictations keep the newest words in view.
			box.scrollTop = text.caret === box.value.length ? box.scrollHeight : scrolled;
			return;
		}
		const moved = (at: number) => (at >= until ? at + text.text.length - length : Math.min(at, text.caret));
		select(box, moved(start), moved(end));
		box.scrollTop = scrolled;
	}

	private onHeard(heard: Heard): void {
		if (this.over) return;
		if (heard.type !== "speech" && heard.type !== "partial" && heard.type !== "final") return;
		if (this.composing) { if (heard.type !== "speech") this.waiting = heard; return; }
		if (!this.lookAtBox()) return;
		this.stillThere();
		if (heard.type === "speech") { this.text.speaksAgain(this.cursor()[1]); return; }
		let told = heard.type === "final" ? heard.text : unsettled(heard.text);
		// One line stays one line, whatever was said.
		if (this.box instanceof HTMLInputElement) told = told.replace(/\s*\n\s*/g, " ");
		this.show(told);
		this.words = told;
		if (heard.type === "final") this.end(null, true);
	}

	private stillThere(): void {
		window.clearTimeout(this.forgotten);
		this.forgotten = window.setTimeout(() => void this.finish(), FORGOTTEN_MS);
	}

	private end(failure: VoiceFailure | null, complete = false): void {
		if (this.over) return;
		this.over = true;
		this.box.removeEventListener("input", this.onInput);
		this.box.removeEventListener("compositionstart", this.onComposing);
		this.box.removeEventListener("compositionend", this.onComposed);
		window.clearTimeout(this.forgotten);
		this.microphone?.close();
		this.microphone = null;
		void this.context.close().catch(() => {});
		this.hooks.onEnd(failure);
		this.done?.({ complete, words: this.words });
	}
}
