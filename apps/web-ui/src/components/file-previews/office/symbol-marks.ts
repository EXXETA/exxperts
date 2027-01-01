// The marks people pick from the Wingdings fonts, as the Unicode characters most computers and phones can draw. Where
// Unicode's exact twin is one hardly any font has, such as its many arrows, the nearest common one stands here.

/** Each font's marks: the code in the font, then the characters from there on. */
const MARKS: Record<string, readonly (readonly [number, string])[]> = {
	Wingdings: [
		[0x21, "✎✂✁"], [0x28, "☎✆✉"], [0x36, "⌛"], [0x3e, "✇✍"], [0x41, "✌"], [0x45, "☜☞☝☟"], [0x4a, "☺"], [0x4c, "☹"], [0x51, "✈☼"],
		[0x54, "❄"], [0x56, "✞"], [0x58, "✠✡☪☯"], [0x5d, "☸♈♉♊♋♌♍♎♏♐♑♒♓"], [0x6c, "●❍■□□❑❒◆◆◆❖◆☒"], [0x7a, "⌘❀✿❝❞"],
		[0x80, "⓪①②③④⑤⑥⑦⑧⑨⑩⓿❶❷❸❹❺❻❼❽❾❿"], [0x9e, "·•▪○○○◉◎"], [0xa7, "▪□"], [0xaa, "✦★✶✴✹✵"], [0xb1, "⌖"], [0xb5, "✪✰"],
		[0xd5, "⌫⌦"], [0xd8, "➢"], [0xdc, "➲"], [0xdf, "←→↑↓↖↗↙↘←➔↑↓↖↗↙↘⇦⇨⇧⇩⇔⇕"], [0xfb, "✗✓☒☑"],
	],
	"Wingdings 2": [
		[0x4f, "✗✓☒☑☒☒"], [0x69, "⓪①②③④⑤⑥⑦⑧⑨⑩⓿❶❷❸❹❺❻❼❽❾❿"], [0x95, "·••●○○○○⊙◉▪▪▪■□□□□▣"], [0xad, "◆◆◇◇◈◇◇◇◇◆◆◊"],
		[0xc6, "+++✚✚✚✚××✕✕✖✖✖"], [0xd4, "✱✱✱✱✱✱✱✱✱✱✱✱✳✳✳✳✳✳"], [0xe9, "✦✦✶✴✴✹✹✹"], [0xf3, "✯✶"], [0xf8, "※⁂"],
	],
	"Wingdings 3": [
		[0x21, "←→↑↓↖↗↙↘"], [0x31, "↔↕"], [0x70, "▲▼△▽◀▶◁▷◣◢◤◥◀▶▲"], [0x80, "▼▲▼◀▶"], [0x86, "➤"], [0x8a, "→"], [0x9a, "→"], [0xad, "➔"],
	],
};

/** The fonts whose letters are marks. */
export const markFonts: readonly string[] = Object.keys(MARKS);

let twins: Map<string, string> | undefined;

/** The Unicode character for a letter of one of the fonts, which Office writes plainly or in the private range from F000. */
export function unicodeMark(font: string, letter: string): string | undefined {
	twins ??= new Map(
		Object.entries(MARKS).flatMap(([name, runs]) => runs.flatMap(([start, marks]) => Array.from(marks, (mark, index) => [`${name}|${start + index}`, mark] as const))),
	);
	const code = letter.codePointAt(0) ?? 0;
	return twins.get(`${font}|${code >= 0xf000 && code <= 0xf0ff ? code - 0xf000 : code}`);
}
