// What a room meets behind links: whole, damaged and costly files, pages of endless depth, wrong names for what comes,
// answers that stop halfway, never come, never end or lead in circles. A server on this computer plays the site.
//
//   npx tsx scripts/fuzz/fuzz-links.ts [seed] [seconds]
//
// What counts as a find: reading that throws in place of an answer, takes longer than a minute, answers in the program's
// words, or keeps everything else waiting for more than a second.
import http from "node:http";
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";
import { ODD_TEXTS, seeded } from "./fuzz-random.js";
import { damage, wholeFiles } from "./fuzz-uploads.js";

process.env.EXXETA_FETCH_URL_ALLOW_PRIVATE = "1";
process.env.EXXETA_FETCH_URL_BROWSER = "off";
const [seed = "1", seconds = "40"] = process.argv.slice(2);
const random = seeded(`${seed}/links`), wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const PAGES: Record<string, string> = {
	"deep": "<div>".repeat(40_000), "deep and closed": `${"<b>".repeat(8_000)}x${"</b>".repeat(8_000)}`, "a table in a table": "<table><tr><td>".repeat(3_000), "a long table": `<table>${"<tr><td>1</td><td>2</td></tr>".repeat(20_000)}</table>`, "a list in a list": "<ul><li>a".repeat(3_000),
	"open tags": "<a ".repeat(60_000), "open quotes": "<a href=\"".repeat(40_000), "comments": "<!--".repeat(60_000), "entities": "&amp;".repeat(100_000), "odd entities": "&#x110000;&#0;&nope;&".repeat(8_000), "one word": "x".repeat(900_000), "blanks": " ".repeat(900_000), "links": "<a href=\"/a\">a</a> ".repeat(20_000), "forms": "<form><input name=a><select><option>1</select></form>".repeat(6_000), "scripts": "<script>".repeat(30_000), "styles": "<style>a{}</style>".repeat(20_000), "a frame of itself": "<iframe src=\"\"></iframe>".repeat(5_000), "json": `<script type="application/ld+json">${"{\"a\":".repeat(20_000)}</script>`, "headings": "<h1>a</h1>".repeat(20_000), "code": `<pre>${"`".repeat(50_000)}</pre>`, "nothing": "", "a moved page": "<meta http-equiv=\"refresh\" content=\"0;url=/again\">",
};
const files = await wholeFiles();
const TYPES = ["application/pdf", "text/html", "text/html; charset=utf-16", "text/html; charset=nope", "application/octet-stream", "text/plain", "application/json", "application/xml", "image/png", "", "x".repeat(3_000), "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "application/zip"];
const next: { how: string; bytes: Buffer; type: string; name: string } = { how: "whole", bytes: Buffer.alloc(0), type: "", name: "" };
const site = http.createServer((req, res) => {
	const { how, bytes, type } = next;
	const head: Record<string, string> = type ? { "content-type": type } : {};
	if (random.chance(0.1)) head["content-disposition"] = `attachment; filename="${encodeURIComponent(random.pick(ODD_TEXTS))}"`;
	switch (how) {
		case "circles": return void res.writeHead(302, { location: random.pick(["/again", req.url!, "//", "http://[::1", "file:///etc/passwd", "/%zz"]) }).end();
		case "stops halfway": res.writeHead(200, { ...head, "content-length": String(bytes.length + 500) }); res.write(bytes); return void setTimeout(() => res.destroy(), 20);
		case "never comes": return void setTimeout(() => res.destroy(), 90_000).unref();
		case "never ends": { res.writeHead(200, head); const more = setInterval(() => { if (!res.write(bytes.length ? bytes.subarray(0, 65_536) : "x")) { /* it takes no more */ } }, 5); return void res.on("close", () => clearInterval(more)); }
		case "packed": return void res.writeHead(200, { ...head, "content-encoding": "gzip" }).end(gzipSync(bytes));
		case "packed very small": return void res.writeHead(200, { ...head, "content-encoding": "gzip" }).end(BOMB);
		case "packed wrongly": return void res.writeHead(200, { ...head, "content-encoding": random.pick(["gzip", "br", "nope"]) }).end(bytes);
		case "an error": return void res.writeHead(random.pick([204, 304, 401, 403, 404, 429, 500, 503]), head).end(bytes);
		default: return void res.writeHead(200, head).end(bytes);
	}
});
const BOMB = gzipSync(Buffer.alloc(300_000_000));
await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
const { default: factory } = await import("../../../../pi-package/extensions/fetch_url/index.js");
let tool: any;
factory({ registerTool: (given: any) => { tool = given; } } as any);

class Finds extends Map<string, string> {
	/** Told at once: a page that never lets go would take the rest with it. */
	override set(key: string, words: string): this { if (!this.has(key)) console.log("FIND", words.slice(0, 1_200)); return super.set(key, words); }
}
const finds = new Finds(), did: Record<string, number> = {};
let beat = performance.now(), longest = 0, most = 0;
setInterval(() => { const now = performance.now(); longest = Math.max(longest, now - beat); beat = now; most = Math.max(most, process.memoryUsage().rss / 1e6); }, 20).unref();
process.on("unhandledRejection", (error) => { finds.set(`stray ${String(error).slice(0, 80)}`, `a failure nobody caught: ${(error as Error)?.stack ?? error}`); });
const until = Date.now() + Number(seconds) * 1_000;
let count = 0;
while (Date.now() < until) {
	const page = random.chance(0.45), shape = random.pick(Object.keys(PAGES)), file = random.pick(files);
	const whole = page ? Buffer.from(random.chance(0.5) ? `<!doctype html><html><head><title>T</title></head><body>${PAGES[shape]!}` : PAGES[shape]!) : file.bytes;
	const [bytes, damaged] = random.chance(page ? 0.1 : 0.5) && whole.length ? damage(random, whole) : [whole, "whole"];
	Object.assign(next, { bytes, how: random.pick(["whole", "whole", "whole", "whole", "whole", "whole", "circles", "stops halfway", "never ends", "packed", "packed very small", "packed wrongly", "an error", ...(count === 5 ? ["never comes"] : [])]), type: page && random.chance(0.8) ? "text/html" : random.pick(TYPES) });
	const url = `${base}/${random.pick(["", "a", "a%2fb", "%zz", "report", "ü", "a?b=c#d"])}${page ? "" : `.${file.ext}`}`;
	const what = `${page ? shape : `${file.ext || "no kind"}, ${file.bytes.length} bytes`}, ${damaged}, ${next.how}, as ${next.type.slice(0, 60)}`;
	if (process.env.FUZZ_STORY) console.log(count, what);
	did[next.how] = (did[next.how] ?? 0) + 1;
	count += 1;
	longest = 0; beat = performance.now();
	const began = performance.now(), tooLate = Symbol();
	try {
		const answer = await Promise.race([tool.execute("t", { url, ...(random.chance(0.2) ? { from: random.pick([0, 1, 5_000, 1e9]) } : {}) }), wait(100_000).then(() => tooLate)]);
		if (answer === tooLate) finds.set(`late ${what.slice(0, 20)}`, `no end within 100 seconds: ${what}`);
		else {
			const text = String(answer?.content?.[0]?.text ?? "");
			if (!text) finds.set(`empty ${next.how}`, `an answer without a word: ${what}`);
			if (answer.isError && /TypeError|RangeError|undefined|Cannot read (?!")|at .*:\d+:\d+|ENOENT|Maximum call/.test(text.slice(0, 600))) finds.set(`words ${text.slice(0, 50)}`, `the program's words: ${what}: ${text.slice(0, 300)}`);
		}
	} catch (error) { finds.set(`throws ${String(error).slice(0, 50)}`, `it throws: ${what}: ${(error as Error)?.stack?.slice(0, 500) ?? error}`); }
	await wait(25);
	if (longest > 2_000) { const key = `still ${page ? shape : file.ext}`; if (!finds.has(key)) finds.set(key, `everything waited ${Math.round(longest)} ms: ${what}`); }
	// A document may take a minute to load, and a page half a minute to read.
	if (performance.now() - began > 96_000) finds.set(`slow ${what.slice(0, 20)}`, `it took ${Math.round((performance.now() - began) / 1_000)} s: ${what}`);
}
console.log(`seed ${seed}: ${count} links, most memory ${Math.round(most)} MB`, JSON.stringify(did));
process.exit(finds.size ? 1 : 0);
