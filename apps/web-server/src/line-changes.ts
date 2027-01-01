/**
 * A line differ for two short texts: pure functions, no import, so the page reads it as it is too (memory-diff.ts, for a
 * note's change and a file's).
 */

export interface DiffLine {
	type: "same" | "add" | "del";
	text: string;
}

/** Which of some numbers rise from one to the next, as many as there can be: their places. */
export function inOrder(numbers: readonly number[]): number[] {
	const ends: number[] = [], before: number[] = [];
	numbers.forEach((number, at) => {
		let low = 0, high = ends.length;
		while (low < high) { const middle = (low + high) >> 1; if (numbers[ends[middle]!]! < number) low = middle + 1; else high = middle; }
		before.push(low ? ends[low - 1]! : -1);
		ends[low] = at;
	});
	const kept: number[] = [];
	for (let at = ends.at(-1) ?? -1; at >= 0; at = before[at]!) kept.push(at);
	return kept.reverse();
}

/** The most pairs of lines the table is made for. */
const MOST_PAIRS = 1_000_000;

/** Lines of `a` that are lines of `b`, as pairs of their places in rising order: from the lines that stand once in each. */
function onlyOnes(a: readonly string[], b: readonly string[]): [number, number][] {
	const seen = new Map<string, { a: number; b: number }>();
	const look = (lines: readonly string[], side: "a" | "b") => lines.forEach((line, at) => {
		const place = seen.get(line) ?? { a: -1, b: -1 };
		place[side] = place[side] === -1 ? at : -2;
		seen.set(line, place);
	});
	look(a, "a");
	look(b, "b");
	const pairs: [number, number][] = [];
	// A map gives its lines as they first came: in the order of `a`.
	for (const place of seen.values()) if (place.a >= 0 && place.b >= 0) pairs.push([place.a, place.b]);
	return inOrder(pairs.map(([, at]) => at)).map((at) => pairs[at]!);
}

/**
 * Line diff of two texts: what is the same at both ends, then the longest run of common lines between them. Where that
 * middle is too large for a table, the lines that stand once in each text cut it into smaller ones; a piece that is still
 * too large is all removed and all added, which is honest and beats a frozen tab.
 */
export function diffLines(beforeText: string, afterText: string): DiffLine[] {
	const out: DiffLine[] = [];
	between(beforeText.split("\n"), afterText.split("\n"), out, true);
	return out;
}

function between(a: readonly string[], b: readonly string[], out: DiffLine[], cut: boolean): void {
	let start = 0;
	while (start < a.length && start < b.length && a[start] === b[start]) start++;
	let endA = a.length;
	let endB = b.length;
	while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
	const add = (type: DiffLine["type"], lines: readonly string[]) => { for (const text of lines) out.push({ type, text }); };
	add("same", a.slice(0, start));
	const midA = a.slice(start, endA);
	const midB = b.slice(start, endB);
	if (midA.length * midB.length > MOST_PAIRS) {
		const pairs = cut ? onlyOnes(midA, midB) : [];
		if (!pairs.length) {
			add("del", midA);
			add("add", midB);
		} else {
			let atA = 0, atB = 0;
			for (const [toA, toB] of [...pairs, [midA.length, midB.length] as const]) {
				between(midA.slice(atA, toA), midB.slice(atB, toB), out, false);
				if (toA < midA.length) out.push({ type: "same", text: midA[toA]! });
				[atA, atB] = [toA + 1, toB + 1];
			}
		}
	} else {
		const m = midA.length;
		const n = midB.length;
		const w = n + 1;
		const dp = new Uint32Array((m + 1) * w);
		for (let i = m - 1; i >= 0; i--) {
			for (let j = n - 1; j >= 0; j--) {
				dp[i * w + j] = midA[i] === midB[j] ? dp[(i + 1) * w + j + 1]! + 1 : Math.max(dp[(i + 1) * w + j]!, dp[i * w + j + 1]!);
			}
		}
		let i = 0;
		let j = 0;
		while (i < m && j < n) {
			if (midA[i] === midB[j]) { out.push({ type: "same", text: midA[i]! }); i++; j++; }
			else if (dp[(i + 1) * w + j]! >= dp[i * w + j + 1]!) { out.push({ type: "del", text: midA[i]! }); i++; }
			else { out.push({ type: "add", text: midB[j]! }); j++; }
		}
		add("del", midA.slice(i));
		add("add", midB.slice(j));
	}
	add("same", a.slice(endA));
}

/** How many lines a change added and took away. */
export function countLines(beforeText: string, afterText: string): { added: number; removed: number } {
	const counts = { added: 0, removed: 0 };
	for (const line of diffLines(beforeText, afterText)) if (line.type === "add") counts.added += 1; else if (line.type === "del") counts.removed += 1;
	return counts;
}
