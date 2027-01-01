// A whole call in which the room works on a page in its browser: a real room, a scripted model, a small film site on this
// computer, and a stand-in for the two voice models, as in voice-ui-smoke.ts. What is said and what the browser shows stays
// out of the chat: no end of a spoken answer without its beginning, no step that comes and goes, so the chat stands still.
// What is for the eyes comes and stays: a list, an address asked for, a question that waits for its yes.
//
// CALL_SHOTS=<folder> keeps pictures and a film of it, at the pace of a call.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { chromium, type WebSocketRoute } from "playwright";

import { type GatewayCall, modelGateway } from "./smoke-model-gateway.js";
import { openAppHome } from "./smoke-open-app.js";
import { keptPort, smokeHomeEnv, SMOKE_SERVER_AUTH_ENV, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("call with browser ui smoke skipped (Chromium not installed)");
	process.exit(0);
}
const waitUntil = waitEvery(50);
const row = (text: string) => console.log(`✓ ${text}`);
const shots = process.env.CALL_SHOTS;

const tempHome = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-call-browser-")), "home");
const appDir = path.join(tempHome, ".exxperts", "app"), agentsRoot = path.join(appDir, "personalized-agents"), agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });

// ── A film site: a list, a film with an advert to skip, its channel, and a form ──
const FILMS = ["Harbour in winter", "A night train to the sea", "How a violin is made", "The last lighthouse keeper", "Bread in an old oven", "Rowing across the lake"];
const site = http.createServer((req, res) => {
	const url = new URL(req.url ?? "/", "http://films.example"), at = Number(url.searchParams.get("v")?.slice(-1) ?? 0);
	const page = (title: string, body: string) => res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(`<!doctype html><html lang="en"><head><title>${title}</title><style>body{font:16px system-ui,sans-serif;margin:0;color:#1c2024}header{display:flex;gap:20px;padding:14px 22px;border-bottom:1px solid #ddd}main{padding:22px;max-width:760px}a{color:#234}.film{display:flex;gap:14px;margin:0 0 16px;align-items:center}.still,.screen{background:linear-gradient(135deg,#29465b,#86a7b8);border-radius:10px}.still{width:150px;height:84px}.screen{height:330px;position:relative;color:#fff}.screen span{position:absolute;left:18px;bottom:16px}#skip{position:absolute;right:16px;bottom:16px;padding:8px 14px;border:0;border-radius:18px}</style></head><body><header><strong>Small Films</strong><a href="/">Films</a><a href="/newsletter">Newsletter</a></header><main>${body}</main></body></html>`);
	const list = (from: string) => FILMS.map((film, n) => `<div class="film"><div class="still"></div><a href="/watch?v=Xj57E${n}&from=${from}">${film}</a></div>`).join("");
	if (url.pathname === "/watch") return void page(FILMS[at], `<div class="screen"><span id="state">Advert</span><button id="skip">Skip</button></div><h1>${FILMS[at]}</h1><p><a href="/channel">Channel of Ines Moor</a> 1,900 views, 56 comments</p><script>const from=new URLSearchParams(location.search).get('t'),state=document.getElementById('state');document.getElementById('skip').onclick=(e)=>{e.target.remove();state.textContent='Playing from '+(from?'0:00':'4:18')}</script>`);
	if (url.pathname === "/newsletter" && req.method === "POST") return void page("Thank you", "<h1>Thank you</h1>");
	if (url.pathname === "/newsletter") return void page("Newsletter", `<h1>Newsletter</h1><form method="post"><label>Your town <input name="town"></label> <button>Sign up</button></form>`);
	page("Small Films", `<h1>${url.pathname === "/channel" ? "Ines Moor" : "Newest films"}</h1>${list(url.pathname === "/channel" ? "channel" : "list")}`);
});
await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
const films = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;

const gateway = modelGateway();
await new Promise<void>((resolve) => gateway.server.listen(0, "127.0.0.1", resolve));
gateway.writeSettings(agentDir, appDir);
/** A step on the page; `on` finds its control in the page text the model was last given. */
const step = (args: Record<string, unknown>, on?: RegExp): GatewayCall[] => [{
	name: "browser",
	arguments: (on ? { toJSON: () => {
		const texts = (JSON.parse(gateway.said.at(-1) ?? "[]") as Array<{ content?: unknown }>).map(({ content }) => (typeof content === "string" ? content : JSON.stringify(content ?? "").replaceAll("\\n", "\n").replaceAll('\\"', '"')));
		return { ...args, ref: /\[ref=(\w+)\]/.exec(texts.join("\n").split("\n").reverse().find((line) => on.test(line)) ?? "")?.[1] ?? "missing" };
	} } : args) as Record<string, unknown>,
}];

const port = await keptPort(), baseUrl = `http://127.0.0.1:${port}`;
const agents = await import("../src/persistent-agents.js");
const { wavFromFloat32 } = await import("../src/voice.js");
const roomId = agents.createPersistentAgentFromScaffoldInput({ displayName: "Film evening", userName: "Robin", preferredUserAddress: "Robin" }).agent.agentId;
const server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, EXXETA_FETCH_URL_ALLOW_PRIVATE: "1", PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH ?? path.dirname(path.dirname(path.dirname(chromium.executablePath()))) }) as NodeJS.ProcessEnv });
const output: string[] = [];
server.stdout.on("data", (chunk) => output.push(String(chunk)));
server.stderr.on("data", (chunk) => output.push(String(chunk)));

const person = await chromium.launch({ args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"] });
try {
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 60_000);
	const size = { width: 1440, height: 900 };
	const context = await person.newContext({ viewport: size, permissions: ["microphone"], ...(shots ? { recordVideo: { dir: shots, size } } : {}) });
	const streams = new Set<WebSocketRoute>(), spoken: string[] = [];
	await context.routeWebSocket(/\/ws\/voice/, (ws) => {
		streams.add(ws);
		ws.onClose(() => { streams.delete(ws); });
		ws.onMessage(() => {});
		ws.send(JSON.stringify({ type: "ready" }));
	});
	await context.route("**/api/voice/settings", async (route) => {
		const response = await route.fetch(), payload = await response.json();
		const models = payload.models.map((model: { bytes: number }) => ({ ...model, installed: true, trouble: null, download: { phase: "ready", receivedBytes: model.bytes, totalBytes: model.bytes, unpackedBytes: 0, message: null, running: false } }));
		await route.fulfill({ response, json: { ...payload, engine: { available: true, message: null }, models } });
	});
	await context.route("**/api/voice/tts", async (route) => {
		const { text } = route.request().postDataJSON();
		spoken.push(text);
		// In the film a sentence takes as long as saying it does.
		await route.fulfill({ contentType: "audio/wav", body: wavFromFloat32(new Float32Array(Math.round(16_000 * (shots ? text.split(" ").length * 0.33 : 0.05))), 16_000) });
		for (const ws of streams) ws.send(JSON.stringify({ type: "own", text, heard: text }));
	});
	const page = await context.newPage();
	const shot = async (name: string) => { if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`) }); };
	await openAppHome(page, baseUrl);
	await page.goto(`${baseUrl}/#/room/${roomId}`);
	const box = page.locator("textarea").first(), chat = page.locator(".messages"), question = page.locator(".ask-panel");
	await page.locator(':is(button[title="Send"], .voice-talk-btn)').first().waitFor({ timeout: 30_000 });
	// Told that no page was opened, it is asked once more.
	gateway.words.push("Noted.", "Good.");
	await box.fill(`We take our films from ${films}`);
	await box.press("Enter");
	await chat.getByText("Noted.", { exact: true }).waitFor({ timeout: 30_000 });
	// Where Stop just stood, the first second takes no press.
	await page.waitForTimeout(1_100);
	await page.getByRole("button", { name: "Call this room" }).click();
	await page.locator(".voice-panel.is-listening").waitFor({ timeout: 15_000 });

	// Every change of what the chat shows is kept, so nothing that only flashes by is missed.
	await page.evaluate(() => {
		const list = document.querySelector<HTMLElement>(".messages")!, seen = [list.innerText.replace(/\s+/g, " ").trim()];
		Object.assign(window, { chatSeen: seen });
		new MutationObserver(() => {
			const now = list.innerText.replace(/\s+/g, " ").trim();
			if (seen.at(-1) !== now) seen.push(now);
		}).observe(list, { childList: true, subtree: true, characterData: true });
	});
	const seen = () => page.evaluate(() => (window as unknown as { chatSeen: string[] }).chatSeen);
	/** Said by the person, and answered: `ends` is the last thing the voice says. `muted`: they press Mute with the last word, and Unmute once it is answered. */
	const say = async (words: string, ends: string, muted = false) => {
		const heard = (event: object) => { for (const ws of streams) ws.send(JSON.stringify(event)); };
		heard({ type: "speech" });
		for (const [at] of shots ? words.split(" ").entries() : []) {
			heard({ type: "partial", text: words.split(" ").slice(0, at + 1).join(" ") });
			await page.waitForTimeout(260);
		}
		heard({ type: "partial", text: words });
		if (muted) await page.getByRole("button", { name: "Mute" }).click();
		heard({ type: "turn", text: words });
		await waitUntil(() => spoken.includes(ends), `the voice says ${JSON.stringify(ends)}, it said ${JSON.stringify(spoken)}`, 20_000);
		if (muted) await page.getByRole("button", { name: "Unmute" }).click();
		await page.locator(".voice-panel.is-listening").waitFor({ timeout: 40_000 });
		await page.waitForTimeout(shots ? 900 : 100);
	};
	/** A spoken order that a step on the page answers. */
	const order = async (words: string, steps: GatewayCall[][], answer: string, ends: string, muted = false) => {
		gateway.legs.push(...steps);
		gateway.words.push(answer);
		await say(words, ends, muted);
	};

	// The typed answer gets its buttons once it is over.
	await page.locator(".message-actions.assistant").first().waitFor({ state: "attached" });
	await waitUntil(async () => /Good\.$/.test((await seen()).at(-1)!), "the typed answer is over");
	const before = await seen();
	await order("Open the film site.", [step({ action: "open", url: films })], "The film site is open. It has six new films. The first one is Harbour in winter.\n\nThe others are about a night train, a violin, a lighthouse keeper, bread and a lake. They are all short, and none of them is older than a month.\n\nWhich one do you want?", "Which one do you want?");
	await page.locator(".browser-panel .browser-stage canvas").waitFor({ timeout: 30_000 });
	await order("Click on the first one.", [step({ action: "click" }, /link "Harbour in winter"/)], `Harbour in winter is open. An advert plays first. I can skip it for you.\n\nThe page has 1,900 views and 56 comments so far. You can also open it in your own browser at ${films}/watch?v=Xj57E0&from=list and watch it there.`, "Do you want to hear it?");
	await shot("1-film-open");
	await order("Skip the advert.", [step({ action: "click" }, /button "Skip"/)], "I skipped the advert. The film runs now.", "The film runs now.");
	await shot("2-skipped");
	await order("Put it from the start.", [step({ action: "open", url: `${films}/watch?v=Xj57E0&t=0s` }), step({ action: "click" }, /button "Skip"/)], "It runs from the start now.", "It runs from the start now.");
	assert.equal(await question.count(), 0, "the film that is open starts over without a question");
	await order("Go to the channel.", [step({ action: "click" }, /link "Channel of Ines Moor"/)], "I'm on the channel of Ines Moor. It has six films. The newest is Harbour in winter.\n\nIt was seen 1,900 times, a little more than the others. The one about the night train comes second, and people liked the one about bread most.", "The newest is Harbour in winter.", true);
	await shot("3-channel");
	assert.deepEqual((await seen()).slice(before.length), [], "through all of it nothing came into the chat, not even for a moment");
	row("five orders to the browser leave the chat as it was: no end of an answer, no step, and no question for the film that is open");
	row("an order with Mute pressed on its last word is carried out");

	const LIST = `The six are:\n\n${FILMS.map((film, at) => `- ${film}, ${at + 3} minutes long, shown first on ${at + 2} December`).join("\n")}`;
	await order("Write me a list of them.", [], `Here is the list of all six.\n\n${LIST}`, "The list is in the chat.");
	await chat.getByText("The six are:").waitFor();
	await waitUntil(async () => (await chat.locator("li").count()) === 6, "the whole list stands there");
	await order("Give me the address of the train film.", [], `Here is its address: ${films}/watch?v=Xj57E1.`, spokenAddress());
	await chat.getByRole("link", { name: /Xj57E1/ }).waitFor({ timeout: 10_000 });
	await shot("4-list-and-address");
	assert.equal(await page.locator(".call-words").count(), 0, "and nothing opens by itself over the call");
	row("a list comes with the line that leads to it, and an address that was asked for can be pressed");

	// A question comes, and goes with its answer.
	gateway.legs.push(step({ action: "click" }, /link "Newsletter"/), step({ action: "type", text: "Bern" }, /textbox "Your town"/), step({ action: "click" }, /button "Sign up"/));
	gateway.words.push("I left the newsletter.");
	const inChat = (await seen()).at(-1)!;
	const answered = say("Sign up for the newsletter with Bern as my town.", "I left the newsletter.");
	answered.catch(() => {});
	await question.getByText(/Press “Sign up”/).waitFor({ timeout: 15_000 });
	await shot("5-question");
	await page.waitForTimeout(900);
	await question.getByRole("button", { name: "Not now" }).click();
	await answered;
	await question.waitFor({ state: "detached" });
	assert.equal((await seen()).at(-1), inChat, "after the no the chat is as it was");
	await page.getByRole("button", { name: "Hang up" }).click();
	await page.getByRole("button", { name: "Call this room" }).waitFor();
	await page.locator(".call-entry").waitFor();
	assert.equal(await page.locator(".call-entry").count(), 1);
	assert.equal(await chat.locator("li").count(), 6, "afterwards the list is still there, and the call is one line");
	await shot("6-one-line");
	await page.locator(".call-entry-head").click();
	for (const words of ["The others are about a night train", "The page has 1,900 views", "people liked the one about bread most"]) await page.locator(".call-said").getByText(words).waitFor({ timeout: 10_000 });
	await shot("7-opened");
	const inks = await page.locator(".call-said .bubble.user").first().evaluate((said) => [getComputedStyle(said).color, getComputedStyle(said.closest(".call-said")!).color]);
	assert.equal(inks[0], inks[1], "the person's words in the call's line are as dark as the room's");
	row("a question stands there only until it is answered, and the call's line holds every word, also those nobody heard");
	await context.close();
} catch (error) {
	const [open] = person.contexts().flatMap((each) => each.pages());
	if (process.env.CALL_FAILED && open) await open.screenshot({ path: process.env.CALL_FAILED }).catch(() => {});
	if (process.env.CALL_LOG) console.error(output.join("").slice(-3_000));
	throw error;
} finally {
	await person.close();
	await stopSmokeServer(server);
	gateway.server.close();
	site.close();
	fs.rmSync(path.dirname(tempHome), { recursive: true, force: true });
}
console.log("call-with-browser-ui-smoke: passed");
process.exit(0);

/** How the voice says an answer that is an address. */
function spokenAddress(): string {
	return "Here is its address:";
}
