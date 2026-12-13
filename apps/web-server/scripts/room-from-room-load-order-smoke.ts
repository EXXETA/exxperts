// room-from-room.ts sits in an import cycle with the shelf migration's module (through persistent-agent-create.ts,
// persistent-agent-turns.ts and persistent-agent-threads.ts), and the app's own start order hides a module that reads
// a value of the other while it loads. Each is imported first here, alone in a fresh process, and must load.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const FIRST = [
	{ file: "apps/web-server/src/room-from-room.ts", export: "createRoomFromRoom" },
	{ file: "apps/web-server/src/persistent-room-shelf-migration.ts", export: "migrateTaskArtifactsToShelves" },
];

const home = fs.mkdtempSync(path.join(os.tmpdir(), "exxeta-room-from-room-load-order-"));
try {
	for (const first of FIRST) {
		const script = `const m = await import(${JSON.stringify(pathToFileURL(path.join(root, first.file)).href)}); process.stdout.write(typeof m[${JSON.stringify(first.export)}]);`;
		const run = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", script], {
			cwd: root,
			encoding: "utf8",
			env: { ...process.env, HOME: home, USERPROFILE: home, EXXETA_PERSISTENT_AGENTS_ROOT: path.join(home, "rooms") },
			timeout: 60_000,
		});
		if (run.status !== 0 || run.stdout !== "function") {
			throw new Error(`${first.file} imported first did not load (exit ${run.status}, printed ${JSON.stringify(run.stdout)}):\n${run.stderr}`);
		}
		console.log(`ok - ${first.file} loads when it is imported first`);
	}
} finally {
	fs.rmSync(home, { recursive: true, force: true });
}
