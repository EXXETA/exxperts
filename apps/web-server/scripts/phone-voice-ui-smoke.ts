// Speaking on a paired phone: the real pairing, page and microphone path (a fake device), with the listening model
// stood in for, as no test machine has it. What leaves the phone goes to the person's own computer alone.
//
// V1 one press listens, and the words land in the box without opening the keyboard; nothing goes before Send
// V2 a phone that is put away keeps the words and lets the microphone go
// V3 a lost connection says so and keeps the words
// V4 without a secure address the press says what is missing, and the phone's own keyboard microphone
// V5 where the computer has no speech yet, the phone says what to do there and starts no download
// V6 the server hears a phone with full access, and neither one that may only look nor a stranger;
//    set to viewing only at the computer, the first one isn't either (that its open sockets are cut is
//    remote-device-sockets-smoke's to hold)
// V7 talking with a room: the answer is spoken, the screen stays awake, and leaving the page ends it with a word
// V8 a yes said aloud approves nothing on a phone either; the press on the screen does
// V9 leaving the room in the middle of a dictation lets the microphone go, and the words stay out of the next room
// V10 an answer can be read aloud; without a voice on the computer the phone says what to do there
//
// Run: npm run smokes -- phone-voice-ui
import { chromium, type BrowserContext, type Page, type WebSocketRoute } from "playwright";
import WebSocket from "ws";
import { fromMore } from "./smoke-message-menu.js";
import { assert, inChat, openPhoneWorld } from "./phone-smoke-parts.js";
import { waitEvery } from "./smoke-wait.js";

const waitUntil = waitEvery(50, 15_000);
const world = await openPhoneWorld();
const browser = await chromium.launch({ args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] });
const failures: string[] = [];
async function row(label: string, check: () => Promise<void>): Promise<void> {
	try {
		await check();
		console.log(`ok ${label}`);
	} catch (error) {
		failures.push(label);
		console.error(`FAIL ${label}: ${(error as Error).message}`);
	}
}

/** What the voice "says": 50 ms of silence, as the sound file the server makes. */
const SHORT_SILENCE = (() => {
	const wav = Buffer.alloc(44 + 1600);
	wav.write("RIFF", 0); wav.writeUInt32LE(36 + 1600, 4); wav.write("WAVEfmt ", 8);
	wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
	wav.writeUInt32LE(16_000, 24); wav.writeUInt32LE(32_000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
	wav.write("data", 36); wav.writeUInt32LE(1600, 40);
	return wav;
})();

/** The listening model's stand-in: what the page's sound "said" is told by the row. */
async function listeningStandIn(context: BrowserContext, installed = true) {
	const heard = { frames: 0, words: "", open: new Set<WebSocketRoute>(), downloads: [] as string[], spoken: [] as string[] };
	await context.route("**/api/voice/tts", async (route) => {
		const { text } = route.request().postDataJSON();
		heard.spoken.push(text);
		await route.fulfill({ contentType: "audio/wav", body: SHORT_SILENCE });
		for (const ws of heard.open) ws.send(JSON.stringify({ type: "own", text, heard: text }));
	});
	await context.routeWebSocket(/\/ws\/voice/, (ws) => {
		heard.open.add(ws);
		ws.onMessage((message) => {
			if (typeof message !== "string") heard.frames += 1;
			else if (JSON.parse(message).type === "finish") ws.send(JSON.stringify({ type: "final", text: heard.words }));
		});
		ws.onClose(() => { heard.open.delete(ws); });
		ws.send(JSON.stringify({ type: "ready" }));
	});
	await context.route("**/api/voice/settings", async (route) => {
		const response = await route.fetch();
		const payload = await response.json();
		await route.fulfill({ response, json: { ...payload, engine: { available: true, message: null }, models: payload.models.map((model: object) => ({ ...model, installed })) } });
	});
	context.on("request", (request) => { if (request.url().includes("/api/voice/models/")) heard.downloads.push(`${request.method()} ${request.url()}`); });
	return heard;
}

const box = (page: Page) => page.locator(".composer textarea").first();
const microphone = (page: Page) => page.locator(".composer").getByRole("button", { name: "Dictate", exact: true });
const dictation = (page: Page) => page.getByRole("group", { name: "Dictation" });
const keyboardUp = (page: Page) => page.evaluate(() => document.activeElement?.tagName === "TEXTAREA");
const holds = (page: Page, words: string) => waitUntil(async () => (await box(page).inputValue()) === words, `the box holds ${JSON.stringify(words)}`);

try {
	const kitchen = await world.room("Kitchen");
	/** A paired phone of its own in the room. The page's worker would answer before the stand-ins do. */
	const inKitchen = async ({ installed = true, secure = true, room = kitchen } = {}) => {
		const { context, page } = await world.phone(browser, { deviceScaleFactor: 1, permissions: ["microphone"], serviceWorkers: "block" });
		page.setDefaultTimeout(15_000);
		const heard = await listeningStandIn(context, installed);
		await context.addInitScript(`navigator.wakeLock.request = async () => { window.awake = true; return { release: async () => { window.awake = false; } }; }`);
		// A browser hides the microphone from a page over plain http; this test's address counts as the phone itself.
		if (!secure) await context.addInitScript(`Object.defineProperty(Navigator.prototype, "mediaDevices", { value: undefined })`);
		await page.goto(`${world.phoneUrl}/#/room/${room}`);
		await page.locator(".workbench:not(.room-frame) .composer textarea").first().waitFor();
		return { context, page, heard, hears: (event: object) => { for (const ws of heard.open) ws.send(JSON.stringify(event)); } };
	};
	const listening = async ({ page, heard }: Awaited<ReturnType<typeof inKitchen>>) => {
		await microphone(page).tap();
		await dictation(page).waitFor();
		const before = heard.frames;
		await waitUntil(() => heard.frames > before, "the phone's sound goes to the computer");
	};

	const phone = await inKitchen();
	const { page, heard, hears } = phone;
	await row("V1 one press listens, the words land without the keyboard, and nothing goes before Send", async () => {
		const at = (await microphone(page).boundingBox())!;
		assert(at.width >= 40 && at.height >= 40, `the microphone is a finger wide: ${JSON.stringify(at)}`);
		await listening(phone);
		hears({ type: "partial", text: "Add onions" });
		await holds(page, "Add onions");
		assert(!(await keyboardUp(page)), "the keyboard stays down while the words come");
		if (process.env.PHONE_VOICE_SHOTS) await page.screenshot({ path: `${process.env.PHONE_VOICE_SHOTS}/dictating.png` });
		heard.words = "Add onions to the list.";
		await page.getByRole("button", { name: "Done", exact: true }).tap();
		await holds(page, "Add onions to the list.");
		await microphone(page).waitFor();
		assert(!(await keyboardUp(page)), "and after them");
		assert(heard.open.size === 0, "the microphone is let go");
		await listening(phone);
		heard.words = "And two lemons.";
		await page.getByRole("button", { name: "Send", exact: true }).tap();
		await page.locator(".bubble-row.user").filter({ hasText: "Add onions to the list. And two lemons." }).waitFor();
		await inChat(page, "Done.").waitFor();
		assert(world.asked.filter((words) => words.includes("onions")).length === 1, `sent once, as one message: ${JSON.stringify(world.asked)}`);
	});

	await row("V2 a phone that is put away keeps the words and lets the microphone go", async () => {
		await listening(phone);
		hears({ type: "partial", text: "Call the plumber" });
		await holds(page, "Call the plumber");
		heard.words = "Call the plumber";
		await page.evaluate(`Object.defineProperty(document, "hidden", { configurable: true, value: true }); document.dispatchEvent(new Event("visibilitychange"));`);
		await waitUntil(() => heard.open.size === 0, "the microphone is let go");
		await page.evaluate(`delete document.hidden; document.dispatchEvent(new Event("visibilitychange"));`);
		await microphone(page).waitFor();
		await holds(page, "Call the plumber");
	});

	await row("V3 a lost connection says so and keeps the words", async () => {
		await listening(phone);
		hears({ type: "partial", text: "before noon" });
		await holds(page, "Call the plumber before noon");
		for (const ws of heard.open) await ws.close();
		await page.getByText("The connection to the voice was lost.").waitFor();
		await holds(page, "Call the plumber before noon");
		await microphone(page).waitFor();
	});

	await row("V9 leaving the room lets the microphone go, and the words stay out of the next room", async () => {
		const garden = await world.room("Garden");
		await box(page).fill("");
		await listening(phone);
		hears({ type: "partial", text: "Only for the kitchen" });
		await holds(page, "Only for the kitchen");
		await page.evaluate(`location.hash = ${JSON.stringify(`#/room/${garden}`)}`);
		await waitUntil(() => heard.open.size === 0, "the microphone is let go");
		await page.locator(".topbar .room-name-button").filter({ hasText: "Garden" }).waitFor();
		assert(await box(page).inputValue() === "", "the next room's box is empty");
		assert(!world.asked.some((words) => words.includes("Only for the kitchen")), "and nothing went");
	});
	await phone.context.close();

	const ends = async (at: Page) => at.evaluate(`Object.defineProperty(document, "hidden", { configurable: true, value: true }); document.dispatchEvent(new Event("visibilitychange"));`);
	await row("V7 a conversation: the answer is spoken, the screen stays awake, and leaving the page ends it with a word", async () => {
		world.scripts.push({ when: "how long do lentils cook", legs: [{ say: "About twenty minutes." }] });
		const talk = await inKitchen();
		await talk.page.getByRole("button", { name: "Call this room" }).tap();
		const panel = talk.page.getByRole("region", { name: /^Call with/ });
		await panel.getByText("Listening", { exact: true }).waitFor();
		assert(await talk.page.evaluate("window.awake") === true, "the phone is asked not to lock");
		for (const name of ["Mute", "Hang up"]) {
			const at = (await panel.getByTitle(name === "Mute" ? /microphone/ : name).first().boundingBox())!;
			assert(Math.round(at.width) >= 44 && Math.round(at.height) >= 44, `${name} is a finger wide: ${JSON.stringify(at)}`);
		}
		const size = talk.page.viewportSize()!;
		for (const width of [350, 340, 320]) {
			await talk.page.setViewportSize({ width, height: size.height });
			const at = (await panel.getByTitle("Hang up").first().boundingBox())!;
			const edge = (await panel.boundingBox())!;
			assert(at.x + at.width <= edge.x + edge.width + 1, `Hang up stays inside at ${width}: ${JSON.stringify(at)} in ${JSON.stringify(edge)}`);
		}
		await talk.page.setViewportSize(size);
		talk.hears({ type: "speech" });
		talk.hears({ type: "turn", text: "how long do lentils cook" });
		await waitUntil(() => talk.heard.spoken.includes("About twenty minutes."), "the answer is spoken");
		assert(!(await keyboardUp(talk.page)), "the keyboard stays down");
		await ends(talk.page);
		await panel.waitFor({ state: "detached" });
		await waitUntil(() => talk.heard.open.size === 0, "the microphone is let go");
		await talk.page.getByText("The call ended when you left this screen.").waitFor();
		assert(await talk.page.evaluate("window.awake") === false, "the phone may lock again");
		await talk.context.close();
	});

	await row("V8 a yes said aloud approves nothing, the press on the screen does", async () => {
		const workshop = await world.room("Workshop", { commands: true });
		world.scripts.push({ when: "count the files", legs: [{ tool: "bash", args: { command: "echo counted-$((40+2))" } }, { say: "It is counted." }] });
		const talk = await inKitchen({ room: workshop });
		await talk.page.getByRole("button", { name: "Call this room" }).tap();
		await talk.page.getByRole("region", { name: /^Call with/ }).getByText("Listening", { exact: true }).waitFor();
		talk.hears({ type: "speech" });
		talk.hears({ type: "turn", text: "count the files" });
		const allow = talk.page.getByRole("button", { name: /^(Run|Allow)/ }).first();
		await allow.waitFor();
		const before = world.asked.length;
		await talk.page.waitForTimeout(1500);
		talk.hears({ type: "speech" });
		talk.hears({ type: "turn", text: "Yes." });
		await waitUntil(() => talk.heard.spoken.some((line) => line.startsWith("A yes only counts on the screen")), "a yes is turned down in words");
		assert(await allow.isVisible() && world.asked.length === before, "the question still waits");
		await allow.tap();
		await waitUntil(() => talk.heard.spoken.includes("It is counted."), "the press on the screen lets it run");
		await talk.context.close();
	});

	await row("V10 an answer is read aloud; without a voice on the computer the phone says what to do there", async () => {
		const reads = await inKitchen();
		await reads.page.locator("textarea").first().fill("how long do lentils cook");
		await reads.page.getByRole("button", { name: "Send", exact: true }).tap();
		await fromMore(reads.page.locator(".transcript-turn").last().filter({ hasText: "how long do lentils cook" }).locator(".bubble-row.with-marks:not(.user)"), "Read aloud");
		await waitUntil(() => reads.heard.spoken.includes("About twenty minutes."), "the answer is spoken");
		await reads.context.close();
		const early = await inKitchen({ installed: false });
		await fromMore(early.page.locator(".transcript-turn").last().locator(".bubble-row.with-marks:not(.user)"), "Read aloud");
		await early.page.getByText("Your computer isn't set up for talking yet.").waitFor();
		assert(early.heard.downloads.length === 0, "no download is asked for");
		await early.page.getByRole("button", { name: "Call this room" }).tap();
		await early.page.getByText("Your computer isn't set up for talking yet.").waitFor();
		assert(early.heard.downloads.length === 0 && early.heard.open.size === 0, "and nothing listens");
		await early.context.close();
	});

	await row("V4 without a secure address the press says what is missing", async () => {
		const plain = await inKitchen({ secure: false });
		await microphone(plain.page).tap();
		await plain.page.getByText("The microphone needs a secure address.").waitFor();
		await plain.page.getByText(/Settings, Phone access.*phone's keyboard works here too/).waitFor();
		if (process.env.PHONE_VOICE_SHOTS) await plain.page.screenshot({ path: `${process.env.PHONE_VOICE_SHOTS}/not-secure.png` });
		assert(await dictation(plain.page).count() === 0 && plain.heard.open.size === 0, "nothing listens");
		await plain.context.close();
	});

	await row("V5 a computer without speech: the phone says what to do there and starts no download", async () => {
		const early = await inKitchen({ installed: false });
		await microphone(early.page).tap();
		await early.page.getByText("Your computer isn't set up for talking yet.").waitFor();
		await early.page.getByText(/Settings, Phone access, and press Download/).waitFor();
		assert(early.heard.downloads.length === 0, `no download is asked for: ${early.heard.downloads}`);
		await microphone(early.page).waitFor();
		await early.context.close();
	});

	await row("V6 the server hears a phone with full access, not one that may only look, nor a stranger", async () => {
		const cookiesOf = async (context: BrowserContext) => (await context.cookies(world.phoneUrl)).map(({ name, value }) => `${name}=${value}`).join("; ");
		/** "open", or the status the upgrade was refused with. */
		const reach = (cookie: string) => new Promise<string>((resolve, reject) => {
			const socket = new WebSocket(`${world.phoneUrl.replace("http", "ws")}/ws/voice?mode=dictation`, { headers: { cookie, origin: world.phoneUrl } });
			socket.once("open", () => { resolve("open"); socket.close(); });
			socket.once("unexpected-response", (_request: unknown, response: { statusCode?: number }) => { resolve(String(response.statusCode)); socket.terminate(); });
			socket.once("error", (error: Error) => { if (!/Unexpected server response/.test(error.message)) reject(error); });
		});
		const full = await world.phone(browser), looks = await world.phone(browser, { capability: "read-only" }), stranger = await world.phone(browser, { paired: false });
		const answers = [await reach(await cookiesOf(full.context)), await reach(await cookiesOf(looks.context)), await reach(await cookiesOf(stranger.context))];
		assert(answers[0] === "open" && answers[1] === "403" && /^40[13]$/.test(answers[2]!), `full access, viewing only, a stranger: ${answers}`);
		const { devices } = (await world.json("/api/remote/devices")).body as { devices: { id: string; capability: string }[] };
		for (const device of devices.filter((each) => each.capability === "full")) await world.json("/api/remote/devices/capability", { method: "POST", json: { id: device.id, capability: "read-only" } });
		assert(await reach(await cookiesOf(full.context)) === "403", "set to viewing only, the same phone is not heard again");
		for (const each of [full, looks, stranger]) await each.context.close();
	});
	assert(!world.output.some((line) => line.startsWith("phone page error")), world.output.filter((line) => line.startsWith("phone page error")).join("\n"));
	assert(failures.length === 0, `phone voice: ${failures.length} failed`);
	console.log("phone voice ui smoke passed");
} finally {
	await browser.close();
	await world.close();
}
