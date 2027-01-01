/**
 * The fonts installed on this computer, by the names a document calls them. The panel's Office engines run where no
 * font of the computer reaches them, so a slide's Aptos or Century Gothic is handed over from here. Only names are
 * kept, each beside where its face stands; a face is read when a document asks for it. Every length a font file
 * states is checked against the file before it is used: anybody can write a font.
 */
import { type FileHandle, open, readdir, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

/** The largest face handed over: the big Chinese and Japanese ones hold about 20 MB. */
const MOST_FACE_BYTES = 32 * 1024 * 1024;
const MOST_FILES = 6000;
/** A folder holds folders of fonts, Windows' downloaded Office fonts one per family, macOS' downloaded ones two deeper. */
const DEEPEST = 4;
/** How long the names stand before the folders are looked through again: a font installed meanwhile shows then. */
const LOOK_AGAIN_MS = 60_000;

type Face = {
	file: string;
	/** Where the face's own table list starts: a collection (.ttc) holds several faces. */
	at: number;
	bold: boolean;
	italic: boolean;
	weight: number;
	/** The font's maker lets no copy of it leave the computer it is installed on (OS/2 fsType, "restricted"). */
	stays: boolean;
};
/** One face's names: the family as Office lists it, the family it groups several weights under, and its full name. */
type Named = { face: Face; families: string[]; groups: string[]; full: string[]; /** The family's name in English, or in the only language the font has. */ called?: string };
type Index = { called: Map<string, Face[]>; families: Map<string, Face[]>; groups: Map<string, Face[]>; full: Map<string, Face[]> };

const folded = (name: string) => name.normalize("NFKC").trim().toLowerCase();

/**
 * Where fonts stand. macOS asks the person before a program reads another's own data, so the fonts Office keeps there
 * are left alone: the ones that come with it stand in its programs.
 */
export function fontFolders(platform = process.platform, home = os.homedir(), env = process.env): string[] {
	if (platform === "darwin") {
		const office = ["PowerPoint", "Word", "Excel"].map((name) => `/Applications/Microsoft ${name}.app/Contents/Resources/DFonts`);
		return [path.join(home, "Library/Fonts"), "/Library/Fonts", "/System/Library/Fonts", ...office, "/System/Library/AssetsV2"];
	}
	if (platform === "win32") {
		const local = env.LOCALAPPDATA || path.join(home, "AppData", "Local");
		return [path.join(env.SystemRoot || "C:\\Windows", "Fonts"), path.join(local, "Microsoft", "Windows", "Fonts"), path.join(local, "Microsoft", "FontCache", "4", "CloudFonts")];
	}
	return [path.join(home, ".local/share/fonts"), path.join(home, ".fonts"), "/usr/local/share/fonts", "/usr/share/fonts"];
}

async function fontFiles(folders: string[]): Promise<string[]> {
	const files: string[] = [];
	const look = async (folder: string, depth: number): Promise<void> => {
		const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
		for (const entry of entries) {
			if (files.length >= MOST_FILES) return;
			const whole = path.join(folder, entry.name);
			if (entry.isDirectory()) {
				// Of what macOS downloads by itself, only the fonts.
				if (depth < DEEPEST && (path.basename(folder) !== "AssetsV2" || entry.name.startsWith("com_apple_MobileAsset_Font"))) await look(whole, depth + 1);
			} else if (/\.(ttf|otf|ttc|otc)$/i.test(entry.name)) files.push(whole);
		}
	};
	for (const folder of folders) await look(folder, 0);
	return [...new Set(files)];
}

/** `length` bytes of the file at `at`, or nothing when the file is shorter. */
async function read(file: FileHandle, at: number, length: number): Promise<Buffer | undefined> {
	if (!Number.isSafeInteger(at) || at < 0 || length < 0 || length > MOST_FACE_BYTES) return undefined;
	const bytes = Buffer.alloc(length);
	const { bytesRead } = await file.read(bytes, 0, length, at);
	return bytesRead === length ? bytes : undefined;
}

type Table = { tag: string; checksum: number; at: number; length: number };

/** A face's list of tables, and its first four bytes, which say what kind of outlines it has. */
async function tablesOf(file: FileHandle, at: number): Promise<{ kind: number; tables: Table[] } | undefined> {
	const head = await read(file, at, 12);
	if (!head) return undefined;
	const kind = head.readUInt32BE(0), count = head.readUInt16BE(4);
	if ((kind !== 0x00010000 && kind !== 0x4f54544f && kind !== 0x74727565) || count === 0 || count > 128) return undefined;
	const list = await read(file, at + 12, count * 16);
	if (!list) return undefined;
	const tables = Array.from({ length: count }, (_, index) => ({
		tag: list.toString("latin1", index * 16, index * 16 + 4),
		checksum: list.readUInt32BE(index * 16 + 4),
		at: list.readUInt32BE(index * 16 + 8),
		length: list.readUInt32BE(index * 16 + 12),
	}));
	return { kind, tables };
}

/** Windows' number for it, which font makers use everywhere. */
const ENGLISH = 0x0409;

/** The names of one kind (1 family, 4 full name, 16 the family over several weights) in every language the font has. */
function namesIn(table: Buffer): { names: Map<number, string[]>; called?: string } {
	const names = new Map<number, string[]>();
	let called: string | undefined;
	if (table.length < 6) return { names };
	const count = table.readUInt16BE(2), text = table.readUInt16BE(4);
	for (let index = 0; index < count && 6 + index * 12 + 12 <= table.length; index++) {
		const at = 6 + index * 12, platform = table.readUInt16BE(at), encoding = table.readUInt16BE(at + 2), language = table.readUInt16BE(at + 4), kind = table.readUInt16BE(at + 6);
		if (kind !== 1 && kind !== 4 && kind !== 16) continue;
		const start = text + table.readUInt16BE(at + 10), end = start + table.readUInt16BE(at + 8);
		if (end > table.length) continue;
		const bytes = Buffer.from(table.subarray(start, end));
		const wide = platform === 0 || platform === 3;
		// The Mac's own encodings beyond the Roman one repeat names the wide ones hold too.
		if (!wide && !(platform === 1 && encoding === 0)) continue;
		if (wide && bytes.length % 2) continue;
		const name = wide ? bytes.swap16().toString("utf16le") : bytes.toString("latin1");
		if (!name.trim()) continue;
		if (kind === 1 && (called === undefined || (platform === 3 && language === ENGLISH))) called = name.trim();
		names.set(kind, [...(names.get(kind) ?? []), name]);
	}
	return { names, called };
}

async function facesIn(where: string): Promise<Named[]> {
	const file = await open(where, "r").catch(() => undefined);
	if (!file) return [];
	try {
		const head = await read(file, 0, 12);
		if (!head) return [];
		let starts = [0];
		if (head.toString("latin1", 0, 4) === "ttcf") {
			const count = Math.min(head.readUInt32BE(8), 128), list = await read(file, 12, count * 4);
			starts = list ? Array.from({ length: count }, (_, index) => list.readUInt32BE(index * 4)) : [];
		}
		const found: Named[] = [];
		for (const at of starts) {
			const tables = (await tablesOf(file, at))?.tables;
			const table = async (tag: string, most: number) => {
				const entry = tables?.find((one) => one.tag === tag);
				return entry && entry.length <= most ? read(file, entry.at, entry.length) : undefined;
			};
			const name = await table("name", 1024 * 1024);
			if (!name) continue;
			const { names, called } = namesIn(name), os2 = await table("OS/2", 1024), style = os2 && os2.length >= 64 ? os2.readUInt16BE(62) : 0;
			const mac = await table("head", 1024), macStyle = mac && mac.length >= 46 ? mac.readUInt16BE(44) : 0;
			found.push({
				face: {
					file: where,
					at,
					bold: (style & 32) !== 0 || (macStyle & 1) !== 0,
					italic: (style & 1) !== 0 || (macStyle & 2) !== 0,
					weight: os2 && os2.length >= 6 ? os2.readUInt16BE(4) : 400,
					stays: !!os2 && os2.length >= 10 && (os2.readUInt16BE(8) & 0xf) === 2,
				},
				families: names.get(1) ?? [],
				groups: names.get(16) ?? [],
				full: names.get(4) ?? [],
				called,
			});
		}
		return found;
	} catch {
		return [];
	} finally {
		await file.close().catch(() => {});
	}
}

async function look(folders: string[]): Promise<Index> {
	const index: Index = { called: new Map(), families: new Map(), groups: new Map(), full: new Map() };
	const add = (names: Map<string, Face[]>, name: string, face: Face) => {
		const key = folded(name), faces = names.get(key) ?? [];
		if (!faces.includes(face)) names.set(key, [...faces, face]);
	};
	const files = await fontFiles(folders);
	// Eight at a time: a computer with a thousand fonts answers within a moment, and the disk is not swamped.
	const read = files.map(() => [] as Named[]);
	let next = 0;
	await Promise.all(Array.from({ length: 8 }, async () => {
		for (let at = next++; at < files.length; at = next++) read[at] = await facesIn(files[at]!);
	}));
	for (const { face, families, groups, full, called } of read.flat()) {
		// macOS keeps its own under a name with a point in front, and shows them nowhere either.
		if (called && !/^[.@]/.test(called)) index.called.set(called, [...(index.called.get(called) ?? []), face]);
		for (const name of families) add(index.families, name, face);
		for (const name of groups) add(index.groups, name, face);
		for (const name of full) add(index.full, name, face);
	}
	return index;
}

/** What `folders` hold, looked through on the first question and again once that is a minute old. */
export function computerFonts(folders = fontFolders()) {
	let known: { index: Promise<Index>; at: number } | undefined;
	const index = () => {
		if (!known || Date.now() - known.at > LOOK_AGAIN_MS) known = { index: look(folders), at: Date.now() };
		return known.index;
	};
	/** The face of exactly this style: a family without it has none, and the page slants or emboldens the one it has. */
	const find = async (family: string, bold: boolean, italic: boolean): Promise<Face | undefined> => {
		const { families, groups, full } = await index(), key = folded(family);
		const styled = (faces: Face[] | undefined) => faces?.find((face) => face.bold === bold && face.italic === italic);
		const wanted = bold ? 700 : 400;
		// A family over several weights calls only its own two "regular" and "bold"; the others go by their full names.
		const grouped = groups.get(key)?.filter((face) => face.italic === italic && Math.abs(face.weight - wanted) < 100);
		return styled(families.get(key)) ?? grouped?.sort((a, b) => Math.abs(a.weight - wanted) - Math.abs(b.weight - wanted))[0] ?? (bold || italic ? undefined : full.get(key)?.[0]);
	};
	return {
		/** Every family by its name, as a program lists them. `leaves`: for another device, where a font may be forbidden. */
		families: async (leaves: boolean): Promise<string[]> => [...(await index()).called].filter(([, faces]) => !leaves || faces.some((face) => !face.stays)).map(([name]) => name).sort((a, b) => a.localeCompare(b, "en", { sensitivity: "base" })),
		/** One face as a font file of its own. `leaves`: it goes to another device, which a font may forbid. */
		face: async (family: string, bold: boolean, italic: boolean, leaves: boolean): Promise<Buffer | undefined> => {
			const face = await find(family, bold, italic);
			return face && !(leaves && face.stays) ? alone(face) : undefined;
		},
	};
}

/** A face by itself: a collection's faces share their tables, and the engines read one face. */
async function alone(face: Face): Promise<Buffer | undefined> {
	const file = await open(face.file, "r").catch(() => undefined);
	if (!file) return undefined;
	try {
		if (face.at === 0) {
			const { size } = await stat(face.file);
			if (size <= MOST_FACE_BYTES && (await tablesOf(file, 0))) return await read(file, 0, size);
		}
		const read0 = await tablesOf(file, face.at);
		if (!read0) return undefined;
		const { kind, tables } = read0, start = 12 + tables.length * 16;
		const padded = (length: number) => (length + 3) & ~3;
		const whole = tables.reduce((sum, table) => sum + table.length + 3, start);
		if (whole > MOST_FACE_BYTES) return undefined;
		const head = Buffer.alloc(start), parts: Buffer[] = [head];
		const power = 2 ** Math.floor(Math.log2(tables.length));
		head.writeUInt32BE(kind, 0);
		head.writeUInt16BE(tables.length, 4);
		head.writeUInt16BE(power * 16, 6);
		head.writeUInt16BE(Math.log2(power), 8);
		head.writeUInt16BE((tables.length - power) * 16, 10);
		let at = start;
		for (const [index, table] of tables.entries()) {
			const bytes = await read(file, table.at, table.length);
			if (!bytes) return undefined;
			head.write(table.tag, 12 + index * 16, "latin1");
			head.writeUInt32BE(table.checksum, 16 + index * 16);
			head.writeUInt32BE(at, 20 + index * 16);
			head.writeUInt32BE(table.length, 24 + index * 16);
			parts.push(bytes, Buffer.alloc(padded(table.length) - table.length));
			at += padded(table.length);
		}
		return Buffer.concat(parts);
	} catch {
		return undefined;
	} finally {
		await file.close().catch(() => {});
	}
}
