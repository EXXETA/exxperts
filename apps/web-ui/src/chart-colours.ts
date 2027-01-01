/** What a chart in a room is drawn with after the room's own colour, in this order, on the light ground and on the dark one. */
const OTHERS = {
	light: ["#c48901", "#4e54fe", "#3b008c", "#cc3287", "#349ecb", "#7b0500"],
	dark: ["#a459fe", "#c8840e", "#eedc17", "#16b4c3", "#fe749a", "#c8d9fe"],
} as const;

/** The colours that people who see red or green weakly are left with (Machado, Oliveira and Fernandes, 2009), beside what others see. */
const SEEN_AS = [
	[1, 0, 0, 0, 1, 0, 0, 0, 1],
	[0.152286, 1.052583, -0.204868, 0.114503, 0.786281, 0.099216, -0.003882, -0.048116, 1.051998],
	[0.367322, 0.860646, -0.227968, 0.280085, 0.672501, 0.047413, -0.01182, 0.04294, 0.968881],
] as const;

type Three = [number, number, number];
const cut = (part: number) => Math.min(1, Math.max(0, part));
function seen(colour: string, m: readonly number[]): Three {
	const [r, g, b] = [1, 3, 5].map((at) => parseInt(colour.slice(at, at + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as Three;
	const [x, y, z] = [0, 3, 6].map((at) => cut(m[at]! * r + m[at + 1]! * g + m[at + 2]! * b)) as Three;
	const l = Math.cbrt(0.4122214708 * x + 0.5363325363 * y + 0.0514459929 * z), n = Math.cbrt(0.2119034982 * x + 0.6806995451 * y + 0.1073969566 * z), s = Math.cbrt(0.0883024619 * x + 0.2817188376 * y + 0.6299787005 * z);
	return [0.2104542553 * l + 0.793617785 * n - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * n + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * n - 0.808675766 * s];
}

/** How well two colours are told apart by everyone, 1 and more being well. People who see fewer colours need less between them than others do. */
export function toldApart(one: string, other: string): number {
	const [all, ...few] = SEEN_AS.map((m) => { const a = seen(one, m), b = seen(other, m); return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]); });
	return Math.min(all! / 0.15, Math.min(...few) / 0.08);
}

/** The colours after the room's own, without the one that is most like it. */
export function chartOthers(own: string, ground: keyof typeof OTHERS): string[] {
	const near = OTHERS[ground].map((other) => toldApart(own, other)), out = near.indexOf(Math.min(...near));
	return OTHERS[ground].filter((_, at) => at !== out);
}
