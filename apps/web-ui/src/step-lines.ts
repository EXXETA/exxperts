/**
 * What the person reads on a failed step's card. A tool's refusal is written
 * for the model, which keeps it; the card shows one plain line per known cause,
 * and tells a refusal (the app's rules, the room's settings or the person kept
 * the step from running) from a failure (the step ran and did not work).
 */
import { MAKE_IMAGE_TOOL_NAME, type NotMade } from "../../web-server/src/pictures/picture-words";
import { MADE_HERE_INSTEAD, NOTHING_WRITTEN_YET, STILL_MADE_UP } from "../../web-server/src/files-asked";
import { NOTHING_SEARCHED_BEFORE_USE, NOTHING_SEARCHED_YET, NOTHING_SET_UP, searchGaveWay } from "../../web-server/src/web-names";
import { contentPolicyPlainLine } from "../../../pi-package/extensions/content-policy/words";
import { ASK_TO_OPEN_TOOL_NAME } from "../../web-server/src/persistent-room-tool-policy";
import { STOPPED_BEFORE_ANSWER_SENTENCE, STOPPED_BEFORE_FINISHED_SENTENCE } from "../../web-server/src/turn-ended-by";
import { BOX_FAULT_SENTENCE, NOBODY_TO_OPEN_PAGE, PAGE_DECLINED, RUN_OUTSIDE_BOX_TOOL_NAME } from "../../web-server/src/room-box/card-text";
import { connectorApprovalTitle, connectorBlockedLine } from "../../web-server/src/room-approval-titles";
import { connectorAwayNote, declinedQuestionNoteText } from "../../web-server/src/thread-items-by-id";
import { connectorCallEnd, connectorCallEndLine } from "../../web-server/src/connector-call-ends";
import { connectorCallFailure, connectorFailureLine, PERSON_WROTE_ERROR, unknownToolLine } from "../../web-server/src/connector-call-failures";
import { HELD_FOR_THE_PERSON } from "../../web-server/src/scheduled-run-question-declined";
import { onlyEditorsCan } from "./room-read-only";
import { plural, said, t } from "./words";

/** The step a refusal came from: its tool, what it was asked, and the details the tool sent back. */
type Step = { name?: string; args?: any; details?: any };

// The connector gate's answers when a call did not run (mcp/room-scope.ts): the person's No, and a card nobody
// could answer, which ends with what the model must do; a change there must change its match here.
const CONNECTOR_DECLINED = /^(You declined this, so nothing changed in .+?\.)(?: |$)/;
const NO_FROM_PERSON = "You declined this, so nothing changed in "; // not shown
const CONNECTOR_UNANSWERED = / Nothing was sent to (.+?)\. Leave this undone and say so\.$/;

/** `settingsReadOnly`: the person reading can only chat in this room, so can't change its settings (room-read-only.ts). */
type Line = string | ((match: RegExpExecArray, step: Step, settingsReadOnly: boolean) => string | null);

/** Whether a step ran a command, in the room's box or outside it: both read and fold the same way. */
export function isCommandStep(name: string | undefined): boolean {
	return name === "bash" || name === RUN_OUTSIDE_BOX_TOOL_NAME;
}

/** The last part of a path, a file or a folder name, on either separator: the one reading for the step cards. */
export function lastName(path: string): string {
	return path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? "";
}

/** A tool's internal name in readable words, "open_browser" as "Open browser": the card never shows the raw name. */
export function readableToolName(name: string): string {
	const words = name.replace(/_/g, " ").trim() || "Tool";
	return `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
}

// The stop's answer to a turn's questions: STOP_QUESTIONS_SENTENCE in server-stop.ts.
const STOPPED_BEFORE_ASKING = /^exxperts is stopping, so questions cannot be answered now\./;

// The answer the person's Stop gives a turn's open question.
const STOPPED_BEFORE_ANSWER = new RegExp(`^${STOPPED_BEFORE_ANSWER_SENTENCE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`);

// Something off in this room, and the way to turn it on: its pane in Room settings, or, for someone who can only chat, who can.
const offInRoom = (off: string, turnOn: string, pane: string): Line => (_match, _step, settingsReadOnly) => `${said(off)} ${settingsReadOnly ? onlyEditorsCan(said(turnOn)) : t("You can {turnOn} in Room settings, {pane}.", { turnOn: said(turnOn), pane: said(pane) })}`;

const CONNECTOR_OFF = offInRoom("This connector is not on for this room.", "turn it on", "Connectors");

/** The skills folder's line while the room's commands are off. */
export const SKILLS_FOLDER_COMMANDS_OFF_LINE = "Opens to this room only while its commands are on (in Room settings).";

// Each pattern is a sentence the tools write (persistent-room-workspace-tools.ts,
// the runtime's file tools, mcp/room-scope.ts, persistent-room-skill-tool.ts,
// persistent-room-shelf-tools.ts, persistent-room-bash-approval.ts, fetch_url,
// web-search, the message room-socket.ts gives a turn's questions when the person leaves, and
// the one server-stop.ts gives them when exxperts stops, and the one turn-ended-by.ts gives
// them when the person presses Stop);
// a change there must change its match here. The specialist hand-off's sentences
// stay matched for old conversations, though no tool writes them now. The line never repeats the
// label's words: the label already says the step did not happen.
const REFUSED_LINES: Array<[RegExp, Line]> = [
	[/looks like a secret file or the app's own data, so rooms don't open it/, "Blocked: a secret file or the app's own data"],
	// The running answer's own temp lies in the app's data: its card says what a closed path's says.
	[/is in this answer's temporary folder, which only commands can open\./, "Blocked: a secret file or the app's own data"],
	[/^Path is blocked by workspace policy\./, "Blocked: a secret file or the app's own data"],
	[/can be read but not changed by rooms/, "Read only: rooms can read this file but not change it"],
	[/which opens to this room only while its terminal \(Bash\) is on/, SKILLS_FOLDER_COMMANDS_OFF_LINE],
	[/which a background run can't open\./, "A run in the background can't open the skills folder."],
	[/is in the app's skills folder\. A room can't change a skill's folder/, "A room can't change a skill's files, and reads only the skills that are on in it."],
	[/rooms can read it only while Bash is on, and never change it\./, "Read only: rooms never change this file."],
	[/^Path is outside the selected workspace\./, "That is outside this room's folder."],
	[/^Connector ".*" is not enabled for this room\./, CONNECTOR_OFF],
	[/^That answer involves a connector that is not enabled for this room\./, CONNECTOR_OFF],
	[/^No MCP connectors are enabled for this room\./, offInRoom("No connector is on for this room.", "turn one on", "Connectors")],
	[/^Tool "[^"]*" (?:belongs to a connector that is not enabled for|is not available in) this room\./, CONNECTOR_OFF],
	[/^Skill "[^"]*" is not enabled for this room\./, offInRoom("This skill is not on for this room.", "turn it on", "Skills")],
	[/^Nobody is here to allow this address/, "You weren't there to allow this page, so it stayed closed."],
	[/^The user declined this command\./, "You declined this command."],
	[STOPPED_BEFORE_ASKING, "exxperts was stopping, so it could not ask you."],
	[STOPPED_BEFORE_ANSWER, "You pressed Stop before answering."],
	[/^File already exists in selected workspace\./, "That file is already there; the room did not overwrite it."],
	// Switched off in Settings (in AI setup, in older conversations), or off on a shared server: the tool's own sentence already says who turns it back on, and where.
	[/^(Web search is switched off in (?:Settings|AI setup under Web search)\. Turn it back on there to use it\.|Web search is off on this server\. Your admin can turn it on under Web search\.)/, (match) => match[1]],
	// A room runs one specialist at a time (room-socket.ts), so the count is usually 1.
	[/^The specialist limit \((\d+) at a time\) is reached\./, (match) => plural(Number(match[1]), "{n} specialist is already working. Try again when it finishes.|{n} specialists are already working. Try again when one finishes.")],
];

// The runtime's check of what the assistant sent against the tool's description, before the tool starts (runtime/packages/ai/src/utils/validation.ts).
const RUNTIME_INPUT_REFUSAL = /^Validation failed for tool "/;

/** Whether the runtime refused what the assistant sent before the tool started: its text is the model's, and the step's line says it. */
export function inputRefusedByRuntime(result: unknown): boolean {
	return typeof result === "string" && RUNTIME_INPUT_REFUSAL.test(result);
}

// fetch_url's movedAwayLine.
const SENT_ON = /^The page at \S+ sent the reader to another address, (\S+), which was not opened\./;
const hostOf = (address: string): string => { try { return new URL(address).host; } catch { return address; } };

/** A search answered with the address the person had written (room-web-reader.ts): nothing failed, and the room opens the page next. */
export const searchSkipped = (step: { name: string; status?: string; result?: unknown }): boolean => step.name === "web_search" && typeof step.result === "string" && searchGaveWay(step.result);
/** A search the app held back over a private word, as nobody was there to allow it (search-asks.ts). */
export const searchHeldBack = (step: { name: string; result?: unknown }): boolean => step.name === "web_search" && typeof step.result === "string" && /^Not searched: it would tell .* nobody is here to allow that\./.test(step.result);
/** One that gave way to the links of a page the room had read. */
export const searchGaveWayToLinks = (step: { name: string; status?: string; result?: unknown }): boolean => searchSkipped(step) && [NOTHING_SEARCHED_YET, NOTHING_SEARCHED_BEFORE_USE].some((begins) => String(step.result).startsWith(begins));

/** A task sent back to open the person's page first (room-web-reader.ts): nothing failed, and the room opens it next. */
export const taskGaveWay = (step: { name: string; result?: unknown }): boolean => step.name === "suggest_task" && typeof step.result === "string" && step.result.startsWith(NOTHING_SET_UP);

/** The app's own words to the AI for a change it sent back (scheduled-task-change-tool.ts): which one is meant, not to stop what is to move, none is on, or it is so already. */
const SENT_BACK = /^(?:Which task\?|stop switches the reminder off, and |This room has no scheduled task |Done already: |The task says that already\.)/;
/** A change of a scheduled task the app sent back to the AI: nothing changed, and the answer says or asks what matters. One that failed for any other reason keeps its line. */
export const taskChangeGaveWay = (step: { name: string; status?: string; result?: unknown }): boolean => step.status === "error" && (step.name === "change_task" || step.name === "suggest_task") && typeof step.result === "string" && SENT_BACK.test(step.result);

/** A write sent back to read the person's file first (room-web-reader.ts): nothing failed, and the room reads it next. */
export const writeGaveWay = (step: { name: string; result?: unknown }): boolean => step.name === "write" && typeof step.result === "string" && (step.result.startsWith(NOTHING_WRITTEN_YET) || step.result.startsWith(STILL_MADE_UP));

/** A long job that wasn't started, because the room can do it here at once (web-server room-jobs/job-tools.ts). */
export const jobGaveWay = (step: { name: string; result?: unknown }): boolean => step.name === "start_job" && typeof step.result === "string" && step.result.startsWith(MADE_HERE_INSTEAD);

/** Whether the page answered with an address on another site instead of itself: it was there, so nothing failed. */
export const pageSentOn = (step: Step & { result?: unknown }): boolean => step.name === "fetch_url" && typeof step.result === "string" && SENT_ON.test(step.result);

/** What a site's number says to a reader. */
export function siteAnswered(answer: string): string {
	if (!/^(?:The site answered )?[345]\d\d\b/.test(answer)) return answer.charAt(0).toUpperCase() + answer.slice(1);
	const code = Number(/\b[345]\d\d\b/.exec(answer)?.[0]);
	if (code === 401 || code === 403) return "The site doesn't let the room read this page.";
	if (code === 404 || code === 410) return "The site has no page at this address.";
	if (code === 429) return "The site was asked too often and wants a pause.";
	if (code >= 500) return "The site had a problem of its own.";
	return "The site didn't give the page.";
}

const FAILED_LINES: Array<[RegExp, Line]> = [
	// Folder mode names what is missing as Full access does, from the step's own path.
	[/^File not found in selected workspace\./, (_match, step) => { const name = lastName(String(step.args?.path ?? "")); return name ? t("There is no file called {name}.", { name }) : null; }],
	[/^Path not found in selected workspace\./, (_match, step) => { const name = lastName(String(step.args?.path ?? "")); return name ? t("There is no file or folder called {name}.", { name }) : null; }],
	[/^Grep pattern is not a valid JavaScript regular expression\./, "The search was written wrongly, so nothing was searched."],
	[/^Path not found: (.+)$/, (match) => t("There is no file or folder called {name}.", { name: lastName(match[1]) })],
	[/^ENOENT: no such file or directory, \w+ '([^']*)'/, (match) => t("There is no file called {name}.", { name: lastName(match[1]) })],
	[/^Could not find the exact text in (.+?)\. The old text must match exactly/, (match) => t("The text to change was not found in {file}; nothing was changed.", { file: match[1] })],
	[/^"([^"]*)" is a native Pi tool\./, (match) => t("{tool} is one of the room's own tools, not a connector's.", { tool: match[1] })],
	[RUNTIME_INPUT_REFUSAL, "The assistant sent something this tool couldn't use, so nothing ran."],
	[/^This room has no files\W+(?:so )?there is nothing to search\./, "This room has no files to search."],
	// fetch_url: the model also gets what the site sent back; the card keeps what the site answered.
	[SENT_ON, (match) => t("It sends on to {site}.", { site: hostOf(match[1]) })],
	[/^Couldn't read page: the site checks for robots/, "The site checks for robots, which only you can pass."],
	[/^Couldn't read page: the site answered ([^\n]*\.)(?:\n|$)/, (match) => siteAnswered(/^\d/.test(match[1]!) ? match[1]! : `The site answered ${match[1]}`)], // not shown
	[/^Cannot read "[^"]*" \S+ content type "application\/pdf" is not textual/, "It is a PDF file."],
	[/^Cannot read "[^"]*" \S+ content type "[^"]*" is not textual/, "It is a file, not a page of text."],
	[/^Fetch failed: Request to \S+ failed: fetch failed/, "Nothing answered at that address."],
	[/^"([^"]*)" is not a specialist template\./, (match) => t("No specialist called \"{name}\" in this room.", { name: match[1] })],
];

/**
 * A connector call that did not run because the person blocked the tool, said no or nobody was there to: the
 * line its row says, the blocked line by the gate's code, the gate's own first sentence for a No, the away
 * note's for a card nobody answered. Null for any other step, a card Stop answered among them.
 */
export function connectorNotRunLine(step: Step & { result?: unknown }): string | null {
	const line = notRunAsKept(step);
	return line && said(line);
}

function notRunAsKept(step: Step & { result?: unknown }): string | null {
	const result = step.result;
	if ((step.name !== "mcp" && typeof step.details?.connectorId !== "string") || typeof result !== "string") return null;
	// A tool the person blocked on its connector's page, by what its card would have asked to use.
	if (step.details?.error === "connector_tool_blocked" && typeof step.details.use === "string" && step.details.use) return connectorBlockedLine(step.details.use);
	const declined = CONNECTOR_DECLINED.exec(result);
	// A message sent instead is a no, but not one they gave: they only asked something.
	if (declined) {
		const connector = declined[1].slice(NO_FROM_PERSON.length, -1);
		return result.includes("They sent a message instead") ? t("You wrote something first, so nothing changed in {connector}.", { connector }) : t("You declined this, so nothing changed in {connector}.", { connector });
	}
	if (waitedForMessage(step)) return "You wrote something while the room worked, so it read that first. Nothing was sent or changed.";
	if (keptForYes(step)) return "Nobody was there, so it was kept for your yes. Nothing was sent then.";
	const connector = CONNECTOR_UNANSWERED.exec(result)?.[1];
	if (!connector || stoppedBeforeAsking(result) || stoppedBeforeAnswer(result)) return null;
	// What the card asked to use, as the gate keeps it with the refusal.
	if (typeof step.details?.use === "string" && step.details.use) return connectorAwayNote(step.details.use);
	// A step saved before the gate kept it: the tool's words rebuilt, without the connector's prefix the room calls it by.
	const tool = String(step.args?.tool ?? "");
	const server = String(step.details?.server ?? "");
	const prefix = `${server.replace(/-/g, "_")}_`;
	return declinedQuestionNoteText(connectorApprovalTitle(readableToolName(server && tool.startsWith(prefix) ? tool.slice(prefix.length) : tool), connector));
}

/** Whether a scheduled task kept this for the person's yes, which then stands under the chat: nobody has to say what was meant again. */
export const keptForYes = (step: { result?: unknown }): boolean => typeof step.result === "string" && step.result.startsWith(HELD_FOR_THE_PERSON);

/** Whether a change in an everyday app was kept back because the person had written and the room hadn't read it yet. */
export const waitedForMessage = (step: Step): boolean => step.details?.error === PERSON_WROTE_ERROR;

/** Whether a connector call that did not run was the person's own No, rather than a card nobody answered. */
export function connectorDeclinedByPerson(step: { result?: unknown }): boolean {
	return typeof step.result === "string" && CONNECTOR_DECLINED.test(step.result);
}

/**
 * A connector call the answer's stop or a time limit ended: its line, by the
 * connector's name the room kept with it (mcp/room-scope.ts). The step's result
 * is what the model was told, so the card shows this line in its place. Null
 * for any other step.
 */
export function connectorCallEndedLine(step: Step): string | null {
	const end = connectorCallEnd(step.details);
	const connector = step.details?.connector;
	return end && typeof connector === "string" && connector ? said(connectorCallEndLine(end, connector)) : null;
}

/** A connector call the person kept from running (their No to it using the room's model): not run, never failed. */
export function connectorCallRefused(step: Step): boolean {
	return connectorCallFailure(step.details) === "model-declined";
}

/**
 * A connector call that failed for a reason the room kept with it
 * (connector-call-failures.ts): its line by the connector's name, and the
 * connector whose own page its Open in Settings opens, only at the computer
 * itself. A No to the connector's use of the room's model reads as a refusal.
 * Null for any other step, and for a failure with no line of its own.
 */
export function connectorFailedLine(step: Step, sharedServer = false, remote = false): { line: string; refused: boolean; opensConnector?: string } | null {
	const failure = connectorCallFailure(step.details);
	const connector = step.details?.connector;
	// A tool no connector of the room has: the name the assistant asked for, in place of the search hint meant for it.
	const asked = step.details?.requestedTool;
	if (failure === "no-such-tool" && !connector && typeof asked === "string" && asked) return { line: said(unknownToolLine(asked)), refused: false };
	if (!failure || typeof connector !== "string" || !connector) return null;
	const failed = connectorFailureLine(failure, connector, sharedServer ? "shared" : remote ? "remote" : "computer");
	if (!failed) return null;
	const id = step.details?.connectorId;
	return { line: said(failed.line), refused: connectorCallRefused(step) || failure === "only-reads" || failure === "only-reads-link", ...(failed.opensSettings && typeof id === "string" && id ? { opensConnector: id } : {}) };
}

/** Why no picture was made, where the reason says it all and nothing went wrong. */
const PICTURE_NOT_TRIED: ReadonlySet<unknown> = new Set<NotMade>(["refused", "none", "limit", "many"]);

/** What a failed step's card says: its plain line, whether the step was refused rather than failed, and a connector whose page its line opens. Null when the result has no known cause. `sharedServer`: the page is on a server many people share; `remote`: a device reaching the computer remotely; `settingsReadOnly`: the person reading can only chat in this room. */
export function stepOutcome(result: string, step: Step = {}, sharedServer = false, remote = false, settingsReadOnly = false): { line: string; refused: boolean; opensConnector?: string } | null {
	const outcome = outcomeAsKept(result, step, sharedServer, remote, settingsReadOnly);
	return outcome && { ...outcome, line: said(outcome.line) };
}

function outcomeAsKept(result: string, step: Step, sharedServer: boolean, remote: boolean, settingsReadOnly: boolean): ReturnType<typeof stepOutcome> {
	const policy = contentPolicyPlainLine(result);
	if (policy) return { line: policy, refused: true };
	if (step.name === MAKE_IMAGE_TOOL_NAME && typeof step.details?.line === "string") return { line: step.details.line, refused: PICTURE_NOT_TRIED.has(step.details.notMade) };
	const connectorNotRun = connectorNotRunLine({ ...step, result });
	if (connectorNotRun) return { line: connectorNotRun, refused: true };
	if (boxFault({ ...step, result })) return { line: BOX_FAULT_SENTENCE, refused: false };
	if (nobodyToApprove(result)) {
		const line = step.name === "delegate_task" ? "Nobody was there to approve it, so nothing was handed off." : isCommandStep(step.name) ? "Nobody was there to approve it, so the command did not run." : "Nobody was there to approve it.";
		return { line, refused: true };
	}
	const callEnded = connectorCallEndedLine(step);
	if (callEnded) return { line: callEnded, refused: false };
	const connectorFailed = connectorFailedLine(step, sharedServer, remote);
	if (connectorFailed) return connectorFailed;
	// The connector adapter's sign-in refusals vary in wording; its error code does not.
	// On a shared server connector sign-ins are off, so the person is sent to the admin.
	if (step.details?.error === "auth_required") return { line: sharedServer ? "This connector needs a sign-in: tell your admin." : "This connector needs you to sign in: Settings, Connectors.", refused: false };
	for (const [lines, refused] of [[REFUSED_LINES, true], [FAILED_LINES, false]] as const) {
		for (const [pattern, line] of lines) {
			const match = pattern.exec(result);
			if (!match) continue;
			const words = typeof line === "string" ? line : line(match, step, settingsReadOnly);
			return words ? { line: words, refused } : null;
		}
	}
	return null;
}

/** The plain line for a failed step's result, or null when the result has no known cause. */
export function stepPlainLine(result: string, step: Step = {}, sharedServer = false): string | null {
	return stepOutcome(result, step, sharedServer)?.line ?? null;
}

/** How exxperts begins what it says of a browser step it held back before anyone was asked (browser-tool.ts). */
export const HELD_EARLY = /^Not (?:pressed|typed|sent) yet: /;

/** Why the web reader didn't open a page, or the browser didn't do its step: the person said no on its card, or nobody was there to answer it, or what it wanted to fill in is the person's own, or exxperts held it back so the room puts something right first. Null for any other step. */
export function pageNotOpened(step: Step & { status?: string; result?: unknown }): "declined" | "nobody" | "yours" | "early" | null {
	// Asked for several pages at once: the step itself went through, and says what the answer was.
	if (step.name === ASK_TO_OPEN_TOOL_NAME) return step.details?.notOpened === "declined" || step.details?.notOpened === "nobody" ? step.details.notOpened : null;
	if (step.name === MAKE_IMAGE_TOOL_NAME) return step.details?.notMade === "declined" || step.details?.notMade === "nobody" ? step.details.notMade : null;
	if ((step.name !== "fetch_url" && step.name !== "browser") || typeof step.result !== "string") return null;
	// A step of the browser whose page was stopped from sending ends as done, with that note.
	if (step.name === "browser" && typeof step.details?.early === "string") return "early";
	if (step.name === "browser" && Array.isArray(step.details?.sent) && step.details.sent.some((each: { decision?: unknown }) => each?.decision === "yours")) return "yours";
	if (step.name === "browser" && step.details?.refused === true) return Array.isArray(step.details.sent) && step.details.sent.some((each: { decision?: unknown }) => each?.decision === "nobody") ? "nobody" : "declined";
	if (step.status !== "error") return null;
	if (step.name === "browser" && HELD_EARLY.test(step.result)) return "early";
	if (step.name === "browser" && /^The person (?:said no|declined)\b/.test(step.result)) return "declined";
	if (step.name === "browser" && /^Nobody (?:is|was) here to allow/.test(step.result)) return "nobody";
	if (step.name === "browser" && / is for (?:payment card details|a password or code), which you never type/.test(step.result)) return "yours";
	if (step.result.startsWith(PAGE_DECLINED)) return "declined";
	if (step.result.startsWith(NOBODY_TO_OPEN_PAGE)) return "nobody";
	return null;
}

/** A command the person declined on its card, by the reason the approval guard writes. */
export function commandDeclined(result: string | undefined): boolean {
	return typeof result === "string" && result.startsWith("The user declined this command.");
}

/** A command that never ran because the room's box didn't start. The whole result, on a failed command: a file or a command's output can quote the sentence. */
export function boxFault(step: Step & { status?: string; result?: unknown }): boolean {
	return isCommandStep(step.name) && step.status === "error" && step.result === BOX_FAULT_SENTENCE;
}

/** A step that asked for approval while nobody was there to give it: the room's away answer, or a hand-off or a command asked with no page to ask on. */
export function nobodyToApprove(result: string | undefined): boolean {
	return typeof result === "string" && (result.startsWith("The user left the room while this response was being written") || result.startsWith("Delegation requires the interactive room UI; there is no user here to approve it.") || result.startsWith("Running commands requires the interactive room UI; there is no user here to approve them."));
}

/** A step whose question exxperts declined because it was stopping. */
export function stoppedBeforeAsking(result: string | undefined): boolean {
	return typeof result === "string" && STOPPED_BEFORE_ASKING.test(result);
}

/** A step whose question the person's Stop answered: it did not happen. */
export function stoppedBeforeAnswer(result: string | undefined): boolean {
	return typeof result === "string" && result.startsWith(STOPPED_BEFORE_ANSWER_SENTENCE);
}

/** A browser step the Stop ended while it was under way or waited for its page. */
export function stoppedBeforeFinished(result: string | undefined): boolean {
	return typeof result === "string" && result.startsWith(STOPPED_BEFORE_FINISHED_SENTENCE);
}

/** A command ended by Stop: the shell tool ends its result with this line. */
export function commandAborted(result: string | undefined): boolean {
	return typeof result === "string" && /(?:^|\n\n)Command aborted$/.test(result);
}
