// The fonts a presentation carries itself ("Embed fonts in the file"): its slides then look the same on a computer or
// phone that lacks them. Each is an Embedded OpenType file: a header, then the font, plain or packed (mtx-font.ts).
import type JSZip from "jszip";
import { SaxesParser } from "saxes";
import { unpackMtxFont } from "./mtx-font";
import type { FontStyle } from "./slide-text";

/** The most bytes of one font, and of all a file's fonts together, that are read. */
const MOST_FONT_BYTES = 16 * 1024 * 1024;
const MOST_ALL_BYTES = 48 * 1024 * 1024;

const STYLES: Record<string, FontStyle> = {
	regular: { bold: false, italic: false },
	bold: { bold: true, italic: false },
	italic: { bold: false, italic: true },
	boldItalic: { bold: true, italic: true },
};

/** Reads an XML part's elements in order; a part that isn't XML gives none. */
function elements(xml: string, open: (local: string, attribute: (local: string) => string | undefined) => void) {
	const parser = new SaxesParser({ xmlns: true });
	parser.on("error", () => {});
	parser.on("opentag", (tag) => open(tag.local, (local) => Object.values(tag.attributes).find((one) => one.local === local)?.value));
	try {
		parser.write(xml).close();
	} catch {
		// What was read before the fault stands.
	}
}

/** The fonts the file carries, by family and style, each read only when a slide is drawn with it. */
export async function embeddedFonts(zip: JSZip | undefined): Promise<(family: string, style: FontStyle) => Promise<ArrayBuffer | undefined>> {
	const none = () => Promise.resolve(undefined);
	const deck = await zip?.file("ppt/presentation.xml")?.async("string");
	const links = await zip?.file("ppt/_rels/presentation.xml.rels")?.async("string");
	if (!zip || !deck || !links || !deck.includes("embeddedFont")) return none;

	const places = new Map<string, string>();
	elements(links, (local, attribute) => {
		const id = attribute("Id"), target = attribute("Target");
		if (local === "Relationship" && id && target && attribute("TargetMode") !== "External") places.set(id, new URL(target, "https://deck.invalid/ppt/").pathname.slice(1));
	});

	const parts = new Map<string, string>();
	let family = "", inside = false;
	elements(deck, (local, attribute) => {
		if (local === "embeddedFont") [family, inside] = ["", true];
		else if (inside && local === "font") family = attribute("typeface")?.trim().toLowerCase() ?? "";
		else if (inside && family && Object.hasOwn(STYLES, local)) {
			const place = places.get(attribute("id") ?? "");
			if (place) parts.set(key(family, STYLES[local]!), place);
		}
	});

	let read = 0;
	const fonts = new Map<string, Promise<ArrayBuffer | undefined>>();
	return (name, style) => {
		const wanted = key(name.trim().toLowerCase(), style);
		const before = fonts.get(wanted);
		if (before) return before;
		const part = zip.file(parts.get(wanted) ?? "");
		const font = !part
			? none()
			: part
					.async("uint8array")
					.then((file) => {
						read += file.length;
						return read > MOST_ALL_BYTES ? undefined : embeddedOpenType(file);
					})
					.catch(() => undefined);
		fonts.set(wanted, font);
		return font;
	};
}

const key = (family: string, style: FontStyle) => `${family}|${style.bold}|${style.italic}`;

const PACKED = 0x4;
const SCRAMBLED = 0x10000000;

/** The font inside an Embedded OpenType file, or nothing when it isn't one this reads. */
export function embeddedOpenType(file: Uint8Array): ArrayBuffer | undefined {
	if (file.length < 82) return undefined;
	const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
	const whole = view.getUint32(0, true), length = view.getUint32(4, true), flags = view.getUint32(12, true);
	// The font stands last. Some programs put it in as it is, without the header.
	if (view.getUint16(34, true) !== 0x504c) return isFont(view.getUint32(0)) ? new Uint8Array(file).buffer : undefined;
	if (whole > file.length || length === 0 || length > whole - 82 || length > MOST_FONT_BYTES) return undefined;
	const font = new Uint8Array(file.subarray(whole - length, whole));
	if (flags & SCRAMBLED) for (let at = 0; at < font.length; at++) font[at]! ^= 0x50;
	const plain = flags & PACKED ? unpackMtxFont(font, MOST_FONT_BYTES) : font;
	return plain && plain.length >= 12 && isFont(new DataView(plain.buffer, plain.byteOffset).getUint32(0)) ? (new Uint8Array(plain).buffer as ArrayBuffer) : undefined;
}

const isFont = (first: number) => first === 0x00010000 || first === 0x4f54544f || first === 0x74727565;
