import type { FastifyRequest } from "fastify";
import { roomIdsForViewer, viewerOf, type RoomViewer } from "./persistent-agent-status.js";
import { remoteRoomExposure } from "./request-checks.js";

/** Whether the request comes from a paired device, which is told nothing of the rooms hidden from it. */
export const fromPairedDevice = (req: FastifyRequest): boolean => !!(req as { exxRemoteDevice?: unknown }).exxRemoteDevice;

/** Whether it comes from a paired device set to viewing only, which is shown no files. Anything not exactly "full" is, as at the routes' own check. */
export const onlyLooks = (req: FastifyRequest): boolean => fromPairedDevice(req) && (req as { exxRemoteDevice?: { capability?: string } }).exxRemoteDevice?.capability !== "full";

/** Whether this request may be told of a room at all, by its id. */
export const roomShownTo = (req: FastifyRequest, roomId: string): boolean => !fromPairedDevice(req) || !remoteRoomExposure.isHidden(roomId);

/**
 * Whether this request may use the room it names in its body or after the `?`, where an edition's check of the address
 * doesn't see it: one of its person's, and for a paired device not a hidden one. Any other is answered as one that doesn't exist.
 */
export async function mayUseNamedRoom(req: FastifyRequest, roomId: string): Promise<boolean> {
	const viewer = await viewerOf(req);
	return (viewer === "every room" || viewer.has(roomId)) && roomShownTo(req, roomId);
}

/**
 * The rooms this request may be told of: its person's, and for a paired device without the ones hidden from it. They
 * are left out before any room is read, so nothing in a hidden room changes what the device is answered.
 */
export async function roomsShownTo(req: FastifyRequest): Promise<RoomViewer> {
	const viewer = await viewerOf(req);
	return fromPairedDevice(req) ? new Set(roomIdsForViewer(viewer).filter((id) => roomShownTo(req, id))) : viewer;
}
