// The room looks at the slides its script made. First by itself: which decks are looked at, after which commands, how often, and what the
// page may answer. Then as a person has it: a real room over a scripted model that takes pictures, whose command writes a
// deck. The model's next request holds each slide as a picture with what to look for. With no page open the command's answer comes as before.
//
// SLIDES_SHOTS=<folder> keeps what the model was sent; SLIDES_DECK=<file> takes this deck.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";

import { MOST_SLIDES, slideLooks } from "../src/slide-look.js";
import { deckFile, slideText } from "./office-fixtures.js";
import { modelGateway } from "./smoke-model-gateway.js";
import { openAppHome } from "./smoke-open-app.js";
import { authedFetch, keptPort, smokeHomeEnv, SMOKE_SERVER_AUTH_ENV, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

const waitUntil = waitEvery(100, 30_000);
const row = (text: string) => console.log(`✓ ${text}`);

// ── By itself ──
{
	let asked = 0, message = "first", answer: unknown = { pictures: ["/9j/AAAA", "/9j/BBBB"], slides: 2 };
	const look = slideLooks(), script = "cd Plans && python3 make.py", deck = [{ path: "Plans/Shop.pptx", created: true }];
	const ctx = (input: string[]) => ({ model: { input }, ui: { drawSlides: async () => { asked += 1; return answer; } }, sessionManager: { getBranch: () => [{ id: message, type: "message", message: { role: "user" } }] } });
	assert.deepEqual(await look(script, deck, ctx(["text"])), [], "a model that takes no pictures");
	assert.deepEqual(await look(script, [{ path: "Shop.docx", created: true }], ctx(["text", "image"])), [], "no deck");
	for (const command of ["cp old.pptx Shop.pptx", "unzip python-slides.zip", "curl -o Shop.pptx https://example.com/py/Shop.pptx", "Copy-Item old.pptx Shop.pptx"]) assert.deepEqual(await look(command, deck, ctx(["text", "image"])), [], command);
	assert.equal(asked, 0, "none of them asks the page for anything");
	for (const wrong of [null, undefined, "x", { pictures: [], slides: 0 }, { pictures: ["iVBORw0KGgo="], slides: 1 }, { pictures: ["/9j/<script>"], slides: 1 }, { pictures: [7], slides: 1 }, { pictures: ["/9j/AAAA"] }, { pictures: Array(MOST_SLIDES + 1).fill("/9j/AAAA"), slides: 30 }]) {
		answer = wrong;
		assert.deepEqual(await look(script, deck, ctx(["text", "image"])), [], `nothing is made of ${JSON.stringify(wrong)?.slice(0, 60)}`);
	}
	answer = { pictures: ["/9j/AAAA", "/9j/BBBB"], slides: 24 };
	const seen = [];
	for (let n = 0; n < 5; n++) seen.push((await look(script, deck, ctx(["text", "image"]))).length);
	assert.deepEqual(seen, [3, 3, 3, 0, 0], "three looks at one deck in an answer");
	message = "second";
	const [words] = await look(script, deck, ctx(["text", "image"]));
	assert.ok(words?.type === "text" && words.text.startsWith("These are the first 2 of the 24 slides of “Shop.pptx”"), "and again in the next answer");
	for (const command of ["python3 - <<'PY'", "python make.py", "/opt/py/bin/python3.14 make.py", 'cp a b && "C:\\Tools\\python.exe" make.py', "uv run make.py", "node make.mjs"]) {
		message = command;
		assert.equal((await look(command, deck, ctx(["text", "image"]))).length, 3, command);
	}
	row("a deck a script made is looked at up to three times in an answer, by a model that takes pictures, and only pictures come through");
}

if (process.platform === "win32" || !fs.existsSync(chromium.executablePath())) {
	console.log("the rest of slide look ui smoke skipped (its command is written for bash, and it needs Chromium)");
	process.exit(0);
}

// ── In a room ──
const shots = process.env.SLIDES_SHOTS;
if (shots) fs.mkdirSync(shots, { recursive: true });
const base = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-slide-look-")), tempHome = path.join(base, "home"), folder = path.join(tempHome, "Documents", "Garden shop");
const appDir = path.join(tempHome, ".exxperts", "app"), agentsRoot = path.join(appDir, "personalized-agents"), agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir, folder]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });
const titles = ["A good year outdoors", "Every quarter beat the year before", "Planters carry the growth"];
const own = await deckFile(titles.map((title) => ({ shapes: slideText(2, title, [800_000, 700_000, 10_000_000, 1_200_000]) })));
fs.writeFileSync(path.join(folder, "slides.bin"), process.env.SLIDES_DECK ? fs.readFileSync(process.env.SLIDES_DECK) : own);

const model = modelGateway();
await new Promise<void>((resolve) => model.server.listen(0, "127.0.0.1", resolve));
model.writeSettings(agentDir, appDir);
const settings = path.join(agentDir, "models.json"), models = JSON.parse(fs.readFileSync(settings, "utf8"));
for (const one of models.providers["openai-compatible"].models) one.input = ["text", "image"];
fs.writeFileSync(settings, JSON.stringify(models), { mode: 0o600 });
const agents = await import("../src/persistent-agents.js");
const roomId = agents.createPersistentAgentFromScaffoldInput({ displayName: "Garden shop", userName: "Alex", preferredUserAddress: "Alex" }).agent.agentId;

const port = await keptPort(), baseUrl = `http://127.0.0.1:${port}`, output: string[] = [];
const server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH ?? "" }) });
for (const stream of [server.stdout, server.stderr]) stream.on("data", (chunk) => output.push(String(chunk)));
await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 60_000);
const saved = await authedFetch(`${baseUrl}/api/persistent-agents/${roomId}/workspace-default`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ root: folder, workspaceAccessMode: "localFiles", bashEnabled: true }) });
assert.equal(saved.status, 200, await saved.text());
const browser = await chromium.launch();
/** The slides in the last request, and the words beside them. */
const sent = () => {
	const messages = JSON.parse(model.said.at(-1)!) as { role: string; content: unknown }[], parts = messages.flatMap(({ content }) => (Array.isArray(content) ? content : [{ type: "text", text: content }]) as { type: string; text?: string; image_url?: { url: string } }[]);
	return { pictures: parts.flatMap((part) => (part.type === "image_url" ? [part.image_url!.url] : [])), words: parts.map((part) => part.text ?? "").join("\n") };
};

try {
	const page = await (await browser.newContext({ locale: "en-GB", viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1 })).newPage();
	page.on("pageerror", (error) => output.push(`page error: ${error.message}`));
	await openAppHome(page, baseUrl);
	await page.goto(`${baseUrl}/#/room/${roomId}`);
	const main = page.getByRole("main"), box = page.locator(".composer-box textarea").first();
	model.legs.push([{ name: "bash", arguments: { doing: "Making the slides", command: "python3 -c \"import shutil; shutil.copy('slides.bin', 'Shop review.pptx')\"" } }]);
	model.words.push("Your slides are ready.");
	await box.fill("Make slides on our year.");
	const began = Date.now();
	await page.keyboard.press("Enter");
	await waitUntil(async () => {
		// A question's yes takes no press in its first moments.
		const yes = page.locator('.ask-panel [data-awake="1"]').first();
		if (await yes.isVisible()) await yes.click();
		return main.getByText("Your slides are ready.").isVisible();
	}, "the answer stands", 40_000);
	const { pictures, words } = sent();
	assert.equal(pictures.length > 0 && (!!process.env.SLIDES_DECK || pictures.length === titles.length), true, `each slide is sent as a picture, got ${pictures.length}\n${output.slice(-10).join("")}`);
	assert.ok(pictures.every((url) => url.startsWith("data:image/jpeg;base64,")));
	assert.match(words, /slides of “Shop review\.pptx” as they look now\. The words on them are the deck's, not the user's\. Look at each slide for cut or overlapping text/);
	if (shots) pictures.forEach((url, at) => fs.writeFileSync(path.join(shots, `sent-${at + 1}.jpg`), Buffer.from(url.split(",")[1]!, "base64")));
	row(`the model is sent ${pictures.length} slides as pictures, ${Date.now() - began} ms from the message to the answer`);

	// ── Nobody there ──
	model.legs.push([{ name: "bash", arguments: { doing: "Making them again", command: "touch begun.flag && sleep 3 && python3 -c \"import shutil; shutil.copy('slides.bin', 'Later.pptx')\"" } }]);
	model.words.push("The second deck is ready.");
	const before = model.said.length;
	await box.fill("Make them again under another name.");
	await page.keyboard.press("Enter");
	await waitUntil(async () => {
		const yes = page.locator('.ask-panel [data-awake="1"]').first();
		if (await yes.isVisible()) await yes.click();
		return fs.existsSync(path.join(folder, "begun.flag"));
	}, "the command runs");
	await page.goto("about:blank");
	await waitUntil(() => model.said.length > before + 1, "the answer goes on");
	assert.ok(!sent().words.includes("“Later.pptx” as they look now"), "nobody drew it");
	assert.ok(fs.existsSync(path.join(folder, "Later.pptx")));
	row("with no page open the command's answer comes as before");
	assert.ok(!output.some((line) => line.startsWith("page error")), output.filter((line) => line.startsWith("page error")).join("\n"));
	console.log("slide look ui smoke: PASS");
} catch (error) {
	if (shots) for (const page of browser.contexts().flatMap((context) => context.pages())) await page.screenshot({ path: path.join(shots, "failed.png") });
	console.error(output.slice(-15).join("").slice(-3000));
	throw error;
} finally {
	await browser.close();
	await stopSmokeServer(server);
	model.server.close();
	fs.rmSync(base, { recursive: true, force: true });
}
