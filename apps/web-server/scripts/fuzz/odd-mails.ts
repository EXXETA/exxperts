// Mails as programs of all ages write them, read by the mail program over IMAP as a room reads them: odd alphabets,
// parts in parts, slips in their HTML, thousands of recipients, attachments with odd names, whole and cut short.
// Each mail holds sentences a person sees in a mail program; reading it must give them all, or say that something is cut.
//
//   npx tsx scripts/fuzz/odd-mails.ts [seed] [seconds]     (DIR=<folder> reads the real .eml files there instead)
//
// The stand-in takes mails as UTF-8 only, so an older alphabet's bytes go in base64 or quoted-printable, never bare.
//
// What counts as a find: a sentence that is gone without a word, a refusal in the program's own error words, no answer
// within 20 seconds, a program that ended.
import fs from "node:fs";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import iconv from "iconv-lite";
import { startMailStandIn } from "../everyday-mail-stand-in.mjs";
import { ODD_TEXTS, seeded } from "./fuzz-random.js";

const [seed = "2650", seconds = "60"] = process.argv.slice(2);
const random = seeded(`${seed}/mails`), ADDRESS = "anna.becker@example.com", PASSWORD = "made-up-password";
const program = path.resolve(import.meta.dirname, "..", "..", "src", "everyday-apps", "mail-program.mjs");
const latin = (bytes: Buffer) => bytes.toString("latin1"), CR = "\r\n";
let made = 0;
/** A sentence nobody else writes. */
const sentence = (words = "Your visit is on 3 March at") => `${words} ${(made += 1)}:${String(random.int(60)).padStart(2, "0")}.`;

interface Mail { what: string; raw: string; holds: string[] }
const head = (more: string[] = []) => [`From: Ben Example <ben@example.org>`, `To: ${ADDRESS}`, `Subject: Mail ${made}`, `Date: ${new Date().toUTCString().replace("GMT", "+0000")}`, `Message-ID: <m${made}.${seed}@example.org>`, "MIME-Version: 1.0", ...more].join(CR);
const qp = (bytes: Buffer) => [...bytes].map((byte) => (byte === 10 ? "\r\n" : (byte > 32 && byte < 127 && byte !== 61) || byte === 32 ? String.fromCharCode(byte) : `=${byte.toString(16).toUpperCase().padStart(2, "0")}`)).join("").replace(/([^\r\n]{70})(?=[^\r\n])(?!(?<==.)|(?<==)..)/g, "$1=\r\n");
const b64 = (bytes: Buffer) => bytes.toString("base64").replace(/.{76}/g, "$&\r\n");
const part = (type: string, bytes: Buffer, how: string, more = "") => `Content-Type: ${type}${CR}Content-Transfer-Encoding: ${how}${more}${CR}${CR}${how.toLowerCase().startsWith("b") ? b64(bytes) : how.toLowerCase().startsWith("q") ? qp(bytes) : latin(bytes)}`;
const multi = (kind: string, parts: string[], { bound = `b${random.int(1e9)}`, end = true } = {}) => `Content-Type: multipart/${kind}; boundary="${bound}"${CR}${CR}${parts.map((each) => `--${bound}${CR}${each}${CR}`).join("")}${end ? `--${bound}--${CR}` : ""}`;
const text = (words: string, how = "base64") => part("text/plain; charset=utf-8", Buffer.from(words), how), html = (words: string, how = "base64") => part("text/html; charset=utf-8", Buffer.from(words), how);
const file = (name: string, bytes = Buffer.from("bytes"), type = "application/octet-stream") => part(type, bytes, "base64", `${CR}Content-Disposition: attachment; ${name}`);

const CHARSETS: [string, string, string][] = [["iso-2022-jp", "", "予定は三月三日です"], ["shift_jis", "shiftjis", "予定は三月三日です"], ["windows-31j", "shiftjis", "予定は三月三日です"], ["cp932", "shiftjis", "予定は三月三日です"], ["euc-jp", "eucjp", "予定は三月三日です"], ["gb2312", "gbk", "会议在三月三日"], ["gb18030", "gb18030", "会议在三月三日"], ["x-gbk", "gbk", "会议在三月三日"], ["big5", "big5", "會議在三月三日"], ["ks_c_5601-1987", "euckr", "회의는 삼월 삼일"], ["cp949", "euckr", "회의는 삼월 삼일"], ["koi8-r", "koi8-r", "Встреча третьего марта"], ["windows-1251", "win1251", "Встреча третьего марта"], ["cp1251", "win1251", "Встреча третьего марта"], ["iso-8859-5", "iso88595", "Встреча третьего марта"], ["cp866", "cp866", "Встреча третьего марта"], ["iso-8859-7", "iso88597", "Η συνάντηση είναι"], ["windows-1255", "win1255", "הפגישה בשלישי"], ["iso-8859-8-i", "iso88598", "הפגישה בשלישי"], ["windows-1256", "win1256", "الاجتماع في الثالث"], ["iso-8859-2", "iso88592", "Schůzka je třetího března"], ["windows-1252", "win1252", "Das Gespräch kostet 40 €"], ["cp1252", "win1252", "Das Gespräch kostet 40 €"], ["iso-8859-1", "latin1", "Das Gespräch für Käthe"], ["latin1", "latin1", "Das Gespräch für Käthe"], ["iso-8859-15", "iso885915", "Das Gespräch kostet 40 €"], ["macintosh", "macintosh", "Das Gespräch für Käthe"], ["x-mac-roman", "macintosh", "Das Gespräch für Käthe"], ["cp850", "cp850", "Das Gespräch für Käthe"], ["utf-7", "utf7", "Das Gespräch für Käthe"], ["utf-16le", "utf16le", "Das Gespräch für Käthe"], ["utf8", "utf8", "Das Gespräch für Käthe"], ["UTF_8", "utf8", "Das Gespräch für Käthe"], ["unicode-1-1-utf-8", "utf8", "Das Gespräch für Käthe"], ["unknown-8bit", "win1252", "Das Gespräch für Käthe"], ["x-unknown", "utf8", "Das Gespräch für Käthe"], ["us-ascii", "utf8", "Das Gespräch für Käthe"], ["ansi_x3.110-1983", "win1252", "Das Gespräch für Käthe"], ["", "win1252", "Das Gespräch für Käthe"], ["", "utf8", "Встреча третьего марта"], ["tis-620", "tis620", "การประชุมวันที่สาม"]];
const HTMLS: [string, (words: string) => string][] = [
	["white on bgcolor without #", (w) => `<table><tr><td bgcolor="003366"><font color="#ffffff">${w}</font></td></tr></table>`],
	["white on a named dark colour", (w) => `<table><tr><td style="background-color:${random.pick(["navy", "darkblue", "maroon", "teal", "purple", "darkslategray", "crimson", "orange"])}"><span style="color:#fff">${w}</span></td></tr></table>`],
	["white on hsl", (w) => `<div style="background:hsl(210, 100%, 20%);color:white">${w}</div>`],
	["a quote too many in a tag", (w) => `<p style="color:#333333"">${w}</p>`],
	["450 tags left open", (w) => `${random.pick(["<font size=\"2\">", "<span>", "<div>", "<b>"]).repeat(450)}${w}`],
	["an answer 220 quotes deep", (w) => `<p>Yes.</p>${"<blockquote type=\"cite\"><div>".repeat(220)}${w}${"</div></blockquote>".repeat(220)}`],
	["an empty comment", (w) => `<!-->${w}<!-- end -->`],
	["a cell that shortens", (w) => `<table width="100%"><tr><td style="max-width:0;width:100%">${w}</td></tr></table>`],
	["a table in a table", (w) => `${"<table><tr><td>".repeat(30)}${w}${"</td></tr></table>".repeat(30)}`],
	["no end tags", (w) => `<table><tr><td>One<td>Two<tr><td>${w}<ul><li>x<li>y`],
	["conditional comments", (w) => `<!--[if mso]><p>For Outlook only</p><![endif]--><!--[if !mso]><!--><p>${w}</p><!--<![endif]-->`],
	["a style without an end tag before the body", (w) => `<html><head><style>p{color:#000}</style></head><body><p>${w}</p></body></html>`],
	["entities", (w) => `<p>${w.replace(/ /g, "&nbsp;")}</p>`],
	["preformatted", (w) => `<pre>one\n${w}\ntwo</pre>`],
	["hidden preheader first", (w) => `<div style="display:none;max-height:0;overflow:hidden">Preheader</div><p>${w}</p>`],
	["dark page", (w) => `<body bgcolor="#000000" text="#ffffff"><p>${w}</p></body>`],
	["white text of the body on a dark table", (w) => `<body style="color:white"><table bgcolor="#222222"><tr><td>${w}</td></tr></table></body>`],
	["capitals", (w) => `<P STYLE="COLOR:RED">${w}</P>`],
	["font size in the smallest units", (w) => `<p style="font-size:.9em">${w}</p>`],
	["a textarea", (w) => `<textarea>${w}</textarea>`],
	["a button", (w) => `<button>${w}</button>`],
	["a caption", (w) => `<table><caption>${w}</caption><tr><td>x</td></tr></table>`],
	["a detail", (w) => `<details open><summary>${w}</summary></details>`],
];
const NAMES = ["Rechnung März.pdf", "../../etc/passwd", "a\\b.txt", "x".repeat(400) + ".pdf", "evil\u202egnp.exe", ".hidden", "", "con.txt", "👍.png", "Rechnung;2.pdf", "\"quoted\".pdf"];
const nameWay = (name: string) => random.pick([`filename="${name.replace(/[\\"]/g, "\\$&")}"`, `filename*=UTF-8''${encodeURIComponent(name)}`, `filename="=?UTF-8?B?${Buffer.from(name).toString("base64")}?="`, `filename*0*=UTF-8''${encodeURIComponent(name.slice(0, 5))};${CR} filename*1*=${encodeURIComponent(name.slice(5))}`, `filename=${name || "x"}`]).replace(/[^\x00-\xff]/g, "?");

const KINDS: ((random: typeof seeded extends (a: string) => infer R ? R : never) => Mail)[] = [
	() => { const [charset, code, words] = random.pick(CHARSETS), said = `${words} ${sentence("at")}`, bytes = charset === "iso-2022-jp" ? Buffer.concat([Buffer.from("\x1b$B", "latin1"), Buffer.from([...iconv.encode(words, "eucjp")].map((byte) => byte & 0x7f)), Buffer.from(`\x1b(B ${said.slice(words.length + 1)}`, "latin1")]) : iconv.encode(said, code); const how = random.pick(["base64", "quoted-printable", ...(Buffer.from(bytes.toString("utf8")).equals(bytes) ? ["8bit"] : [])]), kind = random.pick(["plain", "html"]); return { what: `${charset || "no charset"} of ${code || "jis"} as ${kind} ${how}`, raw: `${head()}${CR}${part(`text/${kind}${charset ? `; charset=${charset}` : ""}`, kind === "html" && charset !== "utf-16le" ? Buffer.concat([Buffer.from("<p>"), bytes, Buffer.from("</p>")]) : bytes, how)}`, holds: [said] }; },
	() => { const [what, of] = random.pick(HTMLS), said = sentence(), after = sentence("The end is at"); const own = random.chance(0.3); return { what: `html: ${what}${own ? ", with a plain part" : ""}`, raw: own ? `${head()}${CR}${multi("alternative", [text(`${said}\n${after}`), html(`${of(said)}<p>${after}</p>`)])}` : `${head()}${CR}${html(`${of(said)}<p class="x">${after}</p>`, random.pick(["base64", "quoted-printable"]))}`, holds: [said, after] }; },
	() => { const one = sentence(), two = sentence("Second at"), three = sentence("Third at"); return { what: "Apple Mail: words, a file, words", raw: `${head()}${CR}${multi("alternative", [text(`${one}\n${two}\n${three}`), multi("mixed", [html(`<p>${one}</p>`), file("filename=\"a.pdf\""), html(`<p>${two}</p>`), file("filename=\"b.pdf\""), html(`<p>${three}</p>`)])])}`, holds: [one, two, three] }; },
	() => { const one = sentence(), two = sentence("Second at"), deep = random.pick([3, 12, 28, 40]); let inner = text(two); for (let left = deep; left > 0; left -= 1) inner = multi("mixed", [inner]); return { what: `${deep} multiparts in one another`, raw: `${head()}${CR}${multi("mixed", [text(one), inner])}`, holds: [one, two] }; },
	() => { const many = random.pick([5, 59, 61, 90]), said = Array.from({ length: many }, (_, n) => sentence(`Part ${n} at`)); return { what: `${many} text parts`, raw: `${head()}${CR}${multi("mixed", said.map((each) => text(each)))}`, holds: said }; },
	() => { const one = sentence(), two = sentence("Forwarded at"), deep = random.pick([1, 4, 8]); let inner = `${head()}${CR}${text(two)}`; for (let left = deep; left > 1; left -= 1) inner = `${head()}${CR}${multi("mixed", [text(`Level ${left}`), `Content-Type: message/rfc822${CR}${CR}${inner}`])}`; return { what: `a mail in a mail, ${deep} deep`, raw: `${head()}${CR}${multi("mixed", [text(one), `Content-Type: message/rfc822${CR}Content-Disposition: attachment${CR}${CR}${inner}`])}`, holds: [one, two] }; },
	() => { const one = sentence(); return { what: "winmail.dat", raw: `${head()}${CR}${multi("mixed", [text(one), file("filename=\"winmail.dat\"", Buffer.concat([Buffer.from([0x78, 0x9f, 0x3e, 0x22]), Buffer.alloc(300, 7)]), "application/ms-tnef")])}`, holds: [one, "winmail.dat"] }; },
	() => { const one = sentence(), names = Array.from({ length: 1 + random.int(4) }, () => random.pick(NAMES)); return { what: `files named ${names.map((name) => name.slice(0, 20)).join(", ")}`, raw: `${head()}${CR}${multi("mixed", [text(one), ...names.map((name) => file(nameWay(name)))])}`, holds: [one] }; },
	() => { const one = sentence(), to = Array.from({ length: 5_000 }, (_, n) => `Person ${n} <p${n}@example.org>`).join(`,${CR} `); return { what: "5000 recipients", raw: `${head([`Cc: ${to}`])}${CR}${text(one)}`, holds: [one] }; },
	() => { const one = sentence(), two = sentence("Then at"); return { what: "no last boundary", raw: `${head()}${CR}${multi("mixed", [text(one), text(two)], { end: false })}`, holds: [one, two] }; },
	() => { const one = sentence(), whole = `${head()}${CR}${multi("alternative", [text(one, "8bit"), html(`<p>${one}</p>`)])}`; return { what: "cut in the last part", raw: whole.slice(0, whole.length - 60), holds: [one] }; },
	() => { const one = sentence(); return { what: "no MIME at all", raw: `From: x@example.org${CR}Subject: Old${CR}Date: ${new Date().toUTCString()}${CR}${CR}${one}`, holds: [one] }; },
	() => { const one = sentence(), long = "word ".repeat(400_000); return { what: "two million letters", raw: `${head()}${CR}${text(`${one}\n${long}`)}`, holds: [one] }; },
	() => { const one = sentence(), subject = random.pick([...ODD_TEXTS]).replace(/[\r\n\0]/g, " "); return { what: `odd headers ${JSON.stringify(subject)}`, raw: `From: ${random.pick(["", "undisclosed-recipients:;", "\"a, b\" <x@y>", "<>", "=?utf-8?q?=C3?=", "x@example.org, y@example.org", "Müller <m@example.org>"])}${CR}To: ${ADDRESS}${CR}Subject: ${latin(Buffer.from(subject))}${CR}Date: ${random.pick(["", "Mon, 99 Foo 2026 99:99:99", "1 Jan 1970 00:00", "Sat, 26 Dec 2026 10:00:00 +9999"])}${CR}Date: twice${CR}${text(one)}`, holds: [one] }; },
	() => { const one = sentence(), two = sentence("Table at"); return { what: "text/enriched and csv beside words", raw: `${head()}${CR}${multi("mixed", [text(one), part("text/enriched", Buffer.from(`<bold>${two}</bold>`), "8bit")])}`, holds: [one] }; },
	() => { const said = [sentence(), sentence("Later at")]; return { what: "flowed", raw: `${head()}${CR}${part("text/plain; charset=utf-8; format=flowed; delsp=yes", Buffer.from(`${said[0]}\r\n> quoted \r\n> on\r\n${said[1]}\r\n`), random.pick(["8bit", "quoted-printable"]))}`, holds: said }; },
	() => { const one = sentence(), two = sentence("Second at"); return { what: "two parts of one html mail in related", raw: `${head()}${CR}${multi("related", [html(`<p>${one}</p><img src="cid:a">`), part("image/png", Buffer.from("x"), "base64", `${CR}Content-ID: <a>`), html(`<p>${two}</p>`)])}`, holds: [one, two] }; },
	() => { const one = sentence(); return { what: "an odd transfer encoding", raw: `${head()}${CR}${part(random.pick(["text/plain; charset=\"utf-8", "TEXT/PLAIN;CHARSET=UTF-8;;", "text", "text/plain; charset=\"\"", "text/x-unknown"]), Buffer.from(one), random.pick(["8bit", "8 bit", "7BIT ", "x-none", "binary"]))}`, holds: [one] }; },
];

const service = await startMailStandIn({ address: ADDRESS, password: PASSWORD, uidValidity: 1700000001 });
const settings = { v: 1, address: ADDRESS, name: "Anna Becker", user: ADDRESS, password: PASSWORD, imap: { host: "127.0.0.1", port: service.imapPort, security: "none" }, smtp: { host: "127.0.0.1", port: service.smtpPort, security: "none" }, may: "read", reachDays: 0 };
let errors = "", ended = false;
const transport = new StdioClientTransport({ command: process.execPath, args: [program], env: { EXXPERTS_APP_SETTINGS: Buffer.from(JSON.stringify(settings)).toString("base64url") }, stderr: "pipe" });
transport.stderr?.on("data", (chunk) => { errors += String(chunk); });
transport.onclose = () => { ended = true; };
const client = new Client({ name: "odd-mails", version: "1.0.0" });
await client.connect(transport);
const call = async (name: string, args: Record<string, unknown>) => {
	const began = performance.now();
	try {
		const answer = await client.callTool({ name, arguments: args }, undefined, { timeout: 40_000 });
		return { text: (answer.content as { text: string }[]).map((each) => each.text).join("\n"), error: Boolean(answer.isError), ms: performance.now() - began };
	} catch (error) { return { text: String((error as Error).message), error: true, ms: performance.now() - began }; }
};
const finds = new Map<string, string>(), keep = process.env.KEEP_DIR;
const find = (key: string, what: string, raw: string) => { if (finds.has(key)) return; finds.set(key, what); console.log("FIND", key, "|", what.slice(0, 500)); if (keep) { fs.mkdirSync(keep, { recursive: true }); fs.writeFileSync(path.join(keep, `${finds.size}-${key.replace(/\W+/g, "-").slice(0, 60)}.eml`), raw, "latin1"); } };
const plain = (words: string) => words.replace(/\s+/g, " ").normalize("NFC");
const until = Date.now() + Number(seconds) * 1_000;
let read = 0;
const real = process.env.DIR ? fs.readdirSync(process.env.DIR).map((name): Mail => ({ what: name, raw: fs.readFileSync(path.join(process.env.DIR!, name), "latin1"), holds: [] })) : null;
for (; Date.now() < until && !ended; read += 1) {
	if (real && read >= real.length) break;
	const mail = real ? real[read]! : random.pick(KINDS)(random);
	try { service.addMessage({ raw: Buffer.from(mail.raw, "latin1").toString("utf8"), date: Date.now() }, "INBOX"); } catch (error) { console.log("the stand-in can't take it:", mail.what, (error as Error).message); continue; }
	const uid = service.mailbox("INBOX").at(-1)!.uid, id = `INBOX:1700000001:${uid}`;
	const answer = await call("read_mail", { id });
	const kind = mail.what.replace(/\d+/g, "N");
	if (answer.ms > 5_000) find(`slow: ${kind}`, `${Math.round(answer.ms)} ms: ${mail.what}`, mail.raw);
	if (answer.error) { find(`refused: ${kind}`, `${mail.what}: ${answer.text.slice(0, 300)}`, mail.raw); continue; }
	let all = answer.text;
	for (let more = /from_character (\d+)/.exec(answer.text), pages = 0; more && pages < 4; pages += 1) { const next = await call("read_mail", { id, from_character: Number(more[1]) }); all += next.text; more = /from_character (\d+)/.exec(next.text); }
	const seen = plain(all), told = /far longer than this|Cut here/.test(all), gone = mail.holds.filter((each) => !seen.includes(plain(each)));
	if (gone.length) find(`${told ? "cut and told" : "GONE"}: ${kind}`, `${mail.what}: ${gone.length} of ${mail.holds.length} sentences are missing: ${gone[0]} || it says: ${JSON.stringify(answer.text.slice(answer.text.indexOf("Subject:"), answer.text.indexOf("Subject:") + 350))}`, mail.raw);
	if (real) console.log("---", mail.what, Math.round(answer.ms), "ms\n", answer.text.slice(200, 900));
	if (/attached|Attached/.test(answer.text) && random.chance(0.3)) { const opened = await call("save_attachments", { id }); if (/undefined|TypeError|\[object|ENOENT/.test(opened.text)) find(`attachments: ${kind}`, opened.text, mail.raw); }
	if (read % 25 === 24) for (const [name, args] of [["needs_answer", { days: 3 }], ["search_mail", { from: "ben" }], ["read_conversation", { id }], ["find_person", { name: "Ben" }]] as const) { const each = await call(name, args); if (each.error || each.ms > 10_000) find(`${name}`, `${Math.round(each.ms)} ms: ${each.text.slice(0, 300)}`, ""); }
}
if (ended) console.log("FIND THE PROGRAM ENDED", errors.slice(-800));
console.log(`seed ${seed}: ${read} mails, ${finds.size} finds; errors ${JSON.stringify(errors.slice(0, 500))}`);
await client.close().catch(() => {});
await service.close();
process.exit(0);
