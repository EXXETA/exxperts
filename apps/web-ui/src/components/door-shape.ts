/**
 * THE SHAPE OF A DOOR: a block with a round top, a leaf in it that turns on its left side, and a lit room behind. It is
 * reckoned as a solid thing seen a little from the left and from above, so it may stand open at any angle; door-picture.tsx
 * paints it. What comes out are paths in a square of 100, in which the shut door is as high as the square.
 */

type Point = readonly [x: number, y: number];
/** Across and up on a flat piece, and where that is in the picture. */
type Flat = (across: number, up: number) => Point;

const DEGREE = Math.PI / 180, TURNED = 17 * DEGREE, EYE = { away: 7.5, up: 1.64 }, LOOKS_AT = 0.89, SCALE = 407.05;
const tilt = Math.atan2(EYE.up - LOOKS_AT, EYE.away), sin = Math.sin(TURNED), cos = Math.cos(TURNED);

/** A point of the door in the picture: across from its middle, back from its own middle, and up from the floor. */
function seen(across: number, back: number, up: number): Point {
	const x = across * cos - back * sin, y = across * sin + back * cos + EYE.away, z = up - EYE.up;
	const far = y * Math.cos(tilt) - z * Math.sin(tilt), high = y * Math.sin(tilt) + z * Math.cos(tilt);
	return [50 + (SCALE * x) / far, 50 - (SCALE * high) / far];
}

interface Arch { half: number; high: number; round: number }
/** Half the width, the height and the roundness of each part; how far each goes back from its middle, and how round its edges are. */
const BLOCK = { half: 0.63, high: 1.755, round: 0.36, back: 0.12, edge: 0.055 }, HOLE = { half: 0.505, high: 1.63, round: 0.235 };
const LEAF = { half: 0.475, high: 1.6, round: 0.205, back: 0.05, edge: 0.035 }, KNOB = { from: 0.75, up: 0.55, r: 0.078 };
const ROOM = { half: 0.62, back: 0.75 };

const n = (value: number): string => String(+value.toFixed(2));
const at = ([x, y]: Point): string => `${n(x)} ${n(y)}`;
const lines = (points: readonly Point[]): string => `M${points.map(at).join("L")}Z`;

/** A piece with a round top, `less` smaller all round. */
function arch(flat: Flat, { half, high, round }: Arch, less = 0, from = 0): string {
	const w = half - less, h = high - less, r = Math.max(0.01, round - less), k = r * 0.5523;
	const p = (across: number, up: number) => at(flat(across, up));
	return `M${p(-w, from)}L${p(-w, h - r)}C${p(-w, h - r + k)} ${p(-w + r - k, h)} ${p(-w + r, h)}L${p(w - r, h)}C${p(w - r + k, h)} ${p(w, h - r + k)} ${p(w, h - r)}L${p(w, from)}Z`;
}
const STEPS = 14;
function rim(flat: Flat, whole: Arch, less = 0): Point[] {
	const half = whole.half - less, high = whole.high - less, round = whole.round - less;
	const corner = (side: 1 | -1) => Array.from({ length: STEPS + 1 }, (_, step) => { const turn = (step / STEPS) * 90 * DEGREE; return flat(side * (half - round + round * Math.cos(turn)), high - round + round * Math.sin(turn)); });
	return [flat(-half, 0), flat(half, 0), ...corner(1), ...corner(-1)];
}
/** What a block hides of the page: the smallest round shape about its front and its back. */
function around(points: readonly Point[]): string {
	const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
	const side = (from: readonly Point[]) => {
		const kept: Point[] = [];
		for (const point of from) {
			while (kept.length > 1) {
				const [a, b] = [kept.at(-2)!, kept.at(-1)!];
				if ((b[0] - a[0]) * (point[1] - a[1]) - (b[1] - a[1]) * (point[0] - a[0]) > 0) break;
				kept.pop();
			}
			kept.push(point);
		}
		return kept.slice(0, -1);
	};
	return lines([...side(sorted), ...side(sorted.reverse())]);
}
const depth = (back: number): Flat => (across, up) => seen(across, back, up);

const front = BLOCK.back - BLOCK.edge;
/** The parts that never move. */
export const FRAME = {
	block: around([...rim(depth(-front), BLOCK), ...rim(depth(front), BLOCK), ...rim(depth(-BLOCK.back), BLOCK, BLOCK.edge)]),
	face: arch(depth(-BLOCK.back), BLOCK, BLOCK.edge) + arch(depth(-BLOCK.back), HOLE, -BLOCK.edge),
	hole: arch(depth(-front), HOLE, 0, -0.006),
	/** What shows through it, and what stands before it on the floor. */
	through: arch(depth(-front), HOLE, 0, -0.4),
	/** What stands between the front and the room behind: seen on the right alone. */
	jamb: arch(depth(-front), HOLE) + arch(depth(BLOCK.back), HOLE, 0, -0.4),
	/** Light on the round edge, from the left. */
	gleam: (() => { const flat = depth(-front - 0.02), { half, high, round } = BLOCK, p = (across: number, up: number) => at(flat(across, up)), k = round * 0.45, w = half - 0.012, h = high - 0.012; return `M${p(-w, 0.75)}L${p(-w, h - round)}C${p(-w, h - round + k)} ${p(-w + round - k, h)} ${p(-w + round, h)}`; })(),
	/** The room behind: its right wall and its floor, before the wall at its end. */
	wall: lines([seen(ROOM.half, ROOM.back, 0), seen(ROOM.half, ROOM.back, 2.4), seen(ROOM.half, 0, 2.4), seen(ROOM.half, 0, 0)]),
	floor: lines([seen(-ROOM.half, ROOM.back, 0), seen(ROOM.half, ROOM.back, 0), seen(ROOM.half, -0.2, 0), seen(-ROOM.half, -0.2, 0)]),
} as const;

/** The leaf's way round, on which the light runs while the room works. */
export const SEAM = arch(depth(-LEAF.back), LEAF);

export interface Leaf {
	body: string;
	/** The side that is seen, and whether that is the one with the sign. */
	face: string; isFront: boolean;
	/** What of the leaf has come out before the block, which hides the rest but for its hole. */
	out: string | null;
	knob: { x: number; y: number; r: number };
	/** Lays a picture of 256 on the leaf, `wide` as a part of its width, its middle `down` from the top. */
	lay: (wide: number, down: number) => string;
}

/** The leaf, open by so many degrees. */
export function leafAt(degrees: number): Leaf {
	const turn = degrees * DEGREE, s = Math.sin(turn), c = Math.cos(turn);
	/** `across` from the hinge, `back` from the leaf's own middle. */
	const on = (across: number, back: number, up: number) => seen(-LEAF.half + across * c + back * s, -across * s + back * c, up);
	const side = (back: number): Flat => (across, up) => on(across + LEAF.half, back, up), round = LEAF.back - LEAF.edge;
	const [a, b, d] = [on(0, -LEAF.back, 0), on(2 * LEAF.half, -LEAF.back, 0), on(0, -LEAF.back, 1)];
	const isFront = (b[0] - a[0]) * (d[1] - a[1]) - (b[1] - a[1]) * (d[0] - a[0]) < 0;
	const from = BLOCK.back / Math.max(0.001, s), knob = on(KNOB.from, -LEAF.back - KNOB.r * 0.75, KNOB.up);
	const past = 3 * LEAF.half;
	return {
		body: around([...rim(side(-round), LEAF), ...rim(side(round), LEAF), ...rim(side(-LEAF.back), LEAF, LEAF.edge * 0.75), ...rim(side(LEAF.back), LEAF, LEAF.edge * 0.75)]),
		face: arch(side(isFront ? -LEAF.back : LEAF.back), LEAF, LEAF.edge * 0.75),
		isFront,
		out: from >= 2 * LEAF.half ? null : lines([on(from, 0, -0.6), on(from, 0, 2.2), on(past, 0, 2.6), on(past, 0, -1)]),
		knob: { x: knob[0], y: knob[1], r: 4.35 },
		lay: (wide, down) => {
			const size = wide * 2 * LEAF.half, up = LEAF.high * (1 - down), step = 0.1, o = on(LEAF.half, -LEAF.back, up), x = on(LEAF.half + step, -LEAF.back, up), y = on(LEAF.half, -LEAF.back, up - step), k = size / 256 / step;
			const [ax, ay, bx, by] = [(x[0] - o[0]) * k, (x[1] - o[1]) * k, (y[0] - o[0]) * k, (y[1] - o[1]) * k];
			return `matrix(${[ax, ay, bx, by].map((value) => value.toFixed(4)).join(" ")} ${at([o[0] - 128 * (ax + bx), o[1] - 128 * (ay + by)])})`;
		},
	};
}
