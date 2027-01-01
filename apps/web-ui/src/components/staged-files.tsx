import type { StagedAttachment } from "../composer-staging";
import { t } from "../words";
import { FileGlyph } from "./icons";
import { makeInert } from "./still-picture";

export function StagedFiles({ files, still = false, onOpen, onRemove }: { files: readonly StagedAttachment[]; still?: boolean; onOpen: (name: string) => void; onRemove: (file: StagedAttachment) => void }) {
	return (
		<div className="composer-staged" ref={still ? makeInert : undefined} role="status" aria-label="Files attached to your next message">
			{files.map((staged) => {
				// While the upload is in flight the name is not known yet and
				// parseNote carries the local file name (see stageAttachment).
				const name = staged.name || staged.parseNote;
				const note = staged.status === "uploading" ? t("adding…") : staged.parseNote.split(" · ")[0] || `${Math.max(1, Math.round(staged.bytes / 1024))} KB`;
				const stateClass = staged.status === "uploading" ? " uploading" : staged.status === "failed" ? " failed" : "";
				// ✕ only once the upload has settled: removing mid-flight would
				// leave the landed file on the shelf with nothing pointing at it.
				const remove = staged.status !== "uploading" && (
					<button
						type="button"
						className="composer-staged-remove"
						title="Remove this file before sending"
						aria-label={`Remove ${staged.name}`}
						onClick={() => onRemove(staged)}
					>✕</button>
				);
				// A picture is shown as a picture: the tile is the preview, the
				// name and parse state ride in its tooltip. Once the upload has
				// landed the picture opens in the viewer exactly like a bubble
				// thumbnail does (same shelf-row path); until then there is no
				// shelf file to open, so the frame is a plain span.
				if (staged.previewUrl) {
					const image = <img className="composer-staged-tile-img" src={staged.previewUrl} alt={name} />;
					const openable = staged.status === "ready" && staged.name !== "";
					return (
						<span key={staged.stageId} className={`composer-staged-tile${stateClass}`}>
							{openable
								? <button type="button" className="composer-staged-tile-frame" title={t("{name} — open", { name })} onClick={() => onOpen(staged.name)}>{image}</button>
								: <span className="composer-staged-tile-frame" title={`${name} — ${note}`}>{image}</span>}
							{staged.status === "uploading" && <span className="composer-staged-tile-busy" aria-hidden="true"><span className="spinner" /></span>}
							{staged.status === "failed" && <span className="composer-staged-tile-alert" aria-hidden="true">!</span>}
							{remove}
						</span>
					);
				}
				return (
					<span key={staged.stageId} className={`composer-staged-card${stateClass}`}>
						<FileGlyph name={name} />
						<span className="composer-staged-card-text">
							<span className="composer-staged-name">{name}</span>
							{staged.locked ? <button type="button" className="composer-staged-note is-locked" onClick={() => onOpen(staged.name)}>Has a password. Type it</button> : <span className="composer-staged-note">{note}</span>}
						</span>
						{remove}
					</span>
				);
			})}
		</div>
	);
}
