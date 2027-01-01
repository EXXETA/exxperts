// A file of every kind opened from a room's Files on a phone's and a small computer's screen, light and dark: what sticks
// out with nothing to scroll it, letters that hardly stand out from their ground, and a way back that is there.
//
//   EXXPERTS_OWN_FOLDERS=off EXXPERTS_LINUX_BOX=off npx tsx scripts/fuzz/odd-narrow.ts <folder of files> <folder for pictures> [only names with this] [only screens with this, as phone-dark]
//
// What counts as a find: the lines that begin with FIND. The pictures are to be looked at.
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { baseUrl, openRoom, requestJson, startRoomStateServer, stopRoomStateServer, tempHome } from "../room-state-setup.js";
import { openAppHome, openRoomPanel } from "../smoke-open-app.js";

const [from = "", pictures = "", only = "", screens = ""] = process.argv.slice(2);
await startRoomStateServer();
const folder = path.join(tempHome, "Harbour papers");
fs.cpSync(from, folder, { recursive: true });
await openRoom("Narrow", async (id) => { await requestJson(`/api/persistent-agents/${id}/workspace-default`, { method: "PUT", body: JSON.stringify({ root: folder, workspaceAccessMode: "localFiles" }) }); });
const browser = await chromium.launch();
const LOOK = `(() => {
	const width = document.documentElement.clientWidth, height = innerHeight, out = [], pale = new Map();
	if (document.documentElement.scrollWidth > width + 1) out.push("the page scrolls sideways: " + document.documentElement.scrollWidth + " of " + width);
	const colour = (text) => { const c = document.createElement("canvas").getContext("2d", { willReadFrequently: true }); c.clearRect(0, 0, 1, 1); c.fillStyle = text; c.fillRect(0, 0, 1, 1); return [...c.getImageData(0, 0, 1, 1).data].map((v, i) => i === 3 ? v / 255 : v); };
	const over = (a, b) => [0, 1, 2].map((i) => a[i] * a[3] + b[i] * (1 - a[3])).concat(1);
	const light = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
	const root = document.querySelector(".artifact-viewer") || document.querySelector(".attachments-browser") || document.body;
	for (const each of root.querySelectorAll("*")) {
		const at = each.getBoundingClientRect(), style = getComputedStyle(each);
		if (!at.width || !at.height || style.visibility === "hidden" || style.opacity === "0" || each.closest("svg") && each.tagName !== "svg") continue;
		if (at.right > width + 1 || at.left < -1) {
			let held = false;
			for (let up = each.parentElement; up; up = up.parentElement) if (/auto|scroll/.test(getComputedStyle(up).overflowX)) { held = true; break; }
			if (!held && (each.textContent || each.tagName === "CANVAS" || each.tagName === "IMG" || each.tagName === "BUTTON")) out.push("sticks out: <" + each.tagName.toLowerCase() + " class='" + (each.className.baseVal ?? each.className) + "'> " + Math.round(at.left) + ".." + Math.round(at.right) + " of " + width + " " + (each.textContent || "").slice(0, 30));
		}
		const own = [...each.childNodes].some((node) => node.nodeType === 3 && node.data.trim());
		if (!own || style.color === "rgba(0, 0, 0, 0)" || at.top > height || at.bottom < 0) continue;
		let ground = [0, 0, 0, 0], through = 1; const stack = [];
		for (let up = each; up; up = up.parentElement) { const s = getComputedStyle(up); if (s.backgroundImage !== "none") through = 0; stack.push(colour(s.backgroundColor)); }
		if (!through) continue;
		let below = document.documentElement.dataset.theme === "dark" ? [0, 0, 0, 1] : [255, 255, 255, 1];
		for (const c of stack.reverse()) below = over(c, below);
		const front = over(colour(style.color), below), [a, b] = [light(front), light(below)], ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
		if (ratio < 3) pale.set(each.tagName.toLowerCase() + "." + String(each.className).slice(0, 40), ratio.toFixed(2) + " '" + each.textContent.trim().slice(0, 30) + "' " + style.color + " on " + below.slice(0, 3).map(Math.round));
	}
	return { out: [...new Set(out)].slice(0, 5), pale: [...pale].slice(0, 6).map((each) => each.join(" ")) };
})()`;
const SCREENS = [["phone", { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }], ["small", { viewport: { width: 1024, height: 700 } }]] as const;
const names = fs.readdirSync(folder, { withFileTypes: true }).filter((each) => each.isFile() && each.name.includes(only)).map((each) => each.name).sort();
let finds = 0;
const find = (what: string) => { finds += 1; console.log("FIND", what); };
try {
	for (const [screen, options] of SCREENS) for (const theme of ["light", "dark"] as const) {
		const here = `${screen}-${theme}`;
		if (!here.includes(screens)) continue;
		const context = await browser.newContext({ ...options, colorScheme: theme });
		await context.addInitScript((mode) => { try { localStorage.setItem("exxperts.theme", mode); } catch { /* no storage here */ } }, theme);
		const page = await context.newPage();
		page.setDefaultTimeout(10_000);
		page.on("pageerror", (error) => find(`${here}: page error ${error.message}`));
		await openAppHome(page, baseUrl);
		await page.locator(".persistent-agent-card").filter({ hasText: "Narrow" }).getByRole("link").first().click();
		await page.locator(".composer-box textarea").first().waitFor({ timeout: 20_000 });
		console.log(`${here}: theme ${await page.evaluate(() => document.documentElement.dataset.theme)}`);
		await openRoomPanel(page, "Files");
		await page.waitForTimeout(800);
		await page.screenshot({ path: path.join(pictures, `${here}-list.png`) });
		for (const each of Object.values(await page.evaluate(LOOK) as Record<string, string[]>).flat()) find(`${here} list: ${each}`);
		for (const name of names) try {
			await page.locator(".attachments-browser").getByText(name, { exact: true }).first().click();
			const viewer = page.locator(".artifact-viewer");
			await viewer.waitFor();
			await page.waitForTimeout(/\.(docx|xlsx|pptx|pdf|html)$/.test(name) ? Number(process.env.ODD_WAIT ?? 4_000) : 1_200);
			await page.screenshot({ path: path.join(pictures, `${here}-${name}.png`) });
			const { out, pale } = await page.evaluate(LOOK) as { out: string[]; pale: string[] };
			for (const each of out) find(`${here} ${name}: ${each}`);
			for (const each of pale) find(`${here} ${name}: hardly readable ${each}`);
			const back = viewer.getByRole("button", { name: /^(Back to Files|Back|Close)/ }).first(), box = await back.boundingBox();
			if (!box || box.y < 0 || box.x < 0 || box.x + box.width > options.viewport.width) find(`${here} ${name}: no way back in sight ${JSON.stringify(box)}`);
			await back.click();
			await page.locator(".attachments-browser").getByText(name, { exact: true }).first().waitFor();
		} catch (error) {
			find(`${here} ${name}: ${(error as Error).message.split("\n").slice(0, 3).join(" ")}`);
			await page.screenshot({ path: path.join(pictures, `${here}-${name}-failed.png`) });
			await page.reload();
			await page.locator(".composer-box textarea, .room-places").first().waitFor({ timeout: 20_000 });
			await openRoomPanel(page, "Files");
		}
		await context.close();
	}
} finally {
	await browser.close();
	await stopRoomStateServer();
}
console.log(`${names.length} files, ${finds} finds`);
process.exit(0);
