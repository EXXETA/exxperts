// A window over the page has the keyboard, in the browser against a real
// spawned server on this computer, with a synthetic model.
//
// - Settings opened from a room, its message box holding words: the keys go to
//   Settings, so typing and Enter change nothing in the box and send nothing;
//   Tab never leaves it; closed, the box has the keys back, its words kept.
// - The browser's Back with Settings open closes Settings and the room stays;
//   the next Back leaves the room.
// - The same of the other windows: Shortcuts, New room, and a question over
//   Settings, which gives the keys back to Settings.
//
// Every row runs and reports, so a run against an older page shows each one
// that fails.
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { chromium } from "playwright";
import { closeBrowser, closeContext } from "./smoke-close-context.js";
import { openAppHome, openRoomSettings, openSettingsFromSidebar } from "./smoke-open-app.js";
import { authedFetch, freePort, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

const waitUntil = waitEvery(50, 20_000);

{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("settings focus ui smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..", "..", "..");
const tempRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-settings-focus-ui-")));
const home = path.join(tempRoot, "home");
const agentDir = path.join(home, ".exxperts", "agent");
const appRoot = path.join(home, ".exxperts", "app");
const agentsRoot = path.join(appRoot, "personalized-agents");
for (const dir of [agentDir, agentsRoot]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });

const MODEL = { provider: "openai-compatible", model: "room-model" };
const ALDER = "Alder Notes";
const sse = (payload: unknown): string => `data: ${JSON.stringify(payload)}\n\n`;
let asked = 0;
const gateway = http.createServer((req, res) => {
	req.resume();
	req.on("end", () => {
		if (req.method === "POST") asked += 1;
		const base = { id: "cmpl_focus", object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model: MODEL.model };
		res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
		res.write(sse({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: "Done." }, finish_reason: null }] }));
		res.write(sse({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 15, completion_tokens: 1, total_tokens: 16 } }));
		res.end("data: [DONE]\n\n");
	});
});

/** A row's outcome: null when it holds, else what went wrong. */
type RowResult = string | null;
const failures: string[] = [];
async function row(name: string, run: () => Promise<RowResult>): Promise<void> {
	let failed: RowResult;
	try {
		failed = await run();
	} catch (error) {
		failed = error instanceof Error ? error.message.split("\n").slice(0, 4).join(" / ") : String(error);
	}
	if (failed === null) console.log(`  ok  ${name}`);
	else {
		console.log(`  FAIL  ${name}: ${failed}`);
		failures.push(name);
	}
}

const SHORT = 10_000;

const servers: ChildProcessWithoutNullStreams[] = [];
const serverOutput: string[] = [];
try {
	await new Promise<void>((resolve) => gateway.listen(0, "127.0.0.1", resolve));
	const gatewayPort = (gateway.address() as AddressInfo).port;
	const write = (file: string, value: unknown) => fs.writeFileSync(file, JSON.stringify(value, null, 2), { mode: 0o600 });
	write(path.join(agentDir, "models.json"), { providers: { [MODEL.provider]: { name: "Synthetic Gateway", baseUrl: `http://127.0.0.1:${gatewayPort}/v1`, api: "openai-completions", models: [{ id: MODEL.model, name: "Room Model", contextWindow: 200000, maxTokens: 4096 }] } } });
	write(path.join(appRoot, "openai-compatible-ai-profile.json"), { profileId: "openai-compatible", providerId: MODEL.provider, label: "Synthetic Gateway", roomModels: [{ modelId: MODEL.model, label: "Room Model" }], maintenanceModel: MODEL.model });
	write(path.join(agentDir, "auth.json"), { [MODEL.provider]: { type: "api_key", key: "synthetic-focus" } });
	write(path.join(appRoot, "persistent-agent-ai-profile.json"), { profileId: "openai-compatible" });
	const port = await freePort();
	const baseUrl = `http://127.0.0.1:${port}`;
	const server = startSmokeServer({ env: smokeHomeEnv(home, { ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, LOG_LEVEL: process.env.LOG_LEVEL ?? "warn", PORT: String(port) }) as NodeJS.ProcessEnv });
	servers.push(server);
	server.stdout.on("data", (chunk) => serverOutput.push(String(chunk)));
	server.stderr.on("data", (chunk) => serverOutput.push(String(chunk)));
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 60_000);
	const requestJson = async (pathname: string, init?: { method: string; body?: unknown }) => {
		const response = await authedFetch(`${baseUrl}${pathname}`, init ? { method: init.method, headers: { "content-type": "application/json" }, body: JSON.stringify(init.body ?? {}) } : {});
		return { status: response.status, body: (await response.json().catch(() => null)) as any };
	};
	const created = await requestJson("/api/persistent-agents", { method: "POST", body: { displayName: ALDER, userName: "Synthetic User", preferredUserAddress: "Synthetic User" } });
	const roomId = String(created.body?.agent?.id ?? "");
	if (created.status !== 201 || !roomId) throw new Error(`${ALDER} was not made: ${created.status}`);

	const browser = await chromium.launch();
	try {
		const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
		const page = await context.newPage();
		await openAppHome(page, baseUrl);
		await page.locator("aside.rooms-sidebar a.rooms-sidebar-row").first().click();
		const box = page.locator(".workbench:not(.room-frame) .composer-box textarea");
		await box.waitFor({ timeout: SHORT });
		const WORDS = "Not sent yet.";
		const settings = page.locator(".settings-dialog");
		/** Where the keys go: in the last window, in the box, or elsewhere. */
		const keysIn = () => page.evaluate(() => {
			const now = document.activeElement;
			const windows = [...document.querySelectorAll('[aria-modal="true"]')];
			if (windows.length) return windows.at(-1)!.contains(now) ? "the window" : `behind it, in ${now?.tagName}.${now?.className}`;
			return now?.matches(".composer-box textarea") ? "the box" : `${now?.tagName}.${now?.className}`;
		});
		const chord = async (key: string) => page.keyboard.press(`ControlOrMeta+${key}`);
		/** The window opens from the box, takes the keys and keeps them, and gives them back. */
		const holdsTheKeys = async (open: () => Promise<unknown>, shown: typeof settings): Promise<RowResult> => {
			await box.fill(WORDS);
			const before = asked;
			await open();
			await shown.waitFor({ timeout: SHORT });
			await waitUntil(async () => (await keysIn()) === "the window", "the keys are in the window", 3_000).catch(() => undefined);
			const at = await keysIn();
			if (at !== "the window") return `opened, the keys are ${at}`;
			for (let press = 0; press < 40; press++) {
				await page.keyboard.press("Tab");
				const now = await page.evaluate(() => { const one = document.activeElement; return !one || one === document.body || !!one.closest('[aria-modal="true"]') ? null : `${one.tagName}.${one.className}`; });
				if (now) return `${press + 1} Tabs lead behind it, to ${now}`;
			}
			await page.keyboard.press("Escape");
			await shown.waitFor({ state: "detached", timeout: SHORT });
			await waitUntil(async () => (await keysIn()) === "the box", "the box has the keys", 3_000).catch(() => undefined);
			const back = await keysIn();
			if (back !== "the box") return `closed, the keys are in ${back}`;
			const words = await box.inputValue();
			if (words !== WORDS) return `the box holds ${JSON.stringify(words)}`;
			return asked === before ? null : "a message was sent";
		};

		await row("Settings from its keys: they go in, Tab stays in, and the box has them back", () => holdsTheKeys(() => chord("Comma"), settings));
		await row("words typed over Settings and Enter reach nothing behind it", async () => {
			await box.fill(WORDS);
			await box.focus();
			const before = asked;
			await chord("Comma");
			await settings.waitFor({ timeout: SHORT });
			await page.keyboard.type("oops");
			await page.keyboard.press("Enter");
			await page.keyboard.press("Escape");
			if (await settings.count()) await page.keyboard.press("Escape");
			await settings.waitFor({ state: "detached", timeout: SHORT });
			const words = await box.inputValue();
			if (words !== WORDS) return `the box holds ${JSON.stringify(words)}`;
			const mine = await page.locator(".bubble-row.user").count();
			return mine === 0 && asked === before ? null : `${mine} messages were sent`;
		});
		await row("Settings from the sidebar's foot: the keys go in, and back out", async () => {
			await box.fill(WORDS);
			await openSettingsFromSidebar(page);
			await settings.waitFor({ timeout: SHORT });
			await waitUntil(async () => (await keysIn()) === "the window", "the keys are in the window", 3_000).catch(() => undefined);
			const at = await keysIn();
			if (at !== "the window") return `opened, the keys are ${at}`;
			await page.keyboard.press("Escape");
			await settings.waitFor({ state: "detached", timeout: SHORT });
			const back = await page.evaluate(() => { const now = document.activeElement; return !!now && now !== document.body && !!now.closest(".sidebar, .composer-box"); });
			return back ? null : `closed, the keys are in ${await keysIn()}`;
		});
		await row("the browser's Back closes Settings and the room stays; the next one leaves the room", async () => {
			const at = page.url();
			await chord("Comma");
			await settings.waitFor({ timeout: SHORT });
			await page.goBack();
			await settings.waitFor({ state: "detached", timeout: SHORT });
			await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
			if (page.url() !== at || !(await box.isVisible())) return `the page is at ${page.url()}, from ${at}`;
			await page.goBack();
			await page.getByRole("heading", { name: "All rooms", exact: true }).waitFor({ timeout: SHORT });
			await page.goForward();
			await box.waitFor({ timeout: SHORT });
			return null;
		});
		await row("Shortcuts holds the keys the same way", () => holdsTheKeys(() => chord("Slash"), page.locator('[aria-modal="true"]')));
		await row("New room holds the keys, and gives them back", async () => {
			await page.evaluate(() => { location.hash = "#/rooms"; });
			const button = page.getByRole("button", { name: "New room" }).filter({ visible: true }).last();
			await button.click();
			const dialog = page.locator('[aria-modal="true"]');
			await dialog.waitFor({ timeout: SHORT });
			await waitUntil(async () => (await keysIn()) === "the window", "the keys are in the window", 3_000).catch(() => undefined);
			const at = await keysIn();
			if (at !== "the window") return `opened, the keys are ${at}`;
			await page.keyboard.press("Escape");
			await dialog.waitFor({ state: "detached", timeout: SHORT });
			const back = await page.evaluate(() => document.activeElement !== document.body);
			return back ? null : "closed, nothing has the keys";
		});
		await row("in a low window each page of Settings scrolls under its own name, never under the window's cross", async () => {
			await page.setViewportSize({ width: 1000, height: 480 });
			await openSettingsFromSidebar(page);
			const pages = page.locator(".settings-dialog-nav button"), wrong: string[] = [];
			let scrolled = 0;
			for (let at = 0; at < await pages.count(); at++) {
				await pages.nth(at).click();
				await page.waitForTimeout(300);
				const said = await page.evaluate(() => {
					const pane = document.querySelector(".settings-dialog-pane")!;
					pane.scrollTop = 80;
					const head = pane.querySelector(".pane-top")!.getBoundingClientRect(), cross = document.querySelector(".settings-dialog-close")!.getBoundingClientRect();
					return { moved: pane.scrollTop, stays: Math.abs(head.top - pane.getBoundingClientRect().top) < 1 && head.bottom >= cross.bottom };
				});
				if (said.moved > 0) scrolled += 1;
				if (!said.stays) wrong.push((await pages.nth(at).innerText()).trim());
			}
			await page.keyboard.press("Escape");
			await page.setViewportSize({ width: 1280, height: 800 });
			return wrong.length ? `cards run under the cross on ${wrong.join(", ")}` : scrolled < 3 ? `only ${scrolled} pages were long enough to tell` : null;
		});
		await row("a question over a room's settings takes the keys, and gives them back to the settings", async () => {
			await openRoomSettings(page.locator(".persistent-agent-card").first());
			await settings.waitFor({ timeout: SHORT });
			await settings.getByRole("button", { name: "Archive or delete" }).click();
			await settings.getByRole("button", { name: "Delete", exact: true }).click();
			await page.getByRole("alertdialog").waitFor({ timeout: SHORT });
			await waitUntil(async () => (await keysIn()) === "the window", "the keys are in the question", 3_000).catch(() => undefined);
			const at = await keysIn();
			if (at !== "the window") return `asked, the keys are ${at}`;
			await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();
			await page.getByRole("alertdialog").waitFor({ state: "detached", timeout: SHORT });
			await waitUntil(async () => (await keysIn()) === "the window", "the keys are back in the settings", 3_000).catch(() => undefined);
			const back = await keysIn();
			return back === "the window" ? null : `answered, the keys are ${back}`;
		});
		await closeContext(context);
	} finally {
		await closeBrowser(browser);
	}
	if (failures.length) throw new Error(`settings focus ui smoke: ${failures.length} row(s) failed: ${failures.join("; ")}`);
	console.log("settings focus ui smoke: ok");
} catch (error) {
	console.error(serverOutput.join("").slice(-6000));
	throw error;
} finally {
	try { (gateway as any).closeAllConnections?.(); } catch {}
	try { gateway.close(); } catch {}
	for (const server of servers) await stopSmokeServer(server);
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
