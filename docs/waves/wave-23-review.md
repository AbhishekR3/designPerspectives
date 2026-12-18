# Wave 23 review: credentials are always sealed

| | |
|---|---|
| Wave | 23: Credentials are always sealed |
| Release | 0.6.1 (with Wave 28a and C-2) |
| Branch | `feat/w23-sealed-credentials`, from `main` at `94431d7` |
| Merge | `de79d58` (GitHub PR #9), 2026-12-16 |
| Size | Planned M. As built: 48 files, about 3,700 lines added and 320 removed (code, tests, docs); M–L |

## What was built

### Always sealed, with a key file

- `src/core/credentials.ts`: a `KeySource` with two routes. `DP_SECRET_KEY` when set; otherwise `credentials.key` (32 random bytes, base64) in `$XDG_CONFIG_HOME/dp/` (an absolute `XDG_CONFIG_HOME` only) or `~/.config/dp/`. The key file is made on the first write and never on a read. It is created as a temporary file and then linked into place, so a second dp racing to make it uses the first one's key. On a drive without hard links it falls back to an exclusive open (`createExclusive`, `src/core/util.ts`).
- dp refuses a key file that other accounts can read, that another account owns, that is a symbolic link (`O_NOFOLLOW`), that is not a plain file, or that is damaged, and never writes over it. Values then show as `locked`, and saving is refused with the reason.
- The key text feeds the existing scrypt seal, so stored values keep one format. `Sealed` gains an optional `kdf`; values written before this wave open unchanged.
- No plain-text fallback. `write()` seals every plain entry, so no write can store plain text. `sealPlain()` seals old plain values the first time a writable server (`createContext`, `Hub`) or a `dp credentials` command opens the store. If no key can be made, the server starts and logs only the reason.
- A read-only store writes nothing: no key file, no sealing, no "last used", no "last tested". This also fixes a bug: `get()` used to write "last used" on a read-only server.
- No hint: `last4`, `hint`, `encrypted` and `encryptsNew` are gone. `CredentialList.key` gives the key source and any problem. `CredentialInfo` gains `lastTested` and `legacy`.
- Checking `locked` costs one scrypt per value and key, cached in memory as a yes or no answer only. `has(name)` opens nothing.
- Each mode builds one store and passes it on. There were two before: `registerCredentials` built its own. `AppOptions.secretKey` became `keys?: KeySource`. The CLI builds stores through one helper, `credentialStore(folder)`.

### Providers

- New credentials use `anthropic`, `openai`, `ollama`, `github`, `gitlab` or `other` (`CREDENTIAL_PROVIDERS`). The form and `dp credentials add` default to `anthropic`.
- `jira`, `sonarqube`, `issue-tracker`, `observability`, `llm` and `ci` (`LEGACY_CREDENTIAL_PROVIDERS`) still load, list, rotate and remove. No new credential can be added with them, and none can be moved to them.

### Test connection

- `src/assistant/connectionTest.ts`: `TESTERS` by provider, and `testCredential`. It makes one GET and nothing else:

  | Provider | Request |
  |---|---|
  | Claude API | `https://api.anthropic.com/v1/models` |
  | OpenAI API | `https://api.openai.com/v1/models` |
  | Ollama | `/api/tags` on the BMO settings' endpoint or the default; no key is sent |

- How the call is made: the address must match the pinned host; no redirects; a 10 s timeout; a 64 KB read cap; no retry.
- Answers: **works**, **refused** (401, 402, 403), **can't reach**, or **locked** (no call is made). The reason goes through `cleanError`, which was factored out of BMO's direct backend.
- "Last tested" is stored, except on a read-only server. `peek()` reads the value without stamping "last used".
- Routes and commands: `POST /api/credentials/:name/test`, `dp credentials test NAME` (exit 0 when it works), and a Test button on each row.

### Backup and restore

- `src/core/credentialBackup.ts`: one JSON bundle. The payload (the key in use, the sealed credentials file and `.dp/bmo.json`) is sealed with the passphrase, using scrypt N=2^16 and AES-256-GCM. No name or value appears in clear. The passphrase is 12 to 1024 characters.
- Where a backup can go:
  - The path must be absolute.
  - It is refused inside a project, a hub or a git working tree, including a subfolder that does not exist yet and a symbolic link into one.
  - It is refused when the file already exists.
  - The file is written with mode 0600.
  - A `.dp/bmo.json` that is not valid is refused at backup time.
- How a restore runs:
  1. The bundle is read only from a regular file (a FIFO is refused, without blocking). A wrong passphrase writes nothing.
  2. The BMO settings are checked before anything is written.
  3. It computes a plan (add / replace / skipped / BMO settings). Any replacement needs the exact confirmation list (409 `{detail, plan, confirm}`).
  4. If this machine has no key yet, the bundle's key file is installed. Otherwise the bundle's values are re-sealed under this machine's key. Existing values are never re-keyed.
  5. The BMO settings are written byte for byte (`writeSettingsText`), so a second restore reports "same".
- Where to use it:
  - The CLI: `dp credentials backup [folder] --to PATH` and `dp credentials restore FILE [folder] [--yes]`. The passphrase comes from `src/cliPrompt.ts` (no echo on a terminal, typed twice for a backup, escape keys skipped; the first stdin line when not on a terminal). It is never an argument.
  - The routes: `POST /api/credentials/backup` and `POST /api/credentials/restore`.
  - The Credentials page: Back up… and Restore… dialogs.

### Permission

- `src/server/auth.ts` has two new actions:
  - `credentials`: add, rotate, update, remove, backup and restore. Architects only; refused on a read-only server.
  - `credentials.check`: list and Test. Allowed on a read-only server for a signed-in person who holds `credentials`. `Who.signedInRole` carries that person's own role, because `who()` makes everyone a viewer on a read-only server.
- `ROUTE_RULES` names each route.
- The checks happen in the handlers (`needCredentials`), because a hub does not run the `authorize` middleware for these routes.
- `HubInfo.credentials` is `"manage"`, `"check"` or `null`. The Credentials page and its link in the side bar use it.

### UI

- `ui/src/pages/CredentialsPage.tsx`:
  - A note that values are sealed, and a warning when the key has a problem.
  - Columns: Name, Provider (with "old provider" and "locked" marks), Scopes, Saved, Last used, Last tested.
  - A Test button on each row, with its answer in `role="status"`.
  - Back up… and Restore… dialogs that keep unsaved input, and a confirmation that lists what a restore would replace.
- `BmoSettings.tsx` shows names only. `Shell.tsx` shows the link when `hub.credentials` is set.

### Decision entries

- SEC-06 and SEC-07 now state the built rule.
- The "Decided, not built" table keeps only SEC-06's git test (Wave 17c).
- Each entry has a dated row in `docs/decisions-history.md`.

## How it was checked

- Full `CI=1 npm run ci` before the review fixes: "All CI checks passed in 272s" (typecheck, lint, format, unit and API tests, `tests/TESTS.csv`, the UI build with `static/` unchanged, the browser tests, `make-demo` unchanged, the package install). After the review fixes: the full CI again, "All CI checks passed in 276s": 1,203 unit and API tests in 65 files, 293 browser tests.
- Tests added or rewritten (counts from `tests/TESTS.csv`):

  | File | Tests |
  |---|---|
  | `tests/unit/credential-keys.test.ts` | 25 |
  | `tests/unit/credential-test.test.ts` | 22 |
  | `tests/unit/credential-backup.test.ts` | 37 |
  | `tests/unit/credentials.test.ts` (rewritten) | 27 |
  | `tests/unit/cli-prompt.test.ts` | 5 |
  | `tests/unit/auth.test.ts` | 2 added |
  | `tests/browser/credentials.spec.ts` | 8 |

  Updated for the new API: `bmo-settings`, `bmo-direct`, `cli-bmo`, `history`, `tests/browser/hub.spec.ts`, `bmo.spec.ts`, `fixtures.ts`.
- **Safety net:** `tests/unit/setupEnv.ts` (vitest `setupFiles`) and `config/playwright.config.ts` set a temporary `XDG_CONFIG_HOME` and unset `DP_SECRET_KEY`. Browser servers get injected keys and a stub `fetch`, so no test reaches the real config folder or a real host.
- **Found while testing and fixed:** on a read-only server `who()` makes every person a viewer, so listing and Test were refused even for a signed-in architect. Fixed with `signedInRole`; the two tests that showed it pass.
- **`/code-review` (high): 9 findings.**
  - **Fixed, each with a test:**
    1. A restore could stop halfway on bad BMO settings.
    2. Backups failed on drives without hard links.
    3. Every list ran scrypt once per value.
    4. A FIFO path hung the restore.
    5. Escape keys went into the hidden passphrase.
    6. The wrong reason was given when a provider change met a key problem.
    7. `decisions.md` still listed built items as not built and repeated a bullet.
  - **Kept as decided, and now stated in SEC-06:**
    8. With sign-in off, a read-only server refuses Test.
    9. The Claude API and OpenAI tests always use the pinned host.
- **`/security-review`: no findings.** Below the bar, for information: an architect on a `--host` server can create new files with fixed content outside projects, hubs and git trees, and can learn whether a path exists through a restore error. Nothing is overwritten and no content leaks.
- **By hand, with a scratch `XDG_CONFIG_HOME`, through the CLI:**
  - `credentials.key` is created with mode 0600 in a 0700 folder, and `.dp/credentials.json` holds no value.
  - `dp credentials test` made one real GET to `api.anthropic.com/v1/models` with a fake key and answered "refused (HTTP 401)", exit 1.
  - A `jira` add was refused.
  - A backup inside a project was refused. A backup outside it was written with mode 0600 and holds no name or value.
  - A wrong passphrase wrote nothing: no key folder and no `.dp`.
  - A restore on a fresh config folder installed a byte-identical key, and the list showed the credential with its "last tested".
- BMO status at the start: off (handoff backend, no provider, no credential). BMO was not used for this wave.

## Differences from the wave file

- There were five store constructions, not four, and two stores per mode. Now there is one store per mode, passed to `registerCredentials`.
- There are two actions, `credentials` and `credentials.check`. The wave file named one permission; both are the `credentials` permission for Wave 26.
- Answers given by the owner in planning (2026-12-16):
  - **The provider list was trimmed for new credentials.** Step 0 left it to this wave.
  - **On a read-only server, Test works for someone holding `credentials` and writes nothing.** With sign-in off, the person there is a viewer and Test is refused.
  - **`docs/determinism.md` is not created here.** The row is below, and Wave 1 carried it over into [`docs/determinism.md`](../determinism.md).
- Added, not in the wave file:
  - `peek()`, and the read-only fix to `get()`.
  - The scrypt cost limits on bundles.
  - The FIFO and hard-link handling.
  - The BMO settings check before a restore writes.
- The demo tour has a new step 16, "Credentials". `make-demo` output is unchanged; nothing generated holds credentials.
- No "Stop and ask" fired. The free-call fact for the model lists is noted in the code. A real Claude API call (fake key, 401) cost nothing.

## Limits and not verified

- Linux: the key-file modes, the owner check and `O_NOFOLLOW` were run on macOS only (and in CI on Linux through the unit tests). Not checked by hand on Linux.
- A real **works** answer was never seen. No real Claude, OpenAI or Ollama key was tested. The real-run gate of Wave 1 is the first.
- The Credentials page, the Test button and the backup dialogs were checked by the browser tests, not walked by a person.
- A key meant for a custom endpoint in the BMO settings answers "refused", because the test goes to the pinned public host (SEC-06).
- The passphrase of a backup made in the UI travels in the body of a local API request (CONTRIBUTING security model).
- Output is not byte-stable here, by design: every seal has a random salt and IV, so `credentials.json` and a backup differ between two runs with the same input.
- Restore re-seals with the bundle's key held in memory; the key is never written to disk except when it is installed as this machine's key file.
- **Key file outside the repository:** while this wave was being built, a test run in step 3a (before the test safety net existed) created `~/.config/dp/credentials.key` (2026-12-16 19:36) in the owner's real config folder. It is a valid key with nothing real sealed under it. It was left in place; the owner may delete it, and dp makes a new one on the next save.
- Manual test plan rows: MT-DRAFT-163, 180 and 181 were rewritten; MT-DRAFT-253 to 258 were added (Test, Test on a read-only server, backup, backup refused, restore with a wrong passphrase, restore that replaces); G-36 updated.

## Determinism row (for `docs/determinism.md`, which Wave 1 creates)

| Feature | Class | Notes |
|---|---|---|
| Credentials: sealing, the key file, Test connection, backup and restore | computed | The same key and value give a value that opens (the bytes differ: random salt and IV). The Test answer is computed from the provider's HTTP status. Nothing here is BMO's. |

## Notes for the release entry

For the 0.6.1 section (written by the release change):

- **Added:**
  - Test connection for Claude API, OpenAI API and Ollama credentials: one free call, with the answer and "last tested" on the Credentials page, and `dp credentials test`.
  - `dp credentials backup --to PATH` and `dp credentials restore PATH`, plus Back up and Restore on the Credentials page: one passphrase-protected file with the key, the sealed values and the BMO settings.
- **Changed:**
  - Credential values are always sealed: with `DP_SECRET_KEY`, or with a key file dp makes in `~/.config/dp/` (or `$XDG_CONFIG_HOME/dp/`). Values saved as plain text are sealed the first time a writable dp opens them.
  - The last four characters of a value are no longer stored or shown.
  - New credentials use the providers anthropic, openai, ollama, github, gitlab or other; the default is anthropic.
  - Managing credentials is the `credentials` permission (architects). On a read-only server, a signed-in architect can list and test.
- **Fixed:** a read-only server no longer writes "last used" to the credentials file when BMO runs.

## Questions

None open.

## Feedback

## Questions, options and answers

The wave file's "Decided" section, word for word:

> - No hint of any length is kept.
> - No `dp credentials rekey`; no `dp credentials seal`.
> - Backup is one passphrase-protected bundle of the key, the sealed values and `.dp/bmo.json`.

Answers given by the owner in planning (2026-12-16):

- **Providers:** trim the list for new credentials and keep reading old ones (chosen) / LLM providers only / leave the list as it is.
- **Read-only server:** Test works on a read-only server (chosen) / everything refused on a read-only server.
- **`docs/determinism.md`:** defer the row to Wave 1 (chosen) / create the file now.
- **Which wave to run first:** Wave 23 first, following the run order (chosen) / Wave 1 now with its gate waiting / Wave 23, C-2, then Wave 1.
