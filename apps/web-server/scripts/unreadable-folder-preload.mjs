// Loaded by a smoke into its server: while the file UNREADABLE_WHILE is there, the folder UNREADABLE_FOLDER can't be
// listed, as with too many files open or a disk that hiccups. It still counts as there, and what is in it can be read by name.
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";

const file = process.env.UNREADABLE_WHILE ?? "", folder = path.resolve(process.env.UNREADABLE_FOLDER ?? "");
const real = fs.readdirSync;
fs.readdirSync = (...args) => {
	if (typeof args[0] === "string" && path.resolve(args[0]) === folder && fs.existsSync(file)) throw Object.assign(new Error(`EMFILE: too many open files, scandir '${args[0]}'`), { code: "EMFILE", syscall: "scandir" });
	return real.apply(fs, args);
};
syncBuiltinESMExports();
