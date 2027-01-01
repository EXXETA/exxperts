// Adapted from opencode (MIT). Copyright (c) 2025 opencode. See LICENSE.opencode.
import type { SheetInfo, WorkbookHandle } from "@betteroffice/xlsx";
import type { CellRange } from "@betteroffice/xlsx/headless";
import type { WorkbookView } from "./officePreviewProtocol";
import { fillCharts, type NotDrawn, sheetCharts } from "./sheet-charts";
import { anchorRange, attempt, lastCell, parseRange, parseSpans } from "./sheet-cells";
import type { SheetTab } from "./sheet-protocol";

// What a sheet's grid needs to know of the sheet, for the preview's worker.

export type OpenSheets = {
  readonly workbook: WorkbookHandle;
  /** Where each sheet's last cell ends, by sheet and frozen panes' size; measured once, as it costs a frame. */
  readonly ends: Map<string, { readonly x: number; readonly y: number } | undefined>;
  readonly view: WorkbookView;
  /** By sheet, the charts that stay without values: filled once, when their sheet is first shown. */
  readonly unfilled: Map<number, ReadonlySet<string>>;
  /** The active sheet's charts that can't be drawn, and where they stand. */
  notDrawn: NotDrawn;
  /** The active sheet's merged cells. */
  merges: readonly CellRange[];
};

/**
 * The used range, the merged cells, the hidden rows and columns, and how far the charts reach, from one export of the
 * sheet's metadata. One cell is enough: the lists before the cells are complete however soon the export stops.
 */
export function layout(opened: OpenSheets, sheet: number) {
  const { workbook } = opened;
  const result = attempt(() =>
    workbook.exportStructured({
      scope: [{ sheet, range: "A1:XFD1048576" }],
      maxCells: 1,
      includeDefinedNames: false,
    }),
  );

  const exported = result?.ok ? result.content.sheets[0] : undefined;

  const used = exported?.usedRange ? parseRange(exported.usedRange) : undefined;
  const without = opened.unfilled.get(sheet) ?? fillCharts(workbook, sheet, opened.view.charts, (used?.bottom ?? 0) + 1);
  opened.unfilled.set(sheet, without);
  const { charts: listed, notDrawn } = sheetCharts(workbook, sheet, without, exported?.objects ?? []);
  opened.notDrawn = notDrawn;

  const charts = (exported?.objects ?? [])
    .filter((object) => object.kind === "chart" && !object.hidden)
    .flatMap((object) => (object.anchor ? anchorRange(object.anchor) : []))
    // The corner cell holds the chart's edge somewhere inside it, so the cell past it bounds the chart.
    .flatMap((range) => {
      const corner = attempt(() =>
        workbook.cellPosition(
          sheet,
          Math.min(range.bottom + 1, lastCell.row),
          Math.min(range.right + 1, lastCell.col),
        ),
      );

      return corner ? [corner] : [];
    });

  const merges = (exported?.merges ?? []).flatMap((merge) => anchorRange(merge.anchor));
  opened.merges = merges;

  return {
    used,
    merges,
    hidden: {
      rows: parseSpans(exported?.hiddenRows ?? [], "rows"),
      columns: parseSpans(exported?.hiddenColumns ?? [], "columns"),
    },
    chartWidth: Math.max(0, ...charts.map((corner) => corner.x)),
    chartHeight: Math.max(0, ...charts.map((corner) => corner.y)),
    charts: listed,
  };
}

/** Where the sheet's last cell ends, past the frozen panes. A viewport past it makes the engine throw. */
export function end(
  opened: OpenSheets,
  sheet: number,
  frozen: { readonly width: number; readonly height: number },
) {
  const key = `${sheet}:${frozen.width}:${frozen.height}`;

  if (opened.ends.has(key)) return opened.ends.get(key);

  const measured = measureEnd(opened.workbook, sheet, frozen);

  opened.ends.set(key, measured);

  return measured;
}

function measureEnd(
  workbook: WorkbookHandle,
  sheet: number,
  frozen: { readonly width: number; readonly height: number },
) {
  const last = attempt(() => workbook.cellPosition(sheet, lastCell.row, lastCell.col));

  if (!last) return undefined;

  // A viewport one pixel past the frozen panes, on the last cell, reports where that cell ends.
  const grid = attempt(
    () =>
      workbook.displayList({
        x: last.x,
        y: last.y,
        width: frozen.width + 1,
        height: frozen.height + 1,
      }).grid,
  );

  // The engine works in single precision there, so stay a little short of the edge.
  const margin = 2;

  return {
    x:
      last.x +
      Math.max(0, (grid ? (grid.colOffsets[grid.colOffsets.length - 1] ?? 0) : 0) - frozen.width) -
      margin,
    y:
      last.y +
      Math.max(0, (grid ? (grid.rowOffsets[grid.rowOffsets.length - 1] ?? 0) : 0) - frozen.height) -
      margin,
  };
}

/** The workbook's sheets but its hidden and very hidden ones, which Excel lists only to unhide. */
export function visibleTabs(workbook: WorkbookHandle, info: SheetInfo): SheetTab[] {
  const names = info.sheetNames;

  const result = attempt(() =>
    workbook.exportStructured({
      includeHiddenSheets: true,
      includeDefinedNames: false,
      scope: names.map((_, sheet) => ({ sheet, range: "A1" })),
    }),
  );

  const hidden = new Set(
    (result?.ok ? result.content.sheets : [])
      .filter((sheet) => sheet.visibility === "hidden" || sheet.visibility === "veryHidden")
      .flatMap((sheet) => (sheet.anchor.kind === "sheet" ? [sheet.anchor.sheet.index] : [])),
  );

  return names.flatMap((name, index) => (hidden.has(index) ? [] : [{ index, name }]));
}
