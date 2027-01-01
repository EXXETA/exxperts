// Plugins (plugin-read.ts, plugin-add.ts): what a scan or an opened file holds of them, the look at one, adding, the list and removing.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import JSZip from "jszip";
import { McpAdminError } from "../mcp-admin.js";
import { app } from "../server-app.js";
import { isSharedServer } from "../server-hooks.js";
import { looksLikeZip } from "../skills-library.js";
import { getCheckout, keepCheckout, registerCheckout } from "../skills-repo-fetch.js";
import { PackageError, unpackZip } from "../unpacked-package.js";
import { addedBefore, addPlugin, listedPlugins, type PluginChoice, type PluginSource, removePlugin, reviewPlugin } from "./plugin-add.js";
import { findPlugins, findPluginsInUpload, type PluginElsewhere, type PluginRead, type PluginsFound } from "./plugin-read.js";
import { PLUGINS_OFFERED } from "./plugins-offered.js";

const NOT_HERE = PLUGINS_OFFERED ? "Plugins can't be added on a shared server." : "Plugins can't be added in this version.";
const notHere = (): boolean => !PLUGINS_OFFERED || isSharedServer();
const GONE = "This took too long, so what was read was put away. Look at the address again, or open the file again.";
const UNPACKED = { bytes: 200 * 1024 * 1024, files: 10_000 } as const;

/** One found, as a row of the list. */
export interface FoundPlugin { path: string; name: string; title: string; description: string | null; skills: number; connectors: number; added: boolean }
export interface PluginsAnswer { plugins: FoundPlugin[]; elsewhere: PluginElsewhere[] }
export interface PluginUpload extends PluginsAnswer { token: string; source: string }

const inShort = (source: PluginSource, plugin: PluginRead): FoundPlugin => ({ path: plugin.path, name: plugin.name, title: plugin.title, description: plugin.description, skills: plugin.parts.length, connectors: plugin.connectors.length, added: addedBefore(source, plugin) !== null });

/** What the scan of a repository answers beside its skills; nothing on a shared server, and nothing when it holds no plugin. */
export function pluginsOfCheckout(source: PluginSource): Partial<PluginsAnswer> {
	if (notHere()) return {};
	const found = findPlugins(source.dir);
	return found.plugins.length + found.elsewhere.length > 0 ? { plugins: found.plugins.map((one) => inShort(source, one)), elsewhere: found.elsewhere } : {};
}

/** What a checkout holds, read again by its token: an opened file is read by its name too. */
function foundIn(token: string): { source: NonNullable<ReturnType<typeof getCheckout>>; found: PluginsFound } {
	const source = getCheckout(token);
	if (!source) throw new PackageError(GONE, 410);
	keepCheckout(token);
	const file = source.origin ? undefined : /^file (.+)$/.exec(source.source)?.[1];
	return { source, found: (file === undefined ? findPlugins(source.dir) : findPluginsInUpload(source.dir, file)) ?? { plugins: [], elsewhere: [] } };
}

/** An opened zip that holds a plugin or several skills; null for any other file, which is a skill by itself. */
export async function pluginsOfUpload(fileName: string, buffer: Buffer): Promise<PluginUpload | null> {
	if (notHere() || !looksLikeZip(buffer)) return null;
	const names = await JSZip.loadAsync(buffer).then((zip) => Object.keys(zip.files), () => []);
	const manifests = names.filter((name) => /(?:^|\/)SKILL\.md$/.test(name)).length;
	if (manifests < 2 && !names.some((name) => /(?:^|\/)(?:plugin|marketplace)\.json$/.test(name))) return null;
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-plugin-"));
	let found: PluginsFound | null = null;
	try {
		await unpackZip(buffer, dir, UNPACKED);
		found = findPluginsInUpload(dir, fileName);
	} finally {
		if (!found) fs.rmSync(dir, { recursive: true, force: true });
	}
	if (!found) return null;
	const source = `file ${path.basename(fileName) || "plugin.zip"}`;
	return { token: registerCheckout(dir, source), source: fileName, plugins: found.plugins.map((one) => inShort({ dir, source }, one)), elsewhere: [] };
}

type Reply = { code: (c: number) => { send: (b: unknown) => unknown } };
function refused(reply: Reply, error: unknown, fallback: string) {
	if (error instanceof PackageError || error instanceof McpAdminError) return reply.code(error.statusCode).send({ error: error.message });
	app.log.warn({ err: (error as Error).message }, fallback);
	return reply.code(500).send({ error: fallback });
}

function pluginIn(body: { token?: unknown; name?: unknown }) {
	const { source, found } = foundIn(String(body.token ?? ""));
	const plugin = found.plugins.find((one) => one.name === body.name);
	if (!plugin) throw new PackageError(GONE, 410);
	return { source, plugin };
}

app.get("/api/plugins", async () => ({ plugins: notHere() ? [] : await listedPlugins() }));

app.post("/api/plugins/look", async (req, reply) => {
	if (notHere()) return reply.code(403).send({ error: NOT_HERE });
	try {
		const { source, plugin } = pluginIn((req.body ?? {}) as object);
		return await reviewPlugin(source, plugin);
	} catch (error) {
		return refused(reply, error, "This plugin couldn't be read.");
	}
});

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
/** The person's choice as it was sent; what isn't text is left out. */
function choiceOf(body: Record<string, unknown>): PluginChoice {
	const connectors = Array.isArray(body.connectors) ? body.connectors.filter(isRecord) : [];
	const texts = (record: unknown): Record<string, string> => Object.fromEntries(Object.entries(isRecord(record) ? record : {}).filter((pair): pair is [string, string] => typeof pair[1] === "string"));
	return {
		seen: texts(body.seen),
		skills: Array.isArray(body.skills) ? body.skills.filter((one): one is string => typeof one === "string") : [],
		connectors: connectors.map((one) => ({ key: String(one.key ?? ""), name: String(one.name ?? ""), values: texts(one.values) })),
	};
}

app.post("/api/plugins/add", async (req, reply) => {
	if (notHere()) return reply.code(403).send({ error: NOT_HERE });
	const body = isRecord(req.body) ? req.body : {};
	try {
		const { source, plugin } = pluginIn(body);
		const { plugin: record, ...added } = await addPlugin(source, plugin, choiceOf(body));
		return { id: record.id, title: record.title, ...added };
	} catch (error) {
		return refused(reply, error, "This plugin couldn't be added.");
	}
});

app.delete("/api/plugins/:id", async (req, reply) => {
	if (notHere()) return reply.code(403).send({ error: NOT_HERE });
	try {
		return await removePlugin(String((req.params as { id: string }).id));
	} catch (error) {
		return refused(reply, error, "This plugin couldn't be removed.");
	}
});
