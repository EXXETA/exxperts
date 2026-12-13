// Remote settings render read-only: on a device whose client-context probe
// says remote, every settings section must show its facts plus one honest
// line, and none of the local-only controls (sign-in, add provider, gateway
// edit, web search saves, connector admin, skill upload, remote admin) may
// render. The server's remote route policy is the truth this rendering
// mirrors; here the probe response is intercepted in the page so the real
// tunnel is not needed. Loopback rendering is asserted too, so the gate can
// never fail closed on the computer itself.
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { CONNECTOR_WORDS, lineText } from "../../web-ui/src/connector-rows.js";
import { authedFetch, SMOKE_AUTH_TOKEN, SMOKE_SERVER_AUTH_ENV, SMOKE_SERVER_SPAWN_TREE_OPTIONS, stopSmokeServer, freePort, waitForServer } from "./smoke-server-process.js";
import { clickSidebarGear, closeSidebarDrawer } from "./smoke-open-app.js";

const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-remote-readonly-"));
process.env.HOME = tempHome;
process.env.USERPROFILE = tempHome;

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const webServerDir = path.resolve(scriptDir, "..");
// The connector's address below, which answers 404 to everything; listening before the server's port is chosen, so it never takes that one.
const notFound = http.createServer((_req, res) => { res.writeHead(404).end(); });
await new Promise<void>((resolve) => notFound.listen(0, "127.0.0.1", resolve));
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

// A signed-in profile so the AI setup section renders rows, not the empty card.
const agentDir = path.join(tempHome, ".exxperts", "agent");
fs.mkdirSync(agentDir, { recursive: true, mode: 0o700 });
fs.writeFileSync(path.join(agentDir, "auth.json"), JSON.stringify({ "openai-codex": { type: "api_key", key: "sk-smoke" } }), { mode: 0o600 });
// One added web connector whose last check found no address there, so on
// the computer its row offers Change address. Its address answers 404 to
// everything: the computer checks it again when Connectors opens, and that
// check finds the same, whether it ends before the page is read or after.
fs.writeFileSync(path.join(agentDir, "mcp.json"), JSON.stringify({ mcpServers: { "readonly-notes": { url: `http://127.0.0.1:${(notFound.address() as AddressInfo).port}/mcp`, displayName: "Readonly notes" } } }));
fs.writeFileSync(path.join(agentDir, "mcp-connector-checks.json"), JSON.stringify({ schemaVersion: 1, checks: { "readonly-notes": { at: Date.now(), ok: false, httpStatus: 404, error: "HTTP 404" } } }));

let server: ChildProcessWithoutNullStreams | null = null;

// What a connector's page changes with: fixes, Change address, Check connection, a sign-in step, Remove.
const PAGE_WAYS = ".connector-slot-btn, .pane-check-link, .connector-way, .rs-btn-danger, .connector-edit-input, .connector-remove-group";
const SECTIONS: Array<{ tab: string; honest: string; absent: string[] }> = [
	{
		tab: "AI models",
		honest: "Providers and gateways are set up on the computer itself.",
		// No radio: providers are rows, and the defaults for new rooms choose the models.
		absent: [".ai-profile-signin", ".ai-profile-menu-btn", ".add-provider-toggle", '[role="radio"]', ".ai-profile-radio", ".room-model-pick:not(:disabled)"],
	},
	{
		tab: "General",
		honest: "Web search is set up on the computer itself.",
		absent: ['input[type="checkbox"]', 'input[type="radio"]', "select"],
	},
	{
		tab: "Connectors",
		honest: "Connectors are set up and signed in on the computer itself.",
		absent: [".connector-item-slot button", ".pane-head-actions button", ".connector-dir-search", ".connector-dir-row button"],
	},
	{
		tab: "Skills",
		honest: "Skills are uploaded and edited on the computer itself.",
		absent: [".pane-head-actions button"],
	},
];

// Environments without an installed Chromium (the Linux Docker gate sets
// EXXETA_SKIP_BROWSER_INSTALL=1) cannot run a browser assertion at all; skip
// whole, the same way fetch-url-extraction-smoke does.
{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("remote settings read-only smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

try {
	server = spawn("npx", ["tsx", "src/index.ts"], {
		shell: process.platform === "win32",
		...SMOKE_SERVER_SPAWN_TREE_OPTIONS,
		cwd: webServerDir,
		env: { ...process.env, PORT: String(port), ...SMOKE_SERVER_AUTH_ENV },
		stdio: ["ignore", "pipe", "pipe"],
	}) as unknown as ChildProcessWithoutNullStreams;
	await waitForServer(server, baseUrl, { tries: 100 });
	// One room, so All rooms shows one door, whose gear opens Room settings.
	const created = await authedFetch(`${baseUrl}/api/persistent-agents`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ displayName: "Readonly Room", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }) });
	assert(created.ok, `room create failed: ${created.status}`);

	const browser = await chromium.launch();
	try {
		// Remote read-only device: the probe is intercepted in the page.
		const remoteCtx = await browser.newContext({ viewport: { width: 393, height: 852 } });
		const page = await remoteCtx.newPage();
		await page.route("**/api/remote/client-context", (route) =>
			route.fulfill({ contentType: "application/json", body: JSON.stringify({ remote: true, capability: "read-only" }) }));
		await page.goto(`${baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/rooms`);
		await page.waitForLoadState("networkidle");
		const dismiss = page.locator(".whats-new-close");
		if (await dismiss.count()) await dismiss.click();
		await clickSidebarGear(page);
		await page.locator(".sidebar-config-menu button, .sidebar-config-menu a").filter({ hasText: /Settings/ }).first().click();
		await page.waitForSelector(".settings-overlay", { timeout: 10000 });

		// The Phone access section is not offered to remote devices at all
		// (the shell drops it); its in-page gate is unreachable depth.
		const remoteTab = await page.locator(".settings-dialog-nav button").filter({ hasText: "Phone access" }).count();
		assert(remoteTab === 0, "Phone access tab must be absent on a remote device");

		for (const section of SECTIONS) {
			await page.locator(".settings-dialog-nav button").filter({ hasText: section.tab }).first().click();
			await page.waitForTimeout(700);
			const honestCount = await page.locator(".settings-overlay").getByText(section.honest, { exact: true }).count();
			assert(honestCount === 1, `${section.tab}: expected exactly one honest line, saw ${honestCount}`);
			for (const selector of section.absent) {
				const count = await page.locator(`.settings-overlay ${selector}`).count();
				assert(count === 0, `${section.tab}: local-only control still renders remotely (${selector}, ${count} found)`);
			}
			if (section.tab === "Connectors") {
				// The row is there and opens its page, but the page offers no way to change it:
				// no fix, Change address, Check connection, sign-in step or Remove.
				const rows = page.locator(".settings-overlay .connector-item");
				assert((await rows.count()) === 1, `Connectors: expected the one added connector's row, saw ${await rows.count()}`);
				await rows.first().locator(".connector-item-hit").click();
				await page.locator(".settings-overlay .connector-page").waitFor({ timeout: 10000 });
				await page.locator(".settings-overlay .connector-status-words").getByText(lineText(CONNECTOR_WORDS.wentWrong.addressNotFound, true), { exact: true }).waitFor({ timeout: 10000 });
				const ways = await page.locator(".settings-overlay .connector-page").locator(PAGE_WAYS).count();
				assert(ways === 0, `Connectors: a connector's page offers a change remotely (${ways} found)`);
				await page.locator(".settings-overlay .connector-page-back").click();
				await page.locator(".settings-overlay .connector-list").waitFor({ timeout: 10000 });
			}
			const back = page.locator(".settings-dialog-back");
			if (await back.count()) await back.click();
			await page.waitForTimeout(200);
		}
		// AI setup renders the defaults for new rooms, read-only.
		await page.locator(".settings-dialog-nav button").filter({ hasText: "AI models" }).first().click();
		await page.waitForTimeout(700);
		// The desktop's one default row, Conversation: a room there has one model.
		const defaultRows = await page.locator(".settings-overlay .ai-defaults-group .room-model-row .settings-row-label").allInnerTexts();
		assert(JSON.stringify(defaultRows) === JSON.stringify(["Conversation"]), `AI models: expected the one Conversation default row, saw ${JSON.stringify(defaultRows)}`);
		const defaultPickers = await page.locator(".settings-overlay .ai-defaults-group .room-model-pick").count();
		assert(defaultPickers === 1, `AI models: expected the default room model's row alone (the Memory model is a shared server's), saw ${defaultPickers}`);
		await page.keyboard.press("Escape");
		await page.waitForTimeout(300);
		if (await page.locator(".settings-overlay").count()) {
			await page.locator(".settings-dialog-close").first().click();
			await page.waitForTimeout(300);
		}

		// A room's settings are on its door, on a read-only device too: the Model pane's picker is disabled.
		// The gear opened the phone's drawer; the person closes it to reach the card.
		await closeSidebarDrawer(page);
		await page.locator(".persistent-agent-card").first().getByRole("button", { name: "Room settings" }).click({ timeout: 10000 });
		await page.locator(".settings-dialog-nav-item").filter({ hasText: /^General$/ }).first().click();
		await page.waitForSelector(".settings-dialog .room-model-section", { timeout: 10000 });
		const modelPane = page.locator(".settings-dialog .room-model-section");
		assert(await modelPane.isVisible(), "Room settings shows the model");
		assert((await page.locator(".settings-dialog-pane .room-settings-section:not([hidden]) > .pane-top .pane-head h2").first().innerText()).trim() === "General", "the page opened is General, where the model is");
		// On the desktop a room has one model: General's one Model row.
		const paneRows = await modelPane.locator(".room-model-row .settings-row-label").allInnerTexts();
		assert(JSON.stringify(paneRows) === JSON.stringify(["Model"]), `Model part: expected the one Model row, saw ${JSON.stringify(paneRows)}`);
		const pickers = await modelPane.locator(".room-model-pick").count();
		assert(pickers === 1, `Model part: expected one picker, saw ${pickers}`);
		assert((await modelPane.locator(".room-model-pick:not(:disabled)").count()) === 0, "Model pane: a picker is enabled on a read-only device");
		// A client-context answer still on its way through the stand-in when the page closes is dropped, not thrown.
		await page.unrouteAll({ behavior: "ignoreErrors" });
		await remoteCtx.close();

		// Loopback: the same tabs stay operable (the gate must fail open).
		const localCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
		const localPage = await localCtx.newPage();
		await localPage.goto(`${baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/rooms`);
		await localPage.waitForLoadState("networkidle");
		const localDismiss = localPage.locator(".whats-new-close");
		if (await localDismiss.count()) await localDismiss.click();
		await clickSidebarGear(localPage);
		await localPage.locator(".sidebar-config-menu button, .sidebar-config-menu a").filter({ hasText: /Settings/ }).first().click();
		await localPage.waitForSelector(".settings-overlay", { timeout: 10000 });
		await localPage.locator(".settings-dialog-nav button").filter({ hasText: "AI models" }).first().click();
		await localPage.waitForTimeout(700);
		assert((await localPage.locator(".add-provider-toggle").count()) === 1, "loopback: Add another provider must render");
		assert((await localPage.locator(".settings-overlay").getByText(SECTIONS[0].honest, { exact: true }).count()) === 0, "loopback: the remote honest line must not render");
		await localPage.locator(".settings-dialog-nav button").filter({ hasText: "Connectors" }).first().click();
		// On the computer itself the failed connector's row offers its fix.
		await localPage.locator(".settings-overlay .connector-item-slot button").waitFor({ timeout: 10000 });
		// And its page offers the changes the remote page leaves out.
		await localPage.locator(".settings-overlay .connector-item-hit").first().click();
		await localPage.locator(".settings-overlay .connector-status-words").getByText(lineText(CONNECTOR_WORDS.wentWrong.addressNotFound, false), { exact: true }).waitFor({ timeout: 10000 });
		assert((await localPage.locator(".settings-overlay .connector-page .pane-check-link").count()) === 1, "loopback: Check connection must follow the words");
		const localWays = await localPage.locator(".settings-overlay .connector-page").locator(PAGE_WAYS).count();
		assert(localWays > 0, "loopback: a connector's page offers its changes");
		await localPage.locator(".settings-overlay .connector-page-back").click();
		assert((await localPage.locator(".settings-overlay .pane-head-actions button").count()) === 1, "loopback: the Connectors title-row button must render");
		await localCtx.close();
		// Loopback Remote access with a tunnel found and remote access off: the
		// Tunnel row says what the phone needs and claims nothing about who can
		// reach this computer (a shared tailnet reaches it too).
		const tunnelCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
		await tunnelCtx.route("**/api/remote/status", (route) =>
			route.fulfill({ contentType: "application/json", body: JSON.stringify({ enabled: false, address: null, port, tunnelAddress: "100.64.0.1", scheme: null, dnsName: null, tlsFallbackReason: null, degradedReason: null, stateFile: "absent", keepAwake: true }) }));
		const tunnelPage = await tunnelCtx.newPage();
		await tunnelPage.goto(`${baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/rooms`);
		await tunnelPage.waitForLoadState("networkidle");
		const tunnelDismiss = tunnelPage.locator(".whats-new-close");
		if (await tunnelDismiss.count()) await tunnelDismiss.click();
		await clickSidebarGear(tunnelPage);
		await tunnelPage.locator(".sidebar-config-menu button, .sidebar-config-menu a").filter({ hasText: /Settings/ }).first().click();
		await tunnelPage.waitForSelector(".settings-overlay", { timeout: 10000 });
		await tunnelPage.locator(".settings-dialog-nav button").filter({ hasText: "Phone access" }).first().click();
		await tunnelPage.waitForSelector(".settings-overlay .workspaces-tool-switch", { timeout: 10000 });
		// The new look's words; the old look keeps "Found. Your phone needs Tailscale on too, signed in to the same account as this computer."
		const tunnelLine = "Ready. Your phone needs it too, with the same account.";
		const tunnelLineCount = await tunnelPage.locator(".settings-overlay").getByText(tunnelLine, { exact: true }).count();
		assert(tunnelLineCount === 1, `loopback Remote access: expected the Tunnel row's sentence once, saw ${tunnelLineCount}`);
		assert((await tunnelPage.locator(".settings-overlay").getByText(/Only devices signed in to your Tailscale account/).count()) === 0, "loopback Remote access: the Tunnel row must not claim who can reach this computer");
		await tunnelCtx.close();
	} finally {
		await browser.close();
	}

	console.log("remote-settings-readonly smoke: ok");
} finally {
	await stopSmokeServer(server);
	notFound.close();
	fs.rmSync(tempHome, { recursive: true, force: true });
}
