/**
 * BMO routes (COD-02, owner answers 3 and 4): the settings, a preview of exactly what would be sent, and a run.
 *
 *   GET  /api/bmo            the settings without anything secret, what the caller may do, the tasks
 *   PUT  /api/bmo/settings   the hub permission `bmo.settings`; replaces `.dp/bmo.json` (an old file's `allowedRoles` and
 *                            `projects` are kept as they are until moved into the roles); never answers with a key
 *   POST /api/bmo/preview    {task, ...selectors}: the built prompt, the files in it, where it goes, its hash
 *   POST /api/bmo/run        {task, ...selectors, hash}: sends that prompt if it is still the same and carries out the answer
 *   POST /api/bmo/preview    {task, ...selectors, route: "handoff"}: the prompt BMO's handoff would write (the handoff
 *                            variant, going nowhere: destination provider "handoff"), and its hash (Wave 25a)
 *   POST /api/bmo/handoff    {task, ...selectors, hash, replace?}: writes that prompt to architecture/import/handoff/bmo/ if it is
 *                            still the one previewed with route "handoff"; answers a HandoffOffer (the one line included). An answer
 *                            that lies there for the same prompt stays; one to another prompt that nobody has read is not
 *                            written over (409, a BmoUnreadAnswer) unless `replace` is true
 *   POST /api/bmo/handoff/result {task, ...selectors, reply?}: rebuilds the prompt, checks the folder's manifest was
 *                            written for it, then checks the answer (result.json, or the pasted `reply`) exactly as /run
 *                            checks a direct one: the same BmoRunResult, or 422 with the problems and the paste-back text
 *   preview, run, handoff and handoff/result also take a part of an import by `conversation` and `turn` (Wave 33), and, for the task ask, `conversation`: "new" or the ID of one of the caller's
 *                            stored conversations, and `turn`: the number of a stored turn, whose selectors then count (only
 *                            `sendAsIs` and `localFile` may be added, and `again: true` to ask an answered part once more). The
 *                            answer is stored there; the result's `conversation` says where, or why not (Wave 33,
 *                            bmoConversations.ts, which has the routes under /api/bmo/conversations: list, open, plan the
 *                            turns of a question or the parts of an import, plan the rest again, make the draft of the parts, delete)
 *                            A round of the person's talk (Wave 20, bmoTalk.ts, which has GET and PATCH /api/bmo/talk) is asked in the
 *                            same way, by `conversation` and `turn`; the task "talk" with an `element` alone asks one round and stores nothing
 *   preview, run, handoff and handoff/result also take `into: "cards"` (Wave 15b, bmoCards.ts), for import-level and suggest-labels
 *                            and for a stored part of one: the answer goes onto the cards of the guided import, and no draft is
 *                            made. A direct run then answers with the output "import-cards"; a part is kept in its conversation
 *                            as before, and its answers go onto the cards with POST /api/bmo/conversations/:id/cards
 *   preview, run, handoff and handoff/result also take, for the task explain, `call`: the ID of an observed call in the run log of System
 *                            Testing, and `callPart`: "no-bodies" or one piece of it, {n, of} ("Send this call to BMO", Wave 29). Nothing else
 *                            says what to explain then. A piece of a call that is cut another way now is stale (409)
 *   GET  /api/bmo/not-secret the project's "not a secret" list (Wave 25a: `<project>/.dp/bmo-not-secret.json`, key names
 *                            and paths only); PUT {entries} replaces it, with the hub permission `bmo.settings`
 *   POST /api/bmo/test       {route?: "direct" | "handoff" | "command"}: Test per route (Wave 25a), `bmo.settings`; a BmoRouteTest
 *   POST /api/bmo/claude     {connect?}: `bmo.settings`; whether Claude Code is on this computer and signed in (COD-20). With `connect: true`
 *                            one tiny question to it and, when that works, the settings that make BMO use it
 *   POST /api/bmo/runtime    {}: `bmo.settings`; what the local runtime (Ollama) says of the settings' model: its context window,
 *                            whether it is loaded and how much of it is on the GPU (Wave 14a, localRuntime.ts); a BmoRuntime.
 *                            No prompt is sent, no model is loaded, and nothing is asked while "Use an LLM" is off
 *   POST /api/bmo/command/accept {hash}: `bmo.settings`; accepts the settings' command on this machine (commandAccept.ts) if
 *                            `hash` is the `commandAcceptance.hash` the status showed for it (409 when it changed since)
 *
 * The command backend (Wave 25b, COD-08; commandBackend.ts): with the backend "command", `/preview` and `/run` (no `route`)
 * build the handoff variant of the prompt, and `/run` writes it to BMO's handoff folder and runs the configured program there
 * with the prompt on its standard input. The preview's destination carries the program and arguments and its hash covers
 * them. It is refused on a read-only server (it writes the handoff files, as `/handoff` does) and for the import tasks (as
 * BMO's handoff is: the Import page's hand-off writes those). One command run (or command Test) at a time per project:
 * a second gets 409 while one goes on. An answer never carries the program's output (its standard error included).
 * A command counts only when it was accepted on this machine for the settings folder (the project, or the hub): one a cloned
 * or copied folder brought in `.dp/bmo.json` is route "none" (NOT_ACCEPTED), and `/run` and the Test start nothing for it.
 * Saving the settings accepts the command saved (`savingAccepts`: not when it is the same unaccepted command sent back);
 * `/command/accept` accepts the one the status showed.
 *
 * The model's context window (Wave 14a, COD-09): a preview and a run plan with the window the settings give or, for a direct run
 * on Ollama with none typed, the one Ollama reports. It is asked again for each (nothing is kept), so a window that changed, or
 * that could be read only once, is a stale preview (409). A prompt over it is refused as too large (413) before anything is sent.
 * Every 413 carries `suggestedWindow` (Wave 33): the window to try when the model's own server said the prompt is too long, else null.
 *
 * Every preview lists the values masked in the prompt (`masked`: file, line, key, kind; never the value), and those let
 * through (`sentAsIs`, `notMasked`); the selector `sendAsIs` ("all", or masked items) sends some as they are, and the hash
 * covers it (runTask.ts `planHashOf`).
 *
 * Who may do what, in one place (the route enforces what `decide()` cannot see):
 * - A run needs `bmo.run` in the project, on a read-only server too (auth.ts); without sign-in everyone holds it. Whether
 *   BMO may run at all is the settings: "Use an LLM" on (`enabled`; off refuses with LLM_OFF before anything else, a
 *   plugged-in test backend included), backend "direct", a credential (not Ollama).
 * - A text task (explain, challenge, draft-summary, ask) changes nothing, so `bmo.run` is all it needs.
 *   `ask` (the chat) takes the question, the IDs it refers to and the earlier turns as selectors; the server builds the prompt from them.
 * - A task that makes a draft (describe-to-model, import-level, suggest-labels) needs the right to create one
 *   (`decide("draft.create")`, not on a read-only server); the refusal points to the handoff text instead.
 *   With `into: "cards"` it makes none, and stores suggestions that everyone in the project sees: that needs `import` in place of
 *   `draft.create` (never on a read-only server), the preview included. "Send as it is" for everything at once is not taken then.
 * - decision-from-draft writes into the draft the request selects (`X-DP-Model: draft:<id>`), so it needs the right to edit
 *   that draft (`decide("edit")`: `draft.edit` for one's own, `draft.edit.any` for anyone's).
 * - Until a settings file of before Wave 26 has been moved into the roles (`migrateAllowedRoles`: a read-only server
 *   never writes it), its `allowedRoles` still refuses the roles it leaves out, as it did (`legacyRefusal`).
 * - The settings themselves: the hub permission `bmo.settings`, held by the person (not by a role in one project).
 * - BMO's handoff (Wave 25a) needs `bmo.run` and "Use an LLM" on, not the direct route; the import tasks keep the Import
 *   page's handoff (`/api/import/handoff`), so they are refused here, except a stored part of one (Wave 33): its answer belongs
 *   to a conversation. That needs `import` too, as the Import page's does. Writing the folder is refused on a read-only server,
 *   as the import handoff is; reading an answer back is not (it writes only the run log, like /run).
 * - Claude Code (COD-20) answers with one person's sign-in, so it is refused, in the settings and at a run, on a server that answers other
 *   computers or has a second account (`claudeClosed`), and until somebody chose it on this computer for this folder (claudeAccept.ts).
 * - A stored conversation (Wave 33) is its owner's alone: no permission opens another person's. Storing one is not a change of the
 *   project, so a read-only server does it too. The same holds for a talk (Wave 20), which is about the main model alone: with another
 *   version shown, a round is refused (409).
 * - A person whose role has a "Cannot see" list (Wave 19) gets a prompt of the version as they see it, and the preview says so (`builtFor`).
 *   Refused to them: the settings (they say where everybody's prompts go), the import tasks, the command backend (its program can read the
 *   whole project folder), a file on this computer (it can be one of the project's own), and an answer from `result.json`, which anybody's
 *   agent can have written: they paste the reply. When their role or what it hides changed while BMO answered, the answer is not shown.
 * - A handoff of a conversation is tagged (handoffBackend.ts): an answer whose field `dp` names another prompt is refused (409),
 *   and with sign-in on, where others write in the same folder, so is a result.json without one. Writing the files waits for no
 *   command run (409 while one goes on). Once such an answer was taken, the files are removed: the folder is everyone's.
 * - An observed call (Wave 29, RUN-02, the `call` selector): only for a person who may see the run log, on the same terms as its own routes
 *   (`maySeeCalls`: a browser on this machine, the permission `testing`), about main with nothing compared, and never for a role with a "Cannot
 *   see" list, since a call can name anything. Asked before anything is planned, and again after a wait. Its prompt in the handoff folder is
 *   tagged as a conversation's is and removed once its answer was taken; a command run removes it itself (commandBackend.ts); the run log
 *   (`DELETE /api/testing/calls`) and `dp serve` remove one that still waits (waitingCall.ts).
 * - A file on the person's computer (Wave 16b, the `localFile` selector of explain, ask and challenge; since Wave 15b of a level of an import too): read for that one
 *   run only where dp runs on this computer and the request came from it (openLocal.ts), and with sign-in on only for a
 *   holder of the hub permission `bmo.settings` (the file is read with the rights of the account that runs dp); 403
 *   otherwise. It must be one of the scope's text files on the person's computer (packAttachments.ts `readPickedFile`).
 * The backend is never a request's choice: `AppOptions.bmoBackend` (tests), else the direct backend the settings name; the
 * handoff routes always use the handoff (never the plugged-in backend).
 * The settings live with the credentials (the hub's `.dp/` in a hub), not in the project or its sidecar.
 */

import path from "node:path";
import type { Context, Hono } from "hono";
import fs from "node:fs";
import os from "node:os";
import { asBmoError, BmoError, type Backend } from "../../assistant/backend.js";
import { commandBackend, testCommand, withCommandLock, type CommandOptions } from "../../assistant/commandBackend.js";
import { acceptCommand, commandAcceptance, forgetCommand, savingAccepts } from "../../assistant/commandAccept.js";
import { acceptClaude, choosesClaude, claudeAcceptance, claudeMissing, isClaudeAccepted, noteClaude, noteClaudeTested } from "../../assistant/claudeAccept.js";
import { lookAtClaude, testClaude } from "../../assistant/claudeBackend.js";
import { FILE_NOT_STORED, NOT_STORED_AS_IS } from "../../assistant/conversations.js";
import {
  BMO_HANDOFF_INSTRUCTION,
  bmoHandoffDir,
  clearBmoHandoff,
  handoffBackendAt,
  handoffPrompt,
  holdsAnswer,
  noteGivenUp,
  noteRefused,
  noteTaken,
  openBmoHandoffDir,
  testHandoffRoute,
  pastedBackendAt,
  readHandoffResultAt,
  readManifestAt,
  readTold,
  TAG_FIELD,
  tagOf,
  takeTag,
  UNREAD_ANSWER,
  UNSEALED_ANSWER,
  unreadAnswer,
  writeBmoHandoff,
} from "../../assistant/handoffBackend.js";
import { HANDOFF_TASKS, importPromptBy } from "../../assistant/importTasks.js";
import { keepSummary } from "../../assistant/digestKeep.js";
import { checkPaste, pasteExpectedOf, pasteProblemBack } from "../../assistant/pasteCheck.js";
import { CALL_MAIN_ONLY, type CallSeen } from "../../assistant/observedCall.js";
import { BMO_HANDOFF_FOLDER, PROMPT_VERSION, templateRef } from "../../assistant/prompts.js";
import type { Fetch } from "../../core/util.js";
import { directBackend, directFetchOf } from "../../assistant/providerBackend.js";
import {
  BmoInvalid,
  destinationOf,
  EFFECT,
  maskReportOf,
  planHashOf,
  planOptionsOf,
  planTask,
  previewOf,
  runBmo,
  SightChanged,
  StalePreview,
  staleOf,
  taskList,
  type BmoEnv,
  type Found,
  type Planned,
  type PlanOptions,
  type RunDeps,
  type Selectors,
} from "../../assistant/runTask.js";
import { testDirectRoute } from "../../assistant/connectionTest.js";
import { readRuntime, reportedWindow } from "../../assistant/localRuntime.js";
import { NOT_SECRET_REL, parseNotSecret, readNotSecret, writeNotSecret } from "../../assistant/notSecret.js";
import {
  canRun,
  defaultSettings,
  effectiveModel,
  LEGACY_KEYS,
  LLM_OFF,
  DEFAULT_MODEL,
  legacyAllowedRoles,
  parseSettings,
  publicStatus,
  readSettings,
  routeFor,
  writeSettings,
  type BmoSettings,
} from "../../assistant/settings.js";
import type { ContextPack } from "../../assistant/contextPack.js";
import { MAX_ANSWER_BYTES, preview, sizeRefusal } from "../../assistant/tasks.js";
import { planWithSearch, planWritten, withFound } from "../../assistant/retrieval/forPrompt.js";
import { entriesSeen, envSeenBy, shownKey } from "../../assistant/sight.js";
import { ModelError } from "../../core/modelEdits.js";
import { NotFound } from "../../core/project.js";
import { mergedList } from "../../core/reference.js";
import { sightOf, type Sight } from "../../core/visibleModel.js";
import { PROMPT_HOLDS_CLOSED } from "../../shared/digestWords.js";
import { CLAUDE_ONE_PERSON } from "../../shared/claudeWords.js";
import { NEEDS_WHOLE, ROLE_HIDES } from "../../shared/hidingWords.js";
import { TALK_ONLY_MAIN } from "../../shared/talkWords.js";
import { asTag } from "../../shared/text.js";
import type {
  BmoClaude,
  BmoDestination,
  BmoNotSecretList,
  BmoPreview,
  BmoRouteTest,
  BmoRunFailure,
  BmoRunResult,
  BmoRuntime,
  BmoStaleFailure,
  BmoSettingsData,
  BmoStatus,
  BmoTooLongFailure,
  BmoUnreadAnswer,
  HandoffOffer,
} from "../../shared/types.js";
import type { CredentialStore } from "../../core/credentials.js";
import { logError } from "../../core/logContext.js";
import type { Obj } from "../../core/util.js";
import { authorLookupOf } from "../../assistant/packComments.js";
import { PICK_NOT_HERE, PICK_SIGN_IN, readPickedFile } from "../../assistant/packAttachments.js";
import { actingAs, decide, heldHub, READ_ONLY_SERVER, type Auth, type Who } from "../auth.js";
import { listsHere } from "../audience.js";
import { askedHere, canOpenHere } from "../openLocal.js";
import { chatsOf, registerBmoConversations, turnRef, type Asked, type Planning } from "./bmoConversations.js";
import { registerBmoTalk } from "./bmoTalk.js";
import { knownRuleAnywhere, maySetBmo, ruleAnywhere, whoOf, type HubCtx } from "./hub.js";
import { actingNow, HttpError, objBody, type Ctx } from "../routeContext.js";
import { TestingError } from "../testSession.js";
import { intoCards, needCards, needCardsTask, putOnCards } from "./bmoCards.js";
import { maySeeCalls } from "./testing.js";

/** A read-only server and the command backend: the run writes the prompt's files in the project before the program starts. */
const COMMAND_READ_ONLY = `${READ_ONLY_SERVER} BMO's command backend writes the prompt's files in the project folder before it runs the command.`;

/** A person with a rule and an answer in the folder that every agent of the project writes to. */
const PASTE_ONLY = `${ROLE_HIDES} So dp reads no answer from the project folder for you: paste the reply of your agent or chat app.`;

/** The run log, and what is made of it, stays on the computer that runs dp. */
const CALLS_NOT_HERE = "A call is sent to BMO only from a browser on the machine that runs dp serve.";

/** Where the plain-language refusals of a draft task point: the handoff, which needs no model call. */
const handoffHint = (task: string): string => `For your own coding agent, ${importPromptBy(task)}; the result comes back through the import file.`;

/** The settings of a hub or project folder; a file that cannot be read gives the defaults with LLM use off and says why (`problem`). */
function settingsOf(root: string): { s: BmoSettings; problem: string | null } {
  try {
    return { s: readSettings(root), problem: null };
  } catch (e) {
    if (e instanceof ModelError) return { s: { ...defaultSettings(), enabled: false }, problem: e.message };
    throw e;
  }
}

/**
 * Claude Code (COD-20) answers with the sign-in of one person, so it is used only on a dP they have to themselves: a server that answers this computer
 * alone, asked from this computer (never through a proxy), with no second account. Why it is not, when these settings choose it; null: it may be used,
 * or another way is chosen.
 */
const claudeClosed = (c: Context, s: BmoSettings, at: { localAdmin: boolean; auth: Pick<Auth, "loginRequired" | "userCount"> }): string | null =>
  choosesClaude(s) && (!at.localAdmin || !askedHere(c) || (at.auth.loginRequired && at.auth.userCount > 1)) ? CLAUDE_ONE_PERSON : null;

/**
 * `POST /api/bmo/claude` (hub and project alike; `bmo.settings`): is Claude Code on this computer, and signed in? With `connect`, one tiny question to
 * it, and only when that works the settings that make BMO use it: whoever asked for this chose it here (`noteClaude`).
 */
async function claudeRoute(c: Context, at: { root: string } & Parameters<typeof claudeClosed>[2], status: () => BmoStatus): Promise<Response> {
  const b = await objBody(c);
  for (const k of Object.keys(b)) if (k !== "connect") throw new HttpError(422, `Unknown field "${k}"; send only "connect": dP looks for the program itself.`);
  if (b.connect !== undefined && b.connect !== true) throw new HttpError(422, '"connect" must be true (or left out: dP only looks).');
  const wanted = (): BmoSettings => {
    const { s, problem } = settingsOf(at.root);
    if (problem) throw new HttpError(422, problem);
    // Who may run BMO is kept by `writeSettings`. The address, the key and the model of another provider are not for this one.
    const { allowedRoles: _r, projects: _p, endpoint: _e, allowCustomEndpoint: _a, credential: _c, model, ...kept } = s;
    return { ...kept, enabled: true, backend: "direct", provider: "claude-code", ...(model?.startsWith("claude-") ? { model } : {}) };
  };
  const closed = () => claudeClosed(c, { ...defaultSettings(), backend: "direct", provider: "claude-code" }, at);
  const no = (reason: string): BmoClaude => ({ ready: false, program: null, version: null, plan: null, reason });
  const shut = closed();
  if (shut) return c.json(no(shut));
  const before = JSON.stringify(settingsOf(at.root).s);
  const look = await lookAtClaude(at.root);
  if (!b.connect || !look.ready || !look.program) return c.json(look);
  const test = await testClaude(look.program, effectiveModel(wanted())!);
  if (test.result !== "works") return c.json({ ...look, ready: false, reason: test.reason } satisfies BmoClaude);
  // The question took a while: what somebody saved meanwhile stays (they may have switched BMO off), and a second account closes this here too.
  const now = closed();
  if (now) return c.json(no(now));
  const s = settingsOf(at.root).s;
  // A second press of the same button: the first one saved it meanwhile.
  if (s.enabled && choosesClaude(s) && isClaudeAccepted(at.root, look.program)) {
    noteClaudeTested(at.root, look.program, look.version);
    return c.json({ ...look, connected: status() } satisfies BmoClaude);
  }
  if (JSON.stringify(s) !== before) throw new HttpError(409, "The BMO settings changed while dP asked Claude Code, so nothing was saved. Look at them, then try again.");
  acceptClaude(at.root, { program: look.program, version: look.version });
  saveSettings(c, { ...wanted() }, at);
  return c.json({ ...look, connected: status() } satisfies BmoClaude);
}

/** The status the settings page and the run button read. The route (Wave 25a) comes from the settings (`routeFor`): a file
 *  that cannot be read is no route, and a plugged-in backend (tests) stands in for a direct route that is not ready. `ruled`: BmoStatus.partial. */
function statusFor(
  root: string,
  s: BmoSettings,
  problem: string | null,
  creds: CredentialStore,
  g: { ok: true } | { ok: false; reason: string },
  admin: boolean,
  ruled: boolean,
  fake: boolean,
  closed: string | null,
): BmoStatus {
  const none = problem ?? (s.enabled ? closed : null);
  let r = none ? { route: "none" as const, ready: { ok: false as const, reason: none } } : routeFor(s, creds, root);
  if (fake && s.enabled && r.route === "none") r = { route: "direct", ready: { ok: true } };
  return {
    ...publicStatus(s, creds),
    defaultModels: DEFAULT_MODEL,
    canRun: g.ok ? { ok: true } : { ok: false, reason: g.reason },
    route: r.route,
    routeReady: r.ready.ok ? { ok: true } : { ok: false, reason: r.ready.reason },
    canAdmin: admin,
    ...(ruled ? { partial: true as const } : {}),
    commandAcceptance: problem ? null : commandAcceptance(root, s),
    claudeAcceptance: problem ? null : claudeAcceptance(root, s),
    tasks: taskList(),
    fake,
    problem,
    settings: admin ? (s satisfies BmoSettingsData) : null,
  };
}

/** The answer to a settings change: 422 with the field errors, or null when `b` may be written. Who may run BMO is no
 *  longer a setting (`bmo.run` in each role), so the fields that said it before Wave 26 are refused. */
function settingsRefusal(c: Context, b: Record<string, unknown>, at: { root: string } & Parameters<typeof claudeClosed>[2]): Response | null {
  const legacy = LEGACY_KEYS.filter((k) => k in b).map((k) => ({
    pointer: `/${k}`,
    message: "Who may run BMO is the permission `bmo.run` of each role now (People and permissions), not a BMO setting.",
  }));
  const { settings: parsed, errors } = parseSettings(b);
  const all = [...legacy, ...errors.filter((e) => !legacy.some((l) => e.pointer.startsWith(l.pointer)))];
  if (parsed && !legacy.length) {
    const before = settingsOf(at.root);
    // With BMO off they may be saved: a person who switches it off is not asked to choose another way first (`saveSettings` accepts nothing then).
    const closed = claudeClosed(c, parsed, at);
    if (closed && parsed.enabled) throw new HttpError(403, closed);
    const missing = claudeMissing(at.root, before.problem ? null : before.s, parsed);
    if (missing) throw new HttpError(422, missing);
    return null;
  }
  return c.json({ detail: `The settings are not valid: ${all.map((e) => `${e.pointer || "/"}: ${e.message}`).join("; ")}`, errors: all }, 422);
}

/**
 * Write a settings change typed on this machine, and record its command as accepted here (`savingAccepts`: not the same
 * arguments as a command in the file that nobody accepted). A change without a command drops the folder's acceptance. The same for Claude Code
 * (`noteClaude`), which nobody can choose where it is closed.
 */
function saveSettings(c: Context, b: Record<string, unknown>, at: { root: string } & Parameters<typeof claudeClosed>[2]): void {
  const { root } = at;
  const before = settingsOf(root);
  const saved = writeSettings(root, b);
  if (!saved.command) forgetCommand(root);
  else if (savingAccepts(root, before.problem ? null : before.s, saved)) acceptCommand(root, saved);
  noteClaude(root, before.problem ? null : before.s, saved, { closed: claudeClosed(c, saved, at) !== null });
}

/**
 * `POST /api/bmo/command/accept` (hub and project alike; `bmo.settings`): accept the settings' command on this machine when
 * `hash` is the one the status showed for it, so the person accepts exactly what they saw. Settings that choose Claude Code: the program dP found.
 */
async function acceptRoute(c: Context, at: { root: string; readOnly: boolean } & Parameters<typeof claudeClosed>[2], status: () => BmoStatus): Promise<Response> {
  const { root } = at;
  if (at.readOnly) throw new HttpError(403, READ_ONLY_SERVER);
  const b = await objBody(c);
  for (const k of Object.keys(b)) if (k !== "hash") throw new HttpError(422, `Unknown field "${k}"; send only "hash" (the command's hash the status shows).`);
  if (typeof b.hash !== "string" || !b.hash) throw new HttpError(422, '"hash" is required: the command\'s hash the status shows (commandAcceptance.hash).');
  const { s, problem } = settingsOf(root);
  if (problem) throw new HttpError(422, problem);
  const closed = claudeClosed(c, s, at);
  if (closed) throw new HttpError(403, closed);
  const claude = claudeAcceptance(root, s);
  if (claude) {
    if (claude.hash !== b.hash) throw new HttpError(409, "The claude program on this computer changed since it was shown: look at it again before you use it.");
    acceptClaude(root);
    return c.json(status());
  }
  const a = commandAcceptance(root, s);
  if (!a) throw new HttpError(422, "No command is set in the BMO settings.");
  if (a.hash !== b.hash) throw new HttpError(409, "The command in the BMO settings changed since it was shown: look at it again before you accept it.");
  acceptCommand(root, s);
  return c.json(status());
}

/**
 * `POST /api/bmo/runtime` (hub and project alike; `bmo.settings`): what the local runtime says of the settings' model. The body
 * is an empty object: the address and the model are the settings'. With LLM use off, or settings that cannot be read, no call is made.
 */
async function runtimeRoute(c: Context, root: string, fetchFn: Fetch): Promise<Response> {
  const b = await objBody(c);
  for (const k of Object.keys(b)) throw new HttpError(422, `Unknown field "${k}"; send an empty object: the model and its address are those of the BMO settings.`);
  const { s, problem } = settingsOf(root);
  const none = { provider: s.provider ?? null, model: effectiveModel(s), window: null, loaded: null, gpuPercent: null, loadedContext: null };
  if (!s.enabled) return c.json({ ...none, reason: problem ?? LLM_OFF } satisfies BmoRuntime);
  return c.json((await readRuntime(s, { fetch: directFetchOf(fetchFn) })) satisfies BmoRuntime);
}

/**
 * While a settings file of before Wave 26 has not been moved into the roles (a read-only server, or a project that could
 * not be written), its `allowedRoles` refuses the roles it leaves out, exactly as it did: the role it checked was the
 * signed-in role, "viewer" on a read-only server, "architect" with sign-in off.
 */
function legacyRefusal(s: BmoSettings, w: Who, project: string | null): string | null {
  const allowed = legacyAllowedRoles(s, project);
  if (!allowed) return null;
  const role = w.readOnlyServer ? "viewer" : w.user ? w.role : "architect";
  return allowed.includes(role) ? null : `BMO is not open to the ${role} role here.`;
}

/**
 * The hub's own BMO routes (the settings belong to the hub, so the settings page of a hub must not depend on one
 * of its projects): `GET /api/bmo` and `PUT /api/bmo/settings` without `X-DP-Project`. Only a holder of the hub
 * permission `bmo.settings` may change or see the settings. A run always happens in a project (which checks `bmo.run`
 * there), so the status here says only whether the settings allow one. The same file as the projects use (`<hub>/.dp/bmo.json`).
 */
export function registerHubBmo(app: Hono, hub: HubCtx, credentials: CredentialStore, fake: boolean, fetchFn?: Fetch, command: CommandOptions = {}): void {
  const root = hub.dir;
  const status = (c: Context): BmoStatus => {
    const { s, problem } = settingsOf(root);
    const closed = claudeClosed(c, s, hub);
    // With a plugged-in backend (tests) the provider checks are skipped, as in a project; "Use an LLM" off is never skipped.
    const g = !s.enabled
      ? { ok: false as const, reason: problem ?? LLM_OFF }
      : fake
        ? { ok: true as const }
        : (problem ?? closed)
          ? { ok: false as const, reason: (problem ?? closed)! }
          : canRun(s, credentials, root);
    return statusFor(root, s, problem, credentials, g, maySetBmo(hub, c), knownRuleAnywhere(hub, c), fake, closed);
  };
  // With `X-DP-Project` the request is one project's (`bmo.run` there applies): the project answers it.
  const forProject = (c: Context): boolean => !!c.req.header("x-dp-project")?.trim();
  app.get("/api/bmo", async (c, next) => (forProject(c) ? next() : c.json(status(c))));
  app.put("/api/bmo/settings", async (c, next) => {
    if (forProject(c)) return next();
    const why = decide("bmo.settings", whoOf(hub, c), "main");
    if (why) throw new HttpError(403, why);
    const b = await objBody(c);
    const at = { root, localAdmin: hub.localAdmin, auth: hub.auth };
    const refused = settingsRefusal(c, b, at);
    if (refused) return refused;
    saveSettings(c, b, at);
    return c.json(status(c));
  });
  app.post("/api/bmo/command/accept", async (c, next) => {
    if (forProject(c)) return next();
    const why = decide("bmo.settings", whoOf(hub, c), "main");
    if (why) throw new HttpError(403, why);
    return acceptRoute(c, { root, readOnly: hub.readOnly, localAdmin: hub.localAdmin, auth: hub.auth }, () => status(c));
  });
  // Test per route at hub level (Wave 25a): the direct route tests the hub's own settings; the handoff folder belongs to a
  // project, so without `X-DP-Project` it is refused with a plain sentence. With the header the project answers. The command
  // route (Wave 25b) has no project here, so its program runs in a new empty folder under the system's temporary folder,
  // removed afterwards.
  app.post("/api/bmo/test", async (c, next) => {
    if (forProject(c)) return next();
    const why = decide("bmo.settings", whoOf(hub, c), "main");
    if (why) throw new HttpError(403, why);
    const b = await objBody(c);
    const route = testRouteOf(b, settingsOf(root).s);
    if (route === "handoff") throw new HttpError(422, "Pick a project to test its handoff folder.");
    const { s, problem } = settingsOf(root);
    const answer = (result: BmoRouteTest["result"], reason: string): Response => c.json({ route, result, reason } satisfies BmoRouteTest);
    const shut = problem ?? (s.enabled ? claudeClosed(c, s, hub) : LLM_OFF);
    if (shut) return answer("refused", shut);
    if (route === "command") {
      if (ruleAnywhere(hub, c)) return answer("refused", NEEDS_WHOLE); // the program can read the projects from any folder
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dp-bmo-test-"));
      try {
        const r = await testCommand(s, root, tmp, command);
        return answer(r.result, r.reason);
      } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
      }
    }
    const r = await testDirectRoute(s, credentials, { fetch: directFetchOf(fetchFn ?? ((url, init) => fetch(url, init))), root });
    return answer(r.result, r.reason);
  });
  app.post("/api/bmo/runtime", async (c, next) => {
    if (forProject(c)) return next();
    const why = decide("bmo.settings", whoOf(hub, c), "main");
    if (why) throw new HttpError(403, why);
    return runtimeRoute(c, root, fetchFn ?? ((url, init) => fetch(url, init)));
  });
  app.post("/api/bmo/claude", async (c, next) => {
    if (forProject(c)) return next();
    const why = decide("bmo.settings", whoOf(hub, c), "main");
    if (why) throw new HttpError(403, why);
    return claudeRoute(c, { root, localAdmin: hub.localAdmin, auth: hub.auth }, () => status(c));
  });
}

/** The `route` of a Test request (or the one the settings give), after the body is checked: only `route` may be sent. */
function testRouteOf(b: Record<string, unknown>, s: BmoSettings): BmoRouteTest["route"] {
  for (const k of Object.keys(b)) if (k !== "route") throw new HttpError(422, `Unknown field "${k}"; send only "route" ("direct", "handoff" or "command").`);
  if (b.route !== undefined && b.route !== "direct" && b.route !== "handoff" && b.route !== "command")
    throw new HttpError(422, '"route" must be "direct", "handoff" or "command" (or left out: the route the settings give).');
  return (b.route as BmoRouteTest["route"] | undefined) ?? (s.backend === "handoff" ? "handoff" : s.backend === "command" ? "command" : "direct");
}

const KIND_STATUS: Record<BmoError["kind"], number> = { off: 409, refused: 422, "invalid-output": 422, "too-large": 413, backend: 502, busy: 409 };

export function registerBmo(app: Hono, ctx: Ctx): void {
  const { project, drafts, disk, sel, who } = ctx;
  /** Settings and the run log live next to the credentials: the hub folder in a hub, the project folder otherwise. */
  const root = ctx.credentials.root;
  const dpDir = path.join(path.resolve(root), ".dp");

  const settings = (): { s: BmoSettings; problem: string | null } => settingsOf(root);

  /**
   * Whether the caller has a rule in this project, or in another project of the hub. The settings are the hub's, and the program of the command
   * backend can read the other projects from this one's folder.
   */
  const ruled = (c: Context): boolean => !!sel().sight || !!ctx.ruleInHub?.(who(c).user?.name);

  /** May the caller run BMO now? `bmo.run` here, then "Use an LLM", then the settings; a plugged-in backend (tests) skips
   *  only the provider checks. `handoff`: BMO's handoff, which needs no direct route (the provider checks are not made). */
  const gate = (c: Context, s: BmoSettings, problem: string | null, handoff = false): { ok: true } | { ok: false; status: 403 | 409; reason: string } => {
    const w = who(c);
    const why = decide("bmo.run", w, "main") ?? legacyRefusal(s, w, ctx.projectId);
    if (why) return { ok: false, status: 403, reason: why };
    // "Use an LLM" off (or a settings file that cannot be read, which reads as off) comes before the plugged-in backend:
    // with it off nothing is built and no backend is ever called (COD-10).
    if (!s.enabled) return { ok: false, status: 409, reason: problem ?? LLM_OFF };
    if (handoff || ctx.bmoBackend) return { ok: true };
    if (s.backend === "command" && ruled(c)) return { ok: false, status: 403, reason: NEEDS_WHOLE };
    if (problem) return { ok: false, status: 409, reason: problem };
    // The command backend (Wave 25b): ready when a command is set (routeFor); `canRun` stays the direct route's check. It
    // writes the prompt's files in the project before the program runs, so a read-only server refuses it.
    if (s.backend === "command" && ctx.readOnly) return { ok: false, status: 403, reason: COMMAND_READ_ONLY };
    const closed = claudeClosed(c, s, ctx);
    if (closed) return { ok: false, status: 403, reason: closed };
    const r = s.backend === "command" ? routeFor(s, ctx.credentials, root).ready : canRun(s, ctx.credentials, root);
    return r.ok ? r : { ok: false, status: 409, reason: r.reason };
  };

  /** The settings are the hub's (shared by every project): the hub permission `bmo.settings`, held by the person. Not with a rule: the settings say where the prompts of people who see everything go. */
  const canAdmin = (c: Context): boolean => decide("bmo.settings", who(c), "main") === null && !ruled(c);

  const statusOf = (c: Context): BmoStatus => {
    const { s, problem } = settings();
    const g = gate(c, s, problem);
    const status = statusFor(root, s, problem, ctx.credentials, g, canAdmin(c), ruled(c), !!ctx.bmoBackend, claudeClosed(c, s, ctx));
    return commandRoute(s) && ruled(c) ? { ...status, route: "none", routeReady: { ok: false, reason: NEEDS_WHOLE } } : status;
  };

  app.get("/api/bmo", (c) => c.json(statusOf(c)));

  // ---------------------------------------------------------------- the "not a secret" list (Wave 25a, COD-03)

  // The project's own list (`<project>/.dp/`, in a hub too): key names and paths only, never a value, so anyone who can read
  // BMO's status may read it, without what names a hidden part. Changing it is the hub permission `bmo.settings` (ROUTE_RULES), never on a read-only server.
  const notSecretList = (): BmoNotSecretList => {
    const r = readNotSecret(project.root);
    const { sight, hidden } = sel();
    return { entries: sight ? entriesSeen(r.entries, hidden) : r.entries, file: NOT_SECRET_REL, problem: r.problem };
  };
  app.get("/api/bmo/not-secret", (c) => c.json(notSecretList()));
  app.put("/api/bmo/not-secret", async (c) => {
    if (ctx.readOnly) throw new HttpError(403, READ_ONLY_SERVER);
    const b = await objBody(c);
    const { entries, errors } = parseNotSecret(b);
    if (errors.length) return c.json({ detail: `The list is not valid: ${errors.map((e) => `${e.pointer || "/"}: ${e.message}`).join("; ")}`, errors }, 422);
    writeNotSecret(project.root, entries);
    return c.json(notSecretList());
  });

  // ---------------------------------------------------------------- Test per route (Wave 25a, design item 5)

  // `bmo.settings` (ROUTE_RULES). Direct: the provider's one free call (the model list; Ollama's tags) to the settings' own
  // address with the credential a run would use, never recorded and never with the key in the answer. Handoff: BMO's
  // handoff folder is plain, can be written (a probe file is written and removed), and a result.json there belongs to the
  // folder's prompt. With "Use an LLM" off nothing is tried.
  // Command (Wave 25b): the configured program runs in BMO's handoff folder with the word "ping" on its standard input, the
  // same cleaned environment and caps as a run, for at most 30 s; its output is never shown.
  app.post("/api/bmo/test", async (c) => {
    const b = await objBody(c);
    const { s, problem } = settings();
    const route = testRouteOf(b, s);
    const answer = (result: BmoRouteTest["result"], reason: string): Response => c.json({ route, result, reason } satisfies BmoRouteTest);
    const shut = problem ?? (s.enabled ? claudeClosed(c, s, ctx) : LLM_OFF);
    if (shut) return answer("refused", shut);
    if (route === "handoff") {
      const r = testHandoffRoute(project.root);
      return answer(r.result, r.reason);
    }
    if (route === "command") {
      if (ruled(c)) return answer("refused", NEEDS_WHOLE);
      let dir: string;
      try {
        dir = openBmoHandoffDir(project.root, true)!;
      } catch (e) {
        if (e instanceof BmoError) return answer("refused", e.message);
        return answer("unreachable", `dp cannot make ${BMO_HANDOFF_FOLDER}/: ${(e as Error).message}`);
      }
      // One command run at a time in a project (the Test runs in the same folder); the program's standard error is never answered.
      try {
        const r = await withCommandLock(project.root, () => testCommand(s, root, dir, ctx.bmoCommand));
        return answer(r.result, r.reason);
      } catch (e) {
        if (e instanceof BmoError && e.kind === "busy") return c.json({ detail: e.message }, 409);
        throw e;
      }
    }
    const r = await testDirectRoute(s, ctx.credentials, { fetch: directFetchOf(ctx.fetch), root });
    return answer(r.result, r.reason);
  });

  // What the local runtime says of the settings' model (Wave 14a; ROUTE_RULES "bmo.settings").
  app.post("/api/bmo/runtime", (c) => runtimeRoute(c, root, ctx.fetch));

  // Whether Claude Code is on this computer and signed in (COD-20; ROUTE_RULES "bmo.settings").
  app.post("/api/bmo/claude", (c) => claudeRoute(c, { root, localAdmin: ctx.localAdmin, auth: ctx.auth }, () => statusOf(c)));

  // ROUTE_RULES ("bmo.settings") has refused everyone else before this runs.
  app.put("/api/bmo/settings", async (c) => {
    const b = await objBody(c);
    const at = { root, localAdmin: ctx.localAdmin, auth: ctx.auth };
    const refused = settingsRefusal(c, b, at);
    if (refused) return refused;
    saveSettings(c, b, at);
    return c.json(statusOf(c));
  });

  // Accept the settings' command on this machine (ROUTE_RULES "bmo.settings"; never on a read-only server).
  app.post("/api/bmo/command/accept", (c) => acceptRoute(c, { root, readOnly: ctx.readOnly, localAdmin: ctx.localAdmin, auth: ctx.auth }, () => statusOf(c)));

  // ---------------------------------------------------------------- preview and run

  /**
   * Why BMO may not read a file on this computer for this request (Wave 16b, the `localFile` selector), or null: dp must run
   * on this computer and the request come from it, as for opening a file (openLocal.ts); with sign-in on, the person must
   * also hold the hub permission `bmo.settings`, since the file is read with the rights of the account that runs dp.
   */
  const localReadRefusal = (c: Context): string | null => {
    if (sel().sight) return NEEDS_WHOLE; // the project's own files are on this computer too
    if (!canOpenHere(ctx.opener, c)) return PICK_NOT_HERE;
    const w = who(c);
    if (w.loginRequired && !heldHub(w).includes("bmo.settings")) return PICK_SIGN_IN;
    return null;
  };

  /** Refuses a request about an observed call to whoever may not see the run log, or with another version of the model shown. */
  const needCalls = (c: Context): void => {
    const why = decide("testing", actingNow(ctx, c), "main");
    if (why) throw new HttpError(403, why);
    if (!maySeeCalls(c, ctx)) throw new HttpError(403, CALLS_NOT_HERE);
    const { sight, ref, cmp } = sel();
    if (sight || sightNow(c)() !== null) throw new HttpError(403, NEEDS_WHOLE);
    if (ref !== "main" || cmp) throw new HttpError(409, CALL_MAIN_ONLY);
  };

  /** A call of the run log as the browser shows it; null: it is gone. 409 where there is no testing mode (a hub's catalog). */
  const callOf = (id: string): CallSeen | null => {
    try {
      return ctx.testing.detail(id);
    } catch (e) {
      if (!(e instanceof TestingError)) throw e;
      if (e.status === 404) return null;
      throw new HttpError(e.status, e.message);
    }
  };

  const env = (c: Context): BmoEnv => {
    const s = sel();
    // Comments come from the project's store; who holds `edit` is asked of the server's sign-in (in a hub the users
    // file is the hub's, so the project's own folder cannot answer it).
    return {
      project,
      drafts,
      disk,
      view: { src: s.src, ref: s.ref, code: s.code },
      sight: s.sight,
      comments: ctx.comments.list(),
      authors: authorLookupOf(ctx.auth, ctx.projectId ?? null, project.root),
      notes: () => mergedList(ctx.reference, ctx.hubReference),
      noLinesExpected: ctx.noLinesExpected,
      // A file on this computer is read for one run only where that is allowed (and only the one the person picked).
      ...(localReadRefusal(c) === null ? { readLocal: (stored: string) => readPickedFile(stored, undefined, project.root) } : {}),
      ...(maySeeCalls(c, ctx) ? { calls: callOf } : {}),
    };
  };

  /** What the person's role sees when the answer is there: it can have another list by then, or they another role. */
  const sightNow = (c: Context) => (): Sight | null | undefined => {
    const w = who(c);
    const now = ctx.auth.roleAndRule(w.user?.name, ctx.projectId ?? null, project.root);
    return now ? ctx.sightFor(w.user ? actingAs(w, now.role) : w) : undefined;
  };

  /** What a run needs besides (`RunDeps.rightsNow`): `bmo.run`, and for a prompt about an observed call the run log. The LLM can take minutes. */
  const rightsNow = (c: Context, plan: Planned) => (): void => {
    const why = decide("bmo.run", actingNow(ctx, c), "main");
    if (why) throw new HttpError(403, why);
    if (plan.call) needCalls(c);
  };

  /** Rights beyond `bmo.run` that this task needs (see the file header); throws 403 / 422. `cards`: the answer goes onto the cards. */
  const needRights = (c: Context, selectors: Selectors, cards: boolean): void => {
    const effect = EFFECT[selectors.task];
    const w = who(c);
    if (cards) {
      const why = decide("import", w, "main");
      if (why) throw new HttpError(403, `${why} The answer would be stored for the questions of the guided import.`);
    } else if (effect === "new-draft") {
      const why = decide("draft.create", w, "main");
      if (why) throw new HttpError(403, `${why} This task makes a draft. ${handoffHint(selectors.task)}`);
    } else if (effect === "edit-draft") {
      const { ref } = sel();
      if (!ref.startsWith("draft:")) throw new HttpError(422, "This task writes into a draft: select one first (header X-DP-Model: draft:<id>).");
      const why = decide("edit", w, ref, drafts.info(ctx.draftId(ref)).author ?? null);
      if (why) throw new HttpError(403, `${why} This task writes a proposed decision into the draft.`);
    }
  };

  /** The stored conversations of whoever asks (Wave 33), and the turn a request is about. */
  const chats = chatsOf(ctx);

  /**
   * Everything between the selectors and the prompt: the settings gate, then the refusals and the draft rights for these
   * selectors (the ones a stored turn has, when the request named one), then (Wave 14a) the model's context window, asked of
   * the local runtime when it is not in the settings. `handoff`: for BMO's handoff (the handoff variant; no direct route
   * needed; no import task but a part of one, which `parts` says is being planned; `write`: refused on a read-only server).
   * `cards`: the answer goes onto the cards of the guided import.
   */
  const ready = async (c: Context, selectors: Selectors, handoff?: { write: boolean; parts?: boolean }, cards = false): Promise<{ s: BmoSettings; options: PlanOptions }> => {
    const { s, problem } = settings();
    const g = gate(c, s, problem, !!handoff);
    if (!g.ok) throw new HttpError(g.status, g.reason);
    if (selectors.task === "talk" && sel().ref !== "main") throw new HttpError(409, TALK_ONLY_MAIN);
    if (cards) needCardsTask(selectors.task);
    if (sel().sight && ((HANDOFF_TASKS as readonly string[]).includes(selectors.task) || selectors.task === "digest-summary")) throw new HttpError(403, NEEDS_WHOLE);
    if (selectors.localFile !== undefined) {
      const why = localReadRefusal(c);
      if (why) throw new HttpError(403, why);
    }
    if (selectors.call !== undefined) needCalls(c);
    const command = !handoff && commandRoute(s);
    if (command) {
      if (ctx.readOnly) throw new HttpError(403, COMMAND_READ_ONLY);
      if ((HANDOFF_TASKS as readonly string[]).includes(selectors.task))
        throw new HttpError(422, `The task "${selectors.task}" makes an import file: the command backend does not run it; ${importPromptBy(selectors.task)}.`);
    }
    if (handoff) {
      if (handoff.write && ctx.readOnly) throw new HttpError(403, `${READ_ONLY_SERVER} BMO's handoff writes files in the project folder.`);
      if ((HANDOFF_TASKS as readonly string[]).includes(selectors.task)) {
        if (!selectors.part && !handoff.parts) throw new HttpError(422, `The task "${selectors.task}" makes an import file: ${importPromptBy(selectors.task)}.`);
        const why = decide("import", who(c), "main");
        if (why) throw new HttpError(403, `${why} The handoff of an import needs it.`);
      }
    }
    needRights(c, selectors, cards);
    if (cards) {
      if (selectors.sendAsIs === "all")
        throw new HttpError(
          422,
          '"sendAsIs": "all" is not taken for an answer that is added to the questions of the guided import: everyone in the project can open them, so dp has to keep those values out of it. Choose the masked items one by one.',
        );
      needCards(ctx);
    }
    // Read for this request and never kept: the run asks again, and another answer is another hash. It never throws. A handoff
    // goes to the person's own agent and a plugged-in backend (tests) is no Ollama, so neither asks.
    const reported = handoff || ctx.bmoBackend ? null : await reportedWindow(s, { fetch: directFetchOf(ctx.fetch) });
    if (selectors.call !== undefined) needCalls(c); // that took a while
    // The budget caps the digest and what dp fills up to; a prompt over what the window leaves (without one: over
    // runTokenLimit(budget), settings.ts) is refused as too large.
    // The command backend gets the handoff variant: the program may write result.json in the folder it runs in.
    return { s, options: planOptionsOf(s, { reported, handoff: !!handoff, command }) };
  };

  /** What was made with `from` took a while: 403 when the person may not run BMO any more, 409 when they see something else now, or the settings or the dot paths changed. Call it before the wait; what it gives, after. */
  const rightsAgain = (c: Context, from: BmoEnv, call = false): (() => void) => {
    const saw = shownKey(from.sight ?? null, from);
    const asked = JSON.stringify(settings().s);
    const dotKey = (): string => ctx.dotPaths.rule().key;
    const dots = from.view.code.dots?.key ?? dotKey();
    return () => {
      const why = decide("bmo.run", actingNow(ctx, c), "main");
      if (why) throw new HttpError(403, why);
      if (call) needCalls(c);
      const now = sightNow(c)();
      if (now === undefined || shownKey(now, from) !== saw) throw new HttpError(409, new SightChanged("search").message);
      const { s, problem } = settings();
      if (!s.enabled) throw new HttpError(409, problem ?? LLM_OFF);
      if (JSON.stringify(s) !== asked || dotKey() !== dots)
        throw new HttpError(409, "The BMO settings, or the dot files dp may read, changed while dp searched the code, so nothing was sent. Ask again.");
    };
  };

  /** The plan of a new prompt, with the code a search finds for it (Wave 14b). Making the index can take seconds. */
  const planSearched = async (c: Context, selectors: Selectors, options: PlanOptions): Promise<Planned> => {
    const from = env(c);
    const again = rightsAgain(c, from, selectors.call !== undefined);
    const plan = await planWithSearch(from, selectors, options, { save: !ctx.readOnly, again, signal: c.req.raw.signal });
    if (plan.look || plan.call) again();
    return plan;
  };

  /** The plan of the prompt that a reply is read for. */
  const replyPlan = (c: Context, selectors: Selectors, options: PlanOptions): Promise<Planned> => {
    const from = env(c);
    return planWritten(from, selectors, options, { again: rightsAgain(c, from, selectors.call !== undefined), signal: c.req.raw.signal });
  };

  /** The plan of a request: its selectors, or those of the stored turn it names, then `ready`. `extra`: fields the route reads itself. */
  const prepare = async (c: Context, body: Obj, extra: readonly string[], handoff?: { write: boolean }): Promise<{ asked: Asked; s: BmoSettings; options: PlanOptions; plan: Planned }> => {
    const cards = intoCards(body);
    const asked = chats.asked(c, body, [...extra, "into"]);
    const { s, options } = await ready(c, asked.selectors, handoff, cards);
    // The reply to a written prompt is read against what that prompt was told: the person may have answered more questions of the
    // guided import since. The prompt's hash says whether it is the same one.
    const written = !!handoff && !handoff.write;
    const told = written ? readTold(project.root) : null;
    const plan = written ? await replyPlan(c, asked.selectors, { ...options, ...(told ? { interview: told } : {}) }) : await planSearched(c, asked.selectors, options);
    if (cards) plan.cards = true;
    return { asked, s, options, plan };
  };

  /** The run goes through the command backend: the settings say so, LLM use is on, and no backend is plugged in (tests). */
  const commandRoute = (s: BmoSettings): boolean => !ctx.bmoBackend && s.enabled && s.backend === "command";

  /** Where a handoff "goes": nowhere (provider "handoff", no host, no model); its hash is what the handoff routes check. */
  const handoffDest = (s: BmoSettings) => destinationOf(s, handoffBackendAt(bmoHandoffDir(project.root), BMO_HANDOFF_FOLDER));

  /** The preview body's `route`: "handoff" previews the prompt BMO's handoff writes; absent, the direct run (as before). */
  const routeOf = (b: Record<string, unknown>): "handoff" | undefined => {
    if (b.route === undefined) return undefined;
    if (b.route !== "handoff") throw new HttpError(422, '"route" must be "handoff" (or left out for a direct run).');
    return "handoff";
  };

  const backendFor = (s: BmoSettings, plan: Planned): Backend => {
    if (ctx.bmoBackend) return ctx.bmoBackend;
    // The command backend runs the settings' program on the prompt built for this plan (it refuses any other prompt).
    if (commandRoute(s))
      return commandBackend(s, { projectDir: project.root, settingsRoot: root, task: plan.task, built: preview(plan.task, plan.inputs, plan.context), call: !!plan.call }, ctx.bmoCommand);
    // The server's own fetch (tests stub it); the key goes only to the settings' host (providerBackend.ts).
    const doFetch = directFetchOf(ctx.fetch);
    return directBackend(s, ctx.credentials, { fetch: doFetch, root });
  };

  /** Takes the checked answer of a run that was asked for the cards. */
  const onCards =
    (c: Context, { task, level, container }: Selectors, plan: Planned, dest: BmoDestination): NonNullable<RunDeps["onImportFile"]> =>
    (file, warnings) => {
      needCardsTask(task); // `ready` asked before
      const from = { template: templateRef(plan.template), backend: dest.provider, model: dest.model };
      return putOnCards(ctx, c, { task, ...(level ? { level } : {}), ...(container ? { container } : {}), ...from }, file, warnings, plan.context.redaction?.sentValues());
    };

  /** Keeps the summary of a digest that BMO wrote, when the person may: `import`, besides `bmo.run`. Both are asked again when it is there. */
  const onSummary =
    (c: Context): NonNullable<RunDeps["onSummary"]> =>
    (made) =>
      keepSummary(project, made, {
        by: who(c).user?.name ?? ctx.gitName(),
        readOnly: ctx.readOnly,
        refused: () => decide("bmo.run", actingNow(ctx, c), "main") ?? decide("import", actingNow(ctx, c), "main"),
        now: ctx.now(),
        signal: c.req.raw.signal,
      });

  /** BmoError and a refused build as JSON answers with the right status. */
  const fail = (c: Context, e: unknown): Response => {
    if (e instanceof StalePreview) return c.json({ detail: e.message, stale: true } satisfies BmoStaleFailure, 409);
    if (e instanceof BmoInvalid) return c.json({ detail: e.message, errors: e.errors, pasteBack: e.pasteBack, warnings: e.warnings, ...e.reply } satisfies BmoRunFailure, 422);
    if (e instanceof BmoError && e.kind === "too-large") return c.json({ detail: e.message, suggestedWindow: e.tooLarge?.suggestedWindow ?? null } satisfies BmoTooLongFailure, 413);
    if (e instanceof BmoError) return c.json({ detail: e.message }, KIND_STATUS[e.kind] as 409);
    throw e;
  };

  /** Empty the handoff folder after the answer of a conversation, or about an observed call, was taken: the prompt and the answer are private, the folder is not. */
  const clearFolder = (asked: Asked, hash: string, tag?: string): void => {
    if (ctx.readOnly) return; // it changes no file of the project
    try {
      // A round that still waits (its answer could not be stored, or the run failed) has no files any more.
      if (clearBmoHandoff(project.root, hash, tag)) chats.inFiles(asked, false);
    } catch (e) {
      logError("designPerspectives: the files of a BMO handoff could not be removed:", e);
    }
  };

  /**
   * What the preview needs to say who can read what is in each block (SEC-08): what each role with a list gets for the same request, built as it
   * is for a person with that role; nothing with sign-in off; null for a person with a list, who is told nothing of the others'. A role that is
   * refused, or whose pack cannot be built, gets none, and so does every role while main cannot be read: what main hides now counts in every
   * version. A file of this computer is the person's alone, and refused to such a role.
   */
  const others = (c: Context, { localFile: _own, ...selectors }: Selectors, options: PlanOptions, found: Found | undefined): readonly (ContextPack | null)[] | null | undefined => {
    if (!who(c).loginRequired) return undefined;
    if (sel().sight) return null;
    try {
      project.reloadIfChanged();
    } catch {
      return [null];
    }
    // Without the run log: a role with a list gets no call, whoever asks here.
    const { calls: _mine, ...rest } = env(c);
    const whole: BmoEnv = { ...rest, person: null };
    // Roles that hide the same get the same.
    const lists = new Map(listsHere(project).map((rule) => [JSON.stringify(rule.cannotSee.map(asTag).sort()), rule]));
    return [...lists.values()].map((rule) => {
      try {
        // The same pieces, read through this role's own gate: one that it closes is not there.
        const theirs = envSeenBy(whole, sightOf(project, rule));
        const p = (found && withFound(theirs, selectors, options, found)) ?? planTask(theirs, selectors, options);
        return p.pack ?? preview(p.task, p.inputs, p.context).pack;
      } catch (e) {
        if (!(e instanceof ModelError || e instanceof NotFound || e instanceof BmoError || e instanceof HttpError))
          logError("designPerspectives: who can read a BMO prompt could not be worked out:", e);
        return null;
      }
    });
  };

  /** `prepare`, with what dp itself says of a prompt it cannot plan (a piece of a call that is cut another way now) as the answer it is. */
  const prepared = async (...asked: Parameters<typeof prepare>): Promise<Awaited<ReturnType<typeof prepare>> | Response> => {
    try {
      return await prepare(...asked);
    } catch (e) {
      if (e instanceof BmoError) return fail(asked[0], e);
      throw e;
    }
  };

  /** Whose tag a prompt in the handoff folder carries: that of a conversation's owner, or of the person who sends an observed call. Undefined: every other prompt has none. */
  const tagFor = (c: Context, asked: Asked, plan: Planned, hash: string): string | undefined => {
    const owner = asked.chat?.owner ?? (plan.call && chats.storeFor(c).owner);
    return owner === undefined ? undefined : tagOf(hash, owner);
  };

  app.post("/api/bmo/preview", async (c) => {
    const b = await objBody(c);
    const route = routeOf(b);
    const made = await prepared(c, b, ["route"], route === "handoff" ? { write: true } : undefined);
    if (made instanceof Response) return made;
    const { asked, s, options, plan } = made;
    try {
      return c.json({
        ...previewOf(plan, s, route === "handoff" ? handoffDest(s) : destinationOf(s, ctx.bmoBackend), others(c, asked.selectors, options, plan.found)),
        ...turnRef(asked),
      } satisfies BmoPreview);
    } catch (e) {
      return fail(c, asBmoError(e));
    }
  });

  // BMO's handoff (Wave 25a): the prompt previewed with route "handoff" is written for the person's own agent or chat app.
  app.post("/api/bmo/handoff", async (c) => {
    const b = await objBody(c);
    const hash = b.hash;
    if (typeof hash !== "string" || !hash) throw new HttpError(422, '"hash" is required: preview the task with "route": "handoff" first and send the hash it returned.');
    if (b.replace !== undefined && typeof b.replace !== "boolean")
      throw new HttpError(422, '"replace" must be true or false: whether to write although that deletes an answer to another prompt that nobody has read.');
    if (b.keep !== undefined && typeof b.keep !== "boolean")
      throw new HttpError(422, '"keep" must be true or false: whether an answer to this same prompt stays although dp cannot tell who wrote it.');
    try {
      const { asked, s, plan } = await prepare(c, b, ["hash", "replace", "keep"], { write: true });
      const built = preview(plan.task, plan.inputs, plan.context);
      if (hash !== planHashOf(plan, built.hash, handoffDest(s))) throw staleOf(plan);
      maskReportOf(plan, built); // a "send as it is" item that is not masked here is refused (422)
      // The answer to a prompt over the run size would be refused when it comes back, so it is not written.
      const tooLarge = sizeRefusal(plan.task, built.estTokens, plan.context);
      if (tooLarge) throw tooLarge;
      const tag = tagFor(c, asked, plan, built.hash);
      const how = {
        template: built.template,
        builtFor: plan.builtFor,
        found: plan.found,
        digests: plan.digests,
        call: plan.call?.shown,
        ...(tag === undefined ? {} : { tag }),
        ...(asked.chat && asked.chat.id !== null ? { conversation: asked.chat.id } : {}),
        // Whoever comes back to a prompt writes the same one again to read the answer that the agent wrote meanwhile.
        keepResult: b.keep === true ? ("unsealed" as const) : true,
      };
      // A command that runs now works in the same folder: its prompt and its answer are not written over.
      const manifest = await withCommandLock(project.root, () => {
        chats.stillThere(c, asked);
        const unread = b.replace === true ? null : unreadAnswer(project.root, built, how.tag);
        return Promise.resolve((unread === "same" && b.keep === true ? null : unread) ?? writeBmoHandoff(project.root, plan.task, built, how));
      });
      // The server reads no answer from the folder for a person whose role leaves something out, so it does not offer that either.
      if (manifest === "same" && !sel().sight) return c.json({ detail: UNSEALED_ANSWER, unread: true, same: true } satisfies BmoUnreadAnswer, 409);
      if (typeof manifest === "string") return c.json({ detail: UNREAD_ANSWER, unread: true } satisfies BmoUnreadAnswer, 409);
      chats.inFiles(asked, true);
      const offer: HandoffOffer = {
        ...manifest,
        prompt: handoffPrompt(plan.task, built, { ...how, folder: BMO_HANDOFF_FOLDER }),
        folder: BMO_HANDOFF_FOLDER,
        instruction: BMO_HANDOFF_INSTRUCTION,
        estTokens: built.estTokens,
      };
      return c.json(offer);
    } catch (e) {
      return fail(c, e);
    }
  });

  // The answer to BMO's handoff: result.json in the folder, or a reply a person pasted (`reply`), checked as a direct answer.
  app.post("/api/bmo/handoff/result", async (c) => {
    const b = await objBody(c);
    const reply = b.reply;
    if (reply !== undefined && typeof reply !== "string") throw new HttpError(422, '"reply" must be text: the answer as the agent or chat app wrote it.');
    if (reply === undefined && sel().sight) throw new HttpError(403, PASTE_ONLY);
    if (typeof reply === "string" && Buffer.byteLength(reply, "utf-8") > MAX_ANSWER_BYTES)
      return c.json({ detail: `The reply is over ${MAX_ANSWER_BYTES} bytes.`, suggestedWindow: null } satisfies BmoTooLongFailure, 413);
    let release = () => {};
    /** What became of an answer in the folder: noted there, so that "Write the files again" makes room for another. */
    let noted = (_as: typeof noteTaken): void => {};
    let unusable = () => {};
    try {
      release = chats.reserve(c, b);
      const { asked, s, plan } = await prepare(c, b, ["reply"], { write: false });
      const dir = openBmoHandoffDir(project.root, false);
      const manifest = dir ? readManifestAt(dir) : null;
      if (!dir || !manifest) throw new BmoError("off", `No BMO handoff has been written yet: write the files first (${BMO_HANDOFF_FOLDER}/).`);
      const built = preview(plan.task, plan.inputs, plan.context);
      const tag = tagFor(c, asked, plan, built.hash);
      // The same prompt written for another person, or outside a conversation, is not this one's either.
      if (manifest.hash !== built.hash || manifest.tag !== tag)
        return c.json({ detail: "The answer was written for another prompt: write the files again.", stale: true } satisfies BmoStaleFailure, 409);
      // No answer yet is not a run (nothing is logged): the person's agent has not written it.
      const file = reply === undefined ? readHandoffResultAt(dir) : null;
      if (reply === undefined && !file) {
        throw new BmoError("off", `There is no result yet. Give ${BMO_HANDOFF_FOLDER}/prompt.md to your agent or chat app and let it write ${BMO_HANDOFF_FOLDER}/result.json, or paste its reply.`);
      }
      // A pasted reply that is used can be a copy of the answer in the folder, which is read then too.
      const raw = file?.raw ?? reply;
      if (raw !== undefined && !ctx.readOnly)
        noted = (as) => {
          try {
            as(dir, raw);
          } catch (e) {
            logError("designPerspectives: the answer of a BMO handoff could not be marked as read:", e);
          }
        };
      if (file) unusable = () => noted(noteRefused);
      // A pasted reply is checked for one JSON answer first (cut off, no JSON, invalid JSON ...), in words the person can paste back.
      let json: string | undefined;
      let notes: string[] = [];
      if (reply !== undefined) {
        const pc = checkPaste(reply, pasteExpectedOf(plan.task));
        if (!pc.ok) {
          const pasteBack = pasteProblemBack(plan.task.id, PROMPT_VERSION, pc.message);
          return c.json(
            {
              detail: pc.message,
              problem: pc.problem,
              errors: [{ pointer: "", message: pc.message }],
              pasteBack,
            } satisfies BmoRunFailure,
            422,
          );
        }
        json = pc.json;
        notes = pc.notes;
      }
      // Which prompt the answer says it is for (the field of a conversation's handoff), taken out before the answer is checked.
      const w = who(c);
      const tagged = tag === undefined ? ({ tag: "none", text: "" } as const) : takeTag(json ?? file!.raw, tag);
      const from = json === undefined ? "The answer in result.json" : "This reply";
      if (tagged.tag === "wrong") {
        unusable();
        return c.json(
          {
            detail: `${from} is for another prompt (its "${TAG_FIELD}" is not this prompt's). Give this prompt to your agent, or write the files again.`,
            stale: true,
            otherPrompt: true,
          } satisfies BmoStaleFailure,
          409,
        );
      }
      if (tagged.tag === "none" && json === undefined && w.loginRequired && tag !== undefined) {
        // One that lacks the tag alone is a whole answer: the person can add it, so it stays when the prompt is written again.
        if (!holdsAnswer(file!.raw)) unusable();
        throw new HttpError(
          409,
          `${from} does not say which prompt it is for, and other people of this project use the same folder. Ask your agent to add "${TAG_FIELD}": "${tag}" at the top level of its answer, or paste its reply.`,
        );
      }
      if (tagged.tag === "right") json = tagged.text;
      const backend = json === undefined ? handoffBackendAt(dir, BMO_HANDOFF_FOLDER) : pastedBackendAt(dir, json);
      const dest = destinationOf(s, backend);
      // The manifest's hash is the prompt's (checked just above): the files written are what was previewed.
      const confirmed = planHashOf(plan, built.hash, dest);
      const result = await chats.storing(c, asked, plan, { hash: confirmed, dest }, (onImportPart) =>
        runBmo(
          {
            env: env(c),
            settings: s,
            backend,
            dest,
            dpDir,
            who: w.user?.name ?? null,
            author: w.user?.name,
            sightNow: sightNow(c),
            rightsNow: rightsNow(c, plan),
            signal: c.req.raw.signal,
            onImportPart,
            onSummary: onSummary(c),
          },
          plan,
          confirmed,
        ),
      );
      // The answer to a part of an import that could not be kept is still wanted: the page shows it in short only. Not when it was
      // not kept for a value in it: the prompt holds that value too.
      const { conversation } = result;
      const wanted = result.output === "import-part" && conversation?.stored === false && conversation.reason !== FILE_NOT_STORED && conversation.reason !== NOT_STORED_AS_IS;
      if (!asked.chat && !plan.call) noted(noteTaken);
      else if (!wanted) clearFolder(asked, built.hash, tag);
      return c.json((notes.length ? { ...result, pasteNotes: notes } : result) satisfies BmoRunResult);
    } catch (e) {
      if (e instanceof BmoInvalid) unusable();
      if (e instanceof ModelError && e.message === PROMPT_HOLDS_CLOSED && !ctx.readOnly) {
        try {
          noteGivenUp(project.root);
        } catch (err) {
          logError("designPerspectives: the answer of a BMO handoff could not be marked as refused:", err);
        }
      }
      return fail(c, e);
    } finally {
      release();
    }
  });

  app.post("/api/bmo/run", async (c) => {
    const b = await objBody(c);
    const hash = b.hash;
    if (typeof hash !== "string" || !hash) throw new HttpError(422, '"hash" is required: preview the task first and send the hash it returned.');
    let release = () => {};
    let clear = () => {};
    try {
      release = chats.reserve(c, b);
      const { asked, s, plan } = await prepare(c, b, ["hash"]);
      const w = who(c);
      const dest = destinationOf(s, ctx.bmoBackend);
      // The command backend writes the prompt's files in the handoff folder, as the handoff does; nobody needs them after the run.
      if (asked.chat && commandRoute(s))
        clear = () => {
          let hash: string;
          try {
            ({ hash } = preview(plan.task, plan.inputs, plan.context));
          } catch {
            return; // a prompt that cannot be built was not written either; the run says why
          }
          clearFolder(asked, hash);
        };
      const result = await chats.storing(c, asked, plan, { hash, dest }, (onImportPart) =>
        runBmo(
          {
            env: env(c),
            settings: s,
            backend: backendFor(s, plan),
            dest,
            dpDir,
            who: w.user?.name ?? null,
            author: w.user?.name,
            sightNow: sightNow(c),
            rightsNow: rightsNow(c, plan),
            signal: c.req.raw.signal,
            onImportPart,
            onSummary: onSummary(c),
            ...(plan.cards ? { onImportFile: onCards(c, asked.selectors, plan, dest) } : {}),
          },
          plan,
          hash,
        ),
      );
      clear();
      return c.json(result satisfies BmoRunResult);
    } catch (e) {
      // Another run goes on in the folder, or nothing was written: the files there are not this run's.
      if (!(e instanceof StalePreview) && !(e instanceof BmoError && e.kind === "busy")) clear();
      return fail(c, e);
    } finally {
      release();
    }
  });

  const mayUse = (c: Context, right: "draft.create" | "import"): void => {
    const w = who(c);
    const why = decide("bmo.run", w, "main") ?? legacyRefusal(settings().s, w, ctx.projectId) ?? decide(right, w, "main");
    if (why) throw new HttpError(403, why);
  };

  const planning: Planning = { ready, mayUse, env, rightsAgain, routeOf, fail };
  registerBmoConversations(app, ctx, chats, planning);
  registerBmoTalk(app, ctx, chats, planning);
}
