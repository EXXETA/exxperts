import { apiFetch, serverSentence } from "../api";
import { fetchMcpServerLoginState, McpRequestError, startMcpServerLogin, testMcpServer } from "../mcp-api";
import type { ConnectAnswer, ConnectedApp, ConnectFailure, EverydayAccount, FoundMail, NotConnected, RoomReader } from "../../../web-server/src/everyday-apps/everyday-connect";
import type { BegunGoogleSignIn, GoogleSignIn } from "../../../web-server/src/everyday-apps/google-sign-in";
import type { GooglePart } from "../../../web-server/src/everyday-apps/google-tools.mjs";
import type { BegunMicrosoftSignIn, ItAgrees, MicrosoftSignIn } from "../../../web-server/src/everyday-apps/microsoft-sign-in";
import type { MicrosoftKind, MicrosoftPart } from "../../../web-server/src/everyday-apps/microsoft-tools.mjs";
import type { RoomDid, RoomsDid } from "../../../web-server/src/everyday-apps/rooms-did";
import type { MailServers } from "../../../web-server/src/everyday-apps/providers";
import { said } from "../words";

export type { ConnectAnswer, ConnectedApp, ConnectFailure, EverydayAccount, FoundMail, ItAgrees, MailServers, NotConnected, RoomReader };
export type { RoomDid, RoomsDid };
export type May = "read" | "write";
/** How many days back a room may read; 0 is everything. */
export type Reach = 30 | 365 | 0;

/** A password goes in the request's body only: an address would keep it in the browser's history and a proxy's log. */
async function send<T>(method: "GET" | "POST" | "PUT", path: string, body: unknown, failed: string): Promise<T> {
	const response = await apiFetch(path, body === undefined ? { method } : { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
	const answer = await response.json().catch(() => null) as { error?: unknown } | null;
	if (!response.ok) throw new McpRequestError(serverSentence(answer) ?? failed, response.status);
	return answer as T;
}

const CONNECT_FAILED = "That didn't go through. Try again.";

export const fetchEverydayAccounts = () => send<{ accounts: EverydayAccount[] }>("GET", "/api/everyday-apps", undefined, "Couldn't load your apps.");
export const fetchRoomsDid = (name: string) => send<RoomsDid>("GET", `/api/everyday-apps/${encodeURIComponent(name)}/did`, undefined, "Couldn't load what your rooms did.");
export const findMail = (address: string) => send<FoundMail>("POST", "/api/everyday-apps/find-mail", { address }, "Couldn't look up this address. Try again.");
export const connectMail = (body: { address: string; password: string; provider?: string; servers?: MailServers; /** The servers' names the person was shown and went on with. */ agreed?: string[]; user?: string; may: May; reachDays: Reach }) => send<ConnectAnswer>("POST", "/api/everyday-apps/mail", body, CONNECT_FAILED);
export const connectCalendar = (body: { link: string } | { provider?: string; server?: string; user: string; password: string; may: May }) => send<ConnectAnswer>("POST", "/api/everyday-apps/calendar", body, CONNECT_FAILED);
export const connectSlack = (token: string) => send<ConnectAnswer>("POST", "/api/everyday-apps/slack", { token }, CONNECT_FAILED);
/** Opens Google's page in the browser. `renew`: a connected account, by its connector's name, whose client ID and secret the app has. */
export const startGoogleSignIn = (body: ({ clientId: string; clientSecret: string } | { renew: string }) & { parts: readonly GooglePart[]; may: May }) => send<BegunGoogleSignIn>("POST", "/api/everyday-apps/google", body, CONNECT_FAILED);
/** `attempt`: the sign-in this window began, never one of another window. */
export const fetchGoogleSignIn = (attempt: string) => send<GoogleSignIn>("GET", `/api/everyday-apps/google?attempt=${encodeURIComponent(attempt)}`, undefined, CONNECT_FAILED);
/** Opens Microsoft's page in the browser. Without a client ID it goes by the app Exxperts is there. */
export const startMicrosoftSignIn = (body: ({ holder: MicrosoftKind; clientId?: string; directory?: string } | { renew: string }) & { parts: readonly MicrosoftPart[]; may: May }) => send<BegunMicrosoftSignIn>("POST", "/api/everyday-apps/microsoft", body, CONNECT_FAILED);
/** `registered`: whether Exxperts is known at Microsoft. `attempt`: the sign-in this window began, never one of another window. */
export const fetchMicrosoftSignIn = (attempt?: string) => send<MicrosoftSignIn & { registered: boolean }>("GET", `/api/everyday-apps/microsoft${attempt === undefined ? "" : `?attempt=${encodeURIComponent(attempt)}`}`, undefined, CONNECT_FAILED);
/** Notion or Linear: added first, then signed in to in the browser. */
export const connectBySignIn = (app: "notion" | "linear") => send<ConnectAnswer>("POST", `/api/everyday-apps/${app}`, {}, CONNECT_FAILED);
export const changeEverydayAccount = (name: string, change: { may?: May; reachDays?: Reach }) => send<EverydayAccount | NotConnected>("PUT", `/api/everyday-apps/${encodeURIComponent(name)}`, change, "Couldn't save the change. Try again.");
export const renewEverydayAccount = (name: string, body: { password?: string; servers?: MailServers; server?: string; link?: string }) => send<ConnectAnswer>("PUT", `/api/everyday-apps/${encodeURIComponent(name)}/sign-in`, body, "link" in body ? "Couldn't save the new link. Try again." : "Couldn't save the new password. Try again.");
export const fetchRoomReader = (roomId: string) => send<RoomReader>("GET", `/api/everyday-apps/reader/${encodeURIComponent(roomId)}`, undefined, "Couldn't look up this room's AI.");

/** Opens the service's own sign-in page and waits for its end; null once signed in, else what went wrong. `gone` ends the wait when the window closes. */
export async function signIn(name: string, gone: () => boolean): Promise<string | null> {
	await startMcpServerLogin(name);
	while (!gone()) {
		await new Promise((resolve) => setTimeout(resolve, 1500));
		const login = await fetchMcpServerLoginState(name);
		if (login.pending) continue;
		if (login.cause) return login.cause === "declined" ? "You closed the sign-in without allowing it." : said(login.detail ?? "") || "The sign-in didn't finish.";
		// Reads its tools, so its page can list what asks. The sign-in is known to work already.
		await testMcpServer(name).catch(() => undefined);
		return null;
	}
	return null;
}
