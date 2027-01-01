/**
 * Ends what a long job's commands left running outside their groups on a Mac. Linux's box takes everything in it along
 * as it ends. A Mac's program can still be started in a session of its own (posix_spawn), which no rule of the box
 * stops: it is found by the private temp it was given, a name no other program has.
 */
import { execFile } from "node:child_process";

import { roomBoxComputer } from "./box-available.js";

/** The programs in `ps -axEww -o pid=,command=` that were given this temp. */
export const straysIn = (listed: string, temp: string): number[] => listed.split("\n").flatMap((line) => {
	const pid = Number(/^\s*(\d+)\s/.exec(line)?.[1]);
	return pid > 1 && `${line} `.includes(` TMPDIR=${temp} `) ? [pid] : [];
});

export async function endStrays(temp: string): Promise<void> {
	if (roomBoxComputer() !== "mac") return;
	// Twice: one that was starting another as it was listed has left that one behind.
	for (let look = 0; look < 2; look += 1) {
		const listed = await new Promise<string>((resolve) => execFile("/bin/ps", ["-axEww", "-o", "pid=,command="], { timeout: 5_000, maxBuffer: 64 * 1024 * 1024, env: {} }, (_error, stdout) => resolve(String(stdout ?? ""))));
		for (const pid of straysIn(listed, temp)) {
			if (pid === process.pid) continue;
			try {
				process.kill(pid, "SIGKILL");
			} catch {
				// Gone meanwhile.
			}
		}
	}
}
