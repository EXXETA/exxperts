// Notifications on a paired phone, from the computer's switch to the notification: a real server, a scripted model, a
// push service of the smoke's own, and Chromium as the phone, whose service worker gets each push as the browser hands it over.
//
// N1 the seal is the standard's (RFC 8291's own example), and an address that is no push service's is refused
// N2 off until the computer's switch; a phone can't move that switch, and says where it is
// N3 the phone turns them on in a tap, and the first notification says so
// N4 a room asks while the phone is put away: the push service gets one fixed word and no room, name or question; the
//    phone shows the room and what it asks; a tap opens the room, where one tap answers
// N5 the answer that came with the phone away is told once, with its words; read, it is told no more
// N6 a long job that asks, a mail that waits for a yes and a job that ends are told
// N7 a hidden room is told to no phone, and a phone that can't reach the computer says so without a name
// N8 a removed phone, a phone that took its permission back, and the computer's switch off: nothing is sent any more
// N9 a restart tells nothing twice, and a shared server offers none of it
// N10 a scheduled task that failed is told once, not again while it keeps failing, and not when the person ran or stopped it
// N11 a reminder that is due is told by what it says, once
// N12 a message that couldn't be answered with the phone away is told so, without the words of the answer before it
// N13 a wake the push service couldn't take is tried again a few times: it arrives once, not at all for what is over by then
//
// Run: npm run smokes -- phone-notifications
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { chromium, type Page, type Worker } from "playwright";
import { newPushKeys, pushToken, readPushAddress, sealForPhone } from "../src/phone/web-push.js";
import { assert, inChat, openPhoneWorld } from "./phone-smoke-parts.js";
import { waitEvery } from "./smoke-wait.js";

{
	const executable = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!executable || !fs.existsSync(executable)) {
		console.log("SKIPPED: phone-notifications-smoke (Chromium not installed)");
		process.exit(0);
	}
}
const waitUntil = waitEvery(100, 20_000);
const raw = (value: string) => Buffer.from(value, "base64url");

// N1
{
	const sealed = sealForPhone(Buffer.from("When I grow up, I want to be a watermelon"), { p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", auth: "BTBZMqHH6r4Tts7J_aSIgg" }, { privateKey: raw("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"), salt: raw("DGv6ra1nlYgDCS1FRnbzlw") });
	assert(sealed.toString("base64url") === "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN", `N1: the standard's own example, got ${sealed.toString("base64url")}`);
	const keys = newPushKeys();
	const [head, claims, signature] = pushToken("https://web.push.apple.com/abc", keys).slice("vapid t=".length).split(",")[0]!.split(".");
	const point = raw(keys.publicKey);
	const publicKey = crypto.createPublicKey({ key: { kty: "EC", crv: "P-256", x: point.subarray(1, 33).toString("base64url"), y: point.subarray(33).toString("base64url") }, format: "jwk" });
	assert(crypto.verify("sha256", Buffer.from(`${head}.${claims}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, raw(signature!)), "N1: the token is signed with the key the phone has");
	assert(JSON.parse(raw(claims!).toString()).aud === "https://web.push.apple.com", "N1: and is for that push service alone");
	const good = { p256dh: keys.publicKey, auth: "BTBZMqHH6r4Tts7J_aSIgg" };
	for (const endpoint of ["https://fcm.googleapis.com/fcm/send/abc", "https://web.push.apple.com/abc", "https://updates.push.services.mozilla.com/wpush/v2/abc"]) assert(readPushAddress({ endpoint, keys: good }), `N1: ${endpoint} is a push service`);
	for (const endpoint of ["http://fcm.googleapis.com/x", "https://127.0.0.1/x", "https://router.local/x", "https://fcm.googleapis.com.evil.example/x", "https://evilpush.apple.com.example/x", "https://notpush.services.mozilla.com:8443/x", "https://user@web.push.apple.com/x", "file:///etc/passwd"]) assert(!readPushAddress({ endpoint, keys: good }), `N1: ${endpoint} is refused`);
	assert(!readPushAddress({ endpoint: "https://web.push.apple.com/abc", keys: { p256dh: "AAAA", auth: "AAAA" } }), "N1: and so are keys that are none");
	console.log("ok N1 the seal and the addresses");
}

// The push service: keeps what it gets, and opens the seal as the phone would.
const phoneKeys = crypto.createECDH("prime256v1");
phoneKeys.generateKeys();
const phoneAuth = crypto.randomBytes(16);
const got: { at: string; headers: http.IncomingHttpHeaders; body: Buffer }[] = [];
let answerWith = 201;
const sent = (): number => got.length;
const service = http.createServer((req, res) => {
	const parts: Buffer[] = [];
	req.on("data", (part) => parts.push(part));
	req.on("end", () => { got.push({ at: String(req.url), headers: req.headers, body: Buffer.concat(parts) }); res.writeHead(answerWith).end(); });
});
await new Promise<void>((resolve) => service.listen(0, "127.0.0.1", resolve));
const serviceUrl = `http://127.0.0.1:${(service.address() as AddressInfo).port}`;
function opened(body: Buffer): string {
	const salt = body.subarray(0, 16), theirs = body.subarray(21, 86), sealed = body.subarray(86);
	const hkdf = (secret: Buffer, by: Buffer, info: Buffer | string, length: number) => Buffer.from(crypto.hkdfSync("sha256", secret, by, info, length));
	const secret = hkdf(phoneKeys.computeSecret(theirs), phoneAuth, Buffer.concat([Buffer.from("WebPush: info\0"), phoneKeys.getPublicKey(), theirs]), 32);
	const open = crypto.createDecipheriv("aes-128-gcm", hkdf(secret, salt, "Content-Encoding: aes128gcm\0", 16), hkdf(secret, salt, "Content-Encoding: nonce\0", 12));
	open.setAuthTag(sealed.subarray(-16));
	return Buffer.concat([open.update(sealed.subarray(0, -16)), open.final()]).toString().replace(/\x02$/, "");
}

const shots = process.env.PHONE_SHOTS;
const shot = async (page: Page, name: string) => { if (shots) { await page.waitForTimeout(400); await page.screenshot({ path: path.join(shots, `${name}.png`) }); } };
const world = await openPhoneWorld({ env: { EXXPERTS_PHONE_TEST_PUSH: serviceUrl, EXXPERTS_PHONE_TEST_LOOK_MS: "200", EXXPERTS_PHONE_TEST_WATCHED_MS: "2500", EXXPERTS_PHONE_TEST_AGAIN_MS: "1000" } });
// The small headless browser refuses every notification; the full one asks like a phone does.
const browser = await chromium.launch({ channel: "chromium" });
try {
	const travel = await world.room("Travel", { commands: true });
	const kitchen = await world.room("Kitchen");
	let answerNow = () => {};
	world.scripts.push(
		{ when: "rename the ticket", legs: [{ tool: "bash", args: { command: "touch 'Lisbon tickets.jpg'" } }, { say: "Renamed. The tickets are in **Lisbon tickets.jpg**." }] },
		{ when: "plan dinner", legs: [{ say: "-5 °C tonight, so *lentil curry*, salmon, soup.", hold: new Promise<void>((resolve) => { answerNow = resolve; }) }] },
	);
	const { context, page } = await world.phone(browser);
	context.setDefaultTimeout(15_000);
	await context.grantPermissions(["notifications"], { origin: world.phoneUrl });
	// Chromium here has no push service of its own: the smoke's stands in for the browser's address, the rest is real.
	await context.addInitScript({ content: `{
		const keys = ${JSON.stringify({ endpoint: `${serviceUrl}/phone-one`, keys: { p256dh: phoneKeys.getPublicKey("base64url"), auth: phoneAuth.toString("base64url") } })};
		let key = null;
		const address = () => (localStorage.getItem("smoke-address") ? { options: { applicationServerKey: key }, toJSON: () => keys, unsubscribe: async () => { localStorage.removeItem("smoke-address"); return true; } } : null);
		PushManager.prototype.getSubscription = async () => address();
		PushManager.prototype.subscribe = async (options) => { key = options.applicationServerKey.slice().buffer; localStorage.setItem("smoke-address", "1"); return address(); };
	}` });

	// N2
	const row = page.locator(".this-phone .settings-row", { hasText: "Notifications" });
	const openThisPhone = async () => { await page.goto("about:blank"); await page.goto(`${world.phoneUrl}/#/settings/phone`); await row.waitFor(); };
	await openThisPhone();
	assert((await row.innerText()).includes("Switch them on at your computer first"), `N2: the phone says where the switch is, got ${await row.innerText()}`);
	const refused = await context.request.put(`${world.phoneUrl}/api/phone/notifications`, { data: { on: true } });
	assert(refused.status() === 403 && (await refused.json()).code === "remote_local_only", "N2: a phone can't move the computer's switch");
	assert((await context.request.put(`${world.phoneUrl}/api/phone/notifications/address`, { data: { endpoint: `${serviceUrl}/x`, keys: { p256dh: phoneKeys.getPublicKey("base64url"), auth: phoneAuth.toString("base64url") } } })).status() === 409, "N2: nor ask for notifications while it is off");
	const computer = await (await browser.newContext({ viewport: { width: 1280, height: 860 }, ...(shots ? { deviceScaleFactor: 2 } : {}) })).newPage();
	// The tunnel here is plain http, which this browser trusts at 127.0.0.1; a real phone needs the secure address the page is told of.
	await computer.route("**/api/remote/status", async (route) => { const answer = await route.fetch(); await route.fulfill({ response: answer, json: { ...await answer.json(), scheme: "https", dnsName: "desk.example.ts.net" } }); });
	await computer.goto(`${world.baseUrl}/auth/session?token=exxperts-smoke-pinned-auth-token#/rooms`);
	computer.setDefaultTimeout(15_000);
	await computer.getByRole("button", { name: /New room/ }).first().waitFor();
	await computer.keyboard.press("ControlOrMeta+Comma");
	await computer.getByText("Phone access", { exact: true }).first().click();
	await shot(computer, "0-computer-settings");
	const switchThere = computer.getByRole("checkbox", { name: "Notifications on your phone" });
	assert(!(await switchThere.isChecked()), "N2: off to begin with");
	assert((await computer.locator(".settings-row", { has: switchThere }).innerText()).includes("Apple, Google or Mozilla"), "N2: and it says whose service wakes the phone");
	await switchThere.click();
	await waitUntil(() => switchThere.isChecked(), "N2: the computer's switch is on");
	assert(sent() === 0, "N2: nothing was sent yet");
	console.log("ok N2 the computer decides");

	// N3
	await openThisPhone();
	await shot(page, "1-this-phone-off");
	await row.getByRole("checkbox").click();
	await waitUntil(() => row.getByRole("checkbox").isChecked(), "N3: on, on the phone").catch(async (error) => { throw new Error(`${error.message}: ${await row.innerText()}`); });
	await shot(page, "2-this-phone-on");
	await waitUntil(async () => (await computer.locator(".settings-row", { has: switchThere }).innerText()).includes("On for one phone"), "N3: the computer counts the phone");
	await shot(computer, "3-computer-on");
	const cdp = await context.newCDPSession(page);
	const registrations: string[] = [];
	cdp.on("ServiceWorker.workerRegistrationUpdated", ({ registrations: all }) => { for (const each of all) if (!each.isDeleted) registrations.push(each.registrationId); });
	await cdp.send("ServiceWorker.enable");
	await waitUntil(() => registrations.length > 0 && context.serviceWorkers().length > 0, "N3: the service worker runs");
	/** The browser hands the newest push to the service worker, which shows what it finds. */
	const deliver = async () => {
		await cdp.send("ServiceWorker.deliverPushMessage", { origin: world.phoneUrl, registrationId: registrations.at(-1)!, data: opened(got.at(-1)!.body) });
	};
	const worker = (): Worker => context.serviceWorkers()[0]!;
	const shown = () => worker().evaluate(async () => (await (self as any).registration.getNotifications()).map((each: any) => ({ title: each.title, body: each.body, url: each.data?.url })) as { title: string; body: string; url: string }[]);
	const clear = () => worker().evaluate(async () => { for (const each of await (self as any).registration.getNotifications()) each.close(); });
	const pushed = async (count: number, what: string) => { await waitUntil(() => got.length >= count, what); assert(got.length === count, `${what}: once, got ${got.length} of ${count}`); };
	await pushed(1, "N3: the first push");
	await deliver();
	await waitUntil(async () => (await shown()).some((each) => each.title === "Notifications are on"), "N3: the first notification says so").catch(async (error) => { throw new Error(`${error.message}: ${JSON.stringify(await shown())}`); });
	await clear();
	console.log("ok N3 turned on in one tap");

	// N4: the page out of sight, as the phone's own switch to another app leaves it.
	const putAway = (away: boolean) => page.evaluate(`{
		Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "${away ? "hidden" : "visible"}" });
		Object.defineProperty(document, "hidden", { configurable: true, get: () => ${away} });
		document.dispatchEvent(new Event("visibilitychange"));
	}`);
	const enter = async (roomId: string) => { await page.goto(`${world.phoneUrl}/#/room/${roomId}`); await page.locator(".workbench:not(.room-frame) .composer textarea").first().waitFor(); };
	const say = async (words: string) => { await page.locator(".composer textarea").first().fill(words); await page.locator(".send-btn:enabled").first().click(); };
	await enter(travel);
	await say("Please rename the ticket photo");
	await putAway(true);
	await pushed(2, "N4: the phone is woken for the question");
	const wake = got[1]!;
	assert(opened(wake.body) === '{"wake":1}', `N4: with one fixed word, got ${opened(wake.body)}`);
	assert(!/travel|command|lisbon/i.test(JSON.stringify(wake.headers) + wake.at), "N4: and no name in what the push service can read");
	assert(wake.body.length === got[0]!.body.length, "N4: every push is as long as the other");
	await deliver();
	await waitUntil(async () => (await shown()).length > 0, "N4: a notification");
	const asks = (await shown())[0]!;
	assert(asks.title === "Travel needs your answer" && asks.body === "Run this command?" && asks.url === `/#/room/${travel}`, `N4: with the room and what it asks, got ${JSON.stringify(asks)}`);
	await page.goto(`${world.phoneUrl}/#/`);
	await putAway(false);
	await waitUntil(async () => (await shown()).length === 0, "N4: the app in front clears it");
	await worker().evaluate((url) => (self as any).clients.matchAll({ type: "window", includeUncontrolled: true }).then((pages: any[]) => pages[0].postMessage({ type: "exxperts-open", url })), new URL(asks.url, world.phoneUrl).href);
	await page.getByText("Run this command?").first().waitFor();
	await shot(page, "4-opened-from-notification");
	await page.waitForTimeout(800);
	await page.getByRole("button", { name: "Run once" }).click();
	await inChat(page, "Renamed. The tickets are in").waitFor();
	console.log("ok N4 a question reaches the phone, and only a wake reaches the push service");

	// N5
	await enter(kitchen);
	await say("Please plan dinner");
	await waitUntil(() => world.asked.some((body) => body.includes("Please plan dinner")), "N5: the room works");
	await putAway(true);
	await page.waitForTimeout(2_200);
	answerNow();
	await pushed(3, "N5: the phone is woken for the answer, and the question answered at once cost no second push");
	await deliver();
	await waitUntil(async () => (await shown()).length > 0, "N5: a notification");
	const answered = await shown();
	assert(answered.length === 1 && answered[0]!.title === "Kitchen answered" && answered[0]!.body === "-5 °C tonight, so lentil curry, salmon, soup.", `N5: with its first words, plain, got ${JSON.stringify(answered)}`);
	await putAway(false);
	await inChat(page, "lentil curry").first().waitFor();
	await clear();
	console.log("ok N5 an answer that came with the phone away");

	// N12
	let refuseNow = () => {};
	world.scripts.push({ when: "Please plan lunch", legs: [{ refuse: "Incorrect API key provided.", hold: new Promise<void>((resolve) => { refuseNow = resolve; }) }] });
	await say("Please plan lunch");
	await waitUntil(() => world.asked.some((body) => body.includes("Please plan lunch")), "N12: the room asks its AI");
	await page.goto(`${world.phoneUrl}/#/`);
	await putAway(true);
	await page.waitForTimeout(2_200);
	refuseNow();
	await pushed(4, "N12: the phone is woken for the failure");
	await deliver();
	await waitUntil(async () => (await shown()).length > 0, "N12: a notification");
	const failed = await shown();
	assert(failed.length === 1 && failed[0]!.title === "Kitchen couldn't finish" && failed[0]!.body === "Open the room to see why.", `N12: with no words of the answer before it, got ${JSON.stringify(failed)}`);
	await enter(kitchen);
	await putAway(false);
	await clear();
	console.log("ok N12 a message that couldn't be answered with the phone away");

	// N6: a job's file as the jobs keep it, once with a question and once done.
	const jobId = `job_${"a1".repeat(10)}`;
	const jobFile = path.join(world.home, ".exxperts", "app", "personalized-agents", kitchen, "jobs", jobId, "job.json");
	fs.mkdirSync(path.dirname(jobFile), { recursive: true });
	const job = { version: 1, id: jobId, roomId: kitchen, name: "Compare ovens", instructions: "x", model: { provider: "fake-gpt", model: "gpt-fake" }, steps: [], createdAt: Date.now() };
	const setJob = (more: object) => { fs.writeFileSync(`${jobFile}.new`, JSON.stringify({ ...job, ...more })); fs.renameSync(`${jobFile}.new`, jobFile); };
	setJob({ state: "needs_you", question: { text: "Gas or electric?", askedAt: Date.now() } });
	await pushed(5, "N6: the job's question");
	await deliver();
	await waitUntil(async () => (await shown()).some((each) => each.title === "Kitchen needs your answer" && each.body === "Compare ovens: Gas or electric?"), "N6: told with the job's name");
	const call = { server: "mail", tool: "send_mail", args: { to: ["tom@example.org"], text: "Take the gas one." }, pin: "a pin" };
	setJob({ name: "Answer Tom", state: "needs_you", held: { runId: "bg_1", askedAt: Date.now(), call, card: { title: "Send this mail?", connector: "Mail", sent: "To: tom@example.org" } } });
	await pushed(6, "N6: a mail a scheduled task left for a yes");
	await deliver();
	await waitUntil(async () => (await shown()).some((each) => each.title === "Kitchen needs your answer" && each.body === "Answer Tom: Send this mail?"), "N6: told by the task's name, without a word of the mail");
	setJob({ state: "done", result: "# Ovens\n\nThe second one is the **best**, as in ovens_2027_final.xlsx.\n\n| Oven | Price |\n| --- | --- |\n| Neff | 649 |", endedAt: Date.now() });
	await pushed(7, "N6: the job's end");
	await deliver();
	await waitUntil(async () => (await shown()).some((each) => each.title === "Kitchen: Compare ovens is done" && each.body === "Ovens. The second one is the best, as in ovens_2027_final.xlsx."), "N6: and its result");
	await clear();
	console.log("ok N6 long jobs");

	// N10: a scheduled task's runs as they are kept: one that went well, then one that failed, then another.
	const made = await world.json(`/api/persistent-agents/${kitchen}/schedules`, { method: "POST", json: { name: "Weekly shopping", prompt: "Write the list.", type: "once", schedule: new Date(Date.now() + 7 * 24 * 60 * 60_000).toISOString() } });
	assert(made.status < 300, `N10: a task, got ${JSON.stringify(made.body)}`);
	const task = (await world.json(`/api/persistent-agents/${kitchen}/schedules`)).body.jobs[0];
	let runs = 0;
	const ran = (more: { status: "succeeded" | "failed"; reason?: string; trigger?: string }) => {
		const { trigger = "schedule-due", ...rest } = more, runId = `bg_${String(++runs).repeat(32)}`, at = new Date(Date.now() + runs).toISOString();
		const dir = path.join(world.home, ".exxperts", "app", "background-runs", "runs", runId);
		fs.mkdirSync(dir, { recursive: true });
		fs.writeFileSync(path.join(dir, "run.json"), JSON.stringify({ version: 1, runId, kind: "scheduled-prompt", scope: { kind: "persistent-room", roomId: kitchen }, source: { schedulerJobId: task.id, trigger, dueAt: at }, createdAt: at, updatedAt: at, startedAt: at, finishedAt: at, attempts: 1, warnings: [], ...rest }));
	};
	const quiet = async (what: string) => { await page.waitForTimeout(3_000); assert(sent() === 8, `N10: ${what}, got ${sent()}`); };
	ran({ status: "succeeded" });
	ran({ status: "failed", reason: "ai_did_not_answer" });
	await pushed(8, "N10: a task that failed");
	await deliver();
	await waitUntil(async () => (await shown()).some((each) => each.title === "Kitchen couldn't finish its task" && each.body === "Weekly shopping. Open Scheduled to see why." && each.url === "/#/scheduled"), "N10: told by its name, and where the reason stands").catch(async (error) => { throw new Error(`${error.message}: ${JSON.stringify(await shown())}`); });
	ran({ status: "failed", reason: "ai_did_not_answer" });
	await quiet("the same task failing again is not told again");
	ran({ status: "succeeded" });
	ran({ status: "failed", reason: "stopped_by_person" });
	ran({ status: "failed", reason: "ai_did_not_answer", trigger: "manual" });
	await quiet("nor a run the person stopped or started");
	await clear();
	console.log("ok N10 a scheduled task that failed");

	// N7
	assert((await world.json("/api/remote/rooms/exposure", { method: "POST", json: { id: kitchen, exposed: false } })).status === 200, "N7: Kitchen is hidden from phones");
	setJob({ state: "failed", problem: "SECRET-REASON", endedAt: Date.now() + 1 });
	await page.waitForTimeout(1_200);
	assert(sent() === 8, "N7: a hidden room wakes no phone");
	assert(!(await (await context.request.get(`${world.phoneUrl}/api/phone/notices?after=0`)).text()).includes("Kitchen"), "N7: nor does a phone that asks read of it");
	await context.setOffline(true);
	await deliver();
	await waitUntil(async () => (await shown()).some((each) => each.title === "exxperts has something for you"), "N7: a phone without its tunnel says there is something, not what");
	await context.setOffline(false);
	await clear();
	console.log("ok N7 hidden rooms, and a phone out of reach");

	// N8, N9
	const finish = (roomId: string, at: number, more: object = {}) => { const dir = path.join(world.home, ".exxperts", "app", "personalized-agents", roomId, "jobs", jobId); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, "job.json"), JSON.stringify({ ...job, roomId, state: "done", result: "Done.", endedAt: at, ...more })); };
	await world.restart();
	await page.waitForTimeout(1_500);
	assert(sent() === 8, `N9: a restart tells nothing twice, got ${got.length}`);
	finish(travel, Date.now());
	await pushed(9, "N9: and what is new after it is told");
	answerWith = 410;
	finish(travel, Date.now() + 10);
	await pushed(10, "N8: the push service says the address is gone");
	answerWith = 201;
	finish(travel, Date.now() + 20);
	await page.waitForTimeout(1_000);
	assert(sent() === 10 && (await world.json("/api/phone/notifications")).body.phones === 0, "N8: so it is used no more");
	await openThisPhone();
	await row.getByRole("checkbox").click();
	await pushed(11, "N8: turned on again");
	// N11: a reminder is told by what it says and in time, and its room's own words to it are told no second time.
	await clear();
	assert((await world.json(`/api/persistent-agents/${travel}/schedules`, { method: "POST", json: { name: "Remind me to ring the ferry", prompt: "Remind me to ring the ferry.", type: "once", schedule: new Date(Date.now() + 1_500).toISOString() } })).status < 300, "N11: a reminder");
	await pushed(12, "N11: it is due");
	await deliver();
	await waitUntil(async () => (await shown()).some((each) => each.title === "Ring the ferry" && each.body === "Your reminder in Travel." && each.url === `/#/room/${travel}`), "N11: told by what is to be done").catch(async (error) => { throw new Error(`${error.message}: ${JSON.stringify(await shown())}`); });
	await page.waitForTimeout(4_000);
	assert(sent() === 12, `N11: once, whatever became of its run, got ${sent()}`);
	console.log("ok N11 a reminder that is due");
	// N13
	await clear();
	const count = sent(), stays = async (more: number, what: string) => { await page.waitForTimeout(3_000); assert(sent() === count + more, `N13: ${what}, got ${sent() - count}`); };
	answerWith = 503;
	finish(travel, Date.now() + 40);
	await pushed(count + 1, "N13: the push service can't take it");
	answerWith = 201;
	await pushed(count + 2, "N13: it is tried again");
	await stays(2, "and once taken no more");
	await deliver();
	await waitUntil(async () => (await shown()).some((each) => each.title === "Travel: Compare ovens is done"), "N13: the phone tells of it");
	await clear();
	service.close();
	service.closeAllConnections();
	finish(travel, Date.now() + 50);
	await page.waitForTimeout(700);
	await new Promise<void>((resolve) => service.listen(Number(new URL(serviceUrl).port), "127.0.0.1", resolve));
	await pushed(count + 3, "N13: and so it is after the network was away");
	await stays(3, "once");
	answerWith = 503;
	finish(travel, Date.now() + 60);
	await pushed(count + 4, "N13: one more it can't take");
	finish(travel, Date.now() + 60, { seenAt: Date.now() });
	await stays(4, "what was looked at meanwhile wakes no phone");
	finish(travel, Date.now() + 70);
	await waitUntil(() => sent() === count + 9, "N13: tried four times more");
	await stays(9, "and then let go");
	answerWith = 400;
	finish(travel, Date.now() + 80);
	await pushed(count + 10, "N13: one it refuses");
	await stays(10, "is not sent again");
	answerWith = 201;
	console.log("ok N13 a push service that is down for a moment");
	// N12: of more things than a phone shows at once, the older ones are named together: it counts them all as told.
	const before = (await (await context.request.get(`${world.phoneUrl}/api/phone/notices?after=0`)).json()).last;
	for (let each = 1; each <= 7; each += 1) {
		const dir = path.join(world.home, ".exxperts", "app", "personalized-agents", travel, "jobs", `${jobId.slice(0, -1)}${each}`);
		fs.mkdirSync(dir, { recursive: true });
		fs.writeFileSync(path.join(dir, "job.json"), JSON.stringify({ ...job, id: path.basename(dir), roomId: travel, name: `Job ${each}`, state: "done", result: "Done.", endedAt: Date.now() }));
	}
	const news = async () => (await (await context.request.get(`${world.phoneUrl}/api/phone/notices?after=${before}`)).json()) as { last: number; notices: Array<{ title: string; url: string }> };
	await waitUntil(async () => (await news()).last === before + 7, "N12: all seven are told");
	const told = (await news()).notices;
	assert(told.length === 5 && told[4]!.title === "3 more things to see" && told[4]!.url === "/", `N12: the newest four, and how many more, got ${JSON.stringify(told)}`);
	console.log("ok N12 more than fit are named together");
	const allSent = sent();
	const [{ id: deviceId }] = (await world.json("/api/remote/devices")).body.devices;
	await world.json("/api/remote/devices/revoke", { method: "POST", json: { id: deviceId } });
	assert(!fs.readFileSync(path.join(world.home, ".exxperts", "app", "phone-notices.json"), "utf-8").includes("phone-one"), "N8: removing the phone deletes its address");
	finish(travel, Date.now() + 30);
	await page.waitForTimeout(1_000);
	assert(sent() === allSent, "N8: a removed phone is told nothing");
	await world.json("/api/phone/notifications", { method: "PUT", json: { on: false } });
	const kept = fs.readFileSync(path.join(world.home, ".exxperts", "app", "phone-notices.json"), "utf-8");
	assert(!kept.includes("phone-one") && !kept.includes("privateKey"), "N8: switched off, the computer keeps no address and no key");
	console.log("ok N8 no phone is told after its no");
	assert(!/Kitchen needs|Gas or|lentil|Run this/.test(kept), "N9: what was told is kept by id, never by its words");
	assert(!world.output.join("").includes("page error"), `the phone's pages ran without an error: ${world.output.filter((line) => line.includes("page error")).join("")}`);
} catch (error) {
	console.error(world.output.filter((line) => !line.includes('"level":30')).slice(-20).join(""));
	throw error;
} finally {
	await browser.close();
	await world.close();
}
{
	const shared = await openPhoneWorld({ shared: true });
	try {
		const view = await shared.json("/api/phone/notifications");
		assert(view.body.offered === false && view.body.on === false, "N9: a shared server offers none");
		assert((await shared.json("/api/phone/notifications", { method: "PUT", json: { on: true } })).status === 404, "N9: and can't be made to");
		console.log("ok N9 a restart, and a shared server");
	} finally {
		await shared.close();
		service.close();
	}
}
console.log("phone-notifications-smoke passed");
