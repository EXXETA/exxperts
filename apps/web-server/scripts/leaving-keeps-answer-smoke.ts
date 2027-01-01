// An answer runs in one session, and each page that comes back to the room while it runs opens another on the same
// conversation. They share what the model's provider keeps under the conversation's id, which a session's dispose
// closes: closed while the answer still runs, its model call breaks off.
//   1. ask, leave, come back, leave: nothing is closed under the answer, it lands whole, and what the provider keeps is
//      closed once it has ended;
//   2. the same with three leaves;
//   3. nothing a person does waits for the answer that holds it open: the room opens, takes a message, stops and forgets
//      while that answer never ends by itself;
//   4. in the page: left twice during an answer of several steps, then opened again, the answer is whole and no
//      "The connection dropped" shows. The gateway's call breaks when the provider's things are closed under it, as a real one does;
//   5. on a shared server, the same as 1 for a schedule's answer whose room is opened and left while it runs;
//   6. on the desktop, a session that ends late, while a scheduled run on its conversation asks the model.
// On the detached-turn rig, with a hook in the server that writes down each close by its conversation's id.
import fs from "node:fs";
import path from "node:path";
import { chromium, type Page } from "playwright";
import { AFTER_TOOL_TEXT, assert, agentDir, baseUrl, countOccurrences, createRoom, expectedText, type GatewayRequest, gatewayRequests, getStatus, getThread, HANG_MARKER, letStepsGo, putThread, reportDetachedFailure, requestJson, scriptDir, server, SLOW_MARKER, smokeEnv, spawnDetachedServer, startDetachedServer, STEP_COUNT, STEPS_MARKER, stepWords, stopDetachedServer, tempHome, waitDetached, waitUntil, WsHarness } from "./persistent-room-detached-turn-setup.js";
import { askForget, SMOKE_AUTH_TOKEN, stopSmokeServer } from "./smoke-server-process.js";
import { openAllRooms } from "./smoke-open-app.js";

// Far above what any row takes, so an answer that hangs ends only when the smoke stops it.
const LIMITS = { silenceMs: 120_000, limitMs: 240_000 };
const closesLog = path.join(tempHome, "provider-closes.log");
const hook = `data:text/javascript;base64,${Buffer.from([
	`import fs from "node:fs";`,
	`import { registerSessionResourceCleanup } from ${JSON.stringify(import.meta.resolve("@exxeta/exxperts-ai"))};`,
	`registerSessionResourceCleanup((id) => { if (id) fs.appendFileSync(${JSON.stringify(closesLog)}, id + "\\n"); });`,
].join("\n")).toString("base64")}`;
const closes = (): string[] => (fs.existsSync(closesLog) ? fs.readFileSync(closesLog, "utf8").split("\n").filter(Boolean) : []);
const closesOf = (id: string): number => closes().filter((closed) => closed === id).length;

// A data folder the developer exported, which the run of row 6, in this process, must leave alone.
const exportedHome = path.join(tempHome, "exported-home");
const exportedLog = path.join(exportedHome, ".exxperts", "app", "content-policy-blocks.jsonl");
const EXPORTED_ROW = `${JSON.stringify({ tool: "bash", argumentsPreview: "kept as it is" })}\n`;

type Room = { roomId: string; conversationId: string };

async function newRoom(name: string): Promise<Room> {
	const roomId = await createRoom(name);
	const conversationId = `leaveconv_${Math.random().toString(36).slice(2, 10)}`;
	assert((await putThread(roomId, conversationId, [])).status === 200, `${name}: the conversation is saved`);
	return { roomId, conversationId };
}

async function open(room: Room, label: string): Promise<WsHarness> {
	const ws = await WsHarness.connect(room.roomId, room.conversationId);
	await ws.waitFor((frame) => frame.type === "ready", `${label}: the room opens`);
	return ws;
}

/** The id the provider's things are kept under for a conversation that has asked the model. */
async function sessionIdOf(room: Room, label: string): Promise<string> {
	const runtime = (await getThread(room.roomId, room.conversationId)).runtime;
	assert(typeof runtime?.sessionId === "string", `${label}: the conversation has a session, got ${JSON.stringify(runtime)}`);
	return runtime.sessionId;
}

/** Comes back to the running answer, then leaves it again. */
async function comeBackAndLeave(room: Room, label: string): Promise<void> {
	const ws = await open(room, label);
	await ws.waitFor((frame) => frame.type === "turn_reattach", `${label}: the page is back in the answer`);
	ws.close();
	await waitDetached(room.roomId, label);
}

let idle = 0;
/** A room opened and left with nothing asked: once its own things are closed, an earlier leave's would have been too. */
async function leaveAnIdleRoom(label: string): Promise<void> {
	const room = await newRoom(`Idle ${++idle}`);
	const before = new Set(closes());
	const ws = await open(room, label);
	ws.close();
	await waitUntil(() => closes().some((id) => !before.has(id)), `${label}: the idle room's things are closed`, 10_000);
}

const callSince = (from: number): GatewayRequest | undefined => gatewayRequests.slice(from).find((row) => row.slow || row.hang);

async function ask(room: Room, marker: string, label: string): Promise<{ ws: WsHarness; call: GatewayRequest }> {
	const ws = await open(room, label);
	const from = gatewayRequests.length;
	ws.send({ type: "prompt", text: `A long answer, please. ${marker}` });
	await ws.waitFor((frame) => frame.event?.type === "message_update", `${label}: the answer starts`);
	return { ws, call: callSince(from)! };
}

/** The answer runs to its end, lands whole, and only then is what the provider keeps closed. */
async function endsWhole(room: Room, call: GatewayRequest, id: string, sessions: number, label: string): Promise<void> {
	assert(closesOf(id) === 0, `${label}: nothing is closed under the running answer, got ${closesOf(id)} close(s)`);
	call.release();
	await waitUntil(async () => (await getStatus(room.roomId)).answeringDetached !== true, `${label}: the answer ends`, 20_000);
	const texts = ((await getThread(room.roomId, room.conversationId)).items ?? []).filter((item: any) => item.kind === "assistant").map((item: any) => String(item.text));
	assert(texts.includes(expectedText), `${label}: the answer lands whole, got ${JSON.stringify(texts)}`);
	await waitUntil(() => closesOf(id) === sessions, `${label}: each of its ${sessions} sessions is let go once the answer ended`, 10_000);
}

/** Opens the room from the home page, as a person does; a page that was in a room leaves it first. */
async function enter(page: Page, name: string): Promise<void> {
	await openAllRooms(page, baseUrl);
	const card = page.locator(".persistent-agent-card").filter({ hasText: name });
	await card.getByRole("link").waitFor({ timeout: 15_000 });
	const dismiss = page.locator(".whats-new-close");
	if (await dismiss.count()) await dismiss.click();
	await card.getByRole("link").click();
	await page.locator("textarea").first().waitFor({ timeout: 15_000 });
}

let failed = 0;
/** One row: a row that fails is told, and the rows after it still run. */
async function row(name: string, body: () => Promise<void>): Promise<void> {
	try {
		await body();
		console.log(`ok ${name}`);
	} catch (error) {
		failed++;
		console.error(`FAILED ${name}: ${(error as Error)?.message ?? error}`);
	}
}

try {
	fs.mkdirSync(path.dirname(exportedLog), { recursive: true });
	fs.writeFileSync(exportedLog, EXPORTED_ROW);
	process.env.EXXPERTS_STATE_HOME = exportedHome;
	const env = { NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import=${hook}`.trim() };
	await startDetachedServer(LIMITS, { env });

	for (const [number, leaves] of [[1, 2], [2, 3]]) await row(`${number} an answer left ${leaves} times runs on`, async () => {
		const label = `left ${leaves} times`;
		const room = await newRoom(`Left ${leaves} times`);
		const { ws, call } = await ask(room, SLOW_MARKER, label);
		const id = await sessionIdOf(room, label);
		ws.close();
		await waitDetached(room.roomId, label);
		for (let leave = 2; leave <= leaves; leave++) await comeBackAndLeave(room, `${label}, leave ${leave}`);
		await leaveAnIdleRoom(label);
		await endsWhole(room, call, id, leaves, label);
	});

	await row("3 the room opens, takes a message, stops and forgets at once while an answer runs", async () => {
		const label = "at once";
		const room = await newRoom("At once");
		const { ws, call } = await ask(room, HANG_MARKER, label);
		ws.close();
		await waitDetached(room.roomId, label);
		await comeBackAndLeave(room, label);
		// The answer never ends by itself, so a step that waited for it would never get its answer.
		const within = async (what: string, step: () => Promise<unknown>) => {
			const from = Date.now();
			await step();
			assert(Date.now() - from < 4_000, `${label}: ${what} took ${Date.now() - from} ms`);
		};
		let back!: WsHarness;
		await within("opening the room", async () => {
			back = await open(room, label);
			await back.waitFor((frame) => frame.type === "turn_reattach", `${label}: back in the answer`);
		});
		await within("sending a message", async () => {
			back.send({ type: "steer", id: "atonce", text: "One more thing." });
			await back.waitFor((frame) => frame.type === "steer_waiting" && frame.id === "atonce", `${label}: the message is taken`);
		});
		await within("Stop", async () => {
			back.send({ type: "abort" });
			await waitUntil(async () => (await getStatus(room.roomId)).activeThread?.inFlight !== true, `${label}: the answer stops`, 10_000);
		});
		assert(call.aborted, `${label}: the model call was stopped`);
		back.close();

		const other = await newRoom("Forgotten at once");
		const asked = await ask(other, HANG_MARKER, label);
		asked.ws.close();
		await waitDetached(other.roomId, label);
		await comeBackAndLeave(other, label);
		await within("Forget", async () => {
			const forgot = await (await askForget(`${baseUrl}/api/persistent-agents/${other.roomId}/memento`, other.conversationId))();
			assert(forgot.status === 200, `${label}: Forget closes the conversation, got ${forgot.status} ${await forgot.text()}`);
		});
	});

	const executable = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!executable || !fs.existsSync(executable)) console.log("SKIPPED: row 4, the page (Chromium not installed)");
	else await row("4 an answer of several steps, left twice, is whole and shows no connection trouble", async () => {
		const label = "in the page";
		const name = "Left in the page";
		const tag = "leftinpage";
		const roomId = await createRoom(name);
		const step = (number: number) => gatewayRequests.find((request) => request.played === `${STEPS_MARKER}:${tag}` && request.step === number);
		const browser = await chromium.launch();
		try {
			const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
			// The line goes again once the retry works, so whether it ever showed is written down as it happens.
			let hiccups = 0;
			await page.exposeFunction("smokeSawHiccup", () => { hiccups++; });
			await page.addInitScript(() => {
				let seen = false;
				new MutationObserver(() => {
					const shows = !!document.body?.textContent?.includes("The connection dropped");
					if (shows && !seen) void (window as any).smokeSawHiccup();
					seen = shows;
				}).observe(document, { childList: true, subtree: true, characterData: true });
			});
			await page.goto(`${baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/rooms`);
			await enter(page, name);
			await page.locator("textarea").first().fill(`A long answer in steps. ${STEPS_MARKER}:${tag}`);
			await page.locator(':is(.send-btn[title="Send"], .voice-talk-btn):enabled').first().click();
			await waitUntil(() => !!step(1), `${label}: the first step asks the model`, 15_000);
			step(1)!.release();
			await waitUntil(() => !!step(2), `${label}: the second step asks the model`, 15_000);
			const conversationId = String((await getStatus(roomId)).activeThread?.threadId ?? "");
			const room = { roomId, conversationId };
			const id = await sessionIdOf(room, label);
			const before = closesOf(id);
			for (let leave = 1; leave <= 2; leave++) {
				await openAllRooms(page, baseUrl);
				await waitDetached(roomId, `${label}, leave ${leave}`);
				if (leave === 2) await leaveAnIdleRoom(label);
				await enter(page, name);
				await waitUntil(async () => (await getStatus(roomId)).answeringDetached !== true, `${label}: the page is back in the answer`, 15_000);
			}
			if (closesOf(id) > before) step(2)!.fail();
			letStepsGo(tag);
			await page.getByText(AFTER_TOOL_TEXT.trim()).first().waitFor({ timeout: 30_000 });
			await waitUntil(async () => (await getStatus(roomId)).activeThread?.inFlight !== true, `${label}: the answer settled`, 15_000);
			assert(hiccups === 0, `${label}: no connection trouble shows, it showed ${hiccups} time(s)`);
			const asked = gatewayRequests.filter((request) => request.played === `${STEPS_MARKER}:${tag}` && request.step !== undefined).map((request) => request.step);
			assert(asked.join() === Array.from({ length: STEP_COUNT }, (_, index) => index + 1).join(), `${label}: each step asks the model once, got ${asked.join()}`);
			const said = ((await getThread(roomId, conversationId)).items ?? []).filter((item: any) => item.kind === "assistant").map((item: any) => String(item.text)).join("\n");
			for (let number = 1; number <= STEP_COUNT; number++) assert(countOccurrences(said, stepWords(number).trim()) === 1, `${label}: step ${number} is in the answer once, got ${countOccurrences(said, stepWords(number).trim())}`);
		} finally {
			await browser.close();
		}
	});

	if (process.platform !== "win32") await row("5 a schedule's answer on a shared server runs on when its room is opened and left", async () => {
		const label = "scheduled";
		await stopSmokeServer(server ?? undefined);
		const shared = new URL(`file://${path.join(scriptDir, "team-room-shared-server.ts")}`).href;
		await spawnDetachedServer(LIMITS, { ...env, EXXPERTS_SCHEDULER_PREFLIGHT_LOOP_INTERVAL_MS: "1000", EXXPERTS_SCHEDULER_EXECUTION_LOOP_INTERVAL_MS: "1000" }, [shared]);
		const room = await newRoom("Scheduled");
		const ws = await open(room, label);
		ws.send({ type: "prompt", id: "schedfirst", text: "Say hello." });
		await ws.waitFor((frame) => frame.event?.type === "agent_end", `${label}: the first answer`);
		await waitUntil(async () => (await getStatus(room.roomId)).activeThread?.inFlight !== true, `${label}: the first answer settled`, 10_000);
		const id = await sessionIdOf(room, label);
		assert((await requestJson("/smoke/quiet-spell?ms=500", { method: "POST" })).status === 200, `${label}: the quiet spell is short`);
		const from = gatewayRequests.length;
		const closedBefore = closesOf(id);
		const saved = await requestJson(`/api/persistent-agents/${room.roomId}/schedules`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "Long check", type: "once", schedule: "+1s", prompt: `A long answer. ${SLOW_MARKER}`, enabled: true }) });
		assert(saved.status === 201, `${label}: the schedule is saved, got ${saved.status} ${JSON.stringify(saved.body)}`);
		await waitUntil(() => !!callSince(from), `${label}: the run asks the model`, 30_000);
		ws.close();
		await waitDetached(room.roomId, label);
		await comeBackAndLeave(room, label);
		await leaveAnIdleRoom(label);
		assert(closesOf(id) === closedBefore, `${label}: nothing is closed under the running answer`);
		callSince(from)!.release();
		await waitUntil(() => callSince(from)!.finished, `${label}: the answer ends`, 20_000);
		await waitUntil(() => closesOf(id) === closedBefore + 2, `${label}: both its sessions are let go once the answer ended`, 10_000);
	});

	await row("6 a desktop scheduled run is not cut by a session of its conversation that ends late", async () => {
		const label = "late end";
		const room = await newRoom("Late end");
		const first = await open(room, label);
		first.send({ type: "prompt", text: "Say hello." });
		await first.waitFor((frame) => frame.event?.type === "agent_end", `${label}: the first answer`);
		first.close();
		await waitUntil(async () => !(await getStatus(room.roomId)).activeLock, `${label}: the room is free`, 10_000);
		const id = await sessionIdOf(room, label);
		await stopSmokeServer(server ?? undefined);
		// The whole environment, not a merge: what smokeEnv leaves out must go from this process too.
		const env = smokeEnv(LIMITS);
		for (const key of Object.keys(process.env)) if (!(key in env)) delete process.env[key];
		Object.assign(process.env, env);
		const background = await import("../src/persistent-room-background-execution.js");
		const { endRoomSession } = await import("../src/room-session-end.js");
		const from = gatewayRequests.length;
		const run = background.executePersistentRoomBackgroundPrompt({ roomId: room.roomId, target: { kind: "resume-thread", threadId: room.conversationId, model: { provider: "openai-compatible", model: "room-model" } }, prompt: `A long answer. ${SLOW_MARKER}`, executionId: "leaving-keeps-late-end", cwd: tempHome, agentDir } as any);
		await Promise.race([run, waitUntil(() => !!callSince(from), `${label}: the run asks the model`, 30_000)]);
		// The window that just left, whose end comes only now.
		let disposedAt = 0;
		const ending = endRoomSession({ sessionId: id, extensionRunner: undefined, dispose: () => { disposedAt = Date.now(); } } as any);
		await ending;
		assert(disposedAt === 0, `${label}: the late end closes nothing under the run`);
		callSince(from)!.release();
		const result = await run;
		assert(result.assistantText === expectedText, `${label}: the run's answer is whole, got ${JSON.stringify(result.assistantText)}`);
		assert(disposedAt > 0, `${label}: the late session is let go once the run has ended`);
		assert(fs.readFileSync(exportedLog, "utf8") === EXPORTED_ROW, `${label}: the exported data folder is left alone`);
	});
	assert(failed === 0, `${failed} rows failed`);
} catch (error) {
	reportDetachedFailure(error);
} finally {
	for (const request of gatewayRequests) request.release();
	await stopDetachedServer();
}
