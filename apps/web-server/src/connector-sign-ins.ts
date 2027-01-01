/**
 * Which sign-in a connector is on, for a step kept until the person says yes (room-jobs/held-step.ts). A connector's entry
 * holds a mail account's settings, but not who signed in through the browser: signed in again as somebody else, Google Drive
 * looks the same there, and a step kept for one account would go out from the other. So each sign-in and sign-out leaves a new
 * mark here. It says nothing about the account.
 */
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "@exxeta/exxperts-runtime";
import { stateHome } from "../../../pi-package/product-state-paths.js";
import { connectorWhere, pinOf } from "./connector-tool-choices.js";

const file = () => path.join(process.env.PI_CODING_AGENT_DIR || path.join(stateHome(), ".exxperts", "agent"), "connector-sign-ins.json");

function read(): Record<string, string> {
	try {
		const marks: unknown = JSON.parse(fs.readFileSync(file(), "utf8"));
		if (marks && typeof marks === "object" && !Array.isArray(marks)) return marks as Record<string, string>;
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
	}
	throw new Error("the connectors' sign-in marks can't be read");
}

/** Called as a sign-in begins, before it can save anything, and as one is dropped. A file that can't be read starts anew: every mark in it then differs. */
export function markConnectorSignIn(name: string): void {
	let marks: Record<string, string> = {};
	try {
		marks = read();
	} catch {}
	const next = Object.fromEntries([...Object.entries(marks).filter(([other]) => other !== name), [name, randomUUID()]]);
	writeFileAtomic(file(), `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
}

/** Its own mark alone: a name such as "constructor" finds something in every object. */
function markOf(name: string): string | null {
	const marks = read();
	return Object.hasOwn(marks, name) ? marks[name]! : null;
}

/** The pin of a connector as it is now: where it is, its settings, and its sign-in. Throws when that can't be told. */
export const connectorAccountPin = (name: string, definition: Record<string, unknown> | undefined): string => pinOf(JSON.stringify([connectorWhere(definition), markOf(name)]));
