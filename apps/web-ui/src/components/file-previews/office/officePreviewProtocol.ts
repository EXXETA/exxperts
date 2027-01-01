import type { PreviewFailure } from "./previewFailure";

export const OFFICE_PREVIEW_MAX_BYTES = 50 * 1024 * 1024;
export const OFFICE_PREVIEW_MAX_ROWS = 250_000;
export const OFFICE_PREVIEW_MAX_COLUMNS = 1024;
/** The most values the charts of one sheet are filled with, and one chart may hold: past it the engine takes long for every frame, and at ten times as many it draws no cells either. */
export const CHART_VALUES_MAX = 6000;
/** The most values the charts of one sheet may bring along themselves. The engine draws no more than 65,536 lines and shapes of charts at once, up to three for a value. */
export const CHARTS_OWN_VALUES_MAX = 15_000;

/** The Office kinds the side panel draws with the engines. */
export type OfficeKind = "docx" | "xlsx" | "pptx";

/** Workbook settings used by the preview worker. */
export type WorkbookView = {
  /** The default cell style's widest digit, in CSS pixels. */
  readonly digitWidth: number;
  /** The theme's heading and body fonts, which chart text names as `+mj-lt` and `+mn-lt`. */
  readonly themeFonts: { readonly major: string; readonly minor: string };
  /** The chart parts that hold a copy of all their values, with how many that are, and whether the file asks for a calculation that makes these old. */
  readonly charts: { readonly own: readonly (readonly [part: string, values: number])[]; readonly recalculates: boolean };
};

/** The file's bytes, for the preparing worker to bound before an engine opens them. */
export type OfficeWorkerRequest = { readonly kind: OfficeKind; readonly bytes: ArrayBuffer };

export type OfficeWorkerResult =
  | ({ readonly type: "error" } & PreviewFailure)
  | {
      readonly type: OfficeKind;
      readonly bytes: ArrayBuffer;
      readonly truncated: boolean;
      /** For a workbook; undefined for other files. */
      readonly view: WorkbookView | undefined;
    };
