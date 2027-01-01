#!/usr/bin/env node
// Writes apps/web-server/src/room-linux/pins.json: the parts the rooms' Linux
// computer is made from (docs/linux-computer.md), each with its size and its
// SHA-256. Run by hand on a Linux computer with apt when the parts should move
// to newer ones:
//
//   node scripts/linux-computer-pins.mjs <work folder> <snapshot, as 20261215T000000Z>
//
// Every part comes from the people who make it: the kernel from the Cloud
// Hypervisor project, which builds Linux for computers like this one, the
// system from Ubuntu, and on a Mac vfkit, which starts it, from its own
// project. Nothing of ours has to be hosted. Ubuntu's snapshot service keeps
// each package for good, so a pin never points at a file that was replaced.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const [work, snapshot] = process.argv.slice(2);
if (!work || !/^\d{8}T\d{6}Z$/.test(snapshot ?? "")) {
	console.error("usage: node scripts/linux-computer-pins.mjs <work folder> <snapshot, as 20261215T000000Z>");
	process.exit(1);
}

const KERNEL = "ch-release-v7.2.8-20261209";
const SYSTEM = "26.04.1";
const SERIES = "resolute";
const VFKIT = "v0.6.1";
// What a room can use from its first command. The rest it installs itself.
const PACKAGES = ["python3", "python3-pip", "python3-venv", "python3-openpyxl", "ca-certificates", "curl", "file", "zip", "unzip"];
/** Node's name for a processor, Ubuntu's, the kernel's file for it, and the number Mach-O files carry. */
const COMPUTERS = [
	{ arch: "arm64", ubuntu: "arm64", kernel: "Image-arm64", mach: 0x0100000c },
	{ arch: "x64", ubuntu: "amd64", kernel: "bzImage-x86_64", mach: 0x01000007 },
];

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const run = (program, args) => execFileSync(program, args, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
// curl, since it follows this computer's own proxy settings.
const curl = (url, ...more) => execFileSync("curl", ["-fsSL", ...more, url], { maxBuffer: 1024 * 1024 * 1024 });

/** A download kept in the work folder, so a second run doesn't fetch it again. */
function kept(name, url) {
	const file = path.join(work, name);
	if (!fs.existsSync(file)) fs.writeFileSync(file, curl(url));
	return fs.readFileSync(file);
}

/** A part that is a whole file. */
function wholePart(name, kind, url) {
	const bytes = kept(path.basename(url), url);
	return { name, kind, urls: [url], bytes: bytes.length, sha256: sha256(bytes) };
}

const kernelUrl = (file) => `https://github.com/cloud-hypervisor/linux/releases/download/${KERNEL}/${file}`;
const systemUrl = (ubuntu) => `https://cdimage.ubuntu.com/ubuntu-base/releases/${SERIES}/release/ubuntu-base-${SYSTEM}-base-${ubuntu}.tar.gz`;

/** Ubuntu's own answer to what these packages need on top of the system above. */
function packageParts(ubuntu) {
	const place = path.join(work, `apt-${ubuntu}-${snapshot}`);
	for (const folder of ["lists/partial", "cache/archives/partial"]) fs.mkdirSync(path.join(place, folder), { recursive: true });
	fs.writeFileSync(path.join(place, "status"), run("tar", ["-xzOf", path.join(work, path.basename(systemUrl(ubuntu))), "var/lib/dpkg/status"]));
	const from = `https://snapshot.ubuntu.com/ubuntu/${snapshot}`;
	fs.writeFileSync(path.join(place, "sources"), ["", "-updates", "-security"].map((pocket) => `deb [arch=${ubuntu} signed-by=/usr/share/keyrings/ubuntu-archive-keyring.gpg] ${from} ${SERIES}${pocket} main universe\n`).join(""));
	const settings = { "APT::Architecture": ubuntu, "APT::Architectures": ubuntu, "Dir::State::status": path.join(place, "status"), "Dir::State::lists": path.join(place, "lists"), "Dir::Cache": path.join(place, "cache"), "Dir::Etc::sourcelist": path.join(place, "sources"), "Dir::Etc::sourceparts": "/dev/null", "Debug::NoLocking": "1" };
	const options = Object.entries(settings).flatMap(([name, value]) => ["-o", `${name}=${value}`]);
	run("apt-get", [...options, "update", "-q"]);
	const wanted = run("apt-get", [...options, "install", "--no-install-recommends", "-y", "--print-uris", ...PACKAGES]);
	return [...wanted.matchAll(/^'([^']+)' (\S+)_(\S+)_\S+\.deb (\d+) /gm)].map(([, url, name, version, bytes]) => {
		const pool = decodeURIComponent(url).slice(from.length + 1);
		const shown = run("apt-cache", [...options, "show", `${name}=${decodeURIComponent(version)}`]);
		const record = shown.split("\n\n").find((each) => each.includes(`\nFilename: ${pool}\n`));
		const sum = /^SHA256: ([0-9a-f]{64})$/m.exec(record ?? "")?.[1];
		if (!sum) throw new Error(`no checksum for ${name}`);
		// The archive's own servers are quicker, and drop a package once a newer one is out; the snapshot keeps it.
		const mirror = ubuntu === "arm64" ? "https://ports.ubuntu.com/ubuntu-ports" : "https://archive.ubuntu.com/ubuntu";
		return { name: path.basename(pool), kind: "package", urls: [`${mirror}/${pool}`, `${from}/${pool}`], bytes: Number(bytes), sha256: sum };
	});
}

/** vfkit's file holds a program for each kind of Mac, each signed by itself: only this Mac's is taken. */
function starterPart(mach) {
	const url = `https://github.com/crc-org/vfkit/releases/download/${VFKIT}/vfkit`;
	const file = kept("vfkit", url);
	for (let index = 0; index < file.readUInt32BE(4); index += 1) {
		const at = 8 + index * 20;
		if (file.readUInt32BE(at) !== mach) continue;
		const [from, bytes] = [file.readUInt32BE(at + 8), file.readUInt32BE(at + 12)];
		return { name: "vfkit", kind: "starter", urls: [url], from, bytes, sha256: sha256(file.subarray(from, from + bytes)) };
	}
	throw new Error("vfkit has no program for this Mac");
}

fs.mkdirSync(work, { recursive: true });
const parts = Object.fromEntries(COMPUTERS.map(({ arch, ubuntu, kernel, mach }) => [arch, [starterPart(mach), wholePart("kernel", "kernel", kernelUrl(kernel)), wholePart("system.tar.gz", "system", systemUrl(ubuntu)), ...packageParts(ubuntu)]]));
const target = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "apps", "web-server", "src", "room-linux", "pins.json");
fs.writeFileSync(target, `${JSON.stringify({ snapshot, kernel: KERNEL, system: SYSTEM, vfkit: VFKIT, parts }, null, "\t")}\n`);
for (const [arch, list] of Object.entries(parts)) console.log(`${arch}: ${list.length} parts, ${(list.reduce((sum, part) => sum + part.bytes, 0) / 1e6).toFixed(1)} MB`);
