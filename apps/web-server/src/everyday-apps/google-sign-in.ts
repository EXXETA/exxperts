/**
 * The sign-in with Google, in the person's own browser. They bring a client of
 * their own from Google's console (docs/everyday-apps.md), which only their own
 * account can use. Google sends the answer to an address on this computer that
 * is open for this one sign-in (developers.google.com/identity/protocols/oauth2/native-app).
 * What comes of it is asked for by the window, as the browser is elsewhere.
 */
import { createHash, randomBytes } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { McpAdminError } from "../mcp-admin.js";
import { PLAIN_PAGE_POLICY, plainPage } from "../plain-page.js";
import { isSharedServer } from "../server-hooks.js";
import { type ConnectedApp, connectGoogle, googleClientOf } from "./everyday-connect.js";
import { askForKey, GoogleTrouble } from "./google-calls.mjs";
import { GOOGLE_PART_NAMES, GOOGLE_PARTS, type GooglePart, googlePlaces, googleRights } from "./google-tools.mjs";

const WEB_LINK = "pi-mcp-adapter/web-link.ts" as string;
/** Google's pages take a while the first time: an account to choose, boxes to tick. */
const LIMIT_MS = 15 * 60_000;
const SHOWS_WHO = ["openid", "email"];
const CLOSE_THIS = "You can close this page and go back to exxperts.";

export type GoogleSignIn =
	| { state: "none" }
	| { state: "waiting"; link: string }
	/** Google answered, and the account is being tried. */
	| { state: "trying" }
	| { state: "done"; connected: ConnectedApp; /** What the person left unticked at Google. */ without: string[] }
	| { state: "failed"; line: string };

/** The one there is: the app is one person's, and a second start takes the first one's place. */
let now: { attempt: string; is: GoogleSignIn; end: () => void } = { attempt: "", is: { state: "none" }, end: () => {} };
/** One that was begun: its window asks for it by `attempt`, so what another window's sign-in connects never counts for its room. */
export type BegunGoogleSignIn = GoogleSignIn & { attempt: string };
const nowOf = (attempt: string | undefined): GoogleSignIn => (attempt === undefined || attempt === now.attempt ? now.is : { state: "none" });

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");
const listed = (words: string[]): string => (words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words.at(-1)}` : words[0] ?? "");
const partNames = (parts: readonly GooglePart[]): string[] => parts.map((part) => GOOGLE_PARTS[part].name);

/** `attempt`: only this one, or none where another took its place. */
export const googleSignInNow = (attempt?: string): GoogleSignIn => nowOf(attempt);

/** Opens Google's page, or gives the link where no browser opens. `renew`: a connected account, whose saved client is used again. */
export async function startGoogleSignIn(input: Record<string, unknown>): Promise<BegunGoogleSignIn> {
	if (isSharedServer()) throw new McpAdminError("Not found.", 404);
	const renew = text(input.renew);
	const before = renew ? await googleClientOf(renew) : null;
	const clientId = before?.clientId ?? text(input.clientId);
	const clientSecret = before?.clientSecret ?? text(input.clientSecret);
	if (!/^[\w-]+\.apps\.googleusercontent\.com$/.test(clientId)) throw new McpAdminError("Paste the client ID. It ends with .apps.googleusercontent.com.");
	if (!clientSecret || /\s/.test(clientSecret)) throw new McpAdminError("Paste the client secret. It usually starts with GOCSPX-.");
	const wanted = GOOGLE_PART_NAMES.filter((part) => Array.isArray(input.parts) && input.parts.includes(part));
	if (wanted.length === 0) throw new McpAdminError("Choose at least one thing rooms may use.");
	const may = input.may === "write" ? "write" : "read";

	now.end();
	const standIn = text(process.env.EXXPERTS_GOOGLE_STAND_IN) || undefined;
	const places = googlePlaces(standIn);
	const state = randomBytes(24).toString("base64url"), verifier = randomBytes(48).toString("base64url");
	const mine: typeof now = { attempt: randomBytes(12).toString("base64url"), is: { state: "none" }, end: () => {} };
	const server = http.createServer();
	await new Promise<void>((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
	const back = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	const over = (is: GoogleSignIn) => {
		clearTimeout(limit);
		server.close();
		mine.is = is;
	};
	const limit = setTimeout(() => over({ state: "failed", line: "Nothing came back from Google. Try again, and finish on Google's page." }), LIMIT_MS);
	limit.unref();
	mine.end = () => over({ state: "none" });

	server.on("request", (req, res) => {
		const answer = new URL(req.url ?? "/", back).searchParams;
		const say = (status: number, heading: string, ...lines: string[]) => res.writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer", "content-security-policy": PLAIN_PAGE_POLICY, connection: "close" }).end(plainPage({ heading, lines }));
		// Anything on this computer can ask here: only the answer to this sign-in counts, and only once.
		if (req.method !== "GET" || answer.get("state") !== state || mine.is.state !== "waiting") return void say(404, "There is nothing here");
		const code = answer.get("code");
		if (!code) {
			say(200, "Google wasn't connected", CLOSE_THIS);
			return over(answer.get("error") === "access_denied" ? { state: "failed", line: "You said no on Google's page, so nothing was connected." } : { state: "failed", line: "Google didn't finish the sign-in. Try again." });
		}
		say(200, "Thank you", CLOSE_THIS);
		over({ state: "trying" });
		void finish(code).then((is) => { mine.is = is; }, (error: unknown) => {
			mine.is = { state: "failed", line: error instanceof GoogleTrouble && error.why !== "password" ? error.detail : error instanceof McpAdminError ? error.message : "Google didn't finish the sign-in. Try again." };
		});
	});

	async function finish(code: string): Promise<GoogleSignIn> {
		const keys = await askForKey(places, { grant_type: "authorization_code", code, client_id: clientId, client_secret: clientSecret, code_verifier: verifier, redirect_uri: back });
		const email = emailIn(keys.id_token);
		if (!keys.refresh_token || !email) return { state: "failed", line: "Google didn't finish the sign-in. Try again." };
		if (before && before.email !== email) return { state: "failed", line: `You signed in as ${email}, but this is the connection of ${before.email}. Try again with that account.` };
		const given = new Set(String(keys.scope ?? "").split(/\s+/));
		const parts = wanted.filter((part) => googleRights(part, may).every((right) => given.has(right)));
		if (parts.length === 0) return { state: "failed", line: "On Google's page nothing was ticked for exxperts to use. Try again and tick the boxes there." };
		const connected = await connectGoogle({ email, clientId, clientSecret, refreshToken: keys.refresh_token, parts, may, standIn });
		// The window names them.
		const shut = connected.ok && Array.isArray(connected.summary.shut) ? connected.summary.shut : [];
		if (connected.ok) return { state: "done", connected: { ...connected, summary: { ...connected.summary, shut: partNames(parts.filter((part) => shut.includes(part))) } }, without: partNames(wanted.filter((part) => !parts.includes(part))) };
		return { state: "failed", line: connected.why === "not-allowed" ? `Google keeps ${listed(partNames(parts))} shut for this account. With a work or school account, its admin decides that.` : connected.detail || "Google didn't let exxperts in. Try again." };
	}

	const link = new URL(places.authorize);
	link.search = new URLSearchParams({
		client_id: clientId,
		redirect_uri: back,
		response_type: "code",
		scope: [...SHOWS_WHO, ...wanted.flatMap((part) => googleRights(part, may))].join(" "),
		state,
		code_challenge: createHash("sha256").update(verifier).digest("base64url"),
		code_challenge_method: "S256",
		// A key that lasts comes only with both of these.
		access_type: "offline",
		prompt: "consent",
		...(before ? { login_hint: before.email } : {}),
	}).toString();
	mine.is = { state: "waiting", link: link.href };
	// Another may have begun while this one got ready.
	now.end();
	now = mine;
	// Where none opens, the window shows the link.
	await import(WEB_LINK).then(({ openWebLink }) => openWebLink(link.href)).catch(() => undefined);
	return { ...mine.is, attempt: mine.attempt };
}

/** Whose account it is. The token came straight from Google over its own connection, so its signature says nothing more. */
function emailIn(token: unknown): string | null {
	try {
		const { email } = JSON.parse(Buffer.from(String(token).split(".")[1] ?? "", "base64url").toString("utf8"));
		return typeof email === "string" && /^[^\s@]+@[^\s@]+$/.test(email) ? email : null;
	} catch {
		return null;
	}
}
