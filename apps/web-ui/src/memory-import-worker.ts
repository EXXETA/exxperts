// Opens and reads an export beside the page: one of years of chats takes seconds to read, and the page must go on
// answering clicks meanwhile, Cancel among them.

import { ImportUnreadableError, readImport, type ImportRead } from "../../web-server/src/memory-import-read";
import type { ImportSource } from "../../web-server/src/memory-import-check";
import { ImportFileError, type ImportFileProblem, readImportFiles } from "./memory-import-files";

export type ImportWorkerAsk = { files: File[]; source: ImportSource };
export type ImportWorkerAnswer = { read: ImportRead } | { problem: ImportFileProblem };

const answer = (message: ImportWorkerAnswer) => self.postMessage(message);

self.onmessage = async ({ data }: MessageEvent<ImportWorkerAsk>) => {
	try {
		answer({ read: readImport(await readImportFiles(data.files), data.source) });
	} catch (error) {
		// Anything else that stops a read is the file's size or its shape, and the page can say no more of it.
		answer({ problem: error instanceof ImportFileError ? error.problem : error instanceof ImportUnreadableError ? "damaged" : "too-large" });
	}
};
