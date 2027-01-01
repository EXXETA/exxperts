import { useEffect, useRef, useState } from "react";
import { fetchJson } from "../api";
import { prepareVoice, setupLine, type SetupProgress } from "../voice/setup";
import type { VoiceFailure } from "../voice/microphone";

/**
 * At the computer, where phones are paired: what a phone needs before one can speak on it. Only the computer may fetch
 * it, so it is offered here, and nobody has to come back for it from the train.
 */
export function PhoneSpeakingRow() {
	const [missing, setMissing] = useState(0);
	const [progress, setProgress] = useState<SetupProgress | null>(null);
	const [busy, setBusy] = useState(false);
	const [problem, setProblem] = useState<string | null>(null);
	const [done, setDone] = useState(false);
	const left = useRef(new AbortController());
	useEffect(() => {
		const leave = left.current = new AbortController();
		void fetchJson<{ engine: { available: boolean }; models: Array<{ kind: string; installed: boolean; bytes: number }> }>("/api/voice/settings")
			.then(({ engine, models }) => { if (!leave.signal.aborted) setMissing(engine.available ? models.reduce((sum, model) => sum + (model.installed || (model.kind !== "speech-in" && model.kind !== "speech-out") ? 0 : model.bytes), 0) : 0); }).catch(() => {});
		return () => leave.abort();
	}, []);
	if (!missing) return null;
	const get = async () => {
		const leave = left.current.signal;
		setBusy(true);
		setProblem(null);
		try {
			await prepareVoice(["speech-in", "speech-out"], (now) => { if (!leave.aborted) setProgress(now); }, new AbortController().signal, leave);
			if (!leave.aborted) setDone(true);
		} catch (error) {
			const { failure } = error as { failure?: VoiceFailure };
			if (!leave.aborted) setProblem([failure?.message ?? (error as Error).message, failure?.fix].filter(Boolean).join(" "));
		} finally {
			if (!leave.aborted) { setBusy(false); setProgress(null); }
		}
	};
	return (
		<div className="settings-row">
			<div className="settings-row-main">
				<span className="settings-row-label">Speaking on your phone</span>
				<span className="settings-row-sub" role={problem ? "alert" : "status"}>{problem ?? (done ? "This computer can understand speech now." : busy ? `Getting the voice${progress ? `, ${setupLine(progress)}` : ""}` : `This computer understands what you say there. It needs a one-time download of ${Math.round(missing / 1_000_000)} MB first.`)}</span>
			</div>
			{!done && <button type="button" className="rs-btn" disabled={busy} onClick={() => void get()}>{problem ? "Try again" : "Download"}</button>}
		</div>
	);
}
