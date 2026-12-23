import { describe, expect, it } from "vitest";
import { clampThinkingLevel, getModel, getSupportedThinkingLevels, resolveThinkingLevelRung } from "../src/models.js";

describe("clampThinkingLevel", () => {
	it("settles a missing tier DOWNWARD rather than buying the model's most expensive one", () => {
		// Sonnet 4.6 names "max" but not "xhigh". Walking up would turn a request
		// for xhigh into the top tier, which is somebody's money.
		const model = getModel("anthropic", "claude-sonnet-4-6");
		expect(getSupportedThinkingLevels(model!)).not.toContain("xhigh");
		expect(clampThinkingLevel(model!, "xhigh")).toBe("high");
	});

	it("climbs only when there is nothing below the request", () => {
		// This ladder is off/high/xhigh, so a request for medium has no lower
		// thinking rung to fall to and must climb to high, never drop to off.
		const model = getModel("deepseek", "deepseek-v4-flash");
		expect(getSupportedThinkingLevels(model!)).toEqual(["off", "high", "xhigh"]);
		expect(clampThinkingLevel(model!, "medium")).toBe("high");
		expect(clampThinkingLevel(model!, "low")).toBe("high");
		expect(clampThinkingLevel(model!, "minimal")).toBe("high");
	});

	it("never answers a request for thinking with no thinking at all", () => {
		const model = getModel("deepseek", "deepseek-v4-flash");
		for (const level of ["minimal", "low", "medium", "high", "xhigh", "max"] as const) {
			expect(clampThinkingLevel(model!, level)).not.toBe("off");
		}
	});

	it("lets a request to stop climb when the model cannot stop", () => {
		// gpt-5 on the responses API pins off to null: it always reasons.
		const model = getModel("github-copilot", "gpt-5.4");
		expect(getSupportedThinkingLevels(model!)).not.toContain("off");
		expect(clampThinkingLevel(model!, "off")).toBe("minimal");
	});

	it("settles a stored off on a Fable row onto the cheapest thinking rung, which reaches the provider as effort low", () => {
		// The Fable family rejects thinking disabled with a 400, so its map pins
		// off to null. A room that stored "off" before that lands on "minimal":
		// the Anthropic rows leave minimal unmapped, so it is the lowest rung
		// listed, and the provider folds it onto effort "low".
		const model = getModel("anthropic", "claude-fable-5-1");
		expect(getSupportedThinkingLevels(model!)).toEqual(["minimal", "low", "medium", "high", "xhigh", "max"]);
		expect(clampThinkingLevel(model!, "off")).toBe("minimal");
	});

	it("settles a stored off on the Opus 5.5 row the same way, since that model cannot stop thinking either", () => {
		const model = getModel("anthropic", "claude-opus-5-5");
		expect(getSupportedThinkingLevels(model!)).toEqual(["minimal", "low", "medium", "high", "xhigh", "max"]);
		expect(clampThinkingLevel(model!, "off")).toBe("minimal");
	});

	it.each(["claude-opus-5-6", "claude-sonnet-5-6"] as const)("settles a stored off on %s the same way: neither 5.6 model can stop thinking", (modelId) => {
		const model = getModel("anthropic", modelId);
		expect(getSupportedThinkingLevels(model!)).toEqual(["minimal", "low", "medium", "high", "xhigh", "max"]);
		expect(clampThinkingLevel(model!, "off")).toBe("minimal");
	});

	it("keeps a stored off on the Sonnet 5.5 row, which stops thinking through between_tools", () => {
		const model = getModel("anthropic", "claude-sonnet-5-5");
		expect(getSupportedThinkingLevels(model!)).toEqual(["off", "minimal", "low", "medium", "high", "xhigh", "max"]);
		expect(clampThinkingLevel(model!, "off")).toBe("off");
	});

	it("settles a stored off on a Sonnet 5.5 row outside Anthropic's API, where off is not offered", () => {
		const model = getModel("amazon-bedrock", "global.anthropic.claude-sonnet-5-5");
		expect(getSupportedThinkingLevels(model!)).toEqual(["minimal", "low", "medium", "high", "xhigh", "max"]);
		expect(clampThinkingLevel(model!, "off")).toBe("minimal");
	});

	it("keeps every Haiku 5.5 level as asked, off included, since off never goes out beside an effort", () => {
		const model = getModel("anthropic", "claude-haiku-5-5");
		expect(getSupportedThinkingLevels(model!)).toEqual(["off", "minimal", "low", "medium", "high", "xhigh", "max"]);
		for (const level of ["off", "low", "medium", "high", "xhigh", "max"] as const) {
			expect(clampThinkingLevel(model!, level)).toBe(level);
		}
	});

	it("keeps a reachable level exactly as asked", () => {
		const model = getModel("anthropic", "claude-opus-5");
		for (const level of ["off", "low", "medium", "high", "xhigh", "max"] as const) {
			expect(clampThinkingLevel(model!, level)).toBe(level);
		}
	});
});

describe("resolveThinkingLevelRung", () => {
	it("puts an implicitly folded level on the rung that replaced it", () => {
		// Anthropic has no "minimal": the adapter folds it onto "low" with no map
		// entry to look up, which is why matching on the effort is the only way
		// to find the right rung.
		const model = getModel("anthropic", "claude-opus-5");
		expect(model!.thinkingLevelMap?.minimal).toBeUndefined();
		expect(resolveThinkingLevelRung(model!, "minimal")).toEqual({ level: "low", label: "low" });
	});

	it("never sends a thinking level to the off rung", () => {
		const model = getModel("anthropic", "claude-opus-5");
		for (const level of ["minimal", "low", "medium", "high", "xhigh", "max"] as const) {
			expect(resolveThinkingLevelRung(model!, level)?.level).not.toBe("off");
		}
	});

	it("resolves a level reached through a differently named token", () => {
		// Opus 4.6 reaches "max" through the xhigh token, so a stored "max"
		// belongs on the xhigh rung, which is labelled max.
		const model = getModel("anthropic", "claude-opus-4-6");
		expect(resolveThinkingLevelRung(model!, "max")).toEqual({ level: "xhigh", label: "max" });
	});
});
