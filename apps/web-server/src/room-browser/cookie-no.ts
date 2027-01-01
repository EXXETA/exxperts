/**
 * What a notice about cookies calls its plain no, by the whole name of the
 * button: "Reject all", "Nur notwendige Cookies". A name with anything more in
 * it ("Reject and subscribe", "Decline or manage") is none, and neither is the
 * heading of a kind of cookies ("Necessary cookies"). page-scripts.ts looks for
 * such a button in the page and says where it may stand.
 */
const NO = [
	// English
	String.raw`(?:reject|decline|refuse|deny)(?: all| them all)?(?: (?:optional|additional|other|unnecessary|non essential|nonessential))?(?: cookies)?`,
	String.raw`(?:(?:use|allow|accept) )?(?:only|just) (?:the )?(?:strictly )?(?:necessary|essential|required)(?: cookies)?`,
	String.raw`(?:(?:use|allow|accept) )?(?:strictly )?(?:necessary|essential|required)(?: cookies)? only`,
	String.raw`(?:i )?(?:do not|don't) (?:accept|consent|agree)`,
	String.raw`(?:i )?disagree|continue without (?:accepting|agreeing|consent)`,
	// German
	String.raw`(?:(?:alle|alles|optionale|alle optionalen|cookies|alle cookies|optionale cookies) )?(?:ablehnen|verweigern)`,
	String.raw`nur (?:die )?(?:(?:technisch|unbedingt) )?(?:notwendige|notwendigen|erforderliche|erforderlichen|essenzielle|essentielle)(?: cookies)?(?: (?:akzeptieren|zulassen|erlauben|verwenden))?`,
	String.raw`nicht (?:zustimmen|einwilligen|akzeptieren)|(?:weiter |fortfahren )?ohne (?:zustimmung|einwilligung)(?: fortfahren)?`,
	// French
	String.raw`tout refuser|je refuse|(?:tout )?refuser(?: tout| tous)?(?: les)?(?: cookies)?|continuer sans accepter`,
	String.raw`uniquement les (?:cookies )?(?:nécessaires|essentiels)`,
	// Spanish
	String.raw`rechazar(?: todo| todas| todos)?(?: las| los)?(?: cookies)?(?: opcionales)?|no aceptar|continuar sin aceptar`,
	String.raw`(?:aceptar )?solo (?:las )?(?:cookies )?(?:necesarias|esenciales)`,
	// Italian
	String.raw`rifiuta(?: tutto| tutti)?(?: i)?(?: cookie)?|non accettare|continua senza accettare|(?:accetta |usa )?solo (?:i )?(?:cookie )?(?:necessari|tecnici)`,
	// Dutch
	String.raw`(?:(?:alles|alle|cookies|alle cookies) )?(?:weigeren|afwijzen)|alleen (?:de )?(?:noodzakelijke|functionele)(?: cookies)?|liever niet`,
	// Portuguese
	String.raw`(?:rejeitar|recusar)(?: tudo| todos| todas)?(?: os)?(?: cookies)?|continuar sem aceitar`,
	// Swedish, Danish, Norwegian
	String.raw`(?:avvisa|neka|afvis|avvis)(?: alla| alle)?(?: cookies| kakor)?|(?:endast|bara|kun) (?:nödvändiga|nødvendige)(?: cookies| kakor)?`,
	// Polish
	String.raw`odrzuć(?: wszystkie| wszystko)?(?: cookies)?`,
];
/** Tried on a name in small letters with single spaces between its words. */
export const PLAIN_NO = `^(?:${NO.join("|")})$`;
/** A longer name beside a plain no may only explain it: it refuses, and nothing in it costs or signs up. Both are tried like PLAIN_NO. */
export const REFUSES = "reject|declin|refus|deny|ablehn|verweiger|rechaz|rifiut|weiger|afwij|rejeit|recus|avvis|neka|afvis|odrzu";
export const COSTS = "subscri|abonn|suscri|abbona|assin|prenumer|subskry|\\babo\\b|\\bpay|bezahl|zahl|paga|\\bpur\\b|sign|log ?in|regist|anmeld|inscri|member|\\d";
/** What a notice speaks of besides cookies. A bakery's list of orders names cookies too, with a "Decline" beside each. */
export const NOTICE_WORDS = "privacy|consent|personali[sz]|advert|analytics|tracking|partners|datenschutz|einwilligung|werbung|zustimmung|statisti|confidentialité|consentement|publicité|privacidad|consentimiento|publicidad|consenso|pubblicità|toestemming|advertenties|privacidade|consentimento|publicidade|integritet|samtycke|samtykke|prywatno|zgod";
