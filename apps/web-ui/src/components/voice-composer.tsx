import { useEffect, useRef, type MutableRefObject, type ReactNode } from "react";
import type { Levels } from "../voice/levels";
import { setupLine, STAYS_HERE, type SetupProgress } from "../voice/setup";
import { CheckIcon, CloseIcon, MicrophoneIcon, SoundWaveIcon } from "./icons";

/**
 * Voice in the message box: the microphone beside Send, the wave that takes
 * Send's place while the box is empty, and the row a dictation shows under its
 * words. The strip of a call, on top of the box, is call-view.tsx.
 */

export type ComposerVoice = {
	/** Filled by the box with its own send. */
	submitRef: MutableRefObject<(() => void) | null>;
	microphone: ReactNode;
	/** Stands where Send does while there is nothing to send. */
	talk: ReactNode | null;
	/** In place of the box's bottom row, but for Send. */
	bar: ReactNode;
	/** What Send does while dictating: the last words first, then the message. */
	sendDictated: (() => void) | null;
	/** On top of the box: the call. */
	panel: ReactNode;
	/** When the call that is on began, by Date.now(), or 0: what its messages are marked with (voice/call-fold.ts). */
	since: number;
};

/** The caret and the focus stay in the box. */
const keepFocus = (event: { preventDefault(): void }) => event.preventDefault();

export function MicrophoneButton({ keyLabel, disabled, onPress }: { keyLabel: string; disabled: boolean; onPress(): void }) {
	return (
		<button type="button" className="icon-btn icon-btn-square voice-mic-btn" disabled={disabled} onMouseDown={keepFocus} onClick={onPress} aria-label="Dictate" title={`Dictate: speak, and the text appears here (${keyLabel})`}><MicrophoneIcon /></button>
	);
}

export function TalkButton({ onPress }: { onPress(): void }) {
	return <button type="button" className="send-btn voice-talk-btn" onMouseDown={keepFocus} onClick={onPress} aria-label="Call this room" title="Call this room: talk, and hear it answer"><SoundWaveIcon /></button>;
}

/** The last seconds of sound as bars, the newest on the right. */
function Wave({ levels }: { levels: Levels }) {
	const canvasRef = useRef<HTMLCanvasElement>(null);
	useEffect(() => {
		const canvas = canvasRef.current!;
		const pen = canvas.getContext("2d")!;
		const BAR = 3;
		const GAP = 2;
		let frame = 0;
		let drawn = -1;
		const draw = () => {
			frame = requestAnimationFrame(draw);
			const { clientWidth: width, clientHeight: height } = canvas;
			const scale = window.devicePixelRatio || 1;
			const resized = canvas.width !== Math.round(width * scale);
			if (drawn === levels.count && !resized) return;
			drawn = levels.count;
			if (resized) { canvas.width = Math.round(width * scale); canvas.height = Math.round(height * scale); }
			pen.setTransform(scale, 0, 0, scale, 0, 0);
			pen.clearRect(0, 0, width, height);
			pen.fillStyle = getComputedStyle(canvas).color;
			const count = Math.ceil(width / (BAR + GAP));
			// Two frames of sound to a bar; whole pairs, so a bar keeps its height as it moves.
			const ahead = levels.count % 2;
			for (let bar = 0; bar < count; bar++) {
				const at = levels.past.length - ahead - 2 * (bar + 1);
				const level = at >= 0 ? Math.max(levels.past[at], levels.past[at + 1] ?? 0) : 0;
				const tall = Math.max(BAR, level * height);
				pen.globalAlpha = at >= 0 ? 1 : 0.35;
				pen.beginPath();
				pen.roundRect(width - (bar + 1) * (BAR + GAP) + GAP, (height - tall) / 2, BAR, tall, BAR / 2);
				pen.fill();
			}
		};
		draw();
		return () => cancelAnimationFrame(frame);
	}, [levels]);
	return <canvas ref={canvasRef} className="voice-wave" aria-hidden="true" />;
}

export function DictationBar({ levels, listening, finishing, keyLabel, onCancel, onDone }: { levels: Levels; listening: boolean; finishing: boolean; keyLabel: string; onCancel(): void; onDone(): void }) {
	return (
		<div className="voice-bar composer-actions" role="group" aria-label="Dictation">
			<button type="button" className="icon-btn icon-btn-square" onMouseDown={keepFocus} onClick={onCancel} aria-label="Cancel dictation" title="Cancel and remove the words (Escape)"><CloseIcon /></button>
			<Wave levels={levels} />
			<span className="voice-bar-status" role="status">{finishing ? "One moment" : listening ? "Listening" : "Opening the microphone"}</span>
			<button type="button" className="icon-btn icon-btn-square voice-done-btn" disabled={finishing} onMouseDown={keepFocus} onClick={onDone} aria-label="Done" title={`Done: keep the text (${keyLabel})`}><CheckIcon size={16} /></button>
		</div>
	);
}

export function Progress({ progress }: { progress: SetupProgress }) {
	const share = Math.round(progress.share * 100);
	return <span className="voice-progress" role="progressbar" aria-label="Setting up voice" aria-valuemin={0} aria-valuemax={100} aria-valuenow={share}><span style={{ width: `${share}%` }} /></span>;
}

export function SetupBar({ progress, onStart, onCancel }: { progress: SetupProgress; onStart(): void; onCancel(): void }) {
	const ready = progress.step === "ready";
	return (
		<div className="voice-bar is-setting-up composer-actions" role="group" aria-label="Setting up dictation">
			<button type="button" className="icon-btn icon-btn-square" onMouseDown={keepFocus} onClick={onCancel} aria-label="Cancel" title={ready ? "Not now" : "Cancel the download"}><CloseIcon /></button>
			<span className="voice-setup-words" role={ready ? "status" : undefined}>{ready ? <b>Dictation is ready.</b> : <><b>Setting up dictation, just this once.</b> {STAYS_HERE}</>}</span>
			{ready ? <button type="button" className="rs-btn rs-btn-primary voice-start-btn" onMouseDown={keepFocus} onClick={onStart}>Start dictating</button> : (
				<>
					<Progress progress={progress} />
					<span className="voice-bar-status">{setupLine(progress)}</span>
				</>
			)}
		</div>
	);
}
