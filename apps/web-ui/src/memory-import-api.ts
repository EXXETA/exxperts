// The requests of a memory brought from another assistant (memory-import.ts on the server), and the read of an export.

import type { ImportCheckAnswer, ImportSaveAnswer, LastImport } from "../../web-server/src/memory-import-answers";
import type { ImportSource } from "../../web-server/src/memory-import-check";
import type { ImportRead } from "../../web-server/src/memory-import-read";
import { fetchJson } from "./api";
import { ImportFileError } from "./memory-import-files";
import type { ImportWorkerAnswer, ImportWorkerAsk } from "./memory-import-worker";

export type { ImportCheckAnswer, ImportSaveAnswer, LastImport };

const base = (roomId: string) => `/api/persistent-agents/${encodeURIComponent(roomId)}/memory/import`;
const send = (body: unknown): RequestInit => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

export async function fetchLastImport(roomId: string): Promise<LastImport | null> {
	return (await fetchJson<{ last: LastImport | null }>(base(roomId))).last;
}

export function checkImportNotes(roomId: string, notes: readonly string[]): Promise<ImportCheckAnswer> {
	return fetchJson<ImportCheckAnswer>(`${base(roomId)}/check`, send({ notes }));
}

export function saveImportNotes(roomId: string, body: { source: ImportSource; notes: ReadonlyArray<{ text: string; topic: string; day?: string; /** The room's notes it takes the place of, as they were shown. */ instead?: Array<{ id: string; text: string }> }>; /** As they came: what the person left out, and what they changed. */ left: string[]; changed: string[]; requestId: string }): Promise<ImportSaveAnswer> {
	return fetchJson<ImportSaveAnswer>(base(roomId), send(body));
}

/** Reads an export's files in the background; `stop` ends it. */
export function readExport(files: File[], source: ImportSource): { read: Promise<ImportRead>; stop: () => void } {
	const worker = new Worker(new URL("./memory-import-worker.ts", import.meta.url), { type: "module" });
	const read = new Promise<ImportRead>((resolve, reject) => {
		worker.onmessage = ({ data }: MessageEvent<ImportWorkerAnswer>) => ("read" in data ? resolve(data.read) : reject(new ImportFileError(data.problem)));
		// A worker that ends without an answer ran out of memory.
		worker.onerror = () => reject(new ImportFileError("too-large"));
	}).finally(() => worker.terminate());
	worker.postMessage({ files, source } satisfies ImportWorkerAsk);
	return { read, stop: () => worker.terminate() };
}
