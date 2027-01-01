// The server's clock, moved by as many milliseconds as FUZZ_CLOCK_FILE says, for fuzz-clock.ts: what a computer does that
// lost its time, asked the network for it, or was set by hand. Timers go on as they do then; only the date jumps.
import fs from "node:fs";

const file = process.env.FUZZ_CLOCK_FILE, Real = Date;
let moved = 0;
const read = () => { try { moved = Number(fs.readFileSync(file, "utf8")) || 0; } catch { /* not set yet */ } };
read();
setInterval(read, 20).unref();
const now = () => Real.now() + moved;
globalThis.Date = new Proxy(Real, {
	construct: (target, args, as) => Reflect.construct(target, args.length ? args : [now()], as),
	apply: () => new Real(now()).toString(),
	get: (target, name, on) => (name === "now" ? now : Reflect.get(target, name, on)),
});
