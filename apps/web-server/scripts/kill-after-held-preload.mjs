// Loaded into a smoke's server: once armed, the server dies, as a power cut or
// `kill -9` would, just before its first write after a held-messages file
// changed. It finds where a held message goes before its words are written
// anywhere else.
//
// KILL_ROOT          only writes under this folder count
// KILL_ARM           counting starts once this file exists
// KILL_HELD_COMMIT   set to n: the server dies instead just before the nth held-messages file lands (its rename or
//                    removal) after arming, between two writes of one change to the held messages
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";

const root = path.resolve(process.env.KILL_ROOT ?? "");
const armFile = process.env.KILL_ARM ?? "";
const commitAt = Number(process.env.KILL_HELD_COMMIT ?? 0);
let heldChanged = false;
let commits = 0;

function step(target, lands) {
	if (typeof target !== "string" && !(target instanceof URL)) return;
	const file = path.resolve(String(target));
	if (!file.startsWith(root + path.sep) || !fs.existsSync(armFile)) return;
	const held = file.split(path.sep).includes("held-messages");
	if (commitAt) {
		if (held && lands && ++commits >= commitAt) process.kill(process.pid, "SIGKILL");
		return;
	}
	if (held) heldChanged = true;
	else if (heldChanged) process.kill(process.pid, "SIGKILL");
}
const LANDS = new Set(["renameSync", "rmSync", "unlinkSync", "rename", "rm", "unlink"]);

const writes = (flags) => /[wa+]/.test(String(flags ?? "r"));
for (const name of ["writeFileSync", "appendFileSync", "renameSync", "rmSync", "unlinkSync", "openSync"]) {
	const real = fs[name];
	fs[name] = function (target, ...rest) {
		if (name !== "openSync" || writes(rest[0])) step(target, LANDS.has(name));
		return real.call(this, target, ...rest);
	};
}
for (const name of ["writeFile", "appendFile", "rename", "rm", "unlink"]) {
	const real = fs.promises[name];
	fs.promises[name] = function (target, ...rest) {
		step(target, LANDS.has(name));
		return real.call(this, target, ...rest);
	};
}
syncBuiltinESMExports();
