import type { ReactNode } from "react";
import type { PersistentAgentStatus } from "../types";
import { PlusIcon } from "./icons";
import { ModelPickFace, modelPickWords } from "./model-pick-control";
import { SideButton } from "./side-button";
import { makeInert } from "./still-picture";
import { MicrophoneButton } from "./voice-composer";

// The marks around a chat in the frame of the page's first room. Nothing here has seen a room yet, so there is no copy of
// them (room-picture.ts), and on a slow computer they came long after the box. They are the room's own marks, at their
// places: change one there, and it changes here too. To look at only.

const nothing = () => {};
const Still = ({ children }: { children: ReactNode }) => <span className="still-picture" aria-hidden="true" ref={makeInert}>{children}</span>;

export function FirstAttach() {
	return <div className="composer-box-status" aria-hidden="true" ref={makeInert}><div className="composer-actions"><button type="button" className="rs-btn rs-btn-icon room-menu-button" aria-label="Add files"><PlusIcon size={18} /></button></div></div>;
}

export function FirstControls({ voice }: { voice: boolean }) {
	return <Still><div className="composer-actions">{voice && <MicrophoneButton keyLabel="" disabled={false} onPress={nothing} />}</div></Still>;
}

export function FirstModel({ box, phone }: { box: PersistentAgentStatus["messageBox"]; phone: boolean }) {
	const placement = phone ? "header" : "row", words = box?.model && modelPickWords(box.model.name, box.effort);
	return words ? <Still><div className="composer-under-controls"><div className={`model-pick-control model-pick-in-${placement}`}><button type="button" className="model-pick-trigger" aria-label={words.level ? `Model and effort: ${words.name} ${words.level}` : `Model: ${words.name}`}><ModelPickFace {...words} plain /></button></div></div></Still> : null;
}

export function FirstSideButton() {
	return <Still><SideButton open={false} /></Still>;
}
