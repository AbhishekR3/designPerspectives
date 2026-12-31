/** Scale: a generated large model (5 systems, 100 containers, 1,000 components, 5,000 lines) and a large code tree open, compute, check, edit, scan, search, index and check key code within time budgets, and so do the pages Model, Dependencies, Home, History and Decisions. */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { findingId } from "../../src/core/ackData.js";
import { acknowledgeFinding } from "../../src/core/acknowledgements.js";
import { checkProject, dataAccessWarnings } from "../../src/core/cliReports.js";
import { ChecklistStore, checklistPath } from "../../src/core/checklist.js";
import { folderChanges } from "../../src/core/commitFiles.js";
import { gitPlace, isRefused } from "../../src/core/gitPlace.js";
import { CommentStore, commentsPath } from "../../src/core/comments.js";
import { Drafts } from "../../src/core/drafts.js";
import { reviewable } from "../../src/core/designReview.js";
import { computeFindings } from "../../src/core/findingChecks.js";
import { projectNotices } from "../../src/core/notices.js";
import { maskMessage } from "../../src/core/testing.js";
import { checkRules } from "../../src/core/rules/checklist.js";
import { DiskCode, GitCode } from "../../src/core/codeFiles.js";
import { searchCode } from "../../src/core/codeSearch.js";
import { keyCodeResponse } from "../../src/core/keyCode.js";
import { searchGate } from "../../src/assistant/fileGate.js";
import { queryWords } from "../../src/assistant/retrieval/query.js";
import { bringUpToDate, INDEX_BYTES_MAX, rank, type UpToDate } from "../../src/assistant/retrieval/search.js";
import { WordStore } from "../../src/assistant/retrieval/store.js";
import { diagram, diagramList } from "../../src/core/diagrams.js";
import {
  ACCESS_KEY,
  buildIndex,
  CHARS_KEY,
  CODE_KEY,
  createElement,
  DATA_KEY,
  deleteElement,
  elementSummary,
  relationshipSummary,
  setPinned,
  setProp,
  updateElement,
} from "../../src/core/modelEdits.js";
import { BANK_DIR, initProject, Project } from "../../src/core/project.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { defaultIntake } from "../../src/import/intake.js";
import { loadInterview, scanMark } from "../../src/import/importStatus.js";
import { laterCards, planInterview } from "../../src/import/interview.js";
import { scanRepo, writeEvidence } from "../../src/import/scan.js";
import { accessMatrix } from "../../src/shared/dataAccess.js";
import { PROJECT_PERMISSIONS } from "../../src/shared/permissions.js";
import { PRESET_IDS, RULE_IDS } from "../../src/shared/rules.js";
import {
  BMO_TALK_LIMITS,
  CHECKLIST_RULES,
  type AppState,
  type BatchAnswer,
  type BmoFindHit,
  type BmoTalk,
  type CharacteristicsResponse,
  type CommitState,
  type DecisionHistory,
  type DesignReviewResponse,
  type Diagram,
  type DiagramNode,
  type FindCounts,
  type FindingsResponse,
  type HistoryList,
  type HomeDiagrams,
  type HomeSummary,
  type HubFoldersAnswer,
  type HubInfo,
  type ImportFile,
  type MetricsResponse,
} from "../../src/shared/types.js";
import { stableJson } from "../../src/core/util.js";
import { dumpWorkspace, readWorkspace } from "../../src/core/workspace.js";
import { DEFAULT_CHARACTERISTICS } from "../../src/core/designPerspectivesFile.js";
import { bmoSuggestionsPath, readKept, writeRun } from "../../src/assistant/interviewBmo.js";
import { destinationOf, planOptionsOf, planTask, previewOf } from "../../src/assistant/runTask.js";
import { parseSettings } from "../../src/assistant/settings.js";
import { planSplit } from "../../src/assistant/turns.js";
import { ConversationStore, ownerOf } from "../../src/assistant/conversations.js";
import { planTalk, talkFacts } from "../../src/assistant/talkPlan.js";
import { levelSetup } from "../../src/assistant/importTasks.js";
import { mergedImport } from "../../src/assistant/importParts.js";
import { diagramKey, drawnParts, pictureHeading } from "../../ui/src/common/diagramKey.js";
import { leadsToIndex, type LeadsToInput } from "../../ui/src/common/leadsTo.js";
import { elementFilters, elementRows, flowRows, found, lineFilters, lineRows, orderOf, placed, technologyRows } from "../../ui/src/common/modelTables.js";
import { neighboursOf, sidesOf } from "../../ui/src/common/neighbours.js";
import { instantGroups, laterGroups, searchIndex } from "../../ui/src/common/searchRows.js";
import { sortedBy } from "../../ui/src/common/tableSort.js";
import { boxFit, roomIn, techWidth } from "../../ui/src/canvas/boxFit.js";
import { detailSizes } from "../../ui/src/canvas/detail.js";
import { selectionFocus } from "../../ui/src/canvas/selectionFocus.js";
import { COLOURS } from "../../ui/src/colours.js";
import { overlayOf, techColors, type OverlaySpec } from "../../ui/src/colourOverlays.js";
import { relationshipKinds } from "../../ui/src/lineColours.js";
import { createApp } from "../../src/server/app.js";
import { acceptHubCode, createHubApp } from "../../src/server/hub.js";
import { Client, client, writeTestUsers, type Res } from "./helpers.js";
import { CALL, envOf as callEnv, seen } from "./bmoCallFixture.js";
import { envOf, importFile, scanShop, serviceObject, shopDir } from "./importPartsFixture.js";
import { between, BmoWalk, item, thing } from "./interviewBmoFixture.js";
import { Talk } from "./talkFixture.js";
import { Walk, type Repo } from "./interviewWalkFixture.js";
import {
  changesOf,
  CODE_SIZE,
  decisionChangesOf,
  hashFolder,
  largeCodeTree,
  largeHistory,
  largeWorkspace,
  scaleFactor,
  SIZE_L,
  SIZE_M,
  wordyCodeTree,
  writeDecisions,
  writeLargeProject,
} from "./largeModel.js";

/**
 * Time budgets in milliseconds: three times the time measured on the first run on the reference machine, so a slow
 * machine does not fail and a real slowdown does. Each was measured on arm64, Apple M6 (`uname -m`,
 * `sysctl -n machdep.cpu.brand_string`), 2026-12-16; budget = 3x. An operation that took under 80 ms gets a 250 ms
 * floor, because timer and disk noise is larger than 3x of a few milliseconds. Each measurement was run three times
 * (the three runs differed by under 5 percent). Re-measure when the reference machine changes, never to hide a slowdown.
 * On a slower machine set DP_SCALE_FACTOR (a positive number, default 1): every budget is multiplied by it (CI sets it).
 */
const BASE_BUDGET = {
  open: 250, // measured 6 ms; 3x is 18 ms, raised to the 250 ms floor
  diagrams: 26_000, // measured 8,660 ms (116 diagrams, about 75 ms each)
  check: 250, // measured 2 ms; floor
  checklist: 250, // measured 5 ms; floor
  edit: 320, // measured 105 ms
  editRoute: 310, // measured 101 ms
  undo: 250, // measured 9 ms; floor
  save: 250, // measured 8 ms; floor
  largeOpen: 250, // measured 21 ms (model L); floor
  largeCheck: 250, // measured 5 ms (model L); floor
  // Wave 7, same machine, 2026-12-24: model L. 3x is under 250 ms for both, so the floor. Also run while other test runs loaded
  // the machine (load average 36 to 44): 137 to 237 ms and 120 to 165 ms.
  metricsLarge: 250, // measured 62 ms: GET /api/metrics, the first request of an app (it opens the model)
  componentDiagramLarge: 250, // measured 42 ms: GET /api/diagrams/components-s01-c01 (seconds when it computed every diagram)
  // Wave 37, same machine, 2026-12-28, four runs, load average 3: what a container diagram of model L draws (29 boxes, 554 lines that stand
  // for 3,804 relationships), its key and the heading of its picture, which the page works out again when what is shown changes.
  diagramKeyLarge: 250, // measured 2 ms: with the technology overlay; the 250 ms floor
  diagramKeyCompared: 250, // measured 4 ms: compared with a version that had other boxes and lines, each looked for in the model; floor
  // Wave 9, same machine, 2026-12-24: model L, the 10 systems and 200 containers rated on 12 characteristics, compared with a draft
  // that rates every container otherwise. Three looks each.
  // The first look opens the draft (623 to 865 ms), which is not this route's work and does not repeat; the budget is for a later one.
  characteristicsLarge: 250, // measured 25 to 79 ms (load average 15 to 23): GET /api/characteristics; the 250 ms floor
  // Wave 38a, arm64, Apple M6, 2026-12-29, model L, what the canvas and the element panel work out: the index behind the badges and
  // its answer for every element (4 to 6 ms), the focus of each of the 29 boxes of a diagram (under 1 ms), and the neighbours of the 10
  // systems (about 13 ms). Together far under the floor, so it fails only when one of them starts to go through the model for each box.
  canvasLarge: 250, // floor
  // Wave 31, same machine, 2026-12-24, four runs of three looks each.
  reviewLarge: 630, // measured 208 to 220 ms: GET /api/reviews/:id on model L, a review of one container with a row for every rule
  scan: 1_600, // measured 523 ms (5,000 files)
  access: 250, // measured about 82 ms (reach matrix and dp check warnings, 400 seeded lines on model M); 3x is 246 ms, the 250 ms floor
  // Wave 34, measured on the same machine, 2026-12-21, four runs: 5,000 comment threads (one in five with two replies) on model M.
  notices: 250, // measured 29 to 34 ms in the core (projectNotices); 3x is under 100 ms, the 250 ms floor
  noticesRoute: 250, // measured 35 to 43 ms through GET /api/notices (it reads every thread file once); the 250 ms floor
  homeNotices: 2_700, // measured 662 to 919 ms for the first GET /api/home/notices on a hub of 20 small projects with 100 threads each (every project loads); 3x of 906 ms
  // Wave 5a, measured on the same machine, 2026-12-21, three runs, once one search keeps the real paths it asks for
  // (withRealpathMemo) and the listing leaves the project's own folders out as it walks: the code tree of 5,000 files, its own
  // git commit, 100 components with three key code entries each. The cases run in this order, so the first is the coldest.
  // They read every file and start git, which the test files running beside them slow most: a case passes when one of up
  // to three runs is within its budget (`timedBest`).
  searchCommon: 950, // measured 312 to 315 ms: "run", in every file, on the code folder (every file read, masked and matched)
  searchRare: 760, // measured 244 to 253 ms: one Java class name on the code folder
  searchGit: 270, // measured 85 to 88 ms: the same name at a git commit (one cat-file --batch)
  keyCode: 850, // measured 279 to 282 ms: GET /api/code/key's work for 100 components (checks and hints)
  routeSearchRare: 690, // measured 228 to 230 ms: GET /api/code/search for the Java class name (BMO's gate and the own-folder test made per request)
  routeSearchCommon: 820, // measured 269 to 271 ms: GET /api/code/search for "run"
  routeSearchGit: 360, // measured 118 to 120 ms: the same at ref:<commit> (that version's code loaded per request)
  routeKeyCode: 250, // measured 2 to 3 ms: GET /api/code/key for one component; the 250 ms floor
  // Wave 33a, same machine, 2026-12-22, three runs: the split of a question that names 50 components of model M, each with a
  // folder of 25 files, in a window of 32,000 tokens (14 turns). 4x, not 3x: dp itself gives up at 10 s, so this must stay well under.
  planSplit: 6_000, // measured 1,479 to 1,486 ms
  // Wave 6, same machine, 2026-12-24, three runs: GET /api/findings, which the page asks for after every edit.
  findings: 250, // measured 24 to 25 ms (model M); floor
  findingsAcknowledged: 330, // measured 106 to 111 ms: model M with a missing code path and an acknowledgement on each of its 1,110 elements
  findingsCode: 1_750, // measured 574 to 578 ms: 5,000 files, scanned, with 100 components of 12 key code entries each
  findingsLarge: 250, // measured 44 to 55 ms (model L); 68 to 85 ms with the C4 basics rules of Wave 8 (20,000 lines without a technology); floor
  // Wave 8, same machine, 2026-12-24, four runs, while other programs ran beside them.
  findingsEmpty: 420, // measured 118 to 140 ms: model L with no description, technology or label anywhere, 50,000 findings
  // The same day, ten runs beside a browser test run (load average 10 to 15): 212 to 272 ms, when findingsEmpty took 246 ms. About
  // 140 ms alone when the rules were written; 3x of that.
  findingsPresets: 420, // model L with every preset on: computeFindings itself, the index included (no code, scan, files or decisions)
  // Wave 33b, same machine, 2026-12-22, one run each when written: about 10x, so only a change of the order of the work fails.
  planParts: 11_000, // measured 1,104 ms: the parts of C2 of a scan with 200 services (400 candidates) in a window of 64,000 tokens (8 parts)
  mergeLargePart: 3_000, // see below: an answer near what an import file may hold, every line to one candidate nobody has an object for
  mergeParts: 3_000, // measured 312 ms: 20 parts with 1,000 containers and 2,000 lines between them, every target a candidate of the scan
  // Wave 15a, same machine, 2026-12-23, three runs with other programs running beside them: the import interview about a repository of
  // 100 services with six folders each. A save makes the plan before and after, and both are what a person waits for at every answer.
  // Measured again the same day with the machine busier (load 12 to 18), 15 runs, each time in 15a's code and in 15b's: a plan takes 142 to
  // 201 ms and a save 431 to 499 ms in both. The two budgets are 3x the least of those, since the save failed its first one (570 ms) there without a change.
  interviewPlan: 430, // measured 63 to 77 ms when written: 1,500 cards, half of the containers deleted by hand
  interviewSave: 1_300, // measured 186 to 194 ms when written: one answer beside those 1,500 cards (68 to 80 ms for C2 approved at once)
  interviewBuild: 390, // measured 106 to 129 ms: the draft of C2 with 100 containers and their lines
  interviewBuildFiles: 1_250, // measured 416 to 418 ms, four runs: 201 parts of one container, 200 of them with a line to a folder of 2,000 files (8,710 ms when each line looked those files up again)
  // Wave 18, arm64, Apple M6, 2026-12-25, three runs or more, while other programs ran beside them. At least 5x.
  rebasePreview: 2_000, // measured 268 to 350 ms: an update from main on model M with 500 rows, all chosen, so it merges and compares too
  applyUndo: 2_500, // measured 350 to 450 ms: the apply of a draft that changes 500 components of model M, with its copy in .dp/trash, and its undo
  // Wave 17a, arm64, Apple M6, 2026-12-25: GET /api/commit on model L with 600 uncommitted comment threads and drafts' files, in a
  // repository that holds it.
  commitFirst: 2_200, // measured 366 to 436 ms, four runs, load average 6 to 8: every file of the model folder is read and hashed
  commitFolders: 4_000, // measured 716 to 770 ms, four runs, load average 4 to 5: 6,000 files of the last commit that are folders now, with long names. A search through all files for each of them took 47 s for 9,000
  // Wave 17b, arm64, Apple M6, 2026-12-25, four runs: a hub of 100 projects that each name a code folder, half of them outside the hub.
  hubCode: 250, // measured 31 to 34 ms: GET /api/hub after hub.json changed (1,600 ms when each project's folders were asked of the disk for every other one); floor
  hubChoose: 250, // measured 34 to 38 ms: a person looks at one project's settings, chooses another folder and opens the New project dialog; floor
  // Wave 19, arm64, Apple M6, 2026-12-26, three runs, load average 5 to 11: model L for a person whose role cannot see 630 of its 5,020 elements.
  seenFirst: 2_200, // measured 708 to 728 ms: GET /api/state, the first request of an app (it opens the model and works out what is hidden)
  seenState: 300, // measured 82 to 101 ms: the same again
  seenDiagram: 250, // measured 35 to 48 ms: GET /api/diagrams/components-s01-c01; floor
  seenFindings: 390, // measured 122 to 130 ms: GET /api/findings
  seenDrafts: 20_000, // measured 6,639 to 6,709 ms: the first GET /api/state with two open drafts, each of which is looked through for hidden parts, once (about 3 s each; a person without a list waits about 0.3 s for each)
  seenEdit: 8_800, // measured 2,811 to 3,009 ms: an edit of one description through the route (about 0.8 s for a person without a list)
  seenAfterEdit: 7_800, // measured 2,540 to 2,677 ms: such an edit and GET /api/state after it, with the two drafts looked through already
  // Wave 14b, arm64, Apple M6, 2026-12-26, four runs, load average 5: the word index of the first 4,618 of 10,000 files (64 MB, the most
  // that one search reads; 36,000 pieces, 55,000 different words, 30 MB in memory). 2.5x the best. About 165 ms for each MB when it is made,
  // three fifths of that for masking; this repository takes about 190.
  wordsFirst: 26_500, // measured 10,508 to 11,717 ms: every text read, masked, cut into pieces and split into words
  wordsAgain: 1_300, // measured 501 to 664 ms: the same when no file changed (each is read, and its key worked out)
  wordsLoad: 350, // measured 139 to 167 ms: the stored index read by another process
  wordsRank: 250, // measured 52 to 63 ms: one ranking for a question of three words and a pair; floor
  commitSecond: 1_400, // measured 231 to 264 ms, at least 5x like the first: the same again, with the IDs kept
  // Wave 20, arm64, Apple M6, 2026-12-27, about 5x: "Talk it through", with a scan and with every container and component naming the same
  // code folder.
  talkPlan: 350, // measured 56 to 68 ms: the facts and the plan of model M with 20,000 source files (1,900 ms when each file was given to each part that names its folder)
  talkPlanLarge: 900, // measured 142 to 199 ms: the same for model L with 50,000 source files (26,000 ms before)
  talkPatch: 400, // measured 63 to 75 ms: PATCH /api/bmo/talk on model M with that scan and a talk of 40 rounds with 16 answered questions each
  // Wave 29, arm64, Apple M6, 2026-12-28: one preview of an observed call whose request and reply have a body of 1 MB each, the most that
  // an intercept point reads.
  callPreview: 5_700, // measured 1,861 to 1,902 ms, three runs, load average 8: flat JSON, 3 MB once it is laid out (2,500 ms when a text that dp had just looked through was looked through again)
  // Wave 36, arm64, Apple M6, 2026-12-29: model L through the routes, five runs, load average 9 to 17. Each stays under what it took
  // before, when every save looked at every line for each of the 221 diagrams and every change of a list went through the whole model.
  editLarge: 540, // measured 173 to 229 ms: PATCH of one description (1,029 to 1,337 ms before)
  moveLarge: 1_300, // measured 431 to 535 ms: a component moved to another container (2,645 to 2,875 ms before)
  listLarge: 1_400, // measured 455 to 589 ms: POST /api/edits with 500 changes (4,556 to 4,755 ms before)
  callFar: 250, // measured 25 to 27 ms: a list of 499,000 numbers in each, 7.5 MB with its line numbers once it is laid out, so the bodies are left out before any look at them; floor
  // Wave 38, arm64, Apple M6, 2026-12-30, eight runs, load average 3: what the pages Model and Dependencies, the search and the home page work
  // out on model L. 3x, and the 250 ms floor where that is less.
  tableRows: 250, // measured 32 to 33 ms: the rows of the four tables of the page Model, and what each filter lets through; floor
  tableSort: 250, // measured 16 to 17 ms: 20,010 lines sorted by their label and searched, as for each letter typed there; floor
  dependencies: 250, // measured 24 to 25 ms: the two sides of the page Dependencies for each of the 10 systems; floor
  searchTyped: 250, // measured 57 to 66 ms: the rows of the search for each letter of "operation", and those of the server's answer; floor
  searchFind: 360, // measured 115 to 118 ms: GET /api/find as the search asks (168 to 173 ms when every word of the model was indexed, not only those searched)
  boxTexts: 250, // measured 85 to 95 ms: what fits into 5,020 boxes, and the sizes of their texts for the levels of a diagram far out; floor
  homeDiagrams: 280, // measured 91 to 96 ms: GET /api/home/diagrams with 8 diagrams (343 to 360 ms when each one went through the whole model again)
  homePins: 620, // measured 200 to 212 ms: the first GET /api/home of an app, which opens the model, with 6 pins, of which a card draws 3
  pin: 420, // measured 134 to 140 ms: PUT /api/diagrams/:key/pin
  // The same day: model M in a repository with 21 commits, and a decision with 31 of 1,001 commits.
  historyFirst: 2_700, // measured 876 to 919 ms: GET /api/history, 20 commits with 100 changes each, first look (each version is read from git and compared)
  historyAgain: 250, // measured 48 to 51 ms: the same again; floor
  historySeen: 7_600, // measured 2,464 to 2,515 ms: the first look of a person whose role cannot see 100 of the components
  decisionHistory: 250, // measured 28 to 32 ms: GET /api/decisions/:id/history, the last 30 commits; floor
  decisionHistorySeen: 3_300, // measured 1,061 to 1,099 ms: the first look with that role, 10 commits, for each of which the whole model is read
  decisions: 250, // measured 38 to 39 ms: a part of one of 300 decisions saved, and the list of all; floor
};
const BUDGET = Object.fromEntries(Object.entries(BASE_BUDGET).map(([k, v]) => [k, v * scaleFactor])) as typeof BASE_BUDGET;
const TIMEOUT = 120_000;
/** Model L (5,000 elements, 20,000 lines) takes about a second to generate and open; set DP_SCALE_L=0 to skip it. */
const RUN_L = process.env.DP_SCALE_L !== "0";

const made: string[] = [];
const tmp = (): string => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "dp-scale-"));
  made.push(d);
  return d;
};
afterAll(() => {
  for (const d of made) fs.rmSync(d, { recursive: true, force: true });
});

async function timed<T>(label: string, budget: number, fn: () => T | Promise<T>): Promise<T> {
  const t0 = performance.now();
  const out = await fn();
  const ms = performance.now() - t0;
  console.info(`SCALE ${label}: ${Math.round(ms)} ms (budget ${budget} ms)`);
  expect(ms, `${label} took ${Math.round(ms)} ms, budget ${budget} ms`).toBeLessThan(budget);
  return out;
}

/**
 * `timed`, run again while a run is over the budget, at most `runs` times, keeping the fastest: a test file running beside
 * this one can slow one run several times (one full run of the suite took 933 ms for a search that takes 245 ms alone),
 * while a real slowdown slows every run. The result of the last run is returned.
 */
async function timedBest<T>(label: string, budget: number, fn: () => T | Promise<T>, runs = 3): Promise<T> {
  let best = Infinity;
  let out: T | undefined;
  let n = 0;
  while (n < runs && !(best < budget)) {
    const t0 = performance.now();
    out = await fn();
    best = Math.min(best, performance.now() - t0);
    n++;
  }
  console.info(`SCALE ${label}: ${Math.round(best)} ms (${n === 1 ? "one run" : `fastest of ${n} runs`}; budget ${budget} ms)`);
  expect(best, `${label} took ${Math.round(best)} ms at best in ${n} runs, budget ${budget} ms`).toBeLessThan(budget);
  return out as T;
}

describe("generators", () => {
  it("give the same bytes for the same arguments", () => {
    const small = { people: 2, systems: 2, containersPerSystem: 3, componentsPerContainer: 4, relationships: 40 };
    const [a, b, c] = [tmp(), tmp(), tmp()];
    writeLargeProject(a, small);
    writeLargeProject(b, small);
    writeLargeProject(c, { ...small, relationships: 41 });
    expect(hashFolder(a)).toBe(hashFolder(b));
    expect(hashFolder(a)).not.toBe(hashFolder(c));
    const [x, y] = [tmp(), tmp()];
    largeCodeTree(x, { folders: 12, files: 90 });
    largeCodeTree(y, { folders: 12, files: 90 });
    expect(hashFolder(x)).toBe(hashFolder(y));
    const [v, w] = [tmp(), tmp()];
    wordyCodeTree(v, { files: 90, size: 2_000 });
    wordyCodeTree(w, { files: 90, size: 2_000 });
    expect(hashFolder(v)).toBe(hashFolder(w));
  });

  it("make the sizes that were asked for", () => {
    const root = tmp();
    writeLargeProject(root, SIZE_M);
    const p = new Project(root);
    expect(p.loadErrors).toEqual([]);
    const systems = p.workspace.model.softwareSystems;
    const containers = systems.flatMap((s) => s.containers ?? []);
    const components = containers.flatMap((c) => c.components ?? []);
    const rels = [...p.workspace.model.people, ...systems, ...containers, ...components].reduce((n, e) => n + e.relationships.length, 0);
    expect([systems.length, containers.length, components.length]).toEqual([5, 100, 1000]);
    expect(rels).toBeGreaterThanOrEqual(5000);
    expect(rels).toBeLessThan(5100);
  });
});

describe("model M: 5 systems, 100 containers, 1,000 components, 5,000 lines", () => {
  let root: string;
  let project: Project;
  beforeAll(() => {
    root = tmp();
    writeLargeProject(root, SIZE_M);
    project = new Project(root);
  });

  it("opens", { timeout: TIMEOUT }, async () => {
    const fresh = await timed("M open", BUDGET.open, () => new Project(root));
    expect(fresh.loadErrors).toEqual([]);
  });

  it("computes every diagram", { timeout: TIMEOUT }, async () => {
    const keys = diagramList(project.workspace).map((d) => d.key);
    expect(keys.length).toBeGreaterThanOrEqual(1 + 5 * 2 + 100);
    let drawn = 0;
    await timed("M diagrams", BUDGET.diagrams, () => {
      for (const k of keys) if (diagram(project.workspace, k, project.sidecar)) drawn++;
    });
    expect(drawn).toBe(keys.length);
  });

  it("runs dp check", { timeout: TIMEOUT }, async () => {
    const r = await timed("M check", BUDGET.check, () => checkProject(project));
    expect(r.errors).toEqual([]);
  });

  it("computes who can reach which data and the data access checks, with letters seeded on 400 lines", { timeout: TIMEOUT }, async () => {
    // Seed letters on a copy: the first 400 lines (by ID) each name a data item of their destination; the letters vary.
    const ws = structuredClone(project.workspace);
    const idx = buildIndex(ws);
    const lines = [...idx.relationships.values()].sort((a, b) => (a.id < b.id ? -1 : 1)).slice(0, 400);
    const data = new Map<string, { name: string; kind: string; sensitive: boolean }[]>();
    const LETTERS = ["CUD", "R", "CU", "D", "CRUD"];
    lines.forEach((r, i) => {
      const name = `data-${i}`;
      data.set(r.destinationId, [...(data.get(r.destinationId) ?? []), { name, kind: "table", sensitive: i % 3 === 0 }]);
      const ops = LETTERS[i % LETTERS.length]!;
      setProp(r, ACCESS_KEY, JSON.stringify([{ asset: name, mode: /[CUD]/.test(ops) ? "write" : "read", ops }]));
    });
    for (const [id, list] of data) setProp(idx.el(id), DATA_KEY, JSON.stringify(list));
    const seeded = buildIndex(ws);
    const out = await timed("M data access", BUDGET.access, () => {
      const elements = [...seeded.elements.keys()].map((id) => elementSummary(seeded, id));
      const m = accessMatrix(elements, [...seeded.relationships.values()].map(relationshipSummary), null);
      return { m, warnings: dataAccessWarnings(seeded) };
    });
    expect(out.m.columns.length).toBeGreaterThanOrEqual(400);
    expect(out.m.entries).toHaveLength(400);
    expect(out.m.cells.size).toBeGreaterThan(10);
    // Some sensitive data can be deleted by a person (sources are reached from people through the generated lines).
    expect(out.warnings.some((w) => w.startsWith("Sensitive data"))).toBe(true);
  });

  it("runs the checklist model rules", { timeout: TIMEOUT }, async () => {
    const rules = CHECKLIST_RULES.filter((r) => !/^import/i.test(r));
    const out = await timed("M checklist", BUDGET.checklist, () =>
      checkRules(rules, { workspace: project.workspace, sidecar: project.sidecar, decisions: project.decisions, root, modelDir: project.dir, draftIds: [] }),
    );
    expect(Object.keys(out).length).toBe(rules.length);
  });

  it("makes an edit, undoes it and saves", { timeout: TIMEOUT }, async () => {
    const before = fs.readFileSync(project.wsPath, "utf-8");
    const id = await timed("M edit", BUDGET.edit, () => project.edit((ws) => createElement(ws, { kind: "component", parentId: "s01-c01", name: "Added by the scale test" })));
    expect(fs.readFileSync(project.wsPath, "utf-8")).toContain(id);
    await timed("M undo", BUDGET.undo, () => project.undo());
    // Views are synced by the edit, so the file may differ from the original in views only; the element is gone.
    expect(fs.readFileSync(project.wsPath, "utf-8")).not.toContain(id);
    expect(before.length).toBeGreaterThan(0);
    await timed("M save", BUDGET.save, () => project.write(project.workspace, project.sidecar));
  });

  it("makes an edit through the HTTP route", { timeout: TIMEOUT }, async () => {
    const c = client(root);
    const res = await timed("M edit via route", BUDGET.editRoute, () => c.post("/api/elements", { kind: "component", parentId: "s01-c02", name: "Added by the route" }));
    expect(res.status).toBe(200);
    expect((await c.post("/api/undo")).status).toBe(200);
  });
});

/** A project whose containers and components all name the code folder "src", with a scan that holds `files` source files in it. */
function talkProject(size: typeof SIZE_M, files: number): { root: string; env: Parameters<typeof talkFacts>[0] } {
  const root = tmp();
  writeLargeProject(root, size);
  const project = new Project(root);
  project.edit((ws) => {
    for (const [id, el] of buildIndex(ws).elements) if (id.includes("-c")) setProp(el, CODE_KEY, JSON.stringify(["src"]));
  });
  const code = new DiskCode(root);
  const scanned = scanRepo(code, defaultIntake());
  const source = (i: number) => ({ id: `file-${i}`, level: "c4" as const, kind: "source-file", name: `f${i}.ts`, path: `src/mod${i % 500}/f${i}.ts` });
  writeEvidence(root, { ...scanned, facts: Array.from({ length: files }, (_, i) => source(i)) });
  return { root, env: { project, view: { src: project, ref: "main", code } } };
}

describe('"Talk it through" on large models with a scan (Wave 20)', () => {
  it("works out the plan of model M, and changes a stored talk of 40 answered rounds", { timeout: TIMEOUT }, async () => {
    const { root, env } = talkProject(SIZE_M, 20_000);
    const facts = await timedBest("M talk plan", BUDGET.talkPlan, () => {
      const read = talkFacts(env);
      planTalk(read);
      return read;
    });
    expect(facts.parts.find((p) => p.id === "system-01")?.files).toBe(20_000);
    const talk = new Talk();
    talk.facts = facts;
    const questions = Array.from({ length: 16 }, (_, i) => `Question ${i + 1}: who looks after it, and why is it so? >> Each week|Each year`);
    const turns = planTalk(facts).rounds.map((r) => talk.round(r.id, ...questions));
    expect(turns).toHaveLength(BMO_TALK_LIMITS.rounds);
    for (const turn of turns) for (let q = 1; q <= questions.length; q++) talk.do({ do: "reply", turn, question: q, reply: { text: "The team that runs it looks after it." } });
    const owner = ownerOf({ loginRequired: false, user: null, usersFile: "" })!;
    new ConversationStore({ projectRoot: root, owner }).createTalk(talk.held!);
    const c = client(root);
    let rev = talk.held!.talk.rev;
    const res = await timedBest("M talk PATCH", BUDGET.talkPatch, async () => {
      const r = await c.patch("/api/bmo/talk", { rev, do: "reply", turn: turns[0], question: 1, reply: { unknown: true } });
      rev = (r.json() as BmoTalk).rev;
      return r;
    });
    expect(res.status, res.text).toBe(200);
    expect((res.json() as BmoTalk).rounds).toHaveLength(BMO_TALK_LIMITS.rounds);
  });

  it.runIf(RUN_L)("works out the plan of model L", { timeout: 300_000 }, async () => {
    const { env } = talkProject(SIZE_L, 50_000);
    const plan = await timedBest("L talk plan", BUDGET.talkPlanLarge, () => planTalk(talkFacts(env)));
    expect(plan.rounds).toHaveLength(BMO_TALK_LIMITS.rounds);
  });
});

describe("a draft of model M that changed the same 500 components as main (Wave 18)", () => {
  let project: Project;
  let drafts: Drafts;
  let id: string;
  beforeAll(() => {
    const root = tmp();
    writeLargeProject(root, SIZE_M);
    project = new Project(root);
    drafts = new Drafts(project);
    id = drafts.create("Both changed");
    const describe500 = (p: Project, text: string) =>
      p.edit((ws) => {
        for (const el of [...buildIndex(ws).elements.values()].filter((e) => e.id.includes("-k")).slice(0, 500)) el.description = `${text} ${el.id}`;
      });
    describe500(drafts.get(id), "The draft says");
    describe500(project, "Main says");
  });

  it("previews the update from main with every row chosen", { timeout: TIMEOUT }, async () => {
    const { rows } = drafts.rebasePreview(id);
    expect(rows).toHaveLength(500);
    const choices = rows.map((r, i) => ({ key: r.key, of: r.of, take: i % 2 ? ("main" as const) : ("draft" as const) }));
    const preview = await timedBest("M rebase preview, 500 rows", BUDGET.rebasePreview, () => drafts.rebasePreview(id, choices));
    expect([preview.open, preview.unused.length, preview.changes?.elements.length]).toEqual([0, 0, 250]);
  });

  it("applies a draft and undoes the apply", { timeout: TIMEOUT }, async () => {
    const other = drafts.create("Apply me");
    drafts.get(other).edit((ws) => {
      for (const el of [...buildIndex(ws).elements.values()].filter((e) => e.id.includes("-k")).slice(500)) el.description = `Applied ${el.id}`;
    });
    const before = fs.readFileSync(project.wsPath, "utf-8");
    await timedBest("M apply and undo", BUDGET.applyUndo, () => {
      drafts.apply(other);
      project.undo();
    });
    expect(drafts.ids()).toContain(other);
    expect(fs.readFileSync(project.wsPath, "utf-8")).toBe(before);
  });
});

/** `count` thread files in `<root>/architecture/comments/`, written as dp writes them (stable JSON), one in five with two replies. */
function writeThreads(root: string, count: number, elementIds: string[]): void {
  const dir = commentsPath(root);
  fs.mkdirSync(dir, { recursive: true });
  const names = ["Ana Lima", "Tom Becker", "Priya Shah", "Ben Ortiz", "Cy Wong", "Dee Park", "Eli Roy", "Fay Chen"];
  const hex = (kind: string, i: number, k = 0) => `${kind}-${(i * 4 + k).toString(16).padStart(10, "0")}`;
  const at = (i: number, k = 0) => new Date(Date.parse("2026-11-01T00:00:00.000Z") + i * 60_000 + k * 1000).toISOString();
  for (let i = 0; i < count; i++) {
    const replies = i % 5 === 0 ? [1, 2].map((k) => ({ id: hex("r", i, k), author: names[(i + k) % names.length]!, at: at(i, k), text: `Reply ${k} to thread ${i}` })) : [];
    const thread = {
      id: hex("c", i),
      kind: "comment",
      target: { type: "element", id: elementIds[i % elementIds.length]! },
      author: names[i % names.length]!,
      at: at(i),
      text: `Thread ${i}: what about the shape of this part of the system?`,
      status: "open",
      replies,
    };
    fs.writeFileSync(path.join(dir, `${hex("c", i)}.json`), stableJson(thread));
  }
}

describe("notices: 5,000 comment threads on model M, and a hub of 20 projects (Wave 34)", () => {
  it("compute the notices of a project with 5,000 threads, in the core and through the route", { timeout: TIMEOUT }, async () => {
    const root = tmp();
    writeLargeProject(root, SIZE_M);
    const project = new Project(root);
    const ids = [...buildIndex(project.workspace).elements.keys()];
    writeThreads(root, 5000, ids);
    const store = new CommentStore(commentsPath(root), { readOnly: true });
    const drafts = new Drafts(project);
    const checklist = new ChecklistStore(checklistPath(root), { readOnly: true });
    const r = await timed("M notices (5,000 threads)", BUDGET.notices, () =>
      projectNotices({ project, drafts, comments: store, checklist: checklist.list(), me: ["Me"], signedIn: false, since: null, now: Date.parse("2026-12-20T12:00:00.000Z") }),
    );
    expect(r.total).toBe(5000);
    expect(r.notices.filter((n) => n.at !== null)).toHaveLength(100);
    // The route, with a fresh app (it reads every thread file once).
    const c = new Client("", {}, createApp(root));
    const res = await timed("M notices via route (5,000 threads)", BUDGET.noticesRoute, () => c.get("/api/notices"));
    expect(res.status, res.text).toBe(200);
    expect(res.json().total).toBe(5000);
  });

  it("answers GET /api/home/notices for a hub of 20 projects", { timeout: TIMEOUT }, async () => {
    const hub = tmp();
    const small = { people: 2, systems: 2, containersPerSystem: 3, componentsPerContainer: 4, relationships: 40 };
    const projects = Array.from({ length: 20 }, (_, i) => ({ id: `p${String(i).padStart(2, "0")}`, path: `p${String(i).padStart(2, "0")}`, name: `Project ${i}` }));
    for (const p of projects) {
      writeLargeProject(path.join(hub, p.path), small);
      writeThreads(path.join(hub, p.path), 100, [...buildIndex(new Project(path.join(hub, p.path)).workspace).elements.keys()]);
    }
    fs.writeFileSync(path.join(hub, "hub.json"), JSON.stringify({ version: 1, name: "Scale hub", projects }, null, 2) + "\n");
    // A hub loads each project once, so each run has a hub of its own.
    const hubs: { close(): unknown }[] = [];
    try {
      const res = await timedBest("hub of 20 projects, GET /api/home/notices", BUDGET.homeNotices, () => {
        const { app, hub: h } = createHubApp(hub);
        hubs.push(h);
        return new Client("", {}, app).get("/api/home/notices");
      });
      expect(res.status, res.text).toBe(200);
      const body = res.json();
      expect(body.projects).toHaveLength(20);
      for (const p of body.projects) expect(p.total).toBe(100);
    } finally {
      for (const h of hubs) await h.close();
    }
  });
});

describe("a hub of 100 projects that each name a code folder (Wave 17b)", () => {
  it("answers GET /api/hub after a change of hub.json, and a person who chooses a folder", { timeout: TIMEOUT }, async () => {
    const top = fs.realpathSync.native(tmp());
    vi.stubEnv("XDG_CONFIG_HOME", path.join(top, "config"));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const dir = path.join(top, "hub");
    const projects = Array.from({ length: 100 }, (_, i) => {
      initProject(path.join(dir, `p${i}`), { name: `Project ${i}` });
      const code = i % 2 ? path.join(dir, "repos", `r${i}`) : path.join(top, "code", `r${i}`);
      fs.mkdirSync(path.join(code, "src"), { recursive: true });
      return { id: `p${i}`, path: `p${i}`, codeRoot: i % 2 ? `repos/r${i}` : code };
    });
    fs.mkdirSync(path.join(dir, "repos", "free"));
    const write = (name: string): void => fs.writeFileSync(path.join(dir, "hub.json"), JSON.stringify({ version: 1, name, projects }));
    write("Hub");
    expect(acceptHubCode(dir)).toMatchObject({ refused: false });
    const { app, hub } = createHubApp(dir, { localAdmin: true });
    try {
      const c = new Client("", {}, app).from("127.0.0.1").header("X-DP-Local", "1");
      const look = async (): Promise<HubInfo> => (await c.get("/api/hub")).json();
      await look(); // opens every project, which is not what is measured
      let n = 0;
      const info = await timedBest("hub of 100 code folders, GET /api/hub", BUDGET.hubCode, () => {
        write(`Hub ${"x".repeat(++n)}`); // another size, so dp reads it again
        return look();
      });
      expect(info.name).toBe(`Hub ${"x".repeat(n)}`);
      expect(info.projects.filter((p) => p.codeProblem)).toEqual([]);
      const folders = await timedBest("hub of 100 code folders, choosing one", BUDGET.hubChoose, async () => {
        expect((await c.get("/api/hub/projects/p1/settings")).json().problem).toBeNull();
        expect((await c.patch("/api/hub/projects/p1", { codeRoot: n++ % 2 ? "repos/r1" : "repos/r1/src" })).status).toBe(200);
        return (await c.get("/api/hub/folders")).json() as HubFoldersAnswer;
      });
      expect(folders.folders.map((f) => f.path)).toEqual(["repos/free"]);
    } finally {
      await hub.close();
      log.mockRestore();
      vi.unstubAllEnvs();
    }
  });
});

describe.skipIf(!RUN_L)("model L: 5,000 elements and 20,000 lines", () => {
  it("generates, opens and checks", { timeout: 300_000 }, async () => {
    const root = tmp();
    writeLargeProject(root, SIZE_L);
    const p = await timed("L open", BUDGET.largeOpen, () => new Project(root));
    expect(p.loadErrors).toEqual([]);
    const r = await timed("L check", BUDGET.largeCheck, () => checkProject(p));
    expect(r.errors).toEqual([]);
    const app = createApp(root);
    const res = await timedBest("L findings", BUDGET.findingsLarge, () => app.request("/api/findings"));
    expect(res.status).toBe(200);
  });

  it("saves a small change, a move to another container and a list of 500 changes (Wave 36)", { timeout: 300_000 }, async () => {
    const root = tmp();
    writeLargeProject(root, SIZE_L);
    const c = client(root);
    await c.get("/api/state");
    let n = 0;
    const saved = async (res: Promise<Res>): Promise<Res> => {
      const r = await res;
      expect(r.status, r.text).toBe(200);
      return r;
    };
    await timedBest("L edit via route", BUDGET.editLarge, () => saved(c.patch("/api/elements/s01-c01", { description: `Changed ${++n}` })));
    await timedBest("L move via route", BUDGET.moveLarge, () => saved(c.post("/api/elements/s01-c01-k01/move", { parentId: `s01-c0${2 + (++n % 7)}` })));
    // One list of what an agent sends: changes, new components, and a line to each.
    const list = (): object[] => {
      n++;
      return Array.from({ length: 100 }, (_, i) => {
        const [s, k] = [String(1 + (i % 10)).padStart(2, "0"), String(2 + (i % 20)).padStart(2, "0")];
        const change = (id: string) => ({ op: "change", id, set: { description: `List ${n}, ${i}` } });
        return [
          ...[`s${s}-c09`, `s${s}-c10-k${k}`, `s${s}-c11-k${k}`].map(change),
          { op: "add_element", ref: `$new${i}`, kind: "component", parent: `s${s}-c12`, name: `Listed ${n}, ${i}`, technology: ["Go"] },
          { op: "add_relationship", from: `$new${i}`, to: `s${s}-c13-k${k}`, description: "Asks" },
        ];
      }).flat();
    };
    const done = (await timedBest("L list of 500 changes via route", BUDGET.listLarge, () => saved(c.post("/api/edits", { operations: list() })))).json() as BatchAnswer;
    expect(done.added).toHaveLength(200);
  });

  it("answers GET /api/findings when every description, technology and label is empty (Wave 8)", { timeout: 300_000 }, async () => {
    const root = tmp();
    writeLargeProject(root, SIZE_L);
    const file = path.join(root, "architecture", "workspace.json");
    const emptied = JSON.parse(fs.readFileSync(file, "utf8"), (key, value: unknown) => (key === "description" || key === "technology" ? undefined : value)) as object;
    fs.writeFileSync(file, JSON.stringify(emptied));
    const app = createApp(root);
    const body = await timedBest("L findings, every field empty", BUDGET.findingsEmpty, async () => (await app.request("/api/findings")).json() as Promise<FindingsResponse>);
    const all = (rule: string): number => body.findings.filter((f) => f.rule === rule).length + (body.more?.find((m) => m.rule === rule)?.targets.length ?? 0);
    expect(body.findings.length).toBeLessThan(1_000); // the first 100 of each rule in full
    expect(all("descriptions")).toBe(5_020);
    expect(all("labels")).toBeGreaterThanOrEqual(20_000);
  });

  it("answers GET /api/findings when thousands of boxes have no line (Wave 37)", { timeout: 300_000 }, async () => {
    const root = tmp();
    writeLargeProject(root, SIZE_L);
    const file = path.join(root, "architecture", "workspace.json");
    // One line of all of them is left: with none the boxes are not looked at.
    let lines = 0;
    const lonely = JSON.parse(fs.readFileSync(file, "utf8"), (key, value: unknown) => (key === "relationships" && Array.isArray(value) ? value.filter(() => ++lines === 1) : value)) as object;
    fs.writeFileSync(file, JSON.stringify(lonely));
    const app = createApp(root);
    const body = await timedBest("L findings, thousands of boxes with no line", BUDGET.findingsLarge, async () => (await app.request("/api/findings")).json() as Promise<FindingsResponse>);
    expect(lines).toBeGreaterThan(20_000);
    expect(body.findings.filter((f) => f.rule === "c4/unconnected")).toHaveLength(100); // in full; the rest by what they are about
    expect(body.more?.find((m) => m.rule === "c4/unconnected")?.targets.length).toBeGreaterThan(4_800);
  });

  it("computes the findings with every preset on (Wave 8)", { timeout: 300_000 }, async () => {
    const root = tmp();
    writeLargeProject(root, SIZE_L);
    const { workspace, decisions, sidecar } = new Project(root);
    const notHere = { problem: "Not looked at here." };
    const rules = { presets: [...PRESET_IDS], overrides: {} };
    const r = await timedBest("L findings, every preset", BUDGET.findingsPresets, () =>
      computeFindings({
        workspace,
        decisions,
        index: buildIndex(workspace),
        rules,
        tagGroups: sidecar.tagGroups,
        characteristics: sidecar.characteristics,
        code: notHere,
        scan: notHere,
        attachments: notHere,
        checklist: notHere,
      }),
    );
    const count = (rule: string): number => r.items.filter((i) => i.finding.rule === rule).length;
    // The rules that walk every line found something: loops, coupling, and lines without a technology.
    for (const rule of ["structure/cycle", "structure/many-dependents", "structure/god-component"]) expect(count(rule), rule).toBeGreaterThan(0);
    expect(count("c4/line-technology")).toBeGreaterThanOrEqual(20_000);
  });

  it("measures every system, container and component through GET /api/metrics, and opens a component diagram", { timeout: 300_000 }, async () => {
    const root = tmp();
    writeLargeProject(root, SIZE_L);
    const app = createApp(root);
    const body = await timedBest("L metrics", BUDGET.metricsLarge, async () => (await app.request("/api/metrics")).json() as Promise<MetricsResponse>);
    expect(body.problem).toBeUndefined();
    expect([body.levels.system.rows.length, body.levels.container.rows.length, body.levels.component.rows.length]).toEqual([10, 200, 4800]);
    expect(body.levels.component.lines).toBeGreaterThan(19_000);
    // Opening one diagram asks where each line is drawn (`drawnInMap`), which is the part that grows with the model.
    const shown = await timedBest("L component diagram", BUDGET.componentDiagramLarge, () => app.request("/api/diagrams/components-s01-c01"));
    expect(shown.status).toBe(200);
  });

  it("works out what a diagram draws, its key and the heading of its picture (Wave 37)", { timeout: 300_000 }, async () => {
    const root = tmp();
    writeLargeProject(root, SIZE_L);
    const c = client(root);
    const state = (await c.get("/api/state")).json() as AppState;
    const relKinds = relationshipKinds(state.relationships);
    const lens = { visibleSections: state.lenses[0]!.visibleSections };
    // As the page does it after each change of what is shown, here with an overlay on.
    const keyOf = (d: Diagram, overlay: OverlaySpec) => {
      const techs = techColors(d, COLOURS.dark);
      const decorate = (n: DiagramNode) => {
        const { key: value, color } = overlayOf(overlay, n, state, techs, COLOURS.dark);
        return { hidden: false, outOfFocus: false, costLabel: null, overlay: { value, color } };
      };
      const drawn = drawnParts(d, decorate, "all");
      const rows = diagramKey({ diagram: d, drawn, colours: COLOURS.dark, colourful: true, relKinds, lens, overlay, state, flowStep: null, onlyHereSteps: null, contracts: null });
      const heading = pictureHeading({ diagram: d, drawn, state, filters: [], lineFilter: "all", flowStep: null, day: "2026-12-28", snapshot: null });
      return { drawn, ids: rows.map((r) => r.id), heading };
    };
    const real = (await c.get("/api/diagrams/containers-system-01")).json() as Diagram;
    const one = await timedBest("L key of a container diagram", BUDGET.diagramKeyLarge, () => keyOf(real, { kind: "tech" }));
    expect([one.drawn.boxes.length, one.drawn.lines.length]).toEqual([29, 554]);
    expect(one.ids).toEqual(["kind-softwareSystem", "kind-container", "overlay-Node.js", "overlay-__none", "line-derived", "line-arrow"]);
    // The same compared with a version that had other boxes and other lines: each of them is looked for in the model shown.
    const old = (id: string) => `old-${id}`;
    const gone = { change: "removed" as const, ghost: true };
    const compared: Diagram = {
      ...real,
      nodes: [...real.nodes.map((n) => ({ ...n, change: "added" as const })), ...real.nodes.map((n) => ({ ...n, ...gone, id: old(n.id) }))],
      edges: [
        ...real.edges.map((e) => ({ ...e, change: "added" as const })),
        ...real.edges.map((e) => ({ ...e, ...gone, id: old(e.id), source: old(e.source), target: old(e.target), relationshipIds: e.relationshipIds.map(old) })),
      ],
    };
    const two = await timedBest("L key of a diagram compared with another version", BUDGET.diagramKeyCompared, () => keyOf(compared, { kind: "changes" }));
    expect([two.drawn.boxes.length, two.drawn.lines.length]).toEqual([58, 1_108]);
    expect(two.ids).toEqual(expect.arrayContaining(["change-added", "change-removed"]));
  });

  it("works out what a box leads to, the focus of a selection and the neighbours of an element (Wave 38a)", { timeout: 300_000 }, async () => {
    const root = tmp();
    writeLargeProject(root, SIZE_L);
    const c = client(root);
    const state = (await c.get("/api/state")).json() as AppState;
    const shown = (await c.get("/api/diagrams/containers-system-01")).json() as Diagram;
    const rels = state.relationships;
    // The generated model has no flow and no decision, which the index behind the badges is mostly made of.
    const at = <T>(list: readonly T[], i: number): T => list[i % list.length]!;
    const input: LeadsToInput = {
      elements: state.elements,
      relationships: rels,
      diagrams: state.diagrams,
      flows: Array.from({ length: 100 }, (_, f) => ({ key: `flow-f${f}`, title: `Flow ${f}`, steps: Array.from({ length: 30 }, (_, s) => ({ relationshipId: at(rels, f * 97 + s * 13).id })) })),
      decisions: Array.from({ length: 300 }, (_, d) => ({ id: `${d}`, title: `Decision ${d}`, affects: [at(state.elements, d * 31).id, at(state.elements, d * 7).id] })),
    };
    const lines = shown.edges.map((e) => ({ id: e.id, source: e.source, target: e.target }));
    const boxes = new Set(shown.nodes.map((n) => n.id));
    const systems = state.elements.filter((e) => e.kind === "softwareSystem");
    const out = await timedBest("L menus, focus and neighbours", BUDGET.canvasLarge, () => {
      const leads = leadsToIndex(input, () => true);
      return {
        menus: state.elements.filter((e) => leads({ id: e.id, drillKey: null, childCount: 0 }).length).length,
        focused: shown.nodes.filter((n) => selectionFocus(lines, boxes, { type: "node", id: n.id })).length,
        neighbours: systems.reduce((n, s) => n + neighboursOf(state.elements, rels, s.id).length, 0),
      };
    });
    expect(out.menus).toBeGreaterThan(1_000);
    expect(out.focused).toBeGreaterThan(20);
    expect(out.neighbours).toBeGreaterThan(5_000);
  });

  it("answers GET /api/characteristics with every system and container rated, compared with a draft (Wave 9)", { timeout: 300_000 }, async () => {
    const root = tmp();
    writeLargeProject(root, SIZE_L);
    const file = path.join(root, "architecture", "workspace.json");
    const rate = (where: string, rating: number): void => {
      const ws = readWorkspace(where);
      const rows = DEFAULT_CHARACTERISTICS.map((c) => ({ name: c.name, rating, target: 4, by: "ana", date: "2026-01-01" }));
      for (const s of ws.model.softwareSystems) for (const el of [s, ...(s.containers ?? [])]) setProp(el, CHARS_KEY, JSON.stringify(rows));
      fs.writeFileSync(where, dumpWorkspace(ws));
    };
    rate(file, 2);
    const c = client(root);
    const made = await c.post("/api/drafts", { title: "Plan" });
    expect(made.status, made.text).toBe(200);
    const { id } = made.json() as { id: string };
    rate(path.join(root, "architecture", "drafts", id, "workspace.json"), 3);
    const draft = c.at(`draft:${id}`, "main");
    const body = await timedBest("L characteristics, compared with a draft", BUDGET.characteristicsLarge, async () => (await draft.get("/api/characteristics")).json() as CharacteristicsResponse);
    expect(body.problem).toBeUndefined();
    expect(body.parts).toHaveLength(210);
    for (const part of body.parts) expect(part.rows).toHaveLength(12);
    expect(body.parts.every((part) => part.rows.every((r) => r.was?.rating === 2 && r.rating === 3))).toBe(true);
  });

  it("opens a design review of one container with a row for every rule (Wave 31)", { timeout: 300_000 }, async () => {
    const root = tmp();
    writeLargeProject(root, SIZE_L);
    const c = client(root);
    const rules = RULE_IDS.filter(reviewable);
    const made = await c.post("/api/reviews", { scope: { type: "element", id: "s01-c01" }, list: true, rules });
    expect(made.status, made.text).toBe(200);
    const { id } = (made.json() as DesignReviewResponse).review;
    const { rows } = await timedBest("L design review", BUDGET.reviewLarge, async () => (await c.get(`/api/reviews/${id}`)).json() as DesignReviewResponse);
    expect(rows).toHaveLength(rules.length + 12);
    // Every rule ran over the whole model, and what is about this container was picked from it.
    expect(rows.find((r) => r.item.review?.from.id === "c4/line-technology")?.dp.state).toBe("found");
  });
});

describe.skipIf(!RUN_L)('model L for a person whose role has a "Cannot see" list (Wave 19)', () => {
  let root: string;
  /** The IDs of the hidden elements: a container of each system with all in it, and every tenth component. */
  let hidden: string[];
  const saysNothing = (text: string): void => expect(hidden.find((id) => text.includes(`"${id}"`))).toBeUndefined();
  const signedIn = (): Promise<Client> => new Client(root).as("gil");

  beforeAll(async () => {
    root = tmp();
    const ws = largeWorkspace(SIZE_L);
    const idx = buildIndex(ws);
    const secret = [...idx.elements.keys()].filter((id) => /^s\d+-c07$|-k10$|-k20$/.test(id));
    for (const id of secret) idx.el(id).tags += ",secret";
    hidden = [...idx.elements.keys()].filter((id) => secret.includes(id) || id.includes("-c07-"));
    initProject(root);
    fs.writeFileSync(path.join(root, "architecture", "workspace.json"), dumpWorkspace(ws));
    saveRoles(root, [...presetRoles(), { id: "guest", name: "Guest", permissions: [...PROJECT_PERMISSIONS], defaultLens: "architect", cannotSee: ["secret"] }], null);
    writeTestUsers(root, [{ name: "gil", role: "guest" }]);
    new Project(root).edit(() => undefined); // its views, as dp writes them
  });

  it("answers the first state of a server, the state again, a diagram and the findings", { timeout: 300_000 }, async () => {
    const fresh = [await signedIn(), await signedIn(), await signedIn()];
    let gil = fresh[0]!;
    const first = await timedBest("L state with a rule, first look", BUDGET.seenFirst, () => (gil = fresh.shift()!).get("/api/state"));
    const state = first.json() as AppState;
    expect(state.elements).toHaveLength(5_020 - hidden.length);
    expect(hidden.length).toBeGreaterThan(600);
    saysNothing(first.text);
    const again = await timedBest("L state with a rule, again", BUDGET.seenState, () => gil.get("/api/state"));
    expect(again.text).toBe(first.text);
    const shown = await timedBest("L component diagram with a rule", BUDGET.seenDiagram, () => gil.get("/api/diagrams/components-s01-c01"));
    expect(shown.status).toBe(200);
    saysNothing(shown.text);
    const found = await timedBest("L findings with a rule", BUDGET.seenFindings, () => gil.get("/api/findings"));
    expect(found.status).toBe(200);
    saysNothing(found.text);
  });

  it("makes an edit, and answers the state after it, with two open drafts", { timeout: 300_000 }, async () => {
    const drafts = new Drafts(new Project(root));
    for (let i = 0; i < 2; i++) drafts.get(drafts.create(`Plan ${i}`)).edit((ws) => void (buildIndex(ws).el(`s02-c0${i + 1}`).description = `As planned ${i}`));
    const gil = await signedIn();
    const lists = await timedBest("L state with a rule and two drafts, first look", BUDGET.seenDrafts, () => gil.get("/api/state"), 1);
    expect((lists.json() as AppState).drafts).toHaveLength(2);
    let n = 0;
    const edit = (): Promise<Res> => gil.patch("/api/elements/s01-c01", { description: `Said ${n++} times` });
    const made = await timedBest("L edit with a rule", BUDGET.seenEdit, edit);
    expect(made.status, made.text).toBe(200);
    const after = await timedBest("L state after an edit, with a rule and two drafts", BUDGET.seenAfterEdit, async () => {
      expect((await edit()).status).toBe(200);
      return gil.get("/api/state");
    });
    saysNothing(after.text);
    const kept = readWorkspace(path.join(root, "architecture", "workspace.json"));
    expect(hidden.filter((id) => !buildIndex(kept).elements.has(id))).toEqual([]);
  });
});

describe.skipIf(!RUN_L)("the page Model, Dependencies, the search and the home page on model L (Wave 38)", () => {
  /** What a person looks at: the landscape, a system, its containers, five containers. */
  const KEYS = ["landscape", "context-system-01", "containers-system-01", "containers-system-02", "components-s01-c01", "components-s01-c02", "components-s02-c01", "components-s03-c01"];
  let root: string;
  let c: Client;
  let state: AppState;
  beforeAll(async () => {
    root = tmp();
    writeLargeProject(root, SIZE_L);
    new Project(root).edit((_ws, sc) => KEYS.slice(0, 6).forEach((key) => setPinned(sc, key, true)));
    c = client(root);
    state = (await c.get("/api/state")).json() as AppState;
  });

  it("makes the rows of the tables, and sorts, filters and searches them", { timeout: TIMEOUT }, async () => {
    const rows = await timedBest("L tables: rows and filters", BUDGET.tableRows, () => {
      const [elements, lines] = [elementRows(state), lineRows(state)];
      return { elements, lines, more: [technologyRows(state), flowRows(state)], filters: [elementFilters(state, elements, null), lineFilters(state, lines, null)] };
    });
    expect([rows.elements.length, rows.lines.length]).toEqual([5_020, 20_010]);
    expect(rows.filters.every((f) => f.filters.length > 0)).toBe(true);
    // What the table of lines works out for one key in its search, sorted by the label.
    const list = await timedBest("L tables: 20,010 lines sorted and searched", BUDGET.tableSort, () => {
      const sorted = sortedBy(rows.lines, false, (r) => r.line.description.trim() || null);
      const keeps = (r: (typeof sorted)[number]) => found("operation 1", [r.line.description, r.line.technology, r.from, r.to]);
      return placed(orderOf("lines", sorted.filter(keeps), rows.lines), rows.lines, keeps);
    });
    expect(list.length).toBeGreaterThan(10_000);
  });

  it("works out the two sides of the page Dependencies, for every system", { timeout: TIMEOUT }, async () => {
    const systems = state.elements.filter((e) => e.kind === "softwareSystem");
    const sides = await timedBest("L dependencies of 10 systems", BUDGET.dependencies, () => systems.map((s) => sidesOf(neighboursOf(state.elements, state.relationships, s.id))));
    expect(sides).toHaveLength(10);
    for (const { in: uses, out } of sides) expect(Math.min(uses.length, out.length)).toBeGreaterThan(100);
  });

  it("finds what is typed letter by letter, in the page and on the server", { timeout: TIMEOUT }, async () => {
    const word = "operation";
    const res = await timedBest("L GET /api/find, as the search asks", BUDGET.searchFind, () => c.get("/api/find", { q: word, files: "0", docs: "use", limit: "50" }));
    const { hits, counts } = res.json() as { hits: BmoFindHit[]; counts: FindCounts };
    expect(hits).toHaveLength(50);
    const rows = await timedBest("L search: a word typed letter by letter", BUDGET.searchTyped, () => {
      const index = searchIndex(state, () => "");
      let instant = instantGroups(index, "", []);
      for (let n = 1; n <= word.length; n++) instant = instantGroups(index, word.slice(0, n), []);
      return [...instant.groups, ...laterGroups(index, word, { hits, counts, files: [] }, instant.found, { roles: true, reference: true })].flatMap((g) => g.rows);
    });
    expect(rows.length).toBeGreaterThan(0);
  });

  it("works out the texts of every box: what fits close up, and the sizes for the middle and the far level", { timeout: TIMEOUT }, async () => {
    const names = state.elements.map((e) => `${e.name} of the long names that a real model has`);
    const technologies = ["Node.js", "PostgreSQL"];
    const marks = (["cost", "characteristics", "sensitive", "usage", "usedBy", "notes", "tradeoffs", "contract", "code"] as const).map((id) => ({ id, text: "Used by 12 elements" }));
    const sizes = await timedBest("L texts of 5,020 boxes", BUDGET.boxTexts, () =>
      names.map((name, i) => {
        const room = roomIn(["box", "database", "cloud"][i % 3]!, 225, 120);
        const texts = { name, size: 14, symbol: true, description: `${name}, and what it does for the people who use it.`, more: false, kind: "Container", technologies, marks };
        return { fit: boxFit(texts, room), ...detailSizes({ ...texts, second: techWidth(technologies), w: room.w, h: room.h, spare: room.spare * 2 }) };
      }),
    );
    expect(sizes.every((s) => s.far.size >= 14 && s.fit.marks.length + s.fit.left.length === 9)).toBe(true);
  });

  it("draws the pictures of the home page", { timeout: TIMEOUT }, async () => {
    const id = ((await c.get("/api/hub")).json() as HubInfo).projects[0]!.id;
    const recent = KEYS.map((key) => `recent=${encodeURIComponent(`${id}/${key}`)}`).join("&");
    const res = await timedBest("L GET /api/home/diagrams with 8 diagrams", BUDGET.homeDiagrams, () => c.get(`/api/home/diagrams?${recent}`));
    const { diagrams } = res.json() as HomeDiagrams;
    expect(diagrams.map((d) => d.key)).toEqual(KEYS);
    expect(diagrams.every((d) => d.thumb)).toBe(true);
    const fresh = [client(root), client(root), client(root)];
    const home = await timedBest("L GET /api/home with 6 pins, first look", BUDGET.homePins, () => fresh.shift()!.get("/api/home"));
    const card = (home.json() as HomeSummary).projects[0]!;
    expect(card.pins.length + card.morePins).toBe(6);
  });

  it("pins a diagram", { timeout: TIMEOUT }, async () => {
    let pinned = false;
    const res = await timedBest("L PUT a pin", BUDGET.pin, () => c.put("/api/diagrams/components-s09-c01/pin", { pinned: (pinned = !pinned) }));
    expect(res.status, res.text).toBe(200);
  });
});

describe("the history of model M and of a decision, and 300 decisions (Wave 38)", () => {
  /** Model M with 21 commits, and the first of 20 decisions with 31 among 1,001. Gil's role cannot see every tenth component. */
  let model: string;
  let decided: string;
  /** dp keeps what it worked out about a commit of a folder, so each first look has a copy of its own. */
  const signedIn = (root: string, name: string): Promise<Client> => {
    const copy = path.join(tmp(), "project");
    fs.cpSync(root, copy, { recursive: true });
    return new Client(copy).as(name);
  };
  beforeAll(() => {
    // Neither the person's git settings nor their key folder.
    vi.stubEnv("GIT_CONFIG_GLOBAL", "/dev/null");
    vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
    vi.stubEnv("XDG_CONFIG_HOME", tmp());
    const project = (): string => {
      const root = tmp();
      writeLargeProject(root, SIZE_M);
      new Project(root).edit((ws) => {
        for (const [id, el] of buildIndex(ws).elements) if (id.endsWith("-k10")) el.tags += ",secret";
      });
      saveRoles(root, [...presetRoles(), { id: "guest", name: "Guest", permissions: [...PROJECT_PERMISSIONS], defaultLens: "architect", cannotSee: ["secret"] }], null);
      writeTestUsers(root, [
        { name: "ada", role: "architect" },
        { name: "gil", role: "guest" },
      ]);
      return root;
    };
    model = project();
    largeHistory(model, changesOf(model, 20));
    decided = project();
    writeDecisions(decided, 20);
    largeHistory(decided, decisionChangesOf(decided, 1_000));
  }, TIMEOUT);
  afterAll(() => vi.unstubAllEnvs());

  it("answers the History page: the last 20 commits, first and again", { timeout: TIMEOUT }, async () => {
    const firsts = await Promise.all([1, 2, 3].map(() => signedIn(model, "ada")));
    let c = firsts[0]!;
    const first = await timedBest("M GET /api/history, 20 commits, first look", BUDGET.historyFirst, () => (c = firsts.shift()!).get("/api/history"));
    const { commits } = first.json() as HistoryList;
    expect(commits).toHaveLength(20);
    expect(commits.every((e) => e.changes[0]!.items.length === 100)).toBe(true);
    const again = await timedBest("M GET /api/history, 20 commits, again", BUDGET.historyAgain, () => c.get("/api/history"));
    expect(again.text).toBe(first.text);
  });

  it("answers the History page for a role that cannot see a tag", { timeout: TIMEOUT }, async () => {
    const seen = await Promise.all([1, 2, 3].map(() => signedIn(model, "gil")));
    const guest = await timedBest("M GET /api/history, 20 commits, first look with a rule", BUDGET.historySeen, () => seen.shift()!.get("/api/history"));
    expect((guest.json() as HistoryList).commits).toHaveLength(20);
    expect(guest.text).not.toContain("-k10");
  });

  it("answers the history of a decision: 30 of 1,001 commits", { timeout: TIMEOUT }, async () => {
    const ada = await signedIn(decided, "ada");
    const res = await timedBest("GET /api/decisions/:id/history, 30 of 1,001 commits", BUDGET.decisionHistory, () => ada.get("/api/decisions/0001/history"));
    const history = res.json() as DecisionHistory;
    expect([history.commits.length, history.more]).toEqual([30, true]);
  });

  it("answers the history of a decision for a role that cannot see a tag", { timeout: TIMEOUT }, async () => {
    const seen = await Promise.all([1, 2, 3].map(() => signedIn(decided, "gil")));
    const guest = await timedBest("GET /api/decisions/:id/history, first look with a rule", BUDGET.decisionHistorySeen, () => seen.shift()!.get("/api/decisions/0001/history"));
    const { commits, partial } = guest.json() as DecisionHistory;
    expect([commits.length, partial]).toEqual([10, true]);
  });

  it("saves a part of one of 300 decisions, and lists them", { timeout: TIMEOUT }, async () => {
    const root = tmp();
    writeLargeProject(root, SIZE_M);
    writeDecisions(root, 300);
    const c = client(root);
    let n = 0;
    const list = await timedBest("M PUT a part of a decision, and GET all 300", BUDGET.decisions, async () => {
      const saved = await c.put("/api/decisions/0150", { context: `Text ${++n}` });
      expect(saved.status, saved.text).toBe(200);
      return c.get("/api/decisions");
    });
    expect(list.json()).toHaveLength(300);
  });
});

describe("code search and key code: the code tree of 200 folders and 5,000 files (Wave 5a)", () => {
  let root: string;
  let files: string[];
  let project: Project;
  let sha: string;
  /** The name each generated file defines (see largeCodeTree): run_<i> in Python, run<i> in TypeScript, Unit<i> in Java. */
  const nameIn = (i: number): string => {
    const ext = path.extname(files[i]!);
    return ext === ".py" ? `run_${i}` : ext === ".ts" ? `run${i}` : `Unit${i}`;
  };
  beforeAll(() => {
    root = tmp();
    initProject(root, { name: "Scale code" });
    files = largeCodeTree(root, CODE_SIZE);
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.email=scale@example.com", "-c", "user.name=Scale", ...args], { cwd: root, encoding: "utf-8" });
    git("init", "-q");
    git("add", "-A");
    git("commit", "-q", "-m", "code tree");
    sha = git("rev-parse", "HEAD").trim();
    // 100 components, each mapped to one folder of the tree, with three key code entries in it.
    project = new Project(root);
    project.edit((ws, sc) => {
      const sys = createElement(ws, { kind: "softwareSystem", name: "Scale" });
      const con = createElement(ws, { kind: "container", name: "Code", parentId: sys });
      for (let d = 0; d < 100; d++) {
        const id = createElement(ws, { kind: "component", name: `Part ${d}`, parentId: con });
        const dir = path.dirname(files[d]!);
        const entries = [d, d + 200, d + 400].map((i) => ({ path: files[i]!, name: nameIn(i) }));
        updateElement(ws, sc, id, { codePaths: [dir], keyCode: entries });
      }
    });
  });
  const gateOf = (code: DiskCode | GitCode) => {
    const g = searchGate({ project, view: { code } });
    if ("problem" in g) throw new Error(g.problem);
    return g;
  };

  it("finds a name used in every file (run) and a rare one (a Java class, Unit4322) in the code folder", { timeout: TIMEOUT }, async () => {
    const code = new DiskCode(root);
    const common = await timedBest("search common", BUDGET.searchCommon, () => searchCode(code, gateOf(code), "run"));
    expect(common.files.length).toBeGreaterThan(0);
    expect([common.searched, common.cut]).toEqual([common.total, null]);
    const rare = await timedBest("search rare", BUDGET.searchRare, () => searchCode(code, gateOf(code), nameIn(4322)));
    expect(rare.files.map((f) => f.path)).toContain(files[4322]);
    expect(rare.cut).toBeNull();
  });

  it("finds a name in a git version of the code", { timeout: TIMEOUT }, async () => {
    const code = new GitCode(root, "", sha, "HEAD");
    const r = await timedBest("search git", BUDGET.searchGit, () => searchCode(code, gateOf(code), nameIn(4322)));
    expect(r.files.map((f) => f.path)).toContain(files[4322]);
    expect(r.cut).toBeNull();
  });

  it("checks the key code of 100 components, with dP's hints", { timeout: TIMEOUT }, async () => {
    const code = new DiskCode(root);
    const idx = buildIndex(project.workspace);
    const parts = [...idx.elements.keys()].filter((id) => idx.kind.get(id) === "component");
    expect(parts).toHaveLength(100);
    const answers = await timedBest("key code", BUDGET.keyCode, () =>
      parts.map((id) => {
        const s = elementSummary(idx, id);
        return keyCodeResponse(code, gateOf(code), id, { name: s.name, codePaths: s.codePaths, keyCode: s.keyCode });
      }),
    );
    expect(answers.flatMap((a) => a.entries.map((x) => x.status)).every((st) => st === "ok")).toBe(true);
    expect(answers.every((a) => a.hintsCut === null)).toBe(true);
  });

  it("answers GET /api/code/search and GET /api/code/key through the app: BMO's gate and the project's own folders on every request", { timeout: TIMEOUT }, async () => {
    const app = createApp(root);
    const get = async (url: string, headers: Record<string, string> = {}) => {
      const r = await app.request(url, { headers });
      expect(r.status, await r.clone().text()).toBe(200);
      return r.json();
    };
    const rare = await timedBest("route search rare", BUDGET.routeSearchRare, () => get(`/api/code/search?q=${nameIn(4322)}`));
    expect(rare.files.map((f: { path: string }) => f.path)).toContain(files[4322]);
    expect([rare.searched, rare.total, rare.cut]).toEqual([5000, 5000, null]);
    const common = await timedBest("route search common", BUDGET.routeSearchCommon, () => get("/api/code/search?q=run"));
    expect([common.searched, common.total, common.cut]).toEqual([5000, 5000, null]);
    const git = await timedBest("route search git", BUDGET.routeSearchGit, () => get(`/api/code/search?q=${nameIn(4322)}`, { "X-DP-Model": `ref:${sha}` }));
    expect(git.files.map((f: { path: string }) => f.path)).toContain(files[4322]);
    expect(git.cut).toBeNull();
    const idx = buildIndex(project.workspace);
    const part = [...idx.elements.keys()].find((id) => idx.kind.get(id) === "component")!;
    const key = await timedBest("route key code", BUDGET.routeKeyCode, () => get(`/api/code/key?owner=${part}`));
    expect(key.entries.map((e: { status: string }) => e.status)).toEqual(["ok", "ok", "ok"]);
  });
});

describe("the word index of a code folder of 10,000 files and 139 MB (Wave 14b)", () => {
  const QUESTION = "where is the payment of an invoice rejected";
  let root: string;
  let keys: string;
  let files: string[];
  let store: WordStore;
  let now: UpToDate;
  const newStore = (): WordStore => new WordStore({ root, codeRoot: root }, () => keys);
  /** One pass over the folder as `dp find` makes it: the listing, BMO's gate, every file read and its key worked out. */
  const pass = (s: WordStore): Promise<UpToDate> => {
    const source = new DiskCode(root);
    const gate = searchGate({ project: { root, codeRoot: root }, view: { code: source } });
    if ("problem" in gate) throw new Error(gate.problem);
    return bringUpToDate(s, source, gate, source.files(), { budgetMs: null });
  };
  const top = (s: WordStore, u: UpToDate) => rank(s, u.docs, queryWords(QUESTION), { limit: 10, perFile: 2 }).map((r) => [r.doc.id, r.chunk, r.score]);

  beforeAll(() => {
    root = tmp();
    keys = path.join(tmp(), "dp");
    fs.mkdirSync(path.join(root, "architecture"));
    files = wordyCodeTree(root, { files: 10_000, size: 12_000 });
  });

  it("is made the first time, up to the 64 MB of text that a search reads", { timeout: TIMEOUT }, async () => {
    // Kept here, so that the cases below have their files even when this one is too slow.
    await timedBest("words, first pass", BUDGET.wordsFirst, async () => {
      store = newStore();
      store.prepareToSave();
      now = await pass(store);
    });
    // The most work that one search does: the text of thousands of files, and not all of them.
    const read = now.docs.reduce((n, d) => n + fs.statSync(path.join(root, d.id)).size, 0);
    expect([[...now.cuts], now.total, now.counted]).toEqual([["bytes"], files.length, true]);
    expect(read).toBeLessThanOrEqual(INDEX_BYTES_MAX);
    expect(read).toBeGreaterThan(INDEX_BYTES_MAX * 0.99);
    console.info(
      `SCALE words: ${now.searched} files, ${now.docs.reduce((n, d) => n + d.entry.first.length, 0)} pieces, ${store.words.length} words, ${Math.round(store.bytes / 1024 / 1024)} MB in memory`,
    );
  });

  it("is gone through again when no file changed", { timeout: TIMEOUT }, async () => {
    const add = vi.spyOn(store, "add");
    const again = await timedBest("words, unchanged pass", BUDGET.wordsAgain, () => pass(store));
    expect([again.searched, add.mock.calls.length]).toEqual([now.searched, 0]);
  });

  it("is read from its file by the next command", { timeout: TIMEOUT }, async () => {
    store.save(new Set(now.docs.map((d) => d.key)));
    const next = await timedBest("words, stored index read", BUDGET.wordsLoad, () => {
      const s = newStore();
      s.load();
      return s;
    });
    expect(now.docs.filter((d) => !next.get(d.key, d.id, ""))).toEqual([]);
  });

  it("ranks its pieces for a question", { timeout: TIMEOUT }, async () => {
    const found = await timedBest("words, one ranking", BUDGET.wordsRank, () => top(store, now));
    expect(found).toHaveLength(10);
  });
});

describe("code tree: 200 folders, 5,000 files in three languages", () => {
  it("is scanned", { timeout: TIMEOUT }, async () => {
    const root = tmp();
    const files = largeCodeTree(root, CODE_SIZE);
    expect(files.length).toBe(5000);
    const ev = await timed("scan", BUDGET.scan, () => scanRepo(new DiskCode(root), defaultIntake()));
    expect(ev.facts.length).toBeGreaterThan(0);
  });
});

describe("a question that names 50 objects of model M, with their code (Wave 33a)", () => {
  it("is planned into turns that cover all 50", { timeout: TIMEOUT }, async () => {
    const root = tmp();
    writeLargeProject(root, SIZE_M);
    largeCodeTree(root, CODE_SIZE);
    const ids = Array.from({ length: 50 }, (_, i) => `s${String(Math.floor(i / 10) + 1).padStart(2, "0")}-c${String((i % 10) + 1).padStart(2, "0")}-k01`);
    new Project(root).edit((ws, sc) => {
      for (const [i, id] of ids.entries()) updateElement(ws, sc, id, { codePaths: [`pkg${String(Math.floor(i / 10)).padStart(2, "0")}/mod${String(i % 10).padStart(2, "0")}`] });
    });
    const project = new Project(root, null);
    const disk = new DiskCode(project.codeRoot);
    const env = { project, drafts: new Drafts(project), disk, view: { src: project, ref: "main", code: disk } };
    const settings = parseSettings({ enabled: true, backend: "direct", provider: "ollama", model: "m", contextWindows: { "ollama/m": 32_000 } }).settings!;
    const question = { task: "ask" as const, text: "How do these parts work together?", refs: ids };

    const plan = await timedBest("M plan a split of 50 objects", BUDGET.planSplit, () => planSplit(env, question, planOptionsOf(settings)));
    console.info(`SCALE M split: ${plan.parts.length} parts, ${plan.parts.map((p) => p.estTokens).join(" ")} tokens`);
    expect(plan.parts.length).toBeGreaterThan(1);
    expect(plan.parts.flatMap((p) => p.covers.map((u) => u.id))).toEqual(ids);
    // The code folder was part of what was measured.
    const first = planTask(env, plan.parts[0]!.selectors, planOptionsOf(settings));
    expect(previewOf(first, settings, destinationOf(settings, null)).files.length).toBeGreaterThan(0);
  });
});

describe("a call with two bodies of 1 MB, sent to BMO (Wave 29)", () => {
  const BODY = 1_000_000;
  const headers: [string, string][] = [["content-type", "application/json"]];
  /** The preview for a model whose window dp does not know: what a run takes at most is then the only limit. */
  const look = (body: string) => {
    const bytes = Buffer.from(body);
    expect(bytes.length).toBeLessThanOrEqual(BODY);
    const call = seen("{}", null, {
      request: maskMessage({ method: "POST", path: "/api/payments", headers, body: bytes }),
      response: maskMessage({ status: 200, headers, body: bytes }),
    });
    const root = tmp();
    initProject(root, { demo: true, from: BANK_DIR });
    const env = callEnv(root, call);
    const settings = parseSettings({ enabled: true, backend: "direct", provider: "ollama", model: "m" }).settings!;
    return () => previewOf(planTask(env, CALL, planOptionsOf(settings)), settings, destinationOf(settings, null));
  };

  it("is previewed whole", { timeout: TIMEOUT }, async () => {
    const rows = JSON.stringify({ rows: Array.from({ length: 16_500 }, (_, i) => ({ id: i, name: `Customer ${i}`, note: "ordinary text" })) });
    const p = await timedBest("preview of a call with two bodies of 1 MB", BUDGET.callPreview, look(rows));
    expect(p.user).toContain("Customer 16499");
  });

  it("and without its bodies when they grow far too large once they are laid out", { timeout: TIMEOUT }, async () => {
    const numbers = `[[${Array.from({ length: 499_000 }, () => 1).join(",")}]]`;
    const p = await timedBest("preview of a call that is far too large", BUDGET.callFar, look(numbers));
    expect(p.call).toEqual({ part: null, pieces: null, cut: null, withoutBodies: true, folder: null });
  });
});

describe("an import in parts of a shop of many services (Wave 33b)", () => {
  const services = (n: number): string[] => Array.from({ length: n }, (_, i) => `svc${String(i).padStart(4, "0")}`);

  it("plans the C2 parts of a scan with 200 services, each candidate in one part", { timeout: TIMEOUT }, async () => {
    const env = envOf(shopDir({ services: [...services(199), "orders"], entry: 2000, folder: 1000 }));
    const settings = parseSettings({ enabled: true, backend: "direct", provider: "ollama", model: "m", contextWindows: { "ollama/m": 64_000 } }).settings!;

    const plan = await timedBest("plan the parts of 200 services", BUDGET.planParts, () => planSplit(env, { task: "import-level", level: "c2" }, planOptionsOf(settings)));
    expect(plan.parts.length).toBeGreaterThan(1);
    const covered = plan.parts.flatMap((p) => p.covers.map((u) => u.id));
    expect(covered).toHaveLength(400); // the package and the Dockerfile of each service
    expect(new Set(covered).size).toBe(400);
    expect(plan.parts.filter((p) => p.short)).toEqual([]);
  });

  it("merges a pasted answer near the most a file holds: 5,000 components and 8,000 relationships to one open candidate", { timeout: TIMEOUT }, async () => {
    const env = envOf(shopDir());
    const setup = levelSetup(env.project, env.disk, { level: "c3", container: "orders" });
    const objects = Array.from({ length: 5000 }, (_, i) => ({ id: `part-${i}`, type: "component" as const, name: `Part ${i}`, parent: "orders" }));
    const lines = Array.from({ length: 8000 }, (_, i) => ({ source: `part-${i % 5000}`, target: "c3:services/orders/src/history", description: `Asks ${i}` }));
    const { file, warnings } = await timedBest("merge one large part", BUDGET.mergeLargePart, () => mergedImport([{ index: 1, file: importFile("c3", objects, lines) }], env.project.workspace, setup));
    expect(file.objects).toHaveLength(5000);
    expect(file.relationships).toEqual([]);
    expect(warnings).toHaveLength(8000);
  });

  it("merges 20 parts with 1,000 objects and 2,000 relationships between them", { timeout: TIMEOUT }, async () => {
    const names = services(1000);
    const env = envOf(shopDir({ services: names, entry: 100 }));
    const setup = levelSetup(env.project, env.disk, { level: "c2" });
    // Each service asks two others that a later part proposes (the last parts: an earlier one), named as the scan's candidates.
    const parts = Array.from({ length: 20 }, (_, p) => {
      const mine = names.slice(p * 50, (p + 1) * 50);
      const lines = mine.flatMap((s, i) => [50, 100].map((d) => ({ source: `${s}-service`, target: `c2:${names[(p * 50 + i + d) % 1000]}`, description: "Asks" })));
      return {
        index: p + 1,
        file: importFile(
          "c2",
          mine.map((s) => serviceObject(s)),
          lines,
        ),
      };
    });

    const { file, warnings } = await timedBest("merge 20 parts", BUDGET.mergeParts, () => mergedImport(parts, env.project.workspace, setup));
    expect(warnings).toEqual([]);
    expect(file.objects).toHaveLength(1000);
    expect(file.relationships).toHaveLength(2000);
    const ids = new Set(file.objects.map((o) => o.id));
    expect(file.relationships.filter((r) => !ids.has(r.source) || !ids.has(r.target))).toEqual([]);
  });
});

describe("the import interview about a repository of 100 services", () => {
  const services = Array.from({ length: 100 }, (_, n) => `svc${n + 100}`);
  /** Each service has its own build and package, starts after two others, and has six folders that import each other. */
  function repository(): Repo {
    const repo: Repo = {
      "compose.yml": `services:\n${services.map((s, n) => `  ${s}:\n    build: ./${s}\n${n > 1 ? `    depends_on: [${services[n - 1]}, ${services[n - 2]}]\n` : ""}`).join("")}`,
      CODEOWNERS: services.map((s, n) => `/${s}/ @team${n % 9}\n`).join(""),
    };
    services.forEach((s, n) => {
      repo[`${s}/package.json`] = JSON.stringify({
        name: s,
        description: `Does part ${n} of the work.`,
        scripts: { start: "node ." },
        dependencies: { [["stripe", "twilio", "@sentry/node"][n % 3]!]: "1", [`acme-client-${n}`]: "1" },
      });
      for (let k = 0; k < 6; k++) for (const f of ["a", "b"]) repo[`${s}/src/part${k}/${f}.ts`] = `import { x } from "../part${(k + 1) % 6}/a";\nexport const y = x;\n`;
    });
    return repo;
  }

  it(
    "plans, saves and builds within the budgets, also after half of it was deleted by hand",
    async () => {
      const w = new Walk(tmp(), repository()).begin();
      for (let n = 0; n < 2; n++) w.approve("c1");
      w.bring("c1");
      const start = structuredClone(w.file);
      const file = path.join(w.dir, "architecture", "import", "interview.json");
      await timedBest("save: 300 cards of C2 approved at once", BUDGET.interviewSave, () => {
        fs.writeFileSync(file, stableJson(start));
        expect(w.approve("c2").skipped).toEqual([]);
      });
      for (let n = 0; n < 3; n++) w.approve("c2");
      const draftId = await timedBest("build: C2 with 100 containers", BUDGET.interviewBuild, () => {
        for (const d of w.drafts.list()) w.drafts.remove(d.id);
        return w.build("c2").draftId;
      });
      expect(w.importFile(draftId).objects).toHaveLength(100);
      w.apply(draftId);
      const gone = services.filter((_, n) => n % 2);
      w.edit((ws) => gone.forEach((s) => deleteElement(ws, s)));
      w.scan();
      w.say("c3:ask:choose", "set", { containers: { yes: services.filter((s) => !gone.includes(s)).map((s) => `el:${s}`), no: [] } });
      const plan = await timedBest("plan: 100 services, 50 of them deleted by hand, the others open inside", BUDGET.interviewPlan, () => w.plan());
      expect(plan.sections.filter((s) => s.container)).toHaveLength(50);
      expect(plan.sections.find((s) => s.id === "c2")).toMatchObject({ ready: 0 });
      expect(plan.sections.flatMap((s) => s.cards).filter((c) => c.state === "changed").map((c) => c.id)).toEqual(gone.map((s) => `c2:${s}`)); // prettier-ignore
      await timedBest("save: one answer beside 1,500 cards", BUDGET.interviewSave, () => w.say("c1:ask:outside", "dont-know"));
    },
    TIMEOUT,
  );
});

describe("the import interview with an answer of BMO's for every section (Wave 15b)", () => {
  it("plans 50 things and lines more in each section within the budget", { timeout: TIMEOUT }, async () => {
    const services = Array.from({ length: 100 }, (_, n) => `svc${n + 100}`);
    const repo: Repo = { "compose.yml": `services:\n${services.map((s) => `  ${s}:\n    build: ./${s}\n`).join("")}` };
    for (const [n, s] of services.entries()) {
      repo[`${s}/package.json`] = JSON.stringify({ name: s, scripts: { start: "node ." }, dependencies: { [["stripe", "twilio"][n % 2]!]: "1", [`acme-client-${n}`]: "1" } });
      for (const [k, next] of [["orders", "stock"], ["stock", "orders"]] as const) for (const f of ["a", "b"]) repo[`${s}/src/${k}/${f}.ts`] = `import { x } from "../${next}/a";\nexport const y = x;\n`; // prettier-ignore
    }
    const w = new BmoWalk(tmp(), repo).begin({ who: ["customers"] });
    for (const s of ["c1", "c2"]) {
      for (let n = 0; n < 3; n++) w.approve(s);
      w.bring(s);
    }
    w.say("c3:ask:choose", "set", { containers: { yes: services.slice(0, 50).map((s) => `el:${s}`), no: [] } });
    // The most a run gives: 50 of each section, half of them lines, each with the most cites a card shows.
    const cites = Array.from({ length: 8 }, (_, n) => ({ kind: "file" as const, path: `${services[n]}/package.json`, lines: [1, 1] as [number, number], text: "a quote" }));
    const extras = (section: string, type: "system" | "container" | "component") => {
      const things = Array.from({ length: 25 }, (_, n) =>
        thing(section, type, `Found ${n}`, { description: "It does a part of the work.", cites, ...(type === "system" ? {} : { codePaths: [services[n]!] }) }),
      );
      return [...things, ...things.map((t, n) => between(section, `card:${t.id}`, n % 2 ? "own" : `card:${things[(n + 1) % 25]!.id}`, "Sends its results to", { cites }))];
    };
    const inside = w.plan().sections.filter((s) => s.container).map((s) => s.id); // prettier-ignore
    expect(inside).toHaveLength(50);
    w.found = { c1: extras("c1", "system"), c2: extras("c2", "container"), ...Object.fromEntries(inside.map((s) => [s, extras(s, "component")])) };
    w.questions = Array.from({ length: 200 }, (_, n) => item(`q${n}`, n % 2 ? "question" : "assumption", `Is part ${n} still in use?`));
    const inputs = w.inputs();
    const { bmo: _bmo, ...plain } = inputs;
    await timedBest("plan: the same without BMO", BUDGET.interviewPlan, () => planInterview(plain));
    const plan = await timedBest("plan: 52 sections with 50 of BMO's each, and 200 questions", BUDGET.interviewPlan * 2, () => planInterview(inputs));
    expect(plan.sections.flatMap((s) => s.cards).filter((c) => c.basis === "bmo")).toHaveLength(52 * 50 + 200);
    const later = await timedBest("the cards that open later", BUDGET.interviewPlan * 2, () => laterCards(inputs));
    expect(later.size).toBeGreaterThan(0);
  });
});

describe("the import interview about 900 packages whose questions are answered", () => {
  it("plans within the budget while the level that asks about them is not looked at", { timeout: TIMEOUT }, async () => {
    const repo: Repo = { "package.json": JSON.stringify({ name: "whole", scripts: { start: "node ." } }), "index.js": "1;\n" };
    const dirs = Array.from({ length: 900 }, (_, n) => `packages/p${n}`);
    for (const dir of dirs) {
      repo[`${dir}/package.json`] = JSON.stringify({ name: dir.replace("/", "-") });
      for (let f = 0; f < 5; f++) repo[`${dir}/f${f}.js`] = "1;\n";
    }
    const w = new Walk(tmp(), repo).begin();
    w.approve("c1");
    w.bring("c1");
    const cards = dirs.map((dir) => w.card(`c2:folder:${dir}`));
    w.save({ answers: Object.fromEntries(cards.map((c) => [c.id, { choice: "no", of: c.of }])) });
    w.say("about:depth", "c1");
    const plan = await timedBest("plan: 900 answered packages, C1 only", BUDGET.interviewPlan, () => w.plan());
    expect(plan.sections.flatMap((s) => s.cards).some((c) => c.id.startsWith("c2:folder:"))).toBe(false);
    expect(plan.dropped).toEqual([]);
  });
});

describe("the import interview about one container with a folder of 2,000 files that 200 others import", () => {
  it("builds the draft of its parts within the budget", { timeout: TIMEOUT }, async () => {
    const repo: Repo = { "package.json": JSON.stringify({ name: "one", scripts: { start: "node ." } }) };
    for (let n = 0; n < 2_000; n++) repo[`core/f${n}.ts`] = `export const x${n} = ${n};\n`;
    for (let n = 0; n < 200; n++) for (const f of ["a", "b"]) repo[`part${n}/${f}.ts`] = `import { x${n} } from "../core/f${n}";\nexport const y = x${n};\n`;
    const w = new Walk(tmp(), repo).begin();
    w.approve("c1");
    w.bring("c1");
    w.approve("c2");
    w.bring("c2");
    w.approve("c3:one");
    const draftId = await timedBest("build: 201 parts of one container, 200 lines to a folder of 2,000 files", BUDGET.interviewBuildFiles, () => {
      for (const d of w.drafts.list()) w.drafts.remove(d.id);
      return w.build("c3:one").draftId;
    });
    const items = Object.values(w.review(draftId));
    expect(items).toHaveLength(401);
    expect(items.filter((i) => i.kind === "relationship").map((i) => i.level)).toEqual(Array.from({ length: 200 }, () => "verified"));
  });
});

describe("a look at the import interview with BMO's stored answers (Wave 15b)", () => {
  // A full file of answers: 52 sections, 3,120 things and 5,200 lines (3.9 of the 4 MB dp keeps).
  const READ = {
    look: 590 * scaleFactor, // measured 142 to 196 ms: two plans, and the answers put on their cards
    first: 820 * scaleFactor, // measured 208 to 274 ms: the same after a new answer: the file is read, its seal checked and each text looked at once
  };

  it("puts them on the cards within the budget, and costs nothing when there are none", { timeout: TIMEOUT }, async () => {
    const services = Array.from({ length: 100 }, (_, n) => `svc${n + 100}`);
    const repo: Repo = { "compose.yml": `services:\n${services.map((s) => `  ${s}:\n    build: ./${s}\n`).join("")}` };
    for (const [n, s] of services.entries()) {
      repo[`${s}/package.json`] = JSON.stringify({ name: s, scripts: { start: "node ." }, dependencies: { [["stripe", "twilio"][n % 2]!]: "1" } });
      for (const [k, next] of [["orders", "stock"], ["stock", "orders"]] as const) for (const f of ["a", "b"]) repo[`${s}/src/${k}/${f}.ts`] = `import { x } from "../${next}/a";\nexport const y = x;\n`; // prettier-ignore
    }
    const w = new Walk(tmp(), repo).begin({ who: ["customers"] });
    for (const s of ["c1", "c2"]) {
      for (let n = 0; n < 3; n++) w.approve(s);
      w.bring(s);
    }
    w.say("c3:ask:choose", "set", { containers: { yes: services.slice(0, 50).map((s) => `el:${s}`), no: [] } });

    // Nothing of BMO: the look asks for two files that are not there.
    const look = (o?: { bmo: boolean }) => loadInterview(w.main, w.drafts, o);
    const best = (fn: () => unknown): number => Math.min(...Array.from({ length: 7 }, () => { const t = performance.now(); fn(); return performance.now() - t; })); // prettier-ignore
    look();
    const [without, nothing] = [best(() => look({ bmo: false })), best(() => look())];
    console.info(`SCALE look: ${without.toFixed(1)} ms without BMO's part, ${nothing.toFixed(1)} ms with it and nothing there`);
    expect(look().bmo).toBeUndefined();
    expect(nothing).toBeLessThan(without * 1.3 + 15 * scaleFactor);

    const cites = [1].map((n) => ({ kind: "file" as const, path: `${services[n]}/package.json`, lines: [1, 1] as [number, number], text: "a quote" }));
    const answer = (level: "c1" | "c2" | "c3", type: "system" | "container" | "component", known: ImportFile["objects"], more: Partial<ImportFile["objects"][number]>): ImportFile => {
      const objects = [
        ...known,
        ...Array.from({ length: 60 - known.length }, (_, n) => ({
          id: `new-${n}`,
          type,
          name: `Found ${n}`,
          description: `It does part ${n} of the work.`,
          technologies: ["Go", "gRPC"],
          evidence: cites,
          ...more,
        })),
      ];
      const lines = Array.from({ length: 100 }, (_, n) => ({ source: objects[n % 60]!.id, target: objects[(n * 7 + 1) % 60]!.id, description: `Sends result ${n} to`, evidence: cites }));
      return { schemaVersion: 1, level, objects, relationships: lines.filter((l) => l.source !== l.target) };
    };
    const put = (section: string, file: ImportFile): void =>
      writeRun(w.dir, section, { at: w.now(), by: "Ann", task: "import-level", template: "import-level@2.0.0", backend: "api", model: "m", scan: scanMark(w.dir), file });
    const says = { description: "What BMO says it does.", technologies: ["Rust"], evidence: cites };
    put("c1", answer("c1", "system", [{ id: "stripe", type: "system", name: "Stripe", external: true, ...says }], { external: true }));
    put(
      "c2",
      answer(
        "c2",
        "container",
        services.slice(0, 40).map((s) => ({ id: s, type: "container" as const, name: s, ...says })),
        {},
      ),
    );
    for (const s of services.slice(0, 50))
      put(
        `c3:${s}`,
        answer(
          "c3",
          "component",
          ["orders", "stock"].map((k) => ({ id: `${s}-${k}`, type: "component" as const, name: k, parent: s, codePaths: [`${s}/src/${k}`], ...says })),
          { parent: s },
        ),
      );
    expect(Object.keys(readKept(w.dir).runs)).toHaveLength(52);

    const again = (): void => fs.utimesSync(bmoSuggestionsPath(w.dir), new Date(), new Date());
    await timedBest("look: BMO's answers for 52 sections, read anew", READ.first, () => { again(); return look(); }); // prettier-ignore
    const l = await timedBest("look: BMO's answers for 52 sections", READ.look, () => look());
    expect(l.bmo!.notes.filter((n) => /not shown/.test(n.text)).length).toBeGreaterThan(50); // 50 for a section
    expect(l.bmo!.suggestions.length).toBeGreaterThanOrEqual(100);
    expect(l.plan!.sections.flatMap((s) => s.cards).filter((c) => c.basis === "bmo")).toHaveLength(52 * 50);
  });
});

describe("GET /api/findings on large projects (Wave 6)", () => {
  const look = async (root: string, label: string, budget: number): Promise<FindingsResponse> => {
    const app = createApp(root);
    return timedBest(label, budget, async () => {
      const r = await app.request("/api/findings");
      expect(r.status).toBe(200);
      return (await r.json()) as FindingsResponse;
    });
  };

  it("answers for model M", { timeout: TIMEOUT }, async () => {
    const root = tmp();
    writeLargeProject(root, SIZE_M);
    const r = await look(root, "M findings", BUDGET.findings);
    expect(r.stale).toEqual([]);
  });

  it("answers for model M when every element has an acknowledgement", { timeout: TIMEOUT }, async () => {
    const root = tmp();
    writeLargeProject(root, SIZE_M);
    let elements = 0;
    new Project(root).edit((ws, sc) => {
      for (const id of buildIndex(ws).elements.keys()) {
        updateElement(ws, sc, id, { codePaths: [`gone/${id}`] });
        const target = { type: "element", id } as const;
        acknowledgeFinding(ws, buildIndex(ws), target, {
          finding: findingId("code/path-missing", target, [`gone/${id}`]),
          reason: "The code of this part is in another repository.",
          by: "Ann",
          date: "2026-12-01",
        });
        elements++;
      }
    });
    expect(elements).toBeGreaterThan(1000);
    const r = await look(root, "M findings, every element acknowledged", BUDGET.findingsAcknowledged);
    expect(r.findings.filter((f) => f.rule === "code/path-missing" && f.acknowledged)).toHaveLength(elements);
    expect(r.stale).toEqual([]);
  });

  it("answers for a scanned code tree with 100 components, each with code paths and 12 key code entries", { timeout: TIMEOUT }, async () => {
    const root = tmp();
    initProject(root, { name: "Scale findings" });
    const files = largeCodeTree(root, CODE_SIZE);
    const nameIn = (i: number): string => (files[i]!.endsWith(".py") ? `run_${i}` : files[i]!.endsWith(".ts") ? `run${i}` : `Unit${i}`);
    new Project(root).edit((ws, sc) => {
      const sys = createElement(ws, { kind: "softwareSystem", name: "Scale" });
      const con = createElement(ws, { kind: "container", name: "Code", parentId: sys });
      updateElement(ws, sc, con, { codePaths: Array.from({ length: 20 }, (_, n) => `pkg${String(n).padStart(2, "0")}`) });
      for (let d = 0; d < 100; d++) {
        const id = createElement(ws, { kind: "component", name: `Part ${d}`, parentId: con });
        const keyCode = Array.from({ length: 12 }, (_, k) => ({ path: files[d + 200 * k]!, name: nameIn(d + 200 * k) }));
        updateElement(ws, sc, id, { codePaths: [path.dirname(files[d]!)], keyCode });
      }
    });
    scanShop(root);
    const r = await look(root, "findings with a scan and 1,200 key code entries", BUDGET.findingsCode);
    // Everything was looked at: the key code within one look's limits, and the files of the 100 folders no component maps.
    // The model has no line, so the rule about boxes with no line had nothing to go by.
    expect(r.notChecked.flatMap((n) => n.rules)).toEqual(["c4/unconnected"]);
    expect(r.findings.some((f) => f.rule === "code/unmapped")).toBe(true);
    expect(r.findings.filter((f) => f.rule.startsWith("key-code/"))).toEqual([]);
  });
});

describe.skipIf(!RUN_L)("committing model L: 600 files of comments and drafts that are not in the last commit (Wave 17a)", () => {
  afterAll(() => vi.unstubAllEnvs());

  it("answers GET /api/commit, first and again", { timeout: 300_000 }, async () => {
    // Neither the person's git settings nor their key folder.
    vi.stubEnv("GIT_CONFIG_GLOBAL", "/dev/null");
    vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
    vi.stubEnv("XDG_CONFIG_HOME", tmp());
    for (const as of ["AUTHOR", "COMMITTER"]) {
      vi.stubEnv(`GIT_${as}_NAME`, "ana");
      vi.stubEnv(`GIT_${as}_EMAIL`, "ana@example.com");
    }
    const root = tmp();
    writeLargeProject(root, SIZE_L);
    const git = (...args: string[]): void => void execFileSync("git", args, { cwd: root, stdio: "ignore" });
    git("init", "-q", "-b", "main", "--template=");
    git("add", "-A");
    git("commit", "-q", "-m", "first");
    const comments = new CommentStore(commentsPath(root));
    for (let i = 0; i < 500; i++) comments.add({ kind: "comment", target: { type: "element", id: "s01-c01" }, text: `Why ${i}?`, author: "ana" });
    const drafts = new Drafts(new Project(root));
    for (let i = 0; i < 20; i++) drafts.create(`Plan ${i}`);
    // dp keeps the ID of a file only once it has been still for two seconds.
    const written = Date.now();
    await vi.waitUntil(() => Date.now() - written > 2100, { timeout: 5000, interval: 50 });
    const app = createApp(root);
    const look = async (): Promise<CommitState> => (await (await app.request("/api/commit")).json()) as CommitState;
    const first = await timed("L GET /api/commit, first look", BUDGET.commitFirst, look);
    expect(first.refused).toBeNull();
    expect(first.files!.total).toBeGreaterThanOrEqual(600);
    expect(first.files!.list).toHaveLength(200);
    const again = await timedBest("L GET /api/commit, again", BUDGET.commitSecond, look);
    expect(again.of).toBe(first.of);
  });

  it("goes through thousands of files that are folders now", { timeout: 300_000 }, async () => {
    const root = tmp();
    const many = path.join(root, "architecture", ...["a", "b", "c"].map((c) => c.repeat(200)));
    writeLargeProject(root, { ...SIZE_L, systems: 1 });
    fs.mkdirSync(many, { recursive: true });
    const files = Array.from({ length: 6000 }, (_, i) => path.join(many, `f${i}`));
    for (const f of files) fs.writeFileSync(f, "x\n");
    const git = (...args: string[]): string => execFileSync("git", args, { cwd: root, encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"] });
    git("init", "-q", "-b", "main", "--template=");
    git("add", "-A");
    git("-c", "user.name=ana", "-c", "user.email=ana@example.com", "commit", "-q", "-m", "first");
    for (const f of files) {
      fs.rmSync(f);
      fs.mkdirSync(f);
      fs.writeFileSync(path.join(f, "in"), "y\n");
    }
    const place = gitPlace(root);
    if (isRefused(place)) expect.fail(place.reason);
    const changes = await timedBest("6,000 files that are folders now", BUDGET.commitFolders, () => folderChanges(place, git("rev-parse", "HEAD").trim()));
    expect(isRefused(changes) ? changes.reason : changes.files.length).toBe(12_000);
  });
});
