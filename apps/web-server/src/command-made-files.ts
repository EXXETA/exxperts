import { lstatSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import type { ToolDefinition } from "@exxeta/exxperts-runtime";
import { changedOf, isDocument, isInside, type Look, lookAt, type LookedAt, ofStamp, readAhead, readInside, type SavedBytes, stampNow } from "./command-folder-looks.js";
import { type Held, holdFiles, livesOn, type Lost, lostOf, mostCopied, ofItsOwn, nothingHeld, type Open, trulyAt } from "./command-held-files.js";
import { listMore } from "./command-held-left.js";
import { isBelow } from "./command-loss.js";
import { COMMAND_DECLINED, NOBODY_TO_APPROVE_COMMAND } from "./persistent-room-bash-approval.js";
import { type FoldersTouched, isDraft, type KeptFile, noteFailedStep, noteMade, noteStep } from "./room-file-steps.js";
import { keepChanges, type KeptChange, keepRemoved, moveVersions, type Removed } from "./room-file-versions.js";
import type { FileDid, FileStep, MadeFile } from "./room-folder-shapes.js";
import { slideLooks } from "./slide-look.js";
import type { WebUiContext } from "./web-ui-context.js";
import { madeWorkbookNotes } from "./workbook-results.js";

/**
 * What a command did to the files in the folders the room may change: the documents it made or changed for the cards
 * under the answer, and everything it made, changed, moved and deleted, with the way back, for the list of all changes. Only the page is told; the model reads a result's words,
 * never its details, but for what a spreadsheet's formulas give (workbook-results.ts) and how a deck's slides look (slide-look.ts). What a look can and can't see:
 * command-folder-looks.ts.
 */

const MOST_NAMED = 100;
/** The most files one command's versions are kept of, and the most bytes it left that are kept. */
const MOST_KEPT = 200;
const MOST_LEFT_BYTES = 60 * 1024 * 1024;

/** How long the files read ahead of a command stay in memory for the next one. */
const READ_KEPT_MS = 5 * 60 * 1000;

/** Whose data keeps the versions, and the folders beside the room's own that it may change now, by their real paths: read as each command starts. */
export interface CommandVersions {
	roomId: string;
	otherFolders?: () => readonly string[];
	/** Commands can change nothing beyond those folders: the room is protected. */
	bounded?: boolean;
	asksNothing?: () => boolean;
}

/** What must still hold when a command starts: why commands are off now, if they are, and where a call that started nothing is noted. */
export interface StartChecks {
	off: () => string | null;
	notStarted: (toolCallId: string) => void;
}

/** A file a command touched: which of the folders it is in, and its path from there. `from`: where a moved one was. */
interface Touched {
	of: number;
	name: string;
	did: FileDid;
	from?: { of: number; name: string };
}

interface Before {
	places: LookedAt[];
	looks: Look[];
	ahead: Map<string, SavedBytes>[];
	held: Held;
}

async function realPlace(place: string): Promise<string | null> {
	return fs.realpath(place).catch(() => null);
}

/** The folder commands run in, then the others: only as long as each still is the folder it was given as, never through a link. */
async function placesOf(folder: string, others: readonly string[]): Promise<LookedAt[]> {
	const root = await realPlace(folder);
	if (root === null) return [];
	const below = (place: string, above: string) => place === above || place.startsWith(above.endsWith(path.sep) ? above : `${above}${path.sep}`);
	const apart = [...new Set(others)].filter((place, _, all) => !below(place, root) && !all.some((other) => other !== place && below(place, other)));
	const real = await Promise.all(apart.map(realPlace));
	return [{ folder, root }, ...apart.filter((place, at) => real[at] === place).map((place) => ({ folder: place, root: place }))];
}

/** `stamps`: how the command left each file that is there, by which a later change by somebody else is known. */
interface Since { touched: Touched[]; folders: FoldersTouched; stamps: Map<Touched, string> }

/** What the command did. A folder not seen whole, before or now, tells only of the files that were read ahead or held: whether another is new can't be known there. */
async function touchedSince({ places, looks, ahead, held }: Before): Promise<Since> {
	const folders: FoldersTouched = { made: [], gone: [] };
	const each = await Promise.all(places.map(async ({ folder, root }, of) => {
		const before = looks[of]!, after = before.whole ? await lookAt(folder) : null;
		const was = new Map([...before.files, ...before.others]);
		if (!after?.whole) {
			const { changed, gone } = await changedOf(folder, new Set([...ahead[of]!.keys(), ...held.files[of]!.keys()]), was);
			return { of, made: [], changed, gone, now: null };
		}
		const below = (name: string) => path.join(root, ...name.split("/"));
		for (const name of after.folders) if (!before.folders.has(name)) folders.made.push(below(name));
		for (const name of before.folders) if (!after.folders.has(name)) folders.gone.push(below(name));
		const now = new Map([...after.files, ...after.others]);
		// One that took another's place, of the same size and saved at the same time, is known by being that other file.
		const twins = new Set([...was].map(([name, stamp]) => `${before.same.get(name)} ${stamp}`));
		const replaced = (name: string, stamp: string): boolean => after.same.get(name) !== before.same.get(name) && twins.has(`${after.same.get(name)} ${stamp}`);
		return {
			of,
			made: [...now.keys()].filter((name) => !was.has(name) && !path.posix.basename(name).startsWith(".")),
			changed: [...now].filter(([name, stamp]) => was.has(name) && (was.get(name) !== stamp || replaced(name, stamp))).map(([name]) => name),
			gone: [...was.keys()].filter((name) => !now.has(name)),
			now: { stamps: now, same: after.same },
		};
	}));
	// A file that went and one that came with the same bytes saved at the same time are one file, moved: `mv` keeps both.
	const gone = new Map<string, { of: number; name: string }[]>();
	for (const { of, gone: names } of each) for (const name of names) {
		const stamp = looks[of]!.files.get(name) ?? looks[of]!.others.get(name)!;
		gone.set(stamp, [...(gone.get(stamp) ?? []), { of, name }]);
	}
	const moved = new Set<string>();
	const touched = each.flatMap(({ of, made, changed, now }): Touched[] => [
		...changed.map((name) => ({ of, name, did: "changed" as const })),
		...made.map((name): Touched => {
			const there = (gone.get(now!.stamps.get(name)!) ?? []).filter((file) => !moved.has(`${file.of}:${file.name}`));
			const from = there.find((file) => looks[file.of]!.same.get(file.name) === now!.same.get(name)) ?? there.find((file) => path.posix.basename(file.name) === path.posix.basename(name));
			if (!from) return { of, name, did: "new" };
			moved.add(`${from.of}:${from.name}`);
			return { of, name, did: "moved", from };
		}),
	]);
	for (const { of, gone: names } of each) for (const name of names) if (!moved.has(`${of}:${name}`)) touched.push({ of, name, did: "deleted" });
	const stamps = new Map<Touched, string>();
	await Promise.all(touched.map(async (file) => {
		const stamp = file.did === "deleted" ? null : each[file.of]!.now?.stamps.get(file.name) ?? await stampNow(realOf(places, file));
		if (stamp) stamps.set(file, stamp);
	}));
	return { touched: touched.sort((a, b) => a.of - b.of || a.name.localeCompare(b.name)), folders, stamps };
}

/**
 * Keeps the version from before and the one the command left of each file it changed, and of each document it made; returns
 * what the page is told of each document's change. None of a file that somebody saved again since: those bytes are theirs.
 */
async function keepVersions(roomId: string, { places, looks, ahead }: Before, touched: readonly Touched[], stamps: ReadonlyMap<Touched, string>): Promise<Map<Touched, KeptChange>> {
	// One that was there and wasn't read ahead has no version to go back to. What was changed goes before what is new.
	const kept = touched.filter((file) => (file.did === "new" ? isDocument(file.name) : file.did === "changed" && ahead[file.of]!.has(file.name)))
		.sort((a, b) => Number(a.did === "new") - Number(b.did === "new") || Number(isDocument(b.name)) - Number(isDocument(a.name))).slice(0, MOST_KEPT);
	const changes: { file: Touched; path: string; before: SavedBytes | null; after: Buffer; joined: boolean }[] = [];
	let left = MOST_LEFT_BYTES;
	for (const file of kept) {
		const now = left > 0 ? await readInside(places[file.of]!, file.name) : null;
		if (!now || now.bytes.length > left || now.stamp !== stamps.get(file)) continue;
		left -= now.bytes.length;
		const real = realOf(places, file);
		changes.push({ file, path: real, before: file.did === "new" ? null : ahead[file.of]!.get(file.name)!, after: now.bytes, joined: joined(real, looks[file.of]!.same.get(file.name)) });
	}
	const told = await keepChanges(roomId, changes);
	return new Map(changes.flatMap(({ file }, at) => (told[at] ? [[file, told[at]] as const] : [])));
}

const realOf = (places: readonly LookedAt[], { of, name }: { of: number; name: string }): string => path.join(places[of]!.root, ...name.split("/"));
/** As the file tools say it: from the room's folder, and in another folder by the whole path. */
const shownOf = (places: readonly LookedAt[], file: { of: number; name: string }): string => (file.of === 0 ? file.name : realOf(places, file));

/** Past this many deleted files, those of one folder are told and brought back as one. */
const MOST_ALONE = 200;
const MANY_IN_FOLDER = 20;
interface LostFolder extends Lost { of: number; name: string; place: string }

/** The highest folder that went with this file, else the one it was in. */
function folderOfLost(file: { of: number; name: string }, wentWhole: ReadonlySet<string>, root: string): string {
	let folder = path.posix.dirname(file.name), highest = folder;
	for (; folder !== "."; folder = path.posix.dirname(folder)) if (wentWhole.has(path.join(root, ...folder.split("/")))) highest = folder;
	return highest === "." ? "" : highest;
}

/** Where a command deleted files by the hundred, those of one folder together, as it was: nobody presses Undo a thousand times. */
async function foldersOf(before: Before, deleted: readonly Touched[], folders: FoldersTouched): Promise<{ lost: LostFolder[]; told: Set<Touched> }> {
	const lost: LostFolder[] = [], told = new Set<Touched>();
	if (deleted.length <= MOST_ALONE || before.held.place === null) return { lost, told };
	const copied = await mostCopied(before.held.place);
	const { places, held, ahead } = before, went = new Set(folders.gone), groups = new Map<string, Touched[]>();
	for (const file of deleted) {
		const key = `${file.of}:${folderOfLost(file, went, places[file.of]!.root)}`;
		groups.set(key, [...(groups.get(key) ?? []), file]);
	}
	for (const [key, files] of groups) {
		if (files.length <= MANY_IN_FOLDER) continue;
		const of = files[0]!.of, name = key.slice(key.indexOf(":") + 1);
		const one: LostFolder = { of, name, place: path.join(held.place!, `g${lost.length}`), files: 0, bytes: 0, gone: went.has(path.join(places[of]!.root, ...name.split("/"))) };
		await listMore(held.place!, [path.basename(one.place), of, name, "names"]);
		const made = new Set<string>();
		for (const file of files) {
			const rest = name === "" ? file.name : file.name.slice(name.length + 1), to = path.join(one.place, ...rest.split("/")), kept = held.files[of]!.get(file.name), read = ahead[of]!.get(file.name);
			if (!made.has(path.dirname(to))) await fs.mkdir(path.dirname(to), { recursive: true, mode: 0o700 });
			made.add(path.dirname(to));
			const there = kept && !(read && livesOn(kept)) ? await ofItsOwn(kept, copied).then((own) => fs.rename(own, to)).then(() => true, () => false) : read ? await fs.writeFile(to, read.bytes, { mode: read.mode, flag: "wx" }).then(() => fs.utimes(to, read.at / 1000, read.at / 1000)).then(() => true, () => false) : false;
			if (!there) continue;
			one.files += 1;
			one.bytes += (kept ?? { size: read!.bytes.length }).size;
			told.add(file);
		}
		lost.push(one);
	}
	return { lost, told };
}

/** Keeps what the command took away, notes all it did as one step, and tells the page of it. */
async function keepStep(roomId: string, before: Before, { touched, folders, stamps }: Since, changes: ReadonlyMap<Touched, KeptChange>): Promise<FileStep | null> {
	const { places, looks, ahead, held } = before, now = Date.now();
	const lost: LostFolder[] = [];
	for (const folder of held.folders) {
		const went = await lostOf(folder, places[folder.of]!);
		if (went.files > 0) lost.push({ of: folder.of, name: folder.name, place: folder.place, ...went });
	}
	if (touched.length === 0 && lost.length === 0) return null;
	const inside = await Promise.all(touched.map((file) => file.did === "deleted" || isInside(places[file.of]!, file.name)));
	// Told with the folder it was in, where that one is kept as a whole.
	const single = touched.filter((file, at) => inside[at] && !(file.did === "deleted" && lost.some((folder) => folder.of === file.of && isBelow(path.join("/", file.name), path.join("/", folder.name)))));
	const many = await foldersOf(before, single.filter((file) => file.did === "deleted"), folders);
	lost.push(...many.lost.filter((folder) => folder.files > 0));
	const all = single.filter((file) => !many.told.has(file));
	moveVersions(roomId, all.flatMap((file) => (file.from ? [{ from: realOf(places, file.from), to: realOf(places, file) }] : [])), true);
	const stampBefore = ({ of, name }: { of: number; name: string }) => looks[of]!.files.get(name) ?? looks[of]!.others.get(name)!;
	const copied = held.place === null ? { bytes: 0, ms: 0 } : await mostCopied(held.place);
	// What was deleted, and what was written over and is too large for a version.
	const taken = (await Promise.all(all.map(async (file): Promise<{ file: Touched; removed: Removed }[]> => {
		if (file.did !== "deleted" && (file.did !== "changed" || changes.has(file))) return [];
		const one = held.files[file.of]!.get(file.name), read = ahead[file.of]!.get(file.name), real = realOf(places, file);
		// A second name still holds what a file replaced by a new one of its name was.
		const same = one && (one.whole || sameAsBefore(one));
		const from = same && !(read && livesOn(one)) ? { held: await ofItsOwn(one, copied) } : read ? { bytes: read.bytes, mode: read.mode } : null;
		return from ? [{ file, removed: { path: real, ...ofStamp(stampBefore(file)), ...(file.did === "changed" || isDraft(real, now) ? { hidden: true as const } : {}), ...from } }] : [];
	}))).flat();
	// Told in the answer only where the folder itself went: what a build or a program clears from its own is under Deleted files alone.
	const wholes = lost.map((folder): Removed => ({ path: realOf(places, folder), size: folder.bytes, saved: 0, files: folder.files, held: folder.place }));
	const tokens = await keepRemoved(roomId, [...taken.map(({ removed }) => removed), ...wholes]);
	if (tokens.includes(null)) held.stays = true;
	const tokenOf = new Map(taken.map(({ file }, at) => [file, tokens[at]]));
	const kept = await Promise.all(all.map(async (file): Promise<KeptFile> => {
		const real = realOf(places, file), change = changes.get(file), stamp = stamps.get(file);
		if (file.did === "new") noteMade(real, now);
		const token = tokenOf.get(file);
		return {
			path: real, shown: shownOf(places, file), did: file.did,
			...(file.from ? { from: realOf(places, file.from), fromShown: shownOf(places, file.from) } : {}),
			...(change?.lines ? { lines: change.lines } : {}),
			...(file.did === "deleted" || file.did === "changed" ? { was: { ...ofStamp(stampBefore(file)), ...(change?.was ? { id: change.was } : {}), ...(token ? { token } : {}) } } : {}),
			...(stamp ? { now: { ...ofStamp(stamp), ...(change ? { id: change.version } : {}), ...(file.did !== "moved" && joined(real, looks[file.of]!.same.get(file.name)) ? { joined: true as const } : {}) } } : {}),
		};
	}));
	const keptFolders = lost.flatMap((folder, at): KeptFile[] => {
		const token = tokens[taken.length + at];
		return token && (folder.gone || many.lost.includes(folder)) ? [{ path: realOf(places, folder), shown: folder.name === "" ? path.basename(places[folder.of]!.root) : shownOf(places, folder), did: "deleted", files: folder.files, was: { size: folder.bytes, saved: 0, token } }] : [];
	});
	const step = noteStep(roomId, [...kept, ...keptFolders], folders);
	const stays = taken.reduce((sum, { file, removed }, at) => sum + (tokens[at] && file.did === "deleted" ? removed.size : 0), 0) + lost.reduce((sum, { bytes }, at) => sum + (tokens[taken.length + at] ? bytes : 0), 0);
	return step && stays >= MUCH_KEPT_BYTES ? { ...step, kept: stays } : step;
}
/** From here the model hears that the space isn't free yet: rooms are asked to make room on a disk. */
const MUCH_KEPT_BYTES = 100 * 1024 * 1024;

/** Whether a command gave this name to a file that has another one: written into, the other would change with it. */
function joined(real: string, before: string | undefined): boolean {
	const stat = lstatSync(real, { throwIfNoEntry: false });
	return stat !== undefined && stat.nlink > 1 && `${stat.dev}:${stat.ino}` !== before;
}

function sameAsBefore(one: { place: string; size: number; saved: number }): boolean {
	const stat = lstatSync(one.place, { throwIfNoEntry: false });
	return stat !== undefined && stat.size === one.size && Math.abs(stat.mtimeMs - one.saved) < 2;
}

/** What the person is told before a command that could take away for good what isn't kept; null where all of it is. */
function lossSaid({ deletes, writes, beyond, unseen, unclear }: Open, places: readonly LookedAt[]): string | null {
	const named = (files: readonly string[]): string => {
		const names = files.slice(0, files.length > 3 ? 2 : 3).map((file) => {
			const inside = places.find(({ folder }) => isBelow(file, folder)), rest = inside && path.relative(inside.folder, file);
			const toHome = [path.relative(os.homedir(), file), path.relative(trulyAt(os.homedir(), true), trulyAt(file))].find((way) => way && !way.startsWith("..") && !path.isAbsolute(way));
			return `“${rest ? rest : inside ? path.basename(file) : toHome ? path.join("~", toHome) : file}”`;
		});
		const more = files.length - names.length;
		return more > 0 ? `${names.join(", ")} and ${more.toLocaleString("en-GB")} more` : names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0]!;
	};
	const gone = [...beyond, ...unseen, ...deletes];
	if (gone.length > 0) return `This could delete or change ${named(gone)}. Exxperts can't keep a copy of that, so it couldn't be brought back.`;
	if (unclear.length > 0) return `This deletes or writes over “${unclear[0]}”, and the command doesn't say where that is. If it lies outside this room's folders, it couldn't be brought back.`;
	return writes.length > 0 ? `This could write over ${named(writes)}. Exxperts can't keep a copy of that, so how it was couldn't be brought back.` : null;
}

/** A command tool whose result also names the documents its command made or changed, and which keeps earlier versions where `versions` says whose they are. */
export function namingMadeFiles(tool: ToolDefinition<any, any>, folder: string, checks: StartChecks, versions?: CommandVersions): ToolDefinition<any, any> {
	/** Folders that were too large to look through in time. */
	const large = new Set<string>();
	/** What was read ahead of the last command, for a while: a room's commands come one after the other, over the same files. */
	let lastRead = new Map<string, SavedBytes>();
	let forget: NodeJS.Timeout | undefined;
	const lookAtSlides = slideLooks();
	/** `agreed`: the person said yes to what can't be brought back. All is looked at anew then, as they may have taken their time. */
	const run = async (toolCallId: string, params: any, signal: AbortSignal | undefined, onUpdate: any, ctx: any, agreed = false): Promise<Awaited<ReturnType<typeof tool.execute>>> => {
		const places = await placesOf(folder, versions?.otherFolders?.() ?? []);
			const looks = await Promise.all(places.map(({ folder: place, root }) => lookAt(place, large.has(root))));
			looks.forEach(({ whole }, at) => (whole ? large.delete(places[at]!.root) : large.add(places[at]!.root)));
			const command = String((params as { command?: unknown }).command ?? "").slice(0, 20_000);
			const ahead = versions ? await readAhead(places, looks, command, lastRead) : places.map(() => new Map<string, SavedBytes>());
			const held = versions ? await holdFiles(versions.roomId, places, looks, ahead, command, versions.bounded === true) : nothingHeld(places);
			const loss = versions && !agreed ? lossSaid(held.open, places) : null;
			if (loss !== null && !versions?.asksNothing?.()) {
				await held.end();
				const ask = (ctx as { hasUI?: boolean; ui?: Pick<WebUiContext, "askRun"> } | undefined);
				const yes = ask?.hasUI && ask.ui ? await ask.ui.askRun({ command: String((params as { command?: unknown }).command ?? ""), folder, loss }) : null;
				if (yes) return run(toolCallId, params, signal, onUpdate, ctx, true);
				checks.notStarted(toolCallId);
				throw new Error(yes === null ? `${NOBODY_TO_APPROVE_COMMAND} ${loss} Leave it, or tell the user.` : `${COMMAND_DECLINED} ${loss} Do not run it or retry variants of it unless the user asks.`);
			}
			const before: Before = { places, looks, ahead, held };
			lastRead = new Map(before.ahead.flatMap((files, of) => [...files].map(([name, saved]) => [path.join(places[of]!.root, name), saved] as const)));
			clearTimeout(forget);
			forget = setTimeout(() => { lastRead = new Map(); }, READ_KEPT_MS).unref();
			// The look waits on the disk after the caller's last checks: a Stop or a Turn off given meanwhile keeps the
			// command from starting, as one given before it would. The runtime's own tool starts its shell even on a stopped
			// call, and only then stops it.
			const refused = signal?.aborted ? "Command aborted" : checks.off();
			if (refused) {
				await held.end();
				checks.notStarted(toolCallId);
				throw new Error(refused);
			}
			let settled = false;
			try {
				let result: Awaited<ReturnType<typeof tool.execute>>;
				try {
					result = await tool.execute(toolCallId, params, signal, onUpdate, ctx);
				} catch (error) {
					// A command that failed, ran out of time or was stopped halfway may have changed files before: those the person wants back most.
					const step = versions ? await afterCommand(versions.roomId, before).then((step) => { settled = true; return step; }, () => null) : null;
					if (step) noteFailedStep(toolCallId, step);
					throw error;
				}
				const since = await touchedSince(before);
				const documents = since.touched.filter((file) => (file.did === "new" || file.did === "changed") && isDocument(file.name)).slice(0, MOST_NAMED);
				const inside = await Promise.all(documents.map((file) => isInside(places[file.of]!, file.name)));
				const named = documents.filter((_, at) => inside[at]);
				const notes: string[] = [], workbook = (file: Touched) => named.includes(file) && path.posix.extname(file.name).toLowerCase() === ".xlsx";
				// All but the workbooks at once: calculating takes seconds, and what the person saves meanwhile is theirs.
				const changes = versions ? await keepVersions(versions.roomId, before, since.touched.filter((file) => !workbook(file)), since.stamps) : null;
				for (const [of, place] of places.entries()) {
					const made = named.filter((file) => file.of === of).map(({ name, did }) => ({ path: name, created: did === "new" }));
					// Whatever goes wrong with a workbook, what the command took away is kept below.
					if (made.length) notes.push(...(await madeWorkbookNotes(place.folder, place.root, made, signal, (name) => shownOf(places, { of, name }), (name, was, now) => {
						const file = named.find((file) => file.of === of && file.name === name);
						if (file && since.stamps.get(file) === was) since.stamps.set(file, now);
					}).catch(() => [])));
				}
				// Once their results are saved in them, so the version is the file as the person finds it.
				if (versions) for (const [file, change] of await keepVersions(versions.roomId, before, since.touched.filter(workbook), since.stamps)) changes!.set(file, change);
				const step = versions ? await keepStep(versions.roomId, before, since, changes!) : null;
				settled = true;
				if (!named.length && !step) return result;
				if (step?.kept) notes.push(`What this command deleted is kept for 30 days under Deleted files in the room's Files, so the ${Math.round(step.kept / 1e6).toLocaleString("en-GB")} MB it took aren't free yet. The user can delete it for good there.`);
				const madeFiles = named.map((file): MadeFile => {
					const change = changes?.get(file);
					return { path: shownOf(places, file), created: file.did === "new", ...(change ? { change: { version: change.version, ...(change.lines ? { lines: change.lines } : {}) } } : {}) };
				});
				// Last, once all it changed is kept: drawing takes a second or two.
				const slides = madeFiles.length ? await lookAtSlides(command, madeFiles, ctx, signal).catch(() => []) : [];
				return { ...result, content: [...result.content, ...notes.map((text) => ({ type: "text" as const, text })), ...slides], details: { ...result.details, ...(madeFiles.length ? { madeFiles } : {}), ...(step ? { fileStep: step } : {}) } };
			} finally {
				if (settled && !held.stays) await held.end();
				else held.leave();
			}
	};
	return { ...tool, execute: (toolCallId, params, signal, onUpdate, ctx) => run(toolCallId, params, signal, onUpdate, ctx) };
}

async function afterCommand(roomId: string, before: Before): Promise<FileStep | null> {
	const since = await touchedSince(before);
	return keepStep(roomId, before, since, await keepVersions(roomId, before, since.touched, since.stamps));
}
