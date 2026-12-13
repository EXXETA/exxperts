import type { PreviewFailure } from "./previewFailure";

export const OFFICE_PREVIEW_MAX_BYTES = 50 * 1024 * 1024;
export const OFFICE_PREVIEW_MAX_ROWS = 250_000;
export const OFFICE_PREVIEW_MAX_COLUMNS = 1024;

/** The Office kinds the side panel draws with the engines. */
export type OfficeKind = "docx" | "xlsx" | "pptx";

/** Workbook settings used by the preview worker. */
export type WorkbookView = {
  /** The default cell style's widest digit, in CSS pixels. */
  readonly digitWidth: number;
  /** The theme's heading and body fonts, which chart text names as `+mj-lt` and `+mn-lt`. */
  readonly themeFonts: { readonly major: string; readonly minor: string };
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
