/**
 * What the box's cards say, and how a command is drawn on the outside card. No
 * imports but types: the page reads this file too, so the server and the page can't differ.
 */

import type { LinuxMiss } from "../room-linux/linux-shapes.js";

export const RUN_OUTSIDE_BOX_TOOL_NAME = "run_outside_box";

export const SITE_CARD_RISK_LINE = "Anything commands can read in this room could be sent there.";
export const SITE_ALLOW_ONCE = "Allow this time";
export const SITE_ALLOW_ROOM = "Allow for this room";
export const CARD_DECLINE = "Decline";
export const WAITING_AT_COMPUTER = "Waiting at the computer";
/** Where a device that can only view shows a card: drawn waiting, with no answers. */
export const CANT_ANSWER_ON_DEVICE = "You can't answer from this device.";
/** How long a card has waited, from the page's "3 hours ago". */
export const askedAgo = (ago: string): string => `Asked ${ago}`;
/** A step whose card still waited when exxperts closed: the stop declined it, and nothing was done. */
export const CLOSED_WHILE_WAITING = "Not done: exxperts closed while this waited for your answer.";
export const OUTSIDE_CARD_LINE = "This runs outside this room, with all your rights.";
export const OUTSIDE_RUN_ONCE = "Run once";
export const OUTSIDE_REASON_LABEL = "The model's reason, in its own words:";
/** "Run this command?" names the folder its command runs in under this label. */
export const RUNS_IN = "Runs in";
/** The one line a person and the model read when the box didn't start. A command never runs bare instead. */
export const BOX_FAULT_SENTENCE = "Commands can't run because this room's protection didn't start. Try restarting exxperts. If that doesn't help, check for an update.";

/** What the model reads when the box refuses a place no yes can open, such as the person's keys or a local address, so it doesn't send the person to the way out for it. "Just to get at it": a task that needs the person's own login, as git push over SSH, is still the way out's. A clause, for the end of a refusal. */
export const CLOSED_ON_PURPOSE = `this room keeps it closed on purpose and no yes opens it, so don't offer ${RUN_OUTSIDE_BOX_TOOL_NAME} just to get at it unless the person asks`;

/**
 * A room's mode for its commands, by the names the person sees (MODE_NAMES): a protected room on Auto opens public
 * websites too, one on Semi asks for those, and one on Asks asks for its commands as well. The stored words are older
 * (persistent-room-bash-settings.ts). Without protection there is no Semi. The settings route says it as `autoApprove`
 * for any mode but Ask, and `opensSites` where a protected room opens public websites, in whichever mode.
 */
export type CommandMode = "ask" | "semi" | "auto";
export const MODE_NAMES: Record<CommandMode, string> = { ask: "Asks", semi: "Semi", auto: "Auto" };
/** The mode a read of the room's settings names, in the protection it was read in. */
export const commandModeOf = (settings: { autoApprove: boolean; opensSites?: boolean }, roomProtected: boolean): CommandMode =>
	!settings.autoApprove ? "ask" : roomProtected && settings.opensSites !== true ? "semi" : "auto";

/** What the model reads when a room that opens public websites refused a site whose name leads to the person's own network. A clause, for the end of a refusal; it names the choice as the person sees it, never where it is. */
export const FREE_PRIVATE_REFUSAL = `this site is on the person's own network, and a room that opens public websites by itself reaches public websites only; set to ask first, it can reach this site after their yes`;

// "A command": the app can't tell which command reached for the site.
export const siteCardQuestion = (host: string): string => `A command wants to reach ${host}.`;
/** The site question's row with the command running when it asks: the newest one, which may not be the one that reached for the site. */
export const RUNNING_NOW = "Running now";
/** The page question's row with the whole address. */
export const ADDRESS = "Address";
export const ADDRESSES = "Addresses";
// The room's web reader asks before it opens an address the person didn't give.
export const pageCardQuestion = (host: string): string => `Open a page on ${host}?`;
/** A page the person had allowed answered with this address on another site: said, so it doesn't look like a question they have answered already. */
export const sentOnCardQuestion = (from: string, host: string): string => `${from.replace(/^www\./, "")} sends you on to ${host}. Open it?`;
export const PAGE_CARD_LINE = "The room chose this address, not you. Check that nothing private is written in it.";
/** The question before a site or a search engine is told something of the person's, short enough to be read whole (../carried-question.ts). */
export const tellQuestion = (whom: string, words: string, from: string): string => `Tell ${whom} ${words} from ${from}?`;
/** The words such a question names, or none where it is another question: it says itself what is private, and the address shows where. */
export const wordsTold = (title: string): string[] => (/^Tell .+ from .+\?$/s.test(title) ? [...title.matchAll(/“([^”]+)”/g)].map(([, word]) => word) : []);
// Several addresses a room opens at once are one question, with every address in it.
export const pagesCardQuestion = (hosts: readonly string[]): string => {
	const sites = new Set(hosts);
	return `Open ${hosts.length} pages on ${sites.size === 1 ? hosts[0] : `${sites.size} sites`}?`;
};
export const PAGES_CARD_LINE = "The room chose these addresses, not you. Check that nothing private is written in them.";
export const PAGES_CARD_ONCE_LINE = `${SITE_ALLOW_ONCE}: these sites, until this answer ends.`;
/** On the question before a web search takes private words along (search-asks.ts). */
export const SEARCH_FACT = "The search";
export const SEARCH_ONCE_LINE = `${SITE_ALLOW_ONCE}: searches with these words, in this chat.`;
export const SEARCH_ROOM_LINE = `${SITE_ALLOW_ROOM}: every search, always, also the AI company's own. You can take it back in Room settings.`;
/** The same yes in a long job (room-jobs/), which holds for as long as the job works. */
export const JOB_SEARCH_ONCE_LINE = `${SITE_ALLOW_ONCE}: searches with these words, until this job is done.`;
export const JOB_PAGES_ONCE_LINE = `${SITE_ALLOW_ONCE}: until this job is done.`;
/** Under the page card's line where Allow for this room is offered: that yes goes on the list commands read too. */
export const PAGE_CARD_ROOM_LINE = `${SITE_ALLOW_ROOM}: always, for its commands too. You can take it back in Room settings.`;
/** Under the page card's line, but not on a shared server: a yes this time covers the site's other pages until the answer ends. */
export const PAGE_CARD_ONCE_LINE = `${SITE_ALLOW_ONCE}: this site, until this answer ends.`;
/** The page card's lines: under the first, one for each yes it offers, which begins with that button's own name. A shared server's yes opens that one page, and its rooms run no commands. */
export const pageCardLines = (lasting: boolean, sharedServer: boolean): string[] =>
	sharedServer ? [PAGE_CARD_LINE] : [PAGE_CARD_LINE, PAGE_CARD_ONCE_LINE, ...(lasting ? [PAGE_CARD_ROOM_LINE] : [])];

/** What the model reads when a page needed a yes and nobody was there to give it; the step row says it as a page not opened. */
export const NOBODY_TO_OPEN_PAGE = "Nobody is here to allow this address, so it was not opened. An address the person gave or a search result opens without them.";
export const PAGE_DECLINED = "The person declined opening this address.";
/** The address a page card shows for a `fetch_url` call's url: its fragment cut, as the web reader judges it, and hidden characters written out. Null for what isn't an address. */
export function pageCardAddress(raw: string): string | null {
	try {
		const url = new URL(raw.trim());
		url.hash = "";
		return commandAsShown(url.toString());
	} catch {
		return null;
	}
}

/** What the model reads about git in the box, in the standing line and in the line for a refused change in the room: a commit or a clone needs the way out. */
export const BOX_GIT_CLAUSE = `commands can read git's own folders but can't change them or make a new repository, so a commit, a clone or git init needs ${RUN_OUTSIDE_BOX_TOOL_NAME}`;

/** The room's list as the model reads it, beside the box's line. */
export type AlsoAllowedForModel = { folders: readonly { path: string; access: string }[]; sites: readonly { host: string; port: number }[] };

/** The same where the room's commands run in its own Linux computer (../room-linux/). */
export const LINUX_COMPUTER_FAULT_SENTENCE = "Commands can't run because this room's Linux computer didn't start. Try again. If that doesn't help, the person can let this room work on their own computer again: Room settings, What it may do, Where it works.";

/** In the box's line for the model, on a Mac and on Windows: the person answers the app's questions, which the model never sees. */
export const ALLOW_WHEN_ASKED = "The person can allow a folder or a site when the app asks them.";
/** The same in a room on Auto, where no site asks. */
export const ALLOW_FOLDER_WHEN_ASKED = "The person can allow a folder when the app asks them.";

/** What the box's line says of sites, on a Mac and on Windows: a clause, after what commands can't do with files. Python's package site is `PACKAGE_SITES` in also-allowed.ts. */
export const boxSitesClause = (free: boolean): string =>
	free ? "and they reach public websites without the person's yes, but not this computer's own addresses, raw addresses or sites on the person's own network" : "and a site needs the person's yes, except Python's package site (pypi.org and files.pythonhosted.org)";

/** What the model reads each answer in a protected room on Auto, beside the box's line: the web reader's own rule. */
export const FREE_READER_LINE = "\n\nIn this room fetch_url opens a public address without asking the person. One you make up yourself asks them first where it carries words from their files, mail, notes or a command, so open search results and links as they stand, and leave out what the site needn't know. Addresses on this computer or on the person's own network stay closed.";
/** The same without protection, where nothing asks. */
export const UNASKED_READER_LINE = "\n\nIn this room fetch_url opens a public address without asking the person; addresses on this computer or on the person's own network stay closed.";

/**
 * The end of the box's line for the model: the room's list as it stands. An
 * empty list is said in words: a line that is just gone reads as nothing
 * changed, and the model went on naming a site the person had removed.
 */
export function alsoAllowedSentence(alsoAllowed: AlsoAllowedForModel): string {
	const places = [...alsoAllowed.folders.map((folder) => `${folder.path} (${folder.access === "write" ? "read and change" : "read"})`), ...alsoAllowed.sites.map((site) => `${site.host}:${site.port}`)];
	return ` Also allowed in this room: ${places.length ? places.join(", ") : "none"}.`;
}

/**
 * In the box's line for the model on a Mac, where each kind of file goes: a
 * command's TMPDIR is the turn's private temp, emptied when the turn ends,
 * which lies in the app's own data, so the file tools open only a long output
 * there, by its exact path, and refuse the rest (`ownTempRefusal` in
 * ../room-files.ts); the shared temp folders are closed,
 * and pip installs into the room's caches (boxEnvironment in box-rules.ts).
 */
export const BOX_FILE_HOMES_LINE = "Write what the person asked for, and any file you need to open with the file tools, into the room's folder. Helper scripts and other temporary files go under $TMPDIR, which only commands can open and which is emptied after this answer; /tmp is closed. A library you install with pip is kept for this room.";

/** The same on Linux, whose box is an empty disk with the room's places in it: /tmp is the private temp, and nothing outlives its command. */
export const LINUX_FILE_HOMES_LINE = "Write what the person asked for, and any file you need to open with the file tools, into the room's folder. Helper scripts and other temporary files go under $TMPDIR or /tmp, which only commands can open and which are emptied after this answer; anywhere else a write fails. A library you install with pip is kept for this room. A program a command leaves running ends with that command.";

/**
 * What the model is told each answer where the room's commands run in a Linux
 * computer of its own: everything in it is the room's, and only the folders are
 * the person's. The room's list is said as in the box's line.
 */
export function linuxComputerModelLine(alsoAllowed: AlsoAllowedForModel, free = false): string {
	return `\n\nCommands run in this room's own small Linux computer (Ubuntu 26.04), not on the person's: you are root there, and may install what the task needs with apt-get (run apt-get update first) or pip. What you install is kept for this room. The room's folder is the person's real one, at the same path; the other places you were given can only be read there unless they may be changed. Write what the person asked for, and any file you need to open with the file tools, into the room's folder; anything elsewhere stays in the Linux computer, where the file tools can't see it. Don't leave names other programs run things from, such as .git or .vscode, in the room's folder: they are renamed. Sites: ${free ? "public websites are reached without the person's yes" : "Ubuntu's and Python's package sites are open, and any other site needs the person's yes"}. A program left running stops between commands and ends with this answer.${alsoAllowedSentence(alsoAllowed)}`;
}

/**
 * What the model is told each answer: what the box refuses, and the room's list as
 * it stands. `asks`: the room's folder ask is offered, so a failure that may be
 * the box's sends the model to it first. `free`: the answer reaches public websites without asking.
 * `fileHomes`: where files go, which is Linux's own there.
 */
export function boxModelLine(alsoAllowed: AlsoAllowedForModel, asks: boolean, free = false, fileHomes = BOX_FILE_HOMES_LINE): string {
	const askFirst = asks ? ` If a command fails or gives nothing useful and may have touched a place outside the room's folder, call ${ASK_FOR_FOLDER_TOOL_NAME} for that place first.` : "";
	return `\n\nCommands run inside this room's protection: outside the room's folder they can't change files, they can't read the person's other files or keys, ${BOX_GIT_CLAUSE}, ${boxSitesClause(free)}, so a command that fails oddly may have been refused. ${fileHomes} ${free ? ALLOW_FOLDER_WHEN_ASKED : ALLOW_WHEN_ASKED}${askFirst}${alsoAllowedSentence(alsoAllowed)}`;
}

/** Where the room's folder ask isn't offered (a phone, nobody there), nothing waits for the person: they ask again from the computer, where the ask is. */
export const ASK_AGAIN_FROM_COMPUTER = "the person can ask again from the computer and allow it there";

/**
 * What the model reads after a boxed command that prints the refusal's words
 * ("Operation not permitted" on a Mac, "Access is denied" on Windows), or that
 * exits non-zero or times out with no output at all: the box may have refused a
 * place. A failure that says why in other words gets none, nor one the command
 * chose itself (`choseItsEnd`). `asks`: the room's
 * folder ask is offered with someone there to answer it.
 */
export const boxRefusedLine = (asks: boolean): string =>
	`The room's protection may have refused a place outside the room's folder. ${asks ? `If this command needed one, call ${ASK_FOR_FOLDER_TOOL_NAME} with access read or change so the person can pick it, but never for a skill's folder, which no room can change.` : `If this command needed one, say which place it was: ${ASK_AGAIN_FROM_COMPUTER}.`}`;

/** An `exit` with a number as the command's last statement: after a `&&`, a `||` or a brace it hangs on what came before. */
const ENDS_ITSELF = /(?:^|[;\n])[ \t]*exit[ \t]+(\d+)[ \t]*;?\s*$/;
/** Ways to keep an error to itself, in a shell and in PowerShell: a refusal may stand behind the silence. */
const HIDES_ERRORS = /\/dev\/null|2>|&>|\$null|SilentlyContinue|Ignore\b/i;

/** Whether a command that failed with this number and no output only did what it says: its own last `exit`, with no error kept to itself. */
export const choseItsEnd = (command: string, exitCode: number): boolean =>
	Number(ENDS_ITSELF.exec(command)?.[1] ?? -1) === exitCode && !HIDES_ERRORS.test(command);

/** What the model reads, in place of `boxRefusedLine` for that refusal, after a Mac's boxed command was refused LibreOffice's start: no folder would open it. */
export const LIBREOFFICE_REFUSED_LINE = `LibreOffice can't start inside this room's protection. Go on without it and say what you couldn't check: don't ask to run it outside only to look at your own work. If the file the user asked for can't be made without it and you have ${RUN_OUTSIDE_BOX_TOOL_NAME}, ask for that program alone, on files in the room's folder.`;

/**
 * Who can let a room change a folder it can only read, when its file tool's write is refused there:
 * the folder ask now (`ask`), the person later from the computer, where the ask is (`ask-later`), or
 * only the person, outside the conversation (`tell`), since a room that asks nothing shows no card.
 */
export type ReadOnlyNext = "ask" | "ask-later" | "tell";

/** What follows a file tool's refused write into a folder the room can only read. */
export const readOnlyNextLine = (next: ReadOnlyNext): string =>
	next === "ask" ? `Call ${ASK_FOR_FOLDER_TOOL_NAME} with access change so the person can allow it.` : next === "ask-later" ? `Tell the person: ${ASK_AGAIN_FROM_COMPUTER}.` : "Tell the person.";

export const ASK_FOR_FOLDER_TOOL_NAME = "ask_for_folder";
export const ASK_FOR_COMMANDS_TOOL_NAME = "ask_for_commands";
export const ASK_FOR_COMPUTER_TOOL_NAME = "ask_for_computer";

/** What a folder ask asks for: the person's word for it on the card, `change`, is `write` on the room's list. */
export type FolderAskAccess = "read" | "write";
/** How long a yes on a folder card lasts: until the room finishes answering the current message, or on the room's list. */
/** `work`: the room works there from the end of this answer on. */
export type FolderLasts = "answer" | "room" | "work";

// The room asks for a folder.
/** The cards a room asks with, by their question kind: the turn waits on them across a move to another device, a phone sees them without the room's reason, only the computer answers, and their reason is never saved. */
export const ROOM_ASK_KINDS: ReadonlySet<string> = new Set(["folder", "commands", "computer"]);
export const ROOM_SAYS_LABEL = "The room says:";
export const NOT_NOW = "Not now";
export const ALLOW_THIS_TIME_PICK = "Allow this time";
export const ALLOW_FOR_ROOM_PICK = "Allow for this room";
/** The same two presses where the person wants the room to work in the folder. */
export const ONLY_THIS_TIME = "Only this time";
export const WORK_HERE = "Work here";
/** What the room could do in the folder it would work in, on that card. */
export interface WorkAsk { changes: boolean; commands: "off" | "asks" | "free" }
export const workAskTitle = (named: boolean): string => (named ? "Work in this folder?" : "Work in another folder?");
export function workAskLine({ changes, commands }: WorkAsk): string {
	if (!changes) return commands === "off" ? "The room will read the files there. It changes nothing." : commands === "asks" ? "The room will read the files there and run commands there. It asks before each command." : "The room will read the files there and run commands there without asking.";
	return commands === "off" ? "The room will read and change the files there, and put new ones there." : commands === "asks" ? "The room will read and change the files there, and put new ones there. It asks before it runs a command there." : "The room will read and change the files there, put new ones there, and run commands there without asking.";
}
/** Under a yes to it. */
export const worksThereLine = (name: string): string => `The room works in ${name}.`;
/** Asked for the folder it works in. */
export const worksThereAlreadyLine = (name: string): string => `This room already works in ${name}.`;
/**
 * What the folder panel's presses send. Allow this time gives the folder the
 * panel shows; Allow for this room gives it, or opens the window at the room's
 * suggestion, or with nothing shown opens the window and gives the pick; Choose
 * folder opens the window and the panel shows the pick. The page never sends a
 * path: the server gives only what it holds.
 */
export const FOLDER_PANEL_PRESSES = { thisTime: "allow-this-time", room: "choose", choose: "choose-folder" } as const;
export type FolderPanelPress = (typeof FOLDER_PANEL_PRESSES)[keyof typeof FOLDER_PANEL_PRESSES];
/**
 * A yes, or a folder card's window press, that reaches the server sooner than
 * this after the card was last sent, or after the previous answer, gives
 * nothing: the card is asked again. Shorter than the panel's own pause, whose
 * clock starts later, when the page shows the card.
 */
export const ANSWER_FLOOR_MS = 700;
export const REMOVE = "Remove";
/** Right after Remove, with Undo: the folder itself is untouched. */
export const folderRemovedLine = (name: string): string => `This room doesn't use ${name} any more. The folder stays on your computer.`;
export const WAITING_FOR_OK = "Waiting for your OK";
/** A step head on another person's page while a shared room's question waits for its asker: the card under it names whom. */
export const WAITING_FOR_OTHERS = "Waiting";
/** A shared room's question in someone else's answer, on another person's page: only the person whose message started that answer can answer it; null when nobody knows their name. */
export const waitingForAsker = (name: string | null): string => (name ? `Waiting for ${name} to answer` : "Waiting for the person who asked to answer");
/** The same page's line once its answer to that question was refused. */
export const onlyAskerAnswers = (name: string | null): string => (name ? `Only ${name} can answer this` : "Only the person who asked can answer this");
/** A shared room's question in a schedule's run, which is no one's answer, on a member's page: only the owner and editors answer it. */
export const OWNER_AND_EDITORS_ANSWER = "Only the room's owner and people who can edit it can answer this.";
/** The panel above the message box that shows the room's folder, commands, site, run and run-outside questions, as a screen reader names it. */
export const ASK_PANEL_NAME = "The room's question";
/** Under the room's question when more wait behind it. */
export const moreQuestionsLine = (count: number): string => (count === 1 ? "1 more question waiting" : `${count} more questions waiting`);
/** The desktop notification's title, and what a screen reader hears when a question appears. */
export const roomNeedsAnswer = (room: string): string => `${room} needs your input`;
export const SENDING_COUNTS_AS_NOT_NOW = "Or say what to do instead";
export const SENDING_ENDS_QUESTION = "Sending ends this question.";
export const folderAskTitle = (roomHasFolder: boolean): string => (roomHasFolder ? "This room needs access to another folder." : "This room needs access to a folder.");
export const FOLDER_CHANGE_TITLE = "This room wants to change files in a folder it can read.";
export const folderChangeTitle = (name: string): string => `This room wants to change files in ${name}.`;
export const FOLDER_CHANGE_LINE = "It can then change all files in this folder, until you set it back to “Only read”.";
export const ALLOW_CHANGES = "Allow changes";
/** What a yes on a folder card gives: `chosen` where the yes opens the folder window, `named` where it gives the folder the card names, `{ file }` where that folder holds the one file the room named: it gets the whole folder. */
export const folderAskLine = (access: FolderAskAccess, folder: "chosen" | "named" | { file: string } = "chosen"): string => {
	const where = folder === "chosen" ? "the files in the folder you choose" : folder === "named" ? "the files in this folder" : `all the files in this folder, not just ${folder.file}`;
	return access === "write" ? `It will be able to read and change ${where}. It gets no other access.` : `It will be able to read ${where}. It gets no other access.`;
};
export const folderPickedLine = (access: FolderAskAccess, name: string): string => (access === "write" ? `This room can now read and change files in ${name}.` : `This room can now read files in ${name}.`);
/** Under a yes for this answer only: `running` while the answer that gave it goes on, and in the past once it has ended. */
export const folderPickedThisTimeLine = (access: FolderAskAccess, name: string, running: boolean): string =>
	running
		? access === "write" ? `This room can read and change files in ${name} while it answers this message.` : `This room can read files in ${name} while it answers this message.`
		: access === "write" ? `This room could read and change files in ${name} while it answered this message.` : `This room could read files in ${name} while it answered this message.`;
export const folderAlreadyLine = (access: FolderAskAccess, name: string): string => (access === "write" ? `This room can already read and change files in ${name}.` : `This room can already read files in ${name}.`);
/** In the folder question's panel, whose own button offers another folder. */
export const FOLDER_PICK_REFUSED_IN_PANEL = "This room can't use that folder.";
/** Where nothing beside the line offers another folder. */
export const FOLDER_PICK_REFUSED = `${FOLDER_PICK_REFUSED_IN_PANEL} Choose another one.`;
/**
 * Why no room may use a folder, as the one judgement of it finds (`room-box/folder-offer.ts`).
 * `inner`: the folder in the way inside it, from it. `other`: a link or a change on the way,
 * a place below one this room can change, or Windows' own place, which keep the plain line.
 */
export type FolderRefusal = { reason: "programs" | "library" | "private" | "shared" | "holds-closed" | "other" } | { reason: "holds-programs"; inner: string };
/** A refused folder's line, in the panel and in Room settings alike; `plain` where the refusal has no reason to give. */
export function folderRefusedLine(refusal: FolderRefusal, name: string, plain: string): string {
	switch (refusal.reason) {
		case "programs": return "No room can use that folder, because apps run programs or read their settings from it. Choose a folder with your own files.";
		case "holds-programs": return `No room can use ${name}, because this computer looks for programs in ${refusal.inner}, inside it. Choose a folder that doesn't hold ${refusal.inner}.`;
		case "library": return "No room can use that folder, because apps keep their own files in Library. Choose a folder such as Documents, or one in a cloud drive.";
		case "private": return "No room can use that folder, because your keys, settings or this app's own files are kept there. Choose a folder with your own files.";
		case "shared": return "No room can use that folder, because apps keep their temporary files there. Choose a folder such as Documents.";
		case "holds-closed": return `No room can use all of ${name}, because it holds places no room may open. Choose a folder inside it.`;
		case "other": return plain;
	}
}
/** Allow for this room… on a folder inside one this answer was given to change: the room has it now, and only the list can't take it while that lasts. */
export const folderUsableThisTimeLine = (name: string): string => `This room can already use ${name} while it answers this message. You can allow it for this room in Room settings after that.`;
export const folderHoldsRoomLine = (name: string): string => `This room can't use ${name}, because this room's folder is inside it. Choose a folder inside ${name}.`;
/** The same where the room was to work there: on top of Files it can be chosen. */
export const folderHoldsRoomWorkLine = (name: string): string => `The folder this room works in is inside ${name}. To work in ${name}, choose it on top of Files.`;
export const NO_FOLDER_WINDOW = "This computer can't open a folder window.";
export const FOLDER_WINDOW_CLOSED = "The folder window closed before you chose a folder. Try again.";
/** The folder card has two Allow buttons and no Choose a folder…. */
export const FOLDER_CARD_WINDOW_CLOSED = "The folder window closed before you chose a folder. Try again.";
/**
 * What the panel's Folder row shows. A folder the server holds: its real name
 * and path as shown, whether Allow this time is offered, and `file`, the name
 * of the file the room named in it. Or only the room's own words for a place
 * the server won't offer (`named`, as `namedPathAsShown` draws it): no press
 * gives it.
 */
export type SuggestedFolder = { name: string; path: string; once: boolean; file?: string; reads?: true } | { named: string; once: false };
/** The panel's row above the Folder row where the room named a file. */
export const FILE_LABEL = "File";
/** At the end of the panel's Folder row where one click is offered: the folder window, whose pick the panel then shows. */
export const CHOOSE_ANOTHER_FOLDER = "Choose another folder";
/** A real path as the panel's Folder row shows it: whole on Windows; elsewhere from `~` inside the home. */
export function pathAsShown(real: string, home: string, windows: boolean): string {
	if (windows || home === "") return real;
	if (real === home) return "~";
	const below = home.endsWith("/") ? home : `${home}/`;
	return real.startsWith(below) ? `~/${real.slice(below.length)}` : real;
}

/** Longer than this, the room's own path is cut in the middle, so its start and its last names both show. */
export const NAMED_PATH_MAX_CHARS = 120;
/** The room's own path, as the panel's Folder row draws it: from `~` inside the home, on one line with every hidden character written out, cut in the middle. */
export function namedPathAsShown(text: string, home: string, windows: boolean): string {
	// By characters, so the cut never splits one in two.
	const shown = [...writtenOut(pathAsShown(text, home, windows))];
	if (shown.length <= NAMED_PATH_MAX_CHARS) return shown.join("");
	const end = Math.floor((NAMED_PATH_MAX_CHARS - 1) / 2);
	const head = shown.slice(0, NAMED_PATH_MAX_CHARS - 1 - end);
	const tail = shown.slice(-end);
	// At the slashes where there are some, so no name shows in part: a stray piece of one reads as a folder of its own.
	const headEnd = Math.max(head.lastIndexOf("/"), head.lastIndexOf("\\"));
	const tailStart = tail.findIndex((character) => character === "/" || character === "\\");
	return `${(headEnd > 0 ? head.slice(0, headEnd + 1) : head).join("")}…${(tailStart >= 0 ? tail.slice(tailStart) : tail).join("")}`;
}

export const UNDO = "Undo";

// The line above the message box in a room whose saved folder is one no room may use: its files and commands stop there.
export const ROOM_FOLDER_REFUSED_LINE = "This room can't use its folder. Choose another one.";

// The line above the message box in a room with no folder: with none, there is nowhere for commands to work, so they aren't offered.
export const NO_FOLDER_LINE = "Choose a folder so this room can work with your files and run commands.";
export const CHOOSE_FOLDER = "Choose folder";
/**
 * Room settings, Skills, when a skill that is on has files: what its skills
 * can't do in a room without a folder it can open ("none") or with Commands off ("read"),
 * then how to change that, which only the computer can, so a phone shows `what` alone.
 */
export const ROOM_SKILL_FILES_LINES: Record<"none" | "read", { what: string; how: string }> = {
	none: { what: "Skills in this room use only their instructions until the room has a folder it can open.", how: "Choose one under the message box to let them read their files. With Run commands on, they can run their scripts too." },
	read: { what: "Skills in this room can read their files, but can't run their scripts while its commands are off.", how: "To run them, turn on Run commands under What it may do." },
};
/** The no-folder line when the computer's folder window failed: the button tries again. */
export const FOLDER_CHOOSE_FAILED = "Couldn't choose a folder. Try again.";
/** A folder button while the folder window is open. */
export const CHOOSING = "Choosing";

// The room asks to turn on commands.
export const COMMANDS_ASK_TITLE = "Allow this room to run commands?";
export type CommandsAskLine = "in-box" | "in-box-read-only" | "no-box" | "unprotected";
/** What commands can reach inside the room's protection, as the card says it: true on a Mac and on Windows alike. */
export const COMMANDS_ASK_REACH = "It can open only files in this room's folders and the folders of the skills that are on here, and reach only the sites you allow and Python's package site, until you turn this off in Room settings. The room then works by itself and opens public websites too, unless you set it to ask first.";
export const COMMANDS_ASK_LINES: Record<CommandsAskLine, string> = {
	"in-box": `${COMMANDS_ASK_REACH} Commands can change or delete the files this room can change.`,
	"in-box-read-only": `${COMMANDS_ASK_REACH} This room can't change files, so its commands can't either.`,
	"no-box": "On this computer, commands can reach, change or delete any of your files, not just this room's.",
	/** A room whose protection the person turned off, or whose folder is why it can't run. */
	"unprotected": "In this room, commands can reach, change or delete any of your files, not just this room's.",
};
export const TURN_ON_COMMANDS = "Turn on commands";
export const TURN_ON_ANYWAY = "Turn on anyway";
export const COMMANDS_ON_LINE = "Commands are on in this room.";
/** After Turn off: the switch in the room's settings is the way back, so the line names it and has no button. */
export const COMMANDS_OFF_LINE = "Commands are off in this room. You can turn them on in Room settings.";
export const TURN_OFF = "Turn off";

// A room's protection: its choice (room-rights.tsx) and its confirms.
export const CANCEL = "Cancel";
export const TURN_OFF_PROTECTION_TITLE = "Turn off protection for this room?";
export const TURN_OFF_PROTECTION_BODY = "Commands can then read, change and delete any file you can, also in folders marked “Only read”, and send them to websites.";
/** The same question while the room's Commands switch is off: nothing runs until it is turned on. */
export const TURN_OFF_PROTECTION_BODY_COMMANDS_OFF = "If you turn commands on later, they can read, change and delete any file you can, also in folders marked “Only read”, and send them to websites.";
/** Asked before a room works by itself without protection (FULL_ACCESS). Its commands, pages, file tools and connectors then run unasked; what still asks is a change in mail, calendar, Google, Slack, Notion or Linear (room-scope.ts) and a payment, booking, order, deletion or message in its browser. */
export const RUN_WITHOUT_ASKING_TITLE = "Give this room full access?";
export const RUN_WITHOUT_ASKING_BODY = "It can read, change or delete any of your files and send them online, without asking you.";
export const RUN_WITHOUT_ASKING = "Give full access";
/** The room's Connectors page at the desktop: each tool goes by its choice on its connector's page. */
export const CONNECTORS_EACH_TOOL_LINE = "Each tool runs, asks you first or is blocked as set on its connector's page in Settings.";
/** The room's Connectors page, where the room asks nothing: no tool asks first. */
export const CONNECTORS_WITHOUT_ASKING_LINE = "This room works without asking and its protection is off, so its connectors don't ask first. A blocked tool still doesn't run.";
/** Where protection can't work, by its cause: this computer, the room's folder, or not known. */
export const PROTECTION_UNAVAILABLE_COMPUTER = "Protection isn't available on this computer.";
export const PROTECTION_UNAVAILABLE_FOLDER = "Protection isn't available for this folder.";
export const PROTECTION_UNAVAILABLE = "Protection isn't available for this room.";

// The room asks for a Linux computer of its own.
export const COMPUTER_ASK_TITLE = "Give this room a small computer of its own?";
/** What a yes gives and what it costs. `downloadBytes` is 0 where another room has one already. */
export const computerAskLine = (on: "mac" | "other", downloadBytes: number): string =>
	`There it can install the program, and others later. It runs inside ${on === "mac" ? "your Mac" : "your computer"}, only for this room. The room's files stay in its folder, and of your other files it still sees only what you allowed. ${downloadBytes > 0 ? `Downloads ${megabytes(downloadBytes)} MB and is set up in a few minutes, then the room goes on.` : "Nothing to download: another room has one already."}`;
export const GIVE_COMPUTER = "Give it its own computer";
export const COMPUTER_GIVEN_LINE = "This room has a small computer of its own now.";
export const megabytes = (bytes: number): number => Math.round(bytes / 1e6);
/** Why a room's Linux computer couldn't be made ready, for the room's settings and under the room's own question. */
export const LINUX_MISS_LINES: Record<LinuxMiss, string> = {
	offline: "The download stopped, because this computer isn't online or a site didn't answer. Trying again goes on where it stopped.",
	blocked: "The download was refused, perhaps by this network. Try another network.",
	checksum: "A downloaded file wasn't the one it should be, so nothing of it was used. Try again later.",
	space: "There isn't enough free space here. Setting it up needs about 1.5 GB.",
	start: "Its own computer couldn't start here.",
};
export const computerLateLine = (late: ComputerLate): string => (late === "on-its-way" ? "Its own computer is still being made ready." : LINUX_MISS_LINES[late]);
/** How far the room's Linux computer is while the step that asked for it waits. */
export type ComputerWait = { have: number; downloadBytes: number } | "setting-up";
export const GETTING_COMPUTER = "Getting its own computer ready";
export const computerWaitLine = (wait: ComputerWait): string =>
	wait === "setting-up" ? "Setting it up. This takes a minute or two, once." : `Downloaded ${megabytes(wait.have)} of ${megabytes(wait.downloadBytes)} MB.`;

// The steps row for an ask: what it asked, and Not now as her choice, never as a failure.
export const ASKED_FOR_FOLDER = "Asked for a folder";
export const ASKED_FOR_COMMANDS = "Asked to run commands";
export const ASKED_FOR_COMPUTER = "Asked for a computer of its own";
/** What an ask's result says it came to, in its details, for the steps row: a Not now is her choice, never a failure. */
export type AskOutcome = "yes" | "already" | "not-now" | "nobody" | "not-asked";
export const ASK_OUTCOME = "askOutcome";
/** Why the computer a yes gave isn't ready, for the line after it: what went wrong, or that a Stop ended the step while it was still being made. */
export const ASK_COMPUTER_LATE = "askComputerLate";
export type ComputerLate = LinuxMiss | "on-its-way";
/** The folder a yes gave, for the line after it and its Remove: the person's own pick, never the model's words. With no `lasts`, it went on the room's list. */
export const ASK_FOLDER = "askFolder";
export type AskFolder = { path: string; name: string; access: FolderAskAccess; lasts?: FolderLasts };

/** A reason as a card draws it: one line, every hidden character written out, cut at a length a card can hold. */
export const REASON_MAX_CHARS = 300;
export function reasonAsShown(reason: string): string {
	const shown = writtenOut(reason);
	return shown.length > REASON_MAX_CHARS ? `${shown.slice(0, REASON_MAX_CHARS - 1)}…` : shown;
}
/** Text on one line: every hidden character written out, line ends and tabs too. */
const writtenOut = (text: string): string => commandAsShown(text).replace(/[\t\n]/g, (hidden) => `⟦U+${(hidden.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0")}⟧`);

/** Longer than this and the outside card refuses the command: nobody reads it all. */
export const OUTSIDE_COMMAND_MAX_CHARS = 8_000;
/** How long Run once stays inactive after the question has stopped moving. */
export const OUTSIDE_RUN_DELAY_MS = 1_500;

// Control characters, line and paragraph separators, bidi controls and every
// zero-width or tag character: what can make text read as something it isn't.
const HIDDEN_CHARACTER = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0\ufff0-\ufffb]|\udb40[\udc00-\udfff]/g;

/** A command as the outside card draws it: every hidden character written out, line ends and tabs kept. */
export function commandAsShown(command: string): string {
	return command.replace(HIDDEN_CHARACTER, (hidden) => `⟦U+${(hidden.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0")}⟧`);
}

/** Whether a path holds what a card can't draw honestly. A command keeps its line ends and tabs; in a path they only push a card's words apart. */
export function pathHoldsHidden(target: string): boolean {
	return /[\t\n]/.test(target) || commandAsShown(target) !== target;
}

export const CHANGEABLE_AT_COMPUTER = "Changeable at the computer only";
export const CHANGE_SAVE_FAILED = "Couldn't save this change. Try again.";
/** Right after a site's cross, with Undo. */
export const siteRemovedLine = (host: string): string => `${host} is no longer on this room's list.`;
/** Right after the cross on a Can read and change row inside a Can read one: reading stays. */
export const folderStillReadLine = (name: string, through: string): string => `${name} is back to Can read, because it's inside ${through}.`;

// The list "What it may do" (room-rights.tsx): a row names one thing in a few words and ends with yes, asks or no.
// Only what isn't as usual gets a line of its own there; what an answer means stands with the answer, in the row's menu.
export const MAY_DO = "What it may do";
export const YES = "Yes";
export const ASKS = "Asks";
export const NO = "No";
/** The one the app keeps for a room until a person chooses another: by this name, and where it lies. */
export const ROOM_FOLDER = "Room folder";
/** One answer for all the room's folders. */
export const CHANGE_FILES = "Change files";
export const CHANGE_FILES_WHERE_LINE = "In its folder, and in others where you allow it";
/** Who has commands ask may think that every step does. */
export const CHANGE_FILES_UNASKED_LINE = "Without asking, in its folder and in others where you allow it";
export const CHANGE_FILES_OFF_LINE = "It only reads in its folders";
/** The menu under the message box (components/works-in.tsx). */
export const CHOOSE_A_FOLDER = "Choose a folder…";
export const SWITCH_FOLDER = "Choose another folder…";
/** Over what the room does, each with yes, asks or no. */
export const PERMISSIONS = "Permissions";
export const PUBLIC_SITES = "Open websites";
export const PUBLIC_SITES_WHAT_LINE = "To look something up or do a task there";
export const PUBLIC_SITES_ASK_LINE = "Before it opens a new site it chose by itself. Commands may still get parts from official sites.";
/** Without protection there is nothing to choose for them alone. */
export const PUBLIC_SITES_GO_ALONG_LINE = "Same as Run commands";
/** The question before a web search (search-asks-setting.ts). */
export const SEARCHES = "Private details in web searches";
export const SEARCHES_WHAT_LINE = "Names and numbers from your files, mail or notes";
export const SEARCHES_YES_LINE = "Private details may go to the search engine. Long jobs still ask.";
export const SEARCHES_ASK_LINE = "Before private details go to the search engine. It can miss some.";
export const OTHER_FILES = "Reach all your files";
/** On the row while protection is on. */
export const OTHER_FILES_KEPT_LINE = "Commands stay in this room's folders";
/** Its menu, while protection is on and once the person turned it off. */
export const OTHER_FILES_NO_LINE = "Commands stay in this room's folders.";
/** Windows' protection: a program can list names in the folders above those it may use. */
export const OTHER_FILES_NAMES_LINE = "Commands stay in this room's folders, but can see some other names";
/** While the app finds out whether this computer can keep programs from them. */
export const OTHER_FILES_CHECKING_LINE = "Checking what this computer can do";
export const OTHER_FILES_BACK_LINE = "Turns protection on again.";
export const OTHER_FILES_ALL_LINE = "Turns protection off. Commands can read, change and delete any file you can, and send them to websites.";
/** Over the list where nothing keeps commands from them: the computer can't, the folder can't, or the person turned it off. */
export const OPEN_COMPUTER_TITLE = "This computer can't protect your other files.";
export const OPEN_FOLDER_TITLE = "With this folder, your other files can't be protected.";
/** The person's own choice: the row under it turns it on again. */
export const PROTECTION_OFF_TITLE = "Protection is off for this room.";
export const PROTECTION_OFF_LINE = "Protection is off";
export const OPEN_REACH_LINE = "Commands can read, change and delete any file you can, also in folders marked “Only read”, and send them to websites.";
export const OPEN_REACH_ASKED_LINE = "Commands you allow can read, change and delete any file you can, also in folders marked “Only read”, and send them to websites.";
export const OPEN_REACH_ONCE_ON_LINE = "If you turn commands on, they can read, change and delete any file you can, also in folders marked “Only read”, and send them to websites.";
/** Where nothing holds commands back and they run without asking. */
export const ALWAYS_ASKS_BUT_LINE = "It asks before it pays, books, publishes or sends mail. On websites, one of these can sometimes slip through, and a command can do any of these without asking.";
export const ALWAYS_ASKS_LINE = "It asks before it pays, books, publishes or sends mail. On websites, one of these can sometimes slip through.";
export const THIS_ROOM_ONLY_LINE = "These choices are for this room only.";
export const ALLOWED_SITES = "Websites you allowed";
export const READ_AND_CHANGE = "Read and change";
export const ONLY_READ = "Only read";
export const STOP_ALLOWING = "Stop allowing";
/** What they are for, on the row. */
export const PROGRAMS_WHAT_LINE = "To make Word, Excel and PowerPoint files, PDFs and charts";
/** What each is, in a few words; what still asks in all of them stands under the list (ALWAYS_ASKS_LINE) and in the guide. */
export const MODE_LINES: Record<CommandMode, string> = {
	ask: "Asks before commands and new websites",
	semi: "Asks before new websites",
	auto: "Works by itself in its folders, asks before mail and payments",
};
/** A room that nothing keeps from the person's other files and that works by itself: Auto with OTHER_FILES on Yes, by its own name. */
export const FULL_ACCESS = "Full access";
export const FULL_ACCESS_LINE = "Can change, delete or send any file without asking";
export const PROGRAMS_NO_LINE = "It can’t make Word, PowerPoint or PDF files then.";
/** On the row of a room that may only read its files: whether its programs are held to that too. */
export const PROGRAMS_ONLY_READ_LINE = "Without changing your files";
export const PROGRAMS_STILL_CHANGE_LINE = "They can still change your files";
export const WHERE_IT_WORKS = "Where it works";

// The choices in it, each change saved on its click.
export const FOLDER_PANE_TITLE = "Folder";
export const LOCATION = "Location";
/** Where the computer can't open its folder window: the path is typed instead. */
export const TYPE_THE_PATH = "This computer can't open a folder window. Type or paste the folder's full path instead.";
export const USE_THIS_FOLDER = "Use this folder";
export const typedPathExample = (windows: boolean): string => (windows ? "For example C:\\Users\\Ana\\Documents\\Sales" : "For example /Users/ana/Documents/Sales");
export const FOLDER_SAVE_FAILED = "Couldn't save the folder. Try again.";
/** In a folder's menu. */
export const STOP_USING_FOLDER = "Stop using this folder";
/** Under it while it is off. It says only what is true where the room's commands stand: inside protection they read only too; outside it they still change files; where this computer holds them off, there are none. */
export const CAN_CHANGE_FILES_OFF_LINE = "The room and its commands can only read files.";
export const CAN_CHANGE_FILES_OFF_UNPROTECTED_LINE = "The room can only read files, but its commands can still change them.";
export const CAN_CHANGE_FILES_OFF_NO_COMMANDS_LINE = "The room can only read files.";
export const COMMANDS = "Run commands";
/** Under the choice for public websites while it is on. What missing some can mean stands whole in the guide (workspace-and-bash.md). */
export const OPEN_SITES_ON_LINE = "It still asks before words from your files, mail or notes go to a new site, but it can miss some.";
/** On a computer with no protection, while the room may not change files: the switch shows off and greyed. */
export const COMMANDS_NEED_CHANGES_LINE = "On this computer, commands can change files, so they run only while the room may.";
/** On Linux, what would bring it: the command to type where the system's own way to install is known. */
export const protectionLinuxMissing = (installer: "apt" | "dnf" | null): string =>
	`To keep commands inside this room's folders, ${installer ? `run “sudo ${installer} install bubblewrap” in a terminal` : "install the free program bubblewrap"}, then restart exxperts.`;
export const PROTECTION_LINUX_BLOCKED = "This system doesn't let bubblewrap start, which keeps commands inside this room's folders. The guide says how to allow it.";
export const ROOM_ANSWERING_CHANGE_LINE = "Change this when the room finishes answering.";
export const FOLDER_LOAD_FAILED = "Couldn't load this room's folder.";
export const TRY_AGAIN = "Try again";
/** For a screen reader alone: the control's new place says it on screen. */
export const SAVED = "Saved";
export const LOADING = "Loading…";

/** Why the app's own Python isn't ready in a room's commands: still being set up, or why its last try failed (room-python/python-store.ts). */
export const PYTHON_NOT_READY_REASONS = {
	preparing: "it is still being set up",
	offline: "the computer is offline",
	blocked: "the download was blocked",
	checksum: "the download didn't match its checksum",
	start: "it couldn't start",
} as const;
export type PythonNotReady = keyof typeof PYTHON_NOT_READY_REASONS;

/** On a command's step while it waits for the app's Python, once per data profile. */
export const PYTHON_WAIT_LINE = "Getting Python ready on this computer.";

/** What python and pip print in a room's commands while the app's Python isn't ready, where no other Python 3.10 or newer answers. */
export const pythonStandInLine = (reason: PythonNotReady): string =>
	`Python isn't ready on this computer yet: ${PYTHON_NOT_READY_REASONS[reason]}. ${reason === "preparing" ? "Try again in a minute." : "No other Python 3.10 or newer was found on this computer."}`;

/** The libraries every build of the app's Python holds, by the names pip knows them (room-python/starter-set.ts installs them). */
export const PYTHON_STARTER_SET = ["openpyxl", "xlsxwriter", "xlrd", "pandas", "python-docx", "python-pptx", "pypdf", "pdfplumber", "reportlab", "matplotlib", "seaborn", "pillow", "defusedxml"] as const;

// A real AI once wrote the right formulas into a sheet and a wrong total, worked out in its head, into its answer.
const NUMBERS_LINE = "Work out every total or other calculated number you give with a command, or read it back from the file you made, never in your head.";

/** What the model reads each answer about Python, in a room whose commands run on this computer. */
export function pythonModelLine(state: "ready" | PythonNotReady): string {
	if (state === "ready") return `\n\nPython 3.14 with its libraries is ready for this room's commands as python and pip: ${PYTHON_STARTER_SET.slice(0, -1).join(", ")} and ${PYTHON_STARTER_SET[PYTHON_STARTER_SET.length - 1]}. A library you install with pip is kept for this room. ${NUMBERS_LINE}`;
	const after = state === "preparing" ? "A command waits for it." : "Commands use the computer's own Python where it has one.";
	return `\n\nPython with its libraries isn't ready on this computer yet: ${PYTHON_NOT_READY_REASONS[state]}. ${after} ${NUMBERS_LINE}`;
}
