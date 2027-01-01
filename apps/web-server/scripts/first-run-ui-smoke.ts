// The first run on an empty profile, on the page itself, against a real spawned
// server and synthetic endpoints (nothing leaves the machine, no real account):
//
// - with a Claude plan: one press on Claude, Claude Code's own sign-in, then the
//   first job is typed and Enter makes a room named after it, open and answering
//   it. No Settings, no window, and All rooms never shows on the way;
// - with an API key: a key that can only be one company's connects as it is
//   pasted, on its suggested model, and is saved for that company only;
// - with nothing to pay with: OpenRouter's own page makes a key for this app,
//   which works on its free models alone, and a day's limit reached says so;
// - no: without Claude Code, or with one too old, the page gives the command
//   that fixes it and looks again; a sign-in left halfway is cancelled and leaves
//   everything pressable; a
//   no on OpenRouter's page, or an answer to another sign-in, connects nothing; a
//   refused key says so in place and connects nothing; a key other companies
//   could have made is sent nowhere until the person says whose it is;
// - the name on the computer's account is offered, never one that names a role;
// - what another assistant knows is checked under the first job and comes along: the
//   room's first answer knows it already. Left out again, or passed by, nothing does.
//   Refused once the room is made, the job goes on and the notes stand there to save;
// - on a shared server and a view-only phone the page keeps its own steps.
import { type ChildProcessWithoutNullStreams } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium, type Page } from "playwright";
import { apiKeyOwner } from "../../web-ui/src/api-key-owner.js";
import { claudeCodeStandIn, type ClaudeCodeStandIn, SIGNED_OUT } from "./claude-code-stand-in.js";
import * as words from "../../web-ui/src/memory-import-words.js";
import { authedFetch, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, freePort } from "./smoke-server-process.js";
import { openAppHome } from "./smoke-open-app.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

const waitUntil = waitEvery(100);

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

function same(actual: unknown, expected: unknown, message: string): void {
	assert(JSON.stringify(actual) === JSON.stringify(expected), `${message}, got ${JSON.stringify(actual)}`);
}

// The words alone, before any browser: whose key a text is.
same(["sk-ant-api03-x", "sk-or-v1-x", "sk-proj-x", "AIzaSyx", "sk-x", "whatever"].map(apiKeyOwner), ["anthropic-api-key", "openrouter", "openai", "google", null, null], "a key is known by its start, and a start several companies use names none");

{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("first run ui smoke: the words passed, the page skipped (Chromium not installed)");
		process.exit(0);
	}
}

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "..", "..", "..");
const JOB = "Plan three days in Lisbon with two kids and no car";
const ANSWER = "Day one: Alfama on foot.";
const KEY = "sk-ant-api03-synthetic";

// Anthropic, played here: the key check and each answer.
let keyRefused = false, keyUnanswered = false;
const keyChecks: string[] = [];
// OpenRouter, played here too: the key its sign-in makes, and its free models.
const FREE_KEY = "sk-or-v1-synthetic";
let freeKeyMade = FREE_KEY;
let freeDaySpent = false;
let challenge = "";
/** What each answer was asked with, as text. */
const asked: string[] = [];
const freeAsked: Array<{ model?: string; key: string }> = [];
const endpoint = http.createServer((req, res) => {
	let raw = "";
	req.on("data", (chunk) => { raw += chunk; });
	req.on("end", () => {
		const json = (status: number, body: unknown) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
		if (req.method === "POST") asked.push(raw);
		if (req.method === "GET") {
			keyChecks.push(String(req.headers["x-api-key"] ?? ""));
			if (keyUnanswered) return json(503, {});
			return keyRefused ? json(401, { type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } }) : json(200, { data: [{ type: "model", id: "claude-opus-5-5" }], has_more: false });
		}
		const body = JSON.parse(raw || "{}") as { model?: string; code?: string; code_verifier?: string };
		if (req.url === "/openrouter/api/v1/auth/keys") {
			const proven = createHash("sha256").update(body.code_verifier ?? "").digest("base64url") === challenge;
			return body.code === "synthetic-code" && proven ? json(200, { key: freeKeyMade }) : json(403, { error: { message: `Invalid code ${body.code}` } });
		}
		if (req.url?.startsWith("/openrouter/")) {
			freeAsked.push({ model: body.model, key: String(req.headers.authorization ?? "") });
			if (freeDaySpent) return json(429, { error: { message: "Rate limit exceeded: free-models-per-day. Add 10 credits to unlock 1000 free model requests per day", code: 429 } });
			res.writeHead(200, { "content-type": "text/event-stream" });
			for (const choice of [{ delta: { role: "assistant", content: ANSWER }, finish_reason: null }, { delta: {}, finish_reason: "stop" }]) res.write(`data: ${JSON.stringify({ id: "gen-1", object: "chat.completion.chunk", model: "maker/some-model:free", choices: [{ index: 0, ...choice }] })}\n\n`);
			return res.end("data: [DONE]\n\n");
		}
		res.writeHead(200, { "content-type": "text/event-stream" });
		const send = (type: string, data: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
		send("message_start", { message: { id: "msg_1", type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, usage: { input_tokens: 10, output_tokens: 1 } } });
		send("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
		send("content_block_delta", { index: 0, delta: { type: "text_delta", text: ANSWER } });
		send("content_block_stop", { index: 0 });
		send("message_delta", { delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 8 } });
		send("message_stop", {});
		res.end();
	});
});

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-first-run-"));
const servers: ChildProcessWithoutNullStreams[] = [];
const serverOutput: string[] = [];
// A provider key in the shell that runs the smoke would connect an AI before the first visit.
const PROVIDER_CREDENTIAL = /_API_KEY$|_OAUTH_TOKEN$|^(COPILOT_GITHUB_TOKEN|GH_TOKEN|GITHUB_TOKEN|HF_TOKEN|GOOGLE_APPLICATION_CREDENTIALS|GOOGLE_CLOUD_PROJECT|GCLOUD_PROJECT|AWS_ACCESS_KEY_ID|AWS_SECRET_ACCESS_KEY|AWS_PROFILE|AWS_BEARER_TOKEN_BEDROCK)$/;

/** A server on a profile nobody has used, with Anthropic's addresses played by the endpoint here. */
async function emptyProfile(name: string, endpointUrl: string): Promise<{ baseUrl: string; agentDir: string; claude: ClaudeCodeStandIn }> {
	const home = path.join(tempRoot, name);
	const agentDir = path.join(home, ".exxperts", "agent");
	const agentsRoot = path.join(home, ".exxperts", "app", "personalized-agents");
	for (const dir of [agentDir, agentsRoot]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
	const claude = claudeCodeStandIn(path.join(tempRoot, `${name}-claude`), { status: SIGNED_OUT, endpoint: endpointUrl });
	claude.installed(false);
	fs.writeFileSync(path.join(agentDir, "models.json"), JSON.stringify({ providers: { "anthropic-api-key": { baseUrl: endpointUrl } } }), { mode: 0o600 });
	const port = await freePort();
	const baseUrl = `http://127.0.0.1:${port}`;
	// The server's own calls to OpenRouter reach the endpoint here instead.
	const detour = path.join(tempRoot, `${name}-detour.mjs`);
	fs.writeFileSync(detour, `const real = globalThis.fetch;\nglobalThis.fetch = (to, init) => { const url = String(to?.url ?? to); return url.startsWith("https://openrouter.ai/") ? real(url.replace("https://openrouter.ai", ${JSON.stringify(`${endpointUrl}/openrouter`)}), init) : real(to, init); };\n`);
	const env = smokeHomeEnv(home, { NODE_OPTIONS: `--import ${pathToFileURL(detour).href}`, PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, EXXPERTS_CLAUDE_CODE: claude.file });
	for (const key of Object.keys(env)) if (PROVIDER_CREDENTIAL.test(key)) delete env[key];
	const server = startSmokeServer({ env: env as NodeJS.ProcessEnv });
	servers.push(server);
	server.stdout.on("data", (chunk) => serverOutput.push(String(chunk)));
	server.stderr.on("data", (chunk) => serverOutput.push(String(chunk)));
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "server ready");
	return { baseUrl, agentDir, claude };
}

const FIRST_JOB = { name: "First job" } as const;
const way = (page: Page, name: string) => page.locator("button.first-run-way").filter({ hasText: name });

/** Under the first job: what another assistant said is pasted, checked, and comes along. */
async function bringAlong(page: Page, pasted: string, notes: number): Promise<void> {
	const sheet = page.locator(".memory-import");
	await sheet.getByLabel(words.PASTE_LABEL).fill(pasted);
	await sheet.getByRole("button", { name: words.CONTINUE, exact: true }).click();
	await page.locator('.memory-import[data-step="review"]').waitFor();
	same(await sheet.getByLabel(words.SAVE_INTO).count(), 0, "no room is asked for: there is none yet");
	await shot(page, "along-review");
	await sheet.getByRole("button", { name: words.alongLabel(notes), exact: true }).click();
	await sheet.waitFor({ state: "detached" });
	await page.locator(".first-run-memory").getByText(words.alongTitle(notes)).waitFor();
	await waitUntil(() => page.getByRole("textbox", FIRST_JOB).evaluate((el) => document.activeElement === el), "the keys are on the job again");
}
const yourName = async (baseUrl: string): Promise<string | null> => (await (await authedFetch(`${baseUrl}/api/your-name`)).json() as { yourName: { name: string } | null }).yourName?.name ?? null;
const roomNotes = async (baseUrl: string): Promise<string[]> => {
	const [room] = await (await authedFetch(`${baseUrl}/api/persistent-agents`)).json() as Array<{ id: string }>;
	const body = await (await authedFetch(`${baseUrl}/api/persistent-agents/${room!.id}/memory/entries`)).json() as { topics: Array<{ entries: Array<{ text: string; source?: string }> }> };
	return body.topics.flatMap((topic) => topic.entries.map((entry) => `${entry.text} (${entry.source})`)).sort();
};

const colorScheme = process.env.FIRST_RUN_DARK ? "dark" : "light";
/** Pictures are kept sharp. */
const sharp = process.env.FIRST_RUN_SHOTS ? { deviceScaleFactor: 2 } : {};

/** A picture of the page, where one was asked for (FIRST_RUN_SHOTS=<folder>). */
async function shot(page: Page, name: string): Promise<void> {
	if (process.env.FIRST_RUN_SHOTS) await page.screenshot({ path: path.join(process.env.FIRST_RUN_SHOTS, `${name}.png`) });
}

/** Pastes as a person does: the browser's own paste event, with the text on it. */
async function paste(page: Page, text: string): Promise<void> {
	await page.getByRole("textbox", { name: "API key" }).evaluate((input, words) => {
		const data = new DataTransfer();
		data.setData("text", words);
		input.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
	}, text);
}

try {
	await new Promise<void>((resolve) => endpoint.listen(0, "127.0.0.1", resolve));
	const endpointUrl = `http://127.0.0.1:${(endpoint.address() as AddressInfo).port}`;
	const [plan, key, free] = await Promise.all(["plan", "key", "free"].map((name) => emptyProfile(name, endpointUrl)));
	const browser = await chromium.launch();
	try {
		// 1. A Claude plan, from nothing to an answer.
		{
			const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme, ...sharp });
			await ctx.route("**/api/account-name", (route) => route.fulfill({ json: { name: "Alex Example" } }));
			ctx.setDefaultTimeout(10_000);
			const page = await ctx.newPage();
			// Every page heading the person passes, so a screen shown for a moment is caught too.
			await page.addInitScript(() => {
				const seen: string[] = ((window as any).headingsSeen = []);
				new MutationObserver(() => {
					const heading = document.querySelector("h1")?.textContent;
					if (heading && seen.at(-1) !== heading) seen.push(heading);
				}).observe(document, { subtree: true, childList: true, characterData: true });
			});
			await openAppHome(page, plan.baseUrl);
			// As the app opens for the first time: no page named in the address.
			await page.goto(`${plan.baseUrl}/`);
			await way(page, "Claude").waitFor({ timeout: 15000 });
			const titles = () => page.locator("button.first-run-way b").allInnerTexts();
			same(await titles(), ["Continue with ChatGPT", "Continue with Claude", "No plan? Start free"], "the plans people have are offered, and a way in without one");
			same(await page.locator("button.first-run-way.is-lead b").allInnerTexts(), ["Continue with ChatGPT"], "one is marked to start with: the one that needs nothing installed");
			assert(await page.getByRole("textbox", { name: "API key" }).count() === 0 && !(await page.locator(".first-run").innerText()).includes("Claude Code"), "nothing asks for a key or names a program before it is needed");
			await shot(page, "first-screen");
			assert(!await page.locator(".sidebar").isVisible(), "no menu before there is anything in it");
			assert(await page.locator(".home-connect-card, .home-first-room").count() === 0, "the page's own first steps give way to the first run");

			// No: Claude Code isn't there, and then it is too old.
			const setup = page.locator(".claude-code-setup");
			await way(page, "Claude").click();
			await setup.getByText("Claude Code is missing").waitFor();
			await waitUntil(() => setup.getByRole("button", { name: "Get Claude Code" }).evaluate((el) => document.activeElement === el), "the keyboard is on the way on");
			await setup.getByText("Do it in a terminal instead").click();
			assert((await setup.locator("code").innerText()).includes("claude.ai/install"), "the page gives Anthropic's own install command");
			assert(await way(page, "ChatGPT").isDisabled(), "one AI at a time");
			await shot(page, "claude-install");
			await setup.getByRole("button", { name: "Look again" }).click();
			await setup.getByText("Nothing has changed yet.").waitFor();
			await setup.getByRole("button", { name: "Look again" }).waitFor();
			plan.claude.set({ version: "2.1.100" });
			plan.claude.installed(true);
			await setup.getByRole("button", { name: "Look again" }).click();
			await setup.getByText(/Yours is version 2\.1\.100/).waitFor();
			same(await setup.locator("code").innerText(), "claude update", "an old one gets the update command");
			await shot(page, "claude-update");

			// No: a sign-in left halfway.
			plan.claude.set({ version: "2.1.355" });
			await setup.getByRole("button", { name: "Look again" }).click();
			await page.getByText("Finish in your browser").waitFor();
			await waitUntil(() => plan.claude.signInOpen(), "Claude Code opens its own sign-in");
			assert(await way(page, "ChatGPT").isDisabled(), "one sign-in at a time");
			await shot(page, "claude-sign-in");
			await page.getByRole("button", { name: "Open it again" }).click();
			await page.getByText("Still no page?").waitFor();
			await waitUntil(() => plan.claude.signInOpen(), "Claude Code opens its page again");
			await shot(page, "claude-sign-in-again");
			await page.reload();
			await page.getByText("Finish in your browser").waitFor();
			same(await titles(), ["Continue with ChatGPT", "No plan? Start free"], "the others stay");
			// What a page says before its rooms are read is not part of the passing: it counts from here.
			await page.evaluate(() => { (window as any).headingsSeen.length = 0; });
			await page.locator(".first-run").getByRole("button", { name: "Cancel" }).press("Enter");
			await waitUntil(() => way(page, "ChatGPT").isEnabled(), "a sign-in left by a reload can still be cancelled, and leaves every way pressable");
			assert(await way(page, "Claude").evaluate((el) => document.activeElement === el), "the keyboard is back on the row it came from");
			same(await page.locator("button.first-run-way.is-lead b").allInnerTexts(), ["Continue with Claude"], "where Claude Code already is, Claude leads");
			await waitUntil(() => !plan.claude.signInOpen(), "a cancelled sign-in stops Claude Code's");
			assert(!fs.existsSync(path.join(plan.agentDir, "auth.json")) || !fs.readFileSync(path.join(plan.agentDir, "auth.json"), "utf8").includes("anthropic"), "a cancelled sign-in saves nothing");

			// Yes.
			await way(page, "Claude").click();
			await waitUntil(() => plan.claude.signInOpen(), "Claude Code opens its sign-in again");
			plan.claude.allowSignIn();
			const job = page.getByRole("textbox", FIRST_JOB);
			await job.waitFor({ timeout: 15000 });
			await waitUntil(() => job.evaluate((el) => document.activeElement === el), "the job's box holds the cursor");
			same(await page.getByRole("textbox", { name: "Your name" }).count(), 0, "the job is all it asks for at first");
			await shot(page, "first-job");

			// What another assistant knows: left out again, then changed and brought.
			const memory = page.locator(".first-run-memory");
			await memory.press("Enter");
			await bringAlong(page, "- Lives in Zurich\n- Is allergic to hazelnuts", 2);
			await memory.getByRole("button", { name: words.ALONG_DROP }).click();
			await memory.getByText(words.FIRST_ASKS).waitFor();
			await waitUntil(() => job.evaluate((el) => document.activeElement === el), "left out, the keys are on the job again");
			await memory.click();
			// Left out by mistake, they are still there to look at.
			await page.locator('.memory-import[data-step="review"]').getByRole("button", { name: words.BACK, exact: true }).click();
			await bringAlong(page, "- Lives in Zurich\n- Is allergic to hazelnuts\n- Has a boat", 3);
			await memory.getByRole("button", { name: words.ALONG_CHANGE }).click();
			await page.locator(".memory-import-note").filter({ hasText: "Has a boat" }).locator("input").click();
			await page.locator(".memory-import").getByRole("button", { name: words.alongLabel(2), exact: true }).click();
			await memory.getByText(words.alongTitle(2)).waitFor();
			await shot(page, "first-job-along");
			await waitUntil(() => job.evaluate((el) => document.activeElement === el), "changed, the keys are on the job again");
			same(asked.length, 0, "no AI is asked to read them");
			await page.keyboard.type(JOB);
			await waitUntil(async () => await page.getByRole("textbox", { name: "Your name" }).inputValue() === "Alex Example", "the account's name is filled in");
			await shot(page, "first-job-typed");
			await page.evaluate(() => {
				const seen = ((window as any).unsentSeen = [] as string[]);
				window.setInterval(() => {
					if (document.querySelector(".empty-chat")) seen.push("the empty room");
					const box = document.querySelector<HTMLTextAreaElement>(".workbench .composer textarea");
					if (box?.value && getComputedStyle(box).color !== "rgba(0, 0, 0, 0)") seen.push(`the box holds "${box.value}"`);
				}, 8);
			});
			await page.keyboard.press("Enter");
			await page.getByRole("main").getByText(ANSWER).waitFor({ timeout: 20000 });
			same(await page.evaluate(() => [...new Set((window as any).unsentSeen as string[])]), [], "the job stands in the chat from the start: no empty room and no unsent message flash by");
			same(await page.locator(".bubble-row.user").filter({ hasText: JOB }).count(), 1, "the job was sent once");
			same(await page.locator(".composer-box textarea").first().inputValue(), "", "the message box is empty again");
			same((await page.evaluate(() => (window as any).headingsSeen as string[])).filter((heading) => heading !== "Welcome to exxperts" && heading !== "What should we do first?"), [], "the first run goes from Welcome straight to the room");
			const rooms = await (await authedFetch(`${plan.baseUrl}/api/persistent-agents`)).json() as Array<{ displayName: string }>;
			same(rooms.map((room) => room.displayName), ["Three days in Lisbon"], "one room, named after its job");
			same(await yourName(plan.baseUrl), null, "a name only filled in from the account isn't the person's in Settings");
			same(await roomNotes(plan.baseUrl), ["Is allergic to hazelnuts (ChatGPT)", "Lives in Zurich (ChatGPT)"], "exactly the ticked notes came along");
			const first = asked.find((body) => body.includes(JOB) && body.includes("hazelnuts"));
			assert(first && !first.includes("Has a boat"), "the first answer knows them already");
			same(await page.locator(".memory-import").count(), 0, "nothing more is asked");
			same(JSON.parse(fs.readFileSync(path.join(plan.agentDir, "auth.json"), "utf8")), { anthropic: { type: "claude_code" } }, "only the choice is saved, and nothing of the login");
			await ctx.close();
		}

		// 2. An API key.
		{
			const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme, ...sharp, hasTouch: true, isMobile: true });
			// An account with no person's name on it: the field asks.
			await ctx.route("**/api/account-name", (route) => route.fulfill({ json: { name: null } }));
			ctx.setDefaultTimeout(10_000);
			const page = await ctx.newPage();
			await openAppHome(page, key.baseUrl);
			await way(page, "ChatGPT").waitFor({ timeout: 15000 });
			await shot(page, "first-screen-phone");
			await page.getByRole("button", { name: "More ways to connect" }).click();
			const field = page.getByRole("textbox", { name: "API key" });
			await field.waitFor({ timeout: 15000 });

			// No: a start several companies use waits for the person.
			await paste(page, "sk-1234synthetic");
			const whose = page.getByRole("combobox", { name: "Whose key is it?" });
			await shot(page, "first-screen-more-phone");
			same(await whose.inputValue(), "", "no company is guessed");
			await page.waitForTimeout(300);
			assert(keyChecks.length === 0 && await page.getByRole("button", { name: "Connect", exact: true }).isDisabled(), "a key that could be another company's is sent nowhere, and Connect waits for whose it is");
			const widths = await page.locator(".first-run, .first-run-key, button.first-run-way").evaluateAll((rows) => rows.map((row) => Math.round(row.getBoundingClientRect().width)));
			same(new Set(widths).size, 1, `every row keeps the first run's width with a key in its field: ${widths}`);
			await field.fill("");

			// No: a refused key.
			keyRefused = true;
			await paste(page, KEY);
			await page.locator(".first-run-error").filter({ hasText: /did not accept this key/ }).waitFor({ timeout: 10000 });
			assert(await way(page, "Claude").isEnabled() && await field.inputValue() === KEY, "a refused key stays in its field, and every way can be pressed");
			assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "nothing runs past a phone's edge");

			// Yes: pasted again, it connects by itself, also where the company gives no answer just now, and the next page says so.
			keyRefused = false;
			keyUnanswered = true;
			await field.fill("");
			await paste(page, KEY);
			const job = page.getByRole("textbox", FIRST_JOB);
			await job.waitFor({ timeout: 15000 });
			keyUnanswered = false;
			await page.getByRole("status").filter({ hasText: "It couldn't be checked with Anthropic just now" }).waitFor();
			await shot(page, "first-job-key-unchecked-phone");
			assert(keyChecks.every((sent) => sent === KEY), `only the person's key was checked, got ${JSON.stringify(keyChecks)}`);
			const { profiles } = await (await authedFetch(`${key.baseUrl}/api/persistent-agent-ai-profile`)).json() as { profiles: Array<{ provider: { id: string }; ready: boolean; processes?: { persistentRoom: { models: unknown[] } } }> };
			const added = profiles.find((profile) => profile.provider.id === "anthropic-api-key");
			assert(added?.ready && added.processes?.persistentRoom.models.length === 1, `the key's one suggested model is allowed, got ${JSON.stringify(added)}`);

			// No name known: Enter asks for it, once, and the job waits.
			await page.getByRole("button", { name: "Compare three popular city e-bikes" }).click();
			same(await job.inputValue(), "Compare three popular city e-bikes", "an idea fills the box and sends nothing");
			await page.keyboard.press("Enter");
			const called = page.getByRole("textbox", { name: "What should it call you?" });
			await called.waitFor();
			assert(await called.evaluate((el) => document.activeElement === el), "the keyboard is where the name goes");
			same(await page.getByRole("alert").count(), 0, "asking a name is no error");
			await shot(page, "first-job-name-phone");
			await page.keyboard.type("Sam");

			// No: the notes that were to come along are refused. The job goes on, and they stand there, ticked, to save again.
			await page.locator(".first-run-memory").click();
			await bringAlong(page, "- Rides to work", 1);
			await shot(page, "first-job-along-phone");
			assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "with notes along nothing runs past a phone's edge");
			let refused = 0;
			await ctx.route("**/memory/import", (route) => route.request().method() === "POST" && refused++ === 0 ? route.fulfill({ status: 409, json: { error: "The room is busy." } }) : route.fallback());
			await job.press("Enter");
			const sheet = page.locator(".memory-import");
			await sheet.getByText(words.ALONG_FAILED).waitFor({ timeout: 20000 });
			await page.getByRole("main").getByText(ANSWER).waitFor({ timeout: 20000 });
			same(await roomNotes(key.baseUrl), [], "refused, nothing is in the room");
			await shot(page, "along-refused-phone");
			await sheet.getByRole("button", { name: words.saveLabel(1), exact: true }).click();
			await page.locator('.memory-import[data-step="done"]').waitFor();
			same(await roomNotes(key.baseUrl), ["Rides to work (ChatGPT)"], "saved from there, it is in the room once");
			await ctx.close();
		}

		// 3. No plan and no key.
		{
			const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme, ...sharp });
			await ctx.route("**/api/account-name", (route) => route.fulfill({ json: { name: "Alex Example" } }));
			// OpenRouter's page, answered at once as the person would.
			let say: "no" | "another" | "yes" = "no";
			await ctx.route("https://openrouter.ai/auth?**", (route) => {
				const asked = new URL(route.request().url()).searchParams;
				same([asked.get("code_challenge_method"), asked.get("key_label")], ["S256", "exxperts"], "the page is asked for a key that proves who gets it");
				challenge = asked.get("code_challenge") ?? "";
				const back = new URL(asked.get("callback_url") ?? "");
				same(back.hostname, "localhost", "the answer comes back to this computer");
				if (say !== "no") back.search = new URLSearchParams({ code: "synthetic-code", state: say === "yes" ? asked.get("state") ?? "" : "another" }).toString();
				return route.fulfill({ status: 302, headers: { location: back.href } });
			});
			ctx.setDefaultTimeout(10_000);
			const page = await ctx.newPage();
			await openAppHome(page, free.baseUrl);
			const authFile = path.join(free.agentDir, "auth.json");
			const saved = () => fs.existsSync(authFile) && fs.readFileSync(authFile, "utf8").includes("openrouter");

			// What it costs in place of money is said before anything opens, and a no there opens nothing.
			let tabs = 0;
			ctx.on("page", () => { tabs++; });
			await way(page, "Start free").click();
			const agree = page.getByRole("group", { name: "No plan? Start free" });
			await agree.getByText("The AI companies may train on what you write, so keep private things out.").waitFor();
			await agree.getByText("there is a limit each day").waitFor();
			same(await page.evaluate(() => document.activeElement?.textContent), "Continue", "the keyboard stands on the way on");
			await shot(page, "free-asked");
			await page.setViewportSize({ width: 390, height: 844 });
			await shot(page, "free-asked-phone");
			await page.setViewportSize({ width: 1280, height: 900 });
			await agree.getByRole("button", { name: "Not now" }).click();
			await agree.waitFor({ state: "detached" });
			same(tabs, 0, "a no opens no page");
			const startFree = async () => { await way(page, "Start free").click(); await agree.getByRole("button", { name: "Continue" }).click(); };

			await startFree();
			await page.locator(".first-run-error").filter({ hasText: "OpenRouter didn't connect. Try again." }).waitFor();
			assert(!saved(), "a no saves nothing");

			say = "another";
			const [other] = await Promise.all([ctx.waitForEvent("page"), startFree()]);
			await other.getByText("This page belongs to another sign-in").waitFor();
			assert(!saved() && await page.getByText("Finish in the tab that opened").isVisible(), "an answer to another sign-in connects nothing, and this one goes on waiting");
			await page.locator(".first-run").getByRole("button", { name: "Cancel" }).click();

			say = "yes";
			await waitUntil(() => way(page, "Start free").isEnabled(), "it can be pressed again");
			// A saved key that starts with "!" is run as a command, so an answer may never put one there.
			const ran = path.join(free.agentDir, "ran");
			freeKeyMade = `!touch ${ran}`;
			await startFree();
			await page.locator(".first-run-error").filter({ hasText: "OpenRouter didn't connect. Try again." }).waitFor();
			assert(!saved() && !fs.existsSync(ran), "an answer that is no key of OpenRouter's is neither saved nor run");
			freeKeyMade = FREE_KEY;
			await startFree();
			const job = page.getByRole("textbox", FIRST_JOB);
			await job.waitFor({ timeout: 15000 });
			same(JSON.parse(fs.readFileSync(authFile, "utf8")), { openrouter: { type: "api_key", key: FREE_KEY } }, "the key is saved as a pasted one is");
			assert(await page.locator(".first-run-memory").isVisible(), "the offer is there, and passing it by is a no");
			await job.fill(JOB);
			await waitUntil(async () => await page.getByRole("textbox", { name: "Your name" }).inputValue() !== "", "the name is filled in");
			await page.getByRole("textbox", { name: "Your name" }).fill("Robin Example");
			await job.press("Enter");
			await page.getByRole("main").getByText(ANSWER).waitFor({ timeout: 20000 });
			same(await yourName(free.baseUrl), "Robin Example", "a name that was typed is the person's in Settings too");
			assert(freeAsked.length > 0 && freeAsked.every((one) => one.model === "openrouter/free" && one.key === `Bearer ${FREE_KEY}`), `only free models are asked, got ${JSON.stringify(freeAsked)}`);

			freeDaySpent = true;
			const box = page.locator(".composer-box textarea").first();
			await box.fill("And day two?");
			await box.press("Enter");
			await page.getByText(/has used up today's free answers/).first().waitFor({ timeout: 20000 });
			await shot(page, "free-day-spent");
			await ctx.close();
		}

		// A window as low as a small laptop's: what an address needs, Connect among it, is in sight as it is typed.
		{
			const ctx = await browser.newContext({ viewport: { width: 1570, height: 700 }, colorScheme, ...sharp });
			await ctx.route("**/api/persistent-agent-room/model-status", (route) => route.fulfill({ json: { ready: false, providers: [] } }));
			await ctx.route("**/api/persistent-agents", (route) => route.request().method() === "GET" ? route.fulfill({ json: [] }) : route.fallback());
			ctx.setDefaultTimeout(10_000);
			const page = await ctx.newPage();
			await openAppHome(page, plan.baseUrl);
			await page.getByRole("button", { name: "More ways to connect" }).click();
			await page.getByRole("textbox", { name: "API key or address" }).pressSequentially("ai.example.com/v1");
			await page.waitForTimeout(300);
			const connect = (await page.getByRole("button", { name: "Connect", exact: true }).boundingBox())!;
			assert(connect.y > 0 && connect.y + connect.height <= 700, `Connect is in sight in a low window (it ends at ${Math.round(connect.y + connect.height)} of 700)`);
			await shot(page, "low-window-address");
			await ctx.close();
		}

		// 4. Where setting up an AI is someone else's, the page keeps its own steps.
		for (const context of [{ remote: false, capability: "full", sharedServer: true, person: { id: "admin-1", name: "Alex", admin: true } }, { remote: true, capability: "read-only", sharedServer: false }]) {
			const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme, ...sharp });
			await ctx.route("**/api/remote/client-context", (route) => route.fulfill({ json: context }));
			await ctx.route("**/api/persistent-agent-room/model-status", (route) => route.fulfill({ json: { ready: false, providers: [] } }));
			await ctx.route("**/api/persistent-agents", (route) => route.request().method() === "GET" ? route.fulfill({ json: [] }) : route.fallback());
			ctx.setDefaultTimeout(10_000);
			const page = await ctx.newPage();
			await openAppHome(page, plan.baseUrl);
			await page.locator(".home-connect-card").waitFor({ timeout: 15000 });
			assert(await page.locator(".first-run").count() === 0, `no first run for ${JSON.stringify(context)}`);
			await ctx.close();
		}
	} finally {
		await browser.close();
	}

	// The computer's account: a person's name as it stands, a bare word with a capital, and no role or code.
	const answer = await (await authedFetch(`${plan.baseUrl}/api/account-name`)).json() as { name: string | null };
	assert(answer.name === null || typeof answer.name === "string", `the account's name is a name or none, got ${JSON.stringify(answer)}`);
	console.log("first-run-ui smoke: ok");
} catch (error) {
	console.error(serverOutput.join("").slice(-6000));
	throw error;
} finally {
	endpoint.closeAllConnections();
	endpoint.close();
	await Promise.all(servers.map((server) => stopSmokeServer(server)));
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
