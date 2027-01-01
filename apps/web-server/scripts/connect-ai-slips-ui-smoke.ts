// The slips a new person makes while connecting an AI, against a real spawned
// server and synthetic endpoints (nothing leaves the machine, no real key):
//
// - a key pasted under the wrong company is refused with that company's name,
//   for OpenAI, Mistral, Google and OpenRouter; a good one is saved without a
//   word, and one that could not be checked is saved and says so;
// - an address typed without http:// is completed: http on this computer or
//   nearby, https anywhere else, so that a key never crosses the internet in the
//   open; a server on this computer is called that, not 127.0.0.1;
// - an address and a key somebody gave them connect on the first screen, where a
//   wrong address and a refused key say so in words; an AI nearby that needs no
//   key connects without one;
// - the same AI removed and connected again is the same one: a room on it goes on;
// - a GitHub token for git and gh is no Copilot sign-in;
// - with nothing connected, AI models starts with the ways to connect one;
// - Create a room marks the empty field and says what it wants under it, and a
//   browser that forgot the person's name gets it from their newest room;
// - no: a room made while its model can't answer never closes the dialog on
//   nothing, and says why it doesn't open.
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { chromium, type Route } from "playwright";
import { addressRefusal, completeAddress, looksLikeAddress } from "../src/typed-address.js";
import { isBecomingAddress, readConnectionNote } from "../../web-ui/src/typed-connection.js";
import { openAppHome } from "./smoke-open-app.js";
import { authedFetch, freePort, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

function same(actual: unknown, expected: unknown, message: string): void {
	assert(JSON.stringify(actual) === JSON.stringify(expected), `${message}, got ${JSON.stringify(actual)}`);
}

for (const [typed, whole] of [
	["127.0.0.1:9812/v1", "http://127.0.0.1:9812/v1"], ["localhost:11434/v1", "http://localhost:11434/v1"], ["[::1]:8080", "http://[::1]:8080"], ["mac-mini.local/v1", "http://mac-mini.local/v1"], ["nas:4000", "http://nas:4000"], ["192.168.1.7:4000", "http://192.168.1.7:4000"],
	["llm.example.com/v1", "https://llm.example.com/v1"], ["10.example.com", "https://10.example.com"], ["localhost.example.com", "https://localhost.example.com"], ["172.32.0.1", "https://172.32.0.1"],
	["localhost:x@example.com", "https://localhost:x@example.com"], ["192.168.1.9:80@example.com", "https://192.168.1.9:80@example.com"], ["example\u3002com", "https://example\u3002com"], ["example%2ecom", "https://example%2ecom"], ["example.com\\.local", "https://example.com\\.local"],
	[" https://llm.example.com ", "https://llm.example.com"], ["ftp://x", "ftp://x"], ["", ""], ["/v1", "/v1"],
] as const) same(completeAddress(typed), whole, `"${typed}" as an address`);

for (const address of ["http://localhost:4000/v1", "https://example.com/a@b"]) same(addressRefusal(address), null, `"${address}" is taken`);
for (const address of ["https://localhost:x@example.com", "http://name@example.com/v1", "ftp://example.com"]) assert(addressRefusal(address), `"${address}" is refused`);
for (const text of ["http://127.0.0.1:9831/v1", "https://llm.example.com", "127.0.0.1:9831", "localhost:4000/v1", "nas:4000", "llm.example.com/v1"]) assert(looksLikeAddress(text), `"${text}" is an address`);
for (const text of ["", "sk-synthetic-1", "AIzaSynthetic.key", "atlas-7713", "eyJhbGciOi.eyJzdWIiOiIx.c2lnbmF0dXJl", "two words.com"]) assert(!looksLikeAddress(text), `"${text}" is no address`);

for (const text of ["http:", "http://1", "127.", "localhost", "nas:", "llm.ex"]) assert(isBecomingAddress(text), `"${text}" is on its way to an address`);
for (const text of ["", "h", "127", "sk-", "sk-ant-api03-Ab", "AIzaSynthetic.key", "atlas-7713", "eyJhbGciOi.eyJz"]) assert(!isBecomingAddress(text), `"${text}" is not`);
for (const [note, address, key] of [
	["Address: http://127.0.0.1:9872/v1\nKey: atlas-7713", "http://127.0.0.1:9872/v1", "atlas-7713"],
	["Hi Nina! Use 127.0.0.1:9872/v1, and the key is team-key-4471.", "127.0.0.1:9872/v1", "team-key-4471"],
	["url=https://llm.example.com/v1 key=sk-abcd1234", "https://llm.example.com/v1", "sk-abcd1234"],
	["(https://llm.example.com) password: hunter", "https://llm.example.com", "hunter"],
	["https://llm.example.com one-key-1234 or two-key-1234", "https://llm.example.com", ""],
] as const) same(readConnectionNote(note), { address, key }, `the note ${JSON.stringify(note)}`);
for (const text of ["sk-abcd1234", "http://127.0.0.1:9872/v1", "key: atlas-7713", "two words"]) same(readConnectionNote(text), null, `"${text}" is no note`);

/** Every company's key question, answered by the key's own words; and the keys sent along. What a saved key may use is asked right after (service-models-smoke). */
const questions: string[] = [], keysSent: string[] = [], listed = ["atlas"];
const service = http.createServer((req, res) => {
	const key = String(req.headers["x-goog-api-key"] ?? req.headers.authorization ?? "").replace(/^Bearer /, "");
	const json = (status: number, body: unknown) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
	req.resume();
	keysSent.push(key);
	if (!req.url?.endsWith("/models/user")) questions.push(`${req.method} ${req.url}`);
	if (key.includes("odd")) return json(503, { error: { message: "down" } });
	if (key.includes("wrong")) return req.url?.startsWith("/google") ? json(400, { error: { code: 400, message: "API key not valid. Please pass a valid API key.", status: "INVALID_ARGUMENT", details: [{ reason: "API_KEY_INVALID" }] } }) : json(401, { error: { message: `bad ${key}` } });
	return json(200, { object: "list", data: listed.map((id) => ({ id, object: "model" })) });
});
await new Promise<void>((resolve) => service.listen(0, "127.0.0.1", resolve));
const servicePort = (service.address() as AddressInfo).port;

const home = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-connect-slips-"));
const agentDir = path.join(home, ".exxperts", "agent");
fs.mkdirSync(agentDir, { recursive: true, mode: 0o700 });
fs.writeFileSync(path.join(agentDir, "models.json"), JSON.stringify({ providers: {
	openai: { baseUrl: `http://127.0.0.1:${servicePort}/openai/v1` }, mistral: { baseUrl: `http://127.0.0.1:${servicePort}/mistral` },
	google: { baseUrl: `http://127.0.0.1:${servicePort}/google/v1beta` }, openrouter: { baseUrl: `http://127.0.0.1:${servicePort}/openrouter/api/v1` },
} }), { mode: 0o600 });
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;
const output: string[] = [];
let server: ChildProcessWithoutNullStreams | null = null;
const send = (route: string, method: string, body?: unknown) => authedFetch(`${baseUrl}${route}`, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });

try {
	const env = smokeHomeEnv(home, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: path.join(home, ".exxperts", "app", "personalized-agents") });
	for (const key of Object.keys(env)) if (/_API_KEY$|_OAUTH_TOKEN$|^COPILOT_GITHUB_TOKEN$|^AWS_/.test(key)) delete env[key];
	Object.assign(env, { GH_TOKEN: "synthetic-git-token", GITHUB_TOKEN: "synthetic-git-token", EXXPERTS_GATEWAY_REFRESH_ENABLED: "false", SLIPS_GOOD: "good-synthetic", SLIPS_WRONG: "wrong-synthetic" });
	server = startSmokeServer({ env: env as NodeJS.ProcessEnv, stdio: ["ignore", "pipe", "pipe"] });
	server.stdout.on("data", (chunk) => output.push(String(chunk)));
	server.stderr.on("data", (chunk) => output.push(String(chunk)));
	await waitForServer(server, baseUrl, { tries: 100 });

	const catalog = await (await send("/api/auth/providers", "GET")).json() as { providers: Array<{ id: string; configured: boolean }> };
	same(catalog.providers.filter((provider) => provider.configured).map((provider) => provider.id), [], "a token for git and gh signs nobody in to Copilot");

	for (const [provider, company, asked] of [["openai", "OpenAI", "/openai/v1/models"], ["mistral", "Mistral", "/mistral/v1/models"], ["google", "Google", "/google/v1beta/models?pageSize=1"], ["openrouter", "OpenRouter", "/openrouter/api/v1/key"]] as const) {
		questions.length = 0;
		const refused = await send("/api/auth/api-key", "POST", { provider, key: "wrong-synthetic" });
		const words = (await refused.json() as { error: string }).error;
		assert(refused.status === 400 && words.startsWith(`${company} did not accept this key.`) && !words.includes("wrong-synthetic"), `${company} refuses a key by name, got ${refused.status} ${words}`);
		same(questions, [`GET ${asked}`], `${company} is asked once, where its keys are checked`);
		assert(!fs.readFileSync(path.join(agentDir, "auth.json"), "utf8").includes("wrong-synthetic"), "a refused key is not saved");
		const odd = await (await send("/api/auth/api-key", "POST", { provider, key: "odd-synthetic" })).json() as { ok?: boolean; notice?: string };
		assert(odd.ok && odd.notice?.includes(`couldn't be checked with ${company}`), `a key that can't be checked is saved and says so, got ${JSON.stringify(odd)}`);
		same(await (await send("/api/auth/api-key", "POST", { provider, key: "good-synthetic" })).json(), { ok: true, provider }, `a good ${company} key is saved without a word`);
		assert((await send("/api/auth/logout", "POST", { provider })).ok, `${company} goes again`);
	}

	// A key may be saved as the name of a variable that holds it: what the variable holds is asked about, and the name is what is kept.
	const named = async (key: string) => { questions.length = 0; const answer = await send("/api/auth/api-key", "POST", { provider: "openrouter", key }); return { status: answer.status, ...await answer.json() as { error?: string; notice?: string } }; };
	const savedKey = () => JSON.parse(fs.readFileSync(path.join(agentDir, "auth.json"), "utf8")).openrouter?.key;
	const wrongName = await named("SLIPS_WRONG");
	assert(wrongName.status === 400 && wrongName.error?.startsWith("OpenRouter did not accept this key.") && savedKey() === undefined, `a variable holding a wrong key is refused, got ${JSON.stringify(wrongName)}`);
	same([(await named("SLIPS_GOOD")).notice, questions.length, savedKey()], [undefined, 1, "SLIPS_GOOD"], "a variable holding a good key is saved by its name, without a word");
	const emptyName = await named("SLIPS_NOT_SET");
	assert(emptyName.status === 200 && emptyName.notice?.includes("couldn't be checked with OpenRouter") && savedKey() === "SLIPS_NOT_SET", `a name that holds nothing yet is saved and says so, got ${JSON.stringify(emptyName)}`);
	await new Promise((done) => setTimeout(done, 300));
	same([questions, keysSent.filter((key) => /SLIPS/.test(key))], [[], []], "and the name itself is sent nowhere");
	assert((await send("/api/auth/logout", "POST", { provider: "openrouter" })).ok, "the named key goes again");

	if (!fs.existsSync(chromium.executablePath() || "")) console.log("connect-ai-slips-ui smoke: the server's part passed, the page skipped (Chromium not installed)");
	else {
		const browser = await chromium.launch();
		try {
			const open = async () => {
				const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: process.env.FIRST_RUN_DARK ? "dark" : "light" });
				context.setDefaultTimeout(10_000);
				const page = await context.newPage();
				await openAppHome(page, baseUrl);
				return page;
			};
			let page = await open();
			const shot = async (name: string) => { if (process.env.FIRST_RUN_SHOTS) await page.screenshot({ path: path.join(process.env.FIRST_RUN_SHOTS, `${name}.png`) }); };
			await page.getByRole("button", { name: "More ways to connect" }).click();
			const first = page.locator(".first-run-key");
			// Typed letter by letter, the address stays in its field and in the open; Enter then asks for the key.
			const one = first.locator("input").first();
			for (const typed of [`http://127.0.0.1:${servicePort}/v1`, `127.0.0.1:${servicePort}/v1`]) {
				await one.pressSequentially(typed);
				same([await one.inputValue(), await one.getAttribute("type"), await one.getAttribute("aria-label"), await first.getByLabel("API key").inputValue()], [typed, "text", "Address", ""], "an address typed whole");
				await one.press("Enter");
				assert(await first.getByLabel("API key").evaluate((el) => document.activeElement === el), "Enter goes on to the key");
				await one.fill("");
				same([await first.locator("input").count(), await one.getAttribute("type")], [1, "password"], "emptied, it takes a key again");
			}
			// A friend's whole note.
			await one.evaluate((input, words) => {
				const data = new DataTransfer();
				data.setData("text", words);
				input.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
			}, `Address: http://127.0.0.1:${servicePort}/v1\nKey: wrong-synthetic-1`);
			same([await one.inputValue(), await first.getByLabel("API key").inputValue()], [`http://127.0.0.1:${servicePort}/v1`, "wrong-synthetic-1"], "a note fills both fields");
			await page.waitForTimeout(100);
			assert(await first.getByRole("button", { name: "Connect" }).evaluate((el) => document.activeElement === el), "nothing is sent before Connect, which is next");
			await shot("first-run-note");
			await first.getByRole("button", { name: "Back" }).click();
			await first.getByLabel("API key").fill("friend-synthetic");
			await first.getByLabel("Whose key is it?").selectOption({ label: "Somebody else's: I have an address" });
			const given = first.getByLabel("Address");
			await given.fill(`127.0.0.1:${await freePort()}`);
			same(await first.getByLabel("API key").inputValue(), "friend-synthetic", "the key already typed stays");
			await first.getByRole("button", { name: "Connect" }).click();
			await page.locator(".first-run-error").filter({ hasText: /^Nothing answered at http:\/\/127\.0\.0\.1:\d+(?:\/v1)?\. Check the address/ }).waitFor();
			await given.fill(`127.0.0.1:${servicePort}/v1`);
			await first.getByLabel("API key").fill("wrong-synthetic");
			await first.getByRole("button", { name: "Connect" }).click();
			await page.locator(".first-run-error").filter({ hasText: "The key was refused. Check it with whoever gave it to you." }).waitFor();
			await shot("first-run-address");
			await first.getByLabel("API key").fill("good-synthetic");
			await first.getByLabel("API key").press("Enter");
			await page.getByText("What should we do first?").waitFor();
			const gateways = async () => (await (await send("/api/persistent-agent-ai-profiles/gateways", "GET")).json() as { gateways: Array<{ id: string; providerId: string; label: string }> }).gateways;
			const before = (await gateways())[0]!;
			// Kept with the models: which ones were there to choose from, so that one that comes later is new.
			const chosen = () => { const [saved] = JSON.parse(fs.readFileSync(path.join(home, ".exxperts", "app", "openai-compatible-gateways.json"), "utf8")).gateways; return [saved.roomModels.map((model: { modelId: string }) => model.modelId), saved.offered]; };
			same(chosen(), [["atlas"], ["atlas"]], "what the address listed is kept with what was chosen");
			same(before.label, "AI on this computer", "it is named for where it is");
			assert((await send(`/api/persistent-agent-ai-profiles/gateways/${before.id}`, "DELETE")).ok, "it is removed");
			await page.reload();
			await page.getByRole("button", { name: "More ways to connect" }).click();
			// One that needs no key: Enter, and Enter again at the empty key. Elsewhere nothing is sent without a key.
			await one.fill("llm.example.com/v1");
			await one.press("Enter");
			await first.getByLabel("API key").press("Enter");
			await page.locator(".first-run-error").filter({ hasText: "Enter the key you were given. If there is none, type none." }).waitFor();
			await shot("first-run-no-key-elsewhere");
			await one.fill(`127.0.0.1:${servicePort}/v1`);
			await shot("first-run-no-key");
			await one.press("Enter");
			await first.getByLabel("API key").press("Enter");
			await page.getByText("What should we do first?").waitFor();
			assert((await send(`/api/persistent-agent-ai-profiles/gateways/${before.id}`, "DELETE")).ok, "that one is removed too");
			await page.reload();
			await page.getByRole("button", { name: "More ways to connect" }).click();
			await page.getByRole("button", { name: "in Settings" }).click();
			await page.getByRole("button", { name: "Connect AI" }).waitFor();
			await page.waitForTimeout(300);
			same(await page.getByText("New rooms start with", { exact: true }).count(), 0, "with nothing connected, there is no default to choose");

			await page.getByRole("button", { name: "Connect AI" }).click();
			await page.getByRole("button", { name: "Add address" }).click();
			const address = page.getByRole("dialog", { name: "Add an AI by its address" }).getByLabel("Address");
			await address.fill(`127.0.0.1:${servicePort}/v1`);
			await page.getByRole("dialog", { name: "Add an AI by its address" }).getByLabel("API key").fill("good-synthetic");
			same(await address.inputValue(), `http://127.0.0.1:${servicePort}/v1`, "the address is completed as the person moves on");
			await page.getByRole("button", { name: "Connect", exact: true }).click();
			await page.locator(".provider-window-foot").getByRole("button", { name: "Add AI" }).click();
			await page.getByText("AI on this computer added. Your rooms can use its models now.").waitFor();
			same((await gateways())[0]!.providerId, before.providerId, "at the same address it is the same AI again");
			same(chosen(), [["atlas"], ["atlas"]], "the window keeps what it listed too");
			listed.push("borealis");
			const listWindow = page.getByRole("dialog", { name: "Models from AI on this computer" });
			/** Opens the list, presses this model's tick where one is named, and saves. */
			const saveList = async (shows: string, tick?: string) => {
				await page.getByRole("button", { name: "Manage AI on this computer" }).click();
				await page.getByRole("menuitem", { name: "Models", exact: true }).click();
				await listWindow.getByText(shows).first().waitFor();
				if (tick) await listWindow.getByRole("checkbox", { name: tick }).click();
				await listWindow.getByRole("button", { name: "Save", exact: true }).click();
				await listWindow.waitFor({ state: "detached" });
			};
			await saveList("borealis");
			same(chosen(), [["atlas"], ["atlas", "borealis"]], "one that was there and left out isn't new later");
			listed.pop();
			await saveList("atlas");
			same(chosen(), [["atlas"], ["atlas", "borealis"]], "nor where it was away at the next save");
			listed.push("borealis");
			await saveList("borealis", "borealis");
			listed.pop();
			// As saved by an app that didn't keep what was there to choose from.
			const store = path.join(home, ".exxperts", "app", "openai-compatible-gateways.json"), { gateways: [kept], ...rest } = JSON.parse(fs.readFileSync(store, "utf8"));
			fs.writeFileSync(store, JSON.stringify({ ...rest, gateways: [{ ...kept, offered: undefined }] }), { mode: 0o600 });
			await saveList("borealis", "borealis");
			same(chosen(), [["atlas"], ["atlas", "borealis"]], "one that is away and unticked isn't new when it comes back");
			await page.keyboard.press("Escape");
			await page.context().close();

			// A browser that has made no room yet, but the rooms know the name.
			const firstRoom = await (await send("/api/persistent-agents", "POST", { displayName: "First Room", userName: "Robin Synthetic" })).json() as { status: { id: string } };
			const models = `/api/persistent-agents/${firstRoom.status.id}/models`;
			assert((await send(models, "PUT", { conversation: { provider: before.providerId, model: "atlas" } })).ok, "the room has a model of its own");
			page = await open();
			const looksUpName = new Promise<Route>((resolve) => void page.route(/\/api\/your-name$/, resolve, { times: 1 }));
			await page.getByRole("button", { name: "New room" }).first().click();
			const known = page.locator(".create-room-form");
			const knownName = known.getByRole("textbox", { name: "Your name" });
			await known.waitFor();
			// While the answer is on its way the field isn't there: it would go again under the person's hands. A press waits for it, and two make one room.
			const lookup = await looksUpName;
			same(await knownName.count(), 0, "no field shows while the name is looked up");
			await known.getByRole("textbox", { name: "Room name" }).fill("Second Room");
			const makes: string[] = [];
			page.on("request", (request) => { if (request.method() === "POST" && new URL(request.url()).pathname === "/api/persistent-agents") makes.push(request.postData() ?? ""); });
			await known.getByRole("textbox", { name: "Room name" }).press("Enter");
			await known.getByRole("textbox", { name: "Room name" }).press("Enter");
			same([makes.length, await knownName.count()], [0, 0], "nothing is made before the name is known");
			await lookup.continue();
			await known.waitFor({ state: "detached" });
			same(makes.map((made) => JSON.parse(made).userName), ["Robin Synthetic"], "one room is made, with the name the rooms know");
			await page.context().close();
			page = await open();
			// Nobody knows it: it is asked for.
			await page.route(/\/api\/(?:account|your)-name$/, (route) => route.fulfill({ json: { name: null, yourName: null, inRooms: null } }));
			await page.getByRole("button", { name: "New room" }).first().click();
			const form = page.locator(".create-room-form");
			const name = form.getByRole("textbox", { name: "Your name" });
			await name.waitFor();
			await form.getByRole("button", { name: "Create room" }).click();
			const job = form.locator("textarea");
			await form.getByText("Say what it should do, or give it a name.").waitFor();
			same(await job.getAttribute("aria-invalid"), "true", "the empty field is the one marked");
			await job.fill("Compare three kettles");
			same(await form.locator(".create-room-needed").count(), 0, "the mark goes as the field is filled");
			await name.fill("");
			await form.getByRole("button", { name: "Create room" }).click();
			const line = form.getByText("What should it call you?");
			await line.waitFor();
			same([await name.getAttribute("aria-invalid"), await name.getAttribute("aria-describedby")], ["true", await line.getAttribute("id")], "the name's line belongs to the name's field");
			if (process.env.FIRST_RUN_SHOTS) await page.screenshot({ path: path.join(process.env.FIRST_RUN_SHOTS, "create-room-needed.png") });

			// No: the model of a new room can't answer.
			const gateway = (await (await send("/api/persistent-agent-ai-profiles/gateways", "GET")).json() as { gateways: Array<{ providerId: string }> }).gateways[0]!;
			assert((await send("/api/auth/logout", "POST", { provider: gateway.providerId })).ok, "the only AI is signed out");
			await name.fill("Robin Synthetic");
			await form.getByRole("button", { name: "Create room" }).click();
			await form.waitFor({ state: "detached" });
			await page.getByText(/atlas on AI on this computer|AI on this computer has no key|has no key saved|No AI is connected/i).first().waitFor();
			await page.context().close();

			// Removed and connected again, the room's own model answers as before.
			const conversation = async () => (await (await send(models, "GET")).json() as { models: { conversation: { effective: { model: string } | null } } }).models.conversation.effective?.model ?? null;
			await send(`/api/persistent-agent-ai-profiles/gateways/${gateway.providerId}`, "DELETE");
			same(await conversation(), null, "with its AI removed, the room waits");
			assert((await send("/api/persistent-agent-ai-profiles/gateways", "POST", { label: "Atlas", baseUrl: `http://127.0.0.1:${servicePort}/v1/`, key: "good-synthetic", roomModels: [{ modelId: "atlas" }], maintenanceModel: "atlas" })).ok, "it is connected again");
			same(await conversation(), "atlas", "and the room goes on");

			// The AI is gone for a while: AI models says so, not that all is well, and asks again.
			service.closeAllConnections();
			await new Promise((resolve) => service.close(resolve));
			page = await open();
			await page.getByRole("link", { name: /First Room/ }).first().click();
			const box = page.locator(".composer-box textarea").first();
			await box.fill("Are you there?");
			await box.press("Enter");
			await page.getByText(/could not be reached on this computer/).first().waitFor({ timeout: 40_000 });
			await page.keyboard.press("ControlOrMeta+,");
			await page.getByRole("dialog").getByRole("button", { name: "AI models" }).first().click();
			const row = page.locator(".ai-profile-row-group").filter({ hasText: "Atlas" });
			await row.getByText("Didn't answer at the last try. Is it running?").waitFor();
			await shot("no-answer");
			await page.setViewportSize({ width: 390, height: 844 });
			await page.waitForTimeout(300);
			await shot("no-answer-phone");
			assert(await row.evaluate((el) => el.scrollWidth <= el.clientWidth), "it fits a phone");
			await page.setViewportSize({ width: 1280, height: 900 });
			await row.getByRole("button", { name: "Try again" }).click();
			await page.getByText(/Nothing answered at/).waitFor();
			await new Promise<void>((resolve) => service.listen(servicePort, "127.0.0.1", resolve));
			await row.getByRole("button", { name: "Try again" }).click();
			await row.locator(".ai-profile-models-toggle").waitFor();
			same(await row.getByRole("button", { name: "Try again" }).count(), 0, "back again, nothing is left to try");
			await page.context().close();
		} finally {
			await browser.close();
		}
		console.log("connect-ai-slips-ui smoke: ok");
	}
} catch (error) {
	console.error(output.join("").slice(-4000));
	throw error;
} finally {
	service.closeAllConnections();
	service.close();
	if (server) await stopSmokeServer(server);
	fs.rmSync(home, { recursive: true, force: true });
}
