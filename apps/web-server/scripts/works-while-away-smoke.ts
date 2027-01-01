// Work that goes on while nobody is at the computer, without a server:
//
// - each system is kept awake by its own tool, which ends with exxperts, also when exxperts is killed; on battery it lets
//   go unless the person wants it there too, and a system without a way says so and is not asked at every look;
// - a clock that jumps is a sleep, one that ran on is none; what needs an AI waits a moment for the network, never for long;
// - a run whose lease ran out in a sleep and that still works here is not taken for a dead one;
// - a day skipped for good while nothing could run is named.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const home = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-away-")), "home");
fs.mkdirSync(path.join(home, ".exxperts", "app"), { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: home, USERPROFILE: home });
const row = (text: string) => console.log(`✓ ${text}`);
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (what: string, is: () => boolean) => { for (let n = 0; n < 200; n += 1) { if (is()) return; await pause(50); } assert.fail(what); };

const { holdersFor, linuxOnBattery, macOnBattery, windowsScript } = await import("../src/keep-awake.js");
const asleep = await import("../src/asleep.js");
const { afterSleep } = await import("../src/go-on-after-sleep.js");
const { skippedWhileAway } = await import("../src/scheduled-skipped.js");

// ── The tools ──
const holders = (platform: NodeJS.Platform, onBattery: boolean, env: NodeJS.ProcessEnv = {}) => holdersFor(platform, { pid: 42, onBattery, env });
assert.deepEqual(holders("darwin", false), [{ command: "/usr/bin/caffeinate", args: ["-s", "-w", "42"] }], "a Mac on battery is left alone: -s counts on mains power only");
assert.deepEqual(holders("darwin", true)[0]!.args, ["-i", "-s", "-w", "42"]);
assert.deepEqual(holders("linux", false).map(({ command }) => command), ["systemd-inhibit"]);
assert.deepEqual(holders("linux", false, { XDG_CURRENT_DESKTOP: "ubuntu:GNOME" }).map(({ command }) => command), ["systemd-inhibit", "gnome-session-inhibit"]);
for (const { args } of holders("linux", false, { XDG_CURRENT_DESKTOP: "GNOME" })) assert.equal(args.at(-1), "cat", "it ends with the pipe exxperts holds");
assert.ok(!holders("linux", false)[0]!.args.some((arg) => arg.includes("sleep")), "the person's own Sleep is never refused");
assert.match(windowsScript(42, false), /-or \$false\)/);
assert.match(windowsScript(42, true), /-or \$true\)/);
assert.match(windowsScript(42, false), /while \(Get-Process -Id 42 /, "it ends when exxperts has");
assert.equal(holders("freebsd", true).length, 0);
const supplies = path.join(home, "power");
const supply = (name: string, values: Record<string, string>) => { fs.mkdirSync(path.join(supplies, name), { recursive: true }); for (const [what, value] of Object.entries(values)) fs.writeFileSync(path.join(supplies, name, what), `${value}\n`); };
assert.equal(linuxOnBattery(supplies), false, "a computer that names no supply has a plug");
supply("hidpp_battery_0", { type: "Battery", scope: "Device", status: "Discharging" });
assert.equal(linuxOnBattery(supplies), false, "a mouse's battery is not the computer's");
supply("BAT0", { type: "Battery", status: "Discharging" });
supply("AC", { type: "Mains", online: "0" });
assert.equal(linuxOnBattery(supplies), true);
supply("AC", { online: "1" });
assert.equal(linuxOnBattery(supplies), false);
assert.equal(macOnBattery("Now drawing from 'Battery Power'\n -InternalBattery-0 81%"), true);
assert.equal(macOnBattery("Now drawing from 'AC Power'\n"), false);
row("each system's own tool holds sleep off, and the battery is told from the plug");

// ── Held, let go, and never left behind ──
if (process.platform === "linux") {
	const bin = path.join(home, "bin"), log = path.join(home, "inhibit.log"), child = path.join(home, "child.mts");
	fs.mkdirSync(bin);
	fs.writeFileSync(path.join(bin, "systemd-inhibit"), `#!/bin/sh\necho "held $*" >> ${log}\ncat > /dev/null\necho ended >> ${log}\n`, { mode: 0o755 }); // portability-ok: inside the Linux part
	fs.writeFileSync(child, `
import { keepAwakeNow, startKeepAwake, writeKeepAwakeSettings } from ${JSON.stringify(path.resolve(import.meta.dirname, "../src/keep-awake.ts"))};
startKeepAwake(() => true);
setInterval(() => console.log(keepAwakeNow()), 100);
process.on("message", (change) => writeKeepAwakeSettings(change));
`);
	const run = (env: Record<string, string>) => {
		const mine = spawn(process.execPath, ["--import", "tsx/esm", child], { cwd: path.resolve(import.meta.dirname, "../../.."), env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, XDG_CURRENT_DESKTOP: "", EXXPERTS_TEST_POWER_SUPPLY: supplies, ...env }, stdio: ["ignore", "pipe", "inherit", "ipc"] });
		let says = "";
		mine.stdout!.setEncoding("utf8").on("data", (text: string) => { says = text.trim().split("\n").at(-1)!; });
		return { mine, says: () => says };
	};
	const lines = () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n") : []);
	const first = run({});
	await until("it says that it is awake", () => first.says() === "awake");
	assert.match(lines()[0]!, /^held --what=idle --mode=block --who=exxperts /);
	first.mine.kill("SIGKILL");
	await until("what was held ends with a killed exxperts", () => lines().at(-1) === "ended");
	supply("AC", { online: "0" });
	const second = run({});
	await until("on battery it says that it may sleep", () => second.says() === "battery");
	assert.equal(lines().length, 2, "and holds nothing");
	second.mine.send({ onBattery: true });
	await until("the person's wish holds it on battery too", () => second.says() === "awake");
	second.mine.send({ whileWorking: false });
	await until("switched off it rests", () => second.says() === "resting");
	await until("and lets go", () => lines().at(-1) === "ended");
	second.mine.kill();
	fs.rmSync(path.join(home, ".exxperts", "app", "keep-awake.json"));
	fs.rmSync(path.join(bin, "systemd-inhibit"));
	supply("AC", { online: "1" });
	const third = run({ PATH: bin });
	await until("without a tool it says that it can't", () => third.says() === "cannot");
	third.mine.kill();
	row("it is held while a room works, let go on battery, and ends with exxperts however that ends");
}

// ── Asleep ──
let now = Date.now(), network = true;
asleep.asleepForSmoke({ clock: () => now, networkUp: () => network });
const HOUR = 3_600_000, DAY = 24 * HOUR;
let noticing = asleep.startNoticingSleep();
now += 60_000;
assert.equal(asleep.timesAway().length, 0, "a minute's quiet is no sleep");
const laidDown = now, answer = afterSleep();
/** The connection to the AI is gone: whether the answer goes on by itself. */
const goesOn = () => answer.cut("fetch failed", {}, "anthropic");
assert.equal(goesOn(), false, "no sleep, no going on");
now += 8 * HOUR;
network = false;
assert.equal(asleep.stillWaking(), true, "just awake");
assert.deepEqual(asleep.timesAway(), [{ from: laidDown, to: now, why: "slept" }]);
assert.equal(goesOn(), true);
now += 20_000;
assert.equal(asleep.stillWaking(), true, "no network yet");
network = true;
assert.equal(asleep.stillWaking(), false);
network = false;
now += 45_000;
assert.equal(asleep.stillWaking(), false, "a network that stays away is said by what needs it, not waited for");
const goOn = () => answer.goOn({ canContinueAfterFailure: () => true, continueAfterFailure: async () => {} } as never, () => false);
now -= 2 * HOUR;
assert.equal(goesOn(), true, "also with the clock set back since");
assert.equal((await goOn())?.why, "slept");
assert.equal(goesOn(), false, "once for each sleep, whatever the clock says: a connection that stays away is said");
assert.equal(afterSleep().cut("fetch failed", {}, "anthropic"), false, "and never for one that began after it");
now += 2 * HOUR;
noticing.stop();
now += 3 * HOUR;
noticing = asleep.startNoticingSleep();
assert.deepEqual(asleep.timesAway().map(({ why, from, to }) => [why, to - from]), [["slept", 8 * HOUR], ["closed", 3 * HOUR]], "closed is known from the file");
now += 60_000;
asleep.timesAway();
noticing.stop();
now += 1_000;
noticing = asleep.startNoticingSleep();
assert.equal(asleep.timesAway().length, 2, "closed and opened again is no time away");
now += 2 * HOUR;
network = true;
assert.equal(asleep.stillWaking(), true);
now -= 2 * HOUR - 60_000;
assert.equal(asleep.stillWaking(), false, "a clock set back after waking holds no task up");
noticing.stop();
row("a sleep and a close are told apart and measured, and the network gets a moment");

// ── A day that was skipped ──
const at = Date.UTC(2031, 2, 5, 7, 45);
const job = (type: "cron" | "interval" | "once", schedule: string, more = {}) => ({ id: "sched_1", roomId: "r", name: "News", prompt: "p", enabled: true, type, schedule, timeZone: "UTC", createdAt: new Date(at - 40 * DAY).toISOString(), updatedAt: new Date(at - 40 * DAY).toISOString(), ...more }) as never;
const run = (dueAt: number, startedAt = at + 6_000) => ({ source: { dueAt: new Date(dueAt).toISOString() }, startedAt: new Date(startedAt).toISOString(), createdAt: new Date(startedAt).toISOString() });
// 5 March 2031 is a Wednesday.
const weekend = [{ from: at - 3 * DAY, to: at, why: "closed" as const }];
assert.deepEqual(skippedWhileAway(job("cron", "0 30 8 * * 1"), undefined, weekend), { dueAt: "2031-03-03T08:30:00.000Z", why: "closed" });
assert.deepEqual(skippedWhileAway(job("cron", "0 30 8 * * 1"), undefined, [...weekend, { from: weekend.at(-1)!.to + HOUR, to: weekend.at(-1)!.to + 2 * HOUR, why: "closed" }]), { dueAt: "2031-03-03T08:30:00.000Z", why: "closed" }, "a restart since doesn't make it good");
assert.equal(skippedWhileAway(job("cron", "0 30 8 * * 1"), run(at + HOUR), weekend), undefined, "run by hand since, it is made good");
assert.equal(skippedWhileAway(job("cron", "0 30 8 * * 2"), undefined, weekend), undefined, "yesterday's still runs");
assert.equal(skippedWhileAway(job("cron", "0 30 8 * * 5"), undefined, weekend), undefined, "Friday was before it");
assert.equal(skippedWhileAway(job("cron", "0 30 8 * * 1", { enabled: false }), undefined, weekend), undefined);
row("a day that is skipped is named");

// ── A lease that ran out in a sleep ──
const runs = await import("../src/background-runs.js");
const schedule = { scheduleId: "sched_1", schedulerJobId: "sched_1" };
const made = runs.createBackgroundRun({ kind: "scheduled-prompt", scope: { kind: "persistent-room", roomId: "room" }, source: { trigger: "schedule-due", ...schedule }, status: "queued" } as never);
const token = runs.generateBackgroundRunLeaseToken();
runs.claimBackgroundRunLease({ runId: made.runId, workerId: "w", token, leaseMs: 1_000, now: new Date(Date.now() - 60_000) });
assert.equal(runs.recoverExpiredBackgroundRunLeases({ kind: "scheduled-prompt", stillRuns: (id) => id === made.runId }).length, 0);
assert.equal(runs.readBackgroundRun(made.runId).status, "running", "it goes on");
assert.equal(runs.recoverExpiredBackgroundRunLeases({ kind: "scheduled-prompt" }).length, 1, "one nobody works on is taken up again");
row("a run that still works after a sleep is not begun a second time");
console.log("works while away smoke passed");
process.exit(0);
