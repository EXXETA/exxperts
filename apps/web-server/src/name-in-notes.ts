// The person's name in the notes a room wrote, as the person has it now.
//
// A room made with "Berger Mia" called its person "Berger" and wrote notes that say so. Putting the name right in
// Settings told every later answer (persistent-agent-boot.ts personNow), and the old notes went on saying "Berger".
//
// A name can also be a city, a country, a firm or a plain word, and a note about one of those must never change: "Lives
// in Paris" is no word about the person who was called Paris. A name left as it was costs little, since every answer is
// told the name of today, and a changed fact is wrong for good. So where a word may mean anything else, it stays.
//
// Pure: who is called what is the caller's to find (your-name.ts personNames).

export interface PersonNames {
	/** The whole name, and what a room calls them, as they have it now. */
	name: string;
	calledBy: string;
	/** Whole names and forms of address from before, none that holds today. */
	was: readonly string[];
	/** Those of them a note says they are called (wronglyCalled), so a sentence that begins with one speaks of the person, not of a firm. */
	taken?: readonly string[];
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const LETTER = "[\\p{L}\\p{N}_-]";
/** Any of these words, also with a capital at the start of a sentence. */
const anyOf = (words: string) => `(?:${words.split(" ").map((word) => `[${word[0]}${word[0]!.toUpperCase()}]${word.slice(1)}`).join("|")})`;
/** Words before a name that make it a place, a firm or a thing whoever is called so: "in Paris", "at Berger", "the Orange". */
const PLACES_OR_THINGS = "in at near via the beim nach aus bis im der die das dem den en au la los le les il em no na uit";
/** The same with those that stand before people too: "to Paris", and "to Mia". */
const BEFORE_A_THING = anyOf(`${PLACES_OR_THINGS} to from bei à chez el naar bij`);
const BEFORE_NO_PERSON = anyOf(PLACES_OR_THINGS);
/** Words before a name that make it the one something belongs to. */
const HELD_BY = /(?<!\p{L})(?:(?:held|owned) by|belongs? to|gehör(?:t|en))\s+$/iu;
const CALLED = "(?:(?:is|be|goes|wants to be|likes to be|prefers to be) called|heißt|se llama|s['’]appelle|si chiama|se chama|heet)";

/** Matches these names, and any words of them in a row: a note seldom writes the whole of a long name. */
function partsOf(names: readonly string[]): string {
	const word = `(?:${[...new Set(names.flatMap((name) => name.split(/\s+/)).filter(Boolean))].sort((a, b) => b.length - a.length).map(escaped).join("|")})`;
	return `${word}(?:\\s+${word})*`;
}
const WISH = /\bto be called\b|\bcall (?:me|them|him|her)\b|genannt werden/iu;

/** The cities of the time zones and the countries of the world, as six languages write them: what this computer knows by itself. */
function placeNames(): ReadonlySet<string> {
	const places = new Set<string>();
	try {
		for (const zone of Intl.supportedValuesOf("timeZone")) places.add(zone.split("/").at(-1)!.replace(/_/g, " ").toLowerCase());
		const letters = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];
		for (const language of ["en", "de", "fr", "es", "it", "pt"]) {
			const countries = new Intl.DisplayNames([language], { type: "region", fallback: "none" });
			for (const first of letters) for (const second of letters) places.add((countries.of(first + second) ?? "").toLowerCase());
		}
	} catch { /* a build of Node without these names: the rules on the words around a name still hold */ }
	places.delete("");
	return places;
}
let places: ReadonlySet<string> | null = null;
/** First names that are words, months or days too: "Will you send it?", "Hope is not a strategy", "May starts on a Friday". */
const WORDS_TOO: ReadonlySet<string> = new Set("amber angel april art ash august autumn basil bill blue bob brook buck bud carol chance chase cherry christian chuck clay cliff dale daisy dawn dean destiny dick dolly don drew earl eve faith fern flora frank gene ginger glen grace grant guy happy harmony harry hazel heath heather holly honey hope hunter iris ivy jack jade jasmine jay jean jet joy june lance laurel lily mark mason max may melody mercy miles misty monday nick norm olive orange pansy pat patience pearl peg penny pepper piper poppy pierce poll rain ray reed rich rick river rob robin rocky rod rose ruby rusty sage sandy scarlet sky skip star sterling stone storm sue summer sunday sunny terry tiger trinity violet wade ward will willow winter woody ernst stern wolf falk mai juni juli märz sonntag blanche claire marguerite pierre aimé désiré constant angel blanca luz sol dolores mercedes rosa consuelo flor gioia vera alba bianca felice santo dorado paz esperanza fe".split(" "));
/** Whether a name is an ordinary word, a city or a country as well: only a name that is neither is sure to mean the person. */
export const nameIsAWordToo = (name: string): boolean => !/\s/.test(name) && (WORDS_TOO.has(name.toLowerCase()) || isPlace(name));
const isPlace = (name: string) => (places ??= placeNames()).has(name.toLowerCase());

/** First names that are towns as well, which no time zone names: "Flight to Florence". */
const TOWNS_TOO: ReadonlySet<string> = new Set("austin brooklyn camden carmel carolina charlotte chelsea chester dakota dallas florence houston jackson kingston lincoln lourdes madison milan nancy nelson orlando preston regina salvador savannah siena valencia verona victoria virginia wellington".split(" "));

/** What may follow a name that ends what is said of it: nothing, or "and is based in Bern", but no "& Sons". */
const SAID = /^["”]?(?:[.,;\s]*$|[.,;]\s|\s+(?:and|but|who|und|aber|y|et|e|en|maar)\s+\p{Ll})/u;
/**
 * Parts of the person's name these notes take for how they are called, where they go by another: "Mia Berger is called
 * Berger and is based in Bern", read off a bill. None they asked to be called: "Wants to be called Berger".
 */
export function wronglyCalled(texts: readonly string[], names: PersonNames): string[] {
	const says = new RegExp(`^[\\s*-]*(?:(?:the )?(?:person|user)|([\\p{L}'’-]+(?:\\s+[\\p{L}'’-]+){0,4}?))\\s+${CALLED}\\s+["“]?([\\p{L}'’-]+)`, "iu");
	const known = names.name.split(/\s+/);
	const parts = texts.flatMap((text) => {
		const [whole, who, part] = (!WISH.test(text) && says.exec(text)) || [];
		if (!whole || !part || !SAID.test(text.slice(text.indexOf(whole) + whole.length))) return [];
		const words = who?.split(/\s+/);
		const theirs = known.includes(part) && (!words || words.every((word) => known.includes(word) || word === names.calledBy));
		// Settings holds a first name alone: the note's own whole name says whose surname it is.
		const surname = known.length === 1 && words?.[0] === names.name && words.slice(1).includes(part);
		return theirs || surname ? [part] : [];
	});
	return [...new Set(parts)].filter((part) => part !== names.calledBy
		&& !texts.some((text) => WISH.test(text) && new RegExp(`(?<!${LETTER})${escaped(part)}(?!${LETTER})`, "u").test(text)));
}

/** Whether these words use the name for a place, a firm or a thing of its own. Beside another name ("Berger AG") it is told apart anyway. */
function meansAThing(text: string, name: string, before = BEFORE_A_THING): boolean {
	return new RegExp(`(?<!${LETTER})${before}\\s+${escaped(name)}(?!${LETTER}|\\s+\\p{Lu}|\\s*[&/@])`, "u").test(text);
}

const QUOTED = /"[^"\n]{0,400}"|“[^”\n]{0,400}”|„[^“”\n]{0,400}[“”]|«[^»\n]{0,400}»|`[^`\n]{0,400}`/gu;
/** What the subject of a sentence begins with. Without one, "Reports to Mia" says the person reports to somebody else. */
const SUBJECT = anyOf("a an the this each every all der die das dieser diese dieses ein eine le la les un une el los las una il lo gli o os as um uma het een");
/** The person as a note names them without a name: whom "The user reports to Mia" speaks of besides them is somebody else. */
const THE_PERSON = anyOf("person user nutzer nutzerin benutzer benutzerin anwender anwenderin persona usuario usuaria personne utilisateur utilisatrice utente pessoa usuário usuária persoon gebruiker");
/** Words that open a sentence and stand right before who it is about: "Remind Mia to call", "When Mia asks". */
const OPENERS = anyOf("remind help address when if because while since wenn weil als falls quand si cuando quando");
/** Words before the one something is meant for: "The offer goes to Mia". */
const FOR_THEM = "(?:to|for|by|of|an|für|von|à|a|pour|par|de|para|por|per|di|voor|van)";
/**
 * The one name in a note that says who the person is: "The user's name is Mia", "The person, Mia, …", "Wants to be called
 * Mia", and the app's own first open item, "Get to know Mia: current projects, …" (open-items.ts).
 */
const saysTheyAre = (name: string) => new RegExp(`^\\W*(?:(?:[Tt]he )?(?:[Pp]erson|[Uu]ser)(?:['’]s (?:first |full )?name)?[\\s,(*]+(?:(?:is|goes by|${CALLED})[\\s*"“]+)?|(?:[Ww]ants|[Ll]ikes|[Pp]refers|[Aa]sked) to be called\\s+|Get to know (?=[^:]+: current projects, priorities, and how they prefer to work))${escaped(name)}(?!${LETTER}|['’]|\\s+\\p{Lu}|\\s*[&/@])`, "u");

/** Whether a note names the person by this name of before and by today's: then they are two people, "Mia and Robin share the car". */
const besideToday = (note: string, old: string, names: PersonNames): boolean => !` ${names.name} `.includes(` ${old} `) && [old, names.calledBy].every((name) => new RegExp(`(?<!${LETTER})${escaped(name)}(?!${LETTER})`, "u").test(note));

/**
 * Whether these notes call their person by this one name, and nobody and nothing else by it, so that each bare "Mia" is
 * the person, also in "The offer goes to Mia". A single use that isn't plainly them ("Reports to Mia", "Manager: Mia",
 * "Mia, a supplier") may be somebody else, and then none is sure. Nor is a surname, a word or a town.
 */
function meansOnlyThem(old: string, names: PersonNames, notes: readonly string[]): boolean {
	if (/\s/.test(old) || !/^\p{Lu}/u.test(old) || nameIsAWordToo(old) || TOWNS_TOO.has(old.toLowerCase())) return false;
	if (names.name.split(/\s+/).includes(old) || names.was.some((name) => name.endsWith(` ${old}`))) return false;
	const says = saysTheyAre(old), small = new RegExp(`(?<![\\p{L}\\p{N}_./\\\\@-])${escaped(old.toLowerCase())}(?!${LETTER}|[@/\\\\]|\\.\\p{L})`, "u");
	const use = new RegExp(`(?<![\\p{L}\\p{N}_./\\\\@-])${escaped(old)}(?:['’]s|s(?=\\s+\\p{Lu}))?(?!${LETTER}|[@\\\\]|\\.\\p{L})`, "gu");
	const surnames = [...new Set([names.name, ...names.was].flatMap((whole) => whole.split(/\s+/).slice(1)))].map(escaped);
	const subject = new RegExp(`^(?:${OPENERS}\\s+|\\p{Lu}[\\p{L}-]*\\s+(?:and|und|et|y|e|en)\\s+)?$`, "u");
	const object = new RegExp(`^(?:${SUBJECT}(?!\\s+${THE_PERSON}(?!\\p{L}))|${escaped(old)})\\s.*\\s${FOR_THEM}\\s+$`, "su");
	const goesOn = new RegExp(`^\\**(?:\\s*(?:[.;!?]|$)|\\s+(?!(?:of|from|at|von|aus|bei|de|du|da|di|who|senior|junior)\\s|(?:is|ist)\\s+(?:their|ihre?|the (?:person|user)['’]s|\\p{Lu}[\\p{L}-]*['’]s)\\s)(?:[\\p{Ll}\\p{N}*]${surnames.map((name) => `|${name}(?!${LETTER})`).join("")}))`, "u");
	let called = false;
	const theirs = (note: string): boolean => {
		const rest = note.replace(QUOTED, " ").replace(says, () => ((called = true), ""));
		if (small.test(rest) || besideToday(rest, old, names)) return false;
		return [...rest.matchAll(use)].every((match) => {
			const before = rest.slice(0, match.index).split(/[.;!?]\s/).at(-1)!.replace(/^[\s*+-]+|\*+$/g, ""), after = rest.slice(match.index + match[0].length);
			const isSubject = subject.test(before);
			called ||= isSubject;
			return (isSubject || object.test(before)) && (goesOn.test(after) || match[0] === `${old}s`);
		});
	};
	return notes.every(theirs) && called;
}

/** Each bare use of the name, but none in quote marks, a file's name or an address. German's "Mias Boot" too. */
function everywhereNow(text: string, old: string, now: string): string {
	const quoted = [...text.matchAll(QUOTED)].map((match) => [match.index, match.index + match[0].length] as const);
	return text.replace(new RegExp(`(?<![\\p{L}\\p{N}_./\\\\@-])${escaped(old)}(s(?=\\s+\\p{Lu}))?(?!${LETTER}|\\s*[&/@\\\\]|\\.\\p{L})`, "gu"), (found, of: string | undefined, at: number) =>
		(quoted.some(([from, to]) => at >= from && at < to) ? found : `${now}${of ? (/[sxzß]$/u.test(now) ? "’" : "s") : ""}`));
}

/**
 * The room's notes and topic names as `texts`, those its AI wrote in the time of the old names: each with the name of
 * today wherever the notes call nobody else so. Where they do, only where the note says who the person is, and by
 * withNameNow's narrower rules.
 */
export function withNameNowIn(texts: readonly string[], names: PersonNames): (text: string) => string {
	const earlier = names.was.filter((old) => old !== names.name && old !== names.calledBy);
	const sure = earlier.filter((old) => meansOnlyThem(old, names, texts));
	return (text) => sure.reduce((words, old) => everywhereNow(words, old, names.calledBy), earlier.reduce((words, old) => words.replace(saysTheyAre(old), (found) => found.slice(0, -old.length) + (/\s/.test(old) ? names.name : names.calledBy)), withNameNow(text, names, texts)));
}

/**
 * A text with each earlier name put right. `beside`: the room's other notes, which may say what else the name stands for.
 *
 * One that is only the name of today with more or less of it is not wrong. A whole name goes wherever it stands alone.
 * One word goes only where it plainly is the person: it begins a sentence and a plain word follows ("Berger lives in
 * Bern"), something is theirs ("Berger's broker", "held by Berger"), or it says what they are called. Nothing goes where the name is a
 * city's or a country's, or where a note uses it for a thing. Nor where it is an ordinary word as well: a list of names that are, or the
 * word written small in what stands beside.
 */
export function withNameNow(text: string, names: PersonNames, beside: readonly string[] = []): string {
	const earlier = names.was.filter((old) => old !== names.name && old !== names.calledBy && !(/\s/.test(old) && (` ${names.name} `.includes(` ${old} `) || ` ${old} `.includes(` ${names.name} `))));
	const them = `(?:${partsOf([names.name, names.calledBy, ...names.was])}|(?:the )?(?:person|user))`;
	return earlier.sort((a, b) => b.length - a.length).reduce((before, old) => {
		const alone = `(?<!${LETTER}|\\p{Lu}[\\p{L}.'’-]*\\s)${escaped(old)}(?!${LETTER}|\\s+(?:of\\s|\\p{Lu})|\\s*[&/@])`;
		// A note that says who the person is called means no city and no firm, whatever another note uses the word for.
		const called = /\s/.test(old) || WISH.test(before) ? null : new RegExp(`^\\W*${them}\\s+${CALLED}\\s+["“]?$`, "iu");
		const words = called ? before.replace(new RegExp(alone, "gu"), (found, at: number) => (called.test(before.slice(0, at)) ? names.calledBy : found)) : before;
		if (!words.includes(old) || !/^\p{Lu}/u.test(old) || isPlace(old) || (!/\s/.test(old) && WORDS_TOO.has(old.toLowerCase()))) return words;
		const small = new RegExp(`(?<!${LETTER})${escaped(old.toLowerCase())}(?!${LETTER})`, "u");
		const taken = names.taken?.includes(old) === true;
		if (!/\s/.test(old) && [words, ...(taken ? [] : beside)].some((note) => small.test(note))) return words;
		const thing = /\s/.test(old) ? BEFORE_NO_PERSON : BEFORE_A_THING;
		if (meansAThing(words, old, thing) || (!taken && beside.some((note) => note.includes(old) && meansAThing(note, old, thing)))) return words;
		if (/\s/.test(old)) return words.replace(new RegExp(alone, "gu"), () => names.name);
		if (besideToday(words, old, names)) return words;
		const saysWhatTheyAreCalled = new RegExp(`^\\W*(?:${them}\\s+)?${CALLED}\\s+$`, "iu");
		return words.replace(new RegExp(alone, "gu"), (found, at: number) => {
			const before = words.slice(0, at), after = words.slice(at + old.length);
			const begins = /(?:^|[.;:!?])[\s*+-]*$/u.test(before) && /^\s+\p{Ll}/u.test(after) && !(/:\s*$/.test(before) && /^\s+(?:and|und|et|y|e|en)\s/.test(after));
			const theirs = /^['’]s\s+\p{Ll}/u.test(after);
			const holds = HELD_BY.test(before) && !/^\s+\p{Lu}/u.test(after);
			return begins || theirs || holds || saysWhatTheyAreCalled.test(before) ? names.calledBy : found;
		});
	}, text);
}
