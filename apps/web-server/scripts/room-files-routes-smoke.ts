// Room-files routes smoke (files UI + files-management slices): upload of any
// kind with the collision rule, list with origins, inline-preview vs
// download serving, the unified delete (stage → undo → commit), inline rename
// with the collision rule, and the 💾 Save… export with its local-action
// guard, saveAs filename, and collision flow.
// Boots the real server against an isolated HOME.
import { spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { authedFetch, SMOKE_SERVER_AUTH_ENV, stopSmokeServer, freePort, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-room-files-"));
const tempHome = path.join(tempRoot, "home");
const tempAgentsRoot = path.join(tempHome, ".exxperts", "app", "personalized-agents");
const tempAgentRuntimeRoot = path.join(tempHome, ".exxperts", "agent");
const ROOM_ID = "room-files-smoke";
fs.mkdirSync(path.join(tempAgentsRoot, ROOM_ID), { recursive: true, mode: 0o700 });
const saveTargetDir = path.join(tempRoot, "picked-folder");
fs.mkdirSync(saveTargetDir, { recursive: true });

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const webServerDir = path.resolve(scriptDir, "..");
const repoRoot = path.resolve(webServerDir, "..", "..");
// While short-space exists, the server's disk reports no free space, so a
// Replace must take the rename path. While failing-writes exists, every write
// through a descriptor of bytes that contain its text fails. While unsyncable
// exists, fsync answers ENOTSUP, as on a disk that cannot sync.
const shortSpaceFlag = path.join(tempRoot, "short-space");
const failingWritesFlag = path.join(tempRoot, "failing-writes");
const unsyncableFlag = path.join(tempRoot, "unsyncable");
// While held-marks exists, a save's unanswered mark cannot be removed, as when a scanner holds it open on Windows.
const heldMarksFlag = path.join(tempRoot, "held-marks");
// While raced-landing exists, another server lands a file under the name it holds a moment before this one does.
const racedLandingFlag = path.join(tempRoot, "raced-landing");
// While no-hard-links exists, a link answers ENOTSUP, as on a file system without them.
const noHardLinksFlag = path.join(tempRoot, "no-hard-links");
const diskFakesPreload = path.join(tempRoot, "disk-fakes.mjs");
fs.writeFileSync(diskFakesPreload, `import fs from "node:fs";
const realStatfs = fs.statfsSync;
fs.statfsSync = (...args) => fs.existsSync(${JSON.stringify(shortSpaceFlag)}) ? { ...realStatfs(...args), bavail: 0, bfree: 0 } : realStatfs(...args);
const fails = (file, data) => {
	if (typeof file !== "number" || !fs.existsSync(${JSON.stringify(failingWritesFlag)})) return false;
	const bytes = typeof data === "string" ? Buffer.from(data) : Buffer.from(data.buffer, data.byteOffset, data.byteLength);
	return bytes.includes(fs.readFileSync(${JSON.stringify(failingWritesFlag)}));
};
const failure = () => Object.assign(new Error("EIO: i/o error, write"), { code: "EIO" });
for (const name of ["linkSync", "renameSync"]) {
	const real = fs[name];
	fs[name] = (from, to, ...rest) => {
		if (name === "linkSync" && fs.existsSync(${JSON.stringify(noHardLinksFlag)})) throw Object.assign(new Error("ENOTSUP: operation not supported, link"), { code: "ENOTSUP" });
		if (fs.existsSync(${JSON.stringify(racedLandingFlag)}) && String(to).endsWith(fs.readFileSync(${JSON.stringify(racedLandingFlag)}, "utf-8"))) {
			fs.unlinkSync(${JSON.stringify(racedLandingFlag)});
			fs.writeFileSync(to, "another server's upload");
		}
		return real(from, to, ...rest);
	};
}
const realRmSync = fs.rmSync;
fs.rmSync = (file, ...rest) => {
	if (/\\.upload-|create-unanswered/.test(String(file)) && fs.existsSync(${JSON.stringify(heldMarksFlag)})) throw Object.assign(new Error("EBUSY: resource busy or locked, rm"), { code: "EBUSY" });
	return realRmSync(file, ...rest);
};
const realFsync = fs.fsyncSync;
fs.fsyncSync = (fd) => { if (fs.existsSync(${JSON.stringify(unsyncableFlag)})) throw Object.assign(new Error("ENOTSUP: operation not supported, fsync"), { code: "ENOTSUP" }); return realFsync(fd); };
for (const name of ["writeSync", "writeFileSync"]) {
	const real = fs[name];
	fs[name] = (file, data, ...rest) => { if (fails(file, data)) throw failure(); return real(file, data, ...rest); };
}
`);
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;

function upload(filename: string, content: Buffer): Promise<Response> {
	return authedFetch(`${baseUrl}/api/persistent-agents/${ROOM_ID}/files`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ filename, contentBase64: content.toString("base64") }),
	});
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
			NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import=${pathToFileURL(diskFakesPreload).href}`.trim(),
		},
	});
	server.stdout.on("data", (chunk) => serverOutput.push(String(chunk)));
	server.stderr.on("data", (chunk) => serverOutput.push(String(chunk)));
	await waitForServer(server, baseUrl, 15000);

	// 1. Upload a text file; a same-named second upload takes the collision name.
	const first = await upload("notes.md", Buffer.from("# alpha\nbeta\n"));
	const firstText = await first.text();
	assert(first.status === 200, `upload: expected 200, got ${first.status}: ${firstText}`);
	const firstBody = JSON.parse(firstText) as { name: string; kind: string };
	assert(firstBody.name === "notes.md" && firstBody.kind === "text", `upload result: ${JSON.stringify(firstBody)}`);
	const second = await upload("notes.md", Buffer.from("second body"));
	const secondBody = (await second.json()) as { name: string };
	assert(secondBody.name === "notes (2).md", `collision rule: expected notes (2).md, got ${secondBody.name}`);

	// 2. A kind the room can't read lands too, with its reason.
	const ole = await upload("legacy.doc", Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0, 0, 0, 0]));
	const oleBody = (await ole.json()) as { name: string; kind: string; unreadable?: string };
	assert(ole.status === 200 && oleBody.kind === "unreadable" && oleBody.unreadable === "old_doc", `OLE upload: expected kept as an old .doc, got ${ole.status} ${JSON.stringify(oleBody)}`);
	const binary = await upload("blob.bin", Buffer.from([0, 1, 2, 3, 0, 5]));
	const binaryBody = (await binary.json()) as { name: string; unreadable?: string };
	assert(binary.status === 200 && binaryBody.unreadable === "kind", `binary upload: expected kept as a kind the room can't read, got ${binary.status} ${JSON.stringify(binaryBody)}`);
	// A file named as a deck that isn't one is kept, and says the room can't read it.
	const { default: JSZip } = await import("jszip");
	const notADeck = new JSZip();
	notADeck.file("readme.txt", "not a deck");
	const damaged = await upload("not-a-deck.pptx", await notADeck.generateAsync({ type: "nodebuffer" }));
	const damagedBody = (await damaged.json()) as { unreadable?: string };
	assert(damaged.status === 200 && damagedBody.unreadable === "damaged", `a zip named .pptx with no deck in it: expected kept as damaged, got ${damaged.status} ${JSON.stringify(damagedBody)}`);
	const empty = await upload("empty.txt", Buffer.alloc(0));
	assert(empty.status === 400, `empty upload: expected 400, got ${empty.status}`);

	// 3. Images are accepted and stored.
	const png = await upload("shot.png", Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("fakepngdata")]));
	assert(png.status === 200, `png upload: expected 200, got ${png.status}`);
	const pngBody = (await png.json()) as { kind: string };
	assert(pngBody.kind === "image", `png upload is an image, got ${JSON.stringify(pngBody)}`);

	// 4. List: user origin, sizes, extensions.
	const list = await authedFetch(`${baseUrl}/api/persistent-agents/${ROOM_ID}/files`);
	assert(list.status === 200, `list: expected 200, got ${list.status}`);
	const listBody = (await list.json()) as { files: Array<{ name: string; origin: string; extension: string; unreadable?: string }> };
	const names = listBody.files.map((file) => file.name).sort();
	assert(names.join(",") === "blob.bin,legacy.doc,not-a-deck.pptx,notes (2).md,notes.md,shot.png", `list names: ${names.join(",")}`);
	const reasons = Object.fromEntries(listBody.files.map((file) => [file.name, file.unreadable ?? null]));
	assert(reasons["legacy.doc"] === "old_doc" && reasons["blob.bin"] === "kind" && reasons["not-a-deck.pptx"] === "damaged" && reasons["notes.md"] === null && reasons["shot.png"] === null, `list reasons: ${JSON.stringify(reasons)}`);
	assert(listBody.files.every((file) => file.origin === "user"), "uploads must list as user origin");

	// 5. Serving: markdown inline as text/plain; png inline as image; a type
	// without an inline preview is 415 inline but downloads fine.
	const inline = await authedFetch(`${baseUrl}/api/persistent-agents/${ROOM_ID}/files/${encodeURIComponent("notes.md")}`);
	assert(inline.status === 200 && (inline.headers.get("content-type") ?? "").startsWith("text/plain"), `md inline: ${inline.status} ${inline.headers.get("content-type")}`);
	assert(inline.headers.get("content-security-policy")?.includes("sandbox"), "serving must carry the artifact CSP");
	const pngInline = await authedFetch(`${baseUrl}/api/persistent-agents/${ROOM_ID}/files/${encodeURIComponent("shot.png")}`);
	assert(pngInline.status === 200 && pngInline.headers.get("content-type") === "image/png", `png inline: ${pngInline.status}`);
	// PDF preview (vision slice): a real %PDF- file serves inline as
	// application/pdf with the plugin-permitting header set (no `sandbox` in the
	// CSP — that directive blocks the browser's PDF viewer); a text file merely
	// NAMED .pdf keeps the full sandboxed headers and has no inline preview.
	const pdf = await upload("doc.pdf", Buffer.from("%PDF-1.4\nnot really parseable\n"));
	assert(pdf.status === 200, `pdf upload: expected 200, got ${pdf.status}`);
	const pdfInline = await authedFetch(`${baseUrl}/api/persistent-agents/${ROOM_ID}/files/${encodeURIComponent("doc.pdf")}`);
	assert(pdfInline.status === 200 && pdfInline.headers.get("content-type") === "application/pdf", `pdf inline: ${pdfInline.status} ${pdfInline.headers.get("content-type")}`);
	const pdfCsp = pdfInline.headers.get("content-security-policy") ?? "";
	assert(!pdfCsp.includes("sandbox") && pdfCsp.includes("default-src 'none'"), `pdf CSP must drop sandbox but keep default-src 'none', got: ${pdfCsp}`);
	assert(pdfInline.headers.get("x-content-type-options") === "nosniff", "pdf serving keeps nosniff");
	const fakePdf = await upload("fake.pdf", Buffer.from("just text pretending"));
	assert(fakePdf.status === 200, `fake pdf upload: expected 200, got ${fakePdf.status}`);
	const fakePdfInline = await authedFetch(`${baseUrl}/api/persistent-agents/${ROOM_ID}/files/${encodeURIComponent("fake.pdf")}`);
	assert(fakePdfInline.status === 415, `fake pdf inline: expected 415 (magic sniff, not extension), got ${fakePdfInline.status}`);
	assert((fakePdfInline.headers.get("content-security-policy") ?? "").includes("sandbox"), "a non-PDF named .pdf keeps the sandboxed headers");
	// Plain-text user files (polish regression): .txt/.csv/.json preview inline
	// as text/plain under the full artifact CSP, exactly like .md — no more
	// "cannot be previewed" for the formats users upload most.
	const csv = await upload("data.csv", Buffer.from("a,b\n1,2\n"));
	assert(csv.status === 200, "csv upload must succeed");
	const csvInline = await authedFetch(`${baseUrl}/api/persistent-agents/${ROOM_ID}/files/${encodeURIComponent("data.csv")}`);
	assert(csvInline.status === 200 && (csvInline.headers.get("content-type") ?? "").startsWith("text/plain"), `csv inline: expected text/plain 200, got ${csvInline.status} ${csvInline.headers.get("content-type")}`);
	assert((csvInline.headers.get("content-security-policy") ?? "").includes("sandbox"), "plain-text serving must carry the artifact CSP");
	const txt = await upload("plain.txt", Buffer.from("plain words\n"));
	assert(txt.status === 200, "txt upload must succeed");
	const txtInline = await authedFetch(`${baseUrl}/api/persistent-agents/${ROOM_ID}/files/${encodeURIComponent("plain.txt")}`);
	assert(txtInline.status === 200 && (txtInline.headers.get("content-type") ?? "").startsWith("text/plain"), `txt inline: expected text/plain 200, got ${txtInline.status}`);
	const jsonUpload = await upload("data.json", Buffer.from('{"a":1}\n'));
	assert(jsonUpload.status === 200, "json upload must succeed");
	const jsonInline = await authedFetch(`${baseUrl}/api/persistent-agents/${ROOM_ID}/files/${encodeURIComponent("data.json")}`);
	assert(jsonInline.status === 200 && (jsonInline.headers.get("content-type") ?? "").startsWith("text/plain"), `json inline: expected text/plain (inert source, never application/json for a document view), got ${jsonInline.status} ${jsonInline.headers.get("content-type")}`);
	// Code and other text files preview as text too: served as
	// text/plain; charset=utf-8 with nosniff under the sandboxed CSP, never as
	// a page, a script or a picture.
	for (const [name, content] of [["report.py", "print('hello')\n"], ["app.ts", "export const a: number = 1;\n"], ["config.yaml", "name: room\n"]] as const) {
		assert((await upload(name, Buffer.from(content))).status === 200, `${name} upload must succeed`);
		const served = await authedFetch(`${baseUrl}/api/persistent-agents/${ROOM_ID}/files/${encodeURIComponent(name)}`);
		assert(served.status === 200 && served.headers.get("content-type") === "text/plain; charset=utf-8", `${name} inline: expected text/plain; charset=utf-8, got ${served.status} ${served.headers.get("content-type")}`);
		assert(served.headers.get("x-content-type-options") === "nosniff", `${name} serving keeps nosniff`);
		assert((served.headers.get("content-security-policy") ?? "").includes("sandbox"), `${name} serving carries the sandboxed CSP`);
		assert((await served.text()) === content, `${name} serves its own bytes`);
	}
	// The neighbours keep their own handling: HTML renders sandboxed, SVG is a
	// picture, and a binary has no inline preview.
	assert((await upload("page.html", Buffer.from("<p>hi</p>\n"))).status === 200, "html upload must succeed");
	const htmlInline = await authedFetch(`${baseUrl}/api/persistent-agents/${ROOM_ID}/files/${encodeURIComponent("page.html")}`);
	assert(htmlInline.status === 200 && (htmlInline.headers.get("content-type") ?? "").startsWith("text/html") && (htmlInline.headers.get("content-security-policy") ?? "").includes("sandbox"), `html inline: expected sandboxed text/html, got ${htmlInline.status} ${htmlInline.headers.get("content-type")}`);
	assert((await upload("pic.svg", Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>\n'))).status === 200, "svg upload must succeed");
	const svgInline = await authedFetch(`${baseUrl}/api/persistent-agents/${ROOM_ID}/files/${encodeURIComponent("pic.svg")}`);
	assert(svgInline.status === 200 && (svgInline.headers.get("content-type") ?? "").startsWith("image/svg+xml"), `svg inline: expected image/svg+xml, got ${svgInline.status} ${svgInline.headers.get("content-type")}`);
	assert((await upload("sheet.xlsx", Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from("xl/workbook.xml")]))).status === 200, "xlsx upload must succeed");
	const xlsxInline = await authedFetch(`${baseUrl}/api/persistent-agents/${ROOM_ID}/files/${encodeURIComponent("sheet.xlsx")}`);
	assert(xlsxInline.status === 415, `a binary has no inline preview: expected 415, got ${xlsxInline.status}`);
	{
		const { PLAIN_TEXT_PREVIEW_EXTENSIONS } = await import("../src/plain-text-preview.js");
		for (const never of [".html", ".htm", ".xhtml", ".svg", ".md"]) assert(!PLAIN_TEXT_PREVIEW_EXTENSIONS.has(never), `${never} keeps its own handling, never the plain-text list`);
	}
	// The viewer names each file whole, and offers no "cannot be previewed"; what
	// it draws of them is file-previews-ui-smoke.ts's.
	{
		const pageRequire = (await import("node:module")).createRequire(new URL("../../web-ui/package.json", import.meta.url));
		const { createElement } = pageRequire("react");
		const { renderToStaticMarkup } = pageRequire("react-dom/server");
		// The page's components build their elements through the global React, as the smoke compiles them.
		(globalThis as any).React = pageRequire("react");
		const { ArtifactViewer } = (await import(pathToFileURL(path.resolve(scriptDir, "../../web-ui/src/components/ArtifactViewer.tsx")).href)) as any;
		const view = (name: string): string => renderToStaticMarkup(createElement(ArtifactViewer, {
			taskId: `file:${name}`, templateLabel: "file", artifact: { relativePath: `files/${name}`, extension: path.extname(name) },
			onClose: () => {}, maximized: false, onToggleMaximize: () => {}, roomId: ROOM_ID, assetTitle: path.basename(name, path.extname(name)),
		}));
		for (const name of ["report.py", "app.ts", "config.yaml"]) {
			const html = view(name);
			assert(!html.includes("<iframe") && !html.includes("cannot be previewed"), `the viewer draws ${name} itself: ${html.slice(0, 600)}`);
			assert(html.includes(`<div class="artifact-viewer-template" title="${name}">${name.replace(/\.md$/, "")}</div>`), `the viewer's title names ${name}`);
		}
		// A workbook is drawn from its view (file-previews-ui-smoke.ts), never in a frame.
		const binary = view("sheet.xlsx");
		assert(!binary.includes("<iframe"), "a workbook is never put in a frame");
		assert(binary.includes('title="sheet.xlsx">sheet.xlsx</div>'), "the viewer's title names the binary with its extension");
	}
	const csvDownload = await authedFetch(`${baseUrl}/api/persistent-agents/${ROOM_ID}/files/${encodeURIComponent("data.csv")}?download=1`);
	assert(csvDownload.status === 200 && (csvDownload.headers.get("content-disposition") ?? "").includes('filename="data.csv"'), `csv download: ${csvDownload.status}`);
	// A name with letters a header can't carry as they are: a dash or quote as Word and phones write them, another alphabet, an emoji.
	for (const [name, plain, standard] of [
		["Meeting – notes.csv", "Meeting _ notes.csv", "Meeting%20%E2%80%93%20notes.csv"],
		["Отчёт.csv", "_____.csv", "%D0%9E%D1%82%D1%87%D1%91%D1%82.csv"],
		["Café 🎉 (1).csv", "Caf_ _ (1).csv", "Caf%C3%A9%20%F0%9F%8E%89%20%281%29.csv"],
	]) {
		fs.writeFileSync(path.join(path.join(tempAgentsRoot, ROOM_ID, "files"), name), "a,b\n1,2\n");
		const answer = await authedFetch(`${baseUrl}/api/persistent-agents/${ROOM_ID}/files/${encodeURIComponent(name)}?download=1`);
		const said = answer.headers.get("content-disposition"), body = await answer.text();
		assert(answer.status === 200 && body === "a,b\n1,2\n", `${name} downloads: ${answer.status} ${body.slice(0, 200)}`);
		assert(said === `attachment; filename="${plain}"; filename*=UTF-8''${standard}`, `${name} keeps its name: ${said}`);
		fs.rmSync(path.join(path.join(tempAgentsRoot, ROOM_ID, "files"), name));
	}
	const missing = await authedFetch(`${baseUrl}/api/persistent-agents/${ROOM_ID}/files/${encodeURIComponent("nope.md")}`);
	assert(missing.status === 404, `missing file: expected 404, got ${missing.status}`);

	// 5b. One check behind a file's download and its view: a workbook's view
	// answers with its own bytes, once the server's checks pass them; a room
	// that isn't there, a name outside the room's files and a dot name get the
	// same refusal from both; a paired device may reach the view exactly as it
	// may reach the download.
	{
		const { default: JSZip } = await import("jszip");
		const zip = new JSZip();
		zip.file("[Content_Types].xml", `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>`);
		zip.file("_rels/.rels", `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
		zip.file("xl/workbook.xml", `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheets><sheet name="Costs" sheetId="1"/></sheets></workbook>`);
		const costs = await zip.generateAsync({ type: "nodebuffer" });
		assert((await upload("costs.xlsx", costs)).status === 200, "a workbook upload must succeed");
		const shownView = await authedFetch(`${baseUrl}/api/persistent-agents/${ROOM_ID}/files/${encodeURIComponent("costs.xlsx")}/view`);
		const shownBytes = Buffer.from(await shownView.arrayBuffer());
		assert(shownView.status === 200 && shownView.headers.get("content-type") === "application/octet-stream" && shownBytes.equals(costs), `a workbook's view: ${shownView.status} ${shownView.headers.get("content-type")} ${shownBytes.length} bytes`);
		const textView = await authedFetch(`${baseUrl}/api/persistent-agents/${ROOM_ID}/files/${encodeURIComponent("notes.md")}/view`);
		assert(textView.status === 415, `a kind with no view: expected 415, got ${textView.status}`);
		const refusal = async (url: string) => {
			const answer = await authedFetch(url);
			return { status: answer.status, csp: answer.headers.get("content-security-policy"), body: await answer.text() };
		};
		const asked = [["no-such-room", "costs.xlsx"], [ROOM_ID, "nope.xlsx"], [ROOM_ID, ".costs.xlsx"], [ROOM_ID, ".shelf"]];
		for (const [room, name] of asked) {
			const file = `${baseUrl}/api/persistent-agents/${room}/files/${encodeURIComponent(name!)}`;
			const download = await refusal(`${file}?download=1`);
			const viewed = await refusal(`${file}/view`);
			assert(download.status === 404 && download.csp?.startsWith("sandbox;"), `${room}/${name} download: ${JSON.stringify(download)}`);
			assert(JSON.stringify(viewed) === JSON.stringify(download), `${room}/${name}: the view is refused as the download is: ${JSON.stringify(viewed)} against ${JSON.stringify(download)}`);
		}
		const { classifyRemoteRoute } = await import("../src/remote-route-policy.js");
		const downloadClass = classifyRemoteRoute("GET", "/api/persistent-agents/:id/files/:name");
		assert(downloadClass === "write" && classifyRemoteRoute("GET", "/api/persistent-agents/:id/files/:name/view") === downloadClass, "a paired device reaches a file's view as it reaches its download, and one that may only look reaches neither");

		// A deck past 500 slides never reaches the page, however its XML is written: markup an XML reader
		// skips or reads otherwise can't hide slides from the count, beside the same deck at 500 slides.
		// A deck as PowerPoint writes it: `slides` entries in its slide list, and `drawn` slide parts, each with its
		// relationship from the deck, as many as the list names unless a row says otherwise.
		const deck = async (slides: number, before: string, prolog = "", slide = (index: number) => `<p:sldId id="${256 + index}" r:id="rId${index + 2}"/>`, drawn = slides) => {
			const pptx = new JSZip();
			const parts = Array.from({ length: drawn }, (_, index) => `ppt/slides/slide${index + 1}.xml`);
			pptx.file("[Content_Types].xml", `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>${parts.map((part) => `<Override PartName="/${part}" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`).join("")}</Types>`);
			pptx.file("_rels/.rels", `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/></Relationships>`);
			pptx.file("ppt/_rels/presentation.xml.rels", `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${parts.map((part, index) => `<Relationship Id="rId${index + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="${part.slice(4)}"/>`).join("")}</Relationships>`);
			for (const part of parts) pptx.file(part, `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree/></p:cSld></p:sld>`);
			pptx.file("ppt/presentation.xml", `<?xml version="1.0" encoding="UTF-8"?>${prolog}<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${before}<p:sldIdLst>${Array.from({ length: slides }, (_, index) => slide(index)).join("")}</p:sldIdLst></p:presentation>`);
			return pptx.generateAsync({ type: "nodebuffer" });
		};
		const viewOf = async (name: string, bytes: Buffer) => {
			assert((await upload(name, bytes)).status === 200, `the upload of ${name}`);
			return (await authedFetch(`${baseUrl}/api/persistent-agents/${ROOM_ID}/files/${encodeURIComponent(name)}/view`)).status;
		};
		const hiding = {
			plain: "",
			// An instruction ends at "?>": the first ">" in it is no tag's end.
			instruction: `<?probe > <x xmlns:p="urn:not-slides"> ?>`,
			// A ">" in a quoted value ends no tag, so this element closes itself and its binding ends with it.
			value: `<x xmlns:p="urn:not-slides" y=">"/>`,
		};
		const wrong: string[] = [];
		for (const [how, before] of Object.entries(hiding)) {
			// 500 slide parts: only the 501 entries in the list put this deck past the cap.
			const over = await viewOf(`over-${how}.pptx`, await deck(501, before, "", undefined, 500));
			const within = await viewOf(`within-${how}.pptx`, await deck(500, before));
			if (over !== 413 || within !== 200) wrong.push(`slides hidden by ${how}: 501 slides answered ${over}, 500 answered ${within}`);
		}
		// PowerPoint names each slide again in a section list, which counts no slide twice.
		const sections = (slides: number) => `<p:extLst><p:ext uri="{521415D9-36F7-43E2-AB2F-B90AF26B5E84}"><p14:sectionLst xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main"><p14:section name="All" id="{00000000-0000-0000-0000-000000000001}"><p14:sldIdLst>${Array.from({ length: slides }, (_, index) => `<p14:sldId id="${256 + index}"/>`).join("")}</p14:sldIdLst></p14:section></p14:sectionLst></p:ext></p:extLst>`;
		const sectioned = async (slides: number) => {
			const bytes = await deck(slides, "", "", undefined, Math.min(slides, 500));
			const pptx = await JSZip.loadAsync(bytes);
			const xml = (await pptx.file("ppt/presentation.xml")!.async("string")).replace("</p:presentation>", `${sections(slides)}</p:presentation>`);
			return pptx.file("ppt/presentation.xml", xml).generateAsync({ type: "nodebuffer" });
		};
		const withSections = await viewOf("within-sections.pptx", await sectioned(300));
		const overWithSections = await viewOf("over-sections.pptx", await sectioned(501));
		if (withSections !== 200 || overWithSections !== 413) wrong.push(`a deck with sections: 300 slides answered ${withSections}, 501 answered ${overWithSections}`);
		// A name an XML reader takes whole, though JavaScript reads a space in it (U+1680), and a tab between attributes,
		// which every reader reads as a space: the first deck is refused however many slides it holds, the second shown.
		const odd = (slides: number) => deck(slides, "", "", (index) => `<q\u1680:sldId xmlns:q\u1680="http://schemas.openxmlformats.org/presentationml/2006/main" id="${256 + index}" r:id="rId${index + 2}"/>`);
		const oddName = [await viewOf("over-odd-name.pptx", await odd(501)), await viewOf("within-odd-name.pptx", await odd(500))];
		const tabbed = await viewOf("within-tabbed.pptx", await deck(500, "", "", (index) => `<p:sldId\tid="${256 + index}"\tr:id="rId${index + 2}"/>`));
		if (oddName.some((status) => status === 200) || tabbed !== 200) wrong.push(`slide entries named with U+1680 answered ${oddName.join(" and ")} for 501 and 500 slides, tabbed ones ${tabbed}`);
		// A slide list wherever a reader may take it from: under markup a reader picks one branch of, or twice beside each other.
		const wrapped = (slides: number) => {
			const list = `<p:sldIdLst>${Array.from({ length: slides }, (_, index) => `<p:sldId id="${256 + index}" r:id="rId${index + 2}"/>`).join("")}</p:sldIdLst>`;
			return `<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main" Requires="p14">${list}</mc:Choice><mc:Fallback>${list}</mc:Fallback></mc:AlternateContent>`;
		};
		// Its root list is empty: the wrapped list is the deck's.
		const wrappedOver = await viewOf("over-wrapped.pptx", await deck(0, wrapped(501), "", undefined, 500));
		const twiceOver = await viewOf("over-twice.pptx", await deck(260, `<p:sldIdLst>${Array.from({ length: 260 }, (_, index) => `<p:sldId id="${600 + index}" r:id="rId${index + 2}"/>`).join("")}</p:sldIdLst>`));
		if (wrappedOver === 200 || twiceOver === 200) wrong.push(`501 slides in a list under markup-compatibility answered ${wrappedOver}, two lists of 260 beside each other ${twiceOver}`);
		// However the list is written: 501 slides the list never names, and one slide the list names 501 times.
		const unnamed = await viewOf("over-unnamed.pptx", await deck(0, "", "", undefined, 501));
		const repeated = await viewOf("over-repeated.pptx", await deck(501, "", "", (index) => `<p:sldId id="${256 + index}" r:id="rId2"/>`, 1));
		if (unnamed === 200 || repeated === 200) wrong.push(`501 slides the list never names answered ${unnamed}, one slide named 501 times ${repeated}`);
		// An entity a document type declares writes slides an XML reader counts; such a deck is refused outright.
		const declared = await viewOf("over-declared.pptx", await deck(501, "", `<!DOCTYPE p:presentation [<!ENTITY s '<p:sldId id="256" r:id="rId2"/>'>]>`, () => "&s;"));
		if (declared !== 413 && declared !== 422) wrong.push(`501 slides written by a declared entity answered ${declared}`);
		assert(wrong.length === 0, wrong.join("; "));
	}

	// 6. 💾 Save…: guarded by the local-action header; collision → 409 → rename.
	const noHeader = await authedFetch(`${baseUrl}/api/persistent-agents/${ROOM_ID}/files/${encodeURIComponent("notes.md")}/save`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ targetDir: saveTargetDir }),
	});
	assert(noHeader.status === 403, `save without local-action header: expected 403, got ${noHeader.status}`);
	const save = (name: string, body: Record<string, unknown>) => authedFetch(`${baseUrl}/api/persistent-agents/${ROOM_ID}/files/${encodeURIComponent(name)}/save`, {
		method: "POST",
		headers: { "Content-Type": "application/json", "X-Exxperts-Local-Action": "save-file" },
		body: JSON.stringify(body),
	});
	const saved = await save("notes.md", { targetDir: saveTargetDir });
	const savedText = await saved.text();
	assert(saved.status === 200, `save: expected 200, got ${saved.status}: ${savedText}`);
	assert(fs.readFileSync(path.join(saveTargetDir, "notes.md"), "utf-8") === "# alpha\nbeta\n", "saved snapshot must carry the shelf bytes");
	const conflict = await save("notes.md", { targetDir: saveTargetDir });
	assert(conflict.status === 409, `save conflict: expected 409, got ${conflict.status}`);
	const keepBoth = await save("notes.md", { targetDir: saveTargetDir, rename: true });
	const keepBothBody = (await keepBoth.json()) as { savedTo: string };
	assert(keepBothBody.savedTo.endsWith("notes-2.md"), `keep both must suffix, got ${keepBothBody.savedTo}`);
	const insideState = await save("notes.md", { targetDir: path.join(tempHome, ".exxperts", "app") });
	assert(insideState.status === 400, `save into app state: expected 400, got ${insideState.status}`);
	// The shelf original is untouched by exporting snapshots.
	const stillThere = await authedFetch(`${baseUrl}/api/persistent-agents/${ROOM_ID}/files/${encodeURIComponent("notes.md")}`);
	assert(stillThere.status === 200, "the shelf original stays after saving snapshots");
	// Save… filename field: the export and its collision flow key off saveAs.
	const savedAs = await save("notes.md", { targetDir: saveTargetDir, saveAs: "renamed-snapshot.md" });
	const savedAsBody = (await savedAs.json()) as { savedTo: string };
	assert(savedAsBody.savedTo.endsWith("renamed-snapshot.md"), `saveAs must name the export, got ${savedAsBody.savedTo}`);
	const savedAsConflict = await save("notes.md", { targetDir: saveTargetDir, saveAs: "renamed-snapshot.md" });
	assert(savedAsConflict.status === 409, `saveAs collision: expected 409, got ${savedAsConflict.status}`);
	// The question names the file that would be replaced, not what was typed: a name the disk doesn't take was changed.
	const typed = await save("notes.md", { targetDir: saveTargetDir, saveAs: "old/renamed\u202e-snapshot.md" });
	assert(typed.status === 409 && ((await typed.json()) as { name?: string }).name === "renamed-snapshot.md", "a name already there is told as it stands there");
	const savedAsBadName = await save("notes.md", { targetDir: saveTargetDir, saveAs: "../escape.md" });
	const savedAsBadBody = (await savedAsBadName.json()) as { savedTo?: string };
	assert(savedAsBadName.status !== 200 || !String(savedAsBadBody.savedTo ?? "").includes(".."), "a traversal saveAs must never escape the chosen folder");
	assert(!fs.existsSync(path.join(tempRoot, "escape.md")), "traversal saveAs must not land outside the chosen folder");

	// 6b. A link in the chosen folder that carries the saved file's name: Save…
	//     never writes through it. The default answers "exists", Keep both takes
	//     the next free name, and Replace is refused in plain words, whether the
	//     link points outside the folder or at a file inside it.
	const linkFolder = path.join(tempRoot, "link-folder");
	fs.mkdirSync(linkFolder, { recursive: true });
	const linkFolderReal = fs.realpathSync.native(linkFolder);
	const linkPath = path.join(linkFolderReal, "notes.md");
	let linksWork = true;
	for (const [label, target] of [["outside", path.join(tempRoot, "outside-target.md")], ["inside", path.join(linkFolderReal, "inside-target.md")]] as const) {
		fs.writeFileSync(target, "LINK-TARGET-ORIGINAL");
		try {
			fs.symlinkSync(target, linkPath);
		} catch (error) {
			console.log(`room-files-routes-smoke: link case skipped (${(error as NodeJS.ErrnoException).code ?? "no symlink"})`);
			linksWork = false;
			fs.rmSync(target, { force: true });
			break;
		}
		const asIs = await save("notes.md", { targetDir: linkFolder });
		assert(asIs.status === 409, `${label} link, default: expected 409, got ${asIs.status}`);
		const replaced = await save("notes.md", { targetDir: linkFolder, overwrite: true });
		const replacedBody = (await replaced.json()) as { error?: string };
		assert(replaced.status === 400, `${label} link, Replace: expected 400, got ${replaced.status}: ${JSON.stringify(replacedBody)}`);
		const keptBoth = await save("notes.md", { targetDir: linkFolder, rename: true });
		const keptBothBody = (await keptBoth.json()) as { savedTo: string };
		assert(keptBoth.status === 200 && keptBothBody.savedTo === path.join(linkFolderReal, "notes-2.md"), `${label} link, Keep both: expected notes-2.md, got ${keptBoth.status}: ${JSON.stringify(keptBothBody)}`);
		assert(!fs.lstatSync(keptBothBody.savedTo).isSymbolicLink() && fs.readFileSync(keptBothBody.savedTo, "utf-8") === "# alpha\nbeta\n", `${label} link, Keep both: notes-2.md must be a real copy`);
		assert(fs.readFileSync(target, "utf-8") === "LINK-TARGET-ORIGINAL", `${label} link: the link's target was written`);
		assert(fs.lstatSync(linkPath).isSymbolicLink(), `${label} link: the link itself must be left in place`);
		fs.unlinkSync(linkPath);
		fs.unlinkSync(keptBothBody.savedTo);
		fs.rmSync(target, { force: true });
	}
	if (linksWork) {
		// A link that leads nowhere, at the name and at the next free name: both
		// count as taken, and nothing is created through either.
		const danglingTarget = path.join(tempRoot, "dangling-target.md");
		const nextLinkPath = path.join(linkFolderReal, "notes-2.md");
		fs.symlinkSync(danglingTarget, linkPath);
		fs.symlinkSync(danglingTarget, nextLinkPath);
		const danglingDefault = await save("notes.md", { targetDir: linkFolder });
		const danglingReplace = await save("notes.md", { targetDir: linkFolder, overwrite: true });
		assert(danglingDefault.status === 409 && danglingReplace.status === 400, `dangling link: expected 409 and 400, got ${danglingDefault.status} and ${danglingReplace.status}`);
		const danglingKeptBoth = await save("notes.md", { targetDir: linkFolder, rename: true });
		const danglingKeptBothBody = (await danglingKeptBoth.json()) as { savedTo: string };
		assert(danglingKeptBoth.status === 200 && danglingKeptBothBody.savedTo === path.join(linkFolderReal, "notes-3.md"), `dangling links, Keep both: expected notes-3.md, got ${danglingKeptBoth.status}: ${JSON.stringify(danglingKeptBothBody)}`);
		assert(!fs.existsSync(danglingTarget), "dangling links: a file was created through a link");
		for (const name of [linkPath, nextLinkPath, danglingKeptBothBody.savedTo]) fs.unlinkSync(name);
	}

	// 6c. Another name of an outside file (a hard link) and a FIFO at the saved
	//     file's name: Replace puts a new file at the name and writes into
	//     neither, and the server keeps answering.
	const answerWithin = <T,>(promise: Promise<T>, label: string): Promise<T> => Promise.race([
		promise,
		new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`${label}: the server did not answer within 10 s`)), 10_000).unref()),
	]);
	const hardTarget = path.join(tempRoot, "hard-target.md");
	fs.writeFileSync(hardTarget, "HARD-TARGET-ORIGINAL");
	fs.linkSync(hardTarget, linkPath);
	const hardDefault = await save("notes.md", { targetDir: linkFolder });
	assert(hardDefault.status === 409, `hard link, default: expected 409, got ${hardDefault.status}`);
	const hardReplace = await answerWithin(save("notes.md", { targetDir: linkFolder, overwrite: true }), "hard link, Replace");
	assert(hardReplace.status === 200, `hard link, Replace: expected 200, got ${hardReplace.status}: ${await hardReplace.text()}`);
	assert(fs.readFileSync(hardTarget, "utf-8") === "HARD-TARGET-ORIGINAL", "hard link, Replace: the other name's file was written");
	assert(fs.readFileSync(linkPath, "utf-8") === "# alpha\nbeta\n" && fs.statSync(linkPath).nlink === 1, "hard link, Replace: the name must now hold a new file of its own");
	fs.unlinkSync(linkPath);
	if (process.platform !== "win32" && spawnSync("mkfifo", [linkPath]).status === 0) {
		const fifoReplace = await answerWithin(save("notes.md", { targetDir: linkFolder, overwrite: true }), "FIFO, Replace");
		assert(fifoReplace.status === 200 && fs.lstatSync(linkPath).isFile() && fs.readFileSync(linkPath, "utf-8") === "# alpha\nbeta\n", `FIFO, Replace: expected a new file at the name, got ${fifoReplace.status}`);
		assert((await answerWithin(fetch(`${baseUrl}/healthz`), "health after the FIFO")).ok, "the server must keep answering after a FIFO at the name");
		fs.unlinkSync(linkPath);
	} else {
		console.log("room-files-routes-smoke: FIFO case skipped");
	}
	assert(fs.readdirSync(linkFolderReal).every((name) => !name.endsWith(".tmp")), "Replace must leave no temporary file behind");

	// 6d. Replace gives the new file the old file's permission bits and, when
	//     the account belongs to it, its group; a Replace with nothing at the
	//     name gives what a new save gives.
	if (process.platform !== "win32") {
		const keptPath = path.join(linkFolderReal, "kept.md");
		const replaceKept = () => save("notes.md", { targetDir: linkFolder, saveAs: "kept.md", overwrite: true });
		for (const mode of [0o600, 0o664]) {
			fs.writeFileSync(keptPath, "KEPT-ORIGINAL");
			fs.chmodSync(keptPath, mode);
			const replacedKept = await replaceKept();
			const modeAfter = fs.statSync(keptPath).mode & 0o777;
			assert(replacedKept.status === 200 && fs.readFileSync(keptPath, "utf-8") === "# alpha\nbeta\n", `a 0${mode.toString(8)} file, Replace: expected the new bytes, got ${replacedKept.status}: ${await replacedKept.text()}`);
			assert(modeAfter === mode, `a 0${mode.toString(8)} file, Replace: the file came back 0${modeAfter.toString(8)}`);
			fs.unlinkSync(keptPath);
		}
		const savedNew = await save("notes.md", { targetDir: linkFolder, saveAs: "kept.md" });
		const newMode = fs.statSync(keptPath).mode & 0o777;
		fs.unlinkSync(keptPath);
		const replacedNothing = await replaceKept();
		const replacedNothingMode = fs.statSync(keptPath).mode & 0o777;
		assert(savedNew.status === 200 && replacedNothing.status === 200 && replacedNothingMode === newMode, `Replace with nothing at the name: expected 0${newMode.toString(8)}, as a new save gets, got 0${replacedNothingMode.toString(8)}`);
		const otherGroup = process.getgroups?.().find((gid) => gid !== fs.statSync(keptPath).gid);
		let grouped = false;
		if (otherGroup !== undefined) {
			try {
				fs.chownSync(keptPath, -1, otherGroup);
				grouped = true;
			} catch {}
		}
		if (grouped) {
			const replacedGrouped = await replaceKept();
			const groupAfter = fs.statSync(keptPath).gid;
			assert(replacedGrouped.status === 200 && groupAfter === otherGroup, `a file in group ${otherGroup}, Replace: the file came back in group ${groupAfter}`);
		} else {
			console.log("room-files-routes-smoke: group case skipped (no second group to give the file)");
		}
		fs.unlinkSync(keptPath);
		assert(fs.readdirSync(linkFolderReal).every((name) => !name.endsWith(".tmp")), "Replace must leave no temporary file behind");
	} else {
		console.log("room-files-routes-smoke: permission case skipped (Windows has no permission bits)");
	}

	// 6f. On macOS, Replace keeps what the old file carried beside its bytes:
	//     its Finder tag and comment (extended attributes) and its creation date.
	if (process.platform === "darwin") {
		const detailsPath = path.join(linkFolderReal, "details.md");
		const tags = "com.apple.metadata:_kMDItemUserTags";
		const comment = "com.apple.metadata:kMDItemFinderComment";
		fs.writeFileSync(detailsPath, "KEPT-ORIGINAL");
		assert(spawnSync("xattr", ["-w", tags, "(\"Red\\n6\")", detailsPath]).status === 0 && spawnSync("xattr", ["-w", comment, "a comment", detailsPath]).status === 0, "the Finder tag and comment could not be set");
		// A modification time before the creation date moves the creation date back on macOS.
		const created = new Date("2020-01-02T10:00:00Z");
		fs.utimesSync(detailsPath, created, created);
		const createdMs = fs.statSync(detailsPath).birthtimeMs;
		const replacedDetails = await save("notes.md", { targetDir: linkFolder, saveAs: "details.md", overwrite: true });
		const read = (attribute: string) => spawnSync("xattr", ["-p", attribute, detailsPath], { encoding: "utf-8" }).stdout.trim();
		assert(replacedDetails.status === 200 && fs.readFileSync(detailsPath, "utf-8") === "# alpha\nbeta\n", `a tagged file, Replace: expected the new bytes`);
		assert(read(tags) === "(\"Red\\n6\")", `a tagged file, Replace: the Finder tag is gone, got "${read(tags)}"`);
		assert(read(comment) === "a comment", `a tagged file, Replace: the Finder comment is gone, got "${read(comment)}"`);
		assert(fs.statSync(detailsPath).birthtimeMs === createdMs, `a tagged file, Replace: the creation date moved from ${new Date(createdMs).toISOString()} to ${fs.statSync(detailsPath).birthtime.toISOString()}`);
		fs.unlinkSync(detailsPath);
		assert(fs.readdirSync(path.dirname(detailsPath)).every((name) => !name.endsWith(".tmp")), "Replace must leave no temporary file behind");
	} else {
		console.log("SKIPPED: room-files-routes-smoke: Finder details case (macOS only)");
	}

	// 6g. A plain file with one name is written in place, so it stays the same
	//     file; on a disk short of room for the new bytes, the new file is
	//     written beside it and renamed over it, so the old one stays whole
	//     until then.
	{
		const placePath = path.join(linkFolderReal, "in-place.md");
		const replacePlace = () => save("notes.md", { targetDir: linkFolder, saveAs: "in-place.md", overwrite: true });
		fs.writeFileSync(placePath, "KEPT-ORIGINAL");
		const fileBefore = fs.statSync(placePath).ino;
		const inPlace = await replacePlace();
		assert(inPlace.status === 200 && fs.readFileSync(placePath, "utf-8") === "# alpha\nbeta\n" && fs.statSync(placePath).ino === fileBefore, `a plain file, Replace: expected the new bytes in the same file, got ${inPlace.status}`);
		fs.writeFileSync(placePath, "KEPT-ORIGINAL");
		fs.writeFileSync(shortSpaceFlag, "");
		let shortReplace: Response;
		try {
			shortReplace = await replacePlace();
		} finally {
			fs.rmSync(shortSpaceFlag);
		}
		assert(shortReplace.status === 200 && fs.readFileSync(placePath, "utf-8") === "# alpha\nbeta\n" && fs.statSync(placePath).ino !== fileBefore, `a disk short of room, Replace: expected the new bytes in a new file renamed over the name, got ${shortReplace.status}`);
		// Over 64 MiB, the old bytes are not held in memory, so the rename is used.
		fs.truncateSync(placePath, 64 * 1024 * 1024 + 1);
		const largeBefore = fs.statSync(placePath).ino;
		const largeReplace = await replacePlace();
		assert(largeReplace.status === 200 && fs.readFileSync(placePath, "utf-8") === "# alpha\nbeta\n" && fs.statSync(placePath).ino !== largeBefore, `a file over 64 MiB, Replace: expected the new bytes in a new file renamed over the name, got ${largeReplace.status}`);
		fs.unlinkSync(placePath);
		assert(fs.readdirSync(linkFolderReal).every((name) => !name.endsWith(".tmp")), "Replace must leave no temporary file behind");
	}

	// 6h. When the write in place fails and the rename fails too, the old
	//     bytes go back into the same file, and the save answers its failure.
	{
		const failPath = path.join(linkFolderReal, "double-failure.md");
		fs.writeFileSync(failPath, "KEPT-ORIGINAL");
		const fileBefore = fs.statSync(failPath).ino;
		fs.writeFileSync(failingWritesFlag, "# alpha");
		let failedReplace: Response;
		try {
			failedReplace = await save("notes.md", { targetDir: linkFolder, saveAs: "double-failure.md", overwrite: true });
		} finally {
			fs.rmSync(failingWritesFlag);
		}
		const failedBody = (await failedReplace.json()) as { error?: string };
		assert(failedReplace.status === 500 && failedBody.error === "The file could not be saved to the chosen folder.", `both writes failing, Replace: expected 500 with the save failure, got ${failedReplace.status}: ${JSON.stringify(failedBody)}`);
		assert(fs.readFileSync(failPath, "utf-8") === "KEPT-ORIGINAL" && fs.statSync(failPath).ino === fileBefore, `both writes failing, Replace: the old file is not whole, got "${fs.readFileSync(failPath, "utf-8")}"`);
		fs.unlinkSync(failPath);
		assert(fs.readdirSync(linkFolderReal).every((name) => !name.endsWith(".tmp")), "Replace must leave no temporary file behind");
	}

	// 6i. A disk that cannot sync a file still takes the save.
	{
		const syncPath = path.join(linkFolderReal, "unsyncable.md");
		fs.writeFileSync(syncPath, "KEPT-ORIGINAL");
		const fileBefore = fs.statSync(syncPath).ino;
		fs.writeFileSync(unsyncableFlag, "");
		let unsynced: Response;
		try {
			unsynced = await save("notes.md", { targetDir: linkFolder, saveAs: "unsyncable.md", overwrite: true });
		} finally {
			fs.rmSync(unsyncableFlag);
		}
		assert(unsynced.status === 200 && fs.readFileSync(syncPath, "utf-8") === "# alpha\nbeta\n" && fs.statSync(syncPath).ino === fileBefore, `a disk that cannot sync, Replace: expected the new bytes in the same file, got ${unsynced.status}: ${await unsynced.text()}`);
		fs.unlinkSync(syncPath);
	}

	// 6e. A file the account may not write is not replaced, as before: the
	//     answer is the one a failed save gives, and the file stays as it was.
	if (process.platform === "win32" || process.getuid?.() !== 0) {
		const readOnlyPath = path.join(linkFolderReal, "read-only.md");
		fs.writeFileSync(readOnlyPath, "READ-ONLY-ORIGINAL");
		fs.chmodSync(readOnlyPath, 0o444);
		try {
			const refused = await save("notes.md", { targetDir: linkFolder, saveAs: "read-only.md", overwrite: true });
			const refusedBody = (await refused.json()) as { error?: string };
			assert(refused.status === 500 && refusedBody.error === "The file could not be saved to the chosen folder.", `read-only file, Replace: expected 500 with the save failure, got ${refused.status}: ${JSON.stringify(refusedBody)}`);
			assert(fs.readFileSync(readOnlyPath, "utf-8") === "READ-ONLY-ORIGINAL", "read-only file, Replace: the file was replaced");
		} finally {
			fs.chmodSync(readOnlyPath, 0o644);
			fs.unlinkSync(readOnlyPath);
		}
	} else {
		console.log("room-files-routes-smoke: read-only file case skipped (root may write any file)");
	}

	// 6f. A folder where the file can be changed but no new file can be made:
	//     Replace writes into the file itself when it is a plain file with no
	//     other name, one it may write but not read included, and refuses a
	//     second name of an outside file.
	if (process.platform !== "win32" && process.getuid?.() !== 0) {
		const lockedFolder = path.join(tempRoot, "locked-folder");
		fs.mkdirSync(lockedFolder);
		const lockedReal = fs.realpathSync.native(lockedFolder);
		const lockedPath = path.join(lockedReal, "notes.md");
		const lockedOutside = path.join(tempRoot, "locked-outside.md");
		fs.writeFileSync(lockedPath, "LOCKED-ORIGINAL");
		fs.writeFileSync(lockedOutside, "LOCKED-OUTSIDE-ORIGINAL");
		fs.linkSync(lockedOutside, path.join(lockedReal, "second-name.md"));
		const writeOnlyPath = path.join(lockedReal, "write-only.md");
		fs.writeFileSync(writeOnlyPath, "WRITE-ONLY-ORIGINAL");
		fs.chmodSync(writeOnlyPath, 0o200);
		const inodeBefore = fs.statSync(lockedPath).ino;
		const writeOnlyBefore = fs.statSync(writeOnlyPath).ino;
		fs.chmodSync(lockedReal, 0o555);
		try {
			const inPlace = await save("notes.md", { targetDir: lockedFolder, overwrite: true });
			assert(inPlace.status === 200 && fs.readFileSync(lockedPath, "utf-8") === "# alpha\nbeta\n" && fs.statSync(lockedPath).ino === inodeBefore, `folder without new files, Replace: expected the file itself rewritten, got ${inPlace.status}: ${await inPlace.text()}`);
			const writeOnly = await save("notes.md", { targetDir: lockedFolder, saveAs: "write-only.md", overwrite: true });
			fs.chmodSync(writeOnlyPath, 0o600);
			assert(writeOnly.status === 200 && fs.readFileSync(writeOnlyPath, "utf-8") === "# alpha\nbeta\n" && fs.statSync(writeOnlyPath).ino === writeOnlyBefore, `folder without new files, a file it may write but not read, Replace: expected the file itself rewritten, got ${writeOnly.status}: ${await writeOnly.text()}`);
			const secondName = await save("notes.md", { targetDir: lockedFolder, saveAs: "second-name.md", overwrite: true });
			const secondNameBody = (await secondName.json()) as { error?: string };
			assert(secondName.status === 500 && secondNameBody.error === "The file could not be saved to the chosen folder.", `folder without new files, a second name of an outside file: expected the save failure, got ${secondName.status}: ${JSON.stringify(secondNameBody)}`);
			assert(fs.readFileSync(lockedOutside, "utf-8") === "LOCKED-OUTSIDE-ORIGINAL", "folder without new files: the outside file was written through its second name");
		} finally {
			fs.chmodSync(lockedReal, 0o755);
		}
	} else {
		console.log("room-files-routes-smoke: folder without new files case skipped (a read-only folder does not stop new files on Windows or for root)");
	}

	// 7. Unified delete: stage returns a token → gone from the list; undo(token)
	// → back; stage + commit(token) → bytes gone; missing name 404s.
	const stage = (name: string) => authedFetch(`${baseUrl}/api/persistent-agents/${ROOM_ID}/files/${encodeURIComponent(name)}/delete`, { method: "POST" });
	const undo = (name: string, token: string) => authedFetch(`${baseUrl}/api/persistent-agents/${ROOM_ID}/files/${encodeURIComponent(name)}/delete/undo`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }) });
	const commit = (name: string, token: string) => authedFetch(`${baseUrl}/api/persistent-agents/${ROOM_ID}/files/${encodeURIComponent(name)}/delete/commit`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }) });
	const staged = await stage("notes (2).md");
	const stagedBody = (await staged.json()) as { token: string };
	assert(staged.status === 200 && /^[0-9a-f]{8,}$/.test(stagedBody.token), `stage delete: expected 200 + token, got ${staged.status} ${JSON.stringify(stagedBody)}`);
	const listStaged = (await (await authedFetch(`${baseUrl}/api/persistent-agents/${ROOM_ID}/files`)).json()) as { files: Array<{ name: string }> };
	assert(!listStaged.files.some((file) => file.name === "notes (2).md"), "a staged delete must leave the list at once");
	const undone = await undo("notes (2).md", stagedBody.token);
	const undoneBody = (await undone.json()) as { name: string };
	assert(undone.status === 200 && undoneBody.name === "notes (2).md", `undo: expected the file back, got ${undone.status} ${JSON.stringify(undoneBody)}`);
	const listUndone = (await (await authedFetch(`${baseUrl}/api/persistent-agents/${ROOM_ID}/files`)).json()) as { files: Array<{ name: string }> };
	assert(listUndone.files.some((file) => file.name === "notes (2).md"), "an undone delete must return to the list");
	const staged2 = await stage("notes (2).md");
	const staged2Body = (await staged2.json()) as { token: string };
	assert(staged2.status === 200, "re-stage after undo");
	assert((await commit("notes (2).md", staged2Body.token)).status === 200, "commit finishes the delete");
	assert((await undo("notes (2).md", staged2Body.token)).status === 404, "undo after commit: the window has passed");
	const missingStage = await stage("never-was.md");
	assert(missingStage.status === 404, `stage on a missing file: expected 404, got ${missingStage.status}`);
	const listAfter = (await (await authedFetch(`${baseUrl}/api/persistent-agents/${ROOM_ID}/files`)).json()) as { files: Array<{ name: string }> };
	assert(!listAfter.files.some((file) => file.name === "notes (2).md"), "deleted file must leave the list");

	// 8. Inline rename: fs rename under the collision rule; the manifest/list
	// shows the new name; renaming to a taken name allocates "(2)".
	const rename = (name: string, newName: string) => authedFetch(`${baseUrl}/api/persistent-agents/${ROOM_ID}/files/${encodeURIComponent(name)}/rename`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ newName }),
	});
	const renamed = await rename("notes.md", "meeting-notes.md");
	const renamedBody = (await renamed.json()) as { name: string; collided: boolean };
	assert(renamed.status === 200 && renamedBody.name === "meeting-notes.md" && renamedBody.collided === false, `rename: ${renamed.status} ${JSON.stringify(renamedBody)}`);
	const listRenamed = (await (await authedFetch(`${baseUrl}/api/persistent-agents/${ROOM_ID}/files`)).json()) as { files: Array<{ name: string }> };
	assert(listRenamed.files.some((file) => file.name === "meeting-notes.md") && !listRenamed.files.some((file) => file.name === "notes.md"), "the list shows the renamed file only");
	const renameCollide = await rename("data.csv", "meeting-notes.md");
	const renameCollideBody = (await renameCollide.json()) as { name: string; collided: boolean };
	assert(renameCollideBody.name === "meeting-notes (2).md" && renameCollideBody.collided === true, `rename collision must allocate (2), got ${JSON.stringify(renameCollideBody)}`);
	const renameMissing = await rename("never-was.md", "x.md");
	assert(renameMissing.status === 404, `rename on a missing file: expected 404, got ${renameMissing.status}`);
	const renameTraversal = await rename("meeting-notes.md", "../../escape.md");
	const renameTraversalBody = (await renameTraversal.json()) as { name?: string };
	assert(renameTraversal.status === 200 && renameTraversalBody.name === "escape.md", `a traversal newName is sanitised to its basename, got ${renameTraversal.status} ${JSON.stringify(renameTraversalBody)}`);
	assert(!fs.existsSync(path.join(tempAgentsRoot, "escape.md")), "a traversal rename must never leave the shelf folder");

	// 9. Unknown rooms 404 without creating anything.
	const alien = await authedFetch(`${baseUrl}/api/persistent-agents/no-such-room/files`);
	assert(alien.status === 404, `unknown room: expected 404, got ${alien.status}`);

	// 10. A mark that cannot be removed costs a stale file, never the server: the answer has gone out and everyone else's work goes on.
	fs.writeFileSync(heldMarksFlag, "");
	try {
		const heldUpload = await upload("held-mark.md", Buffer.from("# held mark\n"));
		assert(heldUpload.ok, `an upload with a held mark is answered, got ${heldUpload.status}`);
		const heldCreate = await authedFetch(`${baseUrl}/api/persistent-agents`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ displayName: "Held Mark Room", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }),
		});
		assert(heldCreate.status === 201, `a create with a held mark is answered, got ${heldCreate.status}`);
		// The same bytes under two names, both unanswered: each keeps its own mark, so the first sent again gets its own landing.
		const twin = Buffer.from("# twin\n");
		await upload("twin-a.md", twin);
		const second = (await (await upload("twin-b.md", twin)).json()) as { name: string };
		assert(second.name === "twin-b.md", `the second twin lands under its own name, got ${JSON.stringify(second)}`);
		const again = (await (await upload("twin-a.md", twin)).json()) as { name: string };
		assert(again.name === "twin-a.md", `the first twin sent again gets its landing back, got ${JSON.stringify(again)}`);
	} finally {
		fs.rmSync(heldMarksFlag);
	}
	const afterHeld = await authedFetch(`${baseUrl}/api/persistent-agents/${ROOM_ID}/files`).catch((error: Error) => error);
	assert(afterHeld instanceof Response && afterHeld.ok, `the server stays up after a held mark, got ${afterHeld instanceof Response ? afterHeld.status : afterHeld.message}`);

	// 11. Another server on this folder takes the name first: its file stays, and this upload lands beside it.
	fs.writeFileSync(racedLandingFlag, "raced.md");
	const raced = (await (await upload("raced.md", Buffer.from("# this server's upload\n"))).json()) as { name: string };
	const shelf = path.join(tempAgentsRoot, ROOM_ID, "files");
	assert(fs.readFileSync(path.join(shelf, "raced.md"), "utf-8") === "another server's upload", "the file the other server landed keeps its bytes");
	assert(raced.name === "raced (2).md" && fs.readFileSync(path.join(shelf, raced.name), "utf-8") === "# this server's upload\n", `this upload lands beside it, got ${JSON.stringify(raced)}`);

	// 12. A data folder with no hard links keeps taking uploads.
	fs.writeFileSync(noHardLinksFlag, "");
	try {
		const landed = await upload("no-links.md", Buffer.from("# no links\n"));
		assert(landed.ok, `an upload with no hard links lands, got ${landed.status}`);
		assert(fs.readFileSync(path.join(shelf, "no-links.md"), "utf-8") === "# no links\n", "the upload is whole on the shelf");
	} finally {
		fs.rmSync(noHardLinksFlag);
	}

	// 13. The panel shows a file as it stands: it asks with the version it has, and hears when the file is saved again.
	const shownUrl = `${baseUrl}/api/persistent-agents/${ROOM_ID}/files/no-links.md`;
	const shown = await authedFetch(shownUrl);
	const version = shown.headers.get("etag");
	assert(shown.ok && version, `a file's answer names its version, got ${shown.status} ${version}`);
	assert((await authedFetch(shownUrl, { headers: { "If-None-Match": version } })).status === 304, "the same file is not sent again");
	let answered = false;
	const changed = authedFetch(shownUrl, { headers: { "If-None-Match": version, Prefer: "wait" } }).finally(() => { answered = true; });
	await authedFetch(`${baseUrl}/api/persistent-agents/${ROOM_ID}/files`);
	assert(!answered, "nothing is answered while the file stays the same");
	fs.writeFileSync(path.join(shelf, "no-links.md"), "# saved again\n");
	const next = await changed;
	assert(next.status === 200 && (await next.text()) === "# saved again\n", `the new save is sent, got ${next.status}`);
	assert(next.headers.get("etag") && next.headers.get("etag") !== version, "with a version of its own");

	console.log("room-files-routes smoke: PASS");
} catch (error) {
	console.error("room-files-routes smoke: FAIL —", (error as Error).message);
	console.error(serverOutput.slice(-20).join(""));
	console.error(`  temp root kept for inspection: ${tempRoot}`);
	process.exitCode = 1;
} finally {
	if (server) await stopSmokeServer(server);
	if (process.exitCode !== 1) fs.rmSync(tempRoot, { recursive: true, force: true });
}
