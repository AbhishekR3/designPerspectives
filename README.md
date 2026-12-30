# designPerspectives

A free, open-source tool that shows how software is built (its architecture). You describe yours once: its parts, how they connect, who looks after them and why they were built that way. Every diagram is drawn from that description.

For everyone who works with the software, whether or not they write code.

**[Look without installing](#look-without-installing)** · **[Install it](#install-it-and-try-the-demo)** · **[User guide](docs/user-guide.md)**

![A diagram of a bank's internet banking: labelled boxes for the apps, services and databases, joined by lines that say what one part does with another. One box, "Payments Service", is chosen: it and the parts it has a line to stand out, and the rest is faded. A panel at the right shows its description, technology, owner and tags. A note on the diagram asks a question.](docs/images/overview.png)

_The demo that comes with the app: a made-up bank. The app can be dark or light (**Settings**)._

## What it is

Even one product is many pieces: an app, a website, databases, and companies that send the text messages.

In a drawing tool, each diagram goes out of date on its own. Here your team keeps one description, the **model**. Change a part once, and all its diagrams change.

The diagrams follow the [C4 model](https://c4model.com), a common way to draw software from far away to close up.

## Who it is for

- **Product owners and managers** see which parts a change touches and which decisions are still open.
- **Architects** keep one model behind all diagrams, try a change before anyone builds it, and write down the reasons.
- **Developers** go from a box to the code behind it, and get a list of the work in a planned change.
- **Operations** sees which parts must never stop, who owns them, and where to read what to do when one fails.
- **Finance and security** see what each part costs a month, which data is sensitive and who can reach it.
- **New team members** start with the big picture and read why things are as they are.

Costs and owners are typed in, not measured.

## What you can do

Most pictures show one problem: a payment that looks like fraud waits for a check, and customers ask where it is.

### See what a part touches

Click a box: what it has nothing to do with fades. Come closer: boxes say more. Known technologies show their logo.

### Read it as a table

**Model** lists every part and every line. Sort them, and fill in what is missing.

![The Model page, a table of the bank's parts, those with the most lines first. Each row gives the name, the kind, what the part is inside, its technology, its owner and what it does. "Internet Banking System" has 20 lines. Above the table are tabs for elements, lines, technologies and flows, and two buttons for gaps, "No code path" and "In no flow".](docs/images/model.png)

### Show each person what they need

A **lens** shows the same boxes with the details that matter to one group. Five are there, such as Security, and you add your own.

| Operations: how critical is each part? | Finance: what does each part cost? |
| --- | --- |
| ![Five boxes of the bank in the Operations lens. Each is red and marked Tier 1. At the edges are parts of two orange ones; the left one is marked Tier 2.](docs/images/lens-operations.png) | ![The same five boxes in the Finance lens, each marked with its cost a month. The API Application, 1,210 dollars, and the Database, 4,580 dollars, are orange. The cheaper ones are yellow.](docs/images/lens-finance.png) |

_Tier 1 must never stop._

If people sign in, you can choose parts that a group, such as a partner, **cannot see**. The app says when something is left out.

### Follow what happens, step by step

A **flow** plays an action on the diagram. Press **Next**: the app lights up the two parts at work and says what happens between them.

![A flow called "Make a payment", at step 4 of 16. Two boxes and the line between them are lit up, and the others are dark. A card at the left names the step and has the buttons Restart, Back and Next.](docs/images/flow.png)

### Watch a real call

Run your services on your computer, and the app can hold a call between two of them. Read it, change it, let it go on. This is **System Testing**.

![System Testing on the bank's "Payments Service". The line from the "Fraud Check Client" to the "Fraud Detection System" is lit up and marked "paused". The panel at the right shows the call, POST /score, with an amount of 120 pounds. The account number is hidden. It says "Paused by a breakpoint" and that the call goes on by itself in 117 seconds.](docs/images/testing.png)

### Try a change before anyone builds it

A **draft** is a copy where you change what you like. It shows what is new, different or gone. If others change the same thing, you choose what stays. Apply it, or throw it away.

![A draft called "Tell customers when a payment is held". A new box, "Held Payment Notifier", is green and marked Added. The box "Payments Service" is orange and marked Changed. The other boxes are faded.](docs/images/draft.png)

### Remember why

Each decision is kept: the reason, what else was considered and which parts it is about. Put a question on any box, and others reply.

![The Decisions page. The decision "Choose a fraud scoring provider" is open. It is marked Proposed, has a date to decide by, a short background, and two choices with the reason against each.](docs/images/decisions.png)

### Keep every version

**Commit** saves a version of your model, with your reason. **History** shows them all. **Push** sends them to your team's shared copy. This uses git.

![The window "Commit the model". The title is "the fraud analyst releases held payments", and the reason is "Customers asked who decides about a payment that waits." Below, the app lists what changed: one connection was added, from Fraud Analyst to Payments Service. At the bottom are the buttons Cancel and Commit.](docs/images/history.png)

### See what needs a look

The app lists what is wrong or risky, such as a web page that goes straight to a database. Your team chooses the checks. If something is fine, say why.

Review a design with a list of common problems. BMO, the AI assistant, can help.

![The Findings page. A warning says that a line goes from the web page "Single-Page Application" straight to the "Database". It explains why that is risky, what to do instead, and has the buttons Acknowledge and a link to the rule. Below are suggestions, such as "No decision is about Event Stream".](docs/images/findings.png)

### Hear when something you rely on changes

When the file that describes a message changes, the app marks each part that reads it, and says if the change can break it. The mark stays until someone has looked.

![Inside the bank's "Notification Service". The line of the "Event Listener" has a red mark, "Contract changed". The panel at the right says: Breaking change. "mainframeReference" is gone from the message. Checked by Tom Becker on 2026-11-13. Below is the button "Mark as checked".](docs/images/contract.png)

### See which parts lean on each other

The app counts how many others need each part, how many it needs, and which form a circle.

![A table of ten systems: how many others need each one, how many it needs, and which are in a cycle](docs/images/metrics.png)

### Say how good each part must be

How fast must a part be, how safe, how easy to change? Your team gives stars for the need and for today. A table shows both.

![The Characteristics page of the "API Application", a table with stars for what is needed and what there is today. Scalability needs 4 stars and has 3. Performance needs 4 and has 3.25. Availability and Security need 4.5 and have 4. Beside them are columns for the reason and for the decision that should change it.](docs/images/characteristics.png)

### Start from the code you have

The app reads your code, shows what it found and asks about the rest. "I don't know" is fine. Your answers become a draft you check. It can also sum up each part's code. This needs no AI.

![The app asks "Does this system use Stripe (payments)?" and shows the file and line where it saw the name. The answers are: Yes, add it; Yes, under another name; Not used; It is part of our system; I don't know.](docs/images/import.png)

_"dp" is short for designPerspectives._

### Find it, or ask

One **search** finds parts, diagrams, decisions, notes, comments, help and files. Connect an AI (a Claude plan takes one press) and ask **BMO**, the assistant. It shows where each statement comes from. It can be wrong: answers say "not checked by a person".

In **Talk it through** BMO asks you, part by part, what the code cannot say. Only you see your answers until you save one.

![A chat beside the diagram. The question is "What happens when a payment looks suspicious?" BMO answers that the Fraud Detection System scores every payment and suspicious ones are held for review, and that a Fraud Analyst releases or blocks them. Each statement ends with a link to the part it comes from.](docs/images/ask.png)

_An example._

### Let your coding agent use the model

An AI app that writes code, such as Claude Code, can ask the model who uses a part and what was decided, and propose a change in a draft. You decide what stays. [How to connect it](docs/user-guide.md#connect-a-coding-agent).

## Look without installing

A web browser on a computer is enough if a colleague has the app. They can:

- **Send you a picture.** Its key says what colours and lines mean.
- **Send you a read-only copy,** one file that opens in your browser. You can break nothing.
- **Run the app for the team,** and send you the address and a sign-in. Then you can comment.

Nobody has it? Send this page to a developer: _"Please install this, run the demo and send me the read-only copy."_

## Install it and try the demo

**This part is technical.** Type these commands in a terminal, on macOS or Linux (Windows is not supported). You need [Node.js](https://nodejs.org) 20.11 or later, the free program that runs the app.

```bash
npm install -g https://github.com/AbhishekR3/designPerspectives/releases/download/v0.14.0/designperspectives-0.14.0.tgz
mkdir bank-demo && cd bank-demo
dp serve --demo
```

Your browser opens the bank:

1. Click **Payments Service**, then **Details** at the right. Double-click the box to look inside.
2. At the top right, change the lens from **Engineer** to **Finance**.
3. Open **Flows** and play **Make a payment**.
4. At the left, click **Internet Banking System** (marked C2). Under **Drafts**, open _Tell customers when a payment is held_: the new part is green, the changed one orange.

**Your own software:** run `dp serve` in your project's folder. It asks whether to start from the code or by hand.

**A read-only copy for others:** open **Download** at the top right and choose **Export the project as a page…**. You see what is in it before you save it. Or publish [a website](docs/user-guide.md#static-export).

**For the whole team:** see [sign-in](docs/user-guide.md#sign-in-and-roles-optional) and [serving the app to other computers](docs/user-guide.md#commands).

**In your build:** `dp check` runs the app's checks, and `dp diff` sums up what a pull request changes ([example build files](demo/ci-examples/)).

## Good to know

- **Your information stays with you.** The model is text files in your project's folder. No online service is behind it.
- **Nothing goes to an AI** unless you connect one and say so. BMO shows you the exact text first; a coding agent, once allowed, reads by itself. Values that look like passwords are hidden.
- **A lens is not a lock.** It only chooses what is shown first. "Cannot see" leaves parts out, but whoever has the files can read everything.
- **It is not live editing.** Share the files, or run one app for the team. If two people change one thing at once, the last one counts.
- **It is not finished.** This is Version **0.14.0**. What this page shows works today. The [plan for 1.0.0](docs/product-vision.md) says what comes next.

## Words you will see in the app

C1, C2 and C3 are the levels of the diagrams, the big picture first.

- **System** (C1): a whole piece of software with a purpose, such as internet banking.
- **Container** (C2): a part of a system that runs or stores data on its own, such as the mobile app or a database.
- **Component** (C3): a building block inside a container, such as the piece that checks a payment.

## Where to go next

- [Demo tour](demo/README.md): the made-up bank, stop by stop.
- [User guide](docs/user-guide.md): every feature, command and file.
- [Changelog](docs/CHANGELOG.md): what is new.
- [Contributing](docs/CONTRIBUTING.md): how to help, and [how to report a security problem](docs/CONTRIBUTING.md#reporting-a-security-problem) in private.
- [Licence](LICENSE): MIT.

## Credits

The demo bank starts from the Internet Banking System ("Big Bank plc") example of the C4 model by Simon Brown, under the [Apache License 2.0](demo/LICENSE-APACHE-2.0). See the [demo's credits](demo/README.md#credits).
