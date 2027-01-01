// Odd pictures, mails and other files as a person meets them: each opened from Files, and with "send" sent with a message.
// Told for each: how long it took, the pictures drawn with their size, and the words shown; a picture of the page is kept.
//
//   npx tsx scripts/fuzz/odd-pictures.ts <folder with files> <folder for pictures of the page> [send] [only names with this]
//
// What counts as a find: neither shown nor refused with a plain sentence, a page error, a request to another computer.
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { baseUrl, openRoom, requestJson, startRoomStateServer, stopRoomStateServer, tempHome } from "../room-state-setup.js";
import { openAppHome, openRoomPanel, withPanelClosed } from "../smoke-open-app.js";

const [from, to, how = "", only = ""] = process.argv.slice(2);
if (!from || !to) throw new Error("name the two folders");
const names = fs.readdirSync(from).filter((name) => name.includes(only)).sort();
await startRoomStateServer();
const folder = path.join(tempHome, "Odd");
fs.mkdirSync(folder);
for (const name of names) fs.copyFileSync(path.join(from, name), path.join(folder, name));
await openRoom("Odd pictures", async (id) => { if (how !== "send") await requestJson(`/api/persistent-agents/${id}/workspace-default`, { method: "PUT", body: JSON.stringify({ root: folder, workspaceAccessMode: "localFiles" }) }); });
const browser = withPanelClosed(await chromium.launch(process.env.ODD_CHROMIUM ? { executablePath: process.env.ODD_CHROMIUM } : {})), page = await browser.newPage({ viewport: { width: 1300, height: 800 } });
page.setDefaultTimeout(15_000);
let name = "";
page.on("pageerror", (error) => console.log(`FIND  ${name}: page error ${error.message}`));
page.on("request", (request) => { if (/^(https?|wss?):/.test(request.url()) && !request.url().startsWith(baseUrl.replace("http", "http")) && !request.url().startsWith(baseUrl.replace("http", "ws"))) console.log(`FIND  ${name}: asks for ${request.url().slice(0, 100)}`); });
const enter = async () => {
	await openAppHome(page, baseUrl);
	await page.locator(".persistent-agent-card").filter({ hasText: "Odd pictures" }).getByRole("link").click();
	await page.locator(".composer-box textarea").first().waitFor();
};
try {
	await enter();
	const viewer = page.locator(".artifact-viewer");
	for (name of names) {
		const began = Date.now();
		try {
			if (how === "send") {
				const answers = await page.getByRole("main").getByText("Noted.", { exact: true }).count();
				await page.locator("input[type=file]").first().setInputFiles(path.join(folder, name));
				await page.waitForTimeout(500);
				await page.locator(".composer-box textarea").first().fill(`about ${name}`);
				await page.locator("button.send-btn:not([disabled])").click();
				for (let n = 0; n < 60 && await page.getByRole("main").getByText("Noted.", { exact: true }).count() <= answers; n += 1) await page.waitForTimeout(200);
				await page.waitForTimeout(600);
				const said = await page.locator(".bubble-row").evaluateAll((all) => all.slice(-2).map((row) => (row as HTMLElement).innerText.replace(/\s+/g, " ")).join(" || "));
				console.log(`${name}: ${Date.now() - began} ms, ${said.slice(0, 260)}`);
			} else {
				if (await viewer.count()) await viewer.getByRole("button", { name: "Back to Files", exact: true }).click(); else await openRoomPanel(page, "Files");
				await page.locator(".attachments-browser").getByText(name, { exact: true }).click();
				await viewer.getByText(name, { exact: true }).first().waitFor();
				let last = "", same = 0;
				for (let n = 0; n < 60 && same < 5; n += 1) {
					await page.waitForTimeout(200);
					const now = await viewer.evaluate((all) => `${[...all.querySelectorAll("img")].map((img) => `[picture ${img.naturalWidth}x${img.naturalHeight} drawn ${Math.round(img.getBoundingClientRect().width)}x${Math.round(img.getBoundingClientRect().height)}]`).join("")}${all.querySelectorAll("iframe").length ? "[frame]" : ""}${all.querySelectorAll("canvas").length ? "[canvas]" : ""} ${(all as HTMLElement).innerText.replace(/\s+/g, " ")}`);
					same = now === last && !/Loading|Opening|Reading/.test(now) ? same + 1 : 0; last = now;
				}
				console.log(`${name}: ${Date.now() - began - 1_000} ms, ${last.slice(0, 260)}`);
			}
		} catch (error) {
			console.log(`FIND  ${name}: ${(error as Error).message.split("\n").slice(0, 3).join(" ").slice(0, 300)}`);
			await page.screenshot({ path: path.join(to, `${name}.png`) });
			await enter();
			continue;
		}
		await page.screenshot({ path: path.join(to, `${name}.png`) });
	}
	if (await page.evaluate(() => (window as { hacked?: number }).hacked === 1)) console.log("FIND  a script of a file ran in the page");
} finally {
	await browser.close();
	await stopRoomStateServer();
}
process.exit(0);
