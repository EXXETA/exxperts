// The mails that answer an invitation and that invite: their words, one place for the question's card and for the program that sends them, so
// that what the person read is what goes. Browser-safe.

const SUBJECTS = { yes: "Accepted", maybe: "Tentative", no: "Declined" };
const TEXTS = { yes: "Yes, I'll be there.", maybe: "I may be there. I can't say for sure yet.", no: "I can't be there." };

/** Subject and text; null for an answer there is none of. `message`: the person's own words, which take the place of ours. */
export function answerMail(answer, title, message) {
	if (!Object.hasOwn(SUBJECTS, answer)) return null;
	return { subject: `${SUBJECTS[answer]}: ${title}`, text: message?.trim() ? message : TEXTS[answer] };
}

/** A day, or a day and time, as a call that invites has to give it: nothing in it is left to be read one way here and another there. */
export const MAILED_DAY = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2})?$/;

/**
 * What stands below the person's words in a mail that invites, moves an event or calls it off: a guest whose mail program
 * shows no calendar reads it there. Without a word of any language, as the person may write in theirs.
 */
export function eventBelow({ title, starts, ends, place, zone }) {
	const [[day, time], [lastDay, lastTime]] = [String(starts ?? ""), String(ends ?? starts ?? "")].map((given) => given.split("T"));
	const from = time ? `${day}, ${time}` : day;
	const until = lastDay === day ? (time && lastTime !== time ? `–${lastTime}` : "") : ` – ${lastTime ? `${lastDay}, ${lastTime}` : lastDay}`;
	return [title, `${from}${until}${time ? ` (${String(zone ?? "").replaceAll("_", " ")})` : ""}`, place].filter(Boolean).join("\n");
}

/** Such a mail, whole. */
export const mailedInvitation = (args) => ({ subject: args.title, text: `${args.message}\n\n${eventBelow(args)}` });
