/**
 * Connecting a GitHub Copilot plan through GitHub's own Copilot program. The
 * sign-in exxperts used before stays one press away: this one is new here, it
 * downloads a program first, and an account it doesn't work for must not be
 * left without its plan.
 */
import path from "node:path";
import { getAgentDir } from "@exxeta/exxperts-runtime";
import { copilotModels, type CopilotPlanUse, copilotPlanUse, fetchCopilotProgram, signInToCopilot, signOutOfCopilot } from "@exxeta/exxperts-ai/copilot-program";

export const COPILOT_PROVIDER = "github-copilot";
/** Where the program and its sign-in are kept. auth-storage.ts in the runtime names the same folder. */
const folder = () => path.join(getAgentDir(), "copilot");

/** What the person sees or does next while it connects. */
export type CopilotStep =
	| { step: "getting"; megabytes: number }
	| { step: "starting" }
	| { step: "code"; url: string; code: string }
	| { step: "may-keep-in-file" };

let leaving: Promise<void> = Promise.resolve();

/** `mayKeepInFile` answers the step of that name. */
export async function copilotSignIn(host: string | null, signal: AbortSignal, onStep: (step: CopilotStep) => void, mayKeepInFile: () => Promise<boolean>): Promise<{ login: string }> {
	// A sign-out still on its way would take the new sign-in's folder with it.
	await leaving;
	await fetchCopilotProgram(folder(), { signal, onBytes: (bytes) => onStep({ step: "getting", megabytes: Math.floor(bytes / 1_000_000) }) });
	onStep({ step: "starting" });
	return signInToCopilot(folder(), {
		...(host ? { host } : {}),
		signal,
		onCode: ({ url, code }) => onStep({ step: "code", url, code }),
		mayKeepInFile: () => {
			onStep({ step: "may-keep-in-file" });
			return mayKeepInFile();
		},
	});
}

/** Signs out in the program and takes it off this computer, in its own time. */
export function leaveCopilot(): void {
	leaving = leaving.then(() => signOutOfCopilot(folder())).catch(() => {});
}

export const copilotAccountModels = (): Promise<string[]> => copilotModels(folder());

export const copilotAccountPlanUse = (): Promise<CopilotPlanUse | undefined> => copilotPlanUse(folder());

/** Which of the two a stored sign-in is, for its row; undefined for anything else. */
export function copilotSignInKind(provider: string, stored: { type?: string } | undefined): "official" | "earlier" | undefined {
	if (provider !== COPILOT_PROVIDER) return undefined;
	return stored?.type === "copilot_program" ? "official" : stored?.type === "oauth" ? "earlier" : undefined;
}
