import { fetchJson } from "../api";
import { notSetUp } from "./phone-voice";
import type { VoiceFailure } from "./microphone";
import { t } from "../words";

/**
 * What a voice needs before its first word, fetched the moment it is asked
 * for: pressing the microphone gets the listening model, talking gets the
 * speaking one too. The message box shows how far it is. When it is there, the
 * microphone waits for one more press: a minute after the first, the person may
 * be talking to someone else. Settings, Voice is for looking them up and
 * deleting them, never a step on the way.
 */

export type ModelKind = "speech-in" | "speech-out" | "voices-apart";
/** How much of what is missing is there: a share from 0 to 1, and in bytes. */
export type SetupProgress = { share: number; receivedBytes: number; totalBytes: number; step: "downloading" | "unpacking" | "ready" };
/** Everything is there, and nothing listens before one more press. */
export const READY: SetupProgress = { share: 1, receivedBytes: 0, totalBytes: 0, step: "ready" };

type Model = {
	id: string;
	kind: ModelKind;
	bytes: number;
	installed: boolean;
	download: { phase: "idle" | "downloading" | "verifying" | "extracting" | "ready" | "error"; receivedBytes: number; totalBytes: number; unpackedBytes: number; message: string | null; running: boolean };
};
type Payload = { engine: { available: boolean; message: string | null }; models: Model[] };

const POLL_MS = 400;
/** Unpacking takes as long as the download on a fast connection, so it has half the bar. */
const DOWNLOAD_SHARE = 0.5;

/** One promise in one wording, wherever words go on to a room; dictation alone needs only its first sentence. */
export const STAYS_HERE = "Your voice stays on this computer.";
export const WORDS_GO = "Your voice stays on this computer. Only the words go to the room's AI.";

const failed = (code: string, message: string, fix?: string) => Object.assign(new Error(message), { failure: { code, message, fix } satisfies VoiceFailure });

/** What keeps the voice from being there, in words that say what to do about it. */
function whyNot(error: unknown): Error {
	if ((error as { failure?: VoiceFailure }).failure) return error as Error;
	if ((error as { status?: number }).status !== undefined) return failed("setup", "Voice could not be set up.", (error as Error).message);
	return navigator.onLine ? failed("server", "exxperts doesn't answer right now.", "Wait a moment and try again.") : failed("download", "exxperts needs the internet once to get the voice.", "Connect and try again.");
}

/**
 * Resolves once every model of these kinds is on the computer; at once when
 * they are there already. `stop` cancels the download; `leave` only ends the
 * waiting, and the download goes on. A phone (`remote`) starts no download.
 * True when something had to come down first. `before` may refuse that.
 */
export async function prepareVoice(kinds: readonly ModelKind[], onProgress: (progress: SetupProgress) => void, stop: AbortSignal, leave: AbortSignal, remote = false, before?: () => Promise<void>): Promise<boolean> {
	try { return await getModels(kinds, onProgress, stop, leave, remote, before); } catch (error) { throw whyNot(error); }
}

async function getModels(kinds: readonly ModelKind[], onProgress: (progress: SetupProgress) => void, stop: AbortSignal, leave: AbortSignal, remote: boolean, before?: () => Promise<void>): Promise<boolean> {
	const read = () => fetchJson<Payload>("/api/voice/settings");
	let payload = await read();
	if (!payload.engine.available) throw failed("voice_unavailable", payload.engine.message ?? "Voice is unavailable on this system.");
	const wanted = payload.models.filter((model) => kinds.includes(model.kind) && !model.installed).map((model) => model.id);
	const over = () => stop.aborted || leave.aborted;
	if (wanted.length === 0 || over()) return false;
	if (remote) {
		// All that is missing, whichever button was pressed: the other one would send the person to the computer again.
		const gone = (kind: ModelKind) => payload.models.some((model) => model.kind === kind && !model.installed);
		const failure = notSetUp({ listening: gone("speech-in"), speaking: gone("speech-out") });
		throw Object.assign(new Error(failure.message), { failure });
	}
	await before?.();
	if (over()) return false;
	const cancel = () => { for (const id of wanted) void fetchJson(`/api/voice/models/${id}/download`, { method: "DELETE" }).catch(() => {}); };
	stop.addEventListener("abort", cancel);
	try {
		await Promise.all(wanted.map((id) => fetchJson(`/api/voice/models/${id}/download`, { method: "POST" })));
		if (stop.aborted) { cancel(); return false; }
		for (;;) {
			payload = await read();
			if (over()) return false;
			const models = payload.models.filter((model) => wanted.includes(model.id));
			const broken = models.find((model) => model.download.phase === "error");
			if (broken) throw failed("download", broken.download.message ?? "The download failed.");
			if (models.every((model) => model.installed && !model.download.running)) return true;
			onProgress(progressOf(models));
			// One that was cancelled a moment ago was still stopping when it was asked for.
			for (const model of models) if (!model.installed && !model.download.running && !over()) await fetchJson(`/api/voice/models/${model.id}/download`, { method: "POST" });
			await new Promise((resolve) => setTimeout(resolve, POLL_MS));
		}
	} finally {
		stop.removeEventListener("abort", cancel);
	}
}

export function progressOf(models: readonly Model[]): SetupProgress {
	const total = models.reduce((sum, model) => sum + model.bytes, 0);
	let received = 0;
	let done = 0;
	for (const model of models) {
		const unpacked = model.installed || model.download.phase === "ready";
		const got = unpacked || model.download.phase === "verifying" || model.download.phase === "extracting" ? model.bytes : Math.min(model.bytes, model.download.receivedBytes);
		received += got;
		done += unpacked ? model.bytes : got * DOWNLOAD_SHARE + Math.min(model.bytes, model.download.unpackedBytes) * (1 - DOWNLOAD_SHARE);
	}
	return { share: total > 0 ? done / total : 1, receivedBytes: received, totalBytes: total, step: received >= total ? "unpacking" : "downloading" };
}

/** "43 of 107 MB". */
export function setupLine(progress: SetupProgress): string {
	const mb = (bytes: number) => Math.round(bytes / 1_000_000);
	if (progress.step === "ready") return "Ready";
	return progress.step === "unpacking" ? "Unpacking" : t("{got} of {all} MB", { got: mb(progress.receivedBytes), all: mb(progress.totalBytes) });
}
