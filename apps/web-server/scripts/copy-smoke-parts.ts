// What the smokes of a copy share: a computer of its own for each home, with the real server on it, and a zip made by hand.
import type { ChildProcessWithoutNullStreams, SpawnOptions } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CONTENTS_FILE } from "../src/copy-parts.js";
import { ZipWriter } from "../src/copy-zip.js";
import { SERVER_STOP_MESSAGE } from "../src/server-stop.js";
import { authedFetch, freePort, killSmokeServer, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

export const same = (got: unknown, want: unknown, what: string): void => { if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: got ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`); };
export const holds = (value: unknown, what: string): void => { if (!value) throw new Error(what); };
const waitUntil = waitEvery(50);
// Windows knows no signal that lets a program end by itself: there the server is asked over its channel, as the desktop app asks.
const windows = process.platform === "win32";

export const COPY_TYPE = "application/x-exxperts-copy";

export class Computer {
	readonly app: string; readonly agent: string; readonly rooms: string; readonly own: string;
	base = "";
	output: string[] = [];
	server: ChildProcessWithoutNullStreams | null = null;
	constructor(readonly home: string) {
		this.app = path.join(home, ".exxperts", "app");
		this.agent = path.join(home, ".exxperts", "agent");
		this.rooms = path.join(this.app, "personalized-agents");
		this.own = path.join(home, ".exxperts rooms");
		for (const dir of [this.rooms, this.agent]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
	}
	async start(more: Record<string, string> = {}, options: { shared?: boolean } = {}): Promise<void> {
		const port = await freePort();
		this.base = `http://127.0.0.1:${port}`;
		const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
		// Rooms get folders of their own here, as on a person's computer.
		const server = startSmokeServer({ env: smokeHomeEnv(this.home, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: root, EXXPERTS_OWN_FOLDERS: "on", EXXPERTS_LINUX_BOX: "off", ...more }) as NodeJS.ProcessEnv, ...(windows ? { stdio: ["pipe", "pipe", "pipe", "ipc"] as const } : {}) } as SpawnOptions, options);
		this.server = server;
		for (const stream of [server.stdout, server.stderr]) stream.on("data", (chunk) => this.output.push(String(chunk)));
		await waitForServer(server, this.base, 60_000);
	}
	stop = async (): Promise<void> => {
		const server = this.server;
		if (windows && server?.connected) {
			const gone = once(server, "exit");
			server.send({ type: SERVER_STOP_MESSAGE });
			await Promise.race([gone, new Promise((resolve) => setTimeout(resolve, 10_000).unref())]);
		}
		await stopSmokeServer(server);
		this.server = null;
	};
	kill = async (): Promise<void> => { await killSmokeServer(this.server); this.server = null; };
	async call(method: string, at: string, body?: unknown): Promise<{ status: number; body: any }> {
		const response = await authedFetch(`${this.base}${at}`, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
		const text = await response.text();
		return { status: response.status, body: text ? JSON.parse(text) : null };
	}
	async must(method: string, at: string, body?: unknown): Promise<any> {
		const answer = await this.call(method, at, body);
		if (answer.status >= 300) throw new Error(`${method} ${at}: ${answer.status} ${JSON.stringify(answer.body)}`);
		return answer.body;
	}
	/** Presses Save a copy and fetches it, as the page does. `told`: a page in the desktop app, which says how the download ends. */
	async save(to: string, told = false): Promise<any> {
		const asked = await this.must("POST", "/api/copy/save", { told });
		const response = await authedFetch(`${this.base}/api/copy/save/${asked.id}`);
		same(response.status, 200, "the copy is sent");
		await fs.promises.writeFile(to, response.body as never);
		return (await this.must("GET", "/api/copy")).saving;
	}
	async send(file: string | Buffer): Promise<{ status: number; body: any }> {
		const bytes = typeof file === "string" ? await fs.promises.readFile(file) : file;
		const response = await authedFetch(`${this.base}/api/copy/in`, { method: "POST", headers: { "content-type": COPY_TYPE }, body: new Uint8Array(bytes) });
		return { status: response.status, body: await response.json() };
	}
	async bring(id: string, rooms: string[], shared = false): Promise<any> {
		await this.must("POST", `/api/copy/in/${id}/bring`, { rooms, shared });
		return await this.brought();
	}
	async brought(): Promise<any> {
		let now: any;
		await waitUntil(async () => ["done", "failed"].includes((now = (await this.must("GET", "/api/copy")).incoming)?.state), "the copy is in, or not", 60_000);
		return now;
	}
	readonly names = (): string[] => fs.readdirSync(this.rooms).filter((name) => !name.startsWith(".")).sort();
}

/** Every file under a folder with its bytes, so a test can say that nothing changed. */
export function filesUnder(root: string): [place: string, bytes: string][] {
	const found: [string, string][] = [];
	const walk = (dir: string): void => {
		for (const entry of fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : []) {
			const file = path.join(dir, entry.name);
			if (entry.isDirectory()) walk(file);
			else found.push([path.relative(root, file).split(path.sep).join("/"), entry.isFile() ? fs.readFileSync(file, "latin1") : "a link"]);
		}
	};
	walk(root);
	return found.sort(([a], [b]) => (a < b ? -1 : 1));
}

/** A zip as the app writes one, of these entries, with a true list of what is in it unless another is given. */
export async function zipOf(entries: readonly [name: string, words: string | Buffer][], contents?: (count: number) => unknown): Promise<Buffer> {
	const zip = new ZipWriter(), parts: Buffer[] = [];
	for (const [name, words] of entries) for await (const bytes of zip.entry({ name, words })) parts.push(bytes);
	if (contents) for await (const bytes of zip.entry({ name: CONTENTS_FILE, words: JSON.stringify(contents(entries.length + 1)) })) parts.push(bytes);
	parts.push(...zip.end());
	return Buffer.concat(parts);
}

/** Where an entry's line in the zip's list starts, to change it by hand. */
export function lineOf(zip: Buffer, name: string): number {
	const at = zip.lastIndexOf(Buffer.from(name)) - 46;
	if (at < 0 || zip.readUInt32LE(at) !== 0x02014b50) throw new Error(`${name} is not in the list`);
	return at;
}
