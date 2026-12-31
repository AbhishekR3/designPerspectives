#!/usr/bin/env node
/** `dp` command line. */

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { Command, InvalidArgumentError, Option } from "commander";
import { diffModels, type Snapshot } from "./core/diff.js";
import { codeFolderNow, diskCodeOf, NO_CODE, type CodePlace, type CodeSource } from "./core/codeFiles.js";
import { noCodeToSearch, searchCode } from "./core/codeSearch.js";
import { hideFolders, withoutOwnFolders } from "./core/codeView.js";
import type { DotRule } from "./core/dotPaths.js";
import { DotPathList } from "./core/dotPathList.js";
import { ownFolderTest, projectCodeGate, searchGate } from "./assistant/fileGate.js";
import { Drafts } from "./core/drafts.js";
import { GitCodes, GitError, GitModels, gitUserName } from "./core/git.js";
import { WHY_MAX } from "./core/commitMessage.js";
import { setCommitsOnApply } from "./core/commitSetting.js";
import { commitModel, commitState, type CommitAsk } from "./core/gitCommit.js";
import { gitPlace, isRefused } from "./core/gitPlace.js";
import { acceptedText, acceptPrograms, NOT_ACCEPTED_FOR_PUSH, NOT_ACCEPTED_YET } from "./core/gitPrograms.js";
import { lookAtRemote, pushCommits, pushState, type PushAsk } from "./core/gitPush.js";
import { acceptRemote } from "./core/gitRemote.js";
import { checkProject, commentDiffCounts, contractsReport, diffMarkdown, refSourcesOf, type CheckOptions } from "./core/cliReports.js";
import { consumersOfChange } from "./core/consumersOfChange.js";
import { CONTRACT_FAIL_ON, contractFailures, contractsText, type ContractFailOn } from "./core/contractsText.js";
import { indexOrNull } from "./core/designReview.js";
import { AttachmentStore, attachmentsPath } from "./core/attachments.js";
import { ChecklistStore, checklistPath } from "./core/checklist.js";
import { checklistLines, checklistResponse } from "./core/checklistView.js";
import { shellWord, terminalLine, terminalSafe } from "./core/util.js";
import { initWithHistory } from "./core/newProjectFiles.js";
import { metricsResponse } from "./core/metrics.js";
import { metricsCsv, metricsJson, metricsText } from "./core/metricsText.js";
import { AlreadyExists, ARCH_DIR, DEMO_DIR, initProject, NotFound, Project, version, WORKSPACE_FILE } from "./core/project.js";
import { readDemoHistory, writeDemoHistory } from "./demo/demoHistory.js";
import { DEMO_PORTS, startDemoSystem, type DemoSystem } from "./demo/demoSystem.js";
import {
  addUser,
  changeUser,
  setRole,
  ensureGitignored,
  initUsers,
  needUsers,
  NO_ACCESS,
  readUsers,
  removeUser,
  setPassword,
  usersPath,
  UsersError,
  type NewPassword,
  type RoleScope,
} from "./core/users.js";
import { ReferenceStore, referencePath } from "./core/reference.js";
import { REVIEW_LIST } from "./core/designReview.js";
import { acceptRoles, pendingRoles, projectScopes, RolesError, rolesFor, rolesOnDisk, usedRoles } from "./core/roles.js";
import { matchesNothing } from "./core/visibility.js";
import { UnreadableFile, type Workspace } from "./core/workspace.js";
import { foundBy, lineRange, searchText } from "./shared/foundWords.js";
import { alsoSaid, committedText, ON_APPLY_IGNORED, unsureText } from "./shared/commitWords.js";
import { lacksHost, NO_TOKEN_HOST } from "./shared/gitTokens.js";
import { pushedText, terminalReason, waitingText } from "./shared/pushWords.js";
import { builtFor, NEEDS_WHOLE } from "./shared/hidingWords.js";
import { effectivePermissions, HUB_PERMISSIONS, withheld, type RoleDef } from "./shared/permissions.js";
import { isPresetId, PRESET_IDS, type PresetId } from "./shared/rules.js";
import { buildApp, LOOPBACK_HOSTS } from "./server/app.js";
import type { TestSession } from "./server/testSession.js";
import { systemOpener } from "./server/openLocal.js";
import { CredentialStore, KeyProblem } from "./core/credentials.js";
import { confirmationFor, readBackup, restoreBackup, restorePlan, writeBackup } from "./core/credentialBackup.js";
import { testCredential } from "./assistant/connectionTest.js";
import { agrees, confirmYes, readSecret } from "./cliPrompt.js";
import { buildIndex, ModelError, storedCodePaths } from "./core/modelEdits.js";
import { reviewRowTitle } from "./shared/bmoReview.js";
import { isoDay } from "./shared/decisionAlerts.js";
import { CLAUDE_ADDS, CLAUDE_GOES } from "./shared/claudeWords.js";
import * as digestWords from "./shared/digestWords.js";
import { talkKind } from "./shared/talkWords.js";
import { buildDigests, digestStates } from "./import/digests.js";
import { acceptedFile } from "./import/digestSummaries.js";
import { digestBuildText, digestStatusText, summaryText } from "./import/digestText.js";
import {
  BMO_REVIEW_LIMITS,
  CODE_SEARCH_LIMIT_MAX,
  CREDENTIAL_PROVIDERS,
  METRIC_LEVELS,
  type BmoDestination,
  type CodeSearchResult,
  type DigestLevel,
  type ImportChoice,
  type KeyCodeEntry,
  type MetricLevel,
} from "./shared/types.js";
import { directBackend, directFetchOf } from "./assistant/providerBackend.js";
import {
  buildCases,
  cannedBackend,
  CASES_DIR,
  combinedHash,
  EVAL_BUDGET_TOKENS,
  EvalError,
  evalFolder,
  loadCases,
  makeFixture,
  previewDir,
  previewFolderLabel,
  runEval,
  writePreview,
  writeReport,
  type BuiltCase,
  type EvalFixture,
} from "./assistant/eval.js";
import { cannedVerdict, reportJson, reportMarkdown, type CaseScore } from "./assistant/evalScore.js";
import { removeConversationsOfPerson } from "./assistant/conversations.js";
import { clearLeftCalls } from "./assistant/waitingCall.js";
import { redactText } from "./assistant/redact.js";
import {
  BMO_HANDOFF_INSTRUCTION,
  bmoHandoffDir,
  handoffBackendAt,
  noteGivenUp,
  noteRefused,
  noteTaken,
  openBmoHandoffDir,
  readHandoffResultAt,
  readManifestAt,
  unreadAnswer,
  UNSEALED_READ,
  writeBmoHandoff,
  writtenHere,
} from "./assistant/handoffBackend.js";
import { HANDOFF_TASKS, importPromptBy, writeImportHandoff } from "./assistant/importTasks.js";
import { BMO_HANDOFF_FOLDER } from "./assistant/prompts.js";
import { BmoInvalid, destinationOf, parseSelectors, planHashOf, planOptionsOf, previewOf, runBmo, type BmoEnv, type SummaryAnswer } from "./assistant/runTask.js";
import {
  BACKENDS,
  canRun,
  defaultSettings,
  effectiveCommand,
  estimateCost,
  LEGACY_KEYS,
  LLM_OFF,
  migrateAllowedRoles,
  needsNoKey,
  parseSettings,
  PROVIDERS,
  publicStatus,
  readSettings,
  readSettingsText,
  requireLlmOn,
  routeFor,
  windowOf,
  windowOptionsOf,
  windowTarget,
  writeSettings,
  checkSettingsText,
  writeSettingsText,
  type BmoSettings,
} from "./assistant/settings.js";
import { BmoError } from "./assistant/backend.js";
import { HANDOFF_KEY, windowKey, WINDOW_LIMITS, WINDOW_SOURCE_WORDS } from "./assistant/contextWindow.js";
import { readRuntime, reportedWindow } from "./assistant/localRuntime.js";
import { commandBackend } from "./assistant/commandBackend.js";
import { choosesClaude, claudeAcceptance, claudeMissing, CLAUDE_NOT_ACCEPTED, CLAUDE_NOT_FOUND, findClaude, noteClaude } from "./assistant/claudeAccept.js";
import { lookAtClaude } from "./assistant/claudeBackend.js";
import { acceptCommand, commandAcceptance, commandOf, forgetCommand, NOT_ACCEPTED, savingAccepts } from "./assistant/commandAccept.js";
import { envSeenBy, viewIn, visibilityOf } from "./assistant/sight.js";
import { resolveTarget, runCommand, runHelp, type CommandContext } from "./assistant/commands.js";
import { contextOf, CONTEXT_FOR, digestsForContext, type ContextFor } from "./assistant/contextText.js";
import { CONTEXT_FILE, writeContextFile } from "./assistant/contextFile.js";
import { acceptSummary, discardSummary, keepSummary, summariesNow, SummaryStale } from "./assistant/digestKeep.js";
import { loadCorpus } from "./assistant/help.js";
import { planWithSearch, planWritten } from "./assistant/retrieval/forPrompt.js";
import { attachedFilesOf, findInFiles } from "./assistant/retrieval/inFiles.js";
import { authorLookupFromFiles } from "./assistant/packComments.js";
import { CommentStore, commentsPath } from "./core/comments.js";
import { citeMark, citedCountText } from "./assistant/citations.js";
import { ratingsMarkdown, reviewMarkdown } from "./assistant/reviewRows.js";
import { talkLeftOut, talkMarkdown } from "./assistant/talkAnswer.js";
import { planTalk, talkFacts } from "./assistant/talkPlan.js";
import { preview as buildPreview, sizeRefusal, TASK_IDS } from "./assistant/tasks.js";
import { readState, snapshotModel } from "./import/analysis.js";
import { checkImport, missingContainers } from "./import/checks.js";
import { ImportRejected, importToDraft } from "./import/importer.js";
import { readIntake } from "./import/intake.js";
import { openOnly } from "./import/openOnly.js";
import { analysisTable, bmoSizeFor, evidenceSummary, firstOpenLevel, interviewOverview, loadInterview, scanProject } from "./import/importStatus.js";
import { lowConfidence, readReview } from "./import/review.js";
import { readEvidence } from "./import/scan.js";
import { IMPORT_SCHEMA, MAX_FILE_BYTES, parseImportFile } from "./import/schema.js";
import type { BmoPreview, HandoffOffer } from "./shared/types.js";
import { asRole, checkApart, ExportRefused, sightFrom, type AsRole } from "./export/asRole.js";
import { EXPORT_EXIT, exportHtml, writeResult } from "./export/exportHtml.js";
import { exportCsv } from "./core/exportCsv.js";
import { stderrRequestLog } from "./server/requestLog.js";
import { formatReport } from "./export/exportReport.js";
import { EXPORT_WITH, EXPORT_WITHOUT } from "./export/options.js";
import { acceptAgent, agentOf, revokeAgent } from "./mcp/accept.js";
import { CannotServe, openDesk, type DeskOptions } from "./mcp/desk.js";
import { takeStdout } from "./mcp/stdio.js";
import { FOR_AN_APP } from "./mcp/texts.js";
import {
  acceptHubCode,
  checkHubFolder,
  codeFromHub,
  codeGiven,
  codeServed,
  copyDemoHub,
  createHubApp,
  HUB_FILE,
  HubError,
  hubFolderOf,
  idInHub,
  initHub,
  noLinesIn,
  servedProjects,
} from "./server/hub.js";

/**
 * The dot paths dp reads for what a person is shown on this computer (SEC-02): the built-in list and what the project adds here.
 * For `dp find --code`, `dp context` and `dp bmo run`; the other commands keep to the built-in list, so they answer the same
 * on every computer.
 */
const dotsHere = (project: Project): DotRule => {
  const { root, codeRoot, codeReal, codeOff } = project;
  return new DotPathList({ projectRoot: root, codeRoot, codeReal, codeOff, usersFiles: [usersPath(root)] }).rule();
};

/** Give a new demo folder its made-up git history (skipped inside an existing repository, or without git). */
function demoHistory(dir: string): void {
  const history = readDemoHistory(DEMO_DIR);
  if (!history) return;
  try {
    const n = writeDemoHistory(dir, history);
    if (n) console.log(`Wrote a made-up git history for the demo (${n} commits), so backtracking has recent changes to show.`);
    else console.log("The demo folder is inside a git repository (or git is missing): no demo history was written.");
  } catch (e) {
    console.error(`Could not write the demo history: ${(e as Error).message}`);
  }
}

function openBrowser(url: string): void {
  const cmd = process.platform === "darwin" ? "open" : "xdg-open";
  try {
    spawn(cmd, [url], { stdio: "ignore", detached: true })
      .on("error", () => {})
      .unref();
  } catch {
    /* no browser available: the URL is printed anyway */
  }
}

/** The Host-header names to accept when binding `host`: loopback names for a loopback address,
 *  null (any name) otherwise, since other machines reach the server under names we cannot know. */
export function allowedHostsFor(host: string): string[] | null {
  const h = host
    .trim()
    .toLowerCase()
    .replace(/^\[(.*)\]$/, "$1");
  if (h === "0:0:0:0:0:0:0:1" || /^::ffff:127(?:\.\d{1,3}){3}$/.test(h)) return LOOPBACK_HOSTS;
  if (h === "localhost" || h === "::1" || /^127(?:\.\d{1,3}){3}$/.test(h)) {
    const name = h.includes(":") ? `[${h}]` : h;
    return LOOPBACK_HOSTS.includes(name) ? LOOPBACK_HOSTS : [...LOOPBACK_HOSTS, name];
  }
  return null;
}

/**
 * Why `dp serve` refuses to listen on `host`, or null when it may. A server other machines can reach
 * (any host that is not loopback: 127.0.0.0/8, ::1, localhost) needs protection: a users file with at
 * least one user (sign-in), --read-only, or --insecure to say the open server is meant.
 */
export function exposureProblem(host: string, o: { users: number; readOnly: boolean; insecure: boolean }): string | null {
  if (allowedHostsFor(host) !== null || o.users > 0 || o.readOnly || o.insecure) return null;
  return (
    `--host ${host} lets other machines reach this server, and it has no sign-in, so anyone who can reach it could change the model and the code folder. ` +
    "Do one of these: add users with `dp users init` (sign-in), add --read-only (nobody can change anything), " +
    "or add --insecure (you accept that anyone who can reach it can change everything)."
  );
}

/** A command of dp to copy, for the project in `dir` as it was typed; a "." is left out. */
const dpCommand = (group: string, command: string, about: string, dir: string, ...more: string[]): string =>
  ["dp", group, command, about, ...(dir === "." ? [] : [dir]), ...more].map(shellWord).join(" ");

/** `dp check`'s exit codes (public surface, scripts/surface.ts). `noModel` comes from openProject, which every command that opens a model shares. */
export const CHECK_EXIT = { ok: 0, problems: 1, noModel: 2 } as const;
/** `dp checklist`'s exit codes: printed, whatever the state of the items; no model (openProject). */
export const CHECKLIST_EXIT = { ok: 0, noModel: 2 } as const;
/** `dp metrics`'s exit codes: printed; the model cannot be measured (or `--json` with `--csv`); no model (openProject). */
export const METRICS_EXIT = { ok: 0, notMeasured: 1, noModel: 2 } as const;
/** `dp contracts`: `failed` only with `--fail-on`. */
export const CONTRACTS_EXIT = { ok: 0, failed: 1, noModel: 2 } as const;
/** `dp digest`: `refused` when nothing could be built or an asked part was refused, dp could not look at all, a summary was not asked for, or none was accepted or discarded. */
export const DIGEST_EXIT = { done: 0, refused: 1, noModel: 2 } as const;
/** `dp commit`'s exit codes: committed, or the setting is set; refused, failed, or nothing to commit; no model (openProject). */
export const COMMIT_EXIT = { done: 0, refused: 1, noModel: 2 } as const;
/** Exit codes of `dp push`: pushed, set, or nothing to push; refused, or it did not work; no model. */
export const PUSH_EXIT = { done: 0, refused: 1, noModel: 2 } as const;
/** Exit codes of `dp roles accept`: accepted, or nothing to accept; refused (the guard) or a file that is not valid. */
export const ROLES_EXIT = { done: 0, refused: 1 } as const;
/** Exit codes of `dp context`: printed, or the target is not in the model (or is ambiguous). With `--write`: written, or nothing to change; or refused. No model (openProject). */
export const CONTEXT_EXIT = { ok: 0, unknownTarget: 1, refused: 1, noModel: 2 } as const;
/** Exit codes of `dp find` and `dp help`: something found, or nothing found. */
export const FIND_EXIT = { found: 0, none: 1 } as const;
/** Exit codes of `dp mcp` and the commands below it: ended by the AI app, accepted, or taken back; refused, or nothing was accepted. */
export const MCP_EXIT = { done: 0, refused: 1 } as const;
/** What `dp check --fail-on` takes: the least serious line that fails the check. */
const FAIL_ON = ["warn", "error"] as const;
/** Exit codes of `dp bmo eval`: done (a preview or a report written; canned answers scored as their kinds say); refused
 *  (no or a wrong hash, LLM use off or BMO unable to run, a filter or case that cannot be used, a canned verdict that does not hold, a backend error, a run that stopped early). */
export const BMO_EVAL_EXIT = { done: 0, refused: 1 } as const;

export function program(): Command {
  const p = new Command("dp")
    .description("designPerspectives: C4 architecture models with lenses.")
    .version(`designPerspectives ${version()}`, "--version", "Show the version and exit.")
    .showHelpAfterError();

  p.command("init")
    .description("Create architecture/workspace.json (an empty model by default).")
    .argument("[path]", "Project folder; the model goes in <path>/architecture/.", ".")
    .option("--demo", "Start with the sample model (with its sample code and a made-up git history) instead of an empty one.")
    .option("--empty", "Start with an empty model (the default; accepted for compatibility).")
    .option("--name <name>", "Workspace name (empty model only), or the hub's name with --hub.")
    .option("--hub", "Create a hub instead: <path>/hub.json, an empty shared catalog and the project Demo bank, a copy of the sample model (--demo: the demo hub, two projects sharing a database).")
    .option("--own-history", "Give the project its own history: a git repository in the project folder, with no commit yet (not with --hub or --demo, and not inside another repository).")
    .action((dir: string, o: { demo?: boolean; empty?: boolean; name?: string; hub?: boolean; ownHistory?: boolean }) => {
      try {
        const demo = Boolean(o.demo) && !o.empty;
        if (o.ownHistory) {
          if (o.hub) throw new ModelError("--own-history is for one project. In a hub, each new project can have its own history when it is made.");
          if (demo) throw new ModelError("The sample model comes with a made-up history already: give --demo or --own-history, not both.");
          console.log(`Created ${initWithHistory(dir, o.name)}`);
          console.log("Made a git repository for the project. It has no commit yet: commit from History in the browser, or with `dp commit`.");
          return;
        }
        if (o.hub) {
          console.log(`Created ${initHub(dir, { name: o.name, demo, copyDemo: copyDemoHub })}`);
          return;
        }
        console.log(`Created ${initProject(dir, { demo, name: o.name })}`);
        if (demo) demoHistory(dir);
      } catch (e) {
        if (e instanceof AlreadyExists || e instanceof HubError) {
          console.error(`Not overwriting: ${e.message}`);
          process.exit(1);
        }
        if (e instanceof ModelError) {
          console.error(terminalLine(e.message));
          process.exit(1);
        }
        throw e;
      }
    });

  p.command("serve")
    .description("Serve the model in the browser. Creates an empty model first if the folder has none (--demo: the sample model).")
    .argument("[path]", "Project folder containing architecture/.", ".")
    .addOption(new Option("--port <port>", "Port to listen on.").default(8765).argParser((v) => parseInt(v, 10)))
    .option(
      "--host <host>",
      "Interface to bind. Keep the default unless you know you need another. Any other than this machine (127.x, ::1, localhost) needs sign-in (dp users init), --read-only or --insecure.",
      "127.0.0.1",
    )
    .option(
      "--allow-host <name>",
      "Also answer requests addressed to this host name (a tunnel or proxy in front of the server). Repeat for more.",
      (v: string, all: string[]) => [...all, v],
      [] as string[],
    )
    .option(
      "--allow-target-host <name>",
      "System testing: let intercept points forward to this host (default: this machine only). Repeat for more.",
      (v: string, all: string[]) => [...all, v],
      [] as string[],
    )
    .option("--traces <folder>", "Folder of OpenTelemetry trace files (OTLP JSON) to lay over the model (default: <path>/traces).")
    .option("--no-open", "Do not open the browser.")
    .option(
      "--demo",
      "If the folder has no model, create the sample model (with its sample code and a made-up git history). Also starts the demo system: five small services on ports 4200 to 4204 (not with --hub).",
    )
    .option("--read-only", "Viewer role: browse only; every change is refused.")
    .option("--code-root <folder>", "Folder holding the source code that components point to (default: the one its hub names, else the project folder).")
    .option("--users <file>", "Users file for sign-in (default: <path>/.dp/users.json; sign-in is off without it).")
    .option(
      "--hub",
      "<path> is a hub of projects (hub.json); creates one if missing (--demo: the demo hub). A project's code is in its own folder, unless its settings (hub.json) name another folder.",
    )
    .option(
      "--accept-code-folders",
      "With --hub: accept the code folders outside the hub that hub.json names now, on this computer, print them, and end without serving (exit code 1 when one cannot be accepted). Everyone who may open such a project can read the code there.",
    )
    .option("--insecure", "With --host on another interface: start even without sign-in or --read-only (anyone who can reach the server can change everything).")
    .option(
      "--log-requests",
      "Write one line per request to standard error, as JSON: time, person, project, method, route, status, ms. Never a value from the path, a query string, a header, a cookie or a body.",
    )
    .action(
      (
        dir: string,
        o: {
          port: number;
          host: string;
          allowHost: string[];
          allowTargetHost: string[];
          traces?: string;
          open: boolean;
          demo?: boolean;
          readOnly?: boolean;
          codeRoot?: string;
          users?: string;
          hub?: boolean;
          acceptCodeFolders?: boolean;
          insecure?: boolean;
          logRequests?: boolean;
        },
      ) => {
        if (o.acceptCodeFolders && (!o.hub || o.readOnly)) {
          console.error(`Cannot start: --accept-code-folders ${o.hub ? "changes what dP may read, so it does not go with --read-only" : "is for a hub: use it with --hub"}.`);
          process.exit(1);
        }
        const usersFile = path.resolve(o.users ?? usersPath(dir));
        let users: ReturnType<typeof readUsers>;
        try {
          // A users file that is given but missing, or not valid, stops the server: never run without the login it asks for.
          if (o.users && !fs.existsSync(usersFile)) throw new UsersError(`There is no users file at ${usersFile}.`);
          users = readUsers(usersFile);
        } catch (e) {
          if (!(e instanceof UsersError)) throw e;
          console.error(`Cannot start: ${e.message}`);
          process.exit(1);
        }
        if (o.acceptCodeFolders) return acceptCode(dir, usersFile);
        // Checked before anything is created: a refused start leaves the folder as it was.
        const exposed = exposureProblem(o.host, { users: users?.length ?? 0, readOnly: Boolean(o.readOnly), insecure: Boolean(o.insecure) });
        if (exposed) {
          console.error(`Cannot start: ${exposed}`);
          process.exit(1);
        }
        if (o.hub && !fs.existsSync(path.join(dir, HUB_FILE))) {
          console.log(`No hub found; created ${initHub(dir, { demo: Boolean(o.demo), copyDemo: copyDemoHub })}`);
        } else if (!o.hub && !fs.existsSync(path.join(dir, ARCH_DIR, WORKSPACE_FILE))) {
          const demo = Boolean(o.demo);
          const made = initProject(dir, { demo });
          console.log(demo ? `No model found; created the sample model in ${made}` : `No model found; created an empty model in ${made} (use --demo for the sample model)`);
          if (demo) demoHistory(dir);
        }
        const loopback = allowedHostsFor(o.host);
        const allowedHosts = loopback && [...loopback, ...o.allowHost.map((h) => h.trim().toLowerCase())];
        let app: ReturnType<typeof buildApp>["app"];
        // Lets paused calls and waiting testing pages go, so Ctrl+C is not held up by them.
        let closeTesting: () => Promise<void> = async () => undefined;
        let testing: TestSession | null = null;
        // A prompt about an observed call that still waits for its answer goes with the run log, which ends with the server (Wave 29).
        let served = (): string[] => [dir];
        const clearCalls = (): void => (o.readOnly ? undefined : clearLeftCalls(served));
        try {
          // A project that a hub lists has the code folder the hub gives it, here too.
          const { code, note } = o.hub || o.codeRoot ? { code: null, note: null } : codeFromHub(dir);
          if (note) console.error(terminalLine(note));
          if (o.codeRoot && !o.hub) sayNoFolder({ codeRoot: path.resolve(o.codeRoot) });
          const opts = {
            codeRoot: o.codeRoot ?? (code === null ? null : codeServed(code)),
            readOnly: Boolean(o.readOnly),
            allowedHosts,
            usersFile: o.users ?? null,
            tracesDir: o.traces ?? null,
            targetAllowHosts: o.allowTargetHost.map((h) => h.trim().toLowerCase()),
            // Opening a file on this computer (Wave 16b, SEC-03): a single project on a loopback address, with no other
            // name allowed (--allow-host may put a proxy in front); never a hub (createHubApp passes none to its projects).
            opener: !o.hub && loopback !== null && o.allowHost.length === 0 ? systemOpener() : null,
            // Accepting the programs a repository names (Wave 17a, DRF-07): on the same terms, and for a hub too.
            localAdmin: loopback !== null && o.allowHost.length === 0,
            requestLog: o.logRequests ? stderrRequestLog : undefined,
            // The shared catalog of a hub, served on its own; a hub says it for each of its projects.
            noLinesExpected: o.hub ? undefined : noLinesIn(dir),
          };
          if (o.hub && (o.codeRoot || o.traces))
            console.error("In a hub, --code-root and --traces are ignored: each project has its own traces folder, and its code folder is in its settings (the project's folder when they name none).");
          if (o.hub) {
            const built = createHubApp(dir, opts);
            app = built.app;
            closeTesting = () => built.hub.close();
            served = () => built.hub.entries().map((e) => e.root);
          } else {
            const built = buildApp(dir, opts);
            app = built.app;
            closeTesting = () => built.ctx.testing.close();
            testing = built.ctx.testing;
          }
        } catch (e) {
          if (e instanceof HubError || e instanceof ModelError || e instanceof UnreadableFile) {
            console.error(`Cannot start: ${e.message}`);
            process.exit(1);
          }
          if (e instanceof UsersError) {
            console.error(`Cannot start: ${e.message}`);
            process.exit(1);
          }
          throw e;
        }
        if (users) console.log(`Login is on (${users.length} user${users.length === 1 ? "" : "s"})`);
        else console.log("Login is off (no .dp/users.json; run `dp users init` to add users)");
        if (allowedHosts === null) {
          console.error(
            users?.length
              ? `Warning: listening on ${o.host}, so other machines can reach this server. Sign-in is on, but the connection is plain HTTP: put an HTTPS proxy in front of it.`
              : o.readOnly
                ? `Warning: listening on ${o.host}, so other machines can reach this server, and it has no login: anyone who can reach it can read the model and the code folder (--read-only: nobody can change them).`
                : `Warning: listening on ${o.host}, so other machines can reach this server, and it has no login: anyone who can reach it can read and change the model and the code folder.`,
          );
        }
        const url = `http://${o.host}:${o.port}/`;
        const server = serve({ fetch: app.fetch, port: o.port, hostname: o.host }, () => {
          // Only now: while the port is taken, the server that has it may have written that prompt.
          clearCalls();
          console.log(`designPerspectives: ${url}  (Ctrl+C to stop)`);
          if (o.open) setTimeout(() => openBrowser(url), 500);
        });
        server.on("error", (e: NodeJS.ErrnoException) => {
          console.error(e.code === "EADDRINUSE" ? `Port ${o.port} is already in use. Try --port <another>.` : e.message);
          process.exit(1);
        });
        let demoSystem: DemoSystem | null = null;
        if (o.demo && !o.hub && testing) {
          const session: TestSession = testing;
          startDemoSystem({ webDir: path.join(DEMO_DIR, "web-app"), route: (caller, target) => session.pointUrl(caller, target) }).then(
            (d) => {
              demoSystem = d;
              console.log(`Demo system: ${d.urls.web}/  (five small services on ports ${DEMO_PORTS.web} to ${DEMO_PORTS.fraud})`);
            },
            (e: NodeJS.ErrnoException) =>
              console.error(
                e.code === "EADDRINUSE"
                  ? `The demo system could not start: a port from ${DEMO_PORTS.web} to ${DEMO_PORTS.fraud} is in use. The rest of dP works.`
                  : `The demo system could not start: ${e.message}. The rest of dP works.`,
              ),
          );
        }
        const end = (): never => {
          clearCalls(); // one that a last request wrote
          process.exit(0);
        };
        const stop = () => {
          clearCalls();
          void (demoSystem?.close() ?? Promise.resolve()).then(() => closeTesting()).finally(() => server.close(end));
        };
        process.on("SIGINT", stop);
        process.on("SIGTERM", stop);
        process.on("SIGHUP", stop); // the terminal's window was closed
      },
    );

  const cred = p
    .command("credentials")
    .description("Integration credentials for dP itself, in <folder>/.dp/credentials.json (never in git). Values are always sealed with DP_SECRET_KEY or dP's own key file.");
  const store = (folder: string) => credentialStore(folder, true);
  const fail = (e: unknown) => {
    if (e instanceof ModelError || e instanceof HubError) {
      console.error(e.message);
      process.exit(1);
    }
    throw e;
  };
  cred
    .command("list")
    .description("List credentials (names, providers, scopes, last test; never values).")
    .argument("[folder]", "Project or hub folder.", ".")
    .action((folder: string) => {
      try {
        const l = store(folder).list();
        if (!l.credentials.length) console.log("No credentials.");
        for (const c of l.credentials) {
          const tested = c.lastTested ? `  tested ${c.lastTested.result} ${c.lastTested.at}` : "";
          const host = c.host ? `  for ${c.host}` : lacksHost(c) ? `  (no host. ${NO_TOKEN_HOST})` : "";
          console.log(
            `  ${c.name.padEnd(24)} ${c.provider.padEnd(14)}${host}${c.scopes.length ? `  [${c.scopes.join(", ")}]` : ""}${tested}${c.locked ? "  (locked: sealed with another key)" : ""}${c.legacy ? "  (old provider)" : ""}`,
          );
        }
        if (l.key.problem) console.error(l.key.problem);
      } catch (e) {
        fail(e);
      }
    });
  cred
    .command("test")
    .description(
      "Check a credential with one free request to its provider (the model list; no tokens), or a git token at the project's remote it was chosen for (git ls-remote). Exit code: 0 works, 1 otherwise.",
    )
    .argument("<name>")
    .argument("[folder]", "Project or hub folder.", ".")
    .action(async (name: string, folder: string) => {
      try {
        const st = store(folder);
        const a = await testCredential(st, name, {
          fetch: directFetchOf((url, init) => fetch(url, init)),
          root: st.root,
          git: { roots: () => servedProjects(st.root).map((p) => p.root) },
        });
        console.log(`${a.name}: ${a.result}. ${a.reason}`);
        process.exit(a.result === "works" ? 0 : 1);
      } catch (e) {
        fail(e);
      }
    });
  cred
    .command("backup")
    .description("Write a backup of the credentials (and the BMO settings) to a file outside any project, sealed with a passphrase read from the terminal or standard input.")
    .argument("[folder]", "Project or hub folder.", ".")
    .requiredOption("--to <path>", "Absolute path of the new backup file.")
    .action(async (folder: string, o: { to: string }) => {
      try {
        const st = store(folder);
        const passphrase = await readSecret("Passphrase: ", { twice: true });
        const a = writeBackup(st, o.to, passphrase, readSettingsText(st.root), checkSettingsText);
        console.log(`Wrote ${a.path}: ${a.credentials} credential${a.credentials === 1 ? "" : "s"}${a.bmoSettings ? " and the BMO settings" : ""}.`);
      } catch (e) {
        if (e instanceof Error && !(e instanceof ModelError)) {
          console.error(e.message);
          process.exit(1);
        }
        fail(e);
      }
    });
  cred
    .command("restore")
    .description("Restore credentials (and BMO settings) from a backup file. Shows what it would change; replacing needs a yes (or --yes).")
    .argument("<file>", "The backup file.")
    .argument("[folder]", "Project or hub folder.", ".")
    .option("--yes", "Confirm replacements without asking (needed when input is not a terminal).")
    .action(async (file: string, folder: string, o: { yes?: boolean }) => {
      try {
        const st = store(folder);
        const passphrase = await readSecret("Passphrase: ");
        const payload = readBackup(path.resolve(file), passphrase);
        const plan = restorePlan(st, payload, readSettingsText(st.root));
        const line = (label: string, v: string[]) => console.log(`  ${label.padEnd(10)} ${v.length ? v.join(", ") : "-"}`);
        console.log("This restore would:");
        line("add", plan.add);
        line("replace", plan.replace);
        line("skipped", plan.skipped);
        console.log(`  BMO settings: ${plan.bmoSettings}`);
        const confirm = confirmationFor(plan);
        if (confirm.length && !o.yes) {
          if (!process.stdin.isTTY) {
            console.log("Nothing was restored. Run again with --yes to replace them.");
            process.exit(1);
          }
          if (!(await confirmYes("Replace these? Type yes: "))) {
            console.log("Nothing was restored.");
            process.exit(1);
          }
        }
        const a = restoreBackup(st, payload, { confirm, currentBmoText: readSettingsText(st.root), checkBmo: checkSettingsText, writeBmo: (t) => writeSettingsText(st.root, t) });
        console.log(`Restored: ${a.plan.add.length} added, ${a.plan.replace.length} replaced${a.keyInstalled ? "; the key file was put in place" : ""}.`);
      } catch (e) {
        if (e instanceof Error && !(e instanceof ModelError)) {
          console.error(e.message);
          process.exit(1);
        }
        fail(e);
      }
    });
  cred
    .command("add")
    .description("Add a credential; the value is read from standard input (so it stays out of your shell history).")
    .argument("<name>", "e.g. github-token")
    .argument("[folder]", "Project or hub folder.", ".")
    .option("--provider <provider>", `One of: ${CREDENTIAL_PROVIDERS.join(", ")}.`, "anthropic")
    .option(
      "--host <host>",
      "For a git token (github, gitlab, other): the host it is for, with a port when it has one of its own. dP gives it to no other host. Default: github.com, gitlab.com, and none for other.",
    )
    .option("--scopes <list>", "Comma-separated scopes, for your reference.")
    .option("--note <text>", "What it is for.")
    .action((name: string, folder: string, o: { provider: string; host?: string; scopes?: string; note?: string }) => {
      try {
        store(folder).add({ name, provider: o.provider, host: o.host, scopes: o.scopes ?? [], note: o.note ?? "", value: fs.readFileSync(0, "utf-8") });
        console.log(`Added ${name}.`);
      } catch (e) {
        fail(e);
      }
    });
  cred
    .command("rotate")
    .description("Give a credential a new value, read from standard input.")
    .argument("<name>")
    .argument("[folder]", "Project or hub folder.", ".")
    .option("--host <host>", "For a git token (github, gitlab, other): the host it is for. Default: the one it has, else github.com or gitlab.com.")
    .action((name: string, folder: string, o: { host?: string }) => {
      try {
        store(folder).rotate(name, fs.readFileSync(0, "utf-8"), o.host);
        console.log(`Rotated ${name}.`);
      } catch (e) {
        fail(e);
      }
    });
  cred
    .command("remove")
    .description("Remove a credential.")
    .argument("<name>")
    .argument("[folder]", "Project or hub folder.", ".")
    .action((name: string, folder: string) => {
      try {
        store(folder).remove(name);
        console.log(`Removed ${name}.`);
      } catch (e) {
        fail(e);
      }
    });

  p.command("check")
    .alias("validate")
    .description("Check the model, its drafts and its code mapping. Exit code: 0 OK, 1 problems, 2 no model.")
    .argument("[path]", "Project folder containing architecture/.", ".")
    .option("--code-root <folder>", "Folder holding the source code that components point to (default: the one its hub names, else the project folder).")
    .addOption(
      new Option("--preset <name>", "Also run the rules of this preset, for this check only (repeatable; the project's settings stay as they are, and a rule it switched off stays off).")
        .choices(PRESET_IDS)
        .argParser((v: string, before: PresetId[] = []): PresetId[] => {
          if (!isPresetId(v)) throw new InvalidArgumentError(`Allowed choices are ${PRESET_IDS.join(", ")}.`);
          return [...before, v];
        }),
    )
    .addOption(new Option("--fail-on <level>", "What fails the check: error (default), or warn for warnings that nobody acknowledged too. Notes (i lines) never fail.").choices(FAIL_ON))
    .option("--strict", "The same as --fail-on warn: also fail on warnings that nobody acknowledged (such as code paths that do not exist).")
    .option("--hub", "<path> is a hub: check every project and the shared catalog.")
    .option(
      "--json",
      "Print the result as JSON: errors, warnings (those nobody acknowledged), infos, the comment counts, findings, the acknowledged count, stale acknowledgements and what was not checked. Exit codes stay the same.",
    )
    .action((dir: string, o: { codeRoot?: string; preset?: PresetId[]; failOn?: (typeof FAIL_ON)[number]; strict?: boolean; hub?: boolean; json?: boolean }, cmd: Command) => {
      if (o.strict && o.failOn === "error") cmd.error("error: option '--strict' cannot be used with option '--fail-on error'");
      const strict = o.strict || o.failOn === "warn";
      const opts: CheckOptions = { localLinks: true, comments: true, saysNoCode: true, presets: o.preset };
      // One project: its counts; a hub: the counts of each project by its ID. Key code is checked through BMO's file gate (COD-15).
      const single = () => {
        const project = openProject(dir, o.codeRoot, false, !o.json);
        return checkProject(project, { ...opts, keyCode: projectCodeGate(project), noLinesExpected: noLinesIn(project.root) });
      };
      const found = o.hub ? checkHubFolder(dir, opts) : single();
      const { errors, warnings, infos, acknowledged } = found;
      if (o.json) {
        // A hub: the counts and the lists by project ID. New keys go after the ones scripts already read.
        const each =
          "findingsByProject" in found
            ? { comments: found.commentsByProject, findings: found.findingsByProject, acknowledged, stale: found.staleByProject, notChecked: found.notCheckedByProject }
            : { comments: found.comments, findings: found.findings, acknowledged, stale: found.stale, notChecked: found.notChecked };
        process.stdout.write(JSON.stringify({ errors, warnings, infos, ...each }, null, 2) + "\n");
        // The exit code, not process.exit: standard output to a pipe drains first, so a long result is never cut short.
        if (errors.length || (strict && warnings.length)) process.exitCode = CHECK_EXIT.problems;
        return;
      }
      // Each line names what the model holds (a hand-edited path or name too): printed so a terminal acts on none of it.
      for (const e of errors) console.log(`- ${terminalLine(e)}`);
      for (const w of warnings) console.log(`! ${terminalLine(w)}`);
      // Notes: what only this computer can tell (a linked file that is not here); they never fail the check.
      for (const i of infos) console.log(`i ${terminalLine(i)}`);
      const count = (n: number, one: string): string[] => (n ? [`${n} ${one}${n === 1 ? "" : "s"}`] : []);
      const counts = [...count(errors.length, "problem"), ...count(warnings.length, "warning"), ...(acknowledged ? [`${acknowledged} acknowledged`] : [])];
      const inWords = counts.length ? ` (${counts.join(", ")})` : "";
      if (errors.length || (strict && warnings.length)) {
        // Only a warning that fails needs a reason: without the option it does not.
        console.log(`Failed${inWords}${errors.length ? "" : `: with ${o.failOn ? `--fail-on ${o.failOn}` : "--strict"} a warning fails the check`}`);
        process.exitCode = CHECK_EXIT.problems;
        return;
      }
      console.log(`OK${inWords}`);
    });

  p.command("checklist")
    .description(
      `The checklist: each item with its state (open, done, skipped or wrong), its answer, and dP's own result for the items dP checks itself; then the design reviews, each row with its verdict and note. Read-only: tick and answer them in the browser. Exit code: ${CHECKLIST_EXIT.ok} whatever the state, ${CHECKLIST_EXIT.noModel} no model.`,
    )
    .argument("[path]", "Project folder containing architecture/.", ".")
    .option("--json", "Print the items, the starter lists, the design reviews, the counts and the files that cannot be read as JSON.")
    .action((dir: string, o: { json?: boolean }) => {
      const project = openProject(dir, undefined, true);
      const store = new ChecklistStore(checklistPath(project.root), { readOnly: true });
      const drafts = new Drafts(project);
      const draftIds = drafts.ids();
      const files = () => ({ root: project.root, modelDir: project.dir, draftIds });
      const found = checklistResponse(store, project, files, { shown: "main", draftIds, model: (ref) => drafts.modelOf(ref), titleOf: (id) => drafts.info(id).title });
      if (o.json) process.stdout.write(JSON.stringify(found, null, 2) + "\n");
      // People and BMO wrote the texts: printed so a terminal acts on none of them.
      else process.stdout.write(checklistLines(found).map(terminalLine).join("\n") + "\n");
    });

  p.command("metrics")
    .description(
      `How the parts of the model depend on each other: per system, container and component Ca, Ce, instability and cycles, from the model's lines. Exit code: ${METRICS_EXIT.ok} OK, ${METRICS_EXIT.notMeasured} the model cannot be measured or the options do not fit together, ${METRICS_EXIT.noModel} no model.`,
    )
    .argument("[path]", "Project folder containing architecture/.", ".")
    .addOption(new Option("--level <level>", "Only this level (default: all).").choices([...METRIC_LEVELS]))
    .option("--json", "Print the figures and the examples as JSON.")
    .option("--csv", "Print one row per element as CSV.")
    .action((dir: string, o: { level?: MetricLevel; json?: boolean; csv?: boolean }) => {
      if (o.json && o.csv) {
        console.error("Choose one of --json and --csv.");
        process.exitCode = METRICS_EXIT.notMeasured;
        return;
      }
      const project = openProject(dir, undefined, true);
      const found = metricsResponse({ workspace: project.workspace });
      // The exit code, not process.exit: standard output to a pipe drains first, so a long result is never cut short.
      if (found.problem) {
        console.error(terminalLine(found.problem));
        process.exitCode = METRICS_EXIT.notMeasured;
        return;
      }
      if (o.json) process.stdout.write(metricsJson(found, o.level));
      else process.stdout.write((o.csv ? metricsCsv : metricsText)(buildIndex(project.workspace), found.levels, o.level));
    });

  p.command("contracts")
    .description(
      `The contracts on the model's relationships (OpenAPI files, JSON Schemas, example data): who makes each, who uses it, and whether it changed since somebody checked it. Read-only: mark them as checked in the browser. Exit code: ${CONTRACTS_EXIT.ok} OK, ${CONTRACTS_EXIT.failed} --fail-on failed, ${CONTRACTS_EXIT.noModel} no model, or the model cannot be read.`,
    )
    .argument("[path]", "Project folder containing architecture/.", ".")
    .option("--json", "Print the contracts as JSON. Exit codes stay the same.")
    .addOption(
      new Option(
        "--fail-on <what>",
        "Fail on an open finding (not acknowledged, its rule on): breaking, a change that breaks, or a contract that was checked and cannot be read now; any, also a change of any kind and every contract dP cannot read. Both fail when a contract file could not be looked at.",
      ).choices(CONTRACT_FAIL_ON),
    )
    .option("--code-root <folder>", "Folder holding the contract files (default: the one its hub names, else the project folder).")
    .action((dir: string, o: { json?: boolean; failOn?: ContractFailOn; codeRoot?: string }) => {
      const project = openProject(dir, o.codeRoot, false, false, CONTRACTS_EXIT.noModel);
      const index = indexOrNull(project.workspace);
      if (!index) {
        for (const e of project.loadErrors) console.error(terminalLine(e));
        console.error("The model cannot be read: dp check says what is wrong.");
        process.exitCode = CONTRACTS_EXIT.noModel;
        return;
      }
      const { response, found } = contractsReport(project, index, projectCodeGate(project));
      if (o.json) process.stdout.write(JSON.stringify(response, null, 2) + "\n");
      else process.stdout.write(contractsText(index, response));
      if (!o.failOn) return;
      const failures = contractFailures(o.failOn, index, response, found);
      for (const f of failures) console.error(terminalLine(f));
      // The exit code, not process.exit: standard output to a pipe drains first.
      if (failures.length) process.exitCode = CONTRACTS_EXIT.failed;
    });

  digestCommands(p);

  p.command("diff")
    .description("What changed in the model since a git ref (branch, tag or commit), as Markdown or JSON.")
    .argument("[path]", "Project folder containing architecture/.", ".")
    .requiredOption("--base <ref>", "The version to compare with, e.g. origin/main.")
    .option("--head <ref>", "Compare with this ref instead of the files on disk.")
    .addOption(new Option("--format <format>", "Output format.").choices(["md", "json"]).default("md"))
    .option("--out <file>", "Write the report to a file instead of printing it.")
    .option("--exit-code", "Exit with 1 when the model changed (like git diff --exit-code).")
    .option("--no-code", "Leave out the code files behind mapped objects.")
    .option("--code-root <folder>", "Folder holding the source code (default: the one its hub names, else the project folder).")
    .action((dir: string, o: { base: string; head?: string; format: "md" | "json"; out?: string; exitCode?: boolean; code?: boolean; codeRoot?: string }) => {
      const project = openProject(dir, o.codeRoot);
      const gitModels = new GitModels(project.dir);
      const gitCodes = new GitCodes(project);
      let beforeCode: CodeSource;
      let afterCode: CodeSource = diskCodeOf(project);
      let before: Snapshot;
      // The model on disk with its roles file, so role changes show (roles are never part of a draft).
      let after: Snapshot = { workspace: project.workspace, sidecar: project.sidecar, decisions: project.decisions, roles: rolesOnDisk(project.root) };
      let baseLabel: string;
      let headLabel = "the files on disk";
      try {
        const b = gitModels.at(o.base);
        before = b;
        beforeCode = codeAt(gitCodes, o.base);
        baseLabel = `\`${o.base}\` (${b.sha.slice(0, 7)})${b.present ? "" : ", which has no model"}`;
        if (o.head) {
          const h = gitModels.at(o.head);
          after = h;
          afterCode = codeAt(gitCodes, o.head);
          headLabel = `\`${o.head}\` (${h.sha.slice(0, 7)})`;
        }
      } catch (e) {
        if (e instanceof GitError || e instanceof NotFound) {
          console.error(e.message);
          process.exit(2);
        }
        throw e;
      }
      const cs = diffModels(before, after, o.base, o.code === false ? undefined : { before: beforeCode, after: afterCode });
      // Comment threads at the base, and at the head (the files on disk or --head); files dp cannot read are skipped. Null
      // when git could not read the comment folder at either ref: not counted, rather than every thread counted as new.
      const atBase = gitModels.commentsAt(o.base);
      const atHead = o.head ? gitModels.commentsAt(o.head) : new CommentStore(commentsPath(project.root), { readOnly: true }).list();
      const comments = atBase && atHead ? commentDiffCounts(atBase, atHead) : null;
      // Who should hear of it, also when only a contract file differs; --no-code reads none.
      const contractCode = () => ({ before: projectCodeGate(project, beforeCode), after: projectCodeGate(project, afterCode) });
      const who = consumersOfChange(before, after, o.code === false ? undefined : contractCode);
      const json = () => JSON.stringify({ ...cs, comments, ...who }, null, 2) + "\n";
      const text = o.format === "json" ? json() : diffMarkdown(cs, before, after, baseLabel, headLabel, comments, who);
      if (o.out) fs.writeFileSync(o.out, text, "utf-8");
      else process.stdout.write(o.format === "json" ? text : terminalSafe(text));
      const s = cs.summary;
      // The exit code, not process.exit: standard output to a pipe drains first.
      if (o.exitCode && s.added + s.changed + s.removed + s.code > 0) process.exitCode = 1;
    });

  p.command("commit")
    .description(
      `Commit the project's architecture/ folder to git, and nothing else: what else is staged stays staged. dP writes the message from what changed in the model. The repository's hooks run once somebody accepted them here. Exit code: ${COMMIT_EXIT.done} committed or set, ${COMMIT_EXIT.refused} refused, failed or nothing to commit, ${COMMIT_EXIT.noModel} no model.`,
    )
    .argument("[path]", "Project folder containing architecture/.", ".")
    .option("-m, --message <text>", "The first line is the title, the rest says why (default: a title made from what changed).")
    .addOption(new Option("--on-apply <on|off>", "Set whether dp serve commits each time a draft is applied (on this computer only), and stop.").choices(["on", "off"]))
    .option("--accept-programs", "Accept the programs this repository names (its hooks and settings) as they are listed now, for commits and pushes made on this computer, and go on.")
    .option(
      "--also-elsewhere",
      "With --accept-programs: also for commits and pushes that people ask for in a browser on another computer, or without the permission hub.admin. A hook runs files of the project, which people can change through drafts.",
    )
    .action(async (dir: string, o: { message?: string; onApply?: "on" | "off"; acceptPrograms?: boolean; alsoElsewhere?: boolean }) => {
      const project = openProject(dir, undefined, true);
      // Each is one line: a line break in a name must not make another one. `printed`: what git or a hook printed, as it is.
      const refuse = (lines: string | readonly string[], printed?: string): void => {
        for (const line of [lines].flat()) console.error(terminalLine(line));
        if (printed) console.error(terminalSafe(printed));
        process.exitCode = COMMIT_EXIT.refused;
      };
      try {
        if (o.onApply) {
          setCommitsOnApply(project.root, o.onApply === "on");
          console.log(o.onApply === "on" ? "dp serve now commits architecture/ each time a draft of this project is applied." : "dp serve does not commit when a draft of this project is applied.");
          return;
        }
        const [first = "", ...more] = (o.message ?? "").trim().split(/\r\n|\r|\n/);
        const why = more.join("\n").trim();
        if ([...why].length > WHY_MAX) return refuse(`The text after the first line of --message can be at most ${WHY_MAX.toLocaleString("en")} characters.`);
        const ask: CommitAsk = {
          main: project,
          name: projectName(project.root),
          person: null,
          here: true,
          canAccept: true,
          mask: (text) => {
            const r = redactText(text);
            return r.failed ? null : r.text;
          },
        };
        const state = commitState(ask);
        if (o.alsoElsewhere && !o.acceptPrograms) return refuse("--also-elsewhere goes with --accept-programs.");
        if (state.onApplyIgnored) console.error(`${ON_APPLY_IGNORED} Run dp commit --on-apply on to switch it on.`);
        // Accepted before, for commits and pushes made here only: --also-elsewhere widens that.
        const programs = state.programs && (!state.programs.accepted || (o.alsoElsewhere && !state.programs.elsewhere)) ? state.programs : null;
        if (programs && (o.acceptPrograms || !state.refused)) {
          const list = programs.list.map((g) => `  ${g.kind} ${g.name}, from ${g.from}${g.value === undefined ? "" : `: ${g.value}`}`);
          if (!o.acceptPrograms) return refuse([NOT_ACCEPTED_YET, ...list, "Look at them, then run dp commit --accept-programs. dP asks again when they change."]);
          const place = gitPlace(project.root);
          if (isRefused(place)) return refuse(place.reason);
          acceptPrograms(place, programs.hash, o.alsoElsewhere ?? false);
          console.log([acceptedText(o.alsoElsewhere ?? false), ...list].map(terminalLine).join("\n"));
        }
        if (state.refused) return refuse(state.refused.reason);
        // Ctrl+C stops git. dp stays until git's index is as it was; a second Ctrl+C ends dp at once.
        const stop = new AbortController();
        const quiet = (): void => void (["SIGINT", "SIGTERM"] as const).forEach((sig) => process.off(sig, onSignal));
        const onSignal = (sig: NodeJS.Signals): void => {
          if (!stop.signal.aborted) return stop.abort();
          quiet();
          process.kill(process.pid, sig);
        };
        for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, onSignal);
        const answer = await commitModel({ ...ask, signal: stop.signal }, { text: { title: first || (state.suggested?.title ?? ""), why }, of: state.of });
        quiet();
        if (!answer.ok) return refuse(answer.reason, answer.output);
        const done = answer.commit;
        console.log(terminalLine(`${committedText(done).slice(0, -1)}: ${done.subject}`));
        // What the state left to git was not in the answer: nobody asked for it.
        for (const line of [...alsoSaid(done).map((s) => s.text), ...(state.unsure ? [unsureText(state.unsure, state.unsureFiles)] : [])]) console.log(terminalLine(line));
        if (answer.output) console.log(terminalSafe(answer.output));
      } catch (e) {
        if (!(e instanceof ModelError)) throw e;
        refuse(e.message);
      }
    });

  p.command("push")
    .description(
      `Push the commits of the project's branch to the remote of its repository (origin): all of them, also those that are not about the architecture. Never with force, and dP never pulls. It pushes only to an address that was accepted on this computer, and signs in with git's own sign-in, then with the saved token that was accepted with the address. Exit code: ${PUSH_EXIT.done} pushed, set or nothing to push, ${PUSH_EXIT.refused} refused or failed, ${PUSH_EXIT.noModel} no model.`,
    )
    .argument("[path]", "Project folder containing architecture/.", ".")
    .option("--set-remote <address>", "Set the remote's address (https:// or ssh), accept it on this computer, and stop.")
    .option("--token <name>", "With --set-remote: the saved credential that may be used there when the remote refuses git's own sign-in.")
    .option("--yes", "Do not ask: accept the address that the repository has, and push commits that are not about the architecture too.")
    .option("--accept-programs", "Accept the programs this repository names (its hooks and settings) as they are listed now, for commits and pushes made on this computer, and go on.")
    .option("--also-elsewhere", "With --accept-programs: also for commits and pushes that people ask for in a browser on another computer, or without the permission hub.admin.")
    .action(async (dir: string, o: { setRemote?: string; token?: string; yes?: boolean; acceptPrograms?: boolean; alsoElsewhere?: boolean }) => {
      const project = openProject(dir, undefined, true);
      const say = (...list: string[]): void => list.forEach((line) => console.log(terminalLine(line)));
      const refuse = (list: string | readonly string[], printed?: string): void => {
        for (const line of [list].flat()) console.error(terminalLine(line));
        if (printed) console.error(terminalSafe(printed));
        process.exitCode = PUSH_EXIT.refused;
      };
      /** On a terminal the person is asked; elsewhere only --yes says so. */
      const agreed = async (question: string): Promise<boolean> => {
        if (o.yes || !process.stdin.isTTY) return o.yes === true;
        return agrees(question);
      };
      try {
        if (o.token !== undefined && o.setRemote === undefined) return refuse("--token goes with --set-remote.");
        if (o.alsoElsewhere && !o.acceptPrograms) return refuse("--also-elsewhere goes with --accept-programs.");
        // A project of a hub uses the hub's credentials. They are read only when a token is asked for: a push without one works also when that file is damaged.
        const credentials = credentialStore(hubFolderOf(project.root) ?? project.root);
        const accept = async (address: string, credential: string | null): Promise<string | null> => {
          const no = await acceptRemote(project.root, { address, credential, hostOf: (name) => credentials.forGit(name)?.host ?? null, terminal: true, who: "a terminal" });
          if (!no) say(`dP pushes this project to ${address.trim()} from now on${credential === null ? "" : `, with the saved token "${credential}" when git's own sign-in is refused`}.`);
          return no?.reason ?? null;
        };
        if (o.setRemote !== undefined) {
          const why = await accept(o.setRemote, o.token ?? null);
          return why === null ? undefined : refuse(why);
        }
        const ask: PushAsk = {
          root: project.root,
          here: true,
          canAccept: true,
          mask: (text) => {
            const r = redactText(text);
            return r.failed ? null : r.text;
          },
          tokens: credentials,
        };
        let state = pushState(ask, { push: true, accept: true });
        if (state.refused?.code === "not-accepted" && state.remote) {
          say(`This repository pushes to ${state.remote.address}, and nobody has accepted that address on this computer yet.`);
          if (!(await agreed("Push there from now on?"))) return refuse("Nothing was pushed. Run dp push --yes to accept the address and push, or dp push --set-remote for another one.");
          const why = await accept(state.remote.address, null);
          if (why !== null) return refuse(why);
          state = pushState(ask, { push: true, accept: true });
        }
        const programs = state.programs && (!state.programs.accepted || (o.alsoElsewhere && !state.programs.elsewhere)) ? state.programs : null;
        if (programs && (!state.refused || state.refused.code === "programs")) {
          const list = programs.list.map((g) => `  ${g.kind} ${g.name}, from ${g.from}${g.value === undefined ? "" : `: ${g.value}`}`);
          if (!o.acceptPrograms) return refuse([NOT_ACCEPTED_FOR_PUSH, ...list, "Look at them, then run dp push --accept-programs. dP asks again when they change."]);
          const place = gitPlace(project.root);
          if (isRefused(place)) return refuse(place.reason);
          acceptPrograms(place, programs.hash, o.alsoElsewhere ?? false);
          say(acceptedText(o.alsoElsewhere ?? false), ...list);
        } else if (state.refused) return refuse(`${state.refused.reason}${state.refused.code === "no-remote" ? " Set one with dp push --set-remote ADDRESS." : ""}`);
        const look = await lookAtRemote(ask);
        if (!look.ok) {
          if (look.code !== "up-to-date") return refuse(terminalReason(look), look.output);
          return say(look.reason);
        }
        say(
          `${look.branch} to ${look.address}${look.first ? ", which does not have this branch yet" : ""}: ${look.commits ? waitingText(look.commits, look.other) : "it has all of these commits already, on another branch"}.`,
        );
        say(...look.list.map((c) => `  ${c.sha.slice(0, 7)} ${c.subject}${c.other ? "  (outside architecture/)" : ""}`));
        if (look.commits > look.list.length) say(`  and ${look.commits - look.list.length} older ones`);
        if (look.other && !(await agreed("Push all of them?"))) return refuse("Nothing was pushed. Some of these commits are not about the architecture; run dp push --yes to push them too.");
        // Ctrl+C stops git. dp stays until it has seen whether the remote has the commits; a second Ctrl+C ends dp at once.
        const stop = new AbortController();
        const quiet = (): void => void (["SIGINT", "SIGTERM"] as const).forEach((sig) => process.off(sig, onSignal));
        const onSignal = (sig: NodeJS.Signals): void => {
          if (!stop.signal.aborted) return stop.abort();
          quiet();
          process.kill(process.pid, sig);
        };
        for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, onSignal);
        const answer = await pushCommits({ ...ask, signal: stop.signal }, look.of);
        quiet();
        if (!answer.ok) return refuse(terminalReason(answer), answer.output);
        say(pushedText(answer.push));
        if (answer.output) console.log(terminalSafe(answer.output));
      } catch (e) {
        if (!(e instanceof ModelError) && !(e instanceof HubError)) throw e;
        refuse(e.message);
      }
    });

  p.command("plan")
    .description("The coding plan of a draft: what to build, connect, change or remove. With --check, how much of it the code already does.")
    .argument("<draft>", "Draft ID (the folder name under architecture/drafts/).")
    .argument("[path]", "Project folder containing architecture/.", ".")
    .option("--check", "Check progress against the code folder (or --against). Exit code 1 while steps are open.")
    .option("--against <ref>", "Check against a git branch, tag or commit instead of the code folder.")
    .option("--code-root <folder>", "Folder holding the source code (default: the one its hub names, else the project folder).")
    .addOption(new Option("--format <format>", "Output format.").choices(["md", "json"]).default("md"))
    .option("--out <file>", "Write the plan to a file instead of printing it.")
    .action((id: string, dir: string, o: { check?: boolean; against?: string; codeRoot?: string; format: "md" | "json"; out?: string }) => {
      const project = openProject(dir, o.codeRoot);
      const drafts = new Drafts(project);
      if (!drafts.list().some((d) => d.id === id)) {
        const ids = drafts.list().map((d) => d.id);
        console.error(`No draft "${id}".${ids.length ? ` Drafts: ${ids.join(", ")}` : " There are no drafts."}`);
        process.exit(2);
      }
      let target = null;
      try {
        if (o.against) target = new GitCodes(project).at(o.against);
        else if (o.check) target = diskCodeOf(project);
      } catch (e) {
        console.error((e as Error).message);
        process.exit(2);
      }
      if (target && !target.hasRoot) {
        // Without code to read, every automatic step would be "unchecked" and the run would pass.
        console.error(terminalLine(`Cannot check${o.against ? ` against "${o.against}"` : ""}: ${target.off ?? "there is no code folder."}`));
        process.exit(2);
      }
      // The code as every reader of code sees it: without the project's own folders.
      const plan = drafts.plan(id, target ? hideFolders(target, ownFolderTest(project, target)) : null);
      const json = o.format === "json";
      const text = json ? JSON.stringify(plan, null, 2) + "\n" : plan.markdown;
      if (o.out) fs.writeFileSync(o.out, text, "utf-8");
      else process.stdout.write(json ? text : terminalSafe(text));
      if ((o.check || o.against) && plan.summary.open > 0) process.exit(1);
    });

  p.command("scan")
    .description(
      "Scan the code for what a C4 model needs (dependencies, Dockerfiles, compose, folders, imports). No network and no model. Writes architecture/import/evidence.json and analysis.json. Exit code: 0 OK, 1 problem, 2 no model.",
    )
    .argument("[path]", "Project folder containing architecture/.", ".")
    .option("--code-root <folder>", "Folder holding the source code to scan (default: the one its hub names, else the project folder).")
    .option(
      "--plan",
      "Also print the readiness analysis as a table: per level the candidates, decided, left and state; the totals; the recommendation and which rules fired; what the scan cannot see.",
    )
    .option(
      "--prompt",
      "Also write the handoff files for one level (architecture/import/handoff/) and print where they are and the line to give your coding agent. Refused (exit code 1, nothing scanned or written) while LLM use is off in the BMO settings (dp bmo set --enabled turns it on).",
    )
    .addOption(new Option("--level <level>", "With --prompt: the level (default: the first of c1 to c3 that is not final).").choices(["c1", "c2", "c3"]))
    .option("--container <id>", "With --prompt --level c3: the ID of the container whose components are proposed.")
    .option("--json", "Print the scan summary, the analysis, the handoff and how many questions the interview has as JSON instead of text.")
    .action((dir: string, o: { codeRoot?: string; plan?: boolean; prompt?: boolean; level?: "c1" | "c2" | "c3"; container?: string; json?: boolean }) => {
      if ((o.level || o.container) && !o.prompt) {
        console.error("--level and --container only work with --prompt.");
        process.exit(1);
      }
      const project = openProject(dir, o.codeRoot);
      // "Use an LLM" off (COD-10): --prompt is refused before the scan, so no prompt is built and no file is written.
      // The settings also give the context window typed for the handoff (Wave 14a).
      let settings: BmoSettings | undefined;
      if (o.prompt) {
        try {
          settings = requireLlmOn(project.root);
        } catch (e) {
          if (!(e instanceof ModelError)) throw e;
          console.error(
            e.message === LLM_OFF ? `${LLM_OFF} dp scan --prompt writes a prompt for an LLM; dp bmo set --enabled turns LLM use on. dp scan without --prompt still works.` : terminalLine(e.message),
          );
          process.exit(1);
        }
      }
      const drafts = new Drafts(project);
      const code = diskCodeOf(project);
      if (code.off !== undefined) process.exit(1); // openProject said why
      const written = `${path.join(ARCH_DIR, "import", "evidence.json")} and analysis.json`;
      let scanned = false;
      try {
        const { evidence, analysis } = scanProject(project, drafts, code, ownFolderTest(project, code));
        scanned = true;
        const summary = evidenceSummary(evidence);
        const { interview } = interviewOverview(loadInterview(project, drafts));
        let offer: Omit<HandoffOffer, "prompt"> | null = null;
        if (o.prompt) {
          const level = o.level ?? firstOpenLevel(project);
          if (!level) throw new ModelError("C1 to C3 are all final: there is nothing left to ask BMO about. Reopen a level first.");
          const { prompt: _prompt, ...rest } = writeImportHandoff(project, drafts, code, { task: "import-level", level, ...(o.container ? { container: o.container } : {}) }, settings);
          offer = rest;
        }
        if (o.json) {
          console.log(JSON.stringify({ evidence: summary, analysis, handoff: offer, interview: interview && { questions: interview.questions, levels: interview.levels } }, null, 2));
          return;
        }
        const f = summary.files;
        console.log(
          `Scanned ${f.total} files (${
            Object.entries(f.byLanguage)
              .map(([k, n]) => `${k} ${n}`)
              .join(", ") || "no source files"
          }).`,
        );
        console.log(`Found: C1 ${summary.facts.c1}, C2 ${summary.facts.c2}, C3 ${summary.facts.c3} facts, ${summary.facts.c4} source files, ${summary.imports} folder imports.`);
        const unclear = summary.ambiguousImports;
        if (unclear)
          console.log(`${unclear} ${unclear === 1 ? "import matches several files, so it is" : "imports match several files, so they are"} not counted (evidence.json lists the first ones).`);
        for (const l of summary.limits) console.log(terminalLine(`! Scan limit: ${l.detail}${l.path ? ` (${l.path})` : ""}`));
        for (const n of summary.notParsed) console.log(terminalLine(`! Not parsed: ${n.path}: ${n.reason}`));
        console.log(`Wrote ${written}.`);
        if (interview?.problem) console.log(terminalLine(`! ${interview.problem}`));
        else if (interview?.questions) console.log(`${interview.questions} question${interview.questions === 1 ? "" : "s"}; open the Import page (dp serve).`);
        if (o.plan) process.stdout.write(`\n${analysisTable(analysis, bmoSizeFor(analysis, { creds: credentialStore(project.root), root: project.root }))}`);
        if (offer) {
          console.log(`\nWrote the ${offer.task} prompt (${offer.promptVersion}, about ${offer.estTokens} tokens) to ${offer.folder}/:`);
          for (const name of offer.files) console.log(`  ${name}`);
          if (offer.split) console.log(`This can be asked in parts in the app (dp serve, the Import page): in this one prompt, ${offer.split.reason}.`);
          if (offer.lost) console.log(`! Not in this prompt: ${offer.lost}, left out for size.`);
          console.log(`\nGive your coding agent this line:\n  ${offer.instruction}`);
          console.log("Then load result.json with dp serve (Import page), or check it by hand: dp import --check <result.json>.");
        }
      } catch (e) {
        if (e instanceof ModelError) {
          console.error(terminalLine(e.message));
          // Only the prompt was refused, for its size or another reason: the scan before it is not lost.
          if (scanned && o.prompt) console.error(`No prompt was written. The scan is done: it wrote ${written}.`);
          process.exit(1);
        }
        throw e;
      }
    });

  p.command("import")
    .description(
      "Bring an import file (JSON) into the model as a draft. Nothing reaches the main model until its items are accepted and the draft is applied. Exit code: 0 OK, 1 problems, 2 no model.",
    )
    .argument("[file]", "The import file (see --schema for its format).")
    .argument("[path]", "Project folder containing architecture/.", ".")
    .option("--check", "Only check the file: print errors and warnings, create nothing. Exit code 1 when there are errors.")
    .option("--title <title>", "The draft's title (default: Import C2, or the level of the file).")
    .option("--schema", "Print the JSON Schema of the import file and exit.")
    .option("--code-root <folder>", "Folder holding the source code that the file's code paths point to (default: the one its hub names, else the project folder).")
    .action((file: string | undefined, dir: string, o: { check?: boolean; title?: string; schema?: boolean; codeRoot?: string }) => {
      if (o.schema) {
        console.log(JSON.stringify(IMPORT_SCHEMA, null, 2));
        return;
      }
      if (!file) {
        console.error("Give the import file, or --schema to print its format.");
        process.exit(1);
      }
      let text: string;
      try {
        if (fs.statSync(file).size > MAX_FILE_BYTES) {
          console.error(`${file} is over ${MAX_FILE_BYTES} bytes, the most an import file may have.`);
          process.exit(1);
        }
        text = fs.readFileSync(file, "utf-8");
      } catch (e) {
        if (e instanceof Error && "code" in e) {
          console.error(`Cannot read ${file}: ${e.message}`);
          process.exit(1);
        }
        throw e;
      }
      const project = openProject(dir, o.codeRoot);
      const code = diskCodeOf(project);
      const { file: parsed, errors: parseErrors } = parseImportFile(text);
      const show = (list: { pointer: string; message: string }[], mark: string) => {
        for (const e of list) console.log(terminalLine(`${mark} ${e.pointer ? `${e.pointer}: ` : ""}${e.message}`));
      };
      if (!parsed) {
        show(parseErrors, "-");
        process.exit(1);
      }
      const evidence = readEvidence(project.root);
      const existing = snapshotModel(project.workspace)
        .elements.filter((e) => e.kind === "container")
        .map((e) => ({ id: e.id, name: e.name, codePaths: e.codePaths }));
      // Without what the intake closed since the scan: a closed folder is not named here either.
      const extra = evidence ? missingContainers(parsed, openOnly(evidence, readIntake(project.root).intake), { ignore: readState(project.root).ignore, existing }) : [];
      if (o.check) {
        const g = projectCodeGate(project, code);
        const check = checkImport(parsed, project, withoutOwnFolders(project, code), "gate" in g ? g.gate : null);
        show(check.errors, "-");
        show([...check.warnings, ...extra], "!");
        if (check.errors.length) process.exit(1);
        console.log(check.warnings.length + extra.length ? `OK (${check.warnings.length + extra.length} warning${check.warnings.length + extra.length === 1 ? "" : "s"})` : "OK");
        return;
      }
      const drafts = new Drafts(project, gitUserName(project.dir));
      const taken = new Set(drafts.list().map((d) => d.title));
      const base = o.title ?? `Import ${parsed.level === "all" ? "(all levels)" : parsed.level.toUpperCase()}`;
      let title = base;
      for (let n = 2; !o.title && taken.has(title); n++) title = `${base} (${n})`;
      try {
        const r = importToDraft(drafts, parsed, { title, code });
        const rp = r.report;
        console.log(terminalLine(`Created draft "${title}" (${r.draftId}).`));
        console.log(
          `  created ${rp.created.length}, updated ${rp.updated.length}, kept your edit ${rp.kept.filter((k) => k.reason === "your-edit").length}, kept the model's value ${rp.kept.filter((k) => k.reason !== "your-edit").length}, not in this import ${rp.notInImport.length}, unchanged ${rp.unchanged}`,
        );
        const review = readReview(project.dir, r.draftId);
        const low = review ? lowConfidence(review).length : 0;
        console.log(`  ${low} item${low === 1 ? "" : "s"} need${low === 1 ? "s" : ""} an explicit accept (nothing cites evidence the tool can check).`);
        show([...r.warnings, ...extra], "!");
        console.log("Review and accept the items in dp serve (open the draft), then apply it.");
      } catch (e) {
        if (e instanceof ImportRejected) {
          console.log(terminalSafe(e.message));
          show(e.errors, "-");
          show(e.warnings, "!");
          process.exit(1);
        }
        if (e instanceof ModelError) {
          console.error(e.message);
          process.exit(1);
        }
        throw e;
      }
    });

  bmoCommands(p);
  contextCommands(p);
  usersCommands(p);
  rolesCommands(p);
  exportCommands(p);
  mcpCommands(p);

  return p;
}

/** `dp mcp`: a person's own coding agent asks dp, over the Model Context Protocol (Wave 36, PRO-12). Only serving loads the library for it. */
function mcpCommands(p: Command): void {
  interface Given {
    hub?: boolean;
    as?: string;
    user?: string;
    users?: string;
    codeRoot?: string;
    project?: string[];
  }
  const warn = (line: string, err?: unknown): void => (err === undefined ? console.error(line) : console.error(line, err));
  const deskOf = (dir: string, o: Given): DeskOptions => ({ dir, hub: Boolean(o.hub), agent: agentOf(o), usersFile: o.users ?? null, codeRoot: o.codeRoot ?? null });
  /** What `make` gives, or why it cannot be on standard error and exit code 1. */
  const orRefused = <T>(make: () => T): T => {
    try {
      return make();
    } catch (e) {
      if (!(e instanceof CannotServe)) throw e;
      console.error(terminalLine(e.message));
      process.exit(MCP_EXIT.refused);
    }
  };
  const hubOpt = (c: Command): Command => c.argument("[path]", "Project folder, or with --hub the folder of a hub.", ".").option("--hub", "<path> is a hub of projects (hub.json).");
  const identityOpts = (c: Command): Command =>
    c
      .option("--as <role>", "The role that the agent acts as (its ID or its name), while sign-in is off. Without --as and --user the agent only reads.")
      .option("--user <name>", "The person that the agent works for, while sign-in is on: it has that person's role in each project.")
      .option("--users <file>", "Users file for sign-in (default: <path>/.dp/users.json).")
      .option("--code-root <folder>", "Folder holding the source code that components point to (default: the project folder). Not with --hub.");
  const projectOpt = (): Option => new Option("--project <id>", "In a hub: only this project. Repeat for more.").argParser((v: string, all: string[] | undefined) => [...(all ?? []), v]);

  const mcp = p
    .command("mcp")
    .description(
      "Let a coding agent read the model, and propose changes in drafts, over the Model Context Protocol (MCP): an AI app starts this and talks to it over standard input and output. It opens no port, and changes nothing in the main model. A person has to allow it first (dp mcp accept).",
    )
    // The options after `accept` and `revoke` are theirs, although `dp mcp` has the same ones.
    .enablePositionalOptions()
    .allowExcessArguments(false);
  identityOpts(hubOpt(mcp)).action(async (dir: string, o: Given) => {
    // Before anything else can write to it.
    const out = takeStdout();
    const desk = orRefused(() => openDesk(deskOf(dir, o), warn));
    if (process.stdin.isTTY) console.error(FOR_AN_APP);
    const { serveMcp } = await import("./mcp/serve.js");
    serveMcp(desk, out);
  });

  identityOpts(hubOpt(mcp.command("accept")))
    .description(
      "Show what an agent with these options may see and do in the project, and ask whether it may. Needs a terminal. The answer counts on this computer only, for this project and this role or person, until one of them, the code folder or the users file is another. Prints what an AI app needs to start dP (exit code 1 when nothing was accepted).",
    )
    .addOption(projectOpt())
    .allowExcessArguments(false)
    .action(async (dir: string, _o: Given, command: Command) => {
      const o = command.optsWithGlobals<Given>();
      const isTerminal = process.stdin.isTTY && process.stdout.isTTY;
      const isAccepted = await acceptAgent(
        orRefused(() => deskOf(dir, o)),
        o.project ?? [],
        { say: (line) => console.log(line), warn, ask: isTerminal ? agrees : null },
      );
      process.exit(isAccepted ? MCP_EXIT.done : MCP_EXIT.refused);
    });

  hubOpt(mcp.command("revoke"))
    .description("Take back every OK for agents in the project, or with --hub in all of its projects, on this computer. A running dp mcp refuses from its next call on.")
    .addOption(projectOpt())
    .allowExcessArguments(false)
    .action((dir: string, _o: Given, command: Command) => {
      const o = command.optsWithGlobals<Given>();
      process.exit(revokeAgent({ dir, hub: Boolean(o.hub) }, o.project ?? [], { say: (line) => console.log(line), warn }) ? MCP_EXIT.done : MCP_EXIT.refused);
    });
}

/** `dp digest`: the descriptions of the code of each container and component of the main model (COD-13). */
function digestCommands(p: Command): void {
  const digest = p
    .command("digest")
    .description(
      "Digests: a short description of the code of each container and component of the model on disk, made from the code files by fixed rules, with no LLM and no network. They are files in architecture/import/digests/, meant to be committed. BMO can write a summary of one, which counts for the project once a person accepts it.",
    );
  const codeRootOption = "Folder holding the source code (default: the one its hub names, else the project folder).";
  digest
    .command("build")
    .description(
      `Read the code and write the digests into architecture/import/digests/: all of them, or one level, container or component. They are meant to be committed. The build uses no LLM and no network; only --summary asks BMO, and sends nothing without --yes-send. Exit code: ${DIGEST_EXIT.done} built, ${DIGEST_EXIT.refused} nothing could be built, an asked part was refused, or a summary was wanted and not asked for, ${DIGEST_EXIT.noModel} no model.`,
    )
    .argument("[path]", "Project folder containing architecture/.", ".")
    .addOption(
      new Option("--level <level>", "Only the containers (c2) or only the components (c3). A container whose code is all in its components is made from theirs, so c2 builds them too.").choices([
        "c2",
        "c3",
      ]),
    )
    .option("--container <id>", "Only this container, with the components inside.")
    .option("--component <id>", "Only this component.")
    .option(
      "--summary",
      "Then ask BMO for a summary of that one container (of its own digest, not of each component inside) or component, as dp bmo run digest-summary does: prints what would be sent.",
    )
    .option("--yes-send", "With --summary: send the prompt shown (backend handoff: write it for your own agent or chat app; backend command: run the program shown with it).")
    .option("--code-root <folder>", codeRootOption)
    .action(async (dir: string, o: { level?: DigestLevel; container?: string; component?: string; summary?: boolean; yesSend?: boolean; codeRoot?: string }) => {
      const refuse = (why: string): void => {
        console.error(terminalLine(why));
        process.exitCode = DIGEST_EXIT.refused;
      };
      if ([o.level, o.container, o.component].filter((x) => x !== undefined).length > 1) return refuse(digestWords.ONE_CHOICE);
      if (o.yesSend && !o.summary) return refuse(digestWords.SEND_WHAT);
      if (o.summary && o.container === undefined && o.component === undefined) return refuse(digestWords.SUMMARY_OF_ONE);
      const project = openProject(dir, o.codeRoot, false, false, DIGEST_EXIT.refused);
      try {
        const index = buildIndex(project.workspace);
        const named = o.container ?? o.component;
        const wanted = o.container === undefined ? "c3" : "c2";
        if (named !== undefined) {
          if (!index.elements.has(named)) return refuse(digestWords.noSuchPart(named));
          const is = index.kindOf(named);
          if (is !== (wanted === "c2" ? "container" : "component")) return refuse(digestWords.notThatKind(named, is, wanted));
        }
        const result = await buildDigests(project, { ...(named === undefined ? {} : { ids: [named] }), ...(o.level ? { level: o.level } : {}), today: isoDay() });
        const nameOf = (id: string): string => (index.elements.has(id) ? `${index.el(id).name} (${id})` : id);
        process.stdout.write(digestBuildText(result, nameOf));
        // The exit code, not process.exit: standard output to a pipe drains first.
        if (result.refused.length || !(result.built.length + result.unchanged.length + result.removed.length)) process.exitCode = DIGEST_EXIT.refused;
        if (!o.summary || named === undefined) return;
        if (![...result.built, ...result.unchanged].includes(named)) return refuse(digestWords.NOT_ASKED);
        const run = dpCommand("bmo", "run", "digest-summary", dir, "--element", named, ...(o.codeRoot === undefined ? [] : ["--code-root", o.codeRoot]));
        await askBmo(project, dir, "digest-summary", { element: named, yesSend: o.yesSend }, run);
      } catch (e) {
        if (!(e instanceof ModelError)) throw e;
        refuse(e.message);
      }
    });
  digest
    .command("status")
    .description(
      `Which digests are up to date with the code, and why not. Writes nothing; no LLM and no network. The digests are files in architecture/import/digests/. Exit code: ${DIGEST_EXIT.done} whatever the states are, ${DIGEST_EXIT.refused} dP could not look, ${DIGEST_EXIT.noModel} no model.`,
    )
    .argument("[path]", "Project folder containing architecture/.", ".")
    .option("--json", "Print the states as JSON. Exit codes stay the same.")
    .option("--code-root <folder>", codeRootOption)
    .action(async (dir: string, o: { json?: boolean; codeRoot?: string }) => {
      const project = openProject(dir, o.codeRoot, false, false, DIGEST_EXIT.refused);
      const found = await digestStates(project, { budgetMs: null });
      if (o.json) process.stdout.write(JSON.stringify(found, null, 2) + "\n");
      else process.stdout.write(digestStatusText(found));
      if (found.problem !== undefined) process.exitCode = DIGEST_EXIT.refused;
    });

  /** A person decides about the text they saw: here on a terminal, else with the start of its hash, which only the printed command has. */
  const decide =
    (what: "accept" | "discard") =>
    async (id: string, dir: string, o: { yes?: string }): Promise<void> => {
      const refuse = (why: string): void => {
        console.error(terminalLine(why));
        process.exitCode = DIGEST_EXIT.refused;
      };
      if (o.yes !== undefined && o.yes.length < digestWords.HASH_LEAST) return refuse(digestWords.HASH_SHORT);
      const project = openProject(dir, undefined, false, false, DIGEST_EXIT.refused);
      try {
        const { name, state, one, hash, proposal, accepted, hiddenSummary } = await summariesNow(project, id);
        if (what === "accept" && !proposal) return refuse(one ? digestWords.nothingToAccept(one) : (hiddenSummary?.why ?? digestWords.SUMMARY_NONE));
        if (o.yes !== undefined && !hash.startsWith(o.yes)) throw new SummaryStale();
        if (o.yes === undefined) {
          process.stdout.write(summaryText({ id, name, state, one, proposal, accepted, hiddenSummary }, what));
          // Not asked when the text went to a file or another program: then nobody saw it.
          const yes = process.stdin.isTTY && process.stdout.isTTY && (await agrees(what === "accept" ? digestWords.ACCEPT_IT : digestWords.discardIt(proposal !== null)));
          if (!yes) return refuse(digestWords.notDecided(what, dpCommand("digest", what, id, dir, "--yes", hash.slice(0, digestWords.HASH_LEAST))));
        }
        const file = acceptedFile(id);
        if (what === "accept") {
          const by = gitUserName(project.dir);
          await acceptSummary(project, id, hash, { by, today: isoDay() });
          console.log(terminalLine(digestWords.summaryAccepted(file, by)));
        } else console.log(terminalLine(digestWords.summaryDiscarded(await discardSummary(project, id, hash), file)));
      } catch (e) {
        if (!(e instanceof ModelError || e instanceof NotFound)) throw e;
        refuse(e.message);
      }
    };
  const exits = (done: string): string =>
    `Without --yes it prints the summary, and asks on a terminal; elsewhere it changes nothing and prints the command that does. Exit code: ${DIGEST_EXIT.done} ${done}, ${DIGEST_EXIT.refused} not ${done}, ${DIGEST_EXIT.noModel} no model.`;
  const yesOption = "The start of the hash of the summary you saw (at least 12 characters), as this command prints it: goes on without asking when that summary is still the one there.";
  digest
    .command("accept")
    .description(`Put the summary that BMO wrote for a container or component into the project's files, with your name (from git) and the day, in place of an earlier one. ${exits("accepted")}`)
    .argument("<id>", "The ID of the container or component.")
    .argument("[path]", "Project folder containing architecture/.", ".")
    .option("--yes <hash>", yesOption)
    .action(decide("accept"));
  digest
    .command("discard")
    .description(`Remove the summary that BMO wrote for a container or component or, when none waits, the accepted one from the project's files. ${exits("discarded")}`)
    .argument("<id>", "The ID of the container or component.")
    .argument("[path]", "Project folder containing architecture/.", ".")
    .option("--yes <hash>", yesOption)
    .action(decide("discard"));
}

/** A repeatable option that also takes a comma-separated list: `--with a,b --with c`. */
const collectList = (value: string, prev: string[] | undefined): string[] => [
  ...(prev ?? []),
  ...value
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
];
const collectOne = (value: string, prev: string[] | undefined): string[] => [...(prev ?? []), value];

/** `--as` of the commands that make something others read (src/export/asRole.ts). */
const asOption = (what: string): Option =>
  new Option("--as <role>", `The role ${what} is for (its ID or its name): what it cannot see is left out. Needed as soon as a role of the project has a "Cannot see" list.`);

/** What `make` gives, or the reason a role must be named or cannot be used on standard error (then `also`) and exit code `code`. */
function orRefused<T>(code: number, make: () => T, also?: string): T {
  try {
    return make();
  } catch (e) {
    if (!(e instanceof ExportRefused)) throw e;
    console.error(terminalLine(e.message));
    if (also) console.error(terminalLine(also));
    process.exit(code);
  }
}

/** The versions and the code that BMO's packs are built from, as the role of `--as` sees them. */
function envFor(role: AsRole | null, env: BmoEnv): BmoEnv {
  if (!role?.rule) return env;
  const seen = envSeenBy(env, sightFrom(env.project.root, role.rule, env.project));
  checkApart(viewIn(seen)!);
  return seen;
}

/** The flags of `dp export html`. */
interface ExportHtmlFlags {
  out: string;
  singleFile?: boolean;
  model: string;
  as?: string;
  with: string[];
  without: string[];
  date?: string;
  allowSecretLooking: string[];
  codeRoot?: string;
  yes?: boolean;
}

/** `dp export html`: a read-only snapshot of one project that opens in a browser with no server (PRO-18). */
function exportCommands(p: Command): void {
  const exp = p.command("export").description("Export a project for people who cannot run dP.");
  exp
    .command("html")
    .description(
      `Write a read-only snapshot of one project that opens in a browser with no server: a folder (for a web host or from disk), or with --single-file one file (to pass on). Without --yes it only prints what the export would hold and writes nothing. Exit code: ${EXPORT_EXIT.ok} OK, ${EXPORT_EXIT.refused} refused (a secret-looking value, a role that must be named, where to write, too large, an option), ${EXPORT_EXIT.noModel} no model or the version cannot be read.`,
    )
    .argument("[path]", "Project folder containing architecture/ (in a hub: one project's folder).", ".")
    .requiredOption(
      "--out <path>",
      "Folder to write: new, empty, or an earlier export (replaced whole). With --single-file: the file to write, its name ending in .html, new or an earlier export as one file. Not the project or code folder, a parent of either, or inside architecture/ or .dp/.",
    )
    .option("--single-file", "Write one .html file that holds everything, instead of a folder.")
    .option("--model <version>", "main (the model on disk) or ref:<git ref> (a commit, e.g. ref:HEAD). A draft is never exported.", "main")
    .addOption(asOption("the export"))
    .option("--with <list>", `Add what is left out by default (comma-separated or repeated): ${EXPORT_WITH.join(", ")}.`, collectList)
    .option("--without <list>", `Leave out what is in by default (comma-separated or repeated): ${EXPORT_WITHOUT.join(", ")}.`, collectList)
    .option("--date <day>", "The date the page shows, YYYY-MM-DD (default: the commit's date for ref:, none for main).")
    .option("--allow-secret-looking <field>", "Export this field although it looks like it holds a secret (the name the report gives; repeatable).", collectOne)
    .option("--code-root <folder>", "Folder holding the source code that components point to (default: the one its hub names, else the project folder).")
    .option("--yes", "Write the export (without it, only the report is printed).")
    .action(async (dir: string, o: ExportHtmlFlags) => {
      let result;
      try {
        result = await exportHtml({
          root: dir,
          out: o.out,
          singleFile: !!o.singleFile,
          codeRoot: o.codeRoot ?? exportCode(dir),
          version: o.model,
          as: o.as ?? null,
          with: o.with,
          without: o.without,
          date: o.date ?? null,
          allowSecretLooking: o.allowSecretLooking,
        });
      } catch (e) {
        if (e instanceof NotFound || e instanceof GitError) {
          console.error(terminalSafe(e.message));
          process.exit(EXPORT_EXIT.noModel);
        }
        console.error(terminalSafe((e as Error).message));
        process.exit(EXPORT_EXIT.refused);
      }
      const { report } = result;
      const out = terminalLine(report.out);
      process.stdout.write(terminalSafe(formatReport(report)));
      console.log();
      if (report.secrets.refused.length) {
        console.log(`Refused: ${report.secrets.refused.length} secret-looking value${report.secrets.refused.length === 1 ? "" : "s"} (listed above). Nothing was written.`);
        process.exit(EXPORT_EXIT.refused);
      }
      if (!o.yes) {
        console.log(`Nothing was written. Run again with --yes to write ${out}.`);
        return;
      }
      try {
        writeResult(result);
      } catch (e) {
        console.error(terminalSafe(`Could not write the export: ${(e as Error).message}`));
        process.exit(EXPORT_EXIT.refused);
      }
      const what = report.form === "file" ? "one file" : `${report.files} files`;
      console.log(`Wrote ${what} to ${out} (hash ${report.hash.slice(0, 12)}).`);
    });
  exp
    .command("csv")
    .description(
      `Write the elements of the model (ID, name, type, parent, technology, owner, one column per tag group) as CSV, to standard output or to a file. Exit code: ${EXPORT_EXIT.ok} OK, ${EXPORT_EXIT.refused} refused (a role that must be named, a draft, the out file), ${EXPORT_EXIT.noModel} no model or the version cannot be read.`,
    )
    .argument("[path]", "Project folder containing architecture/ (in a hub: one project's folder).", ".")
    .option("--model <version>", "main (the model on disk) or ref:<git ref> (a commit, e.g. ref:HEAD). A draft is never exported.", "main")
    .option(
      "--out <file>",
      "Write the CSV to this file (with a byte order mark, for a spreadsheet; an existing file is replaced) instead of standard output. Not a folder, and not inside architecture/ or .dp/.",
    )
    .addOption(asOption("the CSV"))
    .action((dir: string, o: { model: string; out?: string; as?: string }) => {
      let result;
      try {
        result = exportCsv({ root: dir, version: o.model, as: o.as ?? null, out: o.out ?? null });
      } catch (e) {
        console.error((e as Error).message);
        process.exit(e instanceof NotFound || e instanceof GitError ? EXPORT_EXIT.noModel : EXPORT_EXIT.refused);
      }
      if (result.outFile) console.log(`Wrote ${result.rows} elements to ${result.outFile}.`);
      else process.stdout.write(result.text);
    });
}

/** The credentials store of a folder with the key source of this account. `seal`: first seal values an older dp left plain (a key problem is printed and the command goes on). */
function credentialStore(folder: string, seal = false): CredentialStore {
  const st = new CredentialStore(folder);
  if (seal) {
    try {
      st.sealPlain();
    } catch (e) {
      if (!(e instanceof KeyProblem)) throw e;
      console.error(e.message);
    }
  }
  return st;
}

const fmt = (n: number): string => n.toLocaleString("en-US");

/** The size of the prompt `dp bmo run` shows, against what the model's context window leaves when it is known. */
function sizeLine(pv: BmoPreview): string {
  const about = `Estimated input: about ${fmt(pv.estTokens)}`;
  const cost = pv.estCost ? `, about ${pv.estCost.input.toFixed(4)} in the price's currency (input only)` : "";
  const l = pv.limits;
  if (l) return `${about} of ${fmt(l.inputTokens)} tokens; window ${fmt(l.window.tokens)} (${WINDOW_SOURCE_WORDS[l.window.source]}), ${fmt(l.replyTokens)} kept for the reply${cost}.`;
  return `${about} tokens; limit not set${pv.maxInputTokens === null ? "" : ` (a run takes at most ${fmt(pv.maxInputTokens)})`}${cost}.`;
}

/** What `dp bmo eval` says of the cases whose prompt is over the model's context window; `fate`: what happens or happened to them. */
const overWindow = (n: number, fate: [one: string, many: string]): string =>
  n === 1 ? `1 prompt is larger than the model's context window and ${fate[0]}.` : `${n} prompts are larger than the model's context window and ${fate[1]}.`;

/** The reference notes `dp bmo run` reads: the project's own (a hub's are the server's). */
const projectNotes = (root: string) => new ReferenceStore(referencePath(root), "project", { readOnly: true }).list();

/** What an antipattern-review looks for when `--entries` is left out: the notes marked for review, else dp's own list. */
function defaultEntries(root: string): string[] {
  const marked = projectNotes(root)
    .filter((n) => n.check)
    .map((n) => `note:${n.slug}`);
  return marked.length ? marked : REVIEW_LIST.map((p) => `list:${p.key}`);
}

/** Refuses what only this command can say better than the plan: a note it does not read, and too many to leave to the default. */
function checkEntries(root: string, entries: readonly string[], given: boolean): void {
  if (!given && entries.length > BMO_REVIEW_LIMITS.asked)
    throw new ModelError(
      `${entries.length} reference notes are marked "Pre-selected for review", and one request asks about at most ${BMO_REVIEW_LIMITS.asked}. Say which ones with --entries, for example --entries ${entries.slice(0, 2).join(",")}.`,
    );
  const slugs = new Set(projectNotes(root).map((n) => n.slug));
  const unknown = entries.find((e) => e.startsWith("note:") && !slugs.has(e.slice("note:".length)));
  if (unknown) throw new ModelError(`There is no reference note "${unknown.slice("note:".length)}" among this project's own notes (dp bmo run does not read the notes of a hub).`);
}

/** The settings of BMO; one that cannot be read ends the command. */
const settingsOf = (root: string): BmoSettings => {
  try {
    return readSettings(root);
  } catch (e) {
    if (e instanceof ModelError) {
      console.error(e.message);
      process.exit(1);
    }
    throw e;
  }
};

/** What `dp bmo run` takes (its help says what for). */
interface AskOptions {
  level?: string;
  container?: string;
  diagram?: string;
  element?: string;
  relationship?: string;
  lens?: string;
  draft?: string;
  entries?: string;
  decisions?: string;
  textFile?: string;
  question?: string;
  codeRoot?: string;
  showPrompt?: boolean;
  yesSend?: boolean;
  readResult?: boolean;
  as?: string;
}

/** Where a direct run goes, as the end of a sentence. */
const sentTo = (dest: BmoDestination): string =>
  dest.provider === "claude-code" ? `to ${CLAUDE_GOES} Model: ${dest.model ?? "?"}. ${CLAUDE_ADDS}` : `to ${dest.provider} ${dest.model ?? ""} at ${dest.host}.`;

/**
 * Asks BMO one task, for `dp bmo run` and `dp digest build --summary`: plans the prompt and prints what would be sent, and only with `yesSend` sends
 * it, gives it to the person's program or writes it for their own agent, then prints the answer. What cannot be done ends the command with 1.
 * `dir`: the project folder as it was typed. `run`: for another command than `dp bmo run`, the one that asks the same, which reads a written
 * reply and takes a role.
 */
async function askBmo(project: Project, dir: string, task: string, o: AskOptions, run?: string): Promise<void> {
  const err = (m: string) => console.error(m);
  const die = (m: string): never => {
    err(m);
    process.exit(1);
  };
  const role = orRefused(1, () => asRole(project.root, o.as), run && `No role can be named here. Ask with ${run} --as ROLE.`);
  const settings = settingsOf(project.root);
  const creds = credentialStore(project.root);
  // The person at the command line is the local owner: every permission, as with sign-in off. With the backend handoff
  // (and LLM use on) the prompt is written for the person's own agent instead of sent (Wave 25a).
  const routed = routeFor(settings, creds, project.root);
  const route = routed.route;
  const handoff = route === "handoff";
  // The command backend (Wave 25b): dp runs the configured program with the prompt (the handoff variant) on its standard input.
  const command = route === "command";
  // An agent that runs in the project's folder can read every file in it, so its answer is not one for a role that sees a part.
  if (role?.rule && command) die(`The command backend runs your program in the project's folder, where it can read every file. ${NEEDS_WHOLE}`);
  if (role?.rule && o.readResult) die(`An answer in ${BMO_HANDOFF_FOLDER}/ can come from an agent that read every file of the project. ${NEEDS_WHOLE}`);
  if (command) {
    if ((HANDOFF_TASKS as readonly string[]).includes(task)) die(`The task "${task}" makes an import file: the command backend does not run it; ${importPromptBy(task)}.`);
    if (o.readResult) die("--read-result reads BMO's handoff, and the BMO backend is command: --yes-send runs the command and reads its answer.");
  } else if (settings.enabled && settings.backend === "command") {
    // A command nobody accepted on this machine for this folder (one a cloned or copied folder brought) never runs.
    die(`BMO cannot run: ${routed.ready.ok ? "the command backend is not ready." : routed.ready.reason} (dp bmo status shows the command.)`);
  } else if (!handoff) {
    const can = canRun(settings, creds, project.root);
    if (!can.ok) die(`BMO cannot run: ${can.reason} (dp bmo status shows the settings; dp bmo set changes them).`);
    if (o.readResult) die("--read-result reads BMO's handoff, and the BMO backend is direct (dp bmo set --backend handoff).");
  } else if ((HANDOFF_TASKS as readonly string[]).includes(task)) {
    die(`The task "${task}" makes an import file: with the backend handoff, ${importPromptBy(task)}.`);
  }
  if (o.yesSend && o.readResult) die("Give --yes-send or --read-result, not both.");
  if (o.question !== undefined && task !== "ask" && task !== "help") die('--question is for the tasks "ask" and "help".');
  if (o.question !== undefined && o.textFile) die("Give --question or --text-file, not both.");
  const drafts = new Drafts(project, gitUserName(project.dir));
  const disk = diskCodeOf(project);
  try {
    let text: string | undefined;
    if (o.textFile) {
      if (fs.statSync(o.textFile).size > 1024 * 1024) die(`${o.textFile} is over 1 MB; at most 60 KB are sent.`);
      text = fs.readFileSync(o.textFile, "utf-8");
    }
    if (o.draft) drafts.info(o.draft); // NotFound for an unknown draft
    const dots = dotsHere(project);
    const noLinesExpected = noLinesIn(project.root);
    const whole: BmoEnv = o.draft
      ? { project, drafts, disk, noLinesExpected, view: { src: drafts.get(o.draft), ref: `draft:${o.draft}`, code: drafts.code(o.draft, dots) } }
      : { project, drafts, disk, noLinesExpected, view: { src: project, ref: "main", code: diskCodeOf(project, dots) } };
    const env = orRefused(1, () => envFor(role, whole));
    if (o.question !== undefined) text = o.question;
    const ofPart = task === "antipattern-review" || task === "check-decisions";
    const parts = [o.element, o.diagram, o.relationship].filter((x) => x !== undefined).length;
    if (ofPart && parts !== 1)
      die(
        `${parts ? "Choose one part of the design" : "Say which part of the design to look at"}: exactly one of --element ID (a software system, a container or a component), --diagram KEY or --relationship ID. What a draft changes is looked at in the app; --draft ID only says which model is read.`,
      );
    if (task === "propose-ratings" && (parts !== 1 || o.element === undefined))
      die("Stars are proposed for one element at a time: say which with --element ID (a software system, a container or a component).");
    if (task === "talk") {
      if (o.draft) die("Talk it through is about the main model: leave --draft out.");
      if (o.element === undefined) {
        const { rounds } = planTalk(talkFacts(env));
        die(
          rounds.length
            ? [
                "Say which part to talk about with --element ID. dP plans a round about each of these:",
                ...rounds.map((x) => terminalLine(`  ${x.id}: ${x.name} (${talkKind(x.kind)}). ${x.why}`)),
              ].join("\n")
            : "There is nothing to talk about yet: the model has no software system of your own.",
        );
      }
    }
    const listed = (v: string): string[] =>
      v
        .split(",")
        .map((x) => x.trim())
        .filter(Boolean);
    const entries = o.entries !== undefined ? listed(o.entries) : task === "antipattern-review" ? defaultEntries(project.root) : undefined;
    if (task === "antipattern-review" && entries) checkEntries(project.root, entries, o.entries !== undefined);
    // ask refers to objects through "refs" (it takes no "element" or "relationship"), and a review to a line.
    const refs = [...(task === "ask" ? [o.element] : []), ...(task === "ask" || ofPart ? [o.relationship] : [])].filter((x): x is string => !!x);
    const selectors = parseSelectors({
      task,
      ...(o.level ? { level: o.level } : {}),
      ...(o.container ? { container: o.container } : {}),
      ...(text !== undefined ? { text } : {}),
      ...(o.diagram ? { diagram: o.diagram } : {}),
      ...(task !== "ask" && o.element ? { element: o.element } : {}),
      ...(task !== "ask" && !ofPart && o.relationship ? { relationship: o.relationship } : {}),
      ...(refs.length ? { refs } : {}),
      ...(entries ? { entries } : {}),
      ...(o.decisions !== undefined ? { decisions: listed(o.decisions) } : {}),
      ...(task === "explain" ? { lens: o.lens ?? "architect" } : o.lens ? { lens: o.lens } : {}),
    });
    // What Ollama reports counts when no window is typed (only the model's name is sent). One plan is shown and sent.
    const reported = handoff || command ? null : await reportedWindow(settings);
    const options = planOptionsOf(settings, { reported, handoff, command });
    // Making the index can take a while, and the app or another command can change what counts meanwhile.
    const rules = (s: BmoSettings, key: string, r: AsRole | null): string => JSON.stringify([s, key, r]);
    const before = rules(settings, dots.key, role);
    const again = (): void => {
      const now = rules(
        settingsOf(project.root),
        dotsHere(project).key,
        orRefused(1, () => asRole(project.root, o.as)),
      );
      if (now !== before) die("The BMO settings, the roles, or the dot files dP may read, changed while dP searched the code, so nothing was sent. Run the command again.");
    };
    const givenUp = (e: unknown): never => {
      if (e instanceof ModelError && e.message === digestWords.PROMPT_HOLDS_CLOSED) noteGivenUp(project.root);
      throw e;
    };
    const plan = o.readResult ? await planWritten(env, selectors, options).catch(givenUp) : await planWithSearch(env, selectors, options, { save: true, again });
    if (plan.look && !o.readResult) again();
    const handoffAt = bmoHandoffDir(project.root);
    const dest = handoff ? destinationOf(settings, handoffBackendAt(handoffAt, BMO_HANDOFF_FOLDER)) : destinationOf(settings, null);
    const pv = previewOf(plan, settings, dest);
    if (handoff && o.readResult)
      err(`BMO task ${pv.task} (template ${pv.template}, prompt ${pv.promptVersion}): dP reads the answer in ${BMO_HANDOFF_FOLDER}/ and checks it against this prompt (dP calls no model).`);
    else if (handoff) err(`BMO task ${pv.task} (template ${pv.template}, prompt ${pv.promptVersion}) would be written to ${BMO_HANDOFF_FOLDER}/ for your own agent or chat app (dP calls no model).`);
    else if (command && dest.command) {
      err(`BMO task ${pv.task} (template ${pv.template}, prompt ${pv.promptVersion}) would be given to your own agent program, run by dP in ${BMO_HANDOFF_FOLDER}/:`);
      err(`  command:  ${dest.command.argv.map(shellWord).join(" ")}`);
      err(`  timeout:  ${dest.command.timeoutSeconds} s`);
      err("dP runs this program with the prompt on its standard input; no shell.");
    } else err(`BMO task ${pv.task} (template ${pv.template}, prompt ${pv.promptVersion}) would be sent ${sentTo(dest)}`);
    if (pv.builtFor !== undefined) err(terminalLine(builtFor(pv.builtFor)));
    if (pv.pack.leftOut.length) err(`Left out of the prompt: ${pv.pack.leftOut.length} (${run === undefined ? "" : `${terminalLine(run)} `}--show-prompt shows the manifest).`);
    const bytes = pv.files.reduce((n, f) => n + f.bytes, 0);
    err(`Files in the prompt: ${pv.files.length}${pv.files.length ? ` (${bytes} bytes)` : ""}.`);
    for (const f of pv.files)
      err(
        `  ${terminalLine(f.path)}  ${f.bytes} bytes, ${lineRange(f) ? `lines ${lineRange(f)}` : `${f.lines} lines`}${f.found ? `, ${terminalLine(foundBy(f)!)}` : ""}${f.redactions ? `, ${f.redactions} value${f.redactions === 1 ? "" : "s"} hidden` : ""}`,
      );
    if (pv.search) err(terminalLine(searchText(pv.search)));
    err(sizeLine(pv));
    if (dest.keepAliveSeconds !== undefined)
      err(dest.keepAliveSeconds === 0 ? "The model is unloaded at once after the run." : `The model stays loaded ${dest.keepAliveSeconds} s after the run (keep-alive).`);
    if (pv.redactions) err(`${pv.redactions} value${pv.redactions === 1 ? " in the text blocks was" : "s in the text blocks were"} hidden before sending.`);
    for (const m of pv.notMasked) err(terminalLine(`Not masked (the project's "not a secret" list): ${m.name ?? m.file} line ${m.line}${m.key ? `, key ${m.key}` : ""}.`));
    if (pv.notSecretProblem) err(pv.notSecretProblem);
    if (o.showPrompt) err(`\n--- system ---\n${terminalSafe(pv.system)}\n--- user ---\n${terminalSafe(pv.user)}\n--- end ---`);
    err(`Preview hash: ${pv.hash}`);
    // A prompt over its limit is never written, sent or given to a program, so it is said before --yes-send is asked for.
    const tooLarge = sizeRefusal(plan.task, pv.estTokens, plan.context);
    // The turns of a split question and the parts of an import are previewed and confirmed one by one, which only the app does (Wave 33).
    const split = !pv.split
      ? ""
      : plan.task.id === "ask"
        ? `This question can be split into turns in the app (dp serve): in one turn, ${pv.split.reason}.`
        : `This can be asked in parts in the app (dp serve): in one request, ${pv.split.reason}.`;
    if (tooLarge) die(`${tooLarge.message} ${split ? `${split} ` : ""}Nothing was sent.`);
    if (split) err(split);
    if (pv.lost) err(`Not in this prompt: ${pv.lost}, left out for size.`);
    const me = gitUserName(project.dir) ?? null;
    const runDeps = { env, settings, dpDir: path.join(project.root, ".dp"), who: me, onSummary: (made: SummaryAnswer) => keepSummary(project, made, { by: me }) };
    let result;
    if (handoff && o.readResult) {
      // The answer must belong to the prompt these options build now: the folder's manifest has that prompt's hash.
      const dir = openBmoHandoffDir(project.root, false);
      const manifest = dir ? readManifestAt(dir) : null;
      if (!dir || !manifest) die(`No BMO handoff has been written yet: run the same command with --yes-send first (it writes ${BMO_HANDOFF_FOLDER}/).`);
      const built = buildPreview(plan.task, plan.inputs, plan.context);
      const file = readHandoffResultAt(dir!);
      if (manifest!.hash !== built.hash)
        die(
          `The answer was written for another prompt: write the files again (the same command with --yes-send).${file ? ` Before that, read the answer that is there with the command it was asked with. If the project changed since, dP cannot read it any more: delete ${BMO_HANDOFF_FOLDER}/result.json.` : ""}`,
        );
      if (!file) die(`There is no result yet. Give ${BMO_HANDOFF_FOLDER}/prompt.md to your agent or chat app and let it write ${BMO_HANDOFF_FOLDER}/result.json.`);
      const backend = handoffBackendAt(dir!, BMO_HANDOFF_FOLDER);
      if (!writtenHere(project.root, manifest)) err(UNSEALED_READ);
      /** What became of the answer, so that it makes room for another. That of a conversation is taken in the app. */
      const noted = (as: typeof noteTaken): void => {
        if (manifest!.tag !== undefined) return;
        try {
          as(dir!, file!.raw);
        } catch (e) {
          err(`dP could not note in ${BMO_HANDOFF_FOLDER}/ that this answer was read: ${(e as Error).message}`);
        }
      };
      try {
        result = await runBmo({ ...runDeps, backend, dest }, plan, planHashOf(plan, built.hash, dest));
      } catch (e) {
        if (e instanceof BmoInvalid) noted(noteRefused);
        throw e;
      }
      noted(noteTaken);
    } else if (handoff) {
      if (!o.yesSend) die(`${run ? "No prompt" : "Nothing"} was written. Run the same command with --yes-send to write exactly this for your own agent or chat app.`);
      const built = buildPreview(plan.task, plan.inputs, plan.context);
      const unread = unreadAnswer(project.root, built);
      if (unread === "same")
        die(
          `${BMO_HANDOFF_FOLDER}/result.json holds an answer to this same prompt, but dP cannot tell that your own agent wrote it: the project was moved, or somebody else put it there. Nothing was written, because that would delete the answer. ${role?.rule ? "Look at the file, and delete it" : `Read it with ${run ? `${terminalLine(run)} --read-result` : "the same command and --read-result"}, or delete the file`}. Then run this command again.`,
        );
      if (unread)
        die(
          `${BMO_HANDOFF_FOLDER}/result.json holds an agent's answer to another prompt, and writing this one would delete it. Nothing was written. Read that answer first, where it was asked for (in the app, or with --read-result), or delete the file. Then run this command again.`,
        );
      writeBmoHandoff(project.root, plan.task, built, {
        template: built.template,
        found: plan.found,
        digests: plan.digests,
        keepResult: true,
        ...(plan.builtFor === undefined ? {} : { builtFor: plan.builtFor }),
      });
      if (plan.builtFor !== undefined) {
        err(
          `Wrote ${BMO_HANDOFF_FOLDER}/ for ${plan.task.id}, template ${built.template}. Give this file to a chat app and read the reply there: an agent in the project's folder can read every file, so dP reads no answer from there for this role.`,
        );
        console.log(`${BMO_HANDOFF_FOLDER}/prompt.md`);
        return;
      }
      const wrote = `Wrote ${BMO_HANDOFF_FOLDER}/ for ${plan.task.id}, template ${built.template}.`;
      if (fs.existsSync(path.join(handoffAt, "result.json"))) err("An answer to this same prompt already lies there and was kept: read it before you ask your agent again.");
      if (run) err(`${wrote} The reply is read with: ${terminalLine(run)} --read-result\nGive your agent or chat app this line:`);
      else err(`${wrote} Give your agent or chat app this line, then run the same command with --read-result:`);
      console.log(BMO_HANDOFF_INSTRUCTION);
      return;
    } else if (command) {
      if (!o.yesSend) die("Nothing was run. Run the same command with --yes-send to give exactly this to the program shown.");
      const built = buildPreview(plan.task, plan.inputs, plan.context);
      // Ctrl+C (or SIGTERM) cancels the run: the program's group is killed (it never gets the terminal's signal itself),
      // then dp ends as the signal ends it by default. A second signal ends dp at once.
      const ac = new AbortController();
      let got: NodeJS.Signals | null = null;
      const onSignal = (sig: NodeJS.Signals) => {
        if (got) {
          process.off("SIGINT", onSignal);
          process.off("SIGTERM", onSignal);
          process.kill(process.pid, sig);
          return;
        }
        got = sig;
        ac.abort();
      };
      process.on("SIGINT", onSignal);
      process.on("SIGTERM", onSignal);
      try {
        result = await runBmo(
          { ...runDeps, backend: commandBackend(settings, { projectDir: project.root, settingsRoot: project.root, task: plan.task, built }), dest, signal: ac.signal },
          plan,
          pv.hash,
        );
      } catch (e) {
        if (got) {
          err(e instanceof Error ? e.message : "The run was cancelled.");
          process.off("SIGINT", onSignal);
          process.off("SIGTERM", onSignal);
          process.kill(process.pid, got);
          // The signal ends dp; nothing below runs.
          await new Promise(() => {});
        }
        throw e;
      } finally {
        process.off("SIGINT", onSignal);
        process.off("SIGTERM", onSignal);
      }
    } else {
      if (!o.yesSend) die("Nothing was sent. Run the same command with --yes-send to send exactly this.");
      result = await runBmo({ ...runDeps, backend: directBackend(settings, creds, { root: project.root }), dest }, plan, pv.hash);
    }
    if (result.usage)
      err(
        `Used ${result.usage.inputTokens ?? "?"} input and ${result.usage.outputTokens ?? "?"} output tokens${result.estCost ? `, about ${result.estCost.total.toFixed(4)} in the price's currency` : ""}.`,
      );
    if (result.output === "text") {
      // Standard output: the statements shown, each with where its valid cites lead; standard error: the label and the held-back claims.
      // Everything from the answer (and the model name the provider gives) is printed as one line each, so a
      // terminal acts on none of it: an answer can carry escape sequences, from the model or from the code it read.
      const a = result.answer;
      err(
        terminalLine(
          `BMO · ${handoff ? "handoff" : command ? `command/${dest.model ?? "?"}` : `${dest.provider ?? "?"}/${result.model ?? dest.model ?? "?"}`} · ${citedCountText(a.counts)} · not checked by a person`,
        ),
      );
      const mark = (st: (typeof a.shown)[number]): string => {
        const marks = st.cites.filter((c) => c.ok).map(citeMark);
        const tail = st.status === "general" ? " (general)" : st.status === "partly-cited" ? " (partly cited)" : "";
        return `${marks.length ? ` ${marks.join(" ")}` : ""}${tail}`;
      };
      // A review is printed row by row, with dp's own word in it, and a round of a talk with its questions; every other answer statement by statement.
      const rows = result.review ? reviewMarkdown(result.review, a, mark) : result.ratings ? ratingsMarkdown(result.ratings, a, mark) : result.asked ? talkMarkdown(result.asked, a, mark) : null;
      if (rows === null) for (const st of a.shown) process.stdout.write(`${terminalLine(`- ${st.text}${mark(st)}`)}\n`);
      else if (rows) process.stdout.write(`${rows.split("\n").map(terminalLine).join("\n")}\n`);
      for (const row of result.review?.rows ?? []) if (row.problem !== undefined) err(terminalLine(`! ${reviewRowTitle(row)}: ${row.problem}`));
      for (const row of result.ratings?.rows ?? []) if (row.problem !== undefined) err(terminalLine(`! ${row.name}: ${row.problem}`));
      for (const line of (result.review ?? result.ratings)?.ignored ?? []) err(terminalLine(`! ${line}`));
      if (result.asked) {
        for (const line of talkLeftOut(result.asked)) err(`! ${line}`);
        for (const q of result.asked.heldBack) err(terminalLine(`  ${q.text}`));
        err("Nothing of this is stored. To answer the questions, open Talk it through in the app (dp serve).");
      }
      if (a.unknowns.length) process.stdout.write(`\nBMO asks:\n${a.unknowns.map((u) => terminalLine(`- ${u}`)).join("\n")}\n`);
      if (a.heldBack.length) {
        err(`${a.heldBack.length} claim${a.heldBack.length === 1 ? "" : "s"} without a valid citation (not shown):`);
        for (const st of a.heldBack) {
          const why = st.cites.find((c) => !c.ok)?.problem;
          err(terminalLine(`  [${st.status === "bad-cite" ? "bad cite" : "no citation"}] ${st.text}${why ? ` (${why})` : ""}`));
        }
      }
      if (result.proposals?.length) {
        // propose-key-code: the rows dp checked go to standard output, the rest (with why) to standard error; nothing is pinned here.
        // An unverified row's path and its problem hold the answer's own text.
        const row = (e: KeyCodeEntry) => `${e.path}${e.name ? `: ${e.name}${e.line ? ` (line ${e.line})` : ""}` : ""}`;
        const checked = result.proposals.filter((p) => p.verified);
        const not = result.proposals.filter((p) => !p.verified);
        if (checked.length) process.stdout.write(`\nKey code to pin (checked by dP against the code that was sent):\n${checked.map((p) => terminalLine(`- ${row(p.entry)}`)).join("\n")}\n`);
        if (not.length) {
          err(`${not.length} proposed key code row${not.length === 1 ? "" : "s"} dP could not check (cannot be pinned):`);
          for (const p of not) err(terminalLine(`  ${row(p.entry)} (${p.problem ?? "not verified"})`));
        }
        if (checked.length) err(`Pin a row in the element's Key code section in dp serve.`);
      }
      if (result.imports?.length) {
        // resolve-imports: the same two outputs. The file, the line, the import and the file it means are the code's own text, the reason is the answer's.
        const row = (r: ImportChoice) => `${r.file}:${r.line} imports "${r.spec}"`;
        const checked = result.imports.filter((r) => r.verified);
        const not = result.imports.filter((r) => !r.verified);
        if (checked.length)
          process.stdout.write(
            `\nWhich file each import means (checked by dP against the code that was sent):\n${checked.map((r) => terminalLine(`- ${row(r)}: ${r.target ?? "?"} (${r.why})`)).join("\n")}\n`,
          );
        if (not.length) {
          err(`${not.length} answer${not.length === 1 ? "" : "s"} about an import dP could not check:`);
          for (const r of not) err(terminalLine(`  ${row(r)} (${r.problem ?? "not verified"})`));
        }
        if (checked.length) err("This is only shown: dP draws no line from it and saves nothing.");
      }
      if (result.summary) err(terminalLine(result.summary.notKept ?? `${digestWords.SUMMARY_KEPT} ${digestWords.lookAndAccept(dpCommand("digest", "accept", result.summary.id, dir))}`));
    } else if (result.output === "import-file") {
      err(`Created a draft from BMO's answer. Review and accept its items in dp serve, then apply it.`);
      for (const w of result.warnings) err(terminalLine(`! ${w.pointer ? `${w.pointer}: ` : ""}${w.message}`));
      console.log(result.draftId);
    } else if (result.output === "decision") {
      err(`Wrote the proposed decision ${result.decision.id} (${result.decision.file}) into draft ${o.draft}.`);
      console.log(result.decision.id);
    }
  } catch (e) {
    if (e instanceof BmoInvalid) {
      err(terminalSafe(e.message));
      for (const x of e.errors) err(terminalLine(`- ${x.pointer ? `${x.pointer}: ` : ""}${x.message}`));
      err(`\nTo ask again, give BMO this:\n${terminalSafe(e.pasteBack)}`);
      process.exit(1);
    }
    if (e instanceof BmoError && e.programSaid) {
      // The command backend: the first line of the program's standard error, masked and cut short (never in an HTTP answer).
      err(e.message);
      die(`The program said: ${terminalLine(e.programSaid)}`);
    }
    // The text can hold words of the server that answered.
    if (e instanceof BmoError || e instanceof ModelError || e instanceof NotFound)
      die(terminalSafe(e.message.includes(digestWords.SUMMARY_FROM) ? `${e.message} ${digestWords.DIGEST_COMMANDS}` : e.message));
    throw e;
  }
}

/** `dp bmo ...`: BMO's settings (`<path>/.dp/bmo.json`) and one-off runs. On by default; nothing is sent without a connected LLM and `--yes-send`. */
function bmoCommands(p: Command): void {
  const bmo = p
    .command("bmo")
    .description(
      "BMO, the assistant that proposes model changes and explains the model. On by default: nothing is sent until an LLM is connected and a preview is confirmed. Exit code: 0 OK, 1 problem, 2 no model.",
    );
  bmo
    .command("status")
    .description("Show the BMO settings and whether a run is possible. Never prints a key.")
    .argument("[path]", "Project (or hub) folder holding .dp/bmo.json.", ".")
    .option("--runtime", "Also ask the local runtime (Ollama) about the model: its context window and how much of it is on the GPU. No prompt is sent and no model is loaded.")
    .option("--json", "Print the status as JSON.")
    .action(async (dir: string, o: { runtime?: boolean; json?: boolean }) => {
      const root = path.resolve(dir);
      const s = settingsOf(root);
      const creds = credentialStore(root);
      const st = publicStatus(s, creds);
      const r = routeFor(s, creds, root);
      // The command backend (Wave 25b) is ready when a command is set and accepted on this machine; canRun stays the direct route's check.
      const can = s.backend === "command" ? r.ready : canRun(s, creds, root);
      const cmd = effectiveCommand(s);
      const acceptance = commandAcceptance(root, s);
      // Only --runtime makes a call.
      const runtime = o.runtime ? await readRuntime(s) : null;
      const window = windowOf(s, runtime?.window ?? null);
      // A prompt can go to the person's own agent whatever the backend is, and its window is a different one.
      const handoffWindow = windowOptionsOf(s, { handoff: true }).window?.tokens ?? null;
      const keepAlive = s.keepAliveSeconds;
      if (o.json) {
        // A fixed key order: the same settings print the same bytes.
        const more = {
          handoffWindow,
          ...(keepAlive === undefined ? {} : { keepAliveSeconds: keepAlive }),
          ...(cmd ? { command: cmd } : {}),
          commandAcceptance: acceptance,
          ...(choosesClaude(s) ? { claudeAcceptance: claudeAcceptance(root, s) } : {}),
          ...(runtime ? { runtime } : {}),
        };
        console.log(JSON.stringify({ ...st, canRun: can, route: r.route, routeReady: r.ready, ...more }, null, 2));
        return;
      }
      console.log(`LLM use: ${st.enabled ? "on" : "off"}${st.enabled ? "" : " (BMO's commands need no LLM; nothing is built, sent or written for one)"}.`);
      console.log(`route: ${r.route}`);
      console.log(`  backend:     ${st.backend}${st.backend === "handoff" ? " (dP calls no model: your own coding agent runs the prompt)" : ""}`);
      if (cmd) {
        console.log(`  command:     ${cmd.argv.map(shellWord).join(" ")}`);
        console.log(`  timeout:     ${cmd.timeoutSeconds} s`);
        console.log("  dP runs this program with the prompt on its standard input; no shell.");
        console.log(
          acceptance?.accepted
            ? "  accepted:    yes, on this machine for this folder"
            : "  accepted:    no: not accepted on this machine (a command a cloned or copied folder brings is never run until it is). Check it, then run dp bmo set --accept-command.",
        );
      }
      if (r.route === "command") {
        // The program runs on this machine: a provider, model or credential left in the settings is not used, so not shown.
        console.log("  sends to:    (nowhere: a program on this machine)");
      } else {
        console.log(`  provider:    ${st.provider ?? "(none)"}`);
        console.log(`  model:       ${st.model ?? "(none)"}`);
        if (choosesClaude(s)) {
          const program = findClaude(root);
          console.log(`  sends to:    ${st.model ? CLAUDE_GOES : "(nowhere)"}`);
          console.log(`  program:     ${program === null ? "(not found)" : terminalLine(program)}`);
          console.log(`  chosen here: ${claudeAcceptance(root, s)?.accepted ? "yes, on this computer for this folder" : "no (dp bmo set --provider claude-code)"}`);
        } else console.log(`  sends to:    ${st.host ?? "(nowhere)"}`);
        console.log(`  credential:  ${needsNoKey(s) ? "(none needed)" : st.credential ? `${st.credential}${st.hasCredential ? "" : " (cannot be used)"}` : "(none found)"}`);
      }
      console.log(`  budget:      ${st.passBudgetTokens} tokens per run`);
      const notSet = st.windowKey === null ? "limit not set" : "limit not set (dp bmo set --context-window N)";
      const unasked = s.backend === "direct" && s.provider === "ollama" && st.model && !runtime;
      console.log(
        `  context window:  ${window ? `${fmt(window.tokens)} tokens (${WINDOW_SOURCE_WORDS[window.source]})` : unasked ? "not typed; what Ollama reports counts at a run (dp bmo status --runtime)" : notSet}`,
      );
      if (s.backend !== "handoff")
        console.log(
          `  handoff window:  ${handoffWindow === null ? "limit not set (dp bmo set --handoff-window N)" : `${fmt(handoffWindow)} tokens (${WINDOW_SOURCE_WORDS.typed})`}, for a prompt written for your own agent`,
        );
      if (keepAlive !== undefined) console.log(`  keep-alive:  ${keepAlive} s${s.provider === "ollama" ? "" : " (only used with Ollama)"}`);
      if (runtime) {
        console.log(`  runtime:     ${terminalLine(runtime.reason)}`);
        console.log(`  reported window:  ${runtime.window === null ? "not reported" : `${fmt(runtime.window)} tokens`}`);
        console.log(`  GPU share:   ${runtime.gpuPercent === null ? "not reported" : `about ${runtime.gpuPercent}% (as reported by Ollama; it can be too low)`}`);
      }
      if (r.route === "handoff") console.log("Ready through your own agent or chat app: dP writes the prompt to a file and reads the answer back.");
      else if (r.route === "command") console.log("Ready through your own agent program: dP runs the command above and reads its answer.");
      else if (can.ok && runtime?.unusable) console.log(terminalLine(`A run is not possible now: ${runtime.reason}`));
      else console.log(can.ok ? "A run is possible." : `A run is not possible: ${can.reason}`);
    });

  bmo
    .command("set")
    .description("Change the BMO settings (written to <path>/.dp/bmo.json, mode 0600, outside git). Only the options given change.")
    .argument("[path]", "Project (or hub) folder holding .dp/bmo.json.", ".")
    .option("--enabled", "Use an LLM: turn LLM use on (the default).")
    .option("--disabled", "Turn LLM use off: no prompt is built or sent and no handoff file is written (dp scan --prompt and dp bmo eval --preview/--yes-send are refused); BMO's commands still work.")
    .addOption(
      new Option("--backend <backend>", "handoff: dP calls no model. direct: dP sends the prompt to the provider below. command: dP runs your own agent program (--command-arg).").choices([
        ...BACKENDS,
      ]),
    )
    .addOption(
      new Option(
        "--provider <provider>",
        "Which service a direct run goes to. claude-code: the claude program on this computer, with your own sign-in (a Claude plan) and no key; it also sets --backend direct, and naming it is your OK on this computer for this folder. openai-compatible: a server of your own that speaks the OpenAI chat API (needs --endpoint and --model).",
      ).choices([...PROVIDERS]),
    )
    .option("--model <name>", "The model to ask (Ollama and openai-compatible need one; the cloud providers have a default).")
    .option(
      "--endpoint <url>",
      "Another address for the provider (Ollama: any; the cloud providers, and an openai-compatible server that is not this computer, also need --allow-custom-endpoint). Not http unless this computer.",
    )
    .option("--clear-endpoint", "Go back to the provider's own address.")
    .option("--allow-custom-endpoint", "Let the Claude API or the OpenAI API be reached at --endpoint (a gateway of your own), or an openai-compatible server that is not this computer.")
    .option("--credential <name>", "The stored credential to use (dp credentials add, or the credentials page, adds them). An openai-compatible server gets a key only when one is named.")
    .option("--budget <tokens>", "Most tokens of repository text one run reads.")
    .option(
      "--context-window <tokens>",
      "The context window of the model or route these settings use (after this command's other changes): the most it can read and write in one request. Kept per model. For Ollama it is also the most dP asks for.",
    )
    .option("--clear-context-window", "Remove the context window typed for that model or route.")
    .option(
      "--handoff-window <tokens>",
      "The context window of your own agent or chat app, for a prompt dP writes to a file for it (dp scan --prompt, the Import page, a handoff from the BMO sheet) while the backend is another one.",
    )
    .option("--clear-handoff-window", "Remove the context window typed for your own agent or chat app.")
    .option("--keep-alive <seconds>", "Ollama: how long the model stays loaded after a run (0: unloaded at once; at most 86400).")
    .option("--clear-keep-alive", "Do not send a keep-alive: Ollama's own setting counts.")
    .option(
      "--command-arg <arg>",
      "The command backend: one argument of the program dP runs, the program first (give it once per argument, in order; replaces the whole list). No shell: each is passed as it is. Anyone who can change BMO settings can make dP run this program on the machine dP runs on.",
      (v: string, prev: string[] = []) => [...prev, v],
    )
    .option("--command-timeout <seconds>", "The command backend: most seconds one run may take (5 to 1800; default the run timeout).")
    .option("--clear-command", "Remove the command (not with --backend command).")
    .option(
      "--accept-command",
      "Accept the command in the settings on this machine for this folder (print it with dp bmo status first): dP runs a command only once it was accepted here, so one a cloned or copied folder brings never runs by itself. Give it alone.",
    )
    .action(
      async (
        dir: string,
        o: {
          enabled?: boolean;
          disabled?: boolean;
          backend?: string;
          provider?: string;
          model?: string;
          endpoint?: string;
          clearEndpoint?: boolean;
          allowCustomEndpoint?: boolean;
          credential?: string;
          budget?: string;
          contextWindow?: string;
          clearContextWindow?: boolean;
          handoffWindow?: string;
          clearHandoffWindow?: boolean;
          keepAlive?: string;
          clearKeepAlive?: boolean;
          commandArg?: string[];
          commandTimeout?: string;
          clearCommand?: boolean;
          acceptCommand?: boolean;
        },
      ) => {
        if (o.acceptCommand) {
          if (Object.entries(o).some(([k, v]) => k !== "acceptCommand" && v !== undefined)) {
            console.error("Give --accept-command alone: it accepts the command dp bmo status shows, as it is.");
            process.exit(1);
          }
          const root = path.resolve(dir);
          const s = settingsOf(root);
          const cmd = commandOf(s);
          if (!cmd) {
            console.error("No command is set in the BMO settings (dp bmo set --command-arg sets one).");
            process.exit(1);
          }
          try {
            acceptCommand(root, s);
          } catch (e) {
            if (e instanceof ModelError) {
              console.error(e.message);
              process.exit(1);
            }
            throw e;
          }
          console.log(`Accepted on this machine for ${fs.realpathSync(root)}:`);
          console.log(`  command:     ${cmd.argv.map(shellWord).join(" ")}`);
          console.log(`  timeout:     ${cmd.timeoutSeconds} s`);
          console.log("dP runs this program with BMO's prompt on its standard input (no shell) when the backend is command. A copy of this folder at another path needs its own accept.");
          return;
        }
        if (o.enabled && o.disabled) {
          console.error("Give --enabled or --disabled, not both.");
          process.exit(1);
        }
        if (o.endpoint && o.clearEndpoint) {
          console.error("Give --endpoint or --clear-endpoint, not both.");
          process.exit(1);
        }
        if (o.contextWindow !== undefined && o.clearContextWindow) {
          console.error("Give --context-window or --clear-context-window, not both.");
          process.exit(1);
        }
        if (o.handoffWindow !== undefined && o.clearHandoffWindow) {
          console.error("Give --handoff-window or --clear-handoff-window, not both.");
          process.exit(1);
        }
        if (o.keepAlive !== undefined && o.clearKeepAlive) {
          console.error("Give --keep-alive or --clear-keep-alive, not both.");
          process.exit(1);
        }
        const tokensOf = (flag: string, v: string | undefined): number | undefined => {
          if (v === undefined) return undefined;
          const n = /^\d+$/.test(v) ? Number(v) : NaN;
          if (n >= WINDOW_LIMITS.min && n <= WINDOW_LIMITS.max) return n;
          console.error(`${flag}: a whole number of tokens from ${fmt(WINDOW_LIMITS.min)} to ${fmt(WINDOW_LIMITS.max)}.`);
          process.exit(1);
        };
        const typed = tokensOf("--context-window", o.contextWindow);
        const typedHandoff = tokensOf("--handoff-window", o.handoffWindow);
        if (o.clearCommand && (o.commandArg || o.commandTimeout !== undefined)) {
          console.error("Give --command-arg / --command-timeout or --clear-command, not both.");
          process.exit(1);
        }
        const root = path.resolve(dir);
        // Who may run BMO is `bmo.run` in each role now: an old file's `allowedRoles` is moved into the roles first. A move that
        // could not finish for every project leaves the old fields in the file, and writeSettings keeps them as they are.
        try {
          migrateAllowedRoles(root, servedProjects(root));
        } catch (e) {
          if (!(e instanceof HubError)) throw e;
          console.error(e.message);
          process.exit(1);
        }
        const before = settingsOf(root);
        const next: Record<string, unknown> = { ...before };
        for (const k of LEGACY_KEYS) delete next[k]; // never sent: writeSettings keeps the file's own
        if (o.enabled) next.enabled = true;
        if (o.disabled) next.enabled = false;
        if (o.backend) next.backend = o.backend;
        // An address and a named key belong to the provider they were given for: a key of one provider must never go to the
        // address of another, and one named for another provider would stop every run.
        const changed = !!o.provider && !!before.provider && o.provider !== before.provider;
        const dropped = changed && !o.endpoint ? before.endpoint : undefined;
        const droppedKey = changed && !o.credential ? before.credential : undefined;
        if (changed) {
          delete next.endpoint;
          delete next.allowCustomEndpoint;
          delete next.credential;
        }
        if (o.provider) next.provider = o.provider;
        // Claude Code is nothing but a direct run, and it does not have the models of the others.
        const toClaude = o.provider === "claude-code";
        if (toClaude && !o.backend) next.backend = "direct";
        const droppedModel = toClaude && changed && !o.model && before.model && !before.model.startsWith("claude-") ? before.model : undefined;
        if (droppedModel) delete next.model;
        if (o.model) next.model = o.model;
        if (o.endpoint) next.endpoint = o.endpoint;
        if (o.clearEndpoint) delete next.endpoint;
        if (o.allowCustomEndpoint) next.allowCustomEndpoint = true;
        if (o.credential) next.credential = o.credential;
        if (o.budget !== undefined) next.passBudgetTokens = /^\d+$/.test(o.budget) ? Number(o.budget) : o.budget;
        if (o.keepAlive !== undefined) next.keepAliveSeconds = /^\d+$/.test(o.keepAlive) ? Number(o.keepAlive) : o.keepAlive;
        if (o.clearKeepAlive) delete next.keepAliveSeconds;
        // The command is only ever what is typed here, argument by argument; writeSettings checks it strictly.
        const prevCommand = next.command as { argv: string[]; timeoutSeconds?: number } | undefined;
        if (o.clearCommand) delete next.command;
        else if (o.commandArg || o.commandTimeout !== undefined) {
          if (!o.commandArg && !prevCommand) {
            console.error("--command-timeout needs a command: give --command-arg too.");
            process.exit(1);
          }
          const timeout = o.commandTimeout === undefined ? prevCommand?.timeoutSeconds : /^\d+$/.test(o.commandTimeout) ? Number(o.commandTimeout) : o.commandTimeout;
          next.command = { argv: o.commandArg ?? prevCommand!.argv, ...(timeout !== undefined ? { timeoutSeconds: timeout } : {}) };
        }
        // Last, so that the window goes to the model or route the settings have after every other change. Settings that do not
        // parse are left to writeSettings, which says why.
        const windowNotes: string[] = [];
        const setsWindow = typed !== undefined || !!o.clearContextWindow;
        const setsHandoff = typedHandoff !== undefined || !!o.clearHandoffWindow;
        const after = setsWindow || setsHandoff ? parseSettings(next).settings : null;
        if (after) {
          const windows = { ...after.contextWindows };
          const put = (key: string, tokens: number | undefined): void => {
            const whose = key === HANDOFF_KEY ? "your own agent or chat app (handoff)" : key.startsWith("command/") ? "the command" : key;
            if (tokens !== undefined) {
              windows[key] = tokens;
              windowNotes.push(`Context window of ${whose}: ${fmt(tokens)} tokens.`);
            } else {
              windowNotes.push(Object.hasOwn(windows, key) ? `Removed the context window typed for ${whose}.` : `No context window was typed for ${whose}.`);
              delete windows[key];
            }
          };
          const key = windowKey(windowTarget(after));
          if (setsWindow && setsHandoff && key === HANDOFF_KEY) {
            console.error("The backend is handoff, so both options are about your own agent or chat app: give one of them.");
            process.exit(1);
          }
          if (setsWindow && key === null) {
            console.error("No model is chosen, so there is nothing to keep a context window for: give --provider and --model too, or set them first.");
            process.exit(1);
          }
          if (setsWindow) put(key!, typed);
          if (setsHandoff) put(HANDOFF_KEY, typedHandoff);
          if (Object.keys(windows).length) next.contextWindows = windows;
          else delete next.contextWindows;
        }
        let saved: BmoSettings;
        try {
          const wanted = parseSettings(next).settings;
          const missing = toClaude && !findClaude(root) ? CLAUDE_NOT_FOUND : wanted ? claudeMissing(root, before, wanted) : null;
          if (missing) throw new ModelError(missing);
          saved = writeSettings(root, next);
          // A command typed here (--command-arg), or one changed around a command accepted here, is accepted on this machine;
          // the same arguments as a command in the file that nobody accepted here are not (dp bmo set --accept-command does that).
          if (!saved.command) forgetCommand(root);
          else if (savingAccepts(root, before, saved, !!o.commandArg)) acceptCommand(root, saved);
          noteClaude(root, before, saved, { named: toClaude });
        } catch (e) {
          if (e instanceof ModelError) {
            console.error(e.message);
            process.exit(1);
          }
          throw e;
        }
        console.log(`Wrote ${path.join(root, ".dp", "bmo.json")}.`);
        if (dropped) console.log(`The address ${terminalLine(dropped)} was for ${before.provider} and is removed (give --endpoint to set one).`);
        if (droppedKey) console.log(`The credential ${terminalLine(droppedKey)} was named for ${before.provider} and is no longer (give --credential to name one). It stays in the store.`);
        if (droppedModel) console.log(`The model ${terminalLine(droppedModel)} was for ${before.provider} and is removed (give --model to name one).`);
        for (const note of windowNotes) console.log(note);
        if (toClaude && choosesClaude(saved)) {
          const look = await lookAtClaude(root);
          console.log(`Claude Code: ${terminalLine(look.reason)}`);
          if (look.program) console.log(`  program:     ${terminalLine(look.program)}${look.version ? ` (${look.version})` : ""}`);
          console.log(`Each prompt goes to ${CLAUDE_GOES} ${CLAUDE_ADDS}`);
        } else if (claudeAcceptance(root, saved)?.accepted === false) console.error(CLAUDE_NOT_ACCEPTED);
        const acceptance = commandAcceptance(root, saved);
        if (acceptance && !acceptance.accepted) console.error(`${NOT_ACCEPTED} (dp bmo status shows the command.)`);
      },
    );

  bmo
    .command("run")
    .description(
      `Run one BMO task: ${TASK_IDS.join(", ")}. Prints what would be sent (where, which files, how large) and sends no prompt without --yes-send (Ollama is asked for the model's context window when none is typed: only the model's name goes out). With the backend handoff, --yes-send writes the prompt to ${BMO_HANDOFF_FOLDER}/ for your own agent or chat app (the prompt of an import task comes from the Import page of the app; dp scan --prompt writes that of a level) and --read-result checks the answer it wrote. With the backend command, --yes-send runs your own agent program (dp bmo status shows it) with the prompt on its standard input. A review (antipattern-review, check-decisions, propose-ratings) is about one part of the design: --element, --diagram or --relationship (propose-ratings: --element). A talk is one round about one part of the main model (--element; without it dP lists the parts it plans a round for): what BMO sees in it, and what it asks you. A text answer goes to standard output and is not stored; a review prints one row for each thing asked, with dP's own word beside it. An import file or a decision goes into a draft. Everything else is printed to standard error.`,
    )
    .argument("<task>", "The task.")
    .argument("[path]", "Project folder containing architecture/.", ".")
    .addOption(new Option("--level <level>", "import-level: the level.").choices(["c1", "c2", "c3"]))
    .option("--container <id>", "import-level at c3: the container's ID.")
    .option("--diagram <key>", "explain, challenge, antipattern-review, check-decisions: the diagram key (for example context-internet-banking-system).")
    .option("--element <id>", "explain, propose-key-code, resolve-imports, digest-summary, antipattern-review, check-decisions, propose-ratings, talk: an element ID.")
    .option("--relationship <id>", "explain, antipattern-review, check-decisions: a relationship ID.")
    .option("--lens <name>", "explain: the lens whose sections are sent (default architect).")
    .option("--draft <id>", "decision-from-draft and draft-summary: the draft. With any task but talk, its model is read instead of the main model.")
    .option(
      "--entries <list>",
      "antipattern-review: what to look for, comma separated: list:<key> (dP's own list) and note:<slug> (a reference note of the project). Left out: the notes marked \"Pre-selected for review\", or dP's own list when there is none.",
    )
    .option("--decisions <list>", "check-decisions: decision numbers, comma separated. Left out: the accepted decisions about that part or about the whole model.")
    .option("--text-file <file>", "describe-to-model: a file with the description (at most 60 KB).")
    .option("--question <text>", "ask, help: the question (ask: --element and --relationship name the objects it refers to).")
    .option("--code-root <folder>", "Folder holding the source code (default: the one its hub names, else the project folder).")
    .option("--show-prompt", "Also print the whole prompt (system and user text).")
    .option(
      "--yes-send",
      "Send the prompt shown (backend handoff: write it for your own agent or chat app; backend command: run the program shown with it). Without it nothing is sent or written and the exit code is 1.",
    )
    .option("--read-result", `Backend handoff: check the answer in ${BMO_HANDOFF_FOLDER}/result.json, written for the prompt these same options build, and print it as a direct run would.`)
    .addOption(asOption("the prompt"))
    .action((task: string, dir: string, o: AskOptions) => askBmo(openProject(dir, o.codeRoot), dir, task, o));

  bmo
    .command("eval")
    .description(
      "Evaluate BMO on fixed cases (demo/bmo-eval/) over a temporary copy of the demo model: scored on cites, expected facts and unknowns, forbidden refs and complete replies, never on wording. " +
        "--canned scores the shipped answers (no settings, no network; works with LLM use off). With the configured backend: --preview writes every prompt and one combined hash to <path>/.dp/bmo/eval/preview/; " +
        "--yes-send HASH sends exactly those (a handoff backend reads each case's result.json there instead); both are refused while LLM use is off in the BMO settings. Without a mode nothing is written or sent and the exit code is 1. " +
        "A prompt over the model's context window is not sent. A send stops when BMO cannot run, or when the backend fails twice in a row (no answer in time, not reachable); one failure, or an answer that cannot be read, does not stop it. " +
        "The Markdown summary goes to standard output; reports to <path>/.dp/bmo/eval/. Exit code: 0 done, 1 refused (also when a case ended in a backend error, was not run or was over the context window).",
    )
    .argument("[path]", "Folder holding .dp/ (BMO settings, credentials, output). It need not hold a model: the evaluation never reads one.", ".")
    .addOption(new Option("--task <task>", "Only the cases of this task.").choices([...TASK_IDS]))
    .option("--case <id>", "Only this case: <task>/<id>, or an id unique across tasks.")
    .option(
      "--preview",
      "Build every prompt and write them, with the combined hash, to <path>/.dp/bmo/eval/preview/. Sends no prompt; Ollama is asked for the model's context window when none is typed.",
    )
    .option("--yes-send <hash>", "Send exactly the prompts of the preview whose combined hash this is (all 40 hex digits; the same --task and --case).")
    .option("--canned", "Score the canned answers that ship with the cases. Needs no settings and no network; writes no report.")
    .option("--label <text>", "Name the model or agent that answered, in the report (not part of the hash).")
    .option("--json", "Print the report as JSON instead of the Markdown summary.")
    .action(async (dir: string, o: { task?: string; case?: string; preview?: boolean; yesSend?: string; canned?: boolean; label?: string; json?: boolean }) => {
      const err = (m: string) => console.error(m);
      // The temporary copy of the demo model is removed before any exit (process.exit skips `finally`).
      let fx: EvalFixture | null = null;
      const die = (m: string): never => {
        err(m);
        fx?.dispose();
        process.exit(BMO_EVAL_EXIT.refused);
      };
      /** After the report is printed: let standard output drain, then exit 1. */
      const refuse = (m: string) => {
        err(m);
        process.exitCode = BMO_EVAL_EXIT.refused;
      };
      const modes = [o.preview, o.yesSend !== undefined, o.canned].filter(Boolean).length;
      if (modes > 1) die("Give one of --preview, --yes-send and --canned.");
      let cases;
      try {
        cases = loadCases(CASES_DIR, { ...(o.task ? { task: o.task } : {}), ...(o.case ? { case: o.case } : {}) });
      } catch (e) {
        if (e instanceof EvalError) die(e.message);
        throw e;
      }
      const root = path.resolve(dir);
      const dpDir = path.join(root, ".dp");
      const print = (r: Parameters<typeof reportJson>[0]) => process.stdout.write(o.json ? reportJson(r) : terminalSafe(reportMarkdown(r)));
      const progress = (row: CaseScore) => err(`  ${row.case} (${row.answer}): ${row.reply}${row.full ? ", full" : ""}`);

      if (o.canned) {
        fx = makeFixture();
        try {
          const dest = { provider: "canned", model: null, host: null };
          const { built, problems } = await buildCases(fx, cases, dest);
          if (problems.length) die(`Some cases cannot be used:\n${problems.map((p) => `- ${p}`).join("\n")}`);
          const report = await runEval({ fx, built, dest, label: o.label ?? null, answers: (b) => b.c.canned, backendFor: (b, kind) => cannedBackend(CASES_DIR, b, kind === "model" ? "good" : kind) });
          print(report);
          const wrong = report.rows.flatMap((row) => {
            const why = row.answer === "model" ? null : cannedVerdict(row.answer, row);
            return why ? [`- ${row.case} (${row.answer}): ${why}`] : [];
          });
          if (wrong.length) return refuse(`The scorer did not find what ${wrong.length === 1 ? "one canned answer is" : `${wrong.length} canned answers are`} made to show:\n${wrong.join("\n")}`);
          err(`Every canned answer scored as its kind says (${report.rows.length} answer${report.rows.length === 1 ? "" : "s"}, ${built.length} case${built.length === 1 ? "" : "s"}).`);
        } finally {
          fx.dispose();
          fx = null;
        }
        return;
      }

      let settings: BmoSettings;
      try {
        settings = readSettings(root);
      } catch (e) {
        if (e instanceof ModelError) die(e.message);
        throw e;
      }
      if (!settings.enabled) die(`${LLM_OFF} --preview and --yes-send build prompts for an LLM (dp bmo set --enabled turns LLM use on; --canned still works).`);
      const handoff = settings.backend === "handoff";
      const creds = credentialStore(root);
      if (settings.backend === "command") die("dp bmo eval does not run the command backend: use --canned, or the backend handoff or direct for --preview and --yes-send.");
      if (!handoff) {
        const can = canRun(settings, creds, root);
        if (!can.ok) die(`BMO cannot run: ${can.reason} (dp bmo status shows the settings; dp bmo set changes them).`);
      }
      // A handoff calls no provider: its destination is the handoff alone, as `destinationOf` gives for the handoff backend.
      const dest = handoff ? { provider: "handoff", model: null, host: null } : destinationOf(settings, null);
      // The model's context window (Wave 14a): a case over it is refused before it is sent, and the hashes cover it.
      const reported = await reportedWindow(settings);
      fx = makeFixture();
      try {
        const { built, problems } = await buildCases(fx, cases, dest, undefined, { settings, reported });
        if (problems.length) die(`Some cases cannot be used:\n${problems.map((p) => `- ${p}`).join("\n")}`);
        const combined = combinedHash(built);
        const tokens = built.reduce((n, b) => n + b.prompt.estTokens, 0);
        const cost = estimateCost(settings, tokens);
        err(`BMO evaluation: ${built.length} case${built.length === 1 ? "" : "s"}, prompts built with a budget of ${EVAL_BUDGET_TOKENS} tokens.`);
        for (const b of built) err(`  ${b.c.key}  ${b.prompt.template}  about ${b.prompt.estTokens} tokens, ${b.prompt.attachments.length} file${b.prompt.attachments.length === 1 ? "" : "s"}`);
        err(`Estimated input: about ${tokens} tokens in all${cost ? `, about ${cost.input.toFixed(4)} in the price's currency (input only)` : ""}.`);
        err(handoff ? "Destination: handoff (dP calls no model: your own agent answers each case's prompt.md)." : `Destination: ${sentTo(dest)}`);
        err(`Combined hash: ${combined}`);
        const over = built.filter((b) => sizeRefusal(b.plan.task, b.prompt.estTokens, b.plan.context)).length;
        const filters = `${o.task ? ` --task ${shellWord(o.task)}` : ""}${o.case ? ` --case ${shellWord(o.case)}` : ""}`;
        /** Nothing is written or read through a link under .dp/bmo/eval/ (a refusal exits 1 before anything is written or sent). */
        const guarded = <T>(fn: () => T): T => {
          try {
            return fn();
          } catch (e) {
            if (e instanceof EvalError) die(`Nothing was written or sent: ${e.message}`);
            throw e;
          }
        };
        if (o.preview) {
          guarded(() => {
            evalFolder(dpDir, ["preview"]);
            for (const b of built) evalFolder(dpDir, ["preview", b.c.task, b.c.id]);
          });
          ensureGitignored(root);
          const where = guarded(() => writePreview(dpDir, built, dest, combined, { ...(o.task ? { task: o.task } : {}), ...(o.case ? { case: o.case } : {}) }));
          err(`Wrote the prompts to ${where}.`);
          if (handoff) err(`Give each case's prompt.md to your agent; it writes result.json next to it.`);
          if (over) err(overWindow(over, ["will not be sent", "will not be sent"]));
          err(`Send with: dp bmo eval${filters} --yes-send ${combined}${dir === "." ? "" : ` ${shellWord(dir)}`}`);
          return;
        }
        if (o.yesSend === undefined) die(`Nothing was sent and nothing was written. Run with --preview to write the prompts, then --yes-send ${combined} to send exactly these.`);
        if (o.yesSend !== combined)
          die("Nothing was sent: the hash is not the combined hash of these prompts (the cases, the filters, the settings or dP changed since the preview). Run --preview again.");
        // The report folder, and for a handoff each case folder it reads, before anything is sent.
        guarded(() => {
          evalFolder(dpDir);
          if (handoff) for (const b of built) evalFolder(dpDir, ["preview", b.c.task, b.c.id]);
        });
        ensureGitignored(root);
        let input = 0;
        let output = 0;
        const report = await runEval({
          fx,
          built,
          dest,
          label: o.label ?? null,
          combined,
          backendFor: handoff
            ? (b: BuiltCase) => handoffBackendAt(path.join(previewDir(dpDir), b.c.task, b.c.id), previewFolderLabel(b.c.key))
            : (() => {
                const backend = directBackend(settings, creds, { root });
                return () => backend;
              })(),
          ...(handoff ? {} : { log: { dpDir, settings, who: gitUserName(root) ?? null, combined }, stopOnBackendError: true }),
          onCase: (row, usage) => {
            progress(row);
            input += usage?.inputTokens ?? 0;
            output += usage?.outputTokens ?? 0;
          },
        });
        const file = guarded(() => writeReport(dpDir, report));
        print(report);
        err(`Report: ${file}`);
        if (!handoff) {
          const used = estimateCost(settings, { inputTokens: input, outputTokens: output });
          err(`Used ${input} input and ${output} output tokens${used ? `, about ${used.total.toFixed(4)} in the price's currency` : ""}.`);
        }
        // A run that ended early, or with a backend error, is never a success.
        const failed = report.rows.filter((r) => r.reply === "error").length;
        const notRun = report.rows.filter((r) => r.reply === "not-run").length;
        const tooLarge = report.rows.filter((r) => r.reply === "too-large" && !r.sent).length;
        const notRead = report.rows.filter((r) => r.reply === "too-large" && r.sent).length;
        const why = [
          ...(report.stopped
            ? [`The run stopped at ${report.stopped.case}: ${report.stopped.kind === "off" ? "BMO cannot run" : "the backend failed twice in a row"} (${terminalLine(report.stopped.error)})`]
            : []),
          ...(failed ? [`${failed} case${failed === 1 ? "" : "s"} ended in a backend error`] : []),
          ...(notRun ? [`${notRun} case${notRun === 1 ? " was" : "s were"} not run`] : []),
        ];
        const said = [
          ...(why.length ? [`${why.join(". ")}.`] : []),
          ...(tooLarge ? [overWindow(tooLarge, ["was not sent", "were not sent"])] : []),
          ...(notRead ? [`The model's server refused ${notRead === 1 ? "1 prompt as too long, or read only part of it" : `${notRead} prompts as too long, or read only part of them`}.`] : []),
        ];
        if (said.length) refuse(said.join(" "));
      } finally {
        fx?.dispose();
        fx = null;
      }
    });
}

/** `dp users ...`: the users file for sign-in. */
function usersCommands(p: Command): void {
  const users = p.command("users").description("Manage who can sign in (the users file, <path>/.dp/users.json). Sign-in is off while the file does not exist.");
  const fileOpt = () => new Option("--users <file>", "Users file (default: <path>/.dp/users.json).");
  const fileOf = (dir: string, o: { users?: string }) => path.resolve(o.users ?? usersPath(dir));
  /** Run a users command: UsersError is printed and exits with 1. */
  const run = (fn: () => void) => {
    try {
      fn();
    } catch (e) {
      if (e instanceof UsersError) {
        console.error(e.message);
        process.exit(1);
      }
      throw e;
    }
  };
  const stdinPassword = (o: { passwordStdin?: boolean }): string | null => {
    if (!o.passwordStdin) return null;
    const line = fs.readFileSync(0, "utf-8").split(/\r?\n/)[0] ?? "";
    if (!line) throw new UsersError("No password on standard input.");
    return line;
  };
  const table = (rows: string[][]) => {
    const w = rows[0]!.map((_, i) => Math.max(...rows.map((r) => r[i]!.length)));
    for (const r of rows)
      console.log(
        "  " +
          r
            .map((x, i) => x.padEnd(w[i]!))
            .join("  ")
            .trimEnd(),
      );
  };
  const printPasswords = (made: NewPassword[]) => {
    table([["name", "role", "password"], ...made.map((m) => [m.name, m.role, m.password])]);
    console.log(made.length === 1 ? "The password is shown only this once." : "The passwords are shown only this once.");
  };
  /** After the default users file is created: keep it out of git. */
  const afterCreate = (dir: string, o: { users?: string }) => {
    if (!o.users) {
      const done = ensureGitignored(dir);
      if (done === "added") console.log("Added .dp/ to .gitignore.");
      if (done === "created") console.log("Created .gitignore with .dp/.");
    }
  };
  const reminder = (file: string) => console.log(`Reminder: never commit ${file}: it holds the password hashes.`);
  /** The IDs of the projects made with "Only people I add" (hub.json). */
  const onlyAddedIds = (scopes: readonly RoleScope[]): string[] => scopes.filter((s) => s.onlyPeopleIAdd && s.id !== null).map((s) => s.id!);
  /** The roles each project of the folder uses (a hub's projects, or the folder itself), for the last-manager guard. */
  const scopesOf = (dir: string): RoleScope[] => {
    try {
      return projectScopes(servedProjects(dir));
    } catch (e) {
      if (e instanceof HubError) throw new UsersError(e.message);
      throw e;
    }
  };

  users
    .command("init")
    .description("Create the users file with the users architect, engineer and viewer, each with a random password.")
    .argument("[path]", "Project folder.", ".")
    .addOption(fileOpt())
    .action((dir: string, o: { users?: string }) =>
      run(() => {
        const file = fileOf(dir, o);
        const made = initUsers(file, undefined, scopesOf(dir));
        console.log(`Created ${file} with ${made.length} users. Sign-in is on from the next request.`);
        printPasswords(made);
        afterCreate(dir, o);
        reminder(file);
      }),
    );

  users
    .command("add")
    .description("Add a user with a random password (or one read from standard input).")
    .argument("<name>", "User name: 1 to 40 letters, digits, dots, dashes or underscores.")
    .argument("[path]", "Project folder.", ".")
    .addOption(new Option("--role <role>", "A role id the project defines (in a hub: any of its projects): architect, engineer, viewer or one of its own.").makeOptionMandatory())
    .option("--password-stdin", "Read the password from the first line of standard input instead of generating one.")
    .addOption(fileOpt())
    .action((name: string, dir: string, o: { role: string; passwordStdin?: boolean; users?: string }) =>
      run(() => {
        const file = fileOf(dir, o);
        const existed = fs.existsSync(file);
        const scopes = scopesOf(dir);
        const made = addUser(file, name, o.role, stdinPassword(o), undefined, scopes);
        console.log(`Added ${made.name} (${made.role}) to ${file}.`);
        const closed = onlyAddedIds(scopes);
        if (closed.length) console.log(`No access to ${closed.join(", ")}: only the people given a role there have access. Give one with \`dp users role ${made.name} <role> --project <id>\`.`);
        if (!o.passwordStdin) printPasswords([made]);
        if (!existed) afterCreate(dir, o);
        reminder(file);
      }),
    );

  users
    .command("passwd")
    .description("Set a new password for a user (random, or read from standard input). Signs that user out.")
    .argument("<name>", "User name.")
    .argument("[path]", "Project folder.", ".")
    .option("--password-stdin", "Read the password from the first line of standard input instead of generating one.")
    .addOption(fileOpt())
    .action((name: string, dir: string, o: { passwordStdin?: boolean; users?: string }) =>
      run(() => {
        const made = setPassword(fileOf(dir, o), name, stdinPassword(o));
        console.log(`New password set for ${made.name}.`);
        if (!o.passwordStdin) printPasswords([made]);
      }),
    );

  users
    .command("remove")
    .description("Remove a user (not the last one who can manage a project or the hub) and their stored BMO conversations. Signs that user out.")
    .argument("<name>", "User name.")
    .argument("[path]", "Project folder.", ".")
    .addOption(fileOpt())
    .action((name: string, dir: string, o: { users?: string }) =>
      run(() => {
        const file = fileOf(dir, o);
        const gone = removeUser(file, name, scopesOf(dir));
        console.log(`Removed ${gone.name} (${gone.role}).`);
        const places = servedProjects(dir).map((p) => ({ name: p.id ?? p.root, root: p.root }));
        const { failed, elsewhere } = removeConversationsOfPerson(places, gone, file, fs.existsSync(path.join(path.resolve(dir), HUB_FILE)));
        // A users file of its own can serve projects this command does not know of.
        if (o.users) console.log(`Their stored BMO conversations were removed in: ${places.map((p) => p.root).join(", ")}. For another project with this users file, give its folder as [path].`);
        if (elsewhere) console.log(elsewhere);
        for (const why of failed) console.error(why);
      }),
    );

  users
    .command("role")
    .description("Set a user's role everywhere, or (with --project, in a hub) in one project; role \"default\" with --project removes that project's own role.")
    .argument("<name>", "User name.")
    .argument("<role>", "A role id the project defines (architect, engineer, viewer or one of its own); with --project also none (no access: the project is hidden) or default.")
    .argument("[path]", "Project or hub folder.", ".")
    .option("--project <id>", "A hub project's ID: the role applies there only.")
    .addOption(fileOpt())
    .action((name: string, role: string, dir: string, o: { project?: string; users?: string }) =>
      run(() => {
        const scopes = scopesOf(dir);
        const u = setRole(fileOf(dir, o), name, role, o.project ?? null, scopes);
        if (!o.project) console.log(`${u.name} is now ${u.role}. They are signed out.`);
        else {
          const own = u.projects?.[o.project];
          const closed = onlyAddedIds(scopes).includes(o.project);
          console.log(
            `${u.name} is ${own ?? (closed ? `${NO_ACCESS} (no role of their own, and only the people given a role there have access)` : `${u.role} (their role everywhere)`)} in ${o.project}.`,
          );
        }
      }),
    );

  users
    .command("hub")
    .description("Set the hub permissions a user holds directly (hub.admin, credentials, bmo.settings), unless that leaves the hub without hub.admin.")
    .argument("<name>", "User name.")
    .argument("[path]", "Project or hub folder.", ".")
    .requiredOption("--set <permissions>", `Comma-separated hub permissions (${HUB_PERMISSIONS.join(", ")}), or none.`)
    .addOption(fileOpt())
    .action((name: string, dir: string, o: { set: string; users?: string }) =>
      run(() => {
        const list =
          o.set.trim() === "none"
            ? []
            : o.set
                .split(",")
                .map((x) => x.trim())
                .filter(Boolean);
        const u = changeUser(fileOf(dir, o), name, { hub: list }, scopesOf(dir));
        console.log(`${u.name} holds ${u.hub?.length ? u.hub.join(", ") : "no hub permissions"}.`);
      }),
    );

  users
    .command("list")
    .description("List the users and their roles.")
    .argument("[path]", "Project folder.", ".")
    .addOption(fileOpt())
    .action((dir: string, o: { users?: string }) =>
      run(() => {
        const list = needUsers(fileOf(dir, o));
        // Projects made with "Only people I add": a person without a role of their own there has none.
        const closed = list.length ? onlyAddedIds(scopesOf(dir)) : [];
        if (!list.length) console.log("No users: nobody can sign in. Add one with `dp users add <name> --role architect`.");
        else if (!list.some((u) => u.projects) && !closed.length) table([["name", "role"], ...list.map((u) => [u.name, u.role])]);
        else
          table([
            ["name", "role", "in projects"],
            ...list.map((u) => [
              u.name,
              u.role,
              [...Object.entries(u.projects ?? {}), ...closed.filter((p) => !u.projects || !Object.hasOwn(u.projects, p)).map((p) => [p, `${NO_ACCESS} (only people added)`])]
                .map(([p, r]) => `${p}: ${r}`)
                .join(", "),
            ]),
          ]);
        if (closed.length) console.log(`Only the people given a role there have access to ${closed.join(", ")}.`);
      }),
    );
}

/** `dp roles ...`: the role definitions of a project and the accept step, for a server with no browser (SEC-04). */
function rolesCommands(p: Command): void {
  const roles = p.command("roles").description("The role definitions of a project (architecture/roles.json) and the accept step: a changed file grants nothing until accepted.");
  const fileOpt = () => new Option("--users <file>", "Users file, for who gains and loses what (default: <path>/.dp/users.json).");
  const projectOpt = () => new Option("--project <id>", "In a hub: only this project.");
  /** The projects of the folder (a hub's, or the folder itself), with --project applied; exits with 1 when it cannot. */
  const placesOf = (dir: string, project: string | undefined): { id: string | null; root: string; onlyPeopleIAdd?: boolean }[] => {
    let all: { id: string | null; root: string; onlyPeopleIAdd?: boolean }[];
    try {
      all = servedProjects(dir);
    } catch (e) {
      if (e instanceof HubError) {
        console.error(e.message);
        process.exit(ROLES_EXIT.refused);
      }
      throw e;
    }
    if (project === undefined) return all;
    const hit = all.filter((x) => x.id === project);
    if (!hit.length) {
      console.error(
        all.length === 1 && all[0]!.id === null ? "--project is for a hub: this folder is a single project." : `No project "${project}" here. Projects: ${all.map((x) => x.id).join(", ")}.`,
      );
      process.exit(ROLES_EXIT.refused);
    }
    return hit;
  };
  const usersOf = (dir: string, o: { users?: string }) => {
    try {
      return readUsers(path.resolve(o.users ?? usersPath(dir)));
    } catch (e) {
      if (e instanceof UsersError) {
        console.error(e.message);
        process.exit(ROLES_EXIT.refused);
      }
      throw e;
    }
  };
  /** A line about one project: "Project <id>: <text>" in a hub, the text alone (capitalised) in a single project. */
  const head = (id: string | null, text: string) => (id === null ? text[0]!.toUpperCase() + text.slice(1) : `Project ${id}: ${text}`);
  /** A role: what it may do, and for one with a "Cannot see" list what that list takes from it and which entries of it do nothing. `model`: read only then. */
  const roleLines = (r: RoleDef, model: () => Workspace | null): string[] => {
    const may = effectivePermissions(r);
    const line = `  ${r.name} (${r.id}): ${may.length ? may.join(", ") : "no permissions"}; starts in the ${r.defaultLens} lens`;
    if (!r.cannotSee.length) return [line];
    const kept = withheld(r);
    const ws = model();
    const nothing = ws && matchesNothing(ws, r.cannotSee);
    return [
      `${line}; cannot see ${r.cannotSee.join(", ")}`,
      ...(kept.length ? [`    Not given while something is on that list, although the role names ${kept.length === 1 ? "it" : "them"}: ${kept.join(", ")}.`] : []),
      ...(!nothing ? ["    Whether the entries match anything was not checked: the model cannot be read."] : nothing.length ? [`    Matches nothing in the model now: ${nothing.join(", ")}.`] : []),
    ];
  };
  /** The model of a place, read once, or null when it cannot be. */
  const modelOf = (root: string): (() => Workspace | null) => {
    let ws: Workspace | null | undefined;
    return () => {
      if (ws !== undefined) return ws;
      try {
        ws = new Project(root).workspace;
      } catch {
        ws = null;
      }
      return ws;
    };
  };

  roles
    .command("list")
    .description(
      'Show the roles in use, where they come from, a problem if any, and a change on disk that waits to be accepted. For a role with a "Cannot see" list: the list, the permissions it does not get because of it, and the entries that match nothing in the model now. People who have the repository can read every file: the list is about what dP shows, exports and sends.',
    )
    .argument("[path]", "Project or hub folder.", ".")
    .addOption(projectOpt())
    .addOption(fileOpt())
    .action((dir: string, o: { project?: string; users?: string }) => {
      const users = usersOf(dir, o);
      for (const place of placesOf(dir, o.project)) {
        const used = usedRoles(place.root);
        if (used.problem) {
          console.log(head(place.id, "the accepted roles (.dp/roles-accepted.json) cannot be used."));
          console.log(`  ${used.problem}`);
        } else {
          console.log(head(place.id, `roles in use, ${used.source === "accepted" ? "as accepted" : "the presets (nothing accepted yet)"}:`));
          const model = modelOf(place.root);
          for (const r of used.roles) for (const line of roleLines(r, model)) console.log(terminalLine(line));
        }
        const pending = pendingRoles(place.root, { users, projectId: place.id, onlyPeopleIAdd: place.onlyPeopleIAdd === true });
        if (!pending) console.log("  Nothing waits to be accepted.");
        else if (pending.problem !== null) console.log(`  architecture/roles.json changed but cannot be accepted: ${pending.problem}`);
        else {
          console.log(
            `  architecture/roles.json ${fs.existsSync(path.join(place.root, "architecture", "roles.json")) ? "differs from what is used" : "is missing: accepting goes back to the presets"}. Accepting would change:`,
          );
          for (const l of pending.diff.lines.length ? pending.diff.lines : ["(no permission changes)"]) console.log(`  - ${l}`);
          console.log(`  Accept it with \`dp roles accept${o.project ? ` --project ${o.project}` : ""}\`.`);
        }
      }
    });

  roles
    .command("accept")
    .description(
      `Accept a changed architecture/roles.json (or, with none, go back to the presets), after showing what it changes. Exit code: ${ROLES_EXIT.done} accepted or nothing to accept, ${ROLES_EXIT.refused} refused or not valid.`,
    )
    .argument("[path]", "Project or hub folder.", ".")
    .addOption(projectOpt())
    .addOption(fileOpt())
    .action((dir: string, o: { project?: string; users?: string }) => {
      const users = usersOf(dir, o);
      let failed = false;
      for (const place of placesOf(dir, o.project)) {
        const guard = { users, projectId: place.id, onlyPeopleIAdd: place.onlyPeopleIAdd === true };
        const pending = pendingRoles(place.root, guard);
        if (!pending) {
          console.log(head(place.id, "nothing to accept."));
          continue;
        }
        try {
          const diff = acceptRoles(place.root, guard, pending.hash);
          console.log(head(place.id, "accepted."));
          for (const l of diff?.lines.length ? diff.lines : ["(no permission changes)"]) console.log(`  - ${l}`);
        } catch (e) {
          if (!(e instanceof RolesError)) throw e;
          console.error(place.id === null ? e.message : `Project ${place.id}: ${e.message}`);
          failed = true;
        }
      }
      if (failed) process.exit(ROLES_EXIT.refused);
    });
}

/**
 * `dp context`, `dp find` and `dp help` (Wave 2b, COD-10): read-only but for `dp context --write`, computed, no LLM and no BMO settings needed. `dp help` replaces
 * commander's built-in `help [command]` (`dp --help` and `dp <command> --help` are unchanged; `dp help` alone prints the program help).
 */
function contextCommands(p: Command): void {
  const readCtx = (project: Project): CommandContext => ({
    workspace: project.workspace,
    decisions: project.decisions,
    comments: new CommentStore(commentsPath(project.root), { readOnly: true }).list(),
    roles: rolesFor(project.root),
    corpus: loadCorpus(),
    // The project's reference notes only: from a project folder dp cannot tell which hub (if any) lists it.
    reference: new ReferenceStore(referencePath(project.root), "project", { readOnly: true }).list(),
  });
  const budgetOf = (root: string): number => {
    try {
      return readSettings(root).passBudgetTokens;
    } catch {
      return defaultSettings().passBudgetTokens;
    }
  };
  const envOf = (project: Project, role: AsRole | null, code = diskCodeOf(project, dotsHere(project))): BmoEnv =>
    envFor(role, {
      project,
      drafts: new Drafts(project, gitUserName(project.dir)),
      disk: diskCodeOf(project),
      view: { src: project, ref: "main", code },
      authors: authorLookupFromFiles(project.root),
      noLinesExpected: noLinesIn(project.root),
    });
  // `dp context --write`. The built-in dot paths alone: the file can be committed, and the ones a project added count on this computer only (SEC-02).
  const writeContext = (dir: string, given: string | true, o: { as?: string; codeRoot?: string }): void => {
    if (!fs.existsSync(dir)) console.error(terminalLine(`There is no folder ${dir}. With --write no part of the model is named: the first word is the project folder.`));
    const project = openProject(dir, o.codeRoot);
    const file = given === true ? path.join(dir, ARCH_DIR, CONTEXT_FILE) : given;
    orRefused(CONTEXT_EXIT.refused, () => {
      const role = asRole(project.root, o.as);
      const { bytes, written } = writeContextFile(envOf(project, role, diskCodeOf(project)), role, file);
      const size = `${(bytes / 1024).toFixed(1)} KB`;
      const seen = role ? `, as the role ${role.name} sees it` : "";
      console.log(terminalLine(written ? `Wrote ${file} (${size})${seen}.` : `${file} already holds exactly this (${size})${seen}: nothing was written.`));
    });
  };
  // The lines hold the model's text, notes and comments, which anyone who may write them chose: a terminal acts on none of it.
  const print = (r: { lines: { text: string }[] }) => process.stdout.write(terminalSafe(r.lines.map((l) => l.text).join("\n")) + "\n");

  p.command("context")
    .description(
      "Print the context pack BMO would get for an object or a diagram (the model text, notes, sticky notes, decisions, comments, roles, code excerpts), without the system text. Read-only; no LLM or BMO settings needed. Same redaction and file gate as a BMO run, and like it for a role with --as. With --write it prints no pack and writes a file: the whole model as Markdown, for coding agents (dp context [path] --write [file]).",
    )
    .argument("[target]", "An element or relationship ID or exact name, or a diagram key. With --write: the project folder (default: this one).")
    .argument("[path]", "Project folder containing architecture/.", ".")
    .addOption(
      new Option(
        "--for <kind>",
        "explain: the explain pack (default). review: the challenge pack of a diagram (for an element: its own diagram, else its nearest parent's, else the landscape; for a relationship: the deepest diagram that draws its line). code: explain with code excerpts and what the digests of the code say (dp digest build). agent: for a coding agent that has the code itself: where the code is, who uses what and how, contracts, data, decisions and notes, with no code in it.",
      )
        .choices(CONTEXT_FOR)
        .default("explain"),
    )
    .option("--code", "Include the code excerpts of the object's code paths (implied by --for code).")
    .option("--json", "Print JSON (target, blocks, left out, hash) instead of Markdown.")
    .option(
      "--write [file]",
      `Write the systems, their parts and where the code of each is, who uses what and the accepted decisions to one Markdown file (default: ${ARCH_DIR}/${CONTEXT_FILE} in the project). There is no target then, and the project folder goes first: dp context ./my-project --write. A file that dP did not write, or that somebody changed since, stays as it is. Exit code: ${CONTEXT_EXIT.ok} written, or nothing to change, ${CONTEXT_EXIT.refused} refused, ${CONTEXT_EXIT.noModel} no model.`,
    )
    .addOption(asOption("the pack or the file"))
    .option("--code-root <folder>", "Folder holding the source code (default: the one its hub names, else the project folder).")
    .action(async (target: string | undefined, dir: string, o: { for: ContextFor; code?: boolean; json?: boolean; write?: string | true; as?: string; codeRoot?: string }, cmd: Command) => {
      if (o.write !== undefined) {
        const aboutPack = cmd.getOptionValueSource("for") === "cli" || o.code || o.json;
        if (aboutPack || cmd.args.length > 1) {
          const why = aboutPack ? "--for, --code and --json are about the pack of one target, and --write writes the whole model." : "--write takes no target, only the project folder.";
          console.error(`${why} Write it as: dp context [path] --write [file]. Nothing was written.`);
          process.exit(CONTEXT_EXIT.refused);
        }
        return writeContext(target ?? ".", o.write, o);
      }
      // What commander says of an argument that is missing: with --write there is none.
      if (target === undefined) return cmd.error("error: missing required argument 'target'", { code: "commander.missingArgument" });
      const project = openProject(dir, o.codeRoot);
      const env = orRefused(CONTEXT_EXIT.unknownTarget, () => envOf(project, asRole(project.root, o.as)));
      // In what the role sees, so that a hidden object is not known, like one that is not there.
      const { src } = env.view;
      const r = resolveTarget(src.workspace, target, visibilityOf(src));
      if ("none" in r) {
        console.error(`No element, relationship or diagram "${target}" (an ID, an exact name or a diagram key).`);
        process.exit(CONTEXT_EXIT.unknownTarget);
      }
      if ("ambiguous" in r) {
        console.error(`"${target}" matches more than one object. Say which, by its ID:\n${r.ambiguous.map((t) => `  ${t.id}  ${t.name} (${t.kind})`).join("\n")}`);
        process.exit(CONTEXT_EXIT.unknownTarget);
      }
      try {
        const digests = await digestsForContext(env, r.target, o.for);
        const out = contextOf(env, r.target, { for: o.for, ...(o.code ? { code: true } : {}), passBudgetTokens: budgetOf(project.root), digests });
        process.stdout.write(o.json ? JSON.stringify(out.response, null, 2) + "\n" : terminalSafe(out.markdown));
      } catch (e) {
        if (e instanceof BmoError || e instanceof ModelError || e instanceof NotFound) {
          console.error(e.message);
          process.exit(CONTEXT_EXIT.unknownTarget);
        }
        throw e;
      }
    });

  p.command("find")
    .description(
      "Search the model: names, descriptions, technologies, notes, sticky notes, decisions, comment threads, roles, the project's reference notes and dP's own docs, then the files of the code folder and the attached files, by the words in them. Ranked, the same every time. The first search reads the whole code folder, through BMO's file gate; what it learns is kept in .dp/index/ so that the next one is quick. It reads the files as they are, so it also finds what a role with a \"Cannot see\" list does not see. Exit code 1 when nothing is found. Unlike most commands, the project folder is --path (the words are positional): dp find payments api --path ./my-project.",
    )
    .argument("<words...>", "What to search for (every word after find; the project folder is --path).")
    .option("--path <folder>", "Project folder containing architecture/ (a flag here, since the words are positional).", ".")
    .option("--json", "Print JSON ({query, hits, files}) instead of lines.")
    .option("--code-root <folder>", "Folder holding the source code (default: the one its hub names, else the project folder).")
    .option("--code", "Search the code folder only (no model, notes or docs): the files that hold the name, with their lines. With --json: the code search result. Exit code 1 when no file holds it.")
    .option("--scope <id>", "With --code: only the code paths of this element.")
    .option("--limit <n>", `With --code: at most this many files (1 to ${CODE_SEARCH_LIMIT_MAX}; default 20).`)
    .action(async (words: string[], o: { path: string; json?: boolean; codeRoot?: string; code?: boolean; scope?: string; limit?: string }) => {
      const refuse = (message: string): void => {
        console.error(message);
        process.exitCode = FIND_EXIT.none;
      };
      if (!o.code) {
        if (o.scope !== undefined || o.limit !== undefined) return refuse("--scope and --limit go with --code: dp find --code <name> [--scope ID] [--limit N].");
      }
      let limit: number | undefined;
      if (o.limit !== undefined) {
        limit = /^\d{1,6}$/.test(o.limit) ? Number(o.limit) : 0;
        if (limit < 1 || limit > CODE_SEARCH_LIMIT_MAX) return refuse(`--limit must be a whole number from 1 to ${CODE_SEARCH_LIMIT_MAX}.`);
      }
      const project = openProject(o.path, o.codeRoot);
      const query = words.join(" ");
      // Through BMO's file gate and without the project's own folders; a long result drains before dp exits (exitCode).
      const folder = diskCodeOf(project, dotsHere(project));
      const code = hideFolders(folder, ownFolderTest(project, folder));
      if (o.code) {
        if (folder.off !== undefined) return void (process.exitCode = FIND_EXIT.none); // openProject said why
        let scope: { id: string; paths: string[] } | null = null;
        if (o.scope !== undefined) {
          const el = buildIndex(project.workspace).elements.get(o.scope);
          if (!el) return refuse(`No element "${o.scope}" in this model (--scope takes an element ID).`);
          scope = { id: o.scope, paths: storedCodePaths(el) };
          if (!scope.paths.length) return refuse(noCodeToSearch(el.name));
        }
        const gate = searchGate({ project, view: { code } });
        if ("problem" in gate) return refuse(`The code cannot be searched: ${gate.problem}`);
        let r: CodeSearchResult;
        try {
          r = searchCode(code, gate, query, { scope, ...(limit === undefined ? {} : { limit }) });
        } catch (e) {
          if (e instanceof ModelError) return refuse(e.message);
          throw e;
        }
        if (o.json) process.stdout.write(JSON.stringify(r, null, 2) + "\n");
        else process.stdout.write(codeBlocks(r));
        if (!r.files.length) process.exitCode = FIND_EXIT.none;
        return;
      }
      const store = new CommentStore(commentsPath(project.root), { readOnly: true });
      const sources = refSourcesOf(project, new Drafts(project, gitUserName(project.dir)), store);
      const files = await findInFiles(query, {
        place: project,
        source: code,
        gate: () => searchGate({ project, view: { code } }),
        attached: "problem" in sources ? sources : attachedFilesOf(project, sources, new AttachmentStore(attachmentsPath(project.root), { readOnly: true })),
        save: true,
        budgetMs: null,
      });
      // openProject said why there is no code; JSON says it again, since that is all a program reads.
      const { problem: _said, ...rest } = files;
      const shown = folder.off === undefined ? files : { ...rest, ...("problem" in sources ? { problem: sources.problem } : {}) };
      const result = runCommand({ cmd: "find", args: query }, { ...readCtx(project), files: shown });
      if (o.json) process.stdout.write(JSON.stringify({ query, hits: result.hits, files }, null, 2) + "\n");
      else print(result);
      if (!result.found) process.exitCode = FIND_EXIT.none;
    });

  p.command("help")
    .description(
      "Search dP's own docs (README, user guide, planned changes, the security model, the changelog, decisions, the command help and the in-app hints). Needs no project and no LLM. Exit code 1 when nothing matches. Without words: the program help; with the exact name of a command: that command's help.",
    )
    .argument("[words...]", "What to look up.")
    .option("--json", "Print JSON ({query, hits}) instead of lines.")
    .action((words: string[], o: { json?: boolean }) => {
      if (!words.length) {
        p.help();
        return;
      }
      // `dp help <command> [<subcommand>]` names a command exactly: its help, as `dp <command> --help` prints it.
      let cmd: Command | undefined = p;
      for (const w of words) cmd = cmd?.commands.find((c) => c.name() === w);
      if (cmd && cmd !== p) {
        cmd.outputHelp();
        return;
      }
      const query = words.join(" ");
      const result = runHelp({ corpus: loadCorpus() }, query);
      if (o.json) process.stdout.write(JSON.stringify({ query, hits: result.hits }, null, 2) + "\n");
      else print(result);
      if (!result.found) process.exit(FIND_EXIT.none);
    });
}

/** `dp find --code` as text: one block per file (the path, the lines that matched and how, where the name looks defined, then the lines with their numbers), then what cut or limited it. */
function codeBlocks(r: CodeSearchResult): string {
  const tier = { whole: "whole name", style: "other naming style", part: "part of a longer name" } as const;
  const out: string[] = [];
  // Paths and lines are the code's own text: printed so a terminal acts on none of it (JSON output escapes them already).
  for (const f of r.files) {
    const defs = f.lines.filter((l) => l.def).map((l) => l.line);
    const defined = defs.length ? `, looks like a definition at line ${defs.join(" and ")}` : "";
    out.push(`${terminalLine(f.path)}  (${f.hits} ${f.hits === 1 ? "line" : "lines"}, ${tier[f.match]}${defined})`);
    for (const l of f.lines) out.push(`  ${l.line}: ${terminalLine(l.text)}`);
  }
  if (!r.files.length) out.push(`No file of the code holds "${terminalLine(r.query)}".`);
  if (r.more) out.push("More files match than were given: raise --limit.");
  if (r.cut) out.push(r.cut);
  return out.join("\n") + "\n";
}

/** The code at a ref, or none when the code folder is not in that repository / has no such ref. */
function codeAt(codes: GitCodes, ref: string): CodeSource {
  try {
    return codes.at(ref);
  } catch {
    return NO_CODE;
  }
}

/** What a commit message calls the project: its ID when it is in a hub (found in the folders above it), else its folder's name. */
const projectName = (root: string): string => idInHub(root) ?? path.basename(fs.realpathSync(root));

/**
 * `dp serve <hub> --hub --accept-code-folders`: accept the code folders that hub.json names, say which, and end. It never goes on to
 * serve: in a script that starts dp, it would accept whatever hub.json names later.
 */
function acceptCode(dir: string, usersFile: string): void {
  try {
    const { lines, refused } = acceptHubCode(dir, usersFile);
    console.log(lines.length ? "Code folders that hub.json names:" : "hub.json names no code folder, so there is nothing to accept.");
    for (const line of lines) console.log(`  ${terminalLine(line)}`);
    console.log("Start dp serve again without --accept-code-folders.");
    if (refused) process.exitCode = 1;
  } catch (e) {
    if (!(e instanceof HubError || e instanceof ModelError)) throw e;
    console.error(`Nothing was accepted: ${e.message}`);
    process.exit(1);
  }
}

/** The code folder for `dp export html`, which holds no code: only so that nothing is written into it, and its path is not in the pages. */
function exportCode(dir: string): string | null {
  const { code } = codeFromHub(dir);
  return code.kind === "folder" ? code.real : null;
}

/** Say on standard error when the folder given with `--code-root` is not there: there is no code then. */
function sayNoFolder(code: CodePlace): void {
  if (codeFolderNow(code) !== null) console.error(terminalLine(`No code: There is no folder ${code.codeRoot}.`));
}

/**
 * Open the model in `dir`, or exit: 2 if there is none, 1 if it cannot be read. Without `codeRoot` (`--code-root`), a project that a hub
 * above it lists has the code folder the hub gives it, which is said on standard error. So is one that cannot be used, or is not there, and
 * there is no code then.
 * `noCode`: the command reads no code, so nothing is looked up. `warns`: the command prints why the hub's folder cannot be used itself.
 * `unreadable`: the exit code for a model that cannot be read.
 */
function openProject(dir: string, codeRoot?: string, noCode = false, warns = false, unreadable: number = CHECK_EXIT.problems): Project {
  try {
    if (codeRoot || noCode) {
      const project = new Project(dir, codeRoot ?? null);
      if (!noCode) sayNoFolder(project);
      return project;
    }
    const { code, note } = codeFromHub(dir);
    const project = new Project(dir, codeGiven(code));
    if (note && !(warns && code.kind === "off")) console.error(terminalLine(note));
    return project;
  } catch (e) {
    if (e instanceof NotFound) {
      console.error(e.message);
      process.exit(CHECK_EXIT.noModel);
    }
    console.error(`Could not read the model: ${(e as Error).message}`);
    process.exit(unreadable);
  }
}

const invokedDirectly = process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
if (invokedDirectly) {
  const p = program();
  if (process.argv.length <= 2) p.help();
  void p.parseAsync();
}
