// Puts files of every kind into rooms, whole, cut off, damaged, empty, huge or under another kind's name, several at
// once, and has each one listed, looked at, read by the AI's own file reader, renamed, taken away and put back.
//
//   npx tsx scripts/fuzz/fuzz-uploads.ts [seed] [seconds]
//
// What counts as a find: the server ends, stands still or runs out of memory, an answer of 500 or more, a file accepted
// whose bytes come back different, or a file outside the room's own folder.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import JSZip from "jszip";
import { copyFuzzHome, makeFuzzHome, startFuzzServer, type FuzzServer } from "./fuzz-home.js";
import { startFuzzModel } from "./fuzz-model.js";
import { ODD_TEXTS, seeded, type Random } from "./fuzz-random.js";

/** The bytes cut off, flipped, partly gone, doubled or filled with zeros, and how. */
export function damage(random: Random, bytes: Buffer): [Buffer, string] {
	const at = random.int(bytes.length), more = Math.min(bytes.length - at, random.pick([1, 40, 4_000]));
	switch (random.int(6)) {
		case 0: return [bytes.subarray(0, at), `cut off at ${at}`];
		case 1: { const other = Buffer.from(bytes); for (let left = random.pick([1, 5, 60]); left > 0; left -= 1) other[random.int(other.length)]! ^= 1 << random.int(8); return [other, "bits flipped"]; }
		case 2: return [Buffer.concat([bytes.subarray(0, at), bytes.subarray(at + more)]), `${more} bytes gone at ${at}`];
		case 3: { const other = Buffer.from(bytes); other.fill(0, at, at + more); return [other, `${more} zeros at ${at}`]; }
		case 4: return [Buffer.concat([bytes.subarray(0, at), bytes.subarray(at, at + more), bytes.subarray(at)]), `${more} bytes doubled at ${at}`];
		default: return [Buffer.concat([bytes, Buffer.from(Array.from({ length: 200 }, () => random.int(256)))]), "rubbish behind it"];
	}
}

type Kind = { ext: string; bytes: Buffer };

const zipOf = async (files: Record<string, string | Buffer>, level = 6): Promise<Buffer> => { const zip = new JSZip(); for (const [name, content] of Object.entries(files)) zip.file(name, content, { createFolders: false }); return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE", compressionOptions: { level } }); };

/** Small whole files of every kind the app reads, and a few made to be costly to open. */
export async function wholeFiles(): Promise<Kind[]> {
	const types = (parts: string) => `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${parts}</Types>`;
	const rels = (target: string) => `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="${target}"/></Relationships>`;
	const word = (body: string) => ({ "[Content_Types].xml": types(`<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>`), "_rels/.rels": rels("word/document.xml"), "word/document.xml": `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>` });
	const sheet = (rows: string) => ({ "[Content_Types].xml": types(`<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`), "_rels/.rels": rels("xl/workbook.xml"), "xl/workbook.xml": `<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="One" sheetId="1" r:id="rId1"/></sheets></workbook>`, "xl/_rels/workbook.xml.rels": `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`, "xl/worksheets/sheet1.xml": `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows}</sheetData></worksheet>` });
	const slides = { "[Content_Types].xml": types(""), "_rels/.rels": rels("ppt/presentation.xml"), "ppt/presentation.xml": `<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"/>`, "ppt/slides/slide1.xml": `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Slide words</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>` };
	const pdf = (content: string, more = "") => { const parts = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>", `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> ${more} >>`, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]; let text = "%PDF-1.4\n"; const at: number[] = []; for (const [n, part] of parts.entries()) { at.push(text.length); text += `${n + 1} 0 obj\n${part}\nendobj\n`; } const start = text.length; return Buffer.from(`${text}xref\n0 6\n0000000000 65535 f \n${at.map((one) => `${String(one).padStart(10, "0")} 00000 n \n`).join("")}trailer << /Size 6 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`, "latin1"); };
	const png = (width: number, height: number, data: Buffer) => { const chunk = (type: string, body: Buffer) => { const size = Buffer.alloc(4); size.writeUInt32BE(body.length); return Buffer.concat([size, Buffer.from(type), body, Buffer.alloc(4)]); }; const head = Buffer.alloc(13); head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head[8] = 8; head[9] = 2; return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", head), chunk("IDAT", deflateSync(data)), chunk("IEND", Buffer.alloc(0))]); };
	const text = (ext: string, words: string): Kind => ({ ext, bytes: Buffer.from(words) });
	const cells = Array.from({ length: 30 }, (_, row) => `<row r="${row + 1}"><c r="A${row + 1}"><v>${row}</v></c><c r="B${row + 1}" t="inlineStr"><is><t>words</t></is></c></row>`).join("");
	return [
		text("txt", "Plain words\n"), text("md", "# Title\n\n| a | b |\n|---|---|\n| 1 | 2 |\n"), text("csv", "a;b\n1;2\n"), text("json", "{\"a\":[1,2,{\"b\":null}]}"), text("html", "<!doctype html><p>Words<script>1</script>"), text("svg", "<svg xmlns=\"http://www.w3.org/2000/svg\"><script>1</script><rect width=\"9\" height=\"9\"/></svg>"), text("ics", "BEGIN:VCALENDAR\nBEGIN:VEVENT\nDTSTART:20261224T100000Z\nSUMMARY:Words\nEND:VEVENT\nEND:VCALENDAR\n"), text("eml", "From: a@b.test\nTo: c@d.test\nSubject: =?utf-8?B?8J+RjQ==?=\nContent-Type: multipart/mixed; boundary=x\n\n--x\n\nwords\n--x--\n"), text("rtf", "{\\rtf1 words}"), text("xml", "<a><b/></a>"), text("py", "print(1)\n"),
		{ ext: "txt", bytes: Buffer.from("\ufeffwords", "utf16le") }, { ext: "txt", bytes: Buffer.from([0xe4, 0xf6, 0xfc, 0x0a]) }, { ext: "md", bytes: Buffer.from("x".repeat(8_000_000)) }, { ext: "csv", bytes: Buffer.from("a,\"b\nc\",d\n".repeat(200_000)) }, { ext: "json", bytes: Buffer.from("[".repeat(200_000)) },
		{ ext: "docx", bytes: await zipOf(word("<w:p><w:r><w:t>Some words</w:t></w:r></w:p>")) }, { ext: "docx", bytes: await zipOf(word("<w:p><w:r><w:t>words and more words</w:t></w:r></w:p>".repeat(20_000))) }, { ext: "docx", bytes: await zipOf(word("<w:tbl><w:tr><w:tc>".repeat(2_000))) },
		{ ext: "xlsx", bytes: await zipOf(sheet(cells)) }, { ext: "xlsx", bytes: await zipOf(sheet(`<row r="1048576"><c r="XFD1048576"><v>1</v></c></row><row r="1"><c r="A1"><v>1</v></c></row>`)) }, { ext: "xlsx", bytes: await zipOf({ ...sheet(cells), "xl/sharedStrings.xml": Buffer.alloc(60_000_000, 0x20) }, 9) },
		{ ext: "pptx", bytes: await zipOf(slides) }, { ext: "zip", bytes: await zipOf({ "../../out.txt": "x", "a/b.txt": "words" }) }, { ext: "zip", bytes: await zipOf({ "big.txt": Buffer.alloc(80_000_000) }, 9) },
		{ ext: "pdf", bytes: pdf("BT /F1 12 Tf 20 200 Td (Some words) Tj ET") }, { ext: "pdf", bytes: pdf("BT /F1 12 Tf (x) Tj ET ".repeat(40_000)) }, { ext: "pdf", bytes: pdf("q ".repeat(3_000), "/Rotate 7") },
		{ ext: "png", bytes: png(2, 2, Buffer.alloc(14)) }, { ext: "png", bytes: png(60_000, 60_000, Buffer.alloc(100)) }, { ext: "jpg", bytes: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9]) }, { ext: "gif", bytes: Buffer.from("GIF89a\u0001\u0000\u0001\u0000\u0000\u0000\u0000;", "latin1") }, { ext: "webp", bytes: Buffer.from("RIFF\u0010\u0000\u0000\u0000WEBPVP8 ", "latin1") }, { ext: "heic", bytes: Buffer.from("\u0000\u0000\u0000\u0018ftypheic", "latin1") },
		{ ext: "mp3", bytes: Buffer.from("ID3\u0004\u0000\u0000", "latin1") }, { ext: "exe", bytes: Buffer.from("MZ\u0090\u0000", "latin1") }, { ext: "", bytes: Buffer.from("no kind at all") }, { ext: "gz", bytes: Buffer.from([0x1f, 0x8b, 8, 0]) },
	];
}

const NAMES = ["report", "\u6587".repeat(150), "👍".repeat(120), "a".repeat(240), "a".repeat(300), "../../../up", "..", ".", ".hidden", "with space", "ü👍", "a/b", "a\\b", "C:\\x", "con", "nul", "%2e%2e%2f", "%", "x\ny", "x\u0000y", "x.tar", "-rf", "$(x)", "\u202egnp", " lead", "trail. ", "?", "*", "#a", "a;b", "e\u0301"];

export async function fuzzUploads(server: FuzzServer, seed: string, seconds: number, share = 0.6): Promise<{ files: number; asked: number; finds: string[]; slow: string[]; most: number }> {
	const finds: string[] = [], told = new Set<string>(), slow: string[] = [];
	const whole = await wholeFiles();
	const rooms = (JSON.parse((await server.ask("GET", "/api/persistent-agents")).text) as Array<{ id: string }>).slice(0, 4).map(({ id }) => id);
	const outside = () => fs.readdirSync(server.home, { recursive: true }).map(String).filter((file) => !/personalized-agents\/[^/]+\/|\/logs?\/|cache/.test(file)).sort();
	const before = new Set(outside());
	const until = Date.now() + seconds * 1_000;
	let files = 0, asked = 0, most = 0;
	const find = (what: string) => { const key = what.replace(/\d+/g, "N").slice(0, 90); if (!told.has(key)) { told.add(key); finds.push(what); } };
	const lane = async (which: number) => {
		const random: Random = seeded(`${seed}/uploads/${which}`);
		while (Date.now() < until && server.alive()) {
			const one = random.pick(whole), at = `/api/persistent-agents/${rooms[which]!}`;
			const [bytes, how] = random.chance(share) ? damage(random, one.bytes) : [one.bytes, "whole"];
			const ext = random.chance(0.15) ? random.pick(whole).ext : one.ext;
			const filename = `${random.pick(NAMES)}${ext ? `.${random.chance(0.1) ? ext.toUpperCase() : ext}` : ""}`;
			const label = `${JSON.stringify(filename.slice(0, 60))} (${one.ext || "no kind"} of ${one.bytes.length}, ${how})`;
			const ask = async (method: string, route: string, body?: unknown) => {
				const answer = await server.ask(method, route, body, { timeoutMs: 45_000 });
				asked += 1;
				if (answer.status >= 500 && answer.status !== 503 || answer.status === 0 && server.alive()) find(`${label}: ${method} ${route.slice(at.length).slice(0, 60)} answered ${answer.status} after ${Math.round(answer.ms)} ms: ${answer.text.slice(0, 200)}`);
				if (answer.ms > 3_000) slow.push(`${Math.round(answer.ms)} ms ${label} ${method} ${route.slice(at.length).slice(0, 40)}`);
				return answer;
			};
			const landed = await ask("POST", `${at}/files`, { filename, contentBase64: bytes.toString("base64") });
			files += 1;
			if (landed.status >= 300) continue;
			let name: string;
			try { name = (JSON.parse(landed.text) as { name: string }).name; } catch { find(`${label}: the answer is no JSON: ${landed.text.slice(0, 100)}`); continue; }
			const own = `${at}/files/${encodeURIComponent(name)}`;
			const list = await ask("GET", `${at}/files`);
			if (list.status === 200 && !list.text.includes(JSON.stringify(name))) find(`${label}: kept as ${JSON.stringify(name)}, which the list of files doesn't show`);
			const folder = path.join(server.home, ".exxperts", "app", "personalized-agents", at.split("/").pop()!, "files");
			const disk = path.resolve(folder, name);
			if (path.dirname(disk) !== folder) find(`${label}: kept under a name that leads out of the folder: ${name}`);
			else if (fs.existsSync(disk) && !fs.readFileSync(disk).equals(bytes)) find(`${label}: the bytes kept differ`);
			await Promise.all([ask("GET", own), ask("GET", `${own}/view`), ask("GET", `${own}/peek`)]);
			if (random.chance(0.3)) await ask("POST", `${own}/rename`, { newName: `${random.pick([...NAMES, ...ODD_TEXTS])}.${random.pick(whole).ext}` });
			else if (random.chance(0.85)) { const gone = await ask("POST", `${own}/delete`, {}); if (random.chance(0.3) && gone.status === 200) await ask("POST", `${own}/delete/undo`, { token: (JSON.parse(gone.text) as { token?: string }).token }); }
			most = Math.max(most, server.memory());
		}
	};
	await Promise.all([0, 1, 2].map(lane));
	if (!server.alive()) finds.push(`THE SERVER ENDED ${server.log().slice(-1_500)}`);
	// A task whose time came meanwhile keeps its run there.
	const now = outside().filter((file) => !before.has(file) && !file.includes("app/background-runs") && !/\.(json|jsonl|lock|log|pid|sqlite|db)(\W|$)/.test(file));
	if (now.length) finds.push(`new files outside the rooms: ${now.slice(0, 6).join(", ")}`);
	return { files, asked, finds, slow, most };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
	const [seed = "1", seconds = "50"] = process.argv.slice(2);
	const made = process.env.FUZZ_HOME ?? path.join(os.tmpdir(), "exxperts-fuzz-made");
	if (!fs.existsSync(path.join(made, ".made-in"))) await makeFuzzHome(made);
	const model = await startFuzzModel(seed, 0);
	const server = await startFuzzServer(copyFuzzHome(made, path.join(os.tmpdir(), `exxperts-fuzz-uploads-${seed}`), model.port));
	const { files, asked, finds, slow, most } = await fuzzUploads(server, seed, Number(seconds));
	console.log(`seed ${seed}: ${files} files, ${asked} requests, at most ${Math.round(most)} MB`);
	for (const line of slow.slice(0, 12)) console.log("SLOW", line);
	for (const find of finds) console.log("FIND", find.slice(0, 1_800));
	console.log("--- error lines");
	for (const line of new Set(server.errors().map((each) => each.replace(/"(time|pid|reqId|hostname)":("[^"]*"|\d+),?/g, "").slice(0, 700)))) console.log(line);
	await server.stop();
	model.close();
	process.exit(0);
}
