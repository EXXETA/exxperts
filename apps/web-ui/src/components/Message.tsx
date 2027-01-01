import { createContext, Fragment, memo, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { type WaysOn, withoutWaysOn } from "../ways-on";
import { WaysOnButtons } from "./ways-on-buttons";
import type { ChatItem } from "../types";
import type { MessageSender } from "../../../web-server/src/thread-items-by-id";
import { copyAnswer } from "../answer-copy";
import { CopyButton } from "./CopyButton";
import { MessageMarks, openMarks } from "./message-marks";
import { DeleteFromHere, DeleteHolder } from "./delete-messages";
import { RepliesTo } from "./reply-quote";
import { CloseIcon, FileGlyph, PencilIcon } from "./icons";
import { FileMark } from "./file-peek";
import type { FileStep } from "../../../web-server/src/room-folder-shapes";
import { ChangesLine } from "./changes-line";
import { AnswerFiles } from "./answer-file";
import { type AnswerFile, MadeFiles, type NotSaved, NotSavedFiles } from "./made-files";
import { ImageActions } from "./ImageActions";
import { RoundTableView } from "./round-table";
import type { RoundTable } from "../../../web-server/src/round-table";
import { MarkdownRenderer, unwrapOuterMarkdownFence } from "./Markdown";
import { artifactBasename, isSvgArtifact, taskArtifactUrl } from "../task-artifacts";
import { answerStopNote, failureButtons, failureLineForMember, failureLineParts, failureLineWords, isStopLine, heldLineWords, noteAtEnd, STOPPED_LINE, turnEndedLine, withoutSendAgain } from "../turn-failure-line";
import { readableToolName } from "../step-lines";
import { knownOnThisComputer, onlyLooksHere, sharedServerRole, useRemoteClientContext } from "../remote-client-context";
import { LINE_CAPTION, type LineMessage, type QueuedBubble } from "../outgoing-messages";
import { SHARED_ROOM_EDIT_WORDS } from "../../../web-server/src/shared-room-label";
import { ANOTHER_ROOM, askingWords } from "../mention-popover";
import { REMOVE_FROM_CONVERSATION, STOPPED_LATE_LINE } from "../consult-stream";
import { isMacPlatform } from "../platform";
import { ROOM_MODEL_READ_ONLY_LINE, ROOM_OVERFLOW_READ_ONLY_LINE, useRoomReadOnly } from "../room-read-only";
import { fitBox, type FittedBox, keepDraftOutOfPage } from "../draft-textarea";
import { personLocale } from "../person-locale";
import { hasThumbnail, pictureUrl } from "../sent-pictures";
import type { FilePlace } from "../../../web-server/src/file-place";
import { plural, said, t } from "../words";

/**
 * A connector tool in the person's words: the tool's own name, else the
 * call's name without its connector's prefix ("asana_delete_project" from
 * asana reads "Delete project"). Null where the call names no connector,
 * as a name the room doesn't know may carry anything.
 */
export function connectorToolWords(args: any, details: any): string | null {
	if (typeof details?.tool === "string" && details.tool) return readableToolName(details.tool);
	const called = typeof args?.tool === "string" ? args.tool : "";
	if (!called) return null;
	// One of the room's own tools, called through the connector tool by mistake.
	if (details?.error === "native_tool") return readableToolName(called);
	const known = typeof details?.server === "string" && details.server ? details.server : typeof args?.server === "string" ? args.server : "";
	if (!known) return null;
	const prefix = `${known.replace(/-/g, "_")}_`;
	const rest = called.replace(/-/g, "_").startsWith(prefix) ? called.slice(prefix.length) : called;
	return rest ? readableToolName(rest) : null;
}

const MARKDOWN_FILE = /\.(?:md|markdown|mdx)$/i;
const FRONT_MATTER = /^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/;

/** Only a Markdown document renders as one: a .md file read, or a page read as Markdown. Everything else is shown as written. */
export function isMarkdownResult(item: ToolChatItem): boolean {
	if (item.status !== "done") return false;
	if (item.name === "read" || item.name === "read_file") return MARKDOWN_FILE.test(String(item.args?.path ?? item.args?.name ?? ""));
	return item.name === "fetch_url" && item.details?.format === "markdown";
}

export function ResultBody({ text, markdown }: { text: string; markdown: boolean }) {
	const unwrapped = markdown ? unwrapOuterMarkdownFence(text).replace(FRONT_MATTER, "") : text;
	const trimmed = unwrapped.length > 20000 ? unwrapped.slice(0, 20000) + "\n\n…(truncated)" : unwrapped;
	if (markdown) {
		return (
			<div className="md md-result">
				<MarkdownRenderer>{trimmed}</MarkdownRenderer>
			</div>
		);
	}
	return <pre className="raw-result">{trimmed}</pre>;
}

/** The answer the person stopped last, by the item its line stands under, and its Try again; null while nothing can be tried again. */
export const StoppedAnswer = createContext<{ readonly id: string; readonly disabled: boolean; readonly onTryAgain: () => void } | null>(null);

/** The newest answer, where its last words ask whether the room should do something, and what a press says in the chat. */
export const YesToAnswer = createContext<{ readonly id: string; readonly yes: string; readonly no: string; readonly disabled: boolean; readonly onSay: (words: string) => void } | null>(null);

function YesButton({ id }: { id: string }) {
	const asked = useContext(YesToAnswer);
	return asked?.id === id ? <div className="answer-yes"><button type="button" className="rs-btn rs-btn-sm" disabled={asked.disabled} onClick={() => asked.onSay(asked.yes)}>{asked.yes}</button><button type="button" className="rs-btn rs-btn-sm" disabled={asked.disabled} onClick={() => asked.onSay(asked.no)}>{asked.no}</button></div> : null;
}

function StopLine({ id, words }: { id: string; words: string }) {
	const stopped = useContext(StoppedAnswer);
	return (
		<div className="answer-stop-line">
			{words}
			{stopped?.id === id && <button type="button" className="rs-btn rs-btn-sm" disabled={stopped.disabled} onClick={stopped.onTryAgain}>Try again</button>}
		</div>
	);
}

/** The newest answer, once it is finished: over one the app knows did nothing, a press sends the message above it again. */
export const NotDoneAnswer = createContext<{ readonly id: string; readonly disabled: boolean; readonly onTryAgain: () => void } | null>(null);

export function NotDoneAgain({ id }: { id: string }) {
	const answer = useContext(NotDoneAnswer);
	return answer?.id === id ? <button type="button" className="rs-btn rs-btn-sm" disabled={answer.disabled} onClick={answer.onTryAgain}>Try again</button> : null;
}

/** What a queued bubble's buttons do, by the message's id. */
export interface QueuedBubbleActions {
	/** Stops the answer at the words on screen and sends the queued messages; a held message goes on its own (a not-sent one's Try again). */
	onSendNow: (id: string) => void;
	/** The message's words into the box: a queued one leaves the queue, a held one stays held until the box's Send replaces it. */
	onEdit: (id: string) => void;
	onRemove: (id: string) => void;
}

/** The queued messages drawn once: only a new one fades in. */
const stoodQueued = new Set<string>();

/**
 * The messages the room has not taken, under the answer, oldest first, each
 * filled like a sent message. With a mouse, Copy, Edit and Remove show to its
 * left on hover; on a touch screen they sit in the row under it, beside Send
 * now. Copy is on every one; Edit and Remove on the ones nothing is sending
 * right now (QueuedBubble.takeBack). Under each, a quiet caption (QueuedBubble.caption), then Send
 * now where it can send now (QueuedBubble.sendsNow), with the chord's keys on the one Cmd/Ctrl+Enter sends; with words or
 * a room's label in the message box the chord is the box's instead
 * (`boxHolds`), so the keys go. While the room can't take a message (`heldWaits`), a held message's Send and Try again
 * are grey, as the box's Send is. Until the room has caught this connection up, or once it has gone (`heldStays`), its
 * Remove is grey too: only the room lets a held message go. When the room takes one it becomes the conversation's own
 * bubble in the same place.
 */
export const QueuedBubbles = memo(function QueuedBubbles({ messages, actions, failureActions, boxHolds, heldWaits = false, heldStays = false }: { messages: ReadonlyArray<QueuedBubble>; actions: QueuedBubbleActions; failureActions?: FailureLineActions; boxHolds: boolean; heldWaits?: boolean; heldStays?: boolean }) {
	const mac = isMacPlatform();
	// Once something comes above them, they stand under another turn and are drawn anew.
	const [stood] = useState(() => new Set(stoodQueued));
	useEffect(() => { for (const { id } of messages) stoodQueued.add(id); }, [messages]);
	return (
		<div className="queued-messages">
			{messages.map((message) => {
				const chord = message.chord && !boxHolds;
				return (
					<Fragment key={message.id}>
					<div className="bubble-row user queued" data-queued-id={message.id} data-stood={stood.has(message.id) || undefined} data-held={message.held || undefined} data-not-sent={message.notSent || undefined}>
						<div className="queued-col">
							<div className="queued-tools">
								<CopyButton text={message.text} className="queued-tool" />
								{message.takeBack && (
									<button type="button" className="rs-btn rs-btn-icon rs-btn-sm" title="Edit" aria-label="Edit" onClick={() => actions.onEdit(message.id)}>
										<PencilIcon size={15} />
									</button>
								)}
								{message.takeBack && (
									<button type="button" className="rs-btn rs-btn-icon rs-btn-sm" title="Remove" aria-label="Remove" disabled={heldStays && (message.held || message.notSent)} onClick={() => actions.onRemove(message.id)}>
										<CloseIcon size={15} />
									</button>
								)}
							</div>
							<div className="bubble user queued">
								<RepliesTo id={message.id} />
								{message.asking && <span className="bubble-asking">{askingWords(message.asking)}</span>}
								{message.text && <UserMessageText text={message.text} />}
							</div>
							{message.files.length > 0 && (
								<div className="task-artifact-strip user-attachment-strip">
									{message.files.map((name) => (
										<span key={name} className="task-file-chip user-attachment-chip" title={name}>
											<FileGlyph name={name} />
											<span className="task-file-name">{name}</span>
										</span>
									))}
								</div>
							)}
							<div className="bubble-queued-caption">
								<span className="bubble-queued-word">{message.caption}</span>
								{message.sendsNow && (
									<button type="button" className="bubble-queued-action" disabled={heldWaits && (message.held || message.notSent)} aria-keyshortcuts={chord ? (mac ? "Meta+Enter" : "Control+Enter") : undefined} onClick={() => actions.onSendNow(message.id)}>
										{message.sendWords}
										{chord && (
											<span className="queued-keys" aria-hidden="true">
												<kbd>{mac ? "\u2318\u21b5" : "Ctrl+Enter"}</kbd>
											</span>
										)}
									</button>
								)}
							</div>
						</div>
					</div>
					{message.failed && <FailureLine item={message.failed} newest actions={failureActions} />}
					</Fragment>
				);
			})}
		</div>
	);
});

/** What a waiting message's buttons do, by its id: only its sender's page offers them. */
export interface WaitingLineActions {
	/** New words for it, in its place in the line; false when they could not go (no connection), so the editor stays open. */
	onEdit: (id: string, text: string) => boolean;
	onRemove: (id: string) => void;
	/** The words in its open editor as they change (`was`: its words when the editor opened), and null once it closes. */
	onDraft: (draft: LineDraft | null) => void;
	/** The editor open now, kept by the page: a line drawn again (the connection back, say) opens it again with its words. */
	draft: () => LineDraft | null;
}

/** One of the reader's own waiting messages open in its editor. */
export type LineDraft = { id: string; text: string; was: string };

/**
 * The room's waiting line on a shared server, under the answer and above the
 * reader's own queued messages, oldest first: every person's message drawn as
 * the conversation draws a sent one (another person's on the left under their
 * name, the reader's own on the right), each with a quiet "Waiting" under it.
 * The reader's own, until its answer begins, has Edit, which opens it in place,
 * and Remove; Copy is on every one. When its turn starts it becomes the
 * conversation's own message.
 */
export const WaitingLine = memo(function WaitingLine({ messages, actions }: { messages: ReadonlyArray<LineMessage>; actions: WaitingLineActions }) {
	const [editing, setEditing] = useState<string | null>(() => actions.draft()?.id ?? null);
	return (
		<div className="queued-messages">
			{messages.map((message) => {
				const other = message.sender.is !== "you" ? message.sender : undefined;
				const changes = !other && !message.started;
				if (changes && editing === message.id) {
					const kept = actions.draft();
					return <BubbleEditor key={message.id} text={kept?.id === message.id ? kept.text : message.text} onDraft={(text) => actions.onDraft({ id: message.id, text, was: message.text })} onCancel={() => { actions.onDraft(null); setEditing(null); }} onSend={(text) => { if (!actions.onEdit(message.id, text)) return; actions.onDraft(null); setEditing(null); }} />;
				}
				const files = message.files.length > 0 && (
					<div className="task-artifact-strip user-attachment-strip">
						{message.files.map((file) => (
							<span key={file.name} className="task-file-chip user-attachment-chip" title={file.name}>
								<FileGlyph name={file.name} />
								<span className="task-file-name">{file.name}</span>
							</span>
						))}
					</div>
				);
				if (other) {
					const name = senderWords(other);
					return (
						<div key={message.id} className="bubble-row user others" data-line-id={message.id}>
							<div className="bubble-col user others">
								{name !== null && <div className="bubble-sender">{name}</div>}
								<div className="bubble user">
									<RepliesTo id={message.id} />
									{message.text && <UserMessageText text={message.text} />}
									{files}
								</div>
								<div className="bubble-queued-caption"><span className="bubble-queued-word">{LINE_CAPTION}</span></div>
							</div>
						</div>
					);
				}
				return (
					<div key={message.id} className="bubble-row user queued" data-line-id={message.id}>
						<div className="queued-col">
							<div className="queued-tools">
								{message.text && <CopyButton text={message.text} className="queued-tool" />}
								{changes && (
									<button type="button" className="rs-btn rs-btn-icon rs-btn-sm" title="Edit" aria-label="Edit" onClick={() => { actions.onDraft({ id: message.id, text: message.text, was: message.text }); setEditing(message.id); }}>
										<PencilIcon size={15} />
									</button>
								)}
								{changes && (
									<button type="button" className="rs-btn rs-btn-icon rs-btn-sm" title="Remove" aria-label="Remove" onClick={() => actions.onRemove(message.id)}>
										<CloseIcon size={15} />
									</button>
								)}
							</div>
							<div className="bubble user queued">
								<RepliesTo id={message.id} />
								{message.text && <UserMessageText text={message.text} />}
								{files}
							</div>
							<div className="bubble-queued-caption"><span className="bubble-queued-word">{LINE_CAPTION}</span></div>
						</div>
					</div>
				);
			})}
		</div>
	);
});

/** A person's own words, drawn as typed: no Markdown, and a long one folds. */
export function UserMessageText({ text }: { text: string }) {
	const contentId = useId();
	const [expanded, setExpanded] = useState(false);
	const isLong = text.split(/\r\n|\r|\n/).length > 6 || text.length > 400;
	const folded = isLong && !expanded;

	return (
		<>
			<div
				id={contentId}
				className={`user-message-content ${folded ? "is-folded" : ""}`}
			>
				{text}
			</div>
			{isLong && (
				<button
					type="button"
					className="user-message-toggle"
					aria-expanded={expanded}
					aria-controls={contentId}
					onClick={() => setExpanded((value) => !value)}
				>
					{expanded ? "Show less" : "Show more"}
				</button>
			)}
		</>
	);
}

/** "8 Jul 2026" — the human-readable provenance date for a transferred consult. */
function formatConsultDate(ms: number): string {
	if (!Number.isFinite(ms)) return "";
	return new Date(ms).toLocaleDateString(personLocale(), { day: "numeric", month: "short", year: "numeric" });
}

/** One expandable Q/A within a transferred consult item (latest or earlier). */
function ConsultThreadExchange({ label, question, answer, asOf, defaultExpanded }: { label: string; question: string; answer: string; asOf?: string; defaultExpanded: boolean }) {
	const contentId = useId();
	const [expanded, setExpanded] = useState(defaultExpanded);
	const isLong = answer.split(/\r\n|\r|\n/).length > 6 || answer.length > 320;
	const folded = isLong && !expanded;
	return (
		<div className="consult-exchange">
			<div className="consult-q">
				<span className="q-label">{label}</span>
				{question}
				{asOf && <span className="hx-asof">{t("memory updated · {date}", { date: asOf })}</span>}
			</div>
			<div id={contentId} className={`consult-answer consult-item-answer ${folded ? "is-folded" : ""}`}>
				<div className="md">
					<MarkdownRenderer answer>{answer}</MarkdownRenderer>
				</div>
			</div>
			{isLong && (
				<button type="button" className="consult-item-toggle" aria-expanded={expanded} aria-controls={contentId} onClick={() => setExpanded((value) => !value)}>
					{expanded ? "Show less" : "Show more"}
				</button>
			)}
		</div>
	);
}

/** How a question to another room ended without joining the chat: a line on how, and whether the same question can go again. */
export type AskedEnd = { readonly line: string | null; readonly again: boolean };

/**
 * On the desktop, the answers that joined this chat after the person's Stop on this page (stoppedLate, by consult id),
 * and the Remove that takes one out while no message has brought it to this chat's model.
 */
export const AskedAnswers = createContext<{ stoppedLate: ReadonlySet<string>; onRemove: (consultId: string) => void } | null>(null);

/**
 * A question to another room as the chat shows it: the person's words naming the room, then the room's answer under
 * its name. While it is asked the name says so and Stop ends it; one that ended without its answer says how under it.
 * A room the page no longer lists (`room` null) is never named.
 */
function AskedExchange({ id, room, question, answer, table = null, onSkip, asking = false, end, onStop, onAskAgain, onRemove, removeLabel = "Remove" }: { id: string; room: string | null; question: string; answer: string; table?: RoundTable | null; onSkip?: (what: string) => void; asking?: boolean; end?: AskedEnd; onStop?: () => void; onAskAgain?: () => void; onRemove?: () => void; removeLabel?: string }) {
	const waiting = asking && !answer && !table;
	const name = room ?? ANOTHER_ROOM;
	// Several rooms asked at once: each is named, and answers in its own part of the table.
	const named = table && room !== null ? table.seats.map((seat) => seat.name) : room !== null ? [room] : [];
	return (
		<>
			<div className="bubble-row user">
				<div className="bubble-col user">
					<div className="bubble user">{named.map((one, at) => <Fragment key={at}><span className="asked-name">@{one}</span> </Fragment>)}{question}</div>
				</div>
			</div>
			<div className="asked-answer">
				{(!table || asking) && <div className="asked-room">
					<span className={waiting || table ? "is-asking" : undefined}>{waiting ? t("Asking {name}", { name }) : table ? plural(table.seats.length, "Asking {n} room|Asking {n} rooms") : name}</span>
					{asking && onStop && <button type="button" onClick={onStop}>Stop</button>}
				</div>}
				{table && <RoundTableView table={table} onSkip={asking ? onSkip : undefined} />}
				{answer && !table && <Message item={{ kind: "assistant", id, text: answer, streaming: asking }} />}
				{end && (
					<div className="asked-room asked-ended" role="status">
						{end.line && <p>{end.line}</p>}
						{end.again && onAskAgain && <button type="button" onClick={onAskAgain}>Ask again</button>}
						{onRemove && <button type="button" onClick={onRemove}>{removeLabel}</button>}
					</div>
				)}
			</div>
		</>
	);
}

/** The question to another room while it is asked, or once it ended without joining the chat; a joined one is the chat's item. */
export function AskedRoom({ id, room, question, answer, table, onSkip, end, onStop, onAskAgain, onRemove }: { id: string; room: string | null; question: string; answer: string; table: RoundTable | null; onSkip: (what: string) => void; end?: AskedEnd; onStop: () => void; onAskAgain: () => void; onRemove: () => void }) {
	return <AskedExchange id={id} room={room} question={question} answer={answer} table={table} onSkip={onSkip} asking={!end} end={end} onStop={onStop} onAskAgain={onAskAgain} onRemove={onRemove} />;
}

/**
 * Another room's answer in the chat. On the desktop it reads as part of the chat, each question and its answer. On a
 * shared server it is the card the person added, as before: the answer stays theirs until they add it.
 */
export function ConsultThreadItem({ item, pending }: { item: Extract<ChatItem, { kind: "consult" }>; pending: boolean }) {
	useRemoteClientContext();
	const asked = useContext(AskedAnswers);
	// Joined after this page's Stop, and no message has brought it to this chat's model yet: the person may take it out.
	// Only a server that joins answers by itself gives one, so it reads as part of the chat, with its Remove, also on a
	// desktop page that never heard where it runs.
	const consultId = item.consultId;
	const late = pending && asked && consultId && asked.stoppedLate.has(consultId) ? () => asked.onRemove(consultId) : undefined;
	if (!knownOnThisComputer() && !late) return <ConsultAddedCard item={item} pending={pending} />;
	const exchanges = item.exchanges && item.exchanges.length > 0 ? item.exchanges : [{ question: item.question, answer: item.answer }];
	const last = exchanges.length - 1;
	return <>{exchanges.map((exchange, index) => <AskedExchange key={index} id={`${item.id} ${index}`} room={item.targetDisplayName} question={exchange.question} answer={exchange.answer} table={item.table} {...(late && index === last ? { end: { line: STOPPED_LATE_LINE, again: false }, onRemove: late, removeLabel: REMOVE_FROM_CONVERSATION } : {})} />)}</>;
}

/**
 * The permanent thread item a Consult transfer leaves behind on a shared server. Visitor (lila)
 * accent, `@room` chip, question line, a collapsed answer (expandable), and a
 * human-readable provenance footer. The raw sha256 is NEVER rendered — it
 * lives in the item data and the handoff block only. `pending` drives the
 * "included with your next message" hint, shown until the next send consumes
 * the pending-transfer queue.
 */
function ConsultAddedCard({ item, pending }: { item: Extract<ChatItem, { kind: "consult" }>; pending: boolean }) {
	// §8.4: a stacked item (N≥2) carries the whole conversation in `exchanges[]`;
	// a legacy/N=1 item renders from the flat fields as a single-exchange stack.
	const exchanges = item.exchanges && item.exchanges.length > 0
		? item.exchanges
		: [{ question: item.question, answer: item.answer, l1bFingerprint: item.l1bFingerprint, consultedAt: item.consultedAt }];
	const stacked = exchanges.length > 1;
	const lastIndex = exchanges.length - 1;
	// ONE provenance footer: the latest as-of (§8.4). The raw sha256 is never
	// rendered — it lives in the item data + handoff block only.
	const footerDate = formatConsultDate(exchanges[lastIndex].consultedAt);
	return (
		<div className="consult-item">
			<div className="head-row">
				<span className="consult-chip">@{item.targetDisplayName}</span>
				<span className="consult-sub">{stacked ? plural(exchanges.length, "consulted from this room · {n} exchange|consulted from this room · {n} exchanges") : t("consulted from this room")}</span>
				{pending && (
					<span className="pending-hint" title="The answer enters this room's context together with your next message">
						⧗ included with your next message
					</span>
				)}
			</div>
			{exchanges.map((exchange, index) => {
				// Latest expanded; earlier collapsed (§8.4). Per-exchange as-of shows on
				// the collapsed rows only when the fingerprint differs from the previous.
				const prev = index > 0 ? exchanges[index - 1] : null;
				const drifted = prev != null && prev.l1bFingerprint !== exchange.l1bFingerprint;
				const asOf = stacked && drifted ? formatConsultDate(exchange.consultedAt) : undefined;
				return (
					<ConsultThreadExchange
						key={index}
						label={stacked ? `Exchange ${index + 1}` : "Question"}
						question={exchange.question}
						answer={exchange.answer}
						asOf={asOf}
						defaultExpanded={index === lastIndex}
					/>
				);
			})}
			<div className="consult-foot">
				<span className="meta">{t("from {room}'s memory", { room: item.targetDisplayName })}{footerDate ? ` · ${footerDate}` : ""}</span>
			</div>
		</div>
	);
}

/** "8 Jul 2026" from an ISO-8601 string — the provenance date on the task thread item. */
function formatTaskDate(iso: string): string {
	const ms = Date.parse(iso);
	if (!Number.isFinite(ms)) return "";
	return new Date(ms).toLocaleDateString(personLocale(), { day: "numeric", month: "short", year: "numeric" });
}

type TaskChatItem = Extract<ChatItem, { kind: "task" }>;
type TaskArtifactItem = TaskChatItem["artifacts"][number];

/**
 * One artifact on the transferred task item, drawn with the task-stream helpers
 * (no duplication).
 * Precedence: (1) the ONE representative thumbnail rides only the FIRST artifact
 * (item.thumbnailDataUri); (2) an SVG whose route URL is derivable renders inline
 * via that URL; (3) otherwise a typed chip (DECK/HTML/SVG kind + basename). Click
 * opens the viewer through onOpen.
 */
function TaskThreadArtifact({ item, artifact, isFirst, onOpen }: { item: TaskChatItem; artifact: TaskArtifactItem; isFirst: boolean; onOpen: (relativePath: string) => void }) {
	const name = artifactBasename(artifact.relativePath);
	const open = () => onOpen(artifact.relativePath);

	if (isFirst && item.thumbnailDataUri) {
		return (
			<button className="task-thumb" type="button" onClick={open} title={`Open ${name}`}>
				<img src={item.thumbnailDataUri} alt="" />
				<span className="task-name">{name}</span>
			</button>
		);
	}
	if (isSvgArtifact(artifact.extension) && !onlyLooksHere()) {
		// A malformed / cross-task path yields null → fall through to the chip rather
		// than emitting a broken/unsafe <img>. SVG is the one type safe to render.
		const url = taskArtifactUrl(item.taskId, artifact.relativePath);
		if (url) {
			return (
				<button className="task-thumb" type="button" onClick={open} title={`Open ${name}`}>
					<img src={url} alt="" />
					<span className="task-name">{name}</span>
				</button>
			);
		}
	}
	return (
		<button className="made-file" type="button" onClick={open} title={`Open ${name}`}>
			<FileGlyph name={name} />
			<span className="made-file-name">{name}</span>
		</button>
	);
}

/**
 * The permanent thread item a specialist-task transfer leaves behind (delegation
 * contract spec §2.2 / §4.4-style item). Sibling of ConsultThreadItem: a
 * `<templateLabel> specialist` chip, the task title line, the representative
 * thumbnail / typed artifact chips (reusing the task-stream helpers), a folded
 * summary, and a muted one-line provenance footer (template id + date — allowed
 * here because the thread item is the durable record, unlike the card face).
 *
 * `onOpenTaskArtifact` is the panel-viewer opener that App.tsx passes in
 * through the in-room-chat dispatch; when it is absent
 * the chips/thumbnail are inert no-ops, so the item always renders safely.
 */
export function TaskThreadItem({ item, onOpenTaskArtifact }: { item: TaskChatItem; onOpenTaskArtifact?: (taskId: string, relativePath: string) => void }) {
	const contentId = useId();
	// Same shape as the done card: the specialist's narration folds to zero
	// lines behind a "Details" toggle; the artifact is the item.
	const [notesOpen, setNotesOpen] = useState(false);
	const summary = item.summary ?? "";
	const footerDate = formatTaskDate(item.generatedAt);
	const open = (relativePath: string) => onOpenTaskArtifact?.(item.taskId, relativePath);

	return (
		<div className="task-item">
			{/* One plain grey label line; no chip, and no title line (the title is
			    the brief's first line capped server-side at 80 chars, always a
			    cut-off echo; the artifact and the notes identify the result). */}
			<div className="head-row">
				<span className="task-who">{item.templateLabel} specialist</span>
				{footerDate && <span className="task-item-sub">{footerDate}</span>}
			</div>
			{item.artifacts.length > 0 && (
				<div className="task-artifact-strip">
					{item.artifacts.map((artifact, index) => (
						<TaskThreadArtifact key={artifact.relativePath || index} item={item} artifact={artifact} isFirst={index === 0} onOpen={open} />
					))}
				</div>
			)}
			{summary && (
				<div className="task-notes">
					<button type="button" className="task-notes-toggle" aria-expanded={notesOpen} aria-controls={contentId} onClick={() => setNotesOpen((value) => !value)}>
						{notesOpen ? "Hide details" : "Details"}
					</button>
					{notesOpen && (
						<div id={contentId} className="task-summary md">
							<MarkdownRenderer answer>{summary}</MarkdownRenderer>
						</div>
					)}
				</div>
			)}
		</div>
	);
}

type ToolChatItem = Extract<ChatItem, { kind: "tool" }>;

/** How long the work goes on, once it is long enough to wonder, in whole minutes: a number that changes each second drew the eye to it. */
export function runningForText(ms: number): string {
	const minutes = Math.floor(ms / 60_000);
	return minutes < 1 ? "" : `${minutes} min`;
}

export interface MessageAttachmentAccess {
	/**
	 * Open this shelf file in the right-pane viewer: the same act as clicking its Attachments row. `fromRoom` is the
	 * room a picture's address names: a file opens only from the open room, or from the room a linked room reads.
	 */
	onOpen: (name: string, fromRoom?: string, /** Opens it there, with the words marked. */ place?: FilePlace) => void;
	/**
	 * The route that serves this shelf file inline, for the thumbnail an
	 * image attachment shows above its chip. Undefined when there is no room
	 * to serve from — the chips alone remain.
	 */
	fileUrl?: (name: string) => string;
	/**
	 * Names still on the room's shelf. A chip whose file is gone must not look
	 * clickable and lead nowhere: it renders muted and inert instead. Undefined
	 * while the listing has not loaded — the chip stays clickable rather than
	 * accusing a file of being deleted on the strength of a pending fetch.
	 */
	existingNames?: ReadonlySet<string>;
	/** The open room is a linked one: "Room files/<name>" names a file of the room it reads. */
	inLinkedRoom?: boolean;
	/** The room whose files the chat's cards look into. */
	roomId?: string;
	/** The room's own files as listed, by name: a card says their size, and draws them again when they were saved again. */
	listed?: ReadonlyMap<string, { bytes: number; mtimeMs: number }>;
	/** Opens a file an answer made in the room's folder, beside the chat, on what changed in it when asked; none on another device. */
	onOpenFolderFile?: (path: string, showChanges?: boolean, place?: FilePlace) => Promise<void>;
	/** Opens all an answer did to files beside the chat (changes-panel.tsx); none on another device. */
	onSeeChanges?: (steps: readonly FileStep[]) => void;
	/** Opens a file by what `open` does, over the whole window. */
	onOpenLarge?: (open: () => void | Promise<void>) => void;
	/** Closes the file beside the chat, or makes a filling one smaller first; false when none is open. */
	onCloseFile?: () => boolean;
}

// The picture an image attachment rode in with, above its chip, opening the
// viewer like the chip does. A broken image (the bytes were never a picture,
// or the route refused them) hides itself and leaves the chip as the record.
function UserAttachmentThumb({ name, src, onOpen }: { name: string; src: string; onOpen: () => void }) {
	const [broken, setBroken] = useState(false);
	if (broken) return null;
	return (
		<ImageActions src={src} name={name}>
			<button type="button" className="user-attachment-thumb" title={t("{name} — open", { name })} onClick={onOpen}>
				<img className="user-attachment-thumb-img" src={src} alt={name} loading="lazy" decoding="sync" onError={() => setBroken(true)} />
			</button>
		</ImageActions>
	);
}

/** Above another person's message: who sent it. Your own messages name nobody. */
export const SENDER_UNNAMED = "Someone else";
export const SENDER_LEFT = "Someone who left";
// A message nobody is known to have sent claims no name.
export function senderWords(sender: Exclude<MessageSender, { is: "you" }>): string | null {
	switch (sender.is) {
		case "named": return sender.name;
		case "unnamed": return SENDER_UNNAMED;
		case "left": return SENDER_LEFT;
		case "unknown": return null;
	}
}

type SystemChatItem = Extract<ChatItem, { kind: "system" }>;

/** An answer with the app's own note at its end, as "Response interrupted.", in the person's language. The answer's words stay as they are. */
function saidNote(text: string): string {
	const note = noteAtEnd(text), at = note === null ? -1 : text.lastIndexOf(note);
	return note === null ? text : `${text.slice(0, at)}${said(note)}${text.slice(at + note.length)}`;
}

/** What the newest failure line's buttons do. `shared`: a shared server, where the admin is a way on no button takes. `reviewsMemory`: whether the room has memory Review can open on. `tryAgainUnavailable`: the room cannot take the press now, so Try again is grey. */
export interface FailureLineActions {
	shared: boolean;
	reviewsMemory: boolean;
	/** Whether this person may choose the room's model: someone who can only chat is told who can instead. */
	choosesModel: boolean;
	tryAgainUnavailable: boolean;
	onTryAgain: (line: SystemChatItem) => void;
	onReviewMemory: () => void;
	onChooseModel: () => void;
	onReplaceKey: (provider: string) => void;
	onOpenAiSetup: (provider: string) => void;
	/** The buttons that get this line's person on in place of the ones above; undefined where none does. */
	waysOn?: (line: SystemChatItem) => WaysOn | undefined;
}

// Only the newest failure line is drawn in full, with its buttons; an older one
// only says that its message got no answer. On a shared server the provider's
// own words are the admin's: a member reads the line without Details, the
// plain cause's way on sending them to the admin (failureLineForMember).
function FailureLine({ item: saved, newest, actions }: { item: SystemChatItem; newest: boolean; actions?: FailureLineActions }) {
	const saidId = useId();
	const [open, setOpen] = useState(false);
	const member = sharedServerRole(useRemoteClientContext()) === "member";
	const settingsReadOnly = useRoomReadOnly();
	const item = member ? failureLineForMember(saved) : saved;
	const details = member ? undefined : item.details;
	const decided = newest && actions ? failureButtons(item.failure, item.quotaWay, actions.shared, item.gatewayFind) : null;
	const ways = newest ? actions?.waysOn?.(item) : undefined;
	const made = decided && { ...decided, tryAgain: decided.tryAgain && !item.messageHeld, chooseModel: decided.chooseModel && actions!.choosesModel, replaceKey: decided.replaceKey && Boolean(item.provider), reviewMemory: decided.reviewMemory && actions!.reviewsMemory };
	// The ways on stand in for these, but not for the one that mends the gateway itself: nobody should have to look for its key or its address.
	const buttons = !ways ? made : made && !item.task && (made.replaceKey || made.aiSetup) ? { ...made, tryAgain: false, reviewMemory: false, chooseModel: false } : null;
	// Someone who can only chat can neither shrink memory nor choose another model: a too-full conversation's way on says who can, newest or not.
	const overflowWay = settingsReadOnly && item.failure === "overflow" ? item.parts?.wayOn : undefined;
	// Said before the page knew where it is: at the person's own computer the message went back to nobody but them.
	const parts = failureLineParts(actions && !actions.shared && item.messageHeld ? { ...item, text: heldLineWords(item.text) } : item);
	const shown = overflowWay ? { ...parts, rest: parts.rest.replace(overflowWay, ROOM_OVERFLOW_READ_ONLY_LINE) } : parts;
	// Someone who can only chat reads who can choose another model, where the line would send them to its settings.
	const othersChoose = decided?.chooseModel && !actions!.choosesModel ? ROOM_MODEL_READ_ONLY_LINE : undefined;
	const worded = (words: string) => (buttons ? failureLineWords(words, buttons, othersChoose) : words);
	// Kept in English, and worded by what its English says: only the finished words are said in the person's language.
	const [cause, rest] = ways ? [ways.cause ?? said(withoutWaysOn(worded(shown.cause), ways)), ways.rest ?? said(withoutWaysOn(worded(shown.rest), ways))] : [said(worded(shown.cause)), said(worded(shown.rest))];
	const toggle = details ? (
		<button type="button" className="failure-details-toggle" aria-expanded={open} aria-controls={saidId} onClick={() => setOpen((value) => !value)}>
			{open ? "Hide details" : "Show details"}
		</button>
	) : null;
	const theirWords = details ? (
		<div id={saidId} className="failure-said" hidden={!open}>
			{item.detailsFrom && <span className="failure-said-from">From {item.detailsFrom}</span>}
			<span className="failure-said-words">{details}</span>
		</div>
	) : null;
	// What to do about it stands on the newest one. A cut-off answer has words, so it says what happened.
	if (!newest) return <p className="failure-line is-folded">{item.failure && item.failure !== "cut-off" ? "Not answered" : cause}</p>;
	const anyButton = Boolean(buttons && (buttons.tryAgain || buttons.reviewMemory || buttons.chooseModel || buttons.replaceKey || buttons.aiSetup));
	return (
		<div className="system-line error failure-line">
			<span className="failure-mark" aria-hidden="true" />
			<div className="failure-body">
				<div className="system-line-text">
					<p className="failure-cause">{cause}</p>
					{rest && <p className="failure-next">{rest}</p>}
				</div>
				{(anyButton || ways || toggle) && (
					<div className="failure-actions">
						{ways && <WaysOnButtons ways={ways} />}
						{buttons?.tryAgain && <button type="button" className="rs-btn rs-btn-sm" disabled={actions?.tryAgainUnavailable} onClick={() => actions?.onTryAgain(saved)}>Try again</button>}
						{buttons?.reviewMemory && <button type="button" className="rs-btn rs-btn-sm" onClick={() => actions?.onReviewMemory()}>Review memory</button>}
						{buttons?.chooseModel && <button type="button" className="rs-btn rs-btn-sm" onClick={() => actions?.onChooseModel()}>Choose another model</button>}
						{buttons?.replaceKey && <button type="button" className="rs-btn rs-btn-sm" onClick={() => actions?.onReplaceKey(item.provider ?? "")}>Replace key</button>}
						{buttons?.aiSetup && <button type="button" className="rs-btn rs-btn-sm" onClick={() => actions?.onOpenAiSetup(item.provider ?? "")}>Open AI models</button>}
						{toggle}
					</div>
				)}
				{ways?.note && <p className="failure-next ways-on-note">{ways.note}</p>}
				{theirWords}
			</div>
		</div>
	);
}

/**
 * The newest message, edited where it stands: its bubble becomes a box with
 * Cancel and Send. Esc cancels and Enter sends, as in the message box. The
 * same words sent again bring another answer. `onDraft`: told each change to
 * the words, for a caller that keeps them when the editor must close.
 */
export function BubbleEditor({ text, onCancel, onSend, onDraft }: { text: string; onCancel: () => void; onSend: (text: string) => void; onDraft?: (text: string) => void }) {
	const [draft, setDraft] = useState(text);
	const boxRef = useRef<HTMLTextAreaElement | null>(null);
	const fittedRef = useRef<FittedBox | null>(null);
	const fit = () => {
		const box = boxRef.current;
		if (!box) return;
		fittedRef.current = fitBox(box, fittedRef.current, 320);
		box.style.overflowY = box.scrollHeight > box.clientHeight ? "auto" : "hidden";
	};
	useLayoutEffect(() => {
		const box = boxRef.current;
		if (!box) return;
		keepDraftOutOfPage(box);
		fit();
		box.focus();
		box.setSelectionRange(box.value.length, box.value.length);
	}, []);
	// The same words again are a way to another answer.
	const sends = draft.trim() !== "";
	return (
		<div className="bubble-row user editing">
			<div className="bubble-col user bubble-edit-col">
				<textarea
					ref={boxRef}
					className="bubble-edit-box"
					aria-label="Edit your message"
					value={draft}
					rows={1}
					onChange={(event) => { setDraft(event.target.value); onDraft?.(event.target.value); fit(); }}
					onKeyDown={(event) => {
						// Enter that confirms a Japanese, Chinese or Korean word is the input method's, never a send.
						if (event.nativeEvent.isComposing || event.keyCode === 229) return;
						if (event.key === "Escape") { event.preventDefault(); onCancel(); return; }
						if (event.key === "Enter" && !event.shiftKey) {
							event.preventDefault();
							if (sends) onSend(draft.trim());
						}
					}}
				/>
				<div className="bubble-edit-actions">
					<button type="button" className="rs-btn rs-btn-sm" onClick={onCancel}>Cancel</button>
					<button type="button" className="rs-btn rs-btn-primary rs-btn-sm" disabled={!sends} onClick={() => onSend(draft.trim())}>Send</button>
				</div>
			</div>
		</div>
	);
}

/**
 * `copyText` is set by the transcript on every part of a settled reply (see
 * reply-copy.ts): that part's text, ready to copy. `copyTs` rides with it:
 * when the reply began. `wholeId`, `wholeText`: the reply it is a part of,
 * where it has several. `newestFailure`: this failure line is the newest one, so
 * it is drawn in full, with `failureActions` for its buttons. Plain
 * primitives keep the memo working.
 */
/**
 * `drawnAtOnce`: an answer a reconnect's replay drew in one paint: the blocks
 * it shows then do not fade in, and the ones that come after them do.
 * `followed`: a message, an answer or a queued or held message comes after
 * this item, so the server stop's line is shown without its last sentence
 * (`withoutSendAgain`). `stopToldBelow`: a room's line below says who
 * stopped this answer, so it draws no stop mark of its own. `stopMarkedAbove`:
 * this person's own stop line, whose answer shows its mark already. `answerShown`:
 * another person's failure line whose answer showed words: it draws the plain
 * mark under them. `onEdit`: this is the newest message and may be
 * edited, so its row shows the pencil. `editHint`: it would be, but the room
 * is shared with others, so its row says how to correct it instead.
 * `sendToTeam`: beside a reply's Copy, the button that sends that reply on (a private conversation's, room-additions.ts).
 * `deletable`: a message she typed that a delete takes on its own (deletable-message.ts), so it shows the bin where
 * the room offers it.
 */
function MessageImpl({ item: saved, madeFiles, fileSteps, notSaved, attachmentAccess, copyText, copyTs, wholeId, wholeText, newestFailure, failureActions, drawnAtOnce, followed, stopToldBelow, stopMarkedAbove, answerShown, onEdit, editHint, sender, sendToTeam, deletable }: { item: ChatItem; madeFiles?: readonly AnswerFile[]; /** What it did to files, where one line tells it. */ fileSteps?: readonly FileStep[]; /** What the answer didn't save, whatever its words say. */ notSaved?: readonly NotSaved[]; attachmentAccess?: MessageAttachmentAccess; copyText?: string; copyTs?: number; wholeId?: string; wholeText?: string; newestFailure?: boolean; failureActions?: FailureLineActions; drawnAtOnce?: boolean; followed?: boolean; stopToldBelow?: boolean; stopMarkedAbove?: boolean; answerShown?: boolean; onEdit?: (id: string) => void; editHint?: boolean; sender?: MessageSender; sendToTeam?: { readonly label: string; readonly onSend: (answerId: string) => void }; deletable?: boolean }) {
	const deleteFrom = useContext(DeleteFromHere);
	const holder = useContext(DeleteHolder);
	// Bumped on every hover of the row, so a time from before midnight says its day.
	const markdownRef = useRef<HTMLDivElement>(null);
	// Before the paint, so a block the replay drew never starts its fade; also when the room is left and opened a second time.
	const writes = saved.kind === "assistant" && Boolean(saved.streaming);
	useLayoutEffect(() => {
		if (!drawnAtOnce) return;
		for (const block of markdownRef.current?.children ?? []) block.setAttribute("data-drawn-at-once", "");
	}, [drawnAtOnce, writes]);
	const item: ChatItem = followed && (saved.kind === "system" || saved.kind === "assistant") ? { ...saved, text: withoutSendAgain(saved.text) } : saved;
	if (item.kind === "system") {
		// Keyed by whether it is the newest, so a line that folds closes its Details.
		// Another person's failed turn: the plain mark under the part of its answer this page saw, with nothing to do, or nothing.
		if (item.level === "error" && item.forOthers) return answerShown ? <div className="bubble-row"><div className="answer-stop-line">{said(turnEndedLine("failed"))}</div></div> : null;
		if (item.level === "error") return <FailureLine key={newestFailure ? "newest" : "folded"} item={item} newest={newestFailure === true} actions={failureActions} />;
		// This person's own stop, as the room's line keeps it: the answer's mark, where the answer shows none of its own.
		if (item.stopMine) return stopMarkedAbove ? null : <div className="bubble-row"><StopLine id={item.id} words={said(STOPPED_LINE)} /></div>;
		// Stop before any words: the answer's muted line stands alone.
		if (isStopLine(item.text)) return stopToldBelow ? null : <div className="bubble-row"><StopLine id={item.id} words={said(answerStopNote(item.text).stopLine!)} /></div>;
		return (
			<div className="system-line">
				<span className="system-line-text">{said(item.text)}</span>
			</div>
		);
	}
	const isUser = item.kind === "user";
	// Stop's note ends the answer's text as saved; it is drawn as the answer's own muted line.
	const { answer: assistantText, stopLine: ownStopLine } = isUser ? { answer: "", stopLine: null } : answerStopNote(String((item as any).text ?? ""));
	// A room's line below says who stopped it: the answer draws no mark of its own.
	const stopLine = stopToldBelow ? null : ownStopLine;
	const assistantStreaming = !isUser && Boolean((item as any).streaming);
	const nothingWrittenYet = assistantStreaming && !(item as any).text;
	if (nothingWrittenYet) return null;
	const userTs = isUser && typeof item.ts === "number" && Number.isFinite(item.ts) ? item.ts : undefined;
	const replyTs = !isUser && typeof copyTs === "number" && Number.isFinite(copyTs) ? copyTs : undefined;
	const attachmentGone = (name: string) => (attachmentAccess?.existingNames ? !attachmentAccess.existingNames.has(name) : false);
	// Thumbnails only for pictures known to be on the shelf: a deleted file
	// has nothing to show (its muted chip already says so), and until the
	// shelf listing is in nothing is requested, so a room opening does not
	// fire a request per old image only to hide the ones that are gone.
	const thumbnails = item.kind === "user" && attachmentAccess?.fileUrl && attachmentAccess.existingNames
		? (item.attachments ?? []).filter((attachment) => hasThumbnail(attachment.extension) && !attachmentGone(attachment.name))
		: [];
	// A picture shown as a thumbnail is not repeated as a chip (the picture is
	// the record); documents keep their chip, and so does a picture since
	// deleted, whose muted chip is all that is left of it.
	const thumbnailNames = new Set(thumbnails.map((attachment) => attachment.name));
	const chipAttachments = (item.kind === "user" ? item.attachments ?? [] : []).filter((attachment) => !thumbnailNames.has(attachment.name));
	// Another person's message sits on the left under their name, your own on the right with none.
	const other = sender && sender.is !== "you" ? sender : undefined;
	const side = isUser ? (other ? "user others" : "user") : ""; // not shown
	const deletes = deleteFrom && deletable ? () => deleteFrom(item.id, holder) : undefined;
	const marks: Parameters<typeof MessageMarks>[0] | null = isUser
		? item.text || (deletes && !other) ? { id: item.id, by: other ? "other" : "you", text: item.text, ts: userTs, ...(other ? {} : { onEdit: onEdit && (() => onEdit(item.id)), onDelete: deletes, note: editHint ? said(SHARED_ROOM_EDIT_WORDS.hint) : undefined }) } : null
		: copyText && (assistantText.trim() || !ownStopLine || copyText !== ownStopLine) ? { id: wholeId ?? item.id, by: "room", text: copyText, whole: wholeText, ts: replyTs, copy: copyAnswer, sendToTeam } : null;
	return (
		<div className={`bubble-row ${side}${marks ? " with-marks" : ""}${assistantStreaming && !drawnAtOnce ? " is-new" : ""}`} data-item={saved.id} data-from={holder} onClick={openMarks}>
			<div className={`bubble-col ${side}`}>
				{isUser && other && senderWords(other) !== null && <div className="bubble-sender">{senderWords(other)}</div>}
				{/* A picture stands over the words by itself, as wide as it is: in the bubble it left a coloured field beside it. */}
				{thumbnails.length > 0 && (
					<div className="user-attachment-thumbs">
						{thumbnails.map((attachment) => (
							<UserAttachmentThumb
								key={attachment.name}
								name={attachment.name}
								src={pictureUrl(attachmentAccess!.fileUrl!(attachment.name), attachmentAccess!.listed?.get(attachment.name))}
								onOpen={() => attachmentAccess!.onOpen(attachment.name)}
							/>
						))}
					</div>
				)}
				{/* Stopped before its first word, an answer is its stop line alone. */}
				{(isUser ? item.text || item.quotes?.length || chipAttachments.length > 0 || thumbnails.length === 0 : assistantText.trim() || assistantStreaming || !ownStopLine) && <div className={`bubble ${isUser ? "user" : "answer"}`}>
					{isUser ? (
						<>
							<RepliesTo id={item.id} said={item.quotes} />
							{item.text && <UserMessageText text={item.text} />}
							{/* Attachment chips (files UI slice): the file rode with THIS
							    message — same chip grammar as task artifacts. The chip
							    opens the file in the viewer (taste pass), exactly as its
							    Attachments row does: a chip that names a file the room can read
							    but the user cannot click was the odd one out. A file since
							    deleted renders muted and inert — the chip stays as the
							    honest record that it rode with this message. */}
							{chipAttachments.length > 0 && (
								<div className="task-artifact-strip user-attachment-strip">
									{chipAttachments.map((attachment) => {
										const gone = attachmentGone(attachment.name);
										const openable = Boolean(attachmentAccess) && !gone;
										if (!openable) {
											return (
												<span
													key={attachment.name}
													className={`task-file-chip user-attachment-chip${gone ? " gone" : ""}`}
													title={gone ? `${attachment.name}: no longer in Files` : attachment.name}
												>
													<FileMark name={attachment.name} />
													<span className="task-file-name">{attachment.name}</span>
												</span>
											);
										}
										return (
											<button
												key={attachment.name}
												type="button"
												className="task-file-chip user-attachment-chip openable"
												title={t("{name} — open", { name: attachment.name })}
												onClick={() => attachmentAccess!.onOpen(attachment.name)}
											>
												<FileMark name={attachment.name} />
												<span className="task-file-name">{attachment.name}</span>
											</button>
										);
									})}
								</div>
							)}
						</>
					) : (
						<div ref={markdownRef} className="md assistant-markdown" data-streaming={assistantStreaming || undefined}>
							{/* A picture the reply shows from the room's shelf opens the
							    viewer through the same onOpen the attachment chips use. */}
							<AnswerFiles.Provider value={madeFiles}><MarkdownRenderer answer streaming={assistantStreaming} onOpenRoomFile={attachmentAccess?.onOpen}>{saidNote(assistantText)}</MarkdownRenderer></AnswerFiles.Provider>
						</div>
					)}
				</div>}
				{!isUser && !stopLine && <YesButton id={item.id} />}
				{madeFiles && <MadeFiles files={madeFiles} access={attachmentAccess} words={assistantText} />}
				{notSaved && <NotSavedFiles files={notSaved} newest={!followed} />}
				{/* An answer's stand beside each part of it, once it has settled. A message with only files has no words to copy or edit, and is deleted as any other. */}
				{marks && <MessageMarks {...marks} />}
				{/* What the app tells of the answer comes after its marks, which stay close under its words. */}
				{stopLine && <StopLine id={item.id} words={said(stopLine)} />}
				{fileSteps && <ChangesLine steps={fileSteps} access={attachmentAccess} />}
			</div>
		</div>
	);
}

export const Message = memo(MessageImpl);
