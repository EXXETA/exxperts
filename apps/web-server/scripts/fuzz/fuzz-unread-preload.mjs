// Loaded by fuzz-unread.ts into its server: now and then the disk doesn't give a saved file that is there, as with too many
// files open. Whoever then writes that same file without having read it again saves it without what stood in it: that is told
// on the error stream, once for each place that does it.
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";
import { isMainThread } from "node:worker_threads";

const root = path.join(process.env.HOME ?? "", ".exxperts") + path.sep, share = Number(process.env.FUZZ_UNREAD_SHARE ?? 0.03), from = Date.now() + 8_000;
const real = { exists: fs.existsSync, read: fs.readFileSync, stat: fs.statSync };
/** The files not given, until they are read again. */
const missed = new Map();
const told = new Set();
let given = 0;
const at = (target) => (typeof target === "string" ? path.resolve(target) : target instanceof URL ? target.pathname : "");
const saved = (file) => file.startsWith(root) && /\.(json|md|jsonl|txt)$/.test(file);
const frames = () => (new Error().stack ?? "").split("\n").filter((line) => /apps\/|pi-package|runtime\/packages/.test(line) && !line.includes("fuzz-unread-preload")).map((line) => line.trim().replace(/^at /, "").replace(/\(?(?:file:\/\/)?\/.*?\/(apps|pi-package|runtime\/packages)\//, "($1/")).slice(0, 5);

function refuse(target) {
	const file = at(target);
	if (!saved(file) || Date.now() < from) return;
	if (Math.random() >= share || !real.exists(file)) { missed.delete(file); return; }
	missed.set(file, { at: Date.now(), by: frames(), text: String(real.read(file)) });
	given += 1;
	throw Object.assign(new Error(`EMFILE: too many open files, open '${file}'`), { code: "EMFILE", syscall: "open", path: file });
}
function wrote(target, text) {
	const file = at(target), one = missed.get(file);
	if (!one) return;
	missed.delete(file);
	if (Date.now() - one.at > 2_000 || text === one.text) return;
	const by = frames(), key = `${path.basename(file).replace(/[\w-]*\d[\w-]*/g, "N")} ${one.by[1] ?? one.by[0]} ${by[1] ?? by[0]}`;
	if (told.has(key)) return;
	told.add(key);
	process._rawDebug(`UNREAD ${JSON.stringify({ file: file.slice(root.length), was: one.text.length, is: text.length, read: one.by, written: by, before: one.text.slice(0, 300), after: text.slice(0, 300) })}`);
}
const textOf = (file) => { try { return String(real.read(file)); } catch { return ""; } };

if (isMainThread) {
	const { readFileSync, writeFileSync, renameSync } = fs, { readFile, writeFile, rename } = fs.promises;
	fs.readFileSync = (target, ...rest) => { refuse(target); return readFileSync(target, ...rest); };
	fs.promises.readFile = async (target, ...rest) => { refuse(target); return readFile(target, ...rest); };
	fs.writeFileSync = (target, data, ...rest) => { if (missed.has(at(target))) wrote(target, String(data)); return writeFileSync(target, data, ...rest); };
	fs.promises.writeFile = async (target, data, ...rest) => { if (missed.has(at(target))) wrote(target, String(data)); return writeFile(target, data, ...rest); };
	fs.renameSync = (old, target) => { if (missed.has(at(target))) wrote(target, textOf(old)); return renameSync(old, target); };
	fs.promises.rename = async (old, target) => { if (missed.has(at(target))) wrote(target, textOf(old)); return rename(old, target); };
	syncBuiltinESMExports();
	process.on("exit", () => process._rawDebug(`UNREAD-COUNT ${given}`));
	setInterval(() => process._rawDebug(`UNREAD-COUNT ${given}`), 10_000).unref();
}
