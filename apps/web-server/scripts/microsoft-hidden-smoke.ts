// Connecting a Microsoft account is either there for everybody or nowhere. As
// long as exxperts isn't registered at Microsoft (EXXPERTS_AT_MICROSOFT), no
// list, window, task, answer of a room, page of the guide or line of the news
// may speak of it, and the server connects none. Once it is registered, the
// guide and the news have to speak of it. The words in the lists on the page
// are connector-directory-entries-smoke's.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-microsoft-hidden-")));
process.env.HOME = process.env.USERPROFILE = home;
process.env.EXXPERTS_DATA_DIR = path.join(home, "data");
for (const name of ["EXXPERTS_MICROSOFT_APP", "EXXPERTS_MICROSOFT_STAND_IN"]) delete process.env[name];
fs.mkdirSync(path.join(home, ".exxperts", "agent"), { recursive: true });

const { EXXPERTS_AT_MICROSOFT, isMicrosoftId } = await import("../src/everyday-apps/microsoft-tools.mjs");
const { microsoftOffered } = await import("../src/everyday-apps/microsoft-offered.js");
const { startMicrosoftSignIn } = await import("../src/everyday-apps/microsoft-sign-in.js");
const { connectMail } = await import("../src/everyday-apps/everyday-connect.js");
const { buildRoomScopedProxyDescription } = await import("../../../pi-package/extensions/mcp/room-scope.js");
const { askedApp } = await import("../../web-ui/src/asked-app.js");
const { connectLinkApp } = await import("../../web-ui/src/everyday-apps/connect-store.js");
const { notYetLine } = await import("../../web-ui/src/connector-not-yet.js");

const root = fileURLToPath(new URL("../../../", import.meta.url));
const read = (file: string) => fs.readFileSync(path.join(root, file), "utf8");
const guide = fs.readdirSync(path.join(root, "docs")).filter((name) => name.endsWith(".md")).map((name) => ({ name, text: read(`docs/${name}`) }));
const news = read("CHANGELOG.md").split(/^## /m)[1]!;
/** Speaks of connecting the account, not of a call in Teams, a folder of OneDrive's or the link of an Outlook calendar. */
const CONNECTS = /connect(?:s|ed)?[^.\n]{0,30}\bmicrosoft\b(?! 365)|sign(?:ed)?[- ]in (?:with|to) microsoft|google,? (?:and|or|,)? ?microsoft|microsoft (?:account|connects)|app registrations|from teams at/gi;
const speaks = (text: string) => [...text.replace(/exxperts can't\s+sign in/g, "").matchAll(CONNECTS)].map(([words]) => words);
const EXAMPLE = "1a2b3c4d-1a2b-4a2b-8a2b-1a2b3c4d5e6f";
const start = (extra = {}) => startMicrosoftSignIn({ holder: "private", clientId: EXAMPLE, parts: ["mail"], may: "read", ...extra });

try {
	assert.ok(EXXPERTS_AT_MICROSOFT === "" || isMicrosoftId(EXXPERTS_AT_MICROSOFT), "the number at Microsoft is a whole one");
	const offered = EXXPERTS_AT_MICROSOFT !== "";
	assert.equal(microsoftOffered(), offered);
	const room = await buildRoomScopedProxyDescription("some-room");
	assert.match(room, /#connect-google/, "the room is told what can be connected");
	if (offered) {
		assert.ok(guide.some(({ text }) => text.includes("## Connect Microsoft\n")) && speaks(news).length > 0, "It can be connected, so the guide and the news have to say so: undo the commit that took it out of them.");
		assert.match(room, /#connect-microsoft/);
		console.log("microsoft hidden smoke ok: it is registered, and the guide speaks of it");
	} else {
		for (const { name, text } of guide) assert.deepEqual(speaks(text), [], `docs/${name} speaks of a Microsoft account, which nobody can connect yet`);
		assert.deepEqual(speaks(news), [], "the news of this version speak of a Microsoft account");
		assert.doesNotMatch(room, /microsoft|onedrive|sharepoint|teams/i, "what a room is told");
		assert.equal(connectLinkApp("#connect-microsoft"), null, "an old link in an answer opens no window");
		for (const asked of ["What did Jon write in the Teams chat?", "Find the offer in OneDrive"]) assert.equal(askedApp(asked), null, asked);
		for (const asked of ["outlook", "teams", "sharepoint", "onedrive"]) assert.match(notYetLine(asked) ?? "", /can't be connected yet/, asked);
		await assert.rejects(start(), /can't be connected yet/);
		await assert.rejects(connectMail({ address: "anna@outlook.example", provider: "outlook", password: "x" }), /can't sign in with Microsoft yet/);
		console.log("microsoft hidden smoke ok: nothing speaks of it, and nothing connects it");
	}
	// With an app at Microsoft, or a check's stand-in, the server has it whole.
	process.env.EXXPERTS_MICROSOFT_APP = EXAMPLE;
	assert.equal(microsoftOffered(), true);
	assert.match(await buildRoomScopedProxyDescription("some-room"), /OneDrive, SharePoint, Teams, .*\[Connect Microsoft\]\(#connect-microsoft\)/s);
	await assert.rejects(start({ parts: [] }), /at least one thing/, "the sign-in is there again");
	await assert.rejects(connectMail({ address: "anna@outlook.example", provider: "outlook", password: "x" }), /Connect your Microsoft account instead/);
} finally {
	fs.rmSync(home, { recursive: true, force: true });
}
process.exit(0);
