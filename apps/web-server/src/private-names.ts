/**
 * Names made of everyday words: "Green Lake Road", "Rose Brown", "Hotel Sonne". Word by word they tell nothing, so a web
 * search would take them along unasked (search-everyday-words.ts); together, as a file writes them, they are a place or a
 * person. Known by their capitals and by what stands around them: a packing list writes "Hiking Boots" with capitals too.
 */

/** Small words inside a name: "Lac de Quarnelle". They count for nothing when two names are compared. */
const INSIDE = new Set("de du des la le les del della dei di da do dos den der das am an im zum zur of the".split(" "));
/** A day or a month beside a word makes no name of it. */
const NO_PART = new Set("monday tuesday wednesday thursday friday saturday sunday january february march april may june july august september october november december montag dienstag mittwoch donnerstag freitag samstag sonntag januar februar marz mai juni juli oktober dezember lundi mardi mercredi jeudi vendredi samedi dimanche janvier fevrier mars avril juin juillet aout septembre octobre novembre decembre i".split(" "));
/** What a place's name ends with, or begins with. */
const PLACE_LAST = new Set("road rd street st lane avenue ave crescent square hill farm castle lake river valley bay weg gasse strasse platz berg hof see allee".split(" "));
const PLACE_FIRST = new Set("lake mount lac lago mont monte rue chemin avenue boulevard quai chateau via viale piazza corso casa villa calle plaza".split(" "));
/** What stands before a person's name. */
const PERSON = new Set("mr mrs ms miss dr prof herr frau monsieur madame mme signor signora senor senora".split(" "));

const NAMES_MAX = 3_000;
const WORDS_OF_A_NAME_MAX = 8;

interface Part { word: string; folded: string; from: number; to: number }
type Fold = (text: string) => string;
const partsOf = (text: string, fold: Fold): Part[] => [...text.matchAll(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*/gu)].map((each) => ({ word: each[0], folded: fold(each[0]), from: each.index, to: each.index + each[0].length }));

/**
 * The names in a text, each as its words without the small ones between. In the middle of a sentence capitals alone make
 * one ("we stay at Green Lake"); at the start of a line or a cell they are how a list is written, so there it takes a word
 * for a place or a person as well.
 */
export function namesIn(text: string, fold: Fold): string[] {
	const names = new Set<string>();
	for (const line of text.normalize("NFC").split(/\n/)) {
		if (names.size >= NAMES_MAX) break;
		const parts = partsOf(line, fold);
		for (let first = 0; first < parts.length; first++) {
			const starts = (part: Part | undefined): part is Part => part !== undefined && /^\p{Lu}/u.test(part.word) && !NO_PART.has(part.folded);
			if (!starts(parts[first])) continue;
			let last = first;
			for (let next = first + 1; next < parts.length && next - first < WORDS_OF_A_NAME_MAX; next++) {
				const between = line.slice(parts[next - 1].to, parts[next].from);
				// A full stop ends the name, but for "Dr. Brown" and "J. Brown".
				if (!/^(?:[ '’-]| ?- ?)$/.test(between) && !(/^\. ?$/.test(between) && parts[next - 1].word.length <= 4 && (parts[next - 1].word.length === 1 || PERSON.has(parts[next - 1].folded) || parts[next - 1].folded === "st"))) break;
				if (starts(parts[next])) last = next;
				else if (!INSIDE.has(parts[next].folded)) break;
			}
			const run = parts.slice(first, last + 1).map(({ folded }) => folded).filter((word) => !INSIDE.has(word));
			const before = parts[first - 1];
			const inSentence = before !== undefined && /^\p{Ll}/u.test(before.word) && line.slice(before.to, parts[first].from) === " ";
			const person = PERSON.has(run[0]);
			if (run.length >= 2 && (inSentence || person || PLACE_LAST.has(run.at(-1)!) || PLACE_FIRST.has(run[0]))) names.add((person && run.length > 2 ? run.slice(1) : run).join(" "));
			first = last;
		}
	}
	return [...names];
}

/** Whether a word of this name says who it is by itself: "Brown" of "Rose Brown" does, "green" of "Green Lake Road" doesn't. */
export function tellsAlone(name: string, word: string): boolean {
	const words = name.split(" ");
	if (!words.includes(word) || PERSON.has(word)) return false;
	return PERSON.has(words[0]) || !(PLACE_LAST.has(words.at(-1)!) || PLACE_FIRST.has(words[0]));
}

/**
 * Those of these names that stand in what goes out, as they are written there, in capitals or not. Two words of one side by
 * side are enough: "Green Lake" for "Green Lake Road". What the person wrote themselves, all of it, is left out.
 */
export function namesStanding(written: string, names: readonly string[], fold: Fold, theirs: (word: string) => boolean): string[] {
	const parts = names.length > 0 ? partsOf(written, fold).filter(({ folded }) => !INSIDE.has(folded)) : [];
	if (parts.length < 2) return [];
	const pairs = new Set(names.flatMap((name) => { const words = name.split(" "); return words.slice(1).map((word, at) => `${words[at]} ${word}`); }));
	const standing: string[] = [];
	for (let first = 0; first < parts.length; first++) {
		let last = first;
		while (last + 1 < parts.length && pairs.has(`${parts[last].folded} ${parts[last + 1].folded}`)) last += 1;
		if (last === first) continue;
		if (!parts.slice(first, last + 1).every(({ folded }) => theirs(folded))) standing.push(written.slice(parts[first].from, parts[last].to));
		first = last;
	}
	return standing;
}
