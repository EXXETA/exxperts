// What came since the last look, for "tell me when the school writes": which new mails in the inbox a room waits for.
//
//   node mail-program.mjs --new      reads what to look for as one line of JSON, and prints one line back
//
// Asked:    { waits: [{ id, from: [words or addresses], subject, after: { validity, uid } | null, since?: ms }] }
// Answered: { ok: true, inbox: { validity, uid }, upTo?: uid, began?: { [wait's id]: uid }, found: { [wait's id]: [{ id, mark }] } }
//
// `since`: for one that never looked, as the mail server was away: what came from then on is news.
//
// `upTo`: more came than one look reads, and this one read up to there. The next one goes on after it.
//
// `began`: where one with a `since` starts. What lies before is no news to it, also where `upTo` does, for a wait further behind.
//
// No word of a mail goes back, only its number in the inbox: what a stranger wrote must never reach the room as its task.
import { createHash } from "node:crypto";
import { describe, HEAD_QUERY, OwnAddresses, sameAddress } from "./mail-message.mjs";

/** How many one look reads, the oldest first. */
const MOST = 200;
const DAY = 86_400_000;
/** What a mail server's clock may be off by. */
const CLOCKS_OFF = 10 * 60_000;

const small = (text) => String(text ?? "").toLowerCase().normalize("NFC").replaceAll("ß", "ss").replaceAll("ł", "l");
const plain = (text) => text.normalize("NFKD").replace(/\p{M}/gu, "").match(/[\p{L}\p{N}]+/gu) ?? [];
/** The words of a text both ways they are written: Müller is Muller and Mueller too. */
export const spellings = (text) => [plain(small(text).replaceAll("ø", "o")), plain(small(text).replace(/[äæ]/g, "ae").replace(/[öø]/g, "oe").replaceAll("ü", "ue"))];
/** Said beside a name, and in no address: "Frau Müller", "the school". */
const TITLES = new Set("mr mrs ms miss dr prof m mme mlle monsieur madame sr sra srta senor senora sig signor signora".split(" "));
/** These are names too: at the end nothing follows that they could belong to, as in "Thanh Le" or "Anna Herr". */
const BEFORE_NAMES = new Set("the der die das herr herrn frau le la les el los las il lo".split(" "));
const withoutTitles = (words) => {
	const left = words.filter((word, at) => !TITLES.has(word) && !(BEFORE_NAMES.has(word) && at < words.length - 1));
	return left.length > 0 ? left : words;
};

/** Every word asked for begins one of these; a long one may also stand inside, as "school" in lindenschool.org. */
export const holds = (asked, words) => asked.length > 0 && asked.every((word) => words.some((one) => one.startsWith(word) || (word.length >= 5 && one.includes(word))));

/** From this address, from anybody at this domain, or from somebody with these words in the name or address. */
export function isFrom(asked, person) {
	const said = String(asked).trim();
	// "Linden School (office@linden.example)" names its address too, and that is the surer one.
	const wanted = /(?:^|[\s<(:])([^\s@<>():]+@[^\s@<>()]+)/.exec(said)?.[1] ?? said;
	const address = String(person?.address ?? "").toLowerCase();
	const [, local = "", domain = ""] = /^([^\s@]*)@([^\s@]+)$/.exec(wanted.toLowerCase()) ?? [];
	if (domain && local) return sameAddress(wanted) === sameAddress(address);
	if (domain) return address.endsWith(`@${domain}`) || address.endsWith(`.${domain}`);
	const name = String(person?.name ?? "").trim(), theirs = spellings(`${name} ${address}`);
	return spellings(wanted).some((asked, way) => {
		const named = withoutTitles(asked);
		// A short name is a whole word: Tom isn't in "Tomorrow News". A bare address may write names as one, but "Le" begins too many.
		return holds(named, theirs[way]) && named.every((word) => word.length > (name ? 4 : 2) || theirs[way].includes(word));
	});
}

export const waitsFor = (wait, message) => (wait.from.length === 0 || wait.from.some((one) => isFrom(one, message.from))) && (!wait.subject || spellings(wait.subject).some((words, way) => holds(words, spellings(message.subject)[way])));

/** The same mail keeps its mark when it is moved away and back, which gives it a new number. */
const markOf = (message) => createHash("sha256").update(message.messageId || message.id).digest("hex").slice(0, 16);

/** The mails from this number on, the oldest first. */
async function numbersFrom(session, first, last) {
	// "5:*" names the last mail even where it is older than 5.
	const uids = await session.search({ uid: `${first}:*` });
	// Taken for an empty answer, a refused one would pass over what came.
	if (!uids) throw new Error("the mail server refused to search the inbox");
	return uids.filter((uid) => uid >= first && uid <= last).sort((a, b) => a - b);
}

/** The number the inbox stood at at a moment, for waits that couldn't look then. */
async function lateStart(session, waits, now) {
	const moments = waits.flatMap((wait) => (wait.after || !wait.since ? [] : [wait.since]));
	if (moments.length === 0) return () => now.uid;
	// The server searches by its own days, so a day earlier than it may be there.
	// One that can't search by day is asked when each of its newest came.
	const uids = (await session.search({ since: new Date(Math.min(...moments) - DAY) })) ?? (await numbersFrom(session, 1, now.uid)).slice(-MOST);
	const came = uids.length ? (await session.fetch(uids, { internalDate: true })).map(({ uid, internalDate }) => ({ uid, at: new Date(internalDate).getTime() })) : [];
	// A mail brought in with a day still to come says nothing about when the ones after it came.
	const latest = Date.now() + CLOCKS_OFF;
	return (since) => came.reduce((first, { uid, at }) => (at >= since && at <= latest && uid <= first ? uid - 1 : first), now.uid);
}

export async function newMails(session, waits) {
	const inbox = await session.open("INBOX");
	const now = { validity: String(inbox.uidValidity), uid: Number(inbox.uidNext) - 1 };
	// A wait that never looked, or an inbox numbered anew, starts from here: old mail is no news.
	const late = await lateStart(session, waits, now);
	const began = Object.fromEntries(waits.flatMap((wait) => (wait.after || !wait.since ? [] : [[wait.id, late(wait.since)]])));
	const begun = waits.map((wait) => (Object.hasOwn(began, wait.id) ? { ...wait, after: { validity: now.validity, uid: began[wait.id] } } : wait))
		.filter((wait) => wait.after?.validity === now.validity && wait.after.uid < now.uid);
	const found = {};
	let upTo;
	if (begun.length > 0) {
		const first = Math.min(...begun.map((wait) => wait.after.uid)) + 1;
		const all = await numbersFrom(session, first, now.uid);
		const uids = all.slice(0, MOST);
		if (all.length > MOST) upTo = uids.at(-1);
		const own = new OwnAddresses(session.settings);
		for (const fetched of uids.length ? await session.fetch(uids, HEAD_QUERY) : []) {
			const message = describe(fetched, inbox), came = new Date(fetched.internalDate).getTime();
			// Their own copy to themselves is no news either, and what is too old for rooms to read can't be read then.
			if (own.has(message.from?.address) || (session.reach && message.when.getTime() < session.reach)) continue;
			for (const wait of begun) {
				// Old mail brought in from elsewhere gets a new number and keeps its day.
				if (Object.hasOwn(began, wait.id) && came < wait.since - CLOCKS_OFF) continue;
				if (message.uid > wait.after.uid && waitsFor(wait, message)) (found[wait.id] ??= []).push({ id: message.id, mark: markOf(message) });
			}
		}
	}
	return { inbox: now, ...(upTo === undefined ? {} : { upTo, began }), found };
}
