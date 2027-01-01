// Adapted from opencode (MIT). Copyright (c) 2025 opencode. See LICENSE.opencode.
import { enginePort } from "./engine-port";
import {
  initWasm,
  openWorkbook,
  toTsv,
  type SheetInfo,
  type XlsxRangeTarget,
} from "@betteroffice/xlsx";
import type { CellRange } from "@betteroffice/xlsx/headless";
import { attempt, isSignedNumberDisplay, lastCell } from "./sheet-cells";
import { acrossFrozen } from "./sheet-across";
import { sayNotDrawn } from "./sheet-charts";
import { chartFonts, drawFrame, paintFrame } from "./sheet-frame";
import { end, layout, type OpenSheets, visibleTabs } from "./sheet-layout";
import { maximumColumnWidth, maximumRowHeight, minimumTrackSize } from "./sheet-sizing";
import { sheetFonts } from "./sheet-fonts";
import { frozenSize } from "./sheet-paint";
import type { SheetLayout, SheetMethods } from "./sheet-protocol";
import { serveWorker, Transfer } from "./worker-rpc";

// One worker holds one open workbook: its engine, recalculation, display lists and the painting of its cells. The
// window terminates the worker when the workbook closes, which is the only way the engine's memory is given back.

type Opened = OpenSheets & {
  /** The active sheet's metadata; the engine draws only the active sheet. */
  info: SheetInfo;
  /** The one canvas every frame paints on and hands over as a bitmap. */
  readonly surface: OffscreenCanvas;
};

/** The workbook this worker opened, once it has. */
type State = { opened: Opened | undefined };

const state: State = { opened: undefined };

const loadFonts = sheetFonts();

void enginePort().then((port) =>
  serveWorker<SheetMethods>(port, {
  open: async (input) => {
    if (state.opened) throw new Error("The worker already holds a workbook");

    await initWasm();

    // The results the file saved, as Excel shows them on opening: officeArchive.ts keeps a formula only where the file
    // saved no result or asks for a full calculation, and the engine calculates those (with no network: the frame has
    // none); it also writes one the engine can't calculate beside a text it cut. "stale" would leave them all: each
    // stands with a result, its own text where it has no other.
    const workbook = openWorkbook(new Uint8Array(input.bytes), { recalculate: "all" });
    const info = workbook.sheetInfo();

    state.opened = {
      workbook,
      info,
      ends: new Map(),
      surface: new OffscreenCanvas(1, 1),
      view: input.view,
      unfilled: new Map(),
      notDrawn: { ids: new Set(), places: [] },
      merges: [],
    };

    const tabs = visibleTabs(workbook, info);
    // A workbook saved on a hidden sheet opens on the first visible one, as Excel does.
    const first = tabs.find((tab) => tab.index === info.activeSheet) ?? tabs[0];

    if (!first) return undefined;

    return { tabs, layout: show(state.opened, first.index) };
  },
  show: (input) => {
    const opened = required();
    const current = opened.info.activeSheet;
    const layout = attempt(() => show(opened, input.sheet));

    if (layout) return layout;

    // One sheet that fails to open leaves the others readable: go back to the sheet on show.
    attempt(() => show(opened, current));

    throw new Error(`Sheet ${input.sheet} could not open`);
  },
  resize: (input) => {
    const opened = active(input.sheet);
    if (
      !Number.isInteger(input.index) ||
      input.index < 0 ||
      input.index > (input.axis === "row" ? lastCell.row : lastCell.col) ||
      !Number.isFinite(input.delta)
    )
      throw new Error("Invalid track resize");
    const rect = opened.workbook.cellRect(
      input.sheet,
      input.axis === "row" ? input.index : 0,
      input.axis === "column" ? input.index : 0,
    );
    const column = input.axis === "column";
    const digitWidth = opened.view.digitWidth;
    const current = column ? rect.w : rect.h;
    const maximum = column ? maximumColumnWidth * digitWidth : maximumRowHeight;
    const target = current + input.delta;
    const size = Math.max(
      minimumTrackSize,
      Math.min(maximum, column ? Math.round(target) : target),
    );
    const operation = column
      ? { type: "setColWidth", sheet: input.sheet, col: input.index, width: size / digitWidth }
      : { type: "setRowHeight", sheet: input.sheet, row: input.index, height: size * 0.75 };
    opened.info = opened.workbook.applyOps([operation]).sheetInfo;
    opened.ends.clear();
    const { chartWidth, chartHeight } = layout(opened, input.sheet);
    return { info: opened.info, chartWidth, chartHeight };
  },
  frame: async (input) => {
    const opened = active(input.sheet);
    const frozen = { rows: opened.info.frozenRows, cols: opened.info.frozenCols };
    const viewport = { x: input.x, y: input.y, width: input.width, height: input.height };
    const frame = drawFrame(opened.workbook, viewport, frozen, input.wider);

    if (!frame) return undefined;

    const drawn = sayNotDrawn(chartFonts(acrossFrozen(opened, input.sheet, frame, frozen), opened.view.themeFonts), opened.notDrawn);

    await loadFonts(drawn.tiles.map((tile) => tile.list));

    const surface = opened.surface;
    const width = Math.ceil(input.offset.x + drawn.viewport.width * input.ratio);
    const height = Math.ceil(input.offset.y + drawn.viewport.height * input.ratio);

    if (surface.width !== width) surface.width = width;

    if (surface.height !== height) surface.height = height;

    const context = surface.getContext("2d");

    if (!context) return undefined;

    paintFrame(context, drawn, { ratio: input.ratio, origin: input.offset });

    const bitmap = surface.transferToImageBitmap();
    const grid = drawn.list.grid;
    const panes = frozenSize(grid, frozen);

    return new Transfer(
      {
        bitmap,
        viewport: drawn.viewport,
        grid,
        hyperlinks: drawn.list.hyperlinks ?? [],
        frozen: panes,
        end: end(opened, input.sheet, panes),
      },
      [bitmap],
    );
  },
  position: (input) => {
    const workbook = required().workbook;
    const cell = input.cell;
    const start = attempt(() => workbook.cellPosition(input.sheet, cell.row, cell.col));

    const next = attempt(() =>
      workbook.cellPosition(
        input.sheet,
        Math.min(cell.row + 1, lastCell.row),
        Math.min(cell.col + 1, lastCell.col),
      ),
    );

    return start && next ? { start, next } : undefined;
  },
  cells: (input) => {
    const cells = read(required(), input.sheet, input.range);
    const range = input.range;

    return Array.from({ length: range.bottom - range.top + 1 }, (_, row) =>
      Array.from(
        { length: range.right - range.left + 1 },
        (_, col) => cells?.[row]?.[col]?.displayText ?? "",
      ),
    );
  },
  // Copies the cells as they show, which is what a reader expects to paste, not the formulas behind them.
  copy: (input) => {
    const cells = read(required(), input.sheet, input.range);

    if (!cells) return undefined;

    return toTsv(
      cells.map((row) =>
        row.map((cell) => ({
          input: cell.displayText,
          isFormula: cell.value.kind === "number" && isSignedNumberDisplay(cell.displayText),
        })),
      ),
    );
  },
  }),
);

function required() {
  if (!state.opened) throw new Error("The worker holds no workbook");

  return state.opened;
}

/** The workbook with `sheet` active, as a frame from a grid that has since given way to another sheet may ask. */
function active(sheet: number) {
  const opened = required();

  if (opened.info.activeSheet !== sheet) show(opened, sheet);

  return opened;
}

/** Makes a sheet the active one and reads what its grid needs. */
function show(opened: Opened, sheet: number): SheetLayout {
  opened.workbook.setActiveSheet(sheet);
  opened.info = opened.workbook.sheetInfo();

  return { info: opened.info, ...layout(opened, sheet) };
}

/** The cells of a range on a sheet as the engine reads them, row by row; undefined when it cannot. */
function read(opened: Opened, sheet: number, range: CellRange) {
  if ((range.bottom - range.top + 1) * (range.right - range.left + 1) > 200_000) return undefined;
  const target: XlsxRangeTarget = {
    sheetId: opened.info.sheetIds[sheet]!,
    range: {
      kind: "rowCol",
      start: { row: range.top, col: range.left },
      end: { row: range.bottom, col: range.right },
    },
  };

  const result = attempt(() => opened.workbook.readCells({ ranges: [target] }));

  return result?.ok ? result.ranges[0]?.cells : undefined;
}
