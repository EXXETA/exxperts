import fs from "node:fs";
import path from "node:path";

/** Each program's cache or settings folder in the room's caches, by the variable that names it, on the Mac and on Windows. */
const ROOM_CACHES = {
	XDG_CACHE_HOME: "xdg",
	npm_config_cache: "npm",
	npm_config_store_dir: "pnpm",
	YARN_CACHE_FOLDER: "yarn",
	PIP_CACHE_DIR: "pip",
	UV_CACHE_DIR: "uv",
	GOCACHE: "go-build",
	GOMODCACHE: "go-mod",
	CARGO_HOME: "cargo",
	MPLCONFIGDIR: "matplotlib",
} as const;

/** The cache names of a command's environment, each folder placed by `cache`. */
export function cacheEnvironment(cache: (name: string) => string): Record<string, string> {
	return {
		...Object.fromEntries(Object.entries(ROOM_CACHES).map(([variable, name]) => [variable, cache(name)])),
		// Charts draw to files: matplotlib never reaches for a window, which the box refuses.
		MPLBACKEND: "Agg",
	};
}

/**
 * Makes each cache folder in the room's caches before a turn's first command.
 * pip switches its cache off when its folder is missing and the folder above
 * can't be written, which the box keeps so on purpose. One plain mkdir each:
 * a name that is already there, a link a command planted included, is left as
 * it is, never followed or changed, and no failure stops the turn.
 */
export function makeRoomCaches(caches: string): void {
	for (const name of Object.values(ROOM_CACHES)) {
		try {
			fs.mkdirSync(path.join(caches, name), { mode: 0o700 });
		} catch {
			// The program makes its own folder, or runs without its cache, as before.
		}
	}
}
