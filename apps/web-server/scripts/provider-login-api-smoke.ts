import { type ChildProcessWithoutNullStreams } from "node:child_process";
import { authedFetch, freePort, type AuthedFetchInit, SMOKE_AUTH_HEADERS, SMOKE_SERVER_AUTH_ENV, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

// A key in the shell counts as set up, and its provider would be listed.
for (const name of Object.keys(process.env)) if (/(_API_KEY|_TOKEN)$/.test(name)) delete process.env[name];

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-provider-login-api-"));
const tempHome = path.join(tempRoot, "home");
const tempAgentRuntimeRoot = path.join(tempHome, ".exxperts", "agent");
fs.mkdirSync(tempHome, { recursive: true, mode: 0o700 });

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const webServerDir = path.resolve(scriptDir, "..");
const repoRoot = path.resolve(webServerDir, "..", "..");
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;
const serverOutput: string[] = [];
let server: ChildProcessWithoutNullStreams | null = null;

// The providers people are offered a sign-in or a key for; a company's gateway has its own button.
const OFFERED = ["anthropic", "anthropic-api-key", "github-copilot", "google", "mistral", "openai", "openai-codex", "openrouter"];

// Groq's stand-in: every model on it answers with its name.
const groqEndpoint = http.createServer((req, res) => {
	let raw = "";
	req.on("data", (chunk) => { raw += chunk; });
	req.on("end", () => {
		const model = String(JSON.parse(raw || "{}").model);
		const chunk = (delta: unknown, finish: string | null) => `data: ${JSON.stringify({ id: "c1", object: "chat.completion.chunk", created: 1, model, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
		res.writeHead(200, { "content-type": "text/event-stream" });
		res.end(`${chunk({ role: "assistant", content: `Answer from ${model}.` }, null)}${chunk({}, "stop")}data: [DONE]\n\n`);
	});
});

const offeredIds = async (): Promise<string[]> => (await requestJson("/api/auth/providers")).body.providers.map((provider: any) => provider.id).sort();

const WebSocketImpl: any = (await import("ws")).default;

/** Sends a message in a room and gives the room's answer, or what it said instead. */
async function answerIn(agentId: string, conversationId: string): Promise<string> {
	await requestJson(`/api/persistent-agents/${agentId}/threads/${conversationId}`, { method: "PUT", body: JSON.stringify({ state: "active", origin: "home", items: [] }) });
	const frames: any[] = [];
	const socket = new WebSocketImpl(`ws://127.0.0.1:${port}/ws?persistentAgentId=${agentId}&conversationId=${conversationId}`, { headers: { ...SMOKE_AUTH_HEADERS } });
	socket.on("message", (data: unknown) => frames.push(JSON.parse(String(data))));
	const until = async (test: () => boolean) => { for (const end = Date.now() + 20000; !test() && Date.now() < end;) await new Promise((resolve) => setTimeout(resolve, 50)); };
	await until(() => frames.some((frame) => frame.type === "ready"));
	socket.send(JSON.stringify({ type: "prompt", text: "A question." }));
	await until(() => frames.some((frame) => JSON.stringify(frame).includes("Answer from")));
	socket.close();
	return frames.map((frame) => JSON.stringify(frame)).find((frame) => frame.includes("Answer from")) ?? JSON.stringify(frames.slice(-3));
}

async function requestJson(pathname: string, init: AuthedFetchInit = {}): Promise<{ status: number; body: any }> {
	const response = await authedFetch(`${baseUrl}${pathname}`, {
		...init,
		headers: {
			...(init.body ? { "content-type": "application/json" } : {}),
			...(init.headers ?? {}),
		},
	});
	const text = await response.text();
	return { status: response.status, body: text ? JSON.parse(text) : null };
}

try {
	await new Promise<void>((resolve) => groqEndpoint.listen(0, "127.0.0.1", resolve));
	fs.mkdirSync(tempAgentRuntimeRoot, { recursive: true, mode: 0o700 });
	fs.writeFileSync(path.join(tempAgentRuntimeRoot, "models.json"), JSON.stringify({ providers: { groq: { baseUrl: `http://127.0.0.1:${(groqEndpoint.address() as AddressInfo).port}` } } }), { mode: 0o600 });
	server = startSmokeServer({
		env: {
			...process.env,
			HOME: tempHome,
			USERPROFILE: tempHome,
			PORT: String(port),
			...SMOKE_SERVER_AUTH_ENV,
			EXXETA_HOME: repoRoot,
			EXXPERTS_CODING_AGENT_DIR: tempAgentRuntimeRoot,
		},
	}) as ChildProcessWithoutNullStreams;
	server.stdout.on("data", (chunk) => serverOutput.push(String(chunk)));
	server.stderr.on("data", (chunk) => serverOutput.push(String(chunk)));
	// This smoke prints no server output of its own, so a failed start carries it.
	await waitForServer(server, baseUrl, 20000).catch((error: Error) => {
		throw new Error(`${error.message}: ${serverOutput.join("")}`);
	});

	// --- login provider catalog -------------------------------------------
	const catalog = await requestJson("/api/auth/providers");
	assert(catalog.status === 200, `providers catalog should respond, got ${catalog.status}`);
	const providers: any[] = catalog.body?.providers ?? [];
	assert(providers.map((provider) => provider.id).sort().join() === OFFERED.join(), `with nothing set up, the list holds only the providers people are offered, got ${providers.map((provider) => provider.id).join(", ")}`);
	console.log("  ok  with nothing set up, only the offered providers are listed");

	// --- api-key sign-in ----------------------------------------------------
	const badProvider = await requestJson("/api/auth/api-key", { method: "POST", body: JSON.stringify({ provider: "openai-codex", key: "sk-test" }) });
	assert(badProvider.status === 400, "oauth-only provider must reject api-key sign-in");
	const missingKey = await requestJson("/api/auth/api-key", { method: "POST", body: JSON.stringify({ provider: "groq", key: "  " }) });
	assert(missingKey.status === 400, "empty key must be rejected");
	const saved = await requestJson("/api/auth/api-key", { method: "POST", body: JSON.stringify({ provider: "groq", key: "gsk-test-key" }) });
	assert(saved.status === 200 && saved.body?.ok === true, `api-key save should succeed, got ${saved.status}: ${JSON.stringify(saved.body)}`);
	assert(!JSON.stringify(saved.body).includes("gsk-test-key"), "api-key response must not echo the key");
	const authFile = path.join(tempAgentRuntimeRoot, "auth.json");
	assert(fs.existsSync(authFile), "auth.json should exist after api-key save");
	const afterSave = await requestJson("/api/auth/providers");
	assert(afterSave.body.providers.find((provider: any) => provider.id === "groq")?.configured === true, "groq should be configured after api-key save");
	assert((await offeredIds()).join() === [...OFFERED, "groq"].sort().join(), `a key for a provider that is not offered adds that one alone, got ${(await offeredIds()).join(", ")}`);
	// The same for a cloud no pasted key can reach by itself.
	assert((await requestJson("/api/auth/api-key", { method: "POST", body: JSON.stringify({ provider: "amazon-bedrock", key: "bedrock-test-key" }) })).status === 200, "saving the Bedrock key");
	assert((await offeredIds()).includes("amazon-bedrock"), "Amazon Bedrock is listed while its key is saved");
	assert((await requestJson("/api/auth/api-key/amazon-bedrock", { method: "DELETE" })).status === 200, "removing the Bedrock key");
	assert(!(await offeredIds()).includes("amazon-bedrock"), "Amazon Bedrock is gone from the list once its key is removed");
	console.log("  ok  a saved key keeps its provider listed, and removing it takes it off");
	const overview = await requestJson("/api/auth/status");
	assert(overview.body.providers.some((provider: any) => provider.id === "groq" && provider.configured), "auth overview should surface the newly configured provider");
	assert(overview.body.providers.find((provider: any) => provider.id === "groq")?.signedInWithOAuth === false, "a provider signed in with a key is not signed in with OAuth");
	// A subscription credential in the store reads as signed in with OAuth
	// (its row offers "Sign in again"); the store is put back right after.
	{
		const stored = fs.readFileSync(authFile, "utf8");
		fs.writeFileSync(authFile, JSON.stringify({ ...JSON.parse(stored), "openai-codex": { type: "oauth", access: "smoke-access", refresh: "smoke-refresh", expires: Date.now() + 3_600_000 }, anthropic: { type: "claude_code", billed: true } }), { mode: 0o600 });
		const withOAuth = await requestJson("/api/auth/status");
		fs.writeFileSync(authFile, stored, { mode: 0o600 });
		const stands = (id: string) => withOAuth.body.providers.find((provider: any) => provider.id === id);
		assert(stands("openai-codex")?.signedInWithOAuth === true && !stands("openai-codex").billed, "a stored subscription sign-in reads as signed in with OAuth");
		assert(stands("anthropic")?.signedInWithOAuth === true && stands("anthropic").billed === true && stands("anthropic").configured === true, `Claude Code counts as signed in, and a login that bills says so, got ${JSON.stringify(stands("anthropic"))}`);
	}

	// --- model catalog for the configure step -------------------------------
	const noProvider = await requestJson("/api/persistent-agent-ai-profiles/model-catalog");
	assert(noProvider.status === 400, "model catalog should require a provider");
	const unknownProvider = await requestJson("/api/persistent-agent-ai-profiles/model-catalog?provider=not-a-provider");
	assert(unknownProvider.status === 404, "unknown provider should 404");
	const groqCatalog = await requestJson("/api/persistent-agent-ai-profiles/model-catalog?provider=groq");
	assert(groqCatalog.status === 200 && Array.isArray(groqCatalog.body?.models) && groqCatalog.body.models.length > 0, "groq model catalog should list models");
	const suggested = String(groqCatalog.body.suggested ?? "");
	assert(suggested, "model catalog should propose a suggested default");
	assert(groqCatalog.body.models.some((model: any) => model.id === suggested && model.suggestedDefault), "suggested default should be flagged in the model list");
	const groqModelIds: string[] = groqCatalog.body.models.map((model: any) => String(model.id));

	// --- custom profile CRUD -------------------------------------------------
	const reservedGateway = await requestJson("/api/persistent-agent-ai-profiles/custom", {
		method: "PUT",
		body: JSON.stringify({ providerId: "openai-compatible", roomModels: ["x"], learnModel: "x" }),
	});
	assert(reservedGateway.status === 400, "gateway provider must be rejected for custom profiles");
	// The Claude and ChatGPT profiles carry no custom model list: their room list
	// is the curated one.
	const reservedBuiltIn = await requestJson("/api/persistent-agent-ai-profiles/custom", {
		method: "PUT",
		body: JSON.stringify({ providerId: "anthropic", roomModels: ["claude-opus-4-8"], learnModel: "claude-opus-4-8" }),
	});
	assert(reservedBuiltIn.status === 400, `a built-in provider must be rejected for custom profiles, got ${reservedBuiltIn.status}`);
	const curated = await requestJson("/api/persistent-agent-ai-profile");
	const curatedAnthropic = curated.body?.profiles?.find((profile: any) => profile.id === "anthropic");
	const curatedRoomModels: number = curatedAnthropic?.processes?.persistentRoom?.models?.length;
	assert(curated.status === 200 && typeof curatedRoomModels === "number" && curatedRoomModels > 1, `the curated Claude catalog should be readable, got ${curated.status}: ${JSON.stringify(curatedRoomModels)}`);
	assert(curatedAnthropic.kind === "builtin" && !("maintenanceModels" in curatedAnthropic) && !("overridden" in curatedAnthropic), "a built-in row carries no Memorize and Review choice of its own (the defaults for new rooms hold it)");
	const badModel = await requestJson("/api/persistent-agent-ai-profiles/custom", {
		method: "PUT",
		body: JSON.stringify({ providerId: "groq", roomModels: ["definitely-not-a-model"], learnModel: suggested }),
	});
	assert(badModel.status === 400, "unknown model ids must be rejected");
	const secondModel = groqModelIds.find((id) => id !== suggested) ?? suggested;
	const upserted = await requestJson("/api/persistent-agent-ai-profiles/custom", {
		method: "PUT",
		body: JSON.stringify({ providerId: "groq", label: "Groq", roomModels: [suggested, secondModel], learnModel: suggested }),
	});
	assert(upserted.status === 200, `custom profile upsert should succeed, got ${upserted.status}: ${JSON.stringify(upserted.body)}`);
	const customDiag = upserted.body.profiles.find((profile: any) => profile.id === "custom-groq");
	assert(customDiag, "custom-groq should appear in profile diagnostics");
	assert(customDiag.kind === "custom", "custom profile should be flagged custom");
	assert(customDiag.processes?.structuralReview?.model?.model === suggested && customDiag.processes?.absorb?.model?.model === suggested, `a custom provider's one memory model runs Memorize and Review, got ${JSON.stringify(customDiag.processes)}`);
	assert(customDiag.ready === true, `custom-groq should be ready with a stored key, issues: ${JSON.stringify(customDiag.issues)}`);
	const builtIn = upserted.body.profiles.find((profile: any) => profile.id === "anthropic");
	assert(builtIn && builtIn.kind === "builtin", "built-in profiles must not be flagged custom");
	assert(Array.isArray(upserted.body.customProfiles?.errors) && upserted.body.customProfiles.errors.length === 0, "custom profile load errors should be empty");

	// --- activate the custom profile and check room model gating -------------
	const activated = await requestJson("/api/persistent-agent-ai-profile", { method: "PUT", body: JSON.stringify({ profileId: "custom-groq" }) });
	assert(activated.status === 200 && activated.body.activeProfileId === "custom-groq", `custom profile should activate, got ${activated.status}`);
	const modelStatus = await requestJson("/api/persistent-agent-room/model-status");
	const roomModels: any[] = modelStatus.body?.roomModels ?? [];
	assert(roomModels.length === new Set([suggested, secondModel]).size, `room model options should mirror the approved catalog, got ${JSON.stringify(roomModels)}`);
	assert(roomModels.every((option) => option.provider === "groq"), "room model options should all come from the custom provider");
	const approve = await requestJson("/api/ai/defaults", { method: "PUT", body: JSON.stringify({ conversation: { provider: "groq", model: suggested } }) });
	assert(approve.status === 200, `approved model selection should succeed, got ${approve.status}: ${JSON.stringify(approve.body)}`);
	const room = await requestJson("/api/persistent-agents", { method: "POST", body: JSON.stringify({ displayName: "Groq Room", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }) });
	assert(room.status === 201, `the room is made, got ${room.status} ${JSON.stringify(room.body)}`);
	const answer = await answerIn(room.body.agent.id, "c_groq_0001");
	assert(answer.includes(`Answer from ${suggested}.`), `a room on a provider that is not offered keeps answering on it, got ${answer.slice(0, 600)}`);
	console.log("  ok  a room on a provider that is not offered keeps answering on it");
	const unapprovedId = groqModelIds.find((id) => id !== suggested && id !== secondModel);
	if (unapprovedId) {
		const rejected = await requestJson("/api/ai/defaults", { method: "PUT", body: JSON.stringify({ conversation: { provider: "groq", model: unapprovedId } }) });
		assert(rejected.status === 400, `unapproved model must be rejected by the gate, got ${rejected.status}`);
	}

	// --- delete + logout ------------------------------------------------------
	const deleteMissing = await requestJson("/api/persistent-agent-ai-profiles/custom/custom-xai", { method: "DELETE" });
	assert(deleteMissing.status === 404, "deleting a missing custom profile should 404");
	const deleteBuiltIn = await requestJson("/api/persistent-agent-ai-profiles/custom/anthropic", { method: "DELETE" });
	assert(deleteBuiltIn.status === 400, "deleting a built-in profile must be rejected");
	// Sign-out works standalone for API-key providers before removal.
	const logout = await requestJson("/api/auth/logout", { method: "POST", body: JSON.stringify({ provider: "groq" }) });
	assert(logout.status === 200 && logout.body?.ok === true, `api-key provider logout should succeed, got ${logout.status}`);
	const afterLogout = await requestJson("/api/auth/providers");
	assert(afterLogout.body.providers.find((provider: any) => provider.id === "groq")?.configured === false, "signed out with its models still approved, groq stays listed, so its key can be added again");
	const resaved = await requestJson("/api/auth/api-key", { method: "POST", body: JSON.stringify({ provider: "groq", key: "gsk-test-key" }) });
	assert(resaved.status === 200, "re-saving the key should succeed");
	const deleted = await requestJson("/api/persistent-agent-ai-profiles/custom/custom-groq", { method: "DELETE" });
	assert(deleted.status === 200, `custom profile delete should succeed, got ${deleted.status}`);
	assert(deleted.body.activeProfileId !== "custom-groq", "active profile should fall back after deleting the active custom profile");
	assert(!deleted.body.profiles.some((profile: any) => profile.id === "custom-groq"), "deleted profile should disappear from diagnostics");
	// Removing the provider also drops its stored credential.
	const afterDelete = await requestJson("/api/auth/providers");
	assert(afterDelete.body.providers.map((provider: any) => provider.id).sort().join() === OFFERED.join(), "once its provider is removed, groq is gone from the list");
	console.log("  ok  a removed provider that is not offered is gone from the list");

	// --- a shared server ------------------------------------------------------
	const sharedHome = path.join(tempRoot, "shared-home");
	const sharedAgentDir = path.join(sharedHome, ".exxperts", "agent");
	fs.mkdirSync(sharedAgentDir, { recursive: true, mode: 0o700 });
	Object.assign(process.env, { HOME: sharedHome, USERPROFILE: sharedHome, EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: sharedAgentDir, EXXETA_PERSISTENT_AGENTS_ROOT: path.join(sharedHome, ".exxperts", "app", "personalized-agents") });
	// The app's state follows these before HOME: left set, the removal would write into the profile they name.
	delete process.env.EXXPERTS_DATA_DIR;
	delete process.env.EXXPERTS_STATE_HOME;
	const { registerServerHooks } = await import("../src/server-hooks.js");
	registerServerHooks({});
	await import("../src/provider-auth-routes.js");
	const { app, AUTH_HEADER_NAME, AUTH_TOKEN } = await import("../src/server-app.js");
	const headers = { [AUTH_HEADER_NAME]: AUTH_TOKEN };
	const sharedIds = async (): Promise<string[]> => (await app.inject({ url: "/api/auth/providers", headers })).json().providers.map((provider: any) => provider.id).sort();
	const SHARED_OFFERED = ["anthropic-api-key", "google", "mistral", "openai", "openrouter"];
	assert((await sharedIds()).join() === SHARED_OFFERED.join(), `a shared server with nothing set up lists only the offered providers that take a key, got ${(await sharedIds()).join(", ")}`);
	fs.writeFileSync(path.join(sharedAgentDir, "auth.json"), JSON.stringify({ groq: { type: "api_key", key: "gsk-test-key" } }), { mode: 0o600 });
	assert((await sharedIds()).join() === [...SHARED_OFFERED, "groq"].sort().join(), `on a shared server a saved key adds its provider alone, got ${(await sharedIds()).join(", ")}`);
	assert((await app.inject({ method: "DELETE", url: "/api/auth/api-key/groq", headers })).statusCode === 200, "removing the key on a shared server");
	assert((await sharedIds()).join() === SHARED_OFFERED.join(), "on a shared server a provider that is not offered is gone once its key is removed");
	const plan = await app.inject({ method: "POST", url: "/api/auth/login", headers, payload: { provider: "anthropic" } });
	assert(plan.statusCode >= 400, `a shared server starts no Claude plan: it is one person's, got ${plan.statusCode} ${plan.body}`);
	await app.close();
	console.log("  ok  a shared server lists the same offered providers without subscriptions, and keeps one with a saved key until it is removed");

	console.log("provider login API smoke passed");
} finally {
	await stopSmokeServer(server);
	groqEndpoint.close();
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
