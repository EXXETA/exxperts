import fs from "node:fs";
import path from "node:path";
import type { FastifyRequest } from "fastify";

import { conversationForgotten } from "./forget-erase.js";
import { isValidPersistentAgentId } from "./persistent-agents.js";
import { persistentRoomProtection, persistentRoomWindowsBoxed } from "./persistent-room-protection.js";
import { readPersistentRoomBashSettings } from "./persistent-room-bash-settings.js";
import { assertPersistentRoomWorkspaceDefaultMutable, persistentAgentRootPath, readPersistentRoomDefaultCapabilityPolicy, resolvePersistentRoomEffectiveWorkspacePolicy } from "./persistent-room-workspace-policy.js";
import { isLoopbackAddress, isLoopbackOrLocalhostOrigin, requestRemoteAddresses } from "./request-checks.js";
import type { RoomComputer, RoomRun } from "./room-computer-shapes.js";
import { roomShown } from "./room-works-there.js";
import { roomFolderPlaces } from "./room-folder-files.js";
import { forgetRoomRuns, readRoomRuns } from "./room-ran.js";
import { readAlsoAllowed } from "./room-box/also-allowed.js";
import { app } from "./server-app.js";
import { giveRoomLinux, goOnGettingLinux, takeRoomLinux } from "./room-linux/linux-store.js";
import { forgetRoomLinux, linuxStands } from "./room-linux/room-linux.js";
import { getUsablePersistentAgentStatusForNormalUse, persistentAgentNormalUseErrorReply } from "./room-status.js";
import { isSharedServer } from "./server-hooks.js";

/**
 * The read of what a room ran: whether the room's commands are on and what
 * holds them, how they reach the internet, what the person allowed the room
 * besides, and what runs and what ran. Only the app's own page at the
 * computer gets an answer, as for the room's folder (room-files-routes.ts), and
 * it changes nothing but the record of a conversation that is gone. The tab's one
 * change, below, is whether the room has a Linux computer of its own.
 */

/** What ran in a conversation that was deleted goes, should its delete not have reached the record. */
function runsOf(roomId: string): RoomRun[] {
	const runs = readRoomRuns(roomId);
	const room = persistentAgentRootPath(roomId);
	const gone = [...new Set(runs.map((run) => run.conversationId))].filter((id) => !runs.some((run) => run.conversationId === id && run.outcome === "running") && (!fs.existsSync(path.join(room, "runtime", "threads", `${id}.json`)) || conversationForgotten(room, id)));
	for (const id of gone) forgetRoomRuns(roomId, id);
	return runs.filter((run) => !gone.includes(run.conversationId));
}

/** How this room and a Linux computer of its own stand; undefined where it can't have one: none offered here, no protection to keep, or no folder to share. */
export function roomLinux(roomId: string): RoomComputer["linux"] {
	const policy = readPersistentRoomDefaultCapabilityPolicy(roomId);
	const { room, alsoAllowed } = roomFolderPlaces(policy);
	if (!policy || room.state !== "open" || persistentRoomProtection(roomId).state !== "on") return undefined;
	return linuxStands(roomId, { folder: room.path, canChangeFiles: policy.modes.write === true, alsoAllowed: alsoAllowed.map(({ path: folder, access }) => ({ path: folder, access })), skillFolders: [] });
}

export function roomComputer(roomId: string): RoomComputer {
	const { policy } = roomShown(roomId);
	const { room, alsoAllowed } = roomFolderPlaces(policy);
	const canChange = policy?.modes.write === true;
	const linux = roomLinux(roomId);
	const protection = persistentRoomProtection(roomId);
	const { autoApprove, opensSites } = readPersistentRoomBashSettings(roomId);
	// No conversation has a policy of its own any more, so any name reads the room's.
	const commands = resolvePersistentRoomEffectiveWorkspacePolicy(roomId, "computer").bashEnabled ? "on" : "off";
	return {
		now: Date.now(),
		folder: room.state === "open" ? { state: "open", own: (policy?.roots[0]?.source as string | undefined) === "own", name: room.name, path: room.path, canChange } : room,
		commands,
		asksFirst: commands === "on" ? !autoApprove : opensSites !== true,
		protection,
		on: process.platform === "darwin" ? "mac" : process.platform === "win32" ? "windows" : "other",
		...(linux ? { linux } : {}),
		...(persistentRoomWindowsBoxed(roomId) ? { namesSeen: true as const } : {}),
		internet: protection.state === "off" ? "open" : opensSites ? "free" : "asks",
		allowed: { folders: alsoAllowed.map(({ name, path: folder, access, own }) => ({ name, path: folder, access, ...(own ? { own } : {}) })), sites: readAlsoAllowed(roomId).sites.map(({ host, port }) => ({ host, port })) },
		runs: runsOf(roomId),
	};
}

/** A request from the app's own page at the computer: never a paired device's, never a shared server's. */
function atTheComputer(req: FastifyRequest): boolean {
	if (isSharedServer() || (req as { exxRemoteDevice?: unknown }).exxRemoteDevice !== undefined) return false;
	if (req.headers["x-exxperts-local-action"] !== "folder-files" || !requestRemoteAddresses(req).some(isLoopbackAddress)) return false;
	const { origin } = req.headers;
	return !origin?.trim() || isLoopbackOrLocalhostOrigin(origin.trim());
}

app.get("/api/persistent-agents/:id/computer", async (req, reply) => {
	if (!atTheComputer(req)) return reply.code(403).send({ error: "A room's computer shows only in the app on its computer.", code: "local_request_required" });
	const roomId = String((req.params as { id?: unknown }).id ?? "").trim();
	if (!isValidPersistentAgentId(roomId) || !fs.existsSync(persistentAgentRootPath(roomId))) return reply.code(404).send({ error: "Room not found.", code: "room_not_found" });
	return roomComputer(roomId);
});

const warn = (detail: Record<string, unknown>, message: string) => app.log.warn(detail, message);
app.addHook("onReady", async () => goOnGettingLinux(warn));

/**
 * Where this room's commands run, chosen by the person in the room's own tab:
 * in a Linux computer of its own, or on this one. Back takes that computer away
 * with what the room installed there; the room's folder is on this computer and stays.
 */
app.post("/api/persistent-agents/:id/computer/linux", async (req, reply) => {
	if (!atTheComputer(req)) return reply.code(403).send({ error: "A room gets its Linux computer in the app on its computer.", code: "local_request_required" });
	const wanted = (req.body as { do?: unknown } | null | undefined)?.do;
	if (wanted !== "own" && wanted !== "back") return reply.code(400).send({ error: "Say own or back.", code: "bad_request" });
	try {
		const { id, activeThread } = getUsablePersistentAgentStatusForNormalUse(String((req.params as { id?: unknown }).id ?? "").trim());
		assertPersistentRoomWorkspaceDefaultMutable(activeThread);
		if (wanted === "own") {
			const linux = roomComputer(id).linux;
			if (!linux || linux.is === "cannot") return reply.code(409).send({ error: "This room can't have a Linux computer of its own.", code: "linux_unavailable" });
			giveRoomLinux(id, warn);
		} else {
			// Said first, so the room's next command doesn't start it again.
			takeRoomLinux(id);
			await forgetRoomLinux(id);
		}
		return roomComputer(id);
	} catch (error) {
		return persistentAgentNormalUseErrorReply(reply, error);
	}
});
