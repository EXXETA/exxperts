// An AI connected, gone wrong, and connected again, in the running app against a
// synthetic service (nothing leaves the machine, no real account):
//
// - removed and connected again with or without the "/v1" people leave off, it is
//   the same AI, so a room on it goes on by itself;
// - its key refused while a room works: the message that wasn't sent keeps its
//   Try again above the notice, and the row says the key wasn't accepted;
// - "Replace key" puts the keyboard in the key's field. No: a wrong key is said
//   there and saved nowhere, by the window and by the row's own field, and a text
//   that is no address is refused without being repeated. An AI that is off takes
//   the key, with a word that it wasn't checked. Yes: a pasted note leaves its key
//   alone, and once it is saved the room's notice is gone and stays gone;
// - with every AI removed, AI models still has the free way in, and says what to
//   do on the page that opens;
// - a room that stands open says at once that its AI is gone, and goes on by itself
//   once it is back;
// - an AI nearby that needs no key is connected without one. No: one that does need
//   it says so at the key's field, and an address elsewhere is asked nothing before
//   the key is there.
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, type Locator } from "playwright";
import { addressRefusal, completeAddress } from "../src/typed-address.js";
import { isSameAddress, readKeyInNote } from "../../web-ui/src/typed-connection.js";
import { openAddMenu } from "./memory-panel-smoke-parts.js";
import { openAppHome } from "./smoke-open-app.js";
import { authedFetch, freePort, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

const waitUntil = waitEvery(100);

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

function same(actual: unknown, expected: unknown, message: string): void {
	assert(JSON.stringify(actual) === JSON.stringify(expected), `${message}, got ${JSON.stringify(actual)}`);
}

for (const [text, key] of [["Key: atlas-7713", "atlas-7713"], ["Address: http://127.0.0.1:9/v1\nKey: atlas-7713", "atlas-7713"], ["atlas-7713", null], ["a key for you", null]] as const) same(readKeyInNote(text), key, `the key in ${JSON.stringify(text)}`);
same([isSameAddress("http://localhost:4000/v1/", "localhost:4000"), isSameAddress("http://localhost:4000", "http://localhost:4001")], [true, false], "an address with and without its /v1 is one");
for (const typed of ["Address: http://127.0.0.1:9/v1 Key: secret-7713", "sk-secret-7713"]) {
	const refusal = addressRefusal(completeAddress(typed));
	assert(refusal && !refusal.includes("7713"), `${JSON.stringify(typed)} is refused without its key, got ${refusal}`);
}

/** The AI at its address: one key is good, and it changes. */
let goodKey = "first-synthetic-1";
let asksForKey = true;
const service = http.createServer((req, res) => {
	let raw = "";
	req.on("data", (chunk) => { raw += chunk; });
	req.on("end", () => {
		const json = (status: number, body: unknown) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
		if (req.url === "/openrouter/api/v1/auth/keys") return json(200, { key: "sk-or-v1-synthetic" });
		if (asksForKey && req.headers.authorization !== `Bearer ${goodKey}`) return json(401, { error: { message: "no such key" } });
		if (req.method === "GET") return json(200, { object: "list", data: [{ id: "atlas", object: "model" }] });
		const { model } = JSON.parse(raw || "{}") as { model?: string };
		res.writeHead(200, { "content-type": "text/event-stream" });
		for (const choice of [{ delta: { role: "assistant", content: "Breakfast is at eight." }, finish_reason: null }, { delta: {}, finish_reason: "stop" }]) res.write(`data: ${JSON.stringify({ id: "a", object: "chat.completion.chunk", model, choices: [{ index: 0, ...choice }] })}\n\n`);
		res.end("data: [DONE]\n\n");
	});
});
await new Promise<void>((resolve) => service.listen(0, "127.0.0.1", resolve));
const servicePort = (service.address() as AddressInfo).port;
const serviceUrl = `http://127.0.0.1:${servicePort}`;

const home = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-connect-again-"));
const agentDir = path.join(home, ".exxperts", "agent");
fs.mkdirSync(agentDir, { recursive: true, mode: 0o700 });
// The server's own calls to OpenRouter reach the service here instead.
const detour = path.join(home, "detour.mjs");
fs.writeFileSync(detour, `const real = globalThis.fetch;\nglobalThis.fetch = (to, init) => { const url = String(to?.url ?? to); return url.startsWith("https://openrouter.ai/") ? real(url.replace("https://openrouter.ai", ${JSON.stringify(`${serviceUrl}/openrouter`)}), init) : real(to, init); };\n`);
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;
const output: string[] = [];
let server: ChildProcessWithoutNullStreams | null = null;
const send = (route: string, method: string, body?: unknown) => authedFetch(`${baseUrl}${route}`, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
const GATEWAYS = "/api/persistent-agent-ai-profiles/gateways";
const savedKeys = () => JSON.parse(fs.readFileSync(path.join(agentDir, "auth.json"), "utf8")) as Record<string, { key?: string }>;

try {
	const env = smokeHomeEnv(home, { NODE_OPTIONS: `--import ${pathToFileURL(detour).href}`, PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: path.join(home, ".exxperts", "app", "personalized-agents") });
	for (const key of Object.keys(env)) if (/_API_KEY$|_OAUTH_TOKEN$|^COPILOT_GITHUB_TOKEN$|^AWS_/.test(key)) delete env[key];
	server = startSmokeServer({ env: env as NodeJS.ProcessEnv, stdio: ["ignore", "pipe", "pipe"] });
	server.stdout.on("data", (chunk) => output.push(String(chunk)));
	server.stderr.on("data", (chunk) => output.push(String(chunk)));
	await waitForServer(server, baseUrl, { tries: 100 });

	// The same AI again, however its address is written.
	const connect = async (address: string) => {
		const answer = await send(GATEWAYS, "POST", { label: "Atlas", baseUrl: address, key: goodKey, roomModels: [{ modelId: "atlas" }], maintenanceModel: "atlas" });
		const { gateway } = await answer.json() as { gateway: { id: string; providerId: string } };
		assert(answer.ok, `${address} is connected`);
		return gateway;
	};
	let gateway = await connect(`${serviceUrl}/v1`);
	const { providerId } = gateway;
	const room = await (await send("/api/persistent-agents", "POST", { displayName: "Haus Linde", userName: "Robin Synthetic" })).json() as { status: { id: string } };
	const models = `/api/persistent-agents/${room.status.id}/models`;
	assert((await send(models, "PUT", { conversation: { provider: providerId, model: "atlas" } })).ok, "the room has a model of its own");
	const garden = await (await send("/api/persistent-agents", "POST", { displayName: "Garden", userName: "Robin Synthetic" })).json() as { status: { id: string } };
	assert((await send(`/api/persistent-agents/${garden.status.id}/models`, "PUT", { conversation: { provider: providerId, model: "atlas" } })).ok, "and so has a second one");
	const roomModel = async () => (await (await send(models, "GET")).json() as { models: { conversation: { effective: { model: string } | null } } }).models.conversation.effective?.model ?? null;
	for (const again of [serviceUrl, `${serviceUrl}/v1/`]) {
		await send(`${GATEWAYS}/${gateway.id}`, "DELETE");
		same(await roomModel(), null, "with its AI removed, the room waits");
		gateway = await connect(again);
		same([gateway.providerId, await roomModel()], [providerId, "atlas"], `connected again at ${again}, the room goes on`);
	}
	await send(`${GATEWAYS}/${gateway.id}`, "DELETE");
	const elsewhere = await connect(`${serviceUrl}/other/v1`);
	assert(elsewhere.providerId !== providerId, "another address is another AI");
	await send(`${GATEWAYS}/${elsewhere.id}`, "DELETE");
	gateway = await connect(serviceUrl);

	// A key is asked about before it takes the place of one that works.
	const wrong = await send("/api/auth/api-key", "POST", { provider: providerId, key: "wrong-synthetic-1" });
	same([wrong.status, (await wrong.json() as { error: string }).error, savedKeys()[providerId]?.key], [400, "The key was refused. Check it with whoever gave it to you.", goodKey], "the row's own field refuses a wrong key, and the saved one stays");

	if (!fs.existsSync(chromium.executablePath() || "")) console.log("connect-ai-again-ui smoke: the server passed, the pages skipped (Chromium not installed)");
	else {
		const browser = await chromium.launch();
		try {
			const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: process.env.FIRST_RUN_DARK ? "dark" : "light" });
			context.setDefaultTimeout(10_000);
			const page = await context.newPage();
			/** At desktop and phone size, where pictures were asked for (FIRST_RUN_SHOTS=<folder>). */
			const shot = async (name: string) => {
				if (!process.env.FIRST_RUN_SHOTS) return;
				await page.screenshot({ path: path.join(process.env.FIRST_RUN_SHOTS, `${name}.png`) });
				await page.setViewportSize({ width: 390, height: 844 });
				await page.waitForTimeout(300);
				await page.screenshot({ path: path.join(process.env.FIRST_RUN_SHOTS, `${name}-phone.png`) });
				await page.setViewportSize({ width: 1280, height: 900 });
				await page.waitForTimeout(300);
			};
			const paste = (field: Locator, text: string) => field.evaluate((input, words) => {
				const data = new DataTransfer();
				data.setData("text", words);
				input.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
			}, text);
			await openAppHome(page, baseUrl);
			await page.getByRole("link", { name: /Haus Linde/ }).first().click();
			const box = page.locator(".composer-box textarea").first();
			await box.fill("When is breakfast?");
			await box.press("Enter");
			await page.getByText("Breakfast is at eight.").first().waitFor({ timeout: 20_000 });

			// The key is changed at the other end, and the rooms find out: one with nothing in it yet, whose first screen fills the
			// window, so the notice would lie over the message, and the one that has worked.
			goodKey = "second-synthetic-2";
			const notice = page.locator(".workbench:not(.room-frame) .room-model-notice");
			const again = page.getByRole("button", { name: "Try again" }).last();
			const inView = async (what: string) => {
				await notice.waitFor({ timeout: 20_000 });
				await again.waitFor();
				await page.waitForTimeout(400);
				const [button, line] = [(await again.boundingBox())!, (await notice.boundingBox())!];
				assert(button.y + button.height <= line.y, `${what}: the message that wasn't sent keeps its Try again above the notice, got ${button.y + button.height} and ${line.y}`);
			};
			await page.setViewportSize({ width: 1280, height: 640 });
			// What an empty room's first screen asks of Home may come after the message: it must not push that one down.
			await page.route("**/api/home", async (route) => { await new Promise((done) => setTimeout(done, 250)); await route.continue(); });
			await page.getByRole("link", { name: /Garden/ }).first().click();
			await page.getByPlaceholder("Ask Garden…").waitFor();
			await box.fill("What can go out in May?");
			await box.press("Enter");
			await inView("a new room");
			await page.setViewportSize({ width: 1280, height: 900 });
			await shot("key-refused-new-room");
			await page.getByRole("link", { name: /Haus Linde/ }).first().click();
			await page.getByText("Breakfast is at eight.").first().waitFor();
			await box.fill("Write a note for the guests that breakfast is at eight, and that the bakery van comes on Sundays");
			await box.press("Enter");
			await inView("a room at work");
			await shot("key-refused-room");

			await notice.getByRole("button", { name: "Replace key" }).click();
			const row = page.locator(`[data-provider-id="${providerId}"]`);
			await row.getByText("Not accepted at the last try").waitFor();
			const window = page.getByRole("dialog", { name: "Edit Atlas" });
			const key = window.getByLabel("API key");
			await waitUntil(() => key.evaluate((el) => document.activeElement === el), "the keyboard is in the key's field");
			await page.keyboard.type("wrong-synthetic-3");
			await page.keyboard.press("Enter");
			await window.getByText("The key was refused. Check it with whoever gave it to you.").waitFor();
			same(savedKeys()[providerId]?.key, "first-synthetic-1", "a wrong key takes no saved one's place");
			await shot("key-refused-window");
			// A note, pasted over it: the address is the one it has.
			await paste(key, `Hi! The address is still ${serviceUrl}/v1 and the new key: ${goodKey}`);
			same([await key.inputValue(), await window.getByLabel("Address").inputValue()], [goodKey, serviceUrl], "a note leaves its key, and the address as it was");
			await key.press("Enter");
			await window.waitFor({ state: "detached" });
			same(savedKeys()[providerId]?.key, goodKey, "the right one is saved");
			await waitUntil(async () => await row.count() === 0, "Settings closes, for the person came from the room");
			await waitUntil(async () => await notice.count() === 0, "the room no longer says its key is refused");
			await waitUntil(async () => await page.getByRole("main").getByText("Breakfast is at eight.").count() === 2, "and the message goes by itself");
			await page.reload();
			await waitUntil(async () => await page.getByRole("main").getByText("Breakfast is at eight.").count() === 2, "the answer is there when it is opened again");
			await page.waitForTimeout(500);
			same(await notice.count(), 0, "and nothing about a key");

			// Off for the night, it has said nothing about the key.
			await page.keyboard.press("ControlOrMeta+,");
			await page.getByRole("dialog").getByRole("button", { name: "AI models" }).first().click();
			const manage = async (item: string) => { await row.getByRole("button", { name: "Manage Atlas" }).click(); await page.getByRole("menuitem", { name: item }).click(); };
			await manage("Edit address or key");
			await waitUntil(() => window.getByLabel("Address").evaluate((el) => document.activeElement === el), "Edit starts at the address");
			await window.getByLabel("Address").fill(`Address: ${serviceUrl} Key: secret-7713`);
			await window.getByLabel("API key").fill("third-synthetic-3");
			await window.getByRole("button", { name: "Save" }).click();
			await window.getByText("That isn't an address.").waitFor();
			same(await window.getByRole("alert").filter({ hasText: "7713" }).count(), 0, "what was typed there is not repeated");
			await window.getByLabel("Address").fill(serviceUrl);
			service.closeAllConnections();
			await new Promise((resolve) => service.close(resolve));
			await window.getByRole("button", { name: "Save" }).click();
			await window.waitFor({ state: "detached" });
			await page.getByText("The key is saved. It couldn't be checked with Atlas just now").waitFor();
			await new Promise<void>((resolve) => service.listen(servicePort, "127.0.0.1", resolve));

			// Without its key it says that; without any AI, the free way in is here too.
			await manage("Remove key");
			await row.getByText("No key saved").waitFor();
			const free = page.locator('[data-provider-id="openrouter"]');
			await free.getByText("No plan?").waitFor();
			await free.getByText("The AI companies may train on what you write.").waitFor();
			await manage("Remove account…");
			await page.getByRole("menuitem", { name: "Remove", exact: true }).click();
			await row.waitFor({ state: "detached" });
			await waitUntil(async () => /No AI is connected/.test((await notice.allTextContents()).join()), "the open room says at once that no AI is left, with nothing sent");
			same(await page.getByText(/couldn't be checked with Atlas/).count(), 0, "nothing more is said of its key");
			await shot("nothing-connected");
			let answered = false;
			await context.route("https://openrouter.ai/auth?**", (route) => {
				const asked = new URL(route.request().url()).searchParams;
				if (!answered) return route.fulfill({ body: "OpenRouter" });
				const back = new URL(asked.get("callback_url") ?? "");
				back.search = new URLSearchParams({ code: "synthetic-code", state: asked.get("state") ?? "" }).toString();
				return route.fulfill({ status: 302, headers: { location: back.href } });
			});
			await free.getByRole("button", { name: "Start free" }).click();
			await free.getByText("Make a free account there, or sign in, then allow exxperts.").waitFor();
			await page.bringToFront();
			await shot("start-free-open");
			await free.getByRole("button", { name: "Cancel" }).click();
			answered = true;
			await free.getByRole("button", { name: "Start free" }).click();
			await free.locator(".ai-profile-models-toggle").waitFor({ timeout: 15_000 });
			const profiles = await (await send("/api/persistent-agent-ai-profile", "GET")).json() as { profiles: Array<{ provider: { id: string }; ready: boolean; processes?: { persistentRoom: { models: Array<{ model: string }> } } }> };
			same(profiles.profiles.filter((profile) => profile.ready).map((profile) => [profile.provider.id, profile.processes?.persistentRoom.models.map((model) => model.model)]), [["openrouter", ["openrouter/free"]]], "only the free models are allowed");
			same(await page.getByText("No plan?").count(), 0, "with an AI connected, the free way in steps back");

			// Connected again while the room stands open behind it, now as an AI that needs no key.
			await waitUntil(async () => /no longer offered/.test((await notice.allTextContents()).join()), "with another AI there, the room says that its own is gone");
			await page.getByRole("dialog").getByRole("button", { name: "Connect AI" }).first().click();
			await page.getByRole("button", { name: "Add address" }).click();
			const add = page.getByRole("dialog", { name: "Add an AI by its address" });
			await add.getByLabel("Address").fill("llm.example.com/v1");
			await add.getByLabel("Address").press("Enter");
			await add.getByText("Enter the key you were given. If there is none, type none.").waitFor();
			await add.getByLabel("Address").fill(serviceUrl);
			await add.getByLabel("Name").fill("Atlas");
			await add.getByLabel("Name").press("Enter");
			await add.getByText("This AI asks for a key. Enter the one you were given.").waitFor();
			assert(await add.getByLabel("API key").evaluate((el) => document.activeElement === el), "and the keyboard is where it goes");
			asksForKey = false;
			await shot("no-key-asked");
			await add.getByLabel("API key").press("Enter");
			await page.locator(".provider-window-foot").getByRole("button", { name: "Add AI" }).click();
			await row.locator(".ai-profile-models-toggle").waitFor();
			await shot("no-key-connected");
			await page.getByRole("dialog").getByRole("button", { name: "Connect AI" }).first().click();
			await page.getByRole("button", { name: "Add address" }).click();
			await add.getByLabel("Address").fill(`${serviceUrl}/v1`);
			await add.getByLabel("Address").press("Enter");
			await add.getByText("Atlas is already connected with this address and key.").waitFor();
			await add.getByRole("button", { name: "Cancel" }).click();
			await add.waitFor({ state: "detached" });
			await page.keyboard.press("Escape");
			await waitUntil(async () => await notice.count() === 0, "its AI back, the open room goes on by itself");
			await openAddMenu(page);
			await waitUntil(async () => await page.getByText(/Paused until/).count() === 0, "and learns again");
			await page.keyboard.press("Escape");
			await shot("goes-on");
			const answers = await page.getByText("Breakfast is at eight.").count();
			await box.fill("And on Sundays?");
			await box.press("Enter");
			await waitUntil(async () => await page.getByText("Breakfast is at eight.").count() > answers, "and answers");
			await context.close();
		} finally {
			await browser.close();
		}
		console.log("connect-ai-again-ui smoke: ok");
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
