/**
 * What stands between the protocol's library and a connector (scripts/patch-mcp-adapter.mjs, patch 36, copies this file into
 * the adapter, so it uses nothing but the library). Two things happen here, and the rest of the app knows neither:
 *
 * 1. A connector may speak only the protocol of 2026-07-28, which has no opening handshake: each request says for itself
 *    which version it is in and what the app can do, a question to the person comes as an answer ("input_required") and
 *    the request is sent again with the reply, and changes are told on a request of their own that stays open. A connector is
 *    asked the older way first, which nearly every one takes; only one that refuses is asked the new way. To the library it
 *    then looks like any other, so asking before an action, forms, stopping and time limits are the same for both.
 *
 * 2. The library turns away a whole list over one tool that isn't quite as the protocol has it, and a whole answer over one
 *    picture written as an address, although the tool has done its work by then. Such a part is put right, or left out.
 */
import { randomUUID } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport, type StreamableHTTPClientTransportOptions } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { RequestOptions } from "@modelcontextprotocol/sdk/shared/protocol.js";
import type { Transport, TransportSendOptions } from "@modelcontextprotocol/sdk/shared/transport.js";
import { BlobResourceContentsSchema, ContentBlockSchema, type JSONRPCMessage, LATEST_PROTOCOL_VERSION, PromptSchema, ResourceContentsSchema, ResourceSchema, ToolSchema } from "@modelcontextprotocol/sdk/types.js";

export const NEWEST_VERSION = "2026-07-28";
const ABOUT = "io.modelcontextprotocol/";
const HEADERS_DIFFER = -32020;
/** How often one call may ask the person something before it counts as going round in circles. */
const MOST_ROUNDS = 20;
const DISCOVER_MS = 15_000;
const LISTEN_AGAIN_MS = { first: 5_000, most: 300_000 };

type Fields = Record<string, unknown>;
type Id = string | number;
type Request = { jsonrpc: "2.0"; id: Id; method: string; params?: Fields };
type Answer = { jsonrpc: "2.0"; id: Id; result?: Fields; error?: { code: number; message: string; data?: unknown } };
const isFields = (value: unknown): value is Fields => typeof value === "object" && value !== null && !Array.isArray(value);

// --- Tool values that also go into a header -----------------------------------

interface HeaderValue { header: string; path: string[] }

/** What a tool wants repeated in headers; null for a tool whose marks break the protocol's rules, which is then left out. */
export function headerValues(inputSchema: unknown): HeaderValue[] | null {
	const found: HeaderValue[] = [];
	let right = true;
	const walk = (schema: unknown, path: string[], reachable: boolean, depth: number): void => {
		if (!isFields(schema) || depth > 40) return;
		if ("x-mcp-header" in schema) {
			const name = schema["x-mcp-header"];
			right &&= reachable && path.length > 0 && typeof name === "string" && /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name)
				&& ["string", "integer", "boolean"].includes(String(schema.type)) && !found.some((one) => one.header.toLowerCase() === `mcp-param-${name}`.toLowerCase());
			if (right) found.push({ header: `Mcp-Param-${name as string}`, path });
		}
		for (const [key, value] of Object.entries(schema)) {
			if (["default", "const", "enum", "examples"].includes(key)) continue;
			if (key === "properties" && isFields(value)) for (const [name, inner] of Object.entries(value)) walk(inner, [...path, name], reachable, depth + 1);
			else if (Array.isArray(value)) value.forEach((inner) => walk(inner, path, false, depth + 1));
			else if (["$defs", "definitions", "patternProperties", "dependentSchemas"].includes(key) && isFields(value)) Object.values(value).forEach((inner) => walk(inner, path, false, depth + 1));
			else walk(value, path, false, depth + 1);
		}
	};
	walk(inputSchema, [], true, 0);
	return right ? found : null;
}

/** A value as a header may carry it. */
export function asHeader(value: string): string {
	const plain = /^[\x21-\x7e](?:[\x20-\x7e\t]*[\x21-\x7e])?$/.test(value) && !(value.startsWith("=?base64?") && value.endsWith("?="));
	return plain ? value : `=?base64?${Buffer.from(value, "utf8").toString("base64")}?=`;
}

// --- The web address of a connector ---------------------------------------------

/**
 * Sign-ins being renewed, or renewed a moment ago. Most services take the word for renewing only once. After it ran out,
 * calls at the same time, in one chat or in two rooms, each asked with it: the first was given a new sign-in, the others
 * were refused, and the library then threw the new one away. All of them get the first one's answer. So does a call that
 * was refused before that and only then comes to renew: it finds the new word, and using it would end the new sign-in.
 */
interface Renewal { /** The word it was asked with, or gave. */ word: string | null; answer: Promise<{ status: number; headers: Headers; said: string; given: Fields }> }
const renewals = new Map<string, Renewal>();
const RENEWED_KEPT_MS = 30_000;
/** How long a new sign-in may take from its answer until it is saved. */
const SAVED_MS = 1_000;
/** What connectors turned down lately, as it stood in the header: nobody gets such a sign-in from here again. */
const turnedDown = new Set<string>();
const bearer = (signIn: unknown): string => `Bearer ${String(signIn)}`;

/** Every request to a connector goes out here, so that no refusal is missed. */
async function reach(url: string | URL, init?: RequestInit): Promise<Response> {
	const response = await fetch(url, init);
	const sent = response.status === 401 ? new Headers(init?.headers).get("authorization") : null;
	if (sent && !turnedDown.has(sent)) {
		turnedDown.add(sent);
		setTimeout(() => turnedDown.delete(sent), RENEWED_KEPT_MS).unref?.();
	}
	return response;
}

function keepRenewal(key: string, renewal: Renewal, ms?: number): void {
	const forget = () => { if (renewals.get(key) === renewal) renewals.delete(key); };
	renewals.set(key, renewal);
	if (ms !== undefined) setTimeout(forget, ms).unref?.();
	else renewal.answer.then(({ status }) => { if (status === 200) setTimeout(forget, RENEWED_KEPT_MS).unref?.(); else forget(); }, forget);
}

async function renewedOnce(url: string | URL, init: RequestInit, asked: URLSearchParams): Promise<Response> {
	const keyOf = (body: URLSearchParams) => `${String(url)}\n${String(body)}`;
	const key = keyOf(asked), known = renewals.get(key);
	// Another call may have begun a new one by the time this is known.
	if (known && turnedDown.has(bearer((await known.answer).given.access_token)) && renewals.get(key) === known) renewals.delete(key);
	let renewal = renewals.get(key);
	if (!renewal) {
		// Not under this one's own signal: others wait for it as well.
		const answer = fetch(url, { ...init, signal: AbortSignal.timeout(RENEWED_KEPT_MS) }).then(async (response) => {
			const said = await response.text(), given = response.status === 200 ? fieldsIn(said) : {};
			if (typeof given.refresh_token === "string" && given.refresh_token !== asked.get("refresh_token")) {
				const next = new URLSearchParams(asked);
				next.set("refresh_token", given.refresh_token);
				keepRenewal(keyOf(next), { word: given.refresh_token, answer }, RENEWED_KEPT_MS);
			}
			return { status: response.status, headers: response.headers, said, given };
		});
		renewal = { word: asked.get("refresh_token"), answer };
		keepRenewal(key, renewal);
	}
	const { status, headers, said } = await renewal.answer;
	return new Response(said || null, { status, headers });
}

function fieldsIn(text: string): Fields {
	try {
		const fields: unknown = JSON.parse(text);
		return isFields(fields) ? fields : {};
	} catch {
		return {};
	}
}

/** What the requests to one web address share between the library's transport, which sends them, and `EitherVersion`. */
class WebLink {
	readonly tools = new Map<string, HeaderValue[]>();
	/** Told when the answer to a request has ended, with or without its result. */
	ended?: (id: Id) => void;
	/** Told when the connector doesn't know this connection any more, as after it was started anew. */
	lost?: () => void;
	private readonly open = new Map<Id, AbortController>();

	constructor(readonly signIn?: StreamableHTTPClientTransportOptions["authProvider"]) {}

	/** Closing its answer is how a request is taken back in the new version. */
	stop(id: Id): void {
		this.open.get(id)?.abort();
		this.open.delete(id);
	}

	readonly fetch = async (url: string | URL, init?: RequestInit): Promise<Response> => {
		if (init?.method === "POST" && init.body instanceof URLSearchParams && init.body.get("grant_type") === "refresh_token") return renewedOnce(url, init, init.body);
		const asked = init?.method === "POST" && typeof init.body === "string" ? requestIn(init.body) : null;
		if (!asked) return reach(url, init);
		return asked.newest ? this.fetchNewest(asked.request, url, init!) : this.fetchOlder(asked.request.id, url, init!);
	};

	/** Another call may have renewed the sign-in since this one went out, or is just doing it: then it goes once more with that. A 401 has done nothing. */
	private async fetchSigned(url: string | URL, init: RequestInit): Promise<Response> {
		const response = await reach(url, init);
		if (response.status !== 401 || !this.signIn) return response;
		const headers = new Headers(init.headers), sent = headers.get("authorization");
		let now = await this.signIn.tokens();
		if (sent && now?.refresh_token && sent === bearer(now.access_token)) {
			const word = now.refresh_token, renewal = [...renewals.values()].find((one) => one.word === word);
			const given = (await renewal?.answer.catch(() => null))?.given.access_token;
			// Its answer is there a moment before it is saved.
			for (const end = Date.now() + SAVED_MS; given && sent !== bearer(given) && sent === bearer(now?.access_token) && Date.now() < end; now = await this.signIn.tokens()) await new Promise((resolve) => setTimeout(resolve, 10));
		}
		if (!sent || !now || sent === bearer(now.access_token)) return response;
		await response.body?.cancel();
		headers.set("authorization", bearer(now.access_token));
		return reach(url, { ...init, headers });
	}

	private async fetchOlder(id: Id, url: string | URL, init: RequestInit): Promise<Response> {
		const response = await this.fetchSigned(url, init);
		// The library's words for a failure leave the status out, and it says whether the work may have been done.
		if (response.status >= 500 || response.status === 408) return new Response(`HTTP ${response.status}. ${await response.text().catch(() => "")}`, { status: response.status, headers: response.headers });
		if ((response.status === 404 || response.status === 400) && new Headers(init.headers).has("mcp-session-id")) {
			const said = await response.text().catch(() => "");
			const lost = response.status === 404 || /session/i.test(said);
			// Once this request has its answer, which isn't that the connection was closed.
			if (lost) setTimeout(() => this.lost?.(), 20).unref?.();
			return new Response(lost ? "The connector no longer knows this connection, so nothing was done. The next call connects anew." : said, { status: response.status, headers: response.headers });
		}
		if (!response.body || !/^text\/event-stream\b/i.test(response.headers.get("content-type") ?? "")) return response;
		// An answer whose events have ids can be gone on with where it broke off, and the library does that.
		let goesOn = false, last = "\n";
		const text = new TextDecoder();
		return watched(response, () => { if (!goesOn) this.ended?.(id); }, (piece) => {
			if (goesOn) return;
			last += text.decode(piece, { stream: true });
			goesOn = /[\r\n]id:/.test(last);
			last = last.slice(-3);
		});
	}

	private async fetchNewest(request: Request, url: string | URL, init: RequestInit): Promise<Response> {
		const { id, method, params = {} } = request;
		const headers = new Headers(init.headers);
		headers.set("MCP-Protocol-Version", NEWEST_VERSION);
		headers.set("Mcp-Method", method);
		headers.delete("mcp-session-id");
		const name = method === "resources/read" ? params.uri : method === "tools/call" || method === "prompts/get" ? params.name : undefined;
		if (typeof name === "string") headers.set("Mcp-Name", asHeader(name));
		for (const { header, path } of (method === "tools/call" && this.tools.get(String(name))) || []) {
			const value = path.reduce<unknown>((at, key) => (isFields(at) && Object.hasOwn(at, key) ? at[key] : undefined), params.arguments);
			if (["string", "number", "boolean"].includes(typeof value)) headers.set(header, asHeader(String(value)));
		}
		const stopped = new AbortController();
		this.open.set(id, stopped);
		let response: Response;
		try {
			response = await this.fetchSigned(url, { ...init, headers, signal: init.signal ? AbortSignal.any([init.signal, stopped.signal]) : stopped.signal });
		} catch (error) {
			this.open.delete(id);
			throw error;
		}
		// The new version tells its own errors with an HTTP status beside them; the library would see the status alone.
		if (response.status === 400 || response.status === 404) {
			this.open.delete(id);
			const said = await response.text();
			const error = errorIn(said);
			if (error) return Response.json({ jsonrpc: "2.0", id, error });
			return new Response(said, { status: response.status, statusText: response.statusText, headers: response.headers });
		}
		return watched(response, () => { this.open.delete(id); this.ended?.(id); });
	}
}

/** The same answer, and word of its end, a moment later so that what came last has been read. */
function watched(response: Response, ended: () => void, seen?: (piece: Uint8Array) => void): Response {
	if (!response.body) return response;
	const reader = response.body.getReader();
	const over = () => { setTimeout(ended, 20).unref?.(); };
	const body = new ReadableStream<Uint8Array>({
		pull: async (controller) => {
			try {
				const { value, done } = await reader.read();
				if (!done) {
					seen?.(value);
					return controller.enqueue(value);
				}
				over();
				controller.close();
			} catch (error) {
				over();
				controller.error(error);
			}
		},
		cancel: (reason) => { over(); return reader.cancel(reason); },
	});
	return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
}

function requestIn(body: string): { request: Request; newest: boolean } | null {
	try {
		const request = JSON.parse(body) as Request;
		const newest = isFields(request.params?._meta) && request.params._meta[`${ABOUT}protocolVersion`] === NEWEST_VERSION;
		return newest || (typeof request.method === "string" && request.id !== undefined) ? { request, newest } : null;
	} catch {
		return null;
	}
}

function errorIn(body: string): Answer["error"] | null {
	try {
		const { error } = JSON.parse(body) as Answer;
		return isFields(error) && Number.isInteger(error.code) && typeof error.message === "string" ? error : null;
	} catch {
		return null;
	}
}

const links = new WeakMap<Transport, WebLink>();

/** The library's own way to a web address, able to carry the new version too. */
export function webTransport(url: URL, options: StreamableHTTPClientTransportOptions): StreamableHTTPClientTransport {
	const link = new WebLink(options.authProvider);
	const transport = new StreamableHTTPClientTransport(url, { ...options, fetch: link.fetch });
	links.set(transport as Transport, link);
	return transport;
}

// --- Answers put right ------------------------------------------------------------

type Shape = { safeParse(value: unknown): { success: boolean } };
const fits = (shape: Shape, value: unknown): boolean => shape.safeParse(value).success;

/** A tool as the library takes it, or null when nothing can be called by it. A mark that isn't true or false is no mark, so such a tool asks first. */
function mendedTool(tool: unknown): Fields | null {
	if (!isFields(tool)) return null;
	// The shape of its results isn't needed, and the library would turn away an answer that differs from it.
	const { outputSchema: _, ...rest } = tool;
	if (fits(ToolSchema, rest)) return rest;
	const schema = isFields(rest.inputSchema) ? rest.inputSchema : {};
	const plain: Fields = {
		name: rest.name,
		...(typeof rest.title === "string" ? { title: rest.title } : {}),
		...(typeof rest.description === "string" ? { description: rest.description } : {}),
		inputSchema: { ...schema, type: "object" },
		...(isFields(rest.annotations) ? { annotations: Object.fromEntries(Object.entries(rest.annotations).filter(([key, value]) => (key === "title" ? typeof value === "string" : typeof value === "boolean"))) } : {}),
		...(isFields(rest._meta) ? { _meta: rest._meta } : {}),
	};
	if (fits(ToolSchema, plain)) return plain;
	const bare: Fields = { name: plain.name, ...(plain.description ? { description: plain.description } : {}), inputSchema: { type: "object" } };
	return fits(ToolSchema, bare) ? bare : null;
}

/** Bytes as the library takes them: without the head of an address, line ends or the letters web addresses use. */
const plainBase64 = (data: string): string => data.replace(/^data:[^,]{0,200},/, "").replace(/\s+/g, "").replaceAll("-", "+").replaceAll("_", "/");

function mendedPart(part: unknown): Fields {
	if (typeof part === "string") return { type: "text", text: part };
	if (fits(ContentBlockSchema, part)) return part as Fields;
	if (isFields(part)) {
		const mended: Fields = { ...part };
		if (typeof mended.data === "string") mended.data = plainBase64(mended.data);
		if ((mended.type === "image" || mended.type === "audio") && typeof mended.mimeType !== "string") mended.mimeType = mended.type === "image" ? "image/png" : "audio/mpeg";
		if (isFields(mended.resource)) mended.resource = mendedContents(mended.resource);
		delete mended.annotations;
		if (fits(ContentBlockSchema, mended)) return mended;
	}
	return { type: "text", text: JSON.stringify(part) ?? "" };
}

function mendedContents(contents: unknown): Fields {
	if (!isFields(contents)) return { uri: "", text: JSON.stringify(contents) ?? "" };
	const mended: Fields = { ...contents, uri: typeof contents.uri === "string" ? contents.uri : "" };
	if (typeof mended.blob === "string") mended.blob = plainBase64(mended.blob);
	delete mended.annotations;
	if (!isFields(mended._meta)) delete mended._meta;
	if (typeof mended.mimeType !== "string") delete mended.mimeType;
	return fits(ResourceContentsSchema, mended) && (typeof mended.text === "string" || fits(BlobResourceContentsSchema, mended)) ? mended : { uri: mended.uri, text: JSON.stringify(contents) };
}

const LISTS: Readonly<Record<string, string>> = { "tools/list": "tools", "resources/list": "resources", "prompts/list": "prompts", "resources/read": "contents" };

/** Many a connector writes out what it has nothing for: null where there is no next page, or none of what was asked for. */
function withoutEmpty(method: string, { _meta, nextCursor, isError, ...rest }: Fields): Fields {
	const list = LISTS[method];
	return {
		...rest,
		...(list && (rest[list] === null || rest[list] === undefined) ? { [list]: [] } : {}),
		...(isFields(_meta) ? { _meta } : {}),
		...(typeof nextCursor === "string" ? { nextCursor } : {}),
		...(isError === null || isError === undefined ? {} : { isError: isError !== false }),
	};
}

/** The result of `method` with what the library would turn it away for put right. */
export function mendedResult(method: string, given: Fields): Fields {
	const result = withoutEmpty(method, given);
	if (method === "tools/list" && Array.isArray(result.tools)) return { ...result, tools: result.tools.map(mendedTool).filter((tool) => tool !== null) };
	if (method === "resources/list" && Array.isArray(result.resources)) return { ...result, resources: result.resources.filter((one) => fits(ResourceSchema, one)) };
	if (method === "prompts/list" && Array.isArray(result.prompts)) return { ...result, prompts: result.prompts.filter((one) => fits(PromptSchema, one)) };
	if (method === "resources/read" && Array.isArray(result.contents)) return { ...result, contents: result.contents.map((one) => (fits(ResourceContentsSchema, one) && isFields(one) && typeof one.text === "string" && typeof one.blob !== "string" ? one : mendedContents(one))) };
	if (method !== "tools/call") return result;
	const { content, structuredContent, ...rest } = result;
	return {
		...rest,
		content: (Array.isArray(content) ? content : content === undefined || content === null ? [] : [content]).map(mendedPart),
		// Only an object is data here; anything else would turn the answer away.
		...(isFields(structuredContent) ? { structuredContent } : structuredContent === undefined || structuredContent === null ? {} : { structuredContent: { result: structuredContent } }),
	};
}

// --- Both versions -------------------------------------------------------------------

/** A request of the library's on its way: under which id it went out last, and how often. */
interface Sent { request: Request; options?: TransportSendOptions; rounds: number; listedAgain?: true; over?: true }

class EitherVersion implements Transport {
	onclose?: () => void;
	onerror?: (error: Error) => void;
	onmessage?: Transport["onmessage"];
	/** Set once the connector turned out to speak the new version alone. */
	private newest?: { about: Fields; capabilities: Fields };
	/** By the id each stands under with the connector. */
	private readonly sent = new Map<Id, Sent>();
	/** Every request in the new version without its answer yet, also while it waits here to be sent again and stands in `sent` under no id. */
	private readonly unfinished = new Set<Sent>();
	/** Requests of this file's own, which the library never sees. */
	private readonly own = new Map<Id, (answer: Answer) => void>();
	/** What the library was asked for the connector, by the id it was asked under. */
	private readonly asked = new Map<Id, { of: Sent; answer: (answer: Answer) => void }>();
	private readonly link: WebLink | undefined;
	private count = 0;
	private closed = false;
	private listening?: { id: Id; since: number; timer?: NodeJS.Timeout };
	private listenAgainMs = LISTEN_AGAIN_MS.first;

	constructor(private readonly inner: Transport) {
		this.link = links.get(inner);
		if (this.link) {
			this.link.ended = (id) => this.endedWithout(id);
			this.link.lost = () => void this.close().catch(() => {});
		}
	}

	get sessionId(): string | undefined { return this.inner.sessionId; }

	setProtocolVersion(version: string): void {
		if (!this.newest) this.inner.setProtocolVersion?.(version);
	}

	async start(): Promise<void> {
		// Whoever watches the program itself goes on hearing of what it writes beside the protocol.
		const watching = this.inner.onerror;
		this.inner.onerror = (error) => { watching?.(error); this.onerror?.(error); };
		this.inner.onclose = () => { this.end(); this.onclose?.(); };
		this.inner.onmessage = (message, extra) => this.take(message as Request | Answer, extra);
		await this.inner.start();
	}

	async close(): Promise<void> {
		this.end();
		await this.inner.close();
	}

	private end(): void {
		this.closed = true;
		clearTimeout(this.listening?.timer);
		for (const answer of this.own.values()) answer({ jsonrpc: "2.0", id: 0, error: { code: -32000, message: "Connection closed" } });
		this.own.clear();
		this.unfinished.clear();
	}

	async send(message: JSONRPCMessage, options?: TransportSendOptions): Promise<void> {
		try {
			await this.pass(message, options);
		} catch (error) {
			// Once turned down with a new sign-in, the library's transport renews none any more: the next call connects anew.
			if ((error as { code?: unknown }).code === 401 && this.link?.signIn) setTimeout(() => this.link?.lost?.(), 20).unref?.();
			throw error;
		}
	}

	private async pass(message: JSONRPCMessage, options?: TransportSendOptions): Promise<void> {
		const { method, id } = message as Partial<Request>;
		if (method === undefined) {
			const asked = this.asked.get(id!);
			if (!asked) return this.inner.send(message, options);
			this.asked.delete(id!);
			return asked.answer(message as Answer);
		}
		if (method === "initialize") return this.begin(message as Request, options);
		if (!this.newest) {
			if (id !== undefined) this.sent.set(id, { request: message as Request, options, rounds: 0 });
			else if (method === "notifications/cancelled") this.sent.delete((message as Request).params?.requestId as Id);
			return this.inner.send(message, options);
		}
		if (id !== undefined) return this.ask({ request: message as Request, options, rounds: 0 }, id);
		if (method === "notifications/initialized") return this.listen();
		if (method === "notifications/cancelled") this.takeBack((message as Request).params?.requestId as Id);
		// The new version has no other word from the app that isn't a request.
	}

	private deliver(message: Request | Answer, extra?: Parameters<NonNullable<Transport["onmessage"]>>[1]): void {
		this.onmessage?.(message as JSONRPCMessage, extra);
	}

	private take(message: Request | Answer, extra?: Parameters<NonNullable<Transport["onmessage"]>>[1]): void {
		if ("method" in message) {
			if (message.method === "notifications/subscriptions/acknowledged") return;
			return this.deliver(message, extra);
		}
		const own = this.own.get(message.id);
		if (own) {
			this.own.delete(message.id);
			return own(message);
		}
		const sent = this.sent.get(message.id);
		if (!sent) return this.deliver(message, extra);
		this.sent.delete(message.id);
		if (sent.over) return;
		if (this.newest && message.error?.code === HEADERS_DIFFER && sent.request.method === "tools/call" && this.link && !sent.listedAgain) return void this.sendWithNewHeaders(sent);
		if (this.newest && message.result?.resultType === "input_required") return void this.provide(sent, message.result);
		this.unfinished.delete(sent);
		if (!message.result) return this.deliver({ ...message, id: sent.request.id }, extra);
		if (this.newest && this.link && sent.request.method === "tools/list") message.result = this.withoutWrongHeaders(message.result);
		this.deliver({ jsonrpc: "2.0", id: sent.request.id, result: mendedResult(sent.request.method, message.result) }, extra);
	}

	// --- The opening ---

	private async begin(request: Request, options?: TransportSendOptions): Promise<void> {
		const answered = new Promise<Answer>((resolve) => this.own.set(request.id, resolve));
		void answered.then(async (answer) => {
			if (!answer.error || this.closed || !(await this.speaksNewest(request))) this.deliver({ ...answer, id: request.id });
		});
		try {
			await this.inner.send(request as JSONRPCMessage, options);
		} catch (error) {
			this.own.delete(request.id);
			// A server that is there and takes no such request. One that wants a sign-in or can't be reached says that itself.
			if (![400, 404, 405, 406, 415, 422].includes(Number((error as { code?: unknown }).code)) || !(await this.speaksNewest(request))) throw error;
		}
	}

	/** Asks in the new version who it is; when it answers, the library gets that as the answer to its opening. */
	private async speaksNewest(opening: Request): Promise<boolean> {
		const about = {
			[`${ABOUT}protocolVersion`]: NEWEST_VERSION,
			[`${ABOUT}clientInfo`]: opening.params?.clientInfo ?? { name: "exxperts", version: "1.0.0" },
			[`${ABOUT}clientCapabilities`]: opening.params?.capabilities ?? {},
		};
		const { result } = await this.request("server/discover", {}, about, DISCOVER_MS);
		if (!result || !isFields(result.capabilities) || !Array.isArray(result.supportedVersions) || !result.supportedVersions.includes(NEWEST_VERSION)) return false;
		this.newest = { about, capabilities: result.capabilities };
		const told = isFields(result._meta) ? result._meta[`${ABOUT}serverInfo`] : undefined;
		const serverInfo = isFields(told) && typeof told.name === "string" ? { ...told, version: String(told.version ?? "") } : { name: "", version: "" };
		this.deliver({ jsonrpc: "2.0", id: opening.id, result: { protocolVersion: LATEST_PROTOCOL_VERSION, capabilities: result.capabilities, serverInfo, ...(typeof result.instructions === "string" ? { instructions: result.instructions } : {}) } });
		return true;
	}

	/** A request of this file's own. Whatever goes wrong comes back as an error, never thrown. */
	private request(method: string, params: Fields, about: Fields, ms: number): Promise<Answer> {
		const id = this.newId();
		return new Promise<Answer>((resolve) => {
			const failed = (message: string) => { this.own.delete(id); clearTimeout(timer); resolve({ jsonrpc: "2.0", id, error: { code: -32000, message } }); };
			const timer = setTimeout(() => { this.link?.stop(id); failed("No answer"); }, ms);
			this.own.set(id, (answer) => { clearTimeout(timer); resolve(answer); });
			this.inner.send({ jsonrpc: "2.0", id, method, params: { ...params, _meta: about } }).catch((error: unknown) => failed(error instanceof Error ? error.message : String(error)));
		});
	}

	private newId(): string {
		this.count += 1;
		return `exxperts-${this.count}`;
	}

	// --- Requests in the new version ---

	private async ask(sent: Sent, id: Id, more: Fields = {}): Promise<void> {
		const params = sent.request.params ?? {};
		this.sent.set(id, sent);
		this.unfinished.add(sent);
		await this.inner.send({ jsonrpc: "2.0", id, method: sent.request.method, params: { ...params, ...more, _meta: { ...(isFields(params._meta) ? params._meta : {}), ...this.newest!.about } } } as JSONRPCMessage, sent.options);
	}

	/** The same request once more, under an id of its own, as the protocol wants it. */
	private async askAgain(sent: Sent, more?: Fields): Promise<void> {
		if (sent.over || this.closed) return;
		await this.ask(sent, this.newId(), more).catch((error: unknown) => this.fail(sent, error instanceof Error ? error.message : String(error)));
	}

	private fail(sent: Sent, message: string): void {
		for (const [id, one] of this.sent) if (one === sent) this.sent.delete(id);
		this.unfinished.delete(sent);
		if (!sent.over) this.deliver({ jsonrpc: "2.0", id: sent.request.id, error: { code: -32000, message } });
		sent.over = true;
	}

	/** The connector needs something of the person first: the library asks, as for a question in the older version, and the reply goes along. */
	private async provide(sent: Sent, result: Fields): Promise<void> {
		sent.rounds += 1;
		if (sent.rounds > MOST_ROUNDS) return this.fail(sent, "The connector kept asking for more and never finished.");
		const responses: Fields = {};
		const requests = Object.entries(isFields(result.inputRequests) ? result.inputRequests : {}).filter((one): one is [string, Fields] => isFields(one[1]) && typeof one[1].method === "string");
		for (const [key, wanted] of requests) {
			const params = isFields(wanted.params) ? { ...wanted.params } : {};
			// The older version names each web page it sends the person to.
			if (wanted.method === "elicitation/create" && params.mode === "url") params.elicitationId ??= randomUUID();
			const id = this.newId();
			const answer = await new Promise<Answer>((resolve) => {
				this.asked.set(id, { of: sent, answer: resolve });
				this.deliver({ jsonrpc: "2.0", id, method: String(wanted.method), params });
			});
			if (sent.over) return;
			if (!answer.result) return this.fail(sent, `The connector asked for something it can't have here (${String(wanted.method)}).`);
			responses[key] = answer.result;
		}
		// Only its own state comes back: it wants to be asked again in a moment.
		if (requests.length === 0) await new Promise<void>((resolve) => setTimeout(resolve, Math.min(5_000, 500 * sent.rounds)));
		await this.askAgain(sent, { ...(requests.length > 0 ? { inputResponses: responses } : {}), ...(result.requestState !== undefined ? { requestState: result.requestState } : {}) });
	}

	/** Stopped, or out of time: wherever the request stands now, nothing more of it goes out. */
	private takeBack(requestId: Id): void {
		for (const sent of [...this.unfinished].filter((one) => one.request.id === requestId)) {
			sent.over = true;
			this.unfinished.delete(sent);
			for (const [id, asked] of this.asked) {
				if (asked.of !== sent) continue;
				this.asked.delete(id);
				this.deliver({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: id } } as unknown as Request);
				asked.answer({ jsonrpc: "2.0", id });
			}
			for (const [id, one] of this.sent) {
				if (one !== sent) continue;
				this.sent.delete(id);
				if (this.link) this.link.stop(id);
				else void this.inner.send({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: id, _meta: this.newest!.about } }).catch(() => {});
			}
		}
	}

	/** Its answer ended and brought no result: without this the request would wait for its time limit. */
	private endedWithout(id: Id): void {
		if (this.listening?.id === id) return this.listenLater();
		const sent = this.sent.get(id);
		if (sent) this.fail(sent, "The connector ended the connection before it answered.");
		this.own.get(id)?.({ jsonrpc: "2.0", id, error: { code: -32000, message: "No answer" } });
		this.own.delete(id);
	}

	// --- Tools with values in headers ---

	private withoutWrongHeaders(result: Fields): Fields {
		if (!Array.isArray(result.tools)) return result;
		return { ...result, tools: result.tools.filter((tool: unknown) => {
			if (!isFields(tool)) return false;
			const values = headerValues(tool.inputSchema);
			if (values) this.link!.tools.set(String(tool.name), values);
			else console.warn(`[connectors] a connector's tool is left out: "${String(tool.name).slice(0, 80)}" asks for headers the protocol doesn't allow`);
			return values !== null;
		}) };
	}

	/** A tool may want other headers since it was listed: it is listed again, and the call sent once more. */
	private async sendWithNewHeaders(sent: Sent): Promise<void> {
		sent.listedAgain = true;
		let cursor: unknown;
		for (let pages = 0; pages < 20; pages += 1) {
			const { result } = await this.request("tools/list", cursor === undefined ? {} : { cursor }, this.newest!.about, DISCOVER_MS);
			if (!result) break;
			this.withoutWrongHeaders(result);
			cursor = result.nextCursor;
			if (typeof cursor !== "string") break;
		}
		await this.askAgain(sent);
	}

	// --- Word of a changed list ---

	private async listen(): Promise<void> {
		const { tools, resources } = this.newest!.capabilities;
		const wanted = { ...(isFields(tools) && tools.listChanged ? { toolsListChanged: true } : {}), ...(isFields(resources) && resources.listChanged ? { resourcesListChanged: true } : {}) };
		if (this.closed || Object.keys(wanted).length === 0) return;
		const id = this.newId();
		this.listening = { id, since: Date.now() };
		// An error means it doesn't tell; a result, that it ended this stream and may be asked again.
		this.own.set(id, (answer) => { if (answer.error) this.listening = undefined; else this.listenLater(); });
		// Not waited for: its answer lasts as long as the connection.
		void this.inner.send({ jsonrpc: "2.0", id, method: "subscriptions/listen", params: { notifications: wanted, _meta: this.newest!.about } } as JSONRPCMessage).catch((error: unknown) => {
			// Turned away is an answer: it doesn't tell. A line that broke is tried again.
			const status = Number((error as { code?: unknown }).code);
			if (status >= 400 && status < 500) this.listening = undefined;
			else this.listenLater();
		});
	}

	private listenLater(): void {
		const { listening } = this;
		if (this.closed || !listening || listening.timer) return;
		this.own.delete(listening.id);
		this.listenAgainMs = Date.now() - listening.since > 60_000 ? LISTEN_AGAIN_MS.first : Math.min(LISTEN_AGAIN_MS.most, this.listenAgainMs * 2);
		listening.timer = setTimeout(() => void this.listen(), this.listenAgainMs);
		listening.timer.unref?.();
	}
}

/** The library's client, for a connector of either version. */
export class ConnectorClient extends Client {
	override connect(transport: Transport, options?: RequestOptions): Promise<void> {
		return super.connect(new EitherVersion(transport), options);
	}
}
