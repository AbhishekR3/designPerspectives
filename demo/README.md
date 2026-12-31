# The demo

Everything in this folder is sample material for learning designPerspectives: a complete model of a made-up bank, the code it points to, and examples to copy. `dp serve --demo` copies the model and code into a folder of your own, so you can change them freely.

## What is in this folder

| Path                                        | What it is                                                                                                            |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `workspace.json`, `designperspectives.json` | The demo model (the files `dp serve --demo` puts in `architecture/`)                                                  |
| `decisions/`                                | The demo's decision records                                                                                           |
| `checklist/`                                | The demo's checklist: open and done items, an assumption that a decision rests on, and a started design review        |
| `comments/`                                 | Three comment threads, copied to `architecture/comments/` (stop 25)                                                   |
| `reference/`                                | The starter reference notes (patterns and anti-patterns), copied to `architecture/reference/`                         |
| `attachments/`                              | Attached files: a sketch on the comment and a runbook on the Payments Service, copied to `architecture/attachments/`  |
| `drafts/`                                   | A sample draft: a planned change to read, compare and apply                                                           |
| `history.json`                              | The made-up git history a new demo folder starts with (for backtracking)                                              |
| `sample_code/`                              | The example code the model points to, in a language that fits each part, and two contract files; copied to your demo folder |
| `traces/`                                   | One made-up OpenTelemetry trace file (`sample.jsonl`), copied to `traces/` of a demo project, for System Testing mode |
| `web-app/`                                  | The page of the demo system: a small "Internet banking" page that calls real services, started by `dp serve --demo`   |
| `hub/`                                      | A demo hub: a shared catalog and two projects (`dp init --hub --demo` copies it)                                      |
| `import-example.json`                       | An example code import file (`dp import --schema` prints its schema)                                                  |
| `roles-example.json`                        | An example role file: the three presets and a role that does not see what is planned (stop 34)                        |
| `bmo-eval/`                                 | Cases and canned answers for `dp bmo eval`, with the smaller demo bank that they run on                              |
| `bmo-example/`                              | Example prompts with replies to try BMO without a key: an explanation, a review and a talk in two rounds (stop 37)    |
| `ci-examples/`                              | Example CI jobs: `dp check`, `dp contracts` and `dp diff` on pull requests, and a read-only site of the model on GitHub Pages or GitLab Pages |
| `LICENSE-APACHE-2.0`                        | The licence of the example that the demo model started from (see [Credits](#credits))                                 |

`npm run make-demo` generates the model files here from the scripts in `scripts/`, so change the scripts rather than the generated files. This README and `ci-examples/` are written by hand.

## A tour of the demo

The demo is a made-up bank, Big Bank plc, modelled the way a team would model a system it runs in production. It starts from the C4 model's Internet Banking System example and adds what surrounds that system in real life: payments with fraud checks, notifications, sessions, statements, monitoring and the people who run it all. Every name, number, cost, rating and link is invented.

The first eight stops take about half an hour. The other stops take a few minutes each, and you can do them another day. Each stop says what to click and what to notice. You can stop at any point; nothing you do here touches anything outside the demo folder, except a few small records that dP keeps for this computer in `~/.config/dp/` (stops 33 and 38).

### Start the demo

```bash
npm install -g https://github.com/AbhishekR3/designPerspectives/releases/download/v0.14.0/designperspectives-0.14.0.tgz   # once; the user guide has other ways
mkdir bank-demo && cd bank-demo
dp serve --demo
```

This creates `architecture/` (the model) and `sample_code/` (the code the model points to), then opens the app in your browser at `http://127.0.0.1:8765`. A new demo folder also becomes a git repository with five made-up commits (the last one a day ago), so backtracking (stop 8) has history to show; this is skipped when the folder is already inside a git repository. A demo folder also gets `traces/` with one made-up OpenTelemetry trace for System Testing mode (stop 9).

`dp serve --demo` also starts the demo system: five small services that really run, on ports 4200 to 4204 on this machine. The page is at `http://127.0.0.1:4200/`. Each service calls the next over real HTTP, so there is something live to pause (stop 9). If one of those ports is in use, dP says so and starts without the demo system; everything else works. It is not started in a hub.

What is in the model:

| Level                                       | What you will find                                                                                                                                                                                                |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| People                                      | Personal Banking Customer, Customer Service Staff, Back Office Staff, Fraud Analyst, Site Reliability Engineer                                                                                                    |
| Software systems                            | Internet Banking System, Mainframe Banking System, Fraud Detection System, Analytics Platform, E-mail System, ATM; outside the bank: Payment Network, SMS Gateway, Push Notification Service, Monitoring Platform |
| Containers (inside Internet Banking System) | Single-Page Application, Mobile App, Web Application, API Application, Payments Service, Notification Service, Payment Events, Session Cache, Database, Statement Job, Statement Store                            |
| Containers (the bank's other systems)       | Mainframe Banking System: 5, Fraud Detection System: 5, Analytics Platform: 3, E-mail System: 2, ATM: 2. The four systems outside the bank stay closed                                                            |
| Components                                  | Inside every container, 93 in all; the Statement Job has one for each stage of its pipeline                                                                                                                       |
| Code                                        | Behind every component: Java for the API, TypeScript for payments, notifications and statements, C# in the mobile app, Python and Kotlin in the fraud checks, Go at the cash machines, COBOL on the mainframe, SQL for the tables |
| Flows                                       | Sign in, View account balances, Make a payment (two variants, A and B, see stop 23), Payment confirmation, Reset a password, Download a statement, Review a held payment, Withdraw cash, Publish usage event      |

### 1. The big picture

A new demo opens in the **Engineer** lens, on the containers of Internet Banking System. Pick **Architect** in the lens switcher (top right), then press the house button in the bar above the diagram for the **System landscape**: every person and software system, with the lines between them.

- Drag the canvas to pan; scroll to zoom. **Auto-layout** in the top-right toolbar lays the diagram out again.
- A large diagram like this one opens from far away. Each box then has only its name, and the lines have no labels. Zoom in: first the technology and the labels show, then the descriptions and the small badges. Where this tour speaks of a label or a badge that you do not see, zoom in.
- Click **Internet Banking System**, then press **Details** at the right edge of the window. The panel that opens shows its description, owner (Digital Channels team), links and tags, and its tab **Connections** lists what it is connected to. It stays open for the other stops, until you fold it with the button at its top.
- While one box is selected, the boxes and lines that are not connected to it fade, and lights run along its lines, the way they point. From far away the labels of its lines show too. Press Escape to see everything again, or turn it off with the switch in the **Key**.
- Notice the dashed lines. They are _derived_: no one drew "Internet Banking System → Monitoring Platform", but containers inside it send telemetry there, so the line appears at this level.

### 2. Go down a level

C4 diagrams nest. Double-click to go inside; use the breadcrumb (top left) or **Back** (Alt+Left) to come out. The small badge on a box lists everything it leads to: the diagram inside, flows, code and decisions. From far away the badge shows when you point at the box.

1. Double-click **Internet Banking System**. These are its containers: the things you deploy. The production parts are here: Payments Service, Notification Service, Payment Events (a Kafka topic), Session Cache (Redis) and Statement Store (S3), next to the web, mobile and API applications.
2. Look at the diagram list at the left (**Diagrams**, top left, shows and hides it). It lists every diagram by C4 level. The **C1** context diagram for Internet Banking System shows the system on its own with everything it talks to; open it, then come back to the containers.
3. Double-click **Payments Service** to see its five components and how a payment moves between them.
4. Double-click **Payments Controller**. This is the **code** level: the files mapped to the component and the imports between them. On the right, tick **Only files on a line to another element**: one of the three files is left, `controller.ts`: the calls of the two apps arrive there, and it hands payments to the Payment Orchestrator. **Show all** at the bottom brings the others back. Double-click `controller.ts` to read it in the browser.

Every system that the bank runs opens like this, down to its code. Stop 40 goes into two others.

The symbol on each box (service, database, queue, cache, storage, cloud) comes from its type, which you can change from the bar above a selected box.

### 3. Read an object like an engineer

Go back to the containers diagram and click **Payments Service**. Its panel has three tabs: **Connections** lists each neighbour once, and **Appears in** the diagrams, flows and decisions that point at it. Scroll the **Details** tab:

- **Technology**: TypeScript, Node.js, shown as tags.
- **Owner** and **links**: the team, plus a runbook, a dashboard and the repository.
- **Details**: tables for the endpoints, service level objectives and deployment settings. Click **Payment Events**, **Session Cache** and **Monitoring Platform** for more tables (topic settings, event types, cache settings, alert rules).
- **Characteristics**: ratings from 1 to 5 for availability, scalability and so on, what the part has and what it needs. The _driving_ ones are what this part must be good at. See stop 29.
- **Cost**: monthly cost lines. Systems and containers add up everything inside them.
- **Coupling**: how many parts depend on it (here 2), how many it depends on (5), and its instability, a figure from 0 to 1 (0.71). See stop 27.
- **Notes, tradeoffs, usage, sensitive**: why it was built this way, who uses it and how often, and what data needs protecting.

Click a line too, for example **Fraud Check Client → Fraud Detection System** on the Payments Service diagram. Lines carry notes and sensitivity labels as well.

Then double-click **Payments Service** to see its components, and click **Payments Controller**. Its **Key code** section holds what is pinned as the place to start reading: `controller.ts` and its `payments` router, with a note. dP checks each pin against the code, and the chip opens the file at the line; a pin whose name is gone shows a warning here and in `dp check`, and when its file is gone the panel says that it could not check. Type `sessionUser` under **Find a name in this element's code** and press **Search**: the lines that hold it are listed, and **Pin** keeps one. Press **Suggest files**: dP lists files it thinks may matter, such as the longest one, and **Pin file** keeps one.

### 4. Play a flow

Flows tell a story over the relationships in the model, one step at a time.

1. Open the **Flows** menu (top left, below the breadcrumb) and pick **Make a payment**.
2. Step through with **Next**. Each step highlights one line and shows who sends what to whom. Many steps include example data: the HTTP request, the Redis command, the MQ message, the Kafka record.
3. Notice the replies (balance, fraud score, mainframe reference) travelling back along the same lines.
4. Then play **Payment confirmation**: what happens after the payment, from the event on the topic to a push notification on the customer's phone.

### 5. Colour the diagram: overlays

The dock at the bottom left colours boxes by one property at a time. Try these on the containers diagram:

| Overlay                     | Try                                                   | What it tells you                                                                         |
| --------------------------- | ----------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| **Tags → Tier**             | Pick Tier, then click **Tier 1** and choose **Focus** | Which parts must never go down                                                            |
| **Tags → Hosting**          | Pick Hosting                                          | What runs in the cloud, on premises or at a third party                                   |
| **Tags → Risk / Lifecycle** | Pick Lifecycle                                        | What is planned, live or deprecated (look at the E-mail Component inside API Application) |
| **Characteristics**         | Pick Availability                                     | Where availability is weak (**Gap** colours by what is missing, stop 29)                  |
| **Cost**                    | Monthly cost                                          | Where the money goes; the Fraud Detection System's licence and the mainframe stand out    |
| **Technology**              | By technology                                         | Which parts share a technology                                                            |
| **Findings**                | By severity                                           | Where dP found something that needs a look (here only small hints: see stop 26)           |
| **Coupling**                | Depends on it                                         | Which parts many others lean on (see stop 27)                                             |

**Focus** dims everything else; **Hide** removes the boxes with that value. Remove the filter to see everything again.

Press **Key**, at the bottom left too. It says what the boxes, symbols, lines and marks of this diagram mean. The dashed lines of stop 1 are there, as "Stands for relationships of parts inside the boxes", and while **Tier** is on each tier has a row.

Take the diagram with you: press the arrow **Download** in the toolbar at the top right, then **SVG**, and open `containers-internet-banking-system.svg` in your browser. Above the diagram stands "Container diagram of Internet Banking System", with the C4 level and today's date, and below it the key, so a colleague can read it without dP. Hide a tier and download it once more: the title now says how many boxes a filter hides. Untick **Title and key** in the same menu when you want the diagram alone.

### 6. Switch lenses

A lens is a set of defaults for one audience: which levels it starts on, which overlay is on, which panel sections and tag groups show. Use the lens switcher (top right):

- **Architect**: everything.
- **Engineer**: containers, components and code.
- **DevOps**: context, containers and components, coloured by technology.
- **Security**: the stars of the characteristic Security, and what is sensitive.
- **Business**: the landscape and the systems, coloured by cost, no technology.
- **Security review**: Risk overlay; the panel shows sensitive data and tradeoffs, and leaves out cost, usage and code.
- **Product owner**: landscape to containers, Lifecycle overlay, no technology on the boxes.
- **Operations**: Tier overlay; details (SLOs, alerts, runbooks) and usage.
- **Finance**: cost overlay; cost, usage and notes in the panel, no technology on the boxes.

The first five come with dP; the other four belong to this demo. In every lens, the list of diagrams at the left also has the two lines of stop 7 that you can open, marked ⇢. A lens is not access control: it only chooses what shows, and anyone can switch to another lens to see the rest. What a role cannot see is set elsewhere (stop 34).

### 7. Look inside a connector

Some lines are more than one hop. Double-click the thick purple line **Event Stream → Data Warehouse** (on the Analytics Platform containers diagram) to see its stages: consume, mask personal data, load. Each stage links to the component that does the work. A single click on the line shows a sample of the data at every stage: notice that **Mask PII** is marked as removing `email` and `user_id` and adding `user_ref`. The line **Mainframe Banking System → Statement Store** is another, with ten stages from fetching the batch file to uploading the encrypted statement.

### 8. Backtrack a problem to its cause

The statement pipeline has a known issue, written in the notes of its relationship: the printed closing balance is a cent off for foreign-currency accounts. Open the connector **Mainframe Banking System → Statement Store** (double-click the line on the Internet Banking System containers diagram, or pick it under C3 in the sidebar) and click **↶ backtrack** next to stage 8, **Render PDF statements**.

- The box at the top lists what changed in the last 7 days: **5. Convert currency** and **7. Apply fees and interest**. Both are marked in the list of steps.
- The table follows `closingBalance` back through the steps: it appears at stage 6 and changes at stage 7. Click a field name above the table to follow another one.
- Click step **5**. Its sample shows `amount` added as `-42.27`: the converted amount is already rounded to cents. Under Code, `convert_currency.ts` is shown whole, with the commit from two days ago ("round each converted amount to cents") below it. **Changed** stands beside the lines of that commit, and **Pinned** beside `convert` and `roundCents`: the **Currency Converter**, the component behind this stage, pins them as its key code. **Next** goes from one highlight to the next. Press **Unpin convert** and its highlight goes, and so does its note. Press Ctrl+Z (Cmd+Z on a Mac) to get both back. **Pin convert as key code** also pins it again, but without the note.
- Click step **7**. Its model history says the stage was added six days ago. It changes the balance on purpose (fees and interest), so step 5 is the better suspect: rounding each line before adding them up loses fractions of a cent.

Backtrack also works from a flow step (the **Backtrack from this step** button in the flow panel) and from any stage panel.

### 9. See a run on the diagram

**A sample trace.** Click **Test** in the toolbar to turn on System Testing mode. In the trace list above the canvas, pick the sample trace (`traces/sample.jsonl`, one made-up request). The lines it used are marked as watched, and the exchange-rate lookup shows as not in the model, because the model does not have that service.

**Pause a real call.** A flow is the plan; System Testing is the run. This needs the demo system (see "Start the demo"), and no other flag.

1. Open `http://127.0.0.1:4200/` in a second tab. It is a small banking page with made-up data.
2. In dP, with **Test** on, open the **Payments Service** diagram. Select the line from the **Fraud Check Client** to the **Fraud Detection System**, and press **Open intercept point**. The first time, dP says once what it opened.
3. Turn on **Breakpoint** for that line.
4. On the demo page, press **Pay**. The call pauses on the line in dP.
5. In the paused call, change `amount` to `9000` and press **Continue**. The page shows the payment came back held for review (status 202), where the normal answer is accepted (201).
6. Open that call in the run log. **What people did** says why it paused ("Paused by a breakpoint") and that it was changed. The demo has no sign-in, so there are no names; with sign-in on it says who. A call that a breakpoint should have paused, and did not, has a note that says why.
7. Press **Send this call to BMO**. The call's line and the call go into BMO's preview, masked by field name (the account number `toIban` shows as •••). A value under an ordinary name is not hidden, so read the prompt. With no LLM connected, BMO says so and lists the ways to connect one. If you choose your own agent, dP writes the prompt into `architecture/import/handoff/bmo/` for your agent, and removes it when you read the answer.

In the demo the services follow open points by themselves: each one asks dP where to send its call, so opening a point takes effect at once. In your own system you set the calling service's base URL to the port dP shows. Only HTTP calls pass through a point, so only they can be paused: the line from the Payment Orchestrator to the Mainframe is a message queue in the model, and its step shows as not live when you play **Make a payment** with **Test** on.

To try a live pause on a service of your own: set its **Address it runs at**, open an intercept point on one of its lines, and point the calling service's base URL at the port dP shows. Then set a breakpoint and watch the call pause on the diagram (see [System Testing mode](../docs/user-guide.md#system-testing-mode)).

### 10. Find anything

Press **Ctrl/Cmd+K**. Before you type, the list shows the two diagrams that the bank has pinned (stop 39). Now try some words. What the model says shows at once, the rest a moment later:

- `redis` finds the **Session Cache**, although its name does not say Redis, the three parts inside it, and the lines to them. Below them are the decision to keep sessions there and the two files that name it.
- `runbook` is in no name and no description. It finds a note, a sticky note, a line of code and the runbook itself, which is a file attached to the model.
- `gateway` finds two boxes with that name, and also a decision, a question that Sam asked in a comment, and a reference note.

Use the arrow keys and Enter to open a row, or Escape to close the search. Press **?** for help; **Keys** in it lists every keyboard shortcut.

To find a name in the code, type `/where convert` in the BMO chat, or run `dp find convert --code` in the demo folder. Both list the files that hold `convert`, with the lines, and no LLM is used. The search reads only the files BMO may read, and a value that looks secret shows as •••. To look for words instead of a name, type `/find fraud score`: after what the model says about it, **In files** lists the parts of the code that fit best.

To select several boxes, Shift+click or Ctrl/Cmd+click them, or Shift+drag over empty canvas. Then drag them, use the arrow keys, or press Delete to remove them together.

### 11. Plan a change in a draft

Real architecture changes are planned before they are built. A draft is a copy of the model you can change freely; the main model stays as it is until you apply the draft.

The demo already has one: under **Drafts**, open _Tell customers when a payment is held_ (its author is "Demo"). It adds a container (**Held Payment Notifier**), changes the **Payments Service** description and two of its ratings (stop 29), adds a line between them, proposes a decision (0015) and plans one edit of the code: the message about a payment's outcome drops a field (stop 35). It also marks the **E-mail Component** as **Deprecated**, as step 4 below does with another part. In the draft strip, switch between **Since it started** (only what the draft changes) and **Against main now** (also what main has changed since). Then try the steps below on a draft of your own.

1. In the sidebar, under **Drafts**, click **+ New draft**. Title it _Open banking API_ and describe it: _Let licensed third parties read account balances with the customer's consent._
2. On the containers diagram, press **Add** (left of the canvas), drag a **Service / API** from the list and name it _Open Banking API_. Connect it to **API Application** by dragging from one of its dots onto that box.
3. Drag from one of Open Banking API's dots to an empty part of the canvas and pick **Software system**. Name it _Third-party Provider_ and tick **External (outside our organisation)** in its panel. (On a containers diagram, a new person or system always comes with a line, because the diagram only shows outside things that connect to something inside.)
4. Change something that already exists, such as the **Session Cache** description, and delete something, such as the deprecated **E-mail Component** inside API Application. Then say that something is going away without deleting it: on the containers diagram, tick **Deprecated** on the Details tab of **Statement Store**. It gets a mark, your new boxes are marked **Future**, and **Apply** would offer a follow-up for the marked one.
5. In a draft, **Changes** in the dock is on already: added, changed and removed objects are coloured. Removed ones stay as faded ghosts. The change list shows each field before and after.
6. In the draft strip, open **Coding plan…** to see the work the draft implies for the code.
7. **Apply** merges a draft into the main model as one step you can undo; **Discard** throws it away. Press **Discard** here and confirm: later stops count the demo's parts as they were. Stop 32 applies a draft, and shows what happens when the main model changed meanwhile.

### 12. Compare with git

`dp serve --demo` made the demo folder a git repository already, so you can see what changed between commits. First save what you have now as a commit (`git init` does no harm here; it makes a repository if dP could not):

```bash
git init && git add -A && git commit -m "Demo as installed"
```

If git says there is nothing to commit, that is fine: go on.

Make a few edits in the app, then under **Drafts → Git** pick your branch and press **Compare** (with **Other…** a field then asks for any branch, tag or commit). The same colours show what changed since the commit. **Open** shows that version read-only.

On the command line:

```bash
dp check                 # model problems (exit code 1 if any)
dp diff --base HEAD      # what changed since the commit, as Markdown for a pull request
```

When you are done, press **Stop comparing** at the top, then Ctrl+Z (Cmd+Z on a Mac) once for each of your edits: later stops count on the demo as it was.

### 13. Try the roles

Sign-in is off by default. Turn it on to see what each role can do. Leave dP running, and run this in a second terminal, in the demo folder:

```bash
dp users init            # creates architect, engineer and viewer, and prints their passwords once
```

Reload the page and sign in as **engineer**: you can read everything and make drafts, but you cannot change the main model or apply a draft. An engineer changes and discards only the drafts they started. The sample draft belongs to "Demo", so for an engineer it is read-only; start a draft of your own to change one. An **architect** changes any draft. Sign in as **viewer**: you can read everything, comment, attach files to comments and ask BMO, but you cannot change the model.

Turn sign-in off again before you go on, because later stops need it off: stop dP with Ctrl+C, delete the file `.dp/users.json` in the demo folder, and start dP again.

### 14. Import code

The demo's example code has a Compose file, a Dockerfile, two build files and a sample configuration, so a scan has something to find.

**Start a model from code.** The demo has a model already, so do this in a new folder beside it. Leave the demo running, and run this in the demo folder:

```bash
dp serve ../bank-from-code --code-root sample_code --port 8766
```

1. The empty landscape asks "How do you want to start?". Press **From existing code, without an LLM**, then **Scan the code**. dP reads the files in `sample_code/` and sends nothing.
2. **About the system.** Give it a name and one sentence, then for "Who uses it?" press 1 and tick **Customers or the public** and **Staff or admins**. For the rest press **I don't know**, or the key 0. The page counts the questions ("Question 3 of 12"), and the keys 1 to 4 pick an answer.
3. **People and systems.** dP found Sentry, Stripe and Twilio in the build files, and a setting called `FRAUD_SCORING_URL`. "What dP saw" names the file and the line. Say what each one is, and whether the packages that dP does not know talk to a service outside. Then come questions about what no code shows, such as who else calls the system, and one page about what passes between your system and each of the others.
4. Press **Build the draft**, then **Open the draft**. Your system, its people and the systems around it are drawn. In the review, what you answered is accepted already. What rests only on a word or two of yours, such as a person called "Customer" who does "Pay bills", says "You accepted this; dP could not check it". **Apply** it.
5. Press **Go on with the containers (C2)**. dP asks about the two programs, the database, the cache and the message broker of the Compose file, and which of them talk to each other. Stop when you have seen enough: your answers stay in `bank-from-code/architecture/import/interview.json`.
6. **With BMO**, if you have a coding agent or a chat app. On a question of **Containers**, press the link **Ask BMO about this level**, then the button of that name. With no LLM connected dP offers to write the prompt: for a chat app tick **I use a chat app that cannot open files**. Press **Write the prompt**, give it to your app, paste its reply and press **Add it to the questions**. The questions now say "BMO suggests …" beside dP's own text. **Use this** fills it in, and nothing is saved until you answer. What only BMO found is on the last page of the part, and BMO's own questions are the last part. dP sends nothing itself; what your app gets is the demo's made-up code and your answers.

**The manual steps.** Back in the demo, press **Import code** (the code symbol) in the toolbar that also has **Decisions**, and open **Advanced: the scan, the readiness report and the manual steps**.

1. **Run scan.** It reads only files, never BMO. You see how many facts it found at each level (C1 context, C2 containers, C3 components, C4 code), the limits it hit, the files it could not parse, and what it cannot see. The table below shows what is decided and, in words, what is left, with the rules behind the advice to go one level at a time.
2. **About this system.** Fill in a name and a purpose; a mistake is shown at its field.
3. **Bring in a level.** Under **Paste an import file**, press **Try the example**, then **Check**, then **Create draft**. The draft report says what was created, updated, kept as you had it, or not in the import. **Open the draft**.
4. **Review import** (in the diagram's side panel while a draft is open). Items are _verified_, _partly verified_ or _unverified_, worked out from the files, never from what BMO says about itself. **Accept all verified** takes the first two groups; the _Low confidence_ items need one decision each: here the box **Card Vault** and the line into it. Accept the box, reject the line, and note something for BMO. The next import prompt holds your note for as long as this draft is there. (Rejecting a box rejects its lines too.)
5. **Apply.** The accepted items go into the main model. Items you have not decided stay in the draft: decide them later and apply again. When every item is decided, as here, the draft is gone after you apply it.

The tab **Use your own coding agent** writes a prompt and files to `architecture/import/handoff/` for any coding agent; paste its `result.json` back, or press **Read result.json**. Everything an import makes is a draft first.

### 15. BMO

BMO is the assistant. It is on by default. Handoff works without an LLM: BMO writes the prompt and you run it yourself. To have dP send the prompt directly, an architect connects an LLM in the **BMO** section of **Credentials** (_direct_: dP sends the prompt and the listed file excerpts to the provider you choose, with a key stored on that page). Before anything is sent, a sheet shows where it goes, which files and how many bytes, how many values were hidden, an estimate of size and cost, and the full prompt. You press **Send to BMO**, or cancel.

- **BMO** menu on the diagram: **Explain this diagram**, **Challenge this diagram** (**Add as a question** puts the answer in the comments of that diagram) and, inside a draft, **Propose decision**, which writes a proposed decision into the draft. **Review this diagram…** is stop 30, and **Ask BMO…** opens the chat. A longer talk, in which BMO asks the questions, is stop 37.
- **A question that names no object.** In the chat, ask "Where is the fraud score checked, and what happens when it is too high?". With no LLM connected, dP answers with a search. To see what BMO would get, press **Connect an LLM**, choose **Use my own agent or chat app**, and ask once more. dP searches the sample code for the words of the question. In the preview, open the line that counts the file excerpts: it lists the files that fit best, such as `sample_code/payments/fraud-client.ts` and `sample_code/fraud/scoring/hold.py`, each marked "found by search" with the words that found it.
- **Explain** in an object's or connection's panel; **Use as description** copies the text into the description field.
- **Summary for a pull request** in the apply dialog.
- **Propose with BMO** in a component's **Key code** section: BMO proposes main files and names, and dP checks every row against the code that was sent. Only a checked row has **Pin**; a row whose file, lines or name do not hold says why.
- **Ask BMO** under **From a description** on the Import code page (under **Advanced**) makes a draft from a few paragraphs; **Suggest labels** proposes better labels for connections that have no label or only say "Uses". The demo has none: **Write the prompt**, under **Use your own coding agent instead**, says so.

- **Cited answers** (needs an LLM connected for direct runs; the demo has none). Explain the **Payment Orchestrator**. The sheet names the template (`explain-object@6`) and what the context pack holds and leaves out. The answer is a list of statements; each has chips that go to an object or to the file `sample_code/payments/orchestrator.ts` at the cited lines. The header reads "BMO · provider/model · N of M statements cited · not checked by a person". A statement about the system with no valid citation is held back under "N claims without a valid citation"; a general remark is marked "general". `docs/determinism.md` explains what dP computes and what BMO proposes.

The sheet shows the size of the prompt. With no context window set it says "limit not set"; type one under **Context window (tokens)** in the BMO settings and the size is shown against it.

`dp bmo eval --canned` scores BMO's shipped answers for the cases in `bmo-eval/`, with no network call. The cases run on an earlier, smaller copy of this bank, which stays as it is so that scores can be compared. `dp bmo eval --preview` then `--yes-send HASH` runs the same cases with your own LLM.

When no LLM is connected, a run says "This needs an LLM: connect one", and when your role is not allowed to run BMO, these buttons still open a short note that says why.

#### BMO without a key

A first visit needs no key to see what BMO does. While no route is chosen, every BMO button opens a card with the ways to connect one, and the home page has a line "BMO has no LLM yet: **Connect**" that opens it too. Try it with the example in `bmo-example/`, which is beside this file: in the repository, and in the installed package (`$(npm root -g)/designperspectives/demo/`), not in the folder that `dp init --demo` makes.

1. Open the **Session Cache** (container diagram of the Internet Banking System) and press **Explain** in its panel. Choose **Use my own agent or chat app** (dP asks only while no other way is chosen), then **Write the files**.
2. Open **or paste the answer here**, paste the whole of `bmo-example/reply.json` and press **Read the answer**. Or copy `reply.json` to `architecture/import/handoff/bmo/result.json` and press **Read the answer**.
3. dP checks that the files were written for this exact prompt (the hash), that the reply has the right format, and every citation. The statements are shown with chips that lead to the objects, the decision and the note they cite; nothing is stored.

`bmo-example/prompt.md` is the prompt dP writes for that step in the **Architect** lens, so you can read what a model would be given. (In another lens one block differs; the example answer is accepted all the same.) `npm run make-demo` writes the folder again, so the hash always matches the shipped demo.

### 16. Credentials

Credentials are the keys dP uses to reach other services, such as the Claude API that BMO can call. Open the home page: press **Home**, with a small house, at the top of the side bar on the left. Then press **Credentials** in the side bar (the gear icon).

1. Press **Add a credential**. Name it `claude-demo` and keep the provider **Claude API**, which is the default. Type the value `sk-ant-demo-not-a-real-key`. It is a fake key, so nothing will accept it.
2. The list shows the name, provider, scopes, the date saved, and "last used" and "last tested". The value is never shown again, and there is no hint of its end.
3. Open `.dp/credentials.json` in the demo folder: it holds the sealed value, not the key. The key is a separate file, `credentials.key`, in `~/.config/dp/` (or `$XDG_CONFIG_HOME/dp/`), outside the demo folder. dP creates it on the first save.
4. Press **Test**. The answer is **refused** when you are online (the provider rejects the fake key) or **can't reach** when you are offline. Either way the test makes one free request for the model list and nothing else: no cost.

### 17. People and permissions

The demo ships no accounts or passwords. To try the page, work in a copy of the demo folder: run `dp users init` there (it prints a password for each of architect, engineer and viewer, once), then `dp serve` and sign in as **architect**.

1. Open **People and permissions** from your name at the top right, or from the side bar of the home page.
2. On the **People** tab, each person has a role in the project (a single project has one column). Press **What can viewer do here?** to see a plain list of what a Viewer can do. A role change shows its effect in words before you send it.
3. Open the **Roles** tab. Look at the three presets: Architect, Engineer and Viewer hold the rights the fixed roles of 0.6.0 had, and the Architect also holds `commit` and `push`. The last row, **Tags the role cannot see**, is stop 34. Tick one permission for Viewer and press **Save**: a box lists the change in words (who gains what) and nothing is sent until you confirm. You can cancel.
4. Try to make the architect a **Viewer**, a role that cannot manage people: the page refuses and says why, because every project keeps at least one person who can manage it.
5. In your name's menu, **What can I do here?** lists your own role and permissions.

### 18. Remove a project from a hub

Work in a new folder for this stop, so nothing you already keep is touched.

1. Run `dp serve --hub HUB` where `HUB` is a folder that does not exist yet. The new hub starts with the shared catalog and the **Demo bank** project. Open the home page.
2. Point at the **Demo bank** card and press the bin symbol (**Remove…**) that shows. Choose **Remove from this hub**. The project leaves the hub; its files stay: look at the folder.
3. Add it back: **New project**, then **Demo bank**, with `demo`, the folder it had, as its folder and ID. The folder still holds a model, so the dialog asks before it uses that model. Once you add it back, dP no longer counts the folder as its own.
4. Press **New project** and read the seven ways to start: from existing code or by hand, each with or without an LLM, the demo, a model that is already in a folder, and a copy. Choose **A copy of another project**, pick the demo project and name the copy. It gets the model, its decision records and the files attached to the model, but not the roles, comments, drafts, checklist, reference notes, acknowledged findings, code or git history.
5. Back on the **Demo bank** card, press **Remove…** again and choose **Also delete the files…**. The dialog lists every path before anything goes. Only `architecture/` and `.dp/` are deleted; the folder and any other files stay. To see a whole folder go instead, do the same on the card of the copy: dP made that folder, so it deletes all of it.
6. Give a project its own history and code. Outside any git repository, press **New project**, name it (in **Folder and ID** a letter such as ü becomes "-"; you can type another ID), keep **By hand**, tick **Give this project its own history** and create it: **History** offers its first commit. Back on the home page, press **Settings…** on its card. **Code folder** takes another folder, such as `../my-code` beside `HUB`; before you save, the dialog lists what the change does.

### 19. Export a read-only snapshot

Work in a new folder for this stop. The demo folder itself is not a project, so first make one from it. Step 2 is the app, the steps after it are the same in a terminal.

1. Run `dp init --demo bank-export`. It creates `bank-export/architecture/` with the demo model.
2. Run `dp serve bank-export`. Above the canvas open **Download** and choose **Export the project as a page…**. Under **Put in as well** tick **The attached files themselves**, and press **Make the page**. Nothing leaves yet: you read first what you would pass on. **One text may be a secret** is at the top, because the runbook of **Payments Service** has a made-up key in it, and **Download** waits for you. This key is invented, so tick **Leave it in, it is no secret**. Read **Check before you share it**, which lists what usually stays in a team, such as costs and addresses, and press **Download**. Double-click the file that your browser saved: it opens with no dP and no network. Open the containers of **Internet Banking System**, select **Payments Service**, open **Details** at the right and press the runbook. It has the key in it as it is: an export masks nothing.
3. Now in a terminal. Run `dp export html bank-export --out bank-site`, without `--yes`. The report prints what the export would hold: the counts, what commonly should not leave the team (such as acknowledged findings, comment authors, costs, sensitive data and its owners, run addresses, links, owners, local paths and attached files), what was left out and the content hash. Nothing is written.
4. Run the same command with `--yes`. The folder `bank-site/` is written. Double-click `bank-site/index.html` to open it from disk: the diagrams and panels read as in dP, the banner says it is a read-only snapshot, and no control writes. The code diagrams are empty, because code files are not part of a snapshot. **Key** and **Download** work here as in stop 5, and the title of a picture says that it comes from a snapshot.
5. Run it again with `--without costs --yes` to a new folder, and compare the report with the first one. Run it with `--model ref:HEAD` to export the last commit, with the commit's date (`dp init --demo` made `bank-export` a git repository).
6. Make one file, to send by mail: `dp export html bank-export --single-file --out bank.html --yes`. The report gives the size (5.7 MB) and the SHA-256 of the file. Double-click `bank.html`: it shows the same as the folder. The app makes this same file, byte for byte, when you choose the same there. That includes the day: the app starts with today, so empty **Day the page shows** there, or give the command `--date` with today's day.
7. These exports list the two attached files of the demo by name only. Ask for the files too: `dp export html bank-export --with attachments --out bank-files --yes`. dP refuses, because of the made-up key in the runbook:

   ```text
   Secret-looking values
     - attachment:ed1f7739364f: the attached file payments-runbook.md looks like it holds a secret value (a password, key, token or connection string)
     The export is refused: change that field, or name each one with --allow-secret-looking FIELD to export it as it is.
     An attached file is changed by attaching a new one in its place. Without --with attachments none is in the export.
   ```

   What was a tick in the app is a name here: `dp export html bank-export --with attachments --allow-secret-looking attachment:ed1f7739364f --out bank-files --yes`. In `bank-files/index.html` the runbook of **Payments Service** opens, as in the file from the app.

The export is one project in one version, never a draft. It holds no `.dp/` data, no credentials and no sign-in data. The [user guide](../docs/user-guide.md#static-export) has the rest: what goes in, exports for one role, and publishing from CI.

### 20. Sticky notes, comments and the Notes page

1. On the landscape, double-click **Internet Banking System**: its containers diagram opens. The sticky note stuck to **API Application** is about its rate limits. Drag **API Application** to a new place: the sticky moves with it.
2. The landscape has a free sticky note on the empty canvas. It stays where it is, whatever you move.
3. On the containers diagram again, to the left of **Mobile App** and a little above it, a question note asks how the app should call the **API Application**. Click it to read the thread; a small sketch is attached to it.
4. Press the **Notes** button in the toolbar. The page lists the notes of objects by kind, and the sticky notes by diagram. Type _rate_ in the search box, then click the name in a row to open the diagram on its sticky.
5. Optional, in a draft: delete **API Application**. Its sticky is not deleted; it stays where it was, and the change list shows it under **Sticky notes**, as "changed: position, stuck to".

### 21. Ask dP about itself

No LLM is needed for any of these.

1. Open the help card and type `undo an apply` in its search box. The sections of dP's own docs that match are listed; pick one to read it.
2. In a terminal, run `dp help undo an apply` in the demo folder. The same sections print, best first. Exit code 0 means something matched.
3. Run `dp context api-application`. It prints the pack BMO would read to explain that container: its fields, relationships, decisions, notes and sticky notes. No system text is printed, and nothing is sent.
4. Run `dp context payments-service`. Its attached-files block lists `payments-runbook.md`, the file attached to that container, and shows its lines. The made-up sandbox token in it is shown as •••: BMO masks values that look secret before anything is sent.
5. In the BMO settings, turn **Use an LLM** off and press **Save**. Type `API` in the BMO chat: plain words run as a search, and BMO says "Searched; no LLM is on." (`find API` runs the same search as a command). Nothing is written to `architecture/import/handoff/`. Turn the switch on again and press **Save**: later stops need it.

### 22. Reference notes and a decision with links

1. Press **Reference notes** in the toolbar. The demo has the starter notes: patterns and anti-patterns such as _Entity Trap_ and _Distributed Monolith_. Pick one to read it, or type in the search box to narrow the list. A note you add is a Markdown file in `architecture/reference/`.
2. Press **Decisions** and open _Mask personal data before it leaves the bank's own systems_. Its **Links** section has a web page (the regulation's text), a file in the example code with its lines (press it to read `sample_code/pipeline/mask_pii.py` in dP), and a file on someone's own computer (`~/specs/data-masking-review.pdf`): dP keeps only that path, never the file, and **Copy path** copies it. Where dP runs on your own computer, the local link also has **Open**, which opens the file in its default app; this demo path does not exist on your computer, so dP says there is no file there. Reference a file of your own to try it. Its **Compliance** section says how the rule is checked, and **Assumptions** shows the checklist item it rests on.
3. In the export of stop 19, the reference notes and the links are in the snapshot. Add `--without library` to leave the notes out, or `--without local-paths` to keep only the file name of the local link.

### 23. Data access, conditions and variants

1. Press **Data access** in the toolbar. On the **People** tab, find **Personal Banking Customer**. Its letters are greyed: the customer has no letters on lines of its own, and reaches them through the Single-Page Application or the Mobile App. Press a cell to see the path behind each letter (one path is shown, also where there are more).
2. Switch to the **Containers** tab and find **API Application**. Its Security Component's line to **Database** has `access_log` as an old write, so that cell shows "old write": a legacy write, not yet narrowed. Press the cell, then **Show on the diagram**, and in the panel of the line press **Keep C, U and D**. Back on the Data access page, under **Containers**, the cell shows CUD without the marker, because the letters have now been confirmed. Press Ctrl+Z (Cmd+Z on a Mac) to take this back.
3. Back on the Data access page, press **Download CSV** and open the file in a spreadsheet. It has one row for each row and data item, with the letters, the reach and the legacy write in their own columns.
4. Open the **Payments Service** component diagram. The line from **Payment Orchestrator** to **Fraud Check Client** has a chip under its label, `instant-low-value = off`; hover it for the full text, "always on for payments of £30 or more". In the diagram panel, set **Show lines** to **Lines with a condition**, then to **Lines without a condition**, then back to **All lines**. A note on the canvas says how many lines the filter hides.
5. Open the flows menu. **Make a payment** is one group with two variants: A is the usual path; B is the same payment under £30 to a saved payee, which skips the fraud score. Open variant A, go to step 3, then press the tab for variant B: the step stays 3. Press **Compare with** and choose A: B only leaves steps out, so none of its steps is marked, and the card says variant A has 3 steps this one does not. Go back to the tab for A and compare it with B: steps 8 to 10, the fraud check, are marked "Only in this variant".
6. Try a check. On the Security Component's line to **Database**, tick **D** on `logins`, which is sensitive data, then run `dp check` in the demo folder. The check warns that the sensitive data can be deleted, and names the person and the path that reach it. Untick **D** again and the warning goes.

### 24. Technology on lines, owners, Used by, the CSV, Ctrl+S and recent versions

1. Open the landscape and zoom in until the lines have their labels. They show no technology: the demo turns **Technology on lines** off here. Open the diagram panel and tick **Technology on lines**; the technology appears on every line that has one in the model. Untick it to turn it off again. Other diagrams show it, because the setting is per diagram.
2. Open the sidebar's tag groups and open **Risk**, **Lifecycle**, **Tier** or **Hosting** in the settings. Each has a short description. Hover a group's name in the sidebar to read it as a tooltip.
3. Open the **API Application** components diagram and select **Security Component**. It has no owner of its own, so the Owner field shows "Digital Channels team" as a placeholder, with "Inherited from API Application". Press the link to select API Application. Nothing is stored: type an owner in the field and the placeholder goes.
4. Select **Mainframe Banking System** and open the **Appears in** tab of its panel. Each entry opens that diagram with the system selected.
5. On the landscape, zoom in until the boxes show their descriptions. **Monitoring Platform** carries a "Used by 3" badge. **Mainframe Banking System** has more badges than fit, so its "Used by 8" is behind the "+" with a number: point at that to read it. Then select Mainframe Banking System: the **Connections** tab of its panel lists the eight users in a "Used by 8" line at its top. Parts inside a system count one by one.
6. Open the Download menu and press **Elements as CSV**, then open `elements.csv` in a spreadsheet. In a terminal, run `dp export csv` in the demo folder: the same rows print to standard output. Add `--out elements.csv` to write a file instead.
7. Click a field in the panel, change the text and press Ctrl+S (Cmd+S on a Mac) without leaving the field: it is saved, and the browser's Save dialog does not open. Click an empty place of the diagram and press Ctrl+S: dP says "Everything is saved; nothing to do". Press Ctrl+Z (Cmd+Z) to take your change back.
8. Under **Drafts** in the side bar, press **Open** beside **Git**: dP shows the last commit, read-only. Press **Back to main**. At the top of **Drafts**, the list **Recent** now starts with the version you opened.
9. In the demo hub (`dp init --hub --demo HUB`, then `dp serve --hub HUB`), open the **Payments** project and select the linked copy **Identity Provider**. Press **Open in catalog**: the Catalog page opens on that entry, and its usage chips name the projects that have a copy.

### 25. Since you looked

The demo has three comment threads. One is the question on the containers diagram (stop 20). The other two are new: a question on **E-mail System** with two replies, and an idea on the ATM's line to **Mainframe Banking System** that is already resolved.

1. Open the bell in the top bar. The **Since you looked** section lists what is new to you: the three threads, and any decision that needs a look. Each thread's row says who wrote, and how long ago dP first saw it on this computer (in a new demo: "just now"). Rows marked **New** came since you last opened the bell; opening it marks them seen, and the count on the bell goes.
2. Press a thread's row: the thread opens on its object. The row stays in the list until you take it off. Press **×** beside a row to dismiss it, or **Clear** to take every row off. A thread comes back only when someone writes in it again.
3. Go to the home page. A project card shows an **N new** pill while that project has something you have not seen. Open the project's bell and the pill goes.
4. In a terminal, in the demo folder, run `dp check`. Besides the model checks it prints a line like `Comments: 2 open threads, 1 resolved.` It is information only and never fails the check.
5. Use the folder `dp serve --demo` made: it already has the demo's git history. Run `dp diff --base HEAD~1` (`HEAD~2` if you committed in stop 12, and so on). One line is ``Comments: 2 new threads, 3 new replies since `HEAD~1` (…).`` The model itself did not change in that commit; only the comments did.

### 26. Findings, and "seen, and here is why it is fine"

dP checks the model, the code paths, the decisions and the stored files, and lists what needs a look. Which checks run is up to the team. The demo's team runs **C4 basics**, which is on in every project, and **Structure**. dP finds two things that someone has already answered, and three small hints. The counts below are those of a fresh demo: if you applied the import of stop 14 or scanned the code, start with a new folder (`dp init --demo DIR`).

1. Press **Findings** in the toolbar. Under **Acknowledged** are two findings. A suggestion about **Mainframe Banking System**: many parts depend on it, so when it is down, all of them may be. A warning about **Internet Banking System**: it is in a loop of four systems that depend on each other. Each finding names the parts, says what to do about it, and shows who said it is fine, when and why. Press a system's name to see it on its diagram.
2. Under **Suggestions** are three containers with no decision behind them. A suggestion is a hint: it is not in the count of the Findings button, and it never fails a build.
3. Press **Clear** on the one about the mainframe and confirm. The finding is open again. Go back to the diagram, open **Findings** in the dock and choose **By severity**: the mainframe is marked. Press Ctrl+Z (Cmd+Z on a Mac) and the acknowledgement is back.
4. Break a rule. Open the containers of **Internet Banking System** and drag a line from **Single-Page Application** to **Database**. The Findings button now shows 1: a front end goes straight to a database. What runs with the user cannot keep a password, so it belongs behind the **API Application**. Nothing stopped you: a rule never stops a save. Two more warnings ask for a label and a technology on your new line; they are empty fields and not in the number.
5. On the page, press **Acknowledge** on the front end warning and say why it is fine: the number goes. Now delete the line: the finding is gone, and the acknowledgement with it, because it was stored on that line.
6. Do it in a draft (stop 11) instead: the change list has a group **Acknowledgements** with your reason, so a finding is never silenced without others seeing it.
7. Choose what dP checks. Press **Rules** on the Findings page. The presets are at the top: **Data**, **Microservices**, **Event-driven** and **Security basics** are off. Switch one on and see what it finds here. Under **Structure**, the rule about layers is off, because this team has no tag group for layers, and the rule about names has a list of its own, because the example's framework calls its classes controllers. Press Ctrl+Z to go back.
8. In a terminal, in the demo folder, run `dp check`. It says which rule this project switched off, and the last line is `OK (2 acknowledged)`. An acknowledged warning is not printed and does not fail `dp check --strict`. Run `dp check --preset security-basics` to try a preset for this one run.

The page ends with **Not checked**: the demo's code was never scanned, so dP does not know which files no component maps. An empty list says that nothing was found, not that nothing is wrong.

### 27. Metrics: what leans on what

1. Press **Metrics** in the toolbar. The table has a row for each system: **Ca** (how many others depend on it), **Ce** (how many it depends on), **Instability** (Ce ÷ (Ca + Ce)) and **Cycle**. **Mainframe Banking System** has Ca 5 and Ce 2: much leans on it, and it leans on little.
2. Under **Cycles** is a loop of four: Internet Banking System, Mainframe Banking System, Payment Network and Push Notification Service. Each gets to the others over the lines. Press **Open its diagram** and follow the lines on the landscape. The customer gets messages from the bank and uses it, but no cycle runs through a person.
3. Read **How it is calculated**: each figure has its formula and an example from this model. **What dP does not compute** says which known figures are missing, and why.
4. Go back to the landscape. In the dock, open **Coupling** and choose **Depends on it**: each box says its Ca. Select **Mainframe Banking System**: its panel has a **Coupling** section with the same figures and the members of the cycle.
5. Open the draft _Tell customers when a payment is held_ (stop 11), then **Metrics** and **Containers**. **Payments Service** has Ce "6, was 5", and the new container is marked **new**.
6. In a terminal, in the demo folder, run `dp metrics --level system`. The same table prints. `--csv` gives it for a spreadsheet.
7. Run `dp scan` in the demo folder, then open the tab **From the code scan**. It shows the sample code of the two containers that the Compose file builds: files, languages and sizes. Below, it says how many source files lie in neither. Coupling shows "—", because these small samples have no folder that the scan lists as a component. Try it on a codebase of your own to see folders that import each other.

### 28. Review a design by hand

1. On the landscape, right-click **Internet Banking System** and choose **Review this design**. The form has dP's list of 12 rows ticked, and also the reference notes marked "Pre-selected for review". Press **None** beside **Reference notes**, then **Start the review**: it has 12 rows.
2. Each row names a problem to look for. Read **What dP found** beside it. The loop and the bottleneck are acknowledged (stop 26). Beside **People or systems outside can reach something they should not** dP found the parts that face the outside. That rule is off in this project, so it ran for this review only.
3. On that row, choose **Possible**, write a note such as _Ask who can reach the web pages_, and press **Save the note**.
4. Press **Turn into a comment** and **Add the comment**: it goes on Internet Banking System. Then press **Follow up** and **Add to the checklist**.
5. Press **L**. The checklist has a line for the review, "1 of 12 answered", and your follow-up as an open task. The number on the button counts the open tasks, not the rows: the demo has 7 of its own, so now it says 8. In a terminal, in the demo folder, `dp checklist` prints all of it.
6. A review further along is there too: **Payments Service**, 8 of 12 answered by Priya Shah. Open it to see verdicts with notes. One problem that Priya marked as present, a slow mainframe, has a follow-up among the tasks.

### 29. Characteristics: what a part needs, and what it has

The demo says how good some parts are and how good they need to be, as stars from 1 to 5. Steps 4 and 8 change the model; Ctrl+Z (Cmd+Z on a Mac) takes each back. The other steps only look.

1. Open the containers of **Internet Banking System**, right-click **Payments Service** and choose **Characteristics table**. Each row has **Needed** and **Current** stars, and **Details**.
2. Press **Details** on a row to read its gap. **Availability** is "0.75 short": it needs 4.75 stars and has 4. **Scalability** is "met" and its needed stars say **from the system**: the service has none of its own, so Internet Banking System's count. **Deployability** is "1 over". **Extensibility**, in the group **Qualities** at the end, is "Not rated".
3. The **Details** of **Availability** also say who last changed its stars (Ana Lima, on 2026-11-10), what it means and how it is measured. Under the table, **Vitality** has five figures about this service, each with **How it is calculated**. The words **Hint:** beside some rows come from the coupling figures (stop 27) and change no stars.
4. On **Testability**, move the pointer over the stars under **Needed**. They show the value under the pointer, and nothing is saved yet. Click where the number beside them says 4, near the right end of the fourth star. Open **Details**: the gap says "met", and your name is there now. Press Ctrl+Z (Cmd+Z) and it reads "Nothing needed" again.
5. At the top, set **Part** to **The whole model** and tick **Only gaps**. The biggest gaps come first: **Database** (Scalability) and **Mainframe Banking System** (Evolvability) are 2 short. Press **← Diagram**. In the dock open **Characteristics**, press **Gap**, then **Availability**. Each box says its gap, and **Notification Service**, 1.5 short, is the only one under **Short by up to 2**. Press **Availability** again to turn it off.
6. Under **Drafts**, open _Tell customers when a payment is held_ (stop 11). Right-click **Payments Service** and choose **Characteristics table** again. The line says "Compared with Main model when the draft was made: Fault tolerance ▲0.5, Deployability ▼0.5". **Fault tolerance** rose from 3, and decision 0015 expected it ("expected by 0015: +0.5"). **Deployability** fell from 5: no decision expected that. **Simplicity** has "expected by 0015: -0.5" but no stars, so nothing moved.
7. Press **← Diagram**. In the list of changes on the right, press **Payments Service**: **Characteristics** shows the ratings before and after in words. Press **Back to main** when you are done.
8. In a terminal, in the demo folder, run `dp check`. It says nothing about characteristics: every expected impact names a characteristic of the list, and no part has 8 driving ones. Now press **Findings**, then **Rules**, open **Not everything about a part is driving** and set **Driving characteristics, from** to 3. Run `dp check` again: it warns about **API Application** (4 driving) and **Payments Service** (3). Press Ctrl+Z (Cmd+Z) to set the rule back.

### 30. Let BMO review a part of the design

BMO can look at the same problems as a review by hand (stop 28), and dP shows its own check beside each answer. You need no LLM for this stop: `bmo-example/` holds a reply that was written by hand (stop 15 says where that folder is).

1. On the containers of **Internet Banking System**, right-click **API Application** and choose **Review this design**.
2. Press **None** beside **Reference notes**, so that only dP's list of 12 is ticked. Press **Start the review**: the rows are on the checklist, for the team.
3. Press **Ask BMO about these rows**, then **Look at the request**. The sheet shows where the prompt would go and what is in it. Your own answers and notes are not sent. Choose **Use my own agent or chat app** (dP asks only while no other way is chosen), then **Write the files**.
4. Open **or paste the answer here**, paste the whole of `bmo-example/review-reply.json` and press **Read the answer**. The sheet shows a verdict for each problem, reasons with chips that lead to what they cite, and on one row what BMO would do. Press **Close**: each row of the review now has the same under **BMO**.
5. Look at **People or systems outside can reach something they should not**. BMO says **Possible**, and dP's own check found nothing: it counts only a line that goes straight from a person or system outside to this container, and here the customers come in through the apps. On **Parts depend on each other in a loop** it is the other way round: BMO looked at the lines between the components and says **Not found**, and dP found a loop between the systems, which the team has acknowledged (stop 26). Neither word changes the other. Read both.
6. On the row about people outside, press **Use this answer**. BMO's verdict and reasons are filled in. Change the note as you like and press **Save as my answer**. It is your answer now: dP does not store that BMO proposed it.

To ask without keeping rows on the checklist, press **Ask BMO about 12 problems** on the form of step 2 instead of **Start the review**. The answer shows in the sheet, and you can add single rows to the checklist or as comments.

### 31. Is a decision followed?

A decision can name a rule of dP in its **Compliance** section. dP then says when the model breaks it. No LLM is needed.

1. Press **Decisions** and open _Let the Payments Service use the main database until it has its own_. Its **Compliance** section names the rule `data/several-writers`: no table is written by two containers. Under **Is it followed?** dP says that its checks found nothing, which does not prove that the decision is followed.
2. Break it. Press **← Diagram**, open the containers of **Internet Banking System** and drag a line from **Payments Service** to **Database**. In its panel, open **Data access** and tick **U** beside `users`.
3. Open **Decisions** again. The decision reads **Possibly violated**: two containers write `users`. The project has this rule off, so dP ran it for the decision only, and it is not on the Findings page.
4. Press Ctrl+Z (Cmd+Z on a Mac) twice to take the letter and the line back.

### 32. Bring a draft up to date, and take an apply back

While you work on a draft, others change the main model. This stop makes such a conflict, settles it, and then undoes the apply. Leave the draft _Tell customers when a payment is held_ (stop 11) as it is.

1. In the main model, open the containers of **Internet Banking System** and click **Payments Service**. Change its **Description**, for example to _Takes payments and sends them on, also at night._, and click outside the field.
2. Under **Drafts**, open _Tell customers when a payment is held_. The strip above the diagram says **main +1** (more, if you also changed other parts) and has a new button. Press **Update from main…**.
3. **Payments Service** has one row, because you and the draft both changed it. You see what each side changed. dP never blends two texts, so you choose: press **Keep the draft's**. Below, dP lists what the draft will still change in the main model. Press **Update the draft**. **main +1** is gone, and Undo would take the update back.
4. Go back to the **Main model** and change the **Owner** of **Payments Service**. Open the draft and press **Update from main…** again. This time you changed a field that the draft did not touch, so there is a third choice. Press **Keep both**, then **Update the draft**: the draft has your owner and its own description.
5. Press **Apply…**. The dialog names the code file that will be written, under **Consumers to tell** who reads what it changes (stop 35), and under **Going away** the E-mail Component, for which it offers a task on the checklist. Press **Apply**, and **Done** when dP says that it added the task. The draft is gone from the list, the main model has its changes and the planned file is in `sample_code/`.
6. Press Ctrl+Z (Cmd+Z on a Mac). The main model and the code file are as before, and a message says that the draft is back. The task is gone too. Press **Open the draft** to see it.

If you go straight to **Apply…** while there is a conflict, the dialog lists it and offers **Update this draft first**.

### 33. Commit the change from History

dP can commit the model folder itself, with a message that says what changed. It commits only `architecture/`. It pushes only when you ask. You need git, with your name and email set in its settings.

1. In the main model, open the containers of **Internet Banking System**, click **Payments Service**, change its **Description** and click outside the field.
2. Press **Home**, the house at the top of the side bar on the left, then **History**. Above the commits, a box says **not committed yet** and counts what changed. Press **Commit…** in it.
3. The panel names the repository and the branch, and who the commit will name (from your git settings). Open the line **N files in `architecture/` to commit** to see which ones go in: whatever differs from the last commit, so changes from earlier stops are in too.
4. **Title** already holds a suggestion, for example _change container Payments Service_, after `arch(<your folder's name>):`. Write a line under **Why**. Below, **dP adds this to the message** shows the list of changes as dP will write it.
5. Press **Commit**. The panel says how many files went in and gives the commit's short hash. Press **Done**: the commit is first in the list, with what it changed.
6. To have dP commit on its own when you apply a draft, open **Commit…** again and tick **Commit each time a draft is applied**. Untick it when you are done. In a terminal, `dp commit --on-apply off` does the same.

`dp commit -m "A title"` commits from a terminal. If a repository has hooks or settings of its own that could start a program, dP lists them and asks for one OK before it commits.

**Where a push would go.** The box on History also says "No remote is set, so dP does not push this history." A push needs a remote at an https or ssh address; a folder on your computer is not taken. You can set one without sending anything:

1. Stop `dp serve` or open a second terminal in the demo folder, and run `dp push --set-remote https://git.example.org/team/bank-demo.git`. The address is an example and leads nowhere. dP writes it as git's `origin` and accepts it on this computer.
2. Reload **History**. The box shows the address and "Nothing was pushed from here yet.", with **Push…** and **Change remote…**.
3. Press **Push…**. dP asks the remote, finds no such host and says so. Nothing leaves your computer.
4. Take it away with `git remote remove origin`.

With a repository of your own at a hosting service, set its address the same way, or with **Set remote…** in the browser, and press **Push…**: dP shows the commits before it sends them.

### 34. Two people, two views of the same diagram

A role can have a "Cannot see" list of tags. dP then leaves out the elements that carry one of them, with everything inside them, for each person with that role. Here a partner of the bank does not see what is only planned: the elements tagged **Lifecycle: Planned**.

Work in a new folder for this stop:

```bash
dp init --demo bank-roles
cd bank-roles
cp "$(npm root -g)/designperspectives/demo/roles-example.json" architecture/roles.json
dp roles accept
dp users init
dp users add pat --role partner
dp serve
```

The third line copies `roles-example.json` from this folder, where a global install has it. A role file counts only once it is accepted, which is what the fourth line does. The next two print a password for each person, once: keep the ones of **architect** and **pat**.

1. Sign in as **architect** and open the **System landscape** (the house button). It has **Analytics Platform**. In the containers of **Internet Banking System** there is **Mobile App**. Click it: beside "Container in Internet Banking System" the panel says **Only some**. Point at the symbol to read which roles see it.
2. Open a private browser window, so that both people stay signed in, and sign in as **pat**. The page opens in the **Business** lens, which the role names, on the same landscape without **Analytics Platform**.
3. As Pat, choose the **Architect** lens and open the containers of **Internet Banking System**. **Mobile App** is not there. A small crossed-out eye on **API Application** says that it connects to parts you cannot see, and not to which ones. Pat's name at the top right opens a menu that says the same of the whole project.
4. Still as Pat, open the comment on this diagram. It speaks of the mobile app. dP leaves out elements, not words that somebody wrote: comments are there for everyone who can open the project.
5. As **architect**, open **People and permissions**, then **Roles**. The last row of the table is **Tags the role cannot see**. Remove the entry for Partner, press **Save** and confirm, and reload Pat's window: everything is back. Put **Lifecycle: Planned** in again before you go on.

Stop the server and go back up with `cd ..`. A snapshot for the partner leaves out the same parts:

```bash
dp export html bank-roles --as partner --out partner-site
dp export html bank-roles --as partner --out partner-site --yes
```

The first prints the report and writes nothing; the second writes `partner-site/`. Without `--as`, dP refuses and lists the roles, because this project has one with a "Cannot see" list.

Read **Who it is for** in the report: the role, its list, and how much was left out. Open `partner-site/index.html`: the containers of **Internet Banking System**, without the parts that Pat cannot see.

The list decides what dP shows. Someone who has the git repository can still read every file in it.

### 35. A contract changes: who has to know

A contract is what one part sends and another reads: an OpenAPI file for calls, or a JSON Schema for a message. The demo's Payments Service has one of each, in `sample_code/payments/`. The model says which line each belongs to, and each part that reads one has marked it as checked.

1. In the main model, open the containers of **Internet Banking System** and double-click **Payments Service**. Click the line from **Single-Page Application** to **Payments Controller**. Its section **Contract** names `openapi.json` and the two calls that the line makes, checked by Ana Lima. dP also says that it cannot tell whether 3 more lines use it. They come from the **Mobile App** and from the parts of the two apps that make the calls, and name no endpoints: dP counts what the model does not say, and does not guess.
2. Click the line from **Event Publisher** to **Payment Events**. Its contract is `events.schema.json`, the message on the topic. Nobody drew a line from the publisher to who reads it: dP finds the **Event Listener** of the Notification Service through the topic's data, which the listener reads. Tom Becker checked it.
3. Under **Drafts**, open _Tell customers when a payment is held_ (stop 11). It plans a new version of `events.schema.json` without the field `type`. The change list says under **Consumers to tell** that the Event Listener reads it. In the containers or in the components of **Notification Service**, the listener's side has the badge **contract changed** (zoomed out, it can be only its icon), and **Findings** says that the change can break it. It can: `sample_code/notifications/templates.ts` picks the text of a message by `type`.
4. Now change a contract in the code, without the model. Go back to the **Main model**. In the demo folder, open `sample_code/payments/events.schema.json` in your editor, change `"mainframeReference":` to `"reference":`, save the file and reload the page.
5. The line of the **Event Listener** has the badge **contract changed**. The bell lists it as new, the Findings button shows 1, and the finding says that `mainframeReference` is gone from the message.
6. In a terminal, in the demo folder, run `dp contracts`: each contract, who reads it and how it stands. Then run `dp contracts --fail-on breaking; echo $?`. The last line is `1`, so a CI job fails here (see `ci-examples/`).
7. Click the badge on the listener's line and press **Mark as checked** in the section **Contract**: you have looked, and the badge and the finding go. The mark is stored in the model, so others see who checked and when in the section **Contract**, and the date in the list of changes.
8. Press Ctrl+Z (Cmd+Z on a Mac) to take your mark back, change `"reference":` to `"mainframeReference":` in the file again, and reload the page. The demo is as it was.

### 36. Digests: what BMO knows of the code around a part

A digest is a short text on what the code of one part holds: its files, the names in them and what it imports from other parts. dP makes it from the files by fixed rules, with no LLM. BMO gets the digests with your question, so it also knows something of the parts next to the one you ask about. The demo comes without them, so you build them here.

1. In the main model, open **Import code** and scroll to **Digests of the code**. It counts 28 containers and 93 components with code, 121 of them not built. Press **Build digests**. After a moment all 121 are **up to date**, and so is the map of the code.
2. Press **Show all 121 parts**, then **Open** beside **Payment Orchestrator**. You see its three files, the names defined in them, and which files of the Event Publisher, the Fraud Check Client and the Payment Validator it imports. Close it.
3. Now change the code. In the demo folder, open `sample_code/payments/orchestrator.ts` in your editor, add the line `// A note of mine.` at the end and save. Back on the page, press **Look again**. Two digests are **out of date**: Payment Orchestrator, with the name of the file that changed, and Payments Service, because a part inside it is. Do not build them yet.
4. Press **Diagram** to leave the page, then **BMO** and **Ask BMO…**, and type `What does [Payment Orchestrator] do before it sends a payment?`. If dP answers with a search, press **Connect an LLM**, choose **Use my own agent or chat app**, and ask once more: you see what BMO would get, and dP sends nothing.
5. The preview lists under **What the prompt holds** seven **Digests of the code**. Open **Show the full prompt** and look for `The digest of the`: Payment Orchestrator and the Payments Service around it say "out of date". The five other components that the Payment Orchestrator is connected to, or that stand beside it, say "up to date". One of them is the **Request Router** of the mainframe: it is written in COBOL, which dP does not read, and its digest says so. So BMO knows how each one stands, and it can cite only those that are up to date. Press **Discard**, or press **Write the files** and give the prompt to your own agent.
6. Go back to **Import code** and press **Build the 2 out of date again**. Then take your line out of the file, press **Look again** and build the two once more. The demo is as it was.

In a terminal, `dp digest status` says the same as the page, and `dp digest build` builds. The digests are text files in `architecture/import/digests/`. In a project of your own, commit them with the model.

`dp context --write` makes another file from the model, `architecture/CONTEXT.md`: what the system is made of, where the code of each part is, and which decisions hold. Give it to a coding agent or to a new colleague before they open the code.

### 37. Talk it through: BMO asks, you answer

BMO can go through a system with you, one part at a time. In each round it says what it sees in one part, and asks what the model and the code do not say. You need no LLM for this stop: `bmo-example/` holds replies that were written by hand (stop 15 says where that folder is).

1. In the main model, open **Import code** and press **Talk it through**. dP planned the rounds from the model, with no LLM: one for each part worth a talk, 40 here. Press a few in the list. Each says why it is there: **Internet Banking System** holds 11 containers and is in a loop with 3 other parts, and **Security Component** has 9 lines to other parts. Nobody has to do all of them.
2. Go back to **Internet Banking System** and press **Ask BMO about this part**. Choose **Use my own agent or chat app** (dP asks only while no other way is chosen). The sheet shows what would be sent. Press **Write the files**, open **or paste the answer here**, paste the whole of `bmo-example/talk-1-reply.json` and press **Read the answer**.
3. Read what BMO sees; the chips lead to what it cites. Below are four questions, each with the reason why BMO asks. How many it may ask depends on the part: more for a large one, and more for one that is in a loop. Here it is five at most. Beside the reason of question 4 stands "no evidence given", because BMO gave no cite. And **1 question held back** has a reason that names a part the model does not have, so it takes no answer.
4. Type an answer to the first question, choose one for the second, and press **I don't know** on the third. BMO is told your answers in the rounds after this one. **Keep** beside a statement does the same with BMO's own words.
5. Use an answer. Under the first question press **Use this answer**: **Save as a note…** puts your words in the notes of the Payments Service, and **Propose a decision…** makes a proposed decision of them. Under the third, **Add to the checklist** makes a task to find it out. Each shows what it will write and waits for you to confirm. **Turn into model changes…** takes what you typed to the box **Describe the system** on the Import page. To make a draft of it there you need an LLM or your own coding agent.
6. Go on, or stop. **More questions** asks BMO about the same part again. **That is enough for now** keeps everything for another day. **Start again** deletes your talk; what you saved from it stays.
7. Press **Import code** and then **Diagram** to leave the page. Right-click a system, a container or a component and choose **Talk about this part…**: its round opens, and dP adds one when there is none.

The second round, in which BMO goes on from what you typed in the first, is in [bmo-example/README.md](bmo-example/README.md), step by step, with the text to type.

A talk is always about the main model. It is kept on this computer and is no part of the model. With sign-in on, only you see it, and each action needs its own permission: asking and answering `bmo.run`, a note `edit`, a proposed decision `decision.propose` (or `edit`), a task `checklist`, and a draft from your words `import` and `draft.create`.

In a terminal, in the demo folder, `dp bmo run talk` lists the parts that have a round, and `dp bmo run talk --element payments-service` shows what a round about one of them would send. It keeps no answers: for a talk that goes on, use the page.

### 38. Let your coding agent use the model

If an AI app writes code for you, it can ask dP about the bank and propose changes. This stop uses Claude Code. For other apps, look at the table in the [user guide](../docs/user-guide.md#connect-a-coding-agent). What the agent reads here goes to the LLM of its app. The bank is made up, so nothing real leaves.

1. In a second terminal, go to the demo folder and run `dp mcp accept --as architect`. Read what the agent may do and what no agent can do, type `y` and press Enter. dP prints the lines for your AI app.
2. In the same terminal, connect Claude Code. Take the `command` and the `args` that dP printed, one after the other: `claude mcp add designperspectives -- COMMAND ARGS`. Then start `claude` in this folder. `/mcp` shows whether dP is connected.
3. **Build what a draft designs.** Type: _Read the plan of the draft "Tell customers when a payment is held". Do not write code yet: what is there to build, and what is in the code already?_ The draft has one new part, the **Held Payment Notifier**, and one line to it. dP cannot look for them in the code, because the draft does not say where their code will be. The agent should say so. (If you applied or discarded this draft in an earlier stop, go on with the next step.)
4. **Keep to the design.** Type: _I want to rename amountPence to totalPence in sample_code/payments/openapi.json. Do not change it yet. Who would that break, and what was decided about this part?_ The model says that the **Single-Page Application** uses this contract. It does not say whether the **Mobile App** does, and the agent should tell you that too.
5. **Propose a change.** Type: _Propose a draft: the Payments Service no longer calls the fraud provider directly. A new container, Fraud Gateway, makes the call and keeps each score for 10 minutes in the Session Cache._ The agent looks at the model first, and then makes a draft. Your main model stays as it is.
6. Go back to the browser. Under **Drafts** is the new draft, with the mark "Changed by an agent". Open it and press **What the agent changed** in the strip above the diagram. **Next** goes through the changes and shows each on its diagram.
7. Take one change out. At a change that you do not want, press **Take out**. When other things hang on it, dP names them first, and the button says how many go with it. Then press **Undo** at the top: the change is back.
8. A line that the agent removed has the button **Bring back**. Try it on the line from the **Fraud Check Client** to the **Fraud Detection System**, if your agent removed that one: the two steps of the flow **Make a payment** that ran along it come back as well.
9. **Put back…** takes the draft to how it was before the agent began. This agent made the draft itself, so the draft is empty then. Discard it.
10. When you are done, run `dp mcp revoke` in the demo folder. The agent gets nothing from dP any more, whatever is in the settings of its app.

Your agent will use other words than these, and its draft will differ a little each time. What it says about the model comes from dP, and what it makes of that is its own. So look at a draft before you apply it, as you would look at one from a colleague.

### 39. The model as tables, and what depends on what

A diagram shows how a few parts fit together. A table shows all of them. The numbers below are those of a fresh demo.

1. Press **Model** in the toolbar. The bank has 136 elements, 173 lines, 58 technologies and 10 flows, each on a tab of its own. Press the head **Lines**: the part with the most lines comes first. That is **Internet Banking System** with 37, then **API Application** with 24.
2. Press **No code path**. It keeps the 28 containers. That is fine here: each has its code paths on the components inside it. A component in this list would be one that dP cannot connect to code. Press **No code path** again to see everything.
3. Fill in a cell. The owner of **Currency Converter** says "from Statement Job", because that component has none of its own. Press that cell, type _Finance team_ and press Enter. Press Ctrl+Z (Cmd+Z on a Mac) and it is as before.
4. Open the tab **Technologies**. **TypeScript** is at the top. Press its number, 23, to see the elements that would need work if the bank left it. **Back** (Alt+Left) brings you to the technologies again.
5. What would a change of the **Payments Service** touch? On the tab **Elements**, press its number under **Lines**. Four parts use it: the two apps, and the part of each app that makes its calls. It uses nine others. Under **Mainframe Banking System**, press "2 lines from parts inside Payments Service": one part of the service checks the balance there, another one sends the payment. Press **Mobile App** to go on from there, and **Back** to return.
6. Open the draft _Tell customers when a payment is held_ (stop 11) and press **Model**, then **Changed in this draft**. Two elements stay: the **Payments Service** and the new **Held Payment Notifier**.
7. Go back to the main model and press **Home**. The card of the bank shows its two pinned diagrams, and **Last opened** the ones that you looked at in this browser.
8. Pin one more. Open the **System landscape**, right-click an empty place and choose **Pin this diagram**. It is on the card for everybody who opens this model. **Unpin this diagram**, in the same menu, takes it away.

### 40. From a system down to its code

Stop 2 went into the Internet Banking System. The bank's other systems open in the same way.

1. On the **System landscape**, double-click **Fraud Detection System**. It has five containers: the **Scoring API** answers while the customer waits, the **Risk Rules** judge a payment, and the **Case Service**, its database and the **Review App** are for the payments that are held.
2. Double-click **Scoring API**, then **Hold Decision**, then the file `hold.py`. The score from which a payment is held is in it: 0.8. The boxes around the file are the parts that call it and that it calls.
3. Close the file. Open the **Flows** menu and play **Review a held payment**: 13 steps from the score, over the case, to an analyst who releases the payment with a reason. A flow can run through several systems and containers.
4. Now the oldest part of the bank. Go back to the **System landscape** and double-click **Mainframe Banking System**, **Payment Posting** and **Posting Program**. Its file, `PAYPOST.cbl`, is COBOL. dP shows it like any other file, and the lines to it are in the model.
5. Play **Withdraw cash** too. It starts at the cash machine, and in steps 10 and 11 this program writes the transaction down and reserves the money.

### Start your own

When you are done, run `dp serve` in your own project folder. It starts from an empty model and asks "How do you want to start?": from the code in that folder (stop 14), or by hand. Copying the demo's patterns is a good start: an owner and a runbook link on every container, a Tier tag, SLOs in a details table, and one flow for each of your most important user journeys.

## Credits

The demo is our own model of a made-up bank, built on the C4 model's Internet Banking System example. The Internet Banking System ("Big Bank plc") example is from the C4 model by Simon Brown. Element names, descriptions and relationships follow the example workspace in https://github.com/structurizr/structurizr (`structurizr-export/src/test/resources/big-bank-plc.json`), licensed under the Apache License 2.0. The demo extends that example with further systems, containers, components and data of our own (payments, fraud checks, notifications, monitoring); those additions are made-up examples. A copy of the Apache License 2.0 is in [LICENSE-APACHE-2.0](LICENSE-APACHE-2.0); the demo model files that follow the example (the demo's and the demo hub's `workspace.json` files) stay under that licence for the parts taken from it. The rest of designPerspectives is MIT.

The model file format follows the Structurizr JSON schema (`structurizr-json/structurizr.yaml` in the same repository, Apache License 2.0).
