import { useContext, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type RefObject } from "react";
import { ADDRESS, ADDRESSES, ALLOW_CHANGES, ALLOW_FOR_ROOM_PICK, FOLDER_CHANGE_LINE, folderChangeTitle, ONLY_THIS_TIME, WORK_HERE, workAskLine, askedAgo, ALLOW_THIS_TIME_PICK, ASK_PANEL_NAME, CARD_DECLINE, CHOOSE_ANOTHER_FOLDER, CHOOSE_FOLDER, CHOOSING, COMMANDS_ASK_LINES, computerAskLine, FILE_LABEL, folderAskLine, FOLDER_PANE_TITLE, FOLDER_PANEL_PRESSES, type FolderPanelPress, GIVE_COMPUTER, moreQuestionsLine, JOB_PAGES_ONCE_LINE, JOB_SEARCH_ONCE_LINE, SEARCH_FACT, SEARCH_ONCE_LINE, SEARCH_ROOM_LINE, NOT_NOW, OUTSIDE_CARD_LINE, OUTSIDE_REASON_LABEL, OUTSIDE_RUN_DELAY_MS, OUTSIDE_RUN_ONCE, pageCardLines, PAGE_CARD_ROOM_LINE, PAGE_CARD_LINE, PAGES_CARD_LINE, PAGE_CARD_ONCE_LINE, PAGES_CARD_ONCE_LINE, ROOM_ASK_KINDS, ROOM_SAYS_LABEL, roomNeedsAnswer, RUNNING_NOW, RUNS_IN, SITE_ALLOW_ONCE, SITE_ALLOW_ROOM, SITE_CARD_RISK_LINE, TURN_ON_ANYWAY, TURN_ON_COMMANDS, WAITING_AT_COMPUTER, wordsTold } from "../../../web-server/src/room-box/card-text";
import { useAskStands } from "../ask-stands";
import { clockAgo } from "../clock";
import { chordEnter, chordHeld, isMacPlatform, isTouchScreen } from "../platform";
import { inSight } from "../keys-to-chat";
import { useComposerEmpty } from "../question-keys";
import { useRemoteClientContext } from "../remote-client-context";
import type { ChatItem } from "../types";
import { composerTextarea } from "./Approval";
import { connectorAgainLine, connectorAlwaysAllowLine, connectorApprovalTool, connectorChangeLine, connectorRiskLine, CONNECTOR_CHOICE_WORDS, CONNECTOR_SENT_LABEL, everydayAnswer } from "../../../web-server/src/room-approval-titles";
import { PICTURE_FACT, PICTURE_ROOM_LINE } from "../../../web-server/src/pictures/picture-words";
import { yesOn } from "../../../web-server/src/everyday-apps/mail-on-card";
import { AnotherQuestion } from "../everyday-apps/another-question";
import { saysHowItGoes } from "../../../web-server/src/everyday-apps/call-shown";
import { EverydayCall, EverydayWho } from "../everyday-apps/call-parts";
import { closeFileOfCard, OpenRoomFile } from "../everyday-apps/mail-files";
import { type MailEdit, useMailEdit, WordFields, WrittenMeanwhile } from "../everyday-apps/mail-edit";
import { AskedAddress } from "./asked-address";
import { answerer, refuseEnter, RoomAsksContext, type RoomAsks } from "./box-ask-rows";
import { OPEN_PAGES_NO, OPEN_PAGES_NO_LINE, OPEN_PAGES_YES } from "../../../web-server/src/room-jobs/job-pages-words";
import { NO_DETAILS, PAGE_ASK_AGAIN, PAGE_ASK_EARLIER, pageAskEarlierLine, PAGE_ASK_MINE, PAGE_ASK_PAGE_BEFORE, PAGE_ASK_PAGE_SAYS, PAGE_ASK_PAGE_SHOWS, PAGE_ASK_YOU_WROTE, pageAskYes, pageAskAgainLine, pageAskMissingLine, pageAskReachLines, pageAskSentLabel } from "../../../web-server/src/room-browser/send-words";
import { connectorFormFrom, connectorFormGoesTo, FORM_ANSWER, FORM_SEND, isOneChoice } from "../../../web-server/src/connector-form-ask";
import { PlanBody, type PlanEdit, usePlanEdit } from "./plan-card";
import { ConnectorFormFields, formSent, useFormDraft } from "./connector-form-card";
import { useNow, WorkIcon, type WorkIconName } from "./ThinkingRow";
import { formatAbsoluteTime, formatRelativeTime } from "../message-time";
import { capital, said, small, t } from "../words";
import { questionTitle } from "../question-title";
import { sentLines, wroteInstead } from "../browser-words";

type ApprovalItem = Extract<ChatItem, { kind: "approval" }>;
type Resolve = (requestId: string, value: unknown, label: string) => void;

/** The questions the panel above the message box shows: the room's folder, commands and computer asks, a site a command or a page wants, a connector's tool and its form, a command to run on Ask, and a command to run outside the room. Every other question stays in the steps. */
const PANEL_ASK_KINDS: ReadonlySet<string> = new Set(["folder", "commands", "computer", "site", "connector", "form", "run", "outside", "pages", "plan"]);
export const inAskPanel = (ask: ApprovalItem): boolean => PANEL_ASK_KINDS.has(ask.uiKind);
/** A question only the computer answers: a phone shows it waiting there, with no answers. The server counts a phone's yes to running outside as a no. */
export const answeredAtComputer = (ask: ApprovalItem): boolean => ROOM_ASK_KINDS.has(ask.uiKind) || ask.uiKind === "outside";

/** How long the answers ignore a press after a question appears: a click or a key meant for what was there before lands on nothing. A yes also waits after the question changes or the window comes back to the front. */
const PAUSE_MS = 1_000;
/** After a press during the pause: longer than people take between two presses of one spot. */
const STILL_PRESSING_MS = 1_500;
const PRESSED_EARLY = "This question had only just come up. Press the keys again to say yes.";

// The keys reach the shown question through here: the message box and the
// page's own listener ask the one panel on the page, which decides from the
// same state its buttons draw from.
interface ShownKeys { chord: (repeat: boolean) => boolean; escape: (repeat: boolean) => boolean; enter: () => boolean }
// The room's own question and a long job's each have a panel, and the one with nothing to ask draws too: only a panel that
// shows a question takes the keys, the room's own before a job's.
const shownBy: { room: ShownKeys | null; job: ShownKeys | null } = { room: null, job: null };
const shownKeys = (): ShownKeys | null => shownBy.room ?? shownBy.job;
/** Cmd/Ctrl+Enter with nothing in the box and nothing queued: the shown question's Allow this time or Run once, once awake. True when it answered, or when a held-down key's repeat landed on it and did nothing. */
export function askPanelChord(repeat: boolean): boolean {
	return shownKeys()?.chord(repeat) ?? false;
}
/** Escape: the shown question's no. True when it answered, or when it landed on the pause or a held-down key's repeat and did nothing. False for a question something else covers, as the browser does in a narrow window: that Escape closes what is on top. */
export function askPanelEscape(repeat: boolean): boolean {
	return shownKeys()?.escape(repeat) ?? false;
}
/** Enter alone in the empty box answers nothing, and says which keys do. True when a question that can be seen was there to say it. */
export function askPanelEnter(): boolean {
	return shownKeys()?.enter() ?? false;
}
// The message box's own Cmd/Ctrl+Enter, Send now: the panel hands the chord
// there when its answer doesn't take it, so a focused answer doesn't swallow it.
let boxChord: (() => void) | null = null;
/** Registers the message box's Send now for the chord pressed in the panel. */
export function useBoxChord(run: () => void): void {
	useLayoutEffect(() => {
		boxChord = run;
		return () => {
			if (boxChord === run) boxChord = null;
		};
	});
}

/** `off`: this answer takes no press now and is drawn disabled (the family's look): a press on this card waits for the server's reply (a yes's press has already moved the focus to the box), or Run once waits for the question to hold still. */
export interface Answer { label: string; run: () => void; off?: boolean }
/** How long a question that was covered must be in sight before Escape is its no: until then the Escape was meant for what covered it. */
const READ_MS = 4_000;
/** How often the panel looks whether something covers it. */
const LOOK_MS = 150;

/** Said under the answers for who pressed Enter on a yes: without a word it looks as if the app hung. */
export const enterOnYesLine = (yes: string): string => `Space is “${yes}”. Enter alone never says yes.`;
/** Which keys answer, for who pressed Enter and saw nothing happen. A yes that takes a press of its own is reached with Tab, and Enter doesn't press it. */
function answerKeysLine(no: string, yes: { label: string; keys: string } | null, escapes: boolean): string {
	if (yes) return escapes ? `Enter alone answers nothing here. ${yes.keys} is “${yes.label}”, Esc is “${no}”.` : `Enter alone answers nothing here. ${yes.keys} is “${yes.label}”.`;
	const back = isMacPlatform() ? "⇧⇥" : "Shift+Tab";
	return escapes ? `Enter alone answers nothing here. ${back} goes to the answers, and Space presses one, Esc is “${no}”.` : `Enter alone answers nothing here. ${back} goes to the answers, and Space presses one.`;
}
/** A path that needs more than one line breaks after a separator, so a folder's name stays whole on its line. */
function breaksAfterSeparators(path: string): ReactNode {
	return path.split(/(?<=[\\/])/).map((part, at) => (at ? [<wbr key={at} />, part] : part));
}

/** One question as the panel draws it. `main` is the answer at the right edge; `chord` when Cmd/Ctrl+Enter may give it. A fact's `action` sits at its end; a `stacked` fact's label takes a line of its own. */
export interface PanelQuestion {
	icon: WorkIconName;
	title?: string;
	/** A line before everything else the question shows: what a connector's tool may do. */
	lead?: string;
	/** A command to run, on Ask or outside the room, whole and as written, in a box of its own that scrolls. */
	command?: string;
	facts: Array<{ label: string; value: ReactNode; action?: Answer; stacked?: boolean }>;
	lines: string[];
	/** What the lasting answer reaches, kept with the answers out of the words that scroll, so a long text never pushes it out of view. */
	answerLines?: string[];
	/** What a yes would still lack, beside the answers for the same reason. */
	missing?: string;
	/** A refused pick's line, or a yes that couldn't be saved, from the server. */
	warning?: string;
	/** The line that says what the yes gives where it reaches all of a person's files: never the quietest on the panel. */
	risk?: string;
	/** What the person fills in before the answers: a connector's form's fields. Or what an everyday app's tool would do. */
	body?: ReactNode;
	/** Between the question and what scrolls, always in view: who a mail goes to. */
	pinned?: ReactNode;
	/** false: Escape is not this question's no, and does nothing here: a form's Not now would lose what was typed. */
	escapes?: false;
	no: Answer | null;
	lasting: Answer | null;
	/** What the person does themselves first, where a yes now would lead nowhere: it stands out in the yes's place, and the yes beside it. */
	mine?: Answer;
	main: (Answer & { chord: boolean }) | null;
}

/** The waiting line a phone shows for the room's own asks: only the computer answers them. */
const atComputer = (icon: WorkIconName): PanelQuestion => ({ icon, facts: [], lines: [`${WAITING_AT_COMPUTER}.`], no: null, lasting: null, main: null });

function roomSays(reason: string | undefined): PanelQuestion["facts"] {
	return reason ? [{ label: ROOM_SAYS_LABEL, value: reason }] : [];
}

type AskedHow = { remote: boolean; sharedServer: boolean; roomAsks: RoomAsks | null; runningCommand: string | null; runReady: boolean; ofJob?: boolean; /** The answer to a job's question is on its way. */ busy?: boolean; onResolve: Resolve; form?: ReturnType<typeof useFormDraft>; mail?: MailEdit | null; plan?: PlanEdit | null };

const saidAnswer = <A extends Answer>(answer: A): A => ({ ...answer, label: said(answer.label) });

/** A question's words in the person's language. What an answer sends stays as it is, and so does every fact's value: the room, a person or a page wrote it. */
export function panelQuestion(ask: ApprovalItem, at: AskedHow): PanelQuestion {
	const { lead, facts, lines, answerLines, missing, warning, risk, no, lasting, mine, main, ...rest } = questionAsKept(ask, at);
	return {
		...rest,
		lead: lead && said(lead),
		facts: facts.map((fact) => ({ ...fact, label: said(fact.label), ...(fact.action ? { action: saidAnswer(fact.action) } : {}) })),
		lines: lines.map(said),
		answerLines: answerLines?.map(said),
		missing: missing && said(missing),
		warning: warning && said(warning),
		risk: risk && said(risk),
		no: no && saidAnswer(no),
		lasting: lasting && saidAnswer(lasting),
		...(mine ? { mine: saidAnswer(mine) } : {}),
		main: main && saidAnswer(main),
	};
}

/**
 * Each question's facts, lines and answers, by its kind. A no sends what the
 * steps' cards sent and folds at once; a yes, and each folder window press,
 * waits for the server's reply, which says what was taken. The run and
 * run-outside questions get no reply, so their Run once folds at once too.
 */
function questionAsKept(ask: ApprovalItem, at: AskedHow): PanelQuestion {
	const resolve = answerer(ask, at.onResolve);
	const { roomAsks } = at;
	const pressed = roomAsks?.pressed(ask.requestId);
	// While a press waits, or the folder window is open, only Not now still answers.
	const off = pressed !== undefined || !!ask.choosing || !!at.busy;
	const yes = (value: unknown, label: string) => () => {
		if (!roomAsks) return resolve(value, label);
		roomAsks.press(ask.requestId, value);
		composerTextarea()?.focus();
	};
	if (ask.uiKind === "folder") {
		if (at.remote) return atComputer("folder");
		// With no folder window on this computer no folder can be chosen: Not now is left, and Allow this time where one click is offered.
		const picker = ask.canChoose !== false ? roomAsks : null;
		// The folder the server shows, by its real name and path, or only the room's words for a place; one click only where the server offers it.
		const suggested = ask.suggested;
		const folder = suggested && "path" in suggested ? suggested : undefined;
		const once = folder?.once === true;
		if (folder?.reads && roomAsks) return {
			icon: "folder",
			title: said(folderChangeTitle(folder.name)),
			facts: [{ label: FOLDER_PANE_TITLE, value: <bdi className="ask-path">{breaksAfterSeparators(folder.path)}</bdi> }, ...roomSays(ask.reason)],
			lines: [FOLDER_CHANGE_LINE],
			warning: ask.line,
			no: { label: NOT_NOW, run: () => resolve(false, NOT_NOW) },
			lasting: null,
			main: { label: ALLOW_CHANGES, run: yes(FOLDER_PANEL_PRESSES.room, ALLOW_CHANGES), off, chord: false },
		};
		// A press the server is working on, or one this page sent and waits on: one that may open the window reads Choosing.
		const working = ask.choosing ?? pressed;
		const pressOf = (value: FolderPanelPress, label: string): Answer => ({ label: working === value && value !== FOLDER_PANEL_PRESSES.thisTime ? CHOOSING : label, run: yes(value, label), off });
		// Allow this time needs no window: it stays with one click where the folder window can't open.
		const thisTime = once && roomAsks ? pressOf(FOLDER_PANEL_PRESSES.thisTime, ask.work ? ONLY_THIS_TIME : ALLOW_THIS_TIME_PICK) : null;
		const forRoom = picker && once ? pressOf(FOLDER_PANEL_PRESSES.room, ask.work ? WORK_HERE : ALLOW_FOR_ROOM_PICK) : null;
		// What the person said they want stands as the yes; that it lasts is no press of a key.
		const [aside, first] = ask.work && forRoom ? [thisTime, { ...forRoom, chord: false }] : [forRoom, thisTime && { ...thisTime, chord: true }];
		const file = folder?.file ? [{ label: FILE_LABEL, value: <bdi className="ask-name">{folder.file}</bdi> }] : [];
		const shown = folder
			? [...file, { label: FOLDER_PANE_TITLE, value: <><bdi className="ask-name">{folder.name}</bdi><wbr /><bdi className="ask-path">{breaksAfterSeparators(folder.path)}</bdi></>, ...(picker && once ? { action: pressOf(FOLDER_PANEL_PRESSES.choose, CHOOSE_ANOTHER_FOLDER) } : {}) }]
			: suggested && "named" in suggested ? [{ label: FOLDER_PANE_TITLE, value: <bdi className="ask-path ask-named">{breaksAfterSeparators(suggested.named)}</bdi> }] : [];
		return {
			icon: "folder",
			facts: [...shown, ...roomSays(ask.reason)],
			// What a yes gives stays wherever one is offered: where Allow this time gives the folder named here, the line says this folder, and the whole of it where the room named one file.
			lines: ask.work ? [workAskLine(ask.work)] : picker || thisTime ? [folderAskLine(ask.access === "write" ? "write" : "read", thisTime ? (folder?.file ? { file: folder.file } : "named") : "chosen")] : [],
			warning: ask.line,
			no: { label: NOT_NOW, run: () => resolve(false, NOT_NOW) },
			// No press is an answer: the question stays until the server says a folder was given, and a folder picked in the window is shown here first.
			lasting: aside,
			main: first ? first : picker ? { ...pressOf(FOLDER_PANEL_PRESSES.choose, CHOOSE_FOLDER), chord: false } : null,
		};
	}
	if (ask.uiKind === "commands") {
		if (at.remote) return atComputer("term");
		const turnOn = ask.anyway ? TURN_ON_ANYWAY : TURN_ON_COMMANDS;
		const line = ask.commandsLine ? COMMANDS_ASK_LINES[ask.commandsLine] : undefined;
		return {
			icon: "term",
			facts: roomSays(ask.reason),
			lines: line && !ask.anyway ? [line] : [],
			risk: ask.anyway ? line : undefined,
			warning: ask.failure,
			no: { label: NOT_NOW, run: () => resolve(false, NOT_NOW) },
			lasting: null,
			// Turning commands on lasts for the room: a click or Space only.
			main: { label: turnOn, run: yes(true, turnOn), off, chord: false },
		};
	}
	if (ask.uiKind === "computer") {
		if (at.remote) return atComputer("computer");
		return {
			icon: "computer",
			facts: roomSays(ask.reason),
			lines: [computerAskLine(ask.on ?? "other", ask.downloadBytes ?? 0)],
			warning: ask.failure,
			no: { label: NOT_NOW, run: () => resolve(false, NOT_NOW) },
			lasting: null,
			// It lasts for the room and downloads something: a click or Space only.
			main: { label: GIVE_COMPUTER, run: yes(true, GIVE_COMPUTER), off, chord: false },
		};
	}
	if (ask.uiKind === "run") {
		return {
			icon: "term",
			command: ask.command ?? "",
			facts: ask.folder ? [{ label: RUNS_IN, value: <bdi className="ask-path">{breaksAfterSeparators(ask.folder)}</bdi> }] : [],
			lines: [],
			// What it could take away for good: said in every room, also one that works by itself.
			...(ask.message ? { risk: ask.message } : {}),
			// Saved as Decline, which the step's row reads as a no, as the card's Deny was.
			no: { label: NOT_NOW, run: () => resolve(false, CARD_DECLINE) },
			lasting: null,
			// A click or the chord, once the pause is over; a phone answers it too.
			main: { label: OUTSIDE_RUN_ONCE, run: () => resolve(true, OUTSIDE_RUN_ONCE), chord: true },
		};
	}
	if (ask.uiKind === "outside") {
		const facts = ask.reason ? [{ label: OUTSIDE_REASON_LABEL, value: ask.reason, stacked: true }] : [];
		// A phone can't answer it, but sending a message there ends it: what is asked stays readable, only the answers go.
		if (at.remote) return { icon: "tool", command: ask.command ?? "", facts, lines: [`${WAITING_AT_COMPUTER}.`], risk: OUTSIDE_CARD_LINE, no: null, lasting: null, main: null };
		return {
			icon: "tool",
			command: ask.command ?? "",
			facts,
			lines: [],
			risk: OUTSIDE_CARD_LINE,
			// The server sends no reply to either answer, so both fold at once. Not now is saved as Decline, which the steps read as a no.
			no: { label: NOT_NOW, run: () => resolve(false, CARD_DECLINE) },
			lasting: null,
			// A click only, once the question has held still: never Enter, never the chord.
			main: { label: OUTSIDE_RUN_ONCE, run: () => resolve(true, OUTSIDE_RUN_ONCE), off: !at.runReady, chord: false },
		};
	}
	// A long job's, for every public page it finds.
	if (ask.uiKind === "pages") {
		return {
			icon: "globe",
			facts: [],
			lines: [ask.message ?? "", OPEN_PAGES_NO_LINE],
			warning: ask.failure,
			no: { label: OPEN_PAGES_NO, run: () => resolve("decline", OPEN_PAGES_NO) },
			lasting: null,
			main: { label: OPEN_PAGES_YES, run: yes("once", OPEN_PAGES_YES), off, chord: true },
		};
	}
	// What a long job would do: nothing of it has run, so its no only puts it aside.
	if (ask.uiKind === "plan" && ask.plan) {
		const { plan } = at, writing = plan?.draft.writing === true;
		return {
			icon: "globe",
			facts: [],
			lines: [],
			body: <PlanBody plan={ask.plan} edit={plan ?? null} busy={off} />,
			warning: ask.failure,
			...(writing ? { escapes: false as const } : {}),
			no: { label: NOT_NOW, run: () => resolve("decline", NOT_NOW) },
			lasting: plan ? writing ? { label: "Undo changes", run: plan.undo, off } : { label: "Change", run: () => plan.change({ writing: true }), off } : null,
			main: { label: "Start", run: yes(plan?.start, "Start"), off: off || !plan?.start, chord: true },
		};
	}
	if (ask.uiKind === "form") {
		const connector = ask.connector ?? "";
		const form = at.form;
		return {
			icon: "plug",
			facts: ask.message ? [{ label: connectorFormFrom(connector), value: ask.message, stacked: true }] : [],
			lines: [connectorFormGoesTo(connector)],
			// A card waiting for another person shows what is asked, not the fields.
			body: form ? <ConnectorFormFields ask={ask} values={form.values} onChange={form.change} /> : undefined,
			escapes: false,
			// Saved as Decline, which the steps read as a no, as on the connector's question.
			no: { label: NOT_NOW, run: () => resolve("decline", CARD_DECLINE) },
			lasting: null,
			// The values go once; the server's reply closes the card or puts a line under each field that doesn't fit.
			main: form ? { label: isOneChoice(ask.fields ?? []) ? FORM_ANSWER : FORM_SEND, run: yes({ values: formSent(ask.fields ?? [], form.values) }, FORM_SEND), off, chord: false } : null,
		};
	}
	if (ask.uiKind === "connector" && ask.page) {
		const { kind, asks, shows, before, wrote, again, earlier, missing } = ask.page;
		const allow = pageAskYes(kind, ask.title, shows) ?? SITE_ALLOW_ONCE;
		return {
			icon: "globe",
			facts: [
				...(again ? [{ label: PAGE_ASK_AGAIN, value: <strong>{said(pageAskAgainLine(clockAgo(again)))}</strong> }] : []),
				...(earlier ? [{ label: PAGE_ASK_EARLIER, value: said(pageAskEarlierLine(clockAgo(earlier))) }] : []),
				...(asks ? [{ label: PAGE_ASK_PAGE_SAYS, value: asks }] : []),
				...(before ? [{ label: PAGE_ASK_PAGE_BEFORE, value: <span className="ask-sent">{before}</span> }] : []),
				...(shows ? [{ label: PAGE_ASK_PAGE_SHOWS, value: <span className="ask-sent">{shows}</span> }] : []),
				...(shows && ask.sent === NO_DETAILS ? [] : [{ label: pageAskSentLabel(kind), value: <span className="ask-sent">{sentLines(ask.sent ?? "")}</span> }]),
				...(wrote ? [{ label: PAGE_ASK_YOU_WROTE, value: <strong>{wroteInstead(wrote)}</strong> }] : []),
			],
			lines: [],
			missing: missing && pageAskMissingLine(missing),
			answerLines: missing ? undefined : pageAskReachLines(kind, ask.lasting === true),
			warning: ask.failure,
			no: { label: NOT_NOW, run: () => resolve("decline", CARD_DECLINE) },
			lasting: ask.lasting ? { label: SITE_ALLOW_ROOM, run: yes("room", SITE_ALLOW_ROOM), off } : null,
			// Not in a long job, whose panel gives no way to the page.
			...(missing && roomAsks && !at.ofJob ? { mine: { label: PAGE_ASK_MINE, run: () => {
				yes("mine", PAGE_ASK_MINE)();
				if (!roomAsks.browserBeside) roomAsks.openWorkspace();
			}, off } } : {}),
			// Paying, deleting and publishing take a click: the chord is too easily pressed while typing.
			main: { label: allow, run: yes("once", SITE_ALLOW_ONCE), off, chord: kind === "send" || kind === "type" },
		};
	}
	if (ask.uiKind === "connector") {
		const tool = connectorApprovalTool(ask.title, ask.connector ?? "");
		const always = CONNECTOR_CHOICE_WORDS.allow;
		const everyday = ask.parts ? everydayAnswer(ask.title) : null;
		const { mail } = at;
		const writing = !!mail?.draft;
		// Under what is sent, right above the answers and never scrolled away.
		const goes = [everyday?.line, ...(ask.parts ?? []).filter(saysHowItGoes).map(({ words }) => words)].filter((line) => line !== undefined).map(said).join(" ");
		const foot = [...(goes ? [goes] : []), ...(ask.lasting && tool ? [connectorAlwaysAllowLine(tool, ask.connector ?? "")] : [])];
		return {
			icon: !everyday ? "plug" : /mail|draft/i.test(ask.title) ? "mail" : /event|invitation/i.test(ask.title) ? "calendar" : "plug",
			// By the connector's own marks: none for a tool it marks read-only, the softer line for one it marks as not destructive.
			lead: everyday || ask.readOnly ? undefined : ask.destructive === false ? connectorChangeLine(ask.connector ?? "") : connectorRiskLine(ask.connector ?? ""),
			// Whole, in the fact's scrolling box: the answers and what Always allow reaches stay in view below it.
			facts: ask.parts ? [] : [{ label: CONNECTOR_SENT_LABEL, value: <code>{ask.sent ?? ""}</code>, stacked: true }],
			pinned: ask.parts && <><AnotherQuestion ask={ask} /><EverydayWho parts={ask.parts} /><WrittenMeanwhile since={ask.since} /></>,
			body: ask.parts && (mail && writing ? <WordFields edit={mail} parts={ask.parts} busy={off} problem={ask.failure && said(ask.failure)} /> : <EverydayCall parts={ask.parts.filter((part) => !saysHowItGoes(part))} changed={ask.changed} onChange={off ? undefined : mail?.begin} onLeaveOut={off ? undefined : mail?.leaveOut} />),
			...(writing ? { escapes: false as const } : {}),
			lines: [],
			// How far Always allow reaches, wherever it is offered: never on a phone, whose yes is for this time.
			answerLines: foot.length > 0 ? foot : undefined,
			warning: writing ? undefined : ask.failure ?? (ask.mayBeDone ? connectorAgainLine(ask.connector ?? "") : undefined),
			// Saved as Decline, which the step's row reads as a no, as on the site question.
			no: { label: NOT_NOW, run: () => resolve("decline", CARD_DECLINE) },
			lasting: ask.lasting ? { label: always, run: yes("room", always), off } : null,
			// After another mail to the same people a yes takes a click, and says that it goes all the same.
			main: { label: everyday ? (ask.since || ask.mayBeDone ? capital(t("{yes} anyway", { yes: small(said(everyday.yes)) })) : everyday.yes) : SITE_ALLOW_ONCE, run: yes(ask.stamp ? yesOn(ask.stamp) : "once", SITE_ALLOW_ONCE), off: off || writing, chord: !ask.since && !ask.mayBeDone },
		};
	}
	// The question before a picture (pictures/make-picture-tool.ts): its words, what it costs, and who gets them.
	if (ask.picture) {
		return {
			icon: "picture",
			facts: [{ label: PICTURE_FACT, value: ask.detail, stacked: true }],
			lines: [...ask.picture, ...(ask.lasting ? [PICTURE_ROOM_LINE] : [])],
			warning: ask.failure,
			no: { label: NOT_NOW, run: () => resolve("decline", CARD_DECLINE) },
			lasting: ask.lasting ? { label: SITE_ALLOW_ROOM, run: yes("room", SITE_ALLOW_ROOM), off } : null,
			main: { label: SITE_ALLOW_ONCE, run: yes("once", SITE_ALLOW_ONCE), off, chord: true },
		};
	}
	// A web search that would take private words along (search-asks.ts): a site's question, with the search in place of an address.
	if (ask.uiKind === "site" && ask.detail !== undefined) {
		return {
			icon: "globe",
			facts: [{ label: SEARCH_FACT, value: <code>{ask.detail}</code> }],
			lines: at.ofJob ? [JOB_SEARCH_ONCE_LINE] : [SEARCH_ONCE_LINE, ...(ask.lasting ? [SEARCH_ROOM_LINE] : [])],
			warning: ask.failure,
			no: { label: NOT_NOW, run: () => resolve("decline", CARD_DECLINE) },
			lasting: ask.lasting ? { label: SITE_ALLOW_ROOM, run: yes("room", SITE_ALLOW_ROOM), off } : null,
			main: { label: SITE_ALLOW_ONCE, run: yes("once", SITE_ALLOW_ONCE), off, chord: true },
		};
	}
	const page = ask.address !== undefined;
	const addresses = ask.address?.split("\n") ?? [];
	const told = page ? wordsTold(ask.title) : [];
	const all = addresses.length > 1 ? [PAGES_CARD_LINE, PAGES_CARD_ONCE_LINE, ...(ask.lasting ? [PAGE_CARD_ROOM_LINE] : [])] : page ? pageCardLines(ask.lasting === true, at.sharedServer) : [SITE_CARD_RISK_LINE];
	// A question that names the private words needs no line that says to look for some.
	const lines = told.length > 0 ? all.filter((line) => line !== PAGE_CARD_LINE && line !== PAGES_CARD_LINE) : all;
	const once = at.ofJob ? lines.findIndex((line) => line === PAGE_CARD_ONCE_LINE || line === PAGES_CARD_ONCE_LINE) : -1;
	if (once >= 0) lines[once] = JOB_PAGES_ONCE_LINE;
	const facts = page ? [{ label: addresses.length > 1 ? ADDRESSES : ADDRESS, value: addresses.map((address) => <AskedAddress key={address} address={address} told={told} />) }] : at.runningCommand ? [{ label: RUNNING_NOW, value: <code>{at.runningCommand}</code> }] : [];
	return {
		icon: "globe",
		facts,
		lines,
		warning: ask.failure,
		// Not now, as on the room's other questions; the answer is still saved as Decline, which the step's row reads as a no.
		no: { label: NOT_NOW, run: () => resolve("decline", CARD_DECLINE) },
		lasting: ask.lasting ? { label: SITE_ALLOW_ROOM, run: yes("room", SITE_ALLOW_ROOM), off } : null,
		main: { label: SITE_ALLOW_ONCE, run: yes("once", SITE_ALLOW_ONCE), off, chord: true },
	};
}

/** A card answered at once needs no age: it shows once the card has waited this long. */
const ASKED_SHOWS_AFTER_MS = 60_000;

/** How long a card has waited, "Asked 3 hours ago", kept current: null for its first minute, or for a card the server sent no time for. */
export function useAskedLine(ask: ApprovalItem): string | null {
	// The tick only draws it again; the clock is read as it draws, so the panel and the steps, drawn together, say the same.
	useNow(ask.askedAt !== undefined);
	const now = Date.now();
	return ask.askedAt === undefined || now - ask.askedAt < ASKED_SHOWS_AFTER_MS ? null : said(askedAgo(formatRelativeTime(ask.askedAt, now)));
}

/** An asked line as drawn, with the date and time on hover. */
export function AskedTime({ at, line, className }: { at: number; line: string; className: string }) {
	return <time className={className} dateTime={new Date(at).toISOString()} title={formatAbsoluteTime(at)}>{line}</time>;
}

/** The card's asked line; nothing while `useAskedLine` gives none. */
export function AskedAt({ ask, className }: { ask: ApprovalItem; className: string }) {
	const line = useAskedLine(ask);
	return line === null || ask.askedAt === undefined ? null : <AskedTime at={ask.askedAt} line={line} className={className} />;
}

/** A line under a question. One that says how far an answer reaches begins with that answer's button, set apart so the eye finds it from the button. */
function QuestionLine({ line, answers }: { line: string; answers: ReadonlyArray<Answer | null> }) {
	// A translation that doesn't begin with the button's words is a plain line.
	const button = [said(SITE_ALLOW_ONCE), said(SITE_ALLOW_ROOM), ...answers.map((answer) => answer?.label)].find((label) => label !== undefined && line.startsWith(`${label}:`));
	return button ? <p className="ask-line ask-reach"><b>{button}</b>{line.slice(button.length)}</p> : <p className="ask-line">{line}</p>;
}

/**
 * A question's words as the panel draws them: its title, then what it shows of
 * it. `factAnswer` draws a fact's own answer; without it the fact shows none.
 */
export function QuestionWords({ ask, question, factAnswer }: { ask: ApprovalItem; question: PanelQuestion; factAnswer?: (answer: Answer) => ReactNode }) {
	return (
		<>
			<p className="ask-title"><WorkIcon name={question.icon} /><span>{question.title ?? questionTitle(ask.title)}</span></p>
			<AskedAt ask={ask} className="ask-line ask-asked" />
			{question.pinned}
			{(question.lead || question.command !== undefined || question.facts.length > 0 || question.lines.length > 0 || question.risk || question.warning || question.body) && (
				// Only the facts scroll, between the question and its answers; a fade at each end that hides words says more are there.
				<div className="ask-panel-in">
					<span className="ask-fade" data-end="top" aria-hidden="true" />
					<div className="ask-words">
						{question.lead && <p className="ask-line">{question.lead}</p>}
						{/* Text, never Markdown, with every hidden character already written out by the server; a keyboard reaches it to scroll it. */}
						{question.command !== undefined && <pre key={ask.requestId} className="ask-command" tabIndex={0} aria-label="The full command">{question.command}</pre>}
						{/* What the yes gives sits right under the command, before the model's reason, so no reason pushes it out of view. */}
						{question.command !== undefined && question.risk && <p className="ask-line ask-risk">{question.risk}</p>}
						{question.facts.length > 0 && (
							<dl className="ask-facts">
								{question.facts.map((fact) => (
									<div key={fact.label} className={fact.action && factAnswer ? "ask-fact ask-fact-with-answer" : fact.stacked ? "ask-fact ask-fact-stacked" : "ask-fact"}>
										<dt>{fact.label}</dt>
										<dd>{fact.value}</dd>
										{fact.action && factAnswer?.(fact.action)}
									</div>
								))}
							</dl>
						)}
						{question.lines.map((line) => <QuestionLine key={line} line={line} answers={[question.lasting, question.main]} />)}
						{question.command === undefined && question.risk && <p className="ask-line ask-risk">{question.risk}</p>}
						{question.warning && <p className="ask-line ask-warning" role="status">{question.warning}</p>}
						{question.body}
					</div>
					<span className="ask-fade" data-end="bottom" aria-hidden="true" />
				</div>
			)}
			{question.missing && <p className="ask-line ask-missing">{question.missing}</p>}
			{question.answerLines && <div className="ask-answer-line">{question.answerLines.map((line) => <QuestionLine key={line} line={line} answers={[question.lasting, question.main]} />)}</div>}
		</>
	);
}

/** Whether these answers take a press yet, and what a press does. */
interface Pressed { awake: boolean; press: (answer: Answer) => () => void }

/**
 * A question's answers, for the panel and for a long job's question (room-jobs.tsx): the no at the left, the yes for this
 * time at the right edge, and the lasting one beside it. `keys`: only where the keys answer it, so no hint names a key that
 * does nothing; `chord` says whether Cmd/Ctrl+Enter would answer now.
 */
export function AskAnswers({ question: { no, lasting, mine, main, escapes }, no: noPressed, yes, mainRef, keys, onEnterOnYes }: { question: PanelQuestion; no: Pressed; yes: Pressed; mainRef?: RefObject<HTMLButtonElement>; keys?: { chord: boolean }; /** Enter was pressed on this yes, which takes a click or Space: the place to say so. */ onEnterOnYes: (label: string) => void }) {
	const enterOn = (answer: Answer) => (event: ReactKeyboardEvent<HTMLButtonElement>) => { if (refuseEnter(event)) onEnterOnYes(answer.label); };
	return (
		<div className="ask-actions">
			{no && (
				<button type="button" className="rs-btn rs-btn-sm" aria-disabled={!noPressed.awake || !!no.off} disabled={!!no.off} onClick={noPressed.press(no)}>
					{keys && escapes !== false ? (
						<span className="ask-key-slot ask-esc-slot">
							<span className="ask-key-with">{no.label}<kbd className="ask-esc">Esc</kbd></span>
							<span className="ask-key-alone">{no.label}</span>
						</span>
					) : no.label}
				</button>
			)}
			<span className="ask-actions-end">
				{lasting && <button type="button" className="rs-btn rs-btn-sm" aria-disabled={!yes.awake || !!lasting.off} disabled={!!lasting.off} onKeyDown={enterOn(lasting)} onClick={yes.press(lasting)}>{lasting.label}</button>}
				{main && (
					<button type="button" ref={mainRef} className={`rs-btn rs-btn-sm${mine ? "" : " rs-btn-primary"}`} aria-disabled={!yes.awake || !!main.off} disabled={!!main.off} data-awake={yes.awake ? "1" : "0"} onKeyDown={enterOn(main)} onClick={yes.press(main)}>
						{/* The words with the hint always set the width, so the answers never shift under the pointer. While the chord is the box's Send now, the words alone show centred in that width. During the pause the answers look not ready (01-base.css), so a press too early is no riddle; while it is off, the chord answers nothing and its hint goes. */}
						{keys && main.chord ? (
							<span className="ask-key-slot ask-chord-slot" data-on={keys.chord ? "1" : "0"}>
								<span className="ask-key-with">{main.label}<kbd className="ask-chord">{chordEnter()}</kbd></span>
								<span className="ask-key-alone">{main.label}</span>
							</span>
						) : main.label}
					</button>
				)}
				{mine && <button type="button" className="rs-btn rs-btn-sm rs-btn-primary" aria-disabled={!yes.awake || !!mine.off} disabled={!!mine.off} onKeyDown={enterOn(mine)} onClick={yes.press(mine)}>{mine.label}</button>}
			</span>
		</div>
	);
}

/**
 * A question in another person's answer, on a page that can't answer it: the
 * panel's own card for its kind, greyed, with whom it waits for (`line`) where
 * its answers would be. What it shows is what the computer that answers it is
 * shown; none of its answers is drawn.
 */
export function WaitingAskCard({ ask, line }: { ask: ApprovalItem; line: string }) {
	const { sharedServer } = useRemoteClientContext();
	const question = panelQuestion(ask, { remote: false, sharedServer, roomAsks: null, runningCommand: null, runReady: false, onResolve: () => undefined });
	return (
		<div className="ask-waiting">
			<QuestionWords ask={ask} question={question} />
			<p className="ask-waiting-line" role="status">{line}</p>
		</div>
	);
}

/**
 * The pause before an answer takes a press: it starts when `key` changes and,
 * with `onFocus`, again whenever the window comes to the front, which is also
 * how the page sees the folder window close. `awake` marks the answer for
 * assistive tech and the smokes; `awakeNow` is what a press asks.
 *
 * A press during the pause was meant for the question before, and the hand may
 * go on: `tooSoon` begins the pause again, longer, so that somebody who keeps
 * pressing one spot never presses a yes they haven't read.
 */
function usePause(key: string | null, onFocus: boolean): { awake: boolean; awakeNow: () => boolean; tooSoon: () => void } {
	const again = useRef(() => {});
	const wakeAt = useRef(Number.POSITIVE_INFINITY);
	const [awake, setAwake] = useState(false);
	// Before paint, so no frame shows the new question as awake.
	useLayoutEffect(() => {
		if (key === null) return;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const wait = (ms: number) => {
			wakeAt.current = Date.now() + ms;
			setAwake(false);
			clearTimeout(timer);
			timer = setTimeout(() => setAwake(true), ms);
		};
		const pause = () => wait(PAUSE_MS);
		again.current = () => wait(STILL_PRESSING_MS);
		const onVisible = () => {
			if (document.visibilityState === "visible") pause();
		};
		pause();
		if (!onFocus) return () => clearTimeout(timer);
		// Focus back from one of the page's own frames (a preview) pauses too: the page can't tell it from coming back from another window.
		window.addEventListener("focus", pause);
		document.addEventListener("visibilitychange", onVisible);
		return () => {
			clearTimeout(timer);
			window.removeEventListener("focus", pause);
			document.removeEventListener("visibilitychange", onVisible);
		};
	}, [key, onFocus]);
	return { awake, awakeNow: () => key !== null && Date.now() >= wakeAt.current, tooSoon: () => again.current() };
}

const GATE_CHECK_MS = 100;

/**
 * Whether Run once may be pressed: the button has stayed where it is for the
 * delay. A question that moves goes back to waiting, so nothing can slide a
 * live button under the pointer. `key`: the question shown, or null when it
 * isn't one to run; a new one starts over.
 */
function useRunReady(key: string | null, button: RefObject<HTMLElement | null>): boolean {
	const [ready, setReady] = useState<{ key: string | null; ready: boolean }>({ key: null, ready: false });
	useEffect(() => {
		if (key === null) return;
		let lastTop: number | null = null;
		let stillSince = Date.now();
		const check = () => {
			const run = button.current;
			if (!run) return;
			const top = run.getBoundingClientRect().top;
			if (top !== lastTop) {
				lastTop = top;
				stillSince = Date.now();
			}
			const now = Date.now() - stillSince >= OUTSIDE_RUN_DELAY_MS;
			setReady((was) => (was.key === key && was.ready === now ? was : { key, ready: now }));
		};
		check();
		const timer = setInterval(check, GATE_CHECK_MS);
		return () => clearInterval(timer);
	}, [key, button]);
	// Before its first check a new question's Run once is off: no frame shows the last one's ready.
	return ready.key === key && ready.ready;
}

/**
 * The room's question, docked right above the message box: the oldest open
 * question, one at a time, with a line for how many more wait. A question
 * that arrives while one shows changes only that line. It takes no focus;
 * Escape is its no, and Cmd/Ctrl+Enter its Allow this time or Run once while
 * the box is empty and nothing is queued. Plain Enter gives no yes.
 * `asks`: the open questions of the panel's kinds asked on this connection, in
 * the order they came; `queued`: a message waits to be sent; `runningCommand`:
 * the newest command still running, as shown.
 */
export function AskPanel({ asks, roomName, queued, runningCommand, ofJob, onResolve }: { asks: ApprovalItem[]; roomName: string; queued: boolean; runningCommand: string | null; /** A long job asks, not the room's answer. */ ofJob?: boolean; onResolve: Resolve }) {
	const { remote, sharedServer } = useRemoteClientContext();
	const roomAsks = useContext(RoomAsksContext);
	const files = useContext(OpenRoomFile);
	const boxEmpty = useComposerEmpty();
	const shownId = useRef<string | null>(null);
	const shown = asks.find((ask) => ask.requestId === shownId.current) ?? asks[0] ?? null;
	shownId.current = shown?.requestId ?? null;
	const mainRef = useRef<HTMLButtonElement>(null);
	const runReady = useRunReady(shown?.uiKind === "outside" && !remote ? shown.requestId : null, mainRef);
	const form = useFormDraft(shown);
	const mail = useMailEdit(roomAsks && shown, (words) => roomAsks?.press(shown!.requestId, { words }));
	const plan = usePlanEdit(shown);
	const question = shown ? panelQuestion(shown, { remote, sharedServer, roomAsks, runningCommand, runReady, ofJob, onResolve, form, mail, plan }) : null;
	// For a yes, every frame the server sends for the card starts the pause again: the card came back, or changed under the pointer.
	const { awake, awakeNow, tooSoon } = usePause(shown ? `${shown.requestId}\n${shown.shownAt ?? shown.openedAt ?? ""}` : null, true);
	// Not now and Escape wait only when a question newly shows here, the first one or the next in an answered one's place: a no gives nothing away.
	const { awake: noAwake, awakeNow: noAwakeNow } = usePause(shown?.requestId ?? null, false);
	const touch = isTouchScreen();
	const main = question?.main ?? null;
	const chordTaken = () => !!main?.chord && boxEmpty && !queued;
	const chordAnswers = () => chordTaken() && !main?.off && awakeNow();

	// The next question starts from its top: a panel scrolled down to the last one's Not now would hide it.
	const panelRef = useRef<HTMLElement | null>(null);
	const standsRef = useAskStands("panel", panelRef);
	useLayoutEffect(() => {
		const panel = panelRef.current;
		if (!panel) return;
		panel.scrollTop = 0;
		const words = panel.querySelector(".ask-panel-in");
		if (words) words.scrollTop = 0;
	}, [shown?.requestId]);

	// A screen reader hears each new question once, in the notification's words, and a folder the panel comes to show as a new question with that folder.
	const [heard, setHeard] = useState("");
	const heardFolder = shown?.suggested && ("named" in shown.suggested ? shown.suggested.named : shown.suggested.name);
	useEffect(() => {
		setHeard(shown ? `${said(roomNeedsAnswer(roomName))}: ${questionTitle(shown.title)}${heardFolder ? ` ${said(FOLDER_PANE_TITLE)}: ${heardFolder}` : ""}` : "");
	}, [shown?.requestId, heardFolder]);

	// Said once a person presses Enter alone, and gone with the question.
	// `on`: the yes it was pressed on. `escape`: an Escape that came too soon for this question to have been read. `early`: the keys of its yes, just as soon.
	const [keysFor, setKeysFor] = useState<{ id: string; on?: string; escape?: true; early?: true } | null>(null);
	const told = keysFor && keysFor.id === shown?.requestId ? keysFor : null;
	const keysLine = !told || !question?.no || touch ? null
		: told.escape ? `Esc again is “${question.no.label}”.`
		: told.early ? PRESSED_EARLY
		: told.on !== undefined ? enterOnYesLine(told.on)
		: answerKeysLine(question.no.label, main?.chord && !queued ? { label: main.label, keys: chordEnter() } : null, question.escapes !== false);

	/** The keys came before the question could be read: they answer nothing, and it says so. */
	const sayEarly = (): boolean => {
		if (!shown || !chordTaken() || main?.off || awakeNow()) return false;
		setKeysFor({ id: shown.requestId, early: true });
		return true;
	};

	const coveredAt = useRef(0);
	// What covers it may close without a key that comes by here: a press on Settings' cross.
	useEffect(() => {
		if (!shown) return;
		// A panel just taken away with its answered question isn't covered: the next question's Escape would be held back for it.
		const timer = setInterval(() => { if (panelRef.current && !inSight(panelRef.current)) coveredAt.current = Date.now(); }, LOOK_MS);
		return () => clearInterval(timer);
	}, [shown?.requestId]);
	useLayoutEffect(() => {
		// Nor does any key answer a question the person can't see, or had no time to: the press that took away what covered it is often a double one.
		const covered = () => {
			if (inSight(panelRef.current)) return false;
			coveredAt.current = Date.now();
			return true;
		};
		const justUncovered = () => Date.now() - coveredAt.current < PAUSE_MS;
		// A held-down key's repeats answer nothing: only a fresh press does.
		const keys = {
			chord: (repeat: boolean) => {
				if (covered()) return false;
				if (repeat || justUncovered()) return chordTaken();
				if (!main || !chordAnswers()) {
					sayEarly();
					return false;
				}
				main.run();
				return true;
			},
			escape: (repeat: boolean) => {
				if (!question?.no || covered()) return false;
				if (closeFileOfCard(files)) {
					coveredAt.current = Date.now();
					return true;
				}
				// Taken, so it stops nothing either.
				if (question.escapes === false) return true;
				if (repeat || justUncovered() || !noAwakeNow()) return true;
				// It came while something covered it: this Escape was still for that, and says what the next one does.
				if (Date.now() - coveredAt.current < READ_MS && !told?.escape) setKeysFor({ id: shown!.requestId, escape: true });
				else question.no.run();
				return true;
			},
			enter: () => {
				if (!shown || !question?.no || covered()) return false;
				setKeysFor({ id: shown.requestId });
				return true;
			},
		};
		if (!shown) return;
		const by = ofJob ? "job" : "room";
		shownBy[by] = keys;
		return () => {
			if (shownBy[by] === keys) shownBy[by] = null;
		};
	});

	const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
		if (event.key === "Escape" && question?.no) {
			event.preventDefault();
			event.stopPropagation();
			if (closeFileOfCard(files)) coveredAt.current = Date.now();
			else if (question.escapes !== false && noAwakeNow() && !event.repeat && Date.now() - coveredAt.current >= PAUSE_MS) question.no.run();
			return;
		}
		// The chord never presses the focused button: it answers Allow this time or Run once, or it is the box's Send now.
		if (event.key === "Enter" && chordHeld(event.nativeEvent) && !event.shiftKey && !event.altKey) {
			event.preventDefault();
			event.stopPropagation();
			if (event.repeat && chordTaken()) return;
			if (main && chordAnswers()) main.run();
			else if (sayEarly()) return;
			else if (!boxEmpty || queued) boxChord?.();
		}
	};

	// Every answer waits out its pause, so a second click meant for the question before lands on nothing.
	const press = (answer: Answer, ready = awakeNow) => () => {
		if (answer.off) return;
		if (ready()) answer.run();
		else if (ready === awakeNow) tooSoon();
	};

	return (
		<>
			<p className="sr-only" aria-live="polite">{heard}</p>
			{shown && question && (
				<section ref={standsRef} className="ask-panel" aria-label={said(ASK_PANEL_NAME)} data-box-empty={boxEmpty ? "1" : "0"} onKeyDown={onKeyDown}>
					<QuestionWords ask={shown} question={question} factAnswer={(answer) => <button type="button" className="rs-btn rs-btn-quiet rs-btn-sm" aria-disabled={!awake || !!answer.off} disabled={!!answer.off} onKeyDown={(event) => { if (refuseEnter(event)) setKeysFor({ id: shown.requestId, on: answer.label }); }} onClick={press(answer)}>{answer.label}</button>} />
					{question.no && (
						<AskAnswers question={question} no={{ awake: noAwake, press: (answer) => press(answer, noAwakeNow) }} yes={{ awake, press }} mainRef={mainRef} keys={touch ? undefined : { chord: boxEmpty && !queued && !main?.off }} onEnterOnYes={(on) => setKeysFor({ id: shown.requestId, on })} />
					)}
					{keysLine && <p className="ask-more" role="status">{keysLine}</p>}
					{asks.length > 1 && <p className="ask-more">{said(moreQuestionsLine(asks.length - 1))}</p>}
				</section>
			)}
		</>
	);
}
