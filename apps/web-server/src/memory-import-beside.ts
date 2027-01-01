// What a room knows already beside a note brought from another assistant, where the two use other words: the same fact
// said another way, or one that can't be true together with it. memory-duplicates.ts answers for two notes in nearly the
// same words, and a fold and a Review act on its answer; this one only sorts a list for a person, who sees both texts
// and decides, so it may guess further.
//
// A sentence is read as the few words that carry something, with the everyday facts every assistant keeps (name, home,
// work, family, food) in one form for English and German. No model reads it, so what is said in quite different words
// is not found.
//
// Pure: texts in, places in the list out.

/** One clause of a note: "You're 41", "lives in Winterthur". */
interface Said {
	keys: Set<string>;
	numbers: Set<string>;
	months: Set<string>;
	days: Set<string>;
	years: Set<string>;
	/** How many of what: "34 kinds" is 34 under "kind". */
	counts: Map<string, string>;
	negated: boolean;
	/** The one name a person can have one of at a time: their boss, their home. */
	only: Map<string, Set<string>>;
}
interface ReadNote {
	/** Whole sentences: two of them can disagree. */
	sentences: Said[];
	/** Their parts: each can be known already. */
	clauses: Said[];
	keys: Set<string>;
}

const SMALL = new Set("a an the and or but so of in on at to for from with by as is are was were be been am has have had do does did it its this that these those there here you your yours user users user's he him his she her hers they them their i me my mine we our who which what when also very really now currently right just still again any more most often usually always sometimes since about around under over than then too only own like likes love loves enjoys enjoy prefer prefers called named uses use using gets get goes go want wants keep keeps up out please remember note noted update updated end beginning start mid early late one into not no never without don doesn isn aren t s re ve ll d m der die das den dem des ein eine einen einem einer eines und oder aber so von vom im am an auf zu zum zur für mit bei als ist sind war waren sein hat haben hatte habe hast du dein deine deinen deinem deiner dich dir er sie es ihr ihre ihren sein seine seinen ich mich mir mein meine wir uns unser unsere wer was wann auch sehr jetzt aktuell gerade noch wieder mehr oft meist meistens immer manchmal seit über um unter nur gern gerne mag magst liebt liebst bevorzugt bevorzugst heisst heißt heiße heisse genannt nutzt benutzt nutzen will möchte bitte ende anfang mitte früh spät nicht kein keine keinen keiner keinem nie ohne".split(" "));

/** The everyday facts in one form each. A plural or another ending is taken off before (stemOf). */
const SAME: ReadonlyArray<readonly [string, string]> = [
	["live", "lives living wohnt wohnst wohne wohnen lebt lebst lebe based home zuhause"], ["work", "works working job arbeitet arbeitest arbeite arbeit arbeiten beruf employed angestellt"],
	["spouse", "wife husband spouse married partner frau mann ehefrau ehemann verheiratet partnerin"], ["child", "child children kid kids kind kinder"], ["boy", "son sons sohn söhne"], ["girl", "daughter daughters tochter töchter"],
	["boss", "boss manager chef chefin vorgesetzter vorgesetzte"], ["company", "company firm firma unternehmen employer arbeitgeber"], ["client", "client clients customer customers kunde kunden kundin"],
	["birthday", "birthday born geburtstag geboren"], ["name", "name names"], ["dog", "dog dogs hund hunde"], ["cat", "cat cats katze katzen"],
	["vegetarian", "vegetarian vegetarier vegetarierin vegetarisch"], ["vegan", "vegan veganer veganerin"], ["allergy", "allergic allergy allergies allergisch allergie allergien"], ["nut", "nut nuts nuss nüsse nüssen"], ["hazelnut", "hazelnut hazelnuts haselnuss haselnüsse haselnüssen"],
	["coffee", "coffee kaffee"], ["tea", "tea tee"], ["drink", "drink drinks trinkt trinkst trinke trinken"], ["black", "black schwarz schwarzen"], ["german", "german deutsch"], ["english", "english englisch"], ["french", "french französisch"], ["speak", "speak speaks spricht sprichst spreche"],
	["deadline", "deadline due abgabe abgabetermin frist fällig"], ["wedding", "wedding hochzeit hochzeitstag anniversary"], ["brother", "brother bruder"], ["sister", "sister schwester"], ["mother", "mother mum mom mutter"], ["father", "father dad vater"],
	["week", "week weeks woche wochen"], ["day", "day days tag tage tagen"], ["person", "people person persons personen leute"], ["car", "car auto"], ["doctor", "doctor arzt ärztin"], ["architect", "architect architekt architektin"],
];
const FORMS = new Map(SAME.flatMap(([one, words]) => [one, ...words.split(" ")].map((word) => [word, one] as const)));
/** States a person is in or not, which one word says whole. */
const STATES = new Set(["vegetarian", "vegan"]);
/** What a person has one of at a time. */
const ONE_OF = new Set(["boss", "live", "spouse", "name"]);
const NUMBER_WORDS = new Map("one two three four five six seven eight nine ten eleven twelve".split(" ").map((word, at) => [word, String(at + 1)] as const).concat("eins zwei drei vier fünf sechs sieben acht neun zehn elf zwölf".split(" ").map((word, at) => [word, String(at + 1)] as const)));
const MONTHS = new Map("jan januar january|feb februar february|mar märz mär march|apr april|may mai|jun juni june|jul juli july|aug august|sep sept september|oct okt october oktober|nov november|dec dez december dezember".split("|").flatMap((names, at) => names.split(" ").map((name) => [name, String(at + 1)] as const)));
const NEGATED = /(?<!\p{L})(?:not|no longer|never|without|nicht|kein\p{L}*|nie|niemals|ohne)(?!\p{L})|n['’]t(?!\p{L})/iu;
/** The person as the notes speak of them, before what they have or are. */
const THEM = /^(?:the user|user|you|your|he|she|they|his|her|their|i|my|du|dein\p{L}*|er|sie|ich|mein\p{L}*)$/iu;

/** What stands right before the name of a boss, a partner or a home. */
const NAMES_NEXT = /^(?:is|ist|to|mit|in|now|jetzt|called|named|heisst|heißt|name|boss|manager|chef|chefin|wife|husband|spouse|partner|partnerin|frau|mann)$/iu;

/** Ways to say one of the states in more words. */
const plainWords = (text: string) => text.replace(/(?<!\p{L})(?:(?:isst|esse|essen)(?!\p{L})[^.;,]{0,30}?(?<!\p{L})kein(?:en)? fleisch(?: mehr)?|(?:(?:does not|do not|doesn['’]t|don['’]t|no longer) eats?|eats? no) meat)(?!\p{L})/giu, " vegetarian ");

/** A word without its ending, so "projects" is "project". Rough: both notes are read with it, and the person sees both. */
const stemOf = (word: string) => (word.length > 4 ? word.replace(/ies$/, "y").replace(/(?<=\p{L}{3})(?:es|s|en|er|e|n)$/u, "") : word);

function readPart(text: string, theirName: ReadonlySet<string>): Said {
	const said: Said = { keys: new Set(), numbers: new Set(), months: new Set(), days: new Set(), years: new Set(), counts: new Map(), negated: NEGATED.test(text), only: new Map() };
	const iso = /(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)|(?<!\d)(\d{1,2})\.(\d{1,2})\.(\d{4})(?!\d)/g;
	const plain = text.replace(iso, (_, year, month, day, day2, month2, year2) => {
		said.years.add(year ?? year2);
		said.months.add(String(Number(month ?? month2)));
		said.days.add(String(Number(day ?? day2)));
		return " ";
	});
	const words = [...plain.matchAll(/[\p{L}\p{N}]+/gu)].map((match) => match[0]);
	/** The one-of-a-kind word a name follows; none where the clause is about somebody else ("Tom lives in Bern"). */
	let one: string | null = null;
	let other = false;
	words.forEach((word, at) => {
		const lower = word.toLowerCase();
		if (theirName.has(lower)) return;
		const near = [words[at - 1], words[at + 1]].map((each) => (each ?? "").toLowerCase());
		const month = lower === "may" && !near.some((each) => /^\d/.test(each) || /^(?:in|of|until|by|on)$/.test(each)) ? undefined : MONTHS.get(lower);
		if (month !== undefined) { said.months.add(month); return; }
		const number = /^\d+(?:st|nd|rd|th)?$/.test(lower) ? String(Number.parseInt(lower, 10)) : NUMBER_WORDS.get(lower);
		if (number !== undefined) {
			if (/^(?:19|20)\d\d$/.test(number)) said.years.add(number);
			else if (near.some((each) => MONTHS.has(each))) said.days.add(number);
			else {
				said.numbers.add(number);
				const what = near[1] && !SMALL.has(near[1]) && !/^\d/.test(near[1]) ? FORMS.get(near[1]) ?? stemOf(near[1]) : null;
				if (what) said.counts.set(what, number);
			}
			return;
		}
		if (/\d/.test(lower)) { said.numbers.add(lower); return; }
		const key = FORMS.get(lower) ?? (/^(?:heisst|heißt|heisse|heiße)$/.test(lower) && THEM.test(words[at - 1] ?? "") ? "name" : null);
		if (key !== null) said.keys.add(key);
		if (key !== null && ONE_OF.has(key)) { if (!other) one ??= key; return; }
		if (/^\p{Lu}/u.test(word) && at > 0 && !SMALL.has(lower)) {
			if (one && NAMES_NEXT.test(words[at - 1]!)) said.only.set(one, (said.only.get(one) ?? new Set()).add(lower));
		} else if (at === 0 && /^\p{Lu}/u.test(word) && !SMALL.has(lower) && key === null) other = true;
		if (key === null && !SMALL.has(lower) && lower.length > 1) said.keys.add(stemOf(lower));
	});
	// "Your boss is called Sandra" is about her boss, and a name is only how it says so.
	if (said.keys.size > 1 && [...ONE_OF].some((each) => each !== "name" && said.keys.has(each))) said.keys.delete("name");
	return said;
}

const SENTENCE = /(?<=[.!?;])\s+(?=[\p{Lu}\p{N}“"])/u;
const CLAUSE = /,\s+|\s+(?:and|und|but|aber)\s+|[;.!?]+(?:\s+|$)|\s+[–—-]\s+/u;

function readNote(text: string, theirName: ReadonlySet<string>): ReadNote {
	const plain = plainWords(text);
	const sentences = plain.split(SENTENCE).map((each) => readPart(each, theirName)).filter((each) => each.keys.size > 0);
	const clauses = plain.split(CLAUSE).map((each) => readPart(each, theirName)).filter((each) => each.keys.size > 0);
	return { sentences, clauses, keys: new Set([...sentences, ...clauses].flatMap((each) => [...each.keys])) };
}

const meet = (a: ReadonlySet<string>, b: ReadonlySet<string>) => [...a].some((each) => b.has(each));
const within = (a: ReadonlySet<string>, b: ReadonlySet<string>) => [...a].every((each) => b.has(each));
/** "nut" is said by "hazelnut". */
const holds = (keys: ReadonlySet<string>, key: string) => keys.has(key) || (key.length > 2 && [...keys].some((each) => each.length > key.length + 2 && each.endsWith(key)));

/** Whether `note` says all that `clause` does. One lone word is enough only where it says a whole state. */
function covers(note: Said, clause: Said): boolean {
	if (clause.negated !== note.negated || ![...clause.keys].every((key) => holds(note.keys, key))) return false;
	if (clause.keys.size === 1 && ![...clause.keys].some((key) => STATES.has(key) || key === "name") && clause.numbers.size + clause.months.size === 0) return false;
	return within(clause.numbers, note.numbers) && within(clause.months, note.months) && within(clause.days, note.days) && within(clause.years, note.years);
}

function opposed(a: Said, b: Said): boolean {
	if (a.negated !== b.negated && [...STATES].some((state) => a.keys.has(state) && b.keys.has(state))) return true;
	for (const [what, names] of a.only) {
		const theirs = b.only.get(what);
		if (theirs && !a.negated && !b.negated && !meet(names, theirs)) return true;
	}
	const shared = [...a.keys].filter((key) => b.keys.has(key)).length;
	const least = Math.min(a.keys.size, b.keys.size);
	const counted = [...a.counts].some(([what, number]) => b.counts.has(what) && b.counts.get(what) !== number);
	if (counted && shared === 1 && a.keys.size === 1 && b.keys.size === 1) return true;
	if (shared < 2 || shared * 2 < least) return false;
	if (a.months.size > 0 && b.months.size > 0) {
		if (!meet(a.months, b.months)) return true;
		if (a.days.size > 0 && b.days.size > 0 && !meet(a.days, b.days)) return true;
	}
	if (shared * 5 < least * 4) return false;
	if (a.negated !== b.negated) return true;
	return counted;
}

export interface Beside {
	/** The room's notes that can't be true together with it, most alike first. */
	differs: number[];
	/** The room says all of it already, in these notes. */
	covered: number[];
	/** The room says a part of it already, in these notes. */
	parts: number[];
	/** An earlier note of the list that says the same. */
	twin?: number;
}

/** At most this many of the room's notes stand under one brought note. */
const SHOWN_MOST = 3;

/** The person's own name as the notes write it, which says nothing about what a note is about. */
export function namesOfPerson(texts: readonly string[], known: readonly string[] = []): Set<string> {
	const names = new Set(known.flatMap((name) => name.toLowerCase().split(/[^\p{L}]+/u)).filter((word) => word.length > 1));
	for (const text of texts) {
		const said = /(?:^|[.;,]\s+)(?:(?:the user's|user's|your|my|dein|mein) name (?:is|ist)|(?:du heisst|du heißt|ich heisse|ich heiße|you are called|name:))\s+((?:\p{Lu}[\p{L}'’-]+\s?){1,3})/iu.exec(text)?.[1];
		for (const word of said?.split(/\s+/) ?? []) if (/^\p{Lu}/u.test(word)) names.add(word.toLowerCase());
	}
	return names;
}

/** What `room` says beside each note of `list`, and which of the list say one thing twice. */
export function besideNotes(list: readonly string[], room: readonly string[], known: readonly string[] = []): Beside[] {
	const theirName = namesOfPerson([...room, ...list], known);
	const [notes, roomNotes] = [list, room].map((texts) => texts.map((text) => readNote(text, theirName))) as [ReadNote[], ReadNote[]];
	/** Only notes that share a word are read beside each other: a long list in a large memory stays quick. */
	const placesOf = (all: readonly ReadNote[]) => {
		const places = new Map<string, number[]>();
		all.forEach((note, at) => { for (const key of note.keys) (places.get(key) ?? places.set(key, []).get(key)!).push(at); });
		return places;
	};
	const [inRoom, inList] = [placesOf(roomNotes), placesOf(notes)];
	const near = (note: ReadNote, places: Map<string, number[]>, below = Infinity) => {
		const shared = new Map<number, number>();
		for (const key of note.keys) for (const at of places.get(key) ?? []) if (at < below) shared.set(at, (shared.get(at) ?? 0) + 1);
		return [...shared].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, 60).map(([at]) => at);
	};
	/** The notes that say its clauses, and whether they say every one. */
	const saying = (note: ReadNote, others: readonly number[], all: readonly ReadNote[]) => {
		const at = note.clauses.map((clause) => others.find((other) => [...all[other]!.sentences, ...all[other]!.clauses].some((said) => covers(said, clause))));
		return { by: [...new Set(at.filter((other): other is number => other !== undefined))].slice(0, SHOWN_MOST), all: at.length > 0 && !at.includes(undefined) };
	};
	return notes.map((note, at) => {
		const others = near(note, inRoom);
		const differs = others.filter((other) => [...note.sentences, ...note.clauses].some((mine) => [...roomNotes[other]!.sentences, ...roomNotes[other]!.clauses].some((theirs) => opposed(mine, theirs)))).slice(0, SHOWN_MOST);
		const known = saying(note, others, roomNotes);
		const twin = near(note, inList, at).find((other) => saying(note, [other], notes).all);
		return { differs, covered: known.all ? known.by : [], parts: known.all ? [] : known.by, ...(twin === undefined ? {} : { twin }) };
	});
}
