// A person's files in OneDrive, and those in SharePoint they can open, through Microsoft Graph. SharePoint is only read;
// what changes something reaches the person's own OneDrive alone. Every change names a file by its id and its name: the
// person agrees to the name, and nothing happens when the two don't fit.
import { z } from "zod";
import { filesToSend, ONE_FILE } from "./mail-files.mjs";
import { sameAddress } from "./mail-message.mjs";
import { plain } from "./mail-rules.mjs";
import { FILES_SAVED, PlainError } from "./mail-settings.mjs";
import { count, oneLine, sayDay, saySize, wrapForeign } from "./mail-text.mjs";
import { byTheApp, FILES_MS, LOOKING } from "./mail-tools.mjs";
import { MicrosoftTrouble } from "./microsoft-calls.mjs";
import { putFiles } from "./microsoft-saved.mjs";
import { DISGUISE, readRecipient } from "./recipient.mjs";
import { tellBeforeAsking } from "./rehearsal.mjs";

const at = (id) => encodeURIComponent(id);
const FIELDS = "id,name,size,folder,file,package,parentReference,lastModifiedDateTime,lastModifiedBy,remoteItem";
/** Microsoft takes more in one request, but a line that breaks halfway loses all of it. */
const IN_ONE_GO = 4 * 1024 * 1024;
const NOT_THERE = "There is no file with that id any more. Search again and use an id from there.";

/** Where a thing lies: its drive and its own number there. The start of a drive is "root". */
const makeId = (drive, item) => `${at(drive)}/${at(item)}`;
function readId(id) {
	const [, drive, item] = /^([^\s/]+)\/([^\s/]+)$/.exec(String(id).trim()) ?? [];
	try {
		if (item) return { drive: decodeURIComponent(drive), item: decodeURIComponent(item) };
	} catch {}
	throw new PlainError(NOT_THERE);
}
const pathOf = ({ drive, item }) => `/drives/${at(drive)}/${item === "root" ? "root" : `items/${at(item)}`}`;

/** The folders above it, as "Projects/Garden"; empty at the start of the drive. */
function placeOf(raw) {
	const path = String(raw.parentReference?.path ?? "").split("root:")[1] ?? "";
	try {
		return decodeURIComponent(path).replace(/^\//, "");
	} catch {
		return path.replace(/^\//, "");
	}
}

function describe(raw) {
	const far = raw.remoteItem;
	const name = oneLine(raw.name ?? far?.name ?? "", 250);
	return {
		id: far ? makeId(far.parentReference?.driveId ?? "", far.id) : makeId(raw.parentReference?.driveId ?? "", raw.id),
		drive: far?.parentReference?.driveId ?? raw.parentReference?.driveId,
		item: far?.id ?? raw.id,
		name,
		place: placeOf(raw),
		parent: raw.parentReference?.id,
		folder: Boolean(raw.folder ?? far?.folder),
		inside: raw.folder?.childCount ?? far?.folder?.childCount ?? 0,
		notebook: Boolean(raw.package ?? far?.package),
		size: raw.size ?? far?.size ?? 0,
		when: new Date(raw.lastModifiedDateTime ?? 0),
		by: oneLine(raw.lastModifiedBy?.user?.displayName ?? "", 100),
	};
}

export class Files {
	/** `settings`: { address, kind, parts }. */
	constructor(account, settings) {
		this.account = account;
		this.settings = settings;
	}

	own(signal) {
		this.mine ??= this.account.get("/me/drive", { $select: "id" }, { signal }).then(({ id }) => id).catch((error) => {
			this.mine = undefined;
			if (error instanceof MicrosoftTrouble && error.status === 404) throw new PlainError("This account has no OneDrive.");
			throw error;
		});
		return this.mine;
	}

	/** The start of the person's own drive by its number, which a move needs. */
	async rootId(signal) {
		return (await this.account.get("/me/drive/root", { $select: "id" }, { signal })).id;
	}

	async at(id, signal) {
		try {
			return describe(await this.account.get(pathOf(readId(id)), { $select: FIELDS }, { signal }));
		} catch (error) {
			if (error instanceof MicrosoftTrouble && [400, 404].includes(error.status)) throw new PlainError(NOT_THERE);
			throw error;
		}
	}

	/** The file or folder a change is for: one of the person's own, under the name they were shown. */
	async named({ id, name }, signal) {
		const [thing, own] = await Promise.all([this.at(id, signal), this.own(signal)]);
		if (thing.drive !== own) throw new PlainError("That one isn't in the person's own OneDrive. Rooms only read what others share and what is in SharePoint. Nothing was changed.");
		if (plain(thing.name) !== plain(name)) throw new PlainError(`Nothing was changed: the id isn't of "${oneLine(name, 120)}". Look again and take id and name from there. It is of this one:\n${wrapForeign(`"${thing.name}"`)}`);
		return thing;
	}

	/** The folder something goes into; the start of OneDrive where none is named. */
	async folder(wanted, signal) {
		if (!wanted) return { drive: await this.own(signal), item: "root", name: "OneDrive" };
		const folder = await this.named(wanted, signal);
		if (!folder.folder) throw new PlainError(`"${folder.name}" is a file, not a folder. Nothing was changed.`);
		return folder;
	}

	/** What lies in a folder under a name, or nothing. */
	async inFolder(folder, name, signal) {
		try {
			return describe(await this.account.get(`${pathOf(folder)}:/${at(name)}:`, { $select: FIELDS }, { signal }));
		} catch (error) {
			if (error instanceof MicrosoftTrouble && error.status === 404) return null;
			throw error;
		}
	}
}

// ── Looking ─────────────────────────────────────────────────────────────────

const row = (thing, index, where) => [
	`${index + 1}. ${thing.name}${thing.folder ? ` (folder with ${count(thing.inside, "thing")})` : ""}`,
	`   id: ${thing.id}`,
	`   ${[where ?? (thing.place ? `in ${oneLine(thing.place, 200)}` : ""), thing.folder ? "" : saySize(thing.size), Number(thing.when) ? `changed on ${sayDay(thing.when)}${thing.by ? ` by ${thing.by}` : ""}` : ""].filter(Boolean).join("; ")}`,
].join("\n");

async function searchFiles(files, { text, limit = 20 }, signal) {
	const words = text.replace(/[\u0000-\u001f]/g, " ").trim();
	if (!words) throw new PlainError("Give at least one word to look for.");
	const wide = files.settings.parts.includes("sites");
	let found, more;
	if (wide) {
		// What this search reads as an order of its own is left out.
		const asked = words.replace(/["\\():<>=*]/g, " ").replace(/\s+/g, " ").trim();
		if (!asked) throw new PlainError("Give at least one word to look for.");
		const answer = await files.account.search({ requests: [{ entityTypes: ["driveItem"], query: { queryString: asked }, from: 0, size: limit }] }, { signal });
		const [held] = answer.value?.[0]?.hitsContainers ?? [];
		found = (held?.hits ?? []).flatMap(({ resource }) => (resource?.id && resource.parentReference?.driveId ? [{ ...describe(resource), where: resource.webUrl }] : []));
		more = held?.moreResultsAvailable === true;
	} else {
		const answer = await files.account.list(`/me/drive/root/search(q='${at(words.replaceAll("'", "''"))}')`, { $select: FIELDS, $top: limit }, { signal, most: limit, pages: 3 });
		found = answer.items.map(describe);
		more = answer.more;
	}
	const where = wide ? "OneDrive and SharePoint" : "OneDrive";
	if (!found.length) return `Nothing in ${where} fits that.${wide ? "" : " Only the person's own OneDrive was searched."}`;
	return [`${more ? "These are the first" : "These are the"} ${count(found.length, "thing")} in ${where} that ${found.length === 1 ? "fits" : "fit"}. open_file reads one.`, wrapForeign(found.map((thing, index) => row(thing, index, thing.where ? `at ${placeInWeb(thing.where)}` : undefined)).join("\n"))].join("\n\n");
}

/** Of an address at SharePoint: the site and the folders, without the service's own page names. */
function placeInWeb(address) {
	try {
		const { hostname, pathname } = new URL(address);
		return oneLine(`${hostname}${decodeURIComponent(pathname.split("/").slice(0, -1).join("/"))}`, 200);
	} catch {
		return "SharePoint";
	}
}

async function listFiles(files, { folder, site, limit = 50 }, signal) {
	if (folder && site) throw new PlainError("Give a folder or a site, not both.");
	if (site) {
		if (!files.settings.parts.includes("sites")) throw new PlainError("SharePoint isn't switched on for rooms. The person can switch it on on this connector's page in Settings, Connectors.");
		const { items } = await files.account.list(`/sites/${at(site)}/drives`, { $select: "id,name" }, { signal, most: 100 });
		return items.length ? [`${count(items.length, "library", "libraries")} in this site. list_files with an id as folder shows what is in one.`, wrapForeign(items.map((one, index) => `${index + 1}. ${oneLine(one.name ?? "", 200)}\n   id: ${makeId(one.id, "root")}`).join("\n"))].join("\n\n") : "This site has no library the person can open.";
	}
	const place = folder ? readId(folder) : { drive: await files.own(signal), item: "root" };
	let answer;
	try {
		answer = await files.account.list(`${pathOf(place)}/children`, { $select: FIELDS, $top: Math.min(200, limit), $orderby: "name" }, { signal, most: limit });
	} catch (error) {
		if (error instanceof MicrosoftTrouble && [400, 404].includes(error.status)) throw new PlainError("There is no folder with that id any more. Look again and use an id from there.");
		throw error;
	}
	const things = answer.items.map(describe);
	return things.length ? [`${answer.more ? "The first " : ""}${count(things.length, "thing")} in this folder, by name.`, wrapForeign(things.map((thing, index) => row(thing, index, "")).join("\n"))].join("\n\n") : "This folder is empty.";
}

async function openFile(files, { id, into }, signal) {
	if (!into) throw new PlainError("Files can't be opened from here.");
	const thing = await files.at(id, signal);
	if (thing.folder) throw new PlainError(`"${thing.name}" is a folder. list_files with its id shows what is in it.`);
	if (thing.notebook) throw new PlainError(`"${thing.name}" is a notebook, which can't be opened here.`);
	const { saved, left } = await putFiles(into, [{ name: thing.name, size: thing.size, read: () => files.account.bytes(`${pathOf(readId(thing.id))}/content`, { signal, most: ONE_FILE }) }]);
	if (!saved.length) throw new PlainError(`${wrapForeign(oneLine(thing.name, 200))} couldn't be opened: ${left[0].why}.`);
	return { text: wrapForeign(`${saved[0].name} (${saySize(saved[0].size)})${thing.by ? `, last changed by ${thing.by} on ${sayDay(thing.when)}` : ""}`), meta: { [FILES_SAVED]: saved } };
}

async function listSites(files, { text }, signal) {
	const words = text?.replace(/["\\():<>=*]/g, " ").trim();
	const { items, more } = await files.account.list(words ? "/sites" : "/me/followedSites", { ...(words ? { search: words } : {}), $select: "id,displayName,webUrl" }, { signal, most: 50 });
	if (!items.length) return words ? "No SharePoint site the person can open fits that." : "The person follows no SharePoint site. Look for one by a word of its name.";
	return [`${more ? "The first " : ""}${count(items.length, "site")}${words ? "" : " the person follows. With `text` others can be found"}. list_files with an id as site shows its libraries.`, wrapForeign(items.map((one, index) => `${index + 1}. ${oneLine(one.displayName ?? "", 200)}\n   id: ${one.id}\n   ${oneLine(one.webUrl ?? "", 300)}`).join("\n"))].join("\n\n");
}

// ── Changing ────────────────────────────────────────────────────────────────

/** Names OneDrive doesn't take, or that would show another one than they are. */
function goodName(name) {
	const said = name.trim();
	if (!said || said.length > 200 || DISGUISE.test(said) || /["*:<>?/\\|\r\n]/.test(said) || /^\.|\.$/.test(said)) throw new PlainError(`OneDrive can't take the name "${oneLine(name, 120)}". Use a plain one without " * : < > ? / \\ |`);
	return said;
}

/** What the card adds beside the name the person agrees to: where it is now. */
const whereNow = (thing) => ({ title: thing.name, now: { place: thing.place || "OneDrive" } });
const tellThings = (signal, things) => tellBeforeAsking(signal, { things: Object.fromEntries(things.filter(([id]) => id).map(([id, thing]) => [id, whereNow(thing)])) });

async function saveToOneDrive(files, args, signal) {
	const [folder, ready] = await Promise.all([files.folder(args.folder, signal), filesToSend(args).catch((error) => { throw error instanceof PlainError ? new PlainError(error.message.replaceAll("Nothing was sent", "Nothing was saved").replace(", which mail servers don't take", "").replace("can't be sent", "can't be saved")) : error; })]);
	if (!ready.length) throw new PlainError("Nothing was saved. Name at least one file of this room in `files`.");
	for (const file of ready) goodName(file.filename);
	const there = await Promise.all(ready.map((file) => files.inFolder(folder, file.filename, signal)));
	const blocked = there.filter((one) => one?.folder);
	if (blocked.length) throw new PlainError(`Nothing was saved. In "${folder.name}" there is a folder called "${blocked[0].name}".`);
	const old = there.filter(Boolean).map((one) => one.name);
	if (old.length && !args.replace) throw new PlainError(`Nothing was saved. In "${folder.name}" there is already: ${old.join(", ")}. Give the file another name, or set replace to true when the person wants the new one in its place.`);
	if (!old.length && args.replace) throw new PlainError(`Nothing was saved. In "${folder.name}" there is no file of that name to replace. Leave replace out.`);
	tellThings(signal, args.folder ? [[args.folder.id, folder]] : []);
	const done = [];
	for (const file of ready) {
		const behavior = { "@microsoft.graph.conflictBehavior": args.replace ? "replace" : "fail" };
		const place = `${pathOf(folder)}:/${at(file.filename)}:`;
		try {
			if (file.content.length <= IN_ONE_GO) await files.account.change("PUT", `${place}/content`, file.content, { signal, query: behavior, type: "application/octet-stream" });
			else {
				const { uploadUrl } = await files.account.change("POST", `${place}/createUploadSession`, { item: behavior }, { signal });
				await files.account.upload(uploadUrl, file.content, { signal });
			}
		} catch (error) {
			if (!done.length || !(error instanceof MicrosoftTrouble)) throw error;
			throw new PlainError(`${done.join(", ")} ${done.length === 1 ? "is" : "are"} in OneDrive now, but "${file.filename}" isn't: ${error.detail}`);
		}
		done.push(file.filename);
	}
	return `Saved in OneDrive, in "${folder.name}": ${done.join(", ")}.${args.replace ? " The older version is kept there under Version history." : ""}`;
}

async function createFolder(files, args, signal) {
	const name = goodName(args.name);
	const folder = await files.folder(args.in_folder, signal);
	if (await files.inFolder(folder, name, signal)) throw new PlainError(`Nothing was changed. In "${folder.name}" there is already something called "${name}".`);
	tellThings(signal, args.in_folder ? [[args.in_folder.id, folder]] : []);
	const made = describe(await files.account.change("POST", `${pathOf(folder)}/children`, { name, folder: {}, "@microsoft.graph.conflictBehavior": "fail" }, { signal }));
	return `The folder "${name}" is in OneDrive now, in "${folder.name}".\nid: ${made.id}`;
}

async function moveFile(files, args, signal) {
	if (!args.to_folder && !args.to_start && args.new_name === undefined) throw new PlainError("Say where it goes in to_folder, or its new_name.");
	if (args.to_folder && args.to_start) throw new PlainError("Give to_folder or to_start, not both.");
	const thing = await files.named(args, signal);
	const goes = args.to_folder || args.to_start;
	const folder = goes ? await files.folder(args.to_folder, signal) : null;
	const name = args.new_name === undefined ? undefined : goodName(args.new_name);
	const end = (text) => /\.[a-z0-9]{1,8}$/i.exec(text)?.[0]?.toLowerCase() ?? "";
	if (name !== undefined && !thing.folder && end(name) !== end(thing.name)) throw new PlainError(`Nothing was changed. "${thing.name}" ends in "${end(thing.name)}", and its new name has to as well, or no program opens it.`);
	if (folder && await files.inFolder(folder, name ?? thing.name, signal)) throw new PlainError(`Nothing was changed. In "${folder.name}" there is already something called "${name ?? thing.name}".`);
	tellThings(signal, [[args.id, thing], [args.to_folder?.id, folder]]);
	await files.account.change("PATCH", pathOf(readId(thing.id)), { ...(folder ? { parentReference: folder.item === "root" ? { id: await files.rootId(signal) } : { id: folder.item } } : {}), ...(name === undefined ? {} : { name }) }, { signal });
	return `"${thing.name}"${name === undefined ? "" : ` is called "${name}" now`}${folder ? `${name === undefined ? "" : " and"} is in "${folder.name}" now` : ""}.`;
}

async function deleteFile(files, args, signal) {
	const thing = await files.named(args, signal);
	if (thing.folder && args.whole_folder !== true) throw new PlainError(`"${thing.name}" is a folder with ${count(thing.inside, "thing")} in it. Set whole_folder to true when the person wants the folder gone with everything in it.`);
	if (!thing.folder && args.whole_folder) throw new PlainError(`"${thing.name}" is a file, not a folder. Leave whole_folder out.`);
	tellThings(signal, [[args.id, thing]]);
	await files.account.change("DELETE", pathOf(readId(thing.id)), undefined, { signal });
	return `"${thing.name}" is in OneDrive's recycle bin now, where the person can bring it back.`;
}

async function shareFile(files, args, signal) {
	const people = args.people.map((given) => readRecipient(given, (why) => new PlainError(`"${oneLine(given, 120)}" can't be used: ${why}`), sameAddress));
	if (args.message !== undefined && (DISGUISE.test(args.message) || !args.message.isWellFormed())) throw new PlainError("The message has hidden or broken characters in it. Write it without them.");
	const thing = await files.named(args, signal);
	tellThings(signal, [[args.id, thing]]);
	const answer = await files.account.change("POST", `${pathOf(readId(thing.id))}/invite`, { recipients: people.map(({ address }) => ({ email: address })), roles: [args.may === "edit" ? "write" : "read"], requireSignIn: true, sendInvitation: true, ...(args.message ? { message: args.message } : {}) }, { signal });
	const failed = (answer.value ?? []).filter((one) => one?.error).length;
	if (failed) return `Microsoft shared "${thing.name}" with ${people.length - failed} of ${people.length} people. Tell the person, so that they can look in OneDrive who has it.`;
	return `Shared "${thing.name}"${thing.folder ? ", the folder with everything in it," : ""} with ${people.map(({ address }) => address).join(", ")}, who can ${args.may === "edit" ? "read and change" : "read"} it after signing in. Microsoft mails them the link.`;
}

// ── What the assistant is told ──────────────────────────────────────────────

const id = z.string().min(1).max(1500).describe("Its id, exactly as another tool of this app gave it.");
const name = z.string().min(1).max(400).describe("Its name, as shown. It has to fit the id: the person decides by the name.");
const folder = (what) => z.strictObject({ id, name }).describe(what);
const CHANGE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true };

/** `part`: what has to be switched on; `sites` alone is enough to look. */
export const FILE_TOOLS = [
	{
		name: "search_files",
		title: "Search files",
		description: "Finds files by words in their name or text: in the person's OneDrive, and in SharePoint and what others share with them where that is switched on. Gives ids for open_file.",
		annotations: LOOKING,
		parts: ["files", "sites"],
		schema: z.strictObject({ text: z.string().min(1).max(300).describe("The words to look for."), limit: z.number().int().min(1).max(50).default(20).describe("The most files to list.") }),
		run: searchFiles,
	},
	{
		name: "list_files",
		title: "List files",
		description: "Shows what is in a folder of OneDrive or SharePoint, by name. Without a folder: what lies at the start of the person's OneDrive. With a site from list_sites: its libraries.",
		annotations: LOOKING,
		parts: ["files", "sites"],
		schema: z.strictObject({ folder: id.optional().describe("The folder's id, as search_files or list_files gave it."), site: z.string().min(1).max(500).optional().describe("A SharePoint site's id, from list_sites."), limit: z.number().int().min(1).max(200).default(50).describe("The most to list.") }),
		run: listFiles,
	},
	{
		name: "open_file",
		title: "Open a file",
		description: "Opens a file from OneDrive or SharePoint: a copy is put into this room's Files, where read_file reads PDF, Word, Excel, PowerPoint, text and pictures. It changes nothing in the account. Up to 25 MB.",
		annotations: LOOKING,
		parts: ["files", "sites"],
		schema: z.strictObject({ id }),
		adds: { into: byTheApp.into },
		ms: FILES_MS,
		run: openFile,
	},
	{
		name: "list_sites",
		title: "Find SharePoint sites",
		description: "Finds SharePoint sites the person can open, by a word of their name. Without a word: the ones they follow. Rooms only read SharePoint.",
		annotations: LOOKING,
		parts: ["sites"],
		schema: z.strictObject({ text: z.string().max(200).optional().describe("A word of the site's name.") }),
		run: listSites,
	},
	{
		name: "save_to_onedrive",
		title: "Save files in OneDrive",
		description: "Puts files of this room into the person's OneDrive. The person is asked first. Nobody else sees them unless the folder is shared.",
		annotations: { ...CHANGE, destructiveHint: true },
		parts: ["files"],
		schema: z.strictObject({
			files: z.array(z.string().min(1).max(2000)).min(1).max(20).describe("Each the path of a file in this room's folder, or the name of one of the room's Files."),
			folder: folder("Where they go. Without it: the start of OneDrive.").optional(),
			replace: z.boolean().optional().describe("True when a file of the same name is there and the person wants the new one in its place."),
		}),
		adds: { attached: byTheApp.attached },
		ms: FILES_MS,
		run: saveToOneDrive,
	},
	{
		name: "create_onedrive_folder",
		title: "Make a folder in OneDrive",
		description: "Makes a new folder in the person's OneDrive.",
		annotations: CHANGE,
		parts: ["files"],
		schema: z.strictObject({ name: z.string().min(1).max(200).describe("What the new folder is called."), in_folder: folder("The folder it goes into. Without it: the start of OneDrive.").optional() }),
		run: createFolder,
	},
	{
		name: "move_onedrive_file",
		title: "Move or rename in OneDrive",
		description: "Moves a file or folder of the person's OneDrive to another folder there, gives it another name, or both.",
		annotations: CHANGE,
		parts: ["files"],
		schema: z.strictObject({ id, name, to_folder: folder("The folder it goes to.").optional(), to_start: z.boolean().optional().describe("True to move it out of all folders, to the start of OneDrive."), new_name: z.string().min(1).max(200).optional().describe("Its new name, with the same ending.") }),
		run: moveFile,
	},
	{
		name: "delete_onedrive_file",
		title: "Delete in OneDrive",
		description: "Moves a file or folder of the person's OneDrive to its recycle bin.",
		annotations: { ...CHANGE, destructiveHint: true },
		parts: ["files"],
		schema: z.strictObject({ id, name, whole_folder: z.boolean().optional().describe("For a folder, required as true: it goes with everything in it.") }),
		run: deleteFile,
	},
	{
		name: "share_onedrive_file",
		title: "Share from OneDrive",
		description: "Lets people open a file or folder of the person's OneDrive. Microsoft mails each of them a link, which only opens after they sign in. It never makes a link for everybody. Only for people the person named.",
		annotations: { ...CHANGE, destructiveHint: true },
		parts: ["files"],
		schema: z.strictObject({ id, name, people: z.array(z.string().min(3).max(400)).min(1).max(20).describe("Who may open it, each as name@example.com."), may: z.enum(["read", "edit"]).describe("What they may do with it. Choose read unless the person wants them to change it."), message: z.string().max(2000).optional().describe("What the person writes to them, in the mail with the link.") }),
		run: shareFile,
	},
];
