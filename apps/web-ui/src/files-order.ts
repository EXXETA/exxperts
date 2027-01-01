import type { FolderEntry } from "../../web-server/src/room-folder-shapes";
import { useSyncExternalStore } from "react";

export type FilesOrder = "newest" | "name";

const KEPT = "exxperts.files-order";
const read = (): FilesOrder => { try { return localStorage.getItem(KEPT) === "name" ? "name" : "newest"; } catch { return "newest"; } };
let order = read();
const shown = new Set<() => void>();

export function setFilesOrder(to: FilesOrder): void {
	order = to;
	try { localStorage.setItem(KEPT, to); } catch {}
	for (const again of shown) again();
}

export const useFilesOrder = (): FilesOrder => useSyncExternalStore((again) => { shown.add(again); return () => shown.delete(again); }, () => order);

const names = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const minute = ({ changedMs = 0 }: FolderEntry) => Math.floor(changedMs / 60_000);
export const inOrder = (entries: readonly FolderEntry[], by: FilesOrder): FolderEntry[] => [...entries].sort((a, b) =>
	(by === "newest" ? minute(b) - minute(a) : Number(b.kind === "folder") - Number(a.kind === "folder")) || names.compare(a.name, b.name));
