// Adapted from T3 Code's OpenXmlOfficeViewer (MIT). See LICENSE.t3code.
import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { whenLate } from "../../../seen-time";
import { type FileHeaders, FileViewLine, useShownFile } from "../file-view";
import { CANT_SHOW, NO_SLIDES, ONLY_PART, TOO_BIG, TOOK_TOO_LONG } from "../file-view-words";
import { OFFICE_PREVIEW_MAX_BYTES, type OfficeKind, type OfficeWorkerResult } from "./officePreviewProtocol";
import { FileSurfaceLoading, FileSurfaceNotice } from "./t3-shims";
import "./office.css";
import { EngineFrame } from "./engine-frame";
import { OfficeLinkContext } from "./links";
import { isPreviewError, isTooBig } from "./previewFailure";

const WordDocument = lazy(() => import("./WordDocument"));
const Spreadsheet = lazy(() => import("./Spreadsheet"));
const Presentation = lazy(() => import("./Presentation"));

type Prepared = Extract<OfficeWorkerResult, { bytes: ArrayBuffer }>;

const readBytes = (response: Response) => response.arrayBuffer();
const onDetails = () => {};

/**
 * A Word, Excel or PowerPoint file as it really looks, drawn by the
 * BetterOffice engines in workers: Word as its pages, a deck as its slides, a
 * workbook as its sheets. The bytes come from the room's view route, which
 * hands them over only after the server's checks; a worker then bounds the
 * zip again under T3 Code's limits before an engine opens it.
 */
export default function OfficeView({ url, fileKey, kind, onLink, headers }: { url: string; fileKey: string; kind: OfficeKind; onLink: (address: string) => void; headers?: FileHeaders }) {
	const shown = useShownFile(url, fileKey, readBytes, headers);
	const [prepared, setPrepared] = useState<Prepared>();
	const [failed, setFailed] = useState<string | null>(null);
	// Stable: the viewers start their engine once per callback, as T3 Code's stable callback does.
	const onError = useCallback((cause: unknown) => {
		// Only our own code: an engine's error can repeat the file's words.
		console.warn("office preview failed", isPreviewError(cause) ? cause.code : "engine-failed");
		setFailed(isTooBig(cause) ? TOO_BIG : isPreviewError(cause) && cause.code === "office-timeout" ? TOOK_TOO_LONG : isPreviewError(cause) && cause.code === "presentation-no-slides" ? NO_SLIDES : CANT_SHOW);
	}, []);

	useEffect(() => {
		if (shown.state !== "shown") return;
		if (shown.data.byteLength > OFFICE_PREVIEW_MAX_BYTES) {
			setFailed(TOO_BIG);
			return;
		}
		performance.mark(`office-bytes:${fileKey}`);
		const worker = new EngineFrame("prepare");
		let done = false;
		const answered = whenLate(30_000, () => {
			done = true;
			worker.terminate();
			setFailed(TOOK_TOO_LONG);
		});
		worker.addEventListener("error", () => {
			done = true;
			answered();
			setFailed(CANT_SHOW);
		});
		worker.addEventListener("message", (message) => {
			// SAFETY: the preparing engine posts only OfficeWorkerResult (officePreview.worker.ts).
			const event = message as MessageEvent<OfficeWorkerResult>;
			if (done) return;
			done = true;
			answered();
			worker.terminate();
			if (event.data.type === "error") {
				console.warn("office preview refused", event.data.code);
				setFailed(isTooBig(event.data.code) ? TOO_BIG : CANT_SHOW);
			} else {
				// A version that prepares well takes the place of any line an earlier one left.
				setFailed(null);
				setPrepared(event.data);
			}
		});
		// A copy goes to the worker: the answer's buffer stays with the hook that read it.
		const bytes = shown.data.slice(0);
		worker.postMessage({ kind, bytes }, [bytes]);
		return () => {
			done = true;
			answered();
			worker.terminate();
		};
	}, [shown, kind, fileKey]);

	if (shown.state === "failed") return <FileViewLine line={shown.line} />;
	if (failed) return <FileViewLine line={failed} />;
	if (!prepared) return <FileSurfaceLoading />;
	return (
		<div className="office-view" data-office-kind={kind}>
			{prepared.truncated && <FileSurfaceNotice>{ONLY_PART}</FileSurfaceNotice>}
			<OfficeLinkContext.Provider value={onLink}>
			<Suspense fallback={<FileSurfaceLoading />}>
				{kind === "xlsx" && prepared.view ? (
					<Spreadsheet bytes={prepared.bytes} view={prepared.view} onDetails={onDetails} onError={onError} />
				) : kind === "docx" ? (
					<WordDocument bytes={prepared.bytes} onDetails={onDetails} onError={onError} />
				) : (
					<Presentation bytes={prepared.bytes} onDetails={onDetails} onError={onError} />
				)}
			</Suspense>
			</OfficeLinkContext.Provider>
		</div>
	);
}
