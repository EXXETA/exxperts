// Typing in a room with a long chat stays as quick as in one with a short chat,
// in the browser against a real server:
//
// - a key in a chat of 1,000 items costs the browser at most twice what it
//   costs in one of ten, both measured here, in turns, so a busy machine slows
//   both; the words typed show in the box, and the box grows with them;
// - no `:has()` rule ends in something with no class or tag: with one, every
//   change on the page, such as an answer arriving, restyles all of the chat.
import fs from "node:fs";
import { chromium, type Browser, type CDPSession, type Page } from "playwright";
import { baseUrl, MODEL, openRoom, requestJson, startRoomStateServer, stopRoomStateServer, waitUntil } from "./room-state-setup.js";
import { closeBrowser } from "./smoke-close-context.js";
import { openAppHome } from "./smoke-open-app.js";

{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("long chat typing ui smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const SHORT = { name: "Short Chat", items: 10 };
const LONG = { name: "Long Chat", items: 1_000 };
const WORDS = "what is the state of the tender today";
const ROUNDS = 3;

const answer = (n: number) => `The figure for item ${n} stands at ${n % 90} percent.\n\n| Item | Units | Price |\n|---|---|---|\n${Array.from({ length: 6 }, (_, row) => `| part ${row} | ${n + row} | ${row + 2} |`).join("\n")}\n\n1. First step for ${n}.\n2. Second step for ${n}.`;

let browser: Browser | undefined;
const failures: string[] = [];
const check = (ok: boolean, name: string, said: string) => {
	console.log(`  ${ok ? "ok  " : "FAIL"} ${name}: ${said}`);
	if (!ok) failures.push(name);
};

async function enterRoom(page: Page, room: { name: string; items: number }): Promise<void> {
	await openAppHome(page, baseUrl);
	await page.locator(".persistent-agent-card").filter({ hasText: room.name }).getByRole("link").click();
	await waitUntil(async () => (await page.locator(".transcript-turn").count()) === room.items / 2, `all of ${room.name} is drawn`);
}

/** What the browser spends a key on styles, layout and the page's own code, in milliseconds. */
async function costOfAKey(page: Page, cdp: CDPSession): Promise<number> {
	const spent = async () => {
		const metrics = new Map((await cdp.send("Performance.getMetrics")).metrics.map((metric) => [metric.name, metric.value]));
		return ["RecalcStyleDuration", "LayoutDuration", "ScriptDuration"].reduce((sum, name) => sum + (metrics.get(name) ?? 0), 0);
	};
	const before = await spent();
	await page.keyboard.type(WORDS, { delay: 30 });
	return ((await spent()) - before) * 1000 / WORDS.length;
}
/** Whether one of a rule's selectors styles elements it names by no class, tag or attribute; what :has() and :not() ask about doesn't count. */
function endsBare(selectors: string): boolean {
	let plain = selectors;
	for (let was = ""; was !== plain;) {
		was = plain;
		plain = plain.replace(/:(?:has|not)\((?:[^()]|\([^()]*\))*\)/g, "");
	}
	return plain.split(/,(?![^(]*\))/).some((selector) => !/[.#[\w]/.test(selector.trim().split(/[\s>+~]+(?![^(]*\))/).at(-1)!.replace(/::?[\w-]+(?!\()/g, "")));
}
const median = (values: number[]) => [...values].sort((a, b) => a - b)[values.length >> 1]!;

let failure: unknown;
try {
	await startRoomStateServer();
	for (const room of [SHORT, LONG]) {
		const { roomId, conversationId } = await openRoom(room.name);
		const items = Array.from({ length: room.items }, (_, n) => ({ kind: n % 2 ? "assistant" : "user", id: `i${n}`, text: n % 2 ? answer(n) : `Question ${n}: how is item ${n}?` }));
		const seeded = await requestJson(`/api/persistent-agents/${roomId}/threads/${conversationId}`, { method: "PUT", body: JSON.stringify({ state: "active", origin: "home", model: MODEL, items }) });
		if (seeded.status !== 200) throw new Error(`${room.name} did not take its chat: ${seeded.status}`);
	}

	browser = await chromium.launch();
	const open = [];
	for (const room of [SHORT, LONG]) {
		const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
		const cdp = await page.context().newCDPSession(page);
		await enterRoom(page, room);
		await cdp.send("Performance.enable");
		const box = page.locator(".composer textarea");
		open.push({ room, page, cdp, box, costs: [] as number[] });
	}
	for (let round = 0; round <= ROUNDS; round++) {
		for (const { page, cdp, box, costs } of open) {
			await page.bringToFront();
			await box.fill("");
			await box.focus();
			const cost = await costOfAKey(page, cdp);
			// The first round warms the page up.
			if (round > 0) costs.push(cost);
		}
	}
	const [short, long] = open.map(({ costs }) => median(costs));
	check(long! <= short! * 2, `a key in a chat of ${LONG.items} items costs at most twice one in a short chat`, `${long!.toFixed(2)} ms against ${short!.toFixed(2)} ms`);

	const { page, box } = open[1]!;
	check((await box.inputValue()) === WORDS, "the words typed are in the box", JSON.stringify(await box.inputValue()));
	const oneLine = (await box.boundingBox())!.height;
	for (let line = 0; line < 5; line++) await page.keyboard.press("Shift+Enter");
	await page.keyboard.type("the last line");
	const grown = await box.evaluate((element) => ({ height: element.getBoundingClientRect().height, hidden: element.scrollHeight - element.clientHeight }));
	check(grown.height > oneLine + 40 && grown.hidden <= 0, "the box grows with its words", `${oneLine} px, then ${grown.height} px with ${grown.hidden} px out of sight`);
	await box.fill("short again");
	const back = (await box.boundingBox())!.height;
	check(back === oneLine, "the box shrinks again with fewer words", `${back} px`);

	const selectors = await page.evaluate(() => {
		const found: string[] = [];
		// Named functions can't go in: the loader names them with a helper the page lacks.
		const lists = [...document.styleSheets].map((sheet) => sheet.cssRules);
		for (let rules = lists.pop(); rules; rules = lists.pop()) {
			for (const rule of rules) {
				if (rule instanceof CSSStyleRule) found.push(rule.selectorText);
				if ("cssRules" in rule) lists.push(rule.cssRules as CSSRuleList);
			}
		}
		return found;
	});
	const bare = selectors.filter((selector) => selector.includes(":has(") && endsBare(selector));
	check(bare.length === 0, "every :has() rule ends in a class, a tag or an attribute", bare.length ? bare.join(" | ") : "all do");

	if (failures.length) throw new Error(`${failures.length} checks failed`);
	console.log("long-chat-typing-ui-smoke: passed");
} catch (error) {
	failure = error;
} finally {
	if (browser) await closeBrowser(browser);
	await stopRoomStateServer(failure);
}
if (failure) throw failure;
