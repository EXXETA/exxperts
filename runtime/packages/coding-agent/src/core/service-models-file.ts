/**
 * What each service last said it offers, kept beside the models file, so a
 * start without the network has the list of the day before. Only names,
 * numbers and days are in it: a request's address and headers never come from it.
 */
import { readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { keptServiceModels, type ServiceModelList, useServiceModels } from "@exxeta/exxperts-ai";
import { getAgentDir } from "../config.js";
import { writeFileAtomic } from "./safe-write.js";

export type KeptServiceModels = ServiceModelList & { at: number };

const FILE = "service-models.json";
let read: string | undefined;
let lists: Record<string, KeptServiceModels> = {};

export function serviceModelsKeptBeside(modelsJsonPath: string): void {
	const file = join(dirname(modelsJsonPath), FILE);
	if (read === file) return;
	read = file;
	for (const provider of Object.keys(lists)) useServiceModels(provider, undefined);
	lists = {};
	let kept: unknown;
	try {
		kept = JSON.parse(readFileSync(file, "utf8"));
	} catch {
		// None yet, or not readable: the services are asked again.
	}
	for (const [provider, value] of Object.entries(kept && typeof kept === "object" ? kept : {})) {
		const list = keptServiceModels(value);
		const at = (value as { at?: unknown } | null)?.at;
		if (!list || typeof at !== "number") continue;
		lists[provider] = { ...list, at };
		useServiceModels(provider, list);
	}
}

/** What this service last said, or undefined where it never did. */
export function serviceModelsOf(provider: string): KeptServiceModels | undefined {
	serviceModelsKeptBeside(join(getAgentDir(), "models.json"));
	return lists[provider];
}

/** Keeps a service's answer in place of the one before, or forgets it with the key it was given for. */
export function keepServiceModels(provider: string, list: ServiceModelList | undefined, at: number = Date.now()): void {
	if (!serviceModelsOf(provider) && !list) return;
	const { [provider]: _before, ...others } = lists;
	lists = list ? { ...others, [provider]: { ...list, at } } : others;
	useServiceModels(provider, list);
	const file = join(getAgentDir(), FILE);
	try {
		if (Object.keys(lists).length === 0) rmSync(file, { force: true });
		else writeFileAtomic(file, `${JSON.stringify(lists)}\n`);
	} catch {
		// Known until the app ends.
	}
}
