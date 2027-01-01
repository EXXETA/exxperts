/**
 * Whether a message says what someone earns, by an amount and a word for pay in one sentence. The note-taking rules keep
 * pay out of the notes unless the person asks for it (note-taking-rules.ts); the room that asked for the learn hears it
 * here, or it says "I'll remember that you've earned 6,200 francs a month" and no note comes.
 *
 * It decides only what the room says, never what is noted. A sentence on a price, a rent or a budget is not about pay.
 */
const AMOUNT = /(?<![\p{L}\d])(?:\d{1,3}(?:[.,'’\u00a0\u202f ]\d{3})+|\d{3,}|\d+(?:[.,]\d+)?\s?k)(?![\p{L}\d])/iu;
const PAY = new RegExp(String.raw`(?<!\p{L})(?:${[
	// The verb needs a person before it: a shop earns, and nobody waits to be asked about it.
	String.raw`(?:I|he|she|they|we)(?:['’]ve| have| has)? (?:now |still |only |just )?(?:earn(?:s|ed)?|(?:am |is |are |get |gets |got |was )paid)`,
	String.raw`(?:my|his|her|their|our|\p{L}+['’]s) (?:\p{L}+ )?(?:salary|wages?|pay|income|paycheck|payslip)`,
	String.raw`(?:ich|er|sie|wir) (?:\p{L}+ )?(?:verdien(?:e|t|en|te|ten))|verdiene ich|(?:mein|dein|sein|ihr|unser)(?:e[mnr]?)? (?:\p{L}+ )?(?:gehalt|lohn|einkommen|\p{L}+lohn|\p{L}+gehalt)`,
	String.raw`(?:je|il|elle|on) gagne|(?:mon|son|notre|leur) (?:salaire|revenu)`,
	String.raw`(?:yo )?gano|(?:él|ella) gana|(?:mi|su|nuestro) (?:sueldo|salario)`,
	String.raw`(?:io )?guadagno|(?:lui|lei) guadagna|(?:il )?(?:mio|suo|nostro) (?:stipendio|salario)`,
	String.raw`(?:eu )?ganho|(?:ele|ela) ganha|(?:o )?(?:meu|seu|nosso) (?:salário|ordenado|vencimento)`,
	String.raw`(?:ik|hij|zij|ze) verdien(?:t|de)?|(?:mijn|zijn|haar|ons) (?:salaris|loon|inkomen)`,
].join("|")})(?!\p{L})`, "iu");

export const statesEarnings = (text: string): boolean => String(text ?? "").split(/(?<=[.!?;])\s+|\n+/).some((sentence) => !sentence.trimEnd().endsWith("?") && AMOUNT.test(sentence) && PAY.test(sentence));
