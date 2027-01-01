// How a normal browser is signed in, in a real one against a real server. The
// browser hands its cookie to every program that serves a page on this
// computer, so another local server, opened in the same browser, gets it here
// too and tries what it can with it: nothing of the app opens. A sign-in link
// keeps the place it leads to, and leaves neither token nor code in the
// address. A browser from before the update stays signed in, where it was. One
// that lost the page's key says how to sign in, and a new link does it.
// Run: npm run smokes -- browser-sign-in-ui   (or tsx this file)
import { type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { authedFetch, freePort, SMOKE_AUTH_TOKEN, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

const waitUntil = waitEvery(150);
const misses: string[] = [];
function check(condition: unknown, message: string): void {
	if (!condition) misses.push(message);
}

if (!fs.existsSync(chromium.executablePath() || "")) {
	console.log("browser sign-in ui smoke skipped (Chromium not installed)");
	process.exit(0);
}

const webServerDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(webServerDir, "..", "..");
const { signInPath } = createRequire(import.meta.url)(path.join(repoRoot, "bin", "lib", "sign-in-link.cjs")) as { signInPath: (token: string) => string };
const port = await freePort();
const appUrl = `http://localhost:${port}`;
const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-browser-sign-in-"));

let server: ChildProcessWithoutNullStreams | undefined;
let browser: Browser | undefined;

/** Another program of this computer that serves a page: it keeps the cookies it is handed. */
let handed = "";
const other = http.createServer((req, res) => {
	handed = req.headers.cookie ?? "";
	res.setHeader("content-type", "text/html");
	res.end("<!doctype html><title>Another program</title>");
}).listen(0, "127.0.0.1");
await new Promise((resolve) => other.once("listening", resolve));
const otherUrl = `http://localhost:${(other.address() as { port: number }).port}/`;

/** What that program can ask the app itself, with those cookies and any words it likes. */
function asOther(address: string, method = "GET", more: Record<string, string> = {}): Promise<{ status: number; body: string }> {
	return new Promise((resolve, reject) => {
		const req = http.request({ host: "127.0.0.1", port, path: address, method, agent: false, headers: { Cookie: handed, Origin: appUrl, "Content-Type": "application/json", ...more } }, (res) => {
			let body = "";
			res.on("data", (chunk) => { body += String(chunk); });
			res.on("error", () => {});
			res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
		});
		req.on("upgrade", (_res, socket) => { socket.destroy(); resolve({ status: 101, body: "" }); });
		req.on("error", (error: NodeJS.ErrnoException) => (error.code === "ECONNRESET" ? resolve({ status: -1, body: "" }) : reject(error)));
		req.end(method === "POST" ? "{}" : undefined);
	});
}

const appShown = (page: Page) => page.locator(".sidebar").first().waitFor({ state: "attached", timeout: 20_000 }).then(() => true, () => false);
const lostKeyHint = (page: Page) => page.getByRole("heading", { name: "Please sign in to exxperts again" });
const keptKey = (page: Page) => page.evaluate(() => localStorage.getItem("exxperts.page-key"));
const cookiesOf = async (context: BrowserContext) => (await context.cookies(appUrl)).filter((one) => one.name.startsWith("exxperts_auth"));

try {
	server = startSmokeServer({ env: { ...process.env, ...smokeHomeEnv(tempHome), ...SMOKE_SERVER_AUTH_ENV, PORT: String(port), EXXETA_HOME: repoRoot } });
	await waitUntil(async () => (await fetch(`http://127.0.0.1:${port}/healthz`).catch(() => null))?.ok === true, "the server answers", 60_000);
	// What's new would lie over the second tab where it comes late.
	await authedFetch(`http://127.0.0.1:${port}/api/whats-new/seen`, { method: "POST" });
	const made = await authedFetch(`http://127.0.0.1:${port}/api/persistent-agents`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ displayName: "Garden plans", userName: "Sam" }) });
	check(made.ok, `making a room failed (${made.status})`);
	browser = await chromium.launch();

	// The link a program opens, to a place in the app.
	const context = await browser.newContext();
	const page = await context.newPage();
	const refused: string[] = [];
	const watch = (one: Page) => {
		one.on("response", (res) => { if (res.status() === 401 || res.status() === 403) refused.push(`${res.request().method()} ${new URL(res.url()).pathname} ${res.status()}`); });
		one.on("websocket", (socket) => socket.on("socketerror", (error) => refused.push(`socket ${new URL(socket.url()).pathname} ${error}`)));
	};
	watch(page);
	const link = `${appUrl}${signInPath(SMOKE_AUTH_TOKEN)}#/rooms`;
	await page.goto(link);
	check(await appShown(page), "a sign-in link must open the app");
	check(page.url() === `${appUrl}/#/rooms`, `the link's place stays and its code goes, got ${page.url().replace(/=.*/, "=…")}`);
	check((await keptKey(page))?.length === 64, "the page keeps its key");
	await page.waitForLoadState("networkidle");
	check(refused.length === 0, `nothing of the signed-in page is refused, got ${refused.join(", ")}`);
	const signedIn = await cookiesOf(context);
	check(signedIn.length === 1 && signedIn[0]!.name === `exxperts_auth_${port}` && signedIn[0]!.value !== SMOKE_AUTH_TOKEN, "one cookie, with this port in its name and not the token in it");

	// A second tab, a reload and the room itself, whose chat is a socket.
	const tab = await context.newPage();
	watch(tab);
	await tab.goto(`${appUrl}/`);
	check(await appShown(tab), "a second tab opens by the address alone");
	await tab.getByText("Garden plans").first().click();
	check(await tab.locator(".composer textarea, .composer [contenteditable]").first().isEditable({ timeout: 20_000 }).catch(() => false), "a room opens and takes words");
	await tab.reload();
	check(await appShown(tab), "a reload stays signed in");
	await tab.waitForLoadState("networkidle");
	check(refused.length === 0, `nothing of a second tab, a room or a reload is refused, got ${refused.join(", ")}`);
	await tab.close();

	// The other program, opened in the same browser.
	const visit = await context.newPage();
	await visit.goto(otherUrl);
	check(handed.includes(`exxperts_auth_${port}=`), "the browser hands the cookie to another port, or this check shows nothing");
	check(!handed.includes(SMOKE_AUTH_TOKEN), "the cookie another program gets must not be the token");
	const value = /=([0-9a-f]+)/.exec(handed)?.[1] ?? "";
	const tries: Array<[string, string, Record<string, string>?]> = [
		["GET", "/api/persistent-agents"],
		["GET", "/api/persistent-agents", { "X-Exxperts-Auth": value }],
		["GET", "/api/persistent-agents", { "X-Exxperts-Page-Key": value }],
		["GET", "/%61pi/persistent-agents"],
		["POST", "/api/persistent-agents"],
		["POST", "/auth/page-key"],
		["GET", `/auth/session?token=${value}`],
		["GET", "/ws?reattach=1", { Connection: "Upgrade", Upgrade: "websocket", "Sec-WebSocket-Key": Buffer.from("the sample nonce").toString("base64"), "Sec-WebSocket-Version": "13" }],
	];
	for (const [method, address, more] of tries) {
		const got = await asOther(address, method, more);
		check(got.status === 401 || got.status === 403 || got.status === -1, `another program, ${method} ${address.replace(value, "<its cookie>")}: expected a refusal, got ${got.status}`);
	}
	// And its page, which can have the browser send a request with everything the browser knows.
	const sent = visit.waitForResponse((res) => res.url().includes("/api/remote/disable"), { timeout: 10_000 }).then((res) => res.status(), () => 0);
	await visit.evaluate((url) => fetch(`${url}/api/remote/disable`, { method: "POST", mode: "no-cors", credentials: "include" }).catch(() => {}), appUrl);
	check([401, 403].includes(await sent), `another program's page changes a setting: expected a refusal, got ${await sent}`);
	await visit.close();

	// The same link in another browser, and once more in this one.
	const stranger = await browser.newContext();
	const strangerPage = await stranger.newPage();
	check((await strangerPage.goto(link))?.status() === 403, "a link that has gone opens nothing in another browser");
	await stranger.close();
	await page.goto("about:blank");
	await page.goto(link);
	check(await appShown(page), "a link opened again in its own browser leads on");

	// The page's key is gone from the browser, as after its data was cleared: the page says what to do, and the link does it.
	// First while the app stands open, as in a tab nobody pressed anything in for a week: it goes on and keeps its key again.
	const key = await keptKey(page);
	await page.evaluate(() => localStorage.clear());
	check(await page.evaluate(() => fetch("/api/persistent-agents").then((answer) => answer.status)) === 200, "an open page goes on after its key was cleared from the browser");
	check(key !== null && await keptKey(page) === key, "an open page keeps its key again");
	await page.goto(`${appUrl}/brand/exxperts-logo.png`);
	await page.evaluate(() => localStorage.clear());
	await page.goto(appUrl);
	check(await lostKeyHint(page).waitFor({ timeout: 10_000 }).then(() => true, () => false), "without its key the page says how to sign in");
	if (process.env.SIGN_IN_SHOT) await page.screenshot({ path: process.env.SIGN_IN_SHOT });
	await page.goto(`${appUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}`);
	check(await appShown(page), "the terminal's link signs in again");

	// An open page whose key the server no longer takes comes to the same page by itself.
	await page.evaluate(() => { localStorage.setItem("exxperts.page-key", "0".repeat(64)); sessionStorage.removeItem("exxperts-auth-redirect"); window.dispatchEvent(new Event("focus")); });
	check(await lostKeyHint(page).waitFor({ timeout: 30_000 }).then(() => true, () => false), "a page whose key is refused says how to sign in");
	await context.close();

	// Before the update a browser held the token itself, under either name, and may stand on a bookmark into a room.
	for (const name of ["exxperts_auth", `exxperts_auth_${port}`]) {
		for (const host of ["localhost", "127.0.0.1"]) {
			const older = await browser.newContext();
			await older.addCookies([{ name, value: SMOKE_AUTH_TOKEN, domain: host, path: "/", httpOnly: true, sameSite: "Strict" }, { name: "exxperts_auth_1", value: "another-copy", domain: host, path: "/" }]);
			const updated = await older.newPage();
			await updated.goto(`http://${host}:${port}/#/rooms`);
			check(await appShown(updated) && updated.url() === `http://${host}:${port}/#/rooms`, `${name} at ${host}: a browser from before the update stays signed in where it was, got ${updated.url()}`);
			const held = (await older.cookies(`http://${host}:${port}`)).map((one) => `${one.name}${one.value === SMOKE_AUTH_TOKEN ? " with the token" : ""}`).sort();
			check(JSON.stringify(held) === JSON.stringify(["exxperts_auth_1", `exxperts_auth_${port}`].sort()), `${name} at ${host}: the older cookie is replaced, got ${held.join(", ")}`);
			await older.close();
		}
	}

	// The small window of the desktop app is a page of its own.
	const small = await browser.newContext();
	const smallPage = await small.newPage();
	await smallPage.goto(`${appUrl}${signInPath(SMOKE_AUTH_TOKEN)}`);
	await appShown(smallPage);
	const smallRefused: string[] = [];
	smallPage.on("response", (res) => { if (res.status() === 401) smallRefused.push(new URL(res.url()).pathname); });
	await smallPage.goto(`${appUrl}/ask.html`);
	await smallPage.waitForLoadState("networkidle");
	check(smallRefused.length === 0 && (await smallPage.locator("#root").innerHTML()).length > 0, `the small window reads what it needs, refused: ${smallRefused.join(", ")}`);
	await small.close();

	if (misses.length > 0) throw new Error(`browser sign-in:\n  ${misses.join("\n  ")}`);
	console.log("browser sign-in ui smoke passed");
} finally {
	await browser?.close();
	other.close();
	await stopSmokeServer(server);
	fs.rmSync(tempHome, { recursive: true, force: true });
}
process.exit(0);
