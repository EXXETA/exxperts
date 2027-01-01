// What a room knows about itself, as the model really receives it (synthetic
// gateway, real server), plus the states a wire run cannot reach.
// Pins:
//   1. the system prompt names this installation's version and sends questions
//      on the app to exxperts_guide, which the room has; a shared server links
//      its docs: a release its own tag, a checkout or an unreadable version main;
//   2. how the app works, what it can do and the names on its screen are looked
//      up, so the system prompt itself carries none of it;
//   3. the live workspace part, per folder state: no folder says how to set
//      one; an older Bounded room reads Commands switched off and never asks;
//      commands off in a room made before may ask; Commands on says no more
//      than "on", and nothing asks for a second consent;
//   4. a shared server says it offers no folder and no commands yet;
//   5. the room-state message carries today's date, and a new day sends a new
//      copy, so a conversation reopened days later does not keep its boot day.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ROOM_STATE_CUSTOM_TYPE } from "@exxeta/exxperts-runtime";
import { agentsRoot, assert, copiesIn, openRoom, RoomSocket, startRoomStateServer, stopRoomStateServer, tempHome, type SentRequest } from "./room-state-setup.js";
import { roomStateMessageFor, type RoomStateParts } from "../src/room-state-message.js";
import { createPersistentRoomDefaultCapabilityPolicy, writePersistentRoomDefaultCapabilityPolicy } from "../src/persistent-room-workspace-policy.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const version = String(JSON.parse(fs.readFileSync(path.join(repoRoot, "package.json"), "utf8")).version);

// A room with no folder of its own: nobody can give it another, so it says what it couldn't do.
const NO_FOLDER = "This room has no folder: you can't open the user's files beyond the ones added in the chat, save a file or run commands. Asked for one of these, say what you couldn't do; they can choose a folder for this room at their computer.";
const SHARED_NO_FOLDER = "This server offers no folder and no commands yet; results stay in the chat.";
const COMMANDS_MAY_ASK = "- Commands: off. If a job truly needs a command, call ask_for_commands; don't send them to a setting.";
const COMMANDS_SWITCHED_OFF = "- Commands: off, because the person switched them off. Don't ask for them: say what you couldn't do, and that they can turn on Run commands in Room settings on the computer.";
/** Where a file the room makes lands: the folder's name, never a claim about a panel. */
const WHERE_A_FILE_IS = "Say where a file is by the folder's name, and give the whole path only when they ask for it.";
/** Told by exxperts_guide, from the guide of this version, and so not here, where it would go stale. */
const LOOKED_UP = ["Room settings →", "Settings →", "Built in", "Memory on screen", "at the top right of the room", "github.com"];
const installation = (named: string) => `\n---\n\n# This app\n\n${named}. When the user asks what you or exxperts can do here (on their phone, while they are away), how it works or where something is, look it up with exxperts_guide before you answer, and use its names for buttons and pages. If it isn't there, say you don't know of it, and never guess a setting.`;

let passes = 0;
const pass = (label: string) => { passes++; console.log(`  ok ${label}`); };
const failures: string[] = [];
async function scenario(label: string, run: () => Promise<void>): Promise<void> {
	try {
		await run();
		pass(label);
	} catch (caught) {
		failures.push(label);
		console.error(`  FAILED ${label}: ${(caught as Error).message}`);
	}
}

const sockets: RoomSocket[] = [];
/** The one request a first message in a new conversation sends, and the room-state copy it carries. */
async function firstTurn(name: string, folder?: { mode: "bounded" | "localFiles"; bash: boolean; madeBefore?: true }): Promise<{ request: SentRequest; copy: string }> {
	const { roomId, conversationId } = await openRoom(name, folder && (async (id) => {
		const root = path.join(tempHome, `folder-${id}`);
		fs.mkdirSync(root, { recursive: true });
		// A room made before commands started on has no such file.
		if (folder.madeBefore) fs.rmSync(path.join(agentsRoot, id, "runtime", "commands-start-on.json"), { force: true });
		writePersistentRoomDefaultCapabilityPolicy(createPersistentRoomDefaultCapabilityPolicy({ agentId: id, repoRoot, root, workspaceAccessMode: folder.mode, displayLabel: "Project", source: "manual", bashEnabled: folder.bash }), { persistentAgentsRoot: agentsRoot });
	}));
	const room = await RoomSocket.connect(roomId, conversationId);
	sockets.push(room);
	const sent = await room.prompt("Hello.");
	assert(sent.length === 1, `one request, got ${sent.length}`);
	const copies = copiesIn(sent[0]);
	assert(copies.length === 1, `one room-state copy, got ${copies.length}`);
	return { request: sent[0], copy: copies[0] };
}

const currentWorkspace = (copy: string) => copy.slice(copy.indexOf("## Current workspace"));
const today = (now = new Date()) => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;

let error: unknown;
try {
	await startRoomStateServer();

	await scenario("no folder: the version, the kernel lines, the folder sentence and today's date reach the model", async () => {
		const { request, copy } = await firstTurn("Plain Room");
		// The server's rule, from room-socket.ts: this smoke also runs in the public copy, an export with no .git, and there the server is right to name a release.
		const checkout = fs.existsSync(path.join(repoRoot, ".git"));
		assert(request.system.includes(installation(`exxperts ${version}${checkout ? ", a development build" : ""}`)), `the system prompt names this ${checkout ? "checkout as a development build" : "folder as a release"}, got:\n${request.system.slice(request.system.indexOf("# This app") - 2, request.system.indexOf("# This app") + 500)}`);
		assert(request.tools.includes("exxperts_guide"), `the room has the guide it is sent to, got ${request.tools.join(", ")}`);
		assert(request.system.indexOf("# This app") > request.system.indexOf("# What you know"), "what says the version comes after the boot prompt, not inside the frozen kernel");
		for (const name of LOOKED_UP) assert(!request.system.includes(name), `the system prompt leaves "${name}" to the guide`);
		assert(currentWorkspace(copy).includes(`${NO_FOLDER}`), `the live part says how to set a folder, got:\n${currentWorkspace(copy)}`);
		assert(copy.includes(`\n\nToday is ${today()}, a `), `the copy carries today's date, got:\n${copy.slice(0, 400)}`);
	});

	await scenario("an older Bounded room: it can change files, commands are switched off and it never asks", async () => {
		const { copy } = await firstTurn("Bounded Room", { mode: "bounded", bash: false });
		const live = currentWorkspace(copy);
		assert(!live.includes("- Access:") && live.includes("- Can change files: on\n") && live.includes(COMMANDS_SWITCHED_OFF) && !live.includes("ask_for_commands"), `the live part says commands are switched off, got:\n${live}`);
		assert(live.includes("nothing else: secret files, the app's own data and links that lead out stay closed."), `it says what stays closed, got:\n${live}`);
		assert(live.includes(WHERE_A_FILE_IS) && !live.includes("panel") && !live.includes(" NOT "), `a file is named by its folder, said in ordinary case, got:\n${live}`);
		assert(!live.includes("This room has no folder"), "a room with a folder is not told to set one");
	});

	await scenario("commands off in a room made before: the room may ask for them, and the start text says nothing of them", async () => {
		const { request, copy } = await firstTurn("Full Room", { mode: "localFiles", bash: false, madeBefore: true });
		const live = currentWorkspace(copy);
		assert(!live.includes("- Access:") && live.includes(COMMANDS_MAY_ASK), `the live part says the room may ask, got:\n${live}`);
		assert(!/bash/i.test(request.system), "and the start text, which can't know what comes on later, says nothing of commands");
	});

	await scenario("Commands on: the room runs a command when a task needs it", async () => {
		const { request, copy } = await firstTurn("Bash Room", { mode: "localFiles", bash: true });
		const live = currentWorkspace(copy);
		assert(live.includes("- Commands: on\n") && !live.includes("ask_for_commands"), `the live part says enabled and no more, got:\n${live}`);
		assert(!request.system.includes("explicitly asks for shell execution"), "nothing asks for a second consent");
	});

	await scenario("a release names its number; an unreadable version says so", async () => {
		const { persistentAgentInstallationSection } = await import("../src/persistent-agent-constitution.js");
		const release = persistentAgentInstallationSection({ version: "0.15.0", developmentBuild: false });
		assert(release === installation("exxperts 0.15.0"), `a release names its number, got:\n${release}`);
		const unknown = persistentAgentInstallationSection({ version: null, developmentBuild: false });
		assert(unknown === installation("exxperts (version unknown)"), `an unreadable version says so, got:\n${unknown}`);
	});

	await scenario("a new day sends a new copy with the new date, the same day sends none", async () => {
		const parts: RoomStateParts = { run: "chat", identity: "\n\n## Current identity\n\nYour name is now **Day Room**.", rules: "", instructions: { kind: "unchanged", section: "\n\n## Current instructions\n\nNone." }, workspace: "\n\n## Current workspace\n\nNone." };
		const monday = new Date(2026, 10, 2, 9);
		const first = roomStateMessageFor(parts, [], undefined, monday);
		assert(first?.content.includes("Today is 2026-11-02, a Monday."), `the copy names the day, got:\n${first?.content}`);
		const latest = [{ role: "custom", customType: ROOM_STATE_CUSTOM_TYPE, content: first!.content, details: first!.details }];
		assert(roomStateMessageFor(parts, latest, undefined, new Date(2026, 10, 2, 23)) === undefined, "later the same day nothing changed, so no copy is sent");
		const thursday = roomStateMessageFor(parts, latest, undefined, new Date(2026, 10, 5, 8));
		assert(thursday?.content.includes("Today is 2026-11-05, a Thursday.") && !thursday.content.includes("2026-11-02"), `days later a new copy names the new day, got:\n${thursday?.content}`);
	});

	// Last: the registry takes one registration per process.
	await scenario("a shared server offers no folder and no commands yet, and links the docs of its version", async () => {
		const { buildPersistentRoomCurrentWorkspaceSection } = await import("../src/persistent-agent-boot.js");
		const none = { workspaceToolsEnabled: false, capability: undefined } as any;
		assert(buildPersistentRoomCurrentWorkspaceSection(none).includes(NO_FOLDER), "without the hook, the desktop's folder sentence");
		const { registerServerHooks } = await import("../src/server-hooks.js");
		registerServerHooks({ ignoresStoredWorkspaceSettings: () => true });
		const shared = buildPersistentRoomCurrentWorkspaceSection(none);
		assert(shared.includes(SHARED_NO_FOLDER) && !shared.includes("Room settings") && !shared.includes("Bash"), `a shared server names no setting it does not offer, got:\n${shared}`);
		const { persistentAgentInstallationSection } = await import("../src/persistent-agent-constitution.js");
		const release = persistentAgentInstallationSection({ version: "0.15.0", developmentBuild: false });
		assert(release.includes("/tree/v0.15.0/docs") && release.includes("/blob/v0.15.0/CHANGELOG.md") && release.includes("readable with your web tools"), `there a release links its tag, got:\n${release}`);
		const unknown = persistentAgentInstallationSection({ version: null, developmentBuild: false });
		assert(unknown.includes("/tree/main/docs") && !unknown.includes("of this version"), `and an unreadable version main, got:\n${unknown}`);
	});

	if (failures.length > 0) throw new Error(`${failures.length} case${failures.length === 1 ? "" : "s"} failed`);
	console.log(`room-self-awareness-smoke: ${passes} checks passed`);
} catch (caught) {
	error = caught;
	console.error(`room-self-awareness-smoke FAILED: ${(caught as Error).message}`);
	process.exitCode = 1;
} finally {
	for (const socket of sockets) await socket.close().catch(() => {});
	await stopRoomStateServer(error);
}
