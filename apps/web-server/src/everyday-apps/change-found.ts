/**
 * A change in a person's everyday app as the finder looks for it: the letter's or the event's own words, and what was
 * done, in the app's. Only what was carried out, or may have been: a mail that got a no was never sent, and finding it
 * among the ones that were would say so.
 */
import { listRoomJobs } from "../room-jobs/jobs-store.js";
import { type EverydayStep, partsThatGo, readEverydayStep, UNSURE } from "./call-shown.js";
import type { StepItem } from "./chat-steps.js";
import { isServiceApp, serviceDid, serviceMayHave, serviceOfTool } from "./service-words.js";

export interface ChangeFound {
	id: string;
	/** What was done: "Mail sent". */
	did: string;
	/** Each person, line and text for itself. */
	words: string[];
	at?: number;
}

const DID: Readonly<Record<string, readonly [done: string, unsure: string]>> = {
	send_mail: ["Mail sent", "Mail, may be sent"],
	answer_invitation_by_mail: ["Invitation answered", "Invitation, may be answered"],
	invite_by_mail: ["Invitation sent", "Invitation, may be sent"],
	change_invitation_by_mail: ["Invitation changed", "Invitation, may be changed"],
	call_off_by_mail: ["Event called off", "Event, may be called off"],
	save_draft: ["Draft saved", "Draft, may be saved"],
	organise_mail: ["Mails changed", "Mails, may be changed"],
	add_event: ["Event added", "Event, may be added"],
	change_event: ["Event changed", "Event, may be changed"],
	remove_event: ["Event removed", "Event, may be removed"],
	answer_invitation: ["Invitation answered", "Invitation, may be answered"],
};
/** Slack, Google Drive, Notion and Linear in the words of their own page. */
function inService({ app, tool, parts }: EverydayStep): readonly [string, string] {
	const { did } = serviceDid(isServiceApp(app) ? app : serviceOfTool(tool) ?? "slack", tool, parts);
	return [did, serviceMayHave(did)];
}

/** The person's own address stands in every one of them, and the rest of a call is nobody's words. */
const NOT_LOOKED_FOR: readonly string[] = ["From", "Also in the call"];

function wordsOf(step: EverydayStep): string[] {
	return partsThatGo(step.parts ?? []).flatMap((part): string[] => {
		if (part.kind === "note" || (part.kind === "line" && NOT_LOOKED_FOR.includes(part.label))) return [];
		if (part.kind === "who") return part.people;
		if (part.kind === "mails") return part.mails.flatMap(({ subject, from }) => [subject, from]);
		if (part.kind === "files") return part.files.map((file) => file.name);
		return [part.value];
	}).filter((words) => words.trim());
}

function found(id: string, step: EverydayStep, unsure: boolean, at?: number): ChangeFound | null {
	const words = wordsOf(step);
	return words.length > 0 ? { id, did: (Object.hasOwn(DID, step.tool) ? DID[step.tool]! : inService(step))[unsure ? 1 : 0], words, ...(at ? { at } : {}) } : null;
}

/** A step of a chat; null for every other item. */
export function changeFoundIn(raw: unknown): ChangeFound | null {
	const item = raw as StepItem | null;
	if (item?.kind !== "tool" || item.streaming === true || typeof item.id !== "string") return null;
	const unsure = item.status === "error" && typeof item.result === "string" && UNSURE.test(item.result);
	if (item.status !== "done" && !unsure) return null;
	const step = readEverydayStep(item.details?.everyday);
	return step?.parts ? found(item.id, step, unsure, step.at ?? (typeof item.ts === "number" ? item.ts : undefined)) : null;
}

/** What scheduled tasks kept for the person's yes, once it was carried out. */
export function changesFoundInTasks(roomId: string): ChangeFound[] {
	return listRoomJobs(roomId).flatMap(({ id, held, state, endedAt }) => {
		if (!held?.card.parts || state !== "done" || !endedAt) return [];
		// Only the parts and the tool's name are read of it.
		return found(id, { app: serviceOfTool(held.call.tool) ?? "mail", tool: held.call.tool, parts: held.card.parts }, false, endedAt) ?? [];
	});
}
