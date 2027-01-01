// Smoke test for the curated `fetch_url` room tool. Covers registration, the
// SSRF guard (internal/private/reserved hosts and non-http schemes must be
// refused), the optional host allowlist, and the disable kill-switch. Network
// egress is deliberately NOT exercised so the test is deterministic offline.
// A redirect to another host is followed only with the web reader's mark on
// the call's input; a field the model could write does nothing.
const { default: factory, FOLLOWS_OTHER_HOSTS } = await import("../../../pi-package/extensions/fetch_url/index.js");

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

function register(): any {
	let tool: any;
	factory({ registerTool: (t: any) => { tool = t; } } as any);
	assert(tool && tool.name === "fetch_url", "fetch_url tool should register");
	return tool;
}

function toolText(result: any): string {
	return (result?.content ?? []).filter((p: any) => p?.type === "text").map((p: any) => String(p.text ?? "")).join("\n");
}

async function expectRefused(tool: any, url: string): Promise<void> {
	const result = await tool.execute("smoke", { url });
	assert(result?.isError === true, `expected refusal for ${url}, got: ${toolText(result)}`);
}

const REFUSED_URLS = [
	"http://127.0.0.1/",
	"http://localhost:8080/admin",
	"http://169.254.169.254/latest/meta-data/", // cloud metadata endpoint
	"http://10.0.0.5/",
	"http://192.168.1.1/",
	"http://172.16.0.1/",
	"https://[::1]/",
	"http://[fd00::1]/",
	"http://[::ffff:169.254.169.254]/", // IPv4-mapped metadata endpoint, dotted spelling
	"http://[::ffff:a9fe:a9fe]/", // same address in the hex spelling URL normalisation produces
	"http://[::ffff:7f00:1]/", // IPv4-mapped loopback, hex spelling
	"http://[::169.254.169.254]/", // IPv4-compatible spelling
	"http://[0:0:0:0:0:0:0:1]/", // uncompressed loopback spelling
	"http://[fe80::1]/", // link-local
	"ftp://example.com/file",
	"file:///etc/passwd",
	"http://foo.internal/",
	"http://bar.local/",
	"not-a-url",
];

const tool = register();

for (const url of REFUSED_URLS) {
	await expectRefused(tool, url);
}

// Host allowlist: when set, hosts outside the suffix list are refused even if public.
process.env.EXXETA_FETCH_URL_ALLOWLIST = "example.com";
const allowScoped = register();
const blockedByAllowlist = await allowScoped.execute("smoke", { url: "https://not-listed.org/" });
assert(blockedByAllowlist?.isError === true, "host outside allowlist should be refused");
assert(/allowlist/i.test(toolText(blockedByAllowlist)), "refusal should mention the allowlist");
delete process.env.EXXETA_FETCH_URL_ALLOWLIST;

// Kill-switch: disabling the tool refuses everything before any network work.
process.env.EXXETA_FETCH_URL_DISABLED = "1";
const disabled = register();
const disabledResult = await disabled.execute("smoke", { url: "https://example.com/" });
assert(disabledResult?.isError === true, "disabled fetch_url should refuse");
assert(/disabled/i.test(toolText(disabledResult)), "refusal should mention disabled state");
delete process.env.EXXETA_FETCH_URL_DISABLED;

// A page or an API that answers 4xx or 5xx is a failure the room and the model both see, not a page read.
// A body that trickles in forever is ended by the turn's stop, and without one by the request timeout.
{
	const http = await import("node:http");
	const server = http.createServer((req, res) => {
		if (req.url === "/trickle") {
			res.writeHead(200, { "content-type": "text/plain" });
			const timer = setInterval(() => res.write("x"), 500);
			res.on("close", () => clearInterval(timer));
			return;
		}
		if (req.url === "/elsewhere") { res.writeHead(302, { location: `http://localhost:${port}/notes.txt` }); res.end(); return; }
		if (req.url === "/missing.json") { res.writeHead(404, { "content-type": "application/json" }); res.end(JSON.stringify({ error: "not found; use /v2/notes" })); return; }
		if (req.url === "/long-404") { res.writeHead(404, { "content-type": "text/plain" }); res.end("gone ".repeat(4_000)); return; }
		if (req.url === "/robots") { res.writeHead(403, { "content-type": "text/html" }); res.end("<html><head><title>Just a moment...</title></head><body><p>Verify you are human by completing the action below.</p></body></html>"); return; }
		if (req.url === "/about-robots") { res.writeHead(200, { "content-type": "text/html" }); res.end(`<html><head><title>How checks for robots work</title></head><body><article><h1>Are you a robot?</h1>${"<p>Many sites ask this before they show a page, and a person answers with one press while a program can't.</p>".repeat(20)}</article></body></html>`); return; }
		if (req.url === "/broken") { res.writeHead(500, { "content-type": "text/html" }); res.end("<html><head><title>Server Error</title></head><body><h1>Server Error</h1><p>Something broke on our side, please try again later.</p></body></html>"); return; }
		res.writeHead(200, { "content-type": "text/plain" }); res.end("The export takes five minutes.");
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const port = (server.address() as { port: number }).port;
	process.env.EXXETA_FETCH_URL_ALLOW_PRIVATE = "1";
	process.env.EXXETA_FETCH_URL_BROWSER = "off";
	try {
		const local = register();
		const missing = await local.execute("smoke", { url: `http://127.0.0.1:${port}/missing.json` });
		assert(missing?.isError === true && toolText(missing).startsWith("Couldn't read page: the site answered 404 Not Found.\n"), `a 404 is a failure, got ${missing?.isError} ${toolText(missing)}`);
		assert(toolText(missing).includes('{"error":"not found; use /v2/notes"}'), `the model keeps what the site said beside the failure, got ${toolText(missing)}`);
		const broken = await local.execute("smoke", { url: `http://127.0.0.1:${port}/broken` });
		assert(broken?.isError === true && toolText(broken).startsWith("Couldn't read page: the site answered 500 Internal Server Error.\n") && toolText(broken).includes("Something broke on our side"), `a 500 is a failure, with the page's words for the model, got ${broken?.isError} ${toolText(broken)}`);
		const robots = await local.execute("smoke", { url: `http://127.0.0.1:${port}/robots` });
		assert(robots?.isError === true && robots.details?.robotCheck === true && toolText(robots).startsWith("Couldn't read page: the site checks for robots") && toolText(robots).includes("Verify you are human"), `a check for robots is said as one, got ${toolText(robots)}`);
		const about = await local.execute("smoke", { url: `http://127.0.0.1:${port}/about-robots` });
		assert(about?.isError !== true && about.details?.robotCheck === undefined, "a page about such checks is a page");
		const long = await local.execute("smoke", { url: `http://127.0.0.1:${port}/long-404` });
		assert(long?.isError === true && toolText(long).length < 2_300, `what the site said is kept short, got ${toolText(long).length} characters`);
		const { stepPlainLine } = await import("../../web-ui/src/step-lines.js");
		// The card's label already says it could not read the page; its line says what the site answered.
		assert(stepPlainLine(toolText(missing)) === "The site has no page at this address.", `the card shows only the plain line, got ${stepPlainLine(toolText(missing))}`);
		const fine = await local.execute("smoke", { url: `http://127.0.0.1:${port}/notes.txt` });
		assert(fine?.isError !== true && toolText(fine).includes("five minutes"), `a page that answers is read, got ${toolText(fine)}`);
		const elsewhere = `http://127.0.0.1:${port}/elsewhere`;
		const unmarked = await local.execute("smoke", { url: elsewhere });
		assert(unmarked?.isError === true && toolText(unmarked).includes(`http://localhost:${port}/notes.txt`) && toolText(unmarked).includes("was not opened"), `without the mark another host is handed back, got ${toolText(unmarked)}`);
		const written = await local.execute("smoke", { url: elsewhere, followsOtherHosts: true, "exxperts.fetch_url.followsOtherHosts": true });
		assert(written?.isError === true && toolText(written).includes("was not opened"), `a field the model writes does not follow, got ${toolText(written)}`);
		const marked = await local.execute("smoke", { url: elsewhere, [FOLLOWS_OTHER_HOSTS]: true });
		assert(marked?.isError !== true && toolText(marked).includes("five minutes") && toolText(marked).includes(`Source: [http://localhost:${port}/notes.txt]`), `with the mark another host is followed, got ${toolText(marked)}`);
		const endsWithin = (result: Promise<any>, ms: number) => {
			let timer: ReturnType<typeof setTimeout> | undefined;
			return Promise.race([result, new Promise((resolve) => { timer = setTimeout(() => resolve("still reading"), ms); })]).finally(() => clearTimeout(timer));
		};
		const stop = new AbortController();
		setTimeout(() => stop.abort(), 500);
		const stopped = await endsWithin(local.execute("smoke", { url: `http://127.0.0.1:${port}/trickle` }, stop.signal), 5_000);
		assert(stopped !== "still reading" && (stopped as any)?.isError === true, `the turn's stop ends a trickling read, got ${stopped === "still reading" ? stopped : toolText(stopped)}`);
		// The tool's own timeout is 15 s; here its timer runs after 1.5 s.
		const realSetTimeout = globalThis.setTimeout;
		globalThis.setTimeout = ((run: () => void, ms?: number, ...rest: unknown[]) => realSetTimeout(run, ms === 15_000 ? 1_500 : ms, ...rest)) as typeof setTimeout;
		const startedAt = Date.now();
		const timedOut = await endsWithin(local.execute("smoke", { url: `http://127.0.0.1:${port}/trickle` }), 10_000).finally(() => { globalThis.setTimeout = realSetTimeout; });
		assert(timedOut !== "still reading" && (timedOut as any)?.isError === true && Date.now() - startedAt >= 1_400, `the request timeout ends a trickling read, got ${timedOut === "still reading" ? timedOut : toolText(timedOut)} after ${Date.now() - startedAt} ms`);
	} finally {
		delete process.env.EXXETA_FETCH_URL_ALLOW_PRIVATE;
		delete process.env.EXXETA_FETCH_URL_BROWSER;
		server.closeAllConnections();
		server.close();
	}
}

console.log("fetch_url tool smoke passed");

export {};
