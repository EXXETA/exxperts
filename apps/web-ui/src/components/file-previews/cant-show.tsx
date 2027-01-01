import type { ReactNode } from "react";
import { fileDownloadUrl } from "../asset-viewer-footer";
import { FileMark } from "../file-peek";
import { humanSize } from "../file-line";
import { type FileHeaders, useShownFile } from "./file-view";
import { CANT_SHOW_KIND } from "./file-view-words";

/**
 * In place of a file the panel can't draw: its mark, its name and what to do with it, never an empty page. A zip says what
 * is in it, read from its own list of names; nothing in it is unpacked.
 */

interface Packed { name: string; bytes: number }

const MOST_NAMED = 200;
/** Past this a zip isn't read for its list. */
const MOST_ZIP_BYTES = 25 * 1024 * 1024;

/** The files a zip's own list names, or null where it can't be read. The list stands at the end of the file, and its end mark says where. */
export function zipNames(bytes: ArrayBuffer): Packed[] | null {
	const view = new DataView(bytes);
	let end = bytes.byteLength - 22;
	// A comment of up to 64 KB may follow the end mark.
	const first = Math.max(0, end - 65_535);
	while (end >= first && view.getUint32(end, true) !== 0x06054b50) end -= 1;
	if (end < first || end < 0) return null;
	const count = view.getUint16(end + 10, true);
	let at = view.getUint32(end + 16, true);
	const names: Packed[] = [];
	for (let n = 0; n < count; n += 1) {
		if (at + 46 > bytes.byteLength || view.getUint32(at, true) !== 0x02014b50) return names.length ? names : null;
		const [nameLength, extra, comment] = [view.getUint16(at + 28, true), view.getUint16(at + 30, true), view.getUint16(at + 32, true)];
		const name = new TextDecoder().decode(new Uint8Array(bytes, at + 46, Math.min(nameLength, bytes.byteLength - at - 46)));
		// Folders and what a Mac adds beside each file are no files of the person's.
		if (!name.endsWith("/") && !name.startsWith("__MACOSX/")) names.push({ name, bytes: view.getUint32(at + 24, true) });
		at += 46 + nameLength + extra + comment;
	}
	return names;
}

const readZip = async (response: Response): Promise<Packed[] | null> => (Number(response.headers.get("content-length") ?? 0) > MOST_ZIP_BYTES ? null : zipNames(await response.arrayBuffer()));

function Said({ name, children }: { name: string; children: ReactNode }) {
	return (
		<div className="artifact-viewer-body cant-show">
			<FileMark name={name} />
			<p className="cant-show-name">{name}</p>
			{children}
		</div>
	);
}

function Zip({ name, url, headers, fileKey }: { name: string; url: string; headers?: FileHeaders; fileKey: string }) {
	const shown = useShownFile(url, fileKey, readZip, headers);
	const names = shown.state === "shown" ? shown.data : null;
	if (shown.state === "loading") return <Said name={name}><p className="cant-show-line" aria-busy="true">Looking inside…</p></Said>;
	if (!names) return <Said name={name}><p className="cant-show-line" role="alert">{CANT_SHOW_KIND}</p></Said>;
	return (
		<Said name={name}>
			<p className="cant-show-line">{names.length === 0 ? "This zip is empty." : names.length === 1 ? "1 file inside" : `${names.length.toLocaleString()} files inside`}</p>
			{names.length > 0 && (
				<ul className="cant-show-list">
					{names.slice(0, MOST_NAMED).map((each, at) => <li key={at}><span title={each.name}>{each.name}</span><span>{humanSize(each.bytes)}</span></li>)}
					{names.length > MOST_NAMED && <li><span>{`And ${(names.length - MOST_NAMED).toLocaleString()} more`}</span></li>}
				</ul>
			)}
		</Said>
	);
}

export function CantShow({ name, url, headers, fileKey }: { name: string; url: string; headers?: FileHeaders; fileKey: string }) {
	if (/\.zip$/i.test(name)) return <Zip key={fileKey} name={name} url={url} headers={headers} fileKey={fileKey} />;
	return (
		<Said name={name}>
			<p className="cant-show-line" role="alert">{CANT_SHOW_KIND}</p>
			{/* A file of the room's folder is on the computer already, and its route takes a header no link can send.
			    `download`: a file that went meanwhile is a failed download, never an error in place of the app. */}
			{!headers && <a className="rs-btn" href={fileDownloadUrl(url)} download="" draggable={false}>Download it</a>}
		</Said>
	);
}
