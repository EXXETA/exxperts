// Core session management

// Config paths
export { defaultThinkingLevelOf } from "./core/defaults.js";
export { getAgentDir, getModelsPath, VERSION } from "./config.js";
export {
	buildOpenAiCompatibleSetupPlan,
	writeOpenAiCompatibleSetupFiles,
	type OpenAiCompatibleModelCapabilities,
	type OpenAiCompatibleSetupConfig,
	type OpenAiCompatibleSetupPlan,
} from "./cli/setup-openai-compatible.js";
export {
	AgentSession,
	type AgentSessionConfig,
	type AgentSessionEvent,
	type AgentSessionEventListener,
	type ModelCycleResult,
	type ParsedSkillBlock,
	type PromptOptions,
	parseSkillBlock,
	type SessionStats,
	statusAskedAgainByProvider,
} from "./core/agent-session.js";
// Auth and model registry
export {
	type ApiKeyCredential,
	type AuthCredential,
	type AuthStatus,
	AuthStorage,
	type ClaudeCodeCredential,
	type CopilotProgramCredential,
	type AuthStorageBackend,
	AuthStorageNotSavedError,
	FileAuthStorageBackend,
	InMemoryAuthStorageBackend,
	type OAuthCredential,
	type StoredTextCodec,
} from "./core/auth-storage.js";
// Compaction
export {
	type BranchPreparation,
	type BranchSummaryResult,
	type CollectEntriesResult,
	type CompactionResult,
	type CutPointResult,
	calculateContextTokens,
	collectEntriesForBranchSummary,
	compact,
	DEFAULT_COMPACTION_SETTINGS,
	estimateTokens,
	type FileOperations,
	findCutPoint,
	findTurnStartIndex,
	type GenerateBranchSummaryOptions,
	generateBranchSummary,
	generateSummary,
	getLastAssistantUsage,
	prepareBranchEntries,
	serializeConversation,
	shouldCompact,
} from "./core/compaction/index.js";
export { createEventBus, type EventBus, type EventBusController } from "./core/event-bus.js";
// Extension system
export type {
	AgentEndEvent,
	AgentStartEvent,
	AgentToolResult,
	AgentToolUpdateCallback,
	AppKeybinding,
	AutocompleteProviderFactory,
	BashToolCallEvent,
	BeforeAgentStartEvent,
	BeforeAgentStartEventResult,
	BeforeProviderRequestEvent,
	BeforeProviderRequestEventResult,
	BuildSystemPromptOptions,
	CompactOptions,
	ContextEvent,
	ContextUsage,
	CustomToolCallEvent,
	EditToolCallEvent,
	ExecOptions,
	ExecResult,
	Extension,
	ExtensionActions,
	ExtensionAPI,
	ExtensionCommandContext,
	ExtensionCommandContextActions,
	ExtensionContext,
	ExtensionContextActions,
	ExtensionError,
	ExtensionEvent,
	ExtensionFactory,
	ExtensionFlag,
	ExtensionHandler,
	ExtensionRuntime,
	ExtensionShortcut,
	ExtensionUIContext,
	ExtensionUIDialogOptions,
	ExtensionWidgetOptions,
	FindToolCallEvent,
	GrepToolCallEvent,
	InputEvent,
	InputEventResult,
	InputSource,
	KeybindingsManager,
	LoadExtensionsResult,
	LsToolCallEvent,
	MessageRenderer,
	MessageRenderOptions,
	ProviderConfig,
	ProviderModelConfig,
	ReadToolCallEvent,
	RegisteredCommand,
	RegisteredTool,
	ResolvedCommand,
	SessionBeforeCompactEvent,
	SessionBeforeForkEvent,
	SessionBeforeSwitchEvent,
	SessionBeforeTreeEvent,
	SessionCompactEvent,
	SessionShutdownEvent,
	SessionStartEvent,
	SessionTreeEvent,
	SlashCommandInfo,
	SlashCommandSource,
	SourceInfo,
	TerminalInputHandler,
	ToolCallEvent,
	ToolCallEventResult,
	ToolDefinition,
	ToolExecutionMode,
	ToolInfo,
	ToolRenderResultOptions,
	ToolResultEvent,
	TurnEndEvent,
	TurnStartEvent,
	UserBashEvent,
	UserBashEventResult,
	WidgetPlacement,
	WorkingIndicatorOptions,
	WriteToolCallEvent,
} from "./core/extensions/index.js";
export {
	createExtensionRuntime,
	defineTool,
	discoverAndLoadExtensions,
	ExtensionRunner,
	isBashToolResult,
	isEditToolResult,
	isFindToolResult,
	isGrepToolResult,
	isLsToolResult,
	isReadToolResult,
	isToolCallEventType,
	isWriteToolResult,
	wrapRegisteredTool,
	wrapRegisteredTools,
} from "./core/extensions/index.js";
// Footer data provider (git branch + extension statuses - data not otherwise available to extensions)
export type { ReadonlyFooterDataProvider } from "./core/footer-data-provider.js";
export { ATTACHED_WORDS_CUSTOM_TYPE, convertToLlm, ROOM_STATE_CUSTOM_TYPE } from "./core/messages.js";
export { ModelRegistry, stripJsonComments } from "./core/model-registry.js";
// What a service last said it offers, for the embedder that asks it.
export { type KeptServiceModels, keepServiceModels, serviceModelsOf } from "./core/service-models-file.js";
export { defaultModelPerProvider } from "./core/model-resolver.js";
export { BUILT_IN_PROVIDER_DISPLAY_NAMES } from "./core/provider-display-names.js";
export { BUILT_IN_MODEL_PROVIDERS, isApiKeyLoginProvider } from "./core/provider-login.js";
export { listGitHubCopilotModels } from "@exxeta/exxperts-ai/oauth";
// The Anthropic API key provider, beside the Claude sign-in (see its note in the ai package).
export { ANTHROPIC_API_KEY_PROVIDER, isDirectAnthropicProvider } from "@exxeta/exxperts-ai";
// Pricing a usage, for embedders that reprice a stored turn by the same rule the runtime billed it with.
export { calculateCost } from "@exxeta/exxperts-ai";
// Model reasoning capability, for embedders that need to clamp a level to what
// a model can actually do without going through the session setter (which also
// writes the machine-wide default), and to show the dial the way the model's
// own provider names its rungs.
export {
	clampThinkingLevel,
	getSupportedThinkingLevels,
	getThinkingLevelLadder,
	resolveThinkingLevelRung,
	thinkingEffortName,
} from "@exxeta/exxperts-ai";
export type { ThinkingLevelRung } from "@exxeta/exxperts-ai";
export type {
	PackageManager,
	PathMetadata,
	ProgressCallback,
	ProgressEvent,
	ResolvedPaths,
	ResolvedResource,
} from "./core/package-manager.js";
export { DefaultPackageManager } from "./core/package-manager.js";
export type { ResourceCollision, ResourceDiagnostic, ResourceLoader } from "./core/resource-loader.js";
export { DefaultResourceLoader, loadProjectContextFiles } from "./core/resource-loader.js";
// SDK for programmatic usage
export {
	AgentSessionRuntime,
	type AgentSessionRuntimeDiagnostic,
	type AgentSessionServices,
	type CreateAgentSessionFromServicesOptions,
	type CreateAgentSessionOptions,
	type CreateAgentSessionResult,
	type CreateAgentSessionRuntimeFactory,
	type CreateAgentSessionRuntimeResult,
	type CreateAgentSessionServicesOptions,
	// Factory
	createAgentSession,
	createAgentSessionFromServices,
	createAgentSessionRuntime,
	createAgentSessionServices,
	createBashTool,
	// Tool factories (for custom cwd)
	createCodingTools,
	createEditTool,
	createFindTool,
	createGrepTool,
	createLsTool,
	createReadOnlyTools,
	createReadTool,
	createWriteTool,
	type PromptTemplate,
} from "./core/sdk.js";
export {
	type BranchSummaryEntry,
	buildSessionContext,
	type CompactionEntry,
	CURRENT_SESSION_VERSION,
	type CustomEntry,
	type CustomMessageEntry,
	type FileEntry,
	getLatestCompactionEntry,
	type ModelChangeEntry,
	migrateSessionEntries,
	type NewSessionOptions,
	parseSessionEntries,
	type SessionContext,
	type SessionEntry,
	type SessionEntryBase,
	type SessionHeader,
	type SessionInfo,
	type SessionInfoEntry,
	SessionManager,
	type SessionMessageEntry,
	type ThinkingLevelChangeEntry,
} from "./core/session-manager.js";
export {
	type CompactionSettings,
	type ImageSettings,
	type PackageSource,
	type RetrySettings,
	SettingsManager,
} from "./core/settings-manager.js";
// Skills
export {
	formatSkillsForPrompt,
	type LoadSkillsFromDirOptions,
	type LoadSkillsResult,
	loadSkills,
	loadSkillsFromDir,
	type Skill,
	type SkillFrontmatter,
} from "./core/skills.js";
export { appendFileFlushed, renameOver, syncFolder, type WriteFileAtomicOptions, writeFileAtomic } from "./core/safe-write.js";
export { createSyntheticSourceInfo } from "./core/source-info.js";
// Tools
export {
	applyEditsToNormalizedContent,
	type BashOperations,
	type BashSpawnContext,
	type BashSpawnHook,
	type BashToolDetails,
	type BashToolInput,
	type BashToolOptions,
	createBashToolDefinition,
	createEditToolDefinition,
	createFindToolDefinition,
	createGrepToolDefinition,
	createLocalBashOperations,
	createLsToolDefinition,
	createReadToolDefinition,
	createWriteToolDefinition,
	DEFAULT_MAX_BYTES,
	DEFAULT_MAX_LINES,
	DEFAULT_SPREADSHEET_MAX_COLUMNS,
	DEFAULT_SPREADSHEET_MAX_ROWS,
	detectLineEnding,
	type Edit,
	type EditOperations,
	type EditToolDetails,
	type EditToolInput,
	type EditToolOptions,
	type FindOperations,
	type FindToolDetails,
	type FindToolInput,
	type FindToolOptions,
	formatSize,
	type GrepOperations,
	type GrepToolDetails,
	type GrepToolInput,
	type GrepToolOptions,
	isSpreadsheetPath,
	type LsOperations,
	type LsToolDetails,
	type LsToolInput,
	type LsToolOptions,
	MAX_SPREADSHEET_BYTES,
	MAX_SPREADSHEET_CELL_CHARS,
	MAX_SPREADSHEET_COLUMNS,
	MAX_SPREADSHEET_OUTPUT_CHARS,
	MAX_SPREADSHEET_ROWS,
	normalizeToLF,
	type ReadOperations,
	type ReadToolDetails,
	type ReadToolInput,
	type ReadToolOptions,
	renderSpreadsheetPreview,
	resolveReadPath,
	resolveToCwd,
	restoreLineEndings,
	SpreadsheetPreviewError,
	type SpreadsheetPreviewErrorCode,
	type SpreadsheetPreviewOptions,
	stripBom,
	type ToolsOptions,
	type TruncationOptions,
	type TruncationResult,
	truncateHead,
	truncateLine,
	truncateTail,
	type WriteOperations,
	type WriteToolInput,
	type WriteToolOptions,
	withFileMutationQueue,
} from "./core/tools/index.js";
// Main entry point
export { type MainOptions, main } from "./main.js";
// Run modes for programmatic SDK usage
export {
	InteractiveMode,
	type InteractiveModeOptions,
	type ModelInfo,
	type PrintModeOptions,
	RpcClient,
	type RpcClientOptions,
	type RpcCommand,
	type RpcEventListener,
	type RpcResponse,
	type RpcSessionState,
	runPrintMode,
	runRpcMode,
} from "./modes/index.js";
// UI components for extensions
export {
	ArminComponent,
	AssistantMessageComponent,
	BashExecutionComponent,
	BorderedLoader,
	BranchSummaryMessageComponent,
	CompactionSummaryMessageComponent,
	CustomEditor,
	CustomMessageComponent,
	DynamicBorder,
	ExtensionEditorComponent,
	ExtensionInputComponent,
	ExtensionSelectorComponent,
	FooterComponent,
	keyHint,
	keyText,
	LoginDialogComponent,
	ModelSelectorComponent,
	OAuthSelectorComponent,
	type RenderDiffOptions,
	rawKeyHint,
	renderDiff,
	SessionSelectorComponent,
	type SettingsCallbacks,
	type SettingsConfig,
	SettingsSelectorComponent,
	ShowImagesSelectorComponent,
	SkillInvocationMessageComponent,
	ThemeSelectorComponent,
	ThinkingSelectorComponent,
	ToolExecutionComponent,
	type ToolExecutionOptions,
	TreeSelectorComponent,
	truncateToVisualLines,
	UserMessageComponent,
	UserMessageSelectorComponent,
	type VisualTruncateResult,
} from "./modes/interactive/components/index.js";
// Theme utilities for custom tools and extensions
export {
	getLanguageFromPath,
	getMarkdownTheme,
	getSelectListTheme,
	getSettingsListTheme,
	highlightCode,
	initTheme,
	Theme,
	type ThemeColor,
} from "./modes/interactive/theme/theme.js";
// Clipboard utilities
export { copyToClipboard } from "./utils/clipboard.js";
export { parseFrontmatter, stripFrontmatter } from "./utils/frontmatter.js";
// Image utilities
export {
	formatDimensionNote,
	imageOmittedNote,
	type ImageResizeFailure,
	type ImageResizeOptions,
	type ResizedImage,
	resizeImage,
} from "./utils/image-resize.js";
export { detectSupportedImageMimeTypeFromFile } from "./utils/mime.js";
// Shell utilities
export { findShellConfig, getShellConfig, isNoShellFoundMessage, setShellLookupPlatformForTests } from "./utils/shell.js";
// Managed search binaries (hash-pinned fd/ripgrep)
export { ensureTool, getToolPath } from "./utils/tools-manager.js";
// Loop strategies (re-exported from @exxeta/exxperts-core)
export {
	type LoopStrategy,
	type LoopStrategyConfig,
	type LoopState,
	DefaultLoopStrategy,
	ToolHeavyLoopStrategy,
	RetrieveThenRespondLoopStrategy,
	RouteFirstLoopStrategy,
	resolveLoopStrategy,
	createStrategyStopHook,
} from "@exxeta/exxperts-core";
// The mark of the app's own prompts
export { APP_PROMPT_MARK, EARLIER_PICTURES_HIGH_MARK, EARLIER_PICTURES_LOW_MARK } from "./core/request-image-budget.js";
// Context policy
export {
	type ContextPolicy,
	type ContextCompactionPolicy,
	parseContextPolicy,
	mergeContextPolicy,
	DEFAULT_CONTEXT_POLICY,
} from "./core/context-policy.js";
// Cross-session memory
export {
	type Memory,
	type MemoryStoreOptions,
	type MemoryRecallOptions,
	type SessionSummary,
	MemoryStore,
	createMemoryStore,
	createReadOnlyMemoryStore,
} from "./core/memory.js";
