// Loaded by full-disk-smoke.ts into its server: while the file FULL_DISK_FILE is there, the disk is full. Every write
// under FULL_DISK_ROOT fails as it does then, and the disk says it has no room. No real disk is filled. Words in that
// file name what still fits: a disk whose last room went to one file has none for the next.
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";

const file = process.env.FULL_DISK_FILE ?? "", root = path.resolve(process.env.FULL_DISK_ROOT ?? "");
const exists = fs.existsSync;
const full = () => exists(file);
const lastFits = (target) => { const named = fs.readFileSync(file, "utf8").trim(); return named !== "" && String(target).includes(named); };
const inRoot = (target) => (typeof target === "string" || target instanceof URL) && path.resolve(target instanceof URL ? target.pathname : target).startsWith(root + path.sep);
const noRoom = (call, target) => Object.assign(new Error(`ENOSPC: no space left on device, ${call} '${target}'`), { code: "ENOSPC", syscall: call });

const writes = (name, args) => (name.startsWith("open") ? /[wa+]/.test(String(args[1] ?? "r")) || (typeof args[1] === "number" && (args[1] & (fs.constants.O_WRONLY | fs.constants.O_RDWR)) !== 0) : true);
const targetOf = (name, args) => (/^(link|copyFile)/.test(name) ? args[1] : args[0]);
for (const name of ["appendFileSync", "copyFileSync", "linkSync", "mkdirSync", "openSync", "writeFileSync"]) {
	const real = fs[name];
	fs[name] = (...args) => {
		// A folder that is there already takes no room.
		if (full() && inRoot(targetOf(name, args)) && writes(name, args) && !(name === "mkdirSync" && exists(args[0])) && !lastFits(targetOf(name, args))) throw noRoom("write", targetOf(name, args));
		return real.apply(fs, args);
	};
}
for (const name of ["appendFile", "copyFile", "link", "mkdir", "open", "writeFile"]) {
	const real = fs.promises[name];
	fs.promises[name] = async (...args) => {
		if (full() && inRoot(targetOf(name, args)) && writes(name, args) && !(name === "mkdir" && exists(args[0])) && !lastFits(targetOf(name, args))) throw noRoom("write", targetOf(name, args));
		return real.apply(fs.promises, args);
	};
}
const statfs = fs.statfsSync;
fs.statfsSync = (...args) => { const disk = statfs.apply(fs, args); return full() ? Object.assign(disk, { bavail: 0, bfree: 0 }) : disk; };
syncBuiltinESMExports();
