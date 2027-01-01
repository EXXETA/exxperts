// A temporary chat ended on a paired phone: files in the chat's own folder are asked about first, as on the computer.
// The phone isn't told their number or the folder's name. Without a file one press is enough, except while the disk doesn't
// give the note of which folder it is: then it asks, as the end deletes the files once the note can be read again.
// Run: npm run smokes -- temporary-chat-phone-ui
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { assert, openPhoneWorld } from "./phone-smoke-parts.js";
import { closeBrowser } from "./smoke-close-context.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("temporary chat phone ui smoke skipped (Chromium not installed)");
	process.exit(0);
}

const world = await openPhoneWorld({ env: { EXXPERTS_OWN_FOLDERS: "on" } });
const browser = await chromium.launch();
try {
	const { page } = await world.phone(browser);
	const folder = path.join(world.home, ".exxperts rooms", "Temporary chat");
	const open = async (): Promise<string> => {
		const made = await world.json("/api/persistent-agents", { method: "POST", json: { displayName: "", userName: "Sam", temporary: true } });
		assert(made.status === 201 && fs.existsSync(folder), `a temporary chat with a folder of its own: ${made.status}`);
		const id = String(made.body.agent.id);
		await page.goto(`${world.phoneUrl}/#/room/${id}`);
		await page.locator(".temporary-chat").getByText("Nothing here is noted.").waitFor();
		return id;
	};
	const end = page.locator(".temporary-chat").getByRole("button", { name: "End and delete" }), asks = page.getByRole("alertdialog");

	const id = await open();
	fs.writeFileSync(path.join(folder, "rhymes.txt"), "door hinge");
	const told = JSON.parse(await page.evaluate(async (at) => await (await fetch(at)).text(), `/api/persistent-agents/${id}/lifecycle-counts`));
	assert(told.filesUncounted === true && told.ownFolder === undefined, `the phone hears only that there are files: ${JSON.stringify(told)}`);
	await end.click();
	await asks.getByText("Any files in it go too.").waitFor();
	await asks.getByRole("button", { name: "Keep it" }).click();
	await asks.waitFor({ state: "detached" });
	assert(fs.existsSync(path.join(folder, "rhymes.txt")), "kept, its file stays");
	await end.click();
	await asks.getByRole("button", { name: "End and delete" }).click();
	await page.getByText("The temporary chat is deleted.").waitFor();
	assert(!fs.existsSync(folder), "ended, its folder is gone");
	console.log("ok on a phone the end asks about files in the chat's own folder");

	await open();
	await end.click();
	await page.getByText("The temporary chat is deleted.").waitFor();
	assert(await asks.count() === 0 && !fs.existsSync(folder), "without a file one press is enough");
	console.log("ok without a file it doesn't ask");

	const unread = await open(), note = path.join(world.home, ".exxperts", "app", "personalized-agents", unread, "runtime", "own-folder.json");
	fs.writeFileSync(path.join(folder, "rhymes.txt"), "door hinge");
	fs.renameSync(note, `${note}.away`);
	fs.mkdirSync(note);
	await end.click();
	await asks.getByText("Any files in it go too.").waitFor();
	fs.rmdirSync(note);
	fs.renameSync(`${note}.away`, note);
	await asks.getByRole("button", { name: "Keep it" }).click();
	await asks.waitFor({ state: "detached" });
	assert(fs.existsSync(path.join(folder, "rhymes.txt")), "kept, its file stays");
	console.log("ok it asks where the folder's note can't be read just now");
} finally {
	await closeBrowser(browser);
	await world.close();
}
console.log("temporary chat phone ui smoke passed");
