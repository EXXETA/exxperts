// A PDF that goes away between the look at it and the read of its first bytes is answered as a file that isn't there
// (P1), never as a kind with no preview, which would send the person to a download that fails too. An empty file named
// .pdf, whose first bytes can be read, keeps its own answer (P2), and a real one is still shown (P3).
// Calls the route in this process, where the read can be made to fail at that moment.
// Run: npm run smokes -- pdf-gone-at-its-read
import assert from "node:assert/strict";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";

const home = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "exx-pdf-gone-")));
process.env.HOME = home;
process.env.USERPROFILE = home;
process.env.EXXPERTS_CODING_AGENT_DIR = path.join(home, ".exxperts", "agent");
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = path.join(home, ".exxperts", "app", "personalized-agents");
process.env.EXXETA_HOME = path.resolve(import.meta.dirname, "..", "..", "..");
delete process.env.EXXPERTS_STATE_HOME;
delete process.env.EXXPERTS_DATA_DIR;
for (const folder of [process.env.EXXPERTS_CODING_AGENT_DIR, process.env.EXXETA_PERSISTENT_AGENTS_ROOT]) fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
process.on("exit", () => fs.rmSync(home, { recursive: true, force: true }));

const { createPersistentAgentFromScaffoldInput } = await import("../src/persistent-agent-create.js");
const { persistentRoomShelfDirPath } = await import("../src/persistent-room-shelf.js");
const { app, AUTH_HEADER_NAME, AUTH_TOKEN } = await import("../src/server-app.js");
await import("../src/room-files-routes.js");
await app.ready();

const room = createPersistentAgentFromScaffoldInput({ displayName: "Papers", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.id;
const shelf = persistentRoomShelfDirPath(room);
fs.mkdirSync(shelf, { recursive: true });
for (const [name, words] of [["report.pdf", "%PDF-1.4\n%%EOF\n"], ["gone.pdf", "%PDF-1.4\n%%EOF\n"], ["empty.pdf", ""]] as const) fs.writeFileSync(path.join(shelf, name), words);

const look = (name: string) => app.inject({ method: "GET", url: `/api/persistent-agents/${room}/files/${name}`, headers: { [AUTH_HEADER_NAME]: AUTH_TOKEN, host: "127.0.0.1" } });

const never = await look("never-there.pdf");
const openSync = fs.openSync;
let went = 0;
fs.openSync = ((file: fs.PathLike, ...rest: [fs.OpenMode, fs.Mode?]) => {
	if (path.basename(String(file)) === "gone.pdf") {
		went++;
		fs.rmSync(file, { force: true });
	}
	return openSync(file, ...rest);
}) as typeof fs.openSync;
syncBuiltinESMExports();
const gone = await look("gone.pdf");
fs.openSync = openSync;
syncBuiltinESMExports();
assert(went > 0, "P1 the file went away at the read of its first bytes");
assert.deepEqual([gone.statusCode, gone.body], [never.statusCode, never.body], "P1 a PDF gone at its read is answered as one that isn't there");
assert.equal(gone.statusCode, 404);
assert.equal(gone.headers.etag, undefined, "P1 and names no version");
console.log("ok P1 a PDF that went away as it was read is answered as one that isn't there");
const empty = await look("empty.pdf");
assert.equal(empty.statusCode, 415, `P2 an empty file has no preview, got ${empty.statusCode} ${empty.body}`);
console.log("ok P2 an empty file named .pdf still says that it has no preview");
const shown = await look("report.pdf");
assert.deepEqual([shown.statusCode, shown.headers["content-type"]], [200, "application/pdf"], "P3 a real PDF is shown");
console.log("ok P3 a real PDF is still shown");
console.log("pdf-gone-at-its-read smoke: ok");
process.exit(0);
