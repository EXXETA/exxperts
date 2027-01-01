// An answer's places in files, in the running app: a press opens the file beside the chat at the page, heading, row or
// cell, with the words marked; a file changed since says so, and one deleted since has no way to it. Made-up files, a
// scripted AI that says nothing of places.
import fs from "node:fs";
import path from "node:path";
import { chromium, type Page } from "playwright";
import { LEASE_PAGES, pdfFile } from "./file-place-fixtures.js";
import { deckFile, sheetCell, slideText, wordFile, wordParagraph, workbookFile } from "./office-fixtures.js";
import { agentsRoot, assert, baseUrl, openRoom, requestJson, scripted, startRoomStateServer, stopRoomStateServer, tempHome } from "./room-state-setup.js";
import { closeBrowser } from "./smoke-close-context.js";
import { openAppHome, withPanelClosed } from "./smoke-open-app.js";
import { waitEvery } from "./smoke-wait.js";

const waitUntil = waitEvery(50);
const ROOM = "New flat";
const pictures = process.env.PLACES_PICTURES;
let failure: unknown;

const cells = (row: number, values: Array<string | number>) => values.map((value, at) => sheetCell(`${"ABCDEF"[at]}${row}`, typeof value === "number" ? { number: value } : { text: value })).join("");
const heading = (text: string) => `<w:p><w:pPr><w:pStyle w:val="berschrift1"/></w:pPr><w:r><w:t>${text}</w:t></w:r></w:p>`;
const filler = (what: string, lines: number) => Array.from({ length: lines }, (_line, at) => wordParagraph(`${what} ${at + 1} says nothing that anybody has ever asked about in this made-up paper.`)).join("");
const FILES: Record<string, Buffer> = {
	"lease.pdf": pdfFile(LEASE_PAGES),
	"rules.docx": await wordFile([wordParagraph("House rules of an invented house"), heading("Quiet hours"), filler("Paragraph", 60), heading("Laundry"), wordParagraph("The laundry room is yours every second Tuesday."), filler("Remark", 40)].join(""), [{ id: "rS", type: "styles", target: "styles.xml" }], {
		"styles.xml": Buffer.from('<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:type="paragraph" w:styleId="berschrift1"><w:name w:val="heading 1"/></w:style></w:styles>'),
	}),
	"plan.pptx": await deckFile([["The move", "We start in spring"], ["Boxes", "Forty boxes are enough"], ["Money", "The van costs 480 francs"], ["People", "Seven people help"]].map(([title, body]) => ({ shapes: slideText(2, title!, [500_000, 500_000, 8_000_000, 900_000]) + slideText(3, body!, [500_000, 2_000_000, 8_000_000, 900_000]) }))),
	"costs.xlsx": await workbookFile([
		{ name: "Overview", rows: [cells(1, ["Item", "Month"]), cells(2, ["All", 2235])] },
		{ name: "Flat", rows: [cells(1, ["Item", "Month", "Year"]), ...Array.from({ length: 90 }, (_row, at) => cells(at + 2, [`Item ${at + 1}`, 10 + at, 120])), cells(92, ["Rent", 2150, 25800])] },
	]),
	"neighbours.csv": Buffer.from(`Name,Floor,Bell\n\n${Array.from({ length: 900 }, (_row, at) => `Person ${at + 1},${at % 9},${at + 100}`).join("\n")}\nRobin Sample,4,17B\n`),
	"offers.md": Buffer.from("# Offers\n\n## Old: prices and how long they stay\n\nThe price stays the same for two whole years.\n\n## Old: ways to leave the contract early\n\nEither side may leave with one month's notice.\n\n## New: Prices and how they rise each year\n\nThe price rises with the index every January.\n\n## New: ways to leave the contract later\n\nEither side may leave after the third year only.\n"),
	"notes.md": Buffer.from(`# The flat\n\n${"Nothing to see in this line.\n\n".repeat(60)}## Keys\n\nThe **second key** hangs behind the door.\n\n${"Nor in this one.\n\n".repeat(60)}`),
};

/** The words marked in the open file, in the order they were given. */
const marked = (page: Page) => page.evaluate(() => [...(CSS.highlights.get("file-place") ?? [])].map((range) => range.toString().replace(/\s+/g, " ").trim()));
/** Whether the first marked words can be seen in the panel. */
const inView = (page: Page) => page.evaluate(() => {
	const [range] = CSS.highlights.get("file-place") ?? [];
	const at = (range as Range | undefined)?.getBoundingClientRect(), panel = document.querySelector(".artifact-viewer")!.getBoundingClientRect();
	return !!at && at.height > 0 && at.top >= panel.top && at.bottom <= panel.bottom && at.left >= panel.left;
});

try {
	const executable = chromium.executablePath();
	if (!executable || !fs.existsSync(executable)) {
		console.log("answer places ui smoke: skipped (Chromium not installed)");
		process.exit(0);
	}
	await startRoomStateServer();
	const { roomId } = await openRoom(ROOM);
	const put = async (name: string) => {
		const added = await requestJson(`/api/persistent-agents/${roomId}/files`, { method: "POST", body: JSON.stringify({ filename: name, contentBase64: FILES[name]!.toString("base64") }) });
		assert(added.status === 200, `${name} is added, got ${added.status}`);
	};
	for (const name of Object.keys(FILES)) await put(name);
	const browser = withPanelClosed(await chromium.launch());
	try {
		const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: pictures ? 2 : 1 })).newPage();
		const problems: string[] = [];
		page.on("pageerror", (error) => problems.push(error.message));
		await openAppHome(page, baseUrl);
		await page.locator(".persistent-agent-card").filter({ hasText: ROOM }).getByRole("link").click();
		await page.locator(".composer-box textarea").first().waitFor({ timeout: 15_000 });
		const main = page.getByRole("main"), panel = page.locator(".artifact-viewer");
		const ask = async (words: string, file: string, says: string, shows: string) => {
			scripted.set(words, { call: ["read_file", { name: file }], says });
			await page.locator(".composer-box textarea").first().fill(words);
			await page.locator("button.send-btn:not([disabled])").click({ timeout: 15_000 });
			const place = main.locator(".answer-place").filter({ hasText: shows }).last();
			await place.waitFor({ timeout: 30_000 }).catch(async () => { throw new Error(`the answer to "${words}" shows ${shows}, got ${await main.locator(".assistant-markdown").last().innerText()}`); });
			return place;
		};
		const shot = async (name: string) => { if (pictures) await page.screenshot({ path: path.join(pictures, `${name}.png`) }); };

		const seen: string[] = [];
		await page.exposeFunction("sawAnswer", (text: string) => { seen.push(text); });
		await page.evaluate(() => new MutationObserver(() => { const all = document.querySelectorAll(".assistant-markdown"); (window as any).sawAnswer((all[all.length - 1] as HTMLElement | undefined)?.innerText ?? ""); }).observe(document.body, { childList: true, subtree: true, characterData: true }));
		const notice = await ask("How much notice do I have to give?", "lease.pdf", "You can end the lease with **three months' notice**, to the end of March or the end of September. It has to be in writing and has to arrive before the period begins.\n\nThe deposit is three net monthly rents. A dog needs the landlord's consent.\n\nNothing is said about a cellar.", "page 7");
		assert(!seen.some((text) => /#from/.test(text)), "no address is ever seen while the answer comes");
		const answer = main.locator(".assistant-markdown").filter({ has: page.locator(".answer-place") }).last();
		assert(JSON.stringify(await answer.locator(".answer-place").allInnerTexts()) === JSON.stringify(["page 7", "page 4", "page 9"]), `each place once, and none for words that aren't there, got ${JSON.stringify(await answer.locator(".answer-place").allInnerTexts())}`);
		await shot("1-answer");
		await notice.click();
		await waitUntil(async () => (await marked(page)).length > 0 && await inView(page), "page 7 is on screen with its words marked", 20_000);
		assert((await marked(page))[0]!.replace(/\s/g, "") === "Eitherpartymayendtheleasewiththreemonths'noticetotheendofMarchortheendofSeptember", `the words themselves are marked, got ${JSON.stringify(await marked(page))}`);
		assert(await panel.locator(".page[data-page-number='7']").count() === 1, "on page 7");
		await shot("2-pdf");
		await answer.locator(".answer-place").nth(1).click();
		await waitUntil(async () => /deposit/.test((await marked(page)).join(" ")) && await inView(page), "another place in the open file is gone to", 20_000);
		await answer.locator(".answer-place").nth(1).click();
		assert(await panel.count() === 1, "the same place pressed again leaves the file open");
		console.log("  ok  a PDF opens at its page with the words marked");

		const opens = async (place: ReturnType<Page["locator"]>, wanted: RegExp, what: string, picture: string) => {
			await place.click();
			await waitUntil(async () => wanted.test((await marked(page)).join(" ")) && await inView(page), `${what} is on screen with its words marked`, 20_000).catch(async (error: Error) => { await shot(`${picture}-failed`); throw new Error(`${error.message}, got ${JSON.stringify(await marked(page))}`); });
			await shot(picture);
		};
		await opens(await ask("When can I do my laundry?", "rules.docx", "The laundry room is yours every second Tuesday.", "Laundry"), /yours ?every ?second ?Tuesday/, "the Word file's page", "3-word");
		console.log("  ok  a Word file opens at the page its layout gives the words");
		await opens(await ask("Which bell is Robin's?", "neighbours.csv", "Bell 17B.", "row 903"), /17B/, "a table's row far down", "4-csv");
		await opens(await ask("Where is the other key?", "notes.md", "The second key hangs behind the door.", "Keys"), /second key hangs behind the door/, "a note's passage", "5-markdown");
		console.log("  ok  a table opens at its row and a note at its passage");
		// The places come into a table's cells once the answer stands: they wrap, and its last column stays inside the frame.
		await ask("Compare the two offers.", "offers.md", "| Point | The old offer | The new offer | What that means for you |\n|---|---|---|---|\n| Price | The price stays the same for two whole years. | The price rises with the index every January. | You pay more from the second year on |\n| Notice | Either side may leave with one month's notice. | Either side may leave after the third year only. | You are bound for much longer |", "Prices and how they rise");
		const frame = main.locator(".assistant-markdown").last().locator("table").locator("..");
		await frame.locator("td .answer-place").first().waitFor({ timeout: 20_000 });
		const table = await frame.evaluate((each) => { const cells = [...each.querySelectorAll("tr:first-child > *")], last = cells[cells.length - 1]!; return { places: each.querySelectorAll("td .answer-place").length, tight: each.closest("[data-tight]") !== null, over: Math.round(last.getBoundingClientRect().right - each.getBoundingClientRect().right), scrolls: each.scrollWidth - each.clientWidth }; });
		await shot("5-table");
		assert(table.places > 0 && table.tight, `a table drawn close holds places in its cells, got ${JSON.stringify(table)}`);
		assert(table.over <= 1 && table.scrolls <= 1, `its last column stays in the frame, got ${JSON.stringify(table)}`);
		const clear = await page.evaluate(() => { const turn = [...document.querySelectorAll(".transcript-turn")].pop()!; return Math.round(turn.querySelector(".bubble.answer")!.getBoundingClientRect().top - Math.max(...[...turn.querySelectorAll(".bubble-row.user .message-actions svg")].map((each) => each.getBoundingClientRect().bottom))); });
		assert(clear >= 1, `the marks under the question are whole above a wide answer, got ${clear}`);
		console.log("  ok  a table with places in its cells keeps its last column in sight");
		// Written in and left at its top, it stays there: the place was where it opened, not where it has to be.
		await panel.getByRole("button", { name: "Edit", exact: true }).click();
		await panel.locator(".ProseMirror").waitFor({ timeout: 20_000 });
		const top = () => panel.locator(".file-markdown-page").evaluate((each) => Math.round(each.scrollTop));
		await panel.locator(".file-markdown-page").evaluate((each) => { each.scrollTop = 0; });
		await panel.getByRole("button", { name: "Done", exact: true }).click();
		await panel.locator(".ProseMirror").waitFor({ state: "detached", timeout: 20_000 });
		await page.waitForTimeout(400);
		assert(await top() === 0, `a file that was written in stays where the person left it, got ${await top()} from the top`);
		console.log("  ok  a file written in stays where it was left");
		await (await ask("What is the rent?", "costs.xlsx", "CHF 2,150 a month.", "Flat B92")).click();
		await panel.locator("#office-cell-91-1").waitFor({ state: "attached", timeout: 20_000 });
		assert(await panel.locator("[aria-activedescendant='office-cell-91-1']").count() === 1 && await panel.getByRole("tab", { name: "Flat" }).getAttribute("aria-selected") === "true", "the workbook opens on the sheet with the cell chosen");
		await page.waitForTimeout(pictures ? 1500 : 0);
		await shot("6-excel");
		await (await ask("What does the van cost?", "plan.pptx", "480 francs.", "slide 3")).click();
		await panel.getByText("Slide 3 of 4").waitFor({ timeout: 20_000 });
		const box = panel.locator(".file-place-box");
		await box.waitFor({ timeout: 20_000 });
		const [slide, boxAt] = [await panel.getByRole("group", { name: "Slide 3" }).boundingBox(), await box.boundingBox()];
		assert(slide && boxAt && slide.y >= 0 && slide.y < 400 && boxAt.width > 40 && boxAt.x >= slide.x && boxAt.y >= slide.y && boxAt.y + boxAt.height <= slide.y + slide.height, `the slide stands at the top with its words marked, got ${JSON.stringify({ slide, boxAt })}`);
		await page.waitForTimeout(pictures ? 1500 : 0);
		await shot("7-slide");
		console.log("  ok  a workbook opens at its cell and a deck at its slide");

		// The list of rooms shows the answer's words alone.
		await page.locator(".rooms-sidebar-line[data-words='480 francs.']").first().waitFor({ state: "attached", timeout: 10_000 });
		if (pictures) {
			await page.emulateMedia({ colorScheme: "dark" });
			await main.locator(".answer-place").filter({ hasText: "page 7" }).first().click();
			await waitUntil(async () => (await marked(page)).length > 0 && await inView(page), "page 7 again", 20_000);
			await main.locator(".answer-place").filter({ hasText: "page 7" }).first().scrollIntoViewIfNeeded();
			await shot("9-dark");
			await page.emulateMedia({ colorScheme: "light" });
		}

		// The file changes: the words moved to another page, then went.
		const file = path.join(agentsRoot, roomId, "files", "lease.pdf");
		assert(fs.existsSync(file), "the room keeps the file on disk");
		fs.writeFileSync(file, pdfFile([["A new first page."], ...LEASE_PAGES]));
		const old = main.locator(".answer-place").filter({ hasText: "page 7" }).first();
		await old.click();
		await waitUntil(async () => /notice/.test((await marked(page)).join(" ")) && await panel.locator(".page[data-page-number='8'] .textLayer").count() === 1 && await inView(page), "words that moved are found on their new page", 20_000);
		fs.writeFileSync(file, pdfFile(LEASE_PAGES.map((lines) => lines.map((line) => line.replace("three months' notice", "six weeks' warning").replace("end of March or the end of September", "end of any month")))));
		await main.locator(".answer-place").filter({ hasText: "Laundry" }).first().click();
		await old.click();
		await panel.getByText("The passage is no longer in it.").waitFor({ timeout: 20_000 });
		assert((await marked(page)).length === 0, "nothing is marked in a file that no longer holds the words");
		await shot("8-changed");
		// A file that went: its place says so once it is pressed, and nothing in the chat moves before that.
		const deleted = await requestJson(`/api/persistent-agents/${roomId}/files/lease.pdf/delete`, { method: "POST" });
		assert(deleted.status === 200, `the file is deleted, got ${deleted.status}`);
		// Pressed before the room's files are known, it answers once they are.
		const listing = new RegExp(`/api/persistent-agents/${roomId}/files$`);
		await page.route(listing, async (route) => { await new Promise((resolve) => setTimeout(resolve, 1_500)); await route.continue(); });
		await page.reload();
		await main.getByRole("button", { name: /page 7/ }).first().click();
		await main.locator(".answer-place").filter({ hasText: "page 7, file is gone" }).first().waitFor({ timeout: 20_000 });
		await page.unroute(listing);
		assert(await panel.locator(".page").count() === 0, "a file that is gone opens nothing");
		await shot("10-gone");
		console.log("  ok  words that moved are found, words and files that went are said to be gone");

		// The room's own folder, read by the command that reads files there.
		const folder = path.join(tempHome, "Papers");
		fs.mkdirSync(path.join(folder, "Flat"), { recursive: true });
		fs.writeFileSync(path.join(folder, "Flat", "lease.pdf"), FILES["lease.pdf"]!);
		const { roomId: second } = await openRoom("Papers", async (id) => {
			const saved = await requestJson(`/api/persistent-agents/${id}/workspace-default`, { method: "PUT", body: JSON.stringify({ root: folder, workspaceAccessMode: "localFiles" }) });
			assert(saved.status === 200, `the room takes its folder, got ${saved.status}`);
		});
		assert(second, "the second room is there");
		const phone = await (await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: pictures ? 2 : 1, hasTouch: true, isMobile: true })).newPage();
		phone.on("pageerror", (error) => problems.push(error.message));
		await openAppHome(phone, baseUrl);
		await phone.locator(".persistent-agent-card").filter({ hasText: "Papers" }).getByRole("link").click();
		await phone.locator(".composer-box textarea").first().waitFor({ timeout: 15_000 });
		scripted.set("How big is the deposit?", { call: ["read", { path: "Flat/lease.pdf" }], says: "Three net monthly rents, on a blocked account at a bank you choose. The rent is CHF 2,150." });
		await phone.locator(".composer-box textarea").first().fill("How big is the deposit?");
		await phone.locator("button.send-btn:not([disabled])").click({ timeout: 15_000 });
		const far = phone.getByRole("main").locator("button.answer-place").filter({ hasText: "page 4" });
		await far.waitFor({ timeout: 30_000 });
		if (pictures) await phone.screenshot({ path: path.join(pictures, "11-phone.png") });
		await far.tap();
		await waitUntil(async () => /deposit/.test((await marked(phone)).join(" ")) && await inView(phone), "on a small screen the file fills it, at the place", 20_000);
		if (pictures) await phone.screenshot({ path: path.join(pictures, "12-phone-file.png") });
		console.log("  ok  a file of the room's folder opens at its place, on a small screen too");
		assert(problems.length === 0, `the page had no errors, got ${problems.join("; ")}`);
	} finally {
		await closeBrowser(browser);
	}
	console.log("answer places ui smoke: ok");
} catch (error) {
	failure = error;
	console.error(`answer places ui smoke FAILED: ${(error as Error).message}`);
} finally {
	await stopRoomStateServer(failure);
}
process.exit(failure ? 1 : 0);
