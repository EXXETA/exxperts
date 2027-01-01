// What the phone smokes share: a real server with rooms on a scripted model, and a phone paired with it over the remote
// test address, as a person holds it (a phone's screen, touch, and the device's own cookie).
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import type { Browser, BrowserContext, BrowserContextOptions, Page } from "playwright";
import { authedFetch, freePort, putRunWithoutAsking, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, waitForServer, type AuthedFetchInit } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";

export function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

/** Words in the open room's own chat: the sidebar's rows, there on a phone too though unseen, say a room's last answer as well. */
export const inChat = (page: Page, words: string) => page.locator(".workbench:not(.room-frame) .messages:not(.page-left *, .still-picture *)").getByText(words);

/** One answer of the model: words, a tool it calls, or a refusal of the key in words of its own. `hold` keeps it back until the promise ends. */
export type Leg = { say: string; hold?: Promise<unknown> } | { refuse: string; hold?: Promise<unknown> } | { tool: string; args: Record<string, unknown>; hold?: Promise<unknown> };
/** What the model does for a message that holds `when`: one leg after another, each after the tool before it. */
export type Script = { when: string; legs: Leg[] };

const PROVIDER = "fake-gpt";
const MODEL = "gpt-fake";
const textOf = (content: unknown): string => (typeof content === "string" ? content : Array.isArray(content) ? content.map((part: any) => String(part?.text ?? "")).join("") : "");

/** A second loopback address the server can take for its tunnel: another one of 127/8, or ::1 on a Mac, which has no other. */
async function tunnelTestAddress(): Promise<string> {
	return new Promise((resolve) => {
		const probe = net.createServer();
		probe.once("error", () => resolve("::1"));
		probe.listen(0, "127.0.0.2", () => probe.close(() => resolve("127.0.0.2")));
	});
}

export interface PhoneWorld {
	port: number;
	home: string;
	/** The app at the computer, and as the phone reaches it. */
	baseUrl: string;
	phoneUrl: string;
	scripts: Script[];
	/** Every request the model got, as sent. */
	asked: string[];
	output: string[];
	json(pathname: string, init?: AuthedFetchInit & { json?: unknown }): Promise<{ status: number; body: any }>;
	/** A room on the scripted model; with `commands`, one that asks before each command. Its id. */
	room(displayName: string, options?: { commands?: boolean }): Promise<string>;
	/** A link to pair with, as the QR code carries it. */
	pairingLink(): Promise<string>;
	/** The computer's yes to the device that asks now. */
	approve(capability?: "full" | "read-only"): Promise<void>;
	/** A phone's browser, paired unless `paired` is false. */
	phone(browser: Browser, options?: BrowserContextOptions & { paired?: boolean; capability?: "full" | "read-only" }): Promise<{ context: BrowserContext; page: Page }>;
	restart(): Promise<void>;
	close(): Promise<void>;
}

export const PHONE_SCREEN: BrowserContextOptions = {
	viewport: { width: 390, height: 844 },
	deviceScaleFactor: 3,
	hasTouch: true,
	isMobile: true,
	userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1",
};

export async function openPhoneWorld(options: { env?: Record<string, string>; shared?: boolean } = {}): Promise<PhoneWorld> {
	const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-phone-"));
	const home = path.join(tempRoot, "home");
	const appDir = path.join(home, ".exxperts", "app");
	const agentDir = path.join(home, ".exxperts", "agent");
	const agentsRoot = path.join(appDir, "personalized-agents");
	const folder = path.join(home, "Documents");
	for (const dir of [agentsRoot, agentDir, folder]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });

	const scripts: Script[] = [];
	const asked: string[] = [];
	const output: string[] = [];
	const gateway = http.createServer((req, res) => {
		let body = "";
		req.on("data", (chunk) => { body += chunk; });
		req.on("end", async () => {
			if (req.method !== "POST" || !String(req.url ?? "").endsWith("/chat/completions")) return void res.writeHead(404).end();
			asked.push(body);
			const sent = JSON.parse(body) as { messages: any[]; tools?: unknown[] };
			// The room's state travels in a user message of its own, after the person's.
			const lastUser = sent.messages.map((message) => message.role === "user" && !textOf(message.content).startsWith("# Room state")).lastIndexOf(true);
			const words = textOf(sent.messages[lastUser]?.content);
			const script = sent.tools?.length ? scripts.find((one) => words.includes(one.when)) : undefined;
			const done = sent.messages.slice(lastUser + 1).filter((message) => message.role === "tool").length;
			const leg: Leg = script?.legs[done] ?? { say: "Done." };
			await leg.hold;
			if ("refuse" in leg) return void res.writeHead(401, { "content-type": "application/json" }).end(JSON.stringify({ error: { message: leg.refuse, type: "invalid_request_error", code: "invalid_api_key" } }));
			const base = { id: `cmpl_${asked.length}`, object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model: MODEL };
			const sse = (payload: unknown) => { if (!res.destroyed) res.write(`data: ${JSON.stringify(payload)}\n\n`); };
			res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
			if ("tool" in leg) sse({ ...base, choices: [{ index: 0, delta: { role: "assistant", tool_calls: [{ index: 0, id: `call_${asked.length}`, type: "function", function: { name: leg.tool, arguments: JSON.stringify(leg.args) } }] }, finish_reason: null }] });
			else sse({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: leg.say }, finish_reason: null }] });
			sse({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "tool" in leg ? "tool_calls" : "stop" }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } });
			if (!res.destroyed) res.end("data: [DONE]\n\n");
		});
	});
	await new Promise<void>((resolve) => gateway.listen(0, "127.0.0.1", resolve));
	const write = (file: string, value: unknown) => fs.writeFileSync(file, JSON.stringify(value, null, 2), { mode: 0o600 });
	write(path.join(agentDir, "models.json"), { providers: { [PROVIDER]: { name: "Fake GPT", baseUrl: `http://127.0.0.1:${(gateway.address() as AddressInfo).port}/v1`, api: "openai-completions", models: [{ id: MODEL, name: "GPT Fake", input: ["text"], contextWindow: 128000, maxTokens: 16000 }] } } });
	write(path.join(agentDir, "auth.json"), { [PROVIDER]: { type: "api_key", key: "synthetic-phone" } });
	write(path.join(appDir, "custom-ai-profiles.json"), { version: 1, profiles: [{ id: "custom-fake-gpt", providerId: PROVIDER, label: "Fake GPT", roomModels: [MODEL], learnModel: MODEL, reviewMemoryModel: MODEL }] });
	write(path.join(appDir, "persistent-agent-ai-profile.json"), { profileId: "custom-fake-gpt" });

	const address = await tunnelTestAddress();
	const port = await freePort();
	const baseUrl = `http://127.0.0.1:${port}`;
	const phoneUrl = `http://${address.includes(":") ? `[${address}]` : address}:${port}`;
	let server: ChildProcessWithoutNullStreams | undefined;
	const start = async () => {
		server = startSmokeServer({ env: { ...smokeHomeEnv(home, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_REMOTE_TEST_ADDRESS: address, ...options.env }), EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot } as NodeJS.ProcessEnv }, { shared: options.shared });
		server.stdout.on("data", (chunk) => output.push(String(chunk)));
		server.stderr.on("data", (chunk) => output.push(String(chunk)));
		await waitForServer(server, baseUrl, 60_000);
	};
	const json: PhoneWorld["json"] = async (pathname, init = {}) => {
		const { json: value, ...rest } = init;
		const response = await authedFetch(`${baseUrl}${pathname}`, { ...rest, ...(value === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(value) }) });
		const text = await response.text();
		return { status: response.status, body: text ? JSON.parse(text) : null };
	};
	const post = async (pathname: string, value: unknown = {}, method = "POST") => {
		const answer = await json(pathname, { method, json: value });
		assert(answer.status < 300, `${method} ${pathname}: ${answer.status} ${JSON.stringify(answer.body)}`);
		return answer.body;
	};
	await start();
	await post("/api/whats-new/seen");

	const world: PhoneWorld = {
		port, home, baseUrl, phoneUrl, scripts, asked, output, json,
		room: async (displayName, { commands = false } = {}) => {
			const made = await post("/api/persistent-agents", { displayName, userName: "Synthetic User", preferredUserAddress: "Synthetic User" });
			const id = String(made.agent.id ?? made.agent.agentId);
			await post(`/api/persistent-agents/${id}/models`, { conversation: { provider: PROVIDER, model: MODEL } }, "PUT");
			if (commands) {
				await post(`/api/persistent-agents/${id}/workspace-default`, { root: folder, displayLabel: "Documents", workspaceAccessMode: "localFiles", bashEnabled: true }, "PUT");
				assert((await putRunWithoutAsking(`${baseUrl}/api/persistent-agents/${id}/bash-settings`, false)).status === 200, "the room asks before each command");
			}
			return id;
		},
		pairingLink: async () => {
			if (!(await json("/api/remote/status")).body.enabled) await post("/api/remote/enable");
			return String((await post("/api/remote/enroll-code")).url);
		},
		approve: async (capability) => {
			const by = Date.now() + 15_000;
			for (;;) {
				const { pending } = (await json("/api/remote/enroll-pending")).body;
				if (pending.length > 0) return void await post("/api/remote/enroll-approve", { requestId: pending[0].requestId, ...(capability ? { capability } : {}) });
				assert(Date.now() < by, "a device asks to pair");
				await new Promise((resolve) => setTimeout(resolve, 100));
			}
		},
		phone: async (browser, { paired = true, capability, ...screen } = {}) => {
			const context = await browser.newContext({ ...PHONE_SCREEN, ...screen });
			const page = await context.newPage();
			page.on("pageerror", (error) => output.push(`phone page error: ${error.message}`));
			if (paired) {
				const code = new URL(await world.pairingLink()).searchParams.get("code");
				const exchange = await context.request.post(`${phoneUrl}/remote/enroll/exchange`, { data: { code, name: "iPhone (Safari)" } });
				assert(exchange.ok(), `the phone sent its code: ${exchange.status()}`);
				const { requestId } = await exchange.json();
				await world.approve(capability);
				await context.request.get(`${phoneUrl}/remote/enroll/status?requestId=${requestId}`);
			}
			return { context, page };
		},
		restart: async () => {
			if (server) await stopSmokeServer(server);
			await start();
		},
		close: async () => {
			if (server) await stopSmokeServer(server);
			await new Promise((resolve) => { gateway.closeAllConnections(); gateway.close(resolve); });
			fs.rmSync(tempRoot, { recursive: true, force: true });
		},
	};
	return world;
}
