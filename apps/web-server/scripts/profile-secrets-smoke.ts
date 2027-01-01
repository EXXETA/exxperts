// Deleting a data profile takes the passwords only it uses out of the computer's key store (profile-secrets.ts):
// one that another profile shares stays, and all stay when another profile's list can't be read.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SETTINGS_VARIABLE } from "../src/everyday-apps/everyday-rights.js";
import { EVERYDAY_APP_KEY } from "../src/everyday-apps/everyday-tools.js";
import { secretsOnlyIn } from "../src/profile-secrets.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-profile-secrets-"));
const account = (app: "mail" | "calendar", secret: object) => ({ command: "node", args: ["program.mjs"], env: { [SETTINGS_VARIABLE]: Buffer.from(JSON.stringify({ v: 1, kind: "password", secret })).toString("base64url") }, [EVERYDAY_APP_KEY]: app });
const stored = (id: string) => ({ in: "secret-service", id });
const write = (tree: string, text: string) => {
	fs.mkdirSync(path.join(home, tree, "agent"), { recursive: true });
	fs.writeFileSync(path.join(home, tree, "agent", "mcp.json"), text);
};
const lists = (servers: Record<string, unknown>) => JSON.stringify({ mcpServers: servers });
const gone = (name: string, profiles = ["work", "copy", "empty"]) => secretsOnlyIn(home, profiles, name).map((secret) => secret.id).sort();

try {
	write(".exxperts", lists({ mail: account("mail", stored("mail-home")) }));
	write(".exxperts-work/.exxperts", lists({ mail: account("mail", stored("mail-work")), calendar: account("calendar", stored("calendar-work")), jira: { url: "https://jira.example.com" }, sealed: account("mail", { in: "windows-user", sealed: "x" }) }));
	// Copied by hand and never opened: its data lies without the inner folder.
	write(".exxperts-copy", lists({ mail: account("mail", stored("mail-home")), other: account("mail", stored("mail-copy")) }));
	fs.mkdirSync(path.join(home, ".exxperts-empty"));

	assert.deepEqual(gone("work"), ["calendar-work", "mail-work"]);
	assert.deepEqual(gone("copy"), ["mail-copy"]);
	assert.deepEqual(gone("empty"), []);
	console.log("  ok  a profile's own passwords go with it, and one it shares with another stays");

	assert.deepEqual(gone("../.exxperts"), []);
	assert.deepEqual(gone("Work"), []);
	console.log("  ok  a name that is no profile's reads nothing");

	write(".exxperts-copy", "{ not json");
	assert.deepEqual(gone("work"), []);
	console.log("  ok  another profile whose list can't be read may share them, so all stay");
	console.log("profile secrets smoke passed");
} finally {
	fs.rmSync(home, { recursive: true, force: true });
}
