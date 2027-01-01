import type { FastifyRequest } from "fastify";
import { listPersistentAgents, createPersistentAgentFromScaffoldInput, createPersistentAgentInstance, renamePersistentAgent, archivePersistentAgent, listArchivedPersistentAgents, getPersistentAgentLifecycleCounts, restorePersistentAgent, purgePersistentAgent } from "./persistent-agents.js";
import { createRoomModelCatalog, resolveAiDefaults } from "./room-models.js";
import { chooseLocalFolder, folderPickerPrompt, type LocalFolderPickerResult } from "./local-folder-picker.js";
import { activeRoomLock } from "./server-install-root.js";
import { detachedCookingRooms, reattachBufferProbe, TEST_INTROSPECTION_ENABLED } from "./room-live-sessions.js";
import { lastMessageFor, writersFor } from "./room-last-message.js";
import { offerFate } from "./room-offer-created.js";
import { folderGoesWithName, nameWasSuggested } from "./room-name-by-ai.js";
import { reminderSaidJustNow } from "./due-reminders.js";
import { waitsOf } from "./room-waits.js";
import { lettersGoWithName, lookFromPage, lookOfRoom, pickLook, roomLooks } from "./room-look-store.js";
import { app } from "./server-app.js";
import { isLocalSystemChooseFolderRequest, remoteRoomExposure } from "./request-checks.js";
import { roomModelsPayload } from "./ai-models.js";
import { messageBoxRowOf, unchosenEffortIn } from "./message-box-row.js";
import { isSharedServer, roomSharingOf, serverHooks } from "./server-hooks.js";
import { viewerOf } from "./persistent-agent-status.js";
import { mayUseNamedRoom, roomShownTo, roomsShownTo } from "./rooms-shown.js";
import { markPersistentAgentCreateAnswered } from "./persistent-agent-create.js";
import { listPersistentAgentIds } from "./persistent-agent-status.js";
import { createTemporaryRoom, endTemporaryRoom, NotTemporary } from "./temporary-chats.js";
import { dropDeletedFolders, filesInFolder, ownFolderToDeleteOrThrow } from "./room-own-folder.js";
import { forgetRoomBrowser } from "./room-browser/room-browser.js";
import { roomBoxSettled } from "./room-box/box-available.js";
import { deviceRefusedNow, refusedOnceWaited } from "./room-thread-routes.js";
import { createRoomFromRoom, newRoomNameTaken, newRoomOffer, NewRoomRefusal, roomOfCard, undoRoomFromRoom, useRoomDelete, useRoomExposure, type NewRoomDevice } from "./room-from-room.js";
import { refuseUnusableRoomFolder } from "./room-settings-routes.js";
import { windowGaveFolder } from "./room-box/picked-folders.js";

// The folder windows open now, each until its person answers: the server's stop closes them.
const openFolderWindows = new Set<AbortController>();
// preClose, not onClose: onClose runs only after the server has waited for every open request, a window's included.
app.addHook("preClose", async () => {
	for (const window of openFolderWindows) window.abort();
});

app.post("/api/system/choose-folder", async (req, reply) => {
	if (!isLocalSystemChooseFolderRequest(req)) {
		return reply.code(403).send({ error: "Folder chooser is only available from the local exxperts app.", code: "local_request_required", supported: false, cancelled: false });
	}
	// The client says what the folder is for, not what the dialog should say:
	// an unknown purpose is not an error, it just gets the workspace prompt.
	const purpose = (req.body as { purpose?: unknown } | null | undefined)?.purpose;
	// No time limit: the window stays until the person answers, and closes when the page goes before the answer or the server stops.
	const window = new AbortController();
	reply.raw.on("close", () => {
		if (!reply.raw.writableFinished) window.abort();
	});
	openFolderWindows.add(window);
	let result: LocalFolderPickerResult;
	try {
		result = await chooseLocalFolder({ prompt: folderPickerPrompt(purpose), signal: window.signal });
	} finally {
		openFolderWindows.delete(window);
	}
	windowGaveFolder(result.ok && !result.cancelled ? result.path ?? null : null);
	if (result.ok) return { supported: result.supported, cancelled: result.cancelled, path: result.path };
	const statusCode = result.code === "unsupported_platform" ? 501 : result.code === "folder_chooser_unavailable" ? 503 : 500;
	return reply.code(statusCode).send({ error: result.error, code: result.code, supported: result.supported, cancelled: result.cancelled });
});

/** The rooms this request's person may see. Remote devices never see hidden rooms, in listings or anywhere else. */
export async function listedRoomsFor(req: FastifyRequest): Promise<ReturnType<typeof listPersistentAgents>> {
	return listPersistentAgents(await roomsShownTo(req));
}

// `answeringDetached`: the web lock is held by a detached cooking
// turn with NO client attached, so the launcher card can offer stepping back
// in; a room genuinely open in another window keeps its lock-and-stay-out.
// `waitsForYou`: something in the room can't go on without this person; `asks` says what it asks, and `waitsInBrowser` that it is its browser (room-waits.ts).
// `lastMessage`: the room's newest message, as this person's page shows it (room-last-message.ts).
app.get("/api/persistent-agents", async (req) => {
	const rows = await listedRoomsFor(req);
	const looks = roomLooks(rows);
	// One read of the profiles, sign-ins and AI defaults for every room's model rows.
	const catalog = createRoomModelCatalog();
	const aiDefaults = resolveAiDefaults(catalog);
	// Rooms in one folder read its settings once.
	const efforts = new Map<string, ReturnType<typeof unchosenEffortIn>>();
	const unchosenEffort = (cwd: string) => efforts.get(cwd) ?? efforts.set(cwd, unchosenEffortIn(cwd)).get(cwd)!;
	const writerOf = writersFor(req);
	return rows.map(({ lastMessage, ...agent }) => {
		const models = roomModelsPayload(agent.id, catalog, aiDefaults);
		return { ...agent, look: looks.get(agent.id), ...(lastMessage ? { lastMessage: lastMessageFor(agent.id, lastMessage, writerOf, offerFate) } : {}), models, messageBox: messageBoxRowOf(agent.id, agent.activeThread, models.conversation.effective, catalog, unchosenEffort), activeLock: activeRoomLock(agent.id), answeringDetached: detachedCookingRooms.has(agent.id), ...waitsOf(agent.id, req, agent.activeThread?.threadId), ...reminderSaidJustNow(agent.id), ...roomSharingOf(req, agent.id) };
	});
});

// Test-only (EXXPERTS_TEST_INTROSPECTION=1): the replay-buffer probe, so the
// smoke can assert the buffer's lifecycle (released at settle, overflow
// marked) from outside the process. Not registered in normal operation.
if (TEST_INTROSPECTION_ENABLED) {
	app.get("/api/persistent-agents/:id/reattach-buffer-stats", async (req) => {
		const id = String((req.params as { id: string }).id ?? "");
		return reattachBufferProbe.get(id) ?? { frames: 0, bytes: 0, overflowed: false };
	});
}

app.post("/api/persistent-agents", async (req, reply) => {
	try {
		// On Windows, whether a new room starts with commands on waits for the check at start.
		await roomBoxSettled();
		const viewer = await viewerOf(req);
		// A paired device can lose its right while it waited: asked again with nothing awaited before the room is made.
		const refused = deviceRefusedNow(req);
		if (refused) return reply.code(refused.status).send(refused.body);
		const temporary = (req.body as { temporary?: unknown } | null)?.temporary === true;
		if (temporary && isSharedServer()) return reply.code(400).send({ error: "There are no temporary chats on this server." });
		const result = temporary ? createTemporaryRoom(req.body as any) : createPersistentAgentFromScaffoldInput((req.body ?? {}) as any, { newId: serverHooks().newRoomId, untilAnswered: !isSharedServer(), viewer });
		reply.raw.once("finish", () => markPersistentAgentCreateAnswered(result.agent.id));
		await serverHooks().roomCreated?.(req, { roomId: result.agent.id, createdAt: Number(createPersistentAgentInstance(result.agent.id).readAgentJson()?.createdAt) });
		// The door the person saw in the window that makes the room.
		const look = lookFromPage((req.body as { look?: unknown } | null)?.look);
		if (look && look.sign.is !== "picture") try { pickLook(result.agent.id, look); } catch { /* it gets the one its name asks for */ }
		roomLooks(await listedRoomsFor(req));
		// Named by rule from its first job: its AI may name it better once it has answered.
		const { nameSuggested, doorChosen } = (req.body ?? {}) as { nameSuggested?: unknown; doorChosen?: unknown };
		if (nameSuggested === true) try { nameWasSuggested(result.agent.id, doorChosen === true); } catch { /* it keeps the name it has */ }
		// The status carries the model rows the way GET .../status does, so
		// All rooms can enter the new room on its conversation model at once.
		return reply.code(201).send({ ...result, status: { ...result.status, ...lookOfRoom(result.agent.id), models: roomModelsPayload(result.agent.id) } });
	} catch (e) {
		const message = (e as Error).message;
		const explicitStatus = (e as any)?.statusCode;
		// The page gives a room it named itself the next free name, so it has to know this refusal from any other.
		const taken = (e as any)?.code === "display_name_taken" ? { code: "display_name_taken" } : {};
		if (typeof explicitStatus === "number") return reply.code(explicitStatus).send({ error: message, ...taken });
		const isClientError = /required|must be|invalid persistent agent id|could not allocate unique persistent agent id/i.test(message);
		return reply.code(isClientError ? 400 : 500).send({ error: message });
	}
});

app.post("/api/persistent-agents/:id/rename", async (req, reply) => {
	const idRaw = String((req.params as any).id ?? "").trim();
	try {
		const body = (req.body ?? {}) as any;
		const renamed = renamePersistentAgent(idRaw, body.displayName, { dryRun: body.dryRun === true, viewer: await viewerOf(req) });
		if (!renamed.dryRun) lettersGoWithName(renamed.agentId, renamed.previousDisplayName, renamed.displayName);
		if (!renamed.dryRun) folderGoesWithName(renamed.agentId, renamed.previousDisplayName, renamed.displayName);
		return renamed;
	} catch (e) {
		const message = (e as Error).message;
		// Only errors that carry a statusCode (renamePersistentAgent's own
		// validation) or fail id validation are the client's fault; anything
		// else is a server-side failure and must not echo raw fs errors (which
		// include absolute paths) to the browser.
		const statusCode = (e as any).statusCode ?? (/invalid persistent agent id/i.test(message) ? 400 : 500);
		if (statusCode >= 500) {
			app.log.error({ err: e }, "persistent-agent rename failed");
			return reply.code(statusCode).send({ error: "Renaming failed because of a server error. Check the server logs for details." });
		}
		return reply.code(statusCode).send({ error: message });
	}
});

app.post("/api/persistent-agents/:id/archive", async (req, reply) => {
	const idRaw = String((req.params as any).id ?? "").trim();
	try {
		const body = (req.body ?? {}) as any;
		return archivePersistentAgent(idRaw, {
			confirmation: String(body.confirmation ?? ""),
			reason: typeof body.reason === "string" ? body.reason : undefined,
			// The detached-cooking set lives in this process; the archive guard has
			// to see it or a background answer could land into an archived room.
			detachedCooking: detachedCookingRooms.has(idRaw),
		});
	} catch (e) {
		const message = (e as Error).message;
		const statusCode = (e as any).statusCode ?? (/invalid persistent agent id/i.test(message) ? 400 : 500);
		if (statusCode >= 500) {
			app.log.error({ err: e }, "persistent-agent archive failed");
			return reply.code(statusCode).send({ error: "Archiving failed because of a server error. Check the server logs for details." });
		}
		// The machine-readable busy reason lets the client distinguish its own
		// just-released lock (worth a short retry) from a genuinely busy room.
		const reason = (e as any).purgeBusyReason;
		return reply.code(statusCode).send({ error: message, ...(reason ? { reason } : {}) });
	}
});

// The archived shadow of the room list: everything GET /api/persistent-agents
// hides. Counts only, no filesystem paths — the browser never learns roots.
app.get("/api/persistent-agents/archived", async (req) => {
	const rows = listArchivedPersistentAgents(await viewerOf(req)).map((agent) => ({ ...agent, ...roomSharingOf(req, agent.id) }));
	return (req as any).exxRemoteDevice ? rows.filter((agent: { id: string }) => !remoteRoomExposure.isHidden(agent.id)) : rows;
});

app.get("/api/persistent-agents/:id/lifecycle-counts", async (req, reply) => {
	const idRaw = String((req.params as any).id ?? "").trim();
	try {
		// Null when a part could not be read: the page then says everything is deleted rather than a wrong 0.
		const { counts, complete } = getPersistentAgentLifecycleCounts(idRaw);
		// The room's own folder, where its files can be deleted with it: only on this computer, as deleting is.
		let folder: string | null = null, unread = false;
		try { folder = ownFolderToDeleteOrThrow(idRaw); } catch { unread = true; }
		const inFolder = folder ? await filesInFolder(folder).catch(() => null) : null;
		const counted = folder && inFolder && deviceOf(req) === "computer" ? inFolder : null;
		// The files go with the room: where the folder can't be told or counted just now, the question says so instead of a number. A phone, which ends temporary chats, hears that there are some.
		const uncounted = unread || (folder && !counted && inFolder?.files !== 0);
		return { agentId: idRaw, counts: complete ? counts : null, ...(counted?.files ? { ownFolder: counted } : {}), ...(uncounted ? { filesUncounted: true } : {}) };
	} catch (e) {
		const message = (e as Error).message;
		const statusCode = (e as any).statusCode ?? (/invalid persistent agent id/i.test(message) ? 400 : 500);
		if (statusCode >= 500) {
			app.log.error({ err: e }, "persistent-agent lifecycle-counts failed");
			return reply.code(statusCode).send({ error: "Counting the room's contents failed because of a server error. Check the server logs for details." });
		}
		return reply.code(statusCode).send({ error: message });
	}
});

app.post("/api/persistent-agents/:id/restore", async (req, reply) => {
	const idRaw = String((req.params as any).id ?? "").trim();
	try {
		return restorePersistentAgent(idRaw, { viewer: await viewerOf(req) });
	} catch (e) {
		const message = (e as Error).message;
		const statusCode = (e as any).statusCode ?? (/invalid persistent agent id/i.test(message) ? 400 : 500);
		if (statusCode >= 500) {
			app.log.error({ err: e }, "persistent-agent restore failed");
			return reply.code(statusCode).send({ error: "Restoring failed because of a server error. Check the server logs for details." });
		}
		return reply.code(statusCode).send({ error: message });
	}
});

app.post("/api/persistent-agents/:id/end-temporary", async (req, reply) => {
	const id = String((req.params as { id: string }).id ?? "").trim();
	if (!listPersistentAgentIds().includes(id)) return reply.code(404).send({ error: "Room not found." });
	try {
		// Where its folder is says something of the computer: only a page there is told.
		const { folderLeft } = await endTemporaryRoom(id);
		return { ended: true, ...(folderLeft ? { folderLeft: deviceOf(req) === "computer" ? folderLeft : true } : {}) };
	} catch (e) {
		if (e instanceof NotTemporary) return reply.code(409).send({ error: e.message, code: "not_temporary" });
		app.log.error({ err: e }, "ending a temporary chat failed");
		return reply.code(500).send({ error: "This chat could not be deleted. Try again." });
	}
});

app.post("/api/persistent-agents/:id/purge", async (req, reply) => {
	const idRaw = String((req.params as any).id ?? "").trim();
	try {
		const body = (req.body ?? {}) as any;
		const purged = purgePersistentAgent(idRaw, {
			confirmation: String(body.confirmation ?? ""),
			withOwnFolder: body.withOwnFolder === true,
			// The detached-cooking set lives in this process; the purge guard has
			// to see it or a background answer could land into a deleted room.
			detachedCooking: detachedCookingRooms.has(idRaw),
		});
		forgetRoomBrowser(purged.agentId);
		if (purged.ownFolder === "deleted" && await dropDeletedFolders() > 0) purged.failed.push({ target: "own folder", reason: "refused" });
		return purged;
	} catch (e) {
		const message = (e as Error).message;
		const statusCode = (e as any).statusCode ?? (/invalid persistent agent id/i.test(message) ? 400 : 500);
		if (statusCode >= 500) {
			app.log.error({ err: e }, "persistent-agent purge failed");
			return reply.code(statusCode).send({ error: "Deleting failed because of a server error. Check the server logs for details." });
		}
		// The machine-readable busy reason lets the client distinguish its own
		// just-released lock (worth a short retry) from a genuinely busy room.
		const reason = (e as any).purgeBusyReason;
		return reply.code(statusCode).send({ error: message, ...(reason ? { reason } : {}) });
	}
});

// New room from this room (room-from-room.ts): what the dialog lists, the name
// as it is typed, Create, Undo on the new room, and the card's Not now. A phone
// gets what a phone may carry; a hidden room answers a phone as a room that
// doesn't exist (the remote guard, by the room in the path).
useRoomExposure(remoteRoomExposure);
useRoomDelete((roomId) => {
	purgePersistentAgent(roomId, { confirmation: `DELETE ${roomId} FOREVER`, detachedCooking: detachedCookingRooms.has(roomId) });
	forgetRoomBrowser(roomId);
});

const deviceOf = (req: unknown): NewRoomDevice => ((req as { exxRemoteDevice?: unknown }).exxRemoteDevice ? "phone" : "computer");

function newRoomRefusalReply(reply: any, error: unknown) {
	// A room that isn't there is answered as every route answers it, so a hidden room reads the same to a phone (the remote guard).
	if (error instanceof NewRoomRefusal && error.statusCode === 404) return reply.code(404).send({ error: error.message });
	if (error instanceof NewRoomRefusal) return reply.code(error.statusCode).send({ code: error.code, error: error.message });
	const statusCode = (error as { statusCode?: unknown })?.statusCode;
	if (typeof statusCode === "number" && statusCode < 500) return reply.code(statusCode).send({ code: (error as { code?: unknown }).code ?? "refused", error: (error as Error).message });
	app.log.error({ err: error }, "new room from this room failed");
	return reply.code(500).send({ code: "failed", error: "Making the new room failed because of a server error. Check the server logs for details." });
}

app.get("/api/persistent-agents/:id/new-room", async (req, reply) => {
	const id = String((req.params as { id: string }).id ?? "").trim();
	try {
		// The name typed so far, when the dialog asks again: the notes a new room's budget holds depend on it.
		const name = String((req.query as { name?: unknown } | undefined)?.name ?? "");
		return newRoomOffer(id, deviceOf(req), remoteRoomExposure.isHidden(id), name);
	} catch (error) {
		return newRoomRefusalReply(reply, error);
	}
});

app.get("/api/persistent-agents/:id/new-room/name-taken", async (req, reply) => {
	const id = String((req.params as { id: string }).id ?? "").trim();
	const name = String((req.query as { name?: unknown } | undefined)?.name ?? "");
	try {
		// A phone never learns a hidden room's name from it: Create's refusal stays the backstop.
		return { taken: newRoomNameTaken(id, name, await viewerOf(req), deviceOf(req) === "phone" ? (roomId) => remoteRoomExposure.isHidden(roomId) : () => false) };
	} catch (error) {
		return newRoomRefusalReply(reply, error);
	}
});

// A card in the chat that fills a room in: whether it was made.
app.get("/api/persistent-agents/:id/new-room/card", async (req, reply) => {
	const id = String((req.params as { id: string }).id ?? "").trim();
	try {
		const found = roomOfCard(id, String((req.query as { card?: unknown } | undefined)?.card ?? ""), deviceOf(req) === "phone" ? (roomId) => remoteRoomExposure.isHidden(roomId) : () => false);
		return found.is === "made" && found.room.is === "room" ? { ...found, ...lookOfRoom(found.room.id) } : found;
	} catch (error) {
		return newRoomRefusalReply(reply, error);
	}
});

app.post("/api/persistent-agents/:id/new-room", async (req, reply) => {
	const id = String((req.params as { id: string }).id ?? "").trim();
	try {
		// On Windows, whether a new room starts with commands on waits for the check at start.
		await roomBoxSettled();
		const created = await createRoomFromRoom(id, req.body, { device: deviceOf(req), viewer: await viewerOf(req), exposure: remoteRoomExposure, checkFolder: refuseUnusableRoomFolder, refusedOnceWaited: () => refusedOnceWaited(req, id) });
		return reply.code(201).send(created);
	} catch (error) {
		return newRoomRefusalReply(reply, error);
	}
});

// Undo is asked of the old room, which keeps the record of what it undid: sent again after the new room is gone, it still answers.
app.post("/api/persistent-agents/:id/new-room/undo", async (req, reply) => {
	const id = String((req.params as { id: string }).id ?? "").trim();
	const room = String((req.body as { room?: unknown } | null)?.room ?? "").trim();
	try {
		// The new room is named in the body, which neither the remote guard nor an edition's check of the address reads: one
		// hidden from a phone, also while this waited, or one that isn't the person's on a shared server, answers as one that doesn't exist.
		const mayUse = await mayUseNamedRoom(req, room);
		return await undoRoomFromRoom(room, id, deviceOf(req) === "phone" || isSharedServer() ? (roomId) => !mayUse || !roomShownTo(req, roomId) : undefined, (req.body as { made?: unknown } | null)?.made, () => refusedOnceWaited(req, id));
	} catch (error) {
		return newRoomRefusalReply(reply, error);
	}
});

