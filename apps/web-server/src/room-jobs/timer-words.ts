/**
 * "Set a timer for 12 minutes for the pasta" as the reminder it is. A small AI said "It will ring when it's ready" with
 * nothing set, twice, and the app, which counts "in 12 minutes" itself, took no notice of a timer. Browser-safe.
 */
const COUNT = String.raw`(?<count>\d{1,3}|an?|one|two|three|four|five|six|ten|fifteen|twenty|thirty|eine[rn]?|zwei|drei|vier|fünf|sechs|zehn|fünfzehn|zwanzig|dreissig|dreißig|une?|deux|trois|quatre|cinq|dix|quinze|vingt|trente|una?|dos|tres|cuatro|cinco|diez|veinte|treinta|due|tre|quattro|cinque|dieci|quindici|venti|trenta)`;
const LENGTH = (unit: string): string => String.raw`${COUNT}[\s-]+(?<unit>${unit})(?!\p{L})`;
const ASKED = String.raw`^\s*(?:(?:hi|hey|hello|ok|okay|please|bitte|hallo|can you|could you|kannst du|peux-tu|puedes|puoi)[\s,]+(?:please\s+|bitte\s+)?)?`;
const END = String.raw`[\s.!?]*$`;
/** What it is for: one thing, and nothing the room should do then. */
const FOR = (word: string): string => String.raw`(?:,?\s+(?:${word})\s+(?<what>(?!\d)[\p{L}\p{N}'’-]+(?:\s(?!\d)[\p{L}\p{N}'’-]+){0,5}\s?))?`;
const PLEASE = String.raw`(?:,?\s+(?:please|bitte|s['’]il te plaît|por favor|per favore))?`;
const form = (words: string): RegExp => new RegExp(`${ASKED}${words}${PLEASE}${END}`, "iu");

const FORMS: ReadonlyArray<readonly [RegExp, (length: string, what?: string) => string]> = [
	[form(String.raw`(?:set|start|put|make)(?: up)?(?: me)?(?: an?| the)? timer (?:for|of|on|to) ${LENGTH("min(?:ute)?s?|hours?")}${FOR("for")}`), (length, what) => `Remind me in ${length} that the timer${what ? ` for ${what}` : ""} is up`],
	[form(String.raw`(?:set|start|put|make)(?: up)?(?: me)?(?: an?| the)? ${LENGTH("min(?:ute)?s?|hours?")} timer${FOR("for")}`), (length, what) => `Remind me in ${length} that the timer${what ? ` for ${what}` : ""} is up`],
	[form(String.raw`(?:stelle?|starte?|setze?|mach[e]?)(?: mir)?(?: bitte)?(?: einen| den)? timer (?:auf|für|von) ${LENGTH("min(?:uten?)?|stunden?")}${FOR("für")}`), (length, what) => `Erinnere mich in ${length} an den Timer${what ? ` für ${what}` : ""}`],
	[form(String.raw`(?:mets|lance|règle|démarre)(?:[- ]moi)? (?:un|le) minuteur (?:de|sur|à|pour) ${LENGTH("min(?:utes?)?|heures?")}${FOR("pour")}`), (length, what) => `Rappelle-moi dans ${length} que le minuteur${what ? ` pour ${what}` : ""} est terminé`],
	[form(String.raw`(?:pon|ponme|programa|inicia) (?:un|el) temporizador (?:de|a|para|por) ${LENGTH("min(?:utos?)?|horas?")}${FOR("para")}`), (length, what) => `Recuérdame en ${length} que el temporizador${what ? ` para ${what}` : ""} ha terminado`],
	[form(String.raw`(?:imposta|metti|avvia|fai partire)(?:mi)? (?:un|il) timer (?:di|da|per|a) ${LENGTH("min(?:uti|uto)?|or[ae]")}${FOR("per")}`), (length, what) => `Ricordami tra ${length} che il timer${what ? ` per ${what}` : ""} è finito`],
];

/** The same as a reminder counted from now, in the language it was asked in; null where the message asks for no timer, or for more. */
export function timerAsReminder(words: string): string | null {
	if (words.length > 200) return null;
	for (const [asks, reminder] of FORMS) {
		const { count, unit, what } = asks.exec(words)?.groups ?? {};
		if (count) return reminder(`${count} ${Number(count) > 1 && /^(?:minute|hour)$/i.test(unit!) ? `${unit}s` : unit}`, what?.trim());
	}
	return null;
}
