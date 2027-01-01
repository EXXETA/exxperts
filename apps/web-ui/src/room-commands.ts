import { type CommandMode, commandModeOf } from "../../web-server/src/room-box/card-text";
import { fetchPersistentRoomBashSettings, updatePersistentRoomBashSettings } from "./persistent-room-management-api";
import { fetchPersistentRoomWorkspaceDefault, savePersistentRoomWorkspaceDefault, setPersistentRoomProtection } from "./persistent-room-workspace-api";
import type { PersistentRoomWorkspaceDefaultInput, PersistentRoomWorkspaceDefaultResponse } from "./types";

/** How a room goes about its commands and new websites: by itself, asking for the websites or for both; `mixed` asks for the commands alone. Read and set here, for What it may do and for the line under the message box. */
/** The modes and, over them, the one that nothing keeps from the person's other files. */
export type CommandsLevel = CommandMode | "full";
type CommandsMay = CommandsLevel | "mixed" | "no";
export interface CommandsNow { folder: PersistentRoomWorkspaceDefaultResponse; mode: CommandMode; opensSites: boolean }

const ALL_TOOL_NAMES = ["read", "ls", "find", "grep", "write", "edit"];
const READ_TOOL_NAMES = ["read", "ls", "find", "grep"];

export const canChangeOf = ({ folder }: Pick<CommandsNow, "folder">): boolean => folder.policy?.allowedToolNames.some((name) => name === "write" || name === "edit") === true;
export const commandsOnOf = ({ folder }: Pick<CommandsNow, "folder">): boolean => folder.policy?.bashEnabled === true;
/** On a computer that can't protect, commands run only while the room may change files. */
export const programsHeld = (now: Pick<CommandsNow, "folder">): boolean => now.folder.protection?.state === "off" && now.folder.protection.cause === "computer" && !canChangeOf(now);
/** Nothing keeps commands from the person's other files. Just after a start that isn't known yet. */
export const reachesAllOf = ({ folder: { protection } }: Pick<CommandsNow, "folder">): boolean => protection?.state === "off" && protection.cause !== "unknown";
export const commandsMay = (now: CommandsNow): CommandsMay => (!commandsOnOf(now) || programsHeld(now) ? "no" : now.mode === "ask" ? (now.opensSites ? "mixed" : "ask") : now.mode === "auto" && reachesAllOf(now) ? "full" : now.mode);

/** What a page keeps of it, so that the next visit opens with it (kept-state.ts). */
export const commandsKey = (roomId: string): string => `commands:${roomId}`;
export async function readCommands(roomId: string): Promise<CommandsNow> {
	const [folder, { settings }] = await Promise.all([fetchPersistentRoomWorkspaceDefault(roomId), fetchPersistentRoomBashSettings(roomId)]);
	return { folder, mode: commandModeOf(settings, folder.protection?.state !== "off"), opensSites: settings.opensSites === true };
}

/** Every save with a folder keeps what the room may do there; without one the server keeps what Stop using left, or all six for a first folder. */
export const folderInput = (now: Pick<CommandsNow, "folder"> | null, asked: { root?: string; canChange?: boolean; commands?: boolean }): PersistentRoomWorkspaceDefaultInput => ({
	root: asked.root,
	...(now?.folder.policy ? { toolSelection: (asked.canChange ?? canChangeOf(now)) ? { kind: "standard", allowedToolNames: ALL_TOOL_NAMES } : { kind: "custom", allowedToolNames: READ_TOOL_NAMES } } : {}),
	// Only a choice for programs sends them: any other change keeps them as they stand, the start-on default included.
	...(asked.commands === undefined ? {} : { bashEnabled: asked.commands }),
});

/** Full access lifts the protection, and every other choice made from there brings it back, No as well: commands turned on again later must not find it lifted. A room whose computer or folder can't have any stays as it is. */
export async function saveCommands(roomId: string, now: CommandsNow, asked: CommandsLevel | "no"): Promise<void> {
	const { protection } = now.folder, own = protection?.state === "on" || (protection?.state === "off" && !protection.cause);
	const state = asked === "full" ? "off" : (asked === "no" || asked === "ask") && commandsMay(now) !== "full" ? protection?.state : "on";
	if (!own || state === protection?.state) return saveMode(roomId, now, asked);
	await setPersistentRoomProtection(roomId, state!);
	try {
		await saveMode(roomId, await readCommands(roomId), asked);
	} catch (error) {
		// Never left open by half a change.
		if (state === "off") await setPersistentRoomProtection(roomId, "on");
		throw error;
	}
}

async function saveMode(roomId: string, now: CommandsNow, asked: CommandsLevel | "no"): Promise<void> {
	if (asked === "no") {
		await savePersistentRoomWorkspaceDefault(roomId, folderInput(now, { commands: false }));
		// Where nothing can protect it, the yes goes with the commands: turned on again, they ask.
		if (commandsMay(now) === "full") await updatePersistentRoomBashSettings(roomId, { autoApprove: false, protection: now.folder.protection });
		return;
	}
	// The mode first: a room never runs a program for a moment in the mode it is leaving. Websites go with it, unless it is the one that asks for them alone.
	await updatePersistentRoomBashSettings(roomId, { autoApprove: asked !== "ask", ...(asked === "semi" ? { sites: "ask" } : {}), protection: now.folder.protection });
	if (!commandsOnOf(now)) await savePersistentRoomWorkspaceDefault(roomId, folderInput(now, { commands: true }));
}
