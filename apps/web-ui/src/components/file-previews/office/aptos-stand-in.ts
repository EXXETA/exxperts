// Aptos, the font of every new Office document since 2023, may not be shipped with an app, and no free font has its
// widths. The engines know these widths and break lines by them, also where Aptos is missing, but the stand-in's
// letters then filled their words badly: gaps too narrow here and too wide there. So the free font closest to Aptos,
// Roboto, is handed out with Aptos's widths written in: each letter keeps its own form and stands in the middle of
// the room an Aptos letter takes.
import { loadBundledFontBytes, resolveBundledFamilyFace } from "@betteroffice/fonts";
import { familyNames } from "./computer-font";

/** What Aptos measures its letters in, how far it reaches above and below a line, and its widths from the space to U+00FF. */
const UNITS = 2048;
const ABOVE = 1923;
const BELOW = 577;
const widths = (text: string) => text.split(" ").map(Number);
const WIDTHS = {
	regular: widths(
		"416 600 757 1100 1094 1692 1317 431 600 600 936 1094 585 697 585 695 1094 1094 1094 1094 1094 1094 1094 1094 " +
		"1094 1094 585 585 1094 1094 1094 1027 1832 1207 1237 1418 1405 1139 1074 1451 1448 533 678 1164 1023 1618 " +
		"1446 1500 1182 1500 1241 1159 980 1395 1199 1827 1132 1105 1056 603 695 603 1094 942 1130 1088 1149 1075 " +
		"1148 1079 617 992 1129 489 489 997 533 1747 1129 1130 1149 1148 685 995 662 1144 926 1476 906 926 897 603 " +
		"553 603 1094 416 587 1094 1094 1094 1094 553 962 1130 1534 879 851 1094 697 959 1130 748 1094 696 696 1130 " +
		"1152 1146 585 1130 696 915 851 1453 1559 1596 1027 1207 1207 1207 1207 1207 1207 1911 1418 1139 1139 1139 " +
		"1139 533 533 533 533 1405 1446 1500 1500 1500 1500 1500 1094 1500 1395 1395 1395 1395 1105 1182 1107 1088 " +
		"1088 1088 1088 1088 1088 1730 1075 1079 1079 1079 1079 489 489 489 489 1130 1129 1130 1130 1130 1130 1130 " +
		"1094 1130 1144 1144 1144 1144 926 1149 926",
	),
	bold: widths(
		"416 600 860 1100 1094 1723 1386 475 600 600 936 1094 614 697 614 792 1094 1094 1094 1094 1094 1094 1094 1094 " +
		"1094 1094 614 614 1094 1094 1094 1060 1843 1270 1268 1447 1448 1174 1099 1470 1493 602 751 1276 1048 1681 " +
		"1480 1510 1240 1510 1298 1225 1035 1426 1263 1926 1227 1200 1121 690 792 690 1094 942 1130 1130 1201 1124 " +
		"1200 1139 686 1047 1186 549 549 1094 606 1821 1186 1174 1201 1200 756 1056 728 1191 1011 1559 1014 1011 954 " +
		"690 553 690 1094 416 615 1094 1094 1094 1094 553 1021 1130 1534 914 912 1094 697 931 1130 775 1094 733 733 " +
		"1130 1199 1268 614 1130 733 952 912 1558 1622 1659 1060 1270 1270 1270 1270 1270 1270 1968 1447 1174 1174 " +
		"1174 1174 602 602 602 602 1448 1480 1510 1510 1510 1510 1510 1094 1510 1426 1426 1426 1426 1200 1240 1151 " +
		"1130 1130 1130 1130 1130 1130 1785 1124 1139 1139 1139 1139 549 549 549 549 1174 1186 1174 1174 1174 1174 " +
		"1174 1094 1174 1191 1191 1191 1191 1011 1201 1011",
	),
};
/** The letters the widths are for: the printable ones up to 0x7E, then those from 0xA0 on. */
const letterOf = (index: number) => (index < 95 ? 32 + index : 65 + index);

/** How much larger Roboto's letters are than Aptos's at the same size. */
const LARGER = { regular: 1.032, bold: 1 } as const;

/** Aptos's stand-in in this style; nothing for any other font. */
export async function aptosStandIn(family: string, bold: boolean, italic: boolean): Promise<ArrayBuffer | undefined> {
	if (!familyNames(family).some((name) => name.trim().toLowerCase() === "aptos")) return undefined;
	const face = resolveBundledFamilyFace("Roboto", bold, italic);
	const font = face && (await loadBundledFontBytes(face).catch(() => undefined));
	return font && withAptosWidths(font, bold);
}

/** A copy of a TrueType font whose letters are as wide, and whose lines are as high, as Aptos's. */
export function withAptosWidths(font: ArrayBuffer, bold: boolean): ArrayBuffer | undefined {
	const copy = font.slice(0);
	const data = new DataView(copy);
	const tables = new Map<string, number>();
	for (let index = 0; index < data.getUint16(4); index++) {
		const at = 12 + index * 16;
		tables.set(String.fromCharCode(...new Uint8Array(copy, at, 4)), data.getUint32(at + 8));
	}
	const [head, hhea, hmtx, os2, cmap] = ["head", "hhea", "hmtx", "OS/2", "cmap"].map((name) => tables.get(name));
	if (!head || !hhea || !hmtx || !os2 || !cmap) return undefined;

	// More units to the letter's size draw every letter that much smaller.
	const units = Math.round(data.getUint16(head + 18) * LARGER[bold ? "bold" : "regular"]);
	const share = units / UNITS;
	data.setUint16(head + 18, units);
	const [above, below] = [Math.round(ABOVE * share), Math.round(BELOW * share)];
	for (const at of [hhea + 4, os2 + 68]) {
		data.setInt16(at, above);
		data.setInt16(at + 2, -below);
		data.setInt16(at + 4, 0);
	}
	data.setUint16(os2 + 74, above);
	data.setUint16(os2 + 76, below);
	// The Word engine tells a bold font by these marks, and Roboto's bold comes without them.
	if (bold) {
		data.setUint16(head + 44, data.getUint16(head + 44) | 1);
		data.setUint16(os2 + 62, (data.getUint16(os2 + 62) & ~64) | 32);
	}

	const measured = data.getUint16(hhea + 34);
	const glyphOf = glyphs(data, cmap);
	const done = new Set<number>();
	WIDTHS[bold ? "bold" : "regular"].forEach((width, index) => {
		const glyph = glyphOf(letterOf(index));
		// A sign that shares its glyph with another, such as the soft hyphen, leaves it the first one's width.
		if (!glyph || glyph >= measured || done.has(glyph)) return;
		done.add(glyph);
		const at = hmtx + glyph * 4;
		const wide = Math.round(width * share);
		data.setInt16(at + 2, data.getInt16(at + 2) + Math.round((wide - data.getUint16(at)) / 2));
		data.setUint16(at, wide);
	});
	return copy;
}

/** Which glyph draws a letter, from the font's table for Unicode's first plane. */
function glyphs(data: DataView, cmap: number): (letter: number) => number {
	for (let index = 0; index < data.getUint16(cmap + 2); index++) {
		const table = cmap + data.getUint32(cmap + 8 + index * 8);
		if (data.getUint16(table) !== 4) continue;
		const twice = data.getUint16(table + 6);
		return (letter) => {
			for (let at = 0; at < twice; at += 2) {
				if (data.getUint16(table + 14 + at) < letter) continue;
				const first = data.getUint16(table + 16 + twice + at);
				if (first > letter) return 0;
				const added = data.getUint16(table + 16 + twice * 2 + at);
				const place = table + 16 + twice * 3 + at;
				const offset = data.getUint16(place);
				if (offset === 0) return (letter + added) & 0xffff;
				const glyph = data.getUint16(place + offset + (letter - first) * 2);
				return glyph && (glyph + added) & 0xffff;
			}
			return 0;
		};
	}
	return () => 0;
}
