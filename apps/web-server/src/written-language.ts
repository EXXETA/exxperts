/**
 * The language a person writes in, by its English name, from the small words no text of it goes without. The AI is told
 * it when it writes notes: left to guess, one took the language from the name in an account's address.
 *
 * A small word that is common in several languages stands in the list of each. "a" and "as" once stood in Portuguese's
 * and not in English's, so "Make a chart as a picture" was Portuguese, and got a Portuguese answer.
 * Catalan's "es" is left out: with it, "es de la" in a Spanish sentence says neither.
 */
const SMALL_WORDS: Readonly<Record<string, ReadonlySet<string>>> = {
	English: new Set("the a an and or but if so as than then to of in on at by for from with into about over up out off no not is are was were be been am do does did don't doesn't didn't have has had i'm i've i'd i'll it it's its this that that's these those there there's here i me my mine we us our you your you're he she his her they them their who what what's when where which why how how's can can't could should would will won't may might must all any some more most other only just also one two new now please let let's make made give get take put show tell find write read send save add change check create remove delete open use need want turn look help know see like say go come man such under id im ive pls each every both first last same because while translate summarise summarize explain draw convert export print rename compare remind invite fix thanks yes".split(" ")),
	German: new Set("der die das den dem des ein eine einen einem einer eines und oder aber wenn dann als wie so zu zum zur von vom für mit auf bei nach aus an am in im ins um bis über unter vor durch ohne nicht nichts kein keine ist sind war waren sein bin bist habe hast hat haben hab wird werden wurde ich mir mich mein meine meinen meiner er sie es ihr ihre wir uns unser unsere du dir dich dein deine man sich dies diese diesen dieser dieses dass weil was wer wen wo wann warum welche welcher welches kann kannst können soll sollen muss will bitte mal noch nur auch schon doch ja nein hier da jetzt gibt es's alle alles mehr sehr neue mach mache schreib schreibe schick zeig zeige such suche gib lies fass erstelle also nie sei übersetze übersetz mai davon dafür dazu wieder ging".split(" ")),
	French: new Set("le la l les un une des du de d et ou mais si à au aux en dans sur sous avec sans pour par chez est sont était suis es été être ai j'ai as a ont avons avez avoir c'est qu'est n'est je tu il elle on nous vous ils elles me moi te toi se lui leur mon ma mes ton ta tes son sa ses notre nos votre vos ce cet cette ces ça que qu'il qui quoi quand où comment pourquoi quel quelle quels quelles ne pas plus très bien aussi tout tous toute y fait faire peux peut dois sera s'il plaît merci fais écris envoie montre donne mets cherche ajoute crée trouve dit entre eu mal non va traduis traduire résume dessine".split(" ")),
	Italian: new Set("il lo la l i gli le un uno una un' di del dello della dell dei degli delle a al allo alla ai agli alle da dal dalla in nel nella nei con su sul sulla per tra fra e ed o ma se non è sono sei era ho hai ha abbiamo hanno essere io mi me tu ti te si ci vi lui lei noi mio mia miei mie tuo tua nostro nostra suo sua questo questa questi queste quello quella che chi cosa cos'è come quando dove perché quanto quale quali c'è più anche già bene solo tutti tutto molto fa fare puoi può sarà favore grazie fammi scrivi manda mostra trova aggiungi crea metti dammi cerca de li mai ne no però po quel qui so va traduci riassumi disegna".split(" ")),
	Spanish: new Set("el la los las lo un una unos unas de del a al en con por para sin sobre entre desde hasta y e o pero si no es son era está están ser soy fue he ha hay tengo tiene tienes yo tú tu tus me te se nos le les mi mis su sus nuestro nuestra este esta estos estas esto ese esa eso que qué quién como cómo cuándo cuando dónde cuál cuánto porque más muy también ya bien todo todos puedes puede hacer será favor gracias haz hazme escribe envía muestra dame pon busca añade crea guarda dos han mal mas ni solo uno va traduce resume dibuja".split(" ")),
	Portuguese: new Set("o a os as um uma uns umas de do da dos das em no na nos nas ao à aos com por para pelo pela sem sobre entre até e ou mas se não é são era está estão ser foi eu me mim você vocês te tu ele ela eles nós meu minha meus minhas seu sua seus teu tua nosso nossa este esta isto esse essa isso que quem qual como quando onde porque quanto mais muito também já bem todo todos tudo tem tenho temos há pode podes fazer será favor obrigado obrigada faz faça escreve escreva envia envie mostra mostre cria crie dar desde disse dois la sei traduz traduza traduzir resume resuma".split(" ")),
	Dutch: new Set("de het een en of maar als dan dat die dit deze in op aan van voor met bij naar uit om over door tot te ten zonder onder is zijn was waren ben bent heb hebt heeft hebben had wordt worden ik mij me mijn je jij jou jouw u uw hij ze zij haar hem hun wij we ons onze er niet geen wat wie waar wanneer waarom hoe welke kan kun kunnen moet wil zal zou gaan graag nog ook al nu hier daar meer alle alles veel goed wel maak schrijf stuur geef laat zoek zet voeg vind af ja man na per werden vertaal men opnieuw weer".split(" ")),
	Catalan: new Set("el la els les l un una uns unes de d del dels al als a en amb per pel sense sobre entre fins i o però si no és són era està ser soc sóc he ha hi ho tinc té jo em en's ens et se tu li nosaltres meu meva teu teva seu seva nostre nostra aquest aquesta aquests aquestes això que què qui com quan on quin quina perquè més molt també ja bé tot tots fer pots pot serà sisplau gràcies fes escriu envia mostra dona'm posa busca any ben cosa des dies dir dos fa han hem lo mai ni nos qual seus som us va van tradueix resumeix".split(" ")),
	Romanian: new Set("un o unui unei al ai ale a de din la în pe cu pentru prin despre după fără până și sau dar dacă nu mai este e sunt era fi fost am are avem au eu îmi mi mă tu îți te noi ne el ea lui îl se să sa meu mea mei mele nostru noastră noștri acest acesta această aceste asta care ce cine cum când unde cât vă va vor poate poți trebuie foarte bine tot toate doar mulțumesc rog fă scrie trimite arată adaugă găsește an da dat ei i in le mine pot si una tradu rezumă".split(" ")),
	Swedish: new Set("en ett den det de dem och eller men om så att som i på av för med från till vid hos utan över under efter är var vara har hade blir blev jag mig min mitt mina du dig din ditt dina han hon vi oss vår vårt ni sig sin detta denna dessa inte ingen vad vem hur när varför vilken vilket kan ska skulle vill måste får finns här där nu bara också mycket mer alla allt upp ut in man gör göra tack snälla skriv skicka visa hitta lägg skapa del e ens er ha hem ja nog sa se ser ta va översätt sammanfatta".split(" ")),
	Danish: new Set("en et den det de dem og eller men om så at som i på af for med fra til ved hos uden over under efter er var være har havde bliver blev jeg mig min mit mine du dig din dit dine han hun vi os vores jer sig sin dette denne disse ikke ingen hvad hvem hvordan hvornår hvor hvorfor hvilken hvilket kan skal skulle vil må får findes her der nu bare kun også meget mere alle alt op ud ind man gør gøre tak skriv send vis lav lave find noget nogle da del ja jo når se ser to oversæt".split(" ")),
	Norwegian: new Set("en ei et den det de dem og eller men om så at som i på av for med fra til ved hos uten over under etter er var være vere har hadde blir ble jeg eg meg min mitt mine du deg din ditt dine han hun ho vi oss vår vårt dere seg sin dette denne disse ikke ikkje ingen hva kva hvem hvordan korleis når hvor hvorfor hvilken hvilket kan skal skulle vil må får finnes her der nå bare også mye mer alle alt opp ut inn man gjør gjøre takk skriv send vis lag finn noe noen ein eit dei frå da del ha ja jo la nei se ser si ta to oversett".split(" ")),
	Polish: new Set("i w we z ze na do od za po o u przy przez dla pod nad bez jest są był była było być będzie się nie tak to ten ta te tego tej tym że żeby jak jaki jaka jakie co kto gdzie kiedy dlaczego czy ale a albo lub oraz ja mi mnie mój moja moje ty ci twój my nam nas nasz nasza on ona jego jej ich mam masz ma mamy mają może można proszę dziękuję już jeszcze tylko też bardzo tu tam który która które wszystko zrób napisz wyślij pokaż znajdź dodaj by go im je no sie przetłumacz streść".split(" ")),
};

/**
 * Languages this names to nobody, for their words: a text in one of them has enough small words in common with one above
 * to pass for it, as Croatian does for Polish and Afrikaans for Dutch.
 */
const NOT_NAMED: Readonly<Record<string, ReadonlySet<string>>> = {
	Afrikaans: new Set("die 'n van en in is het nie op vir met wat dit om te ek my jy jou hy sy ons hulle was sal kan moet by as maar ook nog meer hoe waar wanneer deur uit na aan tot een hierdie daar word wees baie asseblief of oor".split(" ")),
	Czech: new Set("a v ve na je to že s se z ze do jsem jsou ale i o si tak pro za k ke po by už od jak jako co kdy kde když nebo byl být bude já mi mě můj moje mám má u při jen není jsme ty který která které prosím mohu můžeš kdo proč ten ta bez den ho jo let my nad ne no on pod tam ti tu".split(" ")),
	Slovak: new Set("a v vo na je to že s so sa z zo do som sú ale i aj o si tak pre za k po by už od ako čo kedy kde keď alebo bol byť bude ja mi ma môj moje mám má u pri len nie sme ty ktorý ktorá ktoré prosím môžem môžeš kto prečo ten tá bez ho ich im jej mal nad no pod tam tu".split(" ")),
	Croatian: new Set("i u je na da se za od su a ne sa s iz to o što šta kako koji koja koje ili ali bi će sam smo si ti ja mi me moj moja moje kao do po biti bio bila gdje gde kada kad tko ko zašto ima imam može možeš molim hvala nije nisu te jer još samo sve ovo ovaj ova bez dan im li nam nas ni on ona pod put ta tu".split(" ")),
	Slovenian: new Set("in v na je se da so za ki z s ne po iz bi bo od do o kot ali tudi še to ta te pri kako kaj kje kdaj zakaj kdo sem smo si mi me moj moja moje imam ima lahko prosim hvala ni če pa že samo k bil bila biti a dan del jo le let med nad nam nas pod tem ti".split(" ")),
	Hungarian: new Set("a az és nem hogy egy is de meg csak ha van volt ez ezt azt már még én te mi ki kell kérlek köszönöm hol mikor miért hogyan mennyi nekem vagy mint minden lesz el be fel le s nagyon itt ott ben e es este i ma mit most más na ne se sem".split(" ")),
	Albanian: new Set("e i të në dhe një me për nga që është janë nuk se si ka kam kemi do u ky kjo këtë unë ju më mua im ime tim kur ku pse çfarë kush sa mund lutem faleminderit por ose ne a po jo".split(" ")),
	Turkish: new Set("ve bir bu için de da ile ne çok en gibi o ama var yok mi mı mu ben sen biz bana beni benim nasıl neden nerede kim daha lütfen teşekkürler olarak her şu ya an bin e el hem i in ona para son su tam".split(" ")),
	Finnish: new Set("ja on ei että se oli mutta kun niin myös jos ovat voi nyt en minä sinä me minun sinun kanssa mitä missä milloin miksi miten kuka tämä kiitos ole olen sen tai vain alle et he jo ne no tuo".split(" ")),
	Icelandic: new Set("og í á að er sem til en við af um ekki var fyrir með ég frá það þar því eða hún hann þetta hvað hvar hvenær hvernig mér mig minn mín þú þér hér eru hefur alla allt bara ein fer inn sig skal upp".split(" ")),
	Latin: new Set("et in est non ad ut cum ex quod qui quae si sed ab de per sunt esse hic nec aut a pro ac".split(" ")),
	Welsh: new Set("y yr yn a i o ar ac am ei mae wedi gan bod fod ydy sydd oedd dw fy eich chi ni na un er wrth os dim beth sut pryd ble pam".split(" ")),
	Irish: new Set("an na a ar i is agus go le do ag sé sí tá bhí ní mar seo sin chun ó nó den don mo cad conas cá".split(" ")),
	Estonian: new Set("on ja ei see ma ta kui et ka oma mis aga või siis nii oli kes kus kas palun mulle me te sa seda selle välja mida".split(" ")),
	Swahili: new Set("ya na wa ni la kwa za katika kama hii yake kuwa au si pia tafadhali mimi wewe nini".split(" ")),
	Esperanto: new Set("la de kaj en al estas mi vi li ni ne ke por kun el pri kiel kio kiu kie kiam tio ĉi ĝi se sed pli aŭ".split(" ")),
};

/** The languages told by their letters alone, each by letters no other here writes with. Letters several languages share, such as Cyrillic, name none. */
const OWN_LETTERS: ReadonlyArray<readonly [language: string, own: RegExp, all: RegExp]> = [
	["Japanese", /[\u3040-\u30ff]/, /[\u3040-\u30ff\u3400-\u9fff]/g],
	["Korean", /[\uac00-\ud7af]/, /[\uac00-\ud7af]/g],
	// A short Japanese line can be all Chinese characters, so only a character Japanese does without says it is Chinese.
	["Chinese", /[们这吗么没说时谁请给为对开还过让們這嗎麼沒您你呢哪]/, /[\u3400-\u9fff]/g],
	["Greek", /[\u0370-\u03ff]/, /[\u0370-\u03ff\u1f00-\u1fff]/g],
	["Hebrew", /[\u05d0-\u05ea]/, /[\u05d0-\u05ea]/g],
	["Thai", /[\u0e00-\u0e7f]/, /[\u0e00-\u0e7f]/g],
];
/** So many such letters are more than a name or a sign in a text of another language. */
const MORE_THAN_A_NAME = 4;
const lettersOf = (text: string) => Math.max(...OWN_LETTERS.map(([, , all]) => text.match(all)?.length ?? 0));

/**
 * The language whose own letters a text is written in, or null: names and products in Latin letters may stand in it, but
 * no sentence of another language, which may be what the person asks about, or the ask itself.
 */
export function languageByLetters(text: string): string | null {
	for (const [language, own, all] of OWN_LETTERS) {
		if (!own.test(text)) continue;
		const count = text.match(all)?.length ?? 0;
		const others = counted(text.replace(all, " "));
		return count >= MORE_THAN_A_NAME && others.words.length * 2 < count && others.each[0][1] === 0 ? language : null;
	}
	return null;
}

interface Counted {
	words: readonly string[];
	/** How many of each language's small words stand in the text, most first. */
	each: Array<[language: string, count: number]>;
}

function counted(text: string): Counted {
	const words = text.toLowerCase().replace(/’/g, "'").split(/[^\p{L}']+/u).filter(Boolean);
	return { words, each: Object.entries(SMALL_WORDS).map(([language, small]): [string, number] => [language, words.filter((word) => small.has(word)).length]).sort((a, b) => b[1] - a[1]) };
}

const countOf = (of: Counted, language: string) => of.each.find(([name]) => name === language)?.[1] ?? 0;

/**
 * Whether these words are in the one language and not in the other, by the small words only one of them has: more than
 * twice as many, and not a single letter alone, which may stand for anything ("Plan A", "F&A").
 */
function clearlyNot(words: readonly string[], one: ReadonlySet<string>, other: ReadonlySet<string>): boolean {
	const others = words.filter((word) => other.has(word));
	if (others.length === 0) return true;
	const own = words.filter((word) => one.has(word) && !other.has(word));
	return own.length > others.filter((word) => !one.has(word)).length * 2 && own.some((word) => word.length > 1);
}

/**
 * The one language all of these messages are written in, or null where they leave a doubt: too few words, two languages,
 * one not listed here, or a paragraph in another one, which may be a text pasted under a short question. A wrong name
 * would be worse than none.
 */
export function writtenLanguage(messages: readonly string[]): string | null {
	const text = messages.join("\n");
	if (lettersOf(text) >= MORE_THAN_A_NAME) return languageByLetters(text);
	const all = counted(text);
	const [[language, count]] = all.each;
	// A language in no list shares a few small words with one that is: its own make up more than a fifth of a text.
	if (count < 2 || count < all.words.length / 5) return null;
	if (![...Object.entries(SMALL_WORDS), ...Object.entries(NOT_NAMED)].every(([other, small]) => other === language || clearlyNot(all.words, SMALL_WORDS[language], small))) return null;
	const paragraphs = messages.flatMap((message) => message.split(/\n+/)).map(counted);
	return paragraphs.every((of) => countOf(of, language) === of.each[0][1]) ? language : null;
}

/** Longer than a person types about one thing: it may be a text they pasted. */
const MAY_BE_PASTED = 600;
/**
 * The language most of these messages are written in, where writtenLanguage leaves a doubt: a chat in Italian that ends on
 * "Thanks, that's all" is one in Italian. Two thirds of the words, in messages each clearly in it, or null.
 */
export function mainLanguage(messages: readonly string[]): string | null {
	const clear = writtenLanguage(messages);
	if (clear) return clear;
	const words = new Map<string | null, number>();
	let all = 0;
	for (const message of messages) {
		if (message.length > MAY_BE_PASTED) continue;
		const count = counted(message).words.length;
		const language = writtenLanguage([message]);
		words.set(language, (words.get(language) ?? 0) + count);
		all += count;
	}
	const [most] = [...words].filter(([language]) => language !== null).sort((a, b) => b[1] - a[1]);
	return most && most[1] * 3 >= all * 2 ? most[0] : null;
}

/** The language a short text is most likely in: the one with most of its small words there, or null where two tie or none has any. For show only. */
export function likelyLanguage(text: string): string | null {
	if (lettersOf(text) >= MORE_THAN_A_NAME) return languageByLetters(text);
	const [first, second] = counted(text).each;
	return first[1] > second[1] ? first[0] : null;
}

/** How an AI begins a note in English: "Looking for bookbinder jobs in Lyon" has one small word, too few to count. */
const ENGLISH_NOTE = /^[\s*-]*(?:(?:looking|searching|applying|waiting|asking|hoping) (?:for|to)|interested in|good (?:at|with)|(?:knows|learns) how|(?:wants|needs|plans|likes|hopes|prefers|tries|used) to|(?:works|lives|studies|believes|specialises|specializes) (?:in|at|as|for|with|on)|(?:working|living|planning|experienced|skilled) (?:in|at|as|for|with|on|to)|(?:has|is|was|owns|runs|wants|needs|knows|likes) (?:an?|the))(?!\p{L})/iu;

/** Whether any of the small words of this language stands in the text. */
export const anySmallWordOf = (language: string, text: string): boolean => lettersOf(text) >= MORE_THAN_A_NAME ? languageByLetters(text) === language : countOf(counted(text), language) > 0;

/** Whether a short text may be in another language: notWrittenIn, or none of its small words and one of another's. Enough to ask, never to take a note out. */
export const mayNotBeIn = (language: string, text: string): boolean => notWrittenIn(language, text) || (!anySmallWordOf(language, text) && lettersOf(text) < MORE_THAN_A_NAME && counted(text).each[0][1] > 0);

/** Whether a short text is not in this language: none of the small words only it has, and two or more of another's or an English beginning; or clearly another one. */
export function notWrittenIn(language: string, text: string): boolean {
	if (lettersOf(text) >= MORE_THAN_A_NAME) return (languageByLetters(text) ?? language) !== language;
	const of = counted(text);
	if (countOf(of, language) === 0) return of.each[0][1] >= 2 || (language !== "English" && ENGLISH_NOTE.test(text));
	// "Bakes a lemon cake for Luc's wedding in June" has one French word, the "a" that English has too: it says nothing.
	const small = SMALL_WORDS[language];
	const only = (one: ReadonlySet<string>, other: ReadonlySet<string>) => of.words.filter((word) => one.has(word) && !other.has(word)).length;
	if (small && Object.entries(SMALL_WORDS).some(([other, theirs]) => other !== language && only(theirs, small) >= 2 && only(small, theirs) === 0)) return true;
	const is = writtenLanguage([text]);
	return is !== null && is !== language;
}

/** One sentence or quote a line: what is asked about a text in another language is a part of its own. */
const inParts = (message: string) => message.replace(/(?<=[.!?:;])\s+|["“”„«»]/g, "\n");

/** What a button of the app's sends for the person (web-ui made-files.tsx, job-file-left.tsx): no word of it is theirs. */
const SAID_BY_A_BUTTON = /^(?:Make the (?:file (?:.+ )?now|(?:\w+ )?file from the (?:job's result|result of the job “.+”))|Replace the file that is already there with the new one|Keep the file that is already there, and save the new one beside it under another name)\.$/;

/**
 * The language of what a person asks in one message, or null where a sentence or quote in it is in another one: what is
 * asked about a text in another language is answered in the language of the ask, which counting alone can't tell apart.
 */
export function askedIn(message: string): string | null {
	return SAID_BY_A_BUTTON.test(message.trim()) ? null : writtenLanguage([inParts(message)]);
}

/**
 * Whether a message whose language is in doubt speaks against the one the person wrote in before: it is one sentence
 * with small words of other languages and none of that one. "OK." and a text pasted under a question say nothing of it.
 */
export function speaksAgainst(language: string, message: string): boolean {
	if (SAID_BY_A_BUTTON.test(message.trim())) return false;
	if (inParts(message).split("\n").filter((part) => part.trim()).length !== 1 || lettersOf(message) >= MORE_THAN_A_NAME) return false;
	const of = counted(message);
	return language in SMALL_WORDS && of.each[0][1] > 0 && countOf(of, language) === 0;
}

/** The small words of every language named here: none of them says what a sentence is about. */
export const smallWords: ReadonlySet<string> = new Set(Object.values(SMALL_WORDS).flatMap((words) => [...words]));
