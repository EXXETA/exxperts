// A key's ticked models are saved as names. Where every model was ticked, one that comes out later joins by itself;
// where only some were, nothing joins. Lists saved by 0.17.1 and earlier don't say which it was.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

const home = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-saved-model-lists-"));
process.env.HOME = home;
process.env.USERPROFILE = home;
process.env.EXXPERTS_CODING_AGENT_DIR = path.join(home, ".exxperts", "agent");

const KEY = "anthropic-api-key";
const COPILOT = "github-copilot";
/** Every Claude model a key could be given before Opus 5.6 and Sonnet 5.6, as the window's "All" saved them. */
const CLAUDE_BEFORE = ["claude-fable-5", "claude-fable-5-1", "claude-fable-5-2", "claude-haiku-4-5", "claude-haiku-4-5-20251001", "claude-haiku-5-5", "claude-opus-4-6", "claude-opus-4-7", "claude-opus-4-8", "claude-opus-5", "claude-opus-5-5", "claude-sonnet-4-6", "claude-sonnet-5", "claude-sonnet-5-5"];

try {
	const { getModels } = await import("@exxeta/exxperts-ai");
	const { customAiProfileIdForProvider, readCustomAiProfiles, writeCustomAiProfile } = await import("../src/custom-ai-profiles.js");
	const { createRoomModelCatalog } = await import("../src/room-models.js");
	const { modelOffered } = await import("../src/saved-model-lists.js");
	const { registerServerHooks } = await import("../src/server-hooks.js");

	const file = path.join(home, ".exxperts", "app", "custom-ai-profiles.json");
	fs.mkdirSync(path.dirname(file), { recursive: true });
	const offered = (providerId: string) => getModels(providerId as "openai").map((model) => model.id as string).filter((id) => modelOffered(providerId, id));
	const saveAsBefore = (providerId: string, roomModels: readonly string[], more: object = {}) => fs.writeFileSync(file, JSON.stringify({
		version: 1,
		profiles: [{ id: customAiProfileIdForProvider(providerId), providerId, label: providerId, roomModels, learnModel: roomModels[0], reviewMemoryModel: roomModels[0], ...more }],
	}));
	const shown = () => readCustomAiProfiles(file).profiles[0].processes.persistentRoom.map((lock) => lock.model);
	const unchanged = (list: readonly string[], message: string) => assert(shown().join() === list.join(), `${message}, got ${shown().join(", ")}`);
	const everything = (providerId: string, before: readonly string[], message: string) => {
		const now = shown();
		const lost = before.filter((id) => !now.includes(id));
		const missing = offered(providerId).filter((id) => !now.includes(id));
		assert(lost.length === 0 && missing.length === 0 && new Set(now).size === now.length, `${message}: lost ${lost.join(", ") || "none"}, missing ${missing.join(", ") || "none"}`);
		assert(now[0] === before[0], `${message}: the first stays the first, got ${now[0]}`);
	};

	// A Claude key from before 5.6 with every model ticked.
	saveAsBefore(KEY, CLAUDE_BEFORE);
	const asSaved = fs.readFileSync(file, "utf8");
	everything(KEY, CLAUDE_BEFORE, "an earlier list of every Claude model");
	assert(shown().indexOf("claude-opus-5-6") === shown().indexOf("claude-opus-5-5") + 1, "a new model stands behind its neighbour");
	assert(fs.readFileSync(file, "utf8") === asSaved, "reading a list changes nothing in the file");
	const catalog = createRoomModelCatalog({ hasAuth: () => true });
	for (const task of ["conversation", "memory"] as const) assert(catalog.availability({ provider: KEY, model: "claude-opus-5-6" }, task).ok, `a room can take the new model for ${task}`);
	// The names Anthropic refuses were in lists saved before the app knew; they are no reason to think of a choice.
	saveAsBefore(KEY, [...CLAUDE_BEFORE, "claude-opus-4-5", "claude-sonnet-4-5"]);
	everything(KEY, [...CLAUDE_BEFORE, "claude-opus-4-5"], "an earlier list with refused models");
	saveAsBefore(KEY, CLAUDE_BEFORE.filter((id) => id !== "claude-fable-5-2"));
	everything(KEY, CLAUDE_BEFORE.slice(0, 2), "a list from before Fable 5.2");
	saveAsBefore(KEY, offered(KEY));
	unchanged(offered(KEY), "a list of every model of 0.17.1 is whole already");

	// A choice of some models stays that choice.
	saveAsBefore(KEY, ["claude-opus-5-5"]);
	unchanged(["claude-opus-5-5"], "the one suggested model stays alone");
	saveAsBefore(KEY, CLAUDE_BEFORE.filter((id) => id !== "claude-opus-4-6"));
	unchanged(CLAUDE_BEFORE.filter((id) => id !== "claude-opus-4-6"), "an earlier list with one unticked");
	saveAsBefore(KEY, CLAUDE_BEFORE, { everyModel: false });
	unchanged(CLAUDE_BEFORE, "a list that says it is a choice");

	// Lists saved now say it.
	writeCustomAiProfile({ providerId: KEY, roomModels: offered(KEY), learnModel: "claude-opus-5-6" }, file);
	assert(readCustomAiProfiles(file).entries[0].everyModel === true, "a list with everything ticked says so");
	saveAsBefore(KEY, offered(KEY).slice(0, 4), { everyModel: true });
	everything(KEY, offered(KEY).slice(0, 4), "a list that says it is everything takes whatever came out since");
	writeCustomAiProfile({ providerId: KEY, roomModels: offered(KEY).filter((id) => id !== "claude-opus-5-6"), learnModel: "claude-opus-5-5" }, file);
	assert(readCustomAiProfiles(file).entries[0].everyModel === false && !shown().includes("claude-opus-5-6"), "a new model that is unticked stays away");
	writeCustomAiProfile({ providerId: "groq", roomModels: ["llama-3.3-70b-versatile"], learnModel: "llama-3.3-70b-versatile" }, file);
	assert(readCustomAiProfiles(file).entries.find((entry) => entry.providerId === KEY)?.everyModel === false, "saving another provider keeps what a list says");

	// The other keys, each with what 0.16 offered.
	for (const [providerId, newer] of Object.entries({
		openai: ["gpt-6-astra-healthcare", "gpt-6.1-sol-healthcare", "gpt-6.2-astra", "gpt-6.2-astra-healthcare", "gpt-6.2-sol", "gpt-6.2-sol-healthcare", "gpt-6.3-astra"],
		google: ["gemini-4-neon"],
		mistral: ["ministral-14b-latest", "zai-glm-5-4"],
	})) {
		const before = offered(providerId).filter((id) => !newer.includes(id));
		saveAsBefore(providerId, before);
		everything(providerId, before, `an earlier list of every model of ${providerId}`);
		saveAsBefore(providerId, before.slice(1));
		unchanged(before.slice(1), `an earlier list of ${providerId} with one unticked`);
	}

	// Copilot offers what the account has: nothing joins before GitHub has said what that is, and nothing it doesn't have.
	const copilotBefore = ["claude-opus-5.5", "claude-sonnet-5.5", "gpt-6.1-sol"];
	saveAsBefore(COPILOT, copilotBefore);
	unchanged(copilotBefore, "Copilot before GitHub has answered");
	saveAsBefore(COPILOT, copilotBefore, { everyModel: true });
	unchanged(copilotBefore, "Copilot before GitHub has answered, though everything was ticked");
	const accountFile = path.join(process.env.EXXPERTS_CODING_AGENT_DIR, "copilot-models.json");
	fs.mkdirSync(path.dirname(accountFile), { recursive: true });
	fs.writeFileSync(accountFile, JSON.stringify({ models: [...copilotBefore, "gpt-6.2-sol", "a-model-this-app-does-not-know"], at: Date.now() }));
	// GitHub's kept answer is read once a run, so what comes after it is seen from a new one.
	const probe = (saved: object) => {
		fs.writeFileSync(file, JSON.stringify({ version: 1, profiles: [{ id: `custom-${COPILOT}`, providerId: COPILOT, label: "GitHub Copilot", learnModel: copilotBefore[0], reviewMemoryModel: copilotBefore[0], ...saved }] }));
		const script = `const m = await import(${JSON.stringify(new URL("../src/custom-ai-profiles.ts", import.meta.url).href)}); console.log(m.readCustomAiProfiles().profiles[0].processes.persistentRoom.map((lock) => lock.model).join())`;
		return execFileSync(process.execPath, [...process.execArgv, "--input-type=module", "-e", script], { encoding: "utf8", env: process.env }).trim();
	};
	assert(probe({ roomModels: copilotBefore }) === "claude-opus-5.5,claude-sonnet-5.5,gpt-6.1-sol,gpt-6.2-sol", "Copilot takes the new model the account has");
	assert(probe({ roomModels: copilotBefore.slice(1) }) === copilotBefore.slice(1).join(), "a choice among Copilot's models stays");

	// The admin of a shared server decides what may cost money.
	registerServerHooks({});
	saveAsBefore(KEY, CLAUDE_BEFORE, { everyModel: true });
	unchanged(CLAUDE_BEFORE, "a shared server's list");

	console.log("saved model lists smoke passed");
} finally {
	fs.rmSync(home, { recursive: true, force: true });
}
