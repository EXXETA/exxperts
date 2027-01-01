/**
 * The room's live connection: GET /ws, one agent session per WebSocket
 * connection.
 *
 * Wire protocol (JSON over WS):
 *   client -> server:  { type: "prompt", text: string, id?, shown?: { text, files: [{ name, bytes, extension }] }, transfers?: string[], effort?: ThinkingLevel, explicit?: true, line?: true, voice?: true, onCall?: true }
 *                        (`line`: on a shared server, the page sent it to the
 *                        room's line, so it joins the line even when the
 *                        answer it met has ended meanwhile)
 *                        (`id`: the question's id, which keys the turn's items,
 *                        thread-items-by-id.ts; one the conversation already
 *                        used makes the turn old-style. `shown`: the bubble's
 *                        words and file chips, which a landing writes.
 *                        `transfers`: on a shared server, the pending transfers
 *                        the page shows; the server puts in front the stored
 *                        queue and those of them no message carried yet, and
 *                        a message without it leaves the queue as it is)
 *                        (`quotes`, on a prompt, a steer and each message of a
 *                        hold: what the message replies to, reply-quote.ts,
 *                        kept by its id, reply-quotes-store.ts; it goes to
 *                        the model in front of the words)
 *                        (`effort` is stored raw for this conversation exactly
 *                        like the effort frame's level; omit it to keep
 *                        whatever the conversation already runs at. This app's
 *                        composer always omits it: echoing back the clamped
 *                        level it was shown would overwrite the raw stored
 *                        preference)
 *                        (`voice`: it was said in a call. `onCall`: typed
 *                        while a call with this room is on, whose voice reads
 *                        the answer out, spoken-message.ts)
 *                      { type: "continue", id? }
 *                        (Try again under a failed answer; `id` keys the
 *                        turn's items as a prompt's does)
 *                      { type: "stop_beside" } (Stop for the answer another
 *                        of the person's windows shows)
 *                      { type: "abort", shown?: number, forNext?: true }
 *                        (also hands back every steer the runtime has not
 *                        taken, as steer_returned; `shown`: how many
 *                        characters of the answer being written the page had
 *                        shown, so the next message tells the model what the
 *                        person saw, cut-answer-note.ts; `forNext`: the
 *                        person's waiting messages stopped it (Send now), so
 *                        that note says their message cut the answer)
 *                      { type: "stop_reveal", shown, itemId? }
 *                        (Stop after the answer ended while the page still
 *                        showed its rest: `shown` characters of the last
 *                        message were on screen; the next message is told so,
 *                        and no landing brings back the rest. With `itemId`,
 *                        an answer part of the newest turn: `shown` counts
 *                        that part's saved text)
 *                      { type: "steer", id, text, shown?, declines?, now?, memoryOff? }
 *                        (a message sent while the room answers; the server
 *                        decides where it goes from its own state,
 *                        steer-route.ts, and answers steer_waiting,
 *                        steer_cut or steer_refused)
 *                      { type: "hold", messages: [{ id, text, memoryOff }] }
 *                        (messages the page queued that the server never
 *                        took, after its connection dropped, or that only
 *                        the page held when it went away: they wait in
 *                        held-messages-store.ts until the person acts)
 *                      { type: "held_drop", id }
 *                        (the person sent, edited or removed a held message)
 *                      { type: "steer_withdraw", id, edit? }
 *                        (Edit or Remove on a message the running answer
 *                        holds: it comes out of the runtime's queue, unless
 *                        the runtime is taking queued messages in; answers
 *                        steer_withdrawn or steer_withdraw_refused)
 *                      { type: "line_edit", id, text, shown? } | { type: "line_withdraw", id }
 *                        (on a shared server, the sender's Edit or Remove on
 *                        their own message waiting in the room's line, before
 *                        its turn; anyone else's changes nothing and is
 *                        answered line_refused)
 *                      { type: "forget_notice_seen", forget }
 *                        (on a shared server, the page showed the ready's
 *                        `forgetNotice`: its person is told of that Forget)
 *                      { type: "effort", level: ThinkingLevel, explicit?: true }
 *                        (this conversation's reasoning effort, chosen
 *                        between turns; `explicit`: the person picked it, so
 *                        it is stored even when it equals the level shown)
 *   server -> client:  { type: "event", event: <session event>, seq? }
 *                        (every turn frame sent while a turn runs, events or
 *                        not, carries seq: 1, 2, 3… per turn, the same numbers
 *                        in a reattach replay.
 *                        Text deltas arrive merged, turn-frame-coalescer.ts)
 *                        (the frame that ends the turn, agent_end or a
 *                        cut-short auto_retry_end, carries endedBy: "stop" | "next" |
 *                        "server-stop" | "left" | "failed" when the turn ended
 *                        before its answer did, turn-ended-by.ts)
 *                        (a keyed turn's frame that opens an item names it:
 *                        `itemId` inside assistantMessageEvent of a
 *                        message_update, on the event of a message_start;
 *                        a message_end carries `echoOf` when its message
 *                        repeats an earlier part and writes none)
 *                      { type: "ready", model: string, effort: { level, supported, ladder }, waiting, taken, withdrawn, reattaching, held, line?, forgets?, forgetNotice? }
 *                        (`held`: the conversation's held messages,
 *                        [{ id, text }], held-messages-store.ts, kept on disk)
 *                        (`line`, on a shared server: the room's line, as the
 *                        `line` frame shows it)
 *                        (`forgets`, on a shared server: how many times the
 *                        room was forgotten; a page that heard another count
 *                        drops the line sends it lost, gone with a Forget;
 *                        null when the records can't be listed, and the page
 *                        keeps them until a ready with a count)
 *                        (`forgetNotice`, on a shared server: the id of the
 *                        newest Forget that took words this page's person
 *                        had sent and not yet seen answered, until a page of
 *                        theirs says it showed it; null when there is none)
 *                        (`waiting`, also on turn_reattach: the messages the
 *                        running answer this window steps back into still
 *                        holds, [{ id, text }]; `taken`: the ids of the
 *                        messages the conversation's last turn took or the
 *                        person took back out of it, the newest 50;
 *                        `withdrawn`: those of them taken back, so a window
 *                        whose Edit went unanswered puts its text back in
 *                        the box; `reattaching`: a turn_reattach and its
 *                        replay follow, or, when another window took the
 *                        turn, or its record passed the limit meanwhile and
 *                        the page can't follow that, an error that closes the
 *                        connection. Kept in memory only)
 *                        (ladder = the model's OWN dial, one {level,label} per
 *                        distinct effort it can produce, so tokens that come
 *                        out identical are one rung and each rung carries the
 *                        provider's own name for it. `supported` is the older,
 *                        unfolded token list, kept for clients that predate
 *                        the ladder. level is CLAMPED for display and must
 *                        never be sent back as a choice. A room that never
 *                        chose reports the level its session resolved on its
 *                        own)
 *                      { type: "edit_refused", replaces, reason, held }
 *                        (`held`: the conversation's held messages, as on
 *                        ready, so a message held from another window shows
 *                        with the refusal)
 *                      { type: "effort", level, supported }
 *                        (what an effort frame actually took hold as)
 *                      { type: "error", message: string }
 *                      { type: "turn_reattach", turnId, conversationId, settled, userText?, promptId?, promptFiles?, promptCall?, anchorItemId?, startedAt?, fromMessage?, now, waiting }
 *                        (`promptId` and `promptFiles`: a keyed turn's question
 *                        by id with its file chips; `userText` is then its
 *                        bubble's words, also when empty)
 *                        (sent right after "ready" when this session
 *                        stepped back into a room whose detached turn is still
 *                        cooking or just landed; the turn's record replays
 *                        immediately after it, then live frames continue.
 *                        The record is the whole turn's frames, or with
 *                        `fromMessage: true`, past the limit, the turn's
 *                        opening frames up to its first assistant message and
 *                        then the newest assistant message's, settled or not;
 *                        only a page whose connect address says follow=1, with
 *                        reattach=1, is sent such a record, and any other gets
 *                        room_cooking past the limit.
 *                        anchorItemId names the last persisted item of EARLIER
 *                        TURNS: everything after it is this turn's debris, null
 *                        means there is none, absent means unknown;
 *                        now is the server's clock, so a page whose clock differs
 *                        dates the replayed steps by its own)
 *                      { type: "line", entries } | { type: "line_joined", id } | { type: "line_refused", id?, reason }
 *                        (on a shared server: the room's line after each
 *                        change, as each reader is shown it, lineShownTo;
 *                        a prompt that met another person's answer, a
 *                        schedule's run or messages already waiting joined
 *                        it, or was refused with the reason, held-messages-
 *                        store.ts; also the answer to a line_edit or
 *                        line_withdraw that changed nothing)
 *                      { type: "answering_beside", beside: { screen, queued } | null }
 *                        (another of the person's windows has the running
 *                        answer: which screen, and their messages that wait
 *                        in it; null once it ended. `ready` carries it too)
 *                      { type: "stop_asked" } (Stop was pressed on another window)
 *                      { type: "files_changed" } (the room's Files are to be listed again)
 *                      { type: "room_works_there" } (another folder was chosen while the room answers, and once more when the answer is over where it can't be used any more, room-works-there.ts)
 *                      { type: "room_renamed" } (its AI named it, room-name-by-ai.ts: name, door and Files are to be read again)
 *                      { type: "steer_waiting", id, afterText? } | { type: "steer_cut", id, quiet } | { type: "steer_refused", id, answering? }
 *                        (where a steer goes, steer-route.ts SteerRouted;
 *                        `answering`, { name }: the answer is another person's,
 *                        so only they add to it and the message goes back)
 *                      { type: "steer_withdrawn", id, edit } | { type: "steer_withdraw_refused", id }
 *                        (the message came out of the running answer, or
 *                        it stays because the room is taking it in)
 *                      { type: "steer_taken", id, text, afterAnswer? }
 *                        (the runtime took that steer in: the person's
 *                        message sits here in the conversation; with
 *                        afterAnswer, once the answer's last message asked
 *                        for no step, so it starts an answer of its own)
 *                      { type: "steer_returned", messages: [{ id, text, memoryOff }], held? }
 *                        (steers not taken: after Stop, at the answer's end
 *                        and when the turn settles; `held`: no window was
 *                        there to take them, or the server stops, so they
 *                        wait as held messages)
 *                      { type: "turn_reattach_replay_done", turnId, questionsNext? }
 *                        (closes the replay window opened by turn_reattach —
 *                        every frame between the two is catch-up the client
 *                        should render instantly; frames after it are live
 *                        and reveal at reading pace. `questionsNext`: the
 *                        questions that wait come next, and
 *                        turn_reattach_questions_done after them, also
 *                        where none waits)
 *                      { type: "turn_reattach_questions_done", turnId }
 *                        (the page has every question that waits: only now
 *                        it sends what was written while the room opened)
 *                      { type: "error", code: "room_displaced", ... }
 *                        (this session's adopted turn was taken over
 *                        by a newer connection for the same room)
 */

import { refuseWhileContentArchived, refuseWhileContentSaving } from "./linked-room-turn.js";
import { isLinkedRoomId } from "./room-content-source.js";
import { loadMemoryDocument } from "./memory-entries-store.js";
import { memoryTold, memoryToTell, noteMemorySwitched, refreshLinkedPersistentAgentThreadBootSnapshot, refreshPersistentAgentThreadAfterForget, refreshPersistentAgentThreadForMemorySwitch } from "./persistent-agent-conversation-model.js";
import { memoryLearns, memoryOn, memorySwitchChangedAt, setMemoryOn } from "./memory-switch.js";
import { tellMemoryChanged } from "./memory-changed-frame.js";
import { notesSensitive } from "./sensitive-notes.js";
import type { PersistentAgentBootFit } from "./persistent-agent-boot.js";
import { estimateTokens, estimateTokensFromChars } from "./token-estimate.js";
import { withinLimit } from "./time-limit.js";
import { createAgentSession, getAgentDir, DefaultResourceLoader, SessionManager } from "@exxeta/exxperts-runtime";
import { RoomBox } from "./room-box/box-session.js";
import { chatFilePaths, chatFilesForCommands, chatFilesLine } from "./room-chat-files.js";
import { ownFolderForOlderRoom } from "./room-own-folder.js";
import { roomBoxComputer, roomBoxHoldsFiles, roomBoxSettled } from "./room-box/box-available.js";
import { fileToolsWait } from "./room-box/windows/folder-wait.js";
import { windowsBoxModelLine } from "./room-box/windows/model-lines.js";
import { windowsSiteDecision } from "./room-box/windows/site-decision.js";
import { conversationFolder, WindowsRoomBox, windowsSkillFolder } from "./room-box/windows/windows-engine.js";
import { roomLinux } from "./room-computer-routes.js";
import { giveRoomLinux, linuxComputerFor, linuxComputerOffered } from "./room-linux/linux-store.js";
import { persistentRoomProtection, protectionJudgesFolder, unprotectedByRoom } from "./persistent-room-protection.js";
import { addAlsoAllowedFolder, AnswerSites, readAlsoAllowed } from "./room-box/also-allowed.js";
import { boxModelLine, type FolderAskAccess, FREE_READER_LINE, linuxComputerModelLine, LINUX_FILE_HOMES_LINE, pythonModelLine, RUN_OUTSIDE_BOX_TOOL_NAME, UNASKED_READER_LINE } from "./room-box/card-text.js";
import { createRoomCommandTools, type PlainShell, plainShell, type RoomCommandTools } from "./room-command-tool.js";
import { createWebUiContext } from "./web-ui-context.js";
import { type AnswerNote, type RoomNoteForModel, serverStopNote, shownPart, withAnswerNote, withMemoryChanged, withMessageFrom, withRoomNotes } from "./cut-answer-note.js";
import { answerPhase, bubbleIdOf, readShownChars, readSteerRequest, steerWay, type SteerRequest, type SteerRouted } from "./steer-route.js";
import { createTurnFrameCoalescer } from "./turn-frame-coalescer.js";
import { EARLIER_MESSAGE_KEPT_CODE, EARLIER_MESSAGE_KEPT_WORDS, HELD_FULL_CODE, HELD_FULL_WORDS, HELD_SENT_ELSEWHERE_CODE, DISK_FULL_CODE, MAX_HELD_MESSAGES, MESSAGE_TOO_LONG_CODE, MESSAGE_TOO_LONG_WORDS } from "./held-message-limits.js";
import { filesOfEntry, heldAsShown, heldMessageOf, heldIdFor, type LineChange, offWins, unheldAsShown, lineMayHoldMessages, lineWordsOf, type LineEntry, readHeldMessageList, readHeldMessages, readLine, type HeldCause, type HeldMessage } from "./room-held-words.js";
import { changeLineEntry, claimedInLine, lineChangeRefused, claimLineHead, clearResending, dropCredentialCauses, endHeldCopies, endUntakenOf, endWithdrawnOffer, keepAwayInLine, markResending, registerRecordHost, settleResending, dropLineEntries, holdWaitingOf, holdWaitingOfThoseAway, sendersMayUseRoom, forgetsOf, forgetNoticeFor, forgetNoticeSeen, heldCauseOf, holdFailedWords, holdEditOf, holdMessages, holdMoved, holdRefusedInPlaceOf, joinLine, newMessageRefusal, markLineEntryBegun, readTakenCopies, wordsWithout, senderMayUseRoom, settleLine, takeBackLeftBehind, takeHeldMessages, tooLongRefusal, unclaimLineEntry } from "./room-held-words.js";
import { conversationForgotten, eraseForgetCleanup } from "./forget-erase.js";
import { OpenQuestionKeeper } from "./stopped-question.js";
import { addTakenSteer, deletedItemsOf, dropKeptLanding, endTakenSteers, keepAnswerNoteFor, type KeyedLanding, readAnswerNote, readKeptLanding, readRunningTurn, readTakenSteers, type TakenSteer, type UntakenMessage, withdrawUntakenOf, writeKeptLanding } from "./turn-pieces-store.js";
import { STOPPED_BEFORE_ANSWER_SENTENCE, type TurnEndedBy } from "./turn-ended-by.js";
import { CONSULT_ALREADY_RUNNING, CONSULT_QUESTION_MAX_CHARS, ConsultPromptOverflowError } from "./consult.js";
import { createPersistentAgentInstance, validatePersistentAgentId, parsePersistentAgentL1aMarker, PERSISTENT_AGENT_L1A_TEMPLATE_VERSION, planPersistentAgentConstitutionUpgrade, upgradePersistentAgentConstitution, assertPersistentAgentAcceptsSession, RECENT_CONTEXT_BLOCK_CAP, getPersistentAgentThread, getPersistentAgentThreadOrThrow, getPersistentAgentActiveTurnState, clearPersistentAgentUnseenLandedAnswerForBind, clearPersistentAgentUnseenLandedAnswerLoaded, getPersistentAgentUnseenLandedAnswer, markPersistentAgentTurnCancelling, writePersistentAgentThread, recordPersistentAgentUnseenLandedAnswer, switchPersistentAgentThreadModel, createPersistentRoomAutoDeclinedQuestionLog, refreshEmptyPersistentAgentThreadModel, persistentAgentThreadFollowsConversationPick, persistentAgentThreadIsEmpty, refreshEmptyPersistentAgentThreadBootSnapshot, buildPersistentAgentCurrentIdentitySection, fingerprintPersistentAgentBootContextInstructions, buildPersistentRoomCurrentWorkspaceSection, buildPersistentAgentBootContext, readPersistentAgentBootPromptSnapshot, assertPersistentAgentBootPromptFitsWindow, openPersistentAgentPiSessionManager, PersistentAgentMemoryOverflowError, emptyPersistentAgentThreadModelTarget, beginPersistentAgentTurn, dropRunningRecord, finishPersistentAgentTurn, buildConsultAnswer, consultChatOf, getPersistentAgentRuntimeState } from "./persistent-agents.js";
import { buildPersistentRoomRestoredLiveThreadContext } from "./persistent-room-resume-context.js";
import { getPersistentRoomToolPolicy, PERSISTENT_ROOM_BASH_TOOL_NAME, PERSISTENT_ROOM_FORGET_TOOL_NAME, PERSISTENT_ROOM_LEARN_NOW_TOOL_NAME, persistentRoomBlockedToolLeaks } from "./persistent-room-tool-policy.js";
import { persistentAgentRootPath, persistentRoomCommandsCanRun, persistentRoomCommandsSwitchedOff, persistentRoomRuntimeCwdForEffectiveWorkspacePolicy, resolvePersistentRoomEffectiveWorkspacePolicy, persistentRoomSettingsNotAppliedFrame } from "./persistent-room-workspace-policy.js";
import { pythonOffered, storeView } from "./room-python/python-store.js";
import { RoomPython, SETUP_FOLDER } from "./room-python/room-python.js";
import { chooseLocalFolder, folderPickerPrompt } from "./local-folder-picker.js";
import { otherFoldersToChange, roomFence } from "./room-files.js";
import { AnswerFolders, commandOffLine, commandsAskState, createReasonKeeper, createRoomAsks, NotNowCount, removeAskedFolder, roomAsksOffered, type RoomAskView, setRoomCommands } from "./room-box/folder-question.js";
import { createPersistentRoomBashApprovalExtension, createPersistentRoomBashApprovalGuard } from "./persistent-room-bash-approval.js";
import { lastOwnWords, personsOwnText, createRoomWebReaderExtension } from "./room-web-reader.js";
import { roomBrowserOn, roomBrowserPrint } from "./room-browser/browser-store.js";
import { roomCarries } from "./room-carries.js";
import { createSearchAsksExtension, searchedWordsIn } from "./search-asks.js";
import { searchAsksIn, setSearchAsks } from "./search-asks-setting.js";
import { createRoomBrowserTool } from "./room-browser/browser-tool.js";
import { chatWords } from "./room-jobs/chat-words.js";
import { jobCommandsRoomFolder, jobFilesRoomFolder } from "./room-jobs/job-box.js";
import { createChatJobTools } from "./room-jobs/job-tools.js";
import { askForAllFirst, createChatAskToOpenTool, refusedInAnswer, refuseInAnswer } from "./ask-for-pages.js";
import { roomJobsOffered, roomJobsSection } from "./room-jobs/jobs.js";
import { editedAnswerEnded, reminderEditedAway } from "./room-jobs/task-offer-tool.js";
import { taskCardsSection } from "./room-jobs/task-cards.js";
import { scheduledRunsNow } from "./scheduled-runs-now.js";
import { roomOpenedAfterJobs } from "./room-jobs/jobs-running.js";
import { noteWritersZone } from "./room-jobs/writers-clock.js";
import { roomBrowserRunsHere } from "./room-browser/engine.js";
import { openRoomBrowser } from "./room-browser/room-browser.js";
import { commandRunsWithoutAsking, roomReachesFreely, unprotectedRoomOnAuto } from "./persistent-room-bash-settings.js";
import { createPersistentRoomShellMissingExtension } from "./persistent-room-shell-missing.js";
import { createTurnStepLog, landedTextAfter, withFrameIds } from "./persistent-room-turn-steps.js";
import { RoomModelUnavailableError, createRoomModelCatalog, resolveRoomModel } from "./room-models.js";
import { effectiveConversationEffortChoice, isRoomEffortLevel, settleConversationEffortChoice } from "./persistent-room-effort-settings.js";
import { readPersistentRoomInstructionsNow } from "./persistent-room-instructions.js";
import { allRoomsSection } from "./all-rooms-ask.js";
import { nextRoomStateMessage } from "./room-state-message.js";
import { effectiveEnabledSkills } from "./persistent-room-skill-settings.js";
import { createReadSkillTool, buildEnabledSkillsIndexSection, roomSkillFilesView, skillFilesReach, skillFilesSection, type SkillFilesReach, type SkillFilesResolver } from "./persistent-room-skill-tool.js";
import { resolveSkillPick, skillPickNow, withSkillNote, withSkillNoteAgain } from "./skill-pick.js";
import { pickedInConversation } from "./skill-picked-here.js";
import { repliesIn, repliesToKeptOut, withReplyQuotes } from "./reply-quotes.js";
import { keepReplyQuotes, quotesField, replyQuotesOf } from "./reply-quotes-store.js";
import { userAuthoredPromptText } from "./persistent-room-delegate-tool.js";
import { SPOKEN_TURN_EFFORT, thinksLongerThanTalk, withHowItCame, withoutThinkingSummary, withSpokenConversationHint } from "./spoken-message.js";
import { buildShelfManifestSection } from "./persistent-room-shelf.js";
import { attachedWordsMessage } from "./attached-words.js";
import { attachedFileVersion, createPersistentRoomShelfTools } from "./persistent-room-shelf-tools.js";
import { changedSinceReadSection } from "./changed-since-read.js";
import { createPersistentRoomMemoryRecallTool } from "./persistent-room-memory-recall-tool.js";
import { meansTheOneBefore } from "./told-in-confidence.js";
import { askedToNoteSection } from "./asked-as-said.js";
import { confidenceSection } from "./confidence-answer.js";
import { type LearningAsk, learningAskOf, learningAskSection } from "./learning-ask.js";
import { memorySwitchLineAfterAnswer } from "./memory-switch-line.js";
import { roomFolderPlaces } from "./room-folder-files.js";
import { roomShown, type WorksThere, worksThereNow } from "./room-works-there.js";
import { createPersistentRoomLearnNowTool, learnNowOffered as learnNowOfferedTo } from "./persistent-room-learn-now-tool.js";
import { askedAboutForgettingSection } from "./asked-about-forgetting.js";
import { forgetUnmet } from "./forget-unmet.js";
import { saysForgotten } from "./forget-in-this-chat.js";
import { messageWordsOfNotes } from "./note-message.js";
import { forgetUnmetSaid } from "./forget-unmet-said.js";
import { readSessionPathMessages } from "./session-path-reader.js";
import { connectorNames } from "./connector-call-shape.js";
import { createWordsOnlyExtension, putsWordsRight } from "./words-only.js";
import { callWrittenOut, mailNotRead, neverTried, notDoneTold, ownApps } from "./not-done-told.js";
import { toldWrong } from "./sums-answered.js";
import { cardNeverMade, formOnlyOpened, formOnlyRead, filledNotSent, heldPressForgotten, leftUndone, nothingOpened, sentOtherwiseUntold, sentTwiceUntold, pressNeverFound, turnedDownUntold } from "./nothing-opened.js";
import { anotherPersonWrote, createPersistentRoomForgetTool, forgetOffered as forgetOfferedTo, mayChangeRoomMemory, sessionReadBesidesThePerson, typedSinceLastAnswer } from "./persistent-room-forget-tool.js";
import { learnAgainAfterEdit, learnAsTyped, learnBeforePick, learnNowState, requestLearn, stopLearn } from "./memory-learn.js";
import { armPauseLearn, chatAtPause, netSummaryHeld, noteNetSummaryFailed, recordChatCall } from "./memory-pause.js";
import { convertSummariesAfterAnswer } from "./memory-summaries-to-notes.js";
import { nameRoomAfterAnswer } from "./room-name-by-ai.js";
import { runMemoryUpdate } from "./memory-update-pass.js";
import { answersMessageSentOff, answersOldMessageSentOff, carriedOnTurn, chatHeldKeptOut, markScheduledPrompt, markTurnSentWhileOff, messageSentOff, noteAnswerOutOfLearning, noteConsultAtJoin, noteMessageAtSend, noteOldTransfersAtSend, noteOldTurnAtSend, noteSentIntoAnswer, noteSteerTransfers, noteTurnAtSend, sentAsWhileOff, turnAtSend, type TurnAtSend } from "./memory-off-marks.js";
import { listTaskLedgerRecords, selectTaskLedgerAwayNotices, markTaskLedgerRecordsAwayNoticed } from "./persistent-room-task-ledger.js";
import { createPersistentRoomWorkspaceTools, folderSearchOf, openedWithoutAsking, type PersistentRoomWorkspaceToolsOptions, workspaceFileVersions } from "./persistent-room-workspace-tools.js";
import type { FastifyRequest } from "fastify";
import type { PersistentAgentModelLock } from "./persistent-agent-ai-profiles.js";
import { gatewayModelFind } from "./gateway-model-find.js";
import { readGatewayProviderBaseUrl } from "./openai-compatible-gateway-catalog.js";
import { IsolatedPersistentAgentWorkerTurnError, runIsolatedPersistentAgentWorker } from "./persistent-agent-worker-runtime.js";
import { callCacheRetention } from "./memory-call-cache.js";
import { appPlacesExtension, bytesToPlaceIn, findPlacesInAnswers } from "./answer-places.js";
import { chatCacheExtension } from "./chat-cache.js";
import { roomFilesAreTheFolder } from "./room-files-folder.js";
import { hearMemoryChanges, MEMORY_CHANGED_FRAME } from "./memory-changed-frame.js";
import { type PromptDiagnosticsModel, type RedactedPromptComponent, componentFromText, createPromptAssemblyManifest, estimateTextTokens } from "./prompt-diagnostics.js";
import { recordPromptAssemblyManifest } from "./prompt-diagnostics-store.js";
import { createWebClientEventProjector, failureForOthers, PAGE_EVENT_TYPES, withoutProviderWords } from "./web-client-event-projection.js";
import { turnFailureLine } from "../../web-ui/src/turn-failure-line.js";
import { createStreamTrace, isStreamTraceEnabled } from "./stream-trace.js";
import { persistentRoomMcpGrantsFingerprint } from "./persistent-room-mcp-settings.js";
// Import extension factories directly. This is the most reliable way to
// register them with the SDK runtime.
import { createContentPolicyExtension } from "../../../pi-package/extensions/content-policy/index.js";
import permissionsExt from "../../../pi-package/extensions/permissions/index.js";
import artifactsExt from "../../../pi-package/extensions/artifacts/index.js";
import { createRoomScopedMcpExtension } from "../../../pi-package/extensions/mcp/index.js";
import { connectorsChangedSince, roomConnectorPrintsReader, type SessionConnectorReads } from "../../../pi-package/extensions/mcp/room-scope.js";
import { askAgainBegins, endCutSession, endRoomSession, endUnderWay, followAsks, followRuns, OVERFLOW_RECOVERY_CEILING_MS, roomStillAnswers, settleSummary, summaryBegins, summaryUnderWay } from "./room-session-end.js";
import { createStopLimit, type StopLimit, TurnEndForced } from "./turn-forced-end.js";
import { roomLoaderSettings } from "./room-loader-settings.js";
import { oneChatOn } from "./one-chat-switch.js";
import { earlierInChatSection } from "./earlier-in-chat.js";
import { isTemporaryRoom, TEMPORARY_ROOM_SECTION } from "./temporary-room.js";
import { roomSessionSettings, withKeptTail } from "./room-session-settings.js";
import { DELETE_MESSAGES_WAITS_SENTENCE, deleteWaits, withRoomSaveLock } from "./memory-commit.js";
import { closeLiveSegmentLocked, closeOwedLocked, finishCutCloseLocked, onSegmentClosed, type SegmentClosed, startTextNow } from "./room-segment-close.js";
import { settleRoom } from "./room-settle.js";
import { cutIsLearned, nextCut, nextShorteningIsRoomCut, oneCallTail, roomShorteningExtension, shorteningDueForSession, worthShortening } from "./room-shortening.js";
import { createWebSearchExtension } from "../../../pi-package/extensions/web-search/index.js";
import { roomCompanySearch } from "./company-search.js";
import { aiSearchPrint, aiSearchesItself, resolveNativeProviderSearchDecision, createNativeProviderSearchExtension } from "../../../pi-package/extensions/web-search/native-provider-search.js";
import fetchUrlExt from "../../../pi-package/extensions/fetch_url/index.js";
import { readAgedToolResultMarker } from "../../../pi-package/extensions/tool-result-aging/index.js";
import { callUsageOf, rowUsageOf } from "./call-usage.js";
import { paidPerUse, spendingStop } from "./spending-limit.js";
import { ROOM_STATE_CUSTOM_TYPE } from "@exxeta/exxperts-runtime";
import { endBrokenOffAnswers } from "./answer-broke-off.js";
import { keepInnerTalkOut } from "./inner-talk.js";
import { ANSWER_NOW, ASKED_AGAIN, stopRepeatingAnswers, WRITE_IT_ANEW } from "./repeating-answer.js";
import { holdStepsToSpendingLimit } from "./spending-limit-steps.js";
import { openWhatWasClosed } from "./saved-sign-ins/start.js";
import { SPENDING_LIMIT_CODE, spendingStopSentence } from "./spending-limit-words.js";
import { emptyAnswer, answerlessCallMovedNothing, modelCallMetadata, resolveUsageAuthType } from "./usage-log.js";
import declinedTurnsExt from "./declined-turns.js";
import { noteAnswered, noteAtLimit } from "./summary-writers.js";
import { undoneInChat } from "./memory-entries-api.js";
import { editNoteKeptOut, keptBeforeNextMessage, lastMessageAuthor, markAppPrompt, markMessageAuthor, markScreenItem, savedMessageEntryId, resentOnPath, notEditableMessageId, notUndoneLine, readEditFrame, replacedItemIds, stepBackForEdit, withEditNote, type NotUndoneLine } from "./edit-last-message.js";
import { keepAppTurnFailure, stepBackFromFailedPrompt, lastShownUserText, returnedPromptFrom, returnedPromptOf, type ReturnedPrompt, settleReturnedPrompt } from "./failed-prompt-step-back.js";
import { addMessageUsage, clearPersistentRoomSettings, lastUserItemIsScheduledPrompt, SCHEDULED_QUESTION_DECLINED, scheduledAnswerKey, scheduledAnswerToolNames } from "./persistent-room-background-execution.js";
import type { CredentialKey } from "./model-not-offered.js";
import { credentialKeyOf, failureCodesOf, failedTurnCredential, noteKeyOutcome, noteUnreached, turnFailureOf, answerStarted, retryFailureOf, failedMessageError, quotaWayOf, compactionFailureOf, contentRefused, notOnAccountLine, notOfferedLine, providerFailureLogFields } from "./model-call-causes.js";
import { namesTogether, NOBODY_ANSWERED, type RoundTable, roundTableJoinOf, roundTableText } from "./round-table.js";
import { roundTableRefusal, roundTableRooms, runRoundTable, skipAtRoundTable } from "./round-table-run.js";
import { ANSWERS_WAITING_FULL, composeOutgoingPromptWithHandoffs, CONSULT_HANDOFF_MAX_PENDING, CONSULT_NOT_JOINED, consultJoinOf, readConsultHandoffQueue } from "./consult-handoff.js";
import { RECONNECT_QUIETLY_CLOSE_CODE, promptOptions, serverHooks, isSharedServer, roomRoleOf, roomSharedWithOthers, roomSharingOf, type LiveSessionJoin } from "./server-hooks.js";
import { sharedRoomLabel } from "./shared-room-label.js";
import { answerAskerOf, releaseAnswerAsker, reserveAnswerAsker, roomAnswerReserved } from "./room-answer-asker.js";
import { type RunAccount, type ScheduledCardStand, scheduledCardStand } from "./scheduled-run-questions.js";
import { appendFewerNotesLine, appendOlderPartLine, appendRoomChangeLine, connectorLinesFor } from "./room-change-line.js";
import { STOP_CUT_ANSWER_SENTENCE, trackLiveConnection, STOP_QUESTIONS_SENTENCE, answerAlreadyEnded, serverStopping, SERVER_STOPPED_REASON, SERVER_STOPPING_SENTENCE, SERVER_STOPPING_CODE, trackRunningWork, holdStopForLastWords } from "./server-stop.js";
import { answerNotKeptWords, diskIsFull, isDiskFullError, messageNotSentFrame, messageNotSentWords, noRoomForMessage, roomNotOpenedWords } from "./full-disk.js";
import { REPO_ROOT, ROOM_FILE_HELD_SENTENCE, roomLock, roomLockBusyInstruction, roomLockBusyStatus } from "./server-install-root.js";
import fs from "node:fs";
import path from "node:path";
import { readAppVersion } from "./whats-new.js";
import { createExxpertsGuideTool } from "./exxperts-guide.js";
import { createRoomPictureTool } from "./pictures/room-pictures.js";
import { kernelRulesNowInForceSection, persistentAgentInstallationSection } from "./persistent-agent-constitution.js";
import { answeringBeside, besideShown, displacedFrame, tellAnswering, tellRoomRenamed, tellHeldBeside, tellQueuedBeside, waitingInAnswer, watchMessagesOnTheirWay, answersFor, answersLast, askedByOf, askerInRoom, askerOf, sameAsker, type Asker, authorOfPerson, begunInLineOf, cardStandFor, notYoursFrame, CONSULT_TOO_LONG, consultRunningIn, consultShownOn, consultShownTo, consultSnapshot, createRoomSocket, dropConsult, heldConsultOf, type HeldConsult, holdConsult, readConsultCard, sendConsultFrame, watchConsults, watchLandings, tellLanded, tellTakesMessages, heldIsTheirs, heldShownTo, itemsShownTo, lineShownTo, OWNER_AND_EDITORS, DETACHED_TURN_LIMIT_MS, DETACHED_TURN_SILENCE_MS, detachedCookingRooms, type DetachedCookingTurnHandle, detachedCookingTurnHandles, type PageFrame, pagePerson, type PersistentRoomLiveSession, type PickShortening, persistentRoomLiveSessions, questionFor, REATTACH_REPLAY_CAP_BYTES, reattachBufferProbe, ROOM_HOST_ENDED, roomPagesChanged, roomQuietSpell, SWITCH_WHILE_ANSWERING_MESSAGE, TEST_INTROSPECTION_ENABLED, trackRoomQuestions, roomHosts, type RoomHost, type RoomPage, type WaitingMessage, type RoomPerson, type RoomSocket, type ScheduledAnswer, type ScheduledAsk, sendersFrame, type TurnRecord, hearConversationDeleted } from "./room-live-sessions.js";
import { app } from "./server-app.js";
import { isLocalPromptDiagnosticsRequest, isPromptDiagnosticsEnabled, remoteDevices, remoteRoomExposure } from "./request-checks.js";
import { recordPersistentRoomPromptDiagnostics, safeDiagnosticIdPart } from "./room-prompt-diagnostics.js";
import type { StepNow } from "./step-now-words.js";
import { getPersistentAgentStatusForMaintenance, getUsablePersistentAgentStatusForNormalUse } from "./room-status.js";
import { deviceRefusedNow, followLinkedRoomModel, followLinkedRoomModelAtOpen, ID_OF_SOMEONE_ELSE, idOfSomeoneElse, LINKED_ROOM_STOPPED, threadItemsCarryAssistantText } from "./room-thread-routes.js";
import { assertNoRememberGeneration, assertPersistentAgentTurnCanBegin, conversationMovedError, keepRunningTurn, turnAskerOf, markSentOn, latestTurnKey, recentTurnKeys, rememberRemovedIds, removedIdsOf, roomFilesUnreadableError } from "./persistent-agent-turns.js";
import { acceptAnswerCut, claimTransfersForMessage, joinConsultAnswer, joinedConsultItems, keepAnsweredCard, refeedsKeptOutAnswer, removeEditedAwayItems, removeJoinedConsult, settleCarriedTransfers, takePendingTransfersForMessage, tellHostOfRoomLines, threadHasUserVisibleTurns } from "./persistent-agent-threads.js";
import { type AwayLimit, awayLimitLine, type CardClosing, concernsFor, cutAnswerPart, endsOnAwayLimitStop, declinedNoticeIdPrefix, failureLineId, isAnswerPartId, isEmptyCut, isServerItemId, keyOfId, sameAuthor, landTurnItems, ofTurn, type MessageAuthor, partialLineId, readMessageAuthor, readShownPrompt, removalsOfOthers, readTurnKey, type ShownPrompt, type ThreadItem, withRunningMessages } from "./thread-items-by-id.js";
import { refuseUnusableRoomFolder, requestGetsLocalPaths } from "./room-settings-routes.js";
import { createRoomFromRoom } from "./room-from-room.js";
import { offerCardId } from "./offer-card-id.js";
import type { MakeRoom } from "./room-jobs/room-offer-tool.js";
import { applyRoomEffortToSession, contextHealthForSession, effortDialOutdated, getWebChatModelRegistry, initialContextHealthForSession, modelContextWindow, modelStatusPayload, recordConversationEffortChoice, roomEffortStatusPayload, roomModelRefusal, webChatModelLabel } from "./ai-models.js";
import { CONSULT_TRIGGER_PROMPT, noAiConnected, consultedRoomModel, consultModelWindow, resolveConsultModel, resolvePersistentAgentBindModel } from "./ai-profile-models.js";
import { resolveLibrarySkillManifest, skillLibraryFingerprint } from "./skills-library.js";
import { roomSkillEntries, roomSkillFolders } from "./skills-executable.js";
import { logProviderCallFailed, recordSummaryUsage, recordUsage, recordWorkerUsage, safeConversationId } from "./usage-recording.js";
import { roleNamesNow } from "./your-name.js";

// Rooms that were written before the current constitution template keep the
// words they were scaffolded with until something re-renders them, and the only
// thing that did was the operator runner — so a room nobody ran a script for
// never learned what a later template teaches. This is that re-render on the
// room's next open, with the same archive copy and event record the runner
// writes, taken BEFORE the room lock and under the open's own gate: a room that
// is merely selected — which is every room the web UI opens, because it saves
// the thread active before it opens the socket — is re-rendered, while a room
// with a turn in flight or held by another surface is not.
//
// It never costs the user the open. A room mid-turn, locked, archived or
// unreadable is opened exactly as it is and catches up at a later open, and the
// reason is said once per room per process rather than on every connect.
const constitutionUpgradeOnOpenSaidFor = new Set<string>();

// Read once, when the server starts: an update restarts it.
const PERSISTENT_ROOM_INSTALLATION_SECTION = persistentAgentInstallationSection({
	version: readAppVersion(REPO_ROOT),
	developmentBuild: fs.existsSync(path.join(REPO_ROOT, ".git")),
});
/** Under an answer that failed while nobody was in the room: some of it was written, or none. */
const AWAY_PARTIAL_SENTENCE = "This response could not be fully finished after you left the room. Send the message again if something is missing.";
const AWAY_FAILURE_SENTENCE = "The response could not be finished after you left the room. Send the message again to retry.";
/** The model is told the person declined the step because they sent a message instead. */
const DECLINED_FOR_MESSAGE_SENTENCE = "The person declined this step and sent a message instead.";
// The most messages one answer holds for its next step: it bounds what one socket can hold. Past it a message is refused, and the page sends it as the next turn.
const MAX_WAITING_STEERS = 20;
// The messages a conversation's answers took while they ran, and those the
// person took back out of the last one, are kept in its room's folder
// (turn-pieces-store.ts), so a window that comes back (a reload, a second
// window, a restart) learns which of its messages are settled and keeps none
// of them, and puts back in the box one it asked to edit. The newest
// TAKEN_STEERS_KEPT only: it bounds what one conversation holds.
const TAKEN_STEERS_KEPT = 50;
// The consults the room's connection keeps as stopped before the server held them, for each asker: more than a page asks at once.
const STOPPED_BEFORE_HELD_KEPT = 20;
const CONSULT_STOPPED_BY_YOU = "Consult stopped by you.";
// The running-turn refusal's message when another message's answer is still being prepared; the page shows its own line for the code.
const ANSWER_BEING_PREPARED = "Another message's answer is being prepared in this room.";
// The same when another answer is already running.
const ANSWER_RUNNING = "Another answer is running in this room.";
// A member's Stop of another person's answer, refused.
const NOT_YOUR_ANSWER = "You can stop only your own answer.";
// Try again under another person's message, refused: it would answer their words as them.
const NOT_YOUR_MESSAGE = "Only the person who sent this message can try it again. You can send a message of your own.";
// What the model is told of a question in a waiting message's answer that no page answered within the quiet spell: its sender was away.
const LINE_QUESTION_DECLINED = "the person this answer is for was not there to answer interactive UI requests.";
// How long a message sent the moment an answer ended waits for that turn to close before the running-turn guard answers it.
const TURN_WINDING_DOWN_WAIT_MS = 1500;
/** How long a page that leaves its room to a task still answers what was on its way. */
const GIVING_WAY_MS = 800;
/** Added to the quiet a due task waits for while the last message was spoken: a call is under way, and nothing may end it. */
const CALL_PAUSE_MS = 14 * 60_000;

/** The reason a room opened on its old constitution, said once per room per process. */
function noteConstitutionUpgradeSkippedOnOpen(agentId: string, reason: string): void {
	if (constitutionUpgradeOnOpenSaidFor.has(agentId)) return;
	constitutionUpgradeOnOpenSaidFor.add(agentId);
	app.log.warn({ agentId, reason }, "room opened without upgrading its constitution");
}

function upgradePersistentRoomConstitutionOnOpen(agentId: string): void {
	// A linked room's constitution is another room's, which it never writes (room-content-source.ts).
	if (isLinkedRoomId(agentId)) return;
	try {
		const instance = createPersistentAgentInstance(agentId);
		const meta = instance.readAgentJson();
		if (!meta) return;
		const l1a = instance.readL1a(meta);
		// A constitution with no template marker at all was not written by this
		// template — a hand-written file, an import, a shape from somewhere else.
		// It is nobody's to re-render silently. The marker's presence is read here
		// rather than taken from the plan, which reads a missing marker as the
		// first generation and would upgrade it.
		if (!/<!--\s*exxeta:persistent-agent:l1a\b/.test(l1a)) {
			noteConstitutionUpgradeSkippedOnOpen(agentId, "the constitution carries no template marker");
			return;
		}
		const marker = parsePersistentAgentL1aMarker(l1a);
		if (marker.templateVersion > PERSISTENT_AGENT_L1A_TEMPLATE_VERSION) {
			noteConstitutionUpgradeSkippedOnOpen(agentId, `the constitution is template v${marker.templateVersion}, newer than the v${PERSISTENT_AGENT_L1A_TEMPLATE_VERSION} this build writes`);
			return;
		}
		const plan = planPersistentAgentConstitutionUpgrade(agentId);
		// Silent on the ordinary path: a room already on the current template
		// opens without a word about it.
		if (plan.action !== "upgrade" || plan.toTemplateVersion !== PERSISTENT_AGENT_L1A_TEMPLATE_VERSION) return;
		const result = upgradePersistentAgentConstitution(agentId, { gate: "on-open" });
		if (result.upgradeId) {
			app.log.info({
				agentId,
				fromTemplateVersion: result.plan.fromTemplateVersion,
				toTemplateVersion: result.plan.toTemplateVersion,
				archivedL1a: result.archivedL1aRelPath,
				eventRecord: result.eventRecordRelPath,
			}, "room constitution upgraded on open");
		}
	} catch (error) {
		// The room opens either way: an upgrade refused because the room is
		// mid-turn or locked is a later open's job, and nothing here may cost
		// this one.
		noteConstitutionUpgradeSkippedOnOpen(agentId, (error as Error).message);
	}
}

/**
 * What a message refused for its credential, before any attempt, keeps of why: the model it was for, so a later
 * look never takes another provider's for it, and its key's state. Nothing for any other refusal, whose line said why.
 */
function refusedCredential(model: { provider?: unknown; id?: unknown } | undefined, credential: CredentialKey | "signed-out" | undefined): Pick<ReturnedPrompt, "notice" | "model" | "key"> {
	if (!credential || !model) return {};
	return { notice: true, model: { provider: String(model.provider ?? ""), model: String(model.id ?? "") }, ...(credential === "signed-out" ? {} : { key: credential }) };
}

const lastThreadItemId = (items: readonly unknown[]): string | null => {
	const last = items[items.length - 1] as any;
	return last ? (String(last.id ?? "") || null) : null;
};

const lastIndexOfItemId = (items: readonly unknown[], id: string): number => {
	for (let i = items.length - 1; i >= 0; i--) if (String((items[i] as any)?.id ?? "") === id) return i;
	return -1;
};

/**
 * On a shared server, the refusal for a conversation whose model the admin
 * took away (its key, its provider or the model itself), in the room's words;
 * null while it can run, and always on the desktop. The conversation keeps its
 * model: it is refused, never moved to another.
 */
function sharedServerConversationModelRefusal(lock: PersistentAgentModelLock | null | undefined): RoomModelUnavailableError | null {
	if (!lock || !isSharedServer()) return null;
	const catalog = createRoomModelCatalog();
	const availability = catalog.availability(lock, "conversation");
	return availability.ok ? null : roomModelRefusal({ stored: lock, chosen: lock, effective: null, source: "room", reason: availability.reason }, "conversation", catalog);
}

/**
 * Whether another connection wrote to the chat since this session read it: the file's last entry is one it doesn't
 * hold. What it added from where it stood would split the chat in two, and the assistant reads only one of them.
 */
function chatWentOnWithout(manager: { getSessionFile?(): string | undefined; getEntry?(id: string): unknown } | undefined): boolean {
	const file = manager?.getSessionFile?.();
	if (!file || !manager?.getEntry) return false;
	let fd: number | undefined;
	try {
		fd = fs.openSync(file, "r");
		const size = fs.fstatSync(fd).size;
		for (let length = Math.min(size, 64 * 1024); length > 0; length = Math.min(size, length * 8)) {
			const tail = Buffer.alloc(length);
			fs.readSync(fd, tail, 0, length, size - length);
			const lines = tail.toString("utf8").split("\n");
			// The first line is cut short unless the whole file was read, and a line a kill left half written is no entry.
			for (const line of (length < size ? lines.slice(1) : lines).reverse()) {
				let entry: { type?: unknown; id?: unknown } | null = null;
				try { entry = JSON.parse(line); } catch { continue; }
				if (typeof entry?.id === "string") return entry.type !== "session" && !manager.getEntry(entry.id);
			}
			if (length === size) return false;
		}
	} catch {
		// Not written yet, or unreadable: the session goes on from what it holds.
	} finally {
		if (fd !== undefined) fs.closeSync(fd);
	}
	return false;
}

/** A turn's own prompt in the thread file: a message the room took while it answered (`steered`) is part of that turn, never a prompt of its own. */
/** Whether a frame from a page asks another room (a `consult`); one that does not parse does not. */
function isConsultFrame(raw: Buffer): boolean {
	try { return JSON.parse(raw.toString())?.type === "consult"; } catch { return false; }
}

function isPromptItem(item: unknown): boolean {
	return (item as any)?.kind === "user" && (item as any)?.steered !== true;
}

/**
 * Where a failed message's words went (giveBack): held for its sender; back in the waiting line, begun, past its sender's
 * held limits; or still offered, for its sender's box, while the line waits.
 */
type GaveBack = "held" | "in line" | "kept back";

/**
 * Whether a turn may take the key its page named (thread-items-by-id.ts): a
 * key the conversation used before, or one an item of the file other than
 * the message itself carries, makes the turn old-style. A Try again adds no
 * message, so its key must be new to the file. A file that can't be read
 * says no. `waited`: a message of the waiting line, whose id only its sender
 * holds and which the line runs once (its begun mark): one whose start was
 * refused after its turn took the key starts again under it.
 */
function keyFreeInConversation(agentId: string, threadId: string, key: string, continued: boolean, waited = false): boolean {
	if (!waited && recentTurnKeys(agentId, threadId).includes(key)) return false;
	let items: unknown[];
	try {
		items = getPersistentAgentThread(agentId, threadId)?.items ?? [];
	} catch {
		return false;
	}
	return items.every((item) => {
		const id = String((item as any)?.id ?? "");
		if (keyOfId(id) === key) return false;
		return id !== key || (!continued && isPromptItem(item) && (item as any)?.landed !== true);
	});
}

/** What handling one frame leaves for its end: whether it asked for an answer, and whether it began a turn of its own. */
// `letHeldGo`: the held messages a page's message is sent in place of leave the held list, once (handleSocketMessage);
// `refused`: the room refused that message by its id, and whether its page keeps it waiting (`waits`) or shows it not sent.
type HeldHandBack = { askedForAnswer?: boolean; began?: boolean; letHeldGo?: () => void; refused?: { waits: boolean }; wayBackEnds?: () => void };
/** A pick getting the chat ready (shortenForPick), and what ended it: a Stop, or its session ending (a reload, a Forget). */
type PickUnderWay = { stopped: "stop" | "gone" | null; whenStopped: Promise<void>; stop(why: "stop" | "gone"): void };
/**
 * A waiting message of the room's line the host answers (resumeLine), never a page's frame: the entry, the person
 * the answer is for, whether its turn began, and what refused it before that.
 */
// `gone`: its start found it no longer claimed in the line (an add-back held it for its sender), so the line goes on.
type LineTurn = { readonly entry: LineEntry; readonly asker: Asker; began?: true; gone?: true; refused?: { code: string; message: string }; returned?: ReturnedPrompt };
/** What the next message needs to know of the last turn that had a prompt. */
type PromptTurnStart = { anchorItemId: string | null | undefined; earlierPromptsAfterAnchor: number; promptKept: boolean; questionId?: string };

/**
 * How many prompts of earlier turns the thread file still lacks as a message
 * arrives: they will be saved after this turn's start anchor. The page saves
 * a message about half a second after it is sent, so a quick follow-up can
 * arrive before the previous turn's prompt is in the file. Read from the file
 * past the previous turn's anchor, so the count settles back to 0 as soon as
 * the saves catch up. A prompt handed back to the box is not expected there.
 */
function earlierPromptsAwaitingSave(items: readonly unknown[], previousTurn: PromptTurnStart | null): number {
	if (!previousTurn || previousTurn.anchorItemId === undefined) return 0;
	const startIndex = previousTurn.anchorItemId === null ? -1 : lastIndexOfItemId(items, previousTurn.anchorItemId);
	if (previousTurn.anchorItemId !== null && startIndex < 0) return 0;
	const savedSince = items.slice(startIndex + 1).filter(isPromptItem).length;
	return Math.max(0, previousTurn.earlierPromptsAfterAnchor + (previousTurn.promptKept ? 1 : 0) - savedSince);
}

/**
 * The last item in the thread file that belongs to earlier turns, read when a
 * turn lands or a page steps back into it: everything after it is the turn's
 * own and may be superseded. Past the start anchor the page saves the
 * earlier prompts it had not saved yet, then this turn's prompt, then this
 * turn's content, so this turn's prompt is the user item after those; with
 * none, nothing of this turn is saved yet. `earlierPromptsAfterAnchor` is
 * null for a continued turn, which has no prompt of its own; it and an
 * unknown or missing start anchor keep their own rule.
 */
function earlierTurnsAnchorItemId(items: readonly unknown[], startAnchorItemId: string | null | undefined, earlierPromptsAfterAnchor: number | null): string | null | undefined {
	if (earlierPromptsAfterAnchor === null || startAnchorItemId === undefined) return startAnchorItemId;
	const startIndex = startAnchorItemId === null ? -1 : lastIndexOfItemId(items, startAnchorItemId);
	if (startAnchorItemId !== null && startIndex < 0) return startAnchorItemId;
	let promptIndex = -1;
	let earlierPrompts = 0;
	for (let i = startIndex + 1; i < items.length && promptIndex < 0; i++) {
		if (!isPromptItem(items[i])) continue;
		if (earlierPrompts === earlierPromptsAfterAnchor) promptIndex = i;
		else earlierPrompts++;
	}
	const lastEarlierIndex = promptIndex >= 0 ? promptIndex - 1 : items.length - 1;
	if (lastEarlierIndex < 0) return null;
	return String((items[lastEarlierIndex] as any)?.id ?? "") || startAnchorItemId;
}

// The query of a connection's address, where a page says what it can do.
const connectQuery = (req: FastifyRequest): string => String((req as any).url ?? (req as any).raw?.url ?? "").split("?")[1] ?? "";
// The page can step back into a running turn (reattach=1) and follow its
// record past the limit, which starts at a message (TurnRecord): it saves
// nothing of such an answer and reads the landing at its end.
const followsRecord = (params: URLSearchParams): boolean => params.get("reattach") === "1" && params.get("follow") === "1";
// It only hands over what waited for this room, and goes (phone/send-left.ts): it shows nobody the answer.
const handsOver = (params: URLSearchParams): boolean => params.get("handover") === "1";

/** What a viewing-only device's page may say: it came into view, and whether its connection still stands. */
const LOOKING_FRAMES: unknown[] = ["conversation_seen", "still_here"];

// No HEAD route: Fastify adds one for every GET, and the websocket plugin
// leaves it alone, so HEAD /ws would run this handler without a socket.
app.get("/ws", { websocket: true, exposeHeadRoute: false }, async (socket, req) => {
	// When this connection's room was last active, or null while it is busy (server-hooks.ts, connectionOpened).
	let quietSince = (): number | null => null;
	serverHooks().connectionOpened?.(req, socket, () => quietSince());
	// A page back from a phone's sleep asks whether its connection still stands: the page itself still calls a dead one open.
	socket.on("message", (raw: Buffer) => { if (raw.length < 40 && raw.toString().includes('"still_here"')) try { socket.send('{"type":"still_here"}'); } catch {} });
	const params = new URLSearchParams(connectQuery(req));
	const conversationId = safeConversationId(params.get("conversationId") || "");
	const persistentAgentIdRaw = String(params.get("persistentAgentId") ?? "").trim();
	const isPersistentAgentSession = Boolean(persistentAgentIdRaw);
	if (!isPersistentAgentSession) {
		const openedAt = Date.now();
		quietSince = () => openedAt;
		// The web UI is rooms-only. It still opens a bare socket from All rooms before
		// a room is picked; keep that connection as an inert no-op session so the
		// UI's connection indicator works, but never create an agent session.
		socket.on("message", (raw: Buffer) => {
			let msg: any;
			try { msg = JSON.parse(raw.toString()); } catch { return; }
			if (msg?.type === "prompt") {
				try { socket.send(JSON.stringify({ type: "error", message: "This server only hosts persistent-agent rooms. Open a room to chat." })); } catch {}
			}
		});
		return;
	}
	// The socket is open from the upgrade onward, but this handler binds the
	// session before it can attach the real message listener below, and a
	// client is entitled to send its first frame the moment the socket opens.
	// Anything arriving in that window would reach a socket with no listener
	// and be dropped without a trace: no error, no log, and a client waiting
	// forever for an answer to a message the server never saw. So the window
	// is covered from the first synchronous line — early frames are held and
	// replayed in order once the listener exists. The hold is bounded because
	// a client that floods the window must not be able to grow this queue
	// without limit; past the bound the connection is refused outright rather
	// than half-answered.
	const framesBeforeListener: Buffer[] = [];
	let framesBeforeListenerOverflowed = false;
	const holdFrameUntilListener = (raw: Buffer) => {
		if (framesBeforeListener.length >= 64) { framesBeforeListenerOverflowed = true; return; }
		framesBeforeListener.push(raw);
	};
	socket.on("message", holdFrameUntilListener);

	const status = getUsablePersistentAgentStatusForNormalUse(persistentAgentIdRaw);
	try {
		assertPersistentAgentAcceptsSession(status);
	} catch (error) {
		// A room holding as many remembered conversations as it can: a bare close
		// reads as a lost connection and the client redials into the same refusal.
		// A coded frame lets it stand down and name the way out. A room hidden
		// from a remote device still fails as a missing room does, below.
		const entries = status.recentContext?.fullEntries ?? 0;
		const roomFull = status.exists && (status.status === "ready" || status.status === "needs_absorb") && entries >= RECENT_CONTEXT_BLOCK_CAP;
		const hiddenFromDevice = !!(req as any).exxRemoteDevice && remoteRoomExposure.isHidden(status.id);
		if (!roomFull || hiddenFromDevice) throw error;
		const message = `${status.displayName || "This room"} holds ${entries} remembered conversations, as many as it can. Memorize them from Maintain on its card in Rooms to start a new conversation.`;
		try { socket.send(JSON.stringify({ type: "error", code: "room_full", message })); } catch {}
		socket.close();
		return;
	}
	// Remote devices: a hidden room's socket fails exactly like a
	// nonexistent room's (same thrown shape as the unknown-room path above),
	// and capability is re-derived from the device record at attach, with
	// anything that is not exactly "full" treated as read-only.
	const remoteDeviceForSession = (req as any).exxRemoteDevice as { id: string; capability?: string } | undefined;
	if (remoteDeviceForSession && remoteRoomExposure.isHidden(status.id)) {
		const hiddenError = new Error(`persistent agent not found: ${status.id}`);
		(hiddenError as any).statusCode = 404;
		throw hiddenError;
	}
	const remoteReadOnlySession = Boolean(remoteDeviceForSession && remoteDeviceForSession.capability !== "full");
	if (remoteReadOnlySession) {
		// Attached synchronously, before any session setup can stall or fail:
		// a read-only device's frames are refused from the first byte, and the
		// refusal does not depend on the room session coming up (the socket
		// stays open as an observer for server-pushed events). The main
		// message handler below additionally drops these frames silently, so
		// the held-frame replay cannot act on them either.
		socket.on("message", (raw: Buffer) => {
			try { if (LOOKING_FRAMES.includes(JSON.parse(raw.toString()).type)) return; } catch {}
			try { socket.send(JSON.stringify({ type: "error", message: "This device is set to viewing only. Change it on the computer to interact remotely.", code: "remote_read_only" })); } catch {}
		});
	}
	const persistentAgentIdForSession = status.id;
	quietSince = () => roomHosts.get(persistentAgentIdForSession)?.quietSince() ?? null;
	const promptDiagnosticsEnabledForConnection = isPromptDiagnosticsEnabled() && isLocalPromptDiagnosticsRequest(req);
	const persistentConversationId = conversationId ?? `local_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
	let persistentAgentThreadForSession: ReturnType<typeof getPersistentAgentThread> = null;
	let persistentAgentThreadLoadError: Error | null = null;
	let persistentRoomRestoredLiveThreadContext: ReturnType<typeof buildPersistentRoomRestoredLiveThreadContext> = null;
	try {
		persistentAgentThreadForSession = getPersistentAgentThread(persistentAgentIdForSession, persistentConversationId);
		if (persistentAgentThreadForSession?.runtime.kind === "transcript-recap-v1") {
			// Restoring happens as a session binds, so a turn in flight here means
			// one adopted from another connection. Only then is a streaming mark
			// describing something genuinely still being written.
			const turnAtRestore = getPersistentAgentActiveTurnState(persistentAgentIdForSession, persistentConversationId);
			persistentRoomRestoredLiveThreadContext = buildPersistentRoomRestoredLiveThreadContext(
				persistentAgentThreadForSession.items ?? [],
				turnAtRestore.state === "running" || turnAtRestore.state === "cancelling",
			);
		}
	} catch (error) {
		persistentAgentThreadLoadError = error instanceof Error ? error : new Error(String(error));
	}
	let persistentRoomRestoredLiveThreadPending = Boolean(persistentRoomRestoredLiveThreadContext);
	// Web is the business/user workspace. Coding/filesystem/shell work is CLI-only.
	const persona = "business";
	process.env.EXXETA_PERSONA = persona;

	const connectionId = `ws_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
	// Wire-level trace of this conversation (EXXETA_STREAM_TRACE=1): the
	// evidence recorder for streaming bugs that only reproduce against real
	// providers. See stream-trace.ts for what is (and is not) written.
	const streamTrace = createStreamTrace({ agentId: persistentAgentIdForSession, conversationId: persistentConversationId, connectionId });

	// Advisory lock: a persistent room may be driven from only one place at a
	// time (web vs CLI), so the shared thread file is not clobbered. If the room
	// is already active elsewhere, refuse this connection with a clear message.
	const roomLockOwner = { surface: "web", connectionId, pid: process.pid, label: persistentAgentIdForSession };
	let roomLockHeartbeat: ReturnType<typeof setInterval> | null = null;
	const releaseRoomLockNow = () => {
		if (roomLockHeartbeat) { clearInterval(roomLockHeartbeat); roomLockHeartbeat = null; }
		try { roomLock.release(persistentAgentIdForSession, roomLockOwner); } catch {}
	};
	// The detached cooking turn this connection stepped back into.
	// Claimed synchronously below (before any await), adopted once the session
	// is bound. Null on the ordinary connect path.
	let claimedCookingTurn: DetachedCookingTurnHandle | null = null;
	// Reattach is OPT-IN, declared by the client on the connect URL. A client
	// that does not declare it (an older bundle in a stale tab) would ignore
	// turn_reattach, double-render the replay under its persisted partial and
	// then PERSIST the duplicated transcript over the clean landing write; such
	// clients keep the older room_cooking bounce they understand.
	const clientSupportsReattach = params.get("reattach") === "1";
	// A page that can also follow a record past the limit, which starts at a
	// message (TurnRecord), says so too; any other keeps the bounce there.
	const clientFollowsRecord = followsRecord(params);
	// Only a page in front of its person says so on the connect URL; any other
	// bind (a hidden tab's reconnect, an older bundle) leaves the "Response
	// ready" mark, so "seen" means the person has looked.
	const bindIsSeen = params.get("visible") === "1";
	/** Whoever is connected only hands messages over, so an answer that ends now was seen by nobody. */
	const onlyHandsOver = (): boolean => {
		if (!isSharedServer()) return handsOver(params);
		const host = roomHosts.get(persistentAgentIdForSession);
		return !!host?.hasPage(() => true) && !host.hasPage((page) => !handsOver(new URLSearchParams(connectQuery(page.req))));
	};
	let unseenLandingAtBind: ReturnType<typeof getPersistentAgentUnseenLandedAnswer> = null;
	// On a shared server a room has one live session, its host, which every page on it shares: a page of a room
	// with a host on this conversation joins it and binds nothing of its own (room-live-sessions.ts, roomHosts).
	const pageSocket = socket;
	// A page naming a conversation the room has left (another page made a newer one, Remember or Forget moved it) is
	// sent to the room's own and binds nothing: the frame says whether the old one was forgotten.
	if (isSharedServer()) {
		let roomConversationId: string | null = null;
		let forgot = false;
		try {
			const runtime = getPersistentAgentRuntimeState(persistentAgentIdForSession);
			roomConversationId = runtime.state === "idle" ? null : runtime.activeThreadId;
			forgot = persistentAgentThreadForSession?.state === "closed" && persistentAgentThreadForSession.closedReason === "memento";
		} catch {}
		if (roomConversationId && roomConversationId !== persistentConversationId) {
			try { socket.send(JSON.stringify({ type: "room_moved", conversationId: roomConversationId, forgot })); } catch {}
			try { socket.close(); } catch {}
			return;
		}
	}
	const joinedHost = isSharedServer() ? roomHosts.get(persistentAgentIdForSession) : undefined;
	if (joinedHost && joinedHost.conversationId === persistentConversationId) {
		// Only a page the host lets in has seen the room's landing.
		const admitted = () => { if (bindIsSeen) try { clearPersistentAgentUnseenLandedAnswerForBind(persistentAgentIdForSession, persistentConversationId); } catch {} };
		void joinedHost.join({ socket: pageSocket, req }, { frames: framesBeforeListener, overflowed: () => framesBeforeListenerOverflowed, stopHolding: () => pageSocket.off("message", holdFrameUntilListener) }, admitted).catch((error) => {
			app.log.warn({ err: error }, "a page could not join the room's live session");
			try { pageSocket.close(); } catch {}
		});
		return;
	}
	// Set when this connection's turn was ended by force: its session is gone, so it takes nothing more and its pages open the room again.
	let retired = false;
	// The host this connection becomes on a shared server: its room socket, and the join it offers once bound.
	let roomSocket: RoomSocket | null = null;
	// Set where this connection becomes the room's host: gives the room up, the lock with it.
	let letRoomGo: () => void = () => releaseRoomLockNow();
	// The first page as the room socket holds it: its frames from before the listener name the same page, so a reply finds it.
	let firstPage: RoomPage | undefined;
	let offerJoin: (join: RoomHost["join"] | null) => void = () => {};
	// Set once bound: what the host does when the room's conversation becomes another one.
	let followRoom: (conversationId: string) => void = () => {};
	// The room moved on while an answer ran: the host ends once it has settled.
	let endHostAfterAnswer = false;
	// When a page last sent something or an answer last ended: a due schedule waits for a quiet spell after it.
	let roomActiveAt = Date.now();
	// Whether the last message was spoken in a call.
	let spokeLast = false;
	// Set once bound: roomActiveAt, or null while the room is busy (RoomHost.quietSince).
	let roomQuietSince = (): number | null => null;
	// A due schedule the host runs as its conversation's answer: what refused it, whether it began, what it spent and how it ended.
	type ScheduledTurn = {
		ask: ScheduledAsk;
		refused?: { code: string; message: string };
		began?: true;
		usage?: ScheduledAnswer["usage"];
		ended?: { turnId: string; reason: string; stoppedByServer: boolean; text: string; declined: string[] };
		/** The tools the session offered before the answer, put back at its end; and the declined questions noted before it. */
		toolsBefore?: { session: unknown; names: string[] };
		declinedBefore?: number;
		/** It was told once that no step did what it said. */
		toldNotDone?: true;
	};
	// The scheduled answer running now, from its turn's start to its end.
	let scheduledTurn: ScheduledTurn | null = null;
	// The chat model asked for a learn in this answer (persistent-room-learn-now-tool.ts): it starts once the answer ends.
	let learnNowAsked = false;
	// The answer running now as the forget tool reads it (persistent-room-forget-tool.ts): what the person typed for it,
	// the page its message came from, whether it has read anything besides their words, and whether the tool ran.
	// startsAfter: a Try again's failed message starts after this entry, so a forget in it keeps that message out of learning too.
	let forgetTurn: { typed: string[]; startsAfter?: string | null; from: RoomPage | undefined; read: boolean; /** The AI's company searched the web, which may leave no trace in the answer. */ searched?: true; ran: boolean; repeatsOff?: true; told?: true; /** Told so, it said once more that the note is gone. */ insisted?: true; turnedAway?: "now" | "told"; toldAnew?: true; toldUndone?: string[]; sent?: { sessionFile: string | undefined; at: TurnAtSend } } = { typed: [], from: undefined, read: false, ran: false };
	// Set once bound: runs a due schedule through the prompt branch of this connection's handler.
	let runScheduledAnswer: (ask: ScheduledAsk) => Promise<ScheduledAnswer> = async () => { throw Object.assign(new Error("The room's live session ended."), { code: ROOM_HOST_ENDED }); };
	// Set once bound on a shared server: answers the waiting line's next message when the room is free. `again`: something
	// changed that may let a head that was refused start now (a turn ended, a model switch, the host bound).
	let resumeLine: (again?: boolean) => void = () => {};
	// Set once bound: gives a failed message's words back to its sender as their held message, marked not sent.
	let giveBack: (returned: ReturnedPrompt, author: MessageAuthor | undefined, entry?: LineEntry, into?: string) => Promise<GaveBack> = async () => "kept back";
	// The words the room's other conversations still hold for people come here (room-held-words.ts takeBackLeftBehind), one
	// run at a time: before the first page's ready, on a shared server before each joining page's, and once a held message
	// leaves this conversation's list. `heldChanged` tells the pages already in the room.
	let takingBack: Promise<void> = Promise.resolve();
	// The run that waits behind the one in flight, and the pages to tell after it: later asks join it.
	let nextTakeBack: { readonly run: Promise<void>; readonly tell: Set<() => void> } | undefined;
	// On a shared server, how many times the room was forgotten, read in each take-back, so every ready, which waits for
	// one, carries it as it is then; undefined when the records could not be listed, which the ready says as null.
	let roomForgets: number | undefined;
	const takeBack = (heldChanged?: () => void): Promise<void> => {
		if (nextTakeBack) {
			if (heldChanged) nextTakeBack.tell.add(heldChanged);
			return nextTakeBack.run;
		}
		const tell = new Set<() => void>(heldChanged ? [heldChanged] : []);
		const run = takingBack.then(async () => {
			nextTakeBack = undefined;
			try {
				await takeBackLeftBehind(persistentAgentIdForSession, persistentConversationId, { stillHere: () => !retired, heldChanged: () => { for (const told of tell) told(); }, log: app.log });
			} finally {
				// Read whether the take-back worked or not: the ready that waits for it carries the count as it is now.
				if (isSharedServer()) roomForgets = await forgetsOf(persistentAgentIdForSession);
			}
		}).catch((error) => { app.log.warn({ err: error }, "held messages left behind could not be held again"); });
		nextTakeBack = { run, tell };
		takingBack = run;
		return run;
	};
	// Turns this connection began, counted, so a message's handling knows whether it began one.
	let turnsBegun = 0;
	// Who may join the host, asked of the edition once as it opens, with this page's request.
	let joinAnswer: ((joinReq: typeof req) => LiveSessionJoin | Promise<LiveSessionJoin>) | undefined;
	// An answer another window holds comes along to the one the person looks at now: a question left open at the computer
	// is answered on the phone. The claim below then finds it as it finds any answer nobody watches. Not for a device
	// that may only look: it would take the question from where it can be answered.
	const elsewhere = bindIsSeen && clientSupportsReattach && remoteDeviceForSession?.capability !== "read-only" ? answeringBeside(persistentAgentIdForSession, persistentConversationId)?.session ?? persistentRoomLiveSessions.get(persistentAgentIdForSession) : undefined;
	if (elsewhere?.conversationId === persistentConversationId) {
		await elsewhere.handOver(!!remoteDeviceForSession);
		if (pageSocket.readyState !== pageSocket.OPEN) return;
	}
	{
		// A detached turn still cooking for THIS conversation no longer bounces
		// the connection: the session claims it here and adopts it
		// after binding, so the user steps back into the answer being written.
		// The lock acquire below is then the ordinary web-over-web takeover;
		// the detaching connection's release and heartbeat are owner-checked,
		// so they go inert the moment the lock record changes hands.
		const cookingHandle = detachedCookingTurnHandles.get(persistentAgentIdForSession) ?? null;
		const roomHasCookingTurn = !!(cookingHandle && !cookingHandle.settled);
		if (roomHasCookingTurn && cookingHandle.conversationId === persistentConversationId && clientSupportsReattach && (clientFollowsRecord || cookingHandle.record() === "whole")) {
			claimedCookingTurn = cookingHandle;
		} else if (roomHasCookingTurn || detachedCookingRooms.has(persistentAgentIdForSession)) {
			// A cooking room asked for under a DIFFERENT conversation id (stale
			// client state): reattach cannot bind that thread, so the honest
			// refusal stays; so does a page that can't step back in, or can't
			// follow the record past its limit. Keyed on the HANDLE, not only the cooking set:
			// adopt() clears the set while an adopter watches, and without this
			// room-level key a stale-conversation connection would sail past the
			// bounce into a web-over-web lock takeover, stealing the cooking
			// turn's lock mid-stream. `code` is the client's detach-vs-death
			// signal: the original drop delivers nothing (the network is gone),
			// so the signal rides on this reconnect bounce.
			try { socket.send(JSON.stringify({ type: "error", code: "room_cooking", message: "This room is currently finishing a response in the background. The answer is saved into the conversation when it is done; open the room again then." })); } catch {}
			try { socket.close(); } catch {}
			return;
		}
		// The last moment the constitution can be re-rendered for this open: the
		// upgrade refuses while the lock is held, and the boot prompt below is
		// built from the file this leaves behind.
		upgradePersistentRoomConstitutionOnOpen(persistentAgentIdForSession);
		const acquired = roomLock.tryAcquire(persistentAgentIdForSession, roomLockOwner);
		if (!acquired.ok) {
			claimedCookingTurn = null;
			const busyStatus = roomLockBusyStatus(acquired.heldBy);
			const instruction = roomLockBusyInstruction(acquired.heldBy);
			// The page words the time, on the clock of whoever reads it.
			const since = acquired.heldBy ? { since: acquired.heldBy.acquiredAt } : {};
			// Its own task has the room: the page shows it at work and opens the room again after it, by this code.
			const run = acquired.heldBy?.surface === "scheduler" && !isSharedServer() ? scheduledRunsNow().find((each) => each.roomId === persistentAgentIdForSession) : undefined;
			const onTask = acquired.heldBy?.surface === "scheduler" ? { code: "room_on_task", ...(run ? { task: run.name, runId: run.runId } : {}) } : {};
			// Another window never keeps this one out: a page takes the room over from a page. When that failed, the lock's file couldn't be written.
			const message = acquired.heldBy?.surface === "scheduler" ? `This room is currently ${busyStatus}. ${instruction}` : diskIsFull() ? roomNotOpenedWords() : ROOM_FILE_HELD_SENTENCE;
			try { socket.send(JSON.stringify({ type: "error", ...onTask, ...since, message })); } catch {}
			try { socket.close(); } catch {}
			return;
		}
		// In the lock's own tick, so two pages opening at once make one host. From here the connection's socket is the
		// room's, so every listener below hears the last page leave, not the first.
		if (isSharedServer() && !roomHosts.has(persistentAgentIdForSession)) {
			firstPage = { socket: pageSocket, req };
			try { joinAnswer = serverHooks().liveSessionJoins?.(req); } catch {}
			const room = createRoomSocket(firstPage);
			const offered = new Promise<RoomHost["join"] | null>((resolve) => { offerJoin = resolve; });
			// Given up before the caller goes on: a delete takes the lock itself, and no heartbeat may write into a room that went.
			const letGo = () => {
				if (roomHosts.get(persistentAgentIdForSession) === host) roomHosts.delete(persistentAgentIdForSession);
				releaseRoomLockNow();
			};
			letRoomGo = letGo;
			const host: RoomHost = {
				conversationId: persistentConversationId,
				join: async (page, held, admitted) => {
					// Taken in the page's own tick: its first page leaving while this one joins (a page's opening leaves its first
					// connection as its save answers) leaves the host to this page instead of ending it.
					const joined = room.holdFor(page);
					try {
						const join = await offered;
						if (join) return await join(page, held, admitted);
						// The host was closed, or failed, before it could take anyone: the page opens the room again at once, saying
						// nothing, as nothing was lost.
						try { page.socket.close(RECONNECT_QUIETLY_CLOSE_CODE, "room_host_ended"); } catch {}
					} finally {
						joined();
					}
				},
				cutAnswer: () => {
					void cutRunningAnswer().catch((error) => app.log.warn({ err: error }, "cutting the room's answer failed"));
				},
				roomGone: (how) => {
					letGo();
					room.send(JSON.stringify({ type: "room_gone", how }));
					room.close();
				},
				deleteBegins: () => {
					letGo();
					// A delete that failed leaves the room as it was: its pages open it again, never told it went.
					return (landed) => {
						if (landed) room.send(JSON.stringify({ type: "room_gone", how: "deleted" }));
						room.close();
					};
				},
				lastActivityAt: () => roomActiveAt,
				quietSince: () => roomQuietSince(),
				runScheduled: async (ask) => {
					if (!(await offered)) throw Object.assign(new Error("The room's live session ended."), { code: ROOM_HOST_ENDED });
					return runScheduledAnswer(ask);
				},
				pointerMoved: (conversationId) => {
					// From now on a page opening the room starts the new conversation's host.
					if (roomHosts.get(persistentAgentIdForSession) === host) roomHosts.delete(persistentAgentIdForSession);
					followRoom(conversationId);
				},
				pendingTransfersChanged: (blocks) => {
					room.send(JSON.stringify({ type: "pending_transfers", blocks }));
				},
				roomChangeLines: (lines, after) => {
					room.sendEach((page) => JSON.stringify({ type: "room_change_line", items: itemsShownTo(page.req, persistentAgentIdForSession, lines), ...(after !== undefined ? { after } : {}) }));
				},
				memoryChanged: () => {
					// Only a page whose person may use the room now: the frame's timing alone would tell anyone else when its notes changed.
					const frame = JSON.stringify({ type: MEMORY_CHANGED_FRAME, agentId: persistentAgentIdForSession });
					room.sendEach((page) => {
						const who = pagePerson(page.req);
						return who && senderMayUseRoom(persistentAgentIdForSession, who) ? frame : undefined;
					});
				},
				holdWordsAway: () => {
					void holdSteersAway();
					void claimedCookingTurn?.holdSteersAway();
					holdLineOfThoseAway();
				},
				hasPage: (test) => room.someOpen(test),
			};
			roomHosts.set(persistentAgentIdForSession, host);
			room.on("pages", () => roomPagesChanged(persistentAgentIdForSession));
			room.on("close", () => {
				if (roomHosts.get(persistentAgentIdForSession) === host) roomHosts.delete(persistentAgentIdForSession);
				offerJoin(null);
			});
			roomSocket = room;
			socket = room as unknown as typeof socket;
		}
		// The cooking turn's lock record is this connection's now: register who
		// releases it, so the settle path can free it even if this connection
		// dies before the adopt, and how to tell this connection if a NEWER
		// claim displaces it while it is still binding (the adopt upgrades the
		// hook to the adopter flavor). A displaced mid-bind claimant has no
		// lock, no heartbeat and a pre-landing thread snapshot, so the only
		// coherent outcome is the honest frame and a close; raw socket.send
		// because the closure's `send` is declared later in this scope.
		claimedCookingTurn?.claim(connectionId, releaseRoomLockNow, (onPhone) => {
			claimedCookingTurn = null;
			try { socket.send(JSON.stringify(displacedFrame(onPhone, !!remoteDeviceForSession))); } catch {}
			try { socket.close(); } catch {}
		}, !!remoteDeviceForSession);
		roomLockHeartbeat = setInterval(() => roomLock.heartbeat(persistentAgentIdForSession, roomLockOwner), 30_000);
		// A page in view is binding to this room: whatever landed unseen in THIS
		// conversation is about to be seen in the transcript, so its marker's
		// job is done (the away-notice clear). A badge
		// for an answer waiting in another conversation of this room survives a
		// bind that never opens it.
		if (bindIsSeen) try { clearPersistentAgentUnseenLandedAnswerForBind(persistentAgentIdForSession, persistentConversationId); roomOpenedAfterJobs(persistentAgentIdForSession); } catch {}
		// A hidden page loads what has landed as it binds: the landing it may
		// clear later, when it comes into view (conversation_seen).
		else try { unseenLandingAtBind = getPersistentAgentUnseenLandedAnswer(persistentAgentIdForSession); } catch {}
		// Register release immediately so the lock is freed even if later session
		// setup throws or the connection drops before the main close handler.
		// A turn detached by the disconnect keeps the lock — the
		// heartbeat keeps running and the prompt handler releases after the
		// finished answer lands in the thread file.
		socket.on("close", () => {
			if (turnKeepsCookingOnClose()) return;
			// Leaving (or dying) while a claimed cooking turn is still in
			// flight re-detaches it. The lock this connection took over stays
			// held for the cooking turn (this closure's heartbeat keeps it
			// fresh); the settle path releases it through the handle's claim.
			const cooking = claimedCookingTurn;
			if (cooking && !cooking.settled && cooking.claimantConnectionId === connectionId) {
				cooking.redetach(connectionId);
				return;
			}
			releaseRoomLockNow();
		});
	}

	// Rooms are single-owner: the persistent agent itself.
	const activeOwner = persistentAgentIdForSession;

	let session: Awaited<ReturnType<typeof createAgentSession>>["session"] | null = null;
	// This host's record writer, lent while it holds the conversation (room-held-words.ts registerRecordHost); taken back as the host ends.
	let lentRecord: (() => void) | undefined;
	type PersistentWebTurnTerminalReason = "completed" | "cancelled" | "failed" | "disconnect_cancelled";
	type ActivePersistentWebTurn = {
		turnId: string;
		/** When the turn began (epoch ms), from the active-turn record. */
		startedAt?: number;
		terminalReason?: PersistentWebTurnTerminalReason;
		abortPromise?: Promise<void>;
		/** Bounds every stop of the turn, whoever asked for it. */
		readonly stopLimit: StopLimit;
		/** The ids of the lines the conversation held as the first stop began. */
		linesAtStop?: ReadonlySet<string>;
		promptSettled: boolean;
		/** Set when a server stop ended the turn: its end events carry it, and a landing after its person left uses the cut answer's sentence. */
		stoppedByServer?: true;
		/** A server stop took a question away that waited for the person. */
		askedAtStop?: true;
		/** Set when the person's message cut the turn rather than their Stop. */
		stoppedForNext?: true;
		/** How many characters of the answer being written the page had shown at the cut or the Stop. */
		shownAtStop?: number;
		/** Set when an away limit stopped the turn while nobody was in the room: its line names the limit. */
		awayLimit?: AwayLimit;
		/** Who answers the turn's questions, when a page's message started it on a room's one session. */
		asker?: Asker;
		/** Whose account a scheduled run's turn acts under, recorded as the run started (ScheduledAsk). */
		account?: RunAccount;
		/** On a shared server, who stopped the turn: the line after it says so. */
		stoppedBy?: MessageAuthor;
	};
	let activePersistentWebTurn: ActivePersistentWebTurn | null = null;
	// From a turn's end until the prompt handler records its finish: a
	// message the page sends the moment the answer ended (the next one after a
	// cut) waits for that finish instead of being refused as a running turn.
	let turnWindingDown: { turnId: string; done: Promise<void>; finish: () => void } | null = null;
	// From such a finish until a failed message is back with its sender, or its turn's handling has ended without it.
	let messageWayBack: Promise<void> | undefined;
	const windingDownOfThisTurn = (): Promise<void> | undefined => (turnWindingDown && activePersistentWebTurn?.turnId === turnWindingDown.turnId ? turnWindingDown.done : undefined);
	// What a message or consult sent the moment an answer ended waits for: that turn winding down. A turn this window adopted winds down in the closure that runs it.
	const windingDownForThisWindow = (): Promise<void> | undefined => {
		const cooking = claimedCookingTurn;
		return windingDownOfThisTurn() ?? (cooking && !cooking.settled && cooking.claimantConnectionId === connectionId ? cooking.windingDown() : undefined);
	};
	// Detach instead of abort: a disconnect while a turn is in
	// flight no longer cancels it. All close handlers consult this predicate in
	// the same tick, so the lock listener, the live-session listener and the
	// main close handler agree on the same answer. A turn the user already
	// stopped (terminalReason set by the abort frame) is NOT detached — the
	// user asked for cancellation, the disconnect merely raced it.
	const turnKeepsCookingOnClose = (): boolean => !!(activePersistentWebTurn && !activePersistentWebTurn.promptSettled && !activePersistentWebTurn.terminalReason);
	// Set once the close handler decides to detach; from then on the prompt
	// handler owns landing the finished answer, releasing the room lock and
	// disposing the session.
	let detachedFromClient = false;
	// Set when the client left during a server stop after the answer had ended,
	// while the runtime's post-turn work still ran: the person watched it end.
	let leftAfterAnswerEndedInStop = false;
	// Post-stream tail: thread answers are client-
	// authored and the debounced persist rearms on every reveal tick, so the
	// first write carrying the answer lands ~500ms after the LAST tick. A turn
	// that settled "completed" therefore has a window where the finished answer
	// exists only client-side. This snapshot, taken at settle (after
	// finishPersistentAgentTurn, preserving the no-turn-in-flight write order),
	// is what the close handler needs to land the answer server-side when the
	// client dies inside that window. Per-connection closure state, cleared
	// when the next turn begins; error/cancel settles never set it, except a
	// turn a server stop ended, which sets it for its partial and marks it
	// `stoppedByServer`, so the partial lands as cut.
	// `startedAt` and `settledAt` stamp the landed items with the turn's own
	// times, not the moment the close handler ran.
	type SettledTurnLandingSnapshot = { turnId: string; finalAssistantText: string; anchorItemId: string | null | undefined; earlierPromptsAfterAnchor: number | null; userText: string; startedAt?: number; settledAt: number; stepLog?: ReturnType<typeof createTurnStepLog>; stoppedByServer?: true };
	let settledTurnLandingSnapshot: SettledTurnLandingSnapshot | null = null;
	// The turn's user-authored prompt text, kept through settle: the landing
	// may still need it to restore a never-persisted user item.
	let currentTurnUserTextForLanding = "";
	// The reattach handle THIS connection registered when its turn
	// detached, plus the hooks the adopting connection registered on it. All
	// null until a detach happens; the handle methods run in this closure.
	let detachedCookingHandle: DetachedCookingTurnHandle | null = null;
	// The last item the detached landing wrote of its own, for the adopter's next message (DetachedCookingTurnHandle.landedItemId).
	let landedThroughItemId: string | undefined;
	let adopterReleaseLock: (() => void) | null = null;
	let adopterOnSettled: (() => void) | null = null;
	let adopterOnDisplaced: ((onPhone: boolean) => void) | null = null;
	// Which of the person's screens shows this connection's answer: its own until another one claims it.
	let answerOnPhone = !!remoteDeviceForSession;
	// The last persisted thread item when the CURRENT turn began: the landing
	// and a reattach supersede start after it (or after an earlier answer the
	// page saved later, earlierTurnsAnchorItemId), so they can never delete a
	// completed prior answer. Null means the thread was empty at turn start;
	// undefined means the read failed.
	let turnStartAnchorItemId: string | null | undefined = undefined;
	// Prompts of earlier turns the file still lacked then (null: a continued
	// turn), and the last prompt turn's start, which the next message reads.
	let turnStartEarlierPrompts: number | null = null;
	let lastPromptTurnStart: PromptTurnStart | null = null;
	// While the turn cooks detached and a NEW connection adopted it, turn
	// frames are forwarded there instead of this (closed) socket.
	let cookingTurnSink: ((frame: string, perPage?: PageFrame) => void) | null = null;
	// The CURRENT turn's record: its frames from turn start, so a session that
	// steps back in mid-turn replays them and then continues live with no gap
	// and no duplicated text at the seam. Reset when a prompt begins and
	// CLEARED at settle (review: an idle tab must not retain its last turn's
	// stream) with one exception: a claimant mid-bind still needs it for the
	// settled replay, and releases it after replaying. Past the byte limit it
	// restarts at each assistant message after the turn's opening frames
	// (TurnRecord), so it holds one step, and only a page that can follow
	// that steps in.
	let turnFrameBuffer: string[] = [];
	let turnFrameBufferBytes = 0;
	let turnRecord: TurnRecord = "whole";
	// How many of the record's frames came before the turn's first assistant
	// message (null until it starts), and where the newest one starts.
	let turnOpeningFrames: number | null = null;
	let newestMessageAt = 0;
	// Every turn frame carries `seq`, counting up from 1 per turn, so a page
	// can drop a frame it has already applied.
	let turnFrameSeq = 0;
	const updateReattachBufferProbe = (): void => {
		if (TEST_INTROSPECTION_ENABLED) reattachBufferProbe.set(persistentAgentIdForSession, { frames: turnFrameBuffer.length, bytes: turnFrameBufferBytes, overflowed: turnRecord !== "whole" });
	};
	const recordTurnFrame = (text: string, startsMessage: boolean): void => {
		if (startsMessage) {
			turnOpeningFrames ??= turnFrameBuffer.length;
			newestMessageAt = turnFrameBuffer.length;
		}
		turnFrameBuffer.push(text);
		turnFrameBufferBytes += text.length;
		if (turnRecord === "whole" && turnFrameBufferBytes > REATTACH_REPLAY_CAP_BYTES) {
			turnRecord = "past-limit";
			// Kept word for word, as a shared server's log writes only the sentences it lists: a page that can't follow the record gets no replay from here on.
			app.log.warn({ agentId: persistentAgentIdForSession, capBytes: REATTACH_REPLAY_CAP_BYTES }, "turn exceeded the reattach replay cap; replay disabled for this turn");
		}
		// Past the limit, the steps between the opening frames and the newest message go.
		if (turnRecord !== "whole" && turnOpeningFrames !== null && newestMessageAt > turnOpeningFrames) {
			for (const dropped of turnFrameBuffer.splice(turnOpeningFrames, newestMessageAt - turnOpeningFrames)) turnFrameBufferBytes -= dropped.length;
			newestMessageAt = turnOpeningFrames;
			turnRecord = "from-message";
		}
		updateReattachBufferProbe();
	};
	const releaseTurnFrameBuffer = (): void => {
		turnFrameBuffer = [];
		turnFrameBufferBytes = 0;
		updateReattachBufferProbe();
	};
	// How the current turn is going, for the away limits: its last runtime
	// event and the local tools it runs now. Every event of the turn updates
	// it, watched or not; the tools are forgotten when a turn begins, so a tool
	// whose end an earlier turn never saw cannot hold the clock.
	const turnProgress: { lastEventAt: number; toolsRunning: Set<string>; stepNow?: StepNow } = { lastEventAt: 0, toolsRunning: new Set() };
	// Lets go of the running answer's questions in the rooms' registry (trackRoomQuestions): set as a turn starts, run as it settles.
	let releaseRoomQuestions = (): void => {};
	const noteTurnProgress = (event: { type?: string; toolCallId?: string; toolName?: string; args?: unknown; assistantMessageEvent?: { type?: string } } | undefined): void => {
		turnProgress.lastEventAt = Date.now();
		if (event?.type === "tool_execution_start" && event.toolCallId) turnProgress.toolsRunning.add(event.toolCallId);
		else if (event?.type === "tool_execution_end" && event.toolCallId) turnProgress.toolsRunning.delete(event.toolCallId);
		// The rooms list says it until the next step or the answer's words: between two steps the room still works on it.
		if (event?.type === "tool_execution_start") turnProgress.stepNow = { name: String(event.toolName ?? ""), args: event.args };
		else if (event?.type === "message_update" && event.assistantMessageEvent?.type === "text_delta") turnProgress.stepNow = undefined;
		// Any tool's result but the forget and learn now is text the person did not type: a forget after it asks first.
		if (event?.type === "tool_execution_start" && event.toolName !== PERSISTENT_ROOM_FORGET_TOOL_NAME && event.toolName !== PERSISTENT_ROOM_LEARN_NOW_TOOL_NAME) forgetTurn.read = true;
	};
	// Armed by the close handler when the turn detaches, and by a command or page
	// let through with nobody there to stop it while none count; cleared when someone
	// steps back in (`attachQuestions`) or the turn settles. One pair per connection, and a room
	// cooks on exactly one connection, so several cooking rooms each carry
	// their own limits. Neither counts while a card waits for the person: the
	// answer then runs no model call and no tool of its own, and the total keeps
	// what it had left (`cardsWaitingNow`). On a shared server the total counts on
	// while a card waits, and alone (`everyone` false) while colleagues stay but the
	// card's asker has gone (`reviewAskerAway`): an absent asker holds a shared room
	// no longer than an answer nobody watches.
	type AwayLimits = { turnId: string | undefined; everyone: boolean; totalLeft: number; totalSince: number; silence: ReturnType<typeof setTimeout> | null; total: ReturnType<typeof setTimeout> | null };
	let awayLimits: AwayLimits | null = null;
	// Whether a card of this connection's bridge waits now, and when the last one ended: the silence counts from then.
	let cardWaits = false;
	let cardEndedAt = 0;
	const clearAwayLimits = (): void => {
		if (!awayLimits) return;
		if (awayLimits.silence) clearTimeout(awayLimits.silence);
		if (awayLimits.total) clearTimeout(awayLimits.total);
		awayLimits = null;
	};
	// Past a limit the turn is aborted the way a user stop aborts it, with
	// terminal reason `failed`, so the landing write parks what it finished
	// under the limit's line, and the settle path releases the lock and
	// disposes the session. A timer that lost the race against a normal settle
	// or a stop finds the turn ended and does nothing.
	const stopForAwayLimit = (turnId: string | undefined, limit: AwayLimit): void => {
		const turn = activePersistentWebTurn;
		if (!turn || turn.turnId !== turnId || turn.promptSettled || turn.terminalReason) return;
		turn.awayLimit = limit;
		// A card waiting for an asker who never came back is declined as a leave declined it, and the answer ends.
		if (uiContext.hasOpenQuestions()) uiContext.detach(LEFT_ROOM_QUESTIONS_SENTENCE, true);
		app.log.warn({ agentId: persistentAgentIdForSession, turnId, limit, silenceMs: DETACHED_TURN_SILENCE_MS, limitMs: DETACHED_TURN_LIMIT_MS }, "detached turn reached an away limit; aborting");
		void abortActivePersistentWebTurn("failed").catch((error) => {
			app.log.warn({ err: error }, "away-limit abort failed");
		});
	};
	// Factored out so a reattach that leaves again re-arms them. Both clocks
	// start at each leave, since they bound the work done on its own: time
	// someone watched was theirs to stop. The silence timer wakes when the
	// window could have passed and looks again: events only stamp a time, so a
	// stream of deltas never re-arms a timer.
	const runAwayTotal = (limits: AwayLimits): void => {
		if (limits.total) return;
		limits.totalSince = Date.now();
		limits.total = setTimeout(() => {
			limits.total = null;
			stopForAwayLimit(limits.turnId, "time-limit");
		}, Math.max(0, limits.totalLeft));
	};
	const holdAwayTotal = (limits: AwayLimits): void => {
		if (!limits.total) return;
		clearTimeout(limits.total);
		limits.total = null;
		limits.totalLeft -= Date.now() - limits.totalSince;
	};
	const newAwayLimits = (everyone: boolean): AwayLimits => ({ turnId: activePersistentWebTurn?.turnId, everyone, totalLeft: DETACHED_TURN_LIMIT_MS, totalSince: Date.now(), silence: null, total: null });
	const armAwayLimits = (): void => {
		const turnId = activePersistentWebTurn?.turnId;
		const leftAt = Date.now();
		// An absent asker's total, already counting, goes on: everyone leaving after them doesn't start it again.
		const kept = awayLimits !== null && !awayLimits.everyone && awayLimits.turnId === turnId ? awayLimits : null;
		if (!kept) clearAwayLimits();
		const limits = kept ?? newAwayLimits(true);
		limits.everyone = true;
		awayLimits = limits;
		const checkSilence = (): void => {
			const waits = cardWaits || turnProgress.toolsRunning.size > 0;
			const quietFor = Date.now() - Math.max(turnProgress.lastEventAt, leftAt, cardEndedAt);
			if (waits || quietFor < DETACHED_TURN_SILENCE_MS) {
				limits.silence = setTimeout(checkSilence, waits ? DETACHED_TURN_SILENCE_MS : DETACHED_TURN_SILENCE_MS - quietFor);
				return;
			}
			limits.silence = null;
			stopForAwayLimit(turnId, "no-progress");
		};
		limits.silence = setTimeout(checkSilence, DETACHED_TURN_SILENCE_MS);
		if (!cardWaits || isSharedServer()) runAwayTotal(limits);
	};
	/** Whether the running answer's asker, a person on a shared server, has no page in the room now. */
	const askerAway = (): boolean => {
		const asker = activePersistentWebTurn?.asker;
		return isSharedServer() && asker?.kind === "person" && !activePersistentWebTurn?.promptSettled && !askerInRoom(persistentAgentIdForSession, persistentConversationId, asker);
	};
	/**
	 * On a shared server, as a page joins or leaves, or a card opens: the total alone starts once a card waits and none of its
	 * asker's pages is left, colleagues or not, and stands down when one comes back or the card ends. The silence stays still: the card waits.
	 */
	const reviewAskerAway = (): void => {
		if (!isSharedServer() || awayLimits?.everyone || serverStopping()) return;
		if (!askerAway()) clearAwayLimits();
		else if (awayLimits === null && cardWaits) {
			awayLimits = newAwayLimits(false);
			runAwayTotal(awayLimits);
		}
	};
	/** Someone who may stop the answer is back: the limits stand down, but for an absent asker's total while their card waits. */
	const standDownAwayLimits = (): void => {
		if (!awayLimits || !cardWaits || !askerAway()) return clearAwayLimits();
		if (awayLimits.silence) clearTimeout(awayLimits.silence);
		awayLimits.silence = null;
		awayLimits.everyone = false;
	};
	/** The bridge's word that a card opened or the last one ended (CardsWaiting): on the desktop the total stands still meanwhile. */
	const cardsWaitingNow = (waiting: boolean): void => {
		cardWaits = waiting;
		if (!waiting) cardEndedAt = Date.now();
		if (isSharedServer()) {
			// An absent asker's total counts only while their card waits: one that ended without them leaves the answer to those still there.
			if (waiting) reviewAskerAway();
			else if (awayLimits && !awayLimits.everyone) clearAwayLimits();
			return;
		}
		if (!awayLimits) return;
		if (waiting) holdAwayTotal(awayLimits);
		else runAwayTotal(awayLimits);
	};
	let sessionDisposed = false;
	let autoSummaryRunning = false;
	// The workspace policy this connection's session was built against. The
	// prompt handler compares it to the LIVE effective policy before starting a
	// turn: a mismatch (workspace default changed since bind) rebinds the
	// session, so the next message runs with the current tools instead of the
	// tool set frozen at connect.
	let boundWorkspaceFingerprint: string | null = null;
	// Same discipline for per-room MCP grants: enforcement is per-call inside
	// the room-scope wrapper (always live), but the proxy tool's DESCRIPTION is
	// built at bind time - a grant change rebinds before the next turn so what
	// the model sees in its manifest matches what it may call.
	let boundMcpGrantsFingerprint: string | null = null;
	let boundBrowserPrint: string | null = null;
	let boundWithBrowser = false;
	// The room's connectors as the session read them, by a print of each one's
	// saved entry and stored sign-in (connector-tool-choices.ts). A key or an
	// address saved since rebuilds the session before the next answer, so that
	// answer uses it (connectorsChangedSince in room-scope.ts).
	let boundConnectorReads: SessionConnectorReads = {};
	// Reads the room's connector print now, in the same step as the other settings; loaded with the session.
	let connectorPrintsNow: Awaited<ReturnType<typeof roomConnectorPrintsReader>> | null = null;
	// And the same discipline for who searches: whether the AI's company does, inside
	// its answer or asked by the room's own web_search, is settled when the session
	// binds. So a change to the setting has to rebuild the session before the next
	// turn, exactly like a workspace or grant change.
	let boundAiSearch: string | null = null;
	/** The provider the live session bound against, so the check above compares the setting and not the model. */
	let boundSessionProviderId: string | null = null;
	// A gateway's address as the session bound it: its model keeps that address
	// while each call reads the saved key, so a save that moves the gateway
	// rebinds before the next turn, or the new key would go to the old address.
	let boundGatewayAddress: string | null = null;
	// The single in-flight rebind: while a rebind runs, `session` is null and
	// every frame that needs the session awaits THIS promise instead of racing
	// past the guards onto the disposed session with the old toolset.
	let workspaceRebindInFlight: Promise<void> | null = null;
	// A linked room's snapshot was rebuilt on the room's moved memory and this session not yet rebound on it: kept
	// across a message refused after the rebuild, whose record already holds the new snapshot, so the next one rebinds.
	let linkedRebindOwed = false;
	// When the room's Memory switch had last moved as this session bound: a move since owes a new start text (memory-switch.ts).
	let boundMemorySwitchAt: number | null = null;
	let boundNotesSensitive = false;
	// The window of the model this session bound on, so a start text rebuilt before a message holds the notes that fit it.
	let boundBootFit: PersistentAgentBootFit = {};
	// A one-chat room's close at a turn's end and the rebind onto the new file after it, while they run: a message that
	// arrives meanwhile, or a failed message going back, waits for both, so it is checked and written on the new file.
	let closingAtTurnEnd: Promise<void> | null = null;
	/** A failed message on its way back to its sender, from its turn's end on. */
	let handingBack: Promise<unknown> | null = null;
	// The closes this connection made itself, by number: their rebind is the closer's, not the close listener's.
	const ownCloses = new Set<number>();
	// A one-chat room's session settings as bound: a pick aims its shortening at the picked model's tail through them.
	let boundRoomSettings: ReturnType<typeof roomSessionSettings> | null = null;
	// Bound before the conversation had its record (a page saves a new conversation as its connection opens): the session
	// then lives in memory only, and binds again on the conversation's file before a turn, once there is one.
	let boundWithoutRecord = false;
	// The start text the session bound with, by its hash in the conversation's record: a Forget on a note rewrites it
	// (room-word-places.ts), and the session binds again on the new one before its next answer.
	let boundStartTextSha256: string | null = null;
	// A message waits on that rebind: the session it binds is the message's, even when every page has left meanwhile.
	let messageWaitsOnRebind = false;
	// Every page left, and none joins, while a message waited on its rebind: the session ends once that message is done with it.
	const endSessionLeftDuringRebind = () => {
		if (socket.readyState === socket.OPEN || roomSocket?.joining() || sessionDisposed || !session) return;
		sessionDisposed = true;
		void endRoomSession(session as any);
	};
	type PromptDiagnosticsPendingTurn = {
		turnId: string;
		turnOrdinal: number;
		promptSource: string;
		activeOwner: string;
		preStartSystemPrompt: string;
		model: PromptDiagnosticsModel;
		relatedManifestId?: string;
		components: RedactedPromptComponent[];
	};
	let promptDiagnosticsTurnOrdinal = 0;
	let promptDiagnosticsCurrentModel: PromptDiagnosticsModel | undefined;
	let promptDiagnosticsPendingTurn: PromptDiagnosticsPendingTurn | undefined;
	let turnTrace: {
		toolCalls: { id?: string; name: string; args: any }[];
		toolResults: { name: string; text: string; isError: boolean }[];
		toolNameById: Map<string, string>;
		sawToolResult: boolean;
		sawAssistantAfterToolResult: boolean;
		answeredLastResult: boolean;
		usedRetrievalTools: boolean;
		finalAssistantText: string;
		/** The answer's text before a failed attempt the runtime is asking again. */
		retryFrom?: string;
	} = { toolCalls: [], toolResults: [], toolNameById: new Map(), sawToolResult: false, sawAssistantAfterToolResult: false, answeredLastResult: false, usedRetrievalTools: false, finalAssistantText: "" };
	// Kept apart from the trace, which the tool-turn recovery resets before a landing reads it.
	let turnSteps = createTurnStepLog();
	// The current or last turn the page named (thread-items-by-id.ts): its
	// key, its question as the bubble shows it, and where its first item
	// goes. Null after a turn without a key.
	// `editLine`: the not-undone line of an edit, which the landing puts before its message.
	// `author`: on a shared server, who sent its question, stamped on it when it lands.
	// `endedWhole`: its answer ended and nobody stopped it, so a kill before it lands loses none of it (tellEndedWhole).
	type KeyedTurn = { key: string; continued: boolean; shown?: ShownPrompt; strippedText: string; startAnchorId: string | null | undefined; startedAt?: number; steps: ReturnType<typeof createTurnStepLog>; editLine?: NotUndoneLine; author?: MessageAuthor; connectorLines?: ThreadItem[]; endedWhole?: boolean };
	let keyedTurn: KeyedTurn | null = null;
	// Who sent the messages the running answer took, by the conversation's id of each, for a page that joins mid-answer.
	let takenAuthors: Array<readonly [string, MessageAuthor | undefined]> = [];
	// Who sent the running answer's question and the messages it took, by id.
	const runningTurnAuthors = (): Array<readonly [string, MessageAuthor | undefined]> => {
		const keyed = keyedTurn && keyedTurn.steps === turnSteps && !keyedTurn.continued ? keyedTurn : null;
		return [...(keyed ? [[keyed.key, keyed.author] as const] : []), ...takenAuthors];
	};

	// Skills MR-5 telemetry (spec §5): bodies read via read_skill, surfaced per
	// turn. Mutated by the tool, reported + reset when the next turn's trace opens.
	const persistentRoomSkillTelemetry = { reads: 0, bodyChars: 0 };
	// The condense-failure notice is said once per turn (a turn may attempt twice).
	let lastCompactionNoticeCause: string | undefined;
	// The runtime's own overflow recovery (shorten, then ask again) is a part of the turn; true when it asked again, or when
	// the turn was stopped or waited too long while it ran: the message then stays where it is.
	let overflowRecovery: Promise<boolean> | undefined;
	let endOverflowRecovery: ((askAgain: boolean) => void) | undefined;
	// The person stopped or left during the shortening: its cancelled end says nothing.
	let overflowRecoveryStopped = false;
	// A step of this turn was refused because the chat had got too long, and the model has not been asked again since.
	let overflowUnanswered = false;
	// What that step's failure tells the page, kept until the model is asked again or turns out not to be.
	let chatTooLong: { type: "event"; event: Record<string, unknown> } | undefined;
	// Ends the wait and the runtime's shortening with it, so the runtime never asks the model again behind a freed conversation.
	const stopOverflowRecovery = (quiet: boolean): void => {
		if (!endOverflowRecovery) return;
		overflowRecoveryStopped = quiet;
		endOverflowRecovery(true);
		endOverflowRecovery = undefined;
		try { (session as any)?.abortCompaction?.(); } catch (error) { app.log.warn({ err: error }, "stopping the overflow shortening failed"); }
	};
	// A spent quota's retry is stopped after the runtime let the failed attempt go from its list: the turn still ended failed.
	let stoppedForQuota = false;
	const resetTurnTrace = () => {
		lastCompactionNoticeCause = undefined;
		overflowRecovery = undefined;
		overflowUnanswered = false;
		chatTooLong = undefined;
		stoppedForQuota = false;
		if (persistentRoomSkillTelemetry.reads > 0) {
			app.log.info({ agentId: persistentAgentIdForSession, skillReads: persistentRoomSkillTelemetry.reads, skillBodyChars: persistentRoomSkillTelemetry.bodyChars }, "persistent-room turn read skill bodies");
			streamTrace.note("skill_reads", { reads: persistentRoomSkillTelemetry.reads, bodyChars: persistentRoomSkillTelemetry.bodyChars });
			persistentRoomSkillTelemetry.reads = 0;
			persistentRoomSkillTelemetry.bodyChars = 0;
		}
		turnTrace = { toolCalls: [], toolResults: [], toolNameById: new Map(), sawToolResult: false, sawAssistantAfterToolResult: false, answeredLastResult: false, usedRetrievalTools: false, finalAssistantText: "" };
	};

	const textFromParts = (content: any): string => {
		if (!Array.isArray(content)) return "";
		return content.filter((c: any) => c?.type === "text" && typeof c.text === "string").map((c: any) => c.text).join("\n").trim();
	};

	const argPreview = (args: any): string => {
		try {
			const s = JSON.stringify(args ?? {});
			return s.length > 260 ? s.slice(0, 257) + "…" : s;
		} catch {
			return String(args ?? "").slice(0, 260);
		}
	};

	const resultPreview = (s: string, max = 500): string => {
		const clean = s.replace(/\s+/g, " ").trim();
		return clean.length > max ? clean.slice(0, max - 1) + "…" : clean;
	};
	const withPersistentRoomRestoredLiveThreadContext = (prompt: string): string => {
		if (!persistentRoomRestoredLiveThreadPending || !persistentRoomRestoredLiveThreadContext) return prompt;
		persistentRoomRestoredLiveThreadPending = false;
		const block = persistentRoomRestoredLiveThreadContext.block;
		const pending = promptDiagnosticsPendingTurn;
		if (promptDiagnosticsEnabledForConnection && pending) {
			try {
				pending.components.push(componentFromText({
					id: `persistent-room:${safeDiagnosticIdPart(pending.turnId)}:restored-live-thread-context`,
					type: "restored-live-thread-context",
					text: block,
					source: { "function": "withPersistentRoomRestoredLiveThreadContext" },
					metadata: {
						phase: "restored_live_thread_context",
						...persistentRoomRestoredLiveThreadContext.metadata,
						firstPromptOnly: true,
						durability: "uncheckpointed_thread_context_not_l1b_memory",
					},
				}));
			} catch (error) {
				app.log.warn({ err: error }, "failed to record persistent-room restored live-thread context diagnostics");
			}
		}
		return [
			block,
			"",
			prompt,
		].join("\n");
	};
	// Learn now and forget read nothing for the answer: a short answer after them is the whole answer, never asked for again.
	const isRetrievalTool = (name: string): boolean =>
		name !== PERSISTENT_ROOM_LEARN_NOW_TOOL_NAME && name !== PERSISTENT_ROOM_FORGET_TOOL_NAME && (name.startsWith("kb_") || name.startsWith("graph_") || name.startsWith("memory_"));
	const flushSessionEvents = () => new Promise<void>((resolve) => setTimeout(resolve, 25));
	// Only what ended the turn by the time its last frame goes out. Whether a model call's failure ends the turn is
	// decided after the prompt returns (overflow recovery, the step-back), so a failed call is told by its own `failure`.
	const turnEndedByOf = (turn: ActivePersistentWebTurn | null): TurnEndedBy | null => {
		if (!turn) return null;
		if (turn.stoppedByServer) return "server-stop";
		return turn.terminalReason === "cancelled" ? (turn.stoppedForNext ? "next" : "stop") : turn.terminalReason === "disconnect_cancelled" ? "left" : turn.terminalReason === "failed" ? "failed" : null;
	};
	const turnWasStopped = (): boolean => !!activePersistentWebTurn?.terminalReason && activePersistentWebTurn.terminalReason !== "completed";
	const setActivePersistentWebTurnTerminalReason = (reason: PersistentWebTurnTerminalReason): void => {
		const turn = activePersistentWebTurn;
		if (!turn || turn.terminalReason) return;
		turn.terminalReason = reason;
	};
	// The shortening a private conversation's message waits on before its turn exists (followLinkedRoomModel): a Stop
	// or a cut ends it, and its message is then refused as stopped.
	let shorteningBeforeMessage: { stopped: boolean } | null = null;
	/** The one at the net, before a message: the context still has room, so it can wait where no AI can write its summary now. */
	let shorteningAtNet = false;
	// A pick getting the chat ready for its switch (shortenForPick): a Stop ends it, its learn left to run as after an answer.
	let pickUnderWay: PickUnderWay | null = null;
	const stopShorteningBeforeMessage = (): void => {
		pickUnderWay?.stop("stop");
		if (!shorteningBeforeMessage) return;
		shorteningBeforeMessage.stopped = true;
		try { (session as any)?.abortCompaction?.(); } catch (error) { app.log.warn({ err: error }, "stopping the conversation's shortening failed"); }
	};
	const abortActivePersistentWebTurn = (reason: "cancelled" | "disconnect_cancelled" | "failed" = "cancelled"): Promise<void> => {
		const turn = activePersistentWebTurn;
		const sessionToAbort = session;
		if (!sessionToAbort) return Promise.resolve();
		if (!turn) {
			stopShorteningBeforeMessage();
			return Promise.resolve((sessionToAbort as any).abort?.()).then(() => undefined);
		}
		setActivePersistentWebTurnTerminalReason(reason);
		// The person's Stop answers the card the turn waits on; otherwise the
		// abort below would wait for that answer forever.
		if (reason === "cancelled") uiContext.declineOpenQuestions(STOPPED_BEFORE_ANSWER_SENTENCE);
		stopOverflowRecovery(true);
		// The shortening the runtime may do before it asks the model ends with the turn too, whatever it is for.
		try { (sessionToAbort as any).abortCompaction?.(); } catch (error) { app.log.warn({ err: error }, "stopping the conversation's shortening failed"); }
		turn.stopLimit.stopBegan();
		try {
			turn.linesAtStop ??= new Set(((getPersistentAgentThread(persistentAgentIdForSession, persistentConversationId)?.items ?? []) as ThreadItem[]).filter((item) => item.kind === "system").map((item) => String(item.id)));
		} catch (error) { app.log.warn({ err: error }, "failed to read the conversation a stop began in"); }
		try { markPersistentAgentTurnCancelling(persistentAgentIdForSession, persistentConversationId, reason); } catch (error) { app.log.warn({ err: error }, "failed to mark persistent-room turn cancelling"); }
		if (!turn.abortPromise) {
			const aborted = (async () => {
				try {
					await (sessionToAbort as any).abort?.();
					await flushSessionEvents();
				} catch (error) {
					app.log.warn({ err: error }, "persistent-room abort failed");
				}
			})();
			turn.abortPromise = Promise.race([aborted, turn.stopLimit.ended]);
		}
		return turn.abortPromise;
	};
	// The room's answer stopped by the server for the room's people, as a Stop stops it, with no page's say: a private
	// conversation whose person lost the room, or whose room was archived or deleted (RoomHost.cutAnswer). An answer that
	// already ended, or was stopped, keeps what ended it.
	const cutRunningAnswer = (): Promise<void> => {
		const turn = activePersistentWebTurn;
		if (!turn) stopShorteningBeforeMessage();
		if (!turn || turn.promptSettled || turn.terminalReason) return Promise.resolve();
		returnUntakenSteers(true);
		markStop(false, undefined);
		return abortActivePersistentWebTurn("cancelled");
	};
	// A page's Stop sent after its own message and before that message's turn begins (while it waits for the last answer
	// to wind down, or is still being prepared) finds no answer of its own to stop: it is kept for that message, under the
	// answer key of the frame that carried it, and stops the answer at its start. A Stop once the turn has begun goes to
	// that turn, as every Stop does.
	const stopsBeforeStart = new Map<string, { from: RoomPage | undefined; stop?: { by: MessageAuthor | undefined } }>();
	// A delete from any page of the room waits while one of this page's messages is on its way (forget-messages.ts).
	socket.on("close", watchMessagesOnTheirWay(persistentAgentIdForSession, () => stopsBeforeStart.size > 0));
	// `run` is the runtime's start, already asked for: it stops a run whose stop came after that (AgentSession._runUnlessStopped).
	const withStopKeptBeforeStart = (answerKey: string, run: Promise<void>): Promise<void> => {
		const kept = stopsBeforeStart.get(answerKey)?.stop;
		stopsBeforeStart.delete(answerKey);
		if (kept && activePersistentWebTurn) {
			if (kept.by) activePersistentWebTurn.stoppedBy = kept.by;
			void abortActivePersistentWebTurn("cancelled");
		}
		return run;
	};
	// Before the abort sets the turn's reason: a turn that already ended keeps what ended it.
	const markStop = (forNext: boolean, shown: number | undefined): void => {
		const turn = activePersistentWebTurn;
		if (!turn || turn.terminalReason) return;
		if (forNext) turn.stoppedForNext = true;
		if (shown !== undefined) turn.shownAtStop = shown;
	};
	// A message's text as the page counts it while it reveals: as written, untrimmed and unjoined.
	const revealedTextOf = (content: unknown): string => Array.isArray(content) ? content.filter((part: any) => part?.type === "text" && typeof part.text === "string").map((part: any) => part.text).join("") : "";
	// The conversation's pieces in its room's folder (turn-pieces-store.ts): the window that sends the next
	// message may not be the one whose session ran the turn, nor in the same process. A failed write costs that piece, never the turn.
	const keepPiece = (what: string, write: () => void): void => {
		try { write(); } catch (error) { app.log.warn({ err: error }, `saving the conversation's ${what} failed`); }
	};
	// A closed conversation takes no next message, and one Forget closed must keep none of its words.
	const conversationClosed = (): boolean => getPersistentAgentThread(persistentAgentIdForSession, persistentConversationId)?.state === "closed";
	const setAnswerNote = (note: AnswerNote | undefined): void => keepPiece("answer note", () => keepAnswerNoteFor(persistentAgentIdForSession, persistentConversationId, note && !conversationClosed() ? note : undefined));
	const addTaken = (steer: TakenSteer): void => keepPiece("taken messages", () => addTakenSteer(persistentAgentIdForSession, persistentConversationId, steer, TAKEN_STEERS_KEPT));
	// What stands on screen of an answer that did not reach its end, for the next message.
	const keepAnswerNote = (turn: ActivePersistentWebTurn | null, answer?: { role?: string; stopReason?: string; content?: unknown; errorMessage?: string }): void => {
		setAnswerNote(undefined);
		// After a server stop the note is made from the saved conversation, as the room opens again.
		if (!turn || turn.stoppedByServer || !session) return;
		const last = answer ?? (session.agent.state.messages.at(-1) as { role?: string; stopReason?: string; content?: unknown; errorMessage?: string } | undefined);
		const stopped = turn.terminalReason === "cancelled";
		const unfinished = last?.role === "assistant" && (last.stopReason === "aborted" || last.stopReason === "error");
		// Stopped at a step: its result is the newest message.
		if (!last || !(unfinished || (stopped && last.role === "toolResult"))) return;
		// What a safety check refused is never quoted: the next message would be refused too.
		if (contentRefused(last.errorMessage ?? "")) return;
		// A plain Stop names no count: the page shows all that had come, and the conversation keeps all of it.
		const shown = unfinished ? shownPart(revealedTextOf(last.content), stopped ? turn.shownAtStop : undefined) : "";
		if (shown) setAnswerNote({ kind: !stopped ? "broke-off" : turn.stoppedForNext ? "cut" : "stop", shown });
		// One stopped in the wait to ask again goes back to the person, and needs none.
		else if (stopped && !turn.stoppedForNext && last.stopReason !== "error") setAnswerNote({ kind: "stop", shown: "" });
	};
	// Stop after the model finished, while the page still showed the rest: the landing that guards the answer
	// against a lost save keeps only the words shown, and the next message tells the model what the person saw.
	const applyRevealCut = (shownChars: number): void => {
		const last = session?.agent.state.messages.at(-1) as { role?: string; content?: unknown } | undefined;
		if (last?.role !== "assistant" || !Array.isArray(last.content)) return;
		const text = revealedTextOf(last.content);
		const shown = shownPart(text, shownChars);
		if (shown === text.trim()) return;
		// The landing holds every text of the turn, the last one at its end, joined as the turn trace joins it: only that one is cut, what the turn wrote before its steps stays.
		const snapshot = settledTurnLandingSnapshot;
		const stopped = textFromParts(last.content).trim();
		if (snapshot && stopped && snapshot.finalAssistantText.endsWith(stopped)) {
			const kept = `${snapshot.finalAssistantText.slice(0, snapshot.finalAssistantText.length - stopped.length)}${shown}`.trim();
			// Nothing of the answer left: the landing still guards the turn's prompt and steps, with no answer.
			settledTurnLandingSnapshot = { ...snapshot, finalAssistantText: kept };
		}
		if (shown) setAnswerNote({ kind: "stop", shown });
	};
	// The page's turn can end before the server's settles: the cut then waits for the settle.
	let revealCutAtSettle: number | undefined;
	const stopReveal = (shownChars: number | undefined): void => {
		if (!session || shownChars === undefined) return;
		if (activePersistentWebTurn) {
			revealCutAtSettle = shownChars;
			tellEndedWhole(false);
			return;
		}
		// A keyed last turn already landed: its last message's parts are cut where they lie.
		if (keyedTurn && keyedTurn.steps === turnSteps) for (const cut of keyedTurn.steps.cutLastMessage(shownChars)) cutLandedPart(cut.id, cut.kept);
		applyRevealCut(shownChars);
	};
	/**
	 * Stop on a part that already landed: an accepted cut, written now and by
	 * every later write of the conversation until one carries it (a write
	 * refused while a turn runs leaves it for that turn's landing). Only the
	 * newest turn's parts: a late Stop never shortens an older answer.
	 */
	const cutLandedPart = (partId: string, kept: number): string | undefined => {
		const key = keyOfId(partId);
		if (!key || key !== latestTurnKey(persistentAgentIdForSession, persistentConversationId)) return undefined;
		acceptAnswerCut(persistentAgentIdForSession, persistentConversationId, partId, kept);
		let words: string | undefined;
		try {
			const current = getPersistentAgentThread(persistentAgentIdForSession, persistentConversationId);
			if (!current || current.state === "closed") return undefined;
			// The words the cut keeps, for the next message's note.
			const part = (current.items ?? []).find((item: any) => item?.kind === "assistant" && item.id === partId) as ThreadItem | undefined;
			if (part) {
				const cut = cutAnswerPart(part, kept);
				words = String(cut.text).slice(0, Number(cut.stoppedAt));
			}
			writePersistentAgentThread(persistentAgentIdForSession, persistentConversationId, { state: current.state, origin: current.origin, model: current.model, items: current.items ?? [] }, { allowInactiveProfileModel: true, keepRuntimeIfMoved: true });
		} catch (error) {
			app.log.warn({ err: error }, "a Stop's cut waits for the conversation's next write");
		}
		return words;
	};
	// A Stop on a part of the turn still settling: its note waits for the settle, which would drop a note set before it.
	let partRevealNoteAtSettle: string | undefined;
	/** Stop after the answer ended, on the part the page still revealed: the running turn cuts its own log, a landed part is cut in the file. `shown` counts that part's saved text. */
	const stopRevealPart = (partId: string, shown: number): void => {
		const running = !!activePersistentWebTurn && !!keyedTurn && keyedTurn.steps === turnSteps && keyOfId(partId) === keyedTurn.key;
		const keptRunning = running ? keyedTurn!.steps.cutNamedPart(partId, shown) : undefined;
		if (keptRunning !== undefined) {
			partRevealNoteAtSettle = keptRunning;
			return;
		}
		// The next message tells the model what the person saw of the answer.
		const kept = cutLandedPart(partId, shown);
		if (kept) setAnswerNote({ kind: "stop", shown: kept });
	};
	// Messages the person sent into the running answer, oldest first: the
	// runtime takes all of them at its next check, in the order they came.
	// `page`: the page that sent it, on a room socket: this connection's, or the one that adopted its answer.
	// `who`: on a shared server, the person who sent it, whom the model is told of and the message is stamped with when taken.
	// `transfers`: on the desktop, the rooms' answers waiting in the conversation it carries to the model, which leave the
	// stored queue only once the session file holds it (settleCarriedTransfers).
	// `memoryOff`: sent with Memory off, which a copy held for it keeps.
	// `device`: the paired phone it came from, which may lose its access before the answer takes it.
	let pendingSteers: { id: string; text: string; page?: RoomPage; who?: RoomPerson; memoryOff: boolean; transfers?: string[]; device?: string }[] = [];
	/** Whether a message may still go to the model for where it came from: a phone unpaired, set to viewing only, or no longer shown this room, sends nothing more. */
	const deviceMayWrite = (device: string | undefined): boolean => device === undefined || (!remoteRoomExposure.isHidden(persistentAgentIdForSession) && remoteDevices.list().some((each) => each.id === device && each.capability === "full"));
	// On the desktop, the rooms' answers the turn's messages carry (its own, and one taken into it), still in the stored
	// queue until the session file holds the message (settleCarriedTransfers); the turn's end lets go of the rest, which
	// wait for the next message.
	let promptTransfers: string[] = [];
	// The consults a Stop reached before the server held them (still waiting for this room's answer to wind down), each
	// with the asker whose Stop it was: one ends stopped when that asker's consult gets there, never asked; another
	// person's consult under the same id runs. Bounded for each asker (a person, or a page whose person can't be read): an
	// asker's oldest goes, so nobody's Stops push out another's.
	let stoppedBeforeHeld: { asker: Asker | undefined; consultId: string }[] = [];
	// The answers a sent message carries, the turn's own or one sent into it: on their way, so none is taken out of the chat.
	const claimedTransfers = (): string[] => [...promptTransfers, ...pendingSteers.flatMap((steer) => steer.transfers ?? [])];
	// On the desktop, the page's copy of the stored queue follows each change this connection makes to it.
	const tellPendingTransfers = () => { if (!isSharedServer()) send({ type: "pending_transfers", blocks: waitingTransfers() }); };
	// The entries of a session no file keeps yet, counted as they stand where the session file would be read.
	const unsavedSessionEntries = (): { sessionEntries: readonly unknown[] } | undefined => {
		const manager = (session as any)?.sessionManager;
		return manager && !manager.isPersisted() ? { sessionEntries: manager.getEntries() } : undefined;
	};
	// On the desktop, the answers a saved message carried leave the queue, read back from the session file.
	const settleTransfers = () => {
		if (isSharedServer()) return;
		try {
			if (!settleCarriedTransfers(persistentAgentIdForSession, persistentConversationId, unsavedSessionEntries())) return;
			const waiting = new Set(waitingTransfers());
			promptTransfers = promptTransfers.filter((block) => waiting.has(block));
			tellPendingTransfers();
		} catch (error) { app.log.warn({ err: error }, "the answers a saved message carried could not be marked taken"); }
	};
	// Messages out of the runtime's queue while a withdraw or a hold puts them back one by one: still the answer's, so
	// every write of its running record names them until they are queued again or handed back.
	let requeueing: typeof pendingSteers = [];
	// The provider's own tools (its web search) running inside the message being written: a message sent meanwhile waits for them as for a step.
	const providerToolsRunning = new Set<string>();
	// A turn's own message reaches the session as its first user message;
	// every user message after it in the same run is a steer the runtime took.
	let turnPromptMessageSeen = false;
	// A turn kept out of learning only for the answer its message brings (sentAsWhileOff): where the session file is and
	// what she typed, so her message, once saved, goes on the list a learn reads as she typed it (learnAsTyped).
	let learnTypedOwed: { sessionFile: string; typed: string } | undefined;
	// Who sent the person's message the session is taking, from its start until the session has written it.
	let authorToMark: MessageAuthor | undefined;
	// The id that message was sent under, for a held message sent again: its sender mark names the held copy (resent).
	let idToMark: string | undefined;
	// The screen item that message shows as: its mark lets a delete find the message's entry (forget-messages.ts).
	let screenItemToMark: string | undefined;
	// A steer goes in only while this turn's own run streams: before its first
	// frame or after its last one the runtime would start a run of its own,
	// outside the turn's bookkeeping. The recovery prompt is the server's and
	// takes none.
	const turnTakesSteers = (): boolean => !!(session && activePersistentWebTurn && !activePersistentWebTurn.promptSettled && !activePersistentWebTurn.terminalReason && !autoSummaryRunning && !serverStopping() && session.isStreaming);
	// Steers and take-backs change the runtime's queue one at a time: a
	// take-back clears it and queues the rest again, so a steer that arrives
	// meanwhile waits behind them and keeps its place.
	let steerQueueChange: Promise<unknown> = Promise.resolve();
	const inQueueOrder = <T>(change: () => Promise<T>): Promise<T> => {
		const run = steerQueueChange.then(change, change);
		steerQueueChange = run.catch(() => {});
		return run;
	};
	// What the assistant is told of a skill's files, as read_skill tells it, and the room's answer that fills its folder into its text; set when the session binds.
	let skillFilesText: (name: string) => { view: ReturnType<SkillFilesResolver>; text: string } = () => ({ view: null, text: "" });
	// A skill the person picked with "/name", read when their words are handed to the runtime (skill-pick.ts).
	// The typed text is what waits anywhere; the note goes only to the runtime.
	// Whether the conversation holds messages of more than one person once `who`'s goes in: its saved messages' authors,
	// the running answer's question, the messages it took and those it holds. Only a shared server stamps authors.
	const severalWrote = (who: RoomPerson): boolean => {
		const people = new Set<string>();
		const add = (author: MessageAuthor | undefined) => { if (author) people.add(JSON.stringify([author.space, author.person])); };
		try {
			for (const item of getPersistentAgentThread(persistentAgentIdForSession, persistentConversationId)?.items ?? []) if ((item as { kind?: unknown })?.kind === "user") add(readMessageAuthor((item as { author?: unknown }).author));
		} catch {}
		for (const [, author] of runningTurnAuthors()) add(author);
		for (const steer of pendingSteers) add(authorOfPerson(steer.who));
		add(authorOfPerson(who));
		return people.size > 1;
	};
	// `who`: the person who sent it, named to the model in front of their words once more than one person wrote here.
	const withPickedSkill = (text: string, who?: RoomPerson): string => withSkillNote(resolveSkillPick(persistentAgentIdForSession, userAuthoredPromptText(text), skillLibraryFingerprint, skillFilesText), who && severalWrote(who) ? withMessageFrom(who.name, text) : text);
	// Try again sends the saved message once more: its pick's note is made again, so a skill switched on or off since is read as it is now.
	// Only the running session's copy changes: the saved conversation keeps the note made when the message was sent.
	const pickedSkillAgain = (agentSession: NonNullable<typeof session>): void => {
		const messages = agentSession.agent.state.messages;
		let at = messages.length - 1;
		while (at >= 0 && messages[at]!.role !== "user") at--;
		const last = messages[at];
		if (!last || last.role !== "user") return;
		const again = (text: string) => withSkillNoteAgain(text, (name) => skillPickNow(persistentAgentIdForSession, name, skillLibraryFingerprint, skillFilesText));
		const content = typeof last.content === "string" ? again(last.content) : last.content.map((part) => (part.type === "text" ? { ...part, text: again(part.text) } : part));
		agentSession.agent.state.messages = messages.map((message, index) => (index === at ? { ...last, content } : message));
	};
	// Into the runtime's queue, outside the order below: callers go through steerInOrder, or already hold its turn.
	// `keep`: false while a caller queues again what `requeueing` already names in the running record.
	const steerActiveTurn = async (steer: (typeof pendingSteers)[number], keep = true): Promise<boolean> => {
		const { id, text, page, memoryOff, device } = steer;
		const who = steer.who ?? (page && pagePerson(page.req));
		if (!deviceMayWrite(device)) return false;
		if (!id || !text.trim() || !turnTakesSteers() || pendingSteers.length >= MAX_WAITING_STEERS) return false;
		// On the desktop a message sent into the answer brings the rooms' answers waiting for the next message, as any
		// message does: those no other waiting message carries. A message withdrawn, handed back or cut by a restart before
		// the runtime took it leaves them waiting.
		const transfers = isSharedServer() ? [] : waitingTransfers().filter((block) => !claimedTransfers().includes(block));
		// What it brings stays out of learning with it, and an answer that joined while off takes it out; when that can't be
		// written, it waits and goes as its own message.
		try { noteSteerTransfers(persistentAgentIdForSession, persistentConversationId, { bubble: bubbleIdOf(id), oldFormat: !(session as any)?.sessionManager?.getSessionFile?.(), ...(keyedTurn ? { key: keyedTurn.key } : {}), from: turnSteps.fromNow(), anchor: turnStartAnchorItemId }, transfers); } catch (error) {
			app.log.warn({ err: error, agentId: persistentAgentIdForSession }, "a message sent into an answer could not be kept out of learning");
			return false;
		}
		const wire = composeOutgoingPromptWithHandoffs(transfers, withPickedSkill(withReplyQuotes(replyQuotesOf(persistentAgentIdForSession, id), text), who));
		pendingSteers.push({ id, text, ...(page ? { page } : {}), ...(who ? { who } : {}), memoryOff, ...(transfers.length ? { transfers } : {}), ...(device ? { device } : {}) });
		// On disk before the runtime queues it, or not queued at all: a kill hands back only what the record names.
		if (keep && !keepUntaken()) {
			pendingSteers = pendingSteers.filter((steer) => steer.id !== id);
			return false;
		}
		try {
			// prompt, not steer(): it carries the options with which "/" text reaches the model as written.
			await session!.prompt(wire, { streamingBehavior: "steer", ...promptOptions() });
			return true;
		} catch (error) {
			pendingSteers = pendingSteers.filter((steer) => steer.id !== id);
			if (keep) keepUntaken();
			app.log.warn({ err: error }, "steer into the running answer failed");
			return false;
		}
	};
	// The rooms' answers waiting in this conversation for the person's next message, as the server keeps them.
	const waitingTransfers = (): string[] => {
		try { return readConsultHandoffQueue(getPersistentAgentThread(persistentAgentIdForSession, persistentConversationId)?.pendingHandoffs); } catch { return []; }
	};
	/** Resolves false when the steer was not taken in, so the page sends it as its own message once the answer ends. */
	const steerInOrder = (steer: (typeof pendingSteers)[number]): Promise<boolean> => inQueueOrder(() => steerActiveTurn(steer));
	// The runtime takes its queued messages in all at once, at a run's start
	// and after every step, and starts each as a user message within the same
	// stretch of its loop (agent-loop.ts), before any socket message can be
	// read. This connection hears of those starts later, through the session's
	// own event chain, where pendingSteers loses them. The agent's own listener
	// counts the user messages the runtime started (`runtime`), the session's
	// listener the ones it has heard of (`heard`): while they differ, a message
	// in pendingSteers may be in the conversation already, so none comes out.
	let steerIntake = { runtime: 0, heard: 0 };
	/**
	 * Edit or Remove on a message the running answer holds. The runtime can
	 * only clear its whole queue (AgentSession.clearQueue), so the others go
	 * in again, in order, through the same steer; one that no longer can goes
	 * back to the page as an untaken steer does.
	 */
	const withdrawSteer = (id: string): Promise<boolean> => inQueueOrder(async () => {
		if (!session || !turnTakesSteers() || steerIntake.runtime !== steerIntake.heard || !pendingSteers.some((steer) => steer.id === id)) return false;
		const rest = pendingSteers.filter((steer) => steer.id !== id);
		requeueing = rest;
		pendingSteers = [];
		keepUntaken();
		addTaken({ id, withdrawn: true });
		try {
			session.clearQueue();
		} catch (error) {
			app.log.warn({ err: error }, "clearing the runtime's message queue failed");
		}
		const returned: typeof rest = [];
		for (const steer of rest) if (!(await steerActiveTurn(steer, false))) returned.push(steer);
		requeueing = [];
		keepUntaken();
		if (returned.length) sendSteersBack(returned, {});
		return true;
	});
	// --- A held message sent again (shared server) ---
	// Its held copy stays, marked and hidden, with the links to the record's copies of its words, until its own sender
	// mark is on the conversation's path (it landed) or it comes back (room-held-words.ts settleResending).
	const resendingCopyOf = (id: string): HeldMessage | undefined => {
		if (!isSharedServer()) return undefined;
		try { return readHeldMessages(persistentAgentIdForSession, persistentConversationId).find((message) => message.id === id && message.resending); } catch { return undefined; }
	};
	// Still on its way: an answer runs in the conversation (it may take it, or holds it queued), it waits in the line, or
	// a failed try still stands offered back, not yet held (giveBack joins it to this copy).
	const resendUnderWay = (id: string): boolean => !!activePersistentWebTurn || (!!session && !!returnedPromptOf(session as any)) || pendingSteers.some((steer) => steer.id === id) || getPersistentAgentActiveTurnState(persistentAgentIdForSession, persistentConversationId).state !== "idle" || readLine(persistentAgentIdForSession, persistentConversationId).some((entry) => entry.id === id);
	// The held message a page may send on, edit or remove by this id: one sent again counts only once its resend is no longer under way.
	const heldToSendOn = (id: string): HeldMessage | undefined => {
		const held = heldMessageOf(persistentAgentIdForSession, persistentConversationId, id);
		return held && !(held.resending && resendUnderWay(held.id)) ? held : undefined;
	};
	// Each held copy sent again settled from what the record and the files say now; the pages are told when it changed.
	// `tell`: the pages are told; the open's ready frame lists them anyway.
	const settleResendingNow = (tell = true): void => {
		if (!isSharedServer() || !session) return;
		try {
			if (settleResending(persistentAgentIdForSession, persistentConversationId, { landed: resentOnPath((session as any).sessionManager), underWay: resendUnderWay }) && tell) tellHeld();
		} catch (error) {
			app.log.warn({ err: error }, "the held messages sent again could not be settled");
		}
	};

	// Messages of people who may not use the room, or of a phone that lost its access, out of the running answer and not yet held: the hold the disk refused,
	// and the line too. Their words are only here, so every later call tries again.
	let steersAway: HeldMessage[] = [];
	// A call met a message the runtime may have taken unheard of: the session's listener calls again once the counts agree.
	let steersHoldOwed = false;
	/**
	 * On a shared server, the messages the running answer still holds from people who may not use the room now (removed,
	 * left, switched off) come out of the runtime's queue, with the others queued again, as withdrawSteer does, and become
	 * their held messages, never read by the model; one whose id is held already with other words is held under an id no
	 * message has. None comes out while the runtime may have taken one this connection has not heard of yet: the session's
	 * listener calls again once it has. A hold the disk refuses keeps them in the line, begun, for the next settle
	 * (keepAwayInLine); where the line refuses too, in `steersAway`, out of the queue, for the next call, the answer's
	 * end the last (returnUntakenSteers).
	 * On the desktop, the same for the messages of a phone that may no longer write here: they are held in the chat, not
	 * sent, for the person at the computer to send, edit or remove. There is no line there to fall back on.
	 */
	const holdSteersAway = (): Promise<void> => inQueueOrder(async () => {
		steersHoldOwed = false;
		if (session && turnTakesSteers() && pendingSteers.length) {
			const may = isSharedServer() ? sendersMayUseRoom(persistentAgentIdForSession) : undefined;
			const away = pendingSteers.filter((steer) => (may ? steer.who && !may(authorOfPerson(steer.who)!) : !deviceMayWrite(steer.device)));
			if (away.length && steerIntake.runtime !== steerIntake.heard) steersHoldOwed = true;
			else if (away.length) {
				const sentAfter = keyedTurn?.key;
				steersAway.push(...away.map(({ id, text, who, memoryOff }) => ({ id, text, ...(who ? { author: authorOfPerson(who)! } : {}), ...(sentAfter ? { sentAfter } : {}), memoryOff })));
				const rest = pendingSteers.filter((steer) => !away.includes(steer));
				requeueing = rest;
				pendingSteers = [];
				keepUntaken();
				try {
					session.clearQueue();
				} catch (error) {
					app.log.warn({ err: error }, "clearing the runtime's message queue failed");
				}
				const returned: typeof rest = [];
				for (const steer of rest) if (!(await steerActiveTurn(steer, false))) returned.push(steer);
				requeueing = [];
				keepUntaken();
				if (returned.length) sendSteersBack(returned, {});
			}
		}
		if (steersAway.length === 0) return;
		try {
			const refused = holdMoved(persistentAgentIdForSession, persistentConversationId, steersAway);
			const copies = steersAway.filter((message) => refused.includes(message.id)).map((message) => ({ ...message, id: heldIdFor(message.id) }));
			if (copies.length && holdMoved(persistentAgentIdForSession, persistentConversationId, copies).length) throw new Error("a message of a person who may not use the room could not be held");
			const held = steersAway;
			steersAway = [];
			if (!isSharedServer()) sendTurnFrame({ type: "steer_returned", messages: heldAsShown(held), held: true });
		} catch (error) {
			app.log.warn({ err: error }, "holding the messages of people who may not use the room failed");
			// Kept in the line instead, begun: no page is shown them, none runs, and the next settle holds them.
			if (isSharedServer()) try {
				keepAwayInLine(persistentAgentIdForSession, persistentConversationId, steersAway);
				steersAway = [];
			} catch {}
		}
		if (steersAway.length === 0) keepUntaken();
	});
	// What the running answer still holds, as a window that comes back lists it.
	const waitingSteers = (): WaitingMessage[] => pendingSteers.map(({ id, text, who, memoryOff }) => ({ id, text, ...(who ? { author: authorOfPerson(who) } : {}), memoryOff }));
	// Whether a page may not put forward this id for something new, on a shared server: it is of the server's own form
	// (isServerItemId), or one of the ids the server would store for it (the id, and its bubble once a running answer
	// takes it: bubbleIdOf, as the take names it) is someone else's: the conversation's records say so (idOfSomeoneElse),
	// or another person's message waits under it in the running answer. `heldTheirs`: the sender's own held message is
	// under the id (heldIsTheirs).
	const idTakenFrom = (id: string, who: MessageAuthor | undefined, heldTheirs: boolean): boolean => isSharedServer() && (isServerItemId(id)
		|| [id, bubbleIdOf(id)].some((one) => idOfSomeoneElse(persistentAgentIdForSession, persistentConversationId, one, who, heldTheirs) || pendingSteers.some((steer) => steer.id === one && !sameAuthor(authorOfPerson(steer.who), who))));
	// Whether this person's own held message is under the id, as the held list judges it.
	const heldTheirsAt = (id: string, reader: typeof req): boolean => {
		const held = heldMessageOf(persistentAgentIdForSession, persistentConversationId, id);
		return !!held && heldIsTheirs(reader, persistentAgentIdForSession)(held);
	};
	// The held copies whose words went into an answer already, or are held in another message now (TakenCopy's `as`): a
	// window that was away, or a moment behind another, may still list one and hold it again, and it would be sent a second
	// time. The desktop's alone: on a shared server an id is its writer's.
	const sentOnAlready = (): Set<string> => {
		if (isSharedServer()) return new Set();
		const copies = readTakenCopies(persistentAgentIdForSession, persistentConversationId).filter((copy) => copy.as);
		if (!copies.length) return new Set();
		let kept: Set<string>;
		try { kept = new Set([...readHeldMessages(persistentAgentIdForSession, persistentConversationId).map((message) => message.id), ...recentTurnKeys(persistentAgentIdForSession, persistentConversationId), ...pendingSteers.map(({ id }) => id), ...waitingInAnswer(persistentAgentIdForSession, persistentConversationId), ...readTakenSteers(persistentAgentIdForSession, persistentConversationId).flatMap((steer) => (steer.withdrawn ? [] : [steer.id]))]); } catch { return new Set(); }
		// Named oldest first: one held in place of another that was replaced itself is looked up from the newest back.
		const gone = new Set<string>();
		for (const copy of [...copies].reverse()) if (kept.has(copy.as!) || gone.has(copy.as!)) gone.add(copy.id);
		return gone;
	};
	// The held copies the person removed, or took back to edit: a window that was away then lets go of its own copy too.
	const removedCopies = (): string[] => (isSharedServer() ? [] : readTakenCopies(persistentAgentIdForSession, persistentConversationId).filter((copy) => !copy.as).map((copy) => copy.id));
	// A page's messages held for its person (`writer`), none under someone else's id (`theirs`, held nowhere). On the
	// desktop, a page the room left (another window opened a fresh conversation in it; a Delete conversation tells every
	// window instead) holds into the conversation the room is in now (`into`), which its next open shows; the one it left
	// may never open again. `refused`: what the room
	// could not keep (past its writer's held limits, an id held already with other words, or a write that failed: then all).
	// `entered`: words the room has taken in already, held past the limits (holdMoved), which they met as they entered.
	// `threw`: the write failed, so whatever it left on the disk is not the room's to stand behind. `replacing`: the held
	// message one edit is held in place of, in the same write (holdEditOf).
	const holdForPage = (reader: typeof req, writer: MessageAuthor | undefined, asked: readonly HeldMessage[], entered = false, replacing?: HeldMessage): { into: string; fresh: HeldMessage[]; theirs: HeldMessage[]; refused: string[]; threw: boolean } => {
		const own = asked.filter((message) => !idTakenFrom(message.id, writer, heldTheirsAt(message.id, reader)));
		let into = persistentConversationId;
		if (!isSharedServer()) try { into = getPersistentAgentRuntimeState(persistentAgentIdForSession).activeThreadId || persistentConversationId; } catch {}
		// One whose words an answer took already is left out: the list told next no longer names it.
		const gone = entered || into !== persistentConversationId ? new Set<string>() : sentOnAlready();
		const fresh = own.filter((message) => !gone.has(message.id));
		// One that arrives after a Forget goes with it. Refused, its page would show it as not sent and hold it in the new conversation.
		if (conversationForgotten(persistentAgentRootPath(persistentAgentIdForSession), into)) return { into, fresh: [], theirs: [], refused: [], threw: false };
		let refused: string[];
		let threw = false;
		try {
			// Held while an answer runs here, they were sent after its message: a not-sent copy of it goes above them.
			const sentAfter = into === persistentConversationId && activePersistentWebTurn ? keyedTurn?.key : undefined;
			const stamped = fresh.map((message) => ({ ...message, ...(writer ? { author: writer } : {}), ...(sentAfter ? { sentAfter } : {}) }));
			refused = replacing && !entered && into === persistentConversationId && stamped.length === 1 ? holdEditOf(persistentAgentIdForSession, into, stamped[0]!, replacing) : (entered ? holdMoved : holdMessages)(persistentAgentIdForSession, into, stamped);
		} catch (error) {
			app.log.warn({ err: error }, "a page's messages could not be held; that page shows them not sent");
			refused = fresh.map((message) => message.id);
			threw = true;
		}
		return { into, fresh, theirs: asked.filter((message) => !own.includes(message)), refused, threw };
	};
	// A page is listed only its own person's waiting messages on a shared server, as with held ones (heldIsTheirs): no
	// other page learns a waiting message's id or words before the answer takes it, and none takes it into its own queue.
	const waitingShownTo = (reader: typeof req, waiting: readonly WaitingMessage[]): Array<Omit<WaitingMessage, "author">> =>
		(isSharedServer() ? waiting.filter(heldIsTheirs(reader, persistentAgentIdForSession)) : waiting).map(({ id, text, memoryOff }) => ({ id, text, memoryOff, ...quotesField(persistentAgentIdForSession, id) }));
	// Messages handed back to the pages: on a room socket each page is sent its own person's alone, as the held list shows
	// them (heldShownTo), and none is kept for a page that joins.
	const handBackEach = (messages: readonly HeldMessage[], more: { held?: true }): void => {
		const frame = (shown: HeldMessage[]) => ({ type: "steer_returned", messages: shown, ...more });
		sendToWatcher(frame(heldAsShown(messages)), (page) => {
			const mine = heldShownTo(page.req, persistentAgentIdForSession, messages);
			return mine.length ? JSON.stringify(frame(mine)) : undefined;
		});
	};
	// Messages the room could not keep, to their writers' pages alone, beside the held list as each page may see it.
	const tellNotKept = (messages: readonly HeldMessage[]): void => {
		let list: HeldMessage[] = [];
		try { list = readHeldMessages(persistentAgentIdForSession, persistentConversationId); } catch {}
		const frame = (held: HeldMessage[], unheld: HeldMessage[]) => ({ type: "held_changed", held, unheld: unheldAsShown(unheld) });
		sendToWatcher(frame([], []), (page) => {
			const mine = heldShownTo(page.req, persistentAgentIdForSession, messages);
			return mine.length ? JSON.stringify(frame(heldShownTo(page.req, persistentAgentIdForSession, list), mine)) : undefined;
		});
	};
	const steersAsHeld = (steers: typeof pendingSteers): HeldMessage[] => steers.map(({ id, text, who, memoryOff }) => ({ id, text, ...(who ? { author: authorOfPerson(who) } : {}), memoryOff }));
	// Messages the running answer did not take, back to their writers: on a room socket each page its own person's alone.
	const sendSteersBack = (steers: typeof pendingSteers, more: { held?: true }): void => {
		if (roomSocket) handBackEach(steersAsHeld(steers), more);
		else sendTurnFrame({ type: "steer_returned", messages: heldAsShown(steersAsHeld(steers)), ...more });
	};
	// The runtime keeps steers it has not taken across Stop and into its next
	// run. They go back to the page after Stop, at the answer's end and when
	// the turn settles, so none rides silently into a later message.
	// `stopped`: the person's Stop sent them back: they are held, for the person to send, edit or remove.
	const returnUntakenSteers = (stopped = false): void => {
		// The answer ends, and its handle and session may go with it: words of people who may not use the room that no
		// hold nor the line took yet are tried once more while they are still here.
		if (steersAway.length) void holdSteersAway();
		if (!session) return;
		const returned = pendingSteers;
		pendingSteers = [];
		try { session.clearQueue(); } catch (error) { app.log.warn({ err: error }, "clearing the runtime's message queue failed"); }
		if (returned.length === 0) return;
		// After a Stop, with no window to take them, or the server stopping before a page could send them on, they wait on
		// disk until the person acts: nothing queued goes on by itself after a Stop, and none goes back into a box.
		const held = stopped || serverStopping() || (detachedFromClient && !detachedCookingHandle?.adopterConnectionId);
		// On a room socket one whose page has left waits there too, so the pages still on the room list it: only that page
		// acts on it. On a shared server the room's live host judges it, so a page in the room that adopted this answer counts.
		const room = roomSocket;
		const host = isSharedServer() ? roomHosts.get(persistentAgentIdForSession) : undefined;
		const pageGone = !held && room ? returned.filter((steer) => steer.page && (host ? !host.hasPage((open) => open === steer.page) : !room.has(steer.page))) : [];
		const kept = held ? returned : pageGone;
		let heldAll = true;
		if (kept.length) {
			try {
				// A move of words the room already had: the held limits never refuse it. Queued for this answer, they were sent
				// after its message: a not-sent copy of it goes above them.
				const sentAfter = keyedTurn?.key;
				const refused = holdMoved(persistentAgentIdForSession, persistentConversationId, steersAsHeld(kept).map((message) => (sentAfter ? { ...message, sentAfter } : message)));
				if (refused.length) app.log.warn({ refused: refused.length }, "untaken messages held already under other words stay with the page only");
			} catch (error) {
				heldAll = false;
				app.log.warn({ err: error }, "holding the untaken messages failed");
			}
		}
		// A hold the disk refused leaves them named in the running record, for a settle to hold: after a kill, or after this
		// end's removal of the record fails (killed-turn-line.ts).
		if (heldAll) keepUntaken();
		if (held) {
			// On a room socket of a shared server, their pages are told what the room could not keep, as a failed hold's
			// own page is: shown not sent there and held again at the page's next ready, never shown held.
			if (!heldAll && roomSocket && isSharedServer()) tellNotKept(steersAsHeld(kept));
			else sendSteersBack(returned, { held: true });
			return;
		}
		if (pageGone.length) sendSteersBack(pageGone, { held: true });
		const back = returned.filter((steer) => !pageGone.includes(steer));
		// One whose held copy went as it was sent into this answer gets the copy back first: its page sends the message on
		// in that copy's place, which is refused for a copy that a send took.
		const tookCopy = new Set(readTakenCopies(persistentAgentIdForSession, persistentConversationId).filter((copy) => copy.as === copy.id).map((copy) => copy.id));
		const again = back.filter((steer) => tookCopy.has(steer.id));
		if (again.length) {
			try { holdMoved(persistentAgentIdForSession, persistentConversationId, steersAsHeld(again)); } catch (error) { app.log.warn({ err: error }, "giving untaken messages their held copies back failed"); }
		}
		if (back.length) sendSteersBack(back, {});
	};
	// Forget on a shared server takes the running answer's untaken messages with its conversation: held there before the
	// answer stops, never handed back, so the Forget tells their senders and erases them. One that can't be held stays
	// with the answer, handed back at its end as before; a Forget refused after this leaves them held.
	const holdUntakenForBoundary = (): void => {
		if (!session || pendingSteers.length === 0) return;
		const kept = pendingSteers;
		let refused: string[];
		try {
			refused = holdMoved(persistentAgentIdForSession, persistentConversationId, steersAsHeld(kept));
		} catch (error) {
			app.log.warn({ err: error }, "the running answer's untaken messages could not be held before Forget");
			return;
		}
		// One whose id is held already with other words stays with the answer, handed back at its end.
		pendingSteers = kept.filter((steer) => refused.includes(steer.id));
		keepUntaken();
		try { session.clearQueue(); } catch (error) { app.log.warn({ err: error }, "clearing the runtime's message queue failed"); }
	};
	/**
	 * A message the person sent while the room answers. During a step it goes
	 * in after the step; a waiting question it declines (when the person
	 * started typing after it opened) once the message is in; while the
	 * model thinks or writes, it goes in at the next step or right after the
	 * answer. Cmd/Ctrl+Enter stops the answer at the words on screen and the
	 * message goes next.
	 */
	const routeSteer = async (request: SteerRequest, page?: RoomPage, who: RoomPerson | undefined = page && pagePerson(page.req)): Promise<SteerRouted> => {
		const refused = { type: "steer_refused" as const, id: request.id };
		// A scheduled answer takes no message of the person's: it waits on its page and goes as the next one. Checked here, in the
		// answer's own connection, so a page that stepped back into it after a reload is refused the same way.
		if (scheduledTurn || !request.id || !request.text.trim() || !turnTakesSteers() || !session) return refused;
		roomCommandTools?.personSpoke();
		roomAsks?.personSpoke();
		const state = session.agent.state;
		const phase = answerPhase({ questionOpen: uiContext.hasOpenQuestions(), pendingToolCalls: state.pendingToolCalls.size, retrying: ((session as any).retryAttempt ?? 0) > 0 || (session as any).isCompacting === true, providerTools: providerToolsRunning.size, streaming: state.streamingMessage as any, last: state.messages.at(-1) as any });
		const way = steerWay(phase, request);
		if (way === "cut" || way === "cut-quiet") {
			markStop(true, way === "cut" ? request.shown : 0);
			// Messages still waiting for a step go with this one.
			returnUntakenSteers();
			// The person answered the waiting question with a message, not with Stop.
			if (phase === "question") uiContext.declineOpenQuestionsOnce(DECLINED_FOR_MESSAGE_SENTENCE);
			void abortActivePersistentWebTurn("cancelled");
			return { type: "steer_cut", id: request.id, quiet: way === "cut-quiet" };
		}
		try {
			// A conversation of the old format runs on a session with no file.
			const oldFormat = !(session as any).sessionManager?.getSessionFile?.();
			noteSentIntoAnswer(persistentAgentIdForSession, persistentConversationId, { memoryOff: request.memoryOff === true, oldFormat, bubble: bubbleIdOf(request.id), ...(keyedTurn ? { key: keyedTurn.key } : {}), from: turnSteps.fromNow(), anchor: turnStartAnchorItemId });
		} catch (error) {
			// It can't be kept out of learning here, so it waits and goes as its own message.
			app.log.warn({ err: error, agentId: persistentAgentIdForSession }, "a message sent into an answer could not be kept out of learning");
			return refused;
		}
		if (!(await steerInOrder({ id: request.id, text: request.text, ...(page ? { page } : {}), ...(who ? { who } : {}), memoryOff: request.memoryOff, ...(request.device ? { device: request.device } : {}) }))) return refused;
		if (way === "steer-then-decline") uiContext.declineOpenQuestionsOnce(DECLINED_FOR_MESSAGE_SENTENCE);
		// Begun before the question opened: other questions stay for that. A mail or an event is asked about again once the model read
		// this, as it may be the very "no, without the offer" that a yes on the card would pass over.
		else uiContext.declineEverydayChangesOnce(DECLINED_FOR_MESSAGE_SENTENCE);
		// The model already finished its text: the message goes in right after it, not after a step.
		return { type: "steer_waiting", id: request.id, ...(phase === "ending" ? { afterText: true as const } : {}) };
	};
	// What an answer spent, on the usage ledger: the turn's own row, or a scheduled run's when it came after that run's row was written.
	const recordAnswerUsage = (msg: any, kind: "chat" | "scheduled", model: any): void => {
		const u = msg.usage;
		const toolsUsed = turnTrace.toolCalls.map((t) => t.name).filter(Boolean);
		const turnProvider: string | undefined = model?.provider ?? msg.provider ?? undefined;
		recordUsage({ ts: Date.now(), agent: activeOwner, persona, model: msg.model, modelLabel: model ? webChatModelLabel(model.provider, model) : undefined, provider: turnProvider, authType: resolveUsageAuthType(turnProvider, true), kind, ...rowUsageOf(callUsageOf(u)!), tools: toolsUsed.length ? toolsUsed : undefined, ...(keyedTurn && keyedTurn.steps === turnSteps ? { answer: keyedTurn.key } : {}) });
	};
	/**
	 * The turn is ended by force: its session goes at once, and what it was
	 * writing is kept as a Stop keeps it, for the same end as any other turn's.
	 * The session's own copy stays as a restart of the app would leave it.
	 */
	const cutActiveTurn = (turn: ActivePersistentWebTurn): void => {
		const cut = session;
		if (!cut) return;
		app.log.warn({ agentId: persistentAgentIdForSession, turnId: turn.turnId, reason: turn.terminalReason }, "a stopped persistent-room turn did not end in time; ended by force");
		returnUntakenSteers();
		const writing = cut.agent.state.streamingMessage;
		if (writing?.role === "assistant") {
			const answer = { ...writing, stopReason: "aborted" as const };
			turnSteps.note(answer, { shownAtStop: turn.shownAtStop });
			const text = turn.shownAtStop !== undefined ? shownPart(revealedTextOf(answer.content), turn.shownAtStop) : textFromParts(answer.content);
			const landed = landedTextAfter({ text: turnTrace.finalAssistantText, retryFrom: turnTrace.retryFrom }, text, false);
			turnTrace.finalAssistantText = landed.text;
			turnTrace.retryFrom = landed.retryFrom;
			keepAnswerNote(turn, answer);
		} else keepAnswerNote(turn, { role: "toolResult" });
		// A page that stepped back into the turn keeps its own connection, so it is told the turn ended; any other opens the room again.
		if (detachedFromClient) {
			const endedBy = turnEndedByOf(turn);
			sendTurnFrame({ type: "event", event: { type: "agent_end", messages: [], ...(endedBy ? { endedBy } : {}) } });
		}
		turnFrameCoalescer.flush();
		const kind = scheduledTurn ? "scheduled" as const : "chat" as const;
		const model = (cut as any).model;
		session = null;
		sessionDisposed = true;
		endCutSession(cut as any, {
			answered: (message: any) => {
				if (message.usage && !answerlessCallMovedNothing(message)) recordAnswerUsage(message, kind, model);
			},
			// A step that went on may have started a command since: its own box ends again, never another answer's.
			ended: () => {
				void roomBox?.endTurn();
				void windowsBox?.endTurn();
			},
		});
	};
	/** After a turn ended by force: the room is free at once, and its pages open it again on a fresh session. */
	const retireConnection = (): void => {
		retired = true;
		// What waits to be sent stays with the person, as when the server stops: a page that sent it on opening the room
		// again, before it heard what the room holds, would list it a second time.
		const held = readHeldMessages(persistentAgentIdForSession, persistentConversationId);
		if (held.length) handBackEach(held, { held: true });
		releaseLiveConnectionForStop();
		if (persistentRoomLiveSessions.get(persistentAgentIdForSession) === liveSessionHandle) persistentRoomLiveSessions.delete(persistentAgentIdForSession);
		letRoomGo();
		try { socket.close(); } catch {}
	};
	// Set while Forget ends this connection's conversation: it tells the pages and closes them itself.
	let endingForBoundary = false;
	const disposeSessionAfterAbortIfNeeded = async (reason: "cancelled" | "disconnect_cancelled" = "disconnect_cancelled"): Promise<void> => {
		if (sessionDisposed) return;
		const sessionToDispose = session;
		if (!sessionToDispose) return;
		// A pick getting the chat ready ends with its session: nothing it started writes into the chat afterwards.
		if (pickUnderWay) {
			pickUnderWay.stop("gone");
			if (shorteningBeforeMessage) {
				shorteningBeforeMessage.stopped = true;
				try { (sessionToDispose as any).abortCompaction?.(); } catch (error) { app.log.warn({ err: error }, "stopping a pick's shortening failed"); }
			}
		}
		if (activePersistentWebTurn && !activePersistentWebTurn.promptSettled) {
			await abortActivePersistentWebTurn(reason);
		}
		if (sessionDisposed) return;
		sessionDisposed = true;
		stopOverflowRecovery(true);
		// Not waited for: a program slow to exit never holds up Forget this conversation.
		void endRoomSession(sessionToDispose as any);
	};

	// The client is gone but the turn ran to its end —
	// land the outcome into the thread file server-side, the same write shape
	// scheduled background execution uses. The client may have persisted a
	// partial tail of this very answer before the drop (debounced persist /
	// leave save); the landed text carries the WHOLE turn, so trailing
	// assistant items after the last user item are superseded, not additional.
	// Parked as standby so the launcher offers Resume, like a scheduled run.
	const landDetachedTurnOutcome = (turnId: string, terminalReason: PersistentWebTurnTerminalReason, options: { watchedByAdopter?: boolean; snapshot?: SettledTurnLandingSnapshot; handedBack?: boolean } = {}): void => {
		const current = getPersistentAgentThread(persistentAgentIdForSession, persistentConversationId);
		if (!current || current.state === "closed") return;
		// `watchedByAdopter` means a session stepped back in and
		// watched this turn land live. The write itself stays (it is the
		// crash-safe record of the paid answer, and the adopter's own persist
		// supersedes it with equivalent content), but everything that assumes
		// nobody saw the landing does not: no "after you left the room" notes
		// (the adopter watched the live error), no standby parking (the room is
		// open), no unseen marker (the answer was seen landing).
		const watched = options.watchedByAdopter === true;
		// A message handed back to the box took its failed attempts with it: their partial text is no answer to land.
		const finalText = options.handedBack ? "" : (options.snapshot ? options.snapshot.finalAssistantText : turnTrace.finalAssistantText).trim();
		const safeTurnId = turnId.replace(/[^a-zA-Z0-9_-]+/g, "_").slice(0, 96);
		let items = [...(current.items ?? [])];
		// Where the landing's own items begin: past what it keeps of the file.
		let ownFrom = items.length;
		// A snapshot outlives its turn, so it says itself whether the stop cut it.
		const stopCut = options.snapshot ? options.snapshot.stoppedByServer === true : activePersistentWebTurn?.turnId === turnId && activePersistentWebTurn.stoppedByServer === true;
		// A snapshot is of a turn that ended with its person in the room: no away limit stopped it.
		const awayLimit = options.snapshot || activePersistentWebTurn?.turnId !== turnId ? undefined : activePersistentWebTurn.awayLimit;
		// A turn with no answer keeps its steps too: they say what became of a question nobody answered.
		// A handed-back message is held for its sender, not sent, so its attempts' steps (a call cut off mid-stream reads as "stopped") are no record of it.
		const landedSteps = options.handedBack ? [] : (options.snapshot ? options.snapshot.stepLog : turnSteps)?.items(`detached-step-${safeTurnId}`) ?? [];
		// A snapshot whose answer the person stopped before any of it showed still lands its prompt.
		if (finalText || landedSteps.length > 0 || options.snapshot) {
			// Supersede anchored on the last item the file held at TURN START
			// (same fix as the client's reattach supersede): only items the
			// cooking turn itself produced are debris. Anchoring on the last
			// USER item, as this used to, deleted the PREVIOUS turn's completed
			// answer whenever the crash-leave never persisted this turn's
			// prompt. Null anchor means the thread was empty at turn start
			// (everything is this turn's); a set-but-missing anchor deletes
			// nothing; an unknown anchor falls back to the old rule. An earlier
			// answer the page saved after this turn began stays too.
			const anchorItemId = options.snapshot
				? earlierTurnsAnchorItemId(items, options.snapshot.anchorItemId, options.snapshot.earlierPromptsAfterAnchor)
				: earlierTurnsAnchorItemId(items, detachedCookingHandle?.anchorItemId, detachedCookingHandle?.earlierPromptsAfterAnchor ?? null);
			let cutIndex: number;
			if (anchorItemId === null) {
				cutIndex = -1;
			} else if (typeof anchorItemId === "string") {
				let found = -1;
				for (let i = items.length - 1; i >= 0; i--) {
					if (String((items[i] as any)?.id ?? "") === anchorItemId) { found = i; break; }
				}
				cutIndex = found >= 0 ? found : items.length - 1;
			} else {
				let lastUserIndex = -1;
				for (let i = items.length - 1; i >= 0; i--) {
					if ((items[i] as any)?.kind === "user") { lastUserIndex = i; break; }
				}
				cutIndex = lastUserIndex;
			}
			// A message the turn took lands where the turn took it: the bubble the page saved for it goes, so it shows once.
			const tookIds = new Set(landedSteps.flatMap((item) => (item.kind === "user" ? [item.id] : [])));
			items = items.filter((item, index) => !(index > cutIndex && (item as any)?.kind === "user" && tookIds.has(String((item as any)?.id ?? ""))));
			const tailHasUser = items.some((item, index) => index > cutIndex && isPromptItem(item));
			// Assistant AND tool items go, the same predicate as the client's
			// reattach supersede: a persisted tool chip's toolCallId died with
			// the connection that ran it, so leaving it would strand a
			// permanent running spinner in the landed transcript.
			// The turn's own away-notes are stripped alongside the superseded
			// tail and re-appended below, so a landing that runs twice keeps
			// the transcript in the order it happened instead of leaving its
			// notes stranded in front of the answer.
			items = items.filter((item, index) => !((index > cutIndex && ((item as any)?.kind === "assistant" || (item as any)?.kind === "tool")) || String((item as any)?.id ?? "").startsWith(`detached-declined-${safeTurnId}-`)));
			ownFrom = items.length;
			// The crash-leave that lost the partial can lose the PROMPT too:
			// land it alongside the answer, so the transcript never shows an
			// answer to a question that is not there.
			// The restored prompt is stamped with the turn's start (when it was
			// sent), the answer with the moment the turn settled; a repair that
			// runs later must not date the messages by its own clock. No known
			// start means no stamp rather than a wrong one.
			const anchorUserText = (options.snapshot ? options.snapshot.userText : detachedCookingHandle?.userText ?? "").trim();
			const turnStartedAt = options.snapshot ? options.snapshot.startedAt : detachedCookingHandle?.startedAt;
			if (!tailHasUser && anchorUserText) {
				items.push({ kind: "user", id: `detached-user-${safeTurnId}`, text: anchorUserText, ...(typeof turnStartedAt === "number" ? { ts: turnStartedAt } : {}) });
			}
			items.push(...landedSteps);
			if (finalText) items.push({ kind: "assistant", id: `detached-assistant-${safeTurnId}`, text: finalText, streaming: false, ts: options.snapshot ? options.snapshot.settledAt : Date.now() });
			// A partial that landed because the turn FAILED (provider error, or
			// an away limit stopped it) must not read as a finished answer to
			// someone opening the room later.
			if (finalText && terminalReason === "failed" && !watched) {
				const id = `detached-partial-${safeTurnId}`;
				items.push(awayLimit ? awayLimitLine(id, awayLimit, true) : { kind: "system", id, text: stopCut ? STOP_CUT_ANSWER_SENTENCE : AWAY_PARTIAL_SENTENCE, level: "error" });
			}
		}
		if (!finalText && terminalReason === "failed" && !watched && !options.handedBack) {
			const id = `detached-failure-${safeTurnId}`;
			items.push(awayLimit ? awayLimitLine(id, awayLimit, landedSteps.some((item) => item.kind === "tool")) : { kind: "system", id, text: stopCut ? STOP_CUT_ANSWER_SENTENCE : AWAY_FAILURE_SENTENCE, level: "error" });
		}
		// A dialog that came up with nobody in the room was answered with a safe
		// default so the turn could keep going. Say that in the transcript
		// itself, deterministically, instead of hoping the answer mentions it.
		// Bookkeeping must never cost the answer: the landed text is the paid
		// result of this turn, the notes are an adornment on top of it.
		try {
			items = autoDeclinedQuestions.appendItems(items, `detached-declined-${safeTurnId}`);
		} catch (error) {
			app.log.warn({ err: error }, "failed to append auto-declined question notes to the detached landing");
		}
		writePersistentAgentThread(persistentAgentIdForSession, persistentConversationId, {
			state: watched ? current.state : "standby",
			origin: current.origin,
			model: current.model,
			items,
		}, {
			// The model already ran and its tokens are spent; this write only
			// lands the paid answer under the thread's existing lock (same
			// reasoning as the scheduled-background landing write).
			allowInactiveProfileModel: true,
			// The person may have moved to another conversation in the instant
			// the answer finished: the answer lands in this one, the room stays
			// on the newer one, and the next message there is not refused.
			keepRuntimeIfMoved: true,
		});
		landedThroughItemId = items.length > ownFrom ? String((items.at(-1) as any)?.id ?? "") || undefined : undefined;
		if (watched) return;
		// Slice 3: nobody was connected to see this landing — record the unseen
		// marker (away-notice shape) so the list of a fresh session can still badge
		// the room. Cleared when a page in view shows this conversation. Best-effort:
		// the landed answer above must never be lost to marker bookkeeping.
		try {
			recordPersistentAgentUnseenLandedAnswer(persistentAgentIdForSession, {
				threadId: persistentConversationId,
				turnId: safeTurnId,
				terminalReason: terminalReason === "completed" ? "completed" : "failed",
				stoppedEarly: terminalReason !== "completed" && stopCut,
			});
		} catch (error) {
			app.log.warn({ err: error }, "failed to record unseen landed-answer marker");
		}
	};

	/** What a keyed turn lands before its answer: the edit's line, and its question as the bubble showed it. */
	const keyedTurnFirstItems = (turn: KeyedTurn): ThreadItem[] => {
		const own: ThreadItem[] = [];
		if (turn.editLine) own.push({ kind: "system", id: turn.editLine.id, text: turn.editLine.text, level: "info" });
		const question = turn.shown?.text ?? turn.strippedText;
		const files = turn.shown?.files ?? [];
		if (!turn.continued && (question.trim() || files.length > 0)) own.push({ kind: "user", id: turn.key, text: question, ...(files.length ? { attachments: files } : {}), ...(typeof turn.startedAt === "number" ? { ts: turn.startedAt } : {}), ...(turn.shown?.call ? { call: turn.shown.call } : {}), ...(turn.author ? { author: turn.author } : {}) });
		if (turn.connectorLines) own.push(...turn.connectorLines);
		return own;
	};
	/** The current keyed turn's question (none for a Try again) and the messages it took, as the server holds them, for the ready frame of a page that joins while it runs. */
	const runningMessages = (): ThreadItem[] => {
		const turn = keyedTurn && keyedTurn.steps === turnSteps ? keyedTurn : null;
		return turn ? [...keyedTurnFirstItems(turn), ...turn.steps.keyedItems().filter((item) => item.kind === "user").map((item): ThreadItem => ({ ...item }))] : [];
	};
	/**
	 * The keyed turn's running-turn record (turn-pieces-store.ts): what lands first, and on a shared server each message
	 * the answer took with who sent it, which a kill would otherwise lose (a page's save of it names nobody), and each it
	 * has not taken yet (queued, being queued again, and the words of people who may not use the room not held yet),
	 * which a kill hands back to its sender. A message's take moves it from one to the other in this one write.
	 */
	const keepKeyedTurnRunning = (turn: KeyedTurn, turnId: string, startedAt: number): boolean => {
		const taken: ThreadItem[] = turn.steps.keyedItems().filter((item) => item.kind === "user" && "author" in item).map((item) => ({ ...item }));
		const waiting = [...pendingSteers, ...requeueing.filter((steer) => !pendingSteers.some((queued) => queued.id === steer.id))];
		const untaken: UntakenMessage[] = isSharedServer() ? [...waiting.flatMap(({ id, text, who, memoryOff }) => (who ? [{ id, text, author: authorOfPerson(who)!, memoryOff }] : [])), ...steersAway.flatMap(({ id, text, author, memoryOff }) => (author ? [{ id, text, author, memoryOff }] : []))] : [];
		return keepRunningTurn(persistentAgentIdForSession, persistentConversationId, { turnId, key: turn.key, startedAt, continued: turn.continued, ...(turn.startAnchorId ? { startAnchorId: turn.startAnchorId } : {}), own: [...keyedTurnFirstItems(turn), ...taken], ...(turn.endedWhole ? { finished: keyedLandingItemsOf(turn, "completed", { watched: true, stopCut: false }).own } : {}), ...(untaken.length ? { untaken } : {}) });
	};
	/** The running record says the answer ended whole, or, once a Stop cuts it or the runtime goes on, that it did not. */
	const tellEndedWhole = (ended: boolean): void => {
		const turn = keyedTurn && keyedTurn.steps === turnSteps ? keyedTurn : null;
		if (!turn || !activePersistentWebTurn || (turn.endedWhole ?? false) === ended) return;
		turn.endedWhole = ended;
		keepKeyedTurnRunning(turn, activePersistentWebTurn.turnId, activePersistentWebTurn.startedAt ?? turn.startedAt ?? Date.now());
	};
	/** On a shared server, the running keyed turn's record names what it has not taken yet; false when that write failed. */
	const keepUntaken = (): boolean => {
		if (!isSharedServer()) tellQueuedBeside(persistentAgentIdForSession, persistentConversationId, connectionId);
		const turn = keyedTurn && keyedTurn.steps === turnSteps ? keyedTurn : null;
		if (!isSharedServer() || !turn || !activePersistentWebTurn) return true;
		return keepKeyedTurnRunning(turn, activePersistentWebTurn.turnId, activePersistentWebTurn.startedAt ?? turn.startedAt ?? Date.now());
	};
	/**
	 * A keyed turn's landing, by id (thread-items-by-id.ts), built at its
	 * settle and landed now, or kept in the room's folder until the page says
	 * it kept a message the room offered back. Every keyed turn lands, watched
	 * or not: its question as the bubble showed it, its parts, steps and taken
	 * messages, its declined notices by the card rule, and its lines only when
	 * nobody watched it end.
	 */
	/**
	 * A stop ended by force that no page saw end says so as a restart would
	 * have: the page draws its own line at that end, so one that went before it
	 * left none, unless it saved one as it left (a line, or a part marked cut).
	 * A page's own line has no name of its turn, and none is drawn before the
	 * Stop, so one the conversation held by then is an earlier answer's. A line
	 * about a change to the room is the server's, and says nothing of the stop.
	 */
	const cutLeftUntold = (key: string, linesAtStop: ReadonlySet<string> | undefined, seen: boolean): boolean => {
		if (seen) return false;
		const items = (getPersistentAgentThread(persistentAgentIdForSession, persistentConversationId)?.items ?? []) as ThreadItem[];
		return !items.some((item) => (item.kind === "system" && item.roomChange === undefined && !linesAtStop?.has(String(item.id))) || (ofTurn(item, key) && item.stoppedAt !== undefined));
	};
	const keyedLandingItemsOf = (turn: KeyedTurn, terminalReason: PersistentWebTurnTerminalReason, options: { watched: boolean; stopCut: boolean; awayLimit?: AwayLimit; cutUntold?: boolean }): KeyedLanding => {
		const { key } = turn;
		const own: ThreadItem[] = keyedTurnFirstItems(turn);
		const made: ThreadItem[] = turn.steps.keyedItems().map((item) => ({ ...item }));
		own.push(...made);
		if ((terminalReason === "failed" && !options.watched) || options.cutUntold) {
			const answered = made.some((item) => item.kind === "assistant" && String(item.text ?? "").trim());
			const id = answered ? partialLineId(key) : failureLineId(key);
			const stopLine = options.stopCut || options.cutUntold;
			const line: ThreadItem = options.awayLimit ? awayLimitLine(id, options.awayLimit, answered || made.some((item) => item.kind === "tool")) : { kind: "system", id, text: stopLine ? STOP_CUT_ANSWER_SENTENCE : answered ? AWAY_PARTIAL_SENTENCE : AWAY_FAILURE_SENTENCE, level: "error" };
			// On a shared server the line of an answer that failed or hit a limit unwatched is the person's who started the turn, as
			// its start kept them, a schedule's nobody's; a stop's is told to everyone, and its saved line asks only that person to send again.
			let owner: MessageAuthor | null | undefined;
			if (isSharedServer()) try { owner = turnAskerOf(persistentAgentIdForSession, persistentConversationId, key); } catch {}
			own.push(!isSharedServer() ? line : !stopLine ? { ...line, concerns: concernsFor(owner) } : options.awayLimit ? line : { ...line, askedBy: owner ?? null });
		}
		try {
			own.push(...autoDeclinedQuestions.noticeItems(declinedNoticeIdPrefix(key)));
		} catch (error) {
			app.log.warn({ err: error }, "failed to add auto-declined question notes to the keyed landing");
		}
		const gone = made.flatMap((item) => (item.kind === "assistant" && isEmptyCut(item) ? [String(item.id)] : []));
		return { key, continued: turn.continued, ...(turn.startAnchorId ? { startAnchorId: turn.startAnchorId } : {}), own, gone };
	};
	/** `unseen`: nobody watched the turn end, so the conversation waits in standby and the room's badge names it. */
	const landKeyed = (landing: KeyedLanding, unseen: { turnId: string; terminalReason: PersistentWebTurnTerminalReason; stoppedEarly: boolean } | null): void => {
		const { key, own, gone } = landing;
		const current = getPersistentAgentThreadOrThrow(persistentAgentIdForSession, persistentConversationId);
		if (!current || current.state === "closed") return;
		// A part Stop cut to nothing stays out of later saves too.
		rememberRemovedIds(persistentAgentIdForSession, persistentConversationId, gone);
		const items = landTurnItems(current.items ?? [], own, { key, continued: landing.continued, startAnchorId: landing.startAnchorId, recentKeys: recentTurnKeys(persistentAgentIdForSession, persistentConversationId) }, removedIdsOf(persistentAgentIdForSession, persistentConversationId));
		writePersistentAgentThread(persistentAgentIdForSession, persistentConversationId, {
			state: unseen ? "standby" : current.state,
			origin: current.origin,
			model: current.model,
			items,
		}, { allowInactiveProfileModel: true, keepRuntimeIfMoved: true });
		// The next message of an adopting window starts after the turn's last item.
		const ownIds = new Set(own.map((item) => String(item.id)));
		const last = [...items].reverse().find((item) => ownIds.has(String(item.id ?? "")));
		landedThroughItemId = last ? String(last.id) : undefined;
		if (!unseen) return;
		try {
			recordPersistentAgentUnseenLandedAnswer(persistentAgentIdForSession, {
				threadId: persistentConversationId,
				turnId: unseen.turnId.replace(/[^a-zA-Z0-9_-]+/g, "_").slice(0, 96),
				terminalReason: unseen.terminalReason === "completed" ? "completed" : "failed",
				stoppedEarly: unseen.stoppedEarly,
			});
		} catch (error) {
			app.log.warn({ err: error }, "failed to record unseen landed-answer marker");
		}
	};

	/** An answer that couldn't be saved, as on a full disk: tried again until it is, and before this conversation's next message. */
	let owedLanding: { land: () => void; timer: NodeJS.Timeout } | null = null;
	const landOwed = (): void => {
		const owed = owedLanding;
		if (!owed) return;
		// Whatever kept it from landing: its running record waits with it, and the next start lands it from there.
		try { owed.land(); } catch { return; }
		clearInterval(owed.timer);
		owedLanding = null;
	};
	const oweLanding = (land: () => void): void => {
		landOwed();
		// A second one can only join a first still owed: they land in their order.
		const before = owedLanding;
		if (before) clearInterval(before.timer);
		const timer = setInterval(landOwed, 5_000);
		timer.unref();
		let first = before?.land;
		owedLanding = { timer, land: () => { first?.(); first = undefined; land(); } };
	};

	// Expose this live session to lifecycle endpoints (Memento force-close).
	let handingOver: Promise<void> | undefined;
	let givingWay: Promise<void> | undefined;
	const liveSessionHandle: PersistentRoomLiveSession = {
		connectionId,
		conversationId: persistentConversationId,
		handsOver: !isSharedServer() && handsOver(params),
		// An adopted cooking turn runs in the DETACHING connection's
		// closure; quiescing this session must stop that turn too, or Memento
		// would dispose an idle session while the room keeps cooking.
		quiesceForBoundary: async () => {
			// Set first: the line starts no message into a conversation that is closing.
			endingForBoundary = true;
			if (isSharedServer()) holdUntakenForBoundary();
			const cooking = claimedCookingTurn;
			if (cooking && !cooking.settled) { try { await cooking.stop(connectionId); } catch {} }
			await disposeSessionAfterAbortIfNeeded("cancelled");
		},
		holdSteersAway: () => holdSteersAway(),
		notify: (message: string) => { try { socket.send(JSON.stringify({ type: "ui_request", kind: "notify", id: `memento_${Date.now().toString(36)}`, message, level: "info" })); } catch {} },
		closeSocket: () => { try { socket.close(); } catch {} },
		roomGone: async () => {
			send({ type: "room_gone", how: "deleted" });
			await liveSessionHandle.quiesceForBoundary().catch(() => undefined);
			// A page that went away without a word answers no goodbye.
			const gone = setTimeout(() => pageSocket.terminate(), 1_000);
			socket.once("close", () => clearTimeout(gone));
			socket.close();
		},
		quietSince: () => {
			if (!session || givingWay || socket.readyState !== socket.OPEN || activePersistentWebTurn || turnWindingDown || workspaceRebindInFlight || closingAtTurnEnd || shorteningBeforeMessage || autoSummaryRunning) return null;
			if ((claimedCookingTurn && !claimedCookingTurn.settled) || roomAnswerReserved(persistentAgentIdForSession) || consultRunningIn(persistentAgentIdForSession) || uiContext.hasOpenQuestions() || roomStillAnswers((session as any).sessionId)) return null;
			// In a call the person thinks between two sentences, and the chat must not go from under them.
			return spokeLast ? roomActiveAt + CALL_PAUSE_MS : roomActiveAt;
		},
		giveWay: (task) => {
			givingWay ??= new Promise((gone) => {
				let ended: NodeJS.Timeout | undefined;
				socket.once("close", () => { clearTimeout(ended); gone(); });
				app.log.info({ agentId: persistentAgentIdForSession }, "an open room gives way to its task");
				send({ type: "error", code: "room_on_task", task: task.name, runId: task.runId, message: "A scheduled task is running in this room." });
				// Open a moment longer, so a message sent just then is answered and waits on its page instead of being lost.
				setTimeout(() => {
					// A page that went away without a word answers no goodbye.
					ended = setTimeout(() => pageSocket.terminate(), 1_000);
					socket.close();
				}, GIVING_WAY_MS);
			});
			return givingWay;
		},
		handOver: (onPhone) => {
			// Asked twice while this window still leaves: the second page waits for the same moment.
			if (handingOver) return handingOver;
			// A window that has left holds nothing: its answer is claimed as it stands.
			if (isSharedServer() || socket.readyState !== socket.OPEN || !turnKeepsCookingOnClose() || !(uiContext.hasOpenQuestions() || onPhone !== !!remoteDeviceForSession)) return undefined;
			handingOver = new Promise((handedOver) => {
				// A page that went away without a word answers no goodbye.
				const gone = setTimeout(() => pageSocket.terminate(), 1_000);
				socket.once("close", () => { clearTimeout(gone); handedOver(); });
				send(displacedFrame(onPhone, !!remoteDeviceForSession));
				socket.close();
			});
			return handingOver;
		},
		switchModel: async (lock, notice, change, shortenFirst) => {
			if (workspaceRebindInFlight) { try { await workspaceRebindInFlight; } catch {} }
			if (activePersistentWebTurn || autoSummaryRunning || (claimedCookingTurn && !claimedCookingTurn.settled)) {
				throw Object.assign(new Error(SWITCH_WHILE_ANSWERING_MESSAGE), { statusCode: 409, code: "switch_answering" });
			}
			const runtimeCwd = persistentRoomRuntimeCwdForEffectiveWorkspacePolicy(resolvePersistentRoomEffectiveWorkspacePolicy(persistentAgentIdForSession, persistentConversationId), REPO_ROOT);
			let noticeId = "";
			let replaces: string | null = null;
			// A pick's refusal before the switch moved anything is the route's answer, not a failed bind.
			let shortened = shortenFirst === undefined;
			const rebind = (async () => {
				if (shortenFirst) await shortenForPick(shortenFirst);
				shortened = true;
				const ending = session;
				session = null;
				if (!sessionDisposed) {
					sessionDisposed = true;
					// Waited for before the next binds: its end lets go of what the model's provider keeps for this conversation, which the next one shares.
					await endRoomSession(ending as any);
				}
				const switched = switchPersistentAgentThreadModel(persistentAgentIdForSession, persistentConversationId, lock, { notice, runtimeCwd, ...(change ? { change } : {}) });
				persistentAgentThreadForSession = switched.thread;
				const last = switched.thread.items[switched.thread.items.length - 1] as { id?: string } | undefined;
				noticeId = String(last?.id ?? "");
				replaces = switched.replaces;
				await bindSession();
				// The frame below tells the page of this switch.
				movedAtBind = null;
			})();
			workspaceRebindInFlight = rebind;
			rebind.catch((error) => { if (shortened) reportRebindRefusal(error); }).finally(() => {
				if (workspaceRebindInFlight === rebind) workspaceRebindInFlight = null;
			});
			await rebind;
			// A waiting message whose start the old model refused may go now.
			resumeLine(true);
			const switchedFrame = { type: "model_switched", model: modelStatusPayload((session as any)?.model), contextHealth: initialContextHealthForSession(session), effort: roomEffortStatusPayload(persistentAgentIdForSession, persistentConversationId, session), notice: { id: noticeId, text: notice, ...(replaces ? { replaces } : {}) } };
			// Who switched: each page reads the line in its own words ("You switched..." on the switcher's).
			const line = change ? { kind: "system", id: noticeId, text: notice, roomChange: change } : undefined;
			if (line && roomSocket) roomSocket.sendEach((page) => JSON.stringify({ ...switchedFrame, notice: { ...switchedFrame.notice, text: String((itemsShownTo(page.req, persistentAgentIdForSession, [line])[0] as { text?: unknown }).text ?? notice) } }));
			else send(switchedFrame);
			return { noticeId, replaces };
		},
		// Within OVERFLOW_RECOVERY_CEILING_MS, as the runtime's own shortening after an overflow, so one that never ends
		// cannot hold the room's reservation.
		shorten: async () => {
			if (!session || typeof (session as any).compact !== "function") throw new Error("no session to shorten");
			const shortening = { stopped: false };
			shorteningBeforeMessage = shortening;
			let ceiling: NodeJS.Timeout | undefined;
			let failure: unknown;
			try {
				await Promise.race([
					(session as any).compact(),
					new Promise<never>((_, reject) => {
						ceiling = setTimeout(() => {
							try { (session as any)?.abortCompaction?.(); } catch {}
							reject(new Error("the conversation's shortening took too long"));
						}, OVERFLOW_RECOVERY_CEILING_MS);
						ceiling.unref?.();
					}),
				]);
			} catch (error) {
				failure = error ?? new Error("the conversation's shortening failed");
			} finally {
				clearTimeout(ceiling);
				if (shorteningBeforeMessage === shortening) shorteningBeforeMessage = null;
			}
			if (shortening.stopped) throw Object.assign(new Error(LINKED_ROOM_STOPPED.message), { code: LINKED_ROOM_STOPPED.code });
			if (failure) throw failure;
		},
		stillWriting: () => !!closingAtTurnEnd || !!shorteningBeforeMessage,
		measuredContextTokens: () => {
			const usage = typeof (session as any)?.getContextUsage === "function" ? (session as any).getContextUsage() : undefined;
			return typeof usage?.tokens === "number" ? usage.tokens : null;
		},
		toolDefinitionTokens: () => {
			if (!session) return null;
			const tools = typeof (session as any).getAllTools === "function" ? (session as any).getAllTools() : [];
			return estimateTokens(JSON.stringify(tools.map((tool: any) => ({ name: tool.name, description: tool.description, parameters: tool.parameters }))));
		},
		roomChangeLines: (lines, after) => {
			try { socket.send(JSON.stringify({ type: "room_change_line", items: itemsShownTo(req, persistentAgentIdForSession, lines), ...(after !== undefined ? { after } : {}) })); } catch {}
		},
	};
	persistentRoomLiveSessions.set(persistentAgentIdForSession, liveSessionHandle);
	const stopHearingMemory = hearMemoryChanges(persistentAgentIdForSession, () => { try { socket.send(JSON.stringify({ type: MEMORY_CHANGED_FRAME, agentId: persistentAgentIdForSession })); } catch {} });
	// A delete from another window reaches this page too, though the room's live session is that window's.
	const stopHearingDeletes = hearConversationDeleted(persistentAgentIdForSession, liveSessionHandle);
	socket.on("close", () => {
		stopHearingMemory();
		stopHearingDeletes();
		// A detached cooking turn keeps its handle registered so Memento can
		// still quiesce it; the prompt handler unregisters after landing.
		if (turnKeepsCookingOnClose()) return;
		if (persistentRoomLiveSessions.get(persistentAgentIdForSession) === liveSessionHandle) persistentRoomLiveSessions.delete(persistentAgentIdForSession);
	});
	const nextPromptDiagnosticsTurnId = (conversationId: string): string => {
		promptDiagnosticsTurnOrdinal += 1;
		return `${safeDiagnosticIdPart(conversationId)}:turn-${promptDiagnosticsTurnOrdinal}`;
	};
	const preparePromptDiagnosticsTurn = (promptSource: string): void => {
		if (!promptDiagnosticsEnabledForConnection || !promptDiagnosticsCurrentModel || !session) return;
		const turnId = nextPromptDiagnosticsTurnId(persistentConversationId);
		promptDiagnosticsPendingTurn = {
			turnId,
			turnOrdinal: promptDiagnosticsTurnOrdinal,
			promptSource,
			activeOwner,
			preStartSystemPrompt: typeof session.systemPrompt === "string" ? session.systemPrompt : "",
			model: promptDiagnosticsCurrentModel,
			components: [],
		};
	};
	const recordPromptDiagnosticsTurn = (turn: PromptDiagnosticsPendingTurn): void => {
		recordPromptAssemblyManifest(createPromptAssemblyManifest({
			surface: "persistent-room",
			agentId: persistentAgentIdForSession,
			conversationId: persistentConversationId,
			turnId: turn.turnId,
			relatedManifestId: turn.relatedManifestId,
			processKey: "persistent-room-turn",
			model: turn.model,
			isolation: {
				rawSystemPrompt: true,
				noTools: (session?.getActiveToolNames().length ?? 0) === 0,
				noContextFiles: true,
				noSkills: true,
				noPromptTemplates: true,
				noThemes: true,
			},
			components: turn.components,
		}));
	};
	const roleOfDiagnosticMessage = (message: unknown): string => String((message as any)?.role ?? "custom");
	const messageStringSize = (value: unknown): { chars: number; bytes: number } => {
		const seen = new Set<object>();
		let chars = 0;
		let bytes = 0;
		const visit = (node: unknown): void => {
			if (typeof node === "string") {
				chars += node.length;
				bytes += Buffer.byteLength(node, "utf-8");
				return;
			}
			if (node == null || typeof node !== "object") return;
			if (seen.has(node)) return;
			seen.add(node);
			if (Array.isArray(node)) {
				for (const item of node) visit(item);
				return;
			}
			for (const child of Object.values(node as Record<string, unknown>)) visit(child);
		};
		visit(value);
		return { chars, bytes };
	};
	const addMessageContextDiagnostics = (turn: PromptDiagnosticsPendingTurn, messages: unknown[]): void => {
		const counts = { user: 0, assistant: 0, toolResult: 0, custom: 0 };
		let aggregateChars = 0;
		let aggregateBytes = 0;
		// Tool results the aging extension replaced with a short note, and how
		// many characters that kept out of this request.
		let agedToolResultCount = 0;
		let agedToolResultCharsSaved = 0;
		for (const message of messages) {
			// The saving is the number the aging step itself computed, not a
			// second guess at it from here: only that one knows the image data it
			// took out as well as the text.
			const agedMarker = readAgedToolResultMarker(message);
			if (agedMarker) {
				agedToolResultCount += 1;
				agedToolResultCharsSaved += agedMarker.charsSaved;
			}
			const role = roleOfDiagnosticMessage(message);
			if (role === "user") counts.user += 1;
			else if (role === "assistant") counts.assistant += 1;
			else if (role === "toolResult") counts.toolResult += 1;
			else counts.custom += 1;
			const size = messageStringSize(message);
			aggregateChars += size.chars;
			aggregateBytes += size.bytes;
		}
		const aggregateEstimatedTokens = estimateTokensFromChars(aggregateChars);
		const safeAggregateText = [
			`messages=${messages.length}`,
			`user=${counts.user}`,
			`assistant=${counts.assistant}`,
			`tool=${counts.toolResult}`,
			`custom=${counts.custom}`,
			`chars=${aggregateChars}`,
			`bytes=${aggregateBytes}`,
			`aged=${agedToolResultCount}`,
			`agedCharsSaved=${agedToolResultCharsSaved}`,
		].join("\n");
		turn.components.push(componentFromText({
			id: `persistent-room:${safeDiagnosticIdPart(turn.turnId)}:message-context`,
			type: "message-context",
			text: safeAggregateText,
			source: { "function": "persistentRoomPromptDiagnosticsExt.context" },
			metadata: {
				phase: "context",
				providerCallIndex: 1,
				messageCount: messages.length,
				userMessageCount: counts.user,
				assistantMessageCount: counts.assistant,
				toolResultMessageCount: counts.toolResult,
				customMessageCount: counts.custom,
				aggregateChars,
				aggregateBytes,
				aggregateEstimatedTokens,
				agedToolResultCount,
				agedToolResultCharsSaved,
			},
		}));
	};
	const persistentRoomPromptDiagnosticsExt = (model: PromptDiagnosticsModel) => (pi: any) => {
		pi.on("before_agent_start", async (event: any, ctx: any) => {
			let pending = promptDiagnosticsPendingTurn;
			try {
				const systemPromptValue = typeof ctx?.getSystemPrompt === "function" ? ctx.getSystemPrompt() : event?.systemPrompt;
				const finalSystemPrompt = typeof systemPromptValue === "string" ? systemPromptValue : "";
				if (!pending) {
					const turnId = nextPromptDiagnosticsTurnId(persistentConversationId);
					pending = {
						turnId,
						turnOrdinal: promptDiagnosticsTurnOrdinal,
						promptSource: "unknown",
						activeOwner,
						preStartSystemPrompt: finalSystemPrompt,
						model,
						components: [],
					};
					promptDiagnosticsPendingTurn = pending;
				}
				const preStartSystemPrompt = pending.preStartSystemPrompt;
				const finalBytes = Buffer.byteLength(finalSystemPrompt, "utf-8");
				const preStartBytes = Buffer.byteLength(preStartSystemPrompt, "utf-8");
				const finalEstimatedTokens = estimateTextTokens(finalSystemPrompt);
				const preStartEstimatedTokens = estimateTextTokens(preStartSystemPrompt);
				pending.components.push(componentFromText({
					id: `persistent-room:${safeDiagnosticIdPart(pending.turnId)}:final-system-prompt`,
					type: "final-system-prompt",
					text: finalSystemPrompt,
					source: { "function": "persistentRoomPromptDiagnosticsExt.before_agent_start" },
					metadata: {
						phase: "before_agent_start_final",
						promptSource: pending.promptSource,
						activeOwner: pending.activeOwner,
						turnOrdinal: pending.turnOrdinal,
						deltaFromPreStartChars: finalSystemPrompt.length - preStartSystemPrompt.length,
						deltaFromPreStartBytes: finalBytes - preStartBytes,
						deltaFromPreStartEstimatedTokens: finalEstimatedTokens - preStartEstimatedTokens,
					},
				}));
			} catch (error) {
				app.log.warn({ err: error }, "failed to record persistent-room final prompt diagnostics");
			}
		});
		pi.on("context", async (event: any) => {
			const pending = promptDiagnosticsPendingTurn;
			if (!pending) return;
			try {
				const messages = Array.isArray(event?.messages) ? event.messages : [];
				addMessageContextDiagnostics(pending, messages);
				recordPromptDiagnosticsTurn(pending);
			} catch (error) {
				app.log.warn({ err: error }, "failed to record persistent-room message context diagnostics");
			} finally {
				if (promptDiagnosticsPendingTurn === pending) promptDiagnosticsPendingTurn = undefined;
			}
		});
	};

	// Every frame that is not a turn frame sends the turn's pending text first,
	// so it never overtakes words written before it.
	const send = (msg: unknown) => {
		turnFrameCoalescer.flush();
		streamTrace.frameOut(msg);
		try { socket.send(JSON.stringify(msg)); } catch {}
	};
	// Every socket traces what it writes, as `send` does; a frame is parsed back only while tracing is on.
	const tracesFrames = isStreamTraceEnabled();
	// `perPage`: a frame each page of a room's one session is shown its own way.
	const sendSerialised = (text: string, perPage?: PageFrame) => {
		if (tracesFrames) { try { streamTrace.frameOut(JSON.parse(text)); } catch {} }
		if (perPage && roomSocket) roomSocket.sendEach(perPage);
		else try { socket.send(text); } catch {}
	};
	// Delivery-honest variant for frames whose "was the user told?" answer is
	// persisted (away-notice stamping):
	// a closed/closing socket reports false instead of silently swallowing.
	const sendChecked = (msg: unknown): boolean => {
		if (socket.readyState !== socket.OPEN) return false;
		turnFrameCoalescer.flush();
		streamTrace.frameOut(msg);
		try { socket.send(JSON.stringify(msg)); } catch { return false; }
		return true;
	};
	// Whoever watches this connection's turn: the adopter while one is inside, else this socket.
	const sendToWatcher = (msg: unknown, perPage?: PageFrame) => {
		turnFrameCoalescer.flush();
		let text: string;
		try { text = JSON.stringify(msg); } catch { return; }
		const sink = cookingTurnSink;
		if (sink) {
			try { sink(text, perPage); } catch {}
			return;
		}
		sendSerialised(text, perPage);
	};
	// Turn-scoped frames (the event family, usage, the turn's error
	// frame) go through sendTurnFrame, which merges small ones, and then here
	// so they are recorded for a reattach replay and, while an adopter is
	// inside, forwarded to its socket instead of this one. Each is serialised
	// once: the same string is counted, kept for a replay and written out.
	const deliverTurnFrame = (msg: unknown) => {
		// A turn a server stop ended says so on its end events.
		const turnEvent = (msg as { type?: unknown; event?: { type?: unknown; message?: { role?: unknown } } } | null)?.event;
		// On a shared server a page is sent only the runtime events it reads.
		if (isSharedServer() && (msg as { type?: unknown }).type === "event" && !PAGE_EVENT_TYPES.has(String(turnEvent?.type))) return;
		if (activePersistentWebTurn?.stoppedByServer && (msg as { type?: unknown }).type === "event" && (turnEvent?.type === "message_end" || turnEvent?.type === "agent_end")) msg = { ...(msg as object), event: { ...turnEvent, stoppedByServer: true } };
		if (activePersistentWebTurn) msg = { ...(msg as object), seq: ++turnFrameSeq };
		// On a shared server the provider's own words reach only the asker's pages: every other page, and the record a page
		// that joins later is replayed, gets the frame without them.
		// A failure is told whole only to the person it concerns: every other page is sent the end of the answer marked as not theirs.
		const asker = activePersistentWebTurn?.asker;
		const withoutWords = isSharedServer() ? withoutProviderWords(msg, () => turnFailureLine((session as any)?.model ? webChatModelLabel((session as any).model.provider, (session as any).model) : "This model", undefined).cause) : null;
		const plain = (isSharedServer() && asker ? failureForOthers(withoutWords ?? msg) : null) ?? withoutWords;
		let text: string;
		let whole: string | undefined;
		try {
			whole = plain ? JSON.stringify(msg) : undefined;
			text = JSON.stringify(plain ?? msg);
		} catch { return; }
		if (activePersistentWebTurn) recordTurnFrame(text, (msg as { type?: unknown }).type === "event" && turnEvent?.type === "message_start" && turnEvent.message?.role === "assistant");
		const perPage: PageFrame | undefined = whole !== undefined ? (page) => (asker && answersFor(page, asker) ? whole : text) : undefined;
		const sink = cookingTurnSink;
		if (sink) {
			try { sink(text, perPage); } catch {}
			return;
		}
		sendSerialised(text, perPage);
	};
	const turnFrameCoalescer = createTurnFrameCoalescer(deliverTurnFrame);
	const sendTurnFrame = (msg: unknown) => turnFrameCoalescer.push(msg);
	// What the conversation holds now, for the page's context meter. The usage frame without usage numbers: it counts no turn and no cost.
	const sendContextReading = () => {
		if (session) sendTurnFrame({ type: "usage_turn", agent: activeOwner, contextHealth: contextHealthForSession(session) });
	};
	// Who sent these messages, by id, to every page each its own way, after the frames before it; nothing where no message has an author.
	const sendSenders = (authors: ReadonlyArray<readonly [string, MessageAuthor | undefined]>): void => {
		const frame = sendersFrame(persistentAgentIdForSession, authors);
		if (frame) sendToWatcher(frame(req), (page) => JSON.stringify(frame(page.req)));
	};
	// Questions the detached bridge answered for the user. The landing writes
	// them into the transcript: a decline the user never saw must not depend on
	// the answer mentioning it.
	const autoDeclinedQuestions = createPersistentRoomAutoDeclinedQuestionLog();
	// The stop tells the model its own sentence; the away log is for a person who left, before the stop or during it.
	let declinedByStop = false;
	// Questions follow the turn to whoever watches it, so a person who came back answers them.
	// A question in a person's answer reaches every page, and on anyone else's it waits for that person.
	const sendQuestionFrame = (msg: unknown) => {
		const asker = activePersistentWebTurn?.asker;
		const account = activePersistentWebTurn?.account;
		sendToWatcher(msg, asker || isSharedServer() ? (page) => questionFor(page, msg, asker, persistentAgentIdForSession, account) : undefined);
		// A card asked once its account's person may no longer use the room closes as soon as it is open.
		if (account !== undefined) queueMicrotask(declineGoneAccountCards);
	};
	// Declines a scheduled run's account cards once the account's person may no longer use the room: nobody says yes for that account.
	const declineGoneAccountCards = () => {
		const account = activePersistentWebTurn?.account;
		if (account === undefined) return;
		for (const card of uiContext.openCards()) if (scheduledCardStand(persistentAgentIdForSession, account, card.payload) === "declined") uiContext.resolveResponse(card.id, "decline", "computer", false);
	};
	// How a scheduled run's open card stands for this page (scheduledCardStand), its account cards declined first once that
	// person may no longer use the room; undefined for no such card, or an answer no schedule started.
	const scheduledCardStandOf = (page: RoomPage, id: string): ScheduledCardStand | undefined => {
		const account = activePersistentWebTurn?.account;
		if (account === undefined) return undefined;
		declineGoneAccountCards();
		const card = uiContext.openCards().find((open) => open.id === id);
		return card && cardStandFor(page, persistentAgentIdForSession, account, card.payload);
	};
	// On a shared server a member's save keeps a stored card as stored, so the server writes a card's answer itself.
	const cardAnswered = (id: string, closing: CardClosing) => {
		try { keepAnsweredCard(persistentAgentIdForSession, persistentConversationId, id, closing); } catch {}
	};
	// What a question left open when exxperts closes says at the next start (stopped-question.ts).
	const openQuestions = new OpenQuestionKeeper(() => ({ roomId: persistentAgentIdForSession, conversationId: persistentConversationId }));
	const uiContext = createWebUiContext(sendQuestionFrame, (question) => { if (!declinedByStop) autoDeclinedQuestions.note(question); }, remoteDeviceForSession ? "phone" : "computer", { closesAnsweredCards: isSharedServer(), cardsWaiting: cardsWaitingNow, cardsChanged: () => openQuestions.changed(uiContext.openCards()), ...(isSharedServer() ? { cardAnswered } : {}) });
	// Whether the room's own folder ask is offered here, for the box and the file tools; each also checks that someone is there to answer it.
	const folderAskOffered = () => roomAsks !== null && roomAsksOffered(!remoteDeviceForSession);
	// The folders the running answer was given this time: a new holder as each answer starts, ended with it, Stop included. A message sent mid-answer joins the answer, and so keeps them; a page that leaves and comes back doesn't end the answer.
	let answerFolders = new AnswerFolders(persistentAgentIdForSession);
	answerFolders.end();
	const runningAnswerFolders = () => answerFolders;
	/** Every window of the room reads its folder again, and the one the press was on says where the room works. */
	const sendWorksThere = (now: WorksThere) => {
		if (!remoteDeviceForSession) send({ type: "room_works_there", ...now });
	};
	const sayWorksThere = () => {
		const { next } = roomShown(persistentAgentIdForSession);
		tellRoomRenamed(persistentAgentIdForSession);
		if (next) sendWorksThere(next);
	};
	// The sites the running answer was given, which its commands and its pages share, held and ended the same way.
	let answerSites = new AnswerSites();
	answerSites.end();
	const runningAnswerSites = () => answerSites;
	// Whether the running answer opens public pages without asking (`roomReachesFreely`), read as it starts: its pages and its lines hold it to the end.
	let answerFree = false;
	const runningAnswerFree = () => answerFree;
	// The turn's box lives with the connection, not the session: a rebind inside a turn keeps it. Never built where commands don't run in a box.
	// The Mac's serves the file tools too; Windows' is built at the first bind that finds it (`commandBoxForBind`), for commands alone.
	/** What the room allows its boxed commands right now, read at each command: changing files, and its skills' folders (`roomSkillFolders`). */
	const boxRights = () => {
		const names = resolvePersistentRoomEffectiveWorkspacePolicy(persistentAgentIdForSession, persistentConversationId)?.allowedToolNames ?? [];
		return { canChangeFiles: names.includes("write") || names.includes("edit"), skillFolders: [...roomSkillFolders(persistentAgentIdForSession).map((skill) => skill.skillDir), ...chatFilesForCommands(persistentAgentIdForSession)] };
	};
	// The app's own Python for the room's commands, boxed or not: its wait and its step per answer, on computers that get it.
	const roomPython = new RoomPython((detail, message) => app.log.warn({ ...detail, roomId: persistentAgentIdForSession }, message));
	const roomBox = roomBoxHoldsFiles() ? new RoomBox({
		roomId: persistentAgentIdForSession,
		conversationId: () => persistentConversationId,
		questions: uiContext,
		rights: boxRights,
		warn: (detail, message) => app.log.warn(detail, message),
		folderAsk: { offered: folderAskOffered },
		computerWay: () => roomAsks?.computerWay() ?? null,
		answer: runningAnswerFolders,
		sites: runningAnswerSites,
		python: () => roomPython.forCommand(),
	}) : null;
	let windowsBox: WindowsRoomBox | null = null;
	/** The box a bind gives the room's commands where protection is on: the Mac's, or Windows' where its check didn't say off (broken runs nothing). */
	const commandBoxForBind = (): RoomBox | WindowsRoomBox | null => {
		if (roomBox) return roomBox;
		if (roomBoxComputer() !== "windows") return null;
		windowsBox ??= new WindowsRoomBox({
			roomId: persistentAgentIdForSession,
			conversationId: () => persistentConversationId,
			rights: boxRights,
			answer: runningAnswerFolders,
			warn: (detail, message) => app.log.warn(detail, message),
			sites: windowsSiteDecision({ roomId: persistentAgentIdForSession, questions: uiContext, sites: runningAnswerSites }),
			asks: () => folderAskOffered() && uiContext.canAsk(),
			python: () => roomPython.forCommand(),
		});
		return windowsBox;
	};
	/** This conversation's folder as Windows' box gets it, which its protection judges there, and nowhere else. */
	const conversationFolderNow = () => (protectionJudgesFolder() ? conversationFolder(persistentAgentIdForSession, persistentConversationId) : undefined);
	let roomCommandTools: RoomCommandTools | null = null;
	// The room's protection as the last bind found it: the box goes to its command tools only where it was on, and the asks read it, never whether the box exists. The Mac's file tools keep its box either way.
	let boundProtection = persistentRoomProtection(persistentAgentIdForSession);
	let boundCommandBox: RoomBox | WindowsRoomBox | null = null;
	const boundBoxed = () => boundCommandBox !== null && boundProtection.state === "on";
	/** Whether the room is on Auto without protection in the state the last bind found (`unprotectedRoomOnAuto`), read at each command and each page; an unreadable setting reads as no. */
	const unprotectedOnAutoNow = (): boolean => {
		try {
			return unprotectedRoomOnAuto(persistentAgentIdForSession, persistentConversationId, boundProtection, conversationFolderNow());
		} catch {
			return false;
		}
	};
	/** The room was let open public websites while it answers, as from the question that is open: its next page doesn't ask again. The answer's box stays as it started. */
	const autoSinceItStarted = (): boolean => {
		try {
			return roomReachesFreely(persistentAgentIdForSession, boundProtection, conversationFolderNow());
		} catch {
			return false;
		}
	};
	/** Whether the running answer's pages open without asking: the answer's own yes, or the room's now. */
	const pagesOpenFreely = () => runningAnswerFree() || autoSinceItStarted() || unprotectedOnAutoNow();
	const whatPagesAreTold = roomCarries(persistentAgentIdForSession, unprotectedOnAutoNow, undefined, persistentConversationId);
	/** Whether the AI's company may not search by itself in this chat: its search could take private words along, and nothing could ask before it. */
	const closesCompanySearch = (branch: Parameters<typeof whatPagesAreTold.closesCompanySearch>[0]): boolean => searchAsksIn(persistentAgentIdForSession) && whatPagesAreTold.closesCompanySearch(branch);
	/**
	 * The Auto without protection, read where it lets a command run or a page open: with nobody attached who can stop
	 * the answer and no limit counting, as after the room went on Auto under a viewing-only phone, the away limits start.
	 * Detached questions say nobody can stop it: the person left, or only a viewing-only device watches. Not
	 * `detachedFromClient`, which stays set after the computer's window steps back in, so the reading holds whatever
	 * its caller asked first. A server stop detaches them too, and ends the answer itself.
	 */
	const unprotectedAutoLetsThrough = (): boolean => {
		const lets = unprotectedOnAutoNow();
		if (lets && uiContext.watcher() === "none" && !serverStopping() && !awayLimits?.everyone) armAwayLimits();
		return lets;
	};
	// The Not nows the room's cards share, and the reasons only a card may see: both belong to the running answer.
	const roomNotNow = new NotNowCount();
	const reasonKeeper = createReasonKeeper();
	let roomAsks: ReturnType<typeof createRoomAsks> | null = null;
	/** The room as its asks see it now, read from its settings at each ask. */
	const roomAskView = (): RoomAskView => {
		const live = resolvePersistentRoomEffectiveWorkspacePolicy(persistentAgentIdForSession, persistentConversationId);
		// A shared server offers no ask (roomAsksOffered), so it never judges the folder: the desktop's rule asks the system for its own folders.
		const folder = live.policy && live.workspaceToolsEnabled && !isSharedServer() ? roomFence(live.policy, () => []).room?.path ?? null : null;
		const commands = commandsAskState({ on: live.bashEnabled, atComputer: !remoteDeviceForSession, folder, fullAccess: live.workspaceAccessMode === "localFiles" && live.policy !== null && persistentRoomCommandsCanRun(live.policy), switchedOff: () => persistentRoomCommandsSwitchedOff(persistentAgentIdForSession, persistentConversationId) });
		return { folder, canChangeFiles: live.allowedToolNames.includes("write") || live.allowedToolNames.includes("edit"), commands, boxed: boundBoxed(), unprotected: unprotectedByRoom(boundProtection), commandsFree: runsWithoutAsking() };
	};
	const runsWithoutAsking = (): boolean => { try { return commandRunsWithoutAsking(persistentAgentIdForSession, boundProtection, {}, conversationFolderNow()); } catch { return false; } };
	/** What the bash tool answers while the room's commands are off, or null while they're on. */
	const commandsOffLine = (): string | null => commandOffLine(roomAskView().commands);
	const pickRoomFolder = (signal: AbortSignal, startAt?: string) => chooseLocalFolder({ prompt: folderPickerPrompt("room-asks"), timeoutMs: null, signal, startAt });
	/** The folders Remove took off the room's list on this connection, with their access: what Undo may put back. */
	const removedHere = new Map<string, FolderAskAccess>();
	const LEFT_ROOM_QUESTIONS_SENTENCE = "The user left the room while this response was being written, so interactive questions cannot be answered right now. Proceed with your best judgment and finish the task; anything that strictly needs the user's approval must be left undone and mentioned in your answer.";
	// A server stop (server-stop.ts) tells this connection once, ends its running turn
	// marked as the stop's, and closes it with 1001. Released at the close, or, for a
	// turn that goes on after the close, once that turn has landed.
	const turnRunsForStop = (): boolean => !!(activePersistentWebTurn && !activePersistentWebTurn.promptSettled);
	const releaseLiveConnectionForStop = trackLiveConnection({
		notify: () => {
			send({ type: "server_stopping" });
			openQuestions.serverStops();
			if (turnRunsForStop()) {
				// A person who came back is in the room: the stop declines their questions, not their absence.
				if (!detachedFromClient || detachedCookingHandle?.adopterConnectionId) declinedByStop = true;
				// Its answer may still end by itself, without what it asked: the person is told as of one that was cut.
				if (activePersistentWebTurn && uiContext.hasOpenQuestions()) activePersistentWebTurn.askedAtStop = true;
				uiContext.detach(STOP_QUESTIONS_SENTENCE);
			}
		},
		endTurn: () => {
			if (!turnRunsForStop() || !activePersistentWebTurn) return;
			// An answer that already ended is left to finish while the runtime's post-turn work runs: it is not cut.
			if (answerAlreadyEnded((session as any)?.agent?.state?.messages)) return;
			activePersistentWebTurn.stoppedByServer = true;
			void abortActivePersistentWebTurn("failed");
		},
		close: () => {
			try { socket.close(1001); } catch {}
		},
	});
	// Attached before the first await, so a connection that closes during its bind, or whose bind fails, is released too.
	socket.on("close", () => { if (!turnKeepsCookingOnClose()) releaseLiveConnectionForStop(); });

	// A private conversation moved to its room's model by a bind after the first, whose page has not been told yet.
	let movedAtBind: { id: string; text: string } | null = null;
	const sendMovedAtBind = (): void => {
		const moved = movedAtBind;
		movedAtBind = null;
		if (!moved || !session) return;
		send({ type: "model_switched", model: modelStatusPayload((session as any)?.model), contextHealth: initialContextHealthForSession(session), effort: roomEffortStatusPayload(persistentAgentIdForSession, persistentConversationId, session), notice: { id: moved.id, text: moved.text } });
	};
	// Whether the bound session is on a file the conversation's record no longer names: a one-chat room's segment close
	// (room-segment-close.ts) moved the conversation on, and the session binds on the new file before the next message.
	const boundOnClosedFile = (): boolean => {
		const bound = (session as any)?.sessionManager?.getSessionFile?.() as string | undefined;
		if (!bound || !oneChatOn(persistentAgentIdForSession)) return false;
		try {
			const runtime = getPersistentAgentThread(persistentAgentIdForSession, persistentConversationId)?.runtime;
			return runtime?.kind === "pi-session-jsonl" && createPersistentAgentInstance(persistentAgentIdForSession).resolveRootRelativePath(runtime.sessionFileRelPath) !== bound;
		} catch {
			return false;
		}
	};
	// Another window's answer moved the chat on past this session: it reads the chat again before it writes to it. Not while
	// an answer runs there, which refuses the message anyway.
	const chatWentOn = (): boolean => getPersistentAgentActiveTurnState(persistentAgentIdForSession, persistentConversationId).state === "idle" && chatWentOnWithout((session as any)?.sessionManager);
	// The pause clock (memory-pause.ts): set as each chat call of her turn ends. Its learn comes after the last answer,
	// whether a page has the room open by then or not.
	const noteChatCall = (began: number): void => {
		if (isSharedServer()) return;
		const model = (session as any)?.model;
		if (!model?.provider) return;
		try {
			recordChatCall(persistentAgentIdForSession, persistentConversationId, { provider: model.provider, cost: { cacheWrite: Number(model.cost?.cacheWrite) || 0 }, ...(typeof model.baseUrl === "string" ? { baseUrl: model.baseUrl } : {}) }, new Date(), new Date(began));
		} catch (error) {
			app.log.warn({ err: error, agentId: persistentAgentIdForSession }, "the pause clock could not be set");
		}
	};
	// Before her message: the close a cut left half done, then the shortening at the net and the segment's close.
	const shortenOneChatBeforeMessage = async (): Promise<void> => {
		// While Remember reads the conversation the message is refused below, and nothing here may change what it read.
		try {
			assertNoRememberGeneration(persistentAgentIdForSession, persistentConversationId);
		} catch {
			return;
		}
		// A half-done close is finished first, on the file it set aside, and the session moves to the new file: a shortening
		// of the old file would cut past where the finished part's stretch ends, and recall would read the cut stretch nowhere.
		try {
			const finished = await withRoomSaveLock(persistentAgentIdForSession, () => finishCutCloseLocked(persistentAgentIdForSession, persistentConversationId));
			if (finished) {
				ownCloses.add(finished.seq);
				await startSessionRebind();
			}
		} catch (error) {
			app.log.warn({ err: error, agentId: persistentAgentIdForSession }, "a one-chat room's half-done close could not be finished before a message");
			return;
		}
		if (!session) return;
		const file = (session as any)?.sessionManager?.getSessionFile?.() as string | undefined;
		let due = false;
		let summary = false;
		let keepRecentTokens: number | undefined;
		try {
			// At the net, or after a pause once the cut is learned (memory-pause.ts). A summary at the net that failed since the
			// last pause is not paid for again before the next one: the message goes as the runtime's own check sends it.
			const check = file ? shorteningDueForSession(session as any, file, { atPause: chatAtPause(persistentAgentIdForSession, persistentConversationId), memory: memoryLearns(persistentAgentIdForSession) }) : { due: false as const };
			summary = check.due && !check.cutLearned;
			keepRecentTokens = check.due ? check.keepRecentTokens : undefined;
			due = check.due && !(summary && netSummaryHeld(persistentAgentIdForSession, persistentConversationId));
		} catch (error) {
			app.log.warn({ err: error, agentId: persistentAgentIdForSession }, "a one-chat room could not tell whether to shorten");
		}
		if (due) {
			shorteningAtNet = true;
			try {
				await withKeptTail(session as any, keepRecentTokens, () => liveSessionHandle.shorten());
				if (summary && !memoryOn(persistentAgentIdForSession)) {
					try { appendOlderPartLine(persistentAgentIdForSession, persistentConversationId); } catch (error) { app.log.warn({ err: error }, "failed to write that the chat's older part is summed up"); }
				}
			} catch (error) {
				// A Stop is no failure: the next message may try again.
				if (summary && (error as { code?: unknown } | null)?.code !== LINKED_ROOM_STOPPED.code) {
					try { noteNetSummaryFailed(persistentAgentIdForSession, persistentConversationId); } catch {}
				}
				app.log.warn({ err: error, agentId: persistentAgentIdForSession }, "a one-chat room's shortening before a message failed; the message goes unshortened");
				return;
			} finally {
				shorteningAtNet = false;
			}
		}
		// This shortening, or one the runtime wrote after an earlier turn's end, owes its close: the file says which.
		try {
			const closed = await withRoomSaveLock(persistentAgentIdForSession, () => closeOwedLocked(persistentAgentIdForSession, persistentConversationId, { storage: false }));
			// The message's own rebind, below the check, moves the session to the new file.
			if (closed) ownCloses.add(closed.seq);
		} catch (error) {
			app.log.warn({ err: error, agentId: persistentAgentIdForSession }, "a one-chat room's segment could not close before a message");
		}
	};
	// Before a pick's switch, inside its rebind (a message waits for it): a chat the pick doesn't fit is cut to the
	// picked model's tail, then its part closes. A close left half done is finished first and the session bound on the
	// new file, as before a message. A cut not yet learned is learned first, by the learn an answer would ask for now;
	// one still not learned (Memory off, the learn refused or failed) is summarised in one call on the model being left,
	// keeping a turn whole rather than paying a second call for its start. A Stop ends it at the next step; a chat still
	// too long after its cut stays shortened on the model it was on.
	const shortenForPick = async (pick: PickShortening): Promise<void> => {
		let stop = (): void => {};
		const stopped = new Promise<void>((resolve) => { stop = resolve; });
		const underWay: PickUnderWay = { stopped: null, whenStopped: stopped, stop: (why) => { underWay.stopped ??= why; stop(); } };
		pickUnderWay = underWay;
		try {
			await shortenForPickUnderWay(pick, underWay);
		} finally {
			if (pickUnderWay === underWay) pickUnderWay = null;
		}
	};
	const shortenForPickUnderWay = async (pick: PickShortening, underWay: PickUnderWay): Promise<void> => {
		const ended = () => (underWay.stopped === "stop" ? pick.stopped() : pick.gone());
		if (pick.fits()) return;
		const finished = await withRoomSaveLock(persistentAgentIdForSession, () => finishCutCloseLocked(persistentAgentIdForSession, persistentConversationId));
		if (finished) ownCloses.add(finished.seq);
		if (finished || boundOnClosedFile()) {
			const ending = session;
			session = null;
			if (!sessionDisposed) {
				sessionDisposed = true;
				await endRoomSession(ending as any);
			}
			await bindSession();
			if (pick.fits()) return;
		}
		const file = (session as any)?.sessionManager?.getSessionFile?.() as string | undefined;
		if (!session || !file || !boundRoomSettings) throw pick.stillTooLong();
		const settings = boundRoomSettings;
		// The picked model's numbers read the start text it would start with, its notes cut to its window; the close below writes it.
		const pickLock = { provider: pick.target.provider, model: pick.target.id };
		const aim = { model: pick.target, systemPrompt: startTextNow(persistentAgentIdForSession, persistentConversationId, pickLock).systemPrompt };
		settings.aimAt(aim);
		// Nothing left to cut: the chat goes over whole, on the start text the pick starts with, where the two fit together;
		// no model call, and nothing on the page says it was shortened.
		let whole = false;
		try {
			const tail = (session as any).settingsManager.getCompactionSettings().keepRecentTokens as number;
			whole = !nextCut((session as any).sessionManager.getBranch(), tail);
			if (whole && !pick.fitsCut(aim.systemPrompt)) throw pick.stillTooLong();
			const learned = () => {
				const branch = (session as any)?.sessionManager?.getBranch?.() ?? [];
				const cut = nextCut(branch, tail);
				if (!cut) throw pick.stillTooLong();
				return cutIsLearned(file, cut.entries, branch);
			};
			if (!whole && !learned() && learnNowState(persistentAgentIdForSession, persistentConversationId) === "ready") {
				const stillDue = () => underWay.stopped === null && !sessionDisposed;
				await Promise.race([learnBeforePick(persistentAgentIdForSession, persistentConversationId, stillDue), underWay.whenStopped]);
				// A Stop starts no learn call: the learn under way stops, the parts it answered kept for the room's next learn.
				if (!stillDue()) stopLearn(persistentAgentIdForSession, persistentConversationId);
			}
			if (underWay.stopped || sessionDisposed) throw ended();
			if (!whole) {
				if (!learned()) {
					// One summary call where the newest turn kept whole leaves the pick room; else the runtime splits that turn and
					// summarises its start in a second call, as the room's own shortening does.
					const oneCall = oneCallTail((session as any).sessionManager.getBranch(), tail);
					if (oneCall !== null && oneCall < pick.chatRoom(aim.systemPrompt)) settings.aimAt({ ...aim, keepRecentTokens: oneCall });
				}
				try {
					await liveSessionHandle.shorten();
				} catch (error) {
					throw (error as { code?: unknown } | null)?.code === LINKED_ROOM_STOPPED.code ? ended() : pick.notShortened();
				}
			}
		} finally {
			settings.aimAt(null);
		}
		// A Stop or a session that ended meanwhile, before the save lock or while it waited for it, leaves the close its
		// shortening owes to the next one (finishCutCloseLocked), on the start text of the model it stays on, and switches nothing.
		const endedNow = () => underWay.stopped !== null || sessionDisposed;
		if (endedNow()) throw ended();
		// A cut that still leaves the pick too little room closes on the start text of the model it stays on.
		const fits = whole || pick.fitsCut(startTextNow(persistentAgentIdForSession, persistentConversationId, pickLock).systemPrompt);
		const startTextFor = fits ? { startTextFor: pickLock } : {};
		const closed = await withRoomSaveLock(persistentAgentIdForSession, () => (endedNow() ? null : whole ? closeLiveSegmentLocked(persistentAgentIdForSession, persistentConversationId, { reason: "model", startTextFor: pickLock }) : closeOwedLocked(persistentAgentIdForSession, persistentConversationId, { storage: false, ...startTextFor })));
		if (closed) ownCloses.add(closed.seq);
		if (endedNow()) throw ended();
		if (!fits || !pick.fitsCut()) throw pick.stillTooLong();
	};
	// When a turn ends: the close a shortening inside it owes, or one for storage at 1,500 items or 30 MiB.
	const closeOneChatSegmentAtTurnEnd = async (): Promise<void> => {
		if (!oneChatOn(persistentAgentIdForSession)) return;
		// A summary the runtime began as the turn ended writes into the file it read: the close waits for it, or stops it
		// at the ceiling, then reads from the file what it owes.
		if (session) await settleSummary(session as any);
		let closed: SegmentClosed | null = null;
		try {
			closed = await withRoomSaveLock(persistentAgentIdForSession, () => closeOwedLocked(persistentAgentIdForSession, persistentConversationId, { storage: true }));
		} catch (error) {
			// A turn begun meanwhile holds the conversation: what is owed stays in the file, for the next message or turn's end.
			app.log.warn({ err: error, agentId: persistentAgentIdForSession }, "a one-chat room's segment could not close at a turn's end");
		}
		if (!closed) return;
		ownCloses.add(closed.seq);
		// The session moves to the new file now, so nothing after the close writes into the part it set aside.
		if (session && boundOnClosedFile() && socket.readyState === socket.OPEN) {
			try { await startSessionRebind(); } catch {}
		}
	};
	/** The close at a turn's end, with its rebind; a message arriving meanwhile waits for it (closingAtTurnEnd). */
	const startCloseAtTurnEnd = (): Promise<void> => {
		const closing = closeOneChatSegmentAtTurnEnd().catch(() => {});
		closingAtTurnEnd = closing;
		void closing.finally(() => { if (closingAtTurnEnd === closing) closingAtTurnEnd = null; });
		return closing;
	};
	/** The conversation as it is now, for a window that is behind; `before`: the message it just sent, which what it missed goes above. */
	const chatWentOnFrame = (reader: typeof req, before?: string) => {
		const thread = getPersistentAgentThread(persistentAgentIdForSession, persistentConversationId);
		return { type: "chat_went_on", conversationId: persistentConversationId, items: itemsShownTo(reader, persistentAgentIdForSession, thread?.items ?? []), editedAway: thread?.editedAway ?? [], deleted: deletedItemsOf(persistentAgentIdForSession, persistentConversationId), ...(before ? { before } : {}) };
	};
	// A shared server's room has one such window, its host, for all its pages; they see its answers as they run (tellLanded is the desktop's).
	// Stop pressed on another of the person's windows. The page that shows this answer stops it as its own press does, at the
	// words it shows; one that is gone or does not answer leaves it to be stopped here.
	const stopAskedBeside = (): void => {
		const turn = activePersistentWebTurn;
		if (!turn || turn.terminalReason) return;
		const stopHere = () => {
			if (activePersistentWebTurn !== turn || turn.terminalReason) return;
			returnUntakenSteers(true);
			markStop(false, undefined);
			void abortActivePersistentWebTurn("cancelled");
		};
		if (detachedFromClient || socket.readyState !== socket.OPEN) return stopHere();
		send({ type: "stop_asked" });
		setTimeout(stopHere, 1_500);
	};
	const stopWatchingLandings = watchLandings({ roomId: persistentAgentIdForSession, conversationId: persistentConversationId, connectionId, landed: () => { if (!activePersistentWebTurn) try { send(chatWentOnFrame(req)); } catch (error) { app.log.warn({ err: error }, "a window was not shown an answer that landed in another"); } }, takesMessages: (now) => send({ type: "room_takes_messages", now }), answeringBeside: (answer) => { if (!activePersistentWebTurn && !claimedCookingTurn) send({ type: "answering_beside", beside: besideShown(answer, !!remoteDeviceForSession) }); }, deleted: (removedFrom) => send({ type: "messages_deleted", conversationId: persistentConversationId, removedFrom }), filesChanged: () => send({ type: "files_changed" }), renamed: () => send({ type: "room_renamed" }), heldChanged: () => { try { send({ type: "held_changed", held: heldShownTo(req, persistentAgentIdForSession, readHeldMessages(persistentAgentIdForSession, persistentConversationId)) }); } catch {} } });
	socket.on("close", stopWatchingLandings);
	// The page moves a closed segment's items to the chat's earlier parts, which no save carries.
	// A close made elsewhere (another host of the conversation) moves this session to the new file too, when no turn runs.
	const stopFollowingSegments = onSegmentClosed(persistentAgentIdForSession, persistentConversationId, (closed: SegmentClosed) => {
		// `segment`, not `seq`: the page reads a frame's `seq` as the turn's frame order and drops one it has passed.
		send({ type: "segment_closed", segment: closed.seq });
		if (ownCloses.delete(closed.seq)) return;
		if (!activePersistentWebTurn && !closingAtTurnEnd && session && boundOnClosedFile() && socket.readyState === socket.OPEN) void startSessionRebind().catch(() => {});
	});
	socket.on("close", stopFollowingSegments);
	const dropPastCredentialCauses = (past: (cause: HeldCause) => boolean): void => {
		try { dropCredentialCauses(persistentAgentIdForSession, persistentConversationId, past); } catch (error) { app.log.warn({ err: error }, "a held message's key notice could not be dropped"); }
	};
	// `opening`: the connection's first bind, whose ready frame tells the page the conversation's model.
	const bindSession = async (opening = false) => {
		const persistentAgentId = persistentAgentIdForSession;
		// A room the start's pass left waiting, or one opened before the pass reached it, finishes its update first (desktop only).
		try { await runMemoryUpdate(persistentAgentId); } catch (error) { app.log.warn({ err: error, agentId: persistentAgentId }, "a room's update did not finish before its bind"); }
		// The record as it is now: a page saves its conversation after the room's connection opened.
		try { persistentAgentThreadForSession = getPersistentAgentThread(persistentAgentId, persistentConversationId) ?? persistentAgentThreadForSession; } catch {}
		// An empty conversation (the one Remember or Forget prepared) boots on
		// the room's conversation model as it is now, and while that cannot run
		// it waits with the room's refusal instead of booting on the lock it was
		// prepared with. Best effort: on a failure to read the pick it boots on
		// its stored lock exactly as before.
		if (persistentAgentThreadForSession?.runtime.kind === "pi-session-jsonl") {
			let waits: RoomModelUnavailableError | null = null;
			try {
				const catalog = createRoomModelCatalog();
				const resolved = resolveRoomModel(persistentAgentId, "conversation", catalog);
				const pick = resolved.effective;
				const refreshed = pick ? refreshEmptyPersistentAgentThreadModel(persistentAgentId, persistentConversationId, pick) : null;
				if (refreshed?.moved) {
					persistentAgentThreadForSession = refreshed.thread;
					app.log.info({ roomId: persistentAgentId, threadId: persistentConversationId, before: `${refreshed.moved.before.provider}/${refreshed.moved.before.model}`, after: `${refreshed.moved.after.provider}/${refreshed.moved.after.model}` }, "an empty conversation boots on the room's current conversation model");
				}
				if (!pick && persistentAgentThreadFollowsConversationPick(persistentAgentId, persistentConversationId)) waits = roomModelRefusal(resolved, "conversation", catalog) ?? noAiConnected();
			} catch (error) {
				app.log.warn({ err: (error as Error).message, roomId: persistentAgentId, threadId: persistentConversationId }, "empty conversation model refresh failed");
			}
			if (waits) throw waits;
		}
		// A private conversation follows the room it reads at each bind: moved to that room's pick before the check below,
		// so a model taken off the server never keeps it shut. At open the ready frame names the model; a later bind's
		// caller sends the switch's frame once the session is bound (sendMovedAtBind). Switching refuses while an answer
		// runs or Remember reads it.
		try {
			const followed = followLinkedRoomModelAtOpen(persistentAgentId, persistentConversationId);
			if (followed) {
				persistentAgentThreadForSession = followed;
				const line = followed.items[followed.items.length - 1] as { id?: unknown; text?: unknown } | undefined;
				if (!opening) movedAtBind = { id: String(line?.id ?? ""), text: String(line?.text ?? "") };
			}
		} catch (error) {
			app.log.warn({ err: (error as Error).message, roomId: persistentAgentId, threadId: persistentConversationId }, "a private conversation could not follow the room's model at a bind");
		}
		// A model no longer offered is refused here; a key gone, by the resolver below, in its own words.
		const modelGone = sharedServerConversationModelRefusal(persistentAgentThreadForSession?.model);
		if (modelGone?.reason === "not-offered") throw modelGone;
		const webChatModelRegistry = getWebChatModelRegistry();
		const webChatModel = resolvePersistentAgentBindModel(webChatModelRegistry, params, { agentId: persistentAgentId, conversationId: persistentConversationId });
		if (!webChatModel) throw new Error("persistent-agent model could not be resolved");
		// The room has this model's key: a notice of a missing one is past, and so is one about a provider the conversation left.
		dropPastCredentialCauses((cause) => cause.key === "missing" || cause.model?.provider !== webChatModel.provider);
		// Read with the model, before any wait, so a save during the bind is still a change.
		const resolvedGatewayAddress = readGatewayProviderBaseUrl(webChatModel.provider);
		const persistentRoomModel = { provider: webChatModel.provider, model: webChatModel.id, label: webChatModelLabel(webChatModel.provider, webChatModel) };
		promptDiagnosticsCurrentModel = persistentRoomModel;
		// On Windows the check at start may still run: a bind waits for its answer, so no command runs without the box first.
		await roomBoxSettled();
		ownFolderForOlderRoom(persistentAgentId);
		boundProtection = persistentRoomProtection(persistentAgentId, { folder: conversationFolderNow() });
		boundCommandBox = commandBoxForBind();
		const boundBox = boundBoxed() ? boundCommandBox : null;
		const windowsBoxed = boundBox instanceof WindowsRoomBox;
		const persistentRoomEffectiveWorkspacePolicy = resolvePersistentRoomEffectiveWorkspacePolicy(persistentAgentId, persistentConversationId);
		const persistentRoomCapabilityPolicy = persistentRoomEffectiveWorkspacePolicy?.policy ?? null;
		const persistentRoomWorkspaceToolsEnabled = persistentRoomEffectiveWorkspacePolicy?.workspaceToolsEnabled === true;
		// Asked at the computer only. Where commands could come on, the bash tool is there from the start and runs nothing until they do.
		const asksAtBind = roomAskView();
		// A folder on the list is opened through the room's own, so a room with none isn't offered the folder ask.
		const asksOffered = roomAsksOffered(!remoteDeviceForSession) && asksAtBind.folder !== null;
		const commandsAskOffered = asksAtBind.commands === "may-ask";
		// Only where the room's protection holds its commands, and until it has one: how it stands is judged at each ask.
		const computerAskOffered = asksOffered && roomBox !== null && boundBox === roomBox && (asksAtBind.commands === "on" || commandsAskOffered) && linuxComputerOffered() && linuxComputerFor(persistentAgentId) === null;
		const bashOffered = persistentRoomEffectiveWorkspacePolicy?.bashEnabled === true || commandsAskOffered;
		// Where the room learns, the chat model may ask for a learn.
		const learnNowOffered = learnNowOfferedTo(persistentAgentId);
		// With Learning on or off, and on a shared server, the room takes a "forget" in the person's message.
		const forgetOffered = forgetOfferedTo(persistentAgentId);
		// The room's own browser, where one runs and the person left it on.
		const browserPrintAtBind = roomBrowserPrint(persistentAgentId);
		const browserOffered = roomBrowserOn(persistentAgentId) && await roomBrowserRunsHere();
		const browserTools = browserOffered ? [createRoomBrowserTool({ roomId: persistentAgentId, conversationId: persistentConversationId, questions: uiContext, answer: runningAnswerSites, free: () => pagesOpenFreely(), carries: whatPagesAreTold, atComputer: () => !remoteDeviceForSession && !answerOnPhone })] : [];
		// A room the person asked for in words. On a shared server only their press makes one, asked as who they are there.
		const makeRoom: MakeRoom | null = isSharedServer() ? null : async (offer, callId) => {
			if (forgetTurn.searched) return "not made";
			await roomBoxSettled();
			const device = remoteDeviceForSession || answerOnPhone ? "phone" : "computer";
			try {
				return await createRoomFromRoom(persistentAgentId, { name: offer.name, firstJob: offer.job, requestId: offerCardId(callId) }, { device, viewer: "every room", exposure: remoteRoomExposure, checkFolder: refuseUnusableRoomFolder, refusedOnceWaited: () => deviceRefusedNow(req) });
			} catch (error) {
				return (error as { code?: unknown })?.code === "display_name_taken" ? "name taken" : "not made";
			}
		};
		// Work that goes on beside the chat (room-jobs/jobs.ts), on the model the chat answers with when it starts.
		const jobTools = roomJobsOffered() ? createChatJobTools({ roomId: persistentAgentId, conversationId: persistentConversationId, model: () => persistentRoomModel, commands: jobCommandsRoomFolder(persistentAgentId, persistentConversationId) !== null, sheets: jobFilesRoomFolder(persistentAgentId, persistentConversationId) !== null, makeRoom }) : [];
		// One question for all the pages an answer needs; on a shared server a yes opens one call alone.
		const guideTools = isSharedServer() ? [] : [createExxpertsGuideTool()];
		const pictureTools = isSharedServer() ? [] : [createRoomPictureTool({ roomId: persistentAgentId, questions: uiContext, provider: () => persistentRoomModel.provider, sentBy: runningAnswerSites, kind: () => (scheduledTurn ? "scheduled" : "chat"), answer: () => (keyedTurn && keyedTurn.steps === turnSteps ? keyedTurn.key : undefined) })];
		const askToOpenTools = isSharedServer() ? [] : [createChatAskToOpenTool({ roomId: persistentAgentId, questions: uiContext, answer: runningAnswerSites, free: () => pagesOpenFreely(), carries: whatPagesAreTold.address })];
		const persistentRoomToolPolicy = getPersistentRoomToolPolicy(persistentAgentId, {
			workspaceToolsEnabled: persistentRoomWorkspaceToolsEnabled,
			workspaceToolNames: persistentRoomEffectiveWorkspacePolicy?.allowedToolNames ?? [],
			workspaceAccessMode: persistentRoomEffectiveWorkspacePolicy?.workspaceAccessMode,
			bashEnabled: bashOffered,
			bashRuntimeAllowed: true,
			// A live turn at the computer, where a box runs and commands are on: a phone's connection is never offered the way out.
			outsideToolOffered: boundBox !== null && !remoteDeviceForSession && persistentRoomEffectiveWorkspacePolicy?.bashEnabled === true,
			asks: { folder: asksOffered, commands: commandsAskOffered, computer: computerAskOffered },
			learnNow: learnNowOffered,
			forget: forgetOffered,
			browser: browserOffered,
			jobs: jobTools.length > 0,
			asksForPages: askToOpenTools.length > 0,
			guide: guideTools.length > 0,
			pictures: pictureTools.length > 0,
		});
		// The tool that would run commands without protection in this bind: beside a box, the way out of it.
		const plainToolName = boundBox ? RUN_OUTSIDE_BOX_TOOL_NAME : PERSISTENT_ROOM_BASH_TOOL_NAME;
		// Asked once, and only for that tool, since the lookup starts programs: its text, the shell it runs in and a skill's text agree until the next bind, and commands can't come on without the tool before one.
		const plain: PlainShell = persistentRoomToolPolicy.allowedToolNames.includes(plainToolName) ? plainShell() : { kind: "bash" };
		const powerShellCommands = windowsBoxed || plain.kind === "powershell";
		// Full access with the terminal on right now, the pair the bash tool's own
		// gate reads; asked on every call, so turning either off closes the next one.
		const persistentRoomTerminalOn = (): boolean => {
			try {
				const livePolicy = resolvePersistentRoomEffectiveWorkspacePolicy(persistentAgentId, persistentConversationId);
				return livePolicy?.workspaceAccessMode === "localFiles" && livePolicy?.bashEnabled === true;
			} catch {
				return false;
			}
		};
		const fileToolsOptions: PersistentRoomWorkspaceToolsOptions = {
			...(roomBox ? { box: roomBox } : {}),
			// On Windows the file tools run in the server, behind the fence, and wait for boxed commands on the same folders, another room's included. No shared server gets the wait.
			folderWait: fileToolsWait(),
			localFilesCwd: persistentRoomRuntimeCwdForEffectiveWorkspacePolicy(persistentRoomEffectiveWorkspacePolicy, REPO_ROOT),
			terminalOn: persistentRoomTerminalOn,
			answer: runningAnswerFolders,
			asks: () => folderAskOffered() && uiContext.canAsk(),
			asksNothing: unprotectedAutoLetsThrough,
			commandsTemp: () => windowsBox?.ownTemp(),
		};
		const persistentRoomCustomTools = persistentRoomWorkspaceToolsEnabled && persistentRoomCapabilityPolicy
			// Full access file tools resolve paths against the same cwd the session
			// itself binds with below. On a Mac each call reads and writes inside the
			// connection's box, so a job a command left can't swap a path under it.
			? createPersistentRoomWorkspaceTools(persistentRoomCapabilityPolicy, fileToolsOptions)
			: [];
		if (persistentRoomWorkspaceToolsEnabled) {
			const allowedToolNames = persistentRoomToolPolicy?.allowedToolNames ?? [];
			const customToolNames = persistentRoomCustomTools.map((tool) => String(tool.name));
			const workspaceToolNames = persistentRoomEffectiveWorkspacePolicy?.allowedToolNames ?? [];
			const customToolSet = new Set(customToolNames);
			if (
				!workspaceToolNames.every((toolName) => allowedToolNames.includes(toolName)) ||
				!customToolNames.every((toolName) => workspaceToolNames.includes(toolName)) ||
				customToolNames.length !== workspaceToolNames.length || !workspaceToolNames.every((toolName) => customToolSet.has(toolName))
			) {
				throw new Error("persistent-room workspace tool policy mismatch");
			}
		}
		const persistentRoomWorkspaceCapability = persistentRoomEffectiveWorkspacePolicy?.capability;
		if (persistentAgentThreadLoadError) throw new Error(`failed to load persistent-agent thread runtime: ${persistentAgentThreadLoadError.message}`);
		// A prepared conversation nobody has spoken in yet boots on the room's
		// memory as it is now, not as it was when Remember or Forget prepared it
		// (Maintain may have run in between); a linked room's conversation does,
		// turns or none, so one cut between its snapshot and its record binds
		// again. One with turns shows the same quiet line a message that took the
		// memory afresh shows, since its next message finds nothing left to take.
		// Best effort: on failure the thread boots on its snapshot exactly as before.
		// The window of the model this conversation binds on: a start text built here holds the notes that fit it (desktop only).
		const bootFit = { window: { contextWindow: webChatModel.contextWindow, maxOutputTokens: webChatModel.maxTokens } };
		boundBootFit = bootFit;
		boundMemorySwitchAt = memorySwitchChangedAt(persistentAgentId)?.getTime() ?? null;
		boundNotesSensitive = notesSensitive(persistentAgentId);
		if (persistentAgentThreadForSession?.runtime.kind === "pi-session-jsonl") {
			try {
				const spoken = threadHasUserVisibleTurns(persistentAgentThreadForSession.items);
				// A start text from before the Memory switch last moved is rebuilt, turns or none, so the rules say what is true now.
				// So is one written before a forget in it took notes out, so the room no longer reads them.
				const afterForget = refreshPersistentAgentThreadAfterForget(persistentAgentId, persistentConversationId, bootFit);
				const refresh = refreshLinkedPersistentAgentThreadBootSnapshot(persistentAgentId, persistentConversationId, bootFit) ?? afterForget ?? refreshPersistentAgentThreadForMemorySwitch(persistentAgentId, persistentConversationId, bootFit) ?? refreshEmptyPersistentAgentThreadBootSnapshot(persistentAgentId, persistentConversationId, bootFit);
				if (refresh?.rebuilt) {
					persistentAgentThreadForSession = refresh.thread;
					if (refresh.rebuilt.notesCut > 0) {
						try { appendFewerNotesLine(persistentAgentId, persistentConversationId, refresh.thread.model); } catch (error) { app.log.warn({ err: error }, "failed to write that the model reads fewer notes"); }
					}
					app.log.info({ roomId: persistentAgentId, threadId: persistentConversationId, l1bFingerprintBefore: refresh.rebuilt.before.value, l1bFingerprintAfter: refresh.rebuilt.after.value }, "rebuilt a conversation's boot snapshot on the current memory");
					// On the desktop who took the note out is who reads this: they know, and under their next words the line read as news of those.
					if (spoken && (isLinkedRoomId(persistentAgentId) || (isSharedServer() && afterForget?.rebuilt && afterForget.rebuilt.before.value !== afterForget.rebuilt.after.value))) {
						try { appendRoomChangeLine(persistentAgentId, { kind: "memory" }); } catch (error) { app.log.warn({ err: error }, "failed to write that the room's memory was taken afresh"); }
					}
				}
			} catch (error) {
				app.log.warn({ err: (error as Error).message, roomId: persistentAgentId, threadId: persistentConversationId }, "empty conversation boot snapshot refresh failed");
			}
		}
		const persistentRoomThreadRuntime = persistentAgentThreadForSession?.runtime;
		// Skills: the room's EFFECTIVE enabled set (effectiveEnabledSkills),
		// so deleted and unreadable skills never reach the session. Resolved FRESH for
		// every turn (the per-turn prompt assembly below calls this), so enabling a
		// skill mid-session lands on the very next message; the read_skill tool
		// re-checks the live set on every call regardless.
		const resolvePersistentRoomEnabledSkillEntries = (): { name: string; description: string; version: string }[] => {
			try {
				const effective = effectiveEnabledSkills(roomSkillEntries(persistentAgentId), skillLibraryFingerprint);
				if (effective.length === 0) return [];
				// Description comes from the skill's current manifest.
				// A skill whose author disabled model invocation is withheld from the
				// index entirely: the model is never told about it, so it cannot
				// auto-invoke it. It reaches the model only with a message the person
				// starts with its name (skill-pick.ts).
				// Its version is the one its line names, which a conversation compares with what read_skill gave it.
				const entries: { name: string; description: string; version: string }[] = [];
				for (const skill of effective) {
					const manifest = resolveLibrarySkillManifest(skill.name);
					if (!manifest || manifest.disableModelInvocation) continue;
					entries.push({ name: skill.name, description: manifest.description, version: manifest.version });
				}
				return entries;
			} catch (error) {
				app.log.warn({ err: error }, "failed to resolve enabled skills for room session");
				return [];
			}
		};
		// read_skill is registered unconditionally: gating registration on the
		// connect-time enabled set meant a room that connected with zero skills
		// had no tool for a skill enabled mid-session — the index now reaches it
		// per turn, so the tool must be there to follow through. The security
		// floor was never registration: the tool itself refuses anything outside
		// the room's LIVE enabled set on every call.
		// What the room can do with its skills' files right now, from the same
		// effective policy as the bash tool's own gate: re-read at every read_skill
		// and every pick, so turning commands or the folder off shows on the next one.
		const skillFilesReachNow = (): SkillFilesReach => {
			try {
				return skillFilesReach(resolvePersistentRoomEffectiveWorkspacePolicy(persistentAgentId, persistentConversationId), isSharedServer());
			} catch {
				return "none";
			}
		};
		// Only this live session at the room's tools builds this: background
		// and scheduled sessions never register read_skill, so never
		// see a skill's folder. It must NOT be re-derived from
		// EXXETA_PERSISTENT_ROOM_EXECUTION_CONTEXT, which is set only while
		// extensions install, so a read at call time would always find it unset.
		const skillFilesView: SkillFilesResolver = (name) => {
			const view = roomSkillFilesView(persistentAgentId, name, skillFilesReachNow(), !isSharedServer());
			// A protected Windows room's commands run a skill's files only from a folder its protection was given.
			return view?.kind === "open" && view.reach === "run" && powerShellCommands ? { ...view, windowsRuns: !windowsBoxed || windowsSkillFolder(view.skillDir) !== undefined } : view;
		};
		// A picked skill's note tells of its files as read_skill does.
		skillFilesText = (name) => {
			const view = skillFilesView(name);
			return { view, text: view ? skillFilesSection(view, powerShellCommands) : "" };
		};
		const persistentRoomSkillTools = [createReadSkillTool({
			agentId: persistentAgentId,
			// PowerShell's commands run a skill's files their own way, a protected room's only from a folder its protection was given, so the text says how, or that they can't.
			windowsBox: powerShellCommands,
			// The tool checks the identity and returns the defanged body; both come
			// from one library read, so checked and served bytes can never diverge.
			lookupSkill: skillLibraryFingerprint,
			telemetry: persistentRoomSkillTelemetry,
			resolveSkillFiles: skillFilesView,
			// A by-hand skill reads on only in a conversation where the person picked it.
			pickedHere: pickedInConversation,
		})];
		// The shelf pair (files core slice): default-on for every room, fenced to
		// the room's own files/ folder by the tools themselves — deliberately
		// OUTSIDE the workspace grant plumbing and its mismatch check above.
		const persistentRoomShelfTools = createPersistentRoomShelfTools({ roomId: persistentAgentId, folder: folderSearchOf(persistentRoomCustomTools) });
		// The room's own tools, said in one line each. A tool declares that line
		// itself, as its promptSnippet; the runtime renders those snippets into
		// the default system prompt's tool section, which a room never gets — a
		// room serves a raw prompt of its own, so a tool it HAS was a tool it was
		// never told about in words, only in the schema on the wire. This stanza
		// closes that: the snippet's own words, nothing copied from the tool's
		// description, one line per room tool that carries one. A list where
		// nothing carries a snippet renders nothing at all, heading included.
		const buildRoomToolsSection = (tools: readonly { name: string; promptSnippet?: string }[]): string => {
			const lines = tools
				.filter((tool) => typeof tool?.promptSnippet === "string" && tool.promptSnippet.trim().length > 0)
				.map((tool) => `- ${tool.name}: ${(tool.promptSnippet as string).trim()}`);
			if (lines.length === 0) return "";
			return `

## Room tools

${lines.join("\n")}`;
		};
		// The room's live state rides one hidden room-state message
		// (room-state-message.ts), not the system prompt: the current identity
		// (agent.json is the live name authority; the frozen boot snapshot cannot
		// learn about a rename), the instructions against the ones the thread
		// booted with, the current workspace (the default applies live, so the
		// model never claims a stale one), the enabled skills (read_skill enforces
		// the live set per call) and the Attachments list. Each is read fresh at every
		// message, and a copy is sent only when it says something the latest copy
		// does not, so a change no longer rewrites the whole conversation to the
		// provider's cache. A part that fails to build keeps the latest copy's.
		// The system prompt gains only the room-tools stanza, built once: the
		// room's tools are resolved at bind, so it is the same for every turn of
		// this bind and for a reconnect that binds the same tools.
		const liveRoomStateExtForSession = async (pi: any) => {
			let roomToolsSection = "";
			try {
				// The desktop's tools say all of it in their own descriptions.
				if (isSharedServer()) roomToolsSection = buildRoomToolsSection([...persistentRoomMemoryTools, ...persistentRoomShelfTools, ...browserTools, ...jobTools, ...askToOpenTools]);
			} catch (error) {
				app.log.warn({ err: (error as Error).message }, "room tools section build failed");
			}
			// Before the state, so a small attached file's words stand right after the message they came with. A scheduled run's message brings no file.
			pi.on("before_agent_start", async (event: { prompt: string }) => {
				const message = scheduledTurn ? undefined : await attachedWordsMessage(persistentAgentId, event.prompt);
				return message ? { message } : undefined;
			});
			pi.on("before_agent_start", async (event: { prompt: string; systemPrompt: string }, ctx: { sessionManager: SessionManager }) => {
				// The thread record carries the fingerprint it booted with (a legacy
				// record without it falls back to the marker in the frozen prompt). A
				// connection that built its own boot context at connect (no snapshot-
				// backed record yet) knows what it booted with just as well.
				const bootedFingerprint = persistentRoomThreadRuntime?.kind === "pi-session-jsonl"
					? persistentRoomThreadRuntime.instructionsFingerprint
					: persistentRoomBootContext ? fingerprintPersistentAgentBootContextInstructions(persistentRoomBootContext) : undefined;
				let workspace: string | null = null;
				try {
					const livePolicy = resolvePersistentRoomEffectiveWorkspacePolicy(persistentAgentId, persistentConversationId);
					const commandsHere = livePolicy.workspaceToolsEnabled && livePolicy.capability?.bashEnabled;
					const ownComputer = commandsHere && roomBox !== null && boundBox === roomBox && livePolicy.policy !== null && roomBox.hasOwnComputer(livePolicy.policy.roots[0]?.path ?? "");
					const allowed = { ...readAlsoAllowed(persistentAgentId), folders: roomFolderPlaces(livePolicy.policy).alsoAllowed };
					const boxLine = ownComputer ? linuxComputerModelLine(allowed, false) : boundBox && commandsHere ? (windowsBoxed ? windowsBoxModelLine : boxModelLine)(allowed, asksOffered, false, roomBoxComputer() === "linux" ? LINUX_FILE_HOMES_LINE : undefined) : "";
					// Where the room's commands run on this computer and it gets the app's Python: ready, or why not yet.
					const store = commandsHere && !ownComputer && pythonOffered() ? storeView() : null;
					const pythonLine = store ? pythonModelLine(store.state === "ready" ? "ready" : store.state === "failed" ? store.reason : "preparing") : "";
					const changedFiles = await changedSinceReadSection(ctx.sessionManager.getBranch(), {
						attached: (name) => attachedFileVersion(persistentAgentId, name),
						inFolder: async (paths) => (livePolicy.policy && livePolicy.workspaceToolsEnabled ? workspaceFileVersions(livePolicy.policy, paths, { asksNothing: unprotectedOnAutoNow(), folderWait: fileToolsWait() }) : new Map()),
					}).catch((error: Error) => {
						app.log.warn({ err: error.message }, "the files read earlier could not be compared");
						return "";
					});
					workspace = `${buildPersistentRoomCurrentWorkspaceSection(livePolicy, { ...(asksOffered ? { asks: { commands: roomAskView().commands } } : {}), asksNothing: unprotectedOnAutoNow() })}${boxLine}${commandsHere ? chatFilesLine(persistentAgentId) : ""}${pythonLine}${pagesOpenFreely() ? (unprotectedOnAutoNow() ? UNASKED_READER_LINE : FREE_READER_LINE) : ""}${changedFiles}`;
				} catch (error) {
					app.log.warn({ err: (error as Error).message }, "current workspace section build failed");
				}
				let files: string | null = null;
				try {
					files = buildShelfManifestSection(persistentAgentId);
				} catch (error) {
					app.log.warn({ err: (error as Error).message }, "shelf manifest build failed");
				}
				let taskCards = "";
				try {
					if (!scheduledTurn) taskCards = taskCardsSection(persistentAgentId, ctx.sessionManager.getBranch());
				} catch (error) {
					app.log.warn({ err: (error as Error).message }, "the chat's reminders could not be read");
				}
				const message = nextRoomStateMessage({
					run: scheduledTurn ? "scheduled-in-open-room" : "chat",
					identity: buildPersistentAgentCurrentIdentitySection(persistentAgentId),
					rules: kernelRulesNowInForceSection(event.systemPrompt),
					instructions: readPersistentRoomInstructionsNow(persistentAgentId, event.systemPrompt, bootedFingerprint !== undefined ? { bootedFingerprint } : {}),
					workspace,
					skills: buildEnabledSkillsIndexSection(resolvePersistentRoomEnabledSkillEntries()),
					files,
					jobs: roomJobsSection(persistentAgentId, persistentConversationId),
					taskCards,
					temporary: isTemporaryRoom(persistentAgentId) ? TEMPORARY_ROOM_SECTION : undefined,
					earlier: scheduledTurn ? undefined : earlierInChatSection(persistentAgentId, persistentConversationId),
					everyRoom: isSharedServer() ? undefined : allRoomsSection(personsOwnText(event.prompt), memoryOn(persistentAgentId)),
					hadForgotten: await askedAboutForgettingSection(persistentAgentId, personsOwnText(event.prompt), () => readSessionPathMessages(ctx.sessionManager, { withMarked: true }), persistentRoomRuntimeCwd),
					confidence: !scheduledTurn && memoryOn(persistentAgentId) ? confidenceSection(personsOwnText(event.prompt), () => readSessionPathMessages(ctx.sessionManager, { withMarked: true }), repliesIn(event.prompt)) ?? askedToNoteSection(personsOwnText(event.prompt)) : undefined,
					learningAsk: scheduledTurn || isSharedServer() ? undefined : learningAskSection(personsOwnText(event.prompt), memoryOn(persistentAgentId)),
					typed: personsOwnText(event.prompt),
				}, ctx.sessionManager);
				const systemPrompt = `${roleNamesNow(event.systemPrompt, persistentAgentId)}${roomToolsSection}`;
				return { ...(systemPrompt !== event.systemPrompt ? { systemPrompt } : {}), ...(message ? { message } : {}) };
			});
		};
		const persistentRoomBootContext = persistentRoomThreadRuntime?.kind !== "pi-session-jsonl"
			? buildPersistentAgentBootContext({
				agentId: persistentAgentId,
				conversationId: persistentConversationId,
				sessionId: null,
				model: persistentRoomModel,
				...(persistentRoomWorkspaceCapability ? { workspaceCapability: persistentRoomWorkspaceCapability } : {}),
			}, bootFit)
			: undefined;
		// The enabled-skills index (skills MR-5, spec §5) used to be appended here
		// at connect; it now rides the per-turn assembly above, so a skill enabled
		// mid-session is listed on the very next message instead of the next open.
		// The installation section is a connect-time append, not part of the
		// frozen boot snapshot, so a conversation reopened after an update names
		// the version now running and links its docs.
		const persistentRoomRawBootPrompt = persistentRoomThreadRuntime?.kind === "pi-session-jsonl"
			? readPersistentAgentBootPromptSnapshot(persistentAgentId, persistentRoomThreadRuntime)
			: persistentRoomBootContext?.systemPrompt;
		const persistentRoomRawSystemPrompt = persistentRoomRawBootPrompt != null
			? `${persistentRoomRawBootPrompt}${PERSISTENT_ROOM_INSTALLATION_SECTION}`
			: persistentRoomRawBootPrompt;
		// Deadlock guard: a room whose memory alone fills this model's window can
		// never recover in chat (compaction cannot shrink the system prompt), so
		// refuse to start here, with the remedy, instead of failing on turn one.
		// What it measures is the boot prompt and the installation section, not all a
		// turn sends: the per-turn hook appends the room-tools stanza, and the
		// room-state message (identity, instructions, workspace, skills and the
		// Attachments list) rides after the person's message. Both ride in the headroom
		// this check leaves, unmeasured by it. The instructions are the one
		// user-sized part: up to the 8,000-character cap when saved through the
		// pane, and whatever a hand-written file holds, since the read takes the
		// file cap or no cap.
		// Every way a room comes alive (new
		// thread, resume, after Remember or Forget) passes through this connect,
		// so this is the single guard point.
		if (persistentRoomRawSystemPrompt != null) {
			assertPersistentAgentBootPromptFitsWindow({
				agentId: persistentAgentId,
				conversationId: persistentConversationId,
				model: persistentRoomModel,
				systemPrompt: persistentRoomRawSystemPrompt,
				window: { contextWindow: webChatModel.contextWindow, maxOutputTokens: webChatModel.maxTokens },
			});
		}
		const persistentRoomRuntimeCwd = persistentRoomRuntimeCwdForEffectiveWorkspacePolicy(persistentRoomEffectiveWorkspacePolicy, REPO_ROOT);
		const persistentRoomSessionManager = persistentRoomThreadRuntime?.kind === "pi-session-jsonl"
			? openPersistentAgentPiSessionManager(persistentAgentId, persistentRoomThreadRuntime, persistentRoomRuntimeCwd)
			: undefined;
		// The room's read of its own memory: default-on beside the shelf pair,
		// fenced to this room's own notes, archive and remembered conversations,
		// and read-only — a pointer line the room cannot follow is just a regret.
		// It is built here rather than up with the shelf pair because it reads a
		// folded conversation's transcript through the session manager, so it
		// needs the SAME working directory the room's own session was opened
		// with, or it would resolve a session file the room never wrote.
		const persistentRoomMemoryTools: ReturnType<typeof createPersistentRoomMemoryRecallTool>[] = [createPersistentRoomMemoryRecallTool({
			roomId: persistentAgentId,
			runtimeCwd: persistentRoomRuntimeCwd,
			// How much of the room's context one recall may spend is a share of
			// the window of the model the room is answering on RIGHT NOW: the live
			// session's own model once it is bound, and the model this connect
			// resolved until then, looked up in the catalogue exactly as the
			// boot-fit and compaction paths look it up. A model nobody can find
			// says null, and the tool falls back to its fixed budget.
			resolveWindow: () => {
				const liveModel = (session as any)?.model;
				const provider = String(liveModel?.provider ?? persistentRoomModel.provider);
				const modelId = String(liveModel?.id ?? persistentRoomModel.model);
				try {
					return modelContextWindow(getWebChatModelRegistry().find(provider, modelId)) ?? null;
				} catch {
					return null;
				}
			},
		})];
		if (learnNowOffered) persistentRoomMemoryTools.push(createPersistentRoomLearnNowTool({ roomId: persistentAgentId, conversationId: persistentConversationId, scheduled: () => scheduledTurn !== null, typed: () => forgetTurn.typed, ask: () => { learnNowAsked = true; } }));
		if (forgetOffered) {
			persistentRoomMemoryTools.push(createPersistentRoomForgetTool({
				roomId: persistentAgentId,
				conversationId: persistentConversationId,
				runtimeCwd: persistentRoomRuntimeCwd,
				scheduled: () => scheduledTurn !== null,
				typed: () => forgetTurn.typed,
				// This answer's reads as they start, and every earlier answer's from the conversation's path; a path that
				// can't be read counts as read.
				readBesidesThePerson: () => {
					if (forgetTurn.read) return true;
					try {
						const manager = (session as any)?.sessionManager;
						if (isSharedServer()) {
							const authors = (getPersistentAgentThread(persistentAgentId, persistentConversationId)?.items ?? []).filter((item) => (item as { kind?: unknown })?.kind === "user").map((item) => readMessageAuthor((item as { author?: unknown }).author));
							if (anotherPersonWrote(authors, forgetTurn.from ? authorOfPerson(pagePerson(forgetTurn.from.req)) : undefined)) return true;
						}
						return sessionReadBesidesThePerson(manager);
					} catch {
						return true;
					}
				},
				// The role is read now, from the page the answer's message came from.
				mayChangeMemory: () => mayChangeRoomMemory(persistentAgentId, forgetTurn.from?.req),
				by: () => (isSharedServer() && forgetTurn.from ? authorOfPerson(pagePerson(forgetTurn.from.req)) : undefined),
				// What the answer adds after her last message, the call and the result with the notes' words included, is kept out of
				// learning, Remember and search from the moment it runs, so a kill before the answer ends keeps it out too. Her message stays.
				turnedAway: () => { forgetTurn.turnedAway ??= "now"; },
				ran: () => {
					forgetTurn.ran = true;
					if (forgetTurn.turnedAway === "now") forgetTurn.turnedAway = undefined;
					const branch: Array<{ id?: unknown; type?: unknown; message?: { role?: unknown } }> = (session as any)?.sessionManager?.getBranch?.() ?? [];
					const hers = [...branch].reverse().find((entry) => entry.type === "message" && entry.message?.role === "user")?.id;
					if (!forgetTurn.sent) return;
					const keptOutFrom = typeof hers === "string" ? { ...forgetTurn.sent.at, leafBefore: hers, sentAt: Date.now() } : forgetTurn.sent.at;
					noteAnswerOutOfLearning(forgetTurn.sent.sessionFile, keptOutFrom, branch as any);
					// The turn's end marks from the same place, or her message would be marked with the answer. Sent while off, all of it is.
					if (!forgetTurn.sent.at.memoryOff) forgetTurn.sent.at = keptOutFrom;
				},
			}));
		}
		const permissionsExtForSession = async (pi: any) => {
			if (persistentRoomWorkspaceToolsEnabled) {
				process.env.EXXETA_PERSISTENT_ROOM_SESSION = "1";
				process.env.EXXETA_PERSISTENT_ROOM_AGENT = persistentAgentId;
				process.env.EXXETA_PERSISTENT_ROOM_WORKSPACE_ACCESS_MODE = persistentRoomEffectiveWorkspacePolicy?.workspaceAccessMode ?? "bounded";
				process.env.EXXETA_PERSISTENT_ROOM_WORKSPACE_TOOLS = (persistentRoomEffectiveWorkspacePolicy?.allowedToolNames ?? []).join(",");
				process.env.EXXETA_PERSISTENT_ROOM_BASH_ENABLED = bashOffered ? "1" : "";
				process.env.EXXETA_PERSISTENT_ROOM_EXECUTION_CONTEXT = "manual";
			} else {
				clearPersistentRoomSettings();
			}
			try {
				await (permissionsExt as any)(pi);
			} finally {
				clearPersistentRoomSettings();
			}
		};
		// Per-room MCP: the wrapper reports the grants fingerprint its manifest
		// description was ACTUALLY built from. Recording that same read (rather
		// than reading again after the bind) closes the race where a grant edit
		// between the two reads would leave the manifest stale for the whole
		// connection: any such edit now differs from the captured fingerprint
		// and rebinds before the next turn.
		let mcpGrantsFingerprintAtBind: string | null = null;
		let connectorsDescribedAtBind: string | null | undefined;
		connectorPrintsNow ??= await roomConnectorPrintsReader();
		// Read once here and used for both halves of the same decision: which
		// search the session's requests declare, and what the prompt path compares
		// against to notice the setting changed under it.
		const nativeSearchDecisionAtBind = resolveNativeProviderSearchDecision(webChatModel.provider);
		const aiSearchAtBind = aiSearchPrint();
		// The company's search with the words alone: for an AI that has no other, and where the one inside its answer stands down.
		const companySearch = roomCompanySearch({ roomId: persistentAgentId, model: webChatModel, registry: webChatModelRegistry, kind: "chat", answer: () => (keyedTurn && keyedTurn.steps === turnSteps ? keyedTurn.key : undefined) });
		const oneChatAtBind = oneChatOn(persistentAgentId);
		// Whether the shortening starting now is the room's own cut, by what it would cut.
		const roomCutAhead = (): boolean => {
			try {
				const file = (session as any)?.sessionManager?.getSessionFile?.() as string | undefined;
				return Boolean(file) && nextShorteningIsRoomCut(session as any, file!);
			} catch {
				return false;
			}
		};
		const extensionFactories = [
			// First, so no other extension, listener or save sees the room's reason on an ask.
			reasonKeeper.extension as any,
			createWordsOnlyExtension() as any,
			createContentPolicyExtension({ asksNothing: unprotectedAutoLetsThrough }) as any,
			permissionsExtForSession as any,
			// Per-command bash approval (workspace reshape slice e): a live
			// Full-access session pauses every bash call on a question in the
			// panel above the message box unless the room's auto-approve setting is on. Ordered
			// after the permissions extension so a room that has no bash at all
			// is refused before anyone is asked to approve anything. Built only
			// here, in the live web bind: background and scheduled
			// runs never construct the guard (they never get bash either).
			createPersistentRoomBashApprovalExtension(createPersistentRoomBashApprovalGuard({
				// Fresh read on every bash call (like the read_skill exposure
				// gate): flipping the room's auto-approve setting applies to the
				// very next command, no rebind. An unreadable file asks.
				isAutoApproved: () => {
					// Commands off: no card, the bash tool answers that nothing ran,
					// unless the guard has already refused because nobody is there.
					if (commandsOffLine() !== null) return true;
					return runsWithoutAsking();
				},
				boxed: () => boundBox !== null,
				runsWhileAway: unprotectedAutoLetsThrough,
			}), (toolCallId) => roomCommandTools?.started(toolCallId) ?? true) as any,
			// A command that finds no shell (Windows with neither Git nor PowerShell) answers the
			// person and the model with one plain line; the raw text is logged.
			createPersistentRoomShellMissingExtension((raw) => app.log.warn({ detail: raw }, "shell commands: no shell found")) as any,
			artifactsExt as any,
			// Per-room MCP: the session's connector surface goes through the shared
			// room-scope wrapper, keyed to this room.
			createRoomScopedMcpExtension(persistentAgentId, {
				onBoundGrants: (fingerprint) => { mcpGrantsFingerprintAtBind = fingerprint; },
				onBoundConnectors: (print) => { connectorsDescribedAtBind = print; },
				// Its library's start read happens in bindExtensions below; a later start of the same session reads again.
				onStartedConnectors: (print) => { boundConnectorReads.started = print; },
				asksNothing: unprotectedAutoLetsThrough,
				...(roomJobsOffered() ? { keepWords: chatWords({ roomId: persistentAgentId, conversationId: persistentConversationId, model: () => persistentRoomModel }) } : {}),
			}) as any,
			// The room's own web search and the provider's own are the same name
			// on the wire, so each request offers one of them: the provider's while
			// the chat holds nothing private, the room's own from then on, which asks.
			createWebSearchExtension(companySearch) as any,
			createNativeProviderSearchExtension(nativeSearchDecisionAtBind, webChatModel, closesCompanySearch) as any,
			// Before the tool: an address the person didn't give asks first.
			createRoomWebReaderExtension({ roomId: persistentAgentId, questions: uiContext, answer: runningAnswerSites, free: () => runningAnswerFree() || autoSinceItStarted() || unprotectedAutoLetsThrough(), carries: whatPagesAreTold.address, ...(isSharedServer() ? {} : { refused: () => refusedInAnswer(runningAnswerSites()), askFirst: (branch) => askForAllFirst(runningAnswerSites(), branch), together: (pages) => refuseInAnswer(runningAnswerSites(), pages) }) }) as any,
			// A search asks before it takes a private word along.
			createSearchAsksExtension({ questions: uiContext, asks: () => searchAsksIn(persistentAgentId), carries: whatPagesAreTold.search, words: () => searchedWordsIn(runningAnswerSites()), inChat: true, company: companySearch?.sentTo, companyClosed: (branch) => aiSearchesItself(webChatModel) && closesCompanySearch(branch), allowInRoom: () => setSearchAsks(persistentAgentId, false) }) as any,
			fetchUrlExt as any,
			liveRoomStateExtForSession as any,
			// A one-chat room's cut where it is learned, else a summary by whoever can write it, and never an empty one sent (room-shortening.ts).
			roomShorteningExtension(persistentAgentId, oneChatAtBind ? persistentConversationId : null, {
				next: () => { const aimed = boundRoomSettings?.aimedAt(); return aimed ? { provider: aimed.provider, model: aimed.id } : null; },
				early: () => shorteningAtNet,
				log: (fields, words) => app.log.warn({ agentId: persistentAgentIdForSession, ...fields }, words),
			}) as any,
			// Where in a file an answer's facts stand (answer-places.ts). Before the next, which takes old file words out whole. A shared server's panel can't open a file at a place.
			...(isSharedServer() ? [] : [appPlacesExtension as any]),
			// The cache each call asks for, and the room's own bulky tool results aged out of the replayed context.
			// Ordered ahead of the diagnostics extension so what diagnostics
			// measures is the message list the provider will actually receive.
			// A room whose Memory the person switched off asks what it asks today; Memory is not offered on a shared server.
			chatCacheExtension(() => scheduledTurn !== null, () => !isSharedServer() && !memoryOn(persistentAgentId), { roomDir: createPersistentAgentInstance(persistentAgentId).rootDir, conversationId: persistentConversationId }) as any,
			declinedTurnsExt as any,
			...(promptDiagnosticsEnabledForConnection && persistentRoomModel ? [persistentRoomPromptDiagnosticsExt(persistentRoomModel) as any] : []),
		];
		const sessionRuntimeCwd = persistentRoomRuntimeCwd;
		roomCommandTools = createRoomCommandTools(sessionRuntimeCwd, boundBox ? {
			box: boundBox,
			outside: {
				questions: uiContext,
				setOffered: (offered) => {
					const active = session?.getActiveToolNames() ?? [];
					const others = active.filter((name) => name !== RUN_OUTSIDE_BOX_TOOL_NAME);
					if (persistentRoomToolPolicy?.allowedToolNames.includes(RUN_OUTSIDE_BOX_TOOL_NAME)) session?.setActiveToolsByName(offered ? [...others, RUN_OUTSIDE_BOX_TOOL_NAME] : others);
				},
				notNow: roomNotNow,
				insideFirst: true,
				computerWay: () => roomAsks?.computerWay() ?? null,
			},
		} : undefined, commandsOffLine, plain, (raw) => app.log.warn({ detail: raw }, "shell commands: Windows PowerShell could not be started"), { room: roomPython, plainSetup: path.join(persistentAgentRootPath(persistentAgentId), "runtime", SETUP_FOLDER) }, () => chatFilePaths(persistentAgentId), {
			roomId: persistentAgentId,
			otherFolders: () => (persistentRoomCapabilityPolicy ? otherFoldersToChange(persistentRoomCapabilityPolicy, runningAnswerFolders()) : []),
			asksNothing: unprotectedAutoLetsThrough,
		});
		const asks = createRoomAsks({
			roomId: persistentAgentId,
			reasonOf: reasonKeeper.take,
			folderOf: reasonKeeper.takeFolder,
			questions: uiContext,
			room: roomAskView,
			pickFolder: pickRoomFolder,
			turnOnCommands: () => setRoomCommands(persistentAgentId, persistentConversationId, true),
			...(computerAskOffered ? { linux: { stands: () => roomLinux(persistentAgentId), give: () => giveRoomLinux(persistentAgentId, (detail, message) => app.log.warn(detail, message)) } } : {}),
			notNow: roomNotNow,
			answer: runningAnswerFolders,
			worksThere: sayWorksThere,
			opensWithoutAsking: () => (persistentRoomWorkspaceToolsEnabled && persistentRoomCapabilityPolicy && unprotectedAutoLetsThrough() ? (folder, access) => openedWithoutAsking(persistentRoomCapabilityPolicy, folder, access, runningAnswerFolders()).real : null),
		});
		roomAsks = asks;
		const loader = new DefaultResourceLoader({
			cwd: sessionRuntimeCwd,
			agentDir: getAgentDir(),
			settingsManager: roomLoaderSettings(sessionRuntimeCwd, getAgentDir()),
			noExtensions: true,
			noContextFiles: true,
			noSkills: true,
			noPromptTemplates: true,
			noThemes: true,
			extensionFactories,
			appendSystemPromptOverride: (base) => base,
		});
		await loader.reload();
		// A one-chat room's session reads the room's kept tail; every other room's builds its own settings, as today.
		const roomSettings = oneChatAtBind ? roomSessionSettings(sessionRuntimeCwd, getAgentDir()) : null;
		boundRoomSettings = roomSettings;
		const created = await createAgentSession({
			cwd: sessionRuntimeCwd,
			resourceLoader: loader,
			...(roomSettings ? { settingsManager: roomSettings.settingsManager } : {}),
			sessionManager: persistentRoomSessionManager ?? SessionManager.inMemory(sessionRuntimeCwd),
			modelRegistry: webChatModelRegistry,
			model: webChatModel,
			cacheRetention: callCacheRetention("chat", webChatModel),
			// Whose calls these are: the person this room's chat rows name.
			metadata: modelCallMetadata(persistentAgentIdForSession, "chat"),
			shortenWhenFull: () => !session || worthShortening(session as any, oneChatAtBind),
			...(persistentRoomRawSystemPrompt ? { rawSystemPrompt: persistentRoomRawSystemPrompt } : {}),
			// read_skill rides beside the workspace tools: appended
			// AFTER the workspace-policy mismatch check (they are not workspace
			// tools) and added to the allowlist explicitly, since customTools are
			// allowlist-filtered.
			...(persistentRoomToolPolicy ? { tools: [...persistentRoomToolPolicy.allowedToolNames, ...persistentRoomSkillTools.map((tool) => tool.name)] } : {}),
			// Shelf tools and the archived-notes read ride beside skills:
			// appended AFTER the workspace-policy mismatch check (they are not
			// workspace tools); their names are already in the policy allowlist
			// (default-on lane).
			// The room's bash replaces the built-in; the allowlist above keeps it
			// out of a session whose policy has no bash.
			customTools: [...persistentRoomCustomTools, ...persistentRoomSkillTools, ...persistentRoomShelfTools, ...persistentRoomMemoryTools, ...roomCommandTools.tools, ...asks.tools, ...browserTools, ...jobTools, ...askToOpenTools, ...guideTools, ...pictureTools],
		});
		session = created.session;
		roomSettings?.attach(session as any);
		endBrokenOffAnswers(session);
		stopRepeatingAnswers(session, () => {
			// Once for each message, whatever else the room is told in between.
			if (!activePersistentWebTurn || scheduledTurn !== null || autoSummaryRunning || forgetTurn.toldAnew) return false;
			return (forgetTurn.toldAnew = true);
		}, () => lastOwnWords((session as any)?.sessionManager?.getBranch?.() ?? []));
		keepInnerTalkOut(session);
		holdStepsToSpendingLimit(session, persistentAgentIdForSession);
		if (!isSharedServer()) findPlacesInAnswers(session, { bytesOf: (file) => bytesToPlaceIn(persistentAgentIdForSession, resolvePersistentRoomEffectiveWorkspacePolicy(persistentAgentIdForSession, persistentConversationId), file), roomFilesInFolder: roomFilesAreTheFolder });
		// The erase of a held message's record copy writes through this session's own writer while it holds the conversation.
		if (isSharedServer() && !lentRecord) lentRecord = registerRecordHost(persistentAgentIdForSession, persistentConversationId, {
			writer: () => (session ? (session as any).sessionManager : undefined),
			endWithdrawnOffer: () => { if (!activePersistentWebTurn) void giveBackOffered().catch((error) => app.log.warn({ err: error }, "an offer whose words were deleted could not be ended")); },
		});
		// Steers go in all at once: messages the person sent while one step ran
		// all land after that step, not one per model call. Set on the agent,
		// not through setSteeringMode, which would write the person's settings.json.
		session.agent.steeringMode = "all";
		steerIntake = { runtime: 0, heard: 0 };
		const boundAgent = session.agent;
		boundAgent.subscribe((event) => {
			if (event.type === "message_start" && event.message.role === "user") steerIntake.runtime++;
			// Each chat call of her turn sets the pause clock as it ends; a scheduled run's and a summary's never do.
			if (event.type === "message_end" && event.message.role === "assistant" && activePersistentWebTurn && scheduledTurn === null && !autoSummaryRunning) noteChatCall(event.message.timestamp);
			// A turn stopped before the model was asked stops as soon as the runtime starts asking it.
			if (event.type === "agent_start" && turnWasStopped()) boundAgent.abort();
		});
		sessionDisposed = false;
		// Every page left while this bound (a rebind first waits for the old session's end): their close found no session to
		// end, so this one ends here, before its extensions start anything. A room socket stays open while any page is on it.
		// A message waiting on this bind keeps it, and it ends once that message is done with it; a page joining the room
		// keeps it too, and the room's close ends it if that page is not let in.
		if (socket.readyState !== socket.OPEN && !roomSocket?.joining() && !messageWaitsOnRebind) {
			const unwatched = session;
			session = null;
			sessionDisposed = true;
			void endRoomSession(unwatched as any);
			return;
		}
		// Recorded only once the session EXISTS: a rebind that throws above must
		// leave the old fingerprint in place, so the next prompt frame still sees
		// the mismatch and retries instead of prompting a disposed session forever.
		boundWorkspaceFingerprint = persistentRoomEffectiveWorkspacePolicy.fingerprint.value;
		boundWithoutRecord = !persistentRoomThreadRuntime;
		boundStartTextSha256 = persistentRoomThreadRuntime?.kind === "pi-session-jsonl" ? persistentRoomThreadRuntime.bootPromptSha256 : null;
		// Prefer the fingerprint of the read the manifest description used; the
		// fresh-read fallback only covers configs where no proxy tool registered.
		boundMcpGrantsFingerprint = mcpGrantsFingerprintAtBind ?? persistentRoomMcpGrantsFingerprint(persistentAgentId);
		boundBrowserPrint = browserPrintAtBind;
		boundWithBrowser = browserOffered;
		boundConnectorReads = { described: connectorsDescribedAtBind };
		boundAiSearch = aiSearchAtBind;
		boundSessionProviderId = webChatModel.provider;
		boundGatewayAddress = resolvedGatewayAddress;
		await session.bindExtensions({ uiContext });
		// The blocked list was only ever computed until here; check it against the
		// session's actual registered tools (extensions included, so after bind)
		// so a leaked tool fails the bind instead of quietly riding along.
		if (persistentRoomToolPolicy) {
			const leaked = persistentRoomBlockedToolLeaks(persistentRoomToolPolicy, session.getActiveToolNames());
			if (leaked.length > 0) throw new Error(`persistent-room blocked tool leaked into session: ${leaked[0]}`);
		}
		// The conversation's effort outlives the connection AND the session: a
		// rebind (workspace/MCP settings, adopted turn) rebuilds the session at
		// the runtime default, so its level is re-applied here rather than only
		// on the prompt path. A conversation with messages and no level of its
		// own (one from before levels were kept per conversation) takes the
		// room's default as its own now, or the level its session restored when
		// the room has none, so a later default reaches only new conversations.
		if (!persistentAgentThreadIsEmpty(persistentAgentId, persistentConversationId)) settleConversationEffortChoice(persistentAgentId, persistentConversationId, session.thinkingLevel);
		const boundEffortChoice = effectiveConversationEffortChoice(persistentAgentId, persistentConversationId);
		if (boundEffortChoice) applyRoomEffortToSession(session, boundEffortChoice);
		if (persistentRoomBootContext && persistentRoomModel && promptDiagnosticsEnabledForConnection) {
			try {
				recordPersistentRoomPromptDiagnostics({
					agentId: persistentAgentId,
					conversationId: persistentConversationId,
					bootContext: persistentRoomBootContext,
					model: persistentRoomModel,
					loader,
					session,
				});
			} catch (error) {
				app.log.warn({ err: error }, "failed to record persistent-room prompt diagnostics");
			}
		}
		const projectAgentEventForWebClient = createWebClientEventProjector();
		followAsks(session);
		if (oneChatAtBind) followRuns(session as any, { agentId: persistentAgentIdForSession, conversationId: persistentConversationId });
		const bound = session;
		session.subscribe((event) => {
			// Each summary call a shortening makes, the pick's and the room's own, is spent like a learn call: a row of its own.
			if (event.type === "compaction_usage") {
				recordSummaryUsage(persistentAgentIdForSession, event);
				return;
			}
			if (event.type === "compaction_start") {
				const written = summaryBegins(bound as any);
				const tell = (now: boolean) => tellTakesMessages(persistentAgentIdForSession, persistentConversationId, now);
				tell(false);
				const { sessionId } = bound as any;
				void written.then(() => roomStillAnswers(sessionId)).then(() => tell(true));
			}
			if (event.type === "compaction_end" && (event as any).result && (event as any).willRetry) askAgainBegins(bound as any);
			if (activePersistentWebTurn && !activePersistentWebTurn.promptSettled) noteTurnProgress(event as Parameters<typeof noteTurnProgress>[0]);
			// A keyed turn's frames name the item each opens, and its step log keeps the answer by stretch.
			const keyedSteps = keyedTurn && activePersistentWebTurn && keyedTurn.steps === turnSteps ? turnSteps : null;
			const frameIds = keyedSteps ? keyedSteps.frame(event) : {};
			const providerTool = event?.type === "message_update" ? (event as any).assistantMessageEvent : undefined;
			if (providerTool?.type === "server_tool_start" && providerTool.id) providerToolsRunning.add(String(providerTool.id));
			// The provider's own search reads pages too.
			if (providerTool?.type === "server_tool_start" && activePersistentWebTurn && !activePersistentWebTurn.promptSettled) forgetTurn.read = forgetTurn.searched = true;
			else if (providerTool?.type === "server_tool_end") providerToolsRunning.delete(String(providerTool.id));
			else if (event?.type === "message_end" || event?.type === "agent_end") providerToolsRunning.clear();
			if (event?.type === "message_start" && event.message?.role === "user") steerIntake.heard++;
			if (steersHoldOwed && steerIntake.runtime === steerIntake.heard) void holdSteersAway();
			// The turn's own message, saved in this same step, is found by itself, whatever marks go in after it.
			if (event?.type === "message_end" && event.message?.role === "user" && learnTypedOwed) {
				const owed = learnTypedOwed;
				const message = event.message;
				learnTypedOwed = undefined;
				queueMicrotask(() => {
					const saved = ((session as any)?.sessionManager?.getBranch?.() ?? []).findLast((entry: { type?: string; message?: unknown }) => entry.type === "message" && entry.message === message);
					if (saved) void learnAsTyped(persistentAgentIdForSession, owed.sessionFile, { id: saved.id, content: (message as { content?: unknown }).content }, owed.typed).catch((error) => app.log.warn({ err: error }, "a message that brought an answer learning keeps out could not be kept to learn as typed, so it stays out"));
				});
			}
			// What it replies to was said with Memory off: the answer stays out of learning from here on, her new words don't. So
			// does what replies to that answer later.
			if (event?.type === "message_end" && event.message?.role === "user" && !isSharedServer() && repliesToKeptOut(textFromParts(event.message.content))) {
				const message = event.message;
				queueMicrotask(() => {
					if (!forgetTurn.sent) return;
					const saved = savedMessageEntryId(session as any, message);
					const keptOutFrom = { ...forgetTurn.sent.at, ...(saved ? { leafBefore: saved, sentAt: Date.now() } : {}) };
					forgetTurn.repeatsOff = true;
					if (!forgetTurn.sent.at.memoryOff) forgetTurn.sent.at = keptOutFrom;
					try {
						noteAnswerOutOfLearning(forgetTurn.sent.sessionFile, keptOutFrom, (session as any)?.sessionManager?.getBranch?.() ?? []);
						noteMessageAtSend(persistentAgentIdForSession, persistentConversationId, keyedTurn?.key, { ...keptOutFrom, memoryOff: true });
					} catch (error) {
						app.log.warn({ err: error, agentId: persistentAgentIdForSession }, "an answer to words said with Memory off could not be noted as kept out of learning before its end");
					}
				});
			}
			// The session writes a message right after this listener, in the same step: the mark goes in just after it, where an edit reads it.
			if (event?.type === "message_end" && event.message?.role === "user" && (authorToMark || screenItemToMark)) {
				const author = authorToMark;
				const item = screenItemToMark;
				const message = event.message;
				const resent = idToMark && resendingCopyOf(idToMark) ? idToMark : undefined;
				authorToMark = undefined;
				idToMark = undefined;
				screenItemToMark = undefined;
				queueMicrotask(() => {
					// Read before either mark goes in: each mark becomes the newest entry.
					const saved = savedMessageEntryId(session as any, message);
					if (author) {
						try {
							if (!markMessageAuthor(session as any, message, author, resent)) app.log.warn({ agentId: persistentAgentIdForSession }, "a message's sender could not be marked in the session; any page may edit it");
						} catch (error) {
							app.log.warn({ err: error, agentId: persistentAgentIdForSession }, "a message's sender could not be marked in the session; any page may edit it");
						}
					}
					if (item && saved) {
						try {
							markScreenItem(session as any, saved, item);
						} catch (error) {
							app.log.warn({ err: error, agentId: persistentAgentIdForSession }, "a message's screen item could not be marked in the session; a delete matches it by its text");
						}
					}
				});
			}
			// A message carrying answers is saved after its end reaches here: the file is read once that write is done, and
			// what it lacks waits for the turn's end.
			if (event?.type === "message_end" && event.message?.role === "user" && promptTransfers.length) setImmediate(settleTransfers);
			if (event?.type === "message_start" && event.message?.role === "user" && activePersistentWebTurn && !autoSummaryRunning) {
				const taken = turnPromptMessageSeen ? pendingSteers.shift() : undefined;
				// Taken while a take-back puts the others back: the running record names it as taken only.
				if (taken) requeueing = requeueing.filter((steer) => steer.id !== taken.id);
				if (taken && !isSharedServer()) tellQueuedBeside(persistentAgentIdForSession, persistentConversationId, connectionId);
				// The turn's own prompt is the asker's; a taken message its sender's.
				const sender = taken ? taken.who : turnPromptMessageSeen ? undefined : activePersistentWebTurn.asker?.kind === "person" ? activePersistentWebTurn.asker.who : undefined;
				idToMark = taken ? taken.id : turnPromptMessageSeen ? undefined : keyedTurn?.key;
				screenItemToMark = taken ? bubbleIdOf(taken.id) : turnPromptMessageSeen || !keyedTurn || keyedTurn.continued ? undefined : keyedTurn.key;
				turnPromptMessageSeen = true;
				authorToMark = sender ? authorOfPerson(sender) : undefined;
				if (taken) {
					const author = authorOfPerson(taken.who);
					// A message the asker sent while it ran is theirs to ask a forget in; on a shared server, only the asker's.
					if (!isSharedServer() || (forgetTurn.from && sameAuthor(author, authorOfPerson(pagePerson(forgetTurn.from.req))))) forgetTurn.typed.push(userAuthoredPromptText(taken.text));
					const { afterAnswer } = turnSteps.tookMessage(bubbleIdOf(taken.id), taken.text, author);
					addTaken({ id: taken.id });
					if (taken.transfers) promptTransfers = [...promptTransfers, ...taken.transfers];
					sendTurnFrame({ type: "steer_taken", id: taken.id, text: taken.text, ...quotesField(persistentAgentIdForSession, taken.id), ...(afterAnswer ? { afterAnswer: true } : {}) });
					takenAuthors.push([bubbleIdOf(taken.id), author]);
					sendSenders([[bubbleIdOf(taken.id), author]]);
					if (author && keyedSteps && keyedTurn && activePersistentWebTurn) keepKeyedTurnRunning(keyedTurn, activePersistentWebTurn.turnId, activePersistentWebTurn.startedAt ?? keyedTurn.startedAt ?? Date.now());
				}
			}
			// Turn frames route through the reattach-aware sender, so a
			// session stepping back in can replay them and then receive the rest.
			// A turn refused for a key's credential carries the key's state, so the room names it.
			const ended = event?.type === "message_end" ? (event.message as { stopReason?: string; provider?: string; model?: string; errorMessage?: string; content?: unknown; timestamp?: number }) : undefined;
			// The status and error type the runtime kept beside the words, read where the words name nothing.
			const codes = failureCodesOf(ended ?? (event?.type === "auto_retry_start" ? event : undefined));
			const credential = ended?.stopReason === "error" ? failedTurnCredential(String(ended.provider ?? ""), String(ended.errorMessage ?? ""), codes) : undefined;
			const credentialKey = credential === "signed-out" ? undefined : credential;
			if (ended?.provider && ended.stopReason !== "aborted") noteKeyOutcome(String(ended.provider), ended.stopReason === "error" ? credential : "answered", ended.timestamp);
			if (ended?.provider && ended.stopReason !== "aborted" && ended.stopReason !== "error") dropPastCredentialCauses((cause) => cause.model?.provider === ended.provider);
			// A spent quota will not come back within the runtime's retries: they are stopped once its wait starts, and the usage-limit line stays.
			const quotaStopsRetry = (words: string) => turnFailureOf(words, false, "", false, codes) === "quota";
			if (event?.type === "auto_retry_start" && quotaStopsRetry(String((event as any).errorMessage ?? ""))) {
				stoppedForQuota = true;
				queueMicrotask(() => session?.abortRetry());
				return;
			}
			// Every failed turn and every retry carries its cause, so the room says what happened in plain words.
			const empty = event?.type === "message_end" && !!ended && emptyAnswer(ended);
			const failure = empty && session?.retriesAfter((event as any).message) !== true ? "empty-answer" : ended?.stopReason === "error" ? turnFailureOf(String(ended.errorMessage ?? ""), ((session as any)?.retryAttempt ?? 0) > 0, String(ended.provider ?? ""), answerStarted(ended.content), codes) : event?.type === "auto_retry_start" ? retryFailureOf(String((event as any).errorMessage ?? ""), codes) : undefined;
			// A shortening doesn't ask an AI whose account is at its limit (summary-writers.ts).
			if (ended?.provider && failure === "quota") noteAtLimit({ provider: String(ended.provider), model: String(ended.model ?? "") }, String(ended.errorMessage ?? ""));
			else if (ended?.provider && ended.stopReason !== "aborted" && ended.stopReason !== "error" && !empty) noteAnswered({ provider: String(ended.provider), model: String(ended.model ?? "") });
			if (ended?.provider && (failure === "connection" || failure === "local-connection")) noteUnreached(String(ended.provider), failure);
			if (ended?.stopReason === "error") logProviderCallFailed({ room: persistentAgentIdForSession, callKind: "chat", provider: String(ended.provider ?? ""), model: ended.model }, failedMessageError(String(ended.errorMessage ?? ""), codes));
			// A gateway's bare "not found": its line is said at once, and worded again once the gateway's model list says why.
			if (failure === "gateway-not-found" && ended) {
				const notFound = { provider: String(ended.provider ?? ""), model: String(ended.model ?? "") };
				void gatewayModelFind(notFound.provider, notFound.model).then((find) => sendTurnFrame({ type: "gateway_not_found", find, model: notFound }));
			}
			// A retry names the model it asks again, so a page that joins mid-retry names it too.
			const retryModel = event?.type === "auto_retry_start" && (session as any)?.model ? { provider: String((session as any).model.provider ?? ""), model: String((session as any).model.id ?? "") } : undefined;
			// A failed attempt the runtime asks again: its end draws no line and its run's end keeps Stop, since the retry announces itself just after.
			// Only the attempt that ends the turn says why; a spent quota's retry is stopped above, so its line stays.
			// So does one that found the chat too long, which is asked again once the chat is shortened: its line waits for that to fail.
			const lastAttempt = event?.type === "agent_end" ? [...event.messages].reverse().find((message) => message.role === "assistant") : event?.type === "message_end" && (empty || ended?.stopReason === "error") ? event.message : undefined;
			const shortens = lastAttempt?.role === "assistant" && session?.shortensAfter(lastAttempt) === true;
			const retrying = shortens || (lastAttempt?.role === "assistant" && session?.retriesAfter(lastAttempt) === true && !(ended && quotaStopsRetry(String(ended.errorMessage ?? ""))));
			// Why a turn ended early, in one field, so every page that watched it picks the same line. It rides the frame that ends the
			// turn for the page: the run's end when nothing is asked again, or the end of a retry wait that Stop or a failure cut short.
			const endsTurn = (event?.type === "agent_end" && !retrying) || (event?.type === "auto_retry_end" && !event.success);
			const endedBy = endsTurn ? turnEndedByOf(activePersistentWebTurn) : null;
			if (endsTurn && activePersistentWebTurn && turnWindingDown?.turnId !== activePersistentWebTurn.turnId) {
				let finish = () => {};
				const done = new Promise<void>((resolve) => { finish = resolve; });
				turnWindingDown = { turnId: activePersistentWebTurn.turnId, done, finish };
			}
			if (event?.type === "agent_start") {
				tellEndedWhole(false);
				overflowUnanswered = false;
				chatTooLong = undefined;
			}
			const keyedEnd = keyedSteps && event?.type === "message_end" && (event as any).message?.role === "assistant" ? keyedSteps.note((event as any).message, { retrying, shownAtStop: activePersistentWebTurn?.shownAtStop }) : {};
			// Written before the page is told: what a person saw end is in the room's folder from then on.
			if (event?.type === "agent_end" && endsTurn && !endedBy && lastAttempt?.role === "assistant" && (lastAttempt.stopReason === "stop" || lastAttempt.stopReason === "length")) tellEndedWhole(true);
			const projectedEvent = withFrameIds(projectAgentEventForWebClient(event), frameIds, keyedEnd.echoOf);
			// A shortening before her message cuts only what came before it: the page keeps her new message's pencil.
			// The room's own cut makes no call: the page gets no start, so it shows no line, and an end marked roomCut, which
			// blocks no edit, since the kept tail holds her newest message. Where the cut can't be told in advance, the line
			// shows until that end.
			const quietStart = event.type === "compaction_start" && oneChatAtBind && roomCutAhead();
			const roomCut = event.type === "compaction_end" && (event as any).result?.details?.roomCut === true;
			const projected = event.type === "compaction_end" && ((shorteningBeforeMessage && oneChatAtBind) || roomCut) ? { ...projectedEvent, ...(shorteningBeforeMessage && oneChatAtBind ? { beforeMessage: true } : {}), ...(roomCut ? { roomCut: true } : {}) } : projectedEvent;
			// An empty answer asked for once more is told by nothing: the second one takes its place.
			const quietAgain = event.type === "auto_retry_start" && event.quiet === true;
			// The chat was too long and the model isn't asked again: that attempt ended the turn after all, and says why now.
			if (chatTooLong && ((event.type === "compaction_end" && !(event as any).willRetry) || (event.type === "auto_retry_end" && !event.success))) {
				const said = chatTooLong;
				chatTooLong = undefined;
				if (!activePersistentWebTurn?.terminalReason) sendTurnFrame(said);
			}
			const told = credentialKey || failure || retryModel || retrying || endedBy ? { ...projected, ...(credentialKey ? { credentialKey } : {}), ...(failure ? { failure } : {}), ...(retryModel ? { model: retryModel } : {}), ...(failure === "quota" ? { quotaWay: quotaWayOf(String(ended?.provider ?? ""), String(ended?.errorMessage ?? "")) } : {}), ...(retrying ? { retrying: true } : {}), ...(endedBy ? { endedBy } : {}) } : projected;
			if (shortens && event.type === "message_end") chatTooLong = { type: "event", event: { ...told, retrying: undefined } };
			if (!quietStart && !quietAgain) sendTurnFrame({ type: "event", event: told });
			// A failed auto-compaction used to vanish here: the client ignores the
			// event, nothing was logged, and the room quietly paid for the same
			// summary again on every later turn. Say it once per attempt. This is
			// a notify line rather than an error frame: the error frame ends the
			// turn on the client (busy off, stream flushed), and the runtime
			// re-checks compaction at the START of every later prompt, where that
			// would unlock the composer mid-turn.
			if (event.type === "compaction_start" && (event as any).reason === "overflow") {
				overflowRecoveryStopped = false;
				overflowUnanswered = true;
				overflowRecovery = new Promise((resolve) => {
					const end = (askAgain: boolean) => resolve(askAgain);
					endOverflowRecovery = end;
					// At the ceiling nobody stopped it, so a failed shortening says so as usual.
					setTimeout(() => { if (endOverflowRecovery === end) stopOverflowRecovery(false); }, OVERFLOW_RECOVERY_CEILING_MS).unref();
				});
			}
			if (event.type === "compaction_end" && (event as any).reason === "overflow") {
				endOverflowRecovery?.(Boolean((event as any).result) && Boolean((event as any).willRetry));
				endOverflowRecovery = undefined;
				const stoppedQuietly = overflowRecoveryStopped;
				overflowRecoveryStopped = false;
				if (stoppedQuietly && ((event as any).aborted || (event as any).errorMessage)) {
					app.log.info({ agentId: persistentAgentIdForSession }, "overflow shortening stopped with its turn");
					return;
				}
			}
			// A shortening the stop ended says nothing: the turn's own line, or the pick's, says it was stopped.
			if (event.type === "compaction_end" && (turnWasStopped() || pickUnderWay?.stopped)) return;
			if (event.type === "compaction_end" && (event as any).errorMessage) {
				const compactionError = String((event as any).errorMessage);
				const compactionModel = (session as any)?.model;
				const compactionProvider = String(compactionModel?.provider ?? "");
				// The summary call's own cause: a size problem keeps the room's words, any other cause (a rate limit, a lost connection) the chat's line for it.
				const read = compactionFailureOf(compactionError, compactionProvider);
				// The log keeps the codes only: the provider's words go to the page's Details.
				app.log.warn({ agentId: persistentAgentIdForSession, reason: (event as any).reason, ...read.log, ...(read.summaryCut ? { summaryCut: true } : {}) }, "auto-compaction failed");
				// A turn may try to condense twice (before and after); the line is said once per turn.
				if (lastCompactionNoticeCause !== undefined) return;
				lastCompactionNoticeCause = compactionError;
				sendTurnFrame({
					type: "ui_request",
					kind: "notify",
					id: `compaction_${Date.now().toString(36)}`,
					level: "error",
					// What the page words its failure row from: the cause, the provider's words for Details, and whether a message failed for it (overflow) or an answer had landed (threshold).
					failure: read.failure ?? "could-not-shorten",
					reason: (event as any).reason,
					summaryCut: read.summaryCut,
					...(compactionModel ? { model: { provider: compactionProvider, model: String(compactionModel.id ?? "") } } : {}),
					...(read.words ? { words: read.words } : {}),
					...(read.failure === "quota" ? { quotaWay: quotaWayOf(compactionProvider, read.words ?? "") } : {}),
				});
			}
			if (event.type === "message_end" && (event as any).message?.role === "assistant") {
				const msg = (event as any).message;
				if (!keyedSteps) turnSteps.note(msg);
				// A cut or Stop keeps only the words the page had shown of the message it stopped: a landing never brings back what Stop threw away.
				const shownAtStop = msg.stopReason === "aborted" ? activePersistentWebTurn?.shownAtStop : undefined;
				const text = shownAtStop !== undefined ? shownPart(revealedTextOf(msg.content), shownAtStop) : textFromParts(msg.content);
				// Asked to forget, it ends its answer with the note still in memory: it is told so, once, and goes on. Once more where its
				// call was turned away and it then told the person no.
				if (persistentAgentId && forgetOfferedTo(persistentAgentId) && msg.stopReason === "stop" && activePersistentWebTurn && scheduledTurn === null && !autoSummaryRunning && (forgetTurn.turnedAway === "now" || (!forgetTurn.ran && (!forgetTurn.told || (!forgetTurn.insisted && saysForgotten(text))))) && mayChangeRoomMemory(persistentAgentId, forgetTurn.from?.req) && !msg.content?.some?.((part: any) => part?.type === "toolCall")) {
					const unmet = forgetUnmet(persistentAgentId, forgetTurn.typed, text, messageWordsOfNotes, persistentConversationId ? { conversationId: persistentConversationId, branch: (session as any)?.sessionManager?.getBranch?.() ?? [] } : undefined, !forgetTurn.ran && forgetTurn.told) ?? (forgetTurn.told ? null : forgetUnmetSaid(persistentAgentId, forgetTurn.typed, text, () => readSessionPathMessages((session as any).sessionManager)));
					if (unmet && !putsWordsRight((session as any)?.sessionManager?.getBranch?.() ?? [])) {
						if (forgetTurn.told) forgetTurn.insisted = true;
						forgetTurn.told = true;
						if (forgetTurn.turnedAway) forgetTurn.turnedAway = "told";
						void (session as any).sendCustomMessage(unmet, { deliverAs: "followUp" });
					}
				}
				// An answer that went round in circles was stopped, and what the person asked for is still open: it is written once more.
				if (msg[ASKED_AGAIN] === true && msg.stopReason === "length" && !turnWasStopped()) void (session as any).sendCustomMessage({ customType: ROOM_STATE_CUSTOM_TYPE, content: text.trim() ? WRITE_IT_ANEW : ANSWER_NOW, display: false, details: { aside: true } }, { deliverAs: "followUp" });
				// Asked about a website or for a reminder, it ends its answer without a step: it is told so, once, and goes on. So is one
				// that ends with a press held back and never made again.
				if (persistentAgentId && msg.stopReason === "stop" && activePersistentWebTurn && scheduledTurn === null && !autoSummaryRunning && !forgetTurn.ran && !forgetTurn.told && (forgetTurn.toldUndone?.length ?? 0) < 3 && !msg.content?.some?.((part: any) => part?.type === "toolCall")) {
					const branch = (session as any)?.sessionManager?.getBranch?.() ?? [];
					const unopened = (text.trim() ? null : leftUndone(branch)) ?? heldPressForgotten(branch, text) ?? sentOtherwiseUntold(branch, text) ?? sentTwiceUntold(branch, text) ?? turnedDownUntold(branch, text) ?? pressNeverFound(branch, text) ?? filledNotSent(branch, text) ?? nothingOpened(branch, text, session?.getActiveToolNames() ?? [], forgetTurn.read) ?? formOnlyRead(branch, text, session?.getActiveToolNames() ?? []) ?? formOnlyOpened(branch, text) ?? cardNeverMade(branch, text) ?? mailNotRead(branch, text, ownApps(session)) ?? callWrittenOut(branch, text, connectorNames(session)) ?? notDoneTold(branch, text) ?? neverTried(branch, text, ownApps(session)) ?? toldWrong(text, lastOwnWords(branch));
					// Three times at most, never after its words were to be put right, and never the same words again: after the first a small AI opened the page, touched nothing and said it was sent.
					if (unopened && !putsWordsRight(branch) && !forgetTurn.toldUndone?.includes(unopened.content)) {
						forgetTurn.toldUndone = [...forgetTurn.toldUndone ?? [], unopened.content];
						void (session as any).sendCustomMessage(unopened, { deliverAs: "followUp" });
					}
				}
				const saidBefore = turnTrace.retryFrom ?? turnTrace.finalAssistantText;
				const landed = landedTextAfter({ text: turnTrace.finalAssistantText, retryFrom: turnTrace.retryFrom }, text, retrying);
				turnTrace.finalAssistantText = landed.text;
				turnTrace.retryFrom = landed.retryFrom;
				// The same for a scheduled task's answer, which nobody watches: what it says once it is told stands in its place.
				if (scheduledTurn && !scheduledTurn.toldNotDone && msg.stopReason === "stop" && !msg.content?.some?.((part: any) => part?.type === "toolCall")) {
					const told = notDoneTold((session as any)?.sessionManager?.getBranch?.() ?? [], text, scheduledTurn.ask.prompt) ?? toldWrong(text, scheduledTurn.ask.prompt, true);
					if (told) {
						scheduledTurn.toldNotDone = true;
						turnTrace.retryFrom = saidBefore;
						void (session as any).sendCustomMessage(told, { deliverAs: "followUp" });
					}
				}
				if (turnTrace.sawToolResult && text.trim()) turnTrace.sawAssistantAfterToolResult = turnTrace.answeredLastResult = true;
				if (Array.isArray(msg.content)) {
					for (const part of msg.content) {
						if (part?.type !== "toolCall") continue;
						const id = part.id ?? part.toolCallId;
						const name = String(part.name ?? "?");
						if (id) turnTrace.toolNameById.set(String(id), name);
						if (isRetrievalTool(name)) turnTrace.usedRetrievalTools = true;
						const args = part.arguments ?? part.args ?? {};
						turnTrace.toolCalls.push({ id: id ? String(id) : undefined, name, args });
					}
				}
				if (session && effortDialOutdated(session)) send({ type: "effort", ...roomEffortStatusPayload(persistentAgentIdForSession, persistentConversationId, session) });
				const u = msg.usage;
				// A scheduled answer's spend goes on the run's own usage row, never a chat row.
				if (scheduledTurn) scheduledTurn.usage = addMessageUsage(scheduledTurn.usage, msg);
				if (u && !answerlessCallMovedNothing(msg)) {
					const currentModel = (session as any)?.model;
					const modelLabel = currentModel ? webChatModelLabel(currentModel.provider, currentModel) : undefined;
					if (!scheduledTurn) recordAnswerUsage(msg, "chat", currentModel);
					sendTurnFrame({ type: "usage_turn", agent: activeOwner, model: msg.model, modelProvider: msg.provider, modelLabel, input: u.input ?? 0, output: u.output ?? 0, cacheRead: u.cacheRead ?? 0, cacheWrite: u.cacheWrite ?? 0, cost: u.cost?.total ?? 0, paid: paidPerUse(currentModel?.provider ?? msg.provider), totalTokens: u.totalTokens ?? 0, contextTokens: u.contextTokens ?? null, contextHealth: contextHealthForSession(session) });
				}
			}
			if (event.type === "message_end" && (event as any).message?.role === "toolResult") {
				const msg = (event as any).message;
				turnSteps.note(msg);
				const toolCallId = msg.toolCallId ? String(msg.toolCallId) : "";
				const name = String(msg.toolName ?? (toolCallId ? turnTrace.toolNameById.get(toolCallId) : undefined) ?? "tool");
				turnTrace.sawToolResult = true;
				turnTrace.answeredLastResult = false;
				if (isRetrievalTool(name)) turnTrace.usedRetrievalTools = true;
				const resultText = textFromParts(msg.content);
				turnTrace.toolResults.push({ name, text: resultText, isError: !!msg.isError });
			}
		});
	};

	const maybeAutoSummarizeToolTurn = async () => {
		// The recovery is a fresh paid turn, and a stopping server's exit would end it.
		if (!session || autoSummaryRunning || serverStopping()) return;
		const turnTerminalReason = activePersistentWebTurn?.terminalReason;
		if (turnTerminalReason && turnTerminalReason !== "completed") {
			app.log.info({ activeOwner, reason: "turn_not_completed", turnTerminalReason }, "tool-turn recovery skipped");
			return;
		}
		// A failed message does not end the turn as failed; asking the failing model again only fails again.
		if (([...session.messages].reverse().find((message) => message.role === "assistant") as { stopReason?: string } | undefined)?.stopReason === "error") {
			app.log.info({ activeOwner, reason: "last_message_failed" }, "tool-turn recovery skipped");
			return;
		}
		// Asked again, it would do what it was just kept from. Its first answer stands, with the page's line over it.
		if (putsWordsRight((session as any).sessionManager?.getBranch?.() ?? [])) return;
		if (!turnTrace.sawToolResult) {
			app.log.info({ activeOwner, reason: "no_tool_result" }, "tool-turn recovery skipped");
			return;
		}
		const calls = turnTrace.toolCalls.slice();
		const results = turnTrace.toolResults.slice();
		if (!calls.length && !results.length) {
			app.log.info({ activeOwner, reason: "no_calls_or_results" }, "tool-turn recovery skipped");
			return;
		}

		const usedRetrieval = turnTrace.usedRetrievalTools || calls.some((c) => isRetrievalTool(c.name)) || results.some((r) => isRetrievalTool(r.name));
		const finalAssistantText = turnTrace.finalAssistantText.trim();
		const needsRetrievalSynthesis = usedRetrieval && finalAssistantText.length < 80;
		// Any words after the last result, however short, are the answer: asked again for a thin one, models repeat it and it shows twice.
		if (turnTrace.answeredLastResult || (turnTrace.sawAssistantAfterToolResult && !needsRetrievalSynthesis)) {
			app.log.info({
				activeOwner,
				usedRetrieval,
				sawToolResult: turnTrace.sawToolResult,
				sawAssistantAfterToolResult: turnTrace.sawAssistantAfterToolResult,
				finalAssistantChars: finalAssistantText.length,
				reason: "answer_sufficient",
			}, "tool-turn recovery skipped");
			return;
		}

		app.log.info({
			activeOwner,
			usedRetrieval,
			sawToolResult: turnTrace.sawToolResult,
			sawAssistantAfterToolResult: turnTrace.sawAssistantAfterToolResult,
			finalAssistantChars: finalAssistantText.length,
			mode: needsRetrievalSynthesis ? "retrieval_synthesis" : "tool_summary",
		}, "tool-turn recovery triggered");
		streamTrace.note("tool_turn_recovery", {
			mode: needsRetrievalSynthesis ? "retrieval_synthesis" : "tool_summary",
			finalAssistantChars: finalAssistantText.length,
		});

		const lines = needsRetrievalSynthesis
			? [
				"[INTERNAL_RETRIEVAL_SYNTHESIS_REQUEST]",
				"The previous turn used retrieval tools but the user-facing answer was missing or too thin.",
				"Write the final answer now for the user.",
				"Rules:",
				"- Do not call any tools.",
				"- Do not mention this internal instruction.",
				"- Give a direct answer first.",
				"- Include key findings from the retrieved material.",
				"- Include uncertainty, gaps, or what was not found.",
				"- Include sources where available, using source/file names or paths from the retrieval results.",
				"- End with one useful next step.",
				"- Do not expose low-level command or runtime wording.",
				"",
				finalAssistantText ? `Thin answer already given: ${finalAssistantText}` : "Thin answer already given: (none)",
				"",
				"Retrieval calls:",
				...calls.filter((c) => isRetrievalTool(c.name)).map((c, i) => `${i + 1}. ${c.name} ${argPreview(c.args)}`),
				"",
				"Retrieval results:",
				...results.filter((r) => isRetrievalTool(r.name)).map((r, i) => `${i + 1}. ${r.name}${r.isError ? " (error)" : ""}: ${resultPreview(r.text)}`),
				"[/INTERNAL_RETRIEVAL_SYNTHESIS_REQUEST]",
			]
			: [
				"[INTERNAL_TOOL_SUMMARY_REQUEST]",
				"The previous turn used tools/commands but ended without a user-facing explanation.",
				"Write the missing final answer now.",
				"Rules:",
				"- Do not call any tools.",
				"- Do not mention this internal instruction.",
				"- Summarise what happened and what it means for the user in 2–6 concise bullets.",
				"- Cite source paths when relevant.",
				"- If the result was just an inventory/listing, explain the inventory, not every raw line.",
				...(leftUndone((session as any).sessionManager?.getBranch?.() ?? []) ? ["- The app knows that the last step in the browser sent nothing, so what it was for isn't done. Say so, whatever the results below seem to say."] : []),
				"",
				"Tools called:",
				...calls.map((c, i) => `${i + 1}. ${c.name} ${argPreview(c.args)}`),
				"",
				"Tool results:",
				...results.map((r, i) => `${i + 1}. ${r.name}${r.isError ? " (error)" : ""}: ${resultPreview(r.text)}`),
				"[/INTERNAL_TOOL_SUMMARY_REQUEST]",
			];

		autoSummaryRunning = true;
		resetTurnTrace();
		try {
			// The shortening that began after the answer is waited for: the runtime would begin a second one beside it.
			await summaryUnderWay(session.sessionId);
			// A Stop after the answer ended leaves it completed: its abort says so.
			if (turnWasStopped() || activePersistentWebTurn?.abortPromise || serverStopping()) return;
			// The request is the server's, not the person's: an edit after it goes to the person's message.
			markAppPrompt(session as any);
			await session!.prompt(lines.join("\n"), promptOptions());
		} finally {
			autoSummaryRunning = false;
			try { keepAppTurnFailure(session as any); } catch {}
		}
	};

	// In a shared room, the failed message the room offers back is its writer's to keep, to try again and to be offered, whatever
	// their role, and the owner's when it names nobody. A message still offered back is read where the conversation stepped back
	// from it; once kept, it is the newest again.
	const returnedPromptIsTheirs = (reader: typeof req): boolean => {
		if (!session || !isSharedServer()) return true;
		const writer = lastMessageAuthor(session as any, returnedPromptFrom(session as any));
		const me = authorOfPerson(pagePerson(reader));
		// No writer named: the owner's (roomRoleOf).
		return writer ? writer.person === me?.person && writer.space === me?.space : roomRoleOf(reader, persistentAgentIdForSession) === "owner";
	};
	// Whether this page's person wrote the conversation's newest message: on a shared server, whose an answer that has ended
	// is (mayStop). Not when the message names nobody, or no session can say.
	const wroteNewestMessage = (reader: typeof req): boolean => {
		const writer = session ? lastMessageAuthor(session as any) : undefined;
		const me = authorOfPerson(pagePerson(reader));
		return !!writer && !!me && writer.person === me.person && writer.space === me.space;
	};
	// The ready frame, the first page's and a joining page's alike. On a shared server it carries the conversation and its
	// pending transfers as the server holds them, which the page shows in place of the copy it read before its socket opened.
	// `reader`: the request of the page it goes to, whose person the conversation is shown to.
	// `running`: a running answer's messages (runningMessages), which stand over a copy a page saved under their ids.
	// The messages whose turns the room began lately, by their keys: a page lets go of its own copy of a send only for the
	// room's word that it took it, never for a bubble the page saved itself. On a shared server only the reader's own:
	// a message the conversation or the running answer names them the writer of, one of theirs in the line, or one their
	// held copy came from. Another person's ids are theirs. Read leniently: none when unreadable.
	const turnKeysTaken = (reader: typeof req, messages: readonly unknown[], line: readonly LineEntry[], held: readonly HeldMessage[]): string[] => {
		let keys: string[];
		try { keys = recentTurnKeys(persistentAgentIdForSession, persistentConversationId); } catch { return []; }
		if (!isSharedServer()) return keys;
		const who = authorOfPerson(pagePerson(reader));
		const own = new Set([
			...messages.flatMap((item) => ((item as ThreadItem | null)?.kind === "user" && sameAuthor(readMessageAuthor((item as ThreadItem).author), who) ? [String((item as ThreadItem).id)] : [])),
			...line.filter((entry) => sameAuthor(entry.author, who)).map((entry) => entry.id),
			...held.flatMap((message) => (message.from ? [message.id, message.from] : [message.id])),
		]);
		return keys.filter((key) => own.has(key));
	};
	// `consult`: the reader's consult held in this conversation, running or ended, which their card shows again.
	const readyFrame = (open: { notEditable?: string; waiting: readonly WaitingMessage[]; reattaching: boolean; items: unknown[] | undefined; running?: readonly ThreadItem[]; pendingHandoffs: unknown; joined?: unknown[]; consult: HeldConsult | undefined }, reader: typeof req) => {
		const taken = readTakenSteers(persistentAgentIdForSession, persistentConversationId);
		const line = isSharedServer() ? readLine(persistentAgentIdForSession, persistentConversationId) : [];
		const held = heldShownTo(reader, persistentAgentIdForSession, readHeldMessages(persistentAgentIdForSession, persistentConversationId));
		return { type: "ready", persona, agent: persistentAgentIdForSession, persistentAgentId: persistentAgentIdForSession, conversationId: persistentConversationId, model: modelStatusPayload((session as any)?.model), contextHealth: initialContextHealthForSession(session), effort: roomEffortStatusPayload(persistentAgentIdForSession, persistentConversationId, session), ...(open.notEditable ? { notEditable: open.notEditable } : {}), waiting: waitingShownTo(reader, open.waiting), taken: [...taken.map((steer) => steer.id), ...begunInLineOf(reader, line), ...turnKeysTaken(reader, [...(open.items ?? []), ...(open.running ?? [])], line, held), ...sentOnAlready(), ...removedCopies()], withdrawn: taken.filter((steer) => steer.withdrawn).map((steer) => steer.id), reattaching: open.reattaching, held, takesMessages: !roomStillAnswers((session as any)?.sessionId), ...(isSharedServer() || open.reattaching ? {} : { beside: besideShown(answeringBeside(persistentAgentIdForSession, persistentConversationId), !!remoteDeviceForSession) }), ...(open.consult ? { consult: consultSnapshot(open.consult) } : {}), pendingTransfers: readConsultHandoffQueue(open.pendingHandoffs), ...(open.joined?.length ? { joined: open.joined } : {}), ...(isSharedServer() ? { items: itemsShownTo(reader, persistentAgentIdForSession, withRunningMessages(open.items ?? [], open.running ?? [])), line: lineShownTo(reader, persistentAgentIdForSession, line), forgets: roomForgets ?? null, forgetNotice: forgetNoticeFor(persistentAgentIdForSession, authorOfPerson(pagePerson(reader))) ?? null } : {}) };
	};
	try {
		await bindSession(true);
		// The page left while the session bound: bindSession ended it, and nothing is left to open. A page that joins
		// meanwhile (the first page's close begun, not yet taken in) is not let in: the room closes, and it opens the room again.
		if (!session) {
			roomSocket?.close();
			return;
		}
		// What a Forget could not erase yet goes as the room's host starts, the notes waiting for an answer with it.
		if (isSharedServer()) {
			try {
				eraseForgetCleanup(createPersistentAgentInstance(persistentAgentIdForSession).rootDir, persistentConversationId, await serverHooks().waitingNotes?.(persistentAgentIdForSession));
			} catch (error) {
				app.log.warn({ err: error }, "what a Forget left to erase could not be erased yet");
			}
		}
		// Before the ready, which then lists them.
		await takeBack();
		// A message left unanswered while the app was not running (it stopped mid-retry) goes back too.
		// A scheduled run that failed before its turns were marked is told by its item id.
		const threadAtOpen = getPersistentAgentThread(persistentAgentIdForSession, persistentConversationId);
		const threadItemsAtOpen = threadAtOpen?.items;
		// One an away limit stopped stays above under its line.
		const returnedAtOpen = (getPersistentAgentActiveTurnState(persistentAgentIdForSession, persistentConversationId).state === "idle" && !lastUserItemIsScheduledPrompt(threadItemsAtOpen) && !endsOnAwayLimitStop(threadItemsAtOpen) ? await stepBackFromFailedPrompt(session as any, { shown: lastShownUserText(threadItemsAtOpen) }) : undefined) ?? returnedPromptOf(session as any);
		// Held messages sent again that landed, or came back unsent after a cut, settled before the ready lists what is held,
		// and after a failure the cut left is stepped back: until then its try is on the path and would read as landed.
		settleResendingNow(false);
		// A new connection holds no messages of its own yet: what waits is the running answer's it steps back into.
		const reattachingTurn = claimedCookingTurn;
		// The newest message's bubble, when it cannot be edited: the page shows no pencil on it.
		const notEditable = notEditableMessageId(session as any, threadItemsAtOpen, !!returnedAtOpen || lastUserItemIsScheduledPrompt(threadItemsAtOpen));
		// Its words are held once giveBack is set, below; on a shared server the line's runner gives it to its sender.
		// The queue and the joined answers are read in the tick the consults' watch starts, so an answer that joins in between
		// is in the frame or in a frame after it.
		// A message saved before a kill took its answers in: they no longer wait.
		settleTransfers();
		const threadAtReady = getPersistentAgentThread(persistentAgentIdForSession, persistentConversationId);
		send(readyFrame({ notEditable, waiting: reattachingTurn?.waiting(connectionId) ?? [], reattaching: reattachingTurn !== null, items: threadItemsAtOpen, running: reattachingTurn?.messages() ?? [], pendingHandoffs: threadAtReady?.pendingHandoffs, joined: isSharedServer() ? [] : joinedConsultItems(threadAtReady?.items), consult: consultShownOn(persistentAgentIdForSession, persistentConversationId, firstPage) }, req));
		// A pause that began while the app was not running: its learn is asked from the clock's file, at once when overdue,
		// still once per pause.
		armPauseLearn(persistentAgentIdForSession, persistentConversationId);
		// The pages' consults (room-live-sessions.ts, heldConsults), watched from the ready frame's tick, so their words
		// since its snapshot are neither missed nor sent twice, until the connection closes; a consult outlives it.
		const unwatchConsults = watchConsults(persistentAgentIdForSession, persistentConversationId, (consult, frame) => sendSerialised(frame, (page) => (consultShownTo(consult, page) ? frame : undefined)));
		socket.on("close", unwatchConsults);
		if (socket.readyState !== socket.OPEN) unwatchConsults();
	} catch (e) {
		if (e instanceof PersistentAgentMemoryOverflowError || e instanceof RoomModelUnavailableError || (e as { code?: unknown })?.code === "provider_signed_out") {
			// Named so the client can stand its reconnect loop down: redialing
			// reaches the same memory and the same window, the same signed-out
			// provider, or the same model no longer offered.
			// A signed-out provider is named, so the room can dial again by
			// itself once that provider is signed in.
			const provider = (e as { provider?: unknown }).provider;
			// A key connection's state, so the page names the key without the sign-in list.
			const credentialKey = (e as { code?: unknown }).code === "provider_signed_out" && typeof provider === "string" ? credentialKeyOf("signed-out", provider) : undefined;
			// The person's held and not-sent messages come with it, as a ready would bring them: the room can't answer, but
			// they can still see, edit or remove what they sent.
			let held: HeldMessage[] = [];
			try { held = heldShownTo(req, persistentAgentIdForSession, readHeldMessages(persistentAgentIdForSession, persistentConversationId)); } catch {}
			send({ type: "error", code: (e as { code: string }).code, message: (e as Error).message, ...(typeof provider === "string" ? { provider } : {}), ...(credentialKey ? { credentialKey } : {}), ...(e instanceof RoomModelUnavailableError && e.model ? { model: e.model } : {}), ...(e instanceof RoomModelUnavailableError && e.reason === "damaged" ? { reason: e.reason } : {}), held });
		} else {
			send({ type: "error", message: `failed to create session: ${(e as Error).message}` });
		}
		socket.close();
		return;
	}

	/** Binds the session again, on the file the conversation's record names now, or joins the bind under way; its failure is reported once, here. */
	const startSessionRebind = (): Promise<void> => {
		if (!workspaceRebindInFlight) {
			const rebind = (async () => {
				const ending = session;
				session = null;
				linkedRebindOwed = false;
				if (!sessionDisposed) {
					sessionDisposed = true;
					// Waited for before the next binds: its end lets go of what the model's provider keeps for this conversation, which the next one shares.
					await endRoomSession(ending as any);
				}
				await bindSession();
				sendMovedAtBind();
			})();
			workspaceRebindInFlight = rebind;
			rebind.catch(reportRebindRefusal).finally(() => {
				if (workspaceRebindInFlight === rebind) workspaceRebindInFlight = null;
			});
		}
		return workspaceRebindInFlight;
	};

	// This session's agent session was bound while (or right after)
	// an adopted turn was writing to the room's session history, so its context
	// predates the turn's landing. Rebuild it through the same single-rebind
	// gate workspace changes use: frames arriving mid-rebind await it, and the
	// next prompt retries if the rebuild failed.
	// A rebind that fails on the memory guard must reach the client with its
	// code: swallowing it leaves a silently dead room, and the generic
	// "failed to apply" wrapper hides the only sentence that names the exit.
	// `refused`: the message the refusal is for, named by its id to its own sender's page only, which shows it not sent.
	const reportRebindRefusal = (error: unknown, refused?: { id: string; page?: RoomPage }): void => {
		if (!(error instanceof PersistentAgentMemoryOverflowError) && !(error instanceof RoomModelUnavailableError)) {
			// Other rebind failures are retried on the next prompt rather than
			// surfaced to the client; leave a trace so they at least reach the
			// operator log instead of vanishing.
			app.log.warn({ err: error }, "persistent room rebind failed");
			return;
		}
		// A message waiting on this bind says it itself, by its id, once the bind's failure reaches it.
		if (!refused && messageWaitsOnRebind) return;
		const refusal = { type: "error", code: error.code, message: error.message, ...(error instanceof RoomModelUnavailableError ? { provider: error.provider, ...(error.model ? { model: error.model } : {}), ...(error.reason === "damaged" ? { reason: error.reason } : {}) } : {}) };
		const named = refused ? { ...refusal, id: refused.id } : refusal;
		if (roomSocket) {
			const text = JSON.stringify(refusal);
			const namedText = JSON.stringify(named);
			turnFrameCoalescer.flush();
			sendSerialised(text, (page) => (refused?.page && page === refused.page ? namedText : text));
		} else send(named);
		try { socket.close(); } catch {}
	};

	const scheduleAdoptedSessionRebind = (): void => {
		const rebind = (async () => {
			const ending = session;
			session = null;
			if (!sessionDisposed) {
				sessionDisposed = true;
				// Waited for before the next binds: its end lets go of what the model's provider keeps for this conversation, which the next one shares.
				await endRoomSession(ending as any);
			}
			await bindSession();
			sendMovedAtBind();
		})();
		workspaceRebindInFlight = rebind;
		// The adopted answer has ended and the session is bound again: the line goes on behind it.
		void rebind.catch(reportRebindRefusal).finally(() => {
			if (workspaceRebindInFlight === rebind) workspaceRebindInFlight = null;
		}).then(() => {
			if (session) resumeLine(true);
		});
	};

	// Test-only (EXXPERTS_TEST_INTROSPECTION=1, same spirit as the away limits'
	// env overrides): widen the claim-to-adopt window deterministically so the
	// settle-during-bind branch and its lock ordering can be pinned by tests
	// instead of relying on timing luck.
	if (process.env.EXXPERTS_TEST_INTROSPECTION === "1") {
		const testBindDelayMs = Number(params.get("testBindDelayMs") ?? "") || 0;
		if (testBindDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, Math.min(testBindDelayMs, 10_000)));
	}
	// Test-only, likewise: holds a message between its arrival and its turn's
	// start, as a settings rebind before the turn does, so a page save landing
	// in that window can be pinned by tests.
	const testPromptStartDelayMs = process.env.EXXPERTS_TEST_INTROSPECTION === "1" ? Math.min(Number(params.get("testPromptStartDelayMs") ?? "") || 0, 10_000) : 0;

	// Stepping back into a room: adopt the cooking turn this
	// connection claimed at connect. Adopt + snapshot + replay run in ONE
	// synchronous block, so no frame can slip between the replayed snapshot
	// and the live sink: the seam is gapless and duplicate-free by
	// construction. If the turn settled while this session was binding, the
	// record already ends with the turn's terminal frames and the replay
	// carries the answer to its end, from a message on when the record
	// restarted (turn_reattach's fromMessage says so); the landing was written
	// exactly once by the settle path either way.
	if (claimedCookingTurn) {
		const cooking = claimedCookingTurn;
		if (cooking.claimantConnectionId !== connectionId) {
			// A newer connection took the claim while this one was binding. The
			// claim-time displacement hook already told this client and closed
			// the socket; finish the story here too (belt for any path where
			// the hook could not run) instead of proceeding as a silent
			// lock-less session during a cooking turn.
			claimedCookingTurn = null;
			send({ type: "error", code: "room_displaced", message: "This room is now open in another window." });
			try { socket.close(); } catch {}
			return;
		} else if (!clientFollowsRecord && cooking.record() !== "whole") {
			// The record passed the limit between the claim and this adopt
			// (narrow window), still cooking OR already settled, and this page
			// can't follow a record that may start at a message: its persist
			// could overwrite the landed answer with a partial view. It gets
			// the honest bounce, late but safe; the landing carries the whole
			// answer and reopening finds it. The close handler does the right
			// thing either way: a cooking turn re-detaches (this connection is
			// the claimant) keeping the lock held until the settle releases
			// it, a settled one releases now.
			send({ type: "error", code: "room_cooking", message: "This room is currently finishing a response in the background. The answer is saved into the conversation when it is done; open the room again then." });
			try { socket.close(); } catch {}
			return;
		} else {
			const adopted = !cooking.settled && cooking.adopt(connectionId, sendSerialised, {
				onSettled: () => {
					// The adopted turn landed while this session watched: release
					// the handle (its closure, buffer included, becomes
					// collectable) and rebuild the session against the landed
					// history before the next prompt.
					claimedCookingTurn = null;
					try { scheduleAdoptedSessionRebind(); } catch (error) { app.log.warn({ err: error }, "adopted-turn session rebind failed to schedule"); }
				},
				onDisplaced: (onPhone) => {
					// A newer connection took the turn over: this session stops
					// receiving frames, so it must not sit busy on a spinner that
					// will never resolve. The error frame lands the partial and
					// clears the client's busy state; Stop authority moved with
					// the claim.
					claimedCookingTurn = null;
					send(displacedFrame(onPhone, !!remoteDeviceForSession));
				},
			});
			let reattachAnchorItemId = cooking.anchorItemId;
			try { reattachAnchorItemId = earlierTurnsAnchorItemId(getPersistentAgentThread(persistentAgentIdForSession, persistentConversationId)?.items ?? [], cooking.anchorItemId, cooking.earlierPromptsAfterAnchor); } catch {}
			send({ type: "turn_reattach", turnId: cooking.turnId, conversationId: persistentConversationId, settled: !adopted, ...(cooking.promptId !== undefined ? { promptId: cooking.promptId, promptFiles: cooking.promptFiles ?? [], promptCall: cooking.promptCall, userText: cooking.userText, ...quotesField(persistentAgentIdForSession, cooking.promptId) } : cooking.userText ? { userText: cooking.userText } : {}), ...(reattachAnchorItemId !== undefined ? { anchorItemId: reattachAnchorItemId } : {}), ...(typeof cooking.startedAt === "number" ? { startedAt: cooking.startedAt } : {}), ...(cooking.record() === "from-message" ? { fromMessage: true } : {}), now: Date.now(), waiting: adopted ? waitingShownTo(req, cooking.waiting(connectionId)) : [] });
			for (const frame of cooking.bufferedTurnFrames()) sendSerialised(frame);
			// Close the replay window before any live frame can follow (this
			// whole block is synchronous, so the agent cannot interleave): the
			// client renders everything between turn_reattach and this marker
			// instantly instead of re-animating the caught-up text at reading
			// pace, and only post-seam live tokens reveal paced.
			send({ type: "turn_reattach_replay_done", turnId: cooking.turnId, ...(adopted ? { questionsNext: true } : {}) });
			const senders = sendersFrame(persistentAgentIdForSession, cooking.authors());
			if (senders) send(senders(req));
			if (adopted) {
				// After the replay window, so a question asked again shows as a live card.
				try { cooking.attachQuestions(connectionId, !remoteReadOnlySession, remoteDeviceForSession ? "phone" : "computer"); }
				finally { send({ type: "turn_reattach_questions_done", turnId: cooking.turnId }); }
				app.log.info({ agentId: persistentAgentIdForSession, turnId: cooking.turnId }, "session stepped back into a cooking turn; replayed the stream so far");
			} else {
				// The landing beat this bind: the frames above carried the whole
				// stream to its end, and the settle path recorded the unseen
				// marker before it knew anyone was watching. Clear it again (this
				// session just watched the answer land), and rebuild the session
				// against the landed history.
				claimedCookingTurn = null;
				// The settled replay above was the buffer's last possible use.
				cooking.releaseReplayBuffer();
				// Bind-scoped: this session watched THIS conversation's answer
				// land, if its page is in view; a still-unseen scheduled answer
				// in another thread keeps its badge.
				if (bindIsSeen) try { clearPersistentAgentUnseenLandedAnswerForBind(persistentAgentIdForSession, persistentConversationId); } catch {}
				scheduleAdoptedSessionRebind();
				app.log.info({ agentId: persistentAgentIdForSession, turnId: cooking.turnId }, "cooking turn settled while the session was binding; replayed the finished stream");
			}
		}
	}

	// Rung 2 (assets contract §2): the connection inherits what the ledger knows
	// about this ROOM — tasks are room-scoped (option 4) and Memento/checkpoint
	// mint a new conversationId, so filtering to the current conversation would
	// silently drop endings from earlier threads. Best-effort — a ledger problem
	// must not block the session.
	try {
		const ledgerRows = listTaskLedgerRecords(persistentAgentIdForSession);
		// Away-notice honesty: terminal rows the client was never told about.
		// Stamp ONLY on confirmed delivery — a socket that died during connect
		// setup must not permanently consume the notice.
		const away = selectTaskLedgerAwayNotices(ledgerRows, 5);
		if (away.allTaskIds.length > 0) {
			const delivered = sendChecked({
				type: "task_away_notice",
				// A refused overwrite that happened while the tab was closed reaches
				// the user ONLY here (taste pass): task frames never replay, so
				// without the conflicts on this notice the user would just find an
				// unexplained collision-named file in Attachments.
				notices: away.notices.map((row) => ({ taskId: row.taskId, title: row.title, outcome: row.outcome, endedAt: row.endedAt ?? null, ...(row.reviseConflicts?.length ? { reviseConflicts: row.reviseConflicts } : {}) })),
				moreCount: away.moreCount,
			});
			if (delivered) markTaskLedgerRecordsAwayNoticed(persistentAgentIdForSession, away.allTaskIds);
		}
	} catch (e) {
		app.log.warn({ err: (e as Error).message }, "task ledger connect reconcile failed");
	}

	// Every page on the room is shown the waiting line as it is now, each in its reader's words (lineShownTo).
	const tellLine = () => {
		if (!roomSocket) return;
		try {
			const line = readLine(persistentAgentIdForSession, persistentConversationId);
			roomSocket.sendEach((page) => JSON.stringify({ type: "line", entries: lineShownTo(page.req, persistentAgentIdForSession, line) }));
		} catch {}
	};
	// The people who may not use the room now (removed, left, switched off): their waiting messages become their held
	// messages, and every page is shown the line without them, a move that failed too (lineShownTo hides them, and the
	// next settle tries again), which then throws. One claimed for its start asks again before it begins. Synchronous, so
	// a caller that gives a role back next finds none of theirs in the line.
	const holdLineOfThoseAway = (): void => {
		let changed: boolean;
		try {
			changed = holdWaitingOfThoseAway(persistentAgentIdForSession, persistentConversationId);
		} catch (error) {
			tellLine();
			throw error;
		}
		if (changed) { tellLine(); tellHeld(); }
	};
	// A person's Stop: their messages waiting their turn are held for them, before the stopped answer ends and the line goes on.
	const holdLineOfPerson = (who: MessageAuthor) => {
		let moved = false;
		try { moved = holdWaitingOf(persistentAgentIdForSession, persistentConversationId, who); } catch (error) { app.log.warn({ err: error }, "holding a stopper's waiting messages failed"); }
		if (moved) { tellLine(); tellHeld(); }
	};
	// Every page on the room lists what is held now: its own person's messages only (heldShownTo); on the desktop its one
	// page, the one watching this turn (a reload while it ran adopted it), after the turn's own frames. `unkept`: ids a
	// hold whose write threw named not kept, left out whatever that write left on the disk.
	const tellHeld = (unkept: readonly string[] = []) => {
		try {
			const held = readHeldMessages(persistentAgentIdForSession, persistentConversationId).filter((message) => !unkept.includes(message.id));
			if (roomSocket) roomSocket.sendEach((page) => JSON.stringify({ type: "held_changed", held: heldShownTo(page.req, persistentAgentIdForSession, held) }));
			else {
				sendToWatcher({ type: "held_changed", held: heldShownTo(req, persistentAgentIdForSession, held) });
				tellHeldBeside(persistentAgentIdForSession, persistentConversationId, connectionId);
			}
		} catch {}
	};

	// `from`: the page that sent the message, on a room socket; its own answers go to it alone, and it is judged by its
	// own request. Without one, this connection's.
	// `fromSchedule`: a due schedule's prompt the host runs (runScheduledAnswer), never a frame; what would answer a sender is kept on it.
	// `held`: what the frame leaves for its end, whether it asked for an answer (receiveSocketMessage).
	// `fromLine`: a waiting message of the line the host answers as its sender (resumeLine), never a frame; what would answer a
	// sender is kept on it, as for a schedule.
	const handleSocketMessage = async (raw: Buffer, from: RoomPage | undefined, fromSchedule: ScheduledTurn | undefined, answerKey: string, held: HeldHandBack, fromLine?: LineTurn) => {
		let msg: any;
		try { msg = JSON.parse(raw.toString()); } catch { return; }
		// JSON that is no frame, a bare null for one, is nobody's message either.
		if (!msg || typeof msg !== "object") return;
		// A viewing-only device's socket is observe-only: every frame but what looking needs is dropped here, before anything
		// of it is kept or handed on (the early listener attached at connection start already answered it with the refusal
		// frame). A new frame type is dropped too until it is named as looking.
		if (remoteReadOnlySession && !LOOKING_FRAMES.includes(msg.type)) return;
		held.askedForAnswer = msg.type === "prompt" || msg.type === "continue";
		// The held messages a page's message is sent in place of (`sendsOn`) go only once its words are kept elsewhere: in the
		// turn's running record or the waiting line, or in the conversation once its turn has run; each as the page's own
		// Remove of it would. Refused, its words are held under its own id in their place, in one write (keepRefusedInPlace).
		// A server stopped before either keeps them.
		const sentInPlaceOf: string[] = msg?.type === "prompt" && !fromSchedule && !fromLine && Array.isArray(msg.sendsOn) ? msg.sendsOn.filter((id: unknown): id is string => typeof id === "string" && id.length <= 128).slice(0, MAX_HELD_MESSAGES) : [];
		if (sentInPlaceOf.length) {
			let gone = false;
			held.letHeldGo = () => {
				if (gone) return;
				gone = true;
				if (held.refused && !held.began) return keepRefusedInPlace(held.refused.waits);
				for (const id of sentInPlaceOf) void receiveSocketMessage(Buffer.from(JSON.stringify({ type: "held_drop", id, as: msg.id })), from);
			};
		}
		streamTrace.frameIn(msg);
		const fromReq = from?.req ?? req;
		const replyFrame = fromSchedule || fromLine
			? (frame: any) => {
				if (frame?.type === "error") (fromSchedule ?? fromLine)!.refused ??= { code: String(frame.code ?? "refused"), message: String(frame.message ?? "") };
			}
			: from
			? (frame: unknown) => {
				turnFrameCoalescer.flush();
				streamTrace.frameOut(frame);
				try { from.socket.send(JSON.stringify(frame)); } catch {}
			}
			: send;
		// A refusal of a message sent in place of held messages, by its id, decides what becomes of them (letHeldGo): only once
		// its id is known to be the writer's own (`idChecked`); one refused before that leaves them as they were.
		let idChecked = false;
		const reply = (frame: any): void => {
			if (idChecked && sentInPlaceOf.length && typeof msg.id === "string" && frame?.id === msg.id && (frame.type === "error" || frame.type === "line_refused")) held.refused = { waits: frame.next === true || frame.scheduledAnswer === true };
			replyFrame(frame);
		};
		// The refused message's words, held under its id in place of the writer's own held messages it was sent in place of:
		// waiting, as its page keeps it, or not sent. A running-turn record that still names one of them lets it go first, as a
		// Remove does; one that can't be rewritten, or a write that fails, keeps them all as they were.
		const keepRefusedInPlace = (waits: boolean): void => {
			if (typeof msg.id !== "string" || !msg.id) return;
			const writer = authorOfPerson(from ? pagePerson(from.req) : undefined);
			// Never under an id that is someone else's or of the server's own form, whichever refusal brought it here.
			if (idTakenFrom(msg.id, writer, heldTheirsAt(msg.id, fromReq)) || isServerItemId(msg.id)) return;
			try {
				const copies = readHeldMessages(persistentAgentIdForSession, persistentConversationId).filter((message) => sentInPlaceOf.includes(message.id) && !message.resending && heldIsTheirs(fromReq, persistentAgentIdForSession)(message));
				if (copies.length === 0) return;
				for (const copy of copies) {
					const author = copy.author;
					if (author) withdrawUntakenOf(persistentAgentIdForSession, persistentConversationId, (message) => message.id === copy.id && message.author.person === author.person && message.author.space === author.space);
				}
				const shown = readShownPrompt(msg.shown);
				const files = (shown?.files ?? []).map((file) => file.name);
				holdRefusedInPlaceOf(persistentAgentIdForSession, persistentConversationId, { id: msg.id, text: shown?.text ?? String(msg.text ?? ""), ...(writer ? { author: writer } : {}), ...(waits ? {} : { notSent: true as const }), ...(files.length ? { files } : {}), memoryOff: msg.memoryOff === true }, copies);
			} catch (error) {
				app.log.warn({ err: error }, "a refused message could not be held in place of the held messages it was sent for; they stay held");
			}
			tellHeld();
		};
		if (retired) return;
		// Asked as the message arrives, and again once a message or a consult has waited for an answer to wind down: the person
		// can lose the room, or the role the message needs, meanwhile.
		const refusedNow = (): boolean => !fromSchedule && !fromLine && serverHooks().frameRefusal?.(fromReq, persistentAgentIdForSession, msg, (from?.socket ?? socket) as Parameters<NonNullable<ReturnType<typeof serverHooks>["frameRefusal"]>>[3]) === true;
		if (refusedNow()) return;
		if ((msg.type === "prompt" || msg.type === "continue") && !fromSchedule && !fromLine) stopsBeforeStart.set(answerKey, { from });
		// On a shared server an answer is stopped by the person it is for, the owner and editors: a member's Stop of an
		// answer that isn't theirs, a schedule's run included, is refused as the marks refuse a message, and the answer runs
		// on (roomRoleOf). An answer that has ended is cut where it shows on the same terms: a member's only when they wrote
		// the conversation's newest message, which started it. A Stop that goes on is noted on the turn, so the line after
		// it says who stopped it.
		const mayStop = (): boolean => {
			const running = claimedCookingTurn ?? activePersistentWebTurn;
			const asker = running?.asker;
			if (from && roomRoleOf(from.req, persistentAgentIdForSession) === "member" && !(running ? !!asker && answersFor(from, asker) : wroteNewestMessage(from.req))) {
				reply({ type: "frame_refused", code: "not_your_answer", message: NOT_YOUR_ANSWER, refused: msg.type, ...(typeof msg.id === "string" ? { id: msg.id } : {}) });
				return false;
			}
			const stopper = stopperOf();
			if (stopper && activePersistentWebTurn) activePersistentWebTurn.stoppedBy = stopper;
			return true;
		};
		// Who stops, on a shared server: noted on this connection's turn, and handed to an answer it took over (cooking.stop).
		// The asker cutting their own answer for their own next message (Send now) stops nobody's answer, so names nobody, as
		// a cut for a next message does (steer_cut).
		const stopperOf = (): MessageAuthor | undefined => {
			if (!from || !isSharedServer()) return undefined;
			const asker = (claimedCookingTurn ?? activePersistentWebTurn)?.asker;
			if (msg.type === "abort" && msg.forNext === true && asker && answersFor(from, asker)) return undefined;
			return authorOfPerson(pagePerson(from.req));
		};
		// A failed message is its writer's to keep and to try again (returnedPromptIsTheirs): true for anyone else's page.
		const notTheWriter = (): boolean => !!from && !returnedPromptIsTheirs(from.req);
		// A held message a page sends on goes under its own id, and only from its writer's page; once taken it leaves the list.
		const heldOne = !fromLine && (msg.type === "prompt" || msg.type === "steer") && typeof msg.id === "string" && msg.edit === undefined ? heldToSendOn(msg.id) : undefined;
		if (heldOne && !heldIsTheirs(fromReq, persistentAgentIdForSession)(heldOne)) {
			reply(msg.type === "steer" ? { type: "steer_refused", id: heldOne.id } : { type: "held_changed", held: heldShownTo(fromReq, persistentAgentIdForSession, readHeldMessages(persistentAgentIdForSession, persistentConversationId)) });
			return;
		}
		// An edit of a held message goes as a new message: the held one it replaces leaves once the room takes it (heldSentOn).
		const replaced = !fromLine && !heldOne && typeof msg.replacesHeld === "string" ? heldToSendOn(msg.replacesHeld) : undefined;
		if (replaced && !heldIsTheirs(fromReq, persistentAgentIdForSession)(replaced)) return;
		// The writer's held copies this message stands for as it arrives, its own sent on and those it is sent in place of,
		// each still unsent: asked again right before its turn starts.
		const copiesAtArrival = heldOne || sentInPlaceOf.length ? readHeldMessages(persistentAgentIdForSession, persistentConversationId).filter((message) => (message.id === heldOne?.id || sentInPlaceOf.includes(message.id)) && heldIsTheirs(fromReq, persistentAgentIdForSession)(message) && !!heldToSendOn(message.id)) : [];
		// The writer's held copies this message stands for, its own sent on and those it is sent in place of (`sendsOn`), are
		// read before any goes: sent with Memory off in any of them, it goes with Memory off (offWins). Read as it arrives,
		// and again as its turn starts, after every wait: another window may mark one off meanwhile. An edit's replaced one
		// is not among them: the edit is the person's new send.
		const takeHeldMarks = (): void => {
			if (!heldOne && !sentInPlaceOf.length) return;
			const standsFor = readHeldMessages(persistentAgentIdForSession, persistentConversationId).filter((message) => (message.id === heldOne?.id || sentInPlaceOf.includes(message.id)) && heldIsTheirs(fromReq, persistentAgentIdForSession)(message));
			msg.memoryOff = offWins({ memoryOff: msg.memoryOff === true }, ...standsFor);
		};
		takeHeldMarks();
		// What a message stood for went from another window first: the pages list the held messages as they are now, and its
		// sender's page ends its send without a word (HELD_SENT_ELSEWHERE_CODE). Never a refusal that holds its words.
		const refuseSentElsewhere = (): void => {
			reply({ type: "held_changed", held: heldShownTo(fromReq, persistentAgentIdForSession, readHeldMessages(persistentAgentIdForSession, persistentConversationId)) });
			if (typeof msg.id !== "string") return;
			// A copy that went in another message, or that the person removed, is not the message this page shows under its id:
			// kept, the words would stand in the conversation twice, or once with no answer.
			const copy = readTakenCopies(persistentAgentIdForSession, persistentConversationId).find((known) => known.id === msg.id);
			const itself = msg.sendOn === true && (isSharedServer() || !copy || copy.as === msg.id);
			replyFrame({ type: "error", code: HELD_SENT_ELSEWHERE_CODE, id: msg.id, ...(itself ? { sentOn: true } : {}) });
		};
		// A held message sent on that is held no more went from another window first: it is never sent twice.
		if (!fromLine && !heldOne && msg.sendOn === true && (msg.type === "prompt" || msg.type === "steer") && typeof msg.id === "string") {
			if (msg.type === "steer") reply({ type: "steer_refused", id: msg.id, reason: "sent" });
			else refuseSentElsewhere();
			return;
		}
		// A page keeps a copy here of a message it still waits to send, and every window lists that copy: sent on from one of
		// them, or removed there, the message goes no second time when its own page's turn to send it comes.
		if (!fromLine && !heldOne && !isSharedServer() && msg.type === "steer" && typeof msg.id === "string" && (sentOnAlready().has(msg.id) || removedCopies().includes(msg.id))) {
			reply({ type: "steer_refused", id: msg.id, reason: "sent" });
			return;
		}
		// Answered on a full disk, a message and its answer would show here and be gone at the next look: it isn't taken,
		// before anything of it is kept or its held copy goes. One already being answered lands once there is room (owedLanding).
		if (!fromLine && (msg.type === "prompt" || msg.type === "steer" || msg.type === "continue")) {
			landOwed();
			if (noRoomForMessage()) {
				reply(msg.type === "steer" ? { type: "steer_refused", id: msg.id, reason: DISK_FULL_CODE, message: messageNotSentWords() } : messageNotSentFrame(msg.id));
				return;
			}
		}
		// A new message enters under the held words' bound (newMessageRefusal), the held messages it goes in place of counted
		// as gone; an edit under its length alone. Refused by its id: its page shows it not sent.
		// Writing to the room gives it the browser back: "done", or a question about the page they opened. Not while they show it something, nor a page they took from it at work.
		if (!fromLine && !fromSchedule && (msg.type === "prompt" || msg.type === "steer")) noteWritersZone(persistentAgentIdForSession, msg.timeZone);
		if (!fromLine && !fromSchedule && (msg.type === "prompt" || msg.type === "steer")) openRoomBrowser(persistentAgentIdForSession)?.personWrote(Boolean(activePersistentWebTurn));
		if (!fromLine && !fromSchedule && !heldOne && (msg.type === "prompt" || msg.type === "steer") && typeof msg.id === "string") {
			const refusal = msg.edit === undefined ? newMessageRefusal(persistentAgentIdForSession, persistentConversationId, authorOfPerson(from ? pagePerson(from.req) : undefined), String(msg.text ?? ""), [...(replaced ? [replaced.id] : []), ...sentInPlaceOf]) : tooLongRefusal(String(msg.text ?? ""));
			if (refusal) {
				reply(msg.type === "steer" ? { type: "steer_refused", id: msg.id, reason: refusal } : { type: "error", code: refusal === "held-full" ? HELD_FULL_CODE : MESSAGE_TOO_LONG_CODE, message: refusal === "held-full" ? HELD_FULL_WORDS : MESSAGE_TOO_LONG_WORDS, id: msg.id });
				return;
			}
		}
		// The turn that just ended may still be giving its failed message back: held once, by the way it is on.
		if (!fromLine && msg.type === "prompt" && handingBack) await handingBack.catch(() => {});
		// A failed message whose words are held nowhere yet (its hold failed) is held before any new turn: the turn's start
		// would drop the step back its words are in. Still not held, the new message is refused, by its id.
		if (!fromLine && msg.type === "prompt" && session && returnedPromptOf(session as any)) {
			try { await giveBackOffered(); } catch (error) { app.log.warn({ err: error }, "a failed message could not be held for its sender"); }
			if (session && returnedPromptOf(session as any)) {
				reply({ type: "error", code: EARLIER_MESSAGE_KEPT_CODE, message: EARLIER_MESSAGE_KEPT_WORDS, ...(typeof msg.id === "string" ? { id: msg.id } : {}) });
				return;
			}
		}
		// A page's new message never goes under someone else's id or one of the server's form, before anything is kept.
		// A message to a running answer is judged by the id the steer is read with (readSteerRequest).
		const proposedId = msg.type === "steer" ? readSteerRequest(msg).id : (msg.type === "prompt" || msg.type === "continue") && typeof msg.id === "string" ? msg.id : undefined;
		if (from && proposedId && idTakenFrom(proposedId, authorOfPerson(pagePerson(from.req)), !!heldOne)) {
			reply(msg.type === "steer" ? { type: "steer_refused", id: proposedId } : { type: "error", code: ID_OF_SOMEONE_ELSE.code, message: ID_OF_SOMEONE_ELSE.error, id: proposedId });
			return;
		}
		idChecked = true;
		// What the message replies to, by its id, wherever it goes from here. A message whose quotes can't be kept goes without
		// them rather than not at all.
		const replies = fromLine || fromSchedule ? [] : msg.type === "hold" && Array.isArray(msg.messages) ? msg.messages : msg.type === "prompt" || msg.type === "steer" ? [msg] : [];
		for (const message of replies) try { keepReplyQuotes(persistentAgentIdForSession, persistentConversationId, message?.id, message?.quotes); } catch (error) { app.log.warn({ err: error }, "what a message replies to could not be kept"); }
		// A held message sent on leaves the held list once the room takes it (its turn starts, the answer or the line takes it),
		// and so does the one an edit of it replaces (`replacesHeld`). Refused, it stays held: its words never go back into
		// a box, and a page shows it held as before.
		const heldSentOn = () => {
			const gone = [heldOne?.id, replaced?.id].filter((id): id is string => !!id);
			if (gone.length === 0) return;
			// On a shared server it stays, marked and hidden with the links to its record's copies, until it is known to have
			// landed or comes back (settleResending); an edit's copy takes the edit's id, words and files, its former id kept.
			if (isSharedServer()) {
				const shown = readShownPrompt(msg.shown);
				try {
					if (heldOne) markResending(persistentAgentIdForSession, persistentConversationId, heldOne.id);
					if (replaced) markResending(persistentAgentIdForSession, persistentConversationId, replaced.id, { id: String(msg.id), text: shown ? shown.text : String(msg.text ?? ""), ...(shown?.files.length ? { files: shown.files.map((file) => file.name) } : {}) });
				} catch (error) { app.log.warn({ err: error }, "a held message sent again could not be marked; it stays held"); }
			} else try { takeHeldMessages(persistentAgentIdForSession, persistentConversationId, gone, typeof msg.id === "string" ? msg.id : undefined); } catch {}
			// Sent on under its own id, a message its page once took out of the conversation (shown not sent) lands again.
			if (heldOne) try { markSentOn(persistentAgentIdForSession, persistentConversationId, [heldOne.id]); } catch (error) { app.log.warn({ err: error }, "a message sent again could not be let back into the conversation"); }
			// The failure line that said where the message was is no longer true: it leaves the conversation, by the held id
			// (or the failed message's own) it is marked with, and a failure of this try draws a line of its own. After the held
			// drop, never before: a cut between the two leaves that line standing, never the message held twice or sent twice.
			// The frame goes through this conversation's own socket, so a private side's reaches only its person's pages.
			const marks = [heldOne, replaced].flatMap((message) => (message ? [message.id, ...(message.from ? [message.from] : [])] : []));
			try {
				const items = (getPersistentAgentThread(persistentAgentIdForSession, persistentConversationId)?.items ?? []) as ThreadItem[];
				const lines = items.flatMap((item) => (item.kind === "system" && typeof (item as { returnedId?: unknown }).returnedId === "string" && marks.includes((item as { returnedId: string }).returnedId) ? [String(item.id)] : []));
				if (lines.length) {
					removeEditedAwayItems(persistentAgentIdForSession, persistentConversationId, lines);
					const frame = { type: "lines_gone", ids: lines };
					if (roomSocket) roomSocket.send(JSON.stringify(frame));
					else sendToWatcher(frame);
				}
			} catch (error) {
				app.log.warn({ err: error }, "a failed message's line could not leave the conversation");
			}
			tellHeld();
			if (roomSocket) void takeBack(tellHeld);
		};
		// On a shared server a page's new message may wait in the room's line for an answer of its own (resumeLine): not an
		// edit, a Try again, a schedule's run or a message of the line itself.
		// Only where the edition can say whether a sender may still use the room: without it no waiting message could run.
		const mayJoinLine = (): boolean => isSharedServer() && !!serverHooks().personMayUseRoom && !!roomSocket && !!from && !fromSchedule && !fromLine && msg.type === "prompt" && msg.edit === undefined && typeof msg.id === "string";
		// It does when the answer running isn't its sender's own (a colleague's, or a schedule's run), or with no answer
		// running when messages wait already (first come, first served). One's own running answer comes first, whatever
		// waits: a message to it meets that answer, as on the desktop.
		const meetsLine = (): boolean => {
			if (!mayJoinLine()) return false;
			// One its page sent to the line (`line`) is the line's, even when the answer it met has ended meanwhile: it never
			// starts as a message that page doesn't show as sent.
			if (msg.line === true) return true;
			const running = (claimedCookingTurn && !claimedCookingTurn.settled ? claimedCookingTurn : null) ?? activePersistentWebTurn;
			if (running) return !(running.asker && answersFor(from!, running.asker));
			return lineMayHoldMessages(persistentAgentIdForSession, persistentConversationId);
		};
		// Puts the message at the line's end, as its sender's, in the same step as it checks the conversation is still the
		// room's open one (Remember and a new conversation refuse while the line holds a message, in one step too).
		const joinTheLine = (): void => {
			const author = authorOfPerson(pagePerson(from!.req));
			const text = String(msg.text ?? "");
			const refuse = (frame: Record<string, unknown>) => reply({ ...frame, id: msg.id });
			if (!author || !text.trim()) return refuse({ type: "error", code: "turn_running", message: ANSWER_RUNNING });
			if (getPersistentAgentRuntimeState(persistentAgentIdForSession).activeThreadId !== persistentConversationId) return refuse({ type: "error", code: "conversation_moved", message: conversationMovedError().message });
			const shown = readShownPrompt(msg.shown);
			const transfers = Array.isArray(msg.transfers) ? msg.transfers.filter((id: unknown): id is string => typeof id === "string" && !!id) : [];
			let joined: ReturnType<typeof joinLine>;
			try {
				joined = joinLine(persistentAgentIdForSession, persistentConversationId, { id: msg.id, text, ...(shown ? { shown } : {}), ...(transfers.length ? { transfers } : {}), author, at: Date.now(), memoryOff: msg.memoryOff === true });
			} catch (error) {
				app.log.warn({ err: error }, "putting a message in the waiting line failed");
				// The page shows the message not sent, as for any room that can't read or write its own files.
				return refuse({ type: "error", code: "room_files_unreadable", message: roomFilesUnreadableError(true).message });
			}
			if (joined !== "joined") return refuse({ type: "line_refused", reason: joined });
			heldSentOn();
			held.letHeldGo?.();
			reply({ type: "line_joined", id: msg.id });
			tellLine();
			// A new message is a change: a line paused by its head's refusal tries that head again.
			resumeLine(true);
		};
		// What a page sends starts the room's quiet spell again; an open page that sends nothing does not.
		if ((from || !isSharedServer()) && (msg.type === "prompt" || msg.type === "continue" || msg.type === "steer")) {
			roomActiveAt = Date.now();
			spokeLast = msg.voice === true;
		}
		// The page showed the notice that a Forget took words of its person's (room-held-words.ts): told, unless a newer
		// Forget is noted since.
		if (msg.type === "forget_notice_seen") {
			if (typeof msg.forget === "string") try { forgetNoticeSeen(persistentAgentIdForSession, authorOfPerson(pagePerson(fromReq)), msg.forget); } catch (error) { app.log.warn({ err: error }, "a Forget notice could not be marked shown"); }
			return;
		}
		if (msg.type === "still_here") return;
		// The page came into view on this conversation: it clears the "Response
		// ready" mark it loaded as it bound, for this conversation only; a
		// landing after the bind came from another window, which this page never
		// showed. Looking is no interaction, so a viewing-only device says it too.
		if (msg.type === "conversation_seen") {
			serverHooks().conversationSeen?.(fromReq, persistentAgentIdForSession, msg.upTo);
			try { roomOpenedAfterJobs(persistentAgentIdForSession); } catch {}
			if (unseenLandingAtBind) try { clearPersistentAgentUnseenLandedAnswerLoaded(persistentAgentIdForSession, persistentConversationId, unseenLandingAtBind); } catch {}
			// On a room's one session every landing in its conversation reached every page, so a page in view has seen it.
			if (roomSocket) try {
				const landed = getPersistentAgentUnseenLandedAnswer(persistentAgentIdForSession);
				if (landed) clearPersistentAgentUnseenLandedAnswerLoaded(persistentAgentIdForSession, persistentConversationId, landed);
			} catch {}
			return;
		}
		// Stop, pressed on a window that only shows another one's answer.
		if (msg.type === "stop_beside") {
			const running = isSharedServer() ? null : answeringBeside(persistentAgentIdForSession, persistentConversationId);
			if (running && running.connectionId !== connectionId) running.stop();
			return;
		}
		// A message's start anchor is the file's last item as it arrives,
		// before any rebind is awaited: the page saves the message itself about
		// half a second later, and a save that landed first would make the
		// message its own anchor and keep this turn's partial. A continued turn
		// adds no message, so its anchor is read when it starts, past whatever
		// the page saved meanwhile.
		let lastItemIdAtArrival: string | null | undefined;
		let earlierPromptsAtArrival = 0;
		// What this message asks of Learning, and where the switch went for it.
		let learningAsked: LearningAsk | undefined;
		let learningMoved: LearningAsk["turn"] | undefined;
		// The note after a server stop comes from the file too, before the page saves this message after the cut answer.
		let serverStopNoteAtArrival: AnswerNote | null = null;
		if (msg.type === "prompt") {
			// Whether the conversation is of the old format, from the same read; unknown when the record can't be read.
			let oldFormatAtArrival = false;
			try {
				const priorThread = getPersistentAgentThread(persistentAgentIdForSession, persistentConversationId);
				oldFormatAtArrival = priorThread?.runtime.kind === "transcript-recap-v1";
				const priorItems = priorThread?.items ?? [];
				lastItemIdAtArrival = lastThreadItemId(priorItems);
				earlierPromptsAtArrival = earlierPromptsAwaitingSave(priorItems, lastPromptTurnStart);
				const edited = readEditFrame(msg.edit);
				const replaced = edited ? replacedItemIds(priorItems, edited.replaces) : [];
				const at = replaced.length ? priorItems.findIndex((item: any) => String(item?.id ?? "") === replaced[0]) : -1;
				// An edited message gets the note a message typed in its place would get, from the items before the one it replaces:
				// a cut answer after that message goes with it, one before it stays the model's last answer once the edit steps back.
				serverStopNoteAtArrival = !edited ? serverStopNote(priorItems) : at >= 0 ? serverStopNote(priorItems.slice(0, at)) : null;
				// An edited message starts where the message it replaces started.
				if (at >= 0) {
					lastItemIdAtArrival = at > 0 ? String((priorItems[at - 1] as any)?.id ?? "") || null : null;
					earlierPromptsAtArrival = 0;
				}
			} catch {
				lastItemIdAtArrival = undefined;
			}
			// In a conversation of the old format, a message sent while off is marked as it arrives, before any wait: the page
			// saves its own copy meanwhile, which Remember would read after a stop before its turn starts. A Try again carries
			// its message's own decision, as its turn start decides it.
			if (oldFormatAtArrival) {
				const sentAgain = msg.again === true || typeof msg.again === "string";
				const atArrival = sentAgain ? carriedOnTurn(null, messageSentOff(persistentAgentIdForSession, persistentConversationId, readTurnKey(msg.again))) : turnAtSend(persistentAgentIdForSession, null, msg.memoryOff === true);
				try {
					noteOldTurnAtSend(persistentAgentIdForSession, persistentConversationId, readTurnKey(msg.id), lastItemIdAtArrival, String(msg.text ?? ""), atArrival);
				} catch (error) {
					app.log.warn({ err: error, roomId: persistentAgentIdForSession }, "a message sent while off could not be marked as it arrived");
					reply({ type: "error", code: "room_files_unreadable", message: roomFilesUnreadableError(undefined).message, ...(typeof msg.id === "string" ? { id: msg.id } : {}) });
					return;
				}
			}
		}
		// A turn this window adopted and that has not landed yet lands in the closure that runs it, after this arrival.
		const adoptedAtArrival = msg.type === "prompt" && claimedCookingTurn && !claimedCookingTurn.settled && claimedCookingTurn.claimantConnectionId === connectionId ? claimedCookingTurn : null;
		if (testPromptStartDelayMs > 0 && (msg.type === "prompt" || msg.type === "continue")) await new Promise((resolve) => setTimeout(resolve, testPromptStartDelayMs));
		if (msg.type === "ui_response") {
			// Only the asker's pages answer a question of their answer; another person's page is told whose it is, and nothing else happens.
			// A schedule's run is no one's answer: a card that acts under its account is that person's alone, whatever their role,
			// a lasting yes included; any other card is the owner's and editors', as its Stop is (mayStop).
			const running = claimedCookingTurn ?? activePersistentWebTurn;
			const asker = running?.asker;
			if (from && asker && !answersFor(from, asker)) {
				reply({ type: "ui_request_refused", id: msg.id, waitingFor: askedByOf(asker) });
				return;
			}
			const stand = from && running && !asker && running.account !== undefined ? (claimedCookingTurn ? claimedCookingTurn.cardStand : scheduledCardStandOf)(from, String(msg.id)) : undefined;
			if (stand === "the holder's" || stand === "declined") {
				reply(notYoursFrame(msg.id, running!.account!));
				return;
			}
			if (stand === "owner and editors'" || (from && running && !asker && running.account === undefined && roomRoleOf(from.req, persistentAgentIdForSession) === "member")) {
				reply({ type: "ui_request_refused", id: msg.id, waitingFor: OWNER_AND_EDITORS });
				return;
			}
			// A turn this connection took over asked the question, not this connection's own session.
			const answeredBy = remoteDeviceForSession ? "phone" : "computer";
			const lasting = !from || stand === "yes" || answersLast(from, persistentAgentIdForSession);
			if (claimedCookingTurn) claimedCookingTurn.answerQuestion(connectionId, msg.id, msg.value, answeredBy, lasting);
			else uiContext.resolveResponse(msg.id, msg.value, answeredBy, lasting);
			return;
		}
		// The ways back after the room's asks, at the computer only: each takes access away, or puts back what this connection took.
		if (msg.type === "room_folder_remove" || msg.type === "room_folder_restore" || msg.type === "room_commands_off") {
			if (remoteDeviceForSession || !roomAsksOffered(true)) return;
			if (msg.type === "room_folder_remove") {
				const folder = typeof msg.path === "string" ? msg.path : "";
				const access = folder !== "" ? removeAskedFolder(persistentAgentIdForSession, folder, answerFolders) : null;
				if (access) removedHere.set(folder, access);
				reply({ type: "room_folder_removed", path: folder, removed: access !== null });
			} else if (msg.type === "room_folder_restore") {
				// Undo puts back only a folder this connection removed, with the access it had: a path from the page alone adds nothing.
				const folder = typeof msg.path === "string" ? msg.path : "";
				const access = removedHere.get(folder);
				removedHere.delete(folder);
				if (access) addAlsoAllowedFolder(persistentAgentIdForSession, folder, access);
				reply({ type: "room_folder_restored", path: folder, restored: access !== undefined });
			} else {
				setRoomCommands(persistentAgentIdForSession, persistentConversationId, false);
				reply({ type: "room_commands_turned_off" });
			}
			return;
		}
		// A frame that lands while a workspace rebind is in flight waits for that
		// SAME rebind before touching `session`: the old session is disposed and
		// `session` is null for the whole window, so racing past here would drop
		// the frame or, before the null, run it on the disposed session.
		if (workspaceRebindInFlight) {
			// A Stop ends a pick getting the chat ready at once, since that pick is the rebind it would wait for.
			if (msg.type === "abort" && pickUnderWay) {
				if (!mayStop()) return;
				stopShorteningBeforeMessage();
			}
			try { await workspaceRebindInFlight; } catch {}
			// The sender may have lost the room, or their role in it, while it waited.
			if (refusedNow()) return;
		}
		// The composer's effort control, chosen between turns. Kept per
		// conversation: the choice is stored and every following turn in this
		// conversation inherits it, so this frame carries no turn of its own;
		// an explicit pick also becomes the room's default for new
		// conversations (recordConversationEffortChoice). An unknown level is ignored rather
		// than refused, and the echo tells the client what actually took hold
		// once the locked model's capability clamped it.
		//
		// Handled BEFORE the session guard below: storing a preference and
		// answering with it needs no session, and a connection sitting in the
		// window after a failed rebind (session null until the next prompt
		// retries) must still be able to record what the user picked.
		if (msg.type === "effort") {
			if (!isRoomEffortLevel(msg.level)) return;
			recordConversationEffortChoice(persistentAgentIdForSession, persistentConversationId, session, msg.level, msg.explicit === true);
			// A turn finishes under the rules it started with, the same principle
			// the live-settings rebind follows: a choice made while an answer is
			// being written is stored and applies from the next prompt, never
			// mid-answer where half the steps would think at a different depth.
			if (session && !activePersistentWebTurn && !autoSummaryRunning) applyRoomEffortToSession(session, msg.level);
			send({ type: "effort", ...roomEffortStatusPayload(persistentAgentIdForSession, persistentConversationId, session, msg.level) });
			return;
		}
		// Held messages need no session: they are the conversation's, on disk.
		if (msg.type === "hold" || msg.type === "held_drop") {
			// On a shared server, a hold whose write threw: a list read now may name what the failed write left, which a page
			// would then take for kept and never hold again, so the list sent for this hold leaves those ids out; its own page
			// keeps them as not sent. The desktop's one page keeps what it lists.
			let unkept: string[] = [];
			try {
				const writer = authorOfPerson(from ? pagePerson(from.req) : undefined);
				if (msg.type === "hold") {
					// An edit of the writer's own held message, held in its place (`replacesHeld`). A running-turn record that still
					// names that one lets it go first, as a Remove does; one that can't be rewritten keeps it, and the edit is held beside it.
					let replaced = typeof msg.replacesHeld === "string" ? heldToSendOn(msg.replacesHeld) : undefined;
					if (replaced && (replaced.resending || !heldIsTheirs(fromReq, persistentAgentIdForSession)(replaced))) replaced = undefined;
					const replacedAuthor = replaced?.author;
					if (replaced && replacedAuthor) {
						const id = replaced.id;
						try {
							withdrawUntakenOf(persistentAgentIdForSession, persistentConversationId, (message) => message.id === id && message.author.person === replacedAuthor.person && message.author.space === replacedAuthor.space);
						} catch (error) {
							app.log.warn({ err: error }, "an edited held message could not come out of a running-turn record; both are kept");
							replaced = undefined;
						}
					}
					const { into, fresh, theirs, refused, threw } = holdForPage(fromReq, writer, readHeldMessageList(msg.messages), false, replaced);
					if (threw && isSharedServer()) unkept = refused;
					for (const message of theirs) reply({ type: "frame_refused", code: ID_OF_SOMEONE_ELSE.code, message: ID_OF_SOMEONE_ELSE.error, refused: msg.type, id: message.id });
					// What the room could not keep is named back by id, so the page shows it as not sent, on that page only, never as held.
					const unheld = unheldAsShown(fresh.filter((message) => refused.includes(message.id)));
					let heldNow: HeldMessage[] = [];
					try { heldNow = heldShownTo(fromReq, persistentAgentIdForSession, readHeldMessages(persistentAgentIdForSession, into)); } catch {}
					heldNow = heldNow.filter((message) => !unkept.includes(message.id));
					if (unheld.length) reply({ type: "held_changed", held: heldNow, unheld });
				}
				else if (typeof msg.id === "string") {
					// Only its writer's page removes a held message (or takes it back into the box to edit). On a shared server that
					// ends it: noted, its record's copy erased, then it goes (endHeldCopies); one sent again is no page's to remove.
					const dropped = heldMessageOf(persistentAgentIdForSession, persistentConversationId, msg.id);
					if (dropped && !dropped.resending && heldIsTheirs(fromReq, persistentAgentIdForSession)(dropped)) {
						// A running-turn record that still names it would have the next settle hold it again: it comes out of that record first,
						// and a record that can't be rewritten refuses the Remove, on this page alone, with the held copy kept.
						const author = dropped.author;
						if (author) {
							try {
								withdrawUntakenOf(persistentAgentIdForSession, persistentConversationId, (message) => message.id === dropped.id && message.author.person === author.person && message.author.space === author.space);
							} catch (error) {
								app.log.warn({ err: error }, "removing a held message from a running-turn record failed");
								reply({ type: "frame_refused", code: "room_files_unreadable", message: roomFilesUnreadableError(true).message, refused: msg.type, id: msg.id });
								tellHeld();
								return;
							}
						}
						if (isSharedServer()) endHeldCopies(persistentAgentIdForSession, persistentConversationId, [msg.id], true, true);
						else takeHeldMessages(persistentAgentIdForSession, persistentConversationId, [msg.id], typeof msg.as === "string" ? msg.as : undefined);
					} else if (!dropped && writer && isSharedServer()) {
						// Not held, only named by an ended answer's record (a Stop whose hold failed): it is noted for a restore and comes
						// out of the record (endUntakenOf), or goes back to this page alone as not sent, so a later settle never holds
						// what its writer removed.
						const id = msg.id;
						const theirs = (message: UntakenMessage): boolean => message.id === id && message.author.person === writer.person && message.author.space === writer.space;
						let recorded: UntakenMessage | undefined;
						try {
							recorded = readRunningTurn(persistentAgentIdForSession, persistentConversationId)?.untaken?.find(theirs);
							endUntakenOf(persistentAgentIdForSession, persistentConversationId, theirs);
						} catch (error) {
							app.log.warn({ err: error }, "removing a message from a running-turn record failed");
							if (recorded) reply({ type: "held_changed", held: heldShownTo(fromReq, persistentAgentIdForSession, readHeldMessages(persistentAgentIdForSession, persistentConversationId)), unheld: unheldAsShown([recorded]) });
							else reply({ type: "frame_refused", code: "room_files_unreadable", message: roomFilesUnreadableError(true).message, refused: msg.type, id });
							return;
						}
					}
				}
			} catch (error) {
				app.log.warn({ err: error }, "changing the held messages failed");
			}
			tellHeld(unkept);
			if (msg.type === "held_drop" && roomSocket) void takeBack(tellHeld);
			return;
		}
		// A waiting message of the line changes only by its sender's page, and only until its answer begins: new words in
		// place (it keeps its place), or out of the line. Anyone else's, or one that began, is refused with nothing changed.
		if (msg.type === "line_edit" || msg.type === "line_withdraw") {
			if (!isSharedServer() || !roomSocket || typeof msg.id !== "string") return;
			const who = authorOfPerson(from ? pagePerson(from.req) : undefined);
			const shown = readShownPrompt(msg.shown);
			const change = msg.type === "line_withdraw" ? null : { text: String(msg.text ?? ""), ...(shown ? { shown } : {}) };
			let outcome: LineChange = "gone";
			try {
				// A held message sent again into the line, withdrawn by its writer before its turn: an ending. Its held copy is
				// noted, its record's copy erased and the copy gone first, all in this synchronous call with the entry's own change.
				const entry = change === null ? readLine(persistentAgentIdForSession, persistentConversationId).find((each) => each.id === msg.id) : undefined;
				if (entry && !entry.claimed && sameAuthor(entry.author, who) && resendingCopyOf(entry.id)) endHeldCopies(persistentAgentIdForSession, persistentConversationId, [entry.id]);
				// An edit of it is the copy's words too, so a Stop that holds it again finds the copy as it is now. Words the line
				// refuses change neither; shown words the copy can't keep change the entry only.
				const copyWords = change?.shown ? change.shown.text : change?.text;
				if (change && copyWords !== undefined && !lineChangeRefused(change) && !lineChangeRefused({ text: copyWords }) && resendingCopyOf(msg.id)) {
					const line = readLine(persistentAgentIdForSession, persistentConversationId).find((each) => each.id === msg.id);
					if (line && !line.claimed && sameAuthor(line.author, who)) markResending(persistentAgentIdForSession, persistentConversationId, msg.id, { id: msg.id, text: copyWords, ...(change.shown?.files.length ? { files: change.shown.files.map((file) => file.name) } : {}) });
				}
				outcome = changeLineEntry(persistentAgentIdForSession, persistentConversationId, msg.id, who, change);
			} catch (error) {
				app.log.warn({ err: error }, "changing a waiting message failed");
			}
			if (outcome !== "done") reply({ type: "line_refused", id: msg.id, reason: outcome });
			tellLine();
			return;
		}
		// Stop on a named part reaches the turn that wrote it, also from a window whose session is not bound yet.
		if (msg.type === "stop_reveal" && typeof msg.itemId === "string" && isAnswerPartId(msg.itemId)) {
			const shown = readShownChars(msg.shown);
			if (shown === undefined || !mayStop()) return;
			const cooking = claimedCookingTurn;
			if (cooking && !cooking.settled && cooking.claimantConnectionId === connectionId) cooking.stopRevealPart(connectionId, msg.itemId, shown, stopperOf());
			else stopRevealPart(msg.itemId, shown);
			return;
		}
		if (!session && msg.type !== "prompt" && msg.type !== "continue") return;
		// "continue": Try again under a failed answer that stayed on screen. The
		// model answers the conversation's last message again, which is not sent
		// a second time (AgentSession.continueAfterFailure).
		if (msg.type === "prompt" || msg.type === "continue") {
			const continuing = msg.type === "continue";
			// A page's new message refused because the room's model can't run (gone, or its provider signed out) is kept for
			// its sender, not sent, as the page's own hold would keep it: that refusal closes the connection, so the page's hold
			// can't reach the room, and a reload would lose the words. It passed the entry bound, so the limits don't refuse it
			// now. Not for a full memory, whose message the page keeps as sent; a Try again's message is kept already. After the
			// rebind's wait, a sender the room now refuses is kept nothing (their own door, as for the message itself), but one
			// who may not use the room now (removed, left, switched off) has it held (heldForSenderAway), and a room deleted
			// meanwhile stays gone (held-messages-store.ts hold).
			const keepRefusedMessage = (): void => {
				if (continuing || fromSchedule || fromLine || typeof msg.id !== "string" || !msg.id) return;
				if (refusedNow()) return heldForSenderAway();
				const writer = authorOfPerson(from ? pagePerson(from.req) : undefined);
				const shown = readShownPrompt(msg.shown);
				const files = (shown?.files ?? []).map((file) => file.name);
				// A Try again (`again`) is off as the message it sends again was, as its turn would have been.
				const sentOff = msg.memoryOff === true || ((msg.again === true || typeof msg.again === "string") && messageSentOff(persistentAgentIdForSession, persistentConversationId, readTurnKey(msg.again)));
				holdForPage(fromReq, writer, [{ id: msg.id, text: shown?.text ?? String(msg.text ?? ""), notSent: true, ...(files.length ? { files } : {}), memoryOff: sentOff }], true);
			};
			// A page's new message that waited (a rebind, an answer winding down) while its sender lost the room: on a shared
			// server it becomes their held message, never sent and shown to nobody else, as their waiting messages do; never
			// deleted for it. A move of words the room had: the limits never refuse it.
			const heldForSenderAway = (): void => {
				if (!isSharedServer() || continuing || fromSchedule || fromLine || typeof msg.id !== "string" || !msg.id) return;
				const writer = authorOfPerson(from ? pagePerson(from.req) : undefined);
				if (!writer || senderMayUseRoom(persistentAgentIdForSession, writer)) return;
				const shown = readShownPrompt(msg.shown);
				const files = (shown?.files ?? []).map((file) => file.name);
				try {
					holdMoved(persistentAgentIdForSession, persistentConversationId, [{ id: msg.id, text: shown?.text ?? String(msg.text ?? ""), author: writer, ...(files.length ? { files } : {}), memoryOff: msg.memoryOff === true }]);
				} catch (error) {
					app.log.warn({ err: error }, "a message of a person who lost the room could not be held for them");
				}
			};
			// What the model is sent: the frame's text, with the transfers it carries once the turn takes them.
			let promptText = String(msg.text ?? "");
			const closedMeanwhile = (): boolean => (socket.readyState !== socket.OPEN && !roomSocket?.joining()) || sessionDisposed;
			// Its own task takes the room now: the message waits on its page and goes once the task is done.
			if (givingWay && !continuing && !fromSchedule && !fromLine) {
				reply({ type: "error", code: "turn_running", message: ANSWER_RUNNING, ...(typeof msg.id === "string" ? { id: msg.id } : {}), next: true });
				return;
			}
			const windingDown = windingDownForThisWindow();
			if (windingDown) {
				await withinLimit(windingDown, TURN_WINDING_DOWN_WAIT_MS, () => undefined);
				// The adopted turn's settle rebinds this window's session against the landed history.
				if (workspaceRebindInFlight) {
					try { await workspaceRebindInFlight; } catch {}
				}
				// The connection closed while it waited: its close gave the room up, so nothing starts from it. A page joining the
				// room keeps it, as it keeps the session at the bind.
				if (closedMeanwhile()) return;
			}
			// The last answer is being asked again, or the chat is being shortened after it, in this window or another. That can
			// take minutes, so the page keeps its message as its next one, on disk, and hears when the room takes it. A Try again,
			// the line's message and a schedule's hold no words of a page: they wait here.
			const roomBusy = windingDown && (autoSummaryRunning || overflowRecovery) ? windingDown
				: getPersistentAgentActiveTurnState(persistentAgentIdForSession, persistentConversationId).state === "idle" ? roomStillAnswers((session as any)?.sessionId) : undefined;
			if (roomBusy && !continuing && !fromSchedule && !fromLine) {
				void roomBusy.then(() => reply({ type: "room_takes_messages", now: true }));
				reply({ type: "error", code: "turn_running", message: ANSWER_RUNNING, ...(typeof msg.id === "string" ? { id: msg.id } : {}), next: true });
				return;
			}
			// A one-chat room's close at the last turn's end, and its rebind: the message is checked and sent on the new file.
			if (oneChatOn(persistentAgentIdForSession)) {
				while (closingAtTurnEnd) await closingAtTurnEnd;
				if (workspaceRebindInFlight) {
					try { await workspaceRebindInFlight; } catch {}
				}
			}
			// An earlier session of this conversation still ending (its window closed, a program slow to exit) closes what the
			// model's provider keeps under the conversation's id once it ends: the message asks the model after that.
			const earlierEnd = endUnderWay((session as any)?.sessionId);
			if (earlierEnd || roomBusy) {
				await earlierEnd;
				await roomBusy;
				if (closedMeanwhile()) return;
			}
			if ((windingDown || earlierEnd || roomBusy) && refusedNow()) return heldForSenderAway();
			// The adopted turn landed its prompt and answer meanwhile: this message starts right after what that landing wrote.
			// Never after the file's last item: the page may have saved this very message, and it would become its own anchor.
			const adoptedLanding = continuing ? undefined : adoptedAtArrival?.landedItemId();
			if (adoptedLanding) {
				lastItemIdAtArrival = adoptedLanding;
				earlierPromptsAtArrival = 0;
				serverStopNoteAtArrival = null;
			}
			if (serverStopping()) {
				reply({ type: "error", code: SERVER_STOPPING_CODE, message: SERVER_STOPPING_SENTENCE });
				return;
			}
			if (meetsLine()) return joinTheLine();
			// A schedule's run waits while messages wait in the line: they were sent first.
			if (fromSchedule && isSharedServer() && lineMayHoldMessages(persistentAgentIdForSession, persistentConversationId)) {
				reply({ type: "error", code: "turn_running", message: ANSWER_RUNNING, scheduledAnswer: true, ...(typeof msg.id === "string" ? { id: msg.id } : {}) });
				return;
			}
			// On a shared server the answer is for the person whose message starts it, or for the person whose account the
			// schedule's run acts under, as the run recorded it at its start, and the room's connectors are theirs: reserved
			// before anything reads them. A message that meets another one still being prepared is refused as one that meets a running
			// answer; one that meets a running answer goes on to the turn's own refusal, leaving the reservation alone.
			if (isSharedServer() && !reserveAnswerAsker(persistentAgentIdForSession, answerKey, fromSchedule ? (fromSchedule.ask.account === "room owner" ? undefined : fromSchedule.ask.account) : fromLine ? fromLine.entry.author : authorOfPerson(from ? pagePerson(from.req) : undefined)) && !activePersistentWebTurn) {
				// Another person's message is being prepared: this one waits in the line behind it. One's own being prepared
				// is refused as before, as no answer of theirs runs yet to join.
				const preparing = answerAskerOf(persistentAgentIdForSession);
				if (mayJoinLine() && !(preparing && preparing !== "nobody" && sameAuthor(preparing, authorOfPerson(pagePerson(from!.req))))) return joinTheLine();
				reply({ type: "error", code: "turn_running", message: ANSWER_BEING_PREPARED, ...(typeof msg.id === "string" ? { id: msg.id } : {}), ...(fromSchedule ? { scheduledAnswer: true } : {}) });
				return;
			}
			// A private conversation (a linked room, room-content-source.ts) reads
			// the room it is linked to as it is at each message: never while that
			// room is archived or has a memory save to finish; its snapshot rebuilt when that
			// room's memory moved, and its session rebound on it below; and on the
			// model that room picks now (room-thread-routes.ts, followLinkedRoomModel).
			// Any of them failing refuses the message.
			// A conversation in which a forget took notes out takes its start text afresh before its next message, on a
			// shared server with the same quiet line; the rebind below follows, as its start text moved.
			if (!activePersistentWebTurn && !autoSummaryRunning && !isLinkedRoomId(persistentAgentIdForSession)) {
				try {
					const refreshed = refreshPersistentAgentThreadAfterForget(persistentAgentIdForSession, persistentConversationId, boundBootFit);
					if (refreshed?.rebuilt) {
						persistentAgentThreadForSession = refreshed.thread;
						if (isSharedServer() && refreshed.rebuilt.before.value !== refreshed.rebuilt.after.value) {
							try {
								appendRoomChangeLine(persistentAgentIdForSession, { kind: "memory" });
							} catch (error) {
								app.log.warn({ err: error }, "failed to write that the room's memory was taken afresh");
							}
						}
					}
				} catch (error) {
					app.log.warn({ err: (error as Error).message, roomId: persistentAgentIdForSession }, "taking the start text afresh after a forget failed");
				}
			}
			if (!activePersistentWebTurn && !autoSummaryRunning && isLinkedRoomId(persistentAgentIdForSession)) {
				try {
					refuseWhileContentArchived(persistentAgentIdForSession);
					refuseWhileContentSaving(persistentAgentIdForSession);
					const refreshed = refreshLinkedPersistentAgentThreadBootSnapshot(persistentAgentIdForSession, persistentConversationId);
					if (refreshed?.rebuilt) {
						persistentAgentThreadForSession = refreshed.thread;
						linkedRebindOwed = true;
						// One quiet line, before the message, says the room's memory was taken afresh.
						try { appendRoomChangeLine(persistentAgentIdForSession, { kind: "memory" }); } catch (error) { app.log.warn({ err: error }, "failed to write that the room's memory was taken afresh"); }
					}
					if (await followLinkedRoomModel(persistentAgentIdForSession, persistentConversationId, liveSessionHandle)) linkedRebindOwed = false;
				} catch (e) {
					if (e instanceof RoomModelUnavailableError) {
						keepRefusedMessage();
						reportRebindRefusal(e, typeof msg.id === "string" ? { id: msg.id, page: from } : undefined);
						return;
					}
					// A shortening a removal cut: the message is refused as the lost room's, never as a Stop. (A sign-out's cut closes
					// the connection, so its refusal reaches nobody.)
					if ((e as { code?: unknown } | null)?.code === LINKED_ROOM_STOPPED.code && refusedNow()) {
						heldForSenderAway();
						endSessionLeftDuringRebind();
						return;
					}
					reply({ type: "error", message: (e as Error).message, ...(typeof (e as { code?: unknown }).code === "string" ? { code: (e as { code: string }).code } : {}), ...(typeof msg.id === "string" ? { id: msg.id } : {}) });
					return;
				}
				// The sender may have lost the room while the conversation followed its model, which can ask the model to shorten it.
				if (refusedNow()) {
					heldForSenderAway();
					endSessionLeftDuringRebind();
					return;
				}
			}
			// A save left pending (a delete that failed before its close, say) is finished now, not first as the turn begins: one
			// that closes the part does so before the checks below, which then bind the session on the chat's current file.
			// A delete that can't finish yet refuses the turn where it begins, and nothing shortens the chat before it.
			// A record may still name the sender's own message, sent now under its own id (a Try again of a note whose hold
			// failed): no settle before the turn's start holds it, and the turn's record replaces it.
			const sender = isSharedServer() ? authorOfPerson(from ? pagePerson(from.req) : undefined) : undefined;
			const resent = sender && typeof msg.id === "string" ? { conversationId: persistentConversationId, id: msg.id, author: sender } : undefined;
			// Asked before anything of the message is paid for, and again once the session runs on the model that will answer.
			const overSpendingLimit = () => spendingStop(persistentAgentIdForSession, (session as any)?.model?.provider);
			const limitHolds = (await overSpendingLimit()) !== null;
			let deleteWaitsNow = false;
			if (!activePersistentWebTurn && !autoSummaryRunning) {
				try { settleRoom(persistentAgentIdForSession, resent); } catch { /* the turn's own start settles again and refuses */ }
				deleteWaitsNow = deleteWaits(createPersistentAgentInstance(persistentAgentIdForSession).rootDir);
			}
			// A one-chat room shortens before the message once its chat has reached the net (room-shortening.ts), and the
			// conversation goes on in a new session file, bound below. A shortening that fails or is stopped sends the message
			// unshortened, as the runtime's own check before a message does. A session still on a file a close set aside (at
			// a turn's end, or by a scheduled run) is bound to the new one below first: the check waits for the next message,
			// so it never shortens a closed part. Nor while the runtime asks again after its overflow shortening: the message
			// then meets the session's own refusal, as without the switch, and the part closes once that answer has landed.
			if (!activePersistentWebTurn && !autoSummaryRunning && !deleteWaitsNow && !continuing && session && !session.isStreaming && oneChatOn(persistentAgentIdForSession) && !boundOnClosedFile() && !chatWentOn() && !limitHolds) {
				await shortenOneChatBeforeMessage();
				if (refusedNow()) {
					heldForSenderAway();
					endSessionLeftDuringRebind();
					return;
				}
			}
			// "Stop remembering things" moves the switch before the session is bound again below, so this message is kept out
			// and its answer follows the rules and tools of the switch as it now stands (learning-ask.ts).
			if (!activePersistentWebTurn && !autoSummaryRunning && !continuing && !fromSchedule && !msg.again && !limitHolds && !isSharedServer() && !isTemporaryRoom(persistentAgentIdForSession)) {
				const ask = learningAskOf(userAuthoredPromptText(String(msg.text ?? "")));
				if (ask) try {
					if (memoryOn(persistentAgentIdForSession) !== (ask.turn === "on")) {
						setMemoryOn(persistentAgentIdForSession, ask.turn === "on");
						noteMemorySwitched(persistentAgentIdForSession, persistentConversationId, ask.turn === "on");
						learningMoved = ask.turn;
						tellMemoryChanged(persistentAgentIdForSession);
					}
					learningAsked = ask;
				} catch (error) { app.log.warn({ err: error, roomId: persistentAgentIdForSession }, "Learning could not be turned as the message asked: the room is told nothing of it"); }
			}
			// Workspace settings apply from the next message: when the room's
			// effective workspace policy changed since this session was built
			// (default set/changed/cleared mid-conversation), rebuild the session
			// against the live policy BEFORE the turn begins — tool registry, env
			// gating and runtime cwd are all bind-time, so only a rebind can make
			// them match. Never while a turn or its recovery prompt is running:
			// a turn finishes under the rules it started with (the mutation
			// endpoints refuse in-flight anyway; this guard covers frame races).
			if (!activePersistentWebTurn && !autoSummaryRunning && boundWorkspaceFingerprint !== null) {
				try {
					const liveWorkspacePolicy = resolvePersistentRoomEffectiveWorkspacePolicy(persistentAgentIdForSession, persistentConversationId);
					// Per-room MCP grants ride the same live-settings rebind: call
					// gating is already per-call in the wrapper, but the proxy tool's
					// manifest description is bind-time, so a grant change rebuilds
					// the session before the next turn.
					const liveMcpGrantsFingerprint = persistentRoomMcpGrantsFingerprint(persistentAgentIdForSession);
					// A connector's saved key, address or sign-in rides along too: the session's connector library connects
					// from its start's read until the session ends. Compared with both of the session's reads, so a save
					// landing between them, and then taken back, still rebuilds. A print that can't be read is no change.
					await openWhatWasClosed();
					// One downloaded since, or a Chrome installed: the room has it from this message on.
					const browserCame = !boundWithBrowser && roomBrowserOn(persistentAgentIdForSession) && await roomBrowserRunsHere();
					const connectorsChanged = connectorsChangedSince(connectorPrintsNow?.(persistentAgentIdForSession)?.room ?? null, boundConnectorReads);
					// Native provider search rides along for the same reason: the
					// choice of which web_search this room offers is made at bind,
					// so switching it in settings has to rebuild the session before
					// the next message rather than at the next reconnect.
					const liveAiSearch = aiSearchPrint();
					// An empty conversation follows the room's conversation pick until
					// its first message: a pick made after it was bound (Room settings,
					// Model) rebinds it before that message, and bindSession moves it.
					// Best effort: on a failure to read the pick it stays as bound.
					let emptyConversationMoves = false;
					if (persistentAgentThreadForSession?.runtime.kind === "pi-session-jsonl") {
						try {
							// A room model that cannot run any more is named too: the
							// rebind then refuses with the room's sentence. A room whose
							// choices can't be read names none, and rebinds to refuse the same way.
							let damaged = false;
							emptyConversationMoves = emptyPersistentAgentThreadModelTarget(persistentAgentIdForSession, persistentConversationId, () => {
								const resolved = resolveRoomModel(persistentAgentIdForSession, "conversation");
								damaged = resolved.reason === "damaged";
								return resolved.effective ?? resolved.chosen;
							}) !== null || (damaged && persistentAgentThreadFollowsConversationPick(persistentAgentIdForSession, persistentConversationId));
						} catch {
							emptyConversationMoves = false;
						}
					}
					// A session bound before the page's save made the conversation keeps nothing it is told: once the conversation
					// has its file, and while nothing has been said in that session, it binds on the file, so what is said is kept.
					let recordSinceBind = false;
					if (boundWithoutRecord && session && session.agent.state.messages.length === 0) {
						try {
							recordSinceBind = getPersistentAgentThread(persistentAgentIdForSession, persistentConversationId)?.runtime.kind === "pi-session-jsonl";
						} catch {
							recordSinceBind = false;
						}
					}
					let startTextMoved = false;
					if (boundStartTextSha256) {
						try {
							const runtime = getPersistentAgentThread(persistentAgentIdForSession, persistentConversationId)?.runtime;
							startTextMoved = runtime?.kind === "pi-session-jsonl" && runtime.bootPromptSha256 !== boundStartTextSha256;
						} catch {
							startTextMoved = false;
						}
					}
					const modelBeforeRebind = promptDiagnosticsCurrentModel;
					let wentOn = chatWentOn();
					// `!session` here means an earlier rebind failed after disposing
					// the old session; retry rather than bricking the connection.
					// An address it cannot read is no move: the bound one stands, as the search setting does above.
					const liveGatewayAddress = (boundSessionProviderId ? readGatewayProviderBaseUrl(boundSessionProviderId) : "") || boundGatewayAddress;
					// A model taken away since the bind, on a shared server by its admin, elsewhere removed with its gateway or alone:
					// the rebind refuses with the room's line.
					const bound = promptDiagnosticsCurrentModel;
					const registryNow = getWebChatModelRegistry();
					const boundModelGone = sharedServerConversationModelRefusal(bound) !== null || (!!bound && !registryNow.getError() && !registryNow.find(bound.provider, bound.model));
					const memorySwitchMoved = (memorySwitchChangedAt(persistentAgentIdForSession)?.getTime() ?? null) !== boundMemorySwitchAt || notesSensitive(persistentAgentIdForSession) !== boundNotesSensitive;
					if (!session || linkedRebindOwed || memorySwitchMoved || startTextMoved || boundOnClosedFile() || wentOn || recordSinceBind || emptyConversationMoves || boundModelGone || liveWorkspacePolicy.fingerprint.value !== boundWorkspaceFingerprint || liveMcpGrantsFingerprint !== boundMcpGrantsFingerprint || roomBrowserPrint(persistentAgentIdForSession) !== boundBrowserPrint || browserCame || connectorsChanged || liveAiSearch !== boundAiSearch || liveGatewayAddress !== boundGatewayAddress) {
						void startSessionRebind().catch(() => {});
						messageWaitsOnRebind = true;
						try {
							await workspaceRebindInFlight;
							// Another window's answer can end while this session binds.
							while (chatWentOn()) {
								wentOn = true;
								void startSessionRebind().catch(() => {});
								await workspaceRebindInFlight;
							}
						} finally { messageWaitsOnRebind = false; }
						// The sender may have lost the room, or their role in it, while the session was bound again.
						if (refusedNow()) {
							heldForSenderAway();
							endSessionLeftDuringRebind();
							return;
						}
						// The window shows what the other one sent, before its own message.
						if (wentOn && session) reply(chatWentOnFrame(fromReq, typeof msg.id === "string" ? msg.id : undefined));
						// The room shows the model the conversation now runs on: the
						// same frame a switch sends, without a line (nothing was said
						// on the old model, so nothing continues).
						const modelAfterRebind = promptDiagnosticsCurrentModel;
						if (session && modelAfterRebind && (modelAfterRebind.provider !== modelBeforeRebind?.provider || modelAfterRebind.model !== modelBeforeRebind?.model)) {
							send({ type: "model_switched", model: modelStatusPayload((session as any)?.model), contextHealth: initialContextHealthForSession(session), effort: roomEffortStatusPayload(persistentAgentIdForSession, persistentConversationId, session) });
						}
					}
				} catch (e) {
					// A bind that failed after its session was installed leaves that session to the message, which goes no further.
					endSessionLeftDuringRebind();
					if (e instanceof PersistentAgentMemoryOverflowError || e instanceof RoomModelUnavailableError) {
						if (e instanceof RoomModelUnavailableError) keepRefusedMessage();
						reportRebindRefusal(e, typeof msg.id === "string" ? { id: msg.id, page: from } : undefined);
						return;
					}
					app.log.warn({ err: e }, "persistent room settings rebind failed");
					reply({ type: "error", ...persistentRoomSettingsNotAppliedFrame(e, isSharedServer(), requestGetsLocalPaths(fromReq)), ...(typeof msg.id === "string" ? { id: msg.id } : {}) });
					return;
				}
			}
			const overLimit = await overSpendingLimit();
			if (overLimit) {
				reply({ type: "error", code: SPENDING_LIMIT_CODE, message: spendingStopSentence(overLimit), ...(typeof msg.id === "string" ? { id: msg.id } : {}) });
				endSessionLeftDuringRebind();
				return;
			}
			// One of the waiting line, or a disk that filled up during the rebind.
			if (noRoomForMessage()) {
				reply(messageNotSentFrame(msg.id));
				endSessionLeftDuringRebind();
				return;
			}
			if (!session) return;
			// The rebind awaits, and a stop can begin meanwhile.
			if (serverStopping()) {
				reply({ type: "error", code: SERVER_STOPPING_CODE, message: SERVER_STOPPING_SENTENCE });
				endSessionLeftDuringRebind();
				return;
			}
			// The conversation moved on from the failed answer (another window, or a step back this page never showed): the page sends the message again instead.
			if (continuing && !session.canContinueAfterFailure()) {
				// A failed message still on its way back: the page hears first where it is, or it would send it once more beside its not-sent copy.
				await messageWayBack;
				reply({ type: "error", code: "nothing_to_continue" });
				endSessionLeftDuringRebind();
				return;
			}
			// Try again answers its message's writer again, as them.
			if (continuing && notTheWriter()) {
				reply({ type: "error", code: "not_your_message", message: NOT_YOUR_MESSAGE });
				return;
			}
			// Whether learning keeps out the newest answer on the conversation's path, which an edit replaces or a Stop's note
			// quotes to the assistant. One that can't be told is.
			const answersKeptOut = (): boolean => {
				const sessionFile: string | undefined = (session as any)?.sessionManager?.getSessionFile?.();
				try {
					return sessionFile ? answersMessageSentOff(sessionFile, (session as any).sessionManager.getBranch()) : answersOldMessageSentOff(persistentAgentIdForSession, persistentConversationId, readTurnKey(msg.id));
				} catch {
					return true;
				}
			};
			// The note an answer's cut or Stop left for the next message: the one kept, or after exxperts stopped mid-answer the one
			// found at arrival, while the model's own history (`last`, its newest message) still ends on the stopped answer.
			const answerNoteFor = (last: { role?: string; stopReason?: string } | undefined): AnswerNote | undefined =>
				readAnswerNote(persistentAgentIdForSession, persistentConversationId) ?? (last?.role === "assistant" && last.stopReason === "aborted" ? serverStopNoteAtArrival ?? undefined : undefined);
			// An edit steps the conversation back before the turn begins, so a refused edit begins no turn and lands nothing.
			const edit = continuing ? undefined : readEditFrame(msg.edit);
			let editTaken = false;
			let editLine: NotUndoneLine | undefined;
			// The ids the edit takes out of the saved conversation once its turn has begun.
			let editedAwayIds: string[] = [];
			if (edit) {
				// Whatever would refuse the turn (a Remember reading, a running answer) refuses the edit before it changes anything.
				let canBegin = !autoSummaryRunning;
				// A scheduled run's prompt was the app's, not the person's. The saved message the edit names, which it takes out of the
				// conversation, must not be another person's, or nobody's, either (the session's own mark decides the message stepped
				// back), compared by the stored id's string form, as the removal takes it out (removalsOfOthers, replacedItemIds).
				let scheduled = false;
				let namesAnothers = false;
				const editor = authorOfPerson(from ? pagePerson(from.req) : undefined);
				try {
					if (canBegin) {
						assertPersistentAgentTurnCanBegin(persistentAgentIdForSession, persistentConversationId);
						const items = getPersistentAgentThread(persistentAgentIdForSession, persistentConversationId)?.items;
						scheduled = lastUserItemIsScheduledPrompt(items);
						namesAnothers = removalsOfOthers(items ?? [], [edit.replaces], editor, !!from && roomRoleOf(from.req, persistentAgentIdForSession) === "member").length > 0;
					}
				} catch { canBegin = false; }
				// The editor's own held message waits to go after the newest one: the edit would go before it. Another person's,
				// which the editor can neither see nor clear, waits for its own writer and stops nothing (heldIsTheirs).
				const stepped = !canBegin ? { ok: false as const, refused: "running" as const }
					: readHeldMessages(persistentAgentIdForSession, persistentConversationId).some(heldIsTheirs(fromReq, persistentAgentIdForSession)) ? { ok: false as const, refused: "held" as const }
					: scheduled ? { ok: false as const, refused: "not-typed" as const }
					: namesAnothers ? { ok: false as const, refused: "not-yours" as const }
					// In a room shared with anyone else nobody takes back an answer others have read. Read now, as an add or a
					// removal changes the room: a person added a moment ago counts.
					: roomSharedWithOthers(fromReq, persistentAgentIdForSession) ? { ok: false as const, refused: "shared" as const }
					: await stepBackForEdit(session as any, edit.text, editor, answersKeptOut(), { conversationId: persistentConversationId, keys: undoneInChat(persistentAgentIdForSession) });
				if (!stepped.ok) {
					reply({ type: "edit_refused", replaces: edit.replaces, reason: stepped.refused, held: heldShownTo(fromReq, persistentAgentIdForSession, readHeldMessages(persistentAgentIdForSession, persistentConversationId)) });
					endSessionLeftDuringRebind();
					return;
				}
				editTaken = true;
				reminderEditedAway(persistentAgentIdForSession, stepped.entryId);
				// A message a learn read: that part's notes go back before the new answer starts, and the part is learned again
				// from what is left behind it (memory-learn.ts). A message no learn read finds no save and waits for nothing.
				await learnAgainAfterEdit(persistentAgentIdForSession, persistentConversationId, stepped.entryId).catch((error) => app.log.warn({ err: error }, "an edited message's learned part was not taken back"));
				// Named by the message's key, so the page's copy and the landing's are one item; an unkeyed message gets the line live only.
				editLine = notUndoneLine(readTurnKey(msg.id) ?? `edit-${Date.now().toString(36)}`, stepped.ran);
				// Another room's answer that joined stays: it goes with the edited message.
				try {
					const items = getPersistentAgentThread(persistentAgentIdForSession, persistentConversationId)?.items ?? [];
					const joined = new Set(joinedConsultItems(items).map((item) => (item as { id: string }).id));
					editedAwayIds = replacedItemIds(items, edit.replaces).filter((id) => !joined.has(id));
				} catch {}
				// The replaced answer's Stop or cut note went with it.
				setAnswerNote(undefined);
			}
			// What the message stands for is asked again here, after every wait, as it was as it arrived: another window may have
			// sent one of its held copies meanwhile, or before it arrived, and a copy is never sent twice. One gone since it
			// arrived, or one a send or a Remove took already (readTakenCopies: a page that still listed it), leaves the message's
			// words (wordsWithout); with none left, or words that can't be told apart, nothing is sent. No wait comes between
			// this and its turn's start.
			const takenNow = sentInPlaceOf.length ? readTakenCopies(persistentAgentIdForSession, persistentConversationId).filter((copy) => sentInPlaceOf.includes(copy.id)) : [];
			const goneMeanwhile = [...new Set([...copiesAtArrival.filter((copy) => !heldToSendOn(copy.id)).map((copy) => copy.id), ...takenNow.map((copy) => copy.id)])];
			if (goneMeanwhile.length) {
				const shown = readShownPrompt(msg.shown);
				const left = heldOne || shown?.files.length || (shown && shown.text !== promptText) ? undefined : wordsWithout(promptText, sentInPlaceOf, copiesAtArrival, takenNow, goneMeanwhile);
				if (left === undefined) {
					refuseSentElsewhere();
					endSessionLeftDuringRebind();
					return;
				}
				promptText = left;
				msg.text = left;
				if (shown) msg.shown = { ...msg.shown, text: left };
				// Its page drew them all, and saves its chat as it shows it.
				reply({ type: "prompt_words", id: msg.id, text: left });
				// The ones gone are another window's to settle: this message lets go only of those it still stands for.
				sentInPlaceOf.splice(0, sentInPlaceOf.length, ...sentInPlaceOf.filter((id) => !goneMeanwhile.includes(id)));
			}
			let persistentTurnId: string | undefined;
			// Whether Memory was off as the turn was sent, and where the path stood: such a turn's entries are kept out of learning.
			let sentForMarks: TurnAtSend | null = null;
			const stopLimit = createStopLimit();
			let endedByForce = false;
			let returnedPrompt: ReturnedPrompt | undefined;
			let leafBeforePrompt: string | null | undefined;
			// The note this message carries, kept for it should the message go back to the box.
			let sentNote: AnswerNote | undefined;
			// A waiting message waited for its start (a rebind, an answer winding down): its sender may have lost the room
			// meanwhile, or an add-back held it for them. A line that can't be read refuses at the mark below.
			if (fromLine && !senderMayUseRoom(persistentAgentIdForSession, fromLine.entry.author)) return;
			if (fromLine && claimedInLine(persistentAgentIdForSession, persistentConversationId, fromLine.entry.id) === false) {
				fromLine.gone = true;
				return;
			}
			// Marked before its turn begins, so a cut from here on gives it back to its sender and never asks the model it
			// twice. A mark that can't be written refuses the start, and the line waits.
			if (fromLine) {
				try {
					markLineEntryBegun(persistentAgentIdForSession, persistentConversationId, fromLine.entry.id);
				} catch (error) {
					app.log.warn({ err: error }, "marking a waiting message's answer as begun failed");
					fromLine.refused = { code: "room_files_unreadable", message: "" };
					return;
				}
			}
			let notesGiven: (() => void) | undefined;
			try {
				// The turn's start neither holds the message sent again (resent) nor counts it against the start.
				const askedKey = readTurnKey(msg.id);
				const turnKey = askedKey && keyFreeInConversation(persistentAgentIdForSession, persistentConversationId, askedKey, continuing, !!fromLine) ? askedKey : undefined;
				// A scheduled answer is no person's: a card that acts under its account is that person's, any other is for any page that may change the room (ui_response).
				const asker = fromLine ? fromLine.asker : from && !fromSchedule ? askerOf(from) : undefined;
				// On a shared server the turn's failure line is the person's who started it, a schedule's nobody's: kept with its key.
				const askedBy = !isSharedServer() ? undefined : fromSchedule ? null : asker?.kind === "person" ? authorOfPerson(asker.who) : undefined;
				const startedTurn = beginPersistentAgentTurn(persistentAgentIdForSession, persistentConversationId, { connectionId, key: turnKey, ...(resent ? { resent } : {}), ...(askedBy !== undefined ? { askedBy } : {}) });
				if (!startedTurn.turnId) throw new Error("persistent-agent turn id was not created");
				persistentTurnId = startedTurn.turnId;
				if (fromSchedule) {
					fromSchedule.began = true;
					scheduledTurn = fromSchedule;
					// A scheduled run's own tools for this answer, and its questions declined once the quiet spell passes unanswered.
					fromSchedule.toolsBefore = { session, names: session!.getActiveToolNames() };
					session!.setActiveToolsByName(scheduledAnswerToolNames(fromSchedule.toolsBefore.names));
					fromSchedule.declinedBefore = autoDeclinedQuestions.titles().length;
					uiContext.declineUnansweredAfter(roomQuietSpell(), SCHEDULED_QUESTION_DECLINED);
				}
				if (fromLine) {
					fromLine.began = true;
					// A question no page answers within the quiet spell is declined, so the line never waits on a sender who is away.
					uiContext.declineUnansweredAfter(roomQuietSpell(), LINE_QUESTION_DECLINED);
				}
				turnsBegun++;
				held.began = true;
				// Out of the saved conversation now, and out of every later write, however late an older copy of the page's arrives.
				if (editedAwayIds.length) {
					try { removeEditedAwayItems(persistentAgentIdForSession, persistentConversationId, editedAwayIds); } catch {}
				}
				activePersistentWebTurn = { turnId: persistentTurnId, stopLimit, promptSettled: false, ...(typeof startedTurn.startedAt === "number" ? { startedAt: startedTurn.startedAt } : {}), ...(asker ? { asker } : {}), ...(fromSchedule ? { account: fromSchedule.ask.account } : {}) };
				if (!isSharedServer()) tellAnswering(persistentAgentIdForSession, persistentConversationId, connectionId, { onPhone: () => answerOnPhone, session: liveSessionHandle, queued: () => pendingSteers.map(({ id, text }) => ({ id, text })), stopping: () => !!activePersistentWebTurn?.terminalReason, stop: stopAskedBeside });
				// What the forget tool reads for this answer: only a message a person typed asks it (a Try again's is the failed
				// answer's), and a waiting message's sender is read from a page of theirs in the room now.
				let askerPage: RoomPage | undefined = fromSchedule ? undefined : from;
				if (fromLine) roomHosts.get(persistentAgentIdForSession)?.hasPage((page) => (answersFor(page, fromLine.asker) ? ((askerPage = page), true) : false));
				forgetTurn = { ...(fromSchedule ? { typed: [] } : continuing ? typedSinceLastAnswer((session as any)?.sessionManager) : { typed: [userAuthoredPromptText(String(msg.text ?? ""))] }), from: askerPage, read: false, ran: false };
				// For the rooms list and the room's status, which say whose answer a card waits for, and for the asker's removal.
				releaseRoomQuestions = trackRoomQuestions(persistentAgentIdForSession, { asker, waiting: () => uiContext.hasOpenQuestions(), cards: () => ({ cards: uiContext.openCards(), watched: uiContext.watcher() !== "none" }), stepNow: () => turnProgress.stepNow, pagesChanged: reviewAskerAway, accountLooked: declineGoneAccountCards, nobodyCanAnswer: (sentence) => {
					// Its asker was removed: nobody may answer this answer's questions, and nobody who may stop it is left, so the away limits count from here.
					uiContext.detach(sentence, true);
					if (!awayLimits?.everyone && !serverStopping()) armAwayLimits();
				} });
				turnProgress.toolsRunning.clear();
				turnProgress.stepNow = undefined;
				openQuestions.answerBegins(fromSchedule ? null : { message: continuing ? undefined : readTurnKey(msg.id) });
				// The last turn's Stop answered its questions; this turn asks again.
				uiContext.reopen();
				answerFolders = new AnswerFolders(persistentAgentIdForSession);
				answerSites = new AnswerSites();
				roomPython.newAnswer();
				// A room whose Commands are on starts getting the app's Python ready now, so the answer's thinking covers the download.
				try {
					if (resolvePersistentRoomEffectiveWorkspacePolicy(persistentAgentIdForSession, persistentConversationId)?.bashEnabled === true) roomPython.prepare();
				} catch {
					// An unreadable policy runs no command, so nothing to prepare.
				}
				try {
					answerFree = roomReachesFreely(persistentAgentIdForSession, boundProtection, conversationFolderNow());
				} catch {
					answerFree = false;
				}
				// A scheduled prompt is the app's, not the person's.
				if (!fromSchedule) {
					roomCommandTools?.personSpoke();
					roomAsks?.personSpoke();
				}
				// A new turn owns the anchor from here on: the previous turn's
				// post-stream landing snapshot must not fire against it.
				settledTurnLandingSnapshot = null;
				revealCutAtSettle = undefined;
				partRevealNoteAtSettle = undefined;
				resetTurnTrace();
				turnSteps = createTurnStepLog(turnKey);
				pendingSteers = [];
				requeueing = [];
				takenAuthors = [];
				// The last turn's pieces end here: the messages taken back out of it, and a landing the page never answered for.
				keepPiece("taken messages", () => endTakenSteers(persistentAgentIdForSession, persistentConversationId, readHeldMessages(persistentAgentIdForSession, persistentConversationId).map((message) => message.id)));
				keepPiece("kept landing", () => dropKeptLanding(persistentAgentIdForSession, persistentConversationId));
				// A continued turn sends no message of its own: its first user message is already a steer.
				turnPromptMessageSeen = continuing;
				// A fresh turn owns a fresh replay buffer, and records the
				// supersede anchor: the last item the thread file held when this
				// message arrived (the client's debounced persist of this prompt
				// lands ~500ms later, so the file still ended on the prior turn
				// then). Best-effort: an unreadable file leaves the anchor
				// unknown and clients fall back to their conservative rule.
				turnFrameBuffer = [];
				turnFrameBufferBytes = 0;
				turnRecord = "whole";
				turnOpeningFrames = null;
				newestMessageAt = 0;
				turnFrameSeq = 0;
				updateReattachBufferProbe();
				if (continuing) {
					try {
						turnStartAnchorItemId = lastThreadItemId(getPersistentAgentThread(persistentAgentIdForSession, persistentConversationId)?.items ?? []);
					} catch {
						turnStartAnchorItemId = undefined;
					}
					turnStartEarlierPrompts = null;
				} else {
					turnStartAnchorItemId = lastItemIdAtArrival;
					turnStartEarlierPrompts = earlierPromptsAtArrival;
					lastPromptTurnStart = { anchorItemId: turnStartAnchorItemId, earlierPromptsAfterAnchor: earlierPromptsAtArrival, promptKept: true, ...(turnKey ? { questionId: turnKey } : {}) };
				}
				const author = asker?.kind === "person" ? authorOfPerson(asker.who) : undefined;
				// Before its held copies go, and before the turn's Memory decision is read below: no wait comes between.
				try { takeHeldMarks(); } catch (error) { app.log.warn({ err: error }, "the held copies' Memory marks could not be read again as the turn starts; their marks as it arrived stand"); }
				heldSentOn();
				// The room's connectors this answer can't use, as the person it is for may not: a line each, after the message.
				const connectorLines = isSharedServer() && turnKey && !continuing ? connectorLinesFor(persistentAgentIdForSession, answerAskerOf(persistentAgentIdForSession), fromSchedule !== undefined, turnKey) : [];
				keyedTurn = turnKey
					? { key: turnKey, continued: continuing, ...(continuing ? {} : { shown: readShownPrompt(msg.shown) }), strippedText: continuing ? "" : userAuthoredPromptText(String(msg.text ?? "")), startAnchorId: turnStartAnchorItemId, ...(typeof startedTurn.startedAt === "number" ? { startedAt: startedTurn.startedAt } : {}), steps: turnSteps, ...(editLine ? { editLine } : {}), ...(author ? { author } : {}), ...(connectorLines.length ? { connectorLines } : {}) }
					: null;
				// Try again follows the switch as its message first reached the assistant: carrying on the failed turn, the turn's
				// own; sending it again whole (`again`, the page's id for it), that message's decision as it was kept, whatever was
				// said since. One the room can't find stays out, and so does an answer to what was said with Memory off.
				const sentAgain = msg.type === "prompt" && (msg.again === true || typeof msg.again === "string");
				// A message whose note tells the assistant of an answer learning keeps out (what an edit's replaced answer did, what
				// was seen of an answer a Stop or a cut ended) is sent as while off: that note is lost, never the answer let in.
				const tellsOfKeptOut = (): boolean => !continuing && (editNoteKeptOut(session as any) || (!!answerNoteFor(session!.agent.state.messages.at(-1))?.shown && answersKeptOut()));
				const decideAtSend = (leaf: string | null, sessionFile: string | undefined, branch: readonly any[]): TurnAtSend => continuing ? carriedOnTurn(leaf, sessionFile ? answersMessageSentOff(sessionFile, branch) || repliesToKeptOut(textFromParts([...branch].reverse().find((entry) => entry.message?.role === "user")?.message.content)) : answersOldMessageSentOff(persistentAgentIdForSession, persistentConversationId))
					: sentAgain ? carriedOnTurn(leaf, messageSentOff(persistentAgentIdForSession, persistentConversationId, readTurnKey(msg.again)) || tellsOfKeptOut())
					: turnAtSend(persistentAgentIdForSession, leaf, (learningAsked ? learningAsked.alone : msg.memoryOff === true) || tellsOfKeptOut());
				// A conversation of the old format has no session file: its turn's items are marked by their ids, before the
				// running record keeps its question, which a restart lands.
				const oldAtSend = !(session as any).sessionManager?.getSessionFile?.() && !session!.isStreaming ? decideAtSend(null, undefined, []) : undefined;
				if (oldAtSend) noteOldTurnAtSend(persistentAgentIdForSession, persistentConversationId, keyedTurn?.key, turnStartAnchorItemId, continuing ? "" : String(msg.text ?? ""), oldAtSend);
				const keptRunning = !!keyedTurn && keepKeyedTurnRunning(keyedTurn, persistentTurnId, startedTurn.startedAt ?? Date.now());
				if (keptRunning) held.letHeldGo?.();
				// The waiting message is the turn's once its running record holds it, which is how a cut finds it: it leaves the
				// line. Without that record it stays, marked begun and shown to nobody, until its turn ends (runLineHead).
				if (fromLine) {
					if (keptRunning) try { dropLineEntries(persistentAgentIdForSession, persistentConversationId, [fromLine.entry.id]); } catch (error) { app.log.warn({ err: error }, "taking an answered message out of the waiting line failed"); }
					tellLine();
				}
				// Every other page on the room is shown the question and how its parts are named before the answer's first
				// frame, marked as a new answer's start, not a catch-up into one it already shows.
				if (roomSocket) {
					const question = continuing ? "" : keyedTurn ? keyedTurn.shown?.text ?? keyedTurn.strippedText : userAuthoredPromptText(String(msg.text ?? ""));
					roomSocket.sendToOthers(JSON.stringify({ type: "turn_reattach", turnId: persistentTurnId, conversationId: persistentConversationId, settled: false, startsAnswer: true, ...(keyedTurn && !continuing ? { promptId: keyedTurn.key, promptFiles: keyedTurn.shown?.files ?? [], promptCall: keyedTurn.shown?.call, ...quotesField(persistentAgentIdForSession, keyedTurn.key) } : {}), ...(fromSchedule && keyedTurn ? { notEditable: keyedTurn.key } : {}), ...(question ? { userText: question } : {}), ...(turnStartAnchorItemId !== undefined ? { anchorItemId: turnStartAnchorItemId } : {}), ...(typeof startedTurn.startedAt === "number" ? { startedAt: startedTurn.startedAt } : {}), now: Date.now(), waiting: [] }), from);
					roomSocket.sendToOthers(JSON.stringify({ type: "turn_reattach_replay_done", turnId: persistentTurnId }), from);
				}
				if (keyedTurn && !continuing) sendSenders([[keyedTurn.key, keyedTurn.author]]);
				tellHostOfRoomLines(persistentAgentIdForSession, persistentConversationId, connectorLines);
				const sessionAtPromptStart = session;
				// Reasoning effort for this turn. `effort` on a prompt frame behaves
				// exactly like the effort frame: the raw level is stored for this
				// conversation and the clamped one applies to this turn.
				// This app's own composer never sends it (it would echo back the
				// CLAMPED level it was shown and overwrite the raw preference);
				// it is here for clients that have no second frame to spend.
				//
				// Otherwise the conversation's level is re-applied, because a
				// rebind since the last turn would have rebuilt the session at
				// the machine default. A conversation with no level of its own
				// takes the room's default as its own at this message, its first,
				// or the level the session runs at when the room has none, so a
				// later default reaches only new conversations. A level the echo
				// guard did not store is settled the same way.
				if (isRoomEffortLevel(msg.effort)) {
					recordConversationEffortChoice(persistentAgentIdForSession, persistentConversationId, session, msg.effort, msg.explicit === true);
					settleConversationEffortChoice(persistentAgentIdForSession, persistentConversationId, msg.effort);
					applyRoomEffortToSession(session, msg.effort);
				} else {
					const turnEffortChoice = settleConversationEffortChoice(persistentAgentIdForSession, persistentConversationId, session.thinkingLevel);
					if (turnEffortChoice) applyRoomEffortToSession(session, turnEffortChoice);
					// Someone waiting for a voice hears silence while the model thinks. Only this turn: the next typed one takes the stored level again.
					if (msg.voice === true && turnEffortChoice && thinksLongerThanTalk(turnEffortChoice)) applyRoomEffortToSession(session, SPOKEN_TURN_EFFORT);
				}
				if (session.agent) withoutThinkingSummary(session.agent, msg.voice === true);
				// A continued turn has no new text: no prompt to land, nothing to hand back.
				// On a shared server the page lists its transfers beside its text (`transfers`), and the server puts them in
				// front, from the stored queue and the page's own not yet saved, in the same step that takes them: a
				// transfer another page's message carried, or one a page names again, is never sent twice.
				// On the desktop every new message takes them, listed or not: the server joins answers into the queue itself, and
				// the page may not know of the newest yet.
				const listsTransfers = !continuing && !fromSchedule && (!isSharedServer() || Array.isArray(msg.transfers));
				promptTransfers = [];
				if (listsTransfers) {
					try {
						const carried = isSharedServer() ? takePendingTransfersForMessage(persistentAgentIdForSession, persistentConversationId, msg.transfers) : claimTransfersForMessage(persistentAgentIdForSession, persistentConversationId, msg.transfers);
						if (!isSharedServer()) promptTransfers = carried;
						promptText = composeOutgoingPromptWithHandoffs(carried, promptText);
					} catch (error) { app.log.warn({ err: error }, "failed to take the consult pending-transfer queue on prompt"); }
				}
				// In a conversation of the old format, an answer that joined while off, now in front of the message, takes the turn out
				// of learning with it, before the assistant reads it; the task results in front stay out with a turn sent while off.
				const oldDecided = oldAtSend && sentAsWhileOff(persistentAgentIdForSession, persistentConversationId, promptTransfers, oldAtSend);
				if (oldDecided?.memoryOff && !oldAtSend?.memoryOff) noteOldTurnAtSend(persistentAgentIdForSession, persistentConversationId, keyedTurn?.key, turnStartAnchorItemId, "", oldDecided);
				if (oldDecided) noteOldTransfersAtSend(persistentAgentIdForSession, persistentConversationId, promptTransfers, oldDecided);
				const userText = continuing ? "" : promptText;
				// What the message replies to goes in front of it on the way to the model alone: the consent text and the bubble keep the person's words.
				const quotes = continuing || fromSchedule ? [] : replyQuotesOf(persistentAgentIdForSession, msg.id, heldOne?.from);
				// Only what the person typed lands: never the model-written handoff
				// blocks or app-written attachment notes the client prepends.
				currentTurnUserTextForLanding = userAuthoredPromptText(userText);
				// On a shared server the take above records the blocks as carried and clears the stored queue in the same step, so
				// a crash or a reordered save never queues a sent block again; on the desktop they leave it once the session file
				// holds the message (settleCarriedTransfers). A scheduled prompt carries none of them: they wait for the person's next message. On a
				// shared server only a message that lists its transfers takes them.
				preparePromptDiagnosticsTurn("user");
				// The session read the sign-ins when it bound; one made since (after
				// a turn failed on a key that no longer worked) is read now, so this
				// message runs on it. One file read per message.
				try { session!.modelRegistry.authStorage.reload(); } catch (error) { app.log.warn({ err: error }, "reading the sign-ins before the turn failed"); }
				leafBeforePrompt = (session as any).sessionManager?.getLeafId?.();
				// While the runtime still asks an earlier message again, the session refuses this one: the earlier note stands.
				const sessionFileAtSend: string | undefined = (session as any).sessionManager?.getSessionFile?.();
				const branchAtSend = (session as any).sessionManager?.getBranch?.() ?? [];
				// An answer that joined while off, now in front of the message, takes the turn out of learning with it.
				const atSend = oldDecided ? undefined : decideAtSend(leafBeforePrompt ?? null, sessionFileAtSend, branchAtSend);
				const decided = oldDecided ?? sentAsWhileOff(persistentAgentIdForSession, persistentConversationId, promptTransfers, atSend!);
				// Kept out only for that answer, with Learning on, her own words are learned as she typed them.
				learnTypedOwed = atSend && !atSend.memoryOff && decided.memoryOff && !continuing && !fromSchedule && !session!.isStreaming && sessionFileAtSend ? { sessionFile: sessionFileAtSend, typed: currentTurnUserTextForLanding } : undefined;
				if (!continuing) {
					try { noteMessageAtSend(persistentAgentIdForSession, persistentConversationId, askedKey, decided); } catch (error) { app.log.warn({ err: error }, "a message's Memory decision could not be kept, so a Try again of it stays out of learning"); }
				}
				sentForMarks = session!.isStreaming ? null : decided;
				if (sentForMarks && sessionFileAtSend) await noteTurnAtSend(persistentAgentIdForSession, sessionFileAtSend, sentForMarks, branchAtSend);
				if (sentForMarks) forgetTurn.sent = { sessionFile: sessionFileAtSend, at: continuing && forgetTurn.startsAfter !== undefined ? { ...sentForMarks, leafBefore: forgetTurn.startsAfter } : sentForMarks };
				// The sites the person names count from this message on; a carried-on turn's first message is already in, so its last one alone counts.
				if (!continuing && leafBeforePrompt !== undefined) answerSites.startsAfter(leafBeforePrompt);
				if (continuing) {
					pickedSkillAgain(session!);
					await stopLimit.race(withStopKeptBeforeStart(answerKey, session!.continueAfterFailure()));
				}
				else {
					// The note goes only to the model: the consent text above and the bubble keep the person's words.
					// After a server stop, only while the model was told nothing since: its own history still ends on the stopped answer,
					// also after a refused message went back to the box, and after another restart. The file may not hold the last exchange yet.
					const stoppedLast = session!.agent.state.messages.at(-1) as { role?: string; stopReason?: string } | undefined;
					// Best effort: notes that can't be read now go with a later message, and this one goes without them.
					let roomNotes: { readonly notes: readonly RoomNoteForModel[]; given(): void } | undefined;
					if (!fromSchedule) {
						try { roomNotes = await serverHooks().notesBeforeMessage?.(persistentAgentIdForSession, persistentConversationId); } catch (error) { app.log.warn({ err: error }, "the room's notes could not be read before the message, which goes without them"); }
					}
					notesGiven = roomNotes?.given;
					// Notes an Undo under a forget's answer brought back, notes she added or reworded by hand, memory she changed with
					// an Undo in History, and where the Memory switch stands after a flip: the chat above may say otherwise, so the line in front of her message says what
					// changed. Told once, with a message that stays.
					// A note deleted again since is not told; memory that can't be read now leaves them for a later message.
					let memoryChanges = continuing ? [] : memoryToTell(persistentAgentIdForSession, persistentConversationId);
					let memoryBack: string[] = [];
					let memoryByHand: string[] = [];
					const memorySwitched = memoryChanges.filter((change) => change.switched !== undefined).at(-1)?.switched;
					const memoryChangedByHand = memoryChanges.some((change) => change.changedByHand);
					if (memoryChanges.some((change) => change.back.length > 0 || change.byHand?.length)) {
						try {
							const notes = new Map(loadMemoryDocument(persistentAgentIdForSession, { migrate: false }).doc.topics.flatMap((topic) => topic.entries.map((entry) => [entry.id, entry.text] as const)));
							memoryBack = [...new Set(memoryChanges.flatMap((change) => change.back))].flatMap((noteId) => notes.get(noteId) ?? []);
							memoryByHand = [...new Set(memoryChanges.flatMap((change) => change.byHand ?? []))].flatMap((noteId) => notes.get(noteId) ?? []);
						} catch (error) {
							app.log.warn({ err: (error as Error).message }, "memory could not be read before the message, which goes without saying what changed in it");
							memoryChanges = memoryChanges.filter((change) => change.back.length === 0 && !change.byHand?.length);
						}
					}
					if (memoryChanges.length) {
						const roomNotesGiven = notesGiven;
						const toldWith = keyedTurn?.key;
						notesGiven = () => {
							try { roomNotesGiven?.(); } finally { memoryTold(persistentAgentIdForSession, persistentConversationId, memoryChanges, toldWith); }
						};
					}
					sentNote = answerNoteFor(stoppedLast);
					setAnswerNote(undefined);
					// Before the answer's first frame: the page takes the replaced message and answer out, and says what was not undone.
					if (edit && editTaken) sendTurnFrame({ type: "edit_applied", replaces: edit.replaces, ...(editLine ? { line: editLine } : {}) });
					// A scheduled run's prompt and steps are the app's, never learned as hers (memory-off-marks.ts).
					if (fromSchedule && !continuing) markScheduledPrompt(session!.sessionManager, fromSchedule.ask.byAi === true);
					// What an edit's step back left done, for the edited message and for the same text sent again after a failed attempt.
					// A scheduled prompt is the app's text, not the person's: a "/name" at its start is never read for a pick.
					await stopLimit.race(withStopKeptBeforeStart(answerKey, session!.prompt(withPersistentRoomRestoredLiveThreadContext(withMemoryChanged({ back: memoryBack, byHand: memoryByHand, changedByHand: memoryChangedByHand, ...(memorySwitched === undefined ? {} : { switched: memorySwitched }) }, (continuing || msg.onCall === true ? withSpokenConversationHint : withHowItCame)(withRoomNotes(roomNotes?.notes ?? [], withAnswerNote(sentNote, withEditNote(continuing ? [] : keptBeforeNextMessage(session as any), fromSchedule ? userText : withPickedSkill(withReplyQuotes(quotes, userText), asker?.kind === "person" ? asker.who : undefined)))), msg.voice === true && !fromSchedule && !isSharedServer(), session!.agent.state.messages))), promptOptions())));
				}
				if (!activePersistentWebTurn?.terminalReason) setActivePersistentWebTurnTerminalReason("completed");
				await flushSessionEvents();
				returnUntakenSteers();
				if (session === sessionAtPromptStart) keepAnswerNote(activePersistentWebTurn?.turnId === persistentTurnId ? activePersistentWebTurn : null);
				// A message the model could not answer goes back to the person (failed-prompt-step-back.ts); after Stop, only one no attempt answered.
				// A message the runtime asked again, once it shortened the conversation, stays where it is.
				const askedAgain = overflowRecovery ? await stopLimit.race(overflowRecovery) : false;
				overflowRecovery = undefined;
				// A turn an away limit stopped, even in a wait to ask again, keeps its message above under the stop's line.
				// A scheduled prompt was the app's: it is never handed to anyone.
				if (!fromSchedule && session === sessionAtPromptStart && !askedAgain && !activePersistentWebTurn?.awayLimit) {
					// A message with files goes back with their names when nothing was put in front of it (a transfer is the room's).
					const shownAtSend = readShownPrompt(msg.shown);
					const withFiles = shownAtSend?.files.length && userText === String(msg.text ?? "") ? { typed: shownAtSend.text, wire: userText, files: shownAtSend.files.map((file) => file.name) } : undefined;
					returnedPrompt = await stopLimit.race(stepBackFromFailedPrompt(session as any, { stopped: activePersistentWebTurn?.terminalReason === "cancelled" || activePersistentWebTurn?.stoppedByServer === true, shown: userText, ...(withFiles ? { withFiles } : {}) }));
				}
				// The notes in front of a message that stayed in the conversation were given; one handed back gave none.
				if (returnedPrompt === undefined && session === sessionAtPromptStart) try { notesGiven?.(); } catch (error) { app.log.warn({ err: error }, "failed to mark the conversation's notes as given"); }
				// A message handed back to the box got no answer, and a turn whose last attempt failed did not finish, whatever stayed above:
				// either ends failed, never as a finished response.
				const lastMessage = sessionAtPromptStart?.agent.state.messages.at(-1);
				const endedFailed = stoppedForQuota || overflowUnanswered || (lastMessage?.role === "assistant" && lastMessage.stopReason === "error");
				if ((returnedPrompt || endedFailed) && activePersistentWebTurn?.turnId === persistentTurnId && activePersistentWebTurn.terminalReason === "completed") activePersistentWebTurn.terminalReason = "failed";
				// A detached turn skips the auto-summarize recovery prompt: it is a
				// rescue for a user watching an answer that never came, and nobody is watching.
				// A turn that did not finish cleanly skips it too: after Stop, the
				// tool-only shape IS the cancellation, not a missing answer, and the
				// recovery would start a fresh paid turn the user just declined.
				if (!detachedFromClient && session === sessionAtPromptStart && activePersistentWebTurn?.terminalReason === "completed") {
					await stopLimit.race(maybeAutoSummarizeToolTurn());
				}
				// Every answer's end, also one that failed or was stopped and so sent no usage: after the step back, which takes a message handed back out of the conversation.
				sendContextReading();
			} catch (e) {
				// The turn was refused after the edit's guard passed: the saved conversation still holds the message and its answer.
				if (edit && !persistentTurnId) {
					reply({ type: "edit_refused", replaces: edit.replaces, reason: "running", held: heldShownTo(fromReq, persistentAgentIdForSession, readHeldMessages(persistentAgentIdForSession, persistentConversationId)) });
					return;
				}
				// Sent while an answer is still running: only this window hears of it, and the running turn is left alone. The page
				// puts back the message the refusal names, its own; on a shared room, an answer for someone else is named as a
				// message sent into it is. The store's own sentence never reaches a page.
				if ((e as any)?.code === "turn_running" && !persistentTurnId) {
					const runningFor = claimedCookingTurn?.asker ?? activePersistentWebTurn?.asker;
					// An answer that isn't the sender's own took the room first: the message waits in the line.
					if (mayJoinLine() && !(runningFor && answersFor(from!, runningFor))) return joinTheLine();
					const answering = isSharedServer() && from && runningFor && !answersFor(from, runningFor) ? askedByOf(runningFor) : undefined;
					// While a scheduled answer runs the page keeps the message queued, to go next, instead of in its box.
					reply({ type: "error", code: "turn_running", message: ANSWER_RUNNING, ...(typeof msg.id === "string" ? { id: msg.id } : {}), ...(answering ? { answering } : {}), ...(scheduledTurn ? { scheduledAnswer: true } : {}) });
					return;
				}
				promptDiagnosticsPendingTurn = undefined;
				if (e instanceof TurnEndForced) {
					endedByForce = true;
					if (activePersistentWebTurn) cutActiveTurn(activePersistentWebTurn);
					return;
				}
				if (!activePersistentWebTurn?.terminalReason) setActivePersistentWebTurnTerminalReason("failed");
				// A room that can't read its own files says so with its code, so the page can put the message back.
				if ((e as any)?.code === "room_files_unreadable") {
					const refused = { type: "error", message: (e as Error).message, code: "room_files_unreadable", ...(typeof msg.id === "string" ? { id: msg.id } : {}) };
					// On a shared server, a page's message refused before its turn began: no other page saw it, so only its own hears
					// of it. A schedule's or the line's start keeps the turn's frame, which its own refusal reads.
					if (!persistentTurnId && isSharedServer() && !fromSchedule && !fromLine) reply(refused);
					else sendTurnFrame(refused);
					return;
				}
				// The turn's failure frame belongs to the turn stream, so a
				// session that stepped back in sees it live (or in the replay).
				// A window the room moved on from: the room keeps the message and offers Reload.
				const credential = failedTurnCredential(String((session as any)?.model?.provider ?? ""), (e as Error).message);
				const credentialKey = credential === "signed-out" ? undefined : credential;
				noteKeyOutcome(String((session as any)?.model?.provider ?? ""), credential, activePersistentWebTurn?.startedAt);
				const failed = { type: "error", message: (e as Error).message, ...(credentialKey ? { credentialKey } : {}), ...((e as any)?.code === "conversation_moved" ? { code: "conversation_moved" } : {}), ...(typeof msg.id === "string" ? { id: msg.id } : {}) };
				// On a shared server, a page's start refused before its turn began (a Remember reading, a room moved on) says so in
				// the room's own words, on that page alone: no other page saw the message, and no model was asked yet. A schedule's
				// or the line's start keeps the turn's frame, so a schedule refused this way waits for its next tick.
				if (!persistentTurnId && isSharedServer() && !fromSchedule && !fromLine) reply(failed);
				else sendTurnFrame(failed);
				// Refused before the message reached the conversation (no key at all): the room said why, and only typed text is held for its sender, not sent.
				const typedOnly = userAuthoredPromptText(String(msg.text ?? ""));
				if (!fromSchedule && (e as any)?.code !== "conversation_moved" && leafBeforePrompt !== undefined && (session as any)?.sessionManager?.getLeafId?.() === leafBeforePrompt && typedOnly.trim() && typedOnly.trim() === promptText.trim()) returnedPrompt = { text: typedOnly.trim(), ...refusedCredential((session as any)?.model, credential) };
				sendContextReading();
			} finally {
				// Refused before its turn began: no settle comes to end a session bound for it.
				if (!persistentTurnId) {
					if (editTaken) editedAnswerEnded(persistentAgentIdForSession, [], "handed-back");
					endSessionLeftDuringRebind();
				}
				if (persistentTurnId) {
					returnUntakenSteers();
					const turn = activePersistentWebTurn?.turnId === persistentTurnId ? activePersistentWebTurn : null;
					if (turn) turn.promptSettled = true;
					// Read before the turn ends, while no switch can move it.
					const answeredOn = (session as any)?.model as { provider: string; id: string } | undefined;
					roomActiveAt = Date.now();
					if (fromLine) uiContext.declineUnansweredAfter(null, "");
					if (fromSchedule && scheduledTurn === fromSchedule) {
						scheduledTurn = null;
						uiContext.declineUnansweredAfter(null, "");
						if (fromSchedule.toolsBefore && session === fromSchedule.toolsBefore.session) session?.setActiveToolsByName(fromSchedule.toolsBefore.names);
						fromSchedule.ended = { turnId: persistentTurnId, reason: turn?.terminalReason ?? "failed", stoppedByServer: turn?.stoppedByServer === true, text: turnTrace.finalAssistantText ?? "", declined: autoDeclinedQuestions.titles().slice(fromSchedule.declinedBefore ?? 0) };
					}
					// A stop that sees the turn over still waits until its page has the message back.
					const handedBack = returnedPrompt && !fromLine ? holdStopForLastWords() : undefined;
					const landsAfterFinish = keyedTurn?.steps === turnSteps && keyedTurn.endedWhole === true;
					const endedTurnId = persistentTurnId;
					const dropLanded = () => { if (landsAfterFinish) dropRunningRecord(persistentAgentIdForSession, persistentConversationId, endedTurnId); };
					let owesLanding = false;
					try { finishPersistentAgentTurn(persistentAgentIdForSession, persistentConversationId, { turnId: persistentTurnId, terminalReason: turn?.terminalReason ?? "failed", keepsRecord: landsAfterFinish }); } catch {}
					try { editedAnswerEnded(persistentAgentIdForSession, session?.sessionManager.getBranch() ?? [], returnedPrompt ? "handed-back" : turn?.terminalReason === "completed" ? "whole" : "cut"); } catch (error) { app.log.warn({ err: error }, "the reminder an edited message had set was not taken back"); }
					answerFolders.end();
					answerSites.end();
					openRoomBrowser(persistentAgentIdForSession)?.rests();
					answerFree = false;
					void roomBox?.endTurn();
					void windowsBox?.endTurn();
					if (returnedPrompt && !fromLine) messageWayBack = new Promise((resolve) => { held.wayBackEnds = resolve; });
					if (turnWindingDown?.turnId === persistentTurnId) { turnWindingDown.finish(); turnWindingDown = null; }
					if (endHostAfterAnswer) {
						endHostAfterAnswer = false;
						try { socket.close(); } catch {}
					}
					// Handed back unanswered, the message carries its note again when it is sent again.
					if (returnedPrompt && sentNote) setAnswerNote(sentNote);
					// After the finish, so the message it hands back can be sent at once. It goes to no box, where the next answer
					// would bury it and a reload lose it: its words become its sender's held message, marked not sent, page open or not
					// (giveBack: a line turn's from runLineHead, a page's once its turn has landed, below).
					const sender = returnedPrompt && roomSocket && !fromLine && from ? authorOfPerson(pagePerson(from.req)) : undefined;
					if (returnedPrompt && fromLine) fromLine.returned = returnedPrompt;
					if (returnedPrompt && lastPromptTurnStart) lastPromptTurnStart.promptKept = false;
					// Land the detached outcome right after the turn-state finish:
					// writePersistentAgentThread asserts no turn is in flight (the
					// same order scheduled background execution uses). New
					// connections still cannot slip in between — the acquire path
					// refuses while this room is in detachedCookingRooms, and a
					// reattach binds to the SETTLED handle from here on.
					const cookingHandle = detachedFromClient ? detachedCookingHandle : null;
					// Two different questions. Adopted: a session claimed the cooking
					// turn and is watching it live, so the settle hands it the signal
					// and its lock and the replay buffer follow the adoption rules
					// below; a claimant still mid-bind is NOT adopted yet and needs
					// the buffer kept for its settled replay. Watched: adopted, or a
					// newer session on this very conversation (mid-bind included),
					// which decides only how the answer lands (no parking, no unseen
					// marker for a conversation somebody is inside), or a person who
					// watched the answer end before the stop closed the connection.
					// A connection that only hands messages over watches nothing.
					const adoptedByLiveSession = !!(cookingHandle && cookingHandle.adopterConnectionId);
					const nobodyLooks = onlyHandsOver();
					const watchedByAdopter = (adoptedByLiveSession && !adopterOnlyHandsOver(cookingHandle)) || newerSessionWatchesThisConversation() || leftAfterAnswerEndedInStop;
					if (cookingHandle) {
						// Settle the handle FIRST, synchronously with the landing:
						// a connection consulting the registry after this line binds
						// to a settled thread, never onto a stream about to vanish.
						cookingHandle.settled = true;
						if (detachedCookingTurnHandles.get(persistentAgentIdForSession) === cookingHandle) detachedCookingTurnHandles.delete(persistentAgentIdForSession);
					}
					const keyedSettle = keyedTurn?.steps === turnSteps ? keyedTurn : null;
					// Who stopped it, only when their Stop ended it: one that came as it ended on its own did nothing.
					const stoppedBy = turn?.terminalReason === "cancelled" ? turn.stoppedBy : undefined;
					if (keyedSettle) {
						// Stop after the model finished: the last message lands as the page showed it.
						if (revealCutAtSettle !== undefined) {
							keyedSettle.steps.cutLastMessage(revealCutAtSettle);
							applyRevealCut(revealCutAtSettle);
						}
						if (partRevealNoteAtSettle) setAnswerNote({ kind: "stop", shown: partRevealNoteAtSettle });
						partRevealNoteAtSettle = undefined;
						try {
							// A message the room offered back lands once the page says it kept it above; one refused before it reached the conversation lands nothing.
							// Kept in the room's folder, so the window that answers may be another one, after a restart too.
							if (returnedPrompt?.id !== undefined) {
								if (!conversationClosed()) writeKeptLanding(persistentAgentIdForSession, persistentConversationId, keyedLandingItemsOf(keyedSettle, turn?.terminalReason ?? "failed", { watched: true, stopCut: false }));
								// The message waits in the room as not sent, which nobody was there to see. On a shared server that is its writer's alone, and the mark would be everyone's.
								const missed = detachedFromClient ? !watchedByAdopter : nobodyLooks;
								if (missed && turn?.terminalReason === "failed" && !turn.stoppedByServer && !isSharedServer()) recordPersistentAgentUnseenLandedAnswer(persistentAgentIdForSession, { threadId: persistentConversationId, turnId: persistentTurnId, terminalReason: "failed" });
							} else if (returnedPrompt === undefined) {
								// A server stop's cut says so in the file, as the close-time landing of an old-style turn does: the page's own line may never be saved.
								const stopCut = turn?.stoppedByServer === true;
								const watched = (!detachedFromClient && !stopCut && !nobodyLooks) || watchedByAdopter;
								const terminalReason = turn?.terminalReason ?? "failed";
								const stopped = terminalReason === "cancelled" || terminalReason === "disconnect_cancelled";
								const cutUntold = endedByForce && stopped && !stopCut && !stoppedBy && cutLeftUntold(keyedSettle.key, turn?.linesAtStop, detachedFromClient ? watchedByAdopter : socket.readyState === socket.OPEN && !nobodyLooks);
								const landing = keyedLandingItemsOf(keyedSettle, terminalReason, { watched, stopCut, awayLimit: turn?.awayLimit, cutUntold });
								const unseen = watched && !turn?.askedAtStop ? null : { turnId: persistentTurnId, terminalReason, stoppedEarly: turn?.askedAtStop === true || (stopCut && terminalReason !== "completed") };
								try {
									landKeyed(landing, unseen);
								} catch (error) {
									// The answer stands on the page and nowhere else: kept as soon as it can be, and said there where the person can help.
									app.log.warn({ err: error }, "an answer waits to be kept");
									// Somebody may be in the conversation again by then.
									owesLanding = true;
									oweLanding(() => { landKeyed(landing, newerSessionWatchesThisConversation() ? null : unseen); dropLanded(); });
									if (isDiskFullError(error)) sendToWatcher({ type: "error", code: DISK_FULL_CODE, message: answerNotKeptWords() });
								}
							}
						} catch (error) {
							app.log.warn({ err: error }, "failed to land keyed persistent-room turn");
						}
						if (!owesLanding) dropLanded();
					} else if (detachedFromClient) {
						// A message the step back handed back says its own line on the way in.
						try { landDetachedTurnOutcome(persistentTurnId, turn?.terminalReason ?? "failed", { watchedByAdopter, handedBack: returnedPrompt?.id !== undefined }); } catch (error) { app.log.warn({ err: error }, "failed to land detached persistent-room turn outcome"); }
					}
					// Post-stream tail: a turn that ran to its COMPLETED end with
					// the client still attached has its answer only client-side
					// until the debounced persist fires. Snapshot what a close-time
					// landing would need; detached turns just landed above, and
					// error/cancel settles keep today's behavior, except a turn a
					// server stop ended, whose partial the page may never save. A
					// message handed back to the box lands nothing: its failed
					// attempts went with it.
					if (!keyedSettle && !detachedFromClient && returnedPrompt === undefined && (turn?.terminalReason === "completed" || (turn?.terminalReason === "failed" && turn.stoppedByServer === true))) {
						const settledFinalText = turnTrace.finalAssistantText.trim();
						settledTurnLandingSnapshot = settledFinalText
							? { turnId: persistentTurnId, finalAssistantText: settledFinalText, anchorItemId: turnStartAnchorItemId, earlierPromptsAfterAnchor: turnStartEarlierPrompts, userText: currentTurnUserTextForLanding, ...(typeof activePersistentWebTurn?.startedAt === "number" ? { startedAt: activePersistentWebTurn.startedAt } : {}), settledAt: Date.now(), stepLog: turnSteps, ...(turn?.terminalReason === "failed" && turn.stoppedByServer === true ? { stoppedByServer: true as const } : {}) }
							: null;
						// The client can leave between the last frame and this settle
						// (the turn already read "completed", so the close handler did
						// not detach it, and it found no snapshot to land). Land now,
						// or the answer would exist nowhere and the conversation would
						// never be parked.
						if (revealCutAtSettle !== undefined) applyRevealCut(revealCutAtSettle);
						if (settledTurnLandingSnapshot && socket.readyState !== socket.OPEN) landSettledTurnIfUnpersisted();
					}
					revealCutAtSettle = undefined;
					if (activePersistentWebTurn?.turnId === persistentTurnId) {
						// What the session file holds is the model's; the answers of a message it lacks (refused, or lost before
						// the save) stay in the stored queue, and a take-out after it goes through.
						settleTransfers();
						promptTransfers = [];
						learnTypedOwed = undefined;
						activePersistentWebTurn = null;
					}
					releaseRoomQuestions();
					turnProgress.stepNow = undefined;
					// Sent with Memory off: what the turn added is marked before any close carries the marks to a new file.
					// An answer that took a "forget" is marked the same way from right after her message, whatever it did, so no learn
					// saves a note about the request from its steps; her message stays to be learned.
					const markedOff = sentForMarks && (sentForMarks.memoryOff || ((forgetTurn.ran || forgetTurn.repeatsOff) && !isSharedServer())) ? { ...((forgetTurn.ran || forgetTurn.repeatsOff) && forgetTurn.sent ? forgetTurn.sent.at : sentForMarks), memoryOff: true } : null;
					if (markedOff && session) {
						try {
							await markTurnSentWhileOff(persistentAgentIdForSession, (session as any).sessionManager?.getSessionFile?.(), markedOff, (session as any).sessionManager?.getBranch?.() ?? []);
						} catch (error) {
							app.log.warn({ err: error, agentId: persistentAgentIdForSession }, "a turn sent with Memory off could not be marked");
						}
					}
					const closing = oneChatOn(persistentAgentIdForSession) ? startCloseAtTurnEnd() : Promise.resolve();
					// A failed message goes back once that close is done, so its offer settles in the file the conversation goes on in.
					if (returnedPrompt && !fromLine) {
						const failed = returnedPrompt;
						handingBack = closing.then(() => giveBack(failed, sender)).finally(() => { handingBack = null; handedBack?.(); });
						await handingBack;
					}
					// Said in a line after the answer, in each reader's words; a line that can't be written changes nothing else.
					if (stoppedBy) try { appendRoomChangeLine(persistentAgentIdForSession, { kind: "stopped", by: stoppedBy }); } catch (error) { app.log.warn({ err: error }, "failed to write who stopped the answer"); }
					serverHooks().answerLanded?.(persistentAgentIdForSession);
					// A window that stepped back into the answer (its claimant) was shown it whole, as this connection was.
					if (!isSharedServer()) tellLanded(persistentAgentIdForSession, persistentConversationId, [connectionId, ...(cookingHandle?.claimantConnectionId ? [cookingHandle.claimantConnectionId] : [])]);
					tellAnswering(persistentAgentIdForSession, persistentConversationId, connectionId, null);
					// The message is done, so a session bound for it after every page left ends with it.
					if (!detachedFromClient) endSessionLeftDuringRebind();
					// The answer is over, and with it any away limit a removal or an absent asker armed while others stayed in the room.
					if (!detachedFromClient) clearAwayLimits();
					// Detached settle: this connection's ownership ends here — the
					// away limits, the cooking flag, this closure's own lock record
					// (owner-checked, so inert after an adoption takeover) and the
					// session all wind down. The claimed lock record is released
					// only when nobody is inside; a live adopter keeps it as its
					// ordinary session lock, released by ITS close handler.
					if (detachedFromClient) {
						releaseLiveConnectionForStop();
						clearAwayLimits();
						detachedCookingRooms.delete(persistentAgentIdForSession);
						if (persistentRoomLiveSessions.get(persistentAgentIdForSession) === liveSessionHandle) persistentRoomLiveSessions.delete(persistentAgentIdForSession);
						releaseRoomLockNow();
						if (adoptedByLiveSession) {
							// Hand the adopter the settle signal so it rebinds
							// its session against the landed history.
							try { adopterOnSettled?.(); } catch (error) { app.log.warn({ err: error }, "adopted-turn settle callback failed"); }
						} else if (cookingHandle?.claimantConnectionId) {
							// A claimant is ALIVE mid-bind (redetach clears the
							// claimant when one dies): the lock record it took over
							// is about to be its ordinary session lock, released by
							// its own close handler. Releasing it here would strand
							// that live session lock-less the moment its bind
							// finishes onto the settled thread.
						} else {
							try { adopterReleaseLock?.(); } catch {}
						}
						cookingTurnSink = null;
						adopterOnDisplaced = null;
						if (!sessionDisposed) {
							sessionDisposed = true;
							void endRoomSession(session as any);
						}
					}
					// Buffer lifecycle: the replay buffer dies with
					// the turn, on EVERY connection, attached or detached, so an
					// idle tab never retains its last turn's stream. The one
					// exception is a claimant still alive mid-bind, whose settled
					// replay needs the buffer; its phase two releases it after
					// replaying (and its disconnect drops the closure either way).
					const keepReplayBufferForPendingClaim = !!(cookingHandle && cookingHandle.claimantConnectionId && !adoptedByLiveSession);
					if (!keepReplayBufferForPendingClaim) releaseTurnFrameBuffer();
					stopLimit.turnEnded();
					if (endedByForce) {
						// Nobody is there any more to answer what a step that went on still asks.
						uiContext.detach(LEFT_ROOM_QUESTIONS_SENTENCE);
						if (!detachedFromClient && !endingForBoundary) retireConnection();
					}
					if (learningMoved) try { memorySwitchLineAfterAnswer(persistentAgentIdForSession, persistentConversationId, learningMoved === "on"); } catch (error) { app.log.warn({ err: error }, "the chat's line for Learning could not be written"); }
					// Another folder was chosen in it: saved before the next message is taken. Every page reads Files again.
					try {
						const now = worksThereNow(persistentAgentIdForSession);
						if (now) tellRoomRenamed(persistentAgentIdForSession);
						if (now?.stays) sendWorksThere(now);
					} catch (error) { app.log.warn({ err: error }, "the room goes on in the folder it had"); }
					// The answer has landed: the room learns behind it (memory-learn.ts), never in front of her next message. Only
					// a turn that ended with an answer: a message offered back to the box, or one left above with no answer, is
					// never learned, and a learn's line must not land between it and its failure line.
					if (returnedPrompt === undefined && turn?.terminalReason !== "failed") requestLearn(persistentAgentIdForSession, persistentConversationId, !fromSchedule && (learnNowAsked || meansTheOneBefore(userAuthoredPromptText(String(msg.text ?? "")))) ? "now" : "mark");
					// The room's old summaries become notes behind a message of hers that was answered, never behind a schedule's.
					if (returnedPrompt === undefined && !fromSchedule && answeredOn && turn?.terminalReason === "completed") convertSummariesAfterAnswer(persistentAgentIdForSession, persistentConversationId, { provider: answeredOn.provider, model: answeredOn.id });
					// A room nobody named gets its name from what the person just wrote.
					if (returnedPrompt === undefined && !fromSchedule && answeredOn && turn?.terminalReason === "completed") nameRoomAfterAnswer(persistentAgentIdForSession, userAuthoredPromptText(String(msg.text ?? "")), { provider: answeredOn.provider, model: answeredOn.id });
					// Her next pause begins with this answer, whatever becomes of this connection.
					armPauseLearn(persistentAgentIdForSession, persistentConversationId);
					learnNowAsked = false;
				}
			}
		} else if (msg.type === "abort") {
			// Stop after a reattach cancels the ADOPTED turn, which runs in
			// the detaching connection's closure, through the same cancelling
			// machinery a never-left session uses. Claimant-checked: a session
			// another window displaced falls through to its own (idle) session,
			// so its Stop can never abort a stream someone else is watching.
			const cooking = claimedCookingTurn;
			const shown = readShownChars(msg.shown);
			if (!mayStop()) return;
			// Send now cuts the answer for the person's next message, which then goes; a plain Stop keeps theirs from starting.
			const stopper = from && isSharedServer() && msg.forNext !== true ? authorOfPerson(pagePerson(from.req)) : undefined;
			if (stopper) holdLineOfPerson(stopper);
			if (msg.forNext !== true) for (const waiting of stopsBeforeStart.values()) if (waiting.from === from) waiting.stop = { by: stopper };
			if (cooking && !cooking.settled && cooking.claimantConnectionId === connectionId) {
				await cooking.stop(connectionId, shown, msg.forNext === true, stopperOf());
			} else {
				returnUntakenSteers(msg.forNext !== true);
				markStop(msg.forNext === true, shown);
				await abortActivePersistentWebTurn("cancelled");
			}
		} else if (msg.type === "steer") {
			// A message sent while the room answers. An adopted answer runs in
			// the detaching connection's closure, so its steer goes through the
			// handle, claimant-checked like its Stop.
			const read = readSteerRequest(msg);
			const cooking = claimedCookingTurn;
			// Only the person the answer is for adds to it; another person's message is refused, naming them, and goes back to their box.
			const asker = cooking ? cooking.asker : activePersistentWebTurn?.asker;
			if (from && asker && !answersFor(from, asker)) {
				reply({ type: "steer_refused", id: read.id, answering: askedByOf(asker) });
				return;
			}
			const request = remoteDeviceForSession ? { ...read, device: remoteDeviceForSession.id } : read;
			const routed = cooking && !cooking.settled && cooking.claimantConnectionId === connectionId
				? await cooking.steerTurn(connectionId, request, from && pagePerson(from.req), from)
				: await routeSteer(request, from);
			if (routed.type !== "steer_refused") heldSentOn();
			reply(routed);
		} else if (msg.type === "steer_withdraw") {
			const id = typeof msg.id === "string" ? msg.id : "";
			const cooking = claimedCookingTurn;
			// Only the person the answer is for takes back what they added to it.
			const asker = cooking ? cooking.asker : activePersistentWebTurn?.asker;
			if (from && asker && !answersFor(from, asker)) {
				reply({ type: "steer_withdraw_refused", id });
				return;
			}
			const out = cooking && !cooking.settled && cooking.claimantConnectionId === connectionId
				? await cooking.withdrawSteer(connectionId, id)
				: await withdrawSteer(id);
			// A held message sent again and taken back out of the answer: removed, an ending (noted, its record's copy erased,
			// then gone); taken back to edit, held again as it was, for the page's edit of it to replace.
			if (out && resendingCopyOf(id)) {
				try {
					if (msg.edit === true) clearResending(persistentAgentIdForSession, persistentConversationId, [id]);
					else endHeldCopies(persistentAgentIdForSession, persistentConversationId, [id]);
				} catch (error) { app.log.warn({ err: error }, "a held message taken back out of the answer could not be settled"); }
				tellHeld();
			}
			reply(out ? { type: "steer_withdrawn", id, edit: msg.edit === true } : { type: "steer_withdraw_refused", id });
		} else if (msg.type === "stop_reveal") {
			// Stop after the model finished, while the page still showed the rest: the page's frozen copy is the record.
			if (!mayStop()) return;
			stopReveal(readShownChars(msg.shown));
		} else if (msg.type === "consult") {
			const consultId = String(msg.consultId ?? "").trim();
			if (!consultId) return;
			// §8.6: overflow must reach the client as a DISTINGUISHABLE error (a
			// machine-readable `code`), so the card can render the "no longer fits"
			// state without string-matching the message. The stop's refusal carries
			// its own code; other errors carry none.
			const consultError = (message: string, code?: string) => reply({ type: "consult_error", consultId, message, ...(code ? { code } : {}) });
			// The rooms' answers waiting in this conversation for the person's next message, as the server keeps them.
			const storedTransfers = (): string[] => {
				try { return readConsultHandoffQueue(getPersistentAgentThread(persistentAgentIdForSession, persistentConversationId)?.pendingHandoffs); } catch { return []; }
			};
			// A consult queued behind the answer is sent the moment it ends: it waits for that turn to wind down, as a message does.
			const windingDown = windingDownForThisWindow();
			if (windingDown) {
				await withinLimit(windingDown, TURN_WINDING_DOWN_WAIT_MS, () => undefined);
				if (socket.readyState !== socket.OPEN || sessionDisposed || refusedNow()) return;
			}
			// Several rooms asked at once, on the desktop only (round-table-run.ts).
			const severalAsked = roundTableRooms(msg.targetRoomId);
			const notTogether = severalAsked && roundTableRefusal(severalAsked, persistentAgentIdForSession);
			if (notTogether) return consultError(notTogether);
			// Asked after the wait, so a person whose access to it ended meanwhile is refused: once the consult is registered below,
			// the end of their access ends it. Awaited only when it answers later, so that a Stop read with its consult still finds it.
			const answer = serverHooks().roomRefusal?.(fromReq, String(msg.targetRoomId ?? "").trim());
			const refused = answer instanceof Promise ? await answer : answer;
			if (refused) return consultError(refused.message, refused.code);
			if (serverStopping()) {
				consultError(SERVER_STOPPING_SENTENCE, SERVER_STOPPING_CODE);
				return;
			}
			// Start gate: a consult may not start while this room is answering.
			// (The reverse is allowed — prompts process normally during a consult.)
			// An adopted cooking turn counts as answering too. On a shared server
			// only the person's own answer holds it back: a consult writes into
			// this room only through the transfers a later message of theirs lists.
			const answering = claimedCookingTurn && !claimedCookingTurn.settled ? claimedCookingTurn : activePersistentWebTurn;
			// A page's message on its way to its turn counts as answering too: in a one-chat room it waits for the close at the
			// last turn's end and the shortening before it, and its turn begins only after. Each such message is kept in
			// stopsBeforeStart from its arrival until its turn begins or its handling ends, however it ends.
			const starting = [...stopsBeforeStart.values()].some((waiting) => !isSharedServer() || !from || (!!waiting.from && answersFor(from, askerOf(waiting.from))));
			if (starting || (answering && (!isSharedServer() || !from || (!!answering.asker && answersFor(from, answering.asker))))) {
				consultError("This room is answering right now. Wait for the current turn to finish, then consult.");
				return;
			}
			// One consult at a time for each person in a conversation; one that ended stays on their card until they dismiss or add it.
			const asker = from ? askerOf(from) : undefined;
			const before = heldConsultOf(persistentAgentIdForSession, persistentConversationId, asker);
			if (before?.outcome.phase === "streaming") {
				consultError(CONSULT_ALREADY_RUNNING);
				return;
			}
			// On the desktop its answer joins the conversation's queue for the next message: with the queue full it could join nowhere.
			if (!isSharedServer() && storedTransfers().length >= CONSULT_HANDOFF_MAX_PENDING) {
				consultError(ANSWERS_WAITING_FULL);
				return;
			}
			// On the desktop the asked room reads this chat: a delete left half done is finished first, as before a message, so its
			// close comes before the read below; while it can't finish, this window's session may still hold the words.
			if (!isSharedServer()) {
				try { settleRoom(persistentAgentIdForSession); } catch { /* still waiting: refused below */ }
				if (deleteWaits(createPersistentAgentInstance(persistentAgentIdForSession).rootDir)) {
					consultError(DELETE_MESSAGES_WAITS_SENTENCE);
					return;
				}
			}
			// Stopped while it waited: it ends as stopped, and the asked room is never asked.
			const stoppedEarly = stoppedBeforeHeld.findIndex((stop) => stop.consultId === consultId && sameAsker(stop.asker, asker));
			if (stoppedEarly >= 0) {
				stoppedBeforeHeld.splice(stoppedEarly, 1);
				consultError(CONSULT_STOPPED_BY_YOU);
				return;
			}
			const targetRoomId = String(msg.targetRoomId ?? "").trim();
			// Asked as sent, so buildConsultAnswer refuses one over its length before any model call; the card keeps the length a consult takes.
			const question = String(msg.question ?? "");
			// Whether Memory was off as the question arrived, or the page showed it off: with the switch as it is when the answer
			// joins, it decides whether the answer stays out.
			const askedOff = turnAtSend(persistentAgentIdForSession, null, msg.memoryOff === true).memoryOff;
			// Held for its asker from here: it runs on when they leave, and their card shows it when they come back.
			const consult: HeldConsult = { roomId: persistentAgentIdForSession, conversationId: persistentConversationId, asker, consultId, targetRoomId, question: question.slice(0, CONSULT_QUESTION_MAX_CHARS), card: readConsultCard(msg.card, before, targetRoomId), started: null, text: "", outcome: { phase: "streaming" }, abort: new AbortController(), stoppedBy: null, ...(askedOff ? { askedOff: true as const } : {}) };
			holdConsult(consult);
			const releaseConsultForStop = trackRunningWork("consult", () => consult.abort.abort());
			// Its end, as its card shows it now and when its asker comes back.
			const consultEnded = (message: string, code?: string) => {
				consult.outcome = { phase: consult.stoppedBy === "you" ? "stopped" : "failed", message, ...(code ? { code } : {}) };
				sendConsultFrame(consult, { type: "consult_error", consultId, message, ...(code ? { code } : {}) });
			};
			const consultStopped = () => (consult.stoppedBy && consult.stoppedBy !== "you" ? consultEnded(consult.stoppedBy.message, consult.stoppedBy.code) : consultEnded(consult.stoppedBy === "you" ? CONSULT_STOPPED_BY_YOU : "The consult was cancelled."));
			// The whole answer joins the conversation (joinConsultAnswer), and every page of its asker shows it from the frame.
			// One the conversation already holds joins nothing more; one that cannot join ends failed, saying why, and nothing
			// of it is written.
			const joinConsult = (end: { text: string; l1bFingerprint: unknown; generatedAt: unknown; table?: RoundTable }) => {
				const fingerprint = end.l1bFingerprint as { algorithm?: unknown; value?: unknown } | undefined;
				// What keeps it here, as its block tells the room: noteConsultAtJoin's own rule, read once for both.
				const keptOut = askedOff || consult.readKeptOut === true || turnAtSend(persistentAgentIdForSession, null).memoryOff;
				const keeping = isSharedServer() ? "remember" : keptOut ? "out" : "learns";
				const { item, block } = end.table ? roundTableJoinOf({ consultId, table: end.table, question: consult.question, requestedAt: consult.card.requestedAt, now: new Date(), keeping }) : consultJoinOf({
					consultId,
					targetRoomId: consult.targetRoomId,
					displayName: consult.started?.targetDisplayName ?? consult.targetRoomId,
					exchanges: [...consult.card.exchanges, {
						question: consult.question,
						answer: String(end.text ?? ""),
						l1bFingerprint: typeof fingerprint?.algorithm === "string" && typeof fingerprint.value === "string" ? { algorithm: fingerprint.algorithm, value: fingerprint.value } : null,
						generatedAt: typeof end.generatedAt === "string" ? end.generatedAt : null,
						asOfCheckpointAt: consult.card.asOfCheckpointAt,
						requestedAt: consult.card.requestedAt,
					}],
					now: new Date(),
					keeping,
				});
				let joined: ReturnType<typeof joinConsultAnswer>;
				// Read from a chat holding a message learning never reads, its item is marked kept out too (refeedsKeptOutAnswer).
				const joining = consult.readKeptOut ? { ...item, keptOut: true } : item;
				try {
					noteConsultAtJoin(persistentAgentIdForSession, persistentConversationId, { itemId: item.id, block }, keptOut);
					joined = joinConsultAnswer(persistentAgentIdForSession, persistentConversationId, { item: joining, block });
				} catch (error) {
					app.log.warn({ err: error }, "an asked room's answer could not join the conversation");
					joined = { joined: false, reason: "missing" };
				}
				if (!joined.joined && joined.reason !== "already") return consultEnded(joined.reason === "full" ? ANSWERS_WAITING_FULL : CONSULT_NOT_JOINED);
				dropConsult(consult, "you");
				const stored = getPersistentAgentThread(persistentAgentIdForSession, persistentConversationId);
				const shown = stored?.items.find((each) => String((each as { id?: unknown } | null)?.id ?? "") === item.id) ?? item;
				sendConsultFrame(consult, { type: "consult_joined", consultId, item: shown, pendingTransfers: readConsultHandoffQueue(stored?.pendingHandoffs) });
			};
			// The asked room reads this chat too, on the desktop, with the rooms' answers that joined it: those the person's
			// next message will bring come from the conversation's stored queue, as answer blocks only. On a shared server the
			// asked room's members may not be in this chat: it stays here. When the chat held what learning keeps out, the answer,
			// which can repeat it, joins kept out too, and so does a follow-up's, which re-feeds an answer that joined kept out.
			// A part closed since this window bound (a delete's, say) leaves its session on the old file, which may still hold
			// what the close left out: the chat is read from the file the conversation names now, as a message's turn is.
			const chatForAsked = async () => {
				if (!isSharedServer() && (workspaceRebindInFlight || boundOnClosedFile())) await startSessionRebind().catch(() => {});
				const chatSession = (session as any)?.sessionManager;
				const waiting = storedTransfers();
				const read = isSharedServer() ? undefined : consultChatOf(chatSession, waiting);
				const refed = Array.isArray(msg.priorExchanges) ? msg.priorExchanges.map((exchange: { answerMarkdown?: unknown } | null) => String(exchange?.answerMarkdown ?? "")) : [];
				if (read && (chatHeldKeptOut(persistentAgentIdForSession, persistentConversationId, read, waiting, !!chatSession && !chatSession.getSessionFile?.()) || refeedsKeptOutAnswer(persistentAgentIdForSession, persistentConversationId, refed))) consult.readKeptOut = true;
				return read?.chat;
			};
			let consulted: { room: string; model: PersistentAgentModelLock } | undefined;
			try {
				if (severalAsked) {
					// This room's own model compares: it reads the answers with the person's next message anyway.
					const here = getPersistentAgentStatusForMaintenance(persistentAgentIdForSession);
					const model = consultedRoomModel(here.id, here.displayName || here.id);
					const remote = !!(fromReq as any).exxRemoteDevice;
					const chat = await chatForAsked();
					const table = await runRoundTable({
						id: consultId,
						question,
						roomIds: severalAsked,
						fromRoomId: persistentAgentIdForSession,
						...(chat ? { chat } : {}),
						compareOn: model,
						bill: { agent: persistentAgentIdForSession, kind: "consult" },
						...(remote ? { hidden: (roomId: string) => remoteRoomExposure.isHidden(roomId) } : {}),
						signal: consult.abort.signal,
						onTable: (now) => {
							consult.table = now;
							if (!consult.started) {
								consult.started = { targetDisplayName: namesTogether(now.seats.map((seat) => seat.name)), model };
								sendConsultFrame(consult, { type: "consult_started", consultId, targetRoomId, targetDisplayName: consult.started.targetDisplayName, model });
							}
							sendConsultFrame(consult, { type: "consult_table", consultId, table: now });
						},
					});
					if (consult.abort.signal.aborted) return consultStopped();
					if (!table.seats.some((seat) => seat.state === "answered")) return consultEnded(NOBODY_ANSWERED);
					const end = { text: roundTableText(table), l1bFingerprint: null, generatedAt: new Date().toISOString(), table, warnings: [] };
					consult.outcome = { phase: "done", end };
					sendConsultFrame(consult, { type: "consult_end", consultId, ...end });
					return joinConsult(end);
				}
				// A room hidden from the paired device that asks ends as a missing room does, before anything of it is read.
				if ((fromReq as any).exxRemoteDevice) {
					const targetId = validatePersistentAgentId(targetRoomId);
					if (remoteRoomExposure.isHidden(targetId)) throw new Error(`persistent agent not found: ${targetId}`);
				}
				const targetStatus = getPersistentAgentStatusForMaintenance(targetRoomId);
				const model = consultedRoomModel(targetStatus.id, targetStatus.displayName || targetStatus.id);
				// A room someone else owns is named with whose it is, as on its card (shared-room-label.ts).
				const label = sharedRoomLabel(targetStatus.displayName || targetStatus.id, roomSharingOf(fromReq, targetStatus.id).sharing);
				consulted = { room: label, model };
				consult.started = { targetDisplayName: label, model };
				sendConsultFrame(consult, { type: "consult_started", consultId, targetRoomId: targetStatus.id, targetDisplayName: label, model });
				const chat = await chatForAsked();
				const response = await buildConsultAnswer(
					// §8.1: the client holds the conversation; `priorExchanges` re-feeds
					// B's own earlier Q/A. buildConsultAnswer validates the wire shape
					// + backstop cap (§8.6) before use.
					{ targetAgentId: targetStatus.id, fromRoomId: persistentAgentIdForSession, question, priorExchanges: msg.priorExchanges, targetLifecycleStatus: targetStatus.status },
					model,
					async (prompt, modelLock) => {
						// Whose bill it is, taken while room A stands: deleting it cuts the consult, whose usage is written after.
						const billedTo = serverHooks().usageOwner?.(persistentAgentIdForSession, "consult");
						let workerResult: Awaited<ReturnType<typeof runIsolatedPersistentAgentWorker>>;
						try {
							workerResult = await runIsolatedPersistentAgentWorker({
								workerSystemPrompt: prompt,
								triggerPrompt: CONSULT_TRIGGER_PROMPT,
								modelLock,
								resolveExpectedModel: resolveConsultModel,
								workerLabel: "consult worker",
								callKind: "consult",
								attribution: { agent: persistentAgentIdForSession, kind: "consult" },
								emptyTextError: "consult worker produced no text",
								cwd: REPO_ROOT,
								agentDir: getAgentDir(),
								modelRegistry: getWebChatModelRegistry(),
								signal: consult.abort.signal,
								// Nobody may be watching: an unwatched answer's limits bound what it spends.
								timeoutMs: DETACHED_TURN_LIMIT_MS,
								idleTimeoutMs: DETACHED_TURN_SILENCE_MS,
								firstIdleTimeoutMs: DETACHED_TURN_SILENCE_MS,
								onEvent: (event: any) => {
									if (event?.type !== "message_update") return;
									const update = event.assistantMessageEvent;
									if (update?.type === "text_delta" && typeof update.delta === "string" && !consult.abort.signal.aborted) {
										consult.text += update.delta;
										sendConsultFrame(consult, { type: "consult_delta", consultId, delta: update.delta });
									}
								},
							});
						} catch (error) {
							// A call cut short is paid for too: what it used bills to this room, as a finished one does.
							const spent = (error as { usage?: Parameters<typeof recordWorkerUsage>[3] }).usage;
							if (spent) recordWorkerUsage(persistentAgentIdForSession, "consult", modelLock, spent, undefined, billedTo);
							if (error instanceof IsolatedPersistentAgentWorkerTurnError && error.reason !== undefined) consult.stoppedBy ??= CONSULT_TOO_LONG;
							throw error;
						}
						// Consult usage bills to this room (room A), not the consulted room.
						recordWorkerUsage(persistentAgentIdForSession, "consult", modelLock, workerResult.usage, undefined, billedTo);
						return workerResult;
					},
					{ resolveModelWindow: consultModelWindow, ...(chat ? { chat } : {}) },
				);
				if (consult.abort.signal.aborted) {
					consultStopped();
				} else {
					const end = {
						text: response.answerMarkdown,
						l1bFingerprint: response.source.l1bFingerprint,
						generatedAt: response.source.generatedAt,
						...(response.consultUsage ? { usage: response.consultUsage } : {}),
						warnings: response.warnings,
					};
					consult.outcome = { phase: "done", end };
					// On the desktop the whole answer then joins this conversation here, the server its only writer: the item and its
					// block in one write, then the consult is the conversation's and no longer held. On a shared server it stays on
					// its asker's card until they add it.
					sendConsultFrame(consult, { type: "consult_end", consultId, ...end });
					if (!isSharedServer()) joinConsult(end);
				}
			} catch (e) {
				if (consult.stoppedBy || consult.abort.signal.aborted) {
					consultStopped();
				} else if (e instanceof ConsultPromptOverflowError) {
					// §8.6: the stacked conversation no longer fits B's context. Tag the
					// error so the card disables the follow-up input and shows the
					// "no longer fits" state instead of a generic failure.
					consultEnded((e as Error).message, "prompt_overflow");
				} else {
					// The consulted room's model not on this account, or no longer served: the plain line, the codes to the log.
					const refused = consulted && (notOnAccountLine(e, consulted.model, { room: consulted.room }) ?? notOfferedLine(e, consulted.model, { room: consulted.room }));
					if (refused) app.log.warn({ ...providerFailureLogFields(e, consulted?.model.provider) }, "the provider refused the consulted room's model");
					consultEnded(refused || (e as Error).message);
				}
			} finally {
				releaseConsultForStop();
			}
		} else if (msg.type === "consult_abort") {
			// Unknown or stale consult ids are ignored — same discipline the
			// client applies to stale consult events. A stopped consult stays on its card.
			const consultId = String(msg.consultId ?? "").trim();
			const held = heldConsultOf(persistentAgentIdForSession, persistentConversationId, from ? askerOf(from) : undefined);
			if (!held || held.consultId !== consultId) {
				if (!consultId) return;
				const asker = from ? askerOf(from) : undefined;
				const theirs = stoppedBeforeHeld.filter((stop) => sameAsker(stop.asker, asker));
				const oldest = theirs.length >= STOPPED_BEFORE_HELD_KEPT ? theirs[0] : undefined;
				stoppedBeforeHeld = [...stoppedBeforeHeld.filter((stop) => stop !== oldest), { asker, consultId }];
				return;
			}
			if (held.outcome.phase !== "streaming") return;
			// Several rooms asked: going on without one of them, or without the comparison, stops nothing else.
			if (typeof msg.skip === "string") {
				skipAtRoundTable(consultId, msg.skip);
				return;
			}
			held.stoppedBy ??= "you";
			held.abort.abort();
		} else if (msg.type === "consult_done") {
			// Dismiss or Add: the consult is no longer kept, and every page of its asker drops its card; one still answering stops.
			const consultId = String(msg.consultId ?? "").trim();
			const held = heldConsultOf(persistentAgentIdForSession, persistentConversationId, from ? askerOf(from) : undefined);
			if (!held || held.consultId !== consultId) return;
			dropConsult(held, "you");
			sendConsultFrame(held, { type: "consult_gone", consultId });
		} else if (msg.type === "consult_remove") {
			// On the desktop, the person takes an answer that joined this conversation back out, before any message brought it
			// to this chat's model: on this connection, so it is settled before a message sent after it. Once one did, it stays.
			if (isSharedServer()) return;
			const consultId = String(msg.consultId ?? "").trim();
			let removed: { pendingHandoffs: string[] } | null = null;
			// A turn finishing without a page, or one this page stepped back into, carries its messages' answers too: they live in the connection that began it.
			const cooking = claimedCookingTurn ?? detachedCookingTurnHandles.get(persistentAgentIdForSession) ?? null;
			const onTheirWay = [...claimedTransfers(), ...(cooking && !cooking.settled && cooking.conversationId === persistentConversationId ? cooking.claimedTransfers() : [])];
			try { removed = removeJoinedConsult(persistentAgentIdForSession, persistentConversationId, consultId, onTheirWay, unsavedSessionEntries()); } catch (error) { app.log.warn({ err: error }, "an answer that joined the conversation could not be taken out"); }
			if (removed) reply({ type: "consult_removed", consultId, pendingTransfers: removed.pendingHandoffs });
		}
	};
	// Each frame's handling has its own key for who an answer it begins is for (room-answer-asker.ts). A message's
	// handling waits for the turn it began to end, so its end lets the reservation go, however it ended.
	let answerKeys = 0;
	const receiveSocketMessage = async (raw: Buffer, from?: RoomPage, fromSchedule?: ScheduledTurn, fromLine?: LineTurn) => {
		const answerKey = `${connectionId}:${++answerKeys}`;
		const begunBefore = turnsBegun;
		const held: HeldHandBack = {};
		try {
			await handleSocketMessage(raw, from, fromSchedule, answerKey, held, fromLine);
		} finally {
			// Its turn ran, so its words are the conversation's; or it was refused, and its words are held in their place.
			if (held.began || held.refused) held.letHeldGo?.();
			held.wayBackEnds?.();
			// A turn or a message to it may have ended a resend: landed, back, or taken back.
			settleResendingNow();
			stopsBeforeStart.delete(answerKey);
			releaseAnswerAsker(persistentAgentIdForSession, answerKey);
			// The room may be free for the line's next message now. A refused head may start after a turn that ran, or after
			// another message that ended without one (it may have held the room as it was prepared); never after its own try.
			if (roomSocket) setImmediate(() => resumeLine(turnsBegun !== begunBefore || (!fromLine && held.askedForAnswer === true)));
		}
	};

	// The room's waiting line pauses while a failed message's words are nowhere else but its step back (giveBack).
	let linePaused = false;
	// The failed message offered back is no longer offered: its landing goes, and every page is told it was handed back,
	// to its sender's held messages (`held`) or to the line. Its question is out of the stored conversation first, and
	// out of every later write, whichever way its words went: a page that saved it while its answer ran would otherwise
	// keep it beside the held copy, every other page's save naming it removed would be refused as another person's
	// message, and a begun one back in the line would read as taken. Its id comes from the landing, so a host that
	// started after the offer was kept names it too.
	// `stored`: with no landing (an offer the host found at open, after a kill), the stored question its words are.
	const endOffer = async (held: boolean, stored?: string): Promise<void> => {
		const landing = readKeptLanding(persistentAgentIdForSession, persistentConversationId);
		const question = [...(landing?.own ?? []).filter((item) => item.kind === "user" && (String(item.id) === landing?.key || String(item.id) === lastPromptTurnStart?.questionId)).map((item) => String(item.id)), ...(!landing && stored ? [stored] : [])];
		if (question.length) removeEditedAwayItems(persistentAgentIdForSession, persistentConversationId, question);
		const id = (landing?.own ?? []).find((item) => item.kind === "user" && String(item.id) === landing?.key)?.id ?? (!landing ? stored : undefined) ?? lastPromptTurnStart?.questionId;
		// The offer is settled first: a cut before its landing goes leaves a landing no offer names, which reserves its ids
		// until the next turn's start drops it; never an offer with no landing, which a host would give back again.
		if (session) await settleReturnedPrompt(session as any, false);
		dropKeptLanding(persistentAgentIdForSession, persistentConversationId);
		const outcome = { type: "returned_prompt_outcome", kept: false, ...(held ? { held: true } : {}), ...(id ? { id: String(id) } : {}) };
		if (roomSocket) roomSocket.send(JSON.stringify(outcome));
		// On the desktop, the page watching the turn: a reload while it ran adopted it.
		else sendToWatcher(outcome);
	};
	// The stored question an offer's words are: the conversation's newest message, its writer's (on the desktop, the one
	// person's), in those words, with no answer after it. None otherwise: an earlier message in the same words that had
	// its answer is never taken for it.
	const storedQuestionOf = (returned: ReturnedPrompt, author: MessageAuthor | undefined): string | undefined => {
		let items: unknown[] = [];
		try { items = getPersistentAgentThread(persistentAgentIdForSession, persistentConversationId)?.items ?? []; } catch { return undefined; }
		const kindOf = (item: unknown) => (item as { kind?: unknown } | null)?.kind;
		const at = items.map(kindOf).lastIndexOf("user");
		const newest = items[at] as { id?: unknown; text?: unknown; author?: unknown } | undefined;
		if (!newest || items.slice(at + 1).some((item) => kindOf(item) === "assistant")) return undefined;
		const writer = readMessageAuthor(newest.author);
		return typeof newest.id === "string" && (writer || author ? sameAuthor(writer, author) : true) && String(newest.text ?? "").trim() === returned.text.trim() ? newest.id : undefined;
	};
	const nameOf = (author: MessageAuthor): string => {
		try { return serverHooks().personName?.(author) ?? ""; } catch { return ""; }
	};
	// The one way a failed message's words go back to its sender, on both editions, a waiting message's (`entry`) and a
	// page's alike: held and marked not sent first, under an id no turn has used (heldIdFor, the same on a repeat after a
	// cut), and only then does its step back settle, and every page hears it (returned_prompt_outcome, held_changed). A
	// write that fails, or an id held already with other words, keeps the step back (`kept back`, tried again by
	// giveBackOffered) and a waiting message in the line, and the line waits: nothing runs past words that are nowhere else.
	giveBack = async (returned, author, entry, into = persistentConversationId) => {
		// From the message's own id (the waiting entry's, or the key of the landing its offer keeps), as serverHeldIds
		// reserves it for its sender while the message is the server's; with neither, the stored question it is (an offer
		// found at open after a kill keeps no landing), and the step back's own id only when none is there.
		const landingKey = readKeptLanding(persistentAgentIdForSession, persistentConversationId)?.key;
		const stored = entry || landingKey ? undefined : storedQuestionOf(returned, author);
		const source = entry?.id ?? landingKey ?? stored;
		const id = heldIdFor(source ?? returned.id ?? `${persistentConversationId}:${Date.now()}:${Math.random()}`);
		const files = (entry ? filesOfEntry(entry).files : returned.files) ?? [];
		const cause = heldCauseOf(returned);
		// On a shared server the held copy names the record's copy of its words, by the server's own id of the step back, which its ending erases.
		const record = isSharedServer() && returned.id ? [{ conversation: persistentConversationId, stepBack: returned.id }] : [];
		// Sent with Memory off, its held copy goes with it off, as a Try again of it would (messageSentOff: one the room can't find stays out).
		const sentOff = messageSentOff(persistentAgentIdForSession, persistentConversationId, source);
		const outcome = holdFailedWords(persistentAgentIdForSession, persistentConversationId, { id, text: entry ? lineWordsOf(entry) : returned.text, author, ...(source ? { from: source } : {}), ...(files.length ? { files } : {}), ...(cause ? { cause } : {}), ...(record.length ? { record } : {}), memoryOff: offWins(entry, { memoryOff: sentOff }) }, entry, into);
		if ("unwritten" in outcome) {
			app.log.warn({ err: outcome.unwritten }, "a failed message could not be held for its sender; the line waits");
			linePaused = true;
			return "kept back";
		}
		const { held } = outcome;
		if (!held && !entry) {
			linePaused = true;
			return "kept back";
		}
		try { await endOffer(held, stored); } catch (error) { app.log.warn({ err: error }, "a failed message's offer could not be ended"); }
		if (held && into === persistentConversationId) tellHeld();
		return held ? "held" : "in line";
	};
	// A failed message the conversation still holds stepped back, its words not yet held (a write that failed, or a cut
	// before it): back to its writer the same way, tried again whenever a host opens, a page joins, or a turn is about to
	// begin, whether a page of theirs is open or not. Until then the step back stays as it is, with its kept landing.
	const giveBackOffered = async (into = persistentConversationId): Promise<void> => {
		// Its words were deleted from its kept landing once its writer's period after losing the room ended (room-held-words.ts
		// deleteWordsOf): the offer ends, held for nobody, its record's copy erased through this session's writer.
		const withdrawn = readKeptLanding(persistentAgentIdForSession, persistentConversationId);
		if (isSharedServer() && withdrawn?.withdrawn && session) {
			endWithdrawnOffer(persistentAgentIdForSession, persistentConversationId, { sessionManager: (session as any).sessionManager });
			const outcome = { type: "returned_prompt_outcome", kept: false, id: withdrawn.key };
			if (roomSocket) roomSocket.send(JSON.stringify(outcome));
			return;
		}
		const offered = session ? returnedPromptOf(session as any) : undefined;
		if (!offered) return;
		if (readKeptLanding(persistentAgentIdForSession, persistentConversationId)?.withdrawn) {
			await endOffer(false);
			return;
		}
		let writer = lastMessageAuthor(session as any, returnedPromptFrom(session as any));
		// On a shared server a message the session names no writer for is held for the owner the room's record names, page
		// or none. With no owner on the record it stays as it is, and the line waits while it stands, as for one kept back:
		// the next turn's start would drop the landing its words are in.
		if (isSharedServer() && !writer) {
			try { writer = serverHooks().roomOwnerOnRecord?.(persistentAgentIdForSession); } catch {}
			if (!writer) {
				linePaused = true;
				return;
			}
		}
		await giveBack(offered, writer, undefined, into);
	};
	// On the desktop a step back found at open (a message left unanswered while the app was not running) is held now,
	// before the frames that waited for the room: its page hears it (held_changed) and takes its bubble away.
	if (!isSharedServer()) try { await giveBackOffered(); } catch (error) { app.log.warn({ err: error }, "a failed message could not be held for its sender"); }
	// The listener is live from here, so the hold ends: the queued frames go
	// through the same handler, in the order they arrived and before anything
	// that lands from now on, which makes an early first message merely early
	// rather than lost. A client that overran the bound is told so, because a
	// connection that silently ate some of its frames is worse than one that
	// says it could not keep them.
	pageSocket.off("message", holdFrameUntilListener);
	// A frame whose handling fails is that frame's fault alone: left to itself, the rejection would end the server with every other room's answer.
	const frameFailed = (error: unknown) => { app.log.error({ err: error }, "a frame of a room's connection failed"); };
	if (roomSocket) roomSocket.on("message", (raw: Buffer, from: RoomPage) => { receiveSocketMessage(raw, from).catch(frameFailed); });
	else socket.on("message", (raw: Buffer) => { receiveSocketMessage(raw).catch(frameFailed); });
	const replayHeldFrames = (frames: Buffer[], overflowed: boolean, from: RoomPage | undefined, to: (frame: unknown) => void) => {
		if (overflowed) {
			to({ type: "error", message: "too many messages arrived before the room finished opening; reload the room and send that again" });
		}
		if (frames.length > 0) {
			const held = frames.splice(0, frames.length);
			const failed = (e: unknown) => { app.log.warn({ err: e }, "failed to replay a frame received before the room finished opening"); };
			// A question to another room is handled until its answer ends: the frames after it go on once it is taken up, as
			// they would have arrived, so its Stop reaches it while it runs (or, before it is held, ends it as stopped).
			void held.reduce(
				(chain, raw) => chain.then(() => {
					const handled = receiveSocketMessage(raw, from);
					if (!isConsultFrame(raw)) return handled;
					handled.catch(failed);
				}).catch(failed),
				Promise.resolve(),
			);
		}
	};
	// A first page that left while the room opened, its host kept by a page joining, took its frames with it.
	if (!(roomSocket && firstPage && !roomSocket.has(firstPage))) replayHeldFrames(framesBeforeListener, framesBeforeListenerOverflowed, firstPage, send);

	// A page joining this room's live session (shared server): another person's is refused before any frame; one
	// joining mid-answer gets, in one synchronous block, the ready frame, the answer so far, the answered and waiting
	// questions, and only then the live frames, so none is missed and none comes twice.
	if (roomSocket) {
		const room = roomSocket;
		roomQuietSince = () => (roomAnswerReserved(persistentAgentIdForSession) || consultRunningIn(persistentAgentIdForSession) || autoSummaryRunning ? null : roomActiveAt);
		runScheduledAnswer = async (ask) => {
			if (ask.signal?.aborted) throw ask.signal.reason;
			const turn: ScheduledTurn = { ask };
			// The time limit cuts the answer as Stop does; the run then ends with the limit's own line.
			const cut = () => {
				if (scheduledTurn === turn) void abortActivePersistentWebTurn("cancelled");
			};
			ask.signal?.addEventListener("abort", cut, { once: true });
			try {
				await receiveSocketMessage(Buffer.from(JSON.stringify({ type: "prompt", id: scheduledAnswerKey(ask.runId), text: ask.prompt })), undefined, turn);
			} finally {
				ask.signal?.removeEventListener("abort", cut);
			}
			if (!turn.began) throw Object.assign(new Error(turn.refused?.message || "The room was answering."), { code: turn.refused?.code ?? "turn_running" });
			const model = getPersistentAgentThread(persistentAgentIdForSession, persistentConversationId)?.model;
			const spent = { model: model ? { provider: model.provider, model: model.model } : { provider: "", model: "" }, ...(turn.usage ? { usage: turn.usage } : {}) };
			if (ask.signal?.aborted) {
				ask.onCut?.(spent);
				throw ask.signal.reason;
			}
			if (turn.ended?.stoppedByServer) {
				ask.onCut?.(spent);
				throw Object.assign(new Error("The server stopped."), { code: SERVER_STOPPED_REASON });
			}
			const text = turn.ended?.text.trim() ?? "";
			if (turn.ended?.reason !== "completed" || !text) {
				// Stopped from a page or failed after it began: what it spent is still the run's.
				ask.onCut?.(spent);
				throw new Error(turn.refused?.message || "the scheduled answer did not finish");
			}
			// "Response ready" until a page in view has seen it: every page is told it landed, and one in view says so.
			try {
				recordPersistentAgentUnseenLandedAnswer(persistentAgentIdForSession, { threadId: persistentConversationId, turnId: turn.ended.turnId, terminalReason: "completed", origin: "scheduled-run" });
			} catch (error) {
				app.log.warn({ err: error }, "failed to mark a scheduled answer through the room as not yet seen");
			}
			room.send(JSON.stringify({ type: "scheduled_landed", conversationId: persistentConversationId }));
			return { threadId: persistentConversationId, model: spent.model, assistantText: text, ...(turn.usage ? { usage: turn.usage } : {}), ...(turn.ended.declined.length ? { declinedQuestions: turn.ended.declined } : {}) };
		};
		offerJoin(async (page, held, admitted) => {
			const toPage = (frame: unknown) => { try { page.socket.send(JSON.stringify(frame)); } catch {} };
			let answer: LiveSessionJoin | undefined;
			try { answer = await joinAnswer?.(page.req); } catch {}
			if (answer !== "admit") {
				// The edition's refusal, or none: no slot, a throw and a rejection close the page with no frame.
				const refusal = typeof answer === "object" && answer !== null ? answer : undefined;
				if (refusal) toPage({ type: "error", code: refusal.code, message: refusal.message });
				try { page.socket.close(refusal?.close.code, refusal?.close.reason); } catch { try { page.socket.close(); } catch {} }
				return;
			}
			// A model taken away since the host bound: a joining page gets the line a page's own bind would. An empty
			// conversation that a bind would move to the room's pick is let in: its first message moves it.
			let gone: RoomModelUnavailableError | null = null;
			try {
				gone = sharedServerConversationModelRefusal(getPersistentAgentThread(persistentAgentIdForSession, persistentConversationId)?.model);
				if (gone && emptyPersistentAgentThreadModelTarget(persistentAgentIdForSession, persistentConversationId, () => resolveRoomModel(persistentAgentIdForSession, "conversation").effective) !== null) gone = null;
			} catch {}
			if (gone?.reason === "not-offered") {
				toPage({ type: "error", code: gone.code, message: gone.message, provider: gone.provider, ...(gone.model ? { model: gone.model } : {}) });
				try { page.socket.close(); } catch {}
				return;
			}
			admitted();
			if (workspaceRebindInFlight) {
				try { await workspaceRebindInFlight; } catch {}
			}
			// Words left behind for this page's person (switched on again since the host opened, say) come along before its ready.
			await takeBack(tellHeld);
			if (page.socket.readyState !== page.socket.OPEN) return;
			if (retired) {
				try { page.socket.close(); } catch {}
				return;
			}
			const cooking = claimedCookingTurn && !claimedCookingTurn.settled && claimedCookingTurn.claimantConnectionId === connectionId ? claimedCookingTurn : null;
			const running = cooking !== null || (activePersistentWebTurn !== null && !activePersistentWebTurn.promptSettled);
			// Words still merging go into the record first, so the record this page is judged by is the one it is sent.
			turnFrameCoalescer.flush();
			if (running && !followsRecord(new URLSearchParams(connectQuery(page.req))) && (cooking ? cooking.record() : turnRecord) !== "whole") {
				toPage({ type: "error", code: "room_cooking", message: "This room is currently finishing a response in the background. The answer is saved into the conversation when it is done; open the room again then." });
				try { page.socket.close(); } catch {}
				return;
			}
			settleTransfers();
			let thread: ReturnType<typeof getPersistentAgentThread> | undefined;
			try { thread = getPersistentAgentThread(persistentAgentIdForSession, persistentConversationId); } catch {}
			const items: unknown[] | undefined = thread?.items;
			toPage(readyFrame({ notEditable: notEditableMessageId(session as any, items, lastUserItemIsScheduledPrompt(items)), waiting: cooking ? cooking.waiting(connectionId) : running ? waitingSteers() : [], reattaching: running, items, running: cooking ? cooking.messages() : running ? runningMessages() : [], pendingHandoffs: thread?.pendingHandoffs, consult: consultShownOn(persistentAgentIdForSession, persistentConversationId, page) }, page.req));
			if (running) {
				const keyedPrompt = keyedTurn && keyedTurn.steps === turnSteps && !keyedTurn.continued ? keyedTurn : null;
				const turnId = cooking?.turnId ?? activePersistentWebTurn?.turnId ?? "";
				const userText = cooking ? cooking.userText : keyedPrompt ? keyedPrompt.shown?.text ?? keyedPrompt.strippedText : currentTurnUserTextForLanding;
				const prompt = cooking ? (cooking.promptId !== undefined ? { promptId: cooking.promptId, promptFiles: cooking.promptFiles ?? [], promptCall: cooking.promptCall, ...quotesField(persistentAgentIdForSession, cooking.promptId) } : {}) : keyedPrompt ? { promptId: keyedPrompt.key, promptFiles: keyedPrompt.shown?.files ?? [], promptCall: keyedPrompt.shown?.call, ...quotesField(persistentAgentIdForSession, keyedPrompt.key) } : {};
				let anchorItemId = cooking ? cooking.anchorItemId : turnStartAnchorItemId;
				try { anchorItemId = earlierTurnsAnchorItemId(items ?? [], anchorItemId, cooking ? cooking.earlierPromptsAfterAnchor : turnStartEarlierPrompts); } catch {}
				const startedAt = cooking ? cooking.startedAt : activePersistentWebTurn?.startedAt;
				const fromMessage = (cooking ? cooking.record() : turnRecord) === "from-message";
				toPage({ type: "turn_reattach", turnId, conversationId: persistentConversationId, settled: false, ...prompt, ...(userText ? { userText } : {}), ...(anchorItemId !== undefined ? { anchorItemId } : {}), ...(typeof startedAt === "number" ? { startedAt } : {}), ...(fromMessage ? { fromMessage: true } : {}), now: Date.now(), waiting: waitingShownTo(page.req, cooking ? cooking.waiting(connectionId) : waitingSteers()) });
				for (const frame of cooking ? cooking.bufferedTurnFrames() : turnFrameBuffer) {
					try { page.socket.send(frame); } catch {}
				}
				toPage({ type: "turn_reattach_replay_done", turnId, questionsNext: true });
				const senders = sendersFrame(persistentAgentIdForSession, cooking ? cooking.authors() : runningTurnAuthors());
				if (senders) toPage(senders(page.req));
				const sendText = (text: string) => { try { page.socket.send(text); } catch {} };
				const asker = activePersistentWebTurn?.asker;
				const account = activePersistentWebTurn?.account;
				try {
					if (cooking) cooking.catchUpQuestions(connectionId, page, sendText);
					else {
						declineGoneAccountCards();
						uiContext.catchUp((frame) => sendText(questionFor(page, frame, asker, persistentAgentIdForSession, account)));
					}
				} finally { toPage({ type: "turn_reattach_questions_done", turnId }); }
			}
			held.stopHolding();
			// The room was closed while this page joined (its conversation moved, it went, its session ended): the page opens
			// the room again at once, saying nothing, as nothing was lost.
			if (!room.add(page)) {
				try { page.socket.close(RECONNECT_QUIETLY_CLOSE_CODE, "room_host_ended"); } catch {}
				return;
			}
			replayHeldFrames(held.frames, held.overflowed(), page, toPage);
		});
		followRoom = (conversationId) => {
			// After the whole move is written: a Forget has closed the old conversation, with its reason, by then.
			setImmediate(async () => {
				let forgot = false;
				try {
					const old = getPersistentAgentThread(persistentAgentIdForSession, persistentConversationId);
					forgot = old?.state === "closed" && old.closedReason === "memento";
				} catch {}
				// An offer still standing here goes back to its writer in the conversation the room is in now, before the pages
				// follow it there: no page opens this one again. Forget erases it with the rest.
				if (!forgot && !(activePersistentWebTurn && !activePersistentWebTurn.promptSettled)) {
					try { await giveBackOffered(conversationId); } catch (error) { app.log.warn({ err: error }, "a failed message's offer could not go with the room"); }
				}
				send({ type: "room_moved", conversationId, forgot });
				if (activePersistentWebTurn && !activePersistentWebTurn.promptSettled) endHostAfterAnswer = true;
				else room.close();
			});
		};
		// The waiting line (held-messages-store.ts): one message at a time, first come, first served, each answered as its
		// sender, while anyone is in the room; with nobody there it waits on disk for the next host. Before each start a
		// message whose sender may no longer use the room (personMayUseRoom: anything but yes) goes to their held list, and a
		// claimed one the conversation or the kept running turn already holds leaves the line (a cut came after its turn took it). A head refused
		// before any turn began (the room's model unavailable, say) waits in its place, and the line pauses until something
		// changes (`again`): nothing is dropped for it.
		let lineRunning = false;
		const mayUseRoom = (entry: LineEntry): boolean => senderMayUseRoom(persistentAgentIdForSession, entry.author);
		// The begun messages already said to stay in the line, so a full held list is logged once, not on every pass.
		const stayLogged = new Set<string>();
		const runLineHead = async (): Promise<void> => {
			for (;;) {
				const settled = settleLine(persistentAgentIdForSession, persistentConversationId);
				if ("unwritten" in settled) {
					// Its words are in the line alone: nothing runs past them until something changes.
					app.log.warn({ err: settled.unwritten }, "a failed message could not be held for its sender; the line waits");
					linePaused = true;
					return;
				}
				const newlyStaying = settled.staying.filter((id) => !stayLogged.has(id));
				for (const id of newlyStaying) stayLogged.add(id);
				if (newlyStaying.length) app.log.warn({ count: newlyStaying.length }, "a begun waiting message could not be held for its sender; it stays in the line");
				if (settled.out.length) tellLine();
				if (settled.held.length) tellHeld();
				if (settled.endsOffer) await endOffer(true);
				await giveBackOffered();
				if (linePaused) return;
				const head = claimLineHead(persistentAgentIdForSession, persistentConversationId);
				if (!head) return;
				tellLine();
				const turn: LineTurn = { entry: head, asker: { kind: "person", who: { ...head.author, name: nameOf(head.author) } } };
				const frame = { type: "prompt", id: head.id, text: head.text, ...(head.shown ? { shown: head.shown } : {}), ...(head.transfers ? { transfers: head.transfers } : {}) };
				await receiveSocketMessage(Buffer.from(JSON.stringify(frame)), undefined, undefined, turn);
				// Its turn ended: whatever became of it, the conversation has it now.
				if (turn.began) {
					// Handed back unanswered: the next message would bury the offer, so its words become its sender's held message
					// now, whether a page of theirs is open or not; past the held limits it goes back in the line, begun, until that
					// list has room.
					const back = turn.returned ? await giveBack(turn.returned, head.author, head) : "held";
					if (back === "held") try { dropLineEntries(persistentAgentIdForSession, persistentConversationId, [head.id]); } catch (error) { app.log.warn({ err: error }, "taking an answered message out of the waiting line failed"); }
					tellLine();
					return;
				}
				// Its sender lost the room while it waited to start, or an add-back held it for them: the settle holds it, and the
				// next one goes.
				if (!mayUseRoom(head) || turn.gone) continue;
				unclaimLineEntry(persistentAgentIdForSession, persistentConversationId, head.id);
				linePaused = true;
				tellLine();
				app.log.warn({ code: turn.refused?.code ?? "refused" }, "a waiting message could not start; the line waits");
				return;
			}
		};
		resumeLine = (again = false) => {
			if (again) linePaused = false;
			// A session ended on an open host (a rebind that failed, a cut) binds again with the head's message, as a page's would;
			// a page joining the room keeps it open for this, as it keeps the session at the bind.
			if (lineRunning || linePaused || retired || (sessionDisposed && socket.readyState !== socket.OPEN && !roomSocket?.joining()) || endingForBoundary || endHostAfterAnswer || serverStopping()) return;
			if (activePersistentWebTurn || scheduledTurn || autoSummaryRunning || (claimedCookingTurn && !claimedCookingTurn.settled)) return;
			lineRunning = true;
			void runLineHead()
				.catch((error) => { app.log.warn({ err: error }, "answering the waiting line failed"); })
				.finally(() => { lineRunning = false; });
		};
		// A line left on disk (the last page left, or the server stopped) goes on once this host is bound.
		resumeLine(true);
	}

	// Only a newer session on THIS conversation is watching a landing (a
	// reload, a second tab on the same conversation). A newer session on
	// another conversation means the person left this one for another:
	// nobody is looking at it, so the landing parks it as standby and records
	// the unseen marker like any landing nobody watched.
	const newerSessionWatchesThisConversation = (): boolean => {
		const otherLiveSession = persistentRoomLiveSessions.get(persistentAgentIdForSession);
		return !!otherLiveSession && otherLiveSession !== liveSessionHandle && !otherLiveSession.handsOver && otherLiveSession.conversationId === persistentConversationId;
	};
	/** The connection that took this answer on came only to hand messages over. */
	const adopterOnlyHandsOver = (cooking: DetachedCookingTurnHandle | null): boolean => {
		const live = persistentRoomLiveSessions.get(persistentAgentIdForSession);
		return !!live?.handsOver && live.connectionId === cooking?.adopterConnectionId;
	};

	// Lands the settled answer the client never persisted: from the close
	// handler when the client dies inside the persist window, and from the
	// settle path itself when the client had already left between the last
	// frame and the settle (the close handler ran before the snapshot
	// existed, so nobody else would land it). Idempotent: a thread that
	// already carries the answer is left alone.
	const landSettledTurnIfUnpersisted = (): void => {
		const closeLandingSnapshot = settledTurnLandingSnapshot;
		settledTurnLandingSnapshot = null;
		if (!closeLandingSnapshot) return;
		try {
			const persisted = getPersistentAgentThread(persistentAgentIdForSession, persistentConversationId);
			// An answer stopped before any of it showed has no text to look for: the turn's prompt says whether the page saved it.
			const unsaved = closeLandingSnapshot.finalAssistantText
				? !threadItemsCarryAssistantText(persisted?.items, closeLandingSnapshot.finalAssistantText)
				: !(persisted?.items ?? []).some((item: any) => item?.kind === "user" && String(item.text ?? "").trim() === closeLandingSnapshot.userText.trim());
			if (persisted && persisted.state !== "closed" && unsaved) {
				// A partial the stop cut lands as cut: the stop's line, parked, marked unseen. Only a newer session inside the conversation watches it.
				const stopCut = closeLandingSnapshot.stoppedByServer === true;
				landDetachedTurnOutcome(closeLandingSnapshot.turnId, stopCut ? "failed" : "completed", { snapshot: closeLandingSnapshot, watchedByAdopter: (!stopCut && serverStopping() && !liveSessionHandle.handsOver) || newerSessionWatchesThisConversation() });
			}
		} catch (error) {
			app.log.warn({ err: error }, "failed to land the settled turn answer on close");
		}
	};

	socket.on("close", () => {
		app.log.info("ws client disconnected");
		// The record's writer goes back with the host; a turn that cooks on keeps lending it until its session ends (then
		// the erase opens the record itself), or a host that opens next lends its own.
		if (!turnKeepsCookingOnClose()) lentRecord?.();
		// A disconnect no longer cancels an in-flight
		// turn. The session keeps cooking with the room lock held; pending and
		// future interactive dialogs reject the way scheduled background work
		// does, and the prompt handler lands the finished answer into the
		// thread file, then releases the lock and disposes the session.
		if (turnKeepsCookingOnClose()) {
			detachedFromClient = true;
			// Still detached, so the lock, the stop's wait and the landing stay with the turn; it lands as watched, as a settled answer closed by the stop does.
			leftAfterAnswerEndedInStop = serverStopping() && !liveSessionHandle.handsOver && answerAlreadyEnded((session as any)?.agent?.state?.messages);
			detachedCookingRooms.add(persistentAgentIdForSession);
			declinedByStop = false;
			// The questions wait for the person, unless only the page that left could answer them.
			if (activePersistentWebTurn?.asker?.kind === "page") uiContext.detach(LEFT_ROOM_QUESTIONS_SENTENCE);
			else uiContext.away();
			armAwayLimits();
			// Register the reattach handle, so a session stepping
			// back into the room adopts this cooking turn instead of bouncing.
			// Methods run in THIS closure; the registry entry dies at settle.
			const keyedPrompt = keyedTurn && keyedTurn.steps === turnSteps && !keyedTurn.continued ? keyedTurn : null;
			const handle: DetachedCookingTurnHandle = {
				conversationId: persistentConversationId,
				turnId: activePersistentWebTurn?.turnId ?? "",
				// The turn's own prompt, which a landing restores: the consent text follows the newest taken message.
				// A keyed question goes back as its bubble showed it, by id.
				userText: keyedPrompt ? keyedPrompt.shown?.text ?? keyedPrompt.strippedText : currentTurnUserTextForLanding,
				...(keyedPrompt ? { promptId: keyedPrompt.key, promptFiles: keyedPrompt.shown?.files ?? [], promptCall: keyedPrompt.shown?.call } : {}),
				anchorItemId: turnStartAnchorItemId,
				earlierPromptsAfterAnchor: turnStartEarlierPrompts,
				...(typeof activePersistentWebTurn?.startedAt === "number" ? { startedAt: activePersistentWebTurn.startedAt } : {}),
				...(activePersistentWebTurn?.asker ? { asker: activePersistentWebTurn.asker } : {}),
				...(activePersistentWebTurn?.account !== undefined ? { account: activePersistentWebTurn.account } : {}),
				cardStand: scheduledCardStandOf,
				settled: false,
				claimantConnectionId: null,
				adopterConnectionId: null,
				bufferedTurnFrames: () => [...turnFrameBuffer],
				record: () => turnRecord,
				releaseReplayBuffer: () => releaseTurnFrameBuffer(),
				claim: (claimant, releaseLock, onDisplaced, onPhone) => {
					if (handle.claimantConnectionId !== claimant) {
						// A previous claimant's lock record was just taken over; its
						// release is owner-checked, so invoking it only stops that
						// connection's now-pointless heartbeat.
						if (adopterReleaseLock) { try { adopterReleaseLock(); } catch {} }
						// Whoever held the claim is displaced: a live ADOPTER stops
						// receiving frames (the new claimant replays the buffer)
						// and is told, so its window never freezes busy; a claimant
						// still MID-BIND is told too (the hook it registered at its
						// own claim), so it never proceeds as a silent lock-less
						// session during a cooking turn.
						const displaced = adopterOnDisplaced;
						// Words already written reach the displaced adopter before it is told.
						turnFrameCoalescer.flush();
						handle.adopterConnectionId = null;
						cookingTurnSink = null;
						adopterOnSettled = null;
						adopterOnDisplaced = null;
						// The windows that only follow the answer name the screen it is on now.
						answerOnPhone = onPhone;
						tellQueuedBeside(persistentAgentIdForSession, persistentConversationId, connectionId);
						try { displaced?.(onPhone); } catch {}
					}
					handle.claimantConnectionId = claimant;
					adopterReleaseLock = releaseLock;
					adopterOnDisplaced = onDisplaced;
				},
				adopt: (claimant, sink, hooks) => {
					if (handle.settled || handle.claimantConnectionId !== claimant) return false;
					handle.adopterConnectionId = claimant;
					cookingTurnSink = sink;
					adopterOnSettled = hooks.onSettled;
					adopterOnDisplaced = hooks.onDisplaced;
					detachedCookingRooms.delete(persistentAgentIdForSession);
					return true;
				},
				redetach: (claimant) => {
					if (handle.settled || handle.claimantConnectionId !== claimant) return;
					handle.adopterConnectionId = null;
					// The claimant is GONE (its close handler is the only caller):
					// clearing it lets the settle path release the lock record it
					// left behind, and distinguishes this from a claimant still
					// alive mid-bind, whose lock the settle must NOT touch.
					handle.claimantConnectionId = null;
					cookingTurnSink = null;
					adopterOnSettled = null;
					adopterOnDisplaced = null;
					// Nobody is inside again: the questions wait for the person; a stop's own words stay, and what it declines from here is noted as away.
					declinedByStop = false;
					if (!serverStopping()) uiContext.away();
					detachedCookingRooms.add(persistentAgentIdForSession);
					// Memento must still be able to quiesce the re-detached turn.
					persistentRoomLiveSessions.set(persistentAgentIdForSession, liveSessionHandle);
					// Limits a viewing-only device left running keep counting from the person's own leave.
					if (!awayLimits?.everyone) armAwayLimits();
				},
				attachQuestions: (claimant, canAnswer, authority) => {
					if (handle.settled || handle.adopterConnectionId !== claimant) return;
					// Somebody is watching again: the away limits stand down, except where a viewing-only device, which can't
					// stop the answer, watches a room on Auto without protection, whose commands go on with nobody to stop them:
					// there they keep counting, or start again where someone who could stop it stood them down.
					if (canAnswer || !unprotectedOnAutoNow()) standDownAwayLimits();
					else if (!awayLimits?.everyone) armAwayLimits();
					if (serverStopping()) return;
					// No page can answer an answer that only its own page, gone with everyone, could: its questions are declined, the room's own too.
					// A viewing-only device sees the cards, and every frame it sends is dropped: they keep waiting for the person.
					if (handle.asker?.kind === "page") uiContext.detach(LEFT_ROOM_QUESTIONS_SENTENCE);
					else if (canAnswer) uiContext.attach(authority);
					else uiContext.away(authority);
				},
				catchUpQuestions: (claimant, page, sendTo) => {
					if (handle.settled || handle.adopterConnectionId !== claimant) return;
					const asker = activePersistentWebTurn?.asker;
					const account = activePersistentWebTurn?.account;
					declineGoneAccountCards();
					uiContext.catchUp((frame) => sendTo(questionFor(page, frame, asker, persistentAgentIdForSession, account)));
				},
				answerQuestion: (claimant, id, value, answeredBy, lasting) => {
					if (handle.adopterConnectionId !== claimant) return;
					uiContext.resolveResponse(id, value, answeredBy, lasting);
				},
				stop: (claimant, shown, forNext = false, stopper) => {
					// Claimant-checked exactly like adopt/redetach: a displaced
					// connection's Stop must never abort the stream the CURRENT
					// adopter is watching.
					if (handle.settled || handle.claimantConnectionId !== claimant) return Promise.resolve();
					if (stopper && activePersistentWebTurn) activePersistentWebTurn.stoppedBy = stopper;
					returnUntakenSteers(!forNext);
					markStop(forNext, shown);
					return abortActivePersistentWebTurn("cancelled");
				},
				cut: () => (handle.settled ? Promise.resolve() : cutRunningAnswer()),
				stopRevealPart: (claimant, partId, shown, stopper) => {
					if (handle.settled || handle.claimantConnectionId !== claimant) return;
					if (stopper && activePersistentWebTurn) activePersistentWebTurn.stoppedBy = stopper;
					stopRevealPart(partId, shown);
				},
				windingDown: windingDownOfThisTurn,
				landedItemId: () => landedThroughItemId,
				waiting: (claimant) => (handle.settled || handle.claimantConnectionId !== claimant ? [] : waitingSteers()),
				steerTurn: (claimant, request, who, page) => {
					if (handle.settled || handle.claimantConnectionId !== claimant) return Promise.resolve({ type: "steer_refused" as const, id: request.id });
					return routeSteer(request, page, who);
				},
				withdrawSteer: (claimant, id) => (handle.settled || handle.claimantConnectionId !== claimant ? Promise.resolve(false) : withdrawSteer(id)),
				holdSteersAway: () => (handle.settled ? Promise.resolve() : holdSteersAway()),
				authors: runningTurnAuthors,
				messages: runningMessages,
				claimedTransfers: () => (handle.settled ? [] : claimedTransfers()),
			};
			detachedCookingHandle = handle;
			detachedCookingTurnHandles.set(persistentAgentIdForSession, handle);
			app.log.info({ agentId: persistentAgentIdForSession }, "ws client disconnected mid-turn; finishing the response in the background");
			return;
		}
		// Post-stream tail: the turn settled "completed" while this client
		// watched, but the client-authored persist may never have fired (the
		// debounce rearms on every reveal tick; the first write with the answer
		// lands ~500ms after the last one). If the finished answer is not in
		// the thread file, land it through the same machinery a detached turn
		// uses: supersede-safe write, standby parking, unseen marker. Skipped
		// whenever a client write already carried the answer, so a pagehide
		// keepalive save that won the race makes this a no-op; a save that
		// LOSES the race merges in the PUT handler instead of clobbering. When
		// a newer connection already took the room over (reload), the landing
		// still writes the answer but keeps the room's state and records no
		// marker, exactly like a watched adopter landing. While the server
		// stops, the close is the stop's, or comes in its wait after the page
		// watched the answer end, so the landing counts as watched too; a
		// partial the stop cut does not, since it lands as cut.
		landSettledTurnIfUnpersisted();
		void disposeSessionAfterAbortIfNeeded("disconnect_cancelled").catch((error) => {
			app.log.warn({ err: error }, "persistent-room disconnect cleanup failed");
			if (!sessionDisposed && session) {
				sessionDisposed = true;
				void endRoomSession(session as any);
			}
		});
	});
	// Every page left while the first bind started the session's extensions: that close came before the handler above, so
	// nothing would end this session, and it stayed in memory with its whole chat for as long as the app ran.
	// A message that came first keeps it, and ends it once it is done.
	if (socket.readyState !== socket.OPEN && !roomSocket?.joining() && stopsBeforeStart.size === 0) await disposeSessionAfterAbortIfNeeded();
});

