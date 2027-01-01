// Search the model runs on its provider's own infrastructure, and the one
// collision that makes it dangerous.
//
// A ChatGPT plan calls its server-side tool web_search, which is
// also the name of the room's own tool. Sending both in one request asks one
// name to mean two things, and the provider is entitled to refuse the whole
// call. So the rule is: exactly one web_search reaches the wire. This proves
// the rule from both ends, the declaration that gets added and the client tool
// that gets taken away, for each provider that offers it and for the ones that
// do not.
//
// No live API calls: the payload transform is the seam, and the seam is a pure
// function over the request body the provider layer just built.
//
// Run: node scripts/run-smokes.mjs native-provider-search

import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "..", "..", "..");
const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-native-provider-search-"));
const agentDir = path.join(tempHome, ".exxperts", "agent");
const agentsRoot = path.join(tempHome, ".exxperts", "app", "personalized-agents");
process.env.HOME = tempHome;
process.env.USERPROFILE = tempHome;
process.env.EXXPERTS_CODING_AGENT_DIR = agentDir;
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = agentsRoot;
process.env.EXXETA_HOME = repoRoot;
delete process.env.EXXETA_SEARCH_PROVIDER;
delete process.env.EXXETA_SEARCH_BASE_URL;
for (const key of ["ANTHROPIC_API_KEY", "ANTHROPIC_OAUTH_TOKEN", "OPENAI_API_KEY", "EXXETA_AI_API_KEY"]) delete process.env[key];
fs.mkdirSync(agentDir, { recursive: true, mode: 0o700 });
fs.mkdirSync(agentsRoot, { recursive: true, mode: 0o700 });

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

const appDir = path.join(tempHome, ".exxperts", "app");
const configPath = path.join(appDir, "web-search.json");
fs.mkdirSync(appDir, { recursive: true, mode: 0o700 });

function setProviderSearch(value: boolean | undefined): void {
	const document = { provider: "duckduckgo", ...(value === undefined ? {} : { providerSearch: value }) };
	fs.writeFileSync(configPath, JSON.stringify(document), { mode: 0o600 });
}

/** The client tool as the room registers it, in each provider's own shape. */
const CLIENT_WEB_SEARCH_ANTHROPIC = { name: "web_search", description: "Search the public web.", input_schema: { type: "object" } };
const CLIENT_WEB_SEARCH_CODEX = { type: "function", name: "web_search", description: "Search the public web.", parameters: { type: "object" } };
const CLIENT_FETCH_URL_CODEX = { type: "function", name: "fetch_url", description: "Open a page.", parameters: { type: "object" } };
const CLIENT_FETCH_URL = { name: "fetch_url", description: "Open a page.", input_schema: { type: "object" } };

function toolNames(payload: any): string[] {
	return (payload.tools ?? []).map((tool: any) => tool.name ?? tool.type);
}

function writeJson(file: string, value: unknown): void {
	fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
	fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
}

// One shortest-legal answer per dialect. Neither says anything interesting;
// the request is the whole point, the response only has to let the turn end.
const codexStream = (item: Record<string, unknown>, steps: Array<Record<string, unknown>>) => [
	{ type: "response.created", response: { id: "resp_stub" } },
	...steps,
	{ type: "response.output_item.done", output_index: 0, item },
	{ type: "response.completed", response: { id: "resp_stub", status: "completed", usage: { input_tokens: 5, output_tokens: 1, total_tokens: 6, input_tokens_details: { cached_tokens: 0 } } } },
].map((event) => `data: ${JSON.stringify(event)}\n\n`).join("");
const CODEX_STREAM = codexStream({ type: "message", id: "msg_stub", role: "assistant", status: "completed", content: [{ type: "output_text", text: "ok", annotations: [] }] }, [
	{ type: "response.output_item.added", output_index: 0, item: { type: "message", id: "msg_stub", role: "assistant", status: "in_progress", content: [] } },
	{ type: "response.content_part.added", output_index: 0, content_index: 0, item_id: "msg_stub", part: { type: "output_text", text: "", annotations: [] } },
	{ type: "response.output_text.delta", output_index: 0, content_index: 0, item_id: "msg_stub", delta: "ok" },
]);

/** ChatGPT's own search, and its answer with the page it cites. */
const CITED = { type: "message", id: "msg_found", role: "assistant", status: "completed", content: [{ type: "output_text", text: "Ferries go hourly.", annotations: [{ type: "url_citation", start_index: 0, end_index: 17, url: "https://ferries.example/times", title: "Timetable" }] }] };
const CODEX_SEARCH_STREAM = codexStream(CITED, [
	{ type: "response.output_item.added", output_index: 0, item: { type: "web_search_call", id: "ws_1", status: "in_progress" } },
	{ type: "response.output_item.done", output_index: 0, item: { type: "web_search_call", id: "ws_1", status: "completed", action: { type: "search", query: "ferries" } } },
	{ type: "response.output_item.added", output_index: 1, item: { ...CITED, status: "in_progress", content: [] } },
	{ type: "response.content_part.added", output_index: 1, content_index: 0, item_id: CITED.id, part: { type: "output_text", text: "", annotations: [] } },
	{ type: "response.output_text.delta", output_index: 1, content_index: 0, item_id: CITED.id, delta: "Ferries go hourly." },
]);

const COMPLETIONS_STREAM = [
	`data: ${JSON.stringify({ id: "chatcmpl-stub", object: "chat.completion.chunk", choices: [{ index: 0, delta: { role: "assistant", content: "ok" }, finish_reason: null }] })}\n\n`,
	`data: ${JSON.stringify({ id: "chatcmpl-stub", object: "chat.completion.chunk", choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 5, completion_tokens: 1, prompt_tokens_details: { cached_tokens: 0 }, completion_tokens_details: { reasoning_tokens: 0 } } })}\n\n`,
	"data: [DONE]\n\n",
].join("");

/** A tool call, so the agent loop has to come back for a second round trip. */
const codexCall = (name: string, args: string, at = 1) => {
	const call = { type: "function_call", id: `fc_${at}`, call_id: `call_${at}`, name };
	return codexStream({ ...call, arguments: args, status: "completed" }, [
		{ type: "response.output_item.added", output_index: 0, item: { ...call, arguments: "", status: "in_progress" } },
		{ type: "response.function_call_arguments.delta", output_index: 0, item_id: call.id, delta: args },
		{ type: "response.function_call_arguments.done", output_index: 0, item_id: call.id, arguments: args },
	]);
};
const CODEX_TOOL_CALL_STREAM = codexCall("fetch_url", '{"url":"https://example.invalid/x"}');
// A ChatGPT sign-in as the runtime reads it: a token carrying an account id.
const base64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64").replace(/=+$/, "");
const CODEX_TOKEN = `${base64({ alg: "none" })}.${base64({ "https://api.openai.com/auth": { chatgpt_account_id: "synthetic-account" } })}.synthetic`;
const CHATGPT = { provider: "openai-codex", model: "gpt-6.1-sol" };

/** Every request body that reached a provider endpoint, newest last. */
const captured: Array<{ path: string; body: any; headers: http.IncomingHttpHeaders }> = [];
/**
 * Scripted answers for the next ChatGPT requests, and a hook that runs when
 * each one arrives. Lets a test change the world mid-turn, between two round
 * trips of the same turn, which is the only moment the turn-consistency rule
 * can actually be observed.
 */
const codexScript: Array<{ stream: string; onRequest?: () => void }> = [];

function startStubProvider(): Promise<{ port: number; close: () => Promise<void> }> {
	const server = http.createServer((req, res) => {
		// The runtime tries a WebSocket first and then the plain request, which is the one read here.
		if (req.method !== "POST") { res.writeHead(426); res.end(); return; }
		let raw = "";
		req.on("data", (chunk) => { raw += chunk; });
		req.on("end", () => {
			let body: any = null;
			try { body = JSON.parse(raw); } catch {}
			captured.push({ path: req.url ?? "", body, headers: req.headers });
			const codex = (req.url ?? "").includes("/codex/");
			const scripted = codex ? codexScript.shift() : undefined;
			scripted?.onRequest?.();
			res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
			res.end(scripted ? scripted.stream : codex ? CODEX_STREAM : COMPLETIONS_STREAM);
		});
	});
	return new Promise((resolve) => {
		server.listen(0, "127.0.0.1", () => {
			const port = (server.address() as any).port as number;
			resolve({ port, close: () => new Promise<void>((done) => server.close(() => done())) });
		});
	});
}

/**
 * Drives real background runs, which is one of the two places the conditional
 * registration lives, and reads the request that actually left.
 */
async function runRoomTurnChecks(): Promise<void> {
	const stub = await startStubProvider();
	let roomIdForLiveCheck = "";
	try {
		// A built-in provider id redirected at a local endpoint: the registry
		// applies a provider baseUrl override to that provider's built-in models,
		// so this is the real ChatGPT path pointed somewhere safe.
		writeJson(path.join(agentDir, "models.json"), {
			providers: {
				"openai-codex": { baseUrl: `http://127.0.0.1:${stub.port}` },
				"openai-compatible": {
					name: "Synthetic Gateway",
					baseUrl: `http://127.0.0.1:${stub.port}/gateway/v1`,
					api: "openai-completions",
					models: [{ id: "gateway-model", name: "Gateway Model", contextWindow: 128000, maxTokens: 4096 }],
				},
			},
		});
		writeJson(path.join(agentDir, "auth.json"), {
			"openai-codex": { type: "api_key", key: CODEX_TOKEN },
			"openai-compatible": { type: "api_key", key: "synthetic-gateway-key" },
		});
		const productAppDir = path.join(tempHome, ".exxperts", "app");
		writeJson(path.join(productAppDir, "openai-compatible-ai-profile.json"), {
			profileId: "openai-compatible", providerId: "openai-compatible", label: "Synthetic Gateway",
			roomModels: [{ modelId: "gateway-model" }], maintenanceModel: "gateway-model",
		});

		const persistentAgents = await import("../src/persistent-agents.js");
		const { writePersistentAgentAiProfileState } = await import("../src/persistent-agent-ai-profile-state.js");
		const { executePersistentRoomBackgroundPrompt } = await import("../src/persistent-room-background-execution.js");
		writePersistentAgentAiProfileState("chatgpt-codex");
		const room = persistentAgents.createPersistentAgentFromScaffoldInput({
			displayName: "Search Room", userName: "Tester", preferredUserAddress: "Tester",
		});
		const roomId = (room as any).id ?? (room as any).agent?.id;
		assert(roomId, `the smoke needs a room to run turns in, got ${JSON.stringify(room)}`);

		let turn = 0;
		async function runTurn(model: { provider: string; model: string }): Promise<any> {
			turn += 1;
			const before = captured.length;
			await executePersistentRoomBackgroundPrompt({
				roomId,
				target: { kind: "fresh-thread", model },
				prompt: "What happened today?",
				executionId: `native-search-smoke-${turn}`,
				cwd: tempHome,
				agentDir,
			} as any);
			assert(captured.length > before, `turn ${turn} never reached the stub provider`);
			return captured[before].body;
		}

		// (a) Provider search on, ChatGPT room: the declaration is on the request
		// and the room's own tool is nowhere near it.
		setProviderSearch(true);
		const chatOn = await runTurn(CHATGPT);
		// If a refactor ever stops these turns from reaching a provider at all,
		// the tool assertions below would pass over an empty request and prove
		// nothing. Pin the surface they landed on.
		assert(captured[captured.length - 1].path === "/codex/responses", `the ChatGPT turn must reach the Responses endpoint, got ${captured[captured.length - 1].path}`);
		assert(Array.isArray(chatOn.input) && chatOn.input.length > 0, `and carry a real conversation, got ${JSON.stringify(Object.keys(chatOn))}`);
		assert(chatOn.tools?.some((tool: any) => tool.type === "web_search"), `a ChatGPT room must declare the provider's search, got ${JSON.stringify(toolNames(chatOn))}`);
		assert(!chatOn.tools?.some((tool: any) => tool.type === "function" && tool.name === "web_search"), `the room's own web_search must not be registered alongside it, got ${JSON.stringify(toolNames(chatOn))}`);
		assert(chatOn.tools?.some((tool: any) => tool.name === "fetch_url"), `fetch_url must survive, got ${JSON.stringify(toolNames(chatOn))}`);

		// (b) Same room, next turn, toggle off. Nothing restarted between these
		// two lines, which is the whole point of reading the setting per turn.
		setProviderSearch(false);
		const chatOff = await runTurn(CHATGPT);
		assert(!chatOff.tools?.some((tool: any) => tool.type === "web_search"), `turning it off must stop the declaration, got ${JSON.stringify(toolNames(chatOff))}`);
		assert(chatOff.tools?.some((tool: any) => tool.type === "function" && tool.name === "web_search"), `with provider search off the room's own web_search comes back, got ${JSON.stringify(toolNames(chatOff))}`);

		// (a2) A turn is one turn. Which web_search a session offers is decided
		// when it binds, so a save landing between two round trips of the SAME
		// turn must not change the rules underneath it: the second request has
		// to look like the first, or the turn would finish with a tool the model
		// was never told about, or with neither tool at all.
		setProviderSearch(true);
		writePersistentAgentAiProfileState("chatgpt-codex");
		codexScript.length = 0;
		codexScript.push({
			// First round trip asks for a tool, which guarantees a second one.
			stream: CODEX_TOOL_CALL_STREAM,
			// The setting changes while the turn is in flight.
			onRequest: () => setProviderSearch(false),
		});
		codexScript.push({ stream: CODEX_STREAM });
		const beforeMidTurn = captured.length;
		await executePersistentRoomBackgroundPrompt({
			roomId,
			target: { kind: "fresh-thread", model: CHATGPT },
			prompt: "Look something up.",
			executionId: "native-search-smoke-midturn",
			cwd: tempHome,
			agentDir,
		} as any);
		const midTurnRequests = captured.slice(beforeMidTurn).filter((request) => request.path === "/codex/responses");
		assert(midTurnRequests.length >= 2, `the mid-turn check needs a multi-round-trip turn, got ${midTurnRequests.length} requests`);
		for (const [roundTrip, request] of midTurnRequests.entries()) {
			assert(
				request.body.tools?.some((tool: any) => tool.type === "web_search"),
				`round trip ${roundTrip + 1} must run under the rule the turn started with, got ${JSON.stringify(toolNames(request.body))}`,
			);
			assert(
				!request.body.tools?.some((tool: any) => tool.type === "function" && tool.name === "web_search"),
				`round trip ${roundTrip + 1} must not gain the local tool mid-turn, got ${JSON.stringify(toolNames(request.body))}`,
			);
		}
		codexScript.length = 0;

		// (d) A gateway room is never touched, either way.
		setProviderSearch(true);
		writePersistentAgentAiProfileState("openai-compatible");
		const gateway = await runTurn({ provider: "openai-compatible", model: "gateway-model" });
		assert(!JSON.stringify(gateway.tools ?? []).includes('"type":"web_search"'), `a gateway must never get the provider's declaration, got ${JSON.stringify(toolNames(gateway))}`);
		assert(gateway.tools?.some((tool: any) => (tool.function?.name ?? tool.name) === "web_search"), `a gateway room keeps the app's own web_search, got ${JSON.stringify(toolNames(gateway))}`);

		// Nothing is streaming when nothing is running. The browser marks an
		// answer mid-flight and clears the mark with a debounced save that can be
		// dropped, which used to leave a finished answer marked streaming on disk
		// forever. That is not cosmetic: the restored-context reader treats a
		// streaming assistant item as unfinished and leaves it out, so a room
		// resumes without the answer it just gave.
		const streamThreadId = "native-search-streaming";
		const streamItems = [
			{ kind: "user", id: "u-stream", text: "ask" },
			{ kind: "assistant", id: "a-stream", text: "a whole answer", streaming: true },
			// A tool call in flight when the turn was stopped is the same problem
			// in a different field: its result event never arrives, so it spins
			// forever in the room and is read back later as a live call.
			{ kind: "tool", id: "t-stream", name: "fetch_url", args: { url: "https://example.invalid" }, status: "running" },
		];
		const roomModel = CHATGPT;
		// Thread writes are gated on the active profile approving the model, and
		// the gateway case above left the gateway profile active.
		writePersistentAgentAiProfileState("chatgpt-codex");
		// The thread has to exist and be the room's active one before a turn can
		// begin against it.
		persistentAgents.writePersistentAgentThread(roomId, streamThreadId, {
			state: "active", origin: "home", model: roomModel, items: [streamItems[0]],
		} as any);
		persistentAgents.beginPersistentAgentTurn(roomId, streamThreadId, { turnId: "turn-stream" });
		const midTurn = persistentAgents.writePersistentAgentThread(roomId, streamThreadId, {
			state: "active", origin: "home", model: roomModel, items: streamItems,
		} as any);
		// While the turn IS running the mark is the truth, and a reload uses it to
		// draw the caret in the right place.
		assert((midTurn.thread.items as any[]).find((item) => item?.id === "a-stream")?.streaming === true,
			"a save during a running turn keeps the streaming mark");
		assert((midTurn.thread.items as any[]).find((item) => item?.id === "t-stream")?.status === "running",
			"and a tool call that really is in flight keeps saying so");
		persistentAgents.finishPersistentAgentTurn(roomId, streamThreadId, { turnId: "turn-stream", terminalReason: "completed" });
		const settled = persistentAgents.writePersistentAgentThread(roomId, streamThreadId, {
			state: "active", origin: "home", model: roomModel, items: streamItems,
		} as any);
		const settledAssistant = (settled.thread.items as any[]).find((item) => item?.id === "a-stream");
		assert(settledAssistant?.streaming === undefined, `a settled turn must not persist a streaming mark, got ${JSON.stringify(settledAssistant)}`);
		assert(settledAssistant?.text === "a whole answer", "and must keep everything else about the item");
		const settledTool = (settled.thread.items as any[]).find((item) => item?.id === "t-stream");
		assert(settledTool?.status === "stopped",
			`a tool call left running by a stopped turn must settle, got ${JSON.stringify(settledTool)}`);
		assert(settledTool?.name === "fetch_url" && settledTool?.args?.url === "https://example.invalid",
			"and must keep everything else about the call");
		const { buildPersistentRoomRestoredLiveThreadContext } = await import("../src/persistent-room-resume-context.js");
		const restored = buildPersistentRoomRestoredLiveThreadContext(settled.thread.items as any);
		assert(String(restored?.block ?? "").includes("a whole answer"),
			`the answer must be visible to the room that resumes, got ${JSON.stringify(restored)}`);
		assert(restored?.metadata.eligibleItemCount === 2,
			`and must count as a finished message, got ${JSON.stringify(restored?.metadata)}`);

		// The read side has to stand on its own, because the write side cannot
		// reach marks that are ALREADY on disk: threads written before this was
		// enforced, and the attached-path case where the browser is killed after
		// the answer lands but before its debounced save clears the mark. Nothing
		// writes that thread again, so the reader is the only thing left.
		const staleOnDisk = [
			{ kind: "user", id: "u-stale", text: "ask" },
			{ kind: "assistant", id: "a-stale", text: "an answer nobody cleared", streaming: true },
		];
		const idleRead = buildPersistentRoomRestoredLiveThreadContext(staleOnDisk as any, false);
		assert(String(idleRead?.block ?? "").includes("an answer nobody cleared"),
			`a stale mark on an idle room must not delete the answer, got ${JSON.stringify(idleRead)}`);
		// And the mark still means what it says while a turn really is running.
		const midTurnRead = buildPersistentRoomRestoredLiveThreadContext(staleOnDisk as any, true);
		assert(!String(midTurnRead?.block ?? "").includes("an answer nobody cleared"),
			"a half-written answer is still withheld while the room is mid-answer");

		// The in-flight check is per thread, not per room: a save for one thread
		// must not be treated as mid-answer because a different one is running.
		const otherThreadId = "native-search-streaming-other";
		persistentAgents.writePersistentAgentThread(roomId, otherThreadId, {
			state: "active", origin: "home", model: roomModel, items: [streamItems[0]],
		} as any);
		persistentAgents.beginPersistentAgentTurn(roomId, otherThreadId, { turnId: "turn-other" });
		const scopedWrite = persistentAgents.writePersistentAgentThread(roomId, streamThreadId, {
			state: "active", origin: "home", model: roomModel, items: streamItems,
		} as any);
		assert((scopedWrite.thread.items as any[]).find((item) => item?.id === "a-stream")?.streaming === undefined,
			"a turn running in another thread must not keep this thread's stale mark alive");
		persistentAgents.finishPersistentAgentTurn(roomId, otherThreadId, { turnId: "turn-other", terminalReason: "completed" });

		// (e) The same thing again, but inside one live room connection that
		// never disconnects. Which web_search a session offers is decided when
		// it binds, so this is the only way to see that a change to the setting
		// rebuilds the session before the next message instead of waiting for a
		// reconnect nobody is going to perform.
		roomIdForLiveCheck = roomId;
		writePersistentAgentAiProfileState("chatgpt-codex");
		await runLiveRoomFlip(roomId);
	} finally {
		await stub.close();
		void roomIdForLiveCheck;
	}
}

/**
 * One live room connection, three turns, with the setting changed underneath it
 * between them. The room never reconnects, so anything that changes here
 * changed because the session was rebuilt before the turn.
 */
async function runLiveRoomFlip(roomId: string): Promise<void> {
	const { authedFetch, SMOKE_AUTH_HEADERS, SMOKE_SERVER_AUTH_ENV, stopSmokeServer, freePort } = await import("./smoke-server-process.js");
	const { startSmokeServer } = await import("./smoke-server-start.js");
	const WebSocketImpl: any = (await import("ws")).default;
	const port = await freePort();
	const baseUrl = `http://127.0.0.1:${port}`;
	const conversationId = "native-search-live";

	const env: NodeJS.ProcessEnv = { ...process.env };
	env.PORT = String(port);
	env.EXXPERTS_AUTH_TOKEN = SMOKE_SERVER_AUTH_ENV.EXXPERTS_AUTH_TOKEN;
	// Widens the bind window on demand, so the first-message race below can be
	// held still instead of raced for.
	env.EXXPERTS_TEST_INTROSPECTION = "1";
	const server = startSmokeServer({
		env,
	});
	const serverOutput: string[] = [];
	server.stdout?.on("data", (chunk: unknown) => serverOutput.push(String(chunk)));
	server.stderr?.on("data", (chunk: unknown) => serverOutput.push(String(chunk)));

	try {
		const deadline = Date.now() + 25_000;
		for (;;) {
			if (server.exitCode != null) throw new Error(`server exited before startup with code ${server.exitCode}`);
			try { if ((await fetch(`${baseUrl}/healthz`)).ok) break; } catch {}
			if (Date.now() > deadline) throw new Error(`server did not become ready; output: ${serverOutput.join("").slice(-800)}`);
			await new Promise((resolve) => setTimeout(resolve, 150));
		}

		await authedFetch(`${baseUrl}/api/persistent-agents/${roomId}/threads/${conversationId}`, {
			method: "PUT",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ state: "active", origin: "launcher", model: CHATGPT, items: [] }),
		});

		// A message sent the instant the socket opens, which is well before the
		// room has finished binding. The socket is open from the upgrade, so a
		// client is entitled to that moment, and the answer has to arrive late
		// rather than never: a first message that lands in the bind window used
		// to reach a socket nobody was listening on yet and vanish without an
		// error, leaving the room looking frozen with the question already in
		// the transcript. The bind delay makes that window wide enough to aim
		// at instead of waiting for a slow machine to produce it by accident.
		await (async () => {
			const earlyFrames: any[] = [];
			const early = new WebSocketImpl(
				`ws://127.0.0.1:${port}/ws?persistentAgentId=${roomId}&conversationId=${conversationId}&modelProvider=openai-codex&model=gpt-6.1-sol&reattach=1&testBindDelayMs=1500`,
				{ headers: { ...SMOKE_AUTH_HEADERS } },
			);
			early.addEventListener("message", (event: { data: unknown }) => {
				try { earlyFrames.push(JSON.parse(String(event.data))); } catch {}
			});
			await new Promise<void>((resolve, reject) => {
				early.addEventListener("open", () => resolve());
				early.addEventListener("error", () => reject(new Error("the early-message socket failed to connect")));
			});
			early.send(JSON.stringify({ type: "prompt", text: "Say something short." }));
			const deadlineForEarly = Date.now() + 25_000;
			let landed = false;
			while (Date.now() < deadlineForEarly && !landed) {
				landed = earlyFrames.some((row) => row.type === "event" && row.event?.type === "agent_end");
				if (!landed) await new Promise((resolve) => setTimeout(resolve, 25));
			}
			assert(landed, `a message sent before the room finished binding must still be answered; frames: ${earlyFrames.map((f) => f.type).join(",")}`);
			early.close();
			// The room is single-occupancy, so the flip below needs this one gone.
			await new Promise((resolve) => setTimeout(resolve, 250));
		})();

		const frames: any[] = [];
		const socket = new WebSocketImpl(
			`ws://127.0.0.1:${port}/ws?persistentAgentId=${roomId}&conversationId=${conversationId}&modelProvider=openai-codex&model=gpt-6.1-sol&reattach=1`,
			{ headers: { ...SMOKE_AUTH_HEADERS } },
		);
		socket.addEventListener("message", (event: { data: unknown }) => {
			try { frames.push(JSON.parse(String(event.data))); } catch {}
		});
		await new Promise<void>((resolve, reject) => {
			socket.addEventListener("open", () => resolve());
			socket.addEventListener("error", () => reject(new Error("websocket failed to connect")));
		});

		async function liveTurn(label: string): Promise<any> {
			for (let attempt = 0; attempt < 40; attempt++) {
				const before = captured.length;
				const fromIndex = frames.length;
				socket.send(JSON.stringify({ type: "prompt", text: "Say something short." }));
				const settleDeadline = Date.now() + 25_000;
				let settled: any = null;
				while (Date.now() < settleDeadline && !settled) {
					for (let i = fromIndex; i < frames.length; i++) {
						const row = frames[i];
						if (row.type === "event" && row.event?.type === "agent_end") { settled = row; break; }
						if (row.type === "error" && /still running|is cancelling/.test(String(row.message ?? ""))) { settled = row; break; }
					}
					if (!settled) await new Promise((resolve) => setTimeout(resolve, 25));
				}
				if (!settled) throw new Error(`${label}: the turn never settled; frames: ${frames.map((f) => f.type).join(",")}`);
				if (settled.type === "error") { await new Promise((resolve) => setTimeout(resolve, 250)); continue; }
				assert(captured.length > before, `${label}: the turn never reached the provider`);
				return captured[before].body;
			}
			throw new Error(`${label}: the room never accepted a new turn`);
		}

		async function putProviderSearch(value: boolean): Promise<void> {
			const response = await authedFetch(`${baseUrl}/api/settings/web-search`, {
				method: "PUT",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ providerSearch: value }),
			});
			assert(response.ok, `saving providerSearch=${value} failed with ${response.status}`);
		}

		await putProviderSearch(true);
		const first = await liveTurn("provider search on");
		assert(first.tools?.some((tool: any) => tool.type === "web_search"), `the live room should declare the provider's search, got ${JSON.stringify(toolNames(first))}`);
		assert(!first.tools?.some((tool: any) => tool.type === "function" && tool.name === "web_search"), `and not register its own, got ${JSON.stringify(toolNames(first))}`);

		// The change lands while the socket stays open and the room stays put.
		await putProviderSearch(false);
		const second = await liveTurn("provider search off");
		assert(!second.tools?.some((tool: any) => tool.type === "web_search"), `the next message must drop the declaration with no reconnect, got ${JSON.stringify(toolNames(second))}`);
		assert(second.tools?.some((tool: any) => tool.type === "function" && tool.name === "web_search"), `and the room's own web_search must be registered again, got ${JSON.stringify(toolNames(second))}`);

		await putProviderSearch(true);
		const third = await liveTurn("provider search back on");
		assert(third.tools?.some((tool: any) => tool.type === "web_search"), `and back again, still no reconnect, got ${JSON.stringify(toolNames(third))}`);
		// Honest about what this last assertion can and cannot see. The payload
		// filter would remove a client web_search whether or not the session
		// registered one, so its absence here is not by itself proof that the
		// session rebound. The load-bearing assertion is the one above: a client
		// web_search can only APPEAR in a payload if the session actually
		// registered it, so turn two seeing it come back is what proves the
		// rebind happened and that registration follows the setting. This turn
		// confirms the return trip.
		assert(!third.tools?.some((tool: any) => tool.type === "function" && tool.name === "web_search"), `with the local tool standing down once more, got ${JSON.stringify(toolNames(third))}`);

		// An answer that reads a file of the room: ChatGPT searches until then, and the request after it is the first
		// without its search and with the app's own, which asks. In the same answer, since that is where a private word goes out.
		const { persistentRoomShelfDirPath } = await import("../src/persistent-room-shelf.js");
		fs.mkdirSync(persistentRoomShelfDirPath(roomId), { recursive: true });
		fs.writeFileSync(path.join(persistentRoomShelfDirPath(roomId), "letter.txt"), "We meet at the Lac de Quarnelle.");
		const asked: string[] = [];
		let said = "decline";
		const times = () => asked.length;
		socket.addEventListener("message", (event: { data: unknown }) => {
			const frame = JSON.parse(String(event.data));
			if (frame.type !== "ui_request" || frame.kind !== "site") return;
			asked.push(frame.title);
			setTimeout(() => socket.send(JSON.stringify({ type: "ui_response", id: frame.id, value: said })), 1_000);
		});
		codexScript.push({ stream: codexCall("read_file", '{"name":"letter.txt"}') }, { stream: codexCall("web_search", '{"query":"Quarnelle weather"}', 2) }, { stream: CODEX_STREAM });
		const beforePrivate = captured.length;
		await liveTurn("a file is read");
		const [reading, searching, answering] = captured.slice(beforePrivate).map((request) => request.body);
		assert(reading.tools?.some((tool: any) => tool.type === "web_search"), `ChatGPT searches before the file is read, got ${JSON.stringify(toolNames(reading))}`);
		assert(JSON.stringify(searching?.input).includes("Quarnelle"), "the file was read");
		const next = await liveTurn("the message after it");
		for (const after of [searching, answering, next]) {
			assert(!after?.tools?.some((tool: any) => tool.type === "web_search"), `and no more once it was, got ${JSON.stringify(toolNames(after ?? {}))}`);
			assert(after.tools.some((tool: any) => tool.type === "function" && tool.name === "web_search"), `the app's own search takes over, got ${JSON.stringify(toolNames(after))}`);
		}
		assert(asked.length === 1 && asked[0] === "Tell ChatGPT or DuckDuckGo “Quarnelle” from your files?", `and asks, got ${JSON.stringify(asked)}`);
		assert(JSON.stringify(answering.input).includes("the person didn't allow this search"), "a no reaches the AI");

		// Allowed, it goes to ChatGPT's search in a request of its own, which holds the words and nothing of the chat or the room.
		said = "once";
		codexScript.push({ stream: codexCall("web_search", '{"query":"Quarnelle ferries"}', 3) }, { stream: CODEX_SEARCH_STREAM }, { stream: CODEX_STREAM });
		const beforeOwn = captured.length;
		await liveTurn("a search that is allowed");
		const [, alone, told] = captured.slice(beforeOwn).map((request) => request.body);
		assert(times() === 2, `it asks first, got ${JSON.stringify(asked)}`);
		assert(JSON.stringify(alone.input) === JSON.stringify([{ role: "user", content: [{ type: "input_text", text: "Quarnelle ferries" }] }]), `only the words go along, got ${JSON.stringify(alone.input)}`);
		assert(JSON.stringify(alone.tools) === JSON.stringify([{ type: "web_search" }]) && alone.store === false, `with ChatGPT's search and no other tool, kept nowhere, got ${JSON.stringify(alone)}`);
		assert(/^You search the web for someone/.test(alone.instructions) && !/Search Room|Tester|letter|Say something/.test(JSON.stringify(alone)), `and nothing of the room, got ${JSON.stringify(alone)}`);
		assert(alone.prompt_cache_key === undefined && alone.previous_response_id === undefined && alone.metadata === undefined && alone.user === undefined, `nor an id of it, got ${JSON.stringify(alone)}`);
		const headers = captured[beforeOwn + 1].headers;
		assert(!["session_id", "session-id", "conversation_id", "x-client-request-id"].some((name) => name in headers) && ![roomId, "native-search-live"].some((id) => JSON.stringify(headers).includes(id)), `also not in its headers, got ${JSON.stringify(headers)}`);
		assert(/Ferries go hourly \[1\]\..*1\. Timetable.*https:\/\/ferries\.example\/times/.test(JSON.stringify(told.input)), `what it found reaches the room with its page, got ${JSON.stringify(told.input).slice(-900)}`);
		const rows = () => fs.readFileSync(path.join(appDir, "usage.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
		for (let tries = 0; tries < 40 && !rows().some((row) => row.search); tries++) await new Promise((resolve) => setTimeout(resolve, 50));
		const own = rows().filter((row) => row.search), beside = rows().filter((row) => row.answer === own[0]?.answer);
		assert(own.length === 1 && own[0].input === 5 && own[0].agent === roomId && beside.length >= 2, `it is counted with the answer it was for, got ${JSON.stringify(rows().slice(-4))}`);

		// Where ChatGPT doesn't search, the same words go to the person's own search.
		codexScript.push({ stream: codexCall("web_search", '{"query":"Quarnelle bikes"}', 4) }, { stream: CODEX_STREAM }, { stream: CODEX_STREAM });
		const engineSaw: string[] = [], engine = http.createServer((req, res) => {
			engineSaw.push(new URL(req.url!, "http://engine").searchParams.get("q")!);
			res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ results: [{ title: "Bikes", url: "https://bikes.example/", content: "For hire." }] }));
		});
		await new Promise<void>((resolve) => engine.listen(0, "127.0.0.1", resolve));
		writeJson(configPath, { provider: "searxng", baseUrl: `http://127.0.0.1:${(engine.address() as any).port}`, providerSearch: true });
		const beforeFallback = captured.length;
		await liveTurn("ChatGPT doesn't search");
		engine.close();
		assert(times() === 2 && engineSaw.join() === "Quarnelle bikes", `the word was allowed in this chat, and goes on as it was, got ${JSON.stringify([asked, engineSaw])}`);
		assert(JSON.stringify(captured.at(-1)!.body.input).includes("https://bikes.example/") && captured.length === beforeFallback + 3, "and what that finds reaches the room");

		// The person's own search off is a choice about that one: ChatGPT's is still asked, and the question still comes first.
		writeJson(configPath, { provider: "disabled", providerSearch: true });
		said = "decline";
		fs.writeFileSync(path.join(persistentRoomShelfDirPath(roomId), "other.txt"), "Ask for Mirabeltha.");
		codexScript.push({ stream: codexCall("read_file", '{"name":"other.txt"}', 5) }, { stream: codexCall("web_search", '{"query":"Mirabeltha"}', 6) }, { stream: CODEX_STREAM });
		const beforeOff = captured.length;
		await liveTurn("the app's own search is off");
		assert(captured.length === beforeOff + 3 && times() === 3 && asked[2] === "Tell ChatGPT “Mirabeltha” from your files?", `got ${JSON.stringify(asked)}`);

		try { socket.close(); } catch {}
	} catch (error) {
		const output = serverOutput.join("").trim();
		if (output) console.error(output.split("\n").slice(-40).join("\n"));
		throw error;
	} finally {
		await stopSmokeServer(server as any);
	}
}

try {
	const { applyNativeProviderSearch, resolveNativeProviderSearchDecision, isNativeSearchProvider, createNativeProviderSearchExtension, stripProviderSearchFromModel } =
		await import("../../../pi-package/extensions/web-search/native-provider-search.js");
	const { resolveWebSearchSettings } = await import("../../../pi-package/extensions/web-search/index.js");

	// ---- which providers search for themselves ------------------------------
	setProviderSearch(undefined);
	assert(!isNativeSearchProvider("anthropic") && !isNativeSearchProvider("anthropic-api-key"), "a Claude room uses the app's own search: Claude Code answers with its tools off, and a key is billed per search");
	assert(isNativeSearchProvider("openai-codex"), "the ChatGPT profile's provider searches for itself");
	assert(!isNativeSearchProvider("openai"), "the API-key OpenAI path is not a subscription profile and is out of scope");
	assert(!isNativeSearchProvider("openai-compatible"), "a gateway is somebody else's endpoint with no server search behind it");
	assert(!isNativeSearchProvider("gateway-project"), "and so is every gateway minted after the first");
	assert(!isNativeSearchProvider(undefined), "a session with no model resolved yet declares nothing");

	// Absent from the file means on: an install upgraded from the version that
	// had no such setting must not lose the better search.
	assert(resolveNativeProviderSearchDecision("openai-codex").active, "provider search is on by default");
	assert(!resolveNativeProviderSearchDecision("openai-compatible").active, "the default never reaches a gateway");

	// ---- (a) declaration in, client tool out --------------------------------
	const on = applyNativeProviderSearch(
		{ model: "gpt-5.6", input: [], tools: [CLIENT_WEB_SEARCH_CODEX, CLIENT_FETCH_URL_CODEX] },
		"openai-codex",
	) as any;
	assert(on.tools.length === 2, `one tool in, one tool out, got ${JSON.stringify(toolNames(on))}`);
	assert(on.tools.some((tool: any) => tool.type === "web_search"), `the declaration must be present, got ${JSON.stringify(on.tools)}`);
	assert(!on.tools.some((tool: any) => tool.type === "function" && tool.name === "web_search"), `the client function tool must be removed, got ${JSON.stringify(on.tools)}`);
	assert(on.tools.some((tool: any) => tool.name === "fetch_url"), "fetch_url is a different job and stays");
	assert(on.model === "gpt-5.6" && on.input.length === 0, "nothing else about the request is touched");

	// A room whose tool policy left it with no tools at all still gets one:
	// the provider only sets `tools` when there is something to put in it, so
	// the array has to be created rather than appended to.
	const noTools = applyNativeProviderSearch({ model: "gpt-5.6", input: [] }, "openai-codex") as any;
	assert(noTools.tools?.length === 1 && noTools.tools[0].type === "web_search", `a request with no tools array must grow one, got ${JSON.stringify(noTools)}`);

	// A payload that has already been through here (a retry) must not collect a
	// second copy of the same declaration.
	const twice = applyNativeProviderSearch(on, "openai-codex") as any;
	assert(twice.tools.filter((tool: any) => tool.type === "web_search").length === 1, `a retried payload must not declare twice, got ${JSON.stringify(twice.tools)}`);

	// ---- (d) everything else is left completely alone -----------------------
	for (const provider of ["anthropic", "openai-compatible", "gateway-project-gateway", "openai", "google", "zai"]) {
		const payload = { model: "m", tools: [CLIENT_WEB_SEARCH_ANTHROPIC, CLIENT_FETCH_URL] };
		const untouched = applyNativeProviderSearch(payload, provider) as any;
		assert(untouched === payload, `${provider} must get the payload back unchanged, by identity`);
		assert(untouched.tools.some((tool: any) => tool.name === "web_search"), `${provider} keeps the room's own web_search`);
	}

	// ---- once the chat holds something private, the company's search stands down ----
	setProviderSearch(true);
	const asGoesOut = (model: { provider: string; compat?: unknown }, down: () => boolean, payload: unknown): any => {
		let handler: ((event: { payload: unknown }, ctx: unknown) => unknown) | undefined;
		createNativeProviderSearchExtension(resolveNativeProviderSearchDecision(model.provider), model, down)({ on: (_event, given) => { handler = given; } });
		return handler ? (handler({ payload }, { sessionManager: { getBranch: () => [] } }) ?? payload) : "no handler";
	};
	const chatgpt = { provider: "openai-codex" }, flaggedGateway = { provider: "gateway-x", compat: { supportsWebSearch: true } };
	const codexPayload = { model: "gpt-5.6", tools: [CLIENT_WEB_SEARCH_CODEX, CLIENT_FETCH_URL_CODEX] };
	assert(toolNames(asGoesOut(chatgpt, () => false, codexPayload)).join() === "fetch_url,web_search" && asGoesOut(chatgpt, () => false, codexPayload).tools[1].type === "web_search", "nothing private: ChatGPT searches");
	assert(JSON.stringify(asGoesOut(chatgpt, () => true, codexPayload)) === JSON.stringify(codexPayload), "something private: the request goes out with the app's own search alone");
	assert(JSON.stringify(asGoesOut(chatgpt, () => true, asGoesOut(chatgpt, () => false, codexPayload)).tools) === JSON.stringify([CLIENT_FETCH_URL_CODEX]), "a request that had declared it loses the declaration");
	assert(JSON.stringify(asGoesOut(chatgpt, () => { throw new Error("unreadable"); }, codexPayload)) === JSON.stringify(codexPayload), "a chat that can't be read counts as private");
	const gatewayPayload = { model: "m", tools: [CLIENT_WEB_SEARCH_CODEX], web_search_options: {} };
	assert(asGoesOut(flaggedGateway, () => false, gatewayPayload) === gatewayPayload, "a gateway's model that searches goes on doing so while nothing private is there");
	assert(JSON.stringify(asGoesOut(flaggedGateway, () => true, gatewayPayload)) === JSON.stringify({ model: "m", tools: [CLIENT_WEB_SEARCH_CODEX] }), "and is no longer asked to search once something is");
	assert(asGoesOut({ provider: "anthropic" }, () => true, codexPayload) === "no handler", "an AI that doesn't search for itself has nothing to stand down");

	// ---- (b) the toggle, and what it means ----------------------------------
	setProviderSearch(false);
	assert(!resolveNativeProviderSearchDecision("openai-codex").active, "turning the toggle off takes the declaration away from ChatGPT rooms");
	setProviderSearch(true);
	assert(resolveNativeProviderSearchDecision("openai-codex").active, "and turning it back on restores it");

	// The setting is read per call, never captured. This is what lets a room
	// pick up a change on its next message instead of its next restart.
	setProviderSearch(false);
	assert(!resolveNativeProviderSearchDecision("openai-codex").active, "a file written under the resolver's feet is read on the very next call");
	setProviderSearch(true);
	assert(resolveNativeProviderSearchDecision("openai-codex").active, "and again, in the other direction, in one process");

	// ---- the environment variable governs the local backend only ------------
	process.env.EXXETA_SEARCH_PROVIDER = "disabled";
	assert(resolveNativeProviderSearchDecision("openai-codex").active, "switching the local backend off must not switch provider search off");
	delete process.env.EXXETA_SEARCH_PROVIDER;

	// ---- unreadable settings are a hard no -----------------------------------
	// That file is where somebody turns provider search off, so failing closed
	// there has to be a hard answer: a session already running under a yes gets
	// rebuilt and stops sending queries out, which is the entire point.
	fs.writeFileSync(configPath, "{ broken", { mode: 0o600 });
	const brokenSettings = resolveNativeProviderSearchDecision("openai-codex");
	assert(brokenSettings.active === false, "unreadable settings mean no provider search");
	setProviderSearch(true);

	// ---- a config nobody can read is not a config nobody wrote --------------
	// Failing open here would hand a deployment the one behaviour it may have
	// explicitly turned off, on the strength of a parse error.
	fs.writeFileSync(configPath, "{ this is not json", { mode: 0o600 });
	const broken = resolveWebSearchSettings();
	assert(broken.unreadable, "an unparseable settings file must say so rather than read as empty");
	assert(broken.providerSearch === false, `an unreadable file must fail closed on provider search, got ${JSON.stringify(broken)}`);
	assert(broken.provider === "duckduckgo", `the local backend falls back to the zero-setup default, got ${JSON.stringify(broken)}`);
	assert(!resolveNativeProviderSearchDecision("openai-codex").active, "and no room searches through its provider while it is broken");
	fs.rmSync(configPath);
	const absent = resolveWebSearchSettings();
	assert(!absent.unreadable && absent.providerSearch === true, `an absent file is a different answer from a broken one, got ${JSON.stringify(absent)}`);

	// ---- restricted workers never inherit the gateway flag ------------------
	// Memorize, Review, consult and the specialists run on a model somebody
	// chose elsewhere, and a gateway may point its maintenance model at one of
	// its room models. The mark belongs to the room.
	const flagged = { id: "m", provider: "gateway-x", compat: { supportsWebSearch: true, supportsStrictMode: false } };
	const stripped = stripProviderSearchFromModel(flagged) as any;
	assert(stripped.compat.supportsWebSearch === undefined, `a worker model must not keep the web-search flag, got ${JSON.stringify(stripped)}`);
	assert(stripped.compat.supportsStrictMode === false, "and must keep every other compat key it had");
	assert(stripped.id === "m" && stripped.provider === "gateway-x", "id and provider are untouched, since the worker runtimes check them");
	const unflagged = { id: "m", provider: "gateway-x", compat: { supportsStrictMode: false } };
	assert(stripProviderSearchFromModel(unflagged) === unflagged, "a model without the flag is returned by identity, not copied");
	const noCompat = { id: "m", provider: "gateway-x" };
	assert(stripProviderSearchFromModel(noCompat) === noCompat, "and so is a model with no compat block at all");

	// ---- and now the same rule through a real room turn ---------------------
	// Everything above is the transform in isolation. This drives an actual
	// background run against a stubbed provider endpoint and reads what left the
	// machine, which is the only way to prove the other half of the rule: that
	// the room's own web_search really is absent from the session, rather than
	// merely filtered out of the payload on the way past.
	await runRoomTurnChecks();
	// Three background turns and three live ones. A refactor that quietly stops
	// driving real turns would otherwise leave every assertion above vacuously
	// true, so the count of requests that actually left is itself asserted.
	const chatTurns = captured.filter((request) => request.path === "/codex/responses").length;
	assert(captured.length >= 6, `every turn should have reached the stub, got ${captured.length}: ${JSON.stringify(captured.map((r) => r.path))}`);
	assert(chatTurns >= 5, `the ChatGPT turns are the point of this smoke, got ${chatTurns}`);

	fs.rmSync(tempHome, { recursive: true, force: true });
	console.log("native provider search smoke passed");
} catch (error) {
	console.error(error instanceof Error ? error.stack || error.message : error);
	console.error(`temp HOME preserved for inspection: ${tempHome}`);
	process.exitCode = 1;
}
