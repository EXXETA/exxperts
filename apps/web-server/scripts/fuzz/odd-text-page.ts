// Awkward text files changed in the real page against a real server, as a person does it: opened from Files, Edit, a press
// somewhere in the words, one letter, Done; then the file on the disk may have that one letter more and nothing else.
// Then again with Undo before Done: the file has to be what it was.
//
//   EXXPERTS_OWN_FOLDERS=off EXXPERTS_LINUX_BOX=off npx tsx scripts/fuzz/odd-text-page.ts [seed] [only names with this] [folder for pictures]
//
// What counts as a find: any other byte that moved, a page error, an editor that doesn't open and says nothing.
import fs from "node:fs";
import path from "node:path";
import { chromium, type Page } from "playwright";
import { baseUrl, openRoom, requestJson, startRoomStateServer, stopRoomStateServer, tempHome } from "../room-state-setup.js";
import { openAppHome, openRoomPanel, withPanelClosed } from "../smoke-open-app.js";
import { seeded } from "./fuzz-random.js";

const [seed = "1", only = "", pictures = ""] = process.argv.slice(2);
const { int } = seeded(`odd-text-page ${seed}`);
const utf16 = (text: string, big = false, mark = true) => { const bytes = Buffer.from((mark ? "\ufeff" : "") + text, "utf16le"); return big ? bytes.swap16() : bytes; };
const SAID = "Zeile eins äöü\r\nZeile zwei ß\r\n";
const FILES: Record<string, string | Buffer> = {
	"crlf.txt": "one word\r\ntwo words\r\n\r\nthree\r\n", "mixed.txt": "one word\r\ntwo words\nthree words\rfour words", "cr.txt": "one word\rtwo words\r", "bom.txt": "\ufeffone word\r\ntwo words", "seps.txt": "one word\u2028two words\u0085three\u000bfour\u000cfive\ttab  \n   blanks   \n", "bidi.txt": "abc \u202bשלום עולם\u202c def\nمرحبا 12 word\n", "marks.txt": "e\u0301clair a\u0308 👩‍👩‍👧 family word\n\u200bzero\u200d width\n", "nofinal.txt": "one word", "blanks.txt": "\n\n  one word  \n\n\n", "nbsp.txt": "one\u00a0word\u00a0\nnext  two\n",
	"nul.txt": "one\u0000word\n", "utf16le.txt": utf16(SAID), "utf16be.txt": utf16(SAID, true), "utf16nobom.txt": utf16(SAID, false, false), "win1252.txt": Buffer.from(SAID, "latin1"), "sjis.txt": Buffer.from([0x93, 0xfa, 0x96, 0x7b, 0x8c, 0xea, 0x0a, 0x61, 0x62, 0x0a]), "empty.txt": "", "empty.md": "",
	"front.md": "---\ntitle: Harbour\ntags: [a, b]\n---\n\n# Title word\n\nSome text\n", "defs.md": "Hello world\n\n[1]: https://example.org/a\n[2]: https://example.org/b\nChapter two\n-----------\n\nSee [one][1] and [two][2].\n", "crlf.md": "# Title\r\n\r\n* one item\r\n* two items\r\n\r\n| a | b |\r\n|--|--|\r\n| cell one | `a\\|b` |\r\n", "math.md": "-\t$$\n\tA = three\n\t$$\n-\tnext item\n", "notes.md": "Text[^1] word\n\n[^1]: The note\n    goes on\n\n<div align=\"center\">\n  <b>raw</b>\n</div>\n\n~~~js\nlet a = 1;\t// tab\n~~~\n", "hard.md": "line one  \nline two\\\nline three\nwrapped here\n\n1) one\n1) two\n   - deep\n\n     more words\n", "bidi.md": "# שלום\n\nabc \u202bשלום\u202c def 👩‍👩‍👧 word\n",
	"long.txt": `${"word ".repeat(10_000)}\nend\n`,
};
await startRoomStateServer();
const folder = path.join(tempHome, "Odd");
fs.mkdirSync(folder);
for (const [name, bytes] of Object.entries(FILES)) fs.writeFileSync(path.join(folder, name), bytes);
await openRoom("Odd texts", async (id) => { await requestJson(`/api/persistent-agents/${id}/workspace-default`, { method: "PUT", body: JSON.stringify({ root: folder, workspaceAccessMode: "localFiles" }) }); });
const browser = withPanelClosed(await chromium.launch(process.env.ODD_CHROMIUM ? { executablePath: process.env.ODD_CHROMIUM } : {})), context = await browser.newContext({ viewport: { width: 1440, height: 900 } }), page = await context.newPage();
page.setDefaultTimeout(8_000);
const wrong: string[] = [];
page.on("pageerror", (error) => wrong.push(error.message));
const viewer = page.locator(".artifact-viewer");
const open = async (name: string) => {
	if (await viewer.count()) await viewer.getByRole("button", { name: "Back to Files", exact: true }).click(); else await openRoomPanel(page, "Files");
	await page.locator(".attachments-browser").getByText(name, { exact: true }).click();
	await viewer.getByText(name, { exact: true }).waitFor();
	await page.waitForTimeout(400);
};
const words = (name: string) => fs.readFileSync(path.join(folder, name));
const show = (bytes: Buffer) => JSON.stringify(bytes.toString("utf-8")).slice(0, 400);
async function change(into: Page): Promise<string> {
	const point = await into.evaluate((share) => {
		const root = document.querySelector(".file-edit")!, walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT), all: [Text, number][] = [];
		for (let node = walk.nextNode() as Text | null; node; node = walk.nextNode() as Text | null) if (node.parentElement!.isContentEditable && !node.parentElement!.closest("[contenteditable=false]")) for (let n = 0; n < Math.min(node.length, 200); n += 1) if (/\w/.test(node.data[n]!)) all.push([node, n]);
		if (!all.length) return null;
		const [node, n] = all[Math.floor(share * all.length)]!, range = document.createRange();
		range.setStart(node, n); range.setEnd(node, n + 1);
		node.parentElement!.scrollIntoView({ block: "center" });
		const box = range.getBoundingClientRect();
		return { x: box.left + 1, y: box.top + box.height / 2, near: node.data.slice(Math.max(0, n - 6), n + 6) };
	}, int(1000) / 1001);
	if (point) await page.mouse.click(point.x, point.y); else await page.locator(".file-edit").click();
	await page.waitForTimeout(150);
	await page.keyboard.type("Q");
	return point ? `near ${JSON.stringify(point.near)}` : "the empty page";
}
try {
	await openAppHome(page, baseUrl);
	await page.locator(".persistent-agent-card").filter({ hasText: "Odd texts" }).getByRole("link").click();
	await page.locator(".composer-box textarea").first().waitFor({ timeout: 15_000 });
	for (const name of Object.keys(FILES).filter((each) => each.includes(only))) {
		for (const way of ["type", "undo", "type"]) try {
			const before = words(name);
			await open(name);
			if (pictures && way === "type") await page.screenshot({ path: path.join(pictures, `${name}.png`) });
			const button = viewer.getByRole("button", { name: "Edit", exact: true });
			if (!(await button.count())) { console.log(`${name}: no Edit; shows ${JSON.stringify((await viewer.innerText()).slice(0, 300))}`); break; }
			await button.click();
			await page.locator(".file-edit, .asset-viewer-footer-note[role=alert]").first().waitFor();
			await page.waitForTimeout(200);
			const said = viewer.locator(".asset-viewer-footer-note[role=alert]");
			if (await said.count()) { console.log(`${name}: ${await said.innerText()}`); break; }
			const where = await change(page);
			if (way === "undo") { await page.waitForTimeout(900); if (words(name).equals(before)) console.log(`${name}: not saved after 0.9 s, ${where}`); await page.keyboard.press("Control+z"); await page.waitForTimeout(200); }
			await viewer.getByRole("button", { name: "Done", exact: true }).click();
			await page.locator(".file-edit").first().waitFor({ state: "detached" });
			const after = words(name), text = after.toString("latin1");
			const good = way === "undo" ? after.equals(before) : text.split("Q").length === before.toString("latin1").split("Q").length + 1 && [...text.matchAll(/Q/g)].some(({ index }) => text.slice(0, index) + text.slice(index + 1) === before.toString("latin1"));
			console.log(`${good ? "  ok  " : "FIND  "}${name} ${way}, ${where}${good ? "" : `\n      before ${show(before)}\n      after  ${show(after)}`}`);
		} catch (error) {
			console.log(`FIND  ${name} ${way}: ${(error as Error).message.split("\n").slice(0, 4).join(" ")}`);
			await page.screenshot({ path: path.join(pictures || tempHome, `${name}-failed.png`) });
			await page.reload();
			await page.locator(".composer-box textarea").first().waitFor({ timeout: 15_000 });
		}
		for (const each of wrong.splice(0)) console.log(`FIND  ${name}: page error ${each}`);
	}
} finally {
	await browser.close();
	await stopRoomStateServer();
}
process.exit(0);
