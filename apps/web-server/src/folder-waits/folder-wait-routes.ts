import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { FastifyReply, FastifyRequest } from "fastify";
import { listedRoomsFor } from "../room-routes.js";
import { getUsablePersistentAgentStatusForNormalUse, persistentAgentNormalUseErrorReply } from "../room-status.js";
import { app } from "../server-app.js";
import { isSharedServer } from "../server-hooks.js";
import type { FolderTrouble } from "./folder-look.js";
import { folderName, readFileWanted, readFolderWait } from "./folder-wait-offer.js";
import { addFolderWait, editFolderWait, FOLDER_WAITS_PER_ROOM, folderTrouble, type FolderWait, folderWaitWorks, lookAtFolder, lookForFilesSoon, pauseFolderWait, reachedToday, readFolderWaits, removeFolderWait } from "./folder-waits.js";

type Handler = (roomId: string, req: FastifyRequest, reply: FastifyReply) => unknown;
/** The room is one the person may use, and no room of a shared server looks into a folder of it. */
const forRoom = (handler: Handler) => async (req: FastifyRequest, reply: FastifyReply) => {
	try {
		if (isSharedServer()) return reply.code(404).send({ error: "Not found" });
		return await handler(getUsablePersistentAgentStatusForNormalUse(String((req.params as { id?: unknown }).id ?? "").trim()).id, req, reply);
	} catch (error) {
		return persistentAgentNormalUseErrorReply(reply, error);
	}
};
const body = (req: FastifyRequest): Record<string, unknown> => (req.body && typeof req.body === "object" ? req.body as Record<string, unknown> : {});
const item = (req: FastifyRequest): string => String((req.params as { item?: unknown }).item ?? "");
const isAway = (req: FastifyRequest): boolean => (req as { exxRemoteDevice?: unknown }).exxRemoteDevice !== undefined;
const GONE = "This was deleted meanwhile.";
const TROUBLE: Record<FolderTrouble, string> = {
	gone: "That folder isn't there.",
	denied: "This computer doesn't let exxperts open that folder.",
	refused: "That folder holds the computer's or the app's own files, so no room watches it. Choose a folder inside it.",
};

/** As the page reads one. Away from the computer a folder is its name alone. */
function shown(roomId: string, wait: FolderWait, away: boolean) {
	const { id, name, instructions, folder, kind, words, paused, createdAt, requestId, times, ran, tooLarge } = wait;
	const works = folderWaitWorks(roomId, wait), trouble = paused ? undefined : folderTrouble(id);
	return { id, name, instructions, folder: away ? folderName(folder) : folder, kind, words, createdAt, times, ran, ...(paused ? { paused } : {}), ...(requestId ? { requestId } : {}), ...(works ? { works } : {}), ...(trouble ? { trouble } : {}), ...(reachedToday(wait) ? { full: true } : {}), ...(tooLarge ? { tooLarge } : {}) };
}
const waitsOf = (roomId: string, req: FastifyRequest) => ({ waits: readFolderWaits(roomId).map((wait) => shown(roomId, wait, isAway(req))) });

app.get("/api/folder-waits", async (req, reply) => {
	if (isSharedServer()) return reply.code(404).send({ error: "Not found" });
	return { rooms: (await listedRoomsFor(req)).flatMap(({ id, displayName }) => { const { waits } = waitsOf(id, req); return waits.length > 0 ? [{ id, name: displayName, waits }] : []; }) };
});

/** Downloads and the desktop by the names this computer gives them. Only whether they are there is looked at. */
app.get("/api/folder-waits/usual", async (_req, reply) => {
	if (isSharedServer()) return reply.code(404).send({ error: "Not found" });
	const home = process.env.EXXPERTS_REAL_HOME?.trim() || os.homedir();
	let named: string[] = [];
	if (process.platform === "linux") {
		const listed = await fs.promises.readFile(path.join(home, ".config", "user-dirs.dirs"), "utf8").catch(() => "");
		named = ["DOWNLOAD", "DESKTOP"].flatMap((which) => new RegExp(`^XDG_${which}_DIR="(?:\\$HOME/)([^"$]+)"`, "m").exec(listed)?.[1] ?? []).map((one) => path.join(home, one));
	}
	const folders: string[] = [];
	for (const folder of named.length > 0 ? named : [path.join(home, "Downloads"), path.join(home, "Desktop")]) {
		if (await fs.promises.stat(folder).then((stat) => stat.isDirectory(), () => false)) folders.push(folder);
	}
	return { folders };
});
app.post("/api/folder-waits/look", async (req, reply) => {
	if (isSharedServer()) return reply.code(404).send({ error: "Not found" });
	const { folder, roomId } = body(req), wanted = readFileWanted(body(req));
	if (typeof folder !== "string" || !folder || "problem" in wanted) return reply.code(400).send({ error: "Choose a folder." });
	const look = await lookAtFolder(typeof roomId === "string" && /^[a-zA-Z0-9_-]+$/.test(roomId) ? roomId : null, { folder, ...wanted });
	return "trouble" in look ? look : { folder: look.folder, there: look.there };
});

app.get("/api/persistent-agents/:id/folder-waits", forRoom((roomId, req) => waitsOf(roomId, req)));
app.post("/api/persistent-agents/:id/folder-waits", forRoom(async (roomId, req, reply) => {
	const given = body(req), ask = readFolderWait(given);
	if ("problem" in ask) return reply.code(400).send({ error: ask.problem });
	const wait = await addFolderWait(roomId, ask, given.start === true, typeof given.requestId === "string" && /^[\w-]{1,100}$/.test(given.requestId) ? given.requestId : undefined);
	if (!wait) return reply.code(409).send({ error: `A room can wait for files in ${FOLDER_WAITS_PER_ROOM} ways at most. Delete one first.` });
	if ("trouble" in wait) return reply.code(400).send({ error: TROUBLE[wait.trouble] });
	lookForFilesSoon();
	return { ...waitsOf(roomId, req), wait: shown(roomId, wait, isAway(req)) };
}));
app.put("/api/persistent-agents/:id/folder-waits/:item", forRoom(async (roomId, req, reply) => {
	const ask = readFolderWait(body(req));
	if ("problem" in ask) return reply.code(400).send({ error: ask.problem });
	const wait = await editFolderWait(roomId, item(req), ask);
	if (!wait) return reply.code(404).send({ error: GONE });
	if ("trouble" in wait) return reply.code(400).send({ error: TROUBLE[wait.trouble] });
	lookForFilesSoon();
	return waitsOf(roomId, req);
}));
app.patch("/api/persistent-agents/:id/folder-waits/:item", forRoom((roomId, req, reply) => {
	const { paused } = body(req);
	if (typeof paused !== "boolean") return reply.code(400).send({ error: "Say whether it is paused." });
	if (!pauseFolderWait(roomId, item(req), paused)) return reply.code(404).send({ error: GONE });
	lookForFilesSoon();
	return waitsOf(roomId, req);
}));
app.delete("/api/persistent-agents/:id/folder-waits/:item", forRoom((roomId, req) => {
	removeFolderWait(roomId, item(req));
	return waitsOf(roomId, req);
}));
