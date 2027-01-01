// A pick getting the chat ready can be stopped from the page (App.tsx, pickReadying): in the browser against a real
// server and a stand-in model, a long room's pick holds while the room learns; the page shows Stop beside "Getting the
// chat ready for …", and pressing it, at desktop and phone width, leaves the room on its model, says so in the chat,
// and gives the box back with Send. A second pick made meanwhile waits behind the first and leaves Stop in place for it;
// a pick's line, once it says the chat is being shortened, stays so until the switch; and a pick refused twice in the
// same words says them once. Offline: no provider, no network beyond 127.0.0.1.
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { assert, SizeLimitRooms, type SizeLimitRoom, useScratchHome, waitUntil } from "./size-limit-setup.js";
import { modelButtonShown } from "./smoke-open-app.js";

{
	const executable = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!executable || !fs.existsSync(executable)) {
		console.log("pick-stop-page-smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const failures: string[] = [];
const rooms = new SizeLimitRooms({ contextWindow: 1_000_000, models: [{ id: "pick-128k", contextWindow: 128_000 }], settings: {} });
useScratchHome(rooms.home);
const message = (n: number) => `message ${n}: ${"we went over the supplier's terms once more and wrote down who owns each step ".repeat(750)}`;
// The page shows the refusal's two sentences on two lines.
const STOPPED = ["You stopped the switch to Pick 128k.", "The chat stays on Room Model."];
const NOT_SHORTENED = "The chat stays on Room Model: it couldn't be shortened for Pick 128k.";

/** Opens the model panel and picks the model whose row matches `name`. */
async function pick(page: import("playwright").Page, name: RegExp): Promise<void> {
	await (await modelButtonShown(page)).click();
	const panel = page.locator(".model-pick-panel");
	for (let i = 0; i < 20 && !(await panel.locator(".model-pick-row").count()); i += 1) await panel.locator(".model-pick-effort-model").click({ timeout: 1000 }).catch(() => {});
	await panel.locator(".model-pick-row").filter({ hasText: name }).click();
}

/** A room whose chat no longer fits the 128K model, nothing of it learned. */
async function longRoom(name: string): Promise<SizeLimitRoom> {
	const room = await rooms.room(name, undefined, "room-model");
	for (let n = 1; ; n += 1) {
		const read = await rooms.json(`/api/persistent-agents/${room.id}/threads/${room.conversationId}/model-options`);
		if (!(read.body.models as any[]).find((option) => option.model === "pick-128k").fits) break;
		assert(n <= 30, "the chat outgrows the 128K model");
		await room.say(message(n));
	}
	room.close();
	return room;
}

try {
	await rooms.open();
	assert((await rooms.json("/api/whats-new/seen", "POST")).status < 400, "What's new is marked seen");
	const browser = await chromium.launch();
	try {
		for (const width of ["desktop", "phone"] as const) {
			const name = `the page's Stop ends a pick getting the chat ready (${width})`;
			try {
				const room = await longRoom(`Pick Stop Page ${width}`);
				const context = await browser.newContext(width === "desktop" ? { viewport: { width: 1440, height: 900 } } : { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
				const page = await context.newPage();
				await page.goto(`${rooms.signInUrl}#/room/${room.id}`);
				rooms.gateway.answerLearns = true;
				rooms.gateway.holdLearns = true;
				await pick(page, /pick.128k/i);
				await page.getByText("Getting the chat ready for Pick 128k…").first().waitFor({ timeout: 20_000 });
				await waitUntil(() => rooms.gateway.heldLearns.length > 0, "the pick's learn calls the model");
				const stop = page.locator("button.stop-btn");
				await stop.waitFor({ timeout: 10_000 });
				assert(await stop.isEnabled(), "Stop can be pressed");
				await stop.click();
				for (const words of STOPPED) await page.getByText(words, { exact: false }).first().waitFor({ timeout: 20_000 });
				rooms.gateway.letLearnsGo();
				rooms.gateway.answerLearns = false;
				await page.locator("button.send-btn:not(.stop-btn)").waitFor({ timeout: 10_000 });
				const record = JSON.parse(fs.readFileSync(path.join(rooms.roomDir(room.id), "runtime", "threads", `${room.conversationId}.json`), "utf-8"));
				assert(record.model?.model === "room-model", `the room stays on its model, got ${JSON.stringify(record.model)}`);
				assert((await page.getByText("Getting the chat ready for").count()) === 0, "the getting-ready line is gone");
				await context.close();
				console.log(`  ok  ${name}`);
			} catch (error) {
				rooms.gateway.letLearnsGo();
				rooms.gateway.answerLearns = false;
				console.log(`  FAIL  ${name}: ${error instanceof Error ? error.message : String(error)}`);
				failures.push(name);
			}
		}
		{
			const name = "a second pick while the first gets the chat ready waits behind it, and Stop still ends the first";
			try {
				const room = await longRoom("Pick Stop Second Pick");
				const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
				const page = await context.newPage();
				await page.goto(`${rooms.signInUrl}#/room/${room.id}`);
				rooms.gateway.answerLearns = true;
				rooms.gateway.holdLearns = true;
				await pick(page, /pick.128k/i);
				await waitUntil(() => rooms.gateway.heldLearns.length > 0, "the pick's learn calls the model");
				// While Stop shows, the box has no button for the model: with words in it Send takes Stop's place and the button is back. Those gone again, Stop is what the box offers.
				await pick(page, /room.model/i);
				await page.locator(".composer textarea").first().fill("");
				const stop = page.locator("button.stop-btn");
				await stop.waitFor({ timeout: 10_000 });
				assert(await stop.isEnabled(), "Stop can still be pressed for the first pick");
				await stop.click();
				for (const words of STOPPED) await page.getByText(words, { exact: false }).first().waitFor({ timeout: 20_000 });
				rooms.gateway.letLearnsGo();
				rooms.gateway.answerLearns = false;
				await page.locator("button.send-btn:not(.stop-btn)").waitFor({ timeout: 20_000 });
				const record = JSON.parse(fs.readFileSync(path.join(rooms.roomDir(room.id), "runtime", "threads", `${room.conversationId}.json`), "utf-8"));
				assert(record.model?.model === "room-model", `the room stays on its model, got ${JSON.stringify(record.model)}`);
				await context.close();
				console.log(`  ok  ${name}`);
			} catch (error) {
				rooms.gateway.letLearnsGo();
				rooms.gateway.answerLearns = false;
				console.log(`  FAIL  ${name}: ${error instanceof Error ? error.message : String(error)}`);
				failures.push(name);
			}
		}
		{
			const name = "a pick's line, once it says the chat is being shortened, never goes back to getting it ready";
			try {
				const room = await longRoom("Pick Line Order");
				const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
				const page = await context.newPage();
				await page.goto(`${rooms.signInUrl}#/room/${room.id}`);
				await page.locator(".model-pick-trigger").first().waitFor({ timeout: 20_000 });
				// Every change the page draws, the line it shows then: the learn's calls are refused, so the pick summarises.
				await page.evaluate(() => {
					const seen: string[] = ((window as any).pickLines = []);
					new MutationObserver(() => {
						const text = document.body.innerText;
						const line = text.includes("Shortening the conversation so far") ? "shortening" : text.includes("Getting the chat ready for") ? "ready" : "none";
						if (seen.at(-1) !== line) seen.push(line);
					}).observe(document.body, { subtree: true, childList: true, characterData: true });
				});
				await pick(page, /pick.128k/i);
				await page.getByText("Continued on Pick 128k").first().waitFor({ timeout: 30_000 });
				const seen = (await page.evaluate(() => (window as any).pickLines)) as string[];
				const shortened = seen.indexOf("shortening");
				assert(shortened >= 0 && !seen.slice(shortened).includes("ready"), `the lines in order: ${JSON.stringify(seen)}`);
				await context.close();
				console.log(`  ok  ${name}`);
			} catch (error) {
				console.log(`  FAIL  ${name}: ${error instanceof Error ? error.message : String(error)}`);
				failures.push(name);
			}
		}
		{
			const name = "a pick refused twice in the same words says them once";
			try {
				const room = await longRoom("Pick Refused Twice");
				const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: "block" });
				const page = await context.newPage();
				// A summary that fails no longer refuses a pick: the server's refusal is given by hand.
				let refused = 0;
				await page.route("**/switch-model", async (route) => {
					refused += 1;
					await route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: `${NOT_SHORTENED} Try again in a few minutes.`, code: "switch_not_ready" }) });
				});
				await page.goto(`${rooms.signInUrl}#/room/${room.id}`);
				for (let n = 1; n <= 2; n += 1) {
					await pick(page, /pick.128k/i);
					await waitUntil(() => refused === n, `pick ${n} is refused`);
					await page.getByText(NOT_SHORTENED, { exact: false }).first().waitFor({ timeout: 20_000 });
					await page.locator("button.send-btn:not(.stop-btn)").waitFor({ timeout: 20_000 });
				}
				const shown = await page.getByText(NOT_SHORTENED, { exact: false }).count();
				assert(shown === 1, `the refusal shows once, got ${shown}`);
				await context.close();
				console.log(`  ok  ${name}`);
			} catch (error) {
				console.log(`  FAIL  ${name}: ${error instanceof Error ? error.message : String(error)}`);
				failures.push(name);
			}
		}
	} finally {
		await browser.close();
	}
} finally {
	await rooms.close();
}

if (failures.length) {
	console.error(`pick-stop-page-smoke: ${failures.length} failed: ${failures.join("; ")}`);
	process.exit(1);
}
console.log("pick-stop-page-smoke: passed");
