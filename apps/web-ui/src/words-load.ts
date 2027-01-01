/**
 * Which language the page speaks, and its words, before anything of the page is drawn. Imported by start.ts alone.
 * A language takes a reload to change: texts stand in lists made once, and a page half in one and half in the other is
 * worse than a moment's wait.
 */
import { isLanguageChoice, LANGUAGES, type Language, type LanguageChoice } from "../../web-server/src/language-choice";
import { speak } from "./words";

const ADDRESS = "/api/settings/language";
/** The choice as this browser saw it last, so the page never opens in one language and turns to another. */
const KEY = "exxperts.language";
/** Left for the page that comes after a choice, which opens Settings again where it was made. */
const CHOSEN = "exxperts.languageChosen";
/** How long the first page in a new browser waits to hear the choice. */
const ASKS_FOR_MS = 2_000;

/**
 * Whether other languages are offered yet: not before every screen has its words in them, for half a page in German is
 * no German page. Until then `localStorage.setItem("exxperts.languages", "try")` and a reload show how far they are.
 */
export function languagesOffered(): boolean {
	try {
		return localStorage.getItem("exxperts.languages") === "try";
	} catch {
		return false;
	}
}

const loaders: Record<Exclude<Language, "en">, () => Promise<{ default: Record<string, string> }>> = {
	de: () => import("virtual:words/de"),
	fr: () => import("virtual:words/fr"),
	es: () => import("virtual:words/es"),
	it: () => import("virtual:words/it"),
};

let choice: LanguageChoice = "auto", offered: Exclude<Language, "en"> | null = null;
export const languageChoice = (): LanguageChoice => choice;
/** The computer's language, while its person knows the app in English only and hasn't been asked (language-offer.tsx). */
export const languageToOffer = (): Exclude<Language, "en"> | null => offered;

const speaks = (tag: string): Language | undefined => LANGUAGES.find(({ id }) => id === tag.slice(0, 2).toLowerCase())?.id;
/** What the computer or phone is set to, best first. The desktop app names them itself: its browser only knows the languages it was built with. */
function deviceTags(): readonly string[] {
	const named = /\bExxpertsLanguages\/([A-Za-z0-9,-]+)/.exec(navigator.userAgent)?.[1];
	return named ? named.split(",") : navigator.languages;
}
/** The first language of the computer that the app has, else English. */
export const deviceLanguage = (): Language => deviceTags().map(speaks).find((id) => id !== undefined) ?? "en";

/** "de" where the computer is set to Switzerland is "de-CH": its days, numbers and spelling. */
function placed(language: Language): string {
	const region = /\bExxpertsRegion\/[A-Za-z]+(?:-[A-Za-z]{4})?-([A-Z]{2})\b/.exec(navigator.userAgent)?.[1];
	return region ? `${language}-${region}` : deviceTags().find((tag) => speaks(tag) === language && tag.length > 2) ?? (language === "en" ? "en-US" : language);
}

function keep(next: LanguageChoice): void {
	choice = next;
	try { localStorage.setItem(KEY, next); } catch { /* Without storage every start asks the app. */ }
}

/** The app's choice, "ask" where its person still is to be asked; null where it can't be read. A shared server has none: there this browser's own holds. */
async function askApp(signal?: AbortSignal): Promise<LanguageChoice | "ask" | null> {
	try {
		const answer = await fetch(ADDRESS, { signal });
		if (answer.status === 404) return wasHereBefore() ? "ask" : null;
		const { language, asks } = await answer.json() as { language?: unknown; asks?: unknown };
		return !answer.ok || !isLanguageChoice(language) ? null : asks === true ? "ask" : language;
	} catch {
		return null;
	}
}

/** Whether this browser has shown the app before, by what it keeps. */
const wasHereBefore = (): boolean => {
	try { return Object.keys(localStorage).some((key) => /^exxperts\b/.test(key) && key !== KEY && key !== "exxperts.languages"); } catch { return false; }
};

/** Resolves once the page can be drawn. English never waits, but for a browser's first start. */
export async function startWords(): Promise<void> {
	if (!languagesOffered()) return;
	let kept: string | null = null;
	try { kept = localStorage.getItem(KEY); } catch { /* asked below */ }
	if (isLanguageChoice(kept)) {
		choice = kept;
		// One made on another device counts from this one's next start on: a page never turns to another language by itself.
		void askApp().then((next) => { if (next && next !== "ask") try { localStorage.setItem(KEY, next); } catch { /* the next start asks */ } });
	} else {
		const answer = await askApp(AbortSignal.timeout(ASKS_FOR_MS)) ?? "auto", own = deviceLanguage();
		if (answer !== "ask") keep(answer);
		// Not kept: the question stands at every start until it has its answer.
		else if (own !== "en") [choice, offered] = ["en", own];
	}
	const language = choice === "auto" ? deviceLanguage() : choice;
	const tag = placed(language);
	if (language === "en") return speak("en", {}, tag);
	try {
		const words = (await loaders[language]()).default;
		// Switzerland and Liechtenstein write no ß.
		speak(language, /^de-(?:CH|LI)\b/.test(tag) ? Object.fromEntries(Object.entries(words).map(([english, own]) => [english, own.replaceAll("ß", "ss")])) : words, tag);
		document.documentElement.lang = tag;
	} catch {
		// Its words can't be had, as without a connection: the app is there in English rather than not at all.
	}
}

/** Saves the choice; the page then loads again in it, unless it speaks that language already. False: not saved, and nothing changes. */
export async function chooseLanguage(next: LanguageChoice, spoken: Language): Promise<boolean> {
	const answer = await fetch(ADDRESS, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ language: next }) }).catch(() => null);
	await answer?.text().catch(() => "");
	if (!answer?.ok && answer?.status !== 404) return false;
	keep(next);
	offered = null;
	if ((next === "auto" ? deviceLanguage() : next) === spoken) return true;
	try { sessionStorage.setItem(CHOSEN, "1"); } catch { /* Settings stays closed */ }
	location.reload();
	return true;
}

/** Whether this page came up after a choice of language. `done` forgets it, once the page is back where it was made. */
export function cameWithLanguage(done = false): boolean {
	try {
		const came = sessionStorage.getItem(CHOSEN) !== null;
		if (done) sessionStorage.removeItem(CHOSEN);
		return came;
	} catch {
		return false;
	}
}
