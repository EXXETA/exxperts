import { execFile, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";

import { type BashOperations, createLocalBashOperations } from "@exxeta/exxperts-runtime";

import { persistentAgentRootPath, resolvePersistentRoomCapabilityPolicy } from "../persistent-room-workspace-policy.js";
import { ROOM_FOLDER_REFUSED, roomFence, under } from "../room-files.js";
import { addAlsoAllowedSite, AnswerSites, coversSite, PACKAGE_SITES, readAlsoAllowed, sameSite, saveAlsoAllowedFolders, SYSTEM_PACKAGE_SITES } from "./also-allowed.js";
import { realPathOf } from "./box-closed.js";
import { ASK_AGAIN_FROM_COMPUTER, boxRefusedLine, choseItsEnd, FREE_PRIVATE_REFUSAL, LIBREOFFICE_REFUSED_LINE, LINUX_COMPUTER_FAULT_SENTENCE } from "./card-text.js";
import { runBoxProbe } from "./box-probe.js";
import { endStrays } from "./box-strays.js";
import { BoxFault, BoxProcess, type DialRefusal, FolderMoved, type SiteAnswer, type SiteAsk } from "./box-process.js";
import { FILE_PROGRAM_ENV, type FileProgramCall, noteBoxedCommand, ProgramEnded, type ProgramRun } from "./box-files.js";
import { boxEnvironment, type BoxPlaces, type BoxPolicy, boxRules, MKTEMP_SHIM } from "./box-rules.js";
import { roomBoxComputer } from "./box-available.js";
import { makeUpLooks, noteLook } from "./linux/linux-looked.js";
import { LinuxBoxProcess } from "./linux/linux-process.js";
import type { LinuxRules } from "./linux/linux-rules.js";
import { makeRoomCaches } from "./room-caches.js";
import { calledMissing, type ComputerWay, missingPrograms, missingProgramLine } from "./missing-program.js";
import { addressRefusal, FREE_DENIED_RANGES, LOCAL_REFUSAL, siteRefusal } from "./site-asks.js";
import { keptFolderOf } from "../own-folder-names.js";
import { soundFolders, unsoundForEveryone } from "./folder-offer.js";
import { QuestionDeclined, type SiteApply } from "../web-ui-context.js";
import { linuxComputerFor } from "../room-linux/linux-store.js";
import { type LinuxCommand, linuxFor, RoomLinux } from "../room-linux/room-linux.js";
import { MachineFault } from "../room-linux/room-machine.js";
import { type PythonForCommand, pythonEnvironment, SETUP_FOLDER } from "../room-python/room-python.js";
import type { AnswerFolders } from "./folder-question.js";

export { roomBoxAvailable } from "./box-available.js";

/** Who answered a card. */
export type BoxWatcher = "computer" | "phone" | "none";
export type SiteChoice = "once" | "room" | "decline";

/** The slice of the room's question bridge the box uses. */
export interface BoxQuestions {
	/** Whether a question gets a card: while someone watches, and while the person is away, when it waits for them. */
	canAsk(): boolean;
	/** `apply` stores a yes before the card says so; the answer still decides on its own whether the site is allowed. Aborting `signal` closes this card alone, unanswered. */
	askSite(card: { host: string; port: number; lasting: boolean }, apply: SiteApply, signal?: AbortSignal): Promise<{ choice: SiteChoice; answeredBy: BoxWatcher }>;
	/** Ends every site card still open: its command has gone with the turn. */
	closeSiteCards(sentence: string): void;
}

export interface RoomBoxOptions {
	roomId: string;
	conversationId: () => string;
	questions: BoxQuestions;
	/** What the room allows right now; read at each command, so a change reaches the next one. */
	rights: () => { canChangeFiles: boolean; skillFolders: string[] };
	/** The room's own folder ask. Where it's offered, a command that may have been refused sends the model to it. */
	folderAsk?: { offered: () => boolean };
	/** The running answer's own folders, read at each command beside the room's list. Only a live answer at the computer has any. */
	answer?: () => AnswerFolders;
	/** The sites the running answer was given, which its pages read too; without it, a run keeps its own. */
	sites?: () => AnswerSites;
	/** Whether commands reach public websites without asking: read when a box starts, and held for that box. No room gives this now, whatever its pages may do: what a command sends is sealed, so nobody could see private words in it (room-carries.ts). */
	free?: () => boolean;
	/** Whether the room can ask for a small computer of its own now, where a program this one lacks can be installed; read after a command that missed one. */
	computerWay?: () => ComputerWay | null;
	/** The app's own Python for this command, read at each one (room-python/room-python.ts); none where this computer doesn't get it. */
	python?: () => PythonForCommand | null;
	/**
	 * A long job's own box beside the chat's (room-jobs/job-box.ts): its pieces lie in `box`, so neither clears away what
	 * the other uses. With `work`, commands change that folder and nothing else, read what the room reads, reach no site
	 * whatever the room allows, and never run in the Linux computer the chat uses.
	 */
	own?: { box: string; work?: string };
	warn: (detail: Record<string, unknown>, message: string) => void;
}

const TURN_ENDED = "the turn that started this has ended";
const COMMANDS_ENDED = "the command that asked for this site has ended";
// The library's class for an address on `deniedResolvedAddresses`, which only the box of a room on Auto is given.
const LISTED_BY_FREE = "a listed address";
const SITE_DECLINED = "the person declined this site";
const NO_INTERNET = "commands of a long job have no internet";
// What the box prints for a refusal, and what most programs print for one, read in lower case: Node and Go print it so. A refusal may print nothing at all.
const NOT_PERMITTED = "operation not permitted";
// Linux's box says it in more ways: what isn't the room's can't be written, or isn't there.
const REFUSALS_ON_LINUX = [NOT_PERMITTED, "read-only file system", "permission denied"];
// LibreOffice's program, whose start box-rules.ts refuses, as a path's last part or alone: not `soffice.py`, nor a folder of that name.
const LIBREOFFICE = String.raw`(?<![\w.-])soffice(?![\w-]|\.\w|/)`;
const NAMES_LIBREOFFICE = new RegExp(LIBREOFFICE, "i");
// Its refused start, in the words of the program that tried it: the shell, `env` and most others name it before the refusal's words, Python and zsh after them.
const LIBREOFFICE_REFUSED = new RegExp(`${LIBREOFFICE}[^\\w\\s/:.-]{0,3}: (?:cannot execute: )?${NOT_PERMITTED}|${NOT_PERMITTED}: [^\\w\\s/]{0,3}(?:[^'":]{0,1024}/)?${LIBREOFFICE}`, "gi");
// The shell's code for a program that is there and was not allowed to start.
const START_REFUSED = 126;
// A line of output longer than this is read in pieces, so a program that prints no newline can't fill the memory.
const LINE_PIECE = 64 * 1024;
// What the operator's line keeps of a file program's error output: room for a loader's or a runtime's own words.
const ERROR_OUTPUT_KEPT_BYTES = 2_000;
// The distinct lines one server process writes for file programs that gave no answer: one per cause, not one per call.
const NO_ANSWER_LINES_KEPT = 100;
const noAnswerLines = new Set<string>();
// Distinct site cards one turn may raise, so a loop can't fill a room with them. The web reader's page cards have the same cap.
export const SITE_REQUESTS_PER_TURN = 8;

/**
 * Commands' own time limits, kept by the box rather than by the shell or the
 * sandbox kit, so that they stop counting while a site card of the same run
 * waits for the person: a command that waits on a site question waits for them
 * and isn't hung. A site question doesn't say which command asked, so every
 * running command's limit pauses. Stop and the answer's end still end a command
 * whatever its limit.
 */
export class CommandClocks {
	private cards = 0;
	private readonly running = new Set<{ hold(): void; go(): void }>();

	/** Starts a command's limit: `reached` runs once `ms` have counted. The function it gives ends the limit. */
	start(ms: number, reached: () => void): () => void {
		let left = ms;
		let since = 0;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const clock = {
			hold: () => {
				if (timer === undefined) return;
				clearTimeout(timer);
				timer = undefined;
				left -= performance.now() - since;
			},
			go: () => {
				if (timer !== undefined) return;
				since = performance.now();
				timer = setTimeout(() => {
					this.running.delete(clock);
					reached();
				}, Math.max(0, left));
			},
		};
		this.running.add(clock);
		if (this.cards === 0) clock.go();
		return () => {
			clock.hold();
			this.running.delete(clock);
		};
	}

	/** A site card opens: every running command's limit stops counting until the last open card ends. The function it gives is this card's end. */
	cardOpens(): () => void {
		this.cards += 1;
		if (this.cards === 1) for (const clock of this.running) clock.hold();
		let ended = false;
		return () => {
			if (ended) return;
			ended = true;
			this.cards -= 1;
			if (this.cards === 0) for (const clock of this.running) clock.go();
		};
	}
}

/** The turn's own process that starts its commands' boxes: the library's on a Mac, ours on Linux. */
type TurnProcess = BoxProcess | LinuxBoxProcess;

type Run = {
	process: TurnProcess;
	places: BoxPlaces;
	/** The box of a room on Auto: no site asks, and its library refuses a name that leads to the person's own network at the dial. */
	free: boolean;
	/** Sites a person allowed for this run only, where the answer's own aren't given. */
	sites: AnswerSites;
	/** Cards open now, so two connections to one site raise one card. */
	openCards: Map<string, Promise<SiteAnswer>>;
	/** Sites that raised a card this turn, as `host:port`: a loop can't fill the turn with site cards. */
	siteCards: Set<string>;
	/** Why sites were refused, for the result of the command that asked. */
	siteRefusals: Set<string>;
	/** Lines about the room's Linux computer, and about programs this one lacks, said once this turn. */
	told: Set<string>;
	/** Sites the person said no to: refused without a card until the running commands have ended, or a command starts after none ran. */
	declined: SiteAsk[];
	/** Commands running now. */
	running: number;
	/** Their time limits, which stop counting while a site card waits. */
	clocks: CommandClocks;
	/** Aborted when no command runs any more: the site cards they raised close unanswered, and a late yes allows nothing. Renewed then. */
	commandsGone: AbortController;
	/** Process groups of file programs still running: the turn's end stops them. */
	programs: Set<number>;
	/** Where each boxed command's process group and its keeper are noted as it starts, by the command's id, outside every place a command can write. */
	groups: string;
	/** The commands whose group has been stopped, by id. */
	stopped: Set<string>;
	/** This run's long outputs, by exact path: the file tools may read these and nothing else in its private temp. */
	spills: Set<string>;
	ended: boolean;
};

/** How a command ended: its exit code, stopped by the person, or failed without a code, as at its time limit. */
export type CommandEnd = number | "stopped" | "failed";
/** What a command's output holds: anything at all, LibreOffice's refused start, and the refusal's words for anything else. */
export type CommandOutput = { printed: boolean; libreOffice: boolean; place: boolean; /** Programs it calls missing. */ missing?: string[] };

/** Reads a command's output as it comes, a line at a time across chunks. */
export function readCommandOutput(): { read(chunk: Buffer): void; end(): CommandOutput } {
	const seen: CommandOutput = { printed: false, libreOffice: false, place: false };
	const refusals = roomBoxComputer() === "linux" ? REFUSALS_ON_LINUX : [NOT_PERMITTED];
	let line = "", startsPrograms = false;
	const judge = (text: string) => {
		// Python names a missing program as it names a missing file: only its own way to start one tells them apart.
		startsPrograms ||= text.includes("subprocess.py");
		const missing = calledMissing(text) ?? (startsPrograms ? /No such file or directory: '([\w+-]+)'$/.exec(text)?.[1] : undefined);
		if (missing !== undefined) (seen.missing ??= []).push(missing);
		const rest = text.replace(LIBREOFFICE_REFUSED, " ");
		seen.libreOffice ||= rest !== text;
		const lower = rest.toLowerCase();
		seen.place ||= refusals.some((words) => lower.includes(words));
	};
	return {
		read(chunk) {
			seen.printed ||= chunk.length > 0;
			const lines = (line + chunk.toString("utf8")).split(/[\r\n]/);
			line = lines.pop() ?? "";
			lines.forEach(judge);
			if (line.length <= LINE_PIECE) return;
			judge(line);
			// Short of the words' own length, so a piece never loses them and never counts them twice.
			line = line.slice(1 - Math.max(...refusals.map((words) => words.length)));
		},
		end() {
			judge(line);
			line = "";
			return seen;
		},
	};
}

/**
 * What the model reads about a refusal once a command ended: LibreOffice's refused
 * start, a place the box may have refused, both, or nothing. A place is the
 * refusal's words, or a failure with nothing to say, which looks like one; a
 * failure that says why in its own words was not refused, nor was one the
 * command chose itself with `exit 7`. LibreOffice's start is
 * never told as a place.
 */
export function refusedLines(command: string, output: CommandOutput, end: CommandEnd, asks: boolean): string[] {
	const silentFailure = end !== "stopped" && end !== 0 && !output.printed;
	const libreOffice = silentFailure ? end === START_REFUSED && NAMES_LIBREOFFICE.test(command) : output.libreOffice && end !== "stopped";
	const place = output.place || (silentFailure && !libreOffice && !(typeof end === "number" && choseItsEnd(command, end)));
	return [...(libreOffice ? [LIBREOFFICE_REFUSED_LINE] : []), ...(place ? [boxRefusedLine(asks)] : [])];
}

/** A room's folder no room may use: the command never runs, as for a folder that moved. */
class FolderRefused extends FolderMoved {
	constructor() {
		super();
		this.message = ROOM_FOLDER_REFUSED;
	}
}

/** Where a turn's box on Linux keeps its commands' requests, named after its temp so what a cut server left is found by it. */
const requestsFolder = (temp: string): string => path.join(path.dirname(temp), `requests-${path.basename(temp)}`);

// What each command's shell leaves sleeping in its group: longer than any answer, and ended with the group.
const KEEPER = "/bin/sleep 86400";

const alive = (pid: number): boolean => {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
};

function killGroup(pid: number): void {
	try {
		process.kill(-pid, "SIGKILL");
	} catch {
		// Already gone.
	}
}

/** A command's process group, and the keeper its shell left sleeping in it. */
type Noted = { group: number; keeper: number };

/** The process group each of this run's commands started, by command id, as their shells noted them. */
function notedGroups(file: string): Map<string, Noted> {
	let noted = "";
	try {
		noted = fs.readFileSync(file, "utf8");
	} catch {
		// No command ran this turn.
	}
	const groups = new Map<string, Noted>();
	for (const line of noted.split("\n")) {
		const match = /^([0-9a-f]+) ([1-9][0-9]*) ([1-9][0-9]*)$/.exec(line);
		if (match) groups.set(match[1], { group: Number(match[2]), keeper: Number(match[3]) });
	}
	return groups;
}

/** Whether the group holds nothing but its keeper. Unreadable counts as more. */
function onlyKeeper({ group, keeper }: Noted): Promise<boolean> {
	return new Promise((resolve) => {
		// pgrep exits 1 when it lists nobody.
		execFile("/usr/bin/pgrep", ["-g", String(group)], { timeout: 5_000 }, (error, stdout) => {
			const listed = error && (error as { code?: unknown }).code !== 1 ? null : String(stdout ?? "");
			resolve(listed !== null && listed.split("\n").filter(Boolean).every((pid) => Number(pid) === keeper));
		});
	});
}

/** Stops each command's group whose keeper still runs: a keeper a job ended leaves a number that may be someone else's by now. */
function stopGroups(run: Run): void {
	for (const [id, noted] of notedGroups(run.groups)) {
		if (run.stopped.has(id)) continue;
		run.stopped.add(id);
		if (alive(noted.keeper)) killGroup(noted.group);
	}
}

// The runs whose commands may have keepers sleeping: a server that exits stops their groups first, so no keeper outlives it.
const openRuns = new Set<Run>();
let stopsAtExit = false;

function keepOpen(run: Run): void {
	openRuns.add(run);
	if (stopsAtExit) return;
	stopsAtExit = true;
	process.once("exit", () => {
		for (const open of openRuns) stopGroups(open);
	});
}

/** One connection's boxes: at most one run at a time, and a room runs one turn at a time. */
export class RoomBox {
	private run: Run | null = null;
	private starting: Promise<Run> | null = null;
	/** The running turn: each end moves it on. */
	private turn = 0;
	private ending: Promise<void> = Promise.resolve();
	private filesHere = false;

	constructor(private readonly options: RoomBoxOptions) {}

	private boxFolder(): string {
		return this.options.own?.box ?? path.join(persistentAgentRootPath(this.options.roomId), "runtime", "box");
	}

	private preparePlaces(): BoxPlaces {
		const box = this.boxFolder();
		const places: BoxPlaces = {
			temp: path.join(box, `temp-${randomBytes(6).toString("hex")}`),
			caches: path.join(box, "caches"),
			shim: path.join(box, "bin"),
			gitTemplate: path.join(box, "git-template"),
		};
		for (const folder of Object.values(places)) fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
		const real = Object.fromEntries(Object.entries(places).map(([name, folder]) => [name, realPathOf(folder)])) as unknown as BoxPlaces;
		makeRoomCaches(real.caches);
		fs.writeFileSync(path.join(real.shim, "mktemp"), MKTEMP_SHIM, { mode: 0o755 });
		return real;
	}

	private async startRun(turn: number): Promise<Run> {
		await this.ending;
		// A start that outlived its turn makes no folder: the room may be gone.
		if (this.turn !== turn) throw new BoxFault(TURN_ENDED);
		const places = this.preparePlaces();
		const run: Run = {
			process: null as unknown as TurnProcess,
			places,
			free: this.options.free?.() === true,
			sites: new AnswerSites(),
			openCards: new Map(),
			siteCards: new Set(),
			siteRefusals: new Set(),
			told: new Set(),
			declined: [],
			running: 0,
			clocks: new CommandClocks(),
			commandsGone: new AbortController(),
			programs: new Set(),
			groups: path.join(path.dirname(places.temp), `groups-${path.basename(places.temp)}`),
			stopped: new Set(),
			spills: new Set(),
			ended: false,
		};
		try {
			run.process = roomBoxComputer() === "linux" ? await this.startLinux(run) : await BoxProcess.start(places.temp, run.free ? FREE_DENIED_RANGES : [], (ask) => this.answerSite(run, ask), (refusal) => this.dialRefused(run, refusal));
			if (this.turn !== turn) throw new Error(TURN_ENDED);
			await runBoxProbe(run.process, places);
			if (this.turn !== turn) throw new Error(TURN_ENDED);
			// The probe's refused site is no command's to report.
			run.siteRefusals.clear();
			if (roomBoxComputer() === "linux") for (const line of makeUpLooks(this.boxFolder())) run.siteRefusals.add(line);
			void this.sweepOldTemps(run);
		} catch (error) {
			this.options.warn({ err: (error as Error).message, roomId: this.options.roomId }, "the room's box did not start");
			await run.process?.stop().catch(() => {});
			throw new BoxFault((error as Error).message);
		}
		return run;
	}

	/** Linux's box for this turn: its requests lie beside its temp, where no command reaches. */
	private startLinux(run: Run): Promise<LinuxBoxProcess> {
		// A home for the programs that need one they can write: a link a command left at the name stays, and leads nowhere in the box.
		fs.mkdirSync(path.join(run.places.caches, "home"), { recursive: true, mode: 0o700 });
		return LinuxBoxProcess.start(requestsFolder(run.places.temp), run.free, (ask) => this.answerSite(run, ask), ({ host }, reason) => run.siteRefusals.add(`The room's protection refused ${host}: ${reason}.`));
	}

	/** This turn's run, started on its first command. A box that won't start throws BoxFault and the command never runs. */
	ensureRun(): Promise<Run> {
		if (this.run?.process.alive) return Promise.resolve(this.run);
		if (!this.starting) {
			const starting = this.startRun(this.turn).then((run) => {
				this.run = run;
				keepOpen(run);
				return run;
			}).finally(() => {
				if (this.starting === starting) this.starting = null;
			});
			this.starting = starting;
		}
		return this.starting;
	}

	private async answerSite(run: Run, ask: SiteAsk): Promise<SiteAnswer> {
		const answer = await this.decideSite(run, ask);
		// A refusal by an earlier no is named as the person declined it: one site, one line, its www name included.
		const declined = !answer.allow && answer.reason === SITE_DECLINED ? run.declined.find((each) => sameSite(each, ask)) : undefined;
		if (!answer.allow) run.siteRefusals.add(`The room's protection refused ${(declined ?? ask).host}: ${answer.reason}.`);
		return answer;
	}

	/** A site the library refused at the dial: on Auto, a name on the person's own network; else a name that led somewhere local after its yes. */
	private dialRefused(run: Run, { host, classes }: DialRefusal): void {
		const reason = classes.length > 0 && classes.every((each) => each === LISTED_BY_FREE) ? FREE_PRIVATE_REFUSAL : LOCAL_REFUSAL;
		run.siteRefusals.add(`The room's protection refused ${host}: ${reason}.`);
	}

	private async decideSite(run: Run, { host, port }: SiteAsk): Promise<SiteAnswer> {
		if (this.options.own) return { allow: false, reason: NO_INTERNET };
		const refusal = siteRefusal(host);
		if (refusal) return { allow: false, reason: refusal };
		if (run.ended) return { allow: false, reason: TURN_ENDED };
		// No question and no lookup here: the library refuses, at the dial, an address that isn't public.
		if (run.free) return { allow: true };
		const answer = await this.permission(run, host, port);
		if (!answer.allow) return answer;
		const closed = await addressRefusal(host);
		return closed ? { allow: false, reason: closed } : answer;
	}

	/** This answer's sites, or this run's where the answer's aren't given. */
	private answerSites(run: Run): AnswerSites {
		return this.options.sites?.() ?? run.sites;
	}

	/** Whether this site may be reached: Python's package site, this answer's yes, the room's list, or a person's answer. */
	private permission(run: Run, host: string, port: number): Promise<SiteAnswer> {
		const key = `${host}:${port}`;
		if (coversSite(PACKAGE_SITES, { host, port })) return Promise.resolve({ allow: true });
		if (this.answerSites(run).commandsReach({ host, port })) return Promise.resolve({ allow: true });
		// The room's own list, read now: a yes in the pane or on a card reaches the next connection.
		if (coversSite(readAlsoAllowed(this.options.roomId).sites, { host, port })) return Promise.resolve({ allow: true });
		if (coversSite(run.declined, { host, port })) return Promise.resolve({ allow: false, reason: SITE_DECLINED });
		const open = run.openCards.get(key);
		if (open) return open;
		const answer = this.askPerson(run, host, port).finally(() => run.openCards.delete(key));
		run.openCards.set(key, answer);
		return answer;
	}

	private async askPerson(run: Run, host: string, port: number): Promise<SiteAnswer> {
		const { questions } = this.options;
		const nobodyThere: SiteAnswer = { allow: false, reason: `nobody is here to allow this site; ${ASK_AGAIN_FROM_COMPUTER}` };
		if (!questions.canAsk()) return nobodyThere;
		const key = `${host}:${port}`;
		if (!run.siteCards.has(key) && run.siteCards.size >= SITE_REQUESTS_PER_TURN) {
			return { allow: false, reason: "too many sites were asked for in this turn; the person can allow them, then run it again" };
		}
		run.siteCards.add(key);
		const declined = (): SiteAnswer => {
			run.declined.push({ host, port });
			return { allow: false, reason: SITE_DECLINED };
		};
		// A card a running command raised closes once none runs. One a job left behind raises stays until the turn's end, as before.
		const gone = run.running > 0 ? run.commandsGone.signal : undefined;
		const cardEnds = run.clocks.cardOpens();
		try {
			// Only the computer changes the list; a phone's yes lasts for this answer, and reaches its pages too.
			const apply: SiteApply = (choice, answeredBy) => {
				if (run.ended) return null;
				if (choice === "room" && answeredBy === "computer") {
					addAlsoAllowedSite(this.options.roomId, host, port);
					return "room";
				}
				return this.answerSites(run).give({ host, port }, "commands") ? "once" : null;
			};
			// Always allow is offered by the device that shows the card, and lasts only from the computer (`apply`).
			const { choice } = await questions.askSite({ host, port, lasting: true }, apply, gone);
			if (run.ended) return { allow: false, reason: TURN_ENDED };
			if (choice === "decline") return declined();
			return { allow: true };
		} catch (error) {
			if (run.ended) return { allow: false, reason: TURN_ENDED };
			if (gone?.aborted) return { allow: false, reason: COMMANDS_ENDED };
			// A message sent while the card waited is the person's no.
			if (error instanceof QuestionDeclined) return declined();
			// The person stopped the turn, or nobody can answer any more.
			return questions.canAsk() ? { allow: false, reason: "the person stopped this" } : nobodyThere;
		} finally {
			cardEnds();
		}
	}

	/**
	 * A command's folder by its real path, which must be the room's folder as the
	 * person chose it, or inside it: the file fence's own check, that its real path
	 * now still hashes to the stored one. One moved away with a link put at its
	 * name gets no box, so nothing in what is there now is read or written.
	 */
	private chosenFolder(cwd: string): string {
		const folder = realPathOf(cwd);
		const room = this.roomFolder();
		if (!under(folder, room)) throw new FolderMoved();
		return folder;
	}

	private roomFolder(): string {
		const { policy } = resolvePersistentRoomCapabilityPolicy(this.options.roomId, this.options.conversationId());
		const fence = policy ? roomFence(policy, () => []) : null;
		if (fence?.refused) throw new FolderRefused();
		if (!fence?.room) throw new FolderMoved();
		return fence.room.path;
	}

	/** What one command may reach: the room's folder, and the places opened beyond it. */
	private reach(cwd: string): Pick<BoxPolicy, "folder" | "canChangeFiles" | "alsoAllowed" | "skillFolders" | "endsWithAnswer"> {
		const { canChangeFiles, skillFolders } = this.options.rights();
		const { own } = this.options;
		const folder = own?.work ? this.roomFolder() : this.chosenFolder(cwd);
		// Checked at each command too: the file can be edited by hand, the closed list can grow, and a folder can be swapped for a link.
		// An entry no conversation can use leaves the room's list. One unsound only against this conversation's folder is skipped here alone: the room's other conversations have other folders.
		const listed = readAlsoAllowed(this.options.roomId).folders;
		const itsOwn = keptFolderOf(this.options.roomId);
		const unsound = unsoundForEveryone(listed, itsOwn);
		const kept = unsound.length > 0 ? listed.filter((entry) => !unsound.includes(entry)) : listed;
		if (unsound.length > 0) saveAlsoAllowedFolders(this.options.roomId, kept);
		// What the answer was given is judged as the list is, and never saved: one swapped for a link drops out here.
		const alsoAllowed = soundFolders(this.options.answer?.().over(kept) ?? kept, folder, itsOwn);
		if (own?.work) return { folder: realPathOf(own.work), canChangeFiles: true, alsoAllowed: [{ path: folder, access: "read" }, ...alsoAllowed.map(({ path }) => ({ path, access: "read" as const }))], skillFolders, endsWithAnswer: true };
		return { folder, canChangeFiles, alsoAllowed, skillFolders };
	}

	/** The one layer every boxed command runs through. Plain operations never reach this class. */
	operations(): BashOperations {
		// A fixed shell with no startup files, never the person's own.
		const local = createLocalBashOperations({ shellPath: "/bin/bash" });
		return {
			exec: async (command, cwd, options) => {
				const run = await this.ensureRun();
				const python = this.options.python?.() ?? null;
				let rules: ReturnType<typeof boxRules>;
				let linux: LinuxCommand | null;
				try {
					const reach = this.reach(cwd);
					rules = boxRules({ ...reach, places: run.places, programs: python?.readable ?? [] });
					linux = this.options.own ? null : linuxFor(this.options.roomId, reach, (line) => {
						if (!run.told.has(line)) run.siteRefusals.add(line);
						run.told.add(line);
					});
				} catch (error) {
					if (error instanceof FolderMoved) throw error;
					throw new BoxFault((error as Error).message);
				}
				if (linux) return this.runInLinux(run, linux, command, cwd, options);
				const commandId = randomBytes(16).toString("hex");
				const { wrapped } = await run.process.request<{ wrapped: string }>("wrap", { command, filesystem: rules.filesystem, profileRules: rules.profileRules }).catch((error: Error) => {
					throw new BoxFault(error.message);
				});
				// Before it starts: from here a job of this command may outlive it, so file tools never fall back to the server's own reads until the computer restarts.
				noteBoxedCommand();
				const boxed = boxEnvironment(options.env ?? process.env, run.places);
				// The room's setup lives in its caches, which only its boxed commands write.
				const env = python ? pythonEnvironment(boxed, python, path.join(run.places.caches, SETUP_FOLDER)) : boxed;
				const output = readCommandOutput();
				const onData = (chunk: Buffer) => {
					output.read(chunk);
					options.onData(chunk);
				};
				const finish = (end: CommandEnd) => {
					const asks = this.options.folderAsk?.offered() === true && this.options.questions.canAsk();
					const seen = output.end();
					const missing = end === "stopped" ? [] : missingPrograms(command, seen.missing ?? [], env.PATH);
					// A program that isn't there is why, so a silent failure isn't told as a refused place.
					const notes = [...run.siteRefusals, ...refusedLines(command, missing.length > 0 ? { ...seen, printed: true } : seen, end, asks)];
					if (missing.length > 0) {
						const way = this.options.computerWay?.() ?? null;
						const line = missingProgramLine(missing, way);
						// With no way to it, the command's own words are enough where it had any.
						if ((way !== null || !seen.printed) && !run.told.has(line)) notes.push(line);
						run.told.add(line);
					}
					run.siteRefusals.clear();
					if (notes.length > 0) options.onData(Buffer.from(`\n${notes.join("\n")}\n`));
				};
				// The runtime starts each command as a process group of its own, which a job it leaves running stays in. The outer shell, outside the box,
				// first leaves a keeper sleeping there: while it lives, the system hands that group's number to no one else, so Stop and the turn's end can stop the whole group.
				const groups = run.groups.replaceAll("'", "'\\''");
				const noted = `${KEEPER} </dev/null >/dev/null 2>&1 & printf '%s %d %d\\n' '${commandId}' "$$" "$!" >> '${groups}' && ${wrapped}`;
				// Stop ends what this command leaves running at once, whatever else the answer still waits on.
				options.signal?.addEventListener("abort", () => stopGroups(run), { once: true });
				const looked = noteLook(this.boxFolder(), (rules.filesystem as { linux?: LinuxRules }).linux?.names);
				let end: CommandEnd = "failed";
				this.commandStarts(run);
				// The command's own limit, kept here so a site card stops it counting; the shell gets none. The runtime reads the same error for it.
				const limit = new AbortController();
				const seconds = options.timeout;
				const endLimit = seconds !== undefined && seconds > 0 ? run.clocks.start(seconds * 1000, () => limit.abort()) : () => {};
				const signal = options.signal ? AbortSignal.any([options.signal, limit.signal]) : limit.signal;
				try {
					const result = await local.exec(noted, cwd, { ...options, timeout: undefined, signal, onData, env });
					end = result.exitCode ?? "failed";
					return result;
				} catch (error) {
					// Stop is the person's, not a refusal.
					if (options.signal?.aborted) end = "stopped";
					else if (limit.signal.aborted) throw new Error(`timeout:${seconds}`);
					throw error;
				} finally {
					endLimit();
					this.commandEnds(run);
					// A command that was ended never got to its own last step.
					if (typeof end !== "number") await this.setAsideAfterEnd(run, rules, boxed);
					looked();
					// The library's refusals at the dial reach this command's result.
					await run.process.request("settle", {}).catch(() => {});
					finish(end);
					await this.dropKeeper(run, commandId);
				}
			},
		};
	}

	/** A no lasts while commands run: one that starts after every other had ended asks again. */
	private commandStarts(run: Run): void {
		if (run.running === 0) run.declined = [];
		run.running += 1;
	}

	private commandEnds(run: Run): void {
		run.running -= 1;
		if (run.running > 0) return;
		run.declined = [];
		run.commandsGone.abort();
		run.commandsGone = new AbortController();
	}

	/** Runs one command in the room's own Linux computer (../room-linux/room-linux.ts), with this turn's site questions and time limits. */
	private async runInLinux(run: Run, linux: LinuxCommand, command: string, cwd: string, options: Parameters<BashOperations["exec"]>[2]): Promise<{ exitCode: number | null }> {
		// It changes the real files, so the file tools stay in the box from here on, as after any boxed command.
		noteBoxedCommand();
		this.commandStarts(run);
		const limit = new AbortController();
		const seconds = options.timeout;
		const endLimit = seconds !== undefined && seconds > 0 ? run.clocks.start(seconds * 1000, () => limit.abort()) : () => {};
		const signal = options.signal ? AbortSignal.any([options.signal, limit.signal]) : limit.signal;
		const sites = {
			ask: async (ask: SiteAsk): Promise<SiteAnswer> => (coversSite(SYSTEM_PACKAGE_SITES, ask) ? { allow: true } : this.answerSite(run, ask)),
			refused: ({ host }: SiteAsk, reason: string) => void run.siteRefusals.add(`The room's protection refused ${host}: ${reason}.`),
			publicOnly: run.free,
		};
		try {
			const { exitCode, said } = await linux.computer.run(linux, sites, { command, cwd: realPathOf(cwd), onData: options.onData, signal });
			for (const line of said) run.siteRefusals.add(line);
			if (options.signal?.aborted) throw new Error("aborted");
			if (limit.signal.aborted) throw new Error(`timeout:${seconds}`);
			if (exitCode === null) throw new Error("The room's Linux computer went off while this ran. Run it again.");
			return { exitCode };
		} catch (error) {
			if (options.signal?.aborted) throw new Error("aborted");
			if (limit.signal.aborted) throw new Error(`timeout:${seconds}`);
			if (error instanceof MachineFault) {
				this.options.warn({ err: error.message, roomId: this.options.roomId }, "the room's Linux computer did not start");
				throw new BoxFault(error.message, LINUX_COMPUTER_FAULT_SENTENCE);
			}
			throw error;
		} finally {
			endLimit();
			this.commandEnds(run);
			const notes = [...run.siteRefusals];
			run.siteRefusals.clear();
			if (notes.length > 0) options.onData(Buffer.from(`\n${notes.join("\n")}\n`));
		}
	}

	/** Whether the room's next command runs in a Linux computer of its own, which has its own Python. */
	hasOwnComputer(cwd: string): boolean {
		try {
			return !this.options.own && linuxComputerFor(this.options.roomId) !== null && linuxFor(this.options.roomId, this.reach(cwd), () => {}) !== null;
		} catch {
			// The command itself says what is wrong with its folder.
			return false;
		}
	}

	/** On Linux the box's own first program renames what a command may not leave behind (linux/linux-box-start.mjs), once the command ends; one that was stopped takes that program with it, so an empty command does it. */
	private async setAsideAfterEnd(run: Run, rules: ReturnType<typeof boxRules>, env: NodeJS.ProcessEnv): Promise<void> {
		// A job's folder goes with the job, and only finished files are copied out of it.
		if (roomBoxComputer() !== "linux" || this.options.own) return;
		try {
			const { wrapped } = await run.process.request<{ wrapped: string }>("wrap", { command: ":", ...rules });
			await new Promise<void>((resolve) => execFile("/bin/bash", ["-c", wrapped], { env, timeout: 10_000 }, () => resolve()));
		} catch (error) {
			this.options.warn({ err: (error as Error).message }, "a stopped command's folder was not looked over");
		}
	}

	/** A command that returned with nothing left running needs no keeper. */
	private async dropKeeper(run: Run, commandId: string): Promise<void> {
		const noted = notedGroups(run.groups).get(commandId);
		if (!noted || run.stopped.has(commandId) || !(await onlyKeeper(noted)) || run.stopped.has(commandId)) return;
		run.stopped.add(commandId);
		killGroup(noted.group);
	}

	/** The run's private temp, where long output lands. */
	async privateTemp(): Promise<string> {
		return (await this.ensureRun()).places.temp;
	}

	/** The room's file tools read and write in this box: from then on they can read a long output too. */
	serveFiles(): void {
		this.filesHere = true;
	}

	/** Whether the file tools can read a long output: only those that read in this box. */
	readsSpills(): boolean {
		return this.filesHere;
	}

	/** Long output moved into this run's private temp: the file tools may read it, by this exact path, until the turn ends. */
	noteSpill(file: string): void {
		this.run?.spills.add(file);
	}

	/** The running answer's temp for its commands, by its real path, while a run is open: the file tools say what it is when they refuse it. */
	ownTemp(): string | undefined {
		return this.run?.places.temp;
	}

	/** This run's long outputs, by exact path. */
	spills(): string[] {
		return this.run ? [...this.run.spills] : [];
	}

	/**
	 * Runs one file program in this turn's box, as a command runs: its own group,
	 * a short environment, the room's folder. The request goes on stdin; the answer
	 * is what it prints. Stop, the call's limit and the turn's end each kill it,
	 * and an answer past its size is cut off, so nothing it does can hold the server.
	 * The start of its error output is kept for the operator's line, should it give no answer.
	 * A box that won't start throws BoxFault.
	 */
	async runFileProgram(call: FileProgramCall): Promise<ProgramRun> {
		const run = await this.ensureRun();
		if (call.signal?.aborted) throw new ProgramEnded("stopped");
		const { wrapped } = await run.process.request<{ wrapped: string }>("wrap", { command: call.command, ...call.rules }).catch((error: Error) => {
			throw new BoxFault(error.message);
		});
		// Stop, or the turn's end, while it was wrapped: nothing of it starts.
		if (call.signal?.aborted) throw new ProgramEnded("stopped");
		if (run.ended) throw new ProgramEnded("turn");
		return new Promise<ProgramRun>((resolve, reject) => {
			const child = spawn("/bin/bash", ["-c", wrapped], { cwd: call.cwd, detached: true, stdio: ["pipe", "pipe", "pipe"], env: { ...FILE_PROGRAM_ENV } });
			const pid = child.pid;
			const chunks: Buffer[] = [];
			let size = 0;
			const errors: Buffer[] = [];
			let errorSize = 0;
			let ended: ProgramEnded | null = null;
			const end = (why: ProgramEnded["why"]) => {
				ended ??= new ProgramEnded(why);
				if (pid) killGroup(pid);
			};
			const limit = setTimeout(() => end("time"), call.limitMs);
			const stop = () => end("stopped");
			// A write once started runs to its end, or to its limit: Stop and the turn's end never cut a file short.
			if (!call.whole) {
				call.signal?.addEventListener("abort", stop, { once: true });
				if (pid) run.programs.add(pid);
			}
			child.stdout.on("data", (chunk: Buffer) => {
				size += chunk.length;
				if (size > call.maxOutputBytes) end("size");
				else chunks.push(chunk);
			});
			// Read to its end, so a program that writes a lot there never waits on the pipe; only the start is kept.
			child.stderr.on("data", (chunk: Buffer) => {
				if (errorSize < ERROR_OUTPUT_KEPT_BYTES) errors.push(chunk.subarray(0, ERROR_OUTPUT_KEPT_BYTES - errorSize));
				errorSize += chunk.length;
			});
			child.stdin.on("error", () => {});
			child.stdin.end(call.request);
			const settle = (error: Error | null, how = "") => {
				clearTimeout(limit);
				call.signal?.removeEventListener("abort", stop);
				if (pid) run.programs.delete(pid);
				// The turn's end kills what is left: it answers as a turn that ended. A write that ran to its end says what it did.
				const why = ended ?? (run.ended && !call.whole ? new ProgramEnded("turn") : null);
				// Its time and size limits are the server's, not the person's: a program stopped at one gave no answer either.
				const atLimit = why?.why === "time" || why?.why === "size" ? why.why : null;
				const ran: ProgramRun = { output: Buffer.concat(chunks), ended: atLimit ? `stopped at its ${atLimit} limit, ${how}` : how, errorOutput: Buffer.concat(errors) };
				if (why) {
					why.run = ran;
					if (atLimit) this.noteNoAnswer(ran);
					reject(why);
				} else if (error) reject(error);
				else resolve(ran);
			};
			child.on("error", (error) => settle(error));
			child.on("close", (code, signal) => settle(null, signal ? `signal ${signal}` : `exit code ${code}`));
		});
	}

	/**
	 * Tells the operator that a file program gave no answer, or was stopped at its
	 * time or size limit before it gave one: how it ended and what
	 * it wrote to its error output, on one line. These words go to the log alone,
	 * never into the fault, so neither the model nor a person reads them. One line
	 * per server process for the same words, numbers aside, so a box that fails at
	 * every call doesn't write one per call, though the loader names each call's
	 * process. All of it is in the message, which every log keeps on one line; a
	 * scheduled run's log may spread a detail over several.
	 */
	noteNoAnswer(ran: ProgramRun): void {
		let errorOutput = ran.errorOutput.toString("utf8").replace(/[\u0000-\u001f\u007f-\u009f]/g, " ");
		// A character the cut split, or a byte that isn't text, reads back longer than it was.
		while (Buffer.byteLength(errorOutput) > ERROR_OUTPUT_KEPT_BYTES) errorOutput = errorOutput.slice(0, -1);
		const line = `the file program gave no answer (${ran.ended}); its error output: ${errorOutput || "none"}`;
		const same = line.replace(/\d+/g, "0");
		if (noAnswerLines.has(same) || noAnswerLines.size >= NO_ANSWER_LINES_KEPT) return;
		noAnswerLines.add(same);
		this.options.warn({}, line);
	}

	/**
	 * What empties a temp through the box, which can't follow a link a job left
	 * there, then removes the folder itself. Wrapped now, while the box answers, so
	 * running it later needs nothing from the box, its network least of all.
	 */
	private async emptying(process: TurnProcess, places: BoxPlaces, temp: string): Promise<() => Promise<void>> {
		// Not a person's folder, so none of the closed names apply: a repository a command made here goes too.
		const rules = boxRules({ folder: temp, canChangeFiles: false, alsoAllowed: [], skillFolders: [], places: { ...places, temp } });
		const { wrapped } = await process.request<{ wrapped: string }>("wrap", { command: "/usr/bin/find . -mindepth 1 -delete", filesystem: rules.filesystem, profileRules: rules.profileRules });
		return async () => {
			await new Promise<void>((resolve) => {
				const child = spawn("/bin/bash", ["-c", wrapped], { cwd: temp, detached: true, stdio: "ignore", env: { PATH: "/usr/bin:/bin" } });
				child.on("error", () => resolve());
				child.on("close", () => resolve());
			});
			await fsp.rmdir(temp).catch(() => {});
		};
	}

	/** A server that was cut off leaves its run's temp behind; this run's box clears them. */
	private async sweepOldTemps(run: Run): Promise<void> {
		const box = path.dirname(run.places.temp);
		const old = (await fsp.readdir(box).catch(() => [])).filter((name) => name.startsWith("temp-") && name !== path.basename(run.places.temp));
		for (const name of old) await this.emptying(run.process, run.places, path.join(box, name)).then((empty) => empty()).catch(() => {});
		// Their notes of process groups go too: after a cut, a number may name someone else's program by now.
		for (const name of old) {
			await fsp.rm(path.join(box, `groups-${name}`), { force: true }).catch(() => {});
			await fsp.rm(requestsFolder(path.join(box, name)), { recursive: true, force: true }).catch(() => {});
		}
	}

	/** Ends the turn's box: its port closes, so a job left behind has no network and raises no site card. */
	endTurn(): Promise<void> {
		// A start still under way outlives its turn: it stops itself, and the next turn's is its own.
		this.turn += 1;
		this.starting = null;
		const run = this.run;
		this.run = null;
		if (!run) return this.ending;
		run.ended = true;
		run.sites.end();
		if (!this.options.own) RoomLinux.at(this.options.roomId)?.endAnswer();
		for (const pid of run.programs) killGroup(pid);
		// Every command's group: a job left running would keep the folders this answer was given, and their changes.
		stopGroups(run);
		openRuns.delete(run);
		fs.rmSync(run.groups, { force: true });
		this.options.questions.closeSiteCards(TURN_ENDED);
		this.ending = (async () => {
			// The network closes before the emptying runs: a connection a job holds open ends with the turn, however long a large temp takes.
			const empty = await this.emptying(run.process, run.places, run.places.temp).catch((error: Error) => {
				// A deleted job took its temp with it.
				if (fs.existsSync(run.places.temp)) this.options.warn({ err: error.message }, "the room's private temp was not emptied");
				return null;
			});
			await run.process.request("closeNetwork", {}).catch(() => {});
			if (this.options.own?.work) await endStrays(run.places.temp);
			await empty?.();
		})();
		return this.ending.finally(() => run.process.stop());
	}
}
