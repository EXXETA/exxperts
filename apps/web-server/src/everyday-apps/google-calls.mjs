// Talks to Google's own connectors for one account: keeps the short-lived key in memory, asks each service for its tools,
// and passes calls on. Google stops some calls to ask the person itself, such as a mail to somebody else or a file that is
// shared: the call comes back with a question and is sent again with the person's answer
// (developers.google.com/workspace/guides/mcp-elicitation). That answer is only ever the person's.
import { googlePlaces } from "./google-tools.mjs";

const PROTOCOL = "2026-07-28";
const KEY_TIME = 15_000;
const LIST_TIME = 15_000;
const CALL_TIME = 50_000;
/** The key is fetched anew this long before it ends, so it doesn't end on the way. */
const EARLY = 60_000;
const MOST_QUESTIONS = 5;
const MOST_ANSWER = 40 * 1024 * 1024;
/** Google's code for a call it wants to ask about, from an app that didn't say it can. */
const WANTS_TO_ASK = -32021;

/** Why Google couldn't be used, with a sentence of ours; never Google's words about the sign-in. */
export class GoogleTrouble extends Error {
	constructor(why, detail) {
		super(detail);
		this.why = why;
		this.detail = detail;
	}
}

export const SIGN_IN_AGAIN = "Google doesn't accept the saved sign-in any more. The person can sign in again with Sign in again, on this connector's page in Settings, Connectors.";

/** Said of a change whose answer never came: Google may have done it before the connection broke. */
export const MAY_BE_DONE = "The connection to Google broke while this was being done, so it may or may not have happened. Look there before trying it again.";

/** The connection never came about, so nothing was sent on it. */
const NEVER_THERE = new Set(["ENOTFOUND", "EAI_AGAIN", "ENETUNREACH", "ENETDOWN", "ECONNREFUSED", "EHOSTUNREACH", "UND_ERR_CONNECT_TIMEOUT"]);
const OFFLINE = new Set(["ENOTFOUND", "EAI_AGAIN", "ENETUNREACH", "ENETDOWN"]);

async function reach(url, options, ms, signal, changes = false) {
	const late = AbortSignal.timeout(ms);
	let response, text;
	try {
		response = await fetch(url, { ...options, redirect: "error", signal: signal ? AbortSignal.any([signal, late]) : late });
		text = await readUpTo(response, MOST_ANSWER);
	} catch (error) {
		if (changes && !NEVER_THERE.has(error?.cause?.code)) throw new GoogleTrouble("unreachable", MAY_BE_DONE);
		if (error instanceof GoogleTrouble) throw error;
		if (late.aborted) throw new GoogleTrouble("too-slow", "Google took too long to answer. Trying again in a little while may help.");
		throw new GoogleTrouble(OFFLINE.has(error?.cause?.code) ? "offline" : "unreachable", "Google can't be reached right now.");
	}
	return { status: response.status, text };
}

async function readUpTo(response, most) {
	const parts = [];
	let size = 0;
	for await (const part of response.body ?? []) {
		size += part.length;
		if (size > most) throw new GoogleTrouble("other", "Google's answer is too long to read. Ask for less at a time.");
		parts.push(part);
	}
	return Buffer.concat(parts).toString("utf8");
}

function parsed(text) {
	try {
		return JSON.parse(text);
	} catch {
		return null;
	}
}

/** The answer to our one request, which may come alone or as the last of a stream of events. */
function answerIn(text) {
	const alone = parsed(text);
	if (alone) return alone;
	const events = text.split(/\r?\n\r?\n/).map((event) => parsed(event.split(/\r?\n/).filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trimStart()).join("\n")));
	return events.findLast((event) => event && (event.result !== undefined || event.error !== undefined)) ?? null;
}

/** Swaps the code of a finished sign-in, or the lasting key, for a key that works for an hour. */
export async function askForKey(places, form, signal) {
	const { status, text } = await reach(places.token, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" }, body: new URLSearchParams(form).toString() }, KEY_TIME, signal);
	const answer = parsed(text);
	if (status === 200 && typeof answer?.access_token === "string") return answer;
	if (status >= 500 || status === 429) throw new GoogleTrouble("unreachable", "Google can't be reached right now.");
	if (answer?.error === "invalid_client" || answer?.error === "unauthorized_client") throw new GoogleTrouble("settings", "Google doesn't know this client ID and client secret.");
	throw new GoogleTrouble("password", SIGN_IN_AGAIN);
}

/** Google answers a refusal and a hiccup alike, as an error with words. Only a refusal says that a part is kept shut for the account. */
const REFUSES = /permission|denied|forbidden|\b403\b|not (?:allowed|authori[sz]ed|enabled|permitted)|disabled|has not been used|insufficient|admin|policy/i;
const FOR_NOW = /\b(?:429|5\d\d)\b|quota|rate limit|too many|try again|unavailable|internal error|time[sd]? ?out|deadline/i;

/** The trouble in the answer to a small question that always has one, such as which calendars there are. */
export function troubleOf(result, part) {
	const words = (Array.isArray(result.content) ? result.content : []).map((one) => (typeof one?.text === "string" ? one.text : "")).join(" ").replace(/\s+/g, " ").trim().slice(0, 400);
	if (REFUSES.test(words) && !FOR_NOW.test(words)) return new GoogleTrouble("not-allowed", `Google keeps ${part} shut for this account.`);
	return new GoogleTrouble("other", words ? `Google answered: ${words}` : "Google didn't answer in a way this app can read.");
}

export class GoogleAccount {
	#client;
	#key = null;
	#asking = null;

	/** `client`: { clientId, clientSecret, refreshToken }. */
	constructor(client, standIn) {
		this.#client = client;
		this.places = googlePlaces(standIn);
	}

	/** One request for several calls at once; the next one after it failed asks anew. */
	async #freshKey(signal) {
		if (this.#key && this.#key.until > Date.now()) return this.#key.value;
		this.#asking ??= askForKey(this.places, { grant_type: "refresh_token", client_id: this.#client.clientId, client_secret: this.#client.clientSecret, refresh_token: this.#client.refreshToken })
			.then((answer) => {
				this.#key = { value: answer.access_token, until: Date.now() + Math.max(0, (Number(answer.expires_in) || 3600) * 1000 - EARLY) };
				return this.#key.value;
			})
			.finally(() => { this.#asking = null; });
		const key = await this.#asking;
		signal?.throwIfAborted();
		return key;
	}

	async #send(service, method, params, { ms, signal, asks = false, signedIn = true, changes = false }) {
		const meta = {
			"io.modelcontextprotocol/protocolVersion": PROTOCOL,
			"io.modelcontextprotocol/clientInfo": { name: "exxperts", version: "1.0.0" },
			"io.modelcontextprotocol/clientCapabilities": asks ? { elicitation: { form: {} } } : {},
		};
		const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: { ...params, _meta: meta } });
		for (let again = false; ; again = true) {
			const key = signedIn ? await this.#freshKey(signal) : null;
			const { status, text } = await reach(this.places.server(service), {
				method: "POST",
				headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": PROTOCOL, ...(key ? { authorization: `Bearer ${key}` } : {}) },
				body,
			}, ms, signal, changes);
			if (status === 401 && signedIn) {
				this.#key = null;
				// Nothing was done with a key Google refused, so the same call may go once more.
				if (!again) continue;
				throw new GoogleTrouble("password", SIGN_IN_AGAIN);
			}
			const answer = answerIn(text);
			if (answer?.error?.code === WANTS_TO_ASK) return { wantsToAsk: true };
			if (answer?.result) return answer.result;
			if (status === 403) throw new GoogleTrouble("not-allowed", "Google doesn't allow this for the account. A work or school account may need its admin's yes.");
			if (status === 429) throw new GoogleTrouble("other", "Google says this was asked too often. Wait a while before trying again.");
			if (status >= 500) throw new GoogleTrouble("unreachable", changes ? MAY_BE_DONE : "Google can't be reached right now.");
			const words = typeof answer?.error?.message === "string" ? answer.error.message.replace(/\s+/g, " ").slice(0, 400) : "";
			if (changes && !words && status < 300) throw new GoogleTrouble("other", MAY_BE_DONE);
			throw new GoogleTrouble("other", words ? `Google answered: ${words}` : "Google didn't answer in a way this app can read.");
		}
	}

	/** Its tools as it lists them to anybody; the sign-in says nothing about them. */
	async tools(service, signal) {
		const { tools } = await this.#send(service, "tools/list", {}, { ms: LIST_TIME, signal, signedIn: false });
		if (!Array.isArray(tools)) throw new GoogleTrouble("other", "Google didn't list its tools.");
		return tools;
	}

	/**
	 * One call. `ask` puts Google's own question before the person and gives back their answer; without it Google is told
	 * that nobody can be asked, and what it would ask about isn't done: { wantsToAsk: true }. `changes`: it isn't a look, so
	 * one whose answer never came may have been done.
	 */
	async call(service, name, args, { signal, ask, changes, ms = CALL_TIME } = {}) {
		let params = { name, arguments: args };
		for (let round = 0; round <= MOST_QUESTIONS; round += 1) {
			const result = await this.#send(service, "tools/call", params, { ms, signal, changes, asks: Boolean(ask) });
			if (result.wantsToAsk || result.resultType !== "input_required") return result;
			if (!ask) return { wantsToAsk: true };
			const inputResponses = {};
			for (const [key, request] of Object.entries(result.inputRequests ?? {})) {
				// Only a form can be shown to the person. Anything else Google might want is answered with a no.
				inputResponses[key] = request?.method === "elicitation/create" && (request.params?.mode ?? "form") === "form" ? await ask(request.params) : { action: "decline" };
			}
			params = { name, arguments: args, requestState: result.requestState, inputResponses };
		}
		throw new GoogleTrouble("other", "Google asked too many questions about this, so it wasn't done.");
	}
}
