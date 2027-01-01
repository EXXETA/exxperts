import type { SkillFields, SkillText, SkillToEdit, SkillVersions, SkillVersionText } from "../../web-server/src/skill-edit-shapes";
import { apiFetch, fetchJson } from "./api";
import type { SkillListItem } from "./skills-api";

/** Changing a skill of one's own, and its earlier versions (web-server skill-edit-routes.ts). */

const at = (id: string, rest = ""): string => `/api/skills/${encodeURIComponent(id)}${rest}`;
const sent = (method: string, body: unknown): RequestInit => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

export const openSkillToEdit = (id: string, signal?: AbortSignal): Promise<SkillToEdit> => fetchJson(at(id, "/edit"), signal ? { signal } : {});

/** Keeps what is typed so far beside the skill. A 409 brings what another window kept meanwhile. */
export const keepTyped = (id: string, body: { from: string; base: SkillText; text: string; aside?: boolean }, keepalive = false): Promise<Response> => apiFetch(at(id, "/edit"), { ...sent("POST", body), keepalive });

/** Lets go of what is typed and not saved. */
export const dropTyped = (id: string): Promise<unknown> => fetchJson(at(id, "/edit"), { method: "DELETE" });

/** Saves the skill over the version the person began from. `waits`: the version last known to be kept beside it, which goes with the save. `aside`: they chose the other text, and theirs is only kept among the versions. */
export const saveSkill = (id: string, from: string, { name, line, instructions }: SkillFields, waits: string, aside = false): Promise<Response> =>
	apiFetch(at(id), sent("PUT", { id, from, displayName: name, description: line, instructions, waits, ...(aside ? { aside } : {}) }));

export const copySkill = (id: string): Promise<SkillListItem> => fetchJson(at(id, "/copy"), { method: "POST" });

export const readSkillVersions = (id: string): Promise<SkillVersions> => fetchJson(at(id, "/versions"));
export const readSkillVersion = (id: string, version: string): Promise<SkillVersionText> => fetchJson(at(id, `/versions/${encodeURIComponent(version)}`));

/** The skill as version `to` had it. `from`: the version it has now, as the person sees it. */
export const goBackToSkill = (id: string, to: string, from: string): Promise<{ autoUpdateOff?: true }> => fetchJson(at(id, "/versions/back"), sent("POST", { version: to, from }));
