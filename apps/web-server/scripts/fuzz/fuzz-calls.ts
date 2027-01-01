// Calls with a room, used at random: talking, talking over the answer, Mute, Stop, hanging up, going to another room, Home
// or the settings while the call goes on, typing and dictating beside it, a call from another room, reloads and a lost
// connection. The speech models are stood in for: this script says what the microphone heard.
//
//   npx tsx scripts/fuzz/fuzz-calls.ts [seed] [seconds]
//
// What counts as a find: an error in the page, words heard that are in the chat twice or nowhere, a microphone still open
// once no call and no dictation shows, and a call that shows on in the end though it was hung up.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type WebSocketRoute } from "playwright";
import { wavFromFloat32 } from "../../src/voice.js";
import { openPhoneWorld } from "../phone-smoke-parts.js";
import { SMOKE_AUTH_TOKEN } from "../smoke-server-process.js";
import { seeded } from "./fuzz-random.js";

const [seed = "1", seconds = "40"] = process.argv.slice(2);
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const random = seeded(`${seed}/calls`);
const world = await openPhoneWorld();
const browser = await chromium.launch({ args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required"] });
const rooms = [await world.room("Workshop", { commands: true }), await world.room("Garden")];
const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, permissions: ["microphone"] });
const began = Date.now(), story: string[] = [], finds: string[] = [], did: Record<string, number> = {};
const tell = (what: string) => story.push(`${((Date.now() - began) / 1_000).toFixed(1)} ${what}`);
const find = (words: string) => { if (!finds.some((each) => each.startsWith(words.slice(0, 70)))) finds.push(`${words}\n   before it: ${story.slice(-14).join(" > ")}`); };

const streams = new Set<WebSocketRoute>();
let dictated = "";
await context.routeWebSocket(/\/ws\/voice/, (socket) => {
	streams.add(socket);
	socket.onMessage((message) => { if (typeof message === "string" && (JSON.parse(message) as { type?: string }).type === "finish") socket.send(JSON.stringify({ type: "final", text: dictated })); });
	socket.onClose(() => { streams.delete(socket); });
	socket.send(JSON.stringify({ type: "ready" }));
});
const hears = (event: Record<string, unknown>) => { for (const socket of streams) try { socket.send(JSON.stringify(event)); } catch { /* closed meanwhile */ } };
await context.route("**/api/voice/settings", async (route) => {
	const response = await route.fetch().catch(() => null);
	if (!response) return route.abort();
	const payload = await response.json() as { models: Array<{ bytes: number }> };
	await route.fulfill({ response, json: { ...payload, engine: { available: true, message: null }, models: payload.models.map((model) => ({ ...model, installed: true, trouble: null, download: { phase: "ready", receivedBytes: model.bytes, totalBytes: model.bytes } })) } }).catch(() => {});
});
await context.route("**/api/voice/tts", async (route) => {
	const { text } = route.request().postDataJSON() as { text: string };
	await route.fulfill({ contentType: "audio/wav", body: wavFromFloat32(new Float32Array(random.pick([800, 8_000, 24_000])), 16_000) }).catch(() => {});
	hears({ type: "own", text, heard: text });
});
// Every microphone the page opened and hasn't stopped.
await context.addInitScript(`{
	const open = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices), live = globalThis.__live = new Set();
	navigator.mediaDevices.getUserMedia = async (...asked) => { const stream = await open(...asked); for (const track of stream.getTracks()) live.add(track); return stream; };
}`);
const page = await context.newPage();
page.setDefaultTimeout(2_000);
page.on("pageerror", (error) => find(`an error in the page: ${error.message}\n${String(error.stack).split("\n").slice(1, 5).join("\n")}`));
page.on("console", (message) => { if (message.type() === "error" && /can't be shown|TypeError|ReferenceError|Maximum update/.test(message.text())) find(`the console says: ${message.text().slice(0, 700)}`); });
page.on("dialog", (dialog) => void dialog.accept().catch(() => {}));
await page.goto(`${world.baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/room/${rooms[0]}`, { timeout: 30_000 });
await page.locator(".composer textarea:visible").first().waitFor({ timeout: 30_000 });

const here = async (): Promise<boolean> => (await page.locator("#root > *").count()) > 0;
const goTo = async (hash: string): Promise<void> => { if (await here()) await page.evaluate((next) => { location.hash = next; }, hash); else await page.goto(`${world.baseUrl}/${hash}`, { timeout: 8_000 }); };
const press = async (name: RegExp | string): Promise<boolean> => {
	const button = page.getByRole("button", { name }).filter({ visible: true }).last();
	if (!await button.count() || !await button.click({ timeout: 1_000 }).then(() => true, () => false)) return false;
	tell(`presses ${String(name)}`);
	return true;
};
const callShows = async (): Promise<boolean> => (await page.locator(".voice-panel, .call-elsewhere").filter({ visible: true }).count()) > 0;
const dictationShows = async (): Promise<boolean> => (await page.getByRole("group", { name: "Dictation" }).filter({ visible: true }).count()) > 0;
const microphones = (): Promise<number> => page.evaluate("[...(globalThis.__live ?? [])].filter((track) => track.readyState === 'live').length").then(Number, () => 0);

// Words said while a call listened, and whether anything after may have taken them away on purpose.
const said = new Map<string, { at: number; lost?: string }>();
let count = 0;
const until = began + Number(seconds) * 1_000;
while (Date.now() < until) {
	// Without a call there is little to try: most of the time one is begun.
	const what = !await callShows() && random.pick([true, true, false]) ? "call" : random.pick(["call", "call", "turn", "turn", "turn", "turn", "over", "soon", "speech", "over", "over", "mute", "stop", "hang up", "other room", "home", "settings", "back to it", "words", "type", "dictate", "answer", "reload", "offline", "wait", "wait"]);
	did[what] = (did[what] ?? 0) + 1;
	const cut = (why: string, within = 5_000) => { for (const each of said.values()) if (Date.now() - each.at < within) each.lost ??= why; };
	try {
		if (what === "call") { if (await callShows()) continue; if (!/#\/room\//.test(page.url())) await goTo(`#/room/${random.pick(rooms)}`); if (await press("Call this room")) await press(/^Start the call$/); }
		else if (what === "turn" || what === "over") {
			const state = await page.locator(".voice-panel, .call-elsewhere").first().getAttribute("class", { timeout: 300 }).then((names) => /is-(\w+)/.exec(names ?? "")?.[1] ?? "", () => "");
			const listens = /^(listening|hearing|speaking|thinking)$/.test(state);
			const muted = await page.getByRole("button", { name: "Unmute" }).count();
			if (!streams.size) continue;
			const mark = `mark${++count}end`, text = `Please look at ${mark} for me`;
			hears({ type: "speech" });
			hears({ type: "partial", text: "Please look" });
			await wait(random.pick([0, 60, 400]));
			if (what === "over") hears({ type: "partial", text: "Please look at it now, wait" });
			hears({ type: "turn", text });
			tell(`says ${mark} (${state || "no call"})${muted ? " muted" : ""}`);
			said.set(mark, { at: Date.now(), ...(listens && !muted ? {} : { lost: "nobody listened" }) });
		}
		else if (what === "soon") hears({ type: "soon", text: random.pick(["Stop.", "Hang up the call.", "How is it", "Uh huh"]) });
		else if (what === "speech") hears({ type: random.pick(["speech", "partial"]), text: random.pick(["mhm", "yes", "Hold on a second please"]) });
		else if (what === "mute") await press(/^(Mute|Unmute)$/);
		else if (what === "stop") { cut("stopped", 3_000); random.pick([true, false]) ? await press("Stop the answer") : await page.keyboard.press("Escape").then(() => tell("presses Esc")); }
		else if (what === "hang up") { cut("hung up", 1_500); await press("Hang up"); }
		else if (what === "other room") { const id = random.pick(rooms); tell(`goes to ${id}`); await goTo(`#/room/${id}`); }
		else if (what === "home") { tell("goes to All rooms"); await goTo("#/rooms"); }
		else if (what === "settings") { if (await press(/^(Room settings|Settings)$/)) { await wait(300); await page.keyboard.press("Escape"); } }
		else if (what === "back to it") await press(/^Back to the call/);
		else if (what === "words") await press("Words");
		else if (what === "type") {
			const box = page.locator(".composer textarea:visible").first();
			// Home's box asks all rooms: its words go to no room's chat.
			if (!/#\/room\//.test(page.url()) || !await box.count()) continue;
			const mark = `mark${++count}end`;
			await box.fill(`${mark} typed`);
			await box.press("Enter");
			tell(`types ${mark}`);
			said.set(mark, { at: Date.now() });
		}
		else if (what === "dictate") {
			dictated = "words for the box";
			if (await press("Dictate")) { await wait(random.pick([0, 200, 900])); await press(random.pick(["Done", "Cancel"])); }
		}
		else if (what === "answer") await press(/^(Allow this time|Run once|Allow|Yes)/);
		else if (what === "reload") { cut("reloaded"); tell("reloads"); await page.reload({ timeout: 8_000 }); }
		else if (what === "offline") { cut("offline"); tell("has no connection"); await context.setOffline(true); await wait(random.pick([300, 2_500])); await context.setOffline(false); }
	} catch { /* gone from under the press */ }
	await wait(random.pick([30, 200, 700, 1_300]));
	if (!await callShows() && !await dictationShows() && await here()) {
		// The microphone closes with the call: what is still on a while later was forgotten.
		if (await microphones()) { await wait(1_500); if (await microphones() && !await callShows() && !await dictationShows()) find("a microphone is still open with no call and no dictation on the screen"); }
	}
}
await context.setOffline(false);
tell("comes to rest");
const pictures = path.join(os.tmpdir(), "exxperts-fuzz-pictures");
fs.mkdirSync(pictures, { recursive: true });
const picture = (name: string) => page.screenshot({ path: path.join(pictures, `calls-${seed}-${name}.png`) }).catch(() => {});
// What is said is done before the call ends: the last words get their answer.
for (let quiet = 0, left = 50; quiet < 4 && left > 0; left--) {
	await press(/^(Allow this time|Run once)/).catch(() => false);
	const busy = await page.locator(".voice-panel.is-thinking, .voice-panel.is-speaking, .composer .stop-button").filter({ visible: true }).count().catch(() => 0);
	quiet = busy ? 0 : quiet + 1;
	await wait(500);
}
if (await callShows()) {
	await picture("before-the-end");
	if (!await press("Hang up")) find("a call shows on the screen and has no Hang up that works");
	await wait(2_500);
	if (await callShows()) { await picture("still-on"); find("the call still shows after Hang up"); }
}
await wait(1_000);
if (!await dictationShows() && await microphones()) find("a microphone is still open after the last call");
if (streams.size && !await dictationShows()) find(`${streams.size} streams of sound still go to the server after the last call`);
const saved = async (): Promise<string[]> => {
	const marks: string[] = [];
	for (const id of rooms) {
		const thread = /"activeThreadId":"([^"]+)"/.exec(JSON.stringify((await world.json(`/api/persistent-agents/${id}/runtime`)).body))?.[1];
		const { body } = await world.json(`/api/persistent-agents/${id}/threads/${thread}`);
		const items = body?.items ?? body?.thread?.items ?? [];
		for (const item of items as Array<{ kind: string; text?: string }>) if (item.kind === "user") marks.push(...[...(item.text ?? "").matchAll(/mark\d+end/g)].map(([mark]) => mark));
	}
	return marks;
};
let marks = await saved();
const missing = () => [...said].filter(([mark, { lost }]) => !lost && !marks.includes(mark)).map(([mark]) => mark);
for (let tries = 0; tries < 6 && missing().length; tries++) { await wait(1_000); marks = await saved(); }
const drawn: string[] = [];
for (const id of rooms) { await goTo(`#/room/${id}`).catch(() => {}); await wait(1_500); drawn.push(await page.locator("body").innerText().catch(() => ""), ...await page.locator("textarea").evaluateAll((boxes) => boxes.map((one) => (one as HTMLTextAreaElement).value)).catch(() => [])); }
for (const mark of missing()) if (!drawn.some((text) => text.includes(mark))) find(`${mark} was heard and is nowhere\n   ${story.filter((line) => line.includes(mark)).join(" > ")}`);
for (const mark of new Set(marks)) if (marks.filter((one) => one === mark).length > 1) find(`${mark} is in the chats twice\n   ${story.filter((line) => line.includes(mark)).join(" > ")}`);
await picture("end");
console.log(`seed ${seed}: ${count} messages, ${marks.length} in the chats, ${[...said.values()].filter(({ lost }) => lost).length} not counted, ${finds.length} finds`, JSON.stringify(did));
const taken = [...said].filter(([mark, { lost }]) => lost && !marks.includes(mark) && !drawn.some((text) => text.includes(mark)));
if (taken.length) console.log(`not in the chats, with a reason: ${taken.map(([mark, { lost }]) => `${mark} (${lost})`).join(", ")}`);
for (const each of finds) console.log("FIND", each.slice(0, 2_500));
if (process.env.FUZZ_STORY) console.log(story.join("\n"));
await browser.close();
await world.close();
process.exit(finds.length ? 1 : 0);
