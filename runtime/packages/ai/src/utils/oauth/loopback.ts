/**
 * The page a sign-in comes back to: a server on this computer alone, for one
 * answer. For services that take any free port, so two sign-ins, or another
 * program's, never wait for the same one.
 *
 * NOTE: This module uses Node.js http and is only intended for CLI and server use.
 */
import { oauthErrorHtml, oauthSuccessHtml } from "./oauth-page.js";

export interface LoopbackSignIn {
	/** Where the service sends the browser back to. */
	redirectUri: string;
	/** What came back in the address. Rejects when the sign-in is stopped. */
	answer: Promise<URLSearchParams>;
	close: () => void;
}

/** The person said no on the service's page, or the service did. */
export class SignInDeclinedError extends Error {}

/**
 * `host` is the name the service's rules ask for in the address; either way
 * only this computer is listened to. `port` is tried first, then any free one.
 * An answer without this sign-in's `state` is another's, or any website's: it
 * gets an error page and the sign-in goes on waiting. `noLacksState` is for a
 * service that says no without it.
 */
export async function openLoopback(options: { host: "localhost" | "127.0.0.1"; path: string; port?: number; state: string; service: string; noLacksState?: boolean; signal?: AbortSignal }): Promise<LoopbackSignIn> {
	const { createServer } = await import("node:http");
	let settle!: (answer: URLSearchParams) => void;
	let fail!: (error: Error) => void;
	const answer = new Promise<URLSearchParams>((resolve, reject) => {
		settle = resolve;
		fail = reject;
	});
	// Whoever opened it may stop before it reads the answer.
	answer.catch(() => {});
	const server = createServer((req, res) => {
		const page = (status: number, html: string) => {
			res.writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer", connection: "close" });
			res.end(html);
		};
		// Any website can open an address here. One that can't be read must not throw: nothing above would catch it, and the app would end.
		const address = `http://localhost${req.url}`;
		if (!URL.canParse(address)) return page(400, oauthErrorHtml("There is nothing here."));
		const url = new URL(address);
		if (req.method !== "GET" || url.pathname !== options.path) return page(404, oauthErrorHtml("There is nothing here."));
		const state = url.searchParams.get("state");
		const no = !url.searchParams.get("code") && (state === options.state || (state === null && options.noLacksState === true));
		if (!no && state !== options.state) return page(400, oauthErrorHtml("This page belongs to another sign-in. Go back to exxperts and start again."));
		if (no) {
			page(400, oauthErrorHtml(`${options.service} didn't connect. You can close this tab and go back to exxperts.`));
			return fail(new SignInDeclinedError(`${options.service} didn't connect. Try again.`));
		}
		page(200, oauthSuccessHtml("You can close this tab and go back to exxperts."));
		settle(url.searchParams);
	});
	const listen = (port: number) => new Promise<void>((resolve, reject) => {
		server.once("error", reject);
		server.listen(port, "127.0.0.1", () => {
			server.removeListener("error", reject);
			resolve();
		});
	});
	// Another program may hold the port asked for.
	await listen(options.port ?? 0).catch((error: NodeJS.ErrnoException) => {
		if (!options.port || (error.code !== "EADDRINUSE" && error.code !== "EACCES")) throw error;
		return listen(0);
	});
	const close = () => {
		server.close();
		// A browser keeps spare connections open. On a port used again, one of them would bring the next answer here.
		server.closeAllConnections();
		fail(new Error("Sign-in was cancelled."));
	};
	if (options.signal?.aborted) close();
	else options.signal?.addEventListener("abort", close, { once: true });
	const { port } = server.address() as { port: number };
	return { redirectUri: `http://${options.host}:${port}${options.path}`, answer, close };
}
