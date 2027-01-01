// "Write to Mia": who that is, from the address book where the mail service opens it, and from the people the person had
// mail with. Whom they wrote to counts as known; somebody who only wrote to them is named apart, because anybody can
// put any name on a mail.
import { AddressBook } from "./address-book.mjs";
import { describe, HEAD_QUERY, OwnAddresses, sameAddress } from "./mail-message.mjs";
import { holds, spellings } from "./mail-new.mjs";
import { all } from "./mail-reading.mjs";
import { PlainError } from "./mail-settings.mjs";
import { count, oneLine, sayDay, sayPerson, wrapForeign } from "./mail-text.mjs";

const MOST_MAILS = 200;
const MOST_PEOPLE = 10;

const fits = (asked, text) => spellings(text).some((words, way) => holds(asked[way], words));

/** For each word its longest stretch that is the same in all its spellings; without those so short that they find half the mailbox. */
const stretchesOf = (words) => words.map((word) => word.split(/[^\x20-\x7e]+|[aou]e|ss/i).reduce((a, b) => (b.length > a.length ? b : a), "")).filter((stretch) => stretch.length > 2);

/** The newest mails in a folder whose `fields` hold these words. */
async function mailsWith(session, folder, fields, words) {
	const mailbox = await session.open(folder.path);
	if (!mailbox.exists) return [];
	const since = session.reach ? { since: new Date(session.reach - 86_400_000) } : {};
	const newest = new Set();
	let answered = false;
	for (const asked of new Map([words, stretchesOf(words)].filter((list) => list.length).map((list) => [list.join(" "), list])).values()) {
		// Undefined where a server can't search for letters such as ü; the other spelling may have none.
		const found = await session.search({ ...since, or: [all(asked.map((word) => ({ or: fields.map((field) => ({ [field]: word })) })))] });
		if (!found) continue;
		answered = true;
		for (const uid of found.sort((a, b) => b - a).slice(0, MOST_MAILS)) newest.add(uid);
	}
	if (!answered) throw new PlainError("The mail server refused the search.");
	return (newest.size ? await session.fetch([...newest], HEAD_QUERY) : []).map((one) => describe(one, mailbox)).filter((message) => message.when.getTime() >= session.reach);
}

/** The people of the mails who fit, by address: how often and when last the person wrote to them, and they to the person. */
async function peopleInMails(session, asked, typed) {
	const own = new OwnAddresses(session.settings);
	const people = new Map();
	let trouble = false;
	const note = (person, message, way) => {
		const key = sameAddress(person?.address);
		if (!key || own.has(person.address) || !fits(asked, `${person.name ?? ""} ${person.address}`)) return;
		const one = people.get(key) ?? { address: person.address, name: "", to: 0, from: 0 };
		people.set(key, one);
		one[way] += 1;
		// The fullest name; what the person wrote is looked at first, and counts before what others call themselves.
		if (way === "to" || !one.to) one.name = [one.name, person.name ?? ""].reduce((a, b) => (b.length > a.length ? b : a));
		one.name ||= person.name ?? "";
		one.last ??= {};
		if (!(one.last[way] > message.when)) one.last[way] = message.when;
	};
	const look = async (folder, fields, each) => {
		if (!folder) return;
		try {
			const mails = await mailsWith(session, folder, fields, typed);
			for (const message of mails.sort((a, b) => b.when - a.when)) each(message);
		} catch (error) {
			if (!(error instanceof PlainError)) throw error;
			trouble = true;
		}
	};
	await look(await session.folderFor("sent"), ["to", "cc"], (message) => { for (const person of [...message.to, ...message.cc]) note(person, message, "to"); });
	const everything = await session.folderFor("all");
	for (const folder of everything ? [everything] : [{ path: "INBOX" }, await session.folderFor("archive")]) await look(folder, ["from"], (message) => note(message.from, message, "from"));
	return { people, trouble };
}

const times = (number) => (number === 1 ? "once" : number === 2 ? "twice" : `${number.toLocaleString("en-US")} times`);
const history = (one) => (one?.to ? `the person wrote to it ${times(one.to)}, last on ${sayDay(one.last.to)}` : one?.from ? `wrote to the person, last on ${sayDay(one.last.from)}` : "");
const labelled = ({ value, label }) => `${value}${label ? ` (${label})` : ""}`;

function sayContact(contact, people) {
	return [
		`${contact.name || contact.mails[0].value}, in the address book`,
		...(contact.nickname ? [`nickname: ${contact.nickname}`] : []),
		...contact.mails.map((mail) => ["mail: " + labelled(mail), history(people.get(sameAddress(mail.value)))].filter(Boolean).join("; ")),
		...(contact.mails.length ? [] : ["no mail address"]),
		...(contact.phones.length ? [`phone: ${contact.phones.map(labelled).join(", ")}`] : []),
		...contact.addresses.map((address) => `address: ${labelled(address)}`),
		...(contact.organisation && contact.organisation !== contact.name ? [`organisation: ${contact.organisation}`] : []),
		...(contact.birthday ? [`birthday: ${contact.birthday}`] : []),
	];
}

const listed = (entries) => wrapForeign(entries.slice(0, MOST_PEOPLE).map((lines, at) => lines.map((line, nth) => (nth ? `   ${line}` : `${at + 1}. ${line}`)).join("\n")).join("\n"));

const NO_BOOK = "This mail service doesn't open its address book to exxperts, so only people from the mails were looked at.";
const bookTrouble = (why) => (why === "password" || why === "not-allowed" ? "The mail service didn't open the address book with this password, so only people from the mails were looked at. An app password that also covers contacts may open it." : "The address book didn't answer, so only people from the mails were looked at.");

const books = new WeakMap();

export async function findPerson(session, { name }) {
	const asked = spellings(name);
	if (!asked[0].length) throw new PlainError("Give a name, or a part of one.");
	const typed = [...new Set(name.toLowerCase().match(/[\p{L}\p{N}\p{M}]+/gu))].slice(0, 6);
	if (!books.has(session.mail)) books.set(session.mail, new AddressBook(session.settings));
	const [book, { people, trouble }] = await Promise.all([books.get(session.mail).look(session.signal), peopleInMails(session, asked, typed)]);

	// One who fits by the name on their mails is that contact, whatever the address book calls them.
	const contacts = (book?.contacts ?? []).filter((contact) => fits(asked, [contact.name, contact.nickname, contact.organisation, ...contact.mails.map((mail) => mail.value)].join(" ")) || contact.mails.some((mail) => people.has(sameAddress(mail.value))));
	const lastTo = (contact) => Math.max(0, ...contact.mails.map((mail) => people.get(sameAddress(mail.value))?.last.to?.getTime() ?? 0));
	const byName = (contact) => Number(fits(asked, `${contact.name} ${contact.nickname}`));
	contacts.sort((a, b) => byName(b) - byName(a) || lastTo(b) - lastTo(a) || a.name.localeCompare(b.name));
	const inBook = new Set(contacts.flatMap((contact) => contact.mails.map((mail) => sameAddress(mail.value))));
	const others = [...people].filter(([key]) => !inBook.has(key)).map(([, one]) => one);
	const written = others.filter((one) => one.to).sort((a, b) => b.last.to - a.last.to);
	const strangers = others.filter((one) => !one.to).sort((a, b) => b.last.from - a.last.from);

	const known = [...contacts.map((contact) => sayContact(contact, people)), ...written.map((one) => [`${sayPerson(one)}, not in the address book`, history(one)])];
	const quoted = `"${oneLine(name, 80)}"`;
	const lines = [];
	if (known.length) lines.push(`${count(known.length, "person", "people")} the person knows ${known.length === 1 ? "fits" : "fit"} ${quoted}${known.length > MOST_PEOPLE ? `. These are ${MOST_PEOPLE} of them; more of the name finds fewer` : ""}.`, listed(known));
	else if (strangers.length) lines.push(`Nobody the person knows fits ${quoted}.`);
	else lines.push(`Nobody fits ${quoted}${book?.contacts ? " in the address book or the mails" : " in the mails"}. Ask the person for the address, and don't guess one.`);
	if (strangers.length) lines.push(`${known.length ? "Also under this name, but" : "Under this name, but"} the person never wrote to them${book?.contacts ? " and has them in no address book" : ""}. Anybody can put any name on a mail, so before you use one of these, show the person the address and ask whether it is right.`, listed(strangers.map((one) => [sayPerson(one), history(one)])));
	const notes = [];
	if (contacts.reduce((sum, contact) => sum + contact.mails.length, 0) + written.length > 1) notes.push("More than one address fits. If the person's words don't say which, ask them.");
	if (book === null) notes.push(NO_BOOK);
	else if (book.trouble) notes.push(bookTrouble(book.trouble));
	else if (!book.whole) notes.push("The address book is long and wasn't read to its end, so somebody may be missing. Asking again reads on.");
	if (trouble) notes.push("Some of the mails couldn't be searched.");
	if (session.reach) notes.push(`Mail older than ${count(session.settings.reachDays, "day")} wasn't looked at.`);
	if (notes.length) lines.push(notes.join("\n"));
	return lines.join("\n\n");
}
