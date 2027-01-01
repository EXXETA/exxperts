import path from "node:path";

import type { ToolDefinition } from "@exxeta/exxperts-runtime";

/** What a shell, Python, Node and PowerShell say of a file that isn't there. */
const NOT_FOUND = /No such file|FileNotFoundError|ENOENT|cannot find|can't open|does not exist/i;

/**
 * A command that looked for a file added in the chat by its bare name fails: the file lies in a folder of its own, not
 * where commands run. The answer says where, so the next try finds it and nobody is asked again for one that can't.
 */
export function namingChatFiles(tool: ToolDefinition<any, any>, chatFiles: () => string[]): ToolDefinition<any, any> {
	return {
		...tool,
		async execute(toolCallId, params, signal, onUpdate, ctx) {
			try {
				return await tool.execute(toolCallId, params, signal, onUpdate, ctx);
			} catch (error) {
				const said = error instanceof Error ? error.message : "";
				if (NOT_FOUND.test(said)) {
					// By the lines that say so: another file's name may stand anywhere in what the command printed.
					const lines = said.split("\n").filter((line) => NOT_FOUND.test(line)).join("\n");
					const meant = chatFiles().filter((file) => lines.includes(path.basename(file)) && !lines.includes(file)).slice(0, 5);
					if (meant.length > 0) (error as Error).message = `${said}\n\n${meant.map((file) => `${path.basename(file)} was added in the chat. Commands find it at ${file}`).join("\n")}`;
				}
				throw error;
			}
		},
	};
}
