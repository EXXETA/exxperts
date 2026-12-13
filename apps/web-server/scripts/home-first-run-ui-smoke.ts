// All rooms from the first visit, and the sidebar around it, as a person sees
// them. With no rooms and no model, it is one soft welcome block ("Connect AI"
// opens Settings at AI setup) with no New room; a shared server's member is
// asked to go to the admin instead. Once a gateway is saved and no room exists
// yet, Create your first room leads, in the main action's colour; while the
// default for new rooms can't answer, the block asks to choose the AI instead.
// With rooms and no model, New room stays and a line says the rooms can't
// answer, with the way to AI setup. On the desktop the room learns from the
// chat, so the door has no Maintain; a room being deleted says so on its
// greyed way in, on hover. The gear menu stays inside the sidebar on the
// desktop and offers no key chord on a touch screen, and the sidebar's labels
// start at the logo's left edge.
import { type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { authedFetch, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, freePort } from "./smoke-server-process.js";
import { openAppHome, openRoomSettings } from "./smoke-open-app.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

const waitUntil = waitEvery(150);

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

// What a person sees is checked to the end of the run; every miss is listed at once.
const misses: string[] = [];
function check(condition: unknown, message: string): void {
	if (!condition) misses.push(message);
}

{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("home first run ui smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const webServerDir = path.resolve(scriptDir, "..");
const repoRoot = path.resolve(webServerDir, "..", "..");
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-home-first-run-"));
const tempHome = path.join(tempRoot, "home");
const agentsRoot = path.join(tempHome, ".exxperts", "app", "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });

function sse(res: http.ServerResponse, payload: unknown): void {
	res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

// A synthetic OpenAI-compatible gateway: its model list, and one short answer per call.
const gatewayServer = http.createServer((req, res) => {
	let raw = "";
	req.on("data", (chunk) => { raw += chunk; });
	req.on("end", () => {
		if (req.method === "GET" && String(req.url).endsWith("/models")) {
			res.writeHead(200, { "content-type": "application/json" });
			res.end(JSON.stringify({ object: "list", data: [{ id: "quill-70b-instruct", object: "model" }, { id: "atlas-large-2", object: "model" }, { id: "team-default", object: "model" }, { id: "contoso-large", object: "model" }] }));
			return;
		}
		const body = JSON.parse(raw || "{}");
		res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
		const base = { id: "cmpl_1", object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model: body.model };
		sse(res, { ...base, choices: [{ index: 0, delta: { role: "assistant", content: `Answer from ${body.model}.` }, finish_reason: null }] });
		sse(res, { ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } });
		res.write("data: [DONE]\n\n");
		res.end();
	});
});

let server: ChildProcessWithoutNullStreams | undefined;
const serverOutput: string[] = [];
// A provider key in the shell that runs the smoke would connect an AI before the first visit.
const PROVIDER_CREDENTIAL = /_API_KEY$|_OAUTH_TOKEN$|^(COPILOT_GITHUB_TOKEN|GH_TOKEN|GITHUB_TOKEN|HF_TOKEN|GOOGLE_APPLICATION_CREDENTIALS|GOOGLE_CLOUD_PROJECT|GCLOUD_PROJECT|AWS_ACCESS_KEY_ID|AWS_SECRET_ACCESS_KEY|AWS_PROFILE|AWS_BEARER_TOKEN_BEDROCK)$/;
const json = (route: string, method: string, body: unknown) => authedFetch(`${baseUrl}${route}`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

async function openHome(context: BrowserContext): Promise<Page> {
	const page = await context.newPage();
	await openAppHome(page, baseUrl);
	return page;
}

/** Where the sidebar's text edge and each sidebar label's text start, in px. */
async function textEdges(page: Page): Promise<{ edge: number; labels: Array<{ text: string; left: number; boxLeft: number }> }> {
	return page.evaluate(() => {
		const sidebar = document.querySelector(".rooms-sidebar")!;
		const edge = sidebar.getBoundingClientRect().left + parseFloat(getComputedStyle(sidebar).getPropertyValue("--sidebar-text-left"));
		const labels = [...document.querySelectorAll(".product-nav .list-btn")].filter((b) => b.getBoundingClientRect().width > 0).map((b) => {
			const range = document.createRange();
			range.selectNodeContents(b);
			return { text: (b.textContent ?? "").trim(), left: range.getClientRects()[0].left, boxLeft: b.getBoundingClientRect().left };
		});
		return { edge, labels };
	});
}

/** Create your first room's background against the primary action's, as the page draws both. */
async function primaryColors(page: Page): Promise<{ tile: string; primary: string }> {
	// The button takes its colour through a transition: read it once that has run.
	await page.locator(".home-first-room").evaluate((button) => Promise.all(button.getAnimations().map((animation) => animation.finished)).then(() => undefined));
	return page.evaluate(() => {
		const probe = document.createElement("div");
		probe.style.background = "var(--exx-action-primary-bg)";
		document.body.append(probe);
		const primary = getComputedStyle(probe).backgroundColor;
		probe.remove();
		return { tile: getComputedStyle(document.querySelector(".home-first-room")!).backgroundColor, primary };
	});
}
const NEW_ROOM = ".home-new-room, .home-first-room";

/** How the welcome block is drawn: its outline and fill, and its middle against the page's heading's. */
async function welcomeLook(page: Page): Promise<{ border: number; fill: string; middle: number; headingMiddle: number }> {
	return page.evaluate(() => {
		const card = document.querySelector(".home-connect-card")!;
		const style = getComputedStyle(card);
		const [box, heading] = [card.getBoundingClientRect(), document.querySelector(".landing h1")!.getBoundingClientRect()];
		return { border: parseFloat(style.borderTopWidth), fill: style.backgroundColor, middle: +((box.left + box.right) / 2).toFixed(1), headingMiddle: +((heading.left + heading.right) / 2).toFixed(1) };
	});
}

/** Opens the gear menu and says where it sits against the sidebar, and which chord it offers. */
async function gearMenu(page: Page, sidebar: string): Promise<{ inside: boolean; chord: string | null; gearTitle: string }> {
	await page.locator("button.sidebar-config-gear").click();
	const menu = page.locator(".sidebar-config-menu");
	await menu.getByRole("menuitem", { name: "Settings" }).waitFor();
	const result = await page.evaluate((sidebarSelector) => {
		const m = document.querySelector(".sidebar-config-menu")!.getBoundingClientRect();
		const s = document.querySelector(sidebarSelector)!.getBoundingClientRect();
		const kbd = document.querySelector(".sidebar-config-menu .menu-item-kbd");
		return { inside: m.left >= s.left && m.right <= s.right, chord: kbd ? kbd.textContent : null, gearTitle: document.querySelector("button.sidebar-config-gear")!.getAttribute("title") ?? "" };
	}, sidebar);
	await page.keyboard.press("Escape");
	return result;
}

try {
	await new Promise<void>((resolve) => gatewayServer.listen(0, "127.0.0.1", resolve));
	const gatewayPort = (gatewayServer.address() as AddressInfo).port;

	const serverEnv = smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });
	for (const key of Object.keys(serverEnv)) if (PROVIDER_CREDENTIAL.test(key)) delete serverEnv[key];
	server = startSmokeServer({
		env: serverEnv as NodeJS.ProcessEnv,
	});
	server.stdout.on("data", (chunk) => serverOutput.push(String(chunk)));
	server.stderr.on("data", (chunk) => serverOutput.push(String(chunk)));
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "server ready");

	const browser: Browser = await chromium.launch();
	try {
		// 1. No model: connecting comes first, and New room waits for it.
		{
			const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
			const page = await openHome(ctx);
			const card = page.locator(".home-connect-card");
			await card.getByRole("heading", { name: "Connect an AI to get started" }).waitFor({ timeout: 15000 });
			const line = (await card.locator("p").textContent())?.trim();
			assert(line === "Use a subscription you already pay for, an API key, your company's gateway, or a model running on this computer.", `the card names the ways in, got ${JSON.stringify(line)}`);
			check(!(await page.locator(NEW_ROOM).count()), "no New room while nothing can answer");
			check(!(await page.locator(".landing-grid").isVisible()), "no empty Rooms region under the block");
			const look = await welcomeLook(page);
			check(look.border === 0 && look.fill === "rgba(0, 0, 0, 0)", `the block is words on the page, with no outline or fill, got ${JSON.stringify(look)}`);
			check(Math.abs(look.middle - look.headingMiddle) <= 1, `the block stands under the welcome, on its middle, got ${JSON.stringify(look)}`);
			check((await page.getByRole("button").filter({ hasText: /^Connect AI$/ }).count()) === 1, "one Connect AI");
			await card.getByRole("button", { name: "Connect AI" }).click();
			const settings = page.getByRole("dialog", { name: "Settings" });
			await settings.waitFor({ timeout: 10000 });
			await settings.getByRole("button", { name: "Add provider" }).first().waitFor({ timeout: 10000 });
			await ctx.close();
		}

		// 1b. A shared server's member cannot connect one: the card asks for the admin.
		{
			const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
			await ctx.route("**/api/remote/client-context", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ remote: false, capability: "full", sharedServer: true, person: { id: "member-1", name: "Sam", admin: false } }) }));
			const page = await openHome(ctx);
			const card = page.locator(".home-connect-card");
			await card.waitFor({ timeout: 15000 });
			const line = (await card.locator("p").textContent())?.trim();
			assert(line === "Ask your admin to add a model in Settings, AI models.", `a member is sent to the admin, got ${JSON.stringify(line)}`);
			check(!(await card.getByRole("button").count()), "a member has nothing to press: the admin connects the AI");
			const member = await card.evaluate((block) => ({ heading: block.querySelector("h2")!.getBoundingClientRect().toJSON(), sentence: block.querySelector("p")!.getBoundingClientRect().toJSON() }));
			check(member.sentence.top >= member.heading.bottom && Math.abs(member.sentence.x + member.sentence.width / 2 - (member.heading.x + member.heading.width / 2)) <= 1, `a member's sentence sits under the heading, on its middle, got ${JSON.stringify(member)}`);
			check(!(await page.locator(NEW_ROOM).count()), "no New room for a member while nothing can answer");
			await ctx.close();
		}

		// 1b2. A shared server's admin connects the AI: the block offers it.
		{
			const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
			await ctx.route("**/api/remote/client-context", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ remote: false, capability: "full", sharedServer: true, person: { id: "admin-1", name: "Alex", admin: true } }) }));
			const page = await openHome(ctx);
			const card = page.locator(".home-connect-card");
			await card.getByRole("button", { name: "Connect AI" }).waitFor({ timeout: 15000 });
			check((await card.locator("p").textContent())?.trim() === "Add an API key or a gateway in Settings, AI models.", `an admin is told how, got ${JSON.stringify((await card.locator("p").textContent())?.trim())}`);
			await ctx.close();
		}

		// 1c. A paired device sees AI setup read-only: it is offered a look, and told where an AI is connected.
		{
			const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
			await ctx.route("**/api/remote/client-context", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ remote: true, capability: "full", sharedServer: false }) }));
			const page = await openHome(ctx);
			const card = page.locator(".home-connect-card");
			await card.waitFor({ timeout: 15000 });
			check((await card.getByRole("button", { name: "See AI models" }).count()) === 1 && !(await card.getByRole("button", { name: "Connect AI" }).count()), "a paired device is offered a look at AI models, not Connect AI");
			check((await card.locator("p").textContent())?.trim() === "Connect one on the computer this app runs on, in Settings, AI models.", `a paired device is told where an AI is connected, got ${JSON.stringify((await card.locator("p").textContent())?.trim())}`);
			await ctx.close();
		}

		// 2. A gateway saved, no room yet: Create your first room leads.
		const saved = await json("/api/persistent-agent-ai-profiles/gateways", "POST", { label: "Northwind AI gateway", baseUrl: `http://127.0.0.1:${gatewayPort}/v1`, key: "synthetic-gateway-key", roomModels: [{ modelId: "quill-70b-instruct", label: "Quill 70B", contextWindow: 128000 }, { modelId: "atlas-large-2", label: "Atlas Large 2", contextWindow: 200000 }, { modelId: "team-default", contextWindow: 128000 }], maintenanceModel: "atlas-large-2" });
		assert(saved.ok, `the gateway saves, got ${saved.status} ${await saved.text()}`);
		const gateways = await (await authedFetch(`${baseUrl}/api/persistent-agent-ai-profiles/gateways`)).json() as { gateways: Array<{ label: string; providerId: string }> };
		const provider = gateways.gateways.find((g) => g.label === "Northwind AI gateway")!.providerId;
		for (const colorScheme of ["light", "dark"] as const) {
			const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme });
			const page = await openHome(ctx);
			const newRoom = page.getByRole("button", { name: "Create your first room" });
			await newRoom.waitFor({ timeout: 15000 });
			assert(!(await page.locator(".home-connect-card").count()), "the connect card is gone once a model exists");
			assert((await newRoom.getAttribute("class"))?.includes("rs-btn-primary") && await page.getByText("A room is for one project or topic. It remembers what you tell it.").count() === 1, "Create your first room is the primary action, under what a room is");
			const colors = await primaryColors(page);
			check(colors.tile === colors.primary, `in ${colorScheme}, New room wears the primary action's colour, got ${JSON.stringify(colors)}`);
			await ctx.close();
		}

		// 2b. A gateway connected, but the default for new rooms is on a gateway since removed: a new room could not talk, so the block asks to choose the AI.
		const other = await json("/api/persistent-agent-ai-profiles/gateways", "POST", { label: "Contoso gateway", baseUrl: `http://127.0.0.1:${gatewayPort}/v1`, key: "synthetic-contoso-key", roomModels: [{ modelId: "contoso-large", contextWindow: 128000 }], maintenanceModel: "contoso-large" });
		assert(other.ok, `the second gateway saves, got ${other.status}`);
		const contoso = (await (await authedFetch(`${baseUrl}/api/persistent-agent-ai-profiles/gateways`)).json() as { gateways: Array<{ id?: string; label: string; providerId: string }> }).gateways.find((g) => g.label === "Contoso gateway")!;
		assert((await json("/api/ai/defaults", "PUT", { conversation: { provider: contoso.providerId, model: "contoso-large" } })).ok, "the default moves to Contoso");
		assert((await authedFetch(`${baseUrl}/api/persistent-agent-ai-profiles/gateways/${encodeURIComponent(contoso.id ?? contoso.providerId)}`, { method: "DELETE" })).ok, "Contoso is removed");
		const afterRemoval = await (await authedFetch(`${baseUrl}/api/persistent-agent-room/model-status`)).json() as { ready: boolean; providers: Array<{ id: string; ready: boolean }> };
		assert(!afterRemoval.ready && afterRemoval.providers.some((p) => p.id === provider && p.ready), `the default cannot run while Northwind is connected, got ${JSON.stringify({ ready: afterRemoval.ready, providers: afterRemoval.providers.map((p) => [p.id, p.ready]) })}`);
		{
			const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
			const page = await openHome(ctx);
			const card = page.locator(".home-connect-card");
			await card.getByRole("heading", { name: "Choose the AI for your rooms" }).waitFor({ timeout: 15000 });
			check((await card.locator("p").textContent())?.trim() === "The one chosen now can't answer.", `the block says why, got ${JSON.stringify((await card.locator("p").textContent())?.trim())}`);
			check((await card.getByRole("button", { name: "See AI models" }).count()) === 1 && !(await page.getByRole("button", { name: "Connect AI" }).count()), "a connected AI is not asked for again: the block points to AI models");
			check(!(await page.getByText("No AI is connected, so your rooms can't answer.").count()), "Home does not say no AI is connected while one is");
			check(!(await page.locator(NEW_ROOM).count()), "no New room while the default for new rooms cannot run");
			await ctx.close();
		}
		assert((await json("/api/ai/defaults", "PUT", { conversation: { provider, model: "atlas-large-2" } })).ok, "the default moves back to Northwind");

		// 3. Rooms: one talked in, one fresh beside it.
		const made = await json("/api/persistent-agents", "POST", { displayName: "Lisbon Trip", userName: "Synthetic User" });
		assert(made.ok, `the room is made, got ${made.status}`);
		const roomId = (await made.json() as { status?: { id?: string }; agentId?: string }).status?.id ?? "lisbon-trip";
		assert((await json(`/api/persistent-agents/${roomId}/models`, "PUT", { conversation: { provider, model: "quill-70b-instruct" } })).ok, "the room talks on Quill");
		const plain = await json("/api/persistent-agents", "POST", { displayName: "Team Room", userName: "Synthetic User" });
		const plainId = (await plain.json() as { status?: { id?: string } }).status?.id ?? "team-room";
		assert((await json(`/api/persistent-agents/${plainId}/models`, "PUT", { conversation: { provider, model: "team-default" } })).ok, "the second room talks on the unlabelled model");
		{
			const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
			const page = await openHome(ctx);
			const card = page.locator(".persistent-agent-card").filter({ hasText: "Lisbon Trip" });
			await card.getByRole("link").click();
			const composer = page.locator(".composer-box textarea").first();
			await composer.waitFor({ timeout: 20000 });
			await composer.fill("Plan three days in Lisbon.");
			await page.locator("button.send-btn").click();
			await page.getByText("Answer from quill-70b-instruct.").waitFor({ timeout: 20000 });
			await waitUntil(async () => {
				const status = await (await authedFetch(`${baseUrl}/api/persistent-agents/${roomId}/status`)).json() as { runtime?: { activeThreadId?: string } };
				const thread = status.runtime?.activeThreadId;
				if (!thread) return false;
				const text = await (await authedFetch(`${baseUrl}/api/persistent-agents/${roomId}/threads/${thread}`)).text();
				return text.includes("Answer from quill-70b-instruct.");
			}, "the answer is saved");

			// The in-room rail: its gear menu stays inside it, and its list starts on the sidebar's text edge.
			const rail = await gearMenu(page, ".app > .sidebar");
			assert(rail.inside, "the gear menu stays inside the in-room rail");
			const railEdges = await textEdges(page);
			assert(railEdges.labels.length > 0 && railEdges.labels.every((label) => Math.abs(label.left - railEdges.edge) < 1.5), `the rail's list starts on the sidebar's text edge, got ${JSON.stringify(railEdges)}`);
			await ctx.close();
		}
		{
			const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
			const page = await openHome(ctx);
			const card = page.locator(".persistent-agent-card").filter({ hasText: "Lisbon Trip" });
			await card.getByRole("link").waitFor({ timeout: 15000 });

			// On the desktop the room learns from the chat: no Maintain on the door, and no memory line.
			assert(await card.getByRole("button", { name: "Maintain", exact: true }).count() === 0 && await card.locator(".door-memory").count() === 0, "the desktop door has no Maintain and no memory line");

			// Home's sidebar on the desktop: the menu inside, the chord offered, the labels on the sidebar's text edge.
			const home = await gearMenu(page, ".rooms-sidebar");
			assert(home.inside, "the gear menu stays inside the sidebar");
			assert(home.chord === "⌘," || home.chord === "Ctrl+,", `the desktop menu offers the chord, got ${JSON.stringify(home.chord)}`);
			assert(home.gearTitle.endsWith(`(${home.chord})`), `the gear's title names the chord, got ${JSON.stringify(home.gearTitle)}`);
			const edges = await textEdges(page);
			assert(edges.labels.length >= 2 && edges.labels.every((label) => Math.abs(label.left - edges.edge) < 1.5), `the labels start on the sidebar's text edge, got ${JSON.stringify(edges)}`);

			// While Team Room is being deleted (its delete held here), its way in is greyed and says so on hover.
			let releasePurge = (): void => {};
			const purgeHeld = new Promise<void>((resolve) => { releasePurge = resolve; });
			await page.route("**/api/persistent-agents/*/purge", async (route) => { await purgeHeld; await route.continue(); });
			const team = page.locator(".persistent-agent-card").filter({ hasText: "Team Room" });
			await openRoomSettings(team);
			await page.getByRole("button", { name: "Archive or delete" }).click();
			await page.locator(".settings-dialog").getByRole("button", { name: "Delete", exact: true }).click();
			await page.getByRole("alertdialog", { name: "Delete Team Room?" }).getByRole("button", { name: "Delete room", exact: true }).click();
			const wayIn = team.locator(".door-link").first();
			await waitUntil(async () => (await wayIn.getAttribute("title")) === "This room is being deleted.", "the door being deleted says so on its way in");
			check(await wayIn.getAttribute("aria-disabled") === "true", "the door being deleted can't be entered");
			check(await card.getByRole("link").getAttribute("aria-disabled") === null, "the door beside it can still be entered");
			releasePurge();
			await team.waitFor({ state: "detached", timeout: 15000 });
			await ctx.close();
		}

		// 3b. Rooms but no model: New room stays, and a line says the rooms can't answer, with the way to AI setup.
		for (const [role, button] of [[null, "Connect AI"], ["member", "See AI models"]] as const) {
			const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
			await ctx.route("**/api/persistent-agent-room/model-status", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ ready: false, providers: [] }) }));
			if (role) await ctx.route("**/api/remote/client-context", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ remote: false, capability: "full", sharedServer: true, person: { id: "member-1", name: "Sam", admin: false } }) }));
			const page = await openHome(ctx);
			await page.locator(".home-new-room").waitFor({ timeout: 15000 });
			const line = page.locator(".home-resume-status.is-needed");
			await line.waitFor({ timeout: 15000 });
			check((await line.locator("span").textContent())?.trim() === "No AI is connected, so your rooms can't answer." && (await line.getByRole("button", { name: button, exact: true }).count()) === 1, `${role ?? "the desktop"}: the line and its ${button}, got ${JSON.stringify(await line.textContent())}`);
			check(!(await page.locator(".home-connect-card").count()), "no welcome block once rooms exist");
			await ctx.close();
		}

		// 4. The mac app's look keeps its labels on the sidebar's text edge.
		{
			const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36 ExxpertsDesktop/0.14.5" });
			const page = await openHome(ctx);
			await page.locator(".persistent-agent-card").first().waitFor({ timeout: 15000 });
			assert(await page.evaluate(() => document.documentElement.classList.contains("desktop-app-mac")), "the mac app's class is set");
			const edges = await textEdges(page);
			assert(edges.labels.length >= 2 && edges.labels.every((label) => Math.abs(label.left - edges.edge) < 1.5), `the mac app's labels start on the sidebar's text edge, got ${JSON.stringify(edges)}`);
			await ctx.close();
		}

		// 5. A touch screen: the drawer's labels start on the sidebar's text edge too, and the menu offers no chord.
		{
			const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1" });
			const page = await openHome(ctx);
			await page.locator(".persistent-agent-card").first().waitFor({ timeout: 15000 });
			await page.getByRole("button", { name: "Show sidebar" }).first().click();
			// The drawer slides in: its labels are measured once it has stopped.
			await waitUntil(async () => { const at = await textEdges(page); return at.labels.length >= 2 && at.labels.every((label) => Math.abs(label.left - at.edge) < 1.5); }, "the drawer's labels come to the sidebar's text edge").catch(() => undefined);
			const edges = await textEdges(page);
			assert(edges.labels.length >= 2 && edges.labels.every((label) => Math.abs(label.left - edges.edge) < 1.5), `the drawer's labels start on the sidebar's text edge, got ${JSON.stringify(edges)}`);
			const phone = await gearMenu(page, "body");
			assert(phone.chord === null, `a touch screen gets no chord in the menu, got ${JSON.stringify(phone.chord)}`);
			assert(!/Ctrl|⌘/.test(phone.gearTitle), `the gear's title names no chord on a touch screen, got ${JSON.stringify(phone.gearTitle)}`);
			await ctx.close();
		}
	} finally {
		await browser.close();
	}
	assert(misses.length === 0, `Home missed ${misses.length}:\n  ${misses.join("\n  ")}`);
	console.log("home-first-run-ui smoke: ok");
} catch (error) {
	console.error(serverOutput.join("").slice(-6000));
	throw error;
} finally {
	try { (gatewayServer as any).closeAllConnections?.(); } catch {}
	try { gatewayServer.close(); } catch {}
	await stopSmokeServer(server);
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
