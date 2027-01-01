/**
 * Room permission gate.
 *
 * Every surface (web rooms and the rooms CLI) runs the business persona:
 *   allowed:    memory_*, kb_*, artifact_*, mcp_*, web_search, fetch_url,
 *               all `/` commands
 *   blocked:    bash, write, edit, read, ls, find, grep — users have NO
 *               direct filesystem access by default. Persistent-room
 *               sessions may expose a validated workspace bundle. Bounded
 *               rooms use Exxperts guarded tools
 *               (ls/find/grep/read/write/edit, fenced to the workspace);
 *               Full access rooms use native Pi filesystem tools
 *               (read/ls/find/grep/write/edit). Bash is available only when
 *               explicitly enabled for a manual Full access room session, or for a long
 *               job, whose commands run in a box of their own.
 *
 * Enforcement is a soft gate: if a blocked tool is used, we block with a
 * clear reason. Hard enforcement (binary refuses to even register the
 * tool) is phase 2.
 */

import type { ExtensionAPI } from "@exxeta/exxperts-runtime";

type PersistentRoomWorkspaceAccessMode = "bounded" | "localFiles";

const PERSISTENT_ROOM_BOUNDED_WORKSPACE_TOOLS = new Set(["ls", "find", "grep", "read", "write", "edit"]);
const PERSISTENT_ROOM_LOCAL_FILES_WORKSPACE_TOOLS = new Set(["read", "ls", "find", "grep", "write", "edit"]);
const PERSISTENT_ROOM_AGENT_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,119}$/;

function isPersistentRoomAgentEnvValue(value: string | undefined): boolean {
	const id = String(value || "").trim();
	return id !== "." && id !== ".." && PERSISTENT_ROOM_AGENT_ID_PATTERN.test(id);
}

function parsePersistentRoomWorkspaceAccessMode(value: string | undefined): PersistentRoomWorkspaceAccessMode | null {
	const mode = String(value || "bounded").trim() || "bounded";
	if (mode === "bounded" || mode === "localFiles") return mode;
	return null;
}

function persistentRoomAllowedWorkspaceToolSetForMode(mode: PersistentRoomWorkspaceAccessMode): Set<string> {
	return mode === "localFiles" ? PERSISTENT_ROOM_LOCAL_FILES_WORKSPACE_TOOLS : PERSISTENT_ROOM_BOUNDED_WORKSPACE_TOOLS;
}

function parsePersistentRoomAllowedWorkspaceTools(value: string | undefined, mode: PersistentRoomWorkspaceAccessMode | null): Set<string> {
	if (!mode) return new Set();
	const allowedTools = persistentRoomAllowedWorkspaceToolSetForMode(mode);
	const tools = String(value || "").split(",").map((tool) => tool.trim()).filter(Boolean);
	const unique = new Set<string>();
	for (const tool of tools) {
		if (!allowedTools.has(tool) || unique.has(tool)) return new Set();
		unique.add(tool);
	}
	return unique;
}

function parsePersistentRoomBashEnabled(value: string | undefined): boolean {
	return String(value || "").trim() === "1";
}

function parsePersistentRoomExecutionContext(value: string | undefined): "manual" | "background" | "job" | null {
	const context = String(value || "").trim();
	if (context === "manual" || context === "background" || context === "job") return context;
	return null;
}

// Room persona: NO raw filesystem access. Memory, KB, artifacts, MCP, and
// web research. Workspace tools are granted separately per room below.
// `mcp` is the pi-mcp-adapter proxy tool (single gate for all MCP servers);
// the `mcp_` prefix covers legacy per-tool registrations.
function allowTool(t: string): boolean {
	return (
		t.startsWith("memory_") ||
		t.startsWith("kb_") ||
		t.startsWith("artifact_") ||
		t.startsWith("mcp_") ||
		t === "mcp" ||
		t === "web_search" ||
		t === "fetch_url" ||
		t === "browser" ||
		// read_skill is registered only for rooms with enabled skills, is read-only,
		// and verifies the user-reviewed hash pin itself — safe at the policy baseline.
		t === "read_skill" ||
		// The shelf read pair (files core slice): read-only, fenced to the room's
		// own files/ folder by the tools themselves, default-on for every room.
		t === "read_file" ||
		t === "search_file" ||
		// A room's asks change nothing by themselves: each shows a card, and only the person's answer at the computer gives a folder, turns on commands or gives the room a Linux computer of its own.
		t === "ask_for_folder" ||
		t === "ask_for_commands" ||
		t === "ask_for_computer" ||
		// A long job beside the chat: starting one shows its card, and the job itself works under this same gate.
		t === "start_job" ||
		t === "check_jobs" ||
		t === "suggest_task" ||
		// An empty room of the person's own: made at once only on their plain wish, else by their press on its card.
		t === "suggest_room" ||
		t === "make_image" ||
		t === "change_task" ||
		t === "job_progress" ||
		// Only a long job has it, in a room that may write files, which it looks at again before it makes one.
		t === "make_spreadsheet" ||
		t === "ask_person" ||
		t === "ask_to_open" ||
		// Only the run of a task a file started has these: that file, and a copy of it where the room may write (folder-waits/new-files-tool.ts).
		t === "new_files" ||
		t === "keep_new_file" ||
		// Reads the guide that ships with the app, and nothing else.
		t === "exxperts_guide"
	);
}

export default function (pi: ExtensionAPI) {
	const persistentRoomWorkspaceAccessMode = parsePersistentRoomWorkspaceAccessMode(process.env.EXXETA_PERSISTENT_ROOM_WORKSPACE_ACCESS_MODE);
	const persistentRoomSessionMarked = process.env.EXXETA_PERSISTENT_ROOM_SESSION === "1" && isPersistentRoomAgentEnvValue(process.env.EXXETA_PERSISTENT_ROOM_AGENT);
	const persistentRoomWorkspaceToolsAllowed = persistentRoomSessionMarked
		? parsePersistentRoomAllowedWorkspaceTools(process.env.EXXETA_PERSISTENT_ROOM_WORKSPACE_TOOLS, persistentRoomWorkspaceAccessMode)
		: new Set<string>();
	const context = parsePersistentRoomExecutionContext(process.env.EXXETA_PERSISTENT_ROOM_EXECUTION_CONTEXT);
	const persistentRoomBashOn = persistentRoomSessionMarked
		&& persistentRoomWorkspaceAccessMode === "localFiles"
		&& parsePersistentRoomBashEnabled(process.env.EXXETA_PERSISTENT_ROOM_BASH_ENABLED);
	// Only a person at the computer says yes to a command outside the room's box, so a job never has that one. What a job
	// made is given to the person by a tool of its own.
	const commandTools = !persistentRoomBashOn ? [] : context === "manual" ? ["bash", "run_outside_box"] : context === "job" ? ["bash", "hand_over_file"] : [];
	const isPersistentRoomWorkspaceToolAllowed = (toolName: string): boolean => persistentRoomWorkspaceToolsAllowed.has(toolName) || commandTools.includes(toolName);

	pi.on("tool_call", async (event) => {
		if (allowTool(event.toolName)) return;
		if (isPersistentRoomWorkspaceToolAllowed(event.toolName)) return;

		// Build a directive, retry-friendly block reason. The model should pick
		// the suggested alternative on the next turn without asking the user.
		const t = event.toolName;
		const fsTools = ["bash", "run_outside_box", "read", "ls", "find", "grep", "write", "edit"];
		const hint = fsTools.includes(t)
			? "This room has NO filesystem access. Do NOT retry with another filesystem tool. Tell the user plainly that file access must be enabled for this room in its workspace settings, then offer help on drafting, summaries, or knowledge-base aspects."
			: "Answer directly with the tools available in this room.";
		return {
			block: true,
			reason: `Tool '${t}' is not available in this room. ${hint}`,
		};
	});
}
