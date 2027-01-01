<!-- guide -->
# Connect your AI

exxperts brings the rooms, and you bring the AI that answers in them. Use a plan you already pay for, a free start, [a key](#use-an-api-key), or [an AI at an address](gateways.md) such as your company's.

## Which AI should I choose?
<!-- ask: best model; what do I need; which subscription; is it free; do I have to pay; claude or chatgpt; cheapest ai -->
<!-- open: settings/ai-setup -->

Take the plan you already pay for. Without one, start free and change later: your rooms, notes and files stay.

| You have | Connect | What it costs |
| --- | --- | --- |
| ChatGPT Plus or Pro | [ChatGPT plan](#connect-a-chatgpt-plan) | Nothing extra, within your plan's limits |
| Claude Pro or Max | [Claude plan](#connect-a-claude-plan) | Nothing extra, within your plan's limits |
| GitHub Copilot | [Copilot plan](#connect-github-copilot) | Counts against your Copilot plan |
| An account that bills by use | [API key](#use-an-api-key) | You pay for each answer |
| An address from your company, or an AI on your computer | [An address and a key](gateways.md) | Ask whoever runs it; your own computer costs nothing per answer |
| None of these | [Start free](#start-free) | Nothing, with a limit each day |

If what you write is confidential, look first at [which AI may learn from it](privacy.md).

## Which model should I choose?
<!-- ask: which AI model should I choose; which model do I pick; long list of names; difference between models; opus or haiku; sol or luna; fastest model; smartest model; cheap model; recommended -->

If you don't know which AI model to choose, keep the one exxperts has chosen. You can choose another at any time.

Large models think better. Small ones answer sooner and use up less of your plan or money. They go by names such as these:

- Large: Claude Opus, GPT Sol. Good for long texts, files, websites and anything with many steps.
- In between: Claude Sonnet.
- Small: Claude Haiku, GPT Luna. Good for quick questions and simple tasks.

The figure beside a model says how much it can read at once: 200K is about 150,000 words, a thick book. A bigger one keeps more of a long chat in view.

Each room can have its own model, so a small one can answer in one room and a large one in another.

## Connect a ChatGPT plan
<!-- ask: sign in with chatgpt; use my openai subscription; chatgpt plus; login gpt; connect codex; chatgpt free account -->
<!-- open: settings/ai-setup -->

You need ChatGPT Plus or Pro. OpenAI doesn't offer this with a free account. It has been tried with a real account on a Mac, not yet on Windows or Linux. If it doesn't work there, see [the next part](#the-chatgpt-sign-in-doesnt-work).

1. Press **Continue with ChatGPT** on the first start, or open **Settings → AI models** and press **Sign in** beside **ChatGPT plan**.
2. ChatGPT opens in a new tab. Sign in there and allow it.
3. Come back to exxperts. It goes on by itself.

Your rooms' messages then go to OpenAI and count against your plan's limits. exxperts shows all the models it knows, so your account may lack one of them. The room then says so and offers another.

The row says "experimental" because OpenAI still calls it a preview.

## The ChatGPT sign-in doesn't work
<!-- ask: chatgpt page doesn't open; sign-in timed out; popup blocked; login stuck; another sign-in is already in progress -->
<!-- open: settings/ai-setup -->

Start the sign-in to ChatGPT again from **Settings → AI models**. It ends by itself after five minutes, and only one sign-in can run at a time.

- No tab opens: press **Open ChatGPT** beside the line that waits, or allow pop-ups for exxperts in your browser.
- "Another sign-in is already in progress": press **Cancel** on the one that waits.
- ChatGPT refuses: choose **Try the other sign-in**. It is an earlier way with the same plan. You also find it in the **···** menu of the row.

If nothing helps, check on ChatGPT's own site that the plan is active. A company network may block the sign-in page. [A key](#use-an-api-key) works there more often.

## Connect a Claude plan
<!-- ask: sign in with claude; use my anthropic subscription; claude pro; claude max; claude code; login claude -->
<!-- open: settings/ai-setup -->

![The AI models page in Settings: Claude is connected through Claude Code, and ChatGPT has a Sign in button.](pictures/provider-setup-ai-models.webp)

You need Claude Pro or Max, and Claude Code on the same computer. Claude Code is Anthropic's own program, and Anthropic allows a plan only there. exxperts asks it for every answer.

1. Press **Continue with Claude** on the first start, or open **Settings → AI models** and press **Sign in** beside **Claude plan**.
2. If Claude Code is there and signed in to your plan, that's all.
3. If Claude Code is missing, press **Get Claude Code**. If Claude is signed out, its sign-in page opens in your browser.

Your rooms' messages go to Anthropic and count against your plan's limits. Rooms still use exxperts' own tools and questions, not those of Claude Code. Your own instructions, memory and settings for Claude Code stay out of them, and so does [your account's email address](privacy.md#does-the-ai-know-my-name).

Rooms search the web through Claude Code too, which counts toward your plan. You can [choose another search](web-search.md#choose-which-search-the-rooms-use).

## Claude Code is missing, too old or signed out
<!-- ask: install claude code; get claude code; update claude code; claude code doesn't answer; claude code wasn't installed; claude is still signed out; terminal command; where do I paste the command; not found -->
<!-- open: settings/ai-setup -->

exxperts gets Claude Code for you: in **Settings → AI models**, press **Sign in** beside **Claude plan**, then what the card offers. No terminal is needed. It worked on a fresh Ubuntu 24.04. On a Mac and on Windows, the press [is still untried](what-works-where.md#which-features-are-untried).

- **Claude Code is missing:** press **Get Claude Code**. It comes from Anthropic, with Anthropic's own installer, for your account on this computer alone. Then Claude's sign-in page opens by itself.
- **Claude Code is too old:** press **Update it**. If it can't update itself, for example because an administrator installed it, press **Get a new one**. That puts a newer one beside it, for your account alone, and exxperts uses that one.
- **Claude is still signed out:** press **Sign in** and finish on Claude's page. If no page comes, press **Open it again**.
- **Claude Code wasn't installed:** the card says whether Anthropic's page couldn't be reached or the installer stopped. Press **Try again**, or **Help from Anthropic**. A work computer may not allow it.

**Connect another AI** goes on without Claude. If you prefer a terminal, open **Do it in a terminal instead** and press **Copy**. There, `claude auth login` signs you in.

For experts: if Claude Code lies in an unusual folder, start exxperts with `EXXPERTS_CLAUDE_CODE` set to the full path of the program.

## Claude asks me to sign in again after an update
<!-- ask: claude plans now connect through claude code; why was I signed out of claude; earlier sign-in removed; claude stopped working after the update; sign in once more; do I lose my rooms -->
<!-- open: settings/ai-setup -->

Claude plans now connect through Claude Code, Anthropic's own program, because Anthropic allows a plan only there. exxperts removed the sign-in you had before, so sign in once more: press **Sign in** in the room or in **Settings → AI models**.

If Claude Code is on this computer and signed in, that one press is all. If it is missing, press **Get Claude Code**. Your rooms, chats and memory stay as they are, and a saved Claude API key still works.

To go on without Claude, press **Use another AI**. On a phone, sign in at the computer.

## "Claude Code isn't on your plan"
<!-- ask: every message billed; claude code uses an api key; will I be charged; use it anyway; sign in with my plan -->
<!-- open: settings/ai-setup -->

**Claude Code isn't on your plan** means that Claude Code is signed in with a key or a company's cloud account. Each message would then be billed there.

Press **Sign in with my plan** to use Claude Pro or Max. **Use it anyway** keeps the other sign-in, and the row in **Settings → AI models** then says **Claude Code, every message billed**.

If you change the sign-in of Claude Code later, exxperts notices within five minutes. Messages sent before that can be billed.

## Connect GitHub Copilot
<!-- ask: copilot plan; use copilot subscription; github login; company github; ghe.com; copilot code; copilot repositories access -->
<!-- open: settings/ai-setup -->

You need a GitHub account with Copilot. Signing in has been tried with a real account on a Mac. An answer hasn't been seen yet, and Windows and Linux are untried.

1. Open **Settings → AI models**, press **Connect AI**, then **Sign in** beside **GitHub Copilot**.
2. Leave **GitHub address** empty, unless your company has its own, such as `yourcompany.ghe.com`.
3. exxperts downloads GitHub's own Copilot program, about 90 MB, once.
4. Press **Open GitHub**. That also copies the code, so paste it there.
5. Tick the models your rooms may use and press **Save**.

GitHub asks you to allow its program, and that includes access to your repositories. exxperts uses the program only for answers.

If the code doesn't work, choose **Try the other sign-in**. A company can switch the program off for its people. It then doesn't work with their account.

If your computer has no store for passwords, exxperts asks before the sign-in is kept in a plain file.

## Which Copilot models do I get?
<!-- ask: copilot model missing; isn't available on your github copilot account; copilot list empty; some of these may not answer; gpt on copilot; claude on copilot -->
<!-- open: settings/ai-setup -->

Your rooms can use the Copilot models that GitHub says your account has. That depends on your plan, and on what your company switched on. exxperts asks GitHub when you sign in, and about once a day after that.

- "GitHub didn't say which models your account has": the list then shows all that exxperts knows. Press **Try again** beside that line.
- "… isn't available on your GitHub Copilot account": your plan no longer has this model. The button under the line names one you do have.
- A new model isn't in the list: it may first have to be switched on at GitHub, by you or by your company.

## Start free
<!-- ask: no subscription; free ai; without paying; openrouter; free models; no plan; try it out; trial -->
<!-- open: settings/ai-setup -->

Press **No plan? Start free** on the first start, read what it means, and press **Continue**. While no AI is connected, **Settings → AI models** has **Start free** too.

OpenRouter opens in a new tab. Make a free account there, or sign in, and allow exxperts. OpenRouter passes your messages on to free models of several companies and picks one for each answer.

- The companies behind the free models may train on what you write. Keep private things out.
- There is a limit for each day: 50 requests when we checked [OpenRouter's prices](https://openrouter.ai/pricing). One question can take several, above all with files and websites. After it, the room says that today's free answers are used up. They come back tomorrow.
- Free models are weaker than those of a plan. Check what they did, above all with files and websites.

You can add better models of OpenRouter later, under **···**, then **Models**. Those cost money, paid at OpenRouter. The free start never costs money by itself.

## Use an API key
<!-- ask: what is an API key; openai key; anthropic key; claude api key; gemini key; mistral key; openrouter key; pay as you go; where do I get a key -->
<!-- open: settings/ai-setup -->

An API key is a long row of letters and numbers from an AI company. With it, exxperts may ask that company's AI, and the company bills your account there. You don't need one if you have a plan or start free.

1. Open **Settings → AI models**, press **Connect AI**, then **Add key** beside the company.
2. Paste the key and press **Save key**.
3. Tick the models your rooms may use and press **Save**.

On the first start, press **More ways to connect** and paste the key there.

| Company | Where you make a key |
| --- | --- |
| Anthropic (**Claude API key**) | [console.anthropic.com](https://console.anthropic.com) |
| OpenAI | [platform.openai.com](https://platform.openai.com/api-keys) |
| Google Gemini | [aistudio.google.com](https://aistudio.google.com/apikey) |
| Mistral | [console.mistral.ai](https://console.mistral.ai) |
| OpenRouter (models of many companies) | [openrouter.ai](https://openrouter.ai/keys) |

The company bills each answer at its own prices. A plan such as ChatGPT Plus doesn't pay for a key. Set a [monthly limit](usage.md#set-a-monthly-limit) before you start.

## My key isn't accepted
<!-- ask: key not working; key error; pasted the key and it says wrong; invalid api key; key refused; not accepted; key isn't tied to a workspace; 401; replace key; key saved but not checked -->
<!-- open: settings/ai-setup -->

exxperts tries a key with its company before saving it, and doesn't keep one that is refused. Copy the whole key again from the company's page, or make a new one.

- "This key isn't tied to a workspace": make a new Claude key inside a workspace at console.anthropic.com.
- "It couldn't be checked": the key is saved, but the company didn't answer. Your first message shows whether it works.
- "This looks like a Claude sign-in token": that isn't a key. Connect [a Claude plan](#connect-a-claude-plan) instead.
- A key that worked before: it may have been deleted there. In **Settings → AI models**, press **Replace key**.

A key that comes with an address belongs under **An address and a key**. See [Connect an AI by its address](gateways.md).

## Choose the AI new rooms start with
<!-- ask: default model; ai for all rooms; use it in all rooms; standard ai; which ai answers; set model for every room; change ai everywhere; conversation model -->
<!-- open: settings/ai-setup -->

Open **Settings → AI models** and press the model beside **New rooms start with**. The rooms you have keep their AI.

To change those too, press **Use it in all rooms too** in the line that then stands under it. With an AI of another company, what was said in the rooms goes there from then on. **Undo** gives each room back the AI it had. A room that can't change, because it is answering or its chat is too long for the new model, stays as it is, and the line says why.

New rooms start with the first AI you connect until you choose another.

## Give one room its own AI
<!-- ask: different model per room; room model; claude in one room and gpt in another; use two ais; several ais at once -->

Open the room and press the model's name under its message box, then the row with the model, and choose another. [More about it](#change-the-ai-in-an-open-chat). The room keeps it, whatever new rooms start with.

You can have several AIs connected at once and use a different one in each room. A room's scheduled tasks use the room's model too.

## Change the AI in an open chat
<!-- ask: change the model of a room; switch model; change model on the phone; change model mid conversation; other ai for this chat; continue with claude; model picker; choose another model -->

Press the model's name under the room's message box, on a phone too. If a dial with **Faster** and **Smarter** opens, press the name under it. Then pick from **Models**. A [long list](#which-models-appear-in-the-lists) has a search.

The chat goes on with everything said so far, and a line such as "Continued on Claude Opus 5.5" marks the place. While an answer is running, the new model starts with the next one.

- The room keeps this model for later chats and its scheduled tasks.
- The new AI reads the whole chat once, so the first answer can take longer and use more. If the chat is too long for it, the room shortens what the AI reads. You still see all of it. That works too when the AI you leave has reached its limit.
- You can't change while a scheduled task is working in the room.

A model in grey with **Too small** can't read enough at once for this room. Hold the pointer over another one to see how much it reads at once.

## Which models appear in the lists?
<!-- ask: model missing; add a model; hide models; new model not there; where is gpt; approve models; too many models; find a model; used lately; same model twice; no longer offered; price not known yet; is the list up to date -->
<!-- open: settings/ai-setup -->

A list shows the models of every AI that is connected and signed in. In **Settings → AI models**, press the number of models under an AI's name to see them.

For ChatGPT and Claude plans the list comes with exxperts. New models arrive with an update.

For keys, Copilot and addresses you choose yourself: press **···**, then **Models**, tick what you want and press **Save**. [Copilot](#which-copilot-models-do-i-get) lists only what your account has.

With every model ticked, new ones come by themselves: with an update, and once a day from an Anthropic or OpenRouter key, Copilot and an address. If you left one out, your choice stays, and you tick new ones yourself.

The list of an Anthropic or OpenRouter key is what that key can use. A model that this version doesn't know stands last, with **New** beside it, or **New, price not known yet**: [Usage](usage.md) then counts it at a guess. One you ticked that the company took away says **No longer offered**, and "Until" with a day stands beside one that ends soon. OpenRouter's models that can't work in a room are left out. If the company doesn't answer, the list from before stays.

With several accounts connected, each account's models stand under its name, the newest first, and **Older models** opens the earlier ones. With more than twelve models, the list has a search, and only the account in use stands open. Type a part of the model's name, or of the account's. The account's name, such as "Claude plan" or "Claude API key", decides what an answer costs and who reads the chat.

If a model is missing, look at the row of its AI. "Not connected", "Signed out" or "No key saved" there means that its models are hidden.

## Claude Opus 5.6 or Sonnet 5.6 isn't available
<!-- ask: newest claude; opus 5.6; sonnet 5.6; not offered on your account; not available on my account; admin has to allow a model; zero data retention -->

Both are in the list for a Claude plan and an Anthropic key, but your account has to have them. On a company's Claude plan an admin switches them on first. A company that agreed with Anthropic that nothing is kept can't use Opus 5.6, because Anthropic keeps what is sent to it for 30 days.

A first setup with Claude starts with Opus 5.6. If your account doesn't have it, the room says so at your first message and offers Claude Opus 5.5 at one press, which has neither limit and costs the same with a key. New rooms then start with it too. A default you had before an update stays as it was.

## Let it think harder or answer faster
<!-- ask: effort; reasoning; thinking level; smarter answers; too slow; speed up answers; dial; deep thinking -->

Press the model's name under the message box and turn the dial between **Faster** and **Smarter**. It counts from the next answer.

Higher means that the AI thinks longer before it answers. That helps with hard questions, and takes more time and more of your plan or money. **Medium** is the start and right for most things. GPT-6.2 Sol on a ChatGPT plan starts lower.

The room remembers your choice for later chats and scheduled tasks. Which steps there are depends on the model. Without a dial, the model has no steps to choose from. A gateway may refuse a step: exxperts then takes the nearest one it accepts and shows only those. For an AI at an address, switch [**Thinking**](gateways.md#what-each-model-can-do) on first.

## When your AI stops answering
<!-- ask: no answer; ai stopped working; error message; ai not responding; message not sent; could not be reached; it's busy; something went wrong; ai is down -->

Your message isn't lost. It stays in the chat as **Not sent**, and the line under it says why, mostly with a button that gets you on.

| The line says | What to press |
| --- | --- |
| Your plan's usage limit is reached | **Send at** the time the limit ends ([more](#my-plans-limit-is-reached)) |
| No credit left | **Add credit** |
| Signed out, no key saved, or key not accepted | **Sign in**, **Add key** or **Replace key** ([more](#the-room-says-its-ai-is-signed-out)) |
| This computer is offline | **Send once I'm online**, and stay in the room |
| Still busy, or could not be reached | **Try again** beside your message |
| Could not be reached on this computer | Start the program that runs your AI, then **Try again** |
| Not available on your account, or no longer offered | The button that names another model |
| Stopped in the middle | **Try again**, or write "go on from where you stopped". Before that, while no more words come, the chat says "Waiting for the rest of the answer". exxperts asks once more by itself; Stop ends the wait |
| Sent nothing for minutes | **Try again**, or **Choose another model**. After a minute without a word the chat says "No answer from the AI yet": wait, or press Stop |
| An empty answer | **Try again** |
| Declined to answer | Say it in other words |
| Can't take this much at once | Send less, or choose a model that reads more |

With a second AI connected, you can mostly also [go on with that one](#go-on-with-another-ai-for-now).

**Show details** shows the AI company's own words. On a phone you can choose another AI, but signing in and keys are left to the computer.

## Go on with another AI for now
<!-- ask: use another ai for now; fallback; second ai; does it switch by itself; go back to my own ai; can answer again; backup model; keep working at the limit -->

Press **Use … for now** under the line that says why your AI didn't answer. The button names another AI you have connected. It gets your message and the chat so far, and answers from then on.

exxperts never switches by itself, because another company then reads the chat. A plan you have is offered first. If the other AI is paid by use, the line says that it can cost money.

Once your own AI can be asked again, a line above the message box offers **Go back to** it. Press ✕ there to stay with the new one.

You see no such button if you have only one AI, or if the other one failed a moment ago too. Connect a second one in **Settings → AI models**, or [change the AI](#change-the-ai-in-an-open-chat) yourself.

## My plan's limit is reached
<!-- ask: usage limit; quota; rate limit; out of credit; resets at; used up today's free answers; too many messages; hit my limit; send it later -->

If you have a plan, press **Send at** under the line. Your message goes by itself a minute after the limit ends. Leave exxperts open until then, in the app or the browser. **Don't send it by itself** takes that back.

The button is there only when the company says when the limit ends, and not on a phone. A message with a file goes only while its room is open. If exxperts was closed for more than twelve hours after that time, the message waits for you.

To go on at once, [use another AI for now](#go-on-with-another-ai-for-now). What else helps depends on how you pay:

- A plan: what you do in ChatGPT or Claude itself counts toward the same limit. A smaller model or less thinking makes it last longer.
- A key without credit: **Add credit** opens the page of Anthropic, OpenAI or OpenRouter. For another company, look on its site.
- A key that asked too much in a short time: for a wait under a minute, the room waits and asks again by itself. **Stop** ends that. For a longer one it says so at once, and when the limit ends if the company names it.
- The free start: try again tomorrow.
- Your company's address: ask whoever runs it.

A [scheduled task](scheduled-tasks.md) that met a plan's limit runs again by itself once the limit ends.

"Your monthly limit is reached" is something else: that is [your own limit](usage.md#my-monthly-limit-is-reached) in exxperts.

## The room says its AI is signed out
<!-- ask: signed out; no key saved; did not accept the saved key; sign in again; learning paused; room is waiting; no ai is connected; ai was removed; session expired -->
<!-- open: settings/ai-setup -->

Press **Sign in**, **Add key** or **Replace key** above the message box. The sign-in or the field for the key opens at once. When you are done, your message goes by itself, as long as you stay in the room.

Until then the room waits, and so do learning and scheduled tasks. To go on without that AI, press **Use … for now**, **Choose another model** or **Use another AI**.

- "No AI is connected": press **Connect AI**.
- "Claude plans now connect through Claude Code": [that came with an update](#claude-asks-me-to-sign-in-again-after-an-update).
- You signed out of the AI that new rooms start with: they still do. Choose another in **Settings → AI models**, beside **New rooms start with**.
- You removed the room's AI and chose **None for now**, or its chat is too long for the one you chose: choose another in the room.

A sign-in can also run out by itself, or end when you change your password.

## Sign out, or remove an AI
<!-- ask: disconnect; delete api key; log out of claude; remove provider; forget my key; revoke access -->
<!-- open: settings/ai-setup -->

In **Settings → AI models**, press **···** in the AI's row.

- **Sign out** forgets the sign-in and keeps the row. So does **Remove key**, for an AI you connected by its address.
- **Disconnect**, for a Claude plan, makes exxperts forget it. Claude Code itself stays signed in.
- **Remove account…** deletes the row, its key and its models. ChatGPT and Claude always keep their row.

Your chats and notes stay. If rooms use the AI, exxperts asks what they should use instead, and shows one model of each other AI you have. What was said there, and what you write, goes to that company from then on. **None for now** leaves the rooms waiting until you choose. No room moves to another company by itself.

To take back the permission itself, go to the company too: disconnect exxperts in ChatGPT's settings, delete the key on the page where you made it, or remove GitHub's Copilot program under Applications in GitHub's settings.

## Where is my key kept?
<!-- ask: is my api key safe; where are sign-ins stored; password; can others see my key; auth.json; encrypted -->

On this computer, in exxperts' own folder, locked with a key from your computer's key store. Whoever can use your computer account can use your AI too, so give it a password, and don't lend it signed in. exxperts sends a key only to the company or address it belongs to.

[Where are my passwords and sign-ins kept?](privacy.md#where-are-my-passwords-and-sign-ins-kept) names the place of each one. Never paste a key into a chat. If you did, [change it](privacy.md#i-typed-a-password-into-the-chat-what-now).

## Can I use exxperts without an AI?
<!-- ask: no ai connected; read old chats; skip sign in; just look around -->

Rooms can't answer without an AI, and a new exxperts asks you to connect one before anything else. After that, **Skip this and look around** shows you the app before you give it a first job.

Once you have rooms, they open without an AI too. You can read chats, notes and files, and a line offers to connect an AI again.

## Do I need the internet?
<!-- ask: offline; wifi is down; internet is down; no internet; open rooms without internet; on a plane -->

For answers, yes: without the internet, a company's AI can't answer. Your message then waits, with **Send once I'm online**. You can still open your rooms and read chats, notes and files.

Only [an AI on your own computer](gateways.md#use-an-ai-on-my-own-computer) answers without the internet.

## What uses my AI besides my messages?
<!-- ask: hidden usage; why is my plan used up; background use; learning cost; does it use tokens when idle; saves usage -->
<!-- open: usage -->

A room also asks its AI when it learns from a chat, names a new room, shortens a long chat, searches the web or runs a scheduled task, and when you [ask all your rooms](ask-your-rooms.md).

All of it counts toward your plan or your bill. In rooms on a Claude plan or a Claude key, a smaller and cheaper model takes the notes, unless you chose another. You can [choose one for every AI](memory.md#choose-another-ai-for-the-notes).

See what was used on the [Usage](usage.md) page.

## Can I connect an AI from my phone?
<!-- ask: sign in on phone; add key on mobile; ai models on phone; change provider remotely -->

No. On a paired phone you see your AIs, but connect and remove them on the computer. You can change the model of a chat on the phone: press its name under the message box.
