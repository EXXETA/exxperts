// A scheduled task that wants to send a mail while nobody is there, with a real mail program against a stand-in mail server
// and a scripted model:
//
// - nothing is sent, and the mail is kept whole with its question: on All rooms, on Scheduled and in the room, which all say
//   that it waits, with no tick anywhere;
// - a press in the first moment the question is there counts for nothing;
// - the person's yes sends that very mail once, with no AI asked again, and every place then says it was sent;
// - the same mail wanted by the next run replaces the question, so there is one;
// - a no sends nothing and says so, and can be taken back; a second answer to the same question does nothing;
// - only "this once" is taken for a yes; a mail server that refuses, an account that was removed and one connected anew
//   each say what happened and send nothing; one that exxperts was closed in the middle of says it may have gone through;
// - forgetting the conversation removes the mail with it.
//
// SCHEDULED_SHOTS=<folder> keeps pictures, on a computer and a phone, light and dark.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { type BrowserContextOptions, chromium, type Page } from "playwright";
import { MAIL_PASSWORD, startEverydayWorld } from "./everyday-world.js";
import { askForget, authedFetch, SMOKE_AUTH_TOKEN } from "./smoke-server-process.js";
import { waitEvery } from "./smoke-wait.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("scheduled held mail smoke skipped (Chromium not installed)");
	process.exit(0);
}
const waitUntil = waitEvery(100);
const row = (text: string) => console.log(`✓ ${text}`);
const shots = process.env.SCHEDULED_SHOTS;
if (shots) fs.mkdirSync(shots, { recursive: true });
const TASK = "Answer Tom";
const LETTER = "yes, let's do it. Please go ahead.";

const world = await startEverydayWorld({ env: { EXXPERTS_OWN_FOLDERS: "on" } });
const api = async (pathname: string, method = "GET", body?: unknown): Promise<{ status: number; body: any }> => {
	const answer = await authedFetch(`${world.baseUrl}${pathname}`, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
	return { status: answer.status, body: await answer.json().catch(() => null) };
};
const made = async (pathname: string, body: unknown) => {
	const answer = await api(pathname, "POST", body);
	assert.ok(answer.status < 300, `${pathname}: ${answer.status} ${JSON.stringify(answer.body)}`);
	return answer.body;
};
const sent = () => world.mail.delivered.length;
const plain = (port: number) => ({ host: "127.0.0.1", port, security: "none" });
const connectMail = () => made("/api/everyday-apps/mail", { address: world.address, password: MAIL_PASSWORD, may: "write", servers: { imap: plain(world.mail.imapPort), smtp: plain(world.mail.smtpPort) } });

const browser = await chromium.launch();
const LOOKS: Array<[string, BrowserContextOptions]> = [
	["desktop-light", { viewport: { width: 1440, height: 900 }, colorScheme: "light" }],
	["phone-light", { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, colorScheme: "light" }],
	["phone-dark", { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, colorScheme: "dark" }],
];
const signIn = async (page: Page, where: string) => {
	await page.goto("about:blank");
	await page.goto(`${world.baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/${where}`);
};
const shot = async (page: Page, name: string, where: string, prepare?: (page: Page) => Promise<unknown>) => {
	if (!shots) return;
	await page.screenshot({ path: path.join(shots, `${name}-desktop-dark.png`) });
	for (const [look, options] of LOOKS) {
		const other = await (await browser.newContext({ ...options, deviceScaleFactor: 2 })).newPage();
		await signIn(other, where);
		await other.waitForTimeout(2_500);
		await prepare?.(other).catch((error: Error) => console.log(`(${name}-${look}: ${error.message.split("\n")[0]})`));
		await other.waitForTimeout(400);
		await other.screenshot({ path: path.join(shots, `${name}-${look}.png`) });
		await other.context().close();
	}
};

try {
	const roomId = (await made("/api/persistent-agents", { displayName: "Garden house", userName: "Anna", preferredUserAddress: "Anna" })).agent.id as string;
	const account = await connectMail();
	assert.ok(account.ok, JSON.stringify(account));
	const on = await api(`/api/persistent-agents/${roomId}/mcp-connectors`, "PUT", { action: "grant", name: account.name });
	const task = (await made(`/api/persistent-agents/${roomId}/schedules`, { name: TASK, type: "cron", schedule: "0 0 7 * * *", prompt: "Tell Tom yes." })).job;
	const jobs = async (): Promise<any[]> => (await api(`/api/persistent-agents/${roomId}/jobs`)).body.jobs;
	const waiting = async () => (await jobs()).filter((job) => job.state === "needs_you");
	const runNow = async (which = task) => {
		const before = (await waiting()).map((job) => job.id).join();
		await made(`/api/persistent-agents/${roomId}/schedules/${which.id}/run`, {});
		await waitUntil(async () => { const now = await waiting(); return now.length > 0 && now.map((job) => job.id).join() !== before; }, `the mail is kept (connector on: ${on.status} ${JSON.stringify(on.body).slice(0, 200)})`, 60_000);
		// The run itself has to end too: a second one doesn't start beside it.
		await waitUntil(async () => !((await api("/api/room-jobs")).body.jobs as any[]).some((job) => job.scheduled), "the run has ended", 30_000);
		return (await waiting())[0];
	};
	const act = (job: any, what: Record<string, unknown>) => api(`/api/persistent-agents/${roomId}/jobs/${job.id}`, "POST", what);
	const answer = (job: any, how: Record<string, unknown>) => act(job, { do: "card", card: job.card.id, answer: how });
	const settled = async (job: any) => {
		let now: any;
		await waitUntil(async () => { now = (await jobs()).find((each) => each.id === job.id); return now && now.state !== "working" && now.state !== "needs_you"; }, "the answer is carried out", 60_000);
		return now;
	};

	// ── It wants to send, and nobody is there ──
	const first = await runNow();
	assert.equal(sent(), 0, "nothing is sent without a yes");
	assert.equal(first.name, TASK);
	assert.ok(JSON.stringify(first.card).includes(LETTER) && JSON.stringify(first.card).includes("tom.reiter@example.org"), "the question holds the whole mail and who gets it");
	assert.ok(!JSON.stringify(first).includes("send_mail\",\"args"), "the call itself stays on the server");

	const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1, colorScheme: "dark" })).newPage();
	page.setDefaultTimeout(20_000);
	const broken: string[] = [];
	page.on("pageerror", (error) => broken.push(error.stack ?? error.message));
	await signIn(page, "");
	await page.getByText(TASK).first().waitFor();
	await page.waitForTimeout(1_500);
	const homeSays = await page.locator("body").innerText();
	assert.ok(!/Sent to/i.test(homeSays), `All rooms doesn't say it was sent: ${homeSays}`);
	await shot(page, "held-1-home", "");

	await signIn(page, "scheduled");
	const taskRow = page.locator(".task-row").filter({ hasText: TASK });
	await taskRow.getByText("Waits for your answer").waitFor();
	assert.equal(await taskRow.getByText(/^Ran /).count(), 0, "it doesn't say that it ran");
	const jobRow = page.locator(".job-row, .room-job").filter({ hasText: TASK }).first();
	await jobRow.waitFor();
	await shot(page, "held-2-scheduled", "scheduled");

	const open = async (on: Page) => { await on.getByText(LETTER).first().waitFor({ timeout: 4_000 }).catch(() => on.locator("button.job-head, .job-head button").filter({ hasText: TASK }).first().click()); await on.getByText(LETTER).first().waitFor({ timeout: 5_000 }); };
	await signIn(page, `room/${roomId}`);
	await page.getByPlaceholder("Ask Garden house").waitFor();
	await open(page);
	await page.getByText("Nothing has been sent.").first().waitFor();
	await page.locator(".rooms-sidebar-row.is-current [data-words=\"Waits for you\"]").waitFor();
	await page.locator(".topbar").getByText("Waits for your answer").waitFor();
	await page.getByText(/Kept the mail to tom\.reiter@example\.org for your yes/).first().waitFor();
	assert.equal(await page.getByText(/Nobody was there to allow/).count(), 0, "a mail that waits doesn't sound like one that was given up");
	await shot(page, "held-3-room", `room/${roomId}`, open);
	row("a mail nobody could say yes to is kept whole and waits on All rooms, on Scheduled and in the room, with no tick");

	// ── Yes ──
	// The app also asks the gateway which models it has, which sends nothing.
	const turns = () => world.requests.filter(Boolean).length;
	const asked = turns();
	await signIn(page, `room/${roomId}`);
	await page.getByPlaceholder("Ask Garden house").waitFor();
	const yes = page.locator(".ask-panel").getByRole("button", { name: /^Send/ });
	await yes.waitFor();
	assert.equal(await yes.getAttribute("aria-disabled"), "true", "a press in the first moment counts for nothing");
	await page.waitForTimeout(1_200);
	await yes.click();
	await waitUntil(() => sent() === 1, "the mail is sent", 30_000);
	const done = await settled(first);
	assert.equal(done.state, "done", JSON.stringify(done));
	assert.match(done.result, /sent/i);
	assert.ok(world.mail.delivered[0]!.includes("Please go ahead.") && /^In-Reply-To: <offer-2@example\.org>/im.test(world.mail.delivered[0]!), "it is the mail the person read, in Tom's conversation");
	assert.equal(turns(), asked, "no AI was asked in between");
	assert.deepEqual((await Promise.all([answer(first, { value: "once" }), answer(first, { value: "once" })])).map((each) => each.status), [409, 409], "a second yes does nothing");
	assert.equal(sent(), 1);
	await page.getByText(done.result).first().waitFor();
	await page.locator(".rooms-sidebar-row.is-current [data-words=\"Waits for you\"]").waitFor({ state: "detached", timeout: 5_000 });
	await shot(page, "held-4-room-sent", `room/${roomId}`);
	await signIn(page, "scheduled");
	await taskRow.getByText("Done after your yes").waitFor();
	await shot(page, "held-5-scheduled-sent", "scheduled");
	row("a yes sends that very mail once, with no AI in between, and every place says so");

	// ── The next runs: one question, a no, and the no taken back ──
	const second = await runNow();
	// The same mail wanted once more: its question stays as it is, or what somebody is writing in it would be gone.
	const lastRun = (): string => JSON.parse(fs.readFileSync(path.join(world.home, ".exxperts", "app", "personalized-agents", roomId, "jobs", second.id, "job.json"), "utf8")).held.runId, runBefore = lastRun();
	await made(`/api/persistent-agents/${roomId}/schedules/${task.id}/run`, {});
	await waitUntil(async () => lastRun() !== runBefore && !((await api("/api/room-jobs")).body.jobs as any[]).some((job) => job.scheduled), "the second run has ended", 60_000);
	const third = (await waiting())[0];
	assert.deepEqual([third.id, third.card.id], [second.id, second.card.id], "the question that waited stays");
	assert.equal((await waiting()).length, 1, "the same mail asks once");
	// Another task of the room wants something too.
	const other = (await made(`/api/persistent-agents/${roomId}/schedules`, { name: "Tidy up", type: "cron", schedule: "0 0 8 * * *", prompt: "Throw away the shop's newsletter." })).job;
	await made(`/api/persistent-agents/${roomId}/schedules/${other.id}/run`, {});
	await waitUntil(async () => (await waiting()).length === 2, "the second task waits beside it", 60_000);
	await waitUntil(async () => !((await api("/api/room-jobs")).body.jobs as any[]).some((job) => job.scheduled), "the run has ended", 30_000);
	await signIn(page, `room/${roomId}`);
	const waits = page.locator(".jobs-dock .job-row");
	await waits.filter({ hasText: TASK }).getByText("Waits for your yes. Mail to tom.reiter@example.org: Hello").waitFor();
	await waits.filter({ hasText: "Tidy up" }).locator(".job-now").filter({ hasText: /: .+/ }).waitFor();
	await page.locator(".ask-panel").getByText("1 more question waiting").waitFor();
	await shot(page, "held-7-two-wait", `room/${roomId}`);
	const tidy = (await waiting()).find((job) => job.name === "Tidy up");
	await answer(tidy, { notNow: true });
	assert.equal((await settled(tidy)).state, "stopped");
	assert.ok((await api(`/api/persistent-agents/${roomId}/schedules/${other.id}`, "DELETE")).status < 300);
	row("two tasks that wait in one room each say what for, and the card says that one more waits");
	for (const value of ["room", "always", { values: {} }]) assert.equal((await answer(third, { value })).status, 400, `${JSON.stringify(value)} is no yes`);
	assert.equal((await waiting()).length, 1);
	await answer(third, { notNow: true });
	assert.equal((await settled(third)).state, "stopped");
	assert.equal(sent(), 1, "a no sends nothing");
	assert.equal((await answer(third, { value: "once" })).status, 409, "an answered question takes no second answer");
	await signIn(page, "scheduled");
	await taskRow.getByText("You said no to its last step").waitFor();
	// One mail was refused, and the task goes on.
	assert.equal(await page.locator(".task-steps").getByRole("heading", { name: /^Stopped/ }).count(), 0, "nothing says that the task stopped");
	await page.locator(".task-steps").getByRole("heading", { name: /^Not done/ }).waitFor();
	const onOff = taskRow.getByRole("switch");
	await onOff.click();
	await page.locator(".task-row.is-quiet").filter({ hasText: TASK }).getByText("You said no to its last step").waitFor();
	await onOff.click();
	await page.locator(".task-row.is-quiet").filter({ hasText: TASK }).waitFor({ state: "detached" });
	await shot(page, "held-8-refused", "scheduled");
	row("the same mail asks once, a no sends nothing and says so, and only a yes for this once counts");

	const file = path.join(world.home, ".exxperts", "app", "personalized-agents", roomId, "jobs", third.id, "job.json");
	const connection = JSON.parse(fs.readFileSync(path.join(world.agentDir, "mcp.json"), "utf8")).mcpServers[account.name];
	const secrets = [MAIL_PASSWORD, ...Object.values(connection.env as Record<string, string>)];
	const listed = JSON.stringify((await api("/api/room-jobs")).body);
	for (const secret of secrets) assert.ok(secret.length > 8 && !fs.readFileSync(file, "utf8").includes(secret) && !listed.includes(secret), "the kept mail holds nothing of the account's settings");

	// ── What can go wrong after a yes ──
	const askAgain = async () => { assert.equal((await act(third, { do: "again" })).status, 200); return (await waiting())[0]; };
	world.mail.faults.data = "554 5.7.1 Refused by policy";
	await answer(await askAgain(), { value: "once" });
	const refused = await settled(third);
	assert.equal(refused.state, "failed", JSON.stringify(refused));
	delete world.mail.faults.data;
	assert.equal(sent(), 1, "a refused mail isn't sent");
	console.log(`  (${refused.problem})`);

	await askAgain();
	await waitUntil(async () => (await waiting()).length === 1, "it asks again");
	const record = JSON.parse(fs.readFileSync(file, "utf8"));
	fs.writeFileSync(file, JSON.stringify({ ...record, state: "working", startedAt: Date.now(), worker: { pid: 999_999_9, at: Date.now() - 600_000 } }));
	const cut = await settled(third);
	assert.equal(cut.state, "failed");
	assert.match(cut.problem, /may have gone through/);
	assert.equal(sent(), 1, "one cut in the middle isn't tried again");

	// Signed in again while it waits, as a connector with a sign-in in the browser is: nobody can tell whether as somebody else.
	const changedWhile = async (change: () => Promise<unknown>) => {
		const asks = await askAgain();
		await change();
		await answer(asks, { value: "once" });
		const now = await settled(third);
		assert.equal(now.state, "failed", JSON.stringify(now));
		assert.match(now.problem, /changed since this was written\. Nothing was sent/);
	};
	await changedWhile(() => made(`/api/mcp/servers/${account.name}/logout`, {}));
	const renewed = await askAgain();
	assert.equal(renewed.held.newAccount, true, "the question says that the account changed");
	await signIn(page, `room/${roomId}`);
	await page.getByText("Mail was connected or changed again since then. A yes uses the account it is on now.").waitFor();
	// Now only to read: a yes sends nothing and says why, and no question comes back whose yes could do nothing.
	assert.ok((await api(`/api/everyday-apps/${account.name}`, "PUT", { may: "read" })).status < 300);
	await answer(renewed, { value: "once" });
	const reads = await settled(third);
	assert.equal(reads.state, "failed");
	assert.match(reads.problem, /^Rooms may only read in .+ now\. .*Settings, under Connectors.* Nothing was sent\.$/);
	assert.equal((await act(third, { do: "again" })).status, 200);
	assert.deepEqual([(await waiting()).length, (await settled(third)).problem], [0, reads.problem]);
	assert.equal(sent(), 1, "an account that only reads sends nothing");
	assert.ok((await api(`/api/everyday-apps/${account.name}`, "PUT", { may: "write" })).status < 300);
	await answer(await askAgain(), { value: "once" });
	assert.equal((await settled(third)).state, "done", "with the account as it is now, a new yes sends it");
	assert.equal(sent(), 2);
	row("signed in again or changed while it waited, nothing is sent until the person is told and says yes again");

	// ── A mail with files ──
	const files = path.join(world.home, ".exxperts rooms", "Garden house");
	fs.mkdirSync(path.join(files, "plans"), { recursive: true });
	const plan = path.join(files, "plans", "Garden plan.csv");
	fs.writeFileSync(plan, "Part,Pieces\nOak posts,6\n");
	fs.writeFileSync(path.join(files, "Offer garden house.pdf"), "%PDF-1.4 the offer");
	await signIn(page, "scheduled");
	const withFiles = await runNow((await made(`/api/persistent-agents/${roomId}/schedules`, { name: "Send the plan", type: "cron", schedule: "0 0 8 * * *", prompt: "Send Tom the plan." })).job);
	const shownFiles = JSON.stringify(withFiles.card);
	assert.ok(shownFiles.includes("plans/Garden plan.csv") && shownFiles.includes("Offer garden house.pdf"), `the kept question names both files: ${shownFiles}`);
	assert.ok(!shownFiles.includes(files), "and not where they are on this computer");
	fs.writeFileSync(plan, "Part,Pieces\nOak posts,60\n");
	await answer(withFiles, { value: "once" });
	const changedFile = await settled(withFiles);
	assert.equal(changedFile.state, "failed", JSON.stringify(changedFile));
	assert.match(changedFile.problem, /Nothing was sent.*Garden plan\.csv.*changed/);
	assert.equal(sent(), 2, "a file changed since the task wrote the mail isn't sent");
	assert.equal((await act(withFiles, { do: "again" })).status, 200);
	const whole = (await waiting()).find((job) => job.id === withFiles.id)!;
	await answer(whole, { value: { words: { ...whole.card.words, files: ["plans/Garden plan.csv", "secrets.txt"] } } });
	const fewer = (await waiting()).find((job) => job.id === withFiles.id)!;
	assert.deepEqual(fewer.card.parts.flatMap((part: any) => (part.kind === "files" ? part.files.map((file: any) => file.shown) : [])), ["plans/Garden plan.csv"], "one file is left out on the waiting mail, and none is added");
	assert.notEqual(fewer.card.id, whole.card.id);
	assert.equal((await answer(whole, { value: "once" })).status, 409, "a yes to both files is none now");
	await answer(fewer, { value: "once" });
	assert.equal((await settled(withFiles)).state, "done", "asked again, a yes counts for the file as it is now");
	assert.equal(sent(), 3);
	assert.ok(!world.mail.delivered[2]!.includes("Offer garden house.pdf"), "the one left out stays here");
	assert.ok(world.mail.delivered[2]!.includes(Buffer.from("Part,Pieces\nOak posts,60\n").toString("base64")), "the file goes as it is now");
	const did = (await api(`/api/everyday-apps/${account.name}/did`)).body.did as Array<{ task?: string; step: { tool: string } }>;
	assert.deepEqual(did.map(({ task, step }) => `${step.tool} ${task}`), ["send_mail Send the plan", `send_mail ${TASK}`, `send_mail ${TASK}`], "the account's page lists what tasks sent, each once");
	await signIn(page, "home");
	await page.locator(".rooms-sidebar").getByText("Garden house").first().waitFor();
	await page.keyboard.press("ControlOrMeta+k");
	await page.getByRole("combobox", { name: "Find", exact: true }).fill("sent plan csv");
	await page.locator(".finder-row").filter({ hasText: "Garden house · Mail sent" }).first().click();
	await page.locator(".messages .job-in-chat[data-job] details.job-how[open]").filter({ hasText: "Garden plan.csv" }).waitFor();
	await shot(page, "held-9-found", `room/${roomId}`);
	row("a kept mail names its files, sends none that changed since, and asks again with them as they are");

	// The next one, and the account gone.
	// A room open on a page holds a task back.
	await signIn(page, "scheduled");
	const fourth = await runNow();
	const goneBefore = (await waiting())[0];
	assert.ok((await api(`/api/everyday-apps/${account.name}`, "DELETE")).status < 300 || (await api(`/api/mcp/servers/${account.name}`, "DELETE")).status < 300, "the account is removed");
	await answer(goneBefore, { value: "once" });
	const gone = await settled(fourth);
	assert.equal(gone.state, "failed");
	assert.match(gone.problem, /Nothing was sent/);
	await signIn(page, "rooms");
	await page.locator(".home-page .room-row").filter({ hasText: "Garden house" }).getByText("Didn't finish", { exact: true }).waitFor();
	await shot(page, "held-9-room-failed", "rooms");
	await signIn(page, "scheduled");
	await taskRow.getByText("Didn't finish its last step").waitFor();
	assert.equal(sent(), 3);
	console.log(`  (${gone.problem})`);
	await signIn(page, `room/${roomId}`);
	await page.getByPlaceholder("Ask Garden house").waitFor();
	await page.waitForTimeout(1_000);
	await shot(page, "held-6-room-failed", `room/${roomId}`);
	const folder = path.dirname(file);
	assert.ok(fs.existsSync(folder));
	const forgotten = await (await askForget(`${world.baseUrl}/api/persistent-agents/${roomId}/memento`, record.conversationId))();
	assert.equal(forgotten.status, 200, await forgotten.text());
	assert.ok(!fs.existsSync(folder), "Forget takes the mail with the conversation");
	row("a refusing server, a run cut short and a removed account each say what happened, and send nothing; Forget takes the mail along");

	assert.deepEqual(broken, [], "the page has no errors");
	assert.ok(!world.output().includes(MAIL_PASSWORD) && !world.output().includes(LETTER), "neither password nor letter is in the server's output");
	console.log("scheduled held mail smoke passed");
} catch (error) {
	await browser.contexts()[0]?.pages()[0]?.screenshot({ path: path.join(shots ?? os.tmpdir(), "failed.png") }).catch(() => {});
	throw error;
} finally {
	await browser.close();
	await world.close();
}
