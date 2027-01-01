import { guessLanguage } from "../../../web-server/src/voice-language";
import { SMALL_WORDS } from "./dictation";

/**
 * Names the recogniser can't know: the venue, the client, the colleague the
 * chat is about. It writes what it hears instead, "a Telier fifty two" for
 * "Atelier 52". The chat has them spelled, so they are looked up there.
 *
 * What is said goes to the room at once, so a name put in by mistake does more
 * harm than one left misheard: in doubt the words stay as they were heard.
 */

/** Capitals that name nothing here: days, months, titles, greetings, and the verbs a request opens with. */
const NO_NAMES = `i i'm
	monday tuesday wednesday thursday friday saturday sunday january february march april may june july august september october november december
	montag dienstag mittwoch donnerstag freitag samstag sonnabend sonntag januar februar märz mai juni juli oktober dezember
	lundi mardi mercredi jeudi vendredi samedi dimanche janvier février mars avril juin juillet août septembre octobre novembre décembre
	lunes martes miércoles jueves viernes sábado domingo enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre
	english german french spanish deutsch englisch französisch spanisch français anglais allemand espagnol español inglés alemán francés
	dear hello hey hi good regards best kind sincerely cheers mr mrs ms miss sir madam okay ok sure right well can will
	hallo liebe lieber liebes sehr geehrte geehrter guten gute grüsse gruss herr herrn frau bitte sie ihr ihre ihnen ihren ihrem ihrer morgen
	bonjour salut chère cher cordialement monsieur madame mademoiselle bien
	hola querida querido estimada estimado saludos señor señora don doña buenos buenas favor
	add ask book bring call change check choose compare confirm create draft find get give keep make meet move open order pay pick plan put read remind review save schedule search see send set show start stop summarize take tell try update use write
	frag schick schreib such zeig mach nimm prüf ruf buche bestelle
	ajoute appelle cherche crée demande écris envoie fais montre prends réserve vérifie
	añade busca cambia crea envía escribe haz llama manda muestra pregunta reserva revisa`;

/** Everyday words that also stand in names, or sound like one: words of these alone are never taken for a misheard name. */
const EVERYDAY = `airport apartment back bar bank big book bread bridge budget building cafe car center centre church city client coffee come company country court day days dinner door east end evening family far first floor food four free front garden go going gold great green group guest guests hall hand head hill hotel hour house hours kitchen lake last late left like little long lunch main market meeting minute minutes money month morning museum music name near need new next night north number office old open park part party people place point price project red report restaurant river room rooms school second see send ship shop side south square station still street summer sun table tea team tell theatre things think three time tower town train travel tree trip two version view village walk wall want water way week weeks west white wine winter woman work world year years
	abend abende adresse angebot anfang antwort arbeit auto bahnhof berg bericht bild blau brief brücke buch büro dame dorf durst ende essen fahrt fall familie farbe feier feld fenster fest firma flughafen fluss frage frei fünf ganze garten gast gäste gebäude geld geschichte gleich gross grosse grün gruppe halle haus hause heim heute hof hunde jahr jahre karte kinder kirche klein kleine küche kunde kunden kurz land lang lange leben lebens leute links machen mann markt meer menschen minuten mittag monat monate morgens musik mutter nacht name nehmen neu neue neuen nummer ort platz post preis projekt punkt quelle raum räume rechnung recht rechts reise rest rot saal sache sagen schiff schnell schön schule see seite sommer sonne stadt stein strasse stunde stunden tag tage tal team tee teil termin text tisch treffen tür turm uhr unten vater vertrag viel vier vogel wagen wald wand wasser weg wein weiss welt wetter wien winter woche wochen wohnung wort zahl zeit zimmer zug zwei
	adresse affaire affaires aller ami amis an ans année après-midi argent arrivée belle blanc bleu bois boîte bon bonne bord bureau café chambre chat château chef chemin chose ciel client clients compte côté cour cuisine date départ dernier deux devis dire école église employés enfant enfants entreprise équipe eau facture faire famille femme fête feu fille fils fleur fois forêt frère gare grand grande groupe heure heures homme hôtel idée invités jardin jour jours lac lieu lit livre maison marché matin mer mère mettre midi mois monde mont montagne mot musée musique nom nouveau nouvelle nuit numéro page pain parc pays père personne personnes petit petite pièce place plan plage pont porte prix problème prochain prochaine projet question quatre rendez-vous repas réponse réunion rouge route rue sac salle semaine soir soleil table temps terre tête train travail trois vent vert verte vie village ville vin voir voiture voyage vrai vue
	agua amigo amigos año años arte baño barco bien blanca blanco buen buena bueno café calle cama camino campo carta casa cena centro cerca ciudad clase cliente clientes coche cocina comer comida contrato cosa cosas costa cuarto cuatro cuenta día días dinero director dos edificio empresa equipo escuela factura familia fecha feria fiesta fin forma fuera gente gran grande grupo habitación hacer hijo hombre hora horas hotel huerta idea iglesia informe invitados invierno isla jardín jefe lado larga largo libro llegada lugar luna madre mañanas mar mercado mes mesa meses minutos momento montaña mujer mundo museo música noche nombre nueva nuevo número oficina padre padres palabra parque parte paseo persona personas piso playa plaza precio problema proyecto pueblo puente puerta puerto quinta real reserva restaurante reunión ríos roja rojo sala salida salud semana señal sol tarde tiempo tienda tierra torre trabajo tren tres valle ver verano verde vez viaje vida vieja viejo viento vino vista`;

const listed = (words: string) => words.trim().split(/\s+/).map(plain);
const NOT_IN_NAMES = new Set([...Object.values(SMALL_WORDS).flatMap(listed), ...listed(NO_NAMES)]);
const ORDINARY = new Set([...NOT_IN_NAMES, ...listed(EVERYDAY)]);

/** The word without its capitals and accents. */
function plain(word: string): string {
	return word.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/ß/g, "ss").replace(/œ/g, "oe").replace(/æ/g, "ae");
}

/** One word of a text and where it stands. */
type Token = { text: string; from: number; to: number };
const tokensOf = (text: string): Token[] => Array.from(text.matchAll(/[\p{L}\p{M}\p{N}]+/gu), (match) => ({ text: match[0], from: match.index, to: match.index + match[0].length }));
/** The words alone, whatever is between them. */
const wording = (text: string) => tokensOf(text).map((token) => token.text.toLowerCase()).join(" ");

/* ---- Names in the chat ---- */

const MOST_NAMES = 200;
/** A long chat is read from its end, this far back. */
const LETTERS_READ = 60_000;
/** Shorter ones are too close to too many words. */
const FEWEST_LETTERS = 6;

/** Small words inside a name. In German "des" and "das" stand between any two nouns. */
const LINKS = /^(?:d|l|do|da|dos|das|de|del|della|di|du|des|la|las|los|le|el|van|von)$/i;
const GERMAN_LINKS = /^(?:d|l|do|da|dos|de|del|della|di|du|la|los|le|el|van|von)$/i;
/** "Van der", "de la": more of them in a row is a sentence. */
const MOST_LINKS = 2;

/** Code, addresses, and headings, which English writes in capitals. */
const NO_PROSE = /```[\s\S]*?(?:```|$)|`[^`\n]*`|https?:\/\/\S+|\S+@\S+|^\s{0,3}#{1,6} .*$/gm;
/** What may stand between two words of one name. */
const WITHIN_NAME = /^[ \u00a0'’-]$/;
/** Behind this the next word has its capital anyway. */
const BEGINS = /[\n.!?:…|•]|\s[-–—*]\s/;
/** "Halle 12", but not "Lisbon 3 pm", "Zürich 14.30" or "Marta 20%". */
const NUMBER = /^[ -]\d{1,4}(?![\d\p{L}]|[.,:/'’]\d| ?(?:[%€$£°]|(?:uhr|am|pm|h|km|chf|eur)(?!\p{L})))/iu;

/** Words with capitals in a row, as they stand in the text; `begins` when the first has its capital from the sentence. */
type Run = { words: Token[]; capitals: number; begins: boolean };

function runsIn(text: string, german: boolean): Run[] {
	const links = german ? GERMAN_LINKS : LINKS;
	const runs: Run[] = [];
	let run: Run | null = null;
	let waiting: Token[] = [];
	let end = 0;
	for (const token of tokensOf(text)) {
		const gap = text.slice(end, token.from);
		const begins = end === 0 || BEGINS.test(gap);
		end = token.to;
		if (run && !WITHIN_NAME.test(gap)) run = null;
		const link = links.test(token.text);
		if (!/^\p{Lu}/u.test(token.text)) {
			if (link && waiting.length < MOST_LINKS) waiting.push(token);
			else run = null;
		} else if (!link && NOT_IN_NAMES.has(plain(token.text))) {
			run = null;
		} else {
			if (run) run.words.push(...waiting, token);
			else runs.push(run = { words: [token], capitals: 0, begins });
			// "Shell-Befehl" is one noun.
			if (!link && !(german && gap === "-" && run.capitals > 0)) run.capitals++;
			waiting = [];
		}
		if (!run) waiting = [];
	}
	return runs;
}

/**
 * The proper names in the room's chat, the latest first; `texts` runs from the
 * oldest message to the newest. Only written ones belong there: a spoken
 * message holds the misheard names, which would then pass for right ones.
 *
 * Any German noun has a capital, so there a word counts only next to another
 * one with a capital, or with a number behind it. A single one would mostly be
 * a noun, and "Küchen" be put in for "Kuchen".
 */
export function namesIn(texts: readonly string[]): string[] {
	const names = new Map<string, string>();
	const keep = (name: string) => {
		const key = plain(name);
		if (names.size < MOST_NAMES && !names.has(key) && (name.match(/\p{L}/gu)?.length ?? 0) >= FEWEST_LETTERS) names.set(key, name);
	};
	const usual = guessLanguage(texts.slice(-20).join(" ").slice(-4000));
	let left = LETTERS_READ;
	for (let at = texts.length - 1; at >= 0 && left > 0 && names.size < MOST_NAMES; at--) {
		const text = texts[at].slice(-left).replace(NO_PROSE, "\n");
		left -= text.length + 1;
		const german = guessLanguage(text, usual) === "de";
		for (const { words, capitals, begins } of runsIn(text, german)) {
			const [first] = words;
			const to = words[words.length - 1].to;
			const name = text.slice(first.from, to);
			// A notice, not a name.
			if (name === name.toUpperCase()) continue;
			const number = NUMBER.exec(text.slice(to, to + 12))?.[0] ?? "";
			const everyday = capitals === 1 && words.some((word) => ORDINARY.has(plain(word.text)) && !LINKS.test(word.text));
			if (number && !everyday) keep(name + number);
			if (capitals > 1 || (!begins && !german && !everyday)) keep(name);
			// "Booking Casa Blanca": the first word may have its capital from the sentence only.
			const second = words.find((word, index) => index > 0 && /^\p{Lu}/u.test(word.text));
			if (begins && capitals > 2 && second && text[second.from - 1] !== "-") keep(text.slice(second.from, to));
		}
	}
	return [...names.values()];
}

/* ---- Names in what was heard ---- */

const EN = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen";
const DE = "null eins zwei drei vier fünf sechs sieben acht neun zehn elf zwölf dreizehn vierzehn fünfzehn sechzehn siebzehn achtzehn neunzehn";
const FR = "zéro - deux trois quatre cinq six sept huit neuf dix onze douze treize quatorze quinze seize";
const ES = "cero uno dos tres cuatro cinco seis siete ocho nueve diez once doce trece catorce quince dieciséis diecisiete dieciocho diecinueve veinte veintiuno veintidós veintitrés veinticuatro veinticinco veintiséis veintisiete veintiocho veintinueve";
const TENS = ["- - twenty thirty forty fifty sixty seventy eighty ninety", "- - zwanzig dreißig vierzig fünfzig sechzig siebzig achtzig neunzig", "- - vingt trente quarante cinquante soixante", "- - - treinta cuarenta cincuenta sesenta setenta ochenta noventa"];

/** A number of one word; "un", "ein" and "a" are far more often no number. */
const NUMBERS = new Map<string, number>();
const learn = (words: string, step: number) => words.split(" ").forEach((word, at) => { if (word !== "-") NUMBERS.set(plain(word), at * step); });
for (const words of [EN, DE, FR, ES]) learn(words, 1);
for (const words of TENS) learn(words, 10);
DE.split(" ").slice(1, 10).forEach((unit, at) => TENS[1].split(" ").slice(2).forEach((ten, tens) => NUMBERS.set(plain(`${at === 0 ? "ein" : unit}und${ten}`), at + 1 + (tens + 2) * 10)));

/** The number that begins at this word, over as many words as it takes: "fifty two", "quatre vingt dix sept". */
function numberAt(words: readonly string[], at: number): { value: number; words: number } | null {
	const value = (index: number) => (/^\d{1,4}$/.test(words[index] ?? "") ? Number(words[index]) : NUMBERS.get(words[index]));
	const first = value(at);
	if (first === undefined) return null;
	if (/^\d/.test(words[at])) return { value: first, words: 1 };
	let sum = first;
	let next = at + 1;
	const tens = first > 0 && first < 10 && words[next] === "und" ? value(next + 1) ?? 0 : 0;
	if (tens >= 20 && tens < 100 && tens % 10 === 0) return { value: tens + first, words: 3 };
	if (first === 4 && /^vingts?$/.test(words[next] ?? "")) { sum = 80; next++; }
	if (sum >= 20 && sum % 10 === 0) {
		const joined = /^(?:et|y)$/.test(words[next] ?? "") ? next + 1 : next;
		const one = joined > next && /^une?$/.test(words[joined] ?? "") ? 1 : value(joined);
		// French counts on to nineteen behind sixty and eighty.
		if (one !== undefined && one > 0 && one < (sum === 60 || sum === 80 ? 20 : 10)) { sum += one; next = joined + 1; }
	}
	// "Dix sept" is one number in French, also behind sixty and eighty.
	const more = words[next - 1] === "dix" ? value(next) ?? 0 : 0;
	if (more >= 7 && more <= 9) { sum += more; next++; }
	return { value: sum, words: next - at };
}

/**
 * Up to so much of a name's letters may be misheard: one in eight, and more
 * where the same number stands behind it, as few other words can be meant then.
 * From a quarter on, dictionary words begin to pass for names.
 */
const MISHEARD = 0.125;
const MISHEARD_NUMBERED = 0.22;
/** A name is heard in at most so many pieces, a number counted as one. */
const MOST_PIECES = 5;

/** As it sounds, roughly: no accents, no double letters, and one letter where languages share a sound. */
const sound = (letters: string) => letters.replace(/ph/g, "f").replace(/qu/g, "k").replace(/[cq]/g, "k").replace(/y/g, "i").replace(/(.)\1+/g, "$1");

/** Letters taken for each other more often than for the rest. */
const ALIKE = ["aeiou", "bpv", "dt", "gkx", "fvw", "mn", "szk", "ij"];
const alike = (a: string, b: string) => ALIKE.some((letters) => letters.includes(a) && letters.includes(b));

/** An "h" inside a word is often silent; at its beginning it makes another one, as "Hanna" of "Anna". */
const loss = (letters: string, at: number) => (letters[at] === "h" && at > 0 ? 0.5 : 1);

/** The edits between two words, those of letters easily misheard being half of one; Infinity past `most`. */
function edits(a: string, b: string, most: number): number {
	if (a === b) return 0;
	if (most === 0 || Math.abs(a.length - b.length) / 2 > most) return Infinity;
	let above = [0];
	for (let j = 1; j <= b.length; j++) above.push(above[j - 1] + loss(b, j - 1));
	for (let i = 1; i <= a.length; i++) {
		const row = [above[0] + loss(a, i - 1)];
		for (let j = 1; j <= b.length; j++) {
			const other = a[i - 1] === b[j - 1] ? 0 : alike(a[i - 1], b[j - 1]) ? 0.5 : 1;
			row.push(Math.min(above[j - 1] + other, above[j] + loss(a, i - 1), row[j - 1] + loss(b, j - 1)));
		}
		if (Math.min(...row) > most) return Infinity;
		above = row;
	}
	return above[b.length] > most ? Infinity : above[b.length];
}

/** A word, or a number of one or more words. */
type Piece = { words: Token[]; letters: string; value?: number };

/** The pieces of a text, apart wherever more than a space, a hyphen or an apostrophe is between them. */
function phrasesOf(text: string): Piece[][] {
	const phrases: Token[][] = [];
	let end = -1;
	for (const token of tokensOf(text)) {
		if (end < 0 || !/^[\s'’-]+$/.test(text.slice(end, token.from))) phrases.push([]);
		phrases[phrases.length - 1].push(token);
		end = token.to;
	}
	return phrases.map((tokens) => {
		const words = tokens.map((token) => plain(token.text));
		const pieces: Piece[] = [];
		for (let at = 0; at < words.length;) {
			const number = numberAt(words, at);
			const to = at + (number?.words ?? 1);
			pieces.push({ words: tokens.slice(at, to), letters: words.slice(at, to).join(""), value: number?.value });
			at = to;
		}
		return pieces;
	});
}

/** Pieces as they are compared: the words, how they sound together, and the number at the end. */
type Sounding = { words: Token[]; sound: string; value?: number };

function soundingOf(pieces: readonly Piece[]): Sounding {
	const value = pieces.length > 1 ? pieces[pieces.length - 1].value : undefined;
	const named = value === undefined ? pieces : pieces.slice(0, -1);
	return { words: named.flatMap((piece) => piece.words), sound: sound(named.map((piece) => piece.letters).join("")), value };
}

/** From this length on, a word may have a letter too many or too few and still be the same. */
const LONG_WORD = 7;

/**
 * Whether what was heard is the name in another form, or another name:
 * "Brunners", and "Martina Keller", "Maria Keller" or "Hotel Radler" where the
 * chat has "Martin Keller", "Marta Keller" and "Hotel Adler". Those were heard
 * right. Told word by word, where there are as many as in the name.
 */
function anotherOne(heard: Sounding, name: Sounding): boolean {
	if (heard.sound.length > name.sound.length && heard.sound.startsWith(name.sound)) return true;
	if (name.value !== undefined || heard.words.length !== name.words.length) return false;
	return heard.words.some((word, at) => {
		const [a, b] = [word, name.words[at]].map((either) => sound(plain(either.text)));
		if (a === b || LINKS.test(name.words[at].text)) return false;
		if (a.startsWith(b)) return true;
		// The last vowel of a first name tells people apart, that of a last word rarely does: "Quinta Verda".
		const vowel = /[aeiou]$/.test(b) && (b.startsWith(a) || a.slice(0, -1) === b.slice(0, -1));
		if (vowel) return at === 0 || at < heard.words.length - 1 || b.length < 5;
		if (b.startsWith(a)) return true;
		return edits(a, b, b.length >= LONG_WORD ? 1 : 0.5) === Infinity;
	});
}

/** How many edits the heard words are from the name; Infinity where it is something else. */
function farFrom(heard: Sounding, name: Sounding): number {
	if (heard.value !== name.value) return Infinity;
	// Single names differ by a letter from other people's: "Francesco", "Francisco".
	const alone = name.words.length === 1 && name.value === undefined;
	// A capital or the number shows that a name was meant; without them only the spaces may be wrong.
	const meant = name.value !== undefined || heard.words.some((word) => /^\p{Lu}/u.test(word.text) && !ORDINARY.has(plain(word.text)));
	const most = alone || !meant ? 0 : name.sound.length * (name.value === undefined ? MISHEARD : MISHEARD_NUMBERED);
	const count = edits(heard.sound, name.sound, most);
	return count === Infinity || (count > 0 && anotherOne(heard, name)) ? Infinity : count;
}

/**
 * What was heard, with the names of the chat in place of what sounds like
 * them. The words around a name and their punctuation stay.
 */
export function withNames(heard: string, names: readonly string[]): string {
	const known = names.map((name) => ({ name, wording: wording(name), ...soundingOf(phrasesOf(name).flat()) })).filter((name) => name.sound.length > 0);
	const found: { from: number; to: number; name: string; far: number }[] = [];
	for (const pieces of phrasesOf(heard)) {
		for (let first = 0; first < pieces.length; first++) {
			for (let last = first; last < Math.min(pieces.length, first + MOST_PIECES); last++) {
				const run = soundingOf(pieces.slice(first, last + 1));
				const [from, to] = [pieces[first].words[0].from, pieces[last].words.at(-1)!.to];
				const said = heard.slice(from, to);
				const words = wording(said);
				const ordinary = run.words.every((word) => ORDINARY.has(plain(word.text)));
				let best: { name: string; far: number; sound: string } | null = null;
				let unclear = false;
				for (const name of known) {
					// Heard right: nothing to do, but no other name may take these words.
					const far = words === name.wording ? -1 : ordinary ? Infinity : farFrom(run, name);
					if (far === Infinity || (best && far > best.far)) continue;
					unclear = best !== null && far === best.far && name.sound !== best.sound;
					if (!best || far < best.far) best = { name: far < 0 ? said : name.name, far, sound: name.sound };
				}
				if (best && !unclear) found.push({ from, to, name: best.name, far: best.far });
			}
		}
	}
	// The nearest first, and of two as near the shorter: it swallows no word that isn't the name's.
	found.sort((a, b) => a.far - b.far || a.to - a.from - (b.to - b.from));
	const taken: typeof found = [];
	for (const match of found) if (taken.every((other) => match.to <= other.from || match.from >= other.to)) taken.push(match);
	return taken.sort((a, b) => b.from - a.from).reduce((text, { from, to, name }) => text.slice(0, from) + name + text.slice(to), heard);
}
