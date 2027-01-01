// What a room knows, where a change is not possible, driven in the real page:
// - an Undo the server refuses: the note stays in the chat and in the panel, the page says why, and the keyboard stays;
// - a Forget the server refuses: the note is back with the reason;
// - a device that may only look reads the notes, their sources and All changes, and gets nothing that changes them;
// - the chat never says a note's words, on such a device or in a window with no live connection either.
import { openRoomPanel } from "./smoke-open-app.js";
import type { WebSocketRoute } from "playwright";
import { assert, waitUntil, withLearningRoom } from "./memory-panel-smoke-room.js";
import { forgetNote, memoryPanel, noteDo, noteRow, toMemory, toView } from "./memory-panel-smoke-parts.js";
import { desktop, phone } from "./settings-look-smoke-parts.js";
import { MEMORY_UPDATED } from "../../web-ui/src/memory-panel-words.js";

const ok = (what: string) => console.log(`  ok  ${what}`);
const REASON = "The room is busy with its memory. Try again in a moment.";

await withLearningRoom("memory-panel-refused-ui-smoke", async (room) => {
	let down = false;
	const live: WebSocketRoute[] = [];
	const page = await room.open(desktop(1440), { prepare: async (context) => {
		await context.routeWebSocket(/\/ws(\?|$)/, (ws) => {
			if (down) return void ws.close({ code: 1001, reason: "network lost" }).catch(() => {});
			live.push(ws);
			ws.connectToServer();
		});
	} });
	if (!(await page.locator(".attachments-browser").first().isVisible())) await openRoomPanel(page, "Memory");
	await toMemory(page);
	const panel = memoryPanel(page);
	await room.teach(page, "the van is booked for Saturday.");
	const line = page.locator(".learned-lines").last();
	const learned = panel.locator(".note").filter({ hasText: "van is booked" });
	await line.waitFor();
	await learned.waitFor();

	await page.route(/\/memory\/undo$/, (route) => route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: REASON }) }));
	await noteDo(page, learned, "Undo");
	await panel.getByRole("alert").filter({ hasText: REASON }).waitFor();
	assert((await line.innerText()).trim() === MEMORY_UPDATED, "a refused Undo leaves the line in the chat as it was");
	assert(room.memory().includes("van is booked") && await learned.isVisible(), "the note stays in memory and in the panel");
	await waitUntil(() => page.evaluate(() => document.activeElement !== document.body), "the keyboard stays in the panel");
	await page.unroute(/\/memory\/undo$/);
	ok("a refused Undo says why, and the note stays");

	await panel.getByRole("button", { name: "Add a note", exact: true }).click();
	await page.keyboard.type("The new flat is on the third floor");
	await page.keyboard.press("Enter");
	const flat = noteRow(page, "third floor");
	await flat.waitFor();
	await page.route(/\/memory\/entries\/[^/]+$/, (route) => (route.request().method() === "DELETE" ? route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: REASON }) }) : route.fallback()));
	await forgetNote(page, "third floor");
	await flat.filter({ hasText: REASON }).waitFor();
	assert(room.memory().includes("third floor"), "the note is still in memory");
	await page.unroute(/\/memory\/entries\/[^/]+$/);
	ok("a refused Forget puts the note back with the reason");

	const small = await room.open(phone(), { capability: "read-only" });
	const learnt = small.locator(".learned-lines").first();
	await learnt.waitFor();
	assert((await learnt.innerText()).trim() === MEMORY_UPDATED && await small.locator(".learned-act").count() === 0, "a device that may only look reads the same line, with no words of a note, no Undo and no Edit");
	await learnt.getByRole("button").click();
	await memoryPanel(small).locator(".note.is-asked").filter({ hasText: "van is booked" }).waitFor();
	const look = memoryPanel(small);
	await noteRow(small, "third floor").waitFor();
	const does = await look.getByRole("button", { name: /^(Undo|Edit|Forget|More for: .*|Add.*|Put back|Done|Not done)\b/ }).count();
	assert(does === 0 && await look.getByRole("textbox").count() === 0 && await look.getByRole("switch", { disabled: false }).count() === 0, `it gets nothing that changes the notes in the panel, got ${does} buttons`);
	await toView(small, "history");
	await look.locator(".memory-change").first().waitFor();
	assert(await look.getByRole("button", { name: /^(Undo|Put back)/ }).count() === 0, "All changes has no Undo there");
	await small.context().close();
	ok("a device that may only look reads it all and changes nothing");

	down = true;
	for (const ws of live.splice(0)) await ws.close({ code: 1001, reason: "network lost" }).catch(() => {});
	await page.waitForTimeout(1_500);
	assert((await line.innerText()).trim() === MEMORY_UPDATED, "the line stays as it was");
	ok("a window with no live connection keeps the line, and no words of a note");
});
