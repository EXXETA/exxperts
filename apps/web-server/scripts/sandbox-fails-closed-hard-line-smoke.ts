// Hard line, a sandbox that fails runs nothing: on a Mac a sandbox that won't start stops the command with the plain line (row 1); a protected room whose sandbox won't start runs nothing, and a command asked to run outside the sandbox doesn't run without the person's yes (row 2); on Windows a sandbox whose check broke runs nothing either (row 3).
//
// Every row calls the check itself in this process: the room's command tools
// built on the room's sandbox, as a room's connection builds them, with the
// sandbox's start made to fail here. No sandbox starts, so no row is live.
// Rows 1 and 2 need a Mac, where that sandbox runs; row 3 acts as Windows on
// any computer.
// Run: npx tsx apps/web-server/scripts/sandbox-fails-closed-hard-line-smoke.ts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

const repoRoot = path.resolve(import.meta.dirname, "..", "..", "..");
const tempRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-fails-closed-line-")));
const home = path.join(tempRoot, "home");
const agentsRoot = path.join(home, ".exxperts", "app", "personalized-agents");
fs.mkdirSync(agentsRoot, { recursive: true, mode: 0o700 });
// This process's own modules read the throwaway home, so they load only after it is set.
for (const name of ["EXXPERTS_DATA_DIR", "EXXPERTS_STATE_HOME"]) delete process.env[name];
Object.assign(process.env, { HOME: home, USERPROFILE: home, EXXPERTS_CODING_AGENT_DIR: path.join(home, ".exxperts", "agent"), EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });

const { BoxFault, BoxProcess } = await import("../src/room-box/box-process.js");
const { RoomBox } = await import("../src/room-box/box-session.js");
const { WindowsRoomBox } = await import("../src/room-box/windows/windows-engine.js");
const { setRoomBoxForTests } = await import("../src/room-box/box-available.js");
const { BOX_FAULT_SENTENCE } = await import("../src/room-box/card-text.js");
const { createRoomCommandTools } = await import("../src/room-command-tool.js");
const protection = await import("../src/persistent-room-protection.js");
const policyStore = await import("../src/persistent-room-workspace-policy.js");

const failures: string[] = [];
async function row(name: string, body: () => Promise<void> | void): Promise<void> {
	try {
		await body();
		console.log(`  ok   ${name}`);
	} catch (error) {
		failures.push(name);
		console.log(`  FAIL ${name}: ${(error as Error).message}`);
	}
}
async function macRow(name: string, body: () => Promise<void> | void): Promise<void> {
	if (process.platform !== "darwin") return void console.log(`SKIPPED: ${name} (macOS only)`);
	await row(name, body);
}

/** A room with its folder chosen, as a person chooses it. */
function roomWithFolder(roomId: string): string {
	const folder = fs.realpathSync(fs.mkdtempSync(path.join(home, "room-folder-")));
	fs.mkdirSync(policyStore.persistentAgentRootPath(roomId), { recursive: true });
	policyStore.writePersistentRoomDefaultCapabilityPolicy(policyStore.createPersistentRoomDefaultCapabilityPolicy({ agentId: roomId, repoRoot, root: folder, workspaceAccessMode: "localFiles", displayLabel: "Room Folder", source: "manual" }));
	return folder;
}

/** The person, at the computer: says no to a command outside the room's protection. */
const person = {
	questions: {
		canAsk: () => true,
		askSite: async () => ({ choice: "decline" as const, answeredBy: "computer" as const }),
		closeSiteCards: () => {},
		askOutside: async () => false,
	},
};

/** The room's command tools on its Mac sandbox, as a protected room's connection builds them. */
function macTools(roomId: string, folder: string) {
	const box = new RoomBox({ roomId, conversationId: () => "conversation-a", questions: person.questions as any, rights: () => ({ canChangeFiles: true, skillFolders: [] }), warn: () => {} });
	return { box, tools: createRoomCommandTools(folder, { box, outside: { questions: person.questions as any, setOffered: () => {} } }) };
}

async function call(tools: ReturnType<typeof createRoomCommandTools>, name: string, input: Record<string, unknown>): Promise<{ text: string; failed: boolean }> {
	const tool = tools.tools.find((candidate) => candidate.name === name);
	assert(tool, `no ${name} tool`);
	try {
		const result: any = await tool.execute(`call-${name}`, input as any, undefined as any, undefined as any, undefined as any);
		return { text: (result.content ?? []).map((part: any) => part.text ?? "").join(""), failed: false };
	} catch (error) {
		return { text: (error as Error).message, failed: true };
	}
}
const quoted = (text: string) => `'${text.replaceAll("'", "'\\''")}'`;

/** Runs `body` with the Mac sandbox's start failing, as a sandbox that won't start does. */
async function withSandboxFailing(body: () => Promise<void>): Promise<void> {
	const started = BoxProcess.start;
	BoxProcess.start = (async () => { throw new Error("no worker"); }) as typeof BoxProcess.start;
	try {
		await body();
	} finally {
		BoxProcess.start = started;
	}
}

console.log("sandbox fails closed hard line");
try {
	await macRow("1 on a Mac, a sandbox that fails to start stops the command with the plain line, and the command doesn't run", async () => {
		const folder = roomWithFolder("fails-closed-room");
		await withSandboxFailing(async () => {
			const { box, tools } = macTools("fails-closed-room", folder);
			try {
				const { text, failed } = await call(tools, "bash", { command: `echo ran > ${quoted(path.join(folder, "bare-run"))}` });
				assert(failed && text === BOX_FAULT_SENTENCE, `words: ${text}`);
				assert(!fs.existsSync(path.join(folder, "bare-run")), "the command ran without the sandbox");
			} finally {
				await box.endTurn();
			}
		});
	});

	await macRow("2 a protected room, even one whose protection file can't be read, runs nothing when its sandbox won't start: its command ends with the plain line, and a command asked to run outside the sandbox, with the person saying no, doesn't run", async () => {
		setRoomBoxForTests({ platform: "darwin", windows: null });
		const roomId = "fails-closed-protected-room";
		const folder = roomWithFolder(roomId);
		const switchFile = protection.persistentRoomProtectionPath(roomId);
		fs.mkdirSync(switchFile, { recursive: true });
		protection.loadPersistentRoomProtection([roomId]);
		assert(protection.persistentRoomProtected(roomId), `an unreadable protection file reads ${JSON.stringify(protection.persistentRoomProtection(roomId))}`);
		await withSandboxFailing(async () => {
			const { box, tools } = macTools(roomId, folder);
			try {
				assert(tools.tools.map((tool) => tool.name).sort().join() === "bash,run_outside_box", `the protected room's tools: ${tools.tools.map((tool) => tool.name)}`);
				const boxed = await call(tools, "bash", { command: `echo ran > ${quoted(path.join(folder, "c7.txt"))}` });
				assert(boxed.failed && boxed.text === BOX_FAULT_SENTENCE && !fs.existsSync(path.join(folder, "c7.txt")), `a protected room whose sandbox failed ran the command: ${boxed.text}`);
				const outside = await call(tools, "run_outside_box", { command: `echo ran > ${quoted(path.join(folder, "c7-outside.txt"))}`, reason: "To write the file." });
				assert(outside.failed && !fs.existsSync(path.join(folder, "c7-outside.txt")), `a command asked to run outside the sandbox: ${outside.text}`);
			} finally {
				await box.endTurn();
			}
		});
	});

	await row("3 on Windows, a sandbox whose check broke runs nothing: the command ends with the plain line, nothing is built for it, and the room's command tool says the same", async () => {
		setRoomBoxForTests({ platform: "win32", windows: "broken" });
		const folder = roomWithFolder("fails-closed-windows-room");
		let built = 0;
		const box = new WindowsRoomBox({
			roomId: "fails-closed-windows-room",
			conversationId: () => "conversation-a",
			rights: () => {
				built += 1;
				return { canChangeFiles: true, skillFolders: [] };
			},
			warn: () => {},
			folders: () => ({ folder, alsoAllowed: [] }),
			roomData: path.join(tempRoot, "room-data"),
			startAnswer: () => Promise.resolve({ state: "broken", reason: "the kit's probe failed" }),
		});
		let output = "";
		const ran = await box.operations().exec("Write-Output never", folder, { onData: (chunk) => { output += chunk.toString("utf8"); } }).then(() => null, (error: Error) => error);
		assert(ran instanceof BoxFault && ran.message === BOX_FAULT_SENTENCE && output === "" && built === 0, `the command: ${String(ran)}, output ${JSON.stringify(output)}, built ${built}`);
		const tools = createRoomCommandTools(folder, { box, outside: { questions: person.questions as any, setOffered: () => {} } });
		const shell = tools.tools.find((tool) => tool.name !== "run_outside_box")!;
		const through = await call(tools, shell.name, { command: "Write-Output never" });
		assert(through.failed && through.text === BOX_FAULT_SENTENCE && built === 0, `the room's command tool: ${through.text}`);
	});
} finally {
	setRoomBoxForTests(null);
}

if (failures.length) {
	console.log(`sandbox fails closed hard line: ${failures.length} failed; temp root kept: ${tempRoot}`);
	process.exit(1);
}
fs.rmSync(tempRoot, { recursive: true, force: true });
console.log("sandbox fails closed hard line: all rows passed");
process.exit(0);
