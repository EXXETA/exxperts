// The Windows app's top row at every width, in small steps from a wide window to the narrowest and back, with the list of
// rooms open and folded, in every state that puts something of its own into it: all rooms, the chat with all rooms over them,
// a room, a report, Memory, Workspace, Files, a web page beside the chat and made large, a file read, written on and
// filling the window, a question on the side, and a room in a window of its own. Windows' own three buttons lie over the
// page's top right corner, so nothing of the page may reach under them, no button may lie over another, and each name can
// still be told. In full screen, where they are gone, the row goes to the edge.
// Run: npm run smokes -- windows-row-widths-ui
// ROW_SHOTS=<folder> keeps a picture of each fault.

import { chromium, type Page } from "playwright";
import { startPracticeSites } from "./practice-sites.js";
import { baseUrl, openRoom, requestJson, startRoomStateServer, stopRoomStateServer } from "./room-state-setup.js";
import { closeBrowser } from "./smoke-close-context.js";
import { closeAskAll, openAskAll } from "./smoke-all-rooms.js";
import { openAppHome, closeRoomPanel, openRoomPanel } from "./smoke-open-app.js";
import { standInShell } from "./smoke-shell-stand-in.js";

const WINDOWS_APP = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36 ExxpertsDesktop/0.18.0";
/** What Windows' buttons take, at any scale of the screen. */
const TAKEN = 138;
const WIDEST = 1420, NARROWEST = 720, STEP = 14;
/** The least a room's own window can be (apps/desktop/src/room-windows.ts). */
const OWN_NARROWEST = 360;
const REPORT = "The two offers for the tiles, side by side";
const NAMES = ["Kitchen renovation", "Weekly report"] as const;

/** As text: it runs in the page. The faults of what stands in the top row. */
const FAULTS = `(() => {
	const root = getComputedStyle(document.documentElement), taken = parseFloat(root.getPropertyValue("--win-right")) || parseFloat(root.getPropertyValue("--own-right")) || 0, edge = innerWidth - taken, faults = [];
	for (const one of document.querySelectorAll("button, a, input, [role=tab], .topbar .title, .artifact-viewer-template")) {
		const box = one.getBoundingClientRect();
		const right = box.right, y = box.top + box.height / 2;
		if (box.width < 1 || box.height < 1 || y > 92 || y < 0 || box.left >= innerWidth || !one.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
		const tops = [box.left + 3, (box.left + right) / 2, right - 3].map((x) => document.elementFromPoint(x, y)), seen = tops.filter((top) => top && (one.contains(top) || top.contains(one))).length;
		// Wholly under a file or a list that covers the page: nobody sees it. Under another button or line of the row it is lost.
		if (seen === 0 && !tops.some((top) => top?.closest("button, a, input, [role=status], .title"))) continue;
		const name = (one.getAttribute("aria-label") || one.textContent || one.className).trim().slice(0, 30) + (one.matches("button, [role=tab]") ? " (button)" : "");
		if (seen < 3) faults.push(name + (seen ? " is partly covered" : " is covered"));
		if (box.top < 50 && right > edge + 0.5) faults.push(name + " reaches " + Math.round(right - edge) + " px under the window's buttons");
		if (one.matches(".title, .artifact-viewer-template") && box.width < 40 && one.scrollWidth > box.width) faults.push(name + " is only " + Math.round(box.width) + " px wide");
	}
	return [...new Set(faults)];
})()`;

const faults: string[] = [];
const shots = process.env.ROW_SHOTS;
/** The window pulled from wide to narrow and back. Neighbouring widths with one fault are told as one. */
async function pull(page: Page, what: string, narrowest = NARROWEST): Promise<void> {
	const widths: number[] = [];
	for (let width = WIDEST; width >= narrowest; width -= STEP) widths.push(width);
	const seen = new Map<string, number[]>();
	for (const width of [...widths, ...widths.filter((_, at) => at % 4 === 0).reverse()]) {
		await page.setViewportSize({ width, height: 800 });
		await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 30)))));
		let now = await page.evaluate(FAULTS) as string[];
		// What takes its place a moment later is no fault.
		if (now.length > 0) { await page.waitForTimeout(400); now = await page.evaluate(FAULTS) as string[]; }
		if (now.length > 0 && shots) await page.screenshot({ path: `${shots}/${what.replace(/\W+/g, "-")}-${width}.png` });
		for (const fault of now) { const kind = fault.replace(/\d+ px/, "some px"); seen.set(kind, [...(seen.get(kind) ?? []), width]); }
	}
	for (const [fault, at] of seen) faults.push(`${what}: ${fault}, at ${Math.min(...at)} to ${Math.max(...at)} (${at.length} widths)`);
	await page.setViewportSize({ width: WIDEST, height: 800 });
	await page.waitForTimeout(200);
	console.log(`  ${seen.size === 0 ? "ok" : "--"} ${what}`);
}

const shop = await startPracticeSites();
// The Workspace's browser may open a site on this computer here, which it never does otherwise.
await startRoomStateServer({ EXXETA_FETCH_URL_ALLOW_PRIVATE: "1", PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH });
const browser = await chromium.launch();
let failure: unknown;
try {
	const taken = ({ status, body }: { status: number; body: unknown }) => { if (status !== 200 && status !== 201) throw new Error(`a file, a note or a job wasn't taken: ${status} ${JSON.stringify(body)}`); };
	const roomIds: string[] = [];
	for (const name of NAMES) {
		const { roomId } = await openRoom(name);
		roomIds.push(roomId);
		const give = async (what: string, given: unknown) => taken(await requestJson(`/api/persistent-agents/${roomId}/${what}`, { method: "POST", body: JSON.stringify(given) }));
		await give("files", { filename: "what the tiler wrote.md", contentBase64: Buffer.from("# Tiles\n\nWhite, matt.\n").toString("base64") });
		// All rooms then have something to be asked about, and the room a report to read.
		await give("memory/entries", { kind: "fact", text: "The tiler comes on 9 January" });
		await give("jobs", { name: REPORT, instructions: "Compare the two offers for the tiles." });
	}
	const row = async (folded: boolean) => {
		const list = folded ? "list folded" : "list open";
		const page = await (await browser.newContext({ viewport: { width: WIDEST, height: 800 }, userAgent: WINDOWS_APP, reducedMotion: "reduce" })).newPage();
		page.setDefaultTimeout(10_000);
		await standInShell(page);
		await openAppHome(page, baseUrl);
		// The window tells the page where its buttons begin; a page in a browser has none.
		await page.addStyleTag({ content: `html.desktop-app-win:not(.window-full) { --win-right: ${TAKEN}px !important; }` });
		const setTheList = async () => {
			if (folded) await page.keyboard.press("Control+b");
			await page.waitForFunction((want) => document.documentElement.classList.contains("sidebar-collapsed") === want, folded);
		};
		await setTheList();
		await pull(page, `${list}, all rooms`);
		const asks = await openAskAll(page);
		await asks.locator("textarea").fill("What did the tiler write?");
		await asks.locator("textarea").press("Enter");
		await page.getByRole("button", { name: "Clear chat" }).waitFor();
		await pull(page, `${list}, the chat with all rooms`);
		await closeAskAll(page);
		// Each its own room: a room's browser is used from one page at a time.
		const room = (name: string) => page.locator(".rooms-sidebar [data-room]").filter({ hasText: name }).first();
		await room(NAMES[folded ? 1 : 0]).click();
		await page.locator(".composer textarea").first().waitFor();
		await pull(page, `${list}, a room`);
		await page.getByRole("button", { name: `Open the report “${REPORT}”` }).first().click();
		await page.locator(".report-pane").waitFor();
		await pull(page, `${list}, a report`);
		await page.locator(".report-pane").getByRole("button", { name: "Close the report" }).click();
		// One button opens and closes the panel: it stays where it was pressed.
		const spot = async (name: string) => { const box = await page.getByRole("button", { name, exact: true }).boundingBox(); return `${box?.x}, ${box?.y}`; };
		await closeRoomPanel(page);
		const closed = await spot("Show panel");
		await openRoomPanel(page, "Memory");
		const open = await spot("Hide panel");
		if (open !== closed) faults.push(`${list}: the panel's button stands at ${closed}, and at ${open} once it is open`);
		for (const place of ["Memory", "Browser", "Files"] as const) {
			await openRoomPanel(page, place);
			await pull(page, `${list}, ${place}`);
		}
		// A web page the person opened.
		const webPage = async (what: string) => {
			const panel = page.locator(".browser-panel");
			await panel.locator(".browser-address").fill(shop.origin);
			await panel.locator(".browser-address").press("Enter");
			await panel.locator(".browser-stage canvas").waitFor({ timeout: 60_000 });
			await panel.focus();
			await pull(page, `${list}, ${what}`);
		};
		await openRoomPanel(page, "Browser");
		await webPage("a web page");
		await page.locator(".browser-panel").getByRole("button", { name: "Make the browser larger" }).click();
		await pull(page, `${list}, a web page made large`);
		await page.locator(".browser-panel").getByRole("button", { name: "Show the chat again" }).click();
		await openRoomPanel(page, "Files");
		const viewer = page.locator("aside.artifact-viewer");
		await page.locator(".attachments-panel").getByTitle(/^Open what the tiler/).first().click();
		await viewer.waitFor();
		// At a computer with a program for it a file has that beside Edit. Elsewhere one stands in, with the longest of the names,
		// and by a mark of its own goes again: the app's own button is React's.
		await viewer.getByRole("button", { name: "Edit", exact: true }).waitFor();
		await page.evaluate(`(() => { if (document.querySelector(".asset-viewer-open")) return; const more = document.querySelector(".artifact-viewer-actions > .room-menu-holder"), open = document.createElement("button"); open.className = "rs-btn rs-btn-quiet rs-btn-sm artifact-viewer-quiet asset-viewer-open"; open.dataset.standsIn = ""; open.innerHTML = '<svg width="14" height="14"></svg><span>Open in Excel</span>'; more.before(open); })()`);
		await pull(page, `${list}, a file`);
		await page.evaluate(() => document.querySelector(".asset-viewer-open[data-stands-in]")?.remove());
		await viewer.getByRole("button", { name: "Maximize panel" }).click();
		await pull(page, `${list}, a file that fills the window`);
		await viewer.getByRole("button", { name: "Restore panel size" }).click();
		await viewer.getByRole("button", { name: "Edit", exact: true }).click();
		await viewer.locator(".file-edit-bar").waitFor();
		await pull(page, `${list}, a file written on`);
		await viewer.getByRole("button", { name: /^Close (?:file|artifact) viewer/ }).click();
		await viewer.waitFor({ state: "detached" });
		await page.keyboard.press("Control+Shift+S");
		await page.locator(".side-chat").waitFor();
		await pull(page, `${list}, a question on the side`);
		await page.locator(".side-chat .artifact-viewer-close").click();
		await page.locator(".side-chat").waitFor({ state: "detached" });

		// Full: the shell says so (apps/desktop/src/main.ts), since the page isn't told by itself.
		const ends = () => page.evaluate(() => innerWidth - Math.max(...[...document.querySelectorAll(".topbar-actions button")].map((one) => one.getBoundingClientRect().right)));
		const before = await ends();
		await page.evaluate(() => (window as unknown as { shellSays: { full: (on: boolean) => void } }).shellSays.full(true));
		await page.waitForTimeout(100);
		const full = await ends();
		if (Math.abs(before - full - TAKEN) > 1) faults.push(`${list}, full: the row ends ${full} px before the edge, ${before} with the window's buttons`);

		// In a window of its own a room has one bar, with its two buttons before the window's.
		if (!folded) {
			await page.goto(`${baseUrl}/?small&own#/room/${roomIds[1]}`);
			await page.addStyleTag({ content: `html.room-window { --own-right: ${TAKEN}px !important; }` });
			await page.getByRole("button", { name: "Back into exxperts" }).waitFor();
			await page.locator(".composer textarea").first().waitFor();
			await pull(page, "a room in its own window", OWN_NARROWEST);
		}
		await page.context().close();
	};
	await Promise.all([row(false), row(true)]);
} catch (error) {
	if (shots) for (const [at, page] of browser.contexts().flatMap((one) => one.pages()).entries()) await page.screenshot({ path: `${shots}/failed-${at}.png` });
	failure = error;
}
if (faults.length > 0) failure = new Error(`the top row on Windows:\n  ${faults.join("\n  ")}`, { cause: failure });
await closeBrowser(browser);
await shop.close();
await stopRoomStateServer(failure);
if (failure) throw failure;
console.log("windows-row-widths-ui smoke passed");
