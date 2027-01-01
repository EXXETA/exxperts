import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentProps, type CSSProperties, type ReactNode } from "react";
import { flushSync } from "react-dom";
import type { RoomLook } from "../../web-server/src/room-look-choice";
import { lastWroteIn, openRoomWaits, whoseRoomLabel, withOpenRoomWords } from "./room-row-words";
import type { RoomIdea } from "./components/room-ideas";
import { CreateRoomDialog, RoomsSidebar, type SidebarRoomWays, type SidebarScreen } from "./components/rooms-sidebar";
import { Finder } from "./components/finder";
import { asksFirst, filesFirst, whenAsked } from "./files-first";
import { useFinderJump } from "./finder-jump";
import { PanelCountsOf } from "./room-panel-counts";
import { useRoomModelComesAndGoes } from "./room-model-comes-and-goes";
import { FirstRun } from "./components/first-run";
import { FirstRunLater, useFirstJobLater } from "./components/first-run-later";
import { AttachmentsBrowser, giveFocusToSideButton, PanelOpener } from "./components/attachments-panel";
import { downloadFolderFile, findFolderFile, type FolderFileShown, type FilesAsShown, foldersRead, NOT_DOWNLOADED_LINE, notOpenedLine, readFoldersAhead, takeAction } from "./components/folder-files";
import { PANEL_FILE_DRAG, type PanelFile, readPanelFileDrag } from "./panel-file-drag";
import { setSettingsOpener } from "./components/settings-words";
import { type GuidePlace, setGuidePlaceOpener } from "./guide-places";
import { BrowserPanel } from "./components/room-browser";
import { MemoryImportHost, roomForImport, saveAlong } from "./components/memory-import";
import { MemoryPanel } from "./components/memory-tab";
import type { FileAbout } from "./components/file-head";
import { slidesForRoom } from "./slides-for-room";
import { FileLine } from "./components/file-line";
import { fileExtension } from "./components/file-peek";
import { deleteFolderFile, folderFilesChanged, onLeftUnsaved, putBackFolderFile, renameFolderFile } from "./folder-changes";
import { AssetViewerFooter, fileDownloadUrl, FolderFileFooter } from "./components/asset-viewer-footer";
import { ToastStack, type ToastView } from "./components/toast-stack";
import { isRoomFromRoomLine, NewRoomFromRoomDialog, RoomLinesContext, type RoomLinesActions } from "./components/new-room-from-room";
import { NEW_ROOM_REFUSALS, UNDO_FAILED } from "./new-room-from-room-copy";
import { useNewSince } from "./new-since";
import { noticeTimeout } from "./notice-timeout";
import { RoomAsksNote, type RoomThatAsks } from "./components/room-asks-note";
import { readReviseConflicts, reviseConflictSentence } from "../../web-server/src/revise-conflict-notice";
import { modelNotOnAccountSentence, providerAccountName } from "../../web-server/src/model-not-on-account";
import { credentialGoneOf, credentialGoneWhy, credentialGoneWords, providerCredentialClause, roomModelUnavailableLine, sharedCredentialState, type CredentialKey } from "../../web-server/src/model-not-offered";
import { browserStepNowOf, computerWaitOf, connectorPlaced, pythonWaitOf } from "../../web-server/src/web-client-event-projection";
import { RECONNECT_QUIETLY_CLOSE_CODE } from "../../web-server/src/close-codes";
import { deletableMessages } from "../../web-server/src/deletable-message";
import { assetDisplayTitle, assetTemplateShortName, projectAssetRows, rowShelfFileName, shelfTruthForRoom, type AssetLedgerRowInput, type AssetRowView, type ShelfFileRowInput } from "./assets-panel";
import { commitRoomFileDelete, fileNotAdded, fileToBase64, listRoomFiles, onRoomFilesChanged, renameRoomFile, roomFileUrl, saveRoomFileToFolder, stageRoomFileDelete, undoRoomFileDelete, uploadRoomFile, type RoomShelfFile } from "./room-files-api";
import { chooseSystemFolder, fetchPersistentRoomWorkspaceDefault, NO_FOLDER_WINDOW_CODES, savePersistentRoomWorkspaceDefault } from "./persistent-room-workspace-api";
import { shownRoomName } from "../../web-server/src/room-name";
import { ROOM_FILES_PREFIX, roomControls, SHARED_ROOM_EDIT_WORDS, sharedRoomLabel } from "../../web-server/src/shared-room-label";
import { ROOM_MODEL_READ_ONLY_LINE, RoomReadOnly, roomModelsDamagedSentence } from "./room-read-only";
import { CONVERSATION_TOO_LARGE } from "../../web-server/src/thread-items-by-id";
import { fetchMemoryEntries, memoryChangedElsewhere, onMemoryChanged, onMemoryWritten } from "./memory-entries-api";
import { readLinesAhead, roomNotesMissed } from "./room-notes-now";
import { readRecentAhead } from "./memory-take-back";
import { readArchiveAhead } from "./components/memory-notes";
import { linkedRoomDef, noteBoxDef, noteViewDef, ROOMS_CHANGED_EVENT, roomTopbarControlsFor, type NotePerson } from "./room-additions";
import { copyAnswer } from "./answer-copy";
import { useCopiedFlag } from "./components/CopyButton";
import { Dashboard } from "./components/Dashboard";
import { UsageBack } from "./components/usage-parts";
import { ScheduledPage } from "./components/scheduled-page";
import { readRoomSettingsAhead, readSettingsAhead } from "./settings-ahead";
import { RoomJobsDock } from "./components/room-jobs";
import { useReadCameDue, useRemindersKnown, useRoomsWithDue } from "./due-reminders";
import { RemindersHere, RemindersInFrame } from "./components/due-reminders";
import { AskAllRooms } from "./components/ask-all-rooms";
import { ReportPane } from "./components/report-pane";
import { ChangesPanel } from "./components/changes-panel";
import type { FileStep } from "../../web-server/src/room-folder-shapes";
import { backFromReport, leaveReport, useWantedReport } from "./open-report";
import { OpenRoomFile } from "./everyday-apps/mail-files";
import type { OpenedPlace } from "./components/file-previews/place-in-file";
import type { FilePlace } from "../../web-server/src/file-place";
import { SHARED_USAGE_HEADING, SHARED_USAGE_LINE, SHARED_USAGE_NAV_HOVER } from "./usage-words";
import { PartBoundary } from "./components/app-error-boundary";
import { InRoomChatShellView, newestFailureLineId, RoomFrame, stoppedNoticeShows, type ComposerNotes, type ConnectionStopped, type LastMessageEdit, type TeamNotes } from "./components/in-room-chat";
import type { LearnedLines, LearnedPlace } from "./components/learned-line";
import type { ForgottenRows } from "./components/forgotten-notes-row";
import { BACK_TO_ROOMS_LABEL } from "./back-to-rooms-label";
import { withSince } from "./clock";
import { composerHint } from "./composer-hint";
import { sentByTask } from "./components/scheduled-prompt-line";
import { SayInRoom } from "./components/made-files";
import { answerForYes } from "./yes-question";
import { AskedAnswers, AskedRoom, type AskedEnd, type FailureLineActions, type LineDraft, NotDoneAnswer, QueuedBubbles, StoppedAnswer, YesToAnswer, type MessageAttachmentAccess } from "./components/Message";
import { isMacPlatform, isTouchScreen, roomSettingsChordHint } from "./platform";
import { confirmChoice, confirmDialog } from "./components/confirm-dialog";
import { roomGroups } from "./home-room-order";
import { roomIsBroken } from "./room-row-words";
import { useHomeRoomOrder } from "./use-home-room-order";
import { CLEAR_SCREEN, CLEAR_SCREEN_LINE, MEMORY_PAUSED_UNTIL, MEMORY_SIGN_IN_ON_THE_COMPUTER, MEMORY_SWITCH_LABEL, MEMORY_SWITCH_OFF_MEANS, MEMORY_SWITCH_ON_MEANS, MEMORY_SWITCH_WHILE_ANSWERING, NOTHING_TO_MAINTAIN_SENTENCE, nothingToMaintain, rememberGone, ROOM_SETTINGS_LABEL, UNDO_SAVE_CONFIRM_BODY } from "./memory-surface-copy";
import { type AppearancePreference, type ThemeMode } from "./components/product-shell";
import { SettingsFoot } from "./components/settings-foot";
import { SettingsOverlay, type SettingsSection } from "./components/settings-overlay";
import { YourNameSection } from "./components/your-name-section";
import { AppearancePane } from "./components/appearance-pane";
import { followRoomColours } from "./room-colours";
import { KeepAwakeRows } from "./components/keep-awake";
import { wordsSayIt } from "../../desktop/src/picked";
import { takeAsked, type Asked, type AskedFile } from "./desktop/asked";
import { MenuBarRows } from "./desktop/menu-bar-rows";
import { pickedFile } from "./desktop/picked-words";
import { UpdateRow } from "./desktop/update-row";
import { roomsInWindows, useRoomInSight } from "./desktop/room-in-sight";
import { inRoomWindow, inSmallWindow, shell } from "./desktop/shell";
import { useNewsOnIcon } from "./desktop/news-on-icon";
import { useShellMenu } from "./desktop/shell-hooks";
import { SmallWindowActions, useSmallWindow } from "./desktop/small-window";
import { useAppMenu } from "./desktop/app-menu";
import { backIntoApp, readBegun, RoomWindowActions, useBegunMessages, useRoomWindow, type BegunMessage } from "./desktop/room-window";
import { answerIsNew, roomRow } from "./desktop/shell-rooms";
import { ReportOfferLine } from "./components/report-offers";
import { isSignInFailure } from "./sign-in-failure";
import { noteRooms } from "./room-look";
import { FirstWords } from "./components/first-words";
import { ChatNotHere, ChatOnItsWay, EmptyChat } from "./components/empty-chat";
import { DoorEditorHost } from "./components/door-editor";
import { RoomDoor } from "./components/room-door";
import { PageRow, PaneHeader } from "./components/pane-header";
import { sharedServerReleases, WhatsNewDialog, type WhatsNewSections } from "./components/whats-new-dialog";
import { fetchRemoteClientContext, aiSetupLocked, sharedServerRole, knownOnThisComputer, knownRemoteClientContext, mayBeOnSharedServer, pagePersonProtocols, personHasChanged, refreshRemoteClientContext, reloadForNewPerson, showsComputerOnlyControls, usePersonChanged, useRemoteClientContext } from "./remote-client-context";
import { RemoteAccessPage } from "./components/remote-access-page";
import { StateProfileSection } from "./components/state-profile-section";
import { GlobalInstructionsSection } from "./components/GlobalInstructionsSection";
import { ConnectorsPage } from "./components/ConnectorsPage";
import { EverydayConnectHost } from "./everyday-apps/connect-window";
import { CopySection } from "./components/copy-section";
import { PrivacySection } from "./components/privacy-section";
import { RoomsMayDo, ROOMS_MAY_DO } from "./components/rooms-may-do";
import { NotesByPage, NotesByPageRow } from "./components/notes-by-row";
import { WebSearchPageRow, WebSearchSettingsSection } from "./components/web-search-settings-section";
import { VoiceSettingsSection } from "./components/voice-settings-section";
import { withCallLines, withCallTitle } from "./voice/call-line";
import { onceClosed } from "./voice/call-away";
import { cutCallLine, leaveCallLine } from "./voice/call-ended";
import { titleOfCall } from "./voice/call-title";
import { saidInCall } from "./voice/call-fold";
import { roomAskOf } from "./voice/room-ask";
import { useReadAloud } from "./voice/read-aloud";
import { answerShown } from "./voice/room-ask";
import { NotesWays } from "./call-notes/notes-entry";
import { readNotesMark } from "../../web-server/src/call-notes/shapes";
import { useCallNotes } from "./call-notes/use-call-notes";
import { useVoice } from "./voice/use-voice";
import { SkillsPage } from "./components/SkillsPage";
import { Preview } from "./components/Preview";
import { withoutWork } from "./components/launcher-room-card";
import { ConnectionLostBanner, PersonChangedCover, SignedOutBanner } from "./components/connection-lost-banner";
import { appendErrorLineOnce, CONNECT_DEADLINE_MS, createConnectionHealthState, msUntilWarn, OPEN_DWELL_MS, reduceConnectionHealth, type ConnectionHealthAction, type ConnectionHealthState } from "./connection-health";
import { confirmForgetConversation, confirmThenForget } from "./forget-clears";
import { CONVERSATION_DELETED_KEPT, CONVERSATION_DELETED_NOTICE, CONVERSATION_NOT_DELETED, DELETE_CONVERSATION, FORGOTTEN_WORDS_NOTICE, OTHER_ROOM_CONVERSATION_DELETED } from "./forget-clears-words";
import { COPY_LEFT, type DeleteDone, DeleteFromHere, deleteExchange, type OpenRoom } from "./components/delete-messages";
import { RoomSettingsModal, type SettingsPane } from "./components/RoomSettingsModal";
import { ApiRequestError, apiErrorCode, apiFetch, COMES_LAST, fetchJson, isServiceUnreachableLine, isUnexplainedRequestFailure, ROOM_OPENS_WHEN_BACK, ServiceUnreachableError, withoutServiceLine, serverSentence } from "./api";
import { askUntilAnswered, sameNoteWords, SAVE_ANSWER_LOST_SENTENCE, SAVE_NOT_LANDED_SENTENCE, saveAnswerLost, settleLostRunSave } from "./memory-save-answer";
import { mayLeaveForm } from "./components/unsaved-form";
import { modelNoticeFromError, offersCredentialButton, type ModelNotice, type ModelWait } from "./components/model-notice";
import { canonicalModelName, modelDisplayName, modelOnProvider, providerDisplayName } from "./model-names";
import { companyOf } from "./model-way";
import type { ApprovalPreviewData } from "./approval-preview";
import { answersHere, atScreen, declinedAnswerOf, readAsker, readWaitingFor, refusedWait, withApprovalsAt, withUnansweredApprovals, withViewOnlyApprovals, withoutEndedAsks } from "./components/Approval";
import { answeredNow, closedCardLabel, confirmApprovalLabels } from "./card-answers";
import { roomAskFields, RoomAsksContext, roomAskReplies, roomAskState, type RoomAsks } from "./components/box-ask-rows";
import { CHANGEABLE_AT_COMPUTER, CHOOSE_FOLDER, FOLDER_CHOOSE_FAILED, ROOM_ASK_KINDS, ROOM_FOLDER_REFUSED_LINE, roomNeedsAnswer } from "../../web-server/src/room-box/card-text";
import { answeredAtComputer, AskPanel, askPanelEscape, inAskPanel } from "./components/ask-panel";
import { useRoomDoesNow } from "./components/work-card";
import { doWithJob, readRoomJobsIfOneWaits, useAnsweredRooms, useRereadAsJobsMove } from "./room-jobs";
import { dropHeldOf, type HeldMessage, heldPutAway, heldQuotes, type SendHeld, withHeld, withoutHeld } from "./held-send";
import { ON_TASK_REFUSED_ASKING, ON_TASK_REFUSED_FILES, onTaskLine, readRoomTask, ROOM_ON_TASK_CODE, type RoomTask } from "./room-on-task";
import { useAppKeys } from "./app-keys";
import { withStoppedQuestion } from "./stopped-question";
import { StoppedQuestionArea } from "./components/stopped-question";
import { QUESTION_GONE, sendAnswer, type BoxAnswer } from "./job-answer-box";
import { boxQuotes, joinQuotes, quotesField, quotesGone, quotesGoWith, quotesOf, readQuotesIn, setBoxQuotes } from "./reply-box";
import { oneOfThemWent, useHeldAsksIn, useJobAsksIn } from "./room-jobs";
import { pollWhileShown } from "./visible-poll";
import { useRemoteAccessStatus } from "./remote-access-api";
import { sendsWaitNow, useNoConnection, useSendsWait } from "./phone/connection";
import { LOSS_SAID_AFTER_MS, setConnectionSaid } from "./connection-said";
import { appMoves } from "./phone/back";
import { LookRoom } from "./phone/look-room";
import { browserWorksNow, commandRunningNow, roomAskYes, withBrowserNow } from "./work-look";
import { formatAbsorbRunSaveError, logMaintenanceWarnings } from "./maintenance-warnings";
import { appRouteHash, parseAppRouteHash, type AppRoute } from "./app-route";
import { keepLastRoom, startsOnList } from "./open-start";
import { isPlainRememberSentence, recentSessionsHeadsUp, REMEMBER_SAVED_REOPEN_SENTENCE, REMEMBER_SAVED_ELSEWHERE_SENTENCE, quickRememberNeedsPreview, rememberRefusedWholeSentence, rememberSendsTranscript, rememberRestartSentence } from "./remember-read";
import { wroteToRoom } from "./everyday-apps/another-question";
import { finishWriting } from "./everyday-apps/mail-edit";
import type { CardWords } from "../../web-server/src/everyday-apps/card-words";
import { myZone } from "./my-zone";
import { mayBeAWish, NOTHING_WENT, NOTHING_WENT_ROOM, thinksItGoes, thinksItSends, typedYes, YES_IS_ON_THE_CARD } from "./typed-yes";
import { answerStopNote, couldNotShortenLine, EDIT_REFUSED_LINE, failureLine, isHeldLine, isAwayLimitStop, isGatewayFind, isRetryNote, lineBeforeChooseModel, lineWithMessage, memoryOfSend, MESSAGE_NOT_SENT, messageSentAgain, messageWhereOf, NOT_SENT_AGAIN, overflowLineOf, providerSentence, retryNoteLine, isStopLine, signInsClosedLine, STOPPED_FOR_NEXT_LINE, STOPPED_LINE, stoppedAnswerId, turnEndedLine, turnFailureLine, type CarriedFile, type FailureCause, type GatewayFind, type QuotaWay, type RetryFailure, type TurnFailure } from "./turn-failure-line";
import { answeringSomeoneElseLine, homeLineHolds, homeTurnRunningLine, isTurnRunningNote, isTurnRunningRefusal, OPEN_TO_ANSWER_LINE, removalTurnRunningLine, ROOM_STILL_ANSWERING_SENTENCE, ROOM_TURN_RUNNING_LINE, TURN_RUNNING_LINE } from "./turn-running-words";
import { estimateTokens, estimateTokensFromChars, modelTokenFactor } from "../../web-server/src/token-estimate";
import { AbsorbRunActiveError, approveAbsorbRun, cancelAbsorbRun, fetchAbsorbRun, keepAbsorbRunEntries, resumeAbsorbRun, setAbsorbRunBudget, startAbsorbRun, editAbsorbRunEntry, chooseAbsorbRunBeside, moveAbsorbRunSortedNote, absorbBaseUrl, fetchAbsorbStatus, requestAbsorbDiscussionSignoff, requestAbsorbDiscussionTurn, withAbsorbStatusFields } from "./absorb-run-api";
import { absorbRunFastPathBlockers, AUTOMATIC_APPLY_ON_SENTENCE, absorbRunIsWorking, KEEP_DEBOUNCE_MS, keepBatchAction, nextKeepIds, nextKeepTopics, RUN_POLL_INTERVAL_MS, RUN_POLL_LOST_SENTENCE, RUN_POLL_MAX_RETRIES, absorbRunNothingToSave, reviewRunFastPathBlockers, reviewRunIsWorking, reviewRunNothingToSave, reviewBudgetOnlyConfirmBody, discussionKeptSentence } from "./memory-v2-copy";
import { COMING_BACK_RETRY_MS, comingBack, dropIfDead, markWoke, mayHaveDropped, letGoOnceAway, putAway } from "./phone/wake";
import { backFromRoom, onPhoneAccessAddress, PhoneBar, usePhoneShell } from "./phone/phone-bar";
import { isPhoneWidth, usePhoneWidth } from "./phone-width";
import { closeSidebarOnPhone, panelCovers, SidebarDrawerBackdrop, usePanelCovers, useSidebarGivesWay } from "./sidebar-collapse";
import { closeTopLayer, useEscapeKey } from "./components/use-escape-key";
import { type ChatPlace, placeIn, turnAtTop } from "./chat-place";
import { turnCount } from "./draw-turns";
import { KeptMessages } from "./components/kept-messages";
import { draftsWent } from "./components/file-edit/file-draft";
import { copyFileToRoom, FileToRoomDialog, type RoomToPick } from "./components/file-to-room";
import { shownFileName } from "./components/file-line";
import { leaveWayBack } from "./components/way-back";
import { KeptPlace, keptPiece, useKeptPiece } from "./components/kept-place";
import { readAhead, stopReadAhead, takeReadAhead, watchRoomLinks } from "./read-ahead";
import { keepPanelBehind, lastRoomPicture, ownPanelPicture, type PageParts, pictureOfLeft, takeRoomPicture } from "./room-picture";
import { PanelSlides } from "./components/panel-slides";
import { PanelAsLeft } from "./components/still-picture";
import { readPicturesAhead } from "./sent-pictures";
import { dropAllKeptRooms, dropKeptRoom, dropKeptRoomsNotIn, filesKept, folderKept, keepFiles, keepFolder, keepRoom, onKeptChange, type KeptPart, keptDrops, keptEmptied, keptRoom, keptRoomFor, saidMoreSince, takeUpKeptRoom } from "./room-kept";
import { type ReviewUndoState } from "./components/review-screen";
import { approveReviewRun, cancelFirstReadAt, cancelReviewRun, editReviewRunEntry, fetchReviewRun, fetchReviewStatus, keepReviewRunEntries, requestFirstRead, reviewBase, requestReviewDiscussionSignoff, requestReviewDiscussionTurn, resumeReviewRun, ReviewRunActiveError, setReviewRunBudget, startReviewRun, type ReviewDiscussionMessage } from "./review-api";
import { undoMemorySave } from "./memory-entries-api";
import { afterCleared, earlierAfterReconnect, earlierItemsShown, earlierReplyStillWanted, earlierWithPartAgain, earlierWithReply, freshEarlier, heldUpToNewest } from "./earlier-parts";
import { newRequestId } from "./components/room-memory-entries";
import type { RoomScreen, AbsorbAssessmentResponse, ArchivedPersistentAgentSummary, AbsorbAvailability, AbsorbDiscussionMessage, AbsorbRun, AuthStatusResponse, ChatItem, CheckpointApprovalResponse, EarlierMessages, EarlierMessagesAnswer, CheckpointProposalResponse, ContextHealthStatus, MemoryUndoResponse, PersistentAgentAiProfileSelectionStatus, PersistentAgentArchiveResponse, PersistentAgentCreateRequest, PersistentAgentCreateResponse, PersistentAgentId, PersistentAgentMementoBoundaryResponse, PersistentAgentPurgeResponse, PersistentAgentStatus, PersistentAgentThreadOrigin, PersistentAgentThreadRecord, ReviewAssessmentResponse, ReviewDepth, ReviewRun, RoomModelLock, RoomModelLockView, WebChatModelOption, WebChatModelStatus } from "./types";
import { giveRoomAi, roomAnswersWith, RoomsAiProvider, type RoomsAi } from "./rooms-ai";
import { NO_MODEL_YET, conversationSwitchRefusal, defaultGoesAlong, isMemorySwitchLine, switchConversationModel, withoutSwitchesAtStart, withStoredSwitchLines, withSwitchLine, type ConversationSwitchNotice } from "./room-models-api";
import { archivePersistentRoom, fetchMemorySwitch, fetchPersistentRoomMaintenanceSettings, purgePersistentRoom, putMemorySwitch, updatePersistentRoomMaintenanceSettings, type PersistentRoomPurgeError } from "./persistent-room-management-api";
import { afterDrawn, createStreamPace } from "./stream-pace";
import { createAssistantStreamState, isAssistantStreamActive, outputLimitNoticeForTurn, partDrawnAtOnce, reduceAssistantStream, REPEATED_ASKED_AGAIN_NOTICE, seenOfOpenAnswer, THOUGHT_ASKED_AGAIN_NOTICE, type AssistantStreamAction, type AssistantStreamEffect, type AssistantStreamState } from "./assistant-stream";
import { readTurnEndedBy, STOP_CUT_ANSWER_SENTENCE } from "../../web-server/src/turn-ended-by";
import { failureLineId, isAnswerPartId, keyOfId, type MessageSender, partialLineId, readLearnedSave, readMessageSenders, readShownNote, readShownPrompt } from "../../web-server/src/thread-items-by-id";
import { thinkingTextStore } from "./thinking-text-store";
import { askAgainOf, askAgainStep, type AskingRoom, consultAdded, consultItemId, consultStack, consultWaitsForAnswer, createConsultState, readHeldConsult, reduceConsult, shownConsultWarnings, type ConsultAction, type ConsultState } from "./consult-stream";
import { ConsultDock } from "./components/delegation-card";
import { AskableRooms, asksSeveral, labelledNames, roomsAskedAtStart, typedEarly } from "./asked-rooms";
import { readRoundTable } from "../../web-server/src/round-table";
import { ArtifactViewer, resolveRouteUrl } from "./components/ArtifactViewer";
import { gettingReadyLine, ModelPickControl } from "./components/model-pick-control";
import { markedInChat } from "./components/reply-quote";
import { SideChatPane } from "./components/side-chat";
import { SideChatHere } from "./components/side-chat-here";
import { dropSide, dropSideOfOthers, keepSideStanding, sideIsKept, sideStands, writeSide } from "./side-chat-store";
import { keysToChat, useKeysBackToChat } from "./keys-to-chat";
import { endTemporaryChat, sureToEnd, TemporaryChatStart, temporaryChatEnded, temporaryChatRequest } from "./components/temporary-chat";
import { ModelSwitchWindow } from "./components/model-switch-window";
import { BrainIcon, GearIcon, PaperclipIcon, PlusIcon, PointIcon, ReloadIcon, TrashIcon } from "./components/icons";
import { RoomMenu, type RoomMenuItem } from "./components/room-menu";
// The handoff grammar + queue helpers are the ONE shared source of truth, imported
// straight from the server workspace's pure module (no node/server deps; vite
// bundles it) so transfer here and the checkpoint formatter there agree exactly.
import { SPENDING_LIMIT_CODE } from "../../web-server/src/spending-limit-words";
import { SpendingNotice } from "./components/spending-limit";
import { StagedFiles } from "./components/staged-files";
import { ANSWERS_WAITING_FULL, CONSULT_HANDOFF_MAX_PENDING, consultJoinOf, readConsultHandoffQueue } from "../../web-server/src/consult-handoff";
import { isSpecialistHandoffBlock } from "../../web-server/src/specialist-handoff";
import { ANOTHER_ROOM, type MentionCandidateRoom, ROOM_GONE } from "./mention-popover";
import { sendWaits } from "./send-waits";
import { answerFollows, boxIsWordsAlone, boxTakes, bubbleIdOf, offWins, WAITS_FOR_CONNECTION_CAPTION, EDIT_NEEDS_BOX, consultOf, consultText, EMPTY_BOX, NO_NOTE, QUEUE_REFUSED_FILES, QUEUE_REFUSED_TOO_LONG, SHORTENING_REFUSED_FILES, cutSettling, firstConsult, goesToLine, laterIds, nextBatch, nextConsult, queuedBubbles, queuedForAnswer, readLineMessages, readMessageList, lineRefusalWords, type BoxDraft, type BoxNote, type Consult, type ListedMessage, type OutgoingMessage } from "./outgoing-messages";
import { DISK_FULL_CODE, EARLIER_MESSAGE_KEPT_CODE, fitsHeldLimits, HELD_FULL_CODE, HELD_FULL_WORDS, HELD_SENT_ELSEWHERE_CODE, KEEPS_MESSAGES_CODE, MAX_HELD_MESSAGES, MAX_QUEUED_MESSAGE_CHARS, MESSAGE_TOO_LONG_CODE, MESSAGE_TOO_LONG_WORDS } from "../../web-server/src/held-message-limits";
import { currentDraftStartedAt, messageDeclinesQuestion, useComposerEmpty } from "./question-keys";
import { caughtUpThread, deriveTrailingConsultIds, endLiveThinking, frameItemId, failureKindOf, formatDirectResumeError, hasUserInput, hasUserVisibleTurn, leftByFailedAttempt, type MaintainTarget, newConversationId, nid, PendingRemovals, type PersistentAgentTarget, type PersistentAgentThread, type PersistentChatConfig, loadedThreadItems, reconnectedThread, type SessionUsage, shownLanding, stopWorkInFlight, threadRecordToLocalThread, withLinesSince, threadSaveBody, withShownTurn, withoutDeletedItems, withoutStopLineUnderStoppedCard, ZERO_USAGE } from "./room-thread-items";
import { BROWSER_PANE_WIDTH_STORAGE_KEY, browserPaneDefaultWidth, clampRightPaneWidth, clampSidePanelWidth, keepSidePanelWidth, readSidePanelWidth, equalSplitPaneWidth, getDefaultKnowledgePaneWidth, KNOWLEDGE_PANE_WIDTH_STORAGE_KEY } from "./right-pane-width";
import { RoomMay } from "./components/room-may";
import { readWorksIn, WorksIn, worksInKept } from "./components/works-in";
import { keepAhead } from "./components/kept-state";
import { commandsKey, readCommands } from "./room-commands";
import { folderGoneLine, lacksFolder, NEEDS_FOLDER_LINE, taskNeedsFolder, type WorkspaceHint, workspaceHintOf } from "./workspace-nudge";
import { BROWSER_WORKS, keepRoomPanelClosed, keepRoomPanelTab, panelHasUse, PanelRoom, panelStandsOpen, PlacesAtWork, readRoomPanelTab, type RoomPanelTab, roomPanelTabs, roomPanelWillOpen, useRoomPanel, writtenInPanel } from "./components/room-panel";
import { releaseStaged, type SentMessage, STAGED_IMAGE_EXTENSIONS, type StagedAttachment, TEXT_FILE_EXTENSIONS, unlockedStaged } from "./composer-staging";
import { useUnsentWords } from "./unsent-words";
import { notesKept, onNotesKept, readNotesAhead, useNotesAhead } from "./phone/kept-notes";
import { readPlacesAhead } from "./panel-ahead";
import { useSendLeft } from "./phone/send-left";
import { useWaysOn } from "./use-ways-on";
import { noteAiAnswered, noteAiFailed, otherAiFor } from "./other-ai";
import { setTaskWays } from "./task-ways";
import { mayAskAgain } from "./for-now";
import { BackToOwnAi } from "./components/back-to-own-ai";
import { notesReadOf } from "./components/room-memory-entries";
import { readMissedBefore, readMissedTurn } from "./missed-turn";
import { wordable } from "./by-name";
import { joined, keepWords, keptWords, oneDraftEach, placeOfBoth, type RoomDraft } from "./composer-drafts";
import { showFolderNotice, useFolderNotice } from "./room-folder-choice";
import { filesLeftLine } from "./delete-rooms";
import { showSidebarNotice } from "./sidebar-notice";
import { readEffortPayload } from "./room-effort";
import { createPersistentAgent, fetchPersistentAgentStatus, fetchPersistentAgentStatuses, onRoomMade } from "./room-list-api";
import { fetchRoomBeside, stopRoomBeside } from "./room-beside-api";
import { claudeMovedLine, hasClaudeMoved } from "./components/claude-code-setup";
import { ClosedSignInsNotice, everyAiClosed } from "./components/closed-sign-ins";
import { AiProfileSwitcherSection, type CurrentModel, homeAiProfileStatus, nameInput, NO_CURRENT_MODEL, type RegistryModel } from "./components/ai-profile-switcher";
import { Landing, useArchivedRooms } from "./components/landing";
import { forgetHomeRoom } from "./home-items";
import { HomeRooms, type HomeRoomsValue, roomNameOf } from "./home-rooms";
import { AssetDeleteDialog, type ExportCollision, ExportCollisionDialog, SaveAsDialog } from "./components/room-file-dialogs";
import { readTasksAhead } from "./components/task-offer";
import { TaskStoreGcBanner, TaskStoreGcDialog, type TaskStoreGcView } from "./components/task-store-gc";
import { ABSORB_LOADING_MESSAGES, ABSORB_WAITING_MESSAGES, type AbsorbWorkflowState, assessmentRetryFeedback, type CheckpointDensity, CLOSED_ABSORB_WORKFLOW, CLOSED_REVIEW_WORKFLOW, missingFirstRead, missingReviewFirstRead, REVIEW_LOADING_MESSAGES, REVIEW_WAITING_MESSAGES, reviewAssessmentRetryFeedback, type ReviewWorkflowState } from "./maintain-workflow-state";
import { formatAbsorbWorkflowError, formatMaintenanceDraftError, formatRememberError, formatReviewApprovalError, formatReviewWorkflowError, REMEMBER_OTHER_CONVERSATION_OPEN, noRoomAtAddress, ROOM_MOVED_ON_SENTENCE, roomFilledBy, roomGoneOnAnotherPage } from "./maintenance-errors";
import { AbsorbWorkflowShell, MaintainChooserShell, type MaintainConfirm, MaintainConfirmDialog, ReviewWorkflowShell } from "./components/maintain-workflow-screens";
import { type CheckpointApprovalEditFields, checkpointEditsKey, checkpointFieldsOf, CheckpointPreviewShell, CheckpointSplitButton, sameCheckpointFields } from "./components/remember-dialog";
import { PERSISTENT_ROOM_FORGET_TOOL_NAME, PERSISTENT_ROOM_LEARN_NOW_TOOL_NAME } from "../../web-server/src/persistent-room-tool-policy";
import { usePageMark } from "./page-marks";
import { lastName } from "./step-lines";
import { asItCame, plural, said, t } from "./words";

/** Where a file moved or copied to another room is, and which version of it went there. */
type FileWent = { room: RoomToPick } & Awaited<ReturnType<typeof copyFileToRoom>>;
const inBothRooms = (fileName: string, { room }: FileWent): string => `“${shownFileName(fileName)}” is in ${room.name} now, and still here too.`;

type MainView = "home" | "chat" | "dashboard" | "scheduled";

/**
 * This window's hold on the room's running turn. "reconnecting": the
 * connection dropped and the turn goes on at the server, so the answer waits
 * for the replay instead of being called cut. "elsewhere": another window took
 * the room, so this one shows what it had, stops saving and offers Open here.
 * "answering": the server refused this window a turn it cannot replay here
 * (`room_cooking`), so it shows what it had, stops saving, and opens the room
 * again once the room's status says the answer has landed.
 */
type TurnLink = "live" | "reconnecting" | "elsewhere" | "answering";

/** Whether this window's saves go to the room's conversation: not once another window took the room, nor while an answer it cannot follow runs. */
const savesConversation = (link: TurnLink) => link !== "elsewhere" && link !== "answering";

/**
 * The answer this window stepped back into seeing only from its newest message
 * on (`turn_reattach` with `fromMessage`): until its landing shows, the window
 * saves nothing, says the earlier steps show once it is done, and goes on
 * following it through a dropped connection. `key` is its turn's key once
 * known (a Try again's start names none; its parts do). `heldBeforeNext`: a
 * next answer began before the landing showed, and these are the items this
 * window held then, which the landing replaces.
 */
type FollowedTurn = { turnId: string; key: string | null; heldBeforeNext: ReadonlySet<string> | null };


/** Said in the working dot's place while the room shortens a long conversation. */
const SHORTENING_LINE = "Shortening the conversation so far…";

/** The room's lines a frame lists (room_change_line, notes_waiting), each in this page's person's words, read leniently. */
function roomLinesOf(raw: unknown): ChatItem[] {
	return (Array.isArray(raw) ? raw : []).flatMap((line: any) => {
		if (line?.kind !== "system" || typeof line.id !== "string" || !line.id || typeof line.text !== "string") return [];
		const callNotes = readNotesMark(line.callNotes);
		if (!line.text && !callNotes) return [];
		const note = readShownNote(line.note);
		const learned = readLearnedSave(line.learned);
		return [{ kind: "system" as const, id: line.id, text: line.text, level: "info" as const, ...(typeof line.ts === "number" && Number.isFinite(line.ts) ? { ts: line.ts } : {}), ...(note ? { note } : {}), ...(line.stopTold === true ? { stopTold: true as const } : {}), ...(line.stopMine === true ? { stopMine: true as const } : {}), ...(learned ? { learned } : {}), ...(callNotes ? { callNotes } : {}) }];
	});
}

/**
 * The conversation with a frame's lines in: one it has already is replaced where it is; a new one goes right after the
 * item `after` names (a learn's, after the last message it read), or at the end when it names none or one not here.
 */
export function withRoomLines(items: readonly ChatItem[], lines: readonly ChatItem[], after: unknown): ChatItem[] {
	const replaced = items.map((item) => lines.find((line) => line.id === item.id) ?? item);
	const added = lines.filter((line) => !items.some((item) => item.id === line.id));
	const at = typeof after === "string" && after ? replaced.findIndex((item) => item.id === after) : -1;
	return at < 0 ? [...replaced, ...added] : [...replaced.slice(0, at + 1), ...added, ...replaced.slice(at + 1)];
}

/** When the newest note among these lines was written, or 0: what a page in view reports it showed (conversation_seen). */
/** The words of the thinking rows a delete takes from these items (`withoutDeletedItems`), which only this page held, leave their store. */
function dropThinkingOf(items: ChatItem[], gone: ReadonlySet<string>): void {
	if (!items.some((item) => gone.has(item.id))) return;
	const stays = new Set(withoutDeletedItems(items, gone).map((item) => item.id));
	thinkingTextStore.drop(items.filter((item) => item.kind === "thinking" && !stays.has(item.id)).map((item) => item.id));
}

function newestNoteAt(items: readonly ChatItem[]): number {
	let newest = 0;
	for (const item of items) if (item.kind === "system" && item.note && typeof item.ts === "number") newest = Math.max(newest, item.ts);
	return newest;
}

// While the answer is frozen for the person's message, what still arrives of it does not show.
const FROZEN_STREAM_ACTIONS: ReadonlySet<AssistantStreamAction["type"]> = new Set(["message_start", "part_id", "delta", "text_end", "message_end", "break", "tick"]);
type FailureLineTried = { id: string; messageAbove?: true; messageBack?: true; failure?: FailureCause };
/** What Try again sends under this line: the box, unless the message stayed above it. */
const tryAgainSendsBox = (line: FailureLineTried): boolean => !line.messageAbove && !(isAwayLimitStop(line.failure) && !line.messageBack);
// How long a held pick keeps asking while the server still says its answer runs, after the page saw it end.
const SWITCH_ANSWERING_RETRY_MS = 30_000;
// How often a switch whose answer was lost asks again where the conversation stands.
const SWITCH_READ_RETRY_MS = 1_000;
/** How much typing an app that ends without a word may lose. */
const KEEP_WORDS_EVERY_MS = 2_000;
/** The window is still being made larger or smaller, and the list of rooms may fold for it. */
const PANE_RESTS_MS = 250;
/** Where a file let go of is meant for another room, or for no chat at all: it goes nowhere, and least of all into the open room. */
const NOT_THIS_ROOM = ".side-chat, .rooms-sidebar";
/** How long a new room's first job stands in the chat before it is sent, until the box shows it instead. */
const FIRST_WORDS_WAIT_MS = 4_000;
// How soon the Memory switch is read again after a read that failed.
const MEMORY_SWITCH_RETRY_MS = 5_000;
// How long the note that another room asks something stays.
const ROOM_ASKS_NOTE_MS = 10_000;
/** Reads of the Memory switch asked for this close together are one. */
const MEMORY_SWITCH_READS_JOIN_MS = 250;
/** How long the room list may still name this page's own lock on a room it has left. */
const OWN_LOCK_LINGERS_MS = 5_000;

type ApprovalChatItem = Extract<ChatItem, { kind: "approval" }>;
/** A question of a turn being caught up, with the id of the item it came after, or null when nothing came before it. */
type ReattachAsk = { ask: ApprovalChatItem; after: string | null };
/** One opening of the Create a room dialog: the address move its room was asked at, once asked. */
type CreateDialog = { askedAtMove: number | null; startName?: string; /** What the room does first, from an idea the person picked. */ startJob?: string; /** The door that idea was shown with. */ startLook?: RoomLook };
/** The finder's archived rooms until they are read. */
const NO_ARCHIVED: ArchivedPersistentAgentSummary[] = [];
/** What All rooms draws while the first room opens. One value, so the page is not drawn anew for it. */
const NO_ROOMS_YET: PersistentAgentStatus[] = [];

/**
 * The questions after `cut`, each with the nearest item before it that is
 * there again once the replay is in: a step, which the replay brings back
 * under its call's id, a message, or a question placed before it. Text and
 * thoughts come back under new ids, and a line may not come back at all.
 */
/** Copy on the page of a room you can no longer open: says "Copied" for a moment once the message is on the clipboard. */
const watchHidden = (hear: () => void) => { document.addEventListener("visibilitychange", hear); return () => document.removeEventListener("visibilitychange", hear); };

function CopyDraftButton({ text }: { text: string }) {
	const [copied, markCopied] = useCopiedFlag();
	// Both words take the same cell and the hidden one keeps its width, so the button never changes size.
	return (
		<button type="button" className="rs-btn rs-btn-primary" aria-live="polite" onClick={() => void copyAnswer(text).then(markCopied).catch(() => {})}>
			<span className="room-refused-copy-words">
				<span className={copied ? "is-hidden" : undefined}>Copy</span>
				<span className={copied ? undefined : "is-hidden"}>Copied</span>
			</span>
		</button>
	);
}

/** A room's file as the Attachments' row projection takes it (projectAssetRows). */
function shelfFileRowOf(file: RoomShelfFile): ShelfFileRowInput {
	return { name: file.name, bytes: file.bytes, mtimeMs: file.mtimeMs, origin: file.origin, ...(file.from ? { from: file.from } : {}), ...(file.madeAt ? { madeAt: file.madeAt } : {}), extension: file.extension, ...(file.unreadable ? { unreadable: file.unreadable } : {}) };
}

/** A linked room's Room files as Attachments rows: here the room's files have no runs of their own (those are the room's), so each is a plain file, the room's AI's too. */
function linkedRoomRowsOf(files: readonly RoomShelfFile[], sharedServer: boolean): AssetRowView[] {
	return projectAssetRows([], { threadTaskIds: new Set(), sharedServer, now: new Date() }, files.map((file) => ({ ...shelfFileRowOf(file), origin: "user" as const })));
}

/** The name of the room's own file a step wrote or edited, or of the first it took from a mail, from its details; null for any other step. */
function roomFileChanged(details: unknown): string | null {
	const { roomFile, madeFiles } = (details && typeof details === "object" ? details : {}) as { roomFile?: unknown; madeFiles?: Array<{ roomFile?: unknown } | null> };
	const name = roomFile ?? (Array.isArray(madeFiles) ? madeFiles.find((file) => file?.roomFile)?.roomFile : undefined);
	return typeof name === "string" && name ? name : null;
}

function turnAsksToPlaceAgain(items: readonly ChatItem[], cut: number): ReattachAsk[] {
	const asks: ReattachAsk[] = [];
	let after: string | null = null;
	items.forEach((item, index) => {
		if (index > cut && item.kind === "approval") asks.push({ ask: item, after });
		if (item.kind === "tool" || item.kind === "approval" || item.kind === "user") after = String(item.id);
	});
	return asks;
}

/** Each question back right after the item it came after, or last when that item didn't come back. One the server has sent again since is there already and stays. */
function placeTurnAsksAgain(items: readonly ChatItem[], asks: readonly ReattachAsk[]): ChatItem[] {
	const next = [...items];
	for (const { ask, after } of asks) {
		if (next.some((item) => item.kind === "approval" && item.requestId === ask.requestId)) continue;
		const anchor = after === null ? -1 : next.findIndex((item) => String(item.id) === after);
		next.splice(after !== null && anchor < 0 ? next.length : anchor + 1, 0, ask);
	}
	return next;
}


/**
 * Editing the newest message: its bubble is a box (`editing`, with the text
 * the bubble shows), or the edit was sent and the server has not taken or
 * refused it yet (`sent`: the edited bubble, the items it replaces, the new
 * bubble and its text).
 */
type LastMessageEditState =
	| { phase: "editing"; id: string; text: string; /** The conversation it stands in. */ of?: string; /** Its words as they stand now, once changed. */ draft?: string }
	| { phase: "sent"; replaces: string; oldIds: string[]; newId: string; text: string };

/** The asked room's name as the chat shows it; none once the page no longer lists the room. */
function askedRoomName(state: ConsultState, roomGone: boolean): string | null {
	return roomGone || !state.targetDisplayName ? null : state.targetDisplayName;
}

/** How a question to another room ended without its answer, said under it in the chat; undefined while it runs or ends whole. */
function askedEnd(state: ConsultState, roomGone: boolean): AskedEnd | undefined {
	if (state.phase !== "stopped" && state.phase !== "failed") return undefined;
	const room = askedRoomName(state, roomGone) ?? ANOTHER_ROOM;
	// The server's words for a room that has gone name its id: they are never shown.
	const why = state.errorMessage && !(state.targetRoomId && state.errorMessage.includes(state.targetRoomId)) ? said(state.errorMessage) : null;
	const failed = roomGone ? `${ROOM_GONE}.` : state.overflow ? `${room}'s memory is too long to ask right now.` : (state.failureRead === "listed" && why) || t("{room} couldn't answer.", { room });
	const line = state.phase === "stopped" ? (state.errorCode && why) || "Stopped." : failed;
	return { line, again: askAgainOf(state, roomGone) !== null };
}

/**
 * Whether a room asked with @ answers in the chat, the server joining its whole answer: on the desktop, once the page
 * knows it is there. Otherwise the card above the box, as on a shared server, where the answer stays the asker's until
 * they add it, so nobody else in the room sees it before they choose to. One check for the look and the box.
 */
function askedInChat(): boolean {
	return knownOnThisComputer();
}

/**
 * Whether the server may join an asked room's answer into this chat by itself, whatever the look: every page but one
 * that knows it is on a shared server. A desktop page that never heard where it runs shows the card, but its server
 * joins all the same, so a Stop keeps what waits behind it and a late answer offers its Remove there too.
 */
function serverMayJoin(): boolean {
	return knownRemoteClientContext()?.sharedServer !== true;
}

/** One conversation of one room, as a key for what the page keeps for it. */
function conversationKey(chat: { agentId: string; conversationId: string }): string {
	return `${chat.agentId}\n${chat.conversationId}`;
}

const FORGOTTEN_NOTICE_MARK = "forgotten";

/** Whether the line telling of a Forget is on the screen in a page in view, and nothing (Settings, a dialog) lies over it. */
function forgottenLineInView(): boolean {
	if (document.visibilityState !== "visible") return false;
	const line = document.querySelector(`[data-notice="${FORGOTTEN_NOTICE_MARK}"]`);
	if (!line) return false;
	const box = line.getBoundingClientRect();
	if (box.width === 0 || box.height === 0 || box.bottom <= 0 || box.top >= window.innerHeight) return false;
	const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
	return !!top && line.contains(top);
}

// A closed part a later release wrote in a shape this page can't read is left out, as one it can't draw is (in-room-chat.tsx).
function earlierPartItems(read: () => ChatItem[]): ChatItem[] {
	try {
		return read();
	} catch (error) {
		console.error("An earlier part of the chat could not be read:", error);
		return [];
	}
}

/** So few turns may leave the chat's window unfilled. */
const SHORT_PART_TURNS = 6;
/** The part before a conversation's own messages, for a room not visited yet: the page shows both at once. Null where there is none. */
async function newestEarlier(agentId: PersistentAgentId, conversationId: string, signal: AbortSignal): Promise<EarlierMessages | null> {
	const { segment, more } = await fetchJson<EarlierMessagesAnswer>(`/api/persistent-agents/${encodeURIComponent(agentId)}/threads/${encodeURIComponent(conversationId)}/earlier`, { signal });
	const fresh = freshEarlier(`${agentId}\0${conversationId}`);
	return segment && earlierWithReply(fresh, fresh, { seq: segment.seq, items: earlierPartItems(() => loadedThreadItems(segment.items)), ...(segment.adopted ? { adopted: true as const, ...(segment.from ? { from: segment.from } : {}) } : {}) }, more);
}

/** What a delete took, by room and the conversation that held it (`room\0conversation`), in the order the page saw them. */
type PageDeletes = { holder: string; ids: ReadonlySet<string> }[];

// A reply for earlier messages, read on the server before a delete and landing after it, still holds what it took.
function withoutDeletedSince(deletes: PageDeletes, seenWhenAsked: number, holder: string, items: ChatItem[]): ChatItem[] {
	const gone = new Set(deletes.slice(seenWhenAsked).filter((each) => each.holder === holder).flatMap((each) => [...each.ids]));
	return gone.size ? items.filter((item) => !gone.has(item.id)) : items;
}

/** How often a card waiting on Save reads its run again. */
const WAITING_CARD_READ_MS = 5_000;

/** Calls `readAgain` when the room's memory changes and every few seconds; returns the stop. */
function whileCardWaits(agentId: string, readAgain: () => void): () => void {
	const stopListening = onMemoryChanged((changed) => { if (changed === agentId) readAgain(); });
	const timer = window.setInterval(readAgain, WAITING_CARD_READ_MS);
	return () => { stopListening(); window.clearInterval(timer); };
}

/**
 * Where a stopped run's screen goes. A run a Forget discarded took its first read with it, so the screen drops that
 * read and starts over; any other stop goes back to the first read with the stopped line.
 */
function afterStoppedRun(run: { discardedByForget?: true; error?: string | null }, stoppedLine: string) {
	const cleared = { run: null, runId: null, runBusy: false, runPollError: null } as const;
	// The run says why it was thrown away (a note forgotten, a message deleted): its screen says the same.
	return run.discardedByForget ? { ...cleared, step: "forgotten" as const, assessment: null, error: run.error || null } : { ...cleared, step: "assessment" as const, error: stoppedLine };
}
const ROOM_NOT_THERE = "This room is no longer here. It may have been archived or deleted.";
/** How often a page without a connection looks for it again while a room waits to open. */
const ROOM_WAITS_LOOK_MS = 1_500;
const MEMORIZE_STOPPED_LINE = "This memory update was stopped. Nothing was saved.";
const TIDY_STOPPED_LINE = "This tidy was stopped. Nothing was saved.";

export function App() {
	const [view, setView] = useState<MainView>("home");
	// The Settings overlay renders over whatever view is current; closing it
	// changes nothing underneath, so the user lands back exactly where they
	// were. `mobileNav` seeds the phone collapse: a generic open (the gear's
	// Settings item) starts on the section list, a targeted open goes straight
	// to its section.
	const [settingsOverlay, setSettingsOverlay] = useState<{ section: SettingsSection; mobileNav: boolean; /** Where this opening began: going on inside keeps the window, and with it the keyboard's place. */ began?: "nav" | "section"; /** The room whose settings, opened from What rooms may do, were closed just now. */ backFrom?: PersistentAgentId } | null>(null);
	// The provider row AI setup scrolls to when it opens for a sign-in; a new
	// object each time, so the same provider asked twice scrolls twice.
	const [aiSetupFocus, setAiSetupFocus] = useState<{ providerId: string; now?: true } | null>(null);
	useEffect(() => { if (!settingsOverlay) setAiSetupFocus(null); }, [settingsOverlay]);
	// The connector whose page Settings, Connectors opens on and checks, from a failed step's Open in Settings; a new object each time, so a second press checks again.
	const [connectorsFocus, setConnectorsFocus] = useState<{ name: string } | null>(null);
	const [connectorsList, setConnectorsList] = useState(0);
	const [voiceFirst, setVoiceFirst] = useState(0);
	useEffect(() => { if (settingsOverlay?.section !== "connectors") setConnectorsFocus(null); }, [settingsOverlay?.section]);
	// Settings → General → Instructions for all rooms holds a free-text draft and the overlay renders
	// only the active section, so every way out of that section (close,
	// another section, a fresh open over it) asks once before the draft goes,
	// the way the room modal asks for the room's own text.
	const globalInstructionsDirtyRef = useRef(false);
	const handleGlobalInstructionsDirtyChange = useCallback((dirty: boolean) => { globalInstructionsDirtyRef.current = dirty; }, []);
	const globalInstructionsSaveRef = useRef<(() => Promise<boolean>) | null>(null);
	const registerGlobalInstructionsSave = useCallback((save: () => Promise<boolean>) => { globalInstructionsSaveRef.current = save; }, []);
	// Save and close (or leave) runs the pane's own save; a failed save stays
	// on the pane, which shows its error.
	const [editAgain, setEditAgain] = useState(0);
	const confirmLeavingGlobalInstructions = async (verb: "Close" | "Leave"): Promise<boolean> => {
		if (!(await mayLeaveForm(verb))) {
			setEditAgain((count) => count + 1);
			return false;
		}
		if (!globalInstructionsDirtyRef.current) return true;
		const choice = await confirmChoice({
			title: "Unsaved changes",
			body: "Your instructions for every room have unsaved changes.",
			confirmLabel: verb === "Leave" ? t("Save and leave") : t("Save and close"),
			alternateLabel: verb === "Leave" ? t("Leave without saving") : t("Close without saving"),
			cancelLabel: "Keep editing",
		});
		if (choice === "cancel") {
			setEditAgain((count) => count + 1);
			return false;
		}
		if (choice === "alternate") return true;
		return (await globalInstructionsSaveRef.current?.()) ?? false;
	};
	const openSettings = (section?: SettingsSection): void => {
		void (async () => {
			if (!(settingsOverlay && section === settingsOverlay.section) && !(await confirmLeavingGlobalInstructions("Leave"))) return;
			// Opened by a key, a menu or a notice, no pointer came before the press.
			if (!settingsOverlay) await readSettingsAhead();
			setSettingsOverlay((now) => section ? { section, mobileNav: false, ...(now ? { began: now.began ?? (now.mobileNav ? "nav" : "section") } : {}) } : { section: "general", mobileNav: true });
			// Opening settings re-asks for sign-in and profile state, so the pane
			// never needs a refresh control of its own: it is simply current when
			// it appears, and the focus listener keeps it current after that.
			void refreshAuthStatus();
			void refreshAiProfileStatus();
		})();
	};
	// For what is made once and kept (the room's asks): the newest openSettings, whose leave check reads the overlay as it is now.
	const openSettingsRef = useRef(openSettings);
	openSettingsRef.current = openSettings;
	useEffect(() => setSettingsOpener((section) => openSettingsRef.current(section)), []);
	useEffect(() => onPhoneAccessAddress(() => openSettingsRef.current("remote"), () => { void confirmLeavingGlobalInstructions("Close").then((may) => { if (may) setSettingsOverlay(null); }); }), []);
	// The one-time What's new window after an update. Asked once per app load;
	// the server decides whether there is anything to show. The seen POST is
	// loopback-only ("local" in the remote route policy), so on a remote
	// device it is refused with a 403; apiFetch does not throw on that and
	// the catch below swallows anything else, so the refusal is silent. Each
	// remote device instead dismisses for itself via localStorage, while only
	// the computer records durably; the GET stays readable remotely because
	// the window is purely informative. Shown on any page, a room's too.
	// Any failure here means no window, never a broken app.
	const [whatsNew, setWhatsNew] = useState<{ version: string; sections: WhatsNewSections } | null>(null);
	useEffect(() => {
		let cancelled = false;
		void (async () => {
			try {
				const data = await fetchJson<{ version: string; sections: WhatsNewSections | null; show: boolean }>("/api/whats-new");
				if (cancelled || !data.show || !data.version || !data.sections) return;
				let seenMark: string | null = null;
				try {
					seenMark = localStorage.getItem("exxperts.whats-new-seen");
				} catch {}
				if (seenMark === data.version) return;
				// Only on a shared server, or a page that could not tell (it is shown on every page, a room's too): elsewhere
				// the server's record governs, and a mark written under the earlier rule can be later than what it showed.
				await fetchRemoteClientContext();
				const sections = mayBeOnSharedServer() ? sharedServerReleases(data.sections, seenMark) : data.sections;
				if (cancelled || sections.major.length + sections.minor.length === 0) return;
				setWhatsNew({ version: data.version, sections });
			} catch {}
		})();
		return () => { cancelled = true; };
	}, []);
	// A remote device never sees the Remote access section: the server refuses
	// the admin routes there regardless. Nor does a shared server, which is no
	// one's own computer.
	const clientContext = useRemoteClientContext();
	// Another person signed in on this server: nothing of this page may go on talking as the first one.
	const personChanged = usePersonChanged();
	useEffect(() => {
		if (!personChanged) return;
		suppressReconnectRef.current = true;
		cancelScheduledReconnect();
		cancelScheduledHomeReconnect();
		if (persistTimerRef.current !== null) {
			window.clearTimeout(persistTimerRef.current);
			persistTimerRef.current = null;
		}
		try { wsRef.current?.close(); } catch {}
	}, [personChanged]);
	const computerOnlyControls = showsComputerOnlyControls(clientContext);
	// On a shared server the seen POST is not offered either: the browser's
	// own record above is the only one.
	const dismissWhatsNew = (): void => {
		if (!whatsNew) return;
		try { localStorage.setItem("exxperts.whats-new-seen", whatsNew.version); } catch {}
		if (!clientContext.sharedServer) void apiFetch("/api/whats-new/seen", { method: "POST" }).catch(() => {});
		setWhatsNew(null);
	};
	// "system" follows the OS setting via prefers-color-scheme. The old
	// "exxperts.theme" key is read as a fallback so an explicit pre-appearance
	// choice of light/dark survives the rename; users who never chose follow
	// the system.
	const [appearance, setAppearance] = useState<AppearancePreference>(() => {
		try {
			const saved = localStorage.getItem("exxperts.appearance") ?? localStorage.getItem("exxperts.theme");
			return saved === "light" || saved === "dark" || saved === "system" ? saved : "system";
		} catch {
			return "system";
		}
	});
	// A room's own window looks as the app's.
	useEffect(() => {
		if (!inSmallWindow()) return;
		const follow = ({ key, newValue }: StorageEvent) => { if (key === "exxperts.appearance" && (newValue === "light" || newValue === "dark" || newValue === "system")) setAppearance(newValue); };
		window.addEventListener("storage", follow);
		return () => window.removeEventListener("storage", follow);
	}, []);
	const [systemDark, setSystemDark] = useState(() => (typeof window.matchMedia === "function" ? window.matchMedia("(prefers-color-scheme: dark)").matches : true));
	useEffect(() => {
		if (typeof window.matchMedia !== "function") return;
		const query = window.matchMedia("(prefers-color-scheme: dark)");
		const onChange = (event: MediaQueryListEvent) => setSystemDark(event.matches);
		query.addEventListener("change", onChange);
		return () => query.removeEventListener("change", onChange);
	}, []);
	const theme: ThemeMode = appearance === "system" ? (systemDark ? "dark" : "light") : appearance;
	const [items, setItems] = useState<ChatItem[]>([]);
	// The questions asked on the current connection: only these can still be answered.
	// The runs of due reminders this window has told.
	const remindedRef = useRef<Set<string>>(new Set());
	const liveApprovalIdsRef = useRef<Set<string>>(new Set());
	const [liveApprovalIds, setLiveApprovalIds] = useState<ReadonlySet<string>>(() => new Set());
	// A room's cards whose press was sent and waits for the server's reply, with the value pressed: any frame for that card, or a lost connection, ends the wait.
	const pressesRef = useRef<Map<string, unknown>>(new Map());
	const [presses, setPresses] = useState<ReadonlyMap<string, unknown>>(() => new Map());
	const settlePress = useCallback((requestId: string | null) => {
		if (requestId === null ? pressesRef.current.size === 0 : !pressesRef.current.delete(requestId)) return;
		if (requestId === null) pressesRef.current = new Map();
		setPresses(new Map(pressesRef.current));
	}, []);
	// A device that can only view shows each card waiting, with no answers: what it sends counts for nothing.
	const viewOnly = clientContext.capability === "read-only";
	// Which of the person's screens took the room, while it did (turnLink "elsewhere").
	const [roomScreen, setRoomScreen] = useState<RoomScreen | null>(null);
	// Another of the person's screens has the running answer, while this one stays in the room: it shows the answer from the
	// saved conversation, saves nothing over it, and keeps what is written here until the answer ends.
	const [beside, setBesideState] = useState(false);
	const besideRef = useRef(false);
	/** The person's messages that wait in the other screen's answer. */
	const [besideQueued, setBesideQueued] = useState<ReadonlyArray<{ id: string; text: string }>>([]);
	/** What the room's browser on that screen waits for the person to do ("" once they took it over there); null while it waits for nothing. */
	const [besideBrowser, setBesideBrowser] = useState<string | null>(null);
	const setBeside = (answer: unknown) => {
		const { screen, queued } = (answer ?? {}) as { screen?: RoomScreen; queued?: unknown };
		setBesideQueued(readMessageList(queued));
		if (!screen) setBesideBrowser(null);
		if (!screen && !besideRef.current) return;
		besideRef.current = !!screen;
		setBesideState(!!screen);
		setRoomScreen(screen ?? null);
		setMessagesWait(!!screen);
	};
	const shownItems = useMemo(() => {
		if (roomScreen) return withApprovalsAt(items, roomScreen);
		const shown = withUnansweredApprovals(items, liveApprovalIds);
		return viewOnly ? withViewOnlyApprovals(shown) : shown;
	}, [items, liveApprovalIds, viewOnly, roomScreen]);
	const [composerResetNonce, setComposerResetNonce] = useState(0);
	const closedByFullSaveRef = useRef(false);
	// V6 iterate affordance: a one-shot composer prefill. Set together with a
	// nonce bump (the composer re-seeds its draft from initialDraftValue on a
	// nonce change); cleared by every OTHER nonce bump site so a stale prefill
	// never resurrects after send/reset.
	const [composerPrefill, setComposerPrefill] = useState<BoxDraft>(EMPTY_BOX);
	// The room on the box's label, by its id, as the box last told it; the hint names it.
	const boxAskingRef = useRef<string | null>(null);
	const [boxAsking, setBoxAskingShown] = useState<string | null>(null);
	const setBoxAsking = useCallback((roomId: string | null) => {
		boxAskingRef.current = roomId;
		setBoxAskingShown(roomId);
	}, []);
	// The long job's question the box answers, as the box last told it, kept with its draft when the person leaves the room.
	const boxAnswersRef = useRef<BoxAnswer | null>(null);
	const [boxAnswersJob, setBoxAnswersJob] = useState<string | null>(null);
	const setBoxAnswers = useCallback((question: BoxAnswer | null) => {
		boxAnswersRef.current = question;
		setBoxAnswersJob(question?.name ?? null);
	}, []);
	const sayQuestionGone = useCallback(() => setBoxNotice((was) => ({ key: (was?.key ?? 0) + 1, words: QUESTION_GONE })), []);
	// The line above the box after an Edit it could not take (EDIT_NEEDS_BOX); a new key for each try.
	const [boxNotice, setBoxNotice] = useState<{ key: number; words: string; mark?: string; /** The question these words are about, by its card: they go with it, and stand under no later one. */ about?: string } | null>(null);
	// A yes the person wrote, still in the box because only the card's button counts.
	const yesInBox = useRef<{ about: string; text: string } | null>(null);
	// The people picked in the box, as the box last told them, kept with its draft when the person leaves the room.
	const boxNoteRef = useRef<BoxNote>(NO_NOTE);
	const setBoxNote = useCallback((note: BoxNote) => {
		boxNoteRef.current = note;
	}, []);
	// Notes waiting for the running answer's end, as the server last listed them on this connection (notes_waiting).
	const [waitingNotes, setWaitingNotes] = useState<ChatItem[]>([]);
	// When the newest note this page shows was written, for its seen report.
	const newestNoteShownRef = useRef(0);
	// A draft typed in a room survives leaving and coming back, and a reload of the page (composer-drafts.ts):
	// its text and the room on its label. Staged attachments already persist on the room shelf.
	// Captured on a plain leave, restored on the next open/resume; forget flows
	// (Memento, rest) deliberately drop it, and archiving clears the entry.
	const roomDraftsRef = useRef(new Map<PersistentAgentId, RoomDraft>());
	// Home and the list say what stands unsent in a room: they are drawn again once the room left has parked its box.
	const [, setBoxesParked] = useState(0);
	// The drafts the page before a reload kept, put back among this page's once; a room opening waits for them.
	const draftsBackRef = useRef<Promise<void> | null>(null);
	// When each room was made, as the newest room list said. A room made again elsewhere at a gone room's address has a
	// new one, so the words this page held for the gone room go; a room restored keeps its own, and its words.
	const roomStampsRef = useRef(new Map<PersistentAgentId, number>());
	// Words written on Home for a room, parked until an open of the room puts them in its box (openingBox): `kept` only
	// land there; `sending` go once the room opened by the move they were written for (`move`) can take them.
	const homeWordsRef = useRef(new Map<PersistentAgentId, { kept: string; sending: { words: string; move: number } | null }>());
	// Home's words on their way out of a room's box, and the person's draft to put back once they have gone.
	const sendFromHomeRef = useRef<{ agentId: PersistentAgentId; words: string; box: string; draft: BoxDraft; move: number } | null>(null);
	// A parked draft that asks another room or writes a note, kept apart while Home's words wait alone in its room's box.
	const heldDraftRef = useRef<{ agentId: PersistentAgentId; draft: { box: BoxDraft; conversationId: string | null } } | null>(null);
	// Is a socket open at this instant, and nothing more. It follows the real
	// readyState, including down through a swap, because everything that GATES
	// an action has to be right: a Send that looks available but drops the
	// message, or a level pick that never reaches the wire, is worse than a
	// control that is briefly unavailable. What the user is TOLD is a different
	// question entirely: see connectionWarning below and connection-health.ts.
	const [socketUp, setSocketUp] = useState(false);
	// Which conversation the open connection is for. A room shows one paint before its own connection is made: until then
	// the one still open is the page's before it, which would take a message sent at once and lose it.
	const [socketFor, setSocketFor] = useState<string | null>(null);
	// True from closing one socket until its replacement opens, or closes for
	// real: then the reconnect ladder speaks. Never while the room is trying
	// again after a lost connection. Entering a room is such a swap
	// too, and a busy server can take seconds to open it. Room chrome that only
	// DESCRIBES the connection (the context pill's label, the effort dial's
	// dimming) reads `connected || swapping`, so an ordinary rebind does not
	// flash the word "Offline" at anyone, while everything that gates an action
	// keeps reading `connected` alone. A connect that never ends is closed on
	// CONNECT_DEADLINE_MS, which ends this too.
	const [socketSwapping, setSocketSwapping] = useState(false);
	// The sockets resetLiveUiState closed to make way for the next one, a room's or Home's, which the socket effect makes.
	const closedForNextRef = useRef(new WeakSet<WebSocket>());
	// From a close the server asked to be quiet (RECONNECT_QUIETLY_CLOSE_CODE) until the next socket's ready, or 10 s at most:
	// the chrome says nothing and an open edit stays.
	const [quietSwap, setQuietSwap] = useState(false);
	const quietSwapTimerRef = useRef<number | null>(null);
	// The consult card across a reconnect of the same conversation: the next socket's cleanup keeps it (keepConsultRef), and
	// the next ready frame replaces it with the server's copy, or drops it when the server keeps none (consultKeptRef).
	const keepConsultRef = useRef(false);
	const consultKeptRef = useRef(false);
	// A consult dismissed while the socket was down, in its conversation: that conversation's ready frame that still brings it back is told it is done.
	const consultDoneUnsentRef = useRef<{ agentId: string; conversationId: string; consultId: string } | null>(null);
	// Each conversation's Stop of a question to another room, from its press until the server ends that question: sent
	// again first when the conversation's socket opens. Kept across another room opened in between, never across a reload.
	const consultStopsRef = useRef(new Map<string, string>());
	// On the desktop, the answers that joined this chat after the person's Stop (this page's): they say so, with Remove.
	const [stoppedLate, setStoppedLate] = useState<ReadonlySet<string>>(() => new Set());
	// Each conversation's Remove of such an answer, from its press until the server says the answer went
	// (consult_removed) or a ready frame's conversation lacks it: sent again first whenever its socket opens. Kept
	// across another room opened in between, never across a reload.
	const consultRemovesRef = useRef(new Map<string, string[]>());
	// What the chat's answers from other rooms read (Message.tsx, ConsultThreadItem): which joined after a Stop, and Remove.
	const askedAnswers = useMemo(() => ({ stoppedLate, onRemove: (consultId: string) => removeJoinedConsult(consultId) }), [stoppedLate]);
	// A room socket from its opening until the server has caught it up, or it
	// closes first: its ready, and the replay of a running answer when one
	// follows. Until then the page cannot tell the room is answering, so the
	// server's status says.
	const [catchingUp, setCatchingUpState] = useState(false);
	const catchingUpRef = useRef(false);
	/** The room whose chat was caught up with last: of one that opens, only the list knows what it does. State, not a ref: it is drawn with the questions that came before it, never ahead of them. */
	const [caughtUpWith, setCaughtUpWith] = useState<PersistentAgentId | null>(null);
	const setCatchingUp = (value: boolean) => {
		catchingUpRef.current = value;
		setCatchingUpState(value);
	};
	const caughtUpHere = () => {
		setCaughtUpWith(persistentChatRef.current?.agentId ?? null);
		setCatchingUp(false);
	};
	// The only connection state the user is ever shown: a sustained, confirmed
	// inability to reach the engine, past a grace window, after retries that
	// really failed. False through boot and through every ordinary swap.
	const [connectionWarning, setConnectionWarning] = useState(false);
	// Signed out, not lost: on a shared server a sign-in that ran out also
	// ends the connection. Before saying it is lost, the page asks once
	// whether the person is still signed in; a 401 sends it to sign in
	// (apiFetch). Any other answer, or none at all (an outage, a restart),
	// is a real loss and the text shows. On this computer it shows at once.
	const [signInChecked, setSignInChecked] = useState(false);
	// A 401 the redirect did not act on (it never goes twice within 15 s): the
	// session ended, and the banner says so with a way to sign in.
	const [sessionEnded, setSessionEnded] = useState(false);
	useEffect(() => { if (sessionEnded) dropAllKeptRooms(); }, [sessionEnded]);
	// Whether the first failed attempt of this outage has already asked.
	const signInProbedRef = useRef(false);
	// Each check has a number; only the newest one's answer counts, so an older one that comes back late cannot undo it.
	const signInProbeSeqRef = useRef(0);
	async function askIfSignedIn(): Promise<void> {
		const mine = ++signInProbeSeqRef.current;
		try {
			const res = await apiFetch("/api/auth/status");
			if (mine === signInProbeSeqRef.current) setSessionEnded(res.status === 401);
			void res.body?.cancel();
		} catch {}
	}
	useEffect(() => {
		setSignInChecked(false);
		if (!connectionWarning || !clientContext.sharedServer) return;
		let cancelled = false;
		void askIfSignedIn().finally(() => { if (!cancelled) setSignInChecked(true); });
		return () => { cancelled = true; };
	}, [connectionWarning, clientContext.sharedServer]);
	const showConnectionLost = connectionWarning && (!clientContext.sharedServer || signInChecked);
	// Room WS auto-reconnect: "reconnecting" while backoff attempts run,
	// "failed" once the attempt cap is reached (only the manual Reconnect
	// affordance or a tab re-focus starts a new cycle). The pill copy follows
	// this so it never claims "Reconnecting" while nothing is trying.
	const [roomReconnectState, setRoomReconnectState] = useState<"idle" | "reconnecting" | "failed">("idle");
	// The open room dials a server that doesn't answer; not a room that stopped for another reason, which is "failed" too.
	const [roomDials, setRoomDials] = useState(false);
	const [lossSaid, setLossSaid] = useState(false);
	/** The page has spoken of the loss that the next "ready" ends. */
	const lossToldRef = useRef(false);
	// The provider the open conversation is locked to, once the server said it
	// is signed out ("" when the server did not name it); null otherwise.
	// The provider the room was refused for at opening, with its key's state when it is a key connection.
	const [signedOut, setSignedOut] = useState<{ provider: string; key?: CredentialKey } | null>(null);
	const signedOutProvider = signedOut?.provider ?? null;
	const signedOutProviderRef = useRef(signedOutProvider);
	signedOutProviderRef.current = signedOutProvider;
	// The room's model is no longer offered: stopped like a signed-out
	// provider, but no sign-in brings it back, so the notice offers only
	// another model.
	// The refused model's name when the refusal gave one: a conversation's own model can differ from the room's pick.
	const [roomModelNotOffered, setRoomModelNotOffered] = useState<false | { model?: string; damaged?: true }>(false);
	// What stopped the room is put right and it dials again: it is opening, no longer stopped, until the server refuses
	// anew or the connection fails.
	const [stopPutRight, setStopPutRight] = useState(false);
	// Another window moved this room to a new conversation: this one offers Reload, and sends nothing until then.
	const [roomMovedOn, setRoomMovedOn] = useState(false);
	const [turnLink, setTurnLinkState] = useState<TurnLink>("live");
	const turnLinkRef = useRef<TurnLink>("live");
	const [followedTurn, setFollowedTurnState] = useState<FollowedTurn | null>(null);
	const followedTurnRef = useRef<FollowedTurn | null>(null);
	const setFollowedTurn = (followed: FollowedTurn | null) => {
		followedTurnRef.current = followed;
		setFollowedTurnState(followed);
	};
	/** Whether a save now goes to the room's conversation: the link allows it and no answer is held only from its newest message on. */
	const savesNow = () => savesConversation(turnLinkRef.current) && followedTurnRef.current === null && !besideRef.current;
	// Counts the waits through a dropped connection: a check begun in one wait never ends a later one.
	const reconnectWaitRef = useRef(0);
	// The room's own scheduled task has it ("answering" for the task's time): what is written waits on this page.
	const [roomTask, setRoomTaskState] = useState<RoomTask | null>(null);
	const roomTaskRef = useRef<RoomTask | null>(null);
	// The next opening follows a task: no connection was lost, so none is announced as back.
	const afterTaskRef = useRef(false);
	const setRoomTask = (task: RoomTask | null) => {
		if (task) afterTaskRef.current = true;
		roomTaskRef.current = task;
		setRoomTaskState(task);
	};
	// A reminder has the room for a moment only: the line over the box, with Stop, is for a task that takes longer.
	const [taskTakesTime, setTaskTakesTime] = useState(false);
	useEffect(() => {
		if (roomTask === null) return;
		const timer = window.setTimeout(() => setTaskTakesTime(true), 3_000);
		return () => { window.clearTimeout(timer); setTaskTakesTime(false); };
	}, [roomTask !== null]);
	/** On a shared server nothing waits on a page: the room's line does that. */
	const keepsForTask = () => roomTaskRef.current !== null && knownRemoteClientContext()?.sharedServer !== true;
	const setTurnLink = (link: TurnLink) => {
		if (link !== "answering") setRoomTask(null);
		if (link === "reconnecting" && turnLinkRef.current !== "reconnecting") reconnectWaitRef.current += 1;
		turnLinkRef.current = link;
		setTurnLinkState(link);
		if (link !== "elsewhere") setRoomScreen(null);
	};
	// A turn failed on the sign-in (a key that is gone or refused, a failed
	// refresh) while the socket stayed up: the same one notice, until a
	// sign-in in AI setup, the next message, or the conversation moves. The
	// server reads the sign-ins again before every message, so the next send
	// after a sign-in runs on it.
	const [turnSignedOut, setTurnSignedOut] = useState<{ provider: string; key?: CredentialKey } | null>(null);
	const turnSignedOutProvider = turnSignedOut?.provider ?? null;
	const [busy, setBusy] = useState(false);
	const [turnCancelling, setTurnCancelling] = useState(false);
	const [turnInterruptedNote, setTurnInterruptedNote] = useState<string | null>(null);
	// The room is shortening the conversation (from compaction_start to its end), which can take tens of seconds.
	const [shortening, setShortening] = useState(false);
	// The room takes no message now (it shortens the chat, in this window or another, or asks the last answer again): what is sent waits on this page, on disk.
	const [messagesWait, setMessagesWait] = useState(false);
	const [lastEdit, setLastEditState] = useState<LastMessageEditState | null>(null);
	// Set with the state, not at the next render: the server's answer to a sent edit can arrive before that render.
	const lastEditRef = useRef(lastEdit);
	const setLastEdit = (next: LastMessageEditState | null) => {
		lastEditRef.current = next;
		setLastEditState(next);
	};
	// The message that can no longer be edited, by its bubble's id: the server said so when the room opened, the conversation was shortened since, or an edit of it was refused. A newer message is not held by it.
	const [editBlockedId, setEditBlockedId] = useState<string | null>(null);
	const [sessionVersion, setSessionVersion] = useState(0);
	const [usage, setUsage] = useState<SessionUsage>(ZERO_USAGE);
	const [contextHealth, setContextHealth] = useState<ContextHealthStatus | null>(null);
	// Reasoning effort for the open room, as the server reported it on ready:
	// the sticky level plus the levels the room's locked model can actually do.
	// Null until a room says so, and while a server predating the control runs.
	const [roomEffort, setRoomEffort] = useState<{ level: string; ladder: Array<{ level: string; label: string }> } | null>(null);
	const roomEffortRef = useRef<{ level: string; ladder: Array<{ level: string; label: string }> } | null>(null);
	// A model picked for the open conversation, shown as its model until the
	// room confirms or refuses the switch: "waiting" while the room answers
	// (the switch goes when the answer ends), "sending" once it is asked. A
	// reload drops it, so the control never names a model the room did not get.
	// `level`: an effort set on the picked model's dial meanwhile. It lives here
	// so it goes wherever the pick goes, and reaches the room only as the pick takes over.
	// `readyingFor`: the picked model's name, where the room shortens the chat for it before the switch.
	const [heldModelPick, setHeldModelPick] = useState<{ agentId: string; conversationId: string; lock: RoomModelLock; phase: "waiting" | "sending"; level?: string; readyingFor?: string } | null>(null);
	const heldModelPickRef = useRef(heldModelPick);
	heldModelPickRef.current = heldModelPick;
	// A pick's request on the wire while the room gets the chat ready for it, until that request settles: a newer pick
	// made meanwhile waits behind it and takes the held place, and Stop still reaches this one.
	const [readyingPick, setReadyingPick] = useState<{ agentId: string; conversationId: string; name: string } | null>(null);
	// The pick whose chat the room has begun to shorten: its line says so until the switch, not getting ready again.
	const [readyingShortened, setReadyingShortened] = useState<typeof readyingPick>(null);
	useEffect(() => {
		if (shortening && readyingPick) setReadyingShortened(readyingPick);
	}, [shortening, readyingPick]);
	// For the pick handler, which runs outside the render that computed it.
	const roomInFlightRef = useRef(false);
	// Switch requests on the wire, per conversation: a later pick in the same
	// conversation waits for them, so the last pick is the one that stays. The
	// tick redraws when one starts and re-runs the held-pick effect when one ends.
	const switchesInFlightRef = useRef(new Map<string, number>());
	// The model each conversation's newest switch goes to, while one is on the wire: the box names it.
	const switchingToRef = useRef(new Map<string, RoomModelLock>());
	const [switchesTick, setSwitchesTick] = useState(0);
	// Conversations whose switch was written but answered with a failure: no
	// writer of the page saves their lines until it has read what the switch
	// stored (savePersistentAgentThread and the pagehide save ask savesHeldFor).
	const switchOutcomeUnknownRef = useRef(new Set<string>());
	const savesHeldFor = (agentId: string, conversationId: string) => switchOutcomeUnknownRef.current.has(`${agentId}\n${conversationId}`);
	const switchesInFlightFor = (agentId: string, conversationId: string) => switchesInFlightRef.current.get(`${agentId}\n${conversationId}`) ?? 0;
	// A model change the room has not settled holds every turn of this
	// conversation where it goes out (sendMessage, continueAfterFailure), so no
	// answer runs on the model being left: a held pick, or a switch still on the
	// wire, which outlives the held pick when the page leaves and comes back.
	function modelChangePendingFor(chat: PersistentChatConfig): boolean {
		if (!chat) return false;
		return heldPickFor(chat) !== null || switchesInFlightFor(chat.agentId, chat.conversationId) > 0;
	}
	function heldPickFor(chat: PersistentChatConfig) {
		const held = heldModelPickRef.current;
		return chat && held && held.agentId === chat.agentId && held.conversationId === chat.conversationId ? held : null;
	}
	// The model panel opens from its control and from the chat's "Choose another model".
	const [modelPanelOpen, setModelPanelOpen] = useState(false);
	// The switch window, for a model this conversation is too long for.
	const [modelSwitchAsk, setModelSwitchAsk] = useState<{ agentId: string; conversationId: string; lock: RoomModelLock; name: string } | null>(null);
	// The model the next conversation continues on once this Remember saves:
	// sent with every proposal of this Remember, and kept by the server with
	// its job, which hands it back after a reload.
	const rememberContinueOnRef = useRef<{ agentId: string; conversationId: string; lock: RoomModelLock } | null>(null);
	// V5: the right pane is a single slot with two possible occupants — the
	// approval preview and the artifact viewer. One state value = last-click-wins
	// by construction; the pane header always names the occupant.
	type ChangesShown = { kind: "changes"; roomId: string; steps: readonly FileStep[]; /** The job's report it was opened from. */ over?: { kind: "report"; jobId: string } };
	type RightPaneOccupant =
		| { kind: "preview"; data: ApprovalPreviewData }
		// `roomId`: a file of another room than the open one, a linked room's Room files (room-additions.ts).
		// `folderFile`: a file of the room's folders at the computer, drawn from its bytes (folder-files.tsx).
		| { kind: "artifactViewer"; taskId: string; templateLabel: string; artifact: { relativePath: string; extension: string }; asset?: AssetRowView; /** Opened from the room's Files, which it goes back to. */ fromFiles?: true; /** Opened from the list of all an answer changed, which it goes back to. */ fromChanges?: ChangesShown; roomId?: string; folderFile?: FolderFileShown; /** Bumped when the person took an earlier version: the file is drawn again. */ again?: number; /** Opened at a place an answer rests on. */ place?: OpenedPlace; /** Opened as the earlier picture of this one in Files. */ newer?: string; }
		// A finished long job's report. `from`: the page it was opened from; `over`: the room's panel stood there and comes back.
		| { kind: "report"; jobId: string; from?: AppRoute; words?: string; over?: true }
		// All an answer or a job did to files (changes-panel.tsx).
		| ChangesShown
		// A question asked beside the chat, which the chat never holds (side-chat.tsx).
		| { kind: "side" }
		// The room's Files and Memory.
		| { kind: "attachments" };
	const [rightPane, setRightPane] = useState<RightPaneOccupant | null>(null);
	// Synchronous mirror for the WS handlers (toast suppression / run-view swap
	// read the pane at event time, not at closure-capture time).
	const rightPaneRef = useRef<RightPaneOccupant | null>(null);
	rightPaneRef.current = rightPane;
	// Moved on by each click on an answer's file card and each change of the side panel: a card's file found late opens
	// only when nothing came between, so a newer click, a file chosen meanwhile or the panel opened and closed again wins.
	const folderFileTurn = useRef(0);
	useEffect(() => { folderFileTurn.current += 1; }, [rightPane]);
	const [artifactMaximized, setArtifactMaximized] = useState(false);
	const artifactMaximizedRef = useRef(artifactMaximized);
	artifactMaximizedRef.current = artifactMaximized;
	// What stood beside the chat before a file took its place: a look at one leaves the room as it was.
	const paneBeforeFileRef = useRef(rightPane);
	if (rightPane?.kind !== "artifactViewer") paneBeforeFileRef.current = rightPane;
	const attachmentsScrollRef = useRef(0);
	const foldersShownRef = useRef<FilesAsShown | null>(null);
	// Bumped when the bytes behind the OPEN viewer's file changed: the address
	// doesn't, so the frame key must.
	const [viewerReloadNonce, setViewerReloadNonce] = useState(0);
	/** `waits`: told where rooms are left, it stays until a room shows it. */
	const [exportNotice, setExportNotice] = useState<{ kind: "success" | "error"; text: string; waits?: boolean } | null>(null);
	useEffect(() => onLeftUnsaved((name, loose) => setExportNotice(loose ? { kind: "error", text: `Your changes in ${name} aren't saved yet, and this browser has no room to keep them. Leave this page open: it goes on trying.`, waits: true } : { kind: "success", text: `Your changes in ${name} aren't saved yet. They are kept here: open the file and press Edit to go on.`, waits: true })), []);
	// Copy this room: the dialog open on a room, with a name filled in from the card; and what Undo couldn't do.
	const [newRoomDialog, setNewRoomDialog] = useState<{ roomId: PersistentAgentId } | null>(null);
	// An Undo the server refused: its words, and whether it only has to wait (a quiet notice) or failed (an error).
	const [newRoomNotice, setNewRoomNotice] = useState<{ text: string; wait: boolean } | null>(null);
	// Desktop app only: the done-moment also reaches the OS notification
	// center when the window is hidden (close-to-tray) or unfocused, where the
	// room's Answer ready mark cannot be seen. Clicking navigates to exxperts://focus, the
	// sandboxed page's one channel for asking the shell to show the window,
	// and goes to what it told of (`at`).
	// A `tag` makes a later notification with the same tag replace this one, from any window.
	// A room's questions notify under the room's tag alone: two windows show one, and a later wait replaces it.
	const answerWaitTag = (agentId: PersistentAgentId) => `needs-answer:${agentId}`;
	// It says whether a notification was raised.
	const notifyDesktop = (title: string, body: string, tag?: string, at?: AppRoute, silent = false): boolean => {
		// The small window's room is told by the app's own window, which has every room.
		if (!document.documentElement.classList.contains("desktop-app") || inSmallWindow()) return false;
		if (!document.hidden && document.hasFocus()) return false;
		if (typeof Notification === "undefined" || Notification.permission !== "granted") return false;
		const n = new Notification(title, { body, ...(tag ? { tag } : {}), silent });
		n.onclick = () => {
			window.focus();
			window.location.href = "exxperts://focus";
			if (at) void followRoute(at);
		};
		// Badge signal: the shell marks the tray; intercepted navigation, the
		// page never actually leaves. While the page is still loading it would
		// cancel that load, and the app's start fails on it: it waits until then.
		const badge = () => { window.location.href = "exxperts://task-done"; };
		if (document.readyState === "complete") badge();
		else window.addEventListener("load", () => window.setTimeout(badge), { once: true });
		return true;
	};
	/** Without a sound: nothing waits for the person. A later answer in the same room takes this one's place. */
	const tellEnded = (agentId: PersistentAgentId, name: string | undefined, failed: boolean) => {
		const room = shownRoomName(name) || "This room";
		notifyDesktop(failed ? `${room} couldn't finish` : `${room} finished a response`, failed ? "Open the room to see why." : "The answer is saved in the room's conversation.", `finished:${agentId}`, { screen: "room", agentId }, true);
	};
	/** An answer in the room open here is told where nobody can see it: this window is closed or covered, and no other one shows the room. A call says it aloud. */
	async function tellEndedOutOfSight(chat: { agentId: PersistentAgentId; displayName?: string }, failed: boolean): Promise<void> {
		if (voice.callWith === chat.agentId) return;
		if (!document.hidden && (document.hasFocus() || !(await shell()?.covered?.().catch(() => false)))) return;
		const itsWindow = (await roomsInWindows())?.get(chat.agentId);
		if (!itsWindow || itsWindow === "hidden") tellEnded(chat.agentId, chat.displayName, failed);
	}
	// Smoke hook for the desktop shell's end-to-end notification check; inert
	// in the browser (the gate above no-ops without the desktop-app class).
	(window as unknown as { __exxDesktopNotify?: typeof notifyDesktop }).__exxDesktopNotify = notifyDesktop;
	const [exportCollision, setExportCollision] = useState<ExportCollision | null>(null);
	// Remove-from-list Undo window: one toast, one removable row at a time.
	const [removeNotice, setRemoveNotice] = useState<{ taskId: string } | null>(null);
	// Unified delete (files-management slice): the informed-confirm prompt, the
	// undo-window toast (bytes go when it does), and the Save… filename step.
	// The toast carries its room so a room switch can still commit honestly.
	/** A file of the room's folders just deleted: it waits 30 days, the notice is the quick way back. */
	const [folderDeleteNotice, setFolderDeleteNotice] = useState<{ roomId: string; name: string; token: string } | null>(null);
	// `went`: the file is in another room now, under that name there; Undo takes it out of there again. Copied, it never left: no token.
	const [fileDeleteNotice, setFileDeleteNotice] = useState<{ agentId: string; name: string; token: string | null; until: number; went?: FileWent } | null>(null);
	const [fileToMove, setFileToMove] = useState<string | null>(null);
	const [saveAsPrompt, setSaveAsPrompt] = useState<{ shelfName: string } | null>(null);
	// Which room's shelf listing has actually loaded — the projection treats the
	// shelf as truth (deleted files drop their rows) only once it knows it.
	const [roomFilesKnownFor, setRoomFilesKnownFor] = useState<string | null>(null);
	const [roomFilesFailed, setRoomFilesFailed] = useState(false);
	// Assets panel (contract §2 rung 3): the thread's ledger rows, refetched on
	// every event that can change them — server truth, no client cache.
	const [assetLedgerRows, setAssetLedgerRows] = useState<AssetLedgerRowInput[]>([]);
	const [assetDeleteConfirm, setAssetDeleteConfirm] = useState<AssetRowView | null>(null);
	// The room's shelf listing (user-added rows + composer truth)
	// and the composer's staged attachments — files already uploaded and parsed,
	// waiting to ride the next message. The chip shows the honest parse state.
	const [roomShelfFiles, setRoomShelfFiles] = useState<RoomShelfFile[]>([]);
	const [stagedAttachments, setStagedAttachments] = useState<StagedAttachment[]>([]);
	const stagedAttachmentsRef = useRef<StagedAttachment[]>([]);
	// Before the box hears that its files are in and sends what was pressed.
	useLayoutEffect(() => { stagedAttachmentsRef.current = stagedAttachments; }, [stagedAttachments]);
	// The files in the box of each room the person left, as its words are kept: they are there again when the room is.
	const stagedAwayRef = useRef(new Map<PersistentAgentId, StagedAttachment[]>());
	/** Changes the files in a room's box, on screen or left. */
	const changeStaged = useCallback((agentId: PersistentAgentId, change: (files: StagedAttachment[]) => StagedAttachment[]) => {
		if (persistentChatRef.current?.agentId === agentId) setStagedAttachments(change);
		else stagedAwayRef.current.set(agentId, change(stagedAwayRef.current.get(agentId) ?? []));
	}, []);
	/** While a room opens, its frame stands and takes the files: that room, or null while its own id isn't known yet. */
	const frameTakesRef = useRef<{ agentId: PersistentAgentId | null } | null>(null);
	// How many files could not be added: a message that waited for one of them stays in the box.
	const [filesNotIn, setFilesNotIn] = useState(0);
	/** Counts the person's Stops, for a message with files that waits in the box. */
	const [stops, setStops] = useState(0);
	// Store-wide GC (contract §4): assessed once per app load; the safety valve
	// stays silent below its threshold. Not on a shared server: it lists every
	// room's tasks, so it is not asked for there.
	const [gcAssessment, setGcAssessment] = useState<TaskStoreGcView | null>(null);
	const [gcReviewOpen, setGcReviewOpen] = useState(false);
	const [gcBusy, setGcBusy] = useState(false);
	useEffect(() => {
		void (async () => {
			try {
				if ((await fetchRemoteClientContext()).sharedServer) return;
				const res = await apiFetch("/api/task-store/gc");
				if (!res.ok) return;
				const data = await res.json().catch(() => null);
				if (data?.proposal) setGcAssessment(data);
			} catch {
				// The valve is best-effort; the next app load re-assesses.
			}
		})();
	}, []);
	// Low-churn shim: the existing preview call sites keep working unchanged.
	const preview = rightPane?.kind === "preview" ? rightPane.data : null;
	// Clearing keeps the room's Attachments: a dropped connection is no reason to
	// lose them, and leaving the room closes them itself.
	/** What stands at the right of the chat once what is open there closes: the side chat it was opened over, or nothing. */
	const besideNow = (): RightPaneOccupant | null => (sideUnder.current !== null && sideUnder.current === persistentChatRef.current?.agentId && sideIsKept(sideUnder.current) ? { kind: "side" } : null);
	/** The room whose side chat lies under what is open. */
	const sideUnder = useRef<PersistentAgentId | null>(null), kindBefore = useRef<string | undefined>(undefined);
	useLayoutEffect(() => {
		const kind = rightPane?.kind, before = kindBefore.current;
		kindBefore.current = kind;
		if (!kind || kind === "side") sideUnder.current = null;
		else if (before === "side") sideUnder.current = persistentChatRef.current?.agentId ?? null;
	}, [rightPane?.kind]);
	const setPreview = (data: ApprovalPreviewData | null) => setRightPane((pane) => (data ? { kind: "preview", data } : pane?.kind === "attachments" || (pane?.kind === "artifactViewer" && pane.fromFiles) ? pane : besideNow()));

	// The room settings wheel in the topbar opens the same modal the launcher
	// card's wheel opens. Declared here because the Escape handler below has to
	// yield to it.
	const [roomSettingsOpen, setRoomSettingsOpen] = useState(false);
	/** The last press that asked for what a room may do, which its settings then show. */
	/** This computer has no folder window: the path is typed in the room's settings. */
	const [rightsTyped, setRightsTyped] = useState(0);
	const [roomSettingsPane, setRoomSettingsPane] = useState<SettingsPane | undefined>(undefined);
	// The room's "Remember without the preview" switch, for the Remember
	// button's tooltip: read on entering the room and whenever Room settings
	// (where it is changed) closes.
	const [rememberSkipsPreview, setRememberSkipsPreview] = useState(false);
	const [workspaceHint, setWorkspaceHint] = useState<WorkspaceHint | null>(null);
	// The no-folder line's Choose folder…, in the room it was pressed in: the computer's window is open, or the window or the save failed, with the line to show.
	// Each press is its own (`press`): only its own answers change the line.
	const [noFolderPick, setNoFolderPick] = useState<{ roomId: PersistentAgentId; press: AbortController; state: "choosing" } | { roomId: PersistentAgentId; press: AbortController; state: "refused"; line: string } | null>(null);
	// The request that holds that window open: leaving its room closes the window.
	const noFolderWindowRef = useRef<{ roomId: PersistentAgentId; controller: AbortController } | null>(null);

	// Escape closes the artifact/run pane, the keyboard twin of clicking its X
	// or the selected card. A maximized pane restores first (one Escape per
	// step), and any open dialog above the pane (delete confirm, export
	// collision, file-delete confirm, Save-as prompt, room settings) owns Escape
	// until dismissed — one Escape, one layer.
	// As an Escape layer it keeps that Escape from the room's own keys too: the
	// composer's Stop and a waiting question's deny.
	useKeysBackToChat(rightPane?.kind === "attachments" || rightPane?.kind === "artifactViewer" || rightPane?.kind === "report" || rightPane?.kind === "changes" || rightPane?.kind === "side");
	const paneTakesEscape = rightPane?.kind === "artifactViewer" || rightPane?.kind === "changes" || rightPane?.kind === "report" || (rightPane?.kind === "attachments" && !panelStandsOpen());
	useEscapeKey(() => {
		// A dialog that is not in this component's state (the expanded
		// diagram viewer) owns Escape the same way: one Escape, one layer.
		if (document.querySelector('[aria-modal="true"]')) return;
		// The room asks something and Esc stands on its Not now: the question comes first.
		if (document.querySelector('.ask-panel[data-box-empty="1"]') && askPanelEscape(false)) return;
		if (artifactMaximized) setArtifactMaximized(false);
		else if (browserFull) setBrowserFull(false);
		else if (rightPane?.kind === "report" && rightPane.from) leaveReport(rightPane.from, rightPane.jobId);
		else closePaneFile();
	}, paneTakesEscape && !assetDeleteConfirm && !exportCollision && !saveAsPrompt && !roomSettingsOpen, rightPane?.kind === "report" && !!rightPane.from);
	const [conversationId, setConversationId] = useState<string>(() => newConversationId());
	const [authStatus, setAuthStatus] = useState<AuthStatusResponse | null>(null);
	const [modelStatus, setModelStatus] = useState<WebChatModelStatus | null>(null);
	// The socket's handlers outlive the render that made them: they read the provider names here.
	const modelStatusRef = useRef(modelStatus);
	modelStatusRef.current = modelStatus;
	const [aiProfileStatus, setAiProfileStatus] = useState<PersistentAgentAiProfileSelectionStatus | null>(null);
	// Which providers are gateways, for the socket's handlers.
	const aiProfileStatusRef = useRef(aiProfileStatus);
	aiProfileStatusRef.current = aiProfileStatus;
	const [persistentAgentStatuses, setPersistentAgentStatuses] = useState<PersistentAgentStatus[]>([]);
	const persistentAgentStatusesRef = useRef(persistentAgentStatuses);
	persistentAgentStatusesRef.current = persistentAgentStatuses;
	/** The list as it stood when the open room's connection was last lost. */
	const [statusesBeforeLoss, setStatusesBeforeLoss] = useState<PersistentAgentStatus[] | null>(null);
	// Before anything draws a room: its colour is given from the whole list, so no two rooms share one while there are enough.
	noteRooms(persistentAgentStatuses);
	// Whether the open room has nothing in memory yet, for the socket's handlers: set from the room's status each render.
	const roomMemoryEmptyRef = useRef(false);
	const [persistentAgentStatus, setPersistentAgentStatus] = useState<PersistentAgentStatus | null>(null);
	// The person's linked room of the open room (room-additions.ts, addLinkedRoom) while they are in it: the room it
	// belongs to, and its status, which no list holds, so Home and every list leave it out.
	const [linkedRoom, setLinkedRoom] = useState<{ roomId: string; status: PersistentAgentStatus } | null>(null);
	const linkedRoomRef = useRef(linkedRoom);
	linkedRoomRef.current = linkedRoom;
	// A room's status as the server has it now: the room list's, or for the open linked room, which no list holds, its
	// own, kept as the page's copy too. Undefined for a room the list doesn't hold.
	async function freshRoomStatus(agentId: string): Promise<PersistentAgentStatus | undefined> {
		if (linkedRoomRef.current?.status.id !== agentId) return (await fetchPersistentAgentStatuses()).find((candidate) => candidate.id === agentId);
		const status = await fetchPersistentAgentStatus(agentId);
		setLinkedRoom((now) => (now?.status.id === status.id ? { ...now, status } : now));
		return status;
	}
	// A room's status by its id: the room list's, or the open linked room's.
	const roomStatusOf = (agentId: string | null | undefined): PersistentAgentStatus | undefined => persistentAgentStatuses.find((status) => status.id === agentId) ?? (linkedRoom && linkedRoom.status.id === agentId ? linkedRoom.status : undefined);
	/** A room's name as its top bar shows it, or "" for a room not listed. */
	const roomFrameName = (agentId: string, status = roomStatusOf(agentId)): string => {
		const name = shownRoomName(status?.displayName);
		return name ? whoseRoomLabel(name, status?.sharing) : "";
	};
	// Rooms observed finishing a response WITHOUT us
	// inside (left mid-generation, or found in flight from outside). When a
	// status refresh later shows such a room settled with a completed turn,
	// its card and row get an "Answer ready" mark until the room is opened. Session-
	// local by design, like the transcript itself before a checkpoint.
	const backgroundCookingRoomsRef = useRef(new Set<PersistentAgentId>());
	// Rooms reads begun, and per room the count when it was last opened: a read begun before a room's opening
	// may have been answered before the person saw its answer, so it says nothing of that room's marks.
	const statusReadsBegunRef = useRef(0);
	const roomOpenedAtReadRef = useRef(new Map<PersistentAgentId, number>());
	// Long-lived callers (the mount-scoped window-focus listener) must invoke
	// the CURRENT render's refreshPersistentAgentStatus: a pinned first-render
	// closure reads persistentChat as forever-null, which made the refresh
	// treat the open room as "cooking with nobody inside" and raise the
	// done moment at the user sitting in front of the answer.
	const refreshPersistentAgentStatusRef = useRef<typeof refreshPersistentAgentStatus>(async () => {});
	// The room this tab just left, while the server may not have seen its socket close yet.
	const leftRoomRef = useRef<{ id: string; at: number } | null>(null);
	const refreshSetupStatusRef = useRef<() => void>(() => {});
	refreshSetupStatusRef.current = () => {
		void refreshAuthStatus();
		void refreshAiProfileStatus();
	};
	/** An AI's saved key was closed when it was last read: an answer may mean it opened since. */
	const sawClosedAiRef = useRef(false);
	sawClosedAiRef.current = aiProfileStatus?.profiles.some((profile) => profile.provider.closed) === true;
	const [backgroundReadyRooms, setBackgroundReadyRooms] = useState<ReadonlySet<PersistentAgentId>>(new Set());
	// Rooms with a purge in flight: the delete endpoint may be
	// retrying for a few seconds after an in-room delete, and the card must not
	// offer a door into a room that is about to stop existing.
	const [purgingRooms, setPurgingRooms] = useState<ReadonlySet<PersistentAgentId>>(new Set());
	// A room whose answer waits for this person: its note (room-asks-note.tsx), only heard where the list of rooms stands
	// beside the page and says it, for ROOM_ASKS_NOTE_MS, or less if the wait ends or the room is opened, one room at a
	// time; what the list says stays. Per room, what its current wait has had: its note, its system
	// notification, and the question they were for. A room is dropped once its wait ends, and another question starts a
	// new wait, so a question raises each once and a later one in the same room again.
	const [answerWaitNotice, setAnswerWaitNotice] = useState<RoomThatAsks | null>(null);
	const answerWaitNoticeRef = useRef(answerWaitNotice);
	const showAnswerWaitNotice = (notice: RoomThatAsks | null) => {
		answerWaitNoticeRef.current = notice;
		setAnswerWaitNotice(notice);
	};
	const answerWaitsToldRef = useRef(new Map<PersistentAgentId, { notice: boolean; notified: boolean; asks?: string }>());
	const [persistentThread, setPersistentThread] = useState<PersistentAgentThread | null>(null);
	const [persistentChat, setPersistentChat] = useState<PersistentChatConfig>(null);
	const connectionKey = `${persistentChat?.agentId ?? ""} ${conversationId}`;
	const connected = socketUp && socketFor === connectionKey;
	// An answer that starts meanwhile (another window), a reminder that comes, or the connection lost, ends an open edit: what was changed goes into the message box.
	// A sent edit the server neither took nor refused when the room is idle again (it answered the prompt with an error) is over too: nothing stays dimmed.
	useEffect(() => {
		if (busy || (!connected && !quietSwap)) {
			const edit = lastEditRef.current;
			cancelEdit();
			if (edit?.phase === "editing" && edit.of === persistentChat?.conversationId && edit.draft?.trim() && edit.draft.trim() !== edit.text.trim()) wordsToBox(edit.draft.trim());
		}
		if (!busy && lastEditRef.current?.phase === "sent") setLastEdit(null);
	}, [busy, connected, quietSwap]);
	// The new room dialog belongs to the room it was opened on: once another room or Home is shown, it is closed.
	const shownRoomId = persistentChat?.agentId ?? null;
	const newRoomOnceShown = useRef<{ roomId: PersistentAgentId; move: number } | null>(null);
	useEffect(() => {
		const wish = newRoomOnceShown.current;
		const asked = wish && wish.roomId === shownRoomId && wish.move === addressMovesRef.current ? shownRoomId : null;
		if (shownRoomId !== null) newRoomOnceShown.current = null;
		setNewRoomDialog((open) => (asked ? { roomId: asked } : open && open.roomId !== shownRoomId ? null : open));
	}, [shownRoomId]);
	// The chat's earlier messages, which a later release keeps apart from the conversation: held here apart from `items`,
	// so no save carries them, and asked for one part at a time as the reader nears the top. None on a shared server yet.
	const [earlier, setEarlier] = useState<EarlierMessages | null>(null);
	// Clear screen: the last message this page put out of view, ahead of the one the room's status names; and whether the cleared messages show again, until the room is left.
	const [clearedHere, setClearedHere] = useState<{ agentId: PersistentAgentId; upTo: string } | null>(null);
	const [earlierOpen, setEarlierOpen] = useState(false);
	useEffect(() => setEarlierOpen(false), [persistentChat?.agentId]);
	const earlierRef = useRef<EarlierMessages | null>(null);
	earlierRef.current = earlier;
	const earlierAskedRef = useRef<string | null>(null);
	const pageDeletesRef = useRef<PageDeletes>([]);
	// For the room that opens next: where the person stood in it, and the earlier parts they had read to get there.
	const [openAt, setOpenAt] = useState<{ conversationId: string; place: ChatPlace } | null>(null);
	const earlierBackRef = useRef<EarlierMessages | null>(null);
	// The open room's messages as they are drawn, for its copy as it is left (room-kept.ts).
	const drawnRef = useRef<KeptPart[]>([]);
	// When this page last left each room: for a moment the list still names the lock it held there.
	const leftAtRef = useRef(new Map<PersistentAgentId, number>());
	const justLeft = (agentId: PersistentAgentId): boolean => Date.now() - (leftAtRef.current.get(agentId) ?? 0) < OWN_LOCK_LINGERS_MS;
	const loadEarlier = useCallback(() => {
		const at = earlierRef.current;
		if (!at?.more) return;
		const asked = `${at.key}\0${at.oldest ?? ""}`;
		if (earlierAskedRef.current === asked) return;
		earlierAskedRef.current = asked;
		const [agentId, conversationId] = at.key.split("\0") as [string, string];
		const deletesSeen = pageDeletesRef.current.length;
		void apiFetch(`/api/persistent-agents/${encodeURIComponent(agentId)}/threads/${encodeURIComponent(conversationId)}/earlier${at.oldest === null ? "" : `?before=${at.oldest}`}`)
			// A refusal ends the asking as "nothing earlier" does; a request that got no answer, or a server failure, is asked again.
			.then(async (res) => (res.ok ? await res.json() as EarlierMessagesAnswer : res.status < 500 ? { segment: null, more: false, unreadable: 0 } : null))
			.catch(() => null)
			.then((answer) => {
				// Asked again on the next scroll near the top.
				if (!answer) {
					if (earlierAskedRef.current === asked) earlierAskedRef.current = null;
					return;
				}
				const holder = `${agentId}\0${answer.segment?.from ?? conversationId}`;
				const part = answer.segment && { seq: answer.segment.seq, items: withoutDeletedSince(pageDeletesRef.current, deletesSeen, holder, earlierPartItems(() => loadedThreadItems(answer.segment!.items))), ...(answer.segment.adopted ? { adopted: true as const, ...(answer.segment.from ? { from: answer.segment.from } : {}) } : {}) };
				setEarlier((now) => earlierWithReply(now, at, part, answer.more));
			});
	}, []);
	// A part of the chat closed on the server (room-segment-close.ts): its items, read back, move from the conversation
	// to the earlier parts, so no save carries them again and a page held open across closes still saves.
	const takeClosedPart = useCallback((seq: number) => {
		const at = earlierRef.current;
		if (!at) return;
		const [agentId, conversationId] = at.key.split("\0") as [string, string];
		const deletesSeen = pageDeletesRef.current.length;
		void apiFetch(`/api/persistent-agents/${encodeURIComponent(agentId)}/threads/${encodeURIComponent(conversationId)}/earlier?before=${seq + 1}`)
			.then(async (res) => (res.ok ? await res.json() as EarlierMessagesAnswer : null))
			.catch(() => null)
			.then((answer) => {
				const part = answer?.segment;
				// After a reconnect asked again from the newest, the conversation's items came back without this part,
				// and the new ask brings it.
				if (!part || part.seq !== seq || !earlierReplyStillWanted(earlierRef.current, at)) return;
				const partItems = earlierPartItems(() => loadedThreadItems(part.items));
				const ids = new Set(partItems.map((item) => item.id));
				const kept = withoutDeletedSince(pageDeletesRef.current, deletesSeen, `${agentId}\0${conversationId}`, partItems);
				// What only this page holds of the part's answers (their thinking) moves with them, each beside its answer:
				// left here it would stand under the part's newest answer, and a delete there could not find it.
				const stays = new Set(withoutDeletedItems(itemsRef.current, ids).map((item) => item.id));
				const keptIds = new Set(kept.map((item) => item.id));
				const movedHere = withoutDeletedItems(itemsRef.current.filter((item) => !stays.has(item.id)), new Set([...ids].filter((id) => !keptIds.has(id))));
				const withThinking = reconnectedThread({ items: kept, queue: [] }, { items: movedHere, queue: [] }, new Set(), () => undefined).items;
				setEarlier((now) => earlierWithReply(now, at, { seq, items: withThinking }, answer!.more));
				itemsRef.current = itemsRef.current.filter((item) => stays.has(item.id));
				setItems((s) => (s.some((item) => ids.has(item.id)) ? withoutDeletedItems(s, ids) : s));
			});
	}, []);
	// A part the page holds, read again as the server has it now (earlierWithPartAgain).
	const readPartAgain = useCallback((seq: number, asked: EarlierMessages) => {
		const [agentId, conversationId] = asked.key.split("\0") as [string, string];
		const deletesSeen = pageDeletesRef.current.length;
		void apiFetch(`/api/persistent-agents/${encodeURIComponent(agentId)}/threads/${encodeURIComponent(conversationId)}/earlier?before=${seq + 1}`)
			.then(async (res) => (res.ok ? await res.json() as EarlierMessagesAnswer : null))
			.catch(() => null)
			.then((answer) => {
				const part = answer?.segment;
				if (!part || part.seq !== seq) return;
				const items = withoutDeletedSince(pageDeletesRef.current, deletesSeen, `${agentId}\0${part.from ?? conversationId}`, earlierPartItems(() => loadedThreadItems(part.items)));
				setEarlier((now) => earlierWithPartAgain(now, asked, seq, items));
			});
	}, []);
	// After a reconnect: a part that closed while this page was away sent it no word (earlier-parts.ts), and a delete
	// made meanwhile may have taken items of a part it holds, so each part it keeps is read again.
	const catchUpEarlier = useCallback(() => {
		const at = earlierRef.current;
		if (!at) return;
		const [agentId, conversationId] = at.key.split("\0") as [string, string];
		void apiFetch(`/api/persistent-agents/${encodeURIComponent(agentId)}/threads/${encodeURIComponent(conversationId)}/earlier`)
			.then(async (res) => (res.ok ? await res.json() as EarlierMessagesAnswer : null))
			.catch(() => null)
			.then((answer) => {
				const newest = answer?.segment?.seq;
				if (newest === undefined) return;
				const held = earlierRef.current;
				if (held?.key === at.key && heldUpToNewest(held, newest)) {
					for (const part of held.parts) readPartAgain(part.seq, held);
					return;
				}
				setEarlier((now) => {
					const again = now?.key === at.key ? earlierAfterReconnect(now, newest) : null;
					if (!again) return now;
					earlierAskedRef.current = null;
					return again;
				});
			});
	}, [readPartAgain]);
	// What a delete took, in this window or another of the room (the `messages_deleted` frame), by the conversation that
	// held it: it leaves the conversation and each earlier part, each part losing only what its own conversation lost, as
	// an earlier one read in place may hold the same ids. Kept, so a reply for earlier messages asked before it leaves it out too.
	const dropDeleted = useCallback((agentId: string, conversationId: string, removed: Readonly<Record<string, readonly string[]>>) => {
		quotesGone(Object.values(removed).flat());
		// What was asked on the side may repeat what was deleted.
		dropSide(agentId);
		for (const [holder, ids] of Object.entries(removed)) if (ids.length) pageDeletesRef.current.push({ holder: `${agentId}\0${holder}`, ids: new Set(ids) });
		dropKeptRoom(agentId);
		const chat = persistentChatRef.current;
		if (chat?.agentId !== agentId || chat.conversationId !== conversationId) return;
		const goneFrom = (part: { from?: string }) => new Set(removed[part.from ?? conversationId] ?? []);
		const live = goneFrom({});
		// An answer that goes while it is still being revealed is put on screen whole first: its next step would bring it back.
		if (live.has(streamStateRef.current.itemId ?? "")) flushAssistantStream();
		const key = `${agentId}\0${conversationId}`;
		dropThinkingOf(itemsRef.current, live);
		if (earlierRef.current?.key === key) for (const part of earlierRef.current.parts) dropThinkingOf(part.items, goneFrom(part));
		setItems((s) => (s.some((item) => live.has(item.id)) ? withoutDeletedItems(s, live) : s));
		setEarlier((now) => now && now.key === key ? { ...now, parts: now.parts.map((part) => { const ids = goneFrom(part); return part.items.some((item) => ids.has(item.id)) ? { ...part, items: withoutDeletedItems(part.items, ids) } : part; }) } : now);
	}, []);
	const earlierKey = persistentChat && !clientContext.sharedServer ? `${persistentChat.agentId}\0${persistentChat.conversationId}` : null;
	useEffect(() => {
		earlierAskedRef.current = null;
		const kept = earlierBackRef.current;
		earlierBackRef.current = null;
		// The person stood in an earlier part as they left: the parts they had read came back with the room, and each is read
		// again as after a reconnect, so one a delete changed meanwhile loses the same.
		if (earlierKey && kept?.key === earlierKey) return catchUpEarlier();
		setEarlier(earlierKey ? freshEarlier(earlierKey) : null);
	}, [earlierKey]);
	// Shown once, above the conversation (earlier-parts.ts).
	const shownEarlier = useMemo(() => {
		if (!earlier || earlier.key !== earlierKey) return [];
		const live = new Set(items.map((item) => item.id));
		return earlier.parts.map((part) => {
			const shown = withUnansweredApprovals(earlierItemsShown(part, live), liveApprovalIds);
			return { seq: part.seq, items: viewOnly ? withViewOnlyApprovals(shown) : shown, ...(part.from ? { from: part.from } : {}) };
		}).filter((part) => part.items.length > 0);
	}, [earlier, earlierKey, items, liveApprovalIds, viewOnly]);
	// Whether the open room is the person's linked room (room-additions.ts): its own words and files, none of its room's controls.
	const inLinkedRoom = !!persistentChat && linkedRoom?.status.id === persistentChat.agentId;
	const linkedWords = inLinkedRoom ? linkedRoomDef()?.words ?? null : null;
	// A linked room's Room files as last read, beside its own (read when the linked room opens and each time its
	// Attachments open); never the linked room's to change. `failed` keeps the files the read before found, if any.
	const [linkedRoomFiles, setLinkedRoomFiles] = useState<{ roomId: string; files: RoomShelfFile[]; failed: boolean } | null>(null);
	const [linkedRoomFilesTries, setLinkedRoomFilesTries] = useState(0);
	// Another conversation holds none of this one's edit.
	useEffect(() => {
		setLastEdit(null);
		setEditBlockedId(null);
	}, [persistentChat?.agentId, persistentChat?.conversationId]);
	const [persistentResumeError, setPersistentResumeError] = useState<string | null>(null);
	// A plain result on Home, not a failure (a room archived or deleted on another page): it leaves as the error line does, when a room opens.
	const [homeStatusLine, setHomeStatusLine] = useState<string | null>(null);
	/** Bumped when the page reconnects after an outage: what failed meanwhile is asked for again. */
	const [serviceBack, setServiceBack] = useState(0);
	// Entering a room checks whether a folder hint is due there.
	const workspaceNudgeAgentId = persistentChat?.agentId ?? null;
	// Leaving a room closes the folder window its no-folder line opened, and that line's state stays behind with it.
	useEffect(() => {
		const open = noFolderWindowRef.current;
		if (open && open.roomId !== workspaceNudgeAgentId) {
			noFolderWindowRef.current = null;
			open.controller.abort();
		}
		setNoFolderPick((now) => (now && now.roomId !== workspaceNudgeAgentId ? null : now));
	}, [workspaceNudgeAgentId]);
	// Bumped when a room's yes lands, or a way back under it (Turn off, Remove, Undo), so the hint reads the room again.
	const [roomSettingsChanged, setRoomSettingsChanged] = useState(0);
	// Bumped when an answer in the room shown ends, so the Files panel reads its open folders again.
	const [answersEnded, setAnswersEnded] = useState(0);
	const phoneWidth = usePhoneWidth();
	/** In a window zoomed in so far that one of the two has room, the panel lies over the chat. */
	const panelLies = usePanelCovers() && !phoneWidth;
	useEffect(() => {
		// Another room's hint goes; this room's stays until an answer replaces
		// it, so a re-check that fails never hides a folder still missing.
		setWorkspaceHint((hint) => (hint?.roomId === workspaceNudgeAgentId ? hint : null));
		if (!workspaceNudgeAgentId) return;
		let cancelled = false;
		const check = () => {
			void fetchPersistentRoomWorkspaceDefault(workspaceNudgeAgentId)
				.then((response) => {
					if (cancelled) return;
					const hint = workspaceHintOf(workspaceNudgeAgentId, response);
					keepFolder(workspaceNudgeAgentId, hint);
					setWorkspaceHint(hint);
				})
				// The hint is a nicety: a failed lookup leaves it as it stands.
				.catch(() => {});
		};
		check();
		// A folder can go or come back outside the page, in Finder, so
		// returning to the page asks again, without a reload.
		const recheck = () => { if (document.visibilityState === "visible") check(); };
		window.addEventListener("focus", recheck);
		document.addEventListener("visibilitychange", recheck);
		return () => {
			cancelled = true;
			window.removeEventListener("focus", recheck);
			document.removeEventListener("visibilitychange", recheck);
		};
		// roomSettingsOpen: closing the settings modal re-checks, so a workspace
		// set through the gear icon retires a hint that was never dismissed.
	}, [workspaceNudgeAgentId, roomSettingsOpen, roomSettingsChanged, answersEnded]);
	/** What the room's folder lacks, as read now or, until that is back, as this page last read it; unset before the first time. */
	const folderIn = (roomId: PersistentAgentId): WorkspaceHint | null | undefined => (workspaceHint?.roomId === roomId ? workspaceHint : folderKept(roomId));
	/** The person has chosen no folder yet: an empty room offers it. */
	const offersFolder = (roomId: PersistentAgentId): boolean => { const kind = folderIn(roomId)?.kind; return kind === "no-folder" || kind === "own-folder"; };
	/** Over the message box: a folder the person set up that is gone or refused, said until another is chosen. In the room's frame too, so that nothing moves as the room comes. */
	const folderGone = (roomId: PersistentAgentId): ReactNode => {
		const hint = folderIn(roomId);
		return hint && (hint.kind === "folder-gone" || hint.kind === "folder-refused") && !clientContext.sharedServer && !phoneApp ? (
			<div className="room-workspace-nudge" role="note">
				<span className="room-workspace-nudge-text">{hint.kind === "folder-gone" ? folderGoneLine(hint.folderName, computerOnlyControls) : said(ROOM_FOLDER_REFUSED_LINE)}</span>
				<div className="room-workspace-nudge-actions">
					{computerOnlyControls ? <button className="rs-btn rs-btn-sm" type="button" title="Choose the folder this room works in" onClick={() => void chooseFolderForNudge(roomId)}>Choose folder</button> : <span>{said(CHANGEABLE_AT_COMPUTER)}</span>}
				</div>
			</div>
		) : null;
	};
	/** The lines over the message box stand aside while the panel says what the folder lacks, or shows a web page: from the press on, not once the panel has read (33-assets.css). */
	const linesAside = (roomId: PersistentAgentId, tab: RoomPanelTab | null): boolean => !clientContext.sharedServer && (tab === "computer" || (tab === "files" && computerOnlyControls && lacksFolder(folderIn(roomId))));
	/** Under the newest message: what was asked needs a folder, and the room has none. */
	const needsFolder = (status: PersistentAgentStatus | undefined, roomId: PersistentAgentId, items: readonly ChatItem[]): ReactNode => folderIn(roomId)?.kind === "no-folder" && !clientContext.sharedServer && !viewOnly && roomControls(status?.sharing).changes && taskNeedsFolder(items) ? (
		<div className="chat-needs" role="note">
			<span>{noFolderPick?.roomId === roomId && noFolderPick.state === "refused" ? <span role="alert">{noFolderPick.line}</span> : NEEDS_FOLDER_LINE}</span>
			<button className="rs-btn rs-btn-sm" type="button" disabled={noFolderPick?.roomId === roomId && noFolderPick.state === "choosing"} onClick={() => void chooseFolderForNudge(roomId)}>{said(CHOOSE_FOLDER)}</button>
		</div>
	) : null;
	// Choose folder… on the no-folder line opens the computer's window and saves the pick as the room's own folder, as the window "What it may do" does. `known`: one of the room's folders, picked from its list.
	async function chooseFolderForNudge(roomId: PersistentAgentId, known?: string): Promise<void> {
		const folderWindow = new AbortController();
		noFolderWindowRef.current = { roomId, controller: folderWindow };
		// An answer changes the line only while it is still this press's: after a move, or a newer press, it changes nothing.
		const settle = (next: typeof noFolderPick) => setNoFolderPick((now) => (now?.press === folderWindow ? next : now));
		setNoFolderPick({ roomId, press: folderWindow, state: "choosing" });
		let path: string;
		try {
			const chosen = known ? { cancelled: false as const, path: known } : await chooseSystemFolder("workspace", folderWindow.signal);
			if (chosen.cancelled) {
				settle(null);
				return;
			}
			path = chosen.path;
		} catch (e) {
			// The room was left: its window closed, and the line there was left as it was.
			if (folderWindow.signal.aborted) return;
			const code = (e as { code?: unknown } | null)?.code;
			if (computerOnlyControls && typeof code === "string" && NO_FOLDER_WINDOW_CODES.has(code)) {
				// A computer without that window: there the path is typed.
				settle(null);
				openMayDo(true);
				return;
			}
			if (!computerOnlyControls) return settle({ roomId, press: folderWindow, state: "refused", line: `${said(CHANGEABLE_AT_COMPUTER)}.` });
			settle({ roomId, press: folderWindow, state: "refused", line: said(FOLDER_CHOOSE_FAILED) });
			return;
		} finally {
			if (noFolderWindowRef.current?.controller === folderWindow) noFolderWindowRef.current = null;
		}
		try {
			const response = await savePersistentRoomWorkspaceDefault(roomId, { root: path, fromList: known !== undefined });
			showFolderNotice(null);
			settle(null);
			// The Files panel reads the room's folders again.
			setRoomSettingsChanged((changes) => changes + 1);
			if (persistentChatRef.current?.agentId !== roomId) return;
			const hint = workspaceHintOf(roomId, response);
			keepFolder(roomId, hint);
			setWorkspaceHint(hint);
		} catch (e) {
			const gone = known && (e as { code?: unknown }).code === "root_not_found";
			if (gone) setRoomSettingsChanged((changes) => changes + 1);
			settle({ roomId, press: folderWindow, state: "refused", line: gone ? t("{folder} wasn’t found", { folder: lastName(known) }) : (e as Error).message || "Couldn't save the folder. Try again." });
		}
	}
	// Name and provider move as one value: the face shows the name alone, the
	// tooltip adds the provider, and the two can never drift apart.
	const [currentModel, setCurrentModelState] = useState<CurrentModel>(NO_CURRENT_MODEL);
	function setCurrentModel(model: RegistryModel) {
		setCurrentModelFromName(nameInput(model), model.model);
	}
	function setCurrentModelFromName(input: { model?: string; modelLabel?: string; provider?: string }, fallback = "") {
		const canonical = canonicalModelName(input);
		setCurrentModelState({ name: canonical.name || fallback, provider: canonical.provider ?? null });
		if (input.provider && input.model && canonical.name) setRunningModelName({ provider: input.provider, model: input.model, name: canonical.name });
	}
	// The name the server's own frames give the model the room runs, keyed by
	// that model: the model control shows it while the providers list loads,
	// where a stored conversation's label can be a bare id.
	const [runningModelName, setRunningModelName] = useState<{ provider: string; model: string; name: string } | null>(null);
	const [checkpointPreviewOpen, setCheckpointPreviewOpen] = useState(false);
	const [checkpointRememberText, setCheckpointRememberText] = useState("");
	const [checkpointDensity, setCheckpointDensity] = useState<CheckpointDensity>("standard");
	const [checkpointProposal, setCheckpointProposal] = useState<CheckpointProposalResponse | null>(null);
	// The person's edits to the proposal: closing the dialog keeps them; Save, Discard or Generate again let them go.
	const [checkpointEdits, setCheckpointEdits] = useState<{ key: string; fields: CheckpointApprovalEditFields } | null>(null);
	const checkpointFields = checkpointProposal ? (checkpointEdits?.key === checkpointEditsKey(checkpointProposal) ? checkpointEdits.fields : checkpointFieldsOf(checkpointProposal)) : { sessionArc: "", body: "", parked: "" };
	const [checkpointProposalLoading, setCheckpointProposalLoading] = useState(false);
	// The running proposal request: Cancel aborts it, and the server stops the
	// worker when the request closes.
	const checkpointProposalAbortRef = useRef<AbortController | null>(null);
	// The page's cancels and discards, until the server has answered each: a
	// start sent before that would join the job one of them stops.
	const checkpointCancelSentRef = useRef<Promise<void> | null>(null);
	// How far the server has read, polled while the proposal generates.
	const [checkpointProgress, setCheckpointProgress] = useState<{ read: number; of: number; wait?: ModelWait } | null>(null);
	const [checkpointProposalError, setCheckpointProposalError] = useState<string | null>(null);
	// The Memory model cannot be reached: the one notice, with its ways out.
	const [checkpointProposalNotice, setCheckpointProposalNotice] = useState<ModelNotice | null>(null);
	const [checkpointApprovalLoading, setCheckpointApprovalLoading] = useState(false);
	const [checkpointApprovalError, setCheckpointApprovalError] = useState<string | null>(null);
	/** Bumped after a reconnect: the room looks up its Remember again. */
	const [rememberLookupNonce, setRememberLookupNonce] = useState(0);
	const [checkpointApprovalResult, setCheckpointApprovalResult] = useState<CheckpointApprovalResponse | null>(null);
	const checkpointSavedRef = useRef(false);
	checkpointSavedRef.current = checkpointApprovalResult !== null;
	const [checkpointQuickRequested, setCheckpointQuickRequested] = useState(false);
	const [checkpointQuickBlockedReasons, setCheckpointQuickBlockedReasons] = useState<string[] | null>(null);
	const [maintainChooserOpen, setMaintainChooserOpen] = useState(false);
	const [maintainTarget, setMaintainTarget] = useState<MaintainTarget | null>(null);
	// Where Maintain was launched from; exits return there instead of always
	// dumping the user on the launcher.
	const [maintainConfirm, setMaintainConfirm] = useState<MaintainConfirm | null>(null);
	const [absorbWorkflow, setAbsorbWorkflow] = useState<AbsorbWorkflowState>(CLOSED_ABSORB_WORKFLOW);
	const [reviewWorkflow, setReviewWorkflow] = useState<ReviewWorkflowState>(CLOSED_REVIEW_WORKFLOW);
	// Cancelling a Maintain workflow must actually stick: every async continuation
	// captures the run counter at request start and drops its state write when a
	// reset bumped it in the meantime (otherwise a slow LLM response reopens the
	// full-screen workspace, and fast-path could even write memory after cancel).
	const maintainRunRef = useRef(0);
	// The first read in flight: leaving Maintain, a newer read, or going on to the run cancels it on the
	// server, which stops it only then; a reload or a dropped connection never does. A request cut off
	// without an answer leaves its read running there, so its ask is kept: Read again joins that read
	// under the same ask, and a Cancel still reaches it.
	const firstReadRef = useRef<{ agentId: PersistentAgentId; kind: "memorize" | "review"; ask: string; controller: AbortController; cut?: boolean } | null>(null);
	function askFirstRead<T>(agentId: PersistentAgentId, kind: "memorize" | "review", request: (ask: { ask: string; signal: AbortSignal }) => Promise<T>): Promise<T> {
		const cut = firstReadRef.current?.cut && firstReadRef.current.agentId === agentId && firstReadRef.current.kind === kind ? firstReadRef.current : null;
		if (!cut) cancelFirstRead();
		const current = { agentId, kind, ask: cut?.ask ?? `a_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`, controller: new AbortController() };
		firstReadRef.current = current;
		return request({ ask: current.ask, signal: current.controller.signal }).then((answer) => {
			if (firstReadRef.current === current) firstReadRef.current = null;
			return answer;
		}, (error: unknown) => {
			if (firstReadRef.current === current) firstReadRef.current = isUnexplainedRequestFailure(error) ? { ...current, cut: true } : null;
			throw error;
		});
	}
	function cancelFirstRead(): void {
		const current = firstReadRef.current;
		firstReadRef.current = null;
		if (!current) return;
		current.controller.abort();
		void cancelFirstReadAt((current.kind === "review" ? reviewBase : absorbBaseUrl)(current.agentId), current.ask).catch(() => {});
	}
	// The run id whose resting state has already been handled: the poll that
	// brought it in is the only one that acts on it.
	const absorbRunSettledRef = useRef<string | null>(null);
	// The keep set as the person has left it, ahead of the server: null while the
	// run's own set is current. The timer collects a burst of toggles, the
	// in-flight flag keeps two keep requests from racing over one run, and the
	// queued set is the one that follows the request now in flight.
	const [absorbKeepDraft, setAbsorbKeepDraft] = useState<string[] | null>(null);
	const absorbKeepTimerRef = useRef<number | null>(null);
	const absorbKeepInFlightRef = useRef(false);
	const absorbKeepQueuedRef = useRef<string[] | null>(null);
	// On a device that may only look, which cannot open a room (every way in saves its conversation): the room it reads
	// (phone/look-room.tsx), and the one whose memory shows; that closes with Escape, as the panel in a room does.
	const onlyLooks = clientContext.remote && clientContext.capability !== "full";
	const [lookingAt, setLookingAt] = useState<PersistentAgentId | null>(null);
	const [memoryHereFor, setMemoryHereFor] = useState<PersistentAgentId | null>(null);
	// The notes a line in a room's reading page led to: its Memory opens with them marked.
	const [memoryHereAt, setMemoryHereAt] = useState<(LearnedPlace & { n: number }) | undefined>(undefined);
	useEffect(() => { setMemoryHereFor(null); }, [view, lookingAt]);
	useEscapeKey(() => setMemoryHereFor(null), memoryHereFor !== null);
	// The tab the panel beside the chat shows, the last one used on this device.
	const [chosenPanelTab, setPanelTab] = useState<RoomPanelTab>(() => readRoomPanelTab(undefined));
	/** A temporary chat notes nothing, so it has no Memory beside it. */
	const temporaryHere = roomStatusOf(persistentChat?.agentId)?.temporary === true;
	const panelTab = temporaryHere && chosenPanelTab === "memory" ? "files" : chosenPanelTab;
	// The room begins to use its browser: once there is a page to look at, so never before the person agreed to open one,
	// the panel shows it once for each answer where there is room beside the chat, and always when it is their turn there. A panel the person has open on something else stays as it is until then.
	const browserStep = items.filter((item): item is Extract<ChatItem, { kind: "tool" }> => item.kind === "tool" && item.name === "browser" && item.status === "running").at(-1);
	const browserStepId = browserStep?.id;
	const browserPageShows = browserStep?.pageShows === true;
	const browserHandsOver = browserStep?.args?.action === "hand_over";
	const browserShownFor = useRef<string | null>(null);
	/** The room showed its browser, the person opened nothing: closed, the keys go back to where they were, not to the panel's button. */
	const roomOpenedPanel = useRef(false);
	useEffect(() => { if (rightPane === null) roomOpenedPanel.current = false; }, [rightPane]);
	useEffect(() => {
		if (!browserStepId || (!browserPageShows && !browserHandsOver) || inLinkedRoom || clientContext.sharedServer) return;
		const answer = items.filter((item) => item.kind === "user").at(-1)?.id ?? "";
		const firstOfAnswer = browserShownFor.current !== answer;
		browserShownFor.current = answer;
		// The memory and the list of files beside the chat give way, one press away as before. An open file stays, and so do words begun there.
		const resting = rightPaneRef.current?.kind === "attachments" && panelTab !== "computer" && !memoryAt && !writtenInPanel();
		if (!browserHandsOver && (!firstOfAnswer || (rightPaneRef.current !== null && !resting) || window.innerWidth < 1100)) return;
		setArtifactMaximized(false);
		setPanelTab("computer");
		roomOpenedPanel.current = true;
		setRightPane({ kind: "attachments" });
	}, [browserStepId, browserPageShows, browserHandsOver]);
	// The save a learn's line's See opens the Memory tab's Changes at, counted so a second See lands again; null for every other way in.
	const [memoryAt, setMemoryAt] = useState<(LearnedPlace & { n: number }) | null>(null);
	// Memorize's "Choose another model": the room's settings at its Memory model, over the Memorize screen.
	const [absorbModelSettingsOpen, setAbsorbModelSettingsOpen] = useState(false);
	const [absorbLoadingIndex, setAbsorbLoadingIndex] = useState(0);
	const [absorbWaitingIndex, setAbsorbWaitingIndex] = useState(0);
	const [reviewWaitingIndex, setReviewWaitingIndex] = useState(0);
	const [reviewLoadingIndex, setReviewLoadingIndex] = useState(0);
	// The tidy whose resting state has already been handled: the poll that
	// brought it in is the only one that acts on it.
	const reviewRunSettledRef = useRef<string | null>(null);
	// The keep set as the person has left it, ahead of the server: null while
	// the run's own set is current.
	const [reviewKeepDraft, setReviewKeepDraft] = useState<string[] | null>(null);
	const reviewKeepTimerRef = useRef<number | null>(null);
	const reviewKeepInFlightRef = useRef(false);
	const reviewKeepQueuedRef = useRef<string[] | null>(null);
	/** The width the person gave an open file, or null: then it has half of what the list of rooms leaves. */
	const [paneWidthWanted, setPaneWidthWanted] = useState<number | null>(() => {
		try {
			const raw = localStorage.getItem(KNOWLEDGE_PANE_WIDTH_STORAGE_KEY);
			const parsed = raw ? Number(raw) : NaN;
			if (Number.isFinite(parsed) && parsed > 0) return parsed;
		} catch {}
		return null;
	});
	/** As the window has room for it now. */
	const [rightPaneWidth, setRightPaneWidth] = useState<number>(() => (paneWidthWanted === null ? getDefaultKnowledgePaneWidth() : clampRightPaneWidth(paneWidthWanted)));
	const [resizingRightPane, setResizingRightPane] = useState(false);
	// A page needs more room than a list of files: the browser has a width of its own, the chat's rest until the person
	// drags the divider with it open.
	const [browserPaneWidth, setBrowserPaneWidth] = useState<number | null>(() => {
		try {
			return Number(localStorage.getItem(BROWSER_PANE_WIDTH_STORAGE_KEY)) || null;
		} catch {
			return null;
		}
	});
	const [sidePanelWidth, setSidePanelWidth] = useState(readSidePanelWidth);
	const [browserFull, setBrowserFull] = useState(false);
	// The last message a spending limit held back, in the server's words.
	const [spendingRefused, setSpendingRefused] = useState<{ text: string; at: number } | null>(null);
	useEffect(() => { setSpendingRefused(null); }, [persistentChat?.agentId]);
	/** What the panel's places open with is read as it opens (readPanelAhead). */
	const readPanelAheadRef = useRef<() => void>(() => {});
	const panelOpenIn = rightPane?.kind === "attachments" ? persistentChat?.agentId : undefined;
	useEffect(() => { if (panelOpenIn) readPanelAheadRef.current(); }, [panelOpenIn]);
	const browserInPane = rightPane?.kind === "attachments" && panelTab === "computer" && !inLinkedRoom && clientContext?.sharedServer !== true;
	useEffect(() => { if (!browserInPane) setBrowserFull(false); }, [browserInPane]);
	// The panel gives way to the chat as that begins, and comes back with the room for both. The browser at work and words being written stay, over the chat.
	const panelGaveWay = useRef<string>();
	useEffect(() => {
		const chat = persistentChatRef.current?.agentId;
		if (!panelLies) {
			if (panelGaveWay.current && panelGaveWay.current === chat) setRightPane((pane) => pane ?? { kind: "attachments" });
			panelGaveWay.current = undefined;
			return;
		}
		if (rightPaneRef.current?.kind !== "attachments" || browserInPane || writtenInPanel()) return;
		panelGaveWay.current = chat;
		setRightPane(null);
	}, [panelLies]);
	// Left with the browser open, the room shows it again once the person is back and it is still at work; closed by them, it stays closed.
	const browserStood = useRef(false);
	useEffect(() => () => { if (browserStood.current) browserShownFor.current = null; }, [persistentChat?.agentId]);
	useEffect(() => { browserStood.current = browserInPane; });
	// The panel has one width in all its places, the one the person gave it, and a wider one only while the browser is open in
	// it, which needs the room: going from place to place, or from room to room, the chat's words stay where they are.
	// The rooms with their browser open, as its Browser last said, so the next room's frame is as wide as the room.
	const [pagesOpen, setPagesOpen] = useState<ReadonlySet<string>>(new Set());
	const onBrowserPage = useCallback((roomId: string, open: boolean) => setPagesOpen((now) => {
		if (now.has(roomId) === open) return now;
		const next = new Set(now);
		if (open) next.add(roomId); else next.delete(roomId);
		return next;
	}), []);
	const [browserHeld, setBrowserHeld] = useState(false);
	const browserSized = browserInPane && persistentChat !== null && pagesOpen.has(persistentChat.agentId);
	// Only a real divider drag makes the width a preference worth keeping;
	// defaults and window-resize clamps are not the user speaking.
	const rightPaneUserSizedRef = useRef(false);
	// Drag anchor: pointer x and the pane's RENDERED width at mousedown, so the
	// divider tracks the grab point instead of jumping to the pointer, and so a
	// grid-clamped pane (rendered narrower than state) resizes from where it is.
	const rightPaneDragRef = useRef<{ startX: number; startWidth: number } | null>(null);
	const persistTimerRef = useRef<number | null>(null);

	const wsRef = useRef<WebSocket | null>(null);
	/** The room that connection is for, null for the pages' own. */
	const wsRoomRef = useRef<string | null>(null);
	// The ways back under a room's yes wait on this connection's replies; a new connection settles the old one's as not done.
	const roomAskRepliesRef = useRef(roomAskReplies(() => false));
	// Synchronous mirror of roomReconnectState for the WS handlers (the
	// lock-bounce error frame is judged at event time, not render time).
	const roomReconnectStateRef = useRef<"idle" | "reconnecting" | "failed">("idle");
	const reconnectAttemptRef = useRef(0);
	// Whether the room list has been answered at all: an empty list is then a person with no rooms, not a list on its way.
	// State, set with the list, so a render's flag and its list always agree.
	const [roomListAnswered, setRoomListAnswered] = useState(false);
	// Counts the server's notices that this person's rooms changed: Home's archived list reads again on each.
	const [roomsChanged, setRoomsChanged] = useState(0);
	// The room the server refused this person, and its sentence: while set, that is all the page shows.
	// `draft`: what the room's box held when the room was refused, kept for the person to copy.
	// `drops`: where the words shown wait once the room is left, which Discard drops: the room's own draft, or Home's words for it.
	const [refusedRoom, setRefusedRoom] = useState<{ agentId: PersistentAgentId; sentence: string; draft?: string; drops?: "room" | "home" } | null>(null);
	// The room whose linked room was asked for and couldn't be opened: its own screen says so, never the room in its place.
	const [linkedNotOpened, setLinkedNotOpened] = useState<PersistentAgentId | null>(null);
	// When the current outage began (first scheduled retry), null while connected.
	const reconnectStartedAtRef = useRef<number | null>(null);
	const reconnectTimerRef = useRef<number | null>(null);
	// "Connected again" after an outage; the toast clears itself.
	const [reconnectedNotice, setReconnectedNotice] = useState<number | null>(null);
	const [conversationDeletedNotice, setConversationDeletedNotice] = useState<number | null>(null);
	// The room stood down to wait on a sign-in or another model, not on the
	// connection: the ready that ends the wait is no reconnect to announce.
	const roomWaitsOnChoiceRef = useRef(false);
	// The conversations this window sent a Remember save for: a later Save that
	// finds the entry already saved landed from here, not from another window.
	const checkpointSavesSentRef = useRef(new Set<string>());
	// Deliberate socket closes (navigation resets, leaving the room) must not
	// trigger the auto-reconnect; these paths arm the flag and the WS effect
	// clears it when it builds the next socket.
	const suppressReconnectRef = useRef(false);
	// Connection health (what the user is told), kept in a ref because every
	// writer is a socket event handler living outside the render cycle.
	const connectionHealthRef = useRef<ConnectionHealthState>(createConnectionHealthState());
	const connectionHealthTimerRef = useRef<number | null>(null);
	// A socket wedged in CONNECTING never fires close on its own, so nothing
	// would ever count it as a failure, retry it, or warn about it. This
	// deadline is what turns "listening but never completing the upgrade" into
	// an ordinary failed attempt.
	const connectDeadlineTimerRef = useRef<number | null>(null);
	// An open socket only counts as a recovery once it has carried a frame or
	// simply lasted; this timer is the "simply lasted" half.
	const openDwellTimerRef = useRef<number | null>(null);
	// The non-room socket (Home and the other product screens) used to have no
	// retry at all: a drop there left the app saying "offline" until a page
	// reload, while everything on those screens kept working over HTTP. It now
	// rebuilds itself with the same shape of backoff the room socket uses.
	const homeReconnectTimerRef = useRef<number | null>(null);
	const homeReconnectAttemptRef = useRef(0);
	// Set once the app has unmounted (a render error swaps in the error
	// boundary's screen). The app's own teardown closes its socket, and that
	// close, or a try whose request was out, arrives after: neither ladder may
	// go on trying or setting state in a tree that is gone.
	const unmountedRef = useRef(false);
	// When the page last went hidden, so waking up can tell a laptop that slept
	// through an outage from a user flicking between tabs. Only the former may
	// reset the backoff ladder; the latter would pin it at one second.
	const pageHiddenAtRef = useRef<number | null>(null);
	// A level chosen while the socket was not OPEN. Kept with its room so a
	// choice made in one room can never be delivered to the next, and flushed
	// when that room binds again, so the pick is never silently lost.
	const pendingEffortRef = useRef<{ agentId: PersistentAgentId; conversationId: string; level: string } | null>(null);
	// Levels sent on this socket that it has not answered yet. A lost frame's answer never comes, so a new socket starts from none.
	const effortAnswersOwedRef = useRef(0);
	const busyRef = useRef(busy);
	const turnCancellingRef = useRef(turnCancelling);
	const turnInterruptedNoteRef = useRef<string | null>(turnInterruptedNote);
	const toolByIdRef = useRef<Map<string, string>>(new Map());
	// A provider's own search, by its id: the step's item id, the server's in a keyed turn.
	const serverToolByIdRef = useRef<Map<string, string>>(new Map());
	// `itemId`: the server's id for the call's step, so a hidden call's error card carries it.
	const hiddenRoutineToolByIdRef = useRef<Map<string, { name: string; args: any; itemId?: string }>>(new Map());
	const retrievalActivityIdRef = useRef<string | null>(null);
	// The thinking items of the message being written, by content block: one each,
	// so each keeps its own words (blocks in a row are drawn as one row, ThoughtGroup).
	const thinkingRowByBlockRef = useRef<Map<number, { id: string; startedAt: number; /** When the answer or a step began under it. */ over?: number }>>(new Map());
	const itemsRef = useRef(items);
	// All assistant text flows through one explicit state machine — see
	// assistant-stream.ts. The refs here are only the host glue: the machine
	// state, the scheduled tick handle, and the transient system lines the
	// retry flow swaps in and out.
	const streamStateRef = useRef<AssistantStreamState>(createAssistantStreamState());
	// The answer a reconnect's replay drew in one paint: the blocks drawn then do not fade in.
	const [answerDrawnAtOnceId, setAnswerDrawnAtOnceId] = useState<string | null>(null);
	// The consult (DelegationCard) client state machine — see consult-stream.ts.
	// The ref is the source of truth the WS closures read; the state drives the
	// docked card / folded pill render.
	const [consultState, setConsultState] = useState<ConsultState>(createConsultState);
	const consultStateRef = useRef<ConsultState>(consultState);
	// Consult MR-5 pending-transfer queue (§2, §2.3): handoff blocks that ride the
	// user's NEXT prompt (not a memory-write path — the block enters the session
	// JSONL like any user text). The ref is the synchronous source the send path
	// reads; `pendingConsultItemIds` tracks which transferred thread items still
	// show the "included with your next message" hint until a send consumes them.
	const [pendingHandoffs, setPendingHandoffs] = useState<string[]>([]);
	const pendingHandoffsRef = useRef<string[]>(pendingHandoffs);
	const [pendingConsultItemIds, setPendingConsultItemIds] = useState<ReadonlySet<string>>(() => new Set());
	const pendingConsultItemIdsRef = useRef<ReadonlySet<string>>(pendingConsultItemIds);
	/**
	 * Where answers join by themselves, no room is asked while as many answers wait for this chat's next message as the
	 * conversation keeps: its answer could join nowhere, so the question waits for a message to take them.
	 */
	function answersWaitingFull(): boolean {
		return askedInChat() && pendingHandoffsRef.current.length >= CONSULT_HANDOFF_MAX_PENDING;
	}
	function applyPendingHandoffs(blocks: string[], itemIds: ReadonlySet<string>): void {
		pendingHandoffsRef.current = blocks;
		pendingConsultItemIdsRef.current = itemIds;
		setPendingHandoffs(blocks);
		setPendingConsultItemIds(itemIds);
	}
	// On a shared server the stored queue is the one truth, and the server tells every page of it (`pending_transfers` at
	// each change, and `ready`): a save names only the transfers this page added to that conversation and no save has
	// stored yet, and they join the stored queue. A message lists the transfers it shows, and the server sends each one
	// once: one a message already carried stays out of the queue and the message, whatever this page remembers. An
	// addition is done once a save that named it is answered, or the stored queue holds it, as a removal is.
	const transfersAddedHereRef = useRef(new PendingRemovals());
	function queueForSave(chat: { agentId: string; conversationId: string }): string[] | undefined {
		if (knownRemoteClientContext()?.sharedServer !== true) return pendingHandoffsRef.current;
		const added = transfersAddedHereRef.current.all(chat.agentId, chat.conversationId);
		return added.length ? added : undefined;
	}
	/** The open conversation's stored queue the server sent, with this page's own additions to it that no save has stored yet. */
	// The server's answers that joined this conversation, as a ready or a consult_joined frame brings them: any the chat
	// lacks goes at its end, and the page's queue becomes the server's.
	function showJoinedConsults(joined: ChatItem[], stored: string[]): void {
		const known = new Set(itemsRef.current.map((item) => item.id));
		const added = joined.filter((item) => item.kind === "consult" && !known.has(item.id));
		const items = added.length ? [...itemsRef.current, ...added] : itemsRef.current;
		if (added.length) {
			itemsRef.current = items;
			setItems((s) => [...s, ...added.filter((item) => !s.some((each) => each.id === item.id))]);
		}
		applyStoredTransfers(stored, items);
	}
	// The question this page stopped in the open conversation has ended: its Stop is no longer kept. One whose answer
	// joined anyway says so under it.
	function consultEndedHere(consultId: string, joined = false): void {
		const chat = persistentChatRef.current;
		if (!chat || consultStopsRef.current.get(conversationKey(chat)) !== consultId) return;
		consultStopsRef.current.delete(conversationKey(chat));
		if (joined && serverMayJoin()) setStoppedLate((before) => new Set(before).add(consultId));
	}
	// Remove on an answer that joined after the person's Stop: out of the conversation, while no message has brought it to
	// this chat's model. Sent now if the socket is open, and kept until the server's word, so a connection that ends
	// before the server has it sends it again.
	function removeJoinedConsult(consultId: string): void {
		const chat = persistentChatRef.current;
		if (!chat) return;
		const kept = consultRemovesRef.current.get(conversationKey(chat)) ?? [];
		if (!kept.includes(consultId)) consultRemovesRef.current.set(conversationKey(chat), [...kept, consultId]);
		const ws = wsRef.current;
		if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "consult_remove", consultId }));
	}
	// The server's word on Removes kept for this conversation: those it took out, or the answers its conversation lacks.
	function settleConsultRemoves(chat: { agentId: string; conversationId: string }, settled: (consultId: string) => boolean): void {
		const kept = consultRemovesRef.current.get(conversationKey(chat));
		if (!kept) return;
		const left = kept.filter((consultId) => !settled(consultId));
		if (left.length) consultRemovesRef.current.set(conversationKey(chat), left);
		else consultRemovesRef.current.delete(conversationKey(chat));
	}
	function applyStoredTransfers(stored: string[], items: ChatItem[] = itemsRef.current): void {
		const chat = persistentChatRef.current;
		if (chat) transfersAddedHereRef.current.clear(chat.agentId, chat.conversationId, stored);
		const added = chat ? transfersAddedHereRef.current.all(chat.agentId, chat.conversationId) : [];
		const blocks = [...stored, ...added];
		applyPendingHandoffs(blocks, deriveTrailingConsultIds(items, blocks.length));
	}
	const streamTickRafRef = useRef<number | null>(null);
	const [streamPace] = useState(createStreamPace);
	const streamTickTimerRef = useRef<number | null>(null);
	// True between turn_reattach and turn_reattach_replay_done: the frames in
	// that window are catch-up for text the user already generated while away,
	// so the reveal drains instantly instead of re-animating it at reading pace.
	const reattachReplayDrainRef = useRef(false);
	/** From a sign on another page back to its room. */
	const goToRoom = (agentId: string) => {
		void (async () => {
			if (settingsOverlay && !(await confirmLeavingGlobalInstructions("Close"))) return;
			setSettingsOverlay(null);
			if (persistentChatRef.current?.agentId !== agentId || view !== "chat") await followRoute({ screen: "room", agentId });
		})();
	};
	// Dictating into the box, and talking with the room (voice/use-voice.tsx).
	const voice = useVoice({
		conversationId: persistentChat ? conversationId : "",
		roomId: persistentChat?.agentId ?? "",
		roomName: shownRoomName(persistentAgentStatuses.find((status) => status.id === persistentChat?.agentId)?.displayName || persistentChat?.displayName) || "this room",
		// Calls and dictation are the open chat's: one microphone, and no doubt which room hears it.
		sharedServer: clientContext.sharedServer,
		remote: clientContext.remote,
		busy,
		ask: busy ? roomAskOf(items, liveApprovalIds, (...answer) => resolveApproval(...answer)) : null,
		covered: settingsOverlay !== null,
		provider: persistentChat?.model.provider ?? "",
		linked: () => wsRef.current?.readyState === WebSocket.OPEN,
		shown: () => answerShown(items),
		items,
		texts: () => itemsRef.current.flatMap((item) => (item.kind === "user" || item.kind === "assistant" ? [item.text] : [])),
		answering: () => busyRef.current,
		inRoom: () => persistentChatRef.current !== null,
		box: () => textareaRef.current,
		replaying: () => reattachReplayDrainRef.current,
		send: sendSpoken,
		stopAnswer: () => { if (busyRef.current && !turnCancellingRef.current) stopTurn(); },
		openSettings: () => openSettings("voice"),
		leaves: () => {
			const chat = persistentChatRef.current;
			if (!chat || closedByFullSaveRef.current || !savesNow() || onlyLooks) return null;
			return { roomId: chat.agentId, roomName: shownRoomName(persistentAgentStatuses.find((status) => status.id === chat.agentId)?.displayName || chat.displayName) || "this room", conversationId: chat.conversationId, provider: chat.model.provider, model: chat.model.model, memoryOff: memoryShownOff.current, items: itemsRef.current, answering: busyRef.current, left: onceClosed(wsRef.current) };
		},
		keepFor: ({ roomId, conversationId }, text) => {
			const parked = roomDraftsRef.current.get(roomId), box = parked?.box ?? EMPTY_BOX;
			roomDraftsRef.current.set(roomId, { box: { ...box, text: [box.text, text].filter((words) => words.trim()).join(" ") }, conversationId: parked?.conversationId ?? conversationId });
		},
		goTo: goToRoom,
		called: (call, away) => {
			if (away && persistentChatRef.current?.conversationId !== away.conversationId) {
				// Hung up in another room, its line goes into its own room's chat.
				void leaveCallLine(call, away, (update) => { if (persistentChatRef.current?.conversationId === away.conversationId) setItems(update); }).catch(() => {});
				return;
			}
			setItems((items) => withCallLines(items, call));
			const chat = persistentChatRef.current, said = saidInCall(itemsRef.current, call.since);
			if (!chat || said.length === 0) return;
			void titleOfCall(chat.agentId, said, { provider: chat.model.provider, model: chat.model.model }).then((title) => {
				// Gone to another room meanwhile, the call keeps the line it has.
				if (title && persistentChatRef.current?.conversationId === chat.conversationId) setItems((items) => withCallTitle(items, call.since, title));
			}, () => {});
		},
	});
	const aloud = useReadAloud({ available: voice.available, remote: clientContext.remote, voiceInUse: voice.inUse, conversationId: persistentChat ? conversationId : "", covered: settingsOverlay !== null });
	// The cooking turn's start, from the turn_reattach frame, for the same
	// window: segments the replay rebuilds are dated by the turn, not by the
	// moment this session caught up.
	const reattachStartedAtRef = useRef<number | null>(null);
	// The same window's questions: the replay rebuilds the steps they belong to,
	// so each waits here with the id of the item it followed, and goes back
	// after it once the replay is in. Left in place, it would sit above its own
	// step and the steps would draw it twice.
	const reattachAsksRef = useRef<ReattachAsk[]>([]);
	// How far the server's clock runs ahead of this browser's, as the reattach frame or the last live step's start showed it.
	const serverClockAheadRef = useRef(0);
	/** A failed question the server holds for its sender, until the list of held messages has come. */
	const returnedQuestionRef = useRef<string | null>(null);
	const streamErrorLineIdRef = useRef<string | null>(null);
	// One output-limit line per turn. Turn frames replay on reattach, so
	// the guard has to survive the same message_end arriving twice.
	const outputLimitNoticeShownRef = useRef(false);
	const retryNoticeIdRef = useRef<string | null>(null);
	// The failure line whose Try again continues its turn, from the click until the server starts that turn or turns it down.
	const continuedLineRef = useRef<string | null>(null);
	// A Try again pressed while the room's connection caught up, for as long as that connection lasts: its line, what the box held, and whether the box has since taken what the ready handed back.
	const [tryAgainWaiting, setTryAgainWaiting] = useState<{ lineId: string; box: string; boxSettled: boolean } | null>(null);
	// The items each conversation lost on purpose (a message handed back to the box), until a save names them: handBack.
	const pendingRemovalsRef = useRef(new PendingRemovals());
	// A retried attempt's parts the page took off the screen. The retry may write under their ids again, at any time
	// until the server's turn ends, which this page cannot know for sure: they are never named as removed, only left
	// out of a saved copy this tab takes on, unless the server landed them (savedWithoutRetriedParts).
	const retriedPartsRef = useRef(new PendingRemovals());
	// The card each transferred answer's queue entry belongs to: a reconnect keeps an entry only this tab holds by its card.
	const handoffCardByEntryRef = useRef(new Map<string, string>());
	// The newest turn's key (thread-items-by-id.ts): the id this page sent it with, or the one its replayed parts name. Only its parts take a Stop's count.
	const turnKeyRef = useRef<string | null>(null);
	// The last turn's end said the server's stop cut it: such an answer keeps the connection-lost note at the close.
	const turnCutByStopRef = useRef(false);
	/** How the newest attempt of the answer under way ended. */
	const attemptEndedRef = useRef<string | null>(null);
	// The newest message this page sent, or this person's own that the line started: the view follows it down as a send.
	const [sentHere, setSentHere] = useState<string | null>(null);
	// The person pressed Stop in this turn: what the server hands back after it is theirs, never sent on.
	const stopByPersonRef = useRef(false);
	// The answer stopped at the words on screen for the person's message: what still arrives of it waits here,
	// and goes on screen only when the server says the message waits instead (`cut` false); after a cut it never shows,
	// unless the room refuses the cut's Stop (refuseStop).
	const answerFreezeRef = useRef<{ backlog: AssistantStreamAction[]; cut: boolean } | null>(null);
	// The answer running is one this person can't stop (stopOffered): Send now never cuts it.
	const stopRefusedRef = useRef(false);
	// The answer running is someone else's or a schedule's (the newest message's sender), as the last render read it.
	const answeringOtherRef = useRef(false);
	// The cut came before anything of the answer showed: no line under it.
	const cutQuietRef = useRef(false);
	// The model whose call failed last, named by the retry note that follows it.
	const failedTurnModelNameRef = useRef("");
	const persistentChatRef = useRef<PersistentChatConfig>(persistentChat);
	// The open room's Memory switch, where the room learns from its chat. Read again when the chat's
	// model changes, since that model makes the notes and may not be able to.
	// Null until read: the switch then can't be moved.
	const [memorySwitch, setMemorySwitch] = useState<{ agentId: string; on: boolean; paused?: "sign-in" | "choose-model" } | null>(null);
	const memorySwitchRoom = persistentChat && rememberGone(knownRemoteClientContext() ?? clientContext) ? persistentChat.agentId : null;
	const memorySwitchChatModel = persistentChat ? `${persistentChat.model.provider}\0${persistentChat.model.model}` : "";
	// Read again (memorySwitchReads) after a flip, a reconnect, and a change to the room's models or sign-ins, so the switch
	// comes to say what the server holds. Until then it may say off while the room
	// learns: each message says what the person saw as they sent it (memoryShownOff), and one sent under "off" is never learned.
	// A held message sent again is sent anew: the switch as it is then decides, as for any message.
	const [memorySwitchReads, setMemorySwitchReads] = useState(0);
	const memorySwitchReadRef = useRef<string | null>(null);
	const memoryShownOff = useRef(false);
	// The page's last message as it left, by its id: one the room hands back to wait keeps its Memory decision. A Try again's
	// decision is the room's, which the page doesn't know, so it waits as off: nothing can show it was said with Memory on.
	const lastSentOff = useRef<{ id: string; off: boolean } | null>(null);
	useEffect(() => {
		setMemorySwitch((current) => (current?.agentId === memorySwitchRoom ? current : null));
		if (!memorySwitchRoom) {
			memorySwitchReadRef.current = null;
			return;
		}
		let live = true;
		let retry: number | undefined;
		// The first read of a room goes at once. A room that has just opened asks for more within moments, as it connects
		// and as its models arrive: those are one read, after the last of them.
		const again = memorySwitchReadRef.current === memorySwitchRoom;
		memorySwitchReadRef.current = memorySwitchRoom;
		const read = () => fetchMemorySwitch(memorySwitchRoom as PersistentAgentId).then(
			(read) => {
				if (live) setMemorySwitch({ agentId: memorySwitchRoom, on: read.on, ...(read.paused ? { paused: read.paused } : {}) });
			},
			() => {
				if (live) retry = window.setTimeout(() => setMemorySwitchReads((n) => n + 1), MEMORY_SWITCH_RETRY_MS);
			},
		);
		if (again) retry = window.setTimeout(() => void read(), MEMORY_SWITCH_READS_JOIN_MS);
		else void read();
		return () => { live = false; window.clearTimeout(retry); };
	}, [memorySwitchRoom, memorySwitchChatModel, memorySwitchReads]);
	// Notes from a recording (call-notes/use-call-notes.tsx).
	const callNotes = useCallNotes({
		roomId: persistentChat?.agentId ?? "",
		roomName: shownRoomName(persistentAgentStatuses.find((status) => status.id === persistentChat?.agentId)?.displayName || persistentChat?.displayName) || "this room",
		may: voice.available && computerOnlyControls && !onlyLooks,
		learns: memorySwitch?.on === true,
		service: persistentChat ? companyOf({ id: persistentChat.model.provider, label: providerLabelOf(persistentChat.model.provider) ?? "" }) : "",
		goTo: goToRoom,
		attach: (file) => void stageAttachment(file, true),
		propose: (words) => {
			wordsToBox(words);
			focusBoxAfterPress();
		},
	});
	const readsRef = useRef(callNotes.reads);
	readsRef.current = callNotes.reads;
	// One flip of a room at a time: a late answer never puts back a chat line a newer flip took away.
	const memoryFlips = useRef(new Set<string>());
	async function flipMemory(agentId: string, next: boolean): Promise<void> {
		if (memoryFlips.current.has(agentId)) return;
		memoryFlips.current.add(agentId);
		try {
			const flipped = await putMemorySwitch(agentId as PersistentAgentId, next);
			setMemorySwitch((current) => {
				if (current?.agentId === agentId) return { ...current, on: flipped.on };
				// Shown from the room list until the room's own read: the flip's answer is newer than both.
				const listed = persistentChatRef.current?.agentId === agentId ? listedBox?.memory : undefined;
				return listed ? { agentId, on: flipped.on, ...(listed.paused ? { paused: listed.paused } : {}) } : current;
			});
			if (persistentChatRef.current?.agentId !== agentId) return;
			const { added, removed } = flipped;
			const apply = (list: ChatItem[]) => {
				const kept = removed ? list.filter((item) => item.id !== removed) : list;
				return added && !kept.some((item) => item.id === added.id) ? [...kept, added] : kept;
			};
			itemsRef.current = apply(itemsRef.current);
			setItems(apply);
		} catch (e) {
			const chat = persistentChatRef.current;
			if (chat?.agentId === agentId) {
				setExportNotice({ kind: "error", text: (e as Error).message });
				// A flip whose answer was lost may have landed: its line shows as the conversation stores it, read while
				// this flip still holds the room, so no newer flip's line is undone.
				try {
					const record = await fetchPersistentAgentThread(agentId as PersistentAgentId, chat.conversationId);
					if (persistentChatRef.current?.agentId === agentId && persistentChatRef.current.conversationId === chat.conversationId) {
						const apply = (list: ChatItem[]) => withStoredSwitchLines(list, record.items, isMemorySwitchLine);
						itemsRef.current = apply(itemsRef.current);
						setItems(apply);
					}
				} catch {
					// Unread, the lines stay as shown until the conversation is read again.
				}
			}
		} finally {
			memoryFlips.current.delete(agentId);
			// A read begun before the flip says nothing about after it, and a flip whose answer was lost may have landed.
			setMemorySwitchReads((n) => n + 1);
		}
	}
	// A person's unsent words: the one owner of the messages that left the box and are not in the conversation (unsent-words.ts).
	const { outgoing, outgoingRef, line, lineRef, lineDraftRef, editingHeld, showLine, dispatchOutgoing, heldCopiesOf, keepQueued, waitForRoom, showWaiting, leaveFor, leftFor, leftWords, takeBackLeft, waitsOnlyHere, sendsToKeep, sendsBack, onItsWay, sending, sendTaken, notSent, sendRefused, earlySendsRefused, earlySendsWait, editHeld, heldBeingEdited, heldStayed, endHeldEdit, holdQueued, editIntoBox, holdPageOnlyMessages, takeBackQueued, steerWithdrawn, editNotAsked, lineEditSent, sentToLine, lineJoined, heldChanged, ownLineTurnStarted, settleReady, notSentWords, forgetRoom } = useUnsentWords({
		ws: wsRef,
		chat: persistentChatRef,
		box: { read: () => currentBox(), set: (box) => { setComposerPrefill(box); setComposerResetNonce((value) => value + 1); } },
		notice: setBoxNotice,
		takePendingTransfers: (pending) => takePendingTransfers(pending),
		otherRooms: () => otherRooms(),
		items: { read: () => itemsRef.current, drop: (id) => { const drop = (s: ChatItem[]) => s.filter((item) => item.id !== id); itemsRef.current = drop(itemsRef.current); setItems(drop); }, handBack: (ids) => handBack(itemsRef.current.filter((item) => ids.includes(item.id)), undefined, true) },
		fetchThread: (room, conversation) => fetchPersistentAgentThread(room as PersistentAgentId, conversation),
		memoryShownOff,
		onTask: () => keepsForTask(),
	});
	// The room's socket belongs to a conversation, not to its model: a model
	// that changes under an open conversation (the ready frame, a switch, an
	// empty conversation moving to the room's pick) updates the room without
	// dialing again, which would cut off a turn or a consult. A reconnect that
	// needs the new model bumps sessionVersion.
	const persistentSocketKey = persistentChat ? `${persistentChat.agentId}\u0000${persistentChat.conversationId}` : null;
	// The projected asset rows, mirrored for callbacks created before the memo
	// (openArtifactViewer attaches the row to whatever entry path opened it).
	const assetRowsRef = useRef<AssetRowView[]>([]);
	const openAssetRowRef = useRef<((row: AssetRowView, fromFiles?: boolean, fromRoomId?: string, place?: FilePlace) => void) | null>(null);
	// Assets panel data: fetch the room-wide REST list (rows survive Memento
	// and checkpoint — both only mint a new conversation). The stale-guard is per-room; a thread switch within the
	// same room keeps the rows it already has.
	const refreshAssetRows = useCallback(async () => {
		const chat = persistentChatRef.current;
		if (!chat) {
			setAssetLedgerRows([]);
			return;
		}
		try {
			const res = await apiFetch(`/api/persistent-agents/${encodeURIComponent(chat.agentId)}/tasks`, COMES_LAST);
			if (!res.ok) return;
			const data = await res.json().catch(() => null);
			const current = persistentChatRef.current;
			if (!current || current.agentId !== chat.agentId) return;
			setAssetLedgerRows(Array.isArray(data?.tasks) ? data.tasks : []);
		} catch {
			// Panel data is best-effort; the next trigger refetches.
		}
	}, []);
	// The room's shelf files (files UI slice) — the panel's second row source
	// (user-added rows) and the composer's staging ground truth. Same
	// per-room stale-guard discipline as the ledger rows.
	const refreshRoomFiles = useCallback(async () => {
		const chat = persistentChatRef.current;
		if (!chat) {
			setRoomShelfFiles([]);
			setRoomFilesKnownFor(null);
			return;
		}
		try {
			const files = await listRoomFiles(chat.agentId);
			const current = persistentChatRef.current;
			if (!current || current.agentId !== chat.agentId) return;
			keepFiles(chat.agentId, files);
			setRoomShelfFiles(files);
			setStagedAttachments((staged) => unlockedStaged(staged, files));
			setRoomFilesKnownFor(chat.agentId);
			setRoomFilesFailed(false);
		} catch {
			// The next trigger reads them again; until then a panel with nothing to show says so, with Try again.
			setRoomFilesFailed(true);
		}
	}, []);
	useEffect(() => onRoomFilesChanged(() => void refreshRoomFiles()), [refreshRoomFiles]);
	// Stage a file for the next message (📎 or a composer drop): upload to the
	// shelf now — attaching copies the file onto the desk and parses it once —
	// and show the chip with the honest parse result. Every file lands; one the
	// room can't read says why in its note.
	const stageAttachment = useCallback(async (file: File, asFile = false) => {
		// What the app itself brings (`asFile`) is for the room it was asked in.
		const inFrame = asFile ? null : frameTakesRef.current;
		const agentId = inFrame ? inFrame.agentId : persistentChatRef.current?.agentId;
		if (!agentId) return inFrame ? setExportNotice({ kind: "error", text: fileNotAdded(file.name, null) }) : undefined;
		// The room can't hear a recording itself: in the desktop app its words can become notes.
		if (!asFile && !inFrame && readsRef.current?.(file)) return;
		const stageId = nid();
		const extension = file.name.includes(".") ? file.name.slice(file.name.lastIndexOf(".")).toLowerCase() : "";
		// A picture previews from the local bytes right away — the tile does not
		// wait for the upload, and the shelf route is never asked for a copy of
		// what the browser already holds.
		const isImage = file.type.startsWith("image/") || STAGED_IMAGE_EXTENSIONS.has(extension);
		const previewUrl = isImage ? URL.createObjectURL(file) : undefined;
		changeStaged(agentId, (s) => [...s, { name: "", stageId, bytes: file.size, extension, status: "uploading", parseNote: file.name, ...(previewUrl ? { previewUrl } : {}) }]);
		try {
			const uploaded = await uploadRoomFile(agentId, file.name, await fileToBase64(file));
			// A picture the room can't read, as a phone's HEIC, stands as a card, which has its note.
			const shown = uploaded.unreadable ? undefined : previewUrl;
			if (previewUrl && !shown) URL.revokeObjectURL(previewUrl);
			changeStaged(agentId, (s) => s.map((entry) => (entry.stageId === stageId ? {
				name: uploaded.name,
				stageId,
				bytes: uploaded.bytes,
				extension: uploaded.extension,
				status: "ready" as const,
				parseNote: uploaded.unreadable === "locked" ? "has a password" : uploaded.parseNote ?? (uploaded.kind === "text" ? "" : uploaded.kind),
				...(uploaded.unreadable === "locked" ? { locked: true as const } : {}),
				...(typeof uploaded.pages === "number" ? { pages: uploaded.pages } : {}),
				...(shown ? { previewUrl: shown } : {}),
			} : entry)));
			void refreshRoomFiles();
		} catch (e) {
			if (previewUrl) URL.revokeObjectURL(previewUrl);
			changeStaged(agentId, (s) => s.filter((entry) => entry.stageId !== stageId));
			if (persistentChatRef.current?.agentId === agentId) setFilesNotIn((count) => count + 1);
			setExportNotice({ kind: "error", text: fileNotAdded(file.name, e) });
		}
	}, [refreshRoomFiles, changeStaged]);
	// A file pasted into the composer (a screenshot, a copied
	// picture, a document copied from the file manager) stages through the
	// SAME path the 📎 uses: same upload, same chip, same notes. The only
	// extra work is a name for clipboard images: they arrive as anonymous
	// blobs (no name, or the browser's placeholder "image.png" that every
	// screenshot would share), so each gets a timestamped one derived from its
	// mime type. A file that already carries its own name keeps it.
	const stagePastedFiles = useCallback((files: File[]) => {
		const stamp = new Date().toISOString().slice(0, 19).replace(/:/g, "-");
		files.forEach((file, index) => {
			const anonymousImage = file.type.startsWith("image/") && (!file.name || /^image\.[a-z0-9]+$/i.test(file.name));
			if (!anonymousImage) {
				void stageAttachment(file);
				return;
			}
			const subtype = (file.type.split("/")[1] ?? "").split("+")[0];
			const extension = subtype === "jpeg" ? "jpg" : subtype || "png";
			const name = `pasted-image-${stamp}${index > 0 ? `-${index + 1}` : ""}.${extension}`;
			void stageAttachment(new File([file], name, { type: file.type }));
		});
	}, [stageAttachment]);
	// The chip's ✕ — change your mind before the file rides with the message.
	// The upload already happened, so this really removes the bytes again,
	// through the ONE delete path (stage + immediate commit: undoing an upload
	// just made needs no undo window of its own). A file the room already had,
	// dragged in from the Files panel or back by a held message's Edit, only leaves the message.
	const unstageAttachment = useCallback(async (staged: StagedAttachment) => {
		releaseStaged([staged]);
		setStagedAttachments((s) => s.filter((entry) => entry.stageId !== staged.stageId));
		const chat = persistentChatRef.current;
		if (!chat || !staged.name || staged.kept) return;
		try {
			const token = await stageRoomFileDelete(chat.agentId, staged.name);
			await commitRoomFileDelete(chat.agentId, staged.name, token);
		} catch {
			// If the delete fails the file simply stays on the shelf — visible in
			// Attachments, never silently lost.
		}
		void refreshRoomFiles();
	}, [refreshRoomFiles]);
	// A drop outside the composer lands on the shelf quietly: no chip, no
	// message pairing — the manifest lists it on the room's next request.
	const addFileToShelfQuietly = useCallback(async (file: File) => {
		const inFrame = frameTakesRef.current;
		const agentId = inFrame ? inFrame.agentId : persistentChatRef.current?.agentId;
		if (!agentId) return inFrame ? setExportNotice({ kind: "error", text: fileNotAdded(file.name, null) }) : undefined;
		try {
			const uploaded = await uploadRoomFile(agentId, file.name, await fileToBase64(file));
			setExportNotice({ kind: "success", text: linkedWords ? linkedWords.ownFileAdded(uploaded.name) : `${uploaded.name} is in this room's Files.` });
			if (persistentChatRef.current?.agentId === agentId) void refreshRoomFiles();
		} catch (e) {
			setExportNotice({ kind: "error", text: fileNotAdded(file.name, e) });
		}
	}, [refreshRoomFiles, linkedWords]);
	// Whole-window drag-and-drop (files UI slice): dropped on the composer it
	// attaches to the next message; dropped anywhere else in the room it lands
	// on the shelf quietly. Window-level so the browser's default open-the-file
	// navigation can never fire in a room; the skills modal's own drop zone
	// keeps priority (its handlers stopPropagation before this one runs on
	// window, and we skip its subtree explicitly).
	useEffect(() => {
		const isInside = (target: EventTarget | null, selector: string): boolean =>
			target instanceof Element && target.closest(selector) !== null;
		// A file dragged from the Files panel carries only the app's own type, and is taken only by the message box.
		const panelFile = (event: DragEvent): boolean => event.dataTransfer?.types.includes(PANEL_FILE_DRAG) === true;
		const onDragOver = (event: DragEvent) => {
			if (!persistentChat && !frameTakesRef.current) return;
			if (panelFile(event)) {
				if (!isInside(event.target, ".composer-box") || frameTakesRef.current) return;
				event.preventDefault();
				event.dataTransfer!.dropEffect = "copy";
				return;
			}
			if (!event.dataTransfer?.types.includes("Files")) return;
			event.preventDefault();
			if (isInside(event.target, NOT_THIS_ROOM)) {
				event.dataTransfer.dropEffect = "none";
				delete document.documentElement.dataset.drop;
				return;
			}
			// Where the drop would go, for the styles to show.
			if (!isInside(event.target, ".skill-upload-drop")) document.documentElement.dataset.drop = isInside(event.target, ".attachments-panel") ? "files" : "message";
		};
		// Into a page inside this one too, such as a file's.
		const onDragLeave = (event: DragEvent) => { if (event.relatedTarget === null || isInside(event.relatedTarget, "iframe")) delete document.documentElement.dataset.drop; };
		const onDrop = (event: DragEvent) => {
			if (!persistentChat && !frameTakesRef.current) return;
			delete document.documentElement.dataset.drop;
			if (panelFile(event)) {
				event.preventDefault();
				if (!persistentChat || !isInside(event.target, ".composer-box") || frameTakesRef.current) return;
				const dropped = readPanelFileDrag(event.dataTransfer!.getData(PANEL_FILE_DRAG));
				if (dropped && dropped.room !== persistentChat.agentId) setExportNotice({ kind: "error", text: `“${(dropped.kind === "chat" ? dropped.name : dropped.path).split(/[\\/]/).pop()}” is another room’s file. To have it here, choose “Move to another room…” beside it there.` });
				else if (dropped) panelFileToBoxRef.current(dropped);
				return;
			}
			if (!event.dataTransfer?.types.includes("Files")) return;
			event.preventDefault();
			if (isInside(event.target, `.skill-upload-drop, ${NOT_THIS_ROOM}`)) return;
			const files = Array.from(event.dataTransfer.files ?? []);
			if (files.length === 0) return;
			const toComposer = !isInside(event.target, ".attachments-panel");
			for (const file of files) {
				if (toComposer) void stageAttachment(file);
				else void addFileToShelfQuietly(file);
			}
		};
		window.addEventListener("dragover", onDragOver);
		window.addEventListener("drop", onDrop);
		window.addEventListener("dragleave", onDragLeave);
		return () => {
			window.removeEventListener("dragleave", onDragLeave);
			delete document.documentElement.dataset.drop;
			window.removeEventListener("dragover", onDragOver);
			window.removeEventListener("drop", onDrop);
		};
	}, [persistentChat, stageAttachment, addFileToShelfQuietly]);
	// First-open stamp: the green unread dot decays exactly once. Optimistic —
	// the local row flips immediately; the POST makes it durable. Idempotent on
	// both sides, so every open/act path may call it unconditionally.
	const markAssetRowViewed = useCallback((taskId: string) => {
		const chat = persistentChatRef.current;
		if (!chat || !taskId) return;
		setAssetLedgerRows((rows) => rows.map((row: AssetLedgerRowInput) => (row.taskId === taskId && !row.viewedAt ? { ...row, viewedAt: new Date().toISOString() } : row)));
		void apiFetch(`/api/persistent-agents/${encodeURIComponent(chat.agentId)}/tasks/${encodeURIComponent(taskId)}/viewed`, { method: "POST" }).catch(() => {
			// Best-effort: an unreached stamp just means the dot returns next load.
		});
	}, []);
	// Rows clear only when the ROOM changes — a Memento/checkpoint swaps the
	// conversation but the room history stays put (no blank-and-refill flash).
	const assetsPanelAgentRef = useRef<string | null>(null);
	useEffect(() => {
		if ((persistentChat?.agentId ?? null) !== assetsPanelAgentRef.current) {
			const left = assetsPanelAgentRef.current, back = persistentChat?.agentId ?? null;
			assetsPanelAgentRef.current = back;
			setAssetLedgerRows([]);
			setRoomShelfFiles([]);
			// knownFor must reset WITH the listing: left standing, a re-entered
			// room sees knownFor === agentId over an empty listing — an
			// authoritative "the shelf is empty" claim that filters every file
			// row until (unless) the refetch lands.
			setRoomFilesKnownFor(null);
			// The files in the box stay with the room being left.
			if (left && stagedAttachmentsRef.current.length > 0) stagedAwayRef.current.set(left, stagedAttachmentsRef.current);
			setStagedAttachments((back && stagedAwayRef.current.get(back)) || []);
			if (back) stagedAwayRef.current.delete(back);
		}
		// This effect is declared before the ref-sync effect below — sync the ref
		// here too (idempotent) so the fetch sees the room we just switched to.
		persistentChatRef.current = persistentChat;
		if (persistentChat) {
			void refreshAssetRows();
			void refreshRoomFiles();
		}
	}, [persistentChat, refreshAssetRows, refreshRoomFiles]);
	// Leaving the room (or having it deleted underneath us) closes the wheel.
	useEffect(() => {
		if (!persistentChat) setRoomSettingsOpen(false);
	}, [persistentChat]);
	const textareaRef = useRef<HTMLTextAreaElement>(null);
	const panelFileToBoxRef = useRef<(dropped: PanelFile) => void>(() => {});
	// The rooms a consult can name, as last rendered, for the send path.
	const mentionCandidatesRef = useRef<MentionCandidateRoom[]>([]);
	const attachFileInputRef = useRef<HTMLInputElement>(null);
	const workbenchRef = useRef<HTMLDivElement>(null);
	// A file takes the panel's place, and the room comes back with the panel: read while the page still stands as it was.
	if (rightPane?.kind === "artifactViewer" && persistentChat) keepPanelBehind(persistentChat.agentId, workbenchRef.current);

	useEffect(() => {
		document.documentElement.dataset.theme = theme;
		// The page's colour as the browser and the desktop app's window see it: the theme chosen here, not the computer's.
		for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) meta.content = theme === "dark" ? "#161616" : "#fafafa";
	}, [theme]);
	useEffect(() => {
		try {
			localStorage.setItem("exxperts.appearance", appearance);
			localStorage.removeItem("exxperts.theme");
		} catch {}
		shell()?.appearanceChosen?.();
	}, [appearance]);
	useEffect(followRoomColours, []);

	useEffect(() => {
		refreshAuthStatus(); // includes the model-status refresh
		refreshAiProfileStatus();
		refreshPersistentAgentStatus();
		// Refresh room statuses (incl. lock state) when returning to the window,
		// so a room locked/freed from the CLI reflects without a manual reload.
		// Via the ref: this listener outlives every render, and the refresh must
		// know which room is open NOW, not at mount.
		const onFocus = () => {
			void refreshPersistentAgentStatusRef.current();
			// Sign-ins and profile edits that happen outside the app (an OAuth
			// tab, the CLI) finish exactly when the person comes back here.
			refreshSetupStatusRef.current();
		};
		window.addEventListener("focus", onFocus);
		const stopHearing = onRoomMade(() => void refreshPersistentAgentStatusRef.current());
		return () => { window.removeEventListener("focus", onFocus); stopHearing(); };
	}, []);

	// The three start-up reads keep an answer only when it is OK: a refusal's
	// body ({ error, code }) is not a status, and stored as one it would break
	// the screens that read it. The last good answer stays.
	async function refreshAuthStatus() {
		try {
			const res = await apiFetch("/api/auth/status");
			if (res.ok) setAuthStatus(await res.json() as AuthStatusResponse);
		} catch {}
		// Model availability is derived from provider auth, so every auth
		// transition must invalidate it too. Most importantly the fresh
		// sign-in on the AI-setup screen: without this, the Rooms cards keep
		// a stale "No model" with Enter disabled until a full page reload -
		// the first-run path of every new user.
		await refreshModelStatus();
	}

	async function refreshModelStatus(options?: { rethrow?: boolean }) {
		try {
			const res = await apiFetch("/api/persistent-agent-room/model-status", COMES_LAST);
			if (!res.ok) throw new Error(`The model status could not be read (${res.status}).`);
			setModelStatus(await res.json() as WebChatModelStatus);
		} catch (e) {
			// Background refreshes stay quiet; a caller that just changed what
			// the model list depends on must not report success over stale data.
			if (options?.rethrow) throw e;
		}
	}

	async function refreshAiProfileStatus() {
		try {
			const res = await apiFetch("/api/persistent-agent-ai-profile");
			if (res.ok) setAiProfileStatus(await res.json() as PersistentAgentAiProfileSelectionStatus);
		} catch {}
	}

	async function persistentAgentResponseError(res: Response, fallback: string): Promise<Error> {
		let message = fallback;
		let code: string | undefined;
		let details: unknown;
		try {
			const body = await res.json();
			message = serverSentence(body) ?? message;
			if (typeof body?.code === "string") code = body.code;
			details = body?.details;
		} catch {}
		// A room mid-turn: the code is the answer, and the server's own text for it is for the logs.
		return new ApiRequestError(isTurnRunningRefusal(code) ? ROOM_TURN_RUNNING_LINE : message, res.status, code, details);
	}

	async function fetchPersistentAgentThread(agentId: PersistentAgentId, threadId: string, signal?: AbortSignal): Promise<PersistentAgentThreadRecord> {
		const res = await apiFetch(`/api/persistent-agents/${encodeURIComponent(agentId)}/threads/${encodeURIComponent(threadId)}`, signal && { signal });
		if (!res.ok) throw await persistentAgentResponseError(res, `Failed to load persistent-agent thread (${res.status})`);
		const body = await res.json() as { thread: PersistentAgentThreadRecord };
		return body.thread;
	}

	async function savePersistentAgentThread(thread: PersistentAgentThread | NonNullable<PersistentChatConfig>, state: "active" | "standby", origin: PersistentAgentThreadOrigin, nextItems: ChatItem[] = [], pendingHandoffs?: string[]): Promise<PersistentAgentThreadRecord> {
		// Consult MR-5: `pendingHandoffs` is preserve-if-absent on the server — only
		// the callers that own the current room's queue pass it (send/transfer via
		// the debounced persist, the boundary carries/clears). Reconciliation saves
		// for other threads omit it, so they never clobber a stored queue.
		// While a lost switch's outcome is unknown the stored conversation wins: it is read, not overwritten.
		if (savesHeldFor(thread.agentId, thread.conversationId)) return await fetchPersistentAgentThread(thread.agentId as PersistentAgentId, thread.conversationId);
		// The removals this request names; a hand-back after it started waits for the next save.
		const { removed, notSent } = pendingRemovalsRef.current.toSave(thread.agentId, thread.conversationId);
		const res = await apiFetch(`/api/persistent-agents/${encodeURIComponent(thread.agentId)}/threads/${encodeURIComponent(thread.conversationId)}`, {
			method: "PUT",
			headers: { "content-type": "application/json" },
			body: threadSaveBody({ state, origin, model: thread.model, items: nextItems, pendingHandoffs, removed, notSent }),
		});
		// The server refuses a body too large before the handler runs, and a save by someone who can only chat that would
		// take a full conversation past what it keeps before writing: either way the stored conversation is the last one accepted.
		if (res.status === 413) throw new Error(CONVERSATION_TOO_LARGE);
		if (!res.ok) throw await persistentAgentResponseError(res, `Failed to save persistent-agent thread (${res.status})`);
		pendingRemovalsRef.current.clear(thread.agentId, thread.conversationId, removed, notSent);
		if (pendingHandoffs) transfersAddedHereRef.current.clear(thread.agentId, thread.conversationId, pendingHandoffs);
		const body = await res.json() as { thread: PersistentAgentThreadRecord; runtime: PersistentAgentStatus["runtime"] };
		applyPersistentRuntime(thread.agentId, body.runtime);
		return body.thread;
	}

	async function setPersistentRuntimeIdle(agentId: PersistentAgentId): Promise<void> {
		const res = await apiFetch(`/api/persistent-agents/${encodeURIComponent(agentId)}/runtime`, {
			method: "PATCH",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ state: "idle" }),
		});
		if (!res.ok) throw new Error(`Failed to update persistent-agent runtime (${res.status})`);
		const body = await res.json() as { runtime: PersistentAgentStatus["runtime"] };
		applyPersistentRuntime(agentId, body.runtime);
	}

	async function discardPersistentAgentThread(agentId: PersistentAgentId, threadId: string): Promise<void> {
		if (persistTimerRef.current) {
			window.clearTimeout(persistTimerRef.current);
			persistTimerRef.current = null;
		}
		const res = await apiFetch(`/api/persistent-agents/${encodeURIComponent(agentId)}/threads/${encodeURIComponent(threadId)}`, { method: "DELETE" });
		if (!res.ok) throw await persistentAgentResponseError(res, `Failed to discard persistent-agent thread (${res.status})`);
		const body = await res.json() as { runtime: PersistentAgentStatus["runtime"] };
		applyPersistentRuntime(agentId, body.runtime);
	}

	async function discardEmptyPreparedBoundaryThread(agentId: PersistentAgentId, threadId: string): Promise<void> {
		if (persistTimerRef.current) {
			window.clearTimeout(persistTimerRef.current);
			persistTimerRef.current = null;
		}
		const res = await apiFetch(`/api/persistent-agents/${encodeURIComponent(agentId)}/runtime/discard-empty-prepared-boundary`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ threadId }),
		});
		if (!res.ok) throw await persistentAgentResponseError(res, `Failed to retire empty prepared boundary (${res.status})`);
		const body = await res.json() as { runtime: PersistentAgentStatus["runtime"] };
		applyPersistentRuntime(agentId, body.runtime);
	}

	// `clears`: on a shared server, the key of the notes and proposals the person was shown it clears; on the desktop, of
	// the saved summaries Delete conversation's question counted (forget-clears.ts).
	async function applyPersistentAgentMemento(agentId: PersistentAgentId, conversationId: string, clears: string | null | undefined): Promise<PersistentAgentMementoBoundaryResponse> {
		if (persistTimerRef.current) {
			window.clearTimeout(persistTimerRef.current);
			persistTimerRef.current = null;
		}
		dropKeptRoom(agentId);
		const res = await apiFetch(`/api/persistent-agents/${encodeURIComponent(agentId)}/memento`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ conversationId, ...(clears !== undefined ? { clears } : {}) }),
		});
		if (!res.ok) throw await persistentAgentResponseError(res, knownRemoteClientContext()?.sharedServer === true ? `Failed to forget this conversation (${res.status})` : CONVERSATION_NOT_DELETED);
		return await res.json() as PersistentAgentMementoBoundaryResponse;
	}

	// Room exit: leaving the persistent-agent room experience for the launcher.
	async function closePersistentAgentRoom(thread: PersistentAgentThread, origin: PersistentAgentThreadOrigin, keeps: boolean): Promise<PersistentAgentThread | null> {
		const keepIt = async (): Promise<PersistentAgentThread> => {
			const standbyThread: PersistentAgentThread = { ...thread, state: "standby" };
			setPersistentThread(standbyThread);
			// Carry the pending-transfer queue into standby so a resume re-queues it.
			await savePersistentAgentThread(standbyThread, "standby", origin, standbyThread.items, queueForSave(standbyThread));
			return standbyThread;
		};
		// On a shared server another page may be on this conversation, empty or not: the leave keeps it, and the next open resumes it.
		// So does a consult card, which asks nothing of the conversation: the server holds the consult until the conversation ends.
		// So does a call that goes on without the page, before a word was said in it.
		// So does the line of a recording's notes, before anything was asked about them.
		// So does a new room's first conversation, which holds where it came from, its Undo and the quote.
		// And another room's answer waiting for the next message, whose block the conversation alone keeps.
		if (knownRemoteClientContext()?.sharedServer === true || keeps || hasUserInput(thread.items) || hasUserVisibleTurn(thread.items) || thread.items.some((item) => isRoomFromRoomLine(item) || (item.kind === "system" && item.callNotes)) || (queueForSave(thread)?.length ?? 0) > 0) return keepIt();
		const status = (await freshRoomStatus(thread.agentId)) ?? null;
		const activeThreadMatches = status?.runtime.activeThreadId === thread.conversationId;
		// Turns the page no longer holds: a part the server set aside (room-segment-close.ts) keeps the conversation.
		if (activeThreadMatches && status.activeThread?.hasUserVisibleTurns) return keepIt();
		const preparedBoundary = activeThreadMatches
			? status.activeThread?.preparedByBoundary ?? (status.activeThread?.preparedByCheckpoint ? "checkpoint" : null)
			: null;
		const hasPreparedBoundaryPrefix = thread.conversationId.startsWith("postcp_") || thread.conversationId.startsWith("postmem_");
		if (activeThreadMatches && (preparedBoundary || hasPreparedBoundaryPrefix)) {
			try {
				await discardEmptyPreparedBoundaryThread(thread.agentId, thread.conversationId);
			} catch (e) {
				// It keeps held messages, so it stays, as one with turns does.
				if (apiErrorCode(e) === KEEPS_MESSAGES_CODE) return keepIt();
				throw e;
			}
			setPersistentThread(null);
			return null;
		}
		try {
			await discardPersistentAgentThread(thread.agentId, thread.conversationId);
		} catch (e) {
			// It keeps held messages, or words its screen doesn't show, so it stays.
			if (apiErrorCode(e) === KEEPS_MESSAGES_CODE) return keepIt();
			throw e;
		}
		setPersistentThread(null);
		return null;
	}

	// `onFetched` is for a caller that needs the list itself as soon as it is
	// here, not the bookkeeping after it (the home screen's order,
	// home-room-order.ts, which takes a refresh that ends without having told
	// anything as failed). Most callers pass nothing, and some are event
	// handlers, hence the typeof.
	async function refreshPersistentAgentStatus(onFetched?: (statuses: PersistentAgentStatus[]) => void) {
		const readNumber = ++statusReadsBegunRef.current;
		// A room open now, or opened since this read began: what the read then finds is not a room left behind.
		const roomOpenOrOpened = () => persistentChatRef.current !== null || [...roomOpenedAtReadRef.current.values()].some((at) => at >= readNumber);
		try {
			const [statuses, inWindows] = await Promise.all([fetchPersistentAgentStatuses(), roomsInWindows()]);
			const activeStatuses = Array.isArray(statuses) ? statuses : [];
			setRoomListAnswered(true);
			// An older list landing late still holds a gone room's stamp: only the newest read compares.
			if (readNumber === statusReadsBegunRef.current) {
				for (const status of activeStatuses) {
					if (!status.createdAt) continue;
					const seen = roomStampsRef.current.get(status.id);
					if (seen !== undefined && seen !== status.createdAt) dropRoomWords(status.id, "room");
					roomStampsRef.current.set(status.id, status.createdAt);
				}
				dropKeptRoomsNotIn(activeStatuses);
			}
			setPersistentAgentStatuses(activeStatuses);
			// The open linked room's status, which no list holds, read with it.
			const linked = linkedRoomRef.current;
			if (linked) void fetchPersistentAgentStatus(linked.status.id).then((status) => setLinkedRoom((now) => (now?.status.id === status.id ? { ...now, status } : now))).catch(() => undefined);
			// A read served before the server saw the left room's socket close shows it locked by this app: read once more.
			const left = leftRoomRef.current;
			leftRoomRef.current = null;
			if (left && Date.now() - left.at < 10_000 && activeStatuses.some((status) => status.id === left.id && status.activeLock?.surface === "web")) window.setTimeout(() => void refreshPersistentAgentStatusRef.current(), 1000);
			if (typeof onFetched === "function") onFetched(activeStatuses);
			// Background-generation bookkeeping (community #14): note rooms
			// cooking without us inside; when one settles with a completed turn,
			// promote it to the "Answer ready" mark.
			const badgeReadyNow = new Set<PersistentAgentId>();
			// The room open now, which may differ from the one open when the read began.
			const openRoomId = persistentChatRef.current?.agentId;
			const told = answerWaitsToldRef.current;
			// A question exxperts closed on is told by Home and the lists: no answer to it can be given any more.
			const waiting = activeStatuses.filter((status) => status.waitsForYou === true && !status.stoppedQuestion);
			// The open room's entry is kept: its own card frames start its waits, and a read begun before one of them would drop it.
			for (const id of [...told.keys()]) if (id !== openRoomId && !waiting.some((status) => status.id === id)) told.delete(id);
			let notice = answerWaitNoticeRef.current && told.has(answerWaitNoticeRef.current.agentId) && answerWaitNoticeRef.current.agentId !== openRoomId ? answerWaitNoticeRef.current : null;
			// The open room shows its own card; a wait that begins there is told once the person has left it.
			for (const status of waiting) {
				if (status.id === openRoomId) continue;
				const before = told.get(status.id);
				// Another question than the one told: the first was answered in another window.
				const room = before && !(before.asks && status.asks && before.asks !== status.asks) ? before : { notice: false, notified: false };
				room.asks = status.asks ?? room.asks;
				told.set(status.id, room);
				if (room !== before && notice?.agentId === status.id) notice = null;
				const displayName = shownRoomName(status.displayName) || "This room";
				// Asked in the window the person works in, it is before them; once they have left that, it is told.
				if (!room.notified && inWindows?.get(status.id) !== "used") room.notified = notifyDesktop(said(roomNeedsAnswer(displayName)), OPEN_TO_ANSWER_LINE, answerWaitTag(status.id), { screen: "room", agentId: status.id });
				if (!room.notice && !notice) {
					room.notice = true;
					notice = { agentId: status.id, displayName, asks: status.asks };
				}
			}
			if (notice !== answerWaitNoticeRef.current) showAnswerWaitNotice(notice);
			for (const status of activeStatuses) {
				// A reminder is told wherever its room is open: a window of it may have taken the mark away before this read.
				const landed = status.unseenLandedAnswer, itsWindow = inWindows?.get(status.id);
				const reminder = landed?.reminder ? { ...landed.reminder, turnId: landed.turnId } : status.reminded;
				if (reminder && !remindedRef.current.has(reminder.turnId)) {
					remindedRef.current.add(reminder.turnId);
					backgroundCookingRoomsRef.current.delete(status.id);
					if (itsWindow !== "used") notifyDesktop(reminder.name, `Your reminder in ${shownRoomName(status.displayName) || "this room"}.`, `reminder:${reminder.id}`, { screen: "room", agentId: status.id });
				}
				if (persistentChat?.agentId === status.id || (roomOpenedAtReadRef.current.get(status.id) ?? 0) >= readNumber) continue;
				// A scheduled run's mark is written before its lock goes.
				if (status.activeThread?.inFlight || (status.activeLock?.surface === "scheduler" && backgroundCookingRoomsRef.current.has(status.id))) {
					backgroundCookingRoomsRef.current.add(status.id);
					continue;
				}
				// In the desktop app, an answer that landed in one of its other windows, or on the phone, is no news. A room in no
				// window stays noted until its answer's mark is there.
				if (inWindows && !itsWindow && !landed) continue;
				const watchedCooking = backgroundCookingRoomsRef.current.delete(status.id) && (!itsWindow || itsWindow === "hidden");
				const endedAs = watchedCooking ? status.activeThread?.activeTurn?.lastTerminalReason : undefined, settledCompleted = endedAs === "completed";
				// Slice 3: the server-side unseen marker badges rooms that finished
				// while NO session was watching — a fresh app load included, which
				// the session-local memory above cannot cover.
				const landedUnseen = status.unseenLandedAnswer?.terminalReason === "completed";
				if ((settledCompleted || landedUnseen)) badgeReadyNow.add(status.id);
				if ((settledCompleted || endedAs === "failed") && !landed?.reminder) {
					// The done moment, observed live: no notice in the app, where the room's row and card say Answer
					// ready; in the desktop shell it reaches the OS notification center and tray badge when the window is
					// hidden or unfocused.
					tellEnded(status.id, status.displayName, !settledCompleted);
				}
			}
			// The badge must not outlive the answer: a marker cleared through a
			// door this session never opened (CLI bind, checkpoint retiring the
			// thread) drops the card badge on this refresh. A badge earned THIS
			// pass stays even while its marker write settles, and the open room's
			// badge state is left alone — the loop above never inspects it.
			setBackgroundReadyRooms((prev) => {
				const next = new Set(prev);
				for (const id of badgeReadyNow) next.add(id);
				for (const id of prev) {
					if (badgeReadyNow.has(id) || persistentChat?.agentId === id) continue;
					const status = activeStatuses.find((candidate) => candidate.id === id);
					if (!status || status.unseenLandedAnswer?.terminalReason !== "completed") next.delete(id);
				}
				return next.size === prev.size && [...next].every((id) => prev.has(id)) ? prev : next;
			});
			const primaryStatus = activeStatuses[0] ?? null;
			setPersistentAgentStatus(primaryStatus);
			// On its way from one room to the next, the page has no room to park here: the move opens one now.
			if (persistentChat || passingHomeRef.current || roomOpenOrOpened()) return;
			const currentThreadStatus = persistentThread ? activeStatuses.find((candidate) => candidate.id === persistentThread.agentId) ?? null : null;
			const resumableStatus = currentThreadStatus ?? activeStatuses.find((candidate) => (candidate.runtime.state === "standby" || candidate.runtime.state === "active") && !!candidate.runtime.activeThreadId) ?? null;
			if (!resumableStatus) {
				if (persistentThread) setPersistentThread(null);
				return;
			}
			// A room finishing a detached response is NOT an
			// abandoned active thread: reconciling it back to standby here would
			// race the server-side landing write. Leave it alone until it settles.
			if (resumableStatus.activeThread?.inFlight) return;
			if ((resumableStatus.runtime.state === "standby" || resumableStatus.runtime.state === "active") && resumableStatus.runtime.activeThreadId && (!persistentThread || persistentThread.agentId === resumableStatus.id)) {
				const record = await fetchPersistentAgentThread(resumableStatus.id, resumableStatus.runtime.activeThreadId);
				if (roomOpenOrOpened()) return;
				const localThread = { ...threadRecordToLocalThread(record, shownRoomName(resumableStatus.displayName) || resumableStatus.id), state: "standby" as const };
				const preparedBoundary = resumableStatus.activeThread?.preparedByBoundary ?? (resumableStatus.activeThread?.preparedByCheckpoint ? "checkpoint" : null);
				// Left behind by a page that is gone. One another screen has open is that screen's, and a phone that may only look saves nothing.
				const leftActive = resumableStatus.runtime.state === "active" && !resumableStatus.activeLock && knownRemoteClientContext()?.capability !== "read-only";
				// Refused where a scheduled task has started in the room meanwhile: the next look puts it right.
				if (preparedBoundary) {
					if (leftActive) void savePersistentAgentThread(localThread, "standby", preparedBoundary, localThread.items).catch(() => {});
					setPersistentThread(null);
				} else {
					setPersistentThread(localThread);
					if (leftActive) void savePersistentAgentThread(localThread, "standby", "unknown", localThread.items).catch(() => {});
				}
			} else if (resumableStatus.runtime.state === "idle" && persistentThread?.agentId === resumableStatus.id) {
				setPersistentThread(null);
			}
		} catch {}
	}

	async function createPersistentAgentRoom(request: PersistentAgentCreateRequest): Promise<PersistentAgentCreateResponse> {
		const created = await createPersistentAgent(request);
		// A new room can take a gone room's address: words the page held for that room are not the new room's.
		dropRoomWords(created.agent.agentId, "room");
		roomStampsRef.current.delete(created.agent.agentId);
		if (persistentAgentStatuses.length === 0) await saveAlong({ id: created.agent.agentId, name: created.agent.displayName });
		await refreshPersistentAgentStatus();
		return created;
	}

	// Archive shares purge's busy guards server-side, so from INSIDE the room it
	// shares purge's shape too: this session's own socket holds the room lock the
	// archive endpoint (rightly) refuses on, so the room is left first and the
	// endpoint retried briefly while the server's async lock release catches up.
	// Having left, a failed archive reports on the Home banner and keeps the
	// draft it parked, instead of failing into silence.
	// Another page archived or deleted the room this page shows: it goes to Home with a line, and saves nothing into a room that went.
	function leaveGoneRoom(how: "archived" | "deleted"): void {
		const chat = persistentChatRef.current;
		if (!chat) return;
		if (persistTimerRef.current) {
			window.clearTimeout(persistTimerRef.current);
			persistTimerRef.current = null;
		}
		if (how === "archived") {
			parkBox(chat.agentId, undefined, true, true);
			putRoomAway(chat.agentId);
		} else dropRoomWords(chat.agentId, "room");
		suppressReconnectRef.current = true;
		try { wsRef.current?.close(); } catch {}
		setRoomSettingsOpen(false);
		setPersistentChat(null);
		setPersistentThread(null);
		setCheckpointPreviewOpen(false);
		resetMaintainWorkflows();
		setBusy(false);
		setView("home");
		setHomeStatusLine(roomGoneOnAnotherPage(shownRoomName(chat.displayName) || "This room", how));
		void refreshPersistentAgentStatus();
	}

	/** At once, for it takes nothing away: a notice says so, with its Undo. */
	async function archivePersistentAgentRoom(agentId: PersistentAgentId, confirmation: string): Promise<PersistentAgentArchiveResponse> {
		const roomName = shownRoomName(roomStatusOf(agentId)?.displayName) || agentId;
		const leavingBoundRoom = persistentChat?.agentId === agentId;
		if (leavingBoundRoom && persistentRoomInFlight) {
			// Leaving now would detach the turn into background cooking, and the
			// archive would then refuse on that — say it while the pane can show it.
			throw new Error("The assistant is still responding in this room. Stop it or let it finish before archiving.");
		}
		const callEnds = voice.feed.hangUp(agentId);
		await callEnds;
		if (leavingBoundRoom) {
			if (persistTimerRef.current) {
				window.clearTimeout(persistTimerRef.current);
				persistTimerRef.current = null;
			}
			// Park the draft the way finishLeaveRoom does: if the archive fails,
			// the room survives — and so should what was typed into it.
			parkBox(agentId, undefined, true, true);
			// Deliberate close — no auto-reconnect, no standby save for a room
			// that is about to be archived.
			suppressReconnectRef.current = true;
			try { wsRef.current?.close(); } catch {}
			setRoomSettingsOpen(false);
			setPersistentChat(null);
			setPersistentThread(null);
			setCheckpointPreviewOpen(false);
			resetMaintainWorkflows();
			setBusy(false);
			setView("home");
		}
		const draft = roomDraftsRef.current.get(agentId);
		let response: PersistentAgentArchiveResponse;
		try {
			for (let attempt = 0; ; attempt++) {
				try {
					response = await archivePersistentRoom(agentId, { confirmation });
					break;
				} catch (e) {
					const stillOurLock = (leavingBoundRoom || callEnds) && (e as PersistentRoomPurgeError).reason === "room_lock" && attempt < 20;
					if (!stillOurLock) throw e;
					await new Promise((resolve) => setTimeout(resolve, 250));
				}
			}
		} catch (e) {
			if (leavingBoundRoom) {
				// The danger pane died with the room view; the Home banner is the
				// surface that survives. The refresh also clears the card's stale
				// activeLock so Maintain does not stay wrongly blocked.
				setPersistentResumeError(isTurnRunningRefusal((e as PersistentRoomPurgeError).reason) ? removalTurnRunningLine("archived", roomName) : `${roomName} wasn't archived: ${(e as Error).message}`);
				void refreshPersistentAgentStatus();
			}
			throw e;
		}
		putRoomAway(agentId);
		clearBackgroundActivityBadge(agentId);
		setPersistentAgentStatuses((statuses) => statuses.filter((status) => status.id !== agentId));
		setPersistentAgentStatus((status) => status?.id === agentId ? null : status);
		if (persistentThread?.agentId === agentId) setPersistentThread(null);
		setHomeStatusLine(null);
		showSidebarNotice({ text: `Archived “${roomName}”.`, sub: "It keeps everything.", undo: { does: "restore", roomId: agentId, reopen: leavingBoundRoom, putBack: () => { if (draft && !roomDraftsRef.current.has(agentId)) roomDraftsRef.current.set(agentId, draft); } } });
		await refreshPersistentAgentStatus();
		return response;
	}

	// Purge mirrors archive's local cleanup — the room is gone either way from
	// this session's point of view; only the disk outcome differs. From INSIDE
	// the room there is one extra step: this session's own socket holds the
	// room lock the purge endpoint (rightly) refuses on, so the room is left
	// first — the Memento-from-inside pattern — and the endpoint is retried
	// briefly while the server's async lock release catches up. Having left,
	// the pane that would show a failure is unmounted, so a failed purge
	// reports on the Home banner, refreshes the card's stale lock, and keeps
	// the draft it parked, instead of failing into silence.
	async function purgePersistentAgentRoom(agentId: PersistentAgentId, confirmation: string): Promise<PersistentAgentPurgeResponse> {
		const roomName = shownRoomName(roomStatusOf(agentId)?.displayName) || agentId;
		const leavingBoundRoom = persistentChat?.agentId === agentId;
		// A temporary chat ends in the middle of an answer too: the server stops that first.
		const temporary = roomStatusOf(agentId)?.temporary === true;
		if (leavingBoundRoom && persistentRoomInFlight && !temporary) {
			// Leaving now would detach the turn into background cooking, and the
			// purge would then refuse on that — say it while the pane can show it.
			throw new Error("The assistant is still responding in this room. Stop it or let it finish before deleting.");
		}
		const callEnds = voice.feed.hangUp(agentId);
		await callEnds;
		if (leavingBoundRoom) {
			if (persistTimerRef.current) {
				window.clearTimeout(persistTimerRef.current);
				persistTimerRef.current = null;
			}
			// Park the draft the way finishLeaveRoom does: if the purge fails,
			// the room survives — and so should what was typed into it.
			parkBox(agentId, undefined, true, true);
			// Deliberate close — no auto-reconnect, no standby save for a room
			// that is about to stop existing.
			suppressReconnectRef.current = true;
			try { wsRef.current?.close(); } catch {}
			setRoomSettingsOpen(false);
			setPersistentChat(null);
			setPersistentThread(null);
			setCheckpointPreviewOpen(false);
			resetMaintainWorkflows();
			setBusy(false);
			setView("home");
		}
		setPurgingRooms((rooms) => new Set(rooms).add(agentId));
		let response: PersistentAgentPurgeResponse, folderLeft: string | true | undefined;
		try {
			for (let attempt = 0; ; attempt++) {
				try {
					if (temporary) {
						({ folderLeft } = await endTemporaryChat(agentId));
						response = { agentId, purgedAt: Date.now(), status: "purged", removedTaskFolders: 0, removedBackgroundRuns: 0, failed: [] };
					} else response = await purgePersistentRoom(agentId, confirmation);
					break;
				} catch (e) {
					const stillOurLock = (leavingBoundRoom || callEnds) && (e as PersistentRoomPurgeError).reason === "room_lock" && attempt < 20;
					if (!stillOurLock) throw e;
					await new Promise((resolve) => setTimeout(resolve, 250));
				}
			}
		} catch (e) {
			if (leavingBoundRoom) {
				// The danger pane died with the room view; the Home banner is the
				// surface that survives. The refresh also clears the card's stale
				// activeLock so Maintain does not stay wrongly blocked.
				setPersistentResumeError(isTurnRunningRefusal((e as PersistentRoomPurgeError).reason) ? removalTurnRunningLine("deleted", roomName) : `${roomName} was NOT deleted: ${(e as Error).message}`);
				void refreshPersistentAgentStatus();
			}
			throw e;
		} finally {
			setPurgingRooms((rooms) => {
				const next = new Set(rooms);
				next.delete(agentId);
				return next;
			});
		}
		dropRoomWords(agentId, "room");
		clearBackgroundActivityBadge(agentId);
		setPersistentAgentStatuses((statuses) => statuses.filter((status) => status.id !== agentId));
		setPersistentAgentStatus((status) => status?.id === agentId ? null : status);
		if (persistentThread?.agentId === agentId) setPersistentThread(null);
		setHomeStatusLine(temporary ? temporaryChatEnded(folderLeft) : [`${roomName} is deleted.`, filesLeftLine(response)].filter(Boolean).join(" "));
		if (response.failed.length > 0) {
			// The danger pane closes (or is already gone) on success, so refused
			// leftovers report on the Home banner; the archived rows have their
			// own note and call the endpoint directly, never through here.
			setHomeStatusLine(null);
			setPersistentResumeError(`${roomName} was deleted, but ${response.failed.length} item${response.failed.length === 1 ? "" : "s"} on this machine could not be removed.`);
		}
		await refreshPersistentAgentStatus();
		return response;
	}

	function applyPersistentRuntime(agentId: PersistentAgentId, runtime: PersistentAgentStatus["runtime"]): void {
		setPersistentAgentStatuses((statuses) => statuses.map((status) => status.id === agentId ? { ...status, runtime } : status));
		setPersistentAgentStatus((status) => status?.id === agentId ? { ...status, runtime } : status);
	}


	useEffect(() => {
		if (persistTimerRef.current) window.clearTimeout(persistTimerRef.current);
		persistTimerRef.current = window.setTimeout(() => {
			void persistConversation();
		}, 500);
		return () => {
			if (persistTimerRef.current) window.clearTimeout(persistTimerRef.current);
		};
	}, [items, conversationId, persistentChat]);

	async function persistConversation() {
		try {
			// The debounced persist owns the current live room — carry its queue so a
			// transfer (enqueue) or a send (clear) reaches the thread record.
			// A window another window took the room from saves nothing: the room's conversation goes on there. Nor does
			// one the room's answer goes on without: the answer's landing is the conversation's next write.
			// Nor does a room waiting to reconnect: its list may lack what another window wrote meanwhile, and the
			// server keeps a save's own items whole, so the reconnect's save of the merged list goes first.
			if (persistentChat && !closedByFullSaveRef.current && savesNow() && roomReconnectStateRef.current !== "reconnecting") await savePersistentAgentThread(persistentChat, "active", "unknown", items, queueForSave(persistentChat));
		} catch {}
	}

	// While some room is finishing a response with nobody inside, keep the
	// statuses fresh so the card flips from working to
	// "Answer ready" without waiting for a window refocus. Scoped: only
	// polls while such a room exists. Being inside a DIFFERENT room no longer
	// stands the poll down: the room's Answer ready mark and the system
	// notification come there too; the refresh itself skips the open room and never reconciles while a
	// room is bound, so the landing write stays unraced.
	// A Maintain save polls too: the server waits for a turn, and the screen says so.
	// A Home card greyed by a lock held elsewhere polls as well: nothing tells
	// this page when that lock goes (a room closed in another window, or a
	// reload whose first read beat the server freeing the old window's lock),
	// so a Home that keeps focus would stay greyed. That read skips a hidden
	// page, which shows no card; the turn and Maintain reads do not, because
	// the done-moment notification is for a hidden window.
	const maintainSaving = absorbWorkflow.step === "approving" || reviewWorkflow.step === "approving";
	const roomTurnInFlight = (agentId?: string) => persistentAgentStatuses.some((status) => status.id === agentId && status.activeThread?.inFlight === true);
	useEffect(() => {
		const turnElsewhere = persistentAgentStatuses.some((status) => (status.activeThread?.inFlight || status.activeLock?.surface === "scheduler") && status.id !== persistentChat?.agentId);
		const lockShownOnHome = view === "home" && persistentAgentStatuses.some((status) => !!status.activeLock && status.id !== persistentChat?.agentId);
		if (!maintainSaving && !turnElsewhere && !lockShownOnHome) return;
		const id = window.setInterval(() => {
			if (!maintainSaving && !turnElsewhere && document.hidden) return;
			void refreshPersistentAgentStatus();
		}, maintainSaving ? 2_000 : 5_000);
		return () => window.clearInterval(id);
	}, [persistentAgentStatuses, persistentChat, maintainSaving, view]);

	// Nothing tells this page that a scheduled task has run in a room nobody is in, nor what the person's phone did: a room
	// made there, or a message. While another room has a task switched on, or a phone may reach this computer or is this page,
	// a page in view reads the list every few seconds, and refreshes once it holds something it doesn't know of. Never the
	// refresh itself: it reads, and may save, a whole conversation.
	const phoneAccess = useRemoteAccessStatus()?.enabled === true;
	const noConnection = useNoConnection(), sendsWait = useSendsWait();
	useNotesAhead(persistentChat?.agentId, (roomId) => fetchMemoryEntries(roomId).then(notesReadOf));
	const tasksElsewhere = clientContext.remote || phoneAccess || persistentAgentStatuses.some((status) => status.id !== persistentChat?.agentId && status.scheduleSummary.enabledCount > 0);
	// The list of rooms says who needs the person, and a question may be answered in another window or on the phone:
	// while a room there works or waits, the list is read as often as its jobs are.
	const roomsListed = view === "home";
	const movesElsewhere = roomsListed && persistentAgentStatuses.some((status) => status.id !== persistentChat?.agentId && (status.waitsForYou === true || status.activeThread?.inFlight === true));
	const listedStatusesRef = useRef(persistentAgentStatuses);
	listedStatusesRef.current = persistentAgentStatuses;
	const refreshIfNews = () => void fetchPersistentAgentStatuses().then((statuses) => {
		const known = new Map(listedStatusesRef.current.map((status) => [status.id, status]));
		const isNews = ({ id, unseenLandedAnswer: landed, reminded, lastMessage, waitsForYou, asks }: PersistentAgentStatus) => {
			const listed = known.get(id);
			return !listed || (reminded && reminded.turnId !== listed.reminded?.turnId) || (id !== persistentChatRef.current?.agentId && ((waitsForYou === true) !== (listed.waitsForYou === true) || asks !== listed.asks || (landed && landed.turnId !== listed.unseenLandedAnswer?.turnId) || lastMessage?.words !== listed.lastMessage?.words));
		};
		if (statuses.length !== known.size || statuses.some(isNews)) void refreshPersistentAgentStatusRef.current();
	}).catch(() => {});
	useEffect(() => (tasksElsewhere || movesElsewhere ? pollWhileShown(refreshIfNews, movesElsewhere ? 1_500 : 5_000) : undefined), [tasksElsewhere, movesElsewhere]);

	// A room still answering where this window cannot follow: its status is
	// read every 5 s, as Rooms reads a room answering in the background, and
	// once the answer has ended the room opens again: by Reconnect's own path
	// on this conversation, or on the room's own when it has left this one.
	// The server writes the landing in the same step that ends the turn, so
	// the answer is in the conversation by then. A read that fails says
	// nothing: the next one asks again. One opening runs at a time.
	// So does the screen another one took the room from, once the answer there is over: with none running, both can have the room.
	const waitsToReturn = turnLink === "answering" || (turnLink === "elsewhere" && !clientContext.sharedServer) ? turnLink : null;
	useEffect(() => {
		const chat = persistentChat;
		if (!waitsToReturn || !chat) return;
		const id = window.setInterval(() => {
			void freshRoomStatus(chat.agentId).then((status) => {
				if (!status || status.activeThread?.inFlight === true || status.activeLock?.surface === "scheduler" || (waitsToReturn === "elsewhere" && document.hidden)) return;
				const sameRoom = persistentChatRef.current?.agentId === chat.agentId && persistentChatRef.current.conversationId === chat.conversationId;
				if (turnLinkRef.current !== waitsToReturn || !sameRoom || roomReconnectStateRef.current !== "failed") return;
				const roomConversation = status.activeThread?.threadId;
				// Its opening belongs to this room and conversation: once the person is elsewhere it ends.
				if (roomConversation && roomConversation !== chat.conversationId) void reloadMovedRoom(true, true, () => persistentChatRef.current?.agentId === chat.agentId && persistentChatRef.current.conversationId === chat.conversationId);
				else retryRoomReconnectNow();
			}).catch(() => {});
		}, waitsToReturn === "elsewhere" || roomTask ? 2_000 : 5_000);
		return () => window.clearInterval(id);
	}, [waitsToReturn, persistentChat, roomTask !== null]);

	// Both screens are the person's: the one left behind goes on showing what is said and answered at the other, from the
	// saved conversation. It saves nothing itself (savesNow).
	useEffect(() => {
		const chat = persistentChat;
		if ((turnLink !== "elsewhere" && !beside) || !chat || clientContext.sharedServer) return;
		let atFirst: string | null = null;
		return pollWhileShown(() => {
			void fetchPersistentAgentThread(chat.agentId, chat.conversationId).then((record) => {
				if ((turnLinkRef.current !== "elsewhere" && !besideRef.current) || persistentChatRef.current?.conversationId !== chat.conversationId) return;
				const saved = withoutEndedAsks(loadedThreadItems(record.items)), deleted = new Set<string>(Array.isArray(record.deleted) ? record.deleted : []);
				const copy = JSON.stringify(record.items);
				atFirst ??= copy;
				setItems((now) => {
					// The other screen has saved since: its copy is the whole of it, and what only this one still had, an answered
					// question too, is over.
					const next = copy !== atFirst || waitedLandingIn(saved, turnKeyRef.current) !== null ? saved : reconnectedThread({ items: saved, queue: [] }, { items: now, queue: [] }, deleted, () => undefined).items;
					return JSON.stringify(next) === JSON.stringify(now) ? now : next;
				});
			}).catch(() => {});
		}, beside ? 1_000 : 2_000);
	}, [turnLink, beside, persistentChat, clientContext.sharedServer]);

	// The room's browser waits for the person there: no frame says so here, the room's own state does.
	const besideRoom = beside ? persistentChat?.agentId : undefined;
	useEffect(() => {
		if (!besideRoom) return;
		return pollWhileShown(() => {
			void freshRoomStatus(besideRoom).then((status) => { if (besideRef.current && persistentChatRef.current?.agentId === besideRoom) setBesideBrowser(status?.waitsInBrowser ?? null); }).catch(() => {});
		}, 2_000);
	}, [besideRoom]);

	// A window the room was taken from has no connection to hear on: it asks what runs on the other screen, so it says what
	// the room does or waits for there, lists what waits in line, and can stop it.
	const [answersThere, setAnswersThere] = useState(false);
	const takenChat = turnLink === "elsewhere" && !clientContext.sharedServer ? persistentChat : null;
	useEffect(() => {
		if (!takenChat) return;
		const { agentId, conversationId } = takenChat;
		let over = false;
		const stopAsking = pollWhileShown(() => {
			void fetchRoomBeside(agentId, conversationId).then(({ beside: there, waitsInBrowser }) => {
				if (over) return;
				setAnswersThere(there !== null);
				setBesideQueued(readMessageList(there?.queued));
				setBesideBrowser(waitsInBrowser);
				if (there) setRoomScreen(there.screen);
			}).catch(() => {});
		}, 2_000);
		return () => {
			over = true;
			stopAsking();
			setAnswersThere(false);
			setBesideQueued([]);
			setBesideBrowser(null);
		};
	}, [takenChat?.agentId, takenChat?.conversationId]);
	// The room list says the same as the room.
	useEffect(() => { if (answersThere) void refreshPersistentAgentStatusRef.current(); }, [answersThere, besideBrowser]);
	// A room goes on in a new conversation when its last one was deleted, here or from another window: its line in the list,
	// which holds the last answer's words, is read again.
	const listedConversationRef = useRef<{ agentId: string; conversationId: string } | null>(null);
	useEffect(() => {
		const before = listedConversationRef.current;
		if (!persistentChat) return;
		listedConversationRef.current = { agentId: persistentChat.agentId, conversationId: persistentChat.conversationId };
		if (before?.agentId === persistentChat.agentId && before.conversationId !== persistentChat.conversationId) void refreshPersistentAgentStatusRef.current();
	}, [persistentChat?.agentId, persistentChat?.conversationId]);

	useEffect(() => { itemsRef.current = items; }, [items]);
	// No deps on purpose: the function closes over most of the room state, so
	// only the newest render's instance is safe to call from stale contexts.
	useEffect(() => { refreshPersistentAgentStatusRef.current = refreshPersistentAgentStatus; });
	useRereadAsJobsMove(() => void refreshPersistentAgentStatusRef.current());
	const openRoomJobAsks = useJobAsksIn(persistentChat?.agentId);
	const heldAsks = useHeldAsksIn(persistentChat?.agentId);
	useEffect(() => {
		const yes = yesInBox.current;
		if (yes && yes.about !== heldAsks && oneOfThemWent(yes.about)) yesWasPressed(yes.about);
	}, [heldAsks]);
	useEffect(() => { persistentChatRef.current = persistentChat; }, [persistentChat]);
	useEffect(() => { busyRef.current = busy; }, [busy]);
	useEffect(() => { turnCancellingRef.current = turnCancelling; }, [turnCancelling]);
	useEffect(() => { turnInterruptedNoteRef.current = turnInterruptedNote; }, [turnInterruptedNote]);
	useEffect(() => { roomEffortRef.current = roomEffort; }, [roomEffort]);

	useEffect(() => {
		if (absorbWorkflow.step !== "proposing") return;
		setAbsorbWaitingIndex(0);
		const id = window.setInterval(() => {
			setAbsorbWaitingIndex((value) => (value + 1) % ABSORB_WAITING_MESSAGES.length);
		}, 5_000);
		return () => window.clearInterval(id);
	}, [absorbWorkflow.step]);

	useEffect(() => {
		if (absorbWorkflow.step !== "checking" && absorbWorkflow.step !== "assessing") return;
		const id = window.setInterval(() => {
			setAbsorbLoadingIndex((value) => (value + 1) % ABSORB_LOADING_MESSAGES.length);
		}, 6_000);
		return () => window.clearInterval(id);
	}, [absorbWorkflow.step]);

	// A card waiting on Save reads its run again when the room's memory changes, and every few seconds, since a page on
	// the Maintain screen holds no live connection to the room: a Forget elsewhere discards the run, and the card says so.
	useEffect(() => {
		if (absorbWorkflow.step !== "run_card" || !absorbWorkflow.target || !absorbWorkflow.runId) return;
		const agentId = absorbWorkflow.target.agentId;
		const runId = absorbWorkflow.runId;
		const runToken = maintainRunRef.current;
		return whileCardWaits(agentId, () => {
			void fetchAbsorbRun(agentId, runId).then((run) => {
				if (runToken !== maintainRunRef.current || run.state !== "cancelled") return;
				setAbsorbWorkflow((current) => (current.step === "run_card" && current.runId === runId ? { ...current, ...afterStoppedRun(run, MEMORIZE_STOPPED_LINE) } : current));
			}, () => undefined);
		});
	}, [absorbWorkflow.step, absorbWorkflow.runId, absorbWorkflow.target?.agentId]);
	useEffect(() => {
		if (reviewWorkflow.step !== "run_card" || !reviewWorkflow.target || !reviewWorkflow.runId) return;
		const agentId = reviewWorkflow.target.agentId;
		const runId = reviewWorkflow.runId;
		const runToken = maintainRunRef.current;
		return whileCardWaits(agentId, () => {
			void fetchReviewRun(agentId, runId).then((run) => {
				if (runToken !== maintainRunRef.current || run.state !== "cancelled") return;
				setReviewWorkflow((current) => (current.step === "run_card" && current.runId === runId ? { ...current, ...afterStoppedRun(run, TIDY_STOPPED_LINE) } : current));
			}, () => undefined);
		});
	}, [reviewWorkflow.step, reviewWorkflow.runId, reviewWorkflow.target?.agentId]);

	// Memorize v2: while a run works, read it every couple of seconds. A poll
	// that fails is retried a few times before the screen admits it lost
	// contact — a flaky second must not look like a lost memory update.
	useEffect(() => {
		if (absorbWorkflow.step !== "running") return;
		const target = absorbWorkflow.target;
		const runId = absorbWorkflow.runId;
		if (!target || !runId) return;
		const runToken = maintainRunRef.current;
		let stopped = false;
		let failures = 0;
		async function poll(): Promise<void> {
			if (stopped || absorbRunSettledRef.current === runId) return;
			try {
				const absorbRun = await fetchAbsorbRun(target!.agentId, runId!);
				if (stopped || runToken !== maintainRunRef.current) return;
				failures = 0;
				if (absorbRunIsWorking(absorbRun.state)) {
					setAbsorbWorkflow((current) => (current.step === "running" ? { ...current, run: absorbRun, runPollError: null } : current));
					return;
				}
				await settleAbsorbRun(target!, absorbRun, runToken);
			} catch {
				if (stopped || runToken !== maintainRunRef.current) return;
				failures += 1;
				if (failures >= RUN_POLL_MAX_RETRIES) {
					setAbsorbWorkflow((current) => (current.step === "running" ? { ...current, runPollError: RUN_POLL_LOST_SENTENCE } : current));
				}
			}
		}
		void poll();
		const id = window.setInterval(() => { void poll(); }, RUN_POLL_INTERVAL_MS);
		return () => { stopped = true; window.clearInterval(id); };
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [absorbWorkflow.step, absorbWorkflow.runId, absorbWorkflow.target?.agentId]);

	useEffect(() => {
		if (reviewWorkflow.step !== "signing_off" && reviewWorkflow.step !== "running") return;
		setReviewWaitingIndex(0);
		const id = window.setInterval(() => {
			setReviewWaitingIndex((value) => (value + 1) % REVIEW_WAITING_MESSAGES.length);
		}, 5_000);
		return () => window.clearInterval(id);
	}, [reviewWorkflow.step]);

	useEffect(() => {
		if (reviewWorkflow.step !== "checking" && reviewWorkflow.step !== "assessing") return;
		const id = window.setInterval(() => {
			setReviewLoadingIndex((value) => (value + 1) % REVIEW_LOADING_MESSAGES.length);
		}, 6_000);
		return () => window.clearInterval(id);
	}, [reviewWorkflow.step]);

	// While a tidy works, read it every couple of seconds. A poll that fails is
	// retried a few times before the screen admits it lost contact — a flaky
	// second must not look like a lost tidy.
	useEffect(() => {
		if (reviewWorkflow.step !== "running") return;
		const target = reviewWorkflow.target;
		const runId = reviewWorkflow.runId;
		if (!target || !runId) return;
		const runToken = maintainRunRef.current;
		let stopped = false;
		let failures = 0;
		async function poll(): Promise<void> {
			if (stopped || reviewRunSettledRef.current === runId) return;
			try {
				const tidy = await fetchReviewRun(target!.agentId, runId!);
				if (stopped || runToken !== maintainRunRef.current) return;
				failures = 0;
				if (reviewRunIsWorking(tidy.state)) {
					setReviewWorkflow((current) => (current.step === "running" ? { ...current, run: tidy, runPollError: null } : current));
					return;
				}
				await settleReviewRun(target!, tidy, runToken);
			} catch {
				if (stopped || runToken !== maintainRunRef.current) return;
				failures += 1;
				if (failures >= RUN_POLL_MAX_RETRIES) {
					setReviewWorkflow((current) => (current.step === "running" ? { ...current, runPollError: RUN_POLL_LOST_SENTENCE } : current));
				}
			}
		}
		void poll();
		const id = window.setInterval(() => { void poll(); }, RUN_POLL_INTERVAL_MS);
		return () => { stopped = true; window.clearInterval(id); };
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [reviewWorkflow.step, reviewWorkflow.runId, reviewWorkflow.target?.agentId]);

	useEffect(() => {
		if (!resizingRightPane) return;
		const onMove = (e: MouseEvent) => {
			const drag = rightPaneDragRef.current;
			if (!drag) return;
			const next = clampRightPaneWidth(drag.startWidth + drag.startX - e.clientX, workbenchRef.current?.clientWidth);
			if (browserSized) {
				setBrowserPaneWidth(next);
				try { localStorage.setItem(BROWSER_PANE_WIDTH_STORAGE_KEY, String(next)); } catch {}
				return;
			}
			if (rightPaneRef.current?.kind === "attachments" || rightPaneRef.current?.kind === "side") {
				const width = clampSidePanelWidth(drag.startWidth + drag.startX - e.clientX, workbenchRef.current?.clientWidth);
				setSidePanelWidth(width);
				keepSidePanelWidth(width);
				return;
			}
			rightPaneUserSizedRef.current = true;
			setPaneWidthWanted(next);
			setRightPaneWidth(next);
			try { localStorage.setItem(KNOWLEDGE_PANE_WIDTH_STORAGE_KEY, String(next)); } catch {}
		};
		const onUp = () => setResizingRightPane(false);
		window.addEventListener("mousemove", onMove);
		window.addEventListener("mouseup", onUp);
		return () => {
			window.removeEventListener("mousemove", onMove);
			window.removeEventListener("mouseup", onUp);
		};
	}, [resizingRightPane, browserSized]);

	useEffect(() => {
		let rests: number | undefined;
		const onResize = () => {
			const host = () => workbenchRef.current?.clientWidth;
			setRightPaneWidth((current) => clampRightPaneWidth(current, host()));
			window.clearTimeout(rests);
			// Made wide again, the window gives back what it took, once the list of rooms has folded or unfolded for it.
			rests = window.setTimeout(() => {
				if (!host()) return;
				setRightPaneWidth(paneWidthWanted === null ? equalSplitPaneWidth(host()) : clampRightPaneWidth(paneWidthWanted, host()));
			}, PANE_RESTS_MS);
		};
		window.addEventListener("resize", onResize);
		return () => {
			window.clearTimeout(rests);
			window.removeEventListener("resize", onResize);
		};
	}, [paneWidthWanted]);

	// Default open size: split the workbench evenly with the chat. Runs on each
	// open until the user drags the divider (then their width wins, above).
	// Before the page is drawn, so the panel slides open to this width at once.
	useLayoutEffect(() => {
		if (!rightPane || rightPaneUserSizedRef.current) return;
		let stored: string | null = null;
		try { stored = localStorage.getItem(KNOWLEDGE_PANE_WIDTH_STORAGE_KEY); } catch {}
		if (stored) return;
		const width = equalSplitPaneWidth(workbenchRef.current?.clientWidth);
		// Never the same width again: with an older change of the page still waiting, each such call draws it once more, the
		// panel counts as opened anew each time, and React ends the page after fifty rounds.
		if (width !== rightPaneWidth) setRightPaneWidth(width);
	}, [rightPane]);

	// ------------------------------------------------------------------
	// Assistant stream host: dispatches actions into the pure reducer in
	// assistant-stream.ts and applies its effects — exactly one setItems per
	// dispatch, tick scheduling via rAF (or a timer while the tab is hidden,
	// where rAF pauses and nothing is being watched so the reveal just drains).
	// ------------------------------------------------------------------

	function applyStreamUpserts(upserts: Map<string, { text: string; streaming: boolean }>, s: ChatItem[], drops: ReadonlySet<string> = new Set()): ChatItem[] {
		let next = drops.size ? s.filter((it) => !(it.kind === "assistant" && drops.has(it.id))) : s;
		for (const [id, u] of upserts) {
			if (next.some((it) => it.id === id && it.kind === "assistant")) {
				next = next.map((it) => (it.id === id && it.kind === "assistant" ? { ...it, text: u.text, streaming: u.streaming } : it));
			} else {
				next = [...next, { kind: "assistant", id, text: u.text, streaming: u.streaming, ts: reattachStartedAtRef.current ?? Date.now() }];
			}
		}
		return next;
	}

	function commitStreamState(state: AssistantStreamState) {
		streamStateRef.current = state;
	}

	/**
	 * The answer parts the stream took back. An echo's are named as removed in the next saves. A retried attempt's
	 * are only remembered (retriedPartsRef): the retry may write under the same ids, which forgets them.
	 */
	function streamDropsOf(effects: AssistantStreamEffect[]): Set<string> {
		const dropped = effects.flatMap((effect) => (effect.kind === "drop" ? [effect] : []));
		const chat = persistentChatRef.current;
		if (chat) {
			const of = (why: "echo" | "retried") => dropped.flatMap((effect) => (effect.why === why ? [effect.id] : []));
			pendingRemovalsRef.current.add(chat.agentId, chat.conversationId, of("echo"));
			retriedPartsRef.current.add(chat.agentId, chat.conversationId, of("retried"));
			const written = effects.flatMap((effect) => (effect.kind === "upsert" ? [effect.id] : []));
			if (written.length) retriedPartsRef.current.clear(chat.agentId, chat.conversationId, written);
		}
		return new Set(dropped.map((effect) => effect.id));
	}

	/**
	 * A saved copy this tab takes on, less the copies an earlier save left of a retried attempt's parts. A part the
	 * server landed is the retry's and stays. This tab's next save then lacks the rest, so the server drops them too.
	 */
	function savedWithoutRetriedParts(chat: { agentId: string; conversationId: string }, saved: ChatItem[]): ChatItem[] {
		const retired = new Set(retriedPartsRef.current.all(chat.agentId, chat.conversationId));
		return retired.size ? saved.filter((item) => !retired.has(item.id) || item.landed === true) : saved;
	}

	function dispatchStream(action: AssistantStreamAction): AssistantStreamEffect[] {
		if (action.type === "new_turn" || action.type === "reset") answerFreezeRef.current = null;
		const freeze = answerFreezeRef.current;
		if (freeze && FROZEN_STREAM_ACTIONS.has(action.type)) {
			freeze.backlog.push(action);
			return [];
		}
		const { state, effects } = reduceAssistantStream(streamStateRef.current, action);
		commitStreamState(state);
		const upserts = new Map<string, { text: string; streaming: boolean }>();
		for (const effect of effects) {
			if (effect.kind === "upsert") upserts.set(effect.id, { text: effect.text, streaming: effect.streaming });
			else if (effect.kind === "schedule_tick") scheduleStreamTick();
			else if (effect.kind === "warn") console.warn(effect.message, effect.detail ?? "");
		}
		const drops = streamDropsOf(effects);
		if (upserts.size || drops.size) setItems((s) => applyStreamUpserts(upserts, s, drops));
		return effects;
	}

	// Drive the consult state machine and apply its WS side effects. The reducer
	// is pure; the host sends the frames it asks for and logs a rejected second
	// consult (no toast, per spec §3).
	function dispatchConsult(action: ConsultAction): ConsultState {
		const { state, effects } = reduceConsult(consultStateRef.current, action);
		consultStateRef.current = state;
		setConsultState(state);
		for (const effect of effects) {
			if (effect.kind === "send_consult") {
				const ws = wsRef.current;
				if (ws && ws.readyState === WebSocket.OPEN) {
					// §8.1: a follow-up carries the prior exchanges (B's own Q/A); a fresh
					// consult omits the field. The server validates it.
					// `card`: the times the server keeps to show the card again when this person comes back; its exchanges only mark a
					// follow-up, whose earlier answers the server takes from the consult it holds. `memoryOff`: the page showed
					// Memory off as the person asked, also for a question that waited to go.
					ws.send(JSON.stringify({ type: "consult", consultId: effect.consultId, targetRoomId: effect.targetRoomId, question: effect.question, ...(effect.priorExchanges?.length ? { priorExchanges: effect.priorExchanges } : {}), card: effect.card, ...(effect.memoryOff ? { memoryOff: true } : {}) }));
				}
			} else if (effect.kind === "send_done") {
				const ws = wsRef.current;
				if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "consult_done", consultId: effect.consultId }));
				else {
					const chat = persistentChatRef.current;
					consultDoneUnsentRef.current = chat ? { agentId: chat.agentId, conversationId: chat.conversationId, consultId: effect.consultId } : null;
				}
			} else if (effect.kind === "send_abort") {
				const chat = persistentChatRef.current;
				if (chat) consultStopsRef.current.set(conversationKey(chat), effect.consultId);
				// Where the server joins, an answer that ends before the Stop reaches it still joins this chat: as after a Stop
				// of this room's answer, nothing queued goes on by itself, so the person can Remove it before anything is sent.
				if (serverMayJoin()) holdQueued();
				const ws = wsRef.current;
				if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "consult_abort", consultId: effect.consultId }));
			} else if (effect.kind === "stopped_late") {
				// An end after the Stop is no join: a server that joins says so with consult_joined (consultEndedHere).
				if (askedInChat()) setStoppedLate((before) => new Set(before).add(effect.consultId));
			} else if (effect.kind === "rejected") {
				console.info("[consult] request rejected — one consult at a time", { reason: effect.reason });
			}
		}
		return state;
	}

	// Synchronous flush: everything the machine has received lands in the
	// transcript now (itemsRef too — exit paths persist right after calling
	// this), with no interrupt note. Safe to call when idle.
	function flushAssistantStream() {
		cancelStreamTick();
		const { state, effects } = reduceAssistantStream(streamStateRef.current, { type: "flush", now: performance.now() });
		commitStreamState(state);
		const upserts = new Map<string, { text: string; streaming: boolean }>();
		for (const effect of effects) {
			if (effect.kind === "upsert") upserts.set(effect.id, { text: effect.text, streaming: effect.streaming });
			else if (effect.kind === "warn") console.warn(effect.message, effect.detail ?? "");
		}
		const drops = streamDropsOf(effects);
		if (upserts.size || drops.size) {
			const update = (s: ChatItem[]) => applyStreamUpserts(upserts, s, drops);
			itemsRef.current = update(itemsRef.current);
			setItems(update);
		}
	}

	// The retrying note and the error-line pointer are transient per-connection
	// state: a teardown mid-retry would otherwise leave "retrying…" in the
	// transcript forever.
	/** Says why this turn failed. Written to itemsRef too: the hand-back can reach the page before it draws, and must find this line, not add its own. */
	function addTurnFailureLine(line: ChatItem) {
		itemsRef.current = [...itemsRef.current, line];
		setItems((s) => [...s, line]);
	}

	/** Removes this turn's failure line, so the turn ends with one line. A line from an earlier turn stays. */
	function dropTurnFailureLine() {
		const lineId = streamErrorLineIdRef.current;
		streamErrorLineIdRef.current = null;
		if (!lineId) return;
		// On a shared server another page's save still holds the line: one of an earlier turn (a Try again's first attempt) is
		// removed by name. The turn's own line keeps its name, as the attempt that ends the turn draws it again.
		const chat = persistentChatRef.current;
		const shown = itemsRef.current;
		if (chat && knownRemoteClientContext()?.sharedServer === true && lineId !== turnLineId(failureLineId) && shown.findIndex((it) => it.id === lineId) > shown.map((it) => it.kind).lastIndexOf("user")) {
			pendingRemovalsRef.current.add(chat.agentId, chat.conversationId, [lineId]);
		}
		setItems((s) => {
			const at = s.findIndex((it) => it.id === lineId);
			return at > s.map((it) => it.kind).lastIndexOf("user") ? s.filter((it) => it.id !== lineId) : s;
		});
	}

	function clearTransientStreamNotes() {
		streamErrorLineIdRef.current = null;
		outputLimitNoticeShownRef.current = false;
		const noteId = retryNoticeIdRef.current;
		retryNoticeIdRef.current = null;
		if (noteId) {
			itemsRef.current = itemsRef.current.filter((it) => it.id !== noteId);
			setItems((s) => s.filter((it) => it.id !== noteId));
		}
	}

	function cancelStreamTick() {
		if (streamTickRafRef.current !== null) {
			window.cancelAnimationFrame(streamTickRafRef.current);
			streamTickRafRef.current = null;
		}
		if (streamTickTimerRef.current !== null) {
			window.clearTimeout(streamTickTimerRef.current);
			streamTickTimerRef.current = null;
		}
	}

	// Browsers pause requestAnimationFrame while the tab is hidden or the
	// window is occluded, so rAF alone would buffer an entire answer and dump
	// it at message_end. When hidden, fall back to a timer that drains the
	// buffer whole (background tabs throttle timers to ~1/s — fine, nothing
	// is being watched).
	function scheduleStreamTick() {
		// Reattach catch-up: everything buffered so far is text that already
		// exists server-side — drain it on a 0ms timer (same transport as the
		// hidden-tab path, which keeps the dispatch out of the reducer's own
		// effect loop) instead of pacing it like fresh tokens. After Stop the
		// same: text that arrives before the abort lands is shown as it comes.
		if (reattachReplayDrainRef.current || turnCancellingRef.current) {
			if (streamTickRafRef.current !== null) {
				window.cancelAnimationFrame(streamTickRafRef.current);
				streamTickRafRef.current = null;
			}
			if (streamTickTimerRef.current === null) {
				streamTickTimerRef.current = window.setTimeout(() => {
					streamTickTimerRef.current = null;
					dispatchStream({ type: "tick", now: performance.now(), mode: "drain" });
				}, 0);
			}
			return;
		}
		if (document.visibilityState === "hidden") {
			if (streamTickRafRef.current !== null) {
				window.cancelAnimationFrame(streamTickRafRef.current);
				streamTickRafRef.current = null;
			}
			if (streamTickTimerRef.current === null) {
				streamTickTimerRef.current = window.setTimeout(() => {
					streamTickTimerRef.current = null;
					dispatchStream({ type: "tick", now: performance.now(), mode: "drain" });
				}, 200);
			}
			return;
		}
		if (streamTickTimerRef.current !== null) return;
		if (streamTickRafRef.current === null) {
			// A slow computer rests between steps, on a timer: asking for frames would have the page drawn again for nothing.
			const rest = streamPace.rest(performance.now());
			if (rest > 0) {
				streamTickTimerRef.current = window.setTimeout(() => {
					streamTickTimerRef.current = null;
					scheduleStreamTick();
				}, rest);
				return;
			}
			streamTickRafRef.current = window.requestAnimationFrame(() => {
				streamTickRafRef.current = null;
				const now = performance.now();
				// The step before asked for this frame while it was itself still being drawn.
				if (streamPace.rest(now) > 0) return scheduleStreamTick();
				dispatchStream({ type: "tick", now, mode: "paced" });
				afterDrawn(() => { const drawn = performance.now(); streamPace.stepped(drawn, drawn - now); });
			});
		}
	}

	useEffect(() => {
		// Tab visibility flips the tick transport (rAF visible / drain timer
		// hidden). Re-arm on every change: a stale hidden-tab drain timer must
		// not dump the buffer after the user returns, and going hidden must not
		// leave a paused rAF stalling the tail.
		const onVisibilityChange = () => {
			// A phone may end a page in the background without another word to it.
			if (document.visibilityState === "hidden") keepUnsentWords();
			if (!isAssistantStreamActive(streamStateRef.current)) return;
			cancelStreamTick();
			scheduleStreamTick();
		};
		// Best effort on app/tab close: land whatever was still revealing and
		// push one keepalive save — the debounced persist timer will never fire
		// after unload, and a paced tail can otherwise be seconds of text that
		// only exists client-side.
		const onPageHide = () => {
			keepUnsentWords();
			flushAssistantStream();
			const cut = voice.feed.cutOff();
			if (cut?.room) cutCallLine(cut.call, cut.room);
			const chat = persistentChatRef.current;
			if (!chat || closedByFullSaveRef.current || !savesNow() || savesHeldFor(chat.agentId, chat.conversationId)) return;
			try {
				void apiFetch(`/api/persistent-agents/${encodeURIComponent(chat.agentId)}/threads/${encodeURIComponent(chat.conversationId)}`, {
					method: "PUT",
					headers: { "content-type": "application/json" },
					keepalive: true,
					// Its answer is never read, so it clears no removal: a later save names them again.
					body: threadSaveBody({ state: "active", origin: "unknown", model: chat.model, items: cut && !cut.room ? withCallLines(itemsRef.current, cut.call) : itemsRef.current, pendingHandoffs: queueForSave(chat), ...pendingRemovalsRef.current.toSave(chat.agentId, chat.conversationId) }),
				});
			} catch {}
		};
		// Words that can't wait for the next page would go with this one: the browser asks first, and the person may stay.
		// Not in the desktop app: Electron cancels such an unload without asking, so its window would not close or quit.
		const asksBeforeLeaving = !navigator.userAgent.includes("ExxpertsDesktop");
		const onBeforeUnload = (event: BeforeUnloadEvent) => {
			if (!keepUnsentWords() && asksBeforeLeaving) event.preventDefault();
		};
		void draftsBack();
		// An app that is ended, or a computer that goes off, says nothing first: what changed in the box is kept as it stands.
		let keptBox = "";
		const keeping = window.setInterval(() => {
			const parked = [...roomDraftsRef.current].map(([room, { box }]) => `${room} ${box.text}`);
			const box = [persistentChatRef.current?.agentId, ...sendsToKeep().map(({ id }) => id), textareaRef.current?.value, ...parked].join("\n");
			if (box === keptBox) return;
			keptBox = box;
			keepUnsentWords();
		}, KEEP_WORDS_EVERY_MS);
		document.addEventListener("visibilitychange", onVisibilityChange);
		window.addEventListener("pagehide", onPageHide);
		window.addEventListener("beforeunload", onBeforeUnload);
		return () => {
			document.removeEventListener("visibilitychange", onVisibilityChange);
			window.removeEventListener("pagehide", onPageHide);
			window.removeEventListener("beforeunload", onBeforeUnload);
			window.clearInterval(keeping);
		};
	}, []);

	// --- Room WS auto-reconnect ---------------------------------------------
	// A dropped room socket used to stay dead until a manual page refresh:
	// onclose only flipped `connected`, and nothing ever rebuilt the socket.
	// Reconnect = a programmatic Resume — the same steps as
	// openPersistentAgentResume — because a bare sessionVersion bump leaves
	// busy stuck, the truncated bubble looking complete, and live items
	// diverging from the thread file.

	// Doubling backoff from 1 s, capped at 5 s, so the room is back within 5 s
	// of the server's return. The cap does not depend on visibility: macOS
	// reports a window covered by another app as hidden, and a longer delay
	// scheduled then outlived the uncovering (measured: 24 s late after a
	// 36 s outage). A background tab's timers are throttled by the browser
	// anyway, and after two minutes of outage the loop slows down and the line
	// over the message box says so. The attempt cap is a backstop only.
	const RECONNECT_MAX_ATTEMPTS = 60;
	const RECONNECT_GIVE_UP_MS = 120_000;
	const RECONNECT_MAX_DELAY_MS = 5_000;
	const RECONNECT_SLOW_DELAY_MS = 10_000;
	// A shared server comes back by itself (a long stop, an upgrade), so a
	// room there keeps trying past the give-up, about every 15 s plus a random
	// spread: every open room dialling at once is what a returning server
	// does not need.
	const RECONNECT_SHARED_DELAY_MS = 15_000;
	const RECONNECT_SHARED_SPREAD_MS = 5_000;

	/** Hidden for at least this long counts as sleep, not as tab flicking. */
	const SLEPT_LONG_ENOUGH_MS = 30_000;

	// Said on the answer when the connection was lost and the turn is known to have ended with it.
	const CONNECTION_LOST_NOTE = "Response interrupted: the connection was lost."; // not shown
	// Older builds wrote this on a `room_cooking` refusal: a saved one still goes once the answer is back.
	const CONNECTION_LOST_COOKING_NOTE = "Connection lost - the response continues in the background and will be here when you return.";
	/** The line a turn's answer gets when the connection was lost before it had any text (thinking, or a step). */
	const isConnectionLostLine = (item: ChatItem) => item.kind === "system" && (item.text === CONNECTION_LOST_NOTE || item.text === CONNECTION_LOST_COOKING_NOTE);

	function setRoomReconnect(state: "idle" | "reconnecting" | "failed", dials = false) {
		roomReconnectStateRef.current = state;
		setRoomReconnectState(state);
		setRoomDials(dials);
	}

	/** A turn this window waited on through a dropped connection is over here: with `note`, the answer says why. */
	function endReconnectingTurn(note: string | null) {
		setTurnLink("live");
		// The interrupt puts what arrived but was not yet shown on screen, above the note.
		if (note) markCurrentAssistantInterrupted(note);
		else flushAssistantStream();
		setBusy(false);
		busyRef.current = false;
	}

	/**
	 * After a reconnect the server's ready says whether a replay follows
	 * (`reattaching`). With one, the replay ends the wait. Without one the turn
	 * is over: its landing in the thread is the whole answer, shown finished;
	 * with no landing it was lost with the server, and the answer says so.
	 */
	async function endReconnectingTurnWithoutReplay(agentId: PersistentAgentId, ws: WebSocket): Promise<void> {
		// Bound to the connection and the wait it began in: after the read, a newer connection or a later wait is not this one's to end.
		const wait = reconnectWaitRef.current;
		const chat = persistentChatRef.current;
		const stillWaiting = () => !unmountedRef.current && !personHasChanged() && wsRef.current === ws && reconnectWaitRef.current === wait && turnLinkRef.current === "reconnecting" && persistentChatRef.current?.agentId === agentId;
		if (!chat || !stillWaiting()) return;
		// A read that fails says nothing about the turn: it is tried again while this wait lasts.
		let record: PersistentAgentThreadRecord | null = null;
		for (let attempt = 0; record === null; attempt++) {
			record = await fetchPersistentAgentThread(agentId, chat.conversationId).catch(() => null);
			if (!stillWaiting()) return;
			if (record === null) {
				await new Promise((resolve) => window.setTimeout(resolve, Math.min(8000, 1000 * 2 ** attempt)));
				if (!stillWaiting()) return;
			}
		}
		const fetched = threadRecordToLocalThread(record, chat.displayName);
		fetched.items = savedWithoutRetriedParts(chat, fetched.items);
		const key = turnKeyRef.current;
		const landing = waitedLandingIn(fetched.items, key);
		// The turn is over: an answer followed in part is whole in the landing, or lost with it.
		setFollowedTurn(null);
		if (!landing) {
			endReconnectingTurn(CONNECTION_LOST_NOTE);
			return;
		}
		endReconnectingTurn(null);
		showWaitedLanding(chat, fetched, landing, key);
	}

	/**
	 * A followed answer ended (FollowedTurn): this window saved none of it and
	 * holds it only from its newest message on, so it reads the conversation
	 * until the landing, the whole answer, is there, and shows that. The
	 * server writes the landing as it settles the turn, just after the turn's
	 * end frame, so a read can come before it. Bound to the connection it
	 * followed on, the conversation and the turn it followed (by its turn id, as
	 * a message sent once it ended starts another).
	 */
	async function showFollowedLanding(ws: WebSocket | null, turnId: string): Promise<void> {
		const chat = persistentChatRef.current;
		if (!chat || !ws) return;
		const followedNow = () => (followedTurnRef.current?.turnId === turnId ? followedTurnRef.current : null);
		const stillFollowing = () => !unmountedRef.current && !personHasChanged() && wsRef.current === ws && followedNow() !== null && persistentChatRef.current?.agentId === chat.agentId && persistentChatRef.current.conversationId === chat.conversationId;
		for (let attempt = 0; stillFollowing(); attempt++) {
			const record = await fetchPersistentAgentThread(chat.agentId, chat.conversationId).catch(() => null);
			if (!stillFollowing()) return;
			if (record) {
				const fetched = threadRecordToLocalThread(record, chat.displayName);
				fetched.items = savedWithoutRetriedParts(chat, fetched.items);
				const { key, heldBeforeNext } = followedNow()!;
				const landing = waitedLandingIn(fetched.items, key);
				if (landing) {
					// What is still revealing is the followed answer's, unless a next answer runs: that one goes on as it is.
					if (heldBeforeNext === null) flushAssistantStream();
					setFollowedTurn(null);
					showWaitedLanding(chat, fetched, landing, key, heldBeforeNext);
					return;
				}
			}
			await new Promise((resolve) => window.setTimeout(resolve, Math.min(8000, 500 * 2 ** attempt)));
		}
	}

	/**
	 * How the turn this tab waited on, keyed `key`, landed in the saved copy:
	 * "whole", a turn without shared ids, as a `detached-*` item this tab
	 * never showed; "keyed", an item the server named for its key, marked
	 * landed; or null.
	 */
	function waitedLandingIn(saved: ChatItem[], key: string | null): "whole" | "keyed" | null {
		const shownIds = new Set(itemsRef.current.map((item) => item.id));
		if (saved.some((item) => typeof item.id === "string" && item.id.startsWith("detached-") && !shownIds.has(item.id))) return "whole";
		return key !== null && saved.some((item) => item.landed === true && keyOfId(item.id) === key) ? "keyed" : null;
	}

	/**
	 * Shows the saved copy the waited turn landed in (shownLanding). `heldBeforeNext`: a next answer began meanwhile, and the items this tab held then.
	 */
	function showWaitedLanding(chat: NonNullable<PersistentChatConfig>, fetched: PersistentAgentThread, landing: "whole" | "keyed", key: string | null, heldBeforeNext: ReadonlySet<string> | null = null): void {
		const removed = new Set(pendingRemovalsRef.current.all(chat.agentId, chat.conversationId));
		const items = shownLanding(fetched.items, itemsRef.current, removed, landing, key, heldBeforeNext);
		setItems(items);
		setPersistentThread({ ...fetched, items, state: "live" });
	}

	// --- Honest connection health -------------------------------------------
	// Every socket lifecycle event goes through here, and only this decides
	// whether the app is allowed to tell the user something is wrong.

	function applyConnectionHealth(action: ConnectionHealthAction) {
		const next = reduceConnectionHealth(connectionHealthRef.current, action);
		connectionHealthRef.current = next;
		setConnectionWarning(next.warn);
		if (connectionHealthTimerRef.current !== null) {
			window.clearTimeout(connectionHealthTimerRef.current);
			connectionHealthTimerRef.current = null;
		}
		// Failing attempts alone never cross the grace window; something has to
		// re-ask once it has elapsed, or a connection that dies and stays dead
		// between retries would never surface.
		const wait = msUntilWarn(next, action.now);
		if (wait !== null) {
			connectionHealthTimerRef.current = window.setTimeout(() => {
				connectionHealthTimerRef.current = null;
				applyConnectionHealth({ type: "tick", now: Date.now() });
			}, wait + 50);
		}
	}

	function noteConnectionOpen() {
		signInProbedRef.current = false;
		// A check still out when the connection came back finds nothing worth saying.
		signInProbeSeqRef.current += 1;
		setSessionEnded(false);
		applyConnectionHealth({ type: "opened", now: Date.now() });
	}

	/**
	 * An open socket proved itself: it carried a frame, or it simply lasted.
	 * Called on every inbound frame, so a connection with nothing left to prove
	 * costs nothing: a streaming turn must not run the reducer per delta.
	 */
	function noteConnectionSettled() {
		const health = connectionHealthRef.current;
		if (health.open && health.unhealthySince === null && health.failedAttempts === 0 && !health.warn) return;
		if (openDwellTimerRef.current !== null) {
			window.clearTimeout(openDwellTimerRef.current);
			openDwellTimerRef.current = null;
		}
		applyConnectionHealth({ type: "settled", now: Date.now() });
	}

	/**
	 * A socket closed. `deliberate` means we replaced it ourselves (entering or
	 * leaving a room, a resume, a rebind after a checkpoint) — the gap between
	 * the two sockets is navigation, not a fault, and must never accumulate
	 * toward a warning.
	 */
	function noteConnectionClosed(deliberate: boolean) {
		// On a shared server an ended sign-in is the likeliest cause of a first
		// failure outside a room, so it is asked about at once, not after the
		// warning's grace window. (A room's retry reads through apiFetch itself.)
		if (!deliberate && mayBeOnSharedServer() && !persistentChatRef.current && !signInProbedRef.current) {
			signInProbedRef.current = true;
			void askIfSignedIn();
		}
		applyConnectionHealth({ type: deliberate ? "swapped" : "attempt_failed", now: Date.now() });
	}

	function clearSocketTimers() {
		if (connectDeadlineTimerRef.current !== null) {
			window.clearTimeout(connectDeadlineTimerRef.current);
			connectDeadlineTimerRef.current = null;
		}
		if (openDwellTimerRef.current !== null) {
			window.clearTimeout(openDwellTimerRef.current);
			openDwellTimerRef.current = null;
		}
	}

	function endQuietSwap() {
		if (quietSwapTimerRef.current !== null) window.clearTimeout(quietSwapTimerRef.current);
		quietSwapTimerRef.current = null;
		setQuietSwap(false);
	}

	/**
	 * The server closed `closed` so the page comes back through the sign-in: one cheap question, which passes it, then a
	 * new socket for the same room, saying nothing. Only for the socket that closed, the room it was in and the same
	 * person; a page whose person is refused ends as any refused page does, and no answer hands over to the ladder.
	 */
	async function reconnectQuietly(closed: WebSocket, chat: PersistentChatConfig | null) {
		setQuietSwap(true);
		if (quietSwapTimerRef.current !== null) window.clearTimeout(quietSwapTimerRef.current);
		quietSwapTimerRef.current = window.setTimeout(endQuietSwap, 10_000);
		const answer = await refreshRemoteClientContext();
		const now = persistentChatRef.current;
		if (wsRef.current !== closed || unmountedRef.current || personHasChanged() || now?.agentId !== chat?.agentId || now?.conversationId !== chat?.conversationId || answer === "person changed") return endQuietSwap();
		if (answer === "no answer") {
			endQuietSwap();
			return chat ? scheduleRoomReconnect() : scheduleHomeReconnect();
		}
		keepConsultRef.current = true;
		setSessionVersion((v) => v + 1);
	}

	// --- Non-room socket retry ----------------------------------------------

	function cancelScheduledHomeReconnect() {
		if (homeReconnectTimerRef.current !== null) {
			window.clearTimeout(homeReconnectTimerRef.current);
			homeReconnectTimerRef.current = null;
		}
	}

	function scheduleHomeReconnect(delayMs?: number) {
		cancelScheduledHomeReconnect();
		if (unmountedRef.current || personHasChanged()) return;
		if (persistentChatRef.current) return; // the room ladder owns this socket
		// No attempt cap: outside a room there is no transcript to protect and
		// nothing for a manual affordance to hang off, so the app just keeps
		// quietly trying and the banner does the talking if it stays broken.
		const delay = delayMs ?? Math.min(15_000, 1000 * 2 ** homeReconnectAttemptRef.current);
		homeReconnectTimerRef.current = window.setTimeout(async () => {
			homeReconnectTimerRef.current = null;
			if (persistentChatRef.current) return;
			homeReconnectAttemptRef.current += 1;
			// On a shared server a refused socket tells the page nothing: the cheap question first, so a person
			// who changed ends the page instead of a rebuild being refused again on every try.
			if (mayBeOnSharedServer()) {
				const dropped = wsRef.current;
				const answer = await refreshRemoteClientContext();
				// The page or the app ended, or a room or a newer socket took over while the question was out.
				if (answer === "person changed" || unmountedRef.current || persistentChatRef.current || wsRef.current !== dropped) return;
				if (answer === "no answer") {
					// A try that got no answer failed as a refused rebuild would: the lost-connection line counts it.
					applyConnectionHealth({ type: "attempt_failed", now: Date.now() });
					scheduleHomeReconnect();
					return;
				}
			}
			// Outside a room a bare version bump IS the reconnect: the socket
			// carries no turn, no busy state and no transcript, so rebuilding it
			// is the whole of the work a room's programmatic Resume has to do.
			setSessionVersion((v) => v + 1);
		}, delay);
	}

	function cancelScheduledReconnect() {
		if (reconnectTimerRef.current !== null) {
			window.clearTimeout(reconnectTimerRef.current);
			reconnectTimerRef.current = null;
		}
	}

	function scheduleRoomReconnect(delayMs?: number) {
		cancelScheduledReconnect();
		if (unmountedRef.current || personHasChanged()) return;
		if (!persistentChatRef.current) {
			setRoomReconnect("idle");
			return;
		}
		// Without a time of its own it follows a failed connection.
		if (delayMs === undefined) setStopPutRight(false);
		if (reconnectStartedAtRef.current === null) reconnectStartedAtRef.current = Date.now();
		const sharedServer = knownRemoteClientContext()?.sharedServer === true;
		const outageMs = Date.now() - reconnectStartedAtRef.current;
		// On a shared server running out of attempts or time on a lost
		// connection does not end the trying.
		const gaveUp = !sharedServer && (reconnectAttemptRef.current >= RECONNECT_MAX_ATTEMPTS || outageMs >= RECONNECT_GIVE_UP_MS);
		// It goes on more slowly then: started again an hour later, the server is found without a press.
		setRoomReconnect(gaveUp ? "failed" : "reconnecting", true);
		// A phone's page nobody looks at comes back once it is looked at (onReconnectVisibility).
		if (putAway()) return;
		const climb = Math.min(RECONNECT_MAX_DELAY_MS, 1000 * 2 ** Math.min(reconnectAttemptRef.current, 10));
		// The early retries are spread too, plus or minus half: a server back after a short restart is not dialled by every room in step.
		const delay = delayMs ?? (sharedServer
			? outageMs >= RECONNECT_GIVE_UP_MS ? RECONNECT_SHARED_DELAY_MS + Math.random() * RECONNECT_SHARED_SPREAD_MS : climb * (0.5 + Math.random())
			: gaveUp ? RECONNECT_SLOW_DELAY_MS : comingBack() ? COMING_BACK_RETRY_MS : climb);
		reconnectTimerRef.current = window.setTimeout(() => {
			reconnectTimerRef.current = null;
			reconnectAttemptRef.current += 1;
			void reconnectPersistentRoom();
		}, delay);
	}

	// "Try now" + tab-becomes-visible: start a fresh attempt
	// cycle right away instead of waiting out a long backoff.
	function retryRoomReconnectNow() {
		reconnectAttemptRef.current = 0;
		reconnectStartedAtRef.current = null;
		scheduleRoomReconnect(0);
	}

	// The health re-check timer outlives individual sockets by design, so it is
	// the one thing the socket effect's cleanup cannot own. The ladders' timers
	// end here too, and the mark stops what arrives after the unmount.
	useEffect(() => {
		// A development remount (StrictMode) runs the cleanup and then mounts again.
		unmountedRef.current = false;
		return () => {
			unmountedRef.current = true;
			if (connectionHealthTimerRef.current !== null) window.clearTimeout(connectionHealthTimerRef.current);
			cancelScheduledHomeReconnect();
			cancelScheduledReconnect();
			if (quietSwapTimerRef.current !== null) window.clearTimeout(quietSwapTimerRef.current);
			clearSocketTimers();
		};
	}, []);

	async function reconnectPersistentRoom() {
		const chat = persistentChatRef.current;
		if (!chat) {
			setRoomReconnect("idle");
			return;
		}
		// The person may have switched or left the room, or the conversation, while a request ran.
		const stillThisRoom = () => persistentChatRef.current?.agentId === chat.agentId && persistentChatRef.current?.conversationId === chat.conversationId;
		try {
			// On a shared server a retry first asks the cheap question, and reads
			// the thread only once the server answers it: after a long stop,
			// every open room reading its whole thread as the server comes back
			// is the load that keeps it down.
			if (mayBeOnSharedServer()) {
				const answer = await refreshRemoteClientContext();
				// Another person is signed in: this page's data is not theirs, so nothing of it is read or saved.
				// Nor once the app is gone.
				if (answer === "person changed" || unmountedRef.current) return;
				// An attempt for a room the person has left says nothing about the room they are in.
				if (!stillThisRoom()) return;
				if (answer === "no answer") {
					scheduleRoomReconnect();
					return;
				}
			}
			const record = await fetchPersistentAgentThread(chat.agentId, chat.conversationId);
			if (unmountedRef.current || personHasChanged() || !stillThisRoom()) return;
			// The room may have moved on while this page was away: on a shared server another page's Remember or Forget, and
			// on the desktop a Delete conversation from another window, or one whose answer this page lost. It saves nothing
			// into the old conversation and follows the room, as `room_moved` does, the closed record saying whether it was a delete.
			const deleted = record.state === "closed" && record.closedReason === "memento";
			if (knownRemoteClientContext()?.sharedServer === true || deleted) {
				const roomNow = record.state === "closed" ? null : (await freshRoomStatus(chat.agentId))?.runtime.activeThreadId ?? null;
				if (unmountedRef.current || personHasChanged() || !stillThisRoom()) return;
				if (record.state === "closed" || (roomNow && roomNow !== chat.conversationId)) {
					followMovedRoom(roomNow ?? "", deleted);
					return;
				}
			}
			const fetched = threadRecordToLocalThread(record, chat.displayName);
			fetched.items = savedWithoutRetriedParts(chat, fetched.items);
			// The saved copy, with what only this tab holds: the debounced save
			// may not have reached the server before the drop, and another
			// window may have written while this tab was offline. The items this
			// tab removed on purpose stay out, whoever's copy still holds them.
			// A turn without shared ids that landed meanwhile (a `detached-*`
			// item this tab never saw) consolidated its partial answer into
			// that item: the saved copy wins whole, with its queue.
			const landing = waitedLandingIn(fetched.items, turnKeyRef.current);
			const fetchedHasNewLanding = landing === "whole";
			// What a delete in another window took stays out too: the saved copy no longer has it.
			const deletedIds = new Set<string>(Array.isArray(record.deleted) ? record.deleted : []);
			const removed = new Set([...pendingRemovalsRef.current.all(chat.agentId, chat.conversationId), ...deletedIds]);
			const savedQueue = readConsultHandoffQueue(record.pendingHandoffs);
			const landed = landing !== null;
			// The turn waited on, kept as this tab shows it (withShownTurn), unless a landing without shared ids replaced it whole.
			// A turn the room still answered without this tab is kept the same way: what this tab showed of it may be past the saved copy.
			const waitedKey = (turnLinkRef.current === "reconnecting" || turnLinkRef.current === "answering") && !fetchedHasNewLanding ? turnKeyRef.current : null;
			// It ended: what arrived but is still being revealed goes on screen first, so the merge below holds it. The wait
			// itself ends once this copy is saved, so a retry after a failed save still keeps this tab's copy.
			const ends = landed && turnLinkRef.current === "reconnecting";
			if (ends) flushAssistantStream();
			// This tab's copy, after that flush, less what only this tab held of a deleted answer (its thinking), which the saved copy can't name.
			dropThinkingOf(itemsRef.current, deletedIds);
			const held = new Set(itemsRef.current.map((item) => item.id));
			const local = withoutDeletedItems(itemsRef.current, deletedIds);
			const merged = fetchedHasNewLanding
				? { items: fetched.items.filter((item) => !removed.has(item.id)), queue: savedQueue }
				: reconnectedThread({ items: fetched.items, queue: savedQueue }, { items: local, queue: pendingHandoffsRef.current }, removed, (entry) => handoffCardByEntryRef.current.get(entry));
			// The newest turn's answer is back whole: its line saying the connection was lost goes, also after the room gave up.
			const newestTurn = merged.items.map((item) => item.kind).lastIndexOf("user");
			const ended = landed ? merged.items.filter((item, i) => !(i > newestTurn && isConnectionLostLine(item))) : merged.items;
			const items = withShownTurn(ended, local, waitedKey, !landed);
			const liveThread = { ...fetched, state: "live" as const, items };
			if (personHasChanged()) return;
			const shared = knownRemoteClientContext()?.sharedServer === true;
			// An answer this tab follows only from its newest message on is saved by its landing alone: until the
			// copy holds it, the merge shows unsaved, and the reconnect's replay or ready goes on from there.
			const followed = followedTurnRef.current;
			const followedLanded = followed !== null && waitedLandingIn(fetched.items, followed.key) !== null;
			const reply = followed === null || followedLanded ? await savePersistentAgentThread(liveThread, "active", "unknown", liveThread.items, shared ? queueForSave(chat) : merged.queue) : null;
			// The person may have changed, the app ended, or another room or conversation opened while the save was out: nothing goes on from it.
			if (unmountedRef.current || personHasChanged() || !stillThisRoom()) return;
			// On screen in the same step as the box is read, as a resume: a key typed before React drew it would be lost.
			flushSync(() => {
				if (followedLanded) setFollowedTurn(null);
				if (ends && turnLinkRef.current === "reconnecting") endReconnectingTurn(null);
				if (reply) {
					// What the room shows is the conversation as the server merged it.
					liveThread.items = threadRecordToLocalThread(reply, chat.displayName).items;
					// On a shared server the queue is the stored one the save answered with, which another page's message may have taken.
					if (shared) applyStoredTransfers(readConsultHandoffQueue(reply.pendingHandoffs), liveThread.items);
					else applyPendingHandoffs(merged.queue, deriveTrailingConsultIds(liveThread.items, merged.queue.length));
				} else applyPendingHandoffs(merged.queue, deriveTrailingConsultIds(liveThread.items, merged.queue.length));
				// resetLiveUiState clears the composer — carry a draft typed while
				// offline across the rebind.
				const draft = currentBox();
				resetLiveUiState(true, true);
				// The reset keeps Remember's dialog and the note typed in it, and stops its following: the room asks the
				// server again how its Remember stands (still reading, finished, or cut by a restart), so the dialog shows the truth.
				checkpointProposalAbortRef.current?.abort();
				checkpointProposalAbortRef.current = null;
				setRememberLookupNonce((n) => n + 1);
				if (boxHolds(draft)) setComposerPrefill(draft);
				setItems((now) => withLinesSince(liveThread.items, now, held));
				catchUpEarlier();
				setPersistentThread(liveThread);
				setPersistentChat({ agentId: liveThread.agentId, displayName: liveThread.displayName, conversationId: liveThread.conversationId, model: liveThread.model });
				setCurrentModel(liveThread.model);
				keepConsultRef.current = true;
				setSessionVersion((v) => v + 1);
			});
			// Still "reconnecting": the new socket's ready frame is the true end
			// of the cycle (the room lock can still bounce this session).
		} catch (e) {
			// A late failure belongs to the room that asked: if the person has gone to another room, its own ladder is the one that runs.
			if (personHasChanged() || !stillThisRoom()) return;
			if (!stopOnRoomRefusal(chat.agentId, e)) scheduleRoomReconnect();
		}
	}

	useEffect(() => {
		// The one place a socket is made: once another person is signed in, none is, whoever asks.
		if (personHasChanged()) return;
		// Replacing a socket: the old one's timers die with it, the gating flag
		// tells the truth from this instant (nothing is open), and the chrome is
		// covered for the swap so it does not narrate it. A room trying again
		// after a lost connection is not swapping: its retries are the reconnect
		// ladder's to tell.
		const replacing = wsRef.current !== null;
		clearSocketTimers();
		try { wsRef.current?.close(); } catch {}
		if (replacing) {
			setSocketUp(false);
			if (roomReconnectStateRef.current === "idle") setSocketSwapping(true);
		}
		suppressReconnectRef.current = false;
		setCatchingUp(!!persistentChat);
		// Catch-up drain is per-connection state: a socket that died between
		// turn_reattach and its replay_done marker must not leave the NEXT
		// connection's live tokens rendering instantly.
		reattachReplayDrainRef.current = false;
		reattachStartedAtRef.current = null;
		if (!persistentChat) {
			// Not in a room (or just left one): no reconnect business.
			cancelScheduledReconnect();
			reconnectAttemptRef.current = 0;
			reconnectStartedAtRef.current = null;
			if (roomReconnectStateRef.current !== "idle") setRoomReconnect("idle");
			roomWaitsOnChoiceRef.current = false;
		} else {
			// Inside a room the room ladder owns the socket; a pending non-room
			// retry must not fire a version bump into it.
			cancelScheduledHomeReconnect();
			homeReconnectAttemptRef.current = 0;
		}

		// Between two rooms Home's own connection would be made only to be dropped: the next room makes its own, and a
		// move that ends with no room open makes Home's (settleMove).
		if (!persistentChat && passingHomeRef.current) {
			wsRef.current = null;
			setSocketUp(false);
			setSocketSwapping(true);
			return;
		}

		// A call went on with this room while another was open: its connection closes first.
		const callClears = persistentChat ? voice.feed.clears() : null;
		if (callClears) {
			wsRef.current = null;
			setSocketUp(false);
			setSocketSwapping(true);
			let stale = false;
			void callClears.then(() => { if (!stale) setSessionVersion((v) => v + 1); });
			return () => { stale = true; };
		}

		// In dev (Vite on :5173) connect directly to the web server (:8787)
		// instead of going through the Vite WS proxy — the proxy works but
		// Safari logs a spurious "closed before connection established" error
		// on the initial upgrade. In prod (UI served by the web server itself)
		// `location.host` already points at the right port.
		const wsHost = location.port === "5173" ? "localhost:8787" : location.host;
		const wsParams = new URLSearchParams({ conversationId });
		if (persistentChat) {
			wsParams.set("persistentAgentId", persistentChat.agentId);
			wsParams.set("modelProvider", persistentChat.model.provider);
			wsParams.set("model", persistentChat.model.model);
			// This client understands turn_reattach (supersede,
			// replay, restored prompt). The server only adopts a cooking turn
			// onto connections that declare it; older bundles keep the
			// room_cooking bounce they understand.
			wsParams.set("reattach", "1");
			// It also follows an answer past the replay limit, from its newest
			// message on (FollowedTurn), where an older bundle gets the
			// room_cooking bounce.
			wsParams.set("follow", "1");
			// Only a page in view clears the conversation's "Answer ready" mark
			// as it binds; one that comes into view later says so on the socket.
			if (document.visibilityState === "visible") wsParams.set("visible", "1");
		}
		// Scheme follows the page: https (remote mode's TLS stage) needs wss,
		// plain http (loopback and the tunnel's http stage) keeps ws.
		const wsScheme = location.protocol === "https:" ? "wss" : "ws";
		const ws = filesFirst(new WebSocket(`${wsScheme}://${wsHost}/ws?${wsParams.toString()}`, pagePersonProtocols()));
		wsRef.current = ws;
		wsRoomRef.current = persistentChat?.agentId ?? null;
		setWaitingNotes([]);
		roomAskRepliesRef.current.closed();
		roomAskRepliesRef.current = roomAskReplies((frame) => {
			// A line under a yes is drawn from the saved conversation, before this connection opens: a press then goes once it does.
			if (ws.readyState === WebSocket.CONNECTING) {
				ws.addEventListener("open", () => ws.send(JSON.stringify(frame)), { once: true });
				return true;
			}
			if (ws.readyState !== WebSocket.OPEN) return false;
			ws.send(JSON.stringify(frame));
			return true;
		});
		const sayConversationSeen = () => {
			if (persistentChat && document.visibilityState === "visible" && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "conversation_seen", ...(newestNoteShownRef.current ? { upTo: newestNoteShownRef.current } : {}) }));
		};
		effortAnswersOwedRef.current = 0;
		// The server said it is stopping (server_stopping), on this connection only: the next one, after the restart, starts clean.
		let serverStopping = false;
		// A question asked on an earlier connection was declined when that one closed.
		liveApprovalIdsRef.current = new Set();
		setLiveApprovalIds(new Set());
		settlePress(null);
		// Open here, the room opening again after its answer landed, or any new room socket takes the room back: this window saves again.
		if (!savesConversation(turnLinkRef.current)) setTurnLink("live");
		// A reconnect's replay is drawn in one paint: the frames from
		// turn_reattach to turn_reattach_replay_done (the server sends them in
		// one go) are held and then applied in one pass, so the turn's old
		// items are never gone for a frame before the replayed ones are drawn.
		// A replay cut off before its marker is never applied: what is on screen
		// stays, and the next connection replays the turn again from its start.
		let heldReplay: any[] | null = null;
		// The socket whose replay is held: its close drops what it held.
		let replaySocket: WebSocket | null = null;
		// The last turn frame applied (seq counts up from 1 per turn): a frame seen before is dropped.
		let lastTurnSeq = 0;
		// A port that accepts TCP and never finishes the upgrade leaves this
		// socket in CONNECTING with no event ever coming: no failure, no retry,
		// no warning, and a UI that looks usable. Closing it on the deadline
		// turns that silence into an ordinary failed attempt, and the close
		// handler below does the rest exactly as if the server had refused.
		connectDeadlineTimerRef.current = window.setTimeout(() => {
			connectDeadlineTimerRef.current = null;
			if (wsRef.current !== ws || ws.readyState !== WebSocket.CONNECTING) return;
			try { ws.close(); } catch {}
		}, CONNECT_DEADLINE_MS);
		ws.onopen = () => {
			if (wsRef.current !== ws) return;
			// Before anything else this page sends: a Stop or a Remove of another room's answer pressed while it was down.
			const openChat = persistentChatRef.current;
			if (openChat) {
				const stop = consultStopsRef.current.get(conversationKey(openChat));
				if (stop) ws.send(JSON.stringify({ type: "consult_abort", consultId: stop }));
				for (const consultId of consultRemovesRef.current.get(conversationKey(openChat)) ?? []) ws.send(JSON.stringify({ type: "consult_remove", consultId }));
			}
			if (connectDeadlineTimerRef.current !== null) {
				window.clearTimeout(connectDeadlineTimerRef.current);
				connectDeadlineTimerRef.current = null;
			}
			setSocketSwapping(false);
			setSocketUp(true);
			setSocketFor(connectionKey);
			noteConnectionOpen();
			// Came into view while connecting: the URL said hidden.
			// Where rooms give notes it is said in any case, as the URL's "visible" tells the server nothing of a
			// Mentioned mark: a page in view clears it also when the note that set it is no longer there to show.
			if (!wsParams.has("visible") || newestNoteShownRef.current || noteBoxDef() !== null) sayConversationSeen();
			// Reaching OPEN is not yet a recovery: a server can accept and drop
			// in the same breath, forever. The first frame settles it, and this
			// timer settles a connection that is merely quiet.
			if (openDwellTimerRef.current !== null) window.clearTimeout(openDwellTimerRef.current);
			openDwellTimerRef.current = window.setTimeout(() => {
				openDwellTimerRef.current = null;
				if (wsRef.current === ws && ws.readyState === WebSocket.OPEN) noteConnectionSettled();
			}, OPEN_DWELL_MS);
			if (!persistentChatRef.current) {
				// The non-room ladder has done its job; reset it for the next
				// outage rather than carrying this one's delay forward. Home has no ready: open ends a quiet swap.
				endQuietSwap();
				homeReconnectAttemptRef.current = 0;
				cancelScheduledHomeReconnect();
				// Coming back from an outage, the room list on screen may have
				// been stale for as long as the outage lasted.
				if (connectionHealthRef.current.unhealthySince !== null) refreshPersistentAgentStatus();
			}
			// Coming back from an outage, in a room or not, a line saying the
			// service could not be reached is no longer true, and what failed
			// meanwhile is asked for again (Home, an open Settings tab, the
			// profile and sign-in status that AI setup shows).
			if (connectionHealthRef.current.unhealthySince !== null) {
				void refreshRemoteClientContext();
				setServiceBack((n) => n + 1);
				setPersistentResumeError(withoutServiceLine);
				refreshSetupStatusRef.current();
			}
		};
		ws.onclose = (event) => {
			if (wsRef.current === ws) clearSocketTimers();
			// A socket we replaced ourselves is not news: once wsRef points at its
			// successor, the successor's own events are the truth about the
			// connection. Letting a stale socket write `connected = false` was the
			// flash of "offline" on every room enter, room leave, resume and
			// checkpoint rebind.
			const stale = wsRef.current !== ws;
			const deliberate = stale || suppressReconnectRef.current;
			// Asked to come back quietly, between answers: a swap, not a loss.
			const quietly = !deliberate && event.code === RECONNECT_QUIETLY_CLOSE_CODE && !busyRef.current && !turnCancellingRef.current;
			noteConnectionClosed(deliberate || quietly);
			if (stale) return;
			setStatusesBeforeLoss(persistentAgentStatusesRef.current);
			// Closed to make way for the next socket, its close can land before
			// wsRef points there: the chrome stays as it is, for the effect that
			// makes that socket to cover the swap.
			if (!closedForNextRef.current.has(ws)) {
				// A replacement that failed is a loss like any other: from here the chrome says so.
				setSocketSwapping(false);
				if (!quietly) endQuietSwap();
				setSocketUp(false);
			}
			roomAskRepliesRef.current.closed();
			setCatchingUp(false);
			// A Try again still waiting for its answer dies with the connection, as does one waiting for the connection.
			continuedLineRef.current = null;
			setTryAgainWaiting(null);
			liveApprovalIdsRef.current = new Set();
			setLiveApprovalIds(new Set());
			settlePress(null);
			reattachReplayDrainRef.current = false;
			// Auto-reconnect only unexpected drops of the CURRENT room socket:
			// deliberate closes arm suppressReconnectRef, and a socket that was
			// already replaced must not fight its replacement.
			const droppedChat = persistentChatRef.current;
			if (suppressReconnectRef.current) return;
			if (quietly) return void reconnectQuietly(ws, droppedChat);
			if (!droppedChat) {
				// Outside a room, keep the socket alive on its own ladder rather
				// than leaving it dead until a page reload.
				scheduleHomeReconnect();
				return;
			}
			// The retry dies with the connection: its note goes, so it never stands beside "the connection was lost".
			clearTransientStreamNotes();
			// A replay cut off here is not drawn half: the next connection sends it whole.
			if (replaySocket === ws) heldReplay = null;
			reattachReplayDrainRef.current = false;
			// A stop under way, or the server stopping: the turn really ends with
			// this connection, so the bubble says so and the room is unstuck. The
			// debounced persist writes the note whenever the server is reachable.
			// An answer that ended whole while the server stopped (its end carried no stoppedByServer) lost nothing: its reveal goes on, unmarked.
			const answerEndedInStop = serverStopping && !busyRef.current && !turnCancellingRef.current && !turnCutByStopRef.current;
			// A finished answer whose last words are still appearing lost nothing either: its reveal goes on.
			const onlyRevealing = !busyRef.current && !turnCancellingRef.current;
			if (!serverStopping && busyRef.current && !turnCancellingRef.current) {
				// A blip: the server keeps the turn running when the page drops,
				// and the reconnect replays it. Nothing was cut, so nothing is said
				// or saved: what arrived goes on appearing at the normal pace, and
				// once the loss lasts one quiet line says that it can't be seen
				// whether the answer still runs. The replay picks up from what is
				// on screen then (turn_reattach), however long that took.
				setTurnLink("reconnecting");
			} else if (!answerEndedInStop && !onlyRevealing) {
				markCurrentAssistantInterrupted(turnInterruptedNoteRef.current ?? CONNECTION_LOST_NOTE);
				setBusy(false);
				busyRef.current = false;
				setTurnCancelling(false);
				turnCancellingRef.current = false;
				setTurnInterruptedNote(null);
				turnInterruptedNoteRef.current = null;
				// Push the note to the thread file now (best effort — the server may
				// be the thing that just died) so the reconnect's thread refetch
				// can't race the debounced persist and resurrect an unmarked bubble.
				if (savesNow()) void savePersistentAgentThread(droppedChat, "active", "unknown", itemsRef.current, queueForSave(droppedChat)).catch(() => {});
			}
			scheduleRoomReconnect();
		};
		// An error on a socket that is already being replaced says nothing about
		// the live one, and a failed connect always follows with a close, which
		// is where the health accounting lives.
		ws.onerror = () => { if (wsRef.current === ws) setSocketUp(false); };

		function caughtUp() {
			if (wsRef.current !== ws) return;
			caughtUpHere();
			voice.feed.ready();
		}
		function applyHeldReplay() {
			const held = heldReplay;
			heldReplay = null;
			// A replaced socket's replay belongs to the room it was for.
			if (held && wsRef.current === ws) for (const frame of held) handleFrame(frame);
		}
		ws.onmessage = (raw) => {
			// A frame is the strongest possible proof the connection is real, so
			// it settles the health run without waiting out the dwell timer.
			if (wsRef.current === ws) noteConnectionSettled();
			const msg = JSON.parse(raw.data);
			readQuotesIn(msg);
			if (msg.type === "turn_reattach" && wsRef.current === ws) {
				heldReplay = [msg];
				replaySocket = ws;
				return;
			}
			if (heldReplay && replaySocket === ws) {
				heldReplay.push(msg);
				if (msg.type === "turn_reattach_replay_done") applyHeldReplay();
				return;
			}
			handleFrame(msg);
		};
		/** How this connection's room is read again for an answer the page missed (missed-turn.ts). */
		const readsAgain = (chat: NonNullable<PersistentChatConfig>) => ({
			shown: () => itemsRef.current,
			read: async () => {
				const record = await fetchPersistentAgentThread(chat.agentId, chat.conversationId);
				return { items: savedWithoutRetriedParts(chat, loadedThreadItems(record.items)), deleted: [...pendingRemovalsRef.current.all(chat.agentId, chat.conversationId), ...(Array.isArray(record.deleted) ? record.deleted : [])] };
			},
			still: () => !unmountedRef.current && !personHasChanged() && wsRef.current === ws && persistentChatRef.current?.conversationId === chat.conversationId,
			change: (update: (shown: ChatItem[]) => ChatItem[]) => { itemsRef.current = update(itemsRef.current); setItems(update); },
		});
		function handleFrame(msg: any) {
			if (msg.type === "turn_reattach") lastTurnSeq = 0;
			if (typeof msg.seq === "number") {
				if (msg.seq !== 1 && msg.seq <= lastTurnSeq) return;
				lastTurnSeq = msg.seq;
				voice.feed.seq = msg.seq;
			}
			// The server is stopping: it declines every open question, so from here no card takes a click.
			// Read before ready too, since a connection still opening when the stop began gets it first.
			if (msg.type === "server_stopping") {
				serverStopping = true;
				if (wsRef.current === ws) {
					liveApprovalIdsRef.current = new Set();
					setLiveApprovalIds(new Set());
					settlePress(null);
				}
				return;
			}
			if (msg.type === "ready") {
				// The ready frame is the true end of a reconnect cycle: the room
				// lock accepted this session. Only the live socket touches the UI:
				// a late ready from a replaced socket must not reset its
				// successor's reconnect ladder.
				if (wsRef.current !== ws) return;
				setRoomReadyCount((count) => count + 1);
				setReadyRoom(persistentSocketKey);
				roomNotesMissed();
				cancelScheduledReconnect();
				endQuietSwap();
				setSignedOut(null);
				setRoomModelNotOffered(false);
				setStopPutRight(false);
				setMessagesWait(msg.takesMessages === false);
				setBeside(msg.beside);
				reconnectAttemptRef.current = 0;
				reconnectStartedAtRef.current = null;
				// No replay follows this ready: the turn waited on is over.
				if (turnLinkRef.current === "reconnecting" && persistentChatRef.current && msg.reattaching !== true) void endReconnectingTurnWithoutReplay(persistentChatRef.current.agentId, ws);
				// Nor does one for an answer this window holds only in part (its Stop went as the connection failed): its landing is read.
				else if (followedTurnRef.current && msg.reattaching !== true) void showFollowedLanding(ws, followedTurnRef.current.turnId);
				if (msg.reattaching !== true) caughtUpHere();
				const lossTold = lossToldRef.current;
				lossToldRef.current = false;
				if (roomReconnectStateRef.current !== "idle") {
					setRoomReconnect("idle");
					// A loss that was over before the page spoke of it has no end to tell.
					if (lossTold && !roomWaitsOnChoiceRef.current && !afterTaskRef.current) setReconnectedNotice(Date.now());
				}
				afterTaskRef.current = false;
				roomWaitsOnChoiceRef.current = false;
				if (msg.model?.label) setCurrentModelFromName({ model: msg.model.model, modelLabel: String(msg.model.label), provider: msg.model.provider });
				// The server binds on its own model (the saved lock, or the room's
				// pick for an empty conversation); the room's model follows it.
				if (msg.model?.provider && msg.model?.model) setPersistentChat((chat) => chat && (chat.model.provider !== msg.model.provider || chat.model.model !== msg.model.model) ? { ...chat, model: { provider: msg.model.provider, model: msg.model.model, label: String(msg.model.label ?? msg.model.model) } } : chat);
				setContextHealth(msg.contextHealth ?? null);
				setRoomEffort(readEffortPayload(msg.effort));
				// A level picked while the socket was down waits here, not in the
				// void: the room is bound now, so the choice can finally travel.
				// Sent after the server's own level has been applied, so this
				// overrides it rather than being overwritten by it.
				flushPendingEffort(ws);
				// On a shared server the conversation comes with ready, as the server holds it: an answer that settled
				// between this page's read and its join shows whole, with what only this page holds.
				const readyChat = persistentChatRef.current;
				if (Array.isArray(msg.items) && readyChat && msg.conversationId === readyChat.conversationId) {
					const removed = new Set(pendingRemovalsRef.current.all(readyChat.agentId, readyChat.conversationId));
					const stored = loadedThreadItems(msg.items);
					settleConsultRemoves(readyChat, (consultId) => !stored.some((item) => item.id === consultItemId(consultId)));
					const joined = reconnectedThread({ items: stored, queue: [] }, { items: itemsRef.current, queue: [] }, removed, () => undefined).items;
					itemsRef.current = joined;
					setItems(joined);
				}
				// The pending transfers likewise: another page's message may have taken them since this page read them.
				if (Array.isArray(msg.pendingTransfers) && readyChat && msg.conversationId === readyChat.conversationId) {
					// On the desktop, with the answers the server joined: one that joined after this page's Stop says so.
					const joined = Array.isArray(msg.joined) ? loadedThreadItems(msg.joined) : [];
					showJoinedConsults(joined, readConsultHandoffQueue(msg.pendingTransfers));
					const stop = consultStopsRef.current.get(conversationKey(readyChat));
					const held = msg.consult as { consultId?: unknown; phase?: unknown } | null | undefined;
					if (stop && !(held?.consultId === stop && held.phase === "streaming")) consultEndedHere(stop, joined.some((item) => item.kind === "consult" && item.consultId === stop));
				}
				// An answer that ended between this page's read and this ready is on neither: it is read again (a shared server's ready brings it).
				if (readyChat && msg.conversationId === readyChat.conversationId && msg.reattaching !== true && !Array.isArray(msg.items) && turnLinkRef.current !== "reconnecting" && !followedTurnRef.current) void readMissedTurn({ taken: msg.taken, withdrawn: msg.withdrawn, ...readsAgain(readyChat) }).finally(voice.feed.ready);
				else if (msg.reattaching !== true) voice.feed.ready();
				const settled = settleReady(ws, msg, readyChat, editLineMessage);
				if (readyChat && msg.conversationId === readyChat.conversationId) tellForgottenWords(ws, readyChat.agentId, settled.forgotten, msg.forgetNotice);
				if (readyChat && msg.conversationId === readyChat.conversationId) sayHeldCauses(msg.held);
				setEditBlockedId(typeof msg.notEditable === "string" ? msg.notEditable : null);
				showHeldConsult(ws, msg.consult);
				return;
			}
			if (msg.type === "edit_applied") {
				const line = msg.line && typeof msg.line.id === "string" && typeof msg.line.text === "string" ? { id: msg.line.id, text: msg.line.text } : null;
				applySentEdit(String(msg.replaces ?? ""), line);
				return;
			}
			// The room refused a message before handling it, such as an edit sent the moment before this person's role changed.
			if (msg.type === "frame_refused" && msg.refused === "prompt") {
				if (wsRef.current === ws && typeof msg.id === "string" && typeof msg.message === "string") refusePrompt(msg.id, msg.message);
				return;
			}
			// A Stop the room refused, such as one pressed the moment before this person's role changed: the answer runs on.
			if (msg.type === "frame_refused" && msg.refused === "abort") {
				if (wsRef.current === ws) refuseStop(typeof msg.message === "string" ? msg.message : "");
				return;
			}
			if (msg.type === "edit_refused") {
				refuseSentEdit(String(msg.replaces ?? ""), msg.reason === "shared");
				// Shared since the page last read the room: the room's row says so from now on.
				if (msg.reason === "shared") void refreshPersistentAgentStatus();
				// A message held from another window moved the conversation on: it shows now, as it would once the room opens again.
				// Only the ones this page lacks: a message it sent meanwhile keeps its own way.
				if (wsRef.current === ws) dispatchOutgoing({ type: "held", messages: readMessageList(msg.held).filter((message) => !outgoingRef.current.some((known) => known.id === message.id)) });
				return;
			}
			if (msg.type === "steer_waiting" || msg.type === "steer_cut" || msg.type === "steer_refused") {
				if (wsRef.current === ws) steerRouted(msg.type, String(msg.id ?? ""), msg.quiet === true, readAsker(msg.answering), typeof msg.reason === "string" ? msg.reason : undefined, typeof msg.message === "string" ? msg.message : undefined);
				return;
			}
			if (msg.type === "steer_withdrawn") {
				if (wsRef.current === ws) steerWithdrawn(String(msg.id ?? ""), msg.edit === true);
				return;
			}
			if (msg.type === "steer_withdraw_refused") {
				// The room takes it in: no Edit is waiting on it any more.
				if (wsRef.current === ws) editNotAsked(String(msg.id ?? ""));
				return;
			}
			if (msg.type === "steer_taken") {
				if (wsRef.current === ws) takeSteerIn(String(msg.id ?? ""), String(msg.text ?? ""), msg.afterAnswer === true);
				return;
			}
			if (msg.type === "message_senders") {
				if (wsRef.current === ws) showSenders(readMessageSenders(msg.senders));
				return;
			}
			if (msg.type === "steer_returned") {
				if (wsRef.current === ws) steersReturned(readMessageList(msg.messages), msg.held === true);
				return;
			}
			// A failed question is its sender's not-sent message now (`held`), or back in the room's line: every page takes it out
			// of the conversation, and its held copy comes with the held list.
			// A not-sent message was sent again: the line that said where it was leaves the conversation.
			if (msg.type === "lines_gone") {
				if (wsRef.current !== ws || !Array.isArray(msg.ids)) return;
				const ids = new Set(msg.ids.filter((id: unknown): id is string => typeof id === "string"));
				const drop = (items: ChatItem[]) => items.filter((item) => !(item.kind === "system" && ids.has(item.id)));
				itemsRef.current = drop(itemsRef.current);
				setItems(drop);
				return;
			}
			// Sent in place of several waiting messages, one of which another window had sent already: these words went.
			if (msg.type === "prompt_words") {
				if (wsRef.current !== ws || typeof msg.id !== "string" || typeof msg.text !== "string") return;
				const put = (items: ChatItem[]) => items.map((item) => (item.kind === "user" && item.id === msg.id ? { ...item, text: msg.text } : item));
				itemsRef.current = put(itemsRef.current);
				setItems(put);
				return;
			}
			if (msg.type === "returned_prompt_outcome") {
				if (wsRef.current !== ws || msg.kept === true || typeof msg.id !== "string") return;
				sendTaken(msg.id);
				// Held for its sender, it comes in the list that follows at once: it leaves the conversation in the same picture.
				if (msg.held === true && !outgoingRef.current.some((message) => message.from === msg.id)) {
					returnedQuestionRef.current = msg.id;
					window.setTimeout(() => { if (wsRef.current === ws) takeAwayHeldQuestion(); }, 1000);
				} else takeAwayReturnedQuestion(msg.id, msg.held === true);
				return;
			}
			// The room's waiting line changed: a message joined, was edited or withdrawn, or its turn began.
			if (msg.type === "line") {
				if (wsRef.current === ws) showLine(readLineMessages(msg.entries));
				return;
			}
			// The line holds this page's message now: the line draws it from here. One sent as the room's next message, before
			// this page knew another person's answer had begun, leaves the conversation's end too: it is the line's until its
			// turn. Never named removed in a save: once its turn lands it is this person's message.
			if (msg.type === "line_joined") {
				if (wsRef.current !== ws || typeof msg.id !== "string") return;
				lineJoined(msg.id);
				return;
			}
			if (msg.type === "line_refused") {
				if (wsRef.current === ws && typeof msg.id === "string") lineRefused(msg.id, lineRefusalWords(msg.reason));
				return;
			}
			// Another page held, sent, edited or dropped a held message: this page lists the room's held messages.
			if (msg.type === "held_changed") {
				if (wsRef.current === ws) {
					heldChanged(msg.held, msg.unheld);
					takeAwayHeldQuestion();
					sayHeldCauses(msg.held);
				}
				return;
			}
			// A scheduled answer landed in the conversation this page shows: a page in front has seen it.
			if (msg.type === "scheduled_landed") {
				if (wsRef.current === ws && msg.conversationId === persistentChatRef.current?.conversationId) sayConversationSeen();
				return;
			}
			if (msg.type === "room_gone") {
				if (wsRef.current === ws && (msg.how === "archived" || msg.how === "deleted")) leaveGoneRoom(msg.how);
				return;
			}
			if (msg.type === "room_moved") {
				if (wsRef.current === ws && typeof msg.conversationId === "string") followMovedRoom(msg.conversationId, msg.forgot === true);
				return;
			}
			// The room's memory changed elsewhere (a Forget on a note): every screen showing it reads it again.
			if (msg.type === "memory_changed") {
				if (wsRef.current === ws && typeof msg.agentId === "string") memoryChangedElsewhere(msg.agentId);
				// Learning moved too, where a message or another window asked for it.
				if (wsRef.current === ws && msg.agentId === persistentChatRef.current?.agentId) setMemorySwitchReads((n) => n + 1);
				return;
			}
			// The room's pending transfers changed on the server (a page's save, or a message that took them): this page holds the same.
			if (msg.type === "pending_transfers") {
				if (wsRef.current !== ws) return;
				applyStoredTransfers(readConsultHandoffQueue(msg.blocks));
				return;
			}
			// A gateway's bare "not found": once its model list said why, the newest such line says it.
			if (msg.type === "gateway_not_found") {
				const model = typeof msg.model?.provider === "string" ? { provider: String(msg.model.provider), model: String(msg.model.model ?? "") } : undefined;
				if (isGatewayFind(msg.find) && model) {
					setItems((s) => {
						let at = s.length - 1;
						while (at >= 0 && !(s[at]!.kind === "system" && (s[at] as { failure?: unknown }).failure === "gateway-not-found")) at--;
						return at < 0 ? s : s.map((item, index) => (index === at ? lineWithGatewayFind(item, msg.find, model) : item));
					});
				}
				return;
			}
			if (msg.type === "model_switched") {
				setTurnSignedOut(null);
				// The conversation continues on another model: the server rebound the
				// session. The room's model, the chip, the effort dial and the socket's
				// model follow, and one quiet line marks the place in the transcript
				// (a display line only, never part of what the model reads).
				if (wsRef.current !== ws) return;
				if (msg.model?.label) setCurrentModelFromName({ model: msg.model.model, modelLabel: String(msg.model.label), provider: msg.model.provider });
				if (msg.model?.provider && msg.model?.model) setPersistentChat((chat) => chat && (chat.model.provider !== msg.model.provider || chat.model.model !== msg.model.model) ? { ...chat, model: { provider: msg.model.provider, model: msg.model.model, label: String(msg.model.label ?? msg.model.model) } } : chat);
				setContextHealth(msg.contextHealth ?? null);
				setRoomEffort(readEffortPayload(msg.effort));
				const noticeText = typeof msg.notice?.text === "string" ? msg.notice.text : "";
				const noticeId = typeof msg.notice?.id === "string" && msg.notice.id ? msg.notice.id : nid();
				// A switch right after another took the place of its line: the page drops it too, so its next save does not write it back.
				const replaces = typeof msg.notice?.replaces === "string" ? msg.notice.replaces : null;
				if (noticeText) setItems((s) => withSwitchLine(s, { id: noticeId, text: noticeText, ...(replaces ? { replaces } : {}) }));
				return;
			}
			if (msg.type === "room_change_line") {
				// Someone added, removed or gone, a note, or a learn: the server's line, in this page's person's words, at the
				// conversation's end or right after the item the frame names; a line this page has already is replaced in
				// place (a proposal decided, a learn undone).
				if (wsRef.current !== ws) return;
				const lines = roomLinesOf(msg.items);
				if (lines.length) setItems((s) => withRoomLines(s, lines, msg.after));
				// A note placed after the answer: the same id as the one shown waiting, which it replaces.
				if (lines.length) setWaitingNotes((waiting) => waiting.filter((line) => !lines.some((placed) => placed.id === line.id)));
				// Who else is in the room decides whether a message can be edited: the room's row is read again.
				void refreshPersistentAgentStatus();
				return;
			}
			// The notes waiting for the running answer's end, all of them each time; none once they are placed.
			if (msg.type === "notes_waiting") {
				if (wsRef.current !== ws) return;
				setWaitingNotes(roomLinesOf(msg.items));
				return;
			}
			// The chat went on in another window: it shows before the message this window just sent.
			if (msg.type === "chat_went_on") {
				const chat = persistentChatRef.current;
				if (wsRef.current !== ws || !chat || msg.conversationId !== chat.conversationId || !Array.isArray(msg.items)) return;
				// What an edit or a delete in the other window took is gone here too, and so is what this page deleted: the frame may
				// have been read before the delete.
				const deletedHere = pageDeletesRef.current.filter((each) => each.holder === `${chat.agentId}\0${chat.conversationId}`).flatMap((each) => [...each.ids]);
				const removed = new Set([...pendingRemovalsRef.current.all(chat.agentId, chat.conversationId), ...(Array.isArray(msg.editedAway) ? msg.editedAway : []), ...(Array.isArray(msg.deleted) ? msg.deleted : []), ...deletedHere]);
				// A question this page only watched is over with the answer; how it was answered comes with the other screen's own save.
				const watched = besideRef.current;
				const saved = knownRemoteClientContext()?.sharedServer ? loadedThreadItems(msg.items) : withoutEndedAsks(loadedThreadItems(msg.items));
				const before = typeof msg.before === "string" ? msg.before : undefined;
				const caughtUp = (shown: ChatItem[]) => caughtUpThread(saved, watched ? shown.filter((item) => item.kind !== "approval" || !answersHere(item)) : shown, removed, before);
				itemsRef.current = caughtUp(itemsRef.current);
				setItems(caughtUp);
				// The answer may have made files.
				void refreshRoomFiles();
				return;
			}
			// A long job's report saved, a file added or renamed: here or on the person's other screen.
			if (msg.type === "files_changed") {
				if (wsRef.current === ws) void refreshRoomFiles();
				return;
			}
			// The room's AI named it: the name and the door change wherever they stand, and its folder went along.
			if (msg.type === "room_renamed") {
				if (wsRef.current !== ws) return;
				void refreshPersistentAgentStatus();
				void refreshRoomFiles();
				setRoomSettingsChanged((changes) => changes + 1);
				// A look into the folder just as it moved found nothing there, and a file's card would go on calling it gone.
				if (persistentChatRef.current) folderFilesChanged(persistentChatRef.current.agentId);
				return;
			}
			// "Work here": the page names the folder from the press on, also where a window missed it.
			if (msg.type === "room_works_there") {
				const chat = persistentChatRef.current;
				if (wsRef.current !== ws || !chat || typeof msg.folder !== "string") return;
				const { folder, stays } = msg as unknown as { folder: string; stays?: true };
				if (stays) return showFolderNotice({ text: t("{folder} can’t be used any more.", { folder }), sub: "The room works where it did before.", failed: true });
				setRoomSettingsChanged((changes) => changes + 1);
				return;
			}
			// A delete in any window of the room, this one included: what it took leaves this window at once.
			if (msg.type === "messages_deleted") {
				const chat = persistentChatRef.current;
				if (wsRef.current !== ws || !chat || msg.conversationId !== chat.conversationId || !msg.removedFrom || typeof msg.removedFrom !== "object") return;
				const removed = Object.fromEntries(Object.entries(msg.removedFrom as Record<string, unknown>).map(([holder, ids]) => [holder, Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : []]));
				dropDeleted(chat.agentId, chat.conversationId, removed);
				return;
			}
			if (msg.type === "room_takes_messages") {
				if (wsRef.current === ws) setMessagesWait(msg.now === false);
				return;
			}
			// Stop was pressed on another of the person's screens: this one stops its answer as at its own press.
			if (msg.type === "stop_asked") {
				if (wsRef.current !== ws || !roomAnswering() || turnCancellingRef.current) return;
				stopTurn();
				// Whoever pressed looks at the other screen: what waited stays listed on both, not in a box they can't see.
				stoppedWithRef.current = null;
				return;
			}
			if (msg.type === "answering_beside") {
				if (wsRef.current !== ws) return;
				// What this page still had to save goes now, how a question was answered, say: from here on it saves nothing.
				const own = persistentChatRef.current;
				if (msg.beside && own && savesNow() && !closedByFullSaveRef.current && !savesHeldFor(own.agentId, own.conversationId)) void savePersistentAgentThread(own, "active", "unknown", itemsRef.current, queueForSave(own)).catch(() => {});
				setBeside(msg.beside);
				void refreshPersistentAgentStatus();
				return;
			}
			if (msg.type === "segment_closed") {
				if (wsRef.current !== ws) return;
				if (Number.isSafeInteger(msg.segment) && msg.segment > 0) takeClosedPart(msg.segment);
				return;
			}
			if (msg.type === "effort") {
				if (wsRef.current !== ws) return;
				// An answer to an older pick says nothing about the newest one, and
				// showing it would put the dial back until the last answer comes.
				effortAnswersOwedRef.current = Math.max(0, effortAnswersOwedRef.current - 1);
				if (effortAnswersOwedRef.current > 0) return;
				// What the server actually settled on, which can differ from what
				// was clicked when the locked model cannot reach that level.
				const settled = readEffortPayload(msg);
				if (settled) setRoomEffort(settled);
				return;
			}
			if (msg.type === "turn_reattach") {
				// Stepping back into a room whose answer is still being written:
				// the server adopted this session onto the
				// in-flight turn and replays the WHOLE turn's event frames right
				// after this frame; live frames continue seamlessly behind them.
				// Drop the persisted partial assistant tail first (the replay
				// rebuilds the whole bubble, so keeping it would duplicate the
				// text at the seam) and make sure the prompt that started the
				// turn is in the transcript. The replayed agent_start then flips
				// busy on and the deltas stream exactly as if we never left; a
				// turn that settled while this session was binding replays
				// through its terminal frames the same way and ends quiet.
				// After a blip the answer went on appearing while the page was
				// away: the replay draws at once only what is on screen now, and
				// paces the rest.
				// Another page started a new answer: the one before it goes on screen whole and this page's marks of it (its own Stop) end, as a page's own new message does.
				if (msg.startsAnswer === true) startTurnOnPage();
				const blipSeen = turnLinkRef.current === "reconnecting" ? seenOfOpenAnswer(streamStateRef.current) : null;
				dispatchStream({ type: "reset" });
				clearTransientStreamNotes();
				if (turnLinkRef.current === "reconnecting") setTurnLink("live");
				if (blipSeen) dispatchStream({ type: "replay_seen", seen: blipSeen });
				// Open the catch-up window: the replayed frames that follow carry
				// text the user already generated while away — render them
				// instantly (the replay_done marker closes the window and hands
				// the reveal back to reading pace for live tokens).
				reattachReplayDrainRef.current = true;
				setTurnCancelling(false);
				turnCancellingRef.current = false;
				setTurnInterruptedNote(null);
				turnInterruptedNoteRef.current = null;
				const reattachUserText = typeof msg.userText === "string" ? msg.userText.trim() : "";
				// A keyed turn names its question: its id, its bubble's words (also when empty) and its file chips.
				const keyedQuestion = typeof msg.promptId === "string" && msg.promptId ? { id: msg.promptId as string, shown: readShownPrompt({ text: msg.userText, files: msg.promptFiles, call: msg.promptCall })! } : null;
				if (keyedQuestion) turnKeyRef.current = keyedQuestion.id;
				// A new answer that names no question (a Try again) is no send of this page's, so a refusal of one never ends it.
				else if (msg.startsAnswer === true) turnKeyRef.current = null;
				// A record that restarted at a message holds the answer from its newest message on: this window follows it, by
				// its key once known (one its parts named stays across a reconnect). A next answer that starts before the
				// followed one's landing shows leaves it followed, with what this window holds of it then; a whole record ends it.
				const followed = followedTurnRef.current;
				const reattachTurnId = String(msg.turnId ?? "");
				if (msg.fromMessage === true) setFollowedTurn({ turnId: reattachTurnId, key: keyedQuestion?.id ?? (followed?.turnId === reattachTurnId ? followed.key : null), heldBeforeNext: null });
				else if (followed && msg.startsAnswer === true) setFollowedTurn({ ...followed, heldBeforeNext: followed.heldBeforeNext ?? new Set(itemsRef.current.map((item) => item.id)) });
				else setFollowedTurn(null);
				// This person's own message, its turn started from the line: the view follows it as their send.
				if (keyedQuestion && ownLineTurnStarted(keyedQuestion.id)) setSentHere(keyedQuestion.id);
				// A scheduled question through a shared server's room is never editable, on any page, from its start.
				if (typeof msg.notEditable === "string" && msg.notEditable) setEditBlockedId(msg.notEditable);
				// When the turn began: the restored prompt and the replayed
				// segments are dated by it. Absent on the wire means no stamp.
				const reattachStartedAt = typeof msg.startedAt === "number" && Number.isFinite(msg.startedAt) ? msg.startedAt : null;
				reattachStartedAtRef.current = reattachStartedAt;
				// The server's clock as it sent this frame: the replayed steps that follow are dated by it, before any live step shows the difference.
				if (typeof msg.now === "number" && Number.isFinite(msg.now)) serverClockAheadRef.current = msg.now - Date.now();
				// The supersede anchors on TURN IDENTITY, not text: anchorItemId
				// names the last persisted item at turn start, so only what the
				// cooking turn itself produced counts as debris. Anchoring on the
				// last user item, as this used to, deleted the PREVIOUS turn's
				// completed answer whenever the leave never persisted this turn's
				// prompt (crash before the debounced persist), and the debounced
				// persist then made that loss durable server-side.
				const hasAnchor = Object.prototype.hasOwnProperty.call(msg, "anchorItemId");
				const anchorItemId = typeof msg.anchorItemId === "string" && msg.anchorItemId ? msg.anchorItemId : null;
				// cut = index of the last item belonging to completed prior
				// turns; everything after it is this turn's debris the replay
				// rebuilds. Assistant AND tool items go (a persisted tool chip
				// could never resolve anyway: its toolCallId map died with the
				// old session); user and system items stay, but for the line
				// saying the connection was lost: the replay brings that answer back.
				// The turn's questions wait for the replay (reattachAsksRef).
				const cutOf = (s: ChatItem[]): number => {
					let cut: number;
					if (hasAnchor && msg.anchorItemId === null) {
						// The thread was empty when the turn began: everything
						// persisted since is this turn's.
						cut = -1;
					} else if (anchorItemId) {
						let found = -1;
						for (let i = s.length - 1; i >= 0; i--) {
							if (String(s[i].id) === anchorItemId) { found = i; break; }
						}
						// A set-but-missing anchor deletes nothing: losing a stale
						// partial to a duplicate is recoverable, losing a completed
						// answer is not.
						cut = found >= 0 ? found : s.length - 1;
					} else {
						// No anchor on the wire (unknown at the server): only an
						// EXACT match on this turn's prompt text may mark where the
						// cooking turn begins; otherwise keep everything.
						cut = s.length - 1;
						if (reattachUserText) {
							for (let i = s.length - 1; i >= 0; i--) {
								const it = s[i];
								if (it.kind === "user" && String(it.text ?? "").trim() === reattachUserText) { cut = i - 1; break; }
							}
						}
					}
					return cut;
				};
				const update = (s: ChatItem[]) => {
					const cut = cutOf(s);
					let next = s.filter((it, i) => !(i > cut && (it.kind === "assistant" || it.kind === "tool" || it.kind === "thinking" || it.kind === "approval" || isConnectionLostLine(it))));
					// A keyed turn's question goes back, under its own id, when the list lacks that id and it shows words or files.
					if (keyedQuestion) {
						const { id, shown } = keyedQuestion;
						if (!next.some((it) => it.id === id) && (shown.text.trim() || shown.files.length)) {
							next = [...next, { kind: "user" as const, id, text: shown.text, ...(shown.files.length ? { attachments: shown.files } : {}), ...(shown.call ? { call: shown.call } : {}), ...(reattachStartedAt === null ? {} : { ts: reattachStartedAt }) }];
						}
						return next;
					}
					// Restore the prompt that started the cooking turn when the
					// persisted tail does not carry it (the leave-save missed it):
					// presence is judged by position after the anchor, never by
					// text equality, so a repeated prompt cannot fool it.
					const tailHasUser = s.some((it, i) => i > cut && it.kind === "user");
					if (reattachUserText && !tailHasUser) {
						next = [...next, { kind: "user" as const, id: nid(), text: reattachUserText, ...(reattachStartedAt === null ? {} : { ts: reattachStartedAt }) }];
					}
					return next;
				};
				reattachAsksRef.current = turnAsksToPlaceAgain(itemsRef.current, cutOf(itemsRef.current));
				itemsRef.current = update(itemsRef.current);
				setItems(update);
				// The answer before this one ended while the page opened the room: neither its read nor this replay has it.
				const reattachChat = persistentChatRef.current;
				if (msg.startsAnswer !== true && anchorItemId && keyedQuestion && reattachChat && msg.conversationId === reattachChat.conversationId) void readMissedBefore({ anchor: anchorItemId, prompt: keyedQuestion.id, ...readsAgain(reattachChat) });
				return;
			}
			if (msg.type === "turn_reattach_replay_done") {
				// End of the catch-up window: land whatever the replay buffered
				// in one go, then let live frames reveal at the paced rate again.
				reattachReplayDrainRef.current = false;
				const asks = reattachAsksRef.current;
				reattachAsksRef.current = [];
				if (asks.length > 0) setItems((s) => placeTurnAsksAgain(s, asks));
				cancelStreamTick();
				if (isAssistantStreamActive(streamStateRef.current)) {
					dispatchStream({ type: "tick", now: performance.now(), mode: "drain" });
				}
				setAnswerDrawnAtOnceId(partDrawnAtOnce(streamStateRef.current));
				if (streamStateRef.current.replaySeen) dispatchStream({ type: "replay_seen", seen: null });
				// Live tokens from here on are dated by the clock again.
				reattachStartedAtRef.current = null;
				// The questions that wait come right behind it, and until they are here nothing goes out: a message written while
				// the room opened would go past one. A server from before says nothing of them.
				if (msg.questionsNext !== true) caughtUp();
				return;
			}
			if (msg.type === "turn_reattach_questions_done") {
				caughtUp();
				return;
			}
			if (msg.type === "error") {
				// A message this page sent to the room's line, refused before the line took it: it shows not sent, with its words and files.
				// A message of files alone has no words to list, so its send is found by its files.
				if (wsRef.current === ws && typeof msg.id === "string" && sentToLine(msg.id)) {
					lineRefused(msg.id, typeof msg.message === "string" && msg.message ? said(msg.message) : lineRefusalWords(undefined));
					return;
				}
				// Whether this refusal answers a Try again, read before the line below ends its wait.
				const continuePending = continuedLineRef.current !== null;
				// A refusal ends a Try again's wait; only the three answers to the continue itself read it below.
				if (msg.code !== "nothing_to_continue" && msg.code !== "turn_running" && msg.code !== "conversation_moved") continuedLineRef.current = null;
				// Another window took the room over, and its questions with it: no card here takes a click.
				if (msg.code === "room_displaced") {
					liveApprovalIdsRef.current = new Set();
					setLiveApprovalIds(new Set());
					settlePress(null);
				}
				// The room is still writing an answer this window cannot step into
				// (past the replay limit, or another conversation's): on a first
				// open and on a reconnect alike. Redialing reaches the same
				// refusal until the answer lands, so the ladder stands down; the
				// notice says so, nothing is added to the conversation or saved,
				// and the room opens again once its status says the answer ended.
				if (msg.code === "room_cooking" || msg.code === ROOM_ON_TASK_CODE) {
					if (wsRef.current !== ws) return;
					suppressReconnectRef.current = true;
					cancelScheduledReconnect();
					flushAssistantStream();
					// Before the ladder's state: a failed one would call the waited-on answer cut.
					setTurnLink("answering");
					setRoomTask(msg.code === ROOM_ON_TASK_CODE ? readRoomTask(msg) : null);
					if (keepsForTask()) {
						showWaiting();
						earlySendsWait(ws);
					}
					setRoomReconnect("failed");
					dropConnectionLostNote();
					// This window no longer follows the answer: a thought it shows stops ticking.
					setItems((s) => endLiveThinking(s));
					setBusy(false);
					busyRef.current = false;
					return;
				}
				// The room's memory does not fit this model's window: the server
				// refused to start the session and said why. Redialing reaches the
				// same memory, so stand the reconnect loop down and leave the
				// server's sentence (it names the remedy) as the room's only line.
				// The conversation's provider is signed out (or the room's model is
				// no longer offered): redialing reaches the same refusal, so the
				// ladder stands down and one notice above the composer offers the
				// ways on (Sign in, Choose another model) instead of a Reconnect.
				if (msg.code === "provider_signed_out" || msg.code === "room_model_unavailable") {
					if (wsRef.current !== ws) return;
					// A room that can't open sends the person's held and not-sent messages with its refusal, as a ready would.
					if (Array.isArray(msg.held)) heldChanged(msg.held);
					// Where this refusal ends the room's opening or its rebind, the server closes the connection next and reads
					// nothing more on it: what the page offers goes as it would at the close.
					setSocketUp(false);
					suppressReconnectRef.current = true;
					cancelScheduledReconnect();
					// Stopped, not idle: the notice stays, and the room dials again
					// by itself once the provider is signed in or another model is
					// picked.
					setRoomReconnect("failed");
					roomWaitsOnChoiceRef.current = true;
					// This refusal takes the place of the one before: a room signed out of an AI that is then removed says that.
					setSignedOut(null);
					setRoomModelNotOffered(false);
					setStopPutRight(false);
					if (msg.code === "provider_signed_out") setSignedOut({ provider: typeof msg.provider === "string" ? msg.provider : "", ...(msg.credentialKey ? { key: msg.credentialKey as CredentialKey } : {}) });
					else setRoomModelNotOffered(msg.reason === "damaged" ? { damaged: true } : typeof msg.model === "string" ? { model: msg.model } : {});
					flushAssistantStream();
					// A new message refused before its turn began, by its id, is not sent: out of the conversation at once, named
					// as removed, so no answer is waited for and a reload finds none. A Try again's message had its turn begun: it stays above.
					const refused = !continuePending && refusedSend(msg.id);
					// What this connection sent before the room opened reached no turn: not sent either.
					const refusedEarly = earlySendsRefused(ws);
					setBusy(false);
					busyRef.current = false;
					// The last status read may still say an answer runs, and a model chosen now would wait for it to end.
					void refreshPersistentAgentStatus();
					if (refused || refusedEarly) {
						const chat = persistentChatRef.current;
						if (chat && savesNow() && !closedByFullSaveRef.current) void savePersistentAgentThread(chat, "active", "unknown", itemsRef.current, pendingHandoffsRef.current).catch(() => {});
					}
					return;
				}
				// Try again found nothing to continue: the conversation moved on from that failure, so the message above is sent again whole.
				if (msg.code === "nothing_to_continue") {
					if (wsRef.current !== ws) return;
					const lineId = continuedLineRef.current;
					continuedLineRef.current = null;
					setBusy(false);
					busyRef.current = false;
					if (lineId && !sendHandedBack(lineId)) sendAgainFromLine(lineId);
					return;
				}
				// What this message stood for went from another window while it waited: those words are in the conversation already,
				// so nothing says it was not sent. A held message sent on under its own id (`sentOn`) is that very message and stays;
				// one sent in place of held ones leaves the conversation, as a refused send does.
				if (msg.code === HELD_SENT_ELSEWHERE_CODE) {
					if (wsRef.current !== ws) return;
					const refusedId = typeof msg.id === "string" ? msg.id : undefined;
					const sent = refusedId !== undefined && msg.sentOn !== true ? itemsRef.current.find((item): item is Extract<ChatItem, { kind: "user" }> => item.kind === "user" && item.id === refusedId) : undefined;
					sendTaken(refusedId);
					heldStayed();
					if (sent) handBack([sent], undefined, true);
					setBusy(false);
					busyRef.current = false;
					return;
				}
				// The room holds as many remembered conversations as it can: every
				// redial reaches the same refusal, and the way out (Maintain, then
				// Memorize) is on Home. So the ladder stands down, the room is left
				// the ordinary way, and Home says why.
				// Sent while the last answer was still running (another window, or the moment before this one settled): the message,
				// by its id, is not sent, with its files, and the running answer is left alone.
				if (msg.code === "turn_running") {
					if (wsRef.current !== ws) return;
					// A Try again that continues a turn sent no message.
					const continued = continuedLineRef.current !== null;
					continuedLineRef.current = null;
					// The message refused is the one the server names, this page's own: on a shared room another person's may be newest by now.
					const refusedId = !continued && typeof msg.id === "string" ? msg.id : undefined;
					const sent = refusedId !== undefined ? itemsRef.current.find((item): item is Extract<ChatItem, { kind: "user" }> => item.kind === "user" && item.id === refusedId) : undefined;
					// A scheduled answer took the room first (a shared server's room): the message waits as this page's next one, as one sent during an answer does.
					// So does one sent while the room takes none (`next`): it goes once the room says it does, with Memory as it was sent.
					if ((msg.scheduledAnswer === true || msg.next === true) && sent && !sent.attachments?.length) {
						handBack([sent], undefined, true);
						sendTaken(sent.id);
						const off = lastSentOff.current?.id === sent.id ? lastSentOff.current.off : memoryShownOff.current;
						// Sent in the moment the room went to its task: it waits for the task's end like those written since.
						if (keepsForTask()) return waitForRoom(sent.text, off, sent.id);
						// Under its own id: the room holds a message sent in place of held ones under it, in their place.
						dispatchOutgoing({ type: "add", id: sent.id, text: sent.text, state: msg.next === true ? "later" : "next", memoryOff: off });
						if (msg.next === true) {
							setMessagesWait(true);
							setBusy(false);
							busyRef.current = false;
						}
						return;
					}
					// Someone else's answer runs: the line says whose, as a message sent into it is told.
					const answering = msg.answering && typeof msg.answering === "object" ? (msg.answering as { name?: unknown }) : undefined;
					const runningLine = answering ? answeringSomeoneElseLine(typeof answering.name === "string" ? answering.name : null) : TURN_RUNNING_LINE;
					if (!continued) {
						if (refusedId !== undefined) sendRefused(refusedId, sent && shownOf(sent));
						handBack(sent ? [sent] : [], (s) => [...s, { kind: "system", id: nid(), text: runningLine, level: "info", ...(answering ? { passing: true as const } : {}) }], true);
					}
					// While the runtime waits to try the running answer again, Stop stays.
					if (!retryNoticeIdRef.current) {
						setBusy(false);
						busyRef.current = false;
					}
					// A turn this page does not see (the moment before it settled, or one in another window): the note goes once the server says it is over.
					if (!busyRef.current && persistentChatRef.current) void dropTurnRunningNoteOnceSettled(persistentChatRef.current.agentId);
					return;
				}
				// Another window took the room: what was shown stays, with no
				// interrupted line; running steps go on there; this window stops
				// saving and never dials back by itself (that would take the room
				// from the other window). Open here takes it back.
				if (msg.code === "room_displaced") {
					if (wsRef.current !== ws) return;
					// What only this window had queued waits as held messages, for the window that has the room now.
					holdPageOnlyMessages();
					suppressReconnectRef.current = true;
					cancelScheduledReconnect();
					setTurnLink("elsewhere");
					setRoomScreen(msg.to === "phone" || msg.to === "computer" ? msg.to : "window");
					setRoomReconnect("failed");
					flushAssistantStream();
					// This window no longer follows the turn: a thought it shows stops ticking.
					setItems((s) => endLiveThinking(s));
					setBusy(false);
					busyRef.current = false;
					setTurnCancelling(false);
					turnCancellingRef.current = false;
					setTurnInterruptedNote(null);
					turnInterruptedNoteRef.current = null;
					try { ws.close(); } catch {}
					return;
				}
				if (msg.code === "conversation_moved") {
					if (wsRef.current !== ws) return;
					flushAssistantStream();
					// Another window moved the room on: the message, by its id, is not sent, and the room offers Reload.
					if (continuedLineRef.current === null) refusedSend(msg.id);
					continuedLineRef.current = null;
					setRoomMovedOn(true);
					setBusy(false);
					busyRef.current = false;
					return;
				}
				if (msg.code === "room_full") {
					if (wsRef.current !== ws) return;
					suppressReconnectRef.current = true;
					cancelScheduledReconnect();
					setRoomReconnect("failed");
					flushAssistantStream();
					setBusy(false);
					busyRef.current = false;
					const text = typeof msg.message === "string" && msg.message ? said(msg.message) : `${persistentChatRef.current?.displayName || "This room"} holds as many remembered conversations as it can. Memorize them from Maintain on its card in Rooms to start a new conversation.`;
					// A save refused on the way out has already said so on the Rooms page; both stay.
					void finishLeaveRoom().then(() => setPersistentResumeError((current) => current ? `${current} ${text}` : text));
					return;
				}
				if (msg.code === "memory_overflow") {
					// Only the live socket touches the room's UI (the same staleness
					// rule onclose applies): a frame from a replaced socket must not
					// mute its successor's reconnect ladder.
					if (wsRef.current !== ws) return;
					// No reconnect chrome: a redial, a tab focus, or a Reconnect press
					// would all reach the same memory and the same window.
					suppressReconnectRef.current = true;
					cancelScheduledReconnect();
					setRoomReconnect("idle");
					flushAssistantStream();
					const text = String(msg.message);
					setItems((s) => s.some((it) => it.kind === "system" && it.text === text) ? s : [...s, { kind: "system", id: nid(), text, level: "error" }]);
					setBusy(false);
					busyRef.current = false;
					return;
				}
				// During a reconnect cycle the room-lock bounce ("This room is
				// currently … " + close) is retryable — a redial can race the dead
				// socket's lock release, and the next backoff attempt redials — so
				// it is not a transcript-worthy failure.
				if (roomReconnectStateRef.current === "reconnecting" && typeof msg.message === "string" && msg.message.startsWith("This room is currently ")) return;
				// The turn is dead server-side; no message_end will follow. Land
				// whatever streamed and drop the cursor before the error line, and
				// settle any tool call the failure cut off (its result is never
				// coming) so the transcript does not keep a chip running forever.
				flushAssistantStream();
				// Refused before the room began the turn, by its id: the message is not sent, which its own item shows, so its line drops that nothing was lost.
				const refusedId = (msg.code === "room_settings_not_applied" || msg.code === "room_files_unreadable" || msg.code === EARLIER_MESSAGE_KEPT_CODE || msg.code === HELD_FULL_CODE || msg.code === MESSAGE_TOO_LONG_CODE || msg.code === DISK_FULL_CODE || msg.code === SPENDING_LIMIT_CODE) && typeof msg.id === "string" && itemsRef.current.some((item) => item.kind === "user" && item.id === msg.id) ? (msg.id as string) : null;
				// A turn refused on the sign-in: the one notice, not the raw line.
				if (isSignInFailure(String(msg.message ?? ""))) {
					noteTurnSignInFailure(String(msg.message), undefined, msg.credentialKey);
					setItems((s) => stopWorkInFlight(s));
				} else {
					// A failure that repeats on every reconnect attempt (a bind that
					// cannot succeed) says so once, not once per attempt.
					const line = { kind: "system" as const, id: nid(), text: refusedId ? String(msg.message).replace(" Nothing was lost.", "") : withSince(msg.message, msg.since), level: "error" as const };
					// The notice above the message box says it, with the way on: a second line in the chat would say it twice.
					if (refusedId && msg.code === SPENDING_LIMIT_CODE) {
						refusedSend(refusedId, stopWorkInFlight);
						setSpendingRefused((was) => ({ text: String(msg.message), at: (was?.at ?? 0) + 1 }));
					} else if (refusedId) refusedSend(refusedId, (s) => appendErrorLineOnce(stopWorkInFlight(s), line));
					else setItems((s) => appendErrorLineOnce(stopWorkInFlight(s), line));
				}
				setBusy(false);
				busyRef.current = false;
				if (turnCancellingRef.current) {
					markCurrentAssistantInterrupted(turnInterruptedNoteRef.current ?? "Response interrupted."); // not shown
					setTurnCancelling(false);
					turnCancellingRef.current = false;
					setTurnInterruptedNote(null);
					turnInterruptedNoteRef.current = null;
				}
				return;
			}
			if (msg.type === "usage_turn") {
				if (msg.modelLabel || msg.model) setCurrentModelFromName({ model: msg.model ? String(msg.model) : undefined, modelLabel: msg.modelLabel ? String(msg.modelLabel) : undefined, provider: msg.modelProvider ? String(msg.modelProvider) : undefined });
				if (msg.input !== undefined) setUsage((u) => ({
					turns: u.turns + 1,
					input: u.input + (msg.input ?? 0),
					output: u.output + (msg.output ?? 0),
					cacheRead: u.cacheRead + (msg.cacheRead ?? 0),
					cacheWrite: u.cacheWrite + (msg.cacheWrite ?? 0),
					// A subscription's answer has no price: the provider's list price for it is money nobody pays.
					cost: u.cost + (msg.paid === false ? 0 : msg.cost ?? 0),
					inPlan: u.inPlan || msg.paid === false,
					totalTokens: msg.totalTokens ?? u.totalTokens,
					// A turn that took several round trips paid for each of them and
					// left only one conversation behind. The reading beside the
					// composer is about the conversation, so it prefers the measure
					// when there is one.
					contextTokens: msg.contextTokens ?? u.contextTokens,
				}));
				if (msg.contextHealth) setContextHealth(msg.contextHealth);
				return;
			}
			if (roomAskRepliesRef.current.take(msg)) return;
			// A room's card stays open in a new state: a folder window's line, or a yes that couldn't be saved. Its press has had its reply.
			if (msg.type === "ui_request_update") {
				settlePress(String(msg.id ?? ""));
				const shownAt = Date.now();
				setItems((s) => s.map((it) => (it.kind === "approval" && it.requestId === msg.id && !it.done ? { ...it, ...roomAskState(msg), shownAt } : it)));
				return;
			}
			// Stop answered a question for the person (in this window or another): its card stops asking, and its preview goes as an answer's does.
			if (msg.type === "ui_request_closed") {
				const pressed = pressesRef.current.get(String(msg.id ?? ""));
				if (msg.reason === "answered" && pressed && pressed !== "decline") yesWasPressed(String(msg.id));
				settlePress(String(msg.id ?? ""));
				if (liveApprovalIdsRef.current.delete(String(msg.id ?? ""))) {
					setLiveApprovalIds(new Set(liveApprovalIdsRef.current));
					setRightPane((cur) => (cur?.kind === "preview" ? besideNow() : cur));
				}
				// The server closes only a question it never took an answer to, so a click the page already showed as the answer did not count.
				if (msg.reason === "stopped") setItems((s) => withoutStopLineUnderStoppedCard(s.map((it) => (it.kind === "approval" && it.requestId === msg.id ? { ...it, done: undefined, stopped: true, ...answeredNow(it) } : it))));
				// Its turn ended first: a click still on its way didn't count. A connector's form can also end because its connector stopped waiting.
				if (msg.reason === "unanswered" || msg.reason === "withdrawn") setItems((s) => s.map((it) => (it.kind === "approval" && it.requestId === msg.id ? { ...it, done: undefined, unanswered: msg.reason === "withdrawn" ? "withdrawn" : true, ...answeredNow(it) } : it)));
				// The person's message declined it: the card reads as their no.
				if (msg.reason === "declined") setItems((s) => s.map((it) => (it.kind === "approval" && it.requestId === msg.id && !it.done ? { ...it, done: declinedAnswerOf(it), ...answeredNow(it) } : it)));
				// A folder the person chose in the computer's window ended the folder card, or the server took an answer and says what it took.
				// Its word wins over a label the page set itself; sent again after a reconnect, it says the same, to a card a save brought back open too.
				if (msg.reason === "chosen" || msg.reason === "answered") {
					setItems((s) => s.map((it) => (it.kind === "approval" && it.requestId === msg.id ? { ...it, done: closedCardLabel(it, msg), ...answeredNow(it) } : it)));
				}
				return;
			}
			// This person's rooms changed (one was shared with them, someone's role in one changed, someone was added to or taken
			// off one, or one has a new owner): the room list, with the open room's role, Home's archived list and an open
			// room's added panes and controls are read again.
			if (msg.type === "rooms_changed") {
				if (wsRef.current !== ws) return;
				setRoomsChanged((n) => n + 1);
				window.dispatchEvent(new Event(ROOMS_CHANGED_EVENT));
				void refreshPersistentAgentStatus();
				return;
			}
			// This person's access to the room ended (they were taken off it): the room is left before the close
			// that follows can start a reconnect, and nothing more is saved to it.
			if (msg.type === "room_access_ended") {
				const chat = persistentChatRef.current;
				if (wsRef.current === ws && chat) leaveRefusedRoom(chat.agentId, said(String(msg.message ?? "")));
				return;
			}
			// This page's answer to a question in another person's answer did not count: the card says who answers it.
			if (msg.type === "ui_request_refused") {
				settlePress(String(msg.id ?? ""));
				const waitingFor = readWaitingFor(msg.waitingFor);
				if (waitingFor) setItems((s) => s.map((it) => (it.kind === "approval" && it.requestId === msg.id ? { ...it, waitingFor: refusedWait(waitingFor) } : it)));
				return;
			}
			// The room looks at the slides its script made: this page draws them.
			if (msg.type === "draw_slides") {
				const roomId = persistentChatRef.current?.agentId;
				void (roomId ? slidesForRoom(roomId, msg) : Promise.resolve(null)).catch(() => null).then((value) => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "ui_response", id: msg.id, value })); });
				return;
			}
			if (msg.type === "ui_request") {
				if (msg.kind === "notify") {
					if (String(msg.id ?? "").startsWith("compaction_")) dropTurnFailureLine();
					const compaction = compactionFailureLine(msg);
					// On a shared server every page is sent the notice: named by the server's id, the pages' saves keep one line.
					const noticeId = knownRemoteClientContext()?.sharedServer === true && typeof msg.id === "string" && msg.id ? msg.id : nid();
					setItems((s) => (s.some((item) => item.id === noticeId) ? s : [
						...s,
						compaction ?? { kind: "system", id: noticeId, text: msg.message ?? "", level: msg.level === "error" ? "error" : "info" },
					]));
					return;
				}
				if (msg.kind === "status") return;
				if (msg.kind === "confirm" || msg.kind === "select" || msg.kind === "input" || msg.kind === "site" || msg.kind === "connector" || msg.kind === "form" || msg.kind === "outside" || msg.kind === "run" || ROOM_ASK_KINDS.has(msg.kind)) {
					// Another person's question waits for them on this page: nobody here is asked anything.
					const waitingFor = readWaitingFor(msg.waitingFor);
					// Whose answer asked, on a shared server: kept with the card, so it says who answered when it is opened again.
					const askedBy = readAsker(msg.askedBy);
					// The question's own words stay in the room: they can name what stands in the person's files or mail. A card sent again was notified already.
					const openRoomId = persistentChatRef.current?.agentId;
					// The answer rests until then: Files shows what it made so far.
					if (openRoomId) folderFilesChanged(openRoomId);
					const notified = msg.again !== true && !waitingFor && notifyDesktop(said(roomNeedsAnswer(shownRoomName(persistentChatRef.current?.displayName) || "This room")), OPEN_TO_ANSWER_LINE, openRoomId && answerWaitTag(openRoomId), openRoomId ? { screen: "room", agentId: openRoomId } : undefined);
					// A new question here is a new wait: its notice comes once the person has left the room, and its notification then unless it came now.
					if (msg.again !== true && !waitingFor && openRoomId) answerWaitsToldRef.current.set(openRoomId, { notice: false, notified });
					// A replayed question was already declined when the page left; one asked after the stop's notice is declined by the stop.
					if (!reattachReplayDrainRef.current && !serverStopping) {
						liveApprovalIdsRef.current.add(msg.id);
						setLiveApprovalIds(new Set(liveApprovalIdsRef.current));
					}
					// Every frame for a card answers the press it waited on.
					settlePress(String(msg.id ?? ""));
					const shownAt = Date.now();
					// A question asked again (a person came back to the room, another tab took it over, or an answer couldn't count) replaces its card in place, opened when it was.
					setItems((s) => {
						const at = s.findIndex((it) => it.kind === "approval" && it.requestId === msg.id);
						const before = at >= 0 ? s[at] as Extract<ChatItem, { kind: "approval" }> : null;
						const card: ChatItem = {
							kind: "approval",
							// On a shared server every page shows the card: named by the request's id, the pages' saves keep one card.
							id: before?.id ?? (knownRemoteClientContext()?.sharedServer === true && typeof msg.id === "string" && msg.id ? msg.id : nid()),
							requestId: msg.id,
							uiKind: msg.kind,
							title: msg.title ?? "Confirm",
							message: msg.message,
							detail: msg.detail,
							options: msg.options,
							placeholder: msg.placeholder,
							lasting: msg.lasting,
							address: typeof msg.address === "string" ? msg.address : undefined,
							command: msg.command,
							folder: typeof msg.folder === "string" ? msg.folder : undefined,
							reason: msg.reason,
							...roomAskFields(msg),
							// Asked again, it still says this page's answer was refused.
							...(waitingFor ? { waitingFor: before?.waitingFor && "refused" in before.waitingFor ? refusedWait(waitingFor) : waitingFor } : {}),
							...(askedBy ? { askedBy: waitingFor ? askedBy : { ...askedBy, here: true as const } } : {}),
							openedAt: before?.openedAt ?? shownAt,
							// A page that came back to the question counts the wait from when the room asked, not from its own return.
							waitsFrom: before?.waitsFrom ?? Math.min(before?.openedAt ?? shownAt, typeof msg.askedAt === "number" && Number.isFinite(msg.askedAt) ? msg.askedAt - serverClockAheadRef.current : shownAt),
							shownAt,
							...(typeof msg.askedAt === "number" && Number.isFinite(msg.askedAt) ? { askedAt: msg.askedAt } : before?.askedAt !== undefined ? { askedAt: before.askedAt } : {}),
						};
						return before ? s.map((it, index) => (index === at ? card : it)) : [...s, card];
					});
				}
				return;
			}
			if (msg.type === "consult_started") {
				dispatchConsult({ type: "started", consultId: String(msg.consultId ?? ""), targetRoomId: String(msg.targetRoomId ?? ""), targetDisplayName: shownRoomName(typeof msg.targetDisplayName === "string" ? msg.targetDisplayName : "") || String(msg.targetRoomId ?? ""), model: msg.model });
				return;
			}
			if (msg.type === "consult_delta") {
				dispatchConsult({ type: "delta", consultId: String(msg.consultId ?? ""), delta: String(msg.delta ?? "") });
				return;
			}
			if (msg.type === "consult_table") {
				dispatchConsult({ type: "table", consultId: String(msg.consultId ?? ""), table: readRoundTable(msg.table) });
				return;
			}
			if (msg.type === "consult_end") {
				// Only room-specific warnings (e.g. the needs_absorb memory-lag warning) surface as a ⚠ notice.
				dispatchConsult({ type: "end", consultId: String(msg.consultId ?? ""), text: String(msg.text ?? ""), l1bFingerprint: msg.l1bFingerprint, generatedAt: String(msg.generatedAt ?? ""), warnings: shownConsultWarnings(msg.warnings) });
				return;
			}
			if (msg.type === "consult_gone") {
				consultEndedHere(String(msg.consultId ?? ""));
				dispatchConsult({ type: "gone", consultId: String(msg.consultId ?? "") });
				return;
			}
			// On the desktop the server joined the whole answer into this conversation: the chat shows its copy.
			if (msg.type === "consult_joined") {
				if (wsRef.current !== ws) return;
				const consultId = String(msg.consultId ?? "");
				const [item] = loadedThreadItems([msg.item]);
				if (item?.kind === "consult") showJoinedConsults([item], readConsultHandoffQueue(msg.pendingTransfers));
				consultEndedHere(consultId, true);
				dispatchConsult({ type: "joined", consultId });
				return;
			}
			if (msg.type === "consult_removed") {
				if (wsRef.current !== ws) return;
				const removedChat = persistentChatRef.current;
				if (removedChat) settleConsultRemoves(removedChat, (consultId) => consultId === String(msg.consultId ?? ""));
				const id = consultItemId(String(msg.consultId ?? ""));
				itemsRef.current = itemsRef.current.filter((item) => item.id !== id);
				setItems((s) => s.filter((item) => item.id !== id));
				applyStoredTransfers(readConsultHandoffQueue(msg.pendingTransfers));
				return;
			}
			if (msg.type === "consult_error") {
				// §8.6: a machine-readable `code` (e.g. "prompt_overflow") lets the card
				// render the "no longer fits" state instead of string-matching the copy.
				const consultId = String(msg.consultId ?? "");
				consultEndedHere(consultId);
				dispatchConsult({ type: "error", consultId, message: String(msg.message ?? "The consult failed."), ...(msg.code ? { code: String(msg.code) } : {}) });
				readConsultFailureRoom(consultId);
				return;
			}
			if (msg.type === "task_away_notice") {
				// Rung-2 honesty: tasks that ended with nobody listening. Arrives
				// right after ready, so it lands after resume's setItems.
				const notices: Array<{ title?: string; outcome?: string; reviseConflicts?: unknown }> = Array.isArray(msg.notices) ? msg.notices : [];
				// Kept in the chat, so in English as every line of it: Message.tsx says them in the person's language.
				const lines = notices.flatMap((notice) => {
					const title = String(notice.title ?? "").trim() || "A specialist task"; // not shown
					const outcome = (() => {
						switch (String(notice.outcome ?? "")) {
							case "ok": return `While you were away: “${title}” finished: it's waiting in Files.`; // not shown
							case "aborted": return `While you were away: “${title}” was stopped. What it made so far is in Files.`; // not shown
							case "orphaned": return `While you were away: “${title}” was interrupted when the app closed. What it made so far is in Files.`; // not shown
							default: return `While you were away: “${title}” didn't finish.`; // not shown
						}
					})();
					// A refused overwrite is the one away outcome the generic line
					// would misreport: "it's waiting in Attachments" is true, but not that
					// it is waiting under a DIFFERENT name because the original
					// changed.
					return [outcome, ...readReviseConflicts(notice.reviseConflicts).map(reviseConflictSentence)];
				});
				const moreCount = Number(msg.moreCount ?? 0);
				if (moreCount > 0) lines.push(`…and ${moreCount} earlier task${moreCount === 1 ? "" : "s"}.`); // not shown
				if (lines.length > 0) setItems((s) => [...s, ...lines.map((text) => ({ kind: "system" as const, id: nid(), text }))]);
				void refreshAssetRows();
				void refreshRoomFiles();
				return;
			}
			if (msg.type !== "event") return;
			handleEvent(msg.event);
		}

		// Sleep/wake: backoff timers may not fire while the tab is hidden —
		// retry the moment the user is back looking at a disconnected room.
		const onReconnectVisibility = () => {
			if (document.visibilityState !== "visible") {
				pageHiddenAtRef.current = Date.now();
				if (persistentChatRef.current && putAway()) letGoOnceAway(ws);
				return;
			}
			const hiddenFor = pageHiddenAtRef.current === null ? 0 : Date.now() - pageHiddenAtRef.current;
			pageHiddenAtRef.current = null;
			if (hiddenFor >= SLEPT_LONG_ENOUGH_MS) applyConnectionHealth({ type: "woke", now: Date.now() });
			if (mayHaveDropped(hiddenFor)) {
				markWoke();
				if (ws.readyState === WebSocket.OPEN) dropIfDead(ws, () => { if (persistentChatRef.current) retryRoomReconnectNow(); else scheduleHomeReconnect(0); });
			}
			// A room another window took comes back only through Open here, and one still answering once its answer lands. One
			// already on its way back when the phone was put away dials now (scheduleRoomReconnect left it to this).
			if (!savesConversation(turnLinkRef.current) && roomReconnectStateRef.current !== "reconnecting") return;
			if (roomReconnectStateRef.current !== "idle") { retryRoomReconnectNow(); return; }
			// The same sleep/wake problem outside a room: a laptop that slept with
			// Home open comes back to a dead socket and a timer that never fired.
			if (persistentChatRef.current || ws.readyState === WebSocket.OPEN) return;
			// Only a real sleep earns a fresh ladder. Flicking between tabs during
			// an outage used to reset the backoff on every flip, pinning it at one
			// second and hammering a server that is plainly not there.
			if (hiddenFor >= SLEPT_LONG_ENOUGH_MS) {
				homeReconnectAttemptRef.current = 0;
				scheduleHomeReconnect(0);
				return;
			}
			// Otherwise let whatever is already scheduled run its course, and only
			// step in when nothing is.
			if (homeReconnectTimerRef.current === null) scheduleHomeReconnect();
		};
		document.addEventListener("visibilitychange", onReconnectVisibility);
		window.addEventListener("online", onReconnectVisibility);
		document.addEventListener("visibilitychange", sayConversationSeen);

		return () => {
			document.removeEventListener("visibilitychange", onReconnectVisibility);
			window.removeEventListener("online", onReconnectVisibility);
			document.removeEventListener("visibilitychange", sayConversationSeen);
			// A pending reconnect belongs to this room binding; a room switch or
			// unmount must not let it fire into the next one.
			cancelScheduledReconnect();
			cancelScheduledHomeReconnect();
			clearSocketTimers();
			// A replay still held belongs to this binding: it never reaches the next one.
			heldReplay = null;
			// Never lose a received tail to a teardown: reveal it, then forget.
			// A turn waited on through a dropped connection keeps its open
			// answer for the next socket's replay.
			if (turnLinkRef.current !== "reconnecting") {
				flushAssistantStream();
				clearTransientStreamNotes();
				dispatchStream({ type: "reset" });
			}
			// The consult runs on at the server, which shows its card again in the next ready frame of this conversation:
			// a reconnect keeps the card until then, anything else drops it.
			consultKeptRef.current = keepConsultRef.current;
			if (!keepConsultRef.current) dispatchConsult({ type: "reset" });
			keepConsultRef.current = false;
			try { ws.close(); } catch {}
		};
	}, [sessionVersion, conversationId, persistentSocketKey]);

	// A room that stopped on a signed-out provider dials again by itself once
	// that provider is signed in: a sign-in in this window refreshes the model
	// status, and one made elsewhere (another tab, the CLI) is noticed when this
	// window comes back to the front. Another room or conversation starts clean.
	useEffect(() => { setSignedOut(null); setRoomModelNotOffered(false); setTurnSignedOut(null); setStopPutRight(false); setReadyRoom(null); }, [persistentSocketKey]);
	useEffect(() => {
		if (signedOutProvider === null) return;
		const ready = modelStatus?.providers?.some((provider) => provider.ready && (signedOutProvider === "" || provider.id === signedOutProvider));
		if (ready) { setStopPutRight(true); retryRoomReconnectNow(); }
	}, [modelStatus, signedOutProvider]);
	// An empty conversation that stopped with its room (the room's model could
	// not run) dials again once the room can run: another model picked in Room
	// settings, Model, or the default changed.
	const stoppedRoomStatus = signedOutProvider !== null || roomModelNotOffered ? roomStatusOf(persistentChat?.agentId) : undefined;
	const stoppedRoomCanRun = !!stoppedRoomStatus?.models?.conversation.effective && stoppedRoomStatus.activeThread?.followsConversationPick === true;
	useEffect(() => {
		if (stoppedRoomCanRun) { setStopPutRight(true); retryRoomReconnectNow(); }
	}, [stoppedRoomCanRun]);
	useEffect(() => {
		if (signedOutProvider === null) return;
		const recheck = () => { if (document.visibilityState === "visible") void refreshModelStatus(); };
		window.addEventListener("focus", recheck);
		document.addEventListener("visibilitychange", recheck);
		return () => {
			window.removeEventListener("focus", recheck);
			document.removeEventListener("visibilitychange", recheck);
		};
	}, [signedOutProvider]);


	function isRoutineRetrievalTool(name: string): boolean {
		// A memory search and learn now are the memory tools the person should see: one says the room searched its
		// memory for this answer, as a chip that names what it looked for; the other that it asked to learn from the
		// chat. The rest stay behind the activity line.
		if (name === "memory_recall" || name === PERSISTENT_ROOM_LEARN_NOW_TOOL_NAME || name === PERSISTENT_ROOM_FORGET_TOOL_NAME) return false;
		return name.startsWith("kb_") || name.startsWith("memory_");
	}

	function retrievalActivityText(): string {
		const owner = persistentChatRef.current?.displayName?.trim();
		return owner ? `${owner} is checking relevant context…` : "Checking relevant context…"; // not shown
	}

	function noteRetrievalActivity() {
		if (retrievalActivityIdRef.current) return;
		const id = nid();
		retrievalActivityIdRef.current = id;
		// The text written before the lookup closes first, so its line sits under it. Not in a keyed message: the
		// server keeps the text on both sides of a hidden lookup in one part, and so does the page.
		if (!streamStateRef.current.messageKeyed) dispatchStream({ type: "break", now: performance.now() });
		setItems((s) => [...s, { kind: "system", id, text: retrievalActivityText() }]);
	}

	/**
	 * Puts a tool call's step in the room, or brings the one already there up to
	 * date. Routine memory and knowledge lookups go behind the "checking relevant
	 * context…" line, and a hand-off shows only its own cards, from the call's
	 * first frame on. A step that already runs takes only whole arguments, and
	 * a settled one keeps its state.
	 */
	function placeToolStep(toolId: string, name: string, given: Record<string, unknown>, status: "writing" | "running", serverItemId?: string) {
		const args = wordable(given);
		// The first id seen for a call stays its id: the server's, named on the call's frames in a keyed turn.
		const keepHidden = () => hiddenRoutineToolByIdRef.current.set(toolId, { name, args, itemId: hiddenRoutineToolByIdRef.current.get(toolId)?.itemId ?? serverItemId });
		if (isRoutineRetrievalTool(name)) {
			keepHidden();
			noteRetrievalActivity();
			return;
		}
		if (name === "delegate_task") {
			// The approval card and the task card ARE this tool's UI; a raw
			// step above them is noise. Errors still surface via the
			// hidden-tool path.
			keepHidden();
			return;
		}
		// Named after the call, so the step its first frame made is the one its whole arguments complete.
		const itemId = (toolId ? toolByIdRef.current.get(toolId) : undefined) ?? serverItemId ?? (toolId ? `tool-${toolId}` : nid());
		toolByIdRef.current.set(toolId, itemId);
		// The text written before the step closes first, so the step sits under it.
		if (!itemsRef.current.some((it) => it.id === itemId)) dispatchStream({ type: "break", now: performance.now() });
		setItems((s) => {
			if (!s.some((it) => it.id === itemId)) return [...s, { kind: "tool", id: itemId, name, args, status, ...(toolId ? { callId: toolId } : {}) }];
			return s.map((it) => (it.id === itemId && it.kind === "tool" && (it.status === "writing" || (it.status === "running" && status === "running")) ? { ...it, args, status } : it));
		});
	}

	/**
	 * A thinking block as the model writes it. Its start makes an item (a
	 * block right after another is drawn in the same row); its words go to its
	 * store, never into the items; its end stamps the row with the server's
	 * clock, takes the final words when they differ, and drops a row with no
	 * words that took under a second.
	 */
	function noteThinking(update: { type: string; contentIndex?: unknown; at?: unknown; delta?: unknown; content?: unknown; redacted?: unknown }) {
		const block = typeof update.contentIndex === "number" ? update.contentIndex : -1;
		const at = typeof update.at === "number" && Number.isFinite(update.at) ? Math.min(Date.now(), update.at - serverClockAheadRef.current) : Date.now();
		if (update.type === "thinking_start") {
			const id = `thinking-${nid()}`;
			thinkingRowByBlockRef.current.set(block, { id, startedAt: at });
			// The text written before the thinking closes first, so the row sits under it.
			dispatchStream({ type: "break", now: performance.now() });
			setItems((s) => [...s, { kind: "thinking", id, ts: at, ...(update.redacted === true ? { redacted: true as const } : {}) }]);
			return;
		}
		const row = thinkingRowByBlockRef.current.get(block);
		if (!row) return;
		if (update.type === "thinking_delta") {
			delete row.over;
			thinkingTextStore.append(row.id, typeof update.delta === "string" ? update.delta : "");
			return;
		}
		if (typeof update.content === "string") thinkingTextStore.set(row.id, update.content);
		const end = row.over ?? at, dropped = !thinkingTextStore.get(row.id).trim() && end - row.startedAt < 1000;
		setItems((s) => s.flatMap((it) => (it.id !== row.id || it.kind !== "thinking" ? [it] : dropped ? [] : [{ ...it, ms: Math.max(0, end - it.ts) }])));
	}

	/** Many AIs behind a gateway say that their thinking is over only at the end of everything. It is over where the answer or a step begins. */
	function noteThinkingOver() {
		const at = Date.now();
		for (const row of thinkingRowByBlockRef.current.values()) {
			if (row.over !== undefined) continue;
			row.over = at;
			setItems((s) => (s.some((it) => it.id === row.id && it.kind === "thinking" && it.ms === undefined) ? s.map((it) => (it.id === row.id && it.kind === "thinking" ? { ...it, ms: Math.max(0, at - it.ts) } : it)) : s));
		}
	}

	/**
	 * A tool the provider runs itself (Claude's or ChatGPT's own web search) is
	 * an ordinary step of the same name, under its own id: it runs from its
	 * start, takes its query when the provider says it, and ends done or
	 * failed. It sits where it ran: the text written before it closes first,
	 * and the answer opens below it.
	 */
	function noteServerTool(update: { type: string; id?: unknown; name?: unknown; query?: unknown; ok?: unknown; at?: unknown; itemId?: unknown }) {
		if (typeof update.id !== "string" || !update.id) return;
		const itemId = serverToolByIdRef.current.get(update.id) ?? (typeof update.itemId === "string" && update.itemId ? update.itemId : `srv-${update.id}`);
		serverToolByIdRef.current.set(update.id, itemId);
		const at = typeof update.at === "number" && Number.isFinite(update.at) ? Math.min(Date.now(), update.at - serverClockAheadRef.current) : Date.now();
		if (update.type === "server_tool_end") {
			const status = update.ok === true ? "done" : "error";
			setItems((s) => s.map((it) => (it.id === itemId && it.kind === "tool" && it.status === "running" ? { ...it, status, endedAt: Math.max(it.startedAt ?? at, at) } : it)));
			return;
		}
		if (typeof update.name !== "string" || !update.name) return;
		const name = update.name;
		const args = typeof update.query === "string" && update.query ? { query: update.query } : null;
		voice.feed.toolBegins(name, args ?? {});
		if (!itemsRef.current.some((it) => it.id === itemId)) dispatchStream({ type: "break", now: performance.now() });
		setItems((s) => {
			if (!s.some((it) => it.id === itemId)) return [...s, { kind: "tool", id: itemId, name, args: args ?? {}, status: "running", startedAt: at }];
			return args ? s.map((it) => (it.id === itemId && it.kind === "tool" && it.status === "running" ? { ...it, args } : it)) : s;
		});
	}

	/** What the page knew of a turn's thinking and shortening, gone with the conversation it belonged to. */
	function forgetLiveTurnProgress() {
		thinkingRowByBlockRef.current.clear();
		thinkingTextStore.clear();
		setShortening(false);
		setMessagesWait(false);
	}

	function handleEvent(ev: any) {
		const now = performance.now();

		if (ev.type === "message_start" && ev.message?.role === "assistant") {
			thinkingRowByBlockRef.current.clear();
			const itemId = frameItemId(ev);
			const frameKey = itemId ? keyOfId(itemId) : undefined;
			if (frameKey) turnKeyRef.current = frameKey;
			// The followed answer's key, where its start named none (a Try again's): its own parts name it.
			const followed = followedTurnRef.current;
			if (frameKey && followed && followed.key === null && followed.heldBeforeNext === null) setFollowedTurn({ ...followed, key: frameKey });
			dispatchStream({ type: "message_start", now, ...(itemId ? { itemId } : {}) });
			return;
		}

		// Shortening may start after the turn's end (the conversation grew past the line), so only its own end clears it.
		if (ev.type === "compaction_start" || ev.type === "compaction_end") {
			setShortening(ev.type === "compaction_start");
			// The message too long for the chat is asked again now that it is shorter: the failed attempt's line goes, as an answer may follow.
			if (ev.type === "compaction_end" && ev.result && ev.willRetry) dropTurnFailureLine();
			// Only a shortening that wrote its summary inside or after a turn blocks the newest bubble; one before her message cut
			// only what came before it, and the room's own cut keeps the newest message in its kept tail. While one runs,
			// `shortening` hides the pencil.
			if (ev.type === "compaction_end" && ev.result && !ev.beforeMessage && !ev.roomCut) setEditBlockedId([...itemsRef.current].reverse().find((item) => item.kind === "user")?.id ?? null);
			return;
		}

		const update = ev.type === "message_update" ? ev.assistantMessageEvent : null;
		if (update && /^thinking_(start|delta|end)$/.test(String(update.type ?? ""))) {
			noteThinking(update);
			return;
		}
		if (update?.type === "text_start" || update?.type === "toolcall_start") noteThinkingOver();

		// A tool call as the model writes it: the step shows from its first frame and its label grows.
		if (update && /^toolcall_(start|delta|end)$/.test(String(update.type ?? ""))) {
			if (typeof update.id === "string" && update.id && typeof update.name === "string" && update.name && update.preview && typeof update.preview === "object") {
				placeToolStep(update.id, update.name, update.preview as Record<string, unknown>, update.type === "toolcall_end" ? "running" : "writing", frameItemId(update));
				voice.feed.toolBegins(update.name, update.preview as Record<string, unknown>);
			}
			return;
		}

		if (update && /^server_tool_(start|end)$/.test(String(update.type ?? ""))) {
			noteServerTool(update);
			return;
		}

		// A keyed turn's text after a step opens a new part, which the server names here.
		if (update?.type === "text_start") {
			const itemId = frameItemId(update);
			if (itemId) dispatchStream({ type: "part_id", itemId });
			return;
		}

		if (ev.type === "message_update" && ev.assistantMessageEvent?.type === "text_delta") {
			voice.feed.text(String(ev.assistantMessageEvent.delta ?? ""));
			dispatchStream({ type: "delta", text: ev.assistantMessageEvent.delta ?? "", now });
			return;
		}

		if (ev.type === "message_update" && ev.assistantMessageEvent?.type === "text_end") {
			voice.feed.textEnd();
			dispatchStream({ type: "text_end", blockText: extractAssistantTextFromUpdate(ev), now });
			return;
		}

		// Provider auto-retry: the errored attempt's answer will be regenerated
		// as a fresh message that streams into the same bubble (reducer), so the
		// red error line becomes a transient retrying note instead.
		if (ev.type === "auto_retry_start") {
			dispatchStream({ type: "auto_retry_start", now });
			const errorLineId = streamErrorLineIdRef.current;
			streamErrorLineIdRef.current = null;
			const noteId = retryNoticeIdRef.current ?? nid();
			retryNoticeIdRef.current = noteId;
			const retryModel = (ev as { model?: { provider: string; model: string } }).model;
			const noteText = retryNoteLine((retryModel?.model ? modelDisplayName(retryModel) : failedTurnModelNameRef.current) || "This model", (ev as { failure?: RetryFailure }).failure);
			// The turn is still running while the runtime waits to try again: Stop, not Send.
			setBusy(true);
			busyRef.current = true;
			setItems((s) => {
				const next = withoutRetryNotes(errorLineId ? s.filter((it) => it.id !== errorLineId) : s, noteId);
				if (next.some((it) => it.id === noteId)) return next.map((it) => (it.id === noteId ? { ...it, text: noteText } : it));
				return [...next, { kind: "system", id: noteId, text: noteText }];
			});
			return;
		}
		if (ev.type === "auto_retry_end") {
			// Success: the retried answer streamed in normally, drop the note.
			// Failure: the final attempt's message_end already rendered its red
			// error line (kept because no further auto_retry_start removed it).
			const noteId = retryNoticeIdRef.current;
			retryNoticeIdRef.current = null;
			if (noteId) setItems((s) => s.filter((it) => it.id !== noteId));
			// A retry that ends without an answer (given up, or stopped while it waited) ends the turn like agent_end below.
			if (ev.success) return;
		}

		if (ev.type === "message_end" && ev.message?.role === "assistant") {
			attemptEndedRef.current = ev.message.stopReason ?? null;
			// An answer came through: the key or sign-in works.
			if (ev.message.stopReason !== "error" && ev.message.stopReason !== "aborted") {
				setTurnSignedOut(null);
				noteAiAnswered({ provider: String(ev.message.provider ?? ""), model: String(ev.message.model ?? "") });
				if (sawClosedAiRef.current) refreshSetupStatusRef.current();
			}
			// A turn the provider refused (bad key, disabled model, quota) carries
			// stopReason "error" and usually no content — without this line the
			// room would stay silent where the reply should have been.
			if (ev.message.stopReason === "error" && (ev as { retrying?: boolean }).retrying === true) {
				// An attempt the runtime asks again draws no line: its retry note follows at once, and only the attempt that ends the turn says why.
				dropTurnFailureLine();
				failedTurnModelNameRef.current = modelDisplayName({ model: String(ev.message.model ?? ""), provider: String(ev.message.provider ?? "") });
			} else if (ev.message.stopReason === "error") {
				const detail = String(ev.message.errorMessage ?? "").trim().slice(0, 300);
				// One line per turn: an attempt the runtime makes on its own (after shortening the conversation) replaces the earlier line.
				dropTurnFailureLine();
				const errorLineId = turnLineId(failureLineId);
				streamErrorLineIdRef.current = errorLineId;
				// A context overflow is a size problem, not a sign-in problem: the
				// "check AI setup" advice would send the user to the wrong place.
				// The runtime compacts the conversation on its own; what it cannot
				// shrink is the room's memory, so name that remedy.
				// The server names a sign-in or a model no longer offered when only the status said so.
				const failure = (ev as { failure?: TurnFailure }).failure;
				// Another person's answer failed: their page tells them; this one keeps a plain mark at most (forOthers).
				const forOthers = (ev as { forOthers?: unknown }).forOthers === true;
				const { contextOverflow, notOnAccount, notOffered } = failureKindOf(detail, failure);
				// A sign-in that cannot be used (the catalog may still call the
				// provider signed in): the one notice with Sign in, not the raw line.
				// The provider refusing the model for this account: its plan or its
				// admin. One plain line with the way out; the raw words go to the console.
				if (notOnAccount) console.warn("[exxperts] the provider refused the model for this account:", detail);
				// The provider no longer offering the model: the line the room's model row shows, with its way out.
				if (notOffered) console.warn("[exxperts] the provider no longer offers the model:", detail);
				const turnModel = { model: String(ev.message.model ?? ""), provider: String(ev.message.provider ?? "") };
				failedTurnModelNameRef.current = modelDisplayName(turnModel);
				noteAiFailed(turnModel, notOnAccount ? "not-on-account" : notOffered ? "not-offered" : failure ?? "other", (ev as { quotaWay?: QuotaWay }).quotaWay);
				// Home and Settings say it too.
				if (failure === "sign-ins-closed") void refreshAiProfileStatus();
				// The server reads a key's state from the same failure; the workspace 400 is the one case the matcher above leaves out.
				const credentialKey = (ev as { credentialKey?: CredentialKey }).credentialKey;
				// Any other failure: one plain line for the cause the server read; the raw words go to the console.
				if (contextOverflow) console.warn("[exxperts] the conversation and memory are more than the model can read at once:", detail);
				else if (!notOnAccount && !notOffered && !isSignInFailure(detail) && failure !== "signed-out" && credentialKey !== "no-workspace") console.warn("[exxperts] the model could not answer:", String(ev.message.errorMessage ?? ""));
				if (!forOthers && !contextOverflow && (isSignInFailure(detail) || failure === "signed-out" || credentialKey === "no-workspace")) {
					streamErrorLineIdRef.current = null;
					noteTurnSignInFailure(detail, typeof ev.message.provider === "string" ? ev.message.provider : undefined, credentialKey);
				} else {
					const sent = [...itemsRef.current].reverse().find((item) => item.kind === "user");
					addTurnFailureLine({ kind: "system", id: errorLineId, level: "error", ...failureLineOf(String(ev.message.errorMessage ?? ""), turnModel, failure, (ev as { quotaWay?: QuotaWay }).quotaWay, sent?.kind === "user" ? sent : undefined), ...(forOthers ? { forOthers: true as const } : {}) });
				}
			} else if ((ev as { failure?: TurnFailure }).failure === "empty-answer") {
				const turnModel = { model: String(ev.message.model ?? ""), provider: String(ev.message.provider ?? "") };
				const errorLineId = turnLineId(failureLineId);
				streamErrorLineIdRef.current = errorLineId;
				addTurnFailureLine({ kind: "system", id: errorLineId, level: "error", ...failureLine(turnFailureLine(modelDisplayName(turnModel) || "This model", "empty-answer"), "above"), failure: "empty-answer", provider: turnModel.provider, ...((ev as { forOthers?: unknown }).forOthers === true ? { forOthers: true as const } : {}) });
			}
			// A turn that ran out of output budget owes the room an explanation.
			// The starved shape (stopReason "length", nothing user-visible in the
			// content) renders as literally nothing without this — the reducer has
			// no text to open a bubble with, so the room went silent and the
			// composer just came back. Same line as the provider-error case above,
			// one per turn (turn frames replay on reattach), and never on the Stop
			// path, which writes its own interrupted note.
			{
				const outputLimitNotice = outputLimitNoticeForTurn({
					message: ev.message,
					persistentRoom: !!persistentChatRef.current,
					turnCancelling: turnCancellingRef.current,
					alreadyShown: outputLimitNoticeShownRef.current,
				});
				if (outputLimitNotice) {
					// Asked again by the app, the second answer may earn a line of its own.
					outputLimitNoticeShownRef.current = outputLimitNotice !== REPEATED_ASKED_AGAIN_NOTICE && outputLimitNotice !== THOUGHT_ASKED_AGAIN_NOTICE;
					setItems((s) => {
						// A reattach replays the turn's frames over a transcript that
						// may already hold this line (it was persisted before the
						// leave, and only the assistant/tool tail is superseded).
						// Nothing since the last user item means the same turn.
						const lastUserIndex = s.map((it) => it.kind).lastIndexOf("user");
						const alreadySaid = s.some((it, index) => index > lastUserIndex && it.kind === "system" && it.text === outputLimitNotice);
						// On a shared server every page draws it for the turn and saves it: named by the turn, it is one line. The server lands no such
						// line, so the name is the page's alone, outside the server's forms (thread-items-by-id.ts).
						return alreadySaid ? s : [...s, { kind: "system", id: turnLineId((key) => `${key}-limit`), text: outputLimitNotice, level: "info" }];
					});
				}
			}
			dispatchStream({ type: "message_end", finalText: extractAssistantText(ev.message), stopReason: ev.message.stopReason, ...(ev.message.repeatedItself === true ? { shortened: true } : {}), now, ...(typeof ev.echoOf === "string" && ev.echoOf ? { echoOf: ev.echoOf } : {}) });

			// The steps the model started while writing take their whole arguments; a provider that sent no start makes them now.
			const content = ev.message.content as any[] | undefined;
			voice.feed.tools(content);
			if (Array.isArray(content)) {
				for (const c of content) {
					if (c?.type === "toolCall") placeToolStep(String(c.id ?? c.toolCallId ?? ""), String(c.name ?? ""), c.arguments ?? c.args ?? {}, "running");
				}
			}
			return;
		}

		if (ev.type === "message_end" && ev.message?.role === "toolResult") {
			const msg = ev.message;
			const isError = !!msg.isError;
			const text = extractText(msg);
			const details = msg.details;
			const hidden = hiddenRoutineToolByIdRef.current.get(msg.toolCallId);
			if (hidden) {
				hiddenRoutineToolByIdRef.current.delete(msg.toolCallId);
				if (!isError) return;
				setItems((s) => [...s, { kind: "tool", id: hidden.itemId ?? nid(), name: hidden.name, args: hidden.args, status: "error", result: text }]);
				return;
			}
			// The server sends a card's yes once it has changed the room, so what reads the room reads it again now.
			if (roomAskYes(details)) setRoomSettingsChanged((count) => count + 1);
			// A file of the room's own the step wrote or edited: Attachments, and an open preview of it, show the new bytes.
			const changedFile = isError ? null : roomFileChanged(details);
			if (changedFile) {
				void refreshRoomFiles();
				const pane = rightPaneRef.current;
				if (pane?.kind === "artifactViewer" && pane.artifact.relativePath === `files/${changedFile}`) setViewerReloadNonce((n) => n + 1);
			}
			const itemId = toolByIdRef.current.get(msg.toolCallId);
			if (!itemId) return;
			setItems((s) =>
				s.map((it) =>
					it.id === itemId && it.kind === "tool"
						? { ...it, status: isError ? "error" : "done", result: text, details }
						: it,
				),
			);
			return;
		}

		if (ev.type === "tool_execution_start" && typeof ev.startedAt === "number") {
			// On a shared server the two clocks can differ: a live step began now in this browser's clock, and a replayed one
			// moves by the difference the reattach frame or the last live step showed, never into the future.
			if (!reattachReplayDrainRef.current) serverClockAheadRef.current = ev.startedAt - Date.now();
			const startedAt = Math.min(Date.now(), ev.startedAt - serverClockAheadRef.current);
			const itemId = toolByIdRef.current.get(ev.toolCallId);
			if (itemId) setItems((s) => s.map((it) => (it.id === itemId && it.kind === "tool" ? { ...it, startedAt } : it)));
			return;
		}

		// A connector call names what it uses as the person knows it before it ends: the running step reads it from here.
		const placed = ev.type === "tool_execution_update" ? connectorPlaced(ev.details) : null;
		if (placed) {
			const itemId = toolByIdRef.current.get(ev.toolCallId);
			if (itemId) setItems((s) => s.map((it) => (it.id === itemId && it.kind === "tool" && (it.status === "writing" || it.status === "running") ? { ...it, details: { ...(it.details ?? {}), ...placed } } : it)));
			return;
		}

		// A command waiting for the app's Python says so on its running step until the wait ends.
		const pythonWait = ev.type === "tool_execution_update" ? pythonWaitOf(ev.details) : null;
		if (pythonWait) {
			const itemId = toolByIdRef.current.get(ev.toolCallId);
			if (itemId) setItems((s) => s.map((it) => (it.id === itemId && it.kind === "tool" && (it.status === "writing" || it.status === "running") ? { ...it, details: { ...(it.details ?? {}), pythonWait } } : it)));
			return;
		}

		// The room's own computer on its way: the step that asked for it says how far it is.
		const computerWait = ev.type === "tool_execution_update" ? computerWaitOf(ev.details) : null;
		if (computerWait) {
			const itemId = toolByIdRef.current.get(ev.toolCallId);
			if (itemId) setItems((s) => s.map((it) => (it.id === itemId && it.kind === "tool" && (it.status === "writing" || it.status === "running") ? { ...it, details: { ...(it.details ?? {}), computerWait } } : it)));
			return;
		}

		// The room's browser has a page to look at, or the room waits for the person to give it back.
		const browserNow = ev.type === "tool_execution_update" ? browserStepNowOf(ev.details) : null;
		if (browserNow) {
			const itemId = toolByIdRef.current.get(ev.toolCallId);
			const at = typeof ev.details.at === "number" ? Math.min(Date.now(), ev.details.at - serverClockAheadRef.current) : Date.now();
			if (itemId) setItems((s) => s.map((it) => (it.id === itemId && it.kind === "tool" ? withBrowserNow(it, browserNow, at) : it)));
			return;
		}

		// A step's end, by the same clock as its start: its row shows how long it took.
		if (ev.type === "tool_execution_end" && typeof ev.endedAt === "number") {
			const endedAt = Math.min(Date.now(), ev.endedAt - serverClockAheadRef.current);
			const itemId = toolByIdRef.current.get(ev.toolCallId);
			voice.feed.toolEnds();
			readRoomJobsIfOneWaits();
			if (itemId) setItems((s) => s.map((it) => (it.id === itemId && it.kind === "tool" && it.startedAt !== undefined ? { ...it, endedAt: Math.max(it.startedAt, endedAt) } : it)));
			return;
		}

		if (ev.type === "agent_start") {
			// The room took the message this turn answers.
			sendTaken(turnKeyRef.current);
			// A replayed start is the turn the room still runs, which may be the one stopping.
			if (!reattachReplayDrainRef.current) forgetStoppedTurnRead();
			setBusy(true);
			busyRef.current = true;
		}
		// A failed attempt the runtime asks again: its retry frames follow, so the turn goes on and Stop stays.
		if ((ev.type === "agent_end" && (ev as { retrying?: boolean }).retrying !== true) || ev.type === "auto_retry_end") {
			setBusy(false);
			busyRef.current = false;
			setAnswersEnded((ended) => ended + 1);
			continuedLineRef.current = null;
			if (ev.type === "agent_end") turnCutByStopRef.current = (ev as { stoppedByServer?: boolean }).stoppedByServer === true;
			// The frame that ends the turn, as the server reads it: the run's end, or a retry wait that Stop or a failure cut short.
			const followed = followedTurnRef.current;
			if (followed && followed.heldBeforeNext === null) void showFollowedLanding(wsRef.current, followed.turnId);
			retryNoticeIdRef.current = null;
			// The turn is over: a step it never finished (a provider's search its failure cut) stops with it.
			setItems((s) => stopWorkInFlight(withoutRetryNotes(s).filter((item) => !isTurnRunningNote(item))));
			// The server says why a turn ended early, so the line is the same in every window that watched it.
			const endedBy = readTurnEndedBy((ev as { endedBy?: unknown }).endedBy);
			const failed = endedBy === "failed" || (!endedBy && attemptEndedRef.current === "error");
			if ((failed || (!endedBy && attemptEndedRef.current === "stop")) && !turnCancellingRef.current && !reattachReplayDrainRef.current && persistentChatRef.current) void tellEndedOutOfSight(persistentChatRef.current, failed);
			attemptEndedRef.current = null;
			if (endedBy === "next" && cutQuietRef.current) {
				// Cut before anything showed: the message joins the question, with no line.
				cutQuietRef.current = false;
				flushAssistantStream();
				setTurnCancelling(false);
				turnCancellingRef.current = false;
				setTurnInterruptedNote(null);
				turnInterruptedNoteRef.current = null;
			} else if (turnCancellingRef.current || endedBy) {
				markCurrentAssistantInterrupted(endedBy ? turnEndedLine(endedBy) : turnInterruptedNoteRef.current ?? "Response interrupted."); // not shown
				setTurnCancelling(false);
				turnCancellingRef.current = false;
				setTurnInterruptedNote(null);
				turnInterruptedNoteRef.current = null;
			}
			if (persistentChatRef.current) void refreshStatusUntilStopEnds(persistentChatRef.current);
		}
	}

	/**
	 * The room's status after a turn's end frame. The server sends that frame
	 * before it lets a stopped turn go, so a read right then can still say the
	 * turn is stopping, and the next turn would show Stop as already pressed:
	 * read again until the server no longer says so for this conversation. An
	 * open linked room, which no list holds, is read on its own.
	 */
	async function refreshStatusUntilStopEnds(chat: { agentId: PersistentAgentId; conversationId: string }): Promise<void> {
		for (let tries = 0; tries < 40; tries++) {
			let thread: PersistentAgentStatus["activeThread"] | undefined = undefined;
			if (linkedRoomRef.current?.status.id === chat.agentId) thread = (await freshRoomStatus(chat.agentId).catch(() => undefined))?.activeThread;
			else await refreshPersistentAgentStatus((statuses) => {
				thread = statuses.find((status) => status.id === chat.agentId)?.activeThread;
			});
			const stopping = thread?.threadId === chat.conversationId && thread.cancelling === true;
			if (!stopping || persistentChatRef.current?.conversationId !== chat.conversationId) return;
			await new Promise((resolve) => window.setTimeout(resolve, 250));
		}
	}

	function extractAssistantContentText(content: any): string {
		if (typeof content === "string") return content.trim();
		if (!Array.isArray(content)) return "";
		return content
			.filter((c: any) => c?.type === "text" && typeof c.text === "string")
			.map((c: any) => c.text)
			.join("")
			.trim();
	}

	function extractAssistantText(message: any): string {
		return extractAssistantContentText(message?.content);
	}

	function extractAssistantTextFromUpdate(ev: any): string {
		const event = ev?.assistantMessageEvent;
		const candidates = [
			event?.type === "text_end" ? extractAssistantContentText(event.content) : "",
			extractAssistantText(event?.partial),
			extractAssistantText(ev?.message),
		]
			.map((text) => text.trim())
			.filter(Boolean);
		return candidates.reduce((best, text) => (text.length > best.length ? text : best), "");
	}

	function extractText(result: any): string {
		if (!result) return "";
		if (typeof result === "string") return result;
		const inner = result.content ?? result.value ?? result;
		if (Array.isArray(inner)) {
			return inner.filter((c: any) => c?.type === "text").map((c: any) => c.text).join("\n");
		}
		try { return JSON.stringify(result, null, 2); } catch { return String(result); }
	}

	/** On a shared server a line every page draws for the turn is named by the turn's key, as the server names it, so every page's copy is one item. */
	function turnLineId(name: (key: string) => string): string {
		const key = turnKeyRef.current;
		return key && knownRemoteClientContext()?.sharedServer === true ? name(key) : nid();
	}

	/** The stop line, named as the server lands it: after the turn's words, or in place of them. */
	function stopLineId(items: readonly ChatItem[], reason: string): string {
		if (reason !== STOP_CUT_ANSWER_SENTENCE) return nid();
		return turnLineId((key) => (items.some((item) => item.kind === "assistant" && keyOfId(item.id) === key && item.text.trim()) ? partialLineId(key) : failureLineId(key)));
	}

	function markCurrentAssistantInterrupted(reason: string) {
		// The interrupt drains and finalizes through the reducer; the note is
		// applied synchronously to itemsRef as well because room-exit paths
		// persist the thread right after calling this.
		cancelStreamTick();
		const { state, effects } = reduceAssistantStream(streamStateRef.current, { type: "interrupt", now: performance.now() });
		commitStreamState(state);
		const upserts = new Map<string, { text: string; streaming: boolean }>();
		let interrupted: { id: string; ended: boolean } | null = null;
		for (const effect of effects) {
			if (effect.kind === "upsert") upserts.set(effect.id, { text: effect.text, streaming: effect.streaming });
			else if (effect.kind === "interrupted") interrupted = effect.id ? { id: effect.id, ended: effect.ended === true } : null;
			else if (effect.kind === "warn") console.warn(effect.message, effect.detail ?? "");
		}
		// The person's Stop marks where the answer's words end (`stoppedAt`), on a part of the newest keyed turn
		// only: a lost connection, a server stop or a displaced room leave the part for the landed answer to replace.
		const personStopped = turnCancellingRef.current;
		const withNote = (it: Extract<ChatItem, { kind: "assistant" }>): ChatItem => {
			// Already noted: the note ends its text. The answer may quote the note's words in its own.
			const words = it.text.trim() ? it.text.trimEnd() : "";
			if (words === reason || words.endsWith(`_${reason}_`)) return { ...it, streaming: false };
			const stoppedAt = personStopped && turnKeyRef.current !== null && isAnswerPartId(it.id) && keyOfId(it.id) === turnKeyRef.current ? { stoppedAt: words.length } : {};
			return { ...it, text: words ? `${words}\n\n_${reason}_` : reason, streaming: false, ...stoppedAt };
		};
		const drops = streamDropsOf(effects);
		const update = (s: ChatItem[]) => {
			let next = applyStreamUpserts(upserts, s, drops);
			const last = next.at(-1);
			// The Stop came as the message ended: its part takes the note while nothing came after it.
			const endedPart = interrupted?.ended && personStopped && last?.id === interrupted.id && last.kind === "assistant" ? last : null;
			if (endedPart) {
				next = next.map((it) => (it === endedPart ? withNote(endedPart) : it));
			} else if (interrupted && !interrupted.ended) {
				const openId = interrupted.id;
				next = next.map((it) => (it.id === openId && it.kind === "assistant" ? withNote(it) : it));
			} else if (isStopLine(reason) && last?.kind === "assistant") {
				// Stop put the answer on screen whole and closed it before the turn ended: the line is still that answer's own,
				// kept in its text as a saved stopped answer has it, so it shows under the text and above the copy button.
				next = next.map((it) => (it === last && it.kind === "assistant" && answerStopNote(it.text).stopLine === null ? withNote(it) : it));
			} else if (!next.slice(next.map((it) => it.kind).lastIndexOf("user") + 1).some((it) => it.kind === "system" && it.text === reason)) {
				// Once per turn: an earlier turn's Stop line, a handed-back one included, says nothing of this one.
				next = [...next, { kind: "system" as const, id: stopLineId(next, reason), text: reason }];
			}
			return stopWorkInFlight(withoutStopLineUnderStoppedCard(next));
		};
		itemsRef.current = update(itemsRef.current);
		setItems(update);
	}

	// A reconnect that gave up said the newest answer was cut; the room's
	// refusal proves it is still being written, which the notice says. The
	// note goes from the screen only, as this window saves nothing until the
	// answer's landing, which replaces the partial answer whole. An earlier
	// answer that really was cut keeps its note.
	function dropConnectionLostNote() {
		const staleNote = `\n\n_${CONNECTION_LOST_NOTE}_`;
		const update = (s: ChatItem[]) => {
			const newestTurn = s.map((it) => it.kind).lastIndexOf("user");
			return s.flatMap((it, i): ChatItem[] => {
				if (i < newestTurn) return [it];
				if (it.kind === "assistant" && it.text === CONNECTION_LOST_NOTE) return [];
				if (it.kind === "assistant" && it.text.endsWith(staleNote)) return [{ ...it, text: it.text.slice(0, -staleNote.length) }];
				return it.kind === "system" && it.text === CONNECTION_LOST_NOTE ? [] : [it];
			});
		};
		itemsRef.current = update(itemsRef.current);
		setItems(update);
	}

	function waitForCurrentTurnToSettle(timeoutMs = 2500): Promise<void> {
		const startedAt = Date.now();
		return new Promise((resolve) => {
			const tick = () => {
				if (!busyRef.current || Date.now() - startedAt >= timeoutMs) {
					resolve();
					return;
				}
				window.setTimeout(tick, 50);
			};
			tick();
		});
	}

	/** The passing note about a running answer, once the room's turn is over by the server's word; a turn this page runs ends it on its own end frame. */
	async function dropTurnRunningNoteOnceSettled(agentId: PersistentAgentId): Promise<void> {
		for (let tries = 0; tries < 120; tries++) {
			await new Promise((resolve) => window.setTimeout(resolve, 1000));
			if (persistentChatRef.current?.agentId !== agentId || !itemsRef.current.some(isTurnRunningNote) || busyRef.current) return;
			const status = await freshRoomStatus(agentId).catch(() => undefined);
			if (status && status.activeThread?.inFlight !== true) {
				setItems((s) => s.filter((item) => !isTurnRunningNote(item)));
				return;
			}
		}
	}

	/** Retry notes: at most one while a retry runs (`keepId`), none once the turn ends, also above a message sent meanwhile. */
	function withoutRetryNotes(items: ChatItem[], keepId?: string): ChatItem[] {
		return items.filter((item) => item.kind !== "system" || item.id === keepId || !isRetryNote(String(item.text ?? "")));
	}

	/**
	 * A failed question went back to its sender as their not-sent message (`held`), or back to the room's line: it goes here
	 * with what its attempt left, and the line under it says where it is.
	 */
	function takeAwayReturnedQuestion(id: string, held: boolean, heldId = id): void {
		const current = itemsRef.current;
		const at = current.findIndex((item) => item.id === id && item.kind === "user");
		if (at < 0) return;
		const next = current.findIndex((item, index) => index > at && item.kind === "user");
		const tail = current.slice(at + 1, next < 0 ? undefined : next);
		if (!tail.every(leftByFailedAttempt)) return;
		const line = tail.filter((item) => item.kind === "system" && item.level === "error").pop();
		// On the desktop the line is its one sender's: it stands under their message and says it wasn't sent.
		const heldWords = knownRemoteClientContext()?.sharedServer === true ? undefined : MESSAGE_NOT_SENT;
		// Marked with its held copy's id, so that copy's cause is not said again (sayHeldCauses) and a Try again pressed
		// before the room opened sends that copy.
		handBack([current[at]!, ...tail.filter((item) => item.kind !== "system")], (s) => s.map((item) => (line && item.id === line.id && item.kind === "system" ? { ...lineWithMessage(item, held ? "held" : "back", heldWords), returnedId: heldId } : item)), true);
	}

	/** The failed question the server said it holds for its sender, once the list of held messages has it. */
	function takeAwayHeldQuestion(): void {
		const id = returnedQuestionRef.current;
		returnedQuestionRef.current = null;
		if (id !== null) takeAwayReturnedQuestion(id, true);
	}

	/**
	 * A not-sent message whose failure no line says yet (it failed while nobody was in the room): its line, from the cause
	 * the server kept with it, in our own words for that kind, or the key or sign-in notice where that says it. Marked with
	 * the message's id, so a later list or open says it no more. On a shared server the conversation is everyone's: the
	 * line is its sender's alone, never saved, and said on each open while the message is not sent.
	 */
	function sayHeldCauses(held: unknown): void {
		if (!Array.isArray(held)) return;
		const shared = knownRemoteClientContext()?.sharedServer === true;
		for (const entry of held) {
			const { id, from, text, notSent, cause, saidEarlier } = (entry ?? {}) as { id?: unknown; from?: unknown; text?: unknown; notSent?: unknown; saidEarlier?: unknown; cause?: { failure?: unknown; model?: { provider?: unknown; model?: unknown }; quotaWay?: QuotaWay; gatewayFind?: unknown; notice?: unknown; key?: unknown; stopped?: unknown } };
			if (notSent !== true || typeof id !== "string" || !cause || typeof cause !== "object") continue;
			const ids = typeof from === "string" ? [id, from] : [id];
			// Its bubble still shown (the list came before the room's word, or the app ended before the conversation kept it):
			// it leaves the conversation, and the failure's line there, if any, says where it is.
			if (typeof from === "string" && itemsRef.current.some((item) => item.kind === "user" && item.id === from)) takeAwayReturnedQuestion(from, true, id);
			if (cause.stopped === true) continue;
			const current = itemsRef.current;
			// Said already (here, or in a closed part of the chat), or its bubble is still the conversation's (more than failed attempts follow it).
			if (saidEarlier === true || current.some((item) => (item.kind === "system" && typeof item.returnedId === "string" && ids.includes(item.returnedId)) || (item.kind === "user" && ids.includes(item.id)))) continue;
			const provider = typeof cause.model?.provider === "string" ? cause.model.provider : persistentChatRef.current?.model.provider ?? "";
			if (cause.notice === true) {
				const key = cause.key === "missing" || cause.key === "refused" || cause.key === "no-workspace" ? { key: cause.key as CredentialKey } : {};
				if (signedOutProviderRef.current === null) setTurnSignedOut((shown) => shown ?? { provider, ...key });
				continue;
			}
			const model = { provider, model: typeof cause.model?.model === "string" ? cause.model.model : persistentChatRef.current?.model.model ?? "" };
			const failed = failureLineOf("", model, typeof cause.failure === "string" ? (cause.failure as TurnFailure) : undefined, cause.quotaWay, { text: typeof text === "string" ? text : "" }, true, isGatewayFind(cause.gatewayFind) ? cause.gatewayFind : undefined);
			const line: ChatItem = { kind: "system", id: nid(), level: "error", ...lineWithMessage(failed, "held", shared ? undefined : MESSAGE_NOT_SENT), returnedId: id, ...(shared ? { passing: true as const } : {}) };
			itemsRef.current = [...itemsRef.current, line];
			setItems((s) => [...s, line]);
		}
	}

	/** What a message's bubble shows: its words and the names of its files. */
	function shownOf(bubble: Extract<ChatItem, { kind: "user" }>): { text: string; files: string[] } {
		return { text: bubble.text, files: (bubble.attachments ?? []).map((file) => file.name) };
	}

	/**
	 * The room refused this page's message, named by its id, before its turn began: its bubble leaves the conversation
	 * (`andThen` changes the rest in the same step) and it shows as not sent, with its files, never back in the box.
	 * False when the page sent no message of that id.
	 */
	function refusedSend(id: unknown, andThen?: (s: ChatItem[]) => ChatItem[]): boolean {
		if (typeof id !== "string" || !id) return false;
		const bubble = itemsRef.current.find((item): item is Extract<ChatItem, { kind: "user" }> => item.kind === "user" && item.id === id);
		const known = sendRefused(id, bubble && shownOf(bubble)) !== null;
		if (bubble || andThen) handBack(bubble ? [bubble] : [], andThen, true);
		return known;
	}

	/**
	 * Takes handed-back items out of the conversation and records them as
	 * removed on purpose in the same step, so neither a late save nor a
	 * reconnect's copy brings them back. `andThen` changes the rest of the
	 * list in the same update. `notSent`: shown not sent, so the server takes
	 * them out only while it has not sent them on since (a stale mark from
	 * before a Try again never takes out the message sent again).
	 */
	function handBack(items: readonly ChatItem[], andThen: (s: ChatItem[]) => ChatItem[] = (s) => s, notSent = false): void {
		const chat = persistentChatRef.current;
		const ids = new Set(items.map((item) => item.id));
		if (chat && ids.size) pendingRemovalsRef.current.add(chat.agentId, chat.conversationId, [...ids], notSent);
		const update = (s: ChatItem[]) => andThen(ids.size ? s.filter((item) => !ids.has(item.id)) : s);
		itemsRef.current = update(itemsRef.current);
		setItems(update);
	}

	/**
	 * The newest message, when it is one's own typed text and an edit could
	 * take it: the room idle and not shortening, no edit on its way, and no
	 * queued or held message waiting (the edit would go before it).
	 */
	function newestOwnTypedMessageId(): string | null {
		if (busy || shortening || persistentRoomInFlight || !connected || turnLink !== "live" || lastEdit?.phase === "sent" || outgoing.length > 0) return null;
		const newest = [...items].reverse().find((item) => item.kind === "user");
		// Another person's message is theirs; one that names nobody is as before.
		if (!newest || newest.kind !== "user" || newest.attachments?.length || !newest.text.trim() || (newest.sender && newest.sender.is !== "you")) return null;
		// One that carried another room's answer to the model: the room refuses its edit, as Delete is never offered on it.
		if (!deletableMessages(items).has(newest)) return null;
		return newest.id;
	}

	/** The newest message, when it may be edited: nothing shortened since, and no edit refused on it. */
	function editableMessageId(): string | null {
		// An edit takes back an answer: in a room shared with anyone else nobody edits (the server refuses it too), and
		// elsewhere it is the owner's and editors' (roomControls).
		const sharing = currentPersistentStatus?.sharing;
		if (sharing?.withOthers || !roomControls(sharing).changes) return null;
		const id = newestOwnTypedMessageId();
		return id === editBlockedId ? null : id;
	}

	/** In a room shared with anyone else, the message whose Edit would be offered elsewhere: it says how to correct it instead. */
	function editHintMessageId(): string | null {
		return currentPersistentStatus?.sharing?.withOthers ? newestOwnTypedMessageId() : null;
	}

	function startEdit(id: string): void {
		const bubble = itemsRef.current.find((item) => item.id === id);
		if (!bubble || bubble.kind !== "user") return;
		setLastEdit({ phase: "editing", id, text: bubble.text, of: persistentChatRef.current?.conversationId });
	}

	/** Cancel: everything as it was. A sent edit is the server's to take or refuse. */
	function cancelEdit(): void {
		if (lastEditRef.current?.phase === "editing") setLastEdit(null);
	}

	/** Send the edited text in place of the newest message. Never with files: an edit is typed text only. */
	function sendEdit(text: string): boolean {
		const was = lastEditRef.current;
		if (was?.phase !== "editing" || !text.trim()) return false;
		// Refused here as the room would refuse it, and the words stay.
		if (tooLongHere(text)) {
			setBoxNotice((notice) => ({ key: (notice?.key ?? 0) + 1, words: said(MESSAGE_TOO_LONG_WORDS) }));
			return false;
		}
		return sendMessage(text, { attachments: [], memoryOff: false }, { replaces: was.id, text: was.text });
	}

	/** The server took the edit: the replaced message and its answer leave the conversation, and the line says what was not undone. */
	function applySentEdit(replaces: string, notUndone: { id: string; text: string } | null): void {
		const sent = lastEditRef.current;
		if (sent?.phase !== "sent" || sent.replaces !== replaces) {
			// On a shared server another page's edit took: its old message and what followed it, up to the new question, go here too.
			if (knownRemoteClientContext()?.sharedServer === true) applyOtherPagesEdit(replaces, notUndone);
			return;
		}
		setLastEdit(null);
		const gone = itemsRef.current.filter((item) => sent.oldIds.includes(item.id));
		// The server's line, under the id its landing saves it with.
		handBack(gone, (s) => {
			if (!notUndone || s.some((item) => item.id === notUndone.id)) return s;
			const at = s.findIndex((item) => item.id === sent.newId);
			const line: ChatItem = { kind: "system", id: notUndone.id, text: notUndone.text, level: "info" };
			return at < 0 ? [...s, line] : [...s.slice(0, at), line, ...s.slice(at)];
		});
	}

	/** Another page's edit, as `applySentEdit` applies this page's own: the new question is the running answer's (its start frame named it). */
	function applyOtherPagesEdit(replaces: string, notUndone: { id: string; text: string } | null): void {
		const shown = itemsRef.current;
		const from = shown.findIndex((item) => item.id === replaces);
		if (from < 0) return;
		const newId = turnKeyRef.current;
		const to = newId ? shown.findIndex((item) => item.id === newId) : -1;
		const gone = shown.slice(from, to > from ? to : shown.length);
		handBack(gone, (s) => {
			if (!notUndone || s.some((item) => item.id === notUndone.id)) return s;
			const at = newId ? s.findIndex((item) => item.id === newId) : -1;
			const line: ChatItem = { kind: "system", id: notUndone.id, text: notUndone.text, level: "info" };
			return at < 0 ? [...s, line] : [...s.slice(0, at), line, ...s.slice(at)];
		});
	}

	/** The server refused the edit (the room moved on meanwhile): the old message and answer stay, the edit's words are not sent. */
	function refuseSentEdit(replaces: string, shared: boolean): void {
		const sent = lastEditRef.current;
		if (sent?.phase !== "sent" || sent.replaces !== replaces) return;
		setLastEdit(null);
		// Refused as the room is shared, the message itself can still be edited once nobody else is in the room.
		if (!shared) setEditBlockedId(sent.replaces);
		const bubble = itemsRef.current.find((item) => item.id === sent.newId);
		// Shared now, the conversation is everyone's: the refusal is said to this person alone, so it is a passing note, never saved.
		handBack(bubble ? [bubble] : [], (s) => [...s, shared ? { kind: "system", id: nid(), text: SHARED_ROOM_EDIT_WORDS.refused, level: "info", passing: true } : { kind: "system", id: nid(), text: EDIT_REFUSED_LINE, level: "info" }], true);
		// The edit's words are not sent; the old message stays as it was.
		sendRefused(sent.newId, { text: sent.text, files: [] });
		setBusy(false);
		busyRef.current = false;
	}

	/** The room refused the message this page just sent: it is not sent, under the room's line, and an edit's old message and answer stay. */
	function refusePrompt(id: string, line: string): void {
		if (!itemsRef.current.some((item) => item.kind === "user" && item.id === id)) return;
		if (lastEditRef.current?.phase === "sent" && lastEditRef.current.newId === id) setLastEdit(null);
		refusedSend(id, (s) => [...s, { kind: "system", id: nid(), text: line, level: "info" }]);
		setBusy(false);
		busyRef.current = false;
	}

	/** The room refused this page's Stop: the answer runs on, so it is not marked stopped, and the room's line says why. */
	function refuseStop(line: string): void {
		// A cut for a message, refused: the answer goes on from where it stood, and the message waits for its end.
		const freeze = answerFreezeRef.current;
		if (freeze?.cut) {
			answerFreezeRef.current = null;
			cutQuietRef.current = false;
			for (const action of freeze.backlog) dispatchStream(action);
			scheduleStreamTick();
		}
		setTurnCancelling(false);
		turnCancellingRef.current = false;
		setTurnInterruptedNote(null);
		turnInterruptedNoteRef.current = null;
		if (line) setItems((s) => [...s, { kind: "system", id: nid(), text: line, level: "info" }]);
	}

	async function abortCurrentTurn(options: { leaveAfter?: boolean } = {}): Promise<void> {
		const ws = wsRef.current;
		if (!ws || ws.readyState !== WebSocket.OPEN) return;
		setTurnCancelling(true);
		turnCancellingRef.current = true;
		const note = options.leaveAfter ? "Response interrupted because you left the room." : STOPPED_LINE; // not shown
		setTurnInterruptedNote(note);
		turnInterruptedNoteRef.current = note;
		ws.send(JSON.stringify({ type: "abort" }));
		await waitForCurrentTurnToSettle(options.leaveAfter ? 1200 : 2500);
	}

	const send = (text: string): boolean => sendFromBox(text, false);
	const sendNowFromBox = (text: string): boolean => sendFromBox(text, true);

	/** What the person said goes as a message of its own, with the box's files; the words typed in the box stay there. `completes`: the message they only paused in, which it replaces. */
	function sendSpoken(text: string, completes?: string): boolean {
		if (roomAnswering() || messagesWait || catchingUpRef.current || turnLinkRef.current !== "live") return false;
		if (completes) {
			// The page still draws the stopped answer: a moment later it can tell whether the message may be replaced.
			if (busy) return false;
			const half = editableMessageId();
			if (half && itemsRef.current.some((item) => item.id === half && item.kind === "user" && item.text === completes)) return sendMessage(text, { attachments: [], memoryOff: false }, { replaces: half, text: completes });
		}
		const box = currentBox();
		if (!sendMessage(text, null)) return false;
		// What it replied to has gone with it, as the box's files have.
		if (boxHolds(box)) setComposerPrefill({ ...box, quotes: [] });
		return true;
	}

	/** The question offered once an app is connected: asked in the room behind the windows, or put in its box where the room can't take it now. */
	function askFromConnect(text: string): void {
		setSettingsOverlay(null);
		setRoomSettingsOpen(false);
		if (!sendSuggested(text) && !boxHolds(currentBox())) setComposerPrefill({ ...EMPTY_BOX, text });
	}

	/** Words pressed go alone: what the box holds, its files and any waiting transfer stay for the person's own message. */
	function sendSuggested(text: string): boolean {
		if (roomAnswering() || messagesWait || catchingUpRef.current || turnLinkRef.current !== "live") return false;
		return sendMessage(text, { attachments: [], memoryOff: false });
	}

	/** Whether the room answers now, as the send path must know it before the next render. */
	function roomAnswering(): boolean {
		return busyRef.current || turnCancellingRef.current || roomInFlightRef.current;
	}

	/** What the box holds now: its text and the room on its label. */
	function currentBox(): BoxDraft {
		// What Enter was pressed on while the room opens is unsent until it goes, so it is kept with the rest.
		const text = withHeld(persistentChatRef.current?.agentId, textareaRef.current?.value ?? "");
		return { text, asking: boxAskingRef.current, note: boxNoteRef.current, answers: text.trim() ? boxAnswersRef.current : null, begun: currentDraftStartedAt() ?? undefined, quotes: boxQuotes() };
	}

	/** Puts words meant for this room under what stands in the box. A question to another room or a long job's answer there becomes a message to this one: Enter would send these words there too. */
	function wordsToBox(words: string): void {
		const box = currentBox();
		setComposerPrefill({ ...box, asking: null, answers: null, text: [box.text, words].filter((each) => each.trim()).join("\n\n") });
		setComposerResetNonce((value) => value + 1);
	}

	function boxHolds(box: BoxDraft): boolean {
		return !!box.text.trim() || box.asking !== null || !!box.quotes?.length;
	}

	/** Leaving a room: what its box holds waits for the next open. A box no longer mounted parks nothing and clears nothing; one hidden behind a pass's frame still parks.
	 *  Not `leaving` (a page that may go away while the room stays open): only `drafts` is written, and Home's words still go. */
	function parkBox(agentId: PersistentAgentId, drafts = roomDraftsRef.current, leaving = true, gone = false): void {
		if (!textareaRef.current) return;
		if (leaving) { voice.feed.leave(gone); aloud.stop(); }
		// What Enter was pressed on while the room opened is in it with what it replies to.
		const now = currentBox(), box: BoxDraft = { ...now, quotes: joinQuotes(heldQuotes(agentId), now.quotes) };
		// Sent in this room's own frame, gone back to before it was left, those words are with the frame's too: once is enough.
		const inFrame = [...frameDraftsRef.current].find(([, typed]) => draftRoomOf(typed.to, typed.linked) === agentId && withoutHeld(agentId, typed.words) !== typed.words);
		if (leaving && inFrame) {
			const [key, { base, words }] = inFrame, own = withoutHeld(agentId, box.text);
			box.text = !own.trim() || own === base ? words : `${own}\n${words}`;
			frameDraftsRef.current.delete(key);
		}
		if (leaving) heldPutAway(agentId);
		const held = heldDraftRef.current?.agentId === agentId ? heldDraftRef.current : null;
		if (held && !leaving) {
			drafts.set(agentId, held.draft);
			return;
		}
		if (leaving) setBoxesParked((times) => times + 1);
		if (leaving && sendFromHomeRef.current?.agentId === agentId) sendFromHomeRef.current = null;
		if (held) {
			// Left before Home's words had gone: what the box holds waits parked for the room's next open, and the draft
			// kept apart is parked whole.
			heldDraftRef.current = null;
			if (box.text.trim()) parkHomeWords(agentId, box.text.trim(), false);
			roomDraftsRef.current.set(agentId, held.draft);
			return;
		}
		const chat = persistentChatRef.current;
		if (boxHolds(box)) drafts.set(agentId, { box, conversationId: chat?.agentId === agentId ? chat.conversationId : null });
		else drafts.delete(agentId);
	}

	/** The page may go away now: the open room's box, the parked drafts and what was typed in a passing room's frame wait
	 *  for the page that comes after it. False when some can't wait: the tab couldn't keep them, the page doesn't know
	 *  whose it is, or they are for a private side whose id isn't known yet. */
	function keepUnsentWords(): boolean {
		const drafts = new Map(roomDraftsRef.current);
		const open = persistentChatRef.current;
		if (open) parkBox(open.agentId, drafts, false);
		const placed = parkFrameWords(drafts);
		// What waits for a phone's connection is on this page alone: it comes back as begun, above what stands in the box.
		const waits = new Map([...leftWords()].map(([room, { conversation, messages }]) => [room, { conversation, words: messages.map((message) => message.text) }]));
		if (open && sendsWaitNow()) {
			const words = waitsOnlyHere();
			if (words.length) waits.set(open.agentId, { conversation: open.conversationId, words });
		}
		for (const [room, { conversation, words }] of waits) {
			const begun = drafts.get(room);
			const box = begun?.box ?? EMPTY_BOX;
			drafts.set(room, { box: { ...box, text: [...words, box.text].filter((each) => each.trim()).join("\n\n") }, conversationId: begun?.conversationId ?? conversation });
		}
		// Before the list of rooms is there, the address tells a temporary chat.
		return keepWords(drafts, sendsToKeep(), (room) => { const status = roomStatusOf(room); return status ? status.temporary === true : /^temporary-chat(?:-\d+)?$/.test(room); }) && placed;
	}

	function draftsBack(): Promise<void> {
		return draftsBackRef.current ??= keptWords().then(async ({ drafts, sends }) => {
			sendsBack(sends);
			const here = new Map([...roomDraftsRef.current].filter(([agentId]) => drafts.some(([room]) => room === agentId)));
			for (const [agentId, draft] of await oneDraftEach([...here, ...drafts], conversationForgotten)) {
				// Written on while that was asked.
				const since = roomDraftsRef.current.get(agentId);
				roomDraftsRef.current.set(agentId, since && since !== here.get(agentId) ? joined(since, draft) : draft);
			}
		});
	}

	// On a shared server another page may have pressed Forget meanwhile, and so it may since a window was closed: a draft this page parked in a conversation
	// Forget closed goes with it, and true says so. A read that fails keeps the draft.
	async function parkedDraftForgotten(agentId: PersistentAgentId): Promise<boolean> {
		await draftsBack();
		const parked = roomDraftsRef.current.get(agentId);
		if ((knownRemoteClientContext()?.sharedServer !== true && !parked?.left) || !parked?.conversationId || !await conversationForgotten(agentId, parked.conversationId)) return false;
		roomDraftsRef.current.delete(agentId);
		return true;
	}
	async function conversationForgotten(agentId: PersistentAgentId, conversationId: string): Promise<boolean> {
		try {
			const record = await fetchPersistentAgentThread(agentId, conversationId);
			return record.state === "closed" && record.closedReason === "memento";
		} catch {
			return false;
		}
	}

	/**
	 * The box a room opens with, called once the open has committed (its parked draft checked against Forget, its
	 * conversation saved), as `homeLanding` lays it out. Home's words leave their parking here, and only here: words to
	 * send wait in the box until they have gone, with the draft to put back after them (`heldDraftRef` while it waits apart).
	 */
	function openingBox(agentId: PersistentAgentId): BoxDraft | null {
		const parked = roomDraftsRef.current.get(agentId) ?? null;
		if (!homeWordsRef.current.has(agentId)) return parked?.box ?? null;
		const landing = homeLanding(agentId);
		if (landing.stays) homeWordsRef.current.set(agentId, { kept: landing.stays, sending: null });
		else homeWordsRef.current.delete(agentId);
		if (landing.send !== null) {
			if (parked && landing.apart) heldDraftRef.current = { agentId, draft: parked };
			sendFromHomeRef.current = { agentId, words: landing.send, box: landing.box.text, draft: landing.after, move: addressMovesRef.current };
		}
		return landing.box;
	}

	/** The first job a new room was made with, which waits in its box until something is said there. */
	function firstJobIn(items: readonly ChatItem[]): BoxDraft | null {
		const job = items.flatMap((item) => (item.kind === "system" && item.startedFrom?.firstJob) || []).at(0);
		return job ? { ...EMPTY_BOX, text: job } : null;
	}

	/**
	 * What a room's next open puts in its box. Home's words that land (`kept`, and words to send that a later move
	 * overtook) go above the parked draft where they go the same way (`boxTakes`); where they don't, the draft stays whole
	 * and they stay parked (`stays`). Words this very move sends go above that (`after`, the box once they have gone), or
	 * alone in the box while a draft that asks another room or writes a note waits apart (`apart`).
	 */
	function homeLanding(agentId: PersistentAgentId): { box: BoxDraft; after: BoxDraft; send: string | null; apart: boolean; stays: string } {
		const draft = roomDraftsRef.current.get(agentId)?.box ?? EMPTY_BOX;
		const home = homeWordsRef.current.get(agentId);
		const send = home?.sending && home.sending.move === addressMovesRef.current ? home.sending.words : null;
		const lands = joinWords(home?.kept ?? "", send === null ? home?.sending?.words ?? "" : "");
		const takes = boxTakes({ consult: null }, draft);
		const after = takes && lands ? { ...draft, text: draft.text.trim() ? `${lands}\n\n${draft.text}` : lands } : draft;
		const stays = takes ? "" : lands;
		if (send === null) return { box: after, after, send, apart: false, stays };
		const box = takes ? { ...after, text: after.text.trim() ? `${send}\n\n${after.text}` : send } : { ...EMPTY_BOX, text: send };
		return { box, after, send, apart: !takes, stays };
	}

	/** Words from Home for a room join those parked for it. Words to send go only on the open their move makes: an earlier
	 *  send that never went is kept, to land. */
	function parkHomeWords(agentId: PersistentAgentId, words: string, send: boolean): void {
		const waiting = homeWordsRef.current.get(agentId);
		const kept = joinWords(waiting?.kept ?? "", waiting?.sending?.words ?? "", send ? "" : words);
		homeWordsRef.current.set(agentId, { kept, sending: send ? { words, move: addressMovesRef.current } : null });
	}

	/** Home's words one under the other; the same words written again (Start twice) are there once. */
	function joinWords(...parts: string[]): string {
		return parts.reduce((joined, part) => {
			const words = part.trim();
			if (!words || joined === words || joined.endsWith(`\n\n${words}`)) return joined;
			return joined ? `${joined}\n\n${words}` : words;
		}, "");
	}

	/** The person's other rooms a consult can name, by id, with their names; also several of them joined (asked-rooms.ts). */
	function otherRooms(): AskableRooms {
		const here = persistentChatRef.current?.agentId;
		return new AskableRooms(mentionCandidatesRef.current.filter((room) => room.id !== here).map((room) => [room.id, room.displayName]));
	}

	/**
	 * The box's message to this room. With no answer running it goes as always.
	 * While the room answers, Enter queues it and Cmd/Ctrl+Enter (`now`) sends
	 * it now, stopping the answer at the words on screen.
	 */
	// After the person's Edit on a held message, the box's message replaces it (`replacesHeld`): the room drops it once it takes this one.
	function sendFromBox(text: string, now: boolean): boolean {
		if (answerJob(boxAnswersRef.current, text)) return true;
		const replaces = heldBeingEdited() ?? undefined;
		// What the room would refuse as the message enters is refused here, and the words stay in the box.
		const refusal = sendRefusal(text, replaces);
		if (refusal) {
			setBoxNotice((was) => ({ key: (was?.key ?? 0) + 1, words: refusal }));
			return false;
		}
		const saidTwice = (about: string) => yesInBox.current?.about === about && yesInBox.current.text.trim() === text.trim();
		// Any message is a no to the open question, and this one says yes: the card stays, and the words too.
		if (panelAsks.length > 0 && !panelAsks.some(answeredAtComputer) && stagedAttachments.length === 0 && !replaces) {
			const goesOut = panelAsks[0]!.parts !== undefined;
			const words = typedYes(text, goesOut) ? YES_IS_ON_THE_CARD : goesOut && thinksItGoes(text) ? (mayBeAWish(text) ? NOTHING_WENT_ROOM : NOTHING_WENT) : null;
			if (words && !(words === NOTHING_WENT_ROOM && saidTwice(panelAsks[0]!.requestId))) {
				yesInBox.current = { about: panelAsks[0]!.requestId, text };
				setBoxNotice((was) => ({ key: (was?.key ?? 0) + 1, words, about: panelAsks[0]!.requestId }));
				return false;
			}
		}
		if (persistentChat && panelAsks.length === 0 && heldAsks && thinksItSends(text) && !saidTwice(heldAsks)) {
			yesInBox.current = { about: heldAsks, text };
			setBoxNotice((was) => ({ key: (was?.key ?? 0) + 1, words: NOTHING_WENT_ROOM, about: heldAsks }));
			return false;
		}
		yesInBox.current = null;
		if (panelAsks[0]) sendWordsWritten(panelAsks[0]);
		if (persistentChat) wroteToRoom(persistentChat.agentId, panelAsks[0]);
		aloud.stop();
		if (keepsForTask()) {
			if (replaces || !text.trim() || queueRefusal(text, null)) return false;
			waitForRoom(text.trim(), memoryShownOff.current);
			return true;
		}
		if (lineTakesMessage()) return sendToLine(text, undefined, replaces);
		// Without a connection its words wait on this page; one with files goes as it is, for the bubble keeps their names.
		if (!roomAnswering() && !messagesWait && !(sendsWaitNow() && stagedAttachments.length === 0)) {
			const sent = sendMessage(text, null, undefined, undefined, replaces);
			if (sent) voice.feed.typed(text);
			return sent;
		}
		if (queueRefusal(text, null)) return false;
		return queueMessage(text, now, null, undefined, replaces);
	}

	/**
	 * What the person sent with Enter before the room could take it (held-send.ts), oldest first, each a message of its
	 * own: the first starts an answer, the others wait for it as if written during it. What the box holds by now stays.
	 * None leaves before the room is ready on this connection, so none is on one that is about to be replaced.
	 */
	function sendHeld(messages: readonly HeldMessage[]): ReturnType<SendHeld> {
		const box: BoxDraft = { ...currentBox(), text: textareaRef.current?.value ?? "" };
		const goes = ({ words, answers, replaces, early, quotes }: HeldMessage): boolean => {
			// It replies to what it did as Enter was pressed; the box has its own by now, which `box` puts back.
			setBoxQuotes(quotes);
			if (answers) return answerJob(answers, words);
			const refusal = sendRefusal(words, replaces ?? undefined);
			if (refusal) {
				setBoxNotice((was) => ({ key: (was?.key ?? 0) + 1, words: refusal }));
				return false;
			}
			// Begun with another room's name while this one still opened: that room is asked. Where it can't be, the words are in the box, with its label.
			const asks = early && persistentChat && !inLinkedRoom ? roomsAskedAtStart("", words, mentionCandidatesRef.current, persistentChat.agentId, knownRemoteClientContext() !== null && !mayBeOnSharedServer(), clientContext.sharedServer !== true) : null;
			if (asks) {
				if (asks.rest && !keepsForTask() && requestConsult(asks.rooms, asks.rest)) return true;
				typedEarly(persistentChat!.agentId, "");
				return false;
			}
			if (persistentChat) wroteToRoom(persistentChat.agentId, panelAsks[0]);
			aloud.stop();
			if (keepsForTask()) {
				if (replaces || queueRefusal(words, null)) return false;
				waitForRoom(words, memoryShownOff.current);
				return true;
			}
			if (lineTakesMessage()) return sendToLine(words, undefined, replaces ?? undefined);
			if (roomAnswering() || messagesWait) return !queueRefusal(words, null) && queueMessage(words, false, null, undefined, replaces ?? undefined);
			// Files put in the box since are for what is written there now.
			const sent = sendMessage(words, stagedAttachmentsRef.current.length > 0 ? { attachments: [], memoryOff: memoryShownOff.current } : null, undefined, undefined, replaces ?? undefined);
			if (sent) voice.feed.typed(words);
			return sent;
		};
		let went = 0, waits = false;
		while (went < messages.length) {
			waits = (catchingUp || catchingUpRef.current) && !keepsForTask();
			if (waits || !goes(messages[went]!)) break;
			went += 1;
		}
		setBoxQuotes(box.quotes);
		if (went > 0) {
			const back = waits ? [] : messages.slice(went);
			setComposerPrefill({ ...box, quotes: joinQuotes(...back.map((message) => message.quotes), box.quotes), text: [...back.map((message) => message.words), box.text].filter((words) => words.trim()).join("\n\n") });
			setComposerResetNonce((value) => value + 1);
		}
		return { went, waits };
	}

	/** The box's words go to a long job as the answer to its question, unless they come with a file or for another room. */
	function answerJob(question: BoxAnswer | null, text: string): boolean {
		const roomId = persistentChat?.agentId;
		if (!roomId || boxAskingRef.current !== null || stagedAttachments.length > 0 || boxQuotes().length > 0) return false;
		return sendAnswer(question, roomId, text, (error) => {
			const together = (box: BoxDraft): BoxDraft => ({ ...box, text: [text, box.text].filter((words) => words.trim()).join("\n\n"), ...(box.text.trim() ? {} : { answers: question }) });
			// The person may be in another room by now: the words wait in the one they were written in.
			if (persistentChatRef.current?.agentId !== roomId || !textareaRef.current) {
				const parked = roomDraftsRef.current.get(roomId);
				roomDraftsRef.current.set(roomId, { box: together(parked?.box ?? EMPTY_BOX), conversationId: parked?.conversationId ?? null });
				return;
			}
			setComposerPrefill(together(currentBox()));
			setComposerResetNonce((value) => value + 1);
			setBoxNotice((was) => ({ key: (was?.key ?? 0) + 1, words: error.message }));
		});
	}

	/**
	 * Why the room would refuse a new message from the box as it enters (room-held-words.ts newMessageRefusal), or null:
	 * the person's held messages here are at their limit, less the one the box's words replace, or, on a shared server,
	 * the message is longer than a held or waiting one may be.
	 */
	function sendRefusal(text: string, replaces?: string): string | null {
		const held = outgoingRef.current.filter((message) => message.state === "held" && message.id !== replaces).length;
		if (held >= MAX_HELD_MESSAGES) return said(HELD_FULL_WORDS);
		if (tooLongHere(text)) return said(MESSAGE_TOO_LONG_WORDS);
		return null;
	}

	/** On a shared server a message, or an edit, longer than a held or waiting one may be: the room refuses it as it enters. */
	function tooLongHere(text: string): boolean {
		return knownRemoteClientContext()?.sharedServer === true && text.trim().length > MAX_QUEUED_MESSAGE_CHARS;
	}

	/** Try again with a room on the box's label: it asks that room, and the box empties once the room takes the question. */
	function askFromBox(targetRoomId: string, question: string): boolean {
		// Not a room archived or deleted since it was picked: Send is off for it too.
		const replaces = heldBeingEdited();
		if (!otherRooms().has(targetRoomId) || !requestConsult(targetRoomId, question)) return false;
		// The page asks that room itself: the held message the box's words were edited from goes now.
		if (replaces) dispatchOutgoing({ type: "gone", ids: [replaces] });
		setComposerPrefill(EMPTY_BOX);
		setComposerResetNonce((value) => value + 1);
		return true;
	}

	/** What this room is doing as the person asks, for consultWaitsForAnswer. */
	function askingRoom(): AskingRoom {
		return { answering: roomAnswering(), answeringOther: answeringOtherRef.current, sharedServer: knownRemoteClientContext()?.sharedServer === true };
	}

	/**
	 * The box asks the room on its label: while this room answers, the question waits as a queued message and goes when
	 * the answer ends. On a shared server only the person's own answer holds it back: during someone else's it goes at
	 * once, as it writes nothing into this room but through its own transfers.
	 */
	function requestConsult(targetRoomId: string, question: string, now = false, memoryOff = memoryShownOff.current): boolean {
		// A linked room asks no other room: the server refuses it, and Stop could not end it.
		if (linkedRoomRef.current && linkedRoomRef.current.status.id === persistentChatRef.current?.agentId) return false;
		// Refused before it can wait in the queue, where it would hold the messages behind it.
		if (answersWaitingFull()) return false;
		// In the chat, a question that ended without its answer makes room for the next one.
		const before = consultStateRef.current;
		if (askedInChat() && (before.phase === "stopped" || before.phase === "failed") && wsRef.current?.readyState === WebSocket.OPEN) dispatchConsult({ type: "dismiss" });
		if (!consultWaitsForAnswer(askingRoom())) return handleConsultRequest(targetRoomId, question, memoryOff);
		const consult = { roomId: targetRoomId, question };
		return queueMessage(consultText(consult), now, consult, undefined, undefined, memoryOff);
	}

	// `held`: a held message sent on keeps its id; `sendOn`: the room holds it, so it never goes twice; `memoryOff`: it was
	// sent with Memory off. `replaces`: the held message the box's words were edited from. `shownOff`: the switch as the
	// page showed it when the message was written.
	function queueMessage(text: string, now: boolean, consult: Consult | null, held?: { id: string; sendOn: boolean; memoryOff: boolean }, replaces?: string, shownOff = memoryShownOff.current): boolean {
		const payload = text.trim();
		const ws = wsRef.current;
		// Not while the socket catches up: the ready's list of waiting messages would read one sent before it as held.
		if (!payload || !ws || ws.readyState !== WebSocket.OPEN || catchingUpRef.current || closedByFullSaveRef.current || turnLinkRef.current !== "live") return false;
		if (!fitsHeldLimits(outgoingRef.current, payload)) return false;
		const id = held?.id ?? nid();
		quotesGoWith(id, { box: !held && !consult });
		const started = currentDraftStartedAt();
		const declined = itemsRef.current.filter((item): item is Extract<ChatItem, { kind: "approval" }> => item.kind === "approval" && answersHere(item) && liveApprovalIdsRef.current.has(item.requestId) && messageDeclinesQuestion(item.openedAt, started));
		const memoryOff = offWins(held, { memoryOff: shownOff });
		if (consult) {
			dispatchOutgoing({ type: "add", id, text: payload, state: "consult", consult, memoryOff });
			// The consult goes to the other room, never to this one: the step it declines is told no here.
			for (const item of declined) resolveApproval(item.requestId, false, confirmApprovalLabels(item).decline);
			if (now) sendQueuedNow(id);
			return true;
		}
		// While a cut for another message settles, this one waits for the new answer; while a Stop settles, it goes as the next one.
		// Both wait on this page, which keeps them in place of the held message they were edited from.
		// With no answer running and the room taking none now, it waits as well, and goes once the room does.
		const pageWaits = (!roomAnswering() && (messagesWait || sendsWaitNow())) || cutSettling(outgoingRef.current) ? "later" : turnCancellingRef.current ? "next" : null;
		if (pageWaits) {
			dispatchOutgoing({ type: "add", id, text: payload, state: pageWaits, memoryOff, ...(replaces ? { replaces } : {}) });
			return true;
		}
		dispatchOutgoing({ type: "add", id, text: payload, state: "routing", memoryOff });
		const goesNow = now && !lineHoldsMessage() && !onItsWay(turnKeyRef.current);
		const shown = goesNow ? freezeAnswer() : answerShownChars();
		ws.send(JSON.stringify({ type: "steer", id, text: payload, timeZone: myZone(), ...quotesField(id), shown, ...(declined.length ? { declines: true } : {}), ...(goesNow ? { now: true } : {}), ...(held?.sendOn ? { sendOn: true } : {}), ...(replaces ? { replacesHeld: replaces } : {}), ...(memoryOff ? { memoryOff: true } : {}) }));
		return true;
	}

	/** Why files can't go now. */
	const filesWaitWords = (): string => (keepsForTask() ? ON_TASK_REFUSED_FILES : roomAnswering() ? QUEUE_REFUSED_FILES : SHORTENING_REFUSED_FILES);
	/**
	 * Why the box cannot queue its message while the room answers, or null: a
	 * queued message carries words only, so files wait in the box for the
	 * answer's end; and a message past the held limits
	 * (held-message-limits.ts) is one the server could not keep, a question to
	 * the room on the label (`asking`) as the server keeps it.
	 */
	function queueRefusal(text: string, asking: string | null): string | null {
		// The room's line takes files too, and keeps a message as long as a queued one.
		if (asking === null && lineTakesMessage()) return text.trim().length > MAX_QUEUED_MESSAGE_CHARS ? QUEUE_REFUSED_TOO_LONG : null;
		if (asking !== null && keepsForTask()) return ON_TASK_REFUSED_ASKING;
		if (stagedAttachmentsRef.current.length > 0 && asking === null) return filesWaitWords();
		const kept = asking === null ? text.trim() : consultText({ roomId: asking, question: text.trim() });
		return fitsHeldLimits(outgoingRef.current, kept) ? null : QUEUE_REFUSED_TOO_LONG;
	}

	/** How many characters of the message being written the page shows, as the server counts its text. */
	function answerShownChars(): number {
		const state = streamStateRef.current;
		return isAssistantStreamActive(state) && state.itemId ? state.shownBefore.length + state.displayed.length : 0;
	}

	/** Stops the reveal where it is: what has arrived shows now, and nothing more until the server says where the message goes. */
	function freezeAnswer(): number {
		cancelStreamTick();
		if (isAssistantStreamActive(streamStateRef.current)) dispatchStream({ type: "tick", now: performance.now(), mode: "drain" });
		answerFreezeRef.current ??= { backlog: [], cut: false };
		return answerShownChars();
	}

	/** The message waits after all: the answer goes on from where it stood. */
	function thawAnswer(): void {
		const freeze = answerFreezeRef.current;
		if (!freeze || freeze.cut) return;
		answerFreezeRef.current = null;
		for (const action of freeze.backlog) dispatchStream(action);
		scheduleStreamTick();
	}

	/** The answer stops for the person's messages: their Stop is not what ended it, and the line under it says so. */
	function stopForNext(quiet: boolean): void {
		answerFreezeRef.current = { backlog: [], cut: true };
		cutQuietRef.current = quiet;
		stopByPersonRef.current = false;
		setTurnCancelling(true);
		turnCancellingRef.current = true;
		setTurnInterruptedNote(STOPPED_FOR_NEXT_LINE);
		turnInterruptedNoteRef.current = STOPPED_FOR_NEXT_LINE;
	}

	/**
	 * Send now under a queued bubble (`id`), or Cmd/Ctrl+Enter in an empty box
	 * (the first queued message): the answer stops at the words on screen and
	 * that message goes now, alone; a consult goes once the answer has
	 * stopped. The others queued wait for the new answer. With no answer
	 * running (a consult chosen first runs), it goes at once, on its own.
	 */
	function sendQueuedNow(id?: string): boolean {
		const queued = queuedForAnswer(outgoingRef.current);
		const target = id ? queued.find((message) => message.id === id) : queued[0];
		if (!target || (roomAnswering() && lineHoldsMessage())) return false;
		const ws = wsRef.current;
		if (!roomAnswering()) {
			// It goes by itself once the room takes messages again.
			if (!target.consult && (messagesWait || sendsWaitNow())) return true;
			const sendsOn = target.consult ? [] : heldCopiesOf(outgoingRef.current, [target.id]);
			const sent = target.consult ? handleConsultRequest(target.consult.roomId, target.consult.question, target.memoryOff === true) : sendMessage(target.text, { attachments: [], memoryOff: target.memoryOff, sendsOn, quotesOf: target.id });
			if (sent) dispatchOutgoing({ type: "gone", ids: [target.id] }, sendsOn);
			return true;
		}
		// While the socket catches up the answer on screen is not the replayed one yet: a cut there would cut it at nothing.
		// An answer this person can't stop runs on, and the message waits for its end. So it does behind a message the room
		// has not taken yet, as without a connection: a cut there would stop no answer, only throw that message away.
		if (onItsWay(turnKeyRef.current) || turnCancellingRef.current || catchingUpRef.current || stopRefusedRef.current || !ws || ws.readyState !== WebSocket.OPEN) return true;
		const shown = freezeAnswer();
		stopForNext(shown === 0);
		dispatchOutgoing({ type: "now", id: target.id });
		ws.send(JSON.stringify({ type: "abort", shown, forNext: true }));
		return true;
	}

	/** Where the server put a message sent while the room answered (steer-route.ts SteerRouted). */
	/** `answering`: the answer is another person's, so only they add to it; the message is not sent, with a line saying whose. */
	function steerRouted(type: "steer_waiting" | "steer_cut" | "steer_refused", id: string, quiet: boolean, answering?: { name: string | null }, reason?: string, words?: string): void {
		const known = outgoingRef.current.some((message) => message.id === id);
		if (type === "steer_waiting") {
			thawAnswer();
			if (known) dispatchOutgoing({ type: "waiting", id });
			return;
		}
		if (type === "steer_cut") {
			stopForNext(quiet);
			// It goes alone; the server hands back the ones still waiting, and they wait for the new answer.
			if (known) dispatchOutgoing({ type: "now", id });
			return;
		}
		// No answer ran to take it: it goes as the next message, or stays held after the person's Stop.
		thawAnswer();
		const message = outgoingRef.current.find((candidate) => candidate.id === id);
		if (!message) return;
		// A held message another window of the person's sent on first: it went once, from there.
		if (reason === "sent") {
			dispatchOutgoing({ type: "gone", ids: [id] });
			return;
		}
		// Refused as it entered, past the held limits: not sent, with why. Its words are not put back in the box.
		if (reason === "held-full" || reason === "too-long") {
			notSent([{ id, text: message.text, memoryOff: message.memoryOff }]);
			setBoxNotice((was) => ({ key: (was?.key ?? 0) + 1, words: said(reason === "held-full" ? HELD_FULL_WORDS : MESSAGE_TOO_LONG_WORDS) }));
			return;
		}
		if (reason === DISK_FULL_CODE && words) {
			notSent([{ id, text: message.text, memoryOff: message.memoryOff }]);
			setBoxNotice((was) => ({ key: (was?.key ?? 0) + 1, words: said(words) }));
			return;
		}
		if (answering) {
			notSent([{ id, text: message.text, memoryOff: message.memoryOff }]);
			const line = { kind: "system" as const, id: nid(), text: answeringSomeoneElseLine(answering.name), level: "info" as const, passing: true as const };
			setItems((s) => [...s.filter((item) => !isTurnRunningNote(item)), line]);
			return;
		}
		if (stopByPersonRef.current) dispatchOutgoing({ type: "held", messages: [{ id, text: message.text, memoryOff: message.memoryOff }], unlisted: true });
		else dispatchOutgoing({ type: "next", messages: [message] });
	}

	/** The room took a queued message in: its bubble becomes the conversation's, where the room took it. `afterAnswer`: once the answer's last message asked for no step, as the server saves it. */
	function takeSteerIn(id: string, text: string, afterAnswer: boolean): void {
		if (!id) return;
		dispatchOutgoing({ type: "gone", ids: [id] });
		const itemId = bubbleIdOf(id);
		const words = text.trim() || outgoingRef.current.find((message) => message.id === id)?.text || "";
		if (!words) return;
		// Read once: React may run an update again at each render, and a time that moves would never let the page settle.
		const ts = Date.now();
		const update = (s: ChatItem[]) => [...s.filter((item) => item.id !== itemId), { kind: "user" as const, id: itemId, text: words, ts, steered: true as const, ...(afterAnswer ? { afterAnswer: true as const } : {}) }];
		itemsRef.current = update(itemsRef.current);
		setItems(update);
	}

	/** Who sent these messages, as the server shows them to this page, by message id. */
	function showSenders(senders: ReadonlyMap<string, MessageSender>): void {
		if (senders.size === 0) return;
		const update = (s: ChatItem[]) => s.map((item) => {
			const sender = item.kind === "user" ? senders.get(item.id) : undefined;
			return sender ? { ...item, sender } : item;
		});
		itemsRef.current = update(itemsRef.current);
		setItems(update);
	}

	/** The server handed back what the answer did not take. */
	function steersReturned(messages: readonly ListedMessage[], held: boolean): void {
		if (held) {
			dispatchOutgoing({ type: "held", messages });
			return;
		}
		const known = messages.filter((message) => outgoingRef.current.some((candidate) => candidate.id === message.id));
		if (stopByPersonRef.current) dispatchOutgoing({ type: "held", messages: known, unlisted: true });
		else dispatchOutgoing({ type: "next", messages: known });
	}

	/**
	 * A queued bubble's buttons. A held message goes on its own. Edit puts the
	 * message back in the box when the box can take it (boxTakes); when the box
	 * holds a message that goes elsewhere, the message stays exactly as it was
	 * and the line above the box says what to do.
	 */
	const queuedActions = useMemo(() => ({
		onSendNow: (id: string) => queuedActionRef.current("send", id),
		onEdit: (id: string) => queuedActionRef.current("edit", id),
		onRemove: (id: string) => queuedActionRef.current("remove", id),
	}), []);
	const queuedActionRef = useRef<(action: "send" | "edit" | "remove", id: string) => void>(() => {});
	queuedActionRef.current = (action, id) => {
		const message = outgoingRef.current.find((candidate) => candidate.id === id);
		const ws = wsRef.current;
		if (!message) return;
		if (action === "edit" && !boxTakes({ consult: consultOf(message, otherRooms()) }, currentBox())) {
			setBoxNotice((was) => ({ key: (was?.key ?? 0) + 1, words: EDIT_NEEDS_BOX }));
			textareaRef.current?.focus();
			return;
		}
		if (message.state !== "held") {
			if (action === "send") sendQueuedNow(id);
			else takeBackQueued(message, action === "edit");
			textareaRef.current?.focus();
			return;
		}
		// Edit puts its words in the box, and its files still in the room's Attachments among the box's; it stays held until
		// the box's Send replaces it.
		if (action === "edit") {
			editHeld(message);
			filesToBox(message.files ?? []);
			textareaRef.current?.focus();
			return;
		}
		// The server lets a held one go only over a connection the room opened (dispatchOutgoing): until its ready, the room
		// may still refuse to open, and its refusal closes a connection that took nothing.
		if (!ws || ws.readyState !== WebSocket.OPEN || catchingUpRef.current) return;
		if (id === editingHeld) endHeldEdit();
		if (action === "remove") {
			dispatchOutgoing({ type: "gone", ids: [id] });
			return;
		}
		// Its files go with it again, from the room's Attachments. One the page's list lacks may be one it has not caught up
		// with: the room's list is read once more before the message is said to be unable to go as it was.
		const names = message.files ?? [];
		const files = filesOnShelf(names, roomShelfFiles);
		const room = persistentChatRef.current?.agentId;
		if (files === null && room) {
			void listRoomFiles(room).then((listed) => {
				if (persistentChatRef.current?.agentId !== room) return;
				setRoomShelfFiles(listed);
				const found = filesOnShelf(names, listed);
				if (found) sendHeldOn(message, found);
				else setBoxNotice((was) => ({ key: (was?.key ?? 0) + 1, words: NOT_SENT_AGAIN }));
			}).catch(() => setBoxNotice((was) => ({ key: (was?.key ?? 0) + 1, words: NOT_SENT_AGAIN })));
			return;
		}
		if (files) sendHeldOn(message, files);
	};
	/**
	 * A held or not-sent message's Send or Try again: it goes on its own, never the box's message (what is typed there, its
	 * files and its hand-offs stay), with its files. A message with files waits until the room takes one, as the box's does.
	 */
	function sendHeldOn(message: OutgoingMessage, files: CarriedFile[]): void {
		const { id } = message;
		if (files.length > 0 && (roomAnswering() || messagesWait) && !lineTakesMessage()) {
			setBoxNotice((was) => ({ key: (was?.key ?? 0) + 1, words: filesWaitWords() }));
			return;
		}
		// It goes now, so a line that said it had to wait is over. The key stays: the box tells one line from the next by it.
		setBoxNotice((was) => was && { ...was, words: "" });
		const consult = consultOf(message, otherRooms());
		// Sent on to this room, it goes under its own id, so the server sends it on as its writer's, whichever page sends it.
		// One the room holds goes as that one (`sendOn`), never twice; one only this page has goes as a new message. One sent
		// with Memory off goes with it off.
		const held = { id, sendOn: !message.unlisted, memoryOff: message.memoryOff };
		const chat = persistentChatRef.current;
		if (chat && !consult) pendingRemovalsRef.current.sentAgain(chat.agentId, chat.conversationId, id);
		dispatchOutgoing({ type: "gone", ids: [id] }, consult ? [] : [id]);
		const sent = !consult && lineTakesMessage() ? sendToLine(message.text, { ...held, files })
			: !roomAnswering() && (consult || !messagesWait)
			? consult ? handleConsultRequest(consult.roomId, consult.question) : sendMessage(message.text, { attachments: files, memoryOff: message.memoryOff }, undefined, held)
			: queueMessage(message.text, true, consult, consult ? undefined : held);
		// Not taken (the room cannot send now): it stays as it was.
		if (!sent && message.notSent) notSent([{ id, text: message.text, files: message.files, memoryOff: message.memoryOff }]);
		else if (!sent) dispatchOutgoing({ type: "held", messages: [{ id, text: message.text, memoryOff: message.memoryOff }] });
		textareaRef.current?.focus();
	}
	/** Files of a list of the room's Attachments by name, as a message carries them; null when one is not there. */
	function filesOnShelf(names: readonly string[], shelf: readonly RoomShelfFile[]): CarriedFile[] | null {
		const files = names.map((name) => shelf.find((file) => file.name === name));
		return files.every((file) => file !== undefined) ? files.map((file) => ({ name: file!.name, bytes: file!.bytes, extension: file!.extension })) : null;
	}
	/**
	 * A file dragged from the Files panel onto the message box: a chat file joins
	 * the box's files as its chip, so the message carries its note; a folder file
	 * puts its path at the caret, as the room's read tool takes it. At the
	 * computer only.
	 */
	panelFileToBoxRef.current = (dropped) => {
		if (!computerOnlyControls || mayBeOnSharedServer()) return;
		if (dropped.kind === "chat") {
			if (!stagedAttachmentsRef.current.some((entry) => entry.name === dropped.name)) filesToBox([dropped.name]);
			textareaRef.current?.focus();
			return;
		}
		const box = textareaRef.current;
		if (!box) return;
		box.focus();
		const before = box.value.slice(0, box.selectionStart);
		const words = `${before && !/\s$/.test(before) ? " " : ""}${dropped.path} `;
		// Typed in as the person types, so the box keeps its own draft and undo.
		if (!document.execCommand("insertText", false, words)) {
			box.setRangeText(words, box.selectionStart, box.selectionEnd, "end");
			box.dispatchEvent(new Event("input", { bubbles: true }));
		}
	};
	/** Files the room has, among the box's: a held message's by its Edit, or one dragged from the Files panel. Their ✕ leaves the file. */
	function filesToBox(names: readonly string[]): void {
		const files = names.flatMap((name) => filesOnShelf([name], roomShelfFiles) ?? []);
		if (files.length === 0) return;
		const fileUrl = attachmentAccessRef.current.fileUrl;
		setStagedAttachments((s) => [...s, ...files.map((file) => ({ ...file, stageId: nid(), status: "ready" as const, parseNote: "", kept: true as const, ...(fileUrl && STAGED_IMAGE_EXTENSIONS.has(file.extension) ? { previewUrl: fileUrl(file.name) } : {}) }))]);
	}
	// Whether the room takes a message now: no answer running or stopping, the conversation open, no model change waiting, the link live.
	function roomTakesMessageNow(): boolean {
		return !(busyRef.current || turnCancellingRef.current || closedByFullSaveRef.current || modelChangePendingFor(persistentChatRef.current)) && wsRef.current?.readyState === WebSocket.OPEN && wsRoomRef.current === (persistentChatRef.current?.agentId ?? null);
	}

	// `again`: a message a failure line sends again, with the files it carried, leaving the box, its files and any queued transfer as they are.
	// Null for the box's message, which takes all three, after which the box empties.
	// `held`: a held message sent on keeps its id; `sendOn`: the room holds it, so it never goes twice. `replaces`: the held
	// message the box's words were edited from, which the room drops once it takes this one.
	// `sendsOn`: the held messages it is sent in place of, which the server lets go as it takes it.
	function sendMessage(text: string, again: { attachments: ReadonlyArray<{ name: string; bytes: number; extension: string }>; memoryOff: boolean; againOf?: string; sendsOn?: readonly string[]; quotesOf?: string } | null, edit?: { replaces: string; text: string }, held?: { id: string; sendOn: boolean }, replaces?: string): boolean {
		if (!roomTakesMessageNow()) return false;
		const fromBox = again === null;
		const payload = text.trim();
		// Ready staged attachments ride THIS message (files UI slice): their
		// notes join the wire text, their chips join the bubble. A message may
		// be attachments-only — the note alone is then the prompt.
		const readyAttachments = fromBox ? stagedAttachmentsRef.current.filter((entry) => entry.status === "ready" && entry.name) : [];
		// A file sent again, or put back in the box by Edit, is still in the room's Attachments: its note is said again from what the room lists.
		const listedPages = (name: string) => roomShelfFiles.find((shelf) => shelf.name === name)?.pages ?? undefined;
		const carried = fromBox
			? readyAttachments.map((entry) => ({ name: entry.name, bytes: entry.bytes, extension: entry.extension, pages: entry.pages ?? listedPages(entry.name), parseNote: entry.parseNote }))
			: again.attachments.map((file) => ({ ...file, pages: listedPages(file.name), parseNote: undefined }));
		if (!payload && carried.length === 0) return false;
		if (fromBox && stagedAttachmentsRef.current.some((entry) => entry.status === "uploading")) return false;
		const ws = wsRef.current;
		if (!ws) return false;
		// The server puts the waiting handoff blocks in front of the person's words. The box's message lists them beside its
		// text, with the ones only this page holds: a shared server takes only a listed queue, and the desktop's takes its
		// stored queue all the same, adding only listed ones it neither holds nor took, and tells the page. So a page that
		// never heard where it runs lists them too, and lets them go here as a shared server's page does. The chat bubble
		// shows only the user's text.
		const pending = fromBox ? pendingHandoffsRef.current : [];
		// Attachment notes (files UI slice): the pairing "this file arrives with
		// this message" enters the transcript as a note on the WIRE only — the
		// bubble shows the chip instead. Zero file content rides along; the room
		// reads on demand via its shelf tools.
		const wireBody = withAttachmentNotes(carried, payload);
		if (!knownOnThisComputer()) takePendingTransfers(pending);
		// The bubble's id keys the turn: the server names the turn's items from it, and lands the bubble as shown.
		const promptId = held?.id ?? nid();
		quotesGoWith(promptId, { box: fromBox, of: [again?.againOf ?? edit?.replaces ?? again?.quotesOf] });
		const sentOff = Boolean(again?.againOf) || offWins(again ?? undefined, { memoryOff: memoryShownOff.current });
		lastSentOff.current = { id: promptId, off: sentOff };
		setSentHere(promptId);
		aloud.stop();
		const shownFiles = carried.map((entry) => ({ name: entry.name, bytes: entry.bytes, extension: entry.extension }));
		// Kept until the room names it: its turn begins, or a ready lists it; else it is not sent.
		sending(promptId, { text: payload, files: shownFiles.map((file) => file.name), memoryOff: sentOff, inPlaceOf: again?.sendsOn });
		// Read once, as in takeSteerIn: the lists take each room's newest message from here, and a moving time crashed the page.
		const sentAt = Date.now(), inCall = voice.feed.since;
		// A held message sent on may stand in the saved chat already: a window saved it as sent, and lost the room before it
		// could take it out again.
		setItems((s) => [...(held ? s.filter((item) => item.id !== promptId) : s), {
			kind: "user",
			id: promptId,
			text: payload,
			ts: sentAt,
			...(inCall ? { call: inCall } : {}),
			...(shownFiles.length > 0 ? { attachments: shownFiles } : {}),
		}]);
		if (readyAttachments.length > 0) {
			// The bubble shows the shelf copy from here on; the local previews are done.
			releaseStaged(stagedAttachmentsRef.current);
			setStagedAttachments([]);
		}
		// A new message: a Try again's wait and the last turn's failure line belong to the turns before it.
		continuedLineRef.current = null;
		streamErrorLineIdRef.current = null;
		// No effort on the wire here. The level this client holds came from the
		// server already CLAMPED to the locked model, so echoing it back would
		// overwrite the room's raw stored preference with a clamped one and
		// quietly destroy a choice the model cannot currently reach. The server
		// is sticky on its own and applies the room's level at bind and before
		// every turn; the composer's only job is to say when the user CHOOSES,
		// which the effort frame does.
		ws.send(JSON.stringify({ type: "prompt", text: wireBody, timeZone: myZone(), ...(fromBox ? { transfers: pending } : {}), id: promptId, ...quotesField(promptId), shown: { text: payload, files: shownFiles, ...(inCall ? { call: inCall } : {}) }, ...(voice.feed.sending ? { voice: true } : voice.feed.goesOn() ? { onCall: true } : {}), ...(edit ? { edit } : {}), ...(held?.sendOn ? { sendOn: true } : {}), ...(replaces ? { replacesHeld: replaces } : {}), ...(again?.sendsOn?.length ? { sendsOn: again.sendsOn } : {}), ...memoryOfSend(again?.againOf, !!again?.memoryOff || memoryShownOff.current) }));
		turnKeyRef.current = promptId;
		if (edit) {
			// Dimmed until the server takes the edit: the bubble and everything after it, up to this new one, but another room's
			// answer that joined, which stays for the edited message to bring.
			const at = itemsRef.current.findIndex((item) => item.id === edit.replaces);
			const oldIds = at < 0 ? [] : itemsRef.current.slice(at).filter((item) => !(item.kind === "consult" && item.joined === true)).map((item) => item.id).filter((id) => id !== promptId);
			setLastEdit({ phase: "sent", replaces: edit.replaces, oldIds, newId: promptId, text: payload });
		}
		if (fromBox) {
			setComposerPrefill(EMPTY_BOX);
			setComposerResetNonce((value) => value + 1);
		}
		startTurnOnPage();
		return true;
	}

	/** A message's wire text: a note per file that rides with it, then its words. Zero file content rides along; the room reads on demand via its shelf tools. A new room's quote reads the file's name back from the note (ATTACHED_NOTE in apps/web-server/src/room-web-reader.ts, which must change with it). */
	function withAttachmentNotes(files: ReadonlyArray<{ name: string; extension: string; pages?: number; parseNote?: string }>, words: string): string {
		const notes = files.map((entry) => {
			const measure = typeof entry.pages === "number" ? plural(entry.pages, "{n} page|{n} pages") : entry.parseNote || entry.extension.replace(/^\./, "") || "file";
			return `[FILE ATTACHED: ${entry.name} · ${measure} · now in this room's Files; read it with read_file when relevant]`; // not shown
		});
		return notes.length > 0 ? [notes.join("\n"), words].filter(Boolean).join("\n\n") : words;
	}

	/** The page lets go of the pending transfers a message it sends lists. */
	function takePendingTransfers(pending: readonly string[]): void {
		if (!pending.length) return;
		applyPendingHandoffs([], new Set());
		if (persistentChatRef.current) transfersAddedHereRef.current.clear(persistentChatRef.current.agentId, persistentChatRef.current.conversationId, pending);
		// The block is consumed exactly once: the SERVER clears the persisted
		// queue atomically when it receives this prompt (room-socket.ts prompt handler),
		// so a crash or reordered save can't re-queue it. Cancel any in-flight
		// debounced persist here too, so a stale save can't re-write the old queue
		// before the setItems below reschedules an empty-queue persist.
		if (persistTimerRef.current) { window.clearTimeout(persistTimerRef.current); persistTimerRef.current = null; }
	}

	/**
	 * Whether messages wait in the room's line (a shared server): then nothing is sent now, past them. Send now and
	 * Cmd/Ctrl+Enter are not offered, and a message sent during one's own answer joins it as a queued one.
	 */
	function lineHoldsMessage(): boolean {
		return knownRemoteClientContext()?.sharedServer === true && lineRef.current.length > 0;
	}

	/** Whether the box's message goes to the room's waiting line (goesToLine). */
	function lineTakesMessage(): boolean {
		return knownRemoteClientContext()?.sharedServer === true && goesToLine(roomAnswering(), answeringOtherRef.current, lineRef.current.length);
	}

	/**
	 * The box's message to the room's waiting line, with its files and the
	 * transfers waiting for it: it starts no answer here, and the line shows it
	 * once the server holds it (line_joined). The box empties at once; a refusal
	 * shows it not sent (lineRefused). `held`: a held message sent on, under its
	 * own id, on its own, with its files: the box, its files and the transfers
	 * stay. `replaces`: as for `sendMessage`.
	 */
	function sendToLine(text: string, held?: { id: string; sendOn: boolean; files: readonly CarriedFile[]; memoryOff: boolean }, replaces?: string): boolean {
		const ws = wsRef.current;
		if (!ws || ws.readyState !== WebSocket.OPEN || catchingUpRef.current || closedByFullSaveRef.current || turnLinkRef.current !== "live") return false;
		const fromBox = held === undefined;
		if (fromBox && stagedAttachmentsRef.current.some((entry) => entry.status === "uploading")) return false;
		const payload = text.trim();
		const ready = fromBox ? stagedAttachmentsRef.current.filter((entry) => entry.status === "ready" && entry.name) : [];
		if (!payload && ready.length === 0 && !held?.files.length) return false;
		const listedPages = (name: string) => roomShelfFiles.find((shelf) => shelf.name === name)?.pages ?? undefined;
		const carried = fromBox
			? ready.map((entry) => ({ name: entry.name, bytes: entry.bytes, extension: entry.extension, pages: entry.pages ?? listedPages(entry.name), parseNote: entry.parseNote }))
			: held.files.map((file) => ({ ...file, pages: listedPages(file.name), parseNote: undefined }));
		const pending = fromBox ? pendingHandoffsRef.current : [];
		const id = held?.id ?? nid();
		quotesGoWith(id, { box: fromBox });
		const memoryOff = offWins(held, { memoryOff: memoryShownOff.current });
		dispatchOutgoing({ type: "add", id, text: payload, state: "line", memoryOff });
		// Its files and transfers stay this page's until the line takes the message (line_joined).
		sending(id, { text: payload, files: carried.map((file) => file.name), staged: ready, transfers: pending, line: true, memoryOff });
		// `line`: the server keeps it for the line even when the answer it met has ended meanwhile.
		ws.send(JSON.stringify({ type: "prompt", text: withAttachmentNotes(carried, payload), timeZone: myZone(), ...(pending.length ? { transfers: pending } : {}), id, ...quotesField(id), line: true, shown: { text: payload, files: carried.map(({ name, bytes, extension }) => ({ name, bytes, extension })) }, ...(held?.sendOn ? { sendOn: true } : {}), ...(replaces ? { replacesHeld: replaces } : {}), ...(memoryOff ? { memoryOff: true } : {}) }));
		if (!fromBox) return true;
		// The box empties at once.
		if (ready.length > 0) {
			releaseStaged(stagedAttachmentsRef.current.filter((entry) => !ready.includes(entry)));
			setStagedAttachments([]);
		}
		setComposerPrefill(EMPTY_BOX);
		setComposerResetNonce((value) => value + 1);
		return true;
	}

	/**
	 * The line did not take this page's message, or new words for one of its own: they are not sent, with why. A plain send
	 * that met someone else's answer the page did not know of yet (the server put it to the line, which was full) leaves
	 * the conversation too.
	 */
	function lineRefused(id: string, words: string): void {
		const bubble = itemsRef.current.find((item): item is Extract<ChatItem, { kind: "user" }> => item.kind === "user" && item.id === id);
		if (sendRefused(id, bubble && shownOf(bubble)) === "send" && bubble) {
			handBack([bubble], undefined, true);
			// The running state is this message's only while it is still the turn the page knows of: the answer it met,
			// learned of since (turnKeyRef), runs on with its Stop.
			if (!retryNoticeIdRef.current && turnKeyRef.current === id) {
				setBusy(false);
				busyRef.current = false;
			}
		}
		setBoxNotice((was) => ({ key: (was?.key ?? 0) + 1, words }));
	}

	/**
	 * New words for this page's own waiting message, in its place in the line; its files stay with it. False when they
	 * could not go, and the editor keeps them: no connection, or longer than a waiting message may be, which the box says.
	 */
	function editLineMessage(id: string, text: string): boolean {
		const ws = wsRef.current;
		const entry = lineRef.current.find((message) => message.id === id);
		if (!entry) {
			notSentWords(text, false, memoryShownOff.current);
			return true;
		}
		if (!ws || ws.readyState !== WebSocket.OPEN) return false;
		const listedPages = (name: string) => roomShelfFiles.find((shelf) => shelf.name === name)?.pages ?? undefined;
		const wire = withAttachmentNotes(entry.files.map((file) => ({ ...file, pages: listedPages(file.name) })), text);
		// The line takes new words only as long as a waiting message may be, with the files' notes (changeLineEntry).
		if (wire.length > MAX_QUEUED_MESSAGE_CHARS) {
			setBoxNotice((was) => ({ key: (was?.key ?? 0) + 1, words: said(MESSAGE_TOO_LONG_WORDS) }));
			return false;
		}
		lineEditSent(id, { text, room: persistentChatRef.current?.agentId ?? "", conversation: persistentChatRef.current?.conversationId ?? "", memoryOff: memoryShownOff.current });
		ws.send(JSON.stringify({ type: "line_edit", id, text: wire, shown: { text, files: entry.files } }));
		return true;
	}

	/** This page's own waiting message out of the line. */
	function withdrawLineMessage(id: string): void {
		const ws = wsRef.current;
		if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "line_withdraw", id }));
	}

	const lineActions = useMemo(() => ({
		onEdit: (id: string, text: string) => lineActionRef.current.edit(id, text),
		onRemove: (id: string) => lineActionRef.current.remove(id),
		onDraft: (draft: LineDraft | null) => { lineDraftRef.current = draft; },
		draft: () => lineDraftRef.current,
	}), []);
	const lineActionRef = useRef({ edit: editLineMessage, remove: withdrawLineMessage });
	lineActionRef.current = { edit: editLineMessage, remove: withdrawLineMessage };

	/** The page's side of a turn the server was just asked for. */
	/**
	 * A new answer has started in this conversation, so the server has let the
	 * last one go: a read of the room taken while that one stopped still says
	 * it is stopping, and would keep Stop and Esc dead until the next read.
	 */
	function forgetStoppedTurnRead(): void {
		const chat = persistentChatRef.current;
		if (!chat) return;
		const fresh = (status: PersistentAgentStatus): PersistentAgentStatus => (status.id === chat.agentId && status.activeThread?.threadId === chat.conversationId && status.activeThread.cancelling ? { ...status, activeThread: { ...status.activeThread, cancelling: false, working: true } } : status);
		setPersistentAgentStatuses((statuses) => statuses.map(fresh));
		setPersistentAgentStatus((status) => (status ? fresh(status) : status));
		setLinkedRoom((now) => (now && fresh(now.status) !== now.status ? { ...now, status: fresh(now.status) } : now));
	}

	function startTurnOnPage(): void {
		voice.feed.silence();
		forgetStoppedTurnRead();
		setTurnSignedOut(null);
		// The previous answer may still be appearing: its rest goes on screen
		// now, so the new message sits under the whole answer.
		flushAssistantStream();
		dispatchStream({ type: "new_turn", now: performance.now() });
		outputLimitNoticeShownRef.current = false;
		retrievalActivityIdRef.current = null;
		turnCutByStopRef.current = false;
		stopByPersonRef.current = false;
		cutQuietRef.current = false;
		setTurnInterruptedNote(null);
		turnInterruptedNoteRef.current = null;
		setTurnCancelling(false);
		turnCancellingRef.current = false;
		setBusy(true);
		busyRef.current = true;
	}

	/** Try again under a failure whose message stayed above: the model answers that message again, which is not sent a second time, and the box is left alone. */
	function continueAfterFailure(line: { id: string }): boolean {
		const ws = wsRef.current;
		if (!roomTakesMessageNow() || !ws) return false;
		continuedLineRef.current = line.id;
		// A fresh id keys the continued turn's items; it makes no question.
		const turnKey = nid();
		// No Memory flag: Try again follows the switch as the message it answers first reached the assistant, which the room knows.
		ws.send(JSON.stringify({ type: "continue", id: turnKey }));
		turnKeyRef.current = turnKey;
		startTurnOnPage();
		return true;
	}

	/**
	 * A press on Try again whose message went back as not sent meanwhile: that message's own Try again, once. The message above
	 * the line is then an earlier one, which nobody asked again. False when the line's message was not handed back.
	 */
	function sendHandedBack(lineId: string): boolean {
		const line = itemsRef.current.find((item) => item.id === lineId);
		if (line?.kind !== "system" || !line.returnedId) return false;
		const held = outgoingRef.current.find((message) => message.notSent && (message.id === line.returnedId || message.from === line.returnedId));
		if (held) queuedActionRef.current("send", held.id);
		return true;
	}

	/**
	 * Whether a message's files are all in the room's Attachments, before it is sent again with them. As a room opens the
	 * page may not have listed them yet: they are read first, so one that is gone is never left out without a word.
	 * A second press while they are read does nothing.
	 */
	const readingFilesRef = useRef(false);
	function onceFilesKnown(files: readonly CarriedFile[], go: (allThere: boolean) => void): void {
		const known = attachmentAccessRef.current.existingNames;
		const chat = persistentChatRef.current;
		if (files.length === 0 || known || !chat) return go(files.every((file) => known?.has(file.name)));
		if (readingFilesRef.current) return;
		readingFilesRef.current = true;
		const answered = (allThere: boolean) => {
			readingFilesRef.current = false;
			if (persistentChatRef.current?.agentId === chat.agentId && persistentChatRef.current.conversationId === chat.conversationId) go(allThere);
		};
		// A private chat's room files are listed apart (linkedFiles): theirs are taken as there, as before.
		listRoomFiles(chat.agentId).then((listed) => answered(files.every((file) => file.name.startsWith(ROOM_FILES_PREFIX) || listed.some((each) => each.name === file.name))), () => answered(false));
	}

	/**
	 * The message above a line, sent again whole with its files: for a line saved before Try again continued, or a conversation that moved on from the failure.
	 * One that cannot go whole (a file gone from the room's Attachments, a transfer that rode with it): its line says it cannot be sent again as it was.
	 */
	function sendAgainFromLine(lineId: string): void {
		const again = messageSentAgain(itemsRef.current, lineId);
		onceFilesKnown(again?.attachments ?? [], (allThere) => {
			// It names the message it sends again: as Try again, it follows the switch as that message first reached the assistant, which the room kept.
			if (again && allThere && sendMessage(again.text, { attachments: again.attachments, againOf: again.id, memoryOff: false })) return;
			setItems((s) => s.map((item) => (item.id !== lineId || item.kind !== "system" ? item : lineWithMessage({ ...item, parts: { cause: item.parts?.cause ?? item.text, wayOn: NOT_SENT_AGAIN } }, "above"))));
			textareaRef.current?.focus();
		});
	}

	// A line whose message is held offers no Try again: the message's own sends it. Try again on any other newest line sends
	// what is in the box, as Send does; under a message that stayed above, the model answers it again, and the box is left alone.
	// Under a stop by an away limit, the message above goes again whole: the steps the turn finished stay in the conversation. Once
	// it went back into the box (a line an older build saved), the box is sent; while the room cannot take a message, the line stays as it is.
	// Pressed while a connection catches up, which a saved line allows, the press is made once it has: nothing can say yet what the room is doing.
	function tryAgainAfterFailure(line: FailureLineTried): void {
		if (catchingUpRef.current) {
			setTryAgainWaiting({ lineId: line.id, box: textareaRef.current?.value ?? "", boxSettled: false });
		} else if (tryAgainSendsBox(line)) {
			// A room on the box's label is asked, as Send asks it.
			const box = currentBox();
			if (box.asking ? box.text.trim() && askFromBox(box.asking, box.text.trim()) : send(box.text)) return;
		} else if (isAwayLimitStop(line.failure) && !line.messageBack) {
			if (roomTakesMessageNow()) {
				sendAgainFromLine(line.id);
				return;
			}
		} else if (continueAfterFailure(line)) return;
		textareaRef.current?.focus();
	}

	// A press still waiting belongs to the conversation it was made in: Home's own socket would otherwise take it.
	useEffect(() => setTryAgainWaiting(null), [persistentChat?.agentId, persistentChat?.conversationId]);
	useEffect(() => {
		if (!tryAgainWaiting || !connected || catchingUp) return;
		// What the ready handed back reaches the box one render after this one.
		if (!tryAgainWaiting.boxSettled) {
			setTryAgainWaiting({ ...tryAgainWaiting, boxSettled: true });
			return;
		}
		setTryAgainWaiting(null);
		const line = itemsRef.current.find((item) => item.id === tryAgainWaiting.lineId);
		// Only while the line still offers it: the catch-up may show the room already answered it.
		if (line?.kind !== "system" || newestFailureLineId(itemsRef.current) !== line.id) return;
		// The ready showed the line's message not sent: the press is that message's own Try again, never the box's.
		if (line.messageHeld) {
			sendHandedBack(line.id);
			return;
		}
		// Words typed since the press are a draft, not what was pressed for.
		const box = textareaRef.current?.value ?? "";
		if (tryAgainSendsBox(line) && box !== tryAgainWaiting.box && box !== composerPrefill.text) return;
		tryAgainAfterFailure(line);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [tryAgainWaiting, connected, catchingUp]);

	// The room on the box's label, by its id, is asked here instead of the
	// normal send: generate the client-side consultId,
	// capture the consulted room's display name and last memory-write time (for
	// the "as of" recency line), and drive the reducer — which sends the frame and
	// rejects a second consult while one is active.
	// Returns whether the consult was accepted, so the composer keeps the user's
	// typed question when it is rejected (socket down, one already active, or the answers waiting full).
	/** `memoryOff`: the page showed Memory off as the person asked, which a question that waited keeps. */
	function handleConsultRequest(targetRoomId: string, question: string, memoryOff = memoryShownOff.current): boolean {
		if (answersWaitingFull()) return false;
		const ws = wsRef.current;
		if (!ws || ws.readyState !== WebSocket.OPEN) {
			console.info("[consult] socket not open — consult request dropped", { targetRoomId });
			return false;
		}
		const targetStatus = roomStatusOf(targetRoomId) ?? null;
		const consultId = `local_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
		const next = dispatchConsult({
			type: "request",
			consultId,
			targetRoomId,
			question,
			memoryOff,
			requestedAt: new Date().toISOString(),
			// Whose room it is, as the server names it once the consult starts (shared-room-label.ts).
			targetDisplayName: asksSeveral(targetRoomId) ? otherRooms().get(targetRoomId) ?? ANOTHER_ROOM : targetStatus && shownRoomName(targetStatus.displayName) ? sharedRoomLabel(shownRoomName(targetStatus.displayName), targetStatus.sharing) : ANOTHER_ROOM,
			asOfCheckpointAt: targetStatus?.memoryStatus?.lastCheckpointAt ?? null,
		});
		// Accepted iff the reducer adopted this consult (a rejected second consult
		// leaves the previous consultId in place).
		return next.consultId === consultId;
	}

	// Stacked consult (§8.1/§8.2): a follow-up from the done card asks the SAME
	// room again, building on the stack. Each follow-up is a fresh isolated worker
	// run (the governance invariant is untouched); the reducer accumulates the
	// completed exchange and re-enters streaming, and its send_consult effect
	// carries the prior exchanges. The as-of is re-read from the room's current
	// status (a fresh point-in-time read, §8.5), not pinned to the first ask.
	function handleConsultFollowUp(question: string): boolean {
		// Socket guard: without this, a
		// follow-up during a reconnect blip advanced the reducer to `streaming`
		// with no frame sent — a permanently hung card whose completed (and still
		// transferable) answer became unreachable. Mirror handleConsultRequest:
		// reject before dispatching so the card stays `done` and the draft is kept.
		const ws = wsRef.current;
		if (!ws || ws.readyState !== WebSocket.OPEN) {
			console.info("[consult] socket not open — follow-up dropped");
			return false;
		}
		const consult = consultStateRef.current;
		const targetRoomId = consult.targetRoomId;
		if (!targetRoomId) return false;
		const targetStatus = roomStatusOf(targetRoomId) ?? null;
		const consultId = `local_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
		const next = dispatchConsult({
			type: "followUp",
			consultId,
			question,
			memoryOff: memoryShownOff.current,
			requestedAt: new Date().toISOString(),
			asOfCheckpointAt: targetStatus?.memoryStatus?.lastCheckpointAt ?? null,
		});
		// Accepted iff the reducer adopted this follow-up (same discipline as
		// handleConsultRequest — a rejected follow-up keeps the previous state).
		return next.consultId === consultId;
	}

	// Ask again on a card cut by the time limit: the same question, through the path the person's own send of it takes.
	function askConsultAgain() {
		const consult = consultStateRef.current;
		const again = askAgainStep(consult, !!consult.targetRoomId && !otherRooms().has(consult.targetRoomId), askingRoom());
		if (!again) return;
		if (again.kind === "followUp") {
			handleConsultFollowUp(again.question);
			return;
		}
		// A new consult to the same room, as the box's @ asks it; one card shows at a time, so the cut one goes, and only
		// once the question is taken: one that waits goes to the queue, which sends it once the card is gone.
		// Asked with Memory off, it goes so again, as a Try again does.
		const askedOff = consult.askedOff || memoryShownOff.current;
		if (again.kind === "queue") {
			if (requestConsult(again.targetRoomId, again.question, false, askedOff)) dispatchConsult({ type: "dismiss" });
			return;
		}
		const ws = wsRef.current;
		if (!ws || ws.readyState !== WebSocket.OPEN) return;
		dispatchConsult({ type: "dismiss" });
		handleConsultRequest(again.targetRoomId, again.question, askedOff);
	}

	// The room may have been archived or deleted meanwhile: a failed card says so once the room list does.
	function readConsultFailureRoom(consultId: string) {
		void refreshPersistentAgentStatusRef.current(() => dispatchConsult({ type: "failure_read", consultId, read: "listed" })).then(() => dispatchConsult({ type: "failure_read", consultId, read: "unread" }));
	}

	// The consult the server keeps for this person in this conversation, from the ready frame: its card shows it, running
	// or ended. One this page already added or dismissed is told done instead; a card kept over the reconnect goes when
	// the server keeps none.
	function showHeldConsult(ws: WebSocket, raw: unknown) {
		const held = readHeldConsult(raw);
		const kept = consultKeptRef.current;
		consultKeptRef.current = false;
		// Another room's or conversation's ready frame leaves it waiting for its own.
		const chat = persistentChatRef.current;
		const pending = consultDoneUnsentRef.current;
		const unsent = pending && chat && pending.agentId === chat.agentId && pending.conversationId === chat.conversationId ? pending.consultId : null;
		if (unsent !== null) consultDoneUnsentRef.current = null;
		if (held && (held.consultId === unsent || consultAdded(itemsRef.current, held.consultId))) {
			ws.send(JSON.stringify({ type: "consult_done", consultId: held.consultId }));
			if (kept) dispatchConsult({ type: "reset" });
			return;
		}
		if (!held) {
			if (kept) dispatchConsult({ type: "reset" });
			return;
		}
		dispatchConsult({ type: "reattach", held });
		if (held.phase === "failed") readConsultFailureRoom(held.consultId);
	}

	// Consult MR-5 (§2.1, §2, §3, §4.4): transfer the done consult into the thread.
	// GOVERNANCE — this never writes memory: it appends a display item AND enqueues
	// the canonical handoff block for the user's next prompt. It does NOT touch any
	// memory-write door. Then it dismisses the card (freeing the one-consult gate).
	function transferConsultToThread() {
		const consult = consultStateRef.current;
		// §8.7: transfer moves the WHOLE stack as one item + one block, then frees
		// the gate. `done` transfers everything; a failed/stopped follow-up transfers
		// the preserved completed stack (§8.1). Nothing to transfer → no-op.
		if (!consult.targetRoomId) return;
		const stack = consultStack(consult);
		if (stack.length === 0) return;
		// Added already, from another window or before a reconnect: the card goes, and nothing is added twice.
		if (consult.consultId && consultAdded(itemsRef.current, consult.consultId)) {
			dispatchConsult({ type: "dismiss" });
			return;
		}
		const { item, block } = consultJoinOf({ consultId: consult.consultId, targetRoomId: consult.targetRoomId, displayName: consult.targetDisplayName ?? consult.targetRoomId, exchanges: stack, now: new Date() });
		const itemId = item.id;
		// itemsRef is the synchronous mirror room-exit paths persist from.
		itemsRef.current = [...itemsRef.current, item];
		setItems((s) => [...s, item]);
		const nextIds = new Set(pendingConsultItemIdsRef.current);
		nextIds.add(itemId);
		handoffCardByEntryRef.current.set(block, itemId);
		applyPendingHandoffs([...pendingHandoffsRef.current, block], nextIds);
		const chat = persistentChatRef.current;
		if (chat) transfersAddedHereRef.current.add(chat.agentId, chat.conversationId, [block]);
		dispatchConsult({ type: "dismiss" });
	}

	const placesOpened = useRef(0);
	const placeOpened = (place: FilePlace): OpenedPlace => ({ place, turn: ++placesOpened.current });

	// Assets panel (rung 3): open a ledger row in the right-pane viewer — the
	// reconstituted done-card. Rows without artifacts are not clickable.
	function openAssetRow(row: AssetRowView, fromFiles?: boolean, fromRoomId?: string, place?: FilePlace) {
		// Clicking the already-selected row closes the pane, as the header's X does.
		if (rightPane && rightPane.kind === "artifactViewer" && rightPane.taskId === row.taskId && rightPane.roomId === fromRoomId) {
			// Another place in the open file, or the same one again: it stays open and goes there.
			if (place) { setRightPane({ ...rightPane, place: placeOpened(place) }); return; }
			closePaneFile();
			return;
		}
		if (row.artifacts.length === 0 || asksFirst(() => openAssetRow(row, fromFiles, fromRoomId, place))) return;
		setArtifactMaximized(false);
		// User-added rows (files UI slice) have no ledger record to stamp.
		if (!row.userFileName) markAssetRowViewed(row.taskId);
		setRightPane({
			kind: "artifactViewer",
			taskId: row.taskId,
			templateLabel: row.userFileName ? "file" : assetTemplateShortName(row.templateId),
			artifact: { relativePath: row.artifacts[0].relativePath, extension: row.artifacts[0].extension },
			asset: row,
			...(fromFiles ? { fromFiles: true as const } : {}),
			...(fromRoomId ? { roomId: fromRoomId } : {}),
			...(place ? { place: placeOpened(place) } : {}),
		});
	}

	/** A picture of the room's Files in the place of the one that is open. */
	function openPictureRow(name: string, newer?: string): void {
		const row = assetRowsRef.current.find((candidate) => rowShelfFileName(candidate) === name), pane = rightPaneRef.current;
		if (!row) return;
		setRightPane({ kind: "artifactViewer", taskId: row.taskId, templateLabel: "file", artifact: { relativePath: row.artifacts[0].relativePath, extension: row.artifacts[0].extension }, asset: row, ...(pane?.kind === "artifactViewer" && pane.fromFiles ? { fromFiles: true as const } : {}), ...(pane?.kind === "artifactViewer" && pane.fromChanges ? { fromChanges: pane.fromChanges } : {}), ...(newer ? { newer } : {}) });
	}

	// A file of the room's folders opens in the viewer from the panel; its click again closes it, as a chat file's does.
	function openFolderFile(file: FolderFileShown, place?: FilePlace) {
		const pane = rightPaneRef.current;
		if (place && pane?.kind === "artifactViewer" && pane.folderFile?.path === file.path) {
			setRightPane({ ...pane, place: placeOpened(place) });
			return;
		}
		if (asksFirst(() => openFolderFile(file, place))) return;
		if (pane?.kind === "artifactViewer" && pane.folderFile?.path === file.path && file.showChanges === undefined) {
			closePaneFile();
			return;
		}
		setArtifactMaximized(false);
		setRightPane({ kind: "artifactViewer", taskId: "folder", templateLabel: "file", artifact: { relativePath: file.name, extension: fileExtension(file.name) }, fromFiles: true, ...(pane?.kind === "changes" ? { fromChanges: pane } : {}), folderFile: file, ...(place ? { place: placeOpened(place) } : {}) });
	}

	const folderFileDeleted = (roomId: string, name: string, token: string) => setFolderDeleteNotice({ roomId, name, token });

	// Rename and Delete in the line under an open folder file's head, as on its row.
	async function renameOpenFolderFile(file: FolderFileShown, newName: string) {
		try {
			const renamed = await renameFolderFile(file.roomId, file.path, newName);
			setRightPane((pane) => (pane?.kind === "artifactViewer" && pane.folderFile?.path === file.path
				? { ...pane, artifact: { relativePath: renamed.name, extension: fileExtension(renamed.name) }, folderFile: { ...pane.folderFile, path: renamed.path, name: renamed.name } }
				: pane));
		} catch (e) {
			setExportNotice({ kind: "error", text: (e as Error).message || "The file could not be renamed." });
		}
	}

	async function deleteOpenFolderFile(file: FolderFileShown) {
		try {
			const { token } = await deleteFolderFile(file.roomId, file.path);
			const pane = rightPaneRef.current;
			if (pane?.kind === "artifactViewer" && pane.folderFile?.path === file.path) closePaneFile();
			folderFileDeleted(file.roomId, file.name, token);
		} catch {
			setExportNotice({ kind: "error", text: "That didn't work. The file is as it was." });
		}
	}

	async function undoFolderDelete() {
		const notice = folderDeleteNotice;
		setFolderDeleteNotice(null);
		if (!notice) return;
		await putBackFolderFile(notice.roomId, notice.token).catch(() => setExportNotice({ kind: "error", text: "The file could not be put back." }));
	}

	/** The file beside the chat closes: the panel it was opened over stands there again. On a phone that is a page of its own, so the chat shows. */
	function closeFileBesideChat(): void {
		if (asksFirst(closeFileBesideChat)) return;
		setArtifactMaximized(false);
		setRightPane(!phoneWidth && paneBeforeFileRef.current?.kind === "attachments" ? { kind: "attachments" } : besideNow());
	}

	// The file on show leaves the pane: back to the Attachments it opened from, if any.
	function closePaneFile() {
		if (asksFirst(closePaneFile)) return;
		const pane = rightPaneRef.current;
		setArtifactMaximized(false);
		const before = pane?.kind === "artifactViewer" ? pane.fromChanges : pane?.kind === "changes" ? pane.over : undefined;
		if (before) return setRightPane(before);
		const toFiles = pane?.kind === "artifactViewer" && pane.fromFiles;
		// On its Files tab, whichever tab the panel was left on: a file an answer's card opened says Back to Files too.
		if (toFiles) choosePanelTab("files");
		setRightPane(toFiles || (pane?.kind === "report" && pane.over) ? { kind: "attachments" } : besideNow());
	}

	/** A question beside the chat: about `marked`, or with "" about the chat as it is. Pressed with the keys in it, they go back to the chat's box. */
	function openSideChat(marked: string) {
		const room = persistentChatRef.current;
		if (!room || asksFirst(() => openSideChat(marked))) return;
		if (rightPaneRef.current?.kind === "side" && !marked && document.activeElement?.closest(".side-chat")) return void keysToChat();
		closeSidebarOnPhone();
		setArtifactMaximized(false);
		writeSide(room.agentId, room.conversationId, marked ? { marked } : {});
		setSideAsked((times) => times + 1);
		setRightPane({ kind: "side" });
	}

	function choosePanelTab(tab: RoomPanelTab) {
		roomOpenedPanel.current = false;
		setPanelTab(tab);
		keepRoomPanelTab(tab, persistentChatRef.current?.agentId);
		setMemoryAt(null);
	}

	/** "Memory updated" under an answer, and "and N more" under one that took notes out: the panel beside the chat on the Memory tab, those notes marked. */
	function seeLearned(place: LearnedPlace) {
		if (inLinkedRoom || asksFirst(() => seeLearned(place))) return;
		closeSidebarOnPhone();
		setArtifactMaximized(false);
		// Not choosePanelTab, which clears the place: the count must grow, so a second press after All changes or a search leads there again.
		setPanelTab("memory");
		keepRoomPanelTab("memory", persistentChatRef.current?.agentId);
		setMemoryAt((shown) => ({ ...place, n: (shown?.n ?? 0) + 1 }));
		setRightPane({ kind: "attachments" });
	}

	/** The panel beside the chat, on this tab. */
	function openSidePanel(tab: RoomPanelTab) {
		if (asksFirst(() => openSidePanel(tab))) return;
		closeSidebarOnPhone();
		setArtifactMaximized(false);
		attachmentsScrollRef.current = 0;
		choosePanelTab(tab);
		keepRoomPanelClosed(false, persistentChatRef.current?.agentId);
		setRightPane({ kind: "attachments" });
	}

	/** Closed by the person, so closed in the next room too. */
	function closeSidePanel() {
		panelGaveWay.current = undefined;
		keepRoomPanelClosed(true, persistentChatRef.current?.agentId);
		// Out of the browser the keys go to the message box (useKeysBackToChat): the room may be asking something there.
		if (!browserInPane && !roomOpenedPanel.current) giveFocusToSideButton();
		setRightPane(besideNow());
		setMemoryAt(null);
	}

	// Per-task delete (contract §4): orphan rows only; the server re-verifies
	// the row is unreferenced and not running before anything is removed.
	async function deleteAssetRow(row: AssetRowView) {
		const chat = persistentChatRef.current;
		if (!chat) return;
		try {
			const res = await apiFetch(`/api/persistent-agents/${encodeURIComponent(chat.agentId)}/tasks/${encodeURIComponent(row.taskId)}`, { method: "DELETE" });
			const data = await res.json().catch(() => null);
			if (!res.ok) {
				setExportNotice({ kind: "error", text: serverSentence(data) ?? "That didn't work — the files are unchanged." });
				return;
			}
			setExportNotice({ kind: "success", text: "Deleted." });
			if (rightPane?.kind === "artifactViewer" && rightPane.taskId === row.taskId) closePaneFile();
			void refreshAssetRows();
			void refreshRoomFiles();
		} catch {
			setExportNotice({ kind: "error", text: "That didn't work — the files are unchanged." });
		}
	}

	// Remove from list: a list operation only — the
	// ledger row gets a removedAt stamp and the panel hides it; files are kept.
	// No dialog: nothing is destroyed, and the toast's Undo clears the stamp.
	async function removeAssetRow(row: AssetRowView) {
		const chat = persistentChatRef.current;
		if (!chat) return;
		try {
			const res = await apiFetch(`/api/persistent-agents/${encodeURIComponent(chat.agentId)}/tasks/${encodeURIComponent(row.taskId)}/removed`, { method: "POST" });
			const data = await res.json().catch(() => null);
			if (!res.ok) {
				setExportNotice({ kind: "error", text: serverSentence(data) ?? "That didn't work — the list is unchanged." });
				return;
			}
			setRemoveNotice({ taskId: row.taskId });
			if (rightPane?.kind === "artifactViewer" && rightPane.taskId === row.taskId) closePaneFile();
			void refreshAssetRows();
		} catch {
			setExportNotice({ kind: "error", text: "That didn't work — the list is unchanged." });
		}
	}

	async function undoRemoveAssetRow(taskId: string) {
		const chat = persistentChatRef.current;
		setRemoveNotice(null);
		if (!chat) return;
		try {
			await apiFetch(`/api/persistent-agents/${encodeURIComponent(chat.agentId)}/tasks/${encodeURIComponent(taskId)}/removed`, { method: "DELETE" });
		} catch {
			// The refetch below shows the truth either way.
		}
		void refreshAssetRows();
	}

	// Unified delete: Delete on an Attachments card.
	// Stage opens the undo window (the file leaves shelf, panel and manifest at
	// once); the toast's expiry commits (bytes + reading cache go); Undo brings
	// it back. One press for every file: the way back is the notice, not a question.
	async function performFileDelete(fileName: string, went?: FileWent) {
		const chat = persistentChatRef.current;
		if (!chat) return;
		let token: string;
		// The server keeps the file a minute from the Delete (SHELF_TRASH_TTL_MS, persistent-room-shelf.ts): Undo ends before that, however late the answer comes.
		const until = Date.now() + 50_000;
		try {
			token = await stageRoomFileDelete(chat.agentId, fileName, went?.version);
		} catch (e) {
			setExportNotice({ kind: "error", text: went ? inBothRooms(fileName, went) : (e as Error).message || "That didn't work — the file is unchanged." });
			return;
		}
		if (went) draftsWent(chat.agentId, token, went.room.id, `files/${went.as}`);
		// A second delete inside the first one's window: the older staged delete
		// commits now (its own token, its own held bytes) — one visible toast, no
		// lost promise; each window's bytes are independent server-side.
		setFileDeleteNotice((prev) => {
			if (prev?.token) void commitRoomFileDelete(prev.agentId, prev.name, prev.token);
			return { agentId: chat.agentId, name: fileName, token, until, ...(went ? { went } : {}) };
		});
		// A chip staged in the composer names this file; keeping it would make
		// the next Send ask the room to read a file that no longer exists.
		changeStaged(chat.agentId, (s) => {
			releaseStaged(s.filter((entry) => entry.name === fileName));
			return s.filter((entry) => entry.name !== fileName);
		});
		const pane = persistentChatRef.current?.agentId === chat.agentId ? rightPaneRef.current : null;
		if (pane?.kind === "artifactViewer" && pane.artifact?.relativePath === `files/${fileName}`) closePaneFile();
		void refreshRoomFiles();
		void refreshAssetRows();
	}

	async function putFileInRoom(fileName: string, room: RoomToPick, keep: boolean) {
		setFileToMove(null);
		const chat = persistentChatRef.current;
		if (!chat) return;
		try {
			const went = { room, ...(await copyFileToRoom(chat.agentId, fileName, room.id)) };
			// Gone to another room meanwhile: the file is in both, and nothing is taken out of a room out of sight.
			if (persistentChatRef.current?.agentId !== chat.agentId) return;
			if (!keep) return void await performFileDelete(fileName, went);
			setFileDeleteNotice((prev) => {
				if (prev?.token) void commitRoomFileDelete(prev.agentId, prev.name, prev.token);
				return { agentId: chat.agentId, name: fileName, token: null, until: Date.now() + 50_000, went };
			});
		} catch (e) {
			setExportNotice({ kind: "error", text: (e as Error).message || "That didn't work. The file is still here." });
		}
	}

	async function undoFileDelete() {
		const notice = fileDeleteNotice;
		setFileDeleteNotice(null);
		if (!notice) return;
		// Past its last moment, on a page that stood still (a computer that slept): the server may have let the file go.
		if (Date.now() >= notice.until) {
			if (notice.token) void commitRoomFileDelete(notice.agentId, notice.name, notice.token).catch(() => {});
			setExportNotice({ kind: "error", text: "The file could not be restored." });
			return;
		}
		try {
			const restored = notice.token ? await undoRoomFileDelete(notice.agentId, notice.name, notice.token) : notice.name;
			// Back here first: were this to fail, the file would be in both rooms and never in none.
			if (notice.went) {
				const { room, as, version } = notice.went, there = await stageRoomFileDelete(room.id, as, version).catch((e: unknown) => {
					// Changed there since: it stays, as nothing else holds what was written.
					if ((e as { code?: string }).code !== "file_changed") throw e;
				});
				if (there) {
					draftsWent(room.id, there, notice.agentId, `files/${restored}`);
					await commitRoomFileDelete(room.id, as, there);
				}
				else return void setExportNotice({ kind: "error", text: inBothRooms(restored, notice.went) });
			}
			if (restored !== notice.name) setExportNotice({ kind: "success", text: `Restored as “${restored}” — the old name was taken meanwhile.` });
		} catch (e) {
			setExportNotice({ kind: "error", text: (e as Error).message || "The file could not be restored." });
		}
		void refreshRoomFiles();
		void refreshAssetRows();
	}

	// Inline rename (files-management slice): fs rename under the collision
	// rule; the server rewrites ledger references so origin stories and viewer
	// links survive, and the manifest picks the new name up next turn.
	async function renameFileRow(_row: AssetRowView, fileName: string, newName: string) {
		const chat = persistentChatRef.current;
		if (!chat) return;
		try {
			const result = await renameRoomFile(chat.agentId, fileName, newName);
			if (result.collided) {
				setExportNotice(result.unchanged ? { kind: "error", text: `That name is taken. The file is still called “${result.name}”.` } : { kind: "success", text: `Renamed to “${result.name}” — that name was taken.` });
			}
			// A staged composer chip still carries the old name; patch it so the
			// next Send names the file the shelf actually holds.
			if (!result.unchanged) {
				changeStaged(chat.agentId, (s) => s.map((entry) => (entry.name === fileName ? { ...entry, name: result.name, extension: result.name.includes(".") ? result.name.slice(result.name.lastIndexOf(".")).toLowerCase() : "" } : entry)));
			}
			// Another room may be open by now, with a file of the same name.
			const pane = persistentChatRef.current?.agentId === chat.agentId ? rightPaneRef.current : null;
			// An open file stays open under its new name.
			if (pane?.kind === "artifactViewer" && !pane.roomId && pane.artifact.relativePath === `files/${fileName}`) {
				const artifact = { relativePath: `files/${result.name}`, extension: fileExtension(result.name) };
				setRightPane({ ...pane, artifact, ...(pane.asset ? { asset: { ...pane.asset, ...(pane.asset.userFileName ? { userFileName: result.name, taskId: `file:${result.name}` } : {}), artifacts: pane.asset.artifacts.map((each) => (each.relativePath === `files/${fileName}` ? { ...each, ...artifact } : each)) } } : {}), ...(pane.taskId.startsWith("file:") ? { taskId: `file:${result.name}` } : {}) });
			}
		} catch (e) {
			setExportNotice({ kind: "error", text: (e as Error).message || "The file could not be renamed." });
		}
		void refreshRoomFiles();
		void refreshAssetRows();
	}

	// GC approval (contract §4): the POST names exactly the proposed ids; the
	// server re-verifies each against a fresh reference scan before deleting.
	async function confirmTaskStoreGc() {
		const proposal = gcAssessment?.proposal;
		if (!proposal || gcBusy) return;
		setGcBusy(true);
		try {
			const res = await apiFetch("/api/task-store/gc", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ taskIds: proposal.candidates.map((candidate) => candidate.taskId) }),
			});
			if (res.ok) {
				let failedCount = 0;
				try { failedCount = Number(((await res.json()) as { failed?: unknown[] }).failed?.length ?? 0) || 0; } catch {}
				setGcAssessment(null);
				setGcReviewOpen(false);
				void refreshAssetRows();
				void refreshRoomFiles();
				if (failedCount > 0) {
					setExportNotice({ kind: "error", text: failedCount === 1 ? "Cleanup finished, but one folder couldn't be deleted. It will be proposed again next time." : `Cleanup finished, but ${failedCount} folders couldn't be deleted. They will be proposed again next time.` });
				}
			} else {
				// The server refuses before deleting anything, so this is honest.
				setExportNotice({ kind: "error", text: "The cleanup didn't run — nothing was deleted. Try again in a moment." });
			}
		} catch {
			// Leave the dialog open; the user can retry or cancel.
		} finally {
			setGcBusy(false);
		}
	}

	// Remember runs on the server as a job: this starts it and follows it to
	// its end. A closed tab or a reload no longer stops it; Cancel does, from
	// any tab, and a second start on the same conversation attaches to it.
	async function requestCheckpointProposal(targetChat: NonNullable<PersistentChatConfig>, density: CheckpointDensity, rememberText: string, signal?: AbortSignal): Promise<CheckpointProposalResponse> {
		// A paced tail may still be draining after busy cleared — the proposal
		// must see the complete answer.
		flushAssistantStream();
		const targetStatus = roomStatusOf(targetChat.agentId);
		const runtimeKind = targetStatus?.activeThread?.threadId === targetChat.conversationId ? targetStatus.activeThread.runtime?.kind : undefined;
		const transcriptItems = rememberSendsTranscript(runtimeKind) ? itemsRef.current
			.filter((item) => item.kind === "user" || item.kind === "assistant" || item.kind === "system" || item.kind === "tool")
			.map((item) => {
				if (item.kind === "user" || item.kind === "assistant" || item.kind === "system") return { kind: item.kind, id: item.id, text: item.text };
				return { kind: "tool", id: item.id, name: item.name, status: item.status };
			}) : undefined;
		const kept = rememberContinueOnRef.current;
		const continueOn = kept && kept.agentId === targetChat.agentId && kept.conversationId === targetChat.conversationId ? { provider: kept.lock.provider, model: kept.lock.model } : null;
		// The server hands a start the job still reading: a cancel still on its way would stop this one too.
		// A Cancel of this start ends the wait, and the start below is then never sent.
		const cancelsSent = checkpointCancelSentRef.current;
		if (cancelsSent && !signal?.aborted) await Promise.race([cancelsSent, new Promise<void>((resolve) => signal?.addEventListener("abort", () => resolve(), { once: true }))]);
		const res = await apiFetch(`/api/persistent-agents/${encodeURIComponent(targetChat.agentId)}/checkpoint/propose`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			...(signal ? { signal } : {}),
			body: JSON.stringify({
				conversationId: targetChat.conversationId,
				density,
				rememberText,
				background: true,
				...(transcriptItems ? { items: transcriptItems } : {}),
				...(continueOn ? { continueOn } : {}),
			}),
		});
		if (!res.ok) throw await rememberRequestError(res);
		return await followCheckpointJob(targetChat, signal);
	}

	/**
	 * Polls the Remember job on this conversation once a second ("part 2 of
	 * 4", the wait line) until it ends, then reads its proposal or its notice.
	 * Two answers of none past the first seconds mean the server restarted and ended the
	 * job; the parts it had read are kept, and the dialog says how many.
	 */
	async function followCheckpointJob(targetChat: NonNullable<PersistentChatConfig>, signal?: AbortSignal): Promise<CheckpointProposalResponse> {
		const base = `/api/persistent-agents/${encodeURIComponent(targetChat.agentId)}/checkpoint`;
		const query = `conversationId=${encodeURIComponent(targetChat.conversationId)}`;
		const startedAt = Date.now();
		let missing = 0;
		const stopIfCancelled = () => {
			if (!signal?.aborted) return;
			throw signal.reason instanceof Error ? signal.reason : Object.assign(new Error("Remember was cancelled."), { name: "AbortError" });
		};
		for (;;) {
			stopIfCancelled();
			try {
				const res = await apiFetch(`${base}/progress?${query}`, signal ? { signal } : {});
				const progress = res.ok ? await res.json() as { state?: string; read?: number; of?: number; wait?: ModelWait; continueOn?: { provider: string; model: string } } : null;
				if (progress?.state === "none") {
					if (Date.now() - startedAt >= 3_000 && ++missing >= 2) throw new Error(rememberRestartSentence());
				} else if (progress) {
					missing = 0;
					if (progress.state === "restarted") throw new Error(rememberRestartSentence());
					// A job followed after a reload carries its switch from the start, so a failed read run again keeps it.
					if (progress.continueOn) rememberContinueOnRef.current = { agentId: targetChat.agentId, conversationId: targetChat.conversationId, lock: { provider: progress.continueOn.provider, model: progress.continueOn.model } };
					if (progress.state !== "reading") break;
					if (typeof progress.read === "number" && typeof progress.of === "number") {
						setCheckpointProgress({ read: progress.read, of: progress.of, ...(progress.wait ? { wait: progress.wait } : {}) });
					}
				}
			} catch (error) {
				stopIfCancelled();
				if (error instanceof Error && !(error instanceof TypeError)) throw error;
			}
			await new Promise((resolve) => window.setTimeout(resolve, 1_000));
		}
		stopIfCancelled();
		const res = await apiFetch(`${base}/result?${query}`, signal ? { signal } : {});
		if (!res.ok) throw await rememberRequestError(res);
		const proposal = await res.json() as CheckpointProposalResponse;
		const currentChat = persistentChatRef.current;
		if (!currentChat || currentChat.agentId !== targetChat.agentId || currentChat.conversationId !== targetChat.conversationId || proposal.agentId !== targetChat.agentId || proposal.conversationId !== targetChat.conversationId || proposal.process?.parentConversationId !== targetChat.conversationId) throw new Error(REMEMBER_OTHER_CONVERSATION_OPEN);
		// A job read back after a reload carries its switch: Generate again keeps asking for it.
		if (proposal.continueOn) rememberContinueOnRef.current = { agentId: targetChat.agentId, conversationId: targetChat.conversationId, lock: { provider: proposal.continueOn.provider, model: proposal.continueOn.model } };
		return proposal;
	}

	// A note or open item changed, on Home or in a room: the lists' own counts are read again, so that no two places on one screen differ.
	useEffect(() => {
		let soon: number | undefined;
		const read = () => {
			window.clearTimeout(soon);
			soon = window.setTimeout(() => void refreshPersistentAgentStatusRef.current(), 150);
		};
		const stops = [onMemoryChanged(read), onMemoryWritten(read)];
		// Changed elsewhere while this page was out of sight: Home reads its items again then, and the counts with them.
		const back = () => { if (document.visibilityState === "visible") read(); };
		document.addEventListener("visibilitychange", back);
		return () => { for (const stop of stops) stop(); window.clearTimeout(soon); document.removeEventListener("visibilitychange", back); };
	}, []);

	// A Forget in another window discards the entry this dialog holds: the dialog drops it and says why, so Save is
	// never offered for words that are gone. Another entry shown since keeps its place.
	useEffect(() => {
		const held = checkpointProposal;
		if (!held) return;
		let moved = false;
		const stopListening = onMemoryChanged((changed) => {
			if (changed !== held.agentId) return;
			void (async () => {
				const res = await apiFetch(`/api/persistent-agents/${encodeURIComponent(held.agentId)}/checkpoint/result?conversationId=${encodeURIComponent(held.conversationId)}`).catch(() => null);
				if (!res || res.ok || moved) return;
				const error = await rememberRequestError(res);
				if (moved || error.code !== "memory_run_forgotten") return;
				setCheckpointEdits(null);
				setCheckpointProposal(null);
				setCheckpointProposalError(error.message);
			})();
		});
		return () => {
			moved = true;
			stopListening();
		};
	}, [checkpointProposal]);

	async function rememberRequestError(res: Response): Promise<ApiRequestError> {
		let message = "Remember stopped unexpectedly. Nothing was saved. Generate again.";
		let code: string | undefined;
		let details: unknown;
		try {
			const body = await res.json();
			message = serverSentence(body) ?? message;
			if (typeof body?.code === "string") code = body.code;
			if (body?.details !== undefined) details = body.details;
		} catch {}
		return new ApiRequestError(message, res.status, code, details);
	}

	/** A cancel returns to the dialog as it was; a model that cannot be reached gets the one notice; any other failure says why. */
	function showCheckpointProposalFailure(e: unknown, cancel: AbortController) {
		if (e instanceof ApiRequestError && e.code === "conversation_moved") {
			setCheckpointPreviewOpen(false);
			setRoomMovedOn(true);
			return;
		}
		const notice = cancel.signal.aborted ? null : modelNoticeFromError(e);
		if (notice) setCheckpointProposalNotice(notice);
		else if (!cancel.signal.aborted) setCheckpointProposalError(formatRememberError((e as Error).message));
		else if (cancel.signal.reason instanceof Error && cancel.signal.reason.name !== "AbortError") setCheckpointProposalError(cancel.signal.reason.message);
	}

	async function generateCheckpointProposal() {
		const targetChat = persistentChat;
		if (!targetChat || checkpointProposalLoading) return;
		if (busyRef.current || turnCancellingRef.current) {
			setCheckpointProposalError("Stop or wait for the current response before remembering.");
			return;
		}
		if (checkpointProposal && checkpointEdits?.key === checkpointEditsKey(checkpointProposal) && !sameCheckpointFields(checkpointEdits.fields, checkpointFieldsOf(checkpointProposal))) {
			const ok = await confirmDialog({ title: "Generate again replaces your edits.", confirmLabel: "Generate again" });
			if (!ok) return;
		}
		setCheckpointEdits(null);
		setCheckpointProposalLoading(true);
		setCheckpointProposalError(null);
		setCheckpointProposalNotice(null);
		setCheckpointApprovalError(null);
		setCheckpointApprovalResult(null);
		setCheckpointProposal(null);
		const cancel = new AbortController();
		checkpointProposalAbortRef.current = cancel;
		try {
			const proposal = await requestCheckpointProposal(targetChat, checkpointDensity, checkpointRememberText, cancel.signal);
			setCheckpointProposal(proposal);
		} catch (e) {
			showCheckpointProposalFailure(e, cancel);
		} finally {
			if (checkpointProposalAbortRef.current === cancel) checkpointProposalAbortRef.current = null;
			setCheckpointProposalLoading(false);
		}
	}

	/** Cancel, from this tab or any other: the job on the server stops; the parts it read stay kept. */
	function cancelCheckpointProposal() {
		checkpointProposalAbortRef.current?.abort();
		// The server drops the switch with the job: Remember run again is Remember alone.
		rememberContinueOnRef.current = null;
		sendCheckpointCancel(false);
	}

	/** Discard: the kept proposal and parts go too, so a reopened dialog starts fresh. */
	function discardCheckpointProposalOnServer() {
		sendCheckpointCancel(true);
	}

	/** The dialog goes on at once; the next start waits for this answer (`checkpointCancelSentRef`). */
	function sendCheckpointCancel(discard: boolean) {
		const chat = persistentChatRef.current;
		if (!chat) return;
		const sent = apiFetch(`/api/persistent-agents/${encodeURIComponent(chat.agentId)}/checkpoint/cancel`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ conversationId: chat.conversationId, ...(discard ? { discard: true } : {}) }) }).then(() => {}, () => {});
		// Answers can come back out of order: the next start waits for every one still on its way.
		const earlier = checkpointCancelSentRef.current;
		checkpointCancelSentRef.current = earlier ? Promise.all([earlier, sent]).then(() => {}) : sent;
	}

	/**
	 * A Remember this conversation already has on the server: one still
	 * reading (started in another tab, or before a reload) is followed in the
	 * dialog, and a finished one's entry is shown; entering the room opens the
	 * dialog for either, so an entry read while the tab was closed waits there.
	 */
	async function resumeCheckpointJob(openOnEntry: boolean) {
		const targetChat = persistentChatRef.current;
		if (!targetChat || checkpointProposalAbortRef.current || checkpointProposal) return;
		// The desktop has no Remember: a job left from before the update never opens its dialog there.
		if (rememberGone(knownRemoteClientContext() ?? clientContext)) return;
		// Remember changes the room's memory, the owner's and editors' (roomControls): someone who can only chat never gets its dialog.
		if (!roomControls(roomStatusOf(targetChat.agentId)?.sharing).changes) return;
		let state: string | undefined;
		let continueOnFailed = false;
		try {
			const res = await apiFetch(`/api/persistent-agents/${encodeURIComponent(targetChat.agentId)}/checkpoint/progress?conversationId=${encodeURIComponent(targetChat.conversationId)}`);
			if (!res.ok) return;
			const progress = (await res.json()) as { state?: string; continueOn?: { provider: string; model: string } };
			state = progress.state;
			// A job read after a reload carries its switch, whatever its state: Remember run again keeps asking for it.
			if (progress.continueOn) rememberContinueOnRef.current = { agentId: targetChat.agentId, conversationId: targetChat.conversationId, lock: { provider: progress.continueOn.provider, model: progress.continueOn.model } };
			continueOnFailed = state === "failed" && Boolean(progress.continueOn);
		} catch {
			return;
		}
		// The app restarted while Remember read this conversation: the dialog says so, with Generate again and Discard.
		if (state === "restarted") {
			setCheckpointPreviewOpen(true);
			setCheckpointProposalError(rememberRestartSentence());
			return;
		}
		// A Remember and switch that failed meanwhile opens too, with its reason and Generate again, so the switch is not lost unseen.
		if (state !== "reading" && state !== "done" && !continueOnFailed) return;
		if (!openOnEntry && !checkpointPreviewOpen) return;
		if (checkpointProposalAbortRef.current) return;
		setCheckpointPreviewOpen(true);
		setCheckpointProposalLoading(true);
		setCheckpointProposalError(null);
		setCheckpointProposalNotice(null);
		const cancel = new AbortController();
		checkpointProposalAbortRef.current = cancel;
		try {
			setCheckpointProposal(await followCheckpointJob(targetChat, cancel.signal));
		} catch (e) {
			// A finished entry the conversation has moved past says so (the reply's own sentence, with Generate again and Discard).
			if (e instanceof ApiRequestError && e.status === 404) setCheckpointProposalError(formatRememberError(e.message));
			else showCheckpointProposalFailure(e, cancel);
		} finally {
			if (checkpointProposalAbortRef.current === cancel) checkpointProposalAbortRef.current = null;
			setCheckpointProposalLoading(false);
		}
	}

	useEffect(() => {
		if (!checkpointProposalLoading) setCheckpointProgress(null);
	}, [checkpointProposalLoading]);

	// Leaving the conversation (Back, Home, another room) stops this page's
	// following of its Remember; the job reads on, and entering again follows it anew.
	const followedConversation = persistentChat ? `${persistentChat.agentId}\n${persistentChat.conversationId}` : "";
	useEffect(() => () => {
		checkpointProposalAbortRef.current?.abort();
		checkpointProposalAbortRef.current = null;
	}, [followedConversation]);

	// Entering a room whose conversation Remember is reading opens the dialog
	// in its reading state, with the read count, the wait line and Cancel; one
	// whose Remember finished opens it on the entry.
	useEffect(() => {
		void resumeCheckpointJob(true);
	}, [persistentChat?.agentId, persistentChat?.conversationId, rememberLookupNonce]);

	// Opening the dialog shows a proposal a finished job kept.
	useEffect(() => {
		if (checkpointPreviewOpen) closeSidebarOnPhone();
		if (checkpointPreviewOpen) void resumeCheckpointJob(false);
	}, [checkpointPreviewOpen]);

	async function bindToApprovedCheckpointRuntime(approval: CheckpointApprovalResponse, targetChat: NonNullable<PersistentChatConfig>): Promise<void> {
		// The save landed; a tab that moved to another conversation meanwhile does not switch, and parks with the saved line.
		const currentChat = persistentChatRef.current;
		if (!currentChat || currentChat.agentId !== targetChat.agentId || currentChat.conversationId !== targetChat.conversationId) throw new Error(REMEMBER_OTHER_CONVERSATION_OPEN);
		const freshThreadId = approval.postCheckpoint.activeThreadId || approval.runtimeBoundary.newThreadId;
		const record = await fetchPersistentAgentThread(targetChat.agentId, freshThreadId);
		const thread = threadRecordToLocalThread(record, targetChat.displayName);
		const liveThread = { ...thread, state: "live" as const };
		// Deliberate boundary rebind: this close must not trigger auto-reconnect.
		suppressReconnectRef.current = true;
		try { wsRef.current?.close(); } catch {}
		setUsage(ZERO_USAGE);
		setContextHealth(null);
		setPreview(null);
		setBusy(false);
		flushAssistantStream();
		clearTransientStreamNotes();
		dispatchStream({ type: "reset" });
		toolByIdRef.current.clear();
		serverToolByIdRef.current.clear();
		hiddenRoutineToolByIdRef.current.clear();
		forgetLiveTurnProgress();
		retrievalActivityIdRef.current = null;
		setPersistentThread(null);
		setPersistentChat(null);
		setConversationId(liveThread.conversationId);
		setItems(liveThread.items);
		setPersistentThread(liveThread);
		setPersistentChat({ agentId: liveThread.agentId, displayName: liveThread.displayName, conversationId: liveThread.conversationId, model: liveThread.model });
		// Consult MR-5 checkpoint EXCEPTION (§2.3): the checkpoint closes this thread
		// and prepares a fresh one; an un-transferred-into-memory consult must survive
		// into it. The server-created fresh thread starts empty (the checkpoint write
		// path is off-limits), so carry the queue client-side onto the fresh thread's
		// first save. The fresh transcript has no consult display items, so the hint
		// set is empty even though the blocks still ride the next prompt.
		const carriedQueue = pendingHandoffsRef.current;
		applyPendingHandoffs(carriedQueue, deriveTrailingConsultIds(liveThread.items, carriedQueue.length));
		await savePersistentAgentThread(liveThread, "active", "checkpoint", liveThread.items, carriedQueue);
		setCurrentModel(liveThread.model);
		setView("chat");
		setSessionVersion((v) => v + 1);
	}

	// Forget's clears, on the page that pressed it and on every other page that follows the room: the unsent
	// text dies with the conversation it was written for, the box, the parked draft and the pending transfers.
	// (Queued messages go with the conversation itself.)
	// Rooms where a Forget took words only this page held (its box, a parked draft, a send or edit lost with a connection):
	// the next ready of the room says so, once. And the Forgets this page has shown its person's notice of, by room.
	const forgottenHereRef = useRef(new Set<string>());
	const forgetNoticesShownRef = useRef(new Set<string>());
	// The server is told a Forget's notice was shown only once its line is on the screen, uncovered: a tab in the
	// background, or Settings over the room, closed unseen leaves it for the next page.
	const forgetNoticeSeenRef = useRef<{ ws: WebSocket; forget: string } | null>(null);
	const tellForgetNoticeSeen = useCallback(() => {
		const seen = forgetNoticeSeenRef.current;
		if (!seen || !forgottenLineInView()) return;
		forgetNoticeSeenRef.current = null;
		try { seen.ws.send(JSON.stringify({ type: "forget_notice_seen", forget: seen.forget })); } catch {}
	}, []);
	useEffect(() => {
		// Looked at again while one waits: each change that can uncover the line (a closed Settings, a scroll) is not an event.
		const look = window.setInterval(tellForgetNoticeSeen, 1000);
		document.addEventListener("visibilitychange", tellForgetNoticeSeen);
		return () => {
			window.clearInterval(look);
			document.removeEventListener("visibilitychange", tellForgetNoticeSeen);
		};
	}, [tellForgetNoticeSeen]);
	/**
	 * Says once, in the line above the box, that a Forget removed words of this person's: words only this page held
	 * (`here`), or ones the server held (`forgetNotice`, the Forget's id, which the server is told was shown once the page
	 * is in view). A page that showed one Forget's notice already, or showed its own for it, shows none again.
	 */
	function tellForgottenWords(ws: WebSocket, agentId: string, here: boolean, forgetNotice: unknown): void {
		const local = forgottenHereRef.current.delete(agentId) || here;
		const forget = typeof forgetNotice === "string" && forgetNotice ? forgetNotice : null;
		const key = forget ? `${agentId}\0${forget}` : null;
		if (local || (key && !forgetNoticesShownRef.current.has(key))) setBoxNotice((was) => ({ key: (was?.key ?? 0) + 1, words: FORGOTTEN_WORDS_NOTICE, mark: FORGOTTEN_NOTICE_MARK }));
		if (!key || !forget) return;
		forgetNoticesShownRef.current.add(key);
		forgetNoticeSeenRef.current = { ws, forget };
		tellForgetNoticeSeen();
	}

	function clearForgottenWork(agentId: string): void {
		// On a shared server, where a Forget may take what someone else was writing, its person is told; the desktop clears as before.
		const shared = knownRemoteClientContext()?.sharedServer === true;
		const box = persistentChatRef.current?.agentId === agentId ? currentBox() : null;
		const parked = roomDraftsRef.current.get(agentId)?.box;
		if (shared && ((box && boxHolds(box)) || (parked && boxHolds(parked)))) forgottenHereRef.current.add(agentId);
		dropRoomWords(agentId, "conversation");
		// What it holds of the room's line goes, and the next ready's count is this Forget's, not one more.
		if (forgetRoom(agentId) && shared) forgottenHereRef.current.add(agentId);
		setComposerPrefill(EMPTY_BOX);
		setComposerResetNonce((value) => value + 1);
		applyPendingHandoffs([], new Set());
	}

	async function bindToMementoRuntime(result: PersistentAgentMementoBoundaryResponse, targetChat: NonNullable<PersistentChatConfig>): Promise<void> {
		// A memento boundary is a forget flow: the parked draft dies with the
		// conversation it was written for (dropping it up front also covers the
		// park-on-launcher failure branch below).
		clearForgottenWork(targetChat.agentId);
		const freshThreadId = result.postMemento.activeThreadId || result.runtimeBoundary.newThreadId;
		const record = await fetchPersistentAgentThread(targetChat.agentId, freshThreadId);
		const thread = threadRecordToLocalThread(record, targetChat.displayName);
		const liveThread = { ...thread, state: "live" as const };
		// Deliberate boundary rebind (memento can land mid-stream): this close
		// must not trigger auto-reconnect or the interrupted-note save.
		suppressReconnectRef.current = true;
		try { wsRef.current?.close(); } catch {}
		setUsage(ZERO_USAGE);
		setContextHealth(null);
		setPreview(null);
		setBusy(false);
		flushAssistantStream();
		clearTransientStreamNotes();
		dispatchStream({ type: "reset" });
		toolByIdRef.current.clear();
		serverToolByIdRef.current.clear();
		hiddenRoutineToolByIdRef.current.clear();
		forgetLiveTurnProgress();
		retrievalActivityIdRef.current = null;
		setPersistentThread(null);
		setPersistentChat(null);
		setConversationId(liveThread.conversationId);
		setItems(liveThread.items);
		setPersistentThread(liveThread);
		setPersistentChat({ agentId: liveThread.agentId, displayName: liveThread.displayName, conversationId: liveThread.conversationId, model: liveThread.model });
		try {
			await savePersistentAgentThread(liveThread, "active", "memento", liveThread.items, []);
		} catch (e) {
			// The fresh thread may inherit a model the active AI profile no longer
			// provides (Memento is how a stuck room gets freed), and activating it
			// then trips the model gate; transient failures land here too. The
			// boundary itself was applied — park the room on the launcher and say
			// so, rather than failing silently or erroring inside a dead chat.
			setPersistentChat(null);
			setPersistentThread(null);
			setItems([]);
			setPersistentResumeError(`The conversation was reset, but the room could not be reopened automatically: ${(e as Error).message} Enter it again from its card.`);
			setView("home");
			void refreshPersistentAgentStatus();
			return;
		}
		setCurrentModel(liveThread.model);
		setView("chat");
		setSessionVersion((v) => v + 1);
	}

	async function approveCheckpointProposal(approvedFields: CheckpointApprovalEditFields) {
		const targetChat = persistentChat;
		const proposal = checkpointProposal;
		if (!targetChat || !proposal || checkpointApprovalLoading) return;
		if (busyRef.current || turnCancellingRef.current) {
			setCheckpointApprovalError("Stop the answer or wait for it to finish, then save.");
			return;
		}
		if (proposal.agentId !== targetChat.agentId) {
			setCheckpointApprovalError(REMEMBER_OTHER_CONVERSATION_OPEN);
			return;
		}
		if (proposal.conversationId !== targetChat.conversationId || proposal.process?.parentConversationId !== targetChat.conversationId) {
			setCheckpointApprovalError(REMEMBER_OTHER_CONVERSATION_OPEN);
			return;
		}
		setCheckpointApprovalLoading(true);
		setCheckpointApprovalError(null);
		try {
			const savedHereBefore = checkpointSavesSentRef.current.has(checkpointSaveKey(targetChat));
			let approval: CheckpointApprovalResponse;
			let answerWasLost = false;
			try {
				approval = await requestCheckpointApproval(targetChat, proposal, approvedFields);
			} catch (e) {
				if (!saveAnswerLost(e)) throw e;
				// The answer was lost: the line says so, and the room says once it answers whether this conversation saved.
				setCheckpointApprovalError(SAVE_ANSWER_LOST_SENTENCE);
				const landed = await lostRememberSaveLanded(targetChat, proposal, approvedFields);
				if (!landed) {
					setCheckpointApprovalError(SAVE_NOT_LANDED_SENTENCE);
					return;
				}
				approval = landed;
				answerWasLost = true;
				setCheckpointApprovalError(null);
			}
			void refreshPersistentAgentStatus();
			// A save that had already landed parks the window, unless it filled the room or this window's answer was the one lost: then its page shows.
			if (approval.alreadySaved && !answerWasLost && !roomFilledBy(approval)) { parkAfterSavedRemember(targetChat, savedHereBefore ? REMEMBER_SAVED_REOPEN_SENTENCE : REMEMBER_SAVED_ELSEWHERE_SENTENCE); return; }
			// A tab that moved to another conversation meanwhile never shows this save's page: the card says it.
			// Asked before the bind, which is what moves this tab to the fresh conversation.
			if (tabMovedFrom(targetChat)) return;
			// A save that fills the room never binds: the empty conversation would be refused. Its page offers Memorize.
			if (!roomFilledBy(approval)) {
				try { await bindToApprovedCheckpointRuntime(approval, targetChat); } catch { parkAfterSavedRemember(targetChat); return; }
			}
			setCheckpointApprovalResult(approval);
		} catch (e) {
			setCheckpointApprovalError(formatRememberError((e as Error).message));
		} finally {
			setCheckpointApprovalLoading(false);
		}
	}

	/**
	 * After a Remember Save whose answer was lost: once the server answers, the
	 * room says whether this conversation saved, and a saved one gives its answer
	 * again (the Save sent again writes nothing). It is sent with the fields the
	 * first Save sent, so the server checks what the person typed. Null: it did
	 * not save.
	 */
	async function lostRememberSaveLanded(targetChat: NonNullable<PersistentChatConfig>, proposal: CheckpointProposalResponse, approvedFields: CheckpointApprovalEditFields): Promise<CheckpointApprovalResponse | null> {
		const progress = await askUntilAnswered(() => fetchJson<{ saved?: true }>(`/api/persistent-agents/${encodeURIComponent(targetChat.agentId)}/checkpoint/progress?conversationId=${encodeURIComponent(targetChat.conversationId)}`));
		if (!progress.saved) return null;
		return await askUntilAnswered(() => requestCheckpointApproval(targetChat, proposal, approvedFields));
	}

	function checkpointSaveKey(chat: NonNullable<PersistentChatConfig>): string {
		return `${chat.agentId}\n${chat.conversationId}`;
	}

	/**
	 * Save sends the three parts: the server builds the page from the
	 * proposal's heading, each part under the one rule, so nothing typed in a
	 * part can read as another part.
	 */
	async function requestCheckpointApproval(targetChat: NonNullable<PersistentChatConfig>, proposal: CheckpointProposalResponse, approvedFields: CheckpointApprovalEditFields): Promise<CheckpointApprovalResponse> {
		checkpointSavesSentRef.current.add(checkpointSaveKey(targetChat));
		const res = await apiFetch(`/api/persistent-agents/${encodeURIComponent(targetChat.agentId)}/checkpoint/approve`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				conversationId: targetChat.conversationId,
				model: targetChat.model,
				density: proposal.density,
				proposal,
				approvedFields,
			}),
		});
		if (!res.ok) {
			let message = `Failed to save this memory (${res.status})`;
			let code: string | undefined;
			try {
				const body = await res.json();
				message = serverSentence(body) ?? message;
				if (typeof body?.code === "string") code = body.code;
			} catch {}
			// A proxy's 502 with no word of its own is a lost answer, as the network's is.
			throw new ApiRequestError(message, res.status, code);
		}
		const approval = await res.json() as CheckpointApprovalResponse;
		if (approval.agentId !== targetChat.agentId || approval.conversationId !== targetChat.conversationId) throw new Error(REMEMBER_OTHER_CONVERSATION_OPEN);
		return approval;
	}

	async function runQuickCheckpoint() {
		const targetChat = persistentChat;
		if (!targetChat || checkpointProposalLoading || checkpointApprovalLoading) return;
		if (busyRef.current || turnCancellingRef.current) return;
		setCheckpointQuickRequested(true);
		setCheckpointQuickBlockedReasons(null);
		setCheckpointDensity("standard");
		setCheckpointRememberText("");
		setCheckpointProposal(null);
		setCheckpointProposalError(null);
		setCheckpointProposalNotice(null);
		setCheckpointApprovalError(null);
		setCheckpointApprovalResult(null);
		setCheckpointPreviewOpen(true);
		setCheckpointProposalLoading(true);
		let proposal: CheckpointProposalResponse;
		const cancel = new AbortController();
		checkpointProposalAbortRef.current = cancel;
		try {
			proposal = await requestCheckpointProposal(targetChat, "standard", "", cancel.signal);
			setCheckpointProposal(proposal);
		} catch (e) {
			showCheckpointProposalFailure(e, cancel);
			setCheckpointProposalLoading(false);
			return;
		} finally {
			if (checkpointProposalAbortRef.current === cancel) checkpointProposalAbortRef.current = null;
		}
		setCheckpointProposalLoading(false);
		if (quickRememberNeedsPreview(proposal)) {
			setCheckpointQuickBlockedReasons([]);
			return;
		}
		// The room decides whether a blocker-free proposal may skip the preview.
		// Off (or unreadable) means review-first: the safe direction is showing
		// the proposal, never silently applying it.
		const skipsPreview = await fetchQuickCheckpointPreference(targetChat.agentId);
		setRememberSkipsPreview(skipsPreview);
		// Off: the review simply opens, as Remember's own review.
		if (!skipsPreview) {
			setCheckpointQuickRequested(false);
			return;
		}
		setCheckpointApprovalLoading(true);
		try {
			const approvedFields = { sessionArc: proposal.fields.sessionArc, body: proposal.fields.body, parked: proposal.fields.parked?.trim() || "None" }; // not shown
			const savedHereBefore = checkpointSavesSentRef.current.has(checkpointSaveKey(targetChat));
			let approval: CheckpointApprovalResponse;
			try {
				approval = await requestCheckpointApproval(targetChat, proposal, approvedFields);
			} catch (e) {
				if (!saveAnswerLost(e)) throw e;
				// The answer was lost: once the server answers, the room says whether this conversation saved.
				const landed = await lostRememberSaveLanded(targetChat, proposal, approvedFields);
				if (!landed) throw new Error(SAVE_NOT_LANDED_SENTENCE);
				approval = { ...landed, alreadySaved: undefined };
			}
			void refreshPersistentAgentStatus();
			if (approval.alreadySaved && !roomFilledBy(approval)) { parkAfterSavedRemember(targetChat, savedHereBefore ? REMEMBER_SAVED_REOPEN_SENTENCE : REMEMBER_SAVED_ELSEWHERE_SENTENCE); return; }
			if (roomFilledBy(approval)) {
				if (tabMovedFrom(targetChat)) return;
				setCheckpointApprovalResult(approval);
				setCheckpointPreviewOpen(true);
				return;
			}
			try { await bindToApprovedCheckpointRuntime(approval, targetChat); } catch { parkAfterSavedRemember(targetChat); return; }
			resetCheckpointInput();
			// "automatically" is deliberate: the saved line must disclose that no
			// human reviewed this entry before it was written.
			const refusedWhole = rememberRefusedWholeSentence(proposal);
			let savedNote = refusedWhole ? refusedWhole.replace(/^[^.]*\./, t("Saved to memory automatically.")) : "Saved to memory automatically.";
			// The manual path shows the sessions-cap heads-up in the preview; the
			// auto path has no preview, so it rides the saved line instead.
			const headsUp = recentSessionsHeadsUp(approval.recentContextEntryCount);
			if (headsUp) savedNote += ` ${headsUp}`;
			setItems((s) => [...s, { kind: "system", id: nid(), text: savedNote }]);
		} catch (e) {
			// The cause only when it is one of Remember's plain sentences: no raw text.
			const cause = formatRememberError((e as Error).message);
			setCheckpointApprovalError(`Saving did not work this time. Here is the entry to save.${isPlainRememberSentence(cause) ? ` ${cause}` : ""}`);
		} finally {
			setCheckpointApprovalLoading(false);
		}
	}

	// The save landed and only opening the fresh conversation failed, or the save
	// had already landed: the room is parked on Home with the plain outcome, and
	// the entry is never offered again. Only a save this window never sent was
	// saved in another window, and Home says so.
	// A tab that moved to another conversation meanwhile stays where it went.
	function parkAfterSavedRemember(targetChat: NonNullable<PersistentChatConfig>, sentence = REMEMBER_SAVED_REOPEN_SENTENCE): void {
		if (tabMovedFrom(targetChat)) return;
		resetCheckpointInput();
		setPersistentChat(null);
		setPersistentThread(null);
		setItems([]);
		setPersistentResumeError(sentence);
		setView("home");
		void refreshPersistentAgentStatus();
	}

	function tabMovedFrom(targetChat: NonNullable<PersistentChatConfig>): boolean {
		const currentChat = persistentChatRef.current;
		return !!currentChat && (currentChat.agentId !== targetChat.agentId || currentChat.conversationId !== targetChat.conversationId);
	}

	/** `keepTyped`: a reconnect keeps the dialog as it was and what the person typed and chose in it. */
	function resetCheckpointInput(keepTyped = false) {
		// The page that says what was saved stays until the person closes it: the room's connection is made anew right
		// after a save, and a try that fails then is no reason to start the dialog over.
		if (keepTyped && checkpointSavedRef.current) return;
		if (!keepTyped) {
			setCheckpointPreviewOpen(false);
			setCheckpointRememberText("");
			setCheckpointDensity("standard");
		}
		setCheckpointEdits(null);
		setCheckpointProposal(null);
		setCheckpointProposalError(null);
		setCheckpointProposalNotice(null);
		setCheckpointProposalLoading(false);
		setCheckpointApprovalError(null);
		setCheckpointApprovalLoading(false);
		setCheckpointApprovalResult(null);
		setCheckpointQuickRequested(false);
		setCheckpointQuickBlockedReasons(null);
	}

	function resetAbsorbWorkflow() {
		maintainRunRef.current += 1;
		cancelFirstRead();
		clearAbsorbKeepDraft();
		setAbsorbWorkflow(CLOSED_ABSORB_WORKFLOW);
	}

	function resetReviewWorkflow() {
		maintainRunRef.current += 1;
		cancelFirstRead();
		clearReviewKeepDraft();
		setReviewWorkflow(CLOSED_REVIEW_WORKFLOW);
	}

	function resetMaintainWorkflows() {
		setMaintainChooserOpen(false);
		setMaintainTarget(null);
		setMaintainConfirm(null);
		resetAbsorbWorkflow();
		resetReviewWorkflow();
	}

	/** Closes the socket to make way for the next one: its close leaves the connection's chrome to the socket effect. */
	function closeSocketForNext(): void {
		const closing = wsRef.current;
		if (closing) closedForNextRef.current.add(closing);
		try { closing?.close(); } catch {}
	}

	/** `rebind`: the same room's conversation binds again after a dropped connection. */
	function resetLiveUiState(keepRememberTyped = false, rebind = false) {
		// This close is deliberate (a navigation/rebind path owns what happens
		// next): it must not trigger the auto-reconnect, nor say the connection
		// is lost, as every caller binds a room or goes Home next.
		suppressReconnectRef.current = true;
		closeSocketForNext();
		setUsage(ZERO_USAGE);
		setContextHealth(null);
		// The effort shown belongs to the room being left: the next room's ready
		// frame brings its own sticky level and its own model's capability.
		if (!rebind) setRoomEffort(null);
		// The same room again, after a reminder or a lost connection: a file or a report open beside the chat stays.
		if (!rebind || rightPaneRef.current?.kind === "preview") setPreview(null);
		setCurrentModelState(NO_CURRENT_MODEL);
		setComposerPrefill(EMPTY_BOX);
		setComposerResetNonce((value) => value + 1);
		// A turn waited on through the drop keeps its open answer across the
		// rebind: what arrived goes on appearing, and the replay continues from
		// what is on screen (turn_reattach).
		if (!(rebind && turnLinkRef.current === "reconnecting")) {
			setTurnLink("live");
			// An answer held only in part stays so across a rebind of the room until its landing shows (the ready reads it).
			if (!rebind) setFollowedTurn(null);
			setBusy(false);
			flushAssistantStream();
			clearTransientStreamNotes();
			dispatchStream({ type: "reset" });
		}
		toolByIdRef.current.clear();
		serverToolByIdRef.current.clear();
		hiddenRoutineToolByIdRef.current.clear();
		forgetLiveTurnProgress();
		retrievalActivityIdRef.current = null;
		resetCheckpointInput(keepRememberTyped);
		resetMaintainWorkflows();
		setRoomMovedOn(false);
	}

	// Why this room cannot be maintained right now, in words that name the way
	// out; null when Maintain can start. Mirrors the launcher card's canMaintain.
	function maintainBlockedReason(agentId: PersistentAgentId): string | null {
		if (persistentChat) return "A room session is open. Close it, then start Maintain.";
		// An open conversation, here or elsewhere, never locks Maintain: it keeps
		// the boot it started with, and its next bind boots on the memory as it is
		// then. A save that meets a turn waits for it on the server.
		const status = roomStatusOf(agentId) ?? null;
		if (status && status.exists && status.status !== "ready" && status.status !== "needs_absorb") return "This room needs attention before it can be maintained.";
		if (status && nothingToMaintain(status.memoryStatus)) return NOTHING_TO_MAINTAIN_SENTENCE;
		return null;
	}

	// Where the room learns from the chat, Maintain is gone: an old Maintain address opens the room instead.
	function maintainGone(): boolean {
		return rememberGone(knownRemoteClientContext() ?? clientContext);
	}

	function openMaintainChooser(target: MaintainTarget): boolean {
		if (maintainGone() || maintainBlockedReason(target.agentId)) return false;
		// Maintain changes the room's memory: the owner's and editors', never a member's (roomControls).
		if (!roomControls(roomStatusOf(target.agentId)?.sharing).changes) return false;
		setMaintainTarget(target);
		resetAbsorbWorkflow();
		resetReviewWorkflow();
		setMaintainChooserOpen(true);
		// A Memorize a restart left waiting for Save or Discard opens at once, not behind the chooser.
		const opened = maintainRunRef.current;
		void fetchAbsorbStatus(target.agentId).then((availability) => {
			if (availability.waitingRunId && opened === maintainRunRef.current) void startAbsorbWorkflow({ target });
		}, () => {});
		// So does a Review still tidying, after a reload. A card left ready waits behind the chooser, where Review opens it.
		void fetchReviewStatus(target.agentId).then(async (status) => {
			if (!status.waitingRunId || opened !== maintainRunRef.current) return;
			const waiting = await fetchReviewRun(target.agentId, status.waitingRunId);
			if (reviewRunIsWorking(waiting.state) && opened === maintainRunRef.current) void startPruneMemoryWorkflow(target);
		}).catch(() => {});
		return true;
	}

	function closeMaintainChooser() {
		resetMaintainWorkflows();
	}

	// "Start Maintain again" on error and unavailable screens: reopen the
	// chooser for the same room so a restart (or the other workflow) is one
	// click instead of a trip through the launcher.
	function restartMaintain() {
		const target = absorbWorkflow.target ?? reviewWorkflow.target ?? maintainTarget;
		resetMaintainWorkflows();
		if (!target || !openMaintainChooser({ agentId: target.agentId, displayName: target.displayName })) {
			// The room became blocked while the user sat on the error screen;
			// say why instead of silently dismissing the click.
			if (target) setPersistentResumeError(maintainBlockedReason(target.agentId));
		}
	}

	/** `forTarget`: the room to open when the chooser's state has not caught up yet. */
	async function startPruneMemoryWorkflow(forTarget?: MaintainTarget) {
		if (persistentChat) return;
		const target = forTarget ?? maintainTarget;
		setReviewLoadingIndex(Math.floor(Math.random() * REVIEW_LOADING_MESSAGES.length));
		setMaintainChooserOpen(false);
		resetAbsorbWorkflow();
		if (!target) {
			setReviewWorkflow({ ...CLOSED_REVIEW_WORKFLOW, step: "error", error: "Select a room before starting Review." });
			return;
		}
		const run = maintainRunRef.current;
		setReviewWorkflow({ ...CLOSED_REVIEW_WORKFLOW, step: "checking", target });
		try {
			const status = await fetchReviewStatus(target.agentId);
			if (run !== maintainRunRef.current) return;
			if (status.waitingRunId) return beginReviewRunWatch({ ...CLOSED_REVIEW_WORKFLOW, step: "assessment", target, openedWaiting: true, assessment: missingReviewFirstRead(target.agentId, status) }, status.waitingRunId);
			if (!status.available) {
				setReviewWorkflow({ ...CLOSED_REVIEW_WORKFLOW, step: "unavailable", target, unavailableReason: status.reason ?? null });
				return;
			}
			setReviewWorkflow({ ...CLOSED_REVIEW_WORKFLOW, step: "assessing", target });
			// The first read never blocks Review: with no first read, the tidy reads every topic.
			let notice: ModelNotice | null = null;
			const assessment = await askFirstRead(target.agentId, "review", (first) => requestFirstRead<ReviewAssessmentResponse>(reviewBase(target.agentId), first)).catch((error: unknown) => {
				notice = modelNoticeFromError(error);
				if (!notice && !isUnexplainedRequestFailure(error)) throw error;
				return missingReviewFirstRead(target.agentId, status);
			});
			const fastPathEnabled = await roomFastPathEnabled(target.agentId);
			if (run !== maintainRunRef.current) return;
			// A discussion kept from before a reload (or from another tab) comes back as it was.
			const kept = assessment.keptDiscussion;
			setReviewWorkflow(kept?.messages.length
				? { ...CLOSED_REVIEW_WORKFLOW, step: "discussing", target, availability: assessment.availability, assessment, notice, fastPathEnabled, discussionMessages: kept.messages, discussionTokenBudget: kept.tokenBudget, discussionSending: false }
				: { ...CLOSED_REVIEW_WORKFLOW, step: "assessment", target, availability: assessment.availability, assessment, notice, fastPathEnabled });
		} catch (e) {
			if (run !== maintainRunRef.current) return;
			const notice = modelNoticeFromError(e);
			setReviewWorkflow({ ...CLOSED_REVIEW_WORKFLOW, step: "error", target, notice, error: notice ? null : formatReviewWorkflowError((e as Error).message) });
		}
	}

	function abortReviewWorkflow() {
		const hasDiscussionTranscript = (reviewWorkflow.discussionMessages?.length ?? 0) > 0 && (reviewWorkflow.step === "discussing" || reviewWorkflow.step === "signing_off");
		if (hasDiscussionTranscript) {
			setMaintainConfirm({ title: "Leave Review?", body: discussionKeptSentence("Review", Boolean(reviewWorkflow.assessment?.firstReadMissing)), confirmLabel: "Leave", cancelLabel: "Keep discussing", onConfirm: resetMaintainWorkflows });
			return;
		}
		if (reviewWorkflow.step === "run_card" && reviewWorkflow.run && reviewRunNothingToSave(reviewWorkflow.run)) {
			void closeEmptyReviewRun();
			return;
		}
		// A tidy is live work on the server: leaving it has to stop it too.
		if (reviewWorkflow.step === "running" || reviewWorkflow.step === "run_card") {
			confirmCancelReviewRun();
			return;
		}
		resetMaintainWorkflows();
	}

	// Leave the discussion for the first read it started from; only the
	// temporary transcript is discarded, after the existing confirm.
	function backToReviewAssessment() {
		if (reviewWorkflow.step !== "discussing" || reviewWorkflow.discussionSending) return;
		const leave = () => setReviewWorkflow((current) => current.step === "discussing" ? { ...current, step: "assessment", discussionMessages: [], discussionTokenBudget: null, discussionSending: false, discussionWarnings: null, guidance: null, notice: null, error: null } : current);
		if ((reviewWorkflow.discussionMessages?.length ?? 0) > 0) {
			setMaintainConfirm({ title: "Back to the first read?", body: discussionKeptSentence("Review", Boolean(reviewWorkflow.assessment?.firstReadMissing)), confirmLabel: "Back to the first read", cancelLabel: "Keep discussing", onConfirm: leave });
			return;
		}
		leave();
	}

	async function reassessReview() {
		const prior = reviewWorkflow.assessment;
		const target = reviewWorkflow.target;
		if (!prior || reviewWorkflow.step !== "assessment") return;
		if (!target) {
			setReviewWorkflow({ ...reviewWorkflow, error: "The Review target is missing. Return to the launcher and choose a room again." });
			return;
		}
		const run = maintainRunRef.current;
		setReviewLoadingIndex(Math.floor(Math.random() * REVIEW_LOADING_MESSAGES.length));
		setReviewWorkflow({ ...reviewWorkflow, step: "assessing", error: null });
		try {
			// A missing read is never kept, so asking without `fresh` reads anew, or joins the read a dropped request left running.
			const assessment = await askFirstRead(target.agentId, "review", (first) => requestFirstRead<ReviewAssessmentResponse>(reviewBase(target.agentId), { retryFeedback: reviewAssessmentRetryFeedback(prior), ...(prior.firstReadMissing ? {} : { fresh: true }), ...first }));
			if (run !== maintainRunRef.current) return;
			setReviewWorkflow({ ...reviewWorkflow, step: "assessment", availability: assessment.availability, assessment, notice: null, depth: null, guidance: null, discussionMessages: [], discussionTokenBudget: null, discussionWarnings: null, error: null });
		} catch (e) {
			if (run !== maintainRunRef.current) return;
			// The previous first read is still valid: keep it on screen with the reason.
			const notice = modelNoticeFromError(e);
			setReviewWorkflow({ ...reviewWorkflow, step: "assessment", notice, error: notice ? null : formatReviewWorkflowError((e as Error).message) });
		}
	}

	function setReviewDepth(depth: ReviewDepth) {
		setReviewWorkflow((current) => current.step === "assessment" ? { ...current, depth } : current);
	}

	function startReviewDiscussion() {
		const assessment = reviewWorkflow.assessment;
		if (!assessment || reviewWorkflow.step !== "assessment") return;
		setReviewWorkflow({
			...reviewWorkflow,
			step: "discussing", notice: null,
			discussionMessages: [],
			discussionTokenBudget: null,
			discussionSending: false,
			guidance: null,
			error: null,
		});
	}

	async function sendReviewDiscussionMessage(message: string) {
		const assessment = reviewWorkflow.assessment;
		const target = reviewWorkflow.target;
		if (!assessment || reviewWorkflow.step !== "discussing" || reviewWorkflow.discussionSending) return;
		if (!target) {
			setReviewWorkflow({ ...reviewWorkflow, error: "The Review target is missing. Return to the launcher and choose a room again." });
			return;
		}
		const userMessage: ReviewDiscussionMessage = { role: "user", content: message.trim() };
		if (!userMessage.content) return;
		const optimisticMessages = [...(reviewWorkflow.discussionMessages ?? []), userMessage];
		const run = maintainRunRef.current;
		setReviewWorkflow({ ...reviewWorkflow, discussionMessages: optimisticMessages, discussionSending: true, notice: null, error: null });
		try {
			// The transcript carries the person's latest line as its last message;
			// the server reads the conversation the screen shows, not a second copy.
			const response = await requestReviewDiscussionTurn(target.agentId, {
				assessmentMarkdown: assessment.assessmentMarkdown,
				messages: optimisticMessages,
			});
			if (run !== maintainRunRef.current) return;
			logMaintenanceWarnings(response.warnings);
			setReviewWorkflow({
				...reviewWorkflow,
				step: "discussing",
				discussionMessages: [...optimisticMessages, response.message],
				discussionTokenBudget: response.tokenBudget,
				discussionSending: false,
				discussionWarnings: null,
				notice: null,
				error: null,
			});
		} catch (e) {
			if (run !== maintainRunRef.current) return;
			const notice = modelNoticeFromError(e);
			setReviewWorkflow({ ...reviewWorkflow, step: "discussing", discussionMessages: optimisticMessages, discussionSending: false, notice, error: notice ? null : formatReviewWorkflowError((e as Error).message) });
		}
	}

	/** Continue from the discussion: read it back into instructions, then tidy with them. */
	async function startReviewTidyFromDiscussion() {
		const assessment = reviewWorkflow.assessment;
		const target = reviewWorkflow.target;
		const messages = reviewWorkflow.discussionMessages ?? [];
		if (!assessment || reviewWorkflow.step !== "discussing" || messages.length === 0 || reviewWorkflow.discussionSending) return;
		if (!target) {
			setReviewWorkflow({ ...reviewWorkflow, error: "The Review target is missing. Return to the launcher and choose a room again." });
			return;
		}
		const run = maintainRunRef.current;
		cancelFirstRead();
		setReviewWorkflow({ ...reviewWorkflow, step: "signing_off", notice: null, error: null });
		try {
			const signoff = await requestReviewDiscussionSignoff(target.agentId, { assessmentMarkdown: assessment.assessmentMarkdown, messages });
			if (run !== maintainRunRef.current) return;
			const base: ReviewWorkflowState = {
				...reviewWorkflow,
				step: "signing_off",
				guidance: signoff.guidance,
				discussionMessages: messages,
				notice: null,
				error: null,
			};
			setReviewWorkflow(base);
			const depth = reviewWorkflow.depth ?? reviewWorkflow.availability?.recommendedDepth ?? "wording";
			const started = await startReviewRun(target.agentId, { depth, topics: assessment.fields.topics, guidance: signoff.guidance });
			if (run !== maintainRunRef.current) return;
			beginReviewRunWatch(base, started.runId);
		} catch (e) {
			if (run !== maintainRunRef.current) return;
			const notice = modelNoticeFromError(e);
			setReviewWorkflow({ ...reviewWorkflow, step: "discussing", discussionSending: false, notice, error: notice ? null : formatReviewWorkflowError((e as Error).message) });
		}
	}

	/**
	 * Continue from the first read: the tidy starts on the topics the read
	 * flagged, at the depth the picker is showing. A discussion already had is
	 * honoured unless the person explicitly asked to go on without it.
	 */
	/** `topicsLeftOf`: a saved run whose topics left are reviewed again, alone, at its depth and with its guidance. */
	async function startReviewTidy(options?: { withoutDiscussion?: boolean; afterStoppingRun?: boolean; topicsLeftOf?: ReviewRun | null }) {
		const assessment = reviewWorkflow.assessment;
		const target = reviewWorkflow.target;
		if (!assessment || reviewWorkflow.step === "running" || reviewWorkflow.step === "signing_off") return;
		const fromDiscussion = reviewWorkflow.step === "discussing";
		if (!target) {
			setReviewWorkflow({ ...reviewWorkflow, error: "The Review target is missing. Return to the launcher and choose a room again." });
			return;
		}
		const run = maintainRunRef.current;
		cancelFirstRead();
		// The saved run carries its own guidance; the page's is gone after a reload or when the run was opened waiting.
		const guidance = options?.withoutDiscussion ? null : options?.topicsLeftOf ? options.topicsLeftOf.guidance ?? null : reviewWorkflow.guidance ?? null;
		const depth = options?.topicsLeftOf?.depth ?? reviewWorkflow.depth ?? reviewWorkflow.availability?.recommendedDepth ?? "wording";
		const topics = options?.topicsLeftOf ? options.topicsLeftOf.leftAsIs.flatMap((row) => row.topics) : assessment.fields.topics;
		const base: ReviewWorkflowState = { ...reviewWorkflow, step: "assessment", guidance, activeRunConflictId: null, error: null };
		setReviewWorkflow({ ...base, step: "running", runId: null, run: null, runBusy: false, runPollError: null, error: null });
		try {
			const started = await startReviewRun(target.agentId, { depth, topics, ...(guidance ? { guidance } : {}) });
			if (run !== maintainRunRef.current) return;
			beginReviewRunWatch(base, started.runId);
		} catch (e) {
			if (run !== maintainRunRef.current) return;
			// A tidy left behind by a closed tab is not a failed start: the room is
			// simply still holding one, and what the person needs is the way to
			// stop it. The offer is made once; a room that refuses again after the
			// stop gets the plain error, so the two can never loop.
			if (e instanceof ReviewRunActiveError && e.runId && !options?.afterStoppingRun) {
				setReviewWorkflow({ ...base, step: "assessment", activeRunConflictId: e.runId, error: null });
				return;
			}
			const notice = modelNoticeFromError(e);
			const startError = notice ? null : formatReviewWorkflowError((e as Error).message);
			if (fromDiscussion) setReviewWorkflow({ ...reviewWorkflow, step: "discussing", discussionSending: false, notice, error: startError });
			else setReviewWorkflow({ ...base, step: "assessment", notice, error: startError });
		}
	}

	// ── Review v2: the tidy ─────────────────────────────────────────────────
	// Starting a review answers with a run; the screen follows it. Every
	// adjustment answers with the whole run, so the card always renders the
	// server's numbers.

	function beginReviewRunWatch(base: ReviewWorkflowState, runId: string): void {
		reviewRunSettledRef.current = null;
		clearReviewKeepDraft();
		setReviewWorkflow({ ...base, step: "running", runId, run: null, runBusy: false, runPollError: null, approvalResult: null, fastPathApplied: undefined, fastPathBlockedReasons: undefined, undo: undefined, error: null });
	}

	// A tidy that reaches a resting state is handled exactly once: the poll that
	// brought it in stops, and the fast path can never fire twice on one run.
	async function settleReviewRun(target: MaintainTarget, reviewRun: ReviewRun, runToken: number): Promise<void> {
		if (reviewRunSettledRef.current === reviewRun.runId) return;
		reviewRunSettledRef.current = reviewRun.runId;
		if (reviewRun.state === "failed") {
			setReviewWorkflow((current) => ({ ...current, step: "run_failed", run: reviewRun, runBusy: false, runPollError: null, error: reviewRun.error ?? "The tidy could not be finished." }));
			return;
		}
		if (reviewRun.state === "cancelled") {
			setReviewWorkflow((current) => ({ ...current, ...afterStoppedRun(reviewRun, TIDY_STOPPED_LINE) }));
			return;
		}
		if (reviewRun.state === "ready") {
			if (await maybeFastPathReviewRun(target, reviewRun, runToken)) return;
			setReviewWorkflow((current) => ({ ...current, step: "run_card", run: reviewRun, runBusy: false, runPollError: null, error: null }));
			return;
		}
		// saved or approving arriving from a poll: the card has nothing left to
		// decide, so the screen simply shows what the run holds.
		setReviewWorkflow((current) => ({ ...current, step: "run_card", run: reviewRun, runBusy: false, runPollError: null, error: null }));
	}

	/**
	 * Automatic maintenance applies a tidy only when there is nothing for a
	 * person to weigh. Returns true when it has taken the flow over.
	 */
	async function maybeFastPathReviewRun(target: MaintainTarget, reviewRun: ReviewRun, runToken: number): Promise<boolean> {
		const fastPathOn = await roomFastPathEnabled(target.agentId);
		if (runToken !== maintainRunRef.current) return true;
		// A tidy that tidied nothing is shown, never saved: a save would record a review that did not happen.
		if (!fastPathOn || reviewRunNothingToSave(reviewRun)) return false;
		const blockers = reviewRunFastPathBlockers(reviewRun);
		if (blockers.length > 0) {
			setReviewWorkflow((current) => ({ ...current, step: "run_card", run: reviewRun, runBusy: false, fastPathBlockedReasons: blockers, error: null }));
			return true;
		}
		setReviewWorkflow((current) => ({ ...current, step: "approving", run: reviewRun, runBusy: true, fastPathApplied: true, error: null }));
		try {
			const approvalResult = await approveReviewRun(target.agentId, reviewRun.runId);
			await refreshPersistentAgentStatus();
			if (runToken !== maintainRunRef.current) return true;
			setReviewWorkflow((current) => ({ ...current, step: "saved", run: reviewRun, approvalResult, runBusy: false, fastPathApplied: true, error: null }));
		} catch (e) {
			if (runToken !== maintainRunRef.current) return true;
			setReviewWorkflow((current) => ({ ...current, step: "run_card", run: reviewRun, runBusy: false, error: `${AUTOMATIC_APPLY_ON_SENTENCE}, but this tidy could not be saved. Read it and save it yourself. ${(e as Error).message}` }));
		}
		return true;
	}

	async function withReviewRunRequest(action: (target: MaintainTarget, runId: string) => Promise<ReviewRun>): Promise<void> {
		const target = reviewWorkflow.target;
		const runId = reviewWorkflow.run?.runId ?? reviewWorkflow.runId;
		if (!target || !runId || reviewWorkflow.runBusy) return;
		const runToken = maintainRunRef.current;
		setReviewWorkflow((current) => ({ ...current, runBusy: true, error: null }));
		try {
			const updated = await action(target, runId);
			if (runToken !== maintainRunRef.current) return;
			setReviewWorkflow((current) => ({ ...current, run: updated, runBusy: false, error: null }));
		} catch (e) {
			if (runToken !== maintainRunRef.current) return;
			setReviewWorkflow((current) => ({ ...current, runBusy: false, error: (e as Error).message }));
		}
	}

	/**
	 * Keep is answered locally and sent in one piece: a burst of toggles waits
	 * 400 ms, and a burst arriving during a request rides in the one that
	 * follows it, so the server never redoes its limit maths per tick.
	 */
	function toggleReviewRunKeep(entryIds: string[], next: boolean): void {
		const current = reviewWorkflow.run;
		if (!current) return;
		const keepIds = nextKeepIds(reviewKeepDraft ?? current.demotion.keepIds, entryIds, next);
		setReviewKeepDraft(keepIds);
		if (reviewKeepTimerRef.current !== null) window.clearTimeout(reviewKeepTimerRef.current);
		reviewKeepTimerRef.current = window.setTimeout(() => {
			reviewKeepTimerRef.current = null;
			void sendReviewRunKeep(keepIds);
		}, KEEP_DEBOUNCE_MS);
	}

	async function sendReviewRunKeep(keepIds: string[]): Promise<void> {
		const target = reviewWorkflow.target;
		const runId = reviewWorkflow.run?.runId ?? reviewWorkflow.runId;
		if (!target || !runId) return;
		if (keepBatchAction(reviewKeepInFlightRef.current) === "queue") {
			reviewKeepQueuedRef.current = keepIds;
			return;
		}
		reviewKeepInFlightRef.current = true;
		const runToken = maintainRunRef.current;
		try {
			const updated = await keepReviewRunEntries(target.agentId, runId, { keepIds });
			if (runToken === maintainRunRef.current) {
				setReviewWorkflow((current) => ({ ...current, run: updated, error: null }));
				if (reviewKeepQueuedRef.current === null && reviewKeepTimerRef.current === null) setReviewKeepDraft(null);
			}
		} catch (e) {
			if (runToken === maintainRunRef.current) setReviewWorkflow((current) => ({ ...current, error: (e as Error).message }));
		} finally {
			reviewKeepInFlightRef.current = false;
			const queued = reviewKeepQueuedRef.current;
			reviewKeepQueuedRef.current = null;
			if (queued && runToken === maintainRunRef.current) void sendReviewRunKeep(queued);
		}
	}

	/** A tidy the card is no longer showing keeps no unsent keep state. */
	function clearReviewKeepDraft(): void {
		if (reviewKeepTimerRef.current !== null) window.clearTimeout(reviewKeepTimerRef.current);
		reviewKeepTimerRef.current = null;
		reviewKeepQueuedRef.current = null;
		setReviewKeepDraft(null);
	}

	/** Stops the tidy the room is still holding, then starts this one. One retry. */
	async function stopAbandonedReviewRun(): Promise<void> {
		const target = reviewWorkflow.target;
		const runId = reviewWorkflow.activeRunConflictId;
		if (!target || !runId) return;
		setReviewWorkflow((current) => ({ ...current, activeRunConflictId: null, error: null }));
		try {
			await cancelReviewRun(target.agentId, runId);
		} catch (e) {
			setReviewWorkflow((current) => ({ ...current, error: (e as Error).message }));
			return;
		}
		await startReviewTidy({ afterStoppingRun: true });
	}

	function raiseReviewRunBudget(budgetTokens: number): void {
		void withReviewRunRequest((target, runId) => setReviewRunBudget(target.agentId, runId, budgetTokens));
	}

	/** A topic is protected whole, in one request; the card follows the server's answer. */
	function toggleReviewRunKeepTopic(section: "Deep Memory" | "Active Items", topic: string, next: boolean): void {
		const current = reviewWorkflow.run;
		if (!current) return;
		const keepTopics = nextKeepTopics(current.demotion.keepTopics, section, topic, next);
		void withReviewRunRequest((target, runId) => keepReviewRunEntries(target.agentId, runId, { keepTopics }));
	}

	/**
	 * The card's Edit. The server's refusal goes back to the note, its editor
	 * open; a lost answer says so there, the review is read again once the server
	 * answers, and the note says what is true.
	 */
	async function editReviewRunEntryText(entryId: string, text: string, onLost: (line: string) => void): Promise<void> {
		const target = reviewWorkflow.target;
		const runId = reviewWorkflow.run?.runId ?? reviewWorkflow.runId;
		if (!target || !runId) return;
		const runToken = maintainRunRef.current;
		const current = () => runToken === maintainRunRef.current;
		setReviewWorkflow((state) => ({ ...state, runBusy: true, error: null }));
		try {
			const updated = await editReviewRunEntry(target.agentId, runId, entryId, text);
			if (current()) setReviewWorkflow((state) => ({ ...state, run: updated }));
		} catch (e) {
			if (!saveAnswerLost(e)) throw e;
			onLost(SAVE_ANSWER_LOST_SENTENCE);
			const run = await askUntilAnswered(() => fetchReviewRun(target.agentId, runId), { stopped: () => !current() });
			if (current()) setReviewWorkflow((state) => ({ ...state, run }));
			if (!sameNoteWords(run.changes.find((change) => change.id === entryId)?.after, text)) throw new Error(SAVE_NOT_LANDED_SENTENCE);
		} finally {
			if (current()) setReviewWorkflow((state) => ({ ...state, runBusy: false }));
		}
	}

	/** Cancel always asks first: a tidy costs minutes of reading to redo. */
	function confirmCancelReviewRun(): void {
		setMaintainConfirm({
			title: "Stop this tidy?",
			body: "Nothing has been saved. Starting again reads the notes from the beginning.",
			confirmLabel: "Stop the tidy",
			cancelLabel: "Keep going",
			onConfirm: () => { void reviewRunBackToAssessment(); },
		});
	}

	/**
	 * Leaves the tidy for the first read it came from; the run is stopped first.
	 * Stopping never costs the first read: the minutes already spent on it are
	 * the reason a person stops a tidy at all.
	 */
	/** Try again or Continue on the card: the same run tidies the groups not done; a run the server no longer holds starts Review again. */
	async function resumeReviewRunAfterStop(): Promise<void> {
		const target = reviewWorkflow.target;
		const runId = reviewWorkflow.run?.runId ?? reviewWorkflow.runId;
		if (!target || !runId || reviewWorkflow.runBusy) return;
		const runToken = maintainRunRef.current;
		setReviewWorkflow((current) => ({ ...current, runBusy: true, error: null }));
		try {
			await resumeReviewRun(target.agentId, runId);
		} catch (e) {
			if (runToken !== maintainRunRef.current) return;
			const code = apiErrorCode(e);
			if (code === "review_run_unknown") return void startPruneMemoryWorkflow();
			if (code !== "review_run_not_ready" && code !== "review_run_nothing_waiting") return setReviewWorkflow((current) => ({ ...current, runBusy: false, error: formatReviewWorkflowError((e as Error).message) }));
		}
		if (runToken !== maintainRunRef.current) return;
		reviewRunSettledRef.current = null;
		setReviewWorkflow((current) => ({ ...current, step: "running", runId, runBusy: false, runPollError: null, fastPathBlockedReasons: undefined, error: null }));
	}

	async function reviewRunBackToAssessment(): Promise<void> {
		clearReviewKeepDraft();
		const target = reviewWorkflow.target;
		const runId = reviewWorkflow.run?.runId ?? reviewWorkflow.runId;
		reviewRunSettledRef.current = runId ?? null;
		if (target && runId) {
			try { await cancelReviewRun(target.agentId, runId); } catch {}
		}
		// No first read was asked for that run: the notes are read now, never shown as "No first read this time".
		if (target && reviewWorkflow.openedWaiting) return void startPruneMemoryWorkflow(target);
		setReviewWorkflow((current) => ({ ...current, step: "assessment", run: null, runId: null, runBusy: false, runPollError: null, fastPathBlockedReasons: undefined, error: null }));
	}

	/** A tidy with nothing to save is dropped without a confirm: there is nothing to lose. */
	async function dropEmptyReviewRun(): Promise<void> {
		clearReviewKeepDraft();
		const target = reviewWorkflow.target;
		const runId = reviewWorkflow.run?.runId ?? reviewWorkflow.runId;
		reviewRunSettledRef.current = runId ?? null;
		if (target && runId) {
			try { await cancelReviewRun(target.agentId, runId); } catch {}
		}
	}

	async function closeEmptyReviewRun(): Promise<void> {
		await dropEmptyReviewRun();
		resetMaintainWorkflows();
	}

	function approveReviewRunUpdate(): void {
		const target = reviewWorkflow.target;
		const reviewRun = reviewWorkflow.run;
		if (!target || !reviewRun || reviewWorkflow.runBusy) return;
		const overLimit = reviewRun.demotion.overageTokens > 0 || reviewRun.budget.overBudgetAfter;
		setMaintainConfirm({
			title: `Save these changes to ${target.displayName}'s memory?`,
			body: reviewRun.changes.length === 0 && reviewRun.demotion.counts.leaving > 0
				? reviewBudgetOnlyConfirmBody(reviewRun.demotion.counts.leaving)
				: overLimit
				? "The notes are tidied as shown; conversations waiting to be memorized are not touched. This leaves memory above its budget."
				: "The notes are tidied as shown; conversations waiting to be memorized are not touched.",
			confirmLabel: overLimit ? "Save over the budget" : "Save",
			cancelLabel: "Keep reading",
			onConfirm: () => { void performReviewRunApproval(target, reviewRun); },
		});
	}

	async function performReviewRunApproval(target: MaintainTarget, reviewRun: ReviewRun): Promise<void> {
		const runToken = maintainRunRef.current;
		setReviewWorkflow((current) => ({ ...current, step: "approving", runBusy: true, error: null }));
		try {
			const approvalResult = await approveReviewRun(target.agentId, reviewRun.runId);
			await refreshPersistentAgentStatus();
			if (runToken !== maintainRunRef.current) return;
			setReviewWorkflow((current) => ({ ...current, step: "saved", run: reviewRun, approvalResult, runBusy: false, error: null }));
		} catch (e) {
			if (runToken !== maintainRunRef.current) return;
			if (saveAnswerLost(e)) return settleLostReviewSave(target, reviewRun, runToken);
			setReviewWorkflow((current) => ({ ...current, step: "run_card", run: reviewRun, runBusy: false, error: formatReviewApprovalError((e as Error).message, apiErrorCode(e)) }));
		}
	}

	/** A Save whose answer was lost: the card says so, and shows what is true once the server answers. */
	async function settleLostReviewSave(target: MaintainTarget, reviewRun: ReviewRun, runToken: number): Promise<void> {
		const stopped = () => runToken !== maintainRunRef.current;
		setReviewWorkflow((current) => ({ ...current, step: "run_card", run: reviewRun, runBusy: true, error: SAVE_ANSWER_LOST_SENTENCE }));
		try {
			const outcome = await settleLostRunSave({ read: () => fetchReviewRun(target.agentId, reviewRun.runId), save: () => approveReviewRun(target.agentId, reviewRun.runId), gone: (error) => apiErrorCode(error) === "review_run_unknown", stopped });
			if (stopped()) return;
			if ("unsaved" in outcome) {
				setReviewWorkflow((current) => ({ ...current, step: "run_card", run: outcome.unsaved, runBusy: false, error: SAVE_NOT_LANDED_SENTENCE }));
				return;
			}
			await refreshPersistentAgentStatus();
			if (stopped()) return;
			setReviewWorkflow((current) => ({ ...current, step: "saved", run: reviewRun, approvalResult: outcome.saved, runBusy: false, error: null }));
		} catch (e) {
			if (stopped()) return;
			setReviewWorkflow((current) => ({ ...current, step: "run_card", run: reviewRun, runBusy: false, error: formatReviewApprovalError((e as Error).message, apiErrorCode(e)) }));
		}
	}

	function undoReviewSave() {
		const target = reviewWorkflow.target;
		const result = reviewWorkflow.approvalResult;
		if (!target || !result || reviewWorkflow.step !== "saved" || reviewWorkflow.undo?.busy || reviewWorkflow.undo?.done) return;
		const saveId = result.saveId ?? result.reviewId;
		setMaintainConfirm({
			title: `Undo this tidy of ${target.displayName}'s memory?`,
			body: UNDO_SAVE_CONFIRM_BODY,
			confirmLabel: "Undo",
			cancelLabel: "Keep the changes",
			onConfirm: () => { void performReviewUndo(target, saveId); },
		});
	}

	function undoAbsorbSave() {
		const target = absorbWorkflow.target;
		const result = absorbWorkflow.approvalResult;
		if (!target || !result || absorbWorkflow.step !== "saved" || absorbWorkflow.undo?.busy || absorbWorkflow.undo?.done) return;
		const saveId = result.saveId ?? result.absorbId;
		setMaintainConfirm({
			title: `Undo this update of ${target.displayName}'s memory?`,
			body: UNDO_SAVE_CONFIRM_BODY,
			confirmLabel: "Undo",
			cancelLabel: "Keep the changes",
			onConfirm: () => { void performAbsorbUndo(target, saveId); },
		});
	}

	async function performReviewUndo(target: MaintainTarget, saveId: string) {
		await performMaintainUndo(target, saveId, (undo) => setReviewWorkflow((current) => ({ ...current, undo })));
	}

	async function performAbsorbUndo(target: MaintainTarget, saveId: string) {
		await performMaintainUndo(target, saveId, (undo) => setAbsorbWorkflow((current) => ({ ...current, undo })));
	}

	/** Takes back the save a Memorize or Review saved screen shows; `setUndo` writes that screen's undo state. */
	async function performMaintainUndo(target: MaintainTarget, saveId: string, setUndo: (undo: ReviewUndoState) => void) {
		const run = maintainRunRef.current;
		setUndo({ busy: true, done: false, error: null });
		// One id for this click: the same Undo sent again after a lost answer finds its first answer.
		const requestId = newRequestId();
		const send = () => undoMemorySave(target.agentId, saveId, { requestId });
		try {
			let response: MemoryUndoResponse;
			try {
				response = await send();
			} catch (e) {
				if (!saveAnswerLost(e) || run !== maintainRunRef.current) throw e;
				// The answer was lost: the line says so, and the same Undo, sent again until the server answers, gives
				// the first answer if it landed and undoes nothing twice.
				setUndo({ busy: true, done: false, error: SAVE_ANSWER_LOST_SENTENCE });
				response = await askUntilAnswered(send, { stopped: () => run !== maintainRunRef.current });
			}
			await refreshPersistentAgentStatus();
			if (run !== maintainRunRef.current) return;
			// The answer is kept: an undo that lowered the limit, or left notes changed since, says so on the saved screen.
			setUndo({ busy: false, done: true, error: null, limitLoweredTo: response.limitLoweredTo, left: response.left ?? [] });
		} catch (e) {
			if (run !== maintainRunRef.current) return;
			setUndo({ busy: false, done: false, error: (e as Error).message });
		}
	}

	function abortAbsorbWorkflow() {
		const hasDiscussionTranscript = (absorbWorkflow.discussionMessages?.length ?? 0) > 0 && (absorbWorkflow.step === "discussing" || absorbWorkflow.step === "signing_off" || absorbWorkflow.step === "proposing");
		if (hasDiscussionTranscript) {
			setMaintainConfirm({ title: "Leave Memorize?", body: discussionKeptSentence("Memorize", Boolean(absorbWorkflow.assessment?.firstReadMissing)), confirmLabel: "Leave", cancelLabel: "Keep discussing", onConfirm: resetMaintainWorkflows });
			return;
		}
		// A run is live work on the server: leaving it has to stop it too.
		if (absorbWorkflow.step === "running" || absorbWorkflow.step === "run_card") {
			confirmCancelAbsorbRun();
			return;
		}
		resetMaintainWorkflows();
	}

	// Leave the discussion for the assessment it started from; only the
	// temporary transcript is discarded, after the existing confirm.
	function backToAbsorbAssessment() {
		if (absorbWorkflow.step !== "discussing" || absorbWorkflow.discussionSending) return;
		const leave = () => setAbsorbWorkflow((current) => current.step === "discussing" ? { ...current, step: "assessment", discussionMessages: [], discussionTokenBudget: null, discussionSending: false, discussionWarnings: null, assessmentHandoff: null, notice: null, error: null } : current);
		if ((absorbWorkflow.discussionMessages?.length ?? 0) > 0) {
			setMaintainConfirm({ title: "Back to the first read?", body: discussionKeptSentence("Memorize", Boolean(absorbWorkflow.assessment?.firstReadMissing)), confirmLabel: "Back to the first read", cancelLabel: "Keep discussing", onConfirm: leave });
			return;
		}
		leave();
	}

	function setAbsorbUnavailable(availability: AbsorbAvailability, target: MaintainTarget | null = absorbWorkflow.target) {
		setAbsorbWorkflow({ step: "unavailable", target, availability, assessment: null, approvalResult: null, error: null });
	}

	function setAbsorbError(error: string, availability: AbsorbAvailability | null = null, target: MaintainTarget | null = absorbWorkflow.target) {
		setAbsorbWorkflow({ step: "error", target, availability, assessment: null, approvalResult: null, error });
	}

	// Start, or Discuss first from the chooser. A room that saves a clean update
	// without the card starts on Start with no first read: the run begins at
	// once. Discuss first, and every other room, reads first as always.
	// `target` comes from a click that also left the room, before the page state caught up.
	// `readFirst`: a room that saves without the card still reads first, as after Stop or Back on a run that was waiting.
	async function startAbsorbWorkflow(options?: { discuss?: boolean; readFirst?: boolean; target?: MaintainTarget }) {
		if (persistentChat && !options?.target) return;
		const target = options?.target ?? maintainTarget;
		if (options?.target) setMaintainTarget(options.target);
		setMaintainChooserOpen(false);
		resetReviewWorkflow();
		if (!target) {
			setAbsorbError("Select a room before starting Memorize.", null, null);
			return;
		}
		setAbsorbLoadingIndex(Math.floor(Math.random() * ABSORB_LOADING_MESSAGES.length));
		const run = maintainRunRef.current;
		setAbsorbWorkflow({ step: "checking", target, availability: null, assessment: null, approvalResult: null, error: null });
		try {
			const availability = await fetchAbsorbStatus(target.agentId);
			if (run !== maintainRunRef.current) return;
			if (availability.waitingRunId) {
				beginAbsorbRunWatch({ step: "running", target, availability, assessment: missingFirstRead(target.agentId, availability, "skipped"), approvalResult: null, openedWaiting: true, error: null }, availability.waitingRunId);
				return;
			}
			if (!availability.available) {
				setAbsorbUnavailable(availability, target);
				return;
			}
			const fastPathEnabled = await roomFastPathEnabled(target.agentId);
			if (run !== maintainRunRef.current) return;
			// With no conversation waiting there is nothing for a first read: the run sorts the notes alone.
			if ((fastPathEnabled && !options?.discuss && !options?.readFirst) || availability.recentContextEntryCount === 0) {
				const from: AbsorbWorkflowState = { step: "assessment", target, availability, conversations: availability.sessions, assessment: missingFirstRead(target.agentId, availability, "skipped"), approvalResult: null, fastPathEnabled, error: null };
				setAbsorbWorkflow(from);
				await generateAbsorbProposal({ from });
				return;
			}
			setAbsorbWorkflow({ step: "assessing", target, availability, assessment: null, approvalResult: null, error: null });
			// The first read never blocks Memorize: when the request itself fails
			// without the server saying why, the screen goes on without one. A
			// sentence the server wrote is its answer and is shown as before.
			let notice: ModelNotice | null = null;
			const assessment = await askFirstRead(target.agentId, "memorize", (first) => requestFirstRead<AbsorbAssessmentResponse>(absorbBaseUrl(target.agentId), first)).catch((error: unknown) => {
				notice = modelNoticeFromError(error);
				if (!notice && !isUnexplainedRequestFailure(error)) throw error;
				return missingFirstRead(target.agentId, availability);
			});
			if (run !== maintainRunRef.current) return;
			const read: AbsorbWorkflowState = { step: "assessment", target, availability: withAbsorbStatusFields(assessment.availability, availability), conversations: availability.sessions, assessment, notice, approvalResult: null, fastPathEnabled, error: null };
			// Discuss first opens the discussion on the read it just made; a read
			// with no source has nothing to discuss and stays on the first read.
			// A discussion kept from before a reload (or from another tab) comes back as it was.
			const kept = assessment.keptDiscussion;
			if (kept && assessment.source) setAbsorbWorkflow({ ...read, step: "discussing", discussionMessages: kept.messages, discussionTokenBudget: kept.tokenBudget, discussionSending: false, assessmentHandoff: null });
			else setAbsorbWorkflow(options?.discuss && assessment.source ? { ...read, step: "discussing", discussionMessages: [], discussionTokenBudget: null, discussionSending: false, assessmentHandoff: null } : read);
		} catch (e) {
			if (run !== maintainRunRef.current) return;
			// A Memory model signed out or too small: the one notice with its ways out.
			const notice = modelNoticeFromError(e);
			setAbsorbWorkflow({ step: "error", target, availability: null, assessment: null, approvalResult: null, notice, error: notice ? null : formatAbsorbWorkflowError((e as Error).message) });
		}
	}

	async function reassessAbsorb() {
		const prior = absorbWorkflow.assessment;
		const target = absorbWorkflow.target;
		if (!prior || absorbWorkflow.step !== "assessment") return;
		if (!target) {
			setAbsorbWorkflow({ ...absorbWorkflow, error: "The Memorize target is missing. Return to the launcher and choose a room again." });
			return;
		}
		const run = maintainRunRef.current;
		setAbsorbLoadingIndex(Math.floor(Math.random() * ABSORB_LOADING_MESSAGES.length));
		setAbsorbWorkflow({ ...absorbWorkflow, step: "assessing", approvalResult: null, error: null });
		try {
			let notice: ModelNotice | null = null;
			// A missing read is never kept, so asking without `fresh` reads anew, or joins the read a dropped request left running.
			const assessment = await askFirstRead(target.agentId, "memorize", (first) => requestFirstRead<AbsorbAssessmentResponse>(absorbBaseUrl(target.agentId), { retryFeedback: assessmentRetryFeedback(prior), ...(prior.firstReadMissing ? {} : { fresh: true }), ...first })).catch((error: unknown) => {
				notice = modelNoticeFromError(error);
				if (!notice && !isUnexplainedRequestFailure(error)) throw error;
				// The screen's availability carries the waiting conversations; the read's own may not.
				return missingFirstRead(target.agentId, absorbWorkflow.availability ?? prior.availability);
			});
			if (run !== maintainRunRef.current) return;
			setAbsorbWorkflow({ ...absorbWorkflow, step: "assessment", availability: withAbsorbStatusFields(assessment.availability, absorbWorkflow.availability), assessment, notice, approvalResult: null, assessmentHandoff: null, discussionMessages: [], discussionTokenBudget: null, discussionWarnings: null, signoffWarnings: undefined, error: null });
		} catch (e) {
			if (run !== maintainRunRef.current) return;
			// The previous assessment is still valid: keep it on screen with the reason.
			setAbsorbWorkflow({ ...absorbWorkflow, step: "assessment", error: formatAbsorbWorkflowError((e as Error).message) });
		}
	}

	/**
	 * The first read's raise: the room is over its limit before any run exists,
	 * so the setting is written at once, as the person asked, and the status is
	 * read back so the block above the first read shows the new numbers or goes.
	 */
	async function raiseAbsorbLimitBeforeRun(budgetTokens: number): Promise<void> {
		const target = absorbWorkflow.target;
		if (!target || absorbWorkflow.step !== "assessment" || absorbWorkflow.limitRaising) return;
		const run = maintainRunRef.current;
		// What the block showed before the write is where the raise came from;
		// a second raise keeps the first one's starting point.
		const limitBefore = absorbWorkflow.availability?.budget?.budgetTokens;
		setAbsorbWorkflow((current) => ({ ...current, limitRaising: true, error: null }));
		try {
			await updatePersistentRoomMaintenanceSettings(target.agentId, { memoryBudgetTokens: budgetTokens });
			const availability = await fetchAbsorbStatus(target.agentId);
			if (run !== maintainRunRef.current) return;
			// The fresh status wins over what the block was showing: the limit and
			// the pre-pass count are exactly what changed.
			setAbsorbWorkflow((current) => ({ ...current, limitRaising: false, ...(current.limitRaisedFrom === undefined && typeof limitBefore === "number" && limitBefore < budgetTokens ? { limitRaisedFrom: limitBefore } : {}), availability: { ...(current.availability ?? availability), version: availability.version, sessions: availability.sessions ?? current.availability?.sessions, budget: availability.budget, prepass: availability.prepass } }));
			void refreshPersistentAgentStatus();
		} catch (e) {
			if (run !== maintainRunRef.current) return;
			setAbsorbWorkflow((current) => ({ ...current, limitRaising: false, error: formatAbsorbWorkflowError((e as Error).message) }));
		}
	}

	/** The first read's other way out of an over-limit room: drop this Memorize and open Review on the same room. Nothing was saved. */
	function reviewFirstFromAbsorb(): void {
		if (absorbWorkflow.step !== "assessment") return;
		void startPruneMemoryWorkflow();
	}

	function startAbsorbDiscussion() {
		const assessment = absorbWorkflow.assessment;
		if (!assessment?.source || absorbWorkflow.step !== "assessment") return;
		setAbsorbWorkflow({
			...absorbWorkflow,
			step: "discussing", notice: null,
					approvalResult: null,
			discussionMessages: [],
			discussionTokenBudget: null,
			discussionSending: false,
			assessmentHandoff: null,
			error: null,
		});
	}

	async function sendAbsorbDiscussionMessage(message: string) {
		const assessment = absorbWorkflow.assessment;
		const target = absorbWorkflow.target;
		if (!assessment?.source || absorbWorkflow.step !== "discussing" || absorbWorkflow.discussionSending) return;
		if (!target) {
			setAbsorbWorkflow({ ...absorbWorkflow, error: "The Memorize target is missing. Return to the launcher and choose a room again." });
			return;
		}
		const userMessage: AbsorbDiscussionMessage = { role: "user", content: message.trim() };
		if (!userMessage.content) return;
		const priorMessages = absorbWorkflow.discussionMessages ?? [];
		const optimisticMessages = [...priorMessages, userMessage];
		const run = maintainRunRef.current;
		setAbsorbWorkflow({ ...absorbWorkflow, discussionMessages: optimisticMessages, discussionSending: true, notice: null, error: null });
		try {
			const response = await requestAbsorbDiscussionTurn(target.agentId, {
				source: assessment.source,
				assessmentMarkdown: assessment.assessmentMarkdown,
				messages: priorMessages,
				userMessage: userMessage.content,
			});
			if (run !== maintainRunRef.current) return;
			logMaintenanceWarnings(response.warnings);
			setAbsorbWorkflow({
				...absorbWorkflow,
				step: "discussing",
				availability: response.availability,
				discussionMessages: [...optimisticMessages, response.message],
				discussionTokenBudget: response.tokenBudget,
				discussionSending: false,
				discussionWarnings: null,
				notice: null,
				error: null,
			});
		} catch (e) {
			if (run !== maintainRunRef.current) return;
			const notice = modelNoticeFromError(e);
			setAbsorbWorkflow({ ...absorbWorkflow, step: "discussing", discussionMessages: optimisticMessages, discussionSending: false, notice, error: notice ? null : formatAbsorbWorkflowError((e as Error).message) });
		}
	}

	async function generateAbsorbProposalFromDiscussion() {
		const assessment = absorbWorkflow.assessment;
		const target = absorbWorkflow.target;
		const messages = absorbWorkflow.discussionMessages ?? [];
		if (!assessment?.source || absorbWorkflow.step !== "discussing" || messages.length === 0 || absorbWorkflow.discussionSending) return;
		if (!target) {
			setAbsorbWorkflow({ ...absorbWorkflow, error: "The Memorize target is missing. Return to the launcher and choose a room again." });
			return;
		}
		const run = maintainRunRef.current;
		cancelFirstRead();
		setAbsorbWorkflow({ ...absorbWorkflow, step: "signing_off", notice: null, error: null });
		try {
			const signoff = await requestAbsorbDiscussionSignoff(target.agentId, {
				source: assessment.source,
				assessmentMarkdown: assessment.assessmentMarkdown,
				messages,
			});
			if (run !== maintainRunRef.current) return;
			setAbsorbWorkflow({ ...absorbWorkflow, step: "proposing", availability: signoff.availability, assessmentHandoff: signoff.assessmentHandoff, discussionTokenBudget: signoff.tokenBudget, error: null });
			const response = await startAbsorbRun(target.agentId, assessment.assessmentMarkdown, {
				assessmentHandoff: signoff.assessmentHandoff,
				source: assessment.source,
				// What the user asked for in the discussion, as the fields every
				// fold call honours: pins, sessions to leave out, corrections,
				// topics and standing instructions.
				...(signoff.guidance ? { guidance: signoff.guidance } : {}),
				...(absorbWorkflow.limitRaisedFrom === undefined ? {} : { limitRaisedFrom: absorbWorkflow.limitRaisedFrom }),
			});
			if (run !== maintainRunRef.current) return;
			const base: AbsorbWorkflowState = {
				step: "running",
				target,
				availability: signoff.availability,
				assessment,
							approvalResult: null,
				discussionMessages: messages,
				discussionTokenBudget: signoff.tokenBudget,
				assessmentHandoff: signoff.assessmentHandoff,
				signoffWarnings: signoff.warnings,
				fastPathEnabled: absorbWorkflow.fastPathEnabled,
				limitRaisedFrom: absorbWorkflow.limitRaisedFrom,
				error: null,
			};
			beginAbsorbRunWatch(base, response.runId);
		} catch (e) {
			if (run !== maintainRunRef.current) return;
			const notice = modelNoticeFromError(e);
			setAbsorbWorkflow({ ...absorbWorkflow, step: "discussing", discussionSending: false, notice, error: notice ? null : formatAbsorbWorkflowError((e as Error).message) });
		}
	}

	// `from` is the state to start from when it was set in this same event, before
	// React has rendered it (the chooser's Start in a room without a first read).
	async function generateAbsorbProposal(options?: { withoutDiscussion?: boolean; afterStoppingRun?: boolean; from?: AbsorbWorkflowState }) {
		const current = options?.from ?? absorbWorkflow;
		const assessment = current.assessment;
		const target = current.target;
		if (!assessment || current.step === "proposing") return;
		// From the discussion panel the draft deliberately leaves the discussion
		// out (no stored handoff), and a failure returns there — the transcript is
		// promised to be kept, so it must stay reachable.
		const fromDiscussion = current.step === "discussing";
		if (!target) {
			setAbsorbWorkflow({ ...current, error: "The Memorize target is missing. Return to the launcher and choose a room again." });
			return;
		}
		const run = maintainRunRef.current;
		cancelFirstRead();
		setAbsorbWorkflow({ ...current, step: "proposing", approvalResult: null, activeRunConflictId: null, error: null });
		try {
			// Redrafts keep honoring a discussion the user already had — unless the
			// user explicitly asked to draft without it.
			const handoff = options?.withoutDiscussion ? null : current.assessmentHandoff;
			const response = await startAbsorbRun(target.agentId, assessment.assessmentMarkdown, { ...(handoff ? { assessmentHandoff: handoff, source: assessment.source } : {}), ...(current.limitRaisedFrom === undefined ? {} : { limitRaisedFrom: current.limitRaisedFrom }) });
			if (run !== maintainRunRef.current) return;
			const base: AbsorbWorkflowState = { step: "running", target, availability: current.availability, assessment, approvalResult: null, discussionMessages: current.discussionMessages, discussionTokenBudget: current.discussionTokenBudget, assessmentHandoff: handoff, signoffWarnings: handoff ? current.signoffWarnings : undefined, fastPathEnabled: current.fastPathEnabled, limitRaisedFrom: current.limitRaisedFrom, error: null };
			beginAbsorbRunWatch(base, response.runId);
		} catch (e) {
			if (run !== maintainRunRef.current) return;
			// A run left behind by a closed tab is not a failed draft: the room is
			// simply still holding one, and what the person needs is the way to
			// stop it, not a red sentence about a draft that never started. The
			// offer is made once; a room that refuses again after the stop gets
			// the plain error, so the two can never loop.
			if (e instanceof AbsorbRunActiveError && e.runId && !options?.afterStoppingRun) {
				setAbsorbWorkflow({ ...current, step: "assessment", approvalResult: null, activeRunConflictId: e.runId, error: null });
				return;
			}
			// A run that could not start never destroys work: the discussion or the
			// first read survives with an inline error, or with the model notice
			// when the Memory model is the reason.
			const notice = modelNoticeFromError(e);
			const draftError = notice ? null : formatMaintenanceDraftError((e as Error).message);
			if (fromDiscussion) setAbsorbWorkflow({ ...current, step: "discussing", discussionSending: false, approvalResult: null, assessmentHandoff: null, notice, error: draftError });
			else setAbsorbWorkflow({ ...current, step: "assessment", approvalResult: null, notice, error: draftError });
		}
	}


	// ── Memorize v2: the run ────────────────────────────────────────────────
	// Propose starts a run; the screen follows it. Every adjustment answers
	// with the whole run, so the card always renders the server's numbers.

	function beginAbsorbRunWatch(base: AbsorbWorkflowState, runId: string): void {
		absorbRunSettledRef.current = null;
		clearAbsorbKeepDraft();
		setAbsorbWorkflow({ ...base, step: "running", runId, run: null, runBusy: false, runPollError: null, approvalResult: null, error: null });
	}

	// A run that reaches a resting state is handled exactly once: the poll that
	// brought it in stops, and the fast path can never fire twice on one run.
	async function settleAbsorbRun(target: MaintainTarget, absorbRun: AbsorbRun, runToken: number): Promise<void> {
		if (absorbRunSettledRef.current === absorbRun.runId) return;
		absorbRunSettledRef.current = absorbRun.runId;
		if (absorbRun.state === "failed") {
			// What stopped it goes to the console; the screen says what happened.
			if (absorbRun.error) console.info(`[maintenance] ${absorbRun.error}`);
			setAbsorbWorkflow((current) => ({ ...current, step: "run_failed", run: absorbRun, runBusy: false, runPollError: null, error: null }));
			return;
		}
		if (absorbRun.state === "cancelled") {
			setAbsorbWorkflow((current) => ({ ...current, ...afterStoppedRun(absorbRun, MEMORIZE_STOPPED_LINE) }));
			return;
		}
		if (absorbRun.state === "ready") {
			if (await maybeFastPathAbsorbRun(target, absorbRun, runToken)) return;
			setAbsorbWorkflow((current) => ({ ...current, step: "run_card", run: absorbRun, runBusy: false, runPollError: null, error: null }));
			return;
		}
		// saved or approving arriving from a poll: the card has nothing left to
		// decide, so the run screen simply shows what it holds.
		setAbsorbWorkflow((current) => ({ ...current, step: "run_card", run: absorbRun, runBusy: false, runPollError: null, error: null }));
	}

	/**
	 * The v2 fast path (the contract's client rule): automatic maintenance
	 * applies a run only when there is nothing for a person to weigh. Returns
	 * true when it has taken the flow over.
	 */
	async function maybeFastPathAbsorbRun(target: MaintainTarget, absorbRun: AbsorbRun, runToken: number): Promise<boolean> {
		const fastPathOn = await roomFastPathEnabled(target.agentId);
		if (runToken !== maintainRunRef.current) return true;
		if (!fastPathOn) return false;
		const blockers = absorbRunFastPathBlockers(absorbRun);
		if (blockers.length > 0) {
			setAbsorbWorkflow((current) => ({ ...current, step: "run_card", run: absorbRun, runBusy: false, fastPathBlockedReasons: blockers, error: null }));
			return true;
		}
		setAbsorbWorkflow((current) => ({ ...current, step: "approving", run: absorbRun, runBusy: true, fastPathApplied: true, error: null }));
		try {
			const approvalResult = await approveAbsorbRun(target.agentId, absorbRun.runId);
			await refreshPersistentAgentStatus();
			if (runToken !== maintainRunRef.current) return true;
			setAbsorbWorkflow((current) => ({ ...current, step: "saved", run: absorbRun, approvalResult, runBusy: false, fastPathApplied: true, error: null }));
		} catch (e) {
			if (runToken !== maintainRunRef.current) return true;
			setAbsorbWorkflow((current) => ({ ...current, step: "run_card", run: absorbRun, runBusy: false, error: `${AUTOMATIC_APPLY_ON_SENTENCE}, but this update could not be saved. Review it and approve it yourself. ${(e as Error).message}` }));
		}
		return true;
	}

	async function withAbsorbRunRequest(action: (target: MaintainTarget, runId: string) => Promise<AbsorbRun>): Promise<void> {
		const target = absorbWorkflow.target;
		const runId = absorbWorkflow.run?.runId ?? absorbWorkflow.runId;
		if (!target || !runId || absorbWorkflow.runBusy) return;
		const runToken = maintainRunRef.current;
		setAbsorbWorkflow((current) => ({ ...current, runBusy: true, error: null }));
		try {
			const updated = await action(target, runId);
			if (runToken !== maintainRunRef.current) return;
			setAbsorbWorkflow((current) => ({ ...current, run: updated, runBusy: false, error: null }));
		} catch (e) {
			if (runToken !== maintainRunRef.current) return;
			setAbsorbWorkflow((current) => ({ ...current, runBusy: false, error: (e as Error).message }));
		}
	}

	/**
	 * Keep is answered locally and sent in one piece. A person clearing a topic
	 * ticks dozens of rows in a few seconds, and one request per tick would have
	 * the server redo its budget maths dozens of times and the card flicker
	 * between answers. The draft set is what the card renders until the server's
	 * answer lands; a burst waits 400 ms, and a burst arriving during a request
	 * rides in the one that follows it.
	 */
	function toggleAbsorbRunKeep(entryIds: string[], next: boolean): void {
		const current = absorbWorkflow.run;
		if (!current) return;
		const keepIds = nextKeepIds(absorbKeepDraft ?? current.demotion.keepIds, entryIds, next);
		setAbsorbKeepDraft(keepIds);
		if (absorbKeepTimerRef.current !== null) window.clearTimeout(absorbKeepTimerRef.current);
		absorbKeepTimerRef.current = window.setTimeout(() => {
			absorbKeepTimerRef.current = null;
			void sendAbsorbRunKeep(keepIds);
		}, KEEP_DEBOUNCE_MS);
	}

	async function sendAbsorbRunKeep(keepIds: string[]): Promise<void> {
		const target = absorbWorkflow.target;
		const runId = absorbWorkflow.run?.runId ?? absorbWorkflow.runId;
		if (!target || !runId) return;
		if (keepBatchAction(absorbKeepInFlightRef.current) === "queue") {
			absorbKeepQueuedRef.current = keepIds;
			return;
		}
		absorbKeepInFlightRef.current = true;
		const runToken = maintainRunRef.current;
		try {
			const updated = await keepAbsorbRunEntries(target.agentId, runId, { keepIds });
			if (runToken === maintainRunRef.current) {
				// The answer carries the recomputed lists and budget, and becomes
				// the truth for the card unless the person has moved on again.
				setAbsorbWorkflow((current) => ({ ...current, run: updated, error: null }));
				if (absorbKeepQueuedRef.current === null && absorbKeepTimerRef.current === null) setAbsorbKeepDraft(null);
			}
		} catch (e) {
			if (runToken === maintainRunRef.current) setAbsorbWorkflow((current) => ({ ...current, error: (e as Error).message }));
		} finally {
			absorbKeepInFlightRef.current = false;
			const queued = absorbKeepQueuedRef.current;
			absorbKeepQueuedRef.current = null;
			if (queued && runToken === maintainRunRef.current) void sendAbsorbRunKeep(queued);
		}
	}

	/**
	 * Stops the run the room is still holding, then drafts again on its own: the
	 * person asked for a memory update, and the abandoned run was only in the
	 * way. One retry, and its own refusal is shown as it comes.
	 */
	async function stopAbandonedAbsorbRun(): Promise<void> {
		const target = absorbWorkflow.target;
		const runId = absorbWorkflow.activeRunConflictId;
		if (!target || !runId) return;
		setAbsorbWorkflow((current) => ({ ...current, activeRunConflictId: null, error: null }));
		try {
			await cancelAbsorbRun(target.agentId, runId);
		} catch (e) {
			setAbsorbWorkflow((current) => ({ ...current, error: (e as Error).message }));
			return;
		}
		await generateAbsorbProposal({ afterStoppingRun: true });
	}

	/** A run the card is no longer showing keeps no unsent keep state. */
	function clearAbsorbKeepDraft(): void {
		if (absorbKeepTimerRef.current !== null) window.clearTimeout(absorbKeepTimerRef.current);
		absorbKeepTimerRef.current = null;
		absorbKeepQueuedRef.current = null;
		setAbsorbKeepDraft(null);
	}

	function raiseAbsorbRunBudget(budgetTokens: number): void {
		void withAbsorbRunRequest((target, runId) => setAbsorbRunBudget(target.agentId, runId, budgetTokens));
	}

	/**
	 * A topic is protected whole, in one request: it is a rarer, larger choice
	 * than a row's Keep, so it goes straight to the server and the card follows
	 * the answer. The row keeps in flight are left as they are.
	 */
	function toggleAbsorbRunKeepTopic(section: "Deep Memory" | "Active Items", topic: string, next: boolean): void {
		const current = absorbWorkflow.run;
		if (!current) return;
		const keepTopics = nextKeepTopics(current.demotion.keepTopics, section, topic, next);
		void withAbsorbRunRequest((target, runId) => keepAbsorbRunEntries(target.agentId, runId, { keepTopics }));
	}

	/**
	 * The card's Edit. The server's refusal goes back to the note, its editor
	 * open; a lost answer says so there, the update is read again once the
	 * server answers, and the note says what is true.
	 */
	async function editAbsorbRunEntryText(entryId: string, text: string, onLost: (line: string) => void): Promise<void> {
		const target = absorbWorkflow.target;
		const runId = absorbWorkflow.run?.runId ?? absorbWorkflow.runId;
		if (!target || !runId) return;
		const runToken = maintainRunRef.current;
		const current = () => runToken === maintainRunRef.current;
		setAbsorbWorkflow((state) => ({ ...state, runBusy: true, error: null }));
		try {
			const updated = await editAbsorbRunEntry(target.agentId, runId, entryId, text);
			if (current()) setAbsorbWorkflow((state) => ({ ...state, run: updated }));
		} catch (e) {
			if (!saveAnswerLost(e)) throw e;
			onLost(SAVE_ANSWER_LOST_SENTENCE);
			const run = await askUntilAnswered(() => fetchAbsorbRun(target.agentId, runId), { stopped: () => !current() });
			if (current()) setAbsorbWorkflow((state) => ({ ...state, run }));
			const change = run.sessions.flatMap((session) => session.changes ?? []).find((candidate) => candidate.id === entryId);
			if (!sameNoteWords(change?.after, text)) throw new Error(SAVE_NOT_LANDED_SENTENCE);
		} finally {
			if (current()) setAbsorbWorkflow((state) => ({ ...state, runBusy: false }));
		}
	}
	function chooseAbsorbRunBesideNote(entryId: string, choice: "replace" | "keep-both"): Promise<void> {
		return withAbsorbRunRequest((target, runId) => chooseAbsorbRunBeside(target.agentId, runId, entryId, choice));
	}
	async function moveAbsorbRunSorted(entryId: string, topic: string, onLost: (line: string) => void): Promise<void> {
		const target = absorbWorkflow.target;
		const runId = absorbWorkflow.run?.runId ?? absorbWorkflow.runId;
		if (!target || !runId) return;
		const runToken = maintainRunRef.current;
		const current = () => runToken === maintainRunRef.current;
		setAbsorbWorkflow((state) => ({ ...state, runBusy: true, error: null }));
		try {
			const updated = await moveAbsorbRunSortedNote(target.agentId, runId, entryId, topic);
			if (current()) setAbsorbWorkflow((state) => ({ ...state, run: updated }));
		} catch (e) {
			if (!saveAnswerLost(e)) throw e;
			onLost(SAVE_ANSWER_LOST_SENTENCE);
			const run = await askUntilAnswered(() => fetchAbsorbRun(target.agentId, runId), { stopped: () => !current() });
			if (current()) setAbsorbWorkflow((state) => ({ ...state, run }));
			if (run.sorted?.find((row) => row.id === entryId)?.topic !== topic.replace(/\s+/g, " ").trim()) throw new Error(SAVE_NOT_LANDED_SENTENCE);
		} finally {
			if (current()) setAbsorbWorkflow((state) => ({ ...state, runBusy: false }));
		}
	}

	/**
	 * Cancel asks first: a run costs minutes of model work to redo. While it still reads, Cancel stops it; once it has
	 * finished reading, what is left is a draft, so Cancel asks to discard it. A paused run with nothing to save has none
	 * to lose, so it goes without a question, as Review's Close does.
	 */
	function confirmCancelAbsorbRun(): void {
		const run = absorbWorkflow.run;
		if (absorbWorkflow.step === "run_card" && run?.stop && absorbRunNothingToSave(run)) return void absorbRunBackToAssessment();
		if (absorbWorkflow.step === "run_card" && run?.state === "ready") {
			// A Discard already on its way is not asked twice.
			if (absorbWorkflow.runBusy) return;
			setMaintainConfirm({
				title: "Discard this draft?",
				body: "Nothing has been saved, and the conversations stay remembered for the next Memorize.",
				confirmLabel: "Discard",
				cancelLabel: "Keep draft",
				onConfirm: () => { void discardAbsorbDraft(); },
			});
			return;
		}
		setMaintainConfirm({
			title: "Stop this memory update?",
			body: "Nothing has been saved, and the conversations stay remembered. Starting again reads them from the beginning.",
			confirmLabel: "Stop the update",
			cancelLabel: "Keep going",
			onConfirm: () => { void absorbRunBackToAssessment(); },
		});
	}

	/**
	 * Discard: cancelling a finished run drops its draft on the server; then the room's memory page opens again. A draft
	 * the server no longer holds (a newer Memorize replaced it), or one a cancel whose answer was lost did drop, is
	 * discarded already. Any other refusal keeps the card as it was, its unsent Keep choices included, with its reason.
	 */
	async function discardAbsorbDraft(): Promise<void> {
		const target = absorbWorkflow.target;
		const runId = absorbWorkflow.run?.runId ?? absorbWorkflow.runId;
		if (!target || !runId) return;
		const runToken = maintainRunRef.current;
		const current = () => runToken === maintainRunRef.current;
		setAbsorbWorkflow((state) => ({ ...state, runBusy: true, error: null }));
		try {
			await cancelAbsorbRun(target.agentId, runId);
		} catch (e) {
			const gone = apiErrorCode(e) === "absorb_run_unknown" || (await fetchAbsorbRun(target.agentId, runId).then((run) => run.state === "cancelled", () => false));
			if (!current()) return;
			if (!gone) {
				setAbsorbWorkflow((state) => ({ ...state, runBusy: false, error: (e as Error).message }));
				return;
			}
		}
		if (!current()) return;
		absorbRunSettledRef.current = runId;
		clearAbsorbKeepDraft();
		restartMaintain();
	}

	/**
	 * Leaves the run for the assessment it came from; the run is stopped first.
	 * Stopping a run never costs the assessment: the minutes already spent on it
	 * are the reason a person cancels a run at all, so Cancel and "Back to
	 * assessment" land on the same screen and only the saved screen leaves.
	 */
	async function absorbRunBackToAssessment(): Promise<void> {
		clearAbsorbKeepDraft();
		const target = absorbWorkflow.target;
		const runId = absorbWorkflow.run?.runId ?? absorbWorkflow.runId;
		absorbRunSettledRef.current = runId ?? null;
		if (target && runId) {
			try { await cancelAbsorbRun(target.agentId, runId); } catch {}
		}
		// No first read was asked for that run (it was waiting, or the room saves on its own): its conversations are read now, never shown as "No first read this time".
		if (target && (absorbWorkflow.openedWaiting || absorbWorkflow.assessment?.firstReadMissing === "skipped") && (absorbWorkflow.availability?.recentContextEntryCount ?? 0) > 0) return void startAbsorbWorkflow({ target, readFirst: true });
		setAbsorbWorkflow((current) => ({ ...current, step: "assessment", run: null, runId: null, runBusy: false, runPollError: null, fastPathBlockedReasons: undefined, error: null }));
	}

	/**
	 * Try again, after the run stopped because its model was not answering:
	 * the same run reads the conversations still waiting, under the same id,
	 * so the screen watches it again from here. A run another tab already
	 * resumed, or one with nothing left to read, is simply watched; a run the
	 * server no longer holds (a newer one replaced it, or it expired) starts
	 * Memorize again.
	 */
	async function resumeAbsorbRunAfterStop(): Promise<void> {
		const target = absorbWorkflow.target;
		const runId = absorbWorkflow.run?.runId ?? absorbWorkflow.runId;
		if (!target || !runId || absorbWorkflow.runBusy) return;
		const runToken = maintainRunRef.current;
		setAbsorbWorkflow((current) => ({ ...current, runBusy: true, error: null }));
		try {
			await resumeAbsorbRun(target.agentId, runId);
		} catch (e) {
			if (runToken !== maintainRunRef.current) return;
			const code = apiErrorCode(e);
			if (code === "absorb_run_unknown") {
				void startAbsorbWorkflow();
				return;
			}
			if (code !== "absorb_run_not_ready" && code !== "absorb_run_nothing_waiting") {
				setAbsorbWorkflow((current) => ({ ...current, runBusy: false, error: (e as Error).message }));
				return;
			}
		}
		if (runToken !== maintainRunRef.current) return;
		// The same id settles a second time, so the once-per-run guard is cleared.
		absorbRunSettledRef.current = null;
		setAbsorbWorkflow((current) => ({ ...current, step: "running", runId, runBusy: false, runPollError: null, fastPathBlockedReasons: undefined, error: null }));
	}

	function approveAbsorbRunUpdate(): void {
		const target = absorbWorkflow.target;
		const absorbRun = absorbWorkflow.run;
		if (!target || !absorbRun || absorbWorkflow.runBusy) return;
		const overBudget = absorbRun.demotion.overageTokens > 0 || absorbRun.budget.overBudgetAfter;
		setMaintainConfirm({
			title: `Save these notes to ${target.displayName}'s memory?`,
			body: overBudget
				? "The remembered conversations become lasting notes, and memory stays above its budget because of what you kept."
				: "The remembered conversations become lasting notes.",
			confirmLabel: overBudget ? "Save over the budget" : "Save",
			cancelLabel: "Keep reading",
			onConfirm: () => { void performAbsorbRunApproval(target, absorbRun); },
		});
	}

	async function performAbsorbRunApproval(target: MaintainTarget, absorbRun: AbsorbRun): Promise<void> {
		const runToken = maintainRunRef.current;
		setAbsorbWorkflow((current) => ({ ...current, step: "approving", runBusy: true, error: null }));
		try {
			const approvalResult = await approveAbsorbRun(target.agentId, absorbRun.runId);
			await refreshPersistentAgentStatus();
			if (runToken !== maintainRunRef.current) return;
			setAbsorbWorkflow((current) => ({ ...current, step: "saved", run: absorbRun, approvalResult, runBusy: false, error: null }));
		} catch (e) {
			if (runToken !== maintainRunRef.current) return;
			if (saveAnswerLost(e)) return settleLostAbsorbSave(target, absorbRun, runToken);
			setAbsorbWorkflow((current) => ({ ...current, step: "run_card", run: absorbRun, runBusy: false, error: formatAbsorbRunSaveError((e as Error).message) }));
		}
	}

	/** A Save whose answer was lost: the card says so, and shows what is true once the server answers. */
	async function settleLostAbsorbSave(target: MaintainTarget, absorbRun: AbsorbRun, runToken: number): Promise<void> {
		const stopped = () => runToken !== maintainRunRef.current;
		setAbsorbWorkflow((current) => ({ ...current, step: "run_card", run: absorbRun, runBusy: true, error: SAVE_ANSWER_LOST_SENTENCE }));
		try {
			const outcome = await settleLostRunSave({ read: () => fetchAbsorbRun(target.agentId, absorbRun.runId), save: () => approveAbsorbRun(target.agentId, absorbRun.runId), gone: (error) => apiErrorCode(error) === "absorb_run_unknown", stopped });
			if (stopped()) return;
			if ("unsaved" in outcome) {
				setAbsorbWorkflow((current) => ({ ...current, step: "run_card", run: outcome.unsaved, runBusy: false, error: SAVE_NOT_LANDED_SENTENCE }));
				return;
			}
			await refreshPersistentAgentStatus();
			if (stopped()) return;
			setAbsorbWorkflow((current) => ({ ...current, step: "saved", run: absorbRun, approvalResult: outcome.saved, runBusy: false, error: null }));
		} catch (e) {
			if (stopped()) return;
			setAbsorbWorkflow((current) => ({ ...current, step: "run_card", run: absorbRun, runBusy: false, error: formatAbsorbRunSaveError((e as Error).message) }));
		}
	}

	async function roomFastPathEnabled(agentId: PersistentAgentId): Promise<boolean> {
		try {
			return (await fetchPersistentRoomMaintenanceSettings(agentId)).settings.fastPathSecondApproval === true;
		} catch {
			return false;
		}
	}

	const rememberSwitchAgentId = persistentChat?.agentId ?? null;
	useEffect(() => {
		if (!rememberSwitchAgentId || roomSettingsOpen) return;
		let cancelled = false;
		void fetchQuickCheckpointPreference(rememberSwitchAgentId).then((on) => { if (!cancelled) setRememberSkipsPreview(on); });
		return () => { cancelled = true; };
	}, [rememberSwitchAgentId, roomSettingsOpen]);

	// Whether this room lets the quick Checkpoint bridge propose and approve on
	// its own. A failed lookup reads as "no": review-first is the safe answer.
	async function fetchQuickCheckpointPreference(agentId: PersistentAgentId): Promise<boolean> {
		try {
			const { settings } = await fetchPersistentRoomMaintenanceSettings(agentId);
			return settings.quickCheckpointAutoApply === true;
		} catch {
			return false;
		}
	}


	async function openPersistentAgent(target: PersistentAgentTarget, stillWanted: () => boolean = () => true): Promise<void> {
		const label = shownRoomName(target.displayName) || "Exxpert";
		// The server decides a new conversation's model (the room's conversation
		// row); the resolved row only fills the room's header until the saved
		// thread answers with its lock.
		const targetStatus = roomStatusOf(target.id) ?? null;
		const conversationRow = targetStatus?.models?.conversation ?? target.models?.conversation ?? null;
		const shownModel = conversationRow?.effective ?? null;
		const role = sharedServerRole(clientContext);
		if (!shownModel && role) {
			// The room's model cannot run (the server's sentence names it and the
			// way out), or the server has none at all.
			setPersistentResumeError(conversationRow?.refusal ? said(conversationRow.refusal) : (role === "member"
				? "No AI model is set up on this server yet. Ask your admin to add one in Settings, AI models, then open the room again."
				: "No AI model is set up yet. Add an API key or a gateway in Settings, AI models, then open the room again."));
			return;
		}
		// On this computer it opens all the same, for its files, memory and browser: the notice above its message box says what is missing.
		const model: WebChatModelOption = shownModel ? { provider: shownModel.provider, model: shownModel.model, label: shownModel.label } : NO_MODEL_YET;
		// An empty prepared boundary thread (post-checkpoint/Memento) is retired
		// before a fresh entry.
		const preparedThreadId = targetStatus && (targetStatus.runtime.state === "standby" || targetStatus.runtime.state === "active") ? targetStatus.runtime.activeThreadId : null;
		const targetPreparedBoundary = targetStatus?.activeThread?.preparedByBoundary ?? (targetStatus?.activeThread?.preparedByCheckpoint ? "checkpoint" : null);
		if (preparedThreadId && targetPreparedBoundary && !targetStatus?.activeThread?.hasUserVisibleTurns) {
			try {
				await discardEmptyPreparedBoundaryThread(target.id, preparedThreadId);
			} catch (e) {
				if (stillWanted() && waitsForConnection(target.id, e)) return;
				if (stopOnRoomRefusal(target.id, e)) return;
				// It keeps someone's messages, held or waiting, so it stays: the conversation opens as it is.
				if (apiErrorCode(e) === KEEPS_MESSAGES_CODE && targetStatus) {
					await openPersistentAgentResume(targetStatus, stillWanted);
					return;
				}
				// The snapshot may be stale (another tab already retired the prepared
				// thread). Re-check: only fall through to a fresh entry when the room
				// runtime is idle now; any remaining thread still blocks fresh entry.
				let blocked = true;
				try {
					const fresh = (await freshRoomStatus(target.id)) ?? null;
					blocked = !fresh || (fresh.runtime.state !== "idle" && !!fresh.runtime.activeThreadId);
				} catch {}
				if (blocked) {
					setPersistentResumeError(isTurnRunningRefusal(apiErrorCode(e)) ? homeTurnRunningLine(label) : (e as Error).message);
					await refreshPersistentAgentStatus();
					return;
				}
			}
			// Everything below resets the screen, which may be a later move's by now. That move reads the list, which still names what just went.
			if (!stillWanted()) {
				await refreshPersistentAgentStatus();
				return;
			}
		}
		await parkedDraftForgotten(target.id);
		if (!stillWanted()) return;
		const nextConversationId = newConversationId();
		setPersistentResumeError(null);
		setHomeStatusLine(null);
		clearBackgroundActivityBadge(target.id);
		const nextThread: PersistentAgentThread = { state: "live", agentId: target.id, displayName: label, conversationId: nextConversationId, model, items: [] };
		let savedModel: WebChatModelOption = model;
		// A room started from another opens its first conversation on the server's lines: where it came from, and the quote.
		let startedWith: ChatItem[] = [];
		try {
			const record = await savePersistentAgentThread(nextThread, "active", "launcher", [], []);
			startedWith = (record.items as ChatItem[]).filter(isRoomFromRoomLine);
			if (record.model && (record.model.provider !== model.provider || record.model.model !== model.model)) {
				savedModel = { provider: record.model.provider, model: record.model.model, label: record.model.label || record.model.model };
			}
		} catch (e) {
			if (!stillWanted() || waitsForConnection(target.id, e)) return;
			// The server rejected the new conversation (no provider can run it,
			// or the room's state moved). Entering
			// anyway would drop the user's first message into a thread the server
			// never accepted — surface the rejection on the launcher instead.
			if (stopOnRoomRefusal(target.id, e)) return;
			// Another window opened the room first: this page joins the conversation it began.
			if (apiErrorCode(e) === "conversation_moved") {
				const now = await freshRoomStatus(target.id).catch(() => undefined);
				if (!stillWanted()) return;
				if (now?.runtime.activeThreadId) return openPersistentAgentResume(now, stillWanted);
			}
			setPersistentResumeError((e as Error).message);
			await refreshPersistentAgentStatus();
			return;
		}
		// A later Back or Forward overtook the opening: the page lets it go. What the server made stays, empty and
		// waiting in the room, and the next leave from it discards it. Nothing here deletes it: this answer cannot
		// know what was said there since.
		if (!stillWanted()) return;
		// In one step, as a resume. The move past Home ends with this very screen, which is no later choice of the person.
		passingHomeRef.current = false;
		flushSync(() => {
			const savedDraft = openingBox(target.id) ?? firstJobIn(startedWith);
			// The room binds in one go once the server holds its conversation, as a resume does: until then Home keeps
			// its connection, and here the room's one connection replaces it.
			resetLiveUiState();
			// Same carry pattern as the offline-rebind rescue: resetLiveUiState just
			// cleared the composer, so re-seed it with this room's parked draft.
			if (savedDraft) setComposerPrefill(savedDraft);
			setConversationId(nextConversationId);
			setOpenAt(null);
			takeUpKeptRoom(target.id);
			setItems(startedWith);
			setPersistentThread({ ...nextThread, model: savedModel, items: startedWith });
			setPersistentChat({ agentId: nextThread.agentId, displayName: nextThread.displayName, conversationId: nextThread.conversationId, model: savedModel });
			// A fresh conversation starts with an empty pending-transfer queue.
			applyPendingHandoffs([], new Set());
			setCurrentModel(savedModel);
			setView("chat");
		});
	}

	// A switch made in the model panel. With a live socket the
	// model_switched frame usually lands first and carries all of this; the
	// answer to the request settles it either way: the room takes the new model,
	// the conversation gets the server's own "Continued on" line unless the
	// frame already brought it (the same id), and a socket that is down (its
	// provider signed out) dials again on the new model.
	function adoptSwitchedConversationModel(conversationId: string, model: Pick<RoomModelLockView, "provider" | "model" | "label">, notice: ConversationSwitchNotice): void {
		const next: WebChatModelOption = { provider: model.provider, model: model.model, label: model.label };
		const differs = (current: WebChatModelOption) => current.provider !== next.provider || current.model !== next.model;
		setPersistentThread((thread) => thread && thread.conversationId === conversationId && differs(thread.model) ? { ...thread, model: next } : thread);
		setPersistentChat((chat) => chat && chat.conversationId === conversationId && differs(chat.model) ? { ...chat, model: next } : chat);
		if (notice?.id) setItems((s) => withSwitchLine(s, notice));
		const ws = wsRef.current;
		if (!ws || ws.readyState === WebSocket.CLOSING || ws.readyState === WebSocket.CLOSED) {
			// What the room was refused for was the AI it left.
			if (signedOutProviderRef.current !== null || roomModelNotOffered) {
				setStopPutRight(true);
				setRoomReconnect("reconnecting");
			}
			setSessionVersion((v) => v + 1);
		}
	}

	// Opening a room consumes its background-generation badge (community #14):
	// the user is about to see the landed response in the transcript.
	function clearBackgroundActivityBadge(agentId: PersistentAgentId): void {
		roomOpenedAtReadRef.current.set(agentId, statusReadsBegunRef.current);
		backgroundCookingRoomsRef.current.delete(agentId);
		setBackgroundReadyRooms((prev) => {
			if (!prev.has(agentId)) return prev;
			const next = new Set(prev);
			next.delete(agentId);
			return next;
		});
		// The notice points where the user is already going; keep the pair honest.
		if (answerWaitNoticeRef.current?.agentId === agentId) showAnswerWaitNotice(null);
	}

	// Another page moved the room on (Remember, Forget, a new conversation): this page follows it, with no line.
	// After Forget it first clears as the page that pressed it did; otherwise the box goes with it. The page
	// whose own Remember or Forget moved the room binds the new conversation itself.
	const forgetSentForRef = useRef<string | null>(null);
	function followMovedRoom(conversationId: string, forgot: boolean): void {
		const chat = persistentChatRef.current;
		if (!chat || chat.conversationId === conversationId) return;
		if (forgetSentForRef.current === chat.conversationId || checkpointSavesSentRef.current.has(checkpointSaveKey(chat))) return;
		suppressReconnectRef.current = true;
		try { wsRef.current?.close(); } catch {}
		dropKeptRoom(chat.agentId);
		if (forgot) clearForgottenWork(chat.agentId);
		// Always the room's own conversation: a page opening a prepared one afresh would make another and move every page again.
		// Its opening belongs to this room and conversation: once the person is elsewhere it ends.
		void reloadMovedRoom(!forgot, true, () => persistentChatRef.current?.agentId === chat.agentId && persistentChatRef.current.conversationId === chat.conversationId);
	}

	// Reload in a window the room moved on from: it joins the room's conversation, the typed message kept in the box.
	// `stillWanted` false: the person went on meanwhile, and the opening ends where it is.
	async function reloadMovedRoom(keepBox = true, resumeOnly = false, stillWanted: () => boolean = () => true): Promise<void> {
		const chat = persistentChatRef.current;
		if (!chat) return;
		// The box as the person sees it is what the room opens with: an empty one leaves no older draft of this room to come back.
		// Parked again at each step of the opening, while this room's box is the one on screen: what is typed meanwhile goes along.
		const parkTheBox = () => {
			if (!keepBox || persistentChatRef.current?.agentId !== chat.agentId) return;
			const box = currentBox();
			if (boxHolds(box)) roomDraftsRef.current.set(chat.agentId, { box, conversationId: chat.conversationId });
			else roomDraftsRef.current.delete(chat.agentId);
		};
		parkTheBox();
		const wanted = () => {
			if (!stillWanted()) return false;
			parkTheBox();
			return true;
		};
		try {
			const status = await freshRoomStatus(chat.agentId);
			if (!wanted()) return;
			if (!status) throw new Error(ROOM_NOT_THERE);
			await (resumeOnly ? openPersistentAgentResume(status, wanted) : openRoomFromAddress(status, wanted));
		} catch (e) {
			if (!stillWanted() || waitsForConnection(chat.agentId, e)) return;
			setPersistentResumeError((e as Error).message);
			setView("home");
			await refreshPersistentAgentStatus();
		}
	}

	// A room asked for while there is no connection: the page says so, once, and opens it when the server answers again. A
	// move the person makes meanwhile ends the wait and takes the line with it.
	const [roomWaits, setRoomWaits] = useState<{ agentId: PersistentAgentId; move: number } | null>(null);
	// On a phone the room's own frame stays meanwhile, with what this page kept of the chat and a box to write in.
	const [frameWaits, setFrameWaits] = useState<PersistentAgentId | null>(null);
	const waitingMoveRef = useRef(-1);
	function openWhenBack(agentId: PersistentAgentId): void {
		if (phoneApp) {
			waitingMoveRef.current = addressMovesRef.current;
			passTo(agentId, roomFrameName(agentId), false);
			setFrameWaits(agentId);
			setView("home");
			setRoomWaits({ agentId, move: addressMovesRef.current });
			return;
		}
		setPersistentResumeError(ROOM_OPENS_WHEN_BACK);
		setView("home");
		setRoomWaits({ agentId, move: addressMovesRef.current });
	}
	/** The opening failed for want of a connection, and it waits for one. Not a room's private side, which no list holds. */
	function waitsForConnection(agentId: PersistentAgentId, error: unknown): boolean {
		if (!(error instanceof ServiceUnreachableError) || !persistentAgentStatuses.some((status) => status.id === agentId)) return false;
		openWhenBack(agentId);
		return true;
	}
	useEffect(() => {
		if (!roomWaits) return;
		let timer = 0, over = false;
		const ends = () => {
			setRoomWaits((now) => (now === roomWaits ? null : now));
			setPersistentResumeError((line) => (line === ROOM_OPENS_WHEN_BACK ? null : line));
		};
		const look = async () => {
			const wanted = () => !over && addressMovesRef.current === roomWaits.move;
			const back = wanted() && await fetchPersistentAgentStatuses().then(() => true, () => false);
			if (over) return;
			if (wanted() && !back) { timer = window.setTimeout(() => void look(), ROOM_WAITS_LOOK_MS); return; }
			ends();
			if (wanted()) openRoomById(roomWaits.agentId);
		};
		timer = window.setTimeout(() => void look(), ROOM_WAITS_LOOK_MS);
		return () => { over = true; window.clearTimeout(timer); };
	// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [roomWaits]);

	// `stillWanted` false after the save: the person moved on. The room stays active with nobody in it, which the next status refresh parks.
	async function openPersistentAgentResume(status: PersistentAgentStatus, stillWanted: () => boolean = () => true) {
		setPersistentResumeError(null);
		setHomeStatusLine(null);
		clearBackgroundActivityBadge(status.id);
		const runtimeThreadId = status.runtime.state === "standby" || status.runtime.state === "active" ? status.runtime.activeThreadId : null;
		const localThreadId = persistentThread?.agentId === status.id && (persistentThread.state === "standby" || persistentThread.state === "live") ? persistentThread.conversationId : null;
		const threadId = runtimeThreadId || localThreadId;
		if (!threadId) {
			setPersistentResumeError("No conversation to continue was found for this room. Reload the Rooms page and try again.");
			await refreshPersistentAgentStatus();
			return;
		}
		try {
			const readFrom = keptDrops();
			const ahead = await takeReadAhead<PersistentAgentThreadRecord>(status.id, threadId)?.catch(() => null);
			const record = ahead ?? await fetchPersistentAgentThread(status.id, threadId);
			if (!stillWanted()) return;
			keepAsRead(status, record, readFrom);
			// The list can be behind another page's Forget or Remember: a closed conversation means the room went on, so it opens as it is now.
			if (record.state === "closed") {
				const now = await freshRoomStatus(status.id);
				if (!stillWanted()) return;
				if (now && now.runtime.activeThreadId !== threadId && (now.runtime.activeThreadId || knownRemoteClientContext()?.sharedServer !== true)) return openRoomFromAddress(now, stillWanted);
			}
			const thread = threadRecordToLocalThread(record, shownRoomName(status.displayName) || "Exxpert");
			const liveThread = { ...thread, state: "live" as const };
			// Standby → resume re-queues the persisted pending-transfer queue (§2.3)
			// before the first save, so a stale ref from a prior room can't leak in.
			const restoredQueue = readConsultHandoffQueue(record.pendingHandoffs);
			applyPendingHandoffs(restoredQueue, deriveTrailingConsultIds(liveThread.items, restoredQueue.length));
			// Shown as the server answers it: a scheduled task may have ended since the conversation was read.
			const saved = await savePersistentAgentThread(liveThread, "active", "launcher", liveThread.items, queueForSave(liveThread));
			liveThread.items = threadRecordToLocalThread(saved, liveThread.displayName).items;
			// The draft as parked now: the check may park the room's box again (a room opening again from inside it),
			// so the newest one goes in, unless Forget closed the conversation it was typed in.
			const forgotten = await parkedDraftForgotten(status.id);
			if (!stillWanted()) return;
			if (forgotten) roomDraftsRef.current.delete(status.id);
			// On screen in the same step as the box is read: a key typed before React drew it would go into the box just read.
			// The move past Home ends with this very screen, which is no later choice of the person.
			passingHomeRef.current = false;
			flushSync(() => {
				const savedDraft = openingBox(status.id) ?? firstJobIn(liveThread.items);
				resetLiveUiState();
				if (savedDraft) setComposerPrefill(savedDraft);
				setPersistentThread(null);
				setPersistentChat(null);
				setConversationId(liveThread.conversationId);
				setItems(liveThread.items);
				setPersistentThread(liveThread);
				setPersistentChat({ agentId: liveThread.agentId, displayName: liveThread.displayName, conversationId: liveThread.conversationId, model: liveThread.model });
				setCurrentModel(liveThread.model);
				// Where the person stood, or where they have scrolled to meanwhile in its frame.
				const kept = keptRoom(status.id);
				const back = kept?.conversationId === liveThread.conversationId ? kept : undefined;
				setOpenAt(back ? { conversationId: back.conversationId, place: saidMoreSince(back, liveThread.items) ? "end" : back.place } : null);
				// The earlier parts it showed are there from its first drawing: a moment later they would push its newest words down.
				earlierBackRef.current = back?.earlier ? { ...back.earlier, generation: freshEarlier(back.earlier.key).generation } : null;
				if (earlierBackRef.current) setEarlier(earlierBackRef.current);
				takeUpKeptRoom(status.id);
				setView("chat");
				setSessionVersion((v) => v + 1);
			});
			// Entering a still-cooking room takes two awaited
			// round trips between the clear at the top and the room binding
			// here; a status poll in that gap re-enrolls the room as "cooking
			// with nobody inside", which would mark Answer ready and notify an
			// answer the user is about to watch land. Clear again now that the room is committed.
			clearBackgroundActivityBadge(status.id);
		} catch (e) {
			if (!stillWanted() || waitsForConnection(status.id, e)) return;
			if (stopOnRoomRefusal(status.id, e)) return;
			// Another window, or on a shared server someone else, may have moved the room on while this page opened it: it opens
			// the room's conversation now. On a shared server never one afresh, which would move every page again.
			const now = await freshRoomStatus(status.id).catch(() => undefined);
			if (!stillWanted()) return;
			if (now?.runtime.activeThreadId && now.runtime.activeThreadId !== threadId) return openPersistentAgentResume(now, stillWanted);
			if (now && !now.runtime.activeThreadId && knownRemoteClientContext()?.sharedServer !== true) return openPersistentAgent(now, stillWanted);
			setPersistentResumeError(isTurnRunningRefusal(apiErrorCode(e)) ? homeTurnRunningLine(shownRoomName(status.displayName)) : formatDirectResumeError(e));
			setView("home");
			await refreshPersistentAgentStatus();
		}
	}

	// Picking a level is optimistic: the pill moves at once, and the server's
	// echo to the newest pick corrects it if the locked model could not reach that far. The ref is
	// updated here rather than waiting for its passive sync effect, so two
	// picks inside one frame (drag right, drag back) compare against what was
	// actually just chosen instead of a stale render's value.
	function selectRoomEffort(level: string): void {
		// While a pick is held the dial stands on that model's ladder, and the
		// room still runs the model being left: the level waits with the pick.
		const held = heldPickFor(persistentChatRef.current);
		if (held) {
			const next = { ...held, level };
			heldModelPickRef.current = next;
			setHeldModelPick(next);
			return;
		}
		// The dial is empty while a socket comes back; a level from a pick that
		// took over meanwhile still has to reach the room.
		const current = roomEffortRef.current;
		if (current) {
			const next = { ...current, level };
			roomEffortRef.current = next;
			setRoomEffort(next);
		}
		const ws = wsRef.current;
		if (ws && ws.readyState === WebSocket.OPEN) {
			pendingEffortRef.current = null;
			sendRoomEffort(ws, level);
			return;
		}
		// The socket is between lives (a rebind, a reconnect). The slider has
		// already moved, so dropping the frame here would leave the screen
		// claiming a level the room never heard about. Hold it against this
		// room and send it the moment the room binds again.
		const room = persistentChatRef.current;
		if (room) pendingEffortRef.current = { agentId: room.agentId, conversationId: room.conversationId, level };
	}

	function sendRoomEffort(ws: WebSocket, level: string): void {
		effortAnswersOwedRef.current += 1;
		// The person picked it: stored even when it equals the level shown, and it becomes the room's default for new conversations.
		ws.send(JSON.stringify({ type: "effort", level, explicit: true }));
	}

	/** Delivers a level picked while the socket was down, once it is back. */
	function flushPendingEffort(ws: WebSocket): void {
		const pending = pendingEffortRef.current;
		if (!pending) return;
		const room = persistentChatRef.current;
		// A choice belongs to the conversation it was made in and travels nowhere else.
		if (!room || room.agentId !== pending.agentId || room.conversationId !== pending.conversationId) { pendingEffortRef.current = null; return; }
		if (ws.readyState !== WebSocket.OPEN) return;
		pendingEffortRef.current = null;
		const current = roomEffortRef.current;
		if (current) {
			const next = { ...current, level: pending.level };
			roomEffortRef.current = next;
			setRoomEffort(next);
		}
		sendRoomEffort(ws, pending.level);
	}

	/**
	 * A model picked in the model panel. The control shows it at once; while
	 * the room answers the switch waits for the answer to end, otherwise it
	 * goes now through the switch route, which keeps its own fit check.
	 */
	function pickConversationModel(lock: RoomModelLock, readyingFor?: string): void {
		const chat = persistentChatRef.current;
		if (!chat) return;
		const onCurrent = chat.model.provider === lock.provider && chat.model.model === lock.model;
		// With a switch still on the wire, even a return to the current model
		// waits for it: the earlier request may yet move the conversation.
		const onWire = switchesInFlightFor(chat.agentId, chat.conversationId) > 0;
		if (onCurrent && !onWire) {
			heldModelPickRef.current = null;
			setHeldModelPick(null);
			// A conversation with nothing said yet follows the room's default until
			// a model is picked for it: picking the one it shows keeps it there.
			if (!roomInFlightRef.current && !itemsRef.current.some((item) => item.kind === "user")) void applyConversationPick(chat.agentId, chat.conversationId, lock);
			return;
		}
		const waiting = roomInFlightRef.current || onWire;
		const next = { agentId: chat.agentId, conversationId: chat.conversationId, lock, phase: waiting ? "waiting" as const : "sending" as const, ...(readyingFor ? { readyingFor } : {}) };
		heldModelPickRef.current = next;
		setHeldModelPick(next);
		if (!waiting) void applyConversationPick(chat.agentId, chat.conversationId, lock, readyingFor);
	}

	// A held pick goes once the room confirms it (the conversation's model is
	// then the pick) or refuses it; a newer pick made meanwhile stays. A level
	// held with it goes over only when the pick took over: the session is on
	// the new model by now, so the room judges the level against that model.
	function settleHeldModelPick(conversationId: string, lock: RoomModelLock, tookOver: boolean): void {
		const held = heldModelPickRef.current;
		if (!held || held.conversationId !== conversationId || held.lock.provider !== lock.provider || held.lock.model !== lock.model) return;
		heldModelPickRef.current = null;
		setHeldModelPick(null);
		if (tookOver && held.level) selectRoomEffort(held.level);
	}

	async function applyConversationPick(agentId: string, conversationId: string, lock: RoomModelLock, readyingFor?: string): Promise<void> {
		const key = `${agentId}\n${conversationId}`;
		const inFlight = switchesInFlightRef.current;
		inFlight.set(key, (inFlight.get(key) ?? 0) + 1);
		switchingToRef.current.set(key, lock);
		const readying = readyingFor ? { agentId, conversationId, name: readyingFor } : null;
		if (readying) setReadyingPick(readying);
		// Drawn at once, so Send shows it waits as soon as the request leaves.
		setSwitchesTick((n) => n + 1);
		try { await sendConversationPick(agentId, conversationId, lock); } finally {
			if (readying) setReadyingPick((now) => (now === readying ? null : now));
			const left = (inFlight.get(key) ?? 1) - 1;
			if (left > 0) inFlight.set(key, left); else { inFlight.delete(key); switchingToRef.current.delete(key); }
			setSwitchesTick((n) => n + 1);
		}
	}

	// The end frame can land before the server clears its turn guard, so only
	// the answering refusal is asked again, until the turn is idle. Any other
	// coded refusal wrote nothing: the conversation's model shows again with
	// the reason. A failure without a code may have moved the conversation (a
	// failed rebind, a lost answer): the stored model is read first, and only
	// then is Send released. The outcome belongs to the conversation the pick
	// was made in: once the page has left it, nothing is written into the one now open.
	async function sendConversationPick(agentId: string, conversationId: string, lock: RoomModelLock): Promise<void> {
		const stillOpen = () => persistentChatRef.current?.agentId === agentId && persistentChatRef.current?.conversationId === conversationId;
		const giveUpAt = Date.now() + SWITCH_ANSWERING_RETRY_MS;
		for (;;) {
			try {
				const switched = await switchConversationModel(agentId, conversationId, lock);
				if (stillOpen()) adoptSwitchedConversationModel(conversationId, switched.model, switched.notice ?? null);
				settleHeldModelPick(conversationId, lock, true);
				void refreshPersistentAgentStatus();
				return;
			} catch (e) {
				const refusal = conversationSwitchRefusal(e);
				if (refusal === "switch_answering" && stillOpen() && Date.now() < giveUpAt) { await new Promise((resolve) => setTimeout(resolve, 400)); continue; }
				const key = `${agentId}\n${conversationId}`;
				if (refusal === null) switchOutcomeUnknownRef.current.add(key);
				// The newest refusal takes the place of the same words just before it, so a pick refused again says it once.
				// Kept in the chat, so in English as every line of it.
				const refused = asItCame((e as Error).message);
				if (stillOpen()) setItems((s) => {
					const last = s[s.length - 1];
					const kept = last?.kind === "system" && last.level === "error" && last.text === refused ? s.slice(0, -1) : s;
					return [...kept, { kind: "system", id: nid(), text: refused, level: "error" }];
				});
				// Until a read says where the conversation stands, the switch stays
				// on the wire, Send waits and nothing is saved: the stored model and
				// its lines are taken first, so the next save keeps what the switch wrote.
				let tookOver = false;
				while (refusal === null && stillOpen()) {
					try {
						const record = await fetchPersistentAgentThread(agentId as PersistentAgentId, conversationId);
						if (stillOpen()) {
							adoptSwitchedConversationModel(conversationId, { ...record.model, label: record.model.label ?? record.model.model }, null);
							setItems((s) => withStoredSwitchLines(s, record.items));
							tookOver = record.model.provider === lock.provider && record.model.model === lock.model;
						}
						break;
					} catch {
						await new Promise((resolve) => setTimeout(resolve, SWITCH_READ_RETRY_MS));
					}
				}
				switchOutcomeUnknownRef.current.delete(key);
				settleHeldModelPick(conversationId, lock, tookOver);
				return;
			}
		}
	}

	// The chat's "Choose another model" rescues the open conversation, so it
	// opens the conversation's model panel; the Memory model's stays in Room settings.
	function openModelPanel(): void {
		setModelPanelOpen(true);
	}

	function askModelSwitch(lock: RoomModelLock, name: string): void {
		const chat = persistentChatRef.current;
		if (!chat) return;
		setModelSwitchAsk({ agentId: chat.agentId, conversationId: chat.conversationId, lock, name });
	}

	// "Remember and switch", or Remember alone for a room this save fills:
	// checked again on the click, since the answer may have started or ended
	// since the window opened. Remember then runs exactly as its own button
	// runs it, the switch riding its proposal.
	function confirmModelSwitch(withSwitch: boolean): void {
		const ask = modelSwitchAsk;
		const chat = persistentChatRef.current;
		if (!ask || !chat || chat.agentId !== ask.agentId || chat.conversationId !== ask.conversationId) { setModelSwitchAsk(null); return; }
		if (roomInFlightRef.current || busyRef.current || turnCancellingRef.current) return;
		setModelSwitchAsk(null);
		rememberContinueOnRef.current = withSwitch ? { agentId: ask.agentId, conversationId: ask.conversationId, lock: ask.lock } : null;
		void runQuickCheckpoint();
	}

	async function mementoPersistentThread(words?: Parameters<typeof confirmForgetConversation>[1]) {
		const targetChat = persistentChat;
		if (!targetChat) return;
		// A refusal leaves the socket open, and a later drop is a real one; a
		// failure after the server closed it reconnects the usual way.
		const refused = () => {
			suppressReconnectRef.current = false;
			// A later Forget from another window is followed again (followMovedRoom).
			if (forgetSentForRef.current === targetChat.conversationId) forgetSentForRef.current = null;
			setBusy(false);
			busyRef.current = false;
			if (wsRef.current && wsRef.current.readyState !== WebSocket.OPEN && wsRef.current.readyState !== WebSocket.CONNECTING) scheduleRoomReconnect();
		};
		// Memento always works, even mid-stream: the server stops the current
		// response, closes the thread and opens a fresh one.
		try {
			const stillHere = () => persistentChatRef.current?.agentId === targetChat.agentId && persistentChatRef.current.conversationId === targetChat.conversationId;
			const result = await confirmThenForget(targetChat.agentId, targetChat.conversationId, persistentRoomInFlight, words, stillHere, async (clears) => {
				// The server closes this room's socket as part of Forget, before its
				// answer arrives: that close is deliberate, not a drop to reconnect
				// from (or to save an interrupted answer into the forgotten conversation).
				suppressReconnectRef.current = true;
				forgetSentForRef.current = targetChat.conversationId;
				setBusy(true);
				try {
					return await applyPersistentAgentMemento(targetChat.agentId, targetChat.conversationId, clears);
				} catch (error) {
					// Asked again when what it clears changed: the room goes on meanwhile.
					refused();
					throw error;
				}
			});
			if (result === null) return;
			const currentChat = persistentChatRef.current;
			const shared = knownRemoteClientContext()?.sharedServer === true;
			if (!currentChat || currentChat.agentId !== targetChat.agentId) throw new Error(shared ? "The room moved on before this could be forgotten. Please reopen the room and try again." : OTHER_ROOM_CONVERSATION_DELETED);
			if (result.agentId !== targetChat.agentId) throw new Error(shared ? "The forget response does not match the current room." : OTHER_ROOM_CONVERSATION_DELETED);
			setRoomSettingsOpen(false);
			await bindToMementoRuntime(result, targetChat);
			if (!shared) setConversationDeletedNotice((was) => (was ?? 0) + 1);
			void refreshPersistentAgentStatus();
		} catch (e) {
			setRoomSettingsOpen(false);
			refused();
			setItems((s) => [...s, { kind: "system", id: nid(), text: asItCame((e as Error).message), level: "error" }]);
		}
	}

	function continueAfterCheckpoint() {
		const approval = checkpointApprovalResult;
		const targetChat = persistentChat;
		// The card's button goes with the card, so focus would fall to the page: it goes back to the message box, after the render that
		// closes the card (never on a touch screen, where it would pop the keyboard over the room).
		const keepChatting = () => {
			resetCheckpointInput();
			if (!isTouchScreen()) window.requestAnimationFrame(() => textareaRef.current?.focus());
		};
		if (approval && targetChat && targetChat.conversationId !== approval.postCheckpoint.activeThreadId) {
			void bindToApprovedCheckpointRuntime(approval, targetChat).then(keepChatting).catch((error) => setCheckpointApprovalError(formatRememberError((error as Error).message)));
			return;
		}
		keepChatting();
	}

	async function restAfterCheckpoint() {
		const approval = checkpointApprovalResult;
		const postCheckpointThreadId = approval?.postCheckpoint.activeThreadId;
		if (approval && postCheckpointThreadId) {
			try {
				await discardEmptyPreparedBoundaryThread(approval.agentId, postCheckpointThreadId);
			} catch (e) {
				// It keeps someone's messages, held or waiting, so it stays the room's: the way Home goes on.
				if (apiErrorCode(e) !== KEEPS_MESSAGES_CODE) {
					setCheckpointApprovalError(formatRememberError((e as Error).message));
					return false;
				}
			}
		} else if (!approval && persistentChat) {
			void setPersistentRuntimeIdle(persistentChat.agentId);
		}
		// Forget flow: the parked draft dies with the checkpointed conversation.
		const restingAgentId = persistentChat?.agentId ?? approval?.agentId;
		if (restingAgentId) roomDraftsRef.current.delete(restingAgentId);
		setPersistentThread(null);
		setPersistentChat(null);
		resetLiveUiState();
		applyPendingHandoffs([], new Set());
		setConversationId(newConversationId());
		setItems([]);
		setView("home");
		void refreshPersistentAgentStatus();
		return true;
	}

	// The Remember that filled the room: Home, and Memorize starts on it.
	async function memorizeAfterCheckpoint() {
		const target = persistentChat ? { agentId: persistentChat.agentId, displayName: persistentChat.displayName } : null;
		if (await restAfterCheckpoint() && target) void startAbsorbWorkflow({ target });
	}

	// A yes, or a folder card's Allow button, is sent once and keeps the card live until the server's reply says what it took.
	const roomAsks = useMemo<RoomAsks>(() => ({
		press: (requestId, value) => {
			const ws = wsRef.current;
			if (!liveApprovalIdsRef.current.has(requestId) || pressesRef.current.has(requestId) || !ws || ws.readyState !== WebSocket.OPEN) return;
			ws.send(JSON.stringify({ type: "ui_response", id: requestId, value }));
			pressesRef.current.set(requestId, value);
			setPresses(new Map(pressesRef.current));
		},
		pressed: (requestId) => presses.get(requestId),
		action: (frame) => roomAskRepliesRef.current.send(frame).then((done) => {
			if (done) setRoomSettingsChanged((count) => count + 1);
			return done;
		}),
		takenBack: (stepId, takenBack) => setItems((s) => s.map((it) => (it.kind === "tool" && it.id === stepId ? { ...it, takenBack } : it))),
		removedHere: (path) => roomAskRepliesRef.current.removedHere(path),
		openMayDo: () => openMayDo(),
		openWorkspace: () => {
			closeSidebarOnPhone();
			setArtifactMaximized(false);
			setPanelTab("computer");
			setRightPane({ kind: "attachments" });
		},
		browserBeside: browserInPane,
		browserHeld,
		openConnector: (connectorId) => {
			setConnectorsFocus({ name: connectorId });
			openSettingsRef.current("connectors");
		},
	}), [presses, browserInPane, browserHeld]);

	/** The button did what the words in the box asked for. Left there, the next Enter would ask the room for it a second time. */
	function yesWasPressed(about: string) {
		const yes = yesInBox.current;
		if (yes?.about !== about) return;
		yesInBox.current = null;
		const box = currentBox();
		if (box.asking !== null || box.text.trim() !== yes.text.trim()) return;
		setComposerPrefill(EMPTY_BOX);
		setComposerResetNonce((value) => value + 1);
	}

	/** A card goes without Done: what was written on it goes to the computer first, which keeps it. */
	function sendWordsWritten(ask: { requestId: string; words?: CardWords }) {
		const words = finishWriting(ask), ws = wsRef.current;
		if (words && ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "ui_response", id: ask.requestId, value: { words, leaving: true } }));
	}

	const resolveApproval = useCallback((requestId: string, value: any, label: string) => {
		// Clear the right pane only when it currently shows the approval preview —
		// leave an artifact viewer (or any other occupant) the user is reading in
		// place. The preview payload carries no per-approval identity, so pane kind
		// is the only available discriminant.
		setRightPane((cur) => (cur?.kind === "preview" ? besideNow() : cur));
		if (!liveApprovalIdsRef.current.has(requestId)) return;
		const asked = itemsRef.current.find((it): it is Extract<ChatItem, { kind: "approval" }> => it.kind === "approval" && it.requestId === requestId);
		if (asked && value === "decline") sendWordsWritten(asked);
		liveApprovalIdsRef.current.delete(requestId);
		setLiveApprovalIds(new Set(liveApprovalIdsRef.current));
		const ws = wsRef.current;
		if (ws && ws.readyState === WebSocket.OPEN) {
			ws.send(JSON.stringify({ type: "ui_response", id: requestId, value }));
		}
		// A yes on its way may still be taken: the server's reply labels the card then.
		if (pressesRef.current.has(requestId)) return;
		setItems((s) =>
			s.map((it) =>
				it.kind === "approval" && it.requestId === requestId ? { ...it, done: label, ...answeredNow(it) } : it,
			),
		);
	}, []);

	const openApprovalPreview = useCallback((next: ApprovalPreviewData) => {
		setPreview(next);
	}, []);

	// V5: open a task artifact beside the chat (the pane's second occupant).
	// Every fresh open starts un-maximized; opening over a preview (or vice
	// versa) swaps the occupant — one slot, last click wins. Whatever the entry
	// path (thread item, Assets row), the viewer gets the SAME
	// reconstituted done-card chrome: the asset
	// row rides along when the ledger has it.
	const openArtifactViewer = useCallback((taskId: string, templateLabel: string, artifact: { relativePath: string; extension: string }) => {
		setArtifactMaximized(false);
		markAssetRowViewed(taskId);
		let asset = assetRowsRef.current.find((candidate) => candidate.taskId === taskId && candidate.artifacts.length > 0);
		if (!asset) {
			// Transferred thread items from before the ledger existed still get
			// the same chrome — the item carries everything the viewer needs.
			const item = itemsRef.current.find((it): it is Extract<ChatItem, { kind: "task" }> => it.kind === "task" && it.taskId === taskId);
			if (item && item.artifacts.length > 0) {
				asset = {
					taskId,
					title: assetDisplayTitle(item.title || "Specialist task", item.artifacts),
					iconLabel: "",
					unread: false,
					failed: false,
					orphan: false,
					subline: "",
					inConversation: true,
					originLine: "",
					templateId: item.template,
					templateVersion: item.templateVersion ?? 1,
					summary: item.summary,
					generatedAt: item.generatedAt,
					artifacts: item.artifacts.map((a) => ({ relativePath: a.relativePath, bytes: a.bytes, extension: a.extension })),
				};
			}
		}
		setRightPane({ kind: "artifactViewer", taskId, templateLabel, artifact, ...(asset ? { asset } : {}) });
	}, []);

	// V5 export (D7): the click IS the approval — no ui_request bridge. Server
	// messages are already user-facing, so failures surface verbatim. A name
	// collision opens the three-button dialog; Replace/Keep both re-enter here
	// with the matching explicit flag (assets contract §5).
	// 💾 Save… (files UI slice): a SNAPSHOT into a folder the user picks with the
	// native chooser — the Google-Docs export rule; nothing syncs back and the
	// shelf copy stays canonical. Replaces the workspace-export button (the old
	// server route stays for iterate's exported-input mapping). The chosen
	// folder is kept for the collision retry so Replace/Keep both re-target the
	// SAME folder without re-opening the picker.
	const lastSaveFolderRef = useRef<string | null>(null);
	const saveViewerFileToFolder = useCallback(async (name: string, resolution?: "overwrite" | "rename", saveAs?: string) => {
		const roomId = persistentChatRef.current?.agentId;
		if (!roomId || !name) return;
		// The name the export lands under — the Save… dialog's choice; the
		// collision flow keys off it, not the shelf name.
		const exportName = (saveAs ?? name).trim() || name;
		let targetDir = resolution ? lastSaveFolderRef.current : null;
		if (!targetDir) {
			try {
				const chosen = await chooseSystemFolder("save-to");
				if (!chosen.supported) {
					setExportNotice({ kind: "error", text: "Folder picking isn't available here — use Download instead." });
					return;
				}
				if (chosen.cancelled || !chosen.path) return;
				targetDir = chosen.path;
			} catch {
				setExportNotice({ kind: "error", text: "Folder picking isn't available here — use Download instead." });
				return;
			}
		}
		lastSaveFolderRef.current = targetDir;
		try {
			const result = await saveRoomFileToFolder(roomId, name, targetDir, resolution, exportName !== name ? exportName : undefined);
			if ("conflict" in result) {
				setExportCollision({
					fileName: result.name,
					place: "the chosen folder",
					onReplace: () => void saveViewerFileToFolder(name, "overwrite", exportName),
					onKeepBoth: () => void saveViewerFileToFolder(name, "rename", exportName),
				});
				return;
			}
			const savedName = result.savedTo.split(/[\\/]/).pop() ?? exportName;
			const isHtml = exportName.toLowerCase().endsWith(".html");
			// Filename, not the full path — with Keep
			// both it was suffixed, and that is what the user has to learn here.
			setExportNotice({ kind: "success", text: t("Saved “{name}”.", { name: savedName }) + (isHtml ? " " + t("Note: once saved, HTML files open outside the app's protections.") : "") });
		} catch (e) {
			setExportNotice({ kind: "error", text: (e as Error).message || "Could not save the file." });
		}
	}, []);

	// All rooms says which room asks, Scheduled for its tasks and the sidebar beside it for the rest: the note would only cover their heads.
	const onRoomLists = view === "home" || view === "scheduled";
	// Its time runs only while it shows; once gone it stays told, so it does not come back for this question.
	useEffect(() => {
		if (!answerWaitNotice || onRoomLists) return;
		return noticeTimeout(() => showAnswerWaitNotice(null), ROOM_ASKS_NOTE_MS);
	}, [answerWaitNotice, onRoomLists]);
	useEffect(() => {
		if (!exportNotice || (exportNotice.waits && onRoomLists)) return;
		return noticeTimeout(() => setExportNotice(null), 6000);
	}, [exportNotice, onRoomLists]);
	useEffect(() => {
		if (!removeNotice) return;
		return noticeTimeout(() => setRemoveNotice(null), 6000);
	}, [removeNotice]);
	// The Undo targets a row of the room it was shown in — a room switch inside
	// the 6s window must drop it rather than aim at the new room.
	useEffect(() => {
		setRemoveNotice(null);
	}, [persistentChat?.agentId]);
	useEffect(() => {
		if (!folderDeleteNotice) return;
		return noticeTimeout(() => setFolderDeleteNotice((current) => (current === folderDeleteNotice ? null : current)), 10_000);
	}, [folderDeleteNotice]);
	useEffect(() => setFolderDeleteNotice(null), [persistentChat?.agentId]);
	const folderNotice = useFolderNotice();
	useEffect(() => (folderNotice ? noticeTimeout(() => showFolderNotice(null), 10_000) : undefined), [folderNotice]);
	// It is about what was just done: the next message or question takes its place.
	let newest = items.length - 1;
	while (newest >= 0 && items[newest]!.kind !== "user" && items[newest]!.kind !== "approval") newest -= 1;
	const newestId = items[newest]?.id;
	useEffect(() => showFolderNotice(null), [persistentChat?.agentId, newestId]);
	// Unified delete: the toast IS the undo window — its expiry commits the
	// staged delete (bytes + reading cache go), exactly as the toast promised.
	useEffect(() => {
		if (!fileDeleteNotice) return;
		const notice = fileDeleteNotice;
		return noticeTimeout(() => {
			setFileDeleteNotice((current) => (current === notice ? null : current));
			if (notice.token) void commitRoomFileDelete(notice.agentId, notice.name, notice.token).catch(() => {
				// The expiry sweep on the next files listing finishes a failed commit.
			});
		}, 12_000, notice.until);
	}, [fileDeleteNotice]);
	// A room switch inside the window keeps the promise: the delete commits in
	// the room it was made in (the notice carries its agentId).
	useEffect(() => {
		setFileToMove(null);
		setSaveAsPrompt(null);
		setFileDeleteNotice((current) => {
			if (current && current.agentId !== persistentChat?.agentId) {
				if (current.token) void commitRoomFileDelete(current.agentId, current.name, current.token).catch(() => {});
				return null;
			}
			return current;
		});
	}, [persistentChat?.agentId]);

	// Assets panel projection: ledger rows + the live task + the thread's
	// transferred ids → the cards' row view-models (pure, smoke-tested).
	const threadTaskIds = useMemo(() => new Set(items.filter((it): it is Extract<ChatItem, { kind: "task" }> => it.kind === "task").map((it) => it.taskId)), [items]);
	// A linked room's Room files: its room's listing, read when the linked room opens and each time its Attachments open.
	const linkedFilesRoomId = inLinkedRoom && linkedRoom ? linkedRoom.roomId : null;
	// As this page last read them until they are read again: a picture in the chat and the list in the panel then stand as the room opens, and nothing moves.
	const shelfFiles = persistentChat && roomFilesKnownFor !== persistentChat.agentId && !linkedFilesRoomId ? filesKept(persistentChat.agentId) : undefined;
	const shelfFileRows = useMemo<ShelfFileRowInput[]>(() => (shelfFiles ?? roomShelfFiles).map(shelfFileRowOf), [shelfFiles, roomShelfFiles]);
	const assetRows = useMemo(() => {
		// The shelf listing is the panel's truth once loaded for THIS room
		// (unified delete: a deleted file's row disappears instantly); before
		// that the projection makes no shelf claims (shelfTruthForRoom).
		const shelfTruth = shelfTruthForRoom(persistentChat?.agentId, roomFilesKnownFor, roomShelfFiles.map((file) => file.name));
		return projectAssetRows(assetLedgerRows, {
			threadTaskIds,
			liveConversationId: persistentChat?.conversationId,
			...(shelfTruth ? { shelfTruth } : {}),
			sharedServer: clientContext.sharedServer,
			now: new Date(),
		}, shelfFileRows);
	}, [assetLedgerRows, threadTaskIds, persistentChat?.agentId, persistentChat?.conversationId, shelfFileRows, roomShelfFiles, roomFilesKnownFor, clientContext.sharedServer]);
	assetRowsRef.current = assetRows;
	// One toast home (taste pass): every transient notice becomes an entry in
	// ONE stack above the composer, oldest first so a newer notice pushes the
	// older ones upward. Each keeps its own timer and its own meaning — this
	// composes where they are shown, never when they appear or expire.
	useEffect(() => {
		if (reconnectedNotice === null) return;
		return noticeTimeout(() => setReconnectedNotice(null), 3000);
	}, [reconnectedNotice]);
	useEffect(() => {
		if (conversationDeletedNotice === null) return;
		return noticeTimeout(() => setConversationDeletedNotice(null), 6000);
	}, [conversationDeletedNotice]);
	useEffect(() => {
		if (newRoomNotice === null) return;
		const timer = window.setTimeout(() => setNewRoomNotice(null), 8000);
		return () => window.clearTimeout(timer);
	}, [newRoomNotice]);
	const roomToasts = useMemo<ToastView[]>(() => {
		const list: ToastView[] = [];
		if (newRoomNotice) list.push({ id: "new-room", tone: newRoomNotice.wait ? "neutral" : "error", text: newRoomNotice.text });
		if (reconnectedNotice !== null) list.push({ id: `reconnected:${reconnectedNotice}`, tone: "success", text: "Connected again." });
		if (conversationDeletedNotice !== null) list.push({ id: `conversation-deleted:${conversationDeletedNotice}`, tone: "success", text: CONVERSATION_DELETED_NOTICE, sub: CONVERSATION_DELETED_KEPT });
		if (exportNotice) list.push({ id: "export", tone: exportNotice.kind, text: exportNotice.text });
		if (voice.toast) list.push(voice.toast);
		if (aloud.toast) list.push(aloud.toast);
		if (removeNotice) {
			list.push({
				id: `remove:${removeNotice.taskId}`,
				tone: "success",
				text: "Removed from the list.",
				sub: "Its files are kept.",
				action: { label: "Undo", onClick: () => void undoRemoveAssetRow(removeNotice.taskId) },
			});
		}
		if (folderNotice) list.push({ id: "room-folder", tone: folderNotice.failed ? "error" : "success", text: folderNotice.text, sub: folderNotice.sub, ...(folderNotice.action ? { action: { label: folderNotice.action.label, onClick: folderNotice.action.run } } : {}) });
		if (folderDeleteNotice) {
			list.push({
				id: `delete:${folderDeleteNotice.token}`,
				tone: "success",
				text: `Deleted “${folderDeleteNotice.name}”.`,
				sub: "Kept under Files for 30 days.",
				action: { label: "Undo", onClick: () => void undoFolderDelete() },
			});
		}
		if (fileDeleteNotice) {
			list.push({
				id: `delete:${fileDeleteNotice.token ?? fileDeleteNotice.until}`,
				tone: "success",
				...(fileDeleteNotice.went ? {
					text: fileDeleteNotice.token ? t("“{file}” is now in {room}.", { file: shownFileName(fileDeleteNotice.name), room: fileDeleteNotice.went.room.name }) : t("“{file}” is also in {room}.", { file: shownFileName(fileDeleteNotice.name), room: fileDeleteNotice.went.room.name }),
					...(fileDeleteNotice.went.as !== fileDeleteNotice.name ? { sub: `It is called “${shownFileName(fileDeleteNotice.went.as)}” there, as that room has one of its name.` } : {}),
				} : { text: `Deleted “${fileDeleteNotice.name}”.`, sub: "Gone for good when this notice goes." }),
				action: { label: "Undo", onClick: () => void undoFileDelete() },
			});
		}
		return list;
	}, [reconnectedNotice, conversationDeletedNotice, exportNotice, voice.toast, aloud.toast, removeNotice, fileDeleteNotice, folderDeleteNotice, folderNotice, newRoomNotice]);

	// A room by its id opens as its card opens it, from its fresh status; one that has gone sends the person Home with the reason.
	function openRoomById(agentId: string): void {
		// A room open on this page is left first, as every move out of a room leaves it: its draft is kept and its
		// conversation is saved as left.
		const leaving = view === "chat";
		void asMove(async (stillWanted) => {
			if (leaving) {
				passingHomeRef.current = true;
				if (!(await goHome()) || !stillWanted()) return;
			}
			await openRoomInMove(agentId, stillWanted);
		}).catch(() => {});
	}
	async function openRoomInMove(agentId: string, stillWanted: () => boolean): Promise<void> {
		let unanswered: unknown;
		const status = await freshRoomStatus(agentId).catch((error) => { unanswered = error; return undefined; });
		if (!stillWanted()) return;
		if (status) return openRoomFromAddress(status, stillWanted);
		if (waitsForConnection(agentId, unanswered)) return;
		setPersistentResumeError(ROOM_NOT_THERE);
		setView("home");
	}

	// Undo of a new room from this room, as one move: this page leaves the new room first, since a room held open
	// can't go, then asks the room it came from and opens that room; a refusal opens the new room again with the reason.
	// A move she makes meanwhile wins: the Undo still lands, and the page stays where she went.
	async function undoNewRoom(fromId: string, made?: string): Promise<void> {
		const newId = persistentChat?.agentId;
		if (!newId) return;
		setNewRoomNotice(null);
		await asMove(async (stillWanted) => {
			passingHomeRef.current = true;
			if (!(await goHome())) return;
			const refusal = await sendUndo(fromId, newId, made);
			void refreshPersistentAgentStatus();
			if (!stillWanted()) return;
			await openRoomInMove(refusal ? newId : fromId, stillWanted);
			if (refusal && stillWanted()) setNewRoomNotice(refusal);
		}).catch(() => {});
	}
	/** The words for an Undo the server refused, and whether it only has to wait, or null once it is done. */
	async function sendUndo(fromId: string, newId: string, made: string | undefined): Promise<{ text: string; wait: boolean } | null> {
		let refusal: { text: string; wait: boolean } | null = null;
		let resent = false;
		for (let attempt = 0; ; attempt++) {
			const response = await apiFetch(`/api/persistent-agents/${encodeURIComponent(fromId)}/new-room/undo`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ room: newId, made }) }).catch(() => null);
			if (response?.ok) break;
			// No answer: the same Undo once more, which the server answers as done when the first one landed.
			if (!response && !resent) {
				resent = true;
				continue;
			}
			const code = response ? ((await response.json().catch(() => null)) as { code?: unknown } | null)?.code : undefined;
			// The server still has this page in the room for a moment after it left.
			if (code === "room_lock" && attempt < 20) {
				await new Promise((resolve) => setTimeout(resolve, 250));
				continue;
			}
			// Not found: the new room, or the room it came from, is gone.
			const text = (typeof code === "string" && NEW_ROOM_REFUSALS[code]) || (response?.status === 404 ? NEW_ROOM_REFUSALS.undo_gone : UNDO_FAILED);
			refusal = { text, wait: code === "undo_busy" };
			break;
		}
		return refusal;
	}

	// The lines' actions call this render's functions, which read whether an answer runs now.
	const roomMoves = { openRoomById, undoNewRoom, refreshPersistentAgentStatus };
	const roomMovesRef = useRef(roomMoves);
	roomMovesRef.current = roomMoves;
	const roomLines = useMemo<RoomLinesActions>(() => ({
		openRoom: (agentId) => roomMovesRef.current.openRoomById(agentId),
		made: () => void roomMovesRef.current.refreshPersistentAgentStatus(),
		...(viewOnly ? {} : {
			undo: (fromId: string, made?: string) => void roomMovesRef.current.undoNewRoom(fromId, made),
		}),
	}), [viewOnly]);
	// The chip in a message opens the file exactly as its Attachments card does (taste
	// pass), so the two entry points can never drift: find the row that stands
	// for that shelf file and take the row's own path. A ref keeps the handler
	// identity stable for the memoised transcript while still calling the
	// CURRENT openAssetRow (which closes over live right-pane state).
	const attachmentsOpen = rightPane?.kind === "attachments" || (rightPane?.kind === "artifactViewer" && !!rightPane.fromFiles);
	useEffect(() => {
		if (!linkedFilesRoomId) return;
		let current = true;
		listRoomFiles(linkedFilesRoomId)
			.then((files) => {
				if (current) setLinkedRoomFiles({ roomId: linkedFilesRoomId, files, failed: false });
			})
			.catch(() => {
				if (current) setLinkedRoomFiles((now) => ({ roomId: linkedFilesRoomId, files: now?.roomId === linkedFilesRoomId ? now.files : [], failed: true }));
			});
		return () => {
			current = false;
		};
	}, [linkedFilesRoomId, attachmentsOpen, linkedRoomFilesTries]);
	const linkedFiles = linkedRoomFiles && linkedRoomFiles.roomId === linkedFilesRoomId ? linkedRoomFiles : null;
	const linkedRoomFileRows = useMemo<AssetRowView[]>(() => (linkedFiles ? linkedRoomRowsOf(linkedFiles.files, clientContext.sharedServer) : []), [linkedFiles, clientContext.sharedServer]);
	const linkedRoomFilesRef = useRef<{ roomId: string; rows: AssetRowView[]; sharedServer: boolean } | null>(null);
	linkedRoomFilesRef.current = linkedFiles ? { roomId: linkedFiles.roomId, rows: linkedRoomFileRows, sharedServer: clientContext.sharedServer } : null;
	openAssetRowRef.current = openAssetRow;
	// Reads only refs, so it is created once: the reply markdown memoises its
	// component map on this identity, and a fresh function per shelf refresh
	// would re-parse every reply in the transcript.
	const openShelfFileByName = useCallback((name: string, fromRoom?: string, place?: FilePlace) => {
		const linked = linkedRoomFilesRef.current;
		const openLinked = async (shelfName: string): Promise<void> => {
			if (!linked) return;
			let row = linked.rows.find((candidate) => rowShelfFileName(candidate) === shelfName);
			// A file a colleague added since the list was read: read it again, and open it only while the same linked room is open.
			if (!row) {
				const files = await listRoomFiles(linked.roomId).catch(() => null);
				if (!files || linkedRoomFilesRef.current?.roomId !== linked.roomId) return;
				setLinkedRoomFiles({ roomId: linked.roomId, files, failed: false });
				row = linkedRoomRowsOf(files, linked.sharedServer).find((candidate) => rowShelfFileName(candidate) === shelfName);
			}
			if (row) openAssetRowRef.current?.(row, undefined, linked.roomId, place);
		};
		// A picture's address names its room: the room a linked room reads opens there, any room but the open one nothing.
		if (fromRoom !== undefined && fromRoom !== persistentChatRef.current?.agentId) {
			if (linked && fromRoom === linked.roomId) void openLinked(name);
			return;
		}
		// A linked room names its room's files under ROOM_FILES_PREFIX: those open from that room.
		if (linked && name.startsWith(ROOM_FILES_PREFIX)) {
			void openLinked(name.slice(ROOM_FILES_PREFIX.length));
			return;
		}
		const row = assetRowsRef.current.find((candidate) => rowShelfFileName(candidate) === name);
		if (row) openAssetRowRef.current?.(row, undefined, undefined, place);
	}, []);
	const attachmentAccess = useMemo(() => ({
		onOpen: openShelfFileByName,
		// A file already open would be closed by a second press: it is opened anew instead.
		onOpenLarge: (open: () => void | Promise<void>) => {
			if (rightPaneRef.current?.kind === "artifactViewer") { rightPaneRef.current = null; setRightPane(null); }
			void Promise.resolve(open()).then(() => setArtifactMaximized(true));
		},
		onCloseFile: () => {
			if (rightPaneRef.current?.kind !== "artifactViewer") return false;
			setArtifactMaximized(false);
			if (!artifactMaximizedRef.current) setRightPane(paneBeforeFileRef.current);
			return true;
		},
		// The thumbnail an image attachment shows is the file itself, served
		// inline by the room files route (the browser carries the session
		// cookie); no room, no route.
		...(persistentChat ? { fileUrl: (name: string) => (linkedFiles && name.startsWith(ROOM_FILES_PREFIX) ? roomFileUrl(linkedFiles.roomId, name.slice(ROOM_FILES_PREFIX.length)) : roomFileUrl(persistentChat.agentId, name)) } : {}),
		// Only claim a file is gone once the room's listing has actually loaded, and a linked room's room's too.
		...(persistentChat && roomFilesKnownFor === persistentChat.agentId && (!linkedFilesRoomId || linkedFiles)
			? { existingNames: new Set([...roomShelfFiles.map((file) => file.name), ...(linkedFiles?.files.map((file) => `${ROOM_FILES_PREFIX}${file.name}`) ?? [])]) }
			: shelfFiles ? { existingNames: new Set(shelfFiles.map((file) => file.name)) } : {}),
		inLinkedRoom: linkedFilesRoomId !== null,
		...(persistentChat ? { roomId: persistentChat.agentId, listed: new Map((shelfFiles ?? roomShelfFiles).map((file) => [file.name, file])) } : {}),
		...(persistentChat && computerOnlyControls ? {
			onOpenFolderFile: async (path: string, showChanges?: boolean, place?: FilePlace) => {
				const turn = ++folderFileTurn.current;
				const file = await findFolderFile(persistentChat.agentId, path);
				if (persistentChatRef.current?.agentId === file.roomId && folderFileTurn.current === turn) openFolderFile({ ...file, showChanges }, place);
			},
			onSeeChanges: function onSeeChanges(steps: readonly FileStep[]): void {
				if (asksFirst(() => onSeeChanges(steps))) return;
				const pane = rightPaneRef.current;
				setArtifactMaximized(false);
				if (pane?.kind === "changes" && pane.steps[0]?.id === steps[0]?.id) return setRightPane(besideNow());
				setRightPane({ kind: "changes", roomId: persistentChat.agentId, steps, ...(pane?.kind === "report" ? { over: { kind: "report" as const, jobId: pane.jobId } } : {}) });
			},
		} : {}),
	}), [openShelfFileByName, computerOnlyControls, persistentChat?.agentId, roomFilesKnownFor, roomShelfFiles, shelfFiles, linkedFiles, linkedFilesRoomId]);
	// For the room's socket, whose handlers outlive the render that opened it.
	const attachmentAccessRef = useRef(attachmentAccess);
	attachmentAccessRef.current = attachmentAccess;
	const selectedAssetTaskId = rightPane?.kind === "artifactViewer" && !rightPane.roomId ? rightPane.taskId : null;
	const attachmentRows = assetRows.filter((row) => row.artifacts.length > 0);
	// Another room has other Attachments: its panel stands as the person left theirs, on the tab they chose.
	useSidebarGivesWay(rightPane !== null && view === "chat", () => {
		if (rightPane?.kind === "attachments") keepRoomPanelClosed(true, persistentChatRef.current?.agentId);
		setRightPane(null);
	});
	const [sideAsked, setSideAsked] = useState(0);
	// Something else in its place, or nothing: it waits, but doesn't come back by itself with the room.
	useEffect(() => { if (persistentChat && rightPane?.kind !== "side") keepSideStanding(persistentChat.agentId, false); }, [rightPane]);
	useEffect(() => { if (persistentChat) dropSideOfOthers(persistentChat.agentId, persistentChat.conversationId); }, [persistentChat?.agentId, persistentChat?.conversationId]);
	const [panePlaced, setPanePlaced] = useState(0);
	const placePanel = (open: boolean) => setRightPane((pane) => (sideStands(persistentChat?.agentId) ? { kind: "side" } : open ? { kind: "attachments" } : pane?.kind === "attachments" || pane?.kind === "side" || pane?.kind === "report" || pane?.kind === "changes" || (pane?.kind === "artifactViewer" && pane.fromFiles) ? null : pane));
	useRoomPanel({
		roomId: persistentChat?.agentId ?? null,
		offered: !inLinkedRoom,
		knows: persistentChat ? panelHasUse(roomStatusOf(persistentChat.agentId)) : undefined,
		stands: (roomId) => panelStandsFor.current?.agentId === roomId && panelStandsFor.current.stands,
		onEscape: closeSidePanel,
		onArrive: (open) => {
			setPanePlaced((times) => times + 1);
			setPanelTab(readRoomPanelTab(persistentChat?.agentId));
			setMemoryAt(null);
			placePanel(open);
			const ahead = placeAheadRef.current;
			if (!ahead) return;
			placeAheadRef.current = null;
			setPlaceAhead(null);
			if (ahead.agentId === persistentChat?.agentId && ahead.place !== "chat") openSidePanel(ahead.place);
		},
		// What is open in it, a file, a note being written or the browser at work, stays as the window changes.
		onWindow: (open) => { if (rightPaneRef.current === null ? open : rightPaneRef.current.kind === "attachments" && !browserInPane && !writtenInPanel()) placePanel(open); },
	});
	// A question about the page waits here, asked while the person was elsewhere maybe: what a yes would send or pay stands
	// on that page, so it comes back beside the question, once for each visit. What the person has open otherwise stays.
	const pageAskId = items.reduce<string | undefined>((found, item) => (item.kind === "approval" && item.page !== undefined && !item.done && liveApprovalIds.has(item.requestId) ? item.requestId : found), undefined);
	const pageAskShownIn = useRef<string | null>(null);
	useEffect(() => {
		const room = persistentChat?.agentId ?? null;
		if (pageAskShownIn.current !== room) pageAskShownIn.current = null;
		if (!room || !pageAskId || pageAskShownIn.current || inLinkedRoom || clientContext.sharedServer || window.innerWidth < 1100) return;
		pageAskShownIn.current = room;
		if (rightPaneRef.current !== null && !(rightPaneRef.current.kind === "attachments" && panelTab === "memory" && !memoryAt)) return;
		setArtifactMaximized(false);
		setPanelTab("computer");
		roomOpenedPanel.current = true;
		setRightPane({ kind: "attachments" });
	}, [persistentChat?.agentId, pageAskId]);
	// After the panel of a room just opened took its place, so the report stands in it.
	useWantedReport(view === "chat" && !inLinkedRoom ? persistentChat?.agentId ?? null : null, ({ jobId, from, words }) => {
		closeSidebarOnPhone();
		setArtifactMaximized(false);
		setRightPane((pane) => ({ kind: "report", jobId, ...(from ? { from } : {}), ...(words ? { words } : {}), ...(pane?.kind === "attachments" || (pane?.kind === "report" && pane.over) ? { over: true as const } : {}) }));
	});

	const empty = items.length === 0;
	const currentThreadHasUserInput = hasUserInput(items);
	const currentPersistentStatus = persistentChat
		? roomStatusOf(persistentChat.agentId) ?? (persistentAgentStatus?.id === persistentChat.agentId ? persistentAgentStatus : null)
		: null;
	// What stands under the box until the room's own reads arrive: the room list's answer. Its model and effort are the
	// open conversation's, or a new one's: for another conversation or another model they say nothing.
	const listedBox = currentPersistentStatus?.messageBox;
	const listedHere = listedBox?.model && listedBox.model.provider === persistentChat?.model.provider && listedBox.model.model === persistentChat.model.model
		&& (currentPersistentStatus?.activeThread?.threadId ?? persistentChat.conversationId) === persistentChat.conversationId ? listedBox : null;
	const memoryShown = memorySwitch?.agentId === memorySwitchRoom ? memorySwitch : memorySwitchRoom ? listedBox?.memory ?? null : null;
	memoryShownOff.current = memoryShown?.on === false;
	// By value, not by object: a status poll that changes nothing reads nothing again.
	const memorySwitchInputs = JSON.stringify([currentPersistentStatus?.models ?? null, authStatus, aiProfileStatus]);
	useEffect(() => {
		if (connected) setMemorySwitchReads((n) => n + 1);
	}, [connected, memorySwitchInputs]);
	// Notes in the conversation, drawn by the edition's note view (the room's owner and editors decide a proposal), and
	// in a linked room Send to team beside each answer's Copy and Propose for memory in Remember's place.
	const [sendToTeamAnswer, setSendToTeamAnswer] = useState<string | null>(null);
	// Each time the room's live connection is ready again: what a lost connection left unread is read again.
	const [roomReadyCount, setRoomReadyCount] = useState(0);
	/** The room that has answered since it was opened. */
	const [readyRoom, setReadyRoom] = useState<string | null>(null);
	const [proposeOpen, setProposeOpen] = useState(false);
	const notesRoomId = persistentChat?.agentId ?? null;
	// A learn's line: a press opens the Memory tab with its notes marked; what it says of them is read only while the room's connection is up and caught up, so that it hears of a Forget (the server has it then).
	const seeLearnedRef = useRef(seeLearned);
	seeLearnedRef.current = seeLearned;
	const learnedLines = useMemo((): LearnedLines | undefined => (
		notesRoomId ? { roomId: notesRoomId, live: connected && !catchingUp, onSee: (place) => seeLearnedRef.current(place) } : undefined
	), [notesRoomId, connected, catchingUp]);
	const decidesNotes = roomControls(currentPersistentStatus?.sharing).changes;
	const notesConversationId = persistentChat?.conversationId ?? null;
	const forgottenRows = useMemo((): ForgottenRows | undefined => (
		notesRoomId && notesConversationId ? { roomId: notesRoomId, conversationId: notesConversationId, canChange: !viewOnly && decidesNotes, connected: roomReadyCount, onSee: (saveId) => seeLearnedRef.current({ saves: [saveId] }) } : undefined
	), [notesRoomId, notesConversationId, viewOnly, decidesNotes, roomReadyCount]);
	const teamNotes = useMemo((): TeamNotes | undefined => {
		const NoteView = noteViewDef();
		if (!notesRoomId || (!NoteView && !linkedWords)) return undefined;
		return {
			...(NoteView ? { view: (item: Extract<ChatItem, { kind: "system" }>) => <NoteView roomId={notesRoomId} item={item} canDecide={decidesNotes} /> } : {}),
			...(linkedWords ? { sendToTeam: { label: linkedWords.sendToTeam, onSend: setSendToTeamAnswer } } : {}),
		};
	}, [notesRoomId, decidesNotes, linkedWords]);
	// Another room, or another conversation of it, such as one another window moved it to: what they showed is not this one's.
	useEffect(() => {
		setSendToTeamAnswer(null);
		setProposeOpen(false);
	}, [notesRoomId, persistentChat?.conversationId]);
	roomMemoryEmptyRef.current = !!currentPersistentStatus && nothingToMaintain(currentPersistentStatus.memoryStatus);
	const currentActiveThreadStatus = persistentChat && currentPersistentStatus?.activeThread?.threadId === persistentChat.conversationId
		? currentPersistentStatus.activeThread
		: null;
	// What the room chrome may SAY about the connection. During the blink of a
	// socket swap it says nothing has changed, because nothing meaningfully has;
	// everything that GATES an action keeps reading `connected` itself.
	const opensAfterStop = stopPutRight && roomReconnectState !== "failed";
	const connectedForChrome = socketUp || socketSwapping || quietSwap || opensAfterStop;
	const roomLost = !!persistentChat && roomDials && !connectedForChrome;
	useEffect(() => {
		setLossSaid(false);
		if (!roomLost) return;
		const timer = window.setTimeout(() => { lossToldRef.current = true; setLossSaid(true); }, LOSS_SAID_AFTER_MS);
		return () => window.clearTimeout(timer);
	}, [roomLost, persistentChat?.agentId]);
	const roomLossSaid = roomLost && lossSaid;
	// In a room its own line says it, elsewhere the one at the page's foot.
	const connectionSaid = persistentChat ? roomLossSaid : showConnectionLost;
	useEffect(() => setConnectionSaid(connectionSaid), [connectionSaid]);
	// The list as it was read before the connection went says nothing of an answer the page saw end after that.
	const statusKnown = busy || connected || persistentAgentStatuses !== statusesBeforeLoss;
	// Nor does the one read while the room's task ran: until the room is open again, what it says runs is that task.
	const readDuringTask = afterTaskRef.current || currentPersistentStatus?.activeLock?.surface === "scheduler";
	const serverInFlightRelevant = Boolean(persistentChat && statusKnown && (busy || !readDuringTask) && currentActiveThreadStatus?.inFlight && (busy || turnCancelling || !connected || catchingUp));
	const persistentRoomRunning = Boolean(persistentChat && (busy || (serverInFlightRelevant && currentActiveThreadStatus?.working)));
	const persistentRoomCancelling = Boolean(persistentChat && (turnCancelling || (serverInFlightRelevant && currentActiveThreadStatus?.cancelling)));
	// A conversation keeps its own model, so its AI taken away or connected again changes nothing it would notice by
	// itself: it dials again, and the server says that it stopped, or lets it go on.
	useRoomModelComesAndGoes({ room: persistentSocketKey, lock: persistentChat?.model, status: aiProfileStatus, stopped: roomModelNotOffered ? "not-offered" : signedOutProvider !== null ? "signed-out" : null, live: connected && !persistentRoomRunning, dialAgain: retryRoomReconnectNow });
	const persistentRoomInFlight = Boolean(persistentChat && (persistentRoomRunning || persistentRoomCancelling || serverInFlightRelevant));
	// Read only while the panel stands open, as an answer's every word passes here.
	const [runsNow, browsesNow] = persistentRoomInFlight && rightPane?.kind === "attachments" ? [commandRunningNow(items) !== null, browserWorksNow(items)] : [false, false];
	const placesAtWork = useMemo(() => ({ computer: browsesNow && !runsNow ? BROWSER_WORKS : undefined }), [runsNow, browsesNow]);
	const newFrom = useNewSince(persistentChat?.agentId ?? null, clientContext.person?.id ?? "", shownItems, busy || turnCancelling);
	// Stepping back into a running answer: until its replay is in, Send and Stop wait, as the replay sets the turn's own state.
	const catchingUpOnAnswer = catchingUp && serverInFlightRelevant;
	// The turn's chrome (Stop, the composer placeholder, Send, Remember)
	// follows the server's turn: the moment the model is done they work,
	// while the answer's last words may still be appearing. Sending shows
	// that rest at once first (startTurnOnPage).
	// A turn that went on in another window is stopped there: here the way
	// back is Open here. Through a dropped connection Stop stays, unavailable.
	const stopShown = (persistentRoomInFlight && turnLink !== "elsewhere") || turnLink === "reconnecting";
	const roomDoesNow = useRoomDoesNow(shownItems, busy || stopShown);
	// A pick getting the chat ready before its switch (the room learns or shortens it first): Stop ends it, as it ends an answer.
	const readyingHere = persistentChat && readyingPick?.agentId === persistentChat.agentId && readyingPick.conversationId === persistentChat.conversationId ? readyingPick : null;
	const pickReadying = Boolean(readyingHere && !persistentRoomInFlight);
	// On a shared server the answer running is the newest message's writer's: when that is another person, only they add to
	// it, so the box says whose it is. A message whose writer can't be told (`unknown`) may be a schedule's, which a message
	// waits behind: the box keeps its own words. Either way a member, who stops only their own (mayStop), is offered no Stop.
	const newestSender = persistentRoomRunning ? [...items].reverse().find((item): item is Extract<ChatItem, { kind: "user" }> => item.kind === "user")?.sender : undefined;
	const answeringFor = newestSender && newestSender.is !== "you" && newestSender.is !== "unknown" ? { name: newestSender.is === "named" ? newestSender.name : null } : undefined;
	// Someone else's answer, or a schedule's run, is the room's: a message sent now waits in the line (lineTakesMessage).
	answeringOtherRef.current = newestSender !== undefined && newestSender.is !== "you";
	const stopOffered = stopShown && !(newestSender && newestSender.is !== "you" && !roomControls(currentPersistentStatus?.sharing).changes);
	stopRefusedRef.current = stopShown && !stopOffered;
	// A consult Send now chose, from the moment it is asked until it has answered: the messages behind it wait.
	const consultAheadRef = useRef<"asked" | "answering" | null>(null);
	// Messages queued for the answer go once it has ended: the ones it stopped for as the next message, then a consult once the room is idle.
	useEffect(() => {
		if (busy || messagesWait || sendsWait || turnCancelling || !connected || turnLink !== "live" || closedByFullSaveRef.current || roomMovedOn || modelChangePendingFor(persistentChatRef.current)) return;
		// A consult Send now chose goes before the messages left waiting behind it, and they wait until it has answered.
		const first = firstConsult(outgoing);
		if (first?.consult) {
			if (!roomInFlightRef.current && consultState.phase === "none" && handleConsultRequest(first.consult.roomId, first.consult.question, first.memoryOff === true)) {
				consultAheadRef.current = "asked";
				dispatchOutgoing({ type: "gone", ids: [first.id] });
			}
			return;
		}
		if (consultAheadRef.current === "asked" && consultState.phase === "streaming") consultAheadRef.current = "answering";
		if (consultAheadRef.current === "answering" && consultState.phase !== "streaming") consultAheadRef.current = null;
		if (consultAheadRef.current) return;
		const batch = nextBatch(outgoing, (id) => quotesOf(id).length > 0);
		if (batch) {
			// Their held copies go as the room takes the message, not as it leaves: a server stopped before that keeps them.
			const sendsOn = heldCopiesOf(outgoing, batch.ids);
			if (sendMessage(batch.text, { attachments: [], memoryOff: batch.memoryOff, sendsOn, quotesOf: batch.ids[0] })) dispatchOutgoing({ type: "gone", ids: batch.ids }, sendsOn);
			return;
		}
		// Queued behind a message the answer stopped for, and no new answer ran: they go next.
		const later = laterIds(outgoing);
		if (later.length) {
			// On a phone they were written one by one while it had no connection: each stays a message of its own, and the
			// ones after the first join its answer.
			if (!roomInFlightRef.current) dispatchOutgoing({ type: "promote", ids: phoneApp ? later.slice(0, 1) : later });
			return;
		}
		const consult = nextConsult(outgoing);
		// One consult at a time: the next waits until the open one is dismissed or added.
		if (!consult?.consult || roomInFlightRef.current || consultState.phase !== "none") return;
		if (handleConsultRequest(consult.consult.roomId, consult.consult.question, consult.memoryOff === true)) dispatchOutgoing({ type: "gone", ids: [consult.id] });
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [outgoing, busy, messagesWait, sendsWait, turnCancelling, connected, turnLink, roomMovedOn, persistentRoomInFlight, switchesTick, consultState.phase]);
	// The new answer runs: what was queued behind the message it answers goes to it as queued messages do.
	useEffect(() => {
		const ws = wsRef.current;
		if (!busy || turnCancelling || turnLink !== "live" || !ws || ws.readyState !== WebSocket.OPEN) return;
		const later = outgoing.filter((message) => message.state === "later");
		// Not before the message or the consult the answer stopped for has gone: the turn still running is the stopped one.
		if (later.length === 0 || nextBatch(outgoing) || firstConsult(outgoing)) return;
		dispatchOutgoing({ type: "steer", ids: later.map((message) => message.id) });
		for (const message of later) ws.send(JSON.stringify({ type: "steer", id: message.id, text: message.text, timeZone: myZone(), ...quotesField(message.id), shown: answerShownChars(), ...(message.memoryOff ? { memoryOff: true } : {}) }));
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [outgoing, busy, turnCancelling, turnLink]);
	// The box emptied (cleared, or its message sent): it no longer holds the words of a held message being edited.
	const composerEmpty = useComposerEmpty();
	const composerWasEmptyRef = useRef(composerEmpty);
	useEffect(() => {
		if (composerEmpty && !composerWasEmptyRef.current) endHeldEdit();
		composerWasEmptyRef.current = composerEmpty;
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [composerEmpty]);
	// Queued messages belong to the conversation they were sent in; a new one's ready lists its own.
	useEffect(() => {
		consultAheadRef.current = null;
		dispatchOutgoing({ type: "clear" });
		endHeldEdit();
		// An editor's words stay with their room: none go into another room's box.
		lineDraftRef.current = null;
		showLine([]);
		if (persistentChat) return () => keepQueued(persistentChat.agentId, persistentChat.conversationId);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [persistentChat?.agentId, persistentChat?.conversationId]);
	// The save that filled the room closed this conversation on the server: no message box, only the ways on.
	const closedByFullSave = Boolean(persistentChat && checkpointApprovalResult && roomFilledBy(checkpointApprovalResult) && checkpointApprovalResult.conversationId === persistentChat.conversationId);
	closedByFullSaveRef.current = closedByFullSave;
	roomInFlightRef.current = persistentRoomInFlight;
	// A pick the room has not settled holds the next message, so it never runs on the model being left.
	const modelChangePending = modelChangePendingFor(persistentChat);
	// A held pick belongs to the conversation it was made in, and goes out once the answer ends.
	useEffect(() => {
		if (!heldModelPick) return;
		if (!persistentChat || persistentChat.agentId !== heldModelPick.agentId || persistentChat.conversationId !== heldModelPick.conversationId) { heldModelPickRef.current = null; setHeldModelPick(null); return; }
		if (persistentRoomInFlight || switchesInFlightFor(heldModelPick.agentId, heldModelPick.conversationId) > 0 || heldModelPick.phase !== "waiting") return;
		// A return to the model the conversation already runs on needs no request.
		if (persistentChat.model.provider === heldModelPick.lock.provider && persistentChat.model.model === heldModelPick.lock.model) { settleHeldModelPick(heldModelPick.conversationId, heldModelPick.lock, true); return; }
		const sending = { ...heldModelPick, phase: "sending" as const };
		heldModelPickRef.current = sending;
		setHeldModelPick(sending);
		void applyConversationPick(heldModelPick.agentId, heldModelPick.conversationId, heldModelPick.lock, heldModelPick.readyingFor);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [heldModelPick, persistentRoomInFlight, switchesTick, persistentChat?.agentId, persistentChat?.conversationId, persistentChat?.model.provider, persistentChat?.model.model]);
	// A Remember that closes, saved or not, takes its switch with it.
	useEffect(() => { if (!checkpointPreviewOpen) rememberContinueOnRef.current = null; }, [checkpointPreviewOpen]);
	// The switch window, the panel and the line above the box belong to the conversation they opened in.
	useEffect(() => {
		setModelSwitchAsk(null);
		setModelPanelOpen(false);
	}, [persistentChat?.agentId, persistentChat?.conversationId]);
	// Before the effects of the box that opens with it, which may say at once that its words' question is gone.
	useLayoutEffect(() => { setBoxNotice(null); yesInBox.current = null; }, [persistentChat?.agentId, persistentChat?.conversationId]);
	/** Stops a pick getting the chat ready: the switch then answers that the chat stays on its model. */
	function stopPick(): void {
		const ws = wsRef.current;
		if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "abort" }));
	}
	// What waited for the answer as the person pressed Stop, by id, until that answer has ended.
	const stoppedWithRef = useRef<{ conversationId: string; ids: readonly string[] } | null>(null);
	// Their Stop took those out of the queue: with the box empty they are what the person goes on with, so their words are
	// back in it, in the order they were written. Words typed meanwhile stay the box's, and the messages stand above it.
	useEffect(() => {
		const stopped = stoppedWithRef.current;
		if (!stopped || busy || turnCancelling || !connected || catchingUp) return;
		if (persistentChat?.conversationId !== stopped.conversationId) { stoppedWithRef.current = null; return; }
		const left = outgoing.filter((message) => stopped.ids.includes(message.id));
		if (left.some((message) => message.state !== "held")) return;
		stoppedWithRef.current = null;
		if (left.length === 0 || boxHolds(currentBox()) || stagedAttachmentsRef.current.length > 0) return;
		// One written before them still stands unsent above the box: from the box they would go out ahead of it.
		if (outgoing.some((message) => message.state === "held" && !stopped.ids.includes(message.id))) return;
		// A question to another room, files, and one sent with Memory off while it now is on go only as they were.
		if (left.some((message) => message.notSent || message.files?.length || consultOf(message, otherRooms()) || message.memoryOff !== memoryShownOff.current)) return;
		editIntoBox(left);
	}, [outgoing, busy, turnCancelling, connected, catchingUp, persistentChat?.conversationId]);
	/** The keys go to the box, unless the person writes somewhere else. A touch screen would open its keyboard over the answer. */
	function focusBoxAfterPress(): void {
		const at = document.activeElement;
		if (isTouchScreen() || (at !== textareaRef.current && at instanceof HTMLElement && (at.isContentEditable || at instanceof HTMLInputElement || at instanceof HTMLTextAreaElement))) return;
		textareaRef.current?.focus();
	}
	/** The box of a room that is still being drawn: on a slow computer it comes some frames later, or is drawn once more. Ends once it has had the keys for a moment, or at the person's next press. */
	function focusBoxOnceThere(stillWanted: () => boolean): void {
		const until = performance.now() + 5_000;
		let had = 0, pressed = false;
		const press = () => { pressed = true; };
		for (const kind of ["pointerdown", "keydown"] as const) window.addEventListener(kind, press, { once: true, capture: true });
		const look = () => {
			const now = performance.now();
			if (pressed || !stillWanted() || now > until || (had > 0 && now - had > 400)) {
				for (const kind of ["pointerdown", "keydown"] as const) window.removeEventListener(kind, press, { capture: true });
				return;
			}
			const box = textareaRef.current;
			if (!box || document.activeElement !== box) {
				focusBoxAfterPress();
				had = 0;
			} else if (had === 0) had = now;
			window.requestAnimationFrame(look);
		};
		window.requestAnimationFrame(look);
	}
	/**
	 * Try again under an answer the person stopped: their message again. It takes its own old place only while nothing was
	 * answered yet, since that takes out all that follows it. Words already written stay, and the message goes again below
	 * them; Edit on the message is the way to replace them.
	 */
	function tryStoppedAgain(stoppedId: string): void {
		const at = itemsRef.current.map((item) => item.kind).lastIndexOf("user");
		const asked = itemsRef.current[at];
		const answered = itemsRef.current.slice(at + 1).some((item) => item.kind === "assistant" && item.text.trim() !== "");
		if (asked?.kind === "user" && !answered && editableMessageId() === asked.id) sendMessage(asked.text, { attachments: [], againOf: asked.id, memoryOff: false }, { replaces: asked.id, text: asked.text });
		else {
			const again = messageSentAgain(itemsRef.current, stoppedId);
			onceFilesKnown(again?.attachments ?? [], (allThere) => {
				if (again && allThere) sendMessage(again.text, { attachments: again.attachments, againOf: again.id, memoryOff: false });
				else setBoxNotice((was) => ({ key: (was?.key ?? 0) + 1, words: NOT_SENT_AGAIN }));
			});
		}
		focusBoxAfterPress();
	}
	/** What waits here stays unsent: the queued messages, and one with a file in the box. */
	function holdWaiting() {
		setStops((count) => count + 1);
		holdQueued();
	}
	function stopTurn() {
		// One Stop ends the answer and nothing queued goes on by itself: every queued message stays held, and the box keeps what is typed.
		stopByPersonRef.current = true;
		const stoppedChat = persistentChatRef.current;
		// Stopped while the room waits to ask again: the message asked comes back unsent, and the ones after it stay behind it.
		stoppedWithRef.current = stoppedChat && !retryNoticeIdRef.current ? { conversationId: stoppedChat.conversationId, ids: outgoingRef.current.filter((message) => message.state !== "held" && message.state !== "line").map((message) => message.id) } : null;
		focusBoxAfterPress();
		holdWaiting();
		void abortCurrentTurn();
		voice.feed.silence(true);
		if (!turnCancellingRef.current) return;
		// Stop is felt on the click: what has arrived shows at once. An open
		// card stays until the server says Stop answered it, so a click that
		// crosses Stop on the way is told so.
		cancelStreamTick();
		if (isAssistantStreamActive(streamStateRef.current)) dispatchStream({ type: "tick", now: performance.now(), mode: "drain" });
	}
	// The leave under way: every way out of a room (Rooms, an address, Back) joins it, so a room is saved, closed and
	// its box parked once.
	const leavingRoomRef = useRef<Promise<boolean> | null>(null);
	// It is over once the page has drawn it: until then a press on the same room would take it for still open.
	const [leavesEnded, setLeavesEnded] = useState(0);
	useLayoutEffect(() => { leavingRoomRef.current = null; }, [leavesEnded]);
	// Resolves true when the leave actually happened (or nothing needed
	// leaving), and false only when a leave could not happen, so a caller
	// chaining a navigation (a room notice's Open) can stand down
	// without reading state that only settles on the next render.
	function goHome(): Promise<boolean> {
		leavingRoomRef.current ??= leaveRoom().finally(() => setLeavesEnded((ended) => ended + 1));
		return leavingRoomRef.current;
	}
	/** What a room's panel shows on this tab has been read. Memory on a shared server may stay closed to a person, and says so. */
	const panelRead = (agentId: PersistentAgentId, tab: string | null): boolean =>
		tab === "memory" ? notesKept(agentId) !== undefined || roomStatusOf(agentId)?.notes === 0 || clientContext.sharedServer === true
		: tab !== "files" || (filesKept(agentId) !== undefined && (!computerOnlyControls || foldersRead(agentId)));
	/** The open room's copy (room-kept.ts), from what is on screen as the person presses, before anything covers it. None of
	 *  a room this page holds only in part, of one another window has, or of a private side. */
	function keepOpenRoom(): void {
		const chat = persistentChatRef.current;
		if (!chat) return;
		const parts = drawnRef.current;
		if (!savesNow() || linkedRoomRef.current?.status.id === chat.agentId || parts.every((part) => part.items.length === 0)) {
			dropKeptRoom(chat.agentId);
			if (linkedRoomRef.current?.status.id !== chat.agentId) takeRoomPicture(chat.agentId, workbenchRef.current, (tab) => panelRead(chat.agentId, tab));
			return;
		}
		const chatBox = workbenchRef.current?.querySelector<HTMLElement>(".messages") ?? null;
		const place = placeIn(chatBox) ?? "end";
		const below = workbenchRef.current?.querySelector<HTMLElement>(".above-composer-dock")?.offsetHeight ?? 0;
		// Also at the end of a short newest part, under the one before it.
		const first = turnAtTop(chatBox)?.turn, inEarlier = first !== undefined && !parts.at(-1)!.items.some((item) => item.id === first);
		keepRoom({ agentId: chat.agentId, conversationId: chat.conversationId, createdAt: roomStatusOf(chat.agentId)?.createdAt, parts, place, below, ...(inEarlier && earlierRef.current ? { earlier: earlierRef.current } : {}) });
		takeRoomPicture(chat.agentId, workbenchRef.current, (tab) => panelRead(chat.agentId, tab));
	}
	/** A room's conversation as the server just gave it takes the place of the page's copy: what a person sees while the
	 *  room opens is then what the room shows. `readFrom`: keptDrops() as the read began. */
	function keepAsRead(status: PersistentAgentStatus, record: PersistentAgentThreadRecord, readFrom: number, before?: EarlierMessages | null): void {
		if (keptDrops() !== readFrom || persistentChatRef.current?.agentId === status.id) return;
		if (record.state === "closed") return dropKeptRoom(status.id);
		const kept = keptRoom(status.id);
		const same = kept?.conversationId === record.threadId ? kept : undefined;
		const items = loadedThreadItems(record.items);
		const held = same?.parts.at(-1)?.items;
		// The same messages: the ones on screen stay as they are drawn.
		if (held && held.length === items.length && held.every((item, index) => item.id === items[index]!.id && ("text" in item ? item.text : "") === ("text" in items[index]! ? (items[index] as { text?: string }).text : ""))) return;
		const live = new Set(items.map((item) => item.id)), earlier = same ? same.earlier : before ?? undefined;
		const older = same ? same.parts.slice(0, -1) : (before?.parts ?? []).map((part) => ({ ...part, items: earlierItemsShown(part, live) }));
		const parts = afterCleared([...older, { seq: -1, items: viewOnly ? withViewOnlyApprovals(items) : items }], status.oneChat ? status.clearedUpTo : undefined);
		keepRoom({ agentId: status.id, conversationId: record.threadId, createdAt: status.createdAt, parts, place: same && !saidMoreSince(same, items) ? same.place : "end", below: same?.below, ...(earlier ? { earlier } : {}) });
	}
	async function leaveRoom(): Promise<boolean> {
		// A conversation the save that filled the room closed leaves the way Back to rooms does: nothing is saved into it.
		if (closedByFullSaveRef.current) return restAfterCheckpoint();
		keepOpenRoom();
		// The lists hold the room as it was before it was open: until they are read again, they say what its chat knows.
		if (persistentChat && persistentRoomInFlight && !turnCancelling) {
			const waits = openRoomWaits(itemsRef.current) !== null || openRoomJobAsks;
			setPersistentAgentStatuses((statuses) => statuses.map((status) => (status.id === persistentChat.agentId ? { ...status, waitsForYou: waits, activeLock: status.activeLock ?? { surface: "web", acquiredAt: Date.now() }, stepNow: undefined, activeThread: { ...status.activeThread!, inFlight: true, working: true } } : status)));
		}
		// Another window has the room, or its answer goes on without this one, this one holds it only in part, or this phone may only look now: leaving saves nothing over its conversation.
		if (!savesNow() || onlyLooks) {
			await finishLeaveRoom({ detachInFlight: true });
			return true;
		}
		// A fully-received answer may still be revealing its tail (busy
		// already false); leaving must not persist a truncated tail.
		flushAssistantStream();
		if (persistentChat && persistentRoomInFlight && !turnCancelling) {
			// Leaving does not stop the response: the server keeps writing it
			// and lands it in the conversation, and the room card shows it
			// answering, then ready. So there is nothing to confirm.
			// Make sure the prompt that started this turn is on disk before the
			// socket closes: the server lands the answer by appending to the
			// saved thread file (the landing supersedes any partial tail saved
			// here, so what is persisted now only needs the user's message).
			// What of the answer still arrives until then is the server's to write: here it became a message of its own.
			answerFreezeRef.current = { backlog: [], cut: true };
			try { await savePersistentAgentThread(persistentChat, "active", "home", itemsRef.current, queueForSave(persistentChat)); } catch {}
			backgroundCookingRoomsRef.current.add(persistentChat.agentId);
			await finishLeaveRoom({ detachInFlight: true });
			// Prime the launcher: the leave path itself does not refetch statuses
			// (the home screen's arrival does, home-room-order.ts), and the cards
			// need the still-held lock and in-flight turn to show the answering
			// badge (and to start the settle polling) right away.
			void refreshPersistentAgentStatus();
			return true;
		}
		if (persistentChat && persistentRoomInFlight) {
			// A turn the user already stopped is genuinely cancelling — leaving
			// now keeps the stop semantics instead of detaching a doomed turn.
			await abortCurrentTurn({ leaveAfter: true });
			if (turnCancellingRef.current || isAssistantStreamActive(streamStateRef.current)) markCurrentAssistantInterrupted(turnInterruptedNoteRef.current ?? "Response interrupted because you left the room."); // not shown
			setTurnCancelling(false);
			turnCancellingRef.current = false;
			setTurnInterruptedNote(null);
			turnInterruptedNoteRef.current = null;
		}
		await finishLeaveRoom();
		return true;
	}

	// The tail of goHome, split out so the other leave paths take the exact
	// same steps. `detachInFlight` leaves a
	// still-running turn cooking on the server: the standby save is the
	// server's job then (the landing write parks the thread), and the room's
	// active-lock badge is deliberately kept — the lock really is still held
	// while the response finishes.
	async function finishLeaveRoom(options: { detachInFlight?: boolean } = {}) {
		// We're releasing our own lock on the room we're leaving; clear its
		// active-lock badge locally so the home card doesn't show a stale
		// "open in app" until the next refresh. (No immediate refetch — that
		// could race ahead of the async server-side release and re-add it.)
		const releasingAgentId = persistentChat?.agentId ?? null;
		if (persistentChat) {
			// Read before the close below, whose handler drops the card.
			const consultHeld = consultStateRef.current.phase !== "none";
			// Leaving is deliberate: no auto-reconnect on this close. Home's or the next room's socket takes its place,
			// so the room's chrome stays quiet as for a swap while the leave saves: the person has left it. Send waits.
			suppressReconnectRef.current = true;
			closeSocketForNext();
			setSocketUp(false);
			if (roomReconnectStateRef.current === "idle") setSocketSwapping(true);
			if (options.detachInFlight) {
				// The server's landing write parks the thread; a fresh status
				// refresh rebinds it as standby once the response has settled.
				setPersistentThread(null);
			} else {
				const liveThread: PersistentAgentThread = { ...persistentChat, state: "live", items: itemsRef.current };
				try {
					await closePersistentAgentRoom(liveThread, "home", consultHeld || voice.feed.goesOn());
				} catch (e) {
					// The chat closes on the next line, so a line in it would never be
					// read: the failed save is said on Home, where the person lands. A
					// save that got no answer is the service sentence alone: without
					// it, only the room's name would be left to show.
					const message = (e as Error).message;
					if (isTurnRunningRefusal(apiErrorCode(e))) setPersistentResumeError(homeTurnRunningLine(persistentChat.displayName));
					else setPersistentResumeError(isServiceUnreachableLine(message) ? message : `${persistentChat.displayName || "This room"}: ${message}`);
				}
			}
			// Parked as the room closes, not as the leave starts: its box is mounted until now (hidden behind the next room's
			// frame during a pass), and what is typed in it while the save above runs is the room's too. A leave that ends
			// after the room was left already parks nothing.
			if (persistentChatRef.current?.agentId === persistentChat.agentId) parkBox(persistentChat.agentId);
			// Its copy ends with what came while the leave ran, unless something took it away meanwhile.
			const kept = keptRoom(persistentChat.agentId);
			if (kept?.conversationId === persistentChat.conversationId && drawnRef.current.length > 0) keepRoom({ ...kept, parts: drawnRef.current.map((part) => ({ ...part, items: part.items.map((item) => (item.kind === "assistant" && item.streaming ? { ...item, streaming: false } : item)) })) });
			// The room is left: no turn of it is waited on here any more.
			setTurnLink("live");
			setFollowedTurn(null);
			setPersistentChat(null);
			// A linked room left for Home is no longer read with the room list.
			setLinkedRoom(null);
			setCheckpointPreviewOpen(false);
			resetMaintainWorkflows();
			setBusy(false);
		}
		if (releasingAgentId) leftAtRef.current.set(releasingAgentId, Date.now());
		if (releasingAgentId) leftRoomRef.current = { id: releasingAgentId, at: Date.now() };
		if (releasingAgentId && !options.detachInFlight) {
			setPersistentAgentStatuses((statuses) => statuses.map((s) => (s.id === releasingAgentId ? { ...s, activeLock: null } : s)));
		}
		setView("home");
	}

	// The server refused this person the room, whose every route gives the same answer: the room is left as
	// one whose conversation goes on elsewhere, saving nothing, which also ends its reconnect. A refused live
	// connection says nothing a browser can read, so this answer comes from the room's normal requests.
	function stopOnRoomRefusal(agentId: PersistentAgentId, error: unknown): boolean {
		if (apiErrorCode(error) !== "room_not_yours") return false;
		dropKeptRoom(agentId);
		leaveRefusedRoom(agentId, (error as Error).message);
		return true;
	}

	// The room is left with the server's sentence, saving nothing to it. What its box held, or with no room open the
	// words Home parked for it, goes Home with the sentence, for the person to copy, since the room will not take them.
	function leaveRefusedRoom(agentId: PersistentAgentId, sentence: string): void {
		// A late answer: the person is in another room now, and this says nothing about it.
		const open = persistentChatRef.current;
		dropKeptRoom(agentId);
		if (open && open.agentId !== agentId) return;
		const home = homeWordsRef.current.get(agentId);
		// A box that holds Home's words while the room's draft waits apart parks them with the Home words already
		// parked (parkBox): Discard then drops all of those, so all of them show.
		const drops = open && heldDraftRef.current?.agentId !== agentId ? "room" : "home";
		const draft = drops === "room" ? currentBox().text : joinWords(home?.kept ?? "", home?.sending?.words ?? "", open ? currentBox().text : "");
		setRefusedRoom({ agentId, sentence, ...(draft.trim() ? { draft, drops } : {}) });
		// A render from before a leave still names the room left, so leaving again would hit what came after it.
		if (open && persistentChat?.agentId === agentId) void finishLeaveRoom({ detachInFlight: true });
		else setView("home");
	}

	// A room's address the room list does not hold: the list says nothing of a room kept from this person, so the
	// room itself is asked, once. Any other answer, or none, leaves the person where they are.
	async function stopIfUnlistedRoomRefused(agentId: PersistentAgentId, askedAtMove: number, waitsOn: AppRoute): Promise<void> {
		try {
			const res = await apiFetch(`/api/persistent-agents/${encodeURIComponent(agentId)}/status`);
			if (res.ok) return;
			const error = await persistentAgentResponseError(res, `Failed to read the room (${res.status})`);
			// The person may have gone on while the answer came: by Back or Forward, or to another screen from the one
			// this read waits on. The address alone cannot say so, as leaving a room rewrites it.
			if (addressMovesRef.current === askedAtMove && shownHashRef.current === appRouteHash(waitsOn)) {
				// An old link or bookmark: without a word it looked as if the link had opened Home on purpose.
				if (!stopOnRoomRefusal(agentId, error) && (res.status === 404 || res.status === 410)) setHomeStatusLine(noRoomAtAddress(res.status === 410));
			}
		} catch {}
	}

	// The room's own record wins over the name the thread was opened with, so a
	// rename from the in-room settings wheel lands on the header and the
	// composer placeholder right away. (persistentChat itself is left alone:
	// it is the open conversation's own record.)
	const activeDisplay = shownRoomName(currentPersistentStatus?.displayName || persistentChat?.displayName);
	// A linked room goes by its room's name, as on the room's own side, a rename included: only the switch and the box's hint
	// say which side this is.
	const linkedRoomTeam = inLinkedRoom && linkedRoom ? persistentAgentStatuses.find((status) => status.id === linkedRoom.roomId) : undefined;
	const shownRoom = linkedRoomTeam ? shownRoomName(linkedRoomTeam.displayName) || linkedRoomTeam.id : activeDisplay;
	// The window title names the room a person is in, for window finders and
	// time trackers; Home and Settings keep the app's name. The desktop window follows it.
	const callRoomName = voice.callWith ? shownRoomName(persistentAgentStatuses.find((status) => status.id === voice.callWith)?.displayName) : "";
	const windowTitle = callRoomName ? `On a call: ${callRoomName} - exxperts` : view === "chat" && !settingsOverlay && shownRoom ? `${shownRoom} - exxperts` : "exxperts";
	useEffect(() => {
		document.title = windowTitle;
	}, [windowTitle]);
	// The modal tracks the LIVE status for this room the same way the launcher's
	// does — it renders off persistentAgentStatuses, and opening refetches so it
	// starts from what the server says right now.
	/** What the room at hand may do, in its settings: its folder, programs, websites and the person's other files. */
	function openMayDo(typesPath?: unknown): void {
		setRightsTyped((before) => (typesPath === true ? before + 1 : 0));
		openRoomSettings("may-do");
	}
	function openRoomSettings(pane?: SettingsPane): void {
		// A linked room has no settings of its own (they are its room's): no way in opens them, the keyboard's included.
		if (inLinkedRoom) return;
		fromMayDoList.current = null;
		const roomId = persistentChatRef.current?.agentId;
		setRoomSettingsPane(pane);
		void refreshPersistentAgentStatus();
		void (roomId ? readRoomSettingsAhead(roomId) : Promise.resolve()).then(() => { if (persistentChatRef.current?.agentId === roomId) setRoomSettingsOpen(true); });
	}
	// The one line for a failed attempt, from its words: said live and again on the way in, so both read the same.
	// The message is still above until the server hands it back. `message`: what the person sent, with its
	// files, so an overflow that the message alone explains says so rather than pointing at memory.
	// `messageFailed` false: a failure after the answer landed (shortening the conversation then), with no message to place.
	function failureLineOf(words: string, turnModel: { model: string; provider: string }, failure: TurnFailure | undefined, quotaWay: QuotaWay | undefined, message?: SentMessage, messageFailed = true, gatewayFind?: GatewayFind) {
		const { contextOverflow, notOnAccount, notOffered } = failureKindOf(words.trim().slice(0, 300), failure);
		const name = modelDisplayName(turnModel) || "This model";
		const shared = knownRemoteClientContext()?.sharedServer === true;
		const overflow = contextOverflow
			? overflowLineOf({ modelName: name, words, messageOverWindow: messageOverWindow(message, turnModel), memoryEmpty: roomMemoryEmptyRef.current, windowSetInSetup: windowSetInAiSetup(turnModel), shared })
			: undefined;
		// The monthly limit and closed sign-ins are the app's own: no provider said anything.
		const details = failure === "spending-limit" || failure === "sign-ins-closed" ? undefined : providerSentence(words);
		const parts = overflow
			? overflow.parts
			: failure === "sign-ins-closed"
				? signInsClosedLine(words)
			: notOnAccount
				? lineBeforeChooseModel(modelNotOnAccountSentence(name, turnModel.provider))
				: notOffered
					? lineBeforeChooseModel(roomModelUnavailableLine(modelOnProvider(modelDisplayName(turnModel) || turnModel.model, providerLabelOf(turnModel.provider) ?? turnModel.provider), "not-offered", "conversation"))
					: turnFailureLine(name, failure, turnModel.provider, quotaWay, shared, providerLabelOf(turnModel.provider), gatewayFind);
		const cause: FailureCause = overflow ? overflow.failure : notOnAccount ? "not-on-account" : notOffered ? "not-offered" : failure ?? "other";
		const from = details ? detailsFromName(turnModel.provider, quotaWay) : undefined;
		// Kept with the line, so a plan's reset is worded for the moment it is read again.
		return { ...failureLine(parts, messageFailed ? "above" : "lost"), failure: cause, provider: turnModel.provider, ...(details ? { details } : {}), ...(from ? { detailsFrom: from } : {}), ...(quotaWay ? { quotaWay } : {}), ...(gatewayFind ? { gatewayFind } : {}) };
	}
	// A gateway's bare "not found" line, worded again once the gateway's model list said why; where its message is stays.
	function lineWithGatewayFind(item: ChatItem, find: GatewayFind | undefined, model: { provider: string; model: string } | undefined): ChatItem {
		if (!find || !model || item.kind !== "system" || item.failure !== "gateway-not-found" || item.provider !== model.provider) return item;
		const parts = turnFailureLine(modelDisplayName(model) || "This model", "gateway-not-found", model.provider, undefined, knownRemoteClientContext()?.sharedServer === true, providerLabelOf(model.provider), find);
		return lineWithMessage({ ...item, parts, gatewayFind: find }, messageWhereOf(item)) as ChatItem;
	}
	/**
	 * The room could not shorten the conversation: a usual failure row, cause first. A size problem says so; any other cause
	 * (a rate limit, a lost connection) is that cause's line. After an overflow a message failed and is still above until the
	 * server hands it back; after a threshold the answer had landed, and no message is placed.
	 */
	function compactionFailureLine(msg: { failure?: unknown; reason?: unknown; summaryCut?: unknown; model?: { provider?: unknown; model?: unknown }; words?: unknown; quotaWay?: QuotaWay }): ChatItem | null {
		if (typeof msg.failure !== "string") return null;
		const turnModel = { provider: String(msg.model?.provider ?? ""), model: String(msg.model?.model ?? "") };
		const messageFailed = msg.reason === "overflow";
		const words = typeof msg.words === "string" ? msg.words : "";
		if (msg.failure !== "could-not-shorten") return { kind: "system", id: nid(), level: "error", ...failureLineOf(words, turnModel, msg.failure as TurnFailure, msg.quotaWay, undefined, messageFailed) };
		const details = words ? providerSentence(words) : undefined;
		const from = details ? detailsFromName(turnModel.provider, undefined) : undefined;
		const desktop = rememberGone(knownRemoteClientContext() ?? clientContext) ? { noModelReadsMore: noOfferedModelReadsMore(turnModel) } : undefined;
		const line = couldNotShortenLine(modelDisplayName(turnModel) || "this model", msg.summaryCut === true, messageFailed, desktop);
		return { kind: "system", id: nid(), level: "error", ...failureLine(line.parts, messageFailed ? "above" : "lost"), failure: line.failure, provider: turnModel.provider, ...(details ? { details } : {}), ...(from ? { detailsFrom: from } : {}) };
	}
	// A provider as AI setup names it, a gateway by its own label.
	function providerLabelOf(provider: string): string | undefined {
		return modelStatusRef.current?.providers?.find((entry) => entry.id === provider)?.label;
	}
	// The context window the page knows for a model: the app's own number for a built-in provider, the one set in AI setup for a gateway's.
	function modelWindowOf(turnModel: { model: string; provider: string }): number | undefined {
		const status = modelStatusRef.current;
		const same = (option: { provider: string; model: string }) => option.provider === turnModel.provider && option.model === turnModel.model;
		const window = status?.providers?.find((provider) => provider.id === turnModel.provider)?.conversation.find(same)?.contextWindow ?? status?.models.find(same)?.contextWindow;
		return typeof window === "number" && window > 0 ? window : undefined;
	}
	// Whether any model the room offers for its chat reads more at once than this one, by the app's one estimate; unknown windows never count as more.
	function noOfferedModelReadsMore(turnModel: { model: string; provider: string }): boolean {
		const window = modelWindowOf(turnModel);
		if (window === undefined) return false;
		const reads = window / modelTokenFactor(turnModel);
		const offered = (modelStatusRef.current?.providers ?? []).flatMap((provider) => provider.conversation.map((option) => ({ ...option, provider: provider.id })));
		return offered.every((option) => typeof option.contextWindow !== "number" || option.contextWindow / modelTokenFactor(option) <= reads);
	}
	// A gateway's models, a company's or one on this computer, carry the window typed in AI setup, which can be larger than what the model reads.
	function windowSetInAiSetup(turnModel: { model: string; provider: string }): number | undefined {
		const profile = aiProfileStatusRef.current?.profiles.find((entry) => entry.provider.id === turnModel.provider);
		return profile?.kind === "gateway" ? modelWindowOf(turnModel) : undefined;
	}
	// The message alone, by the one estimate the app speaks in, is more than the model's window: no memory Review can shrink makes it fit.
	// A text file's bytes are its text, so it counts as typed text does; a document's or a picture's bytes say little of what the model reads.
	function messageOverWindow(message: SentMessage | undefined, turnModel: { model: string; provider: string }): boolean {
		const textFileTokens = (message?.attachments ?? []).filter((file) => TEXT_FILE_EXTENSIONS.has(file.extension.toLowerCase())).reduce((sum, file) => sum + estimateTokensFromChars(file.bytes), 0);
		const tokens = estimateTokens(message?.text ?? "") + textFileTokens;
		if (tokens === 0) return false;
		const window = modelWindowOf(turnModel);
		return window !== undefined && tokens * modelTokenFactor(turnModel) > window;
	}
	// Whose words Details shows, as the room names that service: "Anthropic" for the Claude key, the name a spent limit's way on uses, else AI setup's.
	function detailsFromName(provider: string, quotaWay: QuotaWay | undefined): string | undefined {
		const named = providerAccountName(provider) ?? (quotaWay && "provider" in quotaWay ? quotaWay.provider : undefined) ?? modelStatusRef.current?.providers?.find((entry) => entry.id === provider)?.label ?? providerDisplayName(provider);
		return named && named !== provider ? named : undefined;
	}
	// A turn refused on the sign-in: the raw text goes to the log, and the room shows the one notice. The message the
	// person sent is the room's to hold, as for any failed answer: it shows not sent, to try again once signed in.
	function noteTurnSignInFailure(detail: string, provider?: string, key?: CredentialKey): void {
		console.warn("[exxperts] the turn failed on the provider's sign-in:", detail);
		setTurnSignedOut({ provider: provider || persistentChatRef.current?.model.provider || "", ...(key ? { key } : {}) });
	}
	/** The AI of a room that is signed out, as the sign-ins read last say: known before the room opens and refuses with it, so
	 *  its line over the message box stands from the first moment and doesn't push the chat up later. */
	const outAhead = (lock: RoomModelLock | null | undefined): string | null => (lock && authStatus && modelStatus?.providers?.find((provider) => provider.id === lock.provider)?.ready === false ? lock.provider : null);
	const stoppedAhead = persistentSocketKey !== null && readyRoom !== persistentSocketKey && signedOut === null && !roomModelNotOffered && !stopPutRight && roomReconnectState === "idle" ? outAhead(persistentChat?.model) : null;
	const stoppedProvider = signedOutProvider ?? turnSignedOutProvider ?? stoppedAhead;
	// On a shared server the key's button is the admin's alone, and nobody signs in there: without it, the line names
	// the way on that is left.
	const stoppedRole = sharedServerRole(clientContext);
	/**
	 * What a room stopped on its sign-in or key says. `key`: the stop's own frame names a key connection's state: the
	 * socket's refusal (no credential at all) and a turn's failure (a key refused while still saved). Without it, the auth
	 * list tells: the sign-in providers are always on it, and one missing from it (a key provider or a gateway whose key
	 * was removed) holds a key. `none`: the AI has no credential at all.
	 */
	const stopOn = (provider: string | null, key: CredentialKey | undefined, none: boolean, model: { model?: string; label?: string; provider?: string } | undefined, chooses: boolean) => {
		const signsIn = !key && (!provider || !authStatus || authStatus.providers.find((one) => one.id === provider)?.oauth === true);
		const gone = key ? credentialGoneOf(key) : signsIn ? "signed-out" : none ? "key-missing" : "key-refused";
		const words = credentialGoneWords(gone);
		// A provider whose key was removed can leave the model list; its name then
		// comes from the names table, and only an unknown id reads as "This
		// conversation's provider".
		const label = provider ? modelStatus?.providers?.find((one) => one.id === provider)?.label ?? (providerDisplayName(provider) !== provider ? providerDisplayName(provider) : null) : null;
		const keyButton = offersCredentialButton(stoppedRole, gone === "signed-out");
		// A refused key, and a provider a shared server has no button for, are
		// the service's word ("Anthropic did not accept the saved key"), never
		// the row's ("Claude API key").
		const subject = ((gone === "key-refused" || !keyButton) && provider ? providerAccountName(provider) : undefined) ?? label ?? "This conversation's provider";
		const cause = gone === "key-no-workspace"
			? `${modelDisplayName({ model: model?.model, modelLabel: model?.label, provider: model?.provider }) || "This conversation's model"} ${credentialGoneWhy(gone)}`
			: stoppedRole && !keyButton ? `${subject} ${sharedCredentialState(gone)}` : providerCredentialClause(subject, gone);
		const wayOn = keyButton
			? gone === "key-no-workspace" ? "" : " " + t("{again} to continue this conversation.", { again: said(words.again) })
			: !chooses ? ` ${ROOM_MODEL_READ_ONLY_LINE}`
			: ` ${stoppedRole === "member" ? "Choose another model to continue this conversation, or tell your admin." : "Choose another model to continue this conversation."}`;
		// At the computer the button says the rest.
		const here = keyButton && !clientContext.remote && clientContext.sharedServer !== true && gone !== "key-no-workspace";
		return {
			signsIn: gone === "signed-out",
			line: `${said(`${cause}.`)}${here ? "" : clientContext.remote ? ` ${t("{again} at the computer.", { again: said(words.again) })}` : wayOn}`,
			...(keyButton && !clientContext.remote ? { button: said(words.button) } : {}),
		};
	};
	// Someone who can only chat changes no model (roomControls): no button offers it, and the line says who can.
	const choosesModel = roomControls(currentPersistentStatus?.sharing).changes;
	const stopped = stopOn(stoppedProvider, signedOut !== null ? signedOut.key : turnSignedOut?.key, signedOutProvider !== null || stoppedAhead !== null, persistentChat?.model, choosesModel);
	// Settings, AI setup, at the signed-out provider's row, to sign in again.
	// `now`: the sign-in or the key's field opens at once, and Settings closes once it is given.
	function openSignIn(providerId: string, now = false): void {
		afterSignInRef.current = null;
		setAiSetupFocus(providerId ? { providerId, ...(now ? { now: true as const } : {}) } : null);
		openSettings("ai-setup");
	}
	// Memento applied from inside the open room: the server has already closed
	// the conversation, so staying bound to the thread would leave the user
	// typing into a dead one (refreshPersistentAgentStatus deliberately stands
	// down while a room is open). Leave the room the way archiving does.
	function leaveRoomAfterMemento(): void {
		if (persistTimerRef.current) {
			window.clearTimeout(persistTimerRef.current);
			persistTimerRef.current = null;
		}
		setRoomSettingsOpen(false);
		// Forget flow: the parked draft dies with the conversation.
		if (persistentChat) dropRoomWords(persistentChat.agentId, "conversation");
		setPersistentChat(null);
		setPersistentThread(null);
		setView("home");
		void refreshPersistentAgentStatus();
	}
	// The settings chord: ⌘, opens the main Settings overlay from anywhere,
	// ⌘⇧, opens THIS room's settings (the topbar gear's exact path) and does
	// nothing outside a room. With meta held "," never types, so no input
	// guard is needed; preventDefault keeps any host default from
	// double-handling. Any modal already on screen owns the keyboard — every
	// modal here declares aria-modal — so the chord no-ops instead of
	// stacking overlays. Same fresh-render ref seam as refreshSetupStatusRef:
	// the mount-scoped listener must call the CURRENT render's openers.
	// Back and Forward move between a page, a room and Maintain
	// as on a normal website: each change of screen is a history
	// entry, and the address names the screen, so a reload on a room opens it.
	const maintainAgentId = absorbWorkflow.target?.agentId ?? reviewWorkflow.target?.agentId ?? (maintainChooserOpen ? maintainTarget?.agentId : undefined);
	// Where the person is once no room or Maintain is shown: Scheduled and Usage stay, anything else is All rooms.
	const restingRoute: AppRoute = view === "scheduled" || view === "dashboard" ? { screen: view } : { screen: "home" };
	const shownRoute: AppRoute = maintainAgentId ? { screen: "maintain", agentId: maintainAgentId }
		: refusedRoom ? { screen: "room", agentId: refusedRoom.agentId }
		: linkedNotOpened ? { screen: "room", agentId: linkedNotOpened, linked: true }
		: lookingAt ? { screen: "room", agentId: lookingAt }
		: view !== "chat" && frameWaits ? { screen: "room", agentId: frameWaits }
		: view === "chat" && persistentChat ? (linkedRoom?.status.id === persistentChat.agentId ? { screen: "room", agentId: linkedRoom.roomId, linked: true } : { screen: "room", agentId: persistentChat.agentId })
		: restingRoute;
	const shownHash = appRouteHash(shownRoute);
	// The listed room the screen shows, which the sidebar marks as open.
	const sidebarRoomId = shownRoute.screen === "room" && !shownRoute.linked ? shownRoute.agentId : null;
	// A move that left a room is on its way past Home, and no entry is written for it. To another room, that room's
	// frame shows meanwhile (`passingTo`); to Maintain, Home shows for a moment.
	const passingHomeRef = useRef(false);
	const toldStatuses = useMemo(() => (connectionSaid || noConnection ? persistentAgentStatuses.map(withoutWork) : persistentAgentStatuses), [persistentAgentStatuses, connectionSaid, noConnection]);
	const answeredStatuses = useAnsweredRooms(toldStatuses);
	const phoneApp = usePhoneShell(answeredStatuses, sidebarRoomId);
	useReadCameDue(persistentAgentStatuses, clientContext.sharedServer);
	const dueRooms = useRoomsWithDue();
	useNewsOnIcon(answeredStatuses, backgroundReadyRooms, dueRooms, sidebarRoomId);
	const roomToKeep = view === "chat" && persistentChat && !linkedRoom && !inSmallWindow() && roomStatusOf(persistentChat.agentId)?.temporary === undefined ? persistentChat.agentId : null;
	useEffect(() => { if (roomToKeep) keepLastRoom(roomToKeep); }, [roomToKeep]);
	// The saved order of the rooms, drawn by the Rooms page and the sidebar. Every rule about it (an arrival at each
	// change of screen, withheld on the Rooms page until that arrival's read settles, reads and saves never
	// overlapping, a save from an earlier visit remembered and not drawn, a failed save remembered too) lives in
	// home-room-order.ts.
	// A move from room to room passes All rooms without showing it, which is no change of screen.
	const orderScreenRef = useRef(shownHash);
	if (!passingHomeRef.current || shownRoute.screen !== "home") orderScreenRef.current = shownHash;
	const homeRoomOrder = useHomeRoomOrder(orderScreenRef.current, sidebarRoomId, { statuses: persistentAgentStatuses, refresh: refreshPersistentAgentStatus, wrote: persistentChat ? lastWroteIn(persistentChat.agentId, items) : null });
	const remindersKnown = useRemindersKnown(persistentAgentStatuses, clientContext.sharedServer === true);
	const roomOrderShown = useMemo(() => (remindersKnown ? homeRoomOrder.view : { ...homeRoomOrder.view, order: null, listed: null }), [homeRoomOrder.view, remindersKnown]);
	// The archived rooms, read for the Rooms page's section and the sidebar, and again each time the person comes to
	// All rooms after the first screen (`homeArrivals`, counted below); a pass through it on the way to a room is not.
	const [homeArrivals, setHomeArrivals] = useState(0);
	const archivedRooms = useArchivedRooms(persistentAgentStatuses.length, serviceBack, roomsChanged, homeArrivals);
	// What the sidebar asked of the Rooms page: Archived open at a room. The page clears it once done.
	const [archivedFocus, setArchivedFocus] = useState<PersistentAgentId | null>(null);
	// Create a room, from the Rooms page's card or the sidebar's + New room, on any screen.
	// The Create a room dialog open now, if any: each opening is its own, so a late answer is matched to the dialog that asked.
	const [createDialog, setCreateDialog] = useState<CreateDialog | null>(null);
	// Room settings asked for from a row of the sidebar, for a room that isn't the open one.
	const [listSettingsRoom, setListSettingsRoom] = useState<PersistentAgentId | null>(null);
	const listSettingsPane = useRef<SettingsPane | undefined>(undefined);
	/** The room whose settings What rooms may do opened in its place: closed, they lead back to it. */
	const fromMayDoList = useRef<PersistentAgentId | null>(null);
	const openMayDoFromList = (roomId: PersistentAgentId): void => {
		void refreshPersistentAgentStatus();
		void readRoomSettingsAhead(roomId).then(() => {
			fromMayDoList.current = roomId;
			setSettingsOverlay(null);
			// The room at hand has its own window, which tells its chat what was changed.
			if (roomId === persistentChatRef.current?.agentId && view === "chat" && !inLinkedRoom) { setRoomSettingsPane("may-do"); setRoomSettingsOpen(true); } else setListSettingsRoom(roomId);
		});
	};
	const backToMayDoList = (): void => {
		const room = fromMayDoList.current;
		fromMayDoList.current = null;
		if (room) setSettingsOverlay({ section: "rooms-may-do", mobileNav: false, backFrom: room });
	};
	const openCreateDialog = () => setCreateDialog({ askedAtMove: null });
	const createFromIdea = ({ name, job, look }: RoomIdea) => setCreateDialog({ askedAtMove: null, startName: name, startJob: job, startLook: look });
	// The first run asks for its room from the page: it counts as one dialog that is always open.
	const firstRunAsk = useRef<CreateDialog>({ askedAtMove: null });
	const firstJobLater = useFirstJobLater();
	// The first room is on its way: the first run stays until the room shows, so All rooms never flashes between them.
	const [firstRoomOpening, setFirstRoomOpening] = useState(false);
	const ALL_ROOMS_ADDRESS = appRouteHash({ screen: "home" });
	// The address the page was loaded on, or one followed before the first room list came, opened once the rooms are known.
	// "start": it names no page, and whether that is All rooms only the list says (open-start.ts).
	const routeOnLoadRef = useRef<AppRoute | "start" | null>(parseAppRouteHash(window.location.hash) ?? "start");
	// Until a room's address has opened that room, Home is not shown for a moment on the way: the room's id while it opens.
	const [openingRoomFromAddress, setOpeningRoomFromAddress] = useState<string | null>(() => routeOnLoadRef.current !== "start" && routeOnLoadRef.current?.screen === "room" ? routeOnLoadRef.current.agentId : null);
	useEffect(() => {
		if (!openingRoomFromAddress) return;
		// All rooms after 5 s without the room list. A room that is on its way over a slow line keeps saying so instead: its opening ends this itself.
		let until = performance.now() + 60_000;
		const giveUp = window.setInterval(() => { if (document.hidden) until = performance.now() + 60_000; else if (routeOnLoadRef.current || performance.now() > until) setOpeningRoomFromAddress(null); }, 5_000);
		return () => window.clearInterval(giveUp);
	}, [openingRoomFromAddress]);
	// Each entry the app makes carries its place in the history (appIndex). Set by Back or Forward: the address shown
	// then and the place it came from. The address already moved: a screen that went elsewhere, or found nothing
	// there (a room that is gone), is written over it; a screen that stayed (a Leave confirm) goes back to where
	// it was, every entry kept.
	const historyIndexRef = useRef<number>(typeof window.history.state?.appIndex === "number" ? window.history.state.appIndex : 0);
	const fromHistoryRef = useRef<{ shown: string; index: number } | null>(null);
	// A move from inside a room to another room, by the room it goes to: from the click until that room shows or the move
	// settles, that room's frame shows (`passingFrame`), as the leading tools switch a conversation in place; the leave still ends
	// before the opening starts. `view` stays as the leave and the opening set it, so a refused leave shows the room
	// again and an opening that fails lands on Home with its sentence.
	// `from`: the room being left, covered by the frame until its leave has ended (`left`). `linked`: the room's linked
	// conversation (a shared room's private side), whose own id the opening learns.
	/** A place pressed on a phone while its room still opens: marked at once, and gone to when the room is there. */
	const [placeAhead, setPlaceAhead] = useState<{ agentId: PersistentAgentId; since: number; place: "chat" | RoomPanelTab } | null>(null);
	const placeAheadRef = useRef(placeAhead);
	placeAheadRef.current = placeAhead;
	const [passingTo, setPassingTo] = useState<{ agentId: PersistentAgentId; linked: boolean; name: string; since: number; from: PersistentAgentId | null; left: boolean; panelStands: boolean; pageLeft: (() => () => void) | null } | null>(null);
	/** The room last gone to, and whether the panel stood open in the one left: it stays as it stands (useRoomPanel). */
	const panelStandsFor = useRef<{ agentId: PersistentAgentId; stands: boolean } | null>(null);
	/** Where a room's parked words are kept: by the room's own id, or by its linked conversation's once that is known.
	 *  The ref, so the first render's copy the page-hide listener holds knows it too. */
	const draftRoomOf = (agentId: PersistentAgentId, linked: boolean): PersistentAgentId | null => {
		const known = linkedRoomRef.current;
		return !linked ? agentId : known?.roomId === agentId ? known.status.id : null;
	};
	useSendLeft({ may: phoneApp && connected && !sendsWait, left: leftWords(), open: passingTo?.agentId ?? persistentChat?.agentId ?? null, taken: takeBackLeft });
	const ways = useWaysOn({
		chat: persistentChat, outgoing, takesNow: connected && !catchingUp && !persistentRoomInFlight && turnLink === "live" && roomTakesMessageNow(), switching: modelChangePending, send: (id) => queuedActionRef.current("send", id),
		has: { providers: modelStatus?.providers, auth: authStatus, profiles: aiProfileStatus }, stopped: stoppedProvider, signsIn: stopped.signsIn,
		may: clientContext.sharedServer !== true && !onlyLooks, mayChoose: choosesModel, remote: clientContext.remote, say: (words) => setBoxNotice((was) => ({ key: (was?.key ?? 0) + 1, words })), nameOf: (lock) => modelDisplayName(lock) || "the room's AI", pick: pickConversationModel,
	});
	// A task on Home, on Scheduled or in its room goes on from there (task-ways.ts).
	const afterSignInRef = useRef<(() => void) | null>(null);
	const taskWaysMay = clientContext.sharedServer !== true && !onlyLooks;
	useEffect(() => {
		setTaskWays(taskWaysMay ? {
			other: (ai) => otherAiFor(ai, ai.key ? "signed-out" : ai.cause, { providers: modelStatus?.providers, auth: authStatus, profiles: aiProfileStatus }),
			use: async (roomId, ai, to) => {
				const conversationId = roomStatusOf(roomId)?.activeThread?.threadId;
				if (!conversationId) throw new Error("Open the room to choose another AI.");
				await switchConversationModel(roomId, conversationId, to.lock);
				if (to.sameCompany) void defaultGoesAlong({ provider: ai.provider, model: ai.model }, to.lock);
				else ways.wentOn({ conversation: conversationId, from: { provider: ai.provider, model: ai.model }, name: modelDisplayName({ provider: ai.provider, model: ai.model, modelLabel: ai.label }) || ai.model, to: to.lock, toName: to.name, ...mayAskAgain(ai.cause, ai.quotaWay) });
				void refreshPersistentAgentStatus();
			},
			signIn: (provider, then) => { openSignIn(provider, true); afterSignInRef.current = then; },
		} : null);
	});
	useSendLeft({ may: !phoneApp && !noConnection, left: ways.elsewhere, open: passingTo?.agentId ?? persistentChat?.agentId ?? null, taken: ways.taken });
	// Each move toward a room: the frame's box takes the keys again, also when the press was on the room it already goes to.
	const [frameAsked, setFrameAsked] = useState(0);
	/** The room's panel will stand open on its memory. */
	const opensOn = (agentId: PersistentAgentId, tab: RoomPanelTab): boolean => roomPanelWillOpen((passingTo?.panelStands ?? rightPaneRef.current !== null) || panelHasUse(roomStatusOf(agentId)) === true) && !sideStands(agentId) && readRoomPanelTab(agentId) === tab;
	const opensOnMemory = (agentId: PersistentAgentId): boolean => opensOn(agentId, "memory");
	/** Nothing but the room itself is whole: the frame would show less, and then change. */
	const ONLY_THE_ROOM: PageParts = { now: () => false, on: () => () => {} };
	/** Files not seen yet come only with the room, which takes this long on a busy computer. */
	const FILES_WITHIN_MS = 1_000;
	/** How long a chat waits for the notes beside it, so that both change at once. */
	const PANEL_WITHIN_MS = 200;
	/** A short newest part waits longer for the one before it, which would push it down: that its chat is on its way is said meanwhile. */
	const BEFORE_WITHIN_MS = 1_500;
	/** What a room's frame still waits for: its messages, which come with its notes (readRoomAhead), or the notes alone where the messages are here. */
	const partsOf = (status: PersistentAgentStatus): PageParts => {
		const { id, runtime, lastMessage, notes } = status;
		const messages = () => keptRoomFor(roomStatusOf(id), justLeft(id)) !== null;
		if (runtime.activeThreadId && lastMessage && !messages()) return { now: messages, on: onKeptChange };
		return {
			now: () => (!opensOnMemory(id) || notes === 0 || notesKept(id) !== undefined) && !asksForFolder(status),
			on: (hear) => { const stops = [onNotesKept(hear), onKeptChange(hear)]; return () => stops.forEach((stop) => stop()); },
			within: PANEL_WITHIN_MS,
		};
	};
	/**
	 * The room says something this page hasn't got: it writes, or an answer came. Its last messages would stand at their end
	 * and jump to where the answer begins as the room comes, so nothing but the room itself ends the picture of what is left.
	 */
	const saysMore = ({ id, activeThread, unseenLandedAnswer }: PersistentAgentStatus): boolean => {
		const said = keptRoom(id)?.parts.at(-1)?.items.filter((item) => item.kind === "user" || item.kind === "assistant").at(-1);
		return activeThread?.inFlight === true || unseenLandedAnswer !== undefined || said?.kind === "user";
	};
	/** Its Files haven't been seen yet: the frame has no picture of them, only the room itself. */
	const filesToCome = (agentId: PersistentAgentId): boolean => opensOn(agentId, "files") && ownPanelPicture(agentId, "files") === null;
	/** An empty room offers a folder where it has none, and this page doesn't know yet. */
	const asksForFolder = ({ id, lastMessage }: PersistentAgentStatus): boolean => computerOnlyControls && !viewOnly && !lastMessage && folderKept(id) === undefined;
	const [, setFolderReads] = useState(0);
	/** A move toward a room starts, from a room or a page: that room's frame shows from the press; the same room asked again
	 *  keeps its pass and the frame's box as it is. */
	const passTo = (agentId: PersistentAgentId, name: string, leaving: boolean, linked = false): void => {
		const from = leaving ? persistentChatRef.current?.agentId ?? null : null;
		setFrameAsked((count) => count + 1);
		// The frame's box takes the keys as it shows. They leave the row pressed now: taken out of the page with them in it,
		// the sidebar has the browser work the whole room left behind out once more, before it can be put away.
		const pressed = document.activeElement;
		if (!isTouchScreen() && pressed instanceof HTMLElement && pressed.closest(".sidebar")) pressed.blur();
		// A second press while the first room still opens finds no panel of a room: what the first one found holds.
		const panelStands = passingTo ? passingTo.panelStands : from !== null && rightPaneRef.current !== null;
		panelStandsFor.current = { agentId, stands: panelStands };
		const to = linked ? undefined : roomStatusOf(agentId);
		const pageLeft = passingTo || phoneWidth ? null
			: !lastRoomPicture() && !leaving ? pictureOfLeft(document.querySelector(".landing-shell > .landing"))
			: to ? pictureOfLeft(leaving ? workbenchRef.current : document.querySelector(".landing-shell > .landing"), filesToCome(agentId) ? { ...ONLY_THE_ROOM, within: FILES_WITHIN_MS } : saysMore(to) ? ONLY_THE_ROOM : partsOf(to))
			: null;
		setPassingTo((passing) => {
			if (passing && passing.agentId === agentId && passing.linked === linked) return passing;
			return { agentId, linked, name, since: performance.now(), from: passing?.from ?? from, left: passing?.left ?? false, panelStands, pageLeft };
		});
	};
	// What the person typed in a frame's box, by the room it is for, until that room takes it: the frame's box takes the
	// keys from the click, so nothing typed after the press is lost. `base`: the words the box started with. `shownChat`:
	// the room shown when the typing began, so a room that binds anew is told from one that stayed.
	type FrameDraft = { to: PersistentAgentId; linked: boolean; base: string; words: string; shownChat: PersistentChatConfig };
	const frameDraftsRef = useRef(new Map<string, FrameDraft>());
	const frameDraftKey = (agentId: PersistentAgentId, linked: boolean): string => `${linked ? "linked" : "room"}:${agentId}`;
	/** What was typed in a frame's box, as its room's parked words: the newest typing for that room, an emptied box
	 *  included. A private side whose own id is not known yet keeps them on this page only, and false says so. */
	function parkFrameWords(drafts: Map<string, RoomDraft>): boolean {
		let placed = true;
		for (const typed of frameDraftsRef.current.values()) {
			const room = draftRoomOf(typed.to, typed.linked);
			if (!room) {
				if (boxHolds({ ...EMPTY_BOX, text: typed.words })) placed = false;
				continue;
			}
			const parked = drafts.get(room);
			const box = { ...(parked?.box ?? EMPTY_BOX), text: typed.words };
			if (boxHolds(box)) drafts.set(room, { box, conversationId: parked?.conversationId ?? null });
			else drafts.delete(room);
		}
		return placed;
	}
	/** What a room's box holds unsent, as the lists say it. Left while the room was still opening, the words are with its frame. */
	const unsentIn = (roomId: PersistentAgentId): string => (frameDraftsRef.current.get(frameDraftKey(roomId, false))?.words ?? roomDraftsRef.current.get(roomId)?.box.text ?? "");
	/** A room's unsent words go: its parked draft and what was typed in a frame for its box. A Forget or a Discard
	 *  (`conversation`) takes only those, never what waits for the room's private side, a conversation of its own; a
	 *  room that went (`room`) takes its private side's too, and what Home showed for it. */
	function dropRoomWords(agentId: PersistentAgentId, what: "conversation" | "room"): void {
		dropHeldOf(agentId);
		dropKeptRoom(agentId);
		roomDraftsRef.current.delete(agentId);
		if (heldDraftRef.current?.agentId === agentId) heldDraftRef.current = null;
		if (what === "room") {
			homeWordsRef.current.delete(agentId);
			forgetHomeRoom(agentId);
			// The files put in its box too: a new room at the same address would send them, or another file of that name.
			changeStaged(agentId, (files) => { releaseStaged(files); return []; });
			stagedAwayRef.current.delete(agentId);
		}
		for (const [key, typed] of frameDraftsRef.current) if (draftRoomOf(typed.to, typed.linked) === agentId || (what === "room" && typed.to === agentId)) frameDraftsRef.current.delete(key);
	}
	/** An archived room leaves the lists and Home; its unsent words wait for its restore, and go when it is deleted. */
	function putRoomAway(agentId: PersistentAgentId): void {
		dropKeptRoom(agentId);
		forgetHomeRoom(agentId);
	}
	/** An archived room's Delete forever is on its way: the words the page holds for the room now go once it is gone, and
	 *  nothing put there after, for a new room made at its address before the answer came. */
	function roomWordsToDrop(agentId: PersistentAgentId): () => void {
		const draft = roomDraftsRef.current.get(agentId), held = heldDraftRef.current, home = homeWordsRef.current.get(agentId);
		const frames = new Map(frameDraftsRef.current);
		return () => {
			if (roomDraftsRef.current.get(agentId) === draft) roomDraftsRef.current.delete(agentId);
			if (held?.agentId === agentId && heldDraftRef.current === held) heldDraftRef.current = null;
			if (homeWordsRef.current.get(agentId) === home) homeWordsRef.current.delete(agentId);
			for (const [key, typed] of frames) if (frameDraftsRef.current.get(key) === typed && (draftRoomOf(typed.to, typed.linked) === agentId || typed.to === agentId)) frameDraftsRef.current.delete(key);
			forgetHomeRoom(agentId);
		};
	}
	/** The words a room's frame's box starts with: what was typed in its frame before, else the room's own box while it is
	 *  the room being left, else its parked words, with Home's words as its open will put them. */
	const frameStart = (agentId: PersistentAgentId, linked: boolean): string => {
		const typed = frameDraftsRef.current.get(frameDraftKey(agentId, linked));
		if (typed) return typed.words;
		const draftRoom = draftRoomOf(agentId, linked);
		if (!draftRoom) return "";
		if (draftRoom === persistentChatRef.current?.agentId && textareaRef.current) return currentBox().text;
		// On a shared server another page may have pressed Forget on the conversation these words were typed in, which the
		// opening asks (parkedDraftForgotten): the frame doesn't show them while the list names another one.
		const parkedIn = roomDraftsRef.current.get(draftRoom)?.conversationId;
		if (clientContext.sharedServer && parkedIn && roomStatusOf(draftRoom)?.runtime.activeThreadId !== parkedIn) return "";
		return homeLanding(draftRoom).box.text;
	};
	// The room left stays drawn behind the frame until its leave has ended.
	const covering = !!passingTo && passingTo.from !== null && !passingTo.left && persistentChat?.agentId === passingTo.from;
	// Each room typed for in a frame takes the words once it shows, not covered, however it opens (the pass, a later
	// press, an address, Try again): in its box, in place of the words the box started with, after any others the
	// opening put there. Until then they wait here, never in the room's parked draft, which an opening may already
	// have read; a refused leave's room, one that can't open, a private side never reached keep them for their next
	// opening.
	useLayoutEffect(() => {
		if (passingTo && passingTo.from !== null && !passingTo.left && persistentChat === null) setPassingTo({ ...passingTo, left: true });
		if (view !== "chat" || !persistentChat || covering) return;
		for (const [key, typed] of frameDraftsRef.current) {
			if (draftRoomOf(typed.to, typed.linked) !== persistentChat.agentId) continue;
			frameDraftsRef.current.delete(key);
			// A room that stayed (its leave refused) shows the words its frame started from; one that binds anew, what
			// its opening put in the box. An opening that put nothing where the frame showed words dropped them (another
			// page's Forget): only what was typed after them goes in.
			const got = persistentChat === typed.shownChat ? typed.base : composerPrefill.text;
			const words = !got.trim() && typed.base.trim() && persistentChat !== typed.shownChat && typed.words.startsWith(typed.base) ? typed.words.slice(typed.base.length) : typed.words;
			// The person's own words, typed in the frame, put back as their draft, as a reopen puts back a parked one.
			const draft = { ...composerPrefill, text: !got.trim() || got === typed.base ? words : `${got}\n${words}` };
			setComposerPrefill(draft);
			setComposerResetNonce((value) => value + 1);
		}
	}, [view, persistentChat, passingTo, linkedRoom]);
	const nothingThereRef = useRef(false);
	// Where a Back the screen refused went: a Leave right after lands there, as Back would have, adding no entry.
	const refusedBackRef = useRef<{ hash: string; index: number } | null>(null);
	const shownHashRef = useRef(shownHash);
	shownHashRef.current = shownHash;
	const entryState = (index: number) => ({ ...(window.history.state ?? {}), appIndex: index });
	const [routeSettled, setRouteSettled] = useState(0);
	// An arrival at All rooms: the address comes to it, not on a pass, or a pass ends there (the room could not open).
	const hashBeforeRef = useRef(shownHash);
	const passHeldHomeRef = useRef(false);
	useEffect(() => {
		const moved = hashBeforeRef.current !== shownHash;
		hashBeforeRef.current = shownHash;
		if (shownHash !== ALL_ROOMS_ADDRESS) {
			passHeldHomeRef.current = false;
			return;
		}
		if (passingHomeRef.current) {
			if (moved) passHeldHomeRef.current = true;
			return;
		}
		if (!moved && !passHeldHomeRef.current) return;
		passHeldHomeRef.current = false;
		setHomeArrivals((count) => count + 1);
	}, [shownHash, routeSettled]);
	// With the drawing, not after it: a move begun in between was taken for this screen's own arrival and lost, and the
	// person stood at All rooms.
	const hashDrawnRef = useRef<string | null>(null);
	useLayoutEffect(() => {
		const newScreen = hashDrawnRef.current !== shownHash;
		hashDrawnRef.current = shownHash;
		if (routeOnLoadRef.current) {
			if (shownHash === ALL_ROOMS_ADDRESS) return;
			routeOnLoadRef.current = null;
		}
		if (passingHomeRef.current && shownHash === ALL_ROOMS_ADDRESS) return;
		if (window.location.hash === shownHash) {
			fromHistoryRef.current = null;
			nothingThereRef.current = false;
			return;
		}
		// The person went to a screen while a move was on its way past Home: theirs is the later move, with an entry of its
		// own, and no frame of the room the move went to stays.
		if (passingHomeRef.current) {
			// The same screen drawn once more, as the opening before this move settles: Back pressed the moment a room opened.
			if (!newScreen) return;
			passingHomeRef.current = false;
			endPass();
			connectHome();
			addressMovesRef.current += 1;
			fromHistoryRef.current = null;
			nothingThereRef.current = false;
		}
		const popped = fromHistoryRef.current;
		if (popped !== null) {
			// Back or Forward pressed the moment a room opened: its move is still on its way, and what draws here is the
			// opening before it settling. Taken for a move the room refused, the person's next Back went one place too far.
			if (!newScreen && settledMoveRef.current !== addressMovesRef.current) return;
			const stayed = popped.shown === shownHash && !nothingThereRef.current;
			const back = popped.index - historyIndexRef.current;
			fromHistoryRef.current = null;
			nothingThereRef.current = false;
			if (stayed && back !== 0) {
				refusedBackRef.current = { hash: window.location.hash || "#/", index: historyIndexRef.current };
				goWithoutRoute(back, popped.index);
			} else {
				window.history.replaceState(entryState(historyIndexRef.current), "", shownHash);
			}
			return;
		}
		const refused = refusedBackRef.current;
		refusedBackRef.current = null;
		if (refused?.hash === shownHash) {
			goWithoutRoute(refused.index - historyIndexRef.current, refused.index);
			return;
		}
		historyIndexRef.current += 1;
		window.history.pushState(entryState(historyIndexRef.current), "", shownHash);
	}, [shownHash, routeSettled]);
	/** Moves `by` entries to the one at `index`, whose screen is already shown: its popstate is not a route. */
	function goWithoutRoute(by: number, index: number): void {
		appMoves.now = true;
		// Never left on: a return that never arrives must not swallow the person's next Back.
		window.setTimeout(() => { appMoves.now = false; }, 1_000);
		historyIndexRef.current = index;
		window.history.go(by);
	}
	// Words written on Home into one room: parked for it until an open puts them in its box (openingBox), and sent once
	// the room this move opens can take them. A room that fails to open, or a later move, leaves them parked.
	const writeToRoom: HomeRoomsValue["write"] = (agentId, words, send) => {
		void followRoute({ screen: "room", agentId });
		parkHomeWords(agentId, words, send);
	};
	// A new room's first job, from the press until it is sent: it stands in the chat as sent, not in the box of a page that goes.
	const [firstWords, setFirstWords] = useState<{ agentId: PersistentAgentId; words: string; at: number } | null>(null);
	useEffect(() => {
		if (!firstWords) return;
		// A room that takes long to open, and one the person types in, show the box as it is.
		const show = () => setFirstWords(null);
		const late = window.setTimeout(show, FIRST_WORDS_WAIT_MS);
		window.addEventListener("beforeinput", show, true);
		return () => { window.clearTimeout(late); window.removeEventListener("beforeinput", show, true); };
	}, [firstWords]);
	/** A message begun in another window of the desktop app goes on in this one's box, after what stands there. */
	function landBegun(agentId: PersistentAgentId, { box, files }: BegunMessage): void {
		const together = (has: BoxDraft): BoxDraft => (boxHolds(has) ? { ...has, text: [has.text, box.text].filter((words) => words.trim()).join("\n\n"), quotes: joinQuotes(has.quotes, box.quotes), ...placeOfBoth(has, box) } : box);
		// In the box at once: the room may be left on the next line, and leaving reads what the box holds.
		if (persistentChatRef.current?.agentId === agentId && textareaRef.current) flushSync(() => putInBox(together(currentBox())));
		else {
			const parked = roomDraftsRef.current.get(agentId);
			roomDraftsRef.current.set(agentId, { box: together(parked?.box ?? EMPTY_BOX), conversationId: parked?.conversationId ?? null });
		}
		if (files.length === 0) return;
		const pictures = files.map((file) => (STAGED_IMAGE_EXTENSIONS.has(file.extension) ? { ...file, previewUrl: roomFileUrl(agentId, file.name) } : file));
		changeStaged(agentId, (staged) => [...staged, ...pictures]);
	}
	/** What was begun in a room's box here, its files that are up too. The box is empty then: it goes on in another window. */
	function takeBegun(agentId: PersistentAgentId): BegunMessage | null {
		const open = persistentChatRef.current?.agentId === agentId && !!textareaRef.current;
		const box = open ? currentBox() : roomDraftsRef.current.get(agentId)?.box ?? EMPTY_BOX;
		const files = (open ? stagedAttachmentsRef.current : stagedAwayRef.current.get(agentId) ?? []).filter((entry) => entry.status === "ready" && entry.name);
		if (!boxHolds(box) && files.length === 0) return null;
		if (open) putInBox(EMPTY_BOX);
		else if (roomDraftsRef.current.delete(agentId)) setBoxesParked((times) => times + 1);
		if (files.length > 0) {
			releaseStaged(files);
			changeStaged(agentId, (staged) => staged.filter((entry) => !files.includes(entry)));
		}
		return { box, files };
	}
	function putInBox(box: BoxDraft): void {
		setComposerPrefill(box);
		setComposerResetNonce((value) => value + 1);
	}
	// The desktop app: its icon's menu asks this page for the rooms, and a question from its small window is sent here as
	// words written on Home are, on the open this page's own address makes.
	const smallWindow = inSmallWindow();
	useShellMenu(backgroundReadyRooms, {
		open: (roomId, unsent, files) => { if (files?.length) putFilesInBox(roomId, files); if (unsent) writeToRoom(roomId, unsent, false); else void followRoute({ screen: "room", agentId: roomId }); },
		back: (roomId, words) => {
			const begun = readBegun(words);
			if (begun) landBegun(begun.room ?? roomId, begun);
			void followRoute({ screen: "room", agentId: roomId });
		},
		allRooms: () => void followRoute({ screen: "home" }),
		settings: () => openSettings(),
		looked: refreshIfNews,
	});
	const askedRef = useRef<Asked | null>(null);
	const putFilesInBox = (roomId: string, files: readonly AskedFile[]) => changeStaged(roomId, (staged) => [...staged, ...files.map((file) => ({ ...file, stageId: nid(), status: "ready" as const }))]);
	const smallWindowRef = useRef(routeOnLoadRef.current !== "start" && routeOnLoadRef.current?.screen === "room" ? routeOnLoadRef.current.agentId : null);
	// Before the rooms are read, which opens the one in the address.
	useEffect(() => {
		const asked = askedRef.current = smallWindow ? takeAsked() : null;
		if (!asked) return;
		if (asked.files) putFilesInBox(asked.roomId, asked.files);
		if (asked.call) return;
		parkHomeWords(asked.roomId, asked.words, true);
		setFirstWords({ agentId: asked.roomId, words: asked.words, at: Date.now() });
	}, []);
	// Asked aloud: the room is called as soon as it is there, and what was pointed at goes with the first words said.
	useEffect(() => {
		const asked = askedRef.current;
		if (!asked?.call || persistentChat?.agentId !== asked.roomId || (asked.files && stagedAttachments.length === 0) || catchingUpRef.current || turnLink !== "live") return;
		askedRef.current = null;
		voice.call();
	}, [persistentChat, connected, catchingUp, turnLink, stagedAttachments]);
	// A room in a window of its own is that small window kept: the same chat alone, with the window's own buttons.
	const roomWindow = inRoomWindow();
	useSmallWindow(smallWindow && !roomWindow);
	useRoomWindow(roomWindow);
	useRoomInSight(persistentChat?.agentId ?? null);
	useBegunMessages({ take: takeBegun, land: landBegun }, roomWindow && persistentChat && !catchingUp && turnLink === "live" ? persistentChat.agentId : null);
	// The small window is one room's chat. Where that can't open, or closes, the app's own window says why, with the words that never went.
	const smallWindowRoom = smallWindow && !openingRoomFromAddress ? persistentChat?.agentId ?? "" : null;
	useEffect(() => {
		if (smallWindowRoom !== "") return;
		const away = window.setTimeout(() => roomWindow ? shell()?.rooms.backToApp(smallWindowRef.current) : shell()?.ask.openInApp(smallWindowRef.current, askedRef.current?.words, JSON.stringify(askedRef.current?.files ?? [])), 0);
		return () => window.clearTimeout(away);
	}, [smallWindowRoom]);
	useEffect(() => {
		const written = sendFromHomeRef.current;
		// The refs: the room's own socket has replaced the one before it, which the states of this render may still describe.
		if (!written || persistentChat?.agentId !== written.agentId || (askedRef.current?.files && stagedAttachments.length === 0) || catchingUpRef.current || turnLink !== "live" || wsRef.current?.readyState !== WebSocket.OPEN) return;
		sendFromHomeRef.current = null;
		setFirstWords(null);
		if (written.move !== addressMovesRef.current || currentBox().text !== written.box || !sendFromBox(written.words, false)) return;
		askedRef.current = null;
		// Enter on Home's words while the room opened: they have gone now.
		dropHeldOf(written.agentId);
		// The person's own draft in that box, put back once the words from Home have gone.
		const { draft } = written;
		if (heldDraftRef.current?.agentId === written.agentId) heldDraftRef.current = null;
		setComposerPrefill(draft);
		setComposerResetNonce((value) => value + 1);
	}, [persistentChat, connected, catchingUp, turnLink, stagedAttachments]);
	// Review memory on an overflow line: the room is left the way Home leaves it, then Maintain opens on Review for it.
	// Maintain waits for no room to be open, so Review starts once the leave has rendered.
	const reviewAfterLeaveRef = useRef<MaintainTarget | null>(null);
	async function reviewMemoryFromRoom(): Promise<void> {
		const chat = persistentChatRef.current;
		if (!chat) return;
		reviewAfterLeaveRef.current = { agentId: chat.agentId, displayName: activeDisplay || chat.agentId };
		if (!(await goHome())) reviewAfterLeaveRef.current = null;
	}
	useEffect(() => {
		const target = reviewAfterLeaveRef.current;
		if (!target || persistentChat) return;
		reviewAfterLeaveRef.current = null;
		const blocked = maintainBlockedReason(target.agentId);
		if (blocked) {
			setPersistentResumeError(blocked);
			return;
		}
		setMaintainTarget(target);
		void startPruneMemoryWorkflow(target);
	}, [persistentChat]);
	// What a phone may do is changed at the computer while the phone's page is open. The computer ends its connection as it
	// does, so each loss and each return asks again. The room it is in goes on as a page to read, and opens again with full access.
	useEffect(() => { if (clientContext.remote) void refreshRemoteClientContext(); }, [connected, clientContext.remote]);
	useEffect(() => {
		const root = document.documentElement;
		root.classList.toggle("looks-only", onlyLooks);
		const open = persistentChatRef.current;
		if (onlyLooks && open) {
			setLookingAt(open.agentId);
			void goHome();
		} else if (!onlyLooks && lookingAt) {
			const status = roomStatusOf(lookingAt);
			// The page to read stands until the room is there.
			void asMove(async (stillWanted) => { if (status) await openRoomFromAddress(status, stillWanted); if (stillWanted()) setLookingAt(null); });
		}
	}, [onlyLooks]);
	/** All rooms, or a person's only room; null while the rooms aren't read. A room open in another window is that window's. */
	const startRoute = (): AppRoute | null => {
		if (startsOnList()) return { screen: "home" };
		if (!roomListAnswered) return null;
		const [only, more] = persistentAgentStatuses.filter((status) => status.exists && !status.temporary);
		return only && !more && !roomIsBroken(only) && only.activeLock?.surface !== "web" ? { screen: "room", agentId: only.id } : { screen: "home" };
	};
	const startRouteRef = useRef(startRoute);
	startRouteRef.current = startRoute;
	const hiddenAtStart = useSyncExternalStore(watchHidden, () => document.hidden && routeOnLoadRef.current === "start");
	useEffect(() => {
		if (routeOnLoadRef.current === "start") {
			// Nobody sees it yet, as when the computer starts it by itself: a room opened now would count its new answer as read.
			const start = startRoute();
			if (!start || (hiddenAtStart && start.screen === "room")) return;
			routeOnLoadRef.current = start;
			window.history.replaceState(window.history.state, "", appRouteHash(start));
			setOpeningRoomFromAddress(start.screen === "room" ? start.agentId : null);
		}
		const route = routeOnLoadRef.current;
		if (!route || route.screen === "home") return;
		if (route.screen === "scheduled" || route.screen === "dashboard") {
			routeOnLoadRef.current = null;
			// An address the page had before becomes today's, with no entry of its own.
			window.history.replaceState(window.history.state, "", appRouteHash(route));
			setView(route.screen);
			return;
		}
		const status = roomStatusOf(route.agentId);
		if (!status) {
			if (!roomListAnswered) return;
			routeOnLoadRef.current = null;
			if (route.screen === "room") void stopIfUnlistedRoomRefused(route.agentId, addressMovesRef.current, restingRoute).finally(() => setOpeningRoomFromAddress(null));
			return;
		}
		routeOnLoadRef.current = null;
		// The opening, a linked room's lookup too, can outlast a later move: past one, it opens nothing.
		const firstMove = addressMovesRef.current;
		const stillWanted = () => addressMovesRef.current === firstMove;
		if (route.screen === "room") void (route.linked ? openLinkedRoom(status, stillWanted) : openRoomFromAddress(status, stillWanted)).finally(() => setOpeningRoomFromAddress(null));
		else if (maintainGone()) void openRoomFromAddress(status, stillWanted);
		else openMaintainChooser({ agentId: status.id, displayName: shownRoomName(status.displayName) || status.id });
	}, [persistentAgentStatuses, roomListAnswered, hiddenAtStart]);
	// Usage has a page of its own on a shared server alone. Anywhere else it is a page of Settings: loaded at its address, that opens over All rooms once the server has said which it is.
	useLayoutEffect(() => {
		if (view !== "dashboard" || !knownOnThisComputer()) return;
		window.history.replaceState(window.history.state, "", appRouteHash({ screen: "home" }));
		setView("home");
		openSettings("usage");
	}, [view, clientContext]);
	// A room opens from its address as its card opens it: a conversation waiting there is resumed. An empty
	// one a save or Forget prepared is retired for a fresh one, unless another window has the room open on it,
	// or the person is a member of the room, who can only chat: retiring it would change the room.
	const openRoomFromAddress = async (listed: PersistentAgentStatus, stillWanted?: () => boolean, /** The list was read for this very move. */ readNow = false): Promise<void> => {
		// Asked of the server's answer: an address opens its room before this page has drawn with it.
		const { remote, capability } = knownRemoteClientContext() ?? await fetchRemoteClientContext();
		if (stillWanted?.() === false) return;
		if (remote && capability !== "full") return setLookingAt(listed.id);
		// The list may be from before another device began the room's conversation. Starting one beside it would leave that one's question with nobody to answer it.
		const status = readNow || listed.runtime.activeThreadId ? listed : (await freshRoomStatus(listed.id).catch(() => undefined)) ?? listed;
		if (stillWanted?.() === false) return;
		// An empty conversation whose model can't run opens as it is, with its notice and the way to another model.
		const prepared = !!(status.activeThread?.preparedByBoundary ?? status.activeThread?.preparedByCheckpoint) && !!status.models?.conversation.effective;
		const shownElsewhere = status.activeLock?.surface === "web";
		const chatsOnly = status.sharing?.yourRole === "member";
		const waiting = (!prepared || shownElsewhere || chatsOnly) && (status.runtime.state === "standby" || status.runtime.state === "active") && !!status.runtime.activeThreadId;
		return waiting ? openPersistentAgentResume(status, stillWanted) : openPersistentAgent(status, stillWanted);
	};
	// The room under the pointer, or the one just pressed, is read before it opens (read-ahead.ts), so its messages are
	// there with its frame. Only read: opening it, and all that changes it, waits for the press and for the room left.
	const readRoomAhead = (agentId: PersistentAgentId, pressed: boolean): void => {
		const status = roomStatusOf(agentId);
		const threadId = status?.runtime.activeThreadId;
		if (!status?.exists || agentId === persistentChatRef.current?.agentId || (status.activeLock && !status.answeringDetached && !justLeft(agentId))) return;
		const readFrom = keptDrops(), signedInFrom = keptEmptied();
		// Its memory too, where its panel will open on it: the chat waits a moment for it, so that both change at once.
		const notesHere = opensOnMemory(agentId) ? Promise.all([readNotesAhead(agentId, () => fetchMemoryEntries(agentId)), readRecentAhead(agentId), readArchiveAhead(agentId)]).catch(() => undefined) : null;
		// Whether it has a folder too, and when it asks, which stand under the message box: an empty room's suggestions hang on it, and the line under an answer that asks for one.
		const folderHere = !computerOnlyControls || viewOnly || folderKept(agentId) !== undefined ? null : Promise.all([readCommands(agentId).then((commands) => {
			if (keptEmptied() !== signedInFrom) return;
			keepAhead(commandsKey(agentId), commands);
			keepFolder(agentId, workspaceHintOf(agentId, commands.folder));
			setFolderReads((count) => count + 1);
		}), readWorksIn(agentId).then((places) => {
			if (keptEmptied() !== signedInFrom) return;
			keepAhead(worksInKept(agentId), places);
			setFolderReads((count) => count + 1);
		})]).catch(() => undefined);
		// And its files, where the panel will open on them.
		const onFiles = opensOn(agentId, "files"), readFiles = () => (filesKept(agentId) ? null : listRoomFiles(agentId).then((files) => { if (keptDrops() === readFrom && !filesKept(agentId)) keepFiles(agentId, files); }).catch(() => undefined));
		const shelfHere = onFiles ? readFiles() : null;
		const foldersHere = onFiles && computerOnlyControls ? readFoldersAhead(agentId).catch(() => undefined) : null;
		if (!threadId) return;
		void readAhead(agentId, threadId, pressed, async (signal) => {
			const began = performance.now(), record = await fetchPersistentAgentThread(agentId, threadId, signal);
			const items = loadedThreadItems(record.items);
			// A newest part this short stands under the one before it.
			let before: EarlierMessages | null = null;
			const beforeHere = turnCount(items) > SHORT_PART_TURNS || clientContext.sharedServer ? null : newestEarlier(agentId, threadId, signal).then((read) => { before = read; }).catch(() => undefined);
			// Whether the files its answers made are still there stands on their chips.
			const filesHere = shelfHere ?? (items.some((item) => item.kind === "tool" || (item.kind === "user" && item.attachments?.length)) ? readFiles() : null);
			const within = (what: Promise<unknown>, ms: number) => Promise.race([what, new Promise((resolve) => setTimeout(resolve, ms))]);
			await Promise.all([
				within(Promise.all([notesHere, folderHere, foldersHere, filesHere, readTasksAhead(agentId, items), readPicturesAhead(agentId, items).catch(() => undefined)]), PANEL_WITHIN_MS),
				beforeHere && within(beforeHere, Math.max(PANEL_WITHIN_MS, began + BEFORE_WITHIN_MS - performance.now())),
			]);
			keepAsRead(status, record, readFrom, before);
			readLinesAhead(agentId, items.flatMap((item) => (item.kind === "system" && item.learned?.saveId && !item.learned.upgrade ? [item.learned.saveId] : [])));
			return record;
		})?.catch(() => undefined);
	};
	const readRoomAheadRef = useRef(readRoomAhead);
	readRoomAheadRef.current = readRoomAhead;
	useEffect(() => watchRoomLinks((agentId, pressed) => readRoomAheadRef.current(agentId, pressed), stopReadAhead), []);
	// A room's linked room (room-additions.ts) opens as a room opens from its address, found, or made if the person
	// has none yet. When it can't be, its own screen says so: opening the room in its place would put what the
	// person meant for the linked room in front of everyone. A page that gives rooms none opens the room.
	const openLinkedRoom = async (room: PersistentAgentStatus, stillWanted: () => boolean = () => true): Promise<void> => {
		const def = linkedRoomDef();
		if (!def) {
			setLinkedRoom(null);
			return openRoomFromAddress(room, stillWanted);
		}
		const linkedId = await def.find(room.id, true).catch(() => null);
		const status = linkedId ? await fetchPersistentAgentStatus(linkedId).catch(() => null) : null;
		if (!stillWanted()) return;
		if (!status) {
			setLinkedRoom(null);
			setLinkedNotOpened(room.id);
			return;
		}
		setLinkedNotOpened(null);
		setLinkedRoom({ roomId: room.id, status });
		return openRoomFromAddress(status, stillWanted);
	};
	const applyRouteRef = useRef<(route: AppRoute) => Promise<void>>(async () => {});
	// Counts Back, Forward and followed addresses, so a read can tell it was overtaken.
	const addressMovesRef = useRef(0);
	/** The last of them that has ended. */
	const settledMoveRef = useRef(0);
	// What lay behind Settings as Usage was opened from it: the way back leads there, with Settings over it as before.
	const usageFromRef = useRef<AppRoute | null>(null);
	const backFromUsage = (): void => {
		const from = usageFromRef.current;
		usageFromRef.current = null;
		void (from ? followRoute(from) : Promise.resolve()).then(() => openSettingsRef.current());
	};
	/** A move to `route` (Back, Forward, a sidebar row or link) that, once settled, lets the address follow the screen, also when the opening failed. Refs and a state setter only, so the first render's copy serves the history listener. */
	function followRoute(route: AppRoute | null): Promise<void> {
		// An address that names no page, Home's before 0.18 among them.
		route ??= startRouteRef.current() ?? { screen: "home" };
		// A room's own window shows that room alone: another one, chosen in the search there, opens in the app's own window.
		if (inRoomWindow() && route.screen === "room" && !route.linked && smallWindowRef.current && route.agentId !== smallWindowRef.current) return Promise.resolve(backIntoApp(smallWindowRef.current, route.agentId));
		// Usage opens in Settings over the screen there is, whose address comes back.
		if (route.screen === "dashboard" && knownOnThisComputer()) {
			openSettingsRef.current("usage");
			// All rooms, still held as the page's first address, would keep Usage's in its place.
			const first = routeOnLoadRef.current;
			if (first && first !== "start" && first.screen === "home") routeOnLoadRef.current = null;
			setRouteSettled((count) => count + 1);
			return Promise.resolve();
		}
		const move = applyRouteRef.current(route);
		const thisMove = addressMovesRef.current;
		return move.finally(() => settleMove(thisMove));
	}
	// A link in an answer to a place of the app (guide-places.ts), pressed.
	const openPlaceRef = useRef<(place: GuidePlace) => void>(() => {});
	openPlaceRef.current = (place) => {
		const [where, page] = place.split("/") as [string, string | undefined];
		if (where === "settings") openSettings(page as SettingsSection);
		else if (where === "room-settings") openRoomSettings(page === "may-do" && clientContext.sharedServer ? undefined : page as SettingsPane);
		else if (where === "room") { choosePanelTab(page === "workspace" ? "computer" : page as RoomPanelTab); setRightPane({ kind: "attachments" }); }
		else void followRoute({ screen: ({ rooms: "home", scheduled: "scheduled", usage: "dashboard" } as const)[place as "rooms" | "scheduled" | "usage"] });
	};
	useEffect(() => setGuidePlaceOpener((place) => openPlaceRef.current(place)), []);
	function endPass(): void {
		setPassingTo(null);
		setFrameWaits(null);
	}
	/** No room open at the end of a move: the page makes the connection of its own that the move left out. */
	function connectHome(): void {
		if (!persistentChatRef.current && wsRef.current === null) setSessionVersion((v) => v + 1);
	}
	/** The end of move `thisMove`: the address may follow the screen again. An older move settling says nothing of the newer one still running. */
	function settleMove(thisMove: number): void {
		if (addressMovesRef.current !== thisMove) return;
		settledMoveRef.current = thisMove;
		passingHomeRef.current = false;
		// A room that waits for the connection keeps its frame until it opens, or the person goes elsewhere.
		if (waitingMoveRef.current !== thisMove) endPass();
		setRouteSettled((count) => count + 1);
		connectHome();
	}
	/**
	 * A room the person opens other than by its address (a card's Enter or Resume, Memory's link, a toast's Open, a
	 * room just made) is a move as an address is: a later move overtakes it, so a slow opening never takes the screen
	 * from the room the person went on to. `open` checks `stillWanted` before it changes the screen.
	 */
	async function asMove(open: (stillWanted: () => boolean) => Promise<void>): Promise<void> {
		const thisMove = ++addressMovesRef.current;
		try {
			await open(() => addressMovesRef.current === thisMove);
		} finally {
			settleMove(thisMove);
		}
	}
	applyRouteRef.current = async (route: AppRoute) => {
		const thisMove = ++addressMovesRef.current;
		// The latest move wins: one that took this long to leave or open never changes the screen after a later one.
		const stillWanted = () => addressMovesRef.current === thisMove;
		setRefusedRoom(null);
		setLinkedNotOpened(null);
		setLookingAt(null);
		// An address still waiting for the rooms (below) is overtaken. One for a page waits for nothing and is left as it is.
		const waitingRoute = routeOnLoadRef.current;
		if (waitingRoute === "start" || waitingRoute?.screen === "room" || waitingRoute?.screen === "maintain") {
			routeOnLoadRef.current = null;
			setOpeningRoomFromAddress(null);
		}
		// Leaving Maintain asks what its own close asks.
		if (maintainAgentId) {
			if (route.screen === "maintain" && route.agentId === maintainAgentId) return;
			if (absorbWorkflow.target) abortAbsorbWorkflow();
			else if (reviewWorkflow.target) abortReviewWorkflow();
			else closeMaintainChooser();
			return;
		}
		const routeRoom = route.screen === "room" && route.linked ? (linkedRoom?.roomId === route.agentId ? linkedRoom.status.id : undefined) : route.screen === "room" ? route.agentId : undefined;
		if (routeRoom !== undefined && view === "chat" && persistentChat?.agentId === routeRoom && !leavingRoomRef.current) return;
		const leaving = view === "chat";
		if (route.screen === "room") passTo(route.agentId, roomFrameName(route.agentId), leaving, !!route.linked);
		else if (!leaving) endPass();
		// The next room is read while the room left is saved, never opened before that has ended. The room being left again:
		// what the server says of it changes with the leave, so it is read after.
		const besideLeave = leaving && route.screen === "room" && !route.linked && persistentChatRef.current?.agentId !== route.agentId;
		if (route.screen === "room" && !route.linked) readRoomAhead(route.agentId, true);
		const listed = besideLeave ? fetchPersistentAgentStatuses().catch(() => null) : null;
		if (leaving) {
			passingHomeRef.current = route.screen !== "home";
			if (!(await goHome())) return;
			// A pass's frame stays over the room left until it is gone, also when the person chose another screen meanwhile.
			if (route.screen !== "room" && stillWanted()) endPass();
		}
		if (!stillWanted()) return;
		if (route.screen === "room" || route.screen === "maintain") {
			// Before the page's first room list, the address waits for it as one the page was loaded on does: an
			// empty list would say the room is not there.
			if (!roomListAnswered) {
				routeOnLoadRef.current = route;
				if (route.screen === "room") setOpeningRoomFromAddress(route.agentId);
				// And on the same screen: under any other, Home too, the address was taken back and the room never opened.
				setView("home");
				return;
			}
			// Leaving changed what the list says of the room left, which a later move may be going back to.
			// A room made since the last list, as a notification's link can name, is not in it yet either.
			const statuses = leaving || !persistentAgentStatuses.some((candidate) => candidate.id === route.agentId) ? (await listed) ?? await fetchPersistentAgentStatuses().catch(() => persistentAgentStatuses) : persistentAgentStatuses;
			if (!stillWanted()) return;
			const status = statuses.find((candidate) => candidate.id === route.agentId);
			if (!status) {
				nothingThereRef.current = true;
				if (route.screen === "room") await stopIfUnlistedRoomRefused(route.agentId, thisMove, restingRoute);
				return;
			}
			if (route.screen === "room" && route.linked) await openLinkedRoom(status, stillWanted);
			else if (route.screen === "room" || maintainGone()) {
				setLinkedRoom(null);
				await openRoomFromAddress(status, stillWanted, statuses !== persistentAgentStatuses);
			} else openMaintainChooser({ agentId: status.id, displayName: shownRoomName(status.displayName) || status.id });
			return;
		}
		setView(route.screen);
	};
	useEffect(() => {
		if (typeof window.history.state?.appIndex !== "number") window.history.replaceState(entryState(historyIndexRef.current), "");
		const onPop = (event: PopStateEvent) => {
			// The return from a refused move: already where the screen is.
			if (appMoves.now) {
				appMoves.now = false;
				return;
			}
			// With Settings open, Back and Forward close it first, as Escape does (on a phone the pane goes back to the
			// list), and the page behind stays where it is. An address typed or followed has no place yet and goes on.
			const place = event.state?.appIndex;
			if (typeof place === "number" && place !== historyIndexRef.current && document.querySelector(".settings-dialog") && closeTopLayer()) {
				goWithoutRoute(historyIndexRef.current - place, historyIndexRef.current);
				return;
			}
			refusedBackRef.current = null;
			// A second Back before the first settled keeps the place the first one came from.
			fromHistoryRef.current ??= { shown: shownHashRef.current, index: historyIndexRef.current };
			// An entry the browser made itself (an address typed or followed) has no place yet: it is the next one.
			const known = typeof event.state?.appIndex === "number";
			historyIndexRef.current = known ? event.state.appIndex : historyIndexRef.current + 1;
			if (!known) window.history.replaceState(entryState(historyIndexRef.current), "");
			void followRoute(parseAppRouteHash(window.location.hash));
		};
		window.addEventListener("popstate", onPop);
		return () => window.removeEventListener("popstate", onPop);
	}, []);

	const sideOffered = view === "chat" && persistentChat !== null && !viewOnly && !inLinkedRoom && !clientContext.sharedServer;
	useAppKeys({
		...(sideOffered ? { side: () => openSideChat(markedInChat()) } : {}),
		...(viewOnly ? {} : { newRoom: () => { closeSidebarOnPhone(); openCreateDialog(); } }),
		...(view === "chat" && persistentChat && !inLinkedRoom ? { panel: () => {
			const open = rightPane;
			if (open && open.kind !== "attachments" && open.kind !== "side") return closePaneFile();
			if (open?.kind !== "attachments") {
				openSidePanel(memoryTabRoom ? readRoomPanelTab(persistentChat?.agentId) : "files");
				requestAnimationFrame(() => [...document.querySelectorAll<HTMLElement>('.room-places [aria-selected="true"], .att-head .panel-tab[aria-selected="true"]')].find((tab) => tab.getClientRects().length > 0)?.focus());
				return;
			}
			// As its own button does, but the keys go on to the message box (useKeysBackToChat): the same key opens it again.
			keepRoomPanelClosed(true, persistentChatRef.current?.agentId);
			setRightPane(null);
			setMemoryAt(null);
		} } : {}),
		uncoverChat: () => {
			if (artifactMaximized) setArtifactMaximized(false);
			if (browserFull) setBrowserFull(false);
			// Up to this width what is beside the chat lies over it.
			if (rightPane && panelCovers()) setRightPane(null);
		},
	});

	// The desktop app's menus say what is open and do what the page can (desktop/app-menu.ts).
	const menuRoom = view === "chat" && persistentChat && !inLinkedRoom ? persistentChat.agentId : null;
	useAppMenu({
		rooms: useMemo(() => roomGroups(persistentAgentStatuses.filter((status) => !roomIsBroken(status)), roomOrderShown.order ?? roomOrderShown.listed, roomOrderShown.lastUsed, false).yours.map((status) => roomRow(status, backgroundReadyRooms.has(status.id) || answerIsNew(status))), [persistentAgentStatuses, roomOrderShown, backgroundReadyRooms]),
		openRoom: menuRoom,
		place: menuRoom && rightPane?.kind === "attachments" ? panelTab : null,
		places: roomPanelTabs(clientContext),
		...(clientContext.sharedServer ? {} : { side: rightPane?.kind === "side" }),
		page: view === "home" ? "rooms" : view === "scheduled" ? "scheduled" : null,
		makesRooms: !viewOnly,
		changesRoom: !viewOnly && roomControls(currentPersistentStatus?.sharing).changes,
	}, {
		newRoom: () => { closeSidebarOnPhone(); openCreateDialog(); },
		settings: () => openSettings(),
		roomSettings: () => openRoomSettings(),
		addFiles: () => attachFileInputRef.current?.click(),
		side: () => { if (rightPane?.kind === "side") setRightPane(besideNow()); else if (sideOffered) openSideChat(markedInChat()); },
		place: (place) => { if (rightPane?.kind === "attachments" && panelTab === place) closeSidePanel(); else openSidePanel(place); },
		openRoom: (agentId) => void followRoute({ screen: "room", agentId }),
		page: (page) => void followRoute({ screen: page === "rooms" ? "home" : "scheduled" }),
	});

	const settingsChordRef = useRef<(event: KeyboardEvent) => void>(() => {});
	settingsChordRef.current = (event: KeyboardEvent) => {
		// The platform's own convention: ⌘ on a Mac, Ctrl elsewhere — matching
		// what the hints advertise.
		const chordHeld = isMacPlatform() ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
		if (!chordHeld || event.altKey) return;
		// With shift the produced key is "<" on many layouts, so the physical
		// code carries the match; plain e.key === "," keeps exotic layouts
		// where comma lives elsewhere.
		if (event.key !== "," && event.code !== "Comma") return;
		if (document.querySelector('[aria-modal="true"]')) return;
		if (event.shiftKey) {
			if (!persistentChat || !currentPersistentStatus?.exists) return;
			event.preventDefault();
			openRoomSettings();
			return;
		}
		event.preventDefault();
		openSettings();
	};
	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => settingsChordRef.current(event);
		document.addEventListener("keydown", onKeyDown);
		return () => document.removeEventListener("keydown", onKeyDown);
	}, []);
	const absorbWorkflowOpen = absorbWorkflow.step !== "closed";
	const reviewWorkflowOpen = reviewWorkflow.step !== "closed";
	// One banner per screen, and never inside a room: a room carries its own
	// reconnect affordance on the composer, which is both more specific and
	// actionable, so the two must not stack.
	// The Settings sections host the existing pages unchanged; the overlay only
	// frames them. Web search stays its own section because it already is its
	// own component; the Remote access section is absent on remote devices.
	const roomsAi: RoomsAi = {
		rooms: !settingsOverlay ? [] : persistentAgentStatuses.flatMap((status) => roomAnswersWith(status, roomNameOf(status)) ?? []),
		use: async (room, lock) => {
			await giveRoomAi(room, lock, (conversationId, model, notice) => { if (persistentChatRef.current?.conversationId === conversationId) adoptSwitchedConversationModel(conversationId, model, notice); });
			void refreshPersistentAgentStatus();
		},
	};
	const settingsOverlayNode = settingsOverlay ? (
		<RoomsAiProvider value={roomsAi}><SettingsOverlay
			key={settingsOverlay.began ?? (settingsOverlay.mobileNav ? "nav" : "section")}
			active={settingsOverlay.section}
			initialMobileNav={settingsOverlay.mobileNav}
			editAgain={editAgain}
			onSelect={(section) => { void (async () => { if (section === settingsOverlay.section || await confirmLeavingGlobalInstructions("Leave")) setSettingsOverlay((now) => ({ section, mobileNav: false, began: now?.began ?? (now?.mobileNav ? "nav" : "section") })); })(); }}
			onClose={() => { void (async () => { if (await confirmLeavingGlobalInstructions("Close")) setSettingsOverlay(null); })(); }}
			// The phone app has these in its More, beside Settings.
			foot={phoneApp ? undefined : <SettingsFoot {...(clientContext.sharedServer ? { usage: { hint: SHARED_USAGE_NAV_HOVER, onOpen: () => { void (async () => { if (!(await confirmLeavingGlobalInstructions("Close"))) return; setSettingsOverlay(null); if (view !== "dashboard") usageFromRef.current = parseAppRouteHash(window.location.hash); void followRoute({ screen: "dashboard" }); })(); } } } : {})} />}
			sections={[
				{
					id: "ai-setup",
					label: "AI models",
					content: (
						<div className="landing ai-setup-page">
							<AiProfileSwitcherSection status={aiProfileStatus} authStatus={authStatus} onRefresh={() => { void refreshAiProfileStatus(); void refreshPersistentAgentStatus(); }} onRefreshAuth={refreshAuthStatus} onSignedIn={() => { setTurnSignedOut(null); afterSignInRef.current?.(); afterSignInRef.current = null; if (aiSetupFocus?.now) { setAiSetupFocus(null); setSettingsOverlay(null); } }} focus={aiSetupFocus} serviceBack={serviceBack} more={<>{!clientContext.sharedServer && <NotesByPageRow refreshKey={(aiProfileStatus?.profiles ?? []).filter((profile) => profile.ready).map((profile) => profile.id).join()} onOpen={() => openSettings("notes-by")} />}<WebSearchPageRow onOpen={() => openSettings("web-search")} /></>} />
						</div>
					),
				},
				...(clientContext.sharedServer ? [] : [{ id: "usage" as const, label: "Usage", title: "What you've used, and what it cost", content: <div className="landing dashboard-page"><Dashboard onLeave={() => setSettingsOverlay(null)} /></div> }]),
				{
					id: "instructions",
					label: "Instructions",
					title: "Guidance every room follows before its own instructions",
					content: (
						<div className="landing ai-setup-page">
							<GlobalInstructionsSection onDirtyChange={handleGlobalInstructionsDirtyChange} registerSave={registerGlobalInstructionsSave} />
						</div>
					),
				},
				{ id: "skills", label: "Skills", title: "Know-how your rooms can use", content: <SkillsPage serviceBack={serviceBack} onConnector={(name) => { setConnectorsFocus({ name }); openSettings("connectors"); }} /> },
				{
					id: "connectors",
					label: "Connectors",
					title: "External tools your rooms can reach",
					again: () => setConnectorsList((count) => count + 1),
					content: (
						<div className="landing ai-setup-page connectors-page">
							<ConnectorsPage serviceBack={serviceBack} focus={connectorsFocus} toList={connectorsList} onOpenRoom={(agentId) => { setSettingsOverlay(null); window.location.hash = appRouteHash({ screen: "room", agentId }); }} />
						</div>
					),
				},
				...(clientContext.sharedServer ? [] : [{ id: "notes-by" as const, label: "Taking notes", content: <NotesByPage /> }]),
				{
					id: "web-search",
					label: "Web search",
					content: (
						<div className="landing ai-setup-page settings-web-search">
							<PaneHeader title="Web search" />
							<WebSearchSettingsSection />
						</div>
					),
				},
				...(clientContext.sharedServer ? [] : [{ id: "privacy" as const, label: "Privacy and data", content: <PrivacySection onOpen={openSettings} atComputer={computerOnlyControls} importRoom={roomForImport(persistentAgentStatuses)} /> }, { id: "rooms-may-do" as const, label: ROOMS_MAY_DO, content: <RoomsMayDo rooms={roomGroups(persistentAgentStatuses, roomOrderShown.order ?? roomOrderShown.listed, roomOrderShown.lastUsed, false).yours} back={settingsOverlay.backFrom} onOpen={openMayDoFromList} mayChange={computerOnlyControls} onChanged={() => { setRoomSettingsChanged((count) => count + 1); void refreshPersistentAgentStatus(); }} /> }]),
				{ id: "all-rooms-row", label: "Instructions", content: <PageRow opens="instructions" label="Instructions for all rooms" sub="Every room follows them, as well as its own." onOpen={() => openSettings("instructions")} /> },
				...(computerOnlyControls && !clientContext.sharedServer ? [{ id: "your-name" as const, label: "Your name", content: <YourNameSection /> }] : []),
				{ id: "appearance", label: "Appearance", content: <AppearancePane appearance={appearance} onSetAppearance={setAppearance} /> },
				...(clientContext.sharedServer ? [] : [{ id: "awake" as const, label: "Staying awake", content: <div className="landing ai-setup-page"><PaneHeader title="Staying awake" /><div className="settings-rows"><KeepAwakeRows /></div></div> }]),
				...(shell() ? [{ id: "menu-bar" as const, label: "Menu bar", content: <MenuBarRows /> }, { id: "updates" as const, label: "Updates", content: <UpdateRow /> }] : []),
				...(voice.available && !clientContext.remote ? [{
					id: "voice" as const,
					label: "Voice",
					title: "Dictate, or talk to a room and hear it answer",
					again: () => setVoiceFirst((count) => count + 1),
					content: <VoiceSettingsSection onTalkKeyChange={voice.setTalkKey} toFirst={voiceFirst} />,
				}] : []),
				...(phoneApp ? [{ id: "remote" as const, label: "This phone", content: <div className="landing ai-setup-page remote-access-shell"><PaneHeader title="This phone" /><RemoteAccessPage /></div> }] : []),
				...(computerOnlyControls ? [{
					id: "remote" as const,
					label: "Phone access",
					content: (
						<div className="landing ai-setup-page remote-access-shell">
							<PaneHeader title="Phone access" />
							<RemoteAccessPage />
						</div>
					),
				}] : []),
				...(computerOnlyControls && !clientContext.sharedServer ? [{ id: "copy" as const, label: "Copy and move", title: "Your rooms in one file, to keep or to take along", content: <CopySection onRoomsCame={() => void refreshPersistentAgentStatus()} onOpenRoom={(agentId) => { setSettingsOverlay(null); window.location.hash = appRouteHash({ screen: "room", agentId }); }} onOpenAccounts={() => openSettings("ai-setup")} /> }] : []),
				// Local-only like Remote access: switching restarts this computer's
				// server and rotates the sign-in token, which a remote device can
				// neither survive nor complete.
				...(computerOnlyControls ? [{
					id: "profile" as const,
					label: "Profiles",
					title: "Which exxperts data profile this computer runs",
					content: (
						<div className="landing ai-setup-page">
							<StateProfileSection />
						</div>
					),
				}] : []),
			]}
		/></RoomsAiProvider>
	) : null;
	// While the banner says the connection is lost, Home's strip does not say
	// the same outage again in its own words: a line that is only the service
	// sentence is not shown, and one that gives it as the reason shows the rest.
	// The reconnect does the same to the line itself.
	const homeError = persistentResumeError && homeLineHolds(persistentResumeError, persistentAgentStatuses) ? persistentResumeError : null;
	const homeStripLine = !showConnectionLost && !noConnection ? homeError : homeError === ROOM_OPENS_WHEN_BACK ? null : withoutServiceLine(homeError);
	// A room made from Create a room opens the way its card's Enter would, on the room's conversation model, from
	// wherever the dialog was opened; without a model that can run it is listed and waits. It is called through a
	// ref, so it reads the screen as it is when the answer comes: a dialog closed before then (another one may be
	// open), or a move made since the room was asked for, leaves the screen where the person took it. The opening is
	// a move (`asMove`): a later move overtakes it, and it passes Home without an entry there.
	// `firstJob` goes to the room as its first message once it is open; a room not opened now keeps it in its box.
	async function openCreatedRoom(created: PersistentAgentCreateResponse | null, dialog: CreateDialog, firstJob: string): Promise<void> {
		const asking = createDialog === dialog || dialog === firstRunAsk.current;
		const wanted = asking && dialog.askedAtMove === addressMovesRef.current;
		if (asking) setCreateDialog(null);
		firstJobLater.setWords("");
		void refreshPersistentAgentStatus();
		const status = created?.status;
		if (!wanted || !status) {
			if (status && firstJob) parkHomeWords(status.id, firstJob, false);
			return;
		}
		// A room whose model can't answer is refused as its door is, with the reason: never a dialog that closes on nothing.
		const answers = Boolean(status.models?.conversation.effective);
		const leaving = view === "chat";
		await asMove(async (stillWanted) => {
			if (firstJob) parkHomeWords(status.id, firstJob, answers);
			if (firstJob && answers) setFirstWords({ agentId: status.id, words: firstJob, at: Date.now() });
			passTo(status.id, roomFrameName(status.id, status), leaving);
			if (leaving) {
				passingHomeRef.current = true;
				if (!(await goHome()) || !stillWanted()) return;
			}
			await openPersistentAgent(status, stillWanted);
			// The dialog gave the keys back to the button that opened it: the new room is there to be written to.
			focusBoxOnceThere(stillWanted);
		});
	}
	/** From the finder: made and gone to at once. Where the person's name isn't known, the window that asks for it opens. */
	async function startTemporaryChat(): Promise<void> {
		const request = await temporaryChatRequest();
		if (!request) return openCreateDialog();
		try {
			const { agent } = await createPersistentAgentRoom(request);
			await followRoute({ screen: "room", agentId: agent.agentId });
			focusBoxOnceThere(() => true);
		} catch (error) {
			setPersistentResumeError(`The temporary chat could not be started: ${(error as Error).message}`);
		}
	}
	const openCreatedRoomRef = useRef(openCreatedRoom);
	openCreatedRoomRef.current = openCreatedRoom;
	const createRoomNode = createDialog ? <CreateRoomDialog startName={createDialog.startName} startJob={createDialog.startJob} startLook={createDialog.startLook} roomNames={persistentAgentStatuses.map((status) => status.displayName ?? "")} onCreate={(request) => { createDialog.askedAtMove = addressMovesRef.current; return createPersistentAgentRoom(request); }} onClose={() => setCreateDialog(null)} onCreated={(created, firstJob) => void openCreatedRoomRef.current(created, createDialog, firstJob)} /> : null;
	// The first run, drawn on the page while no room exists: connecting an AI on the person's own computer, then the
	// first job. A shared server's people, a view-only phone, and a default that can't answer keep the page's own steps.
	const aiReadiness = homeAiProfileStatus(modelStatus, aiProfileStatus);
	const claudeMoved = hasClaudeMoved(authStatus) ? { line: claudeMovedLine(clientContext.remote), ...(clientContext.remote ? {} : { onSignIn: () => openSignIn("anthropic", true) }) } : undefined;
	const closedNotice = everyAiClosed(aiProfileStatus) && !clientContext.sharedServer && <ClosedSignInsNotice away={clientContext.remote} onOpened={() => refreshSetupStatusRef.current()} onSettings={() => openSettings("ai-setup")} />;
	const noAiHere = aiReadiness === "no-model" && !clientContext.sharedServer && !viewOnly && !aiSetupLocked(clientContext);
	/** Over the message box of a room whose AI is signed out or has no key: the open one, and one still opening. */
	const signedOutNotice = (provider: string, stop: ReturnType<typeof stopOn>, chooses: boolean, other: ReturnType<typeof ways.ofNotice>, signsIn?: () => void): ConnectionStopped => ({
		line: provider === "anthropic" && claudeMoved ? claudeMoved.line : stop.line,
		...(stop.button ? { onSignIn: () => { signsIn?.(); openSignIn(provider, true); }, signInLabel: stop.button } : {}),
		...(other ?? (noAiHere ? { onChooseModel: () => openSignIn(""), chooseModelLabel: "Use another AI" } : chooses ? { onChooseModel: openModelPanel } : {})),
		failed: true,
	});
	const firstRunStep = clientContext.sharedServer || viewOnly ? null : aiReadiness === "no-model" && !aiSetupLocked(clientContext) ? "connect" : aiReadiness === "ready" ? "job" : null;
	const firstRunNode = firstRunStep && (firstRoomOpening || persistentAgentStatuses.length === 0) ? firstRunStep === "job" && firstJobLater.later ? (
		<FirstRunLater onNewRoom={() => setCreateDialog({ askedAtMove: null, startJob: firstJobLater.words() })} onAsk={() => firstJobLater.setLater(false)} />
	) : (
		<FirstRun
			step={firstRunStep}
			covered={settingsOverlay !== null}
			onConnected={async () => { await Promise.all([refreshAuthStatus(), refreshAiProfileStatus()]); }}
			onMoreWays={() => openSettings("ai-setup")}
			startJob={firstJobLater.words()}
			onWords={firstJobLater.setWords}
			onLater={() => firstJobLater.setLater(true)}
			onBringRooms={computerOnlyControls ? () => openSettings("copy") : null}
			onCreate={async (request) => {
				firstRunAsk.current.askedAtMove = addressMovesRef.current;
				setFirstRoomOpening(true);
				try {
					return await createPersistentAgentRoom(request);
				} catch (e) {
					setFirstRoomOpening(false);
					throw e;
				}
			}}
			onCreated={(created, firstJob) => void openCreatedRoomRef.current(created, firstRunAsk.current, firstJob).finally(() => setFirstRoomOpening(false))}
		/>
	) : undefined;
	// The one sidebar, drawn by each screen beside its content. Its rows and links go where their address goes, so
	// leaving a room, a refused or locked room, and Back and Forward behave as for an address. Maintain's chooser
	// closes first and then goes (`onGo`).
	const roomWays: SidebarRoomWays = {
		draftOf: unsentIn,
		openSettings: (roomId, pane) => (roomId === persistentChat?.agentId && view === "chat" ? openRoomSettings(pane) : (void readRoomSettingsAhead(roomId).then(() => { fromMayDoList.current = null; listSettingsPane.current = pane; setListSettingsRoom(roomId); }), void refreshPersistentAgentStatus())),
		end: async (roomId) => { if (await sureToEnd(roomId)) await purgePersistentAgentRoom(roomId, ""); },
		refresh: () => refreshPersistentAgentStatus(),
		purging: roomWordsToDrop,
	};
	// Copy this room, from its settings: the window stands over that room, so it is gone to first. None on a shared server or a device that only looks.
	const newRoomFrom = (status: PersistentAgentStatus) => (!status.exists || status.temporary || clientContext.sharedServer || viewOnly ? undefined : () => {
		if (status.id === persistentChatRef.current?.agentId && view === "chat") return setNewRoomDialog({ roomId: status.id });
		setListSettingsRoom(null);
		void followRoute({ screen: "room", agentId: status.id });
		newRoomOnceShown.current = { roomId: status.id, move: addressMovesRef.current };
	});
	const listSettingsStatus = listSettingsRoom ? roomStatusOf(listSettingsRoom) : null;
	const listSettingsNode = listSettingsStatus ? <RoomSettingsModal status={listSettingsStatus} mayDo={computerOnlyControls ? {} : clientContext.sharedServer ? undefined : "at-computer"} initialPane={fromMayDoList.current === listSettingsStatus.id ? "may-do" : listSettingsPane.current} onClose={() => { setListSettingsRoom(null); backToMayDoList(); }} onArchive={archivePersistentAgentRoom} onPurge={purgePersistentAgentRoom} onRefresh={refreshPersistentAgentStatus} onNewRoom={newRoomFrom(listSettingsStatus)} onMementoForget={() => dropRoomWords(listSettingsStatus.id, "conversation")} onOpenRoom={(roomId) => { setSettingsOverlay(null); void followRoute({ screen: "room", agentId: roomId }); }} /> : null;
	const sidebarPiece = useKeptPiece(), pageMark = usePageMark("page");
	const roomsSidebar = (screen: SidebarScreen, onGo: (route: AppRoute) => void = (route) => void followRoute(route)) => {
		sidebarShown = sidebarFor(screen, onGo);
		return <KeptPlace piece={sidebarPiece} />;
	};
	// Drawn once for every screen, as the last of them asked for it in this render, and moved into the one shown: going
	// from screen to screen it keeps its scroll, its focus and what is open in it, and nothing is made or read again.
	let sidebarShown: ReactNode = null;
	// `pass`: the next room's frame, kept as it is from the press until that room shows, with the room left hidden beside
	// it and then nothing.
	const withSidebar = (screen: ReactNode, pass: ReactNode = null, connectRoom: ComponentProps<typeof EverydayConnectHost>["room"] = null): ReactNode => (
		<>
			<Fragment key="pass">{pass}</Fragment>
			<Fragment key="screen">{screen}</Fragment>
			{/* The windows over any screen, in one place whatever is behind them: one opened while a room is still opening
			    keeps what is typed in it when that room takes the screen. */}
			<Fragment key="windows">
				{whatsNewNode}
				{createRoomNode}
				{listSettingsNode}
				{settingsOverlayNode}
				<EverydayConnectHost room={settingsOverlay ? null : connectRoom} />
				<MemoryImportHost />
				<DoorEditorHost rooms={persistentAgentStatuses} onSaved={refreshPersistentAgentStatus} />
				{finderNode}
				{!onlyLooks && <HomeRooms.Provider value={homeRooms((roomId) => void followRoute({ screen: "room", agentId: roomId }))}>
					<AskAllRooms place={shownHash} order={roomOrderShown} onNewRoom={createFromIdea} />
				</HomeRooms.Provider>}
				{personChanged && <PersonChangedCover kind={personChanged} onReload={reloadForNewPerson} />}
			</Fragment>
			<Fragment key="call">{voice.elsewhere}{callNotes.windows}</Fragment>
			{sidebarShown && <Fragment key="sidebar">{keptPiece(sidebarPiece, sidebarShown)}</Fragment>}
			{(!onRoomLists || pass) && (
				<RoomAsksNote
					key="asks"
					atFoot={phoneWidth && !!rightPane && !passingTo}
					onlyHeard={sidebarShown !== null && !phoneWidth && !phoneApp && !smallWindow}
					note={answerWaitNotice && answerWaitNotice.agentId !== (passingTo?.agentId ?? persistentChat?.agentId) && answerWaitNotice.agentId !== voice.callWith ? answerWaitNotice : null}
					onOpen={(agentId) => {
						showAnswerWaitNotice(null);
						leaveWayBack(persistentChat && !inLinkedRoom ? { roomId: persistentChat.agentId, name: shownRoomName(currentPersistentStatus?.displayName) || persistentChat.agentId } : null, agentId);
						void followRoute({ screen: "room", agentId });
					}}
					onClose={() => showAnswerWaitNotice(null)}
				/>
			)}
		</>
	);
	const sidebarFor = (screen: SidebarScreen, onGo: (route: AppRoute) => void) => (
		<PartBoundary what="The list of rooms" className="sidebar" drawnFrom={persistentAgentStatuses}>
		<RoomsSidebar
			screen={screen}
			statuses={withOpenRoomWords(answeredStatuses, persistentChat?.agentId, items, clearedHere?.agentId === persistentChat?.agentId ? clearedHere?.upTo : undefined)}
			backgroundReadyRooms={backgroundReadyRooms}
			openRoomRead={!passingTo && caughtUpWith === persistentChat?.agentId}
			openRoomDoes={openRoomWaits(shownItems) === "input-needed" || openRoomJobAsks ? "input-needed" : !(persistentRoomRunning || (connected && turnLink === "live" && !messagesWait && !sendsWait && !closedByFullSave && !roomMovedOn && answerFollows(outgoing))) || connectionSaid ? null : openRoomWaits(shownItems) === "yours" || roomDoesNow?.yours ? "yours" : "answering"}
			callWith={voice.callWith}
			callAsks={voice.callAsks}
			order={roomOrderShown}
			failedSave={homeRoomOrder.failedSave}
			onChooseOrder={homeRoomOrder.choose}
			onGo={onGo}
			onNewRoom={openCreateDialog}
			ways={roomWays}
			theme={theme}
			onSettings={openSettings}
		/>
		</PartBoundary>
	);
	// One What's new, on whatever page the app opens, a room included; never over the room's opening screen.
	const whatsNewNode = whatsNew && !openingRoomFromAddress && !smallWindow ? <WhatsNewDialog sections={whatsNew.sections} onClose={dismissWhatsNew} /> : null;
	const lookedAt = lookingAt ? roomStatusOf(lookingAt) : undefined;
	const finderNode = (
		<Finder
			rooms={persistentAgentStatuses}
			ready={backgroundReadyRooms}
			// A room still opening is the one on screen: its box takes words already.
			here={passingTo?.agentId ?? (view === "chat" && !inLinkedRoom ? persistentChat?.agentId ?? null : null)}
			onGo={(route) => {
				closeSidebarOnPhone();
				// The room already open, with its browser or files over the whole chat: going to the room is going to its chat.
				if (panelCovers() && route.screen === "room" && route.agentId === persistentChatRef.current?.agentId) setRightPane((pane) => (pane?.kind === "attachments" ? null : pane));
				return followRoute(route);
			}}
			archived={archivedRooms.rooms ?? NO_ARCHIVED}
			onArchived={(roomId) => { setArchivedFocus(roomId); closeSidebarOnPhone(); void followRoute({ screen: "home" }); }}
			onSettings={() => openSettings()}
			onSettingsPage={(section) => openSettings(section)}
			onTheme={setAppearance}
			onNewRoom={(startName) => setCreateDialog({ askedAtMove: null, startName })}
			{...(clientContext.sharedServer ? {} : { onTemporaryChat: () => void startTemporaryChat() })}
			onLook={(roomId) => setLookingAt(roomId)}
			onMemory={(roomId) => { if (view === "home") setMemoryHereFor(roomId); else void followRoute({ screen: "home" }).then(() => window.setTimeout(() => setMemoryHereFor(roomId))); }}
			leaveSettings={async () => { if (settingsOverlay && !(await confirmLeavingGlobalInstructions("Close"))) return false; setSettingsOverlay(null); return true; }}
		/>
	);
	const withConnectionBanner = (content: ReactNode, pass?: ReactNode): ReactNode => withSidebar(
		<>
			{sessionEnded && clientContext.sharedServer ? <SignedOutBanner /> : showConnectionLost && !phoneApp && <ConnectionLostBanner />}
			{content}
			<PhoneBar screen={restingRoute.screen} away={!!lookedAt || !!passingTo || !!openingRoomFromAddress || !!maintainAgentId} onGo={(route) => void followRoute(route)} onSettings={openSettings} appearance={appearance} onSetAppearance={setAppearance} />
		</>,
		pass,
	);
	/** What Home and All rooms draw their rooms from. */
	const homeRooms = (open: HomeRoomsValue["open"]): HomeRoomsValue => ({ statuses: answeredStatuses, ready: backgroundReadyRooms, open, write: writeToRoom, draftOf: (roomId) => unsentIn(roomId).trim(), waitsOf: (roomId) => leftFor(roomId).length });
	/** Maintain from a room's tile; where it can't open, the page says why. */
	const openMaintainOrSay = (target: MaintainTarget): void => { if (!openMaintainChooser(target)) setPersistentResumeError(maintainBlockedReason(target.agentId) ?? "Maintain is not available for this room right now."); };
	// Consult MR-3 candidate rooms for the composer @-mention popover. The list is
	// already archived-free (the server filters archived rooms); the current room
	// is excluded inside the popover logic.
	// A temporary chat knows nothing another room could ask it for.
	const mentionCandidates: MentionCandidateRoom[] = persistentAgentStatuses.filter((status) => !status.temporary).map((status) => ({
		id: status.id,
		// A room shared with this person says whose it is, in the picker and wherever the box names the room it asks.
		displayName: sharedRoomLabel(shownRoomName(status.displayName) || status.id, status.sharing),
		status: status.status,
		lastCheckpointAt: status.memoryStatus?.lastCheckpointAt ?? null,
	}));
	mentionCandidatesRef.current = mentionCandidates;

	// Notes from the box (room-additions.ts, addNoteBox), in a team room its edition gives them to: its people, read again
	// whenever the person's rooms change, and the send. None in a private conversation and none on the desktop.
	const noteBox = noteBoxDef();
	const notesInBox = !!noteBox && !!notesRoomId && !inLinkedRoom && !!currentPersistentStatus && noteBox.shows(currentPersistentStatus);
	const [notePeople, setNotePeople] = useState<{ roomId: string; people: readonly NotePerson[] } | null>(null);
	useEffect(() => {
		if (!notesInBox || !noteBox || !notesRoomId) return;
		let current = true;
		const read = () => {
			void noteBox.people(notesRoomId).then((people) => {
				if (current && people) setNotePeople({ roomId: notesRoomId, people });
			});
		};
		read();
		window.addEventListener(ROOMS_CHANGED_EVENT, read);
		return () => {
			current = false;
			window.removeEventListener(ROOMS_CHANGED_EVENT, read);
		};
	}, [notesInBox, noteBox, notesRoomId]);
	const notePeopleHere = notePeople?.roomId === notesRoomId ? notePeople.people : null;
	const composerNotes = useMemo((): ComposerNotes | undefined => (notesInBox && noteBox && notesRoomId ? { room: shownRoom, people: notePeopleHere ?? [], words: noteBox.words, send: (note) => noteBox.send(notesRoomId, note) } : undefined), [notesInBox, noteBox, notesRoomId, shownRoom, notePeopleHere]);
	const waitingNotesHere = inLinkedRoom ? [] : waitingNotes;
	newestNoteShownRef.current = Math.max(newestNoteAt(items), newestNoteAt(waitingNotesHere));
	// A note the page in view shows for the first time is reported, so a Mentioned mark it clears goes at once.
	const newestNoteShown = newestNoteShownRef.current;
	useEffect(() => {
		const ws = wsRef.current;
		if (newestNoteShown && persistentChat && document.visibilityState === "visible" && ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "conversation_seen", upTo: newestNoteShown }));
	// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [newestNoteShown]);

	// Kept the same between renders unless the edit changes, so the transcript is not drawn again for each streamed word.
	const editableId = editableMessageId();
	const editHintId = editHintMessageId();
	const editActionsRef = useRef({ startEdit, cancelEdit, sendEdit });
	editActionsRef.current = { startEdit, cancelEdit, sendEdit };
	const inRoom = persistentChat !== null;
	const editingId = lastEdit?.phase === "editing" ? lastEdit.id : null;
	const editingText = lastEdit?.phase === "editing" ? lastEdit.text : "";
	const editSentId = lastEdit?.phase === "sent" ? lastEdit.replaces : null;
	const lastMessageEdit = useMemo<LastMessageEdit | undefined>(() => inRoom ? {
		editableId,
		hintId: editHintId,
		editing: editingId ? { id: editingId, text: editingText } : null,
		sentId: editSentId,
		onEdit: (id) => editActionsRef.current.startEdit(id),
		onDraft: (text) => { if (lastEditRef.current?.phase === "editing") lastEditRef.current = { ...lastEditRef.current, draft: text }; },
		onCancel: () => editActionsRef.current.cancelEdit(),
		onSend: (text) => { editActionsRef.current.sendEdit(text); },
	} : undefined, [inRoom, editableId, editHintId, editingId, editingText, editSentId]);

	// Deleting messages and clearing the screen: in a room that is one continuous chat, where this device may change it.
	const oneChat = currentPersistentStatus?.oneChat === true && !clientContext.sharedServer;
	// A summary written after an answer is made from the chat as it was: a delete waits for it too, as the server does.
	const deleteWaits = persistentRoomInFlight || shortening;
	const clearedUpTo = clearedHere && clearedHere.agentId === persistentChat?.agentId ? clearedHere.upTo : currentPersistentStatus?.clearedUpTo;
	const chatParts = useMemo(() => [...shownEarlier, { seq: -1, items: shownItems }], [shownEarlier, shownItems]);
	const onScreen = useMemo(() => (earlierOpen || !oneChat ? chatParts : afterCleared(chatParts, clearedUpTo)), [chatParts, clearedUpTo, earlierOpen, oneChat]);
	const cleared = onScreen !== chatParts;
	useFinderJump({
		roomId: view === "chat" && !inLinkedRoom ? persistentChat?.agentId ?? null : null,
		openNotes: () => { closeSidebarOnPhone(); setArtifactMaximized(false); choosePanelTab("memory"); setRightPane({ kind: "attachments" }); },
		uncoverChat: () => { setArtifactMaximized(false); if (panelCovers()) setRightPane(null); },
		openFile: (file) => {
			if (!persistentChat) return false;
			// On show already: a second press would close it.
			if (rightPane?.kind === "artifactViewer" && (file.path === undefined ? rightPane.artifact.relativePath === `files/${file.name.text}` : rightPane.folderFile?.path.replace(/\\/g, "/").endsWith(`/${file.path}`))) return true;
			if (file.path !== undefined) { void attachmentAccess.onOpenFolderFile?.(file.path).catch(() => {}); return true; }
			if (!attachmentAccess.existingNames) return false;
			openShelfFileByName(file.name.text);
			return true;
		},
		cleared,
		showCleared: () => setEarlierOpen(true),
		more: oneChat && !!earlier?.more,
		loadEarlier,
	});
	// On the desktop a line about a message not sent stands under that message and goes with it (its Remove); a shared server's lines are its sender's alone.
	const saidFrom = useMemo(() => (clientContext.sharedServer === true || earlier?.more ? onScreen : withoutSwitchesAtStart(onScreen)), [onScreen, clientContext.sharedServer, earlier?.more]);
	const drawn = useMemo(() => (clientContext.sharedServer === true ? saidFrom : saidFrom.map((part) => ({ ...part, items: part.items.filter((item) => !isHeldLine(item)) }))), [saidFrom, clientContext.sharedServer]);
	// A new room whose AI was changed before its first words is still a new room.
	const chatEmpty = empty || (cleared && drawn.at(-1)!.items.length === 0) || saidFrom.every((part) => part.items.length === 0);
	drawnRef.current = drawn;
	const clearScreen = (upTo: string | undefined) => {
		if (!persistentChat || !upTo) return;
		setClearedHere({ agentId: persistentChat.agentId, upTo });
		dropKeptRoom(persistentChat.agentId);
		// One that doesn't save stays cleared for this visit.
		void apiFetch(`/api/persistent-agents/${encodeURIComponent(persistentChat.agentId)}/cleared-screen`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ upTo }) }).catch(() => undefined);
	};
	const deleteWith = async (ask: (room: NonNullable<PersistentChatConfig>, openRoom: OpenRoom) => Promise<DeleteDone>) => {
		const room = persistentChat;
		if (!room) return;
		const stillHere = () => persistentChatRef.current?.conversationId === room.conversationId;
		try {
			const { removed, copyLeft } = await ask(room, () => persistentChatRef.current);
			// What the page holds now: an earlier part may have landed while the delete's answer was on its way.
			dropDeleted(room.agentId, room.conversationId, removed);
			// Told once, on this screen: a passing line is never saved, so it never stays in the chat after the copy has gone.
			if (copyLeft && stillHere()) setItems((s) => [...s, { kind: "system", id: nid(), text: COPY_LEFT, level: "info", passing: true }]);
			// Each part loses only what its own conversation lost: an earlier one read in place may hold the same ids.
			const goneFrom = (part: { from?: string }) => new Set(removed[part.from ?? room.conversationId] ?? []);
			if (!stillHere() || Object.values(removed).every((ids) => ids.length === 0)) return;
			const gone = chatParts.map(goneFrom);
			if (gone.every((ids) => ids.size === 0)) return;
			const kept = chatParts.flatMap((part, index) => part.items.filter((item) => !gone[index]!.has(item.id)));
			// With the last message cleared gone, the one before it marks what stays out of view.
			// A mark on an item that isn't loaded, or went before, stays where it is.
			const all = chatParts.flatMap((part) => part.items);
			const at = clearedUpTo ? all.findIndex((item) => item.id === clearedUpTo) : -1;
			if (at >= 0 && !kept.includes(all[at]!)) clearScreen(all.slice(0, at).filter((item) => kept.includes(item)).at(-1)?.id);
		} catch (e) {
			if (stillHere()) setItems((s) => [...s, { kind: "system", id: nid(), text: asItCame((e as Error).message), level: "error" }]);
		}
	};
	// Kept the same between renders, so the transcript is not drawn again for each streamed word.
	const deleteFromRef = useRef<(id: string, holder: string | undefined) => void>(() => {});
	deleteFromRef.current = (id, holder) => {
		// An earlier conversation read in place may hold the same id as this one: the part is the one it was drawn in.
		const part = chatParts.find((each) => ("from" in each ? each.from : undefined) === holder && each.items.some((item) => item.id === id));
		void deleteWith((room, openRoom) => deleteExchange(room, openRoom, id, part?.from ?? room.conversationId));
	};
	const deleteFromHere = useCallback((id: string, holder: string | undefined) => deleteFromRef.current(id, holder), []);
	/** What the chat and its panel share. A room on its way in or out is not drawn: its frame or All rooms stands there, as wide. */
	const sharedWidth = (): number | undefined => [...document.querySelectorAll<HTMLElement>(":is(.workbench, .landing):not(.page-left)")].find((each) => each.offsetWidth > 0)?.offsetWidth;
	const panelWidthOf = (browser: boolean): number => (browser ? clampRightPaneWidth(browserPaneWidth ?? browserPaneDefaultWidth(sharedWidth()), sharedWidth()) : clampSidePanelWidth(sidePanelWidth, sharedWidth()));
	/** The side chat stands where the panel does, and needs a little more than a column of notes. */
	const sideWidth = (): number => Math.max(panelWidthOf(false), clampSidePanelWidth(400, sharedWidth()));
	const roomPlaces = roomPanelTabs(clientContext, temporaryHere);
	// The next room's frame while a pass runs, as its own screen draws it, quiet, with its box taking the keys: over the
	// room left from the click, while its leave runs, then where Home would be until the next room shows.
	const filesGoneTo = (agentId: PersistentAgentId, linked: boolean): readonly StagedAttachment[] => {
		const room = draftRoomOf(agentId, linked);
		return (room && (room === persistentChatRef.current?.agentId ? stagedAttachmentsRef.current : stagedAwayRef.current.get(room))) || [];
	};
	/** Whether the box of the room gone to, left before or still standing, holds words alone, without a file. */
	const boxGoneToIsWords = (agentId: PersistentAgentId, linked: boolean): boolean => {
		const room = draftRoomOf(agentId, linked);
		if (!room) return true;
		const open = room === persistentChatRef.current?.agentId;
		return filesGoneTo(agentId, linked).length === 0 && boxIsWordsAlone(open && textareaRef.current ? currentBox() : homeLanding(room).box);
	};
	frameTakesRef.current = passingTo ? { agentId: draftRoomOf(passingTo.agentId, passingTo.linked) } : null;
	const passingStart = passingTo ? frameStart(passingTo.agentId, passingTo.linked) : "";
	// Nobody ever wrote there: its welcome shows at once. Else its chat is on its way.
	const passingWelcome = (fill: (words: string) => void): ReactNode => {
		if (!passingTo) return null;
		const opens = roomStatusOf(passingTo.agentId);
		const unwritten = !!opens && !opens.lastMessage && !opens.lastUsedAt && !opens.clearedUpTo;
		return unwritten && opens.temporary ? <TemporaryChatStart /> : unwritten ? <EmptyChat inFrame id={opens.id} name={passingTo.name} notes={opens.notes} onSay={() => false} onFill={fill} {...(computerOnlyControls && !viewOnly && offersFolder(opens.id) ? { onFolder: () => {} } : {})} /> : frameHolds ? <ChatNotHere id={passingTo.agentId} name={passingTo.name} /> : <ChatOnItsWay id={passingTo.agentId} name={passingTo.name} since={passingTo.since} />;
	};
	// Without a connection the frame is the room for now: what this page kept to read, and what is written waits under it.
	const frameHolds = phoneApp && !!passingTo && !passingTo.linked && (noConnection || frameWaits === passingTo.agentId);
	const heldIn = frameHolds ? roomStatusOf(passingTo.agentId) : undefined, holdsFor = heldIn?.runtime.activeThreadId;
	const leftHere = heldIn ? leftFor(heldIn.id) : [];
	const leftBubbles = (fill: (words: string) => void): ReactNode => leftHere.length === 0 ? null : <QueuedBubbles
		messages={leftHere.map(({ id, text }) => ({ id, text, held: false, takeBack: true, chord: false, sendsNow: false, caption: WAITS_FOR_CONNECTION_CAPTION, notSent: false, sendWords: "", files: [] }))}
		boxHolds
		actions={{ onSendNow: () => {}, onRemove: takeBackLeft, onEdit: (id) => {
			const words = takeBackLeft(id);
			if (words !== null && passingTo) fill([words, frameDraftsRef.current.get(frameDraftKey(passingTo.agentId, false))?.words ?? passingStart].filter((each) => each.trim()).join("\n\n"));
		} }}
	/>;
	/** The room's files for the messages in its frame, where nothing can be pressed. */
	const filesInFrame = (roomId: PersistentAgentId): MessageAttachmentAccess => {
		const files = filesKept(roomId);
		return { roomId, onOpen: () => {}, fileUrl: (name) => roomFileUrl(roomId, name), ...(files ? { existingNames: new Set(files.map((file) => file.name)), listed: new Map(files.map((file) => [file.name, file])) } : {}), ...(computerOnlyControls ? { onOpenFolderFile: async () => {} } : {}) };
	};
	const roomsWaitingBut = (roomId: PersistentAgentId | undefined): number => persistentAgentStatuses.filter((status) => status.id !== roomId && (status.waitsForYou === true || dueRooms.has(status.id))).length;
	const passingTab = passingTo && !passingTo.linked && !sideStands(passingTo.agentId) && roomPanelWillOpen(passingTo.panelStands || panelHasUse(roomStatusOf(passingTo.agentId)) === true) ? readRoomPanelTab(passingTo.agentId) : null;
	const passingAnswers = !!passingTo && !passingTo.linked && !clientContext.sharedServer && !frameHolds && roomStatusOf(passingTo.agentId)?.activeThread?.inFlight === true;
	const passingStatus = passingTo && !passingTo.linked ? roomStatusOf(passingTo.agentId) : undefined, passingModel = passingStatus?.messageBox?.model ?? passingStatus?.models?.conversation.chosen;
	const passingOut = !frameHolds && !passingAnswers ? outAhead(passingModel) : null, passingChooses = roomControls(passingStatus?.sharing).changes;
	const passingStopped = passingOut !== null && passingModel ? signedOutNotice(passingOut, stopOn(passingOut, undefined, true, passingModel, passingChooses), passingChooses, passingChooses ? ways.ofNotice("signed-out", passingModel) : undefined) : undefined;
	const passingBack = passingStatus?.activeThread && passingModel && !passingStopped && !viewOnly ? ways.backIn(passingStatus.activeThread.threadId, passingModel) : null;
	const passingFrame = passingTo ? (
		<RoomFrame
			linesAside={linesAside(passingTo.agentId, passingTab)}
			answering={passingAnswers}
			panelWidth={sideStands(passingTo.agentId) && !passingTo.linked ? sideWidth() : passingTab ? panelWidthOf(passingTab === "computer" && !clientContext.sharedServer && pagesOpen.has(passingTo.agentId)) : null}
			{...(phoneWidth && !passingTo.linked ? { places: { current: placeAhead?.since === passingTo.since ? placeAhead.place : "chat", places: roomPlaces, onGo: (place: "chat" | RoomPanelTab) => setPlaceAhead({ agentId: passingTo.agentId, since: passingTo.since, place }) } } : {})}
			key={passingTo.since}
			pageLeft={passingTo.pageLeft}
			id={passingTo.linked ? "" : passingTo.agentId}
			roomsWaiting={roomsWaitingBut(passingTo.agentId)}
			stopped={passingStopped}
			dock={passingTo.linked ? undefined : <>{!passingStopped && folderGone(passingTo.agentId)}{passingBack && <BackToOwnAi {...passingBack} />}<ReportOfferLine still roomId={passingTo.agentId} /><SpendingNotice still roomId={passingTo.agentId} /><RemindersInFrame roomId={passingTo.agentId} chatHere={() => { const opens = roomStatusOf(passingTo.agentId); return !opens?.lastMessage || keptRoomFor(opens, justLeft(passingTo.agentId) || frameHolds) !== null; }} /></>}
			worksIn={computerOnlyControls && !passingTo.linked && passingStatus?.temporary !== true ? <WorksIn roomId={passingTo.agentId} folder={folderIn(passingTo.agentId)} /> : undefined}
			roomMay={computerOnlyControls && !passingTo.linked && passingStatus?.temporary !== true ? <RoomMay roomId={passingTo.agentId} /> : undefined}
			panelTab={sideStands(passingTo.agentId) ? null : readRoomPanelTab(passingTo.agentId)}
			notes={passingTo.linked || !roomStatusOf(passingTo.agentId) ? undefined : <PanelCountsOf roomId={passingTo.agentId} notes={roomStatusOf(passingTo.agentId)!.notes}><MemoryPanel still status={roomStatusOf(passingTo.agentId)!} strip={{ filesLabel: "Files", onTab: () => {} }} onClose={() => {}} /></PanelCountsOf>}
			model={roomStatusOf(passingTo.agentId)?.messageBox}
			voice={voice.composer !== undefined}
			nameOpens={!passingTo.linked && !viewOnly && !smallWindow && roomControls(roomStatusOf(passingTo.agentId)?.sharing).changes}
			name={passingTo.name}
			since={passingTo.since}
			asked={frameAsked}
			onHome={() => (phoneApp ? backFromRoom((route) => void followRoute(route)) : void followRoute({ screen: "home" }))}
			messages={passingTo.linked ? undefined : (fill) => firstWords?.agentId === passingTo.agentId ? <div className="messages"><FirstWords words={firstWords.words} at={firstWords.at} /></div> : <KeptMessages otherwise={passingWelcome(fill)} name={passingTo.name} kept={() => keptRoomFor(roomStatusOf(passingTo.agentId), justLeft(passingTo.agentId) || frameHolds)} after={leftBubbles(fill)} afterCount={leftHere.length} answering={passingAnswers} person={clientContext.person?.id ?? ""} deletes={roomStatusOf(passingTo.agentId)?.oneChat === true && !clientContext.sharedServer && !viewOnly && roomControls(roomStatusOf(passingTo.agentId)?.sharing).changes} access={filesInFrame} needs={(items) => needsFolder(roomStatusOf(passingTo.agentId), passingTo.agentId, items)} />}
			onSend={holdsFor ? (words) => leaveFor(passingTo.agentId, holdsFor, words, heldIn?.messageBox?.memory?.on === false) : undefined}
			box={{
				start: passingStart,
				placeholder: composerHint({ room: passingTo.name, asking: null, asToday: !!passingStopped, connected: true, dials: false, lossSaid: false, elsewhere: false, switchingTo: null, stopping: false, stepAsks: false, answering: passingAnswers, keys: isTouchScreen() ? "touch" : isMacPlatform() ? "mac" : "windows", narrow: phoneWidth }),
				files: filesGoneTo(passingTo.agentId, passingTo.linked),
				wordsAlone: () => boxGoneToIsWords(passingTo.agentId, passingTo.linked),
				onFiles: stagePastedFiles,
				onWords: (words) => {
					const key = frameDraftKey(passingTo.agentId, passingTo.linked);
					const typed = frameDraftsRef.current.get(key);
					frameDraftsRef.current.set(key, typed ? { ...typed, words } : { to: passingTo.agentId, linked: passingTo.linked, base: passingStart, words, shownChat: persistentChatRef.current });
				},
			}}
		/>
	) : null;

	// From a page the room's frame shows from the press too; All rooms' own branch, below, shows it for itself.
	const passScreen = () => (
		<div className="app">
			<SidebarDrawerBackdrop />
			{/* The room gone to is marked from the press, while the room left still saves. */}
			{roomsSidebar({ page: "room", roomId: passingTo?.agentId ?? null, leaving: covering ? persistentChat?.agentId ?? null : null })}
			{passingFrame}
		</div>
	);
	if (passingFrame && view !== "home" && view !== "chat") return withConnectionBanner(null, passScreen());

	if (lookedAt && view !== "chat") {
		return withConnectionBanner(
			<>
				<LookRoom key={lookedAt.id} status={lookedAt} read={() => freshRoomStatus(lookedAt.id)} sidebar={roomsSidebar({ page: "home" })} onMemory={(place) => { setMemoryHereAt((shown) => place && { ...place, n: (shown?.n ?? 0) + 1 }); setMemoryHereFor(lookedAt.id); }} onBack={() => backFromRoom((route) => void followRoute(route))} />
				{memoryHereFor === lookedAt.id && <MemoryPanel status={lookedAt} at={memoryHereAt} onClose={() => setMemoryHereFor(null)} />}
			</>,
		);
	}
	if (view === "home") {
		if (refusedRoom) {
			return withConnectionBanner(
				<div className="room-refused">
					<p role="alert">{refusedRoom.sentence}</p>
					{refusedRoom.draft && (
						<div className="room-refused-draft">
							<p>Your unsent message:</p>
							<blockquote>{refusedRoom.draft}</blockquote>
							<div className="room-refused-draft-actions">
								<CopyDraftButton text={refusedRoom.draft} />
								<button type="button" className="rs-btn" onClick={() => { if (refusedRoom.drops === "room") dropRoomWords(refusedRoom.agentId, "conversation"); else homeWordsRef.current.delete(refusedRoom.agentId); setRefusedRoom({ agentId: refusedRoom.agentId, sentence: refusedRoom.sentence }); }}>Discard</button>
							</div>
						</div>
					)}
					<button type="button" className="rs-btn" onClick={() => setRefusedRoom(null)}>{BACK_TO_ROOMS_LABEL}</button>
				</div>
			);
		}
		const notOpened = linkedNotOpened ? linkedRoomDef()?.words.notOpened : undefined;
		if (linkedNotOpened && notOpened) {
			return withConnectionBanner(
				<div className="room-refused">
					<p role="alert">{notOpened.sentence}</p>
					<div className="room-refused-draft-actions">
						<button type="button" className="rs-btn" onClick={() => void applyRouteRef.current({ screen: "room", agentId: linkedNotOpened, linked: true })}>{notOpened.tryAgain}</button>
						<button type="button" className="rs-btn" onClick={() => void applyRouteRef.current({ screen: "room", agentId: linkedNotOpened })}>{notOpened.back}</button>
					</div>
				</div>
			);
		}
		// The only room, in the same picture as the list that names it: All rooms never shows on the way to it.
		const start = routeOnLoadRef.current === "start" && !hiddenAtStart ? startRoute() : null;
		const opening = openingRoomFromAddress ?? (start?.screen === "room" ? start.agentId : null);
		if (opening) {
			const openingName = shownRoomName(roomStatusOf(opening)?.displayName);
			return withConnectionBanner(<div className="app-opening-room" role="status">{openingName && <RoomDoor id={opening} name={openingName} size={64} />}<p>{openingName ? `Opening ${openingName}…` : "Opening the room…"}</p></div>);
		}
		if (passingFrame) return withConnectionBanner(null, passScreen());
		if (absorbWorkflowOpen) {
			const absorbModelSettingsRoom = absorbModelSettingsOpen && absorbWorkflow.target ? roomStatusOf(absorbWorkflow.target!.agentId) ?? null : null;
			return withConnectionBanner(
				<>
					{maintainConfirm && <MaintainConfirmDialog confirm={maintainConfirm} onClose={() => setMaintainConfirm(null)} />}
					<AbsorbWorkflowShell state={absorbWorkflow} turnWait={absorbWorkflow.step === "approving" && roomTurnInFlight(absorbWorkflow.target?.agentId)} loadingMessage={ABSORB_LOADING_MESSAGES[absorbLoadingIndex]} waitingMessage={ABSORB_WAITING_MESSAGES[absorbWaitingIndex]} keepIds={absorbKeepDraft ?? absorbWorkflow.run?.demotion.keepIds ?? []} onStopAbandonedRun={() => void stopAbandonedAbsorbRun()} onAbort={abortAbsorbWorkflow} onDiscuss={startAbsorbDiscussion} onSendDiscussionMessage={sendAbsorbDiscussionMessage} onGenerateFromDiscussion={generateAbsorbProposalFromDiscussion} onGenerate={() => void generateAbsorbProposal()} onBackToAssessment={backToAbsorbAssessment} onReassess={reassessAbsorb} onDraftWithoutDiscussion={() => void generateAbsorbProposal({ withoutDiscussion: true })} onRestart={restartMaintain} onCancelRun={confirmCancelAbsorbRun} onToggleRunKeep={toggleAbsorbRunKeep} onToggleRunKeepTopic={toggleAbsorbRunKeepTopic} onRaiseRunBudget={raiseAbsorbRunBudget} onRaiseLimitBeforeRun={(tokens) => void raiseAbsorbLimitBeforeRun(tokens)} onReviewFirst={reviewFirstFromAbsorb} onEditRunEntry={editAbsorbRunEntryText} onChooseRunBeside={chooseAbsorbRunBesideNote} onMoveRunSorted={moveAbsorbRunSorted} onApproveRun={approveAbsorbRunUpdate} onRunBackToAssessment={() => void absorbRunBackToAssessment()} onResumeRun={() => void resumeAbsorbRunAfterStop()} onUndo={undoAbsorbSave} onChooseModel={() => setAbsorbModelSettingsOpen(true)} onSignIn={(provider) => openSignIn(provider)} returnLabel={BACK_TO_ROOMS_LABEL} />
					{absorbModelSettingsRoom && (
						<RoomSettingsModal status={absorbModelSettingsRoom} initialPane="model" onClose={() => setAbsorbModelSettingsOpen(false)} onArchive={archivePersistentAgentRoom} onPurge={purgePersistentAgentRoom} onRefresh={refreshPersistentAgentStatus} onOpenRoom={(roomId) => void followRoute({ screen: "room", agentId: roomId })} />
					)}
				</>
			);
		}
		if (reviewWorkflowOpen) {
			const reviewModelSettingsRoom = absorbModelSettingsOpen && reviewWorkflow.target ? roomStatusOf(reviewWorkflow.target!.agentId) ?? null : null;
			return withConnectionBanner(
				<>
					{maintainConfirm && <MaintainConfirmDialog confirm={maintainConfirm} onClose={() => setMaintainConfirm(null)} />}
					<ReviewWorkflowShell state={reviewWorkflow} turnWait={reviewWorkflow.step === "approving" && roomTurnInFlight(reviewWorkflow.target?.agentId)} loadingMessage={REVIEW_LOADING_MESSAGES[reviewLoadingIndex]} waitingMessage={REVIEW_WAITING_MESSAGES[reviewWaitingIndex]} keepIds={reviewKeepDraft ?? reviewWorkflow.run?.demotion.keepIds ?? []} onStopAbandonedRun={() => void stopAbandonedReviewRun()} onAbort={abortReviewWorkflow} onDiscuss={startReviewDiscussion} onSendDiscussionMessage={sendReviewDiscussionMessage} onContinueFromDiscussion={() => void startReviewTidyFromDiscussion()} onContinueWithoutDiscussion={() => void startReviewTidy({ withoutDiscussion: true })} onContinue={() => void startReviewTidy()} onBackToAssessment={backToReviewAssessment} onReassess={() => void reassessReview()} onRestart={restartMaintain} onSetDepth={setReviewDepth} onCancelRun={confirmCancelReviewRun} onToggleRunKeep={toggleReviewRunKeep} onToggleRunKeepTopic={toggleReviewRunKeepTopic} onRaiseRunBudget={raiseReviewRunBudget} onEditRunEntry={editReviewRunEntryText} onSaveRun={approveReviewRunUpdate} onTryTopicsLeft={() => void startReviewTidy({ topicsLeftOf: reviewWorkflow.run })} onCloseEmptyRun={() => void closeEmptyReviewRun()} onRunBackToAssessment={() => void reviewRunBackToAssessment()} onResumeRun={() => void resumeReviewRunAfterStop()} onUndo={undoReviewSave} onChooseModel={() => setAbsorbModelSettingsOpen(true)} onSignIn={(provider) => openSignIn(provider)} returnLabel={BACK_TO_ROOMS_LABEL} />
					{reviewModelSettingsRoom && (
						<RoomSettingsModal status={reviewModelSettingsRoom} initialPane="model" onClose={() => setAbsorbModelSettingsOpen(false)} onArchive={archivePersistentAgentRoom} onPurge={purgePersistentAgentRoom} onRefresh={refreshPersistentAgentStatus} onOpenRoom={(roomId) => void followRoute({ screen: "room", agentId: roomId })} />
					)}
				</>
			);
		}
		if (maintainChooserOpen && maintainTarget) {
			return withConnectionBanner(
				<div ref={pageMark} className="landing-shell with-product-sidebar">
					{roomsSidebar({ page: "home" }, (route) => {
						closeMaintainChooser();
						if (route.screen === "room") { const status = roomStatusOf(route.agentId); if (status) void asMove((stillWanted) => openRoomFromAddress(status, stillWanted)); }
						else if (route.screen !== "maintain") setView(route.screen);
					})}
					<MaintainChooserShell target={maintainTarget} roomStatus={roomStatusOf(maintainTarget.agentId) ?? null} onAbsorb={() => void startAbsorbWorkflow()} onDiscussFirst={() => void startAbsorbWorkflow({ discuss: true })} onPrune={() => void startPruneMemoryWorkflow()} onReturn={closeMaintainChooser} returnLabel={BACK_TO_ROOMS_LABEL} />
				</div>
			);
		}
		return withConnectionBanner(
			<>
				{gcAssessment && !gcReviewOpen && <TaskStoreGcBanner assessment={gcAssessment} onReview={() => setGcReviewOpen(true)} onDismiss={() => setGcAssessment(null)} />}
				{gcReviewOpen && gcAssessment && <TaskStoreGcDialog assessment={gcAssessment} busy={gcBusy} onConfirm={() => void confirmTaskStoreGc()} onClose={() => setGcReviewOpen(false)} />}
				{/* No "finished a response" note here or inside another room: the
				    room's own card and row say Answer ready. */}
				<HomeRooms.Provider value={homeRooms((roomId) => (onlyLooks ? setLookingAt(roomId) : void followRoute({ screen: "room", agentId: roomId })))}>
					<Landing claudeMoved={claudeMoved} closedNotice={closedNotice} atComputer={computerOnlyControls} roomsKnown={roomListAnswered} sidebar={roomsSidebar({ page: "home" })} roomOrder={roomOrderShown} roomOrderFailedSave={homeRoomOrder.failedSave} onChooseRoomOrder={homeRoomOrder.choose} onNewRoom={openCreateDialog} onRoomIdea={createFromIdea} createRoomOpen={createDialog !== null} firstRun={firstRunNode} firstJobAsked={!firstJobLater.later} archived={archivedRooms} archivedFocus={archivedFocus} onArchivedFocused={() => setArchivedFocus(null)} onOpenSettings={openSettings} onOpenRoom={(roomId) => (onlyLooks ? setLookingAt(roomId) : void followRoute({ screen: "room", agentId: roomId }))} onMaintainPersistentAgent={openMaintainOrSay} onArchiveRoom={archivePersistentAgentRoom} onPurgeRoom={purgePersistentAgentRoom} onArchivedPurging={roomWordsToDrop} onMementoForget={(agentId) => { dropRoomWords(agentId, "conversation"); }} modelStatus={modelStatus} persistentAgentStatuses={firstRoomOpening ? NO_ROOMS_YET : answeredStatuses} persistentResumeError={homeStripLine} homeStatusLine={homeStatusLine} onRefreshPersistentAgent={refreshPersistentAgentStatus} aiProfileStatus={aiProfileStatus} backgroundReadyRooms={backgroundReadyRooms} purgingRooms={purgingRooms} />
				</HomeRooms.Provider>
				{memoryHereFor && roomStatusOf(memoryHereFor) && <MemoryPanel status={roomStatusOf(memoryHereFor)!} onClose={() => setMemoryHereFor(null)} />}
			</>
		);
	}

	if (view === "scheduled") return withConnectionBanner(<ScheduledPage sidebar={roomsSidebar({ page: "scheduled" })} learningOf={(roomId) => roomStatusOf(roomId)?.messageBox?.memory?.on} onOpenRoom={(agentId) => void followRoute({ screen: "room", agentId })} onRefresh={refreshPersistentAgentStatus} />);

	if (view === "dashboard") {
		return withConnectionBanner(
			<div ref={pageMark} className="landing-shell with-product-sidebar">
				{roomsSidebar({ page: "dashboard" })}
				<div role="main" className="landing dashboard-page">
					<section className="landing-hero">
						<h1>{clientContext.sharedServer ? SHARED_USAGE_HEADING : "Usage."}</h1>
						<p>{clientContext.sharedServer ? SHARED_USAGE_LINE : "What your exxperts cost, locally measured."}</p>
					</section>
					<UsageBack.Provider value={phoneApp ? null : backFromUsage}><Dashboard /></UsageBack.Provider>
				</div>
			</div>
		);
	}

	const rightPaneVisible = Boolean(rightPane);
	const artifactPaneMaximized = (artifactMaximized && (rightPane?.kind === "artifactViewer" || rightPane?.kind === "report")) || (browserFull && browserInPane) || (rightPaneVisible && panelLies);
	// Maximized: no inline style — the .artifact-pane-maximized class drives a
	// single-track grid. The width travels as a custom property (consumed by the
	// .with-right-pane grid rule) rather than an inline grid-template-columns,
	// so the phone's stacked layout keeps winning while the pane is open.
	const workbenchStyle = rightPaneVisible && !artifactPaneMaximized
		? ({ "--right-pane-width": `${rightPane?.kind === "attachments" ? panelWidthOf(browserSized) : rightPane?.kind === "side" ? sideWidth() : rightPaneWidth}px` } as CSSProperties)
		: undefined;

	// The Memory tab is offered where Room settings is: a room of this server's own, not a linked one.
	const memoryTabRoom = currentPersistentStatus?.exists && !inLinkedRoom ? currentPersistentStatus : null;
	/** Read as the pointer or the keyboard comes to the panel's button, and once it is open: each place then shows whole as it is pressed. */
	const readPanelAhead = () => {
		if (!memoryTabRoom) return;
		const room = memoryTabRoom.id;
		void Promise.all([readNotesAhead(room, () => fetchMemoryEntries(room)), readRecentAhead(room), readArchiveAhead(room)]).catch(() => undefined);
		if (roomFolders) readPlacesAhead(room, foldersShownRef);
	};
	readPanelAheadRef.current = readPanelAhead;
	// Whose panel stands beside the chat; its gear opens that room's settings.
	const changesRoom = memoryTabRoom !== null && !viewOnly && roomControls(memoryTabRoom.sharing).changes;
	// The room's folders are the computer's: never on a paired device or a shared server.
	// Its own folder may take the room's new name (`version`).
	const roomFolders = persistentChat && computerOnlyControls && !linkedWords ? {
		roomId: persistentChat.agentId,
		version: `${roomSettingsChanged}:${roomSettingsOpen}:${workspaceHint?.roomId !== persistentChat.agentId ? "none" : workspaceHint.kind === "works" ? workspaceHint.path : workspaceHint.kind}:${currentPersistentStatus?.displayName ?? ""}`,
		answersEnded,
		ways: {
			onChooseFolder: () => void chooseFolderForNudge(persistentChat.agentId),
			choosing: noFolderPick?.roomId === persistentChat.agentId && noFolderPick.state === "choosing",
			chooseFailed: noFolderPick?.roomId === persistentChat.agentId && noFolderPick.state === "refused" ? noFolderPick.line : null,
			onChanged: () => setRoomSettingsChanged((count) => count + 1),
			onDeleted: folderFileDeleted,
		},
		onRightsChanged: () => { setRoomSettingsChanged((count) => count + 1); void refreshPersistentAgentStatus(); },
		shown: foldersShownRef,
	} : null;
	const worksIn = roomFolders && !temporaryHere ? <WorksIn key={roomFolders.roomId} roomId={roomFolders.roomId} folder={folderIn(roomFolders.roomId)} ways={{ ...roomFolders.ways, shown: foldersShownRef, version: `${roomFolders.version}:${answersEnded}`, onWorkIn: (path) => void chooseFolderForNudge(roomFolders.roomId, path) }} /> : undefined;
	const roomMay = worksIn && roomFolders ? <RoomMay key={roomFolders.roomId} roomId={roomFolders.roomId} version={roomFolders.version} answering={persistentRoomInFlight} onChanged={roomFolders.onRightsChanged} onAll={openMayDo} /> : undefined;
	const roomsToMoveTo: RoomToPick[] = persistentAgentStatuses.filter((status) => status.exists && status.id !== persistentChat?.agentId).sort((a, b) => (b.lastUsedAt ?? "").localeCompare(a.lastUsedAt ?? "")).map((status) => ({ id: status.id, name: shownRoomName(status.displayName) || status.id }));
	const filesPanel = (
		<AttachmentsBrowser
			{...(memoryTabRoom ? { onOtherTab: choosePanelTab } : {})}
			rows={attachmentRows}
			{...(persistentChat ? { roomId: persistentChat.agentId, filesRead: roomFilesKnownFor === persistentChat.agentId || shelfFiles !== undefined } : {})}
			selectedTaskId={selectedAssetTaskId}
			onOpen={(row) => openAssetRow(row, true)}
			onClose={closeSidePanel}
			{...(roomFilesFailed && persistentChat && roomFilesKnownFor !== persistentChat.agentId ? { onRetry: () => void refreshRoomFiles() } : {})}
			onDeleteFile={(_row, fileName) => void performFileDelete(fileName)}
			onRenameFile={(row, fileName, newName) => void renameFileRow(row, fileName, newName)}
			{...(!clientContext.sharedServer && !linkedWords && roomsToMoveTo.length > 0 ? { onMoveFile: setFileToMove } : {})}
			onRemove={(row) => void removeAssetRow(row)}
			onAddFiles={(files) => { for (const file of files) void addFileToShelfQuietly(file); }}
			verbs={linkedWords ? "delete" : roomControls(currentPersistentStatus?.sharing).changes ? "rename and delete" : "none"}
			{...(linkedWords && linkedFilesRoomId ? {
				roomFiles: {
					ownHeading: linkedWords.ownFiles,
					ownEmpty: linkedWords.ownFilesEmpty,
					roomEmpty: linkedWords.roomFilesEmpty,
					roomId: linkedFilesRoomId,
					read: !linkedFiles ? "reading" : linkedFiles.failed ? { ...linkedWords.roomFilesUnread, onRetry: () => setLinkedRoomFilesTries((tries) => tries + 1) } : "read",
					rows: linkedRoomFileRows,
					selectedTaskId: rightPane?.kind === "artifactViewer" && rightPane.roomId === linkedFilesRoomId ? rightPane.taskId : null,
					onOpen: (row: AssetRowView) => openAssetRow(row, true, linkedFilesRoomId),
				},
			} : {})}
			{...(roomFolders ? { folders: roomFolders } : {})}
			scrollTop={attachmentsScrollRef}
			listed={shelfFiles ?? roomShelfFiles}
			onOpenFolderFile={openFolderFile}
		/>
	);
	// A question of the room's that waits for this person's answer, which the browser and the computer point to.
	const browserAsks = rightPane?.kind === "attachments" && shownItems.some((item) => item.kind === "approval" && inAskPanel(item) && (roomScreen ? !!item.waitingFor && "screen" in item.waitingFor : liveApprovalIds.has(item.requestId)));
	// The words go in the box after what is already there, for the person to finish and send.
	const askFromBrowser = (words: string) => {
		const box = currentBox();
		setComposerPrefill({ ...box, text: box.text.trim() ? `${box.text.trimEnd()}\n${words}` : words });
		setComposerResetNonce((value) => value + 1);
		// On a phone the panel covers the box.
		if (panelCovers()) setRightPane(null);
	};
	// Looking at the picture another was made from: one press leads back to it, as long as it is there.
	const newerPicture = rightPane?.kind === "artifactViewer" && rightPane.newer && roomShelfFiles.some((file) => file.name === rightPane.newer) ? [{ label: "Newer picture", name: rightPane.newer, onOpen: () => openPictureRow(rightPane.newer!) }] : [];
	/** What an open file's head says and offers (file-head.tsx): a file of the room's folders, and one of the room's own. */
	const aboutFolderFile = (file: FolderFileShown) => (versions: FileAbout["versions"]): FileAbout => {
		const finder = file.system === "windows" ? "Explorer" : "Finder";
		return {
			name: file.name,
			facts: <FileLine bytes={file.bytes} at={file.changedMs} timed />,
			versions,
			...(file.system ? { showIn: finder, onShow: () => void takeAction(file.roomId, file.path, "show").catch(() => setExportNotice({ kind: "error", text: notOpenedLine("show", finder) })) } : { onDownload: () => void downloadFolderFile(file.roomId, file.path).catch(() => setExportNotice({ kind: "error", text: NOT_DOWNLOADED_LINE })) }),
			...(file.changes ? { onRename: (name: string) => void renameOpenFolderFile(file, name), onDelete: () => void deleteOpenFolderFile(file) } : {}),
		};
	};
	/** A chat file of this room that the person may rename, delete and write in, once it is there. */
	const changesAsset = (asset: AssetRowView, artifact: { relativePath: string }, fromRoomId?: string): boolean => !fromRoomId && !linkedWords && roomControls(currentPersistentStatus?.sharing).changes && roomShelfFiles.some((file) => `files/${file.name}` === artifact.relativePath);
	const aboutAsset = (asset: AssetRowView, artifact: { relativePath: string }, fromRoomId?: string) => (versions: FileAbout["versions"]): FileAbout => {
		const name = artifact.relativePath.startsWith("files/") ? artifact.relativePath.slice("files/".length) : null;
		const listed = name && !fromRoomId ? roomShelfFiles.find((file) => file.name === name) : undefined;
		const route = resolveRouteUrl(asset.taskId, artifact.relativePath, fromRoomId ?? persistentChat?.agentId);
		const changes = !fromRoomId && listed !== undefined;
		const verbs = linkedWords ? "delete" : roomControls(currentPersistentStatus?.sharing).changes ? "rename and delete" : "none"; // not shown
		return {
			name: artifact.relativePath.split("/").pop() ?? asset.title,
			others: [
				...(listed?.madeFrom ? [{ label: "Earlier picture", name: listed.madeFrom, onOpen: () => openPictureRow(listed.madeFrom!, name!) }] : []),
				...newerPicture,
			],
			facts: <FileLine bytes={listed?.bytes ?? asset.artifacts.find((each) => each.relativePath === artifact.relativePath)?.bytes} did={asset.from === "mail" ? "From a mail" : asset.from === "folder" ? "From a folder" : asset.from === "app" ? "From an app" : asset.userFileName && asset.from !== "job" ? "Added by you" : "Made by the room"} at={Date.parse(asset.generatedAt)} timed />,
			versions,
			downloadUrl: "url" in route ? fileDownloadUrl(route.url) : null,
			...(changes && verbs === "rename and delete" ? { onRename: (newName: string) => void renameFileRow(asset, name!, newName) } : {}),
			...(changes && verbs !== "none" ? { onDelete: () => void performFileDelete(name!) } : {}),
		};
	};
	const rightPaneSlot = (
		<>
			<PanelSlides workbench={workbenchRef} placed={panePlaced} holds={isPhoneWidth() || phoneApp || artifactPaneMaximized || covering ? null : !rightPane ? "" : rightPane.kind === "attachments" ? (browserSized ? "browser" : "panel") : rightPane.kind} />
			{memoryTabRoom && <PanelAsLeft key={memoryTabRoom.id} id={memoryTabRoom.id} tab={rightPane?.kind === "attachments" && !phoneWidth && panelTab !== "memory" ? panelTab : null} />}
			{rightPaneVisible && !artifactPaneMaximized && (
				<div
					className="pane-resizer"
					role="separator"
					aria-orientation="vertical"
					onMouseDown={(e) => {
						const host = workbenchRef.current;
						if (!host) return;
						// preventDefault: a mousedown default-starts a text selection, which
						// would paint the transcript blue for the whole drag.
						e.preventDefault();
						rightPaneDragRef.current = {
							startX: e.clientX,
							startWidth: host.getBoundingClientRect().right - e.currentTarget.getBoundingClientRect().right,
						};
						setResizingRightPane(true);
					}}
				/>
			)}
			{rightPane?.kind === "attachments" && <PartBoundary what={panelTab === "files" ? t("This room's files") : panelTab === "memory" ? t("This room's memory") : t("This room's browser")} className="attachments-panel" drawnFrom={panelTab} onClose={() => setRightPane(besideNow())}><PanelCountsOf roomId={memoryTabRoom?.id} files={attachmentRows.length} notes={memoryTabRoom?.notes}><PanelRoom.Provider value={{ temporary: temporaryHere, asks: browserAsks }}><PlacesAtWork.Provider value={placesAtWork}>{panelTab === "memory" && memoryTabRoom
				? <MemoryPanel key={memoryTabRoom.id} status={memoryTabRoom} answering={persistentRoomInFlight} learning={memoryShown?.on} onSize={() => openRoomSettings("memory")} at={memoryAt ?? undefined} strip={{ filesLabel: "Files", onTab: choosePanelTab }} onClose={closeSidePanel} />
				: panelTab === "computer" && memoryTabRoom && clientContext?.sharedServer !== true
					? <BrowserPanel key={memoryTabRoom.id} roomId={memoryTabRoom.id} roomName={shownRoomName(memoryTabRoom.displayName) || memoryTabRoom.id} answering={persistentRoomInFlight} runs={runsNow} now={roomLossSaid ? undefined : roomDoesNow?.words} asking={browserAsks} talking={voice.inUse} full={browserFull} onFull={setBrowserFull} onAsk={(words) => { if (boxHolds(currentBox()) || !sendSuggested(words)) askFromBrowser(words); }} onPage={onBrowserPage} onHeld={setBrowserHeld} onTab={choosePanelTab} onClose={closeSidePanel} />
					: filesPanel}</PlacesAtWork.Provider></PanelRoom.Provider></PanelCountsOf></PartBoundary>}
			{rightPane?.kind === "side" && persistentChat && (
				<PartBoundary what="The side chat" className="attachments-panel" drawnFrom={persistentChat.agentId} onClose={() => setRightPane(besideNow())}><SideChatPane key={persistentChat.agentId} roomId={persistentChat.agentId} conversationId={persistentChat.conversationId} asked={sideAsked} writing={() => { const newest = itemsRef.current.at(-1); return newest?.kind === "assistant" && newest.streaming ? newest.text : ""; }} onHide={() => setRightPane(besideNow())} onClose={() => setRightPane(besideNow())} /></PartBoundary>
			)}
			{preview && <Preview content={preview.content} title={preview.title} type={preview.type} onClose={() => setPreview(null)} />}
			{rightPane?.kind === "report" && (
				<PartBoundary what="This report" className="attachments-panel" drawnFrom={rightPane.jobId} onClose={closePaneFile}><ReportPane
					key={rightPane.jobId}
					jobId={rightPane.jobId}
					words={rightPane.words}
					{...(rightPane.from ? { backLabel: backFromReport(rightPane.from), onBack: () => leaveReport(rightPane.from!, rightPane.jobId) } : phoneWidth ? { backLabel: backFromReport(undefined), onBack: closePaneFile } : {})}
					maximized={artifactMaximized}
					onToggleMaximize={() => setArtifactMaximized((m) => !m)}
					onClose={closePaneFile}
				/></PartBoundary>
			)}
			{rightPane?.kind === "changes" && (
				<PartBoundary what="This list" className="attachments-panel" drawnFrom={rightPane.steps[0]?.id ?? ""} onClose={() => setRightPane(besideNow())}><ChangesPanel
					key={rightPane.steps[0]?.id}
					roomId={rightPane.roomId}
					steps={rightPane.steps}
					onOpenFile={(path, showChanges) => attachmentAccess.onOpenFolderFile?.(path, showChanges) ?? Promise.resolve()}
					{...(rightPane.over ? { onBack: closePaneFile, backLabel: "Back to the report" } : phoneWidth ? { onBack: closePaneFile, backLabel: "Back to the chat" } : {})}
					onClose={() => setRightPane(besideNow())}
				/></PartBoundary>
			)}
			{rightPane?.kind === "artifactViewer" && (
				<PartBoundary what="This file" className="attachments-panel" drawnFrom={rightPane.artifact.relativePath} onClose={closeFileBesideChat}><ArtifactViewer
					taskId={rightPane.taskId}
					templateLabel={rightPane.templateLabel}
					artifact={rightPane.artifact}
					maximized={artifactMaximized}
					onToggleMaximize={() => setArtifactMaximized((m) => !m)}
					onClose={closeFileBesideChat}
					roomId={rightPane.roomId ?? persistentChat?.agentId}
					reloadNonce={viewerReloadNonce + (rightPane.again ?? 0)}
					versionsAt={answersEnded}
					{...(rightPane.place ? { place: rightPane.place } : {})}
					{...(rightPane.fromFiles ? { onBack: closePaneFile, ...(rightPane.fromChanges ? { backLabel: "Back to what changed" } : {}) } : {})}
					{...(rightPane.folderFile ? { folderFile: rightPane.folderFile, assetTitle: rightPane.folderFile.name, actions: (onAsWritten: (() => void) | undefined, menu: RoomMenuItem[]) => <FolderFileFooter menu={menu} file={rightPane.folderFile!} {...(onAsWritten ? { onAsWritten } : {})} />, about: aboutFolderFile(rightPane.folderFile), showChanges: rightPane.folderFile.showChanges === true, onWentBack: () => setRightPane({ ...rightPane, again: (rightPane.again ?? 0) + 1, folderFile: { ...rightPane.folderFile!, showChanges: false } }) } : {})}
					{...(rightPane.asset ? {
						assetTitle: rightPane.asset.title,
						about: aboutAsset(rightPane.asset, rightPane.artifact, rightPane.roomId),
						mayChange: changesAsset(rightPane.asset, rightPane.artifact, rightPane.roomId),
						onWentBack: () => setRightPane({ ...rightPane, again: (rightPane.again ?? 0) + 1 }),
						originLine: rightPane.asset.originLine,
						files: rightPane.asset.artifacts,
						onSelectFile: (file: { relativePath: string; extension: string }) => whenAsked(() => setRightPane({ ...rightPane, artifact: { relativePath: file.relativePath, extension: file.extension }, place: undefined })),
						actions: (onAsWritten: (() => void) | undefined, menu: RoomMenuItem[]) => (
							<AssetViewerFooter
								menu={menu}
								{...(onAsWritten ? { onAsWritten } : {})}
								taskId={rightPane.taskId}
								artifact={rightPane.artifact}
								roomId={rightPane.roomId ?? persistentChat?.agentId}
								summary={rightPane.asset?.summary}
								{...(rightPane.artifact.relativePath.startsWith("files/") && !rightPane.roomId ? { onSaveTo: () => setSaveAsPrompt({ shelfName: rightPane.artifact.relativePath.slice("files/".length) }) } : {})}
								{...(rightPane.asset?.orphan ? { onDelete: () => rightPane.asset && setAssetDeleteConfirm(rightPane.asset) } : {})}
								{...(!rightPane.roomId && rightPane.artifact.relativePath.startsWith("files/") ? { opens: roomShelfFiles.find((file) => `files/${file.name}` === rightPane.artifact.relativePath)?.opens ?? null } : {})}
							/>
						),
					} : {})}
				/></PartBoundary>
			)}
		</>
	);

	// Send now on a queued message cuts the running answer: someone who may not stop it gets none, and the message waits its turn.
	const lineHolds = clientContext.sharedServer === true && line.length > 0;
	// Its own task has the room: what is written waits on this page.
	const taskKeepsWords = roomTask !== null && clientContext.sharedServer !== true;
	// Why the newest message wasn't sent, until something is said after it: older ones only say that they weren't.
	const newestFailure = clientContext.sharedServer === true ? undefined : items.find((item) => item.id === newestFailureLineId(items));
	const failedNow = newestFailure?.kind === "system" && isHeldLine(newestFailure) ? newestFailure : null;
	// A phone without a connection can send nothing now.
	const shownQueued = queuedBubbles(outgoing, otherRooms(), !(stopShown && !stopOffered) && !lineHolds && !noConnection, clientContext.sharedServer === true && goesToLine(persistentRoomRunning, answeringOtherRef.current, line.length), answeringFor?.name ?? null, editingHeld)
		// With no answer to cut, one waiting for the room to take messages goes by itself.
		.map((each) => (messagesWait || taskKeepsWords) && !busy && !each.held && !each.asking ? { ...each, sendsNow: false, chord: false } : each)
		.map((each) => (noConnection && !each.held ? { ...each, caption: WAITS_FOR_CONNECTION_CAPTION } : each))
		.map((each) => (each.held ? { ...each, caption: ways.caption(each.id) ?? each.caption } : each))
		.map((each) => (failedNow && failedNow.returnedId !== undefined && each.notSent && (each.id === failedNow.returnedId || outgoing.some((message) => message.id === each.id && message.from === failedNow.returnedId)) ? { ...each, failed: failedNow } : each));
	const heldHere = heldPickFor(persistentChat);
	const switchingLock = persistentChat ? (heldHere?.lock ?? switchingToRef.current.get(`${persistentChat.agentId}\n${persistentChat.conversationId}`)) : undefined;
	const switchingToName = modelChangePending && switchingLock ? modelDisplayName(switchingLock) : null;
	// A step of this answer waits for the person's OK.
	const stepAsksNow = persistentRoomRunning && shownItems.some((item) => item.kind === "approval" && answersHere(item) && liveApprovalIds.has(item.requestId));
	// The questions the panel above the box shows, asked on this connection and still open, in the order they came.
	const panelAsks = shownItems.filter((item): item is Extract<ChatItem, { kind: "approval" }> => item.kind === "approval" && inAskPanel(item) && answersHere(item) && liveApprovalIds.has(item.requestId));
	// A room's own card waits: the no-folder line hides, so two Choose buttons never show together.
	// The room gave its browser over and goes on once it has it back.
	const browserWaitsNow = persistentRoomRunning && (openRoomWaits(shownItems) === "yours" || !!roomDoesNow?.yours);
	// Beside the chat the browser has Hand back in sight and the chat's line says what it means: neither the bar nor the box says it again.
	const browserCallsHere = browserWaitsNow && (!browserInPane || phoneWidth);
	// Its words point at the card's button, so they go with that card: "nothing has gone out" under a mail that went would have it sent twice.
	const boxNoticeShown = boxNotice?.about === undefined || boxNotice.about === heldAsks || panelAsks.some((ask) => ask.requestId === boxNotice.about) ? boxNotice : null;
	const roomAskWaiting = stepAsksNow && panelAsks.some((ask) => ROOM_ASK_KINDS.has(ask.uiKind));
	// The notice and the model control name a model no longer offered alike.
	const notOfferedName = roomModelNotOffered && !roomModelNotOffered.damaged ? roomModelNotOffered.model ?? currentPersistentStatus?.models?.conversation.chosen?.name : undefined;
	// Only this answer's: one an earlier answer left without an answer waits nowhere.
	const besideAsks = (beside || answersThere) && shownItems.slice(shownItems.map((item) => item.kind).lastIndexOf("user") + 1).some((item) => item.kind === "approval" && item.waitingFor !== undefined && "screen" in item.waitingFor);
	// Stop reaches the answer from any of the person's screens, and as every Stop it leaves what waits here unsent.
	const onStopThere = answersThere && persistentChat ? () => { holdWaiting(); void stopRoomBeside(persistentChat.agentId, persistentChat.conversationId).catch(() => {}); } : beside ? () => { if (wsRef.current?.readyState !== WebSocket.OPEN) return; holdWaiting(); wsRef.current.send(JSON.stringify({ type: "stop_beside" })); } : undefined;
	const openHereToo = answersThere ? { onOpenHere: () => void reloadMovedRoom() } : {};
	// A refused room asks again whenever its window comes to the front: its line went for that moment and came back.
	const refusedStands: { stands?: true } = stoppedAhead !== null || signedOutProvider !== null || roomModelNotOffered ? { stands: true } : {};
	const connectionStopped: ConnectionStopped | undefined = closedByFullSave
		? { line: recentSessionsHeadsUp(checkpointApprovalResult?.recentContextEntryCount, persistentChat?.displayName) ?? "", onReturnHome: () => void restAfterCheckpoint(), onMemorize: () => void memorizeAfterCheckpoint() }
		: turnLink === "elsewhere" && !answersThere
		? { line: `This room is now open ${atScreen(roomScreen ?? "window")}.`, onOpenHere: () => void reloadMovedRoom() }
		: besideAsks
		? { line: `This question waits ${atScreen(roomScreen ?? "window")}.`, onOpenHere: () => void reloadMovedRoom(), openHereLabel: "Answer here", onStopThere }
		: (beside || answersThere) && besideBrowser !== null
		? { line: `The room waits for you in its browser ${atScreen(roomScreen ?? "window")}${besideBrowser ? `: ${besideBrowser}` : "."}`, ...openHereToo, onStopThere }
		: beside || answersThere
		? { line: `Answering ${atScreen(roomScreen ?? "window")}.`, ...openHereToo, onStopThere }
		: roomTask
		? { line: onTaskLine(roomTask, taskKeepsWords), answering: true, ...(taskTakesTime ? {} : { unsaid: true }), ...(roomTask.runId && persistentChat && !viewOnly && roomControls(currentPersistentStatus?.sharing).changes ? { onStopThere: () => { void doWithJob({ roomId: persistentChat.agentId, id: roomTask.runId!, scheduled: true }, { do: "stop" }).catch(() => {}); } } : {}) }
		: turnLink === "answering"
		? { line: ROOM_STILL_ANSWERING_SENTENCE, answering: true }
		: roomMovedOn
		? { line: ROOM_MOVED_ON_SENTENCE, onReload: () => void reloadMovedRoom() }
		: opensAfterStop && turnSignedOutProvider === null
		? undefined
		: noAiHere && (stoppedProvider === "" || (stoppedProvider === null && roomModelNotOffered))
			? { line: "No AI is connected, so this room can't answer.", onSignIn: () => openSignIn(""), signInLabel: "Connect AI", ...refusedStands }
		: stoppedProvider !== null
		? { ...signedOutNotice(stoppedProvider, stopped, choosesModel, ways.ofNotice("signed-out"), ways.afterSignIn), ...refusedStands }
		: roomModelNotOffered && roomModelNotOffered.damaged
			// Both rows are chosen again in Room settings, General: the message box's panel changes one conversation only.
			? { line: roomModelsDamagedSentence(choosesModel), ...(choosesModel ? { onChooseModel: () => openRoomSettings("model"), chooseModelLabel: "Choose models" } : {}), ...refusedStands }
		: roomModelNotOffered
			// A shared server's notice leaves the ask to its button, or says who can for someone who can only chat.
			? { line: `${notOfferedName ?? "This room's model"} is no longer offered.${!choosesModel ? ` ${ROOM_MODEL_READ_ONLY_LINE}` : clientContext?.sharedServer || ways.ofNotice("not-offered") ? "" : " Choose another model to continue."}`, ...(ways.ofNotice("not-offered") ?? (choosesModel ? { onChooseModel: openModelPanel } : {})), ...refusedStands }
			: undefined;
	// What shuts the room to a message, however its connection stands: Send and Try again both go grey on it.
	const roomShutToMessages = closedByFullSave || roomMovedOn || turnLink !== "live" || modelChangePending;
	// Until the room is ready on this connection what is written waits above the box (held-send.ts): the room may still
	// change its connection, as right after an AI is connected, and a message on the old one came back as not sent.
	const sendUnavailable = !taskKeepsWords && (roomShutToMessages || !connected || catchingUp);
	// Send queues behind a running answer, which Try again cannot do; and a press waits for a connection that is opening, which Send does not.
	const tryAgainUnavailable = roomShutToMessages || (!connected && !catchingUp) || persistentRoomInFlight;
	const failureLineActions: FailureLineActions = {
		shared: clientContext.sharedServer,
		reviewsMemory: !!currentPersistentStatus && roomControls(currentPersistentStatus.sharing).changes && !nothingToMaintain(currentPersistentStatus.memoryStatus),
		choosesModel,
		tryAgainUnavailable,
		onTryAgain: tryAgainAfterFailure,
		onReviewMemory: () => void reviewMemoryFromRoom(),
		onChooseModel: openModelPanel,
		onReplaceKey: (provider) => openSignIn(provider),
		onOpenAiSetup: (provider) => openSignIn(provider),
		waysOn: ways.ofLine,
	};

	// Learning, in the + of the message box and only there; none for whoever can't change the room's settings.
	const learnsNot = memoryShown?.on ? memoryShown.paused : undefined;
	// Signing in is done in AI setup, which a paired phone can't open.
	const learnsNotBecause = learnsNot && (learnsNot === "sign-in" && clientContext.remote ? MEMORY_SIGN_IN_ON_THE_COMPUTER : MEMORY_PAUSED_UNTIL[learnsNot]);
	const learningRow: RoomMenuItem[] = !persistentChat || temporaryHere || !memorySwitchRoom || viewOnly || !roomControls(currentPersistentStatus?.sharing).changes ? [] : [{
		label: MEMORY_SWITCH_LABEL, icon: <BrainIcon />, on: memoryShown?.on === true, note: learnsNotBecause,
		title: persistentRoomInFlight ? MEMORY_SWITCH_WHILE_ANSWERING : memoryShown?.on ? MEMORY_SWITCH_ON_MEANS : MEMORY_SWITCH_OFF_MEANS,
		disabled: persistentRoomInFlight || !memoryShown,
		onPick: () => void flipMemory(persistentChat.agentId, !memoryShown?.on),
	}];
	/** What the person points at on the screen goes into the box of the chat they started from. */
	const pointInto = async (roomId: string) => {
		const picked = await shell()?.rooms.point?.(roomId).catch(() => null);
		if (!picked || persistentChatRef.current?.agentId !== roomId) return;
		for (const [at, each] of picked.entries()) {
			// On a Mac no picture comes along (pointing.ts in apps/desktop): it is the person's own to take.
			if (!each.picture && !wordsSayIt(each.words)) setExportNotice({ kind: "error", text: `${each.words ? "Only a few words" : "No words"} came from there. Show it as a picture: press ⌃⇧⌘4, drag over it, then press ⌘V here.` });
			if (!each.picture && !each.words) continue;
			const before = picked.slice(0, at).filter(({ title }) => title === each.title).length;
			void stageAttachment(await pickedFile(each, each.words, !each.picture || wordsSayIt(each.words) ? "words" : "picture", before + 1), true);
		}
		focusBoxAfterPress();
	};
	const addItems: RoomMenuItem[] = [
		{ label: "Add files", icon: <PaperclipIcon />, onPick: () => attachFileInputRef.current?.click() },
		...(persistentChat && shell()?.rooms.point ? [{ label: "From my screen", icon: <PointIcon />, onPick: () => void pointInto(persistentChat.agentId) }] : []),
		...learningRow,
	];

	const stoppedId = persistentRoomInFlight || viewOnly ? null : stoppedAnswerId(items);
	const sayInRoom = (words: string) => { sendMessage(words, { attachments: [], memoryOff: false }); focusBoxAfterPress(); };
	const stoppedAnswer = stoppedId === null ? null : { id: stoppedId, disabled: tryAgainUnavailable || catchingUp, onTryAgain: () => tryStoppedAgain(stoppedId) };

	// A scheduled task's message is its own to send again, from its row.
	const lastAsked = persistentRoomInFlight || viewOnly || inLinkedRoom || !persistentChat ? -1 : items.map((item) => item.kind).lastIndexOf("user"), askedLast = items[lastAsked];
	const lastSaid = askedLast?.kind === "user" && !sentByTask(askedLast) ? items.slice(lastAsked + 1).filter((item) => item.kind === "assistant" && item.text.trim() !== "").at(-1) : undefined;
	const notDoneAnswer = lastSaid ? { id: lastSaid.id, disabled: tryAgainUnavailable || catchingUp || messagesWait, onTryAgain: () => tryStoppedAgain(lastSaid.id) } : null;

	const askedForYes = persistentRoomInFlight || viewOnly || clientContext.sharedServer || inLinkedRoom || roomAskWaiting || !persistentChat ? null : answerForYes(items);
	const yesToAnswer = askedForYes && { ...askedForYes, disabled: tryAgainUnavailable || catchingUp || messagesWait, onSay: (words: string) => { if (sendSuggested(words)) focusBoxAfterPress(); } };

	// Clearing the screen deletes nothing: only a room that is one continuous chat has it, once something stands there.
	const onClearScreen = oneChat && !viewOnly && roomControls(currentPersistentStatus?.sharing).changes && onScreen.some((part) => part.items.length > 0) ? () => { setEarlierOpen(false); clearScreen(chatParts.flatMap((part) => part.items).at(-1)?.id); } : undefined;
	// What a person can do with the conversation where the room's name opens no settings: under the ⋯.
	const chatActions: RoomMenuItem[] = !persistentChat ? [] : [
		...(linkedWords ? [{ label: linkedWords.startFresh.label, icon: <TrashIcon />, title: linkedWords.startFresh.hint, danger: true, onPick: () => void mementoPersistentThread(linkedWords.startFresh) }]
			: !roomControls(currentPersistentStatus?.sharing).changes || (oneChat && viewOnly) ? []
			: [
				...(onClearScreen ? [{ label: CLEAR_SCREEN, icon: <ReloadIcon />, note: CLEAR_SCREEN_LINE, disabled: persistentRoomInFlight, onPick: onClearScreen }] : []),
				clientContext.sharedServer ? { label: "Forget", icon: <TrashIcon />, title: "Forget this conversation and start fresh. Nothing is saved to memory", danger: true, onPick: () => void mementoPersistentThread() } : { label: DELETE_CONVERSATION, icon: <TrashIcon />, danger: true, onPick: () => void mementoPersistentThread() },
			]),
	];

	/** Open, the panel has its own way to close, at the same spot. */
	const panelOpener = (!rightPane || rightPane.kind === "side") && !(phoneWidth && memoryTabRoom) && <PanelOpener working={memoryTabRoom ? placesAtWork.computer : undefined} onNear={readPanelAhead} onOpen={() => openSidePanel(memoryTabRoom ? (roomPlaces.includes(panelTab) ? panelTab : roomPlaces[0]!) : "files")} />;
	return withSidebar(
		<YesToAnswer.Provider value={yesToAnswer}>
		<StoppedAnswer.Provider value={stoppedAnswer}>
		<NotDoneAnswer.Provider value={notDoneAnswer}>
		<SideChatHere onAsk={sideOffered ? openSideChat : null}>
		<SayInRoom.Provider value={tryAgainUnavailable || catchingUp || busy ? null : sayInRoom}>
		<DeleteFromHere.Provider value={oneChat && !viewOnly && !deleteWaits && roomControls(currentPersistentStatus?.sharing).changes ? deleteFromHere : null}>
		<RoomAsksContext.Provider value={roomAsks}>
		<RoomReadOnly.Provider value={!roomControls(currentPersistentStatus?.sharing).changes}>
		<RoomLinesContext.Provider value={roomLines}>
		<AskedAnswers.Provider value={askedAnswers}>
		<NotesWays.Provider value={callNotes.ways}>
		<OpenRoomFile.Provider value={persistentChat ? attachmentAccess : null}>
		<StoppedQuestionArea
			status={persistentChat && !inLinkedRoom ? currentPersistentStatus : null}
			items={drawn.at(-1)!.items}
			viewOnly={viewOnly}
			off={sendUnavailable || persistentRoomInFlight}
			existingNames={attachmentAccess.existingNames}
			send={(message) => {
				let sent = false;
				onceFilesKnown(message.attachments, (allThere) => {
					if (allThere) sent = sendMessage(message.text, { attachments: message.attachments, againOf: message.id, memoryOff: false });
					else setBoxNotice((was) => ({ key: (was?.key ?? 0) + 1, words: NOT_SENT_AGAIN }));
				});
				return sent;
			}}
			gone={(roomId, left) => {
				setPersistentAgentStatuses((statuses) => statuses.map((status) => (status.id === roomId ? withStoppedQuestion(status, left) : status)));
				setPersistentAgentStatus((status) => (status?.id === roomId ? withStoppedQuestion(status, left) : status));
			}}
			reread={() => void refreshPersistentAgentStatus()}
		>
		<InRoomChatShellView
			{...(smallWindow ? {} : { onHome: phoneApp ? () => backFromRoom((route) => void followRoute(route)) : goHome })}
			// A pass to another room shows that room's frame from the press, with the sidebar, while this one's leave runs.
			sidebar={covering ? null : roomsSidebar({ page: "room", roomId: sidebarRoomId })}
			covering={covering}
			openAt={openAt && openAt.conversationId === persistentChat?.conversationId ? openAt.place : undefined}
			withPreview={false}
			workbenchRef={workbenchRef}
			workbenchClassName={`${rightPaneVisible ? (artifactPaneMaximized ? `with-right-pane artifact-pane-maximized${panelLies ? " panel-lies" : ""}` : "with-right-pane") : ""}${resizingRightPane ? " pane-resizing" : ""}${rightPane?.kind === "attachments" || rightPane?.kind === "artifactViewer" || rightPane?.kind === "report" || rightPane?.kind === "changes" || rightPane?.kind === "side" ? " with-file-pane" : ""}${persistentChat && !inLinkedRoom && rightPane?.kind === "attachments" && linesAside(persistentChat.agentId, panelTab) ? " lines-aside" : ""}`}
			workbenchStyle={workbenchStyle}
			activeDisplay={shownRoom ? whoseRoomLabel(shownRoom, linkedRoomTeam ? linkedRoomTeam.sharing : currentPersistentStatus?.sharing) : ""}
			roomId={persistentChat?.agentId ?? null}
			roomNow={stepAsksNow || (!viewOnly && openRoomJobAsks) ? "waits" : browserWaitsNow ? (browserCallsHere ? "yours" : "yours-beside") : !roomLossSaid && (busy || stopShown || roomTask) ? "works" : null}
			roomsWaiting={roomsWaitingBut(persistentChat?.agentId)}
			{...(phoneWidth && persistentChat && memoryTabRoom && !smallWindow ? { places: { current: rightPane?.kind === "attachments" ? panelTab : "chat", places: roomPlaces, onGo: (place) => { if (place === "chat") setRightPane(null); else openSidePanel(place); } } } : {})}
			{...(changesRoom && !smallWindow ? { onSettings: () => openRoomSettings() } : {})}
			// The header's spinner shows as long as Stop does.
			busy={busy || stopShown}
			usage={usage}
			contextHealth={persistentChat ? contextHealth : null}
			currentModelLabel={currentModel.name}
			currentModelProvider={currentModel.provider}
			topbarActions={
				persistentChat && smallWindow ? (roomWindow ? <><RoomWindowActions roomId={persistentChat.agentId} />{!phoneWidth && panelOpener}</> : <SmallWindowActions roomId={persistentChat.agentId} />)
					: persistentChat
					? (
						<>
							{currentPersistentStatus && !inLinkedRoom && roomTopbarControlsFor(currentPersistentStatus).map(({ id, Control }) => <Control key={id} status={currentPersistentStatus} />)}
							{/* Gated on being IN a room, not on the polled status list:
							    a stale or empty list is exactly the stuck-room case
							    Forget exists to rescue, and the button vanishing then
							    would be the worst possible moment to lose it. Only a
							    role the status names (a member's) hides it. */}
							{!changesRoom && <RoomMenu items={[
								...(currentPersistentStatus?.exists && !inLinkedRoom ? [{ label: ROOM_SETTINGS_LABEL, icon: <GearIcon />, title: `${ROOM_SETTINGS_LABEL}: ${roomSettingsChordHint()}`, onPick: () => openRoomSettings() }] : []),
								...chatActions,
							]} />}
							{/* Open, the panel has its own way to close; on a phone it is one of the tabs under this bar. Over a side chat they stay, so that what they open can give it back. */}
							{panelOpener}
						</>
					)
					: undefined
			}
			composerAttachSlot={
				persistentChat ? (
					<>
						{addItems.length > 1 ? <RoomMenu label="Add" mark={<PlusIcon size={18} />} items={addItems} />
							: <button type="button" className="rs-btn rs-btn-icon room-menu-button" aria-label="Add files" title="Add files" onClick={() => attachFileInputRef.current?.click()}><PlusIcon size={18} /></button>}
						<input
							ref={attachFileInputRef}
							type="file"
							multiple
							className="composer-attach-input"
							onChange={(e) => {
								for (const file of Array.from(e.target.files ?? [])) void stageAttachment(file);
								e.target.value = "";
							}}
						/>
					</>
				) : null
			}
			composerRememberSlot={
				persistentChat ? (
					<>
						{linkedWords && <button type="button" className="rs-btn rs-btn-sm rs-btn-wraps" disabled={!currentThreadHasUserInput || persistentRoomInFlight} onClick={() => setProposeOpen(true)}>{linkedWords.proposeForMemory}</button>}
						{roomControls(currentPersistentStatus?.sharing).changes && !rememberGone(clientContext) && <CheckpointSplitButton
							hasUserInput={currentThreadHasUserInput}
							inFlight={persistentRoomInFlight}
							skipsPreview={rememberSkipsPreview}
							onQuickCheckpoint={() => void runQuickCheckpoint()}
							onOpenFullCheckpoint={() => { setCheckpointQuickRequested(false); setCheckpointQuickBlockedReasons(null); setCheckpointPreviewOpen(true); }}
						/>}
					</>
				) : null
			}
			worksIn={worksIn}
			roomMay={roomMay}
			composerModelSlot={persistentChat ? (placement) => (
				<div className="composer-under-controls">
					{/* The model pick is an HTTP route, so the control stays usable while
					    the socket is down; only the effort slider waits for it. An effort
					    pick in the blink of a socket swap is queued and delivered when the room binds. */}
					{!(noAiHere && persistentChat.model.provider === NO_MODEL_YET.provider) && <ModelPickControl
						placement={placement}
						plain
						agentId={persistentChat.agentId}
						conversationId={persistentChat.conversationId}
						open={modelPanelOpen}
						onOpenChange={setModelPanelOpen}
						current={persistentChat.model}
						currentName={persistentChat.model.provider === NO_MODEL_YET.provider ? "Choose a model" : notOfferedName ?? listedHere?.model?.name ?? (runningModelName && runningModelName.provider === persistentChat.model.provider && runningModelName.model === persistentChat.model.model ? runningModelName.name : undefined)}
						held={heldHere && { ...heldHere.lock, level: heldHere.level }}
						effort={roomEffort ?? readEffortPayload(listedHere?.effort)}
						// A held pick keeps its level with it. A switch on the wire with no
						// held pick (the page left and came back) has nowhere to keep one: a
						// level sent now would be judged against the model being left.
						effortDisabled={!connectedForChrome || (modelChangePending && !heldHere)}
						readOnly={!roomControls(currentPersistentStatus?.sharing).changes}
						onPick={pickConversationModel}
						onEffort={selectRoomEffort}
						onTooLong={askModelSwitch}
						shortening={shortening}
					/>}
				</div>
			) : undefined}
			connected={connectedForChrome}
			reconnectState={roomReconnectState}
			lossSaid={roomLossSaid && !noConnection}
			workUnseen={roomLossSaid && persistentRoomRunning}
			onReconnect={retryRoomReconnectNow}
			connectionStopped={connectionStopped}
			items={drawn.at(-1)!.items}
			onEarlierMessages={cleared ? () => setEarlierOpen(true) : undefined}
			earlier={earlier && earlier.key === earlierKey ? { parts: drawn.slice(0, -1), more: earlier.more && !cleared, unwritten: !!currentPersistentStatus && !currentPersistentStatus.lastMessage && !currentPersistentStatus.lastUsedAt, onLoad: loadEarlier } : undefined}
			pendingConsultIds={pendingConsultItemIds}
			attachmentAccess={attachmentAccess}
			newFrom={newFrom}
			teamNotes={teamNotes}
			learnedLines={learnedLines}
			forgottenRows={forgottenRows}
			waitingNotes={waitingNotesHere}
			composerNotes={composerNotes}
			composerVoice={voice.composer && { ...voice.composer, panel: voice.composer.panel ?? callNotes.panel }}
			readAloud={aloud.reader}
			initialNote={composerPrefill.note}
			onNoteChange={setBoxNote}
			failureLineActions={failureLineActions}
			answerDrawnAtOnceId={answerDrawnAtOnceId}
			catchingUp={catchingUp}
			stepsElsewhere={turnLink === "elsewhere" || beside}
			earlierStepsLater={followedTurn !== null && followedTurn.heldBeforeNext === null && (turnLink === "live" || turnLink === "reconnecting")}
			edit={lastMessageEdit}
			statusLine={shortening || (readyingHere && readyingShortened === readyingHere) ? SHORTENING_LINE : readyingHere ? gettingReadyLine(readyingHere.name) : null}
			taskRuns={roomTask && taskTakesTime ? roomTask.name ?? null : null}
			composerOverlaySlot={
				<ToastStack toasts={roomToasts} />
			}
			onOpenTaskArtifact={(taskId, relativePath) => {
				const extension = relativePath.includes(".") ? relativePath.slice(relativePath.lastIndexOf(".")).toLowerCase() : "";
				const item = itemsRef.current.find((it): it is Extract<ChatItem, { kind: "task" }> => it.kind === "task" && it.taskId === taskId);
				openArtifactViewer(taskId, item?.templateLabel ?? "visual", { relativePath, extension });
			}}
			empty={chatEmpty}
			chatStartSlot={temporaryHere && persistentChat ? <TemporaryChatStart onEnd={viewOnly ? undefined : () => roomWays.end(persistentChat.agentId).catch(() => undefined)} /> : undefined}
			emptySlot={persistentChat && firstWords?.agentId === persistentChat.agentId ? <FirstWords words={firstWords.words} at={firstWords.at} /> : persistentChat && !temporaryHere ? (
				<EmptyChat
					key={persistentChat.agentId}
					id={persistentChat.agentId}
					name={persistentChat.displayName}
					notes={roomStatusOf(persistentChat.agentId)?.notes}
					onSay={sendSuggested}
					onFill={askFromBrowser}
					{...(computerOnlyControls && !viewOnly && !inLinkedRoom && offersFolder(persistentChat.agentId) ? { onFolder: () => void chooseFolderForNudge(persistentChat.agentId) } : {})}
					waits={shownQueued.length > 0}
				/>
			) : undefined}
			onSend={send}
			onStop={pickReadying ? stopPick : stopTurn}
			onSendHeld={sendHeld}
			heldEdit={editingHeld}
			onSendNow={sendNowFromBox}
			mailWaits={stepAsksNow && panelAsks[0]?.parts !== undefined}
			onSendQueuedNow={() => sendQueuedNow()}
			queueRefusal={busy || messagesWait || taskKeepsWords || turnCancelling || persistentRoomInFlight ? queueRefusal : undefined}
			onEscapeStop={() => {
				if (pickReadying && connected) {
					stopPick();
					return true;
				}
				if (!stopOffered || persistentRoomCancelling || !connected || catchingUpOnAnswer || turnLink !== "live") return false;
				stopTurn();
				return true;
			}}
			queued={besideQueued.length > 0 ? [...besideQueued.map(({ id, text }) => ({ id, text, held: false, takeBack: false, chord: false, sendsNow: false, caption: `Queued ${atScreen(roomScreen ?? "window")}`, notSent: false, sendWords: "", files: [] })), ...shownQueued.filter((own) => !besideQueued.some(({ id }) => id === own.id))] : shownQueued}
			askedSize={`${consultState.phase} ${consultState.text.length} ${consultState.table?.comparing} ${consultState.table?.seats.reduce((size, seat) => size + seat.text.length, 0)}`}
			askedSlot={askedInChat() && consultState.targetRoomId && consultState.phase !== "none" ? (
				<AskedRoom
					id={`asked ${consultState.consultId}`}
					room={askedRoomName(consultState, !otherRooms().has(consultState.targetRoomId))}
					question={consultState.question ?? ""}
					answer={consultState.text}
					table={consultState.table}
					onSkip={(what) => wsRef.current?.readyState === WebSocket.OPEN && wsRef.current.send(JSON.stringify({ type: "consult_abort", consultId: consultState.consultId, skip: what }))}
					end={askedEnd(consultState, !otherRooms().has(consultState.targetRoomId))}
					onStop={() => dispatchConsult({ type: "abort_requested" })}
					onAskAgain={askConsultAgain}
					onRemove={() => dispatchConsult({ type: "dismiss" })}
				/>
			) : null}
			needsSlot={persistentChat && !persistentRoomRunning ? needsFolder(currentPersistentStatus ?? undefined, persistentChat.agentId, shownItems) : null}
			queuedActions={queuedActions}
			heldWaits={sendUnavailable}
			heldStays={!connected || catchingUp}
			waitingLine={line}
			waitingLineActions={lineActions}
			othersWrite={clientContext.sharedServer === true}
			sentHere={sentHere}
			stopVisible={(stopOffered && !roomTask && !roomLossSaid) || pickReadying}
			stopDisabled={pickReadying ? !connected : persistentRoomCancelling || (persistentRoomInFlight && !connected) || catchingUpOnAnswer || turnLink === "reconnecting"}
			stopLabel="Stop"
			textareaRef={textareaRef}
			composerPlaceholder={composerHint({
				room: shownRoom,
				asking: labelledNames(boxAsking, mentionCandidates, persistentChat?.agentId ?? ""),
				asToday: !!connectionStopped,
				connected: connectedForChrome && !noConnection,
				dials: roomReconnectState !== "idle" || noConnection,
				lossSaid: roomLossSaid,
				elsewhere: turnLink === "elsewhere",
				switchingTo: switchingToName,
				stopping: persistentRoomCancelling,
				roomAsk: stepAsksNow && clientContext.remote && panelAsks.some(answeredAtComputer) ? "at-computer" : stepAsksNow && panelAsks.length > 0 ? "here" : null,
				stepAsks: stepAsksNow,
				answersJob: boxAnswersJob,
				answering: persistentRoomRunning,
				yoursInBrowser: browserCallsHere,
				onCall: voice.onCall,
				answeringFor,
				lineWaits: lineHolds,
				keys: isTouchScreen() ? "touch" : isMacPlatform() ? "mac" : "windows",
				narrow: phoneWidth,
				...(linkedWords ? { askRoom: linkedWords.ask } : {}),
				...(temporaryHere ? { askRoom: () => "Ask anything…" } : {}),
				...(notesInBox && noteBox ? { askRoom: noteBox.words.ask, whileAnswering: noteBox.words.whileAnswering } : {}),
			})}
			sendUnavailable={sendUnavailable}
			initialDraftValue={composerPrefill.text || undefined}
			initialAsking={composerPrefill.asking}
			initialDraftBegun={composerPrefill.begun}
			onAskingChange={setBoxAsking}
			initialAnswers={composerPrefill.answers}
			initialQuotes={composerPrefill.quotes}
			onAnswersChange={setBoxAnswers}
			onAnswer={answerJob}
			onQuestionGone={sayQuestionGone}
			composerNotice={boxNoticeShown}
			draftResetKey={composerResetNonce}
			composerAllowEmptySend={stagedAttachments.length > 0}
			composerFiles={stagedAttachments}
			composerSendWaits={sendWaits(stagedAttachments.filter((entry) => entry.status === "uploading").length, stagedAttachments.length > 0 && !taskKeepsWords && !lineTakesMessage() ? (busy || turnCancelling || persistentRoomInFlight ? "answer" : messagesWait ? "shortening" : catchingUp ? "opening" : null) : null)}
			composerFilesNotIn={filesNotIn}
			composerStops={stops}
			composerStagingSlot={persistentChat && stagedAttachments.length > 0 ? (
				<StagedFiles files={stagedAttachments} onOpen={attachmentAccess.onOpen} onRemove={(file) => void unstageAttachment(file)} />
			) : undefined}
			composerOnPasteFiles={persistentChat ? stagePastedFiles : undefined}
			mention={persistentChat ? {
				// A linked room asks no other room, and its "/" list is its room's skills (room-additions.ts, addLinkedRoom).
				candidates: inLinkedRoom ? [] : mentionCandidates,
				currentRoomId: inLinkedRoom && linkedRoom ? linkedRoom.roomId : persistentChat.agentId,
				// While the room answers, a question to the room on the label waits as a queued message and goes when the answer ends.
				busy: false,
				busyTitle: "",
				onConsultRequest: requestConsult,
				several: clientContext.sharedServer !== true,
				// While a consult card is docked (a shared server), a composer @-mention is refused visibly: the card is the place
				// to follow up, so the line names the docked room. In the chat on the desktop, only while one is being asked.
				activeConsultDisplayName: (!askedInChat() ? consultState.phase !== "none" : consultState.phase === "streaming" || consultState.phase === "done") ? (consultState.targetDisplayName ?? consultState.targetRoomId) : null,
				refusedLine: answersWaitingFull() ? said(ANSWERS_WAITING_FULL) : null,
			} : undefined}
			onResolveApproval={resolveApproval}
			onApprovalPreview={openApprovalPreview}
			aboveComposerSlot={persistentChat ? (
				<>
					{(() => {
						// The switch between a room and the person's linked room (room-additions.ts); none on the desktop.
						const def = linkedRoomDef();
						if (!def) return null;
						const roomId = inLinkedRoom && linkedRoom ? linkedRoom.roomId : persistentChat.agentId;
						// Drawn again when the room comes to be shared with someone, or no longer is: whether it shows may change.
						const shared = currentPersistentStatus?.sharing?.withOthers === true;
						return <def.Switch key={`${roomId}:${shared}`} roomId={roomId} linked={inLinkedRoom} onOpen={(toLinked) => { window.location.hash = appRouteHash(toLinked ? { screen: "room", agentId: roomId, linked: true } : { screen: "room", agentId: roomId }); }} />;
					})()}
					{/* A room without a folder says so in the chat, once a task needs it (needsSlot). */}
					{!roomAskWaiting && !stoppedNoticeShows(connectionStopped, connectedForChrome, roomReconnectState) && folderGone(persistentChat.agentId)}
					{ways.back && !viewOnly && !stoppedNoticeShows(connectionStopped, connectedForChrome, roomReconnectState) && <BackToOwnAi {...ways.back} />}
					{/* What the room offers about one of its tasks. */}
					{!chatEmpty && !roomAskWaiting && !inLinkedRoom && !clientContext.sharedServer && <ReportOfferLine key={`days ${persistentChat.agentId}`} roomId={persistentChat.agentId} />}
					<SpendingNotice key={persistentChat.agentId} roomId={persistentChat.agentId} answering={persistentRoomRunning} refused={spendingRefused} />
					{!askedInChat() && <ConsultDock
						state={consultState}
						roomGone={!!consultState.targetRoomId && !otherRooms().has(consultState.targetRoomId)}
						onMinimize={() => dispatchConsult({ type: "minimize" })}
						onOpen={() => dispatchConsult({ type: "open" })}
						onStop={() => dispatchConsult({ type: "abort_requested" })}
						onDismiss={() => dispatchConsult({ type: "dismiss" })}
						onTransfer={transferConsultToThread}
						onFollowUp={handleConsultFollowUp}
						onAskAgain={askConsultAgain}
					/>}
					<RemindersHere key={`due ${persistentChat.agentId}`} roomId={persistentChat.agentId} />
					<RoomJobsDock key={`jobs ${persistentChat.agentId}`} roomId={persistentChat.agentId} roomName={shownRoomName(persistentChat.displayName) || "This room"} roomAsks={stepAsksNow} queued={shownQueued.length > 0} onCall={voice.onCall} empty={chatEmpty} />
					{/* Last, so the room's question sits right above the box. */}
					<AskPanel asks={panelAsks} roomName={shownRoomName(persistentChat.displayName) || "This room"} queued={shownQueued.length > 0} runningCommand={panelAsks.length > 0 ? commandRunningNow(items) : null} onResolve={resolveApproval} />
				</>
			) : undefined}
			previewSlot={rightPaneSlot}
			checkpointPreviewSlot={(() => {
				const linked = inLinkedRoom && persistentChat && linkedRoom ? linkedRoomDef() : null;
				if (linked && persistentChat && linkedRoom && sendToTeamAnswer) return <linked.SendToTeam roomId={persistentChat.agentId} answerId={sendToTeamAnswer} onClose={() => setSendToTeamAnswer(null)} />;
				if (linked && persistentChat && linkedRoom && proposeOpen) return <linked.ProposeForMemory roomId={persistentChat.agentId} teamId={linkedRoom.roomId} conversationId={persistentChat.conversationId} onClose={() => setProposeOpen(false)} />;
				return null;
			})() || checkpointPreviewOpen && persistentChat && <CheckpointPreviewShell chat={persistentChat} itemCount={items.length} rememberText={checkpointRememberText} density={checkpointDensity} proposal={checkpointProposal} loading={checkpointProposalLoading} progress={checkpointProgress} onCancelGenerate={() => cancelCheckpointProposal()} error={checkpointProposalError} notice={checkpointProposalNotice} onChooseModel={() => openRoomSettings("model")} onSignIn={(provider) => openSignIn(provider ?? persistentChat.model.provider)} approvalLoading={checkpointApprovalLoading} approvalError={checkpointApprovalError} approvalResult={checkpointApprovalResult} quickRequested={checkpointQuickRequested} skipsPreview={rememberSkipsPreview} quickBlockedReasons={checkpointQuickBlockedReasons} consultRunning={consultState.phase === "streaming"} pendingConsultHandoffCount={pendingHandoffs.filter((block) => !isSpecialistHandoffBlock(block)).length} pendingTaskHandoffCount={pendingHandoffs.filter(isSpecialistHandoffBlock).length} approvedFields={checkpointFields} onFieldsChange={(fields) => { if (checkpointProposal) setCheckpointEdits({ key: checkpointEditsKey(checkpointProposal), fields }); }} onRememberTextChange={(text) => { setCheckpointRememberText(text); setCheckpointProposal(null); setCheckpointProposalError(null); setCheckpointProposalNotice(null); setCheckpointApprovalError(null); setCheckpointApprovalResult(null); }} onDensityChange={(next) => { setCheckpointDensity(next); setCheckpointProposal(null); setCheckpointProposalError(null); setCheckpointProposalNotice(null); setCheckpointApprovalError(null); setCheckpointApprovalResult(null); }} onGenerate={generateCheckpointProposal} onApprove={approveCheckpointProposal} onDiscard={() => { discardCheckpointProposalOnServer(); setCheckpointEdits(null); setCheckpointProposal(null); setCheckpointProposalError(null); setCheckpointProposalNotice(null); setCheckpointApprovalError(null); setCheckpointApprovalResult(null); setCheckpointQuickRequested(false); setCheckpointQuickBlockedReasons(null); setCheckpointPreviewOpen(false); }} onContinueAfterCheckpoint={continueAfterCheckpoint} onRestAfterCheckpoint={restAfterCheckpoint} onMemorizeAfterCheckpoint={memorizeAfterCheckpoint} onClose={() => { if (roomFilledBy(checkpointApprovalResult)) void restAfterCheckpoint(); else setCheckpointPreviewOpen(false); }} />}
			globalOverlaySlot={
				<>
					{roomSettingsOpen && currentPersistentStatus && (
						<RoomSettingsModal status={currentPersistentStatus} answering={persistentRoomInFlight} initialPane={roomSettingsPane} mayDo={computerOnlyControls ? { typesPath: rightsTyped, onChanged: roomFolders?.onRightsChanged } : clientContext.sharedServer ? undefined : "at-computer"} onClose={() => { setRoomSettingsOpen(false); backToMayDoList(); }} onArchive={archivePersistentAgentRoom} onPurge={purgePersistentAgentRoom} onRefresh={refreshPersistentAgentStatus} onDeleteOpen={persistentChat ? mementoPersistentThread : undefined} onClearScreen={onClearScreen} onNewRoom={newRoomFrom(currentPersistentStatus)} onMementoApplied={leaveRoomAfterMemento} onOpenRoom={(roomId) => { setSettingsOverlay(null); void followRoute({ screen: "room", agentId: roomId }); }} />
					)}
					{modelSwitchAsk && persistentChat && modelSwitchAsk.agentId === persistentChat.agentId && modelSwitchAsk.conversationId === persistentChat.conversationId && (
						<ModelSwitchWindow
							modelName={modelSwitchAsk.name}
							roomName={persistentChat.displayName}
							answering={persistentRoomInFlight}
							waitingConversations={currentPersistentStatus?.memoryStatus?.recentContextCount ?? null}
							onCancel={() => setModelSwitchAsk(null)}
							onSwitch={() => confirmModelSwitch(true)}
							onRemember={() => confirmModelSwitch(false)}
						/>
					)}
					{assetDeleteConfirm && <AssetDeleteDialog title={assetDeleteConfirm.title} onDelete={() => { const row = assetDeleteConfirm; setAssetDeleteConfirm(null); if (row) void deleteAssetRow(row); }} onCancel={() => setAssetDeleteConfirm(null)} />}
					{fileToMove !== null && <FileToRoomDialog fileName={fileToMove} rooms={roomsToMoveTo} onPut={(room, keep) => void putFileInRoom(fileToMove, room, keep)} onCancel={() => setFileToMove(null)} />}
					{saveAsPrompt && <SaveAsDialog shelfName={saveAsPrompt.shelfName} onSave={(chosenName) => { const prompt = saveAsPrompt; setSaveAsPrompt(null); if (prompt) void saveViewerFileToFolder(prompt.shelfName, undefined, chosenName); }} onCancel={() => setSaveAsPrompt(null)} />}
					{exportCollision && <ExportCollisionDialog collision={exportCollision} onClose={() => setExportCollision(null)} />}
					{newRoomDialog && persistentChat?.agentId === newRoomDialog.roomId && (
						<NewRoomFromRoomDialog
							roomId={newRoomDialog.roomId}
							onClose={() => setNewRoomDialog(null)}
							onCreated={(roomId, stillOpen) => {
								void refreshPersistentAgentStatus();
								if (!stillOpen) return;
								setNewRoomDialog(null);
								openRoomById(roomId);
							}}
						/>
					)}
				</>
			}
		/>
		</StoppedQuestionArea>
		</OpenRoomFile.Provider>
		</NotesWays.Provider>
		</AskedAnswers.Provider>
		</RoomLinesContext.Provider>
		</RoomReadOnly.Provider>
		</RoomAsksContext.Provider>
		</DeleteFromHere.Provider>
		</SayInRoom.Provider>
		</SideChatHere>
		</NotDoneAnswer.Provider>
		</StoppedAnswer.Provider>
		</YesToAnswer.Provider>,
		covering ? passScreen() : null,
		persistentChat && currentPersistentStatus ? { id: persistentChat.agentId, name: shownRoomName(persistentChat.displayName), ask: askFromConnect, folder: () => void chooseFolderForNudge(persistentChat.agentId) } : null,
	);
}

