// A laptop travels while exxperts runs. The time zone of this computer is changed under a running process, in a copy of
// /etc that only this smoke sees, so it needs Linux and the right to make one.
// - an invitation by mail names the zone the computer is in now, on the card and in the mail;
// - the apps' own programs reckon in it too;
// - the server's own clock stays, as tasks without a zone of their own go by it.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const INSIDE = process.env.EXXPERTS_TEST_TRAVELS;
const zoneOf = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const goTo = (etc: string, zone: string) => {
	fs.rmSync(path.join(etc, "localtime"), { force: true });
	fs.symlinkSync(`/usr/share/zoneinfo/${zone}`, path.join(etc, "localtime"));
	fs.writeFileSync(path.join(etc, "timezone"), `${zone}\n`);
};

if (INSIDE) {
	assert.equal(zoneOf(), "Europe/Berlin");
	const { readyMailFiles } = await import("../src/everyday-apps/mail-files.js");
	const invite = async () => {
		const args: Record<string, unknown> = { title: "Lunch", starts: "2027-01-10T15:00", ends: "2027-01-10T16:00", guests: ["tom@example.org"], message: "Come!" };
		assert.equal(await readyMailFiles("room", "invite_by_mail", args), null);
		return args.zone;
	};
	assert.equal(await invite(), "Europe/Berlin");
	goTo("/etc", "America/New_York");
	assert.equal(await invite(), "America/New_York", "the invitation's zone");
	assert.equal(zoneOf(), "Europe/Berlin", "the server's own clock");
	const { localZone } = await import("../src/everyday-apps/calendar-time.mjs" as string);
	assert.equal(localZone().name, "America/New_York", "the programs' zone");
	process.env.TZ = "Asia/Tokyo";
	assert.equal(localZone().name, "Asia/Tokyo", "a zone somebody set stays");
	assert.equal(await invite(), "Asia/Tokyo");
	console.log("travelled");
	process.exit(0);
}

const etc = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-etc-"));
try {
	const alone = (command: string) => {
		const { TZ: _zone, ...env } = process.env;
		return spawnSync("unshare", ["-rm", "sh", "-c", `mount --make-rprivate / && mount --bind "$1" /etc && ${command}`, "sh", etc, process.execPath, fileURLToPath(import.meta.url)], { env: { ...env, HOME: etc, EXXPERTS_DATA_DIR: path.join(etc, "data"), EXXPERTS_TEST_TRAVELS: "yes" }, encoding: "utf8" });
	};
	goTo(etc, "Europe/Berlin");
	if (process.platform !== "linux" || !fs.existsSync("/usr/share/zoneinfo/Europe/Berlin") || alone("true").status !== 0) {
		console.log("- skipped: no computer whose time zone can be changed for this smoke alone");
	} else {
		const went = alone('exec "$2" --import tsx "$3"');
		assert.equal(went.status, 0, went.stderr || went.stdout);
		assert.match(went.stdout, /travelled/);
		console.log("✓ after a flight an invitation and the calendars go by the new place's time, and the tasks' clock stays");
		console.log("everyday time zone smoke passed");
	}
} finally {
	fs.rmSync(etc, { recursive: true, force: true });
}
