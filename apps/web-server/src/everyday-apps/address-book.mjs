// The person's address book at their mail service, by CardDAV with the same name and password. Read only: nothing here
// can change a contact. Notes and pictures are not asked for, and not kept where a server sends them anyway.
import { CalendarTrouble, child, DavAccount, hrefsIn, NAMESPACES, readAnswers, troubleFromStatus, XML_HEAD } from "./calendar-dav.mjs";
import { oneLine } from "./mail-text.mjs";

/**
 * Where a mail service has the address book that opens with the mail password, by its incoming mail server: the
 * password goes nowhere but to the company that has it already. Each address is the one the service or DAVx⁵ publishes.
 * Google's opens only by its own sign-in, and Infomaniak's with another name and password.
 */
const BOOKS = {
	"imap.fastmail.com": "https://carddav.fastmail.com",
	"imap.gmx.com": "https://carddav.gmx.com",
	"imap.gmx.net": "https://carddav.gmx.net",
	"imap.mail.me.com": "https://contacts.icloud.com",
	"imap.web.de": "https://carddav.web.de",
};
export const addressBookAt = (settings) => BOOKS[settings.imap.host] ?? settings.addressBook;

const KEEP_FOR = 5 * 60_000;
/** A refused password is not tried again soon: some services lock an account after a few. */
const REFUSED_FOR = 60 * 60_000;
const LOOK_MS = 20_000;
const MOST = 10_000;
const AT_ONCE = 100;

// ── One contact ─────────────────────────────────────────────────────────────

const WANTED = ["VERSION", "KIND", "X-ADDRESSBOOKSERVER-KIND", "UID", "FN", "N", "NICKNAME", "EMAIL", "TEL", "ADR", "ORG", "BDAY", "X-ABLABEL"];
const unescaped = (value) => value.replace(/\\(.)/gs, (_, one) => (one === "n" || one === "N" ? " " : one));
/** The parts of a value between its unescaped semicolons. */
const partsOf = (value) => `;${value}`.match(/;(?:\\.|[^;\\])*/gs).map((part) => oneLine(unescaped(part.slice(1)), 200));
const LABELS = { home: "home", work: "work", cell: "mobile", mobile: "mobile", iphone: "mobile" };

function labelOf(params, own) {
	const types = [...params.matchAll(/;(?:TYPE=)?("[^"]*"|[^;"]*)/gi)].flatMap(([, value]) => value.replaceAll('"', "").toLowerCase().split(","));
	// Apple writes its own labels as _$!<Home>!$_ on a line beside.
	const label = own ? oneLine(own.replace(/^_\$!<(.*)>!\$_$/, "$1"), 40).toLowerCase() : types.map((type) => LABELS[type]).find(Boolean);
	return [label, types.includes("fax") && !label?.includes("fax") && "fax"].filter(Boolean).join(" ");
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
function birthday(value) {
	const [, year, month, day] = /^(\d{4}|--)-?(\d\d)-?(\d\d)/.exec(value) ?? [];
	if (!MONTHS[month - 1]) return "";
	// Apple writes 1604 where the year isn't known.
	return `${Number(day)} ${MONTHS[month - 1]}${year === "--" || year === "1604" ? "" : ` ${year}`}`;
}

/** A vCard as { name, nickname, organisation, mails, phones, addresses, birthday }; null for a group, or one with nothing to go by. */
export function readContact(text) {
	const lines = [];
	for (const line of text.replace(/\r?\n[ \t]/g, "").split(/\r?\n/)) {
		if (line.length > 5000) continue;
		const [, group, name = "", params = "", value = ""] = /^(?:([\w-]+)\.)?([\w-]+)((?:;(?:[^":]|"[^"]*")*)?):(.*)$/.exec(line) ?? [];
		if (WANTED.includes(name.toUpperCase())) lines.push({ group, name: name.toUpperCase(), params, value });
	}
	const all = (name) => lines.filter((line) => line.name === name);
	const first = (name) => oneLine(unescaped(all(name)[0]?.value ?? ""), 200);
	if (/^group$/i.test(first("KIND") || first("X-ADDRESSBOOKSERVER-KIND"))) return null;
	const labelled = (name, read) => all(name).slice(0, 20).map(({ group, params, value }) => ({ value: read(value), label: labelOf(params, group && lines.find((line) => line.name === "X-ABLABEL" && line.group === group)?.value) })).filter((one) => one.value);
	const [family = "", given = "", middle = ""] = partsOf(all("N")[0]?.value ?? "");
	const organisation = partsOf(all("ORG")[0]?.value ?? "").filter(Boolean).join(", ");
	const contact = {
		name: first("FN") || [given, middle, family].filter(Boolean).join(" ") || organisation,
		nickname: first("NICKNAME"),
		organisation,
		mails: labelled("EMAIL", (value) => /^[^\s@<>"]+@[^\s@<>"]+$/.exec(oneLine(unescaped(value).replace(/^mailto:/i, ""), 300))?.[0] ?? ""),
		phones: labelled("TEL", (value) => oneLine(unescaped(value).replace(/^tel:/i, ""), 60)),
		addresses: labelled("ADR", (value) => partsOf(value).filter(Boolean).join(", ")),
		birthday: birthday(first("BDAY")),
	};
	return contact.name || contact.mails.length ? contact : null;
}

// ── The server ──────────────────────────────────────────────────────────────

const escapeXml = (text) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const SOME = `<a:address-data>${WANTED.map((name) => `<a:prop name="${name}"/>`).join("")}</a:address-data>`;
const WHOLE = "<a:address-data/>";

class AddressBookAccount extends DavAccount {
	/** Contacts by address and version, so a second look reads only what changed, or goes on where time ran out. */
	#read = new Map();
	#asks = SOME;

	/** Stricter than for calendars, whose server the person typed: whatever the server names, the password stays with its owner. */
	trustNamed(url) {
		if (!this.trusted(url)) throw new CalendarTrouble("not-allowed", "The address book is on another company's server, so the password was not sent there.");
		return url;
	}

	async #books(signal) {
		const homes = new Map();
		let trouble;
		const wellKnown = new URL("/.well-known/carddav", this.server);
		for (const start of [wellKnown, this.server]) {
			try {
				const { answers, url } = await this.find(start, 0, ["d:current-user-principal", "a:addressbook-home-set"], signal, start === wellKnown);
				const note = (props, at) => { for (const home of hrefsIn(props, "a:addressbook-home-set", at)) homes.set(this.trustNamed(home).href, home); };
				for (const { props } of answers) {
					note(props, url);
					for (const principal of hrefsIn(props, "d:current-user-principal", url)) {
						const own = await this.find(this.trustNamed(principal), 0, ["a:addressbook-home-set"], signal);
						for (const one of own.answers) note(one.props, own.url);
					}
				}
			} catch (error) {
				if (!(error instanceof CalendarTrouble) || !["not-a-calendar", "other"].includes(error.why)) throw error;
				trouble ??= error;
			}
			if (homes.size) break;
		}
		if (!homes.size) throw trouble ?? new CalendarTrouble("other", "The server names no address book.");
		const books = new Map();
		for (const home of homes.values()) for (const { href, props } of (await this.find(home, 1, ["d:resourcetype"], signal)).answers) if (child(props, "d:resourcetype", "a:addressbook")) books.set(this.trustNamed(href).href, href);
		return [...books.values()];
	}

	async #cards(book, hrefs, signal) {
		const ask = () => this.request(book, { method: "REPORT", signal, headers: { Depth: "0", "Content-Type": "application/xml; charset=utf-8" }, body: `${XML_HEAD}<a:addressbook-multiget ${NAMESPACES}><d:prop><d:getetag/>${this.#asks}</d:prop>${hrefs.map((href) => `<d:href>${escapeXml(href.pathname)}</d:href>`).join("")}</a:addressbook-multiget>` });
		let answer = await ask();
		if (answer.status !== 207 && answer.status !== 401 && this.#asks === SOME) {
			// Not every server can leave parts of a contact out.
			this.#asks = WHOLE;
			answer = await ask();
		}
		if (answer.status !== 207) throw troubleFromStatus(answer, "server");
		return readAnswers(answer);
	}

	/** Every contact, and whether that is all of them. */
	async read(signal) {
		const now = new Map();
		const wanted = [];
		let whole = true;
		for (const book of await this.#books(signal)) {
			const files = (await this.find(book, 1, ["d:getetag", "d:resourcetype"], signal)).answers.filter(({ href, props }) => href.host === book.host && href.pathname !== book.pathname && !child(props, "d:resourcetype", "d:collection"));
			const missing = [];
			for (const { href, props } of files) {
				const key = `${href.href}\n${child(props, "d:getetag")?.text ?? ""}`;
				if (this.#read.has(key)) now.set(key, this.#read.get(key));
				else if (now.size + wanted.length * AT_ONCE + missing.length < MOST) missing.push({ href, key });
				else whole = false;
			}
			for (let at = 0; at < missing.length; at += AT_ONCE) wanted.push({ book, files: missing.slice(at, at + AT_ONCE) });
		}
		this.#read = now;
		const next = async () => {
			for (let part = wanted.shift(); part; part = wanted.shift()) {
				const keys = new Map(part.files.map(({ href, key }) => [href.pathname, key]));
				for (const { href, props } of await this.#cards(part.book, part.files.map(({ href }) => href), signal)) {
					const text = child(props, "a:address-data")?.text;
					if (keys.has(href.pathname) && text) now.set(keys.get(href.pathname), readContact(text));
				}
			}
		};
		try {
			await Promise.all([next(), next(), next()]);
		} catch (error) {
			if (now.size === 0 || !signal.aborted) throw error;
			whole = false;
		}
		return { contacts: [...now.values()].filter(Boolean), whole };
	}
}

/**
 * The address book of one mail account. `look` never fails, as people are found in the mails too: it answers
 * { contacts, whole }, or { trouble } with the reason in the kinds of mail-settings.mjs, or null where there is none to open.
 */
export class AddressBook {
	#account;
	#kept;
	#refused = 0;
	constructor(settings) {
		const server = addressBookAt(settings);
		if (server) this.#account = new AddressBookAccount({ server, user: settings.user, password: settings.password });
	}

	async look(signal) {
		if (!this.#account) return null;
		if (this.#kept && Date.now() - this.#kept.at < KEEP_FOR) return this.#kept.found;
		if (Date.now() - this.#refused < REFUSED_FOR) return { trouble: "password" };
		const until = AbortSignal.timeout(LOOK_MS);
		try {
			const found = await this.#account.read(signal ? AbortSignal.any([signal, until]) : until);
			if (found.whole) this.#kept = { at: Date.now(), found };
			return found;
		} catch (error) {
			const why = error instanceof CalendarTrouble ? error.why : "other";
			if (why === "password") this.#refused = Date.now();
			return { trouble: why };
		}
	}
}
