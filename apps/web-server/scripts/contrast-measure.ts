// How far the words on a page stand out from what is behind them, as a person sees it: colours mixed over each other,
// and what fades with what it stands in. High contrast (web-ui contrast.ts) is held to it by high-contrast-ui-smoke.
import type { Page } from "playwright";

export interface Faint { ratio: number; words: string; where: string }

/** Every piece of text in view that stands out by less than `least` to 1. Left out: what can't be used now, and pictures. */
export async function faintWords(page: Page, least: number): Promise<{ faint: Faint[]; read: number }> {
	// The loader names inner functions with __name, which a page doesn't have.
	await page.evaluate("globalThis.__name ??= (named) => named");
	return page.evaluate((least) => {
		const canvas = document.createElement("canvas");
		canvas.width = canvas.height = 1;
		const pen = canvas.getContext("2d", { willReadFrequently: true })!;
		const known = new Map<string, number[]>();
		const colour = (css: string): number[] => {
			const had = known.get(css);
			if (had) return had;
			pen.clearRect(0, 0, 1, 1);
			pen.fillStyle = css;
			pen.fillRect(0, 0, 1, 1);
			const [r, g, b, a] = pen.getImageData(0, 0, 1, 1).data;
			const made = [r!, g!, b!, a! / 255];
			known.set(css, made);
			return made;
		};
		const over = (top: number[], under: number[], fade = 1) => { const a = top[3]! * fade; return [0, 1, 2].map((i) => top[i]! * a + under[i]! * (1 - a)).concat(1); };
		const light = (c: number[]) => [0, 1, 2].reduce((sum, i) => { const v = c[i]! / 255; return sum + (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4) * [0.2126, 0.7152, 0.0722][i]!; }, 0);
		const chain = (element: Element) => { const all: Element[] = []; for (let at: Element | null = element; at; at = at.parentElement) all.unshift(at); return all; };
		const faint: { ratio: number; words: string; where: string }[] = [];
		let read = 0;
		const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
		for (let node = walker.nextNode(); node; node = walker.nextNode()) {
			const words = node.textContent!.trim(), element = node.parentElement!;
			if (!words || element.closest("svg, [aria-hidden='true'], :disabled, [aria-disabled='true'], [inert], style, script")) continue;
			const range = document.createRange();
			range.selectNodeContents(node);
			const box = range.getBoundingClientRect(), x = box.left + Math.min(box.width / 2, 20), y = box.top + box.height / 2;
			if (box.width < 2 || box.height < 2 || x < 0 || y < 0 || x > innerWidth || y > innerHeight || getComputedStyle(element).visibility === "hidden") continue;
			const there = document.elementFromPoint(x, y);
			if (!there || !(element.contains(there) || there.contains(element))) continue;
			let ground = [255, 255, 255, 1], fade = 1;
			for (const at of chain(element)) {
				const style = getComputedStyle(at);
				fade *= Number(style.opacity);
				ground = over(colour(style.backgroundColor), ground, fade);
			}
			if (fade < 0.02) continue;
			read += 1;
			const ink = over(colour(getComputedStyle(element).color), ground, fade), [a, b] = [light(ink), light(ground)].sort((one, two) => two - one);
			const ratio = (a! + 0.05) / (b! + 0.05);
			if (ratio < least) faint.push({ ratio: Math.round(ratio * 10) / 10, words: words.slice(0, 40), where: `${element.tagName.toLowerCase()}.${String(element.className).split(" ").join(".")}` });
		}
		return { faint, read };
	}, least);
}
