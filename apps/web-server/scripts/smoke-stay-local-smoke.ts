// No smoke reaches a real service (smoke-stay-local-preload.mjs says why and
// how). This smoke fails when a smoke, or a Node process it starts, could:
// by an address, by a name, over TLS, with fetch or through a proxy. This
// computer still answers, by its address and by name. The app never names it.
import { spawnSync } from "node:child_process";
import dns from "node:dns";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import net, { type AddressInfo } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { authedFetch } from "./smoke-server-process.js";
// @ts-expect-error -- a plain JavaScript preload, without type declarations
import { stayLocalEnv } from "./smoke-stay-local-preload.mjs";
// @ts-expect-error -- the release bundler has no type declarations
import { BUNDLE_ASSETS } from "../../../scripts/bundle-server.mjs";

const PRELOAD = "smoke-stay-local-preload";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

/** The code a try ends with, or "answered". */
const ends = (start: (done: (error?: unknown) => void) => void): Promise<string> => new Promise((resolve) => start((error) => {
	const cause = (error as { cause?: unknown } | undefined)?.cause ?? error;
	resolve(cause ? String((cause as NodeJS.ErrnoException).code ?? cause) : "answered");
}));
const fetching = (url: string) => ends((done) => void fetch(url).then(() => done(), done));
// A public address, as a name's answer would give it, with no question asked of a name server.
const publicName = ((_host: string, options: dns.LookupOptions, done: (...found: unknown[]) => void) => options.all ? done(null, [{ address: "93.184.215.14", family: 4 }]) : done(null, "93.184.215.14", 4)) as unknown as net.LookupFunction;

const server = http.createServer((_request, response) => response.end("here"));
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const { port } = server.address() as AddressInfo;
try {
	const tries: Array<[string, Promise<string>]> = [
		["fetch, by address", fetching("http://93.184.215.14/")],
		["fetch, by an IPv6 address", fetching("http://[2606:4700:4700::1111]/")],
		["a socket", ends((done) => net.connect(80, "93.184.215.14").on("connect", () => done()).on("error", done))],
		["a socket, by name", ends((done) => net.connect({ port: 80, host: "somewhere.example", lookup: publicName }).on("connect", () => done()).on("error", done))],
		["https, by name", ends((done) => https.get({ host: "somewhere.example", lookup: publicName }, () => done()).on("error", done))],
		["an address written as IPv6", ends((done) => net.connect(80, "::ffff:93.184.215.14").on("connect", () => done()).on("error", done))],
	];
	for (const [what, tried] of tries) assert(await tried === "ENETUNREACH", `${what}: a public address isn't reached, got ${await tried}`);
	console.log("ok: no public address is reached, by address, by name or over TLS");

	assert(await (await authedFetch(`http://127.0.0.1:${port}/`)).text() === "here" && await (await fetch(`http://localhost:${port}/`)).text() === "here", "this computer answers, by address and by name");
	console.log("ok: this computer still answers");

	const child = spawnSync(process.execPath, ["-e", "fetch('http://93.184.215.14/').then(() => console.log('answered'), (error) => console.log(error.cause?.code))"], { encoding: "utf8" });
	assert(child.stdout.trim() === "ENETUNREACH", `a process a smoke starts stays local too, got ${JSON.stringify(child.stdout + child.stderr)}`);
	const env = stayLocalEnv({ HTTPS_PROXY: "http://127.0.0.1:1", http_proxy: "http://127.0.0.1:1", ALL_PROXY: "x", npm_config_https_proxy: "x", EXXPERTS_SMOKE_MAY_REACH: "somewhere.example", PATH: "kept" }) as Record<string, string>;
	assert(JSON.stringify(Object.keys(env)) === JSON.stringify(["PATH", "NODE_OPTIONS"]) && stayLocalEnv(env).NODE_OPTIONS === env.NODE_OPTIONS, `no proxy carries a request out, and the file is named once, got ${JSON.stringify(env)}`);
	console.log("ok: neither a process it starts nor a proxy gets out");

	// The memory eval's own AI, and nothing beside it. Nothing answers at the broadcast address, so nobody is asked here.
	const nobody = ((_host: string, options: dns.LookupOptions, done: (...found: unknown[]) => void) => options.all ? done(null, [{ address: "255.255.255.255", family: 4 }]) : done(null, "255.255.255.255", 4)) as unknown as net.LookupFunction;
	const refused = (host: string) => new Promise<boolean>((resolve) => { const socket = net.connect({ port: 443, host, lookup: nobody }); const end = (by: boolean) => { socket.destroy(); resolve(by); }; socket.on("error", (error) => end(error.message.includes(PRELOAD))).on("connect", () => end(false)).setTimeout(3_000, () => end(false)); });
	process.env.EXXPERTS_SMOKE_MAY_REACH = "ai.example,auth.ai.example";
	try {
		assert(!(await refused("ai.example")) && !(await refused("AI.example")), "an address the run names is asked");
		for (const host of ["other.example", "ai.example.other.example", "sub.ai.example", "example", "93.184.215.14"]) assert(host.startsWith("93") ? await fetching(`http://${host}/`) === "ENETUNREACH" : await refused(host), `${host} is still refused`);
	} finally { delete process.env.EXXPERTS_SMOKE_MAY_REACH; }
	assert(await refused("ai.example"), "and again once it is named no more");
	console.log("ok: a run reaches the addresses it names, and no other");

	const shipped = [...(BUNDLE_ASSETS as unknown[]).map((asset) => JSON.stringify(asset)), ...fs.readdirSync(path.join(root, "apps/web-server/src"), { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith(".ts")).map((name) => fs.readFileSync(path.join(root, "apps/web-server/src", name), "utf8"))];
	assert(!shipped.some((text) => text.includes(PRELOAD)), "the app never names it");
	console.log("smoke-stay-local smoke: ok");
} finally {
	server.close();
}
