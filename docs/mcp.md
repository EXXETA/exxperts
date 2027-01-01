<!-- guide -->
# Connectors

A connector lets your rooms use an app or a service, such as GitHub or Canva. You add it once in Settings, switch it on in the rooms that need it, and choose what it may do without asking.

Mail, calendar, Slack, Google, Notion and Linear have their own page: [Everyday apps](everyday-apps.md).

## What is a connector?
<!-- ask: what is MCP; what are connectors; integrations; connect an app; MCP server -->
<!-- open: settings/connectors -->
A connector gives a room tools of another service: look up an issue, read a design, add a customer. The room uses them when you ask for something that needs them. Other programs call the same thing an MCP server.

There are two kinds. One is reached by a web address and works with an account you have there. The other is a program that runs on your computer.

What the room asks a connector for goes to that service. What comes back goes to the AI of that room. The service may cost money of its own; exxperts takes none for it.

## Add an app from the list
<!-- ask: more apps; connect github; add atlassian jira; add canva; add trello; add todoist; connect monday; which apps can I connect; how do I add a connector -->
<!-- open: settings/connectors -->
1. Open **Settings → Connectors** and press **More apps**. All of them stand there, and you can search.
2. Press **Connect** beside the one you want.
3. Do what it asks for: a sign-in, a key, or nothing.
4. [Switch it on in a room](#switch-a-connector-on-in-a-room). A new connector is off in every room.

| It needs | Apps |
| --- | --- |
| A sign-in | Canva, Trello, Todoist, Calendly, Jira and Confluence, monday.com, ClickUp, Airtable, Miro, Granola, Fireflies, Stripe, Sentry |
| A key | GitHub |
| Nothing | Context7 |

No real account has been tried yet.

You add connectors on the computer that runs exxperts. A phone only shows them. The app you want isn't there? [Paste its setup instructions](#add-a-connector-from-its-setup-instructions), or [add it by its web address](#add-a-connector-by-its-web-address).

## Apps you can't add yet
<!-- ask: connect dropbox; connect asana; connect figma; connect hubspot; connect teams; onedrive; sharepoint; why is my app not in the list -->
<!-- open: settings/connectors -->
Some services don't let exxperts in with a sign-in alone. If you search for one of these, the list says so.

| App | What you can do instead |
| --- | --- |
| Outlook | Open it in [the room's browser](browser.md), or give **Calendar** the [private link of your Outlook calendar](everyday-apps.md#connect-my-outlook-calendar) |
| Teams, SharePoint | Open them in [the room's browser](browser.md) |
| OneDrive, Dropbox | If the folder is on this computer, [give it to the room](workspace-and-bash.md) |
| Asana, HubSpot | Make [a sign-in app of your own](#a-service-that-wants-its-own-sign-in-app) there, then add it by its web address |
| Figma | Nothing yet: Figma chooses which apps it lets in |

## Sign in to a connector
<!-- ask: connect button; log in to a connector; sign in again; sign-in expired; reconnect; continue in your browser -->
<!-- open: settings/connectors -->
Press **Connect** on the connector's row in **Settings → Connectors**. The service's own page opens in your browser. Sign in and allow it there, then come back. exxperts waits five minutes for you and never sees your password.

When the row says **Sign-in expired**, press **Reconnect** and do the same again.

To use another account, press the connector's name, then **Disconnect**, and connect again. exxperts then forgets the old sign-in. The connector stays on in its rooms.

## Give a connector its key
<!-- ask: paste an API key; github token; personal access token; change key; key was turned down; where do I get a key -->
<!-- open: settings/connectors -->
Some services give you a key instead of a sign-in. For GitHub, press **Connect** in the list, then the link that asks where to get one. It opens the right page at GitHub. Make a key there, copy it and paste it in.

For a service you add by web address, open **A key, headers or your own sign-in app** in the form and paste the key there.

A key can stop working or run out. Then the connector says **Its key was turned down.** Make a new one at the service, press **Change key**, paste it and save.

The key stays on your computer. Give it only the rights your rooms need.

## Add a connector from its setup instructions
<!-- ask: paste MCP config; mcpServers json; claude mcp add; install connector from readme; setup block; toml config; copy the json; which form do I use -->
<!-- open: settings/connectors -->
Most connectors have a help page with a block to copy, written for some other program. Paste it as it is; you don't have to change anything in it.

1. Open **Settings → Connectors**, press **More apps**, then **From setup instructions or a file** at the end of the page.
2. Paste the block under **Setup instructions**. A command, a link or only the web address works too.
3. Check what was found: its name, and where it goes or what it runs, with every setting. What you fill in stands there in [ ]. If the block holds several, switch off those you don't want.
4. Fill in what is still missing, such as your key. There is a field for each.
5. Press **Add**, then [switch it on in a room](#switch-a-connector-on-in-a-room).

Nothing runs or connects before you press **Add**. Then exxperts connects to it once, or starts its program once, to see that it works. If exxperts finds no connector in the text, copy the whole block, or only the address.

## Add a connector from a file
<!-- ask: mcpb file; dxt file; desktop extension; connector bundle; install a .mcpb; open a connector file; double click extension -->
<!-- open: settings/connectors -->
Some connectors come as one file that ends in `.mcpb` or `.dxt`. It is a program with all it needs.

1. Open **Settings → Connectors**, press **More apps**, then **From setup instructions or a file**.
2. Press **Open a file** and choose it. You see what it is, who made it, and the whole command it will run.
3. Fill in what it asks for, such as a folder or a key, and press **Add**. exxperts then starts it once to see that it works.
4. [Switch it on in a room](#switch-a-connector-on-in-a-room).

The program runs as you, outside the rooms' protection. It can open your files and use the internet, so add only what you trust. Some of these files need Python or uv on your computer; the page says so.

It doesn't update by itself. For a newer file, remove the connector and add it again. **Remove** deletes its program too.

## Add a connector by its web address
<!-- ask: custom connector; add MCP server; remote MCP; connector url; my company's connector; app not in the list -->
<!-- open: settings/connectors -->
You need the address from the service's own help pages, often under the word MCP.

1. Open **Settings → Connectors**, press **More apps**, then **By web address** at the end of the page.
2. Give it a **Name** and paste the **Web address**.
3. If the service gave you a key, open **A key, headers or your own sign-in app** and paste it.
4. Press **Add**. If the row then shows **Connect**, sign in.
5. [Switch it on in a room](#switch-a-connector-on-in-a-room).

Add only services you trust. What a room sends goes to them, and what they send back can change what the assistant does.

A few services, HubSpot for example, first want an app of your own in their developer settings. See [a service that wants its own sign-in app](#a-service-that-wants-its-own-sign-in-app).

## Add a program as a connector
<!-- ask: local MCP server; npx connector; stdio; run a connector on my computer; add a command; uvx -->
<!-- open: settings/connectors -->
Some connectors are programs. Their help page gives a command, such as one that begins with `npx` or `uvx`.

1. Open **Settings → Connectors**, press **More apps**, then **Program on this computer** at the end of the page.
2. Give it a **Name** and paste the **Command**.
3. Put what else the help page asks for, such as a key, under **Settings it needs (optional)**.
4. Press **Add**. exxperts starts it once to see that it works. The first time can take a few minutes.
5. [Switch it on in a room](#switch-a-connector-on-in-a-room).

The program runs as you, outside the rooms' protection. It can open your files and use the internet, so add only what you trust.

Many need Node.js or uv on your computer. If one is missing, the connector says so and links to how to install it. The command has to be one program: signs that join several, such as `|` or `&&`, are refused.

## Switch a connector on in a room
<!-- ask: connector per room; which rooms may use a connector; switched on per room; enable a connector; turn on github in a room; connector off; allow a room to use an app -->
<!-- open: room-settings/connectors -->
Open the room's settings, go to **Room settings → Connectors** and press the switch beside the connector. It works from the room's next answer.

A new connector is off everywhere, so a room can use only what you gave it. Do this at the computer: from a phone the change is refused.

To choose several rooms at once, open the connector in **Settings → Connectors** and press **Choose rooms**. The same button stands there right after you connect an app.

**More apps**, the last row, adds a new one without leaving the room, and it is on in this room at once. Press a connector's name for its page. What you change on that page counts for all rooms.

Then ask in the chat as usual, and name the app if you want to be sure: "Look in GitHub which issues are still open."

## What a room asks before it uses a connector
<!-- ask: why does it ask me every time; allow this time; always allow; stop asking; permission for a tool; approve a connector -->
<!-- open: settings/connectors -->
A tool that only reads runs without a question. A tool that may change something asks you first, in the panel above the message box. There you see exactly what the room would send.

| Press | What happens |
| --- | --- |
| **Allow this time** | It runs once |
| **Always allow** | It runs now and from then on without a question, in every room where the connector is on |
| **Not now** | It doesn't run, and the room is told so |

When a step ends without a clear answer, it may have been done or not. The room is told so, and if it tries the same again, the panel asks you even after **Always allow**, and says that it may be done already. Look in the app first, for example under Sent.

**Always allow** is offered only at the computer. Whether a tool only reads is the connector's own word. If you don't trust it, set its tools to **Ask first** yourself.

A room on **Full access** asks only when the same step may be done already. See [Folders, commands and protection](workspace-and-bash.md). Mail, calendar and the other [everyday apps](everyday-apps.md) ask before every change in any room.

## Choose what a connector may do
<!-- ask: block a tool; always allow a tool; ask first; stop a connector from deleting; read-only connector; reset permissions -->
<!-- open: settings/connectors -->
Press the connector's name in **Settings → Connectors**. Under **Tools** you see everything it can do, in two groups: what only reads, and what may change things. Each has a menu.

| Choice | What it does |
| --- | --- |
| **Always allow** | Runs without asking, also when you're away |
| **Ask first** | Asks you each time |
| **Blocked** | Never runs, in any room |
| **Use default** | Takes your choice back: reading runs, the rest asks |

A choice counts in every room where the connector is on. The tools show once the connector has connected for the first time. A connector can offer up to 2,000 tools. With more, its page says that rooms can use only the ones it lists.

To let a room only look, set everything under **Tools that may change things** to **Blocked**.

## Can a scheduled task use a connector?
<!-- ask: connector in a scheduled task; task didn't use the connector; nobody was there to allow it; run while I'm away -->
<!-- open: settings/connectors -->
Yes. A tool that only reads runs, and so does one you set to **Always allow**. A step that would ask isn't done while you're away. exxperts keeps it for you under **Waiting for you**, and it's done only after your yes, exactly as you see it there.

To let a task change something while you're away, set just that tool to **Always allow** on the connector's page. Mail, calendar and the other everyday apps always wait for you: [A task wants to send or change something](scheduled-tasks.md#a-task-wants-to-send-or-change-something).

## A connector doesn't connect
<!-- ask: can't connect; can't start; not answering; address not found; connector error; connector broken; sign-in didn't finish -->
<!-- open: settings/connectors -->
Its row in **Settings → Connectors** says what's wrong, and mostly has the button that helps. Press its name for more; **Check connection** tries again.

| It says | What to do |
| --- | --- |
| **Not connected** | Press **Connect** and sign in |
| **Sign-in expired** | Press **Reconnect** |
| **Can't connect right now**, **Not answering** | Check your internet, then **Try again** |
| **Address not found** | Press **Change address** and look for a typing mistake |
| **Can't start** | A program is missing or its command is wrong. The line below says which |
| **Can't sign in** | The service wants a key, or a sign-in app of your own. The line below says which |
| **Sign-in didn't finish** | Press **Try again** and stay on the page until it says you're done |

A line that says the address leads to a web page means you pasted the service's website. Look for its connector address.

## The room doesn't use my connector
<!-- ask: connector ignored; room says it has no access; tool blocked; didn't run; connector connected but not used -->
<!-- open: room-settings/connectors -->
Check these in order:

1. Is it on in this room? Look in **Room settings → Connectors**.
2. Does its row in **Settings → Connectors** end with how many rooms have it on? If it has a button or a red dot instead, it isn't connected.
3. Is the tool **Blocked** on the connector's page? The step in the chat then says it didn't run.
4. Did you name the app in your message? "Look in Sentry" leaves no doubt.

A connector whose name has other signs than letters, digits and dashes, from a file you edited yourself, can't be switched on. Rename it in that file.

## A connector asks me for details
<!-- ask: form from a connector; connector wants information; what you send goes to; fill in fields -->
While a tool runs, a connector may ask you something, such as which project you mean. The room shows one card with all fields. **Send** gives your answers to the connector; exxperts doesn't pass them to the AI. **Not now** sends nothing.

Think before you type: the card names the connector your answers go to. Never type a password there.

If the connector stops waiting, nothing is sent.

## Stop a connector that is running
<!-- ask: cancel a tool; connector hangs; takes too long; stop a call; undo what a connector did -->
Press **Stop** in the chat. The step ends at once. The service may have done part of the work already, so look there when it matters. exxperts can't take back what a service did.

A connector that says nothing for five minutes is stopped by itself, and so is one that has run for an hour.

## Change a connector's name, address or key
<!-- ask: rename a connector; change connector url; service moved; new key; edit a connector -->
<!-- open: settings/connectors -->
Press its name in **Settings → Connectors**. **Change address** and **Change key** are there, for a connector you added by web address. For one from the list, only the key can change.

On the same site, the sign-in and key stay. On another site they are dropped, and so is every **Always allow**. The connector stays on in its rooms.

A name can't be changed in the app. Neither can a program's command. Remove the connector and add it again, then switch it on in its rooms.

## Remove a connector
<!-- ask: delete a connector; disconnect an app; uninstall; revoke access; take away access -->
<!-- open: settings/connectors -->
Press its name in **Settings → Connectors**, then **Remove**. exxperts names the rooms that stop using it and asks once more. What is running stops at once, and your choices for its tools are gone.

To take it from one room only, switch it off in **Room settings → Connectors** there.

exxperts forgets the sign-in, but the service may still list exxperts as allowed. You can end that in your account there.

One that came from another app on this computer is removed in that app.

## For people who edit config files

Most people never need this part. It is for connectors you set up in a file instead of the app.

### Where connectors are saved
<!-- ask: mcp.json; config file; mcpServers; config path; project mcp file; imports; edit connectors by hand -->
exxperts reads two files, in this order. The later one wins when both name the same connector.

1. `~/.config/mcp/mcp.json`, shared with other programs
2. `~/.exxperts/agent/mcp.json`, written by the app

```json
{
  "mcpServers": {
    "files": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-filesystem", "/path/to/a/folder"]
    },
    "wiki": { "url": "https://wiki.example.com/mcp" }
  }
}
```

Names take letters, digits and dashes. A name with a space or capitals goes in `displayName`; the app does this for you. An `imports` list brings in connectors from other programs' files. A file in a project folder, such as `.mcp.json`, is not read, and neither is the old `~/.exxperts/app/mcp.json`.

A change counts from a room's next answer. You can write a key into either file. In the app's own file it is [locked](privacy.md#where-are-my-passwords-and-sign-ins-kept) at the next start: a long text that begins with `locked-by-exxperts` stands in its place. To change it, write the new key over that text. In the shared file keys stay plain text.

### Extra headers and keys in a file
<!-- ask: X-Api-Key; custom header; authorization header; bearer token; auth false -->
<!-- open: settings/connectors -->
A service that wants its key in a header of its own gets it under **Extra headers** in the web address form, up to 20 of them. They are sent with every request.

A header called Authorization, or with api key, token or secret as a word in its name, counts as the sign-in. exxperts then doesn't try to sign in for that connector. In a file, say so with `"auth": false`:

```json
{
  "mcpServers": {
    "my-service": {
      "url": "https://example.com/mcp",
      "auth": false,
      "headers": { "X-Api-Key": "your-key" }
    }
  }
}
```

### A service that wants its own sign-in app
<!-- ask: dynamic client registration; client id; client secret; oauth app; redirect url; hubspot; does not support dynamic client registration -->
<!-- open: settings/connectors -->
Some services, HubSpot and many company sign-ins among them, let in only apps you registered with them. exxperts says so when the sign-in fails.

1. In the service's developer settings, make an app with the redirect address `http://localhost:19876/callback`.
2. Remove the connector, then add it again by web address.
3. Open **A key, headers or your own sign-in app** and fill in **Client ID**, and the secret and scopes if you have them.
4. Press **Add**, then **Connect**.

In a file it is an `oauth` entry:

```json
{
  "mcpServers": {
    "crm": {
      "url": "https://crm.example.com/mcp",
      "oauth": {
        "clientId": "…",
        "clientSecret": "…",
        "scope": "contacts.read",
        "redirectUri": "http://localhost:19876/callback"
      }
    }
  }
}
```

## Behaviour

How connector calls are handled, exactly. [SECURITY.md](../SECURITY.md) builds on this part.

### How rooms reach a connector
<!-- ask: proxy tool; stdio http transport; directTools; idle timeout; mcp sampling; connector instructions -->
- A room has one tool for all its connectors, and it reaches only those that are on in that room. `directTools` in a file is ignored.
- Programs run over stdio. Web addresses use streamable HTTP, or SSE where a server offers only that. exxperts speaks every version of the protocol up to the one of 28 July 2026 and takes the newest both sides know.
- A connection opens as the room opens or on first use, and closes after 10 minutes without a call. `idleTimeout` in a file, in minutes, changes that.
- A connector may send instructions for its use. The assistant gets at most 4,096 characters of them, only in rooms where the connector is on. They go to the AI company with the chat.
- A connector can't have the AI write text for it (MCP sampling is off).
- A tool the connector adds while it is connected shows up without reopening the room.

### What a connector can send back
<!-- ask: connector sends a file; picture from a connector; connector document; download from a connector; large answer; structured content; resource link -->
- A picture shows in the chat, and an AI that can see gets it too.
- A file, such as a PDF or a table, is put among the room's [Files](files.md), where the room can read it.
- A document the answer only points to is fetched from the same connector, without a further question.
- A very long answer is kept as a file, and the AI reads it piece by piece.

### Which calls ask and which run
<!-- ask: readOnlyHint; destructiveHint; when does it ask; excludeTools; is always allow safe; blocked tool order -->
What each choice does is under [Choose what a connector may do](#choose-what-a-connector-may-do). The exact rules:

- With nothing chosen, a tool runs when the connector marks it `readOnlyHint: true` and not as destructive, and so does reading a plain resource. Everything else asks.
- **Blocked** wins over every other rule. `excludeTools` in a file does the same.
- **Always allow** holds while the connector stays at the same address, or has the same command and settings. If a tool was marked read-only when you chose, it holds only while it still is.
- In a chat of a room on **Full access**, even **Ask first** runs, but not a change in an [everyday app](everyday-apps.md), nor a step that may be done already. A scheduled task in that room doesn't get this.
- Slack, Google, Notion and Linear follow their own rule, however you added them: they [ask before every change](everyday-apps.md#what-does-a-room-ask-before-it-does-something), even with **Always allow**. **Blocked** still blocks.
- A tool you allowed for one room in an earlier version still runs there while nothing is chosen for it. **Room settings → Connectors** lists those, each with **Remove**.
- What you wrote in the chat never decides whether a tool asks. A room told to send something still meets the question.
- The marks are the connector's own word. They protect you from an assistant that was misled, not from a dishonest connector.

### When nobody answers a question
<!-- ask: question left open; wasn't used because nobody was there; scheduled run connector; declined tool -->
In a chat, a question waits for you, also when you leave the room. If the answer is stopped, or nobody is left who could reply, the tool doesn't run.

In a scheduled task, up to five such calls from one run [are kept for your yes](#can-a-scheduled-task-use-a-connector). Of what isn't kept, a note stays in the chat.

Before a tool runs after your yes, exxperts looks again. If you meanwhile switched the connector off, blocked the tool or changed the address, it doesn't run.

### What is checked before something is sent
<!-- ask: password leak; secrets check; content policy; keys sent to a connector; connector folder; protection and connectors -->
Before each call of the assistant, exxperts looks for passwords, keys and key files by their usual shapes, and stops the call if it finds one. That holds in rooms that work by themselves too. Only the file `app/content-policy.json` in exxperts' data folder can switch it off.

What comes back is looked through as well. Some services repeat the key they were given when they turn a call down. exxperts takes that connector's own keys, passwords and sign-in out of its answers before they reach the chat and the AI. You then read **[secret removed]** in their place.

A program connector runs with your rights, outside a room's protection. A room that can change the connector's folder can change what it runs. See [Folders, commands and protection](workspace-and-bash.md).

### A connector that opens a page of its own
<!-- ask: mcp apps; connector window; connector page in browser; interactive connector -->
A tool can bring a page, which opens in the browser on the computer. That page can use the connector's tools itself. Its calls go by the same choices as the assistant's, but they show no step in the chat, aren't checked for passwords and keys, and aren't ended by **Stop**.

### If your choices can't be read
<!-- ask: reset choices; choices can't be read; every tool asks; mcp-tool-choices.json -->
<!-- open: settings/connectors -->
Your choices lie in `~/.exxperts/agent/mcp-tool-choices.json`. If exxperts can't read that file, every tool asks first, in every room, and no connector can be removed. The connector's page says so.

**Reset choices** there puts every tool of every connector back to its default, also those you blocked. The old file stays beside the new one under another name. A file from a newer version of exxperts isn't reset: update exxperts.

All product names and logos belong to their owners and are used only to name the service.
