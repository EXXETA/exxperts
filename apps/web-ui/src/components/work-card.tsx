import { PAGE_ASK_MINE } from "../../../web-server/src/room-browser/send-words";
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import type { ChatItem } from "../types";
import { narrowMedia } from "../desktop/narrow-window";
import type { ApprovalPreviewData } from "../approval-preview";
import { useAskStands } from "../ask-stands";
import { approvalPreviewFromItem } from "../approval-preview";
import { isThoughtOpen, subjectNow, thoughtHasWords, useSubjectNow } from "../thinking-text-store";
import { HELD_EARLY, jobGaveWay, pageSentOn, searchGaveWayToLinks, searchSkipped, taskGaveWay, taskChangeGaveWay, writeGaveWay, boxFault, connectorCallEndedLine, connectorCallRefused, connectorFailedLine, connectorNotRunLine, inputRefusedByRuntime, isCommandStep, lastName, pageNotOpened, stepOutcome, stoppedBeforeAsking } from "../step-lines";
import { memoryRecallDisplayText } from "../memory-recall-display";
import { useRemoteClientContext } from "../remote-client-context";
import { useRoomReadOnly } from "../room-read-only";
import { isMacPlatform } from "../platform";
import { jobStepVerbs } from "../job-step-words";
import { CloseIcon } from "./icons";
import { asksAboutNotes, NotesToGo } from "./notes-ask";
import { messageDeclinesQuestion, useComposerEmpty, useDraftStartedAt, useEnterReachesQuestion } from "../question-keys";
import { allowedSentences, askedCommand, askedNo, askedThing, askOpen, commandAction, commandDoing, commandSays, commandSentence, foldedWords, isWorkItem, itemKind, mayHaveGoneOut, notSent, onlyLedToTheAnswer, personsTime, reminderOff, saysNothingMore, type RoomAskGiven, roomAskResult, sameAsked, sizeText, type StepKind, stepResultWords, stepState, type StepState, tookText, toolOf, waitedWords, waitsForBrowser, type WorkPiece, workPieces } from "../work-look";
import { findSays, folderSays, foundIn, placesIn, placesSays, plainTool, searchSays, webQuery } from "../plain-step";
import { fileReadDisplayText } from "../file-read-display";
import { failureShown, guidePagesShown, pageShown, webSearchShown } from "../step-words";
import { openReport } from "../open-report";
import { useRoomJobs } from "../room-jobs";
import { csvRows, Table as CsvTable } from "./file-previews/text-view";
import { usePlacedJobs } from "./job-in-chat";
import { hasReport, isNews, lineOf as jobSays } from "./room-jobs";
import { approvalMetadata, composerTextarea, declinedAnswer, atScreen } from "./Approval";
import { CANCELLED, confirmApprovalLabels, EMPTY_ANSWER, splitFencedBrief, SUBMITTED } from "../card-answers";
import { CONNECTOR_CHOICE_WORDS, connectorApprovalSubject, handOffApprovalSubject, SPECIALISTS_OFF_SENTENCE } from "../../../web-server/src/room-approval-titles";
import { ASK_FOR_COMMANDS_TOOL_NAME, ASK_FOR_COMPUTER_TOOL_NAME, ASK_FOR_FOLDER_TOOL_NAME, ASKED_FOR_COMMANDS, ASKED_FOR_COMPUTER, ASKED_FOR_FOLDER, CANT_ANSWER_ON_DEVICE, CLOSED_WHILE_WAITING, commandAsShown, computerWaitLine, GETTING_COMPUTER, onlyAskerAnswers, OWNER_AND_EDITORS_ANSWER, PYTHON_WAIT_LINE, RUN_OUTSIDE_BOX_TOOL_NAME, SITE_ALLOW_ONCE, SITE_ALLOW_ROOM, WAITING_AT_COMPUTER, WAITING_FOR_OK, WAITING_FOR_OTHERS, waitingForAsker } from "../../../web-server/src/room-box/card-text";
import { RoomAskAfterLine, RoomAsksContext } from "./box-ask-rows";
import { CONNECTOR_CAME_BACK_LABEL, CONNECTOR_SENT_LABEL, OPEN_IN_SETTINGS } from "../../../web-server/src/connector-call-failures";
import { connectorFormGaveUpLine, FORM_SEND, FORM_SENT } from "../../../web-server/src/connector-form-ask";
import { answeredAtComputer, AskedTime, inAskPanel, useAskedLine, WaitingAskCard } from "./ask-panel";
import { EverydayStepBody } from "../everyday-apps/step-body";
import { everydayStepOf, everydayStepWords } from "../everyday-apps/step-words";
import { connectorToolWords, isMarkdownResult, ResultBody, runningForText } from "./Message";
import { SPECIALIST_TEMPLATE_LABELS } from "../../../web-server/src/specialist-template-labels";
import { fileStepOf } from "../answer-changes";
import { domainOf, GENERIC_TOOL_VIEWS } from "../tool-views";
import { browserStepVerbs, browserWhy, pageTitle, wroteInstead } from "../browser-words";
import { browserNowWords } from "../../../web-server/src/step-now-words";
import { THINKING, WRITING_ANSWER } from "../turn-running-words";
import { fileWorkedOn, installs, searchNow } from "../wish-words";
import { BrowserTurnButton, browserStepBody } from "./browser-step-body";
import { Label, ThinkingCardRow, ThinkingRow, useNow, useOffscreen, WorkIcon, WorkLead, type WorkIconName } from "./ThinkingRow";
import { escapeLayerOpen } from "./use-escape-key";
import { withWorkbookNotesShort } from "../../../web-server/src/workbook-note";
import { MAKE_IMAGE_TOOL_NAME } from "../../../web-server/src/pictures/picture-words";
import { ROOM_OFFER_TOOL } from "../../../web-server/src/room-jobs/room-offer";
import { MadePictures, PictureStepBody } from "./made-pictures";
import { EXXPERTS_GUIDE_TOOL_NAME, PERSISTENT_ROOM_FORGET_TOOL_NAME, PERSISTENT_ROOM_LEARN_NOW_TOOL_NAME } from "../../../web-server/src/persistent-room-tool-policy";
import { FORGET_STEP, forgetStepDone, forgetStepLine, LEARN_NOW_STEP } from "../memory-surface-copy";
import { questionTitle } from "../question-title";
import { plural, said, small, t } from "../words";
import { withParts } from "../words-with-parts";

type ToolItem = Extract<ChatItem, { kind: "tool" }>;
type ApprovalItem = Extract<ChatItem, { kind: "approval" }>;

const KIND_ICONS: Record<StepKind, WorkIconName> = {
	read: "file", write: "pen", edit: "pen", command: "term", search: "search", web: "globe", page: "globe",
	list: "folder", handoff: "handoff", connector: "plug", browser: "globe", memory: "brain", skill: "book", "folder-ask": "folder", "commands-ask": "term", "computer-ask": "computer", picture: "picture", "pages-ask": "globe", other: "tool",
};

/** What a step did in the browser, so that five of them don't read as one. */
const BROWSER_ICONS: Partial<Record<string, WorkIconName>> = { click: "press", press_key: "press", choose: "press", type: "pen", upload: "file", look: "eye", see: "eye", scroll: "eye", hand_over: "handoff" };
const iconOf = (item: ToolItem, kind: StepKind): WorkIconName => (kind === "browser" && BROWSER_ICONS[String(item.args?.action)]) || KIND_ICONS[kind];

/** The sign before a finished line: of the first step it tells about, and none before a mere count. */
function signOf(steps: readonly StepPiece[]): WorkIconName | undefined {
	const told = steps.find((step) => !onlyLedToTheAnswer([step], [])) ?? (steps.length === 1 ? steps[0] : undefined);
	const app = told && everydayStepOf(told.item)?.app;
	return app === "mail" || app === "calendar" ? app : told && iconOf(told.item, itemKind(told.item));
}

/** A step the room kept a connector's names on: through the `mcp` tool, or one of the connector's own tools called directly. */
const isConnectorStep = (item: ToolItem): boolean => typeof item.details?.connectorId === "string";

/**
 * The present, past and failed verb of a step, and what it acts on: "Reading" / "Read" / "Couldn't read", "limits.json". `ask`: the card the step asked.
 * `sharedServer`: a file step names the path as the AI gave it, cut at 160 characters. There a path that works in the room's files is a plain name
 * or the files themselves, so a refused one ("drafts/plan.md", "../agent.json") shows what was asked rather than a name that was never refused.
 * A listing asked as "./" and a name over 160 characters read otherwise than on the desktop.
 */
export function stepVerbs(item: ToolItem, ask?: ApprovalItem, sharedServer = false): { verbs: [string, string, string]; name: string; where?: string; code?: boolean } {
	const args = item.args && typeof item.args === "object" ? item.args : {};
	const quoted = (value: unknown) => (typeof value === "string" && value.trim() ? `“${value.trim().slice(0, 80)}”` : "");
	// A question in words, a comma or a question mark in it; one written for a program is not said.
	const asked = (query: unknown) => (typeof query === "string" && !/[|\\*[\]{}<>^]/.test(query) ? quoted(query) : "");
	const fileName = (path: string) => (sharedServer ? path.trim().slice(0, 160) : lastName(path));
	// A connector's step, through the `mcp` tool or one of the connector's own tools, names what it uses in the person's words: its card's, else the room's (connector-call-failures.ts, mcp/room-scope.ts).
	const use = (ask ? connectorApprovalSubject(ask.title) : null) ?? (typeof item.details?.use === "string" && item.details.use ? item.details.use : null);
	const everyday = everydayStepWords(item);
	if (everyday) return { verbs: everyday.verbs, name: everyday.name };
	if (use && (item.name === "mcp" || isConnectorStep(item))) return { verbs: ["Using", "Used", "Couldn't use"], name: toolOf(use, item.details?.connector ?? ask?.connector) };
	switch (item.name) {
		case "bash":
		case RUN_OUTSIDE_BOX_TOOL_NAME: {
			return commandSays(commandAction(String(args.command ?? "")));
		}
		case "read": return { verbs: ["Reading", "Read", "Couldn't read"], name: fileName(String(args.path ?? "")) };
		case "read_file": return { verbs: ["Reading", "Read", "Couldn't read"], name: String(args.name ?? "") };
		case "new_files": return { verbs: ["Reading", "Read", "Couldn't read"], name: typeof item.details?.file === "string" ? fileName(item.details.file) : t("the new files") };
		case "keep_new_file": return { verbs: ["Keeping", "Kept", "Couldn't keep"], name: typeof item.details?.file === "string" ? fileName(item.details.file) : t("a new file") };
		case "write_markdown_file":
		case "write": return typeof item.details?.renamedFrom === "string" ? { verbs: ["Renaming", "Renamed", "Couldn't rename"], name: t("{from} to {to}", { from: item.details.renamedFrom, to: fileName(String(args.path ?? "")) }) } : { verbs: ["Writing", writeGaveWay(item) ? "Went to read your file before writing" : "Wrote", "Couldn't write"], name: fileName(String(item.details?.keptAs ?? args.path ?? "")) };
		case "edit": return { verbs: ["Editing", "Edited", "Couldn't edit"], name: fileName(String(args.path ?? "")) };
		case "ls": {
			return { verbs: ["Listing", "Listed", "Couldn't list"], name: folderSays(String(args.path ?? "")) };
		}
		case "find": return findSays(args.pattern);
		case "grep": return args.words ? placesSays(args.words, args.path) : searchSays(args.pattern, args.path);
		case "search_file": return placesSays(args.query, args.name);
		// The room's own search and the provider's read alike: what main's runtime gives of the provider's is its query and whether it worked.
		case "web_search": return { verbs: ["Searching for", searchGaveWayToLinks(item) ? "Stayed on your site and didn't search for" : searchSkipped(item) ? "Went to your address and didn't search for" : "Searched the web for", "Couldn't search the web for"], name: webQuery(args.query) };
		case "fetch_url": {
			const url = String(item.details?.finalUrl ?? args.url ?? "");
			if (pageSentOn(item)) return { verbs: ["Opening", "Sent on by", "Sent on by"], name: domainOf(url) || url };
			return { verbs: ["Opening", "Opened", "Couldn't open"], name: pageTitle(item.details?.title) || domainOf(url) || url.slice(0, 120) };
		}
		case "start_job": return item.details?.plan ? { verbs: ["Writing a plan:", "Wrote a plan:", "Couldn't write a plan"], name: quoted(args.name) } : { verbs: ["Starting a job:", jobGaveWay(item) ? "Did here, without a long job:" : "Started a job:", "Couldn't start"], name: quoted(args.name) };
		case "suggest_task": return item.details?.change ? { verbs: ["", (item.details.change as { was?: unknown }).was ? "Moved a reminder:" : "Filled in a change to a scheduled task:", ""], name: quoted((item.details.change as { name?: unknown }).name) } : taskGaveWay(item) ? { verbs: ["Going to your page first", "Went to your page first", "Went to your page first"], name: "" } : item.details?.set ? { verbs: ["Setting a reminder:", "Set a reminder:", "Couldn't set a reminder"], name: quoted((item.details.set as { name?: unknown }).name) } : { verbs: ["Filling in a scheduled task:", "Filled in a scheduled task:", "Couldn't fill in a scheduled task"], name: quoted(args.name) };
		case ROOM_OFFER_TOOL: return item.details?.made ? { verbs: ["Making a new room:", "Made a new room:", "Couldn't make a new room"], name: quoted(args.name) } : { verbs: ["Making a new room:", "Filled in a new room:", "Couldn't make a new room"], name: quoted(args.name) };
		case "change_task": return taskChangeGaveWay(item) ? { verbs: ["Looking at your scheduled tasks", "Looked at your scheduled tasks", "Looked at your scheduled tasks"], name: "" } : { verbs: ["Filling in a change to a scheduled task:", item.details?.away !== undefined ? "Took a card away:" : reminderOff(item.details) ? "Switched off a reminder:" : (item.details?.change as { was?: unknown } | undefined)?.was ? "Moved a reminder:" : "Filled in a change to a scheduled task:", "Couldn't fill in a change to a scheduled task"], name: quoted((item.details?.offer as { name?: unknown } | undefined)?.name ?? (item.details?.change as { name?: unknown } | undefined)?.name ?? item.details?.away ?? item.details?.name ?? args.task) };
		case "ask_to_open": { const count = Array.isArray(args.addresses) ? args.addresses.length : 0; return { verbs: ["Asking to open", "Asked to open", "Couldn't ask to open"], name: count === 1 ? domainOf(String(args.addresses[0])) || t("a page") : count === 0 ? t("some pages") : plural(count, "{n} page|{n} pages") }; }
		case MAKE_IMAGE_TOOL_NAME: {
			const [from] = Array.isArray(args.from) ? args.from : [];
			return from ? { verbs: ["Changing", "Made a picture from", "Couldn't change"], name: fileName(String(from)) } : { verbs: ["Making", "Made", "Couldn't make"], name: t("a picture") };
		}
		case "check_jobs": return jobStepVerbs(args, item.details);
		case "browser": return browserStepVerbs(args, item.details);
		case "kb_search": return { verbs: ["Searching the knowledge base for", "Searched the knowledge base for", "Couldn't search the knowledge base for"], name: asked(args.query) };
		case "memory_recall": return { verbs: [t("Looking in memory for"), t("Looked in memory for"), t("Couldn't look in memory for")], name: asked(args.query) };
		case PERSISTENT_ROOM_LEARN_NOW_TOOL_NAME: return { verbs: [LEARN_NOW_STEP.running, LEARN_NOW_STEP.failed, LEARN_NOW_STEP.failed], name: "" }; // only one that couldn't ask has a row (work-look.ts workPieces)
		case PERSISTENT_ROOM_FORGET_TOOL_NAME: return { verbs: [FORGET_STEP.running, forgetStepDone(item.details), FORGET_STEP.failed], name: "" };
		case "delegate_task": return { verbs: ["Handing off to", "Handed off to", "Couldn't hand off to"], name: said(SPECIALIST_TEMPLATE_LABELS[String(args.template ?? "")] ?? "") || t("a specialist") };
		// The card asked the question; the row says only that the room asked, as the person's answer was her choice.
		case ASK_FOR_FOLDER_TOOL_NAME: return { verbs: [said(ASKED_FOR_FOLDER), said(ASKED_FOR_FOLDER), said(ASKED_FOR_FOLDER)], name: "" };
		case ASK_FOR_COMMANDS_TOOL_NAME: return { verbs: [said(ASKED_FOR_COMMANDS), said(ASKED_FOR_COMMANDS), said(ASKED_FOR_COMMANDS)], name: "" };
		case ASK_FOR_COMPUTER_TOOL_NAME: return { verbs: [said(item.details?.computerWait ? GETTING_COMPUTER : ASKED_FOR_COMPUTER), said(ASKED_FOR_COMPUTER), said(ASKED_FOR_COMPUTER)], name: "" };
		case "read_skill": return { verbs: ["Reading the skill", "Read the skill", "Couldn't read the skill"], name: String(args.name ?? args.skill ?? "") };
		case "mcp": {
			// A connector by the name the person knows (mcp/room-scope.ts), never its key; one the step doesn't name is "a connector".
			const connector = typeof item.details?.connector === "string" && item.details.connector ? item.details.connector : null;
			if (args.tool) return { verbs: ["Using", "Used", "Couldn't use"], name: plainTool(connectorToolWords(args, item.details)) ?? (connector ? t("a tool") : t("a connector tool")), where: connector ?? undefined };
			if (args.action === "auth-start" || args.action === "auth-complete") return { verbs: ["Signing in to", "Signed in to", "Couldn't sign in to"], name: connector ?? t("a connector") };
			if (args.connect) return { verbs: ["Connecting to", "Connected to", "Couldn't reach"], name: connector ?? t("a connector") };
			if (args.search || args.regex) return { verbs: ["Looking through", "Looked through", "Couldn't look through"], name: connector ?? t("the connectors") };
			if (args.describe) return { verbs: ["Reading about", "Read about", "Couldn't read about"], name: typeof item.details?.about === "string" && item.details.about ? item.details.about : connector ?? t("a connector") };
			if (args.server) return { verbs: ["Looking through", "Looked through", "Couldn't look through"], name: connector ?? t("a connector") };
			return { verbs: ["Checking connectors", "Checked connectors", "Couldn't check connectors"], name: "" };
		}
	}
	const view = GENERIC_TOOL_VIEWS[item.name];
	if (view) return { verbs: [view.running, view.done, view.failed], name: typeof args.title === "string" ? quoted(args.title) : "" };
	if (isConnectorStep(item) && typeof item.details.connector === "string" && item.details.connector) return { verbs: ["Using", "Used", "Couldn't use"], name: item.details.connector };
	// A tool no words are known for: its name is a program's, and stands where the step is opened to the letter.
	return { verbs: ["Using", "Used", "Couldn't use"], name: t("a tool") };
}

/** A verb with nothing after it drops its "for", "to" or "in". */
const bareVerb = (verb: string) => verb.replace(/(?: ?:| (?:for|to|in|nach|an|für|von|pour|dans|sur|de|à|para|en|a|per|con|su|di))$/, ""); // not shown

/**
 * What the chat says of a step. A command says what it is for, in the room's own words for the person ("Adding up November by
 * category"), and the row opens to the command itself. Those words are the AI's, so no question shows them: it asks with the command.
 */
function stepSays(item: ToolItem, ask?: ApprovalItem, sharedServer = false): ReturnType<typeof stepVerbs> {
	const doing = commandDoing(item);
	return doing ? { verbs: ["", "", "Didn't work:"], name: doing } : stepVerbs(item, ask, sharedServer);
}

/** What a step acts on, in the text colour; a command named by itself (`code`) as the opened row draws a command. */
function StepName({ name, code }: { name: string; code?: boolean }) {
	return code ? <code className="wk-code">{name}</code> : <b>{name}</b>;
}

/** The sentence of a step: its verb, then what it acts on. */
function StepSentence({ verb, name, where, code }: { verb: string; name: string; where?: string; code?: boolean }) {
	if (!name) return <>{bareVerb(verb)}</>;
	const what = <>{verb && `${verb} `}<StepName name={name} code={code} /></>;
	return where ? <>{withParts("{what} in {where}", { what, where: <b>{where}</b> })}</> : what;
}

/** The same as plain words. */
function sentenceOf(verb: string, name: string, where?: string): string {
	if (!name) return bareVerb(verb);
	const what = verb ? `${verb} ${name}` : name;
	return where ? t("{what} in {where}", { what, where }) : what;
}

/** The words a web search was made with. They are the AI's own, for a search engine: they stand where the steps are open, and the one line over an answer leaves them out. */
const searchedWords = (item: ToolItem): string => (item.name === "web_search" && !searchSkipped(item) && !searchGaveWayToLinks(item) ? webQuery(item.args?.query) : "");

/** A finished step's sentence in plain words, as its row says it: "Read notes.txt", "Couldn't run npm test". */
function finishedWords(item: ToolItem, state: "done" | "failed", ask?: ApprovalItem, sharedServer = false): string {
	// Why there is no picture is for the person to read, so it stands in place of "Couldn't make a picture"; what to do about it is inside.
	if (state === "failed" && item.name === MAKE_IMAGE_TOOL_NAME && typeof item.details?.line === "string") return said(item.details.line).split(/\.(?:\s|$)/)[0];
	const { verbs, name, where } = (state === "done" ? stepVerbs : stepSays)(item, ask, sharedServer);
	const verb = verbs[state === "done" ? 1 : 2], sentence = sentenceOf(verb, searchedWords(item) ? "" : name, where);
	// What it is for ("Adding up the offer") reads alone as if still at it once the answer stands: it comes after what was done.
	// Which files it deleted is said once, by the line under the answer (changes-line.tsx).
	const files = fileStepOf(item)?.files ?? [], deletedOnly = files.length > 0 && files.every(({ did }) => did === "deleted");
	const doing = state === "done" && itemKind(item) === "command" && !deletedOnly ? commandDoing(item) : "";
	return doing ? `${sentence} · ${doing}` : sentence;
}

type StepOutcome = ReturnType<typeof stepOutcome>;

/** What the line under a step's yes names: a folder or commands an ask gave. */
function givenBy(item: ToolItem): RoomAskGiven | null {
	if (item.status !== "done") return null;
	return roomAskResult(item)?.given ?? null;
}

/**
 * The lines under a card's yeses, each with its way back. They stand under
 * the card, not in its rows, so they stay in sight when the card folds.
 */
export function RoomAskAfterLines({ steps }: { steps: ReadonlyArray<StepPiece> }) {
	const lines = steps.flatMap((step) => {
		const given = givenBy(step.item);
		return given ? [<RoomAskAfterLine key={step.item.id} id={step.item.id} given={given} takenBack={step.item.takenBack === true} />] : [];
	});
	return lines.length > 0 ? <div className="box-room-after-lines">{lines}</div> : null;
}

/**
 * An old hand-off card left waiting: specialists are switched off, so it can
 * never start and says why instead of asking. Read from the card alone, since
 * an old step comes back stopped, or still running when it was saved mid-turn.
 */
function handOffLeftWaiting(ask: ApprovalItem | undefined): boolean {
	return !!ask?.unanswered && handOffApprovalSubject(ask.title) !== null;
}

/**
 * A step whose line is what the person needs to read, so its card shows it
 * unopened and never folds it behind the earlier steps: a box that didn't
 * start (only the card says what to do), a connector call the answer's
 * stop or a time limit ended (it may have done part of the work), and a
 * connector call that failed for a reason the person can act on (its line
 * says how, at the computer with its button, and elsewhere who to ask). A
 * failure with nothing to do stays folded.
 */
export function showsItsLine(item: ToolItem): boolean {
	return boxFault(item) || connectorCallEndedLine(item) !== null || (item.status === "error" && connectorFailedLine(item)?.opensConnector !== undefined);
}

/** A step whose card was shown and still waited when exxperts closed: the stop declined it, so its result is the stop's words for the model, as a failure or, from the room's folder and commands asks, as their answer. */
function closedWhileWaiting(item: ToolItem, ask: ApprovalItem | undefined): boolean {
	return !!ask && !ask.done && !ask.stopped && stoppedBeforeAsking(item.result);
}

/** Where a step stands as its row shows it: a refusal (the app's rules or the room's settings kept it from running) reads calm, apart from a failure. */
function rowState(item: ToolItem, ask: ApprovalItem | undefined, sharedServer: boolean, remote = false, settingsReadOnly = false): { state: StepState; outcome: StepOutcome | null } {
	if (handOffLeftWaiting(ask) && item.status !== "done") return { state: "denied", outcome: null };
	// Its row says what the step was, stopped, and the line under it why.
	if (closedWhileWaiting(item, ask)) return { state: "stopped", outcome: { line: said(CLOSED_WHILE_WAITING), refused: true } };
	const state = stepState(item, ask);
	const connectorNotRun = state === "denied" ? connectorNotRunLine(item) : null;
	if (connectorNotRun) return { state, outcome: { line: connectorNotRun, refused: true } };
	const outcome = (state === "failed" || connectorCallRefused(item)) && typeof item.result === "string" ? stepOutcome(item.result, item, sharedServer, remote, settingsReadOnly) : null;
	return { state: outcome?.refused ? "denied" : state, outcome };
}

interface StretchProps {
	items: ChatItem[];
	/** The turn still runs and nothing has come after this stretch. */
	live: boolean;
	/** When the message it answers was sent, where nothing came between: the live time goes on from the waiting line's. */
	since?: number;
	/** When the stretch ended: the time of what came after it, when known. */
	endTs?: number;
	/** Another window took the room: a step still running goes on there. */
	elsewhere: boolean;
	keyboardApprovalId: string | null;
	onResolve: (requestId: string, value: any, label: string) => void;
	onPreview?: (preview: ApprovalPreviewData) => void;
	/** This person's Stop ended the answer. */
	youStopped?: boolean;
}

/** A stretch of work: a work card when it has steps, its thinking rows when it only thought. */
export function WorkStretch(props: StretchProps) {
	const all = useMemo(() => workPieces(props.items), [props.items]);
	// A long job that was started goes on beside the chat: its line says how it stands now, not that it was started.
	const jobs = all.filter((piece): piece is StepPiece => piece.kind === "step" && startedJob(piece.item) !== "");
	const pieces = jobs.length > 0 ? all.filter((piece) => !jobs.includes(piece as StepPiece)) : all;
	const lines = jobs.map((piece) => <JobLine key={piece.item.id} item={piece.item} />);
	if (pieces.length === 0) return <>{lines}{props.live && <WorkLine words={THINKING} />}</>;
	if (!pieces.some((piece) => piece.kind !== "thinking")) {
		return <>{pieces.map((piece) => (piece.kind === "thinking" ? <ThinkingRow key={piece.item.id} group={piece.group} still={props.live} since={props.live ? props.since : undefined} /> : null))}{lines}</>;
	}
	return <><WorkCard {...props} pieces={pieces} />{lines}<MadePictures steps={pieces} waits={props.live && !props.elsewhere} /></>;
}

/** The job a finished step started, by its id. */
const startedJob = (item: ToolItem): string => (item.name === "start_job" && item.status === "done" && typeof item.details?.jobId === "string" ? item.details.jobId : "");

/** What is going on before there is anything to show under it: the head of a card, with no frame yet. */
export function WorkLine({ words, time = "" }: { words: string; time?: string }) {
	const ref = useOffscreen<HTMLDivElement>();
	return (
		<div className="bubble-row thinking-row is-waiting">
			<div className="wk-card is-line" data-open="0" data-live="1" role="status" ref={ref}><CardHead live waiting={false} label={words} time={time} open={false} /></div>
		</div>
	);
}

/** What this answer did: it started a long job. How that stands now is said by the job's own card under the chat, and only where no
 *  card shows it any more does this line take that over, with the report. */
function JobLine({ item }: { item: ToolItem }) {
	const shown = useRoomJobs();
	const placed = usePlacedJobs();
	const id = startedJob(item);
	const job = shown?.jobs.find((each) => each.id === id);
	const name = String(job?.name ?? item.details?.name ?? item.args?.name ?? "").trim();
	const alone = job && !isNews(job) && !placed.has(job.id) ? job : undefined;
	const report = alone && hasReport(alone);
	const label = !alone ? item.details?.plan ? `Wrote a plan: “${name}”` : `Started a job: “${name}”` : report ? `Report ready: ${name}` : `${name}: ${small(jobSays(alone))}`;
	return (
		<div className={`bubble-row${report ? "" : " quiet-line"}`}>
			<div className={`wk-card wk-job${report ? "" : " is-told"}`} data-open="0" data-live="0">
				<div className="wk-head">
					{report && <span className="wk-lead"><span className="wk-stack"><WorkIcon name="file" /></span></span>}
					<span className="wk-label">{!report && <WorkIcon name="handoff" />}<Label text={label} className="" /></span>
					{report && <button type="button" className="rs-btn rs-btn-sm" aria-label={`Open the report “${name}”`} onClick={() => openReport(alone)}>Open</button>}
				</div>
			</div>
		</div>
	);
}

const ROW_CAP = 6;

function stretchStart(pieces: WorkPiece[]): number | undefined {
	const starts = pieces.map((piece) => (piece.kind === "thinking" ? piece.item.ts : piece.kind === "step" ? piece.item.startedAt : undefined)).filter((ts): ts is number => typeof ts === "number");
	return starts.length ? Math.min(...starts) : undefined;
}

// The person's own open or fold of a card or of a folded turn, by the
// id of its first item: true open, false folded. It wins over every rule that
// opens or folds by itself, a thought opened inside included, and outlives the
// component, since a card is drawn anew when its turn folds and a fold is
// skipped while a thought in it is open. Ids are never reused.
const foldChoices = new Map<string, boolean>();
const foldListeners = new Set<() => void>();
/** The steps' rows the person has open, kept for the same reason. */
const openedRows = new Set<string>();

export function setFoldChoice(id: string, open: boolean | undefined): void {
	if (foldChoices.get(id) === open) return;
	if (open === undefined) foldChoices.delete(id);
	else foldChoices.set(id, open);
	for (const listener of [...foldListeners]) listener();
}

export function useFoldChoice(id: string): boolean | undefined {
	const read = () => foldChoices.get(id);
	return useSyncExternalStore((listener) => {
		foldListeners.add(listener);
		return () => foldListeners.delete(listener);
	}, read, read);
}

/** Whether the person opened it. */
export const foldOpened = (id: string): boolean => foldChoices.get(id) === true;

/** What the answer's menu calls the steps that led to it. */
export const WHAT_IT_DID = "What it did";
/** The folds of such steps, by the id of every answer of their turn. */
const foldsBehind = new Map<string, string>();
/** The one just opened: under the newest answer it would open out of sight. */
let justOpened = "";
/** There are steps behind this answer, and they are not open. */
export const stepsBehind = (answerId: string): boolean => foldsBehind.has(answerId) && !foldOpened(foldsBehind.get(answerId)!);
export function openStepsBehind(answerId: string): void {
	justOpened = foldsBehind.get(answerId)!;
	setFoldChoice(justOpened, true);
}

type StepPiece = Extract<WorkPiece, { kind: "step" }>;

/** The steps folded in a card, for what looks for one of them on the page (finder-jump.ts). */
const stepIds = (steps: ReadonlyArray<StepPiece>): string => steps.map((step) => step.item.id).join(" ");

/** What a folded card knows beside its steps: who answers questions here, whether this person pressed Stop, and each failed step's own sentence. */
function folds(steps: ReadonlyArray<StepPiece>, sharedServer: boolean, youStopped: boolean, asks: readonly ApprovalItem[] = []): string {
	return foldedWords(steps, { asks, who: (ask) => answerer(ask, sharedServer), youStopped, failed: (step) => finishedWords(step.item, "failed", step.ask, sharedServer) });
}

/**
 * A card's one line: its mark, the words and the time. While it
 * works the mark is the room's door and the words are the step under way; a
 * question's door stands open. Once it is done there is no mark: a quiet
 * line above the answer, and a step that did not work says so in its words. That it
 * opens shows as the pointer or the keyboard comes to it; without `onToggle` there is nothing to open, so it is no button.
 */
function CardHead({ live, waiting, label, time, icon, open, onToggle }: { live: boolean; waiting: boolean; label: string; time: string; icon?: WorkIconName; open: boolean; onToggle?: () => void }) {
	const parts = (
		<>
			{live || waiting ? <WorkLead waits={waiting} icon={icon ?? "spark"} /> : icon && <WorkIcon name={icon} />}
			<span className="wk-label"><Label text={label} className={live && !waiting ? "wk-sweep" : ""} /></span>
			{time && <span className="wk-time">{time}</span>}
		</>
	);
	return onToggle ? <button type="button" className="wk-head" aria-expanded={open} onClick={onToggle}>{parts}</button> : <div className="wk-head">{parts}</div>;
}

/** The head while the person has the browser and the room can't go on without it. */
const YOU_HAVE_THE_BROWSER = "You have the browser. The room goes on when you hand it back";

/** What a waiting card's head says: a phone can't answer the room's own asks, so there it says who can. */
function waitingLabel(asks: ApprovalItem[], remote: boolean): string {
	return said(remote && asks.every(answeredAtComputer) ? WAITING_AT_COMPUTER : WAITING_FOR_OK);
}

/** A folder ask on a computer with no folder window and no one click offered: nobody can give a folder, so the card waits only for Not now. */
const windowless = (ask: ApprovalItem): boolean => ask.uiKind === "folder" && ask.canChoose === false && ask.suggested?.once !== true;

/** What the room does in its browser, kept from its newest step there to the next one: the site comes from the newest step that knows it. */
function browserJob(steps: StepPiece[]): string {
	const newest = steps.at(-1)?.item;
	if (newest?.name !== "browser") return "";
	const at = [...steps].reverse().find((step) => step.item.name === "browser" && (step.item.details?.url || step.item.args?.url))?.item;
	const doing = newest.args?.doing ?? at?.args?.doing;
	// A page being opened is named by its step, which says so.
	if (!doing && newest.args?.action === "open" && (newest.status === "running" || newest.status === "writing")) return "";
	const words = browserNowWords({ ...newest.args, doing }, String(at?.details?.url ?? at?.args?.url ?? "")) ?? "";
	// Its own words for the job are the AI's.
	return doing ? words : said(words);
}

/** What a live card's head says about the step under way, in the present: a command that only its own line can name is "a command" there, and its row under it shows the line. */
function runningWords(step: StepPiece, sharedServer: boolean, steps: readonly StepPiece[]): string {
	const { verbs, name, where } = stepSays(step.item, step.ask, sharedServer);
	if ((step.item.status === "writing" && isCommandStep(step.item.name) && verbs[0]) || installs(step.item)) return fileWorkedOn(steps) ?? "Working on it";
	// By its site: a page's own title is seldom short, and often in another language.
	if (step.item.name === "fetch_url" && !pageSentOn(step.item)) return `Reading ${domainOf(String(step.item.details?.finalUrl ?? step.item.args?.url ?? "")) || t("a page")}`;
	if (searchedWords(step.item)) return searchNow(step.item);
	if (itemKind(step.item) === "list" || (itemKind(step.item) === "search" && step.item.name !== "search_file")) return "Looking through the files";
	return sentenceOf(verbs[0], name, where);
}

/** How long the line keeps what a finished step was for while the room thinks about it, so the words change with the work and not twice a step. */
const KEEPS_STEP_FOR_MS = 4000;

/** The newest step, while its words still stand after it. */
function justDone(steps: readonly StepPiece[], now: number): StepPiece | null {
	// One that only just began has no words of its own yet (useNamesStep).
	const newest = steps.filter(({ item }) => item.status !== "running" && item.status !== "writing").at(-1);
	return newest?.item.status === "done" && newest.item.endedAt !== undefined && now - newest.item.endedAt < KEEPS_STEP_FOR_MS && askedNo(newest.item, newest.ask) === null ? newest : null;
}

/** The steps of a stretch that its card shows: a long job's start has a line of its own. */
const cardSteps = (pieces: readonly WorkPiece[]): StepPiece[] => pieces.filter((piece): piece is StepPiece => piece.kind === "step" && startedJob(piece.item) === "");

/**
 * What the room on screen does now, as its card's head says it, for everything around the chat that says it too: the room's
 * bar, its row in the sidebar and the bar of its browser. `yours`: it can't go on until the person gives its browser back.
 */
export function useRoomDoesNow(items: readonly ChatItem[], works: boolean): { words: string; yours: boolean } | null {
	const { sharedServer } = useRemoteClientContext();
	const newest = items.at(-1), thought = newest?.kind === "thinking" ? newest : null;
	const subject = useSubjectNow(works ? thought : null);
	const now = useMemo(() => {
		if (!works) return null;
		let from = items.length;
		// The stretch under way: back to the answer's newest words or the message it answers.
		while (from > 0 && (isWorkItem(items[from - 1]!) || items[from - 1]!.kind === "system")) from -= 1;
		const before = items[from - 1];
		const steps = cardSteps(workPieces(items.slice(from).filter(isWorkItem)));
		const thinks = thought !== null;
		if (steps.length === 0) return { at: "", words: before?.kind === "assistant" && from === items.length && !thinks ? WRITING_ANSWER : THINKING, rests: THINKING, yours: false };
		const yours = steps.find((step) => waitsForBrowser(step.item));
		const underWay = steps.find((step) => step.item.status === "running" || step.item.status === "writing");
		const rests = browserJob(steps) || fileWorkedOn(steps) || THINKING;
		return { at: underWay?.item.id ?? "", words: yours ? yourTurnWords(yours, sharedServer) : browserJob(steps) || (underWay ? runningWords(underWay, sharedServer, steps) : rests), rests, yours: yours !== undefined };
	}, [items, works, sharedServer]);
	const names = useNamesStep(now?.at ?? "");
	return useMemo(() => {
		if (!now) return null;
		const words = now.yours || !now.at || names ? now.words : now.rests;
		return { words: (words === THINKING && subject) || words, yours: now.yours };
	}, [subject, now?.words, now?.rests, now?.yours, now === null, !now?.at, names]);
}

/** What the head says while the room can't go on without the person in its browser. */
const yourTurnWords = (step: StepPiece, sharedServer: boolean): string => (step.item.args?.action === "hand_over" ? runningWords(step, sharedServer, [step]) : YOU_HAVE_THE_BROWSER);

/** How long a step runs before the head leaves "Thinking" for it. */
const NAMES_STEP_AFTER_MS = 200;

/**
 * Whether the head names the step under way yet. A step over in a blink would
 * only flash its words between two "Thinking"s, so after one it waits a moment;
 * its row says what it did either way. From another step, or from the person's
 * answer, it goes straight on. `at` is the step's id, "" while it thinks.
 */
function useNamesStep(at: string): boolean {
	const [from, setFrom] = useState(at);
	useEffect(() => {
		if (!at || from) return setFrom(at);
		const timer = setTimeout(() => setFrom(at), NAMES_STEP_AFTER_MS);
		return () => clearTimeout(timer);
	}, [at]);
	return from !== "";
}

/** A step under way whose row says something the person needs without opening the card: what it waits for. */
const waitLine = (item: ToolItem): string | null => (item.status !== "running" ? null : item.details?.pythonWait === "preparing" ? said(PYTHON_WAIT_LINE) : item.details?.computerWait ? said(computerWaitLine(item.details.computerWait)) : null);
const saysWait = (item: ToolItem): boolean => waitLine(item) !== null;

/** Whether a live step's row shows something its card's head doesn't: a command's own line, what it searches for, or what it waits for. */
function saysMoreThanHead(item: ToolItem, headIsJob: boolean): boolean {
	return headIsJob || saysWait(item) || isCommandStep(item.name) || searchedWords(item) !== "";
}

/**
 * One card per stretch of work. While it works its head is the step under
 * way, in the present ("Looking in memory for “venue”"), or "Thinking"
 * (or what it thinks about, where its AI says so)
 * when none has run for a while, with the seconds from 5 s on. That one line
 * changes in place: the steps already done stand behind it, a row each, for
 * whoever opens it. A step that asks changes the head to "Waiting for
 * your OK" ("Waiting", still, while another person's question waits for
 * them). Once something comes after it, it is one quiet line of what was
 * used; a click opens it again. A finished card whose one
 * step worked or failed says that step's own sentence. Alone, it opens
 * straight to what its row would show under it, so the sentence shows once;
 * with nothing to show, it does not open. Beside the model's thinking, it
 * opens to the thoughts' rows and its own, already open. A step that did not
 * run keeps its row, which says what that meant for it.
 */
function WorkCard({ pieces, items, live, since, endTs, elsewhere, keyboardApprovalId, onResolve, onPreview, youStopped = false }: StretchProps & { pieces: WorkPiece[] }) {
	const openAsks = pieces.flatMap((piece) => {
		const ask = piece.kind === "step" ? piece.ask : piece.kind === "ask" ? piece.item : undefined;
		return ask && askOpen(ask) ? [ask] : [];
	});
	// The room waits for the person to give its browser back: they took it over, or it handed it to them.
	const yourTurn = live && !elsewhere && openAsks.length === 0 ? pieces.find((piece): piece is StepPiece => piece.kind === "step" && waitsForBrowser(piece.item)) : undefined;
	const handsOver = yourTurn?.item.args?.action === "hand_over", roomAsks = useContext(RoomAsksContext), browserBeside = roomAsks?.browserBeside === true;
	const waiting = openAsks.length > 0 || yourTurn !== undefined;
	const { remote } = useRemoteClientContext();
	// The amber head asks for an answer: at the computer, a folder ask with no window to choose in asks for none.
	// A question in another person's answer is theirs: its own row says whom this page waits for, and the head waits, still, with no name.
	const answerable = openAsks.filter((ask) => !ask.waitingFor && (remote || !windowless(ask)));
	const headWaits = answerable.length > 0;
	const waitsForOthers = !headWaits && openAsks.some((ask) => ask.waitingFor);
	// Amber only while a question waits here in the steps: the panel above the message box holds the others.
	const amber = yourTurn !== undefined || answerable.some((ask) => !inAskPanel(ask));
	// They took the browser themselves and have it beside the chat: one line is enough, with nothing under it to press.
	// Until the room needs it back it works on, as far as it can without: what it does meanwhile isn't said over whose page it is.
	const held = live && !elsewhere && !waiting && roomAsks?.browserHeld === true;
	const theyKnow = yourTurn !== undefined && !handsOver && browserBeside;
	const working = live || waiting;
	const foldId = `card:${pieces[0]?.item.id ?? ""}`;
	const choice = useFoldChoice(foldId);
	// A thought the person opened is hidden only by the person: where the card would fold by itself (it stops working, or it comes back finished), it stays open over one.
	const overOpenThought = () => pieces.some((piece) => piece.kind === "thinking" && isThoughtOpen(piece.item.id));
	const [showAll, setShowAll] = useState(false);
	// Before paint, so the card never shows folded for a frame over an open thought.
	useLayoutEffect(() => {
		// What the person opened or folded while it worked stays so: it stood folded until they pressed. Finished over a thought they opened, it is open, and stays so once the thought closes.
		if (!working && choice === undefined && overOpenThought()) setFoldChoice(foldId, true);
	}, [working]);
	const { sharedServer } = useRemoteClientContext();
	const settingsReadOnly = useRoomReadOnly();
	const steps = pieces.filter((piece): piece is StepPiece => piece.kind === "step");
	// A connector step's yes keeps its own row beside the step (workPieces): the card is still that one step's.
	const sole = !working && steps.length === 1 && pieces.every((piece) => piece.kind !== "ask" || piece.item === steps[0].ask) ? steps[0] : null;
	const soleRow = sole ? rowState(sole.item, sole.ask, sharedServer, remote, settingsReadOnly) : null;
	const only = sole && soleRow && (soleRow.state === "done" || soleRow.state === "failed") ? { item: sole.item, ask: sole.ask, state: soleRow.state, outcome: soleRow.outcome } : null;
	const solo = only && pieces.length === 1;
	const details = solo ? stepDetails(only.item, only.state, only.outcome) : null;
	// A card of one answered question and nothing else, such as one kept after its turn went on without an answer: its head says what came of it, and there is nothing more to open.
	const settled = !working && pieces.length === 1 && pieces[0].kind === "ask" ? askOutcome(pieces[0].item, sharedServer) : null;
	// The step the head names: the first still under way, so with several at once it moves on as each ends.
	const underWay = live && !waiting && !elsewhere ? steps.find((step) => step.item.status === "running" || step.item.status === "writing") ?? null : null;
	const job = working && !waiting ? browserJob(steps) : "";
	const namesStep = useNamesStep(waiting ? "waiting" : underWay?.item.id ?? "");
	const named = namesStep ? underWay : null;
	const newest = pieces.at(-1);
	const thinks = live && !underWay && newest?.kind === "thinking" && newest.item.ms === undefined ? newest : null;
	// The head says it, so it has no row of its own until it ends, unless the row says more.
	const inHead = (piece: WorkPiece) => (piece === yourTurn && handsOver) || (piece === underWay && !saysMoreThanHead(underWay.item, job !== "")) || (piece === thinks && !isThoughtOpen(piece.item.id) && !thoughtHasWords(piece.group));
	// A question the panel above the message box asks stands there alone: a card of nothing else waits for its answer to show.
	const inPanel = (piece: WorkPiece) => {
		const ask = piece.kind === "step" ? piece.ask : piece.kind === "ask" ? piece.item : undefined;
		return !!ask && askOpen(ask) && !ask.waitingFor && inAskPanel(ask);
	};
	const rows = pieces.filter((piece) => !inPanel(piece) && !inHead(piece));
	// What the person's one no left undone is all its card opens to; a room's own ask has nothing more to say.
	const opens = !settled && (solo ? details !== null : rows.length > 0 || handsOver) && !(sole && pieces.length === 1 && roomAskResult(sole.item));
	// It stays open until the person folds it. A question someone else answers has no panel here: what it asks stands in its row alone.
	const saysWhy = steps.some((step) => showsItsLine(step.item));
	// A question asked above the message box is said there: here it is one line, and the steps wait behind it.
	const askedAbove = headWaits && !amber;
	const open = opens && (choice ?? ((working && ((amber && !theyKnow) || openAsks.some((ask) => ask.waitingFor))) || saysWhy || steps.some((step) => saysWait(step.item)) || overOpenThought()));
	const start = stretchStart(pieces);
	// The timer pauses while a step waits for the person.
	const now = useNow(live && !waiting);
	const asks = items.filter((item): item is ApprovalItem => item.kind === "approval");
	const ref = useOffscreen<HTMLDivElement>();
	let label: string;
	let time = "";
	let icon: WorkIconName | undefined = signOf(steps);
	if (working) {
		const says = named ?? (thinks && isThoughtOpen(thinks.item.id) ? null : justDone(steps, now));
		// With the browser beside it, what it waits for stands there, over the button.
		label = yourTurn ? (handsOver && browserBeside ? said("Waiting for you in the browser") : yourTurnWords(yourTurn, sharedServer)) : headWaits ? waitingLabel(answerable, remote) : waitsForOthers ? said(WAITING_FOR_OTHERS) : held ? said("You have the browser") : job || (says ? runningWords(says, sharedServer, steps) : (thinks && subjectNow(thinks.group)) || fileWorkedOn(steps) || THINKING);
		icon = job || held ? KIND_ICONS.browser : says ? KIND_ICONS[itemKind(says.item)] : undefined;
		// How much of a file is written says it goes on; a question's wait is the person's own time, so nothing counts it.
		const written = underWay?.item.status === "writing" && typeof underWay.item.args?.sizeSoFar === "number" && underWay.item.args.sizeSoFar > 0 ? sizeText(underWay.item.args.sizeSoFar) : "";
		time = waiting || held ? "" : [written, start !== undefined ? runningForText(Math.max(0, now - (since ?? start) - personsTime(items, since ?? start, now))) : ""].filter(Boolean).join(" · ");
	} else {
		label = settled ? settled.label : only && !askedNo(only.item, only.ask) && !mayHaveGoneOut(only.item) ? finishedWords(only.item, only.state, only.ask, sharedServer) : folds(steps, sharedServer, youStopped, asks);
		const allowed = only ? allowedSentences(asks, (ask) => answerer(ask, sharedServer)) : [];
		if (only && !askedNo(only.item, only.ask) && allowed.length > 0) label = `${label}. ${allowed.join(". ")}`;
		time = start !== undefined && endTs !== undefined && endTs >= start && open ? tookText(endTs - start - personsTime(items, start, endTs)) : "";
	}
	if (rows.length === 0 && pieces.every(inPanel)) return null;
	if (!working && saysNothingMore(steps, items) && !pieces.some((piece) => piece.kind === "ask" || (piece.kind === "thinking" && isThoughtOpen(piece.item.id)))) return <RoomAskAfterLines steps={steps} />;
	// While it works the earlier rows fold behind one button, but never a thought the person opened, a question waiting for them, nor a step that shows its line unopened.
	const cut = working && !showAll && rows.length > ROW_CAP + 1 ? rows.length - ROW_CAP : 0;
	const kept = (piece: WorkPiece) => (piece.kind === "thinking" ? isThoughtOpen(piece.item.id) : askOpen(piece.kind === "step" ? piece.ask : piece.item) || (piece.kind === "step" && showsItsLine(piece.item)));
	const shown = cut ? rows.filter((piece, at) => at >= cut || kept(piece)) : rows;
	const hidden = rows.filter((piece) => !shown.includes(piece) && piece.kind !== "thinking").length || rows.length - shown.length;
	const alone = sole !== null && pieces.length === 1;
	return (
		<div className={`bubble-row${working ? "" : " quiet-line"}`}>
			<div className={`wk-card${amber ? " waiting" : headWaits || waitsForOthers ? " asks" : ""}`} data-open={open ? "1" : "0"} data-asked={askedAbove ? "" : undefined} data-live={working ? "1" : "0"} data-bare={working && !amber && shown.length === 0 ? "" : undefined} data-steps={stepIds(steps)} ref={ref}>
				<CardHead live={live && !askedAbove} waiting={headWaits || waitsForOthers || yourTurn !== undefined} label={label} time={time} icon={icon} open={open} onToggle={opens ? () => setFoldChoice(foldId, !open) : undefined} />
				<div className="wk-body">
					<div className="wk-in">
						{solo ? <div className="wk-rows wk-solo">{open && details}</div> : (
							<div className="wk-rows wk-line-up" data-more={hidden > 0 ? "1" : undefined}>
								{hidden > 0 && (
									<button type="button" className="wk-more" onClick={() => setShowAll(true)}>{plural(hidden, "{n} earlier step|{n} earlier steps")}</button>
								)}
								{shown.map((piece) =>
									piece.kind === "thinking" ? (
										<ThinkingCardRow key={piece.item.id} group={piece.group} named={piece === thinks} />
									) : piece.kind === "step" ? (
										<StepRow key={piece.item.id} item={piece.item} ask={piece.ask} elsewhere={elsewhere} keyboard={!!piece.ask && piece.ask.requestId === keyboardApprovalId} onResolve={onResolve} onPreview={onPreview} opensWith={only || everydayStepOf(piece.item)?.parts ? open : undefined} inHead={piece === underWay && !job} alone={alone} youStopped={youStopped} beside={steps} asks={asks} />
									) : (
										<LoneAskRow key={piece.item.id} ask={piece.item} keyboard={piece.item.requestId === keyboardApprovalId} onResolve={onResolve} onPreview={onPreview} />
									),
								)}
								{handsOver && <BrowserTurnButton />}
							</div>
						)}
					</div>
				</div>
			</div>
			<RoomAskAfterLines steps={steps} />
		</div>
	);
}

/** Whom another person's question waits for, or, once this page's answer was refused, who alone can answer it; a schedule's run's, the owner and editors; on a device that can only view, that it can't answer. */
function waitingLine(waitingFor: NonNullable<ApprovalItem["waitingFor"]>): string {
	if ("editors" in waitingFor) return said(OWNER_AND_EDITORS_ANSWER);
	if ("viewOnly" in waitingFor) return said(CANT_ANSWER_ON_DEVICE);
	if ("screen" in waitingFor) return t("Waits for your answer {where}", { where: atScreen(waitingFor.screen) });
	return said(waitingFor.refused ? onlyAskerAnswers(waitingFor.name) : waitingForAsker(waitingFor.name));
}

/**
 * Who answered a question, as this page names them: the person whose answer
 * asked it, "you" on their own page until the conversation is opened again;
 * "you" where nobody else could answer. null on a shared server where this page
 * can't know: a card no person's answer asked, or a step with no card beside it.
 */
function answerer(ask: ApprovalItem | undefined, sharedServer: boolean): string | null {
	const asked = ask?.askedBy;
	if (asked) return asked.here ? "you" : asked.name ?? t("the person who asked");
	return sharedServer ? null : "you";
}

const capital = (words: string): string => `${words.charAt(0).toUpperCase()}${words.slice(1)}`;

/** What a no was about, as its row and its card's head name it. */
function Thing({ item, ask }: { item?: ToolItem; ask?: ApprovalItem }) {
	return <StepName name={askedThing(item, ask).name} />;
}

/** Whose no it was, as notAllowedWords() says it, with what it was about drawn in it. */
const notAllowed = (who: string | null, what: ReactNode): ReactNode => (!who ? withParts("Not allowed: {what}", { what }) : who === "you" ? withParts("You didn't allow {what}", { what }) : withParts("{name} didn't allow {what}", { name: capital(who), what }));

/** The whole address of a page a no kept closed, without its scheme. */
const wholeAddress = (item: ToolItem, ask: ApprovalItem | undefined): string => String(ask?.address ?? item.args?.url ?? "").trim().replace(/^https?:\/\//i, "").replace(/\/$/, "").slice(0, 300);

/**
 * Why a step did not happen, in grey: whose no it was and to what, that
 * nobody was there, or that Stop came first. `alone`: the card's head already
 * says that, so its one row says what it meant for the step. `beside`: the
 * card's steps, as one that asks for what the person already refused is not
 * asked again.
 */
function NotDone({ item, ask, sharedServer, alone, beside }: { item: ToolItem; ask: ApprovalItem | undefined; sharedServer: boolean; alone: boolean; beside: ReadonlyArray<StepPiece> }) {
	const no = askedNo(item, ask);
	const { name } = askedThing(item, ask);
	const took = no === "yours" ? ask?.page?.missing : undefined;
	if (took) return withParts("You took over to fill in {field}", { field: <b>{took.replace(/[“”]/g, "")}</b> });
	if (no === "yours") return withParts("Left {field} for you to fill in", { field: <b>{/“([^”]{1,60})” is for /.exec(String(item.result))?.[1] || t("a field")}</b> });
	if (no === "early") {
		const { name: pressed } = stepVerbs(item, ask, sharedServer);
		// Held before anything went out: what differs stands in the words to the room alone (room-browser/browser-tool.ts).
		const [, field, has, wrote] = / Still to change: ([^;]+?), from ([^;]+?) to ([^;]+?)(?:;|\. Then press )/.exec(String(item.result)) ?? [];
		if (wrote) return withParts("Held back {what}: you wrote {wrote}", { what: <b>{/ Then press (“[^”]+”)/.exec(String(item.result))?.[1] ?? (pressed || name)}</b>, wrote: t("{what} {wrote}, not {has}", { what: small(field!), wrote, has: has! }) });
		const what = <b>{pressed || name}</b>;
		if (item.details?.twice === true) return withParts("Held back {what}: it went out before, and once is enough", { what });
		if (typeof item.details?.early === "string") return withParts("Held back {what}: you wrote {wrote}", { what, wrote: wroteInstead(item.details.early) });
		const why = HELD_EARLY.test(String(item.result)) ? browserWhy(String(item.result).replace(HELD_EARLY, "")).replace(/\.$/, "") : "";
		return why ? withParts("Held back {what}: {why}", { what, why }) : withParts("Held back {what}", { what });
	}
	// It was pressed, and what the page would have sent for it was stopped.
	const kept = item.name === "browser" && item.details?.refused === true;
	if (alone && kept) return <>The page sent nothing</>;
	if (alone && no === "kept") return <>It was kept for your yes</>;
	if (alone && no !== "stop") {
		const kind = itemKind(item);
		if (kind !== "connector" && isCommandStep(item.name)) return <>The command didn't run</>;
		const address = kind === "page" || kind === "browser" ? wholeAddress(item, ask) : "";
		if (address && !ask?.page) return withParts("The page stayed closed: {address}", { address: <b>{address}</b> });
		if (kind === "write" || kind === "edit") return withParts("{file} stayed as it was", { file: <b>{name}</b> });
		return <>Nothing was done</>;
	}
	if (no === "stop") {
		const { verbs: [doing], name } = stepVerbs(item, ask, sharedServer);
		return withParts("You stopped it before {doing}", { doing: <>{small(doing)}{name ? <> <StepName name={name} /></> : null}</> });
	}
	if (kept) {
		const { name: pressed, where } = stepVerbs(item, ask, sharedServer);
		const thing = <b>{pressed || name}</b>;
		if (no === "nobody") return where ? withParts("Nobody was there to allow {what} on {where}", { what: thing, where }) : withParts("Nobody was there to allow {what}", { what: thing });
		return notAllowed(answerer(ask, sharedServer), where ? withParts("{what} on {site}", { what: thing, site: where }) : thing);
	}
	if (no === "message") return <>{waitedWords(askedThing(item, ask).name)}</>;
	if (no === "kept") return withParts("Kept {thing} for your yes", { thing: <Thing item={item} ask={ask} /> });
	if (no === "nobody") return withParts("Nobody was there to allow {what}", { what: <Thing item={item} ask={ask} /> });
	if (no === null) return name === t("this step") ? t("This step didn't happen") : withParts("This step didn't happen: {what}", { what: <Thing item={item} ask={ask} /> });
	const who = answerer(ask, sharedServer);
	const again = !ask && beside.slice(0, beside.findIndex((step) => step.item === item)).some((step) => askedNo(step.item, step.ask) === "no" && sameAsked(askedThing(step.item, step.ask), askedThing(item, ask)));
	if (notSent([name])) return withParts("Not sent: {what}", { what: <Thing item={item} ask={ask} /> });
	if (again) {
		const what = <Thing item={item} ask={ask} />;
		return who === null ? withParts("Left out {what}: it wasn't allowed", { what }) : who === "you" ? withParts("Left out {what}: you didn't allow it", { what }) : withParts("Left out {what}: {who} didn't allow it", { what, who });
	}
	// Two pages of one site, each asked for: their rows tell them apart by the whole address.
	const address = itemKind(item) === "page" && beside.some((step) => step.item !== item && step.ask && itemKind(step.item) === "page" && askedThing(step.item, step.ask).name === name) ? wholeAddress(item, ask) : "";
	return notAllowed(who, address ? <b>{address}</b> : <Thing item={item} ask={ask} />);
}

/**
 * `opensWith`: the card's own open, for the one step of a card; the row opens each time the card does, so its output is one click from the folded card.
 * `inHead`: the card's head says this step is under way, so the row stands still and names the command's own line. `alone`, `beside`: see NotDone.
 */
function StepRow({ item, ask, elsewhere, keyboard, onResolve, onPreview, opensWith, inHead = false, alone = false, youStopped = false, beside = [], asks = [] }: { item: ToolItem; ask?: ApprovalItem; elsewhere: boolean; keyboard: boolean; onResolve: StretchProps["onResolve"]; onPreview?: StretchProps["onPreview"]; opensWith?: boolean; inHead?: boolean; alone?: boolean; youStopped?: boolean; beside?: ReadonlyArray<StepPiece>; /** Every question of the card. */ asks?: readonly ApprovalItem[] }) {
	const { sharedServer, remote } = useRemoteClientContext();
	const settingsReadOnly = useRoomReadOnly();
	const [open, setOpenHere] = useState(openedRows.has(item.id));
	const setOpen = (to: boolean) => {
		if (to) openedRows.add(item.id);
		else openedRows.delete(item.id);
		setOpenHere(to);
	};
	// Before paint, so the card never shows the row closed for a frame as it opens.
	const body = stepBody(item, stepState(item, ask));
	useLayoutEffect(() => {
		if (opensWith) setOpenHere(true);
	}, [opensWith]);
	const { state, outcome } = rowState(item, ask, sharedServer, remote, settingsReadOnly);
	const { verbs, ...what } = stepVerbs(item, ask, sharedServer);
	const { name } = what;
	// Its words for the person, where the room gave some: what it does, did or couldn't do.
	const { verbs: saidVerbs, ...saidWhat } = stepSays(item, ask, sharedServer);
	const kind = itemKind(item);
	const allowed = item.name === "browser" ? allowedSentences(asks.filter((each) => each === ask || (each.toolCallId !== undefined && each.toolCallId === item.callId)), (each) => answerer(each, sharedServer)) : [];
	if (state === "asking" && ask) return <AskRow item={item} ask={ask} icon={KIND_ICONS[kind]} keyboard={keyboard} onResolve={onResolve} onPreview={onPreview} />;
	// Another window took the room: a step still under way goes on there, and is shown here only.
	const goesOnElsewhere = elsewhere && (state === "running" || state === "writing");
	const leftWaiting = state === "denied" && handOffLeftWaiting(ask);

	let sentence: ReactNode;
	let meta = "";
	if (goesOnElsewhere) sentence = <>{t("Continued in another window")}{name ? <> · <StepName name={name} /></> : null}</>;
	else if (state === "writing") {
		// Nothing runs while the model writes a command.
		sentence = isCommandStep(item.name) ? <>Writing a command</> : <StepSentence verb={verbs[0]} {...what} />;
		meta = typeof item.args?.sizeSoFar === "number" && item.args.sizeSoFar > 0 ? sizeText(item.args.sizeSoFar) : "";
	} else if (state === "running") {
		// The head says that a command runs: its row leads to the command.
		sentence = inHead && isCommandStep(item.name) ? <>{EXACT_COMMAND}</> : <StepSentence verb={verbs[0]} {...what} />;
		// The card's timer ticks every second, and with it the running row's own.
		// Alone in the card, its time is the head's.
		meta = item.startedAt !== undefined && item.endedAt === undefined && !waitsForBrowser(item) && !(inHead && beside.length === 1) ? runningForText(Date.now() - item.startedAt - personsTime([item, ...asks], item.startedAt, Date.now())) : "";
	} else if (state === "done") {
		sentence = <StepSentence verb={saidVerbs[1]} {...saidWhat} />;
		// The room's own ask, answered: what came of it, not that the room asked.
		if (roomAskResult(item) && askedNo(item, ask)) sentence = <NotDone item={item} ask={ask} sharedServer={sharedServer} alone={false} beside={beside} />;
		else if (allowed.length === 0) meta = stepResultWords(item);
	} else if (state === "failed") sentence = <StepSentence verb={saidVerbs[2]} {...saidWhat} />;
	else if (state === "denied") sentence = outcome?.opensConnector ? <StepSentence verb={verbs[2]} {...what} /> : outcome?.refused ? <>{outcome.line}</> : leftWaiting ? <>{said(SPECIALISTS_OFF_SENTENCE)}</> : <NotDone item={item} ask={ask} sharedServer={sharedServer} alone={alone} beside={beside} />;
	else {
		// Ended before it finished: by this person's own Stop, or by the answer's end.
		const mine = youStopped || askedNo(item, ask) === "stop";
		const doing = item.name === ASK_FOR_FOLDER_TOOL_NAME ? t("asking for a folder") : item.name === ASK_FOR_COMMANDS_TOOL_NAME ? t("asking to run commands") : item.name === ASK_FOR_COMPUTER_TOOL_NAME ? t("asking for a computer of its own") : small(verbs[0]);
		// One that still waited for its answer never began.
		const did = { doing: <StepSentence verb={doing} {...what} /> };
		sentence = item.name === "browser" && item.args?.action === "hand_over" ? <>{said("Waited for you in the browser")}</> : mine ? withParts("You stopped {doing}", did) : closedWhileWaiting(item, ask) && !ASK_KINDS.has(kind) ? withParts("Stopped before {doing}", did) : withParts("Stopped while {doing}", did);
	}

	const live = !goesOnElsewhere && (state === "running" || state === "writing");
	// A row that says why it didn't run wraps, whether or not it opens.
	// Only what still runs beside the head's step turns: a step that worked needs no praise, and one that failed says so in its words and its red icon.
	const theirs = item.kind === "tool" && waitsForBrowser(item);
	// What waits for a yes, or stands behind it, isn't under way.
	// Nor what has ended: its result comes with those of the steps beside it.
	const held = theirs || asks.some(askOpen) || (item.kind === "tool" && item.endedAt !== undefined);
	const mark = live && !inHead && !held ? <span className="wk-spin" /> : null;
	const sweeps = live && !inHead && !held;
	return (
		<>
			<div className="wk-row" data-s={goesOnElsewhere ? "elsewhere" : state} data-step={item.id}>
				<span className="wk-row-ic"><WorkIcon name={iconOf(item, kind)} /></span>
				{body ? (
					// The sweep lives on the words, as in a thinking row (ThinkingCardRow).
					<button type="button" className="wk-tx wk-open" aria-expanded={open} onClick={() => setOpen(!open)}><span className={sweeps ? "wk-sweep" : undefined}>{sentence}</span>{meta && <> <span className="wk-meta">{meta}</span></>}</button>
				) : (
					<span className={`wk-tx${sweeps ? " wk-sweep" : ""}`}>{sentence}</span>
				)}
				{meta && !body && <span className="wk-meta">{meta}</span>}
				<span className="wk-mk">{mark}</span>
			</div>
			{/* A refusal that leads to the connector's page has its line here, with the button. */}
			{(state === "failed" || state === "stopped" || outcome?.opensConnector) && outcome?.line && <OutcomeLine outcome={outcome} />}
			{allowed.map((line) => <div key={line} className="wk-line">{line}</div>)}
			{live && item.name === "browser" && (theirs || item.args?.action === "hand_over") && <BrowserTurnButton />}
			{/* A command waiting for the app's Python (room-python/room-python.ts), or an ask for the computer it was given (room-box/folder-question.ts), until the wait ends. */}
			{live && state === "running" && waitLine(item) && <div className="wk-line" role="status">{waitLine(item)}</div>}
			{open && body}
		</>
	);
}

/** The line under a failed step, or one exxperts closed on, with Open in Settings where it leads to the connector's own page. */
function OutcomeLine({ outcome }: { outcome: NonNullable<StepOutcome> }) {
	const roomAsks = useContext(RoomAsksContext);
	const opens = outcome.opensConnector;
	if (!opens || !roomAsks) return <div className="wk-line">{outcome.line}</div>;
	// The grid puts the sentence and the button on rows of their own, with more space between them on a phone; the line keeps its own space above what the step opens to.
	return (
		<div className="wk-line">
			<div className="box-room-after-lines">
				<span>{outcome.line} </span>
				<span><button type="button" className="rs-btn rs-btn-sm wk-btn" onClick={() => roomAsks.openConnector(opens)}>{said(OPEN_IN_SETTINGS)}</button></span>
			</div>
		</div>
	);
}

/** What a card of one finished step opens to: what its row shows under it (why it failed) and what the row opens to. Null when there is nothing. */
function stepDetails(item: ToolItem, state: "done" | "failed", outcome: StepOutcome | null): ReactNode {
	const line = state === "failed" && outcome?.line ? <OutcomeLine outcome={outcome} /> : null;
	const body = stepBody(item, state);
	const words = searchedWords(item);
	return line || body || words ? <>{words && <div className="wk-line">{`“${words}”`}</div>}{line}{body}</> : null;
}

/** A connector step the runtime answered only with where the assistant should look instead (a tool nobody has, or one of the room's own): its head says it. */
const pointsAssistantElsewhere = (item: ToolItem) => item.name === "mcp" && (item.details?.error === "tool_not_found" || item.details?.error === "native_tool");

/**
 * A step of the `mcp` tool that only looks a connector up, not a call of its tool: a connect, a list, a search, a describe, the status
 * and the sign-in actions. What it returns is for the model, apart from a sign-in started that worked: it holds the address the person opens.
 */
/** The steps in which the room asks for something of the person's: the card asked, and the line under the step says what came of it. */
const ASK_KINDS: ReadonlySet<string> = new Set(["folder-ask", "commands-ask", "computer-ask"]);

const isConnectorLookup = (item: ToolItem) => item.name === "mcp" && !item.args?.tool && !(item.args?.action === "auth-start" && item.status !== "error");

/** A table a step read shows its first rows: the file itself has the rest. */
const CSV_ROWS_SHOWN = 20;

const EXACT_COMMAND = "The exact command";

/** How many lines a list or a search shows before it says how many more there are. */
const FOUND_SHOWN = 12;

/** A search for the places that say something (search_file, and grep with words) rather than for the lines a pattern meets. */
const looksForPlaces = (item: ToolItem): boolean => item.name === "search_file" || (item.name === "grep" && Boolean(item.args?.words));

/** The names a listing gave, or the lines a search found, each under its file. */
function Found({ item, result }: { item: ToolItem; result: string }): ReactNode {
	const groups = looksForPlaces(item) ? placesIn(result) : item.name === "grep" ? foundIn(result) : [{ file: "", lines: result.split("\n").map((line) => line.trim()).filter((line) => line && !line.startsWith("[")) }];
	if (!groups) return null;
	let room = FOUND_SHOWN;
	const left = groups.reduce((sum, { lines }) => sum + lines.length, 0) - FOUND_SHOWN;
	return (
		<div className="wk-out wk-found">
			{groups.map(({ file, lines }) => {
				const shown = lines.slice(0, room);
				room -= shown.length;
				return shown.length > 0 && <div key={file}>{file && <b>{lastName(file)}</b>}{shown.map((line, at) => <p key={at}>{line.slice(0, 300)}</p>)}</div>;
			})}
			{left > 0 && <p className="wk-found-more">{plural(left, "and {n} more|and {n} more")}</p>}
		</div>
	);
}

/** Sentences a step opens to: in the app's letters, where a file or a command's output has its own. */
function Said({ words }: { words: string }) {
	return <div className="wk-out wk-found"><p className="wk-said">{words}</p></div>;
}

/** What a row opens to: the first lines of a file, what a search found, and to the letter the command and what came back. Nothing when there is nothing to show. */
function stepBody(item: ToolItem, state: StepState): ReactNode {
	if (state === "writing" || state === "asking" || (state === "running" && !isCommandStep(item.name))) return null;
	// What an ask's step returns is for the model; the person answered the card and sees the line under it.
	if (ASK_KINDS.has(itemKind(item))) return null;
	// So is a connector look-up's; the line a failed or refused one has stays on its row or under it.
	if (isConnectorLookup(item)) return null;
	if (item.name === "browser") return browserStepBody(item, state);
	// So is a learn's: its row says it asked, and the line under the answer says what was learned.
	if (item.name === PERSISTENT_ROOM_LEARN_NOW_TOOL_NAME) return null;
	// So is a long job's: its card shows how it goes, and the chat what came of it.
	if (taskGaveWay(item)) return null;
	if (item.name === "start_job" || item.name === "check_jobs" || item.name === "suggest_task" || item.name === "change_task" || item.name === ROOM_OFFER_TOOL || item.name === "ask_to_open") return null;
	// So is a picture's: the picture stands under the step, and why there is none is the step's own line.
	if (item.name === MAKE_IMAGE_TOOL_NAME) return state === "done" ? <PictureStepBody step={item} /> : null;
	// A forget's result is for the model too: one line says what it did, and the row under the answer shows the notes.
	if (item.name === PERSISTENT_ROOM_FORGET_TOOL_NAME) {
		const line = state === "running" ? null : forgetStepLine(item.details);
		return line === null ? null : <div className="wk-line">{line}</div>;
	}
	if (looksForPlaces(item) && item.status === "done") {
		const words = fileReadDisplayText(String(item.result ?? ""));
		return placesIn(words) ? <Found item={item} result={words} /> : null;
	}
	// The files a task started for: what one holds. Their list is for the model.
	if (item.name === "new_files" && item.status === "done") {
		const all = String(item.result ?? ""), from = all.indexOf("[FILE: "), words = from < 0 ? "" : fileReadDisplayText(all.slice(from));
		return words.trim() ? <div className="wk-out"><ResultBody markdown={false} text={words} /></div> : null;
	}
	if ((item.name === "read_file" || item.name === "read") && item.status === "done") {
		const words = fileReadDisplayText(String(item.result ?? ""));
		if (!words.trim()) return null;
		const file = String(item.args?.name ?? item.args?.path ?? "");
		if (/\.[ct]sv$/i.test(file)) return <div className="wk-out"><CsvTable rows={csvRows(words, /\.tsv$/i.test(file))} most={CSV_ROWS_SHOWN} /></div>;
		return <div className="wk-out"><ResultBody markdown={isMarkdownResult(item)} text={words} /></div>;
	}
	const command = isCommandStep(item.name) ? String(item.args?.command ?? "") : "";
	// A box fault's result is the sentence the card already shows, and so is the stop's answer to a question, a connector's No or a card nobody answered, whose rest is for the model, as is a page's, a connector call's that was stopped or ran out of time, one whose failure has its own line, and the runtime's refusal of what the assistant sent.
	// Nor does one that never ran have anything that came back.
	const result = state !== "running" && state !== "denied" && typeof item.result === "string" && item.result.trim() && !boxFault(item) && !(item.status === "error" && (stoppedBeforeAsking(item.result) || connectorNotRunLine(item) !== null || connectorCallEndedLine(item) !== null || connectorFailedLine(item) !== null || inputRefusedByRuntime(item.result) || pointsAssistantElsewhere(item))) && pageNotOpened(item) === null ? item.result : "";
	// A connector's call, not a sign-in started through the `mcp` tool. An everyday app's shows the mail or the change itself.
	if (item.name === "mcp" ? Boolean(item.args?.tool) : isConnectorStep(item)) return everydayStepWords(item) || everydayStepOf(item)?.parts
		? <EverydayStepBody item={item} answered={result ? connectorCameBack(result, item.status === "error") : ""} result={(text) => <ResultBody markdown={false} text={text} />} />
		: <ConnectorStepBody item={item} result={result} />;
	if (item.status === "done") {
		if (item.name === "ls" || item.name === "find" || item.name === "grep") {
			if (!result || /^(?:No matches found|No files found|\(empty directory\))/i.test(result)) return null;
			if (item.name !== "grep" || foundIn(result)) return <Found item={item} result={result} />;
		}
		// The sentence says the file; how many bytes it has says nothing more.
		if (item.name === "write" || item.name === "edit") return null;
		// A skill's instructions are for the model, and the row says which file was kept.
		if (item.name === "read_skill" || item.name === "keep_new_file") return null;
		if (item.name === EXXPERTS_GUIDE_TOOL_NAME) {
			const pages = guidePagesShown(result);
			return pages.length > 0 ? <div className="wk-out wk-found">{pages.map((name) => <p key={name}>{name}</p>)}</div> : null;
		}
		const shown = item.name === "web_search" ? webSearchShown(result) : item.name === "fetch_url" ? pageShown(result, isMarkdownResult(item)) : item.name === "memory_recall" ? memoryRecallDisplayText(result) : null;
		if (shown !== null) return !shown.trim() ? null : item.name === "memory_recall" ? <Said words={shown} /> : <div className="wk-out"><ResultBody markdown={item.name === "web_search" || isMarkdownResult(item)} text={shown} /></div>;
	}
	// The line under a failed step says why, where the app has one.
	if (!command && item.status === "error") return result && !stepOutcome(result, item)?.line ? <Said words={failureShown(result)} /> : null;
	if (!command && !result) return null;
	return (
		<div className="wk-out">
			{command && <pre className="wk-command">{command}</pre>}
			{result && <ResultBody markdown={false} text={command && item.details?.madeFiles ? withWorkbookNotesShort(result) : result} />}
		</div>
	);
}

/** What a connector call sent: the input the `mcp` tool passes on, or a connector's own tool's arguments; every hidden character written out, as a command step shows them. */
function connectorSent(item: ToolItem): string {
	const args = item.args && typeof item.args === "object" ? item.args : {};
	const input = item.name === "mcp" ? args.args : args;
	return commandAsShown(typeof input === "string" ? input : JSON.stringify(input ?? {}));
}

/** What came back, without what is for the model only: the tool's expected parameters, which the adapter adds to a failure only, and a terminal's colour codes. */
function connectorCameBack(result: string, failed: boolean): string {
	const shown = failed ? result.replace(/\n\nExpected parameters:\n[\s\S]*$/, "") : result;
	return shown.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, "");
}

/** A connector step opens to two parts: what the room sent, whole, and what came back. */
function ConnectorStepBody({ item, result }: { item: ToolItem; result: string }) {
	const cameBack = result ? connectorCameBack(result, item.status === "error") : "";
	return (
		<div className="wk-out">
			<div>{said(CONNECTOR_SENT_LABEL)}</div>
			<pre className="wk-command">{connectorSent(item)}</pre>
			{cameBack && <div>{said(CONNECTOR_CAME_BACK_LABEL)}</div>}
			{cameBack && <ResultBody markdown={isMarkdownResult(item)} text={cameBack} />}
		</div>
	);
}

/** What a question shows, with the app's own paragraphs in the person's language. A list in it holds their notes. */
const saidAround = (message: string): string => message.split("\n\n").map((part) => (part.startsWith("- ") ? part : said(part))).join("\n\n");

/** The key that answers a question, as this computer writes it. */
function enterKey(): string {
	return isMacPlatform() ? "↵" : "Enter";
}

/**
 * A step that waits for the person: its own row, with an amber edge, the
 * action in plain words, the exact command under it, and under everything,
 * at the row's right, Deny and Allow. A command's facts (where it runs) stay
 * in the server's text; any other fenced question, a specialist's, keeps the
 * facts the app wrote behind Details.
 * The buttons show their keys only while those keys work: this is the one
 * question the keys answer, the box is empty, and for Enter, the focus is
 * on the page, in the box or on Allow itself. A touch screen, or a
 * phone-width window, shows no keys.
 */
function AskRow({ item, ask, icon, keyboard, onResolve, onPreview }: { item?: ToolItem; ask: ApprovalItem; icon: WorkIconName; keyboard: boolean; onResolve: StretchProps["onResolve"]; onPreview?: StretchProps["onPreview"] }) {
	// One that waits for another person is the panel's own card, greyed, here in the steps: the panel holds only this page's.
	if (inAskPanel(ask) && ask.waitingFor) return <WaitingAskCard ask={ask} line={waitingLine(ask.waitingFor)} />;
	return <PlainAskRow item={item} ask={ask} icon={icon} keyboard={keyboard} onResolve={onResolve} onPreview={onPreview} />;
}

/** The question whose row was taken away last, and which of its answers had the focus then: -1 for none. */
let askFocus: { id: string; at: number } | null = null;

function PlainAskRow({ item, ask, icon, keyboard, onResolve, onPreview }: { item?: ToolItem; ask: ApprovalItem; icon: WorkIconName; keyboard: boolean; onResolve: StretchProps["onResolve"]; onPreview?: StretchProps["onPreview"] }) {
	const preview = useMemo(() => approvalPreviewFromItem(ask), [ask.requestId, ask.done, ask.detail, ask.message, ask.title]);
	const fenced = preview ? null : (splitFencedBrief(ask.message) ?? splitFencedBrief(ask.detail));
	// What the server asks about, not what the step was written with: the person allows the command it shows.
	const asked = askedCommand(ask);
	const command = asked ?? (isCommandStep(item?.name) ? String(item?.args?.command ?? "") : "");
	const metadata = preview ? approvalMetadata(ask.title, ask.detail || ask.message) : [];
	const boxEmpty = useComposerEmpty();
	const touch = typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(narrowMedia("(hover: none), (max-width: 720px)")).matches;
	// Another person's question: shown as it asks them, with whom it waits for in place of its answers.
	const waitingFor = ask.waitingFor;
	const keysWork = keyboard && boxEmpty && !touch && !waitingFor;
	// Enter reaches the question from the page and the box, or presses Allow when it has the focus itself.
	const enterFromPage = useEnterReachesQuestion();
	const [allowFocused, setAllowFocused] = useState(false);
	// Notes are gone with their Allow: an Enter meant for the box never gives it, so it is pressed, or reached with Tab first.
	const forNotes = asksAboutNotes(ask);
	const enterWorks = keysWork && ((enterFromPage && !forNotes) || allowFocused);
	// The person started typing after this step asked: sending their message says no to it.
	const draftStartedAt = useDraftStartedAt();
	const sendDenies = !waitingFor && !boxEmpty && messageDeclinesQuestion(ask.openedAt, draftStartedAt);
	const [text, setText] = useState("");
	// The facts the app wrote above the fence: a specialist's (what it may write) behind Details; a command's are not shown.
	const facts = asked === null ? fenced?.facts ?? "" : "";
	const standsRef = useAskStands<HTMLDivElement>("card");
	const [detailsOpen, setDetailsOpen] = useState(false);
	const allowRef = useRef<HTMLButtonElement | null>(null);

	useEffect(() => {
		if (preview && !waitingFor) onPreview?.(preview);
	}, [ask.requestId, preview, onPreview, waitingFor]);

	// The Allow button takes focus only when nobody is typing: a grabbed focus would turn a "send" Enter into a silent yes.
	// It takes it once: a row drawn anew further on, as when its step comes in, puts the focus back on the button that had it.
	useLayoutEffect(() => {
		const button = allowRef.current;
		const answers = [...(button?.parentElement?.children ?? [])] as HTMLElement[];
		const before = askFocus?.id === ask.requestId ? askFocus : null;
		const leaves = () => { askFocus = { id: ask.requestId, at: answers.indexOf(document.activeElement as HTMLElement) }; };
		if (!button) return;
		const active = document.activeElement;
		if (active instanceof HTMLElement && (active.tagName === "TEXTAREA" || active.tagName === "INPUT" || active.tagName === "SELECT" || active.isContentEditable)) return leaves;
		if ((composerTextarea()?.value ?? "") !== "") return leaves;
		// A menu or a window lies over the chat: its Escape would say no here, and its Enter yes.
		if (escapeLayerOpen()) return leaves;
		(before ? answers[before.at] : forNotes ? null : button)?.focus({ preventScroll: true });
		return leaves;
	}, [ask.requestId, forNotes]);

	const resolve = (value: any, label: string) => {
		onResolve(ask.requestId, value, label);
		composerTextarea()?.focus();
	};
	// The words saved with the answer stay the ones every reader of the conversation knows.
	const labels = confirmApprovalLabels(ask);
	const deny = (): boolean => {
		if (ask.uiKind === "confirm") resolve(false, labels.decline);
		else if (ask.uiKind === "input") resolve(undefined, CANCELLED);
		else {
			const option = (ask.options ?? []).find((choice) => declinedAnswer(choice));
			if (!option) return false;
			resolve(option, option);
		}
		return true;
	};
	const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
		if (event.key !== "Escape" || waitingFor) return;
		if (deny()) {
			event.preventDefault();
			event.stopPropagation();
		}
	};

	let title: ReactNode;
	// How the title names a command named by itself. "whole": one line is the title whole, wrapping and never cut, since the person allows what
	// they read, and is not said again under it. "first-line": a command of several lines keeps its first line as the title, on one line, over
	// the server's text; so does one the server clipped, as its clip line makes it several.
	let named: "whole" | "first-line" | null = null;
	if (isCommandStep(item?.name)) {
		const { verbs, name, where, code } = commandSentence(commandAction(command));
		if (code) named = command.trim().includes("\n") ? "first-line" : "whole";
		title = <StepSentence verb={verbs[0]} name={named === "whole" ? command.trim() : name} where={where} code={code} />;
	}
	else if (item?.name === "delegate_task" || !item) title = questionTitle(ask.title);
	else {
		const { verbs, name } = stepVerbs(item);
		title = <>{questionTitle(ask.title) || <StepSentence verb={verbs[0]} name={name} />}</>;
	}
	const sub = named === "whole" ? "" : command || (!fenced && !preview ? saidAround(ask.message ?? "") : "") || "";
	const askedLine = useAskedLine(ask);

	return (
		<div ref={standsRef} className="wk-row wk-ask" data-s={waitingFor ? "waiting" : "asking"} onKeyDown={onKeyDown}>
			<span className="wk-row-ic"><WorkIcon name={icon} /></span>
			<div className={`wk-tx${named === "first-line" ? " wk-one" : ""}`}>{title}</div>
			{(sub || sendDenies || metadata.length > 0 || facts || askedLine !== null || (ask.uiKind === "input" && !waitingFor)) && (
				<div className="wk-ask-body">
					{sub && (forNotes ? <NotesToGo message={ask.message ?? ""} /> : <div className="wk-ask-sub">{sub}</div>)}
					{askedLine !== null && ask.askedAt !== undefined && <AskedTime at={ask.askedAt} line={askedLine} className="wk-ask-meta" />}
					{sendDenies && <div className="wk-ask-denies">Sending your message denies this step.</div>}
					{metadata.length > 0 && <div className="wk-ask-meta">{metadata.map((line) => <div key={line}>{line}</div>)}</div>}
					{facts && <button type="button" className="wk-ask-more" aria-expanded={detailsOpen} onClick={() => setDetailsOpen((open) => !open)}>{detailsOpen ? "Hide details" : "Details"}</button>}
					{facts && detailsOpen && <div className="wk-ask-facts">{facts.split("\n").map(said).join("\n")}</div>}
					{ask.uiKind === "input" && !waitingFor && <textarea className="wk-ask-input" value={text} rows={3} placeholder={ask.placeholder ? said(ask.placeholder) : "Your answer…"} onChange={(event) => setText(event.target.value)} />}
				</div>
			)}
			{waitingFor ? <div className="wk-ask-wait" role="status">{waitingLine(waitingFor)}</div> : <div className="wk-ask-btns">
				{ask.uiKind === "confirm" && (
					<>
						{/* A press keeps the focus where it is: on Deny, Enter would be Deny's, so Allow would drop its key, and the narrower Allow
						    would pull Deny from under the pointer before the click lands. */}
						<button type="button" className="rs-btn rs-btn-sm wk-btn" onMouseDown={(event) => event.preventDefault()} onClick={() => resolve(false, labels.decline)}>Deny{keysWork && <kbd>Esc</kbd>}</button>
						<button type="button" className="rs-btn rs-btn-primary rs-btn-sm wk-btn primary" ref={allowRef} onFocus={() => setAllowFocused(true)} onBlur={() => setAllowFocused(false)} onClick={() => resolve(true, labels.approve)}>Allow{enterWorks && <kbd>{enterKey()}</kbd>}</button>
					</>
				)}
				{ask.uiKind === "select" && (ask.options ?? []).map((option) => {
					const lower = option.toLowerCase();
					const primary = lower === "approve" || lower === "yes";
					return <button key={option} type="button" className={`rs-btn rs-btn-sm wk-btn${primary ? " rs-btn-primary primary" : ""}`} ref={primary ? allowRef : undefined} onClick={() => resolve(option, option)}>{said(option)}</button>;
				})}
				{ask.uiKind === "input" && (
					<>
						<button type="button" className="rs-btn rs-btn-sm wk-btn" onClick={() => resolve(undefined, CANCELLED)}>Cancel</button>
						<button type="button" className="rs-btn rs-btn-primary rs-btn-sm wk-btn primary" onClick={() => resolve(text, text ? SUBMITTED : EMPTY_ANSWER)}>Submit</button>
					</>
				)}
			</div>}
		</div>
	);
}

/** A connector question's yes as its answered row says it: for this time, from now on wherever it is on, or, answered before Always allow, for the room. */
const CONNECTOR_YES_WORDS = new Map([[SITE_ALLOW_ONCE, "Allowed"], [CONNECTOR_CHOICE_WORDS.allow, "Always allowed"], [SITE_ALLOW_ROOM, "Allowed for this room"]]);

/** What an answered question no step is known for came to: its words before its title (none when specialists are off: `label` is then that sentence alone), and whether nothing was done. */
function askOutcome(ask: ApprovalItem, sharedServer: boolean): { words: string | null; label: string; notRun: boolean } {
	const declined = !!ask.stopped || declinedAnswer(ask.done);
	const notRun = declined || !!ask.unanswered;
	if (handOffLeftWaiting(ask)) return { words: null, label: said(SPECIALISTS_OFF_SENTENCE), notRun };
	// A connector's form its connector stopped waiting for says so whole.
	if (ask.unanswered === "withdrawn") return { words: null, label: said(connectorFormGaveUpLine(ask.connector ?? "")), notRun };
	const connectorYes = ask.uiKind === "connector" ? CONNECTOR_YES_WORDS.get(ask.done ?? "") : ask.uiKind === "form" && ask.done === FORM_SEND ? said(FORM_SENT) : undefined;
	const who = answerer(ask, sharedServer);
	const words = ask.stopped ? "You stopped before answering" : ask.unanswered ? "Not answered" : ask.done === PAGE_ASK_MINE ? "You took over to fill it in" : declined ? (!who ? t("Not allowed") : who === "you" ? t("You didn't allow this") : t("{name} didn't allow this", { name: capital(who) })) : connectorYes ?? (/^(yes\b|approve)/i.test(ask.done ?? "") ? "Allowed" : who && ask.done && !/^(submitted|\(empty\))/i.test(ask.done) ? who === "you" ? t("You chose {answer}", { answer: said(ask.done) }) : t("{name} chose {answer}", { name: capital(who), answer: said(ask.done) }) : "Answered");
	return { words, label: `${words} · ${questionTitle(ask.title)}`, notRun };
}

/** A question no step is known for: open, it asks as a step would; answered, one quiet row says what was decided. */
function LoneAskRow({ ask, keyboard, onResolve, onPreview }: { ask: ApprovalItem; keyboard: boolean; onResolve: StretchProps["onResolve"]; onPreview?: StretchProps["onPreview"] }) {
	const { sharedServer } = useRemoteClientContext();
	if (askOpen(ask)) return <AskRow ask={ask} icon="tool" keyboard={keyboard} onResolve={onResolve} onPreview={onPreview} />;
	const { words, label, notRun } = askOutcome(ask, sharedServer);
	return (
		<div className="wk-row" data-s={notRun ? "denied" : "done"}>
			{words === null ? <span className="wk-tx">{label}</span> : <span className="wk-tx">{words} · <b>{questionTitle(ask.title)}</b></span>}
			<span className="wk-mk" />
		</div>
	);
}

/** One part of a turn's work, in the order it came: a stretch of work, or something shown between two of them. */
export type TurnPart = { items: ChatItem[] } | { node: ReactNode };

/**
 * A turn's work as one line, "7 steps", which opens to one list: every step and thought, each a row of the same look, with
 * no second fold to open. Over a step that shows its line unopened it starts open. `beside`: its answer stands and nothing
 * in it has to be known (onlyLedToTheAnswer), so nothing of them shows until the answer's menu opens them under it (message-marks.tsx).
 */
export function TurnCard({ foldId, holds, parts, ms, beside = false, alone = false, behind = "", youStopped = false, elsewhere, keyboardApprovalId, onResolve, onPreview }: Pick<StretchProps, "youStopped" | "elsewhere" | "keyboardApprovalId" | "onResolve" | "onPreview"> & { foldId: string; /** The messages folded in it, for what looks for one of them on the page (finder-jump.ts). */ holds?: string; parts: readonly TurnPart[]; ms?: number; beside?: boolean; /** No answer came, whose menu would open them. */ alone?: boolean; /** The answers whose menu opens them, by id. */ behind?: string }) {
	const pieces = parts.map((part) => ("items" in part ? workPieces(part.items) : part.node));
	const steps = pieces.flatMap((part) => (Array.isArray(part) ? (part as WorkPiece[]).filter((piece): piece is StepPiece => piece.kind === "step") : []));
	const asks = parts.flatMap((part) => ("items" in part ? part.items.filter((item): item is ApprovalItem => item.kind === "approval") : []));
	const open = useFoldChoice(foldId) ?? steps.some((step) => showsItsLine(step.item));
	const at = useRef<HTMLDivElement>(null);
	useEffect(() => {
		if (open && justOpened === foldId) at.current?.scrollIntoView({ block: "nearest" });
		justOpened = "";
	}, [open, foldId]);
	useEffect(() => {
		const answers = behind.split(" ").filter(Boolean);
		for (const id of answers) foldsBehind.set(id, foldId);
		return () => { for (const id of answers) if (foldsBehind.get(id) === foldId) foldsBehind.delete(id); };
	}, [behind, foldId]);
	const { sharedServer } = useRemoteClientContext();
	const row = (piece: WorkPiece) => (piece.kind === "thinking"
		? <ThinkingCardRow key={piece.item.id} group={piece.group} />
		: piece.kind === "ask"
		? <LoneAskRow key={piece.item.id} ask={piece.item} keyboard={piece.item.requestId === keyboardApprovalId} onResolve={onResolve} onPreview={onPreview} />
		: startedJob(piece.item) !== ""
		? <JobLine key={piece.item.id} item={piece.item} />
		: <StepRow key={piece.item.id} item={piece.item} ask={piece.ask} elsewhere={elsewhere} keyboard={!!piece.ask && piece.ask.requestId === keyboardApprovalId} onResolve={onResolve} onPreview={onPreview} youStopped={youStopped} opensWith={beside && steps.length === 1 ? open : undefined} beside={steps} asks={asks} />);
	return (
			<div ref={at} className={beside ? `steps-beside${alone ? " is-alone" : ""}` : "bubble-row quiet-line"} data-open={beside && open ? "" : undefined}>
				<div className="wk-card wk-turn" data-holds={holds} data-open={open ? "1" : "0"} data-live="0" data-steps={stepIds(steps)}>
					{beside
						? (
							<button type="button" className="wk-head" title={open ? "Close" : undefined} aria-expanded={open} onClick={() => { if (!open) justOpened = foldId; setFoldChoice(foldId, !open); }}>
								<span className="wk-label">{WHAT_IT_DID}</span>
								{open && ms !== undefined && <span className="wk-time">{tookText(ms)}</span>}
								{open && <CloseIcon />}
							</button>
						)
						: <CardHead live={false} waiting={false} label={folds(steps, sharedServer, youStopped, asks)} time={ms !== undefined && open ? tookText(ms) : ""} icon={signOf(steps)} open={open} onToggle={() => setFoldChoice(foldId, !open)} />}
					{open && <div className="wk-rows">{pieces.map((part, at) => (Array.isArray(part) ? (part as WorkPiece[]).map(row) : <div key={at} className="wk-between">{part}</div>))}</div>}
				</div>
			</div>
	);
}
