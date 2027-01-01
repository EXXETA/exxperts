import fs from "node:fs";
import path from "node:path";
import { everydaySecretOf } from "./everyday-apps/everyday-connect.js";
import type { SecretRef } from "./everyday-apps/key-store.mjs";
import { mcpServersKeyOf } from "./mcp-status.js";
import { keyNoteFile, notedKeys } from "./saved-sign-ins/keys.js";

/** One the key store itself holds; on Windows it is in the settings, sealed, and goes with the folder. */
type StoredSecret = Extract<SecretRef, { id: string }>;

/** What one data folder keeps in the computer's key store: the keys of its saved sign-ins and its connected apps' passwords; null when a list of them can't be read. */
function secretsIn(tree: string): StoredSecret[] | null {
	const keys = signInKeysIn(tree), passwords = passwordsIn(tree);
	return keys && passwords && [...keys, ...passwords];
}

function signInKeysIn(tree: string): StoredSecret[] | null {
	const file = path.join(tree, path.basename(keyNoteFile()));
	if (!fs.existsSync(file)) return [];
	const keys = notedKeys(file);
	return keys.length > 0 ? keys.filter((secret): secret is StoredSecret => "id" in secret) : null;
}

function passwordsIn(tree: string): StoredSecret[] | null {
	const file = path.join(tree, "agent", "mcp.json");
	if (!fs.existsSync(file)) return [];
	try {
		const read = JSON.parse(fs.readFileSync(file, "utf-8")), key = mcpServersKeyOf(read);
		return key ? Object.values(read[key] as Record<string, unknown>).map(everydaySecretOf).filter((secret): secret is StoredSecret => !!secret && "id" in secret) : [];
	} catch {
		return null;
	}
}

/**
 * What only the profile about to be deleted keeps in the key store. It lies in the computer's key store, outside its folder,
 * so deleting the folder alone would leave them there for good. A profile copied from another shares its passwords, and
 * those stay; so do all of them when another profile's list can't be read, because it may name them.
 */
export function secretsOnlyIn(home: string, profiles: readonly string[], name: string): StoredSecret[] {
	if (!profiles.includes(name)) return [];
	// A profile somebody copied by hand holds its data without the inner folder until it is opened once.
	const placesOf = (profile: string) => [path.join(home, `.exxperts-${profile}`, ".exxperts"), path.join(home, `.exxperts-${profile}`)];
	const mine = placesOf(name).flatMap((tree) => secretsIn(tree) ?? []);
	const others = [path.join(home, ".exxperts"), ...profiles.filter((other) => other !== name).flatMap(placesOf)].map(secretsIn);
	if (others.includes(null)) return [];
	const used = new Set(others.flatMap((secrets) => secrets!.map((secret) => secret.id)));
	return mine.filter((secret) => !used.has(secret.id));
}
