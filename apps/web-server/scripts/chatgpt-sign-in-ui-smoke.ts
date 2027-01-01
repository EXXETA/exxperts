// Connecting a ChatGPT plan through OpenAI's sign-in for apps, in a real
// browser against a real spawned server, with OpenAI's page, its sign-in
// service and its API played here (nothing leaves the machine, no account):
//
// - a no on its page connects nothing and says so;
// - a yes saves the sign-in, and the first job is answered through OpenAI's
//   public API, with the room's tools in one group;
// - a sign-in about to end is renewed, and the new refresh token takes the old
//   one's place;
// - no: a spent plan is said once, in words, and not asked again;
// - the sign-in from before stays one press away, from the first screen and in
//   AI models, and a sign-in made that way goes on working;
// - Settings closed while the page waits shows the same sign-in when it opens
//   again.
import { createHash } from "node:crypto";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, type Page } from "playwright";
import { openAppHome } from "./smoke-open-app.js";
import { authedFetch, freePort, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";

if (!fs.existsSync(chromium.executablePath() || "")) {
	console.log("chatgpt-sign-in-ui smoke skipped (Chromium not installed)");
	process.exit(0);
}

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

function same(actual: unknown, expected: unknown, message: string): void {
	assert(JSON.stringify(actual) === JSON.stringify(expected), `${message}, got ${JSON.stringify(actual)}`);
}

const JOB = "Plan three days in Lisbon";
const ANSWER = "Day one: Alfama on foot.";
const CLIENT = "oaiapp_synthetic";
let page_: URLSearchParams | null = null;
let turn = 0;
let spent = false;
const tokenCalls: Array<Record<string, string>> = [];
const calls: Array<{ key: string; body: any }> = [];
const idToken = (claims: object) => `e30.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.synthetic`;
const openai = http.createServer((req, res) => {
	let raw = "";
	req.on("data", (chunk) => { raw += chunk; });
	req.on("end", () => {
		const json = (status: number, body: unknown) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
		if (req.url === "/auth/api/accounts/oauth/token") {
			const asked = Object.fromEntries(new URLSearchParams(raw));
			tokenCalls.push(asked);
			turn++;
			if (asked.grant_type === "authorization_code" && createHash("sha256").update(asked.code_verifier ?? "").digest("base64url") !== page_?.get("code_challenge")) return json(400, { error: "invalid_grant" });
			return json(200, { access_token: `access-${turn}`, refresh_token: `refresh-${turn}`, expires_in: 3600, scope: page_?.get("scope"), id_token: idToken({ aud: CLIENT, nonce: page_?.get("nonce"), exp: Math.floor(Date.now() / 1000) + 600 }) });
		}
		if (req.url === "/api/v1/responses") {
			calls.push({ key: String(req.headers.authorization), body: JSON.parse(raw) });
			if (spent) return json(429, { error: { code: "subscription_sharing_usage_limit_exceeded", type: "invalid_request_error", message: "Synthetic limit." } });
			res.writeHead(200, { "content-type": "text/event-stream" });
			const item = { type: "message", id: "msg_1", role: "assistant", status: "completed", content: [{ type: "output_text", text: ANSWER, annotations: [] }] };
			for (const event of [
				{ type: "response.created", response: { id: "resp_1" } },
				{ type: "response.output_item.added", output_index: 0, item: { ...item, status: "in_progress", content: [] } },
				{ type: "response.content_part.added", output_index: 0, content_index: 0, item_id: "msg_1", part: { type: "output_text", text: "", annotations: [] } },
				{ type: "response.output_text.delta", output_index: 0, content_index: 0, item_id: "msg_1", delta: ANSWER },
				{ type: "response.output_item.done", output_index: 0, item },
				{ type: "response.completed", response: { id: "resp_1", status: "completed", usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 } } },
			]) res.write(`data: ${JSON.stringify(event)}\n\n`);
			return res.end();
		}
		return json(404, {});
	});
});
await new Promise<void>((resolve) => openai.listen(0, "127.0.0.1", resolve));
const openaiUrl = `http://127.0.0.1:${(openai.address() as AddressInfo).port}`;

const root = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-chatgpt-"));
const home = path.join(root, "home");
const agentDir = path.join(home, ".exxperts", "agent");
fs.mkdirSync(agentDir, { recursive: true, mode: 0o700 });
const authFile = path.join(agentDir, "auth.json");
const saved = () => (fs.existsSync(authFile) ? JSON.parse(fs.readFileSync(authFile, "utf8")) : {})["openai-codex"];
// The server's own calls to OpenAI reach the stand-in instead, and none may go to ChatGPT's own backend.
const detour = path.join(root, "detour.mjs");
fs.writeFileSync(detour, `const real = globalThis.fetch;
globalThis.fetch = (to, init) => {
	const url = String(to?.url ?? to);
	if (url.startsWith("https://auth.openai.com/")) return real(url.replace("https://auth.openai.com", ${JSON.stringify(`${openaiUrl}/auth`)}), init);
	if (url.startsWith("https://api.openai.com/")) return real(url.replace("https://api.openai.com", ${JSON.stringify(`${openaiUrl}/api`)}), init);
	if (/openai\\.com|chatgpt\\.com/.test(url)) throw new Error("no call may go to " + url);
	return real(to, init);
};
`);
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;
const output: string[] = [];
let server: ChildProcessWithoutNullStreams | null = null;

try {
	const env = smokeHomeEnv(home, { NODE_OPTIONS: `--import ${pathToFileURL(detour).href}`, PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: path.join(home, ".exxperts", "app", "personalized-agents") });
	for (const key of Object.keys(env)) if (/_API_KEY$|_OAUTH_TOKEN$|_GITHUB_TOKEN$|^AWS_/.test(key)) delete env[key];
	server = startSmokeServer({ env: env as NodeJS.ProcessEnv });
	server.stdout.on("data", (chunk) => output.push(String(chunk)));
	server.stderr.on("data", (chunk) => output.push(String(chunk)));
	await waitForServer(server, baseUrl, { tries: 100 });

	const browser = await chromium.launch();
	try {
		const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
		context.setDefaultTimeout(10_000);
		await context.route("**/api/account-name", (route) => route.fulfill({ json: { name: "Alex Example" } }));
		let say: "wait" | "no" | "yes" = "no";
		await context.route("https://auth.openai.com/**", (route) => {
			const url = new URL(route.request().url());
			if (url.pathname !== "/api/accounts/authorize") return route.fulfill({ contentType: "text/html", body: "<title>The way before</title>" });
			page_ = url.searchParams;
			same([page_.get("client_id"), page_.get("agent_name_hint")], ["dynamic_agent_client", "exxperts"], "the page is told which app asks");
			const back = new URL(page_.get("redirect_uri") ?? "");
			if (say === "wait") return route.fulfill({ contentType: "text/html", body: "<title>ChatGPT</title>" });
			back.search = new URLSearchParams({ state: page_.get("state") ?? "", ...(say === "yes" ? { code: "synthetic-code", client_id: CLIENT } : { error: "access_denied" }) }).toString();
			return route.fulfill({ status: 302, headers: { location: back.href } });
		});
		const page = await context.newPage();
		const shot = async (name: string, on: Page = page) => { if (process.env.FIRST_RUN_SHOTS) await on.screenshot({ path: path.join(process.env.FIRST_RUN_SHOTS, `${name}.png`) }); };
		await openAppHome(page, baseUrl);
		const way = page.locator("button.first-run-way").filter({ hasText: "ChatGPT" });
		await way.click();
		await page.locator(".first-run-error").filter({ hasText: "ChatGPT didn't connect. Try again." }).waitFor();
		same([saved(), tokenCalls.length], [undefined, 0], "a no saves nothing and asks for no token");
		const hostId = page_!.get("ext_agent_host_id");

		// The way from before, from the pending row; the new one's page is let go.
		say = "wait";
		await Promise.all([context.waitForEvent("page"), way.click()]);
		await page.getByText("Finish in the tab that opened").waitFor();
		await page.bringToFront();
		await shot("chatgpt-waiting");
		const [before] = await Promise.all([context.waitForEvent("page"), page.getByRole("button", { name: "Try the other sign-in" }).click()]);
		await page.getByText("This is ChatGPT's other sign-in page.").waitFor();
		same(await page.getByRole("button", { name: "Try the other sign-in" }).count(), 0, "pressed, it says so and is gone");
		await before.waitForURL(/auth\.openai\.com\/oauth\/authorize/);
		await page.locator(".first-run").getByRole("button", { name: "Cancel" }).click();

		say = "yes";
		await way.click();
		const job = page.getByRole("textbox", { name: "First job" });
		await job.waitFor();
		const { expires, ...kept } = saved();
		assert(expires > Date.now() + 50 * 60_000, "it is good for almost an hour");
		same([kept.type, kept.access, kept.refresh, kept.clientId, "id_token" in kept], ["oauth", "access-1", "refresh-1", CLIENT, false], "the sign-in is saved, without who the person is");
		same(page_!.get("ext_agent_host_id"), hostId, "this installation says the same id each time");
		await job.fill(JOB);
		await page.waitForFunction(() => [...document.querySelectorAll<HTMLInputElement>("input")].some((input) => input.value === "Alex Example"));
		await job.press("Enter");
		await page.getByRole("main").getByText(ANSWER).first().waitFor({ timeout: 20_000 });
		assert(calls.every((call) => call.key === "Bearer access-1"), "every call carries the sign-in's own token");
		const asked = calls.find((call) => JSON.stringify(call.body.input).includes(JOB) && call.body.tools)!.body;
		assert(asked.store === false && asked.stream === true && asked.tools.every((tool: any) => tool.type !== "function") && asked.tools.some((tool: any) => tool.type === "namespace" && tool.tools.length > 3), `the room's tools go in one group, got ${JSON.stringify(asked.tools).slice(0, 200)}`);

		// About to end: renewed before the next call.
		const all = JSON.parse(fs.readFileSync(authFile, "utf8"));
		all["openai-codex"].expires = Date.now() - 1;
		fs.writeFileSync(authFile, JSON.stringify(all), { mode: 0o600 });
		const box = page.locator(".composer-box textarea").first();
		await box.fill("And day two?");
		await box.press("Enter");
		await page.getByRole("main").getByText(ANSWER).nth(1).waitFor({ timeout: 20_000 });
		same([tokenCalls.length, tokenCalls[1]!.grant_type, tokenCalls[1]!.client_id, tokenCalls[1]!.refresh_token, saved().refresh, calls.at(-1)!.key], [2, "refresh_token", CLIENT, "refresh-1", "refresh-2", "Bearer access-2"], "it is renewed once and the new tokens are kept");

		spent = true;
		const before429 = calls.length;
		await box.fill("And day three?");
		await box.press("Enter");
		await page.getByText(/usage limit/i).first().waitFor({ timeout: 20_000 });
		await page.waitForTimeout(2500);
		// The room may still be finding its name from the message before.
		same(calls.slice(before429).filter((call) => JSON.stringify(call.body.input).includes("And day three?")).length, 1, "a spent plan is asked once");
		await shot("chatgpt-spent");

		await page.keyboard.press("ControlOrMeta+,");
		await page.locator(".settings-dialog-nav button").filter({ hasText: "AI models" }).first().click();
		await page.locator("[data-provider-id=openai-codex]").getByText(/^Connected \(experimental\), \d+ models?\s*$/).waitFor();
		await shot("chatgpt-row");
		await page.locator("[data-provider-id=openai-codex] .ai-profile-menu-btn").click();
		const [again] = await Promise.all([context.waitForEvent("page"), page.getByRole("menuitem", { name: "Try the other sign-in" }).click()]);
		await again.waitForURL(/auth\.openai\.com\/oauth\/authorize/);
		await page.locator("[data-provider-id=openai-codex]").getByRole("button", { name: "Cancel" }).click();
		same(saved().clientId, CLIENT, "leaving it unfinished keeps the sign-in there was");

		// Settings closed while the page waits: opened again, the sign-in still stands there, and one page is enough.
		const openModels = async () => {
			await page.keyboard.press("ControlOrMeta+,");
			await page.locator(".settings-dialog-nav button").filter({ hasText: "AI models" }).first().click();
		};
		const chatgpt = page.locator("[data-provider-id=openai-codex]");
		say = "wait";
		await chatgpt.locator(".ai-profile-menu-btn").click();
		const [waiting] = await Promise.all([context.waitForEvent("page"), page.getByRole("menuitem", { name: "Sign in again" }).click()]);
		await waiting.waitForURL(/auth\.openai\.com/);
		await page.bringToFront();
		await page.keyboard.press("Escape");
		await page.locator(".settings-dialog-nav").waitFor({ state: "detached" });
		await openModels();
		await chatgpt.getByText("Finish signing in in your browser…").waitFor();
		await chatgpt.getByRole("button", { name: "Cancel" }).waitFor();
		await shot("chatgpt-still-waiting");
		const callsBefore = tokenCalls.length;
		const back = new URL(page_!.get("redirect_uri") ?? "");
		back.search = new URLSearchParams({ state: page_!.get("state") ?? "", code: "synthetic-code", client_id: CLIENT }).toString();
		await waiting.goto(back.href);
		await page.bringToFront();
		await chatgpt.getByText(/^Connected \(experimental\), \d+ models?\s*$/).waitFor();
		same(tokenCalls.length, callsBefore + 1, "the page that waited signs in, once");

		// One made the way before is told apart.
		const older = JSON.parse(fs.readFileSync(authFile, "utf8"));
		older["openai-codex"] = { type: "oauth", access: "earlier", refresh: "earlier", expires: Date.now() + 3_600_000, accountId: "account" };
		fs.writeFileSync(authFile, JSON.stringify(older), { mode: 0o600 });
		const status = await (await authedFetch(`${baseUrl}/api/auth/status`)).json() as { providers: Array<{ id: string; chatgptSignIn?: string }> };
		same(status.providers.find((provider) => provider.id === "openai-codex")?.chatgptSignIn, "earlier", "a sign-in from before is known as one");
	} finally {
		await browser.close();
	}
	const log = output.join("");
	assert(!/access-\d|refresh-\d|synthetic-code/.test(log), "no token and no code reaches the log");
	console.log("chatgpt-sign-in-ui smoke: ok");
} catch (error) {
	console.error(output.join("").slice(-4000));
	throw error;
} finally {
	openai.closeAllConnections();
	openai.close();
	if (server) await stopSmokeServer(server);
	fs.rmSync(root, { recursive: true, force: true });
}
