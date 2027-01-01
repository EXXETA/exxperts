// What a room can read behind an address besides a plain page: a PDF, a workbook to its last row, a page in older letters,
// and a page longer than one part. A server on this computer plays the site.
//
// Run: node scripts/run-smokes.mjs fetch-url-files
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import * as XLSX from "xlsx";

process.env.EXXETA_FETCH_URL_ALLOW_PRIVATE = "1";
process.env.EXXETA_FETCH_URL_BROWSER = "off";

function pdf(words: string): Buffer {
	const stream = words ? `BT /F1 12 Tf 72 720 Td (${words}) Tj ET` : "";
	const objects = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>", "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>", `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
	let body = "%PDF-1.4\n";
	const at = objects.map((object, i) => { const from = body.length; body += `${i + 1} 0 obj\n${object}\nendobj\n`; return from; });
	const xref = body.length;
	return Buffer.from(`${body}xref\n0 6\n0000000000 65535 f \n${at.map((from) => `${String(from).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`, "latin1");
}
const html = (words: string, head = "") => `<!doctype html><html><head>${head}<title>Page</title></head><body><main><h1>Page</h1><p>${words}</p></main></body></html>`;
const GERMAN = "Die Öffnungszeiten für das Schloß: täglich von 9 bis 17 Uhr, außer an Feiertagen. ".repeat(4);
const LINES = Array.from({ length: 2_000 }, (_, i) => `Row ${i} of the timetable, 08:${String(i % 60).padStart(2, "0")}`);
function workbook(sheets: Record<string, unknown[][]>, hidden: string[] = []): Buffer {
	const book = XLSX.utils.book_new();
	for (const [name, rows] of Object.entries(sheets)) XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), name);
	book.Workbook = { Sheets: Object.keys(sheets).map((name) => ({ name, Hidden: hidden.includes(name) ? 1 : 0 })) };
	return XLSX.write(book, { type: "buffer", bookType: "xlsx" });
}
const SHEET = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul"];
const NOTE = `${"A long remark. ".repeat(60)}The end of it.`;
const COSTS = Object.fromEntries(MONTHS.map((month) => [month, [["Item", "Who", "CHF"], ...Array.from({ length: 640 }, (_, i) => [`${month} item ${i + 1}`, i % 2 ? "Robin" : null, i + 1]), [], ["TOTAL", null, 205_120], [NOTE]]]));
const pages: Record<string, { type: string; body: Buffer; status?: number }> = {
	"/timetable.pdf": { type: "application/pdf", body: pdf("Tram 28 leaves at 08:15") },
	"/download?id=7": { type: "application/octet-stream", body: pdf("Tram 28 leaves at 08:15") },
	"/costs.xlsx": { type: SHEET, body: workbook(COSTS, ["Jun"]) },
	"/one.xlsx": { type: SHEET, body: workbook({ Only: [["Item", "CHF"], ["Rent", 1200]] }) },
	"/endless.xlsx": { type: SHEET, body: workbook({ Log: Array.from({ length: 80 }, (_, i) => [i, "x".repeat(32_000)]) }) },
	"/scan.pdf": { type: "application/pdf", body: pdf("") },
	"/broken.pdf": { type: "application/pdf", body: Buffer.from("%PDF-1.4\nnothing that a reader could use") },
	"/named-by-answer": { type: "text/html; charset=ISO-8859-1", body: Buffer.from(html(GERMAN), "latin1") },
	"/named-by-page": { type: "text/html", body: Buffer.from(html(GERMAN, '<meta charset="windows-1252">'), "latin1") },
	"/named-wrong": { type: "text/html; charset=utf-8", body: Buffer.from(html(GERMAN), "latin1") },
	"/named-wrong-too": { type: "text/html; charset=iso-8859-1", body: Buffer.from(html(GERMAN), "utf8") },
	"/japanese": { type: "text/html; charset=shift_jis", body: Buffer.concat([Buffer.from("<html><body><p>"), ...Array.from({ length: 60 }, () => Buffer.from([0x93, 0xfa, 0x96, 0x7b, 0x8c, 0xea])), Buffer.from("</p></body></html>")]) },
	"/long.txt": { type: "text/plain", body: Buffer.from(LINES.join("\n")) },
	"/picture.jpg": { type: "image/jpeg", body: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6]) },
};
let sentOfProgram = 0;
const site = http.createServer((request, response) => {
	if (request.url === "/program") {
		response.writeHead(200, { "content-type": "application/octet-stream" });
		const timer = setInterval(() => { sentOfProgram += 65_536; if (!response.write(Buffer.alloc(65_536, 7)) && sentOfProgram > 30e6) response.end(); }, 1);
		response.on("close", () => clearInterval(timer));
		return;
	}
	const page = pages[request.url!];
	response.writeHead(page ? 200 : 404, { "content-type": page?.type ?? "text/plain" });
	response.end(page?.body ?? "Not here");
});
await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
const { default: factory } = await import("../../../pi-package/extensions/fetch_url/index.js");
let tool: any;
factory({ registerTool: (given: any) => { tool = given; } } as any);
const read = async (path: string, more: object = {}) => {
	const { content, details, isError } = await tool.execute("t", { url: `${base}${path}`, ...more });
	return { text: content[0].text as string, details, failed: isError === true };
};
// Read to its end in parts, each going on where the last one stopped, no line halved.
const readOn = async (path: string) => {
	let from = 0, whole = "", parts = 0;
	for (; parts < 40; parts++) {
		const { text } = await read(path, from ? { from } : {});
		whole += text.slice(text.indexOf("\n\n") + 2).replace(/\n?$/, "\n");
		const next = /open the same address with from: (\d+)\./.exec(text);
		if (!next) break;
		assert.ok(Number(next[1]) > from);
		from = Number(next[1]);
	}
	return { lines: whole.trim().split("\n"), parts };
};

try {
	for (const path of ["/timetable.pdf", "/download?id=7"]) {
		const { text, details, failed } = await read(path);
		assert.ok(!failed && text.includes("Tram 28 leaves at 08:15") && text.includes(`Source: [${base}${path}]`) && text.includes("_1 page_"), `${path}: ${text}`);
		assert.equal(details.format, "pdf");
	}
	assert.match((await read("/timetable.pdf")).text, /^# timetable\.pdf\n/);
	// A workbook: every row of every sheet, each cell in its column, and never said to be whole where it isn't.
	const one = await read("/one.xlsx");
	assert.ok(one.text.endsWith("\n\nItem\tCHF\nRent\t1200") && one.details.format === "xlsx" && one.details.truncated === false, one.text);
	const costs = (await readOn("/costs.xlsx")).lines;
	assert.deepEqual(costs, MONTHS.flatMap((month) => [`[sheet ${month}${month === "Jun" ? ", hidden in the file" : ""}]`, ...COSTS[month].filter((row) => row.length > 0).map((row) => row.map((cell) => cell ?? "").join("\t"))]));
	const endless = await read("/endless.xlsx");
	assert.ok(endless.details.truncated && endless.text.includes("_(the document is longer than can be read)_"), endless.text.slice(0, 400));

	const scan = await read("/scan.pdf");
	assert.ok(scan.failed && scan.text.includes("a scan most likely"), scan.text);
	assert.ok((await read("/broken.pdf")).failed);

	for (const path of ["/named-by-answer", "/named-by-page", "/named-wrong", "/named-wrong-too"]) assert.ok((await read(path)).text.includes("Die Öffnungszeiten für das Schloß: täglich"), `${path} keeps its umlauts: ${(await read(path)).text}`);
	assert.ok((await read("/japanese")).text.includes("日本語"));

	const { lines, parts } = await readOn("/long.txt");
	assert.deepEqual(lines, LINES);
	assert.ok(parts >= 4, `${parts} parts`);
	const past = await read("/long.txt", { from: 10_000_000 });
	assert.ok(past.failed && past.text.startsWith("Nothing to read from 10000000"), past.text);
	assert.ok(!(await read("/named-by-page")).text.includes("truncated"), "a short page says nothing of parts");

	assert.ok((await read("/picture.jpg")).failed);
	const program = await read("/program");
	assert.ok(program.failed && program.text.includes("nothing else is downloaded"), program.text);
	assert.ok(sentOfProgram < 5e6, `a file no reader opens is left after its first bytes, got ${sentOfProgram}`);
	console.log("fetch-url-files-smoke: OK");
} finally {
	site.close();
	site.closeAllConnections();
}
process.exit(0);
