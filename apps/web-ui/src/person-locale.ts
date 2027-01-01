import { language, languageTag } from "./words";

/**
 * The locale for the days and times a person reads: English words, in the order and with the clock (16:48 or 4:48 PM)
 * of the region their computer is set to. A browser knows only its own language, and on Windows that is the display
 * language: an English Windows set to a 24-hour region would read "4:48 PM". So the desktop app tells the region the
 * system names (ExxpertsRegion in its user agent, apps/desktop/src/main.ts). In a browser its language tells the region.
 */
export function localeOfRegion(userAgent: string): string | undefined {
	const tag = /\bExxpertsRegion\/([A-Za-z0-9-]+)/.exec(userAgent)?.[1];
	if (!tag) return undefined;
	try {
		const { region } = new Intl.Locale(tag);
		return region && `en-${region}`;
	} catch {
		return undefined;
	}
}

const dayFirst = (locale: string): boolean => new Intl.DateTimeFormat(locale, { dateStyle: "short" }).formatToParts(0).find(({ type }) => type === "day" || type === "month")?.type === "day";

/** English words with the days and the clock of another browser language: "de" gives "3 Dec" and 16:48. An English browser's own choice stays. */
export function englishOf(browser: string | undefined): string | undefined {
	if (!browser || /^en\b/i.test(browser)) return undefined;
	try {
		const region = new Intl.Locale(browser).maximize().region ?? "GB";
		// The clock is the language's own: English doesn't know that Brazil says 16:48, nor that 3/12 is a day in December there.
		return `en-${dayFirst(browser) && !dayFirst(`en-${region}`) ? "GB" : region}-u-hc-${new Intl.DateTimeFormat(browser, { hour: "numeric" }).resolvedOptions().hourCycle ?? "h23"}`;
	} catch {
		return "en-GB";
	}
}

/** For days with their names, "Monday, 3 December": English as the app writes it everywhere, or the language of its words. */
export const dayLocale = (): string => (language() === "en" ? "en-GB" : languageTag());
/** For counts, "1,200": as the app writes them in English, or as the language of its words does. */
export const numberLocale = (): string => (language() === "en" ? "en-US" : languageTag());

let locale: string | undefined | null = null;
export function personLocale(): string | undefined {
	// Another language than English brings its own days and months.
	if (language() !== "en") return languageTag();
	if (locale === null) locale = typeof navigator === "undefined" ? undefined : localeOfRegion(navigator.userAgent) ?? englishOf(navigator.language);
	return locale;
}
