/**
 * The Excel file a job is asked for, in one step and without a command (sheet-file.ts). A job whose computer has no
 * Python library for it wrote the file's own format by hand for two minutes, and one on Windows made none.
 *
 * Given to the person as any file a job made: copied into the room's folder when the job is done (job-hand-over.ts).
 */
import fs from "node:fs";
import path from "node:path";
import { type ToolDefinition, writeFileAtomic } from "@exxeta/exxperts-runtime";
import { Type } from "typebox";
import { oneOf } from "../tool-choices.js";
import { workbookResults } from "../persistent-room-shelf-reading.js";
import { workbookNote } from "../workbook-note.js";
import { noteHandOver, plainName } from "./job-hand-over.js";
import { type Sheet, SHEET_FORMATS, sheetFile, SheetProblem } from "./sheet-file.js";

export const MAKE_SPREADSHEET_TOOL_NAME = "make_spreadsheet";
/** What the numbers may take to work out; without them the file is made all the same, and Excel does it when it is opened. */
const RESULTS_WITHIN_MS = 15_000;

/** `folder`: the job's, for these files alone. No command reaches it, so none can put a link there for the app to write through. */
export function createSpreadsheetTool(roomId: string, jobId: string, folder: string, allowed: () => boolean): ToolDefinition<any, any> {
	return {
		name: MAKE_SPREADSHEET_TOOL_NAME,
		label: "make a spreadsheet",
		description: "Make an Excel file (.xlsx) from rows and give it to the person when the job is done. The quickest way to a new spreadsheet: no command or library is needed. The head row, column widths, filters and links are set for you. A cell that starts with = is a formula, in Excel's English names with commas; the head is row 1, so the first row of `rows` is row 2. Use formulas for every total. You get back what the formulas give. Called again with the same name, it replaces the file.",
		parameters: Type.Object({
			name: Type.String({ description: "The file's name for the person, such as Tents compared.xlsx" }),
			sheets: Type.Array(Type.Object({
				name: Type.String(),
				columns: Type.Array(Type.Object({
					title: Type.String({ description: "With the unit or currency, such as Price in CHF" }),
					format: Type.Optional(oneOf(SHEET_FORMATS, { description: "money has two decimals, percent takes 0.1 for 10%, date takes 2027-01-31" })),
				}), { minItems: 1 }),
				rows: Type.Array(Type.Array(Type.Union([Type.String(), Type.Number(), Type.Boolean(), Type.Null()])), { description: "Numbers as numbers, not as text" }),
				total: Type.Optional(Type.Boolean({ description: "The last row adds up: it is set in bold" })),
			}), { minItems: 1 }),
		}),
		execute: async (_id: string, params: { name: string; sheets: Sheet[] }, signal?: AbortSignal) => {
			if (!allowed()) throw new Error("Not made: this room's settings changed, and the job can't put files into its folder any more. Put it into your result as a table.");
			const name = `${plainName(params.name).replace(/\.(?:xlsx?|csv)$/i, "") || "Spreadsheet"}.xlsx`;
			let bytes: Buffer;
			try {
				bytes = await sheetFile(params.sheets);
			} catch (error) {
				throw error instanceof SheetProblem ? new Error(`Not made: ${error.message}`) : error;
			}
			const results = await workbookResults(bytes, name, AbortSignal.any([AbortSignal.timeout(RESULTS_WITHIN_MS), ...(signal ? [signal] : [])])).catch(() => null);
			signal?.throwIfAborted();
			fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
			writeFileAtomic(path.join(folder, name), results?.bytes ?? bytes, { mode: 0o600 });
			const gets = noteHandOver(roomId, jobId, { from: name, name, ours: true });
			const text = `Made. ${gets} Name it in your result.${results ? `\n\n${workbookNote(name, results)}` : ""}`;
			return { content: [{ type: "text" as const, text }], details: {} };
		},
	};
}
