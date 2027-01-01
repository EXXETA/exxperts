// A server of any version on a made-up home, for the fuzz runs that compare this one with an earlier one.
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { authedFetch, keptPort, SMOKE_SERVER_AUTH_ENV, SMOKE_SERVER_SPAWN_TREE_OPTIONS, smokeHomeEnv, stopSmokeServer, waitForServer } from "../smoke-server-process.js";

export interface Answer { status: number; text: string; ms: number; json: any }
export interface AnyServer {
	home: string;
	baseUrl: string;
	log(): string;
	ask(method: string, route: string, body?: unknown): Promise<Answer>;
	start(env?: Record<string, string>): Promise<void>;
	stop(): Promise<void>;
	/** Ends it as a crash would. */
	kill(): Promise<void>;
}

/** An empty home whose rooms use a stand-in AI at `modelPort`. */
export function emptyHome(home: string, modelPort: number): string {
	fs.rmSync(home, { recursive: true, force: true });
	const appDir = path.join(home, ".exxperts", "app"), agentDir = path.join(home, ".exxperts", "agent");
	for (const dir of [path.join(appDir, "personalized-agents"), agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
	const write = (file: string, value: unknown) => fs.writeFileSync(file, JSON.stringify(value), { mode: 0o600 });
	write(path.join(agentDir, "models.json"), { providers: { "openai-compatible": { name: "Synthetic Gateway", baseUrl: `http://127.0.0.1:${modelPort}/v1`, api: "openai-completions", models: [{ id: "room-model", name: "Room Model", contextWindow: 200_000, maxTokens: 8_000 }] } } });
	write(path.join(agentDir, "auth.json"), { "openai-compatible": { type: "api_key", key: "synthetic-key" } });
	write(path.join(appDir, "openai-compatible-ai-profile.json"), { profileId: "openai-compatible", providerId: "openai-compatible", label: "Synthetic Gateway", roomModels: [{ modelId: "room-model", label: "Room Model" }], maintenanceModel: "room-model" });
	write(path.join(appDir, "persistent-agent-ai-profile.json"), { profileId: "openai-compatible" });
	return fs.realpathSync(home);
}

/** `version`: the folder of the version, built; this one where it is left out. */
export async function serveAny(home: string, version = path.resolve(import.meta.dirname, "../../../.."), env: Record<string, string> = {}): Promise<AnyServer> {
	const port = await keptPort(), baseUrl = `http://127.0.0.1:${port}`, cwd = path.join(version, "apps", "web-server");
	let server: ChildProcessWithoutNullStreams, log = "";
	const start = async (more: Record<string, string> = {}) => {
		const all = smokeHomeEnv(home, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, TZ: "Europe/Zurich", LOG_LEVEL: "warn", EXXETA_HOME: version, EXXPERTS_CODING_AGENT_DIR: path.join(home, ".exxperts", "agent"), EXXETA_PERSISTENT_AGENTS_ROOT: path.join(home, ".exxperts", "app", "personalized-agents"), EXXPERTS_KEY_STORE: "off", EXXPERTS_LINUX_BOX: "off", ...env, ...more });
		server = spawn(process.execPath, ["--import", "tsx", "src/index.ts"], { ...SMOKE_SERVER_SPAWN_TREE_OPTIONS, cwd, env: all as NodeJS.ProcessEnv }) as ChildProcessWithoutNullStreams;
		for (const stream of [server.stdout, server.stderr]) stream.on("data", (part) => { log += String(part); });
		await waitForServer(server, baseUrl, 60_000).catch((error: Error) => { throw new Error(`${error.message}\n${log.slice(-3_000)}`); });
	};
	await start();
	return {
		home, baseUrl, start, log: () => log,
		stop: () => stopSmokeServer(server),
		kill: async () => { const gone = new Promise((resolve) => server.once("exit", resolve)); process.kill(server.pid!, "SIGKILL"); await gone; },
		ask: async (method, route, body) => {
			const began = performance.now();
			try {
				const answer = await authedFetch(`${baseUrl}${route}`, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), signal: AbortSignal.timeout(30_000) });
				const text = await answer.text();
				let json: any = null;
				try { json = JSON.parse(text); } catch { /* words */ }
				return { status: answer.status, text, ms: performance.now() - began, json };
			} catch (error) { return { status: 0, text: String((error as { cause?: Error }).cause ?? error), ms: performance.now() - began, json: null }; }
		},
	};
}
