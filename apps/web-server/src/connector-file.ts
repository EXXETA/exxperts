/**
 * A connector that comes as one file to open (.mcpb, and .dxt as it was called before): a zip with a program and a
 * manifest that says how to start it, what it asks the person for, and on which computers it runs. Opening one only
 * unpacks and reads it (unpacked-package.ts). Once the person has seen what it is and said yes, its folder moves to
 * where it stays and it becomes a connector like any program typed by hand: same rooms, same questions, same Remove,
 * which takes the folder too. The page never sends a command back: what runs is what was read here.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { type ConnectorSetup, ConnectorSetupError, filledSetup, missingField, readConnectorEntry, type SetupField, shownField } from "./connector-setup.js";
import { withoutHidden } from "./connector-shown.js";
import { addConnectorEntry, McpAdminError, ownConnectorEntries, replaceConnectorEntry } from "./mcp-admin.js";
import { clearWaiting, dropWaiting, keepWaiting, packageDirOf, packagesDir, PackageError, removePackageDir, settlePackage, unpackZip, waitingDir, waitingPackage } from "./unpacked-package.js";

export const CONNECTOR_FILE_LINES = {
	noManifest: "This file doesn't hold a connector.",
	unknown: "This connector's file says nothing exxperts can start.",
	otherComputers: (for_: readonly string[]) => `This connector runs on ${for_.join(" and ")} only, not on this computer.`,
	needed: (label: string) => `Fill in "${label}".`,
	notThere: (label: string) => `"${label}" isn't on this computer. Check the path.`,
} as const;

/** What the page shows before anything is added. */
export interface ConnectorFileReview {
	token: string;
	name: string;
	version: string | null;
	author: string | null;
	description: string | null;
	website: string | null;
	/** What it runs with: a program of its own, or one the computer needs for it. */
	runs: "own" | "node" | "python" | "uv";
	/** The command and settings it will be started with, as this computer reads them, its own folder still by its mark. */
	starts: Pick<ConnectorSetup, "command" | "args" | "env">;
	/** The program it starts isn't in the file: it is one of this computer's, whichever that is. */
	elsewhere: boolean;
	tools: string[];
	fields: SetupField[];
}

interface Waiting { setup: ConnectorSetup; runs: ConnectorFileReview["runs"] }
type Fields = Record<string, unknown>;
const isFields = (value: unknown): value is Fields => typeof value === "object" && value !== null && !Array.isArray(value);
const line = (value: unknown, most: number): string | null => (typeof value === "string" && value.trim() ? withoutHidden(value).replace(/\s+/g, " ").trim().slice(0, most) || null : null);

const COMPUTERS: Readonly<Record<string, string>> = { darwin: "Mac", win32: "Windows", linux: "Linux" };

/** The places a manifest may name, as this computer has them. */
const places = (dir: string): Readonly<Record<string, string>> => ({ __dirname: dir, HOME: os.homedir(), DESKTOP: path.join(os.homedir(), "Desktop"), DOCUMENTS: path.join(os.homedir(), "Documents"), DOWNLOADS: path.join(os.homedir(), "Downloads"), "/": path.sep, pathSeparator: path.sep });
const withPlaces = (text: string, dir: string): string => text.replace(/\$\{(__dirname|HOME|DESKTOP|DOCUMENTS|DOWNLOADS|\/|pathSeparator)\}/g, (_, place: string) => places(dir)[place]!);
const OWN_FOLDER = "${__dirname}";
/** Any other mark is nobody's: left in, it would be filled from exxperts' own environment at the start, where keys can be. What is left may make a new one, so it is looked at again. */
function withoutOthers(text: string, fields: readonly SetupField[]): string {
	const without = text.replace(/\$\{[^}]*\}|\$env:\w+/g, (mark) => (mark === OWN_FOLDER || fields.some((field) => field.find === mark) ? mark : ""));
	return without === text ? text : withoutOthers(without, fields);
}
const mapped = (setup: Pick<ConnectorSetup, "command" | "args" | "env">, each: (text: string) => string): Pick<ConnectorSetup, "command" | "args" | "env"> => ({ command: each(setup.command!), ...(setup.args ? { args: setup.args.map(each) } : {}), ...(setup.env ? { env: Object.fromEntries(Object.entries(setup.env).map(([key, value]) => [key, each(value)])) } : {}) });

function fieldOf(key: string, about: unknown, dir: string): SetupField | null {
	if (!isFields(about)) return null;
	const yesNo = about.type === "boolean";
	const many = about.multiple === true && !yesNo;
	const given = (Array.isArray(about.default) ? about.default : about.default === undefined || about.default === null ? [] : [about.default]).filter((one) => ["string", "number", "boolean"].includes(typeof one)).map((one) => withPlaces(String(one), dir));
	const kind = yesNo ? "yes-no" : about.type === "number" ? "number" : about.type === "directory" ? "folder" : about.type === "file" ? "file" : undefined;
	const value = given.join("\n");
	return shownField({
		find: `\${user_config.${key}}`,
		label: line(about.title, 100) ?? key,
		...(line(about.description, 300) ? { hint: line(about.description, 300)! } : {}),
		secret: about.sensitive === true,
		...(about.required === true ? {} : { optional: true as const }),
		...(value ? { value } : {}),
		...(kind ? { kind } : {}),
		...(many ? { many: true as const } : {}),
		...(typeof about.min === "number" ? { min: about.min } : {}),
		...(typeof about.max === "number" ? { max: about.max } : {}),
	});
}

/** How the manifest in `dir` starts its program, its paths still by their marks (`${__dirname}`). */
export function readConnectorManifest(dir: string, platform: NodeJS.Platform = process.platform): { review: Omit<ConnectorFileReview, "token">; setup: ConnectorSetup } {
	let manifest: unknown;
	try {
		manifest = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8").replace(/^\uFEFF/, ""));
	} catch {
		throw new PackageError(CONNECTOR_FILE_LINES.noManifest);
	}
	if (!isFields(manifest) || !isFields(manifest.server)) throw new PackageError(CONNECTOR_FILE_LINES.noManifest);
	const { server } = manifest;
	const computers = isFields(manifest.compatibility) && Array.isArray(manifest.compatibility.platforms) ? manifest.compatibility.platforms.filter((one): one is string => typeof one === "string") : [];
	if (computers.length > 0 && !computers.includes(platform)) throw new PackageError(CONNECTOR_FILE_LINES.otherComputers(computers.map((one) => COMPUTERS[one] ?? one)));
	const config = isFields(server.mcp_config) ? server.mcp_config : {};
	const overrides = isFields(config.platform_overrides) && isFields(config.platform_overrides[platform]) ? config.platform_overrides[platform] as Fields : {};
	const how = { ...config, ...overrides, env: { ...(isFields(config.env) ? config.env : {}), ...(isFields(overrides.env) ? overrides.env : {}) } } as Fields;
	const type = ["node", "python", "uv", "binary"].includes(server.type as string) ? server.type as string : "";
	const entry = typeof server.entry_point === "string" ? server.entry_point.replace(/^\.\//, "") : "";
	const start = `\${__dirname}/${entry}`;
	// A manifest may leave out how its kind is always started.
	const command = typeof how.command === "string" && how.command.trim() ? how.command.trim() : !entry ? "" : type === "node" || type === "python" ? type : type === "uv" ? "uv" : type === "binary" ? start : "";
	const args = Array.isArray(how.args) ? how.args.map(String) : how.command ? [] : type === "uv" ? ["run", "--directory", "${__dirname}", entry] : type === "binary" ? [] : [start];
	const setup = readConnectorEntry(line(manifest.display_name, 64) ?? line(manifest.name, 64) ?? "", { command, args, env: how.env });
	if (!setup?.command) throw new PackageError(CONNECTOR_FILE_LINES.unknown);
	const base = path.posix.basename(setup.command.replaceAll("\\", "/")).replace(/\.exe$/i, "").toLowerCase();
	const runs = base === "node" ? "node" : /^python[\d.]*$/.test(base) ? "python" : base === "uv" || base === "uvx" ? "uv" : "own";
	// Only what it asks for by itself: another mark in its command is its own business.
	const fields = Object.entries(isFields(manifest.user_config) ? manifest.user_config : {}).map(([key, about]) => fieldOf(key, about, dir)).filter((field) => field !== null);
	const author = isFields(manifest.author) ? line(manifest.author.name, 100) : line(manifest.author, 100);
	const website = [manifest.homepage, manifest.documentation, isFields(manifest.repository) ? manifest.repository.url : manifest.repository].map((one) => line(one, 300)).find((one) => one !== null && /^https:\/\//.test(one)) ?? null;
	const own = `${OWN_FOLDER}/`, inFile = setup.command.startsWith(own) && !path.posix.normalize(setup.command.slice(own.length).replaceAll("\\", "/")).startsWith("..");
	return {
		review: { name: setup.name, version: line(manifest.version, 40), author, description: line(manifest.description, 400), website, runs, starts: mapped(setup, (text) => withoutOthers(withPlaces(text, OWN_FOLDER), fields)), elsewhere: !inFile && (runs === "own" || (runs !== "node" && /[\\/]/.test(setup.command))), tools: (Array.isArray(manifest.tools) ? manifest.tools : []).map((tool) => (isFields(tool) ? line(tool.name, 100) : null)).filter((name) => name !== null).slice(0, 200), fields },
		setup: { ...setup, fields },
	};
}

/** Opens an uploaded file and reads it; nothing in it runs. */
export async function openConnectorFile(buffer: Buffer): Promise<ConnectorFileReview> {
	const dir = waitingDir("connector-programs");
	try {
		await unpackZip(buffer, dir);
		const { review, setup } = readConnectorManifest(dir);
		return { token: keepWaiting<Waiting>("connector-programs", dir, { setup, runs: review.runs }), ...review };
	} catch (error) {
		fs.rmSync(dir, { recursive: true, force: true });
		throw error;
	}
}

const PACKAGE_KEY = "exxpertsPackage";
/** exxperts' own Node.js runs what asks for Node.js, so nobody has to install it. */
const programFor = (runs: Waiting["runs"], command: string, platform: NodeJS.Platform): string => (runs === "node" ? process.execPath : runs === "python" && !/[\\/]/.test(command) ? (platform === "win32" ? "python" : "python3") : command);

/** `setup` with what the person filled in, or why it can't be, as the page is told it. */
export function filledPackage(setup: ConnectorSetup, values: Readonly<Record<string, string>>): ReturnType<typeof filledSetup> {
	try {
		return filledSetup(setup, values);
	} catch (error) {
		throw error instanceof ConnectorSetupError ? new PackageError(error.message) : error;
	}
}

/** The entry a filled setup becomes once its folder is `dir`. */
export function connectorFileEntry({ setup, runs }: Waiting, values: Readonly<Record<string, string>>, dir: string, platform: NodeJS.Platform = process.platform): { command: string; args?: string[]; env?: Record<string, string> } {
	const missing = missingField(setup, values);
	if (missing) throw new PackageError(CONNECTOR_FILE_LINES.needed(missing.label));
	for (const field of setup.fields) {
		if (field.kind !== "folder" && field.kind !== "file") continue;
		for (const place of (values[field.find] ?? field.value ?? "").split("\n").map((one) => one.trim()).filter(Boolean)) {
			// A folder the manifest proposes may not be there: said here, as the program would only stop with it.
			if (!fs.existsSync(place)) throw new PackageError(CONNECTOR_FILE_LINES.notThere(place));
		}
	}
	// Its own marks first, so a value the person typed is never read as one.
	const { command, args, env } = filledPackage({ ...setup, ...mapped(setup, (text) => withoutOthers(withPlaces(text, dir), setup.fields)) }, values);
	let program = programFor(runs, command!, platform);
	if (runs === "own" && packageDirOf("connector-programs", program)) {
		if (!fs.existsSync(program) && platform === "win32" && fs.existsSync(`${program}.exe`)) program += ".exe";
		// Zips made on Windows don't say which file is a program.
		if (platform !== "win32" && fs.existsSync(program)) fs.chmodSync(program, 0o700);
	}
	return { command: path.isAbsolute(program) ? path.normalize(program) : program, ...(args?.length ? { args } : {}), ...(env ? { env } : {}) };
}

export async function addConnectorFile(token: string, name: unknown, values: unknown): Promise<{ name: string }> {
	const { dir: waits, about } = waitingPackage<Waiting>("connector-programs", token);
	const filled = isFields(values) ? Object.fromEntries(Object.entries(values).filter((one): one is [string, string] => typeof one[1] === "string")) : {};
	const shown = line(name, 64) ?? about.setup.name;
	// Read once where it waits, so what is missing is said while the page can still send it again.
	connectorFileEntry(about, filled, waits);
	const dir = settlePackage(token, shown);
	try {
		const added = await addConnectorEntry(shown, { ...connectorFileEntry(about, filled, dir), [PACKAGE_KEY]: { runs: about.runs, folder: path.basename(dir) } });
		return { name: added.name };
	} catch (error) {
		// Not added, so it waits again: a name that is taken is changed on the same page.
		fs.renameSync(dir, waits);
		if (error instanceof McpAdminError) throw new ConnectorFileKept(error.message, error.statusCode, keepWaiting("connector-programs", waits, about));
		fs.rmSync(waits, { recursive: true, force: true });
		throw error;
	}
}

/** Not added for a reason the person can mend; the file waits under a new token. */
export class ConnectorFileKept extends PackageError {
	constructor(message: string, statusCode: number, readonly token: string) {
		super(message, statusCode);
	}
}

export const closeConnectorFile = (token: string): void => dropWaiting(token);

/** The folder a removed connector's program was in goes with it. */
export function forgetConnectorFile(entry: unknown): void {
	if (!isFields(entry) || !(PACKAGE_KEY in entry)) return;
	const own = entry[PACKAGE_KEY], folder = isFields(own) && typeof own.folder === "string" ? packageDirOf("connector-programs", path.join(packagesDir("connector-programs"), own.folder)) : null;
	const dir = folder ?? [entry.command, ...(Array.isArray(entry.args) ? entry.args : [])].filter((one): one is string => typeof one === "string").map((one) => packageDirOf("connector-programs", one)).find((one) => one !== null);
	if (dir) removePackageDir("connector-programs", dir);
}

/** At the start: what an earlier run left waiting goes, and an update can have moved the Node.js that exxperts runs with, and these programs run with it. */
export async function refreshConnectorFiles(): Promise<void> {
	for (const kind of ["connector-programs", "plugins"] as const) clearWaiting(kind);
	for (const [name, entry] of Object.entries(await ownConnectorEntries())) {
		if (!isFields(entry) || !isFields(entry[PACKAGE_KEY]) || entry[PACKAGE_KEY].runs !== "node" || entry.command === process.execPath || fs.existsSync(String(entry.command))) continue;
		await replaceConnectorEntry(name, { ...entry, command: process.execPath }, { quietly: true });
	}
}
