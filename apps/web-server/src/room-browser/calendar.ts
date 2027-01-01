/**
 * Fields that take no typing: a day that is picked from a calendar, a slider that goes by the arrow keys, and a code with a box
 * for each of its letters. The room says what should stand there, and the app does the many small presses.
 */
import type { ElementHandle, Locator, Page } from "playwright";
import { monthNamed } from "./when-written.js";

/* eslint-disable @typescript-eslint/no-explicit-any */
export interface OwnWay {
	readOnly: boolean;
	slider: { now: number; least: number; most: number } | null;
	/** How many boxes for one letter each stand in a row from this one on. */
	boxes: number;
}

/** Run on the page through `ownWay`: whether this field is filled in another way than by typing. */
function wayOf(element: any): OwnWay {
	const number = (name: string) => Number(element.getAttribute(name) ?? Number.NaN);
	const input = element.tagName === "INPUT", single = (each: any) => each.maxLength === 1 && !each.readOnly && !each.disabled && each.getClientRects().length > 0;
	const all = input ? [...element.getRootNode().querySelectorAll("input")].filter(single) : [];
	return {
		readOnly: (input || element.tagName === "TEXTAREA") && element.readOnly === true,
		slider: !input && element.getAttribute("role") === "slider" ? { now: number("aria-valuenow"), least: number("aria-valuemin"), most: number("aria-valuemax") } : null,
		boxes: input && single(element) ? all.length - all.indexOf(element) : 0,
	};
}

const toPage = <T>(script: (element: any) => T): ((element: any) => T) => new Function("element", `const __name = (fn) => fn; return (${script.toString()})(element);`) as never;
export const ownWay = toPage(wayOf);
/** Run on the page: the boxes for one letter each, from this one on. */
export const boxesFrom = toPage((first: any): any[] => {
	const all = [...first.getRootNode().querySelectorAll("input")].filter((each: any) => each.maxLength === 1);
	return all.slice(all.indexOf(first));
});

interface Shown { heads: string[]; next: any; back: any; days: any[] }
/** Run on the page: the calendar that is open, by the smallest box that holds a month with its year and at least 28 days. Its links that lead elsewhere are left out. */
function calendarOf(): Shown | null {
	const page = globalThis as any, words = (each: any) => String(each.innerText ?? each.textContent ?? "").replace(/\s+/g, " ").trim();
	const roots: any[] = [page.document];
	for (let at = 0; at < roots.length && at < 40; at++) for (const each of roots[at].querySelectorAll("*")) if (each.shadowRoot) roots.push(each.shadowRoot);
	const seen = (each: any) => each.getClientRects().length > 0 && each.checkVisibility?.({ visibilityProperty: true });
	const leads = (each: any) => { const link = each.closest?.("a[href]"); return link !== null && link !== undefined && !/^(?:#|javascript:)/i.test(link.getAttribute("href") ?? ""); };
	const leaves = roots.flatMap((root) => [...root.querySelectorAll("*")]).filter((each: any) => each.children.length === 0 && seen(each));
	const numbers = leaves.filter((each: any) => /^\d{1,2}$/.test(words(each)) && Number(words(each)) <= 31 && Number(words(each)) >= 1);
	const head = /^\p{L}{3,12}\.?,?(?: de)? \d{4}$/u;
	let first: Shown | null = null, above = 0;
	for (let box = numbers[Math.floor(numbers.length / 2)]?.parentElement ?? null; box; box = box.parentElement) {
		const days = numbers.filter((each: any) => box.contains(each));
		if (days.length < 28) continue;
		const heads = [...box.querySelectorAll("*")].filter((each: any) => seen(each) && head.test(words(each)) && ![...each.children].some((inner: any) => head.test(words(inner)))).map(words);
		if (heads.length === 0) continue;
		// Two months side by side have their arrows around both. Further out stands a form's own "Next", which must not be taken for one.
		if (first && ++above > 3) return first;
		const presses = [...box.querySelectorAll("button,[role=button],a,[class*=next i],[class*=prev i]")].filter((each: any) => seen(each) && !leads(each) && !each.disabled && !/^\d+$/.test(words(each)));
		const says = (each: any) => [each.getAttribute("aria-label"), each.getAttribute("title"), words(each), each.getAttribute("class")].join(" ");
		const year = /year|jahr|année|año|anno|«|»/i;
		const turns = /month|monat|mois|\bmes\b|mese|calendar|\bcal\b|datepicker|[›→>‹←<]/i;
		const to = (way: RegExp) => presses.find((each: any) => way.test(says(each)) && !year.test(says(each)) && (!first || turns.test(says(each)))) ?? null;
		const shown: Shown = { heads, next: to(/next|forward|nächst|vor(?:wärts)?\b|suivant|siguiente|prossim|successiv|›|→|>/i), back: to(/prev|back|vorherig|zurück|précédent|anterior|precedent|‹|←|</i), days };
		if (shown.next || shown.back) return shown;
		first ??= shown;
	}
	return first;
}
const runs = (then: string) => new Function("want", `const __name = (fn) => fn; const shown = (${calendarOf.toString()})(); return (${then})(shown, want);`) as (want?: unknown) => any;
const headsShown = runs("(shown) => shown && shown.heads");
const pressToMonth = runs("(shown, want) => shown && shown[want]");
/** The day itself. The few days shown of the month before and after make a run too short to be a month. */
const dayWanted = runs(`(shown, { day, month }) => {
	if (!shown) return null;
	const said = (each) => String(each.innerText || each.textContent).trim();
	const months = [];
	for (const each of shown.days) (said(each) === "1" ? (months.push([]), months) : months.length > 0 ? months : [[]]).at(-1).push(each);
	return months.filter((each) => each.length >= 28)[month]?.find((each) => said(each) === String(day)) || null;
}`);

/** Opens the field's calendar, turns to the month and presses the day. Says why not where it can't. */
export async function pickDay(page: Page, field: Locator, iso: string, mine: () => void): Promise<string | null> {
	const [year, month, day] = iso.split("-").map(Number) as [number, number, number];
	const read = async (): Promise<number[] | null> => {
		const heads = (await page.evaluate(headsShown).catch(() => null)) as string[] | null;
		const at = heads?.flatMap((head) => {
			const [, name, of] = /^(\p{L}+)\D*(\d{4})$/u.exec(head) ?? [], named = name ? monthNamed(name) : null;
			return named ? [Number(of) * 12 + named - 1] : [];
		});
		return at && at.length > 0 ? [...new Set(at)] : null;
	};
	const press = async (found: ElementHandle | null): Promise<boolean> => {
		if (!found) return false;
		mine();
		return found.click({ timeout: 1_500 }).then(() => true, () => false);
	};
	const until = async <T>(look: () => Promise<T | null>, ms: number): Promise<T | null> => {
		for (const end = Date.now() + ms; ;) {
			const found = await look();
			if (found !== null || Date.now() > end) return found;
			await new Promise((resolve) => setTimeout(resolve, 60));
		}
	};
	let shown = await read();
	if (!shown) {
		mine();
		await field.click({ timeout: 2_500 });
		shown = await until(read, 1_500);
	}
	if (!shown) return "no calendar opened";
	const wanted = year * 12 + month - 1;
	for (let turns = 0; !shown.includes(wanted); turns++) {
		const way: string = wanted > Math.max(...shown) ? "next" : "back", was: string = shown.join();
		if (turns >= 36) return "its calendar doesn't go that far";
		if (!await press((await page.evaluateHandle(pressToMonth, way)).asElement() as ElementHandle | null)) return "its calendar doesn't turn to that month";
		const now: number[] | null = await until(async () => { const each = await read(); return each && each.join() !== was ? each : null; }, 1_500);
		if (!now) return "its calendar doesn't turn to that month";
		shown = now;
	}
	const found = (await page.evaluateHandle(dayWanted, { day, month: shown.indexOf(wanted) })).asElement() as ElementHandle | null;
	const off = await found?.evaluate(toPage((each: any) => { const cell = each.closest("button,[role=gridcell],td") ?? each; return cell.disabled === true || cell.getAttribute("aria-disabled") === "true" || /(?:^|[-_ ])disabled(?:$|[-_ ])/i.test(String(cell.className)); })).catch(() => false);
	if (off) return "that day can't be chosen there";
	return await press(found) ? null : "that day can't be pressed in its calendar";
}

/** Moves a slider that the page draws itself to a number, by the arrow keys. False where it doesn't follow. */
export async function slideTo(slider: Locator, wanted: number, mine: () => void): Promise<boolean> {
	const now = () => slider.getAttribute("aria-valuenow").then((said) => Number(said ?? Number.NaN));
	await slider.focus({ timeout: 2_500 });
	let at = await now();
	for (let presses = 0; at !== wanted && presses < 200; presses++) {
		mine();
		const way = wanted > at ? "ArrowRight" : "ArrowLeft";
		await slider.press(way, { timeout: 1_000 });
		const next = await now();
		// It stands still, or its steps go past the number: the nearest one below stays.
		if (!Number.isFinite(next) || next === at || (wanted > at ? next > wanted : next < wanted)) {
			at = next;
			break;
		}
		at = next;
	}
	return at === wanted;
}
