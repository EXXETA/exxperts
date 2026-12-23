# Provider setup

Audience: users who need to connect a provider before using rooms, and anyone who wants to know which model a room runs on.

## Current setup model

There are two setup paths, depending on how the provider authenticates:

- **Subscription (OAuth) providers (Claude, ChatGPT Plus/Pro):** sign in directly from the web app's **AI models** page. Each provider that is not connected yet shows a **Sign in** button; it opens the provider's login in a new browser tab, and the page updates when the sign-in completes.
- **API-key providers, including OpenAI-compatible gateways:** set up in the web app: open **AI models**, then **Add provider**, then **Add gateway**; give the gateway a name, enter its base URL and API key, load the models it routes, and approve the ones your rooms may use. You can save several gateways, for example a personal endpoint and a company one; each appears as its own row in AI models, and its approved models join the model pickers.

In both cases:

- Credentials are saved unencrypted in a file on this computer, in exxperts' data folder (`~/.exxperts/agent/auth.json`, unless you use another profile or moved that folder), shared between the web app and the desktop app, and used to sign in to their provider.
- The web app's **AI models** page shows every provider's status and room models, and the **Default models** (see [Which model a room uses](#which-model-a-room-uses)).
- Persistent-agent room state references provider/model identity only; provider credentials and transport details stay outside room memory/state.

## Current first-class providers

These are the providers the product approves for rooms, with the profile ids the app stores for them:

| Product profile | User-facing label | Runtime provider | Setup path |
| --- | --- | --- | --- |
| `chatgpt-codex` | ChatGPT Plus/Pro | `openai-codex` | In-app sign-in. Requires an eligible ChatGPT Plus/Pro Codex subscription. |
| `anthropic` | Claude | `anthropic` | In-app sign-in. Requires a Claude Pro/Max subscription. |
| `openai-compatible` | The name you gave your first gateway | `openai-compatible` | In-app **Add gateway**; bring-your-own gateway for advanced users/orgs. |
| `gateway-<name>` | The name you gave that gateway | `gateway-<name>` | In-app **Add gateway**. Every gateway after the first gets ids of its own so the first one's ids never move. |

**Add provider** in **AI models** also offers GitHub Copilot, with its sign-in, and an API key for Claude, OpenAI, Google Gemini, Mistral or OpenRouter. One OpenRouter key reaches the models of many other providers. After signing in, approve the models that provider may use in rooms. Approval creates the provider's AI profile and puts its models in the pickers; without it, the provider is signed in but not usable in rooms.

A provider you set up earlier that is no longer offered keeps working, and stays in **AI models** until you remove it.

## Which model a room uses

**Room settings, General** sets the model a room's new chats start on. A chat keeps the model shown under its message box (on a phone, under the room's name) until you pick another there; that model answers in the chat and makes the room's notes from it. **Ask your rooms**, on **Home**, answers on a model of its own.

The picker lists the approved models, grouped by provider.

A row without a model of its own reads **Default ·** and the model's name, and follows the **Default models** in **Settings, AI models**. Pick a model on the row to give the room its own. Rooms that existed before 0.14 keep the model they used; the defaults apply to new rooms.

A room with a model of its own never switches models on its own. If a row's model can no longer run (its provider signed out, or the model was removed), the row shows it struck through and the room waits: nothing runs on another model in its place. An answer or a scheduled run is refused with a sentence that names the model, its provider and the way out: sign in again in **Settings, AI models**, or pick another model: on the row, or for a conversation that is already open, under its message box. Learning waits too: the **Learning** switch under the message box reads **Learning paused**, with **Sign in** or **Choose another model** where the fix isn't already on screen. The same holds for a row that follows a default that can no longer run. A row on **Default** follows whatever the default is: on a first run, before any default is set, the first signed-in provider's model serves and becomes the default, and the same happens if the app can't read its saved defaults. A row with a model of its own doesn't follow the default, so for a work room pick the gateway's model on the room's own row, and for a conversation that is already open, under its message box.

### Switching the open conversation

A conversation keeps the model it started on until you pick another under the message box (on a phone, under the room's name at the top). Click the model's name, then the name again in the panel, and pick another model. **Choose another model** in the chat opens the same panel.

- The conversation continues on the new model, and a line "Continued on" with the model's name marks where it switched. Two switches with nothing said between them leave one line, the last. The first answer after a switch reads the whole conversation again.
- A model picked while the room answers shows at once and takes over from the next answer: Send waits until the switch has gone through.
- A model whose window can't hold the whole chat can still be picked. The chat says "Getting the chat ready for" and the model's name: the room first learns what it has not learned yet, then shortens what the new model reads, and continues on it with its "Continued on" line. The whole chat stays on your computer.
- A model too small even for a new conversation of this room is greyed and marked **Too small**; hover it for why.
- The switch is refused while a scheduled task holds the room, with a line that says so.

A model picked in the chat also becomes the room's model: Room settings shows it, and new conversations and the room's scheduled tasks start on it. A conversation with no messages yet simply follows a new pick at its first message, unless it was switched: then it keeps the model it was switched to.

### Effort

The effort is set in the same panel, with the slider under the model's name; the speedometer beside the name shows it. A pick applies to the open conversation from its next answer, the conversation keeps it, and it becomes the room's default: a new conversation starts at the effort last picked in the room, or at the app's default when nothing was ever picked, and keeps that level from its first message. Other conversations keep their own. Scheduled tasks follow the same rule.

### Learning reads the whole chat

The room learns on the chat's own model, in parts that fit its window, so no chat is too long to learn from. A tool's output is read only to its first 4,000 characters, and a single message longer than about 15,000 words only to that length; nothing else is cut.

## ChatGPT Plus/Pro / Codex setup

Use this path for the current `chatgpt-codex` product profile.

Current identities:

| Concept | Value |
| --- | --- |
| Product profile id | `chatgpt-codex` |
| Web profile label | ChatGPT Plus/Pro |
| Runtime provider id | `openai-codex` |
| First approved persistent-room model | `openai-codex/gpt-6.2-sol` |

Requirements:

- The desktop app, an installed Exxperts package, or a repo clone.
- A real ChatGPT Plus/Pro account with Codex/subscription entitlement.

### 1. Sign in from the web app (primary path)

Open the web app's **AI models** page. On the **ChatGPT Plus/Pro** row, click **Sign in**. The provider's login opens in a new browser tab; complete it there. Back in Exxperts, the page updates automatically once the sign-in finishes (use **Cancel** on the row to abort a stuck attempt, then retry).

One sign-in can run at a time. If your browser blocks the login tab, allow pop-ups for the Exxperts page and retry.

Do not paste redirect URLs, auth codes, tokens, screenshots, or raw auth files into docs, issues, or chat. Provider OAuth labels and browser screens can change outside this repository.

### 2. Choose where its models run

When ChatGPT Plus/Pro shows as connected, its approved models appear in every model picker. Choose them in **AI models** under **Default models**, or for one room in **Room settings, General** (see [Which model a room uses](#which-model-a-room-uses)).

A provider that is not ready keeps its models out of the pickers, and its row says what is missing. To disconnect later, open the row's menu and use **Sign out**.

## Claude / Anthropic setup

Use this path for the current `anthropic` product profile.

Current identities:

| Concept | Value |
| --- | --- |
| Product profile id | `anthropic` |
| Web profile label | Claude |
| Runtime provider id | `anthropic` |
| Recommended approved persistent-room model | `anthropic/claude-opus-5-6` |

Requirements:

- The desktop app, an installed Exxperts package, or a repo clone.
- A real Claude Pro/Max account with Anthropic subscription/OAuth access.

### 1. Sign in from the web app (primary path)

Open the web app's **AI models** page. On the **Claude** row, click **Sign in**. The provider's login opens in a new browser tab; complete it there. Back in Exxperts, the page updates automatically once the sign-in finishes (use **Cancel** on the row to abort a stuck attempt, then retry).

The sign-in flow uses a local callback on port `53692`; one sign-in can run at a time. If your browser blocks the login tab, allow pop-ups for the Exxperts page and retry.

Do not paste redirect URLs, auth codes, tokens, screenshots, or raw auth files into docs, issues, or chat. Anthropic/Claude OAuth labels, browser screens, and account entitlement behavior can change outside this repository.

> Note: This section covers the Claude sign-in. For a Claude API key, choose **Add provider** in **AI models**, then **Claude API key**.

### 2. Choose where its models run

When Claude shows as connected, its approved models appear in every model picker. Choose them in **AI models** under **Default models**, or for one room in **Room settings, General** (see [Which model a room uses](#which-model-a-room-uses)).

A provider that is not ready keeps its models out of the pickers, and its row says what is missing. To disconnect later, open the row's menu and use **Sign out**.

## OpenAI-compatible gateway setup

Use this path when you or your organization operate an OpenAI Chat Completions-compatible gateway, for example a LiteLLM deployment or another gateway that exposes a compatible `/v1/chat/completions` surface.

You can save as many gateways as you need. Each one has its own name, base URL, API key and approved models, and each appears as its own row in AI models next to ChatGPT and Claude, and its approved models join the pickers the same way. A personal endpoint and a company gateway can sit side by side without one overwriting the other.

Current identities:

| Concept | Value |
| --- | --- |
| Product profile id | `openai-compatible` for the first gateway, `gateway-<name>` for each one after it |
| Web profile label | The name you gave the gateway |
| Runtime provider id | Same as the product profile id |
| Transport/API mode | `openai-completions` |

The first gateway keeps the ids it has always had. Every room thread stores the provider and model it is locked to, so those ids are load-bearing: an existing setup carries over untouched and nothing needs re-approving. Gateways added afterwards get ids derived from the name you give them.

Requirements:

- A gateway base URL, for example `https://gateway.example.com/v1`.
- A real API key for that gateway.
- Non-confidential test prompts for validation.

Rooms call tools on every turn, so a model has to support function calling to be usable in one. A model that does not is not a good candidate to approve as a room model, however well it writes.

### Add a gateway in the web app

Open **AI models**, then **Add provider**, then **Add gateway**. Enter the gateway's address and API key, and a name if you want one, and choose **Connect**. Exxperts calls the gateway's `/models` and shows what it routes, so you approve from a list instead of copying ids by hand. **Add a model by its ID** takes one the list does not show; if your gateway does not publish a model list, **Add its models yourself** takes exact ids instead.

Each model in the list carries four decisions:

- **Approve**: whether rooms may run on this model.
- **images**: whether attached images are sent to the model. A model left unticked is registered as text-only, and an attached image is not sent to it. The room says so plainly rather than passing the image along silently.
- **web search**: whether this model may search the web through the gateway's own search machinery. Ticking it makes Exxperts ask for provider-side search on every request to that model, so the model can look things up itself instead of only through the room's `web_search` tool. Leave it unticked unless the gateway really runs search for that model. A gateway that does not will do one of two things, and only one of them is loud: some reject that model's requests outright, others accept the request, ignore the field and answer without searching. Because the second failure is silent, confirm a newly ticked model with a question about something current before relying on it. The room's own `web_search` tool stays available either way, and the two coexist. Detection ticks this for you where a gateway declares it; otherwise it is yours to set. See [`web-search.md`](web-search.md) for the app's own search, which is a separate setting.
- **Context window**: the token budget Exxperts assumes for this model. It drives the room's context reading and decides when a conversation is compacted, so a wrong number here is felt as premature compaction or as a chip that never fills.

Save, and the gateway appears as a row in AI models.

Model ids are exact strings supplied by your gateway and are often case-sensitive. If you are unsure whether the id is `gpt-5.5`, `GPT-5.5`, `gpt5.5`, or another alias, ask the gateway owner/admin or check the gateway's API/model documentation before approving it.

### What auto-detection fills in, and when it cannot

After loading the model list, Exxperts asks the gateway what it is willing to say about its own models and pre-fills the fields above from the answer. Nothing announces this; the values are simply there, and every field stays editable. Whatever you save is what counts.

Three shapes are understood:

- **LiteLLM `/model/info`**: per-model image support, web-search support, token limits, prices and whether the deployment supports prompt caching. The most complete answer, and the one that wins where sources disagree, because it describes the deployment rather than a catalogue entry.
- **LiteLLM `/models`**: a LiteLLM deployment also states `max_input_tokens` on its ordinary model rows, so context windows fill in from there even when the richer route is unavailable.
- **OpenRouter `/models`**: modality, `context_length` and prices on the model rows, which fills in image support, the context window and the price. Web search is only ever declared on LiteLLM's `/model/info`, so it stays yours to set here.

A gateway that publishes none of this is not a lesser gateway. The form opens on the defaults, a context window of 128000 shown rather than hidden, and you fill in what you know. Prices and caching have no field of their own: they come from detection only, and a price nobody published is shown on the Usage page as "No price", never as zero.

Detection is not a one-time trip. The server re-reads every saved gateway's declarations shortly after it starts and once a day, so prices, capabilities and effort levels that changed on the platform side show up without a visit to this panel. A gateway that cannot be reached or rejects its key is left exactly as it was, a field the gateway did not answer keeps its previous value, and your own overrides are never touched.

**Restricted virtual keys.** A LiteLLM virtual key is often scoped to the `llm_api_routes` group, which does not include the model info route. Such a key gets a `403` naming the allowed routes, and that is a correctly configured company gateway, not a broken one. Detection stays useful: context windows still fill in from `max_input_tokens` on the plain `/models` rows, while the images and web-search ticks are left to you and prices stay unknown (the Usage page shows "No price" for that gateway), since no shape available to that key carries them. If you want full detection, the gateway administrator can allow the model info route on virtual keys.

### Edit and remove a gateway

Every gateway's row on the **AI models** page carries its own menu:

- **Approve models** changes the model set and the per-model fields. The address and key are untouched.
- **Edit gateway** owns the name, base URL and API key. Leaving the key field blank keeps the stored key as long as the address still names the same server; an address on a different host or port asks for the key again (correcting the path, say `/v1` to `/`, does not count). If saving the change shows an error, open **Edit gateway** again and enter the address and the key once more: the new address may have been saved without the new key, and the old key then goes to the new address. To move to another server, adding it as a new gateway avoids this. Gateway checks stop at the address you typed and do not follow redirects. Once the change is saved, a conversation already open sends its next message to the new address, with the new key.
- **Remove gateway…** deletes that gateway's model catalog entry and its profile, and removes its stored key. If the sign-in file can't be changed at that moment, the gateway is still removed and its key stays in that file. Other gateways keep their models and stay signed in.

Removing a gateway is not reversible from inside the app, and it does not migrate rooms. A room row that named one of its models waits, and says so, until you pick another model on it, and a conversation running on one of them cannot continue there until you switch it to another model under the message box (if no model can take the conversation over, **Delete conversation** starts a new one, and deletes every message in the room for good), so prefer editing a gateway over removing and re-adding one. A gateway added again later gets a new provider id even if you give it the same name, precisely so that rooms still pointing at the removed one do not silently re-attach to a different endpoint.

### Check the gateway in AI models

A gateway is readiness-gated. Its models reach the pickers only when all of these are true:

1. The gateway is described either by `~/.exxperts/app/openai-compatible-gateways.json` or, for the first gateway, by `~/.exxperts/app/openai-compatible-ai-profile.json`.
2. `~/.exxperts/agent/models.json` contains the gateway's provider entry and the mapped model ids.
3. Credentials are configured for that gateway's provider id through the app or another runtime-supported auth source.

When ready, the pickers offer only the room models approved for it.

### Understand the local policy

The local app policy approves only the model ids you approved:

| Process | Mapping |
| --- | --- |
| Conversation row | Explicit `roomModels` for that gateway |

### Gateway limitations and responsibilities

OpenAI-compatible gateway support means Exxperts can call a configured Chat Completions-compatible endpoint with model ids you approve locally. It does not mean Exxperts can guarantee every upstream model behavior.

You or your organization remain responsible for:

- upstream provider configuration, entitlements, billing, quotas, and rate limits;
- gateway logging, data retention, security posture, and access control;
- model aliases, availability, routing, failover, and context-window claims;
- tool/function-calling behavior, image support, streaming behavior, and system/developer role compatibility;
- prompt caching, TTL, reasoning/thinking controls, and related billing semantics;
- capability validation with non-confidential prompts before relying on a gateway for real work.

One of those the app does handle for you: a Claude model behind a gateway that declares prompt caching gets Anthropic cache markers on its prompt prefix automatically, so long conversations reuse it; nothing to configure.

The app's **Add gateway** and **Approve models** steps fetch the model list and read whatever capabilities the gateway publishes, but neither approves anything on your behalf and neither validates that a model actually works. If a disposable validation room later fails with a non-secret error such as "model not found" or "unknown model", correct the model id in **Approve models** to the exact id or alias expected by the gateway.

Capability values that were auto-detected are still the gateway's claims, not verified behavior. A model marked as supporting images may still refuse them upstream, and a declared context window may not match what the upstream provider enforces. Validate with non-confidential prompts before relying on either.

## Current ChatGPT/Codex process-model policy

The provider catalog may contain more `openai-codex` models than the product approves. Persistent-room workflows use the curated process/model policy in `apps/web-server/src/persistent-agent-ai-profiles.ts`.

Current `chatgpt-codex` mapping:

| Process | Approved provider/model |
| --- | --- |
| Persistent-room conversation | `openai-codex/gpt-6.2-sol`, `openai-codex/gpt-6.3-astra`, `openai-codex/gpt-6.2-astra`, `openai-codex/gpt-6.1-terra`, `openai-codex/gpt-6-luna`, `openai-codex/gpt-6-astra`, `openai-codex/gpt-6.1-sol`, `openai-codex/gpt-6-sol`, `openai-codex/gpt-5.6-sol`, `openai-codex/gpt-5.6-terra`, `openai-codex/gpt-5.6-luna` |

`gpt-6.2-sol` is the default model of a new install. An install already on GPT-6.1 Sol stays on it until you choose another in **Settings, AI models**. The list puts the default first, then the models OpenAI recommends on its Codex models page, then the previous ones. On an update from a version before 0.14.3, a conversation or Memory default of GPT-6 Sol moves to GPT-6.1 Sol once, unless the app can tell it was chosen: kept from the conversation model last picked before 0.14, or changed after 0.14 first set it. To keep GPT-6 Sol, choose it again in **Settings, AI models**; it then stays. A room's own pick, and a conversation already under way, keep their model.

The room list of these two providers is fixed by the release. Each room picks its model from it in Room settings, General. A conversation keeps the model it started on even after a list change; new conversations start on the room's model.

## Current Claude/Anthropic process-model policy

The provider catalog may contain more `anthropic` models than the product approves. Persistent-room workflows use the curated process/model policy in `apps/web-server/src/persistent-agent-ai-profiles.ts`.

Current `anthropic` mapping:

| Process | Approved provider/model |
| --- | --- |
| Persistent-room conversation | `anthropic/claude-opus-5-6`, `anthropic/claude-fable-5-2`, `anthropic/claude-sonnet-5-6`, `anthropic/claude-haiku-5-5`, `anthropic/claude-opus-5-5`, `anthropic/claude-sonnet-5-5`, `anthropic/claude-fable-5-1`, `anthropic/claude-opus-5`, `anthropic/claude-sonnet-5` |

`claude-opus-5-6` is the default/recommended model of a new install. An install that already has its default models keeps them until you choose another in **Settings, AI models**, under **Default models**, and a room keeps its own pick. The list puts the default first, then Anthropic's other current models (Fable, Sonnet, Haiku), then the previous ones. Claude Fable 5, Opus 4.8, Opus 4.7, Opus 4.6, Sonnet 4.6 and Haiku 4.5 are no longer on the list: a conversation started on one of them keeps answering, and a new conversation in a room set on one asks for another model.

The room list of these two providers is fixed by the release. Each room picks its model from it in Room settings, General. A conversation keeps the model it started on even after a list change; new conversations start on the room's model.

### Maintainer checklist for newly released provider models

Provider catalogs may contain models that Exxperts has not approved. Product AI profiles may list only models that the runtime registry can resolve. Updating npm packages is not necessarily what updates the registry; in this repo, the model generator fetches upstream model catalogs and writes `runtime/packages/ai/src/models.generated.ts`.

When adding a newly released provider model to an approved AI profile:

1. Run:

   ```bash
   npm run generate-models --workspace @exxeta/exxperts-ai
   ```

   By default this refreshes every provider. To refresh only some, name the providers whose committed rows must stay as they are, for that run only: `npm run generate-models --workspace @exxeta/exxperts-ai -- --keep-committed=<provider>,<provider>`.

2. Inspect `runtime/packages/ai/src/models.generated.ts` and confirm the exact `provider/model` IDs generated for the target provider.
3. Only after the runtime registry contains the model, add it to the approved product AI profile policy in `apps/web-server/src/persistent-agent-ai-profiles.ts`, limited to the process or processes explicitly approved.
4. Update display labels / curated model labels in `apps/web-server/src/ai-models.ts` if the model should appear in UI.
5. Update docs/current mapping tables.
6. Run model-policy/status smokes.
7. Manually validate with an eligible account before claiming real-provider validation.

Do not add hand-written fallback entries unless upstream catalogs do not contain the model and the fallback metadata is explicitly approved.

## Privacy and no-secret rules

Do not paste or commit:

- API keys;
- OAuth access tokens or refresh tokens;
- redirect URLs or auth codes;
- browser cookies;
- raw `auth.json` contents;
- screenshots that include credentials or account-identifying details;
- unreviewed raw status endpoint output.

Current storage boundaries:

| Path | Purpose |
| --- | --- |
| `~/.exxperts/app/` | Product/app state: the Default models, saved gateway policy, and persistent rooms (each room's model lives in its `runtime/models.json`). |
| `~/.exxperts/agent/` | Embedded runtime provider/auth/model/settings/session state, including gateway `models.json` and runtime `auth.json`. |

Status endpoints and UI should be used for readiness checks, not for copying or sharing credential files.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| **Sign in** does nothing or the login tab never opens | Allow pop-ups for the Exxperts page and retry. Only one sign-in can run at a time; use **Cancel** on the provider row to clear a stuck attempt first. |
| In-app sign-in reports "Sign-in timed out" | The flow expires after 5 minutes. Retry from **AI models**; if it keeps failing, report a non-secret description. |
| Gateway validation fails with `model not found`, `unknown model`, or similar | Confirm the exact model id/alias with the gateway owner/admin. Model ids can be case-sensitive. Correct it in **Approve models**; do not paste raw gateway logs or keys. |
| A gateway model ignores an attached image | The model is registered as text-only. Tick **images** for it in **Approve models**, and confirm with the gateway owner/admin that the model really accepts image input. |
| A room compacts far too early, or its context reading never moves | The model's context window is wrong. Correct it per model in **Approve models**; auto-detection fills it in only where the gateway declares it. |
| Sign-in succeeds but the web still shows not connected | Close and reopen AI models; restart the web app if needed; do not inspect or share raw credential files. |
| A provider's models are missing from the pickers | The readiness gate likely still sees missing auth, missing runtime model config, or missing/invalid local app policy. Reopen AI models and read the provider row's status. |
| A conversation stops because its provider signed out | The room says which provider is signed out, with **Sign in** and **Choose another model**, and your message goes back into the box. Sign in again and send it, or switch the conversation to another model under the message box. |
| A model is greyed and marked **Too small** | Even a new chat of this room does not fit in its window. Pick a model that reads more at once. |
| Status output appears to contain secrets | Stop and escalate before sharing screenshots/output. |

## Related docs

- [How Exxperts works](how-exxperts-works.md): where providers and each room's models fit in the architecture.
