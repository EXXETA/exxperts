/** One call to a connector outside any conversation, on a connection of its own: for a step the person said yes to later (room-jobs/held-step.ts). */
import { declareRoomAbilities } from "./connector-abilities.js";
import { knowConnectorSecrets, knowConnectorSignIns, withoutConnectorSecrets } from "./connector-secrets.js";
import { installConnectorStartCheck } from "./connector-start-check.js";
import { programAnswerLimitMs } from "./mcp-status.js";
import { ensureAgentDirEnv } from "./mcp-admin.js";
import { withinLimit } from "./time-limit.js";
import type { HeldConnectorCall } from "./web-ui-context.js";

const ADAPTER_SERVER_MANAGER = "pi-mcp-adapter/server-manager.ts" as string;
const ADAPTER_UTILS = "pi-mcp-adapter/utils.ts" as string;
const ADAPTER_AUTH = "pi-mcp-adapter/mcp-auth.ts" as string;
const CONNECT_MS = 20_000;
const ANSWER_MS = 120_000;
/** A mail with files takes its time on a slow line, and one given up halfway may have gone out. */
const FILES_MS = 6 * 60_000;

/** `reached` is told right before the connector gets the call: what fails after that may have gone through. Rejects when it can't be reached or doesn't answer. `meta`: a note of the app's own to a program that ships with it. */
export async function callConnectorOnce(call: Pick<HeldConnectorCall, "server" | "tool" | "args"> & { meta?: Record<string, unknown> }, { entry, settings }: { entry: Record<string, unknown>; settings: { elicitation?: boolean } | undefined }, reached: () => void): Promise<{ ok: boolean; text: string; /** It has no such tool, so nothing reached it. */ gone?: true; meta?: unknown }> {
	ensureAgentDirEnv();
	installConnectorStartCheck();
	const [{ McpServerManager }, { interpolateEnvVars }, { getAuthEntry }] = await Promise.all([import(ADAPTER_SERVER_MANAGER), import(ADAPTER_UTILS), import(ADAPTER_AUTH)]);
	knowConnectorSecrets({ [call.server]: entry }, interpolateEnvVars);
	knowConnectorSignIns(getAuthEntry);
	const manager = new McpServerManager();
	declareRoomAbilities(manager, settings);
	try {
		const connection = typeof entry.command === "string"
			? await manager.connect(call.server, entry, { timeout: programAnswerLimitMs(entry.command) })
			: await withinLimit(manager.connect(call.server, entry) as Promise<any>, CONNECT_MS, () => { throw new Error("the connector did not answer in time"); });
		if (connection.status !== "connected") throw new Error("the connector is not connected");
		if (!connection.tools?.some((tool: { name: string }) => tool.name === call.tool)) return { ok: false, text: "", gone: true };
		reached();
		const answer = await connection.client.callTool({ name: call.tool, arguments: call.args, ...(call.meta ? { _meta: call.meta } : {}) }, undefined, { timeout: Array.isArray(call.args.attached) ? FILES_MS : ANSWER_MS });
		const text = (Array.isArray(answer?.content) ? answer.content : []).flatMap((part: { type?: unknown; text?: unknown }) => (part?.type === "text" && typeof part.text === "string" ? [part.text] : [])).join("\n").trim();
		// A sign-in may have been renewed on the way.
		knowConnectorSignIns(getAuthEntry);
		return withoutConnectorSecrets({ ok: answer?.isError !== true, text, ...(answer?._meta ? { meta: answer._meta } : {}) });
	} finally {
		await manager.closeAll().catch(() => {});
	}
}
