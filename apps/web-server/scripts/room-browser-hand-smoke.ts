// The person's own hand on a page of the room's browser is never held up, and
// nothing a site keeps is lost for it:
//
// - a page that is slow to scroll answers late, the hand goes on at once, every turn of the wheel arrives, and a press comes after them;
// - a day or a time goes into the browser's own fields for them by its keys;
// - what a person shows as a task keeps every step they took;
// - beside a hand the next picture is never held back for long, though several before it were the same;
// - while the page is in use its cookies are written down and nothing else is read. The rest follows once the hand rests, since it takes a page out of sight, and the sites' own databases, which stand the page still, only after a press;
// - a site with much in them is read again only after a while, and until then what was read last stays kept;
// - closing the browser reads them once more, so a sign-in in there is there at the next start.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { createPersistentAgentFromScaffoldInput } from "../src/persistent-agents.js";
import { closeRoomBrowsers, lookAtRoomBrowser, roomBrowser } from "../src/room-browser/room-browser.js";
import { playKeyStore, readSignIns } from "../src/room-browser/sign-ins.js";
import { playedKeyStore } from "./played-key-store.js";
import { startPracticeSites } from "./practice-sites.js";
import { waitEvery } from "./smoke-wait.js";

process.env.EXXETA_FETCH_URL_ALLOW_PRIVATE = "1";
playKeyStore(playedKeyStore().options);
if (process.platform === "win32") fs.mkdirSync(path.join(os.homedir(), "AppData", "Local"), { recursive: true });

const row = (text: string) => console.log(`✓ ${text}`);
const waitUntil = waitEvery(150);
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const site = await startPracticeSites();
const { agentId } = createPersistentAgentFromScaffoldInput({ displayName: "Reader", userName: "Robin", preferredUserAddress: "Robin" }).agent;
const pageOf = (browser: ReturnType<typeof roomBrowser>) => (browser as any).page;
/** Puts words where some sites keep their sign-in, and a cookie beside them. */
const signInAs = (page: any, who: string) => page.evaluate((name: string) => new Promise<void>((done, failed) => {
	(globalThis as any).document.cookie = `who=${name}; max-age=86400; path=/`;
	const opening = (globalThis as any).indexedDB.open("accounts", 1);
	opening.onupgradeneeded = () => opening.result.createObjectStore("held");
	opening.onerror = () => failed(opening.error);
	opening.onsuccess = () => {
		const writing = opening.result.transaction("held", "readwrite");
		writing.objectStore("held").put(name, "account");
		writing.oncomplete = () => { opening.result.close(); done(); };
	};
}), who);
const kept = async () => {
	const signIns = await readSignIns(agentId);
	assert.ok(signIns && signIns !== "closed");
	const cookie = (signIns.cookies as Array<{ name: string; value: string }>).find(({ name }) => name === "who")?.value ?? "";
	const database = /"(?:value|valueEncoded)":"?([^",}]*)/.exec(JSON.stringify(signIns.origins?.flatMap(({ indexedDB }) => indexedDB ?? []) ?? []))?.[1] ?? "";
	return { cookie, database };
};

try {
	const browser = roomBrowser(agentId);
	assert.equal(await browser.open(site.origin), null);
	const page = pageOf(browser);

	// ── A slow page ──
	await page.evaluate(() => {
		const { document } = globalThis as any;
		const told = (globalThis as any).told = { turned: 0, moves: 0, pressedAfter: -1, at: [0, 0] };
		document.body.style.height = "20000px";
		document.addEventListener("wheel", (event: any) => { told.turned += event.deltaY; for (const until = Date.now() + 120; Date.now() < until;); }, { passive: false });
		document.addEventListener("mousemove", () => { told.moves++; });
		document.addEventListener("mousedown", (event: any) => { told.pressedAfter = told.turned; told.at = [event.clientX, event.clientY]; });
	});
	const waits: number[] = [];
	for (let turn = 0; turn < 20; turn++) {
		const began = Date.now();
		await browser.personInput({ type: "wheel", x: 60, y: 300, dx: 0, dy: 20 });
		waits.push(Date.now() - began);
	}
	assert.ok(waits.sort((a, b) => a - b)[10] < 60, `the hand waits for the page: ${waits.join(", ")} ms`);
	await browser.personInput({ type: "down", x: 90, y: 310 });
	await browser.personInput({ type: "up", x: 90, y: 310 });
	const told = await page.evaluate(() => (globalThis as any).told);
	assert.deepEqual([told.turned, told.pressedAfter, told.at], [400, 400, [90, 310]], "every turn arrives, and the press after them");
	row("a slow page never holds the hand up, and what it did arrives whole and in order");

	// ── A picture that stays the same ──
	const stopLooking = lookAtRoomBrowser(agentId, () => {});
	await waitUntil(async () => !!(browser as any).cast, "the page is drawn", 10_000);
	const { session } = (browser as any).cast;
	await session.send("Page.stopScreencast");
	const answers: number[] = [];
	const sendOf = session.send.bind(session);
	session.send = (what: string, given: any) => (what === "Page.screencastFrameAck" ? (answers.push(Date.now()), Promise.resolve()) : sendOf(what, given));
	/** How long the browser waits for its answer to the last of several pictures that are all the same. */
	const heldFor = async (): Promise<number> => {
		for (let picture = 0; picture < 7; picture++) session.emit("Page.screencastFrame", { data: "c2FtZQ==", sessionId: picture, metadata: { deviceWidth: 0, deviceHeight: 0 } });
		const last = Date.now(), before = answers.length;
		await waitUntil(async () => answers.length > before, "the last one is answered", 5_000);
		return answers[before] - last;
	};
	await browser.personInput({ type: "wheel", x: 60, y: 300, dx: 0, dy: 20 });
	const besideHand = await heldFor();
	await pause(2_500);
	const atRest = await heldFor();
	assert.ok(besideHand < 500 && atRest > 800, `held for ${besideHand} ms beside a hand, ${atRest} ms at rest`);
	stopLooking();
	row("a picture that stays the same is looked at rarely at rest, but not beside a hand");

	// ── A day and a time ──
	await page.evaluate(() => {
		const { document } = globalThis as any;
		document.body.innerHTML = ["date", "time", "week", "text"].map((type) => `<p><input type=${type} id=${type}></p>`).join("");
		(globalThis as any).scrollTo(0, 0);
	});
	const typeIn = async (id: string, ...texts: string[]): Promise<string> => {
		const box = await page.locator(`#${id}`).boundingBox(), at = { x: box.x + 12, y: box.y + box.height / 2 };
		await browser.personInput({ type: "down", ...at });
		await browser.personInput({ type: "up", ...at });
		for (const text of texts) await browser.personInput({ type: "text", text });
		return page.locator(`#${id}`).inputValue();
	};
	assert.deepEqual([await typeIn("date", ..."09012027"), await typeIn("time", ..."0930PM"), await typeIn("week", "022027"), await typeIn("text", "9 ", "Uhr")], ["2027-09-01", "21:30", "2027-W02", "9 Uhr"]);
	assert.equal(await typeIn("date", "2030-05-04"), "2030-05-04", "a day pasted whole");
	row("a day, a time and a week are typed into their fields by hand");

	// ── A list opened by hand ──
	await page.evaluate(() => { (globalThis as any).document.body.innerHTML = "<select id=size><option>41</option><option>42</option></select><p id=beside style='margin-top:200px'>Beside it</p>"; });
	for (const [how, closes] of [["Escape", () => browser.personInput({ type: "key", key: "Escape" })], ["a press beside it", async () => {
		const box = await page.locator("#beside").boundingBox();
		await browser.personInput({ type: "down", x: box.x + 5, y: box.y + 5 });
	}]] as const) {
		const box = await page.locator("#size").boundingBox();
		await browser.personInput({ type: "down", x: box.x + 5, y: box.y + 5 });
		await browser.personInput({ type: "up", x: box.x + 5, y: box.y + 5 });
		assert.ok(browser.view().choices, how);
		let shows: unknown = true;
		const lookAway = lookAtRoomBrowser(agentId, (what) => { if (what === "view") shows = browser.view().choices; });
		shows = true;
		await closes();
		await pause(300);
		assert.equal(shows, null, `${how} closes it, and the tab is told`);
		lookAway();
	}
	await browser.personInput({ type: "up", x: 5, y: 5 });
	row("a list opened by hand closes with Escape and with a press beside it");

	// ── What is shown to the room as a task ──
	await page.evaluate(() => { (globalThis as any).document.body.innerHTML = "<button id=more>One more</button><div id=note contenteditable aria-label=Note style='height:40px'>Hello</div><input id=name aria-label=Name value=Alex><button id=save>Save</button>"; });
	const press = async (id: string) => typeIn(id).catch(() => "");
	browser.startTeaching();
	for (let time = 0; time < 3; time++) await press("more");
	await press("note");
	await press("save");
	await press("note");
	await browser.personInput({ type: "text", text: "Late, " });
	const noteWords = await page.locator("#note").innerText();
	assert.match(noteWords, /Late, /);
	await press("name");
	for (let letter = 0; letter < 8; letter++) for (const key of ["Backspace", "Delete"]) await browser.personInput({ type: "key", key });
	await press("save");
	await browser.open(`${site.origin}/sign-in`, "person");
	assert.deepEqual((await browser.endTeaching()).slice(1), ["Press “One more” (3 times)", "Press “Save”", `Type “${noteWords}” in “Note”`, "Empty “Name”", "Press “Save”", `Go to ${site.origin}/sign-in`]);
	await browser.open(site.origin);
	row("a task that is shown keeps each press, the words of a rich text field, an emptied field and a typed address");

	// ── In use ──
	const reads: boolean[] = [];
	const context = page.context();
	const stateOf = context.storageState.bind(context);
	context.storageState = (options: { indexedDB?: boolean } = {}) => { reads.push(options.indexedDB === true); return stateOf(options); };
	await browser.giveBack();
	await waitUntil(async () => reads.includes(true), "the first press is written down once the hand rests", 15_000);
	assert.equal((await kept()).database, "", "nothing was in there yet");
	reads.length = 0;
	await signInAs(page, "Robin");
	for (const until = Date.now() + 6_000; Date.now() < until; await pause(200)) await browser.personInput({ type: "move", x: 60 + (Date.now() % 50), y: 300 });
	assert.equal(reads.length, 0, "while the page is used only its cookies are read, with no page out of sight that goes to each site it holds");
	assert.equal((await kept()).cookie, "Robin", "and they are written down meanwhile");
	await waitUntil(async () => (await kept()).database === "Robin", "at rest the databases are kept too", 10_000);
	row("a page in use is never stood still for its sign-ins: the cookies are kept meanwhile, the rest once the hand rests");

	// ── A site that keeps much ──
	(browser as any).kept.databasesAfter = Date.now() + 60_000;
	reads.length = 0;
	await signInAs(page, "Alex");
	await browser.personInput({ type: "move", x: 70, y: 300 });
	await waitUntil(async () => (await kept()).cookie === "Alex", "the cookie is kept", 15_000);
	assert.deepEqual([reads.includes(true), (await kept()).database], [false, "Robin"], "what was read last stays kept until the next look");
	await browser.close();
	assert.deepEqual(await kept(), { cookie: "Alex", database: "Alex" }, "closing keeps all of it");
	const next = roomBrowser(agentId);
	await next.open(site.origin);
	const looked: boolean[] = [];
	const itsContext = pageOf(next).context(), itsState = itsContext.storageState.bind(itsContext);
	itsContext.storageState = (options: { indexedDB?: boolean } = {}) => { looked.push(options.indexedDB === true); return itsState(options); };
	await next.personInput({ type: "wheel", x: 70, y: 300, dx: 0, dy: 20 });
	await pause(8_000);
	assert.deepEqual([...new Set(looked)], [false], "a page only opened and scrolled isn't stood still for them at all");
	assert.equal((await kept()).database, "Alex", "a start that hasn't looked yet writes down what it was given");
	const there = await pageOf(next).evaluate(() => new Promise((done) => {
		const opening = (globalThis as any).indexedDB.open("accounts", 1);
		opening.onsuccess = () => { opening.result.transaction("held").objectStore("held").get("account").onsuccess = (event: any) => done(event.target.result); };
	}));
	assert.equal(there, "Alex", "the site finds its sign-in again");
	row("a site that keeps much is read less often, and nothing it kept is lost over a close and a new start");

	await next.signOutEverywhere();
	assert.deepEqual([(await readSignIns(agentId)) ?? null], [null]);
	const fresh = roomBrowser(agentId);
	await fresh.open(site.origin);
	await fresh.close();
	assert.deepEqual(await kept(), { cookie: "", database: "" }, "Clear all site data forgets the databases too");
	row("Clear all site data leaves nothing of them behind");
} finally {
	await closeRoomBrowsers();
	await site.close();
}
console.log("room browser hand smoke passed");
