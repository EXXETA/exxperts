import { onlyYes, saysNo } from "./voice/spoken-lines";

/** "send it", "schick sie ab": a yes to a question about a mail or an event, and about anything else words for the room. */
const SEND_IT = /(?<!\p{L})(?:send (?:it|them|that|this|both)(?: off)?|(?:send|schick|schicke) (?:es|das|sie|die|ihn)(?: ab)?|schicke? ab|ab(?:senden|schicken)|envoie[- ](?:le|la|les)|env[ií]a(?:lo|la|los|las)|m[aá]nda(?:lo|la|los|las)|invia(?:lo|la|li|le))(?!\p{L})|👍\p{Emoji_Modifier}?/giu;

/** "send" alone says it too, with nothing beside it but a please or an ok: "send me this" is for the room. */
const BARE_SEND = /^(?:(?:yes|ok|okay|fine|good|great|perfect|please|now|then|and|just|ja|gut|bitte|jetzt|dann|oui|si|vale|bene|va) )*(?:send|senden|schicken|envoie|envia|manda|invia)(?: (?:now|please|then|off|jetzt|bitte|maintenant|ahora|ora|adesso|thanks|danke))*$/;
/** Words that ask to be sent something are for the room. */
const TO_ME = /(?:^| )(?:send|schicke?|envoie|envia|manda|invia)(?: (?:it|them|that|this|both|all|es|das|sie|die))?(?: (?:to|an|a))? (?:me|us|mir|uns|mich|moi|nous|mi)(?= |$)/;

/** Said beside the box when a yes is written while a question is open: only a press on the card counts, and a message would be a no to it. */
export const YES_IS_ON_THE_CARD = "A written yes doesn't count. Press the button on the card above.";

/** For more than a bare yes, "ok, looks good, send it to Tom": what the person has to know is that it hasn't gone. */
export const NOTHING_WENT = "Nothing has gone out yet. Press the button on the card above, or Not now to write to the room first.";

/** The words may be for the room all the same: praise with more behind it, or a mail of a scheduled task over the box while the room asked something too. Sent again, the same words go to it. */
export const NOTHING_WENT_ROOM = "Nothing has gone out yet. Press the button on the card above. If you meant the room, send this again.";

const PLEASED = new RegExp(`(?:^| )(?:${[
	"send (?:it|them|that|this|the (?:mail|email|message|invitation|invite)s?)", "off (?:it|they) goe?s?", "off you go", "(?:looks?|sounds?|is|s|it s|that s|all) (?:good|great|perfect|fine|right|lovely)", "go ahead", "good to go", "ready to go", "perfect", "please send", "(?:put|add|enter) (?:it|them|that|this)(?: in(?: there)?| there)?", // not shown
	"passt(?: so)?", "sieht gut aus", "(?:kann|darf) (?:so )?(?:raus|weg)", "raus damit", "abschicken", "absenden", "schicke? (?:es|das|sie|die|ihn)", "so (?:ist es )?gut", "perfekt", // not shown
	"c est bon", "envoie", "parfait", "va bene", "perfetto", "envia(?:lo|la|los|las)?", "manda(?:lo|la|los|las)", "perfecto", "esta bien", "invia(?:lo|la|li|le)?", "ajoute(?:z)? (?:le|la|les)", "anade(?:lo|la|los|las)", "aggiungi(?:lo|la|li|le)", "(?:trag|trage) (?:es|das|ihn|sie) (?:so )?ein", "eintragen", // not shown
].join("|")})(?= |$)`);
/** The yes itself said as a doing, at the end of the words: "you can put it in like that". What comes after it would be a wish. */
const DO_IT = /(?:^| )(?:you can )?(?:just )?(?:put|add|enter) (?:it|them|that|this)(?: in(?: there)?| there)?(?: like (?:that|this)| as it is)?(?: then)?(?: please| thanks| thank you)?$/;
/** A wish, a no or a question in it: the room has to read that, so it goes to the room as any message does. */
const WISHES = new RegExp(`(?:^| )(?:${[
	"but", "instead", "change[ds]?", "without", "with", "before", "first", "after", "until", "unless", "if", "when", "once", "then", "don t", "dont", "do not", "not", "never", "no", "later", "wait", "hold", "stop", "shorter", "longer", "add", "remove", "replace", "rather", "also", "too", "except", "only", "just", "make", "put", "say", "write", "tell", "tomorrow", "tonight", "monday", "cc", "copy", "attach", // not shown
	"aber", "statt", "stattdessen", "ohne", "mit", "erst", "zuerst", "vorher", "wenn", "nicht", "nie", "nein", "kein\\w*", "spater", "warte", "kurzer", "langer", "auch", "noch", "dann", "nur", "morgen", "ander\\w*", // not shown
	"mais", "sans", "avec", "d abord", "avant", "pas", "non", "aussi", "demain", "plus", "pero", "sin", "con", "antes", "primero", "tambien", "manana", "mas", // not shown
].join("|")})(?= |$)`);
const plain = (text: string): string => text.toLowerCase().normalize("NFD").replace(/[\p{M}]/gu, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Whether the person seems to think their words send the open mail or event. It only keeps the card; no words ever press its button. */
export const thinksItGoes = (text: string): boolean => text.length <= 120 && !text.includes("?") && !text.trim().includes("\n") && PLEASED.test(plain(text)) && !TO_ME.test(plain(text)) && !WISHES.test(plain(text).replace(DO_IT, "")) && saysNo(text) === null;

const PRAISE = new RegExp(PLEASED, "g");
const TO_WHOM = /(?<=(?:^| )(?:send|schicke?|envoie|envia|manda|invia)\p{L}* (?:\p{L}+ ){0,2})(?:to|an|a) \p{L}+(?: (?:and|und|et|y|e) \p{L}+| \p{L}+)?(?= |$)/gu;
const BESIDE = new Set("yes yeah ok okay so thanks thank you and that the it to me ja danke und das die an oui merci et si gracias y a grazie e please now right away today asap off bitte gleich jetzt sofort heute raus ab tout de suite s il te vous plait maintenant por favor ahora ya mismo per favore subito ora".split(" "));
/** "Perfect, sign it as Robin", "Parfait, traduis-le en anglais": what stands beside the praise may be a wish no list of words knows. */
export const mayBeAWish = (text: string): boolean => plain(text).replace(TO_WHOM, "").replace(DO_IT, "").replace(PRAISE, " ").split(" ").filter((word) => word && !BESIDE.has(word)).length > 1;

const SENDS = /(?:^| )(?:send|(?:ab)?(?:senden|schicken)|raus damit|invia(?:lo|la|li|le)?|schicke?|envoie|enviar?|envia(?:lo|la|los|las)|manda(?:lo|la|los|las)?|goes? out|off (?:it|they) goe?s?|off you go)(?= |$)/;
/** The same under a card that isn't about what the room said last: only words that name the sending count. */
export const thinksItSends = (text: string): boolean => (thinksItGoes(text) || typedYes(text, true)) && SENDS.test(plain(text));

/** Whether the words are a yes to the open question and nothing else. `sends`: the question is about a mail or an event. */
export const typedYes = (text: string, sends: boolean): boolean => text.length <= 80 && saysNo(text) === null && (sends ? !TO_ME.test(plain(text)) && (BARE_SEND.test(plain(text)) || onlyYes(text.replace(SEND_IT, "do it"))) : onlyYes(text));
