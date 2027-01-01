import { type ReactNode, useEffect, useRef, useState } from "react";
import { CANCEL, COMMANDS_NEED_CHANGES_LINE, FULL_ACCESS, FULL_ACCESS_LINE, MODE_LINES, MODE_NAMES, NO_FOLDER_LINE, ROOM_ANSWERING_CHANGE_LINE, RUN_WITHOUT_ASKING, RUN_WITHOUT_ASKING_BODY, RUN_WITHOUT_ASKING_TITLE } from "../../../web-server/src/room-box/card-text";
import { commandsKey, type CommandsLevel, commandsMay, type CommandsNow, programsHeld, readCommands, saveCommands } from "../room-commands";
import { showFolderNotice } from "../room-folder-choice";
import { said } from "../words";
import { type Choice, Choices } from "./choices-menu";
import { confirmDialog } from "./confirm-dialog";
import { changeFailed } from "./files-folders";
import { BoltIcon, GearIcon, GlobeIcon, OpenLockIcon, QuestionIcon } from "./icons";
import { keptValue, useKeptState } from "./kept-state";

/** Whether the person means it, asked before a room works by itself with nothing to hold it back, also where that isn't known yet. */
export const agreesTo = async (asked: CommandsLevel | "no", now: CommandsNow): Promise<boolean> =>
	asked !== "full" && (asked !== "auto" || now.folder.protection?.state === "on" || levelsOf(now).includes("full")) ||
	confirmDialog({ title: said(RUN_WITHOUT_ASKING_TITLE), body: said(RUN_WITHOUT_ASKING_BODY), confirmLabel: said(RUN_WITHOUT_ASKING), cancelLabel: said(CANCEL), danger: true });

const NAMES: Record<CommandsLevel, string> = { ...MODE_NAMES, full: FULL_ACCESS };
const LINES: Record<CommandsLevel, string> = { ...MODE_LINES, full: FULL_ACCESS_LINE };
const ICONS: Record<CommandsLevel, ReactNode> = { ask: <QuestionIcon size={16} />, semi: <GlobeIcon size={16} />, auto: <BoltIcon size={16} />, full: <OpenLockIcon size={16} /> };

/** Which of them a room can have: where the computer or its folder leaves no protection, there is nothing between the first and the last. */
const levelsOf = ({ folder: { protection } }: CommandsNow): CommandsLevel[] =>
	protection?.state === "on" || (protection && !protection.cause) ? ["ask", "semi", "auto", "full"] : !protection || protection.cause === "unknown" ? ["ask", "auto"] : ["ask", "full"];

/** How a room goes about its commands, the same choice in What it may do and under the message box; none where the computer leaves none, or without a folder to run them in. */
export function commandChoices(now: CommandsNow, pick: (asked: CommandsLevel) => void): Choice[] | undefined {
	if (programsHeld(now) || !now.folder.policy) return undefined;
	const may = commandsMay(now);
	return levelsOf(now).map((level) => ({ label: NAMES[level], icon: ICONS[level], note: LINES[level], on: may === level, danger: level === "full", pick: () => pick(level) }));
}

/** The word a room stands for: one of the levels, or none where it runs no commands. */
export const commandsWord = (now: CommandsNow): string => { const may = commandsMay(now); return may === "no" ? "No commands" : may === "mixed" ? "Asks before commands" : NAMES[may]; };

const levelIcon = (now: CommandsNow): ReactNode => { const may = commandsMay(now); return ICONS[may === "no" || may === "mixed" ? "ask" : may]; };

/**
 * Under the message box, how much the room asks. A press opens that choice, and the way to
 * everything else it may do. `version` and `answering`: read again after what may have changed it. Without `onAll` it is
 * only looked at, as in the room's frame.
 */
export function RoomMay({ roomId, version = "", answering = false, onChanged, onAll }: { roomId: string; version?: string; answering?: boolean; onChanged?: () => void; /** Opens What it may do. */ onAll?: () => void }) {
	const [read, setNow] = useKeptState<CommandsNow | null>(commandsKey(roomId), null);
	// The room's frame may stand before it is read ahead.
	const now = read ?? keptValue<CommandsNow>(commandsKey(roomId));
	const [open, setOpen] = useState(false);
	const button = useRef<HTMLButtonElement>(null);
	const readAgain = () => readCommands(roomId).then((commands) => { setNow(commands); return commands; });
	useEffect(() => { if (onAll) void readAgain().catch(() => {}); }, [roomId, version, answering, open]);
	// Its place is there before it is read, so that the model beside it doesn't move.
	if (!now) return <div className="works-in room-may" style={{ visibility: "hidden" }}><button type="button" disabled>{ICONS.auto}<span>{said(MODE_NAMES.auto)}</span></button></div>;
	const pick = async (asked: CommandsLevel) => {
		showFolderNotice(null);
		try {
			// By how the room is now: another window or a question in the chat may have changed it.
			const from = await readAgain();
			if (asked === commandsMay(from) || !(await agreesTo(asked, from))) return;
			await saveCommands(roomId, from, asked);
			if (commandsMay(await readAgain()) !== asked) throw new Error("not saved");
		} catch (error) {
			changeFailed(error);
		}
		onChanged?.();
	};
	const full = commandsMay(now) === "full", stands = said(commandsWord(now)), about = said("When it asks you"), label = `${about}: ${stands}`;
	return (
		<div className="works-in room-may" data-full={full ? "" : undefined}>
			<button ref={button} type="button" title={label} aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>{levelIcon(now)}<span>{stands}</span></button>
			{open && onAll && <Choices label={about} about={!now.folder.policy ? NO_FOLDER_LINE : programsHeld(now) ? COMMANDS_NEED_CHANGES_LINE : undefined} waits={answering ? ROOM_ANSWERING_CHANGE_LINE : null} onClose={(byKey) => { setOpen(false); if (byKey) button.current?.focus(); }} choices={[
				...(commandChoices(now, (asked) => void pick(asked)) ?? []), { label: "What it may do…", icon: <GearIcon size={16} />, always: true, pick: onAll },
			]} />}
		</div>
	);
}
