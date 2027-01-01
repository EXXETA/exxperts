import { holdsSecret } from "../../web-server/src/memory-learn-mask";
import { trimHumanText } from "../../web-server/src/room-name";
import { type Tongue, TONGUES } from "./room-name-tongues";

/** A password said in a sentence: the word, then something with a digit or a sign in it. "Compare password managers" is no such thing. */
const PASSWORD_SAID = /\b(?:password|passcode|passphrase|passwort|kennwort|contraseña|pin)(?:\s+(?:is|ist|es|code))?[\s:=]+[^\s]*[\d!@#$%^&*_]/i;
const LONGEST = 36;
/** The words that say something which a name holds; the small ones between them don't count. */
const MOST_WORDS = 4;

/** In English a place stands before these: "Lisbon trip". */
const TO_A_PLACE = /^((?:\S+ )?(?:trip|holidays?|vacation|honeymoon|getaway|weekend|flights?|offsite|retreat|conference|tour|journey|roadtrip|road trip|wedding|venues?))\s+(?:to|in|at)\s+(?!the\b|a\b|an\b|my\b|our\b)(.+)$/i;
/** What is done to a thing, which English says after it: "Kitchen renovation". */
const OF_A_THING = /^(renovation|launch|redesign|sale|repair|purchase|translation|opening)\s+of\s+(?:my|our|the|a|an)\s+(.+)$/i;
/** German plurals as they stand after "nach", "mit" or "von", and as they are called. */
const CALLED: Readonly<Record<string, string>> = { Flügen: "Flüge", Zügen: "Züge", Geschenken: "Geschenke", Rezepten: "Rezepte", Kursen: "Kurse", Angeboten: "Angebote", Terminen: "Termine", Plänen: "Pläne", Häusern: "Häuser", Büchern: "Bücher", Jobs: "Jobs", Rädern: "Räder", Autos: "Autos" };

/** Both ends of a way belong to its name: "Trains from Zurich to Milan". */
const FROM_TO = /^(?:from to|von nach|de a|de à|da a)$/i;

const wordsOf = (words: string): string[] => words.split(/\s+/).filter(Boolean);
const whole = (word: string, one: string): boolean => new RegExp(`^${one}$`, "i").test(word);
const capital = (word: string | undefined): boolean => /^["'“„«(]?\p{Lu}/u.test(word ?? "");
/** One of these at the start, as whole words, with what parts it from the rest. */
const opening = (ones: readonly string[]): RegExp => new RegExp(`^(?:${ones.join("|")})(?:(?<=['’])|(?:\\s*[,:]\\s*|\\s+))(?=\\S)`, "iu");

/** A greeting, or a label such as "Goal:", says nothing about the thing. */
const SAYS_NOTHING = /^(?:(?:hi|hello|hey|hallo|hoi(?: zäme| zämme)?|sal[iü](?: zäme| zämme)?|grüezi(?: mitenand| wohl)?|grüessech|grüß gott|grüss gott|servus|moin|guten (?:tag|morgen|abend)|good (?:morning|evening|afternoon)|hola|buenos días|bonjour|salut|ciao|buongiorno)(?:\s+\S+)?|goal|task|job|idea|(?:quick )?question|quick one|new project|ziel|aufgabe|frage|idee)[\s,]*$|^(?:thanks|thank you|danke|gracias|merci|grazie)(?!\p{L})/iu;

/** The language the words are in: the one whose small words they hold most of, and which knows how they begin. */
function tongueOf(line: string): keyof typeof TONGUES | null {
	const words = wordsOf(line).map((word) => word.replace(/^[¿¡"'“„«(]+|[,.;:!?)"”»]+$/g, ""));
	let best: keyof typeof TONGUES | null = null, most = 0;
	for (const tongue of Object.keys(TONGUES) as Array<keyof typeof TONGUES>) {
		const { asking, doing, deeds } = openingsOf(TONGUES[tongue]);
		const said = words.filter((word) => TONGUES[tongue].tells.test(word)).length + ([asking, doing, deeds].some((one) => one.test(line)) ? 1 : 0);
		if (said > most) [best, most] = [tongue, said];
	}
	return best;
}

/** At the start these belong to the thing: "Weekly status report". */
const ALWAYS = /^(?:daily|weekly|monthly|täglich|wöchentlich|monatlich)$/;

interface Openings { asking: RegExp; doing: RegExp; deeds: RegExp; empty: RegExp; done: RegExp; articles: RegExp; joins: RegExp; when: RegExp; firstWhen: RegExp }
const made = new Map<Tongue, Openings>();
function openingsOf(tongue: Tongue): Openings {
	let one = made.get(tongue);
	if (!one) {
		const deed = `(?:${tongue.deeds.join("|")})`;
		one = {
			asking: opening(tongue.asking),
			doing: opening(tongue.doing),
			// "Planning and organisation of", "Vorbereitung auf".
			deeds: new RegExp(`^${deed}(?:\\s*(?:,|/|&|and|und|y|e|et)\\s*${deed})*\\s+(?:${tongue.leads}(?:(?<=['’])|\\s+)(?=\\S)${tongue.owners ? `|(?=${tongue.owners}\\s)` : ""})`, "i"),
			empty: new RegExp(`^(?:${tongue.empty.join("|")})\\s+${tongue.leads}(?:(?<=['’])|\\s+)(?=\\S)`, "i"),
			// Whatever stands right before "my" or "the" is what is to be done with it: "Update the price list".
			done: new RegExp(`^(?!${tongue.joins}\\s)\\p{L}+\\s+${tongue.owners ? `(?!${tongue.owners}\\s)` : ""}(?=${tongue.articles}\\s)`, "iu"),
			articles: opening([tongue.articles]),
			joins: opening([tongue.joins]),
			when: new RegExp(`\\s+(?:${tongue.when.join("|")})(?=$|[\\s,])`, "gi"),
			firstWhen: new RegExp(`^(?:${tongue.when.filter((when) => !ALWAYS.test(when)).map((when) => when.replace(/^\\s\+/, "")).join("|")})(?:\\s*,\\s*|\\s+)(?=\\S)`, "i"),
		};
		made.set(tongue, one);
	}
	return one;
}

/** The thing the words are about: what comes after the asking and the doing, up to where another thought or a detail begins. */
function thingIn(line: string, key: keyof typeof TONGUES): string {
	const tongue = TONGUES[key], openings = openingsOf(tongue);
	let rest = line, article = "";
	for (let before = ""; before !== rest;) {
		before = rest;
		const going = tongue.going.find(([verb]) => verb.test(rest));
		if (going) return going[1](upToEnd(` ${rest.replace(going[0], "")}`.replace(openings.when, "").trim(), tongue, key).replace(new RegExp(`\\s+${tongue.details}\\s.*$`, "i"), "").replace(/(?<=\p{Lu}\S*)\s+\p{Ll}+$/u, ""));
		for (let asked = ""; asked !== rest;) {
			asked = rest;
			rest = rest.replace(openings.firstWhen, "").replace(openings.asking, "");
		}
		for (const one of [openings.deeds, openings.doing, openings.empty, openings.done]) rest = rest.replace(one, "");
		const led = openings.articles.exec(rest);
		if (led) {
			article = led[0].trim().toLowerCase();
			rest = rest.slice(led[0].length);
		}
	}
	rest = rest.replace(openings.when, "").replace(openings.joins, "");
	if (key === "de") rest = germanThing(rest, article);
	const thing = upToEnd(rest, tongue, key);
	return key === "en" ? englishOrder(thing) : thing;
}

/** Up to the first word that begins another thought, with at most one further thing: "Contract with Harbour & Sons". */
function upToEnd(rest: string, tongue: Tongue, key: keyof typeof TONGUES): string {
	const words = wordsOf(rest);
	const out: string[] = [];
	let said = 0, joined = 0, open = false;
	for (let at = 0; at < words.length; at += 1) {
		const word = words[at]!, bare = word.replace(/[,;)]+$/, "");
		const last = bare !== word;
		if (out.length > 0 && whole(bare, tongue.ends)) break;
		if (/^(?:and|und|y|e|et|&|\+)$/i.test(bare)) {
			// "Harbour & Sons", and "Tax and insurance" where nothing follows; else a second job begins.
			if (out.length === 0 || (bare !== "&" && bare !== "+" && !(said === 1 && joined === 0 && words.length === at + 2))) break;
			out.push(bare);
			open = true;
			continue;
		}
		// A German verb after the noun ends the thing: "Sport machen und".
		if (key === "de" && /^\p{Ll}/u.test(bare) && out.some(capital) && !whole(bare, tongue.joins) && !whole(bare, tongue.articles) && !capital(words[at + 1])) break;
		const small = whole(bare, tongue.joins) || /^(?:[dl]['’])$/i.test(bare);
		if (small && out.length > 0) {
			let next = at + 1;
			while (next < words.length && (whole(words[next]!, tongue.articles) || whole(words[next]!, tongue.joins))) next += 1;
			const named = capital(words[next]) && key !== "de";
			// "to" before a verb begins what is to be done with the thing.
			if (key === "en" && /^to$/i.test(bare) && !named && !whole(words[at + 1] ?? "", tongue.articles) && !TO_A_PLACE.test(`${out.join(" ")} to ${words[next] ?? ""}`)) break;
			if (next >= words.length) break;
			// One further thing, or the end of a way ("from Zurich to Milan"); a mere detail only where the name says little without it.
			if (joined > 0 && !(FROM_TO.test(`${out.find((one) => whole(one, tongue.joins)) ?? ""} ${bare}`)) && !(joined === 1 && /^(?:de|di|du|del|della|meiner|meines|unserer|unseres|of)$/i.test(bare) && said < 3)) break;
			// "List for skiing": what it is for tells it from the next list.
			const forDoing = key === "en" && /^for$/i.test(bare) && /^\p{L}{3,}ing$/u.test(words[next] ?? "") && next === at + 1 && /^list$/i.test(out.at(-1) ?? "");
			if (joined === 0 && !forDoing && whole(bare, tongue.details) && !named && saysEnough(out, key)) break;
			if (said >= MOST_WORDS) break;
			joined += 1;
			out.push(...words.slice(at, next));
			at = next - 1;
			open = true;
			continue;
		}
		if (whole(bare, tongue.articles) && !open && out.length > 0 && key !== "en") break;
		if (said >= MOST_WORDS) break;
		out.push(bare);
		// "St. Johann" is one word of a name.
		if (!/^(?:St|Dr|Mrs?|Ms)\.$/.test(bare)) said += 1;
		open = false;
		if (last) break;
	}
	return withoutEnd(out, tongue).join(" ");
}

/** Two words say what it is, and so does one long German one ("Quartalsbericht"); "new" adds nothing to that. */
function saysEnough(out: string[], key: keyof typeof TONGUES): boolean {
	const saying = out.filter((word) => !/^(?:new|neue[nmrs]?)$/i.test(word));
	return saying.length > 1 || (key === "de" && (saying[0]?.length ?? 0) > 9);
}

/** A name never ends on "for", "my" or "and". */
function withoutEnd(words: string[], tongue: Tongue): string[] {
	const out = [...words];
	while (out.length > 1 && (/^(?:St|Dr|Mrs?|Ms)\.$/.test(out.at(-1)!) || whole(out.at(-1)!, tongue.joins) || whole(out.at(-1)!, tongue.articles) || /^(?:and|und|y|e|et|&|\+)$/i.test(out.at(-1)!))) out.pop();
	return out;
}

/** German puts the verb last and bends what stands before a noun: the thing ends on its noun, and starts without a bent word. */
function germanThing(rest: string, article: string): string {
	const words = wordsOf(rest);
	const noun = words.findIndex(capital);
	if (noun < 0) return rest;
	const counts = /^(?:\d\S*|zwei|drei|vier|fünf|sechs|sieben|acht|neun|zehn)$/i;
	let from = 0;
	while (from < noun && !counts.test(words[from]!) && (/e[nm]$/i.test(words[from]!) || whole(words[from]!, TONGUES.de.articles))) from += 1;
	const thing = words.slice(from);
	const at = thing.findIndex(capital), head = thing[at]!;
	if (CALLED[head]) thing[at] = CALLED[head]!;
	// "des Umzugs" is about the Umzug.
	else if (/^(?:des|eines|\p{L}+es)$/iu.test(article) && /[^s]s$/.test(head)) thing[at] = /[tdmgkfpbz]es$/.test(head) ? head.slice(0, -2) : head.slice(0, -1);
	let end = thing.length;
	while (end > 1 && !capital(thing[end - 1]) && !/^\d/.test(thing[end - 1]!)) end -= 1;
	return thing.slice(0, end).join(" ");
}

function englishOrder(thing: string): string {
	const place = TO_A_PLACE.exec(thing);
	if (place) {
		const kind = wordsOf(place[1]!).filter((word) => !/^(?:cheap|nice|short|long|quick|little|big|next|first|good|family)$/i.test(word)).join(" ");
		return `${wordsOf(place[2]!).map((word) => word[0]!.toUpperCase() + word.slice(1)).join(" ")} ${kind.toLowerCase() === kind ? kind : kind[0]!.toLowerCase() + kind.slice(1)}`;
	}
	const done = OF_A_THING.exec(thing);
	return done ? `${done[2]} ${done[1]!.toLowerCase()}` : thing;
}

/** What people say before they begin, above all when they speak: "Hi, so", "Ok", "Ja also". Some are words of a job too, and count only before a comma. */
const WARMING_UP = /^(?:(?:(?:(?:hi|hello|hey)(?: there)?|good (?:morning|evening|afternoon)|hallo|hoi(?: zäme| zämme)?|sal[iü](?: zäme| zämme)?|grüezi(?: mitenand| wohl)?|grüessech|grüß gott|grüss gott|servus|moin|guten (?:tag|morgen|abend)|hola|buenos días|bonjour|salut|ciao|buongiorno|so|ok(?:ay)?|well|alright|all right|u+m+|u+h+|erm?|hm+|yeah|yes|anyway|basically|actually|honestly|also|ja|naja|na ja|ähm*|bueno|pues|a ver|alors|donc|euh|allora|dunque|beh)(?=[\s,]|$)|(?:right|look|listen|now|thanks|thank you|gut|danke|schau|mira|oye|bon|écoute|guarda|senti)\s*(?:,|$))[\s,]*)+/iu;
/** Where the next thought begins in a sentence that runs on. */
const NEXT_THOUGHT = /,\s+|\s+(?:and|but|because|so|und|aber|weil|y|pero|porque|et|mais|e|ma|perché)\s+(?=(?:i|i['’]\p{L}+|we|we['’]\p{L}+|my|our|he|she|it|they|you|the|can|could|ich|wir|er|sie|es|meine?[nrm]?|unsere?[nrm]?|kannst|quiero|tengo|necesito|mi|je|j['’]\p{L}+|nous|tu|devo|vorrei|voglio|mio|mia|need|want|would|brauche|möchte|suche|hast)\s)/iu;
/** The person says who they are, not what the room is for. */
const INTRODUCES = /^(?:[Mm]y name is|[Tt]his is \p{Lu}|[Ii](?:['’]?| a)m (?:an? |\p{Lu})|[Ii]ch (?:bin (?:eine? |\p{Lu})|heiße |heisse )|[Mm]ein [Nn]ame ist|[Mm]e llamo|[Ss]oy |[Jj]e (?:suis un|m['’]appelle)|[Mm]i chiamo|[Ss]ono un)/u;
/** Words that say who speaks or that something is up, and never what it is about. */
const SPEAKS = /^(?:so|fed|i|we|you|he|she|it|they|(?:i|we|you|he|she|it|they|there|that)['’]\p{L}+|don['’]?t|doesn['’]?t|know|met|been|had|ich|wir|er|es|muss|habe|haben|weiss|weiß|have|has|did|do|does|wrote|gave|came|steht|anything|nothing|maybe|wen|wem|wer|vielleicht|quién|qui[eé]n|yo|je|nous|j['’]\p{L}+|n['’]\p{L}+|sais|io|ho|devo)$/iu;
/** Things and people that say little alone: "Dad", "a problem", "two kids". */
const SAYS_LITTLE = /^(?:new|good|bad|big|two|three|little|neue[nrms]?|name|help|use|schauen|idea|question|problem|issue|situation|something|someone|somebody|thing|things|stuff|guy|man|woman|lady|person|people|parents|friends?|landlord|dad|father|mum|mom|mother|sister|brother|son|daughter|kids?|children|wife|husband|partner|boss|time|hilfe|idee|frage|sache|etwas|problem|mutter|vater|schwester|bruder|sohn|tochter|kinder|mann|frau|freundin|freund|chef|chefin|vermieter|ayuda|idea|problema|hermana|hermano|madre|padre|hijo|hija|aide|idée|problème|sœur|soeur|frère|mère|père|fils|fille|aiuto|sorella|fratello|figlio|figlia|little|start|anfangen|here|this|that|there)$/iu;

/** What somebody else does or wants, said in English: who it is, and the rest of the sentence. The room is about what it is done to, and "By 8 percent" named one. */
const SOMEBODY = "^(?:my|our|the|a|an|someone|somebody)(?:(?<=e(?:one|body))| ((?:\\p{L}+ )?\\p{L}+))", WANTS = " (?:wants?|wanted|plans?|is (?:trying|going|planning)|has decided|decided|refuses?|threatens) to";
const thingOf = (rest: string): string => upToEnd(rest.replace(/^(?:me|us) /i, "").replace(/^(?:my|our|the|an?|its|their|his|her|all) /i, "").replace(/\s+(?:(?:behind|beside|next|again|twice|back)(?!\p{L})|for \d).*$/iu, ""), TONGUES.en, "en");
const more = (who: string | undefined, rest: string, way: string): string => {
	const thing = thingOf(rest);
	// A price alone could be anybody's.
	return thing && `${/^(?:prices?|fees?|costs?|premiums?|rates?)$/i.test(thing) && who ? `${who} ` : ""}${thing} ${way}`;
};
/** "den Kredit" is "Abgelehnter Kredit": the ending goes by the word before the noun. */
const bent = (stem: string, article: string, noun: string): string => `${stem}${/^(?:den|\p{L}+en)$/iu.test(article) ? "er" : /^(?:das|mein|unser|ein)$/iu.test(article) ? "es" : "e"} ${noun}`;
const OF_WHICH: Readonly<Record<string, string>> = { le: "du ", la: "de la ", les: "des ", "l'": "de l'", el: "del ", los: "de los ", las: "de las " };
/** Two things to choose from make the name together: "Cello or violin". */
const either = (one: string, other: string): string => {
	const both = [one, other].map((each) => each.trim().replace(/^(?:my|our|the|an?) /i, ""));
	return both.every((each) => /^[\p{L}\p{N}'’-]+(?: [\p{L}\p{N}'’-]+){0,2}$/u.test(each)) ? both.join(" or ") : "";
};

/** Things that happen in a life, said as a sentence, and what they are called. */
const HAPPENS: ReadonlyArray<readonly [RegExp, (...found: string[]) => string]> = [
	[/^my (\p{L}+) (?:turns|is turning|will be|will turn|is going to be) (\d{1,3})\b/iu, (who, age) => `${who}'s ${age}${/1\d$/.test(age!) ? "th" : { 1: "st", 2: "nd", 3: "rd" }[Number(age) % 10] ?? "th"} birthday`],
	[/^my (\p{L}+) (?:is getting married|gets married|marries)\b/iu, (who) => `${who}'s wedding`],
	[/^my (\p{L}+) (?:is having|will have|is getting) ((?:\p{L}+ )?(?:surgery|operation|baby|treatment))\b/iu, (who, what) => `${who}'s ${what}`],
	[/^(?:i['’]?m|i am|we['’]?re|we are) moving(?: house| home| out)?(?=$|,| (?:in|on|at|next|this|soon|and|by)\b)/iu, () => "Move"],
	[/^(?:ich ziehe|wir ziehen)(?! .*\bnach )\s.*\bum\b/iu, () => "Umzug"],
	[/^meine? (\p{Lu}\p{L}+) wird (\d{1,3})\b/u, (who, age) => `${who} wird ${age}`],
	[/^meine? (\p{Lu}\p{L}+) heiratet\b/u, (who) => `${who} heiratet`],
	[/(?<!\p{L})(ins|in die|in den|nach|ans|an den|auf die|auf den)\s+(?!Urlaub|Ferien)(\p{Lu}[\p{L}-]+(?: \p{Lu}[\p{L}-]+)?)\s+(?:zu )?(?:fahren|reisen|fliegen)(?!\p{L})/u, (to, place) => `Reise ${to} ${place}`],
	[new RegExp(`${SOMEBODY}(?:${WANTS} (?:raise|increase)| (?:raised|increased|has raised|has increased|is raising|is increasing)) (.+)$`, "iu"), (who, rest) => more(who, rest!, "increase")],
	[new RegExp(`${SOMEBODY}(?:${WANTS} (?:cut|reduce)| (?:reduced|has cut|has reduced|is cutting|is reducing)) (.+)$`, "iu"), (who, rest) => more(who, rest!, "cut")],
	[new RegExp(`${SOMEBODY} (?:has )?(cancelled|canceled|refused|rejected|lost|damaged) ((?:my|our|the) .+)$`, "iu"), (_who, what, rest) => { const thing = thingOf(rest!); return thing && `${what!.toLowerCase()} ${thing}`; }],
	[new RegExp(`${SOMEBODY} (?:has )?sent (?:me|us) (?=an? |the )(.+)$`, "iu"), (who, rest) => { const thing = thingOf(rest!); return thing && `${who ? `${who} ` : ""}${thing}`; }],
	[new RegExp(`${SOMEBODY}(?:${WANTS}| (?:won['’]?t|will not|doesn['’]?t|does not|is)) (?:fix|repair|build|buy|sell|close|move|pay|fixing|repairing|building|buying|selling|closing|moving) ((?:my|our|the|an?) .+)$`, "iu"), (_who, rest) => thingOf(rest!)],
	[/(?:\bchoos(?:e|ing)|\bdecid(?:e|ing)|\bcompar(?:e|ing)|\bpick(?:ing)?) (?:between )?((?:an?|the) [^,.]+?) (?:and|or|with|to) ((?:an?|the) [^,.]+)$/iu, (one, other) => either(one!, other!)],
	[/^(?:which|what) (?:one )?is (?:better|best|cheaper)(?: for (?:me|us))?[,:]? ((?:an?|the) [^,.]+?) or ((?:an?|the) [^,.]+)$/iu, (one, other) => either(one!, other!)],
	[/^(?:unsere?|meine?|der|die|das) .*?(?<!\p{L})(?:will|möchte|hat|wird) .*?(?<!\p{L})(die|den|das|meinen?|mein|unseren?|unser) (\p{Lu}[\p{L}-]+)(?: .*)? (?:erhöhen|erhöht|anheben|angehoben)(?!\p{L})/iu, (article, noun) => bent("Höher", article!, noun!)],
	[/^(?:unsere?|meine?|der|die|das) .*?(?<!\p{L})(?:will|möchte|hat|wird) .*?(?<!\p{L})(?:die|den|das|meinen?|mein|unseren?|unser) (\p{Lu}[\p{L}-]+)(?: .*)? (?:kürzen|gekürzt|senken|gesenkt)(?!\p{L})/iu, (noun) => `Weniger ${noun}`],
	[/^(?:unsere?|meine?|der|die|das) .*?(?<!\p{L})hat .*?(?<!\p{L})(die|den|das|meinen?|mein|unseren?|unser) (\p{Lu}[\p{L}-]+)(?: .*)? (abgelehnt|storniert|gestrichen|verloren)(?!\p{L})/iu, (article, noun, what) => bent(what![0]!.toUpperCase() + what!.slice(1), article!, noun!)],
	[/^(?:unsere?|meine?|der|die|das) .*?(?<!\p{L})hat (?:mir|uns) (?:eine[nr]?|ein) (\p{Lu}[\p{L}-]+)(?: .*)? (?:geschickt|gesendet|gestellt)(?!\p{L})/iu, (noun) => noun!],
	[/(?<!\p{L})zwischen (?:eine[mr]|de[mr]) (\p{Lu}[\p{L}-]+) und (?:eine[mr]|de[mr]) (\p{Lu}[\p{L}-]+)/u, (one, other) => `${one} oder ${other}`],
	[/^was ist (?:besser|billiger|günstiger)[,:]? (?:eine?|der|die|das) (\p{Lu}[\p{L}-]+) oder (?:eine?|der|die|das) (\p{Lu}[\p{L}-]+)/iu, (one, other) => `${one} oder ${other}`],
	[/^(?:mon|ma|notre|le|la|les|l['’]).*? (?:veut|va|a) (?:augmenter|augmenté) (?:(le|la|les|l['’]) ?|(?:mon|ma|mes|notre|nos) )(\p{L}[\p{L}-]+)/iu, (article, noun) => `Hausse ${OF_WHICH[(article ?? "").toLowerCase().replace("’", "'")] ?? "de "}${noun}`],
	[/^(?:mi|nuestr[oa]|el|la).*? (?:quiere|va a|ha) (?:subir|subido|aumentar|aumentado) (?:(el|la|los|las)|mis?|nuestr[oa]s?) (\p{L}[\p{L}-]+)/iu, (article, noun) => `Subida ${OF_WHICH[(article ?? "").toLowerCase()] ?? "de "}${noun}`],
	[/^(?:il|la|lo|l['’]|i).*? (?:vuole|ha) (?:aumentare|aumentato|alzare|alzato) (?:(il|la|l['’]|i|le) ?|(?:il )?(?:mio|nostro) )(\p{L}[\p{L}-]+)/iu, (article, noun) => `Aumento ${({ il: "del ", la: "della ", "l'": "dell'", i: "dei ", le: "delle " })[(article ?? "").toLowerCase().replace("’", "'")] ?? "di "}${noun}`],
	// A question whose thing is what one does: "What should I cook tonight?"
	[/^which (e?mails?|messages|letters) (?:need|want|are waiting for|still need) (?:an? )?(?:answer|reply)/iu, (what) => `${what} to answer`],
	[/^welche (E-Mails|Mails|Nachrichten|Briefe) (?:brauchen|warten auf|muss)(?!\p{L}).*(?:Antwort|beantworten)/iu, (what) => `${what} zu beantworten`],
	[/^who(?:m)? (?:do|should|must|can) (?:i|we) (?:still )?(?:(?:have|need) to )?((?:call|write|ring|phone|text|thank|invite|pay)(?: back| to)?)(?!\p{L})/iu, (what) => `People to ${what}`],
	[/^wen (?:muss|soll|sollte|kann) (?:ich|wir) .*?(zurückrufen|anrufen|einladen)(?!\p{L})/iu, (what) => ({ zurückrufen: "Rückrufe", anrufen: "Anrufe", einladen: "Einladungen" })[what!.toLowerCase()] ?? ""],
	[/^what (?:should|do|can|shall|could) (?:i|we) (?:(?:have|need) to )?(cook|wear|pack|read|watch|eat|bring|buy|give|visit)(?!\p{L})/iu, (what) => `What to ${what}`],
	[/^was (?:soll|sollen|kann|können|könnte) (?:ich|wir) .*?(kochen|anziehen|einpacken|lesen|essen|mitbringen|kaufen|schenken)(?!\p{L})/iu, (what) => `Was ${what}`],
	[/^(?:[Kk]annst|[Kk]önntest) du (?:bitte |mal )*(?:schauen|prüfen|nachsehen|gucken), ob (?:der|die|das|mein|meine) (\p{Lu}\p{L}+)/u, (what) => what!],
	[/^was (?:steht|ist) .*in (?:meinem|unserem) (Kalender)/iu, (what) => what!],
	// A client is known by name.
	[/(?<!\p{L})(?:new|neue[nr]?|nouve(?:au|lle)|nuov[oa]|nuev[oa])\s+(client|customer|kundin|kunden|kunde|cliente)[,:]?\s+(?:(?:mrs|mr|ms|frau|herrn?|señora?|mme|m|madame|monsieur|signora?)\.?\s+)?(\p{Lu}\p{L}+)(?![\p{L}'’])/iu, (kind, who) => (/^\p{Lu}/u.test(who!) ? `${kind!.toLowerCase() === "kunden" ? "Kunde" : kind} ${who}` : "")],
];

/** Whether a name tells what the room is about. "So I met this" and "Dad" don't. */
const saysWhat = (name: string): boolean => {
	const words = wordsOf(name).map((word) => word.replace(/[^\p{L}\p{N}'’&-]/gu, "")).filter(Boolean);
	const small = (word: string): boolean => Object.values(TONGUES).some((tongue) => [tongue.joins, tongue.articles, tongue.ends].some((one) => whole(word, one)));
	return !words.some((word) => SPEAKS.test(word)) && words.some((word) => !SAYS_LITTLE.test(word) && !small(word));
};

/** The thing one thought is about, or nothing where its language isn't known or only small words are left. */
function subjectOf(thought: string, key: keyof typeof TONGUES | null): string {
	if (!key || !thought) return "";
	const thing = thingIn(thought, key);
	return wordsOf(thing).some((word) => ![TONGUES[key].ends, TONGUES[key].joins, TONGUES[key].articles].some((one) => whole(word, one))) ? thing : "";
}

/**
 * The first thought in a message that says what it is about. People speak their way to it: "Hi, so I have a new client,
 * Mrs Hartmann, and they want a new kitchen", "I don't know where to start. My tax return is due".
 */
function subjectAmong(sentences: readonly string[]): string {
	const thoughts = sentences.flatMap((sentence) => sentence.split(NEXT_THOUGHT)).map((one) => one.replace(WARMING_UP, "").trim()).filter(Boolean);
	// The words that say who they are only where nothing else says more.
	for (const [introducing, among] of [[false, thoughts.filter((one) => !INTRODUCES.test(one))], [true, thoughts]] as const) {
		for (const thought of among) {
			const key = tongueOf(thought) ?? tongueOf(sentences.join(" "));
			const name = subjectOf(introducing ? thought.replace(INTRODUCES, "") : thought, key);
			// A German thing has a capital: "noch alles besorgen" is none, unless they write all in small letters.
			if (name && saysWhat(name) && !(key === "de" && !/\p{Lu}/u.test(name) && /\s\p{Lu}/u.test(thought))) return name;
		}
	}
	return "";
}

/** A short name for a room from the first thing asked of it, as a person would call it: "Lisbon trip". The person can change it in the room's settings. */
export function roomNameFromWords(words: string): string {
	// The name also becomes the room's folder, and stands on every screen: a password or a key in the job stays out of both.
	if (holdsSecret(words) || PASSWORD_SAID.test(words)) return "New room";
	let line = trimHumanText(words.split("\n").find((one) => trimHumanText(one)) ?? "").replace(/^(?:[-*•]|\d+[.)])\s+/, "").replace(/^[¿¡\s]+/, "");
	// The first sentence that says something; a point inside a number or an address ends nothing, nor does the one that counts in German: "der 70. Geburtstag".
	const sentences = line.split(/(?<!(?:^|[\s(])(?:St|Dr|Mr|Mrs|Ms|Nr|No|Hr|Fr|Str|Prof|ca|z\.B|e\.g|vs))(?<!(?:^|\s)(?:[Dd](?:e[nmrs]|ie|as)|[Zz]u[mr]|(?:[MmDdSs]ein|[Ii]hr|[Uu]nser)(?:e[nmrs]?)?)\s\d{1,2})\.(?=\s|$)|[!?;:](?=\s|$)|[。！？；：]/).map((one) => one.trim()).filter(Boolean);
	if (sentences.length === 0) return "";
	const all = sentences.map((one) => one.slice(0, 300)).slice(0, 8);
	line = sentences.map((one) => one.replace(WARMING_UP, "")).find((one) => one && !SAYS_NOTHING.test(one)) ?? "";
	// Nothing said yet but hello: a name can wait.
	if (!line) return "New room";
	// Typed anew with every key: a page of text pasted in is read at its beginning only.
	line = line.slice(0, 300);
	// A site is known by its name, not by its whole address.
	line = line.replace(/https?:\/\/(?:www\.)?([^\s/?#]+)\S*/gi, "$1");
	// A file is known by its own name, not by the folders it is in, which may hold the person's.
	line = line.replace(/(^|\s)(?:~|\.{1,2})?\/\S*\/([^\s/]+)/g, "$1$2");
	line = line.replace(/(^|[\s"'“„«(])(?:[A-Z]:|\\\\[\w.-]+)\\(?:(?![^\\]*\.\w{2,4}\s)[^\\:*?"<>|]*\\)*/gi, "$1");
	// "What does a flyer cost" is about the flyer.
	line = line.replace(/^(what (?:does|do|would|will) .+?|how much (?:does|do|would|will) .+?) cost(?=$|[\s,])/i, "$1,");
	// "A list for a week of skiing" is for skiing: how long it takes goes, and would leave "a list of skiing".
	line = line.replace(/\bfor (?:a|one|the|two|three|a few) (?:day|weekend|week|month|year)s? of (?=\S)/gi, "for ");
	const key = SAYS_NOTHING.test(line) ? null : tongueOf(line);
	const first = INTRODUCES.test(line) ? "" : subjectOf(line, key);
	const happens = all.flatMap((sentence) => sentence.split(NEXT_THOUGHT).concat(sentence)).map((one) => one.replace(WARMING_UP, "")).flatMap((one) => HAPPENS.map(([form, called]) => { const found = form.exec(one); return found ? called(...found.slice(1)) : ""; })).find(Boolean);
	// Only small words anywhere, as of "What should I do?": then the person's own first words say more, unless they only say who speaks.
	const own = wordsOf(line).slice(0, MOST_WORDS).join(" ");
	const noNoun = key === "de" && !/\p{Lu}/u.test(first) && /\s\p{Lu}/u.test(line);
	let name = happens || (first && saysWhat(first) && !noNoun ? first : subjectAmong(all) || first || own);
	if (key && !saysWhat(name)) name = first && !wordsOf(first).some((word) => SPEAKS.test(word)) ? first : "New room";
	// Writing without spaces has no words to count.
	const letters = [...name];
	if (letters.length > LONGEST) {
		name = letters.slice(0, LONGEST).join("").replace(/\s+\S*$/, "");
		if (key) name = withoutEnd(wordsOf(name), TONGUES[key]).join(" ");
	}
	name = trimHumanText(name.replace(/^["'“„«(]+|[\s,–\-"'”»)]+$/g, ""));
	return name && !/^\S+\.\S/.test(name) ? name[0]!.toUpperCase() + name.slice(1) : name;
}
