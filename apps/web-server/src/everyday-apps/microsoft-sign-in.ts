/**
 * The sign-in with Microsoft, in the person's own browser. Microsoft only lets in an app that is registered with it: the
 * one Exxperts has there, or one a person or their company registered themselves (docs/everyday-apps.md). There is no
 * secret in it, so what proves this sign-in is the one it began is a number that never leaves this computer until the end
 * (learn.microsoft.com/entra/identity-platform/v2-oauth2-auth-code-flow). Microsoft sends its answer to an address on this
 * computer that is open for this one sign-in. What comes of it is asked for by the window, as the browser is elsewhere.
 */
import { createHash, randomBytes } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { McpAdminError } from "../mcp-admin.js";
import { isSharedServer } from "../server-hooks.js";
import { type ConnectedApp, connectMicrosoft, microsoftAccountOf } from "./everyday-connect.js";
import { askedRights, askForKey, itHasToAgree, MicrosoftTrouble, NOT_KNOWN, notTheApp, partsGiven } from "./microsoft-calls.mjs";
import { microsoftOffered, ownMicrosoftApp } from "./microsoft-offered.js";
import { isMicrosoftId, MICROSOFT_PARTS, MICROSOFT_RIGHT_WORDS, type MicrosoftKind, type MicrosoftPart, microsoftPartsOf, microsoftPlaces, microsoftRights } from "./microsoft-tools.mjs";

const WEB_LINK = "pi-mcp-adapter/web-link.ts" as string;
/** An account to choose, a code from the phone, and at a company perhaps a word with its IT. */
const LIMIT_MS = 15 * 60_000;
const NOT_FINISHED = "Microsoft didn't finish the sign-in. Try again.";

/** What a company's IT needs to agree: Microsoft's own page for it, and what is asked for. */
export interface ItAgrees { link: string; rights: Array<{ right: string; words: string }> }
export type MicrosoftSignIn =
	| { state: "none" }
	/** `it`: with a work account. Microsoft may stop there without ever coming back here. */
	| { state: "waiting"; link: string; it?: ItAgrees }
	/** Microsoft answered, and the account is being tried. */
	| { state: "trying" }
	| { state: "done"; connected: ConnectedApp; /** What Microsoft didn't give, or this account doesn't have. */ without: string[] }
	| { state: "failed"; line: string; it?: ItAgrees };

/** The one there is: the app is one person's, and a second start takes the first one's place. */
let now: { attempt: string; is: MicrosoftSignIn; end: () => void } = { attempt: "", is: { state: "none" }, end: () => {} };
/** One that was begun: its window asks for it by `attempt`, so what another window's sign-in connects never counts for its room. */
export type BegunMicrosoftSignIn = MicrosoftSignIn & { attempt: string };
const nowOf = (attempt: string | undefined): MicrosoftSignIn => (attempt === undefined || attempt === now.attempt ? now.is : { state: "none" });

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");
const listed = (words: string[]): string => (words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words.at(-1)}` : words[0] ?? "");
const partNames = (parts: readonly MicrosoftPart[]): string[] => parts.map((part) => MICROSOFT_PARTS[part].name);

const page = (words: string): string => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>exxperts</title><style>body{font:17px/1.5 system-ui,sans-serif;display:grid;place-items:center;min-height:90vh;margin:0 24px;text-align:center;color-scheme:light dark}</style><p>${words}</p></html>`;

/** `registered`: Exxperts is known at Microsoft, so nobody needs a registration of their own. `attempt`: only this sign-in, or none where another took its place. */
export const microsoftSignInNow = (attempt?: string): MicrosoftSignIn & { registered: boolean } => ({ ...nowOf(attempt), registered: ownMicrosoftApp() !== null });

/** Opens Microsoft's page, or gives the link where no browser opens. `renew`: a connected account, which stays with the app it was connected through. */
export async function startMicrosoftSignIn(input: Record<string, unknown>): Promise<BegunMicrosoftSignIn> {
	if (isSharedServer()) throw new McpAdminError("Not found.", 404);
	const renew = text(input.renew);
	if (!renew && !microsoftOffered()) throw new McpAdminError("Microsoft can't be connected yet.", 404);
	const before = renew ? await microsoftAccountOf(renew) : null;
	const holder: MicrosoftKind = before?.holder ?? (input.holder === "work" ? "work" : "private");
	const clientId = before?.clientId ?? (text(input.clientId) || ownMicrosoftApp());
	if (!clientId) throw new McpAdminError("Paste the Application ID.");
	if (!isMicrosoftId(clientId)) throw new McpAdminError("Paste the whole Application ID. It looks like 1a2b3c4d-1a2b-1a2b-1a2b-1a2b3c4d5e6f.");
	const typed = text(input.directory);
	if (holder === "work" && typed && !isMicrosoftId(typed)) throw new McpAdminError("Paste the whole Directory ID. It looks like 1a2b3c4d-1a2b-1a2b-1a2b-1a2b3c4d5e6f.");
	const directory = before?.directory ?? (holder === "private" ? "consumers" : typed || "organizations");
	const wanted = microsoftPartsOf(holder).filter((part) => Array.isArray(input.parts) && input.parts.includes(part));
	if (wanted.length === 0) throw new McpAdminError("Choose at least one thing rooms may use.");
	const may = input.may === "write" ? "write" : "read";
	const rights = askedRights(wanted, may);

	now.end();
	const standIn = text(process.env.EXXPERTS_MICROSOFT_STAND_IN) || undefined;
	const places = microsoftPlaces(directory, standIn);
	const state = randomBytes(24).toString("base64url"), verifier = randomBytes(48).toString("base64url");
	const mine: typeof now = { attempt: randomBytes(12).toString("base64url"), is: { state: "none" }, end: () => {} };
	const servers = await openHere();
	const back = `http://localhost:${(servers[0]!.address() as AddressInfo).port}`;

	const agree = new URL(places.agree);
	agree.search = new URLSearchParams({ client_id: clientId, scope: [...new Set(wanted.flatMap((part) => microsoftRights(part, may)))].map((right) => `https://graph.microsoft.com/${right}`).join(" "), redirect_uri: "http://localhost" }).toString();
	const it: { it?: ItAgrees } = holder === "work" ? { it: { link: agree.href, rights: [...new Set(wanted.flatMap((part) => microsoftRights(part, may)))].map((right) => ({ right, words: MICROSOFT_RIGHT_WORDS[right] ?? right })) } } : {};

	const over = (is: MicrosoftSignIn) => {
		clearTimeout(limit);
		for (const server of servers) server.close();
		mine.is = is;
	};
	const limit = setTimeout(() => over({ state: "failed", line: "Nothing came back from Microsoft. Try again, and finish on Microsoft's page.", ...it }), LIMIT_MS);
	limit.unref();
	mine.end = () => over({ state: "none" });

	const onRequest = (req: http.IncomingMessage, res: http.ServerResponse) => {
		const answer = new URL(req.url ?? "/", back).searchParams;
		const say = (status: number, words: string) => res.writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'", connection: "close" }).end(page(words));
		// Anything on this computer can ask here: only the answer to this sign-in counts, and only once.
		if (req.method !== "GET" || answer.get("state") !== state || mine.is.state !== "waiting") return void say(404, "There is nothing here.");
		const code = answer.get("code");
		if (!code) {
			say(200, "Microsoft wasn't connected. You can close this page and go back to exxperts.");
			return over(refused(answer.get("error"), answer.get("error_description")));
		}
		say(200, "Thank you. You can close this page and go back to exxperts.");
		over({ state: "trying" });
		void finish(code).then((is) => { mine.is = is; }, (error: unknown) => {
			mine.is = error instanceof MicrosoftTrouble && error.why === "not-allowed" ? itFirst() : { state: "failed", line: error instanceof MicrosoftTrouble && error.why !== "password" ? error.detail : error instanceof McpAdminError ? error.message : NOT_FINISHED };
		});
	};
	for (const server of servers) server.on("request", onRequest);

	const itFirst = (): MicrosoftSignIn => (holder === "work" ? { state: "failed", line: "Your company's IT has to agree first.", ...it } : { state: "failed", line: NOT_FINISHED });
	function refused(error: string | null, words: string | null): MicrosoftSignIn {
		if (itHasToAgree(error, words)) return itFirst();
		if (notTheApp(error, words)) return { state: "failed", line: NOT_KNOWN };
		return error === "access_denied" ? { state: "failed", line: "You said no on Microsoft's page, so nothing was connected.", ...it } : { state: "failed", line: NOT_FINISHED };
	}

	async function finish(code: string): Promise<MicrosoftSignIn> {
		const keys = await askForKey(places, { grant_type: "authorization_code", client_id: clientId!, code, code_verifier: verifier, redirect_uri: back, scope: rights.join(" ") });
		const who = holderIn(keys.id_token);
		if (!keys.refresh_token || !who) return { state: "failed", line: NOT_FINISHED };
		if (before && before.account !== who.account) return { state: "failed", line: `You signed in as ${who.address}, but this is the connection of ${before.address}. Try again with that account.` };
		const parts = partsGiven(wanted, may, keys.scope);
		if (parts.length === 0) return { state: "failed", line: "Microsoft gave exxperts nothing of what you chose. Try again.", ...it };
		const connected = await connectMicrosoft({ ...who, clientId: clientId!, directory: holder === "work" ? who.account.split(".")[0]! : "consumers", holder, refreshToken: keys.refresh_token, parts, may, standIn });
		if (!connected.ok) return { state: "failed", line: connected.why === "not-allowed" ? `Microsoft keeps ${listed(partNames(parts))} shut for this account.${holder === "work" ? " Your company's IT decides that." : ""}` : connected.detail || "Microsoft didn't let exxperts in. Try again." };
		const shut = Array.isArray(connected.summary.shut) ? connected.summary.shut : [];
		return { state: "done", connected, without: partNames(wanted.filter((part) => !parts.includes(part) || shut.includes(part))) };
	}

	const link = new URL(places.authorize);
	link.search = new URLSearchParams({
		client_id: clientId,
		redirect_uri: back,
		response_type: "code",
		response_mode: "query",
		scope: rights.join(" "),
		state,
		code_challenge: createHash("sha256").update(verifier).digest("base64url"),
		code_challenge_method: "S256",
		// Somebody with two accounts must not get the one the browser happens to be signed in to.
		...(before ? { login_hint: before.user } : { prompt: "select_account" }),
	}).toString();
	mine.is = { state: "waiting", link: link.href, ...it };
	// Another may have begun while this one got ready.
	now.end();
	now = mine;
	// Where none opens, the window shows the link.
	await import(WEB_LINK).then(({ openWebLink }) => openWebLink(link.href)).catch(() => undefined);
	return { ...mine.is, attempt: mine.attempt };
}

/**
 * Open for the answer, on this computer only. Microsoft lets a program take any port there, but only under the name
 * localhost, which a browser may look for at either of its two addresses.
 */
async function openHere(): Promise<http.Server[]> {
	const listen = (host: string, port: number) => new Promise<http.Server>((resolve, reject) => {
		const server = http.createServer();
		server.once("error", reject).listen({ host, port, ipv6Only: host === "::1" }, () => resolve(server));
	});
	const first = await listen("127.0.0.1", 0);
	const second = await listen("::1", (first.address() as AddressInfo).port).catch(() => null);
	return second ? [first, second] : [first];
}

/** Whose account it is, by the two numbers that never change, with its address. The token came straight from Microsoft over its own connection, so its signature says nothing more. */
function holderIn(token: unknown): { account: string; address: string; user: string } | null {
	try {
		const { tid, oid, email, preferred_username: user } = JSON.parse(Buffer.from(String(token).split(".")[1] ?? "", "base64url").toString("utf8"));
		const address = [email, user].find((one): one is string => typeof one === "string" && /^[^\s@<>]+@[^\s@<>]+$/.test(one));
		return isMicrosoftId(tid) && isMicrosoftId(oid) && address ? { account: `${tid}.${oid}`.toLowerCase(), address, user: typeof user === "string" && user ? user : address } : null;
	} catch {
		return null;
	}
}
