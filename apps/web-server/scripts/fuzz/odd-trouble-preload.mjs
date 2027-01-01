// Loaded by odd-saves.ts into its server: the disk makes trouble at one given call. The file ODD_TROUBLE_FILE says which:
// { id, after, how, part, code }. `after` so many changes of the disk under ODD_TROUBLE_ROOT it happens: "kill" ends the
// server in the middle of that write, "full" leaves no room from there on until the file is gone, "once" fails that one call.
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";

const file = process.env.ODD_TROUBLE_FILE ?? "", root = (process.env.ODD_TROUBLE_ROOT ?? "") + path.sep;
const real = { exists: fs.existsSync, read: fs.readFileSync, append: fs.appendFileSync, write: fs.writeSync, close: fs.closeSync, open: fs.openSync };
const fds = new Map();
let id = null, left = 0, now = null, on = false;
const at = (target) => { const text = target instanceof URL ? target.pathname : typeof target === "string" ? target : typeof target === "number" ? fds.get(target) ?? "" : ""; return path.resolve(text || "/"); };
const mine = (target) => { const place = at(target); return place.startsWith(root) && /runtime\/(file-|shelf|trash|files)|\/files\/|\/Odd Folder\/|shelf|trash/.test(place) && !/reading-cache|\.jsonl/.test(place); };
const fail = (code, call, target) => Object.assign(new Error(`${code}: made-up trouble, ${call} '${at(target)}'`), { code, syscall: call });
const tell = (call, target) => { try { real.append(`${file}.log`, `${id} ${now.how} ${call} ${at(target).slice(root.length)}\n`); } catch { /* */ } };
/** Null where the call goes on; else what to do in its place. */
function due(call, target, takesRoom) {
	if (!real.exists(file)) { on = false; return null; }
	const asked = JSON.parse(real.read(file, "utf8"));
	if (asked.id !== id) { id = asked.id; left = asked.after; now = asked; on = false; }
	if (!mine(target)) return null;
	if (on && now.how === "full") return takesRoom ? "fail" : null;
	if (left < 0) return null;
	if (left-- > 0) return null;
	tell(call, target);
	if (now.how === "kill") return "kill";
	if (now.how === "full") { on = true; return takesRoom ? "fail" : null; }
	return "fail";
}
const die = () => { process.kill(process.pid, "SIGKILL"); for (;;) { /* until it lands */ } };
const code = () => (now.how === "full" ? "ENOSPC" : now.code);
const partOf = (length) => Math.floor(length * now.part);

const opens = fs.openSync;
fs.openSync = (...args) => {
	const flags = args[1] ?? "r", writes = typeof flags === "number" ? (flags & 3) !== 0 : /[wa+]/.test(flags), makes = typeof flags === "string" ? /[wa]/.test(flags) : (flags & fs.constants.O_CREAT) !== 0;
	if (writes) { const what = due("open", args[0], makes); if (what === "kill") die(); if (what) throw fail(code(), "open", args[0]); }
	const fd = opens.apply(fs, args); fds.set(fd, at(args[0])); return fd;
};
const write = fs.writeSync;
fs.writeSync = (fd, data, offset, length, position) => {
	const what = due("write", fd, true);
	if (what) {
		const bytes = Buffer.isBuffer(data) ? data.subarray(offset ?? 0, (offset ?? 0) + (length ?? data.length)) : Buffer.from(String(data)), some = partOf(bytes.length);
		if (some > 0) write(fd, bytes, 0, some, Buffer.isBuffer(data) ? position ?? null : null);
		if (what === "kill") die();
		if (some > 0 && Buffer.isBuffer(data)) { return some; }
		throw fail(code(), "write", fd);
	}
	return write.call(fs, fd, data, offset, length, position);
};
const writeFile = fs.writeFileSync;
fs.writeFileSync = (target, data, options) => {
	const what = due("writeFile", target, true);
	if (what) {
		const bytes = Buffer.isBuffer(data) ? data : Buffer.from(String(data));
		try { writeFile(target, bytes.subarray(0, partOf(bytes.length)), options); } catch { /* it wasn't to be there */ }
		if (what === "kill") die();
		throw fail(code(), "write", target);
	}
	return writeFile.call(fs, target, data, options);
};
for (const [name, takesRoom, which] of [["renameSync", false, 1], ["mkdirSync", true, 0], ["rmSync", false, 0], ["unlinkSync", false, 0], ["copyFileSync", true, 1], ["linkSync", true, 1], ["ftruncateSync", false, 0], ["fsyncSync", false, 0], ["utimesSync", false, 0]]) {
	const does = fs[name];
	fs[name] = (...args) => {
		const what = name === "mkdirSync" && real.exists(args[0]) || name === "rmSync" && !real.exists(args[0]) ? null : due(name, mine(args[which]) ? args[which] : args[0], takesRoom);
		// Killed right before or right after it.
		if (what === "kill") { if (now.part > 0.5) try { does.apply(fs, args); } catch { /* */ } die(); }
		if (what) throw fail(code(), name, args[0]);
		return does.apply(fs, args);
	};
}
for (const [name, takesRoom, which] of [["rename", false, 1], ["mkdir", true, 0], ["rm", false, 0], ["unlink", false, 0], ["copyFile", true, 1], ["link", true, 1], ["writeFile", true, 0]]) {
	const does = fs.promises[name];
	fs.promises[name] = async (...args) => {
		const what = due(`promises.${name}`, args[which], takesRoom);
		if (what === "kill") die();
		if (what) throw fail(code(), name, args[0]);
		return does.apply(fs.promises, args);
	};
}
syncBuiltinESMExports();
