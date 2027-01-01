// The condition wait the smokes share: poll a predicate until it holds, or
// throw "timed out waiting until <label>" once the deadline has passed. Each
// smoke fixes its poll once, as `const waitUntil = waitEvery(150)`, and its
// default deadline with a second argument when 25 s does not fit it
// (`waitEvery(100, 15_000)`); a call can still give its own deadline. A wait that
// ran out is looked into before the smoke hears of it (smoke-page-evidence.mjs).
import type { Page } from "playwright";

export type WaitCondition = () => Promise<boolean> | boolean;
export type WaitUntil = (predicate: WaitCondition, label: string, timeoutMs?: number) => Promise<void>;

export function waitEvery(pollMs: number, defaultTimeoutMs = 25_000): WaitUntil {
	return async (predicate, label, timeoutMs = defaultTimeoutMs) => {
		const deadline = Date.now() + timeoutMs;
		while (Date.now() < deadline) {
			if (await predicate()) return;
			await new Promise((resolve) => setTimeout(resolve, pollMs));
		}
		await (globalThis as { smokeWaitRanOut?: (what: string) => Promise<void> }).smokeWaitRanOut?.(`timed out waiting until ${label}`);
		throw new Error(`timed out waiting until ${label}`);
	};
}

// A wait for something that may never come, such as a window some runs show
// and others do not: `wait` is the wait itself (a locator's `waitFor` or
// `click`, with its timeout). It answers whether the thing came, and when it
// did not it prints how long it waited, so a run shows which of these cost
// their whole time. Where one never comes on any run, wait instead on what
// decides it.
export async function ifItComes(label: string, wait: () => Promise<unknown>): Promise<boolean> {
	const startedAt = Date.now();
	try {
		await wait();
		return true;
	} catch (error) {
		console.log(`  ..  not there after ${((Date.now() - startedAt) / 1000).toFixed(1)}s, going on: ${label} (${String((error as Error).message).split("\n")[0]})`);
		return false;
	}
}

// Sends what is in the box the way a person does: Enter, once Send is lit.
// Enter does nothing while Send is grey, and only Send knows: a room's first
// socket can be ready and replaced, and a model switch can still be settling,
// with every other sign of a ready room already on screen. Call this with the
// text in the box: on an empty box, a running answer's Stop passes the wait.
export async function sendFromBox(page: Page): Promise<void> {
	await page.locator(".send-btn:enabled").first().waitFor({ timeout: 15000 });
	await page.locator("textarea").first().press("Enter");
}

/**
 * Before the page loads: notes when a room's ready frame reaches it. On the desktop the message box is right from the
 * room's first moment, so nothing on screen changes with that frame.
 */
export async function watchRoomReady(page: Page): Promise<void> {
	await page.addInitScript(() => {
		const data = Object.getOwnPropertyDescriptor(MessageEvent.prototype, "data")!;
		Object.defineProperty(MessageEvent.prototype, "data", {
			...data,
			get() {
				const value = data.get!.call(this);
				if (typeof value === "string" && value.includes('"type":"ready"')) (window as { roomReady?: boolean }).roomReady = true;
				return value;
			},
		});
	});
}

export async function roomReady(page: Page): Promise<void> {
	await page.waitForFunction(() => (window as { roomReady?: boolean }).roomReady === true, undefined, { timeout: 15000 });
}
