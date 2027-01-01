import type { ConversationState } from "../voice/conversation";
import type { Levels } from "../voice/levels";
import { CallDoor } from "./call-door";
import { Clock, shownOf } from "./call-view";
import { CallWave } from "./call-wave";
import { HangUpIcon, MicrophoneIcon } from "./icons";
import { roomColour } from "./room-door";

/**
 * A call goes on while the person looks at something else: this small sign of
 * it is there on every page. Its left part leads back to the room, beside it
 * are the microphone and Hang up. What the room asks is answered in the room,
 * so here it only says that it waits.
 */
export function CallElsewhere({ roomId, roomName, state, since, hearing, saying, onBack, onMute, onEnd }: {
	roomId: string;
	roomName: string;
	state: ConversationState;
	since: number;
	hearing: Levels;
	saying: Levels;
	onBack(): void;
	onMute(on: boolean): void;
	onEnd(): void;
}) {
	const { status, does, word, says, lasts, sent } = shownOf(state);
	const levels = does === "speaks" ? saying : does === "listens" ? hearing : undefined;
	// A wait for the answer shows in the line; the rest is worth its word.
	const wordy = says && !lasts;
	return (
		<div role="region" aria-label={`Call with ${roomName}`} style={roomColour(roomId)} className={`call-elsewhere has-room-colour is-${status}`}>
			<button type="button" className="call-elsewhere-back" title={`Back to ${roomName}`} onClick={onBack}>
				<span className="sr-only">Back to the call with </span>
				<CallDoor roomId={roomId} name={roomName} does={does} levels={levels} size={20} />
				<span className="call-elsewhere-name">{roomName}</span>
				{!wordy && <CallWave heard={levels ? { from: does === "speaks" ? "room" : "you", levels } : null} thinks={does === "thinks" || !!sent} />}
				{wordy ? <span className="call-word" aria-hidden="true">{word}</span> : since > 0 && <Clock since={since} />}
			</button>
			<span className="sr-only" role="status">{wordy ? word : ""}</span>
			<button type="button" className={`icon-btn call-btn voice-mute-btn${state.muted ? " is-off" : ""}`} aria-label={state.muted ? "Unmute" : "Mute"} title={state.muted ? "Turn your microphone on" : "Turn your microphone off"} onClick={() => onMute(!state.muted)}><MicrophoneIcon size={16} off={state.muted} /></button>
			<button type="button" className="icon-btn call-btn voice-end-btn" aria-label="Hang up" title="Hang up" onClick={onEnd}><HangUpIcon size={18} /></button>
		</div>
	);
}
