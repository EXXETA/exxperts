import "./providers/register-builtins.js";

import { getApiProvider } from "./api-registry.js";
import type {
	Api,
	AssistantMessage,
	AssistantMessageEventStream,
	Context,
	Model,
	ProviderStreamOptions,
	SimpleStreamOptions,
	StreamOptions,
} from "./types.js";
import { copilotProgramFolder } from "./utils/copilot-program-key.js";
import { countingCutAnswers } from "./utils/cut-answer.js";
import { createAssistantMessageEventStream } from "./utils/event-stream.js";

export { getEnvApiKey } from "./env-api-keys.js";

function resolveApiProvider(api: Api) {
	const provider = getApiProvider(api);
	if (!provider) {
		throw new Error(`No API provider registered for api: ${api}`);
	}
	return provider;
}

/** A Copilot plan through GitHub's own program answers for every model it serves, whichever API the model has elsewhere. */
function throughCopilotProgram(model: Model<Api>, context: Context, options?: SimpleStreamOptions): AssistantMessageEventStream | undefined {
	const folder = model.provider === "github-copilot" ? copilotProgramFolder(options?.apiKey) : undefined;
	if (!folder) return undefined;
	const answer = createAssistantMessageEventStream();
	void import("./providers/copilot-program.js").then(({ streamCopilotProgram }) => streamCopilotProgram(model, context, options, folder, answer));
	return answer;
}

export function stream<TApi extends Api>(
	model: Model<TApi>,
	context: Context,
	options?: ProviderStreamOptions,
): AssistantMessageEventStream {
	const answer = throughCopilotProgram(model, context, options);
	if (answer) return answer;
	const provider = resolveApiProvider(model.api);
	return countingCutAnswers(provider.stream(model, context, options as StreamOptions), model, context);
}

export async function complete<TApi extends Api>(
	model: Model<TApi>,
	context: Context,
	options?: ProviderStreamOptions,
): Promise<AssistantMessage> {
	const s = stream(model, context, options);
	return s.result();
}

export function streamSimple<TApi extends Api>(
	model: Model<TApi>,
	context: Context,
	options?: SimpleStreamOptions,
): AssistantMessageEventStream {
	const answer = throughCopilotProgram(model, context, options);
	if (answer) return answer;
	const provider = resolveApiProvider(model.api);
	return countingCutAnswers(provider.streamSimple(model, context, options), model, context);
}

export async function completeSimple<TApi extends Api>(
	model: Model<TApi>,
	context: Context,
	options?: SimpleStreamOptions,
): Promise<AssistantMessage> {
	const s = streamSimple(model, context, options);
	return s.result();
}
