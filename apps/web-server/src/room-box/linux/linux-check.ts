import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

/**
 * Whether this Linux computer can hold a room's commands: bubblewrap, the small
 * program most Linux systems use to close programs in, is installed, and it can
 * really start one here. Nothing of the server is imported, so the stored
 * settings can ask it (box-available.ts).
 */

/** Why it can't: `missing`, bubblewrap isn't installed; `blocked`, it is there and the system won't let it start; `off`, a setting; `unsupported`, no build of the seccomp helper, or no bash, for this computer. */
export type LinuxBoxMiss = "missing" | "blocked" | "off" | "unsupported";
export type LinuxBox = { state: "on"; bwrap: string; seccomp: string } | { state: "off"; why: LinuxBoxMiss; detail: string };

// Where systems install it: never a lookup on PATH, where a folder a room can write may sit.
const BWRAP_PLACES = ["/usr/bin/bwrap", "/bin/bwrap", "/usr/local/bin/bwrap", "/run/wrappers/bin/bwrap", "/run/current-system/sw/bin/bwrap"];
/** The system's own folders in every box, read and never written. */
export const SYSTEM_FOLDERS = ["/usr", "/bin", "/sbin", "/lib", "/lib32", "/lib64", "/libx32", "/opt", "/nix/store", "/gnu/store", "/etc"];
const CHECK_LIMIT_MS = 10_000;

/** The sandbox library's helper, which starts a command with no way to open a Unix socket: the one kind of connection its own network doesn't close. */
function seccompHelper(): string | null {
	const folder = process.arch === "x64" || process.arch === "arm64" ? process.arch : null;
	if (!folder) return null;
	try {
		const entry = createRequire(import.meta.url).resolve("@anthropic-ai/sandbox-runtime");
		const helper = path.join(path.dirname(entry), "..", "vendor", "seccomp", folder, "apply-seccomp");
		fs.accessSync(helper, fs.constants.X_OK);
		return fs.realpathSync(helper);
	} catch {
		return null;
	}
}

/**
 * For the shell that starts a box: it goes on under the app's own AppArmor
 * profile, which the .deb brings and which may start one. Ubuntu since 25.04
 * has a rule of its own for bubblewrap that takes the rights the seccomp helper
 * needs. Said again by name, ours holds instead; anywhere else this does nothing.
 */
export const KEEP_OWN_PROFILE = 'echo "exec exxperts" 2>/dev/null >/proc/self/attr/apparmor/exec;';

/** What every box starts with: spaces of its own for users, programs, network, messages and the computer's name, no rights kept, and an end with the program that started it. */
export function boxStartArgs(): string[] {
	const root = process.getuid?.() === 0;
	return [
		"--unshare-user", "--unshare-pid", "--unshare-net", "--unshare-ipc", "--unshare-uts", "--unshare-cgroup-try",
		// A server that runs as root gives its rooms' commands no root of their own.
		...(root ? ["--uid", "1000", "--gid", "1000"] : []),
		"--cap-drop", "ALL", "--new-session", "--die-with-parent", "--hostname", "room",
	];
}

/** The system's programs, read and never written. A place that is a link on this computer is the same link in the box. */
export function systemArgs(): string[] {
	const args = ["--tmpfs", "/"];
	for (const place of SYSTEM_FOLDERS) {
		const kind = fs.lstatSync(place, { throwIfNoEntry: false });
		if (!kind) continue;
		if (kind.isSymbolicLink()) args.push("--symlink", fs.readlinkSync(place), place);
		else args.push("--ro-bind", place, place);
	}
	return [...args, "--proc", "/proc", "--dev", "/dev"];
}

function check(): LinuxBox {
	const off = (why: LinuxBoxMiss, detail: string): LinuxBox => ({ state: "off", why, detail });
	if (process.env.EXXPERTS_LINUX_BOX === "off") return off("off", "EXXPERTS_LINUX_BOX is off");
	if (process.env.EXXPERTS_LINUX_BOX === "missing") return off("missing", "EXXPERTS_LINUX_BOX says there is none");
	const seccomp = seccompHelper();
	if (!seccomp) return off("unsupported", `no seccomp helper for ${process.arch}`);
	if (!fs.existsSync("/bin/bash")) return off("unsupported", "no /bin/bash");
	const bwrap = BWRAP_PLACES.find((place) => fs.existsSync(place));
	if (!bwrap) return off("missing", "bubblewrap is not installed");
	// A real start, with all a command's box has: Ubuntu, for one, installs bubblewrap and may refuse it.
	const ran = spawnSync("/bin/bash", ["-c", `${KEEP_OWN_PROFILE} exec "$@"`, "bash", bwrap, ...boxStartArgs(), ...systemArgs(), "--ro-bind", seccomp, "/run/exxperts/seccomp", "--", "/run/exxperts/seccomp", "/bin/bash", "-c", "exit 7"], { encoding: "utf8", timeout: CHECK_LIMIT_MS, env: { PATH: "/usr/bin:/bin" }, stdio: ["ignore", "ignore", "pipe"] });
	if (ran.status !== 7) return off("blocked", `bubblewrap did not start: ${(ran.stderr || ran.error?.message || `exit code ${ran.status}`).trim().slice(0, 500)}`);
	return { state: "on", bwrap, seccomp };
}

let known: LinuxBox | null = null;

/** This computer's answer, asked once per server. */
export function linuxBox(): LinuxBox {
	known ??= check();
	return known;
}

/** The program that installs others on this system, for the line that says how to get bubblewrap. */
export const linuxInstaller = (): "apt" | "dnf" | null => (["apt", "dnf"] as const).find((name) => fs.existsSync(`/usr/bin/${name}`)) ?? null;
