// Files and folders with odd letters in their names, in a room's Files: the list, a folder opened, the file's own page, its
// name in the rename field, at a phone's width and beside the chat, light and dark.
//
//   EXXPERTS_OWN_FOLDERS=off EXXPERTS_LINUX_BOX=off npx tsx scripts/fuzz/odd-names.ts <folder for pictures>
//
// What counts as a find: the lines that begin with FIND. The pictures are to be looked at.
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { baseUrl, openRoom, requestJson, startRoomStateServer, stopRoomStateServer, tempHome } from "../room-state-setup.js";
import { openAppHome, openRoomPanel } from "../smoke-open-app.js";

const [pictures = ""] = process.argv.slice(2);
const NAMES = ["plain.txt", `${"very long name without a single gap ".repeat(5).trim()}.txt`, `${"x".repeat(180)}.txt`, "שלום חוזה 2027.txt", "عقد الإيجار (1).txt", "report\u202etxt.exe.txt", "u\u0308mlaut nfd.txt", "ümlaut nfc.txt", "👩‍👩‍👧 family 🏳️‍🌈.txt", "two  blanks   here.txt", " leading.txt", "quotes \"and\" 'these' <b>x<b>.txt", "100% #1 ?a=b&c.txt", "line\nbreak.txt", "zero\u200bwidth\u200b.txt", "naïve;semi,comma.txt", "back\\slash.txt", "東京の契約書と付属書類の一覧表と説明.txt", "z̸̢͝a̷l̴g̶o̵.txt", ".hidden.txt", "no ending", "dots...txt..txt"].filter((name) => name.includes(process.env.ODD_ONLY ?? ""));
await startRoomStateServer();
const folder = path.join(tempHome, "Müller & Söhne 👩‍👩‍👧 „Verträge“ with a rather long name of its own");
const inner = path.join(folder, `חוזים ${"long folder name ".repeat(6).trim()}`, "u\u0308ber\u202emoc", "deep <i>er</i>");
fs.mkdirSync(inner, { recursive: true });
for (const name of NAMES) fs.writeFileSync(path.join(folder, name), `The words of ${JSON.stringify(name)}\n`);
fs.writeFileSync(path.join(inner, "deepest.txt"), "Deep down\n");
await openRoom("Names", async (id) => { await requestJson(`/api/persistent-agents/${id}/workspace-default`, { method: "PUT", body: JSON.stringify({ root: folder, workspaceAccessMode: "localFiles" }) }); });
const browser = await chromium.launch();
let finds = 0;
const gone = new Set<string>();
const find = (what: string) => { finds += 1; console.log("FIND", what); };
const SCREENS = [["phone", { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }, "light"], ["small", { viewport: { width: 1024, height: 700 } }, "dark"]] as const;
const shown = (text: string) => text.replace(/[\u200b\u202e]/g, "").replace(/\s+/g, " ").trim().normalize("NFC");
try {
	for (const [screen, options, theme] of SCREENS) {
		const context = await browser.newContext({ ...options, colorScheme: theme }), page = await context.newPage();
		page.setDefaultTimeout(8_000);
		page.on("pageerror", (error) => find(`${screen}: page error ${error.message}`));
		await openAppHome(page, baseUrl);
		await page.locator(".persistent-agent-card").filter({ hasText: "Names" }).getByRole("link").first().click();
		await page.locator(".composer-box textarea").first().waitFor({ timeout: 20_000 });
		await openRoomPanel(page, "Files");
		await page.locator(".attachments-browser").getByText("plain.txt", { exact: true }).waitFor();
		await page.waitForTimeout(600);
		const rows = page.locator(".attachments-browser [data-opens-file]"), listed = await rows.evaluateAll((all) => all.map((each) => (each as HTMLElement).innerText));
		console.log(`${screen}: ${listed.length} rows for ${NAMES.length} files`);
		for (const name of NAMES) if (!name.startsWith(".") && !listed.some((each) => shown(each).includes(shown(name)))) console.log(`${screen}: not in the list as written: ${JSON.stringify(name)}`);
		const wide = await page.evaluate(() => { const width = document.documentElement.clientWidth; return [document.documentElement.scrollWidth, ...[...document.querySelectorAll(".attachments-browser *")].map((each) => each.getBoundingClientRect().right)].filter((right) => right > width + 1).length; });
		if (wide) find(`${screen}: ${wide} parts of the list stick out`);
		for (let part = 0; part < 4; part += 1) {
			await page.screenshot({ path: path.join(pictures, `names-${screen}-list${part}.png`) });
			await rows.nth(Math.min(listed.length - 1, (part + 1) * 7)).scrollIntoViewIfNeeded();
			await page.waitForTimeout(200);
		}
		for (let at = 0; at < listed.length; at += 1) {
			const said = listed[at]!.split("\n")[0]!;
			try {
				await rows.nth(at).click();
				const viewer = page.locator(".artifact-viewer");
				await viewer.getByText(/The words of|Deep down/).first().waitFor();
				await page.waitForTimeout(150);
				await page.screenshot({ path: path.join(pictures, `names-${screen}-open${String(at).padStart(2, "0")}.png`), clip: { x: 0, y: 0, width: options.viewport.width, height: 220 } });
				await viewer.getByRole("button", { name: /^Rename/ }).first().click();
				await page.waitForTimeout(250);
				const field = page.locator("input:focus, textarea:focus"), value = await field.count() ? await field.first().inputValue() : null;
				if (value === null) find(`${screen} ${JSON.stringify(said)}: no field to rename`);
				else if (!NAMES.includes(value) && !NAMES.some((name) => name.replace(/\.\w+$/, "") === value)) find(`${screen}: the field holds ${JSON.stringify(value)} for ${JSON.stringify(said)}`);
				await page.screenshot({ path: path.join(pictures, `names-${screen}-rename${String(at).padStart(2, "0")}.png`), clip: { x: 0, y: 0, width: options.viewport.width, height: 220 } });
				// Left as it was, by a press beside it: nothing may have changed.
				await field.first().evaluate((each) => (each as HTMLElement).blur());
				await page.waitForTimeout(400);
				for (const name of NAMES) if (!fs.existsSync(path.join(folder, name)) && !gone.has(name)) { gone.add(name); find(`${screen}: ${JSON.stringify(name)} has another name now, though nothing was typed: ${JSON.stringify(fs.readdirSync(folder).filter((each) => !NAMES.includes(each) && !each.startsWith("חוזים")))}`); }
				
				await viewer.getByRole("button", { name: "Back to Files", exact: true }).click();
				await rows.first().waitFor();
			} catch (error) {
				find(`${screen} ${JSON.stringify(said)}: ${(error as Error).message.split("\n").slice(0, 2).join(" ")}`);
				await page.screenshot({ path: path.join(pictures, `names-${screen}-failed${at}.png`) });
				await page.reload();
				await page.locator(".composer-box textarea, .room-places").first().waitFor({ timeout: 20_000 });
				await openRoomPanel(page, "Files");
				await rows.first().waitFor();
			}
		}
		const after = fs.readdirSync(folder).filter((name) => NAMES.includes(name)).length;
		if (after + gone.size !== NAMES.length) find(`${screen}: ${after} of ${NAMES.length} names are still as they were`);
		try {
			for (const part of ["long folder name", "ber", "deep"]) { await page.locator(".attachments-browser").getByText(new RegExp(part)).filter({ visible: true }).last().click(); await page.waitForTimeout(500); }
			await page.screenshot({ path: path.join(pictures, `names-${screen}-deep.png`) });
			await page.locator(".attachments-browser").getByText("deepest.txt").first().click();
			await page.waitForTimeout(500);
			await page.screenshot({ path: path.join(pictures, `names-${screen}-deepest.png`) });
		} catch (error) { find(`${screen}: the folders: ${(error as Error).message.split("\n")[0]}`); await page.screenshot({ path: path.join(pictures, `names-${screen}-folders-failed.png`) }); }
		await context.close();
	}
} finally {
	await browser.close();
	await stopRoomStateServer();
}
console.log(`${finds} finds`);
process.exit(0);
