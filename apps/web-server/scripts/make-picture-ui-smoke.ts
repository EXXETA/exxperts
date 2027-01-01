// A picture asked for in a room's chat, as the person meets it: the question with the price and who gets the words, the
// picture under its step and in Files, a change to it as a new file, a refusal by the company, and the row under "What the
// room may do" that brings the question back. A real server, a scripted model and stand-ins for the companies, Chromium.
// The rules behind it are make-picture-smoke.ts's.
//
// MAKE_PICTURE_SHOTS=<folder> keeps pictures, on a computer and a phone, light and dark.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type Page } from "playwright";

import { PICTURES_RIGHT, notMadeLine } from "../src/pictures/picture-words.js";
import { ASKS, YES } from "../src/room-box/card-text.js";
import { modelGateway } from "./smoke-model-gateway.js";
import { chooseRight, closeSettings, openAppHome, openMayDo, openUsageFromSidebar, rightNow } from "./smoke-open-app.js";
import { pictureMakersStandIn } from "./smoke-picture-makers.js";
import { authedFetch, keptPort, smokeHomeEnv, SMOKE_SERVER_AUTH_ENV, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("make picture ui smoke skipped (Chromium not installed)");
	process.exit(0);
}
const waitUntil = waitEvery(100, 20_000);
const row = (text: string) => console.log(`✓ ${text}`);
const shots = process.env.MAKE_PICTURE_SHOTS;
if (shots) fs.mkdirSync(shots, { recursive: true });

const tempHome = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-make-picture-ui-")), "home");
const appDir = path.join(tempHome, ".exxperts", "app"), agentsRoot = path.join(appDir, "personalized-agents"), agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, TZ: "UTC" });

const makers = await pictureMakersStandIn();
const model = modelGateway();
await new Promise<void>((resolve) => model.server.listen(0, "127.0.0.1", resolve));
model.writeSettings(agentDir, appDir);
const modelsFile = path.join(agentDir, "models.json"), keysFile = path.join(agentDir, "auth.json");
const readJson = (file: string) => JSON.parse(fs.readFileSync(file, "utf8"));
const withoutMakers = readJson(keysFile);
const withModels = readJson(modelsFile);
withModels.providers.openai = { baseUrl: makers.at("openai") };
fs.writeFileSync(modelsFile, JSON.stringify(withModels));
fs.writeFileSync(keysFile, JSON.stringify({ ...withoutMakers, openai: { type: "api_key", key: "synthetic-openai" } }));

const agents = await import("../src/persistent-agents.js");
const make = (displayName: string) => agents.createPersistentAgentFromScaffoldInput({ displayName, userName: "Alex", preferredUserAddress: "Alex" }).agent.agentId;
const roomId = make("Garden party");

const port = await keptPort(), baseUrl = `http://127.0.0.1:${port}`, output: string[] = [];
const server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, TZ: "UTC", EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH ?? "" }) });
for (const stream of [server.stdout, server.stderr]) stream.on("data", (chunk) => output.push(String(chunk)));
await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 60_000);
const browser = await chromium.launch();
const WIDE = { width: 1280, height: 900 }, PHONE = { width: 390, height: 844 };
const shot = async (page: Page, name: string) => {
	for (const [size, viewport] of [["desktop", WIDE], ["phone", PHONE]] as const) {
		await page.setViewportSize(viewport);
		await page.waitForTimeout(shots ? 700 : 150);
		assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} on a ${size} is wider than the screen`);
		for (const colorScheme of shots ? ["light", "dark"] as const : []) {
			await page.emulateMedia({ colorScheme });
			await page.waitForTimeout(400);
			await page.screenshot({ path: path.join(shots!, `${name}-${size}-${colorScheme}.png`) });
		}
	}
	await page.emulateMedia({ colorScheme: "light" });
	await page.setViewportSize(WIDE);
};
const filesNow = async () => ((await (await authedFetch(`${baseUrl}/api/persistent-agents/${roomId}/files`)).json()) as { files: Array<{ name: string }> }).files.map(({ name }) => name).sort();

try {
	const page = await (await browser.newContext({ timezoneId: "UTC", locale: "en-GB", viewport: WIDE, deviceScaleFactor: shots ? 2 : 1 })).newPage();
	page.on("pageerror", (error) => output.push(`page error: ${error.message}`));
	await openAppHome(page, baseUrl);
	await page.locator(".sidebar").getByRole("link", { name: /Garden party/ }).first().click();
	const say = async (words: string, calls: Record<string, unknown> | null, answer: string) => {
		if (calls) model.legs.push([{ name: "make_image", arguments: calls }]);
		model.words.push(answer);
		await page.locator(".composer-box textarea").first().fill(words);
		await page.keyboard.press("Enter");
	};
	const ask = page.locator(".ask-panel"), pictures = page.locator("button.made-picture");

	// ── The first picture: the question, then the picture ──
	const PROMPT = "A lake in the evening light with mountains behind it and one small sailing boat, as a calm, flat illustration for an invitation";
	let answerNow = () => {};
	makers.answers = new Promise((resolve) => { answerNow = resolve; });
	await say("Make me a wide picture for the invitation: the lake with a small sailing boat.", { prompt: PROMPT, shape: "wide", name: "Lake with a sailing boat" }, "Here it is, in wide, so it fits the top of the invitation. It has room for a title in the sky.");
	await ask.getByText("Make this picture with OpenAI?").waitFor({ timeout: 30_000 });
	await ask.getByText(PROMPT, { exact: true }).waitFor();
	await ask.getByText("Each picture is charged to your account at OpenAI, about $0.04 for one like this. OpenAI gets the words above, nothing else of this chat.").waitFor();
	assert.equal(makers.asked.length, 0, "nothing goes out before the yes");
	assert.equal(await page.locator(".made-picture").count(), 0, "nothing looks as if it were being made while the question stands");
	await shot(page, "1-question");
	// A press right as the question appears doesn't count.
	await page.waitForTimeout(1_200);
	await ask.getByRole("button", { name: "Allow for this room" }).click();
	await page.locator(".made-picture.is-coming").waitFor({ timeout: 30_000 });
	await shot(page, "2-making");
	answerNow();
	await page.getByText("Here it is, in wide").waitFor({ timeout: 30_000 });
	await pictures.first().waitFor();
	await waitUntil(() => pictures.first().locator("img").evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth === 1536 && img.naturalHeight === 1024), "the picture is drawn");
	assert.equal(await page.locator(".made-picture.is-coming").count(), 0);
	const { json } = makers.asked[0]!;
	assert.deepEqual([json.model, json.size, json.quality, json.prompt], ["gpt-image-2.6-flare", "1536x1024", "medium", PROMPT]);
	assert.deepEqual(await filesNow(), ["Lake with a sailing boat.png"]);
	assert.equal(await page.locator(".made-file").count(), 0, "it isn't shown a second time as a file");
	assert.equal(await page.getByText("$0.0").count(), 0, "no cost stands beside an answer");
	await shot(page, "3-made");
	row("the first picture asks with its price and what goes where; a yes makes it, in the chat and in Files");

	// ── A change: a new file, asked nothing ──
	await say("Same picture, but at night with a full moon.", { prompt: "The same picture at night: a dark blue sky with stars and a full moon. Everything else stays as it is.", from: ["Lake with a sailing boat.png"], name: "Lake at night" }, "The same lake by night, with the moon over the water. The first one is still in Files.");
	await page.getByText("The same lake by night").waitFor({ timeout: 30_000 });
	assert.equal(await ask.count(), 0, "allowed for the room, it asks nothing");
	await waitUntil(async () => await pictures.count() === 2, "the changed picture stands under its own step");
	assert.ok(makers.asked[1]!.path.endsWith("/images/edits"));
	assert.deepEqual(await filesNow(), ["Lake at night.png", "Lake with a sailing boat.png"]);
	await page.waitForTimeout(600);
	await shot(page, "4-changed");
	await pictures.last().click();
	const viewer = page.locator(".artifact-viewer");
	const title = (name: string) => waitUntil(async () => (await viewer.locator(".artifact-viewer-template").textContent()) === name, `“${name}” is open`);
	await title("Lake at night.png");
	await viewer.getByRole("button", { name: "Earlier picture" }).click();
	await title("Lake with a sailing boat.png");
	await viewer.getByRole("button", { name: "Newer picture" }).click();
	await title("Lake at night.png");
	await shot(page, "5-opened");
	await page.keyboard.press("Escape");
	row("a change is a new file, the first one stays, and one press goes from one to the other");

	// ── The company says no ──
	makers.instead.push({ status: 400, body: { error: { code: "moderation_blocked", message: "Your request was rejected by the safety system." } } });
	await say("Now one of the mayor falling into the lake.", { prompt: "The mayor falling into the lake, as a photo" }, "OpenAI won't make a photo like that of a real person. I can draw a made-up guest slipping off the jetty instead, if you like.");
	await page.getByText("OpenAI won't make a photo like that").waitFor({ timeout: 30_000 });
	await page.getByText(notMadeLine("refused", "OpenAI").slice(0, -1)).first().waitFor();
	assert.equal(await pictures.count(), 2);
	await shot(page, "6-refused");
	row("a refusal by the company is said plainly, and no picture stands there");

	// ── The question comes back ──
	const mayDo = await openMayDo(page);
	await waitUntil(async () => await rightNow(mayDo, PICTURES_RIGHT).catch(() => "") === YES, "the row says yes");
	await shot(page, "7-may-do");
	await chooseRight(mayDo, PICTURES_RIGHT, ASKS);
	// The row says it at once, and it is kept a moment later.
	await waitUntil(async () => (await (await authedFetch(`${baseUrl}/api/persistent-agents/${roomId}/picture-asks`)).json()).asks === true, "the room asks again");
	await page.keyboard.press("Escape");
	await page.keyboard.press("Escape");
	await say("One more, square, for the thank-you card.", { prompt: "A small bunch of garden flowers, flat illustration", shape: "square" }, "Fine, no picture then. Tell me when you want it.");
	await ask.getByText("Make this picture with OpenAI?").waitFor({ timeout: 30_000 });
	await page.waitForTimeout(1_200);
	const before = makers.asked.length;
	await ask.getByRole("button", { name: "Not now" }).click();
	await page.getByText("Fine, no picture then").waitFor({ timeout: 30_000 });
	assert.equal(makers.asked.length, before, "a no sends nothing");
	await shot(page, "8-not-allowed");
	row("the row in what the room may do brings the question back, and a no sends nothing");

	// ── What it cost ──
	await openUsageFromSidebar(page);
	await page.getByRole("button", { name: /OpenAI.*About \$0\.09/s }).click();
	await page.getByText("All numbers").click();
	await page.getByText("GPT Image 2.6 Flare").first().waitFor({ timeout: 15_000 });
	await shot(page, "10-usage");
	await closeSettings(page);
	row("Usage names the picture model with what it cost");

	// ── Over a gateway, by the name its person gave it ──
	const TEAM = "gateway-team";
	fs.writeFileSync(modelsFile, JSON.stringify({ providers: { ...withModels.providers, [TEAM]: { name: "Team AI", baseUrl: makers.at("gateway"), api: "openai-completions", models: [{ id: "chat-large", name: "Chat large", contextWindow: 128_000, maxTokens: 4_096 }] } } }));
	fs.writeFileSync(path.join(appDir, "openai-compatible-gateways.json"), JSON.stringify({ version: 1, gateways: [{ id: TEAM, providerId: TEAM, label: "Team AI", baseUrl: makers.at("gateway"), roomModels: [{ modelId: "chat-large", label: "Chat large" }], maintenanceModel: "chat-large" }] }));
	fs.writeFileSync(keysFile, JSON.stringify({ ...withoutMakers, [TEAM]: { type: "api_key", key: "synthetic-team" } }));
	await say("And one with a cake.", { prompt: "A cake with three candles", shape: "square" }, "Three candles, one for each year.");
	await ask.getByText("Make this picture with Team AI?").waitFor({ timeout: 30_000 });
	await page.waitForTimeout(1_200);
	await ask.getByRole("button", { name: "Allow this time" }).click();
	await page.getByText("Three candles, one").waitFor({ timeout: 30_000 });
	await openUsageFromSidebar(page);
	await page.getByRole("button", { name: /Team AI/ }).click();
	await page.getByText("All numbers").click();
	await shot(page, "11-usage-gateway");
	const inTable = page.locator(".use-table tr").filter({ hasText: "Team AI" });
	assert.match(await inTable.innerText(), /\$0\.06$/, "what it charged, though it names no tokens");
	await closeSettings(page);
	row("a gateway goes by the name its person gave it, in the question and on Usage, with what it charged");

	// ── Who gets it, before anything is asked ──
	fs.writeFileSync(keysFile, JSON.stringify({ ...withoutMakers, openai: { type: "api_key", key: "synthetic-openai" }, google: { type: "api_key", key: "synthetic-google" } }));
	fs.writeFileSync(path.join(appDir, "custom-ai-profiles.json"), JSON.stringify({ version: 1, profiles: [{ id: "custom-google", providerId: "google", label: "Google", roomModels: ["gemini-4-hydrogen"], learnModel: "gemini-4-hydrogen", reviewMemoryModel: "gemini-4-hydrogen" }] }), { mode: 0o600 });
	const flowers = make("Flowers"), roomOf = (id: string, tail: string) => `${baseUrl}/api/persistent-agents/${id}/${tail}`;
	const picked = await authedFetch(roomOf(flowers, "models"), { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ conversation: { provider: "google", model: "gemini-4-hydrogen" } }) });
	assert.equal(picked.status, 200, await picked.text());
	assert.deepEqual((await (await authedFetch(roomOf(flowers, "picture-asks"))).json()).by, ["Google", "OpenAI"], "the room's own company first");
	assert.deepEqual((await (await authedFetch(roomOf(roomId, "picture-asks"))).json()).by, ["OpenAI", "Google"]);
	row("the page can tell who gets a picture before anything is asked");

	// ── Nothing connected that can ──
	fs.writeFileSync(keysFile, JSON.stringify(withoutMakers));
	await say("And now?", { prompt: "A bunch of flowers" }, "None of the AIs you connected can make pictures. An OpenAI, Google or OpenRouter key can.");
	await page.getByText("None of the AIs you connected can").waitFor({ timeout: 30_000 });
	await page.getByText("No AI you connected can make pictures", { exact: true }).first().waitFor();
	await shot(page, "9-nobody-can");
	row("with no account that can, it says so in one line");
	assert.deepEqual(output.filter((line) => line.startsWith("page error")), []);
	console.log("make picture ui smoke passed");
} catch (error) {
	await browser.contexts()[0]?.pages()[0]?.screenshot({ path: path.join(shots ?? os.tmpdir(), "make-picture-failed.png") }).catch(() => {});
	console.error(output.join("").split("\n").filter((line) => !line.includes("incoming request") && !line.includes("request completed")).join("\n").slice(-3000));
	throw error;
} finally {
	await browser.close();
	await stopSmokeServer(server);
	for (const each of [model.server, makers.server]) { each.closeAllConnections(); each.close(); }
	fs.rmSync(path.dirname(tempHome), { recursive: true, force: true });
}
process.exit(0);
