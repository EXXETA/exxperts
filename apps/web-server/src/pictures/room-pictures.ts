/** The picture tool of a room's chat, with the room's own accounts, its usage list and the answer under way. */
import type { ToolDefinition } from "@exxeta/exxperts-runtime";
import { getWebChatModelRegistry } from "../ai-models.js";
import type { UsageKind } from "../usage-log.js";
import { createMakePictureTool, type PictureQuestions } from "./make-picture-tool.js";

/** `sentBy`: stands for the answer under way, and goes with it. `answer`: its key on the usage list. */
export function createRoomPictureTool(room: { roomId: string; questions: PictureQuestions; provider: () => string; sentBy: () => object; kind: () => UsageKind; answer: () => string | undefined }): ToolDefinition<any, any> {
	return createMakePictureTool({
		roomId: room.roomId,
		questions: room.questions,
		provider: room.provider,
		registry: getWebChatModelRegistry,
		answer: room.sentBy,
		spent: (usage, by) => import("../usage-recording.js").then(({ recordPictureUsage }) => recordPictureUsage(room.roomId, room.kind(), by, usage, room.answer())).catch((error) => console.warn(`a picture's usage row was not written: ${String(error)}`)),
	});
}
