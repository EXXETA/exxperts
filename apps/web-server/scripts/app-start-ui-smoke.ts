// Where the app opens. A real server with a scripted model, Chromium.
//
// AS1 with no room yet, at the first job for one; with a single room, in that room; with more, on All rooms, whichever was open last
// AS2 on the way there no other page shows its name, frame by frame
// AS3 words half written in the room left are there when it is opened again
// AS4 a reload and a room's own address stay in that room
// AS5 an address without a place, followed inside the app, leads where the app starts, and Back is the page before
// AS6 a page nobody sees yet doesn't open the only room, so its new answer stays new until the person looks
import { deepEqual } from "node:assert/strict";
import { chromium, type Page } from "playwright";
import { answersHeld, assert, baseUrl, HOLD_ANSWER_MARKER, MODEL, openRoom, releaseHeldAnswers, requestJson, RoomSocket, startRoomStateServer, stopRoomStateServer, waitUntil } from "./room-state-setup.js";
import { markWhatsNewSeen, startApp } from "./smoke-open-app.js";
import { SMOKE_AUTH_TOKEN } from "./smoke-server-process.js";

const row = (words: string) => console.log(`✓ ${words}`);
await startRoomStateServer();
const browser = await chromium.launch();
let failure: unknown;
try {
	const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
	page.setDefaultTimeout(20_000);
	const hash = () => new URL(page.url()).hash;
	const box = (at: Page) => at.locator(".workbench:not(.room-frame) .composer textarea").first();
	const isIn = async (roomId: string, what: string) => {
		await waitUntil(() => hash() === `#/room/${roomId}`, `${what}, got ${hash()}`);
		await box(page).waitFor();
	};
	const unseen = async (roomId: string) => ((await requestJson("/api/persistent-agents")).body as Array<{ id: string; unseenLandedAnswer?: unknown }>).find(({ id }) => id === roomId)?.unseenLandedAnswer !== undefined;
	/** The room answers with no page in it. */
	const answersAlone = async (roomId: string) => {
		// A new conversation: the empty one a room opened with is replaced when its window goes.
		const conversationId = `alone_${Math.random().toString(36).slice(2, 10)}`;
		await requestJson(`/api/persistent-agents/${roomId}/threads/${conversationId}`, { method: "PUT", body: JSON.stringify({ state: "active", origin: "home", model: MODEL, items: [] }) });
		const socket = await RoomSocket.connect(roomId, conversationId);
		socket.send({ type: "prompt", text: `Is there news? ${HOLD_ANSWER_MARKER}` });
		await waitUntil(() => answersHeld() > 0, "the room is asked");
		const left = socket.close();
		await new Promise((resolve) => setTimeout(resolve, 500));
		releaseHeldAnswers();
		await left;
		await waitUntil(() => unseen(roomId), "nobody saw the answer");
	};

	// Every name a page shows as its heading, from the first frame on. As text: the script's loader would name the function with a helper the page doesn't have.
	await page.addInitScript(`{ const shown = window.headings = []; const look = () => { const h1 = document.querySelector("h1"); if (h1 && getComputedStyle(h1).visibility === "visible" && shown.at(-1) !== h1.innerText) shown.push(h1.innerText); requestAnimationFrame(look); }; look(); }`);
	const headings = () => page.evaluate(() => (window as unknown as { headings: string[] }).headings);
	const onAllRooms = async (what: string) => {
		await waitUntil(() => hash() === "#/rooms", `${what}, got ${hash()}`);
		await page.locator(".home-page").getByText("Garden", { exact: true }).first().waitFor();
		deepEqual(await headings(), ["All rooms"], `AS2 ${what}, and nothing before it`);
	};

	await markWhatsNewSeen(baseUrl);
	await page.goto(`${baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}`);
	await page.getByRole("heading", { level: 1, name: "What should we do first?" }).waitFor();
	deepEqual(await headings(), ["What should we do first?"], "AS2 a new person sees that page alone");
	const garden = await openRoom("Garden");
	await startApp(page, baseUrl);
	await isIn(garden.roomId, "AS1 the only room");
	deepEqual(await headings(), [], "AS2 All rooms never shows on the way to the only room");

	await page.locator(".sidebar-home-btn").click();
	await waitUntil(() => hash() === "#/rooms", "All rooms");
	await answersAlone(garden.roomId);
	const hidden = await browser.newPage({ viewport: { width: 1280, height: 860 }, storageState: await page.context().storageState() });
	await hidden.addInitScript(`if (!sessionStorage.getItem("seen")) Object.defineProperty(document, "hidden", { configurable: true, get: () => !sessionStorage.getItem("seen") });`);
	await startApp(hidden, baseUrl);
	await hidden.waitForTimeout(4_000);
	assert(await box(hidden).count() === 0 && await unseen(garden.roomId), "AS6 nobody looks, so the room isn't open and its answer is new");
	await hidden.evaluate(() => { sessionStorage.setItem("seen", "yes"); document.dispatchEvent(new Event("visibilitychange")); });
	await box(hidden).waitFor();
	await waitUntil(async () => !(await unseen(garden.roomId)), "AS6 looked at, the answer is seen");
	await hidden.close();
	row("AS6 a page nobody sees yet doesn't open the only room, and its new answer stays new until the person looks");

	await openRoom("Kitchen");
	await page.goto(`${baseUrl}/#/room/${garden.roomId}`);
	await isIn(garden.roomId, "AS4 the room of the address");
	await box(page).fill("Half a thought about the tomatoes");
	await page.reload();
	await isIn(garden.roomId, "AS4 a reload stays in the room");
	row("AS4 a reload and a room's own address stay in that room");
	await startApp(page, baseUrl);
	await onAllRooms("AS1 with two rooms the app opens on All rooms");
	row("AS1 a new person starts at the first job, someone with one room in it, anyone else on All rooms");
	row("AS2 no other page shows on the way there");
	await page.locator(".rooms-sidebar .rooms-sidebar-row").filter({ hasText: "Garden" }).click();
	await isIn(garden.roomId, "the room left");
	await waitUntil(async () => (await box(page).inputValue()) === "Half a thought about the tomatoes", "AS3 the words are still in its box");
	row("AS3 words half written in the room left are still there");

	await page.locator(".rooms-sidebar-foot .side-line:has-text('Scheduled')").click();
	await waitUntil(() => hash() === "#/scheduled", "Scheduled");
	await page.evaluate(() => { location.hash = "#/"; });
	await waitUntil(() => hash() === "#/rooms", `AS5 an address without a place, got ${hash()}`);
	await page.goBack();
	await waitUntil(() => hash() === "#/scheduled", `AS5 Back is the page before, got ${hash()}`);
	row("AS5 an address without a place leads to All rooms, and Back is the page before");
	console.log("app start ui smoke passed");
} catch (error) {
	failure = error;
	throw error;
} finally {
	await browser.close();
	await stopRoomStateServer(failure);
}
