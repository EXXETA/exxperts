// A page whose drawing comes late, as on a slow or busy computer: what the app sets waits so many milliseconds before it
// shows. Words typed, buttons pressed and frames that arrive in between show what the app reads too early.
//   FUZZ_LATE=80 npx tsx scripts/fuzz/fuzz-together.ts 7 28
import type { BrowserContext } from "playwright";

export async function drawsLate(context: BrowserContext): Promise<void> {
	const most = Number(process.env.FUZZ_LATE ?? 0);
	if (!most) return;
	await context.addInitScript((ms) => {
		const post = MessagePort.prototype.postMessage;
		// The page's scheduler steps through a message port; each step in order, none lost.
		MessagePort.prototype.postMessage = function (this: MessagePort, ...step: unknown[]) { setTimeout(() => Reflect.apply(post, this, step), ms); };
	}, most);
}
