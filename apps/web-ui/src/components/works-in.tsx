import { type MutableRefObject, useEffect, useRef, useState } from "react";
import { CHOOSE_A_FOLDER, ONLY_READ, READ_AND_CHANGE, ROOM_FOLDER, STOP_USING_FOLDER, SWITCH_FOLDER, WORK_HERE } from "../../../web-server/src/room-box/card-text";
import type { FoldersShown } from "../../../web-server/src/room-folder-shapes";
import { fetchJson } from "../api";
import { folderNamed } from "../folder-named";
import { clearPersistentRoomWorkspaceDefault } from "../persistent-room-workspace-api";
import { showFolderNotice } from "../room-folder-choice";
import { listOf, said, t } from "../words";
import type { WorkspaceHint } from "../workspace-nudge";
import { type Choice, Choices } from "./choices-menu";
import { changeFailed, letInFolder, showFolder, stopUsingFolder } from "./files-folders";
import { type FilesAsShown, type FolderWays, folderUrl, keepShown, LOCAL_ACTION, readFolderPlaces, shownFor, worksThere } from "./folder-files";
import { FolderIcon, LockIcon, OpenFolderIcon, PencilIcon, StopUsingIcon } from "./icons";
import { keptValue, useKeptState } from "./kept-state";

type Folder = FoldersShown["alsoAllowed"][number];
const AFTER_THIS_ANSWER = "After this answer";
type Places = FoldersShown & { worked?: Extract<WorkspaceHint, { kind: "works" }> | null };
export const worksInKept = (roomId: string): string => `works-in:${roomId}`;
export const readWorksIn = (roomId: string): Promise<FoldersShown> => fetchJson<FoldersShown>(folderUrl(roomId), { headers: LOCAL_ACTION });

/**
 * Where the room works, under the message box, so that it is in sight wherever the person is in the room, and how many
 * more folders it can use. A press opens them all: the tick is where it works, beside each stands what it may do there,
 * and a press on another moves the tick. `folder` is undefined until it is read the first time: the line keeps its
 * place. Without `ways` it is only looked at, as in the room's frame.
 */
export function WorksIn({ roomId, folder, ways }: { roomId: string; folder: WorkspaceHint | null | undefined; ways?: FolderWays & { /** What Files opens with. */ shown: MutableRefObject<FilesAsShown | null>; version: string; onWorkIn: (path: string) => void } }) {
	const [open, setOpen] = useState(false), [opened, setOpened] = useState(0);
	const chosen = folder?.kind === "works" ? folder : null;
	const chosenNow = useRef(chosen);
	chosenNow.current = chosen;
	const [read, setPlaces] = useKeptState<Places | null>(worksInKept(roomId), null), places = read ?? keptValue<Places>(worksInKept(roomId));
	const button = useRef<HTMLButtonElement>(null);
	const version = ways?.version;
	useEffect(() => {
		if (!ways) return;
		let gone = false;
		readWorksIn(roomId).then(async (read) => {
			if (gone) return;
			setPlaces({ ...read, worked: chosenNow.current });
			// Changed while Files is out of sight: it opens on the new one all the same.
			const before = shownFor(ways.shown, roomId)?.places;
			if (!before || worksThere(before) === worksThere(read)) return;
			const now = await readFolderPlaces(roomId);
			if (!gone) keepShown(ways.shown, now);
		}).catch(() => undefined);
		return () => { gone = true; };
	}, [roomId, version, opened]);
	if (!folder) return <div className="works-in" />;
	const own = folder.kind === "own-folder", gone = folder.kind === "folder-gone" ? folder : null;
	const room = places?.room.state === "open" ? places.room : null;
	const known: Folder[] = places?.alsoAllowed ?? [], worked = places?.worked;
	const others = (worked && !known.some((each) => each.path === worked.path) ? [...known, { name: worked.folderName, path: worked.path, access: "write" as const }] : known).filter((each) => !each.own && each.path !== chosen?.path);
	const all = chosen ? [...others, { name: chosen.folderName, path: chosen.path }] : others;
	const words = chosen ? folderNamed(chosen.folderName, chosen.path, all) : own ? said(ROOM_FOLDER) : gone ? t("{folder} wasn’t found", { folder: gone.folderName }) : said(CHOOSE_A_FOLDER);
	const inReach = others.filter((each) => !each.gone).map((each) => folderNamed(each.name, each.path, all));
	const mayThere = ({ access }: Pick<Folder, "access">) => (places?.everywhere || (access === "write" && !room?.readsOnly) ? READ_AND_CHANGE : ONLY_READ);
	const besides = places?.system === "windows" ? "Show in Explorer" : "Show in Finder";
	const otherRight = (path: string, may: string): Choice[] => {
		if (places?.everywhere || room?.readsOnly) return [];
		const access = may === ONLY_READ ? "write" : "read";
		return [{ label: access === "write" ? READ_AND_CHANGE : ONLY_READ, icon: access === "write" ? <PencilIcon size={16} /> : <LockIcon size={16} />, pick: () => letInFolder(roomId, path, access, ways!.onChanged) }];
	};
	const choices = (): Choice[] => {
		const kept = places?.alsoAllowed.find((each) => each.own), alone = others.length === 0 && (own || !(chosen || gone));
		const keptRight = kept && !kept.gone && !kept.ends ? otherRight(kept.path, mayThere(kept)) : [];
		const ticked = room?.waits ? AFTER_THIS_ANSWER : mayThere({ access: "write" });
		// The one with the tick goes in where it stood before it had it.
		const rows: (Partial<Folder> & { name: string; on?: true })[] = [...(places?.alsoAllowed ?? [])];
		if (chosen) rows.splice(places?.above ?? 0, 0, { name: chosen.folderName, path: chosen.path, on: true });
		if (gone) rows.splice(places?.above ?? 0, 0, { name: gone.folderName, gone: true, on: true });
		return [
			...rows.filter((each) => !each.own && (each.on || each.path !== chosen?.path)).map(({ name, path, access, on, gone, given, ends }): Choice => {
				const row = { label: folderNamed(name, path, rows), title: path, icon: <FolderIcon />, on: on === true, pick: () => ways!.onWorkIn(path!) };
				if (gone) return { ...row, gone, end: "Not found", ...(on ? {} : { more: [{ label: STOP_USING_FOLDER, icon: <StopUsingIcon />, pick: () => stopUsingFolder(roomId, path!, ways!.onChanged) }] }) };
				if (on) return { ...row, end: ticked };
				if (ends) return { ...row, end: AFTER_THIS_ANSWER, does: WORK_HERE };
				const may = mayThere({ access: access! });
				return {
					...row, end: may, does: given && may === ONLY_READ && !room?.readsOnly ? "Work and change here" : WORK_HERE,
					more: [
						...otherRight(path!, may),
						...(places?.system ? [{ label: besides, icon: <FolderIcon />, pick: () => showFolder(roomId, path!, besides) }] : []),
						{ label: STOP_USING_FOLDER, icon: <StopUsingIcon />, apart: true, pick: () => stopUsingFolder(roomId, path!, ways!.onChanged) },
					],
				};
			}),
			...(chosen || own || gone ? [{ label: ROOM_FOLDER, icon: <FolderIcon />, on: own, pick: () => void clearPersistentRoomWorkspaceDefault(roomId).catch(changeFailed).finally(ways!.onChanged), ...(alone ? {} : own ? { end: ticked } : { end: mayThere(kept ?? { access: "read" }), does: WORK_HERE, ...(keptRight.length > 0 ? { more: keptRight } : {}) }) }] : []),
			{ label: chosen || gone || others.length > 0 ? SWITCH_FOLDER : CHOOSE_A_FOLDER, icon: <OpenFolderIcon />, pick: ways!.onChooseFolder },
		];
	};
	const also = inReach.length > 0 ? t("Can also use {folders}", { folders: listOf(inReach) }) : undefined;
	return (
		<div className="works-in">
			<button ref={button} type="button" title={also ?? chosen?.path} aria-label={chosen || own ? [t("Works in {folder}", { folder: words }), also].filter(Boolean).join(". ") : undefined} aria-haspopup="menu" aria-expanded={open} disabled={ways?.choosing} onClick={() => { if (!open) { showFolderNotice(null); setOpened(opened + 1); } setOpen(!open); }}>
				<FolderIcon /><span>{words}</span>{also && <small>{`+${inReach.length}`}</small>}
			</button>
			{ways?.chooseFailed && <span role="alert">{ways.chooseFailed}</span>}
			{open && ways && <Choices label={t("Where this room works")} choices={choices()} onClose={(byKey) => { setOpen(false); if (byKey) button.current?.focus(); }} />}
		</div>
	);
}
