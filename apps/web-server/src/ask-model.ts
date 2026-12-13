// The model picked in Ask your rooms: kept for it alone, so it never moves the
// Memory model or a room's own. Until one is picked, the Memory model answers;
// a pick kept but unreadable is no pick, and the person picks again, so their
// notes never go to a model they did not choose.
// Only on the desktop: on a shared server the Memory model always does.
//
// File: <app state>/ask-your-rooms-model.json = { "schemaVersion": 1, "provider": string, "model": string }.

import fs from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "@exxeta/exxperts-runtime";
import { productAppStatePath } from "../../../pi-package/product-state-paths.js";

export type AskModel = { provider: string; model: string };

const pickFile = () => productAppStatePath("ask-your-rooms-model.json");

/** A model as a request or the file gives it, or null. */
export function askModelFrom(raw: unknown): AskModel | null {
	const { provider, model } = (raw ?? {}) as Record<string, unknown>;
	return typeof provider === "string" && provider && typeof model === "string" && model ? { provider, model } : null;
}

export type AskModelPick = { is: "none" } | { is: "picked"; model: AskModel } | { is: "unreadable" };

/** The pick kept: none made, the model, or a file that can't be read as one. */
export function readAskModelPick(): AskModelPick {
	let text: string;
	try {
		text = fs.readFileSync(pickFile(), "utf-8");
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "ENOENT" ? { is: "none" } : { is: "unreadable" };
	}
	try {
		const model = askModelFrom(JSON.parse(text));
		return model ? { is: "picked", model } : { is: "unreadable" };
	} catch {
		return { is: "unreadable" };
	}
}

export function writeAskModelPick({ provider, model }: AskModel): void {
	fs.mkdirSync(path.dirname(pickFile()), { recursive: true });
	writeFileAtomic(pickFile(), `${JSON.stringify({ schemaVersion: 1, provider, model }, null, 2)}\n`);
}
