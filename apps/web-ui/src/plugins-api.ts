// Plugins: skills, commands and connectors that come together (web-server plugins/). Everything of one is added and removed on this computer only.
import type { PluginAdded, PluginReview } from "../../web-server/src/plugins/plugin-add";
import type { FoundPlugin, PluginUpload } from "../../web-server/src/plugins/plugin-routes";
import { fetchJson } from "./api";

export type { FoundPlugin, PluginReview, PluginUpload };
export type PluginElsewhere = PluginUpload["elsewhere"][number];
export type PluginAddedAnswer = Omit<PluginAdded, "plugin"> & { id: string; title: string };
/** One that is added, with what of it is still there. */
export interface AddedPlugin { id: string; name: string; title: string; version: string | null; description: string | null; author: string | null; website: string | null; repository?: string; addedAt: string; skills: string[]; /** Those of them the person has changed. */ changed: string[]; connectors: Array<{ name: string; shown: string }> }

const post = <T,>(path: string, body: object): Promise<T> => fetchJson<T>(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

export const fetchPlugins = (): Promise<AddedPlugin[]> => fetchJson<{ plugins: AddedPlugin[] }>("/api/plugins").then((answer) => answer.plugins);
/** One of what a scan or an opened file found, whole: nothing of it is added by looking. */
export const lookAtPlugin = (token: string, name: string): Promise<PluginReview> => post("/api/plugins/look", { token, name });
export const addPlugin = (token: string, name: string, chosen: { skills: string[]; seen: Record<string, string>; connectors: Array<{ key: string; name: string; values: Readonly<Record<string, string>> }> }): Promise<PluginAddedAnswer> => post("/api/plugins/add", { token, name, ...chosen });
export const removePlugin = (id: string): Promise<{ removed: string; kept: string[] }> => fetchJson(`/api/plugins/${encodeURIComponent(id)}`, { method: "DELETE" });
