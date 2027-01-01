// A PDF with a password, as a person has it: added in the message box it says so and one press opens it, a wrong password
// keeps the field, the right one shows the pages, and the message names them. One in the room's folder the
// same way. The password stands in no file, no line of the server's log, no message to the AI and nothing the page keeps.
// Run: npm run smokes -- locked-pdf-ui

import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { LOCKED, LOCKED_WRONG } from "../../web-ui/src/components/file-previews/file-view-words.js";
import { lockedPdf } from "./locked-pdf-file.js";
import { assert, baseUrl, openRoom, requestJson, requests, serverSaid, startRoomStateServer, stopRoomStateServer, tempHome, waitUntil } from "./room-state-setup.js";
import { closeBrowser } from "./smoke-close-context.js";
import { openAppHome, openRoomPanel } from "./smoke-open-app.js";

const PASSWORD = "kelp-under-the-9-moons";
const folder = path.join(tempHome, "Projects", "Harbour");
fs.mkdirSync(folder, { recursive: true });
fs.writeFileSync(path.join(folder, "survey.pdf"), lockedPdf([["The pier needs new decking."]], PASSWORD));

await startRoomStateServer();
const browser = await chromium.launch();
let failure: unknown;
try {
	const { roomId } = await openRoom("Flat hunt", async (id) => {
		const saved = await requestJson(`/api/persistent-agents/${id}/workspace-default`, { method: "PUT", body: JSON.stringify({ root: folder, workspaceAccessMode: "localFiles" }) });
		assert(saved.status === 200, `the folder becomes the room's: ${saved.status}`);
	});
	const context = await browser.newContext({ viewport: { width: 1360, height: 850 } });
	const page = await context.newPage();
	await openAppHome(page, baseUrl);
	await page.locator("aside, nav").getByText("Flat hunt").first().click();
	const box = page.getByRole("main").locator("textarea").first();
	await box.waitFor();

	await page.locator('input[type="file"]').first().setInputFiles({ name: "lease.pdf", mimeType: "application/pdf", buffer: lockedPdf([["The lease ends in October."], ["The deposit."]], PASSWORD) });
	const chip = page.locator(".composer-staged-card");
	await chip.getByRole("button", { name: "Has a password. Type it" }).click();
	const viewer = page.locator("aside.artifact-viewer:not(.is-closing)");
	const field = viewer.getByLabel("Password");
	await field.waitFor();
	assert(await viewer.getByRole("heading", { name: LOCKED }).isVisible() && await field.evaluate((input: HTMLInputElement) => input.type === "password" && document.activeElement === input), "the field stands ready, its letters hidden");
	console.log("ok the file in the message box leads to its password field");

	await field.fill("kelp");
	await field.press("Enter");
	await viewer.getByRole("alert").getByText(LOCKED_WRONG).waitFor();
	assert(await field.inputValue() === "" && await viewer.locator(".pdfViewer .page").count() === 0, "a wrong password shows no page and empties the field");
	assert((await requestJson(`/api/persistent-agents/${roomId}/files`)).body.files[0].unreadable === "locked", "the room can't read it yet");
	for (const password of ["kelp", undefined, 5]) {
		const refused = await requestJson(`/api/persistent-agents/${roomId}/files/lease.pdf/unlock`, { method: "POST", body: JSON.stringify({ password }) });
		assert(refused.status === 400 && refused.body.code === "wrong_password", `the server refuses it too: ${refused.status}`);
	}
	console.log("ok a wrong password keeps the field");

	await field.fill(PASSWORD);
	await viewer.getByRole("button", { name: "Open", exact: true }).click();
	await viewer.locator('.pdfViewer .page[data-page-number="1"] canvas').waitFor();
	assert(await field.count() === 0, "the field goes");
	await chip.getByText("2 pages").waitFor();
	console.log("ok the right password shows the pages, and the room has them");

	const read = await requestJson(`/api/persistent-agents/${roomId}/files`);
	assert(read.body.files[0].pages === 2 && !read.body.files[0].unreadable, "the list has its pages");
	await box.fill("When does the lease end?");
	await box.press("Enter");
	await page.waitForFunction(() => document.querySelectorAll(".composer-staged-card").length === 0);
	await waitUntil(() => JSON.stringify(requests).includes("When does the lease end?"), "the message reaches the AI");
	const sent = requests.flatMap((request) => request.messages.map((message) => message.text)).join("\n");
	assert(sent.includes("lease.pdf · 2 pages"), "the message names the file by its pages");

	await viewer.getByRole("button", { name: /^Close/ }).click();
	await viewer.waitFor({ state: "detached" });
	await openRoomPanel(page, "Files");
	const row = page.locator(".attachments-panel .ff-row").filter({ hasText: "survey.pdf" });
	await row.click();
	await field.fill(PASSWORD);
	await field.press("Enter");
	await viewer.locator('.pdfViewer .page[data-page-number="1"] canvas').waitFor();
	const opened = path.join(tempHome, ".exxperts", "app", "personalized-agents", roomId, "runtime", "reading-cache", "unlocked");
	await waitUntil(() => fs.readdirSync(opened).length === 2, "the folder's file opens for the room too");
	console.log("ok one in the room's folder the same way");

	assert(!sent.includes(PASSWORD) && !JSON.stringify(requests).includes(PASSWORD), "no message to the AI holds the password");
	assert(!serverSaid().includes(PASSWORD), "no line of the server's log does");
	const kept = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.documentElement.outerHTML, location.href]));
	assert(!kept.includes(PASSWORD), "nothing the page keeps does");
	for (const entry of fs.readdirSync(tempHome, { recursive: true, withFileTypes: true })) {
		const file = path.join(entry.parentPath, entry.name);
		if (entry.isFile()) assert(!fs.readFileSync(file).includes(PASSWORD), `${path.relative(tempHome, file)} doesn't`);
	}
	console.log("ok the password is kept nowhere");
	console.log("locked-pdf-ui smoke passed");
} catch (error) {
	failure = error;
	throw error;
} finally {
	await closeBrowser(browser);
	await stopRoomStateServer(failure);
}
