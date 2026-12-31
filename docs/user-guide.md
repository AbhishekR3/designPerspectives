# User guide

Everything designPerspectives (dP) does today, feature by feature. For a short introduction with pictures, read the [README](../README.md) first; for a guided tour of the sample, [the demo tour](../demo/README.md).

`dp help WORDS` and the search in the app's [help card](#help) (press `?`) find the same text.

**On this page:** [At a glance](#at-a-glance) · [Install](#install) · [Five-minute start](#five-minute-start) · [Bring in an existing codebase](#bring-in-an-existing-codebase) · [BMO](#bmo-the-optional-assistant) · [Digests of the code](#digests-of-the-code) · [Connect a coding agent](#connect-a-coding-agent) · [Commands](#commands) · [Home page, hub and catalog](#home-page-hub-and-shared-catalog) · [Committing the model](#committing-the-model) · [Sign-in and roles](#sign-in-and-roles-optional) · [What a role cannot see](#what-a-role-cannot-see) · [Files](#files) · [Features](#features) · [The model as tables](#the-model-as-tables) · [Contracts](#contracts) · [Decisions](#reading-and-changing-a-decision) · [Static export](#static-export) · [Search](#search) · [Help](#help)

## At a glance

- **Start from an empty canvas.** Build the model by adding and connecting boxes.
- **Or start from your code.** dP scans it, shows what it found and asks you about the rest, one question at a time. Your answers become a draft. No LLM is needed.
- **Plan a change in a draft.** Edit a copy of the model, see what was added, changed and removed,
  then apply it to the main model.
- **Lenses** show the same model differently for different audiences: Engineer, Architect, DevOps, Security, Business, or one of your own.
- **[A key on every diagram](#the-key-and-downloaded-pictures)** says what its boxes, symbols, colours and lines mean. A picture that you download has a title and that key, so people can read it without dP.
- **[Logos](#logos-of-technologies).** PostgreSQL, Python, Azure, AWS, Databricks and more than 430 others show their logo before their name: in the boxes, on the lines and in the lists.
- **[A page for people without dP](#static-export).** Make one file of the whole project from the **Download** menu, or a folder for a web server with a command. It opens in any browser, to look at only. You see what is in it before you pass it on.
- **[The model as tables](#the-model-as-tables).** Every element, line, technology and flow in one place, to sort, to filter (what has no description?) and to fill in, cell by cell. For one part, [a page of its own](#dependencies-of-one-element) says what uses it and what it uses.
- **[One search](#search)** (Ctrl/Cmd+K) over all of a project: elements, lines, diagrams, flows, pages, notes, decisions, comments, dP's own help and the files.
- **[Pinned diagrams](#pinned-diagrams).** Pin the diagrams that everybody should find: they stand first in the search and, with a small picture, on the home page. The diagrams you opened last are there too.
- **[What a role cannot see](#what-a-role-cannot-see).** With sign-in on, a role can have a list of tags. dP leaves out the parts with such a tag for the people with that role, so a partner can work in your model without seeing all of it.
- **Characteristics.** Say what each system and container needs, such as Availability or Security, and what it has. dP shows the gap, in one part or in the whole model, and how a draft changes it.
- **Comments, ideas and questions** on any box, line or diagram, with replies and a resolved state.
- **Since you looked.** The bell lists what is new to you: replies and threads by others, a draft someone changed or that fell behind main, a decision that needs a look, a contract that changed for somebody who uses it, and open questions from BMO. The home page shows an "N new" pill on a project with something new. Which of them you have seen is kept by your browser; the server keeps no record of who read what. `dp check` and `dp diff` count comments as information lines, never as errors.
- **Images and files** attached to boxes, lines, diagrams, decisions, notes and comments: PNG, JPEG, GIF, WebP, PDF, text and Office files, up to 10 MB each, stored in the project. Click one to open it, also where you may only read: an image or a text file opens in dP, a PDF in a new tab, and an Office file is downloaded. BMO gets the text of text files only.
- **Files on your computer.** Reference a file on this computer from a box, a line, a diagram, a comment or a decision: dP keeps only the path. Where dP runs on your computer, one click opens it in its default app, within fixed limits (documents and images only, never programs or scripts). BMO can read one picked text file for one run.
- **Find by words.** `find` in the BMO chat, or `dp find`, searches the model, the notes, the records and dP's own docs, and then the files: the code, the documents in the code folder and the attached files, best match first, each with the line that fits best. No LLM and nothing sent.
- **Code search and key code.** Find a function, class or file name in the code (`dp find NAME --code`, or `where NAME` in the BMO chat): the files and lines that hold it, in three labelled tiers, the lines that look like its definition marked and their files first, with secret-looking values masked, no LLM and nothing sent. A component keeps **Key code**: the main files and named things in them that you pin (at most 12), checked against the code each time, with a warning in `dp check` when one is gone. **Suggest files** lists files dP thinks may matter, and BMO can propose rows that dP checks before you pin them.
- **Digests of the code.** dP can write a short text on the code of each container and component: its files, the names in them, what it imports. It says which are out of date, and BMO gets them for the parts around your question. No LLM is needed. BMO can add a summary, which counts after you accept it. [More](#digests-of-the-code).
- **[Your coding agent can use the model](#connect-a-coding-agent).** An agent that writes code can ask dP who uses a part and what was decided, build what a draft designs, and propose a change in a draft. You see what it changed, and take out what you do not want. It never changes the main model.
- **Code files** open in dP labelled as the original or as a planned change, with a compare view in a draft, and **Open in your editor** opens a source file in your own editor. dP changes code files only when a draft is applied.
- **Sticky notes** in Markdown, stuck to a box or line or to the diagram; they are part of the model, so they go through drafts and show in the change list. The **Notes** page lists every note and sticky. Applying a draft that removes objects offers to delete the comment threads about them.
- **A checklist beside the diagram** for starting a project, importing a codebase, or making diagrams that others can
  read. Items that dP can check (labels, descriptions, the scan, the import review) tick themselves.
- **Findings and rules.** dP checks the model against a list of rules and says what needs a look, with the evidence. Your team decides on
  the **Rules** page which rules run and how serious each one is. A rule never stops you from saving.
- **Contracts.** A line can name the file that says what it carries: an OpenAPI or JSON Schema file from the code, or its example data. dP finds who uses each one, shows a change that can break them on the diagram, in the Findings and in the bell, and keeps saying so until someone marks the change as checked. No LLM is needed. [More](#contracts).
- **Decisions (architecture decision records, ADRs)** explain why the architecture is the way it is: the choice, the alternatives,
  and when another option would win. One Markdown file per decision, reviewed in drafts like the rest. A decision can link to web pages, code and local files, and a person without edit rights can propose one ([docs/decisions.md](decisions.md), REC-04).
  A decision can name a rule of dP, and dP then says when it finds something against it. No LLM.
  A decision [reads like a document](#reading-and-changing-a-decision). Press a part to change it, and see beside it who changed the decision and when.
- **[Talk it through](#talk-it-through).** BMO goes through your system with you, one part at a time, and asks what the code cannot say. Only you see the talk. You decide which answers become a note, a decision or a draft. It needs an LLM, or your own agent or chat app.
- **[Design review by hand](#design-review-by-hand)**: a list of problems to look for, answered one by one, with what dP's own checks
  found beside each. No LLM. [BMO can look at the same problems](#ask-bmo-to-review-a-part) as a second opinion.
- **Reference notes**: a library of patterns, anti-patterns and checklists kept beside the model, per project and shared across a hub. Fifteen starter entries can be added with one click ([docs/decisions.md](decisions.md), REC-06).
- **Your files, on your machine.** The model is two JSON files in your repository (`architecture/`),
  written for a clean `git diff`. Nothing is sent anywhere unless you connect an LLM, and then only what you previewed (see BMO below), you allow a [coding agent](#what-to-know-before-you-allow-one), whose AI app gets what the agent reads, or you push your commits to a remote ([Pushing to a remote](#pushing-to-a-remote)).

## Install

dP runs on macOS and Linux only; Windows is not supported. You need Node.js 20.11 or later. The browser UI ships inside the package, so nothing else is needed.

```bash
npm install -g https://github.com/AbhishekR3/designPerspectives/releases/download/v0.14.0/designperspectives-0.14.0.tgz
dp --version
```

Each [release](https://github.com/AbhishekR3/designPerspectives/releases) carries the package as a `.tgz` file; install the one you want by its link. A global install from the git URL (`npm install -g github:AbhishekR3/designPerspectives`) does not work: npm 10 builds the clone without its development tools, so the build stops at `tsc: command not found`.

From a clone of the repository instead:

```bash
npm ci
npm link
```

## Five-minute start

Try the sample first. Make an empty folder and start the demo in it:

```bash
mkdir bank-demo && cd bank-demo
dp serve --demo
```

This creates the sample model, its sample code and a made-up git history, then opens the app at
`http://127.0.0.1:8765`. It also starts a small demo system: five services on ports 4200 to 4204
that call each other over real HTTP, with a banking page at `http://127.0.0.1:4200/`, so System Testing
mode has something live to pause (see [the demo tour](../demo/README.md)).

The app opens inside the bank's **Internet Banking System**, because a model with containers starts in the
**Engineer** lens. Then try three things:

1. **See the big picture, and go back in.** Press the house button in the bar above the diagram: the
   **System landscape** shows every person and software system, and how they connect. Double-click
   **Internet Banking System** to see its containers again, the things you deploy: the web app, the payments service, a Kafka topic, a cache and a database.
2. **See a draft.** Under **Drafts**, open _Tell customers when a payment is held_. It adds a container,
   changes a description and proposes a decision. Turn on the changes view to see each change, and
   switch between **Since it started** and **Against main now**.
3. **Search.** Press **Ctrl/Cmd+K** and type `fraud`, `redis` or `kafka`. The list starts with the elements, lines and
   diagrams; a moment later the decisions, the help and the files that match follow below. Press Enter to open the first one.

[demo/README.md](../demo/README.md) is a guided tour of the demo, with a stop for each feature. The first eight
stops take about half an hour.

To start your own model, run `dp serve` in your project folder. It starts empty and asks "How do you want to
start?": from the code in that folder, or by hand. `dp serve PATH` does the same in another folder.

## Bring in an existing codebase

You do not have to draw a system that exists already. dP reads its code, shows what it found and asks you about
the rest. No LLM is needed for this, and nothing leaves your computer unless you ask BMO.

1. **Scan.** Run `dp serve` in the folder with the code, press **Import code**, then **Guide me**, then
   **Scan the code**. dP reads build and package files (JavaScript, Python, Go, Java, Kotlin, Rust, Ruby, PHP
   and .NET), Dockerfiles, compose and Kubernetes files, code owners, folders and imports.
2. **Answer the questions.** They come one page at a time ("Question 3 of 12"). First what no code can say: what the
   system is called, what it is for, who uses it. Then what dP found: is this a part of the system, what is it, what
   passes along this line? dP shows the file and line behind each proposal. Approve it, correct it, or say
   **I don't know**; an open fact then goes onto your checklist. A long list of similar things shares one page, and
   **Approve all of these** takes what the code backs. You can stop and come back at any time.
3. **Build a draft.** Do it once for the people and systems (C1), then for the containers (C2), then inside
   each container you choose (C3). The draft holds what you approved.
4. **Review it.** Each item is marked _verified_, _partly verified_ or _unverified_, from what dP can check
   in the files. What you answered one by one is accepted already, and the review says what dP could not check.
   Reject what looks wrong; its question opens again.
5. **Apply.** The accepted items go into the model, and dP offers the next level. What is not accepted stays in the
   draft; accept it later and apply again.

Your answers are kept in `architecture/import/interview.json`, with the names of the people who answered, and the facts
about the system itself in `intake.json` beside it. Both go into git. dP refuses a text that looks like a password or a key.

**With BMO.** BMO can add suggestions to these questions. Press **Ask BMO about this level** on the page of a level: with an
LLM connected you see the prompt first and send it, else dP writes the prompt for your own coding agent or chat app. BMO is
told what you answered so far. Its suggestions then stand beside dP's ("BMO suggests …"), and **Use this** fills one in. What only
BMO found comes as questions of its own, and what BMO wants to know comes last. BMO can be wrong: nothing of it is taken until you answer.
Everyone who can open the project sees the suggestions, except people whose role [cannot see everything](#what-a-role-cannot-see). They stay on the computer dP runs on and do not go into git; your answers do.

**After the import** BMO can ask you about what the code does not say: [Talk it through](#talk-it-through).

**More control.** The Import code page has the rest under **Advanced**: the scan report, a readiness table (per
level what is decided and what is left), and other ways to bring in a level: give it to your own coding agent (dP
writes the prompt and the files), paste an import file, or ask BMO. These end in a draft too.

- Folders more than two deep under a container are not proposed as components unless you raise
  `settings.componentDepth` in `architecture/import/intake.json`; the scan says when that happens. A folder that only
  leads to one other folder is not counted, so long package paths need no setting.
- Folders named as tests, docs, examples, scripts, migrations, fixtures, generated or third-party code are not proposed
  either. The page lists them, and you can add one back.
- The questions and assumptions in an import file go onto the checklist. Your answers count as typed text
  in the review and go to BMO in its next turn. The **Importing a codebase** checklist (press **L**) follows the steps.

Nothing imported is labelled in the model: there is no "imported" or "confidence" field. What came from
the code, and the review, is kept in `architecture/import/`. Commands: `dp scan [PATH]`, which also says how many questions wait, `dp import FILE`,
and `dp import --schema`, which prints the JSON Schema of the import file.

## BMO, the optional assistant

BMO is the assistant in dP. It is **on by default, with the handoff backend: no LLM is called until one is connected, and every send is previewed.**
With no LLM connected, a quiet line on the home page ("BMO has no LLM yet: Connect") and a **Connect an LLM** card list the ways to reach one; "Not now" hides the line, and the choice of your own agent or chat app is remembered on this machine. To send prompts directly, someone with the permission `bmo.settings` connects an LLM in the BMO settings (**Settings**, then **BMO**), or with `dp bmo set`. These are the ways:

- **Claude Code on this computer.** If you have a Claude plan and the `claude` program, press **Use Claude Code**. dP finds the program, asks it one tiny question and is ready; there is no key to store. See [With your Claude plan](#with-your-claude-plan).
- **Handoff.** dP writes the prompt and its files into `architecture/import/handoff/` (an import) or
  `architecture/import/handoff/bmo/` (every other task, the chat included). You give the one line it shows to
  your own agent or chat app and bring the result back; dP checks it as it checks a direct answer. dP calls no
  model, needs no key and makes no network call. `demo/bmo-example/` has four prompts, each with a reply to try.
  The folder `bmo/` holds one prompt and its answer. **Write the files** for the same prompt again keeps an answer that is there and not read yet, so **Read the answer** still finds it, also after a reload. Before another
  prompt takes the place of such an answer, dP asks.
- **Paste box.** For a chat app that cannot read files, paste its reply into dP. dP checks it and says what is wrong (cut off, wrapped in prose, not valid JSON, several blocks, too large, or written for another prompt) in a message you can paste back to the chat app. The chat app limit you type is kept in this browser.
- **Command.** dP runs your own agent program from a list of arguments you set (`dp bmo set --backend command --command-arg ARG --command-timeout SECONDS`, or the BMO settings): no shell, a cleaned environment, the prompt on standard input, output and time capped. Anyone who can change BMO settings can make dP run this program on the machine dP runs on. For Claude Code use the first way: it needs no arguments, and it gives Claude no files and no tools.
- **Direct.** dP calls the Claude API, the OpenAI API, Ollama, or another server that speaks the OpenAI chat API
  (see Local models below). The cloud providers need a
  key, which you store in the credentials store (Test connection checks it with one free call); Ollama needs none.

From [System Testing](#system-testing-mode) you can also send one observed call to BMO, masked by field name.

BMO can import a level of the model from the code, make a draft from a description of up to 60 KB of text (about 10,000 words),
explain a diagram, an element or a relationship, challenge a diagram, propose a decision inside a draft,
summarise a draft for a pull request, suggest labels for relationships that say only "Uses", and say which
file is meant when an import matches several. It can also [review a part of the design](#ask-bmo-to-review-a-part): look for known
problems, say whether accepted decisions are followed, and propose stars for characteristics, and [summarise the code](#a-summary-written-by-bmo) of a container or component. In [Talk it through](#talk-it-through) it asks and you answer. The chat
(**Ask BMO...**) answers questions about named objects, up to 50 in one question, about the open diagram or about the whole model; each message is previewed too.

**Which code goes with a question.** Name an object (type `[` in the chat) and BMO gets that object with its files, as far as they fit. When the question names no object, dP searches the whole code folder for the words of the question and adds the parts of files that fit best, at most 12. dP also searches when the files of a named object do not go in whole, and then only in those files. **Explain** on an element or a line, and a [review](#ask-bmo-to-review-a-part) that looks for problems, get code in the same way. An object without code paths gets no code, and neither does a request with a lens that shows no code. When you built [digests](#digests-of-the-code), BMO also gets a few lines on the code of the parts around it.

The preview says "dP searched the code for the words of the request and added 3 parts of files." In the list of files each part has its lines and the reason, such as "found by search: retry, payment". For a question that names no object it also says when nothing fits. The search uses no LLM. It matches words, not meaning, so ask with words that stand in the code, or name the object. The first question about a very large code folder can take a while, because dP reads the folder once.

**Keep a file away from BMO.** This search never adds a file that git ignores. To close any other file or folder, open **Import code**, then **Advanced**, then **About this system**, and add it under **Files and folders BMO and the scan must not open**. Close a git-ignored file there too when it lies in the code paths of an object: naming the object sends that object's files, ignored or not. A file you close there leaves the [digests](#digests-of-the-code) too, at the next build; until then dP neither shows nor sends a digest that names it.

A question stays one turn unless you split it. When material would be left out for its size, the preview offers **Split into turns**. When one turn would be refused, or would lose an object you named, the chat plans the turns first. Each part is previewed and sent on its own, with every way of reaching a model, and a last turn combines the parts' cited statements into one answer. Your chats are kept as past conversations under `.dp/`, with secret-looking values masked. Only you can open them in dP; the newest 50 per project are kept, and you can delete any of them ([security model](CONTRIBUTING.md#code-import-and-bmo)).

An import of C2 or C3, and the label suggestions (on the Import code page, in the guided import or under **Advanced**), can be asked in parts when one request is too small. The preview says when parts are needed or would help, and **Use your own coding agent** has **Split into parts**. Each part is previewed and sent, or written for your own agent, on its own. **Make the draft** then puts the answers together with no LLM, from all the parts or from those answered so far; in the guided import **Add the answers to the questions** makes them suggestions instead. Where two parts give different values, the first wins and a warning says so. Your imports in parts are listed on the Import code page and count among your past conversations. C1, a description and the other tasks are still one request. The command line does not split.

With **Use an LLM** off in the BMO settings, BMO builds no prompt, sends nothing and writes no handoff file. Its commands need no LLM: `find` searches the model, notes, comments, roles, decisions and dP's own docs, then the files of the code folder and the attached files, `help` searches the docs, and `show`, `notes` and `decisions about` read one object. `where NAME` lists the files of the code that hold a name, with their lines. With no LLM the chat answers by search. The help card has a search box over the same docs.

What `find` shows under **In files** is ranked by the words you typed, with their usual endings (`retry` also finds `retries`), and a name such as `parseOrder` is found by its parts too. It matches words, not meaning. Each line names the file, the line that fits best and what that part of the file is, and its button opens it there. Values that look secret show as •••, and files that BMO may not read are not searched. The first search in a large code folder reads for about 2 seconds and says how far it came ("Searched N of M files"); search again to go on from there. Files over 256 KB (documents: 1 MB) are not searched. `dp find` does not stop after 2 seconds (one search reads at most 10,000 files and 64 MB, code first) and keeps what it learned in `.dp/index/`, so its next search is quick. To look for one exact name, `where NAME` is the better tool.

Before anything is sent, a sheet shows where it goes, which files or parts of files and how many bytes, how many values were
hidden, the size of the request against the model's context window (or "limit not set"), and the full prompt. Each hidden value is listed by file, line and key name (never the value); you can send one as it is, or add a key name to a "not a secret" list (a value from a hidden file is always hidden). You send it or cancel. Code excerpts leave the machine only in direct mode, and
only after this step. A text answer comes as short statements, each with citations: an object or line of the model, a file with its lines, a decision or a document. dP checks every citation against what was actually sent, so a made-up file or object is refused. A statement about your system with no valid citation is held back under "N claims without a valid citation"; a general remark is shown and marked "general". The answer says how many statements are cited and that no person has checked it. A citation chip only moves you to something inside dP. [docs/determinism.md](determinism.md) says what dP computes and what BMO proposes. Answers are proposals: a text answer is shown and not stored, except a chat answer, which stays in your past conversations, as the answered parts of an import do, and what BMO says and asks in your talk; an import file or a
decision goes into a draft that you review and apply, what BMO suggests in the guided import waits there for your answer, and a summary of a digest waits until you accept or discard it.

`dp bmo eval` measures BMO on fixed cases in `demo/bmo-eval/` over a temporary copy of a demo bank that is kept as it is: `--canned` scores the shipped answers with no network, `--preview` writes every prompt and one combined hash, and `--yes-send HASH` sends them; a case over the model's context window is not sent. Answers are scored on citations and expected facts, never on wording; reports go to `.dp/bmo/eval/`. Four cases about the search for code have a twin without it (`--case ask/long-file` and `--case ask/long-file-no-search`), so you can see what the search is worth with your model. The fields of a case file are in [demo/bmo-eval/README.md](../demo/bmo-eval/README.md).

The settings live on the server in `.dp/bmo.json`, outside git, and only people with the `bmo.settings`
permission change them. Open them with **Settings**, then **BMO**. They stand on the **Credentials** page. A person who may not see the
credentials gets them as a page of their own, **BMO settings**: it names the credential in use, which stays when they save, and only
someone with `credentials` can choose another. Who may run BMO is the permission `bmo.run` of each project's roles; all three
presets hold it by default. Text tasks (explain, challenge, the summary, the reviews, the talk) work for every role that holds it,
viewers included. Tasks that make a draft need the right to create one, so viewers cannot run them.
BMO is sent only what the person who asks can see ([What a role cannot see](#what-a-role-cannot-see)).
A `.dp/bmo.json` from 0.6.0 that limited the roles is moved into the roles once, when a server that may
write starts (this can create `architecture/roles.json`).

### With your Claude plan

BMO can use the plan you already have with Claude. You need [Claude Code](https://code.claude.com/docs) on the computer that runs dP, and to have signed in there once (`claude`, then follow its steps).

1. Press **Connect** on the home page, or open any BMO task, and press **Use Claude Code**. In a terminal: `dp bmo set --provider claude-code`.
2. That is all. The preview of each question now says that it goes to Claude Code, and **Send** sends it.

Claude only answers the prompt you were shown. It cannot open your files, run anything or use your own Claude Code settings, skills or servers. Each question counts toward the limits of your plan (or toward your bill, when you signed in to Claude Code without a plan). When a limit is reached, dP says when it opens again.

- **What Claude Code adds.** It puts a few fixed lines of its own and the e-mail address of your Claude account beside each prompt. dP cannot switch that off, and each preview says it.
- **The model** is Claude Sonnet 5.6. The BMO settings offer Opus for reviews and Haiku for quick, small questions ([Choosing a model](#choosing-a-model)); `dp bmo set --model NAME` takes any that your account has.
- **For one person.** Your plan is yours, so dP uses it only while it answers this computer alone, not through a proxy, and nobody else has an account in it.
- **After an update of Claude Code** dP first asks it one tiny question again, to see that it still keeps to the prompt. The first answer then takes a few seconds longer.
- **A folder you cloned or copied** never uses your plan by itself. If its settings name Claude Code, press **Use it on this computer** in the BMO settings first.
- **When it does not work**, the card says why: the program is not there, nobody is signed in, a limit is reached or the version is too old (`claude update`). If dP finds the wrong program, or none, name it when you start dP: `DP_CLAUDE=/path/to/claude dp serve`.

### Local models

dP runs no model and has no GPU code. The runtime you use does that work. The points about hardware below are Ollama's
own documentation's claims; dP has not tested them.

- **Apple Silicon:** Ollama uses Metal by itself.
- **NVIDIA:** Ollama needs the NVIDIA driver to use the card (version 550 or newer, 570 or newer for older cards;
  [Ollama's list](https://docs.ollama.com/gpu)).
- **CPU only:** it works without a GPU, more slowly.

**Ollama.** Pull a model, then `dp bmo set --backend direct --provider ollama --model NAME`. dP asks Ollama for the
model's context window, and asks it to refuse a prompt that is too long and not cut it. `--keep-alive SECONDS` says how long the
model stays loaded after a run (0 to 86400).

**Is my model on the GPU?** Run `dp bmo status --runtime`, or press **Check** in the BMO settings. Both show the share on
the GPU as Ollama reports it, for a model that is loaded. The number can be too low. Nothing is sent to the model, so
run a task first if it says the model is not loaded.

**Another local server.** `dp bmo set --backend direct --provider openai-compatible --endpoint http://127.0.0.1:8080
--model NAME --context-window N`. It must speak the OpenAI chat API (for example LM Studio, llama-server or vLLM; dP has
been run only against Ollama's own `/v1`). dP reads no window or GPU share from it, so type the window yourself. A server
on this computer needs no key. One on another computer needs `--allow-custom-endpoint`, https and `--credential NAME`.
In the BMO settings that is **Allow a custom endpoint**: tick it only for an address you trust, because the prompts and
the key then go there.

**The context window** is how much a model can read and write in one request. dP uses the number you type
(`--context-window N`, or the BMO settings), else what Ollama reports, else a table of known Claude API and OpenAI
models, else it says "limit not set". Your own agent or chat app has a window of its own, `--handoff-window N`. It keeps part of the window for the reply and 10% as a margin, and refuses a
prompt that does not fit before sending it. The size is an estimate that can be about 30% low.

### Choosing a model

dP works with every model it can reach, and it checks each answer in the same way: a made-up file or part is refused, whoever made it up. What differs is how
many statements hold, how much a model sees at once (its context window), how long it takes and what it costs. To see how a model does before you rely on it, run
`dp bmo eval` with it. The cases are about the demo, so read the result as a comparison between models, not as a promise for your own system.

**The default.** If you connect Claude Code or the Claude API and name no model, dP uses Claude Sonnet 5.6; for the OpenAI API it is `gpt-6-astra`. `dp bmo set --model NAME`, or the BMO settings, choose another. Up to 0.12.0 the
default for the Claude API was Claude Opus 5.5: if your settings name no model, your next run goes to Sonnet. Each preview says which model it goes to. If you typed prices or a context window for the old model, type them again for the new one: dP looks no prices up, and a window counts for one model only.

**Which model for which BMO task**, for the three Claude models of December 2026. In short:

- **Sonnet 5.6 for most tasks.** It got as many answers fully right as Opus 5.6 and costs about 40 to 50% less.
- **Opus 5.6 where a wrong verdict costs you:** BMO's reviews. It judged right a little more often (28 of 36 verdicts; Sonnet 27, Haiku 24), and the two readers mostly liked its reasons best.
- **Haiku 5.5 where dP or you check every row anyway,** such as an import that could mean several files. It costs about a fifteenth of Sonnet. It misses more, says more that is not quite right, and asks things the code or you already answered.

| BMO's task | Start with | Fully right (Haiku / Sonnet / Opus) | Two readers: is it right, 1 to 5 (Haiku / Sonnet / Opus) |
| ---------- | ---------- | ------------------------------------------------- | ------------------------------------------------------------ |
| Ask a question | Sonnet | 14 / 21 / 22 of 27 | 4.0 / 5.0 / 4.8 |
| Explain a part | Sonnet | 9 / 12 / 11 of 24 | 3.2 / 4.9 / 4.8 |
| Import a level (C1 to C3) | Sonnet | 5 / 9 / 8 of 18 | 2.8 / 4.4 / 4.0 |
| Draft a decision from a draft | Sonnet | 5 / 6 / 6 of 6 | 3.2 / 5.0 / 4.5 |
| Propose key code | Sonnet | 0 / 2 / 0 of 6 | 3.0 / 4.5 / 4.8 |
| Talk it through | Sonnet or Opus | 0 / 7 / 10 of 12 (*) | 2.9 / 4.5 / 4.6 |
| Review a part for problems | Opus | 5 / 7 / 6 of 12 | 3.0 / 4.8 / 4.9 |
| Check decisions | Opus | 6 / 7 / 9 of 9 | 4.2 / 4.8 / 4.5 |
| Propose stars | Opus | 4 / 4 / 4 of 6 | 2.5 / 3.5 / 4.0 |
| Say which file an import means | Haiku | 6 / 3 / 3 of 6 | 4.0 / 4.5 / 5.0 |
| Describe the system in your words | Sonnet; no clear difference | 4 / 3 / 3 of 6 | 4.2 / 5.0 / 5.0 |
| Sum up a draft | Sonnet; no clear difference | 3 / 0 / 2 of 6 | 4.0 / 4.8 / 4.5 |
| Challenge a design | Sonnet; the cases do not tell | 2 / 0 / 0 of 6 | 2.0 / 4.8 / 5.0 |
| Sum up a digest | Sonnet; the cases do not tell | 0 / 0 / 0 of 6 | 4.0 / 5.0 / 5.0 |
| Suggest labels | Sonnet; the cases do not tell | 0 / 0 / 0 of 6 | 2.8 / 4.0 / 4.5 |
| Help with dP | Sonnet; the cases do not tell | 0 / 0 / 0 of 9 | 3.3 / 5.0 / 4.5 |

| All 51 cases, three times each | Haiku 5.5 | Sonnet 5.6 | Opus 5.6 |
| ------------------------------ | --------- | ---------- | -------- |
| Fully right, of 153, form of the answer enforced (as when dP calls the API) | 63 | 74 | 74 |
| Fully right, of 153, form not enforced (as by hand-off, paste or command) | 48 | 69 | 73 |
| Answers dP could not read, enforced / not enforced | 3 / 16 | 0 / 1 | 0 / 0 |
| Held back or not verified (statements, and proposed parts and lines), form enforced | 82 of 1,064 | 46 of 967 | 56 of 1,076 |
| Median time for one answer, form enforced | 11 seconds | 11 seconds | 10 seconds |
| List price of one answer, form enforced | $0.003 | $0.047 | $0.076 |
| A talk of nine rounds, on the demo / on dP's own code | $0.04 / $0.08 | $0.51 / $1.62 | $0.95 / $2.89 |

**How to read this.** Measured on December 27 and 28, 2026, at the effort "medium", with the prompts of `dp bmo eval` and dP's own checks, through a coding agent's command line and not through the API. "Fully right" is strict: every expected source cited, every
expected gap named, nothing made up. An answer can miss it for one word and still be useful, and whether a verdict of a review is right is counted apart. With 6 answers for each model a difference of one or two means nothing. "Start with" is a judgement from both columns and the price. (*) Four cases of their own, form not enforced; the other rows have it enforced. In nine
whole talks on the demo and nine on dP's own code, the readers saw Sonnet and Opus level and Haiku well behind. The two readers were an Opus and a Sonnet that did not know whose answer they read; they come from the same maker as what they
judged. The prices are list prices of that month, and a subscription counts in its own way. Models change: run `dp bmo eval` for yours.

When dP calls the Claude API itself, the API makes the model keep to the form of the answer. If the model does not manage it, dP uses nothing of that answer and says so; asking again can work, and each try is billed. By hand-off, in a chat app or with a command nothing does, and one answer of Haiku in ten could not be read. A higher effort made Haiku
a little better (68 of 153) and made it invent more sources.

**How long an answer may get, and what that can cost.** Each task has a limit for its reply. When dP calls the Claude API, or an OpenAI model that it knows to think first, it adds room for the thinking, because the API counts that too. You pay for
what the model writes and not for the limit: with Sonnet 5.6 a usual answer costs about $0.05, so $20 a month is some 400 answers, and one that uses all of its room $0.20 to $0.50 plus the prompt. To set a hard limit, put
`"maxOutputTokens": 8000` in `.dp/bmo.json`; thinking counts toward it, so a low one cuts answers off. dP waits 280 seconds for an answer; `"timeoutSeconds"` in the same file sets another time.
More than 290 seconds does not help on the page or with a model on your own computer, because the connection ends after five minutes: ask for less there. The runs behind the table had no limit from dP.

## Digests of the code

A digest is a short text on what the code of one container or component holds: its files, the names defined in them, what it imports from other parts, and where the program starts. dP makes it from the files by fixed rules. No LLM is needed and nothing is sent. You can read the digests yourself, and BMO gets them, so that it also knows something of the code around the part you ask about.

**Build them.** Open **Import code** and find **Digests of the code**, then press **Build digests**. Or run `dp digest build`. Only containers and components with code paths have a digest, and only of the main model. The first build reads all their files; dP never builds one by itself. A model whose code paths hold more than 50,000 files is refused.

**See where they stand.** The list on the page, and `dp digest status`, say for each one:

- **up to date**, or **out of date** with the reason, such as "1 file changed: sample_code/payments/orchestrator.ts". A changed, new or gone file does that, and so do a file that belongs to another part now, other code paths or a new scan.
- **not built**.
- **names a closed path**: you closed one of its files to BMO since, or git ignores it now. Nothing of it is shown or sent until you build it again.
- **cannot be read**: its file is damaged, a link, or made by a newer dP.
- **not checked**: dP did not get to all the files within 2 seconds, or the code is not on this computer. Press **Look again** to go on. `dp digest status` has no such limit. Without the code you can still open the digests that are there.

The line of a digest says so too when its `.md` file is missing or was changed by hand, when a code path leads to no file, and when dP does not show its [summary](#a-summary-written-by-bmo).

**Build the 2 out of date again** builds what needs it and nothing else. dP says when a digest is out of date, and tells BMO so, but it never repairs one without being asked. Press **Open** to read a digest.

**The files.** Digests are text files in `architecture/import/digests/`. Commit them with the model: `dp commit` takes them along. `MAP.md` there is the map of the whole code: its folders, where programs start, which part imports which, and the code that belongs to no part. The same code gives the same files, so a build that finds nothing new changes nothing. Do not edit them, because the next build writes them again. A file there that dP did not write stays as it is, and dP says so. A digest that came with a clone was not built on your computer. The page and `dp digest status` say that, and BMO gets it as text that it cannot cite. Build it again to change that.

**What is not in them.** Files that git ignores, files you closed on the Import code page, files whose name says that they hold secrets (such as `credentials.ts` or `.env`), and values that look secret. Tests, samples, documents and data are only counted. So are files of types dP does not know, such as `.vue` or `.dart`: a digest names their endings, and dP neither reads them nor notices a change in them. dP finds imports and names by pattern, so some can be missing. A digest that is in git's history stays there when you close one of its files later.

**What BMO gets.** When you ask about an object, or let BMO explain it: its digest and those of up to 12 parts beside it. When the question names no object: the map, and the digests of the boxes on the open diagram. They stand beside the code of the object itself, and take at most 5% of the prompt, from the room there is for code. The preview lists them under "What the prompt holds", as "Digests of the code", and in the prompt each says whether it is up to date. Imports, reviews and the other tasks get none. A request made in a draft gets the digests of the main model, one about an older version none. BMO can cite a line of a digest only when your computer read it in the code and it is up to date.

### A summary written by BMO

A digest lists what is there; it does not say what it is for. BMO can write that in a few sentences.

1. Open a digest and press **Summarise with BMO…**. This needs an LLM, or your own agent or chat app. The digest must be up to date and built on your computer. You see the prompt first, as always.
2. The summary waits for you, on this computer only. Read it, then press **Accept** or **Discard**. **Next** goes on with the next part that has no summary.
3. An accepted summary is a file beside the digest (`<id>.summary.md`), with your name and the date. From then on BMO gets it with the digest, marked as something an LLM wrote and a person accepted, and cannot cite it. **Remove…** takes it out again. When you close a file that it names, dP neither shows nor sends it, and says so.

BMO can be wrong, so check a summary before you accept it. It does not change the description of the object. dP does not keep one that holds what looks like a secret, or that names a closed file. When the code changed before BMO answered, the summary is kept and marked out of date. When the digest was built again meanwhile, you see the answer and dP does not keep it. Your own agent's reply is treated in the same way, however late you read it, unless you closed a file whose code was in its prompt meanwhile: then ask again.

In a terminal: `dp digest build --component payment-orchestrator --summary` builds that digest and shows what would be sent, and `--yes-send` sends it. `dp digest accept payment-orchestrator` shows the summary and asks.

**Who may do what.** Reading digests: everybody who can open the project. Building them: `import`. Asking BMO: `bmo.run`; dP keeps the answer only when you also hold `import`. Accepting, discarding and removing: `edit`. For people whose role [cannot see everything](#what-a-role-cannot-see) all of this is closed, and their questions to BMO get no digests.

### A file for coding agents

`dp context --write` writes the main model into one Markdown file, `architecture/CONTEXT.md`: the systems and people, the parts with where their code is and their key code, who uses what, and the accepted decisions. A coding agent, or a new colleague, can read it before the code. No LLM is needed.

- Give another place with `dp context . --write docs/architecture.md`. The name must end in `.md`.
- dP writes the file only when you run the command, never after a change of the model. Run it again when the model changed. The same model gives the same file.
- dP writes over the file only when it wrote it and nobody changed it since. Your own `AGENTS.md` is safe.
- As soon as a role has a "Cannot see" list, the command needs [`--as ROLE`](#for-one-role). A file for a role that sees more than another role must go outside the project and its code folder. A file you wrote before the list was made still holds everything: delete it, or write it again.

An agent that can use tools does not need this file: it can [ask dP itself](#connect-a-coding-agent), and then it always gets the model as it is now.

## Connect a coding agent

A coding agent is an AI app that reads and writes code, such as Claude Code. You can let yours use the model. It then asks dP by itself while it works. The way it asks is called MCP (Model Context Protocol), which many AI apps know. dP needs no LLM of its own for this.

It is for three jobs:

1. **Build what a draft designs.** The agent reads the plan of a draft, writes the code, and looks again to see what is left.
2. **Keep to the design.** Before the agent changes a file, it asks which part the file belongs to, who uses that part, and what was decided about it.
3. **Propose a change.** The agent writes a change of the architecture into a draft. You [look at it](#what-the-agent-changed), change it, and apply it or not.

The agent never changes the main model.

### Allow it and connect it

You do this once for each project, in a terminal, on the computer where the agent runs (macOS or Linux, as for all of dP).

1. In the project's folder, run `dp mcp accept --as architect`. You can name any role of the project: it decides [what the agent may see and do](#whose-agent-it-is).
2. dP says what this agent may see and change, what no agent can do, and that what the agent reads goes to the LLM of its AI app. Then it asks "Let this agent use …?". Type `y` and press Enter.
3. dP prints the lines for your AI app. Add them to the app's list of MCP servers, as the table below says.
4. Start the app again. Then ask the agent something, such as "What does our architecture say about the payments service?".

The lines look like this:

```json
{
  "mcpServers": {
    "designperspectives": {
      "command": "/usr/local/bin/node",
      "args": ["/usr/local/lib/node_modules/designperspectives/dist/cli.js", "mcp", "/home/sam/shop", "--as", "architect"]
    }
  }
}
```

They name Node.js and dP by the place where they are now. When one of them moves, which an update can do, run `dp mcp accept` again: it prints the new lines. They are for your computer only. Everybody in a team runs `dp mcp accept` on their own. When `XDG_CONFIG_HOME` is set in your terminal, the lines also have an `env` with it, so that the app finds your OK. With a command of the table below, add `--env XDG_CONFIG_HOME=FOLDER` before the `--`.

In the table, COMMAND is the `command` that dP printed, and ARGS are its `args`, one after the other with a space between them. Put one that has a space in it between quotes.

| AI app | How to add dP |
| ------ | ------------- |
| Claude Code | In a terminal: `claude mcp add designperspectives -- COMMAND ARGS`. Options of Claude Code go before the `--`: `--scope project` writes the file `.mcp.json` in the project, and `--scope user` adds dP for all your projects. Or put the lines into `.mcp.json` yourself. `/mcp` in a session, or `claude mcp list`, shows whether dP is connected. |
| Claude Desktop | **Settings… > Developer > Edit Config** opens the file `claude_desktop_config.json` (macOS: `~/Library/Application Support/Claude/`, Linux: `~/.config/Claude/`). Put the lines there, quit the app fully and start it again. Its logs are in `~/Library/Logs/Claude/`, in the files `mcp*.log`. |
| VS Code | Run **MCP: Add Server** from the Command Palette and choose **Command (stdio)**. The file for all workspaces is `~/.copilot/mcp-config.json`: the same lines, with `"type": "stdio"` and `"tools": ["*"]` beside `command` and `args`. **MCP: List Servers** shows it. |
| Cursor | `.cursor/mcp.json` in the project, or `~/.cursor/mcp.json`: the same lines, with `"type": "stdio"` beside `command` and `args`. |
| Codex CLI | In a terminal: `codex mcp add designperspectives -- COMMAND ARGS`. Or write a table `[mcp_servers.designperspectives]` with `command = "…"` and `args = ["…"]` into `~/.codex/config.toml`. `codex mcp list` shows it. |

**Tried with dP:** Claude Code, on 2026-12-29. The other four follow the documentation of each app, read on that day. Nobody has tried them with dP yet.

For the example above, the line for Claude Code is:

```bash
claude mcp add designperspectives -- /usr/local/bin/node /usr/local/lib/node_modules/designperspectives/dist/cli.js mcp /home/sam/shop --as architect
```

### What the agent can ask for

The agent has five tools. It chooses among them by itself. You can also name one: "Read the plan with `get_plan`."

| Tool | What for | What the role needs |
| ---- | -------- | ------------------- |
| `search` | Find parts, lines, decisions, notes and comments of the model by words, and pieces of code and documents. | `open` |
| `get_context` | What the model says about a part, a line, a diagram or a decision, or about the part that a file belongs to: what it uses, who uses it, its contracts and data, the decisions about it, and where its code is. Without any of these: an overview of the whole model. | `open` |
| `get_plan` | The list of drafts, or the plan of one: what to build, change, connect and remove, and what of it the code has already. | `open` |
| `check` | What dP's rules find in the main model or in a draft. For a draft it starts with what is new there. | `open` |
| `propose_draft` | Add, change and remove parts and lines, in a new draft or in one that is there, also one that you made. | `draft.create` for a new draft; `draft.edit` for one that is there (with sign-in on, `draft.edit.any` for one that somebody else started) |

An answer has at most 40,000 characters and says what was left out. `get_context` has no comments: `search` finds them by their words. As in BMO's prompts, values that look like secrets are hidden, and no piece of a file that you closed to BMO is shown.

**What an agent can never do**, whatever its role holds: change the main model, apply or discard a draft, commit, push, run BMO, test calls, or touch credentials, roles or settings.

**What it cannot change in a draft:** flows, decisions, ratings, cost, links and attached files. When it removes a line, the steps of flows along that line go too. A person has to add them again, or [bring the line back](#what-the-agent-changed) and the steps with it. dP tells the agent which flows lost steps, and asks it to tell you. One call holds at most 500 changes, and either all of them are made or none. An agent starts no new draft while 50 are open that an agent made or changed: apply or discard some first. An agent makes a draft at most 20 MB large, or three times as large as the main model if that is more; then it tells you.

### Whose agent it is

| Sign-in | How the agent is started | What it may do |
| ------- | ------------------------ | -------------- |
| Off | `--as ROLE` (the ID or the name of a role; `dp roles list` shows them) | What that role may see and do, within the limits above. It may change any draft when the role holds `draft.edit`. |
| Off | Neither `--as` nor `--user` | Only read. As soon as a role of the project has a ["Cannot see" list](#what-a-role-cannot-see), it gets nothing, and a role has to be named. |
| On | `--user NAME`, which is required | What that person may see and do here, within the limits above. |

- A role that holds neither `draft.create` nor `draft.edit`, such as Viewer, only reads.
- What the role cannot see is left out of every answer, and the answer says "parts you cannot see are left out". As soon as a role has a list, `architecture/roles.json` must be the accepted copy (`dp roles accept`), as [for the commands](#for-one-role).
- An agent decides nothing about who sees what. A tag that a "Cannot see" list names stays on its part, and dP refuses a change that would show a hidden part to people with such a role. When the main model or a list changed after the agent's work, applying the draft can still show something. The Apply dialog then says what, for example: `Applying this draft shows "The api" and 18 more things to people whose role cannot see them now.` It stops nothing: you decide.

### What ends the OK

Your OK is for one project, for one role or person, and on this computer. It ends when:

- you run `dp mcp revoke` in the project's folder, which takes back every OK for the project (in a hub: `dp mcp revoke --hub HUB`, with `--project ID` for one project);
- the role may see or do something else now, or the person has another role;
- the code folder or the users file is another one;
- the project's files are deleted from a hub, or a new project is made in the folder.

It counts from the agent's next call on. The agent then tells you which command to run, and nothing has to be started again after it.

With **Use an LLM** off in the BMO settings, an agent gets nothing either.

### In a hub

For a project that a hub lists, always name the hub. `dp mcp accept --hub HUB --as architect` asks about each project of the hub in turn, and `--project ID` asks about that one only. The lines that dP prints then start `dp mcp --hub HUB`: one entry in your AI app for all projects of the hub that you allowed. The agent says with each call which project it means. It may leave that out while there is only one that it can use.

### What to know before you allow one

- **What the agent reads goes to the LLM of its AI app.** dP shows no preview, as it does before BMO sends something. Your OK stands in its place.
- **The role is no protection against somebody at this computer.** It holds for what the agent gets from dP. The files of the project are open to whoever uses the computer, and to an agent that reads them itself.
- **An agent can follow a text that it reads.** Somebody may have written an instruction into a description or a note. dP marks all such texts as data, and that is no guarantee. What protects your model is that an agent changes drafts only, and that you look at a draft before you apply it.
- **dP and the agent can work at the same time.** You can have the project open in `dp serve` while the agent works: one save waits for the other, at most 5 seconds. "Another dP is saving this project at the moment, so this was not saved. Try again." means what it says.

### What the agent changed

A draft that an agent changed says so: "Changed by an agent, 5 min ago". This stands under the draft's title in the **Drafts** list and in the strip above the diagram. Point at it to read for whom the agent worked.

Open the draft and press **What the agent changed** in the strip. A list opens at the top of the panel at the right, with every change of the agent and the texts before and after.

- **Previous** and **Next**, or the arrow keys, go from one change to the next and show each on its diagram. So does a click on its name.
- **Edit** opens the panel or the editor of the thing, where you change it as you want to have it.
- **Take out** undoes this one change, also when you changed something else in the draft since. For something that the agent removed, the button is **Bring back**. When other things hang on it, dP first says what goes or comes with it, and the button says so too: "Take out, with 4 lines". You take out one change at a time.
- **Put back…** takes the whole draft to how it was before the agent began. dP first says what that takes away. What people changed in the draft after the agent is lost with it.

Each of them is one step: **Undo** (Ctrl/Cmd+Z) in the draft brings back what it took away. You need the right to change the draft. A person whose role cannot see everything does not get this list.

**Changes made in one go.** All that an agent changes in a draft is one go, until a person or another agent changes the draft. After several goes, a box at the top of the list lets you choose one.

**How long this works.** It rests on copies that dP makes before an agent changes a draft: the last 5 goes of each draft, for 30 days, and only on the computer where the agent worked. They go when the draft is applied or discarded. Without them, the list says "What the agent changed is not kept on this computer, or not any more, so nothing can be taken out here." The change list of the draft still shows everything that is new, changed or removed compared with the main model, and you can edit it as in any draft.

**While you look at the Apply dialog,** an agent can go on working. When the draft or the main model changed since the dialog was opened, **Apply** does nothing: the dialog says that an agent or somebody else changed it, and shows the new state. Look at it, then press **Apply** again.

## Commands

On a Mac you can type the command as you like: `dp`, `dP`, `DP` and `Dp` are the same, with everything that follows (`dP serve`). Linux keeps capital and small letters apart. To have it there too, type this once and open a new terminal (for zsh, write `~/.zshrc`):

```bash
echo 'alias dP=dp DP=dp Dp=dp' >> ~/.bashrc
```

Scripts and build files should always say `dp`.

| Command                               | What it does                                                                                                                                                                                                                                                                                                              | Main options                                                                                                                                                                                                                                                                                                         |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dp serve [PATH]`                     | Serve the model in the browser. Creates an empty model if the folder has none.                                                                                                                                                                                                                                            | `--demo` sample model, code and history; `--port` (8765); `--host` (127.0.0.1); `--read-only`; `--insecure`; `--users FILE`; `--code-root DIR` (default: the folder a hub names for the project, else the project folder); `--hub` serve a hub folder; `--accept-code-folders` (with `--hub`, not with `--read-only`: accept the code folders outside the hub that `hub.json` names, then end); `--allow-host NAME`; `--allow-target-host NAME` (System Testing: let intercept points forward to that host); `--traces DIR`; `--log-requests` (one JSON line per request on standard error); `--no-open` |
| `dp init [PATH]`                      | Create the model without starting the server.                                                                                                                                                                                                                                                                             | `--demo`; `--empty` (default); `--name NAME`; `--hub` create a hub (with `--demo`, the demo hub); `--own-history` make a git repository in the project folder, with no commit (not with `--hub` or `--demo`, and not inside another repository)                                                                                                                                                                                                                     |
| `dp check [PATH]`                     | Check the model, its drafts and its code mapping. Also `dp validate`. Exit code 0 OK, 1 problems, 2 no model. A warning that someone acknowledged is not printed and is counted in the last line, which says OK or Failed. Which rules run is set in the project (the Rules page); an information line names what is switched off there. One information line counts the comment threads (never a warning or an error).                                                                                                                                                                                    | `--fail-on warn\|error` what fails the check: problems only (`error`, the default), or warnings that nobody acknowledged too (`warn`); `--strict` the same as `--fail-on warn`; `--preset NAME` run the rules of a preset (`c4-basics`, `structure`, `data`, `microservices`, `event-driven` or `security-basics`) too, for this check only (repeat for more); `--json` print the result as JSON (errors, warnings, infos, comment counts, findings, the acknowledged count, stale acknowledgements and what was not checked); `--code-root DIR`; `--hub` check every project and the catalog                                                                                                                                                                                                                     |
| `dp checklist [PATH]`                 | List the project's checklist: each item with its state (open, done, skipped or wrong), its answer, and what dP found for the items it checks itself; then the [design reviews](#design-review-by-hand), each row with its verdict and note. The counts at the end leave the rows out. It reads the main model on disk and changes nothing. Exit code 0 whatever the state, 2 no model. | `--json` |
| `dp contracts [PATH]`                 | List the contracts on the model's relationships: the file, who makes it, who uses it, and whether it changed since somebody checked it. Read-only: mark them as checked in the browser ([Contracts](#contracts)). Exit code 0 OK, 1 `--fail-on` failed, 2 no model or a model that cannot be read. | `--json` (the same answer as JSON; the exit codes stay); `--fail-on breaking\|any` (fail on an open finding, see [Contracts](#contracts)); `--code-root DIR` (the folder with the contract files; default: the one the hub names for the project, else the project folder) |
| `dp diff [PATH]`                      | What changed since a git branch, tag or commit, with the count of new comment threads and replies, and a section **Consumers to tell** when a change reaches somebody who uses a contract.                                                                                                                                                                                                                                                                           | `--base REF`; `--head REF`; `--format md\|json`; `--out FILE`; `--exit-code`; `--no-code`; `--code-root DIR`                                                                                                                                                                                                         |
| `dp commit [PATH]`                    | Commit the `architecture/` folder to git, and nothing else ([Committing the model](#committing-the-model)). Exit code 0 committed or set, 1 refused, failed or nothing to commit, 2 no model. | `-m TEXT` (`--message`); `--on-apply on\|off` (set commit on apply, and stop); `--accept-programs`; `--also-elsewhere` (with `--accept-programs`) |
| `dp metrics [PATH]`                   | How the parts of the model depend on each other: Ca, Ce, instability and cycles for each system, container and component, counted from the model's lines. Exit code 0 OK, 1 a model that cannot be measured (or a wrong option), 2 no model.                                                                                                                                 | `--level system\|container\|component`; `--json`; `--csv`                                                                                                                                                                                                                                                            |
| `dp export html [PATH]`               | Write a read-only snapshot of one project that opens in a browser with no server: a folder, or one file ([Static export](#static-export)). Without `--yes` it only prints the report of what the export holds and writes nothing. Exit code 0 OK, 1 refused, 2 no model or unreadable version. | `--out DIR` (required), or `--single-file --out FILE.html`; `--model main\|ref:<git ref>`; `--as ROLE` ([below](#for-one-role)); `--with` / `--without` lists; `--date YYYY-MM-DD`; `--allow-secret-looking FIELD`; `--code-root DIR`; `--yes` to write |
| `dp export csv [PATH]`                | Write the model's elements as CSV: ID, name, type, parent, technology, owner (shown, with where it is inherited from) and one column per tag group. Exit code 0 OK, 1 refused, 2 no model or unreadable version. | `--model main\|ref:<git ref>`; `--as ROLE` ([below](#for-one-role)); `--out FILE` (with a byte order mark; without it the text goes to standard output) |
| `dp push [PATH]`                      | Push the project's commits to its remote ([Pushing to a remote](#pushing-to-a-remote)). Exit code 0 pushed, set or nothing to push, 1 refused or failed, 2 no model. | `--set-remote ADDRESS` (set and accept the address, and stop); `--token NAME` (with `--set-remote`); `--yes`; `--accept-programs`; `--also-elsewhere` (with `--accept-programs`) |
| `dp plan DRAFT [PATH]`                | The coding plan of a draft: what to build, connect, change or remove.                                                                                                                                                                                                                                                     | `--check` how much the code already does (exit 1 while steps are open); `--against REF`; `--format md\|json`; `--out FILE`; `--code-root DIR`                                                                                                                                                                        |
| `dp scan [PATH]`                      | Scan the code for what a C4 model needs: dependencies, Dockerfiles, compose, folders and imports. No network, no model. Writes `architecture/import/evidence.json` and `analysis.json`, and says how many questions of the guided import wait. Exit code 0 OK, 1 problem, 2 no model.                                                                                            | `--plan` print the readiness table; `--prompt` write the handoff files for one level; `--level c1\|c2\|c3` (with `--prompt`); `--container ID` (with `--prompt --level c3`); `--json`; `--code-root DIR`                                                                                                             |
| `dp digest build [PATH]`              | Read the code and write the [digests](#digests-of-the-code) of the containers and components into `architecture/import/digests/`. No network, no model (only `--summary` asks one). Exit code 0 built or nothing new, 1 nothing could be built, an asked part was refused, or a summary was wanted and not asked for, 2 no model. | one of `--level c2\|c3` (`c2` builds the components inside too where a container has no code of its own), `--container ID` (with the components inside) and `--component ID`; `--summary` (with `--container` or `--component`: then show what BMO would be sent for a summary of that part); `--yes-send` (send it); `--code-root DIR` |
| `dp digest status [PATH]`             | Say which digests are up to date with the code, and why not. Writes nothing. Exit code 0 whatever the states, 1 dP could not look, 2 no model. | `--json`; `--code-root DIR` |
| `dp digest accept ID [PATH]`          | Put the summary that BMO wrote for a container or component into the project's files, with your name from git. It prints the summary and asks; without a terminal it prints the command that accepts it. Exit code 0 accepted, 1 not accepted, 2 no model. | `--yes HASH` (at least 12 characters of the hash it printed: accept that summary without asking) |
| `dp digest discard ID [PATH]`         | Remove the summary that waits or, when none waits, the accepted one. It asks as `accept` does. Exit code 0 discarded, 1 not discarded, 2 no model. | `--yes HASH` |
| `dp import FILE [PATH]`               | Check a JSON import file and bring it into the model as a draft. Nothing reaches the main model until its items are accepted and the draft is applied. Exit code 0 OK, 1 problems, 2 no model.                                                                                                                            | `--check` check only, create nothing; `--title TITLE`; `--schema` print the JSON Schema and exit (no file needed); `--code-root DIR`                                                                                                                                                                                 |
| `dp bmo status [PATH]`                | Show the BMO settings, the context window dP knows and whether a run is possible. Never prints a key. | `--runtime` (also ask Ollama for the window and the share on the GPU); `--json` |
| `dp bmo set [PATH]`                   | Change the BMO settings in `.dp/bmo.json`. Only the options given change.                                                                                                                                                                                                                                                 | `--enabled` / `--disabled`; `--backend handoff\|direct\|command`; `--provider claude-code\|anthropic\|openai\|ollama\|openai-compatible` (`claude-code`: [your Claude plan](#with-your-claude-plan)); `--model NAME`; `--endpoint URL`; `--clear-endpoint`; `--allow-custom-endpoint`; `--credential NAME`; `--budget TOKENS`; `--context-window N`; `--clear-context-window`; `--handoff-window N`; `--clear-handoff-window`; `--keep-alive SECONDS`; `--clear-keep-alive`; `--command-arg ARG` (repeat); `--command-timeout SECONDS`; `--clear-command`; `--accept-command` (alone: accept, on this computer, the command that a cloned or copied folder brought; until then dP does not run it)                                               |
| `dp bmo run TASK [PATH]`              | Run one BMO task: `import-level`, `describe-to-model`, `explain`, `decision-from-draft`, `draft-summary`, `challenge`, `suggest-labels`, `ask` or `help` (both with `--question TEXT`), `propose-key-code` or `resolve-imports` (these two with `--element ID`; the rows dP checked are printed on standard output, the rest on standard error, and nothing is pinned, drawn or saved), a [review](#ask-bmo-to-review-a-part): `antipattern-review`, `check-decisions` or `propose-ratings`, or `digest-summary` (with `--element ID`: a [summary](#a-summary-written-by-bmo) of the digest of one container or component, which then waits for `dp digest accept`), or `talk` (with `--element ID`: one round of [Talk it through](#talk-it-through); it prints BMO's questions and stores nothing). Shows what would be sent, each file with its lines and the words that found it where dP searched, and sends nothing without `--yes-send` (exit code 1).                                                                                                 | `--yes-send`; `--show-prompt`; `--level c1\|c2\|c3`; `--container ID`; `--diagram KEY`; `--element ID`; `--relationship ID`; `--lens NAME`; `--draft ID` (with any task but `talk`: read that draft's model); `--as ROLE` ([below](#for-one-role)); `--entries LIST` and `--decisions LIST` (what a review asks about); `--text-file FILE` (at most 60 KB); `--question TEXT` (`ask`, `help`; with `ask`, `--element` and `--relationship` name the objects); `--read-result` (handoff: check the answer that was written); `--code-root DIR`                                                                                                      |
| `dp find WORDS... [--path PATH]`      | Search the model, notes, sticky notes, comments, decisions, roles and dP's own docs, then the files of the code folder and the attached files by the words in them. Computed, no LLM. Exit 1 when nothing matches. `--json` prints `{query, hits, files}`. It keeps an index of the files in `.dp/index/`. The folder goes behind `--path`, because every word after `find` is searched for. With `--code` (and `--scope ID`, `--limit N`, `--json`): search the code folder only, through BMO's file gate, with masked lines. |
| `dp help [WORDS...]`                  | Search dP's own docs and command help; `dp help <command>` prints that command's help. Needs no project. |
| `dp context TARGET [PATH]`            | Print the context pack BMO would read for an object or diagram, as Markdown or `--json`, without the system text. Nothing is sent. It does not search the code, so a run can hold parts of files that are not here. `--for explain\|review\|code\|agent` says which pack: `code` adds code excerpts and the [digests](#digests-of-the-code); `agent` is what a [coding agent](#connect-a-coding-agent) gets about it: who uses it, its contracts and data, what was decided, and where its code is, with no code in it. `--as ROLE` prints what that role would get ([below](#for-one-role)). |
| `dp context [PATH] --write [FILE]`    | Write the whole main model as one Markdown file for coding agents ([more](#a-file-for-coding-agents)); without FILE, `architecture/CONTEXT.md`. A file that dP did not write, or that somebody changed, stays as it is. Exit code 0 written or nothing to change, 1 refused, 2 no model. | `--as ROLE` ([below](#for-one-role)); `--code-root DIR` |
| `dp mcp [PATH]`                       | Let a [coding agent](#connect-a-coding-agent) read the model and propose changes in drafts, over MCP. An AI app starts this and talks to it over standard input and output, so you do not run it yourself. It opens no port. A person has to allow the agent first, with the next command. | `--as ROLE` (with sign-in off) or `--user NAME` (with sign-in on); without them the agent only reads; `--hub` (PATH is the folder of a hub); `--users FILE`; `--code-root DIR` (not with `--hub`) |
| `dp mcp accept [PATH]`                | Show what an agent started with these options may see and do, ask whether it may, and print the lines for the AI app. It needs a terminal: no option answers for you. Exit code 0 accepted, also when it was before, 1 nothing accepted. | the options of `dp mcp`, and `--project ID` (with `--hub`: ask about this project only; repeat for more) |
| `dp mcp revoke [PATH]`                | Take back every OK for agents in the project, on this computer. An agent that is running gets nothing from its next call on. Exit code 0 taken back, also when there was none, 1 refused (also for the folder of a hub without `--hub`). | `--hub` (all projects of the hub); `--project ID` (with `--hub`: only this one; repeat for more) |
| `dp users init [PATH]`                | Turn on sign-in: create architect, engineer and viewer with random passwords (printed once). The architect holds the hub permissions.                                                                                                                                                                                                                              | `--users FILE`                                                                                                                                                                                                                                                                                                       |
| `dp users add NAME [PATH]`            | Add a user.                                                                                                                                                                                                                                                                                                               | `--role ROLE` (architect, engineer, viewer, or a role the project defines); `--password-stdin`                                                                                                                                                                                                                                                             |
| `dp users passwd NAME [PATH]`         | Set a new password. Signs that user out.                                                                                                                                                                                                                                                                                  | `--password-stdin`                                                                                                                                                                                                                                                                                                   |
| `dp users remove NAME [PATH]`         | Remove a user (not the last one who can manage a project or the hub). Their stored BMO conversations are removed too. So is a prompt of theirs that waits for their own agent. In a hub that covers the projects on its list; dP says where to look in one that was taken off.                                                                          |                                                                                                                                                                                                                                                                                                                      |
| `dp users role NAME ROLE [PATH]`      | Set a role (a role ID of the project) everywhere, or in one hub project.                                                                                                                                                                                                                                                                             | `--project ID`: `none` (no access) or `default` (remove the project role)                                                                                                                                                                                                                                            |
| `dp users list [PATH]`                | List users and roles.                                                                                                                                                                                                                                                                                                     |                                                                                                                                                                                                                                                                                                                      |
| `dp users hub NAME [PATH]`            | Set the hub permissions a user holds (`hub.admin`, `credentials`, `bmo.settings`); the hub keeps one `hub.admin` holder.                                                                                                                                                                                                  | `--set LIST` (or `none`)                                                                                                                                                                                                                                                                                             |
| `dp roles list [PATH]`                | Show the roles in use (`architecture/roles.json`, the accepted copy, or the presets), what each one cannot see, and a change on disk that waits.                                                                                                                                                                                                    | `--project ID`; `--users FILE`                                                                                                                                                                                                                                                                                       |
| `dp roles accept [PATH]`              | Accept a changed `architecture/roles.json`: until then it grants nothing. Exit 1 when refused (for example, nobody would be left to manage the project).                                                                                                                                                                  | `--project ID`; `--users FILE`                                                                                                                                                                                                                                                                                       |
| `dp credentials list [FOLDER]`        | List credentials: names, providers and scopes, never values.                                                                                                                                                                                                                                                              |                                                                                                                                                                                                                                                                                                                      |
| `dp credentials add NAME [FOLDER]`    | Add a credential. The value is read from standard input. | `--provider NAME`; `--host HOST` (for a git token); `--scopes LIST`; `--note TEXT` |
| `dp credentials rotate NAME [FOLDER]` | Give a credential a new value, read from standard input. | `--host HOST` (for a git token) |
| `dp credentials remove NAME [FOLDER]` | Remove a credential.                                                                                                                                                                                                                                                                                                      |                                                                                                                                                                                                                                                                                                                      |
| `dp credentials test NAME [FOLDER]`   | Test a credential with one free call (the model list of the provider), or a git token at the remote it was chosen for. Prints works, refused, can't reach or locked. Exit 0 when it works, 1 otherwise. The value is never printed. | |
| `dp credentials backup --to PATH`     | Write one passphrase-protected file with the key, the sealed credentials and the BMO settings. The passphrase is typed at a prompt. PATH must be absolute and outside projects, hubs and git working trees. |                                                                                                                                                                                                                                                                                                                      |
| `dp credentials restore PATH [--yes]` | Restore a backup file. Asks for the passphrase; lists what it would add or replace, and replaces nothing without `--yes` (or a typed yes).                                                                                                                                                                              |                                                                                                                                                                                                                                                                                                                      |
| `dp --version`                        | Show the version.                                                                                                                                                                                                                                                                                                         |                                                                                                                                                                                                                                                                                                                      |

Examples:

```bash
dp serve --port 9000 --no-open
dp serve --code-root ../my-service     # the folder the components' code paths point into
dp serve --read-only                   # nobody can change anything
dp check --fail-on warn                # warnings that nobody acknowledged also fail (the same as --strict)
dp check --preset structure            # with the rules of the preset Structure, for this check only
dp check --json                        # the same result as JSON, with the findings and the comment counts
dp digest build && dp digest status    # write the digests of the code, then see where they stand
dp context --write                     # the model as one file for coding agents, architecture/CONTEXT.md
dp mcp accept --as engineer            # let your coding agent use the model with this role, and print what its app needs
dp mcp revoke                          # no agent gets anything from this project any more
dp checklist                           # what is still open on the checklist
dp contracts --fail-on breaking        # exit 1 when a contract changed in a way that can break someone who uses it
dp diff --base origin/main --exit-code # exit code 1 when the model changed
dp export html --as partner --out site # the report of a snapshot for the role partner; --yes writes it
dp export html --single-file --out ../model.html --yes  # one file, to pass on
dp plan tell-customers-when-a-payment-is-held --check
dp users add sam --role engineer --password-stdin < password.txt
dp users role sam viewer --project payments
dp credentials add claude-key --provider anthropic < key.txt   # the value stays out of your shell history
dp credentials add git-token --provider other --host git.example.org < token.txt
dp push --set-remote https://git.example.org/team/arch.git --token git-token
dp push
```

**Network access.** `dp serve` listens on `127.0.0.1` by default, and the server answers only requests
addressed to localhost. A `--host` on any other interface (for example `0.0.0.0`) is refused unless one
of these holds:

- sign-in is on (`dp users init`), so every change needs a user;
- `--read-only` is given, so nothing can be changed; or
- `--insecure` is given, which says that anyone who can reach the server can change everything.

Even with sign-in, the server speaks plain HTTP. Put a TLS proxy in front before you use a network.
Of the hidden files and folders (names starting with a dot) in the code folder, dP opens only a short list, read
only with secret values masked: `.github/` and files such as `.env.example` and `.gitlab-ci.yml`, plus what
someone adds under **Dot files dP may read** on the Roles tab, for that computer only. `.env`, `.git`, `.dp`
and files that hold keys are never opened, and dP never writes a hidden file.

File format promise: the `workspace.json` and `designperspectives.json` files written from 0.6.0 on keep opening in later versions.
dP's own files (comments, checklist, decision records and `architecture/roles.json`) keep opening from the
1.0.0 release candidate on. A test opens and saves a project written by each release since 0.6.0.

### For one role

`dp export html`, `dp export csv`, `dp context` and `dp bmo run` make something for others to read. `--as ROLE` names the role
it is for, by its ID or its name, and dP leaves out what that role [cannot see](#what-a-role-cannot-see).

- As soon as a role of the project has a "Cannot see" list, these four commands need `--as`, for you too. Without it they stop with exit
  code 1 and list the roles. For everything, name a role with an empty list, such as `--as architect`.
- They also stop while `architecture/roles.json` is not the copy that was accepted on this computer. In a fresh clone or a CI job, run
  `dp roles accept` first.
- In an older commit (`--model ref:REF`) dP leaves out what the role cannot see there, and also what it cannot see in the model as it is now.
- For a role with a list, `dp bmo run` refuses the tasks `import-level`, `describe-to-model`, `suggest-labels` and `digest-summary`, puts no
  [digests](#digests-of-the-code) into a prompt, starts no agent program of yours and reads no answer from the hand-off folder.
- `dp context --write` for a role that sees more than another role does not write into the project or its code folder, because people with that
  other role may read there.
- `dp mcp` needs a role in the same way, for the [coding agent](#whose-agent-it-is) that it answers.
- Every other command, such as `dp find`, `dp check` and `dp diff`, reads the files as they are and hides nothing.

## Home page, hub and shared catalog

`#/home` (the house link at the top of the sidebar) is the home page: a card per project with a
picture of its landscape, what needs a look (model problems, findings to look at, drafts behind
main, decisions due or with a trigger met, shared tables written by several projects, copies that drifted from the
catalog), what is being watched, and the latest decisions. It also has the diagrams that somebody
[pinned](#pinned-diagrams) and the ones you [opened last](#last-opened).

The **Data** page (`#/catalog`) lists each shared table with the elements that read it (R) and the
elements that write it (C, U or D), and shows the letters next to each name. "Written by several"
counts every project with a create, update or delete on the table, including an old write whose
letters were never chosen.

A **hub** serves several projects from one folder:

```json
// hub.json
{
  "version": 1,
  "name": "Acme Retail Bank",
  "catalog": "catalog",
  "projects": [
    { "id": "onboarding", "path": "onboarding" },
    { "id": "payments", "path": "payments" }
  ]
}
```

In a project's entry, two more fields can stand:

- `"codeRoot"`: the project's code folder, written from the hub folder (such as `"../shop-code"`) or as a full path.
  Left out, the code is in the project's own folder.
- `"gitByDp"`: written by dP when it made a git repository for the project. Leave it as it is.

Each project is an ordinary project folder, inside the hub folder. Architects add one from the
home page with **New project**. It asks how to start: from existing code (with or without an LLM), by hand (with
or without LLM help), the demo, a model that is already in a folder, or a copy of another project's model. For existing
code or an existing model, put its folder into the hub's folder first, and pick it from the list. Every other start
makes a new folder. The dialog also offers a history and a code folder of the project's own
([below](#a-projects-own-history-and-code-folder)). When a folder brings settings of its own (roles, a "not a secret" list, commit on apply), dP says what they
change and asks before it uses them. An architect (the hub permission `hub.admin`) can remove a project from the home
page: first it is unlisted from the hub and its files stay; then, in a separate confirmed step, its
files can be deleted too. What somebody adds or changes inside a listed path between the list and your
confirmation is deleted with it. Only a folder dP made inside the hub goes whole, with code and other files that you put in it, and not when the
project's **Code folder** or another git repository is inside it. For any other project `architecture/` and `.dp/` are
deleted, and the git history dP made for it (see below). A **Code folder** that `hub.json` names is never deleted, and
links are never followed. A `hub.json` you write by
hand is trusted: its paths are checked when the hub loads, but only write entries for folders you
trust (see the [security model](CONTRIBUTING.md#security-model)).

### Pinned diagrams

Pin the few diagrams that everybody should find. A pin is part of the model and the same for all who open it.

**Pin one.** Open the diagram or the flow and press the small pin at the end of the path above it. The pin is filled while the diagram is
pinned. Or press **Details** at the right edge of the window and tick **Pinned**, or right-click the empty canvas and choose **Pin this
diagram**. Take a pin away in the same three places. Every kind of diagram can have a pin, and so can a flow. You need the right to edit.
Without it you see what is pinned and can change nothing.

**Where pins show.**

- On the home page, on the project's card, with a small picture: the first three, then "N more". The table view of the projects has no pins.
- In the search, before you type anything.
- In the sidebar, as a small mark beside the diagram.

**What happens to a pin.**

- It is saved into the version on screen. A pin that you set in a draft shows in its list of changes, and reaches the main model
  when the draft is applied. The home page shows the pins of the main model.
- It stays when the element is renamed, and goes when the diagram goes. Undo brings both back.
- A code diagram is there only while its element has code paths. Take them away and its pin does not show; give the element code paths again and it does.
- For someone whose [role cannot see everything](#what-a-role-cannot-see), the pins of hidden diagrams are left out.

### Last opened

Above the projects, the home page has the diagrams and flows that you opened last, newest first. They stand in one row: as many as fit, at
most eight. In a hub they come from all its projects, with the project's name. The search lists them too, for the project you are in.

Only this browser keeps the list, for each person who signs in on it. Another browser has a list of its own, and nobody else sees yours.
Diagrams of a draft or of an older version are not in it, and a diagram that is gone drops out.

### A project's own history and code folder

A project does not have to share a folder or a git repository with the code it describes.

**Its own history.** In **New project**, tick **Give this project its own history**. dP makes a git repository in
the project folder, on the branch `main`, with `.dp/` in its `.gitignore`. It makes no commit: you make the first
one from **History** ([Committing the model](#committing-the-model)). The tick cannot be set, and the dialog says
why, when the hub folder is inside a repository (the history is kept there) or the folder has a history of its own
already; dP also refuses when git is not installed. The demo bank has no tick. For a single project, outside a hub,
use `dp init --own-history [PATH]`.

**Its code folder.** Name it in **Code folder** in New project, or later in **Settings…** on the project's card on
the home page. Both need `hub.admin`. Write it from the hub folder or as a full path; leave it empty (or press
**Use the project's own folder**) for the project's own folder. The code tree, the viewer, the scan, search, key
code, backtracking, BMO, the coding plan and applying a draft then use that folder. When the folder is in git,
earlier versions of the code come from its repository.

- **Who may choose.** From a browser on the computer that runs dP, any folder that passes the checks. From another
  computer, or when `dp serve` answers more than this computer (`--allow-host`, or a `--host` that is not loopback),
  only a folder inside the hub. You can always name a folder in `hub.json` by hand.
- **A folder outside the hub needs a yes on this computer.** `hub.json` can come with a clone, so a folder it names
  outside the hub shows nothing until someone confirms it: open **Settings…** in a browser on that computer and press
  **Confirm this folder**, or stop the server and run `dp serve HUB --hub --accept-code-folders`. That command prints
  the folders that `hub.json` names, marks the new ones, accepts them and ends without serving; start `dp serve`
  again without it. It exits with 1 if a folder could not be accepted.
- **What dP refuses:** a whole disk; your home folder or a folder above it; a hidden folder, `.git` and `.dp`; the
  hub folder or one above it; the shared catalog, the hub's `reference/` folder and other projects' folders; the
  project's own `architecture/`; dP's key folder and dP's own package; a folder through which the users file could
  be read; and a folder that does not exist or cannot be read. The project's own folder, a folder inside it and a
  folder above it are allowed.
- **Two questions.** If what you typed is a link, or below one, to a place outside the hub, dP says where it leads
  and asks first ("This folder leads to another place"). If another project reads the folder, or a part of it, dP
  names the projects and asks ("Share this code folder?"): people of one project then read the code the other uses,
  and people who apply drafts there can write to it.
- **What a change does.** People who can open the project read the code in the new folder, and people who apply
  drafts there can write files in it. The project's undo history is emptied, the last scan stays as it was until the
  next one, and dot files that were allowed before must be allowed again. Planned code edits in open drafts will
  mean files in the new folder; the dialog says how many drafts hold some.
- **No code.** A folder that cannot be used does not stop the hub. The project has no code until it can, and its
  card says why ("No code: …"); people without `hub.admin` are told to ask someone who runs the hub. The pages that
  need code give the reason, and offer no scan and no write of planned code. Put the folder back, or choose another
  one in **Settings…**. This includes a folder that is gone ("The code folder is not there any more") or whose path
  now leads somewhere else ("The code folder leads to another place now"): dP writes nothing there, does not make the
  folder again, and refuses a scan, so that the last one is kept. In a draft, files already planned still show in
  its change list and in the open viewer, but not on the code diagram. On a disk that ignores letter case (a Mac, as
  usually set up), a rename by case only (`shop` to `Shop`) also turns the code off, until you open the project's
  **Settings…**, `hub.json` changes or dP restarts.
- **Commands on one project.** `dp check`, `dp scan`, `dp serve` and the other commands run on a project folder
  inside a hub use the code folder that `hub.json` names, and say so in one line on standard error. `--code-root`
  overrides it. A command that reads code checks that folder against the hub's own users file (`.dp/users.json`),
  not against a file the hub is served with by `--users FILE`, so keep such a file out of every code folder. `dp check --hub` uses each project's code folder and warns about one it cannot use. In CI, a folder
  outside the hub that nobody confirmed on that machine is not used: give it with `--code-root`.

**When model and code are in two repositories,** they no longer share commits. `dp diff --base` in the code
repository's CI, and plan progress against a branch (`dp plan DRAFT --against BRANCH`), need both repositories
checked out. A branch or commit name is looked up in each: the model in the model's repository, the code in the code
folder's. A project that stays inside its code repository works as before.

**Removing a project with its history.** When the whole folder goes, its `.git` goes too. When the folder stays,
`.git` goes only if dP made it for this project and nothing in it is anyone else's: every commit, stash and staged
file holds only `architecture/` and `.gitignore`, no other work tree or submodule uses it, and dP can see all of
its history. The dialog says "Its history goes too: N commits" and how many of them were never pushed, as far as the repository knows, or why the history stays. The accepted address of its remote is forgotten with it. If something is committed between
the list and your confirmation, dP asks you to look again.

`catalog/` holds the elements several projects share (people, systems, databases). A project keeps a
**linked copy** of each one it uses: its name, description and technology come from the catalog and
are copied into every project as soon as the catalog changes; the rest is the project's own. Elements
list their **data** (tables, topics, buckets; shared on a catalog element, private on a project's
copy), and each relationship says which data it **reads or writes**. The **Shared catalog** page shows
who uses each shared element and who reads and writes each table.

One sign-in (`<hub>/.dp/users.json`) covers every project, and a person's role can differ per project (each project defines its roles)
(`dp users role NAME ROLE HUB --project ID`), including `none`: no access, and the project is hidden
from that person everywhere in the hub.

**History** (`#/history`) lists the git commits that changed the models, newest first, and what is not committed yet. Under
each commit stands in sentences what it changed, by project: "Payment Service was added.", "Decision 0003 … is now
Accepted.", "Web app → Orders (Reads): technology changed." The name in a sentence is a link: it opens the thing as it was
in that commit, and a removed thing in the version before. The first eight sentences are shown; press **N more** for the
rest. Of a very large commit dP lists 100 changes and says how many more there are. Boxes that were moved and lines that were restyled are one line at the end. **Open this version, compared with
the one before** shows the whole commit on the diagrams. **Commit…** there commits the model folder ([below](#committing-the-model)),
and **Push…** sends the commits to the project's remote ([Pushing to a remote](#pushing-to-a-remote)).

**Credentials** (in the list at the left, or **Settings**; for people with the permission `credentials`): keys and tokens dP uses to reach other services. Values are always sealed
(AES-256-GCM) in `.dp/credentials.json`, never in git, and never shown again after saving; the list shows
name, provider, scopes, dates and whether a value is locked. The sealing key is `DP_SECRET_KEY` when you
set it; otherwise dP creates a key file on the first save at `~/.config/dp/credentials.key` (or under
`$XDG_CONFIG_HOME/dp/`), outside every project. Each row has **Test**, which makes one free call to the
provider. **Back up…** and **Restore…** write and read one file protected by a passphrase you type.

A **git token** (provider `github`, `gitlab` or `other`) also has a **Host**, such as `git.example.org`, or
`git.example.org:8443` with a port: dP gives the token to no other host. Left empty, it is `github.com` for
`github`, `gitlab.com` for `gitlab` and none for `other`. The host is saved with the value, so you change it by
rotating the credential. A token saved by an earlier version of dP has no host; the page says to type the token
again. Its **Test** asks the remote for which the token was chosen ([Pushing to a remote](#pushing-to-a-remote)).
An earlier version of dP shows a token that has a host as locked, and cannot restore a backup that holds one.

## Committing the model

dP can turn what changed in a project's `architecture/` folder into a git commit, with a message that says what
changed. You can also go on committing with git yourself. dP pushes only when you ask ([below](#pushing-to-a-remote))
and never pulls.

**What a commit holds:** every file under `architecture/` that differs from the last commit (the model, layout,
decisions, drafts, comments, checklist, reference notes, attached files and the digests of the code), and nothing else. What you have
staged elsewhere stays staged. The files of your code folder are never committed, also not those that an apply writes.
While a draft exists, its planned code edits are in `architecture/drafts/<id>/`, so a commit holds them. New files that git ignores
are left out, and so are BMO's hand-off prompts and suggestions under `architecture/import/`. Some files dP leaves
to git, and names with the reason: one that git already has and keeps in another form (Git LFS, a filter), which
dP cannot compare (commit it with git); a changed one that git was told to leave as it is (skip-worktree); and a
changed one that dP keeps out of git although git already has it (the hand-off files above; take it out with
`git rm --cached`). Removing such a file is committed like any other removal. Linked copies from the shared catalog that are
waiting in `workspace.json` go in and are listed with the changes; dP never commits them on its own.

**In the app.** Open **History** (in the side bar of the home pages) and press **Commit…** beside "not committed
yet". The button is there only for a project in a git repository where you hold `commit`, on a server that is not
read-only. The panel names the repository, the branch and who the commit will name (from git's own settings on the
computer that runs dP, not from who is signed in), and lists the files. You write the **Title** (dP suggests one)
and, if you want, **Why**; dP shows the rest of the message. Press **Commit**.

**The message:**

```
arch(<project>): <title>

Why: <your text>

Changes: 1 added, 2 changed, 0 removed
~ container API Application
+ container Payments API
~ system Mainframe Banking System
Also: layout, 1 draft, 3 comments

Draft: <id>
Applied-by: <person>
```

`<project>` is the project's ID in a hub, else its folder's name. The first line is cut at 72 characters. The
changes are the model in the last commit against the model in this one, at most 50 lines. `Also:` names what else
is in the commit. `Draft:` and `Applied-by:` are on a commit made by an apply; a commit by hand says
`Committed-by:`. The two lines that name a person are there only with sign-in on. When the commit holds no change
of the model, the message says `Changes: 0 added, 0 changed, 0 removed` and `(nothing in the model itself)`. If
the model in the last commit cannot be read, you can still commit the repair; the message then says
`Changes: not known` and `(dp could not read the model in the commit before)`.

**After a commit** dP says how many files are in it, whoever put them there. It can also answer that a new commit
is there and it cannot tell whether it is the one it asked for, or that it could not see whether the commit was
made: look with git before you commit again. To know its own commit, dP has git write `commit (dp 1a2b3c4d)`, with
a random number, in its log of where the branch was, so `git reflog` shows these words.

It also says what is not as it asked: files in the commit that dP did not ask for or with other
content, files that are missing from it, a problem after the commit (a hook that failed or ran too long), and a
committer who is not the author.

**From the terminal.** `dp commit [PATH]` commits with the title dP suggests; `-m` gives your own (the first line
is the title, the rest the why). It prints the commit's short hash, the number of files and the first line, then
what is said after a commit (above) and the files left to git. Exit code 0 committed (or the setting set), 1 refused or failed (nothing
to commit included), 2 no model.

**When a draft is applied.** Tick **Commit each time a draft is applied** in the panel, or run
`dp commit --on-apply on` (`off` to stop). It is off by default and counts only on the computer where someone
switched it on: a `.dp/commit.json` that came with a folder is ignored, and the panel and `dp commit` say so. The
Apply dialog then says on which branch dP will commit, or why it cannot. The draft's title and
description become the title and the why. dP commits what the apply wrote under `architecture/`, and the attached
files the model then refers to. Those files go in whole, so uncommitted changes that were already in them go in
too, and are listed. A commit that is refused does not undo the apply: the change stays uncommitted. Everyone who
may apply causes the commit, also without `commit`; such a person is told numbers and reasons, not the files. The
Apply dialog also says when programs that the repository names may start code that the draft writes, and it cannot be closed
while it applies. While dP is committing, an apply that writes code files, and undoing or redoing one, is refused:
try again when the commit has ended.

**Undo** of an apply that dP committed changes the files only. The commit stays, the notice says so, and what Undo
wrote is a new change that is not committed. After a redo nothing is said of the commit. (dP knows only of commits
that the running server made.)

**Hooks and settings of the repository.** A commit runs the repository's hooks, as a commit by hand does, and a
folder that came as an archive or a copy can bring hooks and settings that start programs. So when the repository
has hooks, or settings of its own that are not plainly harmless, dP lists them under **Programs of this
repository** and commits and pushes only after one OK, which counts for both, on the computer that runs dP: a person who may run the hub
(`hub.admin`) presses **Accept these programs** in a browser on that computer (while `dp serve` answers that
computer alone, without `--allow-host`), or someone runs `dp commit --accept-programs` there. dP asks again only
when they change. Scripts inside the project that a hook calls are not covered. So the OK counts only for a
person with `hub.admin` who asks from that computer (with sign-in off, you); tick **Also for commits and pushes asked for
from another computer, or by someone without the permission to run the hub** (or add `--also-elsewhere`) to allow the
others too. git signs with your key only for that same person there
(and for `dp commit`). While `dp serve` can be reached from other computers, nobody counts as asking from that one.

**What dP refuses**, with the reason in words:

- git missing or older than 2.26 (2.34 for a new file in a sparse checkout); no repository; a repository whose files are not all in its own folder (a linked
  `.git`, settings or links that lead elsewhere, a link anywhere git keeps its branches and logs), a form of git
  dP does not know, or more than 50,000 branches and logs;
- a merge, rebase, cherry-pick, revert or bisect going on, or changes that git put aside for a merge or a pull (git
  would put them into your files with the next commit); no branch, a branch that stands for another branch (a symbolic ref) or whose name dP cannot read; conflicts left in `architecture/`; another git command running there;
- a model folder that git has under two spellings (commit the rename with git first);
- submodules with names dP cannot hand to git (dP keeps git out of submodules), or a hooks folder with more than
  200 files or 5 MB;
- no `user.name` or `user.email` set;
- a `.gitignore` that ignores the model folder; more than 20,000 files, or more than 1 GB to look at;
- nothing to commit; files that changed since they were shown; programs without the OK;
- a read-only server, or a version from git on screen;
- a hook that says no, or a commit that takes over 120 seconds. dP shows the last lines the hook printed, with
  secrets masked, and puts git's index back. When dP cannot see what happened, it puts the index back only if the
  index is still as dP's own `git add` left it.

## Pushing to a remote

dP can send the commits of the project's branch to the remote of its repository (git's `origin`). It pushes only
when you ask, never with force, and it never pulls, fetches, merges or rebases. Tags and submodules are not sent.

**Where things stand.** On **History**, each project in git has a line: "No remote is set, so dP does
not push this history.", or what is not pushed yet "as of the last push or pull", with the last push. dP asks the remote only when
you press **Push…** or **Test connection**, so the line says what git last knew. After a change of the address it
says "Nothing was pushed from here yet." until dP or git hears from the new address: a push, **Push…**, **Test connection** or a fetch. (An address that was changed with git itself has to be accepted first.) Everyone who may open the project
sees these counts, unless their role [cannot see everything](#what-a-role-cannot-see); the address is shown to people who may push or accept it. A repository that holds several projects
has one line. With all projects shown, a repository with nothing to push and nothing waiting has no line: choose its
project to set a remote there.

**Set the remote.** Press **Set remote…** (or **Change remote…**) and type the **Address**: `https://host/path`,
`ssh://user@host/path` or `user@host:path`. An address must not hold a password or a token. A local folder is not
taken, and an address of this computer itself can be set only with `dp push --set-remote`.

- With the permission `credentials` or `hub.admin`, the button is **Set remote**. dP writes git's `origin` and
  **accepts** the address on this computer. For an https address you can choose a saved token of that host, for when
  git's own sign-in is refused.
- With `push` alone, the button is **Propose**. git's settings do not change. Someone who may accept sees the proposal
  on History and presses **Look at it…**.

Once an address is accepted, everyone who may push in the project can push there. A changed address has to be
accepted again, whoever changed it, and so does a remote that the repository already had. dP keeps one accepted
address per repository, in `git-remotes-accepted.json` next to its key file, so it counts on this computer only.

**Push.** **Push…** first asks the remote what a push would send. It shows the address and the branch, the number of
commits, the newest 20, and how many change something outside `architecture/`. A push sends all of them: in a
repository that also holds code, the code commits go too. Press **Push N commits** (**Push the branch** when the remote has the commits already, on another branch). If something changed after the
dialog looked, dP says so and looks again. The repository's `pre-push` hook runs. You can close the dialog while
dP pushes: the push goes on, and a notice says how it ended. **Test connection** in the remote
dialog (with `push`, for the accepted address and the token that is set) makes the same look. An answer does not show that a push will be
taken: a remote that anyone may read answers without a sign-in.

**From the terminal.** `dp push [PATH]` prints the address, the branch and the commits, then pushes. It asks `[y/N]`
when the address is not accepted here yet, and when some commits are not about the architecture; without a terminal,
give `--yes`. `dp push --set-remote ADDRESS [--token NAME]` sets and accepts the address and stops.
`--accept-programs` (with `--also-elsewhere`) gives the OK for the repository's programs, as for `dp commit`. Ctrl+C
stops git, and dP still looks whether the remote has the commits. Exit code 0 pushed, set or nothing to push,
1 refused or failed, 2 no model. A terminal has no sign-in, so the permissions above do not apply to it. It counts
only its own project's `architecture/` as the architecture, also in a repository with several projects.

**Sign-in.** dP first lets git sign in as it does for you: your credential helpers, or your ssh keys. Nothing can
prompt: a passphrase has to be in your ssh agent, and the host known to ssh. When an https remote refuses that and a
saved token was accepted with the address, dP tries once more with the token. It reaches git over a pipe, never as an
argument, an environment variable, a file or a line in a log. With ssh there is no token.

**In a hub,** a repository that holds several projects is pushed as one. From the browser you need `push` in every
project that lies in it, and `hub.admin` when it also holds the hub folder; otherwise dP says what is missing. The
terminal on the computer that runs dP always works.

**What dP refuses, and what to do:**

| dP says | What to do |
| ------- | ---------- |
| The remote has commits this project does not have. | `git pull origin BRANCH` in the project folder, then push again. Git signs in there with its own sign-in, not with dP's saved token. |
| The remote has every commit of this branch already. | Nothing. |
| No remote yet, or nobody has accepted the address | Set it, or ask someone with `credentials` or `hub.admin` to accept it. |
| The remote has several addresses, a separate push address, is a mirror or is not a git server | Push with git. |
| Git's settings turn the address into another one (`insteadOf`) | Write the address that git ends up with, or push with git. |
| The repository starts programs of its own | Accept them, as for a commit (**Push…** or `dp push --accept-programs` on the computer that runs dP). |
| The repository has settings of its own for how git connects | dP hands it no token: any `http.*`, `credential.*`, `url.*`, `protocol.*`, ssh, proxy or push-address setting in it. Use git's own sign-in, or push with git. |
| The remote asks for a sign-in only after a hook has started | dP hands out a token only before that. Push with git. |
| The saved token is locked, gone or for another host | Type it again on the Credentials page (with its host). |
| The remote refused the ssh keys | Load the key in your ssh agent on the computer that runs dP (a key with a passphrase that is not loaded is not offered), or add it at the service. |
| The remote refused, hides the address or cannot be reached | Check the address, the sign-in, the certificate or ssh's known hosts on the computer that runs dP. |
| No branch, or no commit yet | Switch to a branch, or commit first. |

A redirect is not followed: write the address the repository really has. A push is also refused on a read-only server,
while a version from git is on screen, and for a repository dP does not work with at all, as for a commit (a `.git`
that leads elsewhere, links where git writes, a form of git dP does not know).

A single-project `dp serve` on a project inside a hub's folder reads saved tokens from the project's own `.dp/`,
not from the hub's, and does not check the other projects of a shared repository. To use a hub token, serve the hub
or use `dp push`.

## Sign-in and roles (optional)

Sign-in is off by default. A project turns it on by having a users file at `.dp/users.json`, which
`dp users init` creates. The app then asks for a name and password, and the person's role in the project
decides what they can change. The server checks every change, so the browser cannot bypass the rules.

Each project defines its roles in `architecture/roles.json` (in git). A role is a name, a list of permissions
(such as `edit`, `draft.apply`, `bmo.run`, `people.manage`), the lens its holders start in and, if you want, a list of
[what the role cannot see](#what-a-role-cannot-see). A person holds
one role per project, or none. A new project has three presets, which hold the rights that the three fixed
roles of 0.6.0 had. You can change, add or delete them on the **People and permissions** page (open it from **Settings**, from your
name, or from the list at the left of the home page; it is for people who can manage a project's people or the hub): the **People** tab
shows who holds which role in which project, the **Roles** tab shows what each role allows in plain words, and
every change is shown in words before it is sent. "What can I do here?" in the menu at your name lists your own rights.
You can also edit the file and run `dp roles accept`: dP uses a changed file only after it is accepted (the page
has an Accept button, and people who manage the project get a notice in the bell), so a `git pull` cannot grant
anyone more rights.

When you make a project in a hub with sign-in on, tick **Only people I add** in the New project dialog: nobody
else has access to it until you give them a role, people added later included.

| Preset    | Can do                                                                                                                                               |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Architect | Everything: the main model, any draft (change, discard, apply), planned code edits in drafts, people and roles; with a hub-wide Architect role also the hub permissions |
| Engineer  | Reads everything; comments and attaches files to comments; creates drafts; changes and discards only the drafts they started; cannot change the main model, apply a draft, commit to git or push; plans code edits only in their own drafts |
| Viewer    | Reads everything; comments and attaches files to comments; changes nothing                                                                           |

Three permissions belong to a person, not to a role: `hub.admin` (add and remove projects and accounts, reset
passwords), `credentials` and `bmo.settings`. `dp users hub NAME --set LIST` changes them. Every project keeps
at least one person who can manage its people, and the hub one with `hub.admin`; a change that would leave none is refused. A role that cannot see everything does not count for this.
Updating a draft from main counts as changing it. Undoing or redoing the apply of a draft also needs `draft.apply`; without it **Undo** or **Redo** is greyed out for that step and says why.
Committing to git needs `commit`, and pushing needs `push`; only the Architect preset holds them. A project that
accepted its own roles before they existed has to add them to a role and accept the change. Accepting the address of
a remote needs `credentials` or `hub.admin`.

Drafts made before sign-in was turned on have no author, so only people who may change any draft can change them. Every
preset can write comments and attach files to them. Comments are visible to everyone who can open the project; no role hides one. Architects and engineers change the checklist, design reviews included; a viewer reads it. Git versions are read-only for everyone. Sessions end after
12 hours without activity and are lost when the server restarts. Five failed sign-ins lock a name for
30 seconds.

What it is not:

- Not real-time. Two people editing the same thing: the last write wins, and the other sees it when the window regains focus.
- Not secrecy. A lens chooses what is shown first and hides nothing. A role's "Cannot see" list does leave parts out ([below](#what-a-role-cannot-see)), but only in what dP shows: whoever has the repository can read every file.
- Not safe on a network without HTTPS. Passwords travel in clear text, so put a TLS proxy in front of the server.

The users file holds password hashes and must not be committed. `.dp/` is added to `.gitignore`.

### What a role cannot see

A role can have a list of tags that it cannot see. dP then leaves out the parts with such a tag for everyone who has the role: on the
diagrams, in lists and numbers, in downloads and exports, and in what BMO is sent. Use it when a partner or another team works in your
model and some of it is not meant for them. It needs sign-in. Stop 34 of [the demo tour](../demo/README.md) tries it with two people.

**Set it.**

1. Give the elements a tag: a value of a tag group, such as **Lifecycle: Planned**, or a plain tag.
2. Open **People and permissions**, then **Roles**. The last row of the table is **Tags the role cannot see**.
3. Type the tag in **Add a tag…** or pick it from the list, and press Enter. Write a value of a tag group as `Group: Value`. One word
   alone stands for a plain tag, and for that value in any tag group. The **×** takes a tag out again.
4. Press **Save**. dP shows the change in words before it counts.

"matches nothing now" beside an entry means that no element has this tag yet. The entry stays, and counts as soon as one has it. You can also
write the list in `architecture/roles.json` (`"cannotSee": ["Lifecycle: Planned"]`) and run `dp roles accept`. `dp roles list` prints the lists.

**What is left out.**

- Each element that has the tag, everything inside it, its lines, and the diagrams about it.
- Decisions about it. A decision about several parts is left out when one of them is.
- In a flow, the steps along such a line. The other steps are numbered again. A flow with no step left is gone.
- What is only about it: sticky notes stuck to it, checklist items and review rows, findings that name it or count it, code files that no
  other part holds, and attached files that nothing else uses.

A tag on a line hides nothing. The list hides whole elements, not a single field such as the cost.

**What stays.** Comments, reference notes and every word that people typed in something the person can see, also when it names a hidden part.
A comment about something hidden does not say what it is about. The comments panel lists it under **Not shown to you**.

**What the person sees.** dP says that something is left out, and never what, how much or where.

| What | Where | What it means |
| ---- | ----- | ------------- |
| A small crossed-out eye on a box: "connects to parts you cannot see" | The diagram, and the panel of the element | It has at least one line to something hidden. |
| A crossed-out eye on a flow: "has steps you cannot see" | The flows menu, the flow player and the panel of the flow | At least one step is left out. |
| "visible parts only" | Beside totals, counts and lists | It is made from what this person sees. It is there whenever their role has a list, also when nothing is missing. |
| "Your role does not show you everything in this project." | The menu under their name | Their role has a list. |

**Who sees a thing.** With sign-in on, a small symbol tells people who see everything where others do not. It has three forms: **Anyone** (an
eye), **Only some** (people) and **Only you** (a lock). **Only some** stands in the panel of an element or a line that some role cannot see;
point at it, or go to it with the Tab key, to read which roles see it. Each comment thread says **Anyone**. In BMO's preview, each block of the prompt says who else can read
what is in it: **Anyone** only when a person with any role may read the same text. On the Roles tab it stands at each "Cannot see" list and
names the roles that have no list. A person whose own role has a list does not get **Only some**, because it would say that there is more.

**What needs someone who sees everything.** dP refuses these to a role with a list ("This needs someone who can see the whole project."),
whatever permissions the role has. The Roles tab marks the permissions that the list keeps back.

- Import from code, the figures from the code scan, the [digests of the code](#digests-of-the-code), System Testing and traces.
- Commit and push.
- People and roles. So nobody can take their own list away on that page. The hub permission `hub.admin` stands above the lists: a person who
  holds it can still get round one, for example by adding the project's folder to the hub again. Give it only to people who may see everything.
- The BMO settings, the "not a secret" list, and **Dot files dP may read**. In a hub, the BMO settings are closed as soon as the person has such
  a role in one of its projects.

**Working in a part of the model.**

- **Changes.** The person changes what they see, as their permissions allow. When a hidden part would change with it, dP refuses: "This contains
  parts you cannot see; ask someone who can." Examples: deleting a box that has a hidden line, or giving a new box the name of a hidden one. They can
  add a tag group or a characteristic, but not rename or remove one.
- **Drafts.** They can make drafts and apply them if the role may. A draft that changes hidden parts is listed as "A draft with parts you
  cannot see". They can open it and look at the part they see. They cannot change its title, update, apply or discard it.
  A draft that marks a hidden part [Deprecated](#drafts-and-review) is one of these too. **What a box leads to** and the lists in
  the panel then say "visible parts only".
- **History and older versions.** A commit that changed hidden parts shows "A change with parts you cannot see" in place of its title.
  The author, the date and the visible changes stay. An older version also leaves out what is hidden in the model today.
- **BMO.** The prompt is made from what the person sees, and the preview says "Built for Partner: parts you cannot see are left out." (with the
  name of the role). dP does not start an agent program for them and reads no file on their computer. With their own agent or chat app they paste
  the answer. A chat turn from when their role saw something else is not shown any more; they can delete the conversation. The same holds for a round of [Talk it through](#talk-it-through), which is otherwise open to them.
- **Home page.** In a hub, each project's card, the history and the data page show what the person sees in that project. They cannot start a new
  project from a copy of one that they see in part.
- **Tables and search.** [Model](#the-model-as-tables), [Dependencies](#dependencies-of-one-element) and the [search](#search) are made from what the
  person sees, and say "visible parts only". Model has no filter **No line** or **In no flow** for them, because the line or the flow may be one that they cannot see.

**While a role lists a tag,** nobody can rename or remove that tag group or value, also not by applying a draft or with Undo. The parts
would show again without anyone having decided it. Change the list first.

**For someone without an account,** make an export for the role: in the app with **Role it is for** ([Static export](#static-export)), or with
[`dp export html PATH --as ROLE --out DIR`](#for-one-role).

**Limits.**

- **It is not secrecy.** Whoever has the repository or the project folder reads every file, the drafts and the list itself too. What must stay secret
  belongs in another project, in another repository.
- With sign-in off nobody has a role, so nothing is hidden.
- The names of git branches and tags are shown to everyone who can open the project.
- dP goes by the tags. A new element shows to everyone until somebody tags it, and it shows again when the tag is taken off.
- dP leaves out parts, not words. A name that somebody wrote in a comment or a description stays readable.
- When somebody deletes a hidden element, its tag goes with it. What was about it shows again: its decisions, the sticky notes that were on it, its code files. dP says so before the delete.
- A new project made from a copy of this one starts with the starter roles. Set the lists again there.
- When two objects of a version have the same ID, dP cannot tell its parts apart, and shows such a person nothing of it until that is fixed.
- On a very large model (5,000 elements) a change by such a person takes about three seconds instead of one.

## Files

| File                                   | What it holds                                                                                                                                                                                                                                                                                                                                                                                                                         |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `architecture/workspace.json`          | A [Structurizr](https://github.com/structurizr/structurizr) workspace: elements, relationships, views, positions, flows. Readable IDs (`api-application`), stable formatting for `git diff`.                                                                                                                                                                                                                                          |
| `architecture/attachments/<sha256>.<ext>` | An image, PDF, text or Office file attached to the model, named by the hash of its bytes, so the same bytes are stored once. Beside the model, not part of it: the model refers to a file by its hash. A file that nothing refers to is listed by `dp check` and can be removed. |
| `architecture/checklist/<id>.json`     | One checklist item each: a task, question or assumption, with its answer and who ticked it. The folder is created with the first item; a `checklist.json` from an earlier dP is split into these files once. Not part of the model. A row of a design review is one too, with the review it belongs to, the verdict and the comment made from it.                                                                                                                                                                                                   |
| `architecture/comments/<id>.json`      | One comment thread each: a comment, idea or question about an element, relationship or diagram, with replies and resolved state. The folder is created with the first comment; a `comments.json` from an earlier dP is split into these files once. Not part of the model.                                                                                                                                                            |
| `architecture/designperspectives.json` | Tag groups, lenses, the list of characteristics (a name, what it means, how it is measured, and `category: "quality"` for a quality), cost settings, which rules run and `pinned`, the keys of the [pinned diagrams](#pinned-diagrams) (data Structurizr has no place for).                                                                                                                                                                                                                                                                                                                                |
| `architecture/decisions/NNNN-title.md` | One decision record each: a short front matter (`status`, `kind`, `date`, `deciders`, `affects`, `supersedes`, `tags`, `review-by`, `decide-by`, `expires`, `applies-to`, `impacts`), then `# Title` and the sections Context, Decision, Alternatives (`### Option` with "Why not now" and "Would choose if"), Consequences and Revisit triggers (a checklist). Other sections are kept. Part of the model: drafts, diffs and undo include them. |
| `architecture/reference/<slug>.md`     | One reference note each (a pattern, anti-pattern, principle, checklist or note): a short front matter (`kind`, `tags`, `characteristics`, `rules`, `sources`, `check`), then its sections. Beside the model, not part of it: no drafts or undo. A hub keeps shared notes in `<hub>/reference/`. |
| `architecture/drafts/<id>/`            | A draft (planned change): its own `workspace.json`, `designperspectives.json` and `decisions/`, `draft.json` (title, description, date, and optional `branch`, `link`, `changed`: who last changed the draft when it was not its author, and when, written only with sign-in on, and `agent`: when a [coding agent](#connect-a-coding-agent) last changed it, and for whom; `deprecated`: the elements the draft marks as Deprecated, each with when and, with sign-in on, by whom) and `base/` (the main model when the draft was made, used when applying it). `code.json` and `code/` hold planned code edits, kept out of your code folder until apply.                                                                                     |
| `hub.json` (hub folder)                | The projects of a hub and its catalog folder.                                                                                                                                                                                                                                                                                                                                                                                         |
| `.dp/users.json`                       | Sign-in users, password hashes, roles per project and hub permissions. Not in git.                                                                                                                                                                                                                                                                                                                                                                                        |
| `.dp/testing.json`                     | System Testing: the port of each intercept point, breakpoints (and, with sign-in on, who set each), watched fields, and the settings. Not in git; mode 0600. |
| `.dp/testing-log.jsonl`                | The optional log of testing calls, off by default: one line for each call, never a body or a header. `testing-log.1.jsonl` is the one old file. Not in git; mode 0600. |
| `.dp/roles-accepted.json`              | The role definitions dP acts on (a changed `architecture/roles.json` waits until accepted). Not in git.                                                                                                                                                                                                                                                                                                                                                                   |
| `.dp/trash/apply-<n>/`                 | What an apply of a draft took away, for Undo: the last 5. dP deletes those older than 30 days when it starts and after an apply. Not in git; it can hold secrets from the code. |
| `.dp/trash/drafts/<id>/<n>/`           | A draft as it was before a coding agent changed it, and as the agent left it, for [What the agent changed](#what-the-agent-changed): the last 5 goes of a draft. They go when the draft is applied or discarded, and dP deletes those older than 30 days when it starts and after an apply. Not in git. |
| `.dp/lock/`                            | A short lock, so that two dP programs that have the project open do not save at the same moment. A file is there only while dP saves. Not in git. |
| `~/.config/dp/mcp-accepted.json`       | The OKs for [coding agents](#connect-a-coding-agent), for each project, next to the key file (or under `$XDG_CONFIG_HOME/dp/`), outside every project. `dp mcp revoke` takes them out. |
| `.dp/credentials.json`                 | Integration credentials, every value sealed. Not in git; mode 0600.                                                                                                                                                                                                                                                                                                                                      |
| `~/.config/dp/credentials.key`         | The key that seals credentials when `DP_SECRET_KEY` is not set (32 random bytes, mode 0600). Created on the first save; outside every project and hub. Back it up with `dp credentials backup`. |
| `.dp/push.json`                        | An address of the remote that somebody proposed and nobody has accepted yet, with who and when. Not in git; mode 0600. |
| `~/.config/dp/git-remotes-accepted.json` | The accepted address of each repository's remote, with the saved token that may be used there, next to the key file (or under `$XDG_CONFIG_HOME/dp/`), outside every project. |
| `.dp/commit.json`                      | Whether dP commits when a draft is applied (`{"onApply": true}`). Counts only with its record below. Not in git; mode 0600. |
| `~/.config/dp/commit-on-apply-accepted.json` | Where commit on apply was switched on on this computer, next to the key file (or under `$XDG_CONFIG_HOME/dp/`), outside every project. |
| `~/.config/dp/git-programs-accepted.json` | The OK for the hooks and settings of a repository, one per repository, next to the key file (or under `$XDG_CONFIG_HOME/dp/`), outside every project. |
| `~/.config/dp/claude-code-accepted.json` | For which folders Claude Code was chosen on this computer, next to the key file (or under `$XDG_CONFIG_HOME/dp/`), outside every project. |
| `.dp/bmo.json`                         | BMO settings (on or off, backend, provider, model, endpoint, the credential to use, typed context windows, the keep-alive). Not in git; mode 0600; changed only with the `bmo.settings` permission.                                                                                                                                                                                                                                                                  |
| `.dp/bmo/runs/`                        | A record of each direct BMO run. Not in git; it holds code excerpts.                                                                                                                                                                                                                                                                                                                                                                  |
| `.dp/bmo/conversations/`               | Past BMO chats and imports in parts, one folder per person, the newest 50 each, and each person's [talk](#talk-it-through). Not in git and not encrypted; only their owner can open them in dP. Their key is outside the project, so chats copied to another computer cannot be read there.                                                                                                                                                                                                                               |
| `.dp/index/`                           | The index of the words in the code folder, masked, so that `dp find` and questions to BMO are quick. Not in git; mode 0600; sealed for this computer. You can delete it: dP makes it again. |
| `.dp/digests/`                         | `built.json` (which digests this computer built) and `proposed/` (the summaries that BMO wrote and nobody accepted yet). Not in git; mode 0600; sealed for this computer. |
| `architecture/CONTEXT.md`              | The model as one Markdown file for coding agents, written by `dp context --write` when you ask. Its first line holds a hash of the rest, so that dP never writes over your changes. |
| `architecture/roles.json`              | The project's roles: permissions, default lens, the "cannot see" list. In git; dP uses it after `dp roles accept`.                                                                                                                                                                                                                                                                                                                    |
| `architecture/import/`                 | Code import review data, kept out of the model: `evidence.json`, `analysis.json`, `intake.json`, `interview.json` (the answers of the guided import, with who gave them), `ignore.json`, `levels.json`, `ledger.json`, `reviews/`, `files/`, and `bmo-suggestions.json` (BMO's suggestions in the guided import). Committable, except `handoff/`, the typed description and `bmo-suggestions.json`, which `.gitignore` lists. The last one is sealed for this computer: on another one, ask BMO again.                                                                                                                                                                               |
| `architecture/import/digests/`         | The [digests of the code](#digests-of-the-code): for each container and component `<id>.json` (what dP noted, with the files it was made from) and `<id>.md` (the same to read), `MAP.md` (the map of the whole code) and `<id>.summary.md` (an accepted summary, with who accepted it and when). In git. dP writes them; do not edit them. A container whose code is all in its components has only the `.md`. |

The workspace file uses Structurizr's format. Opening dP's files in Structurizr's own tools is checked once before 1.0.0 and has not been
checked yet; this guide will state what that check found.

designPerspectives data stored inside the workspace as Structurizr element properties:
`dp.owner`, `dp.links`, `dp.tag.<Group>` (e.g. `dp.tag.Risk = High`), `dp.archType` (symbol),
`dp.notes`, `dp.tradeoffs`, `dp.usage`, `dp.sensitive`, `dp.code.paths`, `dp.code.key` (key code: at most 12 `{path, name?, line?, note?}`), `dp.characteristics` (rows of
`{name, rating, target, driving, note, by, date}`: `rating` is the current stars, `target` the needed stars, `by` and `date` who last
changed the stars and on which day), `dp.cost`,
and on relationships `dp.kind`, `dp.stages` (the steps inside a pipeline or protocol, each with
optional sample data), `dp.example` and `dp.format` (a sample of the data the relationship carries),
`dp.endpoints` (HTTP calls it carries; System Testing matches calls to them), `dp.data.access` (which data at either
end it reads or writes), `dp.contract` (the contracts it names: at most 12, each a kind, a file, a place in the file and a direction) and `dp.contract.seen` (what was marked as checked of them, one mark for each operation, schema or sample: at most 60; see [Contracts](#contracts)); elements can have `dp.run.url` (the address it runs at; `dp.ui.url`
is still read if it is the only one), `dp.data` (the
tables, topics or buckets they hold) and `dp.catalog` (the shared catalog element they are a copy of).

The sidecar also holds per-object `styles` (colours, line style, text size) and per-diagram
`layouts` (box sizes, line anchors/bends/label positions, the default line shape; box positions for
connector and code diagrams). `pinned` is a sorted list of diagram keys, such as `"containers-shop"`. It is there only when something is pinned.
A key that names no diagram is not shown, and dP takes it out when it next saves the model.

It also holds the project's choice of rules, in the block `rules`. The [Rules page](#drafts-and-review) writes it, and only
when something differs from what dP does by itself. A project without the block has the preset "C4 basics" on and nothing changed.
In this example the preset is off, one of its rules (every line says what flows) is on all the same and is a problem, the rule about
unmapped code is off, the checklist's rule about people is on, and a bottleneck candidate needs lines from 6 others:

```json
"rules": {
  "presets": [],
  "overrides": {
    "code/unmapped": { "off": true },
    "labels": { "off": false, "severity": "error" },
    "people": { "off": false },
    "structure/bottleneck": { "params": { "dependents": 6 } }
  }
}
```

- `presets`: the presets that are on. dP leaves the key out while the list is `["c4-basics"]`, its default.
- `overrides`: what is changed of single rules, by the name the Rules page shows for each ("Name in dp check"), which is also in
  `dp check --json`. `off` is `true` for off, and `false` for on although no preset switches it on. `severity` is `error`,
  `warning` or `info`. `params` holds the limits.
- A name that this version of dP does not know, or a value that does not fit, stays in the file and does nothing. dP says so for a
  name: "Not checked" on the Findings and Rules pages, and a line in `dp check`.

## Features

### Model and diagrams

- Model people, software systems, containers, components and relationships.
- Landscape, context, container and component diagrams. Double-click to go down a level; the breadcrumb
  goes back. Connections between elements inside boxes show at higher levels as dashed _derived_ lines.
- The sidebar lists the levels: C1 (landscape, context), C2 (containers), C3 (components, connector
  detail), C4 (code), each indented under its parent. Every software system is listed; one with no
  containers is marked "(empty)". A lens that shows no containers lists its context diagram instead.
- Moves: a container can move to another software system, and a component to another container. A
  move is refused when the name is already taken there.
- Readable IDs: the first rename of a new box also renames its ID, so `new-system` becomes `loans`.
- **Details**, the panel at the right: what the object is, what it is connected to and what points at it (see
  [the three tabs](#the-element-panel) below). A diagram opens with this panel folded, so that it has the
  room. Click a box or a line, then press **Details** at the right edge of the window; a dot there says that something is
  selected, or that a draft's changes or the review of an import are in it. The panel stays open, also the next time, until you fold it with the button at its top. With nothing
  selected it is about the diagram.
- **Inherited owner**: an element with no owner of its own shows its nearest ancestor's owner, with a link
  to it. It is shown only, never stored.
- **Appears in**: the panel of an element or a line lists the diagrams that show it; each entry
  opens that diagram with the object selected.
- **Used by**: a shared resource that three or more software elements use shows a "Used by N" badge close up, and its
  panel lists the users at the top of the Connections tab.
- **Tag group descriptions**: a tag group can have a short description (200 characters at most), shown as a
  tooltip in the sidebar, the overlay dock and the panel's tag selects.
- Technology as tags (with suggestions: those of the model and some common ones, and as you type the technologies that have a logo, so `azure` or `aws` lists the services of that cloud; another name finds a technology too, such as `golang` for Go), with the [logo](#logos-of-technologies) of each well-known one, **symbols** per architecture type (database, queue,
  pipeline, web, mobile, cache, storage, cloud, document, service), **notes**, **tradeoffs**, **usage**
  (who, how often), and **sensitive** labels (public to restricted) on objects.
- **Data access letters**: a line can say what it does with each data item it touches: **C** creates,
  **R** reads, **U** updates, **D** deletes. Set them in the line's Data section.
- **Data access page** (the **Data access** button in the toolbar, `p=access`): a grid of the people of
  your model, or of the containers, against the data. Each cell shows the letters on the row's own
  lines and, greyed, the letters it **can reach** through the containers it uses. A cell's detail shows
  the path behind each letter and **Show on the diagram**. Filters: **Sensitive data only** and **Held by**.
  **Download CSV** has what the filters show; arrow keys move between cells.
  - The people are the roles of the model, not dP's own sign-in roles (those are on the People and
    permissions page). "Can reach" says what a path allows, not what a role may do, and it stops at a
    software system: draw the line to a container to see further.
  - An old `write` that has no letters shows as "legacy write, not yet narrowed" until you choose its
    letters.
- Download a diagram as SVG or PNG, [with a title and a key](#the-key-and-downloaded-pictures), or the model's
  elements as a CSV file (**Elements as CSV**), from the Download menu. `dp export csv` writes the same CSV file.
  **Export the project as a page…** in the same menu makes a [read-only copy](#static-export) of everything, in one file.

### The element panel

The panel of a person, a software system, a container or a component has its name at the top, its actions (open
what is inside, duplicate, move, delete) at the bottom, and three tabs between them. The panel of a line has no tabs.

- **Details**: what the thing is: name, description, technology, owner, tags, links, notes, code and the other
  fields, and its comments and sticky notes. In a draft it also has the box **Deprecated**.
- **Connections**: each neighbour once, with the direction (in, out or both ways). A neighbour with several lines
  says how many go to the element itself and how many to parts inside it, for example "2 direct, 3 from parts
  inside", and **Show N lines** opens them. A single line stands in the row. **Add incoming** and **Add outgoing** are below.
  **Open as a page** shows the same on a [page of its own](#dependencies-of-one-element), with room for all of it.
- **Appears in**: the diagrams that show it, the flows through it, the decisions about it, the sticky notes
  about it on this diagram and the checklist items about it. Press **Record a decision** here.

The tab stays the same when you select another box. What you typed in a tab stays when you switch to another one,
and Ctrl/Cmd+S or a warning about unsaved changes brings that tab forward. Move between the tabs with the arrow
keys.

### What a box leads to

A small badge on a box, such as the magnifier with "3", is a button. It opens the list of what the box leads to,
each with a count: the diagram inside, the flows that pass it, their connectors, its code diagrams and the
decisions about it. A box with no diagram inside that still leads somewhere gets the badge "leads to", shown
when you point at the box or select it. [From far away](#editing-on-the-canvas) every badge of this kind shows only then. When there is more
than the diagram inside, the same list is under **Leads to** in the bar above the selected box and in its
right-click menu (Shift+F10 opens that menu). A double-click still opens the diagram inside. A read-only
server and a [static export](#static-export) have the badge. System Testing has no such menu.

### The model as tables

Press **Model** in the top bar to see the whole model as tables (`p=model`). A diagram shows how a few parts fit together. A table answers
other questions: what has no description yet, who owns what, which part has the most lines.

| Tab | One row for each | Columns |
| --- | --- | --- |
| **Elements** | person, software system, container and component | Name, Kind, Inside, Technology, Owner, Description, Lines, Flows |
| **Lines** | line from one element to another | Label, From, To, Technology, Flows |
| **Technologies** | technology that an element or a line has | Name, Elements, Lines |
| **Flows** | flow | Title, Steps, Parts passed |

The tables show the version on screen: the main model, a draft or an older version. In the table of elements, **Lines** counts the lines of the
element and of the parts inside it to anything outside it, and **Flows** the flows that pass it or a part inside it.

**Find a row.**

- **Sort**: press the head of a column. Names start at A, numbers at the highest. Press again to turn the order round, and a third time for the
  order it had at the start. Rows with nothing in that column come last.
- **Search**: the field above the table looks in what the row says, also for a piece of a word. For a line that includes the names of both ends,
  and for a flow the names of the parts it passes.
- **Filters**: a button for each kind of row that may need a look, with how many there are. Press several to keep the rows that fit all of them. A
  filter that would find nothing is not there.
- One hundred rows show at first, with **Show all** below them.

| Filter | It keeps |
| --- | --- |
| **No description** | Elements with an empty description |
| **No label** | Lines with no label, or only "Uses" |
| **No technology** | Containers and components with no technology; lines from one container to another with none |
| **No code path** | Containers and components of your own that no code path maps to code |
| **No line** | Elements with no line to anything outside them. One that does a stage of a pipeline is left out, although it can have the number 0 under **Lines**. |
| **In no flow** | Elements and lines that no flow passes |
| **Changed in this draft** | What the draft added or changed, while its changes are shown. When you compare two other versions, it says with which one. What was removed has no row. |

The first five look for the same as dP's [rules](#drafts-and-review) and its checklist. **No line** is not there in the shared
catalog of a hub or while the model has no line at all, and a sentence says why. **In no flow** is not there while the model has no flow.

**Follow a row.** Press a name to see the element or the line on its diagram, with its panel open. Press a number under **Lines** for its
[dependencies](#dependencies-of-one-element). In **Technologies**, press a name or a number for the elements or lines that have it. A flow opens
in the player. **Back** (Alt+Left) brings you to the table as you left it.

**Fill in a cell.** With the right to edit, you can change the name, description, technology and owner of an element, and the label and
technology of a line, in the table.

1. Press the cell, or go to it with Tab and press Enter. A name and a label are links: press the
   small pencil that shows beside them when you point at the row.
2. Type. For a technology a list shows the ones the model has and some common ones: press one, or go to it with the arrow keys and press Enter.
3. Press Enter, Tab, or anywhere else to save. In a description, Shift+Enter starts a new line. For a technology, Enter adds what you typed, and
   Enter with nothing typed closes the cell. Escape leaves the cell and drops what you typed (a technology that you added with Enter stays). While the list of
   technologies is open, the first Escape closes the list.

One save is one step for undo. dP refuses what the panel refuses too, such as a name that is already used there, and then offers to copy what
you typed. A row stays at its place while you work, also when it no longer fits the filter or the order. An owner "from" another
element is [inherited](#features); type one to give the element its own. The name, description and technology of a linked copy are changed in the
[shared catalog](#home-page-hub-and-shared-catalog).

For someone whose [role cannot see everything](#what-a-role-cannot-see), the tables hold only what they see. Rows, numbers and filters are worked out from
that, the page says "visible parts only", and **No line** and **In no flow** are not there. To get the elements as a file, use
**Elements as CSV** in the Download menu.

### Dependencies of one element

The page **Dependencies** answers two questions about one element: what uses it, and what does it use? The element stands in the
middle. On the left is **What uses it**, on the right **What it uses**, each with its number.

Open it in one of four ways:

- Press the number under **Lines** in the table of [elements](#the-model-as-tables).
- Right-click a box and choose **Dependencies**.
- Select a box, then press **Open as a page** on the **Connections** tab of its panel.
- Select a box, press Ctrl/Cmd+K and type "dependencies". With no box selected the page says how to choose an element.

**Read it.** Each neighbour stands there once, by name, with what it is and where. It is the element that the line really ends at, such as a
component, not the box around it. Below its name are its lines, counted: "2 lines", or "3 lines: 1 direct, 2 to parts inside Payments Service". A direct line
ends at the element in the middle, the others at a part inside it. Press that count to see each line, with its technology and the part it ends at.
Lines between two parts of the element do not count. A neighbour with lines both ways stands on both sides. Fifty neighbours show at first, then
**Show all**.

**Walk on.** Press the name of a neighbour to put it in the middle. The name behind "in" does the same for what the element is inside. **Back**
(Alt+Left) goes back the way you came. The page shows one step only: what stands behind a neighbour shows when you press it.

Press a line's label to see the line on its diagram, or **Open in the diagram** for the element. The page changes nothing, and it shows what the
model says: a dependency that nobody drew is not there. Its numbers differ from the [coupling figures](#drafts-and-review), which count boxes on one
diagram.

### Editing on the canvas

- Start empty. A new landscape asks "How do you want to start?" and has buttons to add a person or a software
  system. `dp serve --demo` loads the sample.
- The Add list: press **Add** at the left of the canvas to open it, and again to fold it. It has Container, Service / API, Web app, Mobile app, Database, Cache,
  Queue / stream, Pipeline / job, File storage, Cloud service, Document, and, where they fit, Component,
  Software system, External system, Person, Stage. Drag one onto the diagram, or click it to add it in
  the nearest free spot. Its name is ready to type.
- Connect to empty space: drag from a box's dot to an empty part of the diagram to add a new box there,
  already connected. A person or software system added on a context, container or component diagram
  comes with its line. Dragging a line onto empty canvas offers the kinds the diagram can add.
- Rename: select a box, then press F2 or the pencil in the bar above it, or click its name. From far away a click only
  selects the box, because the name fills it there. The bar also changes the symbol of the box, opens what is inside,
  duplicates or deletes it.
- Move that bar when it is in the way: drag it by the grip at its left end, or press Tab to the grip and use the
  arrow keys (Shift for larger steps). It stays at that place for every box, also after a reload. The button beside
  the grip puts it back beside the box. While something else, such as the Add list, covers its grip, the bar stands
  beside the box.
- **What is selected** has a firm outline in the accent colour, with a gap around the box. The step of a flow that plays has a
  soft glow instead, so you can tell the two apart, also when one box is both. Where the keyboard is, a ring stands around the outline. Orange
  is never a selection: it marks what needs a look, such as a warning, a question, or what changed in a draft.
- **A diagram that is zoomed out says less, and says it larger**, so that a large one can be read too. Boxes and lines keep their size and place.
  - Close up (from 65%) you see everything that its box has room for. Nothing is cut through: when a box is too small, the second line of the
    description goes first, then the marks that only tell more, such as notes and cost, then the rest of the description. The name, the technology and
    the marks that warn stay as long as they can. **+2** at the end of the marks counts the ones that are left out: point at it to read them, or
    make the box larger. In a very small box the marks stand on its lower edge, and those that warn are icons there. The panel always has everything.
  - In the middle (from 40%) a box has its symbol, its name and its technology with its [logo](#logos-of-technologies), or what kind of box it is where it has none. Lines keep their labels.
  - From far away a box has only its name, as large as it fits, and lines have no labels.
  - This goes by itself; there is no switch. How a diagram opens depends on its size and your window: a large one opens from far away, a small one
    close up. To read more, zoom in: scroll, or press Ctrl/Cmd and plus.
  - To read a label from far away, point at the middle of the line. Press there to select the line, or go to it with Tab, and its label shows. A double-click and the right-click
    menu work there too. Select a box to see the labels of all its lines (while **Focus on the selected box** is on, see below). In a flow the label
    of the step that plays shows, and the numbers of the other steps.
  - What warns or tells a state stays at every zoom: the colour and the text badge of an overlay, the status in a draft, comments, "connects to parts you
    cannot see", and, as an icon, sensitive data and a changed contract. Cost, driving characteristics, "Used by", notes, tradeoffs and code show close up only.
  - From far away "3 inside" shows when you point at the box or select it.
  - A downloaded picture and System Testing always show what you see close up. The [Key](#the-key-and-downloaded-pictures) explains what the diagram shows close up. A
    screen reader reads the same at every zoom.
  - The larger labels of a selected box's lines can partly cover each other; point at one to bring it to the front.
- **See what one box is connected to**: select it. Boxes and lines that are not connected to it fade. Its lines
  keep the colour of their kind, and lights run along them the way they point, for as long as the box is selected (not
  when your computer asks for less motion). Point at the label of a line: it says "In", "Out" or "In and out", as does its name for a
  screen reader.
  Press Escape or the empty canvas to end it, and the lights with it. The switch **Focus on the selected box** in the
  [Key](#the-key-and-downloaded-pictures) turns it off; this browser remembers that. There is no focus with
  several boxes selected, on a box with no line, at a step of a flow, while an overlay's **Focus** is on, or in
  System Testing.
- Several boxes: Shift+click or Ctrl/Cmd+click boxes, or Shift+drag over empty canvas, to select them.
  Move, nudge or delete them together, with one undo step. Ctrl/Cmd+click and Shift+click do the same.
  The selection panel also sets their fill, border and text colours together (boxes with different
  colours show "Mixed"), with a Reset, as one undo step.
- Direct editing: resize boxes, connect from any side, drag line ends to any point on a box, bend lines,
  slide a line's label, colours, line style and width, text size, arrows, duplicate, undo/redo
  (Ctrl/Cmd+Z), copy/paste (Ctrl/Cmd+C/V/D), arrow-key nudge, Back/Forward between diagrams, drag the
  sidebar edges.
- Right-click menus on a box, a line and empty canvas. Items that do not apply (read-only server, flows,
  objects from a compared version) are left out. Arrow keys, Enter and Escape work in the menu.
- Auto-layout is layered (ELK) with room for labels; new boxes go in the nearest free spot; a box dropped
  on another moves to the nearest free spot. **Make room** and **Spread out** move boxes that are too
  close: the selected boxes when two or more are selected, otherwise the whole diagram. Each is one undo step.

### Lines

- Automatic lines are drawn with rounded right angles, go around other boxes, and spread their ends along
  each side of a box. Lines that share a gap are kept apart, and labels avoid other lines.
- Each diagram can show or hide the technology on its lines (**Technology on lines**, on by default, in the
  diagram details panel).
- Each diagram has a default line shape (set in the diagram details panel). A line can have its own:
  straight, curved through a bend point, smooth S-curve, right angles, rounded right angles.
- Line patterns: solid, dashed, dotted, dash-dot, long dash. Arrowheads: filled, open, diamond, open
  diamond, circle, bar.
- Line labels slide along their line only.
- Click a line for its details; double-click a line to open its connector.

### Connectors, sample data and flows

- **Connectors have an inside**: double-click a line to open its connector detail: the stages of a
  pipeline or protocol (e.g. consume, mask, load), each optionally linked to the component that
  implements it. A line drawn between higher-level boxes opens where its relationship is drawn.
- **Sample data**: click a line to see a sample of what it carries. For a pipeline, the sample entering
  it and the sample leaving each stage, with the fields each stage adds, removes or changes marked.
- **Flows**: ordered steps over relationships, with a step-through player (Introduction, Step n of N,
  Conclusion; Restart, Back, Next). Each step can carry example data.
- **Edit the steps as a list**: the flow panel lists the steps, numbered, each folded to its title and text. Press a
  step to show it on the diagram and to open its fields; press it again to fold it. **Add a step**, above the list,
  opens a small form: choose the line, and under **Place** where the step goes. It suggests the place after the step
  that is shown, else the end, and stays open for the next step. Drag a step by its grip to move it, or press Alt+Up
  or Alt+Down on the grip, or use **Move up** and **Move down**. **Remove step** takes it out. A step that travels back to where the request
  came from is a **Reply**: tick **Reply (travels back)**. The list and the player mark it.
- **Conditions on lines**: a line can carry a condition: a flag and a value (such as `checkout-v2` = `on`),
  or a text (such as "10% of users"). It shows as a chip under the line's label. The diagram panel's
  **Show lines** select shows all lines, only lines without a condition, only lines with a condition, or
  only the lines of one flag; a note on the canvas says how many lines the filter hides. The filter is
  not saved. dP does not evaluate a condition: it is a note for people.
- **Variant flows**: one flow can be a variant of another, with a label (A, B or control) and a group
  name. The flows menu lists a group's variants under the group's name. The flow player shows the
  variants as tabs and keeps the step number when you switch; **Compare with** marks the steps that only
  one variant has. **Make a variant** copies a flow into a new variant, with its steps, example data and
  positions.

### Contracts

A **contract** is a file that says what travels along a line. dP finds who uses it, and when the file changes in a way that can break them, it says so until somebody marks the change as checked. dP compares files and runs nothing, and no LLM is involved.

| Kind | What it describes | Its file |
| ---- | ----------------- | -------- |
| **OpenAPI (JSON)** | The operations of an API: each path and method, with what it takes and answers | A JSON file in the code folder |
| **JSON Schema (JSON)** | One message, or the data the line writes or reads | A JSON file in the code folder |
| **Sample (example data)** | An example of what the line carries: its fields and their types | A JSON file in the code folder, or, with no file, the line's own example data |

**Add a contract**

1. Select the line. Its panel has a **Contract** section. It shows in the lenses that list contracts: the built-in ones, all but Business. A lens that your project saved before contracts came has the section off until you tick it.
2. Press **Add a contract** and fill in the form:
   - **Kind**: one of the three kinds.
   - **File, from the code folder**: the path of a JSON file, typed or picked with **Choose…** (which lists only `.json` files in the code folder). A sample may have no file.
   - **Direction**: for OpenAPI, requests and responses (the default), or only one of them. For a JSON Schema, which way the data goes, which is required (the form starts it at "What it answers (response)"). For a sample, not said, or one of: "What it answers (response)", "What it takes (request)", "A message it publishes" or "Data it writes".
   - **Advanced: place in the file**: a JSON pointer. For OpenAPI, one operation, such as `/paths/~1orders/get` (inside a path, write `/` as `~1`); empty means every operation that the line's endpoints name. A line without endpoints needs one or the other: until then dP says that it does not know which operations the line uses. For a schema, such as `/definitions/Order`; empty means the whole document.
3. Press **Save**. It stays off until you name a file (a sample needs none).

A line holds at most 12 contracts. **Change** and **Remove** are on each one, except on a kind that a newer dP wrote, which is kept as it is.

**Who uses a contract**

dP works this out from the model: from the endpoints of the lines and from their data letters. The way a line points only says which end offers an API (the one it points to), and who sends and gets a message on a line that has no data letters.

- **An API** (an OpenAPI file, or a contract whose direction is a request or a response, or one with no direction on a line that has no data letters). Its users are the line that has the contract, and every other line to the same container whose endpoints ("HTTP calls this carries", in the line's **API endpoints** section) name an operation of it.
- **Messages and data** (a contract whose direction is a message or data, or a sample with no direction on a line that has data letters). The line that creates or updates the data (**C** or **U**) is a producer. The lines that read it (**R**) are its users. A line that only deletes (**D**) sends nothing, so it does not count as writing. Set the letters in a line's **Data** section ([Data access letters](#model-and-diagrams)). A message on a line with no data letters goes straight to the end the line points to, which is its user; when that end is a queue or holds data, dP counts it under "cannot tell".
- **What the model does not say** is counted, not guessed. The page says "dP cannot tell whether 2 more relationships use it": lines with no endpoints and no data letters, and lines that end at a whole software system. A line from a person that has no API or data is left out of that count, and so is a line to a whole system when another line says which part of that system it is about.

**The states**

| On the page | In `dp contracts` | What it means |
| ----------- | ----------------- | ------------- |
| Breaking change | breaking | The file changed, since it was checked, in a way that can break the one who uses it |
| Changed | changed | The file changed since it was checked, and dP cannot tell whether that breaks the one who uses it |
| Cannot read | cannot be read | dP cannot use the file: it is not in the code folder, it is not JSON, it is over 1 MB, or it lacks the operation or schema that the contract names |
| Not looked at | not looked at | dP was not allowed to read the file here (for example, there is no code folder, or the file is one of dP's own folders), or the run stopped on time. It is never shown as checked |
| Not checked yet | not checked yet | Nobody has marked this use as checked |
| As checked | as checked | The file is as it was when somebody checked it |

**What counts as breaking**

- **Breaking**, for what the line receives (a response, a message, data): a field is gone, or can have a type it could not have before, for example a text that can be `null` now.
- **Breaking**, for what the line sends (a request): a new field is required; a field is required now; a field does not take a type any more that it took before, for example `null`.
- **Breaking**, in either direction: an operation is gone.
- **Changed, impact unknown**: every other change. Examples are a type that changed the other way (a request that takes `null` too, a response that is never `null` any more, a whole number where any number could come), a new field in a response, a field that a response may leave out now, a new way to sign in, a limit or a list of allowed values, and any change of a sample file, which is an example and no promise.
- A path parameter can have another name: `/orders/{id}` and `/orders/{orderId}` are the same operation, because nobody who calls it sees the name. When two names change places, they are two operations.

**Marking as checked**

Once you have looked at the file and at the code that uses it, press **Mark as checked** under the use, or **Mark all as checked** for all the uses of one line. The mark is stored on the line that uses the contract:

- which operation, schema or sample it is, and a fingerprint of what the file said (white space, the order of keys and the words of descriptions do not count);
- the names, types and required flags of its fields, at most 200, never a value;
- who checked it, and the day. The name is the person who is signed in; with sign-in off, it is the name git has on this computer.

Marking also clears an acknowledgement of the same finding, so one or the other settles a change. A mark is a change of the model. It goes through drafts and undo, and a copy of the model or a static export has none. It needs `edit` on the main model; in a draft it needs the draft rights (`draft.edit` for one's own draft). So the Architect preset can mark on main, and the Engineer preset only in a draft it started. If the file changed since the page loaded, the mark is refused, and the page shows the file as it is now.

**When a contract file moves** or gets another name, change the file of the contract. dP holds the new file against what was checked in the old one, so a break that came with the move is found. Where the line's checks name more than one old file, dP takes the one with the same content, then the same file name, then the one that has most of what was checked, then the newest check. Where two fit equally well it does not choose, and says "Not checked yet".

**Where a change shows**

- **The diagram**: a badge on the line ("Contract changed") and on the box that uses it ("Contract"). Point at a badge to read "Contract changed in a way that can break the one who uses it", or "Contract changed, impact unknown". When the diagram is [zoomed out](#editing-on-the-canvas), only the icon of a badge may show. Press the line's badge to open its **Contract** section. A lens without contracts and System Testing mode show no badges.
- **Findings**: one finding per change, such as "What "Payments Service" sends (payment.outcomes) changed in a way that can break "Event Listener"". It has **Mark as checked** and, for a warning or a suggestion, **Acknowledge**; a role with a "Cannot see" list cannot acknowledge these findings. The rules are `contract/breaking`, `contract/changed` and `contract/unreadable` (warnings), and `contract/unchecked` and `contract/live-shape` (suggestions). They are dP's own rules: on in every project until someone switches one off on the [Rules page](#drafts-and-review).
- **The home page**: the line about the project's findings, under **Needs a look**, says how many contracts changed in a way that can break a consumer.
- **The bell**: with sign-in on, a change is in **Since you looked** for the owner of the part that uses it (the owner shown in its panel), or for everybody who may open the project when that part has no owner. With sign-in off it is there for everybody. It is no longer listed once the change is marked as checked, acknowledged, or its rule is switched off.
- **`dp contracts`** and **`dp check`**: see below. `dp check` prints one warning line for each breaking or changed use, and fails on it only with `--fail-on warn`.
- **Consumers to tell**: a draft's change list, the apply dialog, **Update from main…** and `dp diff` name who should hear of a change to something they use: a contract that was changed or removed, or a contract file that now says something else (the planned code of a draft included); an endpoint that was changed or removed; a line's example data or data format; and data that is written in another way, is not written any more, or is no longer listed by what holds it. Most of these need no contract on the line. A consumer is a line that uses what changed and did not change with it; a new line is never told. Lines that dP cannot tell about are counted in the same list. `dp diff --no-code` reads no contract file.

**`dp contracts`**

`dp contracts [PATH]` prints each contract with its file, who makes it, the lines that use it and their states. It changes nothing.

- `--fail-on breaking` fails on an open breaking change (one that nobody acknowledged, under a rule that is on), on a contract that was checked and cannot be read now, and on a contract of a kind this dP does not know.
- `--fail-on any` also fails on a changed contract of any kind, and on every contract dP cannot read. A contract that nobody checked yet fails neither.
- Both fail when a contract file could not be looked at, when dP stopped before it had looked at every contract, or when the model holds a contract or a mark that dP cannot read, so deleting the file does not turn the check green.
- `--json` prints the same answer as JSON. `--code-root DIR` names the folder with the contract files (by default, the one a hub names for the project, else the project folder).
- Exit codes: 0 OK, 1 when `--fail-on` fails, 2 when there is no model or the model cannot be read.

```text
Payments Service: JSON Schema sample_code/payments/events.schema.json (message)
  On the relationship Event Publisher → Payment Events "Publishes payment outcomes to"
  Event Listener, payment.outcomes: breaking
    Breaking: "mainframeReference" is gone from the message.
    Checked by Tom Becker on 2026-11-13.

2 contracts, 3 uses: 1 breaking, 2 as checked.
dp cannot tell: 1 relationship may use a contract, counted under each.
```

The example jobs in `demo/ci-examples/` run `dp contracts --fail-on breaking` on each merge request or pull request. The GitLab example says it has not been run, so check it before you rely on it.

**Live calls**

While System Testing runs ([System Testing mode](#system-testing-mode)), dP compares the names and types of the top-level fields of the last call on a line with that line's example data. When neither the request nor the answer has that shape, dP gives a suggestion, "The last call of … does not look like its example data", under the rule `contract/live-shape` (its title on the Rules page is "Live calls look like the example data"). A call that somebody changed or answered by hand is not compared. dP keeps no value. The comparison is made for the main model, and shown on this computer only, to a person with the `testing` permission who sees the whole model.

**What a role cannot see**

For a role with a "Cannot see" list ([What a role cannot see](#what-a-role-cannot-see)), a contract is left out whole when its line, its file, the element that makes it, or the element that holds its data is hidden. The trade-off: a person who sees only the consumer is not told that a hidden service changed what the consumer reads.

**Limits**

- JSON only. A contract in YAML has to be exported to JSON first. YAML, AsyncAPI and protobuf are not read.
- A contract file is read from the code folder, and must be 1 MB or less. One whose operations share a very long text or list through a `$ref`, thousands of times, is "too large to compare" as well. A `$ref` to another file is not followed, and dP says so.
- Consumers in other projects of a hub are not counted. Email, chat and webhooks are not sent.
- At most 12 contracts and 60 checks on one line. In one run dP looks at at most 5,000 uses, for 2 seconds on a page and 60 seconds for `dp contracts` and `dp check`. What the run did not reach is "not looked at", never checked, and "Consumers to tell" says when there can be more.
- An operation that moves from one contract file to another, while contracts name both files, reads "Not checked yet", also when it changed on the way.
- A hidden publisher's change is not told to a person who sees only the consumer (see above).
- "As checked" means the file was as it was when somebody looked. It does not mean that the code still fits it.

### Modelling A/B tests and feature flags

C4 shows structure, not which path a request takes at run time. dP models a conditional path in these
places:

- **A flag or experiment service** is a box. If you run it, it is a container; if a third party runs it,
  it is an external software system. Each service that reads flags has a line to it.
- **A condition on a line** says when the line is used: a line from the router to the checkout
  service, with the flag `checkout-v2` = `on`, or the text "10% of users".
- **Each variant is its own flow**, for example "Checkout, variant A" and "Checkout, variant B", in one
  group, so the player shows them as tabs and **Compare with** marks the steps that differ. A flow is
  a sequence: there is no "else" branch inside one flow.
- **A variant deployed as its own service** is its own container, and the line to it carries the
  condition. A variant that is an `if` inside one component is not shown as a box; show it in a flow step
  or a note.
- **Measuring the experiment** (exposure and conversion events) is an ordinary data flow to an analytics
  store.
- **Canary and blue/green releases** split traffic between two copies of one container in one
  environment, so they belong on a deployment diagram. dP has no deployment diagrams yet. [Proposal]
  Model them there when deployment diagrams are built, after 1.0.0.

The decision behind these rules is MOD-17 in [docs/decisions.md](decisions.md).

### Lenses and overlays

A **lens** shows the model for one kind of reader: which levels the list of diagrams offers, which sections the panels have, and which colours
the diagram starts with. Pick it at the top. Five are built in:

| Lens | For | Levels | Sections in the panels | Starts coloured by |
| ---- | --- | ------ | ---------------------- | ------------------ |
| **Engineer** | The people who write the code | Containers, components, code | All | Nothing |
| **Architect** | The people who decide the structure | All | All | Nothing |
| **DevOps** | The people who build, ship and run it | Context, containers, components | Technology, characteristics, details, notes, usage, sensitive information, code, contracts | Technology |
| **Security** | The people who look for weak points | Landscape, context, containers, components | Technology, characteristics, details, notes, tradeoffs, usage, sensitive information, contracts | The Security stars, where the project's list of characteristics has Security |
| **Business** | Product owners and others who care about value, cost and why | Landscape, context | Characteristics, cost, details, notes, tradeoffs. No technology | Cost |

- In every lens, whatever its levels, the list of diagrams also has the lines with stages inside, marked ⇢.
- The default is the lens named by the person's role (with sign-in on), else Architect until the model has a container, then
  Engineer. A role can name any lens. A remembered Overview (the lens of 0.6.0, now removed) counts as no choice. Your pick is remembered per project folder.
- You can add your own (visible levels, default overlay, hidden tag groups, what each box
  shows). The default overlay can be a characteristic's current stars or, under **Gap to what is needed**, its gap (`@gap:<name>` in the file).
- A built-in lens cannot be changed; **Duplicate lens**, beside its name in the side bar, makes a copy that you can change. A project that already has a lens of its own called DevOps, Security
  or Business keeps it, and it is listed in place of the built-in one.
- A lens is a default view: it hides no data, and everyone can pick another one. What keeps parts of the model from a person is
  [what their role cannot see](#what-a-role-cannot-see).
- Overlay dock (bottom left): **Tags**, **Technology**, **Characteristics**, **Cost**, **Findings**, **Coupling**
  and, in a draft, [**Status**](#drafts-and-review) colour the boxes by one property at a time, with a count per value. **Focus** dims the rest;
  **Hide** removes those boxes. Overlays stay on while a flow plays. Every coloured box also carries a
  text badge, and the [key](#the-key-and-downloaded-pictures) lists the values.
- The **Characteristics** tab has a switch, **Current stars** or **Gap**. With **Gap** the boxes are sorted into **Met or above**, **Short by up to 1**,
  **Short by up to 2** and **Short by more than 2**.
- Architecture characteristics ("-ilities"): rate a software system, container or component 1–5 (in steps of 0.25) on scalability, deployability,
  testability and others (the 1–5 scale Richards & Ford use for architecture styles), say what it needs, mark the
  _driving_ ones, and note why. See the [characteristics table](#drafts-and-review). The list is editable.
- Cost: monthly cost lines per object; systems and containers show the total of everything inside them.
  Cost bands (Free to Very high) and the currency are editable.

### The key and downloaded pictures

- **Key** (bottom left) is the legend of the diagram you see. Every diagram has it, flows and the code level too. It
  explains the kinds of boxes, their symbols, the colours of the overlay, the lines with their colours, patterns and
  arrowheads, the steps of a flow, what a draft changes and the status of its boxes, why a box is faded, and the marks on boxes and lines, such as a
  condition, sensitive data or cost. Only what the diagram draws has a row, and the rows are the same at every zoom. The number beside a kind of line, or beside a value
  of the overlay, says how many there are.
- dP colours lines by their kind of connection, gives each pipeline a colour of its own and tints the boxes a little by
  their kind. The switch **Colour by kind**, in the key, turns that off and on. This browser remembers it. The key
  also holds the switch [**Focus on the selected box**](#editing-on-the-canvas).
- A colour, a border or a size that you set by hand is not in the key, because dP does not know what you mean by it. When
  a colour should mean something, use a tag instead: the values of a tag group are in the key while its overlay is on.
- **Download** saves the diagram as **PNG** or **SVG**. It is in the toolbar, and in the menu of a right-click on empty
  canvas. The picture has a title above the diagram and the key below it, so that people can read it without dP. It
  shows what the diagram shows close up, also when you download it [from far away](#editing-on-the-canvas).
- The title says what kind of diagram it is and of what, for example "Container diagram of Internet Banking System". Under
  it stand the C4 level and the day of the download. Where they apply, it also says which draft or older version it is and
  what it is compared with, which step of a flow it shows, how many boxes or lines a filter hides, and "Visible parts only"
  when your role does not show you everything.
- Untick **Title and key** in the same menu to get the diagram alone, for example for a page that has a heading of its own.
  This browser remembers that too. With the title, the same diagram downloaded on another day is another file, because the
  day is in it.
- These stay out of the picture: comments, sticky notes, "3 inside", "open" and "leads to" on a box, the frame and the
  focus of a selected box, and the marks of System Testing. The status marks of a draft are in it.
- The [logos of technologies](#logos-of-technologies) are in the picture. They belong to their owners, also there.
- An SVG is sharp at any size, and its texts stay texts. Its diagram holds only the texts you see: no tooltips, no code paths,
  no mark that a box has no room for, and of a description that ends in "…" only the part before the dots, give or take a
  few letters. Take the PNG for a program that does not show the SVG well. A PNG of a very large diagram is less sharp, and
  dP says so.
- The picture has the colours of the theme on screen, light or dark, and dP's own typeface inside the file. So its texts look the same
  on a computer that does not have that typeface, in an SVG too.
- Your browser makes the picture, and nothing is sent anywhere. A [static export](#static-export) has the key and the
  downloads too. There the title also says that it comes from a read-only snapshot, with the commit, the date and the role
  where there are any.

### Logos of technologies

dP shows the logo of a well-known technology before its name, in the colours of its owner: in a box, on a line, in the Technology field and its
suggestions, in the tables of [**Model**](#the-model-as-tables), in the overlay **Technology** with its key, and in the search. There are 442 of them:
languages, frameworks, databases, queues, clouds and their services, tools to build and to watch, and AI services. They come by themselves, there
is nothing to switch on, and the name always stands beside the logo.

- **The name decides**, and nothing else. `Postgres`, `PostgreSQL 16` and `postgresql` get the same logo, and so do `K8s` and `Kubernetes`, or `S3`,
  `AWS S3` and `Amazon S3`. A number counts only where it makes something else of the name: `Angular 1.8` has the logo of AngularJS. A technology
  has to be a tag of its own: write `Java` and `Spring Boot` as two tags, not as "Java with Spring Boot".
- **A name without a logo** is a normal one. dP has none for a protocol such as HTTPS or SFTP, for what your team made itself, and for some products.
  It has none either for a word that can mean something else, such as `Flux`; write `Flux CD`. No logo is better than a wrong one.
- **A service of a cloud** has its own logo where there is one, such as Amazon S3 or BigQuery, else that of its cloud. Azure Functions, for example, has
  the logo of Azure.
- **In both themes** you can see each logo. One that is black is white in the dark theme, and some stand on a small light or dark tile. On a colour
  of an overlay, or one that you set yourself, every logo has a tile.
- **From far away** a box has only its name, so its logos show from the middle on, [like the technology itself](#editing-on-the-canvas).
- **In what you pass on**: a [downloaded picture](#the-key-and-downloaded-pictures) has the logos that you see close up, and a [static export](#static-export)
  those of the technologies in its model. A CSV file, the commands, BMO and a coding agent get the names only.

**Whose they are.** All product names, logos and brands belong to their owners. dP shows them only to name the technologies a diagram uses. This does
not mean that their owners support dP. Some owners ask for permission before somebody uses their logo, and dP has not asked. **Licences** in the
[help](#help) names the licences of the drawings and of the logos that have one: a few are for non-commercial use only. Read it before you use a picture with
logos in something that you sell or in advertising. Is one of the logos yours, and you want it changed or taken out? Open an issue on dP's
[page](https://github.com/AbhishekR3/designPerspectives/issues) and say which one. The decision behind it is MOD-23 in [docs/decisions.md](decisions.md).

### Code level

- Map a component or connector to files or folders. The C4 code diagram shows the files as boxes and the
  imports between them. Imports are found by pattern, with no parser (Python, JavaScript, TypeScript, Java,
  Kotlin, Scala, C#, Go, Rust, C, C++, Ruby, PHP), so some are missed. An import that matches several files
  draws no line and is listed, with **Ask BMO**. Tick **Only files on a line to another element** to hide the
  rest.
- **Key code** (element panel): pin an element's main files and named things in them (at most 12), by searching
  for a name or picking a file. The section also counts the element's files per language. dP checks each pin against the code on every look and says when the file or name
  is gone or has moved; it never removes a pin. Pinned rows are shown as text in a static export.
- [Digests](#digests-of-the-code): a short text on the code of each container and component, on the Import code page.
- The code viewer, the tree and search skip the project's own `architecture/`, `.dp/` and BMO hand-off folders.
- Double-click a file to open it. On the main model it is read only, with **Open in your editor** for a source file
  where dP runs on your computer.
- In a draft, you can edit it; it saves to the draft (`code/`), not to your code folder.

### System Testing mode

System Testing is basic testing of calls between services, and it stays on by default. A flow is the plan;
System Testing is the run. Click **Test** in the toolbar to see live calls on the diagram and change them before
they reach their target. Model editing is off while the mode is on. Steps:

1. Set **Address it runs at** on the service you test (`dp.run.url`: http or https, host and port, no path).
2. Select a line to it and open an intercept point. dP listens on a port on 127.0.0.1 and forwards to that address.
3. Set the calling service's base URL to the port shown. One point covers every line from that caller to that address.
4. Set a breakpoint on a line, an object, a flow step or a pipeline stage, optionally with a method, path or condition.
5. When a call pauses, change it, continue it, drop it, or answer it by hand. A paused reply can be changed or dropped.

Values that look secret are shown as `•••`. Leave `•••` where it is and the real value goes on; type another value
to replace it. dP refuses a change that puts `•••` in another place, that would send a hidden value to another
host, or after which dP would show it. A body that dP cannot look through reads "A binary body, N bytes" and goes
on unchanged.

The first time a browser opens an intercept point, dP says once what it opened.

Keys: F8 continue, F10 step, F9 breakpoint. A line that has the focus is selected with Enter or Space. A call that
matches no endpoint is flagged, with an endpoint to add. A parameter in a path (`;jsessionid=1`) does not count.
Flows and pipelines follow the paused call. It is meant for local or test targets.

**The run log** keeps the newest 1,000 calls, with at most 32 MB of bodies, in memory only. The page draws 100
calls at a time, with paused calls first. A logged call can be sent again. When a breakpoint did not pause a call it should have paused, the log says why.
With sign-in on it also shows who paused, changed, released, answered, dropped or sent a call again. With sign-in
off it shows no names.

**Settings** are in the dialog **Intercept points**:

- A paused call goes on unchanged after 120 seconds (10 to 600, whole seconds).
- At most 50 calls are paused at once (1 to 200), and only while their bodies together stay under 32 MB.
- **Write a log file**, off by default. It adds one line for each finished call to `.dp/testing-log.jsonl`:
  time, method, path without the query, status, relationship and duration. It never holds a body or a header.
  A path can hold a name or a token that dP does not hide. A problem with the file is shown in this dialog only.
  Only the account that runs dP can read it. At 10 MB it becomes `testing-log.1.jsonl`, and one old file is kept.

All paused calls are released when no testing page has been open for 30 seconds.

**Who can use it.** Opening points and seeing calls needs the permission `testing` (Architect and Engineer in the
presets), in a browser on the machine that runs dP (not through a proxy or a tunnel), and never for a role that
[cannot see everything](#what-a-role-cannot-see). A person without `testing` can still open the mode to look at
traces.

**Send this call to BMO.** Open a call, paused or finished, and press **Send this call to BMO**. It needs
`testing` and `bmo.run`, a browser on the machine that runs dP, and the main model. The terminal cannot do it.
BMO's preview opens with the call's relationship and the call itself, labelled "observed, masked by field name
only". **A value under an ordinary name, such as a customer's name, is not hidden, so read the prompt before you
send it.** The choice to send a masked value as it is does not apply to the call. Without an LLM, BMO says that it
needs one and how to connect one.

- A call too large for one request can be asked in numbered pieces (at most 20), each previewed and sent on its
  own, or without its bodies. The answers stay in the sheet until you close it, and each can be copied. Nothing is
  stored, and no answer puts the pieces together.
- With an LLM that dP calls directly, nothing that the call holds is written to disk. BMO's run record has the
  call's number, sizes and counts, never the prompt.
- With your own agent (the hand-off) or the command backend, the masked call is written to
  `architecture/import/handoff/bmo/`, which git ignores, and the preview says so first. dP removes it when the
  answer is read, when the command ends, when you clear the run log (dP asks first when an answer waits there
  unread), when the project leaves the hub, and when `dp serve` starts or stops (not with `--read-only`).

With `dp serve --demo` the demo system gives you live calls to try this on, and its services follow open points
by themselves, so there is no base URL to change. In your own system you set it.
[Stop 9 of the tour](../demo/README.md#9-see-a-run-on-the-diagram) goes through it.

Basic trace files are in 1.0.0; detailed trace analysis comes after. You can pick a trace file in the mode to mark
its hops as watched on the lines, and hops the model lacks on the boxes.

Limits: plain HTTP/1.1 only, so no HTTPS, HTTP/2 or gRPC intercept points. A caller in a container cannot reach
127.0.0.1 on the host. Bodies over 1 MB, compressed requests, event streams and WebSocket upgrades pass through
and cannot be paused. A signed request fails once it is edited, and a call held past the caller's timeout fails
at the caller. Masking is by field name only: a secret under no secret name, such as a segment of a path, a CSV
column or Base64, stays visible. One session per project is shared by everyone testing. In a hub each
project has its own session; the shared catalog has none. Not against a draft.

### Live data

- **Traces** (basic trace files are in 1.0.0; detailed trace analysis, such as other formats, a live collector, durations and backtracking from a trace, is planned for after 1.0.0): dP reads OpenTelemetry trace files (OTLP JSON, as the Collector's file exporter writes
  them, in `PATH/traces` by default, or `--traces DIR`). Pick one in System Testing mode to see the path a
  request really took through the model, element by element, marking steps and services the model does not have.
- **Backtrack**: from any pipeline stage or flow step, go back through the earlier steps: each step's
  sample data, one field's value through every step, the code behind each step with its functions, each
  file shown whole with the lines that are **Pinned**, **Changed** or **Used by step N** marked (pin or unpin
  there; **Used by** is found by pattern), and
  the git commits that changed that code (the last 3 within the window: 7, 14, 30 or a chosen number of
  days, 7 by default) or that part of the model. Recent changes are marked.

### Drafts and review

- **Drafts**: start a draft from the sidebar (Drafts → + New draft). It is a copy of the model you edit
  like the main one, with its own undo history. The main model is not touched. A draft has a title, an
  optional description, an author (from `git config user.name` without sign-in) and a date. Rename,
  edit the description or discard it from the row menu.
- **Changes overlay**: boxes and lines are coloured added / changed / changed inside / removed against
  the main model. Removed objects stay on the diagram as faded, read-only ghosts. The panel lists every
  change; a changed object shows its fields before and after.
- **Status in a draft**: each box of a draft is one of four. **Future**: the draft adds it. **Removed**:
  the draft deletes it. **Deprecated**: it stays for now, but is going away. **Live**: none of these. All but Live
  carry a small mark, and the **Status** tab of the overlay dock colours the boxes by it. Future and Removed show
  only while the draft is compared with the main model it started from. While the **Changes** overlay is on, only
  Deprecated has a mark. The main model has no status.
- **Deprecated** is the one status that you set, and only on a person, a software system, a container or a
  component that the main model already had: tick **Deprecated** on the Details tab, or choose **Deprecated** in
  the box's right-click menu. It needs the right to change the draft. The mark is kept in the draft only. It is
  not an undo step; untick it to take it away. A line cannot be marked, and the coding plan and `dp diff` do not
  say what is marked. A [coding agent](#connect-a-coding-agent) neither sets nor sees the marks.
- **Going away**: when you apply a draft with marks, the dialog lists those elements. For each, choose a
  **Checklist item** (it is added under "Follow-ups from drafts"), a **Proposed decision** or **Nothing**. Both
  are called "Retire" and the name of the element. You are offered what your role allows. The marks end with the
  draft. **Undo** of the apply brings back the draft with its marks and takes these away again; an item that
  somebody changed stays. An import that you apply in part keeps its marks and offers no follow-ups.
- **Consumers to tell**: when a change of the draft (or the comparison) touches something that somebody uses (a contract, an endpoint, example data or data), the change list, the apply dialog, **Update from main…** and `dp diff` name who should hear of it: the lines that use what changed and did not change with it, with the lines that dP cannot tell about counted. Nothing is shown when nobody should hear. The details are in [Contracts](#contracts).
- **Compare**: the draft strip compares the draft in one of two ways. **Since it started** shows only what
  the draft changed. **Against main now** also shows what main has changed since the draft started
  (the draft row shows "main +N").
  - To compare one draft with another, open **⋯** beside a draft under Drafts and choose **Compare with…**, then the other draft. The strip says
    "compared with Draft: …" and has **Stop comparing**. **Apply…** then says which draft it applies; the other one does not change.
  - If the compared draft is discarded or applied elsewhere, the comparison ends and dP says so.
  - The pages that show two versions, such as the characteristics table, have **Showing** and **Compared with** at the top. They choose the
    same version and comparison as the diagram under the page.
- **Update from main…**: brings what changed in main into the draft; main is not changed. It is on the draft
  strip and in the draft's **⋯** menu when main changed objects, and in the apply dialog as **Update this draft
  first** when there are conflicts. For each object in conflict you choose main's, the draft's or, where nothing
  has to be guessed, **Keep both**. One **Undo** in the draft takes the update back. See
  [planned-change.md](planned-change.md#update-a-draft-from-main).
- **Apply or discard**: Apply merges the draft into the main model as one undoable step. Changes made to
  the main model since the draft was made are kept; if both changed the same object, Apply is refused and
  lists the conflicts. The apply dialog can also write the planned code edits ("Also write the planned
  code edits"); it starts unticked when the draft has a branch. **Undo** after an apply brings back the model,
  the draft, the code files that nobody changed since and the deleted comments, as long as dP keeps running, for
  the last 5 applies ([more](planned-change.md#undo-an-apply)). For what Apply offers for elements marked
  Deprecated, see **Going away** above. Discard deletes the draft. When somebody else, or a
  coding agent, changes the draft or the main model while the dialog is open, Apply does nothing: the dialog says so and
  shows the new state. Look at it, then press **Apply** again.
- **Changes by a coding agent**: a draft that an agent changed has the mark "Changed by an agent". The button **What the
  agent changed** in the draft strip lists what it did. You can edit each change, take it out, or put the whole draft back
  ([more](#what-the-agent-changed)).
- **Coding plan**: the draft strip → **Coding plan…** lists the work the draft implies (build, remove,
  change, connect, disconnect, flow, file). Paths and imports are checked automatically (where dP cannot tell
  whether an import exists, the step is listed to check by hand). Set the branch
  the code will be written on, check against the code folder or a branch, or copy the plan as Markdown.
  On the command line: `dp plan <draft>`.
- **Recent versions**: the browser remembers the last five versions and comparisons you opened in each
  project, and lists them under **Recent**, at the top of **Drafts** in the side bar. It never opens one by itself. Drafts with the same
  title show their ID there.
- **Compare with git**: when the project is in a git repository, pick a branch, tag or commit under
  Drafts → Git (or **Other…** to type any ref) and press **Compare** to see what changed since then.
  **Open** shows that version read-only. Needs the `git` command.
- **Decision records**: the **Decisions** page lists the model's decisions with filters, and shows the chosen one as a
  document that you [change part by part](#reading-and-changing-a-decision). Six kinds: choice, conditional, deferred (decide by a date),
  time-boxed (expires), policy (applies to) and reversal (accepting it marks the decisions it replaces
  as superseded). A decision can be watched through its revisit triggers. Accepted decisions stay editable.
  A decision can link to web pages, code and local files (a local file is only its path, never read or
  uploaded), cite checklist assumptions, and carry a Compliance section. Ctrl/Cmd+K finds the page by "ADR".
  - **Is it followed?** The Compliance section of an accepted decision can name rules of dP, and dP then checks the design against
    them. It needs no LLM. Open the part **Compliance** and choose one under **Add a rule…**. You can also type its ID, such as
    `structure/cycle`; an ID of one word, such as `people`, counts only between backticks.
  - When a named rule has an open finding on something the decision is about, the decision reads **Possibly violated**, in the
    list and on its own page. A finding that someone acknowledged does not count. **Not checked** means that dP could not look at everything, or that
    a named rule is switched off, and dP says why. When dP finds nothing, that does not prove that the decision is followed.
  - A rule that is off in the project runs for the decision only, so what it finds is not on the Findings page. A rule that your team
    switched off does not run. dP works this out each time you look and stores nothing. `dp check`, the home page and the bell show
    such a finding only where the project has the rule on.
  - **Check decisions**, at the top of the page, opens the form of a [review](#design-review-by-hand) with the accepted decisions ticked (the
    first 20). **Ask BMO whether it is followed**, on a decision, asks for [BMO's opinion](#ask-bmo-to-review-a-part). Neither changes a decision.
- **Reference notes**: the **Reference notes** button in the toolbar (`p=reference`) lists the project's
  notes, and a hub has a page for the shared ones. Each note has a kind (pattern, anti-pattern, principle,
  checklist or note), tags, sources and its own sections. A project's note with the same name replaces the
  hub's. Kept in `architecture/reference/`, outside drafts and undo.
  - Each note has an address you can share or keep: `p=reference/<slug>` in a project, `#/reference/<slug>` on the hub's
    page, and `p=reference/hub/<slug>` for the hub's note that one of the project replaces. Back and Forward go from note to note.
  - A note can name the rules it is about, in the field **Rules** (the Rules page shows the name of each: "Name in dp check").
    The Findings and Rules pages then link to the note, and the note links back to its rules.
- **Comments, ideas and questions**: right-click a box, a line or empty space and choose **Comment…**.
  Threads can be replied to and resolved. Comments are stored separately from the model, in
  `architecture/comments/` (one file per thread), with no undo step and no place in drafts. A comment
  can be up to 6,000 characters. New replies by others show in the bell under **Since you looked**; `dp check`
  counts the open and resolved threads and `dp diff` the new threads and replies.
- **Unsaved work is not lost by accident**: every form with a Save button asks before its changes are
  dropped, when you move to another diagram, page or selection, press Back, or reload the page.
- **Back returns to a page**: a link on a page that opens over the diagram (Findings, Review, Talk it through and the others) shows its part
  on the diagram, and the browser's Back brings you to the page again.
- **Checklist**: **Checklist** in the top bar, or press **L**. Start from a list (_Starting a project_,
  _Importing a codebase_, _Clear diagrams_) or add your own items. _Clear diagrams_ has six things that dP cannot check
  for you, such as whether every abbreviation is explained to those who will read the diagrams.
  Tick, skip, answer, edit in place, link an item to the
  selected box or line, and clear done items. Items that dP checks itself (no line says "Uses", every
  container has a technology, the code is scanned, ...) tick themselves and can show what still fails, for
  the version on screen. Right-click a box, a line or the canvas and choose **Add to checklist…** to add an
  item about it. Kept in `architecture/checklist/` (one file per item), next to the model and not part of it.
  Architects and engineers change it; viewers read it. `dp checklist` prints it in a terminal. [Design reviews](#design-review-by-hand)
  are kept here too.
- **Findings**: the **Findings** button in the toolbar (`p=findings`) lists what dP's own checks found in the
  version on screen: empty fields, code paths and key code that are gone, code no component maps, decisions about deleted
  objects, data nobody creates, stored files nothing uses, contracts that changed since somebody checked them, and more. Two kinds come from the model itself: a
  stage that leads to an element which does not exist, and a part that at least four other containers or
  systems depend on (a suggested risk, not a proven bug). Each finding names its object, shows the evidence
  and says what dP could not see. What was not checked is listed too, so an empty list never means that all is well.
  - Each finding links to its rule, and to the reference notes about that rule. A rule with more than five open findings
    is one block that you open and close. The page lists the first 100 of a rule and says how many more there are;
    `dp check --json` lists them all.
  - The number on the button, in the bell and on the home page is what there is to look at: the warnings that nobody
    acknowledged, and the problems your team made of a rule. It leaves out suggestions and empty fields. The empty fields
    stand last on the page, in blocks that start closed.
  - **Acknowledge** says "seen, and here is why it is fine". Your reason, your name and the date are kept in
    the model, on the object itself. So an acknowledgement can be undone, goes through drafts, and shows in
    `dp diff`. It needs the right to change the model. A problem of the model itself cannot be acknowledged.
  - An acknowledged warning leaves the counts, the **Findings** overlay and `dp check --strict`. When the thing
    is fixed, the acknowledgement stays under "Acknowledgements with no finding" until someone clears it.
- **Rules**: the **Rules** button on the Findings page (`p=rules`, and `p=rules/<rule>` for one of them) shows every rule
  dP checks. dP has 67 rules in all, and 36 of them are on in a new project. Your team decides which of them run. A rule never stops you from saving. The page has three parts:
  - **Presets**: rules that are switched on and off together. **C4 basics** is on in every project until someone switches it
    off. It asks for a description on every person, system, container and component, a technology on every container and
    component, a label on every line that says what flows ("Uses" and "Uses 2" do not), and a technology on every line from one
    container to another. A line inside one container needs none. It also warns about a flow that shows a box and something
    inside that box side by side. "TBD" counts as filled in.
    While such a description, technology or label is empty, the panel says below it what to write there. It never stops
    a save.
    - **Every box has a line** warns about a person, system, container or component with no line to anything else. A line of
      something inside the box counts, and so does a step of a pipeline that the box does. A line between two parts of the
      box does not. dP does not check this while the model has no line at all, nor in the shared catalog of a hub, nor when
      the steps of a pipeline cannot be read, nor for a person whose role has a "Cannot see" list.
    - This warning counts in the number of findings to look at, and it fails `dp check --strict` and `--fail-on warn`. A
      project from before this rule can get it when you update dP. Then draw the line that is missing, or take the box out.
      When the box is on its own on purpose, press **Acknowledge** and say why. To stop the check for the whole project,
      switch the rule off on the Rules page.

    The five other presets are off until your team switches one on. A preset that is off shows its title only; press it to
    see its rules.
    - **Structure**: loops of dependencies; lines that go up instead of down the layers (choose the tag group that holds
      your layers, top layer first); a box that too many depend on, that depends on too many, or both; a web page or mobile
      app with a line straight to a database. Two hints: names that say little, such as "Order Manager", and containers that
      no decision is about.
    - **Data**: several containers that write the same data, a database that several containers share, and a list of who can
      read sensitive data.
    - **Microservices**: a shared database, two containers with many lines between them, a flow in which many calls wait for
      each other, and too many services in one system.
    - **Event-driven**: events that can go round in a loop, and topics that nobody reads.
    - **Security basics**: what faces the outside, and sensitive data over a technology that does not encrypt, or tagged so.
  - These presets read your model, not your code. They go by the symbols of the boxes, the data letters on the lines and the
    kinds of the lines. Where one of those is missing and it matters, the page and `dp check` say what was not checked.
  - **dP's own checks**: on in every project until switched off, such as code paths that do not exist or data nobody creates. Two look at
    characteristics: **Not everything about a part is driving** (a part with 8 or more driving characteristics; you can change the number) and
    **Expected impacts name characteristics that exist**.
    Two of them are always on, because the model is broken until they are fixed. Five look at [contracts](#contracts): a change that can break someone who uses one, a change whose effect dP cannot tell, a contract dP cannot read, a contract nobody has checked yet, and live calls that differ from their example data.
  - **From the checklist**: the checks the checklist makes for its items. Switch one on to have it as a finding too, also in
    `dp check`. The checklist itself stays as it is.
  - Open a rule to read what it means, why it is on or off, how sure dP is and which notes explain it, and to change it:
    **How serious** it is (a problem, a warning or a suggestion) and its limits, such as how many others must depend on a
    bottleneck candidate. A limit counts from its number on. The numbers dP starts with are a place to start, not a
    standard. **Back to the default** takes your changes back. A rule that is a guess stays a suggestion.
  - **Ask BMO about patterns** opens the form that [asks BMO about a part](#ask-bmo-to-review-a-part).
  - A problem fails `dp check` and cannot be acknowledged, so making a rule a problem opens its acknowledged findings again.
    A rule that is switched off finds nothing, and what was acknowledged of it counts again when you switch it on.
  - The choice is part of the model, in `designperspectives.json`. It needs the right to change the model, can be undone, goes
    through drafts, and shows in the change list and in `dp diff`. `dp check` says which rules a project switched off or made
    less serious; a changed limit shows on the Rules page and in `dp diff`.
- **Metrics**: the **Metrics** button in the toolbar (`p=metrics`) shows how the parts depend on each other, for
  the version on screen. dP counts them from the lines in the model, so they work for any language:
  - **Ca**: how many others depend on it. **Ce**: how many others it depends on. **Instability**: Ce ÷ (Ca + Ce),
    from 0 (others lean on it, it leans on nothing) to 1. **Cycle**: parts that depend on each other in a loop.
  - Each part is counted on the diagram where it is one of the boxes, so you can check a number by counting boxes.
    People count, but no cycle runs through a person. Another system is one box, as it is drawn.
  - **How it is calculated** gives the formula and an example from your model for each figure. The page also says
    what dP does not compute (LCOM, complexity, abstractness and distance) and why.
  - The same figures are in the **Coupling** section of the panel and in the **Coupling** overlays, and `dp metrics`
    prints them. In a draft, or when you compare versions, a changed figure shows the old one beside it.
  - The tab **From the code scan** gives files, languages, size and coupling for the containers and folders that a
    code scan found, before there is a model. Its coupling is approximate: it comes from imports, and containers mostly
    talk over the network, which imports do not show.
  - A high number is not bad in itself. A dependency that nobody drew is not counted.
- **Characteristics table**: what each system and container needs, what it has and the gap, for the version on screen.
  - Open it from the link **Open the table** in the **Characteristics** section of the panel of a software system or container, **Open the table of needed and current stars** in the
    **Characteristics** tab of the dock, **Characteristics table** in the right-click menu of a software system or a container, the
    **characteristics table** link on the Metrics page, or Ctrl/Cmd+K. There is no button in the top bar. The address is
    `p=characteristics` for the whole model and `p=characteristics/<element>` for one part.
  - The box **Part** chooses one software system or container, or **The whole model**. One part shows a row for every characteristic of the
    list, so you can fill in an empty one. The driving ones come first, and the qualities (such as Extensibility, which diagrams do not show)
    are in a group at the end, **Qualities**.
  - The whole model lists what is rated, needed or expected, also for components, biggest gap first. Sort it by a column header, **Search** it,
    or tick **Only gaps** for the rows that are short, or needed and not rated. It shows 200 rows at first, with **Show all**.
  - **Needed** and **Current** are stars from 1 to 5, in steps of a quarter. Point at the stars: they show the value under the pointer, and
    the number beside them reads it, in grey and slanted. Nothing is saved until you click. The last third of a star is the whole star, the
    part before it the quarters. When the pointer leaves, the stars go back to what is saved. On a touch screen a tap sets the value. The
    **×** beside the number takes the stars away.
  - With the keyboard: the arrow keys change the value by a quarter, Page Up and Page Down by a whole star, Home and End go to 1 and 5. Enter
    or Space saves it. Escape, or leaving the stars, takes it back. Delete takes the stars away. Ctrl/Cmd+Z undoes the last save.
  - A characteristic that is no longer in the list says so. Its row can only be cleared.
  - A container with no needed stars of its own shows its system's, marked **from the system**. A click on them, also on the same value, makes
    them its own. Current stars are never inherited.
  - **Why** is a short note. **Driving** marks a characteristic the part must be good at. The same stars, note and **Driving** are also in the
    element's panel, and saving one row changes only that row. In the panel a click sets a whole star, and the field under the stars takes a
    number for quarter steps. A number that is not a step of 0.25 from 1 to 5 is refused, never rounded.
  - **Details** says the gap in words: "2 short", "met", "1 over", or why there is none: "Nothing needed" or "Not rated". The gap is the
    needed stars minus the current stars. It is also in **Download CSV**, in **Copy as Markdown** and in the element's panel.
  - **Details** also says who last changed the stars and on which day, what the characteristic means and how it is measured. A name is stored
    only when the current or the needed stars change, not for a note or **Driving**. The name is the signed-in name, else your git name, else
    "Anonymous". It shows nowhere else. It is in the model file, so it is in your git diffs, and it goes with a static export. A copy of
    an element, and a project started as a copy of another, keeps the stars and drops the name and day. BMO gets the ratings, with the needed stars a container takes from its system, and without the name and day.
  - **Ask BMO for ratings**, at the top when one part is chosen, asks BMO which stars it would give, now and needed, and why. It answers for
    the characteristics it finds something about, at most 12. Each proposal has a tick for **Current** and one for **Needed**. **Accept**
    saves the ticked ones as your rating, with your name and the day. Nothing changes before that, and there is no button for all
    of them. Stars with no reason that dP could check, or that are not on the scale, cannot be accepted. Accepting needs the right to change the ratings; asking needs
    `bmo.run`. The proposals are gone when you close the sheet.
  - **Decisions** shows what a proposed or accepted decision about the part expects, as in "0002 +1". "expected by 0008: +0.5" means the change
    is still to come or is new in this comparison. An accepted decision counts so only when it is new there or expects something else there
    (status, parts or changes), not when only its words changed. On a decision, the part **Expected impact** adds a characteristic and a change
    from -4 to +4 in steps of 0.25, not 0. It sets no stars. An item that cannot be read, or names no characteristic of the list, stays as written
    and is a finding.
  - **Hint:** under a characteristic is read from the [Metrics](#drafts-and-review) figures, for Modularity, Maintainability, Evolvability,
    Extensibility, Deployability and Testability, in the table of one part. Press it for the Metrics page. A hint never changes the stars.
  - **Vitality**, under the table, has five figures about the part (or the whole model) and what is inside it: **Parts rated**, **Age of the
    ratings**, **Age of the decisions**, **Open findings** and **Decisions that need a look**. **How it is calculated** explains each. A figure
    that dP cannot work out says "not counted" and why. They are never added into one score.
  - **Compare versions** with **Compared with** (a draft, another draft, the main model or a git version). A line says what moved, such as
    "Fault tolerance ▲0.5, Deployability ▼0.5". Each changed row has a mark (▲ rose, ▼ fell, ● something else changed) and "was 3" under the
    stars that differ.
  - **Download CSV** and **Copy as Markdown** give the rows as they show. Who set them is not in them.
  - A person who cannot change the model, a read-only server and a git version show the table as text. In a draft, editing needs the right
    to edit drafts.
  - The list is edited with the gear of the **Characteristics** tab (**Edit the list of characteristics**). Each entry has a name, what it
    means, how it is measured and **Quality**. A rename follows into the ratings, the lenses and the expected impacts of decisions. A removal
    deletes the ratings and leaves the decisions, which then get a finding. A new project lists the 12 defaults and Extensibility.
  - Limits: the list holds at most 200 characteristics, each name one line of at most 80 characters. A name that differs from another only by
    capital letters is refused. A characteristic cannot be renamed to a name that a decision uses for another one that was removed.
  - An older dP (0.6.0 to 0.11.0) drops the needed stars, the name and the day from an element when you edit its ratings there, and drops
    **Quality** and how it is measured when you save the list there. It keeps the expected impacts of decisions. A lens on a gap reads there
    as a tag group that is not defined. It also puts the names and days of ratings into BMO's prompts and `dp diff`. 0.6.0 cuts a rating such
    as 3.25 to 3. A team that shares a model should upgrade together.
- **In CI**: `dp check` fails the build on model problems and on the findings of a rule your team made a problem;
  `--fail-on warn` (or `--strict`) also on warnings that nobody acknowledged, empty fields among them.
  `dp diff --base <ref>` writes a Markdown summary for a pull request comment. Sample workflows are in [demo/ci-examples/](../demo/ci-examples/).

### Reading and changing a decision

Open **Decisions** in the toolbar and choose one in the list. It reads like a document: the title, its status, then why it was decided and what
follows from it. Beside the text, or below it in a narrow window, stand the dates, who decided, what it is about and its history.

**With the mouse.** Point at a part and press its text, or the pencil that shows beside its heading. The fields open where the text stood. If you
may not change the decision, there are no pencils.

- A long text, such as the context, has **Save** and **Cancel**. Ctrl/Cmd+S saves it too.
- A part of one line, such as the title, a date or a tag, is saved when you press Enter or leave the field. Escape brings the old text back.
- One part is open at a time. If the open part has text that is not saved, dP asks before it opens another one.
- A part that has nothing in it yet is offered under the text: **+ Alternatives**, **+ Consequences**, **+ Links** and so on.
- Each save is one step for Undo.

**With the keyboard.** Press Tab to go from pencil to pencil; each says what it changes, such as "Change the context". Enter opens the part, and the
keyboard is in its field. Ctrl/Cmd+S saves, Escape cancels, and you are back on the pencil. Escape once more closes the page.

**The status** is the coloured word under the title. Press it to choose another one. A proposed decision has **Accept** and **Reject** beside it, and
says which decisions become superseded when you accept it. While an accepted decision replaces this one, its status cannot be changed; the
number behind "by" leads to the new one.

**A new decision**: press **New decision**, give it a title and a kind, and press **Create**. The document opens, with the first empty part ready to be
written. If you may not change the model but may propose, press **Propose a decision**. You can change your own proposal while it is proposed, and
take it back with **Withdraw**. Somebody who may change the model accepts it.

**When two people change one decision.** Two parts do not disturb each other: a save sends only the part you changed. When somebody else changed the
same part while you were typing, dP shows what stands there now and asks. **Save mine** puts your text in its place, **Go on editing** takes you
back to yours.

**A text that looks like a password or a key** gets a warning, because decisions are files in git.

**Its history** stands under **History** at the side when the project is in git: who changed the decision and when, newest first, and what became of it
("Accepted", "Context and links changed"). Press a line to read the decision as it was then. **Changed since the last commit** says that something is
not committed yet.

- The list goes back at most 30 commits, and to the commit that brought the file. Older ones are in git.
- In a draft you see the history of the main model, and the heading says so.
- When your role [cannot see everything](#what-a-role-cannot-see), the list is marked "visible parts only". It is shorter and says only when the status
  changed, by whom and when. It ends at the first change that your role does not show you, and a line below says so. When it is empty although the decision is committed, something was left out; dP does not say what.

### Design review by hand

A review goes through a list of problems to look for, in the whole model, one software system or one container. You answer
each row yourself. It needs no LLM.

**Start one.** Open the checklist (**L**) and press **Start a review**; or press **Review a design** on the Findings page;
or right-click a software system or a container and choose **Review this design**; or search for "review" with Ctrl/Cmd+K.
Choose what is reviewed, then what goes into it:

- **Design review list**: dP's own 12 rows about structure, coupling, data, failure, security and decisions. Ticked at the start.
- **Reference notes** from the library. Those marked "Pre-selected for review" are ticked at the start.
- **Decisions**: accepted ones about what you review. The row of a decision reads "Not followed: …", so **Present** means that the
  design goes against it. **Check decisions** on the Decisions page opens this form with the accepted decisions ticked.
- **Open findings** about what you review.
- **Rules** that dP can check.

A review has at most 200 rows, and all reviews of a project at most 2,000. To review a draft, open the draft first. A git
version cannot be reviewed.

**Answer a row.** Choose **Present**, **Possible**, **Not found** or **Can't tell**; it is saved at once. Write what you saw
in the note and press **Save the note** (Ctrl/Cmd+S). **Take the answer back** opens the row again, and **Does not apply**
sets it aside. **What to look for** explains the row. **Open** and **All** choose which rows you see.

**What dP found** stands beside many rows. It is what dP's own checks say now: a finding, an acknowledged one, nothing, or
what dP could not check and why. Some rows have no check; the row of a decision has one when the decision
[names a rule](#drafts-and-review). dP's word does not change your answer, and your answer does not
change it. A rule that is off in the project runs for the review only; to acknowledge what it found, switch the rule on
first. A rule that your team switched off does not run.

**Turn an answer into something.** On a row with a verdict other than **Not found**:

- **Turn into a comment** puts a comment on the thing the row is about, else on what you review, else on the landscape. It
  needs the right to comment.
- **Follow up** adds an open task to the checklist, under "Follow-ups from design reviews". The next one can be added when
  this one is done or skipped.
- **Acknowledge**, on a finding, is the same as on the Findings page.

**Find it again.** The checklist card has one line per review with its progress, and the Review page lists them all
(`p=review`, `p=review/<id>`). The number on the Checklist button leaves the rows out; follow-ups count. **Delete this
review** removes its rows for everyone and keeps the comments and follow-ups. **Clear done** never removes rows.
`dp checklist` prints the reviews.

**Drafts.** A review of a draft is answered in that draft. Elsewhere it can be read and deleted, and the page offers
**Open the draft**. After the draft is applied or discarded, the review stays as a record.

**Who may do what.** Starting, answering, following up and deleting need the `checklist` permission; a comment needs
`comment` too, and the page offers it only to people who can also answer the review. Everyone else reads. On a read-only server
nothing can be changed. Asking BMO needs `bmo.run`.

**In a [static export](#static-export)** there is no Review page. With `--with checklist` the checklist card lists each review and its rows as
text. Reviews of drafts are left out, and so are rows that repeat something you left out with `--without`, with their
follow-ups. The report says how many. Comments made from such rows stay in every export, and the report counts them;
`--without comments` leaves all comments out. BMO's answers are never in an export. A task or a comment that you made from one is,
like any other; when you leave something out, the report counts these, because they can repeat it.

**Limits.** dP 0.10.0 loses the review fields of a row it saves, deletes answered rows with **Clear done**, and treats the
note of a row as an ordinary answer on the checklist. dP 0.11.0 shows the row of a decision without its link and without dP's word. The first rename of a new element changes its ID, and a row about it
then says it is not in this version.

### Ask BMO to review a part

BMO can look at one part of your design and say whether a known problem is there, or whether an accepted decision is followed. dP's
own check stands beside each answer. For this you need an LLM, or your own agent or chat app ([BMO](#bmo-the-optional-assistant)). BMO can be
wrong, so read its reasons before you use them.

**Ask without starting a review.**

1. Right-click a software system, a container or a component and choose **Review with BMO…**. Right-click the empty canvas for the
   whole diagram, or a selection for what is selected. In a draft, **Review the changes with BMO…** in the side panel
   asks about what the draft changes.
2. Tick what BMO looks for: dP's list, reference notes, decisions. BMO is not asked about findings and rules, because they are dP's own checks.
3. Press **Ask BMO about 12 problems** or **Ask BMO about 3 decisions** (the number is what you ticked, at most 20). Look at the request, then send it.

The answer opens in the same window. Nothing goes on the checklist unless you choose it. The answer is not saved, so
a citation chip, which closes the window, asks first. The same goes for proposed stars.

**Ask about a review you started.** Press **Ask BMO about these rows**, then **Look at the request**. If the review has problems and decisions,
choose which of them to ask about. BMO looks at one part at a time. So in a review of the whole model you also choose a
software system, a container or a diagram, and ask again for the next one. The panel lists what was asked and what was not. BMO's answer
then stands on each row, under **What dP found**. Rows marked **Does not apply** are left out.

**What the answer means.**

- A problem is **Present**, **Possible**, **Not found** or **Can't tell**. A decision **Holds**, is **Possibly violated**, or BMO **Can't tell**.
- **Present**, **Possible** and **Possibly violated** need a reason that cites something BMO was sent, such as a box, a line or a file. Without one
  the row says "No citation dP could check.", and you cannot take the answer over. For a decision, the reason must also cite something of the design.
- **Not found** and **Holds** are BMO's word. They prove nothing.
- Where BMO and dP's own check do not agree, the row says so. Neither changes the other. A finding of dP's about something outside the part, which only names a box in it, stands last, says that it is about something outside the part, and never makes the two disagree.
- BMO can also say what it would do, or suggest that a decision is superseded or deprecated. That is advice and changes nothing.

**Use the answer.**

- **Use this answer**, on a row of a started review, fills in BMO's verdict and reasons (for a decision, **Possibly violated** becomes
  **Possible** and **Holds** becomes **Not found**). Change them as you like and press **Save as my answer**. It is your answer then; dP does not store that BMO proposed it. If the row has an answer already, you see it first.
- **Add to the checklist** and **Add as a comment** are there when you asked without a review, on each row where BMO sees a problem. You can change the text
  first. The task is marked as BMO's words, and the comment starts with "BMO suggested:".

**What is sent, and what is kept.** BMO gets the part and what is in it, dP's open findings and coupling figures, decisions, notes,
comments and code excerpts, as the request shows. When you ask about problems and the code of the part does not go in whole, dP adds the parts of files that fit the words of each problem ([which code goes in](#bmo-the-optional-assistant)). It never gets your answers and notes, the checklist, "My notes" of a reference note, acknowledged
findings, who set stars, what you list under **Sensitive information**, or attached files. (Data that an element lists goes in by name, marked
sensitive where you ticked it, as in every request to BMO.) dP does not store the answer: on a started review it is
gone when you reload the page or sign out, else when you close the window. The run log keeps that you asked, and with your own agent
the prompt and its answer stay in the hand-off folder until the next one. Before another prompt takes the place of an answer that nobody has read, dP asks. It also asks about an answer to the same prompt when it cannot tell that it wrote that prompt here, for example after you moved the project: choose **Keep the answer**, then **Read the answer**.

**Who may ask.** Everyone with `bmo.run`. On a read-only server this works with an LLM that dP calls directly. A person who cannot start a review finds **Ask BMO about a part**
on the Review page. Taking an answer over needs `checklist`, or `comment` for a comment.

**In a terminal.** Name one part, with `--element ID`, `--diagram KEY` or `--relationship ID` (`propose-ratings`: `--element` only, and it takes a component too):

```bash
dp bmo run antipattern-review --element payments-service --entries list:loop,list:shared-store
dp bmo run check-decisions --element payments-service --decisions 3
dp bmo run propose-ratings --element payments-service
```

- `--entries` names rows of dP's list (`list:KEY`) and reference notes of the project (`note:SLUG`, as in the note's address). Without it dP takes the notes marked "Pre-selected
  for review", or dP's list when there are none. The keys are `no-clear-job`, `no-owner`, `loop`, `chatty-pair`, `shared-store`, `unclear-copy`,
  `no-failure-behaviour`, `single-point`, `outside-reach`, `unencrypted`, `no-decision` and `no-rejected-options`.
- `--decisions` names decisions by number. Without it dP takes the accepted ones about that part or about the whole model.
- `--draft ID` reads the model of a draft. Nothing is sent without `--yes-send`. The answer has one row for each thing asked, with dP's own word, and is
  not stored.

### Talk it through

Much of what matters about a system stands in no file: why a part is there, what happens when it fails, who has to be told. In **Talk it
through** BMO goes through your system with you, one part at a time. It says what it sees in the model and the code, and asks what they do not say.
Your answers go into its later questions. It needs an LLM, or your own agent or chat app ([BMO](#bmo-the-optional-assistant)). Stop 37 of [the demo tour](../demo/README.md) tries it without either.

**Start.** Open **Import code** and press **Talk it through**. Or right-click a software system, a container or a component and choose
**Talk about this part…**. With a role that may ask BMO and not import, the button in the toolbar is **Talk it through** itself. You need a model first; whether you imported it or drew it makes no difference.

**The rounds.** The list on the left has one round for each part worth a talk: your systems, their containers, and the components that have many
lines, much code or a loop. dP plans it from the model and the last scan, without an LLM. Each round says why it is there. You can add a
round for any other part of your system: with a right-click on its box, or under **Go deeper** in the round of the part it is in. In a large model with more parts than dP plans rounds for (40), the list ends
with **Parts without a round**, where you can add them too. You need not keep to the order. **Skip this part** leaves one out.

**A round.**

1. Press **Ask BMO about this part**. The usual window shows what will be sent. Send it, or give it to your own agent.
2. Read what BMO sees. A chip leads to what it cites, and Back brings you to the talk again. A chip of a part that is gone says so. **Keep** beside a statement tells it to BMO again in later rounds.
3. Answer the questions. Beside each stands why BMO asks. Pick an answer or use your own words, or press **Skip** or **I don't know**. You can change an answer later. An answer is saved
   when you press **Save answer** (or Ctrl/Cmd+S). It can have up to 4,000 characters: a longer one stays whole in the box, and the page says how much is too long. dP asks before **Skip** or **I don't know** drops what you typed.
4. Go on with **Next part**, or press **More questions** to ask about the same part again.

BMO may ask 3 to 8 questions in a round, more about a large or tangled part. **More questions** gives up to 4 at a time, at most 16 for one part.
"no evidence given" means that BMO named nothing that made it ask. A question under **held back** points to something that dP did not send, so you cannot answer it.

**Stop and come back.** Everything is kept. **That is enough for now** only notes that you stopped. **Start again** deletes the talk: BMO's questions and your answers.
What you made of them stays. When dP cannot delete the files it wrote for your own agent, as on a read-only server, the page names their folder. When dP cannot read a talk that you had, for example because its file came from another computer, the page says so and a new one starts.

**Use your answers.** Nothing goes into the project by itself. Each of these shows what it will write, and waits for you:

| Press | What happens | Permission |
| ----- | ------------ | ---------- |
| **Use this answer**, then **Save as a note…** | Your answer is added to the notes of the part, or of the element or line the question is about. A note that is there stays. | `edit` (`draft.edit` in a draft) |
| **Use this answer**, then **Propose a decision…** | A [decision](#drafts-and-review) with the status "proposed" and your answer as its context | `decision.propose` or `edit` |
| **Turn into model changes…** | Everything you typed in this round goes into the box **Describe the system** on the Import page. Read it over there and ask for a draft, which you review like any import. | `import` and `draft.create` |
| **Add to the checklist**, under a question without an answer | An open task, "Find out: …" | `checklist` |

In a note or a decision BMO's question goes along, marked "not checked". The answers you picked are BMO's sentences, so **Turn into model changes…** leaves them out and says how many, also when you typed something beside them. A note or
a decision goes into the version you are looking at, the main model or a draft. Under an answer the page says what that version holds of it: the note, the decision or the task on the checklist. dP knows them by BMO's question in them.

**Who sees it.** With sign-in on, only you see your talk; nobody can open it in dP, whatever their role. It is one file on the computer dP runs on, in `.dp/bmo/conversations/`, outside git. It is not
encrypted, so a person who can read that folder can read it. What you put into the project with one of the four actions, everyone who can open the project can read.

**What BMO is told.** The part with what is in it, its lines, open findings, decisions, notes and comments, what people wrote in general in the [guided import](#bring-in-an-existing-codebase),
[digests](#digests-of-the-code) and parts of the code. Then what you said in earlier rounds, and apart from it what BMO said and asked itself. The newest goes first when there is too much, and the window says what was left out. If you close a file for BMO later,
BMO's own sentences that name it, or that come from it, are not told again.

**Good to know.**

- The talk is always about the main model, also while you look at a draft.
- An answer that looks like a password or a key is refused, and nothing of it is saved.
- While a prompt waits for your own agent you can go on answering. What you say then is not in the files that are written, and the page says so; **Prepare it again with what was said since** makes a new prompt. A round that you only looked at is made anew by itself when you ask BMO. A part that is done stays done until more questions are there.
- When the talk was started again in another window while you were typing, your text stays on the page, to be copied.
- When a part is removed from the model, its round stays with what was said, and cannot be asked again.
- The checklist **Importing a codebase** has the item "Talk through the system with BMO until you're satisfied." You tick it yourself; at the end of a talk its page offers that.
- On a read-only server you can talk with an LLM that dP calls directly. Writing a prompt for your own agent and the four actions need a server that may write.
- A role that [cannot see everything](#what-a-role-cannot-see) talks about the parts it sees.

**In a terminal.** `dp bmo run talk` lists the parts that have a round (and ends with exit code 1, because it asked nothing). `dp bmo run talk --element payments-service` shows what a round would send, and
with `--yes-send` it sends it and prints what BMO sees and asks. By hand-off it writes the prompt for your own agent instead, and `--read-result` prints the answer. It stores no talk: to answer, open the page.
When the hand-off folder holds an answer to another prompt that nobody has read, `dp bmo run` writes nothing and says so (exit code 1): read that answer first, or delete the file. It does the same for an answer to the same prompt when it cannot tell that it wrote that prompt here, for example after you moved the project: `--read-result` reads it.

### Static export

A static export is one project as a read-only copy for people who do not run dP. It opens in a browser with no server and makes no
request to another site. People can read the diagrams, the panels and the lists, and the [key](#the-key-and-downloaded-pictures) and the
picture downloads work. A banner says that it is a snapshot, and no control writes. It opens light or dark as the reader's computer is
set, and its **Settings** have the **Theme** and nothing else. Its [help](#help) has **How to work here**, **Keys** and **Licences**. dP's typeface
is in the page, for the Latin letters; a name in another alphabet is drawn in a typeface of the reader's computer.

It is one project in one version: the model on disk, or a git commit. A draft is never exported.

**In the app** you get one file, the same as the command below makes with `--single-file` and the same choices.

1. Open the **Download** menu above the canvas and choose **Export the project as a page…**.
2. Choose the **Version** (the main model as it is now, or a version from git), what to **Put in as well** and what to **Leave out**. When a
   role of the project has a ["Cannot see" list](#what-a-role-cannot-see), choose the **Role it is for** too. Press **Make the page**. That can
   take half a minute. **Cancel**, or closing the window, stops it.
3. Read **What you would pass on**. **Check before you share it** lists what usually stays in a team, such as names, costs and addresses. A
   button there, such as **Leave the costs out**, takes you back with that choice made. Below are the counts, whom the page is for and what is
   not in it.
4. Press **Download**. Your browser saves a file such as `Big-Bank-plc-2026-12-30.html`. dP keeps no copy.

- **A text that may be a secret** stands at the top of the report. **Show it** closes the window and leads to that very text: the field, the row of a
  list, the step of a flow, the part of a decision or the setting has the focus, and an outline for a moment. Look at it: everybody who gets the page
  can read it. If it is a secret, change it there. Then press **Back to the export** in the notice: what you chose and ticked is still there, and
  when something was changed, the page is made again. If it is no secret, tick **Leave it in, it is no secret**. Until each such text has a tick,
  **Download** does not work.
- A tick counts for as long as the text is the same. When the text changes, the next report asks about it again. What you chose and ticked is forgotten
  when you reload the page or sign out.
- A text that dP cannot lead to has no **Show it**. The line names the file that it stands in, and **Copy path** copies the path. That is so for a
  few fields of the files that dP only keeps, and for some fields of a git version, which nobody can change.
- When the export is of another version than the one on screen, **Show it** opens that version. When your lens hides the part that the text is in, that
  part is shown for this box for now, and the notice says so.
- When the name of a part may be the secret itself, the window names no part at all: each line says only what kind of text it is, and its ID. The way to
  such a part writes its name neither into the address nor into the title of the browser's tab.
- **Where you find it:** when dP serves one project to the computer you sit at, also with `--read-only`. Everybody who can open the project and sees all
  of it can make an export. The entry is not there in a hub, for a role with a "Cannot see" list, in a browser on another computer, or when dP also
  answers other computers (`--host`, `--allow-host`). Use the command on the computer that runs dP then.
- **Day the page shows** starts with today for the main model. Choose another day, or empty the field and the page shows none. For a version
  from git it starts empty, and the page then shows the day of the commit.
- dP makes one export at a time, and keeps the page for 10 minutes. After that, press **Make it again**. Do so too when a text in it may be a
  secret and something in the project was changed after the page was made: dP does not give out the older page then, and the ticks of texts that did not
  change stay.
- **As a folder, for a web server**, at the foot of the window, shows the command that makes a folder with the same choices.

**In a terminal** `dp export html` makes a folder or one file:

```bash
dp export html . --out ../site                              # the report only: nothing is written
dp export html . --out ../site --yes                        # a folder
dp export html . --single-file --out ../model.html --yes    # one file
dp export html . --model ref:HEAD --out ../site --yes       # the last commit instead of the files on disk
```

**A folder or one file.**

- **A folder** is right for a web host, and for opening `index.html` from disk. Name a new or empty folder, or an earlier export, which is
  replaced whole.
- **One file** (`--single-file`) is right for a mail or a chat. It holds the same as the folder. Name a new file that ends in `.html`, or an
  earlier export as one file. The demo gives about 4.7 MB. From 20 MB on the report says that many mail servers refuse such a message, and
  above 100 MB dP refuses to make the file. When a mail program shows only "This page needs JavaScript", save the file and open it in a browser.
- An export of one kind never replaces one of the other. `--out` can be in the project (such as `./public`), but not in `architecture/` or
  `.dp/`, not the project or code folder or a folder above them, and not a link.

**The report comes first.** Each run prints what the export holds, what usually should not leave the team (names of people, costs, sensitive
data, addresses, links, local paths, attached files), who it is for, what was left out, the size and a content hash. Only `--yes` writes.
For one file the hash is the SHA-256 of that file, so the person who gets it can compare: `shasum -a 256 model.html`. The same model
and options give the same bytes (of attached files in another form in git: see below).

**A value that looks like a secret** refuses the export (exit code 1): change it, or name the field as the report does, with
`--allow-secret-looking FIELD`. Each name stands for one text. Where two texts have the same name, such as two steps of a flow that run side by side,
the second is `NAME#2`. Where the ID in a name looks like a secret, or was made from a name that does, the report does not say it either: an element
called "password: x1y2" is `element:hidden-3f0c12ab9d4e.name`. If a build job allows such a field by its old name, give it the new one, once.

**What is in it.** The window in the app has the same choices, in words.

| How | What |
| --- | --- |
| In, until you take it out with `--without` | `notes`, `decisions`, `comments`, `costs`, `links`, `owners`, `addresses`, `local-paths` (the file names stay), `library` (the reference notes), `keycode`, `findings`, `contracts` |
| Out, until you ask for it with `--with` | `attachments` (below), `checklist` (with the [design reviews](#design-review-by-hand), as text), `metrics` (never the figures from the code scan) |
| Always in | The model and its diagrams, with the marks of the pinned ones; the pages [Model](#the-model-as-tables) and [Dependencies](#dependencies-of-one-element), to read; and the [characteristics table](#drafts-and-review) as text, compared with nothing. It carries who set the stars, and the report lists those names. |
| Never in | Drafts, sign-in data, `.dp/`, code files, the digests of the code, BMO and its answers, the Rules page, whether a decision is followed, and the history of a decision |

- The [search](#search) finds elements, lines, diagrams, flows and pages, by a piece of a word. Notes, decisions, comments and files need a server to
  search them, so it does not find those.
- The findings are those of the project's own rules.
- Contracts are text: the file, the operation and the direction, with no state, no mark and no name of who checked one. The Findings page says
  that contracts were not compared. `--without contracts` leaves them out, with their file names.
- The page shows the day you give with `--date YYYY-MM-DD` (in the app: **Day the page shows**), else the day of the commit. The command never fills
  in today by itself, as the app does: without `--date` an export of the main model shows no day, and counts no ages in Vitality.
- `--with code`, `--with import-review` and `--with bmo-runs` are not available yet ([planned](planned_features.md), A47).

**Attached files.** The export lists them by name and leaves out who attached them. `--with attachments` puts the files in too: the ones that something in the export
names, and no other.

- The report lists the files (the first 50, those it could not put in before the others) and says whether each is in the export. A file that
  is missing, or is no longer the file that was attached, is left out.
- Git can keep a file in another form (Git LFS, line endings). For an export of a commit dP then takes the file on your disk, if it is still
  the one that was attached. On a build server, fetch the LFS files first (`lfs: true` for `actions/checkout`), and keep git from changing text
  files with the line `architecture/attachments/** -text` in `.gitattributes`. For files that are committed already, run
  `git add --renormalize architecture/attachments` once after that, on a computer where the files still open in dP, and commit.
- A text file that looks as if it holds a secret refuses the export, like any other text. The report names it by the start of its hash, such
  as `attachment:ed1f7739364f`, and that is the name for `--allow-secret-looking`. A text file that holds the path of
  your project, code or home folder is listed under **Local paths**; `--without local-paths` changes nothing inside a file.
- dP cannot look inside images, PDF files and Office files. Open them yourself before you pass the export on. A photo can carry where and when
  it was taken.
- In the page an image or a text file opens in a dialog. A PDF or an Office file is downloaded.
- More than 200 MB of files is refused. A file that is only referenced on somebody's computer is never in an export.

**For one role.** When a role of the project has a "Cannot see" list, `--as ROLE` says [for which role](#for-one-role) the snapshot is (in the app:
**Role it is for**), and the export is refused without it. Under **Who it is for** the report names the role, its list and how much was left out. The banner of the
page names the role too. The files of the parts that this role cannot see are not in the export, and the report does not name them. A file on
a comment stays, because comments stay.

**From CI.** [`demo/ci-examples/`](../demo/ci-examples/) has a job for GitHub Pages and one for GitLab Pages that publish the model at each
push to the default branch. They have not been run yet, so check them first. Such a site can be open to everybody although your repository is
private: read the notes at the top of the file.

### Search

Press **Ctrl/Cmd+K**, or the magnifier in the top bar, and type. One search looks through everything in the project that you may see. Use the arrow
keys to choose a row and Enter to open it. Each row says what it is and where. Escape, or the × at the right of the field, closes the search.
No LLM is used, and nothing leaves your computer.

| When | What it finds | How it matches |
| --- | --- | --- |
| Before you type | The [pinned](#pinned-diagrams) diagrams, the ones you [opened last](#last-opened), and the first elements | |
| At once | Pages of the app, elements, lines, diagrams and flows | A piece of a word will do: `pay` finds Payments Service. Elements also by description and technology, lines by technology and the names of both ends. |
| After a short pause | Notes and sticky notes, decisions, comments, reference notes, roles, dP's own help, and elements and lines that have only some of the words | Whole words: `decision` does not find "decisions". Of several words, any one will do. |
| Last | The files: the code, the documents beside it and the attached files | Whole words, with their usual endings. The row shows the line that fits best and opens the file there. |

What is called exactly what you typed stands at the top, in the group **Exactly this name**, whatever kind of thing it is. Capital letters do not
count. Everything else that comes later goes below what is there. The row that you went to stays chosen when more comes in, and the list scrolls
along with it. Roles are there only for people who may manage them.

**All of one kind.** Most groups show five rows, elements ten. When a kind has more, a button beside its name shows all of it, for example
**Show all 34** beside **Files**. The list then has that kind alone, with its name and number above it, and what you type goes on inside it.
**Back to all kinds**, Escape or an empty field leads back to all of them. The next Escape closes the search; the × closes it at once. With the
keyboard, Tab leads from the field to the buttons.

- There is no limit for elements, lines, diagrams, flows and pages. Of any other kind dP lists the best 1,000, and of the files the best 200.
  When there are more, the line above the list says so: "Help, the first 1,000 of 1,480".
- Each file is there once, with the lines that fit below it, at most five. "Code · 5 of 14 places" says that a file has more of them. At most 100
  of the files are attached ones.
- The help here is what you need to use dP: this guide, the how-to for drafts, the README, the commands and the help card. A row opens the help card at that place. The
  search in the help card and `dp help` look through dP's other documents too, such as the [how-to for drafts](planned-change.md) and the changelog.
- The search does not look at owners, tags or characteristics. For an owner, use the search of the page [Model](#the-model-as-tables).
- Files that BMO may not read are not searched, and values that look secret show as •••. The first search in a large code folder may not reach all
  of it. dP says so; search again to go on.
- To find one exact name in the code, type `where NAME` in the BMO chat, or run `dp find NAME --code`. `dp find WORDS` searches from a terminal.
- The search belongs to one project, so the pages of a hub (home, catalog, history) have none. Open a project first. The [help card](#help)
  there searches dP's own help. A [static export](#static-export) has the part that answers at once, with the buttons that show all of
  a kind.

### Help

Press **?**, or the question mark at the top right. The help card opens beside what you do, in a project and on the home, catalog and history pages.
Type into its field to search dP's help, or choose:

- **How to work here**: what to click, what to drag and where to find things.
- **Take the tour**: the command that starts the demo, a made-up bank, in a folder of its own. In the demo itself: the first stops of its tour.
- **Keys**: every keyboard shortcut.
- **What is new in** your version: what was added, fixed and changed.
- **Licences**: dP's own, those of the typeface, the packages and the example that dP is built with, and whose the [logos of technologies](#logos-of-technologies) are. Press one to read it.
- **Report a problem**: a link to a new issue on GitHub, for which you need an account there. dP's version and the kind of browser and system, such as
  "Chrome on macOS", are filled in, and you see both before you press. You write the rest and send it yourself; dP sends nothing. Everybody can read an
  issue, so leave out names, passwords and what your diagrams say. A security problem goes through a link of its own, which only the people of the
  project can read.

Escape, or the arrow at the top of the card, goes one step back; on the first screen Escape closes the card. The pages of a hub have no diagram, so
**How to work here** and **Keys** are not there. A [static export](#static-export) has no search, no tour, no **What is new** and no
**Report a problem**.

### Using the app

- **Keyboard**: press `?` and choose **Keys** for every shortcut. Ctrl/Cmd+S never opens the browser's Save dialog: it saves
  the field you are in or the open part of a decision, or says that everything is already saved. Escape closes a page over the diagram, or goes one step back in it.
- **When dP was updated** while a page is open, the page says once which version the server now runs, and that you should reload the page. Press **Reload** when it
  suits you: a field you are typing in is saved first, a file you are attaching is waited for, and dP asks once about other text that is not saved. It never reloads by itself.
- **The typeface** is Inter. It comes with dP, so a diagram looks the same on every computer, and nothing is loaded from another
  site. Code, arrows and stars, and alphabets that it does not have, such as Chinese, use a typeface of your computer.
- **An empty page** says in a sentence what will stand there or what to do next, most of them with a faded picture of it.
- **Settings**, at the foot of the sidebar (on the home pages, in the list at the left), has the theme and, under **More settings**, a
  link to each settings page that you may open: **Rules** (from a project), **People and permissions**, **BMO** and **Credentials**.
  The browser's Back button brings you to where you were.
- **Light and dark**: the **Theme** in **Settings**. **Computer**, the start, follows how your computer is set; **Light** and **Dark**
  keep that one. This browser remembers it. In the light theme, a colour that you chose and that would be hardly seen is drawn darker; what is stored does not change.
- **Newer versions picked up**: when the window regains focus, the UI reloads if the model changed, for
  example after a git checkout, in another tab or from the CLI.
- **A model file dP cannot read** (for example with git's conflict lines in it): dP names the file, what is wrong and the line, and changes
  nothing. Put the file right in a text editor or with git, and reload.
- **Safer version switching**: a draft or git ref that cannot load keeps the previous version on screen,
  with the error shown.
- **Read-only**: `dp serve --read-only` allows reading and BMO text tasks only: the model cannot be changed. Attached files open as usual. Your own BMO conversations, your talk among them, are still stored under `.dp/` and can be deleted.
- **Request log**: `dp serve --log-requests` writes one JSON line per request to standard error (time, person,
  project, method, route, status, milliseconds). It holds no value from the path, query string, headers or body.
- **Catalog links**: in a hub, a linked copy's panel has **Open in catalog**, and the Catalog page names the
  copies that use each entry.
- **Sample cap**: a sample on a line, a stage or a flow step is at most 1,000 characters; a longer new sample
  is refused, never cut.

Plan and limits: [docs/planned-change.md](planned-change.md). Future work: [docs/planned_features.md](planned_features.md) (planned work in a fixed format and in compact tables). Open questions are in [docs/open_questions.md](open_questions.md); how each decision changed is in [docs/decisions-history.md](decisions-history.md).
