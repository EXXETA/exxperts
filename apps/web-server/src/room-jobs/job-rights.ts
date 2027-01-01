/**
 * What the room lets a job do, read again while it works. A job starts with the folder, the file tools and Auto as they
 * are, and its card may then wait for days. The person who takes the folder away meanwhile has taken it from the job
 * too: at its next step, or when a card is answered, the job's turn ends and it goes on with what the room allows now.
 * What the person adds meanwhile it has from its next turn on.
 */
import { roomReachesFreely, unprotectedRoomOnAuto } from "../persistent-room-bash-settings.js";
import { protectionJudgesFolder } from "../persistent-room-protection.js";
import { resolvePersistentRoomEffectiveWorkspacePolicy } from "../persistent-room-workspace-policy.js";
import { conversationFolder } from "../room-box/windows/windows-engine.js";
import { jobCommandsRoomFolder } from "./job-box.js";

export const RIGHTS_CHANGED = "The room's settings changed while you worked: its folder, what you may do with files or commands, or which pages open without asking. Go on with what you can use now. What you can't reach any more is meant to be out of reach, so work without it or say what it would have needed.";

export interface JobRights {
	/** How far the file tools reach; undefined while the room has none. */
	files?: string;
	tools: readonly string[];
	/** The folder it works in first, then the others. */
	roots: readonly string[];
	/** Pages open without asking. */
	free: boolean;
	/** Where its commands may put a finished file; null where it runs none. */
	commands: string | null;
}

export function roomRightsNow(roomId: string, threadId: string): JobRights {
	const policy = resolvePersistentRoomEffectiveWorkspacePolicy(roomId, threadId);
	const folder = protectionJudgesFolder() ? conversationFolder(roomId, threadId) : undefined;
	return {
		...(policy.workspaceToolsEnabled ? { files: policy.workspaceAccessMode } : {}),
		tools: policy.allowedToolNames,
		roots: policy.policy?.roots.map((root) => root.realpath) ?? [],
		free: roomReachesFreely(roomId, undefined, folder) || unprotectedRoomOnAuto(roomId, threadId, undefined, folder),
		commands: jobCommandsRoomFolder(roomId, threadId),
	};
}

/**
 * Whether `now` lacks something the job's turn began with. Only that ends the turn: a right that was added waits for the
 * next one, since new tools make a job read all it holds again at the full price, and the yes on an open card stays good.
 */
export function rightsTaken(before: JobRights, now: JobRights): boolean {
	return (before.files !== undefined && now.files !== before.files)
		|| before.tools.some((tool) => !now.tools.includes(tool))
		|| (before.roots.length > 0 && now.roots[0] !== before.roots[0])
		|| before.roots.some((root) => !now.roots.includes(root))
		|| (before.free && !now.free)
		|| (before.commands !== null && now.commands !== before.commands);
}

/** Asks at each step, after everything else that may have asked the person, whether the job's rights still stand. */
export function createJobRightsExtension(changed: () => boolean) {
	return (pi: { on(event: "tool_call", handler: () => Promise<{ block: true; reason: string } | undefined>): void }) => {
		pi.on("tool_call", async () => (changed() ? { block: true, reason: "Not done: the room's settings changed." } : undefined));
	};
}

/** Keeps a job to one tool while it is only asked something (steps-at-end.ts), or to none while it writes its report at its limit (null). */
export function createOneToolExtension(only: () => string | null | undefined) {
	return (pi: { on(event: "tool_call", handler: (event: { toolName: string }) => Promise<{ block: true; reason: string } | undefined>): void }) => {
		pi.on("tool_call", async ({ toolName }) => {
			const one = only();
			if (one === null) return { block: true, reason: "Not done: the job is at its limit. Write the result now, without tools." };
			return one !== undefined && toolName !== one ? { block: true, reason: `Not done: the job's work is over. Only ${one} may be used now.` } : undefined;
		});
	};
}
