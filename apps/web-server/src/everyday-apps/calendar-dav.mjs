// Where the calendar comes from: a CalDAV account, or a private link to a
// calendar file. Both give the same thing: entries { calendar, href, etag, read }.
import { createHash } from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { SaxesParser } from "saxes";
import { DAY, Refusal, stamp } from "./calendar-time.mjs";
import { readCalendar } from "./calendar-events.mjs";
import { endOfRehearsal } from "./rehearsal.mjs";

/** Why the calendar can't be reached, in the words --check answers with. `detail` never holds a secret: see scrub(). */
export class CalendarTrouble extends Error {
	constructor(why, detail, status) {
		super(detail);
		this.why = why;
		this.detail = detail;
		this.status = status;
	}
}

const LINK_LIMIT = 20 * 1024 * 1024;
const ACCOUNT_LIMIT = 60 * 1024 * 1024;
const KEEP_FOR = 5 * 60_000;

// ── Addresses ───────────────────────────────────────────────────────────────

const bareHost = (host) => host.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
export const isThisComputer = (host) => ["localhost", "127.0.0.1", "::1"].includes(bareHost(host));

/** An address of a home or office network, or of this computer. */
function isPrivateAddress(address) {
	const ip = bareHost(address).replace(/^::ffff:(?=\d+\.)/, "");
	if (isIP(ip) === 4) {
		const [a, b, c] = ip.split(".").map(Number);
		return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b < 128) || (a === 198 && (b === 18 || b === 19)) || (a === 192 && b === 0 && c === 0);
	}
	// Only what is handed out for the internet, 2000::/3, and of that not the ranges that carry another address inside (2002:, 2001:0:).
	return !/^[23][0-9a-f]{3}:/i.test(ip) || /^(2002:|2001:(0{0,4}:|db8:))/i.test(ip);
}

async function isPrivateHost(host) {
	const name = bareHost(host);
	if (isIP(name)) return isPrivateAddress(name);
	if (name === "localhost" || name.endsWith(".localhost") || name.endsWith(".local") || name.endsWith(".internal")) return true;
	const found = await lookup(name, { all: true });
	return found.some(({ address }) => isPrivateAddress(address));
}

// Under these endings each name belongs to somebody else, as under .com.
const SHARED_ENDINGS = /(^|\.)((co|com|org|net|gov|ac|edu|or|ne|go)\.[a-z]{2}|github\.io|gitlab\.io|herokuapp\.com|pages\.dev|workers\.dev|vercel\.app|netlify\.app|azurewebsites\.net|cloudfront\.net|amazonaws\.com|myfritz\.net|synology\.me|duckdns\.org|dyndns\.org|ddns\.net|no-ip\.org|hopto\.org|ngrok\.io|ngrok\.app|ts\.net)$/;

/** The part of a host name that one owner registered: caldav.icloud.com and p42-caldav.icloud.com share icloud.com. */
export function ownerOf(host) {
	const name = bareHost(host);
	if (isIP(name) || !name.includes(".")) return name;
	const labels = name.split(".");
	const shared = SHARED_ENDINGS.exec(name);
	const ending = shared ? shared[2].split(".").length : 1;
	return labels.slice(-(ending + 1)).join(".");
}

/** The address a person typed, as a URL: https unless it is this computer. */
export function readAddress(text, what) {
	let address = String(text ?? "").trim().replace(/^webcals?:\/\//i, "//").replace(/^caldavs?:\/\//i, "//");
	if (!/^https?:\/\//i.test(address)) {
		address = address.replace(/^\/\//, "");
		const host = /^(\[[^\]]+\]|[^/:?#]+)/.exec(address)?.[1] ?? "";
		address = `${isThisComputer(host) ? "http" : "https"}://${address}`;
	}
	let url;
	try {
		url = new URL(address);
	} catch {
		throw new CalendarTrouble("settings", `The ${what} is not a web address.`);
	}
	if (url.protocol === "http:" && !isThisComputer(url.hostname)) throw new CalendarTrouble("settings", `The ${what} has to start with https://, so that nobody can read along.`);
	url.hash = "";
	return url;
}

// ── Requests ────────────────────────────────────────────────────────────────

/** Turns a failed fetch into the reason a person can act on; `url` is where it went, of which only the server and port are kept. */
function troubleOf(error, signal, url) {
	if (error instanceof CalendarTrouble || error instanceof Refusal) return error;
	if (signal?.aborted) return new CalendarTrouble("too-slow", "The calendar took too long to answer.");
	const cause = error?.cause ?? error;
	const code = String(cause?.code ?? cause?.errors?.[0]?.code ?? "");
	const at = { host: bareHost(url.hostname), port: Number(url.port) || (url.protocol === "http:" ? 80 : 443) };
	const trouble = (why, detail) => Object.assign(new CalendarTrouble(why, detail), { at });
	if (code === "ENOTFOUND") return trouble("not-found", "There is no computer with that name on the internet, or this computer is offline.");
	if (/^(EAI_AGAIN|ENETUNREACH|ENETDOWN)$/.test(code)) return trouble("offline", "This computer seems to be offline.");
	if (/^(EPROTO|ERR_SSL_)/.test(code)) return trouble("encryption", "The server doesn't answer with an encrypted connection at this address.");
	if (/CERT|SELF_SIGNED|UNABLE_TO|ERR_TLS|SSL/.test(code)) return trouble("certificate", `The server's certificate can't be trusted (${code}).`);
	if (/TIMEOUT|ETIMEDOUT/.test(code)) return trouble("too-slow", "The calendar took too long to answer.");
	if (/^UND_/.test(code)) return trouble("unreachable", "The connection broke off.");
	return Object.assign(trouble("unreachable", `The calendar can't be reached${code ? ` (${code})` : ""}.`), { neverSent: code === "ECONNREFUSED" });
}

async function readBody(response, limit) {
	const announced = Number(response.headers.get("content-length"));
	if (announced > limit) {
		await response.body?.cancel();
		throw new CalendarTrouble("other", `The calendar sent more than ${limit / 1024 / 1024} MB, which is more than this app reads.`);
	}
	const pieces = [];
	let size = 0;
	for await (const piece of response.body ?? []) {
		size += piece.length;
		if (size > limit) throw new CalendarTrouble("other", `The calendar sent more than ${limit / 1024 / 1024} MB, which is more than this app reads.`);
		pieces.push(piece);
	}
	const charset = /charset="?([\w-]+)/i.exec(response.headers.get("content-type") ?? "")?.[1] ?? "utf-8";
	const bytes = Buffer.concat(pieces);
	try {
		return new TextDecoder(charset).decode(bytes);
	} catch {
		return bytes.toString("utf8");
	}
}

/**
 * One request, its redirects followed by hand: `mayGo(from, to)` decides on
 * each, because the password or a private address must not follow just any.
 */
async function send(url, { method = "GET", headers = {}, body, signal, limit = ACCOUNT_LIMIT, mayGo }) {
	let at = url;
	for (let hops = 0; hops < 6; hops += 1) {
		let response;
		let text;
		try {
			response = await fetch(at, { method, headers: { "User-Agent": "Exxperts", ...(await headersFor(headers, at)) }, body, redirect: "manual", signal });
			const next = [301, 302, 303, 307, 308].includes(response.status) && response.headers.get("location");
			if (next) {
				await response.body?.cancel();
				const to = new URL(next, at);
				if (!["http:", "https:"].includes(to.protocol)) throw new CalendarTrouble("other", "The calendar's address leads somewhere this app can't go.");
				await mayGo(at, to);
				at = to;
				continue;
			}
			text = await readBody(response, limit);
		} catch (error) {
			throw troubleOf(error, signal, at);
		}
		return { status: response.status, headers: response.headers, text, url: at };
	}
	throw new CalendarTrouble("other", "The calendar's address goes round in circles.");
}
const headersFor = async (headers, url) => (typeof headers === "function" ? headers(url) : headers);

/** Reading may be asked twice: a connection that sat idle is often dropped by the other side at the next use. */
async function sendTwice(url, options) {
	try {
		return await send(url, options);
	} catch (error) {
		if (!(error instanceof CalendarTrouble) || error.why !== "unreachable" || options.signal?.aborted) throw error;
		await new Promise((done) => setTimeout(done, 150));
		return send(url, options);
	}
}

/** What a refusing server said, in one short line without its markup. */
const saidBy = (text) => text.replace(/<(style|script)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 200);

export function troubleFromStatus({ status, text }, what = "calendar") {
	const said = saidBy(text);
	const words = `The ${what} answered ${status}${said ? `: ${said}` : "."}`;
	if (status === 401) return new CalendarTrouble("password", words, status);
	if (status === 403) return new CalendarTrouble("not-allowed", words, status);
	// 200 to a question only calendar servers know is a web page's way of saying "what?".
	if ((status >= 200 && status < 300) || status === 404 || status === 405 || status === 410) return new CalendarTrouble("not-a-calendar", words, status);
	return new CalendarTrouble("other", words, status);
}

// ── A private link ──────────────────────────────────────────────────────────

export class LinkCalendar {
	constructor(settings) {
		this.url = readAddress(settings.url, "calendar link");
		this.canChange = false;
		this.ownAddresses = new Set();
		// A link may carry a name and password in front of the host; fetch wants them as a header.
		if (this.url.username || this.url.password) {
			this.login = `Basic ${Buffer.from(`${decodeURIComponent(this.url.username)}:${decodeURIComponent(this.url.password)}`).toString("base64")}`;
			this.secret = decodeURIComponent(this.url.password);
			this.url.username = "";
			this.url.password = "";
		}
	}

	async load(signal) {
		if (this.kept && Date.now() - this.kept.at < KEEP_FOR) return this.kept;
		this.fromPublic ??= isPrivateHost(this.url.hostname).then((is) => !is, () => true);
		const fromPublic = await this.fromPublic;
		const ask = () => sendTwice(this.url, {
			signal,
			limit: LINK_LIMIT,
			headers: (at) => ({
				Accept: "text/calendar, */*;q=0.5",
				...(this.login && at.host === this.url.host ? { Authorization: this.login } : {}),
				...(this.kept?.etag ? { "If-None-Match": this.kept.etag } : {}),
				...(this.kept?.modified ? { "If-Modified-Since": this.kept.modified } : {}),
			}),
			mayGo: async (from, to) => {
				if (to.protocol !== "https:" && !(isThisComputer(from.hostname) && isThisComputer(to.hostname))) throw new CalendarTrouble("not-allowed", "The link leads on to an address without https, so it was not followed.");
				if (fromPublic && (await isPrivateHost(to.hostname))) throw new CalendarTrouble("not-allowed", "The link leads from the internet into a private network, so it was not followed.");
			},
		});
		let answer = await ask();
		let read = answer.status === 200 ? readCalendar(answer.text) : undefined;
		if (read?.brokenOff) {
			answer = await ask();
			read = answer.status === 200 ? readCalendar(answer.text) : undefined;
		}
		if (answer.status === 304 && this.kept) {
			this.kept.at = Date.now();
			return this.kept;
		}
		if (answer.status !== 200) throw troubleFromStatus({ ...answer, text: "" }, "calendar link");
		if (!read.isCalendar) throw new CalendarTrouble("not-a-calendar", /<html/i.test(answer.text) ? "The link opens a web page, not a calendar. Copy the calendar's private address (it often ends in .ics)." : "The link opens something that is not a calendar.");
		// Days whose events are missing would look free, so a part of a calendar isn't used.
		if (read.brokenOff) throw new CalendarTrouble("other", "The calendar behind the link came only in part: its file breaks off before the end. Nothing was read from it, because busy days could look free. Trying again in a little while may help.");
		this.kept = { at: Date.now(), etag: answer.headers.get("etag"), modified: answer.headers.get("last-modified"), read };
		return this.kept;
	}

	async calendars(signal) {
		const { read } = await this.load(signal);
		return [{ name: read.name.replace(/\s+/g, " ").slice(0, 100) || "Calendar", canChange: false, tag: "link" }];
	}

	async entries(_from, _to, signal) {
		const [calendar] = await this.calendars(signal);
		return { entries: [{ calendar, read: this.kept.read }], failed: [] };
	}
}

// ── CalDAV ──────────────────────────────────────────────────────────────────

const DAV = "DAV:";
const CAL = "urn:ietf:params:xml:ns:caldav";
const CARD = "urn:ietf:params:xml:ns:carddav";
export const NAMESPACES = `xmlns:d="${DAV}" xmlns:c="${CAL}" xmlns:a="${CARD}"`;
export const XML_HEAD = '<?xml version="1.0" encoding="utf-8"?>\n';

/** XML as nested { name, text, all: [child] }, with names such as "d:href" whatever prefixes the server uses. */
function readXml(text) {
	const root = { name: "", text: "", all: [] };
	const open = [root];
	const parser = new SaxesParser({ xmlns: true });
	const short = { [DAV]: "d", [CAL]: "c", [CARD]: "a" };
	let failed;
	parser.on("error", (error) => {
		failed ??= error;
	});
	parser.on("opentag", (tag) => {
		const node = { name: `${short[tag.uri] ?? "x"}:${tag.local}`, attributes: tag.attributes, text: "", all: [] };
		open[open.length - 1].all.push(node);
		open.push(node);
	});
	parser.on("closetag", () => {
		if (open.length > 1) open.pop();
	});
	const add = (piece) => {
		open[open.length - 1].text += piece;
	};
	parser.on("text", add);
	parser.on("cdata", add);
	parser.write(text).close();
	if (failed || !root.all.length) throw new CalendarTrouble("not-a-calendar", "The server's answer is not that of a calendar server.");
	return root.all[0];
}
export const child = (node, ...names) => names.reduce((at, name) => at?.all.find((n) => n.name === name), node);

/** The parts of a "multistatus" answer: each address with the properties the server has for it. */
export function readAnswers({ text, url }) {
	const root = readXml(text);
	if (root.name !== "d:multistatus") throw new CalendarTrouble("not-a-calendar", "The server's answer is not that of a calendar server.");
	return root.all.filter((node) => node.name === "d:response").map((response) => {
		const props = { name: "", text: "", all: [] };
		for (const stat of response.all.filter((node) => node.name === "d:propstat")) {
			const status = child(stat, "d:status")?.text ?? "200";
			if (/\b2\d\d\b/.test(status)) props.all.push(...(child(stat, "d:prop")?.all ?? []));
		}
		let href;
		try {
			href = new URL(child(response, "d:href")?.text.trim() ?? "", url);
		} catch {}
		return { href, props };
	}).filter((answer) => answer.href);
}
export const hrefsIn = (props, name, base) => (child(props, name)?.all ?? []).filter((node) => node.name === "d:href" && node.text.trim()).map((node) => new URL(node.text.trim(), base));

const tagOf = (href) => createHash("sha256").update(href).digest("hex").slice(0, 6);

/** A server signed in to with a name and password, and where that password may go. */
export class DavAccount {
	constructor({ server, user, password }) {
		this.server = readAddress(server, "server address");
		// A person may paste an address with their name in it; the settings' own name and password count.
		this.server.username = "";
		this.server.password = "";
		this.login = `Basic ${Buffer.from(`${user}:${password}`).toString("base64")}`;
		this.owner = ownerOf(this.server.hostname);
		this.namedHosts = new Set();
	}

	/** Whether the name and password may be sent to this address. */
	trusted(url) {
		if (url.protocol !== "https:") return isThisComputer(url.hostname) && isThisComputer(this.server.hostname);
		return ownerOf(url.hostname) === this.owner || this.namedHosts.has(url.host);
	}

	/** An address the signed-in server itself gave as the place of this person's calendars. */
	trustNamed(url) {
		if (url.protocol === "https:") this.namedHosts.add(url.host);
		if (!this.trusted(url)) throw new CalendarTrouble("not-allowed", "The server names an address without https for the calendars, so the password was not sent there.");
		return url;
	}

	request(url, { method, headers, body, signal, finding = false }) {
		if (!this.trusted(url)) throw new CalendarTrouble("not-allowed", "The calendar leads to another server, so the password was not sent there.");
		const ask = method === "PUT" || method === "DELETE" ? send : sendTwice;
		return ask(url, {
			method,
			body,
			signal,
			headers: { ...headers, Authorization: this.login },
			mayGo: async (_from, to) => {
				// The well-known address exists to say which server has the calendars, so where it leads over https counts as named.
				if (finding) this.trustNamed(to);
				else if (!this.trusted(to)) throw new CalendarTrouble("not-allowed", "The server leads on to another server, so the password was not sent there.");
			},
		});
	}

	async find(url, depth, props, signal, finding) {
		const answer = await this.request(url, { method: "PROPFIND", signal, finding, headers: { Depth: String(depth), "Content-Type": "application/xml; charset=utf-8" }, body: `${XML_HEAD}<d:propfind ${NAMESPACES}><d:prop>${props.map((p) => `<${p}/>`).join("")}</d:prop></d:propfind>` });
		if (answer.status !== 207) throw troubleFromStatus(answer, "server");
		return { answers: readAnswers(answer), url: answer.url };
	}
}

export class CalDavAccount extends DavAccount {
	constructor(settings) {
		super(settings);
		this.canChange = settings.may === "write";
		this.user = settings.user.includes("@") ? settings.user.toLowerCase() : undefined;
		this.ownAddresses = new Set(this.user ? [this.user] : []);
		/** The mail addresses the server itself knows the person by. */
		this.ownMail = [];
	}

	/** Finds the calendars, starting from whatever address the person had. */
	async discover(signal) {
		const wellKnown = new URL("/.well-known/caldav", this.server);
		const starts = this.server.pathname === "/" ? [wellKnown, this.server] : [this.server, wellKnown, new URL("/", this.server)];
		const BASICS = ["d:current-user-principal", "c:calendar-home-set", "d:resourcetype"];
		const homes = new Map();
		const direct = [];
		let trouble;
		for (const start of starts) {
			let principals = [];
			try {
				const { answers, url } = await this.find(start, 0, BASICS, signal, start === wellKnown);
				for (const { href, props } of answers) {
					if (child(props, "d:resourcetype", "c:calendar") && start === this.server) direct.push(href);
					for (const home of hrefsIn(props, "c:calendar-home-set", url)) homes.set(this.trustNamed(home).href, home);
					principals.push(...hrefsIn(props, "d:current-user-principal", url));
				}
				for (const principal of principals) {
					const { answers: own, url: at } = await this.find(this.trustNamed(principal), 0, ["c:calendar-home-set", "c:calendar-user-address-set"], signal);
					for (const { props } of own) {
						for (const home of hrefsIn(props, "c:calendar-home-set", at)) homes.set(this.trustNamed(home).href, home);
						for (const address of child(props, "c:calendar-user-address-set")?.all ?? []) {
							const own = address.text.trim().toLowerCase();
							if (own.startsWith("mailto:") && !this.ownMail.includes(own.slice(7))) this.ownMail.push(own.slice(7));
							if (own) this.ownAddresses.add(own.replace(/^mailto:/, ""));
						}
					}
				}
			} catch (error) {
				// A wrong password is wrong everywhere, and trying on may lock the account.
				if (!(error instanceof CalendarTrouble) || !["not-a-calendar", "other", "not-allowed"].includes(error.why)) throw error;
				trouble ??= error;
			}
			if (homes.size || direct.length) break;
		}
		const found = new Map();
		const LIST = ["d:displayname", "d:resourcetype", "c:supported-calendar-component-set", "d:current-user-privilege-set"];
		for (const home of homes.values()) for (const one of (await this.find(home, 1, LIST, signal)).answers) found.set(one.href.href, one);
		for (const url of direct) if (!found.has(url.href)) for (const one of (await this.find(url, 0, LIST, signal)).answers) found.set(one.href.href, one);
		const calendars = [];
		for (const { href, props } of found.values()) {
			if (!child(props, "d:resourcetype", "c:calendar")) continue;
			const kinds = child(props, "c:supported-calendar-component-set")?.all.map((comp) => String(comp.attributes.name?.value ?? "").toUpperCase());
			// Task lists look like calendars but hold no events.
			if (kinds?.length && !kinds.includes("VEVENT")) continue;
			const rights = child(props, "d:current-user-privilege-set")?.all.flatMap((privilege) => privilege.all.map((right) => right.name));
			const writable = !rights || rights.some((right) => ["d:all", "d:write", "d:write-content"].includes(right));
			const folder = decodeURIComponentSafely(href.pathname.split("/").filter(Boolean).pop() ?? "");
			calendars.push({ url: href, tag: tagOf(href.href), name: (child(props, "d:displayname")?.text.replace(/\s+/g, " ").trim() || folder || "Calendar").slice(0, 100), canChange: this.canChange && writable });
		}
		if (!calendars.length) throw trouble ?? new CalendarTrouble("not-a-calendar", "The server answered, but it has no calendar for this name.");
		// Two calendars of one name could not be told apart in a question to the person.
		const taken = new Map();
		for (const calendar of calendars.sort((a, b) => (a.url.href < b.url.href ? -1 : 1))) {
			const key = calendar.name.toLowerCase();
			const nth = (taken.get(key) ?? 0) + 1;
			taken.set(key, nth);
			if (nth > 1) calendar.name += ` (${nth})`;
		}
		return calendars;
	}

	/** The address invitations go out from: the one the person signed in with, where the server knows it. */
	organizer() {
		return this.user && (!this.ownMail.length || this.ownMail.includes(this.user)) ? this.user : this.ownMail[0];
	}

	/** Whether this service mails the guests of an event by itself once it is saved. One that doesn't would keep them silently. */
	async sendsInvitations(calendar, signal) {
		if (calendar.invites === undefined) {
			const answer = await this.request(calendar.url, { method: "OPTIONS", signal });
			if (answer.status < 200 || answer.status > 299) throw troubleFromStatus(answer, "server");
			calendar.invites = (answer.headers.get("dav") ?? "").toLowerCase().split(",").some((feature) => feature.trim() === "calendar-auto-schedule");
		}
		return calendar.invites;
	}

	async calendars(signal) {
		if (!this.kept || Date.now() - this.kept.at > KEEP_FOR) this.kept = { at: Date.now(), calendars: await this.discover(signal) };
		return this.kept.calendars;
	}

	/** The entries that may touch [from, to) in these calendars; a calendar that fails is named in `failed`. */
	async entries(from, to, signal, only) {
		const calendars = only ? [only] : await this.calendars(signal);
		const entries = [];
		const failed = [];
		const waiting = [...calendars];
		const work = async () => {
			for (let calendar = waiting.shift(); calendar; calendar = waiting.shift()) {
				try {
					entries.push(...(await this.query(calendar, from, to, signal)));
				} catch (error) {
					// A calendar that was renamed or taken away: look for the calendars afresh next time.
					if (error.status === 404) this.kept = undefined;
					if (calendars.length === 1 || signal?.aborted || error.why === "password") throw error;
					failed.push(calendar.name);
				}
			}
		};
		await Promise.all([work(), work(), work()]);
		if (failed.length === calendars.length) throw new CalendarTrouble("other", "None of the calendars could be read.");
		return { entries, failed };
	}

	async query(calendar, from, to, signal) {
		// A day wider than asked: servers place whole days and floating times by a clock of their own.
		const range = `<c:time-range start="${stamp(from - DAY)}Z" end="${stamp(to + DAY)}Z"/>`;
		const answer = await this.request(calendar.url, { method: "REPORT", signal, headers: { Depth: "1", "Content-Type": "application/xml; charset=utf-8" }, body: `${XML_HEAD}<c:calendar-query ${NAMESPACES}><d:prop><d:getetag/><c:calendar-data/></d:prop><c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT">${range}</c:comp-filter></c:comp-filter></c:filter></c:calendar-query>` });
		if (answer.status !== 207) throw troubleFromStatus(answer, "server");
		return readAnswers(answer).flatMap(({ href, props }) => {
			const data = child(props, "c:calendar-data")?.text;
			return data ? [{ calendar, href, etag: child(props, "d:getetag")?.text.trim(), read: readCalendar(data) }] : [];
		});
	}

	/** One entry as it is on the server right now; undefined when it is gone. */
	async entry(calendar, name, signal) {
		const href = this.addressOf(calendar, name);
		const answer = await this.request(href, { method: "GET", signal, headers: { Accept: "text/calendar" } });
		if (answer.status === 404 || answer.status === 410) return undefined;
		if (answer.status !== 200) throw troubleFromStatus(answer, "server");
		const read = readCalendar(answer.text);
		if (read.brokenOff) throw new CalendarTrouble("other", "The event came only in part from the server. Trying again in a little while may help.");
		let etag = answer.headers.get("etag");
		if (!etag) etag = child((await this.find(href, 0, ["d:getetag"], signal)).answers[0]?.props, "d:getetag")?.text.trim();
		return { calendar, href, etag, text: answer.text, read };
	}

	/** The address of an entry named in an id. The id comes from a model, so it may not lead out of its calendar. */
	addressOf(calendar, name) {
		const href = new URL(name, calendar.url);
		if (href.origin !== calendar.url.origin || !href.pathname.startsWith(calendar.url.pathname) || href.pathname === calendar.url.pathname || href.search || href.hash) throw new Refusal("There is no event with that id. List the events again and use an id from there.");
		return href;
	}

	/**
	 * Writes or deletes one entry, only if it is still the version `etag` names (or,
	 * with no etag, only if nothing is there yet). When the connection breaks before
	 * the answer, it looks whether the change arrived rather than sending it twice, and
	 * says that it isn't sure where it can't look.
	 */
	async write({ href, etag, calendar }, text, signal) {
		endOfRehearsal(signal);
		// A web server that compresses marks the version as "weak"; the calendar server only knows its own mark.
		const condition = etag === undefined ? { "If-None-Match": "*" } : { "If-Match": etag.replace(/^W\//, "") };
		const change = text === undefined ? { method: "DELETE", headers: condition } : { method: "PUT", body: text, headers: { ...condition, "Content-Type": "text/calendar; charset=utf-8" } };
		const isDone = (now) => (text === undefined ? !now : now && markOf(now.text) === markOf(text));
		let answer;
		let again = false;
		while (!answer) {
			try {
				answer = await this.request(href, { ...change, signal });
			} catch (error) {
				if (error.why === "too-slow") throw new Refusal(`The calendar didn't answer in time${NOT_SURE}`);
				if (error.why !== "unreachable") throw error;
				const now = await this.entry(calendar, href.href, signal).catch(() => {
					throw error.neverSent ? error : new Refusal(`The connection to the calendar broke off${NOT_SURE}`);
				});
				if (isDone(now)) return;
				if (now?.etag !== etag) throw new Refusal(CHANGED_MEANWHILE);
				if (again) throw error;
				again = true;
			}
		}
		// The first try may have arrived after the look: then it is our own change the server finds there.
		const late = again && (answer.status === 412 || (answer.status === 404 && text === undefined));
		if (late && isDone(await this.entry(calendar, href.href, signal).catch(() => { throw new Refusal(`The connection to the calendar broke off${NOT_SURE}`); }))) return;
		if (answer.status === 412) throw new Refusal(CHANGED_MEANWHILE);
		if (answer.status === 404 && text === undefined) throw new Refusal("The event is gone already. Nothing was changed.");
		if (answer.status === 403 || answer.status === 405) throw new Refusal(`The calendar "${calendar.name}" doesn't allow this change.`);
		if (answer.status < 200 || answer.status > 299) throw troubleFromStatus(answer, "server");
	}
}

const NOT_SURE = ", so it isn't sure whether this was saved. List the events to see before trying again.";

export const CHANGED_MEANWHILE = "The event was changed somewhere else in the meantime, so nothing was done. List the events again to see how it is now.";

/** What tells our version of an entry from any other: its ids, times of change and dates, wherever the server put the lines. An answer to an invitation changes only its time of change. */
const markOf = (text) => text.replace(/\r?\n[ \t]/g, "").split(/\r?\n/).filter((line) => /^(UID|LAST-MODIFIED|CREATED|SEQUENCE|DTSTART|RECURRENCE-ID|EXDATE)[;:]/.test(line)).sort().join("\n");

function decodeURIComponentSafely(text) {
	try {
		return decodeURIComponent(text);
	} catch {
		return text;
	}
}
