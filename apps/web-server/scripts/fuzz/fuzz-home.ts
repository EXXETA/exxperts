// The home the fuzz runs work in: the made-up world of picture-world.ts, made once, then copied for each run, with a
// server of its own on the copy. Nobody in it is real and nothing leaves this computer.
import { execFileSync } from "node:child_process";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { startPictureWorld } from "../picture-world.js";
import { authedFetch, keptPort, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, waitForServer } from "../smoke-server-process.js";
import { startSmokeServer } from "../smoke-server-start.js";

const NAMED = ".made-in";

/** Makes the world's home in `folder`, as it stands once its first start has settled. */
export async function makeFuzzHome(folder: string): Promise<void> {
	const world = await startPictureWorld();
	const made = process.env.HOME!;
	await new Promise((resolve) => setTimeout(resolve, 3_000));
	fs.rmSync(folder, { recursive: true, force: true });
	fs.cpSync(made, folder, { recursive: true, preserveTimestamps: true });
	fs.writeFileSync(path.join(folder, NAMED), made);
	await world.close();
}

const filesIn = (folder: string): string[] => fs.readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => path.join(entry.parentPath, entry.name));

/** A copy of the made home. Its files name the folder they were made in, so the copy's name is put there. */
export function copyFuzzHome(from: string, to: string, modelPort: number): string {
	fs.rmSync(to, { recursive: true, force: true });
	fs.cpSync(from, to, { recursive: true, preserveTimestamps: true });
	const madeIn = fs.readFileSync(path.join(to, NAMED), "utf8");
	fs.rmSync(path.join(to, NAMED));
	const home = fs.realpathSync(to);
	for (const file of filesIn(home)) {
		const bytes = fs.readFileSync(file);
		if (bytes.includes(madeIn)) fs.writeFileSync(file, bytes.toString("utf8").replaceAll(madeIn, home));
	}
	const models = path.join(home, ".exxperts", "agent", "models.json");
	fs.writeFileSync(models, fs.readFileSync(models, "utf8").replace(/http:\/\/127\.0\.0\.1:\d+/g, `http://127.0.0.1:${modelPort}`));
	const gateway = path.join(home, ".exxperts", "app", "openai-compatible-ai-profile.json");
	fs.writeFileSync(gateway, fs.readFileSync(gateway, "utf8").replace(/http:\/\/127\.0\.0\.1:\d+/g, `http://127.0.0.1:${modelPort}`));
	return home;
}

export interface FuzzServer {
	baseUrl: string;
	home: string;
	process(): ChildProcessWithoutNullStreams;
	log(): string;
	/** The error lines of the log, newest last, without the ones named as expected. */
	errors(): string[];
	alive(): boolean;
	/** The server's memory, in MB. */
	memory(): number;
	/** What the server holds open: connections, files, timers and the like, by kind. Linux only; empty elsewhere. */
	open(): Record<string, number>;
	kill(): Promise<void>;
	start(): Promise<void>;
	stop(): Promise<void>;
	/** The app's answer; the time a dead or hanging server takes counts as status 0. */
	ask(method: string, route: string, body?: unknown, options?: { raw?: Buffer | string; headers?: Record<string, string>; timeoutMs?: number }): Promise<{ status: number; text: string; ms: number }>;
}

export async function startFuzzServer(home: string, extra: Record<string, string> = {}): Promise<FuzzServer> {
	const port = await keptPort(), baseUrl = `http://127.0.0.1:${port}`;
	let server: ChildProcessWithoutNullStreams;
	let log = "";
	const start = async () => {
		server = startSmokeServer({
			env: smokeHomeEnv(home, {
				PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, TZ: "Europe/Zurich", LOG_LEVEL: "warn",
				EXXPERTS_CODING_AGENT_DIR: path.join(home, ".exxperts", "agent"), EXXETA_PERSISTENT_AGENTS_ROOT: path.join(home, ".exxperts", "app", "personalized-agents"),
				EXXPERTS_KEY_STORE: "off", EXXPERTS_LINUX_BOX: "off", ...extra,
			}) as NodeJS.ProcessEnv,
		}, { imports: ["fuzz-stall-preload.mjs", "fuzz-heap-preload.mjs"].map((name) => pathToFileURL(path.join(import.meta.dirname, name)).href) });
		for (const stream of [server.stdout, server.stderr]) stream.on("data", (part) => { log += String(part); for (const line of String(part).split("\n")) if (line.startsWith("HEAP")) console.log(line); });
		const from = log.length;
		// waitForServer sees an exit code only, and a killed server has none.
		const killed = new Promise<never>((_, refuse) => server.once("exit", (code, signal) => { if (signal) refuse(new Error(`the server was ended by ${signal} before it was ready`)); }));
		killed.catch(() => {});
		await Promise.race([waitForServer(server, baseUrl, 60_000), killed]).catch((error: Error) => { throw new Error(`${error.message}\n${log.slice(from).slice(-4_000)}`); });
	};
	await start();
	const alive = () => server.exitCode === null && server.signalCode === null;
	return {
		baseUrl, home, start, alive,
		process: () => server,
		log: () => log,
		errors: () => log.split("\n").filter((line) => /"level":[56]0/.test(line) || /^\s*(Uncaught|Unhandled|\w*Error:|node:internal)/.test(line) || /^STALL|heap out of memory/.test(line)),
		memory: () => {
			if (!alive()) return 0;
			try { return Number(/VmRSS:\s+(\d+)/.exec(fs.readFileSync(`/proc/${server.pid}/status`, "utf8"))?.[1] ?? 0) / 1024; } catch { return Number(execFileSync("ps", ["-o", "rss=", "-p", String(server.pid)]).toString()) / 1024; }
		},
		open: () => {
			const kinds: Record<string, number> = {};
			try {
				for (const one of fs.readdirSync(`/proc/${server.pid}/fd`)) {
					let to = "";
					try { to = fs.readlinkSync(`/proc/${server.pid}/fd/${one}`); } catch { continue; }
					const kind = to.startsWith(home) ? "own files" : /^(socket|pipe|anon_inode)/.exec(to)?.[1] ?? "other files";
					kinds[kind] = (kinds[kind] ?? 0) + 1;
				}
				kinds.programs = fs.readFileSync(`/proc/${server.pid}/task/${server.pid}/children`, "utf8").split(" ").filter(Boolean).length;
			} catch { /* no /proc here */ }
			return kinds;
		},
		kill: async () => {
			if (!alive()) return;
			const gone = new Promise((resolve) => server.once("exit", resolve));
			process.kill(server.pid!, "SIGKILL");
			await gone;
		},
		stop: () => stopSmokeServer(server),
		ask: async (method, route, body, { raw, headers = {}, timeoutMs = 20_000 } = {}) => {
			const began = performance.now();
			try {
				const sent = raw ?? (body === undefined ? undefined : JSON.stringify(body));
				const answer = await authedFetch(`${baseUrl}${route}`, { method, headers: { ...(sent === undefined ? {} : { "content-type": "application/json" }), ...headers }, body: sent as never, signal: AbortSignal.timeout(timeoutMs), redirect: "manual" });
				return { status: answer.status, text: await answer.text(), ms: performance.now() - began };
			} catch (error) {
				const cause = (error as { cause?: { code?: string; message?: string } }).cause;
				return { status: 0, text: `${(error as Error).name}: ${cause?.code ?? cause?.message ?? (error as Error).message}`, ms: performance.now() - began };
			}
		},
	};
}
