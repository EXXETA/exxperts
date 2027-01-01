// What holds for a mail whichever way it goes, by the person's mail server (mail-program.mjs) or through Microsoft
// (microsoft-mail.mjs): who and what may stand in one, and whether the words of a call are a message's own.
import { sameAddress } from "./mail-message.mjs";
import { PlainError } from "./mail-settings.mjs";
import { oneLine } from "./mail-text.mjs";
import { DISGUISE, readRecipient as readOnePerson } from "./recipient.mjs";

/** Senders and subjects of mail that no person wrote. */
export const NO_REPLY = /^(no[-_.]?reply|do[-_.]?not[-_.]?reply|donotrespond|noreply[-_.+].*|.*[-_.+]no[-_.]?reply|mailer[-_.]?daemon|postmaster|bounces?([-_.+].*)?|auto[-_.]?(reply|confirm|mail)|notifications?|notify|alerts?|newsletter|news|keine[-_.]?antwort|nicht[-_.]?antworten|ne[-_.]?pas[-_.]?repondre|no[-_.]?responder)@/i;
export const AUTOMATIC_SUBJECT = /^\s*(automatic reply|auto[- ]?reply|out of office|automatische antwort|abwesenheits\p{L}*|réponse automatique|respuesta automática|risposta automatica|undeliverable|undelivered mail|delivery status notification|unzustellbar|read:|gelesen:)/iu;

const readRecipient = (given) => readOnePerson(given, (why) => new PlainError(`"${oneLine(given, 120)}" can't be used as a recipient: ${why}`), sameAddress);

export function readMessage({ to, cc = [], bcc = [], subject, text }, { draft = false } = {}) {
	const lists = { to: to.map(readRecipient), cc: cc.map(readRecipient), bcc: bcc.map(readRecipient) };
	const everyone = [...lists.to, ...lists.cc, ...lists.bcc];
	if (!draft && !everyone.length) throw new PlainError("There is nobody to send this to.");
	if (everyone.length > 50) throw new PlainError("That is more than 50 recipients. A mail to so many people is better sent from a mailing service.");
	if (/[\r\n]/.test(subject) || DISGUISE.test(subject)) throw new PlainError("The subject has to be one line without hidden characters.");
	if (!draft && !subject.trim()) throw new PlainError("The mail has no subject.");
	// Half a character would go out as another one than the person was shown.
	if (!text.isWellFormed() || !subject.isWellFormed()) throw new PlainError("There is a broken character in the subject or the text. Write it again.");
	if (DISGUISE.test(text)) throw new PlainError("The text has hidden characters in it. Write it without them.");
	if (!draft && !text.trim()) throw new PlainError("The mail has no text.");
	return { ...lists, subject: subject.trim(), text: text.replace(/\r\n?/g, "\n") };
}

export const plain = (text) => oneLine(text, 1000).normalize("NFC").toLowerCase();

/** Whether the words the person saw are this message's own. */
export function wordsFit(message, { from, subject }) {
	const given = plain(subject);
	const real = plain(message.subject);
	const cut = /(…|\.\.\.)$/.test(given) && given.length > 25;
	if (given !== real && !(cut && real.startsWith(given.replace(/(…|\.\.\.)$/, "").trimEnd()))) return false;
	// Only who sent it: an address that answers should go to may be anybody's, and the person would read it as the sender.
	const senders = [message.from].filter(Boolean);
	const address = /[^\s<>"(),;]+@[^\s<>"(),;]+/.exec(from)?.[0];
	const name = plain(from.replace(/<[^>]*>/g, "").replace(address ?? "\u0000", "").replace(/^["'\s(]+|["'\s)]+$/g, ""));
	if (!address && !name) return false;
	return senders.some((sender) => (!address || sender.address?.toLowerCase() === address.toLowerCase()) && (!name || plain(sender.name) === name || (!sender.name && plain(sender.address) === name)));
}
