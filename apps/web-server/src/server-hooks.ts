// Hooks a shared-server entry file registers before it starts this server.
//
// The desktop app and the launcher start index.ts directly and register
// nothing, so every hook stays empty and the server behaves exactly as
// without them. An entry that registers must do so before it imports
// index.ts: index.ts reads the hooks once, while it loads.
//
// This file holds only the slots and the flag, and passes on the close code
// the page reads (RECONNECT_QUIETLY_CLOSE_CODE, close-codes.ts). Shared code
// never imports an entry file: a release packs the server by following imports.
import type { FastifyInstance, FastifyReply, FastifyRequest, FastifyServerOptions } from "fastify";

import type { RoomNoteForModel } from "./cut-answer-note.js";
import type { RoomSharing } from "./shared-room-label.js";
import type { UsageKind } from "./usage-log.js";

export { RECONNECT_QUIETLY_CLOSE_CODE } from "./close-codes.js";

export type EdgeTools = {
	// True when the candidate is the server's token. The token itself is never handed out.
	readonly tokenMatches: (candidate: string) => boolean;
};

type RoomRefusal = { readonly code: string; readonly message: string };

// The liveSessionJoins slot's answer for one joining page.
export type LiveSessionJoin = "admit" | (RoomRefusal & { readonly close: { readonly code: number; readonly reason: string } });

// What a conversation save would do, for the threadSaveRule slot: start a new
// conversation, make its conversation the room's open one (`movesPointer`),
// while the room has one open or none.
export type ThreadSaveFacts = { readonly createsConversation: boolean; readonly movesPointer: boolean; readonly roomHasOpenConversation: boolean };

// The threadSaveRule slot's answer: a refusal the save answers with, or whether
// the saver may only add to the conversation.
export type ThreadSaveRule = { readonly refused: { readonly status: number; readonly code: string; readonly error: string } } | { readonly addOnly: boolean };

// A live connection as the connectionOpened slot gets it: its socket.
export type LiveConnection = {
	// Sends a close frame with this code and reason; the connection ends once
	// the other side answers it.
	close(code: number, reason: string): void;
	// Ends the connection at once, without a close frame.
	terminate(): void;
	// Hands an event to the connection's listeners: "message" for each frame
	// it receives, until it has closed.
	emit(event: string | symbol, ...args: unknown[]): boolean;
	// Sends a ping frame; the other side's answer arrives as "pong".
	ping(): void;
	// Sends one text frame.
	send(data: string): void;
	on(event: "pong", listener: () => void): unknown;
};

// A Forget that landed, or a room deleted for good: ids and a time, never words.
// A room's deletion also carries the room's createdAt, read from its agent.json
// before the folder went; absent when that file holds none or cannot be read.
// A held message's deletion (`held`) names it by its id and its writer, whose space
// and person go together: one held before writers were kept names none.
export type DeletionLanded =
	| { readonly kind: "forget"; readonly roomId: string; readonly conversationId: string; readonly at: string }
	| { readonly kind: "room"; readonly roomId: string; readonly createdAt?: number; readonly at: string }
	| { readonly kind: "held"; readonly roomId: string; readonly held: string; readonly writer?: { readonly space: string; readonly person: string }; readonly at: string };

// A stored value's codec: seal gives a value as stored for its place (the
// file, the entry, the field and, for a connector's token or header, its
// address's origin); open gives it back, and throws for a value stored for
// another place, with another key, or not sealed at all.
export type StoredValueCodec = {
	readonly seal: (value: string, place: readonly string[]) => string;
	readonly open: (stored: string, place: readonly string[]) => string;
};

// A room's notes waiting for its running answer, as the edition keeps them (waitingNotes below): read (undefined when
// they can't be) and dropped by id. Here beside its slot, so this file imports nothing of the room's code.
export type WaitingNotesNow = { read(): readonly unknown[] | undefined; drop(ids: readonly string[]): void };

// The logger's options as server-app.ts gives them to the framework.
export type LoggerOptions = Exclude<FastifyServerOptions["logger"], boolean | undefined>;

export type ServerHooks = {
	// The folder the web page is served from, given the app root; without it,
	// apps/web-ui/dist under the app root.
	webUiDist?: (appRoot: string) => string;
	// The logger's options, asked once while server-app.ts loads, given the
	// server's own; what it returns is what the logger uses. Without it, the
	// server's own.
	loggerOptions?: (base: LoggerOptions) => LoggerOptions;
	// Runs at the top of the server's own onRequest hook for every request
	// that reaches the server's hooks, the /ws upgrade included (only the
	// websocket plugin's own onRequest hook, which marks an upgrade, runs
	// before it), and decides instead of the server's own proxy, loopback and
	// token checks, which then do not run. It refuses by sending a reply and
	// returning it; returning without a reply lets the request on, to the
	// request guard and the handler. A request no route matches, and OPTIONS,
	// arrive with req.routeOptions.url undefined, as for the guard.
	edgeRequest?: (req: FastifyRequest, reply: FastifyReply, tools: EdgeTools) => unknown | Promise<unknown>;
	// The server's token, asked once while index.ts loads. When it is
	// registered, it is the token: the EXXPERTS_AUTH_TOKEN variable and the
	// token file are not read, and no token is minted or written.
	authToken?: () => string;
	// The security headers for the page and its files on the loopback
	// listener, given the server's own; asked once while index.ts loads.
	pageSecurityHeaders?: (base: Readonly<Record<string, string>>) => Record<string, string>;
	// Runs after the loopback and token checks, or after the edge when one is
	// registered, before the body is read and before any handler, the /ws
	// upgrade included. It may only refuse: send a reply and return it.
	// Returning without a reply lets the request through. A route is known by
	// req.routeOptions.url, except for requests no route matches (answered
	// 404) and OPTIONS requests, where it is undefined; a HEAD request carries
	// its GET route's url with req.method "HEAD", except on /ws, which has no
	// HEAD route. Decide those explicitly.
	guardRequest?: (req: FastifyRequest, reply: FastifyReply) => unknown | Promise<unknown>;
	// Asked for every client-context request that phone mode's branch does not
	// answer, given the server's own answer as base; it may add to the answer
	// and set the reply's headers, and what it returns is the answer.
	clientContext?: (req: FastifyRequest, reply: FastifyReply, base: Readonly<Record<string, unknown>>) => Record<string, unknown>;
	// Whether this server can reach public web pages, as its setup says, asked
	// at each page call, each read of the web search setting and each save
	// turning web pages on; null, or without it, when the setup does not say.
	publicPages?: () => "reachable" | "unreachable" | null;
	// How long a stop waits for running work, in seconds, asked when a stop
	// begins (server-stop.ts); without it, or when it gives nothing, two seconds.
	stopWaitSeconds?: () => number | undefined;
	// Asked each time a room's stored workspace setting is read; when it gives
	// true, every stored setting reads as none: no workspace tools, no terminal.
	ignoresStoredWorkspaceSettings?: () => boolean;
	// Asked each time a room's file tools are set up or used: true gives every
	// room its own files (<room>/files, the room's Attachments) as the one
	// folder its six file tools open, by paths relative to it, with no
	// commands. Without it, or when it gives false, the stored setting decides.
	roomFilesAreTheFolder?: () => boolean;
	// The options the server's own prompt calls pass to a session, asked at
	// each call. Without it a message that starts with "/" reaches the model as
	// written; expandPromptTemplates true lets it run a command instead.
	promptOptions?: () => { readonly expandPromptTemplates?: boolean };
	// How long a scheduled run's turn may take, in milliseconds, asked when a
	// scheduler tick starts (scheduled-prompt-background-execution.ts); without
	// it, or when it gives nothing, no limit.
	scheduledRunLimitMs?: () => number | undefined;
	// Whether a scheduled run whose lease ran out (the server ended while it
	// ran) is run again, asked when a scheduler tick starts; without it, yes.
	// No ends the run instead, unless its answer had already landed.
	retriesInterruptedScheduledRuns?: () => boolean;
	// Asked each time a room is checked for a scheduled run
	// (persistent-agent-room-settings.ts), after the room's own checks and
	// before its lock, with the room's "Response ready" mark, nothing when it
	// has none. A sentence ends the run as blocked owner_paused, never retried,
	// with that sentence as its message. It answers at once. Without it, or
	// when it gives nothing, the run goes on as before. Asked again with the
	// job's setter once the run has read its job (scheduled-prompt-background-execution.ts).
	scheduledRunPause?: (roomId: string, unopened: { readonly firstUnopenedAt: number; readonly unopenedCount: number } | undefined, setUpBy?: { readonly person: string; readonly space: string }) => string | undefined;
	// Asked once per connector add and address change (mcp-admin.ts), after
	// their own checks, with the entry it would write, and the connector's name
	// when it is new or its address changes; a sentence refuses with that
	// sentence and nothing is written. A throw takes the route's own failure
	// path. Without it, or when it gives nothing, the add or change goes on.
	connectorEntryRefusal?: (entry: Readonly<{ url?: string; command?: string; auth?: string | false }>, name?: string) => string | undefined;
	// Asked with a room and connector names: those of them the room may use. It
	// answers at once. Without it, all of them. With an asker (room-answer-asker.ts),
	// for an answer that person's message started or a run of a schedule they set
	// up: those that person may use. Without one, for the room's settings.
	roomConnectors?: (roomId: string, names: readonly string[], asker?: { readonly person: string; readonly space: string }) => readonly string[];
	// Asked by AI setup's gateway discover and save (gateways.ts) with the address
	// it would use or keep; a sentence refuses with a 400 and nothing is fetched
	// or written. Without it, or when it gives nothing, as before.
	gatewayAddressRefusal?: (baseUrl: string) => string | undefined;
	// Asked once per room the create route makes, after the room exists and
	// before the reply, with the createdAt in its agent.json; the reply waits for
	// it. A throw or a rejection takes the route's own failure path, its statusCode
	// and sentence, and the room stays. Without it, nothing happens.
	roomCreated?: (req: FastifyRequest, room: { readonly roomId: string; readonly createdAt: number }) => void | Promise<void>;
	// Asked whether this request's person may be refused this room: the refusal,
	// or nothing to let them in, at once or as a promise. Without it, nobody is
	// refused. The live connection's consult frame asks for the room it names
	// (room-socket.ts), with the upgrade's request, before it reads that room.
	roomRefusal?: (req: FastifyRequest, roomId: string) => RoomRefusal | undefined | Promise<RoomRefusal | undefined>;
	// Asked for the room ids this request's person may see: the set, or nothing
	// for every room, at once or as a promise. Without it, every room. The saved
	// room order's two routes ask (settings-routes.ts), and every other route
	// through viewerOf (persistent-agent-status.ts): each list that reads across
	// rooms and the room name check. Each asks once per request and waits for the
	// answer before it reads a room.
	roomViewer?: (req: FastifyRequest) => ReadonlySet<string> | undefined | Promise<ReadonlySet<string> | undefined>;
	// Asked for each row of the room list, the archived list and a room's status,
	// with the request and the row's room, for the room's sharing as the asker
	// sees it (roomSharingOf, below). Without it, and when it answers nothing or
	// throws, the row carries none.
	roomSharing?: (req: FastifyRequest, roomId: string) => RoomSharing | undefined;
	// Asked by each conversation save on a shared server (room-thread-routes.ts),
	// before anything is written, with the request, the room and what the save
	// would do: a refusal, or whether the saver may only add (addOnly: every
	// stored item stays as stored). Without it, a save goes on as today.
	threadSaveRule?: (req: FastifyRequest, roomId: string, save: ThreadSaveFacts) => ThreadSaveRule;
	// Asked once per request of the artifact routes (artifact-routes.ts) for the
	// room whose shelf serves this task's files: its id, or null for none (the
	// route answers 404), at once or as a promise. When it is registered, the
	// file route serves only that room's shelf, never the server-wide task store.
	// Without it, the room task-room-lookup.ts finds, after the store.
	taskRoomOf?: (req: FastifyRequest, taskId: string) => string | null | Promise<string | null>;
	// Asked once per request of the saved room order's two routes, for the
	// folder this request's order lives in. A throw takes the route's own failure
	// path and nothing is written. Without it, the app's state folder, one order
	// for every door.
	roomOrderFolder?: (req: FastifyRequest) => string;
	// Asked once per request of the memory ask and its chat's two routes (memory-routes.ts), for the folder that
	// request's person's Ask your rooms chat is kept in, a folder of its own (ask-chat-store.ts). A throw takes the
	// route's own failure path and nothing is written. Without it, a shared server keeps no chat.
	askChatFolder?: (req: FastifyRequest) => string;
	// Asked once per attempt at a new room's id, for the whole id; a taken id
	// asks again, and one the id rule refuses refuses the create before anything
	// of the room is written. It answers at once. Without it, ids are the name's
	// slug, then a count when that is taken.
	newRoomId?: () => string;
	// Who this request's person and space are, as opaque ids, at once or as a
	// promise; nothing when no one is known. The memory ask asks
	// (memory-routes.ts), once per request, for its usage row, and the usage
	// views (usage-api.ts), for whose rows to count.
	whoIsAsking?: (req: FastifyRequest) => { person: string; space: string } | undefined | Promise<{ person: string; space: string } | undefined>;
	// Asked for the person of a page on a room's live session on a shared
	// server (room-socket.ts), with the page's request: opaque ids, the same for
	// every page of one person, and the name other people in the room see ("" when
	// unknown), at once; nothing when no one is known, as for a throw. A question
	// asked in an answer a person's message started is answered from that
	// person's pages alone, and every other page is shown it waiting for them; a
	// page with no person answers none of these. Where the starting page's person
	// is not known, this slot missing too, that page alone answers. A scheduled
	// answer is answered from any page.
	roomPerson?: (req: FastifyRequest) => { readonly person: string; readonly space: string; readonly name: string } | undefined;
	// Asked on a shared server for the name of a person who sent a message in a
	// room, by the ids the server stamped on it (roomPerson's person and space),
	// whenever a page is shown that message (room-live-sessions.ts): the name
	// they have now ("" when their sign-in gives none), or nothing when the
	// server no longer knows them, at once. A throw, and this slot missing,
	// name nobody.
	personName?: (who: { readonly person: string; readonly space: string }) => string | undefined;
	// Asked on a shared server before a room answers a message waiting in its
	// line (room-socket.ts), with its sender's ids: whether they may still use
	// the room, at once. Anything but true, a throw included, drops the
	// message unanswered. With this slot missing the line takes no message: one
	// that meets another person's answer is refused and handed back.
	personMayUseRoom?: (roomId: string, who: { readonly person: string; readonly space: string }) => boolean;
	// Asked on a shared server by a change that waited for a room's save lock (room-thread-routes.ts,
	// refusedOnceWaited), with its request and the room, before the room's roles are read again: for a room whose own
	// door doesn't go by those roles, whether the asker may still make the change, read now; nothing for a room that
	// goes by them. A throw is no. Without it, every room goes by its roles.
	roomDoorOnceWaited?: (req: FastifyRequest, roomId: string) => boolean | undefined;
	// Asked once when a room's live session opens on a shared server
	// (room-socket.ts), with the opening page's request, for who may join it: a
	// function asked with each joining page's request, which answers "admit", or
	// the error frame's code and sentence that page gets and the close its
	// connection ends with, at once or as a promise. Only "admit" lets a page in.
	// Without it, or on a throw, the page is closed with no frame.
	liveSessionJoins?: (req: FastifyRequest) => (joinReq: FastifyRequest) => LiveSessionJoin | Promise<LiveSessionJoin>;
	// A gateway the server's start provides: its provider id and key. index.ts
	// asks once while it loads and hands the key to the runtime in memory
	// (AuthStorage.setProcessKey), never to a file; AI setup asks at each save,
	// delete and key save, and refuses any change to that gateway but its
	// models (openai-compatible-gateways.ts, startGatewayProviderId). Without
	// it, or when it gives nothing, no gateway is provided.
	startGateway?: () => { readonly providerId: string; readonly key: string } | undefined;
	// The codec of stored keys and connector values, asked once while index.ts
	// loads (stored-values.ts says which values and where they open). Without
	// it, or when it gives nothing, values are stored as typed.
	storedValues?: () => StoredValueCodec | undefined;
	// Called once, while the server registers its routes (request-checks.ts),
	// with the server, so an entry can add routes of its own. Without it, none.
	routes?: (app: FastifyInstance) => void;
	// Called once as each live connection's handler starts, a room's or All rooms',
	// with that connection and a question to ask it later: when its room was
	// last active (a message taken, an answer ended), or null while an answer
	// is prepared or runs there, a consult or a summary runs, or the page has
	// not joined its room yet; All rooms', when it opened. Without it, nothing.
	connectionOpened?: (req: FastifyRequest, connection: LiveConnection, quietSince: () => number | null) => void;
	// Asked for every message a room's live connection takes (room-socket.ts),
	// held ones included, before it is handled, with the room and the parsed
	// message. True means it refused, and the message is not handled. Without
	// it, every message is handled.
	frameRefusal?: (req: FastifyRequest, roomId: string, message: unknown, connection: LiveConnection & { send(data: string): void }) => boolean;
	// Asked once per usage row as it is written (usage-log.ts), when the row names
	// no person, with the room it names and its kind: the person and space it is
	// written with, or nothing to write it without them. Asked the same way once
	// per model session (modelCallMetadata), so its calls name that person. It
	// answers at once. Without it, rows and calls carry neither.
	usageOwner?: (roomId: string, kind: UsageKind | undefined) => { person: string; space: string } | undefined;
	// Asked on a shared server for a failed message whose writer the conversation no longer names (room-socket.ts): the
	// owner the room's record names now, whose held list takes it. Nothing, or a throw, holds it for no one yet.
	roomOwnerOnRecord?: (roomId: string) => { person: string; space: string } | undefined;
	// Asked with a linked room's id only (room-content-source.ts): the room whose content it reads now, or nothing.
	contentRoomOf?: (roomId: string) => string | undefined;
	// Asked once before a person's own message in a room's conversation (room-socket.ts), never a scheduled one:
	// notes written in that conversation that the model is given in front of the message, and `given`, called once
	// the message stayed in the conversation. Without it, none.
	notesBeforeMessage?: (roomId: string, conversationId: string) => Promise<{ readonly notes: readonly RoomNoteForModel[]; given(): void } | undefined>;
	// Called once a room's answer has ended, however it ended (room-socket.ts). It never throws. Without it, nothing.
	answerLanded?: (roomId: string) => void;
	// Asked by Forget (room-thread-routes.ts) and at a room host's start (room-socket.ts): the notes waiting for the
	// room's running answer, read (undefined when they can't be) and dropped by id, each at once, so a Forget counts
	// and clears them with its conversation's. Without it, none wait.
	waitingNotes?: (roomId: string) => Promise<WaitingNotesNow>;
	// Called when a page in view says it showed a room's conversation (room-socket.ts, conversation_seen), with the
	// time of the newest line it showed as the page sent it, unread. It never throws. Without it, nothing.
	conversationSeen?: (req: FastifyRequest, roomId: string, upTo: unknown) => void;
	// Asked once a Remember draft is read, before it is kept (remember-job.ts): it may stop `job`, and a stopped
	// draft is not kept. It answers at once and never throws. Without it, every draft is kept.
	draftReady?: (roomId: string, job: AbortController) => void;
	// Called once a Forget has landed (persistent-agent-forget.ts, after the
	// conversation is closed as forgotten, and again when a Forget a cut left is
	// finished, with the same time) and once a room is deleted for good
	// (persistent-agent-archive.ts, right after its folder is detached, so a
	// detach that fails notes nothing), and before a person's held message is
	// deleted (room-held-words.ts). It answers at once, never throws, and says
	// whether it kept the deletion for a restore: a room's it did not keeps the
	// room's detached folder, which the server's next start reads, and a held
	// message's it did not is not deleted. A Forget answers the same either
	// way. Without it, nothing, and the folder goes.
	deletionLanded?: (deletion: DeletionLanded) => boolean;
	// Called once at the start on a shared server (index.ts) when the
	// pre-unification skills folder holds skills, which a shared server leaves
	// there, never adding them to the library: that folder under the data
	// folder and how many skills it holds. A throw is logged and the start goes
	// on. Without it, nothing.
	legacySkillsLeft?: (left: { readonly folder: string; readonly count: number }) => void;
};

// Every slot by name. The compiler holds it to the type above, so neither gains or loses a slot alone.
const SLOTS: { readonly [Slot in keyof Required<ServerHooks>]: true } = {
	webUiDist: true,
	loggerOptions: true,
	edgeRequest: true,
	authToken: true,
	pageSecurityHeaders: true,
	guardRequest: true,
	clientContext: true,
	publicPages: true,
	stopWaitSeconds: true,
	ignoresStoredWorkspaceSettings: true,
	roomFilesAreTheFolder: true,
	promptOptions: true,
	scheduledRunLimitMs: true,
	retriesInterruptedScheduledRuns: true,
	scheduledRunPause: true,
	connectorEntryRefusal: true,
	roomConnectors: true,
	gatewayAddressRefusal: true,
	roomCreated: true,
	roomRefusal: true,
	roomViewer: true,
	roomSharing: true,
	threadSaveRule: true,
	taskRoomOf: true,
	roomOrderFolder: true,
	askChatFolder: true,
	newRoomId: true,
	whoIsAsking: true,
	roomPerson: true,
	personName: true,
	personMayUseRoom: true,
	roomDoorOnceWaited: true,
	liveSessionJoins: true,
	startGateway: true,
	storedValues: true,
	routes: true,
	connectionOpened: true,
	frameRefusal: true,
	usageOwner: true,
	roomOwnerOnRecord: true,
	contentRoomOf: true,
	notesBeforeMessage: true,
	answerLanded: true,
	waitingNotes: true,
	conversationSeen: true,
	draftReady: true,
	deletionLanded: true,
	legacySkillsLeft: true,
};

let registered: Readonly<ServerHooks> | null = null;

// Called once, by an entry file, before it imports index.ts. A slot this server
// doesn't have would never be asked, and a protection it stands for would be
// missing without a word, so the start ends there instead.
export function registerServerHooks(hooks: ServerHooks): void {
	const unknown = Object.keys(hooks).filter((slot) => !Object.hasOwn(SLOTS, slot));
	if (unknown.length > 0) throw new Error(`this server has no such hooks: ${unknown.join(", ")}`);
	if (registered) throw new Error("server hooks are already registered");
	registered = Object.freeze({ ...hooks });
}

// The registered hooks; empty when no entry registered.
export function serverHooks(): Readonly<ServerHooks> {
	return registered ?? {};
}

export function promptOptions(): { readonly expandPromptTemplates?: boolean } {
	return { expandPromptTemplates: false, ...serverHooks().promptOptions?.() };
}

// True only once an entry has registered: this process is a shared server.
export function isSharedServer(): boolean {
	return registered !== null;
}

// A room row's sharing field, from the roomSharing slot: { sharing } or nothing.
export function roomSharingOf(req: FastifyRequest, roomId: string): { readonly sharing?: RoomSharing } {
	let sharing: RoomSharing | undefined;
	try {
		sharing = serverHooks().roomSharing?.(req, roomId);
	} catch {
		sharing = undefined;
	}
	return sharing === undefined ? {} : { sharing };
}

// The person's role for a check of what they may do in the room. An edition without the roomSharing slot shares no
// rooms, so the door lets in only the room's own person: its owner. Where rooms are shared, a role the slot can't give
// (no answer, or a throw) counts as a member's.
export function roomRoleOf(req: FastifyRequest, roomId: string): RoomSharing["yourRole"] {
	if (serverHooks().roomSharing === undefined) return "owner";
	return roomSharingOf(req, roomId).sharing?.yourRole ?? "member";
}

// Whether anyone besides its owner is in the room, read at the moment of asking. An edition without the roomSharing
// slot shares no rooms. Where rooms are shared, a room the slot can't answer for counts as shared.
export function roomSharedWithOthers(req: FastifyRequest, roomId: string): boolean {
	if (serverHooks().roomSharing === undefined) return false;
	return roomSharingOf(req, roomId).sharing?.withOthers ?? true;
}
