// Words in a room's box and a restless person: the page is loaded again, or left for Home and back, after a random moment,
// a few times in a row, with another window in the room now and then. Sent the moment the room opens again, or only typed,
// the words must be in the box, waiting in the room, or in its chat at the end.
//
//   npx tsx scripts/fuzz/fuzz-reloads.ts [seed] [tries]
import { chromium } from "playwright";
import { openPhoneWorld } from "../phone-smoke-parts.js";
import { SMOKE_AUTH_TOKEN } from "../smoke-server-process.js";
import { drawsLate } from "./fuzz-late.js";
import { seeded } from "./fuzz-random.js";

const [seed = "1", tries = "20"] = process.argv.slice(2);
const world = await openPhoneWorld(), browser = await chromium.launch();
let finds = 0;
// `Words 1-1` is no part of `Words 1-10`.
const named = (which: number, count: number) => `Words ${which}-${count} end`;
const lane = async (which: number): Promise<void> => {
	const random = seeded(`${seed}/reloads/${which}`);
	const room = await world.room(`Desk ${which}`, {}), context = await browser.newContext();
	await drawsLate(context);
	const page = await context.newPage();
	const box = page.locator(".workbench:not(.room-frame) .composer textarea:visible").first();
	await page.goto(`${world.baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/room/${room}`);
	for (let count = 0; count < Number(tries) / 4; count += 1) {
		const other = random.chance(0.5) ? await context.newPage() : null, words = named(which, count), did: string[] = [];
		await box.waitFor({ timeout: 20_000 }).catch(() => page.goto(`${world.baseUrl}/#/room/${room}`).then(() => page.reload()).then(() => box.waitFor({ timeout: 20_000 })));
		if (other) {
			await other.goto(`${world.baseUrl}/#/room/${room}`);
			await other.locator(".composer textarea").first().waitFor({ timeout: 20_000 });
			await page.waitForTimeout(500);
		}
		const sends = random.chance(0.5);
		if (other && random.chance(0.6)) { did.push("Open here"); await page.getByRole("button", { name: "Open here" }).click({ timeout: 3_000 }).catch(() => did.push("was not there")); }
		else if (random.chance(0.5)) { did.push("All rooms and back"); await page.evaluate(() => { location.hash = "#/rooms"; }); await page.waitForTimeout(random.pick([100, 600])); await page.evaluate((id) => { location.hash = `#/room/${id}`; }, room); await box.waitFor({ timeout: 20_000 }); }
		await page.waitForTimeout(random.pick([0, 0, 30, 100, 250]));
		await box.fill(words);
		if (sends) { did.push("Enter"); await box.press("Enter"); }
		for (let left = 1 + random.int(4); left > 0; left -= 1) {
			const after = random.pick([0, 20, 80, 150, 300, 500, 800, 1_300, 2_500]), way = random.pick(["load", "commit", "domcontentloaded"] as const);
			await page.waitForTimeout(after);
			if (random.chance(0.4)) {
				did.push(`${after} ms, Home and back`);
				await page.evaluate(() => { location.hash = "#/rooms"; }).catch(() => {});
				await page.waitForTimeout(random.pick([0, 100, 400, 1_000]));
				await page.evaluate((id) => { location.hash = `#/room/${id}`; }, room).catch(() => {});
				continue;
			}
			did.push(`${after} ms, reload until ${way}`);
			await page.reload({ waitUntil: way, timeout: 15_000 }).catch(() => { did.push("cut"); });
		}
		// An address set while the page still starts is Home's again a moment later: known, and the person presses the room once more.
		await box.waitFor({ timeout: 10_000 }).catch(() => page.evaluate((id) => { location.hash = `#/room/${id}`; }, room)).catch(() => {});
		await box.waitFor({ timeout: 20_000 }).catch(() => {});
		await page.waitForTimeout(2_500);
		const inBox = await box.inputValue({ timeout: 2_000 }).catch(() => "no box");
		const rows = await page.locator(".workbench:not(.room-frame) .bubble-row.user").filter({ hasText: words }).count();
		const there = `${inBox}, and ${rows} times in the chat`;
		if (sends ? (inBox === words ? 1 : 0) + rows !== 1 : inBox !== words) { finds += 1; if (inBox === "no box") console.log(`   ${await page.evaluate(() => `${location.hash} ${document.body.innerText.replace(/\s+/g, " ").slice(0, 400)}`).catch(String)}`); console.log(`FIND ${words} came back as ${JSON.stringify(there)}${other ? ", another window in the room" : ""}: ${did.join(" > ")}`); }
		await box.fill("").catch(() => {});
		await other?.close();
	}
};
await Promise.all([1, 2, 3, 4].map(lane));
console.log(`seed ${seed}: ${tries} times, ${finds} finds`);
await browser.close();
await world.close();
process.exit(0);
