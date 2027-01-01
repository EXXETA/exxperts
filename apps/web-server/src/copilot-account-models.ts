/**
 * Which AIs the connected GitHub Copilot account has. What Copilot offers
 * depends on the plan and on what a company switched off, so the runtime's own
 * list names many the account would refuse. GitHub is asked, and its answer is
 * kept for the pickers, which can't wait for it.
 */
import fs from "node:fs";
import path from "node:path";
import { normalizeDomain } from "@exxeta/exxperts-ai/oauth";
import { AuthStorage, getAgentDir, listGitHubCopilotModels, writeFileAtomic } from "@exxeta/exxperts-runtime";
import { COPILOT_PROVIDER, copilotAccountModels } from "./copilot-connect.js";
import { isSharedServer } from "./server-hooks.js";

/** The one suggested, and tagged as recommended: the first of these the account has. */
export const COPILOT_SUGGESTS: readonly string[] = ["claude-sonnet-5.5", "claude-opus-5.5", "gpt-6.2-sol", "gpt-6.1-sol"];

/** A plan changes rarely, and the AI models window asks each time it opens. */
const ASK_AGAIN_AFTER_MS = 24 * 60 * 60_000;
/** Asking starts GitHub's program, so a list that didn't come isn't asked for at every look. */
const TRY_AGAIN_AFTER_MS = 10 * 60_000;

type Kept = { models: ReadonlySet<string>; at: number };
let kept: Kept | null | undefined;
let triedAt = Number.NEGATIVE_INFINITY;
/** Counts the sign-ins: an answer about the one before says nothing about this one. */
let signIn = 0;

const file = () => path.join(getAgentDir(), "copilot-models.json");

function readKept(): Kept | null {
	if (kept !== undefined) return kept;
	try {
		const { models, at } = JSON.parse(fs.readFileSync(file(), "utf8"));
		kept = Array.isArray(models) && models.length > 0 && models.every((id) => typeof id === "string") && typeof at === "number" ? { models: new Set(models), at } : null;
	} catch {
		kept = null;
	}
	return kept;
}

/** Asks GitHub, and keeps the answer. Undefined where Copilot isn't connected; throws where GitHub doesn't say. */
export async function askCopilotAccountModels(): Promise<ReadonlySet<string> | undefined> {
	const storage = AuthStorage.create();
	const credential = storage.get(COPILOT_PROVIDER);
	// GitHub's own program holds its sign-in itself, so it is asked, and there is no token to send.
	const throughProgram = credential?.type === "copilot_program";
	const token = throughProgram ? undefined : await storage.getApiKey(COPILOT_PROVIDER);
	if (!throughProgram && !token) return undefined;
	const mine = signIn;
	triedAt = Date.now();
	// A company sign-in's token names no address: the list is asked at the sign-in's company GitHub, as chat requests are.
	const companyUrl = credential?.type === "oauth" && typeof credential.enterpriseUrl === "string" ? credential.enterpriseUrl : "";
	const models = new Set(token ? await listGitHubCopilotModels(token, normalizeDomain(companyUrl) ?? undefined) : await copilotAccountModels());
	if (models.size === 0) throw new Error("GitHub Copilot named no models");
	if (mine === signIn) {
		kept = { models, at: Date.now() };
		try {
			writeFileAtomic(file(), `${JSON.stringify({ models: [...models], at: kept.at })}\n`);
		} catch {
			// Asked again after the next start.
		}
	}
	return models;
}

/** Asks behind what the person is doing: the pickers have the answer at their next look. */
export function askCopilotAccountModelsBehind(onFailed: (error: unknown) => void): void {
	if (Date.now() - triedAt < TRY_AGAIN_AFTER_MS) return;
	triedAt = Date.now();
	void askCopilotAccountModels().catch(onFailed);
}

/** Whether the account has it, as far as is known: before GitHub has said, nothing is left out. */
export function copilotAccountHas(modelId: string): boolean {
	return readKept()?.models.has(modelId) ?? true;
}

/** Whether GitHub has said what the account has. */
export function copilotAccountRead(): boolean {
	return readKept() !== null;
}

/** For the pickers: the list is missing or a day old. A sign-in through the program only; another one is asked as its window opens. */
export function copilotModelsWanted(): boolean {
	return !isSharedServer() && Date.now() - (readKept()?.at ?? 0) > ASK_AGAIN_AFTER_MS && AuthStorage.create().get(COPILOT_PROVIDER)?.type === "copilot_program";
}

/** A new sign-in, or none: what the last account had is no longer true. */
export function forgetCopilotAccountModels(): void {
	signIn++;
	kept = null;
	triedAt = Number.NEGATIVE_INFINITY;
	fs.rmSync(file(), { force: true });
}
