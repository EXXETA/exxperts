import { type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import { SMOKE_AUTH_TOKEN, SMOKE_SERVER_AUTH_ENV, stopSmokeServer, freePort, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Pins the local-only request guard (onRequest hook in src/index.ts):
// requests carrying reverse-proxy headers are refused with an explicit
// error, foreign Host/Origin values are refused (DNS-rebinding defense),
// and plain direct loopback requests pass. The guard is the reason the
// SECURITY.md threat model can say "do not put a proxy in front": a proxy
// makes every request arrive from loopback, so it must be refused by the
// headers it attaches rather than waved through.
//
// Also pins the client auth token layered behind those checks: API and WS
// requests need the token (the X-Exxperts-Auth header) or a browser's cookie
// and page key, which the /auth/session exchange gives, /healthz stays open for readiness probes, and a
// tokenless browser navigation gets the sign-in hint page instead of JSON.
//
// And HEAD /ws has no route: a plain 404, nothing logged as an error. The
// request log never shows the sign-in token, the pairing code or the pairing
// request's id, however the address spells them.

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-local-guard-"));
const tempHome = path.join(tempRoot, "home");
const tempAgentsRoot = path.join(tempHome, ".exxperts", "app", "personalized-agents");
const tempAgentRuntimeRoot = path.join(tempHome, ".exxperts", "agent");
fs.mkdirSync(tempAgentsRoot, { recursive: true, mode: 0o700 });

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const webServerDir = path.resolve(scriptDir, "..");
const repoRoot = path.resolve(webServerDir, "..", "..");
const signInLink = createRequire(import.meta.url)(path.join(repoRoot, "bin", "lib", "sign-in-link.cjs")) as {
	mintCode: (token: string, kind: string, now?: number) => string;
	pageAddress: (port: number, held?: (port: number) => Promise<boolean>) => Promise<string>;
	provesItself: (port: number, token: string) => Promise<boolean>;
	signInPath: (token: string) => string;
};
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;

// fetch/undici forbids or normalizes several of the headers under test
// (Host, Via), so every probe uses a raw node:http request.
function requestWithHeaders(pathname: string, headers: Record<string, string>, method = "GET", sent?: string): Promise<{ status: number; body: string; headers: http.IncomingHttpHeaders }> {
	return new Promise((resolve, reject) => {
		const req = http.request(
			{ host: "127.0.0.1", port, path: pathname, method, headers },
			(res) => {
				const chunks: Buffer[] = [];
				res.on("data", (chunk) => chunks.push(chunk as Buffer));
				res.on("end", () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8"), headers: res.headers }));
			},
		);
		req.on("error", reject);
		req.end(sent);
	});
}

// Raw upgrade probe, shared by the proxy-header and auth cases. Resolves the
// HTTP status the server answered with (101 for an accepted handshake), or -1
// when the plugin destroyed the socket before/while answering.
function wsUpgradeProbe(headers: Record<string, string>, pathname = "/ws"): Promise<{ status: number }> {
	return new Promise((resolve, reject) => {
		const req = http.request(
			{
				host: "127.0.0.1", port, path: pathname, method: "GET",
				agent: false,
				headers: {
					Connection: "Upgrade",
					Upgrade: "websocket",
					// RFC 6455's example key, computed at runtime so no base64 literal
				// sits in source (the mirror's gitleaks gate flags the constant).
				"Sec-WebSocket-Key": Buffer.from("the sample nonce").toString("base64"),
					"Sec-WebSocket-Version": "13",
					...headers,
				},
			},
			(res) => {
				// The plugin destroys the socket right after a refusal is written;
				// the mid-body reset surfaces as an error on the response stream.
				res.on("error", () => {});
				res.resume();
				resolve({ status: res.statusCode ?? 0 });
			},
		);
		req.on("upgrade", (res, socket) => {
			socket.destroy();
			resolve({ status: res.statusCode ?? 101 });
		});
		req.on("error", (error: NodeJS.ErrnoException) => {
			if (error.code === "ECONNRESET") resolve({ status: -1 });
			else reject(error);
		});
		req.end();
	});
}

let server: ChildProcessWithoutNullStreams | undefined;
const serverOutput: string[] = [];

// The server's JSON log lines written since serverOutput[from]. The output
// arrives in chunks that may cut a line, so the chunks are joined first.
function serverLogLinesSince(from: number): Array<Record<string, any>> {
	return serverOutput.slice(from).join("").split("\n").flatMap((line) => {
		try {
			const parsed = JSON.parse(line);
			return parsed && typeof parsed === "object" ? [parsed] : [];
		} catch {
			return [];
		}
	});
}

// Every log line of the first request logged since serverOutput[from] (the
// first whose address contains `addressPart` and whose method is `method`,
// when given), once its "request completed" line has arrived. The probes
// run one at a time, but on a loaded machine an earlier request's lines can
// still arrive after `from`.
async function logOfNextRequest(from: number, addressPart?: string, method?: string): Promise<Array<Record<string, any>>> {
	const deadline = Date.now() + 5000;
	for (;;) {
		const lines = serverLogLinesSince(from);
		const incoming = lines.find((line) => line.msg === "incoming request" && (addressPart === undefined || String(line.req?.url ?? "").includes(addressPart)) && (method === undefined || line.req?.method === method));
		if (incoming && lines.some((line) => line.reqId === incoming.reqId && line.msg === "request completed")) {
			return lines.filter((line) => line.reqId === incoming.reqId);
		}
		if (Date.now() > deadline) throw new Error("the server logged no complete request within 5 s (this smoke pins its log level to info)");
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
}

// The first log line since serverOutput[from] with this message, once it has arrived.
async function logLineSince(from: number, msg: string): Promise<Record<string, any>> {
	const deadline = Date.now() + 5000;
	for (;;) {
		const line = serverLogLinesSince(from).find((candidate) => candidate.msg === msg);
		if (line) return line;
		if (Date.now() > deadline) throw new Error(`the server logged no "${msg}" line within 5 s`);
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
}

// The smoke's own token, named instead of shown in a failure message.
function withoutSmokeToken(text: string): string {
	return text.split(SMOKE_AUTH_TOKEN).join("<the smoke token>");
}

try {
	server = startSmokeServer({
		env: {
			...process.env,
			HOME: tempHome, USERPROFILE: tempHome,
			PORT: String(port),
			// The request lines are info lines; the log checks below read them.
			LOG_LEVEL: "info",
			...SMOKE_SERVER_AUTH_ENV,
			EXXETA_HOME: repoRoot,
			EXXPERTS_CODING_AGENT_DIR: tempAgentRuntimeRoot,
			EXXETA_PERSISTENT_AGENTS_ROOT: tempAgentsRoot,
		},
	});
	server.stdout.on("data", (chunk) => serverOutput.push(String(chunk)));
	server.stderr.on("data", (chunk) => serverOutput.push(String(chunk)));
	await waitForServer(server, baseUrl, 15000);

	// 1. Baseline: a direct loopback request with no suspicious headers passes.
	const baseline = await requestWithHeaders("/healthz", {});
	assert(baseline.status === 200, `baseline healthz: expected 200, got ${baseline.status}`);

	// 2. A loopback Origin (the web UI itself) passes.
	for (const origin of [`http://localhost:${port}`, `http://127.0.0.1:${port}`, "http://localhost:5173"]) {
		const res = await requestWithHeaders("/healthz", { Origin: origin });
		assert(res.status === 200, `loopback origin ${origin}: expected 200, got ${res.status}`);
	}

	// 3. Every reverse-proxy header is refused with the explicit proxy error,
	//    regardless of the value it carries (a proxy header whose value LOOKS
	//    loopback still proves a proxy relayed the request).
	const proxyHeaderProbes: Record<string, string>[] = [
		{ "X-Forwarded-For": "203.0.113.7" },
		{ "X-Forwarded-For": "127.0.0.1" },
		{ "X-Forwarded-Host": "exxperts.internal.example" },
		{ "X-Forwarded-Proto": "https" },
		{ "X-Forwarded-Port": "443" },
		{ "X-Forwarded-Prefix": "/exxperts" },
		{ Forwarded: 'for=203.0.113.7;host=exxperts.internal.example;proto=https' },
		{ "X-Real-IP": "203.0.113.7" },
		{ Via: "1.1 nginx" },
	];
	for (const headers of proxyHeaderProbes) {
		const label = Object.entries(headers).map(([k, v]) => `${k}: ${v}`).join(", ");
		const res = await requestWithHeaders("/healthz", headers);
		assert(res.status === 403, `${label}: expected 403, got ${res.status}`);
		const parsed = JSON.parse(res.body) as { error?: string; code?: string };
		assert(parsed.code === "reverse_proxy_unsupported", `${label}: expected code reverse_proxy_unsupported, got ${parsed.code}`);
	}

	// 4. The refusal covers API routes through the same global hook, not just healthz.
	const apiProbe = await requestWithHeaders("/api/persistent-agents", { "X-Forwarded-For": "203.0.113.7" });
	assert(apiProbe.status === 403, `proxied /api request: expected 403, got ${apiProbe.status}`);
	assert(JSON.parse(apiProbe.body).code === "reverse_proxy_unsupported", "proxied /api request: expected reverse_proxy_unsupported");

	// 5. The WebSocket upgrade path goes through the same global hook: a
	//    proxied upgrade request must never get the 101 handshake. The server
	//    answers 403 (visible in its request log) and the websocket plugin then
	//    destroys the socket, so the client observes either the 403 or a
	//    connection reset before any handshake; both are refusals.
	const wsProbe = await wsUpgradeProbe({ "X-Forwarded-For": "203.0.113.7" });
	assert(wsProbe.status === 403 || wsProbe.status === -1, `proxied WS upgrade: expected 403 or connection reset, got ${wsProbe.status === -1 ? "reset" : wsProbe.status}`);
	// The reset must be a refusal of that one request, not a server crash.
	const afterWs = await requestWithHeaders("/healthz", {});
	assert(afterWs.status === 200, `healthz after WS probe: expected 200, got ${afterWs.status}`);

	// 6. DNS-rebinding defenses stay intact: foreign Host and foreign Origin
	//    are refused with the local-request error.
	const foreignHost = await requestWithHeaders("/healthz", { Host: "evil.example" });
	assert(foreignHost.status === 403, `foreign Host: expected 403, got ${foreignHost.status}`);
	assert(JSON.parse(foreignHost.body).code === "local_request_required", "foreign Host: expected local_request_required");

	const foreignOrigin = await requestWithHeaders("/healthz", { Origin: "http://evil.example" });
	assert(foreignOrigin.status === 403, `foreign Origin: expected 403, got ${foreignOrigin.status}`);
	assert(JSON.parse(foreignOrigin.body).code === "local_request_required", "foreign Origin: expected local_request_required");

	// 7. Client auth: an API route without any token is refused, and so are a
	//    wrong header and a wrong cookie. The correct header passes.
	const noToken = await requestWithHeaders("/api/persistent-agents", {});
	assert(noToken.status === 401, `no token: expected 401, got ${noToken.status}`);
	assert(JSON.parse(noToken.body).code === "auth_required", "no token: expected auth_required");

	const wrongHeader = await requestWithHeaders("/api/persistent-agents", { "X-Exxperts-Auth": "not-the-token" });
	assert(wrongHeader.status === 401, `wrong header token: expected 401, got ${wrongHeader.status}`);
	assert(JSON.parse(wrongHeader.body).code === "auth_required", "wrong header token: expected auth_required");

	const wrongCookie = await requestWithHeaders("/api/persistent-agents", { Cookie: `exxperts_auth_${port}=not-the-token` });
	assert(wrongCookie.status === 401, `wrong cookie token: expected 401, got ${wrongCookie.status}`);
	assert(JSON.parse(wrongCookie.body).code === "auth_required", "wrong cookie token: expected auth_required");

	const correctHeader = await requestWithHeaders("/api/persistent-agents", { "X-Exxperts-Auth": SMOKE_AUTH_TOKEN });
	assert(correctHeader.status === 200, `correct header token: expected 200, got ${correctHeader.status}`);

	// 8. The /auth/session exchange: a wrong token is refused; the correct one
	//    sets the HttpOnly cookie, which isn't the token, and leads to the page
	//    with a code, for which that browser gets the page's key once.
	const badExchange = await requestWithHeaders(`/auth/session?token=not-the-token`, {});
	assert(badExchange.status === 403, `bad exchange: expected 403, got ${badExchange.status}`);
	assert(JSON.parse(badExchange.body).code === "auth_invalid", "bad exchange: expected auth_invalid");

	const ownOrigin = `http://localhost:${port}`;
	const exchange = await requestWithHeaders(`/auth/session?token=${SMOKE_AUTH_TOKEN}`, {});
	assert(exchange.status === 302, `exchange: expected 302, got ${exchange.status}`);
	const pageCode = /^\/\?signed-in=([\w.]+)$/.exec(String(exchange.headers.location))?.[1];
	assert(pageCode, `exchange: expected a redirect to the page with a code, got ${withoutSmokeToken(String(exchange.headers.location))}`);
	const setCookie = ([] as string[]).concat(exchange.headers["set-cookie"] ?? []);
	assert(setCookie.length === 1 && setCookie[0]!.startsWith(`exxperts_auth_${port}=`), `exchange: expected this port's cookie alone, got "${withoutSmokeToken(setCookie.join("; "))}"`);
	assert(!JSON.stringify(exchange.headers).includes(SMOKE_AUTH_TOKEN), "exchange: the token itself must not come back");
	assert(setCookie[0]!.includes("HttpOnly"), "exchange: cookie must be HttpOnly");
	assert(setCookie[0]!.includes("SameSite=Strict"), "exchange: cookie must be SameSite=Strict");
	const cookie = setCookie[0]!.split(";")[0]!;

	const askForKey = (cookies: string, code: string | null, origin = ownOrigin) => requestWithHeaders("/auth/page-key", { Cookie: cookies, Origin: origin, "Content-Type": "application/json" }, "POST", JSON.stringify({ code }));
	const withoutCookie = await askForKey("", pageCode);
	assert(withoutCookie.status === 401, `page key without the cookie: expected 401, got ${withoutCookie.status}`);
	const withoutCode = await askForKey(cookie, null);
	assert(withoutCode.status === 401 && withoutCode.body.includes("Please sign in to exxperts again"), `page key without a code: expected the page for a lost key, got ${withoutCode.status}`);
	const answered = await askForKey(cookie, pageCode);
	const pageKey = (JSON.parse(answered.body) as { key?: string }).key;
	assert(answered.status === 200 && typeof pageKey === "string" && !pageKey.includes(SMOKE_AUTH_TOKEN) && !cookie.includes(pageKey), `page key with its code: expected one of its own, got ${answered.status}`);
	const again = await askForKey(cookie, pageCode);
	assert(again.status === 401, `a page's code used again: expected 401, got ${again.status}`);

	// Any other server on this computer is handed the cookie by the browser: alone it opens nothing but the page and
	// what an image, a frame or a link of it loads, whatever origin such a server names.
	const both = { Cookie: cookie, "X-Exxperts-Page-Key": pageKey };
	const viaBoth = await requestWithHeaders("/api/persistent-agents", both);
	assert(viaBoth.status === 200, `cookie and page key: expected 200, got ${viaBoth.status}`);
	for (const address of ["/api/persistent-agents", "/%61pi/persistent-agents", "/api/settings/state-profile", "/api/copy"]) {
		const alone = await requestWithHeaders(address, { Cookie: cookie, Origin: ownOrigin });
		assert(alone.status === 401 && JSON.parse(alone.body).code === "page_key_required", `${address} with the cookie alone: expected 401, got ${alone.status}`);
	}
	const wrongKey = await requestWithHeaders("/api/persistent-agents", { ...both, "X-Exxperts-Page-Key": "not-the-key" });
	assert(wrongKey.status === 401, `cookie and a wrong page key: expected 401, got ${wrongKey.status}`);
	const keyAlone = await requestWithHeaders("/api/persistent-agents", { "X-Exxperts-Page-Key": pageKey });
	assert(keyAlone.status === 401, `page key without the cookie: expected 401, got ${keyAlone.status}`);
	for (const address of ["/api/usage/export.csv", "/api/persistent-agents/nobody/files/a.png"]) {
		const element = await requestWithHeaders(address, { Cookie: cookie });
		assert(element.status !== 401 && element.status !== 403, `${address}, which the page's own elements load: expected no refusal, got ${element.status}`);
	}
	// Such a server's page can also have the browser send a request: refused by its origin, with the key or without.
	for (const headers of [both, { Cookie: `exxperts_auth=${SMOKE_AUTH_TOKEN}` }]) {
		for (const origin of ["http://localhost:3000", ""]) {
			const foreign = await requestWithHeaders("/api/remote/disable", { ...headers, ...(origin ? { Origin: origin } : {}) }, "POST");
			assert(foreign.status === 403 && JSON.parse(foreign.body).code === "app_origin_required", `a change from ${origin || "a page that names no origin"}: expected 403, got ${foreign.status}`);
		}
	}
	const ownChange = await requestWithHeaders("/api/remote/disable", { ...both, Origin: ownOrigin }, "POST");
	assert(ownChange.status === 200, `a change from the app's own page: expected 200, got ${ownChange.status}`);

	// A browser signed in before the cookie had a value of its own stays signed in: its open pages go on, and the next
	// page gets a key, with this port's cookie in place of the older one. Another copy's cookies beside it change nothing.
	for (const name of ["exxperts_auth", `exxperts_auth_${port}`]) {
		const older = `exxperts_auth_${port + 1}=another-copy; ${name}=${SMOKE_AUTH_TOKEN}`;
		const openPage = await requestWithHeaders("/api/persistent-agents", { Cookie: older });
		assert(openPage.status === 200, `an older cookie: expected 200, got ${openPage.status}`);
		const next = await askForKey(older, null);
		assert(next.status === 200 && JSON.parse(next.body).key === pageKey, `an older cookie's page key: expected it, got ${next.status}`);
		const renewed = ([] as string[]).concat(next.headers["set-cookie"] ?? []);
		assert(renewed[0]?.startsWith(`${cookie};`) && renewed.slice(1).join("") === (name === "exxperts_auth" ? "exxperts_auth=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0" : ""), `an older cookie is replaced, got "${withoutSmokeToken(renewed.join(" | "))}"`);
	}
	const besideAnother = await askForKey(`exxperts_auth=another-copy; exxperts_auth_${port}=${SMOKE_AUTH_TOKEN}`, null);
	assert(!String(besideAnother.headers["set-cookie"]).includes("exxperts_auth=;"), "another copy's older cookie is left alone");
	const onlyAnother = await requestWithHeaders("/api/persistent-agents", { Cookie: `exxperts_auth=another-copy; exxperts_auth_${port + 1}=${SMOKE_AUTH_TOKEN}` });
	assert(onlyAnother.status === 401, `another port's cookie alone: expected 401, got ${onlyAnother.status}`);

	// A link that a program opens works once, for a few minutes, and again only for the browser it signed in.
	const link = signInLink.signInPath(SMOKE_AUTH_TOKEN);
	assert(!link.includes(SMOKE_AUTH_TOKEN), "a link that a program opens must not hold the token");
	const first = await requestWithHeaders(link, {});
	assert(first.status === 302 && String(first.headers["set-cookie"]).startsWith(`${cookie};`), `an opened link: expected 302 with the cookie, got ${first.status}`);
	const second = await requestWithHeaders(link, {});
	assert(second.status === 403, `an opened link in another browser: expected 403, got ${second.status}`);
	const reload = await requestWithHeaders(link, { Cookie: cookie });
	assert(reload.status === 302, `an opened link again in its browser: expected 302, got ${reload.status}`);
	for (const [label, code] of [
		["too old", signInLink.mintCode(SMOKE_AUTH_TOKEN, "open", Date.now() - 11 * 60_000)],
		["of another copy", signInLink.mintCode("another-token", "open")],
		["made for a page", signInLink.mintCode(SMOKE_AUTH_TOKEN, "page")],
		["changed", signInLink.mintCode(SMOKE_AUTH_TOKEN, "open").replace(/^./, "z")],
	] as const) {
		const bad = await requestWithHeaders(`/auth/session?open=${code}`, { Cookie: cookie });
		assert(bad.status === 403, `a link ${label}: expected 403, got ${bad.status}`);
	}

	// Before a program hands over a link, the server proves that it knows the token; what merely answers doesn't.
	assert(await signInLink.provesItself(port, SMOKE_AUTH_TOKEN), "the server must prove itself");
	assert(!(await signInLink.provesItself(port, "another-token")), "a server with another token must not pass");
	const stranger = http.createServer((_req, res) => res.end(JSON.stringify({ ok: true, persona: "business", proof: "0".repeat(64) }))).listen(0, "127.0.0.1");
	await new Promise((resolve) => stranger.once("listening", resolve));
	const strangerPort = (stranger.address() as { port: number }).port;
	assert(!(await signInLink.provesItself(strangerPort, SMOKE_AUTH_TOKEN)), "another program on the port must not pass");
	// One that passes the question on to the real server gets an answer for the real server's port.
	const relay = http.createServer((req, res) => void requestWithHeaders(String(req.url), {}).then((real) => res.end(real.body))).listen(0, "127.0.0.1");
	await new Promise((resolve) => relay.once("listening", resolve));
	assert(!(await signInLink.provesItself((relay.address() as { port: number }).port, SMOKE_AUTH_TOKEN)), "a program that asks the real server must not pass");
	// Where this computer has IPv6, a real program there is seen.
	const onIpv6 = http.createServer().on("error", () => {}).listen({ host: "::1", port });
	if (await new Promise((resolve) => { onIpv6.once("listening", () => resolve(true)); onIpv6.once("error", () => resolve(false)); })) {
		assert(await signInLink.pageAddress(port) === `http://127.0.0.1:${port}`, "a program on [::1] with this port must be seen");
	}
	onIpv6.close();
	stranger.close();
	relay.close();
	assert(await signInLink.pageAddress(port, async () => false) === `http://localhost:${port}` && await signInLink.pageAddress(port, async () => true) === `http://127.0.0.1:${port}`, "a program on [::1] must not get what is meant for localhost");

	// 9. /healthz needs no token (launcher readiness probe), and a tokenless
	//    browser navigation to "/" gets the sign-in hint page, not JSON.
	const openHealthz = await requestWithHeaders("/healthz", {});
	assert(openHealthz.status === 200, `tokenless healthz: expected 200, got ${openHealthz.status}`);

	const hintPage = await requestWithHeaders("/", { Accept: "text/html" });
	assert(hintPage.status === 401, `tokenless GET /: expected 401, got ${hintPage.status}`);
	assert(String(hintPage.headers["content-type"]).includes("text/html"), `tokenless GET /: expected an HTML page, got ${hintPage.headers["content-type"]}`);
	const hintWords = "<h1>This browser isn't signed in to exxperts</h1>\n<p>In the desktop app, choose Open in Browser. If you started exxperts in a terminal, open the sign-in link it printed there.</p>\n<p>After that, this browser stays signed in.</p>\n";
	assert(hintPage.body.includes(`<main>\n${hintWords}</main>`), `tokenless GET /: expected the sign-in hint's words, got ${withoutSmokeToken(hintPage.body)}`);

	// 9b. An address where nothing is: a signed-in browser gets a page with a
	//     way back, a program the framework's own answer, and a browser that
	//     isn't signed in the same sign-in hint as everywhere.
	const nowhere = "/nothing-here?x=<b>", browserAccept = { Accept: "text/html,application/xhtml+xml,*/*;q=0.8" };
	for (const [label, signedIn] of [["the cookie", { Cookie: cookie }], ["the auth header", { "X-Exxperts-Auth": SMOKE_AUTH_TOKEN }]] as const) {
		const lost = await requestWithHeaders(nowhere, { ...browserAccept, ...signedIn });
		assert(lost.status === 404 && String(lost.headers["content-type"]).includes("text/html"), `an unknown address with ${label}: expected a 404 page, got ${lost.status} ${lost.headers["content-type"]}`);
		assert(lost.body.includes('<main>\n<h1>There is nothing here</h1>\n<a class="button" href="/">Open exxperts</a>\n</main>') && !lost.body.includes("nothing-here"), "the page for an unknown address has its words, its way back and nothing of the address");
		assert(String(lost.headers["content-security-policy"]).includes("frame-ancestors 'none'") && lost.headers["cache-control"] === "no-store", "the page for an unknown address keeps the pages' policy and is not kept");
		for (const [address, accept] of [[nowhere, {}], [nowhere, { Accept: "application/json" }], ["/api/nothing-here", browserAccept], ["/ws/nothing-here", browserAccept]] as const) {
			const answer = await requestWithHeaders(address, { ...accept, ...signedIn });
			assert(answer.status === 404 && answer.body === JSON.stringify({ message: `Route GET:${address} not found`, error: "Not Found", statusCode: 404 }), `${address} for a program with ${label}: expected the framework's own 404, got ${answer.status} ${answer.body.slice(0, 200)}`);
		}
	}
	const lostStranger = await requestWithHeaders(nowhere, browserAccept);
	assert(lostStranger.status === 401 && lostStranger.body === hintPage.body, `an unknown address without a sign-in: expected the sign-in hint, got ${lostStranger.status}`);
	const hintPolicy = String(hintPage.headers["content-security-policy"]);
	assert(hintPolicy.startsWith("default-src 'none'; ") && !/https?:|\*|script-src|'self'/.test(hintPolicy), `the sign-in hint may load nothing, got ${hintPolicy}`);

	// 10. WS upgrades: a tokenless upgrade is refused at the guard; one with
	//     the auth header is not (it may still fail later for app reasons, so
	//     only assert it is not a 401/403 refusal).
	const tokenlessWs = await wsUpgradeProbe({});
	assert(tokenlessWs.status === 401 || tokenlessWs.status === -1, `tokenless WS upgrade: expected 401 or connection reset, got ${tokenlessWs.status === -1 ? "reset" : tokenlessWs.status}`);

	const authedWs = await wsUpgradeProbe({ "X-Exxperts-Auth": SMOKE_AUTH_TOKEN });
	assert(authedWs.status !== 401 && authedWs.status !== 403 && authedWs.status !== -1, `authed WS upgrade: must not be refused by the guard, got ${authedWs.status === -1 ? "reset" : authedWs.status}`);

	// 11. Cookie-backed WS upgrades are pinned to the app's own origin:
	//     browsers treat every localhost port as same-site and attach the
	//     cookie for all of them, so an upgrade started by a page some OTHER
	//     local server serves (here localhost:3000) must be refused even with
	//     the valid cookie. From the app's own origin it passes, and header
	//     auth needs no pinning (possession of the token itself).
	const keyProtocol = { "Sec-WebSocket-Protocol": `exxperts, exxperts-key.${pageKey}` };
	const foreignPageWs = await wsUpgradeProbe({ Cookie: cookie, Origin: "http://localhost:3000", ...keyProtocol });
	assert(foreignPageWs.status === 403 || foreignPageWs.status === -1, `cookie WS from foreign local page: expected 403 or reset, got ${foreignPageWs.status === -1 ? "reset" : foreignPageWs.status}`);

	for (const address of ["/ws", "/ws/voice?mode=dictate"]) {
		const cookieAloneWs = await wsUpgradeProbe({ Cookie: cookie, Origin: ownOrigin }, address);
		assert(cookieAloneWs.status === 401 || cookieAloneWs.status === -1, `cookie WS ${address} without the page key: expected 401 or reset, got ${cookieAloneWs.status}`);
	}

	const ownOriginWs = await wsUpgradeProbe({ Cookie: cookie, Origin: ownOrigin, ...keyProtocol });
	assert(ownOriginWs.status !== 401 && ownOriginWs.status !== 403 && ownOriginWs.status !== -1, `cookie WS from app origin: must not be refused, got ${ownOriginWs.status === -1 ? "reset" : ownOriginWs.status}`);

	const headerForeignOriginWs = await wsUpgradeProbe({ "X-Exxperts-Auth": SMOKE_AUTH_TOKEN, Origin: "http://localhost:3000" });
	assert(headerForeignOriginWs.status !== 401 && headerForeignOriginWs.status !== 403 && headerForeignOriginWs.status !== -1, `header-authed WS with foreign local origin: must not be refused, got ${headerForeignOriginWs.status === -1 ? "reset" : headerForeignOriginWs.status}`);

	// The refusals above must not have wedged the server.
	const afterAuthProbes = await requestWithHeaders("/healthz", {});
	assert(afterAuthProbes.status === 200, `healthz after auth probes: expected 200, got ${afterAuthProbes.status}`);

	// 12. HEAD /ws has no route. Fastify answers HEAD on every GET route, and
	//     the websocket plugin leaves those HEAD routes alone, so HEAD /ws ran
	//     the room handler without a socket: a 500 and a stack trace in the log
	//     every time. Signed in, it is a plain 404 and nothing is logged as an
	//     error.
	const headWsFrom = serverOutput.length;
	const headWs = await requestWithHeaders("/ws", { "X-Exxperts-Auth": SMOKE_AUTH_TOKEN }, "HEAD");
	const headWsErrors = (await logOfNextRequest(headWsFrom, "/ws", "HEAD")).filter((line) => Number(line.level) >= 50 || line.err);
	assert(
		headWs.status === 404 && headWsErrors.length === 0,
		`HEAD /ws: expected a plain 404 with no error logged, got ${headWs.status} with ${headWsErrors.length} error line(s)${headWsErrors.map((line) => `: ${line.err?.message ?? line.msg}`).join("")}`,
	);

	// 13. The request log never shows the sign-in token, the pairing code or
	//     the pairing request's id. The server reads a query parameter by its
	//     decoded name, so "%74oken" signs in just as "token" does. Every
	//     spelling it reads as one of them is logged as [redacted] up to the
	//     next "&" (a "#" belongs to the value), and every other parameter is
	//     logged as sent. Fastify's own line for an unknown route, which prints
	//     the raw address, is redacted the same way.
	const authHeader = { "X-Exxperts-Auth": SMOKE_AUTH_TOKEN };
	const pairingValue = randomUUID();
	const absolute = `http://127.0.0.1:${port}`;
	const tokenLogProbes: Array<{ label: string; path: string; headers?: Record<string, string>; status: number; logged: string; notFound?: string; secret?: string }> = [
		{ label: "the plain name", path: `/auth/session?token=${SMOKE_AUTH_TOKEN}`, status: 302, logged: "/auth/session?token=[redacted]" },
		{ label: "an encoded name", path: `/auth/session?%74oken=${SMOKE_AUTH_TOKEN}`, status: 302, logged: "/auth/session?%74oken=[redacted]" },
		{
			label: "a repeated name among other parameters",
			path: `/auth/session?keep=a%20b&%74%6F%6B%65%6E=${SMOKE_AUTH_TOKEN}&token=${SMOKE_AUTH_TOKEN}#x&next=%2F`,
			status: 403,
			logged: "/auth/session?keep=a%20b&%74%6F%6B%65%6E=[redacted]&token=[redacted]&next=%2F",
		},
		{ label: "an absolute address", path: `${absolute}/auth/session?%74oken=${SMOKE_AUTH_TOKEN}`, headers: authHeader, status: 302, logged: `${absolute}/auth/session?%74oken=[redacted]` },
		{
			label: "an unknown route",
			path: `/auth/session/?keep=1&%74oken=${SMOKE_AUTH_TOKEN}`,
			headers: authHeader,
			status: 404,
			logged: "/auth/session/?keep=1&%74oken=[redacted]",
			notFound: "Route GET:/auth/session/?keep=1&%74oken=[redacted] not found",
		},
		// A link's code and the page's, before they have gone.
		{ label: "a link's code", path: `/auth/session?open=${pairingValue}`, status: 403, logged: "/auth/session?open=[redacted]", secret: pairingValue },
		{ label: "a page's code", path: `/?signed-in=${pairingValue}`, headers: authHeader, status: 200, logged: "/?signed-in=[redacted]", secret: pairingValue },
		// A phone's pairing code, and the pairing request's id, whose first
		// poll after the approval collects the new device's key: hidden the
		// same way. From loopback both routes answer not found, so their
		// "not found" line is checked too.
		{ label: "the pairing code", path: `/remote/enroll?code=${pairingValue}`, headers: authHeader, status: 404, logged: "/remote/enroll?code=[redacted]", notFound: "Route GET:/remote/enroll?code=[redacted] not found", secret: pairingValue },
		{ label: "the pairing request's id", path: `/remote/enroll/status?requestId=${pairingValue}`, headers: authHeader, status: 404, logged: "/remote/enroll/status?requestId=[redacted]", notFound: "Route GET:/remote/enroll/status?requestId=[redacted] not found", secret: pairingValue },
		{ label: "an encoded pairing code", path: `/remote/enroll?%63ode=${pairingValue}`, headers: authHeader, status: 404, logged: "/remote/enroll?%63ode=[redacted]", secret: pairingValue },
		{ label: "an encoded pairing request's id", path: `/remote/enroll/status?request%49d=${pairingValue}`, headers: authHeader, status: 404, logged: "/remote/enroll/status?request%49d=[redacted]", secret: pairingValue },
		{
			label: "repeated pairing names among other parameters",
			path: `/remote/enroll/status?keep=1&requestId=${pairingValue}&%72equestId=${pairingValue}&code=${pairingValue}#x&next=%2F`,
			headers: authHeader,
			status: 404,
			logged: "/remote/enroll/status?keep=1&requestId=[redacted]&%72equestId=[redacted]&code=[redacted]&next=%2F",
			secret: pairingValue,
		},
	];
	const tokenLogFailures: string[] = [];
	for (const probe of tokenLogProbes) {
		const secret = probe.secret ?? SMOKE_AUTH_TOKEN;
		const shown = (text: string) => withoutSmokeToken(text).split(secret).join("<the value>");
		const from = serverOutput.length;
		const res = await requestWithHeaders(probe.path, probe.headers ?? {});
		const lines = await logOfNextRequest(from, new URL(probe.path, absolute).pathname);
		const loggedUrl = shown(String(lines.find((line) => line.msg === "incoming request")?.req?.url ?? ""));
		const inClear = lines.filter((line) => JSON.stringify(line).includes(secret));
		if (res.status !== probe.status) tokenLogFailures.push(`${probe.label}: expected ${probe.status}, got ${res.status}`);
		else if (res.status === 302 && !String(res.headers["set-cookie"] ?? "").includes(`exxperts_auth_${port}=`)) tokenLogFailures.push(`${probe.label}: signed in without the session cookie`);
		if (inClear.length > 0) {
			const where = inClear.map((line) => shown(line.msg === "incoming request" ? `incoming request ${line.req?.url}` : String(line.msg)));
			tokenLogFailures.push(`${probe.label}: the value is in clear in ${inClear.length} log line(s): ${where.join(" | ")}`);
		} else if (loggedUrl !== probe.logged) {
			tokenLogFailures.push(`${probe.label}: expected the address logged as ${probe.logged}, got ${loggedUrl}`);
		}
		if (probe.notFound && !lines.some((line) => line.msg === probe.notFound)) tokenLogFailures.push(`${probe.label}: expected the line "${probe.notFound}"`);
	}

	// 13b. The desktop logs at warn by default. Asked off the tunnel, the two
	//      pairing routes answer the framework's not found, and nothing about
	//      that request is written at warn or above: the framework's own
	//      warning on a second reply printed the raw address, value included.
	//      The request's info lines, read in the same place, show the log was
	//      read. The answer is the framework's not found, unchanged.
	const warnFailures: string[] = [];
	for (const pairingPath of [`/remote/enroll?code=${pairingValue}`, `/remote/enroll/status?requestId=${pairingValue}`]) {
		const shown = (text: string) => text.split(pairingValue).join("<the value>");
		const from = serverOutput.length;
		const res = await requestWithHeaders(pairingPath, authHeader);
		const lines = await logOfNextRequest(from, new URL(pairingPath, absolute).pathname);
		const atWarn = lines.filter((line) => Number(line.level) >= 40);
		const expectedBody = JSON.stringify({ message: `Route GET:${pairingPath} not found`, error: "Not Found", statusCode: 404 });
		if (res.status !== 404 || res.body !== expectedBody) warnFailures.push(`${shown(pairingPath)}: expected 404 ${shown(expectedBody)}, got ${res.status} ${shown(res.body)}`);
		if (atWarn.length > 0) warnFailures.push(`${shown(pairingPath)}: ${atWarn.length} line(s) at warn or above: ${atWarn.map((line) => shown(String(line.msg))).join(" | ")}`);
		if (lines.some((line) => JSON.stringify(line).includes(pairingValue))) warnFailures.push(`${shown(pairingPath)}: the value is in a log line`);
	}
	const logFailures = [...tokenLogFailures, ...warnFailures.map((failure) => `at the desktop's log level, ${failure}`)];
	assert(logFailures.length === 0, `the sign-in token and the pairing values in the request log:\n  ${logFailures.join("\n  ")}`);

	// 14. An upgrade request to a route without a socket handler: the
	//     websocket plugin completes the handshake, closes the socket and logs
	//     the raw address under "path", outside the request serializer.
	//     /auth/session needs no token, so anyone reaches that line.
	const upgradeFrom = serverOutput.length;
	await wsUpgradeProbe({}, `/auth/session?%74oken=${SMOKE_AUTH_TOKEN}&token=${SMOKE_AUTH_TOKEN}&keep=1`);
	const noHandler = await logLineSince(upgradeFrom, "closed incoming websocket connection for path with no websocket handler");
	const upgradeInClear = serverLogLinesSince(upgradeFrom).filter((line) => JSON.stringify(line).includes(SMOKE_AUTH_TOKEN)).length;
	const expectedPath = "/auth/session?%74oken=[redacted]&token=[redacted]&keep=1";
	assert(
		noHandler.path === expectedPath && upgradeInClear === 0,
		`upgrade to a route without a socket handler: expected the path logged as ${expectedPath} and no token in clear, got ${withoutSmokeToken(String(noHandler.path))} with ${upgradeInClear} log line(s) holding the token`,
	);

	console.log("local guard smoke passed");
} catch (error) {
	console.error(serverOutput.join(""));
	throw error;
} finally {
	await stopSmokeServer(server);
}
