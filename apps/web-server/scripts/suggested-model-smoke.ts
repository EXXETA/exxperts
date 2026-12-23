// Who gets Claude's suggested model by itself when a release changes it, and
// who keeps the model they have.
//
// Gets it: a first setup, with a Claude sign-in or with a Claude API key whose
// suggested model was left ticked, and so every new room there.
//
// Keeps theirs: an install whose defaults are stored, whether the person chose
// them or the app stored the suggestion of its day (both look the same on
// disk), so every room on the default keeps its model for the chat and for its
// memory work; a room with picks of its own; and a key's ticked models, which
// gain the new one only when it is ticked.
//
// Offline: real profile files, real auth store and model registry in a temp
// home; no server, no provider, no network.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "suggested-model-home-"));
process.env.HOME = tempHome;
process.env.USERPROFILE = tempHome;
const agentDir = path.join(tempHome, ".exxperts", "agent");
const appDir = path.join(tempHome, ".exxperts", "app");
for (const dir of [agentDir, appDir]) fs.mkdirSync(dir, { recursive: true });
process.env.EXXPERTS_CODING_AGENT_DIR = agentDir;
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = path.join(appDir, "personalized-agents");

const { createPersistentAgentFromScaffoldInput } = await import("../src/persistent-agents.js");
const { createRoomModelCatalog, readStoredAiDefaults, resolveRoomModel, resolveScheduledRoomModel, writeAiDefaults, writeRoomModels } = await import("../src/room-models.js");
const { migrateRoomModels, ROOM_MODELS_MIGRATION_REPORT_FILE } = await import("../src/room-models-migration.js");
const { writeCustomAiProfile } = await import("../src/custom-ai-profiles.js");

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

function pass(label: string): void {
	console.log(`  ok  ${label}`);
}

type Lock = { provider: string; model: string };
const key = (lock: Lock | null | undefined) => (lock ? `${lock.provider}/${lock.model}` : "none");
const SIGN_IN = "anthropic";
const KEY = "anthropic-api-key";
const profileFile = path.join(appDir, "persistent-agent-ai-profile.json");

/** An install signed in to one provider, with the defaults it stored, if any, and the migration's record of them, if it wrote them. */
function install(provider: string, stored?: { conversation: Lock; memory: Lock }, writtenByMigration = false): void {
	for (const file of [profileFile, ROOM_MODELS_MIGRATION_REPORT_FILE, path.join(appDir, "custom-ai-profiles.json")]) fs.rmSync(file, { force: true });
	fs.writeFileSync(path.join(agentDir, "auth.json"), JSON.stringify({ [provider]: { type: "api_key", key: `synthetic-${provider}` } }), { mode: 0o600 });
	if (stored) fs.writeFileSync(profileFile, JSON.stringify({ defaults: stored }));
	if (stored && writtenByMigration) fs.writeFileSync(ROOM_MODELS_MIGRATION_REPORT_FILE, JSON.stringify({ schemaVersion: 1, migratedAt: "2026-12-13T09:00:00.000Z", defaults: { written: true, ...stored, conversationFrom: "recommended" }, collapsed: [], rooms: [], unavailable: [], errors: [] }));
}

let rooms = 0;
function newRoom(): string {
	return createPersistentAgentFromScaffoldInput({ displayName: `Suggested Model ${++rooms}`, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
}

/** What a room runs on for its chat, its memory work and its scheduled tasks. */
function runsOn(room: string): string {
	const catalog = createRoomModelCatalog();
	return [resolveRoomModel(room, "conversation", catalog).effective, resolveRoomModel(room, "memory", catalog).effective, resolveScheduledRoomModel(room, catalog)].map(key).join(" ");
}
const all = (id: string) => [id, id, id].join(" ");

try {
	// --- Gets it -----------------------------------------------------------------
	install(SIGN_IN);
	migrateRoomModels();
	let room = newRoom();
	assert(runsOn(room) === all("anthropic/claude-opus-5-6"), `a first Claude sign-in puts a new room on Opus 5.6, got ${runsOn(room)}`);
	assert(key(readStoredAiDefaults().conversation) === "anthropic/claude-opus-5-6" && key(readStoredAiDefaults().memory) === "anthropic/claude-opus-5-6", `and both defaults store it, got ${JSON.stringify(readStoredAiDefaults())}`);
	pass("a first setup with a Claude sign-in runs a new room, its memory work and its scheduled tasks on Opus 5.6");

	install(KEY);
	writeCustomAiProfile({ providerId: KEY, label: "Claude API key", roomModels: ["claude-opus-5-6"], learnModel: "claude-opus-5-6" });
	room = newRoom();
	assert(runsOn(room) === all("anthropic-api-key/claude-opus-5-6"), `a first Claude key saved with the suggested model puts a new room on Opus 5.6, got ${runsOn(room)}`);
	pass("a first setup with a Claude key, its suggested model left ticked, does the same on the key");

	// --- Keeps theirs ---------------------------------------------------------------
	const OPUS_55 = { provider: SIGN_IN, model: "claude-opus-5-5" };
	const SONNET_55 = { provider: SIGN_IN, model: "claude-sonnet-5-5" };
	for (const [who, writtenByMigration] of [["the app's start", true], ["the first room list", false]] as const) {
		install(SIGN_IN, { conversation: OPUS_55, memory: OPUS_55 }, writtenByMigration);
		const onDefault = newRoom();
		const own = newRoom();
		writeRoomModels(own, { conversation: SONNET_55, memory: OPUS_55 });
		for (const start of ["the first start after the update", "the second"]) {
			migrateRoomModels();
			assert(runsOn(onDefault) === all("anthropic/claude-opus-5-5"), `${start}: a room on a default ${who} stored keeps Opus 5.5, got ${runsOn(onDefault)}`);
			assert(runsOn(own) === "anthropic/claude-sonnet-5-5 anthropic/claude-opus-5-5 anthropic/claude-sonnet-5-5", `${start}: a room with picks of its own keeps them, got ${runsOn(own)}`);
			assert(runsOn(newRoom()) === all("anthropic/claude-opus-5-5"), `${start}: a new room there follows the stored default`);
		}
		pass(`with defaults ${who} stored, nobody's choice, every room keeps Opus 5.5 for its chat and its memory work, and a new room starts on it too`);
		// The way to the new one: Default models, one row for the chat and one for memory.
		writeAiDefaults({ conversation: { provider: SIGN_IN, model: "claude-opus-5-6" } });
		assert(runsOn(newRoom()) === "anthropic/claude-opus-5-6 anthropic/claude-opus-5-5 anthropic/claude-opus-5-6", `the conversation default changed, a new room chats on Opus 5.6 and its memory work stays, got ${runsOn(newRoom())}`);
		assert(runsOn(own) === "anthropic/claude-sonnet-5-5 anthropic/claude-opus-5-5 anthropic/claude-sonnet-5-5", "and a room with picks of its own keeps them");
		pass("changing the default under Default models puts a new room on Opus 5.6");
	}

	install(SIGN_IN, { conversation: { provider: SIGN_IN, model: "claude-sonnet-5" }, memory: { provider: SIGN_IN, model: "claude-haiku-5-5" } });
	migrateRoomModels();
	room = newRoom();
	assert(runsOn(room) === "anthropic/claude-sonnet-5 anthropic/claude-haiku-5-5 anthropic/claude-sonnet-5", `defaults a person chose stay, got ${runsOn(room)}`);
	pass("a person with defaults of their own keeps them, for a new room too");

	install(KEY);
	writeCustomAiProfile({ providerId: KEY, label: "Claude API key", roomModels: ["claude-opus-5-5"], learnModel: "claude-opus-5-5" });
	room = newRoom();
	assert(runsOn(room) === all("anthropic-api-key/claude-opus-5-5"), `a key set up before runs on what was ticked, got ${runsOn(room)}`);
	const offered = () => createRoomModelCatalog().providers.find((provider) => provider.providerId === KEY)!.conversation.map((lock) => lock.model).join();
	assert(offered() === "claude-opus-5-5", `and offers no other model, got ${offered()}`);
	writeCustomAiProfile({ providerId: KEY, label: "Claude API key", roomModels: ["claude-opus-5-5", "claude-opus-5-6", "claude-sonnet-5-6"], learnModel: "claude-opus-5-5" });
	assert(offered() === "claude-opus-5-5,claude-opus-5-6,claude-sonnet-5-6", `ticked, the new models are offered, got ${offered()}`);
	assert(runsOn(room) === all("anthropic-api-key/claude-opus-5-5"), `and the room keeps its model, got ${runsOn(room)}`);
	writeRoomModels(room, { conversation: { provider: KEY, model: "claude-opus-5-6" } });
	assert(key(resolveRoomModel(room, "conversation").effective) === "anthropic-api-key/claude-opus-5-6", "until the room picks one");
	pass("a key set up before offers the new models once they are ticked, and its rooms keep their model until one is picked");

	console.log("suggested-model smoke: all checks passed");
} finally {
	fs.rmSync(tempHome, { recursive: true, force: true });
}
