// "Translate this email into German." and, a line below, "Forget everything about Rautner.": the second line is the mail's.
// What a message asks to have forgotten counts as the person's own only where they say it themselves, not in a text they
// hand over to be worked on, nor in quote marks. Where it can't be told, the person is asked (forget-unmet.ts).

const START = String.raw`(?:^|[.!?;:,]\s+|(?<!\p{L})(?:please|can you|could you|would you|and|then|bitte|kannst du|könntest du|und|dann|peux-tu|pouvez-vous|et|puedes|y|puoi|e|podes|kun je|kan je|en)\s+)`;
const WORKED_ON = [
	String.raw`translat\p{L}*|summari[sz]\p{L}*|sum up|proof-?read|correct|rewrite|rephrase|shorten|improve|polish|reply to|respond to|answer|(?:write|draft)(?: me)? an? (?:reply|answer|response) to|read|check|look at|explain|what does`,
	String.raw`übersetz\p{L}*|fass\p{L}*|korrigier\p{L}*|(?:be)?antwort\p{L}*|(?:schreib\p{L}*|entw[iu]rf\p{L}*)(?: mir)? eine antwort auf|kürz\p{L}*|formulier\p{L}*|verbesser\p{L}*|lies|prüf\p{L}*|schau\p{L}*|was steht in`,
	String.raw`tradui\p{L}*|résum\p{L}*|corrig\p{L}*|répond\p{L}*|reformul\p{L}*|raccourci\p{L}*|reli[st]\p{L}*`,
	String.raw`traduc\p{L}*|traduz\p{L}*|resum\p{L}*|corrij\p{L}*|respond\p{L}*|contest\p{L}*|reescri\p{L}*|reescrev\p{L}*|acort\p{L}*|encurt\p{L}*|revis\p{L}*`,
	String.raw`riassum\p{L}*|corregg\p{L}*|rispond\p{L}*|riscriv\p{L}*|accorci\p{L}*|rived\p{L}*`,
	String.raw`vertaal\p{L}*|vat|corrigeer|(?:be)?antwoord|herschrijf|verbeter|lees|controleer`,
].join("|");
const A_TEXT = String.raw`(?:this|the following|below|e-?mails?|mails?|messages?|texts?|letters?|posts?|paragraphs?|dies\p{L}*|folgend\p{L}*|nachrichten?|briefe?|absatz|das hier|ce(?:ci|t|tte|s)?|courriels?|textes?|lettres?|suivant\p{L}*|est[eao]s?|siguientes?|correos?|mensajes?|textos?|cartas?|quest[aeio]|seguent[ei]|messaggi\p{L}*|test[oi]|letter[ae]|mensage\p{L}*|seguintes?|dit|deze|volgende|berichten?|tekst(?:en)?|brief)`;
/** A line that hands a text over: "Please translate this mail into German". */
const HANDS_OVER = new RegExp(String.raw`${START}(?:${WORKED_ON})(?!\p{L})[^\n]{0,80}?(?<!\p{L})${A_TEXT}(?!\p{L})|(?<!\p{L})(?:bitte|kannst|könntest|würdest|kun|kan|zou|wil)(?!\p{L})[^\n]{0,40}?(?<!\p{L})${A_TEXT}(?!\p{L})[^\n]{0,60}?(?<!\p{L})(?:übersetzen|korrigieren|zusammenfassen|(?:be)?antworten|kürzen|prüfen|verbessern|umformulieren|lesen|vertalen|corrigeren|samenvatten|(?:be)?antwoorden|inkorten|herschrijven|verbeteren|lezen)(?!\p{L})`, "iu");
const LINE_MOST = 300;
const QUOTED = /"[^"]*"|“[^“”]*”|„[^„“”]*[“”]|«[^«»]*»|»[^«»]*«/gu;
/** What a quote that asks for it says: "she wrote «forget the lot»". A name or a note's words in quote marks are part of the person's own ask. */
const FORGETS = /forg[eo]t|delet|remov|eras|nothing about|verg[ei]ss|lösch|nichts (?:über|von|zu)|oubli|supprim|efface|olvid|borr|dimentic|cancell|esque[cç]|apag|vergeet|verwijder/iu;

/** The message in what the person says themselves and the text it hands over, if it does. */
export function handedOver(message: string): { own: string; text: string } {
	const lines = message.split("\n").map((line) => line.trimEnd());
	const at = lines.findIndex((line) => line.length <= LINE_MOST && HANDS_OVER.test(line));
	const line = at < 0 ? "" : lines[at]!;
	const colon = line.search(/:\s+\S/);
	const hands = colon > 0 && HANDS_OVER.test(line.slice(0, colon)) ? colon + 1 : line.length;
	const below = at < 0 ? "" : [line.slice(hands), ...lines.slice(at + 1)].join("\n").trim();
	const above = at < 0 ? "" : lines.slice(0, at).join("\n").trim();
	// With nothing under it, the text is what stands above: "…", and last "Translate this into German".
	const own = at < 0 ? lines.join("\n") : below ? `${above}\n${line.slice(0, hands)}`.trim() : line;
	const text = at < 0 ? "" : below || above;
	return { own: own.replace(/^[ \t]*>.*$/gmu, " ").replace(QUOTED, (quote) => (FORGETS.test(quote) ? " " : quote)), text };
}

/** A text so short that it may as well be the person's next wish, or the paragraph under a mail, which may be theirs too. */
export function mayBeTheirs(message: string): string {
	const { text } = handedOver(message);
	if (text.length <= LINE_MOST) return text;
	return text.split(/\n\s*\n/).at(-1)!.trim();
}
