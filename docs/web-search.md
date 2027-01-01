<!-- guide -->
# Web search

Rooms can look things up on the web from the first day. There is nothing to install and no extra account to make. This page says how it works, what goes where, and how to change it.

## How does a room look something up?
<!-- ask: can it google; search the internet; is it up to date; latest news; look it up; current prices; does it have internet -->

Ask for it: "What does the train to Lisbon cost in May?" The room searches by itself when it needs something current. If it answers from memory and you want it checked, write "look it up".

A search brings back what it found and a short list of pages. The room then opens those that fit and reads them. You see each step in the chat, with the words it searched for and the pages it opened.

Other sites often have a day, a price or a rule old or mixed up. The room is told to go by the page of whoever sets it, such as the office, the maker or the organiser, and to say so where it couldn't confirm it there. For something that matters, open that page yourself: its address stands in the answer.

If you give the address of a page, the room opens that page and doesn't search first.

For a site where something has to be pressed or filled in, or that needs your sign-in, the room uses [its browser](browser.md). Other pages it reads out of sight, which is quicker, also while a site is open there. To see a page yourself, write "show me" with it.

## What can it read on the web?
<!-- ask: open a pdf from the web; read a pdf link; long page; page cut off; article too long; excel file online; can it read this website; umlauts wrong -->

Any public page, and behind a link also a PDF, Word, PowerPoint or Excel file of up to 25 MB. A long page or document comes in parts, and the room reads on where the answer isn't in the first. It keeps no copy of the file.

Some pages write their text only while a browser shows them. For those it uses the Chrome or Edge on your computer, out of sight and without your sign-ins. A notice about cookies gets a no there, never a yes. If there is neither, words can be missing, and the room says so. [No browser on this computer](browser.md#no-browser-on-this-computer) says what helps.

It can't read a scanned PDF from the web, since that holds only pictures. Download it and attach it to your message instead: then the room looks at the pages. It can't pass a check for robots either, and says so.

## Does it ask before it searches or opens a page?
<!-- ask: permission to search; why does it ask to open a page; allow a website; search without asking; does it need my ok -->

An ordinary search doesn't ask. Pages that a search found, and addresses you wrote, open without a question too.

- A room asks before a search [takes private words along](#why-does-it-ask-before-a-search), such as a name from your files.

- A room on **Auto** [opens public websites](workspace-and-bash.md#let-a-room-open-websites-without-asking) without a question. One on **Semi** or **Asks** asks before it opens a site that it chose by itself: [what your answer does](browser.md#when-does-it-ask-before-it-opens-a-website).
- A [long job](jobs.md#a-job-wants-to-open-a-website) asks once. After **Open them** it reads any public page until it is done.

Both still ask before words from your files, mail or notes go to a new site.

## Why does it ask before a search?
<!-- ask: this tells duckduckgo; search for it; the room wrote into this search; does it search for names from my files; my private words in a search; allow this search; stop asking before a search; don't ask again -->

Because the search would tell the search engine something private: from your files, your connected apps, the room's notes, a command's output, a page you are signed in to or a long text you pasted. For example: "Tell Claude or DuckDuckGo “Beatrice” from your files?" It names who may get the words, and the whole search stands under the question.

- **Allow this time** lets it search. The chat doesn't ask again about that word, and a job doesn't until it is done.
- **Allow for this room** ends these questions in the room, and lets the AI [search inside its answers](#what-changes-once-a-chat-has-read-something-private) there again too. To have them back, open **Room settings → What it may do**, press **Private details in web searches** and choose **Asks**. Long jobs ask all the same.
- **Not now** leaves that search out. The room can look for the same thing in other words.

A [scheduled task](scheduled-tasks.md#which-websites-may-a-task-open) leaves such a search out, since nobody is there to say yes. What you wrote yourself, in the chat or in the task, never asks, but a long text you pasted does. A room on **Full access** doesn't ask either.

Most searches ask nothing: everyday words, well-known places and brands don't count. From the room's notes and the sentences of a file, only names, numbers and sensitive topics do. If a search holds more than four other words from your files, it asks too. Some words can still pass, such as a name that is also an everyday word, like Brown, or one that a file writes without a capital.

## What changes once a chat has read something private?
<!-- ask: why doesn't it use chatgpt search; search changed in the middle; chatgpt searches with my private words; provider search private; why does it say chatgpt or duckduckgo -->

For most AIs nothing changes: every search goes out by itself, with only its words, and can ask first.

ChatGPT on a plan, and a gateway model with a tick at **Web search**, also search inside their answers. There exxperts sees the search words only afterwards and can't ask. So that is used only while the chat holds nothing private. Once the room has read a file, mail, a command's output, a page you are signed in to or a long text you pasted, these AIs search like the others: each search goes out by itself, with its words and the date but not your chat, and [asks first](#why-does-it-ask-before-a-search) when it holds a private word.

The room's notes are part of every chat, so they don't count here: ChatGPT or the gateway can carry a word from them into a search without a question. If you don't want that, choose **DuckDuckGo** or **Your own** in **Settings → AI models → Web search**.

After **Allow for this room**, they search inside their answers in every chat of that room.

## Who sees what I search for?
<!-- ask: is my search private; does google know; what goes to duckduckgo; tracking; who gets my questions; anonymous search; privacy of web search -->

The search engine gets the words the room searches for, not your chat. Which engine that is depends on the room's AI and on **Settings → AI models → Web search**:

| The search | Who gets the words |
| --- | --- |
| DuckDuckGo | DuckDuckGo, from your computer's internet address, without an account |
| Your own (SearXNG) | The public search engines it asks, from your computer's internet address |
| The AI's own | The company whose AI answers your chat, and so has your chat already: OpenAI, Anthropic, OpenRouter or your gateway. OpenRouter may pass the words to Exa, a search company |

What a search finds goes to the room's AI, because it writes the answer. The pages a room opens see your computer's internet address, as with any browser.

The room chooses the words. They can hold a name or a place that you wrote in the chat. If you work with confidential things, [turn web search off](#turn-web-search-off).

If something in the words looks like a password or a key, exxperts holds that search back. It can't do that for a search that ChatGPT or a gateway makes inside an answer.

## Choose which search the rooms use
<!-- ask: change search engine; use google; switch to duckduckgo; searxng; chatgpt search; claude search; the ai's own; settings web search; bing; what does a search cost -->
<!-- open: settings/web-search -->

Open **Settings → AI models → Web search**. One choice holds for all rooms:

- **The AI's own**: each room's AI uses the search of its own company. This is the default. DuckDuckGo steps in for an AI without one, and when a company's search doesn't answer.
- **DuckDuckGo**: a public search engine without an account.
- **Your own**: SearXNG, a search program that [runs on your computer](#what-is-searxng-and-do-i-need-it).
- **Off**: no search.

A change holds from your next message, also in chats that are open. There is no Google to choose. A phone shows the setting, and you change it on the computer.

With **The AI's own**, this is who searches and what it costs:

| The room's AI | Who searches | Cost |
| --- | --- | --- |
| ChatGPT plan | ChatGPT | Part of the plan, counts towards its limits |
| Claude plan | Claude, through your Claude Code | Part of the plan, counts towards its limits |
| Claude or OpenAI API key | That company, with a small model where it can | About 1 cent a search, and the tokens it reads |
| OpenRouter, paid models | OpenRouter | What OpenRouter charges |
| A gateway model with a tick at [**Web search**](gateways.md) | The gateway | What the gateway charges |
| Copilot, Google, Mistral, free OpenRouter models, other models at an address | DuckDuckGo | Free |

**Usage** counts each search with the answer it was for. When your [monthly limit](usage.md#set-a-monthly-limit) is reached, nothing goes to a search that costs money: DuckDuckGo is asked instead.

If you had chosen **Your own** or **Off** before this was one choice, ChatGPT may still use its own search beside it. The page then says so in a line of its own, with a button that ends it.

## Turn web search off
<!-- ask: disable internet; no web search; stop it from searching; offline room; keep it from going online; only use my files -->
<!-- open: settings/web-search -->

Open **Settings → AI models → Web search** and choose **Off**. If a line below it says **ChatGPT uses its own search**, press **Turn off too**.

There is no switch for one room alone. For a single answer, write "don't search the web". The AI mostly keeps to that, but nothing holds it back as the setting does.

Without search, a room can still open an address you give it, and it can still use [its browser](browser.md#turn-the-browser-off-in-a-room). To close that way too, turn the browser off in the room.

## The search doesn't work
<!-- ask: search failed; duckduckgo blocked; rate limit; no results; can't search; web search error; it says search is blocked -->
<!-- open: settings/web-search -->

The room says so in its answer when a search fails, and the step in the chat shows the reason.

| What you see | What to do |
| --- | --- |
| DuckDuckGo refuses the search | Some networks are refused after a few searches, and waiting rarely helps. Choose **The AI's own** if your AI [has a search](#choose-which-search-the-rooms-use), or [set up your own](#set-up-my-own-search) |
| Nothing found | Ask with other words, or give the address of the page |
| Web search is off | Choose a search in **Settings → AI models → Web search** |
| Your own search doesn't answer | [Start it again](#my-own-search-doesnt-answer) |

A room that couldn't search may still answer from what it knows. Such an answer can be out of date.

## What is SearXNG, and do I need it?
<!-- ask: own search engine; self hosted search; what does your own mean; is searxng better; private search; searx -->

You don't need it if searching works. SearXNG is a free search program that runs on your own computer and asks several public search engines at once. It helps when your AI has no search of its own and DuckDuckGo refuses your network.

It isn't invisible: the public search engines still get the words, from your computer's internet address. If your SearXNG doesn't answer, the search goes to DuckDuckGo, and the chat doesn't say so.

It needs a second free program that has to run all the time, a "container engine" such as Docker Desktop. Plan some minutes for the setup.

## Set up my own search
<!-- ask: install searxng; start one on this computer; docker; orbstack; podman; colima; how to run searxng -->
<!-- open: settings/web-search -->

Your own search is SearXNG, a free program that runs in a container engine.

1. Install a container engine and open it. [Docker Desktop](https://www.docker.com/products/docker-desktop/) works on Mac, Windows and Linux. [OrbStack](https://orbstack.dev) is a lighter one for the Mac.
2. In the settings of that program, let it start when you log in to the computer.
3. Open **Settings → AI models → Web search** and choose **Your own**.
4. Press **Start one on this computer**. The first time it downloads for a few minutes.

The address is filled in and saved by itself. Rooms use it from the next search.

Colima, Rancher Desktop and [Podman](https://podman.io) work too. Two of them have a catch:

- Podman doesn't start the search again after you restart the computer. Press **Start one on this computer** once more.
- Colima only works when the exxperts data is in your home folder. It is, unless you moved it.

exxperts keeps the search program up to date by itself, from Docker Hub.

## Use a SearXNG that already runs
<!-- ask: connect my searxng server; searxng address; company searxng; json format; another computer; searxng url -->
<!-- open: settings/web-search -->

Open **Settings → AI models → Web search**, choose **Your own**, write its address under **Address** and press **Save**.

That SearXNG must be allowed to answer in JSON, which many don't do at first. Whoever looks after it adds `json` to the list of formats in its `settings.yml`:

```yaml
search:
  formats:
    - html
    - json
```

To test it, open its address with `/search?q=test&format=json` at the end in a browser. If you see plain data instead of an error, rooms can use it.

## My own search doesn't answer
<!-- ask: searxng stopped; container not running; docker is closed; search engine not running; restart searxng; after a reboot -->
<!-- open: settings/web-search -->

Your own search runs only while its container engine runs, such as Docker Desktop or OrbStack. Open that program, then look at **Settings → AI models → Web search**. If the search still isn't running, press **Start one on this computer**.

Meanwhile your rooms keep searching: they use DuckDuckGo instead, and for up to five minutes after your own search is back.

If this happens after every restart of the computer, let the container engine start when you log in.

## Remove my own search
<!-- ask: uninstall searxng; delete searxng; stop my own search; get rid of the search container -->
<!-- open: settings/web-search -->

Choose another search in **Settings → AI models → Web search**. Rooms then stop using your own search, but the program goes on running. It also starts again with Docker or OrbStack, even after you removed exxperts.

To be rid of it, delete the container `exxperts-searxng` in Docker Desktop or OrbStack.

## For those who run it from the terminal
<!-- ask: searxng script; environment variable; EXXETA_SEARCH_PROVIDER; searxng config file; docker port; fixed search for a server; search provider locked -->

With a copy of the source code, `./scripts/searxng` does the same as the button. On Windows it is `node scripts\searxng.mjs`. It knows `start`, `stop`, `restart`, `update`, `status` and `url`.

Whoever starts exxperts can fix the search with two environment variables. They win over the choice in Settings, which then says that it has to wait:

| Variable | Values |
| --- | --- |
| `EXXETA_SEARCH_PROVIDER` | `duckduckgo`, `searxng` or `disabled` |
| `EXXETA_SEARCH_BASE_URL` | The address of your SearXNG |

ChatGPT and a gateway model with a tick go on searching by themselves beside them, until you choose anything but **The AI's own** in Settings.

The choice is stored in `~/.exxperts/app/web-search.json`. If that file can't be read, all rooms use DuckDuckGo, and Settings says so. SearXNG's own settings are in `~/.exxperts/app/searxng/settings.yml`. exxperts leaves that file alone if you wrote your own list of engines into it.

More for administrators is in [Running exxperts](operations.md).
