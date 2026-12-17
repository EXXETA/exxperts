// Formatted text pasted into a room's message box lands as the markdown it
// carries: a heading, bold words and a link keep their marks, a list keeps
// its lines, the caret stands where the paste ended, and what is sent is what
// was pasted. Words without a formatted element paste exactly as before, a
// selection is replaced by the paste, and a script in the clipboard's HTML
// gives nothing. Offline.
import fs from "node:fs";
import { chromium, type Page } from "playwright";
import { assert, baseUrl, requestJson, startRoomStateServer, stopRoomStateServer, waitUntil } from "./room-state-setup.js";
import { openAppHome } from "./smoke-open-app.js";
import { closeBrowser } from "./smoke-close-context.js";

{
	const executable = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!executable || !fs.existsSync(executable)) {
		console.log("composer-rich-paste-ui-smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

async function createRoom(displayName: string): Promise<string> {
	const created = await requestJson("/api/persistent-agents", { method: "POST", body: JSON.stringify({ displayName, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }) });
	assert(created.status === 201, `${displayName} is created, got ${created.status}`);
	return String(created.body?.agent?.id ?? "");
}

/** The paste the person's browser would send: its words and its HTML onto the composer's box. Whether the box kept the browser's own plain text paste is what the page can say: a dispatched paste inserts nothing by itself, so "not prevented" is the plain text going on as before. */
async function pasteInto(page: Page, plain: string, html: string): Promise<boolean> {
	return page.evaluate(
		([plain, html]) => {
			const box = document.querySelector("textarea")!;
			box.focus();
			const data = new DataTransfer();
			data.setData("text/plain", plain);
			if (html !== "") data.setData("text/html", html);
			const event = new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true });
			box.dispatchEvent(event);
			return event.defaultPrevented;
		},
		[plain, html],
	);
}

const FORMATTED_HTML = "<h2>Plan</h2><p><b>two</b> <a href=\"https://example.com/x\">links</a></p><ul><li>a</li><li>b</li></ul>";
const FORMATTED_WORDS = "Plan two links a b";
const FORMATTED_MARKDOWN = "## Plan\n\n**two** [links](https://example.com/x)\n\n- a\n- b";

let failure: unknown;
let browser: Awaited<ReturnType<typeof chromium.launch>> | null = null;
try {
	await startRoomStateServer();
	const room = "Paste Desk";
	await createRoom(room);

	browser = await chromium.launch();
	const context = await browser.newContext({ reducedMotion: "reduce", viewport: { width: 1280, height: 900 } });
	const page = await context.newPage();
	await openAppHome(page, baseUrl);
	await page.locator(".persistent-agent-card").filter({ hasText: room }).getByRole("link").click();
	const box = page.locator("textarea").first();
	await box.waitFor({ timeout: 15_000 });
	await box.click();

	// U1 A formatted paste becomes its markdown, and the caret stands where it ended.
	await pasteInto(page, FORMATTED_WORDS, FORMATTED_HTML);
	assert((await box.inputValue()) === FORMATTED_MARKDOWN, `U1 the formatted paste is its markdown, got ${JSON.stringify(await box.inputValue())}`);
	await waitUntil(async () => (await box.evaluate((el) => (el as HTMLTextAreaElement).selectionStart)) === FORMATTED_MARKDOWN.length, "U1 the caret stands where the paste ended");
	console.log("  ok  U1 a heading, bold words, a link and a list paste as their markdown, the caret at the end");

	// U2 Words without a formatted element paste exactly as before: the box keeps the browser's own plain text paste.
	await box.fill("");
	assert((await pasteInto(page, "Just words", "<div><span>Just words</span></div>")) === false, "U2 the unformatted paste is not taken over");
	assert((await box.inputValue()) === "", `U2 the box holds nothing the paste put there, got ${JSON.stringify(await box.inputValue())}`);
	console.log("  ok  U2 words without a formatted element paste as plain text, as before");

	// U3 A selection is replaced by the paste.
	await box.fill("");
	await box.fill("ab");
	await box.evaluate((el) => (el as HTMLTextAreaElement).setSelectionRange(1, 2));
	await pasteInto(page, "XY", "<b>XY</b>");
	assert((await box.inputValue()) === "a**XY**", `U3 the selection is replaced by the paste's markdown, got ${JSON.stringify(await box.inputValue())}`);
	console.log("  ok  U3 a selection is replaced by the paste, the rest of the words kept");

	// U4 A script in the clipboard's HTML gives nothing.
	await box.fill("");
	await pasteInto(page, "keepalert(1)", "<b>keep</b><script>alert(1)</script>");
	const kept = await box.inputValue();
	assert(kept === "**keep**" && !kept.includes("alert"), `U4 the script gives nothing, the bold stays, got ${JSON.stringify(kept)}`);
	console.log("  ok  U4 a script in the pasted HTML gives nothing, the formatted words stay");

	// U5 What was pasted is what is sent.
	await box.fill("");
	await pasteInto(page, FORMATTED_WORDS, FORMATTED_HTML);
	await page.locator('button[title="Send"]:enabled').first().waitFor({ timeout: 15_000 });
	await box.press("Enter");
	await waitUntil(async () => (await page.locator(".bubble-row.user").filter({ hasText: "Plan" }).count()) > 0, "the pasted message is sent");
	console.log("  ok  U5 the pasted markdown sends as the message it became");

	// U6 A clipboard full of nested elements cannot crash the box: the paste falls back to plain text.
	await box.fill("");
	const pageErrors: string[] = [];
	const onPageError = (error: Error) => {
		pageErrors.push(String(error));
	};
	page.on("pageerror", onPageError);
	try {
		const deep = "<div>".repeat(60_000) + "deep" + "</div>".repeat(60_000);
		await pasteInto(page, "deep", deep);
	} finally {
		page.off("pageerror", onPageError);
	}
	assert(pageErrors.length === 0, `U6 no uncaught error from a pathological paste, got ${pageErrors[0]}`);
	assert((await box.inputValue()) === "", `U6 the box holds nothing the crashed conversion left behind, got ${JSON.stringify(await box.inputValue())}`);
	console.log("  ok  U6 sixty thousand nested elements fall back to the plain text paste without an uncaught error");

	console.log("composer-rich-paste-ui-smoke: OK");
} catch (error) {
	failure = error;
} finally {
	if (browser) await closeBrowser(browser);
	await stopRoomStateServer(failure);
}
if (failure) throw failure;
