// Random choices that come out the same for the same seed, so that whatever a fuzz run finds can be found again.

export interface Random {
	/** 0 up to, not including, 1. */
	next(): number;
	/** A whole number from 0 up to, not including, `below`. */
	int(below: number): number;
	chance(share: number): boolean;
	pick<T>(from: readonly T[]): T;
	/** A generator of its own, so that what one part draws does not shift what another gets. */
	fork(name: string): Random;
}

const hash = (words: string): number => {
	let value = 2166136261;
	for (let at = 0; at < words.length; at += 1) value = Math.imul(value ^ words.charCodeAt(at), 16777619);
	return value >>> 0;
};

export function seeded(seed: string): Random {
	let state = hash(seed);
	// mulberry32
	const next = () => {
		state = (state + 0x6d2b79f5) | 0;
		let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
		mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
		return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
	};
	const int = (below: number) => Math.floor(next() * below);
	return { next, int, chance: (share) => next() < share, pick: (from) => from[int(from.length)]!, fork: (name) => seeded(`${seed}/${name}`) };
}

/** Texts that have broken programs before. */
export const ODD_TEXTS = [
	"", " ", "\n\n\n", "null", "undefined", "[object Object]", "0", "-1", "1e999", "NaN", "true",
	"__proto__", "constructor", "toString", "hasOwnProperty",
	"../../../etc/passwd", "..\\..\\x", "/", ".", "..", "CON", "a/b/c", "%2e%2e%2f", "%", "%zz", "\u0000", "a\u0000b",
	"\ud800", "\udc00x", "👩‍👩‍👧‍👦", "é́́́", "\u202eevil", "\u2028\u2029", "ﷺ",
	"<script>1</script>", "{{x}}", "${x}", "# Heading\n---\n- [ ] x", "```\nopen fence", "<!-- open comment", "---\nname: x\n---",
	"2026-13-45T99:99:99Z", "0 0 31 2 *", "* * * * * *", "javascript:alert(1)", "http://[::1", "file:///etc/passwd",
	"(((((((((((((((((((((((((((((a+)+)+)+", "[", "*", "\\",
] as const;

export function oddValue(random: Random, depth = 0): unknown {
	switch (random.int(depth > 2 ? 9 : 12)) {
		case 0: return null;
		case 1: return random.chance(0.5);
		case 2: return random.pick([0, -1, 1, 1.5, 2 ** 31, 2 ** 53, -(2 ** 53), 1e308, 1e-320]);
		case 3: case 4: case 5: case 6: return random.pick(ODD_TEXTS);
		case 7: return random.pick(["x", "ä", "👍", "\n", "a ", "[["]).repeat(random.pick([200, 5_000, 200_000]));
		case 8: return undefined;
		case 9: return Array.from({ length: random.pick([0, 1, 3, 50]) }, () => oddValue(random, depth + 1));
		case 10: return Object.fromEntries(Array.from({ length: random.int(4) }, () => [random.pick(ODD_TEXTS), oddValue(random, depth + 1)]));
		default: {
			let deep: unknown = "x";
			for (let level = random.pick([5, 200]); level > 0; level -= 1) deep = random.chance(0.5) ? [deep] : { a: deep };
			return deep;
		}
	}
}
