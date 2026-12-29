# Changelog

This file follows [Semantic Versioning](https://semver.org). Every version is `## [x.y.z] - Month - DD - YYYY`, newest first, with the sections `Added`, `Fixed`, `Changed`, `Deprecated` and `Remove` in that order. A section with nothing in it is left out. Only what is built, tested and working in the repository is listed; planned work is not announced here (see `docs/planned_features.md` and `docs/waves/`).

## [0.14.0] - December - 29 - 2026

### Added
- **Your coding agent can use the model** (PRO-12): `dp mcp` lets an AI app such as Claude Code ask dp about the design while it writes code, build what a draft plans, and propose changes in a draft. You allow it once for each project with `dp mcp accept`, name the role it works with, and take it back with `dp mcp revoke`. It never changes the main model.
- **What the agent changed** (DRF-03): go through an agent's changes in a draft one by one, edit them, take single ones out, or put the draft back to before the agent began.
- An agent cannot show people what their role hides. When a later change of a person would, the Apply dialog says so (SEC-04).
- `dp context --for agent` prints what an agent gets about a part (COD-14).
- **Every diagram has a Key** (MOD-15). It explains the boxes, symbols, colours, lines and marks that are on it, on flows and code diagrams too.
- **A downloaded picture says what it shows** (PRO-25): it has a title, the day and that key. A switch leaves them out.
- dp warns about a box that no line connects, the rule `c4/unconnected` in "C4 basics" (MOD-20).
- The checklist has a third starter list, "Clear diagrams": six questions that only a person can answer (REC-05).
- **The export as one file** (PRO-18): `dp export html --single-file` writes one `.html` file for an e-mail or a chat message. It opens from disk and loads nothing.
- `--with attachments` puts the attached files into an export. Text files go through the check for secrets, and the report says which files are in it (PRO-18, REC-07).
- Examples for publishing an export to GitHub Pages and GitLab Pages, in `demo/ci-examples/` (PRO-18). They were not run on either.
- System Testing says who paused, changed, released, answered, dropped or sent a call again, and why a call was not paused (RUN-06).
- **Send this call to BMO** (RUN-06, RUN-02): BMO explains one call and whether it fits the model, with your own LLM or agent. Secret values are hidden by the name of their field.
- An optional log file of the calls in System Testing, without bodies, headers or queries. It is off by default (RUN-06).
- How many calls can be paused at once is a setting: 50, where it was 20 and fixed (RUN-06).

### Fixed
- Security: secret values in a second encoding, in JSON inside a string, in a path, in JSON that does not parse and in names of fields were shown in the run log of System Testing. They are hidden now, and an edit can no longer bring a hidden value into sight (RUN-02).
- Security: an address stored in place of a colour was loaded by the browser (MOD-15).
- Privacy: an export held the names of the people who attached files, and its report did not say so. They are left out now (PRO-18).
- Two dp processes that save in one project at the same time lose no change of each other (DRF-01).
- When dp was stopped while it made a draft, half a draft could stay (DRF-01).
- Opening a diagram for the first time made a draft count as changed, or conflict with the main model (DRF-01).
- A downloaded picture had no diamond, circle and bar arrowheads, and cut off lines that run far outside the boxes. dp now says so when a PNG is too large for the browser (PRO-25).
- Odd headers, paths and replies could stop dp in System Testing or leave a call hanging, and a quiet event stream was cut off (RUN-06).
- With many large calls in the run log, dp could take more than a gigabyte of memory (RUN-06).
- Attached files could not be opened in a read-only panel: with `--read-only`, without the permission to edit, and during System Testing (REC-07).
- With the Download menu open, the arrow keys moved the selected box. A line of a diagram can be selected by keyboard now, and more menus and errors are read out by a screen reader.
- After an error message was dismissed with the keyboard, the focus was lost. It goes back to where it was.
- When somebody else removed the part that you had open, what you typed there was lost. A form or a comment stays open now until you are done with it, and the text of a field that dp could not save can be copied from the message (DRF-03).
- What another program changed was not shown while the cursor stood in a field. The page now looks again when you leave the field (DRF-03).

### Changed
- **An existing project can get new warnings on upgrade:** "C4 basics" is on by default and warns about boxes with no line. `dp check --strict` and `--fail-on warn` then fail. Switch the rule off, or acknowledge a finding (MOD-20).
- An apply is refused when the draft or the main model changed after its preview was shown. The dialog then shows the new state (DRF-01).
- A list of changes says the steps of a flow in words, and only those that differ (DRF-03).
- Saves, applies and updates of large models are three to six times faster.
- The button **Colour** at the bottom left of a diagram is now **Key**, and the switch **Colour by kind** is in it (MOD-15).
- Comment counts, the frame of a selected box and other marks of the app are no longer in a downloaded picture (PRO-25).
- `dp export html --out NAME.html` is refused without `--single-file`, unless a folder of that name is there (PRO-18).
- The run log keeps 1,000 calls, where it kept 200. Paused calls go on 30 seconds after the last testing page is closed, where it was 10 (RUN-06).
- The first intercept point that a browser opens says what dp opened (RUN-06).
- dp installs four more packages, used by `dp mcp` only: `@modelcontextprotocol/server` with its core package, `zod` and `@opentelemetry/api` (PRO-12).

## [0.13.0] - December - 28 - 2026

### Added
- **Contracts between services** (MOD-21): a relationship can name the file that says what a service sends or takes: an OpenAPI or JSON Schema file in JSON, or a sample. When that file changes, dp says so to each part that uses it, on the diagram, in Findings, on the home page and in the bell, until somebody presses **Mark as checked** or acknowledges it. dp tells a change that can break its users from one whose effect it does not know.
- `dp contracts` lists them with who uses each. `--fail-on breaking` or `any` makes a CI job stop (MOD-21).
- **Consumers to tell** (MOD-21): before a draft is applied or updated, in the list of its changes and in `dp diff`, dp names who uses the endpoint, message, data or contract that a change touches. It needs no contract.
- While System Testing runs, Findings has a suggestion when a call does not look like the example data of its relationship (MOD-21).
- **Digests of the code** (COD-13): a short text on what the code of each container and component holds, made with no LLM, on the Import code page and with `dp digest build`. dp says which are out of date and never builds one by itself.
- BMO gets the digests of the parts around a question, when a team has built them. It can also write a summary of a digest, which counts for the project once a person accepts it (COD-13).
- `dp context --write` writes the model as one Markdown file for coding agents (COD-13).
- **Talk it through** (COD-13): BMO goes through your system with you, one part at a time. It says what it sees and asks what the code cannot say, and your answers go into its later questions. Only you see the talk. This needs an LLM or your own agent.
- An answer in a talk can become a note, a proposed decision, a description to make a draft from, or a task on the checklist, when you press for it (COD-13).
- `dp bmo run talk` asks one round in the terminal and stores nothing (COD-13).
- **`find` looks into files too** (COD-19): it searches the code folder and the attached files by the words in them, in the BMO chat and with `dp find`, with no LLM. Each result opens the file where it fits best.
- When a question to BMO names no object, or an object's code does not fit into the prompt, dp finds the parts of the code that share words with the question and adds them. The preview lists each part and why it is there. This search never adds a file that git ignores (COD-19).
- The user guide says which of three Claude models did best for which BMO task, with the date and the number of runs.
- The checklist "Importing a codebase" has one more item: talk the system through with BMO (REC-05).
- The demo has contracts, a draft that breaks one, and two rounds of a talk with their replies. Its tour has three new stops, 35 to 37.

### Fixed
- Security: what the code scan had found in a path that you closed to BMO after the scan could still go into a prompt (COD-03).
- Security: a person whose account or access was taken away while BMO answered still got the answer (SEC-04).
- Security: after a change of roles, an answer of BMO about parts that a role cannot see could be shown to it (SEC-04).
- Security: a dot folder that a project stopped reading was still named in BMO's prompts (SEC-02).
- Security: a prompt that waited in BMO's shared hand-off folder stayed there after its person was removed or deleted the chat (SEC-04).
- Writing another prompt for your own agent deleted an answer that nobody had read. dp asks now (COD-08).
- The window could go blank when you scrolled to the end of the panel of a part with ratings (CAN-05).
- Back from a part of the diagram that a page over it had led to now returns to that page (CAN-11).
- A review by BMO of a large part was slow to prepare (COD-18).

### Changed
- **The default model for the Claude API is Claude Sonnet 5.6** (COD-10). If your settings name no model, your next run goes to it and no longer to Opus 5.5. The preview says which model a run goes to. If you typed prices or a context window, type them again for the new model.
- A run waits up to 280 seconds for an answer by default (it was 180), and the limit that dp sends to a cloud API leaves room for the model's thinking. An answer that never fits the required form is discarded, and dp says so (COD-08, COD-16).
- A question to BMO that names no object sends code now, at most 12 parts of it, so its prompt is larger (COD-19).
- `dp find` exits 0 when only files match. It keeps an index in `.dp/index/`, outside git, that holds words of your code in plain form (COD-19).
- The lenses Engineer, Architect, DevOps and Security show the section Contract. In a lens that a project saved before, somebody ticks it (MOD-21).
- `dp export html --without contracts` leaves contracts out. The option did nothing before (PRO-18).
- When `dp check` fails, its last line starts with "Failed", and says so when only a warning is the reason (MOD-19).
- `dp check --strict` and `--fail-on warn` can fail on three new checks once the model has a contract. A project can switch each off (MOD-20).

## [0.12.0] - December - 26 - 2026

### Added
- **The Characteristics page** (MOD-14): for each part of the system, how good it needs to be, how good it is today, and the gap between the two, in stars. There is a table for one system or container, and one for the whole model with the biggest gap first, search and sort. Each can be saved as CSV or copied as Markdown.
- Compare any two versions on that page: main, a draft or a git version, also two drafts with each other. ▲ and ▼ mark stars that went up or down (MOD-14, DRF-04).
- A decision can say which characteristics it should make better or worse, and the table shows it beside the stars (REC-04).
- Vitality figures under the table: how many parts are rated, how old the ratings and decisions are, and what needs a look. Each figure says how it is worked out, and there is no single score (MOD-14).
- The gap as a colour overlay, and hints for six characteristics from the coupling figures (MOD-14, COD-12).
- Two new checks: too many driving characteristics on one part, and an expected impact that dp cannot use (MOD-20).
- A characteristic can be marked as a quality and can say how it is measured. New projects start with Extensibility too (MOD-14).
- **BMO reviews one part of a design** (COD-18): whether a common problem is there, whether the accepted decisions are followed, and how many stars it would give. dp checks that the reasons point to something real, not that they are right, and shows its own result beside a problem or a decision where it has a check for it. Nothing goes into the model or the checklist until you take a row over. This needs an LLM or your own agent.
- **Is a decision followed?** An accepted decision can name one of dp's rules in its Compliance section. dp then says "Possibly violated" where the model breaks it. No LLM is needed (REC-04, MOD-20).
- Accepted decisions can be rows of a design review (REC-05).
- `dp bmo run` has the tasks `antipattern-review`, `check-decisions` and `propose-ratings`, with `--entries` and `--decisions` (COD-18).
- **Update a draft from main** (DRF-01): when main moved on while you worked in a draft, dp shows one row for each thing that both changed. You take main's, the draft's or, where dp does not have to guess, both.
- **Commit from dp** (DRF-07): **Commit…** on the History page and `dp commit` record the model in git, with a message that lists what changed. A commit holds all changes in `architecture/`, also other people's, and nothing else. The programs that a repository names, such as hooks, run only after one OK on the computer that runs dp. dp can also commit each time a draft is applied; this is off by default.
- **Push from dp** (DRF-07): **Push…** on the History page and `dp push` send the commits of the branch to the project's remote, also those that are not about the architecture; dp says how many those are first. Somebody with the permission `credentials` or `hub.admin` accepts the address once. dp never forces and never pulls.
- A project can have a git history of its own, in **New project** or with `dp init --own-history`, when its folder is not in a git repository already (DRF-07, HUB-01).
- Each project of a hub can have its own code folder, in **New project** or under **Settings…** on its card. A folder outside the hub is confirmed once on the computer that runs dp, in the browser there or with `dp serve --hub HUB --accept-code-folders` (HUB-04).
- The permissions `commit` and `push`. The Architect of the presets holds both (SEC-04).
- A saved git token belongs to one host, and dp gives it to no other. **Test** tries it at the remote it was chosen for (SEC-06).
- **What a role cannot see** (SEC-04): a role can have a "Cannot see" list of tags. dp leaves the parts with such a tag out of everything it sends to people with that role: diagrams, lists, totals, older versions, drafts, downloads and BMO's prompts. It needs sign-in. It is not secrecy: whoever has the repository can read every file, and dp leaves out parts, not words.
- `--as ROLE` on `dp export csv`, `dp context` and `dp bmo run`, as on `dp export html`: the output holds what that role sees (SEC-04).
- With sign-in on, a small symbol says who can see a thing: Anyone, Only some or Only you (SEC-08).
- **Three more lenses are built in:** DevOps, Security and Business (MOD-13).
- The demo has needed stars, a decision that names a rule, a BMO review with its reply, and an example of two people with different views. Its tour has six new stops, 29 to 34.

### Fixed
- Text that you typed in most text fields is saved when the browser's Back leaves the page (CAN-11).
- When one of main's files cannot be written, dp puts the others back (DRF-01).
- dp notices when another program writes the model while dp reads it, and no longer writes over that change.
- An apply writes a decision file that dp could not read before and that was repaired. It was skipped without a word (REC-04).
- `dp credentials restore` took "yes" in a terminal for a no (SEC-07).
- Security: a carriage return in a value of a decision or a reference note can no longer start a line of its own in the file (REC-04, REC-06).
- A model file that dp cannot read, for example one with git's conflict lines, is named with the line, in the page and in a terminal. It said "Internal error".
- A box that you add by hand comes into view, and a small diagram is fitted at 125% at most. Choosing a lens fits the diagram above the dock, unless you moved the view (CAN-05).
- The tools bar stays in place while a flow plays, and the panel on the right starts at its top for each object (CAN-05).
- What a draft changes is said more exactly, in the list of changes, in `dp diff` and to BMO: a file that only lost its place in the model, or a box that only left a diagram, is not called removed (DRF-01).
- The code diagram of a draft marks a component or a connection that was renamed or changed (COD-05).
- The coding plan of a draft does not tell you to build a system that is not yours.
- Lasting notices no longer cover Undo and Redo, and the user menu is whole on the pages of a hub (CAN-11).
- Without an LLM, **Suggest labels** leads to the way that works with your own coding agent (COD-08).
- Saving the list of characteristics keeps the fields that dp does not know, and a characteristic that a lens starts on can be renamed (MOD-14).

### Changed
- **Undoing the apply of a draft brings back more than the model** (DRF-01): the draft, the code files that nobody changed since and the deleted comments, for the last 5 applies and as long as dp keeps running. A change of the model's files outside dp ends it, and the page says so. For this dp keeps copies in `.dp/trash/`, outside git, for about 30 days. They can hold old code files, so treat the folder like your code. Undo and redo of an apply need the permission `draft.apply` as well as `edit`.
- **A "Cannot see" list that you saved before counts from now on.** Until this version dp stored it and hid nothing (SEC-04).
- While a role has such a list, `dp export html`, `dp export csv`, `dp context` and `dp bmo run` need `--as ROLE`, for everyone. A clone or a CI job runs `dp roles accept` first (SEC-04).
- A role with such a list can no longer manage people, commit, push, import code, use System Testing or change BMO's settings. If a project's only manager has one, give somebody a role without a list with `dp users role`, or take the list out of `architecture/roles.json` and run `dp roles accept` (SEC-04).
- **Roles that were saved before have neither `commit` nor `push`.** Somebody who may manage people adds them on the Roles tab. Once a project's roles name them, an older dp cannot use its roles: with sign-in on, nobody can open the project there (SEC-04).
- A git token that was saved before has to be typed again once, with its host. An older dp cannot use a token with a host, nor a backup that holds one (SEC-06).
- **Do not mix older versions with 0.12.0 in a project that uses needed stars.** An older dp drops them, and who set them, when you edit ratings there (MOD-14).
- dp stores who last set the stars of a rating, and the day. The page shows it only in the details of the row, but it is in the model file, so also in git and in a static export (MOD-14).
- The change list and `dp diff` show ratings in words (MOD-14).
- `dp check --strict` and `--fail-on warn` can fail on one of the two new checks. A project can switch each off (MOD-20).
- An accepted decision whose Compliance section already holds the ID of a rule can now read "Possibly violated" (REC-04).
- The list of characteristics takes at most 200 entries. A new name is one line of at most 80 characters, and differs from the others by more than capital letters (MOD-14).
- A command on one project of a hub, such as `dp check`, reads the code folder that `hub.json` names, and says so. `--code-root` overrides it (HUB-04).
- Removing a project together with its files also deletes a git history that dp made and that holds nothing but the model. A folder that dp made inside the hub goes whole, as before, but it stays when its code folder or another git repository is in it. The dialog says how many commits go, and how many of them were never pushed (HUB-05).

## [0.11.0] - December - 24 - 2026

### Added
- **The Findings page** (MOD-19): everything dp's checks found, by how serious it is, with what to do about it and what dp could not check. The number of warnings nobody has looked at stands on the **Findings** button, in the bell and on the home page.
- **Acknowledge a finding** (MOD-19): say why it is fine. The reason, your name and the date are kept in the model, so they go through drafts, undo, `dp diff` and git like any other change. When the finding is gone, dp says that the acknowledgement has nothing left to stand on, and never removes it by itself.
- A Findings overlay colours each box by its most serious open finding and says it in words. A lens can start with it (MOD-19).
- Two new checks: a stage of a connector that names an element which is not in the model, and bottleneck candidates: containers and software systems that at least four others have a line to (MOD-19).
- **The Rules page** (MOD-20): switch each check on or off, say how serious it is, and set its limits. The choice belongs to the project. No rule ever stops a save.
- **C4 basics**, a set of rules that is on by default: every element has a description, containers, components and the lines between containers name their technology, every line says what flows, and a flow stays on one level. "TBD" counts as filled in (MOD-16, MOD-20).
- **Five sets of rules to switch on** (MOD-20): Structure (loops, layers, a front end that goes straight to a database), Data (who writes the same data, who can read sensitive data), Microservices, Event-driven and Security basics. They read the model only, and each says what it could not judge.
- `dp check --preset NAME` also runs a set of rules, this once, and `dp check --fail-on warn|error` says when to fail (MOD-20).
- **The Metrics page** (COD-12): how many others depend on each system, container and component, on how many it depends, its instability, and loops of dependencies, counted from the lines of the model. Each figure has its formula and an example from your model. The element panel has them under **Coupling**, and four overlays show them on the diagram.
- `dp metrics` prints the same figures as a table, JSON or CSV (COD-12).
- A tab on the Metrics page shows files, languages, size and coupling from the last code scan, marked as approximate (COD-12).
- **Design review by hand** (REC-05): go through 12 common design problems, reference notes, open findings and rules for the whole model, a system or a container, on main or in a draft. Each row takes one of four answers and a note, and shows what dp's own checks say beside it. No LLM is needed.
- An answer of a review can become a comment or a task on the checklist (REC-01, REC-05).
- `dp checklist` prints the checklist with the state and answer of each item, and the design reviews (REC-05).
- Each reference note has an address of its own. A rule links to its notes, and a note names the rules it explains (REC-06).
- `dp check --json` lists every finding, what is acknowledged, acknowledgements with no finding, and what was not checked (MOD-19).
- `dp diff` and the change list of a draft show acknowledgements and changed rules (MOD-19, MOD-20).
- `dp export html --without findings` leaves findings and acknowledgements out, `--with metrics` adds the Metrics page, and `--with checklist` shows the design reviews of main as text (PRO-18).
- The demo has a finding to acknowledge and a rule to break, and its tour has stops for findings, metrics and design reviews.

### Fixed
- **Security: BMO's challenge no longer sends the full path of your code folder.** When a code path was missing, the prompt named the folder on your computer. The preview showed it (COD-03).
- **Security: the example workflow for GitHub Actions no longer puts the name of the base branch into a command.** If you copied `github-actions.yml` before, copy the step "Describe the changes" again.
- Security: `dp diff` and the report of `dp export html` print control and direction characters as spaces. `--json` and `--out` stay exact (COD-03).
- A flow step whose number is stored as a number no longer stops `dp check` and the flows from being read.
- One project that dp cannot read no longer takes the home page of a hub away from the others: it gets a card that says so (HUB-04).
- **Enter on a search result no longer throws away text that is not saved.** The same key press opened the question "Discard your unsaved changes?" and answered it. Holding Enter down no longer confirms a delete either (CAN-11).
- A technology that begins with another one, such as HTTPS or SQL Server, can be typed: a tag is added when you press Enter or pick it from the list, not while you type.
- A line drawn from box to box is one undo step, not two.
- Opening a diagram of a very large model no longer computes every other diagram first (COD-12).
- With the keyboard, opening a page over the diagram moves the focus into it, and closing it gives the focus back.
- A box or a line that has the keyboard focus shows it, and the focus is no longer lost after a rename, a delete, an entry of **Appears in** or a choice in the checklist's menus.
- Escape closes the Decisions and Notes pages. In the editor of a decision it asks before it drops a change, and a half-typed tag or name keeps the form open, also in a reference note.
- A draft that someone else discards no longer takes a form with unsaved text away (CAN-11).
- **Show on diagram** on the Data access page, and the note of a line on the Notes page, select the line and not the element that it starts at.
- Decisions and reference notes stay readable in a narrow window with the side panels open (CAN-05).
- An error message or the open checklist no longer covers the list of the bell (CAN-11).
- The help card of a static export names only what the export holds, and a checklist that can only be read says why (PRO-18).
- A hub's reference note that the project replaced leads to the project's note, not to a copy that fails (REC-06).
- `dp bmo run` says where the prompt of each import task comes from (COD-08).
- The counts and the empty values in the overlay dock are easier to read.

### Changed
- **`dp check --strict` can fail on a model that passed before,** because empty fields are warnings now. Fill them in, write "TBD", acknowledge them, switch the rule or **C4 basics** off, or use `--fail-on error` in place of `--strict` (MOD-16, MOD-20).
- Empty fields are listed on the Findings page and not counted in the number on its button (MOD-20).
- `dp check` does not print an acknowledged warning, and `--strict` does not fail on it. The last line counts them. New notes say which rules a project switched off or made less serious (MOD-19, MOD-20).
- "Uses 2", "Uses 3" and so on count as no label, also on the checklist (MOD-16).
- Code that was closed for the import after the last scan is no longer named as not mapped to a component (MOD-19).
- BMO's challenge is told what the rules found on the diagram, and BMO's prompts say that coupling figures are not in them (COD-11).
- A static export holds the open findings and the acknowledgements, with their reasons and names, unless you leave them out (PRO-18).
- **Do not mix 0.10.0 and 0.11.0 in a project that has design reviews.** 0.10.0 drops the answers of a review row that it saves, and its "Clear done" deletes answered rows (REC-05). It also reports a lens that starts with a Findings or Coupling overlay as a problem.
- The checklist keeps fields it does not know, so that files of a newer dp stay whole (REC-05).

## [0.10.0] - December - 23 - 2026

### Added
- **The guided import** (COD-17): **Guide me** on the Import page asks questions about what the scan found and what the code cannot say, one page at a time, and turns the answers into one draft per level. No LLM is needed. "I don't know" is an answer, and it goes on the checklist.
- **"How do you want to start?"** (HUB-01): the New project dialog offers seven starts (from code with an LLM or without one, by hand or by hand with LLM help, the demo, a model that is already in a folder, a copy of another project), and an empty landscape offers the first four.
- **BMO in the guided import** (COD-17): "Ask BMO about this level" puts BMO's names, descriptions, labels and files beside dp's own proposal, each with a button that fills the field. Nothing is saved or drawn until a person says so. What only BMO found, and BMO's own questions, are pages of the guided import.
- BMO's import prompts say what people answered and wrote in the guided import, and can hold files that they name (COD-03, COD-17).
- One prompt to copy into a chat app, for people without a coding agent or a key (COD-08).
- The scan also reads README lines, package descriptions, owners from a CODEOWNERS file, links between compose services, and Maven, Gradle, Cargo, Bundler, Composer and .NET project files. It asks about packages it does not know instead of leaving them out (COD-02).
- Folders with tests, documentation, examples and the like are no longer proposed as components. The Import page lists them, each with "Add back" (COD-02).
- `dp scan` says how many questions of the guided import wait (COD-17).
- An import file can carry key code, and an import by BMO can propose it. dp checks each entry (COD-02, COD-15).
- **Code search** (COD-06): `dp find NAME --code` on the command line, and `where NAME` in BMO, find a name in the code folder with no LLM. Definitions come first, and secrets are masked.
- **Key code** (COD-15): pin up to 12 files and named places on an element. dp checks them against the code, on the element and in `dp check`, and suggests files on request. BMO can propose them, and only a place that dp verified can be pinned. `--without keycode` leaves key code out of the static export.
- **More languages at the code level** (COD-06): import lines, function lists and import checks for Java, Kotlin, Scala, C#, Go, Rust, C, C++, Ruby and PHP, and function lists for Swift.
- Backtracking shows whole code files with highlights (pinned, changed, used by another step), and code can be pinned and unpinned there (COD-04).
- The code diagram has "Only files on a line to another element", and lists the imports that match several files (COD-05, COD-06).
- BMO can say which file such an import means (`resolve-imports`). dp checks the answer and only shows it (COD-06).
- dp reads `.github/`, `.gitlab-ci.yml`, `.env.example` and a few more hidden paths, masked and never written. A project can add up to 50 more on the Roles tab (SEC-02).
- An element shows how many of its files are in each language (COD-06).
- **Local model servers that speak the OpenAI chat API** can be used for BMO, beside Ollama (`openai-compatible`; COD-16).
- **One context window per model** (COD-16): typed, reported by Ollama, or from dp's table. The size of a request is shown before a run, and a prompt that does not fit is refused.
- **Check** in the BMO settings and `dp bmo status --runtime` show Ollama's window for a model and its GPU share, and a keep-alive for Ollama can be set (COD-16).
- **BMO's chats are kept** (COD-09): open, continue or delete them. Only you see yours. The newest 50 per project are kept, sealed on this computer, with secrets masked.
- **A question that is too large is split into turns** (COD-13). Each is previewed and confirmed on its own, and a last turn combines the answers.
- "Ask again with X included", for something BMO was not shown because of its size (COD-13).
- **Imports in parts** (COD-13): containers, the inside of a container and label suggestions can be asked in parts. dp puts the answers into one draft by fixed rules, with no LLM, and names every difference in a warning.
- The prompt for your own coding agent says when it left something out for its size and parts would hold it (COD-13).
- **A new README** for everyone, with pictures, and a user guide (`docs/user-guide.md`) with the details. `dp help` and the help card search the user guide too (COD-14).

### Fixed
- **Security: a scan no longer writes the address of a compose `build:` into the committed `evidence.json`.** If a compose file of yours had a token in such an address, replace the token where it was issued and scan again (COD-03).
- Security: a repository's own git settings can no longer start a program when dp reads it (DRF-05).
- Security: the files in `architecture/import/` are no longer read or written through a link that leads out of the project (COD-03).
- Security: the code viewer, the code tree, the code diagram and the import checks no longer show or read the project's own `architecture/` and `.dp/` folders or BMO's hand-off folder when the code folder holds them (SEC-02).
- Security: a secret behind another key on the same line, or anywhere in an object that names it, is masked in prompts (COD-03).
- **Security: secrets in a file with Windows line ends are masked like in any other file.** Before, many went to the LLM whole or in part, such as the values of a Kubernetes Secret and passwords of several words; the preview showed them. If you sent such a file to an LLM, change the secrets in it (COD-03).
- Security: a secret is also masked on a line of its own under a nested key, in a list, in quotes over several lines, and behind a `\` (COD-03).
- Security: text that `dp check`, `dp find`, `dp help`, `dp context`, `dp plan`, `dp import`, `dp scan` and `dp bmo run` print shows control and direction characters as spaces (COD-03).
- A table, topic or field that is only named like a secret, such as `credentials`, no longer stops an export or an import, and `className` or `span` is no longer masked (COD-03).
- A folder that only leads to one other folder no longer counts toward the scan's depth, so projects with long package paths give components without a setting (COD-02).
- JavaScript and TypeScript imports in comments no longer draw lines, `import("x")` does, and `./x.js` finds `x.ts` (COD-06).
- Changed lines in backtracking are those of the version shown (COD-04).
- A relationship is no longer marked as contradicted when dp could not read the imports (COD-02).
- A git version of a code folder that is a subfolder of its repository is no longer empty (DRF-05).
- In a draft, a file can be mapped to an element whose code path is `.` (DRF-02).
- A scan is refused, and BMO reads no file, while dp cannot read the import's intake. Before, they went on as if no path were closed (COD-03).
- Label suggestions that come back through the Import page's hand-off replace "Uses" (COD-02).
- An import for one container no longer lists the components of other containers as missing (COD-02).
- An import with a relationship that asks for an ID is no longer refused because an earlier relationship of the same file took it (COD-02).
- A changed scan file with an absolute path no longer hangs the Import page.
- The draft of a container with thousands of files is made in seconds; with 10,000 files it took about 50 (COD-02).
- A long prompt to Ollama is no longer cut without an error (COD-16).
- Choosing another provider for BMO no longer keeps the typed address, so a key cannot go to the old one (COD-08).
- The form "About this system" refuses a text that looks like a secret, because its answers are committed with the project (COD-03).
- A hidden value that was ticked to go to the LLM as it is can be unticked again, and its tick box in the chat can be seen (COD-03).
- An empty secret in an `.env` file no longer hides the name on the next line, or the "#" of a comment there, from BMO (COD-03).
- BMO's run log is ignored by git from the first run with your own agent (COD-09).
- Connecting an LLM works in a browser where "my own agent or chat app" was chosen before (COD-08).
- The header of an answer names the provider and the model, and a person whose role may not run BMO is told where that is set (COD-08).
- `dp bmo status --runtime` no longer says that a run is possible when Ollama does not answer (COD-16).
- Arrow keys move a box by 10, and by 40 with Shift, as the help card says. Alt+Left and Alt+Right go back and forward.
- A line can be drawn from the dots of a selected box, one Undo takes a resize back, and a double-click anywhere on a line opens its connector (CAN-06).
- A result of the help card's search opens and shows its text (COD-14).
- The bell, and a chip in one of BMO's answers, open a comment thread about a line on a diagram that draws the line, also when the thread is resolved (CAN-11).
- A rejected item in Review import has no Accept button that fails, and opening a draft makes no request that must fail (COD-03).
- A project started as a copy of another one gets the files attached to its model (HUB-01).
- No false "Saved, but the view could not be refreshed" after leaving a project for the home page of a hub (HUB-04).
- System Testing: the demo's payment call waits while a person holds it, and a point in front of another open point no longer gives up while dp holds the call (RUN-06).
- Drafts and decisions carry the date of this computer, not the UTC date (DRF-02, REC-04).
- An opened commit in History says how many changes it leaves out (DRF-06).
- A static export no longer says that a decision rests on an item that is "Not in the checklist" when the checklist was left out (PRO-18).
- `dp export html --without local-paths` also takes the path out of the title and the note of a decision's link (PRO-18).
- Buttons in the panels keep their words whole at the normal width, and a sticky note's row shows plain text (CAN-05, REC-03).
- The demo's notes no longer cover the Payments Service box.

### Changed
- The Import page starts with the guided import. The other steps are under **Advanced**, each marked "no LLM" or "needs an LLM" (COD-17).
- **A project scanned before needs one new scan** (COD-02).
- The import's readiness report counts and names what is left. The estimate in minutes and the percent are gone, also from `dp scan --json` (COD-02).
- `dp check` warns about a code path that leads into the project's own folders, which no reader of code opens. With `--strict` the warning fails the check (SEC-02).
- The review of an import says "You accepted this; dp could not check it" where that is so (COD-03).
- A folder that is added to a hub with its own accepted roles or "not a secret" list needs a confirmation (HUB-01).
- Security: a `GET` or `HEAD` to `/api/*` that a browser sends from another site or another port of this computer is refused with 403. The app, the CLI, scripts and typed addresses are not affected (SEC-01).
- A question to BMO can name up to 50 objects (10 before), and the chat has no fixed limit on code: it follows the model's context window (COD-09).
- Ollama is asked to refuse a prompt that is too long, and the cloud models in dp's table have a window limit in place of the budget refusal (COD-16).
- What BMO reads about an object says when each of its relationships is used and what data it accesses (COD-11).
- `dp users remove` also deletes the person's stored conversations (COD-09).
- A code file at a hidden path is shown masked in every version (SEC-02).
- Model files saved by 0.10.0 open in 0.9.0, which keeps key code. 0.9.0 asks for a scan of its own, refuses an import file with key code, and refuses a `.dp/bmo.json` that holds the new settings for the context window, the keep-alive or the `openai-compatible` provider (STK-04, COD-16).

## [0.9.0] - December - 21 - 2026

### Added
- **Reference notes** (REC-06): a library of patterns and anti-patterns, one per project and one for the whole hub, with 15 starter entries.
- Decision records can link to a web page, a repository file or a file on this computer, and have a Compliance section, cited assumptions and Markdown in their prose (REC-04).
- A person with `decision.propose` can file a decision for review (REC-04).
- Assumptions can be marked wrong, and decisions that cite a wrong assumption are flagged (REC-05).
- `dp check` notes decision links to local files that are not on this computer, and `code:` links to missing files (REC-04).
- The Decisions page has a topic filter (REC-04).
- Ctrl/Cmd+K search finds pages, and "ADR" finds the Decisions page (REC-04).
- Reference notes are in the static export; `--without library` leaves them out, and `--without local-paths` keeps only the file name of a decision's `local:` link (PRO-18).
- **Attachments** (REC-07): images and files can be added to comments, replies, decisions, elements, relationships and diagrams, and notes, sticky notes, decisions and reference notes show them as `attachment:` images and links. Each file is up to 10 MB, a project holds up to 500 MB, the type is checked from the file's bytes, and adding one needs the `attach` permission.
- **Files on this computer** (SEC-03): a reference to a file on this computer can be opened with **Open** in the default app, where `dp serve` serves one project on this computer (macOS and Linux), and its path can be copied with **Copy path** everywhere.
- Types of file that open on this computer can be added per project on the Roles tab; they count only on the computer where they were saved (SEC-03).
- The code viewer labels the original and the planned file, with Planned change, Original and Compare tabs and **Open in your editor** (DRF-02).
- BMO lists attached files and reads text files after masking, and can read one picked text file on this computer for one run (COD-11, COD-03).
- `dp check` reports stored files nothing uses, a store near its cap, missing files, and when no role holds `attach` (REC-07).
- The static export lists attachments, a stored file by its name and a file on this computer by its path, and leaves the files out; `--without local-paths` keeps only the file name of such a path (REC-07).
- **Data access letters** (MOD-17): data access on a line is set with C, R, U and D. An old write reads as C, U and D until its letters are chosen.
- **The Data access page** (MOD-17): shows people and containers by data, with their own letters and the letters they can reach, filters, the path behind each letter, and a CSV download.
- `dp check` warns about sensitive data a person can delete, data nobody creates, and data that neither end of a line lists (MOD-17).
- **Conditions on lines** (MOD-17): a flag, a value and a text, shown as a chip, with a Show lines filter.
- **Variant flows** (MOD-17): variants are grouped in the flows menu, the flow player has tabs that keep the step, and there are Compare with and Make a variant actions.
- BMO and `dp diff` describe data access letters and conditions in words (MOD-17).
- Technology on lines can be turned off per diagram with the "Technology on lines" checkbox in the diagram panel; it stays on by default (CAN-06).
- An element with no owner of its own shows its nearest ancestor's owner, marked "Inherited from <ancestor>" (MOD-18).
- Tag groups take a description, shown as a tooltip in the sidebar, the overlay dock and the panel's tag selects (STK-04).
- "Appears in" in the element and relationship panels lists each diagram, flow and connector diagram that shows the object, and opens it with the object selected (MOD-08).
- `dp export csv` and "Elements as CSV" in the Download menu give one row per element, with its parent, technology, owner and one column per tag group (PRO-24).
- A "Used by N" badge and list on an element that three or more software elements use (MOD-02).
- Ctrl+S and Cmd+S say everything is saved, or name the form that is not, and never open the browser's Save dialog (CAN-12).
- Recent versions and comparisons come first in the version picker, per project and per person (DRF-04).
- `dp serve --log-requests` writes one JSON line per request on standard error, with the route pattern and never a value from the path, query string, header, cookie or body (HUB-04).
- "Open in catalog" on a linked copy, and the copy's name on the Catalog page's usage chips (HUB-06).
- For contributors: a tuning panel for the layout limits under `npm run dev` (CAN-05).
- **"Since you looked" in the bell** (CAN-11): new comments and replies by others, a draft someone else changed or that fell behind main, decisions that need a look, and open questions from BMO. Each row opens what it names and can be dismissed, and Clear empties the list. Your browser keeps what you have seen; the server keeps no record of who read what.
- An "N new" pill on the home page's project cards, for projects with something you have not seen (HUB-03).
- `dp check` prints an information line with the comment counts, and `dp check --json` prints the whole result as JSON with the same exit codes (REC-01).
- `dp diff` prints how many comment threads and replies are new since the base, and `--format json` carries them as `comments` (REC-01).

### Fixed
- In the BMO chat opened from an object's menu, typing right away no longer puts the first letter before the object's name.
- On a narrow canvas, the navigation bar's buttons wrap onto a second row instead of running under the search, lens and bell bar (CAN-05).
- The BMO settings say that who may run BMO is set on the Roles tab of People and permissions, which they called "coming soon".
- Security: BMO's reading of notes, sticky notes, comment threads, the Markdown headings of its docs block, and the cleaning of a sample payload on a relationship or a stage, a reference note and a decision field now take linear time. Before, one such value with a long run of white space could hold the server for seconds to hours.
- System Testing's "save as example" no longer cuts a long body without a word: it says the sample is too long and saves nothing (RUN-01).
- A code file over 1 MB at a git version is refused with its size instead of being shown cut off (SEC-02).
- Security: more long runs of white space no longer hold the server: notes, flow-step samples, BMO's cite parser and trailing line feeds, Markdown and help headings, the import readers and the code level's function finder are read in linear time.
- Security: a link inside a draft's planned code no longer leads to a file outside the draft.
- For contributors: under `npm run dev`, changes (sign-in included) are no longer refused as cross-origin.
- Security: for contributors, the dev server (`npm run dev`) no longer answers CORS requests from pages on other localhost ports.
- `dp check`, and `dp diff --exit-code`, print all of a long result to a pipe before they exit with 1. On macOS the output stopped at 64 KB.
- A project whose old single `comments.json` or `checklist.json` holds more than about 120,000 records lists them. Before, listing them failed.

### Changed
- `#` lines in decision front matter are kept (REC-04).
- Decision numbers are allocated across open drafts, and renumbering is shown on apply (REC-04).
- BMO packs drop the query strings of web links.
- dp no longer changes code files on main: code edits are planned in a draft and written when it is applied (DRF-02).
- A hub passes request bodies on as bytes.
- The hub's Data page and home page show readers and writers by their letters; "Written by several" on the home page and "Several writers" on the Data page count C, U and D, old writes included (HUB-06).
- Samples on relationships, stages and flow steps are capped at 1,000 characters (8,000 before, and flow steps had no cap). An older, longer sample is kept, and `dp check` warns about it (RUN-01).
- A code file over 1 MB is refused with its size in bytes when it is saved or opened (SEC-02).
- Error lines written while answering a request name the project (in a hub) and the signed-in person (HUB-04).
- The app's screen-size limits live in one file and the CSS follows it; nothing changes on screen (CAN-05).
- With sign-in on, a draft records the last change by someone other than its author (`changed` in `draft.json`), so the author is told (DRF-03).
- Escape in the bell gives focus back to the bell button, and after the log's Clear focus stays in the panel (CAN-11).
- Files saved by 0.9.0 open in 0.8.0. 0.8.0 keeps the new sidecar keys (technology on lines turned off, tag group descriptions), but drops a line's C, R, U and D letters when it edits that line's data access, and a draft's `changed` when it saves the draft's details (STK-04, MOD-17, DRF-03).

## [0.8.0] - December - 19 - 2026

### Added
- **BMO answers cite their sources** (COD-09, COD-11). A text answer (explain, ask, challenge, draft summary) is a list of statements, each with citations that dp checks against what it sent: objects of the model, code lines, decisions, notes, docs and scan facts. A statement that names something without a valid citation is held back under "N claims without a valid citation", and the answer is labelled "BMO · model · N of M statements cited · not checked by a person".
- **Citation chips** open the object, the code file at the cited lines, or the decision, inside dp only.
- **One fixed prompt template per situation** (COD-10), shown by name and version in the preview and the run log. Every prompt starts with a manifest of what it holds and what was left out, and why.
- BMO can read the repository's Markdown docs under the code folder, through the same file gate as code.
- `docs/determinism.md`: what dp computes and what BMO proposes, per feature, and the BMO harness section (what steers BMO before it answers and what checks it after, with the gaps).
- **`dp bmo eval`** (COD-10). Fixed evaluation cases for every BMO task, shipped in `demo/bmo-eval/`, scored on cites, expected facts, expected unknowns, forbidden references and complete replies, never on wording. `--canned` scores the shipped answers with no network; `--preview` writes every prompt and one combined hash; `--yes-send HASH` sends exactly those to the configured backend (or reads a hand-off's results) and writes a report to `.dp/bmo/eval/`.
- **Sticky notes** (REC-03). Short Markdown cards on a diagram, stuck to an object or a line (they follow it) or to the diagram, stored in the model (`dp.stickies`), with drafts, undo, merge, `dp diff`, History and the static export. The Notes page lists every object note and sticky note.
- Placed comments anchor to the box they are dropped on (REC-01). Applying a draft offers to delete the comment threads about objects it removes.
- BMO reads every object note and sticky note, and the comment threads of people who can edit (others when picked), each comment labelled not reviewed. New cites: `sticky:` and `comment:`.
- **`dp context`** prints what BMO would be told about an object or diagram, as Markdown or JSON (COD-14).
- **BMO with no LLM** (COD-14): `find`, `help`, `show`, `notes` and `decisions about` in the chat, and `dp find` and `dp help` on the command line. The **Use an LLM** switch turns every prompt off.
- **Help about dp**: a search over dp's own docs (`dp help`, the help card) and "Ask about dp" with cited answers.
- **BMO without an API key** (COD-08). Every task, the chat included, can go through your own coding agent or chat app: dp writes the prompt to `architecture/import/handoff/bmo/`, reads the answer back from `result.json` or a pasted reply, and checks it with the same validator, citation check and hash as a direct run.
- **A "Connect an LLM" card** when a feature needs an LLM, and a quiet home-page line "BMO has no LLM yet: Connect". "Not now" and your choice are kept on this machine.
- The BMO status says how BMO reaches an LLM (direct, hand-off, command or none), with a Test button per route.
- The paste box names what is wrong with a reply (cut off, no JSON, invalid JSON with its line and column, several blocks) and gives a sentence to paste back to the chat app. The prompt's size is shown against a chat app limit you set.
- **The command backend.** dp runs your own agent program from a list of arguments, with no shell, a cleaned environment, capped output and a timeout. Set it with `dp bmo set --backend command --command-arg ...` or in the BMO settings; a command runs only once it was accepted on this machine.
- The preview lists each hidden value by file, line and key name (never the value). "Send as it is" for one value or the whole run is covered by the hash, and a per-project "not a secret" list holds key names.
- `dp bmo run --read-result` and `--question`; `dp bmo set --command-arg`, `--command-timeout`, `--clear-command` and `--accept-command`.
- Routes `POST /api/bmo/handoff`, `POST /api/bmo/handoff/result`, `GET` and `PUT /api/bmo/not-secret`, `POST /api/bmo/test` and `POST /api/bmo/command/accept`.
- The demo's `demo/bmo-example/` and the tour section "BMO without a key".

### Fixed
- A model line whose id held a word such as "session" or "token" was masked as if it were a secret.
- Line numbers of a code excerpt stay right after a masked multi-line secret.
- BMO answers that cite a sticky note or a comment were refused by the answer check; one list of cite kinds now feeds the schema and the check.

### Changed
- BMO's text templates are versioned per situation (prompt version 2.1.0); an import file written for 1.0.0 gets a warning.
- Temperature 0 and a seed are sent where the provider takes them (Ollama; older OpenAI models), and the run log records what was sent.
- The BMO run log records a cut-off answer apart from other failures, and an evaluation send carries its combined hash.
- BMO's suggested labels replace a relationship's current description when a person accepts them in the import review (COD-02); the review shows the old label.
- "Not in this version" tells deleted from still in main or a draft.

## [0.7.0] - December - 19 - 2026

### Added
- **Roles per project** (SEC-04). Each project defines its roles in `architecture/roles.json` with 17 permissions; Architect, Engineer and Viewer are editable presets with the rights they had. Each role names its default lens.
- **A changed role file takes effect only after it is accepted** (SEC-04): `dp roles accept`, or Accept on the page; until then nothing it grants applies, and the bell tells the people who manage the project. `dp roles list` shows a project's roles.
- **The People and permissions page.** Who holds which role in which project, what each role allows in plain words, the hub permissions, add a person with a one-time password, reset a password, remove a person. Every change is shown in words before it is sent, and a refusal says why.
- **"What can I do here?"** in the user chip, and "What can X do here?" for each person.
- **"Only people I add"** (SEC-05) when making a project in a hub with sign-in on: nobody else has access until given a role, people added later included.
- `dp users hub NAME --set LIST` sets a person's hub permissions; routes to manage people and roles; role changes show in History and `dp diff`.
- **Remove a project from a hub** (HUB-05) on the home page, for people who hold `hub.admin`: remove it from the hub and keep its files, or, in a separate confirmation that lists every path first, also delete its files. The whole folder goes only for a folder dp created inside the hub (`"madeByDp": true` in `hub.json`); otherwise only `architecture/` and `.dp/`. Deleting never follows a link. Routes: `GET /api/hub/projects/:id/removal` and `DELETE /api/hub/projects/:id`.
- **A new project as a copy of another project**: the model and its decision records, without roles, comments, drafts, history or code (`POST /api/hub/projects` with `template: "copy"`).
- **Static HTML export** (PRO-18). `dp export html` writes a read-only snapshot of one project (the model on disk, or a git commit with `--model ref:REF`) as a folder that opens in a browser with no server, from a web host or from disk. Without `--yes` it prints a report of what the export holds and writes nothing; `--without` and `--with` choose what goes in; a secret-looking value or a hiding rule refuses the export.

### Fixed
- BMO's masking no longer hides a database column type (such as `VARCHAR2(128)`) next to a column named like a secret.
- A committed file name with a line break can no longer make dp read content from outside that commit when it shows or exports an older version.

### Changed
- The hub permission `admin` is split into `hub.admin`, `credentials` and `bmo.settings`.
- BMO's `allowedRoles` becomes the permission `bmo.run`. An old list is moved into the roles once, at the first writable start, which may create `architecture/roles.json`.
- The Overview lens is removed; each role names its default lens instead.
- The catalog sync runs only for people who may open the project.
- A credentials backup restore needs `bmo.settings` when the backup carries BMO settings.
- `hub.json` keeps fields dp does not know when dp writes it.
- A new hub project that does not adopt an existing model clears any role a person still held for its ID from a removed project. Adding back a project made with "Only people I add" with that box ticked keeps the roles its people had there.
- The demo's sample values use placeholders instead of token-shaped values.
- A users file and a `hub.json` from 0.6.0 work unchanged.

### Remove
- `dp bmo set --roles` (who may run BMO is now the `bmo.run` permission of each role).

## [0.6.1] - December - 16 - 2026

### Added
- **Test connection for LLM credentials** (SEC-06). The Credentials page and `dp credentials test` check a Claude API, OpenAI API or Ollama credential with one free call and show the answer and when it was last tested.
- **Back up and restore credentials** (SEC-07). `dp credentials backup --to PATH` and `dp credentials restore PATH`, and Back up and Restore on the Credentials page, write and read one passphrase-protected file that holds the key, the sealed values and the BMO settings.
- **Colours for several boxes at once** (CAN-04). With two or more boxes selected, the panel sets their colours in one undo step and shows "mixed" where they differ (`POST /api/styles`).
- **A warning before unsaved work is lost** (CAN-11). Every form with a Save button warns before you leave it, also on browser Back, and Delete asks first while a note is being written.
- **Files dp could not read are listed** (REC-01, REC-05). The comments panel, the checklist and the bell name any comment or checklist file dp could not read; dp never writes over such a file.
- **Ratings in quarter steps** with a number field (1 to 5 in steps of 0.25), and **a custom backtracking window** of 1 to 365 days (COD-04).
- **Package contents check.** CI checks that the npm package holds only `dist/`, `static/`, `demo/`, `package.json`, `README.md` and `LICENSE`, and none of dp's local folders, credential or settings files, PDFs or sourcemaps.

### Fixed
- The home page and the top-bar badge count the same decisions, on the server's day (CAN-10).
- A slow double-click on a box name goes inside the box instead of renaming it; the Move dialog works with the arrow keys; hub pages work after the open draft was deleted.
- A recent commit behind one with an old committer date is no longer lost from backtracking.
- BMO's direct backend stops reading an answer at its size cap.
- A read-only server no longer writes "last used" to the credentials file when BMO runs.
- Lens section names dp does not know, such as `work` from 0.6.0, stay in `designperspectives.json` instead of being dropped on the next save, so files from 0.6.0 save back unchanged.

### Changed
- **BMO is on by default** (PRO-01, COD-08). The default backend stays handoff, so nothing is sent until an LLM is connected and a preview is confirmed; a run without one says "This needs an LLM: connect one". A `.dp/bmo.json` saved by 0.6.0 with BMO off stays off.
- **Credential values are always sealed** (SEC-06): with `DP_SECRET_KEY`, or with a key file dp makes in `~/.config/dp/` (or `$XDG_CONFIG_HOME/dp/`). Values saved as plain text are sealed the first time a writable dp opens them. The last four characters of a value are no longer stored or shown.
- New credentials use the providers anthropic, openai, ollama, github, gitlab or other (anthropic by default). Managing credentials is the `credentials` permission (architects); on a read-only server a signed-in architect can list and test them.
- **Comments are one file per thread and the checklist one file per item** (REC-01, REC-05). An old single file is split on the first change and kept as `*.json.migrated`.
- Comments can be up to 6,000 characters, with a hint near the limit.
- Ratings are 1 to 5 in steps of 0.25; any other value is refused, never cut.
- Backtracking shows a file's last 3 commits within the window, and the window is 7 days by default.
- Style changes for several objects merge into each style.
- The npm package no longer ships sourcemaps (they pointed at TypeScript files the package does not hold).

### Remove
- **Linked work**: `dp work`, `dp integrations`, the Work pages, report import, status refresh from external tools, tool connections and the work overlay. A `dp.work` property or a sidecar `work` key in an existing model is kept and not shown; `.dp/integrations.json` is no longer read.

## [0.6.0] - November - 17 - 2026

### Added
- **The code level shows connections** (COD-05). A component's C4 code diagram also shows the parts it talks to, as faded boxes, with each line going to the file where a call leaves or arrives. Set the files on a relationship (**Files at the ends**: *Leaves from file*, *Arrives at file*; `dp.code.from` / `dp.code.to`), or let the tool guess them from imports. A set file is drawn solid, a guess dashed, and an unknown file dotted. `GET /api/code/files?owner=<id>` lists an element's files.
- **Notes on a diagram** (REC-02). Right-click empty canvas and choose **Add note here…** for a comment, idea or question placed on the diagram. Drag it to move it, and click it to open the thread.
- **Shape lines by hand** (CAN-08). Select a line and drag any piece of it. A straight line gets a corner where you drag it, and a curved line bends from there. **Reset line shape** (line menu, or double-click a handle) goes back to automatic. Corners move with the line when both boxes move.
- **Edit several boxes at once** (CAN-04). With two or more boxes selected, the panel edits owner, symbol, technology and tag groups for all of them in one undo step (`POST /api/elements/update`).
- **Edit connections from the element panel.** Incoming and Outgoing rows can be edited in place (description, technology) or deleted, and a connection can be added from there.
- **BMO chat** (COD-09). **Ask BMO…** opens a chat beside the diagram. Type `[` to refer to an object (`[Internet Banking System]`). Each message shows what will be sent and goes only when you confirm it.
- **Flow steps show input and output.** The current step shows what the sender sends and what the receiver gets, where the data came from and where it goes next, the files at both ends, endpoints, data read or written, stages, sensitive data and open work. Each step in the list has a one-line summary.
- **Tooltips.** Hovering a box, a symbol, a badge or an icon button shows what it is.
- **System Testing mode** (RUN-06). Click **Test** in the toolbar to see live HTTP calls on the diagram and change them before they reach their target. An intercept point is a port on 127.0.0.1 that forwards to the target; a breakpoint on a line, object, flow step or pipeline stage pauses a call, which can be changed, continued, dropped or answered by hand. The run log keeps the newest 200 calls, and a trace file picked in the mode is drawn on the diagram. Only architects and engineers can use it, and it is for local or test targets: plain HTTP/1.1 only, and not against a draft. In a hub each project has its own testing session.
- **A runnable demo system** (RUN-09). `dp serve --demo` also starts five small services on ports 4200 to 4204 (a banking page, an API, a payments service, a mainframe stand-in and a fraud service). Each calls the next over real HTTP, so System Testing mode has live calls to pause in the demo. The services ask dp where to send each call, so an open intercept point takes effect at once. If a port is in use, dp says so and starts without it. `demo/web-app/` holds the page.
- **Address it runs at** (RUN-07). An element can carry the address it runs at (`dp.run.url`, http or https, host and port, no path). System Testing forwards to it, and a relationship's target is the address of its destination or of its nearest parent that has one.
- **Notifications** (CAN-11). A bell at the top right, in a project and on the hub pages. It lists what waits now (a model that did not load cleanly, drafts behind the main model, decisions that need a look; each opens what it names) and the errors and notices shown earlier in this tab, so a message that was dismissed or went by can still be read. A count shows what is new; **Clear** empties the list. Nothing is stored: the list is gone when the tab is reloaded.
- **New project asks before it uses a model that is already in the folder** (HUB-02). `POST /api/hub/projects` answers 409 for a folder that holds a model, and uses it only with `adopt: true`; the dialog asks first and says that nothing is made from the template.
- **Colour of its own** (MOD-15). Lines are coloured by connection kind, or by the technology when no kind is set (HTTPS, SQL, Kafka, SFTP ...), and kinds that are easy to confuse also have a dash pattern. Each pipeline (a connection with stages) has its own hue, shared by its line and, inside it, its stages, which get stronger along the pipeline. A summary line takes a colour when every relationship behind it has the same kind. Boxes have a quiet tint of their kind. A hand-set colour and an overlay come first. **Colour** at the bottom left of the canvas is the legend and the switch to turn it off.
- **Checklist** (REC-05). **Checklist** in the top bar, or the **L** key, opens a list beside the diagram. Two starter lists are included: *Starting a project* and *Importing a codebase*. Items dp can check itself tick themselves for the version on screen: people, containers, descriptions, technology, labels, code paths, decisions, flows, model problems, the intake, the scan, final import levels, unverified import items and unmapped files. A failing item shows what fails, one object at a time. Add, tick, skip, answer, edit in place, link to the selection, move between sections, delete, and clear done items. **Add to checklist…** is on the right-click menu of a box, a line and the canvas. The list is stored in `architecture/checklist.json`, next to the model and not part of it. Architects and engineers change it; viewers read it. Routes: `GET/POST /api/checklist`, `PATCH/DELETE /api/checklist/:id`, `POST /api/checklist/starters/:id`, `POST /api/checklist/clear`.
- **BMO's questions reach a person** (REC-05). An import used to drop the `questions` and `assumptions` in its file. They now become checklist items. Answers typed on the checklist count as typed text in the import review, so a note that quotes one is found. They also go to BMO in its next turn and are kept after the draft is applied or discarded. An import's answer reports `checklistAdded`.
- **Linked work on anything, live status from four tools** (WRK-02). Linked work can be pinned to an element, a relationship, a diagram, a flow or the project. **Refresh status** reads GitHub, GitLab (gitlab.com and self-hosted), SonarQube and SonarCloud, and Jira, on request only. Other tool addresses are kept in `.dp/integrations.json` (architects only; `dp integrations`, the Credentials page, `/api/integrations`). CI pushes findings with `dp work import` (SARIF 2.1.0, GitLab Code Quality JSON, SonarQube issues, or a small dp JSON format), which needs no network. A push that changes nothing writes nothing.
- **Work page** (WRK-03). **Work** in the toolbar lists every linked work item with what it is pinned to, with filters and grouping by target. **Link work…** on a box, a line or the diagram background opens it with that target chosen. Diagram and flow panels have a "Linked work" section.
- **How it works and the severity mapping** (WRK-04). The Work page's **How it works** view explains where status comes from, how it changes and how CI brings findings in. It also edits the model's severity mapping: SARIF score thresholds and levels, GitLab Code Quality, SonarQube and Jira priority names (a site's own names can be added). The mapping is stored in the sidecar as `work.severity`, so drafts and reviews include it; `PUT /api/work-settings`.
- **Work across projects** (WRK-05). **Work** in the hub pages' left rail (`#/work`) lists the linked work of every project you may see, with totals, a chip per project and filters; each row links to its project, box or diagram. `GET /api/hub/work`.

### Fixed
- **Interaction fixes** (MOD-10, CAN-10): small interactions that did not work as expected. Each has a browser test.
  - **Panel text fields.** Escape drops what was typed (it used to save it). Enter saves once (it used to send the change twice, which also wasted an undo step). A name the model refuses (empty, or already used) goes back to the name the box has.
  - **Messages are always on top.** A success or error message used to be hidden under the Decisions and Import pages and under the Backtrack screen.
  - **Hub home page.** A project that was added in another tab, by a colleague or from the command line now opens from its card: the page asks the server about a project it has not heard of, and the rail refreshes when the window gets the focus. A link to a project that does not exist says so. The card shows its contents once, the header says "1 project", and "and a shared catalog" shows only when there is one. A create whose answer is lost still shows the project. A refresh that fails keeps the page that is loaded; a first load that fails has a **Retry** button (home, catalog, credentials).
  - **A diagram that is gone.** Only a missing diagram (404) opens the landscape, with a notice, and Back no longer lands on the missing diagram again and again. Any other failure shows an error and stays.
  - **Selection.** After an undo, a redo or a change made elsewhere, a box that no longer exists is not left selected with an empty panel.
  - **Keys.** Escape, fit and zoom work for a viewer and on a read-only server. Ctrl/Cmd+C copies marked text when a box is selected. F2 on a line and **Edit details…** focus the field every time. Escape and a click outside close the download and BMO menus. Enter adds a connection from the element panel and confirms the Move dialog's filter.
  - **Lists in the panel.** The remove button takes away a new, still empty row. A note typed for a rating is kept when a star is clicked next. A details table no longer loses what is being typed when an earlier save comes back.
  - **Overlay dock.** A second click on a value chip closes its menu, Escape closes it, and the Changes panel closes when the comparison stops.
  - **Copies.** A box copied on one diagram and pasted on another is shown where the copy is. The panel's **Duplicate** selects the copy, like Ctrl/Cmd+D.
  - **Pages over the diagram.** Picking the diagram that is already open (sidebar, breadcrumb, search) closes the Decisions or Import page.
  - **Decisions.** The top bar, the filter and the list count "needs a look" by one rule, proposed decisions included (CAN-10). Leaving the editor with changes that are not saved asks first. While System Testing is on, the Decisions and Import pages, the sidebar and the dock are read-only like the rest.
  - **Import and BMO.** The review of one import draft no longer shows the items of the draft opened before. A flow or a decision in the review opens that flow or decision. A run refused because BMO is off or a setting is wrong says that, not "the model changed". The prompt for your own coding agent goes when the level changes, and **Create draft** empties the box so a second click cannot make the same draft again.
  - **Other.** Deleting a lens that is not in use keeps the lens in use. Clearing a draft's branch resets what the coding plan is checked against. A step added to a flow clears the pick. Credential forms cannot be sent twice. The rail shows "viewer" on a read-only hub. The tab title names the diagram and the project. A broken `%` in the address no longer stops the app. Counts read "1 step", "1 day ago", "1 level".

### Changed
- **macOS and Linux only** (STK-01). dp runs on macOS and Linux; the Windows code paths are removed (the browser opener uses `open` or `xdg-open`, and the CI script no longer sets a Windows shell).
- **A diagram's cost is the cost of what it is about** (MOD-09). A container diagram shows the system's own monthly cost (for example $8,690 for Internet Banking System, not the $33K of everything drawn), with costly boxes around it in an "Outside this system" row.
- **Comment kinds have their own colours:** comment blue, idea green, question amber, on the canvas pins as well.
- **Near-straight lines are straight** (CAN-08). A jog of a few pixels in a planned line is removed, and a line dragged to within a few pixels (or 2°) of straight snaps straight.
- **A change by hand moves only what it touches** (CAN-03). Dragging or nudging a box, or adding or removing a line, redraws only the lines at the boxes that changed; every other line and label stays where it was. Every line is planned again only when a diagram opens and when you choose Auto-layout, Make room or Spread out.
- **Repository layout** (STK-07). The root holds only `README.md`, `LICENSE`, `package.json`, `package-lock.json` and `.gitignore`; tool settings are in `config/`; the changelog and the one contributing, conduct and security guide are in `docs/`. The demo tour, example CI jobs and the demo credits (formerly `NOTICE`) are in `demo/`. Tests are in `tests/unit/` and `tests/browser/` (`npm run test:browser`, formerly `test:e2e`), and `tests/TESTS.csv` lists every test (`npm run test:list`).
- **Readable file names.** The built UI is `app.js`, `app.css` and `diagram-layout.js`, revalidated with an ETag instead of cached for a year. Unclear source files are renamed (for example `ops.ts` → `modelEdits.ts`, `src/bmo/` → `src/assistant/`).
- **The address an element runs at** is `dp.run.url` (RUN-07); it was `dp.ui.url`.

### Deprecated
- `dp.ui.url` is replaced by `dp.run.url`. The old key is still read, and a write removes it.

### Remove
- **The live UI inspector and the old demo web app** (RUN-05). The **Inspect live UI** button, `POST /api/ui-proxy`, `POST /api/inspect`, and the old single-process demo web app (which wrote its own traces) are gone. The demo system (RUN-09) replaces the web app, and System Testing mode replaces the inspector.
- `--allow-ui-host`, replaced by `--allow-target-host` for System Testing.

## [0.5.0] - November - 16 - 2026

### Added
- **Code import** (COD-02). `dp scan` reads a code folder for dependencies, Dockerfiles, compose services, folders and imports. It uses no network and no model. `dp scan --plan` prints a readiness analysis: per C4 level, the candidates, what is decided and what is left.
- Intake: the answers the code cannot give (the system, its users, what to leave out, the scan limits), kept in `architecture/import/intake.json`.
- Import file (JSON, schema v1) with a JSON Schema (`dp import --schema`), errors that name their field, and checks against the model and the code (`dp import --check`). `dp import FILE` makes a draft. Nothing reaches the main model until its items are accepted and the draft is applied.
- Re-import keeps hand edits. The importer records what it wrote in `architecture/import/ledger.json`, so a field a person changed is kept and reported.
- Review level computed by the tool: each item is verified, partly verified or unverified. Accept each item or all verified items; reject, verify again or give a note for BMO. An item that is not verified says why (a person's note is quoted with the reason it did not count) and what the reviewer can do.
- Import page (**Import code** in the navigation bar): scan, readiness table, intake, bring in one level (own coding agent, pasted file), from a description, better labels, and the import drafts.
- The demo gains manifests (a Dockerfile, `requirements.txt`, `package.json`, a compose file and a sample environment file) and an example import file, `demo/import-example.json`.
- **BMO**, the optional assistant (COD-02, COD-08). Off by default. Seven tasks: import a level, a model from a description, explain a diagram, element or relationship, challenge a diagram, propose a decision in a draft, summarise a draft, suggest labels.
- Two ways to run BMO: *handoff* (dp writes the prompt and files, and calls no model) and *direct* (the Claude API, the OpenAI API or a local Ollama, with a key from the credentials store).
- Preview before send: the sheet shows the exact prompt, the files, their size, how many values were hidden, and where it goes. A run needs the same hash as the preview.
- BMO settings in `.dp/bmo.json` (outside git): backend, provider, model, endpoint, credential, the roles allowed to run it and a token budget per run. Hubs keep their own settings.
- Run log for direct runs in `.dp/bmo/runs/`.
- Commands `dp scan`, `dp import` and `dp bmo` (`status`, `set`, `run`). Routes under `/api/import` and `/api/bmo`.
- Security: review levels come from what a person typed or from files that can be checked, never from the file's own claim. A note counts only when its words appear in the intake, the feedback or the description a person typed. A cited scan fact counts only when it is about the item.
- Security: links are followed before the rules are checked. A symlink is resolved, and then the must-not-open, deny-list and hidden-path rules apply to where it points.
- Security: one secret detection runs before anything is sent or saved, with a wide list of secret names. An import file or a decision that holds a secret is refused. The detection has a stated limit (see `docs/CONTRIBUTING.md`).
- Security: fail closed. An import draft whose review file is missing or unreadable is not applied, and with no accepted item nothing is applied. A code edit cannot be written under `architecture/` or `.dp/`.
- Security: only an architect can remove or narrow a must-not-open or scope exclusion, make `scope.include` read more (empty it, or add or change an entry), or raise a size cap.
- Security: `architecture/import/.gitignore` lists the handoff folder and the description a person typed (`files/*.source.txt`).
- Security: a BMO run is confirmed for its destination as well as its prompt: the provider, host and model are part of the hash. The Ollama endpoint refuses link-local and cloud-metadata addresses. Replies are read with a size cap, and a reply in the wrong shape is not repeated.
- Security: the secret scan of PEM blocks and the glob matcher are linear in the length of the text; they no longer backtrack.

### Changed
- `dp check` warns about code that no component maps, once a scan exists.
- A BMO run is refused when its prompt is larger than the budget in the BMO settings plus room for the fixed text and the model: half the budget, and at least 32,000 tokens. The code digest of a run is cut at the lower of the intake's budget and the settings' budget.
- Applying an import draft applies the accepted items only; the rest stay in the draft. `POST /api/drafts/:id/apply` answers `{ok, kept, held}`: `kept` says the draft stays, `held` counts the items left in it.

## [0.4.0] - November - 16 - 2026

### Added
- Draft compare toggle: the draft strip compares a draft **Since it started** (only what the draft changed) or **Against main now** (also what main changed since the draft started) (PRO-15).
- A sample draft in the demo: *Tell customers when a payment is held* adds a container, changes a description, adds a line and proposes a decision.
- Ctrl/Cmd+click adds a box to the selection, as Shift+click does.
- Search (Ctrl/Cmd+K) is a modal dialog with a focus trap.
- Right-angle lines: automatic lines use rounded right angles, go around other boxes and spread their ends along each side of a box. Lines that share a gap are kept apart, and labels avoid other lines (CAN-06, CAN-07).
- Per-diagram default line shape, set in the diagram details panel (`layouts[<diagram>].lineShape`), and a shape for each line (CAN-07).
- Make room and Spread out: move boxes that are too close. They act on the selected boxes when two or more are selected, otherwise on the whole diagram. Each is one undo step (CAN-07).
- "No access" to a hub project: role `none` per project hides the project from that user (projects, home page, catalog usage, history) and refuses every request to it (SEC-05).
- Hub roles per project: a user's role can differ per project (`projects` in the users file, `dp users role NAME ROLE --project ID`); shown on the home page (HUB-07).
- Catalog copies follow the catalog: a change saved to the catalog reaches every project's linked copies at once; the home page lists what was copied where (HUB-07).
- History page (`#/history`): commits that changed the models, with what each changed per project, links to each version compared with its parent, and what is not committed yet. `GET /api/history`. Git stays read-only (DRF-06).
- Linked work status from GitHub: **Refresh status from GitHub** under Linked work, using a stored `github` credential. `POST /api/work/refresh` (WRK-01).
- Home page (`#/home`, linked from the top of the sidebar): a card per project with a picture of its landscape, counts, drafts, problems and last commit (cards or a list); "Needs a look" (model problems, drafts behind main, decisions proposed, due, expired or with a trigger met, and the shared catalog's findings); "Watching" (open revisit triggers and dates within 120 days); the latest decisions. Every item links to its diagram, decision, draft or element. `GET /api/home`, `GET /api/hub` (HUB-03).
- Hubs: `dp serve DIR --hub` serves several project folders listed in `DIR/hub.json`, with one sign-in for all. Requests name the project with the `X-DP-Project` header; the URL keeps it as `pr=`. Architects add a project from the home page (blank or the demo). `dp init --hub [--demo]`, `dp check --hub`. The demo hub (`demo/hub/`) has two projects sharing a customer database (HUB-04).
- Shared catalog: shared people, systems and databases live once in the hub's catalog; projects keep linked copies (`dp.catalog`) whose name, description and technology come from the catalog (Update from catalog, Add from catalog, Link, Unlink). Data: `dp.data` lists an element's tables, topics or buckets (shared on a catalog element, private on a project's copy); `dp.data.access` says which a relationship reads or writes. The Shared catalog page (Data in a single project) shows who uses each shared element, copies that drifted, and readers and writers of each table, flagging tables used or written by several projects. `GET /api/catalog`, `GET /api/catalog/usage`, `POST /api/elements/from-catalog`, `POST/DELETE /api/elements/:id/catalog`, `POST /api/elements/:id/catalog/sync` (HUB-06).
- Integration credentials (architects): kept in `.dp/credentials.json` (mode 0600, ignored by git), encrypted with AES-256-GCM when `DP_SECRET_KEY` is set; values are write-only (a masked hint is shown). Credentials page under the home page; `dp credentials list|add|rotate|remove` with values from standard input; `/api/credentials` routes (SEC-06).
- Decision records. **Decisions** in the navigation bar opens a page listing the model's decisions with filters (status, kind, "needs a look", search), each decision's record, and a form to write one. Six kinds: choice, conditional ("we would choose Q if X held; it does not, so A": the alternatives' conditions can be watched as revisit triggers), deferred (decide by a date), time-boxed (expires), policy (applies to) and reversal (accepting it marks the decisions it replaces as superseded). Each decision is a Markdown file `architecture/decisions/NNNN-title.md` and part of the model: undo, drafts, the change list, `dp diff`, git versions and apply include them; a number used on both sides is renumbered on apply. Element and relationship panels list the decisions about them, with **Record a decision**. `dp check` warns about decisions on objects that are gone. The demo has seven decisions, one of each kind. Routes `GET/POST /api/decisions`, `PUT/DELETE /api/decisions/:id`, `PATCH /api/decisions/:id/status` (REC-04).
- Comments, ideas and questions on diagrams. Right-click a box, a line or empty space and choose **Comment…** (or use the speech-bubble button in the tools bar): write a comment, suggest an idea or ask a question about an element, a relationship or a whole diagram, reply in a thread, and mark it resolved. Boxes with open threads show a pin with the count; lines show it on their label; the details panel shows each object's discussion, and with nothing selected it lists every thread about what the diagram shows, filterable by open, questions, ideas and resolved. Every role can comment, a viewer too; only the author or an architect can edit or delete a note. Comments are stored in `architecture/comments.json` (separate from the model: no undo step, not part of drafts) and are routes `GET/POST /api/comments` and friends (REC-01).
- Sample data on relationships and connector stages (`dp.example`, `dp.format`, and `example`/`format` on each stage in `dp.stages`). Clicking a line shows what it carries; a pipeline shows the sample entering it and leaving each stage, with added, removed and changed fields marked. Up to 8,000 characters per sample. The demo's usage-event pipeline has samples. Flow step examples are pretty-printed when they are JSON, and stand in for a relationship that has no sample of its own.
- Live UI inspector. Give an element the address its UI runs at (`dp.ui.url`), click **Inspect live UI**, and click in the running app: each click lists the HTTP calls it made, the relationships they match (`dp.endpoints` on relationships, e.g. `GET /api/accounts/:id`), what was sent and returned (secret-looking fields masked), the documented example, what follows in the model, and the flows involved. Unmatched calls can be added as endpoints in one click; observed data can be saved as the example. The app is shown through a proxy on a local port; apps on other hosts need `dp serve --allow-ui-host <name>`. The demo's web-app relationships list their endpoints.
- OpenTelemetry trace files (OTLP JSON lines or files, `dp serve --traces <folder>`, default `traces/`). The inspector adds a `traceparent` header to the app's own calls, finds each call's trace and shows the path it took through the model, marking steps with no relationship and services no element matches. Spans match elements by `code.filepath` (code mapping), by `dp.element`, or by `service.name` (an element's ID, name or its new "service name in trace files", `dp.otel.service`); `peer.service` names what a client span calls. Recent traces are listed too.
- Backtrack (`GET /api/backtrack`): from a pipeline stage or flow step back to the first step, with each step's data, one field followed through every step, the code behind each step and its functions, and the git commits that changed that code or that step in the model. Steps changed in the last 7/14/30/90 days or not committed are marked; functions touched by a recent change are highlighted.
- Demo: a ten-stage month-end statement pipeline (a Statement Job container with one component and one TypeScript file per stage, samples at every stage, and a known issue to backtrack). A new demo folder becomes a git repository with four made-up commits (`demo/history.json`; skipped inside an existing repository). `dp serve --demo` runs a demo bank web app on 127.0.0.1:4200 that writes traces, and the demo model points the Single-Page Application at it.
- Drafts: a planned change in `architecture/drafts/<id>/`, with a changes overlay (added, changed, removed) against the main model. Apply merges it as one undo step (three-way merge, conflicts refused); Discard deletes it.
- Compare with git: pick a branch, tag or commit and compare the stored model with it, or open it read-only. Needs the `git` command.
- `dp check` (model rules for the main model and drafts, warnings for mapped paths that do not exist, `--strict`) and `dp diff --base <ref>` (Markdown or JSON summary for pull requests). Sample GitHub Actions and GitLab CI jobs in `docs/examples/ci/`.
- Planned code edits in a draft: edit mapped files, add planned files or plan deletions. The code folder is untouched until apply.
- Coding plan: steps from a draft, checked against the code folder or a git branch; copy as Markdown. `dp plan <draft>` with `--check`, `--against <ref>`, `--format md|json` and `--out`.
- Apply with code: "Also write the planned code edits" in the apply dialog. A file changed, removed or created in the code folder since it was planned is reported as a conflict.
- `draft.json` gains optional `branch` and `link`.
- `dp diff --no-code` and `--code-root`. Changed code files behind mapped objects are listed and count toward `--exit-code`.
- Right-click menus on boxes, lines and the empty canvas, with copy and paste style and keyboard navigation.
- `dp serve --allow-host <name>` lets the server answer to another host name (a tunnel or proxy in front of it).
- Move to…: a container can move to another software system, and a component to another container (`POST /api/elements/:id/move`). The ID, children and relationships are kept. Works in drafts: the change list shows Parent before → after. See MOD-05.
- Readable IDs: the first rename of a box added in this session also renames its ID and every reference to it (relationships, views, flows, stages, styles, layouts). The rename request takes `reslug`. In a draft, the box is not shown as removed and added.
- Add and connect: a person or software system added on a context, container or component diagram is created together with its line, in one undo step. Dragging a line onto empty canvas offers a menu of the kinds the diagram can add.
- Multi-select: Shift+click and Shift+drag select several boxes. Drag and arrow keys move them together. Delete asks once and is one undo step (`POST /api/elements/delete`).
- Built-in lenses **Architect** (all levels and sections) and **Overview** (landscape and context only, fewer sections). The chosen lens is remembered per project folder. See MOD-13.
- First-run card "Start your architecture" on an empty landscape; other empty diagrams show a hint.
- `dp serve --demo` and `dp init --demo` create the sample model with its sample code.
- New draft dialog: a title and an optional description. A duplicate title is refused in the dialog.
- Drafts record an optional `author`. The client sends it; otherwise it comes from `git config user.name`. The author shows in the drafts list and in the `dp plan` Markdown header.
- Drafts list: rows show the author and date. A row menu has Rename, Edit description and Discard.
- "main +N" badge on a draft: how many objects main changed since the draft started.
- "+ New planned file" in the element panel for a component or container in a draft. It creates the file and maps the path in one request (`POST /api/code/file` with `mapTo`); both happen or neither.
- Success toasts for apply and discard.
- The state response carries a `version`. When the window regains focus, the UI reloads only if the model changed (git checkout, another tab, the CLI).
- Optional sign-in. A project with a `.dp/users.json` file shows a sign-in page. Three roles: Architect, Engineer and Viewer (SEC-04). Without the file nothing changes.
- Role rules enforced on the server for every changing route. Engineers create drafts and change or discard only the drafts they started (see Changed). Engineers cannot change the main model, write code files or apply drafts. Viewers change nothing.
- User chip with role and Sign out. Default lens by role (Architect, Engineer, Overview for viewers), remembered per user and project; anyone can still switch lens. "View only" badge for viewers and a "Start a draft" banner for engineers on the main model.
- `dp users init`, `add`, `passwd`, `remove` and `list`, and `dp serve --users <file>`.
- Side panels have a real read-only mode, and controls a role cannot use are hidden.
- Open-source project files: CONTRIBUTING.md, CODE_OF_CONDUCT.md and SECURITY.md (how to report a problem, and the threat model).
- Issue templates for bugs, features and configuration, and a pull request template, under `.github/`.
- README front page rewritten: what it is, two screenshots (`docs/images/`, made from the demo model), a three-command quick start from an empty folder, then the features.
- Security: the users file is stored with scrypt hashes and owner-only file permissions, and `.dp/` is added to `.gitignore`. It must not be committed. A malformed file stops `dp serve`.
- Security: requests must be addressed to a loopback host (`localhost`, `127.0.0.1`, `[::1]`) when the server is bound to loopback. This stops DNS rebinding. Any other host name is refused unless the server is started with `--allow-host`.
- Security: changes to `/api/*` are refused (403) when the request comes from another origin or site.
- Security: request bodies must be JSON (415 otherwise) and at most 5 MB (413 otherwise).
- Security: every response carries a Content-Security-Policy, `X-Frame-Options: DENY`, `nosniff` and `no-referrer`. The UI cannot be embedded in a frame.
- Security: hidden files and folders (names starting with a dot, such as `.git` and `.env`) are never read, written, listed or planned through dp, in the code folder, in drafts or in git versions. Symlinks to them are refused. Code file writes are capped at 1 MB.

### Fixed
- `dp plan --against <ref>` exits 2 when there is no code to check against (for example, the code folder is not in a git repository). It used to pass.
- A model that already has a duplicate (for example two systems with the same name, from a hand-edited file) no longer refuses edits that do not add another one. Duplicates can be repaired one at a time.
- Copying an element no longer copies its code paths or work items. Cost and the other fields are kept.
- Styles and layout entries for code files are removed when no object maps that path any more.
- Validation reports a relationship between an element and its own parent or child (hand-edited files).
- Apply with code is all or nothing: if a file write or the model step fails, every file is restored and the draft stays.
- A mapped path such as `./src/api` keeps its code-diagram layout.
- Errors from layout, auto-layout, image export and lens refetch are now shown. They used to fail silently.
- Escape in a dialog no longer clears the canvas selection.
- Keyboard shortcuts no longer act on the canvas while a dialog is open.
- Cut is removed from the canvas. It deleted the element, so Paste did nothing.
- A person or software system added on a context, container or component diagram is no longer lost because it has no line. Such a diagram only draws outside elements that are connected to something inside it.
- A double click on a palette item adds one box.
- The Delete key respects read-only and compare-only views, and uses the same confirm wording as the menu.
- One rename request is sent per Enter.
- Shortcuts do not fire while you type in a field. `?` toggles the help.
- A draft or git version that cannot load no longer locks the UI. The previous version, overlay and URL are restored, and the error names what failed.
- A bad version in the URL on first load falls back to main with a notice. A main model that cannot load shows a Retry button.
- Only the newest response is applied, so a box no longer jumps back after quick edits or drags.
- An edit that saved but whose reload failed says "Saved, but the view could not be refreshed", with Retry. Follow-ups (select, rename) still run.
- Back and Forward across a version switch land on the right diagram and add no stray history entries.
- Ctrl/Cmd+S on a file planned for deletion no longer drops the planned deletion silently.
- Side panels looked editable on git versions and in read-only views. They now have a real read-only mode.
- Boxes could be dragged or resized in read-only views. They can no longer be there.
- Long names (120 characters) and long unbroken tokens (80 characters) wrap or truncate in boxes, boundary labels, edge labels, panels, change lists, the breadcrumb, menus, toasts, dialogs and the sidebar tree. Panels have no horizontal scrollbar.
- Dialogs fit the window, with scrolling content and visible buttons.
- The quick bar above a selected box stays inside the canvas.
- Security: project IDs cannot be built-in object keys (such as `constructor`) (PRO-15).
- Security: sign-in lockout (5 failed sign-ins lock a name for 30 seconds) cannot be bypassed with parallel requests. A locked name cannot be kept locked by repeated attempts, and failures on other names cannot reset it.
- Security: a users file made invalid while the server runs no longer switches sign-in off, and a half-saved users file no longer signs everyone out for good.
- Security: one user signing in repeatedly no longer evicts other users' sessions.
- Security: unknown API paths return 404 instead of 403.
- Security: the check that the users file is outside the code folder cannot be bypassed with a symlink.
- Security: oversized password-hash parameters are refused, so they cannot exhaust memory.

### Changed
- Engineers change and discard only the drafts they started. They can read every draft, and a draft from another person opens read-only for them. Architects change any draft. A draft with no author (made before sign-in was turned on) can be changed by architects only (PRO-15, amends SEC-04).
- Install from GitHub only (`npm install -g github:AbhishekR3/designPerspectives`). There is no npm registry package for now (PRO-15).
- The apply dialog's "Also write the planned code edits" starts unticked when the draft has a branch (PRO-15).
- Files are grouped by area with plain names: `project.ts`, `codeMap.ts`, `util.ts`, `diff.ts` in `src/core/`; the demo code in `src/demo/`; one route module per area; UI folders `canvas/`, `panels/`, `pages/`, `drafts/`, `inspect/`, `hooks/` and `common/`. No behaviour change (STK-06).
- The stage reviews are combined in one file, `docs/reviews.md`.
- Prettier is enforced in CI (`npm run format:check`). CI also runs `dp check --strict` on a fresh demo model, and the test runner is upgraded to a new major version.
- The demo model now looks like a bank in production: a Payments Service with fraud checks, a Notification Service, a Payment Events topic, a Session Cache, a Statement Store, external payment, SMS, push and monitoring services, and Fraud Analyst and Site Reliability Engineer people. It has owners and runbook links, details tables (SLOs, endpoints, topic and cache settings, alert rules), Tier and Hosting tag groups, Operations and Finance lenses, three more flows with example data, a second pipeline connector, and TypeScript sample code behind the new components.
- `docs/demo-tour.md`: a guided tour of the demo for new users.
- API clients must send `Content-Type: application/json` with a request body (415 otherwise).
- In-app dialogs and toasts replace the browser's prompt and confirm boxes. Destructive confirms name the action (Delete, Discard).
- Internal: the UI shell, the server routes, the object panel and the stylesheet are split into smaller files; ESLint runs in CI.
- **Behaviour change:** `dp serve` and `dp init` create an empty model. Before, a new folder got the sample model, and `sample_code/` was copied into it. Use `--demo` for the sample. `--empty` is still accepted. See HUB-01.
- The default lens is Architect when the model has no containers, otherwise Engineer (MOD-13).
- The sidebar lists every software system. A system with no containers is one entry marked "(empty)".
- Boxes that can be opened show a muted open mark on hover.
- The toolbar hides Undo, Redo and Auto-layout in read-only views.
- Apply dialog: a draft with only planned code edits is no longer shown as "changes nothing". Stale conflicts clear when the code option is toggled. The undo text says that undo restores the model only, not written code files or the draft.
- Coding plan dialog: "Checking…" while loading, a failed check is shown in the dialog, the branch is saved once, and Copy Markdown confirms.
- File editor: Ctrl/Cmd+S saves only when Save is enabled. Tab no longer edits a read-only file. A Loading… state is shown, and long paths wrap.
- Right-click menu: scrolling inside it no longer closes it. Shift+F10 or the menu key opens it for the selection.
- A removed (ghost) file box no longer shows an editable file panel.
- Top area is two rows that wrap. The breadcrumb truncates (middle first), the search collapses to an icon and the lens label truncates. Nothing overlaps down to a 420 px canvas column.
- Draft strip and role banner are one row that wraps. Apply, Discard and Back to main always stay visible.
- Add palette collapses to a button (remembered; starts collapsed on a narrow canvas) and scrolls inside itself. Palette and dock share one column.
- Fit-to-view fits the area not covered by bars, palette, dock and zoom buttons. The diagram re-fits when the canvas size changes, until the user pans or zooms.
- Side panels cannot shrink the canvas below 420 px. The right panel collapses to a slim rail (starts collapsed under 1100 px).
- Feedback: a loading bar on diagram and version switches; busy state on Apply, Create, Save and Move; one focus ring; labels on every icon-only button; the help card lists all shortcuts; reduced-motion support.
- An empty flow no longer gets a step.
- Security: `dp serve --host` with an address other than loopback (127.x, `::1`, `localhost`) refuses to start unless a users file has at least one user, `--read-only` is given, or `--insecure` is given to say an open server is meant. This replaces the earlier warning (PRO-15, replaces SEC-01).
- Security: mapping an object to a path with a segment that starts with a dot is refused. A path a model already has still loads, and `dp check` warns about it (PRO-15, refines SEC-02).
- Security: a hub project folder added in the browser must be a folder inside the hub and must not be hidden. No project folder may hold the hub folder or another project. `hub.json` entries are checked when the hub loads (PRO-15).
- Security: GitHub links are checked before the stored `github` token is used.
- Security: `comments.json` is capped at 10 MB.
- Security: the HTTP server package is updated to its current major version; the runtime dependencies have no known advisories.
- Security: unexpected errors return a generic message; the detail is written to the server log only.

## [0.3.0] - November - 14 - 2026

### Fixed
- Typing in a row (cost, usage, links, …) right after the previous row was saved could lose the typed value when the save's refresh arrived mid-edit.

### Changed
- Rewritten in TypeScript: the server (Hono on Node.js), the `dp` command and the browser UI are one language and share their API types (`src/shared/types.ts`). Install with npm; Python is no longer used. The API the UI uses is unchanged (routes, responses, validation messages); model files written by 0.2 open as before.
- The Python import scanner for the code level is now a small tokenizer instead of Python's `ast`: it ignores imports in comments and strings, and a file with a syntax error still shows its imports.
- Numbers in the model files are written without a trailing `.0` (`"monthly": 40`, not `40.0`).
- Stage and file boxes carry empty cost, characteristics and work fields, so overlays never meet a missing field.
- Requests with a missing or malformed body get a 422 with a readable message.

### Remove
- The interactive API docs page (`/api/docs`), which FastAPI generated.

## [0.2.0] - November - 14 - 2026

### Added
- Canvas-first dark layout: floating navigation, breadcrumb, search (Ctrl/Cmd+K), lens switcher, help, tools; Flows menu with a step card (Introduction, steps, Conclusion).
- Overlay dock: Tags, Technology, Characteristics, Cost, Work; counts per value; Focus and Hide.
- Architecture characteristics: ratings 1-5 per object, driving flag, note; editable list.
- Cost: monthly cost lines per object, roll-up to parents, editable currency and bands.
- Linked work on objects and lines: security issues, pull requests, issues, backlog items, required updates, with link, status and severity; Work overlay and badges.
- Add palette with typed objects (database, queue, pipeline, cache, storage, web, mobile, …): drag and drop or click; connect a line to empty space to add a connected object.
- Rename on the canvas; quick bar above a selected object (symbol, open, duplicate, delete).
- Line shapes (smooth S-curve, rounded right angles), line patterns (dash-dot, long dash), arrowheads (open, diamond, open diamond, circle, bar).
- `dp --version`; `GET /api/health`; recovery screen on unexpected UI errors.

### Fixed
- Browser Back/Forward cleared nothing, so the panel could show an object from another diagram.

### Changed
- Line labels slide only along their line (earlier sideways offsets are ignored).
- Default box height 120 px.
- The page is served with `Cache-Control: no-cache`, so an upgrade is never hidden by a cached page.
- Code files edited in the browser are saved atomically and keep their permissions and line endings.
