import fs from "node:fs";

import type { BashOperations, ToolDefinition } from "@exxeta/exxperts-runtime";
import { createBashToolDefinition } from "@exxeta/exxperts-runtime";
import { Type } from "typebox";

import { type CommandVersions, namingMadeFiles } from "../command-made-files.js";
import { NOTHING_RAN } from "../files-asked.js";
import { COMMAND_DECLINED, NOBODY_TO_APPROVE_COMMAND } from "../persistent-room-bash-approval.js";
import { PERSISTENT_ROOM_SHELL_MISSING_SENTENCE, persistentRoomBashFound } from "../persistent-room-shell-missing.js";
import { OUTSIDE_COMMAND_MAX_CHARS, RUN_OUTSIDE_BOX_TOOL_NAME } from "./card-text.js";
import type { NotNowCount } from "./folder-question.js";
import { cantStart, cantStartLine, type ComputerWay } from "./missing-program.js";
import { WINDOWS_OUTSIDE_COMMAND_INPUT, WINDOWS_OUTSIDE_DESCRIPTION, WINDOWS_OUTSIDE_POWERSHELL_COMMAND_INPUT, WINDOWS_OUTSIDE_POWERSHELL_DESCRIPTION } from "./windows/model-lines.js";

/** The slice of the room's question bridge this tool uses. */
export interface OutsideQuestions {
	/** Whether a question gets a card: while someone watches, and while the person is away, when it waits for them. */
	canAsk(): boolean;
	askOutside(card: { command: string; reason: string }): Promise<boolean>;
}

export interface OutsideToolOptions {
	questions: OutsideQuestions;
	/** Takes the tool out of, or puts it back in, what the model is offered. */
	setOffered: (offered: boolean) => void;
	/** Marks a call that started nothing, so its record never says a command ran. */
	notStarted: (toolCallId: string) => void;
	/** Whether a shell to run the command in can be found. */
	shellFound: () => boolean;
	/** The Not nows this card shares with the room's asks: enough of them end the offer until the person writes. */
	notNow: NotNowCount;
	/** Why the room's commands can't run now, or null while they're on: read before the card and again after its yes. */
	commandsOff: () => string | null;
	/** Whether the room ran a command inside its protection since the person last wrote. Until it did, nobody is asked for one outside. */
	triedInside?: () => boolean;
	/** Whether the room can ask for a small computer of its own, said in place of a question for a program this computer hasn't got. Left out on Windows, where commands are judged by other rules. */
	computerWay?: () => ComputerWay | null;
	/** Beside the Windows box, whose commands are PowerShell: the shell this tool's command runs in. With bash, and none found any more, it refuses before its card. */
	besideWindowsBox?: "bash" | "powershell";
	/** The room whose data keeps the earlier versions of what a command changes, and in which folders. */
	versions?: CommandVersions;
}

/** What the model reads of this tool: the Mac's texts, or Windows' by the shell the command runs in. */
const TEXTS = {
	mac: { description: "Only after bash has failed: ask the person to run one command outside this room's protection, with all their rights, when the room's commands can't do it: git push over SSH, git clone in their folder, opening an app. They see the full command and your reason on a card and must say yes each time. Never use it just to get at a place the room's protection keeps closed on purpose, such as the person's keys or a local address, unless the person asks. Your own tools, such as read_file or browser, are called directly and are no commands.", command: "The one bash command to run outside this room" },
	bash: { description: WINDOWS_OUTSIDE_DESCRIPTION, command: WINDOWS_OUTSIDE_COMMAND_INPUT },
	powershell: { description: WINDOWS_OUTSIDE_POWERSHELL_DESCRIPTION, command: WINDOWS_OUTSIDE_POWERSHELL_COMMAND_INPUT },
};

const outsideSchema = (command: string) => Type.Object({
	command: Type.String({ description: command }),
	reason: Type.String({ description: "Why this needs to run outside the room, for the person, in plain words" }),
	timeout: Type.Optional(Type.Number({ description: "Timeout in seconds" })),
});

/**
 * The one way out of the box: a tool of its own, so a boxed command can never
 * become an outside one by what it says. Its plain operations live only here.
 * Every call shows the card and runs the one `command` value the card showed.
 */
export function createOutsideTool(cwd: string, plain: BashOperations, options: OutsideToolOptions): { tool: ToolDefinition<any, any>; personSpoke: () => void } {
	const inner = namingMadeFiles(createBashToolDefinition(cwd, { operations: plain }), cwd, { off: options.commandsOff, notStarted: options.notStarted }, options.versions);
	const { notNow } = options;
	const texts = TEXTS[options.besideWindowsBox ?? "mac"];
	const refuse = (toolCallId: string, sentence: string): never => {
		options.notStarted(toolCallId);
		throw new Error(sentence);
	};
	// Commands with no such program on this computer: the same one can only fail again, so it asks for no second yes until the person writes.
	const noProgram = new Set<string>();
	const tool: ToolDefinition<any, any> = {
		...inner,
		name: RUN_OUTSIDE_BOX_TOOL_NAME,
		label: RUN_OUTSIDE_BOX_TOOL_NAME,
		description: texts.description,
		promptSnippet: "Ask the person to run one command outside the room's protection",
		// On its own in a batch: a boxed command beside it would run by rules made before it changed the room.
		executionMode: "sequential",
		parameters: outsideSchema(texts.command),
		async execute(toolCallId, params: { command: string; reason?: string; timeout?: number }, signal, onUpdate, ctx) {
			const command = String(params.command ?? "");
			const offBefore = options.commandsOff();
			if (offBefore) return refuse(toolCallId, offBefore);
			// On a Mac a shell is always there; on Windows a card would ask for a yes that can run nothing. Only no shell at all counts: a settings path that is wrong reaches the runtime's own words.
			if (options.besideWindowsBox === "bash" && !persistentRoomBashFound()) return refuse(toolCallId, PERSISTENT_ROOM_SHELL_MISSING_SENTENCE);
			if (notNow.reached()) return refuse(toolCallId, `${COMMAND_DECLINED} They have declined several times, so do not ask again until they write.`);
			// Only the computer answers it; on another device, or with the person away, it waits for them there.
			if (!options.questions.canAsk()) return refuse(toolCallId, NOBODY_TO_APPROVE_COMMAND);
			if (noProgram.has(command.trim())) return refuse(toolCallId, "This command failed a moment ago because its program isn't on this computer, so it was not run again. Do it with your own tools, or say what is missing.");
			// A web page is no work for a command: a small AI took curl, was sent to bash, and gave up on both.
			const page = /^\s*curl(?:\s+-[sSLkf]+|\s+--(?:silent|location))*\s+["']?(https?:\/\/[^\s"'|;&><$`\\]+)["']?\s*$/i.exec(command)?.[1];
			if (page && options.triedInside && !options.triedInside()) return refuse(toolCallId, `${NOTHING_RAN}: open a web page with your own tools, not with a command. Call browser with ${JSON.stringify({ action: "open", url: page })}, or read it with fetch_url if you have no browser.`);
			if (options.triedInside && !options.triedInside()) return refuse(toolCallId, `${NOTHING_RAN}: try it with bash first.${command.length <= 2_000 ? ` Call bash with ${JSON.stringify({ command })} now.` : ""} Only when bash can't do it, ask here again.`);
			// Its yes could run nothing: an AI asked to use “your computer's Pandoc” on one that has none.
			const missing = options.besideWindowsBox ? null : cantStart(command);
			if (missing !== null) return refuse(toolCallId, cantStartLine(missing, options.computerWay?.() ?? null));
			if (command.length > OUTSIDE_COMMAND_MAX_CHARS) return refuse(toolCallId, `This command is longer than ${OUTSIDE_COMMAND_MAX_CHARS} characters, too long to show on the card, so nothing ran.`);
			const approved = await options.questions.askOutside({ command, reason: String(params.reason ?? "") }).catch((error: Error) => refuse(toolCallId, error.message));
			if (!approved) {
				notNow.notNow();
				if (notNow.reached()) options.setOffered(false);
				return refuse(toolCallId, `${COMMAND_DECLINED} Do not run it or retry variants of it unless the user asks.`);
			}
			notNow.yes();
			// Turn off may have been pressed while the card waited.
			const offAfter = options.commandsOff();
			if (offAfter) return refuse(toolCallId, offAfter);
			// The runtime's own words say why; the record must not say a command ran.
			if (!fs.existsSync(cwd) || !options.shellFound()) options.notStarted(toolCallId);
			try {
				const done = await inner.execute(toolCallId, { command, timeout: params.timeout }, signal, onUpdate, ctx);
				// It may have been what puts the missing program there.
				noProgram.clear();
				return done;
			} catch (error) {
				// The shell's own code for a program it can't find.
				if (/exited with code 127\b/.test((error as Error)?.message ?? "")) noProgram.add(command.trim());
				throw error;
			}
		},
	};
	return {
		tool,
		personSpoke() {
			notNow.personSpoke();
			noProgram.clear();
			options.setOffered(true);
		},
	};
}
