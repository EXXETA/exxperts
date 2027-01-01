// One made-up room for the smokes of searching by words (find-words-smoke.ts and find-words-hard-line-smoke.ts): a
// throwaway home, a folder, and its tools as a chat has them.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export { docx, pdf, pptx, xlsx } from "./small-documents.js";

export function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

const repoRoot = path.resolve(import.meta.dirname, "..", "..", "..");
const tempRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-find-words-")));
export const home = path.join(tempRoot, "home");
const agentsRoot = path.join(home, ".exxperts", "app", "personalized-agents");
fs.mkdirSync(agentsRoot, { recursive: true, mode: 0o700 });
for (const name of ["EXXPERTS_DATA_DIR", "EXXPERTS_STATE_HOME", "EXXPERTS_REAL_HOME"]) delete process.env[name];
Object.assign(process.env, { HOME: home, USERPROFILE: home, EXXETA_HOME: repoRoot, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });

export const store = await import("../src/persistent-room-workspace-policy.js");
const { persistentRoomReadingCacheDirPath, persistentRoomShelfDirPath } = await import("../src/persistent-room-shelf.js");
const { createPersistentRoomShelfTools } = await import("../src/persistent-room-shelf-tools.js");
const { createPersistentRoomWorkspaceTools, folderSearchOf } = await import("../src/persistent-room-workspace-tools.js");
const { keptDocumentsDir } = await import("../src/kept-document-words.js");

export const ROOM = "find-words-room";
fs.mkdirSync(store.persistentAgentRootPath(ROOM), { recursive: true, mode: 0o700 });
export const newFolder = (name: string): string => fs.realpathSync(fs.mkdtempSync(path.join(home, `${name}-`)));
export const folder = newFolder("papers");
export const shelf = persistentRoomShelfDirPath(ROOM);
fs.mkdirSync(shelf, { recursive: true, mode: 0o700 });

/** Saves a folder as the room's, as its settings do. */
export function useFolder(root: string): void {
	store.writePersistentRoomDefaultCapabilityPolicy(store.createPersistentRoomDefaultCapabilityPolicy({ agentId: ROOM, repoRoot, root, workspaceAccessMode: "localFiles", displayLabel: "Papers", source: "manual" }));
}
useFolder(folder);

/** The file program run without the Mac's rules, so its walk and its reads are looked at on every computer. */
export const filesByProgram = {
	serveFiles() {},
	ownTemp: () => undefined,
	spills: () => [],
	async runFileProgram(call: { command: string; cwd: string; request: string; maxOutputBytes: number }) {
		const ran = spawnSync("/bin/bash", ["-c", call.command], { cwd: call.cwd, input: call.request, maxBuffer: call.maxOutputBytes });
		return { output: ran.stdout, ended: `exit code ${ran.status}`, errorOutput: ran.stderr };
	},
};

export type Tool = (params: Record<string, unknown>, signal?: AbortSignal) => Promise<{ text: string; details?: Record<string, any> }>;
/** `both`: search_file looks through the folder too, as in a chat. */
export function toolsOf(root: string, box?: typeof filesByProgram, both = false): Record<string, Tool> {
	const policy = store.createPersistentRoomCapabilityPolicy({ agentId: ROOM, conversationId: "conversation-a", repoRoot, root, workspaceAccessMode: "localFiles", source: "manual" } as any);
	const inFolder = createPersistentRoomWorkspaceTools(policy, box ? ({ box } as any) : undefined);
	const all = [...inFolder, ...createPersistentRoomShelfTools({ roomId: ROOM, folder: both ? folderSearchOf(inFolder) : undefined })];
	return Object.fromEntries(all.map((tool) => [String(tool.name), async (params, signal) => {
		const result = await tool.execute("find-words", params as any, signal, undefined, undefined as any);
		return { text: (result.content ?? []).map((part: any) => part.text ?? "").join(""), details: result.details as Record<string, any> | undefined };
	}])) as Record<string, Tool>;
}

const keptIn = keptDocumentsDir(persistentRoomReadingCacheDirPath(ROOM));
/** The documents whose texts the room keeps, by path, with each kept file's name. */
export function keptTexts(): Map<string, string> {
	const names = fs.existsSync(keptIn) ? fs.readdirSync(keptIn).filter((name) => !name.startsWith(".")) : [];
	return new Map(names.map((name) => [path.basename(JSON.parse(fs.readFileSync(path.join(keptIn, name), "utf-8").split("\n")[0]!).real), name]));
}
export const keptText = (name: string): string => fs.readFileSync(path.join(keptIn, keptTexts().get(name)!), "utf-8");

/** The places of an answer, in order: "lease.pdf:3". */
export const placesOf = (text: string): string[] => text.split("\n\n").flatMap((block) => /^(?:\[FILE: [^\n]*\n[^\n]*\n)?(.{1,200}?:\d+): /.exec(block)?.[1] ?? []);

const failures: string[] = [];
export async function row(name: string, body: () => Promise<void>): Promise<void> {
	try {
		await body();
		console.log(`  ok   ${name}`);
	} catch (error) {
		failures.push(name);
		console.log(`  FAIL ${name}: ${(error as Error).message}`);
	}
}

export function finish(smoke: string): void {
	fs.rmSync(tempRoot, { recursive: true, force: true });
	if (failures.length > 0) {
		console.error(`${smoke} failed: ${failures.join("; ")}`);
		process.exitCode = 1;
	} else console.log(`${smoke} passed`);
}
