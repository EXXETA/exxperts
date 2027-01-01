// The fonts documents are drawn with, without a page: what is found among a computer's fonts by the names a document
// uses, in single files and in collections, in each style and never a wrong one (row 1); a font installed meanwhile
// (row 2); damaged files, and one whose maker lets no copy leave the computer (row 3); the route: nothing for a font
// the computer lacks, no name, no place of a file told, nothing on a shared server (row 4); the fonts a file carries,
// plain, scrambled and packed, and damaged ones refused (row 5).
// Offline. Run: npm run smokes -- computer-fonts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { computerFonts, fontFolders } from "../src/computer-fonts.js";
import { embeddedOpenType } from "../../web-ui/src/components/file-previews/office/embedded-fonts.js";
import { blockCollection, blockFont, embeddedFont, PACKED_BLOCKS } from "./font-stand-ins.js";
import { baseUrl, startRoomStateServer, stopRoomStateServer, tempHome } from "./room-state-setup.js";
import { authedFetch } from "./smoke-server-process.js";

const failures: string[] = [];
async function row(name: string, body: () => Promise<void>): Promise<void> {
	try {
		await body();
		console.log(`  ok   ${name}`);
	} catch (error) {
		failures.push(name);
		console.log(`  FAIL ${name}: ${(error as Error).message}`);
	}
}
function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}
/** The names a font file carries, read as text: enough to tell which face came. */
const says = (font: Buffer | undefined, name: string) => !!font?.includes(Buffer.from(name, "utf16le").swap16());

const folder = fs.mkdtempSync(path.join(os.tmpdir(), "exx-computer-fonts-"));
let error: unknown;
try {
	console.log("computer fonts smoke");
	const put = (name: string, bytes: Buffer, to = folder) => {
		fs.mkdirSync(path.dirname(path.join(to, name)), { recursive: true });
		fs.writeFileSync(path.join(to, name), bytes);
	};
	put("harbour.ttf", blockFont({ family: "Harbour Sans" }));
	put("Harbour Bold/harbour-b.TTF", blockFont({ family: "Harbour Sans", style: "Bold" }));
	put("harbour-light.ttf", blockFont({ family: "Harbour Sans Light", group: "Harbour Sans", weight: 300 }));
	put("pair.ttc", blockCollection([{ family: "Pier One" }, { family: "Pier Two", style: "Italic" }]));
	put("groups.ttc", blockCollection([{ family: "Quay Book", group: "Quay", weight: 400 }, { family: "Quay Heavy", group: "Quay", weight: 700 }]));
	put("kept.ttf", blockFont({ family: "Kept Here", restricted: true }));

	await row("1 a font is found by the name a document gives it, in any case, in a file of its own or in a collection, and only in the style it has", async () => {
		const fonts = computerFonts([folder, path.join(folder, "none")]);
		assert((await fonts.face("harbour sans", false, false, false))?.equals(blockFont({ family: "Harbour Sans" })), "a single file comes as it is");
		assert(says(await fonts.face("Harbour Sans", true, false, false), "Harbour Sans Bold"), "its bold one, from a folder inside");
		assert((await fonts.face("Harbour Sans", false, true, false)) === undefined, "no slanted one: none is given for another");
		assert(says(await fonts.face("Harbour Sans Light", false, false, false), "Harbour Sans Light"), "a weight listed as a family of its own");
		const second = await fonts.face("Pier Two", false, true, false);
		assert(second?.readUInt32BE(0) === 0x00010000 && says(second, "Pier Two Italic") && !says(second, "Pier One"), "one face of a collection, alone");
		assert(says(await fonts.face("Quay", false, false, false), "Quay Book") && says(await fonts.face("Quay", true, false, false), "Quay Heavy"), "a family over several weights gives its regular and its bold");
		assert((await fonts.face("Nowhere", false, false, false)) === undefined, "a font the computer lacks");
	});

	await row("2 a font installed meanwhile is found once the names are a minute old", async () => {
		const real = Date.now;
		try {
			const fonts = computerFonts([folder]);
			await fonts.face("New Here", false, false, false);
			put("new.ttf", blockFont({ family: "New Here" }));
			assert((await fonts.face("New Here", false, false, false)) === undefined, "within the minute the names stand");
			Date.now = () => real() + 61_000;
			assert(await fonts.face("New Here", false, false, false), "after it the new font is there");
		} finally {
			Date.now = real;
		}
	});

	await row("3 damaged font files are passed over, whatever they say of themselves; a font its maker keeps to one computer goes to no other device", async () => {
		const damaged = fs.mkdtempSync(path.join(os.tmpdir(), "exx-damaged-fonts-"));
		try {
			const good = blockFont({ family: "Good One" }), wild = Buffer.from(blockFont({ family: "Wild One" }));
			for (let at = 12; at < 12 + 10 * 16; at += 16) wild.writeUInt32BE(0xfffffff0, at + 12);
			const many = Buffer.from(blockCollection([{ family: "Many One" }]));
			many.writeUInt32BE(0xffffffff, 8);
			for (const [name, bytes] of Object.entries({ "empty.ttf": Buffer.alloc(0), "short.ttf": good.subarray(0, 200), "wild.ttf": wild, "many.ttc": many, "text.ttf": Buffer.from("not a font at all, only words"), "good.ttf": good })) put(name, bytes, damaged);
			const fonts = computerFonts([damaged]);
			assert(await fonts.face("Good One", false, false, false), "the good one beside them is found");
			assert((await fonts.face("Wild One", false, false, false)) === undefined, "one whose tables reach past its end is none");
		} finally {
			fs.rmSync(damaged, { recursive: true, force: true });
		}
		const fonts = computerFonts([folder]);
		assert(await fonts.face("Kept Here", false, false, false), "at the computer it is used");
		assert((await fonts.face("Kept Here", false, false, true)) === undefined && (await fonts.face("Harbour Sans", false, false, true)), "another device gets the others, not this one");
		assert(!fontFolders("darwin", "/Users/x", {}).some((each) => each.includes("Group Containers")), "macOS asks before a program reads another's data: Office's own is left alone");
	});

	await row("4 the routes list the names and give a font by its name, say nothing of one the computer lacks, and want a name", async () => {
		// Where Windows looks for a person's own fonts, for the server too.
		process.env.LOCALAPPDATA = path.join(tempHome, "AppData", "Local");
		const place = fontFolders(process.platform, tempHome).find((each) => each.startsWith(tempHome))!;
		put("route.ttf", blockFont({ family: "Route Sans" }), place);
		await startRoomStateServer();
		const ask = (query: string) => authedFetch(`${baseUrl}/api/computer-fonts/face?${query}`);
		const found = await ask("family=Route%20Sans&bold=0&italic=0");
		assert(found.status === 200 && Buffer.from(await found.arrayBuffer()).equals(blockFont({ family: "Route Sans" })), `the font comes: ${found.status}`);
		assert(found.headers.get("x-content-type-options") === "nosniff" && !JSON.stringify([...found.headers]).includes(tempHome), "nothing says where it stands");
		const none = await ask("family=..%2F..%2Froute.ttf");
		assert(none.status === 204 && (await none.text()) === "", `a path is only a name nobody has: ${none.status}`);
		assert((await ask("bold=1")).status === 400 && (await ask(`family=${"x".repeat(300)}`)).status === 400, "without a name, or with an endless one, it refuses");
		const named = await authedFetch(`${baseUrl}/api/computer-fonts`), told = await named.text(), list = JSON.parse(told) as { families: string[]; here: boolean };
		assert(named.status === 200 && list.here && list.families.includes("Route Sans") && !told.includes(tempHome), `the names come, and nothing of where they stand: ${told.slice(0, 200)}`);
	});

	await row("5 the fonts a file carries are read plain, scrambled and packed; damaged ones are none, and never hold the page up", async () => {
		const font = blockFont({ family: "Carried" });
		assert(Buffer.from(embeddedOpenType(embeddedFont(font))!).equals(font), "a scrambled one comes back as it was");
		assert(Buffer.from(embeddedOpenType(font)!).equals(font), "one put in without its header is taken as it is");
		const packed = Buffer.from(embeddedOpenType(embeddedFont(PACKED_BLOCKS, true))!), plain = blockFont({ family: "Blocks Packed" });
		const table = (bytes: Buffer, tag: string) => {
			const at = Array.from({ length: bytes.readUInt16BE(4) }, (_, index) => 12 + index * 16).find((entry) => bytes.toString("latin1", entry, entry + 4) === tag)!;
			return bytes.subarray(bytes.readUInt32BE(at + 8), bytes.readUInt32BE(at + 8) + bytes.readUInt32BE(at + 12));
		};
		for (const tag of ["cmap", "hmtx", "name", "OS/2", "maxp"]) assert(table(packed, tag).equals(table(plain, tag)), `${tag} comes back as it was`);
		// Outlines: the same boxes and ends, in the same places; the points may be written in fewer bytes.
		const outlines = (bytes: Buffer) => Array.from({ length: 5 }, (_, glyph) => { const loca = table(bytes, "loca"), glyf = table(bytes, "glyf"), from = loca.readUInt32BE(glyph * 4), to = loca.readUInt32BE(glyph * 4 + 4); return to > from ? glyf.toString("hex", from, from + 10) : ""; });
		assert(JSON.stringify(outlines(packed)) === JSON.stringify(outlines(plain)), `every letter has its outline: ${outlines(packed)} / ${outlines(plain)}`);
		const started = performance.now();
		let seed = 11;
		const next = (below: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % below;
		for (let round = 0; round < 400; round++) {
			const bytes = Buffer.from(embeddedFont(PACKED_BLOCKS, true));
			for (let count = 0; count < 3; count++) bytes[next(bytes.length)] = next(256);
			const read = embeddedOpenType(bytes);
			assert(read === undefined || read.byteLength >= 12, "a font or none");
		}
		assert(embeddedOpenType(new Uint8Array(10)) === undefined && embeddedOpenType(embeddedFont(PACKED_BLOCKS.subarray(0, 300), true)) === undefined, "a cut one is none");
		assert(performance.now() - started < 20_000, "none holds the page up");
	});
} catch (caught) {
	error = caught;
	failures.push(`setup: ${(caught as Error).message}`);
} finally {
	fs.rmSync(folder, { recursive: true, force: true });
	await stopRoomStateServer(error);
}
if (failures.length > 0) {
	console.error(`computer fonts smoke: FAIL (${failures.length}): ${failures.join("; ")}`);
	process.exit(1);
}
console.log("computer fonts smoke: PASS");
