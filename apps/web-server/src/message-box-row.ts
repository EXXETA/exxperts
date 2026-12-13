// What stands under a room's message box, as the room list carries it, so the
// page draws it right at the first opening. Each part is the answer of its own
// route, which the page asks for too once the room is open.

import { getAgentDir, SettingsManager } from "@exxeta/exxperts-runtime";
import { effortOnModel, roomModelLockPayload } from "./ai-models.js";
import { learnModelFor, type LearnModel } from "./memory-learn-model.js";
import { memoryOn } from "./memory-switch.js";
import type { PersistentAgentActiveThreadSummary } from "./persistent-agent-types.js";
import { type PersistentRoomBashSettings, readPersistentRoomBashSettings } from "./persistent-room-bash-settings.js";
import { effectiveConversationEffortChoice, readPersistentRoomEffortChoice, type RoomEffortLevel } from "./persistent-room-effort-settings.js";
import { type PersistentRoomProtection, persistentRoomProtection } from "./persistent-room-protection.js";
import { PERSISTENT_ROOM_WORKSPACE_DEFAULT_CONVERSATION_ID, persistentRoomPolicyCommandsRun, persistentRoomRuntimeCwdForEffectiveWorkspacePolicy, readPersistentRoomDefaultCapabilityPolicy, resolvePersistentRoomEffectiveWorkspacePolicy } from "./persistent-room-workspace-policy.js";
import type { RoomModelCatalog } from "./room-models.js";
import { REPO_ROOT } from "./server-install-root.js";
import { isSharedServer } from "./server-hooks.js";

export interface MemorySwitchView {
	on: boolean;
	/** What lets the room learn again, where the chat's model can't make notes now. */
	paused?: "sign-in" | "choose-model";
}

export interface MessageBoxRow {
	/** The open conversation's model, or the one a new conversation starts on, and its effort there. */
	model: ReturnType<typeof roomModelLockPayload>;
	effort: ReturnType<typeof effortOnModel> | null;
	/** Null where the room runs no commands; absent on a shared server, as `memory` is. */
	commands?: { settings: PersistentRoomBashSettings; protection: PersistentRoomProtection } | null;
	memory?: MemorySwitchView;
}

/** The Memory switch's answer, for its route and for the room list. */
export function memorySwitchView(roomId: string, learn: LearnModel | null): MemorySwitchView {
	return {
		on: memoryOn(roomId),
		...(learn && !learn.lock ? { paused: learn.reason === "signed-out" ? "sign-in" : "choose-model" } : {}),
	};
}

/** The effort a conversation runs at where none was chosen: its folder's settings, else the machine's, else the runtime's own. The model panel's route reads the same. */
export function unchosenEffortIn(cwd: string): RoomEffortLevel {
	return SettingsManager.create(cwd, getAgentDir()).getDefaultThinkingLevel() ?? "medium";
}

/** The folder a room's conversation runs in, which decides the settings it reads. */
function conversationFolder(roomId: string, conversationId: string | null): string {
	return persistentRoomRuntimeCwdForEffectiveWorkspacePolicy(resolvePersistentRoomEffectiveWorkspacePolicy(roomId, conversationId ?? PERSISTENT_ROOM_WORKSPACE_DEFAULT_CONVERSATION_ID), REPO_ROOT);
}

function commandsOf(roomId: string): MessageBoxRow["commands"] {
	const policy = readPersistentRoomDefaultCapabilityPolicy(roomId);
	if (policy?.workspaceAccessMode !== "localFiles" || !persistentRoomPolicyCommandsRun(policy)) return null;
	return { settings: readPersistentRoomBashSettings(roomId), protection: persistentRoomProtection(roomId) };
}

/** Undefined where a part can't be read: the page then waits for the parts' own routes. */
export function messageBoxRowOf(roomId: string, thread: PersistentAgentActiveThreadSummary | null, roomPick: { provider: string; model: string } | null, catalog: RoomModelCatalog, unchosenEffort: (cwd: string) => RoomEffortLevel): MessageBoxRow | undefined {
	try {
		const model = thread && !thread.followsConversationPick ? thread.model : roomPick;
		const chosen = (thread ? effectiveConversationEffortChoice(roomId, thread.threadId) : readPersistentRoomEffortChoice(roomId)) ?? unchosenEffort(conversationFolder(roomId, thread?.threadId ?? null));
		const target = model ? catalog.registry.find(model.provider, model.model) : undefined;
		return {
			model: roomModelLockPayload(model, catalog.registry, catalog),
			effort: target ? effortOnModel(target, chosen) : null,
			...(isSharedServer() ? {} : { commands: commandsOf(roomId), memory: memorySwitchView(roomId, thread ? learnModelFor(() => thread.model, () => catalog) : null) }),
		};
	} catch {
		return undefined;
	}
}
