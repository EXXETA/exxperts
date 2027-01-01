// What a learn never passes on: anything shaped like a secret. Keys, tokens,
// passwords, card numbers, account numbers and the codes of doors and alarms are masked in the chat before a
// learn's request is built, and a note a learn would write that still holds
// one is refused. Her own Add a note is not checked here: it is hers.
//
// Pure. No pattern backtracks more than linearly over a message of any length.

/** What a masked secret reads as in a learn's request. */
export const SECRET_MASK = "[secret removed]";

/** Keys and tokens by their known shapes; a long run of mixed letters and digits by its shape alone. */
const TOKEN_PATTERNS: readonly RegExp[] = [
	/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
	/\b(?:sk|pk|rk)-(?:ant-|proj-|live-|test-)?[A-Za-z0-9_-]{16,}/g,
	/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}/g,
	/\bgithub_pat_[A-Za-z0-9_]{20,}/g,
	/\bglpat-[A-Za-z0-9_-]{16,}/g,
	/\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
	/\bAKIA[0-9A-Z]{16}\b/g,
	/\bAIza[0-9A-Za-z_-]{30,}/g,
	/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
	/\b(?:bearer|token)\s+[A-Za-z0-9._~+/-]{20,}=*/gi,
];

/** A word of 32 or more letters, digits, "_" and "-" holding both letters and digits: a key nobody named. */
const LONG_MIXED = /[A-Za-z0-9_-]{32,}/g;
const hasLetterAndDigit = (word: string) => /[A-Za-z]/.test(word) && /\d/.test(word);

/**
 * "my password is …", "Passwort: …", "PIN = …", "api key: …": the word that says a secret follows, then the secret,
 * however short: up to its closing quote when quoted, else to the end of its word. The mask itself is never taken for
 * one, so text masked once is the same masked again.
 */
const SECRET_VALUE = `(?:"([^"\\n]{1,200})"|'([^'\\n]{1,200})'|(?!${SECRET_MASK.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})([^\\s"']+))`;
const NAMES_SECRET = "password|passwort|passcode|kennwort|mot de passe|contraseña|parola d['’]ordine|palavra-passe|wachtwoord";
/** "Le mot de passe est dans le tiroir", "La contraseña es la misma": the next word says where or how, no secret. */
const SAYS_WHERE = "(?:dans|sur|sous|chez|trop|la|le|les|el|un|une|una|mi|mon|très|muy|en|nel|nella|sul|sulla|da|troppo|lo|sempre|a|o|na|no|uma|op|het|de|te|bij|hetzelfde|igual|demasiado|toujours|correct|incorrect|expiré|périmé|sbagliata|scaduta|incorrecta|caducada)(?![\\p{L}\\p{N}_-])";
const NAMED_SECRET = new RegExp(`(?<![\\p{L}\\p{N}])(${NAMES_SECRET})(\\s*(?:(?<!\\p{L})(?:(?:ist|is|lautet)(?!\\p{L})|(?:est|es|è|é)(?!\\p{L})(?!\\s+${SAYS_WHERE}))(?:\\s*:|(?!\\s*:))|:|=)\\s*)${SECRET_VALUE}`, "giu");
const LABELLED_SECRET = new RegExp(`\\b(pwd|pin|secret|api[ _-]?key|access[ _-]?key|client[ _-]?secret)(\\s*[:=]\\s*)${SECRET_VALUE}`, "gi");
/**
 * "The wifi password at the cabin is …", "PIN für die Haustür: …": up to six words say what it is for. Words follow such a
 * sentence as often ("the password for the printer is missing"), so only what holds a digit is taken for the secret.
 */
const SECRET_FOR = /(?<![\p{L}\p{N}])((?:password|passwort|passcode|kennwort|mot de passe|contraseña|clave|parola d['’]ordine|palavra-passe|senha|wachtwoord|pwd|pin)(?:\s+(?!(?:is|ist|est|es|è|é|lautet)\s)[\p{L}\p{N}'’-]{1,30}){0,6}\s*(?:\s(?:is|ist|est|es|è|é|lautet)\s|:|=)\s*)(?=[^\s]{4})(?=[^\s\d]*\d)(\S{1,200})/giu;

/**
 * A whole run of 13 or more digits, single spaces or dashes between groups allowed: a card may sit anywhere in it, behind
 * a year or a customer number, or inside an unbroken run, so every stretch of 13 to 19 of its digits is tried.
 */
const CARD_CANDIDATE = /\b\d(?:[ -]?\d){12,}\b/g;

/** A run that may hold an IBAN: country, check digits, then 11 or more letters or digits, single spaces between groups allowed; maskIban finds each IBAN in it. */
const IBAN_CANDIDATE = /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]){11,}\b/gi;

/** "account number 12345678", "my account number is …", "Kontonummer: …": the words that name an account, then its number. */
const NAMED_ACCOUNT = /\b(account(?:\s+(?:no\.?|number|nr\.?))?|acct|kontonummer|konto(?:nr\.?)?)(\s*(?:[:#]\s*)?(?:(?:is|ist)\s+)?)(\d[\d -]{5,}\d)/gi;

/**
 * "the door code is 4821", "gate combination 1-2-3-4", "Türcode: 4821", "code de la porte 4821", "my PIN is 4821": what
 * opens a door, a safe or an alarm, then three digits or more. Only the note AI's own rule kept these out before.
 */
const OPENS_WHAT = "(?:front |back |main )?(?:door|gate|alarm|entry|entrance|garage|safe|lock|padlock|lockbox|key ?box|keypad|access)";
const OPENS_WHAT_AFTER = "(?:porte|portail|portillon|alarme|coffre|puerta|portal|alarma|caja fuerte|porta|portone|cancello|allarme|cassaforte|portão|cofre|deur|poort|kluis|tür|haustür|tor|safe|alarmanlage|door|gate|alarm|garage|lockbox|padlock)";
const NAMED_CODE = new RegExp(`(?<![\\p{L}\\p{N}])(${OPENS_WHAT} ?(?:code|combination|pin)|(?:haus)?tür-?code|tor-?code|alarm-?code|safe-?code|zugangs-?code|zahlen(?:kombination|code)|deurcode|(?:code|codice|código|combination|combinaison|combinazione|combinación|pin)(?: (?:for|to|of|de|del|della|dell|da|do|van|für|zu|zur|zum))?(?: ?(?:the|our|my|la|le|el|l|il|a|o|die|das|de|der|mia|unsere|meine)['’ ]?)?(?: ?(?:front|back|main))? ?${OPENS_WHAT_AFTER}|pin(?= ?(?:is|ist|est|es|è|é) ))(\\s*(?:(?:is|ist|lautet|est|es|è|é)(?!\\p{L})(?: (?:le|el|il|o)(?!\\p{L}))?|[:=])?\\s*["'“]?)([#*]?\\d(?:[ -]?\\d|[a-z](?=\\d)){2,11}[#*]?)(?![\\p{L}\\d]|[.,]\\d)`, "giu");

function luhnHolds(digits: string): boolean {
	let sum = 0;
	for (let i = 0; i < digits.length; i++) {
		let value = digits.charCodeAt(digits.length - 1 - i) - 48;
		if (i % 2 === 1) {
			value *= 2;
			if (value > 9) value -= 9;
		}
		sum += value;
	}
	return sum % 10 === 0;
}

/**
 * The text with each covered stretch replaced by the mask, stretches that touch or overlap made one. `covered` is a list
 * of [first, last] character positions, both inside the stretch.
 */
function maskStretches(text: string, covered: Array<[number, number]>): string {
	const merged: Array<[number, number]> = [];
	for (const [from, to] of covered.sort((a, b) => a[0] - b[0])) {
		const last = merged[merged.length - 1];
		if (last && from <= last[1] + 1) last[1] = Math.max(last[1], to);
		else merged.push([from, to]);
	}
	return merged.reduceRight((out, [from, to]) => out.slice(0, from) + SECRET_MASK + out.slice(to + 1), text);
}

/**
 * The run with every stretch of 13 to 19 of its digits whose check digit holds masked, the digits outside them kept. A
 * card is such a stretch, wherever it sits in the run and however it is grouped, so none is left in part; digits that
 * pass the check by chance go with it. The run as it was when none holds.
 */
function maskCard(run: string): string {
	const at = [...run].flatMap((char, index) => (char >= "0" && char <= "9" ? [index] : []));
	const digits = at.map((index) => run[index]).join("");
	const covered: Array<[number, number]> = [];
	for (let first = 0; first + 13 <= digits.length; first++) {
		for (let length = 13; length <= 19 && first + length <= digits.length; length++) {
			if (luhnHolds(digits.slice(first, first + length))) covered.push([at[first], at[first + length - 1]]);
		}
	}
	return maskStretches(run, covered);
}

/**
 * The run with every IBAN in it masked: one starts the run or a word inside it, since the run may begin with a word
 * shaped like one, and ends wherever its check holds (more words may follow it). The run as it was when none holds.
 */
function maskIban(run: string): string {
	const covered: Array<[number, number]> = [];
	for (let first = 0; first < run.length; first++) {
		if ((first > 0 && run[first - 1] !== " ") || !/^[A-Z]{2}\d{2}/i.test(run.slice(first, first + 4))) continue;
		let length = 0;
		for (let last = first; last < run.length && length < 34; last++) {
			if (run[last] === " ") continue;
			length++;
			if (length >= 15 && ibanHolds(run.slice(first, last + 1))) covered.push([first, last]);
		}
	}
	return maskStretches(run, covered);
}

function ibanHolds(raw: string): boolean {
	const iban = raw.replace(/ /g, "").toUpperCase();
	if (iban.length < 15 || iban.length > 34) return false;
	const moved = iban.slice(4) + iban.slice(0, 4);
	let remainder = 0;
	for (const char of moved) {
		const code = char.charCodeAt(0);
		const value = code >= 65 ? String(code - 55) : char;
		for (const digit of value) remainder = (remainder * 10 + (digit.charCodeAt(0) - 48)) % 97;
	}
	return remainder === 1;
}

/** The text with every secret-shaped run replaced by SECRET_MASK. */
export function maskSecrets(text: string): string {
	let out = text;
	for (const pattern of TOKEN_PATTERNS) out = out.replace(pattern, SECRET_MASK);
	for (const named of [NAMED_SECRET, LABELLED_SECRET]) {
		out = out.replace(named, (_whole, word: string, between: string, doubled?: string, single?: string) => `${word}${between}${doubled !== undefined ? `"${SECRET_MASK}"` : single !== undefined ? `'${SECRET_MASK}'` : SECRET_MASK}`);
	}
	out = out.replace(SECRET_FOR, (whole, before: string, value: string) => (value.startsWith("[secret") ? whole : `${before}${SECRET_MASK}${/[.,;!?)]+$/.exec(value)?.[0] ?? ""}`));
	out = out.replace(IBAN_CANDIDATE, maskIban);
	out = out.replace(NAMED_ACCOUNT, (_whole, word: string, between: string) => `${word}${between}${SECRET_MASK}`);
	out = out.replace(NAMED_CODE, (_whole, word: string, between: string) => `${word}${between}${SECRET_MASK}`);
	out = out.replace(CARD_CANDIDATE, maskCard);
	out = out.replace(LONG_MIXED, (word) => (hasLetterAndDigit(word) ? SECRET_MASK : word));
	return out;
}

/** Whether a text holds anything maskSecrets would mask: a note with one is never written by a learn. */
export function holdsSecret(text: string): boolean {
	return maskSecrets(text) !== text;
}
