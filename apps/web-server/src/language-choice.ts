/** The languages the app's own words come in, each by its own name. */
export const LANGUAGES = [
	{ id: "en", name: "English" },
	{ id: "de", name: "Deutsch" },
	{ id: "fr", name: "Français" },
	{ id: "es", name: "Español" },
	{ id: "it", name: "Italiano" },
] as const;
export type Language = (typeof LANGUAGES)[number]["id"];

/** What is chosen in Settings: one of them, or the computer's own. */
export type LanguageChoice = Language | "auto";
export const isLanguageChoice = (value: unknown): value is LanguageChoice => value === "auto" || LANGUAGES.some(({ id }) => id === value);
