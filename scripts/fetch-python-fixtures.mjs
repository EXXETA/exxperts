#!/usr/bin/env node
// The gates' copy of the app's Python pieces, so no smoke reaches the internet:
// uv's release archive, the Python archive uv installs and the starter set's
// files, for one target, each fetched once per pin into a cache folder outside
// the checkout and checked against apps/web-server/src/room-python/pin.json
// (uv's own sha256, and Python's as uv's built-in table gives it) and the
// target's lock beside it (starter-<target>.json). uv itself is unpacked beside its
// archive, for the smokes to run as the app's bundled uv. The smokes import
// `pythonFixtures` and `serveFixtures` from here: a gate computer without the
// copy fails those rows with this command named.
//
// Run from the repo root, with the internet, once per pin:
//   node scripts/fetch-python-fixtures.mjs [--target mac-arm64|win-x64|linux-x64]
// The target is this computer's by default.
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pythonFolder = path.join(repoRoot, "apps", "web-server", "src", "room-python");
const PIN = JSON.parse(fs.readFileSync(path.join(pythonFolder, "pin.json"), "utf8"));
/** A target's starter set lock: each package's locked files, with their sha256. */
const lockOf = (target) => JSON.parse(fs.readFileSync(path.join(pythonFolder, `starter-${target}.json`), "utf8"));
/** Each file a target's lock names: its name, where it is published, its sha256 and its package's name as an index lists it (PEP 503). */
const lockedWheels = (target) =>
	lockOf(target).packages.flatMap((pkg) =>
		pkg.wheels.map((wheel) => ({ file: decodeURIComponent(new URL(wheel.url).pathname.split("/").pop()), url: wheel.url, sha256: wheel.hashes.sha256, project: pkg.name.toLowerCase().replace(/[-_.]+/g, "-") })),
	);

export const FETCH_COMMAND = "node scripts/fetch-python-fixtures.mjs";

/** This computer's target, or null where the app's Python isn't offered. */
export function hostTarget() {
	if (process.platform === "darwin" && process.arch === "arm64") return "mac-arm64";
	if (process.platform === "win32" && process.arch === "x64") return "win-x64";
	if (process.platform === "linux" && process.arch === "x64") return "linux-x64";
	return null;
}

/**
 * The cache folder, in the account's own home: a smoke runs under a temp HOME,
 * and the copy must outlive it.
 */
function cacheRoot() {
	return path.join(os.userInfo().homedir, ".cache", "exxperts-python-fixtures");
}

const sha256 = (file) => createHash("sha256").update(fs.readFileSync(file)).digest("hex");

/** Where each piece of one target's copy lies. */
function places(target) {
	const uv = PIN.uv.targets[target];
	const python = PIN.python.targets[target];
	const uvFolder = path.join(cacheRoot(), `uv-${PIN.uv.version}-${target}`);
	return {
		uvArchive: path.join(uvFolder, uv.asset),
		uvTools: path.join(uvFolder, "tools"),
		uvBinary: path.join(uvFolder, "tools", uv.binary),
		mirror: path.join(cacheRoot(), "python-mirror"),
		pythonArchive: path.join(cacheRoot(), "python-mirror", PIN.python.build, python.archive),
		wheels: path.join(cacheRoot(), "starter-wheels"),
	};
}

/**
 * The copy for this computer, checked again: uv's archive and Python's against
 * the pin, and the starter set's files against the lock. Throws naming the fix
 * when one is missing or doesn't match.
 */
export function pythonFixtures(target = hostTarget()) {
	if (!target) throw new Error("the app's Python is offered on a Mac with Apple silicon and on 64-bit Windows and Linux (x64) only");
	const at = places(target);
	const problems = [];
	if (!fs.existsSync(at.uvArchive) || sha256(at.uvArchive) !== PIN.uv.targets[target].sha256) problems.push("uv's archive");
	if (!fs.existsSync(at.uvBinary)) problems.push("uv");
	if (!fs.existsSync(at.pythonArchive) || sha256(at.pythonArchive) !== PIN.python.targets[target].sha256) problems.push("Python's archive");
	const wheels = lockedWheels(target);
	const unchecked = wheels.filter((wheel) => !fs.existsSync(path.join(at.wheels, wheel.file)) || sha256(path.join(at.wheels, wheel.file)) !== wheel.sha256);
	if (unchecked.length > 0) problems.push(`${unchecked.length} of the starter set's ${wheels.length} files`);
	if (problems.length > 0) throw new Error(`the gates' copy of the app's Python is missing or doesn't match (${problems.join(", ")}): run \`${FETCH_COMMAND}\` once, with the internet`);
	return { target, uvTools: at.uvTools, uvBinary: at.uvBinary, mirror: at.mirror, pythonArchive: at.pythonArchive, wheels: at.wheels, pin: PIN };
}

/**
 * A stand-in on 127.0.0.1 for Python's download site, serving the copy as
 * uv's mirror reads it (`<build>/<archive>`), and for Python's package site,
 * serving the starter set's locked files as a package index at `/simple/`
 * (`indexUrl`). `hold` keeps every answer back until it resolves, and
 * `holdWheels` the set's files alone. `wrong: "python"` serves a whole archive
 * that isn't the pinned one (its tar with two more empty blocks), so uv unpacks
 * it and its checksum refuses it; `wrong: "wheel"` serves each of the set's
 * files with a byte more, so the lock refuses it. The set's files answer byte
 * ranges, as the package site's file host does, so uv reads a file's metadata
 * without downloading it whole. Counts each archive request and each request
 * for the set, and names each file of the set as it is downloaded whole.
 */
export async function serveFixtures({ hold = Promise.resolve(), holdWheels = Promise.resolve(), wrong = null, target = hostTarget() } = {}) {
	const { mirror, wheels: wheelFolder } = pythonFixtures(target);
	const wheels = lockedWheels(target);
	let requests = 0;
	let setRequests = 0;
	const fetched = [];
	const server = http.createServer(async (request, response) => {
		const name = decodeURIComponent(new URL(request.url ?? "/", "http://stand-in").pathname).replace(/^\/+/, "");
		const [first, second] = name.split("/");
		if (first === "simple" || first === "wheels") setRequests += 1;
		if (first === "simple" && second) {
			const links = wheels.filter((wheel) => wheel.project === second).map((wheel) => `<a href="/wheels/${encodeURIComponent(wheel.file)}#sha256=${wheel.sha256}">${wheel.file}</a>`);
			if (links.length === 0) response.writeHead(404).end();
			else response.writeHead(200, { "content-type": "text/html" }).end(`<!DOCTYPE html><html><body>${links.join("")}</body></html>`);
			return;
		}
		const wheel = first === "wheels" ? wheels.find((each) => each.file === second) : undefined;
		const file = wheel ? path.join(wheelFolder, wheel.file) : path.join(mirror, ...name.split("/"));
		if ((!wheel && !file.startsWith(mirror + path.sep)) || !fs.existsSync(file)) {
			response.writeHead(404).end();
			return;
		}
		const range = wheel ? /^bytes=(\d*)-(\d*)$/.exec(request.headers.range ?? "") : null;
		if (request.method === "GET" && !range) {
			if (wheel) fetched.push(wheel.file);
			else requests += 1;
		}
		await hold;
		if (wheel) await holdWheels;
		const bytes = fs.readFileSync(file);
		const body = wheel ? (wrong === "wheel" ? Buffer.concat([bytes, Buffer.alloc(1)]) : bytes) : wrong === "python" ? zlib.gzipSync(Buffer.concat([zlib.gunzipSync(bytes), Buffer.alloc(1024)])) : bytes;
		const head = { "content-type": "application/octet-stream", ...(wheel ? { "accept-ranges": "bytes" } : {}) };
		if (range && (range[1] || range[2])) {
			const start = range[1] ? Number(range[1]) : Math.max(0, body.length - Number(range[2]));
			const end = range[1] && range[2] ? Math.min(Number(range[2]), body.length - 1) : body.length - 1;
			const part = body.subarray(start, end + 1);
			response.writeHead(206, { ...head, "content-range": `bytes ${start}-${end}/${body.length}`, "content-length": String(part.length) }).end(request.method === "HEAD" ? undefined : part);
			return;
		}
		response.writeHead(200, { ...head, "content-length": String(body.length) }).end(request.method === "HEAD" ? undefined : body);
	});
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	const { port } = server.address();
	const url = `http://127.0.0.1:${port}`;
	return { url, indexUrl: `${url}/simple`, requests: () => requests, setRequests: () => setRequests, wheelFetches: () => [...fetched], close: () => new Promise((resolve) => server.close(() => resolve())) };
}

/** Downloads to a temp name beside `file`, checks it, then renames it into place. */
async function fetchChecked(url, file, expected) {
	if (fs.existsSync(file) && sha256(file) === expected) return false;
	fs.mkdirSync(path.dirname(file), { recursive: true });
	const response = await fetch(url, { redirect: "follow" });
	if (!response.ok) throw new Error(`${url}: ${response.status}`);
	const bytes = Buffer.from(await response.arrayBuffer());
	const got = createHash("sha256").update(bytes).digest("hex");
	if (got !== expected) throw new Error(`${url}: sha256 ${got}, the pin says ${expected}`);
	const aside = `${file}.${randomBytes(6).toString("hex")}.part`;
	fs.writeFileSync(aside, bytes);
	fs.renameSync(aside, file);
	return true;
}

async function main() {
	const args = process.argv.slice(2);
	const at = args.indexOf("--target");
	const target = at === -1 ? hostTarget() : args[at + 1];
	// A computer that gets no app's Python skips the smokes that read these, so it needs none.
	if (at === -1 && !target) {
		console.log(`[python-fixtures] skipped: no pinned Python for ${process.platform}-${process.arch}`);
		return;
	}
	if (!target || !PIN.uv.targets[target]) {
		console.error(`[python-fixtures] usage: ${FETCH_COMMAND} [--target ${Object.keys(PIN.uv.targets).join("|")}]`);
		process.exit(2);
	}
	const where = places(target);
	const uv = PIN.uv.targets[target];
	const python = PIN.python.targets[target];
	await fetchChecked(`${PIN.uv.release}/${uv.asset}`, where.uvArchive, uv.sha256);
	// Unpacked afresh from the checked archive each run, so a changed binary never stays.
	fs.rmSync(where.uvTools, { recursive: true, force: true });
	fs.mkdirSync(where.uvTools, { recursive: true });
	const unpacked = spawnSync("tar", ["-xf", where.uvArchive, "-C", where.uvTools], { stdio: "inherit" });
	if (unpacked.status !== 0) throw new Error(`tar could not unpack ${where.uvArchive}`);
	// The archives hold the binary in a folder named for the target, or at the top.
	const inner = fs.readdirSync(where.uvTools, { withFileTypes: true }).find((entry) => entry.isDirectory());
	if (inner && !fs.existsSync(where.uvBinary)) {
		for (const name of fs.readdirSync(path.join(where.uvTools, inner.name))) fs.renameSync(path.join(where.uvTools, inner.name, name), path.join(where.uvTools, name));
		fs.rmdirSync(path.join(where.uvTools, inner.name));
	}
	if (!fs.existsSync(where.uvBinary)) throw new Error(`${uv.asset} holds no ${uv.binary}`);
	// From GitHub where the first can't be reached, as uv does.
	const pythonFrom = (site) => fetchChecked(`${site}/${PIN.python.build}/${encodeURIComponent(python.archive)}`, where.pythonArchive, python.sha256);
	await pythonFrom(PIN.python.release).catch(() => pythonFrom("https://github.com/astral-sh/python-build-standalone/releases/download"));
	const wheels = lockedWheels(target);
	for (const wheel of wheels) await fetchChecked(wheel.url, path.join(where.wheels, wheel.file), wheel.sha256);
	pythonFixtures(target);
	console.log(`[python-fixtures] ${target}: uv ${PIN.uv.version}, Python ${PIN.python.version} and the starter set's ${wheels.length} files checked in ${cacheRoot()}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	main().catch((error) => {
		console.error(`[python-fixtures] ${error.message}`);
		process.exit(1);
	});
}
