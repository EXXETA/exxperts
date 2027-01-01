// Two windows sign in at once, at Google or at Microsoft, each for a room of its own: each hears only of the sign-in it began.
// The one begun first is over, also while the second is only getting ready, and never takes the other's account for its room.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { GOOGLE_CLIENT, startGoogleStandIn } from "./everyday-google-stand-in.mjs";
import { MICROSOFT_APP, startMicrosoftStandIn } from "./everyday-microsoft-stand-in.mjs";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-two-sign-ins-"));
const google = await startGoogleStandIn(), microsoft = await startMicrosoftStandIn("private");
// No browser opens: with nothing on its path, the link is only given back.
Object.assign(process.env, { HOME: home, USERPROFILE: home, EXXPERTS_DATA_DIR: path.join(home, "data"), PATH: home, EXXPERTS_GOOGLE_STAND_IN: google.url, EXXPERTS_MICROSOFT_STAND_IN: microsoft.url });
try {
	const { googleSignInNow, startGoogleSignIn } = await import("../src/everyday-apps/google-sign-in.js");
	const { microsoftSignInNow, startMicrosoftSignIn } = await import("../src/everyday-apps/microsoft-sign-in.js");
	const services = [
		["Google", () => startGoogleSignIn({ ...GOOGLE_CLIENT, parts: ["gmail"], may: "read" }), googleSignInNow],
		["Microsoft", () => startMicrosoftSignIn({ holder: "private", clientId: MICROSOFT_APP, parts: ["mail"], may: "read" }), microsoftSignInNow],
	] as const;
	for (const [name, start, look] of services) {
		const over = async (attempt: string) => {
			for (let tries = 0; tries < 200; tries += 1) {
				const { state } = look(attempt);
				if (state !== "waiting" && state !== "trying") return state;
				await new Promise((resolve) => setTimeout(resolve, 100));
			}
			return "waiting";
		};
		const first = await start();
		assert.equal(look(first.attempt).state, "waiting");
		const second = await start();
		assert.ok(second.state === "waiting" && first.state === "waiting");
		assert.equal(look(first.attempt).state, "none", `${name}: the first window waits for the second one's sign-in`);
		await assert.rejects(fetch(first.link), `${name}: the first one still takes an answer`);
		assert.equal((await fetch(second.link)).status, 200);
		assert.equal(await over(second.attempt), "done", JSON.stringify(look(second.attempt)));
		assert.equal(look(first.attempt).state, "none", `${name}: the first window takes the second one's account`);

		const [one, other] = await Promise.all([start(), start()]);
		const states = [one, other].map(({ attempt }) => look(attempt).state).sort();
		assert.deepEqual(states, ["none", "waiting"], `${name}: two begun at once`);
	}
	console.log("✓ each window hears only of the sign-in it began, and the one before it is over");
	console.log("everyday two sign ins smoke passed");
} finally {
	await Promise.all([google.close(), microsoft.close()]);
	fs.rmSync(home, { recursive: true, force: true });
}
process.exit(0);
