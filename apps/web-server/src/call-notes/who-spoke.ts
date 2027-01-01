import type { SaidLine } from "./shapes.js";

/**
 * Tells those who speak in a recording apart by their voices, so the notes can say who said what.
 *
 * Each part of the sound where one voice speaks has its marks: numbers that are alike for the same voice, found on this
 * computer (voice-worker.mjs). Alike marks are put together until no two groups are alike enough, and each group is a
 * person. That is decided at the end, over all of it.
 *
 * What comes out is a number for each line, "Person 1", and the person using the notes says who that is. The marks could
 * tell somebody's voice again in another recording, so they are kept nowhere: they stand in memory until the notes are saved
 * or thrown away, no file and no page ever has them, and nothing here compares one recording with another.
 *
 * Measured with calls put together from recordings of real people reading aloud and from made-up voices, two to five of them,
 * a third chosen for being alike. In 115 calls the numbers below weren't chosen with, the number of people came out right in
 * 98, and 95 of 100 seconds went to the right person. Where it is wrong the person says how many there are.
 * Where it isn't sure, a line stays nobody's.
 */

/** One voice speaking, in seconds of the piece it was found in. `marks` has the length 1. */
export interface VoicePart { from: number; to: number; marks: Float32Array }

/** A piece that was heard once as a whole and once for each voice in it: `at` tells the pieces of a recording apart. */
export interface WholePiece { at: number; text: string }

/** Two groups less alike on average than this are never one person. */
const ONE_PERSON = 0.42;
/**
 * Two alike voices are more alike than that. What tells them apart is each voice's likeness to itself: once both have said
 * enough, they are two where they are less alike than this share of it, or where the gap between the two is wide against how
 * much likenesses vary. `ITSELF`: how alike a voice is to itself where only one part of it is known.
 */
const ENOUGH_SECONDS = 7, SHARE = 0.65, ITSELF = 0.65, WIDE_GAP = 2.5, GAP_BELOW = 0.52, LEAST_SPREAD = 0.04;
/** Shorter parts say too little about a voice to found a group, and are only given to the one they are most alike. */
const TELLING_SECONDS = 1.2;
/**
 * Who said less than this in all of it isn't counted as a person of their own, and in a long one it takes more, up to
 * `MOST`: a cough or a bad moment of the line is alike to nobody. Told how many there are, a little is enough.
 */
const LEAST_SECONDS = 3, LEAST_SHARE = 0.015, LEAST_AT_MOST = 20;
/** So much alike, and so much more than to anybody else, a part has to be to be given to a person. */
const ALIKE = 0.4, CLEARLY = 0.1;
/** More of a part than this says nothing new. */
const FULL_SECONDS = 6;
/** The longest parts found the groups, at most so many: an hour of quick talk has more, and comparing each with each takes a while. */
const FOUNDING_PARTS = 1200;
/** Within a piece the voice changed where the next part is less alike than this; the marks of a short part vary more. */
const CHANGES = 0.6, CHANGES_SHORT = 0.5;

const seconds = (part: VoicePart): number => part.to - part.from;
const weight = (part: VoicePart): number => Math.min(seconds(part), FULL_SECONDS);

function alike(a: Float32Array, b: Float32Array): number {
	let sum = 0;
	for (let i = 0; i < a.length; i++) sum += a[i]! * b[i]!;
	return sum;
}

function middle(parts: readonly VoicePart[]): Float32Array {
	const sum = new Float32Array(parts[0]!.marks.length);
	for (const part of parts) for (let i = 0; i < sum.length; i++) sum[i] = sum[i]! + part.marks[i]! * weight(part);
	const length = Math.sqrt(alike(sum, sum)) || 1;
	return sum.map((value) => value / length);
}

/** The parts of a piece in groups, a new one wherever another voice goes on. */
export function turnsOf(parts: readonly VoicePart[]): VoicePart[][] {
	const turns: VoicePart[][] = [];
	for (const part of [...parts].sort((a, b) => a.from - b.from)) {
		const turn = turns.at(-1);
		if (turn && alike(middle(turn), part.marks) >= (seconds(part) < TELLING_SECONDS || turn.every((one) => seconds(one) < TELLING_SECONDS) ? CHANGES_SHORT : CHANGES)) turn.push(part);
		else turns.push([part]);
	}
	return turns;
}

/** The parts that found a person, a group for each person: as many as `count` says, or as their voices say. */
function groupsOf(parts: readonly VoicePart[], count?: number): VoicePart[][] {
	const founding = parts.filter((part) => seconds(part) >= TELLING_SECONDS).sort((a, b) => seconds(b) - seconds(a)).slice(0, FOUNDING_PARTS);
	const size = founding.length, there = founding.map(() => true), weights = founding.map(weight), long = founding.map(seconds), many = founding.map(() => 1);
	const least = count !== undefined ? LEAST_SECONDS : Math.min(LEAST_AT_MOST, Math.max(LEAST_SECONDS, long.reduce((sum, one) => sum + one, 0) * LEAST_SHARE));
	// For two groups: how alike they are on average, long parts counting more, and the plain sums of it and of its squares, which
	// for a group with itself stand in the diagonal. `close` is what the two that become one next are chosen by, below 0 never.
	const like = new Float64Array(size * size), sums = new Float64Array(size * size), squares = new Float64Array(size * size), close = new Float64Array(size * size), nearest = new Int32Array(size);
	const isOne = (a: number, b: number): number => {
		const here = like[a * size + b]!;
		if (count !== undefined) return here;
		if (long[a]! < ENOUGH_SECONDS || long[b]! < ENOUGH_SECONDS) return here - ONE_PERSON;
		const pairs = (many[a]! * (many[a]! - 1) + many[b]! * (many[b]! - 1)) / 2, itself = pairs > 0 ? (sums[a * size + a]! + sums[b * size + b]!) / pairs : ITSELF;
		if (pairs >= 3) {
			const across = many[a]! * many[b]!, mean = sums[a * size + b]! / across;
			const spread = ((squares[a * size + a]! + squares[b * size + b]!) / pairs - itself ** 2 + squares[a * size + b]! / across - mean ** 2) / 2;
			if (mean < GAP_BELOW && itself - mean > WIDE_GAP * Math.sqrt(spread + LEAST_SPREAD ** 2)) return -1;
		}
		return here - Math.max(ONE_PERSON, SHARE * itself);
	};
	const set = (a: number, b: number) => { close[a * size + b] = close[b * size + a] = isOne(a, b); };
	for (let a = 0; a < size; a++) for (let b = a + 1; b < size; b++) {
		const here = alike(founding[a]!.marks, founding[b]!.marks);
		like[a * size + b] = like[b * size + a] = sums[a * size + b] = sums[b * size + a] = here;
		squares[a * size + b] = squares[b * size + a] = here ** 2;
		set(a, b);
	}
	const look = (a: number) => {
		nearest[a] = -1;
		for (let b = 0; b < size; b++) if (b !== a && there[b] && (nearest[a]! < 0 || close[a * size + b]! > close[a * size + nearest[a]!]!)) nearest[a] = b;
	};
	for (let a = 0; a < size; a++) look(a);
	// The two closest become one, again and again; `people` counts the groups that are somebody by then.
	const joined: [number, number][] = [];
	let people = long.filter((one) => one >= least).length, most = people, upTo = 0;
	for (;;) {
		let a = -1;
		for (let at = 0; at < size; at++) if (there[at] && nearest[at]! >= 0 && (a < 0 || close[at * size + nearest[at]!]! > close[a * size + nearest[a]!]!)) a = at;
		if (a < 0 || (count === undefined && close[a * size + nearest[a]!]! < 0)) break;
		const b = nearest[a]!, both = weights[a]! + weights[b]!;
		people += Number(long[a]! + long[b]! >= least) - Number(long[a]! >= least) - Number(long[b]! >= least);
		for (const of of [sums, squares]) of[a * size + a] = of[a * size + a]! + of[b * size + b]! + of[a * size + b]!;
		for (let other = 0; other < size; other++) if (there[other] && other !== a && other !== b) {
			like[a * size + other] = like[other * size + a] = (like[a * size + other]! * weights[a]! + like[b * size + other]! * weights[b]!) / both;
			for (const of of [sums, squares]) of[a * size + other] = of[other * size + a] = of[a * size + other]! + of[b * size + other]!;
		}
		weights[a] = both;
		long[a] = long[a]! + long[b]!;
		many[a] = many[a]! + many[b]!;
		there[b] = false;
		joined.push([a, b]);
		for (let other = 0; other < size; other++) if (there[other] && other !== a) set(a, other);
		for (let other = 0; other < size; other++) if (there[other] && (other === a || nearest[other] === a || nearest[other] === b)) look(other);
		else if (there[other] && close[other * size + a]! > close[other * size + nearest[other]!]!) nearest[other] = a;
		// Told how many there are, it goes back to the last moment when there were as many, or as near to that as it got.
		if (count === undefined || people >= Math.min(count, most)) upTo = joined.length;
		most = Math.max(most, people);
	}
	const groups = new Map(founding.map((part, at) => [at, [part]]));
	for (const [a, b] of joined.slice(0, upTo)) {
		groups.get(a)!.push(...groups.get(b)!);
		groups.delete(b);
	}
	return [...groups.values()].filter((group) => group.reduce((sum, part) => sum + seconds(part), 0) >= least);
}

/**
 * Collects a recording's lines with their voices, and says whose each one is. It stays until the notes are saved or
 * thrown away, for the person to say how many spoke where the voices were counted wrongly, and is only ever in memory.
 */
export class WhoSpoke {
	private readonly lines: { line: SaidLine; parts: readonly VoicePart[]; whole?: WholePiece }[] = [];

	add(line: SaidLine, parts: readonly VoicePart[], whole?: WholePiece): void { this.lines.push({ line, parts, whole }); }

	/**
	 * What was said, with the person of each line. Where a piece was parted and yet one voice said all of it, its words
	 * as a whole stand there: cut in the middle of a sentence they are heard worse. A part nobody can be told for stays
	 * by itself: it may be somebody else's.
	 */
	tell(count?: number): SaidLine[] {
		const people = this.people(count), pieces = new Map<number, Set<number>>(), told = new Set<number>();
		for (const { line, whole } of this.lines) if (whole) pieces.set(whole.at, (pieces.get(whole.at) ?? new Set()).add(people.get(line.id) ?? 0));
		return this.lines.flatMap(({ line, whole }): SaidLine[] => {
			const person = people.get(line.id), known = person ? { person } : {};
			if (!whole || pieces.get(whole.at)!.size > 1) return [{ ...line, ...known }];
			if (told.has(whole.at)) return [];
			told.add(whole.at);
			const { lost: _, ...rest } = line;
			return [{ ...rest, text: whole.text, ...known }];
		});
	}

	/** The person of each line, 1 for whoever spoke first; a line nobody can be told for has none. */
	people(count?: number): Map<number, number> {
		const found = groupsOf(this.lines.flatMap(({ parts }) => parts), count).map(middle);
		const of = (part: VoicePart): number => {
			let best = -1, first = -1, second = -1;
			for (const [at, marks] of found.entries()) {
				const here = alike(marks, part.marks);
				if (here > first) { second = first; first = here; best = at; } else if (here > second) second = here;
			}
			return first >= ALIKE && (found.length === 1 || first - second >= CLEARLY) ? best : -1;
		};
		const numbers = new Map<number, number>(), people = new Map<number, number>();
		for (const { line: { id }, parts } of this.lines) {
			const said = new Map<number, number>();
			for (const part of parts) said.set(of(part), (said.get(of(part)) ?? 0) + seconds(part));
			const [who, long] = [...said].sort((a, b) => b[1] - a[1])[0] ?? [-1, 0];
			if (who < 0 || long <= parts.reduce((sum, part) => sum + seconds(part), 0) / 2) continue;
			if (!numbers.has(who)) numbers.set(who, numbers.size + 1);
			people.set(id, numbers.get(who)!);
		}
		return people;
	}
}
