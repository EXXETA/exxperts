/**
 * Which language a sentence is in, from the words it cannot do without. Enough
 * to pick how a line is pronounced; anything finer would need a model. Shared
 * by the server, which speaks, and the page, whose own spoken lines follow the
 * conversation.
 */
export const SPOKEN_LANGUAGES = ["en", "de", "fr", "es"] as const;
export type SpokenLanguage = (typeof SPOKEN_LANGUAGES)[number];

/** A word of two languages stands in both, so that it decides nothing: "in" alone made "Ankunft in Basel um 9:30 Uhr" English. */
const TELLING: Record<SpokenLanguage, ReadonlySet<string>> = {
	en: new Set("the and is not i with for on a an you we to of it are in that this have please what how was no".split(" ")),
	de: new Set("der die das und ist nicht ich mit für auf ein eine einen sie wir zu sind im den dem auch es bitte was wie gleich guten danke noch in an um".split(" ")),
	fr: new Set("le la les et est pas je avec pour sur un une vous nous il elle sont dans des du de ce cette aussi que qui bonjour merci on à a".split(" ")),
	es: new Set("el la los las y es no yo con para por un una usted nosotros son en del de que se lo está hola gracias también cómo a".split(" ")),
};

/** The language with the most telling words; `fallback` when none has more than it. */
export function guessLanguage(text: string, fallback: SpokenLanguage = "en"): SpokenLanguage {
	const words = text.toLowerCase().split(/[^\p{L}]+/u);
	const count = (language: SpokenLanguage) => words.filter((word) => TELLING[language].has(word)).length;
	let best = fallback;
	for (const language of SPOKEN_LANGUAGES) if (count(language) > count(best)) best = language;
	// "No" is English too: an answer of that one word would turn an English conversation Spanish.
	return words.filter((word) => TELLING[best].has(word)).every((word) => word === "no") ? fallback : best;
}
