import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { ChatItem } from "../types";
import type { ConversationState } from "../voice/conversation";
import type { Levels } from "../voice/levels";
import { setupLine, STAYS_HERE, type SetupProgress } from "../voice/setup";
import { CallDoor, type DoorDoes } from "./call-door";
import { CallSettings } from "./call-settings";
import { CallWords } from "./call-words";
import { CloseIcon, GearIcon, HangUpIcon, MessageIcon, MicrophoneIcon } from "./icons";
import { roomColour } from "./room-door";
import { callClock } from "../voice/call-line";
import { CallWave } from "./call-wave";
import { Progress } from "./voice-composer";

/**
 * A call with the room: a strip on the message box, one row high. From the
 * left the room's door, which shows who has the word, the sound of whoever
 * speaks, the clock, and the call's four buttons. The box under it stays as it
 * is, for what is easier typed or attached. What is written to be read, such as
 * a list, stands in the chat above it (voice/call-fold.ts). What is said opens
 * over the strip with a press on Words, and never by itself.
 *
 * The strip has words only for what a voice can't tell: that the microphone is
 * off, that something waits for a yes, that there is no connection, and that
 * an answer takes its time.
 */
type Talking = {
	setup?: undefined;
	state: ConversationState;
	/** When it was put through, by Date.now(); 0 until then. */
	since: number;
	hearing: Levels;
	saying: Levels;
	/** What was said in it so far. */
	said: readonly ChatItem[];
	onMute(on: boolean): void;
	onHush(): void;
	onDone(): void;
	onEnd(): void;
	/** Missing on a phone: the voice is set at the computer. */
	onSettings?(): void;
	/** What was said for later isn't wanted any more. */
	onDropNext(): void;
	/** Longer pauses from now on. */
	onMoreTime(on: boolean): void;
};
type Setup = { setup: SetupProgress | null; /** Once everything is there. */ onStart(): void; onEnd(): void };
type Props = (Talking | Setup) & { roomId: string; roomName: string; /** On a paired phone. */ remote: boolean };

/** A pause can change what a press means while the finger is on its way: for this long it does nothing. */
const CHANGED_MS = 400;

/** m:ss, and nothing a screen reader reads out. */
export function Clock({ since }: { since: number }) {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		const timer = window.setInterval(() => setNow(Date.now()), 1000);
		return () => window.clearInterval(timer);
	}, []);
	return <span className="call-clock" role="timer" aria-label="Length of the call">{callClock((now - since) / 1000)}</span>;
}

/** From five seconds on a wait is counted, so nobody takes it for a standstill. */
function Seconds({ since }: { since: number }) {
	const [now, setNow] = useState(() => performance.now());
	useEffect(() => {
		const timer = window.setInterval(() => setNow(performance.now()), 1000);
		return () => window.clearInterval(timer);
	}, []);
	const seconds = Math.floor((now - since) / 1000);
	if (seconds < 5) return null;
	return <>{seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`}</>;
}

type Shown = {
	status: string;
	does: DoorDoes;
	/** The state in a word, for a screen reader, and on the strip where `says`. */
	word: string;
	says?: boolean;
	/** What was said is on its way: the line shows that it was heard. */
	sent?: boolean;
	/** It is only worth a word once it lasts. */
	lasts?: boolean;
	/** A sentence of its own over the strip: something the person has to do or know. */
	note?: string;
};

/** What the state looks like, in one place. A state it doesn't know looks like a wait. */
export function shownOf({ status, muted, caption, silentMicrophone, covered, takesNo, working, doing, mayGoOn, held, offline }: ConversationState): Shown {
	if (covered) return { status, does: "paused", word: "Paused", says: true, note: "The room waits until you are back here." };
	// What it says about it is still heard.
	if (offline && status !== "speaking") return { status, does: "paused", word: "No connection", says: true, note: offline === "deaf" ? "You can't be heard until it is back." : "What you say is kept, and goes to the room when it is back." };
	switch (status) {
		case "speaking": return { status, does: "speaks", word: "Speaking" };
		case "asking": return { status, does: "asks", word: takesNo ? "Waiting for your OK" : "Waiting for your answer", says: true, note: takesNo ? (muted ? "Allow it above, or unmute to say no." : "Allow it above, or say no.") : caption || "Answer the question above to go on." };
		case "waiting": return { status, does: "thinks", word: "Waiting for the room", says: true };
		case "thinking":
			// They may go on with the sentence: to them, it still listens.
			if (mayGoOn && !muted) return { status: "hearing", does: "listens", word: "Listening", sent: true };
			return { status, does: "thinks", word: working ? doing || "Working" : "Thinking", says: true, lasts: true };
		case "starting": return { status, does: "rings", word: "Calling…", says: true };
	}
	if (muted) return { status, does: "muted", word: "Muted", says: true };
	if (silentMicrophone && status === "listening") return { status, does: "listens", word: "Listening", note: "Your microphone gives no sound. Check that it is on and selected." };
	if (held && !caption) return { status, does: "listens", word: "Taking your time", says: true };
	return { status, does: "listens", word: "Listening" };
}

function CallButton({ label, title, className = "", pressed, expanded, onPress, children }: { label: string; title: string; className?: string; pressed?: boolean; expanded?: boolean; onPress(): void; children: ReactNode }) {
	return <button type="button" className={`icon-btn call-btn${className ? ` ${className}` : ""}`} aria-label={label} title={title} aria-pressed={pressed} aria-expanded={expanded} onClick={onPress}>{children}</button>;
}

export function CallView(props: Props) {
	const { roomId, roomName } = props;
	const panelRef = useRef<HTMLDivElement>(null);
	useShutsAsItGoes(panelRef);
	const [words, setWords] = useState(false);
	const [settings, setSettings] = useState(false);
	const closeSettings = useCallback(() => setSettings(false), []);
	const talking = "state" in props ? props : null;
	const before = talking ? null : (props as Setup);
	const setup = before?.setup ?? null;
	const ready = setup?.step === "ready";
	const muted = talking?.state.muted ?? false;
	const shown: Shown = talking ? shownOf(talking.state)
		: ready ? { status: "setup", does: "muted", word: "Ready to call", says: true }
		: { status: "setup", does: "rings", word: setup ? "Getting ready, just this once" : "Calling…", says: true, note: setup ? STAYS_HERE : undefined };
	const { status, does } = shown;
	const next = talking?.state.next ?? "";
	// Nothing was said yet: how it works, in five words.
	const begins = !!talking && talking.said.length === 0 && status === "listening" && !shown.says && !shown.note;

	const press = !talking || talking.state.covered ? null
		: status === "speaking" || status === "thinking" || status === "asking" ? { label: "Stop the answer", title: "Stop the answer (Escape)", run: talking.onHush }
		: status === "hearing" ? { label: "Send now", title: "Send what you said now", run: talking.onDone } : null;
	const pressRef = useRef({ label: "", at: 0 });
	const label = press?.label ?? "";
	useEffect(() => {
		const was = pressRef.current.label;
		pressRef.current = { label, at: was && was !== label ? performance.now() : 0 };
	}, [label]);
	const onDoor = () => { if (press && (!pressRef.current.at || performance.now() - pressRef.current.at > CHANGED_MS)) press.run(); };

	const levels = does === "speaks" ? talking?.saying : does === "listens" ? talking?.hearing : undefined;
	const door = <CallDoor roomId={roomId} name={roomName} does={does} levels={levels} />;
	return (
		<div
			ref={panelRef} role="region" aria-label={`Call with ${roomName}`} style={roomColour(roomId)}
			className={`voice-panel has-room-colour is-${status}${muted ? " is-muted" : ""}${talking?.state.covered ? " is-covered" : ""}${next ? " has-next" : ""}`}
		>
			{talking && settings && <CallSettings remote={props.remote} moreTime={!!talking.state.moreTime} onMoreTime={talking.onMoreTime} onAll={talking.onSettings} onClose={closeSettings} />}
			{talking && words && <CallWords said={talking.said} hears={status === "hearing" ? talking.state.caption : ""} />}
			{shown.note && <p className="call-note" role={talking ? "status" : undefined}>{shown.note}</p>}
			{next && (
				<div className="call-note call-next">
					<span title={next}>Next: {next}</span>
					<button type="button" className="icon-btn" aria-label="Take it back" title="Take it back: this isn't sent" onClick={talking!.onDropNext}><CloseIcon size={14} /></button>
				</div>
			)}
			{/* A press with the mouse leaves the cursor in the message box: a space or Enter after it is for the words there, not for the button again. */}
			<div className="call-strip" onMouseDown={(event) => event.preventDefault()}>
				{press ? <button type="button" className="call-face-btn" aria-label={press.label} title={press.title} onClick={onDoor}>{door}</button> : door}
				{!setup && <CallWave heard={levels ? { from: does === "speaks" ? "room" : "you", levels } : null} thinks={does === "thinks" || !!shown.sent} />}
				{talking && talking.since > 0 && <Clock since={talking.since} />}
				<span className={`call-word${shown.lasts ? " only-lasting" : ""}`}>
					<span role="status" className={shown.says ? undefined : "sr-only"}>{shown.word}</span>
					{shown.lasts && <span aria-hidden="true"> <Seconds key={talking!.state.since} since={talking!.state.since} /></span>}
					{begins && <span className="call-begins">Just talk. A pause sends it.</span>}
				</span>
				{setup && !ready && <><Progress progress={setup} /><span className="voice-bar-status">{setupLine(setup)}</span></>}
				<div className="call-btns" role="group" aria-label="Call">
					{talking && (
						<>
							<CallButton label="Words" pressed={words} title={words ? "Hide what is said" : "Read what is said"} onPress={() => setWords(!words)}><MessageIcon size={16} /></CallButton>
							<CallButton label="Voice" className="call-settings-btn" expanded={settings} title="Voice, speed and pauses" onPress={() => setSettings(!settings)}><GearIcon size={16} /></CallButton>
							<CallButton label={muted ? "Unmute" : "Mute"} className={`voice-mute-btn${muted ? " is-off" : ""}`} title={muted ? "Turn your microphone on" : "Turn your microphone off"} onPress={() => talking.onMute(!muted)}><MicrophoneIcon size={16} off={muted} /></CallButton>
						</>
					)}
					{ready && <button type="button" className="rs-btn rs-btn-primary rs-btn-sm voice-start-btn" onClick={() => before!.onStart()}>Start the call</button>}
					{!setup ? <CallButton label="Hang up" className="voice-end-btn" title="Hang up" onPress={props.onEnd}><HangUpIcon size={18} /></CallButton>
						: <CallButton label="Cancel" title="Cancel (Escape)" onPress={props.onEnd}><CloseIcon size={16} /></CallButton>}
				</div>
			</div>
		</div>
	);
}

/** Hung up, its place is the chat's again at once; a picture of it goes down behind the box, its door falling shut. */
function useShutsAsItGoes(ref: { current: HTMLDivElement | null }): void {
	useLayoutEffect(() => {
		const panel = ref.current!;
		// The next call doesn't wait for the last one's picture.
		document.querySelector(".voice-panel.is-over")?.remove();
		return () => {
			const place = panel.closest(".composer");
			if (!place || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
			const box = panel.getBoundingClientRect(), within = place.getBoundingClientRect();
			const picture = panel.cloneNode(true) as HTMLElement;
			picture.setAttribute("aria-hidden", "true");
			picture.inert = true;
			picture.classList.add("is-over");
			Object.assign(picture.style, { left: `${box.left - within.left}px`, bottom: `${within.bottom - box.bottom}px`, width: `${box.width}px`, height: `${box.height}px` });
			// A copy of a canvas is empty.
			const line = panel.querySelector("canvas"), copy = picture.querySelector("canvas");
			if (line && copy && line.width > 0) copy.getContext("2d")!.drawImage(line, 0, 0);
			// After the page has drawn: the room may be gone with the call.
			requestAnimationFrame(() => {
				if (!place.isConnected || panel.isConnected) return;
				place.append(picture);
				const leaf = picture.querySelector<HTMLElement>(".call-door-leaf");
				leaf?.animate([{}, { transform: "perspective(420px) rotateY(0deg)" }], { duration: 160, easing: "ease-in", fill: "forwards" });
				picture.animate([{ opacity: 1 }, { opacity: 1, offset: .4 }, { opacity: 0, transform: "translateY(8px)" }], { duration: 260, easing: "ease-in" }).finished.finally(() => picture.remove());
			});
		};
	}, []);
}
