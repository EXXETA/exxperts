import { isZipError } from "./zip/zipError";

/** A code naming why a preview failed; the window turns it into its own line. */
export type PreviewFailureCode = string;

/** A preview failure that crosses a worker boundary: a code the window translates. Never a library's own text, which can repeat the file's words. */
export type PreviewFailure = { readonly message: string; readonly code?: PreviewFailureCode };

/** Thrown in the workers; the window shows its own line for it. */
export class PreviewError extends Error {
  readonly _tag = "PreviewError";
  readonly code: PreviewFailureCode;
  constructor(input: { readonly code: PreviewFailureCode }) {
    super(input.code);
    this.code = input.code;
  }
}

export function isPreviewError(value: unknown): value is PreviewError {
  return typeof value === "object" && value !== null && (value as { _tag?: unknown })._tag === "PreviewError";
}

/** Codes from the page's own limits that mean the file is too big, not broken. */
const TOO_BIG_CODES = new Set<PreviewFailureCode>([
  "file-too-large",
  "archive-expanded-too-large",
  "office-too-large-expanded",
  "office-too-many-entries",
  "archive-too-many-entries",
  "workbook-too-many-rows",
  "workbook-too-many-cells",
  "workbook-too-many-sheets",
  "presentation-too-many-slides",
  "word-too-many-pages",
]);

/** Whether a failure, thrown or sent as a code, means the file is past the page's limits. */
export function isTooBig(failure: unknown): boolean {
  const code = isPreviewError(failure) ? failure.code : failure;
  return typeof code === "string" && TOO_BIG_CODES.has(code);
}

/** The code a failure goes on as: our own, or `fallback` for any other, whose words may come from the file. */
export function previewFailure(cause: unknown, fallback: PreviewFailureCode): PreviewFailure {
  const code = isPreviewError(cause) || isZipError(cause) ? cause.code : fallback;
  return { code, message: code };
}
