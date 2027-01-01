import type { DisplayList } from "@betteroffice/xlsx";
import { attempt } from "./sheet-cells";
import type { Frame } from "./sheet-frame";
import type { OpenSheets } from "./sheet-layout";

/**
 * The engine cuts what stands in the frozen columns where they end: a title merged across that edge, its colour, and
 * words that run on over empty cells. Here they go on past it, as Excel shows them, and pass under it as the sheet moves.
 */
type Command = DisplayList["commands"][number];
type Text = Extract<Command, { op: "text" }>;

const NEAR = 0.01;

/** `text` in a cell that ends `wider` further to the right. */
function within(text: Text, wider: number): Text {
	const shift = text.align === "center" ? wider / 2 : text.align === "right" ? wider : 0;
	return {
		...text,
		x: text.x + shift,
		...(text.wrap ? { wrap: { ...text.wrap, width: text.wrap.width + wider } } : {}),
		...(text.numberFormat ? { numberFormat: { ...text.numberFormat, width: text.numberFormat.width + wider } } : {}),
	};
}

export function acrossFrozen(opened: OpenSheets, sheet: number, frame: Frame, frozen: { readonly rows: number; readonly cols: number }): Frame {
	const [tile, ...more] = frame.tiles, edge = frame.panes.width;
	// Drawn in several tiles, each holds only a part of a row.
	if (!tile || more.length > 0 || edge === 0) return frame;
	const from = { x: frame.viewport.x - frame.behind.x, y: frame.viewport.y - frame.behind.y }, { commands, width } = tile.list;
	const merged = opened.merges.filter(({ left, right }) => left < frozen.cols && right >= frozen.cols).flatMap(({ top, left, bottom, right }) => {
		const first = attempt(() => opened.workbook.cellRect(sheet, top, left)), last = attempt(() => opened.workbook.cellRect(sheet, bottom, right)), above = top < frozen.rows ? 0 : from.y;
		return first && last ? [{ top: first.y - above, bottom: last.y + last.h - above, right: last.x + last.w }] : [];
	});
	const go = commands.flatMap((command): Command[] => {
		if (command.op !== "text" && command.op !== "fillRect" && command.op !== "patternFill") return [command];
		if (command.op === "text" && (command.chart || command.rotationDeg || command.stacked)) return [command];
		const box = command.op === "text" ? command.clip : command;
		if (!box || box.x >= edge || Math.abs(box.x + box.w - edge) > NEAR) return [command];
		const merge = merged.find(({ top, bottom }) => box.y >= top - NEAR && box.y < bottom - NEAR);
		if (merge) {
			const past = { x: edge, w: Math.max(0, merge.right - from.x - edge) };
			if (command.op !== "text") return [command, { ...command, ...past }];
			const whole = within(command, merge.right - edge);
			return [whole, { ...whole, x: whole.x - from.x, clip: { ...box, ...past }, ...(whole.numberFormat ? { numberFormat: { ...whole.numberFormat, left: whole.numberFormat.left - from.x } } : {}) }];
		}
		// Further on, what stood between is out of sight, and nothing says whether it was empty.
		if (command.op !== "text" || from.x > 0 || command.wrap || command.numberFormat || command.align === "right") return [command];
		const next = Math.min(width, ...commands.flatMap((other) => (other.op === "text" && other.clip && Math.abs(other.clip.y - box.y) < NEAR && other.clip.x >= edge - NEAR ? [other.clip.x] : [])));
		return next > edge + NEAR ? [command, { ...command, clip: { ...box, x: edge, w: next - edge } }] : [command];
	});
	return { ...frame, tiles: [{ ...tile, list: { ...tile.list, commands: go } }] };
}
