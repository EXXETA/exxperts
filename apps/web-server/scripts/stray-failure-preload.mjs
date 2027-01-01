// Plants a failure nobody catches in a server when the smoke asks for one (stray-failure-smoke.ts): SIGUSR2 can't be sent
// on Windows, so it watches for a file.
import fs from "node:fs";

const file = process.env.STRAY_FAILURE_FILE;
setInterval(() => {
	let kind;
	try { kind = fs.readFileSync(file, "utf8"); fs.rmSync(file); } catch { return; }
	if (kind === "reject") void Promise.reject(new Error("planted rejection"));
	if (kind === "reject with nothing") void Promise.reject();
	if (kind === "throw") throw new Error("planted error");
}, 50).unref();
