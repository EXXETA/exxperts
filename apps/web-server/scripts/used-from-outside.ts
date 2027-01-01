// What nothing here uses, but a program built on the app does: the way in for its own pages, and for its work on rooms
// several people share. `npm run check:unused` counts these as used, and the type check says if one of them is gone.
export { listClaimableScheduledPromptBackgroundRuns, updateBackgroundRun } from "../src/background-runs.js";
export { resetForgetSweepForTests } from "../src/forget-erase.js";
export { flushMemoryUse } from "../src/memory-use.js";
export { createLinkedPersistentAgentRoot } from "../src/persistent-agent-create.js";
export { forgetConversationAgain } from "../src/persistent-agent-forget.js";
export { removeShelfReadingCacheEntry } from "../src/persistent-room-shelf.js";
export { applyHeldDeletions, deleteWordsOf, dropGarbledLeftovers, endWithdrawnOffers, holdWaitingOfEverywhere, withdrawnOffersIn, writersOfWords } from "../src/room-held-words.js";
export { endQuestionsOf, holdWordsAwayEverywhere } from "../src/room-live-sessions.js";
export { scheduledRunTimeLimitSentence } from "../src/scheduled-prompt-background-execution.js";
export { emptiedConnectorEntry, storedValuesOf, storesOnlySealablePlaces } from "../src/stored-values.js";
export { addSettingsSection } from "../../web-ui/src/components/settings-overlay.js";
export { addLinkedRoom, addNoteBox, addNoteView, addRoomSettingsPane, addRoomTopbarControl } from "../../web-ui/src/room-additions.js";
