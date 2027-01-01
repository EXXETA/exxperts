// The outlines of the shapes the slide engine draws wrong: lines with elbows between boxes came out crooked, and some
// signs of a flow chart as plain boxes or as another shape. The paths are those of the shape definitions that come with
// the Office file format's standard (ECMA-376, presetShapeDefinitions.xml), written as a shape of the file's own.
//
// One shape a line: name | one path or more, each its width, height, fill, whether its line is drawn, and its steps:
// M move, L line, A arc (two radii, start and turn in sixty-thousandths of a degree), C curve, Z close.

const OUTLINES = `
flowChartOffpageConnector|10 10 norm true M0 0L10 0L10 8L5 10L0 8Z
flowChartManualInput|5 5 norm true M0 1L5 0L5 5L0 5Z
flowChartPreparation|10 10 norm true M0 5L2 0L8 0L10 5L8 10L2 10Z
flowChartMagneticTape|100000 100000 norm true M50000 100000A50000 50000 5400000 5400000A50000 50000 10800000 5400000A50000 50000 16200000 5400000A50000 50000 0 2700000L100000 85355L100000 100000Z
flowChartDisplay|6 6 norm true M0 3L1 0L5 0A1 3 16200000 10800000L1 6Z
flowChartInputOutput|5 5 norm true M0 5L1 0L5 0L4 5Z
flowChartMagneticDrum|6 6 norm false M1 0L5 0A1 3 16200000 10800000L1 6A1 3 5400000 10800000Z|6 6 none true M5 6A1 3 5400000 10800000|6 6 none true M1 0L5 0A1 3 16200000 10800000L1 6A1 3 5400000 10800000Z
flowChartMagneticDisk|6 6 norm false M0 1A3 1 10800000 10800000L6 5A3 1 0 10800000Z|6 6 none true M6 1A3 1 0 10800000|6 6 none true M0 1A3 1 10800000 10800000L6 5A3 1 0 10800000Z
flowChartTerminator|21600 21600 norm true M3475 0L18125 0A3475 10800 16200000 10800000L3475 21600A3475 10800 5400000 10800000Z
pentagon|100000 100000 norm true M0 38197L50000 0L100000 38197L80902 100000L19098 100000Z
heptagon|100000 100000 norm true M0 64311L9903 19806L50000 0L90097 19806L100000 64311L72252 100000L27748 100000Z
decagon|100000 100000 norm true M0 50000L9549 19098L34549 0L65451 0L90451 19098L100000 50000L90451 80902L65451 100000L34549 100000L9549 80902Z
dodecagon|100000 100000 norm true M0 36602L13398 13398L36602 0L63398 0L86602 13398L100000 36602L100000 63398L86602 86602L63398 100000L36602 100000L13398 86602L0 63398Z
`;

let outlines: Map<string, readonly string[]> | undefined;

/** The outline as the file format writes it, ready to stand where the shape's name stood; nothing for a shape the engine draws well. */
export function shapeOutline(shape: string, adjusted: ReadonlyMap<string, number>, prefix: string): string | undefined {
	outlines ??= new Map(OUTLINES.trim().split("\n").map((line) => [line.slice(0, line.indexOf("|")), line.split("|").slice(1)]));
	const connector = /^(bent|curved)Connector([2-5])$/.exec(shape);
	const paths = connector ? [`100000 100000 none true ${connectorPath(connector[1] === "bent", Number(connector[2]), adjusted)}`] : outlines.get(shape);
	if (!paths) return undefined;
	const lists = ["avLst", "gdLst", "ahLst", "cxnLst"].map((list) => `<${prefix}${list}/>`).join("");
	return `<${prefix}custGeom>${lists}<${prefix}rect l="0" t="0" r="r" b="b"/><${prefix}pathLst>${paths.map((path) => pathElement(path, prefix)).join("")}</${prefix}pathLst></${prefix}custGeom>`;
}

/** A connector's path in hundred-thousandths of its width and height; its adjustments say where the bends are. */
function connectorPath(bent: boolean, points: number, adjusted: ReadonlyMap<string, number>) {
	const end = 100000;
	const first = adjusted.get("adj1") ?? 50000;
	const second = adjusted.get("adj2") ?? 50000;
	const third = adjusted.get("adj3") ?? 50000;
	const half = (from: number, to: number) => Math.round((from + to) / 2);

	if (bent) {
		const bends = {
			2: [[end, 0]],
			3: [[first, 0], [first, end]],
			4: [[first, 0], [first, second], [end, second]],
			5: [[first, 0], [first, second], [third, second], [third, end]],
		}[points]!;
		return [...bends, [end, end]].reduce((path, [x, y]) => `${path}L${x} ${y}`, "M0 0");
	}

	if (points === 2) return `M0 0C${half(0, end)} 0 ${end} ${half(0, end)} ${end} ${end}`;
	if (points === 3)
		return `M0 0C${half(0, first)} 0 ${first} 25000 ${first} 50000C${first} 75000 ${half(first, end)} ${end} ${end} ${end}`;

	const down = half(0, second);
	const below = half(second, end);
	if (points === 4) {
		const across = half(first, end);
		return (
			`M0 0C${half(0, first)} 0 ${first} ${half(0, down)} ${first} ${down}C${first} ${half(down, second)} ${half(first, across)} ${second} ${across} ${second}` +
			`C${half(across, end)} ${second} ${end} ${below} ${end} ${end}`
		);
	}
	const across = half(first, third);
	return (
		`M0 0C${half(0, first)} 0 ${first} ${half(0, down)} ${first} ${down}C${first} ${half(down, second)} ${half(first, across)} ${second} ${across} ${second}` +
		`C${half(across, third)} ${second} ${third} ${half(second, below)} ${third} ${below}C${third} ${half(below, end)} ${half(third, end)} ${end} ${end} ${end}`
	);
}

function pathElement(path: string, prefix: string) {
	const [width, height, fill, stroke] = path.split(" ", 4);
	const steps = path.slice(path.indexOf("M")).match(/[MLACZ][^MLACZ]*/g) ?? [];
	const written = steps.map((step) => {
		const numbers = step.slice(1).split(" ");
		if (step[0] === "Z") return `<${prefix}close/>`;
		if (step[0] === "A") return `<${prefix}arcTo wR="${numbers[0]}" hR="${numbers[1]}" stAng="${numbers[2]}" swAng="${numbers[3]}"/>`;
		const name = { M: "moveTo", L: "lnTo", C: "cubicBezTo" }[step[0]!]!;
		const points = Array.from({ length: numbers.length / 2 }, (_, index) => `<${prefix}pt x="${numbers[index * 2]}" y="${numbers[index * 2 + 1]}"/>`);
		return `<${prefix}${name}>${points.join("")}</${prefix}${name}>`;
	});
	const looks = (fill === "none" ? ' fill="none"' : "") + (stroke === "false" ? ' stroke="0"' : "");
	return `<${prefix}path w="${width}" h="${height}"${looks}>${written.join("")}</${prefix}path>`;
}
