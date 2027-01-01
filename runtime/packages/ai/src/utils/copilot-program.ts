/**
 * GitHub's own Copilot program, as its Copilot SDK runs it: fetched when
 * somebody chooses Copilot, started when a room needs it, and signed in by the
 * person on GitHub's page. The sign-in stays with that program. Exxperts sees
 * the account's name and never a token.
 *
 * It has a folder of its own, so a Copilot the person uses elsewhere keeps its
 * account, settings and conversations, and signing out here leaves it alone.
 */
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { pathToFileURL } from "node:url";

type Package = { name: string; version: string; integrity: string };

const SDK_VERSION = "1.0.34";
const SDK = "@github/copilot-sdk";

// Each is taken only with exactly this content. A newer SDK is a change here, after its answers were read again.
const SDK_PACKAGES: Package[] = [
	{ name: SDK, version: SDK_VERSION, integrity: "sha512-dwqeNhR71lPDdzRE4QKTFXmax+dAzWfkXK4/4DKJBZp+kFrK660z+4evYdvS8Dw8yaQs1EVGAa63plrbn8MSPw==" },
	{ name: "vscode-jsonrpc", version: "10.0.0", integrity: "sha512-USSfxg0vDIpTQqlQBGxF3mBARyoS8cU7LHLpbYNh6dOJt32dlskxPWB0Irrh5TllTmyf7oNLAvqDqzklbwwnpA==" },
	{ name: "zod", version: "4.6.7", integrity: "sha512-g8W2D2kU6a8untc053fX1uVBKzM7yqAxW/3zwk83+6RyF2+SKOuV+c0wBDhUwzV1PaGapmZH+rmcUzPf+3CGwg==" },
	{ name: "lossless-json", version: "4.3.3", integrity: "sha512-FGFrGArHsv7BRiYOf37ZRieT9HlKw+Kpu9HvtpYjcoOEo8lqNkjny8A2YAfWNWWQC+9pcLIrLZ+IviKJhaHwGQ==" },
];
const PLATFORM_INTEGRITY: Record<string, string> = {
	"darwin-arm64": "sha512-zJDSa0Psmtvv2Sn394wqel1AMuzaM/Bm+8rFOw9mLO/bXzPmUIKUutNcn4RkRz3FTxnbeB/914VwL7KB4IFRZQ==",
	"darwin-x64": "sha512-bRnCZBbSnkLpKfHEO3harCa1UXwUIDG/tCuwCLhAIUrC9A6vK4Dr7uMPGqPXN+47A3Zpzk/5JmadczY1S0UQdQ==",
	"linux-arm64": "sha512-T1UWVZLQ/6yQIoXvLEepNqLi+15+BxBkkyQW4BbN1n+WJ6SMcUJFVBOVIXXbDFhG7e+xLL2ITzRBS/oRZH06Xw==",
	"linux-x64": "sha512-/3BS48gnx1mEfXXkCO/reFZudVdEb3+BOG+h7SdC/zg25wHg5FvDR0zesNYFfv47W9zOGo6SInVnKf9O1MhJ7g==",
	"linuxmusl-arm64": "sha512-l5U3Z2/vzPXaKLbmiP0b2iX5Y29lfL+ZhCfHQyaZu/jW2otlF8TjhHedFiSDC2u1fQVfiIRM+L5vpcboLP0/yA==",
	"linuxmusl-x64": "sha512-Ahe0w7JkW40cWtVd1BD2O4AsWzVB2yQw9dcgTuE5hHv1esLNHzun2BKr+kU+ueSFr/tRbJR8EF6UbtGcaYSbmA==",
	"win32-arm64": "sha512-UEpFWlJyaBhTr12JOrFKF6Pp2ydQoLzWSs+t26OJhNDKOcoJ0O/85iIFHJx+/PN/b6FsF/gcsTPdhVeM5aq6Fg==",
	"win32-x64": "sha512-d8H8C/UBgx06JILbn+AaxpjNlygi2M48T4rHBufiDYHZIeqdGkNk4Idh9dDAYM/Vze1QXS75I7kgzoBa+p49qw==",
};
const REGISTRY = "https://registry.npmjs.org";

/** Names a folder that holds the SDK already, which is then used as it is and never fetched. The tests put their stand-in there. */
export const COPILOT_PROGRAM_PATH_VARIABLE = "EXXPERTS_COPILOT_PROGRAM";

export const COPILOT_NOT_FETCHED = "GitHub's Copilot program couldn't be downloaded. Check your internet connection, then try again.";
export const COPILOT_NOT_FOR_THIS_COMPUTER = "GitHub's Copilot program doesn't run on this kind of computer.";
export const COPILOT_SIGNED_OUT = "GitHub Copilot is signed out on this computer. Sign in again.";
export const COPILOT_NOT_STARTED = "GitHub's Copilot program didn't start. Try again.";
export const COPILOT_NOT_SIGNED_IN = "GitHub Copilot didn't connect. Try again.";
export const COPILOT_NOT_KEPT = "Copilot isn't connected, because its sign-in wasn't saved.";

const IDLE_BEFORE_IT_ENDS_MS = 5 * 60_000;

function platformName(): string {
	const report = process.platform === "linux" ? (process.report?.getReport() as { header?: { glibcVersionRuntime?: string } } | undefined) : undefined;
	const system = process.platform === "linux" && !report?.header?.glibcVersionRuntime ? "linuxmusl" : process.platform;
	return `${system}-${process.arch}`;
}

const programFolder = (folder: string) => process.env[COPILOT_PROGRAM_PATH_VARIABLE]?.trim() || join(folder, `program-${SDK_VERSION}`);
const stateFolder = (folder: string) => join(folder, "home");
const sdkFile = (folder: string) => join(programFolder(folder), "node_modules", ...SDK.split("/"), "dist", "index.js");

export const isCopilotProgramHere = (folder: string): boolean => existsSync(sdkFile(folder));

export function copilotPackages(): Package[] {
	const platform = platformName();
	const integrity = PLATFORM_INTEGRITY[platform];
	if (!integrity) throw new Error(COPILOT_NOT_FOR_THIS_COMPUTER);
	return [...SDK_PACKAGES, { name: `${SDK}-${platform}`, version: SDK_VERSION, integrity }];
}

function unpack(archive: string, into: string, signal: AbortSignal | undefined): Promise<void> {
	mkdirSync(into, { recursive: true });
	// Windows has its own; one that came with another program reads "C:" as a computer's name.
	const tar = process.platform === "win32" ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar";
	return new Promise((resolve, reject) => {
		const child = spawn(tar, ["-xzf", archive, "-C", into, "--strip-components=1"], { stdio: "ignore", windowsHide: true, signal });
		child.on("error", reject);
		child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`tar ended with ${code}`))));
	});
}

/** Fetches the program, unless it is here. `onBytes` tells how much has come. Nothing of a download that ended early, or isn't what it should be, is kept. */
export async function fetchCopilotProgram(
	folder: string,
	{ onBytes, signal, packages, registry = REGISTRY }: { onBytes?: (bytes: number) => void; signal?: AbortSignal; packages?: Package[]; registry?: string } = {},
): Promise<void> {
	if (isCopilotProgramHere(folder)) return;
	const wanted = packages ?? copilotPackages();
	mkdirSync(folder, { recursive: true, mode: 0o700 });
	const making = mkdtempSync(join(folder, "getting-"));
	let bytes = 0;
	try {
		for (const { name, version, integrity } of wanted) {
			const archive = join(making, "archive.tgz");
			const response = await fetch(`${registry}/${name}/-/${name.split("/").at(-1)}-${version}.tgz`, { signal });
			if (!response.ok || !response.body) throw new Error(`${name}: ${response.status}`);
			const hash = createHash("sha512");
			await pipeline(
				Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]),
				async function* (chunks: AsyncIterable<Uint8Array>) {
					for await (const chunk of chunks) {
						hash.update(chunk);
						bytes += chunk.length;
						onBytes?.(bytes);
						yield chunk;
					}
				},
				createWriteStream(archive),
				{ signal },
			);
			if (`sha512-${hash.digest("base64")}` !== integrity) throw new Error(`${name} isn't what was expected`);
			await unpack(archive, join(making, "program", "node_modules", ...name.split("/")), signal);
			rmSync(archive);
		}
		renameSync(join(making, "program"), programFolder(folder));
	} catch (error) {
		signal?.throwIfAborted();
		// Another window got there first.
		if (!isCopilotProgramHere(folder)) throw new Error(COPILOT_NOT_FETCHED, { cause: error });
	} finally {
		rmSync(making, { recursive: true, force: true, maxRetries: 3 });
	}
}

// ---------------------------------------------------------------------------
// The running program. Only the parts of the SDK used here are described.

export type CopilotEvent = { type: string; data: Record<string, any> };

export interface CopilotSession {
	send(message: { prompt: string; attachments?: object[] }): Promise<unknown>;
	abort(): Promise<void>;
	disconnect(): Promise<void>;
	rpc: {
		tools: { handlePendingToolCall(answer: { requestId: string; result: object }): Promise<{ success: boolean }> };
		accounts: {
			set(command: { kind: "logout" }): Promise<unknown>;
			login: {
				begin(how: { kind: "githubDotCom" | "proxima"; method: "device-code" }): Promise<{ flowId: string; step: LoginStep }>;
				advance(step: { flowId: string; input?: string }): Promise<LoginStep>;
				cancel(flow: { flowId: string }): Promise<unknown>;
			};
		};
	};
}

type LoginStep =
	| { kind: "device-code"; userCode: string; verificationUri: string }
	| { kind: "input-required" }
	| { kind: "completed"; result: { status: "completed" | "needs-plaintext-consent" | "needs-account-selection" | "declined"; login?: string } }
	| { kind: "error"; message: string }
	| { kind: "open-url" | "awaiting" | "needs-interaction" };

type CopilotQuota = { isUnlimitedEntitlement?: boolean; entitlementRequests?: number; usedRequests?: number; remainingPercentage?: number; resetDate?: string };

export interface CopilotClient {
	start(): Promise<void>;
	stop(): Promise<unknown>;
	ping(): Promise<unknown>;
	getAuthStatus(): Promise<{ isAuthenticated: boolean; authType?: string; login?: string }>;
	listModels(): Promise<Array<{ id: string; policy?: { state?: string } }>>;
	/** GitHub marks it as experimental. */
	rpc: { account: { getQuota(which: object): Promise<{ quotaSnapshots?: Record<string, CopilotQuota | undefined> }> } };
	createSession(config: object): Promise<CopilotSession>;
	resumeSession(id: string, config: object): Promise<CopilotSession>;
}

// What the program needs to find its network and its folders. Every token and
// key of the person's, and any setting that would point it elsewhere, stays out:
// GitHub's program would otherwise sign in with a token meant for something else.
const PASSED_ON =
	/^(?:PATH|HOME|USER|LOGNAME|SHELL|LANG|LC_(?:ALL|CTYPE|MESSAGES)|TZ|TMPDIR|TEMP|TMP|XDG_(?:RUNTIME_DIR|CONFIG_HOME|DATA_HOME|STATE_HOME|CACHE_HOME|CURRENT_DESKTOP)|DISPLAY|WAYLAND_DISPLAY|DBUS_SESSION_BUS_ADDRESS|HTTPS?_PROXY|NO_PROXY|ALL_PROXY|NODE_EXTRA_CA_CERTS|SSL_CERT_(?:FILE|DIR)|SYSTEMROOT|SYSTEMDRIVE|WINDIR|COMSPEC|PATHEXT|APPDATA|LOCALAPPDATA|USERPROFILE|USERNAME|HOMEDRIVE|HOMEPATH|PROGRAMFILES(?:\(X86\))?|PROGRAMDATA)$/i;

function environment(folder: string): Record<string, string> {
	const env: Record<string, string> = {};
	for (const [name, value] of Object.entries(process.env)) if (value !== undefined && PASSED_ON.test(name)) env[name] = value;
	// Without its folder, GitHub's gh command has no account to lend: only a sign-in made here counts.
	return { ...env, GH_CONFIG_DIR: join(stateFolder(folder), "none"), COPILOT_AUTO_UPDATE: "false", COPILOT_TELEMETRY_DISABLED: "true" };
}

/** What a session keeps, in memory: the room's conversation is Exxperts' to store. Paths are the program's own. */
export function memoryFiles(files: Map<string, string>): object {
	const plain = (path: string) => path.replace(/\/+$/, "");
	const folders = new Set<string>();
	const isFolder = (path: string) => folders.has(plain(path)) || under(path).length > 0;
	const under = (path: string) => [...files.keys(), ...folders].filter((name) => name.startsWith(`${plain(path)}/`)).map((name) => name.slice(plain(path).length + 1));
	const missing = (path: string) => Object.assign(new Error(`ENOENT: ${path}`), { code: "ENOENT" });
	const read = (path: string) => {
		const text = files.get(path);
		if (text === undefined) throw missing(path);
		return text;
	};
	const now = new Date().toISOString();
	const names = (path: string) => [...new Set(under(path).map((name) => name.split("/")[0]!))];
	return {
		readFile: async (path: string) => read(path),
		writeFile: async (path: string, text: string) => void files.set(path, text),
		appendFile: async (path: string, text: string) => void files.set(path, (files.get(path) ?? "") + text),
		exists: async (path: string) => files.has(path) || isFolder(path),
		stat: async (path: string) => {
			const text = files.get(path);
			if (text === undefined && !isFolder(path)) throw missing(path);
			return { isFile: text !== undefined, isDirectory: text === undefined, size: Buffer.byteLength(text ?? ""), mtime: now, birthtime: now };
		},
		mkdir: async (path: string) => void folders.add(plain(path)),
		readdir: async (path: string) => names(path),
		readdirWithTypes: async (path: string) => names(path).map((name) => ({ name, type: files.has(`${plain(path)}/${name}`) ? "file" : "directory" })),
		rm: async (path: string) => {
			for (const name of [...files.keys()]) if (name === path || name.startsWith(`${plain(path)}/`)) files.delete(name);
			for (const name of [...folders]) if (name === plain(path) || name.startsWith(`${plain(path)}/`)) folders.delete(name);
		},
		rename: async (from: string, to: string) => {
			files.set(to, read(from));
			files.delete(from);
		},
	};
}

export const COPILOT_STATE_PATH = "/state";

/** None of the program's own: no tools, instructions, skills, servers or memory. The room has its own. */
export function plainSession(): Record<string, unknown> {
	return {
		clientName: "exxperts",
		availableTools: ["custom:*"],
		skipCustomInstructions: true,
		enableConfigDiscovery: false,
		enableSkills: false,
		enableSessionStore: false,
		enableFileHooks: false,
		enableHostGitOperations: false,
		enableOnDemandInstructionDiscovery: false,
		enableSessionTelemetry: false,
		infiniteSessions: { enabled: false },
		memory: { enabled: false },
		mcpServers: {},
		customAgents: [],
		includedBuiltinAgents: [],
	};
}

type Running = { client: Promise<CopilotClient>; users: number; idle?: ReturnType<typeof setTimeout> };
const running = new Map<string, Running>();

async function startProgram(folder: string): Promise<CopilotClient> {
	const { CopilotClient, RuntimeConnection } = (await import(pathToFileURL(sdkFile(folder)).href)) as {
		CopilotClient: new (options: object) => CopilotClient;
		RuntimeConnection: { forStdio(options: object): object };
	};
	const workingDirectory = join(stateFolder(folder), "empty");
	mkdirSync(workingDirectory, { recursive: true, mode: 0o700 });
	const client = new CopilotClient({
		connection: RuntimeConnection.forStdio({}),
		baseDirectory: stateFolder(folder),
		workingDirectory,
		env: environment(folder),
		logLevel: "none",
		sessionFs: { initialCwd: workingDirectory, sessionStatePath: COPILOT_STATE_PATH, conventions: "posix" },
	});
	await client.start();
	return client;
}

function end(folder: string, entry: Running): Promise<unknown> {
	clearTimeout(entry.idle);
	if (running.get(folder) === entry) running.delete(folder);
	return entry.client.then((client) => client.stop()).catch(() => {});
}

/** Lends the running program, starting it when needed. `done` gives it back; it ends after a while with nobody using it. */
export async function useCopilotProgram(folder: string): Promise<{ client: CopilotClient; done: () => void }> {
	// The plan is one person's, and so is the computer it is signed in on.
	if (process.env.EXXPERTS_SHARED_SERVER === "1" || !isCopilotProgramHere(folder)) throw new Error(COPILOT_SIGNED_OUT);
	let entry = running.get(folder);
	if (entry) {
		// It may have ended by itself since.
		const answers = await entry.client.then((client) => client.ping()).then(() => true, () => false);
		if (!answers && running.get(folder) === entry) void end(folder, entry);
		entry = running.get(folder);
	}
	if (!entry) {
		entry = { client: startProgram(folder), users: 0 };
		running.set(folder, entry);
	}
	const lent = entry;
	clearTimeout(lent.idle);
	lent.users++;
	let given = false;
	const done = () => {
		if (given) return;
		given = true;
		if (--lent.users > 0) return;
		lent.idle = setTimeout(() => void end(folder, lent), IDLE_BEFORE_IT_ENDS_MS);
		lent.idle.unref?.();
	};
	try {
		return { client: await lent.client, done };
	} catch (error) {
		if (running.get(folder) === lent) running.delete(folder);
		throw new Error(COPILOT_NOT_STARTED, { cause: error });
	}
}

/** The account signed in here. An account GitHub's other programs hold doesn't count: nobody chose it for this. */
export async function copilotAccount(client: CopilotClient): Promise<string | undefined> {
	const { isAuthenticated, authType, login } = await client.getAuthStatus();
	return isAuthenticated && authType === "user" ? (login ?? "") : undefined;
}

/** Ends the running program where nobody uses it, so the next use starts it anew. */
async function startAnew(folder: string): Promise<void> {
	const entry = running.get(folder);
	if (entry?.users === 0) await end(folder, entry);
}

/** Asks the running program, and one started anew where that one couldn't say. */
async function askProgram<T>(folder: string, question: (client: CopilotClient) => Promise<T>): Promise<T> {
	const ask = async () => {
		const { client, done } = await useCopilotProgram(folder);
		try {
			return await question(client);
		} finally {
			done();
		}
	};
	try {
		return await ask();
	} catch {
		await startAnew(folder);
		return ask();
	}
}

/** The models this account may use: none its company switched off, and none that waits to be switched on at GitHub. */
export const copilotModels = (folder: string): Promise<string[]> =>
	askProgram(folder, async (client) => (await client.listModels()).filter(({ policy }) => !policy?.state || policy.state === "enabled").map((model) => model.id));

/** What GitHub says is used of the plan's month, by everything the account does. */
export interface CopilotPlanUse {
	/** From 0 to 1, since when, and when it starts anew. */
	main?: { used: number; startsAt: number; resetsAt: number };
	unlimited?: true;
}

/** Undefined where GitHub doesn't say. Only the share is passed on: it counts requests on some plans and credits on others, and doesn't tell which. */
export async function copilotPlanUse(folder: string): Promise<CopilotPlanUse | undefined> {
	const { quotaSnapshots } = await askProgram(folder, (client) => client.rpc.account.getQuota({}));
	const quota = quotaSnapshots?.premium_interactions;
	if (!quota) return undefined;
	const { usedRequests, entitlementRequests, remainingPercentage, resetDate } = quota;
	if (quota.isUnlimitedEntitlement || entitlementRequests === -1) return { unlimited: true };
	const resetsAt = Date.parse(resetDate ?? "");
	const counted = typeof usedRequests === "number" && typeof entitlementRequests === "number" && entitlementRequests > 0;
	const used = counted ? usedRequests / entitlementRequests : typeof remainingPercentage === "number" ? 1 - remainingPercentage / 100 : Number.NaN;
	if (Number.isNaN(resetsAt) || Number.isNaN(used)) return undefined;
	const starts = new Date(resetsAt);
	return { main: { used: Math.min(1, Math.max(0, used)), startsAt: starts.setUTCMonth(starts.getUTCMonth() - 1), resetsAt } };
}

/** GitHub's own spelling of a name, or none: it is saved and shown. */
const accountName = (login: unknown) => (typeof login === "string" && /^[\w-]{1,100}$/.test(login) ? login : "");

const sessionInMemory = () => ({ ...plainSession(), createSessionFsProvider: () => memoryFiles(new Map()) });

/**
 * Signs in on GitHub's page with a short code. `host` is a company's own
 * GitHub, as a bare name. `mayKeepInFile` is asked when this computer has no safe place for the
 * sign-in, so GitHub's program would keep it in a plain file.
 */
export async function signInToCopilot(folder: string, how: Parameters<typeof signIn>[1]): Promise<{ login: string }> {
	const signedIn = await signIn(folder, how);
	// The program that was running before the sign-in goes on saying nobody is signed in when it is asked for the models.
	await startAnew(folder);
	return signedIn;
}

async function signIn(
	folder: string,
	{ host, signal, onCode, mayKeepInFile }: { host?: string; signal: AbortSignal; onCode: (code: { url: string; code: string }) => void; mayKeepInFile: () => Promise<boolean> },
): Promise<{ login: string }> {
	const { client, done } = await useCopilotProgram(folder);
	let session: CopilotSession | undefined;
	try {
		signal.throwIfAborted();
		session = await client.createSession({ ...sessionInMemory(), sessionId: randomUUID() });
		const { login } = session.rpc.accounts;
		const { flowId, step: first } = await login.begin({ kind: host ? "proxima" : "githubDotCom", method: "device-code" });
		const stopped = new Promise<never>((_, reject) => {
			const stop = () => {
				void login.cancel({ flowId }).catch(() => {});
				reject(signal.reason);
			};
			if (signal.aborted) stop();
			else signal.addEventListener("abort", stop, { once: true });
		});
		stopped.catch(() => {});
		let step = first;
		for (;;) {
			let input: string | undefined;
			if (step.kind === "input-required" && host) input = host;
			else if (step.kind === "device-code") {
				// The person types their GitHub password on this page, so whatever the program answers, it is GitHub's own.
				const page = URL.canParse(step.verificationUri) ? new URL(step.verificationUri) : undefined;
				if (page?.origin !== `https://${host ?? "github.com"}` || page.username || page.password) throw new Error(COPILOT_NOT_SIGNED_IN);
				onCode({ url: page.href, code: step.userCode });
			} else if (step.kind === "completed") {
				if (step.result.status === "completed") return { login: accountName(step.result.login) };
				if (step.result.status !== "needs-plaintext-consent") throw new Error(step.result.status === "declined" ? COPILOT_NOT_KEPT : COPILOT_NOT_SIGNED_IN);
				input = (await Promise.race([mayKeepInFile(), stopped])) ? "allow" : "deny";
			} else throw new Error(COPILOT_NOT_SIGNED_IN, { cause: "message" in step ? step.message : step.kind });
			step = await Promise.race([login.advance({ flowId, ...(input === undefined ? {} : { input }) }), stopped]);
		}
	} finally {
		await session?.disconnect().catch(() => {});
		done();
	}
}

/** Signs out, and takes away everything of GitHub's program that is here. */
export async function signOutOfCopilot(folder: string): Promise<void> {
	if (isCopilotProgramHere(folder)) {
		try {
			const { client, done } = await useCopilotProgram(folder);
			try {
				// A sign-in in the computer's keychain doesn't go with the folder.
				if ((await copilotAccount(client)) !== undefined) {
					const session = await client.createSession({ ...sessionInMemory(), sessionId: randomUUID() });
					await session.rpc.accounts.set({ kind: "logout" });
					await session.disconnect().catch(() => {});
				}
			} finally {
				done();
			}
		} catch {
			// One that no longer starts can't sign out; its folder still goes.
		}
	}
	const entry = running.get(folder);
	if (entry) await end(folder, entry);
	rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
