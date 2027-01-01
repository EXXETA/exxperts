/**
 * An Excel file out of the table a room wrote under its name. The write tool saves plain text, which no program opens as
 * one, and making it another way takes commands, which are off in a new room: asked for "budget.xlsx", a small AI wrote
 * the right rows, was refused, and the person had no file. The app makes the real one from those rows (sheet-file.ts).
 */
import { workbookResults } from "./persistent-room-shelf-reading.js";
import { type Sheet, sheetFile } from "./room-jobs/sheet-file.js";
import { totalsLeavingOut } from "./table-formulas.js";
import { workbookNote } from "./workbook-note.js";

const RESULTS_WITHIN_MS = 15_000;

/** Its bytes, and what the model is told of it: what the formulas give, so it says no number it worked out in its head. */
export async function workbookFrom(name: string, table: Sheet, signal?: AbortSignal): Promise<{ bytes: Buffer; note: string }> {
	const bytes = await sheetFile([table]);
	const made = "The app made a real Excel file of the table.";
	if (!table.rows.flat().some((cell) => typeof cell === "string" && cell.startsWith("="))) return { bytes, note: made };
	// Without them the file is made all the same, and Excel works them out when it is opened.
	const results = await workbookResults(bytes, name, AbortSignal.any([AbortSignal.timeout(RESULTS_WITHIN_MS), ...(signal ? [signal] : [])])).catch(() => null);
	signal?.throwIfAborted();
	const out = totalsLeavingOut(table), said = out.length > 0 ? `\n\n${out.join(" ")} The file has it as you wrote it. Where that isn't meant, write the file again.` : "";
	return { bytes: results?.bytes ?? bytes, note: `${made}${results ? `\n\n${workbookNote(name, results)}` : ""}${said}` };
}
