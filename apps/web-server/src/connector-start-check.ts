/**
 * A local connector program runs on this computer with the person's rights,
 * outside every room's protection, as other coding assistants run theirs: it
 * starts wherever its program sits, a room's folder included. What is kept
 * from its start: a short environment without the app's own secrets (patch 13
 * in scripts/patch-mcp-adapter.mjs) and the PATH it is looked for along
 * (connector-search-path.ts), which installConnectorStartCheck puts where the
 * adapter finds it. The lookups here say which program a command names, so a
 * failed start can tell a missing program.
 */

import fs from "node:fs";
import path from "node:path";
import { connectorSearchPath } from "./connector-search-path.js";

const executableSuffixes = (platform: NodeJS.Platform) => (platform === "win32" ? ["", ...(process.env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean)] : [""]);

/** The files a command can name, in the order they are looked up: by its path when it has one, else along PATH (on Windows the working folder comes first). */
function programCandidates(command: string, cwd: string, searchPath: string, platform: NodeJS.Platform): string[] {
	const folders = searchPath.split(path.delimiter).filter(Boolean);
	const places = /[\\/]/.test(command) ? [path.resolve(cwd, command)] : [...(platform === "win32" ? [cwd] : []), ...folders].map((folder) => path.resolve(cwd, folder, command));
	const suffixes = executableSuffixes(platform);
	return places.flatMap((place) => suffixes.map((suffix) => place + suffix));
}

/** A file the system would start: on Windows any file, elsewhere one that may be run. */
function runnable(target: string, platform: NodeJS.Platform): boolean {
	try {
		if (!fs.statSync(target).isFile()) return false;
		if (platform !== "win32") fs.accessSync(target, fs.constants.X_OK);
		return true;
	} catch {
		return false;
	}
}

/** The file a command names, looked up as the start looks it up: the first candidate that can run. */
export function programFile(command: string, cwd: string, searchPath: string, platform: NodeJS.Platform = process.platform): string | null {
	return programCandidates(command, cwd, searchPath, platform).find((candidate) => runnable(candidate, platform)) ?? null;
}

/**
 * Whether Windows has no file for a command anywhere it looks, as a failed
 * check asks. A file that can't be read counts as there, since Windows may
 * still start it (the Microsoft Store's python.exe is one).
 */
export function programMissingOnWindows(command: string, cwd: string, searchPath: string): boolean {
	return programCandidates(command, cwd, searchPath, "win32").every((candidate) => {
		try {
			return !fs.statSync(candidate).isFile();
		} catch (error) {
			return ["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "");
		}
	});
}

declare global {
	/** Where the adapter's patched start and npx lookup find a connector's PATH (scripts/patch-mcp-adapter.mjs, patch 14 reads it by this name). */
	var exxpertsConnectorSearchPath: typeof connectorSearchPath | undefined;
}

/** Puts the PATH a connector program is looked for along where the adapter's patched start finds it, for every connector manager in this process. */
export function installConnectorStartCheck(): void {
	globalThis.exxpertsConnectorSearchPath = connectorSearchPath;
}

/** A room named on a refused start. Nothing refuses a start by place any more: kept with startRefusalOf for mcp-admin.ts's Test, which still reads it. */
export interface ConnectorStartRefusal {
	roomId: string;
	roomName: string;
}

/** Always null: no start is refused by where its program sits. */
export function startRefusalOf(_error: unknown): ConnectorStartRefusal | null {
	return null;
}
