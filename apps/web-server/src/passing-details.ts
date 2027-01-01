// Details a page, a file or a tool showed on the way that are no use to anyone once they have run out: the name of an
// API key and the day it ends, a token, a preview link. The rule for the AI that takes the notes says to leave them out
// (memory-learn-prompt.ts), and one kept them all the same: three keys seen on a page, in a room about something else,
// two of them ended a day later. So a learn drops such a new note, unless the person spoke of keys or tokens
// themselves, or the room is for them.
//
// Only a note that tells nothing else is one: it opens with the thing, and its end is all that follows. "The caterer
// contract requires a TLS certificate and renews for three years" and "The hall gives the key back when the lease expires"
// tell of a contract and a hall, and were lost while the words were enough. A key, a code or a session by itself may be a
// door's, a shop's or a teacher's, and a certificate's end is a day to keep. In doubt the note stays.
//
// Pure.

const flags = "iu";
const word = (words: string) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${words})(?![\\p{L}\\p{N}])`, flags);

/** What only a program uses, or a page hands out for a while. */
const PASSING = [
	"(?:api|ssh|secret|signing|encryption)[ -]?keys?", "access[ -]keys?", "(?:access|api|auth\\p{L}*|bearer|refresh|session|deploy|bot|personal access)[ -]tokens?", "(?:client|webhook|signing)[ -]secrets?",
	"(?:api|ssh|zugriffs|geheim)[ -]?schlüssels?", "(?:api|zugriffs|zugangs|sitzungs)[ -]?tokens?",
	"(?:claves?|llaves?|tokens?|chiav[ei]|chaves?|clés?|jetons?) (?:de |d['’]|di |da )?(?:l['’]|la |do |del )?(?:api|acceso|acesso|accesso|accès|ssh)", "(?:api|ssh)[ -]?sleutels?", "toegangstokens?",
	"sandbox(?:es)?", "preview deployments?", "(?:invite|invitation|download|preview|share|reset|magic|sign-in|login) links?", "(?:one-time|verification|sign-in|login) codes?",
].join("|");
const ENDS = "(?:expir\\p{L}*|runs? out|ran out|(?:is |are |ist |sind )?(?:valid (?:until|till|for|through)|gültig bis|abgelaufen\\p{L}*)|läuft\\s(?:[^.;]|(?<=\\d)\\.)*\\sab(?!\\p{L})|läuft ab|laufen\\s(?:[^.;]|(?<=\\d)\\.)*\\sab(?!\\p{L})|caduc\\p{L}*|vence\\p{L}*|vencid\\p{L}*|válid\\p{L}* hasta|valables? jusqu\\p{L}*|scad\\p{L}+|valid\\p{L}* fino|válid\\p{L}* até|verloop\\p{L}*|verlop\\p{L}*|geldig tot)";
/** "The", "Der", "A temporary": at most two words before the thing, and before "token" alone, which may be a laundry's, no more than an article. After it at most its name, and after its end no more than a day. */
const NOTHING_ELSE = new RegExp(`^(?:[-*+]\\s+)?(?:(?:[\\p{L}'’]+\\s+){0,2}(?:${PASSING})|(?:(?:the|an?|der|das|die|le|el|il|lo|o|het|de|un|ein)\\s+)?tokens?)(?![\\p{L}\\p{N}])(?:\\s+(?:"[^"]{1,60}"|“[^”]{1,60}”|„[^“”]{1,60}[“”]|«[^»]{1,60}»|'[^']{1,60}'|[^\\s.;,:]{1,60}))?\\s+(?:(?:has|have|had|will|hat|a|ha|è|est|is|are|se) )?${ENDS}(?:\\s+[^\\s.;]+){0,5}\\.?$`, flags);
const MORE = word("and|or|but|when|if|unless|so|because|then|which|und|oder|aber|wenn|falls|sonst|weil|et|ou|mais|quand|si|sinon|y|o|pero|cuando|e|ma|se|quando|mas|en|of|maar|als");
/** Words with which the person, or the room's name, takes keys and tokens up. */
const ON_KEYS = word("(?:\\p{L}+[ -])?keys?|\\p{L}*tokens?|credentials?|certificates?|secrets?|apis?|expir\\p{L}*|\\p{L}*schlüssels?|\\p{L}*zertifikate?|\\p{L}*zugangsdaten|claves?|llaves?|credencial\\p{L}*|certificad\\p{L}*|clés?|jetons?|identifiants?|certificats?|chiav[ei]|credenzial\\p{L}*|certificat[oi]|chaves?|credencia\\p{L}*|\\p{L}*sleutels?");
/** The same for the other things that end. */
const ON_THE_REST = word("sessions?|sandbox(?:es)?|deploy\\p{L}*|builds?|previews?|links?|codes?|expir\\p{L}*|sitzung(?:en)?");
const KEYS = word("\\p{L}*keys?|\\p{L}*tokens?|\\p{L}*secrets?|\\p{L}*schlüssels?|claves?|llaves?|clés?|jetons?|chiav[ei]|chaves?|\\p{L}*sleutels?");

/** Whether a note tells of nothing but such a detail. */
export function isPassingDetail(text: string): boolean {
	const words = text.trim();
	return NOTHING_ELSE.test(words) && !MORE.test(words.replace(/"[^"]*"|“[^”]*”|„[^“”]*[“”]|«[^»]*»/gu, ""));
}
/** Whether these words of the person's, or a room's name, are about what the note tells. */
export const takesUp = (words: string, note: string): boolean => (KEYS.test(note) ? ON_KEYS : ON_THE_REST).test(words);
