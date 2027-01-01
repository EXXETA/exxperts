import { type ChildProcessWithoutNullStreams } from "node:child_process";
import { SMOKE_AUTH_HEADERS, SMOKE_SERVER_AUTH_ENV, stopSmokeServer, freePort, symlinkOrSkip, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { pathInFolder, servedFile } from "../src/static-route-path.js";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
// @ts-expect-error -- a build script, without type declarations
import { packWebUi } from "../../../scripts/pack-web-ui.mjs";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-static-security-headers-"));
const tempHome = path.join(tempRoot, "home");
const tempAgentsRoot = path.join(tempHome, ".exxperts", "app", "personalized-agents");
const tempAgentRuntimeRoot = path.join(tempHome, ".exxperts", "agent");
fs.mkdirSync(tempAgentsRoot, { recursive: true, mode: 0o700 });

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const webServerDir = path.resolve(scriptDir, "..");
const repoRoot = path.resolve(webServerDir, "..", "..");
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;

// Every static answer carries the baseline headers, a 404 included: a
// browser still renders it.
function assertSecurityHeaders(headers: Headers, label: string): void {
	const csp = headers.get("content-security-policy") ?? "";
	assert(csp.length > 0, `${label}: content-security-policy header must be present`);
	for (const directive of [
		"default-src 'self'",
		"script-src 'self'",
		"object-src 'none'",
		"frame-ancestors 'none'",
		"base-uri 'self'",
	]) {
		assert(csp.includes(directive), `${label}: CSP must include "${directive}", got: ${csp}`);
	}
	assert(/connect-src [^;]*ws:\/\/127\.0\.0\.1:\*/.test(csp), `${label}: CSP connect-src must allow loopback websockets, got: ${csp}`);
	assert(!/script-src[^;]*'unsafe-eval'/.test(csp), `${label}: CSP must not allow unsafe-eval, got: ${csp}`);
	assert(headers.get("x-content-type-options") === "nosniff", `${label}: x-content-type-options must be nosniff`);
	assert(headers.get("referrer-policy") === "no-referrer", `${label}: referrer-policy must be no-referrer`);
}

// The page's built folder: its root holds ask.html and index.html,
// files no route but `/` names, so they are what a path leaving its route's
// folder would reach. Read, never written.
const page = path.join(repoRoot, "apps", "web-ui", "dist");
assert(fs.existsSync(path.join(page, "ask.html")) && fs.existsSync(path.join(page, "index.html")), "the page is not built: run the root npm run build first");
const rootFiles = ["ask.html", "index.html"].map((name) => fs.readFileSync(path.join(page, name)));

type RawAnswer = { status: number; headers: Headers; body: Buffer };

// fetch cleans a path before sending it, as a browser does; a script need
// not, so the rows send the path exactly as written.
function rawGet(target: string, asked: Record<string, string> = {}): Promise<RawAnswer> {
	return new Promise((resolve, reject) => {
		const request = http.request({ host: "127.0.0.1", port, path: target, method: "GET", headers: { ...SMOKE_AUTH_HEADERS, ...asked } }, (response) => {
			const chunks: Buffer[] = [];
			response.on("data", (chunk: Buffer) => chunks.push(chunk));
			response.on("end", () => {
				const headers = new Headers();
				for (const [name, value] of Object.entries(response.headers)) if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(", ") : value);
				resolve({ status: response.statusCode ?? 0, headers, body: Buffer.concat(chunks) });
			});
		});
		request.on("error", reject);
		request.end();
	});
}

async function assertRefused(target: string): Promise<void> {
	const answer = await rawGet(target);
	assert(answer.status === 404, `GET ${target}: answers ${answer.status}, not 404`);
	assert(!rootFiles.some((bytes) => answer.body.includes(bytes)), `GET ${target}: the 404 holds a file's bytes`);
	assertSecurityHeaders(answer.headers, `GET ${target}`);
}

async function assertServed(target: string, file: string, type: string): Promise<void> {
	const answer = await rawGet(target);
	assert(answer.status === 200, `GET ${target}: answers ${answer.status}, not 200`);
	assert(answer.body.equals(fs.readFileSync(file)), `GET ${target}: other bytes than ${path.relative(page, file)}`);
	assert(answer.headers.get("content-type") === type, `GET ${target}: content type ${answer.headers.get("content-type")}, not ${type}`);
	assertSecurityHeaders(answer.headers, `GET ${target}`);
}

const firstFile = (folder: string, ending: string): string => {
	const name = fs.readdirSync(path.join(page, folder)).filter((entry) => entry.endsWith(ending)).sort()[0];
	assert(name, `the built page has no ${ending} file under ${folder}/`);
	return name;
};

// Windows path rules, on any computer: a backslash is a separator there,
// encoded or not, and a drive letter is a way out.
{
	const folder = "C:\\exxperts\\apps\\web-ui\\dist\\assets";
	assert(pathInFolder(folder, "app.js", path.win32) === `${folder}\\app.js`, "win32: a file in the folder is named");
	assert(pathInFolder(folder, "chunks/app.js", path.win32) === `${folder}\\chunks\\app.js`, "win32: a file in a folder below is named");
	assert(pathInFolder("/exxperts/apps/web-ui/dist/assets", "chunks/../app.js", path.posix) === null, "posix: a .. segment that stays inside the folder still names no file");
	for (const rest of ["..\\ask.html", "%5c..%5cask.html", "..%5Cask.html", "chunks\\app.js", "D:/secret.txt", "%2e%2e/ask.html"]) {
		assert(pathInFolder(folder, rest, path.win32) === null, `win32: ${rest} must name no file`);
	}
	for (const rest of ["%E0%A4%A", "app.js%00.png", ""]) assert(pathInFolder(folder, rest, path.posix) === null, `posix: ${JSON.stringify(rest)} must name no file`);
	console.log("windows rules: a backslash, encoded or not, a drive letter, dot segments, a bad encoding and a NUL name no file; files in the folder are named");
}

// A link out of the route's folder, on any computer: a directory link is
// made as a junction, which Windows allows without Developer Mode.
{
	const linkPage = path.join(tempRoot, "page");
	const assets = path.join(linkPage, "assets");
	fs.mkdirSync(path.join(assets, "chunks"), { recursive: true });
	fs.writeFileSync(path.join(linkPage, "ask.html"), "outside the assets folder");
	fs.writeFileSync(path.join(assets, "app.js"), "inside");
	fs.writeFileSync(path.join(assets, "chunks", "part.js"), "inside, a folder below");
	fs.symlinkSync(linkPage, path.join(assets, "out"), "junction");
	fs.symlinkSync(path.join(assets, "chunks"), path.join(assets, "below"), "junction");
	assert(servedFile(assets, "out/ask.html") === null, "a folder link out of assets serves no file");
	assert(servedFile(assets, "app.js") === fs.realpathSync(path.join(assets, "app.js")), "a file in assets is served");
	assert(servedFile(assets, "below/part.js") === fs.realpathSync(path.join(assets, "chunks", "part.js")), "a folder link that stays inside assets is served");
	assert(servedFile(assets, "missing.js") === null && servedFile(assets, "chunks") === null, "a missing file and a folder serve nothing");
	if (symlinkOrSkip(path.join(linkPage, "ask.html"), path.join(assets, "out.js"), "static-security-headers smoke", "the file link row", "file")) {
		assert(servedFile(assets, "out.js") === null, "a file link out of assets serves no file");
	}
	console.log("links: a link out of the route's folder serves nothing; a link that stays inside it is served");
}

let server: ChildProcessWithoutNullStreams | undefined;
const serverOutput: string[] = [];
try {
	server = startSmokeServer({
		env: {
			...process.env,
			HOME: tempHome, USERPROFILE: tempHome,
			PORT: String(port),
			...SMOKE_SERVER_AUTH_ENV,
			EXXETA_HOME: repoRoot,
			EXXPERTS_CODING_AGENT_DIR: tempAgentRuntimeRoot,
			EXXETA_PERSISTENT_AGENTS_ROOT: tempAgentsRoot,
		},
	});
	server.stdout.on("data", (chunk) => serverOutput.push(String(chunk)));
	server.stderr.on("data", (chunk) => serverOutput.push(String(chunk)));
	await waitForServer(server, baseUrl, 15000);

	// A path that leaves its route's folder: one folder up to the page's
	// root, two folders up and back into the page, and encoded dot segments.
	const leaving = ["assets", "brand", "fonts", "pdf-tools"].flatMap((folder) => [
		`/${folder}/../ask.html`,
		`/${folder}/../index.html`,
		`/${folder}/../../dist/ask.html`,
		`/${folder}/%2e%2e/ask.html`,
		`/${folder}/%2E%2E%2Fask.html`,
	]);
	for (const target of leaving) await assertRefused(target);
	console.log(`leaving: ${leaving.length} raw requests with dot segments through /assets/, /brand/, /fonts/ and /pdf-tools/ answer 404 with no file`);

	// A file missing under a route answers 404, never the page in its place.
	const missing = ["/assets/does-not-exist.js", "/brand/does-not-exist.png", "/fonts/does-not-exist.ttf", "/assets/", "/pdf-tools/", "/pdf-tools/cmaps/", "/pdf-tools/cmaps/does-not-exist.bcmap", "/pdf-tools/package.json", "/pdf-tools/legacy/build/pdf.mjs", "/pdf-tools/cmaps/%2e%2e%2fpackage.json", "/pdf-tools/cmaps/..%5cpackage.json"];
	for (const target of missing) await assertRefused(target);
	console.log(`missing: ${missing.length} requests for a missing file answer 404 with no file`);

	// The page still loads: each route's own files, with their bytes and type.
	await assertServed("/", path.join(page, "index.html"), "text/html; charset=utf-8");
	// No page may be framed, the app's own neither.
	for (const target of ["/", "/?beside", "/?small", "/ask.html", "/assets/missing.js", "/api/health"]) {
		const policy = (await rawGet(target)).headers.get("content-security-policy");
		assert(!policy?.includes("frame-ancestors 'self'"), `GET ${target}: no address may be framed, got ${policy}`);
	}
	const script = firstFile("assets", ".js");
	await assertServed(`/assets/${script}`, path.join(page, "assets", script), "text/javascript; charset=utf-8");
	await assertServed(`/assets/${script}?v=1`, path.join(page, "assets", script), "text/javascript; charset=utf-8");
	const icon = firstFile("brand", ".png");
	await assertServed(`/brand/${icon}`, path.join(page, "brand", icon), "image/png");
	const font = firstFile("fonts", ".ttf");
	await assertServed(`/fonts/${font}`, path.join(page, "fonts", font), "font/ttf");
	const pdfjs = path.join(repoRoot, "node_modules", "pdfjs-dist");
	await assertServed("/pdf-tools/cmaps/UniGB-UCS2-H.bcmap", path.join(pdfjs, "cmaps", "UniGB-UCS2-H.bcmap"), "application/octet-stream");
	await assertServed("/pdf-tools/wasm/openjpeg_nowasm_fallback.js", path.join(pdfjs, "wasm", "openjpeg_nowasm_fallback.js"), "text/javascript; charset=utf-8");
	await assertServed("/manifest.webmanifest", path.join(page, "manifest.webmanifest"), "application/manifest+json; charset=utf-8");
	console.log("served: /, /assets/, /brand/, /fonts/, /pdf-tools/ and /manifest.webmanifest answer their files");

	// API responses are out of scope for the static policy — but they must not
	// have silently inherited a document CSP that could mask a future regression
	// in how the static headers are applied.
	const api = await fetch(`${baseUrl}/healthz`);
	assert(api.headers.get("content-security-policy") == null, "GET /healthz: API responses must not carry the static CSP");

	// For a slow line: the page's own files and long answers travel small, and a page of another site learns nothing from
	// the size of an answer it makes the browser ask for.
	{
		const script = fs.readdirSync(path.join(page, "assets")).filter((name) => /-[\w-]{8,}\.js$/.test(name)).sort((a, b) => fs.statSync(path.join(page, "assets", b)).size - fs.statSync(path.join(page, "assets", a)).size)[0]!;
		const whole = fs.readFileSync(path.join(page, "assets", script)), at = `/assets/${script}`;
		for (const [accepts, coding, read] of [["gzip, deflate, br", "br", zlib.brotliDecompressSync], ["gzip", "gzip", zlib.gunzipSync]] as const) {
			const small = await rawGet(at, { "accept-encoding": accepts });
			assert(small.headers.get("content-encoding") === coding && small.body.length < whole.length / 2 && read(small.body).equals(whole), `${at} travels small as ${coding}, with the same bytes in it`);
			assertSecurityHeaders(small.headers, `GET ${at} as ${coding}`);
		}
		const refused = await rawGet(at, { "accept-encoding": "br;q=0" });
		assert(refused.headers.get("content-encoding") === null && refused.body.equals(whole), "a browser that takes no coding gets the file as it is");
		// Rooms with nothing in them are a long list already.
		for (let n = 0; n < 6; n += 1) assert((await fetch(`${baseUrl}/api/persistent-agents`, { method: "POST", headers: { ...SMOKE_AUTH_HEADERS, "content-type": "application/json" }, body: JSON.stringify({ displayName: `Room ${n}`, userName: "Robin", preferredUserAddress: "Robin" }) })).ok, "a room is made");
		const long = "/api/persistent-agents";
		const plain = await rawGet(long), small = await rawGet(long, { "accept-encoding": "gzip", "sec-fetch-site": "same-origin" });
		assert(plain.body.length >= 1_400 && small.headers.get("content-encoding") === "gzip" && zlib.gunzipSync(small.body).length === plain.body.length, "a long answer travels small to the page itself");
		for (const site of ["cross-site", "same-site"]) assert((await rawGet(long, { "accept-encoding": "gzip", "sec-fetch-site": site })).headers.get("content-encoding") === null, `an answer ${site} is never compressed`);
		assert(plain.headers.get("content-encoding") === null, "nor one asked for without a coding");
		console.log(`compression: scripts travel as br or gzip, a long answer (${plain.body.length} bytes) as gzip to the page itself alone`);
	}

	// An installed app stores its hashed files packed (scripts/pack-web-ui.mjs): under the same addresses, with the same
	// bytes and headers, for a browser that takes them packed and for one that doesn't.
	{
		await stopSmokeServer(server);
		const root = path.join(tempRoot, "installed"), assets = path.join(root, "apps", "web-ui", "dist", "assets");
		fs.cpSync(path.join(repoRoot, "bin"), path.join(root, "bin"), { recursive: true });
		for (const name of ["package.json", "CHANGELOG.md"]) fs.copyFileSync(path.join(repoRoot, name), path.join(root, name));
		fs.mkdirSync(assets, { recursive: true });
		fs.copyFileSync(path.join(page, "index.html"), path.join(assets, "..", "index.html"));
		const taken = [[".js", "text/javascript; charset=utf-8"], [".css", "text/css; charset=utf-8"], [".wasm", "application/octet-stream"]].map(([ending, type]) => ({ name: firstFile("assets", ending!), type }));
		for (const { name } of taken) fs.copyFileSync(path.join(page, "assets", name), path.join(assets, name));
		await packWebUi(assets);
		assert(!fs.existsSync(path.join(assets, taken[0]!.name)), "the packed file stands in the plain one's place");
		server = startSmokeServer({ env: { ...process.env, HOME: tempHome, USERPROFILE: tempHome, PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: root, EXXPERTS_CODING_AGENT_DIR: tempAgentRuntimeRoot, EXXETA_PERSISTENT_AGENTS_ROOT: tempAgentsRoot } });
		server.stdout.on("data", (chunk) => serverOutput.push(String(chunk)));
		server.stderr.on("data", (chunk) => serverOutput.push(String(chunk)));
		await waitForServer(server, baseUrl, 15000);
		for (const { name, type } of taken) {
			const at = `/assets/${name}`, whole = fs.readFileSync(path.join(page, "assets", name));
			await assertServed(at, path.join(page, "assets", name), type!);
			for (const [accepts, coding, read] of [["gzip, deflate, br", "br", zlib.brotliDecompressSync], ["gzip", "gzip", zlib.gunzipSync]] as const) {
				const small = await rawGet(at, { "accept-encoding": accepts });
				assert(small.headers.get("content-encoding") === coding && read(small.body).equals(whole) && small.headers.get("vary") === "accept-encoding" && small.headers.get("cache-control")?.includes("immutable"), `${at}, packed, travels as ${coding} with the same bytes in it`);
				assertSecurityHeaders(small.headers, `GET ${at}, packed, as ${coding}`);
			}
		}
		for (const target of ["/assets/does-not-exist.js", "/assets/../index.html", "/assets/"]) await assertRefused(target);
		console.log(`packed: ${taken.length} files of an installed app answer as in a checkout`);
	}
	console.log("static security headers smoke passed");
} catch (error) {
	console.error(serverOutput.join(""));
	throw error;
} finally {
	await stopSmokeServer(server);
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
