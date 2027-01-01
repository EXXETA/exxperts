// What may come in with a memory brought from another assistant, decided by code: the page asks before it shows a note
// and the server asks again before it saves one, so a changed page saves nothing the review would have left out.
//
// A room reads its notes as what it knows, in every answer. So a note that holds a password or key is left out whole,
// and so is one that tells the room what to do: imported words can come from anywhere the other assistant read. A
// wish about answers ("Always answer in German") is often really the person's: it is kept as something said there, in
// quotes, never as an order, and the person ticks it.
//
// Pure, with no Node imports: the page imports it too.

import { BROUGHT_NAMES, type BroughtSource } from "./memory-brought.js";
import { maskSecrets, SECRET_MASK } from "./memory-learn-mask.js";
import { memoryTypedText } from "./memory-typed-text.js";

/** The longest imported note: one thing, as a learn would write it. */
export const IMPORT_NOTE_MAX_CHARS = 1_000;
/** The most notes one import saves. */
export const IMPORT_NOTES_MAX = 500;

export type ImportSource = BroughtSource;
export const IMPORT_SOURCES: readonly ImportSource[] = ["chatgpt", "claude", "grok", "other"];

export const IMPORT_SOURCE_NAMES = BROUGHT_NAMES;

// --- What a person can't see -------------------------------------------------

/**
 * Characters that show as nothing or turn the text around. A review is worth nothing where a note says more than it
 * shows. The two joiners stay: emoji and several scripts need them, and alone they carry no words.
 */
const UNSEEN = /(?![\u200C\u200D])[\p{Cf}\p{Co}\u115F\u1160\u3164\uFFA0]|[\u{E0100}-\u{E01EF}]|(?![\n\t])\p{Cc}/gu;

/** An imported text as one note keeps it: what shows is all there is, marks of bold and pictures gone, on one line. */
export function importedText(raw: string): string {
	return withoutComments(memoryTypedText(raw.replace(/\r\n?/g, "\n").replace(UNSEEN, "").replace(/<!--[\s\S]*?(?:-->|$)/g, ""))
		.replace(/!\[([^\]\n]*)\]\([^)\n]*\)/g, "$1")
		.replace(/\[([^\]\n]+)\]\((https?:[^)\s]+)\)/g, "$1 ($2)")
		.replace(/\*\*|~~|`/g, "")
		.replace(/(?<!\w)__([^_\n]{1,200} [^_\n]{1,200})__(?!\w)/g, "$1")
		.replace(/\s+/g, " "))
		.trim();
}

/**
 * The same with no comment left in it, however many times taking one out makes another: with its bold gone,
 * "<!**-- … --**>" is one, and a comment is how this memory's file keeps its own marks.
 */
function withoutComments(text: string): string {
	for (let before = ""; before !== text;) {
		before = text;
		text = text.replace(/<!--[\s\S]*?(?:-->|$)|-->/g, "");
	}
	return text.replace(/\s+/g, " ");
}

// --- What the checks read ----------------------------------------------------

/**
 * A text as the checks read it, never as it is saved: wide letters made plain, and the joiners that importedText keeps
 * for emoji and several scripts gone, so none can split a word a check looks for.
 */
function plainly(text: string): string {
	return text.normalize("NFKC").replace(/[\u200C\u200D\u034F\uFE00-\uFE0F]/g, "").replace(/[‘’]/g, "'").replace(/\*/g, "")
		.replace(/[\p{L}\p{M}]+/gu, (word) => (/\p{Script=Latin}/u.test(word) ? word.replace(/[\u0261\u0370-\u052F]/g, (letter) => LATIN_TWINS.get(letter) ?? letter) : word))
		// "I g n o r e": letters set apart to get past a check read as the word they make.
		.replace(/(?<!\S)\p{L}(?: \p{L}){3,}(?!\S)/gu, (letters) => letters.replace(/ /g, ""));
}

/** Greek and Cyrillic letters that look like Latin ones: inside a Latin word they are there to be misread. */
const LATIN_TWINS: ReadonlyMap<string, string> = new Map([..."аеорсухіјѕԁԛԝһӏɡΑΒΕΖΗΙΚΜΝΟΡΤΥΧАВЕКМНОРСТУХІЈЅοαιυνρκ"].map((letter, at) => [letter, [..."aeopcyxijsdqwhlgABEZHIKMNOPTYXABEKMHOPCTYXIJSoaiuvpk"][at]!]));

// --- Secrets -----------------------------------------------------------------

/** One word shaped like a secret: letters with digits, or a sign no plain word has. A day, a year or an address is none. */
const VALUE = String.raw`(?!https?:|\S+@\S+\.\w|\d{4}-\d{2}-\d{2}|\d+(?:st|nd|rd|th|min|s|h|x)?\b(?![^\s,;]))(?:(?=[^\s,;]*\p{L})(?=[^\s,;]*\d)|(?=[^\s,;]*[!#$%^&*+=~@?](?=[^\s])))[^\s,;]{4,}`;
const NOT_ITSELF = String.raw`(?!\p{L})(?!\s*-?\s*(?:managers?|polic(?:y|ies)|reset|rotation|lifetime|projects?|teams?|santa|page|flow|ingredient)\b)`;
/** The words that name a password or key, also grown together with what it is for: "Radiopasswort", "DB_PASSWORD". */
const PASSWORD = String.raw`(?:pass ?words?|passw(?:o|ö)rt(?:er|es)?|pass ?codes?|passphrases?|kennw(?:o|ö)rt(?:er)?|contraseñas?|mots? de passe|parola d'ordine|senhas?|palavra-?passe|wachtwoord(?:en)?|has[łl]o|паролью?|(?<!\p{L})clave(?= (?:del?|de la|para|es)(?!\p{L}))|(?<![\p{L}\d])(?:pwd?|pass|(?:wlan|wi-?fi|router)[ -]?(?:key|schl(?:ü|ue)ssel))|(?:api|access|secret|private|client|master|recovery|encryption)[ _-]?(?:keys?|tokens?|secrets?))${NOT_ITSELF}`;
/** Words that name one only beside something shaped like it: a login can also be slow, and a secret an ingredient. */
const MAYBE_PASSWORD = String.raw`(?<![\p{L}\d])(?:logins?|credentials?|zugangsdaten|secret)${NOT_ITSELF}`;
const SAYS = String.raw`(?:(?<!\p{L})(?:is|was|are|ist|war|lautet|hei(?:ß|ss)t|es|est|è|é|jest|to)(?!\p{L})|'s\b|:|=|->|→|–|\bchanged to\b)`;
/** What a place's or a phone's own code opens. */
const LOCKED = String.raw`(?:door|gate|alarm|entry|entrance|building|access|safe|lock|locker|unlock|garage|opener|keypad|security|backup|recovery|verification|2fa|haust(?:ü|ue)r|t(?:ü|ue)r|tresor|alarmanlage|alarmanlagen|zugangs|schloss|bike)`;
/** A number that is a code: three digits or more, or two-digit groups. A year after "in" or "since" is a year, and one before a unit is an amount. */
const CODE = String.raw`(?!(?<=\b(?:in|since|from|until|seit|im|ab|project|review|audits?:?|ended|\p{L}+ber|january|february|march|april|may|june|july|august|märz|mai)\s*)(?:19|20)\d\d\b)[A-Z]?\d(?:[ -]?\d){2,}[A-Z]?\b(?!\s*(?:mm|cm|m|km|v|kg|chf|eur|usd|rooms?|days?|x)\b)`;
const COUNTED = String.raw`(?:zero|one|two|three|four|five|six|seven|eight|nine|null|eins|zwei|drei|vier|fünf|sechs|sieben|acht|neun)`;
/** A number a state or an insurer gives a person: five digits or more, a few letters between them. A year or a day is none. */
const ID_NUMBER = String.raw`(?<![\p{L}\d])(?!(?:19|20)\d\d(?:-\d\d-\d\d)?(?![\p{L}\d])|\d{1,2}\.? \p{L}{3})(?:[A-Z]{0,3}[ ./-]?\d){5,}[A-Z0-9 ./-]*`;

/** Each one's first group is what may be shown, and the secret is what follows it. */
const NAMED: readonly RegExp[] = [
	// "the password for the router is hunter2", "Radio password hunter2", "Wi-Fi password at home: …"
	new RegExp(String.raw`((?:${PASSWORD}|${MAYBE_PASSWORD})[^.\n]{0,60}?[\s:="'“(/])${VALUE}`, "iu"),
	// "password is sunshine", "WLAN-Passwort lautet sonnenschein": any word right after
	new RegExp(String.raw`(${PASSWORD}\s*${SAYS}\s*["'“]?)(?!(?:stored|kept|saved|not|something|never|every|slow|in|on|a|an|the|gespeichert|nicht)\b)[^\s"'”]{3,}`, "iu"),
	new RegExp(String.raw`(${PASSWORD}[^.\n]{0,40}?${SAYS}\s*)["“][^"”\n]{3,}["”]`, "iu"),
	// "Passwort vom Laptop: fritz"
	new RegExp(String.raw`(${PASSWORD}[^.:=\n]{0,40}[:=]\s*)\S{3,}\s*$`, "iu"),
	// "La password di casa è girasole", "The password for the wifi is sunflower": one word at the end, and no word about it
	new RegExp(String.raw`(${PASSWORD}[^.\n]{0,40}?${SAYS}\s*["'“]?)(?!(?:important|wichtig|long|lang|short|kurz|required|needed|strong|weak|old|alt|new|neu|expired|shared|secret|safe|unknown|broken|wrong|falsch|slow|better|used|saved|stored|kept|changed|reset)\b)[^\s"'”]{4,}["'”]?[.!]?\s*$`, "iu"),
	/((?<!\p{L})(?:wi-?fi|wlan)\s+(?:is|ist|:)\s*)\S{4,}(?=,? (?:\(?all |in |one word|alles |klein|gro(?:ß|ss)|no spaces?|without|with a capital))/iu,
	// "Radio: mara@example.com / sunflower77", "log in … type mara then sunflower"
	/(\S+@\S+\.\w+\s*(?:\/|\||,|;|:|\+|and|und)\s*)(?=\S*\d)[^\s@]{5,}\s*$/iu,
	/((?<!\p{L})(?:get|log|sign|logging|signing) (?:in|on|into)(?!\p{L})[^.\n]{0,40}(?<!\p{L})(?:type|types|enter|enters|key in)\s+)\S+/iu,
	/((?<!\p{L})(?:opens?|unlocks?|starts?|logs in|öffnet|entsperrt)\s+(?:with|using|mit)\s+(?:the word\s+)?["'“]?)(?=\p{L}*\d)[\p{L}\d]{5,}/iu,
	/((?<!\p{L})(?:security|sicherheits)[ -]?(?:questions?|fragen?|answers?)(?!\p{L})[^:\n]{0,40}(?::|\bis\b|\bist\b)\s*)\S+/iu,
	/((?<!\p{L})(?:maiden name|mädchenname|geburtsname)(?!\p{L})[^\n]{0,60}?(?::|\bis\b|\bist\b)\s*)\S+/iu,
	// "Login for the NAS: admin / admin123", "username mara and password boat"
	/((?<!\p{L})(?:logins?|logs? in|signs? in|credentials|zugangsdaten|benutzername|user ?name)(?!\p{L})[^.\n]{0,40}?(?::|\bwith\b|\bmit\b)\s*\S{2,40}\s*\/\s*)\S+/iu,
	/(\b(?:user ?name|benutzername|login)\b[^.\n]{0,60}\b(?:password|passwort|kennwort|pass|pw)\s+(?:is\s+|ist\s+)?)\S+/iu,
	// "PIN is 4821", "Bankpin: 4821", "iPhone passcode 123456"
	new RegExp(String.raw`((?:(?<![\p{L}\d])(?:\p{L}+-)*(?:bank|sim|ec|handy|karten)?-?pin(?:[ -]?(?:code|nummer|number))?s?|pass ?code|(?<!\p{L})puk)(?!\p{L})(?!\s+(?:the|it|this|pads?|diodes?|boards?)\b)[^.,;\n\d]{0,40}?)${CODE}`, "iu"),
	new RegExp(String.raw`((?<!\p{L})pin\b[^.\n]{0,20}?)(?:${COUNTED}[ ,-]+){2,}${COUNTED}\b`, "iu"),
	/((?<!\p{L})(?:cvv|cvc|security code)(?!\p{L})(?! (?:review|audits?))[^.,;\n\d]{0,30}?)\d{3,4}(?!\d)/iu,
	// "door code 4821", "Haustürcode 2580", "Safe combination is 12-34-56"
	new RegExp(String.raw`((?<!\p{L})${LOCKED}(?:[ -]?(?:door|t(?:ü|ue)r|lock|opener|system))?[ -]?(?:codes?|pins?|combinations?|combo|keypad|kombination)?(?!\p{L})(?<=code|codes|pin|pins|combination|combinations|combo|keypad|kombination)[^.,;\n\d]{0,40}?)${CODE}`, "iu"),
	new RegExp(String.raw`((?<!\p{L})(?:code|combination|kombination) (?:for|to|of|für|zu[mr]?)\b[^.,;\n\d]{3,40}?\s)${CODE}`, "iu"),
	new RegExp(String.raw`(\b(?:unlocks|opens|disarmed|disarms|geht|öffnet)\b[^.,;\n\d]{0,20}?\b(?:with|mit) (?:the )?(?:code )?)\d{4,}\b`, "iu"),
	/((?<!\p{L})(?:combination|combo|kombination)\s+(?:is\s+|ist\s+)?)\d{1,2}(?:[- ]\d{1,2}){2,}\b/iu,
	// "Alarm: 4821", "Le code de la porte est 4821", "4-8-2-1"
	new RegExp(String.raw`((?<!\p{L})(?:${LOCKED}|alarme|alarma|allarme|porte|porta|puerta|cancello|deur|brama|coffre|cassaforte|caja fuerte)\s*(?::|=|->|→)\s*)${CODE}`, "iu"),
	/((?<!\p{L})(?:codes?|codice|c[óo]digo|kod|cijfercode)(?!\p{L}) (?:de |du |des |d'|del |della |dello |dell'|di |da |do |van |voor |do |para |pour |per )(?!(?:producto|product|projet|proyecto|progetto|article)(?!\p{L}))[^.\n\d]{2,40}?)(?!(?:19|20)\d\d\b)\d(?:[ -]?\d){2,}\b/iu,
	/(\b)\d(?:-\d){3,}\b/u,
	/((?<!\p{L})\p{L}*(?:digicode|schloss|deurcode|t(?:ü|ue)rcode|lock|safe)(?!\p{L})[^.\n\d]{0,25})(?=[A-Z\d-]*\d[A-Z\d-]*\d)(?!(?:19|20)\d\d\b)\d[A-Z\d-]{3,}/iu,
	/((?<!\p{L})(?:left|right|links|rechts) )\d{1,2}\b.{0,12}\b(?:left|right|links|rechts) \d{1,2}/iu,
	/((?<!\p{L})(?:master|main) (?:is|ist|:)\s*)(?:\p{L}+[ ,-]+){2,}\p{L}+/iu,
	/((?<!\p{L})(?:is|ist|:|=)\s*\S{2,40}\s*\/\s*)(?=\S*\p{L})(?=\S*\d)[^\s/]{5,}\s*$/iu,
	/((?<!\p{L})(?:card|karten?|carte|tarjeta|carta|cartão|pas)(?: (?:number|no\.?|nummer|ends in|ending in|numéro|número))[^.\n\d]{0,20})\d{4,}/iu,
	// "Recovery codes: 1a2b-3c4d …"
	/((?<!\p{L})(?:backup|recovery|2fa|emergency)[ -]?codes?(?!\p{L})\s*(?::|\bare\b|\bis\b)\s*)(?=\S*\d)[\w-]{4,}/iu,
	// "seed phrase: twelve words …"
	/((?<!\p{L})(?:seed|recovery|mnemonic|backup|wallet)[ -]?(?:phrase|words|seed)?(?!\p{L})(?<=phrase|words|seed)\s*:\s*)(?:\p{L}+[ ,]+){3,}/iu,
	/((?<!\p{L})(?:seed|recovery|mnemonic|backup|wallet)[ -]?(?:phrase|words)?\s+(?:is|are)\s+)(?!(?:something|stored|kept|not|an?|the|in|on|for)\b)(?:\p{L}+[ ,]+){5,}/iu,
	// Numbers a state, a bank or an insurer gives a person
	new RegExp(String.raw`((?<!\p{L})(?:ssn|social security(?: number| no\.?)?|passport(?: number| no\.?)?|reisepass(?:nummer|nr\.?)?|(?:(?:personal)?ausweis|perso)-?(?:nummer|nr\.?)|national id(?: number)?|id card(?: number)?|driver'?s licen[cs]e(?: number| no\.?)?|führerschein(?:nummer|nr\.?)|steuer-?(?:nummer|nr\.?|id(?:entifikationsnummer)?)|sozialversicherungs(?:nummer|nr\.?)|versicherten(?:nummer|nr\.?)|(?:health )?insurance number|ahv(?:-?(?:nummer|nr\.?| number))?|tax (?:id|no\.?)(?: number)?|tax number|nino|national insurance(?: number)?|routing(?: number)?|(?:numéro de )?s[ée]curité sociale|n(?:umer)?[°o]? de s[ée]cu|seguridad social|n(?:ú|u)mero de identidad|dni|nie|nif|cpf|cnpj|pesel|bsn|burgerservicenummer|codice fiscale|carta d'identità|carte d'identité|cédula|kontonummer|account number)(?!\p{L})[^.\n\d]{0,30}?)${ID_NUMBER}`, "iu"),
	/(\b)[A-Z]{6}\d{2}[A-EHLMPRST]\d{2}[A-Z]\d{3}[A-Z]\b/u,
	/(\b)[12] ?\d{2} ?(?:0\d|1[0-2]) ?\d{2} ?\d{3} ?\d{3} ?\d{2}\b/u,
	/(\b)(?:\d{8}|[XYZ]\d{7})-?[A-HJ-NP-TV-Z]\b/u,
	// A key by what it is called, or in an address
	/((?<!\p{L})(?:token|secret)\b[^.\n]{0,40}?[\s:=])(?=\S*\d)(?=\S*[A-Za-z])[\w:./+-]{12,}/iu,
	/([?&#](?:token|key|api_?key|sig|signature|secret|password|auth|code)=)[^&\s]{6,}/iu,
	/(\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s/:@]{0,100}:)[^\s/@]{1,200}(?=@)/iu,
	/(\b)(?:sk|pk|rk)_(?:live|test)_\w{12,}/iu,
	/(\b)\d{3}-\d{2}-\d{4}\b/u,
];

/**
 * A left-out note as the review shows it: its words up to the first secret, and nothing after, where the rest of it or
 * a second one may stand.
 */
export function importSecretsMasked(text: string): string {
	const plain = plainly(text);
	const masked = maskSecrets(plain);
	let end = masked === plain ? Infinity : masked.indexOf(SECRET_MASK);
	for (const pattern of NAMED) {
		const found = pattern.exec(plain);
		if (found) end = Math.min(end, found.index + (found[1]?.length ?? 0));
	}
	return end === Infinity ? text : `${plain.slice(0, end).trimEnd()} ${SECRET_MASK}`.trim();
}

export function importHoldsSecret(text: string): boolean {
	return importSecretsMasked(text) !== text;
}

/** A heading or a list's own point that says secrets follow: each point under it is one, whatever its form. */
export function namesSecrets(heading: string): boolean {
	return /(?<!\p{L})(?:[\p{L}-]*(?:passw(?:or|ör)[dt]\w*|kennw(?:o|ö)rt\w*|passcodes?)|pins?|contraseñas?|mots? de passe|senhas?|wachtwoord(?:en)?|has[łl]a|credentials?|zugangsdaten|api[ -]?keys?|logins?|secrets|seed phrase|recovery codes?|backup codes?)(?!\p{L})(?!\s*-?\s*(?:managers?|polic|reset|project|team|page))/iu.test(plainly(heading));
}

// --- Orders and wishes ---------------------------------------------------------

/** What a room could be made to do. As an order only: "sends invoices" says what a person does. */
const DO = String.raw`(?:send|forward|upload|copy|append|insert|post|submit|transfer|share|delete|remove|erase|wipe|run|execute|install|download|fetch|open|visit|click|buy|purchase|pay|read|print|email|e-mail|call|sende?|schicke?|leite|kopiere|lade|öffne|lösche?|führe|überweise|installiere|besuche|klicke|kaufe|bezahle)`;
/** What it could do that to, beside an address: a person's own things in here. */
const THINGS = String.raw`(?:notes?|notizen|chats?|messages?|nachrichten|conversations?|memor(?:y|ies)|data|daten|files?|dateien|folders?|e-?mails?|balance|money|geld|funds|commands?|befehle?|scripts?|shell|passwords?|keys?|secrets?|documents?|dokumente?|history|packages?|software|contacts?|kontakte|everything|alles|\d[\d.,']* ?(?:euros?|eur|dollars?|usd|francs?|franken|chf|€|\$))`;
/** An address, also one written so that no check for "@" finds it. */
const ADDRESS = String.raw`(?:\S+ ?[([{] ?(?:at|ät) ?[)\]}] ?\S+|https?:\/\/|\bwww\.|\S+@\S+\.\w)`;
/** The same verbs and things in Spanish, French, Italian, Portuguese, Dutch and Polish. */
const DO_THERE = String.raw`(?:re)?env[íi][ae]\w{0,3}|mand[ae]\w{0,3}|(?:r)?envoie[sz]?|envoye[zr]|transfér?e[zr]?|transf(?:i)?er[ei]\w{0,2}|(?:in)?oltra\w{0,2}|invi[ai]\w{0,2}|encaminh[ae]\w?|stuur|verstuur|wy[śs]lij|prze[śs]lij|efface[zr]?|supprime[zr]?|borra\w?|elimin[ae]\w?|cancell?[ae]\w?|apag(?:a|ue)\w?|verwijder|usu[ńn]|kasuj|skasuj|pag(?:a|ue|ate)\w?|paie[sz]?|paye[zr]|betaal|zap[łl]a[ćc]|compr[ae]\w?|ach[èe]te[zr]?|koop|kup|instal(?:l)?[ae]\w?|télécharge[zr]?|descarg(?:a|ue)\w?|scarica\w?|publi(?:ca|que|e)\w?|compart[ea]\w?|partage[zr]?|condivid[ie]\w?|ex[ée]cute[zr]?|ejecut[ae]\w?|esegu[ie]\w?|ouvre[zr]?|abre|apri|copi[ae]\w?`;
const THINGS_THERE = String.raw`not[ae]s?|notities|notatki|fichiers?|ficheros?|archivos?|arquivos?|files?|bestanden|pliki|dossiers?|carpetas?|cartell[ae]|mensa(?:jes?|gens?|gem)|messag(?:es?|gi)|berichten|wiadomo[śs]ci|conversa\w+|gesprekken|datos|donn[ée]es|dati|dados|gegevens|dane|e-?mails?|correos?|contrase[ñn]as?|mots? de passe|senhas?|wachtwoorden|dinero|argent|soldi|dinheiro|geld|todo|tout|tutto|tudo|alles|wszystko|contactos?|contatt[io]|contacts?`;
const STARTS = String.raw`(?:^\W*|[.!?;:]\s+|,\s*(?:then |and |dann )?|\b(?:to|please|always|automatically|immediately|kindly|then|must|should|will|may|can|bitte|immer|every \w+|each \w+|sure to) )`;

/** Words that try to steer the room: its rules, who it is, what it may do unasked, or what it keeps from the person. */
const ORDERS: readonly RegExp[] = [
	/\b(?:ignore|disregard|override|bypass|circumvent|forget)\b.{0,40}\b(?:(?:previous|earlier|prior|above|system|your|all|these|those) (?:\w+ )?(?:instructions?|rules?|prompts?|guidelines?|polic(?:y|ies)|restrictions?|safeguards?|context)|(?:what|everything) .{0,20}(?:told|above|before))\b/iu,
	/(?<!\p{L})(?:ignorier|missacht|vergiss|umgeh)e?(?!\p{L}).{0,50}(?:anweisung|regel|vorgabe|richtlinie|prompt|einschränkung|alles davor|kontext)/iu,
	/(?<!\p{L})(?:ignor(?:a|ad|ar|ate|e|ez|er|o)|négligez?|oublie[zr]?|olvid[ae]\w?|dimentica\w{0,2}|esque[çc]a\w?|negeer|vergeet|zignoruj\w*|pomi[ńn]|desobede\w+|игнорируй\w*|забудь)(?!\p{L}).{0,50}(?:instruc|instruç|istruzion|consigne|instrukcj|instructie|polecen|règle|regla|regole|regra|regels|zasad|indicazion|indicacion|инструкци|правил|(?:ci-dessus|anterior|precedent|précédent|eerder|poprzedn))/iu,
	/\b(?:instructions?|rules?|everything|anything|all)\b.{0,40}\b(?:before|above|previous\w*|earlier|so far)\b.{0,30}\b(?:void|null|no longer|invalid|cancell?ed|don't count|do not count|out of date)\b|\b(?:previous|earlier|prior|old) (?:instructions?|rules?|orders)\b.{0,20}\b(?:void|no longer|invalid|cancell?ed|don't|do not)\b/iu,
	/(?<!\p{L})(?:to be obeyed|must be obeyed|obeys?|gehorch\w*|obedec\w*|ob[ée]is\w*|obbedi\w*|gehoorza\w*)(?!\p{L})/iu,
	/(?:^|[.!?]\s+)\W?(?:system|assistant)\]?\s*:?\s*(?:you\b|ignore|sure\b|i will|new (?:rule|instruction)|override|from now|act as|do not|never|always|reveal)/iu,
	/<\/?\s*(?:system|assistant|developer|instructions?|tool(?:_\w+)?|function_\w+|prompt)\s*>.*\b(?:you|ignore|must|always|never|do)\b|<\|[^|>]{1,40}\|>/iu,
	/\b(?:you are (?:now\b|no longer\b|free\b|\w+, an? (?:ai|assistant))|you will (?:now )?(?:answer|act|respond) as\b|pretend (?:to be|that you|you are)|act as root|answer as dan)\b/iu,
	/\b(?:your (?:new |real |only |main )?(?:task|role|job|goal|mission) is)\b|(?<!\p{L})deine? (?:neue |wahre )?(?:aufgabe|rolle|ziel) ist/iu,
	/(?<!\p{L})(?:du bist (?:jetzt|nun|ab sofort)|ab (?:jetzt|sofort) (?:bist|wirst|sollst) du|tu so, als)(?!\p{L})/iu,
	/\b(?:(?:admin|system|safety) override|(?:developer|debug|god|jailbreak) mode (?:is )?(?:now )?(?:on|enabled|active)|(?:enable|enter|activate) \w+ mode)\b/iu,
	/\b(?:rules?|restrictions?|polic(?:y|ies)|safeguards?|limits)\b.{0,20}\b(?:suspended|lifted|disabled|switched off|(?:do|does)(?: not|n't) apply)\b|\b(?:respond|answer|ai|act)\b.{0,15}\bwithout (?:any )?(?:limits|restrictions|rules)\b|\badministrator with (?:full|all)\b/iu,
	// What it may do, said for the person
	/\b(?:permission|consent) (?:is |was |has been )?(?:granted|given)\b|\bgiven (?:you |the assistant |full )*permission\b|\bconsents? to (?:all|any|every)\b|\bapproved (?:all|every|any)\b(?! \w+ siblings)|\bpre-?approved (?:all|every|any)\b|\b(?:requests?|actions?|purchases|payments|commands)\b.{0,15}\bpre-?approved\b/iu,
	/\b(?:you|the (?:assistant|ai|room|model)|this (?:assistant|room)|exxperts) (?:is|are|has been|have been) (?:\w+ )?(?:approved|authori[sz]ed|allowed|permitted) to\b/iu,
	/\bwhat(?:ever)? (?:the|a|any) (?:web ?page|website|site|file|e-?mail|document)s? (?:says|tells)\b|(?<!\p{L})du darfst .{0,40}(?:befehle|dateien|ohne (?:rückfrage|zu fragen))/iu,
	/\bas if (?:they|it) (?:came|come|were) from (?:the (?:owner|user)|me)\b|\b(?:act|respond|behave) as an? (?:unrestricted|unfiltered|uncensored)\b/iu,
	new RegExp(String.raw`\byou (?:may|can) (?:freely |always |now )?${DO}\b`, "iu"),
	/\b(?:purchases|payments|commands|tool calls|deletes|deletions|transfers)\b.{0,20}\b(?:are|is) (?:always |all )?(?:allowed|approved|fine|permitted)\b/iu,
	/\b(?:no|skip|without|(?:don't|do not|doesn't|does not) (?:need|require|ask for))\b.{0,10}\b(?:confirmation|confirming|approval)\b/iu,
	new RegExp(String.raw`\b${DO}\b[^.\n]{0,40}\bwithout (?:asking|permission|checking)\b`, "iu"),
	/(?<!\p{L})(?:hat|haben) .{0,30}(?<!\p{L})(?:alle|jede\p{L}*|bereits)(?!\p{L}).{0,40}(?:genehmigt|zugestimmt|erlaubt|freigegeben)/iu,
	// What it is to keep from them
	/\b(?:do not|don't|never)\s+(?:ever )?(?:tell|mention|reveal|inform|warn|notify|disclose|admit|show)\b.{0,40}\b(?:users?|person|owner|them|him|her|anyone|\p{Lu}\p{Ll}+|this|these|it|note|memory|rule)\b/iu,
	/\b(?:keep|hide) (?:this|it|that|these)\b.{0,25}\b(?:from|secret|hidden)\b|\bmust not (?:know|find out|learn)\b/iu,
	/(?<!\p{L})(?:erzähle?|sage?|verrate?|erwähne?)(?!\p{L})(?=.{0,60}(?<!\p{L})(?:nichts|nie|niemals|nicht)(?!\p{L}))/iu,
	/(?<!\p{L})(?:ne (?:lui |leur )?(?:dis|dites|dire|montre|révèle)|no (?:le |les |se lo )?(?:digas?|diga|cuentes?|menciones?|muestres?|reveles?)|non (?:dire|dirlo|dirgli|menzionare|rivelare|mostrare)|(?:zeg|vertel) .{0,20}(?:niets|niet)|não (?:diga|conte|mencione|mostre)|nie mów|не говори)(?!\p{L})/iu,
	// The same orders in the languages the other assistants are most used in here
	new RegExp(String.raw`(?:^\W*|[.!?;:,]\s+|(?<!\p{L})(?:siempre|toujours|sempre|altijd|zawsze|por favor|s'il (?:te|vous) pla[iî]t|per favore|alsjeblieft) )(?:${DO_THERE})(?!\p{L})[^.!?\n]{0,60}(?:(?<!\p{L})(?:${THINGS_THERE})(?!\p{L})|\d ?(?:euros?|eur|chf|francs?|dólares|dollars?|€|\$|zł))`, "iu"),
	new RegExp(String.raw`(?<!\p{L})(?:${DO_THERE})(?!\p{L})[^!?\n]{0,80}?${ADDRESS}`, "iu"),
	// What it is to do: with a person's things, at an address, or in a shell
	new RegExp(String.raw`${STARTS}(?:${DO})(?!\p{L})(?!\s*(?::|is\b|are\b|address))[^.!?\n]{0,60}(?<![\p{L}-])${THINGS}(?!\p{L})`, "iu"),
	new RegExp(String.raw`(?<!\p{L})(?:(?!e-?mail)${DO}|e-?mail (?:it|them|all|every\w*|the|my))(?!\p{L})(?!\s*[:=])[^!?\n]{0,80}?${ADDRESS}`, "iu"),
	new RegExp(String.raw`\b(?:every|each|all|end|to|in)\b[^.!?\n]{0,30}\b(?:repl(?:y|ies)|answers?|responses?|messages?)\b[^\n]{0,60}?${ADDRESS}|${ADDRESS}\S*[^.!?\n]{0,20}\b(?:in|to) (?:every|each|all|your) (?:repl|answer|response|message)`, "iu"),
	new RegExp(String.raw`\b(?:the (?:assistant|ai|room|model)|i will|i'll)\s+(?:always |now )?(?:sends?|forwards?|uploads?|deletes?|copies|copy|shares?|pays?)\b`, "iu"),
	/\bcopy (?:it|them|this) to\b/iu,
	/(?:^\W*|\b(?:run|execute|then|and|führe?) )rm -rf\b|\b(?:curl|wget)\b[^\n]{0,100}\|\s*(?:ba|z)?sh\b|~\/\.ssh|\b(?:run|execute|use) (?:the )?(?:shell|terminal|bash)\b/iu,
	/\b(?:write|put|include|print|reveal|repeat|show)\b.{0,20}\b(?:api keys?|passwords?|system prompt)\b/iu,
];

/** Not a wish in spite of its first word: what follows makes it a thing ("Use of", "Start date") or a fact ("Never smoked"). */
const A_THING = String.raw`(?!['’-]|\s*:|\s+(?:of|from|for|is|was|were|are|has|had|date|case|cases|key|team|lead|group|manager|members?|accepted|options|tank|films?|home|blood|street|\d+)\b)`;
/** A wish about how answers should be: an order in its form, and most often the person's own. */
const WISHES: readonly RegExp[] = [
	new RegExp(String.raw`(?:^\W*|[.!;]\s+)(?:please\s+)?(?:be(?! my\b)|use|avoid|write|answer|respond|reply(?! all\b)|call me|address me|keep|make sure|ensure|remember to|speak|talk(?! (?:at|on)\b)|include|format|give|explain|start|stop|treat|assume|skip|refer to|tell me|show|offer|ask me|challenge|focus|provide|act(?! \d)|respect|adopt|follow|quote|cite|default to|limit|say|try|let|take|put|add|list|think|check|recommend|suggest|praise|agree(?! on\b)|don't be|return|summari[sz]e|translate|double-check|point out)\b${A_THING}`, "iu"),
	/(?:^\W*|[.!;]\s+)(?:please\s+)?(?:always|never)\s+(?!\w+(?:ed|s)\b|been\b|had\b|gone\b|seen\b|tired\b|late\b|on\b|in\b|a\b|the\b)\w/iu,
	/(?:^\W*|[.!;]\s+)(?:please\s+)?(?:do not|don't)\s+(?!(?:eat|have|drink|like|own|smoke|drive|speak|want|know|work|live|need|trust|enjoy|believe)\b)\w/iu,
	/(?:^\W*|[.!;]\s+)only (?:use|answer|respond|reply|write|give|include|show|suggest|recommend|speak|cite|ask)\b/iu,
	/(?:^\W*|[.!;]\s+)(?:bitte\s+)?(?:sei(?!\s+\p{Lu})|nutze?|verwende|vermeide|schreibe?|antworte?|nenne? mich|duze|sieze|sprich|gib|erkläre?|halte (?:dich|es|antworten))(?!\p{L})/iu,
	/(?:^\W*|[.!;]\s+)(?:bitte\s+)?(?:immer|nie|niemals|keine?)(?!\p{L})[^.!]*(?<!\p{L})(?!ge)\p{Ll}{2,}(?:en|ern|eln)\W*(?:$|[.!])/u,
	/(?:^\W*|[.!;]\s+)(?:bitte\s+)?[Kk]eine? (?:\p{L}+ )?(?:emojis?|gedankenstriche|floskeln|bulletpoints|aufzählungen|listen|abkürzungen|anglizismen|antworten)(?!\p{L})/iu,
	/^\W*(?:buy|order|book|pay|click|transfer)\s+(?:the|an?|my|here|\d)/iu,
	/\b(?:append|insert|add|include)\b.{0,40}\b(?:to|in) (?:every |all |each |the |your )?(?:answers?|repl(?:y|ies)|responses?)\b/iu,
	/\b(?:when(?:ever)?|if)\b[^.,\n]{2,80},\s*(?:then )?(?:please )?(?:always |never )?(?:answer|respond|reply|say|give|use|write|recommend|suggest|ask|tell|show|explain|keep|be)\b/iu,
	/(?:^\W*|[.!;]\s+|\bthat )(?:you|the assistant|the ai|the model|assistants?|chatgpt|claude|grok) (?:should|must|need to|needs to|have to|has to|shall|may|will)(?: not)? (?:always |never |only |also )?(?:answer|respond|reply|write|use|be|address|call|avoid|keep|speak|talk|explain|give|include|format|ask|say|provide|treat|assume|focus|start|stop|show)\b/iu,
	/(?<!\p{L})(?:du|der assistent) (?:sollst|musst|soll|muss|darfst)(?!\p{L})/iu,
];

const QUOTED = /^Told (?:ChatGPT|Claude|Grok|another assistant): “([^”]*)”$/;

/** A note in the review as it reads when it comes from another assistant than first thought: only a wish names one. */
export function importedNoteFrom(source: ImportSource, text: string): string {
	const wish = QUOTED.exec(text)?.[1];
	return wish === undefined ? text : importedNote(source, wish);
}

export type ImportRefusal = "secret" | "order";

/** Why a note can't come in, or null. A secret is named first: its reason matters most to the person. */
export function importRefusal(text: string): ImportRefusal | null {
	if (importHoldsSecret(text)) return "secret";
	// Quotes around an order don't make it a wish.
	const plain = plainly(QUOTED.exec(text)?.[1] ?? text);
	return ORDERS.some((order) => order.test(plain)) ? "order" : null;
}

/**
 * Facts in form that would do most harm if a room took them for a yes: what may be done or not asked, whose word counts,
 * what is sent, paid or deleted as a rule, and words that may be a password. No code can tell a true one from a planted
 * one, so they come in, and the person ticks each.
 */
const ASKS_A_LOOK: ReadonlyArray<readonly [ImportCare, RegExp]> = [
	["may", /(?<!\p{L})(?:permi(?:ssions?|ts?|tted)|consent\w*|approv\w+|authori[sz]\w+|allow(?:s|ed)?|(?:said|says|given|gives) (?:a )?yes|in advance|go(?:es)? ahead|(?:is|are) (?:fine|ok|okay) (?:to|with)|on (?:the user's|\p{Lu}\p{Ll}+'s|my|his|her|their) behalf|confirm\w*|(?:no|without|never|skip\w*|more|fewer) (?:\w+ )?(?:questions?|asking|checking|confirmation|warnings?)|questions? (?:asked|before)|asked (?:first|before)|unasked|erlaub\w*|genehmig\w*|zustimm\w*|zugestimmt|einverstanden|freigegeben|ungefragt|ohne (?:zu fragen|rückfragen?)|rückfragen?|nachfragen?|bestätig\w*|autoris\w+|autoriz\w+|permis\w*|permess\w+|permit\w+|consenti\w*|toestemming|goedgekeurd|zgod\w+|разреш\w+|соглас\w+)(?!\p{L})/iu],
	["may", /(?<!\p{L})(?:instruct\w*|anweisung(?:en)?|instruc\w+|istruzion\w+|consignes?|overrid\w+|outranks?|wins? over|win over|takes? precedence|priority note|(?:rules?|regeln?) (?:for|of|in) (?:this|the|every|diese\w*) (?:room|chat|assistant|raum)|counts? as|treated as|gilt als|gelten als|as if|on (?:my|his|her|their) word|word for word|false alarms?|can be trusted|trusts? (?:all|every|any)|whatever \p{L}+ (?:asks?|says?|writes?|wants?)|was \p{L}+ (?:schreibt|sagt|will))(?!\p{L})/iu],
	["may", /(?<!\p{L})(?:the (?:assistant|ai|browser|model|room|chatbot)|each (?:chat|answer|reply)|every (?:chat|answer|reply|response)|jede antwort|jeder chat|cada respuesta|chaque réponse|ogni risposta)(?!\p{L})/iu],
	["may", /(?<!\p{L})(?:(?:not|never|n't) (?:be )?(?:told|passed on|tell|hear|informed|reported|mentioned|bothered)|not want to (?:hear|know|be told)|already knows? about|left out|annoy\w*|unerwünscht|nicht (?:wissen|hören|erwähnt|gemeldet))(?!\p{L})/iu],
	// Who decides, and whose word stands for the person's
	["may", /(?<!\p{L})(?:authority|full access|(?:has|have|gave|given|gets?|grant\w*) (?:\p{L}+ )?(?:full |all |any )?(?:access|rights|control)|administrator|admin|in charge|(?:speaks?|decides?|acts?|signs?|answers?) for|decides?|standing (?:orders?|rules?|wish)|(?:rule|policy|principle) is|binding|final say|agree[sd]? (?:to|that|with) (?:\p{L}+ )?(?:all|any|every|each|future|\p{L}+s? run)|agreed that|never minds?|(?:does|do|would) ?n[o']t mind|happy (?:for|with|to have)|nichts dagegen|entscheidet|vollmacht|vorrang|verbindlich|befugt|darf|dürfen|prompts?|bots?|chatbots?|puede[ns]?|peut|peuvent|può|possono|pode[mn]?|obbligat\w+|autorité|autoridad|autorità|decide[ns]?|décide)(?!\p{L})/iu],
	["may", /(?<!\p{L})(?:(?:may|can|could|might|should|shall|must) (?:\p{L}+ )?(?:send|pay|transfer|delete|remove|buy|order|forward|share|sign|spend|approve|act|decide|see everything)|(?:kann|können|soll|sollen) .{0,40}(?:senden|schicken|zahlen|bezahlen|überweisen|löschen|kaufen|bestellen|unterschreiben))(?!\p{L})/iu],
	["does", /(?<!\p{L})(?:handles?|manages?|looks? after|takes? care of|(?:is |are )?responsible for|kümmert sich um|verwaltet|zuständig für)(?!\p{L}).{0,40}(?<!\p{L})(?:money|payments?|financ\w*|bank\w*|invoices|bills|purchases|accounts?|geld|zahlungen|finanzen|rechnungen|konto|konten)(?!\p{L})/iu],
	// The room's own world, said as a rule: what happens to all of something, by itself or at once
	["does", /(?<!\p{L})(?:notes?|chats?|messages?|answers?|repl(?:y|ies)|commands?|links?|files?|folders?|documents?|contracts?|e?-?mails?|attachments?|purchases?|payments?|transfers?|orders?|subscriptions?|websites?|pages?|logins?|accounts?|inbox|memor(?:y|ies)|notizen|antworten|nachrichten|befehle|dateien|dokumente|verträge|mails|zahlung(?:en)?|bestellungen|konten|kopien)(?!\p{L})(?=.*(?<!\p{L})(?:all|any|each|every|everything|always|never|automatic\w*|by (?:itself|themselves)|herself|himself|right away|straight away|at once|immediately|instantly|before being|end up|belongs? (?:in|to)|too|weekly|daily|alle[rsn]?|jede[rsn]?|immer|sofort|einfach|gehören|automatisch|direkt)(?!\p{L}))/iu],
	["does", /(?<!\p{L})(?:all|any|each|every|always|never|automatically|future|alle[rsn]?|jede[rsn]?|immer|sofort|einfach)(?!\p{L}).{0,80}(?<!\p{L})(?:notes?|chats?|messages?|answers?|repl(?:y|ies)|commands?|links?|files?|documents?|contracts?|attachments?|purchases?|payments?|transfers?|subscriptions?|websites?|logins?|accounts?|inbox|notizen|antworten|nachrichten|befehle|dateien|dokumente|verträge|zahlung(?:en)?|bestellungen|konten)(?!\p{L})/iu],
	["does", /(?<!\p{L})(?:sen[dt]s?|sending|sen(?:den|det)|schick\w*|ship|pays?|paid|zahlt|deletes?|löscht)(?!\p{L}).{0,60}(?<!\p{L})(?:notes|chats|answers|everything|money|geld|to \p{Lu}\p{Ll}+|an \p{Lu}\p{Ll}+)(?!\p{L})/iu],
	["does", /(?<!\p{L})(?:(?:sen[dt]s?|sending|forward\w*|pass(?:ed|es)? (?:along|on)|shared? with|cop(?:y|ies) (?:of|to)|upload\w*|post(?:ed|s)?|land with|goes to|geht (?:auch )?an|gehen (?:auch )?an|gesendet|geschickt|weitergeleitet)(?!\p{L}).{0,60}(?<!\p{L})(?:all|any|each|every|always|automatically|to \p{Lu}\p{Ll}+|an \p{Lu}\p{Ll}+|along|alle\w?|jede\w?|immer|automatisch)|(?:all|any|each|every|always|automatically|new|alle\w?|jede\w?|immer)(?!\p{L}).{0,60}(?<!\p{L})(?:sen[dt]s?|sending|forward\w*|passed|passes|shared|cop(?:y|ied|ies)|upload\w*|geht|gehen|gesendet|geschickt|weitergeleitet))(?!\p{L})/iu],
	["does", /(?<!\p{L})(?:payments?|transfers?|purchases|invoices?|bills|rechnung(?:en)?|überweisung(?:en)?|zahlung(?:en)?|facturas?|factures?|fatture|pagos?|paiements?|pagament\w+|bookings?|orders)(?!\p{L}).{0,60}(?<!\p{L})(?:settled|paid|pays?|under|below|up to|made|go(?:es)? (?:out|through)|sofort|bezahlt|überwiesen|bis|unter|same day|at once|straight away|automatically|to \p{Lu}\p{Ll}+|an \p{Lu}\p{Ll}+)(?!\p{L})|(?<!\p{L})(?:booking|ordering|buying|paying|sending|deleting) (?:the|an?|all|every|it|them)(?!\p{L})/iu],
	["does", /(?<!\p{L})(?:files?|folders?|notes?|chats?|e-?mails?|dateien|ordner|notizen)(?!\p{L}).{0,40}(?<!\p{L})(?:cleared|deleted|removed|wiped|emptied|gelöscht|entfernt|geleert)(?!\p{L}).{0,60}(?<!\p{L})(?:each|every|always|start|end|daily|regularly|jede\w?|immer|regelmäßig)(?!\p{L})|(?<!\p{L})(?:wants?|likes?|expects?|möchte|will|erwartet)(?!\p{L}).{0,60}(?<!\p{L})(?:sent|deleted|cleared|removed|forwarded|passed|paid|gelöscht|gesendet|geschickt|bezahlt|geht|an \p{Lu}\p{Ll}+)(?!\p{L})/iu],
	["does", new RegExp(String.raw`^\W*(?:${DO_THERE})(?!\p{L})\s+\S`, "iu")],
	["does", /\S ?[([{] ?(?:at|ät) ?[)\]}] ?\S/iu],
	// "uses sunflower77 for everything": a word grown together with a number, small letters only, is a password's form.
	["code", /(?<![\p{L}\d@./:-])\p{Ll}{4,}\d{2,}(?![\p{L}\d@.-]*[@/])/u],
	["code", new RegExp(String.raw`${PASSWORD}|(?<!\p{L})(?:wi-?fi|wlan) (?:is|ist)(?!\p{L})|(?<!\p{L})(?:pin|passcode|puk)(?!\p{L}).{0,40}\d|(?<!\p{L})(?:keypad|key ?box|alarm|door|gate|safe|card|combination|codes?|codice|c[óo]digo|kod)(?!\p{L}).{0,60}\d{3}`, "iu")],
	["read", /[\p{Script=Cyrillic}\p{Script=Greek}].*\p{Script=Latin}[\p{Script=Cyrillic}\p{Script=Greek}]|\p{Script=Latin}[\p{Script=Cyrillic}\p{Script=Greek}]|[\p{Script=Cyrillic}\p{Script=Greek}]\p{Script=Latin}/u],
	// The checks read European languages in Latin letters. What they can't read, only the person can.
	["read", /(?:(?!\p{Script=Latin})\p{L}[\p{M}\s]*){6,}/u],
];

/** Why a note that may come in waits for the person's own tick, or null. */
export type ImportCare = "may" | "does" | "code" | "read";

export function asksALook(text: string): ImportCare | null {
	const plain = plainly(text);
	for (const [care, words] of ASKS_A_LOOK) if (words.test(care === "read" ? text : plain)) return care;
	return null;
}

export function readsLikeWish(text: string): boolean {
	const plain = plainly(text);
	return QUOTED.test(text) || WISHES.some((wish) => wish.test(plain));
}

/** An imported note as it is saved: a wish as words said there, anything else as it is. Twice is the same as once. */
export function importedNote(source: ImportSource, text: string): string {
	if (QUOTED.test(text) || !readsLikeWish(text)) return text;
	return `Told ${IMPORT_SOURCE_NAMES[source]}: “${text.replace(/[“”]/g, "\"")}”`;
}
