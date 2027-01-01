// What the tools of a room's next answer take of the model's window, for a fit made before a session is bound to measure
// them: the start text's notes are cut by it (persistent-agent-boot.ts), and a model is called too small by it
// (room-thread-routes.ts). It counts the tools a live answer at the computer is given (room-socket.ts), each by its own
// size, since they run from 60 tokens to more than 1,000: counted short, the notes would take the room the chat needs.
// room-tool-tokens-smoke.ts holds this against what a live answer really sends.

import { memoryOn } from "./memory-switch.js";
import { getPersistentRoomToolPolicy } from "./persistent-room-tool-policy.js";
import { persistentRoomCommandsSwitchedOff, type PersistentRoomEffectiveWorkspacePolicy } from "./persistent-room-workspace-policy.js";
import { roomBrowserOn } from "./room-browser/browser-store.js";
import { isSharedServer } from "./server-hooks.js";

/** Each tool's name, description and parameters as sent, in the app's estimated tokens. `mcp` between a room without a connector (190) and one with (490), without what a connector says of itself. */
const TOKENS: Readonly<Record<string, number>> = {
	web_search: 125, fetch_url: 140, read_file: 180, search_file: 165, memory_recall: 265, mcp: 340,
	read: 155, ls: 65, find: 105, grep: 280, write: 120, edit: 140,
	bash: 200, run_outside_box: 290, ask_for_folder: 275, ask_for_commands: 120,
	memory_learn_now: 250, memory_forget: 535, browser: 1_360,
	start_job: 510, check_jobs: 150, suggest_task: 510, change_task: 325, suggest_room: 110,
	ask_to_open: 150, exxperts_guide: 100, read_skill: 165, make_image: 290,
};
/** A tool not named above: about what the others take on average. */
const TOKENS_OF_ANOTHER = 250;

/**
 * The room's tools under these workspace settings, for a conversation with no bound session to measure. Whether this
 * computer has a browser and a box is only known once a session binds, and a phone is offered less than the computer:
 * they count wherever they could be, which leaves the chat more room, never less.
 */
export function roomToolListTokens(agentId: string, policy: PersistentRoomEffectiveWorkspacePolicy): number {
	const here = !isSharedServer();
	const folder = policy?.workspaceToolsEnabled === true;
	const commands = policy?.bashEnabled === true;
	const mayAskForCommands = here && folder && !commands && policy?.workspaceAccessMode === "localFiles" && !persistentRoomCommandsSwitchedOff(agentId, "");
	const { allowedToolNames } = getPersistentRoomToolPolicy(agentId, {
		workspaceToolsEnabled: folder,
		workspaceToolNames: policy?.allowedToolNames ?? [],
		workspaceAccessMode: policy?.workspaceAccessMode,
		bashEnabled: commands || mayAskForCommands,
		bashRuntimeAllowed: true,
		outsideToolOffered: here && commands,
		asks: { folder: here && folder, commands: mayAskForCommands },
		learnNow: memoryOn(agentId),
		forget: true,
		browser: here && roomBrowserOn(agentId),
		jobs: here,
		asksForPages: here,
		guide: here,
		pictures: here,
	});
	return [...allowedToolNames, "read_skill"].reduce((sum, name) => sum + (TOKENS[name] ?? TOKENS_OF_ANOTHER), 0);
}
