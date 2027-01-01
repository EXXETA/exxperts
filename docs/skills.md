<!-- guide -->
# Skills

A skill shows your rooms how you do something, such as your monthly report. You write it once, and every room you switch it on in can follow it.

## What is a skill?
<!-- ask: what are skills; what does a skill do; teach the AI how I do things; reusable prompt; template for a task; what's in a skill -->
<!-- open: settings/skills -->
A skill is a set of instructions for one kind of work. A skill has a name, a line that says when to use it, and the instructions themselves. A skill can also bring documents, templates, pictures and scripts.

Your skills are in **Settings → Skills**. None comes with exxperts: you write them, upload them or get them from the web. A new skill is off in every room until you switch it on there.

| Use | For |
| --- | --- |
| A skill | How you do one kind of work, in the rooms you choose |
| [Instructions](settings.md#instructions-for-every-room) | Rules that always hold |
| [Memory](memory.md) | What a room learns about you as you talk |

## Which way of adding a skill is right for me?
<!-- ask: how do I add a skill; get skills; install a skill; skill store; new skill -->
<!-- open: settings/skills -->
Open **Settings → Skills** and press **Add skill**. The page is on the computer that runs exxperts; a phone shows your skills but can't add any.

| Pick | When |
| --- | --- |
| **Write it yourself** | You can say in words how it should be done |
| **Upload a file** | Somebody sent you a skill or a plugin |
| **From a repository address** | You have a link to skills or plugins on GitHub or a similar site |
| **Browse featured** | You want to look around first |

Everything but your own words is shown to you for a check before it's added. With no skill yet, the four ways stand on the page itself.

## Write a skill of my own
<!-- ask: create a skill; make my own skill; write instructions once; save a prompt; custom skill -->
<!-- open: settings/skills -->
1. Open **Settings → Skills**, press **Add skill**, then **Write it yourself**.
2. Give it a **Name**, such as "Monthly report".
3. Under **Description**, write one line on when to use it. Rooms decide by this line, so be plain: "Use this for the monthly report to the board".
4. Under **Instructions**, write what should be done, as you would tell a new colleague.
5. Press **Save skill**, then [switch it on in a room](#switch-a-skill-on-in-a-room).

The name is saved in small letters with dashes, so "Monthly report" becomes `monthly-report`. It needs at least one letter or number, and no other skill may have it.

## Change a skill
<!-- ask: edit a skill; fix a skill; update my own skill; rename a skill; where is the edit button; change a skill I wrote; change a skill I uploaded -->
<!-- open: settings/skills -->
1. Open **Settings → Skills**, press the skill's name, then **Edit**.
2. Change the name, the description or the instructions. The buttons over the instructions make text bold, a list or a table.
3. Press **Save**.

Rooms use the skill as it was until you press **Save**, and the new text from their next message. If you leave before, your text is kept: the skill says that you have changes that aren't saved yet, and **Keep editing** brings them back. **Discard** throws them away.

The name rooms pick it by after the `/` stays, also when you give it another name. Its scripts and other files stay as they are. To change those, upload the skill again, or change them in `.exxperts/agent/skills` in your home folder.

| You see | It means |
| --- | --- |
| **Edit a copy** | The skill isn't yours alone, such as one in `.agents/skills`, which other programs use too. You get a copy of your own to change. Rooms go on with the first one until you switch the copy on there |
| The top of this skill's file is damaged | Somebody changed the file by hand and the lines with its name and description don't end. **Edit** shows it mended; look at it and save |
| Two texts to choose from | The skill was changed somewhere else in the same lines. The text you don't take stays among its earlier versions |

You change skills at the computer. A phone only shows them.

## Get back an earlier version of a skill
<!-- ask: undo a change to a skill; skill history; go back to an old version; restore a skill; I broke my skill; undo a skill update; previous version -->
<!-- open: settings/skills -->
Open **Settings → Skills**, press the skill's name, then **Earlier versions**. You see each change and what it changed. **Undo this change** takes the last one back. For an older one, press it and then **Go back to before this**. Right after, **Undo** brings back what you had.

exxperts keeps the last 20 versions of each skill, whether you changed it, replaced it or took an update. An update or a **Replace** can change scripts too, and going back brings the old ones back. Only for a skill with more than 50 MB of files do you get back the words alone, and it says so.

If the skill updated by itself, going back switches **Update automatically** off, so that it stays as you want it.

The versions lie on your computer. They go when you delete the skill.

## Add a skill from a file
<!-- ask: upload a skill; import SKILL.md; skill zip; somebody sent me a skill; .skill file -->
<!-- open: settings/skills -->
1. Open **Settings → Skills**, press **Add skill**, then **Upload a file**.
2. Choose a `.md`, `.zip` or `.skill` file of up to 50 MB. A zip needs a file called `SKILL.md` in it; with several, it opens as [a package](#add-a-plugin).
3. Look at what it brings, then press **Add to library**.

If you already have a skill with that name, the button says **Replace**. The new one stays on where the old one was, and your old version is kept under [its earlier versions](#get-back-an-earlier-version-of-a-skill).

A skill from a file never updates by itself. Upload the newer file when you get one.

## Add a skill from GitHub or another site
<!-- ask: skill from github; repository address; import from a link; gitlab skill; private repository; git skill -->
<!-- open: settings/skills -->
1. Open **Settings → Skills**, press **Add skill**, then **From a repository address**.
2. Paste the address and press **Scan**.
3. Pick a skill from the list, look at what it brings, and press **Add to library**. [Plugins](#what-is-a-plugin) stand above the single skills.

A public GitHub address works at once. For other sites, git has to be installed on your computer. A private repository works only if this computer already has access to it. If not, download the skill's folder as a zip and use **Upload a file**.

To stay on one version, add `#` and a tag or a full commit id to the address. A skill from a full commit id never changes.

## What is a plugin?
<!-- ask: plugins; plugin marketplace; does exxperts have plugins; install a plugin; extension; bundle of skills; slash commands from a repository; plugin.json -->
<!-- open: settings/skills -->
A plugin is a package of skills and connectors that belong together, such as everything for sales work. exxperts takes plugins made for other assistants as they are, from a repository or a zip.

What you add becomes ordinary skills and connectors: you can change them, and switch each one on or off in a room.

- A command of a plugin becomes a skill marked **Only when you pick it**.
- Programs that would start by themselves are never added, nor are helpers made for another app. The page says what stays behind.
- Plugins can't be added on a phone.

## Add a plugin
<!-- ask: how do I install a plugin; plugin from github; add a marketplace; plugin zip; several skills in one zip; plugin needs a key -->
<!-- open: settings/skills -->
1. Open **Settings → Skills** and press **Add skill**.
2. Press **From a repository address**, paste the address and press **Scan**. For a zip, press **Upload a file**.
3. Pick a plugin from the list. Its skills are listed with their text, its connectors with where they go or what they run.
4. Switch off the skills you don't want, and switch on the connectors you do. If one needs a key, fill it in.
5. Press **Add**.
6. The plugin's own page opens. Press **Choose rooms** there to switch all of it on in a room at once. If a room has only a part of it on, the page says how much; press the room there to switch that off.

A connector may want you to sign in: press its name on that page. From **Room settings → Skills**, what you add is on in that room at once.

A zip with several skills in it opens the same way. If you already have another skill with the same name, the plugin's one can't be added.

Add only plugins from people you trust. Their skills tell the assistant what to do, and a connector that is a program runs as you.

## Update or remove a plugin
<!-- ask: newer version of a plugin; uninstall a plugin; delete plugin; plugin update; plugin out of date -->
<!-- open: settings/skills -->
Open **Settings → Skills** and press the plugin's name under **Plugins**.

**Check now** shows what its repository has now. Press **Update**, and what is switched on in that list gets the new version; rooms keep it on, and keys you filled in stay. A connector that is new in this version starts switched off. A connector's program changes only if you leave it switched on there; tools you set to **Always allow** then ask again. A skill you changed yourself is switched off there, so your changes stay unless you say otherwise. For a plugin from a file, upload the newer file.

**Remove** takes its skills and connectors with it, also out of your rooms. Only a skill you changed or replaced stays, as a skill of your own. To drop only one skill, open that skill and press **Delete**.

## Look around for skills
<!-- ask: featured skills; recommended skills; browse skills; ready-made skills; where to find skills -->
<!-- open: settings/skills -->
Open **Settings → Skills**, press **Add skill**, then **Browse featured**. You see two public collections on GitHub. Each skill has a line on what it's for and its licence. Press **Add** beside one, look at what it brings, then **Add to library**.

exxperts doesn't write or test these skills. Read what a skill says before you switch it on, above all when it has scripts.

You need the internet for this. GitHub sees that your computer asks for the list.

## Is a skill safe?
<!-- ask: skill scripts; can a skill harm my computer; are skills dangerous; check a skill; malicious skill; hidden characters -->
A skill tells the assistant what to do, so add only ones you trust. Nothing in a skill runs while you add or update it.

Before you add one, the app shows where it's from, its licence, all its files and its instructions. Look for these:

| You see | It means |
| --- | --- |
| Scripts, with **Show scripts** | The assistant can run these programs in a room. Read them, or ask somebody who can |
| A line about files outside its folder | Its text points to other places on your computer |
| A line about hidden characters | It holds text you can't see. Leave it out unless you know why |

A skill's text goes to the AI of the room that uses it, like everything else in the chat.

## When does a skill run its scripts?
<!-- ask: skill script doesn't run; run skill code; commands off; skill can only read; python in a skill -->
<!-- open: room-settings/may-do -->
A room can run a skill's scripts only when two things are on in that room: the skill, and **Run commands**, in **Room settings → What it may do**. Without it, the room can still read the skill's files.

A script runs like any other command of the room. With protection on, it stays inside what the room may open. With protection off, it can reach everything you can. See [Folders, commands and protection](workspace-and-bash.md).

## Switch a skill on in a room
<!-- ask: turn on a skill; enable skill; room doesn't use my skill; skill not working; activate a skill -->
<!-- open: room-settings/skills -->
Open the room's settings, go to **Room settings → Skills** and press the switch beside the skill. It counts from the room's next message.

**Enable all** and **Disable all** switch every skill at once. Press a skill's name to see what is in it. Switch skills at the computer. On a phone the switches show how things are, and pressing one is refused.

**Add skill** there adds a new one the same ways as in Settings, and it is on in this room at once. Your other rooms can switch it on too.

To choose several rooms at once, open the skill in **Settings → Skills** and press **Choose rooms**.

Switch on only what the room is for. The room gets the name and line of each skill that is on with every message, and picks better from a few.

## Use a skill in a chat
<!-- ask: slash command; how do I start a skill; type /; use a skill; call a skill by name; skill list in the message box -->
Ask as usual. When your message fits a skill that is on in the room, the assistant reads it and follows it.

To pick one yourself, type `/` at the very start of the message box. The list **Skills on in this room** opens. Choose one, then write the rest: `/monthly-report for November`.

The list shows only skills that are on in this room. Your [saved prompts](chat.md#save-a-prompt-i-use-often) stand below them. A skill marked **Only when you pick it** never starts by itself, because its author wants it so.

## Why doesn't the room use my skill?
<!-- ask: skill ignored; skill doesn't work; skill missing from the list; room doesn't follow the skill; / shows nothing -->
<!-- open: room-settings/skills -->
| Check | What to do |
| --- | --- |
| Is it on in this room? | Switch it on in **Room settings → Skills** |
| Does its line say when to use it? | A vague line is passed over. Pick it with `/`, or [change the line](#change-a-skill) |
| Is it marked **Only when you pick it**? | Type `/` and its name |
| Does another skill have the same name? | Rooms can use only one of the two. The other one's page says so |
| Is the `/` the first thing in the box? | It opens the list only at the very start |
| Does it need scripts? | Let the room **Run commands**, in **Room settings → What it may do** |

## Update a skill
<!-- ask: new version of a skill; check for skill updates; update all skills; skill out of date -->
<!-- open: settings/skills -->
Open **Settings → Skills**. A skill with a newer version has an **Update** button; with two or more there is **Update all**. Press the skill's name first to see what is new.

Only skills from a repository update. exxperts looks once a day and when you open the page. **Check now** looks at once. Rooms use the new version from their next message, new scripts too.

If you changed the skill on this computer, exxperts asks before it replaces your changes. You can [go back](#get-back-an-earlier-version-of-a-skill) after any update. If the new version holds hidden characters, it stops and offers **Update anyway**.

If the skill is gone from its repository, yours keeps working.

## Let a skill update by itself
<!-- ask: automatic skill updates; auto update skills; stop skill updates; keep skills up to date -->
<!-- open: settings/skills -->
Open **Settings → Skills**, press the skill's name and switch on **Update automatically**. It's off by default, and each skill from a repository has its own switch.

A new version is taken only after exxperts has known of it for 12 hours. One with hidden characters is left for you to decide, and so is a skill you changed on this computer. A notice tells you what was updated.

Leave the switch off for a skill with scripts unless you trust whoever keeps it: the scripts change too.

## Remove a skill
<!-- ask: delete a skill; uninstall skill; get rid of a skill; can't delete a skill -->
<!-- open: settings/skills -->
Open **Settings → Skills**, press the skill's name, then **Delete**. exxperts names the rooms that use it and asks once more. The skill's files and its earlier versions are gone after that, and those rooms stop using it.

To stop only one room from using it, switch it off in **Room settings → Skills** there.

A skill from the folder `.agents/skills` in your home folder can't be deleted in the app, because other programs use that folder too. Delete it there.
