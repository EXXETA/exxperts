// Test-only, loaded with `node --import` by the smokes that hold a room's
// opening (team-room-session-smoke.ts among them), so a smoke can set the order
// of a page joining the room, the room's first page leaving and the room's
// session being made, or of the frames a room reads while an answer settles.
// It patches the server it is started with: the entry is
// src/index.ts, or the file ROOM_OPEN_HOLD_ENTRY names. In ROOM_OPEN_HOLD_DIR:
// - `arm` (the smoke writes it): the next room bind to begin is held before its
//   session is made, until `go` exists; `held` is written once it is held.
// - From `held` on, the server's live connections that close are taken in only
//   once `closes-go` exists (and before a held bind goes on, if it exists by
//   then); each one held writes a line to `closes`.
// - `disposed`: a line each time a room's session is disposed.
// - `end-arm` (the smoke writes it): the next room session to end is held as its
//   extensions are told it ended, until `end-go` exists; `end-held` is written
//   once it is held. The server's own wait for that (room-session-end.ts, 5 s)
//   is stretched to this file's bound for that end, so a slow machine doesn't
//   end it before the smoke lets it go.
// - `settle-arm` (the smoke writes it): the next answer to end is held once the
//   runtime has ended it, before the room settles it, until `settle-go` exists;
//   `settle-held` is written once it is held. While it is held, each frame the
//   server takes in from a live connection adds `<type> <id>` to `settle-read`,
//   once the server's handler has had it: a smoke can then send another frame
//   knowing the room read the first.
// Every wait is bounded, so a smoke that never lets go still ends.
import fs from "node:fs";
import path from "node:path";

const holdDir = process.env.ROOM_OPEN_HOLD_DIR;
const entry = path.resolve(process.argv[1] ?? "");
const serverEntry = entry.replace(/\\/g, "/").endsWith("src/index.ts") || (!!process.env.ROOM_OPEN_HOLD_ENTRY && entry === path.resolve(process.env.ROOM_OPEN_HOLD_ENTRY));

// NODE_OPTIONS also reaches npx and tsx; only the server process is patched.
if (serverEntry && holdDir) {
	const at = (name) => path.join(holdDir, name);
	const runtime = await import("@exxeta/exxperts-runtime");
	const { WebSocket } = await import("ws");
	const LIMIT_MS = 30_000;
	// The timer as it is now: the end's hold below replaces the global one for one call.
	const realSetTimeout = globalThis.setTimeout;
	const tick = () => new Promise((resolve) => realSetTimeout(resolve, 20));

	// The close events held back, and whether closes are held now.
	let heldCloses = null;
	const letClosesGo = () => {
		const queued = heldCloses ?? [];
		heldCloses = null;
		for (const emit of queued) emit();
	};
	const holdCloses = async () => {
		heldCloses = [];
		for (const until = Date.now() + LIMIT_MS; heldCloses && !fs.existsSync(at("closes-go")) && Date.now() < until;) await tick();
		letClosesGo();
	};
	// Whether an answer is held as it settles, so the frames read meanwhile are written down.
	let settleHeld = false;
	const emit = WebSocket.prototype.emit;
	WebSocket.prototype.emit = function (event, ...args) {
		if (event === "message" && settleHeld) {
			const handled = emit.call(this, event, ...args);
			let frame = {};
			try { frame = JSON.parse(String(args[0])); } catch {}
			fs.appendFileSync(at("settle-read"), `${frame?.type} ${frame?.id}\n`);
			return handled;
		}
		if (event === "close" && heldCloses) {
			heldCloses.push(() => emit.call(this, event, ...args));
			fs.appendFileSync(at("closes"), "close\n");
			return true;
		}
		return emit.call(this, event, ...args);
	};

	const reload = runtime.DefaultResourceLoader.prototype.reload;
	runtime.DefaultResourceLoader.prototype.reload = async function (...args) {
		let armed = false;
		try {
			fs.renameSync(at("arm"), at("held"));
			fs.writeFileSync(at("held"), "held\n");
			armed = true;
		} catch {}
		if (armed) {
			void holdCloses();
			for (const until = Date.now() + LIMIT_MS; !fs.existsSync(at("go")) && Date.now() < until;) await tick();
			if (fs.existsSync(at("closes-go"))) letClosesGo();
		}
		return reload.apply(this, args);
	};

	const ending = (event) => event === "session_shutdown" && fs.existsSync(at("end-arm"));
	const hasHandlers = runtime.ExtensionRunner.prototype.hasHandlers;
	runtime.ExtensionRunner.prototype.hasHandlers = function (event, ...args) {
		return ending(event) || hasHandlers.call(this, event, ...args);
	};
	const emitEvent = runtime.ExtensionRunner.prototype.emit;
	runtime.ExtensionRunner.prototype.emit = async function (event, ...args) {
		if (ending(event?.type)) {
			let held = false;
			try {
				fs.renameSync(at("end-arm"), at("end-held"));
				fs.writeFileSync(at("end-held"), "held\n");
				held = true;
			} catch {}
			if (held) {
				// The end's own wait starts right after this call returns, before anything else runs: its timer is the next
				// one set, and it gets this file's bound in place of its own.
				globalThis.setTimeout = function (run, _ms, ...rest) {
					globalThis.setTimeout = realSetTimeout;
					return realSetTimeout(run, LIMIT_MS + 1_000, ...rest);
				};
				for (const until = Date.now() + LIMIT_MS; !fs.existsSync(at("end-go")) && Date.now() < until;) await tick();
				globalThis.setTimeout = realSetTimeout;
			}
		}
		return emitEvent.call(this, event, ...args);
	};

	// The room awaits the runtime's prompt and settles the answer after it returns: holding its return holds the settle.
	const prompt = runtime.AgentSession.prototype.prompt;
	runtime.AgentSession.prototype.prompt = async function (...args) {
		try {
			return await prompt.apply(this, args);
		} finally {
			try {
				fs.renameSync(at("settle-arm"), at("settle-held"));
				settleHeld = true;
				fs.writeFileSync(at("settle-held"), "held\n");
			} catch {}
			if (settleHeld) {
				for (const until = Date.now() + LIMIT_MS; !fs.existsSync(at("settle-go")) && Date.now() < until;) await tick();
				settleHeld = false;
			}
		}
	};

	const dispose = runtime.AgentSession.prototype.dispose;
	runtime.AgentSession.prototype.dispose = function (...args) {
		try { fs.appendFileSync(at("disposed"), "disposed\n"); } catch {}
		return dispose.apply(this, args);
	};
}
