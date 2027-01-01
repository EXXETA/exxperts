// "Make all rooms ask first" on Settings, Privacy and data, What rooms may do (rooms-may-do.tsx), against the real
// server and its stored choices: it only ever takes away, leaves a room alone that asks already, names one that
// couldn't be changed, and Undo gives each room back exactly what it had, but not to one changed since. How a new room
// starts is chosen under them (what it then does: new-rooms-start-smoke.ts). A phone says both and changes neither. In a room the
// same choice stands under its message box. Once acting as a computer that protects rooms and once as one that can't, at the same time.
// Serves apps/web-ui/dist, so build that first. Offline: no model is called.
import { type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { COMMANDS, PUBLIC_SITES, RUN_WITHOUT_ASKING, RUN_WITHOUT_ASKING_TITLE } from "../src/room-box/card-text.js";
import { openAppHome, openMayDo, openRight, openSettingsFromSidebar, rightNow } from "./smoke-open-app.js";
import { authedFetch, freePort, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

const waitUntil = waitEvery(150);
function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("rooms may do smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const browser = await chromium.launch();

/** The whole walk on a server acting as `platform`: a Mac protects its rooms, a Linux computer without its box can't. */
async function walk(platform: "darwin" | "linux"): Promise<void> {
	const port = await freePort();
	const baseUrl = `http://127.0.0.1:${port}`;
	const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-rooms-may-do-"));
	const tempHome = path.join(tempRoot, "home");
	const agentsRoot = path.join(tempHome, ".exxperts", "app", "personalized-agents");
	const agentDir = path.join(tempHome, ".exxperts", "agent");
	for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
	let server: ChildProcessWithoutNullStreams | undefined;
	const output: string[] = [];
	const api = async (address: string, body?: unknown, method = "PUT"): Promise<any> => {
		const answer = await authedFetch(`${baseUrl}/api/persistent-agents${address}`, body === undefined ? {} : { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
		if (!answer.ok) throw new Error(`${address}: ${answer.status} ${(await answer.text()).slice(0, 300)}`);
		return answer.json();
	};
	try {
		server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, EXXPERTS_TEST_INTROSPECTION: "1", EXXPERTS_TEST_SHELL_PLATFORM: platform }) as NodeJS.ProcessEnv });
		server.stdout.on("data", (chunk) => output.push(String(chunk)));
		server.stderr.on("data", (chunk) => output.push(String(chunk)));
		await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 60_000);
		const newRoom = async (displayName: string): Promise<string> => (await api("", { displayName, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }, "POST")).agent.id;
		const rooms = { free: await newRoom("Free Room"), sites: await newRoom("Sites Room"), asks: await newRoom("Asking Room"), open: await newRoom("Open Room"), older: await newRoom("Older Room") };

		const folder = path.join(tempHome, "Documents", "project");
		fs.mkdirSync(folder, { recursive: true });
		const read = (id: string) => api(`/${id}/bash-settings`);
		for (const id of Object.values(rooms)) await api(`/${id}/workspace-default`, { root: folder, workspaceAccessMode: "localFiles", bashEnabled: true });
		await waitUntil(async () => (await read(rooms.free)).protection?.cause !== "unknown", "the app knows what this computer can do", 30_000);
		const protects = platform === "darwin";
		assert((await read(rooms.free)).protection.state === (protects ? "on" : "off"), `acting as ${platform}: ${JSON.stringify(await read(rooms.free))}`);
		if (protects) await api(`/${rooms.open}/protection`, { state: "off" });
		const choose = async (id: string, choice: { autoApprove: boolean; sites?: string }) => api(`/${id}/bash-settings`, { ...choice, protection: (await read(id)).protection });
		await choose(rooms.free, { autoApprove: true });
		await choose(rooms.sites, protects ? { autoApprove: false, sites: "open" } : { autoApprove: true });
		await choose(rooms.asks, { autoApprove: false });
		await choose(rooms.open, { autoApprove: true });
		await choose(rooms.older, { autoApprove: true });
		// As the version before stored it: a yes to commands, which still asks for each new website.
		if (protects) fs.writeFileSync(path.join(agentsRoot, rooms.older, "runtime", "bash-settings.json"), JSON.stringify({ schemaVersion: 1, autoApprove: false, runWithoutAsking: "yes", perProtection: true, updatedAt: "2026-01-01T00:00:00.000Z" }));
		/** What a room may do, without when that was last written. */
		const stands = async (id: string): Promise<string> => { const { settings: { updatedAt: _, ...settings }, protection } = await read(id); return JSON.stringify([settings, protection]); };
		const all = async () => Object.fromEntries(await Promise.all(Object.entries(rooms).map(async ([name, id]) => [name, await stands(id)] as const))) as Record<keyof typeof rooms, string>;
		const had = await all();
		const askedAt = (await read(rooms.asks)).settings.updatedAt;

		const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: "block" });
		try {
			const page = await context.newPage();
			const errors: string[] = [], written: string[] = [];
			page.on("pageerror", (error) => errors.push(error.message));
			page.on("request", (request) => { if (request.method() === "PUT" && request.url().endsWith("/bash-settings")) written.push(`${Object.entries(rooms).find(([, id]) => request.url().includes(id))?.[0]} ${request.postData()}`); });
			await openAppHome(page, baseUrl);
			await openSettingsFromSidebar(page);
			const dialog = page.locator(".settings-dialog"), list = dialog.locator(".rooms-may-do");
			await dialog.locator(".settings-dialog-nav-item").filter({ hasText: "Privacy" }).click();
			await dialog.locator('[data-opens="rooms-may-do"]').click();
			const button = list.getByRole("button", { name: "Make all rooms ask first", exact: true }), undo = list.getByRole("button", { name: "Undo", exact: true }), said = list.getByRole("status");
			const stand = (name: string) => list.locator(".settings-page-row").filter({ hasText: name });
			await button.waitFor({ timeout: 10_000 });
			// How a new room starts is chosen under them, where the computer can protect one, and changes none of them.
			const starts = list.getByRole("group", { name: "How a new room starts" }), start = (name: string) => starts.getByRole("button", { name, exact: true });
			const chosen = async (): Promise<boolean> => (await (await authedFetch(`${baseUrl}/api/settings/new-rooms`)).json()).ask;
			if (protects) {
				await starts.waitFor({ timeout: 10_000 });
				assert(await start("Auto").getAttribute("aria-pressed") === "true", "nothing chosen, a new room works by itself");
				await page.route("**/api/settings/new-rooms", (route) => route.request().method() === "PUT" ? route.abort() : route.fallback());
				await start("Asks").click();
				await list.getByRole("alert").getByText("That couldn't be saved. Try again.").waitFor({ timeout: 10_000 });
				assert(await start("Auto").getAttribute("aria-pressed") === "true" && !(await chosen()), "a choice that couldn't be saved stands as if it was");
				await page.unroute("**/api/settings/new-rooms");
				await start("Asks").click();
				await waitUntil(chosen, "the choice is saved", 10_000);
				await list.getByText("The rooms you have stay as they are.", { exact: true }).waitFor({ timeout: 10_000 });
				assert(await start("Asks").getAttribute("aria-pressed") === "true" && JSON.stringify(await all()) === JSON.stringify(had), "choosing it for new rooms changed one that is there");
			} else assert(await starts.count() === 0 && await list.getByText("A new room").count() === 0, "a choice where this computer can't protect a room");

			// One room can't be changed: it is named, the others are done, and the button stays for another try.
			const stuck = `**/persistent-agents/${rooms.free}/bash-settings`;
			await page.route(stuck, (route) => route.request().method() === "PUT" ? route.abort() : route.fallback());
			await button.click();
			await said.getByText("Free Room couldn't be changed. The other rooms ask first now.").waitFor({ timeout: 10_000 });
			assert(await button.isEnabled() && await stands(rooms.free) === had.free, "the room that couldn't be changed stands as it did, with the button for another try");
			await page.unroute(stuck);
			await button.click();
			await said.getByText("All rooms ask first now.").waitFor({ timeout: 10_000 });
			await button.waitFor({ state: "detached" });
			assert((await stand("Asking Room").innerText()).includes(protects ? "asks before commands and new websites" : "Asks before a command"), `a room that asks says before what: ${await stand("Asking Room").innerText()}`);
			assert(await undo.evaluate((one) => one === document.activeElement), "the button gone, the keys are on Undo");
			for (const [name, id] of Object.entries(rooms)) {
				const { settings } = await read(id);
				assert(settings.autoApprove === false && settings.opensSites === undefined, `${name} still works by itself: ${JSON.stringify(settings)}`);
			}
			assert(written.length === 5 && written.every((one) => JSON.parse(one.slice(one.indexOf("{"))).autoApprove === false && !one.includes('"sites"')) && !written.some((one) => one.startsWith("asks")), `only what takes away is written, once a room, and nothing to a room that asks already: ${written.join(" ; ")}`);
			assert((await read(rooms.asks)).settings.updatedAt === askedAt, "a room that asks already is left alone");

			// The way back holds for both presses, and gives each room what it had.
			await undo.click();
			await said.getByText("Every room stands as it did before.").waitFor({ timeout: 10_000 });
			assert(JSON.stringify(await all()) === JSON.stringify(had), `given back: ${JSON.stringify(await all())}\nhad: ${JSON.stringify(had)}`);
			if (protects) {
				await stand("Older Room").getByText("asks before a new website").waitFor({ timeout: 10_000 });
				await stand("Older Room").getByText("Semi", { exact: true }).waitFor({ timeout: 10_000 });
			}
			await button.waitFor();

			// A room changed since keeps what was chosen for it, and is named.
			await button.click();
			await said.getByText("All rooms ask first now.").waitFor({ timeout: 10_000 });
			await choose(rooms.sites, protects ? { autoApprove: true, sites: "ask" } : { autoApprove: true });
			const since = await stands(rooms.sites);
			await undo.click();
			await said.getByText("Sites Room couldn't be set back. Press the room to change it.").waitFor({ timeout: 10_000 });
			assert(await stands(rooms.sites) === since && await stands(rooms.free) === had.free && await stands(rooms.open) === had.open, "Undo writes over a choice made since, or leaves the others out");

			// Set to work by itself again elsewhere, the page no longer says that all ask.
			await button.click();
			await said.getByText("All rooms ask first now.").waitFor({ timeout: 10_000 });
			await choose(rooms.free, { autoApprove: true });
			await page.evaluate(() => window.dispatchEvent(new Event("focus")));
			await button.waitFor({ timeout: 10_000 });
			assert(await said.getByText("All rooms ask first now.").count() === 0, "it still says that all rooms ask first");
			// Left and opened again there is no way back any more, and the row leads on as before.
			await stand("Free Room").click();
			await dialog.locator(".pane-head h2", { hasText: "What it may do" }).waitFor({ timeout: 10_000 });
			await dialog.getByRole("button", { name: "Close", exact: true }).click();
			await stand("Free Room").waitFor();
			assert(await undo.count() === 0, "Undo outlives the page");
			// On a phone the page says how each room stands and changes none.
			const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
			try {
				await phone.route("**/api/remote/client-context", (route) => route.fulfill({ json: { remote: true, sharedServer: false } }));
				const small = await phone.newPage();
				await openAppHome(small, baseUrl);
				await small.keyboard.press("ControlOrMeta+,");
				await small.locator(".settings-dialog-nav-item").filter({ hasText: "Privacy" }).click();
				await small.locator('[data-opens="rooms-may-do"]').click();
				await small.locator(".rooms-may-do .settings-page-row").filter({ hasText: "Free Room" }).getByText(protects ? "Auto" : "Full access", { exact: true }).waitFor({ timeout: 10_000 });
				assert(await small.locator(".rooms-may-do").getByRole("button", { name: "Make all rooms ask first" }).count() === 0, "a phone offers what it may not change");
				if (protects) await small.locator(".rooms-may-do .settings-row").filter({ hasText: "A new room" }).getByText("Asks", { exact: true }).waitFor({ timeout: 10_000 });
				assert(await small.getByRole("group", { name: "How a new room starts" }).count() === 0, "a phone chooses how new rooms start");
			} finally {
				await phone.close();
			}
			// In a room the same three stand under its message box: one chosen there is what What it may do says, and what is kept.
			const here = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: "block" })).newPage();
			here.on("pageerror", (error) => errors.push(error.message));
			await openAppHome(here, baseUrl);
			await here.goto(`${baseUrl}/#/room/${rooms.free}`);
			const row = here.locator(".workbench:not(.room-frame) .composer-under-row"), asks = row.locator(".room-may");
			const says = (word: string) => waitUntil(async () => (await asks.getByRole("button").first().innerText()).trim() === word && await asks.getByRole("button").first().isVisible(), `the row says ${word}`, 30_000);
			await says(protects ? "Auto" : "Full access");
			assert((await row.locator(".composer-under-left").innerText()).trim() === "project", `the folder's name stands at the row's other end: ${await row.innerText()}`);
			await asks.getByRole("button").first().click();
			const offered = await asks.getByRole("menuitemradio").locator("span").evaluateAll((spans) => spans.map((span) => span.firstChild?.textContent).join());
			// Without protection commands reach every file and website, so there is nothing between the two.
			assert(offered === (protects ? "Asks,Semi,Auto,Full access" : "Asks,Full access"), `the choices under the message box: ${offered}`);
			const pick = protects ? "Semi" : "Asks";
			await asks.getByRole("menuitemradio", { name: new RegExp(`^${pick}`) }).click();
			await says(pick);
			const { settings: kept } = await read(rooms.free);
			assert(protects ? kept.autoApprove === true && kept.opensSites === undefined && kept.ownSites === "ask" : kept.autoApprove === false, `${pick} is kept as ${JSON.stringify(kept)}`);
			const mayDo = await openMayDo(here);
			await waitUntil(async () => await rightNow(mayDo, COMMANDS) === pick && await rightNow(mayDo, PUBLIC_SITES) === "Asks", `What it may do says ${pick} too`, 10_000);
			// Full access lifts the protection after its question alone, and any other choice brings it back.
			await here.keyboard.press("Escape");
			const press = async (word: string) => { await asks.getByRole("button").first().click(); await asks.getByRole("menuitemradio", { name: new RegExp(`^${word}`) }).click(); };
			const question = here.getByRole("alertdialog", { name: RUN_WITHOUT_ASKING_TITLE });
			if (protects) {
				await press("Full access");
				await question.getByRole("button", { name: "Cancel", exact: true }).click();
				await question.waitFor({ state: "detached" });
				assert((await read(rooms.free)).protection?.state === "on", "Cancel leaves the room protected");
				await says("Semi");
				await press("Full access");
				await question.getByRole("button", { name: RUN_WITHOUT_ASKING, exact: true }).click();
				await says("Full access");
				const open = await read(rooms.free);
				assert(open.protection?.state === "off" && open.settings.autoApprove === true, `Full access is kept as ${JSON.stringify(open)}`);
				await press("Auto");
				await says("Auto");
				const back = await read(rooms.free);
				assert(back.protection?.state === "on" && back.settings.autoApprove === true && back.settings.opensSites === true, `back on Auto it is kept as ${JSON.stringify(back)}`);
			}
			// From Full access to no commands at all: turned on again, as by a card in the chat, they don't find it open.
			await press("Full access");
			await question.getByRole("button", { name: RUN_WITHOUT_ASKING, exact: true }).click();
			await says("Full access");
			await (await openRight(await openMayDo(here), COMMANDS)).getByRole("menuitemradio", { name: /^No/ }).click();
			await waitUntil(async () => (await api(`/${rooms.free}/workspace-default`)).policy?.bashEnabled === false, "the room's commands are off", 10_000);
			await api(`/${rooms.free}/workspace-default`, { root: folder, workspaceAccessMode: "localFiles", bashEnabled: true });
			const again = await read(rooms.free);
			assert(protects ? again.protection?.state === "on" : again.settings.autoApprove === false, `commands turned on again after Full access and No: ${JSON.stringify(again)}`);
			await here.context().close();
			assert(errors.length === 0, `page errors: ${errors.join("; ")}`);
		} finally {
			await context.close();
		}
		console.log(`ok: ${protects ? "protected rooms and one without" : "a computer that can't protect a room"}`);
	} catch (error) {
		console.error(output.join("").slice(-2000));
		throw error;
	} finally {
		if (server) await stopSmokeServer(server);
		fs.rmSync(tempRoot, { recursive: true, force: true });
	}
}

try {
	const walked = await Promise.allSettled([walk("darwin"), walk("linux")]);
	for (const one of walked) if (one.status === "rejected") throw one.reason;
	console.log("rooms may do smoke passed");
} finally {
	await browser.close();
}
