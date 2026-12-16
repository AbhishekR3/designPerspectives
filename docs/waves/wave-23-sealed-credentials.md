# Wave 23: Credentials are always sealed

|                 |                                                                                                                                                                                                                                                                                               |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**      | Planned, from planned_features A7 (SEC-07: credentials saved in the tool, encrypted and secure, without a setup step). Ready after the 0.6.0 release change                                                                                                                                   |
| **Branch**      | `feat/w23-sealed-credentials`, from `main`                                                                                                                                                                                                                                                    |
| **Size**        | M                                                                                                                                                                                                                                                                                             |
| **Release**     | 0.6.1 (with Wave 28a)                                                                                                                                                                                                                                                                         |
| **Depends on**  | The 0.6.0 release change. Nothing else. Runs **before Wave 1**, before the owner's first real provider call (manual test plan U1) and before the pre-wave change that turns BMO on by default (C-2), so the first key a person types after "This needs an LLM: connect one" is already sealed |
| **Owner items** | SEC-06 and SEC-07. The secrets in 1.0.0 are LLM provider keys for BMO and, later, a git-hosting token ([Wave 17c](wave-17-project-history.md)). [../planned_features.md](../planned_features.md) A7                                                                                           |

Read [README.md](README.md) first: its rules, agents and checks apply to this wave.

## Goal

A secret saved in dp is never on disk as plain text, and a person does not have to set anything up for that. Without `DP_SECRET_KEY`, dp makes and keeps its own key outside every project and hub folder. If neither a key from the environment nor a key file can be used, dp refuses to save a secret and says why; it never falls back to plain text. A person can back the keys and BMO settings up to a file of their choice and check that a saved key works.

## What exists today [Fact; re-anchor first]

- `src/core/credentials.ts` seals with AES-256-GCM, a key from scrypt with a fresh salt per value, and the name and provider as associated data (`seal`, `open`). The store takes the secret as a constructor argument, default `process.env.DP_SECRET_KEY`; with none, `stored()` writes the value as plain text.
- The store is built from the variable in four places: `src/server/routeContext.ts` (near line 384), `src/server/hub.ts` (near 216), `src/server/routes/hub.ts` (near 210) and `src/cli.ts` (near 655).
- The list carries `encryptsNew` (`src/shared/types.ts`); the Credentials page and `dp credentials list` say values are not encrypted when it is false (`src/cli.ts`, near line 300).
- A value sealed with another key shows as `locked`.
- A masked hint (`last4` and `hint`: the last four characters of a value of 12 or more) is stored in plain text beside the value (`credentials.ts` near lines 45, 116 and 130; `cli.ts` near 299; the Credentials page).
- The credentials routes are `admin`-only in `ROUTE_RULES` (`src/server/auth.ts`).
- Documented in `README.md`, `docs/CONTRIBUTING.md` (security model), `.claude/CLAUDE.md` and the manual test plan (MT-DRAFT-163, MT-DRAFT-181, gap G-36).
- BMO's pinned provider hosts and no-redirect `fetch` are in `src/assistant/providerBackend.ts`; the tester here reuses them.

## Design

1. **A key source order.** `DP_SECRET_KEY`; else a key file dp creates: 32 random bytes, readable only by the account that runs dp (file mode 0600, in a folder of mode 0700) under `$XDG_CONFIG_HOME/dp/` or `~/.config/dp/`. Never in a project or hub folder.
2. **A `KeySource` in `credentials.ts`** with those two routes, injected for tests so no test touches a real home folder.
3. **A refusal with the reason** when neither works (read-only home, no folder). Saving fails; nothing is written as plain text.
4. **Values are always sealed.** The first time a writable server or a `dp credentials` command opens a store that still holds a plain value, it seals it. There is no `dp credentials seal`, no plain-value count, no page warning and no `dp check` line: a secret is never saved unsealed. `encryptsNew` goes away.
5. **No hint.** `last4` and `hint` are removed from the store, the types, the CLI (`dp credentials list`) and the Credentials page. The list shows the provider, the name and the dates (saved, last tested). A file that still carries `last4` is read and the field is dropped on the next write.
6. **Test connection.** `POST /api/credentials/:name/test` and `dp credentials test NAME`, and a Test button on each row of the Credentials page. It makes **one free call** and nothing else: the provider's model list for the Claude API and the OpenAI API (through the pinned host, no redirects), Ollama's tags list for a local runtime. It answers **works**, **refused**, **can't reach** or **locked**, with a plain reason, and stores the time and the result as "last tested". It never prints, logs or returns the value, and a failed call's error text is passed through the same masking as BMO's. The testers register per provider, so Wave 17c adds the git remote (`git ls-remote`) and Wave 25's route status card reuses the same call. No call that costs money is ever made.
7. **Backup and restore.** `dp credentials backup --to PATH` writes **one file protected by a passphrase** (the passphrase is typed at a prompt, never an argument): the key (the key file, or the value of `DP_SECRET_KEY` if that is what is in use), the sealed values and the `.dp/bmo.json` of the project or hub the command runs in, so a restore gives a working BMO. It reuses `seal` and `open` for the bundle. It **refuses a PATH inside a project folder, a hub folder or a git working tree**, so a bundle cannot be committed by accident. `dp credentials restore PATH` asks for the passphrase and refuses to replace existing values without a clear confirmation that lists what will be replaced. The Credentials page has a Backup button and a Restore button that ask for a path and a passphrase. There is **no `rekey`**: a lost key means re-entering values (they show as `locked`).
8. **Permission.** Managing credentials (save, remove, test, backup, restore) is the hub permission `credentials`. This wave names it in `ROUTE_RULES`; it is held by today's `admin` role until [Wave 26](wave-26-permissions-and-roles.md) makes permissions per role. Credentials are hub-level, so this is not a per-project permission.
9. **Plain words in the decision.** The SEC entries say "only the account that runs dp can read the key file and the stored values". The modes (0600, 0700) stay in this file, the tests and CONTRIBUTING's security model.
10. **Demo.** The demo tour shows adding a key on the Credentials page, with a fake key, a note that it is sealed, and the Test button answering "can't reach" or "refused".

## Determinism

Computed: same key and value, a valid sealed value. The test answer is computed from the provider's status. Nothing here is BMO's. Add a row to `docs/determinism.md`.

## Decided

- No hint of any length is kept.
- No `dp credentials rekey`; no `dp credentials seal`.
- Backup is one passphrase-protected bundle of the key, the sealed values and `.dp/bmo.json`.

## Stop and ask if

- The key file route needs a place that works differently on a platform you cannot test (record it as "not verified" instead of guessing).
- Any existing test relies on plain storage in a way that cannot be changed without hiding a real regression.
- A provider's model-list call turns out not to be free for some account type. Drop that test route for the provider and say so.
- An operating-system keychain looks easy. It is not this wave.

## Steps and agents

| Step | Agent                                               | Work                                                                                                                                      |
| ---- | --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | Explore · Haiku                                     | Re-anchor the files and lines above; list every test that builds a credentials store                                                      |
| 2    | general-purpose · Opus                              | `KeySource`, sealing of old values, the refusal, dropping `last4` and `hint`, backup and restore bundle (security-sensitive)              |
| 3    | general-purpose · Sonnet                            | The four call sites, the types, the page, the CLI text, the test route and `dp credentials test`, the testers for the LLM providers; docs |
| 4    | general-purpose · Sonnet (a different agent from 3) | Tests                                                                                                                                     |
| 5    | the wave agent                                      | `/code-review` (high) and `/security-review`; fix findings                                                                                |

## Required in this wave

- New routes (test, backup, restore) get a `ROUTE_RULES` entry with the `credentials` action.
- Works in a hub and with `--read-only` (a read-only server never writes a key file, seals or restores; `test` still works because it writes only "last tested", which a read-only server skips).
- File modes (0600 file, 0700 folder) are set on creation and checked in tests.
- Nothing logs a key, a value or a passphrase.
- Static export: a credential is never exported.

## Tests

- A new key is created with the right modes; a second open reads the same key.
- `DP_SECRET_KEY` wins over a key file.
- A missing folder is created; a read-only folder refuses a save with the reason and never writes plain text.
- An old plain file is sealed on first writable open; a file with `last4` loses the field on the next write; no response, list, CLI line or page text carries any part of a value.
- A value sealed with another key shows as `locked`.
- A read-only server leaves an old plain file untouched.
- Test connection: a fake provider answers works, refused and can't reach; `locked` for a value that cannot be opened; "last tested" is stored; the value never appears in the answer or the log; only the free call is made.
- Backup: a bundle restores the key, the values and `.dp/bmo.json` on a fresh folder; a wrong passphrase fails without writing; a PATH inside a project, a hub or a git working tree is refused; the bundle holds no plain value.
- Tests pass the key or the key file's path; none reads the real home folder.

## Docs

- **Decision entries:** edit SEC-06 (test connection, no hint, the `credentials` permission, plain words) and SEC-07 (values always sealed, key source order, the refusal, backup). State the current rule; no "now" lines. **README**, **CONTRIBUTING** security model, **CLAUDE.md**, **manual-test-plan** (MT-DRAFT-163, MT-DRAFT-181, G-36), **planned_features.md** A7: mark built. `docs/determinism.md` row. The review file's "Notes for the release entry" carry the 0.6.1 lines.

## Out of scope

- An operating-system keychain.
- Hosted key management (hosted accounts, after 1.0.0).
- `dp credentials rekey`.
- Protecting against someone who has the account (the key file sits on the same machine; the entry says so).

## Start prompt

```
Run Wave 23 of the designPerspectives plan. Read docs/waves/README.md, then
docs/waves/wave-23-sealed-credentials.md, and follow them: branch from main as the header
says, run the steps with the agents and models in the table, brief each subagent with files
and line ranges and the words "never run git stash, never push", run the checks, update the
docs, and commit by path. Stop and ask me if a "Stop and ask if" condition is met or an
answer this wave needs is missing.
```
