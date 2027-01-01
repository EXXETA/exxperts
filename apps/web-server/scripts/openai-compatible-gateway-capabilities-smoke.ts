// Smoke for the gateway store and the four per-model facts it now carries.
//
// Gateway models used to be registered text-only with a silent 128k window, so
// an attached image degraded to a placeholder and the room context chip counted
// against a number nobody had chosen. Web search is the third fact: a model
// that can search through the gateway has to say so, or the request never asks
// it to. Reasoning is the fourth, and the only one that decides whether a
// parameter is sent at all. This proves the whole path in process: the store
// round-trips all four, the legacy single-gateway file is read as the first gateway without
// being rewritten, minted provider ids never collide with the one the existing
// rooms are locked to, and the runtime model registry reads back exactly what
// was written.
//
// Run: node scripts/run-smokes.mjs openai-compatible-gateway-capabilities

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-gateway-capabilities-"));
process.env.HOME = tempHome;
process.env.USERPROFILE = tempHome;
process.env.EXXPERTS_CODING_AGENT_DIR = path.join(tempHome, ".exxperts", "agent");

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

try {
	const gateways = await import("../src/openai-compatible-gateways.js");
	const catalog = await import("../src/openai-compatible-gateway-catalog.js");
	const profiles = await import("../src/persistent-agent-ai-profiles.js");
	const customProfiles = await import("../src/custom-ai-profiles.js");

	const appDir = path.join(tempHome, ".exxperts", "app");
	const legacyPath = path.join(appDir, "openai-compatible-ai-profile.json");
	const storePath = path.join(appDir, "openai-compatible-gateways.json");
	const modelsPath = path.join(tempHome, ".exxperts", "agent", "models.json");

	// ---- nothing configured -------------------------------------------------
	assert(gateways.readOpenAiCompatibleGateways().gateways.length === 0, "no gateway exists before anything is written");
	assert(!profiles.isPersistentAgentAiProfileId("openai-compatible"), "the gateway profile should not exist before a gateway does");

	// ---- a legacy setup is the first gateway, unrewritten -------------------
	fs.mkdirSync(appDir, { recursive: true, mode: 0o700 });
	fs.writeFileSync(legacyPath, JSON.stringify({
		profileId: "openai-compatible",
		providerId: "openai-compatible",
		label: "Company gateway",
		roomModels: [{ modelId: "legacy-primary" }, { modelId: "legacy-secondary" }],
		maintenanceModel: "legacy-maintenance",
	}), { mode: 0o600 });

	const migrated = gateways.readOpenAiCompatibleGateways().gateways;
	assert(migrated.length === 1, `the legacy file should read as one gateway, got ${JSON.stringify(migrated)}`);
	assert(migrated[0].id === "openai-compatible" && migrated[0].providerId === "openai-compatible", "the first gateway keeps both of its ids");
	assert(migrated[0].label === "Company gateway", "the first gateway keeps the name it was given");
	assert(!fs.existsSync(storePath), "reading a legacy setup must not write anything");
	assert(profiles.isPersistentAgentAiProfileId("openai-compatible"), "the legacy gateway is a selectable profile");
	assert(profiles.isPersistentRoomModelForProfile("openai-compatible", "openai-compatible", "legacy-primary"), "an existing room lock still validates against the migrated gateway");
	assert(!profiles.isPersistentRoomModelForProfile("openai-compatible", "openai-compatible", "legacy-maintenance"), "the maintenance model is still not a room model");

	// ---- minted ids never take the one rooms are locked to ------------------
	const minted = gateways.mintGatewayProviderId("Project gateway", ["openai-compatible"]);
	assert(minted === "gateway-project-gateway", `a label should become a readable provider id, got ${minted}`);
	assert(gateways.mintGatewayProviderId("OpenAI compatible", []) !== "openai-compatible", "minting must never hand back the first gateway's id");
	assert(gateways.mintGatewayProviderId("Project gateway", [minted]) === "gateway-project-gateway-2", "a taken id is stepped past, not reused");
	assert(gateways.mintGatewayProviderId("!!!", []) === "gateway-unnamed", "a label with nothing to slugify still yields a usable prefixed id");

	// ---- a second gateway carrying both capability facts --------------------
	const second = gateways.writeOpenAiCompatibleGateway({
		id: minted,
		providerId: minted,
		label: "Project gateway",
		baseUrl: "https://gateway.example.invalid/v1",
		roomModels: [
			{ modelId: "sees-images", vision: true, contextWindow: 200000 },
			{ modelId: "text-only" },
			{ modelId: "searches-web", webSearch: true },
			{ modelId: "thinks", reasoning: true },
		],
		maintenanceModel: "text-only",
	});
	catalog.writeGatewayProviderEntry(second, modelsPath);

	const both = gateways.readOpenAiCompatibleGateways().gateways;
	assert(both.length === 2, `both gateways should be saved, got ${JSON.stringify(both.map((gateway) => gateway.id))}`);
	assert(both[0].id === "openai-compatible", "the first gateway stays first, so auto-follow order does not shuffle");
	const savedSecond = both.find((gateway) => gateway.id === minted)!;
	assert(savedSecond.roomModels[0].vision === true && savedSecond.roomModels[0].contextWindow === 200000, `the store should round-trip both facts, got ${JSON.stringify(savedSecond.roomModels[0])}`);
	// Entries written without a detection snapshot are pre-detection saves, and
	// everything they said, including by omission, reads back as a pinned
	// override so a later detection can never change what they do.
	assert(savedSecond.roomModels[1].vision === false, "a pre-detection model nobody marked reads back pinned off");
	assert(savedSecond.roomModels[2].webSearch === true, `the store should round-trip the web-search flag, got ${JSON.stringify(savedSecond.roomModels[2])}`);
	assert(savedSecond.roomModels[0].webSearch === undefined, "a model nobody marked for web search stays unmarked");
	assert(savedSecond.roomModels[3].reasoning === true, `the store should round-trip the reasoning flag, got ${JSON.stringify(savedSecond.roomModels[3])}`);
	assert(savedSecond.roomModels[0].reasoning === false, "a pre-detection model nobody marked for reasoning reads back pinned off");

	// Writing the second gateway must not have touched the first one's file.
	const legacyAfterWrite = JSON.parse(fs.readFileSync(legacyPath, "utf-8"));
	assert(legacyAfterWrite.label === "Company gateway", "the legacy file is untouched by another gateway's write");

	// ---- the runtime registry reads back what was written -------------------
	const { AuthStorage, ModelRegistry } = await import("@exxeta/exxperts-runtime");
	const registry = ModelRegistry.create(AuthStorage.create());
	const visionModel = registry.find(minted, "sees-images");
	const textModel = registry.find(minted, "text-only");
	assert(visionModel, `the registry should know the gateway's models, got ${JSON.stringify(registry.getAll().map((model) => `${model.provider}/${model.id}`))}`);
	assert(visionModel!.input.includes("image"), `an approved image model must report image input, got ${JSON.stringify(visionModel!.input)}`);
	assert(visionModel!.contextWindow === 200000, `the chosen context window must reach the registry, got ${visionModel!.contextWindow}`);
	assert(!textModel!.input.includes("image"), "a model nobody marked stays text-only");
	assert(textModel!.contextWindow === gateways.GATEWAY_DEFAULT_CONTEXT_WINDOW, `an unset window falls back to the documented default, got ${textModel!.contextWindow}`);
	// The last link before the request layer: the flag has to survive as compat
	// on the model the registry hands out, because that is the only thing the
	// provider reads when it decides whether to ask the gateway to search.
	const searchModel = registry.find(minted, "searches-web");
	assert((searchModel!.compat as any)?.supportsWebSearch === true, `a model marked for web search must reach the registry saying so, got ${JSON.stringify(searchModel!.compat)}`);
	assert((textModel!.compat as any)?.supportsWebSearch === undefined, `a model nobody marked must stay silent about web search, got ${JSON.stringify(textModel!.compat)}`);
	// Reasoning is the gate the request layer reads before it attaches the room's
	// effort: on means the effort travels, off means the gateway never sees the
	// parameter at all.
	const thinkingModel = registry.find(minted, "thinks");
	assert(thinkingModel!.reasoning === true, `a model marked for reasoning must reach the registry saying so, got ${JSON.stringify(thinkingModel!.reasoning)}`);
	assert(textModel!.reasoning === false, `a model nobody marked must reach the registry without reasoning, got ${JSON.stringify(textModel!.reasoning)}`);
	// A model whose gateway declared per-level efforts reaches the registry with
	// the runtime's thinkingLevelMap, and the runtime's own ladder function reads
	// the extended dial off it; a model without a declaration keeps the generic
	// ladder, exactly as before.
	const { getSupportedThinkingLevels } = await import("@exxeta/exxperts-runtime");
	catalog.writeGatewayProviderEntry(gateways.writeOpenAiCompatibleGateway({
		...second,
		roomModels: [
			...second.roomModels,
			{ modelId: "thinks-to-max", detected: { reasoning: true, thinkingLevels: { minimal: false, xhigh: true, max: true }, adaptiveThinking: true } },
		],
	}), modelsPath);
	const laddered = ModelRegistry.create(AuthStorage.create()).find(minted, "thinks-to-max");
	assert(JSON.stringify(laddered!.thinkingLevelMap) === JSON.stringify({ minimal: null, xhigh: "xhigh", max: "max" }), `the declared ladder must reach the registry, got ${JSON.stringify(laddered!.thinkingLevelMap)}`);
	assert(JSON.stringify(getSupportedThinkingLevels(laddered!)) === JSON.stringify(["off", "low", "medium", "high", "xhigh", "max"]), `the runtime must read the extended dial off the map, got ${JSON.stringify(getSupportedThinkingLevels(laddered!))}`);
	assert(JSON.stringify(getSupportedThinkingLevels(thinkingModel!)) === JSON.stringify(["off", "minimal", "low", "medium", "high"]), `an undeclared model keeps the generic ladder, got ${JSON.stringify(getSupportedThinkingLevels(thinkingModel!))}`);
	// Put the gateway back as written, so the sections below see what they expect.
	catalog.writeGatewayProviderEntry(gateways.writeOpenAiCompatibleGateway(second), modelsPath);

	// Unticking the box has to remove the key, not leave it saying true forever.
	const untickedWebSearch = gateways.writeOpenAiCompatibleGateway({ ...second, roomModels: second.roomModels.map((model) => (model.modelId === "searches-web" ? { modelId: model.modelId } : model)) });
	catalog.writeGatewayProviderEntry(untickedWebSearch, modelsPath);
	const afterUntick = JSON.parse(fs.readFileSync(modelsPath, "utf-8")).providers[minted].models.find((model: any) => model.id === "searches-web");
	assert(afterUntick.compat?.supportsWebSearch === undefined, `unticking web search must clear the key, got ${JSON.stringify(afterUntick)}`);
	assert(!("compat" in afterUntick), `a model whose only compat key was ours must not keep an empty compat block, got ${JSON.stringify(afterUntick)}`);
	// The same for reasoning: unticking it must leave the model with no reasoning
	// key at all, because that is what stops the effort parameter being sent.
	const untickedReasoning = gateways.writeOpenAiCompatibleGateway({ ...second, roomModels: second.roomModels.map((model) => (model.modelId === "thinks" ? { modelId: model.modelId } : model)) });
	catalog.writeGatewayProviderEntry(untickedReasoning, modelsPath);
	const thinksAfterUntick = JSON.parse(fs.readFileSync(modelsPath, "utf-8")).providers[minted].models.find((model: any) => model.id === "thinks");
	assert(thinksAfterUntick.reasoning === undefined, `unticking reasoning must clear the key, got ${JSON.stringify(thinksAfterUntick)}`);
	// The maintenance model has no row in the approve list, so nothing here ever
	// spoke for it: a hand-set flag on it must survive a save, not be cleared by
	// a checkbox that was never shown.
	const modelsNow = JSON.parse(fs.readFileSync(modelsPath, "utf-8"));
	modelsNow.providers[minted].models.find((model: any) => model.id === "text-only").compat = { supportsWebSearch: true };
	fs.writeFileSync(modelsPath, JSON.stringify(modelsNow, null, "\t"), { mode: 0o600 });
	catalog.writeGatewayProviderEntry({ ...second, roomModels: [{ modelId: "sees-images", vision: true, contextWindow: 200000 }], maintenanceModel: "text-only" }, modelsPath);
	const maintenanceAfter = JSON.parse(fs.readFileSync(modelsPath, "utf-8")).providers[minted].models.find((model: any) => model.id === "text-only");
	assert(maintenanceAfter.compat?.supportsWebSearch === true, `a flag on the maintenance model must survive a save, got ${JSON.stringify(maintenanceAfter)}`);
	// Put it back, so the rest of this smoke sees the gateway it was written with.
	catalog.writeGatewayProviderEntry(gateways.writeOpenAiCompatibleGateway(second), modelsPath);

	// ---- models.json belongs to the person, not to this writer --------------
	// A hand-annotated catalog: comments and a trailing comma, which the file
	// format officially allows, plus another provider and keys nothing here
	// understands. One Save used to be able to erase all of it.
	const annotatedPath = path.join(tempHome, "annotated-models.json");
	fs.writeFileSync(annotatedPath, `{
	// The company proxy, do not touch
	"providers": {
		"house-proxy": {
			"name": "House proxy",
			"baseUrl": "https://house.invalid/v1",
			"api": "openai-completions",
			"apiKey": "HOUSE_PROXY_KEY",
			"models": [{ "id": "house-model", "name": "House Model" }],
		},
		"${minted}": {
			"name": "Project gateway",
			"baseUrl": "https://gateway.example.invalid/v1",
			"api": "openai-completions",
			"headers": { "x-team": "platform" },
			"models": [
				{ "id": "sees-images", "name": "Sees Images", "maxTokens": 4096, "temperature": 0.2, "compat": { "supportsStrictMode": false } },
			],
		},
	},
	"defaults": { "somethingElse": true },
}
`, { mode: 0o600 });
	catalog.writeGatewayProviderEntry({
		id: minted,
		providerId: minted,
		label: "Project gateway",
		baseUrl: "https://gateway.example.invalid/v1",
		roomModels: [{ modelId: "sees-images", vision: true, webSearch: true, reasoning: true, contextWindow: 200000 }],
		maintenanceModel: "sees-images",
	}, annotatedPath);
	const annotated = JSON.parse(fs.readFileSync(annotatedPath, "utf-8"));
	assert(annotated.providers["house-proxy"]?.apiKey === "HOUSE_PROXY_KEY", `another provider must survive untouched, got ${JSON.stringify(annotated.providers)}`);
	assert(annotated.defaults?.somethingElse === true, "unknown root keys must survive");
	assert(annotated.providers[minted]?.headers?.["x-team"] === "platform", `unknown provider keys must survive, got ${JSON.stringify(annotated.providers[minted])}`);
	assert(annotated.providers[minted].models[0].temperature === 0.2, `unknown per-model keys must survive, got ${JSON.stringify(annotated.providers[minted].models[0])}`);
	// maxTokens is an owned key now: with nothing declared and nothing
	// overridden, the save clears a stale hand-set cap on a gateway model, the
	// same way a withdrawn window would be cleared.
	assert(annotated.providers[minted].models[0].maxTokens === undefined, `an owned maxTokens with no declaration must be cleared, got ${JSON.stringify(annotated.providers[minted].models[0])}`);
	assert(JSON.stringify(annotated.providers[minted].models[0].input) === JSON.stringify(["text", "image"]), "the keys this writer owns are still written");
	assert(annotated.providers[minted].models[0].reasoning === true, `an approved reasoning model is written as one, got ${JSON.stringify(annotated.providers[minted].models[0])}`);
	// Compat is where somebody hand-tunes a stubborn deployment. This writer sets
	// one key inside it and must leave the rest of the block alone.
	assert(annotated.providers[minted].models[0].compat?.supportsStrictMode === false, `a hand-tuned compat key must survive, got ${JSON.stringify(annotated.providers[minted].models[0].compat)}`);
	assert(annotated.providers[minted].models[0].compat?.supportsWebSearch === true, `the one compat key this writer owns is still written, got ${JSON.stringify(annotated.providers[minted].models[0].compat)}`);
	// Comments cannot survive a re-serialisation, so the version that had them
	// has to survive somewhere else.
	const backups = fs.readdirSync(tempHome).filter((name) => name.startsWith("annotated-models.json.bak-"));
	assert(backups.length === 1, `every mutation leaves one backup, got ${JSON.stringify(backups)}`);
	assert(fs.readFileSync(path.join(tempHome, backups[0]), "utf-8").includes("do not touch"), "the backup holds the file as it was, comments included");

	// A file that exists and cannot be understood stops the write dead. Treating
	// it as empty is how one Save deletes every provider in it.
	const brokenCatalogPath = path.join(tempHome, "broken-models.json");
	fs.writeFileSync(brokenCatalogPath, `{ "providers": { "house-proxy": { "name": "House" } `, { mode: 0o600 });
	let refusedCatalog = "";
	try {
		catalog.writeGatewayProviderEntry({ id: minted, providerId: minted, label: "x", baseUrl: "https://x.invalid/v1", roomModels: [{ modelId: "m" }], maintenanceModel: "m" }, brokenCatalogPath);
	} catch (e) {
		refusedCatalog = (e as Error).message;
	}
	assert(/Refusing to write/.test(refusedCatalog), `an unreadable model catalog must refuse the write, got ${JSON.stringify(refusedCatalog)}`);
	assert(fs.readFileSync(brokenCatalogPath, "utf-8").includes("house-proxy"), "a refused write leaves the catalog exactly as it was");
	// The same protection covers removal, which is just as destructive.
	let refusedRemoval = "";
	try {
		catalog.removeGatewayProviderEntry(minted, brokenCatalogPath);
	} catch (e) {
		refusedRemoval = (e as Error).message;
	}
	assert(/Refusing to write/.test(refusedRemoval), `an unreadable model catalog must refuse a removal too, got ${JSON.stringify(refusedRemoval)}`);

	// A provider configured with no models at all is invisible to the registry
	// but very much taken; minting must see it.
	assert(catalog.readCatalogProviderIds(annotatedPath).includes("house-proxy"), "catalog provider ids come from the file, not from model rows");

	// ---- both gateways are profiles, and neither is claimable as custom -----
	const available = profiles.getAvailablePersistentAgentAiProfiles();
	assert(available.some((profile) => profile.id === "openai-compatible") && available.some((profile) => profile.id === minted), "both gateways appear as profiles");
	assert(customProfiles.isReservedCustomProfileProvider(minted), "a saved gateway's provider cannot be claimed by a custom profile");
	assert(customProfiles.isReservedCustomProfileProvider("openai-compatible"), "the first gateway's provider stays reserved");
	const secondProfile = profiles.getPersistentAgentAiProfile(minted);
	assert(secondProfile.providerId === minted && secondProfile.processes.absorb.model === "text-only", `the second gateway's policy should be its own, got ${JSON.stringify(secondProfile.processes.absorb)}`);

	// ---- deleting one gateway leaves the other whole ------------------------
	const removed = gateways.deleteOpenAiCompatibleGateway(minted);
	catalog.removeGatewayProviderEntry(removed!.providerId, modelsPath);
	const remaining = gateways.readOpenAiCompatibleGateways().gateways;
	assert(remaining.length === 1 && remaining[0].id === "openai-compatible", `only the first gateway should remain, got ${JSON.stringify(remaining)}`);
	assert(fs.existsSync(legacyPath), "deleting another gateway must not remove the first one's file");
	const modelsAfterDelete = JSON.parse(fs.readFileSync(modelsPath, "utf-8"));
	assert(!modelsAfterDelete.providers[minted], "the removed gateway leaves the model catalog");

	// ---- a retired provider id is never handed out again --------------------
	// Same label, different endpoint: without the tombstone this mints the id the
	// deleted gateway had, and every room lock still naming it silently
	// re-attaches to somebody else's server.
	const afterDelete = gateways.readOpenAiCompatibleGateways();
	assert(afterDelete.retiredProviderIds.includes(minted), `deleting a gateway should retire its provider id, got ${JSON.stringify(afterDelete.retiredProviderIds)}`);
	const reminted = gateways.mintGatewayProviderId("Project gateway", [...afterDelete.gateways.map((gateway) => gateway.providerId), ...afterDelete.retiredProviderIds]);
	assert(reminted !== minted, `a retired provider id must never be minted again, got ${reminted}`);

	// ---- the first gateway's own file still speaks for it -------------------
	// The store now holds an entry for the default gateway, which is exactly the
	// state in which the store used to start overriding the legacy file and the
	// terminal wizard went quiet.
	gateways.writeOpenAiCompatibleGateway({ ...remaining[0], baseUrl: "https://company.example.invalid/v1" });
	const storeNow = JSON.parse(fs.readFileSync(storePath, "utf-8"));
	assert(storeNow.gateways.some((gateway: any) => gateway.id === "openai-compatible"), "the default gateway is materialised in the store");
	assert(JSON.parse(fs.readFileSync(legacyPath, "utf-8")).label === "Company gateway", "saving the first gateway keeps the legacy file a faithful mirror");
	// A wizard-style edit: the legacy file, rewritten by hand, with no baseUrl
	// field because the wizard's shape has none.
	fs.writeFileSync(legacyPath, JSON.stringify({
		profileId: "openai-compatible",
		providerId: "openai-compatible",
		label: "Renamed by the wizard",
		roomModels: [{ modelId: "wizard-model" }],
		maintenanceModel: "wizard-model",
	}), { mode: 0o600 });
	const afterWizardEdit = gateways.readOpenAiCompatibleGateways().gateways.find((gateway) => gateway.id === "openai-compatible")!;
	assert(afterWizardEdit.label === "Renamed by the wizard", `the wizard's edit must be visible, got ${JSON.stringify(afterWizardEdit)}`);
	assert(afterWizardEdit.roomModels[0].modelId === "wizard-model", `the wizard's model list must be visible, got ${JSON.stringify(afterWizardEdit.roomModels)}`);
	assert(afterWizardEdit.baseUrl === "https://company.example.invalid/v1", `the store still supplies the base URL the wizard cannot store, got ${JSON.stringify(afterWizardEdit)}`);

	// ---- an unreadable store is not an empty one ----------------------------
	const storeBackup = fs.readFileSync(storePath, "utf-8");
	fs.writeFileSync(storePath, "{ this is not json", { mode: 0o600 });
	const brokenRead = gateways.readOpenAiCompatibleGateways();
	assert(brokenRead.unreadable, "a store that cannot be parsed must say so");
	assert(brokenRead.errors.length > 0, "an unreadable store must surface an error, not pass silently");
	let refusedWrite = "";
	try {
		gateways.writeOpenAiCompatibleGateway({ id: "gateway-new", providerId: "gateway-new", label: "New", baseUrl: "https://x.invalid/v1", roomModels: [{ modelId: "m" }], maintenanceModel: "m" });
	} catch (e) {
		refusedWrite = (e as Error).message;
	}
	assert(/Refusing to write/.test(refusedWrite), `writing over an unreadable store must be refused, got ${JSON.stringify(refusedWrite)}`);
	let refusedDelete = "";
	try {
		gateways.deleteOpenAiCompatibleGateway("openai-compatible");
	} catch (e) {
		refusedDelete = (e as Error).message;
	}
	assert(/Refusing to write/.test(refusedDelete), `deleting against an unreadable store must be refused, got ${JSON.stringify(refusedDelete)}`);
	assert(fs.readFileSync(storePath, "utf-8") === "{ this is not json", "a refused write leaves the file exactly as it was");
	fs.writeFileSync(storePath, storeBackup, { mode: 0o600 });

	// ---- deleting the first gateway takes its legacy file with it -----------
	gateways.deleteOpenAiCompatibleGateway("openai-compatible");
	assert(!fs.existsSync(legacyPath), "removing the first gateway removes the file that described it");
	assert(gateways.readOpenAiCompatibleGateways().gateways.length === 0, "no gateway is left");


	// ---- live-shape detection: output caps and modes off a mock gateway -----
	const detect = await import("../src/openai-compatible-gateway-detect.js");
	assert(detect.isNonChatGatewayMode("embedding") && detect.isNonChatGatewayMode("image_generation"), "known non-chat modes classify as non-chat");
	assert(!detect.isNonChatGatewayMode("chat") && !detect.isNonChatGatewayMode(undefined) && !detect.isNonChatGatewayMode("some-future-mode"), "chat, silence and unknown modes stay chat-compatible");

	const { createServer } = await import("node:http");
	const litellm = createServer((req, res) => {
		res.setHeader("content-type", "application/json");
		if (req.url?.startsWith("/model/info")) {
			res.end(JSON.stringify({ data: [
				// Prices as LiteLLM publishes them: USD per single token, the cache
				// prices nullable. 2e-7 is the live figure that must land as 0.2, not
				// as 0.19999999999999998.
				{ model_name: "chatty", model_info: { mode: "chat", max_input_tokens: 200000, max_output_tokens: 64000, supports_reasoning: true, input_cost_per_token: 2e-7, output_cost_per_token: 1.2e-6, cache_read_input_token_cost: 2e-8, cache_creation_input_token_cost: 2.5e-7 } },
				{ model_name: "embedder", model_info: { mode: "embedding", max_input_tokens: 8192 } },
				{ model_name: "quiet", model_info: {} },
				{ model_name: "bad-cap", model_info: { mode: "chat", max_output_tokens: -5 } },
				{ model_name: "half-priced", model_info: { mode: "chat", input_cost_per_token: 2e-7 } },
				{ model_name: "no-cache-price", model_info: { mode: "chat", input_cost_per_token: 3e-6, output_cost_per_token: 1.5e-5, cache_read_input_token_cost: null } },
				{ model_name: "free", model_info: { mode: "chat", input_cost_per_token: 0, output_cost_per_token: 0 } },
				// The caching declaration, nullable like the effort flags: only a
				// real boolean is an answer.
				{ model_name: "claude-cached", model_info: { mode: "chat", supports_prompt_caching: true } },
				{ model_name: "claude-undeclared", model_info: { mode: "chat", supports_prompt_caching: null } },
				// Claude under a name of the company's own, told by what is behind it.
				{ model_name: "company-smart", litellm_params: { model: "bedrock/eu.anthropic.claude-opus-5-5-v1:0" }, model_info: { mode: "chat" } },
				{ model_name: "company-fast", model_info: { mode: "chat", key: "claude-haiku-5-5" } },
			] }));
			return;
		}
		res.end(JSON.stringify({ data: [{ id: "chatty" }, { id: "embedder" }, { id: "quiet" }, { id: "bad-cap" }, { id: "half-priced" }, { id: "no-cache-price" }, { id: "free" }, { id: "claude-cached" }, { id: "claude-undeclared" }, { id: "company-smart" }, { id: "company-fast" }] }));
	});
	await new Promise<void>((resolve) => litellm.listen(0, "127.0.0.1", resolve));
	const litellmPort = (litellm.address() as any).port;
	const litellmModels = (await detect.discoverGatewayModels(`http://127.0.0.1:${litellmPort}`, "test-key")).models;
	litellm.close();
	const chatty = litellmModels.find((model) => model.id === "chatty")!;
	assert(chatty.maxTokens === 64000 && chatty.contextWindow === 200000 && chatty.mode === "chat", `LiteLLM's declared output cap and mode must be detected, got ${JSON.stringify(chatty)}`);
	const embedder = litellmModels.find((model) => model.id === "embedder")!;
	assert(embedder.mode === "embedding" && detect.isNonChatGatewayMode(embedder.mode), `a declared embedding mode must be detected and classify as non-chat, got ${JSON.stringify(embedder)}`);
	const quiet = litellmModels.find((model) => model.id === "quiet")!;
	assert(quiet.maxTokens === undefined && quiet.mode === undefined, `silence must stay silence, got ${JSON.stringify(quiet)}`);
	assert(litellmModels.find((model) => model.id === "bad-cap")!.maxTokens === undefined, "a non-positive cap is not a declaration");
	// The price arrives in the runtime's unit, per million tokens, exactly.
	assert(JSON.stringify(chatty.cost) === JSON.stringify({ input: 0.2, output: 1.2, cacheRead: 0.02, cacheWrite: 0.25 }), `LiteLLM's per-token prices must land as exact per-million figures, got ${JSON.stringify(chatty.cost)}`);
	assert(quiet.cost === undefined, `a row with no price declares none, got ${JSON.stringify(quiet.cost)}`);
	assert(litellmModels.find((model) => model.id === "half-priced")!.cost === undefined, "an input price without an output price is not a price");
	const noCachePrice = litellmModels.find((model) => model.id === "no-cache-price")!;
	assert(JSON.stringify(noCachePrice.cost) === JSON.stringify({ input: 3, output: 15, cacheRead: 3, cacheWrite: 3 }), `a missing cache price falls back to the input price, got ${JSON.stringify(noCachePrice.cost)}`);
	assert(JSON.stringify(litellmModels.find((model) => model.id === "free")!.cost) === JSON.stringify({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }), "a declared zero price is a price");
	assert(litellmModels.find((model) => model.id === "claude-cached")!.promptCaching === true, "a declared prompt-caching support must be detected");
	assert(litellmModels.find((model) => model.id === "claude-undeclared")!.promptCaching === undefined, "a null caching flag is not a declaration");
	assert(quiet.promptCaching === undefined, "silence about caching stays silence");
	assert(JSON.stringify(litellmModels.filter((model) => model.claude).map((model) => model.id)) === JSON.stringify(["claude-cached", "claude-undeclared", "company-fast", "company-smart"]), `Claude is known by its name or the one behind it, got ${JSON.stringify(litellmModels)}`);
	assert(gateways.parseGatewayDetectedSnapshot({ claude: true }).claude === true && !("claude" in gateways.parseGatewayDetectedSnapshot({ claude: null })), "whether it is Claude is kept only where it is said");

	const openrouter = createServer((req, res) => {
		res.setHeader("content-type", "application/json");
		if (req.url?.startsWith("/model/info")) {
			res.statusCode = 404;
			res.end("{}");
			return;
		}
		res.end(JSON.stringify({ data: [
			// OpenRouter prices are per-token decimals as strings; the cache
			// write price is the one this shape most often leaves out.
			{ id: "router-model", context_length: 1000000, top_provider: { context_length: 400000, max_completion_tokens: 32000 }, pricing: { prompt: "0.0000002", completion: "0.0000012", input_cache_read: "0.00000002" } },
			// The auto router publishes -1 for a price it cannot know.
			{ id: "auto-router", pricing: { prompt: "-1", completion: "-1" } },
			{ id: "no-pricing" },
		] }));
	});
	await new Promise<void>((resolve) => openrouter.listen(0, "127.0.0.1", resolve));
	const orPort = (openrouter.address() as any).port;
	const orModels = (await detect.discoverGatewayModels(`http://127.0.0.1:${orPort}`, "test-key")).models;
	openrouter.close();
	const routerModel = orModels.find((model) => model.id === "router-model")!;
	assert(routerModel.maxTokens === 32000, `OpenRouter's top_provider.max_completion_tokens must be detected, got ${JSON.stringify(routerModel)}`);
	assert(JSON.stringify(routerModel.cost) === JSON.stringify({ input: 0.2, output: 1.2, cacheRead: 0.02, cacheWrite: 0.2 }), `OpenRouter's pricing strings must be read per million with the cache write falling back to input, got ${JSON.stringify(routerModel.cost)}`);
	assert(orModels.find((model) => model.id === "auto-router")!.cost === undefined, "a negative price is not a price");
	assert(orModels.find((model) => model.id === "no-pricing")!.cost === undefined, "a row without a pricing block declares none");
	assert(orModels.every((model) => model.promptCaching === undefined), "the /models row shapes never declare caching");

	// ---- the price reaches the registry, and only where one was published ----
	// This is the link Usage's money lives on: the registry's cost is what the
	// provider multiplies every turn by, and a model with none multiplies by
	// zero, which the ledger records as an unpriced turn.
	const pricedGateway = gateways.writeOpenAiCompatibleGateway({
		id: "gateway-priced",
		providerId: "gateway-priced",
		label: "Priced gateway",
		baseUrl: "https://priced.example.invalid/v1",
		roomModels: [
			{ modelId: "priced", detected: { cost: { input: 0.2, output: 1.2, cacheRead: 0.02, cacheWrite: 0.25 } } },
			{ modelId: "silent", detected: {} },
		],
		maintenanceModel: "priced",
	});
	catalog.writeGatewayProviderEntry(pricedGateway, modelsPath);
	const pricedRegistry = ModelRegistry.create(AuthStorage.create());
	assert(JSON.stringify(pricedRegistry.find("gateway-priced", "priced")!.cost) === JSON.stringify({ input: 0.2, output: 1.2, cacheRead: 0.02, cacheWrite: 0.25 }), `a published price must reach the registry as written, got ${JSON.stringify(pricedRegistry.find("gateway-priced", "priced")!.cost)}`);
	const silentEntry = JSON.parse(fs.readFileSync(modelsPath, "utf-8")).providers["gateway-priced"].models.find((model: any) => model.id === "silent");
	assert(!("cost" in silentEntry), `a silent gateway writes no cost key, got ${JSON.stringify(silentEntry)}`);
	assert(JSON.stringify(pricedRegistry.find("gateway-priced", "silent")!.cost) === JSON.stringify({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }), "a model with no price reaches the registry at the zero default, never at somebody else's number");

	// ---- cache markers: every Claude model that doesn't refuse them, and nowhere else ----
	// Claude caches nothing unless a prompt is marked, whatever name it has at
	// the gateway, and a gateway that can't say whether it takes marks is no
	// reason to leave them out. A marker on another model has been seen failing
	// the whole request, so a silent model's entry must stay byte-identical to
	// what it always was.
	// Pre-seed a hand-tuned compat key beside where ours will go, and a stale
	// hand-set marker on the gpt model that must not survive the save.
	fs.writeFileSync(modelsPath, JSON.stringify({ providers: { "gateway-cached": { name: "Cached", baseUrl: "https://cached.example.invalid/v1", api: "openai-completions", models: [
		{ id: "claude-sonnet-cached", name: "claude-sonnet-cached", compat: { handTuned: true } },
		{ id: "gpt-cached", name: "gpt-cached", compat: { cacheControlFormat: "anthropic" } },
	] } } }), { mode: 0o600 });
	const cachedGateway = gateways.writeOpenAiCompatibleGateway({
		id: "gateway-cached",
		providerId: "gateway-cached",
		label: "Cached",
		baseUrl: "https://cached.example.invalid/v1",
		roomModels: [
			{ modelId: "claude-sonnet-cached", detected: { promptCaching: true } },
			{ modelId: "gpt-cached", detected: { promptCaching: true } },
			{ modelId: "deepseek-silent", detected: {} },
			{ modelId: "claude-silent", detected: {} },
			{ modelId: "company-smart", detected: { claude: true } },
			{ modelId: "company-old", detected: { claude: true, promptCaching: false } },
		],
		maintenanceModel: "claude-sonnet-cached",
	});
	catalog.writeGatewayProviderEntry(cachedGateway, modelsPath);
	const cachedModels = JSON.parse(fs.readFileSync(modelsPath, "utf-8")).providers["gateway-cached"].models;
	const cachedEntry = (id: string) => cachedModels.find((model: any) => model.id === id);
	assert(cachedEntry("claude-sonnet-cached").compat?.cacheControlFormat === "anthropic", `a declared claude model gets the marker key, got ${JSON.stringify(cachedEntry("claude-sonnet-cached"))}`);
	assert(cachedEntry("claude-sonnet-cached").compat?.handTuned === true, `a hand-tuned compat key survives beside ours, got ${JSON.stringify(cachedEntry("claude-sonnet-cached").compat)}`);
	assert(!("compat" in cachedEntry("gpt-cached")), `a declared non-claude model gets no marker, and a stale hand-set one is cleared, got ${JSON.stringify(cachedEntry("gpt-cached"))}`);
	assert(JSON.stringify(["claude-silent", "company-smart", "company-old"].map((id) => cachedEntry(id).compat?.cacheControlFormat ?? null)) === JSON.stringify(["anthropic", "anthropic", null]), `Claude is marked under any name unless the gateway says no, got ${JSON.stringify(cachedModels)}`);
	assert(JSON.stringify(cachedEntry("deepseek-silent")) === JSON.stringify({ id: "deepseek-silent", name: "deepseek-silent", contextWindow: gateways.GATEWAY_DEFAULT_CONTEXT_WINDOW }), `a silent model's entry stays exactly what it always was, got ${JSON.stringify(cachedEntry("deepseek-silent"))}`);
	// The last link: the marker reaches the registry's compat, which is the only
	// thing the request layer reads before it puts cache_control on the wire.
	const cachedRegistry = ModelRegistry.create(AuthStorage.create());
	assert((cachedRegistry.find("gateway-cached", "claude-sonnet-cached")!.compat as any)?.cacheControlFormat === "anthropic", `the marker must reach the registry, got ${JSON.stringify(cachedRegistry.find("gateway-cached", "claude-sonnet-cached")!.compat)}`);
	assert((cachedRegistry.find("gateway-cached", "deepseek-silent")!.compat as any)?.cacheControlFormat === undefined, "a silent model reaches the registry without the marker, so no request ever carries one");
	// A withdrawn declaration takes the key with it on the next save.
	catalog.writeGatewayProviderEntry(gateways.writeOpenAiCompatibleGateway({
		...cachedGateway,
		roomModels: cachedGateway.roomModels.map((model) => (model.modelId === "claude-sonnet-cached" ? { modelId: model.modelId, detected: { promptCaching: false } } : model)),
	}), modelsPath);
	const revokedEntry = JSON.parse(fs.readFileSync(modelsPath, "utf-8")).providers["gateway-cached"].models.find((model: any) => model.id === "claude-sonnet-cached");
	assert(revokedEntry.compat?.cacheControlFormat === undefined && revokedEntry.compat?.handTuned === true, `a withdrawn declaration clears the marker and touches nothing else in compat, got ${JSON.stringify(revokedEntry.compat)}`);

	fs.rmSync(tempHome, { recursive: true, force: true });
	console.log("openai-compatible gateway capabilities smoke passed");
} catch (error) {
	console.error(error instanceof Error ? error.stack || error.message : error);
	console.error(`temp HOME preserved for inspection: ${tempHome}`);
	process.exitCode = 1;
}
