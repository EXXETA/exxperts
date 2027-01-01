// The page's own proof beside the browser's cookie (apps/web-server/src/browser-sign-in.ts). A browser gives the cookie
// to every program that serves a page on this computer; this key it keeps for this address and port alone. It goes on
// every request to the app from here, so no caller has to think of it. Imported first by each page: what a later module
// asks for as it loads already waits for the key.

const KEPT_AS = "exxperts.page-key";
const CODE = "signed-in";

/** Only the computer's own browser has a key: a phone and a shared server have their own ways in. A check that reads a part of the page has no address at all. */
const here = ["localhost", "127.0.0.1", "[::1]"].includes(globalThis.location?.hostname);

/** The key this page had last, for a browser that keeps nothing, or that cleared what it kept while the page stood open. */
let held: string | null = null;

/** Read each time: another tab may have signed in again. Safari clears what a page keeps after a week without a press in it: an open page puts its key back. */
export function pageKey(): string | null {
	if (!here) return null;
	try {
		const kept = localStorage.getItem(KEPT_AS);
		if (kept !== null) held = kept;
		else if (held !== null) localStorage.setItem(KEPT_AS, held);
	} catch { /* held has it */ }
	return held;
}

/** The key among a socket's protocols, which is all a page can send with one. The server answers the first. */
export function pageKeyProtocols(): string[] | undefined {
	const key = pageKey();
	return key === null ? undefined : ["exxperts", `exxperts-key.${key}`];
}

const ask = globalThis.fetch.bind(globalThis);

async function fetchKey(code: string | null): Promise<void> {
	let answer: Response;
	try {
		answer = await ask("/auth/page-key", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) });
	} catch {
		// Nobody answers: the page says so itself, and the next load asks again.
		return;
	}
	if (answer.ok) {
		const { key } = await answer.json() as { key: string };
		held = key;
		try { localStorage.setItem(KEPT_AS, key); } catch { /* held has it */ }
	} else if (answer.status === 401 && pageKey() === null && answer.headers.get("content-type")?.startsWith("text/html")) {
		// Signed in once, and the key is gone from this browser: the server's page says how to sign in.
		const page = await answer.text();
		document.open();
		document.write(page);
		document.close();
		// Nothing of the app starts any more.
		return new Promise(() => {});
	}
}

function codeInAddress(): string | null {
	const address = new URL(location.href);
	const code = address.searchParams.get(CODE);
	if (code === null) return null;
	address.searchParams.delete(CODE);
	history.replaceState(history.state, "", address);
	return code;
}

const code = here ? codeInAddress() : null;
let coming: Promise<void> | null = here && (code !== null || pageKey() === null) ? fetchKey(code).finally(() => { coming = null; }) : null;

/** The page starts once its key is there, or can't be had. */
export function withPageKey(start: () => void): void {
	if (coming) void coming.then(start);
	else start();
}

/** A key the server no longer takes goes, so that the next load asks for one or says how to sign in. */
async function forgetRefused(answer: Response): Promise<Response> {
	const said = await answer.clone().json().catch(() => null) as { code?: unknown } | null;
	if (said?.code === "page_key_required") {
		held = null;
		try { localStorage.removeItem(KEPT_AS); } catch { /* nothing was kept */ }
	}
	return answer;
}

if (here) {
	window.fetch = (input, init) => {
		const address = new URL(input instanceof Request ? input.url : input, location.href);
		if (address.origin !== location.origin || !address.pathname.startsWith("/api/")) return ask(input, init);
		const send = () => {
			const key = pageKey();
			if (key === null) return ask(input, init);
			const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
			headers.set("x-exxperts-page-key", key);
			return ask(input, { ...init, headers }).then((answer) => (answer.status === 401 ? forgetRefused(answer) : answer));
		};
		return coming ? coming.then(send) : send();
	};
}
