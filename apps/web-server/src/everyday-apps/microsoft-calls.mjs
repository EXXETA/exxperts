// Talks to Microsoft Graph for one account: keeps the short-lived key in memory, asks, and tells apart what surely wasn't
// done from what may have been. Every request that changes something goes through change(), which ends a rehearsal, so going
// through a change before the person's yes can't reach their account.
import { microsoftPlaces, microsoftRights, plainRight } from "./microsoft-tools.mjs";
import { endOfRehearsal } from "./rehearsal.mjs";

const KEY_TIME = 15_000;
const ASK_TIME = 25_000;
const CHANGE_TIME = 45_000;
/** The key is fetched anew this long before it ends, so it doesn't end on the way. */
const EARLY = 60_000;
const MOST_ANSWER = 20 * 1024 * 1024;
/** Outlook takes four requests at a time for one mailbox. */
const AT_ONCE = 4;
/** Asked too often, Microsoft says how long to wait. Longer than this, the room is told instead. */
const LONGEST_WAIT = 8_000;

/** Why Microsoft couldn't be used, with a sentence of ours. `status`, `code`: what Microsoft answered, for the caller only. */
export class MicrosoftTrouble extends Error {
	constructor(why, detail, { status, code } = {}) {
		super(detail);
		this.why = why;
		this.detail = detail;
		this.status = status;
		this.code = code;
	}
}

export const SIGN_IN_AGAIN = "Microsoft doesn't accept the saved sign-in any more. The person can sign in again with Sign in again, on this connector's page in Settings, Connectors.";
const AWAY = "Microsoft can't be reached right now.";
export const MAY_BE_DONE = "The connection to Microsoft broke while this was being done, so it may or may not have happened. Look there before trying it again.";

/** The connection never came about, so nothing was sent on it. */
const NEVER_THERE = new Set(["ENOTFOUND", "EAI_AGAIN", "ENETUNREACH", "ENETDOWN", "ECONNREFUSED", "EHOSTUNREACH", "UND_ERR_CONNECT_TIMEOUT"]);
const OFFLINE = new Set(["ENOTFOUND", "EAI_AGAIN", "ENETUNREACH", "ENETDOWN"]);

async function readUpTo(response, most) {
	const parts = [];
	let size = 0;
	for await (const part of response.body ?? []) {
		size += part.length;
		if (size > most) throw new MicrosoftTrouble("other", "Microsoft's answer is too large to read here. Ask for less at a time.");
		parts.push(part);
	}
	return Buffer.concat(parts);
}

/** One request. Never follows a redirect by itself: the key would go along. */
async function reach(url, options, { ms, signal, most = MOST_ANSWER, changes = false }) {
	const late = AbortSignal.timeout(ms);
	try {
		const response = await fetch(url, { ...options, redirect: "manual", signal: signal ? AbortSignal.any([signal, late]) : late });
		return { status: response.status, headers: response.headers, bytes: await readUpTo(response, most) };
	} catch (error) {
		if (error instanceof MicrosoftTrouble) throw error;
		const code = error?.cause?.code;
		if (changes && !NEVER_THERE.has(code)) throw new MicrosoftTrouble("unreachable", MAY_BE_DONE);
		if (late.aborted) throw new MicrosoftTrouble("too-slow", "Microsoft took too long to answer. Trying again in a little while may help.");
		throw new MicrosoftTrouble(OFFLINE.has(code) ? "offline" : "unreachable", AWAY);
	}
}

function parsed(bytes) {
	try {
		return JSON.parse(bytes.toString("utf8"));
	} catch {
		return null;
	}
}

/** Microsoft's own number for a refusal, such as AADSTS65001. Its words may name the person or the company, so they stay here. */
export const numberIn = (words) => /\bAADSTS(\d+)/.exec(String(words ?? ""))?.[1] ?? null;
/** Nobody at the company agreed yet, or the company keeps its people from agreeing themselves. */
const IT_FIRST = new Set(["65001", "90094", "90008", "90093", "90095", "650052", "900941"]);
/** The registration isn't there, or isn't one of a program on a person's computer. */
const NOT_THE_APP = new Set(["700016", "7000218", "50011", "500113", "9002331", "9002346", "50194", "7000112", "70001", "90002", "900023"]);
export const itHasToAgree = (error, words) => error === "consent_required" || IT_FIRST.has(numberIn(words));
export const notTheApp = (error, words) => error === "invalid_client" || error === "unauthorized_client" || NOT_THE_APP.has(numberIn(words));

export const NOT_KNOWN = "Microsoft doesn't know this app, or it isn't set up for programs on a computer. Check the Application ID, and that http://localhost stands under Mobile and desktop applications.";

/** Swaps the code of a finished sign-in, or the lasting key, for a key that works for about an hour, and a new lasting one. */
export async function askForKey(places, form, signal) {
	const { status, bytes } = await reach(places.token, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" }, body: new URLSearchParams(form).toString() }, { ms: KEY_TIME, signal });
	const answer = parsed(bytes);
	if (status === 200 && typeof answer?.access_token === "string") return answer;
	if (status >= 500 || status === 429) throw new MicrosoftTrouble("unreachable", AWAY);
	if (itHasToAgree(answer?.error, answer?.error_description)) throw new MicrosoftTrouble("not-allowed", "The company's IT has to agree first, or took its yes back.");
	if (notTheApp(answer?.error, answer?.error_description)) throw new MicrosoftTrouble("settings", NOT_KNOWN);
	throw new MicrosoftTrouble("password", SIGN_IN_AGAIN);
}

/** What an account's keys are asked for. The last three say who it is and make the key a lasting one. */
export const askedRights = (parts, may) => [...new Set(parts.flatMap((part) => microsoftRights(part, may))), "openid", "profile", "email", "offline_access"];
/** The parts whose rights are all among the ones Microsoft gave. */
export function partsGiven(parts, may, scope) {
	const given = new Set(String(scope ?? "").split(/\s+/).map(plainRight));
	return parts.filter((part) => microsoftRights(part, may).every((right) => given.has(plainRight(right))));
}

const wait = (ms, signal) => new Promise((resolve, reject) => {
	const timer = setTimeout(resolve, ms);
	signal?.addEventListener("abort", () => { clearTimeout(timer); reject(signal.reason); }, { once: true });
});

export class MicrosoftAccount {
	#client;
	#key = null;
	#asking = null;
	#atWork = 0;
	#queue = [];

	/** `client`: { clientId, directory, refreshToken, parts, granted }. */
	constructor(client, standIn) {
		this.#client = client;
		this.places = microsoftPlaces(client.directory, standIn);
	}

	/** One request for several calls at once; the next one after it failed asks anew. */
	async #freshKey(signal) {
		if (this.#key && this.#key.until > Date.now()) return this.#key.value;
		const { clientId, refreshToken, parts, granted } = this.#client;
		this.#asking ??= askForKey(this.places, { grant_type: "refresh_token", client_id: clientId, refresh_token: refreshToken, scope: askedRights(parts, granted).join(" ") })
			.then((answer) => {
				this.#key = { value: answer.access_token, until: Date.now() + Math.max(0, (Number(answer.expires_in) || 3600) * 1000 - EARLY) };
				return this.#key.value;
			})
			.finally(() => { this.#asking = null; });
		const key = await this.#asking;
		signal?.throwIfAborted();
		return key;
	}

	async #turn() {
		if (this.#atWork < AT_ONCE) this.#atWork += 1;
		else await new Promise((resolve) => this.#queue.push(resolve));
		return () => {
			const next = this.#queue.shift();
			if (next) next();
			else this.#atWork -= 1;
		};
	}

	/** The address of a request; one Microsoft gave for the next page has to be its own service's. */
	#address(path, query = {}) {
		const next = /^https?:/.test(path);
		if (next && !path.startsWith(`${this.places.graph}/`)) throw new MicrosoftTrouble("other", "Microsoft answered in a way this app can't read.");
		const url = new URL(next ? path : `${this.places.graph}${path}`);
		for (const [name, value] of Object.entries(query)) if (value !== undefined) url.searchParams.set(name, String(value));
		// Microsoft reads a plus sign as itself.
		url.search = url.search.replaceAll("+", "%20");
		return url;
	}

	async #send(method, path, { query, body, headers = {}, type = "application/json", ms, signal, changes = false, most }) {
		const url = this.#address(path, query);
		const done = await this.#turn();
		try {
			for (let tries = 0; ; tries += 1) {
				const key = await this.#freshKey(signal);
				const answer = await reach(url, {
					method,
					headers: { accept: "application/json", ...(body === undefined ? {} : { "content-type": type }), ...headers, authorization: `Bearer ${key}` },
					...(body === undefined ? {} : { body: Buffer.isBuffer(body) ? body : JSON.stringify(body) }),
				}, { ms, signal, changes, most });
				if (answer.status === 401) {
					this.#key = null;
					// Nothing was done with a key Microsoft refused, so the same request may go once more.
					if (tries === 0) continue;
					throw new MicrosoftTrouble("password", SIGN_IN_AGAIN, { status: 401 });
				}
				if (answer.status === 429 || (answer.status === 503 && !changes)) {
					const after = Number(answer.headers.get("retry-after")) * 1000 || 2000;
					if (tries < 2 && after <= LONGEST_WAIT) {
						await wait(after, signal);
						continue;
					}
				}
				return answer;
			}
		} finally {
			done();
		}
	}

	/** Microsoft's answer as an object, or why there is none. */
	#read({ status, bytes }, changes) {
		if (status >= 200 && status < 300) return bytes.length === 0 ? {} : parsed(bytes) ?? {};
		const { code, message } = parsed(bytes)?.error ?? {};
		const more = { status, code: typeof code === "string" ? code : undefined };
		if (status === 403) throw new MicrosoftTrouble("not-allowed", "Microsoft doesn't allow this for the account. At a company, its IT may have to agree first.", more);
		if (status === 404 || status === 410) throw new MicrosoftTrouble("other", "Microsoft finds nothing there. It may have been moved or deleted: look it up again and use the id from there.", more);
		if (status === 429) throw new MicrosoftTrouble("other", "Microsoft says this was asked too often. Wait a while before trying again.", more);
		if (status === 507) throw new MicrosoftTrouble("other", "There is no room left in this account at Microsoft.", more);
		if (status === 503) throw new MicrosoftTrouble("unreachable", AWAY, more);
		if (status >= 500) throw new MicrosoftTrouble("unreachable", changes ? MAY_BE_DONE : AWAY, more);
		const words = typeof message === "string" ? message.replace(/\s+/g, " ").trim().slice(0, 300) : "";
		throw new MicrosoftTrouble("other", words ? `Microsoft answered: ${words}` : "Microsoft didn't answer in a way this app can read.", more);
	}

	async get(path, query, { signal, headers, ms = ASK_TIME } = {}) {
		return this.#read(await this.#send("GET", path, { query, headers, ms, signal }), false);
	}

	/** Microsoft's search takes its question as a POST, though it only looks. */
	async search(body, { signal } = {}) {
		return this.#read(await this.#send("POST", "/search/query", { body, ms: ASK_TIME, signal }), false);
	}

	/** A list, page by page, until `most` things or `pages` pages are there. `more`: there would be others. */
	async list(path, query, { signal, headers, most = 200, pages = 10, until = () => false } = {}) {
		const found = [];
		let next = path;
		for (let page = 0; next && page < pages && found.length < most; page += 1) {
			const answer = await this.get(next, page === 0 ? query : undefined, { signal, headers });
			const items = Array.isArray(answer.value) ? answer.value : [];
			found.push(...items);
			next = typeof answer["@odata.nextLink"] === "string" ? answer["@odata.nextLink"] : null;
			if (items.some(until)) break;
		}
		return { items: found.slice(0, most), more: next !== null || found.length > most };
	}

	/** The one way to anything that changes the account. */
	async change(method, path, body, { signal, query, headers, type, ms = CHANGE_TIME } = {}) {
		endOfRehearsal(signal);
		signal?.throwIfAborted();
		return this.#read(await this.#send(method, path, { query, body, headers, type, ms, signal, changes: true }), true);
	}

	/** The bytes of a file or an attachment. Microsoft may name another address for them, which holds its own right and never gets the key. */
	async bytes(path, { signal, headers, most, ms = 120_000 }) {
		const answer = await this.#send("GET", path, { headers, ms, signal, most });
		if (answer.status < 300 || answer.status >= 400) {
			this.#read({ ...answer, bytes: answer.status < 300 ? Buffer.alloc(0) : answer.bytes }, false);
			return answer.bytes;
		}
		const place = answer.headers.get("location") ?? "";
		if (!this.#mayGoTo(place)) throw new MicrosoftTrouble("other", "Microsoft named a place for this file that this app doesn't open.");
		const file = await reach(place, { method: "GET" }, { ms, signal, most });
		if (file.status !== 200) throw new MicrosoftTrouble("unreachable", "Microsoft didn't hand over the file. Trying again in a little while may help.", { status: file.status });
		return file.bytes;
	}

	#mayGoTo(place) {
		if (!URL.canParse(place)) return false;
		const { protocol, username, password } = new URL(place);
		return (protocol === "https:" && !username && !password) || (this.places.standIn !== null && place.startsWith(`${this.places.standIn}/`));
	}

	/** Puts a large file in pieces to an address Microsoft made for it, without the key. */
	async upload(place, bytes, { signal }) {
		endOfRehearsal(signal);
		if (!this.#mayGoTo(place)) throw new MicrosoftTrouble("other", "Microsoft named a place for this file that this app doesn't use.");
		// Microsoft takes multiples of 320 KiB.
		const piece = 320 * 1024 * 10;
		for (let from = 0; from < bytes.length; from += piece) {
			const part = bytes.subarray(from, from + piece);
			const { status } = await reach(place, { method: "PUT", headers: { "content-type": "application/octet-stream", "content-range": `bytes ${from}-${from + part.length - 1}/${bytes.length}` }, body: part }, { ms: 60_000, signal });
			if (status < 200 || status >= 300) throw new MicrosoftTrouble("other", "Microsoft didn't take the file.", { status });
		}
	}
}
