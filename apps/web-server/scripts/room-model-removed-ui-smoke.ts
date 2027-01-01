// A room whose gateway or model was removed is never stranded, in the browser:
// it opens with the notice for a model no longer offered, stops dialing, and
// goes on once another model is chosen there; nothing is sent before that, and
// the next message reaches only the model chosen.
// And a message not sent because its gateway was signed out says nothing about
// another gateway: once another gateway's model is chosen and the page is
// loaded again, no notice says that one refused its key.
import { type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { chromium, type Page } from "playwright";
import { authedFetch, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, freePort, waitForServer } from "./smoke-server-process.js";
import { openAppHome } from "./smoke-open-app.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { sendFromBox, waitEvery } from "./smoke-wait.js";

const waitUntil = waitEvery(150);

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

// A machine without Chromium cannot run a browser assertion at all; skip
// whole, the same way remote-settings-readonly-smoke does.
{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("room model removed smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-model-removed-"));
const modelsFile = path.join(tempHome, ".exxperts", "agent", "models.json");
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;

/** Refuses a message holding this, as a key the service doesn't accept. */
const REFUSED_KEY = "[refused key]";
/** Every chat request a gateway got, by the model it was for. */
const asked: string[] = [];
const gateways = http.createServer((req, res) => {
	let raw = "";
	req.on("data", (chunk) => { raw += chunk; });
	req.on("end", () => {
		if (req.method === "GET") {
			res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ object: "list", data: ["first-model", "second-model", "other-model"].map((id) => ({ id, object: "model" })) }));
			return;
		}
		const body = JSON.parse(raw || "{}");
		if ((body.tools ?? []).length > 0) asked.push(String(body.model));
		const lastUser = [...(body.messages ?? [])].reverse().find((message: any) => message?.role === "user");
		if (JSON.stringify(lastUser ?? "").includes(REFUSED_KEY)) {
			res.writeHead(401, { "content-type": "application/json" }).end(JSON.stringify({ error: { message: "Incorrect API key provided", type: "invalid_request_error", code: "invalid_api_key" } }));
			return;
		}
		res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
		const base = { id: "cmpl_smoke", object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model: body.model };
		res.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: `Answer from ${body.model}.` }, finish_reason: null }] })}\n\n`);
		res.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } })}\n\n`);
		res.write("data: [DONE]\n\n");
		res.end();
	});
});

let server: ChildProcessWithoutNullStreams | undefined;
const serverOutput: string[] = [];

async function api(method: string, route: string, body?: unknown): Promise<any> {
	const response = await authedFetch(`${baseUrl}${route}`, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
	const text = await response.text();
	assert(response.ok, `${method} ${route} answered ${response.status}: ${text.slice(0, 300)}`);
	return text ? JSON.parse(text) : {};
}

const gatewayBody = (label: string, models: Array<[string, string]>) => ({
	label,
	baseUrl: `http://127.0.0.1:${(gateways.address() as AddressInfo).port}/v1`,
	roomModels: models.map(([modelId, name]) => ({ modelId, label: name })),
	maintenanceModel: models[0]![0],
	key: "synthetic-gateway-key",
});

/** A new room that has answered once on `lock`'s model. */
async function roomOn(page: Page, displayName: string, lock: { provider: string; model: string }): Promise<string> {
	const id = String((await api("POST", "/api/persistent-agents", { displayName, userName: "Synthetic User", preferredUserAddress: "Synthetic User" })).agent.id);
	await api("PUT", `/api/persistent-agents/${id}/models`, { conversation: lock });
	await openAppHome(page, baseUrl);
	await page.locator(".persistent-agent-card").filter({ hasText: displayName }).getByRole("link").click();
	await say(page, "Hello there.", lock.model);
	return id;
}

async function say(page: Page, text: string, model: string): Promise<void> {
	const before = await page.locator(".messages").getByText(`Answer from ${model}.`).count();
	await page.locator(':is(button[title="Send"], .voice-talk-btn)').first().waitFor({ timeout: 20_000 });
	await page.locator("textarea").first().fill(text);
	await sendFromBox(page);
	await waitUntil(async () => (await page.locator(".messages").getByText(`Answer from ${model}.`).count()) > before, `"${text}" is answered by ${model}`);
}

/** The turn has settled and the conversation holds the answer, so a reload shows it. */
async function settled(id: string): Promise<void> {
	await waitUntil(async () => (await api("GET", `/api/persistent-agents/${id}/status`)).activeThread?.inFlight !== true, "the room has no turn in flight");
}

const notice = (page: Page) => page.locator(".workbench:not(.room-frame) .room-model-notice");

async function chooseFromNotice(page: Page, option: RegExp): Promise<void> {
	await notice(page).getByRole("button", { name: /^Use / }).waitFor({ timeout: 10_000 });
	await page.locator(".composer-under-controls").getByRole("button").first().click();
	const panel = page.getByRole("dialog", { name: "Model and effort" });
	await panel.waitFor({ timeout: 10_000 });
	await panel.getByRole("option", { name: option }).first().click();
	await notice(page).waitFor({ state: "detached", timeout: 15_000 });
	if (await panel.count()) await page.keyboard.press("Escape");
	await panel.waitFor({ state: "detached", timeout: 10_000 });
}

try {
	await new Promise<void>((resolve) => gateways.listen(0, "127.0.0.1", resolve));
	server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV }) as NodeJS.ProcessEnv, stdio: ["ignore", "pipe", "pipe"] });
	server.stdout.on("data", (chunk) => serverOutput.push(String(chunk)));
	server.stderr.on("data", (chunk) => serverOutput.push(String(chunk)));
	await waitForServer(server, baseUrl, { tries: 100 });

	const testhaus = (await api("POST", "/api/persistent-agent-ai-profiles/gateways", gatewayBody("Testhaus", [["first-model", "First Model"], ["second-model", "Second Model"]]))).gateway;
	const other = (await api("POST", "/api/persistent-agent-ai-profiles/gateways", gatewayBody("Otherhaus", [["other-model", "Other Model"]]))).gateway;
	const providerOf = (gateway: any): string => String(gateway.providerId ?? gateway.id);

	const browser = await chromium.launch();
	try {
		const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
		const roomDials: string[] = [];
		page.on("websocket", (ws) => { if (ws.url().includes("persistentAgentId=")) roomDials.push(ws.url()); });

		// --- A gateway signed out, then another gateway's model chosen.
		const keyRoom = await roomOn(page, "Key room", { provider: providerOf(testhaus), model: "first-model" });
		await settled(keyRoom);
		await api("POST", "/api/auth/logout", { provider: providerOf(testhaus) });
		await page.locator("textarea").first().fill("Sent while signed out.");
		await sendFromBox(page);
		const notSent = page.locator("[data-queued-id][data-not-sent]").filter({ hasText: "Sent while signed out." });
		await notSent.waitFor({ timeout: 20_000 });
		await notice(page).waitFor({ timeout: 20_000 });
		assert((await notice(page).innerText()).includes("Testhaus"), `the notice names the gateway signed out, got ${JSON.stringify(await notice(page).innerText())}`);
		await chooseFromNotice(page, /Other Model/);
		await page.reload();
		await page.locator(':is(button[title="Send"], .voice-talk-btn)').first().waitFor({ timeout: 20_000 });
		await notSent.waitFor({ timeout: 20_000 });
		assert((await notice(page).count()) === 0 && (await page.getByText(/did not accept the saved key|has no key saved/).count()) === 0, `after another gateway's model is chosen, nothing says it refused its key, got ${JSON.stringify(await notice(page).allInnerTexts())}`);
		await say(page, "On the other one.", "other-model");
		assert(!asked.slice(1).includes("first-model"), `only the model chosen is asked, got ${JSON.stringify(asked)}`);
		console.log("  ok  a gateway signed out is not blamed on the gateway chosen after it");
		await api("POST", "/api/auth/api-key", { provider: providerOf(testhaus), key: "synthetic-gateway-key" });

		// --- A key refused once, then answers on that same key: the notice goes, and stays gone after a reload.
		await page.locator("textarea").first().fill(`Once ${REFUSED_KEY}`);
		await sendFromBox(page);
		await notice(page).waitFor({ timeout: 20_000 });
		assert((await notice(page).innerText()).includes("Otherhaus did not accept the saved key."), `the refused key is named, got ${JSON.stringify(await notice(page).innerText())}`);
		await settled(keyRoom);
		await say(page, "A normal one.", "other-model");
		await settled(keyRoom);
		await waitUntil(async () => (await notice(page).count()) === 0, "the notice is gone once an answer came through");
		await page.reload();
		await page.locator(':is(button[title="Send"], .voice-talk-btn)').first().waitFor({ timeout: 20_000 });
		await page.locator("[data-queued-id][data-not-sent]").filter({ hasText: "Once" }).waitFor({ timeout: 20_000 });
		assert((await notice(page).count()) === 0, `a reload doesn't bring it back, got ${JSON.stringify(await notice(page).allInnerTexts())}`);
		console.log("  ok  the notice of a refused key goes once an answer came through");

		// --- A model removed from its gateway, and a whole gateway removed: with the room closed, and with it open.
		for (const [name, model, open] of [["Model gone", "second-model", false], ["Gateway gone", "first-model", false], ["Model gone open", "second-model", true], ["Gateway gone open", "first-model", true]] as const) {
			const both: Array<[string, string]> = [["first-model", "First Model"], ["second-model", "Second Model"]];
			const haus = (await api("POST", "/api/persistent-agent-ai-profiles/gateways", gatewayBody(name, both))).gateway;
			const id = await roomOn(page, name, { provider: providerOf(haus), model });
			await settled(id);
			if (!open) await page.goto("about:blank");
			const route = `/api/persistent-agent-ai-profiles/gateways/${encodeURIComponent(haus.id)}`;
			if (model === "second-model") await api("PUT", route, gatewayBody(name, both.slice(0, 1)));
			else await api("DELETE", route);
			const askedBefore = asked.length;
			if (open) {
				await page.locator("textarea").first().fill("After the removal.");
				await sendFromBox(page);
			} else {
				await openAppHome(page, baseUrl);
				await page.locator(".persistent-agent-card").filter({ hasText: name }).getByRole("link").click();
			}
			await notice(page).waitFor({ timeout: 20_000 });
			const words = await notice(page).innerText();
			assert(words.includes("is no longer offered."), `${name}: the room says its model is no longer offered, got ${JSON.stringify(words)}`);
			const control = await page.locator(".composer-under-controls").first().innerText();
			assert(control.includes(words.split(" is no longer offered")[0]), `${name}: the model control names the model as the notice does, got ${JSON.stringify([words, control])}`);
			assert((await page.getByText(/failed to create session|model not found/).count()) === 0, `${name}: no raw error shows`);
			assert((await page.getByText(/Reconnecting/).count()) === 0 && (await page.getByRole("button", { name: "Reconnect" }).count()) === 0, `${name}: nothing says Reconnecting`);
			const dials = roomDials.length;
			assert(dials > 0, `${name}: the room's connections are counted`);
			await page.waitForTimeout(4000);
			assert(roomDials.length === dials, `${name}: the room stops dialing, got ${roomDials.length - dials} more dials`);
			assert(asked.length === askedBefore, `${name}: nothing is asked before a model is chosen, got ${JSON.stringify(asked.slice(askedBefore))}`);
			if (open) assert((await page.locator("[data-queued-id][data-not-sent]").filter({ hasText: "After the removal." }).count()) === 1, `${name}: the message shows not sent, kept`);
			await chooseFromNotice(page, /Other Model/);
			await say(page, "Going on.", "other-model");
			assert(asked.slice(askedBefore).every((each) => each === "other-model"), `${name}: the next message goes only to the model chosen, got ${JSON.stringify(asked.slice(askedBefore))}`);
			await settled(id);
			console.log(`  ok  ${name}: the room says so, and goes on with the model chosen there`);
		}
		// --- The models' file can't be read for a moment: the open room goes on, for nothing was removed.
		{
			const id = await roomOn(page, "File broken", { provider: providerOf(other), model: "other-model" });
			await settled(id);
			const kept = fs.readFileSync(modelsFile, "utf8");
			fs.writeFileSync(modelsFile, "{ not finished");
			try {
				await say(page, "While the file is broken.", "other-model");
			} finally {
				fs.writeFileSync(modelsFile, kept);
			}
			assert((await notice(page).count()) === 0, `nothing says the model is gone, got ${JSON.stringify(await notice(page).allInnerTexts())}`);
			console.log("  ok  a models' file that can't be read is not a removed model");
		}
		assert(providerOf(other) !== providerOf(testhaus), "the two gateways are told apart");
		// --- No AI is left: the room says that and leads to connecting one. The same one again, and it goes on.
		{
			const id = await roomOn(page, "Nothing left", { provider: providerOf(other), model: "other-model" });
			await settled(id);
			for (const gateway of (await api("GET", "/api/persistent-agent-ai-profiles/gateways")).gateways) await api("DELETE", `/api/persistent-agent-ai-profiles/gateways/${encodeURIComponent(gateway.id)}`);
			await page.reload();
			await notice(page).filter({ hasText: "No AI is connected, so this room can't answer." }).waitFor({ timeout: 20_000 });
			assert((await notice(page).getByRole("button", { name: "Choose another model" }).count()) === 0, "with nothing to choose from, no choice is offered");
			await notice(page).getByRole("button", { name: "Connect AI" }).click();
			await page.getByRole("dialog").getByRole("button", { name: "Connect AI" }).first().waitFor({ timeout: 10_000 });
			await api("POST", "/api/persistent-agent-ai-profiles/gateways", gatewayBody("Otherhaus", [["other-model", "Other Model"]]));
			await page.reload();
			await page.keyboard.press("Escape");
			await say(page, "And on again.", "other-model");
			assert((await notice(page).count()) === 0, "the notice is gone");
			console.log("  ok  with no AI left the room leads to connecting one, and the same one again brings it back");
		}
	} finally {
		await browser.close();
	}
	console.log("room-model-removed smoke: ok");
} catch (error) {
	console.error(serverOutput.join("").replace(/token=\S+/g, "token=…").slice(-5000));
	throw error;
} finally {
	gateways.closeAllConnections();
	gateways.close();
	await stopSmokeServer(server);
	fs.rmSync(tempHome, { recursive: true, force: true });
}
