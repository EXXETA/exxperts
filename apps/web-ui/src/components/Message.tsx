import { createContext, memo, useContext, useEffect, useId, useLayoutEffect, useReducer, useRef, useState } from "react";
import type { ChatItem } from "../types";
import type { MessageSender } from "../../../web-server/src/thread-items-by-id";
import { copyAnswer } from "../answer-copy";
import { formatAbsoluteTime, formatRelativeTime } from "../message-time";
import { CopyButton } from "./CopyButton";
import { DeleteFromHere, DeleteHolder } from "./delete-messages";
import { CloseIcon, FileGlyph, PencilIcon, TrashIcon } from "./icons";
import { type AnswerFile, MadeFiles } from "./made-files";
import { ImageActions } from "./ImageActions";
import { MarkdownRenderer, unwrapOuterMarkdownFence } from "./Markdown";
import { artifactBasename, isSvgArtifact, taskArtifactUrl } from "../task-stream";
import { MEMORY_RECALL_STEP, memoryRecallDisplayText } from "../memory-recall-display";
import { answerStopNote, failureButtons, failureLineForMember, failureLineParts, failureLineWords, isStopLine, STOPPED_LINE, turnEndedLine, withoutSendAgain } from "../turn-failure-line";
import { commandAborted, commandDeclined, isCommandStep, lastName, missingToolName, nobodyToApprove, readableToolName, stepOutcome, stoppedBeforeAnswer, stoppedBeforeAsking } from "../step-lines";
import { SPECIALIST_TEMPLATE_LABELS } from "../../../web-server/src/specialist-template-labels";
import { PYTHON_WAIT_LINE } from "../../../web-server/src/room-box/card-text";
import { knownOnThisComputer, sharedServerRole, useRemoteClientContext } from "../remote-client-context";
import { LINE_CAPTION, type LineMessage, type QueuedBubble } from "../outgoing-messages";
import { SHARED_ROOM_EDIT_WORDS } from "../../../web-server/src/shared-room-label";
import { ANOTHER_ROOM, askingWords } from "../mention-popover";
import { REMOVE_FROM_CONVERSATION, STOPPED_LATE_LINE } from "../consult-stream";
import { isMacPlatform } from "../platform";
import { ROOM_MODEL_READ_ONLY_LINE, ROOM_OVERFLOW_READ_ONLY_LINE, useRoomReadOnly } from "../room-read-only";
import { PERSISTENT_ROOM_FORGET_TOOL_NAME, PERSISTENT_ROOM_LEARN_NOW_TOOL_NAME } from "../../../web-server/src/persistent-room-tool-policy";
import { FORGET_STEP, forgetStepDone, forgetStepLine, LEARN_NOW_STEP } from "../memory-surface-copy";
import { fitBox, type FittedBox, keepDraftOutOfPage } from "../draft-textarea";

// The message copy control (CopyButton.tsx): on assistant replies it sits
// permanently below the text (the thing people quote); on the user's own
// messages it is revealed on hover of the row (occasional need, quiet at
// rest) via the .bubble-row:hover rule in styles/12-messages.css.

/**
 * Compact, single-line preview of a tool call's key argument. Used as
 * the inline summary on the collapsed tool chip (Claude-Code style).
 */
function clip(value: string, max = 160): string {
	return value.length > max ? `${value.slice(0, max)}…` : value;
}

/** A path with its file name first, so a cut summary hides the folder rather than the name. */
function pathSummary(raw: string): string {
	const name = lastName(raw);
	const folder = raw.replace(/[\\/]+$/, "").slice(0, -name.length - 1);
	return name && folder ? `${name} · ${folder}` : raw;
}

export function domainOf(url: string): string {
	try {
		return new URL(url).hostname.replace(/^www\./, "");
	} catch {
		return "";
	}
}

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

/**
 * The `mcp` proxy tool routes every connector interaction through one tool,
 * so the raw call reads as "mcp {json}". Surface what actually happened
 * instead: which remote tool, connect, search, or auth step.
 */
export function mcpChipView(args: any, details: any): { name: string; summary: string } {
	const a = args && typeof args === "object" ? args : {};
	// A connector by the name the person knows (mcp/room-scope.ts), never its key; one the step doesn't name is "a connector".
	const named = typeof details?.connector === "string" && details.connector ? String(details.connector).slice(0, 160) : "";
	const connector = named || "a connector";
	if (a.tool) {
		// What the call used in the person's words, never the call's raw arguments or the tool's internal name.
		const use = typeof details?.use === "string" && details.use ? details.use : "";
		if (use) return { name: `🔌 ${use}`, summary: "" };
		const words = connectorToolWords(a, details);
		return words ? { name: `🔌 ${words}`, summary: named } : { name: "🔌 Connector tool", summary: named };
	}
	if (a.action === "auth-start" || a.action === "auth-complete") return { name: "🔌 Connector login", summary: connector };
	if (a.connect) return { name: "🔌 Connect", summary: connector };
	if (a.search || a.regex) return { name: "🔌 Search connector tools", summary: `“${String(a.search ?? a.regex ?? "").slice(0, 80)}”${named ? ` in ${named}` : ""}` };
	if (a.describe) return { name: "🔌 Describe tool", summary: typeof details?.about === "string" && details.about ? details.about : "" };
	if (a.server) return { name: "🔌 List connector tools", summary: connector };
	return { name: "🔌 Connector status", summary: "" };
}

/**
 * Human chip labels for the remaining tools, matching the web_search /
 * fetch_url / mcp treatment: an emoji plus what the tool is doing in user
 * terms, never the internal tool name. Running gets the in-flight form, done
 * the finished form, and an error says the step did not happen.
 */
export const GENERIC_TOOL_VIEWS: Record<string, { icon: string; running: string; done: string; failed: string }> = {
	bash: { icon: "⌨️", running: "Running command", done: "Ran command", failed: "Couldn't run command" },
	read: { icon: "📄", running: "Reading file", done: "Read file", failed: "Couldn't read file" },
	write: { icon: "✏️", running: "Writing file", done: "Wrote file", failed: "Couldn't write file" },
	edit: { icon: "✏️", running: "Editing file", done: "Edited file", failed: "Couldn't edit file" },
	ls: { icon: "📁", running: "Listing files", done: "Listed files", failed: "Couldn't list files" },
	find: { icon: "📁", running: "Finding files", done: "Looked for files", failed: "Couldn't look for files" },
	grep: { icon: "🔎", running: "Searching files", done: "Searched files", failed: "Couldn't search files" },
	read_skill: { icon: "🛠️", running: "Reading skill", done: "Read skill", failed: "Couldn't use the skill" },
	// The room's Attachments tools (persistent-room-shelf-tools.ts): a chip reading
	// "Read file" says what happened, where the raw name "read_file" only said
	// which tool did it.
	read_file: { icon: "📄", running: "Reading file", done: "Read file", failed: "Couldn't read file" },
	search_file: { icon: "🔎", running: "Searching file", done: "Searched file", failed: "Couldn't search file" },
	memory_recall: { icon: "🗄️", ...MEMORY_RECALL_STEP },
	[PERSISTENT_ROOM_LEARN_NOW_TOOL_NAME]: { icon: "🗄️", ...LEARN_NOW_STEP },
	[PERSISTENT_ROOM_FORGET_TOOL_NAME]: { icon: "🗄️", ...FORGET_STEP },
	kb_search: { icon: "📚", running: "Searching knowledge base", done: "Searched knowledge base", failed: "Couldn't search knowledge base" },
	artifact_list: { icon: "🗂️", running: "Listing artifacts", done: "Listed artifacts", failed: "Couldn't list artifacts" },
	artifact_read: { icon: "🗂️", running: "Reading artifact", done: "Read artifact", failed: "Couldn't read artifact" },
	artifact_write: { icon: "🗂️", running: "Writing artifact", done: "Wrote artifact", failed: "Couldn't write artifact" },
	artifact_write_html_deck: { icon: "🗂️", running: "Building deck", done: "Built deck", failed: "Couldn't build deck" },
	delegate_task: { icon: "🤝", running: "Handing off", done: "Handed off", failed: "Couldn't hand off" },
};

function genericChipName(name: string, status: ToolChatItem["status"], details?: unknown): string {
	const view = name === PERSISTENT_ROOM_FORGET_TOOL_NAME ? { ...GENERIC_TOOL_VIEWS[name], done: forgetStepDone(details) } : GENERIC_TOOL_VIEWS[name];
	// A stopped call keeps the in-flight verb: it WAS reading the file, and it
	// never got to have read it. The icon and the body say how it ended. A
	// command says Stopped instead (stateLabel): "Running command" read as running.
	if (view) return `${view.icon} ${status === "running" || status === "stopped" ? view.running : status === "error" ? view.failed : view.done}`;
	// Unknown tool: humanize the internal name rather than showing it raw.
	return `🛠️ ${readableToolName(name)}`;
}

export function summariseToolArgs(name: string, args: any): string {
	if (!args || typeof args !== "object") return "";
	if (isCommandStep(name)) return clip(String(args.command ?? ""));
	if (name === "read" || name === "write" || name === "edit" || name === "ls") return clip(pathSummary(String(args.path ?? "")));
	if (name === "find" || name === "grep") return clip([args.pattern, args.path].filter((part) => typeof part === "string" && part.trim()).join(" · "));
	// Attachments tools take a plain shelf filename (`name`), never a path; a search
	// names its query first and the file it was fenced to, when it was.
	if (name === "read_file") return String(args.name ?? "").slice(0, 160);
	if (name === "search_file") {
		const query = String(args.query ?? "");
		const file = typeof args.name === "string" && args.name.trim() ? ` · ${args.name.trim()}` : "";
		return `${query}${file}`.slice(0, 160);
	}
	if (name === "memory_recall") {
		const query = String(args.query ?? "").trim();
		const topic = typeof args.topic === "string" && args.topic.trim() ? args.topic.trim() : "";
		return (query && topic ? `${query} · ${topic}` : query || topic).slice(0, 160);
	}
	if (name === "fetch_url") return String(args.url ?? "").slice(0, 160);
	// A hand-off names its specialist; a name that is none stays as the room wrote it.
	if (name === "delegate_task") return SPECIALIST_TEMPLATE_LABELS[String(args.template ?? "")] ?? String(args.template ?? "").slice(0, 160);
	if (name === "web_search") return String(args.query ?? "").slice(0, 160);
	if (name.startsWith("kb_")) {
		const vault = args.vault ? `${args.vault}` : "default knowledge base";
		const p = args.path ? ` · ${args.path}` : "";
		const q = args.query ? ` · ${args.query}` : "";
		return `${vault}${p}${q}`.slice(0, 160);
	}
	// Unknown tool: surface the most telling argument value instead of raw JSON.
	for (const key of ["query", "path", "url", "name", "title", "id"]) {
		if (typeof args[key] === "string" && args[key].trim()) return args[key].trim().slice(0, 160);
	}
	const firstString = Object.values(args).find((value) => typeof value === "string" && value.trim());
	if (typeof firstString === "string") return firstString.trim().slice(0, 160);
	try {
		const s = JSON.stringify(args);
		return s.length > 160 ? s.slice(0, 157) + "…" : s;
	} catch {
		return "";
	}
}

const MARKDOWN_FILE = /\.(?:md|markdown|mdx)$/i;
const FRONT_MATTER = /^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/;

/** Only a Markdown document renders as one: a .md file read, or a page read as Markdown. Everything else is shown as written. */
export function isMarkdownResult(item: ToolChatItem): boolean {
	if (item.status !== "done") return false;
	if (item.name === "read" || item.name === "read_file") return MARKDOWN_FILE.test(String(item.args?.path ?? item.args?.name ?? ""));
	return item.name === "fetch_url" && item.details?.format === "markdown";
}

/** What a finished write or edit did, in the person's words; the model keeps the tool's own text. */
function plainDoneLine(item: ToolChatItem): string | null {
	if (item.status !== "done" || !item.result) return null;
	if (item.name === PERSISTENT_ROOM_FORGET_TOOL_NAME) return forgetStepLine(item.details);
	const path = String(item.args?.path ?? "");
	const name = lastName(path) || path;
	if (item.name === "write" && /^Successfully wrote \d+ bytes to /.test(item.result)) return `Saved ${name}.`;
	const edits = item.name === "edit" ? /^Successfully replaced (\d+) block\(s\) in /.exec(item.result) : null;
	if (edits) return Number(edits[1]) === 1 ? `Changed ${name}.` : `Changed ${edits[1]} places in ${name}.`;
	return null;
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

/** What a queued bubble's buttons do, by the message's id. */
export interface QueuedBubbleActions {
	/** Stops the answer at the words on screen and sends the queued messages; a held message goes on its own (a not-sent one's Try again). */
	onSendNow: (id: string) => void;
	/** The message's words into the box: a queued one leaves the queue, a held one stays held until the box's Send replaces it. */
	onEdit: (id: string) => void;
	onRemove: (id: string) => void;
}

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
export const QueuedBubbles = memo(function QueuedBubbles({ messages, actions, boxHolds, heldWaits = false, heldStays = false }: { messages: ReadonlyArray<QueuedBubble>; actions: QueuedBubbleActions; boxHolds: boolean; heldWaits?: boolean; heldStays?: boolean }) {
	const mac = isMacPlatform();
	return (
		<div className="queued-messages">
			{messages.map((message) => {
				const chord = message.chord && !boxHolds;
				return (
					<div key={message.id} className="bubble-row user queued" data-queued-id={message.id} data-held={message.held || undefined} data-not-sent={message.notSent || undefined}>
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
												<kbd>{mac ? "\u2318" : "Ctrl"}</kbd>
												<kbd>{"\u21b5"}</kbd>
											</span>
										)}
									</button>
								)}
							</div>
						</div>
					</div>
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
					return <BubbleEditor key={message.id} text={kept?.id === message.id ? kept.text : message.text} was={message.text} onDraft={(text) => actions.onDraft({ id: message.id, text, was: message.text })} onCancel={() => { actions.onDraft(null); setEditing(null); }} onSend={(text) => { if (!actions.onEdit(message.id, text)) return; actions.onDraft(null); setEditing(null); }} />;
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
	return new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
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
				{asOf && <span className="hx-asof">memory updated · {asOf}</span>}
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
function AskedExchange({ id, room, question, answer, asking = false, end, onStop, onAskAgain, onRemove, removeLabel = "Remove" }: { id: string; room: string | null; question: string; answer: string; asking?: boolean; end?: AskedEnd; onStop?: () => void; onAskAgain?: () => void; onRemove?: () => void; removeLabel?: string }) {
	const waiting = asking && !answer;
	const name = room ?? ANOTHER_ROOM;
	return (
		<>
			<div className="bubble-row user">
				<div className="bubble-col user">
					<div className="bubble user">{room !== null && <><span className="asked-name">@{room}</span> </>}{question}</div>
				</div>
			</div>
			<div className="asked-answer">
				<div className="asked-room">
					<span className={waiting ? "is-asking" : undefined}>{waiting ? `Asking ${name}` : name}</span>
					{asking && onStop && <button type="button" onClick={onStop}>Stop</button>}
				</div>
				{answer && <Message item={{ kind: "assistant", id, text: answer, streaming: asking }} />}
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
export function AskedRoom({ id, room, question, answer, end, onStop, onAskAgain, onRemove }: { id: string; room: string | null; question: string; answer: string; end?: AskedEnd; onStop: () => void; onAskAgain: () => void; onRemove: () => void }) {
	return <AskedExchange id={id} room={room} question={question} answer={answer} asking={!end} end={end} onStop={onStop} onAskAgain={onAskAgain} onRemove={onRemove} />;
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
	return <>{exchanges.map((exchange, index) => <AskedExchange key={index} id={`${item.id} ${index}`} room={item.targetDisplayName} question={exchange.question} answer={exchange.answer} {...(late && index === last ? { end: { line: STOPPED_LATE_LINE, again: false }, onRemove: late, removeLabel: REMOVE_FROM_CONVERSATION } : {})} />)}</>;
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
				<span className="consult-sub">consulted from this room{stacked ? ` · ${exchanges.length} exchanges` : ""}</span>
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
				<span className="meta">from {item.targetDisplayName}'s memory{footerDate ? ` · ${footerDate}` : ""}</span>
			</div>
		</div>
	);
}

/** "8 Jul 2026" from an ISO-8601 string — the provenance date on the task thread item. */
function formatTaskDate(iso: string): string {
	const ms = Date.parse(iso);
	if (!Number.isFinite(ms)) return "";
	return new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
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
	if (isSvgArtifact(artifact.extension)) {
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

/** How long a command has run, once it is long enough to wonder: "7 s", "1 min 5 s". */
export function runningForText(ms: number): string {
	const seconds = Math.floor(ms / 1000);
	if (seconds < 3) return "";
	return seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
}

// Counted from when the step began, so a reload counts on; a step with no
// start time counts from when its card appeared.
function RunningFor({ since }: { since?: number }) {
	const [shownAt] = useState(() => Date.now());
	const [now, setNow] = useState(shownAt);
	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(timer);
	}, []);
	const text = runningForText(now - (since ?? shownAt));
	return text ? <span className="chip-running-for">{text}</span> : null;
}

// The connector adapter's codes for a connection that failed, and for a connector tool that is not there;
// any other failed connector step keeps its own name.
const CONNECTION_FAILURES = new Set(["connect_failed", "server_not_connected", "server_backoff", "not_connected"]);
const MISSING_CONNECTOR_TOOLS = new Set(["tool_not_found", "tool_not_found_after_reconnect"]);

/**
 * The label of a step that did not run, was stopped, or failed for a reason
 * its verb would hide: the state, then what the step was about ("Not run ·
 * rm notes.txt", "No such tool · create_issue"). Null for a step whose label
 * is its verb. `summary` is the step's own summary. `labelOnly`: the label is
 * the whole fact, so the step has nothing to open.
 */
function stateLabel(item: ToolChatItem, summary: string): { name: string; summary: string; labelOnly?: true } | null {
	if (isCommandStep(item.name) && item.status === "stopped") return { name: "⌨️ Stopped", summary };
	if (item.status !== "error") return null;
	const missing = missingToolName(item.result);
	if (missing) return { name: `${GENERIC_TOOL_VIEWS[item.name]?.icon ?? "🛠️"} No such tool`, summary: readableToolName(missing), labelOnly: true };
	if (isCommandStep(item.name) && (commandDeclined(item.result) || nobodyToApprove(item.result) || stoppedBeforeAsking(item.result) || stoppedBeforeAnswer(item.result))) return { name: "⌨️ Not run", summary };
	if (item.name === "delegate_task" && (nobodyToApprove(item.result) || stoppedBeforeAsking(item.result) || stoppedBeforeAnswer(item.result))) return { name: "🤝 Not handed off", summary };
	if (item.name === "mcp") {
		const args = item.args && typeof item.args === "object" ? item.args : {};
		const error = String(item.details?.error ?? "");
		// By the name the person knows, as mcpChipView does; never the connector's key.
		const connector = typeof item.details?.connector === "string" && item.details.connector ? String(item.details.connector).slice(0, 160) : "a connector";
		if (error === "auth_required") return { name: "🔌 Needs sign-in", summary: connector };
		if (CONNECTION_FAILURES.has(error)) return { name: "🔌 Couldn't connect", summary: connector };
		if (MISSING_CONNECTOR_TOOLS.has(error)) return { name: "🔌 No such tool", summary: String(args.tool ?? args.describe ?? item.details?.requestedTool ?? "").slice(0, 160), labelOnly: true };
	}
	return null;
}

/** What a step's mark means, in words for a screen reader: the mark itself is hidden from it. */
function stateWord(status: ToolChatItem["status"], refused: boolean): string {
	return refused ? "Refused" : status === "error" ? "Failed" : status === "stopped" ? "Stopped" : status === "done" ? "Done" : "";
}

/** The label of a step another window took over: it goes on there. */
function elsewhereLabel(name: string): string {
	return `${GENERIC_TOOL_VIEWS[name]?.icon ?? "🛠️"} Continued in another window`;
}

/**
 * The single collapsed tool chip. Rendered standalone for every tool call, and
 * nested (unchanged) inside a ToolBundle for consecutive web_search/fetch_url
 * runs. `saidOnCard`: the card beside a declined command already says so.
 * `elsewhere`: another window took the room, so a running step goes on there;
 * such a step is never saved by this window, so it is shown here only.
 */
function ToolChip({ item: shown, saidOnCard = false, elsewhere = false }: { item: ToolChatItem; saidOnCard?: boolean; elsewhere?: boolean }) {
	// A command ended by Stop comes back as an error; the person stopped it, so it reads as stopped.
	const item: ToolChatItem = isCommandStep(shown.name) && shown.status === "error" && commandAborted(shown.result) ? { ...shown, status: "stopped", result: undefined } : shown;
	// Read through the hook, so a card shown before the server answered takes its words once it does.
	const { sharedServer, remote } = useRemoteClientContext();
	const settingsReadOnly = useRoomReadOnly();
	const failed = item.status === "error";
	// A refusal (the app's rules, the room's settings or the person kept the step from running) looks calm; a failure stays red.
	const outcome = failed && typeof item.result === "string" ? stepOutcome(item.result, item, sharedServer, remote, settingsReadOnly) : null;
	const refused = outcome?.refused === true;
	const summary = summariseToolArgs(item.name, item.args);
	const goesOnElsewhere = elsewhere && item.status === "running";
	const icon = goesOnElsewhere ? "↗" : item.status === "running" ? "…" : refused ? "⊘" : failed ? "✗" : item.status === "stopped" ? "■" : "✓";
	// fetch_url reads as a source: show the page title + domain (from the
	// result details) instead of the raw tool name and URL argument.
	const isFetchUrl = item.name === "fetch_url";
	const fetchUrl = isFetchUrl ? String(item.details?.finalUrl ?? item.args?.url ?? "") : "";
	const fetchDomain = fetchUrl ? domainOf(fetchUrl) : "";
	const mcpView = item.name === "mcp" ? mcpChipView(item.args, item.details) : null;
	// web_search reads as a lookup: show the query itself, not the tool name.
	const isWebSearch = item.name === "web_search";
	const searchQuery = isWebSearch ? String(item.args?.query ?? "").slice(0, 160) : "";
	const state = goesOnElsewhere ? { name: elsewhereLabel(item.name), summary: mcpView ? mcpView.summary : summary } : stateLabel(item, mcpView ? mcpView.summary : summary);
	const chipName = state
		? state.name
		: isFetchUrl
			? (failed ? "🌐 Couldn't read page" : `🌐 ${String(item.details?.title || "Fetch URL")}`)
			: isWebSearch
				? (failed ? "🔍 Couldn't search the web" : `🔍 ${searchQuery || "Web search"}`)
				: mcpView ? mcpView.name : genericChipName(item.name, item.status, item.details);
	const chipSummary = state ? state.summary : isFetchUrl ? fetchDomain || summary : isWebSearch ? (failed ? searchQuery : "") : mcpView ? mcpView.summary : summary;
	// One line in the person's words: why a failed step did not work (written for the model, which keeps it), or what a write or an edit did.
	const plainLine = outcome?.line ?? plainDoneLine(item);
	// Nothing to open: "You declined this command." stands on the card beside it, or the label already says there is no such tool.
	const labelOnly = state?.labelOnly === true || (saidOnCard && failed && commandDeclined(item.result));
	const word = goesOnElsewhere ? "Continued in another window" : stateWord(item.status, refused);
	const head = (
		<>
			<span className="icon" aria-hidden="true">{icon}</span>
			{word && <span className="sr-only">{word}</span>}
			<span className="name">{chipName}</span>
			{state && chipSummary && <span className="sep" aria-hidden="true">·</span>}
			{/* A command cut at 160 characters, with nothing to open, can still be read in full. */}
			{chipSummary && <span className="summary" title={labelOnly && isCommandStep(item.name) ? String(item.args?.command ?? "") || undefined : undefined}>{chipSummary}</span>}
			{!goesOnElsewhere && item.status === "running" && isCommandStep(item.name) && <RunningFor since={item.startedAt} />}
			{item.status === "running" && !goesOnElsewhere && <span className="spinner" />}
		</>
	);
	const look = `tool-chip ${goesOnElsewhere ? "elsewhere" : refused ? "refused" : item.status}`;
	if (labelOnly) {
		return (
			<div className={look}>
				<div className="chip-head">{head}</div>
			</div>
		);
	}
	return (
		<details className={look}>
			<summary>{head}</summary>
			<div className="chip-body">
				{item.result && item.status !== "running" ? (
					plainLine ? (
						<div className="chip-line">{plainLine}</div>
					) : (
						<div className="chip-result">
							<span className="label">{failed ? "Error" : "Result"}</span>
							<ResultBody markdown={isMarkdownResult(item)} text={item.name === "memory_recall" ? memoryRecallDisplayText(item.result) : item.result} />
						</div>
					)
				) : (
					<div className="chip-empty">
						{goesOnElsewhere ? "It goes on in the window that has the room now." : item.status === "running" ? (item.details?.pythonWait === "preparing" ? PYTHON_WAIT_LINE : "Working…") : item.status === "stopped" ? "Stopped before it finished." : "No output."}
					</div>
				)}
			</div>
		</details>
	);
}

/**
 * One transcript line for a run of consecutive web_search or fetch_url calls
 * (the transcript groups runs of length ≥ 2; single calls render the plain
 * chip). The line speaks in outcomes, not call counts: search rests as
 * "Searched the web", fetches count the pages actually read. Failures stay
 * quiet while anything succeeded (a muted "· N failed" footnote); the line
 * only goes red when every call in the run failed, and reads as a refusal
 * when every one of them was refused. While a call is in flight
 * the line shows the in-progress label plus the current query/domain as a
 * muted swapping tail. Expanded, the individual chips nest unchanged — each
 * still opens to its result body.
 */
export function ToolBundle({ items, elsewhere = false }: { items: ToolChatItem[]; elsewhere?: boolean }) {
	const isSearch = items[0]?.name === "web_search";
	const succeeded = items.filter((call) => call.status === "done").length;
	const failed = items.filter((call) => call.status === "error").length;
	const running = items.find((call) => call.status === "running");
	// Another window took the room: the run goes on there.
	const goesOnElsewhere = elsewhere && !!running;
	const active = goesOnElsewhere ? undefined : running;
	const stopped = items.filter((call) => call.status === "stopped").length;
	const allFailed = !active && succeeded === 0 && failed > 0;
	// Stopped only speaks for the whole bundle when nothing in it got anywhere;
	// a run that read three pages before Stop still says it read three.
	const allStopped = !active && succeeded === 0 && failed === 0 && stopped > 0;
	// Every call that did not work was refused (web search switched off, say): the run reads as a refusal, as each call does.
	const refused = items.filter((call) => call.status === "error" && typeof call.result === "string" && stepOutcome(call.result, call)?.refused).length;
	const allRefused = allFailed && refused === failed;
	const status = goesOnElsewhere ? "elsewhere" : active ? "running" : allStopped ? "stopped" : allRefused ? "refused" : allFailed ? "error" : "done";
	const icon = goesOnElsewhere ? "↗" : active ? "…" : allStopped ? "■" : allRefused ? "⊘" : allFailed ? "✗" : "✓";
	const word = goesOnElsewhere ? "Continued in another window" : active ? "" : allStopped ? "Stopped" : allRefused ? "Refused" : allFailed ? "Failed" : "Done";
	const label = goesOnElsewhere
		? elsewhereLabel(running.name)
		: active
		? (isSearch ? "🔍 Searching the web" : "🌐 Reading pages")
		: allStopped
			? (isSearch ? "🔍 Web search stopped" : "🌐 Stopped reading pages")
			: allFailed
				? (isSearch ? (allRefused ? "🔍 Couldn't search the web" : "🔍 Web search failed") : "🌐 Couldn't read the pages")
				: isSearch
					? "🔍 Searched the web"
					: `🌐 Read ${succeeded} ${succeeded === 1 ? "page" : "pages"}`;
	// The swapping tail: whatever the in-flight call is looking at right now.
	const tail = active
		? isSearch
			? String(active.args?.query ?? "").slice(0, 160)
			: domainOf(String(active.args?.url ?? "")) || String(active.args?.url ?? "").slice(0, 160)
		: "";
	return (
		<div className="bubble-row">
			<details className={`tool-chip tool-bundle ${status}`}>
				<summary>
					<span className="icon" aria-hidden="true">{icon}</span>
					{word && <span className="sr-only">{word}</span>}
					<span className="name">{label}</span>
					{!active && !allFailed && failed > 0 && <span className="bundle-failed">· {failed} failed</span>}
					{!active && !allStopped && stopped > 0 && <span className="bundle-failed">· {stopped} stopped</span>}
					{tail && <span className="summary">{tail}</span>}
					{status === "running" && <span className="spinner" />}
				</summary>
				<div className="bundle-body">
					{items.map((call) => (
						<ToolChip key={call.id} item={call} elsewhere={elsewhere} />
					))}
				</div>
			</details>
		</div>
	);
}

/** The two tools whose consecutive runs collapse into one bundle line. */
export function isBundleableToolItem(item: ChatItem): item is ToolChatItem {
	return item.kind === "tool" && (item.name === "web_search" || item.name === "fetch_url");
}

export interface MessageAttachmentAccess {
	/**
	 * Open this shelf file in the right-pane viewer: the same act as clicking its Attachments row. `fromRoom` is the
	 * room a picture's address names: a file opens only from the open room, or from the room a linked room reads.
	 */
	onOpen: (name: string, fromRoom?: string) => void;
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
	/** Opens a file an answer made in the room's folder, beside the chat; none on another device. */
	onOpenFolderFile?: (path: string) => Promise<void>;
}

// The extensions the viewer renders inline as a picture (ArtifactViewer.tsx):
// only these get a thumbnail in the bubble; every other file stays a chip.
const THUMBNAIL_EXTENSIONS = new Set([".svg", ".png", ".jpg", ".jpeg", ".gif", ".webp"]);

// The picture an image attachment rode in with, above its chip, opening the
// viewer like the chip does. A broken image (the bytes were never a picture,
// or the route refused them) hides itself and leaves the chip as the record.
function UserAttachmentThumb({ name, src, onOpen }: { name: string; src: string; onOpen: () => void }) {
	const [broken, setBroken] = useState(false);
	if (broken) return null;
	return (
		<ImageActions src={src} name={name}>
			<button type="button" className="user-attachment-thumb" title={`${name} — open`} onClick={onOpen}>
				<img className="user-attachment-thumb-img" src={src} alt={name} loading="lazy" onError={() => setBroken(true)} />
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

// When the message was written, in the action row under it: a relative label
// ("5 minutes ago") that is revealed with the row on hover, the full date and
// time as its tooltip. No timer per message: the label is computed from the
// clock at render, and the row's mouseenter forces a render, so every hover
// reads fresh. Rendered only for items that carry a `ts` — items from before
// the field existed show no time rather than a wrong one.
export function MessageTime({ ts }: { ts: number }) {
	return (
		<time className="message-time" dateTime={new Date(ts).toISOString()} title={formatAbsoluteTime(ts)}>
			{formatRelativeTime(ts, Date.now())}
		</time>
	);
}

type SystemChatItem = Extract<ChatItem, { kind: "system" }>;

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
	const buttons = decided && { ...decided, tryAgain: decided.tryAgain && !item.messageHeld, chooseModel: decided.chooseModel && actions!.choosesModel, replaceKey: decided.replaceKey && Boolean(item.provider), reviewMemory: decided.reviewMemory && actions!.reviewsMemory };
	// Someone who can only chat can neither shrink memory nor choose another model: a too-full conversation's way on says who can, newest or not.
	const overflowWay = settingsReadOnly && item.failure === "overflow" ? item.parts?.wayOn : undefined;
	const parts = failureLineParts(item);
	const shown = overflowWay ? { ...parts, rest: parts.rest.replace(overflowWay, ROOM_OVERFLOW_READ_ONLY_LINE) } : parts;
	// Someone who can only chat reads who can choose another model, where the line would send them to its settings.
	const othersChoose = decided?.chooseModel && !actions!.choosesModel ? ROOM_MODEL_READ_ONLY_LINE : undefined;
	const [cause, rest] = buttons ? [failureLineWords(shown.cause, buttons, othersChoose), failureLineWords(shown.rest, buttons, othersChoose)] : [shown.cause, shown.rest];
	const toggle = details ? (
		<button type="button" className="failure-details-toggle" aria-expanded={open} aria-controls={saidId} onClick={() => setOpen((value) => !value)}>
			{open ? "Hide details" : "Show details"}
		</button>
	) : null;
	const said = details ? (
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
				{(anyButton || toggle) && (
					<div className="failure-actions">
						{buttons?.tryAgain && <button type="button" className="rs-btn rs-btn-sm" disabled={actions?.tryAgainUnavailable} onClick={() => actions?.onTryAgain(saved)}>Try again</button>}
						{buttons?.reviewMemory && <button type="button" className="rs-btn rs-btn-sm" onClick={() => actions?.onReviewMemory()}>Review memory</button>}
						{buttons?.chooseModel && <button type="button" className="rs-btn rs-btn-sm" onClick={() => actions?.onChooseModel()}>Choose another model</button>}
						{buttons?.replaceKey && <button type="button" className="rs-btn rs-btn-sm" onClick={() => actions?.onReplaceKey(item.provider ?? "")}>Replace key</button>}
						{buttons?.aiSetup && <button type="button" className="rs-btn rs-btn-sm" onClick={() => actions?.onOpenAiSetup(item.provider ?? "")}>Open AI models</button>}
						{toggle}
					</div>
				)}
				{said}
			</div>
		</div>
	);
}

/**
 * The newest message, edited where it stands: its bubble becomes a box with
 * Cancel and Send. Esc cancels and Enter sends, as in the message box; Send
 * waits for a change.
 */
/**
 * `onDraft`: told each change to the words, for a caller that keeps them when the editor must close. `was`: the
 * message's own words, when the editor opens again on words typed earlier (`text`): Send needs a change from those.
 */
export function BubbleEditor({ text, was = text, onCancel, onSend, onDraft }: { text: string; was?: string; onCancel: () => void; onSend: (text: string) => void; onDraft?: (text: string) => void }) {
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
	const changed = draft.trim() !== "" && draft.trim() !== was.trim();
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
							if (changed) onSend(draft.trim());
						}
					}}
				/>
				<div className="bubble-edit-actions">
					<button type="button" className="rs-btn rs-btn-sm" onClick={onCancel}>Cancel</button>
					<button type="button" className="rs-btn rs-btn-primary rs-btn-sm" disabled={!changed} onClick={() => onSend(draft.trim())}>Send</button>
				</div>
			</div>
		</div>
	);
}

/**
 * `copyText` is set by the transcript on exactly one assistant item per reply
 * (see reply-copy.ts): the whole reply's text, ready to copy. Absent on every
 * other assistant item, which then shows no copy button. `copyTs` rides with
 * it: when the reply began, shown next to the button. `saidOnCard` marks a
 * declined command whose card already says so (declinesSaidOnCards in
 * Approval.tsx). `newestFailure`: this failure line is the newest one, so
 * it is drawn in full, with `failureActions` for its buttons. Plain
 * primitives keep the memo working.
 */
/**
 * `drawnAtOnce`: an answer a reconnect's replay drew in one paint: the blocks
 * it shows then do not fade in, and the ones that come after them do.
 * `elsewhere`: another window took the room, so a running step goes on there.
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
function MessageImpl({ item: saved, madeFiles, attachmentAccess, copyText, copyTs, saidOnCard, newestFailure, failureActions, drawnAtOnce, elsewhere, followed, stopToldBelow, stopMarkedAbove, answerShown, onEdit, editHint, sender, sendToTeam, deletable }: { item: ChatItem; madeFiles?: readonly AnswerFile[]; attachmentAccess?: MessageAttachmentAccess; copyText?: string; copyTs?: number; saidOnCard?: boolean; newestFailure?: boolean; failureActions?: FailureLineActions; drawnAtOnce?: boolean; elsewhere?: boolean; followed?: boolean; stopToldBelow?: boolean; stopMarkedAbove?: boolean; answerShown?: boolean; onEdit?: (id: string) => void; editHint?: boolean; sender?: MessageSender; sendToTeam?: { readonly label: string; readonly onSend: (answerId: string) => void }; deletable?: boolean }) {
	const deleteFrom = useContext(DeleteFromHere);
	const holder = useContext(DeleteHolder);
	// Bumped on every hover of the row so the relative time is recomputed.
	const [, refreshTime] = useReducer((n: number) => n + 1, 0);
	const markdownRef = useRef<HTMLDivElement>(null);
	// Before the paint, so a block the replay drew never starts its fade.
	useLayoutEffect(() => {
		if (!drawnAtOnce) return;
		for (const block of markdownRef.current?.children ?? []) block.setAttribute("data-drawn-at-once", "");
	}, [drawnAtOnce]);
	const item: ChatItem = followed && (saved.kind === "system" || saved.kind === "assistant") ? { ...saved, text: withoutSendAgain(saved.text) } : saved;
	if (item.kind === "system") {
		// Keyed by whether it is the newest, so a line that folds closes its Details.
		// Another person's failed turn: the plain mark under the part of its answer this page saw, with nothing to do, or nothing.
		if (item.level === "error" && item.forOthers) return answerShown ? <div className="bubble-row"><div className="answer-stop-line">{turnEndedLine("failed")}</div></div> : null;
		if (item.level === "error") return <FailureLine key={newestFailure ? "newest" : "folded"} item={item} newest={newestFailure === true} actions={failureActions} />;
		// This person's own stop, as the room's line keeps it: the answer's mark, where the answer shows none of its own.
		if (item.stopMine) return stopMarkedAbove ? null : <div className="bubble-row"><div className="answer-stop-line">{STOPPED_LINE}</div></div>;
		// Stop before any words: the answer's muted line stands alone.
		if (isStopLine(item.text)) return stopToldBelow ? null : <div className="bubble-row"><div className="answer-stop-line">{answerStopNote(item.text).stopLine}</div></div>;
		return (
			<div className="system-line">
				<span className="system-line-text">{item.text}</span>
			</div>
		);
	}
	if (item.kind === "tool") {
		return (
			<div className="bubble-row">
				<ToolChip item={item} saidOnCard={saidOnCard} elsewhere={elsewhere} />
			</div>
		);
	}

	const isUser = item.kind === "user";
	// Stop's note ends the answer's text as saved; it is drawn as the answer's own muted line.
	const { answer: assistantText, stopLine: ownStopLine } = isUser ? { answer: "", stopLine: null } : answerStopNote(String((item as any).text ?? ""));
	// A room's line below says who stopped it: the answer draws no mark of its own.
	const stopLine = stopToldBelow ? null : ownStopLine;
	const assistantStreaming = !isUser && Boolean((item as any).streaming);
	const userTs = isUser && typeof item.ts === "number" && Number.isFinite(item.ts) ? item.ts : undefined;
	const replyTs = !isUser && typeof copyTs === "number" && Number.isFinite(copyTs) ? copyTs : undefined;
	const attachmentGone = (name: string) => (attachmentAccess?.existingNames ? !attachmentAccess.existingNames.has(name) : false);
	// Thumbnails only for pictures known to be on the shelf: a deleted file
	// has nothing to show (its muted chip already says so), and until the
	// shelf listing is in nothing is requested, so a room opening does not
	// fire a request per old image only to hide the ones that are gone.
	const thumbnails = item.kind === "user" && attachmentAccess?.fileUrl && attachmentAccess.existingNames
		? (item.attachments ?? []).filter((attachment) => THUMBNAIL_EXTENSIONS.has(attachment.extension.toLowerCase()) && !attachmentGone(attachment.name))
		: [];
	// A picture shown as a thumbnail is not repeated as a chip (the picture is
	// the record); documents keep their chip, and so does a picture since
	// deleted, whose muted chip is all that is left of it.
	const thumbnailNames = new Set(thumbnails.map((attachment) => attachment.name));
	const chipAttachments = (item.kind === "user" ? item.attachments ?? [] : []).filter((attachment) => !thumbnailNames.has(attachment.name));
	// Another person's message sits on the left under their name, your own on the right with none.
	const other = sender && sender.is !== "you" ? sender : undefined;
	const side = isUser ? (other ? "user others" : "user") : "";
	return (
		<div className={`bubble-row ${side}`} onMouseEnter={refreshTime}>
			<div className={`bubble-col ${side}`}>
				{isUser && other && senderWords(other) !== null && <div className="bubble-sender">{senderWords(other)}</div>}
				<div className={`bubble ${isUser ? "user" : ""}`}>
					{isUser ? (
						<>
							{item.text && <UserMessageText text={item.text} />}
							{/* Attachment chips (files UI slice): the file rode with THIS
							    message — same chip grammar as task artifacts. The chip
							    opens the file in the viewer (taste pass), exactly as its
							    Attachments row does: a chip that names a file the room can read
							    but the user cannot click was the odd one out. A file since
							    deleted renders muted and inert — the chip stays as the
							    honest record that it rode with this message. */}
							{thumbnails.length > 0 && (
								<div className="user-attachment-thumbs">
									{thumbnails.map((attachment) => (
										<UserAttachmentThumb
											key={attachment.name}
											name={attachment.name}
											src={attachmentAccess!.fileUrl!(attachment.name)}
											onOpen={() => attachmentAccess!.onOpen(attachment.name)}
										/>
									))}
								</div>
							)}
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
													<FileGlyph name={attachment.name} />
													<span className="task-file-name">{attachment.name}</span>
												</span>
											);
										}
										return (
											<button
												key={attachment.name}
												type="button"
												className="task-file-chip user-attachment-chip openable"
												title={`${attachment.name} — open`}
												onClick={() => attachmentAccess!.onOpen(attachment.name)}
											>
												<FileGlyph name={attachment.name} />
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
							<MarkdownRenderer answer streaming={assistantStreaming} onOpenRoomFile={attachmentAccess?.onOpen}>{assistantText || (assistantStreaming ? "…" : "")}</MarkdownRenderer>
						</div>
					)}
				</div>
				{stopLine && <div className="answer-stop-line">{stopLine}</div>}
				{madeFiles && <MadeFiles files={madeFiles} access={attachmentAccess} />}
				{/* Action row under the bubble. A person's sits on its bubble's side,
				    revealed on hover: under your own, the time before the buttons;
				    under another person's, the button before the time, as under a
				    reply. A reply's sits under its last segment (one per reply, once
				    it has settled), the button revealed while the pointer or the
				    keyboard is on any part of the reply (12-messages.css) and its
				    start time on hover. */}
				{isUser
					? other ? (
						item.text && (
							<div className={`message-actions ${side}`}>
								<CopyButton text={item.text} className="message-copy-user" />
								{userTs !== undefined && <MessageTime ts={userTs} />}
							</div>
						)
					) : (
						// A message with only files has no words to copy or edit, and is deleted as any other.
						(item.text || (deleteFrom && deletable)) && (
							<div className={`message-actions ${side}`}>
								{userTs !== undefined && <MessageTime ts={userTs} />}
								{item.text && <CopyButton text={item.text} className="message-copy-user" />}
								{item.text && onEdit && <button type="button" className="message-edit-user" title="Edit" aria-label="Edit" onClick={() => onEdit(item.id)}><PencilIcon size={15} /></button>}
								{item.text && editHint && <span className="message-edit-hint">{SHARED_ROOM_EDIT_WORDS.hint}</span>}
								{deleteFrom && deletable && <button type="button" className="message-edit-user" title="Delete…" aria-label="Delete" onClick={() => deleteFrom(item.id, holder)}><TrashIcon size={15} /></button>}
							</div>
						)
					)
					: copyText && (
						<div className="message-actions assistant">
							<CopyButton text={copyText} className="message-copy-assistant" copy={copyAnswer} />
							{sendToTeam && <button type="button" className="message-send-to-team" onClick={() => sendToTeam.onSend(item.id)}>{sendToTeam.label}</button>}
							{replyTs !== undefined && <MessageTime ts={replyTs} />}
						</div>
					)}
			</div>
		</div>
	);
}

export const Message = memo(MessageImpl);
