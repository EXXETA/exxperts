import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as pause } from "node:timers/promises";

import type { ToolDefinition } from "@exxeta/exxperts-runtime";
import type { MadeFile } from "./room-folder-shapes.js";

/**
 * The files a command made or changed in the room's folder, for the cards under
 * the answer: the folder's documents before the command, and after it. Only the
 * page is told; the model reads a result's words, never its details. A folder
 * too large to look through in time is left alone, so a command never waits for it.
 */

/** What a person opens: never code, which a command in a project changes by the dozen. */
const DOCUMENTS = new Set([".xlsx", ".xlsm", ".docx", ".pptx", ".pdf", ".csv", ".md", ".txt", ".html", ".png", ".jpg", ".jpeg"]);
const MOST_ENTRIES = 20_000;
const LONGEST_LOOK_MS = 1_000;
const MOST_NAMED = 100;

/** Dot names, what packages bring, and Office's own lock files. */
const passedOver = (name: string): boolean => name.startsWith(".") || name.startsWith("~$") || name === "node_modules";

/** Whether the folders below `folder` are looked at too: not where it holds the person's own home, since macOS asks them about some of those. `rules` lets a smoke check Windows' drives on any computer. */
export function looksBelow(folder: string, home: string, rules: path.PlatformPath = path): boolean {
	const toHome = rules.relative(folder, home);
	return toHome === ".." || toHome.startsWith(`..${rules.sep}`) || rules.isAbsolute(toHome);
}

async function look(folder: string, until: number): Promise<Map<string, string> | null> {
	const found = new Map<string, string>();
	const below = looksBelow(folder, os.homedir());
	const folders = [folder];
	let entries = 0;
	for (const at of folders) {
		// A folder below that can't be read, or went meanwhile, has nothing to name.
		const level = await fs.readdir(at, { withFileTypes: true }).catch(() => null);
		if (level === null && at === folder) return null;
		entries += level?.length ?? 0;
		if (entries > MOST_ENTRIES || Date.now() > until) return null;
		const kept = (level ?? []).filter((entry) => !passedOver(entry.name));
		if (below) folders.push(...kept.filter((entry) => entry.isDirectory()).map((entry) => path.join(at, entry.name)));
		await Promise.all(kept.filter((entry) => entry.isFile() && DOCUMENTS.has(path.extname(entry.name).toLowerCase())).map(async (entry) => {
			const file = path.join(at, entry.name);
			const stat = await fs.stat(file).catch(() => null);
			if (stat) found.set(path.relative(folder, file).split(path.sep).join("/"), `${stat.mtimeMs}:${stat.size}`);
		}));
	}
	return found;
}

/** The folder's documents, by path, each with what tells a change; null when that takes too long. */
const documentsIn = (folder: string): Promise<Map<string, string> | null> =>
	Promise.race([look(folder, Date.now() + LONGEST_LOOK_MS), pause(LONGEST_LOOK_MS, null, { ref: false })]);

function madeBetween(before: ReadonlyMap<string, string>, after: ReadonlyMap<string, string>): MadeFile[] {
	return [...after]
		.filter(([file, stamp]) => before.get(file) !== stamp)
		.sort(([a], [b]) => a.localeCompare(b))
		.slice(0, MOST_NAMED)
		.map(([file]) => ({ path: file, created: !before.has(file) }));
}

/**
 * The named files that are files inside the folder, by `root`: its real path as it was before the command. A look
 * follows no link it finds, but a folder, or the room's folder itself, swapped for a link while the look reads it
 * would name what lies beyond: a name that leads out of that folder now, or to nothing, is never shown.
 */
async function insideFolder(folder: string, root: string, made: MadeFile[]): Promise<MadeFile[]> {
	const inside = await Promise.all(made.map(async (file) => {
		const real = await fs.realpath(path.join(folder, ...file.path.split("/"))).catch(() => null);
		const toFile = real === null ? null : path.relative(root, real);
		return toFile !== null && toFile !== "" && toFile !== ".." && !toFile.startsWith(`..${path.sep}`) && !path.isAbsolute(toFile);
	}));
	return made.filter((_, at) => inside[at]);
}

/** What must still hold when a command starts: why commands are off now, if they are, and where a call that started nothing is noted. */
export interface StartChecks {
	off: () => string | null;
	notStarted: (toolCallId: string) => void;
}

/** A command tool whose result also names the files its command made or changed in the folder. */
export function namingMadeFiles(tool: ToolDefinition<any, any>, folder: string, checks: StartChecks): ToolDefinition<any, any> {
	let looks = true;
	return {
		...tool,
		async execute(toolCallId, params, signal, onUpdate, ctx) {
			const root = looks ? await fs.realpath(folder).catch(() => null) : null;
			const before = root !== null ? await documentsIn(folder) : null;
			looks = before !== null;
			// The look waits on the disk after the caller's last checks: a Stop or a Turn off given meanwhile keeps the
			// command from starting, as one given before it would. The runtime's own tool starts its shell even on a stopped
			// call, and only then stops it.
			const refused = signal?.aborted ? "Command aborted" : checks.off();
			if (refused) {
				checks.notStarted(toolCallId);
				throw new Error(refused);
			}
			const result = await tool.execute(toolCallId, params, signal, onUpdate, ctx);
			const after = before && (await documentsIn(folder));
			const madeFiles = root !== null && before && after ? await insideFolder(folder, root, madeBetween(before, after)) : [];
			return madeFiles.length ? { ...result, details: { ...result.details, madeFiles } } : result;
		},
	};
}
