import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { promisify } from "node:util";
import zlib from "node:zlib";
import { takesCoding } from "./compressed-answers.js";
import { app, WEB_UI_DIST } from "./server-app.js";
import { CHAT_PAGE_FRAME_SECURITY_HEADERS, officeFrameSecurityHeaders, PAGE_FRAME_SECURITY_HEADERS, staticSecurityHeadersFor } from "./request-checks.js";
import { servedFile } from "./static-route-path.js";

function contentType(file: string): string {
	if (file.endsWith(".html")) return "text/html; charset=utf-8";
	if (file.endsWith(".js")) return "text/javascript; charset=utf-8";
	if (file.endsWith(".css")) return "text/css; charset=utf-8";
	if (file.endsWith(".json")) return "application/json; charset=utf-8";
	if (file.endsWith(".webmanifest")) return "application/manifest+json; charset=utf-8";
	if (file.endsWith(".png")) return "image/png";
	if (file.endsWith(".jpg") || file.endsWith(".jpeg")) return "image/jpeg";
	if (file.endsWith(".svg")) return "image/svg+xml";
	if (file.endsWith(".woff")) return "font/woff";
	if (file.endsWith(".woff2")) return "font/woff2";
	if (file.endsWith(".ttf")) return "font/ttf";
	if (file.endsWith(".otf")) return "font/otf";
	return "application/octet-stream";
}

// The entry points must revalidate on every load: with no caching headers
// at all, a heuristically cached index.html silently pins a phone to an old
// build (and made a whole round of field tests unreliable). The hashed
// assets index.html references are immutable by construction - vite renames
// them on every content change - so they may cache forever. Everything else
// keeps its previous no-header behavior.
function staticCacheControl(file: string): string | null {
	if (file.endsWith("index.html") || file.endsWith(`${path.sep}ask.html`) || file.endsWith(".webmanifest") || file.endsWith("phone-sw.js")) return "no-cache";
	if (file.includes(`${path.sep}assets${path.sep}`)) return "public, max-age=31536000, immutable";
	// Brand images and fonts change rarely but are not content-hashed: a
	// day's cache, never immutable.
	if (file.includes(`${path.sep}brand${path.sep}`) || file.includes(`${path.sep}fonts${path.sep}`)) return "public, max-age=86400";
	return null;
}

// The Office engines' sealed frame, built from apps/web-ui/src/components/file-previews/office/engine-frame.html under
// a content-hashed name, carries its own policy, which names its one inline script by hash. A frame file that holds
// anything but one inline script is not served.
const OWN_FRAME_FILE = /^engine-frame-[\w-]+\.html$/;
/** A web page's sealed frame, built from apps/web-ui/src/components/file-previews/page-frame.html. */
const PAGE_FRAME_FILE = /^page-frame-[\w-]+\.html$/;
/** The one it runs in under an answer, built from chat-page-frame.html beside it. */
const CHAT_PAGE_FRAME_FILE = /^chat-page-frame-[\w-]+\.html$/;
const ownFrameHashes = new Map<string, string | null>();

function ownFrameScriptHash(file: string): string | null {
	const known = ownFrameHashes.get(file);
	if (known !== undefined) return known;
	const scripts = [...fs.readFileSync(file, "utf8").matchAll(/<script>([\s\S]*?)<\/script>/g)];
	const hash = scripts.length === 1 ? crypto.createHash("sha256").update(scripts[0]![1]!, "utf8").digest("base64") : null;
	ownFrameHashes.set(file, hash);
	return hash;
}

const TEXT_FILE = /\.(?:html|js|css|json|webmanifest|svg|wasm|ttf|otf)$/;
/** Each hashed file compressed once, as it is first asked for: its name changes with what is in it. */
const compressed = new Map<string, Promise<Buffer>>();
const brotli = promisify(zlib.brotliCompress), gzip = promisify(zlib.gzip), unbrotli = promisify(zlib.brotliDecompress);
/** An installed app stores its hashed files compressed already (scripts/pack-web-ui.mjs), this at the end of their name. */
const PACKED = ".br";

function compressedFile(file: string, coding: "br" | "gzip"): Promise<Buffer> {
	const key = `${coding} ${file}`, known = compressed.get(key);
	if (known) return known;
	const whole = file.endsWith(PACKED) ? fs.promises.readFile(file).then((bytes) => unbrotli(bytes)) : fs.promises.readFile(file);
	const made = whole.then((bytes) => coding === "gzip" ? gzip(bytes) : brotli(bytes, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: bytes.length } }));
	compressed.set(key, made);
	made.catch(() => compressed.delete(key));
	return made;
}

// Each route names the one folder it serves and hands over the rest of the
// path as the request sent it, the query cut off: a path that leaves that
// folder, or a file that isn't there, answers 404, never another file and
// never index.html (the page keeps its place in the address's hash, so no
// address needs index.html in place of a file).
async function sendFile(req: { raw: { url?: string; socket?: unknown }; headers?: Record<string, unknown> }, reply: any, folder: string, rest: string, missingPage: string) {
	reply.headers(staticSecurityHeadersFor(req));
	if (!fs.existsSync(WEB_UI_DIST)) return reply.code(404).send({ error: missingPage });
	const plain = servedFile(folder, rest), packed = plain ? null : servedFile(folder, `${rest}${PACKED}`);
	const file = plain ?? packed?.slice(0, -PACKED.length);
	if (!file) return reply.code(404).send({ error: "not found" });
	if (OWN_FRAME_FILE.test(path.basename(file))) {
		const hash = ownFrameScriptHash(file);
		if (!hash) return reply.code(404).send({ error: "not found" });
		reply.headers(officeFrameSecurityHeaders(hash));
	}
	if (PAGE_FRAME_FILE.test(path.basename(file))) reply.headers(PAGE_FRAME_SECURITY_HEADERS);
	if (CHAT_PAGE_FRAME_FILE.test(path.basename(file))) reply.headers(CHAT_PAGE_FRAME_SECURITY_HEADERS);
	const cache = staticCacheControl(file);
	if (cache) reply.header("cache-control", cache);
	reply.type(contentType(file));
	if (cache?.includes("immutable") && TEXT_FILE.test(file)) {
		reply.header("vary", "accept-encoding");
		// Brotli is the smaller one, and a browser takes it only over https and from this computer.
		const coding = (["br", "gzip"] as const).find((one) => takesCoding(req.headers?.["accept-encoding"], one));
		if (coding) return reply.header("content-encoding", coding).send(packed && coding === "br" ? fs.createReadStream(packed) : await compressedFile(packed ?? file, coding));
	}
	if (packed) return reply.send(await unbrotli(await fs.promises.readFile(packed)));
	return reply.send(fs.createReadStream(file));
}

app.get("/", async (req, reply) => sendFile(req, reply, WEB_UI_DIST, "index.html", "web UI dist not found; run npm run build --workspace @exxeta/pi-web-ui"));

// The rest of the raw path after `/<folder>/`; a request the router matched
// some other way gives an empty rest, which servedFile refuses.
function sendFromFolder(folder: string) {
	const prefix = `/${folder}/`;
	return async (req: { raw: { url?: string; socket?: unknown }; headers?: Record<string, unknown> }, reply: any) => {
		const rawPath = (req.raw.url ?? "").split("?")[0];
		const rest = rawPath.startsWith(prefix) ? rawPath.slice(prefix.length) : "";
		return sendFile(req, reply, path.join(WEB_UI_DIST, folder), rest, "web UI dist not found");
	};
}

app.get("/assets/*", sendFromFolder("assets"));

app.get("/brand/*", sendFromFolder("brand"));

app.get("/fonts/*", sendFromFolder("fonts"));

/** What a preview's pdf.js reads beside its code (apps/web-ui/src/components/file-previews/pdf-tools.ts): these folders of its package, and nothing else of it. */
const PDF_TOOLS = /^\/pdf-tools\/(cmaps|standard_fonts|wasm)\/([^/]+)$/;
let pdfPackage: string | undefined;

app.get("/pdf-tools/*", async (req, reply) => {
	const [, folder, name] = PDF_TOOLS.exec((req.raw.url ?? "").split("?")[0]!) ?? [];
	if (!folder || !name) return reply.headers(staticSecurityHeadersFor(req)).code(404).send({ error: "not found" });
	pdfPackage ??= path.dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json"));
	reply.header("cache-control", "public, max-age=86400");
	return sendFile(req, reply, path.join(pdfPackage, folder), name, "web UI dist not found");
});

// The desktop app's small window for a question from anywhere (apps/web-ui/src/desktop/ask-page.tsx).
app.get("/ask.html", async (req, reply) => sendFile(req, reply, WEB_UI_DIST, "ask.html", "web UI dist not found"));

// The phone app's service worker, at the root so that it covers the whole app.
app.get("/phone-sw.js", async (req, reply) => sendFile(req, reply, WEB_UI_DIST, "phone-sw.js", "web UI dist not found"));

app.get("/manifest.webmanifest", async (req, reply) => sendFile(req, reply, WEB_UI_DIST, "manifest.webmanifest", "web UI dist not found"));
