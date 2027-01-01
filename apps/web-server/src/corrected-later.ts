// What the person put right further down in the same part of a chat.
//
// "The rent goes to Seebank." "Correction: it goes to Talbank, no longer to Seebank." The learn notes Talbank and names the
// second message alone. The first one then looked like something told that no note holds, and the small call that asks for
// such things (told-not-noted.ts) was shown it without the correction: beside the note on Talbank it read as the newer
// word, and in 13 chats of 20 a small AI wrote "Rent is now paid to Seebank, not Talbank". So what was put right is asked
// for no more; only what else the same message tells is.

import { tellingWords } from "./note-provenance.js";
import { datesIn, namesAWeekday, WEEKDAY_OF } from "./years-in-notes.js";

const word = (forms: string) => new RegExp(String.raw`(?<!\p{L})(?:${forms})(?!\p{L})`, "iu");

/** Says outright that something told before is wrong or over. */
const PUTS_RIGHT = word([
	String.raw`correct(?:ion|ing)|I was wrong|(?:that|this|it) was wrong|that['’]s wrong|(?:my|a) mistake|I (?:got|had) (?:that|it) wrong|misspoke|mistyped|scrap that|I meant|no longer|not (?:any ?more|\p{L}+ but)|(?:is|are|was|were)n['’]t|any ?more|instead|rather than|back to|after all|(?:has|have|was|were|is|are|been) (?:now )?(?:moved|changed|postponed|brought forward|replaced)|(?:it |that )?(?:moved|changed|switched) (?:to|from)`,
	String.raw`korrektur|korrigier\p{L}*|berichtig\p{L}*|(?:war|ist|stimmt) (?:so )?(?:falsch|nicht|nicht mehr)|falsch|geirrt|vertan|verschrieben|verwechselt|ich mein(?:e|te)|nicht mehr|sondern|stattdessen|statt|anstatt|zurück (?:zu\p{L}*|auf)|doch|(?:verschoben|geändert|verlegt|vorgezogen|ersetzt)`,
	String.raw`rectificati(?:on|f)|je me suis tromp\p{L}*|c['’]était faux|erreur|(?:ne|n['’])\s?\p{L}+ plus|non plus|plutôt|au lieu|finalement|en fait|je voulais dire|(?:déplacé|changé|reporté|avancé|remplacé)e?s?`,
	String.raw`correcci[oó]n|corrijo|me equivoqué|estaba mal|un error|ya no|en vez|en lugar|al final|quería decir|(?:cambiad|movid|aplazad|sustituid)[oa]s?|vuelve a|volvemos a`,
	String.raw`correzione|correggo|mi sono sbagliat[oa]|era sbagliat[oa]|errore|non (?:\p{L}+ )?più|invece|al posto|alla fine|volevo dire|(?:spostat|cambiat|rinviat|sostituit)[oaie]|torniamo a`,
	String.raw`corre[cç]ão|corrijo|enganei-me|me enganei|estava errad[oa]|um erro|já não|não (?:\p{L}+ )?mais|em vez|afinal|queria dizer|(?:mudad|adiad|trocad|substituíd)[oa]s?|voltamos a`,
	String.raw`correctie|vergist|was fout|klopt niet|niet meer|niet langer|in plaats|toch|ik bedoel(?:de)?|(?:verplaatst|gewijzigd|veranderd|verzet|vervangen)|terug naar`,
].join("|"));
/** Says the new value and nothing else, of what stands right above: "Make that Thursday." With no value in it, it is a job: "Make it shorter." */
const MAKE_THAT = word("(?:make|change|move|switch) (?:it|that|this)(?: to)?|(?:mach|sagen wir|sag)(?: das| es| lieber)?(?: auf| zu)?");
/** From now on something holds that may not have before: with more of the same words in it, that is a change too. Not "new": "a new" one may be another. */
const FROM_NOW = word(String.raw`from now on|(?:is|are|it['’]s|goes?) now|now|actually|wait|sorry|oops|ab (?:jetzt|sofort|heute)|von nun an|jetzt|eigentlich|moment|désormais|dorénavant|maintenant|attends?|pardon|a partir de (?:ahora|agora)|ahora|en realidad|espera|perdón|d['’]ora in poi|adesso|ora|in realtà|aspetta|scusa|agora|na verdade|desculpa|vanaf nu|voortaan|nu|eigenlijk|wacht`);

/** Opens a message that is a correction and nothing else. */
const CORRECTION = word(String.raw`correction|I was wrong|my mistake|I misspoke|korrektur|berichtigung|ich habe mich (?:geirrt|vertan)|rectification|erratum|je me suis tromp\p{L}*|corrección|me equivoqué|correzione|mi sono sbagliat[oa]|corre[cç]ão|enganei-me|me enganei|correctie|ik heb me vergist`);
/** What stands right after it is the old value: "no longer to Seebank", "instead of 40", "nicht mehr bei Frei". A bare "not" is that only close by: "not at Seebank", but not "I have not told Ida". */
const THE_OLD = String.raw`(?<!\p{L})(?:(?:no longer|(?:moved|changed|switched|postponed|brought forward) from|instead of|rather than|nicht mehr|statt|anstatt|non plus|ne \p{L}+ plus|au lieu d[eu]|ya no|en (?:vez|lugar) de|non più|invece d[eiao]\p{L}*|al posto d[eiao]\p{L}*|já não|não mais|em vez d[eao]|niet (?:meer|langer)|in plaats van)(?!\p{L})[^.!?;:]{0,24}?|(?:not(?! only)|\p{L}+n['’]t|nicht(?! nur)|plus|pas|no|non|não|niet)(?!\p{L})(?:\s+(?:the|from|with|beim|über|chez|dans|para|\p{L}{1,3})){0,2}\s+)`;
/** Words that stand in any two sentences. */
const COMMON = new Set("goes going gets from with have also there here then than when what which your their them they this that will would must should could about after before again only just more very much many some into over like need needs want wants says said made make takes take used well back today later still yes and but not now new please thanks okay correction korrektur wrong longer instead actually moved changed nicht mehr noch auch eine einen einem einer eines unser unsere mein meine sein seine ihre wird werden wurde haben sind waren über unter nach beim zum zur vom von mit für aber oder dann doch jetzt neue neuer neues immer geht gibt kommt statt sondern heute dans avec pour plus mais nous vous elle elles leur leurs sont était être fait faire tout cette para pero como este esta esto está están tiene muy más ella ellos nuestro nuestra della delle dello degli sono questo questa anche come quando nostra nostro mais como está estão nossa nosso isto esse essa voor maar niet onze deze zijn heeft naar wordt".split(" "));

/** What was worked out for a text, until this turn of the event loop ends: a learn holds each sentence of a long chat against every later message, and reading them anew each time held the app up for seconds. */
const kept = new Map<string, Map<string, unknown>>();
/** Looked up by the text itself, never by a longer key made of it: putting such keys together was most of the time in a chat of long messages. */
function once<T>(name: string, read: (text: string) => T): (text: string) => T {
	return (text) => {
		let texts = kept.get(name);
		if (!texts) {
			if (kept.size === 0) setImmediate(() => kept.clear());
			kept.set(name, (texts = new Map()));
		}
		if (!texts.has(text)) texts.set(text, read(text));
		return texts.get(text) as T;
	};
}

const sentencesOf = once("sentences", (text): readonly string[] => text.split(/(?<=[^\d\s][.!?])\s+|(?<=\d[.!?])\s+(?=\p{Lu})|\n+/u).map((sentence) => sentence.trim()).filter(Boolean));
/** The words that say what a text is about: not its figures, which are what changes. A short one only as a name: "Ida", "HR". */
const matterOf = once("matter", (text): ReadonlySet<string> => new Set((text.match(/[\p{L}][\p{L}'’-]*/gu) ?? []).filter((each) => [...each].length >= 4 || /^\p{Lu}[\p{L}]+$/u.test(each)).map((each) => each.toLowerCase()).filter((each) => !COMMON.has(each) && tellingWords(each).length > 0)));
const sharedOf = (one: string, other: string): number => { const there = matterOf(other); return [...matterOf(one)].filter((each) => there.has(each)).length; };
/** The names and figures of a sentence: one of them right after "no longer" is the old value. */
const valuesOf = once("values", (text): readonly string[] => [...text.matchAll(/(?<=[\p{L}\p{N},]\s)\p{Lu}[\p{L}\p{N}-]+|\p{N}[\p{N}.,:'’]*\p{N}%?|\p{N}+%?/gu)].map(([value]) => value));
const weekdayIn = (value: string) => value.toLowerCase().replace(/(?<=day|tag)s$/, "");
const kindOf = once("kind", (value) => (/\p{N}/u.test(value) ? "figure" : WEEKDAY_OF.has(weekdayIn(value)) ? "weekday" : "name"));
/** What a correction may call the thing it is about: "The appointment has moved to Thursday", of the dentist. */
const THE_THING = word("appointments?|meetings?|dates?|times?|price|termin|zeit|uhrzeit|preis|betrag|rendez-vous|heure|prix|montant|cita|hora|precio|importe|appuntamento|orario|prezzo|importo|compromisso|preço|afspraak|tijd|prijs|meant|mein(?:e|te)|final|dire|decir|departure|start|abflug|abfahrt|beginn|départ|début|salida|partenza|move|switch|change|mach|sagen|lieber");
/** Words of three letters that may open a sentence and are no name: "Lea" is one. */
const NO_SHORT_NAME = /^(?:the|our|his|her|its|and|but|now|not|yes|who|der|die|das|den|dem|ein|wir|ich|sie|ihr|und|les|mon|ton|son|mes|ses|une|del|los|las|una|sus|mis|mio|mia|gli|nos|per|due|het|een|het|ons)$/;
/** The words of a sentence that name what it is about, beside the names, days and figures that may have changed, in the order they stand; what is counted is one: "150 Wörter". */
const thingsIn = once("things", (text): readonly string[] => {
	const counted = new Set([...text.matchAll(/\p{N}\s+(\p{L}+)/gu)].map(([, each]) => each!.toLowerCase()));
	const values = new Set(valuesOf(text).map((value) => value.toLowerCase()).filter((value) => !counted.has(value)));
	return [...matterOf(text)].filter((each) => ([...each].length >= 4 || ([...each].length === 3 && !NO_SHORT_NAME.test(each))) && !values.has(each) && !WEEKDAY_OF.has(weekdayIn(each)) && !THE_THING.test(each) && !PUTS_RIGHT.test(each));
});
/** Whether each opens with a thing the other doesn't speak of: "Our plumber charges 90", "Our electrician now charges 110". */
const apart = (one: string, other: string): boolean => {
	const [first] = thingsIn(one), [second] = thingsIn(other);
	return first !== undefined && second !== undefined && !matterOf(other).has(first) && !matterOf(one).has(second);
};
/** The weekdays of a sentence, in the languages that write them small too: "martedì". */
const weekdaysOf = once("weekdays", (text): ReadonlySet<number> => new Set((text.match(/\p{L}+/gu) ?? []).flatMap((each) => WEEKDAY_OF.get(weekdayIn(each)) ?? [])));
/** Which one it is, by its number: "Invoice 4471 was paid", "Room 12 is for Huber". */
const numberedOf = once("numbered", (text): string | undefined => /^\P{L}*(?:(?:the|our|my|die|der|das|unsere?|meine?|le|la|les|el|il|o|a|de|het|onze?)\s+)?(\p{L}{3,}\s+(?:no\.? |nr\.? |n° ?)?\p{N}+\p{L}?)\s+(?:is|was|are|has|goes|starts|costs|ist|war|wird|wurde|hat|geht|kostet|est|a|va|es|fue|ha|está|è|va|foi|is|heeft|gaat)(?!\p{L})/iu.exec(text)?.[1]?.toLowerCase());
/** As it holds too: "The course on Thursday is full now as well". */
const AS_WELL = word("also|too|as well|auch|ebenfalls|aussi|également|también|anche|pure|também|ook|eveneens");
/**
 * Whether two sentences of the same kind tell two facts that both hold. Each about a thing of its own, or where a name
 * and a day or figure differ at once: "The Bern shop opens at 8", "The Basel shop now opens at 9". A few words that name
 * a thing not spoken of above are no correction either (`elsewhere`): "The choir has moved to Thursday", after "Yoga is
 * on Tuesday", or "Make it 200 words", after what the rent is.
 */
function twoFacts(sentence: string, { told, namesOld, saysWrong }: { told: string; namesOld: boolean; saysWrong: boolean }, replaced: readonly string[], elsewhere: boolean): boolean {
	if (elsewhere && !namesOld && thingsIn(told).length > 0) return true;
	if (saysWrong) return false;
	const [one, another] = [numberedOf(sentence), numberedOf(told)];
	if (apart(sentence, told) || (one !== undefined && another !== undefined && one !== another)) return true;
	const [was, is] = [weekdaysOf(sentence), weekdaysOf(told)];
	const other = replaced.some((value) => kindOf(value) !== "name") || (is.size > 0 && was.size > 0 && ![...is].some((day) => was.has(day)));
	return !namesOld && (AS_WELL.test(told) || (other && replaced.some((value) => kindOf(value) === "name")));
}
/** As a form to look for: "Tuesdays" is found as "Tuesday" too. */
const escaped = (text: string) => (kindOf(text) === "weekday" ? `${weekdayIn(text)}s?` : text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
/** The sentences of a message, one that only says "I was wrong" with the next: a "not" in one of them says nothing of what another tells. */
const thoughtsOf = (text: string): string[] => {
	const each = sentencesOf(text);
	return each.map((sentence, at) => (PUTS_RIGHT.test(sentence) && matterOf(sentence).size < 2 && each[at + 1] ? `${sentence} ${each[at + 1]}` : sentence));
};

const WEEKDAY = String.raw`(?:${[...WEEKDAY_OF.keys()].join("|")})`;
const MONTH = String.raw`(?:jan|feb|fév|mar[csz]|märz|maart|a[pbv]r|ma[iy]|mei|mag|mayo|jun|juin|giu|jul|juil|lug|a[ug][go]|août|sep|set|o[ckt]t|out|nov|de[czs]|déc|dic)\p{L}*\.?`;
/** Says from which day on: a weekday, a day with its month, a month, "next week". Not "from Tuesday to Thursday", where the first is what was. */
const FROM_A_DAY = new RegExp(String.raw`(?<!(?:mov(?:ed|es?|ing)|chang(?:ed?|es|ing)|switch(?:ed|es)?|postponed|brought forward) (?:it |that |this )?)(?<!\p{L})(?:from|after|nach|après|después de|depois d[eoa]|dopo|starting(?: (?:on|in|from))?|beginning|as (?:of|from)|ab(?: dem)?|vom|à (?:partir|compter) d[eu]s?|dès|desde|a partir d[eo]l?|a partire da\p{L}*|d[ao]l?l?|vanaf)\s+(?:l['’])?(?:(?:the|le|la|el|o|il|den|dem|de|het|lunes)\s+)?(?:next|coming|nächst\p{L}*|kommend\p{L}*|prochain\p{L}*|próxim\p{L}*|prossim\p{L}*|volgend\p{L}*|(?:semaine|mois|année|mes|semana|año|ano|mese|settimana|anno) (?:prochain\p{L}*|que v\p{L}+|próxim\p{L}*|prossim\p{L}*)|(?:new year|neujahr|easter|ostern|christmas|weihnachten|the holidays|(?:den |de[nm] )?(?:\p{L}+)?ferien|nouvel an|año nuevo|ano novo|capodanno)|${WEEKDAY},?|(?:\d{1,2}(?:st|nd|rd|th|er|º|\.)?\s*(?:(?:of|de)\s+)?)?${MONTH}|\d{1,2}[./]\s?\d{1,2}(?:[./]|(?!\d))|\d{4}-\d{2})(?!\p{L})(?!,?\s*(?:\d{1,2}(?:[:.]\d\d|st|nd|rd|th|\.)?\s*)?(?:-|–|to|until|till|bis|auf|au|al|hasta|até|a|ao|tot|naar)\s)`, "iu");

/** The names of a text, each as a whole, without days and months: "Imra Solano" is one. */
const namesOf = once("names", (text): readonly string[] => [...text.matchAll(/(?<=[\p{L}\p{N},]\s)\p{Lu}[\p{L}\p{N}-]+(?:\s\p{Lu}[\p{L}\p{N}-]+)*/gu)].map(([name]) => name).filter((name) => kindOf(name) !== "weekday" && !IS_MONTH.test(name)));
const IS_MONTH = new RegExp(`^${MONTH}$`, "iu");
const wholeWord = once("whole", (value) => new RegExp(`(?<![\\p{L}\\p{N}])${escaped(value)}(?![\\p{L}\\p{N}])`, "iu"));
const lowered = once("lowered", (text) => text.toLowerCase());
const lettersOf = once("letters", (value) => (kindOf(value) === "weekday" ? weekdayIn(value) : value.toLowerCase()));
/** Whether the letters of a value stand in a text at all: most don't, and this says so without a pattern. */
const mentions = (text: string, value: string) => lowered(text).includes(lettersOf(value));
const holds = (text: string, value: string) => mentions(text, value) && wholeWord(value).test(text);
/** The one value of its kind that the later sentence has another for: Tuesday, where that says Thursday. With two of a kind on either side code can't tell which one changed. */
function replacedIn(sentence: string, told: string): string[] {
	return (["figure", "weekday", "name"] as const).flatMap((kind) => {
		const of = (text: string, other: string) => [...new Set(kind === "name" ? namesOf(text) : valuesOf(text).filter((value) => kindOf(value) === kind))].filter((value) => !holds(other, value));
		const [was, is] = [of(sentence, told), of(told, sentence)];
		return was.length === 1 && is.length === 1 ? was : [];
	});
}

/** "Von Dienstag auf Mittwoch verschoben", "moved from the Old Mill to the school". */
const movedFrom = once("moved from", (value) => new RegExp(`(?<!\\p{L})(?:from|von|vom|du|de|del|dalla?|da|van)\\s+(?:(?:the|der|dem|la|le|el|il|o|a|de|het)\\s+)?${escaped(value)}\\s+(?:to|auf|zu\\p{L}*|nach|in|au|à|al|alla|a|ao|para|naar)(?!\\p{L})`, "iu"));
/** "No longer to Seebank". */
const namedAsOld = once("named as old", (value) => new RegExp(`${THE_OLD}(?<![\\p{L}\\p{N}])${escaped(value)}(?![\\p{L}\\p{N}])`, "iu"));

const OLD_NAMED = new RegExp(THE_OLD, "iu");
/** What a thought tells, with the ways it can put something right; null where it has none. */
function signsIn(told: string) {
	const signs = { told, putsRight: PUTS_RIGHT.test(told), makeThat: MAKE_THAT.test(told), saysWrong: CORRECTION.test(told), fromNow: FROM_NOW.test(told), namesOld: OLD_NAMED.test(told) };
	return signs.putsRight || signs.makeThat || signs.fromNow || signs.namesOld ? signs : null;
}
/** The thoughts of a message, without its questions; `today`: also without what changes only from a day on. */
const readLater = once("later", (later) => thoughtsOf(later).map((words) => {
	const all = sentencesOf(words).filter((each) => !/[?？¿]\s*$/.test(each));
	return { any: signsIn(all.join(" ")), today: signsIn((CORRECTION.test(words) ? all : all.filter((each) => !FROM_A_DAY.test(each))).join(" ")) };
}));

/** The answers of putRightIn for a later message, each asked for up to four times in a learn: of a note, of its message, and of what was put right. */
const answersOf = once("answers", () => ({ next: new Map<string, string[] | null>(), further: new Map<string, string[] | null>() }));
function putRightIn(later: string, sentence: string, next: boolean): string[] | null {
	const answers = answersOf(later)[next ? "next" : "further"];
	if (!answers.has(sentence)) answers.set(sentence, readPutRight(later, sentence, next));
	return answers.get(sentence)!;
}

/** The values of `sentence` that `later` makes old, none of them where it only says that it was wrong; null where it doesn't put it right. `next`: nothing of the person's stands between the two, so "Make that 19:15" means it. */
function readPutRight(later: string, sentence: string, next: boolean): string[] | null {
	if (/[?？¿]\s*$/.test(sentence)) return null;
	const thoughts = readLater(later);
	if (!thoughts.some(({ any, today }) => any || today)) return null;
	// What changes only from a day on leaves today's value standing: "From 1 January the rent goes to Talbank, no longer to Seebank."
	const itself = FROM_A_DAY.test(sentence) ? "any" : "today";
	for (const thought of thoughts) {
		const signs = thought[itself];
		if (!signs) continue;
		const { told, putsRight: right, saysWrong } = signs;
		const shared = sharedOf(sentence, told);
		const named = valuesOf(sentence).filter((value) => mentions(told, value) && ((signs.namesOld && namedAsOld(value).test(told)) || (right && movedFrom(value).test(told))));
		if (named.length > 0) return named;
		const isShort = next && told.length <= 80 && matterOf(told).size <= 2;
		const replaced = replacedIn(sentence, told);
		if (replaced.length > 0 && twoFacts(sentence, signs, replaced, isShort && shared === 0)) continue;
		if (isShort && signs.makeThat) {
			if (replaced.some((value) => kindOf(value) !== "name")) return replaced.filter((value) => kindOf(value) !== "name");
			continue;
		}
		if (right && (shared >= 2 || (shared > 0 && saysWrong) || isShort)) {
			// A name it doesn't repeat may be whom it is about: another job, another site.
			const others = !saysWrong && !isShort && namesOf(sentence).some((name) => !holds(told, name) && !replaced.includes(name));
			if (replaced.length > 0 && !others) return replaced;
			if (valuesOf(sentence).length === 0 || valuesOf(told).length === 0) return [];
			continue;
		}
		if (signs.fromNow && replaced.length > 0 && shared >= 2 && shared * 2 >= matterOf(sentence).size && !namesOf(sentence).some((name) => !holds(told, name) && !replaced.includes(name))) return replaced;
	}
	return null;
}
const putsRight = (later: string, sentence: string, next: boolean): boolean => putRightIn(later, sentence, next) !== null;

/** Takes the last correction back: "Back to the old one after all", "Doch wieder wie vorher". */
const BACK = word([
	String.raw`back to (?:the )?(?:old|first|original|previous|earlier|before|how it was|what it was|normal)|(?:the )?(?:old|first|original) (?:one )?after all|(?:as|like) (?:it was |we had it )?before|(?:keep|stay with|stick with|leave) (?:it )?(?:at )?the (?:old|first|original)`,
	String.raw`zurück (?:zum|zur|zu der|zu dem) (?:alten|ersten|vorherigen|ursprünglichen|früheren)|(?:doch )?wieder (?:wie (?:vorher|zuvor|früher)|(?:das|der|die|den) alte\p{L}*)|(?:es )?bleibt (?:doch )?(?:beim|bei der|bei dem) (?:alten|ersten)`,
	String.raw`(?:retour|on revient) (?:à|au|à la) (?:l['’])?(?:ancien\p{L}*|premi\p{L}+)|comme avant|vuelta (?:al|a la) (?:anterior|primer[oa]?|de antes)|como antes|torniamo (?:al|alla) (?:vecchi[oa]|prim[oa])|come prima|voltamos (?:ao|à) (?:antig[oa]|primeir[oa])|terug naar (?:de|het) (?:oude|eerste)|zoals eerst`,
].join("|"));

const takesBack = once("takes back", (text) => BACK.test(text));

/** What the person wrote after `at` that still counts: a correction they took back does not. */
function whatCounts(hers: readonly string[], at: number): Array<{ words: string; next: boolean }> {
	const later = hers.slice(at + 1).map((words, n) => ({ words, next: n === 0 }));
	return later.filter(({ words }, n) => takesBack(words) || !later.slice(n + 1).some((back, gap) => takesBack(back.words) && (gap === 0 || sharedOf(words, back.words) > 0)));
}

/**
 * What of the person's message `at` still stands after all they wrote below it: the message itself where nothing put it
 * right, else the sentences that were not, "" where none is left. `hers`: their own words, oldest first.
 */
export function stillStands(hers: readonly string[], at: number): string {
	const later = whatCounts(hers, at);
	const each = sentencesOf(hers[at] ?? "");
	// "Back to the old one" two messages on means the first value again, not this one, unless it stands right below.
	const left = each.filter((sentence) => !later.some(({ words, next }) => (!takesBack(words) || next) && putsRight(words, sentence, next)));
	return left.length === each.length ? hers[at] ?? "" : left.join(" ");
}

/** Whether a note or a sentence tells a change that comes on a day: "Rent goes to Talbank from 1 March". */
export const changesOnADay = (text: string): boolean => FROM_A_DAY.test(text);

/** Whether a later message is about something this one tells, so that whoever reads the one has to see the other. */
export const onTheSame = (message: string, later: string): boolean => takesBack(later) || sharedOf(message, later) > 0;

/** Which of `hers` put the message `at` right. */
export function putRightBy(hers: readonly string[], at: number): number[] {
	const each = sentencesOf(hers[at] ?? "");
	return hers.flatMap((words, n) => (n > at && each.some((sentence) => putsRight(words, sentence, n === at + 1)) ? [n] : []));
}

/** What a note may name an old value after and still be right: "no longer at Seebank", "moved from Tuesday", "was 40 before". */
const NAMED_AS_OLD = String.raw`(?:${THE_OLD}|(?<!\p{L})(?:was|were|until|before|previously|formerly|earlier|former|old|originally|replac\p{L}+|(?:moved|changed|switched|up|down) from|war|waren|bisher\p{L}*|früher\p{L}*|vorher|zuvor|alte[rnsm]?|bis|ersetzt|était|avant|ancien\p{L}*|antes|era|prima|vecchi[oa]|anterior\p{L}*|eerst|voorheen|oude)(?!\p{L})[^.!?;]{0,30}?)`;

/** Where a value stands as one that is over: after one of these words, or before "until". */
const asOver = (name: string, after: string) => once(name, (value) => {
	const whole = `(?<![\\p{L}\\p{N}])${escaped(value)}(?![\\p{L}\\p{N}])`;
	return new RegExp(`${after}${whole}|${whole}(?=[^.!?;]{0,16}\\s(?:until|till|bis|jusqu\\p{L}*|hasta|até|fino|tot)(?!\\p{L}))`, "giu");
});
const saidAsOver = asOver("said as over", THE_OLD);
const notedAsOver = asOver("noted as over", NAMED_AS_OLD);

/**
 * Whether a note that rests on these messages gives as today's what the person put right further down: it names a value
 * that a later message made old, and that nothing else they wrote holds up. `sources`: places in `hers`. Only the value
 * itself counts: "The meeting with Ida is on Thursday" keeps Ida, whom "Make that Thursday" left as they were.
 */
export function givesWhatWasPutRight(text: string, hers: readonly string[], sources: readonly number[]): boolean {
	// "At Seebank until December" tells what was, as "no longer at Seebank" does.
	const stands = (value: string, words: string, asOld: (value: string) => RegExp) => holds(words, value) && wholeWord(value).test(words.replace(asOld(value), " "));
	return sources.some((at) => {
		const left = stillStands(hers, at);
		if (left === hers[at]) return false;
		const later = whatCounts(hers, at);
		const gone = sentencesOf(hers[at]!).filter((sentence) => !left.includes(sentence));
		const old = gone.flatMap((sentence) => later.filter(({ words, next }) => !takesBack(words) || next).flatMap(({ words, next }) => (takesBack(words) ? valuesOf(sentence).filter((value) => !hers.slice(0, at).some((before) => holds(before, value))) : putRightIn(words, sentence, next) ?? [])));
		const holding = [left, ...later.map(({ words }) => words)];
		return [...new Set(old)].some((value) => stands(value, text, notedAsOver) && !holding.some((words) => stands(value, words, saidAsOver)));
	});
}

/** Says of what was just said in a call that somebody else said it, or was meant: "No, that was my daughter", "Sorry, that was to Tom". */
const KIN = String.raw`(?:daughter|son|sister|brother|mother|father|mum|mom|dad|wife|husband|partner|kids?|child(?:ren)?|friend|colleague|neighbou?r|flatmate|roommate|boss|tochter|sohn|schwester|bruder|mutter|vater|mama|papa|frau|mann|partnerin|kind(?:er)?|freund(?:in)?|kolleg(?:e|in)|nachbar(?:in)?|chef(?:in)?|hij[oa]s?|herman[oa]|madre|padre|marido|mujer|amig[oa]|vecin[oa]|fille|fils|sœur|frère|mère|père|mari|femme|amie?|voisine?|figli[oa]|sorella|fratello|marito|moglie|amic[oa]|vicin[oa])(?!\p{L}|['’]s)`;
const MINE = String.raw`my|our|mi|ma|mon|(?:la )?mia|(?:il )?mio`;
const THAT_WAS = String.raw`^\P{L}*(?:\p{L}+\P{L}+){0,3}?(?:(?:that|this|das|eso|quello|questo)\s+(?:was|war|era)|c['’]était|era)\s+(?:just |only |nur |gerade )?`;
const WHOM = String.raw`((?:${MINE}|(?:mein|unser)\p{L}*) ${KIN}|\p{L}+)`;
const SAID_IT = new RegExp(`${THAT_WAS}((?:${MINE}|(?:mein|unser)e?) ${KIN})`, "iu"), TO_WHOM = new RegExp(`${THAT_WAS}(?:to|an|zu|a|à) ${WHOM}`, "iu");
/** "That was for my mother" mostly tells whom a thing is for. Only with one of these does it tell who was spoken to. */
const FOR_WHOM = new RegExp(`${THAT_WAS}(?:for|für|para|pour|per) ${WHOM}`, "iu");
const NOT_FOR_THE_ROOM = word("ignore|again|not (?:for|to) you|ignorier\\p{L}*|beachte|wieder|nicht (?:für|an) dich|ignora|otra vez|de nuevo|no (?:para|a) ti|ignorez?|encore|pas (?:pour|à) toi|di nuovo|non (?:per|a) te");
const A_PERSON = new RegExp(String.raw` ${KIN}|^(?:him|her|them|someone|somebody|jemand\p{L}*|ihn|sie|alguien|quelqu|qualcuno)$`, "iu");

/** Whether a note says what such a message takes away from the one before it, its last sentence, more than what the message says itself. */
export function saysAnothers(note: string, before: string, now: string): boolean {
	const who = (SAID_IT.exec(now) ?? TO_WHOM.exec(now) ?? (NOT_FOR_THE_ROOM.test(now) ? FOR_WHOM.exec(now) : null))?.[1];
	if (!who || !(A_PERSON.test(who) || /^\p{Lu}/u.test(who)) || namesAWeekday(who) || datesIn(`1 ${who}`).length > 0) return false;
	// A note that names them is right already: "Mother's appointment is on Tuesday".
	const them = tellingWords(who).at(-1);
	if (them && tellingWords(note).some((each) => each.startsWith(them))) return false;
	const start = (text: string) => new Set(tellingWords(text).filter((each) => each.length > 3).map((each) => each.slice(0, 4)));
	const own = start(now), anothers = start(before.trim().split(/(?<=[.!?])\s+/).at(-1)!);
	const said = [...start(note)];
	return said.filter((each) => anothers.has(each) && !own.has(each)).length > said.filter((each) => own.has(each)).length;
}
