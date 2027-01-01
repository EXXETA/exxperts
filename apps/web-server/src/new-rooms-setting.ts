/**
 * How a new room starts where this computer can protect it: it works by itself, or it asks first. One choice for the
 * whole app, made in Settings, "What rooms may do", at the computer only. It decides what the app gives a room without
 * being asked, and only then: a room already there never changes by it, and what is chosen in a room itself always wins.
 *
 * File: new-rooms.json in the app's own data = { "schemaVersion": 1, "ask": true }. No file: they work by themselves,
 * as before there was a choice. One that is there and can't be read or holds anything else: they ask.
 */
import fs from "node:fs";
import { writeFileAtomic } from "@exxeta/exxperts-runtime";
import { ensureProductAppStateRoot, productAppStatePath } from "../../../pi-package/product-state-paths.js";

const FILE = () => productAppStatePath("new-rooms.json");

export function newRoomsAsk(): boolean {
	try {
		const stored = JSON.parse(fs.readFileSync(FILE(), "utf8"));
		return !(stored?.schemaVersion === 1 && stored.ask === false);
	} catch (error) {
		return (error as NodeJS.ErrnoException).code !== "ENOENT";
	}
}

export function setNewRoomsAsk(ask: boolean): void {
	ensureProductAppStateRoot();
	writeFileAtomic(FILE(), `${JSON.stringify({ schemaVersion: 1, ask })}\n`, { mode: 0o600 });
}
