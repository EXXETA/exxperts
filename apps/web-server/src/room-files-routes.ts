import type { FastifyReply } from "fastify";
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { writeFileAtomic } from "@exxeta/exxperts-runtime";
import { isValidPersistentAgentId, PERSISTENT_AGENTS_ROOT } from "./persistent-agents.js";
import { settleRoom } from "./room-settle.js";
import { sweepExpiredShelfTrash, replayShelfRenameJournals, listShelfFilesWithOrigin, persistentRoomReadingCacheDirPath, persistentRoomShelfDirPath, allocateShelfFilename, PersistentRoomShelfError, shelfNameTaken, resolveShelfFilePath, stageShelfFileDelete, undoShelfFileDelete, commitShelfFileDelete, renameShelfFile, validateShelfFilename, sanitizeShelfFilename } from "./persistent-room-shelf.js";
import { checkOfficeBytes, SHELF_READ_MAX_FILE_BYTES, shelfFileReading, shelfUnreadableOf, shelfViewRefusal, sniffShelfFileBuffer, readShelfFileText, readShelfOfficeFile, shelfOfficeKind } from "./persistent-room-shelf-reading.js";
import { SHELF_UNREADABLE_LINE, type ShelfUnreadable } from "./shelf-file-unreadable.js";
import { stateHome } from "../../../pi-package/product-state-paths.js";
import { app, fileTooBigLine } from "./server-app.js";
import { isSharedServer } from "./server-hooks.js";
import { tellFilesChanged } from "./room-live-sessions.js";
import { IN_FLIGHT_TEMPORARY_MARK } from "./room-files-folder.js";
import { unlockPdf } from "./unlock-pdf.js";
import { sweepUnlockedPdfs } from "./unlocked-pdfs.js";
import { ARTIFACT_SECURITY_HEADERS, isLoopbackAddress, isLoopbackOrLocalhostOrigin, requestRemoteAddresses } from "./request-checks.js";
import { attachmentNamed, openedFile } from "./file-downloads.js";
import { artifactContentType, nameIsTaken, writeReplacingNoLink } from "./artifact-routes.js";
import { type PersistentRoomCapabilityPolicy } from "./persistent-room-workspace-policy.js";
import { RoomFilesError } from "./room-files.js";
import { changeWords, filesChanged, undoFiles } from "./room-file-undo.js";
import { takeLeft } from "./command-held-left.js";
import { deletedFolderFiles, deleteFolderFile, folderFileVersion, folderFileVersions, folderTakesChanges, goBackTo, putBackFolderFile, removeDeletedFile, renameFolderFile } from "./room-folder-changes.js";
import { ChangedMeanwhile, idOf, NotKept, saveEditedText, textForEdit, type TextSave } from "./room-file-edits.js";
import { chatFileVersion, chatFileVersions, chatTextForEdit, goBackInChatFile, saveChatText } from "./room-chat-file-edits.js";
import { forgetVersions } from "./room-file-versions.js";
import { type EditText, TEXT_EDITED_MAX_CHARS } from "./room-folder-shapes.js";
import { placeNow } from "./answer-places.js";
import { placeOf } from "./file-place.js";
import { peekInto, peeksHere, wordsOf } from "./file-words.js";
import { askerLeftSignal } from "./memorize-discussion-keep.js";
import { stillTheShownFile } from "./shown-file-changed.js";
import { isRoomJobId, readRoomJob } from "./room-jobs/jobs-store.js";
import { pathsBefore, whereItIsNow } from "./own-folder-names.js";
import { foldersShown, policyShownFor } from "./room-folders-shown.js";
import { chatFileOpenings, folderFileCommand, listRoomFolderLevel, openChatFileCopy, readRoomFolderFile, roomFolderFilePath, storedFileOpensAsNamed, takeFolderFileAction, viewRoomFolderFile, type WrittenCopy } from "./room-folder-files.js";

// ── Room files routes (files UI slice) ─────────────────────────────────────
// The shelf's HTTP face: list rows for the Attachments panel, take uploads onto the
// shelf, serve/preview user-added files, undo a staged upload, and export a
// snapshot to a user-picked folder. Room-made files keep flowing through the
// task-scoped /api/artifacts routes; these routes exist for what has no task.

/** The place a page asks about, as the answer's link holds it. */
const placeAsked = (query: unknown) => {
	const place = (query as { place?: unknown } | undefined)?.place;
	return typeof place === "string" ? placeOf(place) : null;
};

const ROOM_FILES_PREVIEW_IMAGE_TYPES: Record<string, string> = {
	".png": "image/png",
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
	".gif": "image/gif",
	".webp": "image/webp",
};

// Inline PDF preview (vision slice): served with the browser's own PDF viewer.
// The CSP keeps default-src 'none' but drops `sandbox` for THIS type only —
// the sandbox directive blocks the PDF viewer plugin outright, and a PDF
// response with nosniff cannot become a scriptable document. Everything else
// keeps the full artifact headers.
const ROOM_FILES_PDF_TYPE = "application/pdf";

/** A file's first bytes, which tell a PDF: null when they can't be read, as for one gone since its look. */
function readFileHead(absolutePath: string): Buffer | null {
	try {
		const fd = fs.openSync(absolutePath, "r");
		try {
			const head = Buffer.alloc(8192);
			const read = fs.readSync(fd, head, 0, 8192, 0);
			return head.subarray(0, read);
		} finally {
			fs.closeSync(fd);
		}
	} catch {
		return null;
	}
}

const ROOM_FILES_PDF_SECURITY_HEADERS: Record<string, string> = {
	"content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; img-src data:",
	"x-content-type-options": "nosniff",
	"referrer-policy": "no-referrer",
	"cache-control": "no-store",
};

const MAC_XATTR = "/usr/bin/xattr";

/**
 * Marks a copy of a chat file as downloaded, as a browser marks a download, so
 * the Mac or Windows warns before it runs: on a Mac Gatekeeper's quarantine
 * mark, set by the system's own xattr, by absolute path, with no shell; on
 * Windows the Internet zone's stream beside the file. Linux has no such mark.
 * A mark that can't be set (a disk without the place for it) is logged, the
 * file stays and the answer is false. A shared server marks nothing: the copy
 * it keeps is its own, and the person's browser marks the copy they download.
 */
async function markDownloaded(file: string, roomId: string): Promise<boolean> {
	if (isSharedServer()) return true;
	try {
		if (process.platform === "darwin") {
			const mark = `0081;${Math.floor(Date.now() / 1000).toString(16)};exxperts;`;
			await new Promise<void>((resolve, reject) => {
				execFile(MAC_XATTR, ["-s", "-w", "com.apple.quarantine", mark, file], { timeout: 5_000, env: {} }, (error) => (error ? reject(error) : resolve()));
			});
		} else if (process.platform === "win32") {
			fs.writeFileSync(`${file}:Zone.Identifier`, "[ZoneTransfer]\r\nZoneId=3\r\n");
		}
		return true;
	} catch (e) {
		app.log.warn({ code: (e as NodeJS.ErrnoException).code ?? null, roomId }, "a chat file's downloaded mark could not be set");
		return false;
	}
}

/**
 * Whether a copy carries the mark `markDownloaded` set, read back from the
 * system before its program starts: on a Mac through xattr, on Windows from the
 * Internet zone's stream. A disk that keeps no such mark, or a mark that can't
 * be read, answers no, and so does any other system.
 */
async function carriesDownloadedMark(file: string): Promise<boolean> {
	try {
		if (process.platform === "darwin") {
			const mark = await new Promise<string>((resolve, reject) => {
				execFile(MAC_XATTR, ["-p", "com.apple.quarantine", file], { timeout: 5_000, env: {}, encoding: "utf8" }, (error, printed) => (error ? reject(error) : resolve(printed)));
			});
			return mark.startsWith("0081;");
		}
		if (process.platform === "win32") return /^ZoneId=3\r?$/m.test(fs.readFileSync(`${file}:Zone.Identifier`, "utf8"));
	} catch {
		// Unread is no mark.
	}
	return false;
}

function roomFilesRoomId(req: any): string | null {
	const roomId = String((req.params as any).id ?? "").trim();
	if (!isValidPersistentAgentId(roomId) || !fs.existsSync(path.join(PERSISTENT_AGENTS_ROOT, roomId))) return null;
	settleRoom(roomId);
	return roomId;
}

// How each file route answers a room that isn't there. A route names its
// answer in its config too, so a paired device asking for a room hidden from
// it, or missing, gets exactly this answer (remote-routes.ts).
const roomNotFound = (reply: FastifyReply) => reply.code(404).send({ error: "Room not found." });
export const fileNotFound = (reply: FastifyReply) => reply.code(404).send({ error: "File not found." });
const servedFileNotFound = (reply: FastifyReply) => reply.headers(ARTIFACT_SECURITY_HEADERS).code(404).send({ error: "File not found." });
// Save refuses any request but the app's own at the computer before it looks
// for the room, so a paired device gets this whichever room it names.
const saveNotLocal = (reply: FastifyReply) => reply.code(403).send({ error: "Saving to a folder is only available from the local exxperts app.", code: "local_request_required" });

/**
 * A request from the app's own page at the computer, never a shared server's: a
 * paired device's is refused here too, should the remote gate before it ever
 * let one through.
 */
export function atTheComputer(req: any, action: "folder-files" | "open-file"): boolean {
	return !isSharedServer() && req.exxRemoteDevice === undefined && isLocalActionRequest(req, action);
}

/** A request from the app's own page at the computer, naming the action it asks for. */
function isLocalActionRequest(req: any, action: "save-file" | "folder-files" | "open-file"): boolean {
	const actionHeader = String(req.headers?.["x-exxperts-local-action"] ?? "").trim();
	if (actionHeader !== action) return false;
	if (!requestRemoteAddresses(req).some(isLoopbackAddress)) return false;
	const origin = req.headers?.origin;
	if (typeof origin === "string" && origin.trim() && !isLoopbackOrLocalhostOrigin(origin.trim())) return false;
	return true;
}

app.get("/api/persistent-agents/:id/files", { config: { missingRoom: roomNotFound } }, async (req, reply) => {
	const roomId = roomFilesRoomId(req);
	if (!roomId) return roomNotFound(reply);
	// Housekeeping rides the listing (the panel's entry point): finish staged
	// deletes whose undo window expired without a commit (closed tab, crash) and
	// heal any rename whose crash window left a journal. Both best-effort.
	try { sweepExpiredShelfTrash(roomId); } catch {}
	try { replayShelfRenameJournals(roomId); } catch {}
	try { sweepUnlockedPdfs(persistentRoomReadingCacheDirPath(roomId)); } catch {}
	// How a copy of each file opens in its program, at the computer only: a shared server opens nothing.
	const opensAs = isSharedServer() ? () => null : chatFileOpenings();
	const files = listShelfFilesWithOrigin(roomId).map((entry) => {
		const opens = opensAs(entry.name);
		const { pages, unreadable } = shelfFileReading(roomId, entry);
		return {
			name: entry.name,
			bytes: entry.bytes,
			mtimeMs: entry.mtimeMs,
			origin: entry.origin,
			...(entry.from ? { from: entry.from } : {}),
			...(entry.madeAt ? { madeAt: entry.madeAt } : {}),
			...(entry.madeFrom ? { madeFrom: entry.madeFrom } : {}),
			pages,
			extension: path.posix.extname(entry.name).toLowerCase(),
			...(unreadable ? { unreadable } : {}),
			...(opens ? { opens } : {}),
		};
	});
	return { files };
});

const UPLOAD_LANDING_TRIES = 5;

/** The name an earlier upload of these same bytes landed under, when its answer never went out. */
function landedUpload(shelfDir: string, unanswered: string, bytes: Buffer): string | null {
	let mark: { name?: unknown };
	try {
		mark = JSON.parse(fs.readFileSync(unanswered, "utf-8"));
	} catch {
		return null;
	}
	if (typeof mark.name !== "string") return null;
	try {
		return fs.readFileSync(path.join(shelfDir, validateShelfFilename(mark.name))).equals(bytes) ? mark.name : null;
	} catch {
		return null;
	}
}

/** Lands the bytes under a free name. Another server on this folder can take the name first, so the landing refuses rather than replaces, and the next free name is tried. */
function landUpload(roomId: string, shelfDir: string, unanswered: string, desiredName: string, bytes: Buffer): string {
	const taken = shelfNameTaken(roomId, shelfDir);
	for (let tries = 1; ; tries += 1) {
		const name = allocateShelfFilename(desiredName, taken);
		writeFileAtomic(unanswered, JSON.stringify({ name }) + "\n");
		try {
			writeFileAtomic(path.join(shelfDir, name), bytes, { hiddenTemp: true, exclusive: true });
			// Versions under this name are of a file that was deleted a moment ago.
			forgetVersions(roomId, path.join(shelfDir, name));
			return name;
		} catch (e) {
			if ((e as NodeJS.ErrnoException).code !== "EEXIST" || tries >= UPLOAD_LANDING_TRIES) throw e;
		}
	}
}

/**
 * What a kill left of the temporary files of an upload or of a room's edit.
 * An upload lands synchronously, but a room's edit may be writing one now: its
 * name carries this server start's mark, so it stays. Another server's caught
 * here fails and says so.
 */
function removeUploadLeftovers(shelfDir: string): void {
	for (const name of fs.readdirSync(shelfDir)) {
		if (name.startsWith(".") && name.includes(".tmp-") && !name.includes(IN_FLIGHT_TEMPORARY_MARK)) fs.rmSync(path.join(shelfDir, name), { force: true });
	}
}

const FILE_NOT_ARRIVED = "This file didn't arrive whole. Add it again.";

// Upload: base64 JSON like /api/skills/upload (no multipart anywhere in the
// app). 40 MB body limit covers the 25 MB shelf cap plus base64 inflation.
// Every file within the cap is kept, whatever its kind: it takes a
// collision-rule name on the shelf, carries the downloaded mark, and is read
// once (pdf, docx, pptx and the xlsx check through the isolated worker) so the
// response can state the result honestly: the staging chip shows exactly this.
// A kind the room can't read, or a file over a cap, is kept with its reason.
app.post("/api/persistent-agents/:id/files", { bodyLimit: 40 * 1024 * 1024, config: { missingRoom: roomNotFound, fileMost: SHELF_READ_MAX_FILE_BYTES } }, async (req, reply) => {
	const roomId = roomFilesRoomId(req);
	if (!roomId) return roomNotFound(reply);
	const body = (req.body ?? {}) as { filename?: unknown; contentBase64?: unknown };
	const desiredName = String(body.filename ?? "").trim();
	if (!desiredName) return reply.code(400).send({ error: "This file has no name. Give it one and add it again." });
	if (typeof body.contentBase64 !== "string") return reply.code(400).send({ error: FILE_NOT_ARRIVED });
	let bytes: Buffer;
	try {
		bytes = Buffer.from(body.contentBase64, "base64");
	} catch {
		return reply.code(400).send({ error: FILE_NOT_ARRIVED });
	}
	if (bytes.byteLength === 0) return reply.code(400).send({ error: "This file is empty." });
	if (bytes.byteLength > SHELF_READ_MAX_FILE_BYTES) {
		return reply.code(413).send({ error: fileTooBigLine(SHELF_READ_MAX_FILE_BYTES) });
	}
	const shelfDir = persistentRoomShelfDirPath(roomId);
	fs.mkdirSync(shelfDir, { recursive: true, mode: 0o700 });
	// The mark stands from before the file lands until the answer went out, so
	// the same file sent again after a kill gets its first landing back, never a
	// second copy. It is named for the file's name and bytes, so the same bytes
	// under two names keep a mark each. It holds a name only, and a dotfile never
	// shows on the shelf.
	const unanswered = path.join(shelfDir, `.upload-${crypto.createHash("sha256").update(desiredName).update("\0").update(bytes).digest("hex")}.json`);
	let name: string;
	try {
		const landed = landedUpload(shelfDir, unanswered, bytes);
		if (landed) {
			name = landed;
		} else {
			removeUploadLeftovers(shelfDir);
			name = landUpload(roomId, shelfDir, unanswered, desiredName, bytes);
		}
	} catch (e) {
		app.log.warn({ err: (e as Error).message, roomId }, "shelf upload write failed");
		return reply.code(500).send({ error: "The file could not be saved to this room's Files." });
	}
	tellFilesChanged(roomId);
	await markDownloaded(path.join(shelfDir, name), roomId);
	// Sniffed by the name it is kept under, as the listing does, so both give the same reason.
	const sniff = sniffShelfFileBuffer(bytes.subarray(0, 8192), name);
	reply.raw.once("finish", () => {
		try {
			fs.rmSync(unanswered, { force: true });
		} catch (e) {
			// Thrown here it would end the server for everyone; left behind it costs a stale mark.
			app.log.warn({ err: (e as Error).message, roomId }, "shelf upload mark could not be removed");
		}
	});
	// Parse once, honestly. A parse failure is reported, not hidden — the file
	// stays on the shelf (read_file will state the same failure) and the chip
	// carries the truth before the user commits the message.
	let pages: number | null = null;
	let parseNote: string | null = null;
	let unreadable: ShelfUnreadable | null = sniff.kind === "unreadable" ? sniff.reason : null;
	if (sniff.kind === "pdf" || sniff.kind === "docx" || sniff.kind === "pptx" || sniff.kind === "xlsx") {
		try {
			const parsed = await readShelfFileText(roomId, name);
			pages = parsed.pages;
			parseNote = parsed.pages !== null ? `${parsed.pages} page${parsed.pages === 1 ? "" : "s"}`
				: parsed.slides !== null ? `${parsed.slides} slide${parsed.slides === 1 ? "" : "s"}`
				: sniff.kind === "xlsx" ? "spreadsheet · previewed as a table" : "text extracted";
		} catch (e) {
			unreadable = shelfUnreadableOf(e);
			// What is said of a scan is written for the AI, which looks at its pages.
			if (!unreadable) parseNote = !(e instanceof PersistentRoomShelfError) ? "could not be parsed" : e.code === "no_text_layer" ? "scanned pages" : e.message;
		}
	} else if (sniff.kind === "image") {
		parseNote = "image · the room reads it visually";
	}
	if (unreadable) parseNote = SHELF_UNREADABLE_LINE[unreadable];
	return {
		name,
		bytes: bytes.byteLength,
		version: idOf(bytes),
		kind: sniff.kind,
		extension: path.posix.extname(name).toLowerCase(),
		...(pages !== null ? { pages } : {}),
		...(parseNote ? { parseNote } : {}),
		...(unreadable ? { unreadable } : {}),
	};
});

/**
 * The one check behind a chat file's download and its view: the room in the
 * path, and a name among the room's files. A room that isn't there, a name
 * outside its files and a dot name all get the same refusal, with the sandbox
 * headers, and null comes back.
 */
function roomFileOrRefuse(req: any, reply: any): ReturnType<typeof resolveShelfFilePath> | null {
	const roomId = roomFilesRoomId(req);
	try {
		if (roomId) return resolveShelfFilePath(roomId, String((req.params as { name?: string }).name ?? ""));
	} catch {
		// Not one of the room's files: refused below, as a room that isn't there.
	}
	servedFileNotFound(reply);
	return null;
}

/** Whether the chat file in the path is still the one the page shows (shown-file-changed.ts). Every check of the request comes after it: the file may be another by then. */
async function chatFileAsShown(req: any, reply: any): Promise<boolean> {
	const roomId = roomFilesRoomId(req);
	try {
		return roomId !== null && await stillTheShownFile(req, reply, resolveShelfFilePath(roomId, String(req.params.name ?? "")).absolutePath);
	} catch {
		return false;
	}
}

/** The same for a file of the room's folders. */
async function folderFileAsShown(req: any, reply: any, roomId: string): Promise<boolean> {
	const asked = req.query?.path;
	const policy = policyShownFor(roomId, asked);
	try {
		return policy !== null && typeof asked === "string" && await stillTheShownFile(req, reply, roomFolderFilePath(policy, whereItIsNow(roomId)(asked)));
	} catch {
		return false;
	}
}

// Serve a shelf file. Inline preview only for the sandbox-safe set (the
// artifact CSP rides every response) plus images; everything else downloads
// with ?download=1 or is refused — never sniffed into an inline document.
app.get("/api/persistent-agents/:id/files/:name", { config: { missingRoom: servedFileNotFound } }, async (req, reply) => {
	if (await chatFileAsShown(req, reply)) return reply.headers(ARTIFACT_SECURITY_HEADERS).code(304).send();
	const resolved = roomFileOrRefuse(req, reply);
	if (!resolved) return reply;
	const extension = path.posix.extname(resolved.name).toLowerCase();
	// PDFs sniff before they get the plugin-permitting header set: a non-PDF
	// byte stream named .pdf keeps the full sandboxed headers.
	const head = extension === ".pdf" ? readFileHead(resolved.absolutePath) : undefined;
	// Gone since it was looked at, as below: without this it would read as a kind that has no preview.
	if (head === null) return servedFileNotFound(reply.removeHeader("etag"));
	const isPdf = head !== undefined && sniffShelfFileBuffer(head, resolved.name).kind === "pdf";
	reply.headers(isPdf ? ROOM_FILES_PDF_SECURITY_HEADERS : ARTIFACT_SECURITY_HEADERS);
	if (resolved.stat.size > 40_000_000) return reply.code(413).send({ error: "File is too large to serve." });
	const download = String((req.query as any)?.download ?? "") === "1";
	const inlineType = (isPdf ? ROOM_FILES_PDF_TYPE : null) ?? artifactContentType(extension) ?? ROOM_FILES_PREVIEW_IMAGE_TYPES[extension] ?? null;
	if (!download && !inlineType) return reply.code(415).send({ error: "This file type has no inline preview. Use download." });
	const bytes = await openedFile(resolved.absolutePath);
	// Gone since it was looked at: answered as one that wasn't there then, with no version.
	if (!bytes) return servedFileNotFound(reply.removeHeader("etag"));
	if (download) reply.header("content-disposition", attachmentNamed(resolved.name));
	reply.header("content-length", String(resolved.stat.size));
	return reply.type(inlineType ?? "application/octet-stream").send(bytes);
});

// A Word, Excel or PowerPoint file's own bytes for the side panel, whose
// engines draw it in a sealed frame with no network, sent only once the
// server's checks pass them (readShelfOfficeFile); any other kind has no view.
// A shared server has none at all: it keeps every file as it shows today
// until a render process with no network exists, so it refuses this route itself.
app.get("/api/persistent-agents/:id/files/:name/view", { config: { missingRoom: servedFileNotFound } }, async (req, reply) => {
	if (isSharedServer()) {
		reply.headers(ARTIFACT_SECURITY_HEADERS);
		return reply.code(404).send({ error: "Not found." });
	}
	if (await chatFileAsShown(req, reply)) return reply.headers(ARTIFACT_SECURITY_HEADERS).code(304).send();
	const resolved = roomFileOrRefuse(req, reply);
	if (!resolved) return reply;
	reply.headers(ARTIFACT_SECURITY_HEADERS);
	try {
		if (!shelfOfficeKind(resolved.name)) return reply.code(415).send({ error: "This kind of file has no view.", code: "kind" });
		// A page that closes or moves on before the answer ends the check. The type is set only once the bytes pass,
		// so a refusal below still goes out as JSON.
		const bytes = await readShelfOfficeFile(resolved, askerLeftSignal(reply.raw));
		return reply.type("application/octet-stream").send(bytes);
	} catch (error) {
		const refusal = shelfViewRefusal(error);
		return reply.code(refusal.status).send(refusal.body);
	}
});

// A look inside a Word, Excel or PowerPoint file for its card: its first lines, read once for each save. No view on a
// shared server, so no look either.
app.get("/api/persistent-agents/:id/files/:name/peek", { config: { missingRoom: servedFileNotFound } }, async (req, reply) => {
	if (isSharedServer()) return reply.code(404).send({ error: "Not found." });
	const resolved = roomFileOrRefuse(req, reply);
	if (!resolved) return reply;
	if (!peeksHere(resolved.name)) return reply.code(415).send({ error: "This kind of file has no look inside.", code: "kind" });
	try {
		const lines = await peekInto(`${resolved.absolutePath}#${resolved.stat.mtimeMs}#${resolved.stat.size}`, resolved.name, async () => {
			if (resolved.stat.size > SHELF_READ_MAX_FILE_BYTES) throw new Error("too large");
			return fs.promises.readFile(resolved.absolutePath);
		});
		return { lines };
	} catch {
		return reply.code(422).send({ error: "The file could not be shown.", code: "damaged" });
	}
});

// Where the words an answer rests on stand in the file as it is now (answer-places.ts): the panel opens there.
app.get("/api/persistent-agents/:id/files/:name/place", { config: { missingRoom: servedFileNotFound } }, async (req, reply) => {
	if (isSharedServer()) return reply.code(404).send({ error: "Not found." });
	const place = placeAsked(req.query);
	if (!place) return reply.code(400).send({ error: "Name a place in the file.", code: "place_required" });
	const resolved = roomFileOrRefuse(req, reply);
	if (!resolved) return reply;
	if (resolved.stat.size > SHELF_READ_MAX_FILE_BYTES) return { state: "unread" };
	try {
		return await placeNow({ ...place, file: resolved.name }, await fs.promises.readFile(resolved.absolutePath));
	} catch {
		return { state: "unread" };
	}
});

// Unified delete (files-management slice): the ONE delete path with one
// semantics — Delete really deletes (bytes + reading cache), with an undo
// window. Stage moves the file into the hidden holding dir, so panel, folder
// and manifest agree the instant the user acts; undo brings it back; commit
// (toast expiry, or immediately for the staging chip's ✕) makes the bytes go.
// The old direct DELETE route retired with this: it could delete
// ledger-referenced room-made files with no undo and no confirm.
app.post("/api/persistent-agents/:id/files/:name/delete", { config: { missingRoom: fileNotFound } }, async (req, reply) => {
	const roomId = roomFilesRoomId(req);
	if (!roomId) return fileNotFound(reply);
	const name = String((req.params as any).name ?? ""), version = ((req.body ?? {}) as { version?: unknown }).version;
	try {
		// A file moved to another room, or back, goes only while it is still what was copied: a save since then stands nowhere else.
		if (version !== undefined && idOf(fs.readFileSync(resolveShelfFilePath(roomId, name).absolutePath)) !== version) return reply.code(409).send({ code: "file_changed", error: "The file has changed meanwhile. It is still there." });
		// The token names THIS delete's holding slot: undo/commit reference it, so
		// two windows on the same name never collide or eat each other's bytes.
		const token = stageShelfFileDelete(roomId, name);
		tellFilesChanged(roomId);
		return { ok: true, token };
	} catch (e) {
		if (e instanceof PersistentRoomShelfError && e.code === "file_not_found") return reply.code(404).send({ error: "File not found." });
		return reply.code(400).send({ error: "The file could not be deleted." });
	}
});

app.post("/api/persistent-agents/:id/files/:name/delete/undo", { config: { missingRoom: fileNotFound } }, async (req, reply) => {
	const roomId = roomFilesRoomId(req);
	if (!roomId) return fileNotFound(reply);
	const token = String(((req.body ?? {}) as { token?: unknown }).token ?? "");
	try {
		const name = undoShelfFileDelete(roomId, token);
		tellFilesChanged(roomId);
		return { name };
	} catch (e) {
		if (e instanceof PersistentRoomShelfError && e.code === "file_not_found") return reply.code(404).send({ error: "There is nothing to restore — the undo window has passed." });
		return reply.code(400).send({ error: "The file could not be restored." });
	}
});

app.post("/api/persistent-agents/:id/files/:name/delete/commit", { config: { missingRoom: fileNotFound } }, async (req, reply) => {
	const roomId = roomFilesRoomId(req);
	if (!roomId) return fileNotFound(reply);
	const token = String(((req.body ?? {}) as { token?: unknown }).token ?? "");
	try {
		commitShelfFileDelete(roomId, token);
	} catch {
		// Commit is idempotent housekeeping; the expiry sweep retries anything stuck.
	}
	return { ok: true };
});

// Inline rename (files-management slice): fs rename under the collision rule
// plus the journal-guarded ledger rewrite, so room-made origin stories and
// viewer links survive; the manifest picks the new name up next turn.
app.post("/api/persistent-agents/:id/files/:name/rename", { config: { missingRoom: fileNotFound } }, async (req, reply) => {
	const roomId = roomFilesRoomId(req);
	if (!roomId) return fileNotFound(reply);
	const newName = String(((req.body ?? {}) as { newName?: unknown }).newName ?? "").trim();
	if (!newName) return reply.code(400).send({ error: "newName is required." });
	try {
		const result = renameShelfFile(roomId, String((req.params as any).name ?? ""), newName);
		if (!result.unchanged) tellFilesChanged(roomId);
		return { name: result.name, collided: result.collided, unchanged: result.unchanged };
	} catch (e) {
		if (e instanceof PersistentRoomShelfError && e.code === "file_not_found") return reply.code(404).send({ error: "File not found." });
		if (e instanceof PersistentRoomShelfError) return reply.code(400).send({ error: e.message });
		return reply.code(400).send({ error: "The file could not be renamed." });
	}
});

// The password of a PDF, typed in the open file, so that the room can read it too (unlock-pdf.ts). It goes to the file's reader
// and nowhere else: no line here or in the log may hold it.
app.post("/api/persistent-agents/:id/files/:name/unlock", { config: { missingRoom: fileNotFound } }, async (req, reply) => {
	const roomId = roomFilesRoomId(req);
	if (!roomId || isSharedServer()) return fileNotFound(reply);
	let file: ReturnType<typeof resolveShelfFilePath>;
	let bytes: Buffer;
	try {
		file = resolveShelfFilePath(roomId, String((req.params as any).name ?? ""));
		bytes = fs.readFileSync(file.absolutePath);
	} catch {
		return reply.code(404).send({ error: "File not found." });
	}
	try {
		const { pages } = await unlockPdf(roomId, { name: file.name, bytes, inChat: true }, ((req.body ?? {}) as { password?: unknown }).password);
		tellFilesChanged(roomId);
		return { pages };
	} catch (e) {
		if (e instanceof PersistentRoomShelfError) return reply.code(400).send({ error: e.message, code: e.code });
		return reply.code(422).send({ error: "The room can't read this file.", code: "not_readable" });
	}
});

// 💾 Save… — export a snapshot of a shelf file into a folder the user picked
// with the native chooser. Local-action guarded like the chooser itself; the
// destination must be an existing directory outside the app's own state.
app.post("/api/persistent-agents/:id/files/:name/save", { config: { missingRoom: saveNotLocal } }, async (req, reply) => {
	if (!isLocalActionRequest(req, "save-file")) return saveNotLocal(reply);
	const roomId = roomFilesRoomId(req);
	if (!roomId) return fileNotFound(reply);
	let resolved: ReturnType<typeof resolveShelfFilePath>;
	try {
		resolved = resolveShelfFilePath(roomId, String((req.params as any).name ?? ""));
	} catch {
		return reply.code(404).send({ error: "File not found." });
	}
	const body = (req.body ?? {}) as { targetDir?: unknown; overwrite?: unknown; rename?: unknown; saveAs?: unknown };
	const targetDirRaw = String(body.targetDir ?? "").trim();
	if (!targetDirRaw || !path.isAbsolute(targetDirRaw)) return reply.code(400).send({ error: "targetDir must be an absolute folder path." });
	// Save… ships a filename field pre-filled with the shelf name; the export
	// (and its collision flow below) keys off the chosen name. Coerced to one
	// plain segment — the folder choice stays the only place a path is picked.
	let exportName = resolved.name;
	if (body.saveAs !== undefined) {
		try {
			exportName = validateShelfFilename(sanitizeShelfFilename(String(body.saveAs ?? "")));
		} catch {
			return reply.code(400).send({ error: "The chosen file name is not valid." });
		}
	}
	const overwrite = body.overwrite === true;
	const rename = body.rename === true;
	if (overwrite && rename) return reply.code(400).send({ error: "overwrite and rename are mutually exclusive." });
	let targetDir: string;
	try {
		targetDir = fs.realpathSync.native(targetDirRaw);
		if (!fs.statSync(targetDir).isDirectory()) throw new Error("not a directory");
	} catch {
		return reply.code(400).send({ error: "The chosen folder no longer exists." });
	}
	// Never export INTO the app's own state — snapshots leave the app, they do
	// not silently create second truths inside it. Compare realpaths: targetDir
	// was resolved above, so the state root must be resolved the same way
	// (macOS /var vs /private/var would otherwise defeat the prefix check).
	let stateRoot = path.join(stateHome(), ".exxperts");
	try {
		stateRoot = fs.realpathSync.native(stateRoot);
	} catch {
		// State root missing entirely — nothing to protect.
	}
	if (targetDir === stateRoot || targetDir.startsWith(stateRoot + path.sep)) {
		return reply.code(400).send({ error: "Pick a folder outside the app's own storage." });
	}
	const confined = (candidateName: string): string | null => {
		const candidate = path.resolve(targetDir, candidateName);
		return candidate !== targetDir && candidate.startsWith(targetDir + path.sep) ? candidate : null;
	};
	const destPath = confined(exportName);
	if (!destPath) return reply.code(400).send({ error: "The file name cannot land in the chosen folder." });
	if (!overwrite && !rename && nameIsTaken(destPath)) {
		return reply.code(409).send({ error: "A file with this name already exists in the chosen folder.", code: "exists", name: exportName });
	}
	let savedTo = destPath;
	try {
		const content = fs.readFileSync(resolved.absolutePath);
		if (rename) {
			const parsed = path.parse(exportName);
			let written = false;
			for (let suffix = 1; suffix <= 200; suffix += 1) {
				const candidateName = suffix === 1 ? exportName : `${parsed.name}-${suffix}${parsed.ext}`;
				const candidate = confined(candidateName);
				if (!candidate) return reply.code(400).send({ error: "The file name cannot land in the chosen folder." });
				if (nameIsTaken(candidate)) continue;
				try {
					fs.writeFileSync(candidate, content, { flag: "wx", mode: 0o644 });
					savedTo = candidate;
					written = true;
					break;
				} catch (e) {
					if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
				}
			}
			if (!written) return reply.code(500).send({ error: "Could not find a free name in the chosen folder." });
		} else {
			if (!overwrite) fs.writeFileSync(destPath, content, { flag: "wx", mode: 0o644 });
			else if (!(await writeReplacingNoLink(destPath, content, 0o644))) {
				return reply.code(400).send({ error: "The file with this name in the chosen folder is a shortcut to somewhere else, so it was not replaced. Use Keep both, or pick another name." });
			}
		}
	} catch (e) {
		if ((e as NodeJS.ErrnoException).code === "EEXIST") {
			return reply.code(409).send({ error: "A file with this name already exists in the chosen folder.", code: "exists", name: exportName });
		}
		return reply.code(500).send({ error: "The file could not be saved to the chosen folder." });
	}
	await markDownloaded(savedTo, roomId);
	return { savedTo };
});

/** The most names a copy tries in Downloads before it gives up. */
const DOWNLOAD_NAMES_TRIED = 8;

/**
 * A fresh copy of a chat file in the person's Downloads folder, written once,
 * at a path of its own that no Open used before: the name with a random part,
 * "name (3f9a0c12d4e7).docx", so a program that remembers a path, as Office
 * remembers a document it was told to trust, never takes this copy for an
 * earlier one. Never replaces a file there.
 */
function copyToDownloads(fileName: string, content: Buffer): { copy: string; written: WrittenCopy } {
	const downloads = path.join(os.homedir(), "Downloads");
	fs.mkdirSync(downloads, { recursive: true });
	// The folder may be a link to another drive; the copy is checked by its real path before it opens.
	const folder = fs.realpathSync.native(downloads);
	const { name, ext } = path.parse(fileName);
	for (let tried = 0; tried < DOWNLOAD_NAMES_TRIED; tried += 1) {
		const candidate = path.join(folder, `${name} (${crypto.randomBytes(6).toString("hex")})${ext}`);
		let fd: number;
		try {
			fd = fs.openSync(candidate, "wx", 0o644);
		} catch (e) {
			if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
			continue;
		}
		try {
			fs.writeFileSync(fd, content);
			return { copy: candidate, written: { file: fs.fstatSync(fd, { bigint: true }), digest: crypto.createHash("sha256").update(content).digest("hex") } };
		} finally {
			fs.closeSync(fd);
		}
	}
	throw new Error("no free name in Downloads");
}

/** The room a chat file's Open names, as the request gives it: the file itself is checked by roomFileOrRefuse. */
type ChatFileParams = { id?: unknown };

// Open in its program: a fresh copy of a chat file, outside the room, opened on
// the person's click at the computer. The stored file is never opened. Only the
// app's own page there, never a paired device (remote-route-policy.ts) or a
// shared server; a kind a chat file doesn't open in (room-folder-files.ts,
// chatFileOpens) makes no copy. The copy carries the downloaded mark, read back
// before any program sees it.
app.post("/api/persistent-agents/:id/files/:name/open", async (req, reply) => {
	const { id: roomId } = req.params as ChatFileParams;
	if (!atTheComputer(req, "open-file")) {
		return reply.code(403).send({ error: "A file opens in its program only in the app on its computer.", code: "local_request_required" });
	}
	const resolved = roomFileOrRefuse(req, reply);
	if (!resolved) return reply;
	// A kind that doesn't open, or a .docx, .xlsx or .pptx that is no zip package, makes no copy.
	if (!chatFileOpenings()(resolved.name) || !(await storedFileOpensAsNamed(resolved.absolutePath))) return reply.code(400).send({ error: "This doesn't open from here.", code: "not_opened_here" });
	let copy: string;
	let written: WrittenCopy;
	try {
		({ copy, written } = copyToDownloads(resolved.name, fs.readFileSync(resolved.absolutePath)));
	} catch (e) {
		app.log.warn({ code: (e as NodeJS.ErrnoException).code ?? null }, "a chat file's copy could not be made in Downloads");
		return reply.code(500).send({ error: "That file couldn't be opened.", code: "open_failed" });
	}
	// Without its mark the system wouldn't warn before the copy runs anything: it stays, as a download would, and nothing opens.
	if (!(await markDownloaded(copy, String(roomId ?? "")))) return reply.code(500).send({ error: "That file couldn't be opened.", code: "open_failed" });
	try {
		const outcome = await openChatFileCopy(copy, written, () => carriesDownloadedMark(copy));
		if (!outcome.ok) return reply.code(outcome.status).send({ error: outcome.code === "open_failed" ? "That file couldn't be opened." : "This doesn't open from here.", code: outcome.code });
		return { ok: true };
	} catch (e) {
		const refused = folderRefusal(e);
		return reply.code(refused.status).send(refused.body);
	}
});

/** The copy made of each report, while its words stay the same: a second press opens or shows that file, and leaves no second one in Downloads. */
const reportCopies = new Map<string, { copy: string; written: WrittenCopy }>();

function reportCopy(job: { id: string; name: string; result: string }): { copy: string; written: WrittenCopy } {
	const content = Buffer.from(job.result, "utf8");
	const digest = crypto.createHash("sha256").update(content).digest("hex");
	const before = reportCopies.get(job.id);
	try {
		if (before?.written.digest === digest && crypto.createHash("sha256").update(fs.readFileSync(before.copy)).digest("hex") === digest) {
			const file = fs.lstatSync(before.copy, { bigint: true });
			if (file.isFile() && file.ino === before.written.file.ino && file.dev === before.written.file.dev) return before;
		}
	} catch { /* moved or deleted by the person: a new copy */ }
	// Explorer splits what it is given at a comma, so the name has none.
	const name = job.name.replace(/[\\/:*?"<>|,\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").replace(/^[. ]+|[. ]+$/g, "").slice(0, 80).trim() || "Report";
	const made = copyToDownloads(`${name}.md`, content);
	reportCopies.set(job.id, made);
	return made;
}

// A long job's report in its program, or shown where it is, on the person's click at the computer: a copy in Downloads with the
// downloaded mark, under every check a chat file's copy passes. Never a paired device or a shared server.
app.post("/api/persistent-agents/:id/jobs/:jobId/report", async (req, reply) => {
	if (!atTheComputer(req, "open-file")) return reply.code(403).send({ error: "A report opens in its program only in the app on its computer.", code: "local_request_required" });
	const { jobId } = req.params as { jobId?: string };
	const { action } = (req.body ?? {}) as { action?: unknown };
	const roomId = roomFilesRoomId(req);
	const job = roomId && isRoomJobId(String(jobId ?? "")) ? readRoomJob(roomId, String(jobId)) : null;
	if (!roomId || !job?.result) return reply.code(404).send({ error: "This report is gone.", code: "report_gone" });
	if (action !== "open" && action !== "show") return reply.code(400).send({ error: "Say open or show.", code: "action_required" });
	// Where this computer opens nothing, no copy is left behind.
	if (!folderFileCommand(action, "report.md")) return reply.code(400).send({ error: "This doesn't open from here.", code: "not_opened_here" });
	try {
		const { copy, written } = reportCopy({ id: job.id, name: job.name, result: job.result });
		if (!(await markDownloaded(copy, roomId))) return reply.code(500).send({ error: "That file couldn't be opened.", code: "open_failed" });
		const outcome = await openChatFileCopy(copy, written, () => carriesDownloadedMark(copy), process.platform, action);
		if (!outcome.ok) return reply.code(outcome.status).send({ error: "That file couldn't be opened.", code: outcome.code });
		return { ok: true };
	} catch (e) {
		app.log.warn({ code: (e as NodeJS.ErrnoException).code ?? null }, "a report's copy could not be opened");
		return reply.code(500).send({ error: "That file couldn't be opened.", code: "open_failed" });
	}
});

// The room's folder and its Also allowed folders, for the Files panel at the
// computer (room-folder-files.ts): only the app's own page there, never a
// paired device (remote-route-policy.ts) and never a shared server, where a
// room has no folder on a computer. Each request goes through the room's fence.
function folderFilesRoom(req: any): { roomId: string } | { status: number; body: { error: string; code: string } } {
	if (!atTheComputer(req, "folder-files")) return { status: 403, body: { error: "A room's folder opens only in the app on its computer.", code: "local_request_required" } };
	const roomId = roomFilesRoomId(req);
	return roomId ? { roomId } : { status: 404, body: { error: "Room not found.", code: "room_not_found" } };
}

/** A path the fence refused, as the panel is told: it says only that the place doesn't open, or that the file is only online. */
function folderRefusal(e: unknown): { status: number; body: { error: string; code: string } } {
	if (e instanceof RoomFilesError && e.code === "only_online") return { status: 504, body: { error: e.message, code: e.code } };
	if (e instanceof RoomFilesError) return { status: e.code === "file_not_found" || e.code === "path_not_found" ? 404 : 403, body: { error: "This doesn't open from here.", code: e.code } };
	return { status: 500, body: { error: "This folder can't be read right now.", code: "not_readable" } };
}

// No path: the places the room reads files from. A path: one level of one of them.
app.get("/api/persistent-agents/:id/folder", async (req, reply) => {
	const room = folderFilesRoom(req);
	if ("status" in room) return reply.code(room.status).send(room.body);
	const asked = (req.query as { path?: unknown } | undefined)?.path;
	const policy = policyShownFor(room.roomId, asked);
	if (asked === undefined) {
		return foldersShown(room.roomId);
	}
	if (typeof asked !== "string" || !policy) return reply.code(400).send({ error: "Name a folder of this room's.", code: "path_required" });
	try {
		const folder = whereItIsNow(room.roomId)(asked);
		return { ...(await listRoomFolderLevel(policy, folder)), changes: folderTakesChanges(policy, folder) };
	} catch (e) {
		const refused = folderRefusal(e);
		return reply.code(refused.status).send(refused.body);
	}
});

// Open a file in its program, or show a file or folder in Finder or Explorer. Nothing is changed.
app.post("/api/persistent-agents/:id/folder/open", async (req, reply) => {
	const room = folderFilesRoom(req);
	if ("status" in room) return reply.code(room.status).send(room.body);
	const { path: asked, action } = (req.body ?? {}) as { path?: unknown; action?: unknown };
	const policy = policyShownFor(room.roomId, asked);
	if (typeof asked !== "string" || (action !== "open" && action !== "show") || !policy) return reply.code(400).send({ error: "Name a file of this room's folders, and open or show.", code: "path_required" });
	try {
		const outcome = await takeFolderFileAction(policy, whereItIsNow(room.roomId)(asked), action);
		if (!outcome.ok) return reply.code(outcome.status).send({ error: outcome.code === "open_failed" ? "That file couldn't be opened." : "This doesn't open from here.", code: outcome.code });
		return { ok: true };
	} catch (e) {
		const refused = folderRefusal(e);
		return reply.code(refused.status).send(refused.body);
	}
});

// A folder file's bytes, for the side panel to draw at the computer: only ever
// a download, with the sandbox headers, so nothing in it is a page of the app's
// own. Past the size a chat file is read at, no bytes and the too-big line.
app.get("/api/persistent-agents/:id/folder/file", async (req, reply) => {
	reply.headers(ARTIFACT_SECURITY_HEADERS);
	const room = folderFilesRoom(req);
	if ("status" in room) return reply.code(room.status).send(room.body);
	if (await folderFileAsShown(req, reply, room.roomId)) return reply.code(304).send();
	const asked = (req.query as { path?: unknown } | undefined)?.path;
	const policy = policyShownFor(room.roomId, asked);
	if (typeof asked !== "string" || !policy) return reply.code(400).send({ error: "Name a file of this room's folders.", code: "path_required" });
	try {
		const { bytes } = await readRoomFolderFile(policy, whereItIsNow(room.roomId)(asked));
		// No name: the page draws the bytes, or saves them under the name it knows, and one outside Latin-1 can't go in a header.
		reply.header("content-disposition", "attachment");
		reply.header("content-length", String(bytes.length));
		return reply.type("application/octet-stream").send(bytes);
	} catch (e) {
		if (shelfUnreadableOf(e) === "too_large") return reply.code(413).send({ error: "The file is too large to show.", code: "too_large" });
		const refused = folderRefusal(e);
		return reply.code(refused.status).send(refused.body);
	}
});

// A folder Word, Excel or PowerPoint file's own bytes once the same checks as a
// chat file's view pass them, and only ever as a download.
app.get("/api/persistent-agents/:id/folder/view", async (req, reply) => {
	reply.headers(ARTIFACT_SECURITY_HEADERS);
	const room = folderFilesRoom(req);
	if ("status" in room) return reply.code(room.status).send(room.body);
	if (await folderFileAsShown(req, reply, room.roomId)) return reply.code(304).send();
	const asked = (req.query as { path?: unknown } | undefined)?.path;
	const policy = policyShownFor(room.roomId, asked);
	if (typeof asked !== "string" || !policy) return reply.code(400).send({ error: "Name a file of this room's folders.", code: "path_required" });
	try {
		const bytes = await viewRoomFolderFile(policy, whereItIsNow(room.roomId)(asked), askerLeftSignal(reply.raw));
		if (bytes === null) return reply.code(415).send({ error: "This kind of file has no view.", code: "kind" });
		reply.header("content-disposition", "attachment");
		return reply.type("application/octet-stream").send(bytes);
	} catch (e) {
		if (e instanceof RoomFilesError) {
			const refused = folderRefusal(e);
			return reply.code(refused.status).send(refused.body);
		}
		if (shelfUnreadableOf(e) === "too_large") return reply.code(413).send({ error: "The file is too large to show.", code: "too_large" });
		return reply.code(422).send({ error: "The file could not be shown.", code: "damaged" });
	}
});

// The same for a folder file, at the computer as every folder route.
app.get("/api/persistent-agents/:id/folder/place", async (req, reply) => {
	const room = folderFilesRoom(req);
	if ("status" in room) return reply.code(room.status).send(room.body);
	const asked = (req.query as { path?: unknown } | undefined)?.path;
	const place = placeAsked(req.query);
	const policy = policyShownFor(room.roomId, asked);
	if (typeof asked !== "string" || !place || !policy) return reply.code(400).send({ error: "Name a file of this room's folders and a place in it.", code: "path_required" });
	try {
		return await placeNow({ ...place, file: path.basename(asked) }, (await readRoomFolderFile(policy, whereItIsNow(room.roomId)(asked))).bytes);
	} catch (e) {
		if (shelfUnreadableOf(e) === "too_large") return { state: "unread" };
		const refused = folderRefusal(e);
		return reply.code(refused.status).send(refused.body);
	}
});

/** Answers one of the folder's file routes: the room, its rules and the file named, then what `take` does with them, or the plain refusal. */
export async function withFolderFile(req: any, reply: FastifyReply, named: unknown, take: (policy: PersistentRoomCapabilityPolicy, file: string, roomId: string) => Promise<unknown>): Promise<unknown> {
	const room = folderFilesRoom(req);
	if ("status" in room) return reply.code(room.status).send(room.body);
	const policy = policyShownFor(room.roomId, named);
	if (typeof named !== "string" || !policy) return reply.code(400).send({ error: "Name a file of this room's folders.", code: "path_required" });
	try {
		return await take(policy, whereItIsNow(room.roomId)(named), room.roomId);
	} catch (e) {
		if (e instanceof RoomFilesError && SAID_AS_IT_IS.has(e.code)) return reply.code(e.code === "path_not_found" ? 404 : 409).send({ error: e.message, code: e.code });
		if (e instanceof PersistentRoomShelfError) return reply.code(400).send({ error: e.message, code: e.code });
		const refused = folderRefusal(e);
		return reply.code(refused.status).send(refused.body);
	}
}

/** Refusals whose words are for the person: a name that is taken, a version that is gone. */
const SAID_AS_IT_IS = new Set(["file_exists", "file_changed", "no_space", "not_editable", "file_open"]);

// The earlier versions of a file the room changed (room-folder-changes.ts): the list, one version's bytes or words, and the way back.
app.get("/api/persistent-agents/:id/folder/versions", async (req, reply) => {
	const { path: asked } = req.query as { path?: unknown };
	return withFolderFile(req, reply, asked, folderFileVersions);
});

/** An earlier version: its words, or its bytes, only ever as a download. */
async function versionSent(reply: FastifyReply, name: string, bytes: Buffer, words: boolean): Promise<unknown> {
	reply.headers(ARTIFACT_SECURITY_HEADERS);
	const left = askerLeftSignal(reply.raw);
	if (words) return { lines: await wordsOf(bytes, name, left) };
	reply.header("content-disposition", "attachment");
	return reply.type("application/octet-stream").send(shelfOfficeKind(name) ? await checkOfficeBytes(bytes, name, left) : bytes);
}

app.get("/api/persistent-agents/:id/folder/version", async (req, reply) => {
	const { path: asked, version, words } = req.query as { path?: unknown; version?: unknown; words?: unknown };
	return withFolderFile(req, reply, asked, async (policy, file) => {
		const { name, bytes } = await folderFileVersion(policy, file, String(version ?? ""));
		return versionSent(reply, name, bytes, words === "1");
	});
});

app.post("/api/persistent-agents/:id/folder/version", async (req, reply) => {
	const { path: asked, version, seen } = (req.body ?? {}) as { path?: unknown; version?: unknown; seen?: unknown };
	return withFolderFile(req, reply, asked, (policy, file) => goBackTo(policy, file, String(version ?? ""), typeof seen === "string" ? seen : undefined));
});

// A text the person changes themselves beside the chat (room-file-edits.ts): the text with its version, and each save over that version.
app.get("/api/persistent-agents/:id/folder/text", async (req, reply) => {
	reply.header("cache-control", "no-store");
	const { path: asked } = req.query as { path?: unknown };
	return withFolderFile(req, reply, asked, async (policy, file, roomId): Promise<EditText> => {
		const was = pathsBefore(roomId, file);
		return { ...(await textForEdit(policy, file)), ...(was.length > 0 && { was }) };
	});
});

// A character is at most six bytes on its way: a control sign written as \u0000.
const TEXT_SAVE = { bodyLimit: TEXT_EDITED_MAX_CHARS * 6 + 64 * 1024 };

/** What a save brings, or null for one that didn't arrive whole. */
function textSaveOf(body: unknown): TextSave | null {
	const { from, text, editing, aside, over } = (body ?? {}) as Record<string, unknown>;
	if (typeof from !== "string" || typeof text !== "string" || typeof editing !== "string" || !/^[0-9a-f]{16}$/.test(editing)) return null;
	return { from, text, editing, aside: aside === true, over: over === "anyway" ? over : over === true };
}
const notWhole = (reply: FastifyReply) => reply.code(400).send({ error: "This save didn't arrive whole.", code: "not_whole" });

/** A save, or the file as it is now where it changed meanwhile. */
async function savedOrNow(reply: FastifyReply, save: () => Promise<unknown>): Promise<unknown> {
	try {
		return await save();
	} catch (e) {
		if (e instanceof NotKept) return reply.code(409).send({ error: e.message, code: "not_kept" });
		if (e instanceof ChangedMeanwhile) return reply.code(409).send({ error: e.message, code: "changed_meanwhile", now: e.now });
		throw e;
	}
}

app.post("/api/persistent-agents/:id/folder/text", TEXT_SAVE, async (req, reply) => {
	const save = textSaveOf(req.body);
	if (!save) return notWhole(reply);
	return withFolderFile(req, reply, (req.body as { path?: unknown }).path, (policy, file) => savedOrNow(reply, () => saveEditedText(policy, file, save)));
});

/** Answers one of the ways a person changes a chat file beside the chat. A shared server has none: it draws no file in the page, and keeps no versions. */
async function withChatFile(req: any, reply: FastifyReply, take: (roomId: string, name: string) => Promise<unknown>): Promise<unknown> {
	const roomId = isSharedServer() ? null : roomFilesRoomId(req);
	if (!roomId) return fileNotFound(reply);
	reply.header("cache-control", "no-store");
	try {
		return await take(roomId, String(req.params.name ?? ""));
	} catch (e) {
		if (e instanceof PersistentRoomShelfError) return fileNotFound(reply);
		if (e instanceof RoomFilesError) return reply.code(e.code === "path_not_found" ? 404 : 409).send({ error: e.message, code: e.code });
		app.log.warn({ code: (e as NodeJS.ErrnoException).code ?? null, roomId }, "a chat file could not be changed");
		return reply.code(500).send({ error: "The file could not be changed." });
	}
}
/** What was written over a chat file, told to every page; the new file carries the downloaded mark as the one before did. */
async function chatFileChanged<T>(roomId: string, name: string, result: T): Promise<T> {
	tellFilesChanged(roomId);
	await markDownloaded(path.join(persistentRoomShelfDirPath(roomId), name), roomId);
	return result;
}

app.get("/api/persistent-agents/:id/files/:name/text", { config: { missingRoom: fileNotFound } }, async (req, reply) => withChatFile(req, reply, chatTextForEdit));

app.post("/api/persistent-agents/:id/files/:name/text", { ...TEXT_SAVE, config: { missingRoom: fileNotFound } }, async (req, reply) => {
	const save = textSaveOf(req.body);
	if (!save) return notWhole(reply);
	return withChatFile(req, reply, (roomId, name) => savedOrNow(reply, async () => chatFileChanged(roomId, name, await saveChatText(roomId, name, save))));
});

app.get("/api/persistent-agents/:id/files/:name/versions", { config: { missingRoom: fileNotFound } }, async (req, reply) => withChatFile(req, reply, chatFileVersions));

app.get("/api/persistent-agents/:id/files/:name/version", { config: { missingRoom: fileNotFound } }, async (req, reply) => {
	const { version, words } = req.query as { version?: unknown; words?: unknown };
	return withChatFile(req, reply, async (roomId, file) => {
		const { name, bytes } = await chatFileVersion(roomId, file, String(version ?? ""));
		return versionSent(reply, name, bytes, words === "1");
	});
});

app.post("/api/persistent-agents/:id/files/:name/version", { config: { missingRoom: fileNotFound } }, async (req, reply) => {
	const { version, seen } = (req.body ?? {}) as { version?: unknown; seen?: unknown };
	return withChatFile(req, reply, async (roomId, name) => chatFileChanged(roomId, name, await goBackInChatFile(roomId, name, String(version ?? ""), typeof seen === "string" ? seen : undefined)));
});

app.post("/api/persistent-agents/:id/folder/rename", async (req, reply) => {
	const { path: asked, newName } = (req.body ?? {}) as { path?: unknown; newName?: unknown };
	if (typeof newName !== "string" || !newName.trim()) return reply.code(400).send({ error: "Give the file a name.", code: "missing_name" });
	return withFolderFile(req, reply, asked, (policy, file) => renameFolderFile(policy, file, newName));
});

app.post("/api/persistent-agents/:id/folder/unlock", async (req, reply) => {
	const { path: asked, password } = (req.body ?? {}) as { path?: unknown; password?: unknown };
	return withFolderFile(req, reply, asked, async (policy, file, roomId) => {
		const { name, bytes } = await readRoomFolderFile(policy, file);
		return unlockPdf(roomId, { name, bytes, inChat: false }, password);
	});
});

app.post("/api/persistent-agents/:id/folder/delete", async (req, reply) => {
	const { path: asked } = (req.body ?? {}) as { path?: unknown };
	return withFolderFile(req, reply, asked, deleteFolderFile);
});

// All files an answer or a job changed, by its steps (room-file-steps.ts): how each stands now, what changed in one, and the way back or forth for one or all.
const stepsOf = (asked: unknown): string[] => (typeof asked === "string" ? asked.split(",") : Array.isArray(asked) ? asked.filter((id): id is string => typeof id === "string") : []);

app.get("/api/persistent-agents/:id/folder/changes", async (req, reply) => {
	reply.header("cache-control", "no-store");
	return withFolderFile(req, reply, "", (policy) => filesChanged(policy, stepsOf((req.query as { steps?: unknown }).steps)));
});

app.get("/api/persistent-agents/:id/folder/changes/words", async (req, reply) => {
	reply.header("cache-control", "no-store");
	const { steps, path: asked } = req.query as { steps?: unknown; path?: unknown };
	return withFolderFile(req, reply, asked, (policy, file) => changeWords(policy, stepsOf(steps), file, askerLeftSignal(reply.raw)));
});

app.post("/api/persistent-agents/:id/folder/changes", async (req, reply) => {
	const { steps, paths, to, anyway } = (req.body ?? {}) as { steps?: unknown; paths?: unknown; to?: unknown; anyway?: unknown };
	if (to !== "before" && to !== "after") return reply.code(400).send({ error: "This press didn't arrive whole.", code: "not_whole" });
	return withFolderFile(req, reply, "", (policy, _, roomId) => {
		const isNow = whereItIsNow(roomId);
		const given = Object.fromEntries(Object.entries(anyway && typeof anyway === "object" ? anyway : {}).flatMap(([file, stamp]) => (typeof stamp === "string" ? [[isNow(file), stamp]] : [])));
		return undoFiles(policy, stepsOf(steps), to, Array.isArray(paths) ? paths.filter((each): each is string => typeof each === "string").map((each) => isNow(each)) : undefined, given);
	});
});

// What was deleted there in the last 30 days, and its way back or out.
app.get("/api/persistent-agents/:id/folder/deleted", async (req, reply) => withFolderFile(req, reply, "", async (policy) => {
	await takeLeft(policy.agentId);
	return { files: deletedFolderFiles(policy) };
}));

app.post("/api/persistent-agents/:id/folder/deleted", async (req, reply) => {
	const { token, action } = (req.body ?? {}) as { token?: unknown; action?: unknown };
	return withFolderFile(req, reply, action === "put back" || action === "remove" ? token : undefined, async (policy, which) => {
		if (action === "put back") return putBackFolderFile(policy, which);
		await removeDeletedFile(policy, which);
		return { ok: true };
	});
});
