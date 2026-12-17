# Open questions

Questions about designPerspectives that are not settled yet. Nothing here is a decision. Settled decisions are in [decisions.md](decisions.md); planned work is in [planned_features.md](planned_features.md) and the wave plans.

**Rules**

- One list: every open question lives in this file. A wave file or a planned feature that depends on a question cites its id (for example "waits for OQ-SEC-13") and does not keep its own copy.
- A question that needs a person's decision is written here, with an id `OQ-<TOPIC>-<n>` (the topic codes of decisions.md). An id is never reused.
- Each question says what it affects (decisions, waves, code). A recommended answer is marked as a recommendation; facts carry a source (a file, a decision, a command).
- When a question is answered, the answer is written where it belongs (a new or changed entry in decisions.md, or the planned feature, wave plan or guide it concerns), and the question is removed from this file.

## Open questions

### OQ-SEC-1: Who may see the list of accounts

`GET /api/people` (Wave 26a, `src/server/routes/people.ts`) answers a person who holds `people.manage` in one project with every account name in the users file, and with a role column only for the projects they manage (a `hub.admin` holder sees every project and every person's hub-wide role and hub permissions). A project manager can therefore learn the names of people who have no role in their project. Fact: this is how the code works and the tests expect it. Options: (a) keep it (a manager needs the names to give someone a role; the names are not secrets inside a team that shares one server); (b) list only people who hold a role in a project the caller manages, and let the caller type a new name (the People page of Wave 26b could not offer a picker). Recommendation: (a), say so on the page. Affects: SEC-04, Wave 26b.

### OQ-SEC-2: A broken accepted copy of the roles locks a project

If `.dp/roles-accepted.json` cannot be read (hand edit, partial write), dp fails closed: nobody holds a role in that project, so every request is refused, until someone with a shell on the server runs `dp roles accept` (it restores the presets when there is no `roles.json`). Fact: `usedRoles` in `src/core/roles.ts`; the refusal says how to repair. Options: (a) keep failing closed (a broken file never grants rights); (b) fall back to the presets (a lock-out cannot happen, but a role that had fewer rights than its preset, such as a Viewer without `bmo.run`, gains them). Recommendation: (a), because the file is outside git and dp writes it atomically, so it breaks only through a hand edit. Affects: SEC-04.

### OQ-SEC-3: Role definitions are readable by everyone who can open the project

`GET /api/roles` answers anyone who holds `open`: every role, its permissions and its `cannotSee` list. `architecture/roles.json` is in git, so anyone with the repository reads it anyway (SEC-04). When Wave 19 enforces `cannotSee`, the list names tags that a role cannot see, which tells a person the tags exist. Options: (a) keep it open (the tag names are in the repository); (b) show a person only their own role's `cannotSee` list. Recommendation: decide with Wave 19, when hiding is built. Affects: SEC-04, SEC-08, Wave 19.

## Checks that wait

Not questions: things to run once what they need is available. When a check has run, its result goes where its row says, and the row is removed.

| Check                                                                                                                                                                                                                                                          | Waits for                                | Where the result goes                                                          |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------ |
| The folder-skip list for code import (COD-02): run the C3 candidate task on a real repository with BMO and ask whether the list hides real components or keeps technical folders; say whether BMO was available. Steps: manual test plan section 32, item U26. | BMO with a working LLM (`dp bmo status`) | U26's Result column in the manual test plan; a change to the list edits COD-02 |
