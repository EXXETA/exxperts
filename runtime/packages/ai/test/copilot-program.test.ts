import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COPILOT_PROGRAM_API, streamCopilotProgram } from "../src/providers/copilot-program.js";
import type { Api, Model } from "../src/types.js";
import { COPILOT_NOT_FETCHED, COPILOT_NOT_SIGNED_IN, COPILOT_SIGNED_OUT, copilotModels, copilotPackages, fetchCopilotProgram, isCopilotProgramHere, memoryFiles, signInToCopilot, useCopilotProgram } from "../src/utils/copilot-program.js";
import { AssistantMessageEventStream } from "../src/utils/event-stream.js";

// Fetching GitHub's program, from a small registry here: it is taken whole and
// exactly as expected, or nothing of it stays.

let root: string;
let folder: string;
let server: Server;
let registry: string;
let asked: string[];
let archives: Record<string, Buffer>;
let slow: boolean;

function archiveOf(name: string, files: Record<string, string>): Buffer {
	const at = mkdtempSync(join(root, "making-"));
	for (const [file, text] of Object.entries(files)) {
		mkdirSync(join(at, "package", file, ".."), { recursive: true });
		writeFileSync(join(at, "package", file), text);
	}
	const made = join(root, `${name.replace("/", "-")}.tgz`);
	execFileSync("tar", ["-czf", made, "-C", at, "package"]);
	return readFileSync(made);
}

const integrityOf = (archive: Buffer) => `sha512-${createHash("sha512").update(archive).digest("base64")}`;
const SDK = "/@github/copilot-sdk/-/copilot-sdk-1.0.0.tgz";
const PART = "/part/-/part-2.0.0.tgz";
const packages = () => [
	{ name: "@github/copilot-sdk", version: "1.0.0", integrity: integrityOf(archives[SDK]!) },
	{ name: "part", version: "2.0.0", integrity: integrityOf(archives[PART]!) },
];

beforeEach(async () => {
	root = mkdtempSync(join(tmpdir(), "copilot-program-test-"));
	folder = join(root, "copilot");
	asked = [];
	slow = false;
	archives = { [SDK]: archiveOf("@github/copilot-sdk", { "dist/index.js": "export {};" }), [PART]: archiveOf("part", { "index.js": "" }) };
	server = createServer((request, response) => {
		asked.push(request.url!);
		const archive = archives[request.url!];
		if (!archive) return void response.writeHead(404).end();
		response.write(archive.subarray(0, 20));
		if (!slow) response.end(archive.subarray(20));
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	registry = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(async () => {
	server.closeAllConnections();
	await new Promise((resolve) => server.close(resolve));
	rmSync(root, { recursive: true, force: true });
});

describe("fetching GitHub's Copilot program", () => {
	it("takes every part, says how much has come, and fetches it once", async () => {
		const bytes: number[] = [];
		await fetchCopilotProgram(folder, { packages: packages(), registry, onBytes: (count) => bytes.push(count) });
		expect(isCopilotProgramHere(folder)).toBe(true);
		expect(bytes.at(-1)).toBe(archives[SDK]!.length + archives[PART]!.length);
		await fetchCopilotProgram(folder, { packages: packages(), registry });
		expect(asked).toEqual([SDK, PART]);
		expect(readdirSync(folder)).toHaveLength(1);
	});

	it("keeps nothing of a part that isn't what it should be", async () => {
		const wanted = packages();
		archives[PART] = archiveOf("part", { "index.js": "something else" });
		await expect(fetchCopilotProgram(folder, { packages: wanted, registry })).rejects.toThrow(COPILOT_NOT_FETCHED);
		expect(readdirSync(folder)).toEqual([]);
	});

	it("keeps nothing when a part is missing or the download is stopped", async () => {
		await expect(fetchCopilotProgram(folder, { packages: [...packages(), { name: "gone", version: "1.0.0", integrity: "" }], registry })).rejects.toThrow(COPILOT_NOT_FETCHED);
		expect(readdirSync(folder)).toEqual([]);
		slow = true;
		const stop = new AbortController();
		const fetching = fetchCopilotProgram(folder, { packages: packages(), registry, signal: stop.signal, onBytes: () => stop.abort(new Error("stopped")) });
		await expect(fetching).rejects.toThrow("stopped");
		expect(readdirSync(folder)).toEqual([]);
	});

	it("names exact versions and contents for this computer", () => {
		const wanted = copilotPackages();
		expect(wanted).toHaveLength(5);
		for (const { version, integrity } of wanted) expect([version, integrity]).toEqual([expect.stringMatching(/^\d+\.\d+\.\d+$/), expect.stringMatching(/^sha512-[\w+/]{86}==$/)]);
	});

	it("doesn't start on a shared server, or before it was fetched", async () => {
		await expect(useCopilotProgram(folder)).rejects.toThrow(COPILOT_SIGNED_OUT);
		await fetchCopilotProgram(folder, { packages: packages(), registry });
		process.env.EXXPERTS_SHARED_SERVER = "1";
		try {
			await expect(useCopilotProgram(folder)).rejects.toThrow(COPILOT_SIGNED_OUT);
		} finally {
			delete process.env.EXXPERTS_SHARED_SERVER;
		}
		expect(existsSync(join(folder, "home"))).toBe(false);
	});
});

describe("signing in", () => {
	const program = (page: string, login: string) => {
		const at = join(folder, "program", "node_modules", "@github", "copilot-sdk");
		mkdirSync(join(at, "dist"), { recursive: true });
		writeFileSync(join(at, "package.json"), JSON.stringify({ type: "module" }));
		writeFileSync(join(at, "dist", "index.js"), `export const RuntimeConnection = { forStdio: () => ({}) };
export class CopilotClient {
	constructor({ env }) { globalThis.copilotSaw = Object.keys(env); }
	async start() {} async stop() {} async ping() {}
	async createSession() { return { disconnect: async () => {}, rpc: { accounts: { login: {
		begin: async () => ({ flowId: "f", step: { kind: "device-code", userCode: "ABCD-1234", verificationUri: ${JSON.stringify(page)} } }),
		advance: async () => ({ kind: "completed", result: { status: "completed", login: ${JSON.stringify(login)} } }),
	} } } }; }
}`);
		process.env.EXXPERTS_COPILOT_PROGRAM = join(folder, "program");
	};
	afterEach(() => {
		for (const name of ["EXXPERTS_COPILOT_PROGRAM", "LC_SECRET", "XDG_SECRET", "GH_TOKEN"]) delete process.env[name];
	});
	const signIn = async (page: string, host?: string, login = "alex-example") => {
		program(page, login);
		const shown: string[] = [];
		const made = await signInToCopilot(join(folder, "state"), { host, signal: new AbortController().signal, onCode: ({ url }) => shown.push(url), mayKeepInFile: async () => false }).catch((error: Error) => error.message);
		return { shown, made };
	};

	it.each([
		["https://github.com/login/device", undefined],
		["https://example.ghe.com/login/device", "example.ghe.com"],
	])("shows GitHub's page %s", async (page, host) => {
		Object.assign(process.env, { LC_SECRET: "s", XDG_SECRET: "s", GH_TOKEN: "s" });
		expect(await signIn(page, host)).toEqual({ shown: [page], made: { login: "alex-example" } });
		expect((globalThis as { copilotSaw?: string[] }).copilotSaw!.filter((name) => /SECRET|TOKEN/.test(name))).toEqual([]);
	});

	it.each([
		["https://github.com.evil.invalid/login/device", undefined],
		["https://pages.github.io/login/device", undefined],
		["https://github.com:8443/login/device", undefined],
		["https://github.com@evil.invalid/login", undefined],
		["https://name:pw@github.com/login/device", undefined],
		["http://github.com/login/device", undefined],
		["https://github.com/login/device", "example.ghe.com"],
		["https://other.ghe.com/login/device", "example.ghe.com"],
		["nonsense", undefined],
	])("never shows %s", async (page, host) => {
		expect(await signIn(page, host)).toEqual({ shown: [], made: COPILOT_NOT_SIGNED_IN });
	});

	it("keeps no name that isn't one", async () => {
		expect((await signIn("https://github.com/login/device", undefined, "a\nb")).made).toEqual({ login: "" });
	});
});

describe("an answer", () => {
	type Played = { made: number; closed: number; starts?: Promise<void>; modelsFail?: boolean; answer: Array<{ type: string; data: object }> };
	const played = () => (globalThis as unknown as { copilotPlayed: Played }).copilotPlayed;
	const model = { id: "gpt-6", provider: "github-copilot", api: COPILOT_PROGRAM_API, reasoning: false, input: ["text"], contextWindow: 1000, maxTokens: 100, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } } as unknown as Model<Api>;
	const ask = async (signal?: AbortSignal) => {
		const stream = new AssistantMessageEventStream();
		void streamCopilotProgram(model, { messages: [{ role: "user", content: "Hi", timestamp: 1 }] }, { sessionId: "room", signal }, join(folder, "state"), stream);
		return stream.result();
	};
	beforeEach(() => {
		const at = join(folder, "program", "node_modules", "@github", "copilot-sdk");
		mkdirSync(join(at, "dist"), { recursive: true });
		writeFileSync(join(at, "package.json"), JSON.stringify({ type: "module" }));
		writeFileSync(join(at, "dist", "index.js"), `export const RuntimeConnection = { forStdio: () => ({}) };
const played = globalThis.copilotPlayed;
export class CopilotClient {
	constructor() { played.made++; }
	async start() { await played.starts; } async stop() {} async ping() {}
	async getAuthStatus() { return { isAuthenticated: true, authType: "user", login: "alex-example" }; }
	async listModels() { if (this.asked || !played.modelsFail) return []; this.asked = true; throw new Error("no answer"); }
	async resumeSession(_id, { onEvent }) { return { send: async () => { for (const event of played.answer) onEvent(event); }, abort: async () => {}, disconnect: async () => { played.closed++; } }; }
}`);
		process.env.EXXPERTS_COPILOT_PROGRAM = join(folder, "program");
		(globalThis as unknown as { copilotPlayed: Played }).copilotPlayed = { made: 0, closed: 0, answer: [] };
	});
	afterEach(() => { delete process.env.EXXPERTS_COPILOT_PROGRAM; });

	it("stopped while the program starts gives the program back", async () => {
		let started = () => {};
		played().starts = new Promise((resolve) => { started = resolve; });
		const stop = new AbortController();
		const answer = ask(stop.signal);
		await vi.waitFor(() => expect(played().made).toBe(1));
		stop.abort();
		started();
		expect((await answer).stopReason).toBe("aborted");
		// One that can't say is started anew, but never while somebody uses it.
		played().modelsFail = true;
		await copilotModels(join(folder, "state")).catch(() => {});
		expect(played().made).toBe(2);
	});

	it.each([["length", "length", 1], ["tool_calls", "toolUse", 0]])("that asks for steps and ends with %s is told as %s", async (finishReason, stopReason, closed) => {
		const step = (n: number) => ({ toolCallId: `call_${n}`, name: "write", arguments: { path: `${n}.txt` } });
		played().answer = [
			{ type: "assistant.usage", data: { inputTokens: 10, outputTokens: 5, finishReason } },
			{ type: "assistant.message", data: { messageId: "m", content: "", toolRequests: [step(1), step(2)] } },
			...[1, 2].map((n) => ({ type: "external_tool.requested", data: { requestId: `r_${n}`, ...step(n) } })),
		];
		const answer = await ask();
		expect([answer.stopReason, answer.content.length]).toEqual([stopReason, 2]);
		await new Promise((resolve) => setTimeout(resolve, 20));
		// One that was cut has nothing to wait for.
		expect(played().closed).toBe(closed);
	});
});

it("keeps a session's files in memory, empty folders included", async () => {
	const files = memoryFiles(new Map([["/state/events.jsonl", "a"]])) as Record<string, (...given: string[]) => Promise<any>>;
	await files.mkdir!("/state/temp/");
	await files.appendFile!("/state/events.jsonl", "b");
	expect(await files.readFile!("/state/events.jsonl")).toBe("ab");
	expect((await files.readdir!("/state")).sort()).toEqual(["events.jsonl", "temp"]);
	await files.rm!("/state/temp");
	expect(await files.exists!("/state/temp")).toBe(false);
	await expect(files.readFile!("/etc/passwd")).rejects.toMatchObject({ code: "ENOENT" });
});
