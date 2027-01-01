import type { DisplayList, DrawCmd, Rect } from "@betteroffice/xlsx/headless";
import type { WorkbookHandle } from "@betteroffice/xlsx";
import { CHART_VALUES_MAX, CHARTS_OWN_VALUES_MAX, type WorkbookView } from "./officePreviewProtocol";
import type { SheetChart } from "./sheet-protocol";
import { anchorRange, attempt, lastCell, parseRange } from "./sheet-cells";
import type { Frame } from "./sheet-frame";

// A sheet's charts. The engine draws a chart from the copy of its values Excel saves in the chart itself. A file written
// by a program, as Python's openpyxl writes one, has no such copy, and the chart would be an empty white box: here the
// engine writes the copy from the sheet's own cells first, once it has calculated them. A chart that can't be drawn all
// the same says so in its place.

type ChartEdits = Parameters<WorkbookHandle["editCharts"]>[0];

/** In place of a chart, on the sheet itself. */
export const CHART_NOT_SHOWN = "This chart can't be shown here.";

/** The engine takes no more edits than this at once. */
const EDITS_AT_ONCE = 32;

/** More charts than this on one sheet get no values: each edit costs more the more charts a workbook has. */
const CHARTS_FILLED = 60;

/** The kinds the engine draws. Of any other it is asked, which costs as much as drawing it. */
const drawnKinds = new Set(["bar", "bar3D", "line", "line3D", "pie", "pie3D", "ofPie", "area", "area3D", "doughnut", "radar", "scatter", "bubble", "stock", "surface"].map((kind) => `${kind}Chart`));

/** The size of a chart whose file names only the cell it starts in, as Excel makes a new one. */
const usualSize = { width: 480, height: 288 };

/** Where a chart stands that the engine gives no place in a frame, in its scroll coordinates. */
type Place = { readonly x: number; readonly y: number; readonly width: number; readonly height: number };

/** A sheet's charts that can't be drawn: the ones the engine has a place for, by its id, and the places of the others. */
export type NotDrawn = { readonly ids: ReadonlySet<string>; readonly places: readonly Place[] };

type SheetObject = { readonly kind: string; readonly part?: string | null | undefined; readonly hidden?: boolean | undefined; readonly anchor?: Parameters<typeof anchorRange>[0] | null | undefined };

/** How many cells a chart's reference names, at most the sheet's used rows for a whole column. A name of the workbook's own counts as a whole column too: only the engine knows what it stands for. */
function cellsNamed(reference: string | null, usedRows: number): number {
  if (!reference) return 0;
  const range = parseRange(reference.slice(reference.lastIndexOf("!") + 1).replaceAll("$", ""));
  return range ? (range.bottom - range.top + 1) * (range.right - range.left + 1) : usedRows;
}

/** Gives the sheet's charts their values from its cells, where the file saved none or asks for a new calculation. The ids of the charts that stay without. */
export function fillCharts(workbook: WorkbookHandle, sheet: number, saved: WorkbookView["charts"], usedRows: number): Set<string> {
  const own = new Map(saved.own);
  const without = new Set<string>();
  let left = CHART_VALUES_MAX, ownLeft = CHARTS_OWN_VALUES_MAX, filled = 0;
  const heavy: ChartEdits = [];
  const oneCell = `'${(workbook.sheetInfo().sheetNames[sheet] ?? "").replaceAll("'", "''")}'!$A$1`;
  for (const chart of attempt(() => workbook.charts(sheet)) ?? []) {
    const kept = own.get(chart.part);
    const hasOwn = kept !== undefined && kept <= ownLeft;
    if (hasOwn) ownLeft -= kept;
    else if (kept !== undefined) {
      // Past what one frame can hold the engine draws nothing at all, not even the cells: this one is emptied down to a cell.
      without.add(chart.id);
      heavy.push(...chart.series.map((series) => ({ sheet, chart: chart.index, action: "set_series" as const, series: series.index, values: oneCell, ...(series.categoryRef ? { categories: oneCell } : {}) })));
      continue;
    }
    if (hasOwn && !saved.recalculates) continue;
    const cost = chart.series.reduce((sum, series) => sum + Math.max(1, cellsNamed(series.valueRef, usedRows)) + cellsNamed(series.categoryRef, usedRows), 0);
    if (!chart.editable || cost > left || filled === CHARTS_FILLED) {
      if (!hasOwn) without.add(chart.id);
      continue;
    }
    left -= cost;
    filled++;
    const edit = (series: (typeof chart.series)[number], what: { values?: string; categories?: string; name?: { ref: string } }) => ({ sheet, chart: chart.index, action: "set_series" as const, series: series.index, ...what });
    const valuesOf = (series: (typeof chart.series)[number]) => (series.valueRef ? { values: series.valueRef } : {});
    const namesOf = (series: (typeof chart.series)[number]) => ({ ...(series.categoryRef ? { categories: series.categoryRef } : {}), ...(series.nameRef ? { name: { ref: series.nameRef } } : {}) });
    const edits = chart.series.filter((series) => series.valueRef || series.categoryRef || series.nameRef).map((series) => edit(series, { ...valuesOf(series), ...namesOf(series) }));
    for (let at = 0; at < edits.length; at += EDITS_AT_ONCE) {
      const some = edits.slice(at, at + EDITS_AT_ONCE);
      if (attempt(() => workbook.editCharts(some))) continue;
      // One the engine can't follow stops them all: each alone, and its values before its names, which it can do without.
      for (const { series: index } of some) {
        const series = chart.series.find((one) => one.index === index)!;
        if (series.valueRef && !attempt(() => workbook.editCharts([edit(series, valuesOf(series))])) && !hasOwn) without.add(chart.id);
        for (const [name, value] of Object.entries(namesOf(series))) attempt(() => workbook.editCharts([edit(series, { [name]: value })]));
      }
    }
  }
  for (let at = 0; at < heavy.length; at += EDITS_AT_ONCE) {
    const some = heavy.slice(at, at + EDITS_AT_ONCE);
    if (!attempt(() => workbook.editCharts(some))) for (const one of some) attempt(() => workbook.editCharts([one]));
  }
  return without;
}

/** Whether the engine draws a chart of this kind, or only a grey box. It tells when it draws: here just the cell the chart starts in, or the corner of a sheet that is one chart. */
function drawable(workbook: WorkbookHandle, sheet: number, chart: { readonly id: string; readonly type: string; readonly anchorRange: string | null }): boolean {
  if (drawnKinds.has(chart.type)) return true;
  const start = parseRange(chart.anchorRange ?? "A1");
  if (!start) return true;
  const from = attempt(() => workbook.cellPosition(sheet, start.top, start.left));
  const to = attempt(() => workbook.cellPosition(sheet, Math.min(start.top + 1, lastCell.row), Math.min(start.left + 1, lastCell.col)));
  if (!from || !to) return true;
  const look = attempt(() => workbook.displayList({ x: from.x, y: from.y, width: to.x - from.x + 2, height: to.y - from.y + 2 }));
  return !look?.charts?.some((region) => region.id === chart.id && region.placeholder);
}

/** The sheet's charts for the window, and which of them can't be drawn. */
export function sheetCharts(workbook: WorkbookHandle, sheet: number, without: ReadonlySet<string>, objects: readonly SheetObject[]): { charts: SheetChart[]; notDrawn: NotDrawn } {
  const known = attempt(() => workbook.charts(sheet)) ?? [];
  const parts = new Set(known.map((chart) => chart.part));
  const shown = objects.filter((object) => object.kind === "chart" && !object.hidden);
  const places = shown
    .filter((object) => !object.part || !parts.has(object.part))
    .flatMap((object): Place[] => {
      // One that fills a sheet of its own stands in no cell.
      if (!object.anchor) return [{ x: 24, y: 24, ...usualSize }];
      const range = anchorRange(object.anchor)[0];
      const start = range && attempt(() => workbook.cellPosition(sheet, range.top, range.left));
      if (!range || !start) return [];
      const end = range.bottom > range.top || range.right > range.left ? attempt(() => workbook.cellPosition(sheet, Math.min(range.bottom + 1, lastCell.row), Math.min(range.right + 1, lastCell.col))) : undefined;
      return [{ ...start, width: end ? end.x - start.x : usualSize.width, height: end ? end.y - start.y : usualSize.height }];
    });
  const ids = new Set(known.filter((chart) => without.has(chart.id) || !chart.editable || !drawable(workbook, sheet, chart)).map((chart) => chart.id));
  return {
    charts: [
      ...known.map((chart) => ({ title: chart.title ?? "", drawn: !ids.has(chart.id) })),
      ...places.map(() => ({ title: "", drawn: false })),
    ],
    notDrawn: { ids, places },
  };
}

/** The frame with a line in the place of every chart that can't be drawn: as commands of the engine's own kind, so it moves, clips and freezes as the cells do. */
export function sayNotDrawn(frame: Frame, { ids, places }: NotDrawn): Frame {
  if (ids.size === 0 && places.length === 0) return frame;
  return {
    ...frame,
    tiles: frame.tiles.map((tile) => {
      const over = { x: frame.viewport.x - frame.behind.x + tile.x - frame.panes.width, y: frame.viewport.y - frame.behind.y + tile.y - frame.panes.height };
      const boxes = [
        ...(tile.list.charts ?? []).filter((chart) => ids.has(chart.id) || chart.placeholder).map((chart) => ({ rect: chart.rect, clip: chart.clip })),
        ...places.flatMap((place) => {
          const rect = { x: place.x - over.x, y: place.y - over.y, w: place.width, h: place.height };
          const clip = within(rect, { x: frame.panes.width, y: frame.panes.height, w: tile.list.width - frame.panes.width, h: tile.list.height - frame.panes.height });
          return clip ? [{ rect, clip }] : [];
        }),
      ];
      return boxes.length > 0 ? { ...tile, list: { ...tile.list, commands: [...tile.list.commands, ...boxes.flatMap(box)] } satisfies DisplayList } : tile;
    }),
  };
}

function within(rect: Rect, area: Rect): Rect | undefined {
  const x = Math.max(rect.x, area.x), y = Math.max(rect.y, area.y);
  const w = Math.min(rect.x + rect.w, area.x + area.w) - x, h = Math.min(rect.y + rect.h, area.y + area.h) - y;
  return w > 0 && h > 0 ? { x, y, w, h } : undefined;
}

function box({ rect, clip }: { rect: Rect; clip: Rect }): DrawCmd[] {
  const { x, y, w, h } = rect;
  const line = (x1: number, y1: number, x2: number, y2: number): DrawCmd => ({ op: "line", x1, y1, x2, y2, width: 1, color: "#bfbfbf", clip });
  return [
    { op: "fillRect", x, y, w, h, color: "#f7f7f7", clip },
    line(x + 0.5, y + 0.5, x + w - 0.5, y + 0.5),
    line(x + w - 0.5, y + 0.5, x + w - 0.5, y + h - 0.5),
    line(x + w - 0.5, y + h - 0.5, x + 0.5, y + h - 0.5),
    line(x + 0.5, y + h - 0.5, x + 0.5, y + 0.5),
    { op: "text", x: x + w / 2, y: y + h / 2 + 4, text: CHART_NOT_SHOWN, fontSize: 10, color: "#595959", clip, align: "center", fontFamily: "Calibri", wrap: { width: Math.max(24, w - 24), lineHeight: 17, valign: "center" } },
  ];
}
