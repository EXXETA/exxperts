/**
 * What a skill is about, read from its own words, so each has a picture that
 * says it. A skill's file holds no picture, and asking for one would be a
 * question nobody has: its name and the line under it already say enough.
 */
export type SkillKind = "mail" | "calendar" | "money" | "slides" | "table" | "chart" | "law" | "language" | "code" | "picture" | "sound" | "people" | "loud" | "web" | "place" | "health" | "check" | "talk" | "idea" | "folder" | "write" | "know-how";

// English and German, by the start of a word. Those that say most come first: an "invoice email" is mail, a "report on sales" a chart.
const WORDS: ReadonlyArray<[SkillKind, string]> = [
	["mail", "e-?mail|mails?\\b|inbox|newsletter|outreach|posteingang|gmail|outlook"],
	["calendar", "calendar|schedul|appointment|agenda|week plan|weekly plan|deadline|events?\\b|kalender|termin|wochenplan"],
	["money", "invoice|budget|expense|price|pricing|quote|payment|payroll|tax(?:es)?\\b|receipt|costs?\\b|accounting|rechnung|angebot|kosten|steuer|zahlung|beleg|spesen"],
	["slides", "slide|deck\\b|presentation|pitch|powerpoint|pptx|keynote|folie|präsentation"],
	["table", "spreadsheet|excel|xlsx|csv|table\\b|tabelle"],
	["law", "contract|legal|law\\b|nda\\b|compliance|gdpr|privacy|policy|terms|vertrag|recht|datenschutz|richtlinie"],
	["language", "translat|language|localis|localiz|übersetz|sprache"],
	["code", "code|coding|script|debug|developer|software|git\\b|github|api\\b|sql\\b|frontend|backend|deploy|programm"],
	["picture", "image|picture|photo|design|logo|brand(?! voice)|art\\b|visual|bild|foto|gestaltung|marke"],
	["sound", "podcast|audio|(?<!brand )voice|transcri|recording|video|music|aufnahme"],
	["people", "hiring|recruit|candidate|interview|onboarding|team\\b|people|\\bhr\\b|customer|client|bewerb|kunde|personal"],
	["loud", "social|linkedin|campaign|marketing|announce|press\\b|post\\b|posts\\b|kampagne|werbung"],
	["chart", "report|numbers|analy|metric|kpi|dashboard|statistic|forecast|trend|sales|bericht|zahlen|auswertung|umsatz"],
	["place", "travel|trip|flight|hotel|route|itinerary|reise"],
	["health", "health|medical|recipe|meal|fitness|diet|gesund|rezept"],
	["talk", "meeting|minutes|chat|conversation|feedback|support|reply|replies|besprechung|protokoll|gespräch|antwort"],
	["check", "check|review|proofread|tests?\\b|testing|quality|audit|validat|list\\b|prüf|kontroll"],
	["web", "web|website|seo\\b|search|research|browse|recherche|suche"],
	["idea", "idea|brainstorm|creative|strateg|plan|goal|idee|ziel"],
	["folder", "file|folder|archive|organi[sz]|sort\\b|tidy|datei|ordner|ablage"],
	["write", "brand voice|writ|texts?\\b|blog|article|story|draft|letter|document|docx|word\\b|pdf|summar|note|edit|style|tone|schreib|brief|artikel|zusammenfass|notiz"],
];
const PATTERNS = WORDS.map(([kind, words]) => [kind, new RegExp(`(?<![\\p{L}\\p{N}])(?:${words})`, "iu")] as const);

const kindIn = (words: string): SkillKind | undefined => PATTERNS.find(([, pattern]) => pattern.test(words))?.[0];

/** Its name says it before the line about it does. */
export function skillKind(name: string, description?: string | null): SkillKind {
	return kindIn(name.replace(/[_-]+/g, " ")) ?? (description ? kindIn(description) : undefined) ?? "know-how";
}
