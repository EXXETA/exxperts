import { type CSSProperties, useContext, useState } from "react";
import { type PictureShape, type PictureShown, SHAPES } from "../../../web-server/src/pictures/picture-words";
import { OpenRoomFile } from "../everyday-apps/mail-files";
import { onlyLooksHere } from "../remote-client-context";
import { askOpen, itemKind, type WorkPiece } from "../work-look";
import { ImageActions } from "./ImageActions";
import type { MessageAttachmentAccess } from "./Message";

/* THE PICTURES A ROOM MADE, or that a connector sent it, in the chat under the step that made them: they are what was asked
   for, so they stay in sight when the steps fold. A press opens one beside the chat. The file is one of the room's Files. */

type StepPiece = Extract<WorkPiece, { kind: "step" }>;

/** Every picture takes about the same room, whatever its shape. */
const SIDE = 400;
const placeOf = (width: number, height: number): CSSProperties => ({ aspectRatio: `${width} / ${height}`, width: Math.round(Math.min(width, SIDE * Math.sqrt(width / height))) });

interface Made { path: string; roomFile: string; picture: PictureShown }
const madeBy = ({ item }: StepPiece): Made[] => (item.status === "done" && Array.isArray(item.details?.madeFiles) ? (item.details.madeFiles as Made[]).filter((file) => file.picture && file.roomFile) : []);

const promptOf = ({ item }: StepPiece): string => String(item.args?.prompt ?? "").trim();

function MadePicture({ file, words, access }: { file: Made; words: string; access: MessageAttachmentAccess }) {
	const [failed, setFailed] = useState(false);
	const name = file.roomFile;
	// The listing may not have it yet when the step ends, so only a picture that doesn't load is called gone.
	if (failed) return <p className="made-picture-gone">{access.existingNames && !access.existingNames.has(name) ? `${name} is no longer in Files.` : `${name} couldn't be shown.`}</p>;
	const src = access.fileUrl!(name);
	return (
		<ImageActions src={src} name={name}>
			<button type="button" className="made-picture" title={`Open ${name}`} style={placeOf(file.picture.width, file.picture.height)} onClick={() => access.onOpen(name)}>
				<img src={src} alt={words || name} width={file.picture.width} height={file.picture.height} onError={() => setFailed(true)} />
			</button>
		</ImageActions>
	);
}

/** Holds the picture's place while it is made; for a change, the one it is made from, faded. */
function PictureComing({ step, access }: { step: StepPiece; access: MessageAttachmentAccess }) {
	const { shape, from } = (step.item.args ?? {}) as { shape?: unknown; from?: unknown };
	const source = Array.isArray(from) && typeof from[0] === "string" && access.existingNames?.has(from[0]) ? from[0] : null;
	const named = typeof shape === "string" && Object.hasOwn(SHAPES, shape) ? SHAPES[shape as PictureShape] : null;
	const [width, height] = named ?? SHAPES.square;
	return (
		<div className="made-picture is-coming" style={source && !named ? { maxWidth: SIDE } : placeOf(width * 1000, height * 1000)} aria-hidden="true">
			{source && <img src={access.fileUrl!(source)} alt="" />}
		</div>
	);
}

/** `waits`: the answer still runs here, so a picture on its way has its place. */
export function MadePictures({ steps, waits = false }: { steps: ReadonlyArray<WorkPiece>; waits?: boolean }) {
	const access = useContext(OpenRoomFile);
	const own = steps.filter((step): step is StepPiece => step.kind === "step" && (itemKind(step.item) === "picture" || (itemKind(step.item) === "connector" && madeBy(step).length > 0)));
	if (own.length === 0 || !access?.fileUrl) return null;
	const shown = own.flatMap((step) => madeBy(step).map((file) => ({ file, words: itemKind(step.item) === "picture" ? promptOf(step) : "" })));
	// While the question stands, nothing is being made.
	const coming = waits ? own.filter((step) => step.item.status === "running" && promptOf(step) && !(step.ask && askOpen(step.ask))) : [];
	if (shown.length + coming.length === 0) return null;
	if (onlyLooksHere()) return shown.length === 0 ? null : <div className="bubble-row"><p className="made-picture-gone">{shown.map(({ file }) => file.roomFile).join(", ")}</p></div>;
	return (
		<div className="bubble-row">
			<div className="made-pictures">
				{shown.map(({ file, words }) => <MadePicture key={file.roomFile} file={file} words={words} access={access} />)}
				{coming.map((step) => <PictureComing key={step.item.id} step={step} access={access} />)}
			</div>
		</div>
	);
}

/** What the opened step says: the words the picture was made from, and with what. */
export function PictureStepBody({ step }: { step: StepPiece["item"] }) {
	const { by, model } = (step.details ?? {}) as { by?: unknown; model?: unknown };
	return (
		<div className="wk-out made-picture-words">
			<p>{String(step.args?.prompt ?? "").trim()}</p>
			{typeof by === "string" && <p className="made-picture-with">Made with {typeof model === "string" && model ? `${model} from ${by}` : by}</p>}
		</div>
	);
}
