// Pairing a phone and putting the app on its home screen, as a person does it: a phone's browser opens the scanned link,
// the computer's page approves, and the app opens. The home screen app then signs in with its pass as the same phone.
// And the noes: declined, a used code, a used, expired or foreign pass, a pass after phone access was switched off, and a
// phone for viewing only, which stays one.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type BrowserContext, type Page } from "playwright";
import { assert, openPhoneWorld } from "./phone-smoke-parts.js";
import { SMOKE_AUTH_TOKEN } from "./smoke-server-process.js";

/** The passes' and codes' clocks, on the store itself: a real wait would take ten minutes. */
async function storeKeepsItsLimits(): Promise<void> {
	const home = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-phone-pairing-store-"));
	const before = process.env.EXXPERTS_STATE_HOME;
	process.env.EXXPERTS_STATE_HOME = home;
	const { createRemoteDeviceStore, INSTALL_PASS_TTL_MS } = await import("../src/remote-devices.js");
	const { productAppStatePath } = await import("../../../pi-package/product-state-paths.js");
	const file = productAppStatePath("remote-devices.json");
	assert(file.startsWith(home), `the store keeps its file in the smoke's own home: ${file}`);
	const log = { info: () => {}, warn: () => {} };
	const realNow = Date.now;
	let now = realNow();
	Date.now = () => now;
	try {
		const store = createRemoteDeviceStore(log);
		const pair = (capability: "full" | "read-only") => {
			const begun = store.beginExchange(store.mintEnrollCode().code, "Phone");
			assert(begun.ok, "a fresh code is taken");
			const id = store.approve(begun.requestId, capability)!;
			return { id, key: store.exchangeStatus(begun.requestId).key! };
		};
		const phone = pair("read-only");
		const pass = store.mintInstallPass(phone.id)!;
		now += INSTALL_PASS_TTL_MS - 1000;
		const late = store.mintInstallPass(phone.id)!;
		const app = store.openWithInstallPass(pass.code);
		assert(app?.deviceId === phone.id && app.key !== phone.key, "a pass works until its ten minutes are over, and gives a key of its own");
		assert(store.list()[0]!.homeScreenApps.join() === new Date(now).toISOString(), "the list says when the app was added");
		assert(store.openWithInstallPass(pass.code) === null, "a pass works once");
		now += INSTALL_PASS_TTL_MS;
		assert(store.openWithInstallPass(late.code) === null, "a pass left for ten minutes is over");
		assert(store.mintInstallPass("someone-else") === null, "only a paired device gets a pass");
		assert(store.authenticate(app.key)?.capability === "read-only" && store.list().length === 1, "the app is the same device, with the same rights");

		const raw = fs.readFileSync(file, "utf8");
		assert(![pass.code, late.code, app.key, phone.key].some((secret) => raw.includes(secret)), "neither a pass nor a key is written down");
		assert(!JSON.stringify(store.list()).includes("eyHash"), "the list of devices leaves every hash out");

		// A key per app, up to four: the oldest goes, the phone's own stays.
		const apps = Array.from({ length: 4 }, () => store.openWithInstallPass(store.mintInstallPass(phone.id)!.code)!.key);
		assert(store.authenticate(app.key) === null && [phone.key, ...apps].every((key) => store.authenticate(key)?.id === phone.id), "a fifth app takes the oldest one's place, never the phone's");
		const passes = Array.from({ length: 5 }, () => store.mintInstallPass(phone.id)!.code);
		assert(store.openWithInstallPass(passes[0]!) === null && store.openWithInstallPass(passes[4]!) !== null, "a phone holds four open passes at most");

		// A phone in use gets its cookie again once a day, each key by itself, and one that opens nothing never does.
		const day = 24 * 60 * 60 * 1000, [newest] = apps.slice(-1) as [string];
		assert(store.cookieDue(phone.key) && !store.cookieDue(phone.key) && store.cookieDue(newest) && !store.cookieDue(newest), "the phone's key and its app's are each sent once");
		now += day - 1000;
		assert(!store.cookieDue(phone.key), "not twice in a day");
		now += 1000;
		assert(store.cookieDue(phone.key) && store.cookieDue(newest), "and again a day later");
		assert(!store.cookieDue(app.key) && !store.cookieDue("made up") && !store.cookieDue(""), "a key that was replaced, and no key at all, get nothing");

		// The whole record runs out together, and a removed phone's pass opens nothing.
		const other = pair("full");
		const orphan = store.mintInstallPass(other.id)!;
		store.revoke(other.id);
		assert(store.openWithInstallPass(orphan.code) === null && !store.cookieDue(other.key), "a removed phone's pass opens nothing, and its key isn't sent again");

		assert(store.wasRemoved(other.key) && !store.wasRemoved(phone.key) && !store.wasRemoved("made up") && !store.wasRemoved(""), "only a removed phone counts as removed");

		// A paired phone that pairs again stays the one it is, with the rights of the new press; its old key opens nothing.
		const again = store.beginExchange(store.mintEnrollCode().code, "Another name", phone.key);
		assert(again.ok && store.pendingApprovals()[0]!.deviceName === store.list()[0]!.name && store.authenticate(phone.key) !== null, "until the press nothing changes");
		assert(store.approve(again.requestId, "full") === phone.id && store.list().length === 1 && store.list()[0]!.capability === "full", "it is listed once");
		assert(!store.cookieDue(phone.key), "the key it had is not sent again, so it can't take the new one's place");
		phone.key = store.exchangeStatus(again.requestId).key!;
		assert(store.authenticate(phone.key)?.id === phone.id && store.setCapability(phone.id, "read-only"), "the new key opens");

		// A file from before passes existed, and one someone broke by hand.
		const records = JSON.parse(fs.readFileSync(file, "utf8")).devices as Array<Record<string, unknown>>;
		const { homeScreenApps: _none, ...old } = records[0]!;
		fs.writeFileSync(file, JSON.stringify({ devices: [old] }));
		assert(createRemoteDeviceStore(log).authenticate(phone.key)?.id === phone.id, "a phone paired before this still opens");
		fs.writeFileSync(file, JSON.stringify({ devices: [{ ...old, homeScreenApps: [7, null, {}, { keyHash: 7 }] }] }));
		const broken = createRemoteDeviceStore(log);
		assert(broken.authenticate(phone.key)?.id === phone.id && broken.authenticate("") === null, "broken hashes open nothing and stop nothing");

		now += 31 * 24 * 60 * 60 * 1000;
		assert([phone.key, ...apps].every((key) => store.authenticate(key) === null), "a month without use ends the phone and its apps together");
	} finally {
		Date.now = realNow;
		if (before === undefined) delete process.env.EXXPERTS_STATE_HOME; else process.env.EXXPERTS_STATE_HOME = before;
		fs.rmSync(home, { recursive: true, force: true });
	}
}

await storeKeepsItsLimits();

const world = await openPhoneWorld();
const browser = await chromium.launch();
const { phoneUrl } = world;
try {
	await world.room("Travel");
	const contexts: BrowserContext[] = [];
	const phonePage = async (): Promise<Page> => {
		const { page, context } = await world.phone(browser, { paired: false });
		contexts.push(context);
		return page;
	};
	const heading = (page: Page, words: string) => page.getByRole("heading", { name: words }).waitFor({ timeout: 10_000 });
	const appOpen = (page: Page) => page.waitForURL((url) => url.origin === phoneUrl && url.pathname === "/", { timeout: 15_000 }).then(() => page.locator(".landing h1").first().waitFor({ timeout: 15_000 }));
	/** Asked from the page itself, so with its own cookie. */
	const ask = (page: Page, pathname: string, method = "GET", body?: unknown) => page.evaluate(async ({ pathname, method, body }) => {
		const res = await fetch(pathname, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
		const text = await res.text();
		try { return { status: res.status, body: JSON.parse(text) }; } catch { return { status: res.status, body: text as any }; }
	}, { pathname, method, body });
	const devices = async () => (await world.json("/api/remote/devices")).body.devices as Array<{ id: string; capability: string }>;
	/** The pass a paired phone puts on its home screen: the page to add, and where the app starts. */
	const homeScreen = async (page: Page) => {
		const pass = await ask(page, "/api/remote/install-pass", "POST", {});
		assert(pass.status === 200 && /^\/remote\/open\?code=[0-9a-f]{64}$/.test(pass.body.url), `a paired phone gets a pass: ${JSON.stringify(pass)}`);
		await page.goto(`${phoneUrl}${pass.body.url}`);
		await heading(page, "Put exxperts on your Home Screen");
		const manifest = await ask(page, (await page.locator("link[rel=manifest]").getAttribute("href"))!);
		assert(manifest.body.display === "standalone" && manifest.body.start_url === `/remote/open?app=1&code=${new URL(page.url()).searchParams.get("code")}`, `the app starts at the pass: ${JSON.stringify(manifest.body)}`);
		return { page: page.url(), start: `${phoneUrl}${manifest.body.start_url}` };
	};

	const computer = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage();
	await computer.goto(`${world.baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/rooms`);
	await world.pairingLink();

	// Before pairing: one short page, and nothing else opens.
	const phone = await phonePage();
	await phone.goto(phoneUrl);
	await heading(phone, "This phone isn't paired");
	assert((await ask(phone, "/api/remote/install-pass", "POST", {})).status === 401, "a phone that isn't paired gets no pass");

	// Pairing: the scanned link, Approve at the computer, the app.
	await computer.getByRole("button", { name: /New room/ }).first().waitFor();
	await computer.keyboard.press("ControlOrMeta+Comma");
	await computer.getByText("Phone access", { exact: true }).first().click();
	await computer.getByRole("img", { name: "Pairing QR code" }).waitFor();
	const link = await world.pairingLink();
	await phone.goto(link);
	await phone.locator("#step-yes.is-waiting").getByText("“iPhone (Safari)”").waitFor();
	const card = computer.locator(".remote-pending-row");
	await card.getByText("Pair “iPhone (Safari)”?").waitFor();
	assert((await card.boundingBox())!.y < 300, "the phone that asks stands at the top of the page");
	await phone.reload();
	await phone.locator("#step-yes.is-waiting").waitFor();
	assert(await card.count() === 1, "loading the page again asks once, not twice");
	await card.getByRole("button", { name: "Approve" }).click();
	await appOpen(phone);
	const [paired] = await devices();
	assert(paired?.capability === "full" && (await devices()).length === 1, "one phone is paired, with full access");
	console.log("PASS a phone opens the scanned link, the computer approves, and the app opens");

	// The home screen: a browser with no cookies of its own signs in with the pass, as the same phone.
	const added = await homeScreen(phone);
	const app = await phonePage();
	const looked = await app.request.get(added.start);
	assert(looked.status() === 200 && !looked.headers()["set-cookie"], "asking for the page alone signs nobody in");
	await app.goto(added.start);
	await appOpen(app);
	assert((await devices()).length === 1 && (await devices())[0]!.id === paired.id, "the app is the same phone, not a second one");
	await computer.getByText(/^App on its Home Screen, added today \d/).waitFor({ timeout: 15_000 });
	const line = computer.locator(".remote-device-row").first();
	const [first, second2] = await line.locator(".remote-device-app").evaluateAll((lines) => lines.map((each) => each.getBoundingClientRect().toJSON()));
	assert(second2.top >= first.bottom, `what is known of a phone stands on lines of their own: ${JSON.stringify([first, second2])}`);
	await app.goto(added.start);
	await appOpen(app);
	console.log("PASS the app on the home screen opens signed in as the same phone, the first time and after");

	// Its name: the computer's to give, never the phone's.
	await line.getByRole("button", { name: "Rename iPhone (Safari)" }).click();
	await line.getByRole("textbox", { name: "Name of this phone" }).fill("  Synthetic phone ");
	await computer.keyboard.press("Enter");
	await line.getByText("Synthetic phone", { exact: true }).waitFor();
	const named = (await world.json("/api/remote/devices")).body.devices[0];
	assert(named.name === "Synthetic phone" && named.capability === "full", `the name is saved and nothing else changes: ${JSON.stringify(named)}`);
	assert((await world.json("/api/remote/devices/rename", { method: "POST", json: { id: paired.id, name: " \u0007 " } })).status === 400, "a name of nothing is refused");
	assert((await world.json("/api/remote/devices/rename", { method: "POST", json: { id: "nobody", name: "x" } })).status === 404, "and so is a phone that isn't there");
	assert((await ask(phone, "/api/remote/devices/rename", "POST", { id: paired.id, name: "Mine" })).status === 403, "a phone can't name itself");
	assert((await ask(phone, "/api/remote/client-context")).body.deviceName === "Synthetic phone", "but knows how it is called");
	console.log("PASS a phone is named at the computer alone");

	// Someone else's pass and a used one.
	const stranger = await phonePage();
	await stranger.goto(added.start);
	await heading(stranger, "This app isn't signed in yet");
	assert((await stranger.context().cookies()).length === 0, "a used pass leaves no key");
	await stranger.goto(added.page);
	await heading(stranger, "Open exxperts here?");
	assert((await ask(stranger, "/remote/open/exchange", "POST", { code: "f".repeat(64) })).body.code === "remote_install_invalid_pass", "a pass nobody made is refused");

	// Another paired phone that opens this one's pass stays itself, for viewing only, and doesn't use it up.
	const viewer = await world.phone(browser, { capability: "read-only" });
	contexts.push(viewer.context);
	const fresh = await homeScreen(phone);
	await viewer.page.goto(fresh.start);
	await appOpen(viewer.page);
	assert((await ask(viewer.page, "/api/remote/client-context")).body.capability === "read-only", "another phone's pass gives a phone for viewing no more rights");
	const spare = await phonePage();
	await spare.goto(fresh.start);
	await appOpen(spare);
	assert((await ask(spare, "/api/remote/client-context")).body.capability === "full", "and the pass still was there for the app it was made for");
	const viewing = await phonePage();
	await viewing.goto((await homeScreen(viewer.page)).start);
	await appOpen(viewing);
	assert((await ask(viewing, "/api/remote/client-context")).body.capability === "read-only", "the app of a phone for viewing is for viewing");
	assert((await ask(viewing, "/api/your-name")).status === 403 && (await ask(phone, "/api/account-name")).status === 403, "nobody's name goes to a phone that can't make a room, and the computer's account to none");
	assert((await ask(phone, "/api/your-name")).body.inRooms === "Synthetic User", "a phone that can is not asked for the name the rooms use");
	assert((await ask(viewing, "/api/persistent-agents", "POST", { displayName: "No", userName: "No", preferredUserAddress: "No" })).status === 403, "and may not change anything");
	console.log("PASS a used, made-up or other phone's pass gives nothing, and viewing only stays viewing only");

	// Removing the phone ends its app too.
	const orphan = await homeScreen(phone);
	assert((await world.json("/api/remote/devices/revoke", { method: "POST", json: { id: paired.id } })).status === 200, "the phone is removed");
	for (const gone of [phone, app, spare]) {
		await gone.goto(phoneUrl);
		await heading(gone, "This phone was removed");
	}
	assert((await devices()).length === 1, "the other phone stays");
	await stranger.goto(orphan.start);
	await heading(stranger, "This app isn't signed in yet");
	console.log("PASS removing the phone ends its app and its open passes");

	// Noes while pairing, after a new start: the server takes ten tries a minute, and this smoke made them.
	await world.restart();
	await world.pairingLink();
	const second = await phonePage();
	await second.goto(link);
	await heading(second, "This code no longer works");
	await second.goto(await world.pairingLink());
	await second.locator("#step-yes.is-waiting").waitFor();
	const { pending } = (await world.json("/api/remote/enroll-pending")).body;
	assert((await world.json("/api/remote/enroll-deny", { method: "POST", json: { requestId: pending[0].requestId } })).status === 200, "the computer declines");
	await heading(second, "Not paired");
	assert((await second.context().cookies()).length === 0, "a declined phone has no key");

	// Switching phone access off voids the passes, also once it is on again.
	const voided = await homeScreen(viewer.page);
	assert((await world.json("/api/remote/disable", { method: "POST", json: {} })).status === 200, "phone access goes off");
	await world.pairingLink();
	const later = await phonePage();
	await later.goto(voided.start);
	await heading(later, "This app isn't signed in yet");
	await viewer.page.goto(phoneUrl);
	await appOpen(viewer.page);
	console.log("PASS a used code, a decline and a pass from before phone access went off each say what to do");

	// Added from the browser's Share without our guide: the ordinary page carries a pass too, taken anew when it is old.
	await viewer.page.goto(phoneUrl);
	await appOpen(viewer.page);
	const carried = viewer.page.locator('link[rel="manifest"][href*="code="]');
	await carried.waitFor({ state: "attached" });
	const own = (await ask(viewer.page, (await carried.getAttribute("href"))!)).body.start_url as string;
	const alone = await phonePage();
	const plain = await alone.goto(phoneUrl);
	assert(plain!.status() === 401 && (await plain!.text()).includes("This app isn't signed in yet"), "without the pass the app says that it isn't signed in, not that the phone is unpaired");
	await alone.goto(`${phoneUrl}${own}`);
	await appOpen(alone);
	assert((await devices()).length === 1 && (await ask(alone, "/api/remote/client-context")).body.capability === "read-only", "an app added without the guide is the same phone too");
	assert(await computer.locator('link[rel="manifest"][href*="code="]').count() === 0, "the page at the computer carries none");
	console.log("PASS an app added without the guide opens signed in");

	const audit = fs.readFileSync(path.join(world.home, ".exxperts", "app", "remote-auth-audit.jsonl"), "utf8");
	for (const event of ["install_pass_minted", "install_opened", "install_pass_invalid"]) assert(audit.includes(event), `the audit log has ${event}`);
	const secrets = [added.start, fresh.start, orphan.start, voided.start, `${phoneUrl}${own}`].map((url) => new URL(url).searchParams.get("code")!);
	assert(!secrets.some((code) => audit.includes(code) || world.output.join("").includes(code)), "no pass stands in the audit log or the server's log");
	assert(!world.output.some((line) => line.startsWith("phone page error")), `no page broke: ${world.output.filter((line) => line.startsWith("phone page error")).join("; ")}`);
	for (const context of contexts) await context.close();
	console.log("phone-pairing-smoke: ok");
} catch (error) {
	console.error(world.output.filter((line) => !line.includes('"level":30')).slice(-20).join(""));
	throw error;
} finally {
	await browser.close();
	await world.close();
}
