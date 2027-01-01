// What a room's tools are counted at before a session is bound (room-tool-tokens.ts), against the tools a live answer at
// the computer sends, end to end on a real server with a stand-in model: a room with a folder, with commands on, with a
// folder it only reads and writes, with none and with Memory off. The count is never short by more
// than a twentieth, and too high only by what this computer lacks. A tool that is new, or whose text grew, fails here first.
//
// Offline: a local stand-in model, no provider, no network beyond 127.0.0.1.
import { assert, SizeLimitRooms, useScratchHome } from "./size-limit-setup.js";

const rooms = new SizeLimitRooms({ contextWindow: 200_000, settings: {} });
useScratchHome(rooms.home);
const { roomToolListTokens } = await import("../src/room-tool-tokens.js");
const { resolvePersistentRoomEffectiveWorkspacePolicy } = await import("../src/persistent-room-workspace-policy.js");
/** What only this computer decides: a browser it may lack, and the way out of a box it may not run. */
const MAY_BE_MISSING: Record<string, number> = { browser: 1_360, run_outside_box: 290 };
let failed = 0;

async function row(name: string, change: (id: string) => Promise<{ status: number; body: unknown }>): Promise<void> {
	try {
		const room = await rooms.room(name);
		room.close();
		const changed = await change(room.id);
		assert(changed.status === 200, `the room is set up, got ${changed.status} ${JSON.stringify(changed.body)}`);
		await room.connect();
		await room.say("hello");
		const tools = (rooms.gateway.sent.at(-1)!.tools as { name?: string; function?: { name: string } }[]).map((tool) => (tool.function ?? tool) as { name: string; description?: string; parameters?: unknown });
		const sent = Math.ceil(JSON.stringify(tools.map(({ name, description, parameters }) => ({ name, description, parameters }))).length / 4);
		const counted = roomToolListTokens(room.id, resolvePersistentRoomEffectiveWorkspacePolicy(room.id, room.conversationId));
		const missing = Object.entries(MAY_BE_MISSING).reduce((sum, [tool, tokens]) => sum + (tools.some(({ name }) => name === tool) ? 0 : tokens), 0);
		assert(counted >= sent * 0.95 && counted <= sent * 1.05 + missing, `${tools.length} tools of ${sent} tokens are counted at ${counted}: ${tools.map((tool) => `${tool.name} ${Math.ceil(JSON.stringify(tool).length / 4)}`).join(", ")}`);
		console.log(`  ok  ${name}: ${tools.length} tools of ${sent} tokens, counted at ${counted}`);
		room.close();
	} catch (error) {
		failed += 1;
		console.log(`  FAIL  ${name}: ${error instanceof Error ? error.message : String(error)}`);
	}
}
const folder = (body: object) => (id: string) => rooms.json(`/api/persistent-agents/${id}/workspace-default`, "PUT", body);

try {
	await rooms.open();
	await row("a room with a folder", folder({ workspaceAccessMode: "localFiles" }));
	await row("with commands on", folder({ workspaceAccessMode: "localFiles", bashEnabled: true }));
	await row("with files alone", folder({ workspaceAccessMode: "bounded" }));
	await row("with no folder", (id) => rooms.json(`/api/persistent-agents/${id}/workspace-default`, "DELETE"));
	await row("with Memory off", (id) => rooms.json(`/api/persistent-agents/${id}/memory-switch`, "PUT", { on: false }));
} finally {
	await rooms.close();
}
console.log(failed ? `room-tool-tokens-smoke: ${failed} failed` : "room-tool-tokens-smoke: ok");
process.exit(failed ? 1 : 0);
